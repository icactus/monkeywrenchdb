"""Train and review a count CNN on crops bounded by printed barlines."""

import argparse
import base64
import csv
from dataclasses import asdict, dataclass
import hashlib
from html import escape
from io import BytesIO
import json
import os
from pathlib import Path

os.environ.setdefault('TF_CPP_MIN_LOG_LEVEL', '2')
os.environ.setdefault('TF_NUM_INTRAOP_THREADS', '4')
os.environ.setdefault('TF_NUM_INTEROP_THREADS', '2')

import cv2
import fitz
import numpy as np
from PIL import Image


ROOT = Path(__file__).resolve().parents[1]
HEIGHT, WIDTH = 72, 96
ABOVE_STAFF, BELOW_TOP_LINE = 3.2, 6.6
FIRST_STAFF_ROW = round((HEIGHT - 1) * ABOVE_STAFF / (ABOVE_STAFF + BELOW_TOP_LINE))
LAST_STAFF_ROW = round((HEIGHT - 1) * (ABOVE_STAFF + 4) / (ABOVE_STAFF + BELOW_TOP_LINE))
RENDER_WIDTH = 2000
NEGATIVES_PER_REST = 6


@dataclass(frozen=True)
class Span:
    source: str
    page: int
    staff: int
    left: float
    right: float
    count: int


def printed_spans(bars, rest_splits):
    """Recover printed intervals and counts from the editor's virtual divisions."""
    if len(bars) < 2:
        return
    marked = {round(abs(x), 4) for x in rest_splits}
    left = bars[0]
    count = 1
    for index, right in enumerate(bars[1:], 1):
        if index < len(bars) - 1 and round(abs(right), 4) in marked:
            count += 1
            continue
        if left >= 0 and right > left and 1 <= count <= 99:
            yield left, right, count
        left, count = right, 1


def is_manual_tacet(staff, left, right):
    """Only explicit editor marks identify TACET. A model guess is not a label."""
    return any(left < x < right for x in staff.get('tacetXs') or [])


def count_training_spans(staff, bars):
    """A TACET's playback duration cannot supply a printed count label."""
    for left, right, count in printed_spans(bars, staff.get('restSplitXs', [])):
        if not is_manual_tacet(staff, left, right):
            yield left, right, count


def staff_edges(staff):
    lines = staff['cs']
    if staff.get('autoDivisi') or staff.get('trainingDivisi') or len(lines) not in (2, 5):
        return None
    left, right = staff.get('csl') or lines, staff.get('csr') or lines
    if len(left) not in (2, 5) or len(right) not in (2, 5) or left[-1] <= left[0] or right[-1] <= right[0]:
        return None
    return np.array([left[0], left[-1]]), np.array([right[0], right[-1]])


def refine_local_staff(gray, x0, x1, est_top, est_bot):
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


def crop_span(gray, scale, staff, edges, left, right):
    x_start, x_end = staff['xs']['x1'], staff['xs']['x2']
    # Omit the printed bar strokes and follow the local staff slope.
    inset = min((right - left) / 10, 0.045 * np.mean([edge[1] - edge[0] for edge in edges]))
    xs = np.linspace(left + inset, right - inset, WIDTH, dtype=np.float32)
    ratio = np.clip((xs - x_start) / max(1, x_end - x_start), 0, 1)
    top, bottom = (1 - ratio) * edges[0][:, None] + ratio * edges[1][:, None]
    positions = np.linspace(-ABOVE_STAFF, BELOW_TOP_LINE, HEIGHT)[:, None]
    ys = top + positions * ((bottom - top) / 4)
    map_x = np.broadcast_to(xs * scale, (HEIGHT, WIDTH)).copy()
    return cv2.remap(gray, map_x, (ys * scale).astype(np.float32), cv2.INTER_LINEAR,
                     borderMode=cv2.BORDER_CONSTANT, borderValue=255)


