#!/usr/bin/env python3
"""Train 96x64x1 dual-edge 3-band Stage-1 Full-Score System-Break CNN with 2-round hard-example mining."""

import argparse
import json
import os
from pathlib import Path
import sys
import time

os.environ.setdefault("TF_CPP_MIN_LOG_LEVEL", "2")

import numpy as np
from sklearn.metrics import accuracy_score, f1_score, log_loss, precision_score, recall_score, roc_auc_score
import tensorflow as tf

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from fullscore_cnn_common import (
    BREAK_H,
    BREAK_W,
    build_fullscore_break_model,
    fold_bn_into_conv,
)


def augment_break(x, y, sw):
    """Vectorized TF augmentation in [0, 1] ink space."""
    do_c = tf.random.uniform(()) < 0.70
    gain = tf.random.uniform((), 0.70, 1.32)
    bias = tf.random.uniform((), -0.04, 0.04)
    x = tf.cond(do_c, lambda: tf.clip_by_value(x * gain + bias, 0.0, 1.0), lambda: x)

    # Small horizontal jitter +-1px (30%)
    r_sh = tf.random.uniform(())
    x = tf.cond(
        r_sh < 0.15,
        lambda: tf.pad(x[:, :-1, :], [[0, 0], [1, 0], [0, 0]]),
        lambda: tf.cond(
            r_sh < 0.30,
            lambda: tf.pad(x[:, 1:, :], [[0, 0], [0, 1], [0, 0]]),
            lambda: x,
        ),
    )
    # Occasional vertical flip (upper <-> lower staff symmetry!) — 50%
    do_vflip = tf.random.uniform(()) < 0.50
    x = tf.cond(do_vflip, lambda: tf.reverse(x, axis=[0]), lambda: x)
    return x, y, sw


def make_train_ds(x_tr, y_tr, sw_tr, batch_size, seed):
    ds = tf.data.Dataset.from_tensor_slices((x_tr, y_tr.astype(np.float32), sw_tr.astype(np.float32)))
    ds = ds.shuffle(min(len(y_tr), 32768), seed=seed, reshuffle_each_iteration=True)
    ds = ds.map(augment_break, num_parallel_calls=tf.data.AUTOTUNE)
    return ds.batch(batch_size).prefetch(tf.data.AUTOTUNE)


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


def calibrate_threshold_on_val(probs, y):
    best_acc = -1.0
    best_f1 = -1.0
    plateau = []
    for th in np.linspace(0.15, 0.85, 701):
        preds = (probs >= th).astype(np.uint8)
        acc = float(accuracy_score(y, preds))
        f1 = float(f1_score(y, preds, zero_division=0))
        score = 0.5 * acc + 0.5 * f1
        if score > best_acc + 1e-9:
            best_acc = score
            best_f1 = f1
            plateau = [float(th)]
        elif abs(score - best_acc) <= 1e-9:
            plateau.append(float(th))
    mid = round(0.5 * (plateau[0] + plateau[-1]), 3)
    return mid, (round(plateau[0], 3), round(plateau[-1], 3)), best_f1


