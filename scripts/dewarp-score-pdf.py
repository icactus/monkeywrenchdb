#!/usr/bin/env python3
"""Standalone non-rigid score PDF dewarper and gutter/page-split cleaner.

Straightens curved/wavy scanned music pages (tilt, keystone fanning, and
book-spine arch curvature) using detected 5-line staves and per-system vertical
barlines, and dynamically cleans facing-page gutter bleed and scanner borders.

Requires only PyMuPDF (fitz), OpenCV, NumPy, and Pillow.
"""
import argparse
from concurrent.futures import ProcessPoolExecutor
from io import BytesIO
import json
import math
import os
from pathlib import Path
import sys
import tempfile
import time
import zlib

import cv2
import fitz
import numpy as np
from PIL import Image


def parse_page_spec(spec, total_pages):
    """Parse 1-based page specification like '1-6,20,66' into sorted 0-based indices."""
    if not spec:
        return list(range(total_pages))
    pages = set()
    for part in spec.split(','):
        part = part.strip()
        if not part:
            continue
        if '-' in part:
            lo_s, hi_s = part.split('-', 1)
            lo = max(1, int(lo_s))
            hi = min(total_pages, int(hi_s))
            pages.update(range(lo - 1, hi))
        else:
            p = int(part)
            if 1 <= p <= total_pages:
                pages.add(p - 1)
    return sorted(pages)


def page_native_info(page):
    """Inspect page scan resolution and whether it is purely 1-bit monochrome."""
    densities = []
    bpcs = []
    bounds = page.rect
    for image in page.get_images(full=True):
        xref, _, w_px, h_px, bpc = image[:5]
        for rect, transform in page.get_image_rects(xref, transform=True):
            visible = rect & bounds
            if visible.width < 0.5 * bounds.width or visible.height < 0.5 * bounds.height:
                continue
            x_len = math.hypot(transform.a, transform.b)
            y_len = math.hypot(transform.c, transform.d)
            if x_len > 0 and y_len > 0:
                densities.extend([w_px / x_len, h_px / y_len])
                bpcs.append(bpc)
    scale = max(densities, default=300.0 / 72.0)
    is_1bit = bool(bpcs) and all(b == 1 for b in bpcs)
    return scale, is_1bit


