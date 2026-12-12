#!/usr/bin/env python3
"""Train a compact 64x96 binary ONNX CNN predicting whether a printed measure is a multimeasure rest.

Stage 1 of the two-stage multimeasure-rest pipeline:
  Stage 1 (this model): measure crop (staff interior + space above/below) -> P(is_multimeasure_rest)
  Stage 2 (rest-digit-cnn.onnx): above-staff digit reader -> exact bar count (or TACET if no numeral)
"""

import argparse
import hashlib
import json
import os
import subprocess
import sys
import time
from pathlib import Path

os.environ.setdefault('TF_CPP_MIN_LOG_LEVEL', '2')

import cv2
import fitz
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
import detect_multimeasure_rests as dmr
import multimeasure_rest_cnn as mmr

CROP_H = 64
CROP_W = 96
ABOVE_SP = 3.6
BELOW_SP = 1.4


def extract_measure_presence_crop(gray, x0, x1, top, bot, sp):
    """Extract normalized 64x96 float32 ink crop for a single measure span.

    Matches the browser JS implementation in synpdf_182/editmode/multimeasure-rest-detect.js.
    """
    gh, gw = gray.shape
    y0 = int(round(top - ABOVE_SP * sp))
    y1 = int(round(bot + BELOW_SP * sp))
    if x1 <= x0 + 2 or y1 <= y0 + 4:
        return None
    # Pad cleanly with white (255) if y0 < 0 or y1 > gh
    sy0, sy1 = max(0, y0), min(gh, y1)
    sx0, sx1 = max(0, x0), min(gw, x1)
    if sy1 <= sy0 or sx1 <= sx0:
        return None
    patch = np.full((y1 - y0, x1 - x0), 255, dtype=np.uint8)
    patch[sy0 - y0:sy1 - y0, sx0 - x0:sx1 - x0] = gray[sy0:sy1, sx0:sx1]
    resized = cv2.resize(patch, (CROP_W, CROP_H), interpolation=cv2.INTER_AREA if patch.shape[1] > CROP_W or patch.shape[0] > CROP_H else cv2.INTER_LINEAR)
    return (255.0 - resized.astype(np.float32)) / 255.0


def printed_spans(bars, rest_splits):
    """Collapse restSplitXs virtual splits back into printed measure spans (left, right, bar_count)."""
    marked = {round(abs(x), 4) for x in (rest_splits or [])}
    spans = []
    if not bars or len(bars) < 2:
        return spans
    left = bars[0]
    count = 1
    for i in range(1, len(bars)):
        val = bars[i]
        if i < len(bars) - 1 and round(abs(val), 4) in marked:
            count += 1
        else:
            if left >= 0 and val >= 0 and float(val) - float(left) >= 4.0:
                spans.append((float(left), float(val), count))
            left = val
            count = 1
    return spans