def load_npz(path):
    d = np.load(path)
    x = (d["x"].astype(np.float32) / 255.0)[..., None]
    y = d["y"].astype(np.uint8)
    return x, y


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data-dir", type=Path, default=ROOT / "artifacts/fullscore-cnn-20261216")
    ap.add_argument("--out-dir", type=Path, default=ROOT / "artifacts/fullscore-cnn-20261216/break_model")
    ap.add_argument("--deploy-dir", type=Path, default=ROOT / "synpdf_182/models")
    ap.add_argument("--epochs-r1", type=int, default=16)
    ap.add_argument("--epochs-r2", type=int, default=8)
    ap.add_argument("--batch-size", type=int, default=128)
    ap.add_argument("--seed", type=int, default=42)
    args = ap.parse_args()

    t0 = time.time()
    args.out_dir.mkdir(parents=True, exist_ok=True)
    x_tr, y_tr = load_npz(args.data_dir / "break_train.npz")
    x_va, y_va = load_npz(args.data_dir / "break_val.npz")
    x_te, y_te = load_npz(args.data_dir / "break_test.npz")
    print(f"Loaded break dataset: train={len(y_tr)} (pos={y_tr.sum()}, neg={(y_tr==0).sum()}), "
          f"val={len(y_va)} (pos={y_va.sum()}, neg={(y_va==0).sum()}), "
          f"test={len(y_te)} (pos={y_te.sum()}, neg={(y_te==0).sum()})", flush=True)

    # Balanced class weights (inter-system breaks are minority class and critical!)
    n_pos = max(1, int((y_tr == 1).sum()))
    n_neg = max(1, int((y_tr == 0).sum()))
    w_pos = 0.5 * len(y_tr) / n_pos
    w_neg = 0.5 * len(y_tr) / n_neg
    base_sw = np.where(y_tr == 1, w_pos, w_neg).astype(np.float32)
    base_sw /= float(base_sw.mean())

    model = build_fullscore_break_model(dropout=0.18, seed=args.seed)
    print(f"Model params: {model.count_params():,}", flush=True)

    steps = max(1, (len(y_tr) + args.batch_size - 1) // args.batch_size)
    lr1 = tf.keras.optimizers.schedules.CosineDecay(1.2e-3, args.epochs_r1 * steps, alpha=0.05)
    model.compile(optimizer=tf.keras.optimizers.Adam(learning_rate=lr1), loss="binary_crossentropy")

    train_ds = make_train_ds(x_tr, y_tr, base_sw, args.batch_size, args.seed)
    best_bce = 1e9
    best_weights = None
    best_ep = 0
    history = []

    print("\n=== Round 1: Initial Training ===", flush=True)
    for ep in range(1, args.epochs_r1 + 1):
        te = time.time()
        h = model.fit(train_ds, epochs=1, verbose=0)
        tr_loss = float(h.history["loss"][0])
        vp = model.predict(x_va, batch_size=256, verbose=0).reshape(-1)
        mv = eval_split(vp, y_va, 0.5)
        mark = ""
        if mv["bce"] < best_bce:
            best_bce = mv["bce"]
            best_weights = model.get_weights()
            best_ep = ep
            mark = " *"
        row = {"round": 1, "epoch": ep, "sec": round(time.time() - te, 1), "tr_loss": round(tr_loss, 5),
               "val_bce": round(mv["bce"], 5), "val_err": mv["errors"], "val_fp": mv["fp"], "val_fn": mv["fn"],
               "val_acc": round(mv["acc"], 5), "val_f1": round(mv["f1"], 5), "val_auc": round(mv["auc"], 6)}
        history.append(row)
        print(f"R1 Ep {ep:2d}/{args.epochs_r1} ({row['sec']:4.1f}s) | loss={tr_loss:.4f} | "
              f"val bce={mv['bce']:.5f} err={mv['errors']:3d} (fp={mv['fp']} fn={mv['fn']}) "
              f"acc={mv['acc']:.5f} auc={mv['auc']:.6f}{mark}", flush=True)

    model.set_weights(best_weights)

    print("\n=== Round 2: Hard-Example Mining Fine-Tune ===", flush=True)
    tr_p = model.predict(x_tr, batch_size=256, verbose=0).reshape(-1)
    tr_err = np.abs(y_tr.astype(np.float32) - tr_p)
    hard_mult = 1.0 + 3.5 * (tr_err > 0.20).astype(np.float32) + 3.5 * (tr_err > 0.50).astype(np.float32)
    mined_sw = base_sw * hard_mult
    mined_sw /= float(mined_sw.mean())
    print(f"Mined train hard examples: >0.20={int((tr_err > 0.20).sum())}, >0.50={int((tr_err > 0.50).sum())}", flush=True)

    lr2 = tf.keras.optimizers.schedules.CosineDecay(3.0e-4, args.epochs_r2 * steps, alpha=0.03)
    model.compile(optimizer=tf.keras.optimizers.Adam(learning_rate=lr2), loss="binary_crossentropy")
    train_ds_r2 = make_train_ds(x_tr, y_tr, mined_sw, args.batch_size, args.seed + 100)
    for ep in range(1, args.epochs_r2 + 1):
        te = time.time()
        h = model.fit(train_ds_r2, epochs=1, verbose=0)
        tr_loss = float(h.history["loss"][0])
        vp = model.predict(x_va, batch_size=256, verbose=0).reshape(-1)
        mv = eval_split(vp, y_va, 0.5)
        mark = ""
        if mv["bce"] < best_bce:
            best_bce = mv["bce"]
            best_weights = model.get_weights()
            best_ep = args.epochs_r1 + ep
            mark = " *"
        row = {"round": 2, "epoch": ep, "sec": round(time.time() - te, 1), "tr_loss": round(tr_loss, 5),
               "val_bce": round(mv["bce"], 5), "val_err": mv["errors"], "val_fp": mv["fp"], "val_fn": mv["fn"],
               "val_acc": round(mv["acc"], 5), "val_f1": round(mv["f1"], 5), "val_auc": round(mv["auc"], 6)}
        history.append(row)
        print(f"R2 Ep {ep:2d}/{args.epochs_r2} ({row['sec']:4.1f}s) | loss={tr_loss:.4f} | "
              f"val bce={mv['bce']:.5f} err={mv['errors']:3d} (fp={mv['fp']} fn={mv['fn']}) "
              f"acc={mv['acc']:.5f} auc={mv['auc']:.6f}{mark}", flush=True)

    model.set_weights(best_weights)
    print(f"\nBest epoch: {best_ep} (val bce={best_bce:.5f}), total time={time.time()-t0:.1f}s", flush=True)

    inf_model = fold_bn_into_conv(model)
    va_bn = model.predict(x_va, batch_size=256, verbose=0).reshape(-1)
    va_fold = inf_model.predict(x_va, batch_size=256, verbose=0).reshape(-1)
    bn_diff = float(np.max(np.abs(va_bn - va_fold)))
    print(f"BN folding max abs diff on val: {bn_diff:.2e}", flush=True)
    assert bn_diff < 1e-4

    th, plateau, _ = calibrate_threshold_on_val(va_fold, y_va)
    te_p = inf_model.predict(x_te, batch_size=256, verbose=0).reshape(-1)
    res_va = eval_split(va_fold, y_va, th)
    res_te = eval_split(te_p, y_te, th)
    print(f"\nCalibrated val threshold = {th} (plateau {plateau})")
    print(f"VAL : {json.dumps(res_va)}")
    print(f"TEST: {json.dumps(res_te)}")

    inf_model.save(args.out_dir / "fullscore-break-cnn.keras")
    onnx_site = ROOT / ".venv-onnx/lib/python3.11/site-packages"
    if onnx_site.is_dir() and str(onnx_site) not in sys.path:
        sys.path.insert(0, str(onnx_site))
    import tf2onnx
    om, _ = tf2onnx.convert.from_keras(
        inf_model,
        input_signature=(tf.TensorSpec((None, BREAK_H, BREAK_W, 1), tf.float32, name="input"),),
        opset=17,
    )
    onnx_bytes = om.SerializeToString()
    onnx_path = args.out_dir / "fullscore-break-cnn.onnx"
    onnx_path.write_bytes(onnx_bytes)
    meta = {
        "input_shape": [BREAK_H, BREAK_W, 1],
        "bands": [36, 24, 36],
        "crop_config": {"left_w": 40, "right_w": 24, "x_left_sp": 3.2, "x_right_sp": 1.8, "threshold": th},
    }
    meta_str = json.dumps(meta, separators=(",", ":")) + "\n"
    (args.out_dir / "fullscore-break-cnn.onnx.json").write_text(meta_str)

    if args.deploy_dir:
        args.deploy_dir.mkdir(parents=True, exist_ok=True)
        (args.deploy_dir / "fullscore-break-cnn.onnx").write_bytes(onnx_bytes)
        (args.deploy_dir / "fullscore-break-cnn.onnx.json").write_text(meta_str)

    summary = {
        "params": int(inf_model.count_params()),
        "onnx_bytes": len(onnx_bytes),
        "best_epoch": best_ep,
        "bn_fold_max_diff": bn_diff,
        "threshold": th,
        "val_plateau": list(plateau),
        "val": res_va,
        "test": res_te,
        "history": history,
    }
    (args.out_dir / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    print(f"Saved {onnx_path} ({len(onnx_bytes) // 1024} KB)", flush=True)


if __name__ == "__main__":
    main()
