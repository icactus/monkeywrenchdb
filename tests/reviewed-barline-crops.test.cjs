const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const folder = path.join(__dirname, '../synpdf_182/editmode');
const read = name => fs.readFileSync(path.join(folder, name), 'utf8');
const [, benchmark] = read('barline-cnn-benchmark.html').match(/<script>(\s*\(function \(\) \{\s*'use strict';[\s\S]+?)<\/script>/);
const metadata = { input_shape: [64, 32, 1], crop_config: { x_spatiums: 1.5, y_spatiums: 1 } };

async function benchmarkReviewedStaff({ events, correctionsOnly }) {
    const width = correctionsOnly ? 2000 : 600;
    const height = 180;
    const lines = [60, 70, 80, 90, 100];
    const bars = [40, 300, 560];
    const xs = { x1: bars[0], x2: bars.at(-1) };
    const pixels = new Uint8ClampedArray(width * height * 4).fill(255);
    const ink = (x, y) => pixels.set([0, 0, 0, 255], (y * width + x) * 4);
    for (const y of lines) {
        for (let x = xs.x1; x <= xs.x2; x++) ink(x, y);
    }
    for (const x of [...bars, 240]) {
        for (let y = lines[0]; y <= lines.at(-1); y++) ink(x, y);
    }

    const truth = [width, {
        ...(correctionsOnly ? {} : { cnnTraining: { renderWidth: width, pdfSha256: 'fixture' } }),
        cnnCorrections: { pdfSha256: 'fixture', events: events.map(([x, label]) =>
            ({ page: 1, x: x * 1000 / width, y: 80 * 1000 / width, label })) },
        cxs: [{ cs: [lines[0], lines.at(-1)], csl: lines, csr: lines, xs }],
        bxs: [[40, 300, 450, 560]]
    }];
    const canvas = { getContext: () => ({ getImageData: () => ({ data: pixels }) }) };
    const page = {
        getViewport: () => ({ width, height }),
        render: () => ({ promise: Promise.resolve() }),
        cleanup() {}
    };
    const pdf = { numPages: 1, getPage: async () => page };
    const nodes = { 'page-canvas': canvas, status: {}, output: {} };
    const context = vm.createContext({
        console, performance, URLSearchParams, setTimeout, btoa,
        location: { search: '?sources=metric-1&includePatches=1' },
        document: { getElementById: id => nodes[id], documentElement: { dataset: {} } },
        pdfjsLib: { getDocument: () => ({ promise: Promise.resolve(pdf), async destroy() {} }) },
        opt_default$$module$synpdf: {}, opt$$module$synpdf: {}, skipn$$module$synpdf: 0, witArr$$module$synpdf: [],
        countPixMultiBands$$module$synpdf: () => ({ cxs: [{ cs: lines, xs }], bxs: [bars] })
    });
    context.window = context;
    for (const source of ['barline-detect-v2.js', 'barline-patch-cnn-runtime.js', 'barline-cnn-benchmark-exclusions.js']) {
        vm.runInContext(read(source), context, { filename: source });
    }
    context.BarlinePatchCNN.loadAsync = async () => ({ metadata, session: {} });
    context.BarlinePatchCNN.predictBatchCandidatesAsync = async (_pixels, _stride, _width, candidates) =>
        candidates.map(candidate => Math.abs(candidate.xCol - 240) < 4 ? 0.1 : 0.9);
    const result = await new Promise(resolve => {
        context.fetch = async (url, options) => {
            if (options.method === 'POST') resolve(JSON.parse(options.body));
            const payload = url.endsWith('barline-cnn-exclusions.json') ? { version: 1, sources: {} } : truth;
            return { ok: true, json: async () => payload };
        };
        vm.runInContext(benchmark, context, { filename: 'barline-cnn-benchmark.html' });
    });
    assert(result.ok, result.error);
    return { page: result.sources[0].pages[0], pixels, width, cnn: context.BarlinePatchCNN };
}

for (const correctionsOnly of [false, true]) {
    test(`explicit Live Edit corrections become hard cases for ${correctionsOnly ? 'older' : 'reviewed'} parts`, async () => {
        const events = [[240, 0], [300, 1], [300, 1], [300, 0], [450, 1]];
        const { page } = await benchmarkReviewedStaff({ events, correctionsOnly });
        const [{ candidates, unproposedTruth }] = page.reviewedCandidates;
        assert.deepEqual(unproposedTruth, [450]);
        assert.deepEqual(candidates.filter(candidate => candidate.trainingKind === 'hardcase')
            .map(candidate => [candidate.x, candidate.trainingLabel]), [[240, 0], [300, 1]]);
        if (correctionsOnly) assert.equal(candidates.length, 2);
    });
}