def build_or_load_dataset(dataset_dir, cache_path):
    # A reviewer can mark a TACET without changing the PDF or its bar count.
    manifest_bytes = (dataset_dir / 'manifest.json').read_bytes()
    manifest = json.loads(manifest_bytes)['manifest']
    digest = hashlib.sha256(manifest_bytes)
    for rec in manifest:
        path = dataset_dir / 'data/metrics' / f'{rec["metric_id"]}.json'
        if path.is_file():
            digest.update(path.read_bytes())
    if cache_path.is_file():
        with np.load(cache_path) as data:
            if 'manual_tacet' in data and data.get('metrics_hash') == digest.hexdigest():
                print(f'Loaded cached presence dataset: {len(data["y"])} crops ({int(data["y"].sum())} pos)')
                return data['X'], data['y'], data['piece_ids'], data['metric_ids'], data['counts']

    xs, ys, pids, mids, counts, tacets = [], [], [], [], [], []
    t0 = time.time()

    for idx, rec in enumerate(manifest, 1):
        mid = rec['metric_id']
        pid = rec['piece_id'] or 0
        met_path = dataset_dir / 'data/metrics' / f'{mid}.json'
        rel_pdf = rec['pdf_path'].replace('/home/monkcdmb/public_html/', '')
        pdf_path = dataset_dir / rel_pdf
        if not met_path.is_file() or not pdf_path.is_file():
            continue
        metrics = json.loads(met_path.read_text())
        mw = float(metrics[0])
        doc = fitz.open(pdf_path)
        p_pos = p_neg = 0
        for pno in range(1, len(metrics)):
            page = metrics[pno]
            if not isinstance(page, dict):
                continue
            cxs = page.get('cxs') or []
            bxs = page.get('bxs') or []
            if not cxs or len(cxs) != len(bxs):
                continue
            pm = doc[pno - 1].get_pixmap(
                matrix=fitz.Matrix(2000.0 / doc[pno - 1].rect.width, 2000.0 / doc[pno - 1].rect.width),
                colorspace=fitz.csGRAY,
            )
            gray = np.frombuffer(pm.samples, np.uint8).reshape(pm.height, pm.width)
            scale = gray.shape[1] / mw

            for staff, bars in zip(cxs, bxs):
                edges = dmr._staff_edges(staff)
                if edges is None or len(bars) < 2 or not staff.get('xs'):
                    continue
                x_start = float(staff['xs']['x1'])
                x_end = float(staff['xs']['x2'])
                for left, right, bar_count in printed_spans(bars, staff.get('restSplitXs', [])):
                    r = float(np.clip((0.5 * (left + right) - x_start) / max(1.0, x_end - x_start), 0.0, 1.0))
                    est_top = ((1.0 - r) * edges[0][0] + r * edges[1][0]) * scale
                    est_bot = ((1.0 - r) * edges[0][1] + r * edges[1][1]) * scale
                    sp0 = (est_bot - est_top) / 4.0
                    inset = max(2, int(round(0.15 * sp0)))
                    x0 = max(0, int(round(left * scale)) + inset)
                    x1 = min(gray.shape[1], int(round(right * scale)) - inset)
                    if x1 - x0 < max(6, int(0.8 * sp0)):
                        continue
                    top, bot, sp = dmr._refine_local_staff(gray, x0, x1, est_top, est_bot)
                    crop = extract_measure_presence_crop(gray, x0, x1, top, bot, sp)
                    if crop is None:
                        continue
                    xs.append((crop * 255.0).round().astype(np.uint8))
                    tacet = mmr.is_manual_tacet(staff, left, right)
                    tacets.append(tacet)
                    is_pos = int(tacet or bar_count > 1)
                    ys.append(is_pos)
                    pids.append(pid)
                    mids.append(mid)
                    counts.append(bar_count)
                    if is_pos:
                        p_pos += 1
                    else:
                        p_neg += 1
        doc.close()
        if idx % 10 == 0 or idx == len(manifest):
            print(f'  [{idx}/{len(manifest)}] piece={pid} mid={mid}: +{p_pos} pos, +{p_neg} neg ({time.time()-t0:.1f}s)')

    X = np.stack(xs)
    y = np.array(ys, dtype=np.uint8)
    piece_ids = np.array(pids, dtype=np.int32)
    metric_ids = np.array(mids, dtype=np.int32)
    counts_arr = np.array(counts, dtype=np.int32)
    # Unmarked spans are unlabeled for TACET, not verified word negatives.
    np.savez_compressed(cache_path, X=X, y=y, piece_ids=piece_ids, metric_ids=metric_ids, counts=counts_arr,
                        manual_tacet=np.asarray(tacets, dtype=bool), metrics_hash=digest.hexdigest())
    print(f'Saved {len(y)} crops ({int(y.sum())} pos, {int((y == 0).sum())} neg) to {cache_path}')
    return X, y, piece_ids, metric_ids, counts_arr


def build_model():
    import tensorflow as tf

    inp = tf.keras.Input(shape=(CROP_H, CROP_W, 1), name='input')
    x = tf.keras.layers.Conv2D(16, 3, strides=2, padding='same', use_bias=False)(inp)
    x = tf.keras.layers.BatchNormalization()(x)
    x = tf.keras.layers.ReLU()(x)

    x = tf.keras.layers.Conv2D(32, 3, strides=2, padding='same', use_bias=False)(x)
    x = tf.keras.layers.BatchNormalization()(x)
    x = tf.keras.layers.ReLU()(x)

    x = tf.keras.layers.Conv2D(48, 3, strides=2, padding='same', use_bias=False)(x)
    x = tf.keras.layers.BatchNormalization()(x)
    x = tf.keras.layers.ReLU()(x)

    x = tf.keras.layers.Conv2D(64, 3, strides=2, padding='same', use_bias=False)(x)
    x = tf.keras.layers.BatchNormalization()(x)
    x = tf.keras.layers.ReLU()(x)

    x = tf.keras.layers.Conv2D(64, 3, padding='same', use_bias=False)(x)
    x = tf.keras.layers.BatchNormalization()(x)
    x = tf.keras.layers.ReLU()(x)

    gap = tf.keras.layers.GlobalAveragePooling2D()(x)
    gmp = tf.keras.layers.GlobalMaxPooling2D()(x)
    h = tf.keras.layers.Concatenate()([gap, gmp])
    h = tf.keras.layers.Dropout(0.30)(h)
    h = tf.keras.layers.Dense(48, activation='relu')(h)
    h = tf.keras.layers.Dropout(0.20)(h)
    out = tf.keras.layers.Dense(1, activation='sigmoid', name='prob')(h)
    return tf.keras.Model(inp, out)


