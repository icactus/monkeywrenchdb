const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const folder = path.join(__dirname, '../synpdf_182/editmode');
const onnxHelpersSource = fs.readFileSync(path.join(folder, 'onnx-runtime-helpers.js'), 'utf8');
const staffGeomSource = fs.readFileSync(path.join(folder, 'staff-geometry.js'), 'utf8');
const runtimeSource = fs.readFileSync(path.join(folder, 'barline-patch-cnn-runtime.js'), 'utf8');
const mmrSource = fs.readFileSync(path.join(folder, 'multimeasure-rest-detect.js'), 'utf8');
const fullScoreSource = fs.readFileSync(path.join(folder, 'fullscore-cnn-detect.js'), 'utf8');
const divisiSource = fs.readFileSync(path.join(folder, 'divisi-cnn-detect.js'), 'utf8');
const toolsSource = fs.readFileSync(path.join(folder, 'edit-mode-tools.js'), 'utf8');
const coreSource = fs.readFileSync(path.join(folder, 'synpdf-edit-mode.js'), 'utf8');
const corrSource = fs.readFileSync(path.join(folder, 'correction-log-tools.js'), 'utf8');
const autoSource = fs.readFileSync(path.join(folder, 'auto-barline-detection.js'), 'utf8');

function makeFakeTimerEnv() {
    let nextId = 1;
    const timers = new Map();
    return {
        timers,
        setTimeout(fn, ms) {
            const id = nextId++;
            timers.set(id, { fn, ms });
            return id;
        },
        clearTimeout(id) {
            timers.delete(id);
        },
        fireAll() {
            for (const [id, entry] of [...timers.entries()]) {
                timers.delete(id);
                entry.fn();
            }
        }
    };
}

function makeFakeWorkerClass(tracker) {
    return class FakeWorker {
        constructor(url) {
            this.url = url;
            this.terminated = false;
            this.initMessages = [];
            tracker.created.push(this);
        }
        postMessage(msg) {
            if (msg.type === 'init') {
                this.initMessages.push(msg);
                queueMicrotask(() => {
                    if (!this.terminated && this.onmessage) {
                        this.onmessage({ data: { type: 'ready' } });
                    }
                });
            } else if (msg.type === 'run') {
                queueMicrotask(() => {
                    if (!this.terminated && this.onmessage) {
                        const len = msg.stripWidth ? (msg.stripWidth >> 2) * 2 : (msg.batchSize || (msg.dims ? msg.dims[0] : 1));
                        const out = new Float32Array(len).fill(0.5);
                        this.onmessage({ data: { type: 'result', id: msg.id, buffer: out.buffer } });
                    }
                });
            }
        }
        terminate() {
            if (!this.terminated) {
                this.terminated = true;
                tracker.terminated++;
            }
        }
    };
}