def estimate_staff_spacing(horiz_ink):
    """Estimate inter-staff-line spacing (px) via multi-harmonic vertical autocorrelation."""
    H, W = horiz_ink.shape
    proj = horiz_ink[:, int(W * 0.14):int(W * 0.86)].mean(axis=1).astype(np.float64)
    # Remove slow vertical baseline
    k = max(21, int(round(H * 0.02)) | 1)
    proj -= cv2.GaussianBlur(proj.reshape(-1, 1), (1, k), k / 5.0).ravel()
    n = len(proj)
    max_lag = min(32, max(12, int(H * 0.018)))
    lags = np.arange(3, max_lag + 1)
    if len(lags) == 0:
        return 6.0
    ac = np.array([float(np.dot(proj[:n - l], proj[l:])) for l in lags])
    best_d = 6.0
    best_score = -1e18
    for i, d in enumerate(lags):
        if 3 * d >= n:
            break
        score = ac[i]
        if 2 * d <= max_lag:
            score += 0.85 * ac[2 * d - 3]
        if 3 * d <= max_lag:
            score += 0.55 * ac[3 * d - 3]
        if 4 * d <= max_lag:
            score += 0.25 * ac[4 * d - 3]
        # Penalize harmonics (2*d, 3*d): check half-lag for BOTH even and odd d!
        if d >= 6:
            half_candidates = {d // 2, (d + 1) // 2}
            half_ac = max((ac[h - 3] for h in half_candidates if h >= 3), default=0.0)
            if half_ac > 0.65 * ac[i]:
                score -= 1.2 * half_ac
        if score > best_score:
            best_score = score
            best_d = float(d)
    # Parabolic refinement around integer best_d
    idx = int(best_d) - 3
    if 0 < idx < len(ac) - 1:
        v0, v1, v2 = ac[idx - 1], ac[idx], ac[idx + 1]
        denom = v0 - 2.0 * v1 + v2
        if abs(denom) > 1e-9:
            delta = max(-0.45, min(0.45, 0.5 * (v0 - v2) / denom))
            best_d += delta
    return best_d


def detect_staves_and_curves(gray, fixed_spacing=None):
    """Detect 5-line staves and trace each staff center y(x) across its full width.

    Uses a short horizontal opening (tolerating steep spine slopes up to ~6 deg)
    plus a 5-line vertical matched comb filter for sub-pixel ridge tracking.
    """
    H, W = gray.shape
    ink = (gray < 170).astype(np.uint8)

    # Short horizontal opening keeps curved/sloped staff lines (even ~6 deg near spine)
    # while eliminating vertical stems and isolated speckles.
    k_len = max(9, int(round(W * 0.0065)) | 1)
    horiz = cv2.morphologyEx(ink, cv2.MORPH_OPEN, np.ones((1, k_len), np.uint8))

    # Also suppress tall thick blobs (e.g., dense clusters/text blocks) that are >= 3px tall
    thick = cv2.morphologyEx(horiz, cv2.MORPH_OPEN, np.ones((4, 1), np.uint8))
    thin_horiz = cv2.subtract(horiz, thick)
    if thin_horiz.sum() < horiz.sum() * 0.2:
        thin_horiz = horiz

    d = float(fixed_spacing) if fixed_spacing is not None else estimate_staff_spacing(thin_horiz)
    if not (3.0 <= d <= 30.0):
        return [], d, None

    # 5-line vertical comb filter (positive at -2d,-d,0,+d,+2d; negative between lines)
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

    # Horizontal Gaussian smoothing (~1.2% width) bridges noteheads/barlines while
    # staying sharp enough near the spine edge to track tight curls.
    sig_x = max(3.5, W * 0.0065)
    kw_x = int(round(sig_x * 4)) | 1
    h_smooth = cv2.GaussianBlur(thin_horiz.astype(np.float32), (kw_x, 1), sig_x)
    resp = cv2.filter2D(h_smooth, cv2.CV_32F, comb.reshape(-1, 1))
    resp = np.maximum(resp, 0.0)

    # Find horizontal span of main music body, ignoring outer 4.5% gutter edges
    col_energy = resp[int(H * 0.03):int(H * 0.97), :].max(axis=0)
    interior = col_energy.copy()
    interior[:int(W * 0.045)] = 0.0
    interior[int(W * 0.955):] = 0.0
    pos = interior[interior > 0.01]
    if len(pos) < W * 0.25:
        return [], d, None
    thresh_col = max(0.05, float(np.percentile(pos, 50)) * 0.35)
    active_cols = np.flatnonzero(interior > thresh_col)
    if len(active_cols) < W * 0.25:
        return [], d, None
    splits = np.flatnonzero(np.diff(active_cols) > W * 0.02) + 1
    runs = np.split(active_cols, splits)
    main_run = max(runs, key=lambda r: r[-1] - r[0])
    x_left = int(main_run[0])
    x_right = int(main_run[-1])
    if (x_right - x_left) < W * 0.30:
        return [], d, None

    # Also build a sharper response (smaller horizontal smoothing) for the outer 12% edges
    # so the final bar right next to the spine is tracked accurately without pulling inward.
    sig_edge = max(2.0, W * 0.0032)
    kw_edge = int(round(sig_edge * 4)) | 1
    h_edge = cv2.GaussianBlur(thin_horiz.astype(np.float32), (kw_edge, 1), sig_edge)
    resp_edge = np.maximum(cv2.filter2D(h_edge, cv2.CV_32F, comb.reshape(-1, 1)), 0.0)

    # Dense sampling right up to x_left and x_right (leaving only 0.35% inset from barline)
    n_cols = 61
    inset = max(3.0, W * 0.0035)
    sample_xs = np.linspace(x_left + inset, x_right - inset, n_cols)

    # Seed staves at multiple interior anchor columns (25%, 50%, 75%) so partial/indented
    # systems are also found, then deduplicate vertically.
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
               if 2.2 * d < y < H - 2.2 * d]

    search_r = max(3, int(round(d * 0.6)))
    traces = []
    span_w = max(1.0, x_right - x_left)

    def refine_peak(col_prof, center, thresh):
        c = int(round(center))
        lo = max(1, c - search_r)
        hi = min(H - 2, c + search_r)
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

    for sy in seed_ys:
        ys_arr = np.full(n_cols, np.nan, dtype=np.float64)
        ws_arr = np.zeros(n_cols, dtype=np.float64)

        y0, w0 = refine_peak(resp[:, int(round(sample_xs[mid_idx]))], sy, peak_thresh * 0.6)
        if np.isnan(y0):
            continue
        ys_arr[mid_idx] = y0
        ws_arr[mid_idx] = w0

        for direction in (1, -1):
            cur_y = y0
            cur_slope = 0.0
            coast = 0
            col_iter = range(mid_idx + 1, n_cols) if direction == 1 else range(mid_idx - 1, -1, -1)
            for c in col_iter:
                xi = int(round(sample_xs[c]))
                u = (sample_xs[c] - x_left) / span_w
                # Use sharper edge response in outermost 10% where spine curl is tightest
                src_resp = resp_edge if (u < 0.10 or u > 0.90) else resp
                pred = cur_y + cur_slope
                yp, wp = refine_peak(src_resp[:, xi], pred, peak_thresh * 0.50)
                if not np.isnan(yp) and abs(yp - pred) <= search_r:
                    ys_arr[c] = yp
                    ws_arr[c] = wp
                    step = yp - cur_y
                    # Clamp sudden slope jumps caused by dense beams/accidentals
                    step = max(-d * 0.45, min(d * 0.45, step))
                    cur_slope = 0.45 * cur_slope + 0.55 * step
                    cur_y = yp
                    coast = 0
                else:
                    coast += 1
                    cur_y = pred
                    if coast > 5:
                        break

        valid = np.isfinite(ys_arr)
        if valid.sum() >= n_cols * 0.45:
            # Verify this is genuinely a 5-line staff (not a horizontal frame/beam)
            # by checking the central portion has strong comb correlation
            mid_valid = valid[n_cols // 4: (3 * n_cols) // 4]
            if mid_valid.sum() < 5:
                continue
            y_ref = float(np.nanmedian(ys_arr))
            traces.append({
                'y_ref': y_ref,
                'xs': sample_xs[valid],
                'ys': ys_arr[valid],
                'ws': ws_arr[valid],
            })

    if not traces:
        return [], d, None

    traces.sort(key=lambda t: t['y_ref'])
    y_top = min(t['y_ref'] for t in traces) - 2.4 * d
    y_bot = max(t['y_ref'] for t in traces) + 2.4 * d
    return traces, d, (x_left, y_top, x_right, y_bot)


def natural_cubic_spline_basis(x, knots):
    """Natural cubic spline basis: smooth cubic inside [t_0, t_{K-1}], linear outside."""
    x = np.asarray(x, dtype=np.float64)
    t = np.asarray(knots, dtype=np.float64)
    K = len(t)
    assert K >= 3

    def d_func(u, k):
        tk = t[k]
        tK = t[-1]
        return (np.maximum(u - tk, 0.0) ** 3 - np.maximum(u - tK, 0.0) ** 3) / (tK - tk)

    B = np.empty((len(x), K), dtype=np.float64)
    B[:, 0] = 1.0
    B[:, 1] = x
    d_last = d_func(x, K - 2)
    for k in range(K - 2):
        B[:, k + 2] = d_func(x, k) - d_last
    return B


def damp_outside(u, lo, hi, tau):
    """Smooth C1 coordinate clamping so extrapolation into outer margins stays gentle.

    Inside [lo, hi]: identity.
    Outside [lo, hi]: asymptotically approaches lo - tau or hi + tau with continuous 1st derivative.
    """
    out = u.copy()
    below = u < lo
    if np.any(below):
        d = lo - u[below]
        out[below] = lo - tau * np.tanh(d / tau)
    above = u > hi
    if np.any(above):
        d = u[above] - hi
        out[above] = hi + tau * np.tanh(d / tau)
    return out


def fit_vertical_warp(traces, shape, bbox):
    """Fit smooth 2D vertical warp dy(x, y) with Chebyshev-clustered x-knots near edges."""
    H, W = shape
    x_left, y_top, x_right, y_bot = bbox

    all_x, all_y, all_dy, all_w = [], [], [], []
    for tr in traces:
        y_ref = tr['y_ref']
        all_x.append(tr['xs'] / W)
        all_y.append(np.full_like(tr['xs'], y_ref / H))
        all_dy.append((tr['ys'] - y_ref) / H)
        all_w.append(tr['ws'])
    all_x = np.concatenate(all_x)
    all_y = np.concatenate(all_y)
    all_dy = np.concatenate(all_dy)
    all_w = np.concatenate(all_w)

    xl_n = float(all_x.min())
    xr_n = float(all_x.max())
    yt_n = max(0.02, y_top / H)
    yb_n = min(0.98, y_bot / H)

    # 9 Chebyshev-spaced knots across [xl_n, xr_n]: denser near spine/edges to catch tight curls!
    cheb = 0.5 * (1.0 - np.cos(np.pi * np.linspace(0.0, 1.0, 9)))
    kx = xl_n + cheb * (xr_n - xl_n)

    y_span = yb_n - yt_n
    use_y_spline = (len(traces) >= 6 and y_span > 0.35)
    ky = np.linspace(yt_n, yb_n, 3) if use_y_spline else None

    def build_design(xn, yn):
        Bx = natural_cubic_spline_basis(xn, kx)
        if use_y_spline:
            By = natural_cubic_spline_basis(yn, ky)
        else:
            By = np.column_stack([np.ones_like(yn), yn])
        N = len(xn)
        Px, Py = Bx.shape[1], By.shape[1]
        return (Bx[:, :, None] * By[:, None, :]).reshape(N, Px * Py), Px, Py

    A, Px, Py = build_design(all_x, all_y)

    # Regularize second-derivative bending softly (stronger in y than x because paper curves
    # primarily along the horizontal book arch while fanning smoothly vertically).
    reg = np.zeros(Px * Py, dtype=np.float64)
    for ix in range(Px):
        for iy in range(Py):
            idx = ix * Py + iy
            pen = 0.0
            if ix >= 2:
                pen += 5e-5
            if iy >= 2:
                pen += 4e-4
            if ix >= 2 and iy >= 2:
                pen += 1.5e-3
            reg[idx] = pen
    R = np.diag(np.sqrt(reg))

    base_w = all_w / (float(np.median(all_w)) + 1e-9)
    w = base_w.copy()
    coef = None
    for _ in range(10):
        sw = np.sqrt(w)
        A_aug = np.vstack([A * sw[:, None], R])
        b_aug = np.concatenate([all_dy * sw, np.zeros(Px * Py)])
        coef, *_ = np.linalg.lstsq(A_aug, b_aug, rcond=None)
        resid = all_dy - A @ coef
        mad = max(float(np.median(np.abs(resid))) * 1.4826, 0.25 / H)
        huber = np.minimum(1.0, 2.0 * mad / np.maximum(np.abs(resid), 1e-12))
        w = base_w * huber

    resid_px = (all_dy - A @ coef) * H
    C = coef.reshape(Px, Py)

    def eval_dy(xn_grid, yn_grid):
        # Gently damp coordinates outside the observed staff box so margin labels/headers stay calm
        xc = damp_outside(xn_grid, xl_n, xr_n, tau=0.055)
        yc = damp_outside(yn_grid, yt_n, yb_n, tau=0.08)
        Bx = natural_cubic_spline_basis(xc, kx)
        if use_y_spline:
            By = natural_cubic_spline_basis(yc, ky)
        else:
            By = np.column_stack([np.ones_like(yc), yc])
        return (By @ C.T) @ Bx.T

    return eval_dy, float(np.sqrt(np.mean(resid_px ** 2))), float(np.percentile(np.abs(resid_px), 95))


def detect_systems(gray_yrect, traces, spacing, bbox):
    """Group staves into distinct musical systems so barlines are never bridged across breaks."""
    H, W = gray_yrect.shape
    x_left, y_top, x_right, y_bot = bbox
    if len(traces) <= 1:
        return [(y_top, y_bot)]

    ink = (gray_yrect < 175).astype(np.uint8)
    # Check vertical connection at left system border (x_left +/- 1.5% W) and right border
    xl0 = max(0, int(x_left - W * 0.015))
    xl1 = min(W, int(x_left + W * 0.015))
    xr0 = max(0, int(x_right - W * 0.015))
    xr1 = min(W, int(x_right + W * 0.015))

    systems = []
    cur_start = traces[0]['y_ref']
    for k in range(len(traces) - 1):
        y1 = traces[k]['y_ref']
        y2 = traces[k + 1]['y_ref']
        gap_top = int(round(y1 + 2.3 * spacing))
        gap_bot = int(round(y2 - 2.3 * spacing))
        is_break = False
        if gap_bot - gap_top >= max(6, int(round(spacing * 1.5))):
            # Inside one system, at least one column near x_left or x_right runs vertically
            # through the inter-staff gap (system border line / closing barline).
            left_cov = float(ink[gap_top:gap_bot, xl0:xl1].mean(axis=0).max()) if xl1 > xl0 else 0.0
            right_cov = float(ink[gap_top:gap_bot, xr0:xr1].mean(axis=0).max()) if xr1 > xr0 else 0.0
            if max(left_cov, right_cov) < 0.45:
                is_break = True
        if is_break:
            systems.append((max(0.0, cur_start - 2.4 * spacing), min(float(H), y1 + 2.4 * spacing)))
            cur_start = y2
    systems.append((max(0.0, cur_start - 2.4 * spacing), min(float(H), traces[-1]['y_ref'] + 2.4 * spacing)))
    return systems


def trace_barlines_in_systems(gray_yrect, systems, spacing, bbox):
    """Trace contiguous vertical barline segments STRICTLY inside each system.

    Handles both full-system barlines and sectional orchestral barlines (woodwinds,
    brass, choir, strings) without ever bridging across a system break.
    """
    H, W = gray_yrect.shape
    x_left, _, x_right, _ = bbox
    ink = (gray_yrect < 175).astype(np.uint8)

    # Extract vertical strokes taller than ~3.8 staff spaces (rejects short stems, keeps barlines).
    # Dilate horizontally by 1px first so a 1px barline tilted up to ~3 deg stays connected!
    ink_d = cv2.dilate(ink, np.ones((1, 3), np.uint8))
    kv = max(21, int(round(max(spacing * 3.8, H * 0.018))) | 1)
    vert = cv2.morphologyEx(ink_d, cv2.MORPH_OPEN, np.ones((kv, 1), np.uint8))
    # Intersect back with original ink (slightly dilated 1px) so peaks remain sharp
    vert = cv2.bitwise_and(vert, ink_d)

    # Mask outside score x-span (small 1% pad to include system border lines)
    pad = int(round(W * 0.01))
    vert[:, :max(0, int(x_left) - pad)] = 0
    vert[:, min(W, int(x_right) + pad):] = 0

    segments = []
    min_seg_h = max(int(H * 0.08), int(round(spacing * 14)))

    for sys_top, sys_bot in systems:
        sy0 = max(0, int(round(sys_top)))
        sy1 = min(H, int(round(sys_bot)))
        if sy1 - sy0 < min_seg_h:
            continue
        sub = vert[sy0:sy1, :]
        # Connected components inside this system ONLY
        num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(sub, connectivity=8)
        for lbl in range(1, num_labels):
            bx, by, bw, bh, area = stats[lbl]
            if bh < min_seg_h:
                continue
            # Reject wide blobs (e.g. dense chords or curly braces)
            # A tilted barline over height bh at <= 4 deg spans <= bh*tan(4deg) + 6 px
            max_bw = max(12, int(bh * 0.07) + 8)
            if bw > max_bw:
                continue
            # Sample x-centroid in vertical bins along this component
            n_bins = max(5, min(28, int(round(bh / max(18.0, H * 0.025)))))
            bin_edges = np.linspace(by, by + bh, n_bins + 1).astype(int)
            ys_pts, xs_pts, ws_pts = [], [], []
            comp_mask = (labels[by:by + bh, bx:bx + bw] == lbl)
            # Also use original grayscale intensity inside the component bbox for sub-pixel x-center
            gray_sub = (255.0 - gray_yrect[sy0 + by:sy0 + by + bh, bx:bx + bw].astype(np.float64))
            gray_sub = np.maximum(gray_sub - 60.0, 0.0) * comp_mask

            for b in range(n_bins):
                r0 = bin_edges[b] - by
                r1 = max(r0 + 1, bin_edges[b + 1] - by)
                patch = gray_sub[r0:r1, :]
                col_mass = patch.sum(axis=0)
                tot = float(col_mass.sum())
                if tot <= 0:
                    continue
                # Check narrow width in this bin (avoid accidental horizontal protrusions like slurs/beams)
                active_x = np.flatnonzero(col_mass > col_mass.max() * 0.25)
                if len(active_x) == 0 or (active_x[-1] - active_x[0]) > 10:
                    continue
                xc = bx + float(np.dot(np.arange(bw), col_mass) / tot)
                yc = sy0 + by + 0.5 * (r0 + r1)
                ys_pts.append(yc)
                xs_pts.append(xc)
                ws_pts.append(math.sqrt(tot))

            if len(ys_pts) >= 4:
                ys_arr = np.array(ys_pts, dtype=np.float64)
                xs_arr = np.array(xs_pts, dtype=np.float64)
                ws_arr = np.array(ws_pts, dtype=np.float64)
                # Sanity check: reject wildly jagged/non-barline components (linear fit residual > 6 px)
                coef = np.polyfit(ys_arr, xs_arr, 1)
                slope = coef[0]
                if abs(math.degrees(math.atan(slope))) > 5.0:
                    continue
                lin_res = float(np.sqrt(np.mean((xs_arr - np.polyval(coef, ys_arr)) ** 2)))
                if lin_res > max(3.5, W * 0.003):
                    continue
                segments.append({
                    'x_ref': float(np.median(xs_arr)),
                    'ys': ys_arr,
                    'xs': xs_arr,
                    'ws': ws_arr,
                    'height': bh,
                })
    return segments


def fit_horizontal_warp(gray_yrect, eval_dy, traces, spacing, bbox):
    """Fit smooth 2D horizontal warp dx(x, y) using per-segment demeaned barlines + orthogonality prior.

    Demeaning each barline segment eliminates per-barline unknown x_0 so barlines from
    different systems or sectional staff groups jointly constrain ONE smooth 2D warp field
    without ever forcing barlines from different systems to align with each other!
    """
    H, W = gray_yrect.shape
    x_left, y_top, x_right, y_bot = bbox
    systems = detect_systems(gray_yrect, traces, spacing, bbox)
    segments = trace_barlines_in_systems(gray_yrect, systems, spacing, bbox)

    xl_n = max(0.02, x_left / W)
    xr_n = min(0.98, x_right / W)
    yt_n = max(0.02, y_top / H)
    yb_n = min(0.98, y_bot / H)

    # Basis for dx(x, y):
    # - 3-knot spline in x (allows linear + smooth quadratic across width)
    # - 4-knot natural cubic spline in y (allows smooth vertical bowing/S-curve)
    kx = np.linspace(xl_n, xr_n, 3)
    ky = np.linspace(yt_n, yb_n, 4)

    def build_dx_design(xn, yn):
        Bx = natural_cubic_spline_basis(xn, kx)
        By = natural_cubic_spline_basis(yn, ky)
        N = len(xn)
        Px, Py = Bx.shape[1], By.shape[1]
        return (Bx[:, :, None] * By[:, None, :]).reshape(N, Px * Py), Px, Py

    # Build orthogonality prior: d(dx)/dy = -d(dy)/dx on a grid inside score bbox
    gx = np.linspace(xl_n, xr_n, 16)
    gy = np.linspace(yt_n, yb_n, 16)
    dy_g = eval_dy(gx, gy) * H  # px
    dydx_g = np.gradient(dy_g, gx * W, axis=1)  # dimensionless d(y_px)/d(x_px)
    # Integrate -dydx along y centered at middle
    dy_step_px = (gy[1] - gy[0]) * H
    dx_ortho_px = -np.cumsum(dydx_g, axis=0) * dy_step_px
    dx_ortho_px -= dx_ortho_px[len(gy) // 2:len(gy) // 2 + 1, :]
    # Convert to normalized W units
    dx_ortho_n = dx_ortho_px / W

    # Build prior design rows (demeaned along each x-column, matching barline semantics)
    GX, GY = np.meshgrid(gx, gy)
    A_prior_raw, Px, Py = build_dx_design(GX.ravel(), GY.ravel())
    # Demean along y for each gx column
    A_prior = A_prior_raw.reshape(len(gy), len(gx), Px * Py)
    A_prior = (A_prior - A_prior.mean(axis=0, keepdims=True)).reshape(-1, Px * Py)
    b_prior = (dx_ortho_n - dx_ortho_n.mean(axis=0, keepdims=True)).ravel()

    # Check if we have solid multi-column barline coverage
    total_bar_h = sum(s['height'] for s in segments)
    bar_x_span = (max(s['x_ref'] for s in segments) - min(s['x_ref'] for s in segments)) / W if len(segments) >= 2 else 0.0
    has_strong_bars = (len(segments) >= 3 and bar_x_span > 0.25 and total_bar_h >= H * 0.5)

    # Assemble demeaned barline rows
    A_bars_list, b_bars_list, w_bars_list = [], [], []
    if has_strong_bars:
        for seg in segments:
            xn = np.full_like(seg['ys'], seg['x_ref'] / W)
            yn = seg['ys'] / H
            A_s, _, _ = build_dx_design(xn, yn)
            # Weighted mean removal per barline segment (eliminates unknown true X_m!)
            ws = seg['ws'] / (float(seg['ws'].sum()) + 1e-9)
            A_mean = (ws[:, None] * A_s).sum(axis=0, keepdims=True)
            x_mean = float(np.dot(ws, seg['xs']))
            A_bars_list.append(A_s - A_mean)
            b_bars_list.append((seg['xs'] - x_mean) / W)
            # Weight by segment height & point strength so long full barlines carry clear authority
            seg_w = np.full(len(seg['ys']), math.sqrt(seg['height'] / H), dtype=np.float64)
            w_bars_list.append(seg_w)

    # Smoothness regularization
    reg = np.zeros(Px * Py, dtype=np.float64)
    for ix in range(Px):
        for iy in range(Py):
            idx = ix * Py + iy
            pen = 1e-5  # tiny anchor for constant offset (pinned separately below)
            if ix >= 2:
                pen += 4e-4
            if iy >= 2:
                pen += 4e-4
            if ix >= 2 and iy >= 2:
                pen += 1.5e-3
            reg[idx] = pen
    R = np.diag(np.sqrt(reg))

    # Zero-shift constraint: average dx at y=0.5 across [xl_n, xr_n] equals 0
    A_zero, _, _ = build_dx_design(gx, np.full_like(gx, 0.5 * (yt_n + yb_n)))
    A_zero = A_zero.mean(axis=0, keepdims=True) * 2.0

    if not has_strong_bars:
        # Fit purely to orthogonality prior!
        A_aug = np.vstack([A_prior, A_zero, R])
        b_aug = np.concatenate([b_prior, [0.0], np.zeros(Px * Py)])
        coef, *_ = np.linalg.lstsq(A_aug, b_aug, rcond=None)
        bar_rms_px = 0.0
        mode = 'orthogonality'
    else:
        A_bars = np.vstack(A_bars_list)
        b_bars = np.concatenate(b_bars_list)
        base_w = np.concatenate(w_bars_list)
        base_w /= (float(np.median(base_w)) + 1e-9)

        # Gentle prior weight (15% total weight vs barlines) prevents unconstrained regions from drifting
        prior_w = math.sqrt(max(0.05, 0.12 * len(b_bars) / max(1, len(b_prior))))
        A_pr_w = A_prior * prior_w
        b_pr_w = b_prior * prior_w

        w = base_w.copy()
        coef = None
        for _ in range(8):
            sw = np.sqrt(w)
            A_aug = np.vstack([A_bars * sw[:, None], A_pr_w, A_zero, R])
            b_aug = np.concatenate([b_bars * sw, b_pr_w, [0.0], np.zeros(Px * Py)])
            coef, *_ = np.linalg.lstsq(A_aug, b_aug, rcond=None)
            resid = b_bars - A_bars @ coef
            mad = max(float(np.median(np.abs(resid))) * 1.4826, 0.3 / W)
            huber = np.minimum(1.0, 2.0 * mad / np.maximum(np.abs(resid), 1e-12))
            w = base_w * huber

        resid_px = (b_bars - A_bars @ coef) * W
        bar_rms_px = float(np.sqrt(np.mean(resid_px ** 2)))
        before_bar_rms = float(np.sqrt(np.mean((b_bars * W) ** 2)))
        # Sanity gate: if fitted dx doesn't clearly fit barlines well, fall back to orthogonality
        if bar_rms_px > max(3.0, before_bar_rms * 0.85):
            A_aug = np.vstack([A_prior, A_zero, R])
            b_aug = np.concatenate([b_prior, [0.0], np.zeros(Px * Py)])
            coef, *_ = np.linalg.lstsq(A_aug, b_aug, rcond=None)
            mode = 'orthogonality_fallback'
        else:
            mode = 'barlines'

    C = coef.reshape(Px, Py)

    def eval_dx(xn_grid, yn_grid):
        xc = damp_outside(xn_grid, xl_n, xr_n, tau=0.06)
        yc = damp_outside(yn_grid, yt_n, yb_n, tau=0.08)
        Bx = natural_cubic_spline_basis(xc, kx)
        By = natural_cubic_spline_basis(yc, ky)
        return (By @ C.T) @ Bx.T

    return eval_dx, {
        'systems': len(systems),
        'bar_segments': len(segments),
        'dx_mode': mode,
        'bar_fit_rms_a': round(bar_rms_px, 2),
    }


def clean_frame_borders_prewarp(gray):
    """Remove thin dark scanner border strips directly touching the outer 4 image edges.

    Only removes connected dark components that touch the outermost 3-pixel image boundary
    AND stay strictly within a narrow outer margin (< 1.8% width/height), preventing black
    wedges from being pulled inward during warping while never touching page content.
    """
    H, W = gray.shape
    ink = (gray < 170).astype(np.uint8)
    out = gray.copy()
    max_h = max(8, int(H * 0.018))
    max_w = max(8, int(W * 0.018))

    # Top and bottom thin edge strips
    for is_top in (True, False):
        y0, y1 = (0, max_h * 2) if is_top else (H - max_h * 2, H)
        strip = ink[y0:y1, :]
        if strip.sum() == 0:
            continue
        num, labels, stats, _ = cv2.connectedComponentsWithStats(strip, connectivity=8)
        for lbl in range(1, num):
            bx, by, bw, bh, area = stats[lbl]
            touches_edge = (by <= 2) if is_top else (by + bh >= strip.shape[0] - 3)
            if touches_edge and bh <= max_h:
                mask = (labels[by:by + bh, bx:bx + bw] == lbl)
                out[y0 + by:y0 + by + bh, bx:bx + bw][mask] = 255

    # Left and right ultra-thin border lines (<= 0.6% W, touching exact border)
    thin_w = max(5, int(W * 0.006))
    for is_left in (True, False):
        x0, x1 = (0, thin_w * 2) if is_left else (W - thin_w * 2, W)
        strip = ink[:, x0:x1]
        if strip.sum() == 0:
            continue
        num, labels, stats, _ = cv2.connectedComponentsWithStats(strip, connectivity=8)
        for lbl in range(1, num):
            bx, by, bw, bh, area = stats[lbl]
            touches_edge = (bx <= 2) if is_left else (bx + bw >= strip.shape[1] - 3)
            if touches_edge and bw <= thin_w:
                mask = (labels[by:by + bh, bx:bx + bw] == lbl)
                out[by:by + bh, x0 + bx:x0 + bx + bw][mask] = 255
    return out


def compute_gutter_seams(gray, bbox):
    """Detect facing-page gutter bleed / spine split on left and right edges safely.

    Returns dict with optional 'left_seam' / 'right_seam' arrays (normalized x in [0, 1]
    at each analysis row y) that lie strictly inside a clean white corridor separating
    outer gutter/spine bleed from real page content (labels, page numbers, footnotes, lyrics).
    """
    H, W = gray.shape
    x_left, y_top, x_right, y_bot = bbox if bbox is not None else (W * 0.10, H * 0.05, W * 0.90, H * 0.95)
    ink = (gray < 185).astype(np.uint8)
    result = {'left_seam': None, 'right_seam': None, 'info': {}}

    for side in ('left', 'right'):
        if side == 'left':
            # Search zone strictly outside the staves (at most 8.5% of page width)
            zone_w = min(int(W * 0.085), max(0, int(x_left) - int(W * 0.006)))
            if zone_w < 16:
                continue
            strip = ink[:, :zone_w]
            # Flip horizontally? No, write unified logic by mirroring left -> right!
            # Actually mirroring makes left/right 100% symmetric and bug-free!
            strip_m = strip[:, ::-1]  # col 0 = score side, col zone_w-1 = outer page border
        else:
            x0 = max(int(W * 0.915), int(x_right) + int(W * 0.005))
            zone_w = W - x0
            if zone_w < 16:
                continue
            strip_m = ink[:, x0:]  # col 0 = score side, col zone_w-1 = outer page border

        sw = strip_m.shape[1]
        # Determine whether genuine gutter/spine bleed exists in the outer half/edge of strip_m!
        # Signal A: tall near-vertical spine crease in outer 5.5% of page width
        outer_55 = min(sw, max(10, int(W * 0.055)))
        outer_slice = strip_m[:, sw - outer_55:]
        # Dilate horizontally by 3px so a slightly tilted spine line aligns vertically
        spine_dil = cv2.dilate(outer_slice, np.ones((1, 7), np.uint8))
        col_cov = spine_dil.mean(axis=0)
        has_spine_line = float(col_cov.max()) >= 0.22

        # Signal B: multi-decile facing-page ink in very outer 3.5% of page width
        outer_35 = min(sw, max(8, int(W * 0.035)))
        deciles_hit = 0
        for d_i in range(10):
            r0, r1 = int(H * d_i / 10), int(H * (d_i + 1) / 10)
            if strip_m[r0:r1, sw - outer_35:].sum() >= 6:
                deciles_hit += 1
        has_facing_bleed = (deciles_hit >= 3)

        if not (has_spine_line or has_facing_bleed):
            continue

        # Identify which pixels in strip_m belong to gutter/bleed vs real page content!
        # Find the score-side boundary of the bleed:
        # 1. If there's a spine line, its score-facing edge is roughly at col_spine.
        # 2. Any ink in outer 3.5% when has_facing_bleed, or connected to the outer border/spine!
        bleed_seed = np.zeros_like(strip_m)
        if has_facing_bleed:
            bleed_seed[:, sw - outer_35:] = strip_m[:, sw - outer_35:]
        c_spine_inner = None
        if has_spine_line:
            # Mark columns with strong vertical spine presence + everything outside them
            spine_cols = np.flatnonzero(col_cov >= 0.20)
            if len(spine_cols) > 0:
                c_spine_inner = max(0, sw - outer_55 + int(spine_cols[0]) - 2)
                bleed_seed[:, c_spine_inner:] = strip_m[:, c_spine_inner:]

        # Grow bleed_seed across connected ink components (slightly bridged vertically/horizontally
        # within 3px) so a slightly tilted spine line or facing-page staff fragment is captured whole!
        # Wait: never let bleed grow into col 0..3 (touching score side)
        bridged = cv2.dilate(strip_m, np.ones((3, 3), np.uint8))
        num_cc, cc_labels, cc_stats, _ = cv2.connectedComponentsWithStats(bridged, connectivity=8)
        bleed_mask = np.zeros_like(strip_m)
        keep_mask = np.zeros_like(strip_m)
        for lbl in range(1, num_cc):
            bx, by, bw, bh, _ = cc_stats[lbl]
            comp = (cc_labels[by:by + bh, bx:bx + bw] == lbl)
            # If component touches score-side margin (col < 3) AND doesn't reach outer edge, keep it!
            if bx <= 2 and (bx + bw) < sw - 4:
                keep_mask[by:by + bh, bx:bx + bw][comp] = 1
                continue
            # Check if this component overlaps bleed_seed
            if np.any(bleed_seed[by:by + bh, bx:bx + bw][comp]):
                # Guard: never mark a small isolated object near top/bottom corner (like a page number!)
                # unless it touches the outer 2% border OR is on/outside the spine line.
                touches_outer = (bx + bw) >= sw - max(6, int(W * 0.02))
                is_tall_spine = bh >= H * 0.15
                on_or_outside_spine = (c_spine_inner is not None and (bx + bw) >= c_spine_inner)
                if touches_outer or is_tall_spine or on_or_outside_spine or (bx >= sw - outer_35):
                    bleed_mask[by:by + bh, bx:bx + bw][comp] = 1
                else:
                    keep_mask[by:by + bh, bx:bx + bw][comp] = 1
            else:
                keep_mask[by:by + bh, bx:bx + bw][comp] = 1

        if bleed_mask.sum() < 40:
            continue

        # Now find a smooth minimum-cost vertical white seam strictly between keep_mask (left, col 0)
        # and bleed_mask (right, col sw-1)!
        # Dilate keep_mask by 5px and bleed_mask by 3px so seam clears both with clean whitespace!
        keep_block = cv2.dilate(keep_mask, np.ones((7, 9), np.uint8))
        bleed_block = cv2.dilate(bleed_mask, np.ones((7, 7), np.uint8))

        step_y = 4
        nh = (H + step_y - 1) // step_y
        dp_cost = np.zeros((nh, sw), dtype=np.float32)

        for r in range(nh):
            r0, r1 = r * step_y, min(H, (r + 1) * step_y)
            kb = keep_block[r0:r1, :].max(axis=0)
            bb = bleed_block[r0:r1, :].max(axis=0)

            # Heavy penalty for crossing keep_mask (NEVER clip real score/labels/page numbers!)
            # Heavy penalty for staying to the RIGHT of any bleed pixel (must remove all bleed!)
            # Compute cumulative bleed to the left of col x: we want zero bleed_mask at col < x
            # Wait: in strip_m, bleed is on the RIGHT (large col), keep is on the LEFT (small col).
            # We whiten cols >= seam_x!
            # So:
            #  - Any keep_block pixel at col >= x would be clipped -> HUGE penalty!
            #  - Any bleed_block pixel at col < x would be left behind -> HIGH penalty!
            #  - Among all clean cols between keep_block and bleed_block, gently prefer staying
            #    closer to the outer edge (larger x) so we stay conservative and far from music!
            keep_to_right = np.cumsum(kb[::-1])[::-1]  # >0 if keep_block exists at >= x
            bleed_to_left = np.cumsum(bb)              # >0 if bleed_block exists at <= x
            row_c = np.zeros(sw, dtype=np.float32)
            row_c += (keep_to_right > 0) * 50000.0
            row_c += (bleed_to_left > 0) * 8000.0
            row_c += (kb > 0) * 100000.0
            row_c += (bb > 0) * 2000.0
            # Mild preference toward outer border (larger x) so we don't encroach unnecessarily
            row_c -= np.linspace(0.0, 20.0, sw, dtype=np.float32)
            # Don't sit at exact col 0..2 or col sw-2..sw-1
            row_c[:3] += 5000.0
            row_c[sw - 2:] += 5000.0
            dp_cost[r] = row_c

        dp = np.zeros_like(dp_cost)
        back = np.zeros((nh, sw), dtype=np.int32)
        dp[0] = dp_cost[0]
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
                    back[r] = np.clip(np.arange(sw) + dx, 0, sw - 1)
                else:
                    better = cand < dp[r]
                    dp[r, better] = cand[better]
                    back[r, better] = np.clip(np.arange(sw)[better] + dx, 0, sw - 1)

        seam_r = np.zeros(nh, dtype=np.int32)
        seam_r[-1] = int(np.argmin(dp[-1]))
        for r in range(nh - 2, -1, -1):
            seam_r[r] = back[r + 1, seam_r[r + 1]]

        # Expand & gently smooth seam
        seam_m = np.interp(np.arange(H), np.arange(nh) * step_y + step_y * 0.5, seam_r)
        seam_m = cv2.GaussianBlur(seam_m.reshape(-1, 1).astype(np.float32), (1, 31), 5.0).ravel()

        # Final safety verification: seam must clip ZERO pixels of keep_mask!
        keep_clipped = 0
        bleed_removed = 0
        for y in range(H):
            xc = int(round(seam_m[y]))
            if 0 <= xc < sw:
                keep_clipped += int(keep_mask[y, xc:].sum())
                bleed_removed += int(bleed_mask[y, xc:].sum())
        if keep_clipped > 10 or bleed_removed < 40:
            continue

        # Convert mirrored seam_m back to normalized full-page x coordinates
        if side == 'left':
            seam_x_norm = (zone_w - 1.0 - seam_m) / W
            result['left_seam'] = np.clip(seam_x_norm, 0.0, 0.10)
            result['info']['left'] = {
                'x_range': [round(float(result['left_seam'].min()), 4), round(float(result['left_seam'].max()), 4)],
                'removed_px': bleed_removed,
                'spine_line': has_spine_line,
                'deciles_hit': deciles_hit,
            }
        else:
            seam_x_norm = (x0 + seam_m) / W
            result['right_seam'] = np.clip(seam_x_norm, 0.90, 1.0)
            result['info']['right'] = {
                'x_range': [round(float(result['right_seam'].min()), 4), round(float(result['right_seam'].max()), 4)],
                'removed_px': bleed_removed,
                'spine_line': has_spine_line,
                'deciles_hit': deciles_hit,
            }

    return result


def apply_gutter_seams(img, seams):
    """Whiten pixels outside detected normalized left/right gutter seams."""
    H, W = img.shape
    out = img.copy()
    if seams['left_seam'] is not None:
        xs = np.interp(np.linspace(0, 1, H), np.linspace(0, 1, len(seams['left_seam'])), seams['left_seam']) * W
        cols = np.arange(W, dtype=np.float32)[None, :]
        out[cols < xs[:, None]] = 255
    if seams['right_seam'] is not None:
        xs = np.interp(np.linspace(0, 1, H), np.linspace(0, 1, len(seams['right_seam'])), seams['right_seam']) * W
        cols = np.arange(W, dtype=np.float32)[None, :]
        out[cols >= xs[:, None]] = 255
    return out


def encode_ccitt4_strips(gray_img, threshold=128):
    """Binarize grayscale image without dithering and encode to CCITT Group 4 strips.

    Keep the default threshold at the exact midpoint (128 = 50%): any biased
    threshold causes horizontal staff lines to jump +1 px thicker whenever the
    sub-pixel vertical warp phase crosses 0.5, producing radial starburst moire
    bands across sparse staves. With INTER_CUBIC at threshold=128, multi-pixel
    edges remain phase-invariant while 1-px lines stay < 128 (~112 at 0.5 px).
    """
    mono_arr = (gray_img >= threshold)
    # PIL '1' expects bool/uint8 with 0=black, 255=white
    pil_mono = Image.fromarray(mono_arr)
    height, width = gray_img.shape
    buf = BytesIO()
    pil_mono.save(buf, format='TIFF', compression='group4', tiffinfo={278: height})
    pil_mono.close()
    buf.seek(0)
    with Image.open(buf) as im:
        if im.tag_v2.get(259) != 4 or im.mode != '1':
            raise ValueError('CCITT Group 4 encoding failed.')
        offsets = im.tag_v2[273]
        lengths = im.tag_v2[279]
        rows_per_strip = im.tag_v2[278]
        black_is_one = (im.tag_v2[262] != 0)
    tiff = buf.getvalue()
    buf.close()
    strips = []
    for idx, (off, length) in enumerate(zip(offsets, lengths)):
        top = idx * rows_per_strip
        rows = min(rows_per_strip, height - top)
        if rows > 0:
            strips.append((top, rows, tiff[off:off + length]))
    return width, height, black_is_one, strips


def process_single_page(args_tuple):
    """Analyze, dewarp, verify, clean gutter, and encode one page. Returns dict with encoded payload."""
    pdf_path, page_idx, clean_gutter, encoding, threshold, compare_dir = args_tuple
    cv2.setNumThreads(1)
    t0 = time.perf_counter()

    doc = fitz.open(pdf_path)
    try:
        page = doc[page_idx]
        bounds = page.rect
        native_scale, is_1bit = page_native_info(page)

        # Render analysis grayscale (~1450x2050 gives crisp ~7px inter-staff spacing)
        a_scale = min(1450.0 / bounds.width, 2050.0 / bounds.height)
        pix_a = page.get_pixmap(matrix=fitz.Matrix(a_scale, a_scale), colorspace=fitz.csGRAY, alpha=False)
        gray_raw = np.frombuffer(pix_a.samples, np.uint8).reshape(pix_a.height, pix_a.width).copy()
        del pix_a
        H, W = gray_raw.shape
        nat_h = math.ceil(bounds.height * native_scale)
        nat_w = math.ceil(bounds.width * native_scale)
        nat_ratio = nat_h / float(H)

        # Pre-clean ultra-thin edge-touching frame borders so they don't warp into wedges
        gray_a = clean_frame_borders_prewarp(gray_raw) if clean_gutter else gray_raw

        traces, spacing, bbox = detect_staves_and_curves(gray_a)
        stats = {
            'page': page_idx + 1,
            'native_size': [nat_w, nat_h],
            'is_1bit_source': is_1bit,
            'n_staves': len(traces),
            'dewarped': False,
            'gutter_cleaned': False,
        }

        use_warp = False
        dx_norm_grid = None
        dy_norm_grid = None
        warped_a = gray_a

        if len(traces) >= 2 and bbox is not None:
            before_ptp = [float(t['ys'].max() - t['ys'].min()) for t in traces]
            before_rms = [float(np.sqrt(np.mean((t['ys'] - t['y_ref']) ** 2))) for t in traces]
            before_max_ptp_nat = max(before_ptp) * nat_ratio
            before_med_rms_nat = float(np.median(before_rms)) * nat_ratio
            stats['before_max_ptp_px'] = round(before_max_ptp_nat, 1)
            stats['before_med_rms_px'] = round(before_med_rms_nat, 1)

            # Skip warping if page is already dead flat (< 1.5 px median RMS AND < 6 px max excursion at 300 DPI)
            if before_med_rms_nat >= 1.5 or before_max_ptp_nat >= 6.0:
                eval_dy, dy_fit_rms, _ = fit_vertical_warp(traces, (H, W), bbox)

                # Evaluate on a 128x128 smooth control grid (fast & exact!)
                gx = np.linspace(0.0, 1.0, 128)
                gy = np.linspace(0.0, 1.0, 128)
                dy_g = eval_dy(gx, gy)  # normalized H units

                # Check vertical Jacobian (1 + d(dy)/dy) stays well-behaved (no fold/pinch)
                ddy_dy = np.gradient(dy_g, gy, axis=0)
                jac_y_min, jac_y_max = float(1.0 + ddy_dy.min()), float(1.0 + ddy_dy.max())

                if 0.75 <= jac_y_min and jac_y_max <= 1.35:
                    # Apply vertical warp at analysis scale for barline tracking
                    dy_full_a = cv2.resize(dy_g.astype(np.float32), (W, H), interpolation=cv2.INTER_CUBIC) * H
                    XX, YY = np.meshgrid(np.arange(W, dtype=np.float32), np.arange(H, dtype=np.float32))
                    gray_yrect = cv2.remap(gray_a, XX, (YY + dy_full_a).astype(np.float32),
                                           cv2.INTER_CUBIC, borderMode=cv2.BORDER_CONSTANT, borderValue=255)

                    # Fit smooth horizontal warp from per-system vertical barlines + orthogonality
                    eval_dx, bar_meta = fit_horizontal_warp(gray_yrect, eval_dy, traces, spacing, bbox)
                    dx_g = eval_dx(gx, gy)  # normalized W units

                    # Check horizontal Jacobian
                    ddx_dx = np.gradient(dx_g, gx, axis=1)
                    jac_x_min, jac_x_max = float(1.0 + ddx_dx.min()), float(1.0 + ddx_dx.max())
                    if not (0.80 <= jac_x_min and jac_x_max <= 1.25):
                        dx_g = np.zeros_like(dx_g)
                        bar_meta['dx_mode'] = 'disabled_jacobian'

                    # Compose combined displacement on the 128x128 grid:
                    # (x, y) -> (x + dx(x, y), y + dy(x + dx(x, y), y))
                    GX, GY = np.meshgrid(gx, gy)
                    x_mid_g = np.clip(GX + dx_g, 0.0, 1.0)
                    dy_comb_g = cv2.remap(
                        dy_g.astype(np.float32),
                        (x_mid_g * (len(gx) - 1)).astype(np.float32),
                        (GY * (len(gy) - 1)).astype(np.float32),
                        cv2.INTER_LINEAR,
                        borderMode=cv2.BORDER_REPLICATE,
                    ).astype(np.float64)

                    dx_full_a = cv2.resize(dx_g.astype(np.float32), (W, H), interpolation=cv2.INTER_CUBIC) * W
                    dy_comb_a = cv2.resize(dy_comb_g.astype(np.float32), (W, H), interpolation=cv2.INTER_CUBIC) * H
                    cand_a = cv2.remap(
                        gray_a,
                        (XX + dx_full_a).astype(np.float32),
                        (YY + dy_comb_a).astype(np.float32),
                        cv2.INTER_CUBIC,
                        borderMode=cv2.BORDER_CONSTANT,
                        borderValue=255,
                    )

                    # Verify improvement using the same staff spacing!
                    traces_after, _, bbox_after = detect_staves_and_curves(cand_a, fixed_spacing=spacing)
                    if len(traces_after) >= max(2, int(len(traces) * 0.7)):
                        after_ptp = [float(t['ys'].max() - t['ys'].min()) for t in traces_after]
                        after_rms = [float(np.sqrt(np.mean((t['ys'] - t['y_ref']) ** 2))) for t in traces_after]
                        after_max_ptp_nat = max(after_ptp) * nat_ratio
                        after_med_rms_nat = float(np.median(after_rms)) * nat_ratio
                        improved = (
                            after_med_rms_nat < before_med_rms_nat * 0.75
                            or (after_max_ptp_nat < before_max_ptp_nat * 0.75 and after_med_rms_nat <= before_med_rms_nat + 0.5)
                        )
                        if improved:
                            use_warp = True
                            dx_norm_grid = dx_g.astype(np.float32)
                            dy_norm_grid = dy_comb_g.astype(np.float32)
                            warped_a = cand_a
                            bbox = bbox_after or bbox
                            stats.update({
                                'dewarped': True,
                                'after_max_ptp_px': round(after_max_ptp_nat, 1),
                                'after_med_rms_px': round(after_med_rms_nat, 1),
                                'dy_fit_rms_px': round(dy_fit_rms * nat_ratio, 1),
                                **bar_meta,
                            })
                        else:
                            stats['warp_rejected'] = f'not_improved ({before_med_rms_nat:.1f}->{after_med_rms_nat:.1f})'
                    else:
                        stats['warp_rejected'] = 'post_staff_check_failed'
                else:
                    stats['warp_rejected'] = f'jacobian_y ({jac_y_min:.2f}..{jac_y_max:.2f})'

        # Gutter / page-split cleaning on straightened (or unwarped) analysis page
        seams = {'left_seam': None, 'right_seam': None, 'info': {}}
        if clean_gutter:
            seams = compute_gutter_seams(warped_a, bbox)
            if seams['left_seam'] is not None or seams['right_seam'] is not None:
                stats['gutter_cleaned'] = True
                stats['gutter'] = seams['info']

        # Also check if prewarp frame-border cleanup actually removed meaningful border ink
        frame_border_changed = clean_gutter and int((gray_a != gray_raw).sum()) > 100

        # Save optional visual before/after comparison PNG
        if compare_dir is not None:
            cleaned_a = apply_gutter_seams(warped_a, seams) if stats['gutter_cleaned'] else warped_a
            def add_grid(im):
                rgb = cv2.cvtColor(im, cv2.COLOR_GRAY2BGR)
                hh, ww = im.shape
                for yf in np.linspace(0.08, 0.92, 11):
                    cv2.line(rgb, (0, int(hh * yf)), (ww, int(hh * yf)), (215, 215, 255), 1)
                for xf in np.linspace(0.10, 0.90, 9):
                    cv2.line(rgb, (int(ww * xf), 0), (int(ww * xf), hh), (255, 215, 215), 1)
                return rgb
            comp = np.hstack([add_grid(gray_raw), np.full((H, 10, 3), (0, 128, 255), np.uint8), add_grid(cleaned_a)])
            cv2.imwrite(str(Path(compare_dir) / f'page_{page_idx + 1:03d}_compare.png'), comp)

        # If nothing changed on this page, tell writer to copy source page verbatim!
        if not use_warp and not stats['gutter_cleaned'] and not frame_border_changed:
            stats['seconds'] = round(time.perf_counter() - t0, 3)
            return {'page_idx': page_idx, 'copy_original': True, 'stats': stats}

        # Render full native resolution scan & apply tiled remap + gutter cleanup
        # Cap total pixels at 50 MP to bound memory cleanly
        if nat_w * nat_h > 50_000_000:
            shrink = math.sqrt(50_000_000 / float(nat_w * nat_h))
            native_scale *= shrink
        pix_n = page.get_pixmap(matrix=fitz.Matrix(native_scale, native_scale),
                                colorspace=fitz.csGRAY, alpha=False)
        gray_n = np.frombuffer(pix_n.samples, np.uint8).reshape(pix_n.height, pix_n.width).copy()
        del pix_n
        Hn, Wn = gray_n.shape

        if clean_gutter:
            gray_n = clean_frame_borders_prewarp(gray_n)

        if use_warp:
            # Tiled remap in horizontal bands (~640 rows) keeps temporary float32 remap buffers tiny (~18 MB)!
            out_n = np.empty((Hn, Wn), dtype=np.uint8)
            band_h = 640
            x_base = np.arange(Wn, dtype=np.float32)
            # Upsample normalized 128x128 warp grids smoothly
            dx_full_n = cv2.resize(dx_norm_grid, (Wn, Hn), interpolation=cv2.INTER_CUBIC) * Wn
            dy_full_n = cv2.resize(dy_norm_grid, (Wn, Hn), interpolation=cv2.INTER_CUBIC) * Hn
            for y0 in range(0, Hn, band_h):
                y1 = min(Hn, y0 + band_h)
                y_base = np.arange(y0, y1, dtype=np.float32)
                mx = x_base[None, :] + dx_full_n[y0:y1, :]
                my = y_base[:, None] + dy_full_n[y0:y1, :]
                out_n[y0:y1, :] = cv2.remap(
                    gray_n, mx, my, cv2.INTER_CUBIC,
                    borderMode=cv2.BORDER_CONSTANT, borderValue=255,
                )
            del dx_full_n, dy_full_n, gray_n
        else:
            out_n = gray_n

        if stats['gutter_cleaned']:
            out_n = apply_gutter_seams(out_n, seams)

        # Encode output page stream
        use_ccitt = (encoding == 'ccitt4') or (encoding == 'auto' and is_1bit)
        if use_ccitt:
            ew, eh, black_is_one, strips = encode_ccitt4_strips(out_n, threshold=threshold)
            del out_n
            payload = {
                'format': 'ccitt4',
                'width': ew,
                'height': eh,
                'black_is_one': black_is_one,
                'strips': strips,
            }
            stats['encoding'] = 'ccitt4'
        else:
            compressed = zlib.compress(out_n, level=6)
            eh, ew = out_n.shape
            del out_n
            payload = {
                'format': 'gray_flate',
                'width': ew,
                'height': eh,
                'stream': compressed,
            }
            stats['encoding'] = 'gray_flate'

        stats['seconds'] = round(time.perf_counter() - t0, 3)
        return {'page_idx': page_idx, 'copy_original': False, 'payload': payload, 'stats': stats}
    finally:
        doc.close()


def write_encoded_page(output, src_doc, result):
    """Insert a processed (or verbatim-copied) page into the output PDF."""
    page_idx = result['page_idx']
    if result['copy_original']:
        output.insert_pdf(src_doc, from_page=page_idx, to_page=page_idx)
        return
    bounds = src_doc[page_idx].rect
    target = output.new_page(width=bounds.width, height=bounds.height)
    payload = result['payload']
    if payload['format'] == 'ccitt4':
        w, h = payload['width'], payload['height']
        black_str = 'true' if payload['black_is_one'] else 'false'
        for top, rows, data in payload['strips']:
            xref = output.get_new_xref()
            output.update_object(
                xref,
                f'<< /Type /XObject /Subtype /Image /Width {w} /Height {rows} '
                f'/BitsPerComponent 1 /ColorSpace /DeviceGray /Filter /CCITTFaxDecode '
                f'/DecodeParms << /K -1 /Columns {w} /Rows {rows} /BlackIs1 {black_str} >> >>',
            )
            output.update_stream(xref, data, compress=False)
            output.xref_set_key(xref, 'Filter', '/CCITTFaxDecode')
            output.xref_set_key(
                xref,
                'DecodeParms',
                f'<< /K -1 /Columns {w} /Rows {rows} /BlackIs1 {black_str} >>',
            )
            rect = fitz.Rect(0, top / h * bounds.height, bounds.width, (top + rows) / h * bounds.height)
            target.insert_image(rect, xref=xref, keep_proportion=False)
    else:
        w, h = payload['width'], payload['height']
        xref = output.get_new_xref()
        output.update_object(
            xref,
            f'<< /Type /XObject /Subtype /Image /Width {w} /Height {h} '
            f'/BitsPerComponent 8 /ColorSpace /DeviceGray >>',
        )
        output.update_stream(xref, payload['stream'], compress=False)
        output.xref_set_key(xref, 'Filter', '/FlateDecode')
        target.insert_image(target.rect, xref=xref, keep_proportion=False)


def dewarp_pdf(source, destination, pages_spec=None, clean_gutter=True,
               encoding='auto', threshold=128, workers=1, compare_dir=None, report_path=None):
    source = Path(source)
    destination = Path(destination)
    if source.resolve() == destination.resolve():
        raise ValueError('Destination must not overwrite the source PDF.')
    if not source.is_file():
        raise FileNotFoundError(f'Source PDF not found: {source}')

    if compare_dir is not None:
        Path(compare_dir).mkdir(parents=True, exist_ok=True)
    destination.parent.mkdir(parents=True, exist_ok=True)

    started = time.perf_counter()
    with fitz.open(source) as src_doc:
        total_pages = len(src_doc)
        selected = parse_page_spec(pages_spec, total_pages)
        if not selected:
            raise ValueError('No valid pages selected.')

        tasks = [
            (str(source), idx, clean_gutter, encoding, threshold,
             str(compare_dir) if compare_dir else None)
            for idx in selected
        ]

        all_stats = []
        handle, temp_path = tempfile.mkstemp(prefix='.dewarp-', suffix='.pdf', dir=destination.parent)
        os.close(handle)
        try:
            with fitz.open() as output:
                if workers > 1 and len(tasks) > 1:
                    with ProcessPoolExecutor(max_workers=workers) as pool:
                        for done, res in enumerate(pool.map(process_single_page, tasks), 1):
                            write_encoded_page(output, src_doc, res)
                            all_stats.append(res['stats'])
                            st = res['stats']
                            b_rms = st.get('before_med_rms_px', '-')
                            a_rms = st.get('after_med_rms_px', '-')
                            print(
                                f"[{done:3d}/{len(tasks)}] p.{st['page']:3d} "
                                f"dewarp={str(st['dewarped']):5s} rms={b_rms}->{a_rms} "
                                f"gutter={str(st['gutter_cleaned']):5s} "
                                f"bars={st.get('bar_segments', 0):2d}({st.get('dx_mode', '-')}) "
                                f"({st['seconds']:.2f}s)",
                                flush=True,
                            )
                else:
                    for done, task in enumerate(tasks, 1):
                        res = process_single_page(task)
                        write_encoded_page(output, src_doc, res)
                        all_stats.append(res['stats'])
                        st = res['stats']
                        b_rms = st.get('before_med_rms_px', '-')
                        a_rms = st.get('after_med_rms_px', '-')
                        print(
                            f"[{done:3d}/{len(tasks)}] p.{st['page']:3d} "
                            f"dewarp={str(st['dewarped']):5s} rms={b_rms}->{a_rms} "
                            f"gutter={str(st['gutter_cleaned']):5s} "
                            f"bars={st.get('bar_segments', 0):2d}({st.get('dx_mode', '-')}) "
                            f"({st['seconds']:.2f}s)",
                            flush=True,
                        )
                        fitz.TOOLS.store_shrink(100)

                meta = src_doc.metadata.copy()
                meta['modDate'] = fitz.get_pdf_now()
                meta['producer'] = 'dewarp-score-pdf.py (2D spline dewarp + gutter cleanup)'
                output.set_metadata(meta)
                if not pages_spec and src_doc.get_toc():
                    output.set_toc(src_doc.get_toc())
                output.save(temp_path, garbage=4, deflate=True, use_objstms=True)

            # Verify output page count and dimensions before replacing destination
            with fitz.open(temp_path) as check:
                if len(check) != len(selected):
                    raise ValueError(f'Page count mismatch: expected {len(selected)}, got {len(check)}')
            os.replace(temp_path, destination)
            temp_path = None
        finally:
            if temp_path and os.path.exists(temp_path):
                os.unlink(temp_path)

    elapsed = round(time.perf_counter() - started, 2)
    dewarped_cnt = sum(1 for s in all_stats if s['dewarped'])
    gutter_cnt = sum(1 for s in all_stats if s['gutter_cleaned'])
    before_rms_vals = [s['before_med_rms_px'] for s in all_stats if 'before_med_rms_px' in s]
    after_rms_vals = [s['after_med_rms_px'] for s in all_stats if 'after_med_rms_px' in s]
    before_ptp_vals = [s['before_max_ptp_px'] for s in all_stats if 'before_max_ptp_px' in s]
    after_ptp_vals = [s['after_max_ptp_px'] for s in all_stats if 'after_max_ptp_px' in s]

    summary = {
        'source': str(source),
        'destination': str(destination),
        'source_bytes': source.stat().st_size,
        'destination_bytes': destination.stat().st_size,
        'pages_processed': len(all_stats),
        'pages_dewarped': dewarped_cnt,
        'pages_gutter_cleaned': gutter_cnt,
        'median_before_rms_px': round(float(np.median(before_rms_vals)), 2) if before_rms_vals else None,
        'median_after_rms_px': round(float(np.median(after_rms_vals)), 2) if after_rms_vals else None,
        'median_before_max_ptp_px': round(float(np.median(before_ptp_vals)), 2) if before_ptp_vals else None,
        'median_after_max_ptp_px': round(float(np.median(after_ptp_vals)), 2) if after_ptp_vals else None,
        'elapsed_seconds': elapsed,
        'pages': all_stats,
    }
    if report_path:
        Path(report_path).parent.mkdir(parents=True, exist_ok=True)
        Path(report_path).write_text(json.dumps(summary, indent=2))
    print(
        f"\nCompleted {len(all_stats)} pages in {elapsed:.2f}s | "
        f"dewarped={dewarped_cnt}, gutter_cleaned={gutter_cnt} | "
        f"median staff RMS: {summary['median_before_rms_px']} -> {summary['median_after_rms_px']} px | "
        f"size: {summary['source_bytes'] / 1e6:.2f} MB -> {summary['destination_bytes'] / 1e6:.2f} MB",
        flush=True,
    )
    return summary


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path, help='Input scanned score PDF')
    parser.add_argument('destination', type=Path, help='Output straightened PDF (must differ from source)')
    parser.add_argument('--pages', default=None, help='Optional 1-based page list/ranges, e.g. 1-10,20,66')
    parser.add_argument('--no-gutter-clean', action='store_true', help='Disable gutter/page-split border cleanup')
    parser.add_argument('--encoding', choices=('auto', 'ccitt4', 'gray'), default='auto',
                        help='Output raster encoding (default: auto = CCITT G4 for 1-bit scans, grayscale otherwise)')
    parser.add_argument('--threshold', type=int, default=128,
                        help='Binarization threshold (0..255) for CCITT4 encoding (default: 128 = midpoint to prevent moire)')
    parser.add_argument('--workers', type=int, default=1, help='Parallel worker processes (default: 1)')
    parser.add_argument('--compare-dir', type=Path, default=None,
                        help='Optional directory to save side-by-side before/after PNGs')
    parser.add_argument('--report', type=Path, default=None,
                        help='Optional path to write per-page JSON metrics report')
    args = parser.parse_args()
    dewarp_pdf(
        args.source,
        args.destination,
        pages_spec=args.pages,
        clean_gutter=not args.no_gutter_clean,
        encoding=args.encoding,
        threshold=args.threshold,
        workers=max(1, args.workers),
        compare_dir=args.compare_dir,
        report_path=args.report,
    )
    return 0


if __name__ == '__main__':
    sys.exit(main())