def augment_batch(batch_x, rng):
    """Apply lightweight music-scan augmentations in float32 [0, 1]."""
    out = batch_x.copy()
    n = out.shape[0]
    for i in range(n):
        img = out[i, :, :, 0]
        # Random small vertical & horizontal shift
        dy = rng.randint(-3, 4)
        dx = rng.randint(-4, 5)
        if dy != 0 or dx != 0:
            M = np.float32([[1, 0, dx], [0, 1, dy]])
            img = cv2.warpAffine(img, M, (CROP_W, CROP_H), borderValue=0.0)
        # Random contrast / faint-scan / dark-scan scaling
        if rng.random() < 0.7:
            gain = rng.uniform(0.65, 1.35)
            bias = rng.uniform(-0.06, 0.06)
            img = np.clip(img * gain + bias, 0.0, 1.0)
        # Occasional slight blur or morph (thick/thin engraving)
        r = rng.random()
        if r < 0.25:
            img = cv2.GaussianBlur(img, (3, 3), rng.uniform(0.3, 0.9))
        elif r < 0.40:
            k = np.ones((2, 2), np.uint8)
            img = cv2.dilate(img, k, iterations=1) if rng.random() < 0.5 else cv2.erode(img, k, iterations=1)
        out[i, :, :, 0] = img
    return out


def export_onnx(keras_path, onnx_path):
    onnx_site = ROOT / '.venv-onnx/lib/python3.11/site-packages'
    env = os.environ.copy()
    if onnx_site.is_dir():
        env['PYTHONPATH'] = str(onnx_site) + (':' + env['PYTHONPATH'] if env.get('PYTHONPATH') else '')
    code = f"""
import os, numpy as np, tensorflow as tf, tf2onnx, onnxruntime as ort
from pathlib import Path
os.environ['TF_CPP_MIN_LOG_LEVEL'] = '2'
keras_p = {str(keras_path)!r}
onnx_p = {str(onnx_path)!r}
model = tf.keras.models.load_model(keras_p)
spec = (tf.TensorSpec((None, {CROP_H}, {CROP_W}, 1), tf.float32, name='input'),)
om, _ = tf2onnx.convert.from_keras(model, input_signature=spec, opset=17)
Path(onnx_p).parent.mkdir(parents=True, exist_ok=True)
Path(onnx_p).write_bytes(om.SerializeToString())
sess = ort.InferenceSession(onnx_p, providers=['CPUExecutionProvider'])
dummy = np.random.rand(8, {CROP_H}, {CROP_W}, 1).astype(np.float32)
k_out = model.predict(dummy, verbose=0)
o_out = sess.run(None, {{sess.get_inputs()[0].name: dummy}})[0]
diff = float(np.max(np.abs(k_out - o_out)))
print(f'Exported {{onnx_p}} ({{os.path.getsize(onnx_p)}} bytes) | parity max_diff={{diff:.2e}}')
assert diff < 1e-4
"""
    subprocess.check_call([sys.executable, '-c', code], env=env)


