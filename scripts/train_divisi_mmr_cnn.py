#!/usr/bin/env python3
"""Build real + synthetic 2-staff multimeasure-rest dataset (including centered in-between numerals) and train divisi-mmr-presence-cnn."""

import argparse
import json
import os
from pathlib import Path
import sys
import time

os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "2")

import cv2
import fitz
import numpy as np
from sklearn.metrics import accuracy_score, f1_score, log_loss, precision_score, recall_score, roc_auc_score
import tensorflow as tf

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from divisi_cnn_common import (
    MMR_H,
    MMR_W,
    build_divisi_mmr_model,
    extract_divisi_mmr_crop,
    fit_two_staves_in_envelope,
    fold_bn_into_conv,
    interp_staff_at_x,
)
from extract_divisi_dataset import _has_printed_barline_ink


def _extract_single_staff_presence_crop(gray, x0, x1, top, bot, sp):
    """Exact 64x96 single-staff presence crop matching scripts/train_mmr_presence_cnn.py."""
    gh, gw = gray.shape
    y0 = int(round(top - 3.6 * sp))
    y1 = int(round(bot + 1.4 * sp))
    ix0, ix1 = max(0, int(round(x0))), min(gw, int(round(x1)))
    if ix1 <= ix0 + 2 or y1 <= y0 + 4:
        return None
    sy0, sy1 = max(0, y0), min(gh, y1)
    if sy1 <= sy0:
        return None
    patch = np.full((y1 - y0, ix1 - ix0), 255, dtype=np.uint8)
    patch[sy0 - y0:sy1 - y0, :] = gray[sy0:sy1, ix0:ix1]
    interp = cv2.INTER_AREA if (patch.shape[1] > 96 or patch.shape[0] > 64) else cv2.INTER_LINEAR
    resized = cv2.resize(patch, (96, 64), interpolation=interp)
    return (255.0 - resized.astype(np.float32)) / 255.0