test('BarlineFcnCNN and BarlinePatchCNN release worker pools on idle and explicit release(), and reload cleanly', async () => {
    const timerEnv = makeFakeTimerEnv();
    const tracker = { created: [], terminated: 0 };
    const FakeWorker = makeFakeWorkerClass(tracker);
    const context = vm.createContext({
        window: {},
        navigator: { hardwareConcurrency: 16 },
        location: { href: 'https://example.test/synpdf_182/editmode/synpdf-edit-mode.php' },
        URL: Object.assign(URL, { createObjectURL: () => 'blob:worker', revokeObjectURL() {} }),
        Blob,
        Worker: FakeWorker,
        setTimeout: timerEnv.setTimeout,
        clearTimeout: timerEnv.clearTimeout,
        fetch: async url => ({
            ok: true,
            json: async () => url.includes('fcn')
                ? { architecture: 'stride4_1d_fcn', strip_height: 64, horizontal_stride: 4, threshold: 0.45 }
                : { input_shape: [64, 32, 1], crop_config: { x_spatiums: 1.5, y_spatiums: 1.0 } },
            arrayBuffer: async () => new ArrayBuffer(16)
        }),
        ort: { env: { wasm: {} }, Tensor: function () {}, InferenceSession: { create: async () => ({}) } },
        BarlineFcnOnnxConfig: { enabled: true, modelUrl: '/fcn.onnx', metadataUrl: '/fcn.json', wasmRoot: '/wasm/', wasmWorkers: 2 },
        BarlinePatchCnnOnnxConfig: { enabled: true, modelUrl: '/patch.onnx', metadataUrl: '/patch.json', wasmRoot: '/wasm/', wasmWorkers: 2, webGpuEnabled: false },
        console: { log() {}, warn() {}, error() {} }
    });
    context.window = context;
    vm.runInContext(runtimeSource, context);

    // FCN pool respects wasmWorkers=2 and tears down on idle timer
    await context.BarlineFcnCNN.inferStripAsync(new Float32Array(64 * 16), 64, 16);
    assert.equal(tracker.created.length, 2);
    assert.equal(tracker.terminated, 0);
    assert.equal(context.BarlineFcnCNN.getBackendInfo(), 'wasm-pool(2w x 1t)');
    assert.equal(timerEnv.timers.size, 1);

    timerEnv.fireAll();
    assert.equal(tracker.terminated, 2, 'idle timeout should terminate FCN workers');
    assert.equal(context.BarlineFcnCNN.getBackendInfo(), 'uninitialized');

    // Patch pool respects wasmWorkers=2 and tears down immediately on release()
    const pixels = new Uint8ClampedArray(100 * 100 * 4).fill(255);
    await context.BarlinePatchCNN.predictBatchCandidatesAsync(
        pixels, 400, 100, [{ xCol: 50, staffTop: 20, staffBot: 60, spatium: 10 }]
    );
    assert.equal(tracker.created.length, 4);
    context.BarlinePatchCNN.release();
    assert.equal(tracker.terminated, 4, 'explicit release() should terminate Patch workers');
    assert.equal(context.BarlinePatchCNN.getBackendInfo(), 'uninitialized');

    // Reloading after release() works cleanly
    await context.BarlineFcnCNN.inferStripAsync(new Float32Array(64 * 16), 64, 16);
    assert.equal(tracker.created.length, 6);
    context.BarlineFcnCNN.release();
    assert.equal(tracker.terminated, 6);
});

test('MultimeasureRestDetect, FullScoreCnn, and DivisiCnn release workers and sessions on release() and idle timeout', async () => {
    const timerEnv = makeFakeTimerEnv();
    const tracker = { created: [], terminated: 0 };
    const FakeWorker = makeFakeWorkerClass(tracker);
    const releasedSessions = [];
    const createdSessions = [];

    const context = vm.createContext({
        window: {},
        navigator: { hardwareConcurrency: 12 },
        location: { href: 'https://example.test/synpdf_182/editmode/synpdf-edit-mode.php' },
        URL: Object.assign(URL, { createObjectURL: () => 'blob:worker', revokeObjectURL() {} }),
        Blob,
        Worker: FakeWorker,
        setTimeout: timerEnv.setTimeout,
        clearTimeout: timerEnv.clearTimeout,
        fetch: async () => ({
            ok: true,
            json: async () => ({ crop_config: { threshold: 0.45 } }),
            arrayBuffer: async () => new ArrayBuffer(16)
        }),
        ort: {
            env: { wasm: {} },
            Tensor: function (type, data, dims) { this.type = type; this.data = data; this.dims = dims; },
            InferenceSession: {
                create: async () => {
                    const id = createdSessions.length + 1;
                    const sess = {
                        id,
                        inputNames: ['in'],
                        outputNames: ['out'],
                        run: async feeds => ({ out: { data: new Float32Array(feeds.in.dims[0]).fill(0.5) } }),
                        release: async () => { releasedSessions.push(id); }
                    };
                    createdSessions.push(sess);
                    return sess;
                }
            }
        },
        RestDigitCnnOnnxConfig: { enabled: true, modelUrl: '/dig.onnx', presenceModelUrl: '/pres.onnx', wasmRoot: '/wasm/', wasmWorkers: 2 },
        FullScoreCnnOnnxConfig: { enabled: true, breakModelUrl: '/fs-brk.onnx', barlineModelUrl: '/fs-bar.onnx', wasmRoot: '/wasm/' },
        DivisiCnnOnnxConfig: { enabled: true, pairModelUrl: '/div-pair.onnx', barlineModelUrl: '/div-bar.onnx', mmrModelUrl: '/div-mmr.onnx', wasmRoot: '/wasm/' },
        console: { log() {}, warn() {}, error() {} }
    });
    context.window = context;
    vm.runInContext(onnxHelpersSource, context);
    vm.runInContext(staffGeomSource, context);
    vm.runInContext(mmrSource, context);
    vm.runInContext(fullScoreSource, context);
    vm.runInContext(divisiSource, context);

    await context.SynpdfMultimeasureRestDetect.loadAsync();
    assert.equal(tracker.created.length, 2, 'MMR worker pool respects wasmWorkers=2');
    await context.SynpdfFullScoreCnn.loadAsync();
    await context.SynpdfDivisiCnn.loadAsync();
    assert.equal(createdSessions.length, 5, '2 full-score + 3 divisi main-thread sessions');

    // Idle timeout releases all of them
    timerEnv.fireAll();
    assert.equal(tracker.terminated, 2, 'idle release terminates MMR worker pool');
    assert.equal(releasedSessions.length, 5, 'idle release releases all 5 main-thread sessions');

    // Re-load and test explicit release()
    await context.SynpdfFullScoreCnn.loadAsync();
    assert.equal(createdSessions.length, 7);
    context.SynpdfFullScoreCnn.release();
    assert.equal(releasedSessions.length, 7);
});

