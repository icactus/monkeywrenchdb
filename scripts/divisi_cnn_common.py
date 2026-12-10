#!/usr/bin/env python3
"""Shared geometry, slope-deskewed 3-band croppers, union candidate generator, and CNN builders for 2-staff divisi.

Every cropper and candidate rule here is designed for 1:1 numerical parity with
synpdf_182/editmode/barline-detect-v2.js and barline-patch-cnn-runtime.js.
"""

import numpy as np

BARLINE_BANDS = (36, 24, 36)  # 96 rows total: upper(36) + gap(24) + lower(36)
BARLINE_H = sum(BARLINE_BANDS)
BARLINE_W = 32

PAIR_H = 96
PAIR_LEFT_W = 40
PAIR_RIGHT_W = 24
PAIR_W = PAIR_LEFT_W + PAIR_RIGHT_W  # 64

MMR_H = 96
MMR_W = 96
MMR_BANDS = (22, 16, 26, 16, 16)  # above-upper, upper, full-gap, lower, below-lower


def interp_staff_at_x(staff, x):
    """Linearly interpolate (top, bot, sp) for a fitted member staff at horizontal coordinate x."""
    x1 = float(staff["x1"])
    x2 = float(staff["x2"])
    t = (float(x) - x1) / (x2 - x1) if abs(x2 - x1) > 1e-6 else 0.0
    t = max(0.0, min(1.0, t))
    top = float(staff["ltop"]) + t * (float(staff["rtop"]) - float(staff["ltop"]))
    bot = float(staff["lbot"]) + t * (float(staff["rbot"]) - float(staff["lbot"]))
    sp = max(2.0, (bot - top) / 4.0)
    return top, bot, sp


def estimate_pair_slope(upper, lower):
    """Estimate local page slope dy/dx (radians/ratio) from the two member staves."""
    slopes = []
    for st in (upper, lower):
        dx = float(st["x2"]) - float(st["x1"])
        if dx >= 40.0:
            dy = 0.5 * ((float(st["rtop"]) - float(st["ltop"])) + (float(st["rbot"]) - float(st["lbot"])))
            slopes.append(dy / dx)
    if not slopes:
        return 0.0
    slope = float(np.mean(slopes))
    return max(-0.08, min(0.08, slope))


def bilinear_sample_ink(gray, sx, sy):
    """Vectorized bilinear sample of normalized ink (255 - gray) / 255.0 with white (0.0 ink) out-of-bounds."""
    gh, gw = gray.shape
    x0 = np.floor(sx).astype(np.int32)
    y0 = np.floor(sy).astype(np.int32)
    fx = (sx - x0).astype(np.float32)
    fy = (sy - y0).astype(np.float32)

    def fetch(xi, yi):
        valid = (xi >= 0) & (xi < gw) & (yi >= 0) & (yi < gh)
        xc = np.clip(xi, 0, gw - 1)
        yc = np.clip(yi, 0, gh - 1)
        vals = gray[yc, xc].astype(np.float32)
        return np.where(valid, vals, 255.0)

    v00 = fetch(x0, y0)
    v01 = fetch(x0 + 1, y0)
    v10 = fetch(x0, y0 + 1)
    v11 = fetch(x0 + 1, y0 + 1)
    top = v00 + (v01 - v00) * fx
    bot = v10 + (v11 - v10) * fx
    val = top + (bot - top) * fy
    return np.clip((255.0 - val) / 255.0, 0.0, 1.0).astype(np.float32)


def extract_3band_patch(gray, x_center, upper, lower, out_w=BARLINE_W, x_left_sp=1.5, x_right_sp=1.5,
                        band_h=BARLINE_BANDS, slope_override=None, gap_pad_frac=0.0):
    """Extract a slope-deskewed 3-band vertically-registered patch (96 x out_w) in float32 ink [0, 1]."""
    u_top, u_bot, u_sp = interp_staff_at_x(upper, x_center)
    l_top, l_bot, l_sp = interp_staff_at_x(lower, x_center)
    if l_top <= u_bot - 0.5 * u_sp:
        return None
    mean_sp = 0.5 * (u_sp + l_sp)
    slope = estimate_pair_slope(upper, lower) if slope_override is None else float(slope_override)
    y_mid = 0.5 * (u_top + l_bot)

    h_u, h_g, h_l = band_h
    u_y0 = u_top - 0.8 * u_sp
    u_y1 = u_bot + 0.8 * u_sp
    g_y0 = u_bot + gap_pad_frac * max(1.0, l_top - u_bot)
    g_y1 = max(g_y0 + 1.0, l_top - gap_pad_frac * max(1.0, l_top - u_bot))
    l_y0 = l_top - 0.8 * l_sp
    l_y1 = l_bot + 0.8 * l_sp

    ry_u = u_y0 + (np.arange(h_u, dtype=np.float32) + 0.5) * ((u_y1 - u_y0) / h_u)
    ry_g = g_y0 + (np.arange(h_g, dtype=np.float32) + 0.5) * ((g_y1 - g_y0) / h_g)
    ry_l = l_y0 + (np.arange(h_l, dtype=np.float32) + 0.5) * ((l_y1 - l_y0) / h_l)
    sy = np.concatenate([ry_u, ry_g, ry_l], axis=0)[:, None]  # (96, 1)

    dx = (-x_left_sp + (np.arange(out_w, dtype=np.float32) + 0.5) * ((x_left_sp + x_right_sp) / out_w)) * mean_sp
    sx = float(x_center) - (sy - y_mid) * slope + dx[None, :]  # (96, out_w)
    sy_grid = np.broadcast_to(sy, sx.shape)
    return bilinear_sample_ink(gray, sx, sy_grid)


