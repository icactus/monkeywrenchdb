#!/usr/bin/env python3
"""Straighten scanned scores before producing HD and compressed library PDFs.

Uses a 3-tier automatic cascade (lightest touch first):
  Tier 0: Already straight (or blank/cover/interactive) -> preserved untouched.
  Tier 1: Uniform tilt only -> lossless PDF rotation (no rasterization).
  Tier 2: Keystone fanning or curved/wavy book-arch paper -> smooth 2D spline
          dewarp (staves + per-system vertical barlines), tiled at native scan
          resolution with midpoint CCITT Group 4 encoding for 1-bit scans.

Optional --clean-page-splits removes outer book-spine creases and facing-page
gutter bleed along a safe white-corridor seam without clipping score content.
"""
import argparse
from contextlib import ExitStack
import hashlib
import importlib.util
from io import BytesIO
import json
import math
import os
from pathlib import Path
import re
import resource
import shutil
import sys
import tempfile
import time
import zlib

_RUST_MOD = False


def _load_rust_deskew():
    global _RUST_MOD
    if _RUST_MOD is not False:
        return _RUST_MOD
    mod_path = Path(__file__).resolve().with_name('rust_deskew.py')
    if not mod_path.is_file():
        _RUST_MOD = None
        return None
    try:
        spec = importlib.util.spec_from_file_location('mw_rust_deskew', mod_path)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        _RUST_MOD = mod
    except Exception:
        _RUST_MOD = None
    return _RUST_MOD


def resolve_backend(backend=None):
    choice = (backend or os.environ.get('MONKEYWRENCH_DESKEW_BACKEND') or 'auto').strip().lower()
    if choice not in ('auto', 'rust', 'python'):
        raise ValueError(f'Unknown deskew backend: {choice!r}')
    if choice == 'python':
        return 'python'
    rust_mod = _load_rust_deskew()
    if rust_mod is not None and rust_mod.is_available():
        return 'rust'
    if choice == 'rust':
        raise RuntimeError('Rust deskew worker binary is not available.')
    return 'python'


def emit(kind, **values):
    print(json.dumps({'type': kind, **values}), flush=True)


def has_staff(gray, angle):
    """Require five long, evenly spaced lines rather than borders or text."""
    import cv2
    import numpy as np

    height, width = gray.shape
    ink = (gray < 150).astype(np.uint8)
    matrix = cv2.getRotationMatrix2D((width / 2, height / 2), angle, 1)
    aligned = cv2.warpAffine(ink, matrix, (width, height), flags=cv2.INTER_NEAREST)
    for mask in (aligned, cv2.morphologyEx(aligned, cv2.MORPH_OPEN,
                                          np.ones((1, max(30, int(width * .1))), np.uint8))):
        rows = np.flatnonzero(mask.sum(axis=1) >= width * .3)
        if not len(rows):
            continue
        groups = np.split(rows, np.flatnonzero(np.diff(rows) > 1) + 1)
        peaks = [float(np.mean(group)) for group in groups]
        for start in range(len(peaks) - 4):
            gaps = np.diff(peaks[start:start + 5])
            spacing = float(np.median(gaps))
            if 3 <= spacing <= 30 and np.max(abs(gaps - spacing)) <= max(1.2, spacing * .2):
                return True
    return False


def peak_memory_kb():
    # Linux ru_maxrss can include the launching program's pre-exec high water
    # mark. VmHWM describes this Python process's actual address space.
    try:
        for line in Path('/proc/self/status').read_text().splitlines():
            if line.startswith('VmHWM:'):
                return int(line.split()[1])
    except OSError:
        pass
    return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss


FATAL_RENDER_ERRORS = (
    'failed to decode',
    'failed to read jpx',
    'openjpeg error',
    'exceeds system limits',
    'out of memory',
    'cannot allocate',
    'malloc',
    'cannot draw image',
)


def render_pixmap(page, matrix, colorspace, page_number=None):
    import fitz

    label = f'Page {page_number}' if page_number is not None else 'Page'
    fitz.TOOLS.reset_mupdf_warnings()
    try:
        pixmap = page.get_pixmap(matrix=matrix, colorspace=colorspace, alpha=False)
    except Exception as error:
        if isinstance(error, MemoryError) or any(
            token in str(error).lower() for token in ('malloc', 'memory', 'allocate')
        ):
            raise ValueError(f'{label} requires too much memory to render.') from error
        raise
    warnings = fitz.TOOLS.mupdf_warnings(reset=True)
    if warnings and any(token in warnings.lower() for token in FATAL_RENDER_ERRORS):
        raise ValueError(f'{label} contains an image that could not be decoded within the memory limit.')
    return pixmap


def render_gray_pixmap(page, matrix, page_number=None):
    import fitz

    return render_pixmap(page, matrix, fitz.csGRAY, page_number=page_number)


def analysis_image(page, page_number=None):
    import fitz
    import numpy as np

    scale = min(1250 / page.rect.width, 1780 / page.rect.height)
    pix = render_gray_pixmap(page, fitz.Matrix(scale, scale), page_number=page_number)
    return np.frombuffer(pix.samples, np.uint8).reshape(pix.height, pix.width).copy()


def estimate_staff_spacing(horiz_ink):
    """Estimate inter-staff-line spacing (px) via strip-wise FFT autocorrelation.

    Averaging across narrow vertical strips (~5% width) keeps 5-line periodicity
    sharp even when pages are tilted up to 5 deg or strongly curved.
    """
    import cv2
    import numpy as np

    height, width = horiz_ink.shape
    x0, x1 = int(width * 0.12), int(width * 0.88)
    n_strips = 16
    edges = np.linspace(x0, x1, n_strips + 1).astype(int)
    strips = np.empty((height, n_strips), dtype=np.float64)
    for s in range(n_strips):
        strips[:, s] = horiz_ink[:, edges[s]:max(edges[s] + 1, edges[s + 1])].mean(axis=1)
    # Remove slow vertical baseline per strip
    k = max(21, int(round(height * 0.025)) | 1)
    strips -= cv2.GaussianBlur(strips, (1, k), k / 5.0)
    # Vectorized autocorrelation summed across all 16 strips via zero-padded rFFT
    n_fft = 1 << int(math.ceil(math.log2(max(8, 2 * height))))
    spec = np.fft.rfft(strips, n=n_fft, axis=0)
    ac = np.fft.irfft(spec.real * spec.real + spec.imag * spec.imag, n=n_fft, axis=0)[:height].sum(axis=1)

    max_d = min(32, max(14, int(height * 0.022)))
    best_d = 6.0
    best_score = -1e18
    for d in range(3, max_d + 1):
        if 4 * d >= height:
            break
        # 5-line staff has strong positive peaks at d, 2d, 3d, 4d and negative troughs at 0.5d, 1.5d
        score = ac[d] + 0.85 * ac[2 * d] + 0.55 * ac[3 * d] + 0.25 * ac[4 * d]
        # Subtract mid-line troughs to strongly reject 2x/3x harmonic multiples!
        half_lo, half_hi = d // 2, (d + 1) // 2
        half_peak = max(ac[half_lo], ac[half_hi])
        if d >= 6 and half_peak > 0.35 * ac[d]:
            score -= 1.5 * half_peak
        if score > best_score:
            best_score = score
            best_d = float(d)
    di = int(best_d)
    if 3 < di < max_d:
        v0, v1, v2 = ac[di - 1], ac[di], ac[di + 1]
        denom = v0 - 2.0 * v1 + v2
        if abs(denom) > 1e-9:
            best_d += max(-0.45, min(0.45, 0.5 * (v0 - v2) / denom))
    return best_d