test('prepareBarlineDetectionModel loads only models needed for the active runMode and resets cleanly', async () => {
    const loaded = [];
    const context = vm.createContext({
        window: {},
        document: { hidden: true },
        requestAnimationFrame: fn => fn(),
        setTimeout: fn => fn(),
        BarlineFcnCNN: { isOnnxConfigured: () => true, loadAsync: async () => { loaded.push('fcn'); } },
        BarlinePatchCNN: { isOnnxConfigured: () => true, loadAsync: async () => { loaded.push('patch'); } },
        SynpdfMultimeasureRestDetect: { isAvailable: () => true, loadAsync: async () => { loaded.push('mmr'); } },
        SynpdfDivisiCnn: { isAvailable: () => true, loadAsync: async () => { loaded.push('divisi'); } },
        SynpdfFullScoreCnn: { isAvailable: () => true, loadAsync: async () => { loaded.push('fullscore'); } }
    });
    vm.runInContext(
        toolsSource.slice(toolsSource.indexOf('var barlineModelPreparation ='), toolsSource.indexOf('var barlineDetectionProgress =')),
        context
    );

    await context.prepareBarlineDetectionModel('full_score');
    assert.deepEqual(loaded, ['fullscore'], 'full_score must not spin up FCN, MMR, or Divisi');

    loaded.length = 0;
    await context.prepareBarlineDetectionModel('cnn_only');
    assert.deepEqual(loaded, ['fcn', 'mmr', 'divisi'], 'cnn_only must not load FullScoreCnn');

    loaded.length = 0;
    context.resetBarlineModelPreparation();
    await context.prepareBarlineDetectionModel('full_score');
    assert.deepEqual(loaded, ['fullscore'], 'reset allows re-preparing after release');
});

