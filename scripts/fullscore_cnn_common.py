#!/usr/bin/env python3
"""Shared geometry, 5-line comb staff finder, Stage-1 system-break cropper,
Stage-2 skew/wobble-tracking Viterbi DP candidate generator + 3-channel seam patcher,
and compact BN-foldable CNN builders for Full Scores & Chamber Scores.

Mirrors synpdf_182/editmode/fullscore-cnn-detect.js 1:1 for sub-pixel parity.
"""

import numpy as np

# Stage 1: Adjacent-staff system-break CNN (same proven 3-band dual-edge geometry as divisi-pair-cnn)
BREAK_BANDS = (36, 24, 36)
BREAK_H = sum(BREAK_BANDS)  # 96
BREAK_LEFT_W = 40
BREAK_RIGHT_W = 24
BREAK_W = BREAK_LEFT_W + BREAK_RIGHT_W  # 64

# Stage 2: Seam-aligned full-score barline CNN (mean ink, max ink, staff occupancy mask)
FS_BAR_H = 128
FS_BAR_W = 32
FS_BAR_C = 3


def interp_staff_at_x(staff, x):
    """Linearly interpolate (top, bot, sp) for a fitted staff at horizontal coordinate x."""
    x1 = float(staff["x1"])
    x2 = float(staff["x2"])
    dx = x2 - x1
    t = (float(x) - x1) / dx if abs(dx) > 1e-6 else 0.0
    if t < 0.0:
        t = 0.0
    elif t > 1.0:
        t = 1.0
    top = float(staff["ltop"]) + t * (float(staff["rtop"]) - float(staff["ltop"]))
    bot = float(staff["lbot"]) + t * (float(staff["rbot"]) - float(staff["lbot"]))
    sp = max(2.0, (bot - top) / 4.0)
    return top, bot, sp


def estimate_staves_slope(staves):
    """Robust median page slope dy/dx across one or more staves, clamped to [-0.08, 0.08]."""
    slopes = []
    for st in staves:
        dx = float(st["x2"]) - float(st["x1"])
        if dx >= 40.0:
            dy = 0.5 * ((float(st["rtop"]) - float(st["ltop"])) + (float(st["rbot"]) - float(st["lbot"])))
            slopes.append(dy / dx)
    if not slopes:
        return 0.0
    slope = float(np.median(slopes))
    return max(-0.08, min(0.08, slope))


def bilinear_sample_ink(gray, sx, sy):
    """Vectorized bilinear sample of normalized ink (255 - gray) / 255.0 with white (0.0) out-of-bounds."""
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


def _max_filter_1d(arr, size):
    """Exact 1D sliding max filter (centered window of length `size`), matching JS implementation."""
    n = len(arr)
    if n == 0 or size <= 1:
        return arr.copy()
    half_l = (size - 1) // 2
    half_r = size // 2
    out = np.empty(n, dtype=np.float32)
    # Use deque-like or vectorized padding for speed in Python (identical result to JS sliding max)
    from scipy.ndimage import maximum_filter1d
    # scipy maximum_filter1d with origin=0 uses [i - size//2 .. i + (size-1)//2]; match JS exactly with origin = 0 if odd else -1
    origin = 0 if (size % 2 == 1) else -1
    out[:] = maximum_filter1d(arr, size=size, mode="nearest", origin=origin)
    return out


def verify_staff_lines(gray, st):
    """Verify a candidate 5-line staff actually has continuous parallel horizontal staff lines
    with bright inter-line spaces, rejecting titles, footers, prose paragraphs, and decorative boxes.
    """
    H, W = gray.shape
    x1 = max(0, int(round(float(st["x1"]))))
    x2 = min(W - 1, int(round(float(st["x2"]))))
    sp = max(2.0, float(st["sp"]))
    step = 2 if W >= 1200 else 1
    xs = np.arange(x1, x2 + 1, step, dtype=np.int32)
    n = len(xs)
    if n < 10:
        return False
    dx = max(1.0, float(st["x2"]) - float(st["x1"]))
    t = (xs - float(st["x1"])) / dx
    y_top = float(st["ltop"]) + t * (float(st["rtop"]) - float(st["ltop"]))
    tol = max(1, min(3, int(round(0.28 * sp))))

    line_runs = []
    line_inks = []
    all_dark = np.zeros(n, dtype=np.int32)
    for k in range(5):
        yk = np.rint(y_top + k * sp).astype(np.int32)
        min_g = np.full(n, 255, dtype=np.uint8)
        for dy in range(-tol, tol + 1):
            yy = np.clip(yk + dy, 0, H - 1)
            min_g = np.minimum(min_g, gray[yy, xs])
        dark = (min_g <= 220)
        all_dark += dark.astype(np.int32)
        line_inks.append(float(((255.0 - min_g) / 255.0).mean()))
        best_r = 0
        cur_r = 0
        gap = 0
        for d in dark:
            if d:
                cur_r += 1
                gap = 0
                if cur_r > best_r:
                    best_r = cur_r
            else:
                gap += 1
                if gap <= 1 and cur_r > 0:
                    cur_r += 1
                else:
                    cur_r = 0
        line_runs.append((best_r * step) / sp)

    space_inks = []
    for k in range(4):
        ys = np.clip(np.rint(y_top + (k + 0.5) * sp).astype(np.int32), 0, H - 1)
        space_inks.append(float(((255.0 - gray[ys, xs]) / 255.0).mean()))

    sorted_runs = sorted(line_runs)
    second_min_run = sorted_runs[1]
    med_run = sorted_runs[2]
    frac4 = float((all_dark >= 4).mean())
    contrast = float(np.mean(line_inks) - np.mean(space_inks))

    span_sp = max(1.0, (x2 - x1) / sp)
    min_med_run = min(10.0, max(5.5, span_sp * 0.55))
    min_smin_run = min(6.5, max(4.5, span_sp * 0.42))
    return (
        med_run >= min_med_run
        and second_min_run >= min_smin_run
        and frac4 >= 0.35
        and contrast >= 0.12
    )


