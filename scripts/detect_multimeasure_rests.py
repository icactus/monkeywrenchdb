#!/usr/bin/env python3
"""Detect multimeasure rests at 2000px using two-stage ONNX CNNs (presence + digit reader).

Runs with only NumPy, OpenCV, and ONNX Runtime (no TensorFlow required).
Stage 1 (mmr-presence-cnn.onnx, optional fallback to geometry): 64x96 measure crop -> P(multimeasure rest).
Stage 2 (rest-digit-cnn.onnx): 28x28 above-staff digit reader with touching 2-digit splitting -> bar count.
"""

import argparse
import json
import math
import time
from pathlib import Path

import cv2
import numpy as np


PRESENCE_TRIGGER = 0.40
PRESENCE_TACET_PROB = 0.65
AUTO_APPLY_PROB = 0.85
SUGGEST_PROB = 0.50
REVIEW_BELOW_PROB = 0.96

PRESENCE_H = 64
PRESENCE_W = 96
PRESENCE_ABOVE_SP = 3.6
PRESENCE_BELOW_SP = 1.4


def normalize_digit_blob(crop_gray):
    h, w = crop_gray.shape
    if h == 0 or w == 0:
        return np.zeros((28, 28), np.float32)
    scale = 22.0 / max(h, w)
    nw = max(1, int(round(w * scale)))
    nh = max(1, int(round(h * scale)))
    resized = cv2.resize(crop_gray, (nw, nh), interpolation=cv2.INTER_AREA if scale < 1 else cv2.INTER_LINEAR)
    out = np.full((28, 28), 255, np.uint8)
    y0, x0 = (28 - nh) // 2, (28 - nw) // 2
    out[y0:y0 + nh, x0:x0 + nw] = resized
    return (255.0 - out.astype(np.float32)) / 255.0


def extract_presence_crop(gray, x0, x1, top, bot, sp):
    gh, gw = gray.shape
    y0 = int(round(top - PRESENCE_ABOVE_SP * sp))
    y1 = int(round(bot + PRESENCE_BELOW_SP * sp))
    if x1 <= x0 + 2 or y1 <= y0 + 4:
        return None
    sy0, sy1 = max(0, y0), min(gh, y1)
    sx0, sx1 = max(0, x0), min(gw, x1)
    if sy1 <= sy0 or sx1 <= sx0:
        return None
    patch = np.full((y1 - y0, x1 - x0), 255, dtype=np.uint8)
    patch[sy0 - y0:sy1 - y0, sx0 - x0:sx1 - x0] = gray[sy0:sy1, sx0:sx1]
    interp = cv2.INTER_AREA if (patch.shape[1] > PRESENCE_W or patch.shape[0] > PRESENCE_H) else cv2.INTER_LINEAR
    resized = cv2.resize(patch, (PRESENCE_W, PRESENCE_H), interpolation=interp)
    return (255.0 - resized.astype(np.float32)) / 255.0


class RestPresenceOnnx:
    def __init__(self, model_path):
        import onnxruntime as ort
        options = ort.SessionOptions()
        options.intra_op_num_threads = 1
        options.inter_op_num_threads = 1
        options.add_session_config_entry('session.intra_op.allow_spinning', '0')
        options.add_session_config_entry('session.inter_op.allow_spinning', '0')
        self.session = ort.InferenceSession(str(model_path), options, providers=['CPUExecutionProvider'])
        self.input_name = self.session.get_inputs()[0].name

    def predict(self, crops):
        if not crops:
            return np.zeros((0,), np.float32)
        batch = np.stack(crops)[..., None].astype(np.float32)
        return self.session.run(None, {self.input_name: batch})[0].reshape(-1)


class RestDigitOnnx:
    def __init__(self, model_path):
        import onnxruntime as ort
        options = ort.SessionOptions()
        options.intra_op_num_threads = 1
        options.inter_op_num_threads = 1
        options.add_session_config_entry('session.intra_op.allow_spinning', '0')
        options.add_session_config_entry('session.inter_op.allow_spinning', '0')
        self.session = ort.InferenceSession(str(model_path), options, providers=['CPUExecutionProvider'])
        self.input_name = self.session.get_inputs()[0].name

    def predict(self, blobs):
        if not blobs:
            return np.zeros((0, 11), np.float32)
        batch = np.stack(blobs)[..., None].astype(np.float32)
        return self.session.run(None, {self.input_name: batch})[0]