test('BarlinePageWorkerPool loads only mode-specific ONNX models and releases old pool on mode switch', async () => {
    const fetchedUrls = [];
    const tracker = { created: [], terminated: 0 };
    const FakeWorker = makeFakeWorkerClass(tracker);

    const context = vm.createContext({
        window: {},
        navigator: { hardwareConcurrency: 16 },
        location: { href: 'https://example.test/synpdf_182/editmode/synpdf-edit-mode.php' },
        document: {
            scripts: [
                { src: 'https://example.test/synpdf_182/editmode/barline-patch-cnn-runtime.js' },
                { src: 'https://example.test/synpdf_182/editmode/barline-detect-v2.js' },
                { src: 'https://example.test/synpdf_182/editmode/multimeasure-rest-detect.js' },
                { src: 'https://example.test/synpdf_182/editmode/divisi-cnn-detect.js' },
                { src: 'https://example.test/synpdf_182/editmode/fullscore-cnn-detect.js' },
                { src: 'https://example.test/synpdf_182/editmode/synpdf-edit-mode.js' },
                { src: 'https://example.test/synpdf_182/editmode/edit-mode-tools.js' }
            ],
            addEventListener() {}
        },
        URL: Object.assign(URL, { createObjectURL: () => 'blob:pagepool', revokeObjectURL() {} }),
        Blob,
        Worker: FakeWorker,
        setTimeout: () => 1,
        clearTimeout() {},
        fetch: async url => {
            fetchedUrls.push(String(url));
            return {
                ok: true,
                text: async () => 'function dummyFn() {\n  return 1;\n}\n',
                json: async () => ({ threshold: 0.45 }),
                arrayBuffer: async () => new ArrayBuffer(16)
            };
        },
        BarlinePatchCnnOnnxConfig: { enabled: true, modelUrl: '../models/barline-patch-cnn-3x6.onnx', metadataUrl: '../models/barline-patch-cnn-3x6.onnx.json', wasmRoot: '/wasm/' },
        BarlineFcnOnnxConfig: { enabled: true, modelUrl: '../models/barline-fcn-s4-area.onnx', metadataUrl: '../models/barline-fcn-s4-area.onnx.json', wasmRoot: '/wasm/' },
        RestDigitCnnOnnxConfig: { enabled: true, modelUrl: '../models/rest-digit-cnn.onnx', presenceModelUrl: '../models/mmr-presence-cnn.onnx', wasmRoot: '/wasm/' },
        DivisiCnnOnnxConfig: { enabled: true, pairModelUrl: '../models/divisi-pair-cnn.onnx', barlineModelUrl: '../models/divisi-barline-cnn.onnx', barlineMetaUrl: '../models/divisi-barline-cnn.onnx.json', mmrModelUrl: '../models/divisi-mmr-presence-cnn.onnx', wasmRoot: '/wasm/' },
        FullScoreCnnOnnxConfig: { enabled: true, breakModelUrl: '../models/fullscore-break-cnn.onnx', breakMetaUrl: '../models/fullscore-break-cnn.onnx.json', barlineModelUrl: '../models/fullscore-barline-cnn.onnx', barlineMetaUrl: '../models/fullscore-barline-cnn.onnx.json', wasmRoot: '/wasm/' },
        batchDetectionInProgress: false,
        console: { log() {}, warn() {}, error() {} }
    });
    context.window = context;

    const poolSlice = toolsSource.slice(
        toolsSource.indexOf('    var barlinePageWorkerPoolState ='),
        toolsSource.indexOf('    async function runPageBarlineDetection(')
    );
    vm.runInContext(poolSlice, context);

    // 1. Full-score pool: only fullscore models, max 4 workers, no part models
    const fsPool = await context.getBarlinePageWorkerPool('full_score');
    assert.equal(fsPool.workerCount, 4, 'full_score caps page workers at 4');
    assert.equal(tracker.created.length, 4);
    assert.ok(fetchedUrls.some(u => u.includes('fullscore-break-cnn.onnx')));
    assert.ok(fetchedUrls.some(u => u.includes('fullscore-barline-cnn.onnx')));
    assert.ok(!fetchedUrls.some(u => u.includes('barline-fcn-s4-area.onnx')), 'full_score skips FCN');
    assert.ok(!fetchedUrls.some(u => u.includes('barline-patch-cnn-3x6.onnx')), 'full_score skips Patch CNN');
    assert.ok(!fetchedUrls.some(u => u.includes('mmr-presence-cnn.onnx')), 'full_score skips MMR');
    assert.ok(!fetchedUrls.some(u => u.includes('divisi-pair-cnn.onnx')), 'full_score skips Divisi');
    const fsInit = tracker.created[0].initMessages[0];
    assert.ok(fsInit.fsBreakBuffer && fsInit.fsBarBuffer);
    assert.equal(fsInit.fcnModelBuffer, null);
    assert.equal(fsInit.barlineModelBuffer, null);
    assert.equal(fsInit.mmrPresBuffer, null);
    assert.equal(fsInit.divPairBuffer, null);

    // 2. Switching to cnn_only releases the 4 full-score workers and loads only part models (FCN + MMR + Divisi, no FullScore, no redundant Patch CNN)
    fetchedUrls.length = 0;
    const partPool = await context.getBarlinePageWorkerPool('cnn_only');
    assert.equal(tracker.terminated, 4, 'switching mode destroys previous pool workers');
    assert.equal(partPool.workerCount, 6);
    assert.ok(fetchedUrls.some(u => u.includes('barline-fcn-s4-area.onnx')));
    assert.ok(fetchedUrls.some(u => u.includes('mmr-presence-cnn.onnx')));
    assert.ok(fetchedUrls.some(u => u.includes('divisi-pair-cnn.onnx')));
    assert.ok(!fetchedUrls.some(u => u.includes('fullscore-break-cnn.onnx')), 'cnn_only skips FullScore break');
    assert.ok(!fetchedUrls.some(u => u.includes('fullscore-barline-cnn.onnx')), 'cnn_only skips FullScore barline');
    assert.ok(!fetchedUrls.some(u => u.includes('barline-patch-cnn-3x6.onnx')), 'cnn_only with FCN skips redundant Patch CNN');

    context.releaseBarlinePageWorkerPool();
    assert.equal(tracker.terminated, 10);
});