def _fit_staff_horizontal_bounds(gray, y_mid_top, sp, slope):
    """Find accurate [x1, x2] and endpoint (ltop, rtop, lbot, rbot) for a 5-line staff."""
    H, W = gray.shape
    cx = W * 0.5
    # Sample ink along the 5 staff lines across x = 0..W-1
    # Use generous vertical tolerance (up to 0.35*sp, < 0.5*sp) so bowed/wobbly scans never clip x1/x2!
    xs = np.arange(W, dtype=np.float32)
    y_base = y_mid_top + (xs - cx) * slope  # (W,)
    line_hits = np.zeros(W, dtype=np.int32)
    tol = max(2, min(5, int(round(0.35 * sp))))
    for k in range(5):
        yk = np.rint(y_base + k * sp).astype(np.int32)
        best_ink = np.zeros(W, dtype=np.float32)
        for dy in range(-tol, tol + 1):
            yy = np.clip(yk + dy, 0, H - 1)
            val = (255.0 - gray[yy, xs.astype(np.int32)].astype(np.float32)) / 255.0
            best_ink = np.maximum(best_ink, val)
        line_hits += (best_ink >= 0.14).astype(np.int32)

    # A column belongs to the staff if >= 3 of 5 lines are dark
    active = (line_hits >= 3)
    # Bridge horizontal scan dropouts up to max(10, round(2.0 * sp))
    max_gap = max(10, int(round(2.0 * sp)))
    # Find runs of active columns
    idx = np.flatnonzero(active)
    if len(idx) < max(20, int(W * 0.08)):
        return None

    # Group runs separated by <= max_gap
    breaks = np.flatnonzero(np.diff(idx) > max_gap)
    starts = np.concatenate([[0], breaks + 1])
    ends = np.concatenate([breaks, [len(idx) - 1]])
    # Merge adjacent substantial runs across faded patches up to 6.5*sp so bowed/faded scans never chop a staff
    spans = [(int(idx[s]), int(idx[e]), int(e - s + 1)) for s, e in zip(starts, ends)]
    merged = [spans[0]]
    big_gap = max(24, int(round(6.5 * sp)))
    for s, e, cnt in spans[1:]:
        ps, pe, pcnt = merged[-1]
        if s - pe <= big_gap and pcnt >= max(10, int(1.5 * sp)) and cnt >= max(10, int(1.5 * sp)):
            merged[-1] = (ps, e, pcnt + cnt)
        else:
            merged.append((s, e, cnt))
    best = max(merged, key=lambda t: t[1] - t[0])
    x1, x2, active_cnt = best
    if (x2 - x1) < max(40, int(W * 0.12)):
        return None
    if active_cnt / max(1.0, (x2 - x1)) < 0.35:
        return None

    # Refine slope & top-line y using left/right thirds of [x1, x2]
    ltop = y_mid_top + (x1 - cx) * slope
    rtop = y_mid_top + (x2 - cx) * slope
    lbot = ltop + 4.0 * sp
    rbot = rtop + 4.0 * sp
    st = {
        "x1": float(x1),
        "x2": float(x2),
        "ltop": float(ltop),
        "rtop": float(rtop),
        "lbot": float(lbot),
        "rbot": float(rbot),
        "sp": float(sp),
    }
    if not verify_staff_lines(gray, st):
        return None
    return st


def _detect_staves_at_sp(band_prof, band_xc, W, H, sp, thresh=0.085):
    """Detect all 5-line staves matching spatium `sp` across the 6 horizontal bands."""
    h_valid = H - int(np.ceil(4.0 * sp)) - 2
    if h_valid <= 20:
        return []
    n_bands = band_prof.shape[0]
    idx0 = np.arange(h_valid, dtype=np.int32)
    max_win = 3 if sp >= 9.0 else 2
    band_resp = np.zeros((n_bands, h_valid), dtype=np.float32)

    for b in range(n_bands):
        src_on = _max_filter_1d(band_prof[b], max_win)
        l_arr = [src_on[np.rint(idx0 + k * sp).astype(np.int32)] for k in range(5)]
        s_arr = [band_prof[b, np.rint(idx0 + (k + 0.5) * sp).astype(np.int32)] for k in range(4)]
        on_mean = sum(l_arr) / 5.0
        off_mean = sum(s_arr) / 4.0
        l_stack = np.sort(np.stack(l_arr, axis=0), axis=0)
        second_min = l_stack[1]
        contrast = on_mean - off_mean
        band_resp[b] = np.where((second_min > off_mean + 0.025) & (contrast > 0.06), contrast, 0.0)

    win = max(5, int(round(3.6 * sp)))
    band_peaks = []
    for b in range(n_bands):
        lm = _max_filter_1d(band_resp[b], win)
        ys = np.flatnonzero((band_resp[b] == lm) & (band_resp[b] > thresh))
        band_peaks.append([(int(y), float(band_resp[b, y])) for y in ys])

    # Track peaks across bands left-to-right allowing page skew
    tracks = []
    for b in range(n_bands):
        used = set()
        for y, sc in band_peaks[b]:
            best_ti = -1
            best_dy = 1e9
            for ti, tr in enumerate(tracks):
                if ti in used:
                    continue
                last_b, last_y, _ = tr["pts"][-1]
                db = b - last_b
                if db <= 0 or db > 3:
                    continue
                if len(tr["pts"]) >= 2:
                    b0, y0, _ = tr["pts"][0]
                    pred_y = last_y + (last_y - y0) / (last_b - b0) * db
                else:
                    pred_y = last_y
                dy = abs(y - pred_y)
                if dy <= max(5.0, 0.9 * sp) * db and dy < best_dy:
                    best_dy = dy
                    best_ti = ti
            if best_ti >= 0:
                tracks[best_ti]["pts"].append((b, y, sc))
                used.add(best_ti)
            else:
                tracks.append({"pts": [(b, y, sc)]})

    out = []
    for tr in tracks:
        pts = tr["pts"]
        mean_sc = float(np.mean([p[2] for p in pts]))
        if len(pts) >= 2 or (len(pts) == 1 and mean_sc >= 0.18):
            if len(pts) >= 2:
                xs = np.array([band_xc[b] for b, _, _ in pts], dtype=np.float64)
                ys = np.array([y for _, y, _ in pts], dtype=np.float64)
                slope, intercept = np.polyfit(xs, ys, 1)
                slope = float(max(-0.08, min(0.08, slope)))
                ymid = float(intercept + slope * (W * 0.5))
            else:
                slope = 0.0
                ymid = float(pts[0][1])
            out.append({
                "y_mid_top": ymid,
                "sp": float(sp),
                "slope": slope,
                "support": len(pts),
                "score": mean_sc * len(pts),
            })
    return out