def _staff_edges(staff):
    if not isinstance(staff, dict) or staff.get('autoDivisi') or staff.get('trainingDivisi'):
        return None
    lines = staff.get('cs') or []
    if len(lines) not in (2, 5):
        return None
    left = staff.get('csl') or lines
    right = staff.get('csr') or lines
    if len(left) not in (2, 5) or len(right) not in (2, 5):
        return None
    if left[-1] <= left[0] or right[-1] <= right[0]:
        return None
    return (float(left[0]), float(left[-1])), (float(right[0]), float(right[-1]))


def _refine_local_staff(gray, x0, x1, est_top, est_bot):
    sp = (est_bot - est_top) / 4.0
    if sp < 4 or x1 - x0 < 12:
        return est_top, est_bot, sp
    pad = int(round(0.6 * sp))
    y0 = max(0, int(round(est_top)) - pad)
    y1 = min(gray.shape[0], int(round(est_bot)) + pad)
    prof = (gray[y0:y1, x0:x1] < 170).mean(axis=1)
    best_shift, best_score = 0.0, -1.0
    for sh in np.linspace(-0.45 * sp, 0.45 * sp, 19):
        sc = 0.0
        for k in range(5):
            row = int(round(est_top + sh + k * sp)) - y0
            if 0 <= row < len(prof):
                sc += float(prof[max(0, row - 1):min(len(prof), row + 2)].max())
        if sc > best_score:
            best_score, best_shift = sc, float(sh)
    return est_top + best_shift, est_bot + best_shift, sp


def _skip_system_start_prefix(gray, x0, x1, top, sp, is_sys_start):
    scan_x0 = x0
    if is_sys_start and (x1 - x0) > int(4.0 * sp):
        sp3_y0 = max(0, int(round(top + 3.22 * sp)))
        sp3_y1 = min(gray.shape[0], max(sp3_y0 + 1, int(round(top + 3.78 * sp))))
        sp0_y0 = max(0, int(round(top + 0.22 * sp)))
        sp0_y1 = min(gray.shape[0], max(sp0_y0 + 1, int(round(top + 0.78 * sp))))
        left_lim = x0 + int(0.62 * (x1 - x0))
        outer_ink = ((gray[sp3_y0:sp3_y1, x0:left_lim] < 160).any(axis=0) |
                     (gray[sp0_y0:sp0_y1, x0:left_lim] < 160).any(axis=0))
        idxs = np.where(outer_ink)[0]
        if len(idxs) > 0:
            scan_x0 = min(x1 - int(1.4 * sp), x0 + int(idxs[-1]) + int(0.30 * sp))
    return scan_x0