test('runAllPagesBarlineDetection never leaks extra PDF.js tasks when getData() resolves after batch finishes', async () => {
    let resolveGetData;
    const getDataPromise = new Promise(resolve => { resolveGetData = resolve; });
    const createdTasks = [];
    const makePage = () => ({
        _pageInfo: { view: [0, 0, 1000, 1400] },
        getAnnotations: async () => [],
        getViewport: ({ scale }) => ({ width: 1000 * scale, height: 1400 * scale }),
        cleanup() {}
    });

    const context = vm.createContext({
        batchDetectionInProgress: false,
        divisiSplitInProgress: false,
        deMetriek$$module$synpdf: [1000, { cxs: [], bxs: [] }],
        opt$$module$synpdf: { onestf: 0, fixwd: 1000 },
        pdfDoc$$module$synpdf: {
            numPages: 6,
            getPage: async () => makePage(),
            getPermissions: async () => null,
            getData: () => getDataPromise
        },
        pdfjsLib: {
            getDocument: () => {
                const task = {
                    destroyed: false,
                    promise: Promise.resolve({ getPage: async () => makePage() }),
                    async destroy() { this.destroyed = true; }
                };
                createdTasks.push(task);
                return task;
            }
        },
        renderMetricPage$$module$synpdf: async (_page, canvas, width) => { canvas.width = width; canvas.height = 10; },
        document: {
            createElement: () => ({
                width: 0, height: 0,
                getContext: () => ({ getImageData: () => ({ data: new Uint8ClampedArray(1000 * 10 * 4) }) })
            }),
            getElementById: () => ({ hidden: true, value: 0, textContent: '', setAttribute() {} })
        },
        getDisplayedPageNumber: () => 1,
        getCurrentPageImageData: () => ({ width: 1000, stride: 4000, pixelData: new Uint8ClampedArray(40000) }),
        goToRenderedPage: async () => {},
        setSingleStaffMode() {},
        prepareBarlineDetectionModel: async () => {},
        runPageBarlineDetection: async () => true,
        persistMetricData: () => true,
        requestRefresh() {},
        startBarlineDetectionProgress(total) { context.barlineDetectionProgress = { totalPages: total, completedPages: 0 }; },
        updateBarlineDetectionProgress: async () => {},
        finishBarlineDetectionProgress() { context.barlineDetectionProgress = null; },
        setBatchButtonState() {},
        alert: msg => assert.fail(msg),
        console: { log() {}, error() {} },
        navigator: { hardwareConcurrency: 8 }
    });
    vm.runInContext(
        toolsSource.slice(
            toolsSource.indexOf('    async function runAllPagesBarlineDetection('),
            toolsSource.indexOf('    function runCurrentPagePianoNormalize(')
        ),
        context
    );

    // Detection finishes all 6 pages BEFORE getData() resolves while the same PDF stays open (isCurrent() === true)
    const ok = await context.runAllPagesBarlineDetection('cnn_only', { automatic: true, isCurrent: () => true });
    assert.equal(ok, true);
    assert.equal(createdTasks.length, 0);

    // Late getData() resolution must NOT spawn orphaned PDF.js tasks
    resolveGetData(new Uint8Array([1, 2, 3, 4]));
    await new Promise(r => setImmediate(r));
    await new Promise(r => setImmediate(r));
    assert.equal(createdTasks.length, 0, 'late getData() after finally must not create orphaned PDF.js documents');
});

