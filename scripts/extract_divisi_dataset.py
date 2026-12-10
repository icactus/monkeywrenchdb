#!/usr/bin/env python3
"""Extract piece-isolated 2-staff divisi datasets (barline + pairing + mined MMR spans) from reviewed library parts."""

import argparse
from concurrent.futures import ProcessPoolExecutor, as_completed
import hashlib
import json
import os
from pathlib import Path
import sys
import time

import fitz
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from divisi_cnn_common import (
    BARLINE_H,
    BARLINE_W,
    PAIR_H,
    PAIR_W,
    compute_pair_interior_features,
    estimate_pair_slope,
    extract_3band_pair_crop,
    extract_3band_patch,
    fit_two_staves_in_envelope,
    interp_staff_at_x,
    propose_divisi_barline_candidates,
)

OUT_DIR_DEFAULT = ROOT / "artifacts/divisi-cnn-20261210"


def discover_unique_sources():
    """Find all unique orchestral divisi and keyboard/harp 2-staff parts with local PDFs."""
    by_piece = {}
    for p in sorted((ROOT / "data/library/pieces").glob("*.json"), key=lambda x: x.stat().st_mtime):
        try:
            d = json.loads(p.read_text())
        except Exception:
            continue
        pid = d.get("piece_id")
        if pid is not None:
            by_piece[pid] = d

    candidates = []
    for pid, d in sorted(by_piece.items()):
        for pt in (d.get("parts") or []):
            mid = pt.get("metric_arr_id")
            iname = (pt.get("instrument_name") or "").strip()
            disp = (pt.get("displayText") or iname).strip()
            iid = pt.get("instrument_id")
            if "score" in iname.lower() or iid in (39, 70):
                continue
            pdf_path = ROOT / "pdfs" / (pt.get("pdf_file") or f"{pid}-{iid}.pdf")
            if not pdf_path.is_file():
                continue
            mpath = ROOT / (pt.get("metric_url") or "")
            if not mpath.is_file():
                mpath = ROOT / f"data/metrics/{mid}.json"
            if not mpath.is_file():
                continue
            is_kb = any(k in iname.lower() for k in ("piano", "organ", "harpsichord", "celesta", "harp")) or iid in (50, 83)
            candidates.append({
                "source_id": f"{pid}-{iid}",
                "piece_id": int(pid),
                "instrument_id": int(iid) if iid is not None else -1,
                "metric_id": int(mid) if mid is not None else -1,
                "display": disp,
                "pdf": str(pdf_path),
                "metric": str(mpath),
                "is_kb": is_kb,
            })

    # Include known processed orchestral divisi truth files (e.g. 75-5-td.json) if not already in library
    seen_src = {c["source_id"] for c in candidates}
    for td_path in sorted((ROOT / "synpdf_182/editmode/training-folder/processed").glob("*-td.json")):
        base = td_path.name.replace("-td.json", "")
        if base in seen_src or "-" not in base:
            continue
        pdf_path = ROOT / "pdfs" / f"{base}.pdf"
        if not pdf_path.is_file():
            continue
        parts = base.split("-")
        try:
            pid = int(parts[0])
            iid = int(parts[1])
        except ValueError:
            continue
        if iid in (39, 70):
            continue
        candidates.append({
            "source_id": base,
            "piece_id": pid,
            "instrument_id": iid,
            "metric_id": -1,
            "display": f"processed-{base}",
            "pdf": str(pdf_path),
            "metric": str(td_path),
            "is_kb": (iid == 50),
        })

    # Scan metrics to count 2-staff systems & deduplicate identical (pdf_sha256) or (piece_id, metric_sig)
    by_dedup = {}
    for rec in candidates:
        try:
            data = json.loads(Path(rec["metric"]).read_text())
        except Exception:
            continue
        if not isinstance(data, list) or len(data) < 2 or not isinstance(data[0], (int, float)) or data[0] <= 0:
            continue
        w = float(data[0])
        div_sys = 0
        div_bars = 0
        single_sys = 0
        div_pages = 0
        sig_parts = [len(data)]
        for pno, pg in enumerate(data[1:], 1):
            if not isinstance(pg, dict):
                continue
            cxs = pg.get("cxs") or []
            bxs = pg.get("bxs") or []
            h5 = [abs(s["cs"][-1] - s["cs"][0]) for s in cxs
                  if isinstance(s, dict) and len(s.get("cs") or []) == 5
                  and not s.get("autoDivisi") and not s.get("trainingDivisi")]
            med = sorted(h5)[len(h5) // 2] if h5 else None
            p_div = 0
            for idx, s in enumerate(cxs):
                if not isinstance(s, dict):
                    continue
                cs = s.get("cs") or []
                if len(cs) < 2:
                    continue
                h = abs(cs[-1] - cs[0])
                if s.get("autoDivisi") or s.get("trainingDivisi") or (
                    len(cs) == 2 and ((med and 1.7 * med < h < 4.5 * med) or (not med and 0.07 * w <= h <= 0.22 * w))
                ):
                    div_sys += 1
                    p_div += 1
                    bars = bxs[idx] if idx < len(bxs) and isinstance(bxs[idx], list) else []
                    div_bars += max(0, len(bars) - 2)
                elif len(cs) == 5 or (len(cs) == 2 and h < 0.065 * w):
                    single_sys += 1
            if p_div:
                div_pages += 1
                sig_parts.append((pno, p_div, len(cxs)))
        if div_sys == 0:
            continue

        rec["div_pages"] = div_pages
        rec["div_sys"] = div_sys
        rec["single_sys"] = single_sys
        rec["div_bars"] = div_bars

        # Deduplicate shared combined parts (e.g. Cello + Double Bass or Flute 1 + Flute 2 on same piece)
        dedup_key = (rec["piece_id"], tuple(sig_parts[:12]), div_sys, div_bars)
        pdf_sha = hashlib.sha256(Path(rec["pdf"]).read_bytes()).hexdigest()[:16]
        rec["pdf_sha"] = pdf_sha
        if dedup_key not in by_dedup:
            by_dedup[dedup_key] = rec

    # Secondary dedup by pdf_sha
    unique = {}
    for rec in by_dedup.values():
        if rec["pdf_sha"] not in unique or rec["div_sys"] > unique[rec["pdf_sha"]]["div_sys"]:
            unique[rec["pdf_sha"]] = rec
    return sorted(unique.values(), key=lambda r: (r["is_kb"], r["piece_id"], r["source_id"]))


def make_piece_isolated_split(sources, seed=42):
    """Split unique sources strictly by piece_id into train / val_orch / test_orch / val_kb."""
    rng = np.random.default_rng(seed)

    # Group pieces by whether they have orchestral mixed/2-staff divisi
    orch_pieces = sorted({r["piece_id"] for r in sources if not r["is_kb"]})
    kb_only_pieces = sorted({r["piece_id"] for r in sources if r["is_kb"]} - set(orch_pieces))

    # Keep 75 (75-5.pdf) in test_orch as an untouched benchmark anchor; sample remaining val/test by piece_id
    test_orch_pids = {75} if 75 in orch_pieces else set()
    rem_orch = [p for p in orch_pieces if p not in test_orch_pids]
    rng.shuffle(rem_orch)
    n_test = max(6, int(round(len(orch_pieces) * 0.16)))
    n_val = max(6, int(round(len(orch_pieces) * 0.16)))
    while len(test_orch_pids) < n_test and rem_orch:
        test_orch_pids.add(rem_orch.pop())
    val_orch_pids = set(rem_orch[:n_val])

    rng.shuffle(kb_only_pieces)
    val_kb_pids = set(kb_only_pieces[:max(4, int(round(len(kb_only_pieces) * 0.10)))])

    split_map = {}
    for rec in sources:
        pid = rec["piece_id"]
        if pid in test_orch_pids:
            part = "test_orch" if not rec["is_kb"] else "skip_overlap"
        elif pid in val_orch_pids:
            part = "val_orch" if not rec["is_kb"] else "skip_overlap"
        elif pid in val_kb_pids:
            part = "val_kb"
        else:
            part = "train"
        split_map[rec["source_id"]] = part
    return split_map


def _has_printed_barline_ink(gray, x_mid, upper, lower):
    """Check whether a ground-truth bxs coordinate has real printed 2-staff barline ink (vs legacy virtual rest split)."""
    gh, gw = gray.shape
    slope = estimate_pair_slope(upper, lower)
    u_top, u_bot, u_sp = interp_staff_at_x(upper, x_mid)
    l_top, l_bot, l_sp = interp_staff_at_x(lower, x_mid)
    y_mid = 0.5 * (u_top + l_bot)
    rad = max(3, int(round(0.45 * 0.5 * (u_sp + l_sp))))

    band_covs = []
    for y_a, y_b in ((u_top, u_bot), (u_bot, l_top), (l_top, l_bot)):
        if y_b <= y_a + 1:
            band_covs.append(0.0)
            continue
        ys = np.clip(np.round(np.linspace(y_a + 0.08 * (y_b - y_a), y_b - 0.08 * (y_b - y_a), 14)).astype(np.int32), 0, gh - 1)
        x_base = np.round(x_mid - (ys - y_mid) * slope).astype(np.int32)
        best = 0.0
        for dx in range(-rad, rad + 1):
            xs = np.clip(x_base + dx, 0, gw - 1)
            cov = float((gray[ys, xs] < 195).mean())
            if cov > best:
                best = cov
        band_covs.append(best)
    u_cov, g_cov, l_cov = band_covs
    # Printed 2-staff barline: continuous in gap, OR aligned barline on BOTH staves, OR strong staff + partial gap
    return (g_cov >= 0.60) or (u_cov >= 0.70 and l_cov >= 0.70) or (max(u_cov, l_cov) >= 0.85 and g_cov >= 0.35)


def _single_staff_from_record(s, scale):
    cs = s.get("cs") or []
    csl = s.get("csl") or cs
    csr = s.get("csr") or cs
    xs = s.get("xs") or {}
    if len(cs) < 2 or not xs or float(xs.get("x2", 0)) <= float(xs.get("x1", 0)) + 10:
        return None
    return {
        "x1": float(xs["x1"]) * scale,
        "x2": float(xs["x2"]) * scale,
        "ltop": float(csl[0]) * scale,
        "rtop": float(csr[0]) * scale,
        "lbot": float(csl[-1]) * scale,
        "rbot": float(csr[-1]) * scale,
    }


def extract_one_source(rec, split_name, max_kb_pages=10):
    """Extract barline patches, pairing crops, and mined virtual-split MMR spans from one PDF."""
    data = json.loads(Path(rec["metric"]).read_text())
    mw = float(data[0])
    doc = fitz.open(rec["pdf"])

    bar_x = []
    bar_y = []
    bar_meta = []  # (page, sys_idx, x, is_rescue, gap_sp)

    pair_x = []
    pair_feat = []
    pair_y = []
    pair_meta = []

    mmr_spans = []  # mined real 2-staff multimeasure rests: (source, page, x0, x1, count, upper, lower)

    n_2staff = 0
    n_3plus = 0
    n_fit_fail = 0
    n_gt_printed = 0
    n_gt_proposed = 0
    n_gt_virtual = 0

    # Select pages: all divisi pages for orchestral; up to max_kb_pages evenly sampled for keyboard to keep balanced
    page_indices = []
    for pno in range(1, min(len(data), len(doc) + 1)):
        pg = data[pno]
        if not isinstance(pg, dict) or not (pg.get("cxs") or []):
            continue
        cxs = pg["cxs"]
        h5 = [abs(s["cs"][-1] - s["cs"][0]) for s in cxs
              if isinstance(s, dict) and len(s.get("cs") or []) == 5
              and not s.get("autoDivisi") and not s.get("trainingDivisi")]
        med = sorted(h5)[len(h5) // 2] if h5 else None
        has_div = any(
            isinstance(s, dict) and len(s.get("cs") or []) >= 2 and (
                s.get("autoDivisi") or s.get("trainingDivisi") or (
                    len(s["cs"]) == 2 and (
                        (med and 1.7 * med < abs(s["cs"][1] - s["cs"][0]) < 4.5 * med) or
                        (not med and 0.07 * mw <= abs(s["cs"][1] - s["cs"][0]) <= 0.22 * mw)
                    )
                )
            )
            for s in cxs
        )
        if has_div:
            page_indices.append(pno)

    if rec["is_kb"] and len(page_indices) > max_kb_pages:
        idxs = np.linspace(0, len(page_indices) - 1, max_kb_pages).round().astype(int)
        page_indices = [page_indices[i] for i in sorted(set(idxs.tolist()))]

    for pno in page_indices:
        pg = data[pno]
        cxs = pg.get("cxs") or []
        bxs = pg.get("bxs") or []
        page = doc[pno - 1]
        sc = 2000.0 / page.rect.width
        pm = page.get_pixmap(matrix=fitz.Matrix(sc, sc), colorspace=fitz.csGRAY)
        gray = np.frombuffer(pm.samples, np.uint8).reshape(pm.height, pm.width)
        k = gray.shape[1] / mw

        h5 = [abs(s["cs"][-1] - s["cs"][0]) for s in cxs
              if isinstance(s, dict) and len(s.get("cs") or []) == 5
              and not s.get("autoDivisi") and not s.get("trainingDivisi")]
        med = sorted(h5)[len(h5) // 2] if h5 else None

        # Collect all individual 5-line staves on this page (with their parent system id) for pairing examples!
        page_staves = []

        for s_idx, s in enumerate(cxs):
            if not isinstance(s, dict):
                continue
            cs = s.get("cs") or []
            xs_obj = s.get("xs") or {}
            if len(cs) < 2 or not xs_obj:
                continue
            h = abs(cs[-1] - cs[0])
            is_div = bool(
                s.get("autoDivisi") or s.get("trainingDivisi") or (
                    len(cs) == 2 and (
                        (med and 1.7 * med < h < 4.5 * med) or
                        (not med and 0.07 * mw <= h <= 0.22 * mw)
                    )
                )
            )
            if not is_div:
                if len(cs) == 5 or (len(cs) == 2 and h < 0.065 * mw):
                    st_single = _single_staff_from_record(s, k)
                    if st_single is not None:
                        page_staves.append({"sys_idx": s_idx, "role": "single", "staff": st_single})
                continue

            csl = s.get("csl") or cs
            csr = s.get("csr") or cs
            fit = fit_two_staves_in_envelope(
                gray,
                float(xs_obj["x1"]) * k,
                float(xs_obj["x2"]) * k,
                float(csl[0]) * k,
                float(csl[-1]) * k,
                float(csr[0]) * k,
                float(csr[-1]) * k,
            )
            if isinstance(fit, tuple):
                n_3plus += 1
                continue
            if fit is None:
                n_fit_fail += 1
                continue
            n_2staff += 1
            upper = fit["upper"]
            lower = fit["lower"]
            sp = fit["sp"]
            gap_sp = fit["gap_sp"]

            page_staves.append({"sys_idx": s_idx, "role": "upper", "staff": upper})
            page_staves.append({"sys_idx": s_idx, "role": "lower", "staff": lower})

            # Extract barline candidates and labels
            raw_bars = bxs[s_idx] if s_idx < len(bxs) and isinstance(bxs[s_idx], list) else []
            if len(raw_bars) < 2:
                continue
            rest_marked = {round(abs(float(v)) * k, 1) for v in (s.get("restSplitXs") or [])}
            x_left_end = abs(float(raw_bars[0])) * k
            x_right_end = abs(float(raw_bars[-1])) * k

            # Separate printed internal barlines from virtual rest splits
            gt_printed = []
            # Track contiguous runs of virtual splits to mine real 2-staff MMRs!
            prev_printed = x_left_end
            virt_run = 0
            for raw_v in raw_bars[1:-1]:
                vx = float(raw_v)
                if vx < 0:
                    continue
                bx = vx * k
                if bx <= x_left_end + 0.8 * sp or bx >= x_right_end - 0.8 * sp:
                    continue
                is_virt = (round(bx, 1) in rest_marked) or (not _has_printed_barline_ink(gray, bx, upper, lower))
                if is_virt:
                    n_gt_virtual += 1
                    virt_run += 1
                else:
                    if virt_run >= 1:
                        mmr_spans.append({
                            "pdf": rec["pdf"], "page": pno, "source_id": rec["source_id"],
                            "piece_id": rec["piece_id"], "is_kb": rec["is_kb"],
                            "x0": prev_printed, "x1": bx, "count": virt_run + 1,
                            "upper": upper, "lower": lower, "sp": sp,
                        })
                        virt_run = 0
                    gt_printed.append(bx)
                    prev_printed = bx
            if virt_run >= 1:
                mmr_spans.append({
                    "pdf": rec["pdf"], "page": pno, "source_id": rec["source_id"],
                    "piece_id": rec["piece_id"], "is_kb": rec["is_kb"],
                    "x0": prev_printed, "x1": x_right_end, "count": virt_run + 1,
                    "upper": upper, "lower": lower, "sp": sp,
                })

            cands, _ = propose_divisi_barline_candidates(gray, upper, lower)
            # Exclude candidates too close to system structural boundaries (<= 0.9*sp of x_left_end / x_right_end)
            cands = np.array([
                int(c) for c in cands
                if c > x_left_end + 0.9 * sp and c < x_right_end - 0.9 * sp
            ], dtype=np.int32)

            match_tol = max(6.0, 0.55 * sp)
            neg_excl_tol = max(10.0, 0.90 * sp)
            matched_gt = set()

            for c in cands:
                if gt_printed:
                    dists = [abs(float(c) - g) for g in gt_printed]
                    best_i = int(np.argmin(dists))
                    min_d = dists[best_i]
                else:
                    best_i = -1
                    min_d = 1e9
                if min_d <= match_tol:
                    label = 1
                    matched_gt.add(best_i)
                elif min_d <= neg_excl_tol:
                    # Ambiguous shoulder right next to a true barline: skip from patch training
                    continue
                else:
                    label = 0
                patch = extract_3band_patch(gray, float(c), upper, lower)
                if patch is None:
                    continue
                bar_x.append((patch * 255.0).round().astype(np.uint8))
                bar_y.append(label)
                bar_meta.append((pno, s_idx, int(c), 0, round(gap_sp, 2)))

            n_gt_printed += len(gt_printed)
            n_gt_proposed += len(matched_gt)

            # Add GT rescue crops for any missed printed barline (in train; tracked as proposal miss!)
            for gi, gx in enumerate(gt_printed):
                if gi in matched_gt:
                    continue
                if split_name == "train":
                    patch = extract_3band_patch(gray, float(gx), upper, lower)
                    if patch is not None:
                        bar_x.append((patch * 255.0).round().astype(np.uint8))
                        bar_y.append(1)
                        bar_meta.append((pno, s_idx, int(round(gx)), 1, round(gap_sp, 2)))

        # Extract Stage-1 pairing examples across ALL adjacent staves on this page!
        page_staves.sort(key=lambda item: 0.5 * (item["staff"]["ltop"] + item["staff"]["rtop"]))
        for i in range(len(page_staves) - 1):
            a = page_staves[i]
            b = page_staves[i + 1]
            ua, lb = a["staff"], b["staff"]
            sp_a = 0.5 * ((ua["lbot"] - ua["ltop"]) + (ua["rbot"] - ua["rtop"])) / 4.0
            sp_b = 0.5 * ((lb["lbot"] - lb["ltop"]) + (lb["rbot"] - lb["rtop"])) / 4.0
            if sp_a < 4 or sp_b < 4:
                continue
            sp_m = 0.5 * (sp_a + sp_b)
            if min(sp_a, sp_b) / max(sp_a, sp_b) < 0.70:
                continue
            w_a = ua["x2"] - ua["x1"]
            w_b = lb["x2"] - lb["x1"]
            ov = min(ua["x2"], lb["x2"]) - max(ua["x1"], lb["x1"])
            if ov < 0.65 * min(w_a, w_b):
                continue
            gap_sp = (0.5 * (lb["ltop"] + lb["rtop"]) - 0.5 * (ua["lbot"] + ua["rbot"])) / sp_m
            if gap_sp < 0.8 or gap_sp > 20.0:
                continue
            is_pos = int(a["sys_idx"] == b["sys_idx"] and a["role"] == "upper" and b["role"] == "lower")
            crop = extract_3band_pair_crop(gray, ua, lb)
            if crop is None:
                continue
            feat = compute_pair_interior_features(gray, ua, lb)
            pair_x.append((crop * 255.0).round().astype(np.uint8))
            pair_feat.append(feat)
            pair_y.append(is_pos)
            pair_meta.append((pno, a["sys_idx"], b["sys_idx"], is_pos))

    doc.close()
    return {
        "source_id": rec["source_id"],
        "piece_id": rec["piece_id"],
        "is_kb": rec["is_kb"],
        "split": split_name,
        "bar_x": np.stack(bar_x) if bar_x else np.empty((0, BARLINE_H, BARLINE_W), dtype=np.uint8),
        "bar_y": np.array(bar_y, dtype=np.uint8),
        "bar_meta": bar_meta,
        "pair_x": np.stack(pair_x) if pair_x else np.empty((0, PAIR_H, PAIR_W), dtype=np.uint8),
        "pair_feat": np.stack(pair_feat) if pair_feat else np.empty((0, 6), dtype=np.float32),
        "pair_y": np.array(pair_y, dtype=np.uint8),
        "mmr_spans": mmr_spans,
        "stats": {
            "pages": len(page_indices),
            "n_2staff": n_2staff,
            "n_3plus": n_3plus,
            "n_fit_fail": n_fit_fail,
            "n_gt_printed": n_gt_printed,
            "n_gt_proposed": n_gt_proposed,
            "n_gt_virtual": n_gt_virtual,
        },
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out-dir", type=Path, default=OUT_DIR_DEFAULT)
    parser.add_argument("--workers", type=int, default=max(1, min(4, (os.cpu_count() or 4) // 2)))
    parser.add_argument("--max-kb-pages", type=int, default=8)
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()

    args.out_dir.mkdir(parents=True, exist_ok=True)
    t0 = time.time()
    sources = discover_unique_sources()
    split_map = make_piece_isolated_split(sources, seed=args.seed)

    active = [r for r in sources if split_map[r["source_id"]] != "skip_overlap"]
    print(f"Discovered {len(sources)} unique 2-staff sources ({len(active)} active after piece-isolated split)", flush=True)
    for part in ("train", "val_orch", "test_orch", "val_kb"):
        sub = [r for r in active if split_map[r["source_id"]] == part]
        print(f"  {part:10s}: {len(sub):3d} sources ({sum(not r['is_kb'] for r in sub)} orch, {sum(r['is_kb'] for r in sub)} kb)", flush=True)

    buckets = {
        p: {"bar_x": [], "bar_y": [], "bar_src": [], "bar_kb": [],
            "pair_x": [], "pair_feat": [], "pair_y": [], "pair_src": [], "pair_kb": [],
            "stats": {"pages": 0, "n_2staff": 0, "n_3plus": 0, "n_fit_fail": 0,
                      "n_gt_printed": 0, "n_gt_proposed": 0, "n_gt_virtual": 0}}
        for p in ("train", "val_orch", "test_orch", "val_kb")
    }
    all_mmr_spans = []
    per_source_stats = []

    with ProcessPoolExecutor(max_workers=args.workers) as pool:
        futs = {
            pool.submit(extract_one_source, rec, split_map[rec["source_id"]], args.max_kb_pages): rec
            for rec in active
        }
        done = 0
        for fut in as_completed(futs):
            done += 1
            res = fut.result()
            part = res["split"]
            b = buckets[part]
            if len(res["bar_y"]):
                b["bar_x"].append(res["bar_x"])
                b["bar_y"].append(res["bar_y"])
                b["bar_src"].extend([res["source_id"]] * len(res["bar_y"]))
                b["bar_kb"].extend([int(res["is_kb"])] * len(res["bar_y"]))
            if len(res["pair_y"]):
                b["pair_x"].append(res["pair_x"])
                b["pair_feat"].append(res["pair_feat"])
                b["pair_y"].append(res["pair_y"])
                b["pair_src"].extend([res["source_id"]] * len(res["pair_y"]))
                b["pair_kb"].extend([int(res["is_kb"])] * len(res["pair_y"]))
            for k_s, v_s in res["stats"].items():
                b["stats"][k_s] += v_s
            all_mmr_spans.extend(res["mmr_spans"])
            per_source_stats.append({
                "source_id": res["source_id"], "piece_id": res["piece_id"],
                "is_kb": res["is_kb"], "split": part, **res["stats"],
            })
            if done % 20 == 0 or done == len(active):
                print(f"  [{done}/{len(active)}] elapsed={time.time()-t0:.1f}s", flush=True)

    summary = {"seed": args.seed, "splits": {}, "mined_mmr_spans": len(all_mmr_spans)}
    for part, b in buckets.items():
        bx = np.concatenate(b["bar_x"], axis=0) if b["bar_x"] else np.empty((0, BARLINE_H, BARLINE_W), dtype=np.uint8)
        by = np.concatenate(b["bar_y"], axis=0) if b["bar_y"] else np.empty((0,), dtype=np.uint8)
        np.savez_compressed(
            args.out_dir / f"barline_{part}.npz",
            X=bx, y=by,
            source_id=np.array(b["bar_src"], dtype="<U32"),
            is_kb=np.array(b["bar_kb"], dtype=np.uint8),
        )
        px = np.concatenate(b["pair_x"], axis=0) if b["pair_x"] else np.empty((0, PAIR_H, PAIR_W), dtype=np.uint8)
        pf = np.concatenate(b["pair_feat"], axis=0) if b["pair_feat"] else np.empty((0, 6), dtype=np.float32)
        py = np.concatenate(b["pair_y"], axis=0) if b["pair_y"] else np.empty((0,), dtype=np.uint8)
        np.savez_compressed(
            args.out_dir / f"pair_{part}.npz",
            X=px, feat=pf, y=py,
            source_id=np.array(b["pair_src"], dtype="<U32"),
            is_kb=np.array(b["pair_kb"], dtype=np.uint8),
        )
        st = b["stats"]
        recall = st["n_gt_proposed"] / max(1, st["n_gt_printed"])
        summary["splits"][part] = {
            **st,
            "proposal_recall": round(recall, 6),
            "barline_rows": int(len(by)),
            "barline_pos": int(by.sum()),
            "pair_rows": int(len(py)),
            "pair_pos": int(py.sum()),
        }
        print(
            f"[{part:9s}] 2staff={st['n_2staff']:4d} (3+={st['n_3plus']}, fail={st['n_fit_fail']}) | "
            f"proposal_recall={st['n_gt_proposed']}/{st['n_gt_printed']} ({recall*100:.2f}%) | "
            f"bar_rows={len(by):6d} (pos={int(by.sum()):5d}) | "
            f"pair_rows={len(py):5d} (pos={int(py.sum()):4d})",
            flush=True,
        )

    (args.out_dir / "split.json").write_text(json.dumps({
        "seed": args.seed,
        "sources": per_source_stats,
        "summary": summary,
    }, indent=2) + "\n")
    (args.out_dir / "mined_mmr_spans.json").write_text(json.dumps(all_mmr_spans, indent=2) + "\n")
    print(f"\nDone in {time.time()-t0:.1f}s! Mined {len(all_mmr_spans)} real 2-staff MMR spans. Saved to {args.out_dir}")


if __name__ == "__main__":
    main()
