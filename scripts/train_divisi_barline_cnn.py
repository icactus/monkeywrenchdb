#!/usr/bin/env python3
"""Train 96x32 band-aware fast_compact 2-staff divisi barline CNN with 2-round hard-example mining."""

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
from divisi_cnn_common import (
    BARLINE_H,
    BARLINE_W,
    build_divisi_barline_model,
    fold_bn_into_conv,
)


def augment_barline_tensor(x, y, sw):
    """Fast vectorized TensorFlow augmentation in float32 [0, 1] ink space."""
    # Random contrast / gain + slight bias (70% of examples)
    do_c = tf.random.uniform(()) < 0.70
    gain = tf.random.uniform((), 0.72, 1.30)
    bias = tf.random.uniform((), -0.04, 0.04)
    x = tf.cond(do_c, lambda: tf.clip_by_value(x * gain + bias, 0.0, 1.0), lambda: x)

    # Small horizontal jitter +-1px (30% of examples)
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

    # 12% synthetic disconnected-barline augmentation (whiten middle gap rows 38..58)
    do_gap = tf.random.uniform(()) < 0.12
    gap_scale = tf.random.uniform((), 0.0, 0.15)
    mask = tf.concat([
        tf.ones((38, 1, 1), dtype=tf.float32),
        tf.fill((20, 1, 1), gap_scale),
        tf.ones((BARLINE_H - 58, 1, 1), dtype=tf.float32),
    ], axis=0)
    x = tf.cond(do_gap, lambda: x * mask, lambda: x)
    return x, y, sw


def make_train_ds(x_tr, y_tr, sw_tr, batch_size, seed):
    ds = tf.data.Dataset.from_tensor_slices((x_tr, y_tr.astype(np.float32), sw_tr.astype(np.float32)))
    ds = ds.shuffle(min(len(y_tr), 32768), seed=seed, reshuffle_each_iteration=True)
    ds = ds.map(augment_barline_tensor, num_parallel_calls=tf.data.AUTOTUNE)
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
    best_f1 = -1.0
    plateau = []
    for th in np.linspace(0.10, 0.90, 801):
        preds = (probs >= th).astype(np.uint8)
        f1 = float(f1_score(y, preds, zero_division=0))
        if f1 > best_f1 + 1e-9:
            best_f1 = f1
            plateau = [float(th)]
        elif abs(f1 - best_f1) <= 1e-9:
            plateau.append(float(th))
    mid = round(0.5 * (plateau[0] + plateau[-1]), 3)
    return mid, (round(plateau[0], 3), round(plateau[-1], 3)), best_f1