test('resolvePdfAutoWidth cleans up every inspected PDF.js page', async () => {
    const start = coreSource.indexOf('async function resolvePdfAutoWidth$$module$synpdf(');
    const fnCode = coreSource.slice(start, coreSource.indexOf('\n}', start) + 2);
    const ops = { paintImageXObject: 85, paintJpegXObject: 82, paintInlineImageXObject: 86, paintImageMaskXObject: 83 };
    const ctx = vm.createContext({ pdfjsLib: { OPS: ops } });
    vm.runInContext(fnCode, ctx);

    let cleaned = 0;
    const doc = {
        numPages: 4,
        getPage: async () => ({
            rotate: 0,
            getOperatorList: async () => ({ fnArray: [ops.paintImageXObject], argsArray: [['img', 2000, 2600]] }),
            cleanup() { cleaned++; }
        })
    };
    const w = await ctx.resolvePdfAutoWidth$$module$synpdf(doc, 4000);
    assert.equal(w, 2000);
    assert.equal(cleaned, 4, 'every inspected page must have page.cleanup() called');
});

test('clearDocumentBaselineState and synpdf:part-submitted clear baselines and full-score debug without wiping cached corrections', () => {
    const listeners = {};
    const storedCorrections = [{ sourcePdf: '71-39', pageNumber: 1, action: 'delete' }];
    const context = vm.createContext({
        window: { __lastFullScoreDebug: { big: true } },
        opt$$module$synpdf: { pagenum: 1 },
        deMetriek$$module$synpdf: [1000, { cxs: [{ cs: [10, 20], xs: { x1: 0, x2: 100 } }], bxs: [[0, 100]] }],
        scoreFnm$$module$synpdf: '71-39',
        MetricStore: {
            CORRECTION_LOG_KEY: 'synpdfV2CorrectionLog',
            getCorrectionLog: () => storedCorrections.slice(),
            setCorrectionLog: entries => entries
        },
        document: {
            getElementById: () => null,
            addEventListener(name, fn) { listeners[name] = fn; }
        },
        setTimeout: fn => { fn(); return 1; },
        clearTimeout() {},
        console
    });
    context.window = context;
    context.__lastFullScoreDebug = { big: true };
    vm.runInContext(corrSource, context);
    context.SynpdfCorrectionTools.init();

    context.SynpdfCorrectionTools.snapshotV2BaselineForPage(1, context.deMetriek$$module$synpdf[1], [[{ x: 50, score: 0.9 }]], []);
    assert.ok(context.SynpdfCorrectionTools.getSystemVerticalBounds(1, 0, 50, null), 'baseline exists before submit');

    // Fire synpdf:part-submitted: baselines & __lastFullScoreDebug clear, cached correctionLog remains
    assert.equal(typeof listeners['synpdf:part-submitted'], 'function');
    listeners['synpdf:part-submitted']();
    assert.equal(context.SynpdfCorrectionTools.getSystemVerticalBounds(1, 0, 50, null), null, 'baselines cleared on submit');
    assert.equal(context.__lastFullScoreDebug, null, '__lastFullScoreDebug cleared on submit');
    assert.equal(context.SynpdfCorrectionTools.getCurrentPdfCnnTrainingExamples().length, 0);
    assert.equal(storedCorrections.length, 1, 'cached correction log entries remain untouched');
});

test('initGlobals clears document baselines and releases standalone ONNX runtimes on PDF switch', () => {
    const startInit = coreSource.indexOf('function initGlobals$$module$synpdf(');
    const initFn = coreSource.slice(startInit, coreSource.indexOf('\n}', startInit) + 2);
    let baselinesCleared = 0;
    let standaloneReleased = 0;
    const ctx = vm.createContext({
        opt$$module$synpdf: { lastSynced: 0 },
        times_arr$$module$synpdf: null,
        pdfDoc$$module$synpdf: {},
        pdfLoadingTask$$module$synpdf: null,
        jpgData$$module$synpdf: null,
        pdfData$$module$synpdf: null,
        foregroundRenderToken$$module$synpdf: 0,
        metricPrecomputeInProgress$$module$synpdf: 0,
        metricPrecomputeToken$$module$synpdf: 0,
        offset$$module$synpdf: 0,
        gFac$$module$synpdf: 0.1,
        deTijden$$module$synpdf: [],
        detix$$module$synpdf: 0,
        lastSynced$$module$synpdf: 0,
        doReadPdf$$module$synpdf: 0,
        repMaten$$module$synpdf: [],
        window: {
            synpdfLastPageData: { width: 4000 },
            __lastFullScoreDebug: { stale: true },
            SynpdfCorrectionTools: { clearDocumentBaselineState() { baselinesCleared++; } },
            SynpdfBarlineDetection: { releaseStandaloneRuntimes() { standaloneReleased++; } }
        }
    });
    vm.runInContext(initFn, ctx);
    ctx.initGlobals$$module$synpdf();
    assert.equal(ctx.window.synpdfLastPageData, null);
    assert.equal(ctx.window.__lastFullScoreDebug, null);
    assert.equal(baselinesCleared, 1);
    assert.equal(standaloneReleased, 1);
});