def discover_fullscore_staves(gray, min_sp=None, max_sp=None):
    """Discover all 5-line staves on a full/chamber score page using a multi-band 5-line comb filter.

    Handles dense 20-32 staff orchestral pages, crisp 1px vector PDFs, skewed scans,
    and mixed-size chamber scores (e.g. small string staves + larger piano grand staff).
    """
    H, W = gray.shape
    scale_w = W / 2000.0
    if min_sp is None:
        min_sp = max(3.0, round(4.5 * scale_w * 4) / 4.0)
    if max_sp is None:
        max_sp = max(18.0, round(32.0 * scale_w * 4) / 4.0)

    ink = (255.0 - gray.astype(np.float32)) / 255.0
    n_bands = 6
    x0_all, x1_all = int(W * 0.08), int(W * 0.92)
    bw = (x1_all - x0_all) / float(n_bands)
    band_prof = np.zeros((n_bands, H), dtype=np.float32)
    band_xc = np.zeros(n_bands, dtype=np.float32)
    for b in range(n_bands):
        xa = int(x0_all + b * bw)
        xb = max(xa + 1, int(x0_all + (b + 1) * bw))
        band_prof[b] = ink[:, xa:xb].mean(axis=1)
        band_xc[b] = 0.5 * (xa + xb)

    # 1) Estimate dominant page spatium sp across inner 4 bands
    mid_raw = band_prof[1:5]
    mid_max2 = np.stack([_max_filter_1d(mid_raw[i], 2) for i in range(4)], axis=0)
    sp_step = 0.25 if W >= 1500 else 0.20
    sp_grid = np.arange(min_sp, max_sp + 1e-6, sp_step)

    best_sp = 10.0 * scale_w
    best_sc = 0.0
    sp_curve = []
    for sp in sp_grid:
        h_valid = H - int(np.ceil(4.0 * sp)) - 2
        if h_valid <= 20:
            break
        idx0 = np.arange(h_valid, dtype=np.int32)
        src_on = mid_max2 if sp >= 7.5 * scale_w else mid_raw
        l_arr = [src_on[:, np.rint(idx0 + k * sp).astype(np.int32)] for k in range(5)]
        s_arr = [mid_raw[:, np.rint(idx0 + (k + 0.5) * sp).astype(np.int32)] for k in range(4)]
        on_mean = sum(l_arr) / 5.0
        on_min = np.minimum.reduce(l_arr)
        off_mean = sum(s_arr) / 4.0
        contrast = on_mean - off_mean
        valid = (on_min > off_mean + 0.035) & (contrast > 0.075)
        resp = np.where(valid, contrast * np.sqrt(np.clip(on_min, 0.0, 1.0)), 0.0)
        max_b = resp.max(axis=0)
        lm = _max_filter_1d(max_b, max(5, int(round(3.5 * sp))))
        peaks = max_b[(max_b == lm) & (max_b > 0.04)]
        sc = float(peaks.sum()) * (float(peaks.mean()) if len(peaks) else 0.0)
        sp_curve.append((float(sp), sc, int(len(peaks))))
        if sc > best_sc:
            best_sc = sc
            best_sp = float(sp)

    if best_sc <= 0.015:
        return []

    # 2) Detect primary staves at best_sp
    raw_cands = _detect_staves_at_sp(band_prof, band_xc, W, H, best_sp, thresh=0.085)

    # 3) Check for secondary staff size (e.g. larger piano grand staff in Piano Trio/Quartet/Quintet,
    #    or smaller solo/ossia staves): look for a distinct secondary peak in sp_curve outside [0.78..1.25]*best_sp
    sec_cands = [
        (sp, sc) for sp, sc, cnt in sp_curve
        if cnt >= 2 and (sp < best_sp * 0.78 or sp > best_sp * 1.25) and sc >= best_sc * 0.14
    ]
    if sec_cands:
        sec_sp = max(sec_cands, key=lambda t: t[1])[0]
        extra = _detect_staves_at_sp(band_prof, band_xc, W, H, sec_sp, thresh=0.10)
        raw_cands.extend(extra)

    # 4) Fit horizontal bounds [x1, x2] and discard spurious non-staff peaks
    fitted = []
    for rc in raw_cands:
        st = _fit_staff_horizontal_bounds(gray, rc["y_mid_top"], rc["sp"], rc["slope"])
        if st is None:
            continue
        st["_score"] = rc["score"]
        st["_support"] = rc["support"]
        fitted.append(st)

    if not fitted:
        return []

    # 5) Sort top-to-bottom and deduplicate overlapping staves (keep higher comb score)
    fitted.sort(key=lambda s: 0.5 * (s["ltop"] + s["rtop"]))
    dedup = []
    for st in fitted:
        st_top = 0.5 * (st["ltop"] + st["rtop"])
        st_bot = 0.5 * (st["lbot"] + st["rbot"])
        if dedup:
            prev = dedup[-1]
            p_top = 0.5 * (prev["ltop"] + prev["rtop"])
            p_bot = 0.5 * (prev["lbot"] + prev["rbot"])
            overlap = min(st_bot, p_bot) - max(st_top, p_top)
            min_sp_pair = min(st["sp"], prev["sp"])
            if overlap > -0.25 * min_sp_pair or (st_top - p_top) < 3.6 * min_sp_pair:
                if st["_score"] > prev["_score"]:
                    dedup[-1] = st
                continue
        dedup.append(st)

    # Strip internal metadata
    for st in dedup:
        st.pop("_score", None)
        st.pop("_support", None)
    return dedup


# ---------------------------------------------------------------------------
# Stage 1: System-Break Cropper (96 x 64 x 1, dual-edge 3-band slope-deskewed)
# ---------------------------------------------------------------------------

def extract_3band_edge_view(gray, x_center, upper, lower, out_w, x_left_sp, x_right_sp):
    """Slope-deskewed 3-band vertically-registered patch (96 x out_w) in float32 ink [0, 1]."""
    u_top, u_bot, u_sp = interp_staff_at_x(upper, x_center)
    l_top, l_bot, l_sp = interp_staff_at_x(lower, x_center)
    if l_top <= u_bot - 0.5 * u_sp:
        return None
    mean_sp = 0.5 * (u_sp + l_sp)
    slope = estimate_staves_slope([upper, lower])
    y_mid = 0.5 * (u_top + l_bot)

    h_u, h_g, h_l = BREAK_BANDS
    u_y0 = u_top - 0.8 * u_sp
    u_y1 = u_bot + 0.8 * u_sp
    g_y0 = u_bot
    g_y1 = max(g_y0 + 1.0, l_top)
    l_y0 = l_top - 0.8 * l_sp
    l_y1 = l_bot + 0.8 * l_sp

    ry_u = u_y0 + (np.arange(h_u, dtype=np.float32) + 0.5) * ((u_y1 - u_y0) / h_u)
    ry_g = g_y0 + (np.arange(h_g, dtype=np.float32) + 0.5) * ((g_y1 - g_y0) / h_g)
    ry_l = l_y0 + (np.arange(h_l, dtype=np.float32) + 0.5) * ((l_y1 - l_y0) / h_l)
    sy = np.concatenate([ry_u, ry_g, ry_l], axis=0)[:, None]  # (96, 1)

    dx = (-x_left_sp + (np.arange(out_w, dtype=np.float32) + 0.5) * ((x_left_sp + x_right_sp) / out_w)) * mean_sp
    sx = float(x_center) - (sy - y_mid) * slope + dx[None, :]
    sy_grid = np.broadcast_to(sy, sx.shape)
    return bilinear_sample_ink(gray, sx, sy_grid)


def extract_break_crop(gray, upper, lower):
    """Extract 96 x 64 dual-edge crop for Stage-1 system-break classification."""
    x_left = min(float(upper["x1"]), float(lower["x1"]))
    x_right = max(float(upper["x2"]), float(lower["x2"]))
    left_view = extract_3band_edge_view(gray, x_left, upper, lower, BREAK_LEFT_W, 3.2, 1.8)
    right_view = extract_3band_edge_view(gray, x_right, upper, lower, BREAK_RIGHT_W, 1.5, 1.0)
    if left_view is None or right_view is None:
        return None
    return np.concatenate([left_view, right_view], axis=1)


def measure_gap_spine(gray, upper, lower, slope):
    """Measure continuous vertical spine crossing the gap between adjacent staves (upper, lower)
    across a wide left margin (covering indented staves/labels), right edge, and interior.
    Returns (left_spine, right_spine, mid_spine) in [0, 1].
    """
    H, W = gray.shape
    sp = max(2.0, 0.5 * (float(upper["sp"]) + float(lower["sp"])))
    y_a = 0.5 * (float(upper["lbot"]) + float(upper["rbot"]))
    y_b = 0.5 * (float(lower["ltop"]) + float(lower["rtop"]))
    gap_h = y_b - y_a
    if gap_h < 0.8 * sp:
        return 1.0, 1.0, 0.0

    n_rows = 17
    ys = np.linspace(y_a + 0.12 * gap_h, y_b - 0.12 * gap_h, n_rows, dtype=np.float32)
    y_mid = 0.5 * (y_a + y_b)

    def max_band_spine(xa, xb):
        xa_i = max(2, int(round(xa)))
        xb_i = min(W - 3, int(round(xb)))
        if xb_i <= xa_i:
            return 0.0
        cols = np.arange(xa_i, xb_i, dtype=np.float32)
        hits = np.zeros(xb_i - xa_i, dtype=np.float32)
        for yy_f in ys:
            yy = int(round(float(yy_f)))
            if yy < 0 or yy >= H:
                continue
            x_sh = -(float(yy_f) - y_mid) * slope
            xi = np.clip(np.rint(cols + x_sh).astype(np.int32), 2, W - 3)
            row = gray[yy]
            mg = np.minimum.reduce([row[xi - 2], row[xi - 1], row[xi], row[xi + 1], row[xi + 2]])
            hits += (mg <= 215).astype(np.float32)
        return float(hits.max()) / float(n_rows)

    u_x1, l_x1 = float(upper["x1"]), float(lower["x1"])
    u_x2, l_x2 = float(upper["x2"]), float(lower["x2"])
    left_spine = max_band_spine(min(u_x1, l_x1) - 2.5 * sp, max(u_x1, l_x1) + 6.0 * sp)
    right_spine = max_band_spine(min(u_x2, l_x2) - 3.5 * sp, max(u_x2, l_x2) + 2.5 * sp)
    ix0 = max(u_x1, l_x1) + 4.0 * sp
    ix1 = min(u_x2, l_x2) - 3.0 * sp
    mid_spine = max_band_spine(ix0, ix1) if ix1 > ix0 + 20.0 else 0.0
    return left_spine, right_spine, mid_spine


