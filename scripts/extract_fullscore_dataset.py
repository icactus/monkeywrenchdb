#!/usr/bin/env python3
"""Extract piece-isolated Full-Score & Chamber-Score datasets for:
  1. Stage-1 System-Break CNN (96x64x1 uint8 -> float32 [0, 1])
  2. Stage-2 Seam-Aligned Barline CNN (128x32x3 uint8 -> float32 [0, 1])

Covers all full score & chamber score instrument IDs:
  39 (Orchestra Full Score), 48 (Choral Score), 81 (String Quartet),
  82 (Opera Full Score), 84 (Manuscript Orchestra Score), 85 (Piano Trio),
  88 (String Quintet), 89 (Clarinet Quintet), 90 (Piano Quintet), 91 (Piano Quartet).
"""

import argparse
from concurrent.futures import ProcessPoolExecutor, as_completed
import hashlib
import json
from pathlib import Path
import random
import sys
import time

import fitz
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from fullscore_cnn_common import (
    BREAK_H,
    BREAK_W,
    FS_BAR_C,
    FS_BAR_H,
    FS_BAR_W,
    discover_fullscore_staves,
    extract_break_crop,
    extract_fullscore_barline_patch,
    propose_fullscore_barline_candidates,
)

SCORE_IDS = {39, 48, 81, 82, 84, 85, 88, 89, 90, 91}
OUT_DIR_DEFAULT = ROOT / "artifacts/fullscore-cnn-20261216"


def discover_score_sources():
    """Find all unique full & chamber score sources with verified local PDFs and page-matched metrics."""
    by_piece = {}
    for p in sorted((ROOT / "data/library/pieces").glob("*.json"), key=lambda x: x.stat().st_mtime):
        try:
            d = json.loads(p.read_text())
        except Exception:
            continue
        pid = d.get("piece_id")
        if pid is not None:
            by_piece[int(pid)] = d

    sources = []
    seen_pdfs = set()
    for pid, d in sorted(by_piece.items()):
        for pt in (d.get("parts") or []):
            iid = pt.get("instrument_id")
            if iid not in SCORE_IDS:
                continue
            mid = pt.get("metric_arr_id")
            pdf_path = ROOT / "pdfs" / (pt.get("pdf_file") or f"{pid}-{iid}.pdf")
            mpath = ROOT / (pt.get("metric_url") or "")
            if not mpath.is_file():
                mpath = ROOT / f"data/metrics/{mid}.json"
            if not (pdf_path.is_file() and mpath.is_file()):
                continue
            key = str(pdf_path.resolve())
            if key in seen_pdfs:
                continue
            seen_pdfs.add(key)
            try:
                arr = json.loads(mpath.read_text())
                if not isinstance(arr, list) or len(arr) < 2 or float(arr[0]) <= 0:
                    continue
                doc = fitz.open(str(pdf_path))
                n_pdf = len(doc)
                doc.close()
            except Exception:
                continue
            if n_pdf != len(arr) - 1:
                continue
            sources.append({
                "source_id": f"{pid}-{iid}",
                "piece_id": int(pid),
                "instrument_id": int(iid),
                "metric_id": int(mid) if mid is not None else -1,
                "name": (d.get("piece_name") or "")[:60],
                "pdf": str(pdf_path),
                "metric": str(mpath),
                "num_pages": n_pdf,
            })
    return sources


def assign_piece_splits(sources):
    """Stratified piece-isolated split (train / val / test) so every score family is represented in all splits."""
    # Group sources by piece_id (all parts of a piece stay in the same split!)
    pieces = {}
    for s in sources:
        pid = s["piece_id"]
        pieces.setdefault(pid, []).append(s)

    # Bucket each piece by its rarest instrument type so chamber/choral/opera are stratified
    rarity = {85: 0, 88: 1, 89: 2, 90: 3, 91: 4, 48: 5, 82: 6, 81: 7, 39: 8, 84: 9}
    by_bucket = {}
    for pid, plist in pieces.items():
        b = min(rarity.get(x["instrument_id"], 99) for x in plist)
        by_bucket.setdefault(b, []).append(pid)

    piece_split = {}
    for b, pids in sorted(by_bucket.items()):
        # Deterministic shuffle per bucket via sha256
        pids_sorted = sorted(pids, key=lambda pid: hashlib.sha256(f"fs-split-20261216:{pid}".encode()).hexdigest())
        n = len(pids_sorted)
        if n == 1:
            piece_split[pids_sorted[0]] = "train"
        elif n == 2:
            piece_split[pids_sorted[0]] = "train"
            piece_split[pids_sorted[1]] = "test"
        else:
            n_test = max(1, int(round(n * 0.14)))
            n_val = max(1, int(round(n * 0.14)))
            for i, pid in enumerate(pids_sorted):
                if i < n_test:
                    piece_split[pid] = "test"
                elif i < n_test + n_val:
                    piece_split[pid] = "val"
                else:
                    piece_split[pid] = "train"

    for s in sources:
        s["split"] = piece_split[s["piece_id"]]
    return sources