def read_examples(pdf, metrics_file, pages=None):
    metrics = json.loads(metrics_file.read_text())
    if isinstance(metrics, dict):
        metrics = metrics['metrics']
    metric_width = float(metrics[0])
    if not np.isfinite(metric_width) or metric_width <= 0:
        raise ValueError(f'{metrics_file} has an invalid metric width')
    with fitz.open(pdf) as document:
        if pages is None and len(document) != len(metrics) - 1:
            raise ValueError(f'{pdf} and {metrics_file} have different page counts')
        for number in sorted(pages) if pages else range(1, len(document) + 1):
            if not 1 <= number < len(metrics) or number > len(document):
                raise ValueError(f'Missing page {number} in {pdf} or {metrics_file}')
            page_metrics = metrics[number]
            if not page_metrics:
                continue
            page = document[number - 1]
            render_scale = RENDER_WIDTH / page.rect.width
            pixmap = page.get_pixmap(matrix=fitz.Matrix(render_scale, render_scale), colorspace=fitz.csGRAY)
            gray = np.frombuffer(pixmap.samples, np.uint8).reshape(pixmap.height, pixmap.width)
            for index, (staff, bars) in enumerate(zip(page_metrics['cxs'], page_metrics['bxs'], strict=True), 1):
                edges = staff_edges(staff)
                if edges is None:
                    continue
                for left, right, count in count_training_spans(staff, bars):
                    if right - left < 2:
                        continue
                    yield (crop_span(gray, RENDER_WIDTH / metric_width, staff, edges, left, right),
                           Span(pdf.stem, number, index, left, right, count))


def load_catalog(args):
    records = json.loads(args.catalog.read_text())
    index = {}
    for record in records:
        source = f"metric-{record['metric_id']}"
        if source in index:
            raise ValueError(f'Duplicate reviewed part {source}')
        index[source] = record
    works = {int(record['piece_id']) for record in index.values()}
    if (not args.validation or not args.test or args.validation & args.test or
            (args.validation | args.test) - works or not works - args.validation - args.test):
        raise ValueError('Choose separate validation and test works from the catalog and leave training works')
    for source, record in index.items():
        work = int(record['piece_id'])
        split = 'test' if work in args.test else 'validation' if work in args.validation else 'train'
        yield source, split, record.get('pdf_sha256')


def prepare(args):
    args.output.mkdir(parents=True, exist_ok=True)
    rows = []
    for source, split, expected_hash in load_catalog(args):
        pdf = args.pdf_dir / f'{source}.pdf'
        metrics = args.metrics_dir / f'{source}.json'
        if expected_hash:
            with pdf.open('rb') as source_file:
                current_hash = hashlib.file_digest(source_file, 'sha256').hexdigest()
            if current_hash != expected_hash:
                raise ValueError(f'{pdf} does not match the reviewed edition')
        examples = list(read_examples(pdf, metrics))
        rows.extend((image, span, split) for image, span in examples)
        print(source, split, len(examples), sum(span.count > 1 for _, span in examples), flush=True)
    images, spans, splits = zip(*rows, strict=True)
    np.savez_compressed(args.output / 'spans.npz', images=np.stack(images), split=splits)
    write_json(args.output / 'spans.json', [asdict(span) for span in spans])


def make_inputs(images, view):
    inputs = (255 - images).astype(np.float32)[..., None] / 255
    if view == 'symbol':
        inputs[:, :FIRST_STAFF_ROW] = 0
        inputs[:, LAST_STAFF_ROW + 1:] = 0
    elif view == 'number':
        inputs[:, FIRST_STAFF_ROW:LAST_STAFF_ROW + 1] = 0
    return inputs


def make_model(tf):
    layers = tf.keras.layers
    pixels = layers.Input(shape=(HEIGHT, WIDTH, 1), name='pixels')
    x = layers.RandomTranslation(0.06, 0.08, fill_mode='constant')(pixels)
    x = layers.RandomZoom(0.08, 0.08, fill_mode='constant')(x)
    for index, filters in enumerate((12, 24, 32)):
        x = layers.Conv2D(filters, 3, strides=2 if index == 0 else 1, padding='same', use_bias=False)(x)
        x = layers.BatchNormalization()(x)
        x = layers.ReLU()(x)
        if index > 0:
            x = layers.MaxPooling2D()(x)
    x = layers.Flatten()(x)
    x = layers.Dense(96, activation='relu')(x)
    x = layers.Dropout(0.25)(x)
    outputs = {'rest': layers.Dense(1, activation='sigmoid', name='rest')(x),
               'tens': layers.Dense(10, activation='softmax', name='tens')(x),
               'ones': layers.Dense(10, activation='softmax', name='ones')(x)}
    model = tf.keras.Model(pixels, outputs)
    model.compile(optimizer='adam', weighted_metrics=[], loss={'rest': 'binary_crossentropy',
                                         'tens': 'sparse_categorical_crossentropy',
                                         'ones': 'sparse_categorical_crossentropy'})
    return model