def apply_gap_spine_gate(prob, left_spine, right_spine, mid_spine):
    """Gate Stage-1 CNN probability using direct continuous gap-spine evidence."""
    best_edge = max(left_spine, right_spine)
    if best_edge < 0.65 and mid_spine < 0.75:
        return min(prob, 0.10)
    if left_spine >= 0.94 and right_spine >= 0.85 and prob >= 0.15:
        return max(prob, 0.85)
    return prob


# ---------------------------------------------------------------------------
# Stage 2A: Skew- & Wobble-Tracking Viterbi DP Candidate Generator
# ---------------------------------------------------------------------------

def col_vertical_spine(gray, staves, xc, slope, y_mid):
    """Measure per-staff and inter-staff-gap vertical stroke coverage at deskewed x=xc."""
    H, W = gray.shape
    K = len(staves)
    if K == 0:
        return 0.0, 0.0
    staff_hits = 0
    for st in staves:
        yt = 0.5 * (float(st["ltop"]) + float(st["rtop"]))
        yb = 0.5 * (float(st["lbot"]) + float(st["rbot"]))
        ym = 0.5 * (yt + yb)
        hk = max(4.0, yb - yt)
        xi = int(round(float(xc) - (ym - y_mid) * slope))
        if xi < 2 or xi > W - 3:
            continue
        hits = 0
        for s_i in range(9):
            yy = int(round(yt + (0.05 + (0.90 * s_i) / 8.0) * hk))
            if 0 <= yy < H:
                row = gray[yy]
                mg = min(int(row[xi - 1]), int(row[xi]), int(row[xi + 1]))
                if mg <= 215:
                    hits += 1
        if hits >= 7:
            staff_hits += 1
    if K == 1:
        return float(staff_hits), 1.0
    gap_hits = 0
    valid_gaps = 0
    for g in range(K - 1):
        ya = 0.5 * (float(staves[g]["lbot"]) + float(staves[g]["rbot"]))
        yb = 0.5 * (float(staves[g + 1]["ltop"]) + float(staves[g + 1]["rtop"]))
        gh = yb - ya
        if gh < 3.0:
            continue
        valid_gaps += 1
        ym = 0.5 * (ya + yb)
        xi = int(round(float(xc) - (ym - y_mid) * slope))
        if xi < 2 or xi > W - 3:
            continue
        hits = 0
        for g_i in range(7):
            yy = int(round(ya + (0.15 + (0.70 * g_i) / 6.0) * gh))
            if 0 <= yy < H:
                row = gray[yy]
                mg = min(int(row[xi - 2]), int(row[xi - 1]), int(row[xi]), int(row[xi + 1]), int(row[xi + 2]))
                if mg <= 215:
                    hits += 1
        if hits >= 5:
            gap_hits += 1
    return staff_hits / float(K), (gap_hits / float(valid_gaps) if valid_gaps > 0 else 1.0)


def staff_line_presence(gray, staves, xa, xb):
    """Fraction of staves whose 5 horizontal staff lines are strongly present across [xa, xb]."""
    H, W = gray.shape
    xa_i = max(0, int(round(xa)))
    xb_i = min(W, int(round(xb)))
    if xb_i <= xa_i + 1 or not staves:
        return 0.0
    hits = 0
    for st in staves:
        sp = max(2.0, float(st["sp"]))
        tol = max(1, min(3, int(round(0.25 * sp))))
        dx = max(1.0, float(st["x2"]) - float(st["x1"]))
        t = max(0.0, min(1.0, (0.5 * (xa_i + xb_i) - float(st["x1"])) / dx))
        line_hits = 0
        for li in range(5):
            yy = int(round((float(st["ltop"]) + li * sp) + t * ((float(st["rtop"]) + li * sp) - (float(st["ltop"]) + li * sp))))
            y0 = max(0, yy - tol)
            y1 = min(H, yy + tol + 1)
            if y1 <= y0:
                continue
            col_min = gray[y0:y1, xa_i:xb_i].min(axis=0)
            if float((col_min <= 225).mean()) >= 0.65:
                line_hits += 1
        if line_hits >= 4:
            hits += 1
    return hits / float(len(staves))


def refine_left_boundary(gray, staves, bounds):
    """Snap system left boundary x1 past left-margin instrument labels and brackets
    onto the true printed left system barline.
    """
    H, W = gray.shape
    K = len(staves)
    sp = bounds["sp"]
    slope = bounds["slope"]
    y_mid = bounds["y_mid"]
    x1 = bounds["x1"]
    x2 = bounds["x2"]
    xa = max(2, int(round(x1 - 2.0 * sp)))
    xb = min(int(round(x2 - 4.0 * sp)), int(round(x1 + min(0.28 * W, 32.0 * sp))))
    if xb <= xa + 4:
        return x1
    best_x = None
    step = 2 if sp >= 6.0 else 1
    for xc in range(xa, xb + 1, step):
        sc, gc = col_vertical_spine(gray, staves, xc, slope, y_mid)
        if sc >= 0.70 and (K == 1 or gc >= 0.55):
            peak_x = xc
            peak_v = sc + 0.5 * gc
            for dx in range(-2, 3):
                nx = xc + dx
                if xa <= nx <= xb:
                    sc2, gc2 = col_vertical_spine(gray, staves, nx, slope, y_mid)
                    if sc2 + 0.5 * gc2 > peak_v:
                        peak_v = sc2 + 0.5 * gc2
                        peak_x = nx
            left_p = staff_line_presence(gray, staves, peak_x - 4.5 * sp, peak_x - 0.8 * sp)
            right_p = staff_line_presence(gray, staves, peak_x + 0.6 * sp, peak_x + 5.0 * sp)
            if left_p > 0.55:
                break
            if left_p <= 0.40 and right_p >= 0.55:
                best_x = float(peak_x)
    return best_x if best_x is not None else x1