def extract_3band_pair_crop(gray, upper, lower):
    """Extract dual-edge 96 x 64 crop (left 40px around x1 + right 24px around x2) for Stage-1 pairing."""
    x_left = min(float(upper["x1"]), float(lower["x1"]))
    x_right = max(float(upper["x2"]), float(lower["x2"]))
    left_view = extract_3band_patch(gray, x_left, upper, lower, out_w=PAIR_LEFT_W, x_left_sp=3.0, x_right_sp=1.5)
    right_view = extract_3band_patch(gray, x_right, upper, lower, out_w=PAIR_RIGHT_W, x_left_sp=1.5, x_right_sp=1.0)
    if left_view is None or right_view is None:
        return None
    return np.concatenate([left_view, right_view], axis=1)


def extract_divisi_mmr_crop(gray, x0, x1, upper, lower):
    """Extract 5-band 96 x 96 float32 ink crop for 2-staff multimeasure-rest presence detection."""
    import cv2

    gh, gw = gray.shape
    ix0 = max(0, int(round(x0)))
    ix1 = min(gw, int(round(x1)))
    if ix1 - ix0 < 4:
        return None
    xm = 0.5 * (ix0 + ix1)
    u_top, u_bot, u_sp = interp_staff_at_x(upper, xm)
    l_top, l_bot, l_sp = interp_staff_at_x(lower, xm)
    if l_top <= u_bot:
        return None

    ranges = [
        (u_top - 3.6 * u_sp, u_top, MMR_BANDS[0]),
        (u_top, u_bot, MMR_BANDS[1]),
        (u_bot, l_top, MMR_BANDS[2]),
        (l_top, l_bot, MMR_BANDS[3]),
        (l_bot, l_bot + 1.4 * l_sp, MMR_BANDS[4]),
    ]
    bands = []
    for y_a, y_b, dst_h in ranges:
        iy0 = int(round(y_a))
        iy1 = max(iy0 + 1, int(round(y_b)))
        ph = iy1 - iy0
        pw = ix1 - ix0
        patch = np.full((ph, pw), 255, dtype=np.uint8)
        sy0, sy1 = max(0, iy0), min(gh, iy1)
        if sy1 > sy0:
            patch[sy0 - iy0:sy1 - iy0, :] = gray[sy0:sy1, ix0:ix1]
        interp = cv2.INTER_AREA if (pw > MMR_W or ph > dst_h) else cv2.INTER_LINEAR
        resized = cv2.resize(patch, (MMR_W, dst_h), interpolation=interp)
        bands.append((255.0 - resized.astype(np.float32)) / 255.0)
    return np.concatenate(bands, axis=0).astype(np.float32)


