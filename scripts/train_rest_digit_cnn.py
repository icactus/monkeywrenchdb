#!/usr/bin/env python3
"""Train a compact 28x28 11-class (0-9 + non-digit) ONNX CNN for multimeasure rest numerals."""

import argparse
import json
import os
import random
import subprocess
import sys
import time
from pathlib import Path

os.environ.setdefault('TF_CPP_MIN_LOG_LEVEL', '2')

import cv2
import fitz
import numpy as np
from PIL import Image, ImageDraw, ImageFont
import tensorflow as tf

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'scripts'))
import multimeasure_rest_cnn as mmr

FONT_CANDIDATES = [
    '/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf',
    '/usr/share/fonts/truetype/msttcorefonts/Times_New_Roman_Bold.ttf',
    '/usr/share/fonts/truetype/msttcorefonts/Times_New_Roman.ttf',
    '/usr/share/fonts/truetype/msttcorefonts/Times_New_Roman_Bold_Italic.ttf',
    '/usr/share/fonts/truetype/msttcorefonts/Georgia_Bold.ttf',
    '/usr/share/fonts/truetype/msttcorefonts/Georgia_Bold_Italic.ttf',
    '/usr/share/fonts/truetype/freefont/FreeSerifBold.ttf',
    '/usr/share/fonts/truetype/freefont/FreeSerifBoldItalic.ttf',
    '/usr/share/fonts/truetype/freefont/FreeSansBold.ttf',
    '/usr/share/fonts/truetype/liberation2/LiberationSerif-Bold.ttf',
    '/usr/share/fonts/truetype/liberation2/LiberationSerif-BoldItalic.ttf',
    '/usr/share/fonts/truetype/liberation2/LiberationSans-Bold.ttf',
    '/usr/share/fonts/truetype/liberation/LiberationSerif-Bold.ttf',
    '/usr/share/fonts/type1/gsfonts/c059016l.pfb',  # Century Schoolbook Bold
    '/usr/share/fonts/type1/gsfonts/c059013l.pfb',  # Century Schoolbook Roman
]

# Exclude I, l, O, o from non-digits because isolated vertical/oval strokes are indistinguishable from 1 and 0.
NON_DIGIT_CHARS = list('ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz()[].,-+#fmpz>^~/:;')


def normalize_blob(crop_gray):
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