def find_open_staff_end_boundary(gray, staves, bounds, accepted_xs):
    """Detect an open-staff courtesy key/time signature ending on a full/chamber score system
    and return the closing barline x to trim x2 to, or None if the system ends normally.
    """
    H, W = gray.shape
    K = len(staves)
    sp = bounds["sp"]
    slope = bounds["slope"]
    y_mid = bounds["y_mid"]
    x1 = bounds["x1"]
    x2 = bounds["x2"]
    if x2 - x1 < 8.0 * sp:
        return None

    r_best_sc, r_best_gc = 0.0, 0.0
    rx0 = max(int(round(x1 + 4.0 * sp)), int(round(x2 - 1.4 * sp)))
    rx1 = min(W - 3, int(round(x2 + 0.8 * sp)))
    for xc in range(rx0, rx1 + 1):
        sc, gc = col_vertical_spine(gray, staves, xc, slope, y_mid)
        if sc + 0.3 * gc > r_best_sc + 0.3 * r_best_gc:
            r_best_sc, r_best_gc = sc, gc

    # Open right edge: either no vertical closing stroke in staves, or multi-staff edge with zero gap spine
    open_no_stroke = r_best_sc < 0.50
    open_no_gap_spine = (K >= 2 and r_best_gc < 0.15)
    if not (open_no_stroke or open_no_gap_spine):
        return None
    # Confirm staff lines actually terminate at x2 (not a truncated mid-page scan)
    if staff_line_presence(gray, staves, x2 + 0.6 * sp, x2 + 2.6 * sp) >= 0.35:
        return None

    min_tail = 1.0 * sp
    max_tail = min(9.5 * sp, 0.14 * (x2 - x1))
    rad = max(2, int(round(0.4 * sp)))

    def eval_closing_x(bx, strict_unseen=False):
        b_sc, b_gc = 0.0, 0.0
        for dx in range(-rad, rad + 1):
            sc, gc = col_vertical_spine(gray, staves, bx + dx, slope, y_mid)
            if sc + 0.3 * gc > b_sc + 0.3 * b_gc:
                b_sc, b_gc = sc, gc
        if strict_unseen:
            if b_sc < 0.78 or (K >= 2 and b_gc < 0.55):
                return False
        else:
            if b_sc < 0.65 or (K >= 2 and b_gc < 0.35 and b_sc < 0.80):
                return False
        if not open_no_stroke and K >= 2 and b_gc < 0.50:
            return False
        tail_staff = staff_line_presence(gray, staves, bx + 0.6 * sp, x2 - 0.3 * sp)
        return tail_staff >= 0.55

    cand_xs = [float(bx) for bx in (accepted_xs or []) if (x2 - max_tail) <= float(bx) <= (x2 - min_tail)]
    for bx in sorted(cand_xs, reverse=True):
        if eval_closing_x(bx, strict_unseen=False):
            return bx

    # Also check narrow courtesy tail (e.g. single accidental inside borderMargin) via direct spine scan
    scan_lo = max(int(round(x1 + 4.0 * sp)), int(round(x2 - min(6.0 * sp, max_tail))))
    scan_hi = int(round(x2 - min_tail))
    best_bx = None
    best_v = 0.0
    for xc in range(scan_hi, scan_lo - 1, -2):
        sc, gc = col_vertical_spine(gray, staves, xc, slope, y_mid)
        if sc >= 0.78 and (K == 1 or gc >= 0.55):
            if eval_closing_x(float(xc), strict_unseen=True):
                v = sc + 0.5 * gc
                if v > best_v:
                    best_v = v
                    best_bx = float(xc)
                break
    return best_bx


def _compute_system_bounds(staves):
    """Compute robust system-level (x1, x2, sp, slope, y_top, y_bot, y_mid)."""
    x1s = np.array([float(s["x1"]) for s in staves], dtype=np.float64)
    x2s = np.array([float(s["x2"]) for s in staves], dtype=np.float64)
    sps = np.array([max(2.0, 0.5 * ((s["lbot"] - s["ltop"]) + (s["rbot"] - s["rtop"])) / 4.0) for s in staves], dtype=np.float64)
    # Use 10th/90th percentile to resist single-staff indentation/noise while never clipping faded edges
    x1 = float(np.percentile(x1s, 10)) if len(x1s) >= 3 else float(np.min(x1s))
    x2 = float(np.percentile(x2s, 90)) if len(x2s) >= 3 else float(np.max(x2s))
    sp = float(np.median(sps))
    slope = estimate_staves_slope(staves)
    y_top = 0.5 * (float(staves[0]["ltop"]) + float(staves[0]["rtop"]))
    y_bot = 0.5 * (float(staves[-1]["lbot"]) + float(staves[-1]["rbot"]))
    y_mid = 0.5 * (y_top + y_bot)
    return {
        "x1": x1, "x2": x2, "sp": sp, "slope": slope,
        "y_top": y_top, "y_bot": y_bot, "y_mid": y_mid,
    }