def _detect_interior_symbol(gray, x0, x1, top, bot, sp, is_sys_start):
    """Fallback geometry-only Stage 1 when no presence ONNX model is available."""
    scan_x0 = _skip_system_start_prefix(gray, x0, x1, top, sp, is_sys_start)
    if x1 - scan_x0 < int(1.0 * sp):
        return None, scan_x0, []

    def band_dark(a_sp, b_sp):
        sy0 = max(0, int(round(top + a_sp * sp)))
        sy1 = min(gray.shape[0], max(sy0 + 1, int(round(top + b_sp * sp))))
        return (gray[sy0:sy1, scan_x0:x1] < 165).mean(axis=0)

    s0 = band_dark(0.24, 0.76)
    s1 = band_dark(1.24, 1.76)
    s2 = band_dark(2.24, 2.76)
    s3 = band_dark(3.24, 3.76)
    s1_bot = band_dark(1.52, 1.84)

    dirty_s0 = float((s0 > 0.25).mean())
    dirty_s3 = float((s3 > 0.25).mean())
    dirty_below = float((band_dark(4.22, 4.95) > 0.35).mean())
    if dirty_s0 >= 0.14 or dirty_s3 >= 0.14 or dirty_below >= 0.14:
        return None, scan_x0, []

    hbar_body = ((band_dark(1.74, 2.26) >= 0.78) & (s0 < 0.15) & (s3 < 0.15) &
                 (band_dark(1.12, 1.48) < 0.25) & (band_dark(2.52, 2.88) < 0.25))
    max_hbar = cur = 0
    for v in hbar_body:
        cur = cur + 1 if v else 0
        if cur > max_hbar:
            max_hbar = cur
    if max_hbar >= 1.25 * sp:
        strong = max_hbar >= 2.2 * sp and dirty_s0 < 0.08 and dirty_s3 < 0.08
        return ('hbar_strong' if strong else 'hbar'), scan_x0, []

    diag_y0 = max(0, int(round(top + 1.15 * sp)))
    diag_y1 = min(gray.shape[0], max(diag_y0 + 1, int(round(top + 2.85 * sp))))
    mid_patch = (gray[diag_y0:diag_y1, scan_x0:x1] < 165).astype(np.uint8)
    n_c, _, c_stats, _ = cv2.connectedComponentsWithStats(mid_patch, connectivity=8)
    for lbl in range(1, n_c):
        cx, cy, cw, ch, area = c_stats[lbl]
        if cw >= 1.8 * sp and ch >= 0.9 * sp and 0.18 <= area / max(1, cw * ch) <= 0.65:
            sub = mid_patch[cy:cy + ch, cx:cx + cw]
            ly = np.where(sub[:, :cw // 3] > 0)[0]
            ry = np.where(sub[:, 2 * cw // 3:] > 0)[0]
            if len(ly) > 5 and len(ry) > 5 and abs(float(ly.mean()) - float(ry.mean())) >= 0.45 * sp:
                return 'diag_bar', scan_x0, [scan_x0 + cx + 0.5 * cw]

    col_block = (((s1 >= 0.65) & (s1_bot >= 0.60) & (s0 < 0.20) & (s3 < 0.20)) |
                 ((s1 >= 0.55) & (s2 >= 0.65) & (s0 < 0.20) & (s3 < 0.20)))
    runs, cur_start = [], None
    for i, v in enumerate(col_block):
        if v and cur_start is None:
            cur_start = i
        elif not v and cur_start is not None:
            runs.append((cur_start, i))
            cur_start = None
    if cur_start is not None:
        runs.append((cur_start, len(col_block)))

    block_bars, block_xs = 0, []
    for a, b in runs:
        if 0.16 * sp <= (b - a) <= 1.2 * sp:
            block_xs.append(scan_x0 + 0.5 * (a + b))
            block_bars += 4 if s2[a:b].mean() >= 0.55 else 2
    if block_bars >= 2:
        return 'block', scan_x0, block_xs

    return None, scan_x0, []


def _split_touching_blob(sub_gray, bx, by, w, h):
    """Split a wide connected component at its vertical ink valley into left/right sub-blobs."""
    lo = max(2, int(round(0.25 * w)))
    hi = min(w - 2, int(round(0.75 * w)))
    if hi <= lo:
        return None
    col_ink = (sub_gray < 175).sum(axis=0)
    cut = lo + int(np.argmin(col_ink[lo:hi]))
    parts = []
    for sx0, sx1 in ((0, cut), (cut, w)):
        part = sub_gray[:, sx0:sx1]
        ys, xs = np.where(part < 175)
        if len(xs) < 4:
            return None
        y0p, y1p = int(ys.min()), int(ys.max()) + 1
        x0p, x1p = int(xs.min()), int(xs.max()) + 1
        crop = part[y0p:y1p, x0p:x1p]
        parts.append({
            'x': bx + sx0 + x0p,
            'y': by + y0p,
            'w': x1p - x0p,
            'h': y1p - y0p,
            'by_bot': by + y1p,
            'blob': normalize_digit_blob(crop),
        })
    return parts


def _extract_numeral_candidates(gray, scan_x0, x1, top, sp, block_xs, digit_model, use_clutter_guard=False, morph_close=False):
    y0 = max(0, int(round(top - 4.2 * sp)))
    y1 = max(y0 + 5, int(round(top - 0.08 * sp)))
    if y1 <= y0 + 4 or x1 <= scan_x0 + 4:
        return [], False
    band = gray[y0:y1, scan_x0:x1]
    bw = (band < 165).astype(np.uint8)
    if morph_close:
        bw = cv2.morphologyEx(bw, cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8))
    bh, bw_w = band.shape
    num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(bw, connectivity=8)

    # Identify hollow rehearsal boxes so boxed numbers ([34], [244]) are rejected
    boxes = []
    for lbl in range(1, num_labels):
        bx, by, w, h, area = stats[lbl]
        if w >= 1.3 * sp and h >= 1.2 * sp and area < 0.55 * w * h:
            sub = (labels[by:by + h, bx:bx + w] == lbl)
            if sub[0, :].mean() > 0.6 and sub[-1, :].mean() > 0.6:
                boxes.append((bx, by, bx + w, by + h))

    clut_y0 = max(0, bh - int(round(1.6 * sp)))
    clut_y1 = max(clut_y0 + 1, bh - int(round(0.30 * sp)))
    near_top_ink = (bw[clut_y0:clut_y1, :]).any(axis=0)

    cands = []
    split_pairs = []  # (cand_idx, [left_part, right_part])
    for lbl in range(1, num_labels):
        bx, by, w, h, area = stats[lbl]
        if bx <= 0 or bx + w >= bw_w:
            continue
        if h < 0.65 * sp or h > 2.6 * sp or w < 0.15 * sp or w > 2.6 * sp or area < 0.10 * sp * sp:
            continue
        if bh - (by + h) > 2.2 * sp:
            continue
        cx, cy = bx + 0.5 * w, by + 0.5 * h
        if any(xa <= cx <= xb and ya <= cy <= yb for xa, ya, xb, yb in boxes):
            continue
        sub = band[by:by + h, bx:bx + w].copy()
        sub[labels[by:by + h, bx:bx + w] != lbl] = 255
        cand_idx = len(cands)
        cands.append({'x': bx, 'y': by, 'w': w, 'h': h, 'by_bot': by + h, 'blob': normalize_digit_blob(sub)})
        # Consider splitting wide touching 2-digit blobs
        if w >= 1.15 * h and w >= 0.90 * sp:
            parts = _split_touching_blob(sub, bx, by, w, h)
            if parts is not None:
                split_pairs.append((cand_idx, parts))

    if not cands:
        clutter_frac = float(near_top_ink.sum()) / max(1, bw_w)
        return [], (use_clutter_guard and clutter_frac > 0.35)

    # Batch all unsplit + split sub-blobs into one ONNX call
    batch_blobs = [c['blob'] for c in cands]
    split_offsets = {}
    for cand_idx, parts in split_pairs:
        split_offsets[cand_idx] = (len(batch_blobs), parts)
        batch_blobs.append(parts[0]['blob'])
        batch_blobs.append(parts[1]['blob'])

    probs = digit_model.predict(batch_blobs)

    def decode_single(pr):
        p_nondig = float(pr[10])
        order = np.argsort(pr[:10])[::-1]
        top2 = [(int(order[0]), float(pr[order[0]])), (int(order[1]), float(pr[order[1]]))]
        return p_nondig, top2

    digit_blobs = []
    for idx, c in enumerate(cands):
        p_nondig, top2 = decode_single(probs[idx])
        unsplit_score = (top2[0][1] * (1.0 - p_nondig)) if p_nondig <= 0.65 else 0.0

        use_split = False
        if idx in split_offsets:
            off, parts = split_offsets[idx]
            ln, lt2 = decode_single(probs[off])
            rn, rt2 = decode_single(probs[off + 1])
            if ln <= 0.65 and rn <= 0.65:
                split_score = math.sqrt((lt2[0][1] * (1.0 - ln)) * (rt2[0][1] * (1.0 - rn)))
                if split_score > unsplit_score and split_score >= 0.45:
                    use_split = True
                    for part, pn, pt2 in ((parts[0], ln, lt2), (parts[1], rn, rt2)):
                        part['top2'] = pt2
                        part['p_digit'] = 1.0 - pn
                        digit_blobs.append(part)

        if not use_split and p_nondig <= 0.65 and c['w'] <= 1.75 * sp:
            c['top2'] = top2
            c['p_digit'] = 1.0 - p_nondig
            digit_blobs.append(c)

    if not digit_blobs:
        clutter_frac = float(near_top_ink.sum()) / max(1, bw_w)
        return [], (use_clutter_guard and clutter_frac > 0.35)

    digit_blobs.sort(key=lambda c: c['x'])
    clusters = []
    for b in digit_blobs:
        placed = False
        for cl in clusters:
            last = cl[-1]
            if (-0.2 * sp <= (b['x'] - (last['x'] + last['w'])) <= 0.85 * sp and
                    abs(b['by_bot'] - last['by_bot']) <= 0.45 * sp and
                    max(b['h'], last['h']) / max(1.0, min(b['h'], last['h'])) <= 1.45):
                cl.append(b)
                placed = True
                break
        if not placed:
            clusters.append([b])

    preferred_cx = (float(np.mean(block_xs)) - scan_x0) if block_xs else (0.50 * bw_w)

    def cluster_score(cl):
        if len(cl) > 3:
            return -1e9
        cx = 0.5 * (cl[0]['x'] + cl[-1]['x'] + cl[-1]['w'])
        mean_p = float(np.mean([b['top2'][0][1] * b['p_digit'] for b in cl]))
        dist_pen = abs(cx - preferred_cx) / max(1.0, bw_w)
        mean_dist = float(np.mean([bh - b['by_bot'] for b in cl])) / max(1.0, sp)
        return mean_p - 0.35 * dist_pen - 0.15 * mean_dist

    best_cl = max(clusters, key=cluster_score)
    if use_clutter_guard:
        cl_x0 = max(0, best_cl[0]['x'] - int(0.4 * sp))
        cl_x1 = min(bw_w, best_cl[-1]['x'] + best_cl[-1]['w'] + int(0.4 * sp))
        clutter_mask = near_top_ink.copy()
        clutter_mask[cl_x0:cl_x1] = False
        outside_cols = max(1, bw_w - (cl_x1 - cl_x0))
        if float(clutter_mask.sum()) / outside_cols > 0.35:
            return [], True

    hyps = [(0, 1.0)]
    for b in best_cl:
        hyps = sorted([(val * 10 + d, p * dp) for val, p in hyps for d, dp in b['top2']],
                      key=lambda t: t[1], reverse=True)[:4]
    nd = len(best_cl)
    valid = [(v, float(p ** (1.0 / nd))) for v, p in hyps if 2 <= v <= 299][:3]
    return valid, False


def _suppress_consecutive_counters(system_detections):
    """Veto 3+ adjacent non-H-bar spans whose printed numbers form n, n+1, n+2."""
    n = len(system_detections)
    if n < 3:
        return system_detections
    to_drop = set()
    for i in range(n - 2):
        a, b, c = system_detections[i], system_detections[i + 1], system_detections[i + 2]
        if a['bar_idx'] + 1 == b['bar_idx'] and b['bar_idx'] + 1 == c['bar_idx']:
            if a['count'] >= 2 and b['count'] == a['count'] + 1 and c['count'] == b['count'] + 1:
                if all(item['kind'] == 'block' for item in (a, b, c)):
                    to_drop.update((i, i + 1, i + 2))
    return [item for idx, item in enumerate(system_detections) if idx not in to_drop]


def apply_rest_splits_to_system(staff, bars, x0, x1, count):
    """Insert virtual evenly-spaced restSplitXs matching Edit Mode's S tool."""
    if count < 2:
        return
    step = (x1 - x0) / count
    existing = {round(abs(v), 1) for v in bars}
    splits = staff.setdefault('restSplitXs', [])
    for i in range(1, count):
        coord = round(x0 + i * step, 1)
        if coord not in existing:
            bars.append(coord)
            splits.append(coord)
            existing.add(coord)
    bars.sort(key=abs)


def detect_page_multimeasure_rests(gray, page, metric_width, digit_model, auto_apply=True, presence_model=None):
    """Detect multimeasure rests on one scanned page.

    When presence_model is provided, Stage 1 runs a single batched CNN pass over all printed
    measures on the page, and Stage 2 reads digits only on measures with p_pres >= PRESENCE_TRIGGER.
    """
    cxs = page.get('cxs') or []
    bxs = page.get('bxs') or []
    if not cxs or len(cxs) != len(bxs):
        return page
    scale = gray.shape[1] / float(metric_width)
    signals = page.get('reviewSignals')
    if not isinstance(signals, list) or len(signals) != len(cxs):
        signals = [None] * len(cxs)
        page['reviewSignals'] = signals

    if presence_model is not None:
        # Stage 1: collect all measure crops on this page for one batched presence CNN run
        measures = []
        crops = []
        for s_idx, (staff, bars) in enumerate(zip(cxs, bxs)):
            edges = _staff_edges(staff)
            if edges is None or len(bars) < 2 or not staff.get('xs'):
                continue
            x_start = float(staff['xs']['x1'])
            x_end = float(staff['xs']['x2'])
            orig_bars = list(bars)
            for b_idx in range(len(orig_bars) - 1):
                left_raw, right_raw = orig_bars[b_idx], orig_bars[b_idx + 1]
                if left_raw < 0 or right_raw < 0:
                    continue
                left, right = float(left_raw), float(right_raw)
                if right - left < 4:
                    continue
                r = float(np.clip((0.5 * (left + right) - x_start) / max(1.0, x_end - x_start), 0.0, 1.0))
                est_top = ((1.0 - r) * edges[0][0] + r * edges[1][0]) * scale
                est_bot = ((1.0 - r) * edges[0][1] + r * edges[1][1]) * scale
                sp0 = (est_bot - est_top) / 4.0
                inset = max(2, int(round(0.15 * sp0)))
                x0 = max(0, int(round(left * scale)) + inset)
                x1 = min(gray.shape[1], int(round(right * scale)) - inset)
                if x1 - x0 < max(6, int(0.8 * sp0)):
                    continue
                top, bot, sp = _refine_local_staff(gray, x0, x1, est_top, est_bot)
                crop = extract_presence_crop(gray, x0, x1, top, bot, sp)
                if crop is None:
                    continue
                measures.append({
                    's_idx': s_idx,
                    'edges': edges,
                    'bar_idx': b_idx,
                    'left': left,
                    'right': right,
                    'x0': x0,
                    'x1': x1,
                    'top': top,
                    'sp': sp,
                    'is_sys_start': abs(left - x_start) < 2.0,
                })
                crops.append(crop)

        if not measures:
            return page

        pres_probs = presence_model.predict(crops)
        by_sys = {}
        for m, p_pres in zip(measures, pres_probs):
            p_pres = float(p_pres)
            if p_pres < PRESENCE_TRIGGER:
                continue
            scan_x0 = _skip_system_start_prefix(gray, m['x0'], m['x1'], m['top'], m['sp'], m['is_sys_start'])
            hyps, _ = _extract_numeral_candidates(gray, scan_x0, m['x1'], m['top'], m['sp'], [], digit_model, use_clutter_guard=False)
            if not (hyps and hyps[0][1] >= SUGGEST_PROB):
                # Retry once with 3x3 morphological closing to bridge faint broken antique strokes (e.g. broken '5')
                hyps2, _ = _extract_numeral_candidates(gray, scan_x0, m['x1'], m['top'], m['sp'], [], digit_model, use_clutter_guard=False, morph_close=True)
                if hyps2 and (not hyps or hyps2[0][1] > hyps[0][1]):
                    hyps = hyps2
            det = None
            if hyps and hyps[0][1] >= SUGGEST_PROB:
                cand_c, digit_p = hyps[0]
                comb_p = p_pres * digit_p
                alt = None
                if len(hyps) > 1 and hyps[1][1] >= 0.10:
                    alt = [int(hyps[1][0]), round(float(p_pres * hyps[1][1]), 4)]
                det = {
                    'bar_idx': m['bar_idx'],
                    'x0': round(m['left'], 1),
                    'x1': round(m['right'], 1),
                    'count': int(cand_c),
                    'p': round(float(comb_p), 4),
                    'kind': 'cnn',
                    'alt': alt,
                }
            elif p_pres >= PRESENCE_TACET_PROB:
                det = {
                    'bar_idx': m['bar_idx'],
                    'x0': round(m['left'], 1),
                    'x1': round(m['right'], 1),
                    'count': 0,
                    'p': round(float(p_pres), 4),
                    'kind': 'tacet',
                    'alt': None,
                }
            if det is not None:
                by_sys.setdefault(m['s_idx'], (m['edges'], []))[1].append(det)

        for s_idx, (edges, detections) in by_sys.items():
            if not detections:
                continue
            staff, bars = cxs[s_idx], bxs[s_idx]
            mmr_entries = []
            for det in detections:
                auto = bool(auto_apply and det['count'] >= 2 and det['p'] >= AUTO_APPLY_PROB)
                if auto:
                    apply_rest_splits_to_system(staff, bars, det['x0'], det['x1'], det['count'])
                entry = {
                    'x0': det['x0'],
                    'x1': det['x1'],
                    'c': det['count'],
                    'p': det['p'],
                    'k': det['kind'],
                    'auto': 1 if auto else 0,
                }
                if det['alt']:
                    entry['alt'] = det['alt']
                mmr_entries.append(entry)
            if signals[s_idx] is None:
                signals[s_idx] = {'t': 0.534, 'sp': round((edges[0][1] - edges[0][0]) / 4.0, 2),
                                  'gap': 0, 'trim': 0, 'divisi': 0, 'acc': [], 'rej': [], 'nms': []}
            signals[s_idx]['mmr'] = mmr_entries
        return page

    # Fallback geometry-only Stage 1 when no presence_model is supplied
    for s_idx, (staff, bars) in enumerate(zip(cxs, bxs)):
        edges = _staff_edges(staff)
        if edges is None or len(bars) < 2 or not staff.get('xs'):
            continue
        x_start = float(staff['xs']['x1'])
        x_end = float(staff['xs']['x2'])
        orig_bars = list(bars)
        detections = []

        for b_idx in range(len(orig_bars) - 1):
            left_raw, right_raw = orig_bars[b_idx], orig_bars[b_idx + 1]
            if left_raw < 0 or right_raw < 0:
                continue
            left, right = float(left_raw), float(right_raw)
            if right - left < 4:
                continue

            r = float(np.clip((0.5 * (left + right) - x_start) / max(1.0, x_end - x_start), 0.0, 1.0))
            est_top = ((1.0 - r) * edges[0][0] + r * edges[1][0]) * scale
            est_bot = ((1.0 - r) * edges[0][1] + r * edges[1][1]) * scale
            sp0 = (est_bot - est_top) / 4.0
            inset = max(4, int(round(0.28 * sp0)))
            x0 = max(0, int(round(left * scale)) + inset)
            x1 = min(gray.shape[1], int(round(right * scale)) - inset)
            if x1 - x0 < int(1.2 * sp0):
                continue

            top, bot, sp = _refine_local_staff(gray, x0, x1, est_top, est_bot)
            is_sys_start = abs(left - x_start) < 2.0
            sym_kind, scan_x0, block_xs = _detect_interior_symbol(gray, x0, x1, top, bot, sp, is_sys_start)
            if sym_kind is None:
                continue

            hyps, cluttered = _extract_numeral_candidates(gray, scan_x0, x1, top, sp, block_xs, digit_model, use_clutter_guard=True)
            if cluttered:
                continue

            base_kind = 'hbar' if sym_kind in ('hbar', 'hbar_strong') else sym_kind
            if hyps and hyps[0][1] >= SUGGEST_PROB:
                cand_c, cand_p = hyps[0]
                if base_kind == 'block' and cand_c > 12:
                    continue
                alt = None
                if len(hyps) > 1 and hyps[1][1] >= 0.10:
                    alt = [int(hyps[1][0]), round(float(hyps[1][1]), 4)]
                detections.append({
                    'bar_idx': b_idx,
                    'x0': round(left, 1),
                    'x1': round(right, 1),
                    'count': int(cand_c),
                    'p': round(float(cand_p), 4),
                    'kind': base_kind,
                    'alt': alt,
                })
            elif sym_kind == 'hbar_strong':
                detections.append({
                    'bar_idx': b_idx,
                    'x0': round(left, 1),
                    'x1': round(right, 1),
                    'count': 0,
                    'p': 0.0,
                    'kind': 'tacet',
                    'alt': None,
                })

        detections = _suppress_consecutive_counters(detections)
        if not detections:
            continue

        mmr_entries = []
        for det in detections:
            auto = bool(auto_apply and det['count'] >= 2 and det['p'] >= AUTO_APPLY_PROB)
            if auto:
                apply_rest_splits_to_system(staff, bars, det['x0'], det['x1'], det['count'])
            entry = {
                'x0': det['x0'],
                'x1': det['x1'],
                'c': det['count'],
                'p': det['p'],
                'k': det['kind'],
                'auto': 1 if auto else 0,
            }
            if det['alt']:
                entry['alt'] = det['alt']
            mmr_entries.append(entry)

        if signals[s_idx] is None:
            signals[s_idx] = {'t': 0.534, 'sp': round((edges[0][1] - edges[0][0]) / 4.0, 2),
                              'gap': 0, 'trim': 0, 'divisi': 0, 'acc': [], 'rej': [], 'nms': []}
        signals[s_idx]['mmr'] = mmr_entries

    return page


def benchmark_part(name, pdf_path, metrics_path, digit_model, presence_model=None):
    import fitz
    import multimeasure_rest_cnn as mmr

    t0 = time.time()
    metrics = json.loads(Path(metrics_path).read_text())
    mw = float(metrics[0])
    doc = fitz.open(pdf_path)

    exact = ex_2_4 = ex_5_9 = ex_10p = wrong = miss = tacet_hit = fp = 0
    n_rests = n_2_4 = n_5_9 = n_10p = n_norm = 0
    auto_ok = auto_err = review_cards = tacet_cards = 0

    for pno in range(1, len(metrics)):
        page = metrics[pno]
        if not isinstance(page, dict):
            continue
        pm = doc[pno - 1].get_pixmap(
            matrix=fitz.Matrix(2000 / doc[pno - 1].rect.width, 2000 / doc[pno - 1].rect.width),
            colorspace=fitz.csGRAY,
        )
        gray = np.frombuffer(pm.samples, np.uint8).reshape(pm.height, pm.width)

        gt_by_staff = []
        clean_page = {'cxs': [], 'bxs': [], 'reviewSignals': []}
        for staff, bars in zip(page.get('cxs') or [], page.get('bxs') or []):
            gt_spans = list(mmr.printed_spans(bars, staff.get('restSplitXs', [])))
            gt_by_staff.append(gt_spans)
            marked = {round(abs(x), 4) for x in staff.get('restSplitXs', [])}
            printed_bars = [b for i, b in enumerate(bars)
                            if i == 0 or i == len(bars) - 1 or round(abs(b), 4) not in marked]
            staff_copy = {k: v for k, v in staff.items() if k != 'restSplitXs'}
            clean_page['cxs'].append(staff_copy)
            clean_page['bxs'].append(printed_bars)
            clean_page['reviewSignals'].append(None)

        detect_page_multimeasure_rests(gray, clean_page, mw, digit_model, auto_apply=True, presence_model=presence_model)

        for s_idx, gt_spans in enumerate(gt_by_staff):
            if _staff_edges(clean_page['cxs'][s_idx]) is None:
                continue
            sig = clean_page['reviewSignals'][s_idx] or {}
            preds = sig.get('mmr') or []
            for left, right, gt_c in gt_spans:
                match = next((m for m in preds if abs(m['x0'] - left) <= 2 and abs(m['x1'] - right) <= 2), None)
                pred_c = match['c'] if (match and match['c'] >= 2) else 1
                is_tacet = bool(match and match['k'] == 'tacet')
                if match:
                    if is_tacet:
                        tacet_cards += 1
                    elif not match['auto'] or match['p'] < REVIEW_BELOW_PROB:
                        review_cards += 1
                if gt_c > 1:
                    n_rests += 1
                    if 2 <= gt_c <= 4:
                        n_2_4 += 1
                    elif 5 <= gt_c <= 9:
                        n_5_9 += 1
                    else:
                        n_10p += 1
                    if pred_c == gt_c:
                        exact += 1
                        if 2 <= gt_c <= 4:
                            ex_2_4 += 1
                        elif 5 <= gt_c <= 9:
                            ex_5_9 += 1
                        else:
                            ex_10p += 1
                        if match and match['auto']:
                            auto_ok += 1
                    elif is_tacet:
                        tacet_hit += 1
                    elif pred_c == 1:
                        miss += 1
                    else:
                        wrong += 1
                        if match and match['auto']:
                            auto_err += 1
                else:
                    n_norm += 1
                    if pred_c > 1 or is_tacet:
                        fp += 1
                        if match and match['auto']:
                            auto_err += 1
    doc.close()
    res = {
        'name': name, 'sec': time.time() - t0, 'exact': exact, 'n_rests': n_rests,
        'ex_2_4': ex_2_4, 'n_2_4': n_2_4, 'ex_5_9': ex_5_9, 'n_5_9': n_5_9, 'ex_10p': ex_10p, 'n_10p': n_10p,
        'wrong': wrong, 'tacet_hit': tacet_hit, 'miss': miss, 'fp': fp, 'n_norm': n_norm,
        'auto_ok': auto_ok, 'auto_err': auto_err, 'review_cards': review_cards, 'tacet_cards': tacet_cards,
    }
    print(f'=== {name} ({res["sec"]:.2f}s) ===')
    print(f'  ALL rests : {exact}/{n_rests} ({100 * exact / max(1, n_rests):.1f}%) exact | tacet_flagged={tacet_hit} | wrong={wrong} | missed={miss}')
    print(f'  2-4 bars  : {ex_2_4}/{n_2_4} ({100 * ex_2_4 / max(1, n_2_4):.1f}%) | 5-9: {ex_5_9}/{n_5_9} ({100 * ex_5_9 / max(1, n_5_9):.1f}%) | 10+: {ex_10p}/{n_10p} ({100 * ex_10p / max(1, n_10p):.1f}%)')
    print(f'  Normal FP : {fp}/{n_norm} ({100 * fp / max(1, n_norm):.2f}%) | Auto-fill: {auto_ok} exact, {auto_err} auto-err | review={review_cards}, tacet={tacet_cards}')
    return res


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--model', type=Path, default=Path(__file__).resolve().parents[1] / 'synpdf_182/models/rest-digit-cnn.onnx')
    parser.add_argument('--presence-model', type=Path, default=Path(__file__).resolve().parents[1] / 'synpdf_182/models/mmr-presence-cnn.onnx')
    parser.add_argument('--pdf', type=Path, required=True)
    parser.add_argument('--metrics', type=Path, required=True)
    parser.add_argument('--name', default='part')
    args = parser.parse_args()
    digit_model = RestDigitOnnx(args.model)
    presence_model = RestPresenceOnnx(args.presence_model) if args.presence_model and args.presence_model.is_file() else None
    benchmark_part(args.name, args.pdf, args.metrics, digit_model, presence_model=presence_model)


if __name__ == '__main__':
    main()