def main():
    import tensorflow as tf

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--dataset-dir', type=Path, required=True)
    parser.add_argument('--exclude-pieces', default='309,156', help='Comma-separated piece IDs held out from training')
    parser.add_argument('--epochs', type=int, default=22)
    parser.add_argument('--batch-size', type=int, default=64)
    parser.add_argument('--out-onnx', type=Path, default=ROOT / 'synpdf_182/models/mmr-presence-cnn.onnx')
    parser.add_argument('--out-keras', type=Path, default=ROOT / 'synpdf_182/models/mmr-presence-cnn.keras')
    args = parser.parse_args()

    exclude = {int(x) for x in args.exclude_pieces.split(',') if x.strip()}
    cache_path = args.dataset_dir / 'presence_crops.npz'
    X_u8, y, piece_ids, metric_ids, counts = build_or_load_dataset(args.dataset_dir, cache_path)

    holdout_mask = np.isin(piece_ids, list(exclude)) if exclude else np.zeros(len(y), dtype=bool)
    train_mask = ~holdout_mask
    X_tr = (X_u8[train_mask].astype(np.float32) / 255.0)[..., None]
    y_tr = y[train_mask].astype(np.float32)

    # Split a small piece-stratified validation set from training if holdout is empty, else evaluate on holdout too
    pos_idx = np.where(y_tr == 1)[0]
    neg_idx = np.where(y_tr == 0)[0]
    print(f'Train set (excl {sorted(exclude)}): {len(y_tr)} total ({len(pos_idx)} pos, {len(neg_idx)} neg)')
    if holdout_mask.any():
        X_ho = (X_u8[holdout_mask].astype(np.float32) / 255.0)[..., None]
        y_ho = y[holdout_mask].astype(np.float32)
        pids_ho = piece_ids[holdout_mask]
        print(f'Holdout set ({sorted(exclude)}): {len(y_ho)} total ({int(y_ho.sum())} pos, {int((y_ho == 0).sum())} neg)')

    tf.keras.utils.set_random_seed(42)
    rng = np.random.RandomState(42)
    model = build_model()
    print(f'Model params: {model.count_params():,}')

    # Cosine learning rate schedule
    steps_per_epoch = max(60, int(np.ceil((len(pos_idx) * 4) / args.batch_size)))
    lr_sched = tf.keras.optimizers.schedules.CosineDecay(
        initial_learning_rate=1.5e-3,
        decay_steps=args.epochs * steps_per_epoch,
        alpha=0.05,
    )
    model.compile(
        optimizer=tf.keras.optimizers.Adam(learning_rate=lr_sched),
        loss=tf.keras.losses.BinaryCrossentropy(label_smoothing=0.02),
        metrics=['accuracy'],
    )

    # Train with balanced batches (1:3 pos:neg) + hard-negative mining after epoch 8
    hard_neg_weights = np.ones(len(neg_idx), dtype=np.float64)
    best_score = -1.0

    for ep in range(1, args.epochs + 1):
        # Refresh hard-negative weights every 5 epochs starting at epoch 8
        if ep in (8, 13, 18):
            neg_preds = model.predict(X_tr[neg_idx], batch_size=512, verbose=0).ravel()
            # Upweight false positives / borderline negatives strongly
            hard_neg_weights = 1.0 + 18.0 * (neg_preds ** 2) + 40.0 * (neg_preds > 0.25).astype(np.float64)

        p_neg = hard_neg_weights / hard_neg_weights.sum()
        losses = []
        n_pos_b = args.batch_size // 4
        n_neg_b = args.batch_size - n_pos_b
        for _ in range(steps_per_epoch):
            pi = rng.choice(pos_idx, size=n_pos_b, replace=True)
            ni = neg_idx[rng.choice(len(neg_idx), size=n_neg_b, replace=True, p=p_neg)]
            bx = np.concatenate([X_tr[pi], X_tr[ni]], axis=0)
            by = np.concatenate([np.ones(n_pos_b, np.float32), np.zeros(n_neg_b, np.float32)], axis=0)
            bx = augment_batch(bx, rng)
            loss, _ = model.train_on_batch(bx, by)
            losses.append(float(loss))

        if ep in (1, 5, 10, 14, 18, args.epochs) or ep >= args.epochs - 3:
            msg = f'Epoch {ep:02d}/{args.epochs} | loss={np.mean(losses):.4f}'
            if holdout_mask.any():
                hp = model.predict(X_ho, batch_size=512, verbose=0).ravel()
                for thr in (0.30, 0.50, 0.70):
                    tp = int(((hp >= thr) & (y_ho == 1)).sum())
                    fn = int(((hp < thr) & (y_ho == 1)).sum())
                    fp = int(((hp >= thr) & (y_ho == 0)).sum())
                    rec = 100.0 * tp / max(1, tp + fn)
                    prec = 100.0 * tp / max(1, tp + fp)
                    if thr == 0.50:
                        f1 = 2 * prec * rec / max(1e-6, prec + rec)
                        msg += f' | HO@0.5: rec={rec:.1f}% prec={prec:.1f}% (FP={fp}, FN={fn}, F1={f1:.1f})'
                        if f1 > best_score and ep >= 10:
                            best_score = f1
                            model.save(args.out_keras)
            else:
                if ep == args.epochs:
                    model.save(args.out_keras)
            print(msg, flush=True)

    if not args.out_keras.is_file():
        model.save(args.out_keras)

    # Detailed holdout report by piece
    if holdout_mask.any():
        best_model = tf.keras.models.load_model(args.out_keras)
        hp = best_model.predict(X_ho, batch_size=512, verbose=0).ravel()
        print('\n=== Best Holdout Breakdown ===')
        for pid in sorted(exclude):
            m = pids_ho == pid
            if not m.any():
                continue
            yp, yt = hp[m], y_ho[m]
            for thr in (0.30, 0.50, 0.70, 0.85):
                tp = int(((yp >= thr) & (yt == 1)).sum())
                fn = int(((yp < thr) & (yt == 1)).sum())
                fp = int(((yp >= thr) & (yt == 0)).sum())
                tn = int(((yp < thr) & (yt == 0)).sum())
                print(f'  piece {pid} @ {thr:.2f}: recall={tp}/{tp+fn} ({100*tp/max(1,tp+fn):.1f}%) | prec={tp}/{max(1,tp+fp)} ({100*tp/max(1,tp+fp):.1f}%) | FP={fp}/{fp+tn} ({100*fp/max(1,fp+tn):.2f}%)')

    export_onnx(args.out_keras, args.out_onnx)


if __name__ == '__main__':
    main()