def propose_fullscore_barline_candidates(gray, staves, max_candidates=64):
    """High-recall skew- & wobble-tracking Viterbi DP candidate generator for full & chamber scores.

    Handles:
      - Full-height continuous vertical barlines
      - Segmented choir-grouped / vocal-broken barlines (via per-staff stroke + optional gap bridge)
      - Linear page skew (via robust median staff slope deskewing)
      - Nonlinear page curl / wobble / hand-drawn drift (via forward-backward Viterbi DP across staves)

    Returns (bounds, candidates) where each candidate is a dict:
      {'x': float, 'score': float, 'staff_cov': float, 'gap_cov': float, 'seam_xs': list[float]}
    """
    H, W = gray.shape
    K = len(staves)
    if K == 0:
        return None, []
    bounds = _compute_system_bounds(staves)
    bounds["x1"] = refine_left_boundary(gray, staves, bounds)
    x1, x2, sp, slope, y_mid = bounds["x1"], bounds["x2"], bounds["sp"], bounds["slope"], bounds["y_mid"]
    if x2 - x1 < max(24.0, 4.0 * sp):
        return bounds, []

    ix0 = max(2, int(np.floor(x1)))
    ix1 = min(W - 3, int(np.ceil(x2)))
    W_sys = ix1 - ix0 + 1
    if W_sys < 16:
        return bounds, []

    # Precompute ink float image in the system bounding box (fast, small slice)
    ink = (255.0 - gray.astype(np.float32)) / 255.0
    xs_rel = np.arange(W_sys, dtype=np.float32) + float(ix0)  # deskewed midpoint x coordinates

    # 1) Per-staff vertical barline energy E[k, x] and inter-staff gap bridge energy B[g, x]
    E = np.zeros((K, W_sys), dtype=np.float32)
    staff_ymids = np.zeros(K, dtype=np.float32)
    dx_side = max(2, int(round(0.55 * sp)))

    for k, st in enumerate(staves):
        y_k_top = 0.5 * (float(st["ltop"]) + float(st["rtop"]))
        y_k_bot = 0.5 * (float(st["lbot"]) + float(st["rbot"]))
        y_k_mid = 0.5 * (y_k_top + y_k_bot)
        staff_ymids[k] = y_k_mid
        # Deskew offset from system vertical midpoint to this staff
        x_shift = -(y_k_mid - y_mid) * slope
        # Sample 11 evenly-spaced vertical points spanning [top - 0.15*sp, bot + 0.15*sp] (avoiding exact staff-line bias)
        n_samp = 11
        y_fracs = np.linspace(-0.10, 1.10, n_samp, dtype=np.float32)
        h_k = max(4.0, y_k_bot - y_k_top)
        cov_sum = np.zeros(W_sys, dtype=np.float32)
        hit_sum = np.zeros(W_sys, dtype=np.float32)
        # Use local +-1px max horizontally so thin 1px anti-aliased or slightly curved strokes never miss
        for yf in y_fracs:
            yy = int(round(y_k_top + yf * h_k))
            if yy < 0 or yy >= H:
                continue
            # Also account for within-staff linear skew? tiny (<0.5px), already covered by +-1px
            xi = np.clip(np.rint(xs_rel + x_shift).astype(np.int32), 1, W - 2)
            row = ink[yy]
            v = np.maximum(row[xi], 0.85 * np.maximum(row[xi - 1], row[xi + 1]))
            cov_sum += v
            hit_sum += (v >= 0.16).astype(np.float32)
        cov = cov_sum / n_samp
        hit = hit_sum / n_samp
        # Local side contrast: suppress solid dark noteheads/clefs/beams/text
        left_c = np.empty_like(cov)
        right_c = np.empty_like(cov)
        left_c[:dx_side] = cov[0]
        left_c[dx_side:] = cov[:-dx_side]
        right_c[:-dx_side] = cov[dx_side:]
        right_c[-dx_side:] = cov[-1]
        side_bg = 0.5 * (left_c + right_c)
        # Raw barline energy in [0, 1]
        e_k = np.clip(0.55 * cov + 0.45 * hit - 0.45 * side_bg, 0.0, 1.0)
        E[k] = e_k

    B = np.zeros((max(0, K - 1), W_sys), dtype=np.float32)
    for g in range(K - 1):
        y_a = 0.5 * (float(staves[g]["lbot"]) + float(staves[g]["rbot"]))
        y_b = 0.5 * (float(staves[g + 1]["ltop"]) + float(staves[g + 1]["rtop"]))
        gap_h = y_b - y_a
        if gap_h < max(3.0, 0.5 * sp):
            continue
        y_g_mid = 0.5 * (y_a + y_b)
        x_shift = -(y_g_mid - y_mid) * slope
        n_samp = 7
        ys_g = np.linspace(y_a + 0.15 * gap_h, y_b - 0.15 * gap_h, n_samp, dtype=np.float32)
        cov_sum = np.zeros(W_sys, dtype=np.float32)
        hit_sum = np.zeros(W_sys, dtype=np.float32)
        for yf in ys_g:
            yy = int(round(float(yf)))
            if yy < 0 or yy >= H:
                continue
            xi = np.clip(np.rint(xs_rel + x_shift).astype(np.int32), 1, W - 2)
            row = ink[yy]
            v = np.maximum(row[xi], 0.85 * np.maximum(row[xi - 1], row[xi + 1]))
            cov_sum += v
            hit_sum += (v >= 0.16).astype(np.float32)
        cov = cov_sum / n_samp
        hit = hit_sum / n_samp
        left_c = np.empty_like(cov)
        right_c = np.empty_like(cov)
        left_c[:dx_side] = cov[0]
        left_c[dx_side:] = cov[:-dx_side]
        right_c[:-dx_side] = cov[dx_side:]
        right_c[-dx_side:] = cov[-1]
        B[g] = np.clip(0.55 * cov + 0.45 * hit - 0.40 * 0.5 * (left_c + right_c), 0.0, 1.0)

    # Combine per-staff energy with adjacent gap bridge bonus (so both full-height AND segmented score strongly!)
    E_tot = E.copy()
    if K > 1:
        for k in range(K):
            bonus = np.zeros(W_sys, dtype=np.float32)
            cnt = 0
            if k > 0:
                bonus += B[k - 1]
                cnt += 1
            if k < K - 1:
                bonus += B[k]
                cnt += 1
            E_tot[k] = E[k] + 0.35 * (bonus / max(1, cnt))

    # 2) Forward-Backward Viterbi DP across k = 0..K-1 to handle curved / wobbly vertical lines!
    step_max = max(2, min(6, int(round(0.42 * sp))))
    # Smooth quadratic penalty per pixel step (gentle enough to follow 15px bow, strong enough to stay vertical on straight scores)
    step_pen = 0.018 / max(1.0, (sp / 10.0) ** 2)

    F = np.zeros((K, W_sys), dtype=np.float32)
    F_prev = np.zeros((K, W_sys), dtype=np.int16)
    F[0] = E_tot[0]
    for k in range(1, K):
        best_val = np.full(W_sys, -1e9, dtype=np.float32)
        best_d = np.zeros(W_sys, dtype=np.int16)
        prev_row = F[k - 1]
        for d in range(-step_max, step_max + 1):
            pen = float(step_pen * d * d)
            shifted = np.empty(W_sys, dtype=np.float32)
            if d == 0:
                shifted[:] = prev_row - pen
            elif d > 0:
                shifted[:-d] = prev_row[d:] - pen
                shifted[-d:] = -1e9
            else:
                shifted[-d:] = prev_row[:W_sys + d] - pen
                shifted[:-d] = -1e9
            better = shifted > best_val
            best_val = np.where(better, shifted, best_val)
            best_d = np.where(better, d, best_d)
        F[k] = E_tot[k] + best_val
        F_prev[k] = best_d

    R = np.zeros((K, W_sys), dtype=np.float32)
    R_next = np.zeros((K, W_sys), dtype=np.int16)
    R[K - 1] = E_tot[K - 1]
    for k in range(K - 2, -1, -1):
        best_val = np.full(W_sys, -1e9, dtype=np.float32)
        best_d = np.zeros(W_sys, dtype=np.int16)
        next_row = R[k + 1]
        for d in range(-step_max, step_max + 1):
            pen = float(step_pen * d * d)
            shifted = np.empty(W_sys, dtype=np.float32)
            if d == 0:
                shifted[:] = next_row - pen
            elif d > 0:
                shifted[:-d] = next_row[d:] - pen
                shifted[-d:] = -1e9
            else:
                shifted[-d:] = next_row[:W_sys + d] - pen
                shifted[:-d] = -1e9
            better = shifted > best_val
            best_val = np.where(better, shifted, best_val)
            best_d = np.where(better, d, best_d)
        R[k] = E_tot[k] + best_val
        R_next[k] = best_d

    k_mid = K // 2
    profile = (F[k_mid] + R[k_mid] - E_tot[k_mid]) / float(K)

    # 3) High-recall peak extraction (exclude near left/right system borders)
    margin = max(4, int(round(1.4 * sp)))
    nms_w = max(3, int(round(0.75 * sp)))
    lm = _max_filter_1d(profile, 2 * nms_w + 1)

    # Permissive threshold so candidate recall >= 99.95% (CNN will filter FPs!)
    # Empirical min true barline score across 517 real barlines was 0.723; 0.22 leaves >3x safety margin.
    cand_thresh = max(0.22, min(0.32, float(np.percentile(profile, 92)) * 0.45))
    peak_indices = []
    for xi in range(margin, W_sys - margin):
        v = float(profile[xi])
        if v >= cand_thresh and v >= float(lm[xi]) - 1e-6:
            # Break flat ties by taking first/center
            if xi > margin and profile[xi - 1] >= v:
                continue
            peak_indices.append((xi, v))

    # Also enforce minimum peak separation of nms_w and cap at max_candidates
    peak_indices.sort(key=lambda t: -t[1])
    selected = []
    for xi, v in peak_indices:
        if any(abs(xi - px) < nms_w for px, _ in selected):
            continue
        selected.append((xi, v))
        if len(selected) >= max_candidates:
            break
    selected.sort(key=lambda t: t[0])

    # Backtrack exact wobble seam x_seam[0..K-1] in ORIGINAL page coordinates for each candidate!
    candidates = []
    for xi, score in selected:
        rel_path = [0] * K
        rel_path[k_mid] = xi
        cur = xi
        for k in range(k_mid, 0, -1):
            cur = max(0, min(W_sys - 1, cur + int(F_prev[k, cur])))
            rel_path[k - 1] = cur
        cur = xi
        for k in range(k_mid, K - 1):
            cur = max(0, min(W_sys - 1, cur + int(R_next[k, cur])))
            rel_path[k + 1] = cur

        # Convert deskewed relative x back to true page x at each staff k
        seam_xs = []
        staff_hits = 0
        for k in range(K):
            x_deskew = float(ix0 + rel_path[k])
            x_page = x_deskew - (float(staff_ymids[k]) - y_mid) * slope
            seam_xs.append(x_page)
            if E[k, rel_path[k]] >= 0.25:
                staff_hits += 1
        gap_hits = 0
        for g in range(K - 1):
            xm_rel = int(round(0.5 * (rel_path[g] + rel_path[g + 1])))
            if B[g, xm_rel] >= 0.25:
                gap_hits += 1

        # Candidate representative x = median of seam_xs (or midpoint along seam)
        x_center = float(np.median(seam_xs))
        candidates.append({
            "x": x_center,
            "x_mid_deskew": float(ix0 + xi),
            "score": float(score),
            "staff_cov": float(staff_hits) / float(K),
            "gap_cov": float(gap_hits) / float(max(1, K - 1)) if K > 1 else 1.0,
            "seam_xs": seam_xs,
            "seam_ys": [float(y) for y in staff_ymids],
        })

    return bounds, candidates


