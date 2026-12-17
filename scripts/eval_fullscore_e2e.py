#!/usr/bin/env python3
"""End-to-end evaluation of the 2-stage Full-Score & Chamber-Score ONNX pipeline
(Stage 0 comb staff finder -> Stage 1 fullscore-break-cnn.onnx -> Stage 2 Viterbi DP + fullscore-barline-cnn.onnx + NMS)
on completely UNSEEN test scores from artifacts/fullscore-cnn-20261216/dataset_summary.json.
"""

import argparse
import json
from pathlib import Path
import random
import sys
import time

import fitz
import numpy as np
import onnxruntime as ort

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from fullscore_cnn_common import (
    apply_gap_spine_gate,
    discover_fullscore_staves,
    estimate_staves_slope,
    extract_break_crop,
    extract_fullscore_barline_patch,
    find_open_staff_end_boundary,
    measure_gap_spine,
    propose_fullscore_barline_candidates,
)


def run_e2e_on_page(gray, break_sess, break_th, bar_sess, bar_th):
    t0 = time.time()
    staves = discover_fullscore_staves(gray)
    if not staves:
        return [], [], (time.time() - t0) * 1000.0

    # Stage 1: system grouping
    if len(staves) == 1:
        groups = [staves]
    else:
        crops, valid_idx = [], []
        for i in range(len(staves) - 1):
            c = extract_break_crop(gray, staves[i], staves[i + 1])
            if c is not None:
                crops.append(c)
                valid_idx.append(i)
        probs = np.full(len(staves) - 1, 1.0, dtype=np.float32)
        if crops:
            x_in = np.stack(crops, axis=0)[..., None].astype(np.float32)
            out = break_sess.run(None, {break_sess.get_inputs()[0].name: x_in})[0].reshape(-1)
            for k, idx in enumerate(valid_idx):
                probs[idx] = float(out[k])
        slope = estimate_staves_slope(staves)
        for i in range(len(staves) - 1):
            ls, rs, ms = measure_gap_spine(gray, staves[i], staves[i + 1], slope)
            probs[i] = apply_gap_spine_gate(float(probs[i]), ls, rs, ms)
        groups = []
        cur = [staves[0]]
        for i in range(len(staves) - 1):
            if probs[i] >= break_th:
                cur.append(staves[i + 1])
            else:
                groups.append(cur)
                cur = [staves[i + 1]]
        groups.append(cur)

    # Stage 2: candidates + barline CNN + NMS
    all_patches = []
    plans = []
    for grp in groups:
        bounds, cands = propose_fullscore_barline_candidates(gray, grp, max_candidates=64)
        if not bounds:
            continue
        start = len(all_patches)
        valid_cands = []
        for c in cands:
            p = extract_fullscore_barline_patch(gray, grp, c)
            if p is not None:
                all_patches.append(p)
                valid_cands.append(c)
        plans.append((grp, bounds, valid_cands, start, len(valid_cands)))

    all_probs = None
    if all_patches:
        x_bar = np.stack(all_patches, axis=0).astype(np.float32)
        all_probs = bar_sess.run(None, {bar_sess.get_inputs()[0].name: x_bar})[0].reshape(-1)

    pred_systems = []
    pred_bars = []
    for grp, bounds, valid_cands, start, cnt in plans:
        sp = bounds["sp"]
        x_left = round(bounds["x1"])
        x_right = round(bounds["x2"])
        min_gap = max(4.0, round(1.8 * sp))
        border_margin = max(4.0, round(1.4 * sp))
        scored = []
        for j in range(cnt):
            prob = float(all_probs[start + j]) if all_probs is not None else 0.0
            cx = round(valid_cands[j]["x"])
            if prob >= bar_th and cx > x_left + border_margin and cx < x_right - border_margin:
                scored.append((cx, prob))
        scored.sort(key=lambda t: -t[1])
        acc = []
        for cx, prob in scored:
            if any(abs(cx - ax) < min_gap for ax, _ in acc):
                continue
            acc.append((cx, prob))
        acc.sort(key=lambda t: t[0])
        acc_xs = [ax for ax, _ in acc]
        trim_x = find_open_staff_end_boundary(gray, grp, bounds, acc_xs)
        if trim_x is not None:
            bounds["x2"] = trim_x
            acc_xs = [ax for ax in acc_xs if ax < trim_x - min_gap * 0.5]
        pred_systems.append((bounds["y_top"], bounds["y_bot"], bounds["x1"], bounds["x2"], sp))
        pred_bars.append(acc_xs)

    return pred_systems, pred_bars, (time.time() - t0) * 1000.0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--pages-per-score", type=int, default=6)
    ap.add_argument("--seed", type=int, default=12345)
    ap.add_argument("--bar-th", type=float, default=None)
    args = ap.parse_args()

    models_dir = ROOT / "synpdf_182/models"
    break_meta = json.loads((models_dir / "fullscore-break-cnn.onnx.json").read_text())
    bar_meta = json.loads((models_dir / "fullscore-barline-cnn.onnx.json").read_text())
    break_th = float(break_meta["crop_config"]["threshold"])
    bar_th = args.bar_th if args.bar_th is not None else float(bar_meta["crop_config"]["threshold"])

    break_sess = ort.InferenceSession(str(models_dir / "fullscore-break-cnn.onnx"), providers=["CPUExecutionProvider"])
    bar_sess = ort.InferenceSession(str(models_dir / "fullscore-barline-cnn.onnx"), providers=["CPUExecutionProvider"])

    ds = json.loads((ROOT / "artifacts/fullscore-cnn-20261216/dataset_summary.json").read_text())
    test_srcs = [s for s in ds["sources"] if s["split"] == "test"]
    rng = random.Random(args.seed)

    tot_pages = 0
    exact_sys_pages = 0
    tot_gt_sys = 0
    matched_sys = 0
    tot_tp = tot_fp = tot_fn = 0
    times = []

    print(f"Evaluating E2E ONNX pipeline on {len(test_srcs)} UNSEEN test scores (break_th={break_th}, bar_th={bar_th}):", flush=True)
    for src in test_srcs:
        arr = json.loads(Path(src["metric"]).read_text())
        mw = float(arr[0])
        valid_pgs = [
            pg1 for pg1 in range(1, len(arr))
            if isinstance(arr[pg1], dict) and len(arr[pg1].get("cxs") or []) > 0
            and all(isinstance(b, list) and 2 <= len(b) <= 35 for b in arr[pg1].get("bxs") or [])
        ]
        if not valid_pgs:
            continue
        chosen = sorted(rng.sample(valid_pgs, min(args.pages_per_score, len(valid_pgs))))
        doc = fitz.open(src["pdf"])
        s_tp = s_fp = s_fn = s_sys_ok = s_sys_tot = 0
        for pg1 in chosen:
            page = doc[pg1 - 1]
            imgs = page.get_images(full=True)
            img_w = max((im[2] for im in imgs), default=0)
            target_w = min(2400, img_w) if img_w >= 1000 else 2000
            pix = page.get_pixmap(matrix=fitz.Matrix(target_w / page.rect.width, target_w / page.rect.width), colorspace=fitz.csGRAY, alpha=False)
            gray = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width)
            scale = pix.width / mw

            pred_sys, pred_bars, ms = run_e2e_on_page(gray, break_sess, break_th, bar_sess, bar_th)
            times.append(ms)
            tot_pages += 1

            gt_cxs = arr[pg1]["cxs"]
            gt_bxs = arr[pg1]["bxs"]
            if len(pred_sys) == len(gt_cxs):
                exact_sys_pages += 1

            # Match each GT system by max vertical IoU
            for cx, bx in zip(gt_cxs, gt_bxs):
                s_sys_tot += 1
                tot_gt_sys += 1
                gt0, gt1 = float(cx["cs"][0]) * scale, float(cx["cs"][-1]) * scale
                best_j, best_iou = -1, 0.0
                for j, (pt0, pt1, _, _, _) in enumerate(pred_sys):
                    inter = max(0.0, min(gt1, pt1) - max(gt0, pt0))
                    union = max(1.0, max(gt1, pt1) - min(gt0, pt0))
                    iou = inter / union
                    if iou > best_iou:
                        best_iou = iou
                        best_j = j
                if best_j < 0 or best_iou < 0.65:
                    s_fn += max(0, len(bx) - 2)
                    tot_fn += max(0, len(bx) - 2)
                    continue
                s_sys_ok += 1
                matched_sys += 1
                sp = pred_sys[best_j][4]
                tol = max(14.0, 1.5 * sp)
                gt_int = [abs(float(x)) * scale for x in bx[1:-1]]
                pr_int = pred_bars[best_j]
                used_p = set()
                for gx in gt_int:
                    best_k, best_d = -1, 1e9
                    for k, px in enumerate(pr_int):
                        if k in used_p:
                            continue
                        d = abs(px - gx)
                        if d <= tol and d < best_d:
                            best_d, best_k = d, k
                    if best_k >= 0:
                        used_p.add(best_k)
                        s_tp += 1
                        tot_tp += 1
                    else:
                        s_fn += 1
                        tot_fn += 1
                fp = len(pr_int) - len(used_p)
                s_fp += fp
                tot_fp += fp
        doc.close()
        rec = 100.0 * s_tp / max(1, s_tp + s_fn)
        prec = 100.0 * s_tp / max(1, s_tp + s_fp)
        f1 = 2 * prec * rec / max(1e-6, prec + rec)
        print(f"  {src['source_id']:8s} (id={src['instrument_id']:2d}) sys={s_sys_ok:2d}/{s_sys_tot:2d} "
              f"bars TP={s_tp:3d} FP={s_fp:2d} FN={s_fn:2d} | Rec={rec:6.2f}% Prec={prec:6.2f}% F1={f1:6.2f}% | {src['name'][:32]}",
              flush=True)

    rec = 100.0 * tot_tp / max(1, tot_tp + tot_fn)
    prec = 100.0 * tot_tp / max(1, tot_tp + tot_fp)
    f1 = 2 * prec * rec / max(1e-6, prec + rec)
    print("\n=== UNSEEN 26-SCORE E2E SUMMARY ===")
    print(f"Pages: {tot_pages} (exact system-count match: {exact_sys_pages}/{tot_pages} = {100.0*exact_sys_pages/max(1,tot_pages):.2f}%)")
    print(f"Matched Systems (IoU>=0.65): {matched_sys}/{tot_gt_sys} = {100.0*matched_sys/max(1,tot_gt_sys):.2f}%")
    print(f"Barlines: TP={tot_tp}, FP={tot_fp}, FN={tot_fn} | Recall={rec:.2f}%, Precision={prec:.2f}%, F1={f1:.2f}%")
    print(f"Median E2E page time (Python CPU): {np.median(times):.0f} ms")


if __name__ == "__main__":
    main()