def run_epoch(model, x_tr, y_tr, sw_tr, batch_size, rng, augment=True):
    n = len(y_tr)
    perm = rng.permutation(n)
    losses = []
    for start in range(0, n, batch_size):
        idx = perm[start:start + batch_size]
        bx = x_tr[idx]
        if augment:
            bx = augment_barline_batch(bx, y_tr[idx], rng)
        by = y_tr[idx]
        bsw = sw_tr[idx]
        loss = model.train_on_batch(bx, by, sample_weight=bsw)
        losses.append(float(loss[0] if isinstance(loss, (list, tuple)) else loss))
    return float(np.mean(losses))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data-dir", type=Path, default=ROOT / "artifacts/divisi-cnn-20261210")
    parser.add_argument("--out-dir", type=Path, default=ROOT / "artifacts/divisi-cnn-20261210/models/barline")
    parser.add_argument("--epochs-r1", type=int, default=12)
    parser.add_argument("--epochs-r2", type=int, default=5)
    parser.add_argument("--batch-size", type=int, default=128)
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()

    tf.keras.utils.set_random_seed(args.seed)
    rng = np.random.RandomState(args.seed)
    args.out_dir.mkdir(parents=True, exist_ok=True)

    def load_npz(name):
        d = np.load(args.data_dir / f"barline_{name}.npz", allow_pickle=False)
        x = (d["X"].astype(np.float32) / 255.0)[..., None]
        y = d["y"].astype(np.uint8)
        kb = d["is_kb"].astype(np.uint8)
        src = d["source_id"]
        hc = d["is_hc"].astype(np.uint8) if "is_hc" in d.files else np.zeros(len(y), dtype=np.uint8)
        return x, y, kb, src, hc

    x_tr, y_tr, kb_tr, _, hc_tr = load_npz("train")
    x_vo, y_vo, _, _, _ = load_npz("val_orch")
    x_vk, y_vk, _, _, _ = load_npz("val_kb")
    x_to, y_to, _, src_to, _ = load_npz("test_orch")

    print(
        f"Loaded barline datasets: train={len(y_tr)} (pos={int(y_tr.sum())}, orch={int((kb_tr==0).sum())}, explicit_hc={int(hc_tr.sum())}), "
        f"val_orch={len(y_vo)} (pos={int(y_vo.sum())}), val_kb={len(y_vk)}, test_orch={len(y_to)} (pos={int(y_to.sum())})",
        flush=True,
    )

    # Balanced class weights + 2.0x orchestral emphasis + 6.0x explicit divisi:1 hard-case weight
    pos = float(y_tr.sum())
    neg = float(len(y_tr) - pos)
    w_pos = len(y_tr) / (2.0 * max(1.0, pos))
    w_neg = len(y_tr) / (2.0 * max(1.0, neg))
    base_sw = np.where(y_tr == 1, w_pos, w_neg).astype(np.float32)
    base_sw *= np.where(kb_tr == 0, 2.0, 1.0).astype(np.float32)
    base_sw *= np.where(hc_tr == 1, 6.0, 1.0).astype(np.float32)
    base_sw /= float(base_sw.mean())

    model = build_divisi_barline_model((BARLINE_H, BARLINE_W, 1), use_bn=True)
    steps_r1 = int(np.ceil(len(y_tr) / args.batch_size))
    lr1 = tf.keras.optimizers.schedules.CosineDecay(1.2e-3, args.epochs_r1 * steps_r1, alpha=0.02)
    model.compile(optimizer=tf.keras.optimizers.Adam(learning_rate=lr1), loss="binary_crossentropy")
    print(f"Model divisi_barline_cnn: {model.count_params():,} params", flush=True)

    best_bce = float("inf")
    best_weights = None
    best_ep = 0
    history = []
    t0 = time.time()

    print("\n=== Round 1: Full Training ===", flush=True)
    train_ds_r1 = make_train_ds(x_tr, y_tr, base_sw, args.batch_size, args.seed)
    for ep in range(1, args.epochs_r1 + 1):
        te = time.time()
        h = model.fit(train_ds_r1, epochs=1, verbose=0)
        tr_loss = float(h.history["loss"][0])
        vo_p = model.predict(x_vo, batch_size=256, verbose=0).reshape(-1)
        m_vo = eval_split(vo_p, y_vo, 0.5)
        mark = ""
        if m_vo["bce"] < best_bce:
            best_bce = m_vo["bce"]
            best_weights = model.get_weights()
            best_ep = ep
            mark = " *"
        row = {"round": 1, "epoch": ep, "sec": round(time.time() - te, 1), "tr_loss": round(tr_loss, 5),
               "vo_bce": round(m_vo["bce"], 5), "vo_err": m_vo["errors"], "vo_fp": m_vo["fp"], "vo_fn": m_vo["fn"],
               "vo_f1": round(m_vo["f1"], 5), "vo_auc": round(m_vo["auc"], 6)}
        history.append(row)
        print(
            f"R1 Ep {ep:2d}/{args.epochs_r1} ({row['sec']:4.1f}s) | loss={tr_loss:.4f} | "
            f"val_orch bce={m_vo['bce']:.5f} err={m_vo['errors']:2d} (fp={m_vo['fp']} fn={m_vo['fn']}) "
            f"f1={m_vo['f1']:.5f} auc={m_vo['auc']:.6f}{mark}",
            flush=True,
        )

    model.set_weights(best_weights)

    # Round 2: Hard-example mining strictly on train set!
    print("\n=== Round 2: Hard-Example Mining Fine-Tune ===", flush=True)
    tr_probs = model.predict(x_tr, batch_size=256, verbose=0).reshape(-1)
    tr_err = np.abs(y_tr.astype(np.float32) - tr_probs)
    hard_mult = 1.0 + 4.0 * (tr_err > 0.20).astype(np.float32) + 4.0 * (tr_err > 0.50).astype(np.float32)
    mined_sw = base_sw * hard_mult
    mined_sw /= float(mined_sw.mean())
    print(f"Mined train hard examples: >0.20 err = {int((tr_err > 0.20).sum())}, >0.50 err = {int((tr_err > 0.50).sum())}", flush=True)

    lr2 = tf.keras.optimizers.schedules.CosineDecay(3.0e-4, args.epochs_r2 * steps_r1, alpha=0.03)
    model.compile(optimizer=tf.keras.optimizers.Adam(learning_rate=lr2), loss="binary_crossentropy")
    train_ds_r2 = make_train_ds(x_tr, y_tr, mined_sw, args.batch_size, args.seed + 100)
    for ep in range(1, args.epochs_r2 + 1):
        te = time.time()
        h = model.fit(train_ds_r2, epochs=1, verbose=0)
        tr_loss = float(h.history["loss"][0])
        vo_p = model.predict(x_vo, batch_size=256, verbose=0).reshape(-1)
        m_vo = eval_split(vo_p, y_vo, 0.5)
        mark = ""
        if m_vo["bce"] < best_bce:
            best_bce = m_vo["bce"]
            best_weights = model.get_weights()
            best_ep = args.epochs_r1 + ep
            mark = " *"
        row = {"round": 2, "epoch": ep, "sec": round(time.time() - te, 1), "tr_loss": round(tr_loss, 5),
               "vo_bce": round(m_vo["bce"], 5), "vo_err": m_vo["errors"], "vo_fp": m_vo["fp"], "vo_fn": m_vo["fn"],
               "vo_f1": round(m_vo["f1"], 5), "vo_auc": round(m_vo["auc"], 6)}
        history.append(row)
        print(
            f"R2 Ep {ep:2d}/{args.epochs_r2} ({row['sec']:4.1f}s) | loss={tr_loss:.4f} | "
            f"val_orch bce={m_vo['bce']:.5f} err={m_vo['errors']:2d} (fp={m_vo['fp']} fn={m_vo['fn']}) "
            f"f1={m_vo['f1']:.5f} auc={m_vo['auc']:.6f}{mark}",
            flush=True,
        )

    model.set_weights(best_weights)
    print(f"\nBest epoch: {best_ep} (val_orch bce={best_bce:.5f}), total time={time.time()-t0:.1f}s", flush=True)

    inf_model = fold_bn_into_conv(model, build_divisi_barline_model)
    vo_bn = model.predict(x_vo, batch_size=256, verbose=0).reshape(-1)
    vo_folded = inf_model.predict(x_vo, batch_size=256, verbose=0).reshape(-1)
    bn_diff = float(np.max(np.abs(vo_bn - vo_folded)))
    print(f"BN folding max abs diff on val_orch: {bn_diff:.2e}", flush=True)
    assert bn_diff < 1e-4

    th, plateau, _ = calibrate_threshold_on_val(vo_folded, y_vo)
    vk_p = inf_model.predict(x_vk, batch_size=256, verbose=0).reshape(-1)
    to_p = inf_model.predict(x_to, batch_size=256, verbose=0).reshape(-1)

    res_vo = eval_split(vo_folded, y_vo, th)
    res_vk = eval_split(vk_p, y_vk, th)
    res_to = eval_split(to_p, y_to, th)
    print(f"\nCalibrated val_orch threshold = {th} (plateau {plateau})")
    print(f"VAL_ORCH : {json.dumps(res_vo)}")
    print(f"VAL_KB   : {json.dumps(res_vk)}")
    print(f"TEST_ORCH: {json.dumps(res_to)}")

    # Per-source breakdown on test_orch (including 75-5!)
    per_src = {}
    for s in sorted(set(src_to.tolist())):
        m = src_to == s
        per_src[s] = eval_split(to_p[m], y_to[m], th)
        print(f"  test {s:8s}: fp={per_src[s]['fp']:2d} fn={per_src[s]['fn']:2d} / pos={per_src[s]['tp']+per_src[s]['fn']:3d} f1={per_src[s]['f1']:.5f}")

    keras_path = args.out_dir / "divisi-barline-cnn.keras"
    inf_model.save(keras_path)

    import tf2onnx
    om, _ = tf2onnx.convert.from_keras(
        inf_model,
        input_signature=(tf.TensorSpec((None, BARLINE_H, BARLINE_W, 1), tf.float32, name="input"),),
        opset=17,
    )
    onnx_path = args.out_dir / "divisi-barline-cnn.onnx"
    onnx_path.write_bytes(om.SerializeToString())
    meta = {
        "input_shape": [BARLINE_H, BARLINE_W, 1],
        "bands": [36, 24, 36],
        "crop_config": {"x_left_sp": 1.5, "x_right_sp": 1.5, "threshold": th},
    }
    (args.out_dir / "divisi-barline-cnn.onnx.json").write_text(json.dumps(meta, separators=(",", ":")) + "\n")

    summary = {
        "params": int(inf_model.count_params()),
        "onnx_bytes": onnx_path.stat().st_size,
        "best_epoch": best_ep,
        "bn_fold_max_diff": bn_diff,
        "threshold": th,
        "val_plateau": list(plateau),
        "val_orch": res_vo,
        "val_kb": res_vk,
        "test_orch": res_to,
        "test_orch_by_source": per_src,
        "history": history,
    }
    (args.out_dir / "summary.json").write_text(json.dumps(summary, indent=2) + "\n")
    print(f"Saved {onnx_path} ({onnx_path.stat().st_size // 1024} KB)")


if __name__ == "__main__":
    main()