test('auto-barline-detection passes full_score vs cnn_only to preloadPageWorkerPool', () => {
    assert.match(autoSource, /const preloadMode = fullScore \? 'full_score' : 'cnn_only';[\s\S]*?preloadPageWorkerPool\(preloadMode\)/);
    const editModePhp = fs.readFileSync(path.join(folder, 'synpdf-edit-mode.php'), 'utf8');
    assert.equal((editModePhp.match(/wasmWorkers:\s*2/g) || []).length, 3, 'Edit Mode caps standalone Patch/FCN/MMR worker pools to 2');
});

test('ONNX inference explicitly disposes input and output tensors in main thread and workers', async () => {
    const disposed = [];
    const makeTensor = (type, data, dims) => ({
        type, data, dims,
        dispose() { disposed.push({ kind: 'in', dims }); }
    });
    const context = vm.createContext({
        window: {},
        navigator: { hardwareConcurrency: 4 },
        location: { href: 'https://example.test/synpdf_182/editmode/synpdf-edit-mode.php' },
        setTimeout: () => 1,
        clearTimeout() {},
        fetch: async () => ({
            ok: true,
            json: async () => ({ crop_config: { threshold: 0.45 } }),
            arrayBuffer: async () => new ArrayBuffer(16)
        }),
        ort: {
            env: { wasm: {} },
            Tensor: function (type, data, dims) { return makeTensor(type, data, dims); },
            InferenceSession: {
                create: async () => ({
                    inputNames: ['in'],
                    outputNames: ['out'],
                    run: async feeds => ({
                        out: {
                            data: new Float32Array(feeds.in.dims[0]).fill(0.75),
                            dispose() { disposed.push({ kind: 'out', dims: feeds.in.dims }); }
                        }
                    }),
                    release: async () => {}
                })
            }
        },
        FullScoreCnnOnnxConfig: { enabled: true, breakModelUrl: '/fs-brk.onnx', barlineModelUrl: '/fs-bar.onnx', wasmRoot: '/wasm/' },
        console: { log() {}, warn() {}, error() {} }
    });
    context.window = context;
    vm.runInContext(onnxHelpersSource, context);
    vm.runInContext(staffGeomSource, context);
    vm.runInContext(fullScoreSource, context);

    const probs = await context.SynpdfFullScoreCnn.predictBreaksAsync(new Float32Array(96 * 64), 1);
    assert.equal(probs.length, 1);
    assert.equal(probs[0], 0.75);
    assert.equal(disposed.filter(d => d.kind === 'in').length, 1, 'input tensor disposed');
    assert.equal(disposed.filter(d => d.kind === 'out').length, 1, 'output tensor disposed');

    // Verify worker inline run helpers also invoke .dispose() and clear self.synpdfLastPageData
    assert.match(toolsSource, /function _disposeOrtTensor\(t\)/);
    assert.match(toolsSource, /self\.synpdfLastPageData = null;/);
    assert.match(runtimeSource, /tensor\.dispose === "function"/);
    assert.match(mmrSource, /tensor\.dispose === "function"/);
});

