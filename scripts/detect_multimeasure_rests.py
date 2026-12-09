#!/usr/bin/env python3
"""Detect multimeasure rests at 2000px using staff-interior geometry + ONNX digit CNN.

Runs with only NumPy, OpenCV, and ONNX Runtime (no TensorFlow required).
Used by the background queue worker (scan-pdf-barlines.py) to auto-fill
high-confidence restSplitXs and emit Exception Review signals for borderline
or unreadable/TACET multimeasure rests.
"""

import argparse
import json
import math
import time
from pathlib import Path

import cv2
import numpy as np


AUTO_APPLY_PROB = 0.85
SUGGEST_PROB = 0.50
REVIEW_BELOW_PROB = 0.96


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


def _detect_interior_symbol(gray, x0, x1, top, bot, sp, is_sys_start):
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

    # 1. Horizontal H-bar centered on line 2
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

    # 2. Diagonal/slanted H-bar (common in antique Breitkopf/Peters editions: thick bar sloping across s1..s2)
    diag_y0 = max(0, int(round(top + 1.15 * sp)))
    diag_y1 = min(gray.shape[0], max(diag_y0 + 1, int(round(top + 2.85 * sp))))
    mid_patch = (gray[diag_y0:diag_y1, scan_x0:x1] < 165).astype(np.uint8)
    # Remove horizontal staff line pixels at line 2
    l2_row = int(round(top + 2.0 * sp)) - diag_y0
    mid_no_l2 = mid_patch.copy()
    if 0 <= l2_row < mid_no_l2.shape[0]:
        mid_no_l2[max(0, l2_row - 1):min(mid_no_l2.shape[0], l2_row + 2), :] = 0
    n_c, _, c_stats, _ = cv2.connectedComponentsWithStats(mid_patch, connectivity=8)
    for lbl in range(1, n_c):
        cx, cy, cw, ch, area = c_stats[lbl]
        if cw >= 1.8 * sp and ch >= 0.9 * sp and 0.18 <= area / max(1, cw * ch) <= 0.65:
            # Verify diagonal slope: left half ink center vs right half ink center differ vertically
            sub = mid_patch[cy:cy + ch, cx:cx + cw]
            ly = np.where(sub[:, :cw // 3] > 0)[0]
            ry = np.where(sub[:, 2 * cw // 3:] > 0)[0]
            if len(ly) > 5 and len(ry) > 5 and abs(float(ly.mean()) - float(ry.mean())) >= 0.45 * sp:
                return 'diag_bar', scan_x0, [scan_x0 + cx + 0.5 * cw]

    # 3. Breitkopf/Boosey vertical rest blocks (2-bar or 4-bar)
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


def _extract_numeral_candidates(gray, scan_x0, x1, top, sp, block_xs, digit_model):
    y0 = max(0, int(round(top - 3.3 * sp)))
    y1 = max(y0 + 5, int(round(top - 0.10 * sp)))
    if y1 <= y0 + 4 or x1 <= scan_x0 + 4:
        return [], False
    band = gray[y0:y1, scan_x0:x1]
    bw = (band < 165).astype(np.uint8)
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
    for lbl in range(1, num_labels):
        bx, by, w, h, area = stats[lbl]
        if by <= 0 or bx <= 0 or bx + w >= bw_w:
            continue
        if h < 0.72 * sp or h > 2.4 * sp or w < 0.15 * sp or w > 1.7 * sp or area < 0.11 * sp * sp:
            continue
        if bh - (by + h) > 1.5 * sp:
            continue
        cx, cy = bx + 0.5 * w, by + 0.5 * h
        if any(xa <= cx <= xb and ya <= cy <= yb for xa, ya, xb, yb in boxes):
            continue
        sub = band[by:by + h, bx:bx + w].copy()
        sub[labels[by:by + h, bx:bx + w] != lbl] = 255
        cands.append({'x': bx, 'y': by, 'w': w, 'h': h, 'by_bot': by + h, 'blob': normalize_digit_blob(sub)})

    if not cands:
        clutter_frac = float(near_top_ink.sum()) / max(1, bw_w)
        return [], clutter_frac > 0.35

    probs = digit_model.predict([c['blob'] for c in cands])
    digit_blobs = []
    for c, pr in zip(cands, probs):
        p_nondig = float(pr[10])
        if p_nondig > 0.65:
            continue
        order = np.argsort(pr[:10])[::-1]
        c['top2'] = [(int(order[0]), float(pr[order[0]])), (int(order[1]), float(pr[order[1]]))]
        c['p_digit'] = 1.0 - p_nondig
        digit_blobs.append(c)

    if not digit_blobs:
        clutter_frac = float(near_top_ink.sum()) / max(1, bw_w)
        return [], clutter_frac > 0.35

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


def detect_page_multimeasure_rests(gray, page, metric_width, digit_model, auto_apply=True):
    """Detect multimeasure rests on one scanned page.

    Mutates page['bxs'], page['cxs'][s]['restSplitXs'] (for high-confidence rests when
    auto_apply=True), and attaches compact entries to page['reviewSignals'][s]['mmr'].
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

    for s_idx, (staff, bars) in enumerate(zip(cxs, bxs)):
        edges = _staff_edges(staff)
        if edges is None or len(bars) < 2:
            continue
        x_start = float(staff['xs']['x1'])
        x_end = float(staff['xs']['x2'])
        # Work on the original printed barlines before inserting virtual splits
        orig_bars = list(bars)
        detections = []

        for b_idx in range(len(orig_bars) - 1):
            left_raw, right_raw = orig_bars[b_idx], orig_bars[b_idx + 1]
            # Skip signed continuation segments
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

            hyps, cluttered = _extract_numeral_candidates(gray, scan_x0, x1, top, sp, block_xs, digit_model)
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
                # Strong H-bar with no readable digits above -> likely TACET or smudged numeral!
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
            signals[s_idx] = {'t': 0.394, 'sp': round((edges[0][1] - edges[0][0]) / 4.0, 2),
                              'gap': 0, 'trim': 0, 'divisi': 0, 'acc': [], 'rej': [], 'nms': []}
        signals[s_idx]['mmr'] = mmr_entries

    return page


def benchmark_part(name, pdf_path, metrics_path, digit_model):
    import fitz
    import multimeasure_rest_cnn as mmr

    t0 = time.time()
    metrics = json.loads(Path(metrics_path).read_text())
    mw = float(metrics[0])
    doc = fitz.open(pdf_path)

    exact = ex_2_4 = ex_5_9 = ex_10p = wrong = miss = fp = 0
    n_rests = n_2_4 = n_5_9 = n_10p = n_norm = 0
    auto_ok = auto_err = review_cards = tacet_cards = 0

    for pno in range(1, len(metrics)):
        page = metrics[pno]
        if not page:
            continue
        pm = doc[pno - 1].get_pixmap(
            matrix=fitz.Matrix(2000 / doc[pno - 1].rect.width, 2000 / doc[pno - 1].rect.width),
            colorspace=fitz.csGRAY,
        )
        gray = np.frombuffer(pm.samples, np.uint8).reshape(pm.height, pm.width)

        # Strip ground-truth rest splits from a working copy so the detector runs on raw printed barlines
        gt_by_staff = []
        clean_page = {'cxs': [], 'bxs': [], 'reviewSignals': []}
        for staff, bars in zip(page['cxs'], page['bxs']):
            gt_spans = list(mmr.printed_spans(bars, staff.get('restSplitXs', [])))
            gt_by_staff.append(gt_spans)
            marked = {round(abs(x), 4) for x in staff.get('restSplitXs', [])}
            printed_bars = [b for i, b in enumerate(bars)
                            if i == 0 or i == len(bars) - 1 or round(abs(b), 4) not in marked]
            staff_copy = {k: v for k, v in staff.items() if k != 'restSplitXs'}
            clean_page['cxs'].append(staff_copy)
            clean_page['bxs'].append(printed_bars)
            clean_page['reviewSignals'].append(None)

        detect_page_multimeasure_rests(gray, clean_page, mw, digit_model, auto_apply=True)

        for s_idx, gt_spans in enumerate(gt_by_staff):
            if _staff_edges(clean_page['cxs'][s_idx]) is None:
                continue
            sig = clean_page['reviewSignals'][s_idx] or {}
            preds = sig.get('mmr') or []
            for left, right, gt_c in gt_spans:
                match = next((m for m in preds if abs(m['x0'] - left) <= 2 and abs(m['x1'] - right) <= 2), None)
                pred_c = match['c'] if (match and match['c'] >= 2) else 1
                if match:
                    if match['k'] == 'tacet':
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
                    elif pred_c == 1:
                        miss += 1
                    else:
                        wrong += 1
                        if match and match['auto']:
                            auto_err += 1
                else:
                    n_norm += 1
                    if pred_c > 1:
                        fp += 1
                        if match and match['auto']:
                            auto_err += 1
    doc.close()
    print(f'=== {name} ({time.time() - t0:.2f}s) ===')
    print(f'  ALL rests : {exact}/{n_rests} ({100 * exact / max(1, n_rests):.1f}%) exact | wrong={wrong} | missed={miss}')
    print(f'  2-4 bars  : {ex_2_4}/{n_2_4} ({100 * ex_2_4 / max(1, n_2_4):.1f}%)')
    print(f'  5-9 bars  : {ex_5_9}/{n_5_9} ({100 * ex_5_9 / max(1, n_5_9):.1f}%)')
    print(f'  10+ bars  : {ex_10p}/{n_10p} ({100 * ex_10p / max(1, n_10p):.1f}%)')
    print(f'  Normal FP : {fp}/{n_norm} ({100 * fp / max(1, n_norm):.2f}%)')
    print(f'  Auto-fill : {auto_ok} exact, {auto_err} auto-errors | review_cards={review_cards}, tacet_cards={tacet_cards}')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--model', type=Path, default=Path(__file__).resolve().parents[1] / 'synpdf_182/models/rest-digit-cnn.onnx')
    parser.add_argument('--pdf', type=Path, required=True)
    parser.add_argument('--metrics', type=Path, required=True)
    parser.add_argument('--name', default='part')
    args = parser.parse_args()
    digit_model = RestDigitOnnx(args.model)
    benchmark_part(args.name, args.pdf, args.metrics, digit_model)


if __name__ == '__main__':
    main()