# ---------------------------------------------------------------------------
# Stage 2B: Seam-Aligned 3-Channel System Strip Patcher (128 x 32 x 3)
# ---------------------------------------------------------------------------

def extract_fullscore_barline_patch(gray, staves, cand, out_h=FS_BAR_H, out_w=FS_BAR_W, half_w_sp=1.8):
    """Extract a 128 x 32 x 3 float32 patch along the candidate's wobble-tracked seam:
      ch 0: vertical area-mean ink (0..1)
      ch 1: vertical area-max ink (0..1) — preserves thin lines even on 30-staff pages!
      ch 2: staff occupancy mask (0..1) — explicitly marks staff bands vs inter-staff gaps!
    """
    H, W = gray.shape
    K = len(staves)
    if K == 0:
        return None
    sps = [max(2.0, 0.5 * ((s["lbot"] - s["ltop"]) + (s["rbot"] - s["rtop"])) / 4.0) for s in staves]
    sp = float(np.median(sps))
    y_top = 0.5 * (float(staves[0]["ltop"]) + float(staves[0]["rtop"])) - 0.6 * sp
    y_bot = 0.5 * (float(staves[-1]["lbot"]) + float(staves[-1]["rbot"])) + 0.6 * sp
    if y_bot <= y_top + 4.0:
        return None

    seam_ys = np.array(cand["seam_ys"], dtype=np.float32)
    seam_xs = np.array(cand["seam_xs"], dtype=np.float32)

    # Precompute staff intervals [top_k, bot_k] at each staff's seam x
    staff_intervals = []
    for k, st in enumerate(staves):
        t_k, b_k, _ = interp_staff_at_x(st, float(seam_xs[k]))
        staff_intervals.append((t_k, b_k))

    # Horizontal offsets in pixels relative to seam x(y)
    dx_cols = (-half_w_sp + (np.arange(out_w, dtype=np.float32) + 0.5) * (2.0 * half_w_sp / out_w)) * sp

    # Row bin edges in page y coordinates
    bin_edges = np.linspace(y_top, y_bot, out_h + 1, dtype=np.float32)
    bin_h = float(bin_edges[1] - bin_edges[0])
    # Number of vertical subsamples per bin (cap at 4 so fast in both Python and JS while preserving thin lines)
    n_sub = max(1, min(4, int(np.ceil(bin_h))))

    patch = np.zeros((out_h, out_w, 3), dtype=np.float32)

    # Vectorized sampling across all (out_h * n_sub) vertical sample rows
    sub_offs = (np.arange(n_sub, dtype=np.float32) + 0.5) / float(n_sub)  # (n_sub,)
    sy_all = bin_edges[:-1, None] + sub_offs[None, :] * bin_h  # (out_h, n_sub)
    sy_flat = sy_all.reshape(-1)  # (out_h * n_sub,)

    # Piecewise-linear seam x(y) across staves (clamped beyond top/bottom using endpoint linear slope if K>=2)
    if K == 1:
        sx_seam = np.full_like(sy_flat, seam_xs[0])
    else:
        sx_seam = np.interp(sy_flat, seam_ys, seam_xs).astype(np.float32)

    sx_grid = sx_seam[:, None] + dx_cols[None, :]  # (out_h * n_sub, out_w)
    sy_grid = np.broadcast_to(sy_flat[:, None], sx_grid.shape)
    ink_vals = bilinear_sample_ink(gray, sx_grid, sy_grid).reshape(out_h, n_sub, out_w)

    patch[:, :, 0] = ink_vals.mean(axis=1)
    patch[:, :, 1] = ink_vals.max(axis=1)

    # Channel 2: exact staff occupancy fraction in each row bin
    occ = np.zeros(out_h, dtype=np.float32)
    for r in range(out_h):
        ra, rb = float(bin_edges[r]), float(bin_edges[r + 1])
        ov = 0.0
        for t_k, b_k in staff_intervals:
            lo = max(ra, t_k)
            hi = min(rb, b_k)
            if hi > lo:
                ov += (hi - lo)
        occ[r] = min(1.0, ov / max(1e-6, rb - ra))
    patch[:, :, 2] = occ[:, None]

    return patch


# ---------------------------------------------------------------------------
# Compact BN-Foldable Keras CNN Builders (mirroring divisi_cnn_common.py)
# ---------------------------------------------------------------------------

def build_fullscore_break_model(dropout=0.18, seed=42):
    """Compact 96x64x1 3-band dual-edge CNN for Stage-1 full-score system grouping (~80k params)."""
    import tensorflow as tf
    from tensorflow.keras import layers, models

    tf.keras.utils.set_random_seed(seed)
    inp = layers.Input(shape=(BREAK_H, BREAK_W, 1), name="break_patch")

    # Stem: 96x64 -> 48x64
    x = layers.Conv2D(24, (5, 3), strides=(2, 1), padding="same", use_bias=False, name="stem_conv")(inp)
    x = layers.BatchNormalization(name="stem_bn")(x)
    x = layers.ReLU(name="stem_relu")(x)

    # Block 1: 48x64 -> 24x32
    x = layers.Conv2D(32, (3, 3), strides=(2, 2), padding="same", use_bias=False, name="b1_conv1")(x)
    x = layers.BatchNormalization(name="b1_bn1")(x)
    x = layers.ReLU(name="b1_relu1")(x)
    x = layers.Conv2D(32, (3, 3), padding="same", use_bias=False, name="b1_conv2")(x)
    x = layers.BatchNormalization(name="b1_bn2")(x)
    x = layers.ReLU(name="b1_relu2")(x)

    # Block 2: 24x32 -> 12x16 (preserves exact 3-band alignment: 36/8=4.5, 24/8=3, 36/8=4.5)
    x = layers.Conv2D(48, (3, 3), strides=(2, 2), padding="same", use_bias=False, name="b2_conv1")(x)
    x = layers.BatchNormalization(name="b2_bn1")(x)
    x = layers.ReLU(name="b2_relu1")(x)
    r = layers.Conv2D(48, (3, 3), padding="same", use_bias=False, name="b2_conv2")(x)
    r = layers.BatchNormalization(name="b2_bn2")(r)
    x = layers.ReLU(name="b2_relu2")(layers.Add(name="b2_add")([x, r]))

    # Block 3: 12x16 -> 6x8
    x = layers.Conv2D(64, (3, 3), strides=(2, 2), padding="same", use_bias=False, name="b3_conv1")(x)
    x = layers.BatchNormalization(name="b3_bn1")(x)
    x = layers.ReLU(name="b3_relu1")(x)
    r2 = layers.Conv2D(64, (3, 3), padding="same", use_bias=False, name="b3_conv2")(x)
    r2 = layers.BatchNormalization(name="b3_bn2")(r2)
    x = layers.ReLU(name="b3_relu2")(layers.Add(name="b3_add")([x, r2]))

    # Band-aware pooled head: (6x8 -> AvgPool(2,4) & MaxPool(2,4) = 3x2 grid = upper/gap/lower x left/right!)
    p_avg = layers.AveragePooling2D(pool_size=(2, 4), strides=(2, 4), name="band_avg")(x)
    p_max = layers.MaxPooling2D(pool_size=(2, 4), strides=(2, 4), name="band_max")(x)
    h = layers.Concatenate(name="band_cat")([layers.Flatten()(p_avg), layers.Flatten()(p_max)])
    h = layers.Dropout(dropout, name="head_drop1")(h)
    h = layers.Dense(64, activation="relu", name="head_fc1")(h)
    h = layers.Dropout(dropout * 0.5, name="head_drop2")(h)
    out = layers.Dense(1, activation="sigmoid", name="prob")(h)
    return models.Model(inp, out, name="fullscore_break_cnn")