test('BarlinePageWorkerPool caps workerCount to 3 on high-res 4000px scans', async () => {
    const tracker = { created: [], terminated: 0 };
    const FakeWorker = makeFakeWorkerClass(tracker);
    const context = vm.createContext({
        window: {},
        navigator: { hardwareConcurrency: 16 },
        location: { href: 'https://example.test/synpdf_182/editmode/synpdf-edit-mode.php' },
        document: {
            scripts: [
                { src: 'https://example.test/synpdf_182/editmode/barline-patch-cnn-runtime.js' },
                { src: 'https://example.test/synpdf_182/editmode/barline-detect-v2.js' },
                { src: 'https://example.test/synpdf_182/editmode/multimeasure-rest-detect.js' },
                { src: 'https://example.test/synpdf_182/editmode/divisi-cnn-detect.js' },
                { src: 'https://example.test/synpdf_182/editmode/fullscore-cnn-detect.js' },
                { src: 'https://example.test/synpdf_182/editmode/synpdf-edit-mode.js' },
                { src: 'https://example.test/synpdf_182/editmode/edit-mode-tools.js' }
            ],
            addEventListener() {}
        },
        URL: Object.assign(URL, { createObjectURL: () => 'blob:pagepool', revokeObjectURL() {} }),
        Blob,
        Worker: FakeWorker,
        setTimeout: () => 1,
        clearTimeout() {},
        fetch: async () => ({
            ok: true,
            text: async () => 'function dummyFn() {\n  return 1;\n}\n',
            json: async () => ({ threshold: 0.45 }),
            arrayBuffer: async () => new ArrayBuffer(16)
        }),
        BarlineFcnOnnxConfig: { enabled: true, modelUrl: '/fcn.onnx', metadataUrl: '/fcn.json', wasmRoot: '/wasm/' },
        batchDetectionInProgress: false,
        console: { log() {}, warn() {}, error() {} }
    });
    context.window = context;

    const poolSlice = toolsSource.slice(
        toolsSource.indexOf('    var barlinePageWorkerPoolState ='),
        toolsSource.indexOf('    async function runPageBarlineDetection(')
    );
    vm.runInContext(poolSlice, context);

    const hdPool = await context.getBarlinePageWorkerPool('cnn_only', { targetWidth: 4000 });
    assert.equal(hdPool.workerCount, 3, '4000px high-res scans cap page worker pool at 3 workers');
    assert.equal(tracker.created.length, 3);
    context.releaseBarlinePageWorkerPool();
    assert.equal(tracker.terminated, 3);
});

test('countPix does not pin 86 MB synpdfLastPageData globally, and part-pdf-queue snapshot avoids deep-cloning deMetriek', () => {
    const countPixStart = coreSource.indexOf('function countPix$$module$synpdf(');
    const countPixSlice = coreSource.slice(countPixStart, countPixStart + 1000);
    assert.doesNotMatch(countPixSlice, /window\.synpdfLastPageData\s*=/, 'countPix must not pin raw page pixels globally');

    const queueSource = fs.readFileSync(path.join(folder, 'part-pdf-queue.js'), 'utf8');
    assert.match(queueSource, /window\.deMetriek\$\$module\$synpdf\s*:\s*window\.MetricStore\?\.getMetricData\(\)/);
});

test('W mode reads a bounded full-width strip with room for snapping at page edges', () => {
    const start = coreSource.indexOf('function readStaffStrip(');
    assert.ok(start >= 0);
    const context = vm.createContext({});
    vm.runInContext(coreSource.slice(start, coreSource.indexOf('\n}', start) + 2), context);
    const canvas = {
        width: 4000, height: 5500,
        getContext: () => ({
            getImageData(x, y, width, height) {
                assert.equal(x, 0);
                assert.equal(width, canvas.width);
                assert.ok(y >= 0 && y + height <= canvas.height);
                assert.ok(height <= 200, 'an 80px staff should not copy a full scan');
                return { data: new Uint8ClampedArray(width * height * 4) };
            }
        })
    };
    for (const top of [0, 1000, 5420]) {
        for (const snap of [false, true]) {
            const strip = context.readStaffStrip(canvas, top, top + 80, snap);
            assert.equal(strip.stride, canvas.width * 4);
            const bottom = strip.top + strip.pixelData.length / strip.stride;
            // Two extra staff spaces, plus up to 3px shift and 10% expansion.
            assert.ok(strip.top <= Math.max(0, top - (snap ? 47 : 40)));
            assert.ok(bottom >= Math.min(canvas.height, top + (snap ? 135 : 120)));
        }
    }
    assert.equal(context.readStaffStrip(null, 0, 80, false), null);
});