def process_one_source(args):
    """Worker: extract Stage-1 break crops and Stage-2 barline patches from sampled pages of one score."""
    src, max_pages, seed = args
    rng = random.Random(seed + src["piece_id"] * 131 + src["instrument_id"])
    arr = json.loads(Path(src["metric"]).read_text())
    mw = float(arr[0])

    # Categorize pages: multi-system pages vs single-system pages
    multi_pgs = []
    single_pgs = []
    for pg1 in range(1, len(arr)):
        pg = arr[pg1]
        if not isinstance(pg, dict):
            continue
        cxs = pg.get("cxs") or []
        bxs = pg.get("bxs") or []
        if not cxs or len(cxs) != len(bxs):
            continue
        # Skip anomalous systems (>35 bars)
        if any((not isinstance(b, list) or len(b) < 2 or len(b) > 35) for b in bxs):
            continue
        if len(cxs) >= 2:
            multi_pgs.append(pg1)
        else:
            single_pgs.append(pg1)

    # Sample up to max_pages, prioritizing multi-system pages (at least 60% if available) so Stage-1 has rich breaks
    chosen = []
    if multi_pgs and single_pgs:
        n_multi = min(len(multi_pgs), max(1, int(round(max_pages * 0.65))))
        n_single = min(len(single_pgs), max_pages - n_multi)
        # If single_pgs was shorter than remaining budget, give budget back to multi_pgs
        n_multi = min(len(multi_pgs), max_pages - n_single)
        chosen.extend(rng.sample(multi_pgs, n_multi))
        chosen.extend(rng.sample(single_pgs, n_single))
    elif multi_pgs:
        chosen.extend(rng.sample(multi_pgs, min(len(multi_pgs), max_pages)))
    elif single_pgs:
        chosen.extend(rng.sample(single_pgs, min(len(single_pgs), max_pages)))
    chosen.sort()

    break_x = []
    break_y = []
    break_meta = []

    bar_x = []
    bar_y = []
    bar_meta = []

    stats = {
        "source_id": src["source_id"],
        "split": src["split"],
        "instrument_id": src["instrument_id"],
        "pages_sampled": len(chosen),
        "gt_systems": 0,
        "covered_systems": 0,
        "gt_barlines": 0,
        "cand_hits": 0,
        "break_pos": 0,
        "break_neg": 0,
        "bar_pos": 0,
        "bar_neg": 0,
    }

    doc = fitz.open(src["pdf"])
    try:
        for pg1 in chosen:
            page = doc[pg1 - 1]
            imgs = page.get_images(full=True)
            img_w = max((im[2] for im in imgs), default=0)
            # Match Edit Mode's adaptive resolution (capped at 2400 during extraction for speed while matching 2000px native)
            target_w = min(2400, img_w) if img_w >= 1000 else 2000
            zoom = target_w / page.rect.width
            pix = page.get_pixmap(matrix=fitz.Matrix(zoom, zoom), colorspace=fitz.csGRAY, alpha=False)
            gray = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width)

            staves = discover_fullscore_staves(gray)
            if len(staves) < 2:
                continue

            scale = pix.width / mw
            pg_data = arr[pg1]
            gt_cxs = pg_data["cxs"]
            gt_bxs = pg_data["bxs"]
            stats["gt_systems"] += len(gt_cxs)

            # Map each discovered staff to its GT system index (or -1 if outside)
            gt_spans = [(float(cx["cs"][0]) * scale, float(cx["cs"][-1]) * scale) for cx in gt_cxs]
            staff_sys = []
            for st in staves:
                ym = 0.5 * (st["ltop"] + st["lbot"] + st["rtop"] + st["rbot"]) * 0.5
                sp = st["sp"]
                best_si = -1
                for si, (gt0, gt1) in enumerate(gt_spans):
                    if ym >= gt0 - 1.5 * sp and ym <= gt1 + 1.5 * sp:
                        best_si = si
                        break
                staff_sys.append(best_si)

            # ---- Stage 1: Adjacent staff pairs for System-Break CNN ----
            # Collect all inter-system breaks (label=0) and intra-system pairs (label=1)
            intra_by_sys = {}
            for i in range(len(staves) - 1):
                si_a, si_b = staff_sys[i], staff_sys[i + 1]
                if si_a < 0 or si_b < 0:
                    continue
                if si_a == si_b:
                    gap = 0.5 * (staves[i + 1]["ltop"] + staves[i + 1]["rtop"]) - 0.5 * (staves[i]["lbot"] + staves[i]["rbot"])
                    intra_by_sys.setdefault(si_a, []).append((gap, i))
                elif si_b == si_a + 1:
                    crop = extract_break_crop(gray, staves[i], staves[i + 1])
                    if crop is not None:
                        break_x.append(np.clip(np.rint(crop * 255.0), 0, 255).astype(np.uint8))
                        break_y.append(0)  # 0 = system break (NOT same system)
                        break_meta.append((src["source_id"], src["instrument_id"], pg1, i))
                        stats["break_neg"] += 1

            # From each system's intra-system pairs, always take the 2 largest gaps (choir boundaries!) + up to 2 random
            for si, pairs in intra_by_sys.items():
                pairs_sorted = sorted(pairs, key=lambda t: -t[0])
                picked = [idx for _, idx in pairs_sorted[:2]]
                rest = [idx for _, idx in pairs_sorted[2:]]
                if rest:
                    picked.extend(rng.sample(rest, min(2, len(rest))))
                for idx in picked:
                    crop = extract_break_crop(gray, staves[idx], staves[idx + 1])
                    if crop is not None:
                        break_x.append(np.clip(np.rint(crop * 255.0), 0, 255).astype(np.uint8))
                        break_y.append(1)  # 1 = same system
                        break_meta.append((src["source_id"], src["instrument_id"], pg1, idx))
                        stats["break_pos"] += 1

            # ---- Stage 2: Barline patches per GT system ----
            for si, (cx, bx) in enumerate(zip(gt_cxs, gt_bxs)):
                sys_staves = [staves[i] for i in range(len(staves)) if staff_sys[i] == si]
                if len(sys_staves) < 2:
                    continue
                stats["covered_systems"] += 1
                bounds, cands = propose_fullscore_barline_candidates(gray, sys_staves)
                if not cands:
                    continue
                sp = bounds["sp"]
                gt_x1 = abs(float(bx[0])) * scale
                gt_x2 = abs(float(bx[-1])) * scale
                gt_int = [abs(float(x)) * scale for x in bx[1:-1]]
                stats["gt_barlines"] += len(gt_int)

                hit_tol = max(12.0, 1.4 * sp)
                for gx in gt_int:
                    if any(abs(c["x"] - gx) <= hit_tol for c in cands):
                        stats["cand_hits"] += 1

                pos_tol = max(10.0, 1.0 * sp)
                neg_tol = max(18.0, 1.8 * sp)
                border_tol = max(12.0, 1.4 * sp)

                # Separate positive and negative candidates; keep ALL positives + up to 14 hardest negatives per system
                # Match against the candidate's full tracked seam (top-to-bottom), not just median x,
                # so heavily skewed/wobbly scores where GT x was placed near top or bottom still label cleanly.
                sys_pos = []
                sys_neg = []
                for c in cands:
                    cx_pos = c["x"]
                    seam = c.get("seam_xs") or [cx_pos]
                    if abs(cx_pos - gt_x1) <= border_tol or abs(cx_pos - gt_x2) <= border_tol:
                        continue
                    dmin_med = min((abs(cx_pos - gx) for gx in gt_int), default=1e9)
                    dmin_seam = min((min(abs(sx - gx) for sx in seam) for gx in gt_int), default=1e9)
                    if dmin_med <= pos_tol or dmin_seam <= max(6.0, 0.7 * sp):
                        sys_pos.append(c)
                    elif dmin_med >= neg_tol and dmin_seam >= pos_tol:
                        sys_neg.append(c)

                # Keep all positives + top 12 highest-scoring (hardest!) negatives + up to 4 random negatives
                sys_neg.sort(key=lambda c: -c["score"])
                kept_neg = sys_neg[:12]
                if len(sys_neg) > 12:
                    kept_neg.extend(rng.sample(sys_neg[12:], min(4, len(sys_neg) - 12)))

                for lbl, clist in ((1, sys_pos), (0, kept_neg)):
                    for c in clist:
                        patch = extract_fullscore_barline_patch(gray, sys_staves, c)
                        if patch is None:
                            continue
                        bar_x.append(np.clip(np.rint(patch * 255.0), 0, 255).astype(np.uint8))
                        bar_y.append(lbl)
                        bar_meta.append((src["source_id"], src["instrument_id"], pg1, si, round(c["x"], 1), round(c["score"], 3)))
                        if lbl == 1:
                            stats["bar_pos"] += 1
                        else:
                            stats["bar_neg"] += 1
    finally:
        doc.close()

    return (
        src["split"],
        np.asarray(break_x, dtype=np.uint8) if break_x else np.zeros((0, BREAK_H, BREAK_W), dtype=np.uint8),
        np.asarray(break_y, dtype=np.uint8),
        break_meta,
        np.asarray(bar_x, dtype=np.uint8) if bar_x else np.zeros((0, FS_BAR_H, FS_BAR_W, FS_BAR_C), dtype=np.uint8),
        np.asarray(bar_y, dtype=np.uint8),
        bar_meta,
        stats,
    )


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out-dir", type=Path, default=OUT_DIR_DEFAULT)
    ap.add_argument("--max-pages-train", type=int, default=8)
    ap.add_argument("--max-pages-eval", type=int, default=10)
    ap.add_argument("--workers", type=int, default=8)
    ap.add_argument("--seed", type=int, default=20261216)
    args = ap.parse_args()

    t0 = time.time()
    args.out_dir.mkdir(parents=True, exist_ok=True)
    sources = assign_piece_splits(discover_score_sources())
    by_sp = {"train": [], "val": [], "test": []}
    for s in sources:
        by_sp[s["split"]].append(s)
    print(f"Discovered {len(sources)} clean scores: train={len(by_sp['train'])}, val={len(by_sp['val'])}, test={len(by_sp['test'])}", flush=True)

    jobs = []
    for s in sources:
        mp = args.max_pages_train if s["split"] == "train" else args.max_pages_eval
        jobs.append((s, mp, args.seed))

    agg = {
        sp: {"bx": [], "by": [], "bm": [], "px": [], "py": [], "pm": [], "stats": []}
        for sp in ("train", "val", "test")
    }

    done = 0
    with ProcessPoolExecutor(max_workers=args.workers) as ex:
        futs = [ex.submit(process_one_source, j) for j in jobs]
        for fut in as_completed(futs):
            done += 1
            sp, bx, by, bm, px, py, pm, st = fut.result()
            d = agg[sp]
            if len(by):
                d["bx"].append(bx)
                d["by"].append(by)
                d["bm"].extend(bm)
            if len(py):
                d["px"].append(px)
                d["py"].append(py)
                d["pm"].extend(pm)
            d["stats"].append(st)
            if done % 25 == 0 or done == len(jobs):
                print(f"  [{done}/{len(jobs)}] elapsed={time.time()-t0:.1f}s last={st['source_id']} ({sp}) "
                      f"hits={st['cand_hits']}/{st['gt_barlines']} brk={st['break_pos']}+/{st['break_neg']}- bar={st['bar_pos']}+/{st['bar_neg']}-",
                      flush=True)

    summary = {"elapsed_sec": round(time.time() - t0, 1), "splits": {}, "sources": sources}
    for sp in ("train", "val", "test"):
        d = agg[sp]
        bx_all = np.concatenate(d["bx"], axis=0) if d["bx"] else np.zeros((0, BREAK_H, BREAK_W), dtype=np.uint8)
        by_all = np.concatenate(d["by"], axis=0) if d["by"] else np.zeros((0,), dtype=np.uint8)
        px_all = np.concatenate(d["px"], axis=0) if d["px"] else np.zeros((0, FS_BAR_H, FS_BAR_W, FS_BAR_C), dtype=np.uint8)
        py_all = np.concatenate(d["py"], axis=0) if d["py"] else np.zeros((0,), dtype=np.uint8)

        np.savez_compressed(args.out_dir / f"break_{sp}.npz", x=bx_all, y=by_all)
        np.savez_compressed(args.out_dir / f"barline_{sp}.npz", x=px_all, y=py_all)

        tot_gt_sys = sum(s["gt_systems"] for s in d["stats"])
        tot_cov_sys = sum(s["covered_systems"] for s in d["stats"])
        tot_gt_bars = sum(s["gt_barlines"] for s in d["stats"])
        tot_hits = sum(s["cand_hits"] for s in d["stats"])
        cand_rec = tot_hits / max(1, tot_gt_bars)

        summary["splits"][sp] = {
            "num_sources": len(d["stats"]),
            "pages": sum(s["pages_sampled"] for s in d["stats"]),
            "gt_systems": tot_gt_sys,
            "covered_systems": tot_cov_sys,
            "system_coverage": round(tot_cov_sys / max(1, tot_gt_sys), 5),
            "gt_barlines": tot_gt_bars,
            "cand_hits": tot_hits,
            "cand_recall": round(cand_rec, 5),
            "break_total": int(len(by_all)),
            "break_pos": int(np.sum(by_all == 1)),
            "break_neg": int(np.sum(by_all == 0)),
            "barline_total": int(len(py_all)),
            "barline_pos": int(np.sum(py_all == 1)),
            "barline_neg": int(np.sum(py_all == 0)),
        }
        print(f"SPLIT {sp:5s}: {summary['splits'][sp]}", flush=True)

    (args.out_dir / "dataset_summary.json").write_text(json.dumps(summary, indent=2))
    print(f"Saved dataset to {args.out_dir} in {time.time()-t0:.1f}s", flush=True)


if __name__ == "__main__":
    main()