def render_synthetic_glyph(ch, font, rng):
    img = Image.new('L', (56, 56), 255)
    draw = ImageDraw.Draw(img)
    bbox = draw.textbbox((0, 0), ch, font=font)
    w, h = bbox[2] - bbox[0], bbox[3] - bbox[1]
    if w <= 0 or h <= 0:
        return None
    draw.text((28 - w // 2 - bbox[0], 28 - h // 2 - bbox[1]), ch, fill=0, font=font)
    arr = np.array(img)
    # Mild rotation & shear to cover antique italic/engraved numerals
    ang = rng.uniform(-8.0, 8.0)
    M = cv2.getRotationMatrix2D((28, 28), ang, 1.0)
    M[0, 1] += rng.uniform(-0.14, 0.14)
    arr = cv2.warpAffine(arr, M, (56, 56), borderValue=255)
    # Aspect ratio stretch for narrow/wide vintage digits
    if rng.random() < 0.5:
        sx = rng.uniform(0.78, 1.22)
        nw = max(8, int(round(56 * sx)))
        arr = cv2.resize(arr, (nw, 56), interpolation=cv2.INTER_LINEAR)
    if rng.random() < 0.65:
        arr = cv2.GaussianBlur(arr, (3, 3), rng.uniform(0.3, 1.15))
    if rng.random() < 0.45:
        k = np.ones((2, 2), np.uint8)
        arr = cv2.erode(arr, k, iterations=1) if rng.random() < 0.55 else cv2.dilate(arr, k, iterations=1)
    if rng.random() < 0.60:
        arr = np.where(arr < rng.randint(105, 205), 0, 255).astype(np.uint8)
    ys, xs = np.where(arr < 200)
    if len(xs) < 4:
        return None
    return normalize_blob(arr[ys.min():ys.max() + 1, xs.min():xs.max() + 1])


def mine_real_catalog_digits(catalog_path, exclude_pieces, dataset_dir=None):
    """Mine real engraved digits from labeled catalog parts (excluding holdout pieces)."""
    items = []
    if dataset_dir is not None and (dataset_dir / 'manifest.json').is_file():
        manifest = json.loads((dataset_dir / 'manifest.json').read_text())['manifest']
        for rec in manifest:
            if rec.get('piece_id') in exclude_pieces:
                continue
            mid = rec['metric_id']
            met_p = dataset_dir / 'data/metrics' / f'{mid}.json'
            rel_pdf = rec['pdf_path'].replace('/home/monkcdmb/public_html/', '')
            pdf_p = dataset_dir / rel_pdf
            if pdf_p.is_file() and met_p.is_file():
                items.append((pdf_p, met_p))
    elif catalog_path.is_file():
        records = json.loads(catalog_path.read_text())
        for rec in records:
            if rec.get('piece_id') in exclude_pieces:
                continue
            src = f"metric-{rec['metric_id']}"
            pdf_p = ROOT / 'pdfs' / f'{src}.pdf'
            met_p = ROOT / 'data/metrics/cnn-training' / f'{src}.json'
            if pdf_p.is_file() and met_p.is_file():
                items.append((pdf_p, met_p))

    xs_real, ys_real = [], []
    for pdf_p, met_p in items:
        metrics = json.loads(met_p.read_text())
        mw = float(metrics[0])
        scale = 2000.0 / mw
        doc = fitz.open(pdf_p)
        grays = {}
        for pno in range(1, len(metrics)):
            page = metrics[pno]
            if not isinstance(page, dict):
                continue
            for staff, bars in zip(page.get('cxs') or [], page.get('bxs') or []):
                edges = mmr.staff_edges(staff)
                if edges is None:
                    continue
                for left, right, count in mmr.printed_spans(bars, staff.get('restSplitXs', [])):
                    if count < 2 or count > 299:
                        continue
                    if pno not in grays:
                        pm = doc[pno - 1].get_pixmap(
                            matrix=fitz.Matrix(2000 / doc[pno - 1].rect.width, 2000 / doc[pno - 1].rect.width),
                            colorspace=fitz.csGRAY,
                        )
                        grays[pno] = np.frombuffer(pm.samples, np.uint8).reshape(pm.height, pm.width)
                    gray = grays[pno]
                    x_start, x_end = staff['xs']['x1'], staff['xs']['x2']
                    r = np.clip((0.5 * (left + right) - x_start) / max(1, x_end - x_start), 0, 1)
                    top = float((1 - r) * edges[0][0] + r * edges[1][0]) * scale
                    bot = float((1 - r) * edges[0][1] + r * edges[1][1]) * scale
                    sp = (bot - top) / 4.0
                    inset = max(4, int(round(0.20 * sp)))
                    x0, x1 = max(0, int(round(left * scale)) + inset), min(gray.shape[1], int(round(right * scale)) - inset)
                    y0, y1 = max(0, int(round(top - 4.2 * sp))), max(1, int(round(top - 0.08 * sp)))
                    if x1 - x0 < 10 or y1 - y0 < 6:
                        continue
                    band = gray[y0:y1, x0:x1]
                    bw = (band < 165).astype(np.uint8)
                    bh, bw_w = band.shape
                    n_lbl, labels, stats, _ = cv2.connectedComponentsWithStats(bw, connectivity=8)
                    blobs = []
                    for lbl in range(1, n_lbl):
                        bx, by, w, h, area = stats[lbl]
                        if bx <= 0 or bx + w >= bw_w:
                            continue
                        if h < 0.72 * sp or h > 2.6 * sp or w < 0.15 * sp or w > 1.7 * sp or area < 0.11 * sp * sp:
                            continue
                        if bh - (by + h) > 2.2 * sp:
                            continue
                        sub = band[by:by + h, bx:bx + w].copy()
                        sub[labels[by:by + h, bx:bx + w] != lbl] = 255
                        blobs.append((bx, by + h, w, h, normalize_blob(sub)))
                    if not blobs:
                        continue
                    blobs.sort(key=lambda b: b[0])
                    # Group horizontal clusters
                    clusters = []
                    for b in blobs:
                        placed = False
                        for cl in clusters:
                            last = cl[-1]
                            if -0.2 * sp <= (b[0] - (last[0] + last[2])) <= 0.85 * sp and abs(b[1] - last[1]) <= 0.45 * sp:
                                cl.append(b)
                                placed = True
                                break
                        if not placed:
                            clusters.append([b])
                    digits_str = str(count)
                    # Only harvest unambiguous clusters matching exact digit count and closest to center
                    matching = [cl for cl in clusters if len(cl) == len(digits_str)]
                    if not matching:
                        continue
                    pref_cx = 0.55 * bw_w if abs(left - x_start) < 2.0 else 0.50 * bw_w
                    best_cl = min(matching, key=lambda cl: abs(0.5 * (cl[0][0] + cl[-1][0] + cl[-1][2]) - pref_cx))
                    for ch, blob_info in zip(digits_str, best_cl):
                        xs_real.append(blob_info[4])
                        ys_real.append(int(ch))
        doc.close()
    return xs_real, ys_real


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', type=Path, default=ROOT / 'synpdf_182/models/rest-digit-cnn.onnx')
    parser.add_argument('--keras-out', type=Path, default=ROOT / 'synpdf_182/models/rest-digit-cnn.keras')
    parser.add_argument('--catalog', type=Path, default=ROOT / 'artifacts/barline-prep-20261205/catalog-parts.json')
    parser.add_argument('--dataset-dir', type=Path, default=None, help='Optional manifest dataset directory with downloaded PDFs/metrics')
    parser.add_argument('--exclude-pieces', default='156,309', help='Comma-separated holdout piece IDs')
    parser.add_argument('--seed', type=int, default=42)
    args = parser.parse_args()

    t0 = time.time()
    rng = random.Random(args.seed)
    np.random.seed(args.seed)
    tf.random.set_seed(args.seed)

    fonts = [p for p in FONT_CANDIDATES if Path(p).is_file()]
    font_objs = [ImageFont.truetype(p, sz) for p in fonts for sz in (18, 22, 26, 30, 34)]
    print(f'Loaded {len(fonts)} fonts ({len(font_objs)} instances)', flush=True)

    X_list, y_list, w_list = [], [], []
    for d in range(10):
        for _ in range(900):
            g = render_synthetic_glyph(str(d), rng.choice(font_objs), rng)
            if g is not None:
                X_list.append(g)
                y_list.append(d)
                w_list.append(1.0)
    for _ in range(3200):
        g = render_synthetic_glyph(rng.choice(NON_DIGIT_CHARS), rng.choice(font_objs), rng)
        if g is not None:
            X_list.append(g)
            y_list.append(10)
            w_list.append(1.0)

    exclude = {int(v) for v in args.exclude_pieces.split(',') if v.strip()}
    real_x, real_y = mine_real_catalog_digits(args.catalog, exclude, dataset_dir=args.dataset_dir)
    print(f'Synthetic glyphs: {len(X_list)} | Real catalog digits (excl {sorted(exclude)}): {len(real_x)}', flush=True)
    for g, lbl in zip(real_x, real_y):
        X_list.append(g)
        y_list.append(lbl)
        w_list.append(2.5)  # upweight real engraved score digits

    X = np.stack(X_list)[..., None].astype(np.float32)
    y = np.array(y_list, dtype=np.int32)
    sw = np.array(w_list, dtype=np.float32)
    perm = np.random.permutation(len(X))
    X, y, sw = X[perm], y[perm], sw[perm]

    inp = tf.keras.Input(shape=(28, 28, 1), name='input')
    x = tf.keras.layers.Conv2D(24, 3, padding='same', activation='relu')(inp)
    x = tf.keras.layers.MaxPool2D(2)(x)
    x = tf.keras.layers.Conv2D(48, 3, padding='same', activation='relu')(x)
    x = tf.keras.layers.MaxPool2D(2)(x)
    x = tf.keras.layers.Conv2D(64, 3, padding='same', activation='relu')(x)
    x = tf.keras.layers.Flatten()(x)
    x = tf.keras.layers.Dense(64, activation='relu')(x)
    x = tf.keras.layers.Dropout(0.2)(x)
    out = tf.keras.layers.Dense(11, activation='softmax', name='probs')(x)
    model = tf.keras.Model(inp, out)
    model.compile(optimizer=tf.keras.optimizers.Adam(1.2e-3), loss='sparse_categorical_crossentropy', metrics=['accuracy'])
    hist = model.fit(X, y, sample_weight=sw, validation_split=0.1, epochs=10, batch_size=128,
                     callbacks=[tf.keras.callbacks.EarlyStopping(monitor='val_loss', patience=2, restore_best_weights=True)],
                     verbose=0)
    print(f'Trained in {time.time() - t0:.1f}s | best val_acc={max(hist.history["val_accuracy"]):.4f}', flush=True)

    args.keras_out.parent.mkdir(parents=True, exist_ok=True)
    model.save(args.keras_out)

    # Export to ONNX using the repo's existing .venv-onnx site-packages
    onnx_site = ROOT / '.venv-onnx/lib/python3.11/site-packages'
    env = os.environ.copy()
    if onnx_site.is_dir():
        env['PYTHONPATH'] = str(onnx_site) + (':' + env['PYTHONPATH'] if env.get('PYTHONPATH') else '')
    export_code = (
        'import tensorflow as tf, tf2onnx; from pathlib import Path; '
        f'm = tf.keras.models.load_model({str(args.keras_out)!r}); '
        'sig = (tf.TensorSpec((None, 28, 28, 1), tf.float32, name="input"),); '
        'om, _ = tf2onnx.convert.from_keras(m, input_signature=sig, opset=17); '
        f'Path({str(args.out)!r}).write_bytes(om.SerializeToString()); '
        f'print("Exported ONNX:", Path({str(args.out)!r}).stat().st_size, "bytes")'
    )
    subprocess.run([sys.executable, '-c', export_code], env=env, check=True)

    # Verify ONNX parity against Keras
    import onnxruntime as ort
    sess = ort.InferenceSession(str(args.out), providers=['CPUExecutionProvider'])
    sample = X[:32]
    k_pred = model.predict(sample, verbose=0)
    o_pred = sess.run(None, {sess.get_inputs()[0].name: sample})[0]
    max_diff = float(np.max(np.abs(k_pred - o_pred)))
    print(f'ONNX parity max_diff={max_diff:.2e}', flush=True)
    if max_diff > 1e-4:
        raise RuntimeError(f'ONNX parity check failed: {max_diff}')


if __name__ == '__main__':
    main()