def detect_staff_geometry(gray, fixed_spacing=None, backend=None):
    """Detect 5-line staves and trace each staff center y(x) across its full width.

    Returns (profile, spacing, bbox) where profile entries contain linear tilt,
    nonlinear curvature sag, vertical RMS, and dense (xs, ys, ws) ridge samples.
    """
    if resolve_backend(backend) == 'rust':
        profile, spacing, bbox, _, _ = _load_rust_deskew().get_worker().detect_staff_geometry(
            gray, fixed_spacing=fixed_spacing, clean_borders=False
        )
        return profile, spacing, bbox

    import cv2
    import numpy as np

    height, width = gray.shape
    ink = (gray < 170).astype(np.uint8)
    # Short horizontal opening keeps curved/sloped staff lines (up to ~6 deg)
    # while eliminating vertical stems and isolated speckles.
    k_len = max(9, int(round(width * 0.0065)) | 1)
    horiz = cv2.morphologyEx(ink, cv2.MORPH_OPEN, np.ones((1, k_len), np.uint8))
    thick = cv2.morphologyEx(horiz, cv2.MORPH_OPEN, np.ones((4, 1), np.uint8))
    thin_horiz = cv2.subtract(horiz, thick)
    if thin_horiz.sum() < horiz.sum() * 0.2:
        thin_horiz = horiz

    d = float(fixed_spacing) if fixed_spacing is not None else estimate_staff_spacing(thin_horiz)
    if not (3.0 <= d <= 30.0):
        return [], d, None

    # 5-line vertical comb filter (positive at -2d,-d,0,+d,+2d; negative between lines).
    half_k = int(math.ceil(2.6 * d)) + 2
    ky = np.arange(-half_k, half_k + 1, dtype=np.float32)
    sigma = max(0.75, d * 0.22)
    comb = np.zeros_like(ky)
    for m in (-2.0, -1.0, 0.0, 1.0, 2.0):
        comb += np.exp(-0.5 * ((ky - m * d) / sigma) ** 2)
    for m in (-1.5, -0.5, 0.5, 1.5):
        comb -= 0.75 * np.exp(-0.5 * ((ky - m * d) / sigma) ** 2)
    comb -= comb.mean()
    comb /= (float(np.abs(comb).sum()) + 1e-6)

    sig_x = max(3.5, width * 0.0065)
    kw_x = int(round(sig_x * 4)) | 1
    h_smooth = cv2.GaussianBlur(thin_horiz.astype(np.float32), (kw_x, 1), sig_x)
    resp = np.maximum(cv2.filter2D(h_smooth, cv2.CV_32F, comb.reshape(-1, 1)), 0.0)

    # Locate main music body horizontally while ignoring outer 4.5% gutter margins.
    col_energy = resp[int(height * 0.03):int(height * 0.97), :].max(axis=0)
    interior = col_energy.copy()
    interior[:int(width * 0.045)] = 0.0
    interior[int(width * 0.955):] = 0.0
    pos = interior[interior > 0.01]
    if len(pos) < width * 0.25:
        return [], d, None
    thresh_col = max(0.05, float(np.percentile(pos, 50)) * 0.35)
    active_cols = np.flatnonzero(interior > thresh_col)
    if len(active_cols) < width * 0.25:
        return [], d, None
    splits = np.flatnonzero(np.diff(active_cols) > width * 0.02) + 1
    main_run = max(np.split(active_cols, splits), key=lambda r: r[-1] - r[0])
    x_left, x_right = int(main_run[0]), int(main_run[-1])
    if (x_right - x_left) < width * 0.30:
        return [], d, None

    # Sharper horizontal smoothing only along the outer 12% strips near x_left/x_right
    # to track tight spine curls without running a second full-page convolution.
    sig_edge = max(2.0, width * 0.0032)
    kw_edge = int(round(sig_edge * 4)) | 1
    edge_pad = kw_edge // 2 + 2
    span_w = max(1.0, x_right - x_left)
    edge_w = max(16, int(math.ceil(span_w * 0.12)))
    l0 = max(0, x_left - edge_pad)
    l1 = min(width, x_left + edge_w + edge_pad)
    r0 = max(0, x_right - edge_w - edge_pad)
    r1 = min(width, x_right + edge_pad)
    thin_f = thin_horiz.astype(np.float32)
    resp_edge_l = np.maximum(
        cv2.filter2D(cv2.GaussianBlur(thin_f[:, l0:l1], (kw_edge, 1), sig_edge), cv2.CV_32F, comb.reshape(-1, 1)), 0.0
    )
    resp_edge_r = np.maximum(
        cv2.filter2D(cv2.GaussianBlur(thin_f[:, r0:r1], (kw_edge, 1), sig_edge), cv2.CV_32F, comb.reshape(-1, 1)), 0.0
    )

    n_cols = 55
    inset = max(3.0, width * 0.0035)
    sample_xs = np.linspace(x_left + inset, x_right - inset, n_cols)

    min_sep = max(10, int(round(4.1 * d)))
    mid_idx = n_cols // 2
    mid_cols = [int(round(sample_xs[k])) for k in range(mid_idx - 2, mid_idx + 3)]
    mid_prof = resp[:, mid_cols].mean(axis=1)
    pos_prof = mid_prof[mid_prof > 0.01]
    if len(pos_prof) == 0:
        return [], d, None
    peak_thresh = max(0.045, float(np.percentile(pos_prof, 60)) * 0.32)
    dil = cv2.dilate(mid_prof.reshape(-1, 1), np.ones((2 * min_sep + 1, 1), np.uint8)).ravel()
    seed_ys = [int(y) for y in np.flatnonzero((mid_prof == dil) & (mid_prof >= peak_thresh))
               if 2.2 * d < y < height - 2.2 * d]

    search_r = max(3, int(round(d * 0.6)))

    def refine_peak(col_prof, center, thresh):
        c = int(round(center))
        lo, hi = max(1, c - search_r), min(height - 2, c + search_r)
        if lo >= hi:
            return np.nan, 0.0
        seg = col_prof[lo:hi + 1]
        bi = int(np.argmax(seg))
        val = float(seg[bi])
        if val < thresh:
            return np.nan, 0.0
        y_idx = lo + bi
        v0, v1, v2 = float(col_prof[y_idx - 1]), float(col_prof[y_idx]), float(col_prof[y_idx + 1])
        denom = v0 - 2.0 * v1 + v2
        delta = 0.5 * (v0 - v2) / denom if abs(denom) > 1e-6 else 0.0
        return y_idx + max(-0.5, min(0.5, delta)), val

    profile = []
    for sy in seed_ys:
        ys_arr = np.full(n_cols, np.nan, dtype=np.float64)
        ws_arr = np.zeros(n_cols, dtype=np.float64)
        y0, w0 = refine_peak(resp[:, int(round(sample_xs[mid_idx]))], sy, peak_thresh * 0.6)
        if np.isnan(y0):
            continue
        ys_arr[mid_idx], ws_arr[mid_idx] = y0, w0

        for direction in (1, -1):
            cur_y, cur_slope, coast = y0, 0.0, 0
            col_iter = range(mid_idx + 1, n_cols) if direction == 1 else range(mid_idx - 1, -1, -1)
            for c in col_iter:
                xi = int(round(sample_xs[c]))
                u = (sample_xs[c] - x_left) / span_w
                if u < 0.10 and l0 <= xi < l1:
                    col_prof = resp_edge_l[:, xi - l0]
                elif u > 0.90 and r0 <= xi < r1:
                    col_prof = resp_edge_r[:, xi - r0]
                else:
                    col_prof = resp[:, xi]
                pred = cur_y + cur_slope
                yp, wp = refine_peak(col_prof, pred, peak_thresh * 0.50)
                if not np.isnan(yp) and abs(yp - pred) <= search_r:
                    ys_arr[c], ws_arr[c] = yp, wp
                    step = max(-d * 0.45, min(d * 0.45, yp - cur_y))
                    cur_slope = 0.45 * cur_slope + 0.55 * step
                    cur_y = yp
                    coast = 0
                else:
                    coast += 1
                    cur_y = pred
                    if coast > 5:
                        break

        valid = np.isfinite(ys_arr)
        if valid.sum() < n_cols * 0.45:
            continue
        if valid[n_cols // 4:(3 * n_cols) // 4].sum() < 5:
            continue
        xs_v = sample_xs[valid]
        ys_v = ys_arr[valid]
        ws_v = ws_arr[valid]
        # Verify genuine 5-line periodicity around this staff band (rejects borders/text).
        coef = np.polyfit(xs_v, ys_v, 1)
        slope, intercept_x0 = float(coef[0]), float(coef[1])
        angle = float(np.degrees(np.arctan(slope)))
        if abs(angle) > 5.0:
            continue
        y_ref = float(np.median(ys_v))
        # Nonlinear sag relative to straight line (robust 5th..95th percentile + full ptp)
        lin_resid = ys_v - np.polyval(coef, xs_v)
        sag_norm = float(np.ptp(lin_resid) / height)
        rms_norm = float(np.sqrt(np.mean((ys_v - y_ref) ** 2)) / height)
        profile.append({
            'intercept': y_ref,
            'intercept_x0': intercept_x0,
            'slope': slope,
            'angle': angle,
            'sag': sag_norm,
            'rms': rms_norm,
            'xs': xs_v,
            'ys': ys_v,
            'ws': ws_v,
        })

    if not profile:
        return [], d, None

    # Final guard against non-staff periodic patterns (e.g. hatched tables or lined forms):
    # confirm at least one detected staff passes the 5-line check at its own angle
    # (testing median, min, and max angles so opposite-tilted inconsistent pages still register).
    ang_list = [row['angle'] for row in profile]
    check_angles = [float(np.median(ang_list)), float(min(ang_list)), float(max(ang_list))]
    if not any(has_staff(gray, ang) for ang in check_angles):
        return [], d, None

    profile.sort(key=lambda row: row['intercept'])
    y_top = min(row['intercept'] for row in profile) - 2.4 * d
    y_bot = max(row['intercept'] for row in profile) + 2.4 * d
    return profile, d, (x_left, y_top, x_right, y_bot)


def staff_profile(gray, fixed_spacing=None, backend=None):
    """Measure distinct staves throughout the page, automatically ignoring titles."""
    profile, _, _ = detect_staff_geometry(gray, fixed_spacing=fixed_spacing, backend=backend)
    return profile


def natural_cubic_spline_basis(x, knots):
    """Natural cubic spline basis: smooth cubic inside [t_0, t_{K-1}], linear outside."""
    import numpy as np

    x = np.asarray(x, dtype=np.float64)
    t = np.asarray(knots, dtype=np.float64)
    k_count = len(t)

    def d_func(u, k):
        tk = t[k]
        t_last = t[-1]
        return (np.maximum(u - tk, 0.0) ** 3 - np.maximum(u - t_last, 0.0) ** 3) / (t_last - tk)

    basis = np.empty((len(x), k_count), dtype=np.float64)
    basis[:, 0] = 1.0
    basis[:, 1] = x
    d_last = d_func(x, k_count - 2)
    for k in range(k_count - 2):
        basis[:, k + 2] = d_func(x, k) - d_last
    return basis


def damp_outside(u, lo, hi, tau):
    """Smooth C1 coordinate clamping so extrapolation into outer margins stays gentle."""
    import numpy as np

    out = u.copy()
    below = u < lo
    if np.any(below):
        out[below] = lo - tau * np.tanh((lo - u[below]) / tau)
    above = u > hi
    if np.any(above):
        out[above] = hi + tau * np.tanh((u[above] - hi) / tau)
    return out


def fit_vertical_warp(profile, shape, bbox):
    """Fit smooth 2D vertical warp dy(x, y) with Chebyshev-clustered x-knots near edges."""
    import numpy as np

    height, width = shape
    _, y_top, _, y_bot = bbox
    all_x, all_y, all_dy, all_w = [], [], [], []
    for row in profile:
        y_ref = row['intercept']
        all_x.append(row['xs'] / width)
        all_y.append(np.full_like(row['xs'], y_ref / height))
        all_dy.append((row['ys'] - y_ref) / height)
        all_w.append(row['ws'])
    all_x = np.concatenate(all_x)
    all_y = np.concatenate(all_y)
    all_dy = np.concatenate(all_dy)
    all_w = np.concatenate(all_w)

    xl_n, xr_n = float(all_x.min()), float(all_x.max())
    yt_n = max(0.02, y_top / height)
    yb_n = min(0.98, y_bot / height)

    # 9 Chebyshev knots across [xl_n, xr_n] capture tight curls near the book spine.
    cheb = 0.5 * (1.0 - np.cos(np.pi * np.linspace(0.0, 1.0, 9)))
    kx = xl_n + cheb * (xr_n - xl_n)
    use_y_spline = (len(profile) >= 6 and (yb_n - yt_n) > 0.35)
    ky = np.linspace(yt_n, yb_n, 3) if use_y_spline else None

    def build_design(xn, yn):
        bx = natural_cubic_spline_basis(xn, kx)
        by = natural_cubic_spline_basis(yn, ky) if use_y_spline else np.column_stack([np.ones_like(yn), yn])
        px, py = bx.shape[1], by.shape[1]
        return (bx[:, :, None] * by[:, None, :]).reshape(len(xn), px * py), px, py

    design, px, py = build_design(all_x, all_y)
    reg = np.zeros(px * py, dtype=np.float64)
    for ix in range(px):
        for iy in range(py):
            idx = ix * py + iy
            pen = 0.0
            if ix >= 2:
                pen += 5e-5
            if iy >= 2:
                pen += 4e-4
            if ix >= 2 and iy >= 2:
                pen += 1.5e-3
            reg[idx] = pen
    reg_mat = np.diag(np.sqrt(reg))

    base_w = all_w / (float(np.median(all_w)) + 1e-9)
    weights = base_w.copy()
    coef = None
    for _ in range(10):
        sw = np.sqrt(weights)
        a_aug = np.vstack([design * sw[:, None], reg_mat])
        b_aug = np.concatenate([all_dy * sw, np.zeros(px * py)])
        coef, *_ = np.linalg.lstsq(a_aug, b_aug, rcond=None)
        resid = all_dy - design @ coef
        mad = max(float(np.median(np.abs(resid))) * 1.4826, 0.25 / height)
        huber = np.minimum(1.0, 2.0 * mad / np.maximum(np.abs(resid), 1e-12))
        weights = base_w * huber

    coef_grid = coef.reshape(px, py)

    def eval_dy(xn_grid, yn_grid):
        xc = damp_outside(xn_grid, xl_n, xr_n, tau=0.055)
        yc = damp_outside(yn_grid, yt_n, yb_n, tau=0.08)
        bx = natural_cubic_spline_basis(xc, kx)
        by = natural_cubic_spline_basis(yc, ky) if use_y_spline else np.column_stack([np.ones_like(yc), yc])
        return (by @ coef_grid.T) @ bx.T

    return eval_dy


def detect_systems(gray_yrect, profile, spacing, bbox):
    """Group staves into distinct musical systems so barlines never bridge breaks."""
    height, width = gray_yrect.shape
    x_left, y_top, x_right, y_bot = bbox
    if len(profile) <= 1:
        return [(y_top, y_bot)]
    ink = (gray_yrect < 175)
    xl0, xl1 = max(0, int(x_left - width * 0.015)), min(width, int(x_left + width * 0.015))
    xr0, xr1 = max(0, int(x_right - width * 0.015)), min(width, int(x_right + width * 0.015))

    systems = []
    cur_start = profile[0]['intercept']
    for k in range(len(profile) - 1):
        y1, y2 = profile[k]['intercept'], profile[k + 1]['intercept']
        gap_top, gap_bot = int(round(y1 + 2.3 * spacing)), int(round(y2 - 2.3 * spacing))
        is_break = False
        if gap_bot - gap_top >= max(6, int(round(spacing * 1.5))):
            left_cov = float(ink[gap_top:gap_bot, xl0:xl1].mean(axis=0).max()) if xl1 > xl0 else 0.0
            right_cov = float(ink[gap_top:gap_bot, xr0:xr1].mean(axis=0).max()) if xr1 > xr0 else 0.0
            if max(left_cov, right_cov) < 0.45:
                is_break = True
        if is_break:
            systems.append((max(0.0, cur_start - 2.4 * spacing), min(float(height), y1 + 2.4 * spacing)))
            cur_start = y2
    systems.append((max(0.0, cur_start - 2.4 * spacing), min(float(height), profile[-1]['intercept'] + 2.4 * spacing)))
    return systems


def trace_barlines_in_systems(gray_yrect, systems, spacing, bbox):
    """Trace contiguous vertical barline segments strictly inside each system."""
    import cv2
    import numpy as np

    height, width = gray_yrect.shape
    x_left, _, x_right, _ = bbox
    ink = (gray_yrect < 175).astype(np.uint8)
    ink_d = cv2.dilate(ink, np.ones((1, 3), np.uint8))
    kv = max(21, int(round(max(spacing * 3.8, height * 0.018))) | 1)
    vert = cv2.bitwise_and(cv2.morphologyEx(ink_d, cv2.MORPH_OPEN, np.ones((kv, 1), np.uint8)), ink_d)
    pad = int(round(width * 0.01))
    vert[:, :max(0, int(x_left) - pad)] = 0
    vert[:, min(width, int(x_right) + pad):] = 0

    segments = []
    min_seg_h = max(int(height * 0.08), int(round(spacing * 14)))
    for sys_top, sys_bot in systems:
        sy0, sy1 = max(0, int(round(sys_top))), min(height, int(round(sys_bot)))
        if sy1 - sy0 < min_seg_h:
            continue
        sub = vert[sy0:sy1, :]
        num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(sub, connectivity=8)
        for lbl in range(1, num_labels):
            bx, by, bw, bh, _ = stats[lbl]
            if bh < min_seg_h or bw > max(12, int(bh * 0.07) + 8):
                continue
            n_bins = max(5, min(28, int(round(bh / max(18.0, height * 0.025)))))
            bin_edges = np.linspace(by, by + bh, n_bins + 1).astype(int)
            comp_mask = (labels[by:by + bh, bx:bx + bw] == lbl)
            gray_sub = np.maximum(195.0 - gray_yrect[sy0 + by:sy0 + by + bh, bx:bx + bw].astype(np.float64), 0.0) * comp_mask
            ys_pts, xs_pts, ws_pts = [], [], []
            for b in range(n_bins):
                r0 = bin_edges[b] - by
                r1 = max(r0 + 1, bin_edges[b + 1] - by)
                col_mass = gray_sub[r0:r1, :].sum(axis=0)
                tot = float(col_mass.sum())
                if tot <= 0:
                    continue
                active_x = np.flatnonzero(col_mass > col_mass.max() * 0.25)
                if len(active_x) == 0 or (active_x[-1] - active_x[0]) > 10:
                    continue
                xs_pts.append(bx + float(np.dot(np.arange(bw), col_mass) / tot))
                ys_pts.append(sy0 + by + 0.5 * (r0 + r1))
                ws_pts.append(math.sqrt(tot))
            if len(ys_pts) >= 4:
                ys_arr = np.array(ys_pts, dtype=np.float64)
                xs_arr = np.array(xs_pts, dtype=np.float64)
                ws_arr = np.array(ws_pts, dtype=np.float64)
                coef = np.polyfit(ys_arr, xs_arr, 1)
                if abs(math.degrees(math.atan(coef[0]))) > 5.0:
                    continue
                lin_res = float(np.sqrt(np.mean((xs_arr - np.polyval(coef, ys_arr)) ** 2)))
                if lin_res > max(3.5, width * 0.003):
                    continue
                segments.append({'x_ref': float(np.median(xs_arr)), 'ys': ys_arr, 'xs': xs_arr, 'ws': ws_arr, 'height': bh})
    return segments


def fit_horizontal_warp(gray_yrect, eval_dy, profile, spacing, bbox):
    """Fit smooth 2D horizontal warp dx(x, y) from demeaned per-system barlines + orthogonality."""
    import numpy as np

    height, width = gray_yrect.shape
    x_left, y_top, x_right, y_bot = bbox
    systems = detect_systems(gray_yrect, profile, spacing, bbox)
    segments = trace_barlines_in_systems(gray_yrect, systems, spacing, bbox)

    xl_n, xr_n = max(0.02, x_left / width), min(0.98, x_right / width)
    yt_n, yb_n = max(0.02, y_top / height), min(0.98, y_bot / height)
    kx = np.linspace(xl_n, xr_n, 3)
    ky = np.linspace(yt_n, yb_n, 4)

    def build_dx_design(xn, yn):
        bx = natural_cubic_spline_basis(xn, kx)
        by = natural_cubic_spline_basis(yn, ky)
        px, py = bx.shape[1], by.shape[1]
        return (bx[:, :, None] * by[:, None, :]).reshape(len(xn), px * py), px, py

    # Orthogonality prior: d(dx)/dy = -d(dy)/dx across score body.
    gx = np.linspace(xl_n, xr_n, 16)
    gy = np.linspace(yt_n, yb_n, 16)
    dy_g = eval_dy(gx, gy) * height
    dydx_g = np.gradient(dy_g, gx * width, axis=1)
    dx_ortho_px = -np.cumsum(dydx_g, axis=0) * ((gy[1] - gy[0]) * height)
    dx_ortho_px -= dx_ortho_px[len(gy) // 2:len(gy) // 2 + 1, :]
    dx_ortho_n = dx_ortho_px / width

    grid_x, grid_y = np.meshgrid(gx, gy)
    a_prior_raw, px, py = build_dx_design(grid_x.ravel(), grid_y.ravel())
    a_prior = a_prior_raw.reshape(len(gy), len(gx), px * py)
    a_prior = (a_prior - a_prior.mean(axis=0, keepdims=True)).reshape(-1, px * py)
    b_prior = (dx_ortho_n - dx_ortho_n.mean(axis=0, keepdims=True)).ravel()

    total_bar_h = sum(seg['height'] for seg in segments)
    bar_x_span = (max(s['x_ref'] for s in segments) - min(s['x_ref'] for s in segments)) / width if len(segments) >= 2 else 0.0
    has_strong_bars = (len(segments) >= 3 and bar_x_span > 0.25 and total_bar_h >= height * 0.5)

    reg = np.zeros(px * py, dtype=np.float64)
    for ix in range(px):
        for iy in range(py):
            idx = ix * py + iy
            pen = 1e-5
            if ix >= 2:
                pen += 4e-4
            if iy >= 2:
                pen += 4e-4
            if ix >= 2 and iy >= 2:
                pen += 1.5e-3
            reg[idx] = pen
    reg_mat = np.diag(np.sqrt(reg))

    a_zero, _, _ = build_dx_design(gx, np.full_like(gx, 0.5 * (yt_n + yb_n)))
    a_zero = a_zero.mean(axis=0, keepdims=True) * 2.0

    def solve_prior_only():
        a_aug = np.vstack([a_prior, a_zero, reg_mat])
        b_aug = np.concatenate([b_prior, [0.0], np.zeros(px * py)])
        coef_p, *_ = np.linalg.lstsq(a_aug, b_aug, rcond=None)
        return coef_p

    if not has_strong_bars:
        coef = solve_prior_only()
    else:
        a_bars_list, b_bars_list, w_bars_list = [], [], []
        for seg in segments:
            a_s, _, _ = build_dx_design(np.full_like(seg['ys'], seg['x_ref'] / width), seg['ys'] / height)
            ws = seg['ws'] / (float(seg['ws'].sum()) + 1e-9)
            a_bars_list.append(a_s - (ws[:, None] * a_s).sum(axis=0, keepdims=True))
            b_bars_list.append((seg['xs'] - float(np.dot(ws, seg['xs']))) / width)
            w_bars_list.append(np.full(len(seg['ys']), math.sqrt(seg['height'] / height), dtype=np.float64))
        a_bars = np.vstack(a_bars_list)
        b_bars = np.concatenate(b_bars_list)
        base_w = np.concatenate(w_bars_list)
        base_w /= (float(np.median(base_w)) + 1e-9)
        prior_w = math.sqrt(max(0.05, 0.12 * len(b_bars) / max(1, len(b_prior))))
        a_pr_w, b_pr_w = a_prior * prior_w, b_prior * prior_w

        weights = base_w.copy()
        coef = None
        for _ in range(8):
            sw = np.sqrt(weights)
            a_aug = np.vstack([a_bars * sw[:, None], a_pr_w, a_zero, reg_mat])
            b_aug = np.concatenate([b_bars * sw, b_pr_w, [0.0], np.zeros(px * py)])
            coef, *_ = np.linalg.lstsq(a_aug, b_aug, rcond=None)
            resid = b_bars - a_bars @ coef
            mad = max(float(np.median(np.abs(resid))) * 1.4826, 0.3 / width)
            weights = base_w * np.minimum(1.0, 2.0 * mad / np.maximum(np.abs(resid), 1e-12))

        bar_rms_px = float(np.sqrt(np.mean(((b_bars - a_bars @ coef) * width) ** 2)))
        before_bar_rms = float(np.sqrt(np.mean((b_bars * width) ** 2)))
        if bar_rms_px > max(3.0, before_bar_rms * 0.85):
            coef = solve_prior_only()

    coef_grid = coef.reshape(px, py)

    def eval_dx(xn_grid, yn_grid):
        xc = damp_outside(xn_grid, xl_n, xr_n, tau=0.06)
        yc = damp_outside(yn_grid, yt_n, yb_n, tau=0.08)
        bx = natural_cubic_spline_basis(xc, kx)
        by = natural_cubic_spline_basis(yc, ky)
        return (by @ coef_grid.T) @ bx.T

    return eval_dx


def build_surface_warp(gray, profile, spacing, bbox, backend=None):
    """Build verified smooth 2D displacement control grids (128x128) or return None."""
    if resolve_backend(backend) == 'rust':
        return _load_rust_deskew().get_worker().build_surface_warp(gray, profile, spacing, bbox)

    import cv2
    import numpy as np

    height, width = gray.shape
    eval_dy = fit_vertical_warp(profile, (height, width), bbox)
    gx = np.linspace(0.0, 1.0, 128)
    gy = np.linspace(0.0, 1.0, 128)
    dy_g = eval_dy(gx, gy)
    ddy_dy = np.gradient(dy_g, gy, axis=0)
    if float(1.0 + ddy_dy.min()) < 0.75 or float(1.0 + ddy_dy.max()) > 1.35:
        return None

    # Apply vertical warp at analysis scale for barline tracking.
    dy_a = cv2.resize(dy_g.astype(np.float32), (width, height), interpolation=cv2.INTER_CUBIC) * height
    xx, yy = np.meshgrid(np.arange(width, dtype=np.float32), np.arange(height, dtype=np.float32))
    gray_yrect = cv2.remap(gray, xx, (yy + dy_a).astype(np.float32), cv2.INTER_LINEAR,
                           borderMode=cv2.BORDER_CONSTANT, borderValue=255)
    eval_dx = fit_horizontal_warp(gray_yrect, eval_dy, profile, spacing, bbox)
    del gray_yrect
    dx_g = eval_dx(gx, gy)
    ddx_dx = np.gradient(dx_g, gx, axis=1)
    if float(1.0 + ddx_dx.min()) < 0.80 or float(1.0 + ddx_dx.max()) > 1.25:
        dx_g = np.zeros_like(dx_g)

    # Compose combined displacement on the compact 128x128 control grid:
    # (x, y) -> (x + dx(x, y), y + dy(x + dx(x, y), y)).
    grid_x, grid_y = np.meshgrid(gx, gy)
    x_mid = np.clip(grid_x + dx_g, 0.0, 1.0)
    dy_comb_g = cv2.remap(
        dy_g.astype(np.float32),
        (x_mid * (len(gx) - 1)).astype(np.float32),
        (grid_y * (len(gy) - 1)).astype(np.float32),
        cv2.INTER_LINEAR,
        borderMode=cv2.BORDER_REPLICATE,
    ).astype(np.float32)
    dx_comb_g = dx_g.astype(np.float32)

    # Low-resolution verification candidate.
    dx_a = cv2.resize(dx_comb_g, (width, height), interpolation=cv2.INTER_CUBIC) * width
    dy_comb_a = cv2.resize(dy_comb_g, (width, height), interpolation=cv2.INTER_CUBIC) * height
    candidate = cv2.remap(gray, (xx + dx_a).astype(np.float32), (yy + dy_comb_a).astype(np.float32),
                          cv2.INTER_CUBIC, borderMode=cv2.BORDER_CONSTANT, borderValue=255)
    return dx_comb_g, dy_comb_g, candidate


def remap_tiled(source_img, dx_grid, dy_grid, border_value):
    """Apply smooth 2D remap in 512-row horizontal bands to keep peak RAM tiny."""
    import cv2
    import numpy as np

    height, width = source_img.shape[:2]
    out = np.empty_like(source_img)
    grid_h = dx_grid.shape[0]
    band_h = 512
    x_base = np.arange(width, dtype=np.float32)
    scale_y = float(grid_h - 1) / max(1, height - 1)

    for y0 in range(0, height, band_h):
        y1 = min(height, y0 + band_h)
        bh = y1 - y0
        gy_b = np.arange(y0, y1, dtype=np.float32) * np.float32(scale_y)
        iy0 = np.clip(np.floor(gy_b).astype(np.int32), 0, grid_h - 2)
        fy = (gy_b - iy0.astype(np.float32))[:, None]
        one_minus_fy = np.float32(1.0) - fy
        dx_y = (dx_grid[iy0] * one_minus_fy + dx_grid[iy0 + 1] * fy).astype(np.float32, copy=False)
        dy_y = (dy_grid[iy0] * one_minus_fy + dy_grid[iy0 + 1] * fy).astype(np.float32, copy=False)
        dx_band = cv2.resize(dx_y, (width, bh), interpolation=cv2.INTER_LINEAR) * np.float32(width)
        dy_band = cv2.resize(dy_y, (width, bh), interpolation=cv2.INTER_LINEAR) * np.float32(height)
        y_base = np.arange(y0, y1, dtype=np.float32)
        out[y0:y1] = cv2.remap(
            source_img,
            (x_base[None, :] + dx_band).astype(np.float32, copy=False),
            (y_base[:, None] + dy_band).astype(np.float32, copy=False),
            cv2.INTER_CUBIC,
            borderMode=cv2.BORDER_CONSTANT,
            borderValue=border_value,
        )
    return out


def encode_ccitt4_strips(gray_img, threshold=128):
    """Binarize grayscale image at exact midpoint (128) to avoid starburst moire."""
    from PIL import Image

    height, width = gray_img.shape
    pil_mono = Image.fromarray(gray_img >= threshold)
    buf = BytesIO()
    pil_mono.save(buf, format='TIFF', compression='group4', tiffinfo={278: height})
    pil_mono.close()
    buf.seek(0)
    with Image.open(buf) as image:
        if image.tag_v2.get(259) != 4 or image.mode != '1':
            raise ValueError('CCITT Group 4 encoding failed.')
        offsets = image.tag_v2[273]
        lengths = image.tag_v2[279]
        rows_per_strip = image.tag_v2[278]
        black_is_one = (image.tag_v2[262] != 0)
    tiff = buf.getvalue()
    buf.close()
    strips = []
    for idx, (offset, length) in enumerate(zip(offsets, lengths)):
        top = idx * rows_per_strip
        rows = min(rows_per_strip, height - top)
        if rows > 0:
            strips.append((top, rows, tiff[offset:offset + length]))
    return width, height, black_is_one, strips


def clean_frame_borders(img, fill_value=255, backend=None):
    """Remove thin dark scanner border strips directly touching the outer 4 image edges.

    Only removes dark connected components touching the outermost 3-pixel boundary
    that stay strictly inside a narrow outer margin (< 1.8% top/bottom, < 0.6% left/right).
    """
    if resolve_backend(backend) == 'rust':
        cleaned, _ = _load_rust_deskew().get_worker().clean_frame_borders(img, fill_value=fill_value)
        return cleaned

    import cv2
    import numpy as np

    gray = cv2.cvtColor(img, cv2.COLOR_RGB2GRAY) if img.ndim == 3 else img
    height, width = gray.shape
    ink = (gray < 170).astype(np.uint8)
    out = img.copy()
    max_h = max(8, int(height * 0.018))

    for is_top in (True, False):
        y0, y1 = (0, max_h * 2) if is_top else (height - max_h * 2, height)
        strip = ink[y0:y1, :]
        if strip.sum() == 0:
            continue
        num, labels, stats, _ = cv2.connectedComponentsWithStats(strip, connectivity=8)
        for lbl in range(1, num):
            bx, by, bw, bh, _ = stats[lbl]
            touches_edge = (by <= 2) if is_top else (by + bh >= strip.shape[0] - 3)
            if touches_edge and bh <= max_h:
                mask = (labels[by:by + bh, bx:bx + bw] == lbl)
                out[y0 + by:y0 + by + bh, bx:bx + bw][mask] = fill_value

    thin_w = max(5, int(width * 0.006))
    for is_left in (True, False):
        x0, x1 = (0, thin_w * 2) if is_left else (width - thin_w * 2, width)
        strip = ink[:, x0:x1]
        if strip.sum() == 0:
            continue
        num, labels, stats, _ = cv2.connectedComponentsWithStats(strip, connectivity=8)
        for lbl in range(1, num):
            bx, by, bw, bh, _ = stats[lbl]
            touches_edge = (bx <= 2) if is_left else (bx + bw >= strip.shape[1] - 3)
            if touches_edge and bw <= thin_w:
                mask = (labels[by:by + bh, bx:bx + bw] == lbl)
                out[by:by + bh, x0 + bx:x0 + bx + bw][mask] = fill_value
    return out


def compute_gutter_seams(gray, bbox=None, backend=None):
    """Detect facing-page gutter bleed / spine split on left and right edges safely.

    Returns dict with optional normalized 'left_seam' / 'right_seam' arrays lying
    strictly inside a clean white corridor between outer gutter bleed and real page ink.
    """
    if resolve_backend(backend) == 'rust':
        return _load_rust_deskew().get_worker().compute_gutter_seams(gray, bbox=bbox)

    import cv2
    import numpy as np

    height, width = gray.shape
    x_left, _, x_right, _ = bbox if bbox is not None else (width * 0.10, height * 0.05, width * 0.90, height * 0.95)
    ink = (gray < 185).astype(np.uint8)
    result = {'left_seam': None, 'right_seam': None}

    for side in ('left', 'right'):
        if side == 'left':
            zone_w = min(int(width * 0.085), max(0, int(x_left) - int(width * 0.006)))
            if zone_w < 16:
                continue
            strip_m = ink[:, :zone_w][:, ::-1]
        else:
            x0 = max(int(width * 0.915), int(x_right) + int(width * 0.005))
            zone_w = width - x0
            if zone_w < 16:
                continue
            strip_m = ink[:, x0:]

        sw = strip_m.shape[1]
        outer_55 = min(sw, max(10, int(width * 0.055)))
        outer_slice = strip_m[:, sw - outer_55:]
        col_cov = cv2.dilate(outer_slice, np.ones((1, 7), np.uint8)).mean(axis=0)
        has_spine_line = float(col_cov.max()) >= 0.22

        outer_35 = min(sw, max(8, int(width * 0.035)))
        deciles_hit = sum(
            1 for d_i in range(10)
            if strip_m[int(height * d_i / 10):int(height * (d_i + 1) / 10), sw - outer_35:].sum() >= 6
        )
        has_facing_bleed = (deciles_hit >= 3)
        if not (has_spine_line or has_facing_bleed):
            continue

        bleed_seed = np.zeros_like(strip_m)
        if has_facing_bleed:
            bleed_seed[:, sw - outer_35:] = strip_m[:, sw - outer_35:]
        c_spine_inner = None
        if has_spine_line:
            spine_cols = np.flatnonzero(col_cov >= 0.20)
            if len(spine_cols) > 0:
                c_spine_inner = max(0, sw - outer_55 + int(spine_cols[0]) - 2)
                bleed_seed[:, c_spine_inner:] = strip_m[:, c_spine_inner:]

        bridged = cv2.dilate(strip_m, np.ones((3, 3), np.uint8))
        num_cc, cc_labels, cc_stats, _ = cv2.connectedComponentsWithStats(bridged, connectivity=8)
        bleed_mask = np.zeros_like(strip_m)
        keep_mask = np.zeros_like(strip_m)
        for lbl in range(1, num_cc):
            bx, by, bw, bh, _ = cc_stats[lbl]
            comp = (cc_labels[by:by + bh, bx:bx + bw] == lbl)
            if bx <= 2 and (bx + bw) < sw - 4:
                keep_mask[by:by + bh, bx:bx + bw][comp] = 1
                continue
            if np.any(bleed_seed[by:by + bh, bx:bx + bw][comp]):
                touches_outer = (bx + bw) >= sw - max(6, int(width * 0.02))
                is_tall_spine = bh >= height * 0.15
                on_or_outside_spine = (c_spine_inner is not None and (bx + bw) >= c_spine_inner)
                if touches_outer or is_tall_spine or on_or_outside_spine or (bx >= sw - outer_35):
                    bleed_mask[by:by + bh, bx:bx + bw][comp] = 1
                else:
                    keep_mask[by:by + bh, bx:bx + bw][comp] = 1
            else:
                keep_mask[by:by + bh, bx:bx + bw][comp] = 1

        if bleed_mask.sum() < 40:
            continue

        keep_block = cv2.dilate(keep_mask, np.ones((7, 9), np.uint8))
        bleed_block = cv2.dilate(bleed_mask, np.ones((7, 7), np.uint8))
        step_y = 4
        nh = (height + step_y - 1) // step_y
        dp_cost = np.zeros((nh, sw), dtype=np.float32)
        outer_pref = np.linspace(0.0, 20.0, sw, dtype=np.float32)
        for r in range(nh):
            r0, r1 = r * step_y, min(height, (r + 1) * step_y)
            kb = keep_block[r0:r1, :].max(axis=0)
            bb = bleed_block[r0:r1, :].max(axis=0)
            keep_to_right = np.cumsum(kb[::-1])[::-1]
            bleed_to_left = np.cumsum(bb)
            row_c = (
                (keep_to_right > 0) * np.float32(50000.0)
                + (bleed_to_left > 0) * np.float32(8000.0)
                + (kb > 0) * np.float32(100000.0)
                + (bb > 0) * np.float32(2000.0)
                - outer_pref
            )
            row_c[:3] += 5000.0
            row_c[sw - 2:] += 5000.0
            dp_cost[r] = row_c

        dp = np.zeros_like(dp_cost)
        back = np.zeros((nh, sw), dtype=np.int32)
        dp[0] = dp_cost[0]
        col_idx = np.arange(sw, dtype=np.int32)
        for r in range(1, nh):
            prev = dp[r - 1]
            for dx_i, dx in enumerate((-2, -1, 0, 1, 2)):
                shifted = np.full(sw, 1e12, dtype=np.float32)
                if dx < 0:
                    shifted[-dx:] = prev[:sw + dx]
                elif dx > 0:
                    shifted[:sw - dx] = prev[dx:]
                else:
                    shifted[:] = prev
                cand = shifted + dp_cost[r] + abs(dx) * 3.0
                if dx_i == 0:
                    dp[r] = cand
                    back[r] = np.clip(col_idx + dx, 0, sw - 1)
                else:
                    better = cand < dp[r]
                    dp[r, better] = cand[better]
                    back[r, better] = np.clip(col_idx[better] + dx, 0, sw - 1)

        seam_r = np.zeros(nh, dtype=np.int32)
        seam_r[-1] = int(np.argmin(dp[-1]))
        for r in range(nh - 2, -1, -1):
            seam_r[r] = back[r + 1, seam_r[r + 1]]

        seam_m = np.interp(np.arange(height), np.arange(nh) * step_y + step_y * 0.5, seam_r)
        seam_m = cv2.GaussianBlur(seam_m.reshape(-1, 1).astype(np.float32), (1, 31), 5.0).ravel()

        keep_clipped = 0
        bleed_removed = 0
        for y in range(height):
            xc = int(round(seam_m[y]))
            if 0 <= xc < sw:
                keep_clipped += int(keep_mask[y, xc:].sum())
                bleed_removed += int(bleed_mask[y, xc:].sum())
        if keep_clipped > 10 or bleed_removed < 40:
            continue

        if side == 'left':
            result['left_seam'] = np.clip((zone_w - 1.0 - seam_m) / width, 0.0, 0.10)
        else:
            result['right_seam'] = np.clip((x0 + seam_m) / width, 0.90, 1.0)

    return result


def estimate_paper_color(img):
    """Estimate bright paper background color for RGB margin filling."""
    import numpy as np

    if img.ndim != 3:
        return 255
    sample = img[::8, ::8].reshape(-1, 3)
    luma = sample.mean(axis=1)
    bright = sample[luma >= np.percentile(luma, 80)]
    if len(bright) == 0:
        return (255, 255, 255)
    med = np.median(bright, axis=0).astype(np.uint8)
    return (int(med[0]), int(med[1]), int(med[2]))


def apply_gutter_seams(img, seams, fill_value=255):
    """Whiten (or paper-fill) pixels outside detected normalized left/right gutter seams."""
    import numpy as np

    height, width = img.shape[:2]
    out = img.copy()
    cols = np.arange(width, dtype=np.float32)[None, :]
    if seams.get('left_seam') is not None:
        xs = np.interp(
            np.linspace(0.0, 1.0, height),
            np.linspace(0.0, 1.0, len(seams['left_seam'])),
            seams['left_seam'],
        ) * width
        out[cols < xs[:, None]] = fill_value
    if seams.get('right_seam') is not None:
        xs = np.interp(
            np.linspace(0.0, 1.0, height),
            np.linspace(0.0, 1.0, len(seams['right_seam'])),
            seams['right_seam'],
        ) * width
        out[cols >= xs[:, None]] = fill_value
    return out


def page_scan_properties(page):
    """Inspect visible full-page scan density, bit depth, color mode, and lossy filter."""
    bounds = page.rect
    densities = []
    bpcs = []
    has_color = False
    has_lossy = False
    for image in page.get_images(full=True):
        xref, _, w_px, h_px, bpc, colorspace = image[:6]
        filt = image[8] if len(image) > 8 else ''
        for rect, transform in page.get_image_rects(xref, transform=True):
            visible = rect & bounds
            if visible.width < 0.5 * bounds.width or visible.height < 0.5 * bounds.height:
                continue
            x_length = math.hypot(transform.a, transform.b)
            y_length = math.hypot(transform.c, transform.d)
            if x_length > 0 and y_length > 0:
                densities.extend([w_px / x_length, h_px / y_length])
                bpcs.append(bpc)
                if bpc > 1 and colorspace not in ('DeviceGray', 'CalGray', ''):
                    has_color = True
                if filt in ('DCTDecode', 'JPXDecode'):
                    has_lossy = True
    scale = max(densities, default=300.0 / 72.0)
    is_1bit = bool(bpcs) and all(b == 1 for b in bpcs)
    return scale, is_1bit, has_color, has_lossy


def insert_raster_page(output, page_rect, raster, is_1bit, has_color, has_lossy):
    """Write a processed raster (1-bit CCITT4, grayscale Flate, or RGB) into a new PDF page."""
    import fitz
    from PIL import Image

    height, width = raster.shape[:2]
    target = output.new_page(width=page_rect.width, height=page_rect.height)
    if has_color:
        if has_lossy or width * height > 4_000_000:
            buf = BytesIO()
            Image.fromarray(raster, mode='RGB').save(buf, format='JPEG', quality=90, optimize=True)
            data = buf.getvalue()
            buf.close()
            xref = output.get_new_xref()
            output.update_object(
                xref,
                f'<< /Type /XObject /Subtype /Image /Width {width} /Height {height} '
                f'/BitsPerComponent 8 /ColorSpace /DeviceRGB /Filter /DCTDecode >>',
            )
            output.update_stream(xref, data, compress=False)
            output.xref_set_key(xref, 'Filter', '/DCTDecode')
            target.insert_image(target.rect, xref=xref, keep_proportion=False)
        else:
            compressed = zlib.compress(raster, level=6)
            xref = output.get_new_xref()
            output.update_object(
                xref,
                f'<< /Type /XObject /Subtype /Image /Width {width} /Height {height} '
                f'/BitsPerComponent 8 /ColorSpace /DeviceRGB >>',
            )
            output.update_stream(xref, compressed, compress=False)
            output.xref_set_key(xref, 'Filter', '/FlateDecode')
            target.insert_image(target.rect, xref=xref, keep_proportion=False)
        return
    if is_1bit:
        ew, eh, black_is_one, strips = encode_ccitt4_strips(raster, threshold=128)
        black_str = 'true' if black_is_one else 'false'
        for top, rows, data in strips:
            xref = output.get_new_xref()
            output.update_object(
                xref,
                f'<< /Type /XObject /Subtype /Image /Width {ew} /Height {rows} '
                f'/BitsPerComponent 1 /ColorSpace /DeviceGray /Filter /CCITTFaxDecode '
                f'/DecodeParms << /K -1 /Columns {ew} /Rows {rows} /BlackIs1 {black_str} >> >>',
            )
            output.update_stream(xref, data, compress=False)
            output.xref_set_key(xref, 'Filter', '/CCITTFaxDecode')
            output.xref_set_key(
                xref,
                'DecodeParms',
                f'<< /K -1 /Columns {ew} /Rows {rows} /BlackIs1 {black_str} >>',
            )
            rect = fitz.Rect(0, top / eh * page_rect.height, page_rect.width, (top + rows) / eh * page_rect.height)
            target.insert_image(rect, xref=xref, keep_proportion=False)
    else:
        compressed = zlib.compress(raster, level=6)
        xref = output.get_new_xref()
        output.update_object(
            xref,
            f'<< /Type /XObject /Subtype /Image /Width {width} /Height {height} '
            f'/BitsPerComponent 8 /ColorSpace /DeviceGray >>',
        )
        output.update_stream(xref, compressed, compress=False)
        output.xref_set_key(xref, 'Filter', '/FlateDecode')
        target.insert_image(target.rect, xref=xref, keep_proportion=False)


def insert_ccitt4_page(output, page_rect, width, height, data, black_is_one=False):
    """Write a single-strip 1-bit CCITT Group 4 image stream directly into a new PDF page."""
    black_str = 'true' if black_is_one else 'false'
    target = output.new_page(width=page_rect.width, height=page_rect.height)
    xref = output.get_new_xref()
    output.update_object(
        xref,
        f'<< /Type /XObject /Subtype /Image /Width {width} /Height {height} '
        f'/BitsPerComponent 1 /ColorSpace /DeviceGray /Filter /CCITTFaxDecode '
        f'/DecodeParms << /K -1 /Columns {width} /Rows {height} /BlackIs1 {black_str} >> >>',
    )
    output.update_stream(xref, data, compress=False)
    output.xref_set_key(xref, 'Filter', '/CCITTFaxDecode')
    output.xref_set_key(
        xref,
        'DecodeParms',
        f'<< /K -1 /Columns {width} /Rows {height} /BlackIs1 {black_str} >>',
    )
    target.insert_image(target.rect, xref=xref, keep_proportion=False)


_CONTENT_TOKEN_RE = re.compile(
    rb'q|Q|((?:[-+]?(?:\d+\.?\d*|\.\d+)\s+){6})cm|/([A-Za-z0-9_.-]+)\s+Do\b'
)
_SIMPLE_IMG_CONTENTS_RE = re.compile(
    rb'^(?:\s*(?:q|Q|(?:[-+]?(?:\d+\.?\d*|\.\d+)\s+){6}cm|/[A-Za-z0-9_.-]+\s+Do))+\s*$'
)


def _parse_single_image_ctm(contents, expected_name):
    """Parse CTM for a pure single-image content stream (0.05ms vs 200ms get_image_rects)."""
    if b'%' in contents:
        contents = re.sub(rb'%[^\r\n]*', b'', contents)
    if not _SIMPLE_IMG_CONTENTS_RE.match(contents):
        return None
    ctm = (1.0, 0.0, 0.0, 1.0, 0.0, 0.0)
    stack = []
    drawn = None
    for m in _CONTENT_TOKEN_RE.finditer(contents):
        tok = m.group(0)
        if tok == b'q':
            stack.append(ctm)
        elif tok == b'Q':
            if not stack:
                return None
            ctm = stack.pop()
        elif m.group(1) is not None:
            a, b, c, d, e, f = (float(x) for x in m.group(1).split())
            ca, cb, cc, cd, ce, cf = ctm
            ctm = (
                a * ca + b * cc,
                a * cb + b * cd,
                c * ca + d * cc,
                c * cb + d * cd,
                e * ca + f * cc + ce,
                e * cb + f * cd + cf,
            )
        else:
            if drawn is not None:
                return None
            name = m.group(2).decode('latin1')
            if expected_name and name != expected_name:
                return None
            drawn = ctm
    return drawn


def analysis_dimensions(page):
    scale = min(1250 / page.rect.width, 1780 / page.rect.height)
    # Match MuPDF pixmap dimensions for Matrix(scale, scale)
    w = max(1, int(math.floor(page.rect.width * scale + 0.5)))
    h = max(1, int(math.floor(page.rect.height * scale + 0.5)))
    return w, h


def extract_direct_ccitt4(doc, page):
    """Return (raw_bytes, w_px, h_px, invert_polarity) iff page is a single upright full-page
    ITU-T T.6 (K=-1) 1-bit CCITT Group 4 scan with no overlays; otherwise None.
    """
    if doc is None or page.rotation != 0:
        return None
    if page.get_xobjects():
        return None
    imgs = page.get_images(full=True)
    if len(imgs) != 1:
        return None
    xref, smask, w_px, h_px, bpc, colorspace = imgs[0][:6]
    img_name = imgs[0][7] if len(imgs[0]) > 7 else ''
    filt = imgs[0][8] if len(imgs[0]) > 8 else ''
    if smask != 0 or bpc != 1 or filt != 'CCITTFaxDecode':
        return None
    if colorspace not in ('DeviceGray', 'CalGray', ''):
        return None
    if w_px <= 0 or h_px <= 0:
        return None

    mb = page.mediabox
    cb = page.cropbox
    if (
        abs(mb.x0 - cb.x0) > 1.0
        or abs(mb.y0 - cb.y0) > 1.0
        or abs(mb.x1 - cb.x1) > 1.0
        or abs(mb.y1 - cb.y1) > 1.0
    ):
        return None

    contents = page.read_contents()
    if not contents:
        return None
    ctm = _parse_single_image_ctm(contents, img_name)
    if ctm is None:
        return None
    ca, cb_m, cc_m, cd, ce, cf = ctm
    if (
        abs(cb_m) > 1e-4
        or abs(cc_m) > 1e-4
        or ca <= 0
        or cd <= 0
        or abs(ce - mb.x0) > 1.0
        or abs(cf - mb.y0) > 1.0
        or abs(ca - mb.width) > 1.0
        or abs(cd - mb.height) > 1.0
    ):
        return None

    obj = doc.xref_object(xref, compressed=False)
    if re.search(r'/(?:S?Mask)\b', obj) or re.search(r'/ImageMask\s+true\b', obj):
        return None
    # Filter must be strictly CCITTFaxDecode (bare or 1-element array)
    fm = re.search(r'/Filter\s*(\[[^\]]*\]|/[A-Za-z0-9]+)', obj)
    if not fm:
        return None
    filter_tokens = re.findall(r'/[A-Za-z0-9]+', fm.group(1))
    if filter_tokens != ['/CCITTFaxDecode']:
        return None

    # Resolve DecodeParms (inline dict, 1-element array, or indirect reference)
    parms = ''
    dp_ref = re.search(r'/DecodeParms\s+(\d+)\s+0\s+R\b', obj)
    if dp_ref:
        parms = doc.xref_object(int(dp_ref.group(1)), compressed=False)
    else:
        dp_inline = re.search(r'/DecodeParms\s*(?:\[\s*)?(<<[^>]*>>)', obj, re.S)
        if dp_inline:
            parms = dp_inline.group(1)
    if not parms or not re.search(r'/K\s+-1\b', parms):
        return None
    if re.search(r'/EncodedByteAlign\s+true\b', parms) or re.search(r'/EndOfLine\s+true\b', parms):
        return None

    cm = re.search(r'/Columns\s+(\d+)\b', parms)
    cols = int(cm.group(1)) if cm else 1728
    if cols != w_px:
        return None
    rm = re.search(r'/Rows\s+(\d+)\b', parms)
    if rm and int(rm.group(1)) not in (0, h_px):
        return None

    black_is_1 = bool(re.search(r'/BlackIs1\s+true\b', parms))
    decode_inv = False
    dm = re.search(r'/Decode\s*\[\s*([-+]?\d*\.?\d+)\s+([-+]?\d*\.?\d+)\s*\]', obj)
    if dm:
        d0, d1 = float(dm.group(1)), float(dm.group(2))
        if d0 == 1.0 and d1 == 0.0:
            decode_inv = True
        elif not (d0 == 0.0 and d1 == 1.0):
            return None
    elif '/Decode ' in obj or '/Decode[' in obj:
        return None

    raw = doc.xref_stream_raw(xref)
    if not raw:
        return None
    return raw, w_px, h_px, (black_is_1 ^ decode_inv)


def add_surface_page(output, page, dx_grid, dy_grid, page_number=None,
                     seams=None, trim_frame_borders=False, backend=None,
                     direct_ccitt4=None):
    """Apply smooth 2D dewarp (and optional gutter cleanup) once at native scan density."""
    import fitz
    import numpy as np

    active_backend = resolve_backend(backend)
    if active_backend == 'rust':
        ccitt_info = direct_ccitt4 if direct_ccitt4 is not None else extract_direct_ccitt4(page.parent, page)
        if ccitt_info is not None:
            raw_ccitt, w_px, h_px, invert = ccitt_info
            if w_px * h_px > 50_000_000:
                return False
            res = _load_rust_deskew().get_worker().process_surface_ccitt4(
                raw_ccitt,
                w_px,
                h_px,
                invert=invert,
                dx_grid=dx_grid,
                dy_grid=dy_grid,
                trim_borders=trim_frame_borders,
                seams=seams,
            )
            if res is not None:
                _, _, payload = res
                insert_ccitt4_page(output, page.rect, w_px, h_px, payload, black_is_one=False)
                del payload
                return True

    scale, is_1bit, has_color, has_lossy = page_scan_properties(page)
    width = math.ceil(page.rect.width * scale)
    height = math.ceil(page.rect.height * scale)
    max_pixels = 16_000_000 if has_color else 50_000_000
    if width * height > max_pixels:
        return False

    colorspace = fitz.csRGB if has_color else fitz.csGRAY
    pix = render_pixmap(page, fitz.Matrix(scale, scale), colorspace, page_number=page_number)
    fitz.TOOLS.store_shrink(100)
    width, height = pix.width, pix.height
    if width * height > max_pixels:
        del pix
        return False

    if active_backend == 'rust':
        channels = 3 if has_color else 1
        pix_box = [pix]
        samples_mv = pix.samples_mv
        del pix

        def release_pix():
            pix_box.clear()

        _, out_mode, payload = _load_rust_deskew().get_worker().process_surface_page(
            samples_mv,
            width,
            height,
            channels,
            is_1bit and not has_color,
            dx_grid=dx_grid,
            dy_grid=dy_grid,
            trim_borders=trim_frame_borders,
            seams=seams,
            on_sent=release_pix,
        )
        del samples_mv
        pix_box.clear()
        if out_mode == 1:
            insert_ccitt4_page(output, page.rect, width, height, payload, black_is_one=False)
        else:
            shape = (height, width, 3) if has_color else (height, width)
            corrected = np.frombuffer(payload, np.uint8).reshape(shape)
            insert_raster_page(output, page.rect, corrected, False, has_color, has_lossy)
            del corrected
        del payload
        return True

    if has_color:
        src = np.frombuffer(pix.samples_mv, np.uint8).reshape(height, width, 3)
        fill = estimate_paper_color(src)
        if trim_frame_borders:
            src = clean_frame_borders(src, fill_value=fill, backend='python')
        corrected = remap_tiled(src, dx_grid, dy_grid, border_value=fill) if dx_grid is not None else src.copy()
        del src, pix
        if seams is not None:
            corrected = apply_gutter_seams(corrected, seams, fill_value=fill)
    else:
        gray = np.frombuffer(pix.samples_mv, np.uint8).reshape(height, width)
        if trim_frame_borders:
            gray = clean_frame_borders(gray, fill_value=255, backend='python')
        corrected = remap_tiled(gray, dx_grid, dy_grid, border_value=255) if dx_grid is not None else gray.copy()
        del gray, pix
        if seams is not None:
            corrected = apply_gutter_seams(corrected, seams, fill_value=255)

    insert_raster_page(output, page.rect, corrected, is_1bit, has_color, has_lossy)
    del corrected
    return True


def perspective_canvas(matrix, width, height):
    """Translate transformed page bounds into a canvas without clipping corners."""
    import numpy as np

    corners = np.array(
        [[0.0, 0.0, 1.0], [width - 1.0, 0.0, 1.0], [width - 1.0, height - 1.0, 1.0], [0.0, height - 1.0, 1.0]],
        dtype=np.float64,
    )
    proj = corners @ np.asarray(matrix, dtype=np.float64).T
    if np.any(np.abs(proj[:, 2]) < 1e-12):
        raise ValueError('Perspective correction would distort the page excessively.')
    transformed = proj[:, :2] / proj[:, 2:3]
    low = np.floor(transformed.min(axis=0)) - 3
    high = np.ceil(transformed.max(axis=0)) + 3
    size = np.ceil(high - low + 1).astype(int)
    if min(size) <= 0 or not np.isfinite(transformed).all() or np.prod(size) > width * height * 1.5:
        raise ValueError('Perspective correction would distort the page excessively.')
    move = np.array([[1, 0, -low[0]], [0, 1, -low[1]], [0, 0, 1]], dtype=np.float64)
    return move @ matrix, (int(size[0]), int(size[1]))


def profile_error(profile):
    import numpy as np

    return float(np.sqrt(np.mean(np.square([row['angle'] for row in profile]))))


def profile_rms(profile):
    import numpy as np

    vals = [row['rms'] for row in profile if 'rms' in row]
    return float(np.median(vals)) if vals else 0.0


def improved_profile(before, after):
    import numpy as np

    min_keep = 2 if len(before) == 2 else max(3, int(len(before) * .6))
    if len(after) < min_keep:
        return False
    angles = np.abs([row['angle'] for row in after])
    if np.median(angles) > .2 or np.percentile(angles, 90) > .45:
        return False
    before_ang = profile_error(before)
    after_ang = profile_error(after)
    if before_ang >= .2 and after_ang < before_ang * .65:
        return True
    before_rms = profile_rms(before)
    after_rms = profile_rms(after)
    return before_rms > 0 and after_rms < before_rms * .65 and after_ang <= max(.15, before_ang)


def classify_page_tier(profile):
    """Choose Tier 0 (straight), Tier 1 (lossless rotation), or Tier 2 (surface warp).

    Returns (tier, detail) where:
      ('straight', None)
      ('rotation', angle_degrees)
      ('perspective' | 'dewarp', None)
    """
    import numpy as np

    if len(profile) < 2:
        return 'straight', None
    angles = np.array([row['angle'] for row in profile], dtype=np.float64)
    sags = np.array([row['sag'] for row in profile], dtype=np.float64)
    med_angle = float(np.median(angles))
    spread = float(np.percentile(angles, 90) - np.percentile(angles, 10)) if len(angles) >= 3 else float(np.ptp(angles))
    med_sag = float(np.median(sags))
    p90_sag = float(np.percentile(sags, 90))

    has_fan = (len(angles) >= 3 and spread > 0.40)
    has_curve = (med_sag >= 0.0018 or p90_sag >= 0.0025)

    # Tier 2: Keystone fanning or nonlinear paper curvature/waviness.
    if has_fan or has_curve:
        # Distinguish planar keystone/fanning ('perspective') from curved/wavy book-arch ('dewarp').
        is_curved = (med_sag >= 0.0014 or p90_sag >= 0.0022)
        return ('dewarp' if is_curved else 'perspective'), None

    # Tier 1: Uniform tilt only -> lossless PDF rotation.
    if 0.10 <= abs(med_angle) <= 4.5:
        return 'rotation', med_angle

    # Tier 0: Already straight.
    return 'straight', None


def staff_angle(page, page_number=None):
    """Return a confident small tilt, or None for blank/ambiguous pages."""
    import numpy as np

    gray = analysis_image(page, page_number=page_number)
    profile = staff_profile(gray)
    if len(profile) < 2:
        return None
    angles = np.array([row['angle'] for row in profile], dtype=np.float64)
    angle = float(np.median(angles))
    if abs(angle) > 4.5 or np.mean(np.abs(angles - angle) <= .35) < .65:
        return None
    return angle


def save_output(output, path):
    import fitz

    if output.name:
        output.save(path, incremental=True, encryption=fitz.PDF_ENCRYPT_KEEP, deflate=True)
    else:
        output.save(path, garbage=4, deflate=True)


def deskew(source, destination, max_pages=500, straighten=True, clean_page_splits=False, backend=None):
    import fitz

    active_backend = resolve_backend(backend)
    if active_backend == 'python':
        import cv2
        cv2.setNumThreads(1)
    fitz.TOOLS.mupdf_display_errors(False)
    fitz.TOOLS.mupdf_display_warnings(False)
    source, destination = Path(source), Path(destination)
    if source.resolve() == destination.resolve():
        raise ValueError('The output must not replace the uploaded source.')
    if destination.exists():
        raise FileExistsError('The output already exists; choose a new destination.')
    if not source.is_file() or source.stat().st_size > 300 * 1024 * 1024:
        raise ValueError('Source must be a PDF no larger than 300 MB.')
    with source.open('rb') as stream:
        if b'%PDF-' not in stream.read(1024):
            raise ValueError('Source is not a PDF.')
    destination.parent.mkdir(parents=True, exist_ok=True)
    started = time.perf_counter()
    corrections = []
    page_split_cleaned_pages = 0
    review_pages = []
    temporary = None
    try:
        with fitz.open(source) as document, ExitStack() as output_stack:
            if document.needs_pass:
                raise ValueError('Password-protected PDFs must be unlocked before uploading.')
            pages = len(document)
            if not 1 <= pages <= max_pages:
                raise ValueError(f'PDF must contain between 1 and {max_pages} pages.')
            handle, temporary = tempfile.mkstemp(prefix='.mw-deskew-', suffix='.pdf', dir=destination.parent)
            os.close(handle)
            output = output_stack.enter_context(fitz.open())
            emit('started', pages=pages)

            worker = _load_rust_deskew().get_worker() if active_backend == 'rust' else None
            pending_unchanged_start = None
            dirty_since_flush = 0

            def flush_unchanged_before(end_page_exclusive):
                nonlocal pending_unchanged_start
                if pending_unchanged_start is not None:
                    if end_page_exclusive > pending_unchanged_start:
                        output.insert_pdf(
                            document,
                            from_page=pending_unchanged_start,
                            to_page=end_page_exclusive - 1,
                        )
                    pending_unchanged_start = None

            def prepare_input(idx):
                p = document[idx]
                b = p.rect
                if b.width <= 0 or b.height <= 0 or 2000 * b.height / b.width > 16000:
                    raise ValueError(f'Page {idx + 1} has unsupported dimensions.')
                inter = p.first_annot is not None or p.first_widget is not None or bool(p.get_links())
                if inter:
                    return {'interactive': True, 'ccitt4': None, 'gray': None, 'dst': None}
                if active_backend == 'rust':
                    c4 = extract_direct_ccitt4(document, p)
                    if c4 is not None:
                        dw, dh = analysis_dimensions(p)
                        if c4[1] >= dw and c4[2] >= dh:
                            return {'interactive': False, 'ccitt4': c4, 'gray': None, 'dst': (dw, dh)}
                return {
                    'interactive': False,
                    'ccitt4': None,
                    'gray': analysis_image(p, page_number=idx + 1),
                    'dst': None,
                }

            prefetched = None  # (idx, payload_dict_or_None, exc_or_None)
            for number in range(pages):
                page = document[number]
                bounds = page.rect
                if prefetched is not None and prefetched[0] == number:
                    _, prep, prep_err = prefetched
                    prefetched = None
                    if prep_err is not None:
                        raise prep_err
                else:
                    prep = prepare_input(number)

                corrected = False
                gutter_cleaned = False
                wrote_raster = False
                method = None
                review = None
                if prep['interactive']:
                    review = 'Page contains annotations, links or form fields.'
                else:
                    direct_c4 = prep['ccitt4']
                    analysis_raw = prep['gray']
                    analysis = None
                    border_changed = False

                    if active_backend == 'rust':
                        # Submit page `number` to Rust worker, then overlap preparing page `number + 1`
                        # (MuPDF JBIG2/Flate decode or raw CCITT4 read) on the other CPU core!
                        if direct_c4 is not None:
                            dw, dh = prep['dst']
                            tok = worker.send_detect_staff_ccitt4(
                                direct_c4[0],
                                direct_c4[1],
                                direct_c4[2],
                                dw,
                                dh,
                                invert=direct_c4[3],
                                clean_borders=clean_page_splits,
                                return_gray_mode=2,
                            )
                        else:
                            tok = worker.send_detect_staff(analysis_raw, clean_borders=clean_page_splits)

                        if number + 1 < pages:
                            try:
                                prefetched = (number + 1, prepare_input(number + 1), None)
                            except Exception as exc:
                                prefetched = (number + 1, None, exc)

                        res_detect = worker.recv_detect_staff(tok)
                        if res_detect is None:
                            # Direct CCITT4 decode hit an unsupported stream variant; fall back to MuPDF
                            direct_c4 = None
                            analysis_raw = analysis_image(page, page_number=number + 1)
                            res_detect = worker.detect_staff_geometry(
                                analysis_raw, clean_borders=clean_page_splits
                            )
                        profile, spacing, bbox, border_px, cleaned = res_detect
                        analysis = cleaned if cleaned is not None else analysis_raw
                        border_changed = clean_page_splits and border_px > 100
                    else:
                        analysis = clean_frame_borders(analysis_raw, backend='python') if clean_page_splits else analysis_raw
                        border_changed = clean_page_splits and int((analysis != analysis_raw).sum()) > 100
                        profile, spacing, bbox = detect_staff_geometry(analysis, backend='python')

                    tier, angle = classify_page_tier(profile) if straighten else ('straight', None)

                    if tier in ('perspective', 'dewarp') and bbox is not None:
                        if analysis is None:
                            analysis_raw = analysis_image(page, page_number=number + 1)
                            analysis = (
                                clean_frame_borders(analysis_raw, backend=active_backend)
                                if clean_page_splits
                                else analysis_raw
                            )
                        surface = build_surface_warp(analysis, profile, spacing, bbox, backend=active_backend)
                        if surface is not None:
                            dx_grid, dy_grid, candidate = surface
                            after_cand, _, bbox_cand = detect_staff_geometry(
                                candidate, fixed_spacing=spacing, backend=active_backend
                            )
                            verified = improved_profile(profile, after_cand)
                            seams = (
                                compute_gutter_seams(candidate, bbox_cand or bbox, backend=active_backend)
                                if (verified and clean_page_splits)
                                else None
                            )
                            has_seam = seams is not None and (seams['left_seam'] is not None or seams['right_seam'] is not None)
                            del candidate
                            if verified:
                                # Verify trial pages separately: deleting a rejected
                                # page can fail in MuPDF after rendering/inspection.
                                with fitz.open() as candidate_document:
                                    if add_surface_page(
                                        candidate_document, page, dx_grid, dy_grid,
                                        page_number=number + 1,
                                        seams=seams if has_seam else None,
                                        trim_frame_borders=clean_page_splits,
                                        backend=active_backend,
                                        direct_ccitt4=direct_c4,
                                    ):
                                        after = None
                                        if active_backend == 'rust':
                                            cand_c4 = extract_direct_ccitt4(candidate_document, candidate_document[0])
                                            if cand_c4 is not None:
                                                cdw, cdh = analysis_dimensions(candidate_document[0])
                                                if cand_c4[1] >= cdw and cand_c4[2] >= cdh:
                                                    vres = worker.detect_staff_geometry_ccitt4(
                                                        cand_c4[0],
                                                        cand_c4[1],
                                                        cand_c4[2],
                                                        cdw,
                                                        cdh,
                                                        invert=cand_c4[3],
                                                        fixed_spacing=spacing,
                                                        clean_borders=False,
                                                        return_gray_mode=0,
                                                    )
                                                    if vres is not None:
                                                        after = vres[0]
                                        if after is None:
                                            after = staff_profile(
                                                analysis_image(candidate_document[0], page_number=number + 1),
                                                fixed_spacing=spacing,
                                                backend=active_backend,
                                            )
                                        if improved_profile(profile, after):
                                            flush_unchanged_before(number)
                                            output.insert_pdf(candidate_document)
                                            corrected, method, wrote_raster = True, tier, True
                                            if has_seam or border_changed:
                                                gutter_cleaned = True
                                            corrections.append({
                                                'page': number + 1,
                                                'method': method,
                                                'before_error': round(profile_error(profile), 4),
                                                'after_error': round(profile_error(after), 4),
                                                **({'gutter_cleaned': True} if gutter_cleaned else {}),
                                            })
                                if not corrected:
                                    label = 'Perspective' if tier == 'perspective' else 'Dewarp'
                                    review = f'{label} correction could not be verified at scan resolution.'
                            else:
                                review = 'Staff-line angles are inconsistent; please review this page.'
                        else:
                            review = 'Staff-line angles are inconsistent; please review this page.'
                    elif tier == 'rotation' and angle is not None:
                        with fitz.open() as candidate_document:
                            target = candidate_document.new_page(width=bounds.width, height=bounds.height)
                            target.show_pdf_page(target.rect, document, number, rotate=angle, keep_proportion=True)
                            rot_analysis = analysis_image(target, page_number=number + 1)
                            after, _, bbox_rot = detect_staff_geometry(
                                rot_analysis, fixed_spacing=spacing, backend=active_backend
                            )
                            if improved_profile(profile, after):
                                seams = (
                                    compute_gutter_seams(rot_analysis, bbox_rot or bbox, backend=active_backend)
                                    if clean_page_splits
                                    else None
                                )
                                has_seam = seams is not None and (seams['left_seam'] is not None or seams['right_seam'] is not None)
                                if has_seam:
                                    with fitz.open() as cleaned_doc:
                                        if add_surface_page(
                                            cleaned_doc, target, None, None,
                                            page_number=number + 1,
                                            seams=seams,
                                            trim_frame_borders=True,
                                            backend=active_backend,
                                        ):
                                            flush_unchanged_before(number)
                                            output.insert_pdf(cleaned_doc)
                                            corrected, method, gutter_cleaned, wrote_raster = True, 'rotation', True, True
                                if not corrected:
                                    flush_unchanged_before(number)
                                    output.insert_pdf(candidate_document)
                                    corrected, method = True, 'rotation'
                                corrections.append({
                                    'page': number + 1,
                                    'method': method,
                                    'angle': round(angle, 4),
                                    **({'gutter_cleaned': True} if gutter_cleaned else {}),
                                })
                            else:
                                review = 'Rotation correction could not be verified.'

                    # Page-split cleanup for pages left unstraightened (Tier 0, --no-straighten, or skipped).
                    if not corrected and clean_page_splits:
                        if analysis is None:
                            analysis_raw = analysis_image(page, page_number=number + 1)
                            analysis = clean_frame_borders(analysis_raw, backend=active_backend)
                        seams = compute_gutter_seams(analysis, bbox, backend=active_backend)
                        has_seam = seams['left_seam'] is not None or seams['right_seam'] is not None
                        if has_seam or border_changed:
                            with fitz.open() as cleaned_doc:
                                if add_surface_page(
                                    cleaned_doc, page, None, None,
                                    page_number=number + 1,
                                    seams=seams if has_seam else None,
                                    trim_frame_borders=True,
                                    backend=active_backend,
                                    direct_ccitt4=direct_c4,
                                ):
                                    flush_unchanged_before(number)
                                    output.insert_pdf(cleaned_doc)
                                    gutter_cleaned, wrote_raster = True, True
                    del analysis, analysis_raw, direct_c4

                if gutter_cleaned:
                    page_split_cleaned_pages += 1
                if not corrected and not gutter_cleaned:
                    if pending_unchanged_start is None:
                        pending_unchanged_start = number
                if review:
                    review_pages.append({'page': number + 1, 'reason': review})
                del page, prep
                # Flush & reopen the scratch file only when a rasterized page was
                # written (or after accumulating 32 modified pages) so unchanged
                # pages don't trigger expensive save/reopen cycles.
                if wrote_raster:
                    dirty_since_flush += 1
                if number + 1 < pages and dirty_since_flush >= 1:
                    save_output(output, temporary)
                    output_stack.close()
                    output = output_stack.enter_context(fitz.open(temporary))
                    dirty_since_flush = 0
                fitz.TOOLS.store_shrink(100)
                emit('page', done=number + 1, pages=pages, corrected=corrected,
                     method=method, gutter_cleaned=gutter_cleaned, review=review)
            has_changes = bool(corrections) or page_split_cleaned_pages > 0
            if has_changes:
                flush_unchanged_before(pages)
                metadata = document.metadata.copy()
                metadata['modDate'] = fitz.get_pdf_now()
                output.set_metadata(metadata)
                if document.get_toc():
                    output.set_toc(document.get_toc())
                save_output(output, temporary)
            output_stack.close()
            if not has_changes:
                shutil.copyfile(source, temporary)
            with fitz.open(temporary) as check:
                if len(check) != pages or any(check[i].rect != document[i].rect for i in range(pages)):
                    raise ValueError('Corrected PDF page count or dimensions changed.')
        os.link(temporary, destination)
        os.unlink(temporary)
        temporary = None
        digest = hashlib.sha256()
        with destination.open('rb') as stream:
            for chunk in iter(lambda: stream.read(1024 * 1024), b''):
                digest.update(chunk)
        worker_rss_kb = (
            _load_rust_deskew().shared_worker_peak_rss_kb()
            if active_backend == 'rust' and _load_rust_deskew() is not None
            else 0
        )
        result = {
            'pages': pages,
            'corrected_pages': len(corrections),
            'corrections': corrections,
            'rotation_pages': sum(row['method'] == 'rotation' for row in corrections),
            'perspective_pages': sum(row['method'] == 'perspective' for row in corrections),
            'dewarp_pages': sum(row['method'] == 'dewarp' for row in corrections),
            'page_split_cleaned_pages': page_split_cleaned_pages,
            'review_pages': review_pages,
            'bytes': destination.stat().st_size,
            'sha256': digest.hexdigest(),
            'peak_rss_kb': peak_memory_kb() + worker_rss_kb,
            'backend': active_backend,
            'seconds': round(time.perf_counter() - started, 3),
        }
        emit('completed', **result)
        return result
    finally:
        if temporary and os.path.exists(temporary):
            os.unlink(temporary)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('destination', type=Path)
    parser.add_argument('--clean-page-splits', action='store_true',
                        help='Remove outer spine crease lines and facing-page gutter bleed')
    parser.add_argument('--no-straighten', action='store_true',
                        help='Skip rotation/dewarp straightening (use with --clean-page-splits)')
    parser.add_argument('--backend', choices=('auto', 'rust', 'python'), default=None,
                        help='Compute backend: auto (default, prefers static Rust worker), rust, or python')
    parser.add_argument('--threads', type=int, default=None,
                        help='Worker thread count for Rust backend (default: 2)')
    options = parser.parse_args()
    if options.threads is not None:
        os.environ['MONKEYWRENCH_DESKEW_THREADS'] = str(max(1, min(4, options.threads)))
    # NumPy/OpenCV stay within one private child and do not start CPU pools.
    os.environ['OPENBLAS_NUM_THREADS'] = '1'
    os.environ['OMP_NUM_THREADS'] = '1'
    # The shared host reserves ~500 MB of virtual address space just loading
    # Python/OpenCV, with under 100 MB resident. Leave bounded room for those
    # library mappings and one analysis page; compression keeps its 384 MB cap.
    cap = 768 * 1024 * 1024
    _, hard = resource.getrlimit(resource.RLIMIT_AS)
    if hard != resource.RLIM_INFINITY:
        cap = min(cap, hard)
    resource.setrlimit(resource.RLIMIT_AS, (cap, hard))
    resource.setrlimit(resource.RLIMIT_CPU, (300, 310))
    try:
        deskew(
            options.source,
            options.destination,
            straighten=not options.no_straighten,
            clean_page_splits=options.clean_page_splits,
            backend=options.backend,
        )
    except Exception as error:
        emit('error', message=str(error) or type(error).__name__)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