def targets(spans, balance):
    counts = np.array([span.count for span in spans])
    rest = counts > 1
    weights = rest.astype(np.float32)
    return ({'rest': rest.astype(np.float32), 'tens': counts // 10, 'ones': counts % 10},
            {'rest': np.where(rest, balance, 1).astype(np.float32),
             'tens': weights * balance, 'ones': weights * balance})


def training_batches(tf, inputs, labels, weights, seed):
    streams = []
    for label in (False, True):
        mask = labels['rest'].astype(bool) == label
        stream = tf.data.Dataset.from_tensor_slices((
            inputs[mask], {name: values[mask] for name, values in labels.items()},
            {name: values[mask] for name, values in weights.items()},
        ))
        streams.append(stream.shuffle(int(mask.sum()), seed=seed).repeat())
    # See roughly every marked rest each epoch while rotating ordinary measures.
    positive_share = 1 / (NEGATIVES_PER_REST + 1)
    return tf.data.Dataset.sample_from_datasets(
        streams, weights=[1 - positive_share, positive_share], seed=seed,
    ).batch(96).prefetch(1)


def predictions(model, images, view):
    values = model.predict(make_inputs(images, view), batch_size=128, verbose=0)
    tens, ones = values['tens'], values['ones']
    # The count heads form decimal digits so a count need not be a training class.
    possible = tens[:, :, None] * ones[:, None, :]
    possible = possible.reshape(-1, 100)
    possible[:, :2] = 0
    counts = possible.argmax(axis=1)
    rest = values['rest'].reshape(-1)
    score = rest * possible[np.arange(len(counts)), counts]
    return counts, score, rest


def evaluate(spans, counts, scores, threshold):
    truth = np.array([span.count for span in spans])
    accepted = scores >= threshold
    is_rest = truth > 1
    exact = accepted & is_rest & (counts == truth)
    suggestions = int(accepted.sum())
    return {'spans': len(spans), 'rests': int(is_rest.sum()), 'suggestions': suggestions,
            'exact': int(exact.sum()), 'false_rests': int((accepted & ~is_rest).sum()),
            'wrong_counts': int((accepted & is_rest & ~exact).sum()),
            'exact_precision': round(float(exact.sum() / suggestions), 4) if suggestions else None,
            'exact_recall': round(float(exact.sum() / is_rest.sum()), 4) if is_rest.any() else None}


def select_threshold(spans, counts, scores, minimum_precision):
    choices = []
    for threshold in np.unique(scores):
        stats = evaluate(spans, counts, scores, threshold)
        if stats['suggestions'] >= 10 and stats['exact_precision'] >= minimum_precision:
            choices.append((stats['exact'], -stats['suggestions'], float(threshold)))
    return max(choices)[2] if choices else 1.01


def write_json(path, value):
    path.write_text(json.dumps(value, indent=2) + '\n')


def write_review(output, images, spans, result, threshold, reviewed):
    counts, scores, rest_scores = result
    rows = []
    for span, count, score, rest in zip(spans, counts, scores, rest_scores, strict=True):
        row = asdict(span)
        reviewed_count = row.pop('count')
        row['reviewed_count'] = reviewed_count if reviewed else None
        row.update(predicted_count=int(count), score=float(score), rest_score=float(rest), suggested=bool(score >= threshold))
        rows.append(row)
    output.mkdir(parents=True, exist_ok=True)
    write_json(output / 'predictions.json', rows)
    if reviewed:
        indices = [i for i, row in enumerate(rows) if row['suggested'] or row['reviewed_count'] > 1]
    else:
        indices = sorted(range(len(rows)), key=lambda i: scores[i], reverse=True)[:200]
    cards = []
    for index in indices:
        row = rows[index]
        stream = BytesIO()
        Image.fromarray(images[index]).save(stream, format='PNG')
        data = base64.b64encode(stream.getvalue()).decode('ascii')
        label = f"{escape(row['source'])} · page {row['page']} · staff {row['staff']} · x {row['left']:g}"
        estimate = f"CNN {row['predicted_count']} · score {row['score']:.2f}"
        if reviewed:
            estimate += f" · reviewed {row['reviewed_count']}"
        outcome = 'suggested' if row['suggested'] else 'below threshold'
        cards.append(f'<figure><img src="data:image/png;base64,{data}" alt="Measure crop">'
                     f'<figcaption>{label}<br>{estimate} · {outcome}</figcaption></figure>')
    (output / 'review.html').write_text('''<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>Multimeasure rest review</title>
<style>body{font:16px system-ui;margin:2rem;background:#f5f4ef;color:#17211e}
main{display:grid;grid-template-columns:repeat(auto-fill,minmax(245px,1fr));gap:1rem}
figure{margin:0;background:white;border:1px solid #ccc;padding:.75rem}img{width:100%;height:auto}
figcaption{font-size:.85rem;line-height:1.6}</style><body><h1>Multimeasure rest review</h1>'''
        + f'<p>{len(rows):,} spans · suggestion threshold {threshold:.3f}</p><main>' + '\n'.join(cards) + '</main></body></html>')


def train(args):
    import tensorflow as tf

    if not 0 < args.precision <= 1 or args.epochs < 1:
        raise ValueError('Use a precision target between 0 and 1 and at least one epoch')
    tf.keras.utils.set_random_seed(args.seed)
    args.output.mkdir(parents=True, exist_ok=True)
    with np.load(args.dataset / 'spans.npz', allow_pickle=False) as cache:
        images, splits = cache['images'], cache['split']
    spans = [Span(**row) for row in json.loads((args.dataset / 'spans.json').read_text())]
    if len(images) != len(spans) or len(images) != len(splits):
        raise ValueError('Image cache and span metadata differ in length')
    if images.shape[1:] != (HEIGHT, WIDTH):
        raise ValueError('The crop size changed. Run prepare again for this model')
    masks = {split: splits == split for split in ('train', 'validation', 'test')}
    split_spans = {split: [spans[i] for i in np.flatnonzero(mask)] for split, mask in masks.items()}
    positives = sum(span.count > 1 for span in split_spans['train'])
    if not 0 < positives < len(split_spans['train']) or any(not rows for rows in split_spans.values()):
        raise ValueError('Training needs marked rests, ordinary measures, and nonempty validation and test splits')
    balance = float(NEGATIVES_PER_REST)
    train_y, train_weights = targets(split_spans['train'], balance)
    val_y, val_weights = targets(split_spans['validation'], balance)
    weights_path, log_path = args.output / 'best.weights.h5', args.output / 'epochs.csv'
    model = make_model(tf)
    if not args.evaluate_checkpoint:
        batches = training_batches(tf, make_inputs(images[masks['train']], args.view), train_y, train_weights, args.seed)
        model.fit(batches, steps_per_epoch=int(np.ceil((NEGATIVES_PER_REST + 1) * positives / 96)),
                  validation_data=(make_inputs(images[masks['validation']], args.view), val_y, val_weights),
                  epochs=args.epochs, verbose=2, callbacks=[
                      tf.keras.callbacks.ModelCheckpoint(str(weights_path), monitor='val_loss',
                                                         save_best_only=True, save_weights_only=True),
                      tf.keras.callbacks.CSVLogger(str(log_path)),
                      tf.keras.callbacks.EarlyStopping(monitor='val_loss', patience=4),
                  ])
    model.load_weights(str(weights_path))
    with log_path.open(newline='') as epoch_log:
        best = min(csv.DictReader(epoch_log), key=lambda row: float(row['val_loss']))
    result_val = predictions(model, images[masks['validation']], args.view)
    threshold = select_threshold(split_spans['validation'], *result_val[:2], args.precision)
    test_images = images[masks['test']]
    result_test = predictions(model, test_images, args.view)
    info = {'view': args.view, 'threshold': threshold, 'target_validation_precision': args.precision,
            'best_epoch': int(best['epoch']) + 1,
            'sources': {name: sorted({span.source for span in rows}) for name, rows in split_spans.items()},
            'validation': evaluate(split_spans['validation'], *result_val[:2], threshold),
            'test': evaluate(split_spans['test'], *result_test[:2], threshold),
            'test_at_thresholds': {str(value): evaluate(split_spans['test'], *result_test[:2], value)
                                   for value in (0.1, 0.25, 0.4, 0.6, 0.8, 0.9)}}
    model.save(str(args.output / 'model.keras'))
    write_json(args.output / 'summary.json', info)
    write_review(args.output / 'test', test_images, split_spans['test'], result_test, threshold, reviewed=True)
    print(json.dumps(info, indent=2))


def score(args):
    import tensorflow as tf

    info = json.loads((args.model / 'summary.json').read_text())
    examples = list(read_examples(args.pdf, args.metrics, args.pages))
    if not examples:
        raise ValueError('No eligible measure spans found')
    images, spans = zip(*examples, strict=True)
    images = np.stack(images)
    threshold = info['threshold'] if args.threshold is None else args.threshold
    if args.threshold is not None and not 0 <= threshold <= 1:
        raise ValueError('Choose a score threshold between 0 and 1')
    model = tf.keras.models.load_model(str(args.model / 'model.keras'), compile=False)
    result = predictions(model, images, info['view'])
    write_review(args.output, images, spans, result, threshold, reviewed=args.reviewed)
    if args.reviewed:
        stats = evaluate(spans, *result[:2], threshold)
        write_json(args.output / 'summary.json', stats)
        print(json.dumps(stats))
    print(f'{len(spans)} spans, {(result[1] >= threshold).sum()} suggestions')
    print(args.output / 'review.html')


def numbers(value):
    return {int(number) for number in value.split(',')}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    actions = parser.add_subparsers(dest='action', required=True)
    extract = actions.add_parser('prepare', help='cache crops from reviewed parts')
    extract.add_argument('--catalog', type=Path, required=True, help='JSON catalog with metric_id and piece_id')
    extract.add_argument('--pdf-dir', type=Path, default=ROOT / 'pdfs')
    extract.add_argument('--metrics-dir', type=Path, default=ROOT / 'data/metrics/cnn-training')
    extract.add_argument('--validation', type=numbers, required=True, help='validation piece IDs')
    extract.add_argument('--test', type=numbers, required=True, help='test piece IDs')
    extract.add_argument('--output', type=Path, required=True)
    extract.set_defaults(run=prepare)

    fit = actions.add_parser('train', help='train and evaluate on the cached splits')
    fit.add_argument('--dataset', type=Path, required=True)
    fit.add_argument('--output', type=Path, required=True)
    fit.add_argument('--view', choices=('full', 'number', 'symbol'), default='full')
    fit.add_argument('--epochs', type=int, default=20)
    fit.add_argument('--seed', type=int, default=46)
    fit.add_argument('--precision', type=float, default=0.95)
    fit.add_argument('--evaluate-checkpoint', action='store_true', help='benchmark the saved model and epoch log')
    fit.set_defaults(run=train)

    infer = actions.add_parser('score', help='review model predictions on a PDF and Edit Mode metrics')
    infer.add_argument('--model', type=Path, required=True)
    infer.add_argument('--pdf', type=Path, required=True)
    infer.add_argument('--metrics', type=Path, required=True)
    infer.add_argument('--pages', type=numbers, help='comma-separated one-based page numbers')
    infer.add_argument('--threshold', type=float, help='override the validation threshold for visual review')
    infer.add_argument('--reviewed', action='store_true', help='evaluate exact counts using the saved rest splits')
    infer.add_argument('--output', type=Path, required=True)
    infer.set_defaults(run=score)

    args = parser.parse_args()
    args.run(args)


if __name__ == '__main__':
    main()