def fit_two_staves_in_envelope(gray, x1, x2, l_top, l_bot, r_top, r_bot):
    """Recover exact upper and lower 5-line member staves inside a reviewed 2-line envelope.

    Returns dict(upper, lower, sp, gap_sp) for valid 2-staff systems, ('3plus', gap_sp) if a 3rd
    staff exists inside the gap, or None if fitting fails.
    """
    gh, gw = gray.shape
    ix1 = max(0, int(round(x1)))
    ix2 = min(gw, int(round(x2)))
    if ix2 - ix1 < 40:
        return None
    y_min = max(0, int(round(min(l_top, r_top) - 24)))
    y_max = min(gh, int(round(max(l_bot, r_bot) + 24)))
    if y_max - y_min < 40:
        return None

    def find_best_5comb(strip, est_top, est_bot, sp_hint=None):
        prof = (strip < 185).mean(axis=1).astype(np.float32)
        n = len(prof)
        if n < 24:
            return None
        p_sm = np.maximum(prof, np.maximum(np.roll(prof, 1), np.roll(prof, -1)))
        best_sc = -1e9
        best = None
        if sp_hint is not None:
            sp_lo = max(6, int(round(sp_hint * 0.85)))
            sp_hi = min(32, int(round(sp_hint * 1.15)) + 1)
        else:
            sp_lo, sp_hi = 8, 28
        for sp_2 in range(sp_lo * 2, sp_hi * 2 + 1):
            sp = sp_2 * 0.5
            span4 = int(round(4 * sp))
            if span4 + 2 >= n:
                continue
            if est_top is not None:
                c0 = max(0, int(round(est_top - y_min - 18)))
                c1 = min(n - span4 - 1, int(round(est_top - y_min + 18)))
            else:
                c0 = max(0, int(round(est_bot - y_min - 4 * sp - 18)))
                c1 = min(n - span4 - 1, int(round(est_bot - y_min - 4 * sp + 18)))
            if c1 < c0:
                continue
            offs = np.round(np.arange(5) * sp).astype(np.int32)
            mids = np.round((np.arange(4) + 0.5) * sp).astype(np.int32)
            ys = np.arange(c0, c1 + 1)[:, None]
            line_sc = p_sm[ys + offs].mean(axis=1)
            mid_sc = prof[ys + mids].mean(axis=1)
            sc = line_sc - 0.45 * mid_sc
            bi = int(np.argmax(sc))
            if float(sc[bi]) > best_sc:
                best_sc = float(sc[bi])
                best = (y_min + int(c0 + bi), sp, float(line_sc[bi]), float(sc[bi]))
        return best

    full = gray[y_min:y_max, ix1:ix2]
    u_full = find_best_5comb(full, 0.5 * (l_top + r_top), None)
    if not u_full or u_full[2] < 0.22:
        return None
    sp0 = u_full[1]
    l_full = find_best_5comb(full, None, 0.5 * (l_bot + r_bot), sp_hint=sp0)
    if not l_full or l_full[2] < 0.22:
        return None
    u_bot_est = u_full[0] + 4.0 * sp0
    l_top_est = l_full[0]
    if l_top_est <= u_bot_est + 0.6 * sp0:
        return None

    gap_h = l_top_est - u_bot_est
    if gap_h > 6.5 * sp0:
        g_prof = (full < 185).mean(axis=1).astype(np.float32)
        g_sm = np.maximum(g_prof, np.maximum(np.roll(g_prof, 1), np.roll(g_prof, -1)))
        offs = np.round(np.arange(5) * sp0).astype(np.int32)
        mids = np.round((np.arange(4) + 0.5) * sp0).astype(np.int32)
        gc0 = int(round(u_bot_est - y_min + 1.2 * sp0))
        gc1 = int(round(l_top_est - y_min - 5.2 * sp0))
        if gc1 >= gc0 and gc1 + int(offs[-1]) < len(g_prof):
            ys = np.arange(gc0, gc1 + 1)[:, None]
            g_sc = g_sm[ys + offs].mean(axis=1) - 0.45 * g_prof[ys + mids].mean(axis=1)
            bi = int(np.argmax(g_sc))
            if float(g_sc[bi]) > 0.30 and float(g_sm[ys[bi] + offs].mean()) > 0.35:
                return ("3plus", gap_h / sp0)

    w3 = max(30, (ix2 - ix1) // 3)
    left_s = gray[y_min:y_max, ix1:ix1 + w3]
    right_s = gray[y_min:y_max, ix2 - w3:ix2]
    ul = find_best_5comb(left_s, l_top, None, sp_hint=sp0)
    ur = find_best_5comb(right_s, r_top, None, sp_hint=sp0)
    ll = find_best_5comb(left_s, None, l_bot, sp_hint=sp0)
    lr = find_best_5comb(right_s, None, r_bot, sp_hint=sp0)
    if not (ul and ur and ll and lr):
        return None

    # Extrapolate left-third center (x1 + w3/2) and right-third center (x2 - w3/2) back to exact x1, x2
    def extrap(y_l, y_r):
        xc_l = ix1 + 0.5 * w3
        xc_r = ix2 - 0.5 * w3
        if xc_r <= xc_l + 1.0:
            return float(y_l), float(y_r)
        m = (y_r - y_l) / (xc_r - xc_l)
        m = max(-0.08, min(0.08, m))
        return float(y_l + m * (ix1 - xc_l)), float(y_r + m * (ix2 - xc_r))

    u_lt, u_rt = extrap(ul[0], ur[0])
    u_lb, u_rb = extrap(ul[0] + 4.0 * ul[1], ur[0] + 4.0 * ur[1])
    l_lt, l_rt = extrap(ll[0], lr[0])
    l_lb, l_rb = extrap(ll[0] + 4.0 * ll[1], lr[0] + 4.0 * lr[1])

    upper = {"x1": float(ix1), "x2": float(ix2), "ltop": u_lt, "rtop": u_rt, "lbot": u_lb, "rbot": u_rb}
    lower = {"x1": float(ix1), "x2": float(ix2), "ltop": l_lt, "rtop": l_rt, "lbot": l_lb, "rbot": l_rb}
    return {"upper": upper, "lower": lower, "sp": float(sp0), "gap_sp": float(gap_h / sp0)}


def _single_staff_barline_peaks(gray, staff, dark_thresh=195):
    """Fast high-recall barline candidate peaks for a single 5-line staff (mirrors prepareCnnCandidatesForSystem)."""
    gh, gw = gray.shape
    x1 = max(2, int(round(staff["x1"])) + 2)
    x2 = min(gw - 3, int(round(staff["x2"])) - 2)
    if x2 <= x1 + 4:
        return np.empty(0, dtype=np.int32), np.empty(0, dtype=np.float32)

    slope = 0.0
    dx_span = float(staff["x2"]) - float(staff["x1"])
    if dx_span >= 40.0:
        slope = max(-0.08, min(0.08, 0.5 * ((staff["rtop"] - staff["ltop"]) + (staff["rbot"] - staff["lbot"])) / dx_span))

    xs = np.arange(x1, x2 + 1, dtype=np.int32)
    t = np.clip((xs - staff["x1"]) / max(1.0, dx_span), 0.0, 1.0)
    tops = staff["ltop"] + t * (staff["rtop"] - staff["ltop"])
    bots = staff["lbot"] + t * (staff["rbot"] - staff["lbot"])
    sp = max(4.0, float(np.median(bots - tops) / 4.0))

    # Sample 17 evenly spaced vertical points across [top..bot] with +-1px horizontal tolerance
    fracs = np.linspace(0.05, 0.95, 17, dtype=np.float32)
    cov = np.zeros(len(xs), dtype=np.float32)
    mean_ink = np.zeros(len(xs), dtype=np.float32)
    ymid = 0.5 * (tops + bots)
    for f in fracs:
        ys = np.clip(np.round(tops + f * (bots - tops)).astype(np.int32), 0, gh - 1)
        x_f = np.round(xs - (ys - ymid) * slope).astype(np.int32)
        xm1 = np.clip(x_f - 1, 0, gw - 1)
        x0 = np.clip(x_f, 0, gw - 1)
        xp1 = np.clip(x_f + 1, 0, gw - 1)
        g_min = np.minimum(gray[ys, x0], np.minimum(gray[ys, xm1], gray[ys, xp1]))
        cov += (g_min < dark_thresh).astype(np.float32)
        mean_ink += (255.0 - gray[ys, x0].astype(np.float32)) / 255.0
    cov /= len(fracs)
    mean_ink /= len(fracs)

    # Candidate if coverage >= 0.65 (high recall for faint/broken barlines too)
    mask = cov >= 0.65
    if not np.any(mask):
        return np.empty(0, dtype=np.int32), np.empty(0, dtype=np.float32)

    score = cov * 0.75 + mean_ink * 0.25
    # Extract peak of each contiguous dark run (and sub-peaks separated by >= 3px)
    cand_x = []
    cand_sc = []
    idx = np.flatnonzero(mask)
    run_start = 0
    for i in range(1, len(idx) + 1):
        if i == len(idx) or idx[i] > idx[i - 1] + 2:
            seg = idx[run_start:i]
            if len(seg) <= 6:
                best = seg[int(np.argmax(score[seg]))]
                cand_x.append(int(xs[best]))
                cand_sc.append(float(score[best]))
            else:
                # Wide run (e.g. double barline or thick dark region): pick local maxima every >=3px
                for p in seg:
                    lo = max(0, p - 2)
                    hi = min(len(score), p + 3)
                    if score[p] >= float(score[lo:hi].max()) - 1e-6:
                        if not cand_x or int(xs[p]) - cand_x[-1] >= 3:
                            cand_x.append(int(xs[p]))
                            cand_sc.append(float(score[p]))
            run_start = i
    return np.array(cand_x, dtype=np.int32), np.array(cand_sc, dtype=np.float32)


def _gap_stroke_peaks(gray, upper, lower, dark_thresh=195):
    """Slope-following gap-stroke peak detector (catches barlines even if chords obscure BOTH staves)."""
    gh, gw = gray.shape
    x1 = max(2, int(round(max(upper["x1"], lower["x1"]))) + 2)
    x2 = min(gw - 3, int(round(min(upper["x2"], lower["x2"]))) - 2)
    if x2 <= x1 + 4:
        return np.empty(0, dtype=np.int32), np.empty(0, dtype=np.float32)

    slope = estimate_pair_slope(upper, lower)
    xs = np.arange(x1, x2 + 1, dtype=np.int32)
    tu = np.clip((xs - upper["x1"]) / max(1.0, upper["x2"] - upper["x1"]), 0.0, 1.0)
    tl = np.clip((xs - lower["x1"]) / max(1.0, lower["x2"] - lower["x1"]), 0.0, 1.0)
    u_tops = upper["ltop"] + tu * (upper["rtop"] - upper["ltop"])
    u_bots = upper["lbot"] + tu * (upper["rbot"] - upper["lbot"])
    l_tops = lower["ltop"] + tl * (lower["rtop"] - lower["ltop"])
    l_bots = lower["lbot"] + tl * (lower["rbot"] - lower["lbot"])
    y_mid = 0.5 * (u_tops + l_bots)

    fracs = np.linspace(0.08, 0.92, 16, dtype=np.float32)
    cov = np.zeros(len(xs), dtype=np.float32)
    mean_ink = np.zeros(len(xs), dtype=np.float32)
    for f in fracs:
        ys = np.clip(np.round(u_bots + f * np.maximum(1.0, l_tops - u_bots)).astype(np.int32), 0, gh - 1)
        x_f = np.round(xs - (ys - y_mid) * slope).astype(np.int32)
        xm1 = np.clip(x_f - 1, 0, gw - 1)
        x0 = np.clip(x_f, 0, gw - 1)
        xp1 = np.clip(x_f + 1, 0, gw - 1)
        g_min = np.minimum(gray[ys, x0], np.minimum(gray[ys, xm1], gray[ys, xp1]))
        cov += (g_min < dark_thresh).astype(np.float32)
        mean_ink += (255.0 - gray[ys, x0].astype(np.float32)) / 255.0
    cov /= len(fracs)
    mean_ink /= len(fracs)

    mask = cov >= 0.60
    if not np.any(mask):
        return np.empty(0, dtype=np.int32), np.empty(0, dtype=np.float32)

    score = cov * 0.75 + mean_ink * 0.25
    cand_x = []
    cand_sc = []
    idx = np.flatnonzero(mask)
    run_start = 0
    for i in range(1, len(idx) + 1):
        if i == len(idx) or idx[i] > idx[i - 1] + 2:
            seg = idx[run_start:i]
            best = seg[int(np.argmax(score[seg]))]
            cand_x.append(int(xs[best]))
            cand_sc.append(float(score[best]))
            run_start = i
    return np.array(cand_x, dtype=np.int32), np.array(cand_sc, dtype=np.float32)


def propose_divisi_barline_candidates(gray, upper, lower):
    """High-recall union candidate generator for 2-staff divisi: upper ∪ lower ∪ slope-following gap.

    All peaks are mapped to the joint vertical midpoint x_mid (deskewed by local slope) and merged
    within <= 2 px, keeping the strongest peak.
    """
    slope = estimate_pair_slope(upper, lower)
    u_x, u_sc = _single_staff_barline_peaks(gray, upper)
    l_x, l_sc = _single_staff_barline_peaks(gray, lower)
    g_x, g_sc = _gap_stroke_peaks(gray, upper, lower)

    # Shift upper and lower peaks to the shared y_mid reference so tilted barlines align at one x_mid!
    u_mid_y = 0.25 * (upper["ltop"] + upper["rtop"] + upper["lbot"] + upper["rbot"])
    l_mid_y = 0.25 * (lower["ltop"] + lower["rtop"] + lower["lbot"] + lower["rbot"])
    joint_mid_y = 0.5 * (0.5 * (upper["ltop"] + upper["rtop"]) + 0.5 * (lower["lbot"] + lower["rbot"]))

    # Since x(y) = x_mid - (y - joint_mid_y) * slope => x_mid = x(y) + (y - joint_mid_y) * slope
    u_x_adj = np.round(u_x + (u_mid_y - joint_mid_y) * slope).astype(np.int32)
    l_x_adj = np.round(l_x + (l_mid_y - joint_mid_y) * slope).astype(np.int32)

    all_x = np.concatenate([u_x_adj, l_x_adj, g_x])
    all_sc = np.concatenate([u_sc, l_sc, g_sc + 0.15])  # slight tie-break preference for gap-confirmed center
    if len(all_x) == 0:
        return np.empty(0, dtype=np.int32), {
            "u_count": 0, "l_count": 0, "g_count": 0, "aligned_ul": 0,
        }

    # Count aligned upper+lower peaks (useful interior pairing feature!)
    sp = 0.5 * (((upper["lbot"] - upper["ltop"]) + (lower["lbot"] - lower["ltop"])) / 8.0)
    tol = max(3.0, 0.45 * sp)
    aligned_ul = 0
    if len(u_x_adj) and len(l_x_adj):
        for ux in u_x_adj:
            if int(np.min(np.abs(l_x_adj - ux))) <= tol:
                aligned_ul += 1

    order = np.argsort(all_x)
    all_x = all_x[order]
    all_sc = all_sc[order]

    merged_x = [int(all_x[0])]
    merged_sc = [float(all_sc[0])]
    for x_val, sc_val in zip(all_x[1:], all_sc[1:]):
        xi = int(x_val)
        si = float(sc_val)
        if xi - merged_x[-1] <= 2:
            if si > merged_sc[-1]:
                merged_x[-1] = xi
                merged_sc[-1] = si
        else:
            merged_x.append(xi)
            merged_sc.append(si)

    # Filter strictly inside system span
    x_lo = int(round(max(upper["x1"], lower["x1"]))) + 2
    x_hi = int(round(min(upper["x2"], lower["x2"]))) - 2
    out = np.array([x for x in merged_x if x_lo <= x <= x_hi], dtype=np.int32)
    stats = {
        "u_count": int(len(u_x_adj)),
        "l_count": int(len(l_x_adj)),
        "g_count": int(len(g_x)),
        "aligned_ul": int(aligned_ul),
    }
    return out, stats


def compute_pair_interior_features(gray, upper, lower):
    """Compute compact, slope-following geometric & interior features for Stage-1 pairing."""
    sp_u = 0.5 * ((upper["lbot"] - upper["ltop"]) + (upper["rbot"] - upper["rtop"])) / 4.0
    sp_l = 0.5 * ((lower["lbot"] - lower["ltop"]) + (lower["rbot"] - lower["rtop"])) / 4.0
    sp = max(2.0, 0.5 * (sp_u + sp_l))
    u_bot = 0.5 * (upper["lbot"] + upper["rbot"])
    l_top = 0.5 * (lower["ltop"] + lower["rtop"])
    gap_sp = (l_top - u_bot) / sp

    w_u = max(1.0, upper["x2"] - upper["x1"])
    w_l = max(1.0, lower["x2"] - lower["x1"])
    overlap = max(0.0, min(upper["x2"], lower["x2"]) - max(upper["x1"], lower["x1"])) / min(w_u, w_l)
    dx1_sp = abs(upper["x1"] - lower["x1"]) / sp
    dx2_sp = abs(upper["x2"] - lower["x2"]) / sp
    sp_ratio = min(sp_u, sp_l) / max(sp_u, sp_l, 1e-3)

    # Slope-following interior gap strokes (excluding 2.5*sp margins near x1 and x2)
    g_x, _ = _gap_stroke_peaks(gray, upper, lower, dark_thresh=165)
    x_in_lo = max(upper["x1"], lower["x1"]) + 2.5 * sp
    x_in_hi = min(upper["x2"], lower["x2"]) - 2.5 * sp
    g_in = [x for x in g_x if x_in_lo <= x <= x_in_hi]
    # Cluster gap strokes >= 2.5*sp apart
    g_clusters = []
    for x in g_in:
        if not g_clusters or x - g_clusters[-1] >= 2.5 * sp:
            g_clusters.append(x)

    return np.array([
        min(gap_sp, 20.0) / 10.0,
        overlap,
        min(dx1_sp, 10.0) / 10.0,
        min(dx2_sp, 10.0) / 10.0,
        sp_ratio,
        min(len(g_clusters), 10) / 5.0,
    ], dtype=np.float32)


def build_divisi_barline_model(input_shape=(BARLINE_H, BARLINE_W, 1), channels=(14, 20, 28, 44, 64), use_bn=True):
    """Band-aware fast_compact stride-(2,1) CNN for 96x32 2-staff divisi barlines.

    After stride-(2,1) + 3x MaxPool(2,2), the feature map is 12x4xC:
      rows 0..3  -> upper staff band
      rows 4..7  -> inter-staff gap band
      rows 8..11 -> lower staff band
    Band-specific pooling + 1x1 spatial conv gives the head explicit upper/gap/lower evidence.
    """
    import tensorflow as tf

    c1, c2, c3, c4, c5 = channels
    inp = tf.keras.layers.Input(shape=input_shape, name="input")

    def conv_block(x, filters, strides, name):
        x = tf.keras.layers.Conv2D(
            filters, (3, 3), strides=strides, padding="same",
            use_bias=not use_bn, kernel_initializer="he_normal", name=f"{name}_conv",
        )(x)
        if use_bn:
            x = tf.keras.layers.BatchNormalization(name=f"{name}_bn")(x)
        return tf.keras.layers.ReLU(name=f"{name}_relu")(x)

    x = conv_block(inp, c1, (2, 1), "b1")                # 48x32
    x = tf.keras.layers.MaxPooling2D((2, 2), name="pool1")(x)  # 24x16
    x = conv_block(x, c2, (1, 1), "b2")
    x = conv_block(x, c3, (1, 1), "b3")
    x = tf.keras.layers.MaxPooling2D((2, 2), name="pool2")(x)  # 12x8
    x = conv_block(x, c4, (1, 1), "b4")
    x = tf.keras.layers.MaxPooling2D((1, 2), name="pool3")(x)  # 12x4 (keeps full 12-row 3-band height!)
    x = conv_block(x, c5, (1, 1), "b5")                  # 12x4xC5

    # Exact 3-band pooling via AveragePooling2D(4,4) and MaxPooling2D(4,4) -> 3x1xC5 (ONNX & JS friendly!)
    band_avg = tf.keras.layers.AveragePooling2D((4, 4), strides=(4, 4), name="band_avg")(x)  # 3x1xC5
    band_max = tf.keras.layers.MaxPooling2D((4, 4), strides=(4, 4), name="band_max")(x)      # 3x1xC5
    band_avg_flat = tf.keras.layers.Flatten(name="band_avg_flat")(band_avg)
    band_max_flat = tf.keras.layers.Flatten(name="band_max_flat")(band_max)

    sp = tf.keras.layers.Conv2D(
        8, (1, 1), padding="same", use_bias=not use_bn,
        kernel_initializer="he_normal", name="sp_conv",
    )(x)
    if use_bn:
        sp = tf.keras.layers.BatchNormalization(name="sp_bn")(sp)
    sp = tf.keras.layers.ReLU(name="sp_relu")(sp)
    sp = tf.keras.layers.AveragePooling2D((2, 1), strides=(2, 1), name="sp_pool")(sp)  # 6x4x8 = 192
    sp_flat = tf.keras.layers.Flatten(name="sp_flat")(sp)

    h = tf.keras.layers.Concatenate(name="head_concat")([band_avg_flat, band_max_flat, sp_flat])
    h = tf.keras.layers.Dense(64, activation="relu", kernel_initializer="he_normal", name="dense_1")(h)
    h = tf.keras.layers.Dropout(0.25, name="dropout")(h)
    out = tf.keras.layers.Dense(1, activation="sigmoid", name="prob")(h)
    return tf.keras.Model(inputs=inp, outputs=out, name="divisi_barline_cnn")


def build_divisi_pair_model(input_shape=(PAIR_H, PAIR_W, 1), channels=(12, 16, 24, 36, 48), use_bn=True):
    """Compact stride-(2,1) CNN for 96x64 dual-edge 2-staff pairing crops."""
    import tensorflow as tf

    c1, c2, c3, c4, c5 = channels
    inp = tf.keras.layers.Input(shape=input_shape, name="input")

    def conv_block(x, filters, strides, name):
        x = tf.keras.layers.Conv2D(
            filters, (3, 3), strides=strides, padding="same",
            use_bias=not use_bn, kernel_initializer="he_normal", name=f"{name}_conv",
        )(x)
        if use_bn:
            x = tf.keras.layers.BatchNormalization(name=f"{name}_bn")(x)
        return tf.keras.layers.ReLU(name=f"{name}_relu")(x)

    x = conv_block(inp, c1, (2, 2), "b1")                # 48x32
    x = tf.keras.layers.MaxPooling2D((2, 2), name="pool1")(x)  # 24x16
    x = conv_block(x, c2, (1, 1), "b2")
    x = tf.keras.layers.MaxPooling2D((2, 2), name="pool2")(x)  # 12x8
    x = conv_block(x, c3, (1, 1), "b3")
    x = tf.keras.layers.MaxPooling2D((2, 2), name="pool3")(x)  # 6x4
    x = conv_block(x, c4, (1, 1), "b4")
    x = conv_block(x, c5, (1, 1), "b5")                  # 6x4xC5

    # Pool separately over (upper, gap, lower) x (left-edge, right-edge) -> 3x2xC5
    band_avg = tf.keras.layers.AveragePooling2D((2, 2), strides=(2, 2), name="band_avg")(x)
    band_max = tf.keras.layers.MaxPooling2D((2, 2), strides=(2, 2), name="band_max")(x)
    sp = tf.keras.layers.Conv2D(
        8, (1, 1), padding="same", use_bias=not use_bn,
        kernel_initializer="he_normal", name="sp_conv",
    )(x)
    if use_bn:
        sp = tf.keras.layers.BatchNormalization(name="sp_bn")(sp)
    sp = tf.keras.layers.ReLU(name="sp_relu")(sp)

    h = tf.keras.layers.Concatenate(name="head_concat")([
        tf.keras.layers.Flatten(name="band_avg_flat")(band_avg),
        tf.keras.layers.Flatten(name="band_max_flat")(band_max),
        tf.keras.layers.Flatten(name="sp_flat")(sp),
    ])
    h = tf.keras.layers.Dense(64, activation="relu", kernel_initializer="he_normal", name="dense_1")(h)
    h = tf.keras.layers.Dropout(0.30, name="dropout")(h)
    out = tf.keras.layers.Dense(1, activation="sigmoid", name="prob")(h)
    return tf.keras.Model(inputs=inp, outputs=out, name="divisi_pair_cnn")


def build_divisi_mmr_model(input_shape=(MMR_H, MMR_W, 1), channels=(16, 24, 36, 48, 64), use_bn=True):
    """Compact strided CNN for 96x96 2-staff multimeasure-rest presence detection."""
    import tensorflow as tf

    c1, c2, c3, c4, c5 = channels
    inp = tf.keras.layers.Input(shape=input_shape, name="input")

    def conv_block(x, filters, strides, name):
        x = tf.keras.layers.Conv2D(
            filters, (3, 3), strides=strides, padding="same",
            use_bias=not use_bn, kernel_initializer="he_normal", name=f"{name}_conv",
        )(x)
        if use_bn:
            x = tf.keras.layers.BatchNormalization(name=f"{name}_bn")(x)
        return tf.keras.layers.ReLU(name=f"{name}_relu")(x)

    x = conv_block(inp, c1, (2, 2), "b1")  # 48x48
    x = conv_block(x, c2, (2, 2), "b2")    # 24x24
    x = conv_block(x, c3, (2, 2), "b3")    # 12x12
    x = conv_block(x, c4, (2, 2), "b4")    # 6x6
    x = conv_block(x, c5, (1, 1), "b5")    # 6x6xC5

    # Vertical 3-band pooling (rows 0..1 upper, 2..3 gap, 4..5 lower) keeps upper vs gap vs lower distinct!
    band_avg = tf.keras.layers.AveragePooling2D((2, 6), strides=(2, 6), name="band_avg")(x)  # 3x1xC5
    band_max = tf.keras.layers.MaxPooling2D((2, 6), strides=(2, 6), name="band_max")(x)      # 3x1xC5
    sp = tf.keras.layers.Conv2D(
        8, (1, 1), padding="same", use_bias=not use_bn,
        kernel_initializer="he_normal", name="sp_conv",
    )(x)
    if use_bn:
        sp = tf.keras.layers.BatchNormalization(name="sp_bn")(sp)
    sp = tf.keras.layers.ReLU(name="sp_relu")(sp)
    sp = tf.keras.layers.AveragePooling2D((2, 2), strides=(2, 2), name="sp_pool")(sp)  # 3x3x8 = 72

    h = tf.keras.layers.Concatenate(name="head_concat")([
        tf.keras.layers.Flatten(name="band_avg_flat")(band_avg),
        tf.keras.layers.Flatten(name="band_max_flat")(band_max),
        tf.keras.layers.Flatten(name="sp_flat")(sp),
    ])
    h = tf.keras.layers.Dense(64, activation="relu", kernel_initializer="he_normal", name="dense_1")(h)
    h = tf.keras.layers.Dropout(0.30, name="dropout")(h)
    out = tf.keras.layers.Dense(1, activation="sigmoid", name="prob")(h)
    return tf.keras.Model(inputs=inp, outputs=out, name="divisi_mmr_cnn")


def fold_bn_into_conv(trained_model, build_fn, **build_kwargs):
    """Fold all b1..b5 and sp BatchNorm layers into preceding Conv2D weights for fast inference."""
    inf_model = build_fn(input_shape=trained_model.input_shape[1:], use_bn=False, **build_kwargs)
    for prefix in ("b1", "b2", "b3", "b4", "b5", "sp"):
        conv_src = trained_model.get_layer(f"{prefix}_conv")
        bn_src = trained_model.get_layer(f"{prefix}_bn")
        conv_dst = inf_model.get_layer(f"{prefix}_conv")
        w = conv_src.get_weights()[0]
        gamma, beta, mean, var = bn_src.get_weights()
        scale = gamma / np.sqrt(var + bn_src.epsilon)
        conv_dst.set_weights([
            (w * scale.reshape((1, 1, 1, -1))).astype(np.float32),
            (beta - mean * scale).astype(np.float32),
        ])
    for dn in ("dense_1", "prob"):
        inf_model.get_layer(dn).set_weights(trained_model.get_layer(dn).get_weights())
    return inf_model
