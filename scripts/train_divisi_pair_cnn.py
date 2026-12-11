#!/usr/bin/env python3
"""Train 96x64 dual-edge 2-staff divisi pairing CNN + calibrate joint edge/interior logistic fusion."""

import argparse
import json
import os
from pathlib import Path
import sys
import time

os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "2")

import numpy as np
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, f1_score, log_loss, precision_score, recall_score, roc_auc_score
import tensorflow as tf

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from divisi_cnn_common import (
    PAIR_H,
    PAIR_W,
    build_divisi_pair_model,
    fold_bn_into_conv,
)


def augment_pair_batch(bx, rng):
    out = bx.copy()
    for i in range(out.shape[0]):
        img = out[i, :, :, 0]
        if rng.random() < 0.70:
            gain = rng.uniform(0.72, 1.30)
            bias = rng.uniform(-0.04, 0.04)
            img = np.clip(img * gain + bias, 0.0, 1.0)
        # Small horizontal jitter independently on left (0:40) and right (40:64) views
        if rng.random() < 0.40:
            dx = rng.randint(-2, 3)
            if dx != 0:
                left = np.zeros_like(img[:, :40])
                if dx > 0:
                    left[:, dx:] = img[:, :40 - dx]
                else:
                    left[:, :40 + dx] = img[:, -dx:40]
                img[:, :40] = left
        if rng.random() < 0.40:
            dx = rng.randint(-2, 3)
            if dx != 0:
                right = np.zeros_like(img[:, 40:])
                if dx > 0:
                    right[:, dx:] = img[:, 40:64 - dx]
                else:
                    right[:, :24 + dx] = img[:, 40 - dx:64]
                img[:, 40:] = right
        out[i, :, :, 0] = img
    return out


def eval_split(probs, y, threshold=0.5):
    preds = (probs >= threshold).astype(np.uint8)
    tp = int(np.sum((preds == 1) & (y == 1)))
    fp = int(np.sum((preds == 1) & (y == 0)))
    fn = int(np.sum((preds == 0) & (y == 1)))
    tn = int(np.sum((preds == 0) & (y == 0)))
    return {
        "threshold": round(float(threshold), 4),
        "total": int(len(y)),
        "tp": tp, "fp": fp, "fn": fn, "tn": tn,
        "errors": fp + fn,
        "acc": float(accuracy_score(y, preds)),
        "precision": float(precision_score(y, preds, zero_division=0)),
        "recall": float(recall_score(y, preds, zero_division=0)),
        "f1": float(f1_score(y, preds, zero_division=0)),
        "auc": float(roc_auc_score(y, probs)) if len(np.unique(y)) > 1 else 1.0,
        "bce": float(log_loss(y, np.clip(probs, 1e-6, 1.0 - 1e-6), labels=[0, 1])),
    }


