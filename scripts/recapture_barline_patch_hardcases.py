#!/usr/bin/env python3
"""Match archived correction coordinates to current live PDF.js CNN candidates.

The input shard supplies labels and locations only. Every output patch comes from
the current browser detector; unmatched locations are reported, never synthesized.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile
import threading

import numpy as np

import run_barline_cnn_browser_benchmark as benchmark


BROWSER_SCRIPT = r"""
<script>
(async function () {
    const input = INPUT_JSON;
    const canvas = document.getElementById('page-canvas');
    const output = {ok: true, rows: [], skipped: [], pages: []};
    try {
        const resources = await BarlinePatchCNN.loadAsync();
        if (!resources?.metadata || (!resources.session && !resources.workerPool)) {
            throw new Error('ONNX runtime unavailable');
        }
        const metadata = resources.metadata;
        if (JSON.stringify(metadata.input_shape) !== '[64,32,1]' ||
            metadata.crop_config.x_spatiums !== 1.5 || metadata.crop_config.y_spatiums !== 1)
            throw new Error('Expected the fixed binary 64x32 / 3x6-spatium crop');
        const pdf = await pdfjsLib.getDocument('../../pdfs/' + input.source + '.pdf').promise;
        for (const pageIndex of [...new Set(input.rows.map(row => row.page_index))]) {
            const page = await pdf.getPage(pageIndex + 1);
            const pageWidth = page._pageInfo && page._pageInfo.view
                ? page._pageInfo.view[2] : page.getViewport({scale: 1}).width;
            const viewport = page.getViewport({scale: input.width / pageWidth});
            canvas.width = viewport.width;
            canvas.height = viewport.height;
            const context = canvas.getContext('2d', {alpha: false});
            await page.render({canvasContext: context, viewport}).promise;
            opt$$module$synpdf = Object.assign({}, opt_default$$module$synpdf, {
                advncd: 1, fixwd: input.width, pagewd: input.width, onestf: 1, seln: 0, skipn: 0
            });
            skipn$$module$synpdf = 0;
            witArr$$module$synpdf = [];
            const livePage = countPixMultiBands$$module$synpdf(canvas, 0);
            const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
            const centers = livePage.cxs.map(system => {
                const lines = system.cs || system.csl.map((y, i) => (y + system.csr[i]) / 2);
                return (Math.min(...lines) + Math.max(...lines)) / 2;
            });
            const systemCache = new Map();
            for (const row of input.rows.filter(row => row.page_index === pageIndex)) {
                const center = (row.staff_top + row.staff_bot) / 2;
                const order = centers.map((y, i) => ({i, distance: Math.abs(y - center)}))
                    .sort((a, b) => a.distance - b.distance);
                if (!order.length || order[0].distance > Math.max(20, 3 * row.spatium)) {
                    output.skipped.push({row_index: row.row_index, reason: 'geometry_miss'});
                    continue;
                }
                const liveIndex = order[0].i;
                if (!systemCache.has(liveIndex)) {
                    const system = JSON.parse(JSON.stringify(livePage.cxs[liveIndex]));
                    const boundaries = livePage.bxs[liveIndex];
                    if (Array.isArray(boundaries) && boundaries.length >= 2) {
                        system.xs = {x1: Math.round(Math.abs(boundaries[0])),
                            x2: Math.round(Math.abs(boundaries[boundaries.length - 1]))};
                    }
                    let specs = [];
                    const original = BarlinePatchCNN.predictBatchCandidatesAsync;
                    BarlinePatchCNN.predictBatchCandidatesAsync = function (data, stride, width, candidates) {
                        specs = candidates.map(candidate => Object.assign({}, candidate));
                        return original.apply(BarlinePatchCNN, arguments);
                    };
                    try {
                        await BarlineDetectV2.findBarLinesV2(system, canvas.width * 4, pixels, canvas.width, {
                            allowV1Fallback: false, classifierMode: 'cnn_only', cnnThreshold: 0.62
                        });
                    } finally {
                        BarlinePatchCNN.predictBatchCandidatesAsync = original;
                    }
                    systemCache.set(liveIndex, {specs, system});
                }
                const {specs, system} = systemCache.get(liveIndex);
                const matches = specs.filter(spec => {
                    const gap = Math.max(3, Math.round(3 * spec.spatium));
                    return Math.abs(spec.xCol - row.x) <= input.tolerance &&
                        Math.abs(spec.xCol - system.xs.x1) >= gap &&
                        Math.abs(spec.xCol - system.xs.x2) >= gap;
                }).sort((a, b) => Math.abs(a.xCol - row.x) - Math.abs(b.xCol - row.x));
                if (!matches.length) {
                    output.skipped.push({row_index: row.row_index, reason: 'proposal_miss'});
                    continue;
                }
                const spec = matches[0];
                const patch = BarlinePatchCNN.cropCandidatePatch(pixels, canvas.width * 4,
                    canvas.width, spec.xCol, spec.staffTop, spec.staffBot, spec.spatium, 1.5, 1, 32, 64);
                if (!patch) throw new Error('Invalid matched candidate patch');
                const bytes = Uint8Array.from(patch, value => value >= 0.5 ? 1 : 0);
                output.rows.push({row_index: row.row_index, page_index: pageIndex,
                    live_system_index: liveIndex, x: spec.xCol, spatium: spec.spatium,
                    staff_top: spec.staffTop, staff_bot: spec.staffBot,
                    x_distance: Math.abs(spec.xCol - row.x), system_distance: order[0].distance,
                    patchBase64: btoa(String.fromCharCode.apply(null, bytes))});
            }
            output.pages.push({page_index: pageIndex, width: canvas.width, height: canvas.height,
                detected_systems: centers.length});
            page.cleanup();
            canvas.width = 1;
            canvas.height = 1;
        }
        await pdf.destroy();
    } catch (error) {
        output.ok = false;
        output.error = error.stack || String(error);
    }
    await fetch('/__barline_benchmark_result', {method: 'POST', body: JSON.stringify(output)});
})();
</script></body></html>
"""


def recapture(input_path, output_path, report_path, width=1000, tolerance=6, timeout=300):
    with np.load(input_path, allow_pickle=False) as shard:
        original = {key: shard[key].copy() for key in shard.files}
    sources = np.unique(original['source_id'])
    if len(sources) != 1 or not benchmark.SOURCE_RE.fullmatch(str(sources[0])):
        raise ValueError('Input must contain one valid source document')
    source = str(sources[0])
    rows = [{key: float(original[key][index]) for key in
             ('x', 'staff_top', 'staff_bot', 'spatium')} |
            {'row_index': index, 'page_index': int(original['page_index'][index])}
            for index in range(len(original['labels']))]
    page_path = benchmark.REPO_ROOT / 'synpdf_182/editmode/barline-cnn-benchmark.html'
    prefix = page_path.read_text().split('    <script>\n    (function () {', 1)[0]
    payload = {'source': source, 'width': width, 'tolerance': tolerance, 'rows': rows}
    html = (prefix + BROWSER_SCRIPT.replace('INPUT_JSON', json.dumps(payload))).encode()
    state = benchmark.BenchmarkState()
    parent_handler = benchmark.make_handler(state)

    class Handler(parent_handler):
        def do_GET(self):
            if self.path == '/synpdf_182/editmode/__hardcase_recrop.html':
                self.send_response(200)
                self.send_header('Content-Type', 'text/html; charset=utf-8')
                self.send_header('Content-Length', str(len(html)))
                self.end_headers()
                self.wfile.write(html)
            else:
                super().do_GET()

    server = benchmark.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    chrome = benchmark.find_chrome(None)
    try:
        with tempfile.TemporaryDirectory(prefix='barline-hardcase-recapture-') as profile:
            with tempfile.TemporaryFile(mode='w+t') as stderr:
                process = subprocess.Popen([chrome, '--headless=new', '--disable-gpu',
                    '--disable-dev-shm-usage', '--disable-extensions', '--no-first-run',
                    f'--user-data-dir={profile}',
                    f'http://127.0.0.1:{server.server_address[1]}/synpdf_182/editmode/__hardcase_recrop.html'],
                    stdout=subprocess.DEVNULL, stderr=stderr, start_new_session=True)
                try:
                    completed = state.event.wait(timeout)
                finally:
                    benchmark.stop_process_group(process)
                if not completed:
                    stderr.seek(0)
                    raise RuntimeError('Browser timed out: ' + stderr.read()[-2000:])
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=2)
    result = state.result
    if not result or not result.get('ok'):
        raise RuntimeError(str(result))
    captured = sorted(result['rows'], key=lambda row: row['row_index'])
    if not captured:
        raise RuntimeError('No current live candidates matched')
    indices = [row['row_index'] for row in captured]
    data = {key: value[indices] for key, value in original.items() if len(value) == len(rows)}
    data['patches'] = np.stack([np.frombuffer(base64.b64decode(row['patchBase64'], validate=True),
        dtype=np.uint8).reshape(64, 32) for row in captured])
    for key in ('x', 'spatium', 'staff_top', 'staff_bot'):
        data[key] = np.array([row[key] for row in captured], dtype=np.float32)
    data['live_system_index'] = np.array([row['live_system_index'] for row in captured], dtype=np.int32)
    data['extraction_backend'] = np.full(len(indices), 'live_pdfjs_cnn_only', dtype='<U32')
    dependency_paths = [Path(__file__), Path(input_path), benchmark.REPO_ROOT / f'pdfs/{source}.pdf',
        page_path, *[benchmark.REPO_ROOT / 'synpdf_182/editmode' / name for name in
        ('barline-patch-cnn-runtime.js', 'barline-detect-v2.js', 'synpdf-edit-mode.js')],
        benchmark.REPO_ROOT / 'pdf.min.js', benchmark.REPO_ROOT / 'pdf.worker.min.js']
    dependencies = {str(path.resolve().relative_to(benchmark.REPO_ROOT)):
        hashlib.sha256(path.read_bytes()).hexdigest() for path in dependency_paths}
    chrome_version = subprocess.check_output([chrome, '--version'], text=True).strip()
    settings = {'width': width, 'tolerance': tolerance, 'chrome': chrome_version}
    fingerprint = hashlib.sha256(json.dumps({'dependencies': dependencies, 'settings': settings},
        sort_keys=True).encode()).hexdigest()
    data['extraction_fingerprint'] = np.full(len(indices), fingerprint, dtype='<U64')
    Path(output_path).parent.mkdir(parents=True, exist_ok=True)
    np.savez_compressed(output_path, **data)
    for row in result['rows']:
        row.pop('patchBase64')
    result.update({'input': str(input_path), 'output': str(output_path), 'settings': settings,
        'dependencies': dependencies, 'extraction_fingerprint': fingerprint,
        'input_rows': len(rows), 'captured_rows': len(indices),
        'unique_live_locations': len({(row['page_index'], row['live_system_index'], row['x'])
                                      for row in captured})})
    Path(report_path).parent.mkdir(parents=True, exist_ok=True)
    Path(report_path).write_text(json.dumps(result, indent=2) + '\n')
    print(json.dumps({key: result[key] for key in
        ('input_rows', 'captured_rows', 'unique_live_locations', 'skipped', 'output')}))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', type=Path, required=True)
    parser.add_argument('--out', type=Path, required=True)
    parser.add_argument('--report', type=Path, required=True)
    parser.add_argument('--render-width', type=int, default=1000)
    parser.add_argument('--tolerance', type=float, default=6)
    parser.add_argument('--timeout', type=float, default=300)
    args = parser.parse_args()
    recapture(args.input, args.out, args.report, args.render_width, args.tolerance, args.timeout)