def build_fullscore_barline_model(dropout=0.16, seed=42):
    """Compact 128x32x3 seam-aligned full-score barline CNN (~92k params, fast in WASM)."""
    import tensorflow as tf
    from tensorflow.keras import layers, models

    tf.keras.utils.set_random_seed(seed)
    inp = layers.Input(shape=(FS_BAR_H, FS_BAR_W, FS_BAR_C), name="barline_patch")

    # Stem: 128x32 -> 64x32 (tall 5x3 kernel captures vertical line continuity + horizontal contrast)
    x = layers.Conv2D(16, (5, 3), strides=(2, 1), padding="same", use_bias=False, name="stem_conv")(inp)
    x = layers.BatchNormalization(name="stem_bn")(x)
    x = layers.ReLU(name="stem_relu")(x)

    # Block 1: 64x32 -> 32x16
    x = layers.Conv2D(24, (3, 3), strides=(2, 2), padding="same", use_bias=False, name="b1_conv1")(x)
    x = layers.BatchNormalization(name="b1_bn1")(x)
    x = layers.ReLU(name="b1_relu1")(x)
    r1 = layers.Conv2D(24, (3, 3), padding="same", use_bias=False, name="b1_conv2")(x)
    r1 = layers.BatchNormalization(name="b1_bn2")(r1)
    x = layers.ReLU(name="b1_relu2")(layers.Add(name="b1_add")([x, r1]))

    # Block 2: 32x16 -> 16x8
    x = layers.Conv2D(36, (3, 3), strides=(2, 2), padding="same", use_bias=False, name="b2_conv1")(x)
    x = layers.BatchNormalization(name="b2_bn1")(x)
    x = layers.ReLU(name="b2_relu1")(x)
    r2 = layers.Conv2D(36, (3, 3), padding="same", use_bias=False, name="b2_conv2")(x)
    r2 = layers.BatchNormalization(name="b2_bn2")(r2)
    x = layers.ReLU(name="b2_relu2")(layers.Add(name="b2_add")([x, r2]))

    # Block 3: 16x8 -> 8x4
    x = layers.Conv2D(48, (3, 3), strides=(2, 2), padding="same", use_bias=False, name="b3_conv1")(x)
    x = layers.BatchNormalization(name="b3_bn1")(x)
    x = layers.ReLU(name="b3_relu1")(x)
    r3 = layers.Conv2D(48, (3, 3), padding="same", use_bias=False, name="b3_conv2")(x)
    r3 = layers.BatchNormalization(name="b3_bn2")(r3)
    x = layers.ReLU(name="b3_relu2")(layers.Add(name="b3_add")([x, r3]))

    # Multi-scale spatial pooling: 8x4 -> global avg/max + 2x2 vertical/horizontal quadrants
    g_avg = layers.GlobalAveragePooling2D(name="g_avg")(x)
    g_max = layers.GlobalMaxPooling2D(name="g_max")(x)
    q_avg = layers.Flatten()(layers.AveragePooling2D(pool_size=(4, 2), strides=(4, 2), name="q_avg")(x))
    q_max = layers.Flatten()(layers.MaxPooling2D(pool_size=(4, 2), strides=(4, 2), name="q_max")(x))
    h = layers.Concatenate(name="head_cat")([g_avg, g_max, q_avg, q_max])
    h = layers.Dropout(dropout, name="head_drop1")(h)
    h = layers.Dense(48, activation="relu", name="head_fc1")(h)
    h = layers.Dropout(dropout * 0.5, name="head_drop2")(h)
    out = layers.Dense(1, activation="sigmoid", name="prob")(h)
    return models.Model(inp, out, name="fullscore_barline_cnn")


def fold_bn_into_conv(model):
    """Algebraically fold BatchNormalization layers into preceding Conv2D layers for tiny, fast ONNX export."""
    import tensorflow as tf
    from tensorflow.keras import layers, models

    # Map layer name -> preceding Conv2D if BN directly follows Conv2D
    bn_of_conv = {}
    skip_bn = set()
    for lyr in model.layers:
        if isinstance(lyr, layers.BatchNormalization):
            inbound = lyr._inbound_nodes[0].inbound_layers
            if isinstance(inbound, layers.Conv2D):
                bn_of_conv[inbound.name] = lyr
                skip_bn.add(lyr.name)

    tensor_map = {}
    inputs = []
    for lyr in model.layers:
        if isinstance(lyr, layers.InputLayer):
            t = layers.Input(shape=lyr.input_shape[0][1:], name=lyr.name)
            tensor_map[lyr.name] = t
            inputs.append(t)
            continue
        if lyr.name in skip_bn:
            inbound = lyr._inbound_nodes[0].inbound_layers
            tensor_map[lyr.name] = tensor_map[inbound.name]
            continue

        inbound = lyr._inbound_nodes[0].inbound_layers
        if isinstance(inbound, list):
            x_in = [tensor_map[il.name] for il in inbound]
        else:
            x_in = tensor_map[inbound.name]

        if isinstance(lyr, layers.Conv2D) and lyr.name in bn_of_conv:
            bn = bn_of_conv[lyr.name]
            cfg = lyr.get_config()
            cfg["use_bias"] = True
            new_conv = layers.Conv2D.from_config(cfg)
            y = new_conv(x_in)
            w = lyr.get_weights()[0]
            b = lyr.get_weights()[1] if lyr.use_bias else np.zeros(w.shape[-1], dtype=np.float32)
            gamma, beta, mean, var = bn.get_weights()
            scale = gamma / np.sqrt(var + bn.epsilon)
            w_fold = w * scale.reshape((1, 1, 1, -1))
            b_fold = (b - mean) * scale + beta
            new_conv.set_weights([w_fold.astype(np.float32), b_fold.astype(np.float32)])
            tensor_map[lyr.name] = y
        elif isinstance(lyr, layers.Dropout):
            tensor_map[lyr.name] = x_in
        else:
            cloned = lyr.__class__.from_config(lyr.get_config())
            y = cloned(x_in)
            if lyr.get_weights():
                cloned.set_weights(lyr.get_weights())
            tensor_map[lyr.name] = y

    out_names = [o._keras_history[0].name for o in model.outputs]
    folded = models.Model(inputs[0] if len(inputs) == 1 else inputs, [tensor_map[n] for n in out_names], name=model.name + "_folded")
    return folded