def logit(p):
    p = np.clip(p, 1e-5, 1.0 - 1e-5)
    return np.log(p / (1.0 - p))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=ROOT / "artifacts/divisi-cnn-20261210")
    parser.add_argument("--out-dir", type=Path, default=ROOT / "artifacts/divisi-cnn-20261210/models/pair")
    parser.add_argument("--epochs", type=int, default=20)
    parser.add_argument("--batch-size", type=int, default=64)
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()

    tf.keras.utils.set_random_seed(args.seed)
    rng = np.random.RandomState(args.seed)
    args.out_dir.mkdir(parents=True, exist_ok=True)

    def load_npz(name):
        d = np.load(args.data_dir / f"pair_{name}.npz", allow_pickle=False)
        x = (d["X"].astype(np.float32) / 255.0)[..., None]
        f = d["feat"].astype(np.float32)
        y = d["y"].astype(np.uint8)
        kb = d["is_kb"].astype(np.uint8)
        src = d["source_id"]
        hn = d["is_hn"].astype(np.uint8) if "is_hn" in d.files else np.zeros(len(y), dtype=np.uint8)
        return x, f, y, kb, src, hn

    x_tr, f_tr, y_tr, kb_tr, _, hn_tr = load_npz("train")
    x_vo, f_vo, y_vo, _, _, _ = load_npz("val_orch")
    x_to, f_to, y_to, _, src_to, _ = load_npz("test_orch")

    print(
        f"Loaded pair datasets: train={len(y_tr)} (pos={int(y_tr.sum())}, orch={int((kb_tr==0).sum())}, hard_neg={int(hn_tr.sum())}), "
        f"val_orch={len(y_vo)} (pos={int(y_vo.sum())}), test_orch={len(y_to)} (pos={int(y_to.sum())})",
        flush=True,
    )

    pos = float(y_tr.sum())
    neg = float(len(y_tr) - pos)
    sw = np.where(y_tr == 1, len(y_tr) / (2.0 * max(1.0, pos)), len(y_tr) / (2.0 * max(1.0, neg))).astype(np.float32)
    sw *= np.where(kb_tr == 0, 2.5, 1.0).astype(np.float32)
    sw *= np.where(hn_tr == 1, 8.0, 1.0).astype(np.float32)
    sw /= float(sw.mean())

    model = build_divisi_pair_model((PAIR_H, PAIR_W, 1), use_bn=True)
    steps = int(np.ceil(len(y_tr) / args.batch_size))
    lr = tf.keras.optimizers.schedules.CosineDecay(1.2e-3, args.epochs * steps, alpha=0.02)
    model.compile(optimizer=tf.keras.optimizers.Adam(learning_rate=lr), loss="binary_crossentropy")
    print(f"Model divisi_pair_cnn: {model.count_params():,} params", flush=True)

    best_bce = float("inf")
    best_weights = None
    best_ep = 0
    t0 = time.time()

    for ep in range(1, args.epochs + 1):
        te = time.time()
        perm = rng.permutation(len(y_tr))
        losses = []
        for s in range(0, len(y_tr), args.batch_size):
            idx = perm[s:s + args.batch_size]
            bx = augment_pair_batch(x_tr[idx], rng)
            loss = model.train_on_batch(bx, y_tr[idx].astype(np.float32), sample_weight=sw[idx])
            losses.append(float(loss))
        vo_p = model.predict(x_vo, batch_size=256, verbose=0).reshape(-1)
        m_vo = eval_split(vo_p, y_vo, 0.5)
        mark = ""
        if m_vo["bce"] < best_bce:
            best_bce = m_vo["bce"]
            best_weights = model.get_weights()
            best_ep = ep
            mark = " *"
        print(
            f"Ep {ep:2d}/{args.epochs} ({time.time()-te:4.1f}s) | loss={np.mean(losses):.4f} | "
            f"val_orch bce={m_vo['bce']:.5f} err={m_vo['errors']:2d} (fp={m_vo['fp']} fn={m_vo['fn']}) "
            f"f1={m_vo['f1']:.5f} auc={m_vo['auc']:.6f}{mark}",
            flush=True,
        )

    model.set_weights(best_weights)
    print(f"\nBest epoch: {best_ep} (val_orch bce={best_bce:.5f}), total={time.time()-t0:.1f}s", flush=True)

    inf_model = fold_bn_into_conv(model, build_divisi_pair_model)
    vo_p = inf_model.predict(x_vo, batch_size=256, verbose=0).reshape(-1)
    to_p = inf_model.predict(x_to, batch_size=256, verbose=0).reshape(-1)
    tr_p = inf_model.predict(x_tr, batch_size=256, verbose=0).reshape(-1)

    print("EDGE-CNN ONLY:")
    print("  VAL_ORCH :", json.dumps(eval_split(vo_p, y_vo, 0.5)))
    print("  TEST_ORCH:", json.dumps(eval_split(to_p, y_to, 0.5)))

    # Fit tiny regularized logistic fusion combining edge_cnn logit + 6 geometric/interior bridge features!
    # feat = [gap_sp/10, overlap, dx1_sp/10, dx2_sp/10, sp_ratio, min(g_clusters,10)/5]
    def make_fusion_x(p, f):
        return np.column_stack([logit(p), f[:, 0], f[:, 1], f[:, 2], f[:, 3], f[:, 4], f[:, 5]])

    clf = LogisticRegression(C=1.0, max_iter=500)
    clf.fit(make_fusion_x(tr_p, f_tr), y_tr, sample_weight=sw)
    vo_f = clf.predict_proba(make_fusion_x(vo_p, f_vo))[:, 1]
    to_f = clf.predict_proba(make_fusion_x(to_p, f_to))[:, 1]

    # Calibrate fusion threshold on val_orch
    best_f1 = -1.0
    plat = []
    for th in np.linspace(0.15, 0.85, 701):
        f1 = float(f1_score(y_vo, (vo_f >= th).astype(np.uint8), zero_division=0))
        if f1 > best_f1 + 1e-9:
            best_f1 = f1
            plat = [float(th)]
        elif abs(f1 - best_f1) <= 1e-9:
            plat.append(float(th))
    best_th = round(0.5 * (plat[0] + plat[-1]), 3)

    res_vo_f = eval_split(vo_f, y_vo, best_th)
    res_to_f = eval_split(to_f, y_to, best_th)
    print(f"\nJOINT FUSION (edge_cnn + interior bridge/geom) @ th={best_th} (plateau {plat[0]:.3f}..{plat[-1]:.3f}):")
    print("  VAL_ORCH :", json.dumps(res_vo_f))
    print("  TEST_ORCH:", json.dumps(res_to_f))
    for s in sorted(set(src_to.tolist())):
        m = src_to == s
        r = eval_split(to_f[m], y_to[m], best_th)
        if r["errors"] > 0 or s == "75-5":
            print(f"  test {s:8s}: fp={r['fp']:2d} fn={r['fn']:2d} / pos={r['tp']+r['fn']:3d} f1={r['f1']:.5f}")

    keras_path = args.out_dir / "divisi-pair-cnn.keras"
    inf_model.save(keras_path)
    import tf2onnx
    om, _ = tf2onnx.convert.from_keras(
        inf_model,
        input_signature=(tf.TensorSpec((None, PAIR_H, PAIR_W, 1), tf.float32, name="input"),),
        opset=17,
    )
    onnx_path = args.out_dir / "divisi-pair-cnn.onnx"
    onnx_path.write_bytes(om.SerializeToString())

    fusion_cfg = {
        "weights": [float(v) for v in clf.coef_[0].tolist()],
        "bias": float(clf.intercept_[0]),
        "threshold": best_th,
        "feature_names": ["edge_logit", "gap_sp_div10", "overlap", "dx1_sp_div10", "dx2_sp_div10", "sp_ratio", "gap_bridges_div5"],
    }
    meta = {
        "input_shape": [PAIR_H, PAIR_W, 1],
        "bands": [36, 24, 36],
        "left_w": 40,
        "right_w": 24,
        "fusion": fusion_cfg,
    }
    (args.out_dir / "divisi-pair-cnn.onnx.json").write_text(json.dumps(meta, separators=(",", ":")) + "\n")
    (args.out_dir / "summary.json").write_text(json.dumps({
        "params": int(inf_model.count_params()),
        "onnx_bytes": onnx_path.stat().st_size,
        "best_epoch": best_ep,
        "edge_only_val_orch": eval_split(vo_p, y_vo, 0.5),
        "edge_only_test_orch": eval_split(to_p, y_to, 0.5),
        "fusion": fusion_cfg,
        "fusion_val_orch": res_vo_f,
        "fusion_test_orch": res_to_f,
    }, indent=2) + "\n")
    print(f"Saved {onnx_path} ({onnx_path.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