def build_mmr_dataset(data_dir, cache_path, max_neg_per_source=45):
    if cache_path.is_file():
        d = np.load(cache_path, allow_pickle=False)
        print(f"Loaded cached 2-staff MMR dataset: {len(d['y'])} crops (pos={int(d['y'].sum())})", flush=True)
        return d["X"], d["y"], d["splits"], d["source_ids"]

    import onnxruntime as ort
    pres_sess = ort.InferenceSession(str(ROOT / "synpdf_182/models/mmr-presence-cnn.onnx"), providers=["CPUExecutionProvider"])
    pres_in = pres_sess.get_inputs()[0].name

    split_doc = json.loads((data_dir / "split.json").read_text())
    src_to_split = {s["source_id"]: s["split"] for s in split_doc["sources"]}
    mined = json.loads((data_dir / "mined_mmr_spans.json").read_text())

    # Group mined real 2-staff MMR spans by pdf
    mined_by_pdf = {}
    for sp in mined:
        if sp["is_kb"]:
            continue
        mined_by_pdf.setdefault(sp["pdf"], []).append(sp)

    xs, ys, splits, sids = [], [], [], []
    rng = np.random.RandomState(42)
    t0 = time.time()

    # 1. Extract and verify REAL mined 2-staff MMR positives using single-staff presence CNN as sanity filter
    real_pos = 0
    rejected_pos = 0
    for pdf_str, spans in sorted(mined_by_pdf.items()):
        doc = fitz.open(pdf_str)
        by_page = {}
        for sp in spans:
            by_page.setdefault(sp["page"], []).append(sp)
        for pno, pspans in sorted(by_page.items()):
            page = doc[pno - 1]
            sc = 2000.0 / page.rect.width
            pm = page.get_pixmap(matrix=fitz.Matrix(sc, sc), colorspace=fitz.csGRAY)
            gray = np.frombuffer(pm.samples, np.uint8).reshape(pm.height, pm.width)

            u_crops, l_crops, d_crops, valid_spans = [], [], [], []
            for sp in pspans:
                inset = max(2, int(round(0.15 * sp["sp"])))
                x0 = sp["x0"] + inset
                x1 = sp["x1"] - inset
                if x1 - x0 < max(8, 0.8 * sp["sp"]) or (x1 - x0) > 35 * sp["sp"]:
                    continue
                xm = 0.5 * (x0 + x1)
                ut, ub, usp = interp_staff_at_x(sp["upper"], xm)
                lt, lb, lsp = interp_staff_at_x(sp["lower"], xm)
                uc = _extract_single_staff_presence_crop(gray, x0, x1, ut, ub, usp)
                lc = _extract_single_staff_presence_crop(gray, x0, x1, lt, lb, lsp)
                dc = extract_divisi_mmr_crop(gray, x0, x1, sp["upper"], sp["lower"])
                if uc is None or lc is None or dc is None:
                    continue
                u_crops.append(uc)
                l_crops.append(lc)
                d_crops.append(dc)
                valid_spans.append(sp)
            if not valid_spans:
                continue
            pu = pres_sess.run(None, {pres_in: np.stack(u_crops)[..., None]})[0].reshape(-1)
            pl = pres_sess.run(None, {pres_in: np.stack(l_crops)[..., None]})[0].reshape(-1)
            for idx, sp in enumerate(valid_spans):
                # Require at least one member staff strongly looks like an MMR (filters out non-rest playback splits)
                if max(float(pu[idx]), float(pl[idx])) >= 0.45 and min(float(pu[idx]), float(pl[idx])) >= 0.15:
                    xs.append((d_crops[idx] * 255.0).round().astype(np.uint8))
                    ys.append(1)
                    splits.append(src_to_split.get(sp["source_id"], "train"))
                    sids.append(sp["source_id"])
                    real_pos += 1
                else:
                    rejected_pos += 1
        doc.close()
    print(f"Verified {real_pos} REAL orchestral 2-staff MMR positives (filtered {rejected_pos} non-MMR virtual splits) in {time.time()-t0:.1f}s", flush=True)

    # 2. Extract REAL 2-staff non-MMR negative measures (and also mine any unsplit single-staff-verified MMRs from orchestral parts!)
    # Rebuild source metadata from discover_unique_sources
    from extract_divisi_dataset import discover_unique_sources
    src_by_id = {r["source_id"]: r for r in discover_unique_sources()}
    neg_count = 0
    extra_pos = 0
    for s_rec in split_doc["sources"]:
        sid = s_rec["source_id"]
        part = s_rec["split"]
        if sid not in src_by_id:
            continue
        rec = src_by_id[sid]
        if rec["is_kb"] and part == "train" and rng.random() > 0.25:
            continue  # sample 25% of keyboard parts for negative variety
        data = json.loads(Path(rec["metric"]).read_text())
        mw = float(data[0])
        doc = fitz.open(rec["pdf"])
        src_negs = 0
        for pno in range(1, min(len(data), len(doc) + 1)):
            if src_negs >= max_neg_per_source and rec["is_kb"]:
                break
            pg = data[pno]
            if not isinstance(pg, dict):
                continue
            cxs = pg.get("cxs") or []
            bxs = pg.get("bxs") or []
            h5 = [abs(s["cs"][-1] - s["cs"][0]) for s in cxs
                  if isinstance(s, dict) and len(s.get("cs") or []) == 5
                  and not s.get("autoDivisi") and not s.get("trainingDivisi")]
            med = sorted(h5)[len(h5) // 2] if h5 else None
            div_idxs = [
                i for i, s in enumerate(cxs)
                if isinstance(s, dict) and len(s.get("cs") or []) >= 2 and (
                    s.get("autoDivisi") or s.get("trainingDivisi") or (
                        len(s["cs"]) == 2 and (
                            (med and 1.7 * med < abs(s["cs"][1] - s["cs"][0]) < 4.5 * med) or
                            (not med and 0.07 * mw <= abs(s["cs"][1] - s["cs"][0]) <= 0.22 * mw)
                        )
                    )
                )
            ]
            if not div_idxs:
                continue
            page = doc[pno - 1]
            sc = 2000.0 / page.rect.width
            pm = page.get_pixmap(matrix=fitz.Matrix(sc, sc), colorspace=fitz.csGRAY)
            gray = np.frombuffer(pm.samples, np.uint8).reshape(pm.height, pm.width)
            k = gray.shape[1] / mw

            for i in div_idxs:
                s = cxs[i]
                bars = bxs[i] if i < len(bxs) and isinstance(bxs[i], list) else []
                if len(bars) < 2:
                    continue
                csl = s.get("csl") or s["cs"]
                csr = s.get("csr") or s["cs"]
                fit = fit_two_staves_in_envelope(
                    gray, float(s["xs"]["x1"]) * k, float(s["xs"]["x2"]) * k,
                    float(csl[0]) * k, float(csl[-1]) * k, float(csr[0]) * k, float(csr[-1]) * k,
                )
                if not fit or isinstance(fit, tuple):
                    continue
                upper, lower, sp_v = fit["upper"], fit["lower"], fit["sp"]
                inset = max(2, int(round(0.15 * sp_v)))

                # Check adjacent printed barline spans
                printed = [abs(float(bars[0])) * k]
                virt_between = []
                cur_v = 0
                for rv in bars[1:-1]:
                    vx = float(rv)
                    if vx < 0:
                        continue
                    bx = vx * k
                    if _has_printed_barline_ink(gray, bx, upper, lower):
                        printed.append(bx)
                        virt_between.append(cur_v)
                        cur_v = 0
                    else:
                        cur_v += 1
                printed.append(abs(float(bars[-1])) * k)
                virt_between.append(cur_v)

                cand_u, cand_l, cand_d = [], [], []
                for mi in range(len(printed) - 1):
                    if virt_between[mi] > 0:
                        continue
                    x0 = printed[mi] + inset
                    x1 = printed[mi + 1] - inset
                    if x1 - x0 < max(8, 0.9 * sp_v):
                        continue
                    xm = 0.5 * (x0 + x1)
                    ut, ub, usp = interp_staff_at_x(upper, xm)
                    lt, lb, lsp = interp_staff_at_x(lower, xm)
                    uc = _extract_single_staff_presence_crop(gray, x0, x1, ut, ub, usp)
                    lc = _extract_single_staff_presence_crop(gray, x0, x1, lt, lb, lsp)
                    dc = extract_divisi_mmr_crop(gray, x0, x1, upper, lower)
                    if uc is None or lc is None or dc is None:
                        continue
                    cand_u.append(uc)
                    cand_l.append(lc)
                    cand_d.append(dc)
                if not cand_d:
                    continue
                pu = pres_sess.run(None, {pres_in: np.stack(cand_u)[..., None]})[0].reshape(-1)
                pl = pres_sess.run(None, {pres_in: np.stack(cand_l)[..., None]})[0].reshape(-1)
                for idx_c, dc in enumerate(cand_d):
                    p_max = max(float(pu[idx_c]), float(pl[idx_c]))
                    p_min = min(float(pu[idx_c]), float(pl[idx_c]))
                    if p_max < 0.15:
                        # Clean real 2-staff non-MMR negative!
                        if src_negs < max_neg_per_source or part != "train":
                            xs.append((dc * 255.0).round().astype(np.uint8))
                            ys.append(0)
                            splits.append(part)
                            sids.append(sid)
                            neg_count += 1
                            src_negs += 1
                    elif (not rec["is_kb"]) and p_min >= 0.85:
                        # High-confidence unsplit orchestral 2-staff MMR (both staves clearly show MMR!)
                        xs.append((dc * 255.0).round().astype(np.uint8))
                        ys.append(1)
                        splits.append(part)
                        sids.append(sid)
                        extra_pos += 1
        doc.close()

    X = np.stack(xs)
    y = np.array(ys, dtype=np.uint8)
    splits_arr = np.array(splits, dtype="<U16")
    sids_arr = np.array(sids, dtype="<U32")
    np.savez_compressed(cache_path, X=X, y=y, splits=splits_arr, source_ids=sids_arr)
    print(f"Built 2-staff MMR dataset: {len(y)} crops (pos={int(y.sum())} [mined={real_pos}, dual-confirmed={extra_pos}], neg={neg_count})", flush=True)
    return X, y, splits_arr, sids_arr


def synthesize_inbetween_and_halfrest_batch(pos_x, neg_x, batch_size, rng):
    """Build balanced training batch with real 2-staff MMRs + synthetic in-between numeral MMRs + 1-staff-resting hard negatives!

    Layout bands in 96x96 crop:
      0..21  : above upper staff
      22..37 : upper staff interior
      38..63 : full inter-staff gap
      64..79 : lower staff interior
      80..95 : below lower staff
    """
    n_pos = batch_size // 3
    n_neg = batch_size - n_pos
    bx = np.zeros((batch_size, MMR_H, MMR_W, 1), dtype=np.float32)
    by = np.zeros((batch_size,), dtype=np.float32)

    # Positives: 50% real as-is, 35% synthetic centered IN-BETWEEN numeral, 15% numeral-above-upper-only
    for i in range(n_pos):
        img = pos_x[rng.randint(0, len(pos_x))].copy()
        mode = rng.random()
        if mode < 0.35:
            # Synthesize "single numeral centered in the gap" (erase above-upper, move numeral into random gap y)
            numeral_strip = img[4:20, 20:76].copy()
            # If above-upper was blank, borrow from gap band of another positive
            if float(numeral_strip.max()) < 0.35:
                donor = pos_x[rng.randint(0, len(pos_x))]
                numeral_strip = donor[4:20, 20:76].copy()
            img[0:21, :] *= rng.uniform(0.0, 0.08)
            img[39:63, :] *= rng.uniform(0.0, 0.08)
            y_dst = rng.randint(40, 48)
            x_shift = rng.randint(-6, 7)
            x0 = max(4, min(MMR_W - 56 - 4, 20 + x_shift))
            img[y_dst:y_dst + 16, x0:x0 + 56] = np.maximum(img[y_dst:y_dst + 16, x0:x0 + 56], numeral_strip)
        elif mode < 0.50:
            # Numeral above upper only (clean gap)
            img[39:63, :] *= rng.uniform(0.0, 0.10)
        # Contrast & slight shift augmentation
        if rng.random() < 0.70:
            img = np.clip(img * rng.uniform(0.70, 1.30) + rng.uniform(-0.04, 0.04), 0.0, 1.0)
        dy = rng.randint(-2, 3)
        dx = rng.randint(-4, 5)
        if dy != 0 or dx != 0:
            M = np.float32([[1, 0, dx], [0, 1, dy]])
            img = cv2.warpAffine(img, M, (MMR_W, MMR_H), borderValue=0.0)
        bx[i, :, :, 0] = img
        by[i] = 1.0

    # Negatives: 80% real 2-staff music measures, 20% hard negative "one staff rests while the other plays!"
    for j in range(n_neg):
        idx = n_pos + j
        if rng.random() < 0.20:
            p_img = pos_x[rng.randint(0, len(pos_x))]
            n_img = neg_x[rng.randint(0, len(neg_x))]
            img = n_img.copy()
            if rng.random() < 0.5:
                img[0:48, :] = p_img[0:48, :]  # upper rests, lower plays
            else:
                img[48:96, :] = p_img[48:96, :]  # upper plays, lower rests
        else:
            img = neg_x[rng.randint(0, len(neg_x))].copy()
        if rng.random() < 0.70:
            img = np.clip(img * rng.uniform(0.70, 1.30) + rng.uniform(-0.04, 0.04), 0.0, 1.0)
        dy = rng.randint(-2, 3)
        dx = rng.randint(-4, 5)
        if dy != 0 or dx != 0:
            M = np.float32([[1, 0, dx], [0, 1, dy]])
            img = cv2.warpAffine(img, M, (MMR_W, MMR_H), borderValue=0.0)
        bx[idx, :, :, 0] = img
        by[idx] = 0.0
    return bx, by


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=ROOT / "artifacts/divisi-cnn-20261210")
    parser.add_argument("--out-dir", type=Path, default=ROOT / "artifacts/divisi-cnn-20261210/models/mmr")
    parser.add_argument("--epochs", type=int, default=20)
    parser.add_argument("--steps-per-epoch", type=int, default=80)
    parser.add_argument("--batch-size", type=int, default=64)
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()

    tf.keras.utils.set_random_seed(args.seed)
    rng = np.random.RandomState(args.seed)
    args.out_dir.mkdir(parents=True, exist_ok=True)

    X_u8, y, splits, _ = build_mmr_dataset(args.data_dir, args.data_dir / "mmr_crops.npz")
    X = X_u8.astype(np.float32) / 255.0

    tr_m = splits == "train"
    vo_m = splits == "val_orch"
    to_m = splits == "test_orch"

    pos_tr = X[tr_m & (y == 1)]
    neg_tr = X[tr_m & (y == 0)]
    x_vo, y_vo = X[vo_m][..., None], y[vo_m]
    x_to, y_to = X[to_m][..., None], y[to_m]
    print(f"MMR splits: train pos={len(pos_tr)} neg={len(neg_tr)} | val_orch={len(y_vo)} (pos={int(y_vo.sum())}) | test_orch={len(y_to)} (pos={int(y_to.sum())})", flush=True)

    # Also build a synthetic in-between-numeral test probe from val_orch positives to verify centered gap numerals!
    vo_pos_only = X[vo_m & (y == 1)]
    synth_ib = []
    for k in range(len(vo_pos_only)):
        img = vo_pos_only[k].copy()
        num = img[4:20, 20:76].copy()
        img[0:21, :] = 0.0
        img[39:63, :] = 0.0
        img[43:59, 20:76] = np.maximum(img[43:59, 20:76], num)
        synth_ib.append(img)
    x_ib = np.stack(synth_ib)[..., None] if synth_ib else np.empty((0, MMR_H, MMR_W, 1), dtype=np.float32)

    model = build_divisi_mmr_model((MMR_H, MMR_W, 1), use_bn=True)
    lr = tf.keras.optimizers.schedules.CosineDecay(1.5e-3, args.epochs * args.steps_per_epoch, alpha=0.03)
    model.compile(
        optimizer=tf.keras.optimizers.Adam(learning_rate=lr),
        loss=tf.keras.losses.BinaryCrossentropy(label_smoothing=0.01),
    )
    print(f"Model divisi_mmr_cnn: {model.count_params():,} params", flush=True)

    best_score = -1.0
    best_weights = None
    best_ep = 0
    for ep in range(1, args.epochs + 1):
        te = time.time()
        losses = []
        for _ in range(args.steps_per_epoch):
            bx, by = synthesize_inbetween_and_halfrest_batch(pos_tr, neg_tr, args.batch_size, rng)
            losses.append(float(model.train_on_batch(bx, by)))
        vo_p = model.predict(x_vo, batch_size=256, verbose=0).reshape(-1)
        preds = (vo_p >= 0.5).astype(np.uint8)
        f1 = float(f1_score(y_vo, preds, zero_division=0))
        ib_rec = float((model.predict(x_ib, batch_size=256, verbose=0).reshape(-1) >= 0.40).mean()) if len(x_ib) else 1.0
        auc = float(roc_auc_score(y_vo, vo_p)) if len(np.unique(y_vo)) > 1 else 1.0
        score = f1 + 0.25 * ib_rec - 0.1 * float(log_loss(y_vo, np.clip(vo_p, 1e-6, 1 - 1e-6), labels=[0, 1]))
        mark = ""
        if score > best_score:
            best_score = score
            best_weights = model.get_weights()
            best_ep = ep
            mark = " *"
        print(
            f"Ep {ep:2d}/{args.epochs} ({time.time()-te:4.1f}s) | loss={np.mean(losses):.4f} | "
            f"val_orch f1={f1:.4f} fp={int(((preds==1)&(y_vo==0)).sum())} fn={int(((preds==0)&(y_vo==1)).sum())} "
            f"auc={auc:.5f} inbetween_rec={ib_rec*100:.1f}%{mark}",
            flush=True,
        )

    model.set_weights(best_weights)
    inf_model = fold_bn_into_conv(model, build_divisi_mmr_model)
    vo_p = inf_model.predict(x_vo, batch_size=256, verbose=0).reshape(-1)
    to_p = inf_model.predict(x_to, batch_size=256, verbose=0).reshape(-1)
    ib_p = inf_model.predict(x_ib, batch_size=256, verbose=0).reshape(-1) if len(x_ib) else np.array([])

    def metrics(p, yt, th=0.45):
        pr = (p >= th).astype(np.uint8)
        return {
            "th": th, "total": int(len(yt)), "pos": int(yt.sum()),
            "fp": int(((pr == 1) & (yt == 0)).sum()), "fn": int(((pr == 0) & (yt == 1)).sum()),
            "f1": float(f1_score(yt, pr, zero_division=0)),
            "auc": float(roc_auc_score(yt, p)) if len(np.unique(yt)) > 1 else 1.0,
        }

    m_vo = metrics(vo_p, y_vo, 0.45)
    m_to = metrics(to_p, y_to, 0.45)
    ib_rec = float((ib_p >= 0.40).mean()) if len(ib_p) else 1.0
    print(f"\nBest ep={best_ep} | VAL_ORCH: {json.dumps(m_vo)} | TEST_ORCH: {json.dumps(m_to)} | IN-BETWEEN RECALL @0.40: {ib_rec*100:.1f}%")

    inf_model.save(args.out_dir / "divisi-mmr-presence-cnn.keras")
    import tf2onnx
    om, _ = tf2onnx.convert.from_keras(
        inf_model,
        input_signature=(tf.TensorSpec((None, MMR_H, MMR_W, 1), tf.float32, name="input"),),
        opset=17,
    )
    onnx_path = args.out_dir / "divisi-mmr-presence-cnn.onnx"
    onnx_path.write_bytes(om.SerializeToString())
    (args.out_dir / "divisi-mmr-presence-cnn.onnx.json").write_text(json.dumps({
        "input_shape": [MMR_H, MMR_W, 1], "bands": [22, 16, 26, 16, 16], "trigger": 0.45,
    }, separators=(",", ":")) + "\n")
    (args.out_dir / "summary.json").write_text(json.dumps({
        "params": int(inf_model.count_params()), "onnx_bytes": onnx_path.stat().st_size,
        "best_epoch": best_ep, "val_orch": m_vo, "test_orch": m_to, "inbetween_recall": ib_rec,
    }, indent=2) + "\n")
    print(f"Saved {onnx_path} ({onnx_path.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
