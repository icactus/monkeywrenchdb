const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../synpdf_182/editmode/synpdf-edit-mode.js'), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
function definition(name) {
    const start = source.indexOf('function ' + name + '(');
    return source.slice(start, source.indexOf('\n}', start) + 2);
}
function setup() {
    const renders = [], widthLabel = {}, fields = new Map();
    const context = vm.createContext({
        document: { getElementById: id => id === 'pdf-width-value' ? widthLabel : id === 'notation' ? null : fields.get(id) },
        opt$$module$synpdf: { fixwd: 1000, pagewd: 1000, pagenum: 1, advncd: 1, drmpl: .4, dx: 5 },
        adv_parms$$module$synpdf: {
            1: { fixwd: 1000, drmpl: .4, dx: 5 },
            2: { fixwd: 1600, drmpl: .2, dx: 6 }
        },
        pdfDoc$$module$synpdf: { numPages: 2 },
        deMetriek$$module$synpdf: [1000, { cxs: [{ cs: [100, 140], xs: { x1: 50, x2: 950 } }], bxs: [[50, 400, 950]] },
            { cxs: [{ cs: [200, 240], xs: { x1: 50, x2: 950 } }], bxs: [[50, 300, 950]] }],
        rendering$$module$synpdf: 0, foregroundRenderToken$$module$synpdf: 0, elmed$$module$synpdf: { currentTime: 0 },
        // Use the real readPdfdoc and coordinate scaling. This substitutes only
        // the raster renderer and records which displayed page was requested.
        goPage$$module$synpdf: () => { renders.push(context.opt$$module$synpdf.pagenum); context.rendering$$module$synpdf = 0; },
        scanPageMetrics$$module$synpdf: () => { throw new Error('View width must not run detection'); },
        resizePdfSyn$$module$synpdf: () => context.readPdfdoc$$module$synpdf(),
        $: selector => {
            const api = {
                0: typeof selector === 'object' ? selector : {},
                attr: name => selector[name],
                val: value => value === undefined ? selector.value : api,
                html: () => api, toggle: () => api
            };
            return api;
        }
    });
    const namesStart = source.indexOf('    adv_names$$module$synpdf = {');
    vm.runInContext('var ' + source.slice(namesStart, source.indexOf('window.onYouTubeIframeAPIReady', namesStart)).trim(), context);
    for (const name of Object.keys(context.adv_names$$module$synpdf)) fields.set(name, { type: 'number' });
    for (const name of ['schakelParms$$module$synpdf', 'setPagenum$$module$synpdf', 'updatePdfWidthLabel$$module$synpdf',
        'getPdfViewScale$$module$synpdf', 'applyPdfViewZoom$$module$synpdf', 'setPdfDetectionWidth$$module$synpdf', 'changePdfWidth$$module$synpdf', 'readPdfdoc$$module$synpdf', 'schaalMetriek$$module$synpdf', 'checkMenu$$module$synpdf']) {
        vm.runInContext(definition(name), context);
    }
    return { context, renders, widthLabel };
}

test('width persists globally through navigation and ignores legacy per-page width settings', () => {
    const { context: c, renders, widthLabel } = setup();
    c.changePdfWidth$$module$synpdf(1);
    assert.deepEqual(renders, [1], 'width redraws only the displayed page');
    assert.equal(c.opt$$module$synpdf.fixwd, 1020);
    assert.equal(c.pageNumChanged$$module$synpdf, 1, 'reuse reviewed metrics');
    c.opt$$module$synpdf.pagenum = 2;
    c.setPagenum$$module$synpdf(1);
    assert.equal(c.opt$$module$synpdf.fixwd, 1020);
    assert.equal(c.opt$$module$synpdf.drmpl, .2, 'actual scan thresholds remain per-page');
    assert.equal(widthLabel.textContent, '1020 px');
    assert.equal(Object.hasOwn(c.adv_parms$$module$synpdf[1], 'fixwd'), false);
    c.opt$$module$synpdf.pagenum = 1;
    c.setPagenum$$module$synpdf(2);
    assert.equal(c.opt$$module$synpdf.fixwd, 1020);
    assert.equal(c.opt$$module$synpdf.drmpl, .4);
    assert.deepEqual(renders, [1, 2, 1], 'navigation renders only its destination');
    assert.deepEqual(plain(c.deMetriek$$module$synpdf[2].bxs), [[51, 306, 969]], 'existing detections are scaled rather than recomputed');
});

test('typing a detection width in the menu preserves reviewed metrics and uses the same global setting', () => {
    const { context: c, renders, widthLabel } = setup();
    c.checkMenu$$module$synpdf.call({ id: 'fixwd', type: 'number', value: '1200', reportValidity: () => true });
    assert.equal(c.opt$$module$synpdf.fixwd, 1200);
    assert.equal(c.opt$$module$synpdf.manualPageWidth, true);
    assert.equal(c.pageNumChanged$$module$synpdf, 1);
    assert.equal(widthLabel.textContent, '1200 px');
    assert.deepEqual(plain(c.deMetriek$$module$synpdf[1].bxs), [[60, 480, 1140]]);
    assert.deepEqual(renders, [1]);
});

test('auto detection width uses min(4000, native raster width) without upscaling', async () => {
    const start = source.indexOf('async function resolvePdfAutoWidth$$module$synpdf(');
    const fnCode = source.slice(start, source.indexOf('\n}', start) + 2);
    const ops = { paintImageXObject: 85, paintJpegXObject: 82, paintInlineImageXObject: 86, paintImageMaskXObject: 83 };
    const ctx = vm.createContext({ pdfjsLib: { OPS: ops } });
    vm.runInContext(fnCode, ctx);

    const makePdf = (w, h, rotate = 0, isVector = false) => ({
        numPages: 1,
        getPage: async () => ({
            rotate,
            getOperatorList: async () => isVector
                ? { fnArray: [], argsArray: [] }
                : { fnArray: [ops.paintImageXObject], argsArray: [['img_1', w, h]] }
        })
    });
    assert.equal(await ctx.resolvePdfAutoWidth$$module$synpdf(makePdf(2000, 2600), 4000), 2000);
    assert.equal(await ctx.resolvePdfAutoWidth$$module$synpdf(makePdf(4000, 5200), 4000), 4000);
    assert.equal(await ctx.resolvePdfAutoWidth$$module$synpdf(makePdf(6000, 7800), 4000), 4000);
    assert.equal(await ctx.resolvePdfAutoWidth$$module$synpdf(makePdf(5200, 3200, 90), 4000), 3200);
    assert.equal(await ctx.resolvePdfAutoWidth$$module$synpdf(makePdf(0, 0, 0, true), 4000), 4000);
    assert.equal(await ctx.resolvePdfAutoWidth$$module$synpdf({ src: 'blob:x', naturalWidth: 1800 }, 4000), 1800);
    assert.equal(await ctx.resolvePdfAutoWidth$$module$synpdf({ src: 'blob:x', naturalWidth: 5000 }, 4000), 4000);
});

test('readPdf waits for auto-width resolution before exposing pdfDoc so auto-detection never races at stale 2000px width', async () => {
    const startAuto = source.indexOf('async function resolvePdfAutoWidth$$module$synpdf(');
    const autoFn = source.slice(startAuto, source.indexOf('\n}', startAuto) + 2);
    const startRead = source.indexOf('function readPdf$$module$synpdf(');
    const readFn = source.slice(startRead, source.indexOf('\n}', startRead) + 2);
    const ops = { paintImageXObject: 85, paintJpegXObject: 82, paintInlineImageXObject: 86, paintImageMaskXObject: 83 };
    let resolveOpList;
    const opListPromise = new Promise(r => { resolveOpList = r; });
    const fakeDoc = {
        numPages: 29,
        getPage: async () => ({ rotate: 0, getOperatorList: () => opListPromise })
    };
    let readPdfdocWidth = null;
    const chain = { val() { return chain; }, attr() { return chain; } };
    const ctx = vm.createContext({
        pdfjsLib: { OPS: ops, getDocument: () => ({ promise: Promise.resolve(fakeDoc) }) },
        opt$$module$synpdf: { fixwd: 2000, pagewd: 2000, pagenum: 1 },
        deMetriek$$module$synpdf: [2000],
        pdfDoc$$module$synpdf: {},
        rendering$$module$synpdf: 0,
        foregroundRenderToken$$module$synpdf: 0,
        initGlobals$$module$synpdf() { ctx.foregroundRenderToken$$module$synpdf += 1; ctx.pdfDoc$$module$synpdf = {}; },
        $: () => chain,
        readPdfdoc$$module$synpdf() { readPdfdocWidth = ctx.opt$$module$synpdf.fixwd; }
    });
    vm.runInContext(autoFn + '\n' + readFn, ctx);
    ctx.readPdf$$module$synpdf('/pdfs/177-1.pdf', 'url');
    await Promise.resolve();
    await Promise.resolve();
    // While auto-width is still resolving, pdfDoc must NOT be exposed with numPages and rendering must be 1.
    assert.equal(ctx.pdfDoc$$module$synpdf.numPages, undefined);
    assert.equal(ctx.rendering$$module$synpdf, 1);
    assert.equal(readPdfdocWidth, null);
    resolveOpList({ fnArray: [ops.paintImageXObject], argsArray: [['img_1', 4000, 5200]] });
    await new Promise(r => setImmediate(r));
    assert.equal(ctx.opt$$module$synpdf.fixwd, 4000);
    assert.equal(ctx.pdfDoc$$module$synpdf, fakeDoc);
    assert.equal(readPdfdocWidth, 4000);
});

test('switching PDFs destroys previous PDF.js document/task and stale loads do not leak', async () => {
    const startDispose = source.indexOf('function disposePdfDocument$$module$synpdf(');
    const disposeFn = source.slice(startDispose, source.indexOf('\n}', startDispose) + 2);
    const startInit = source.indexOf('function initGlobals$$module$synpdf(');
    const initFn = source.slice(startInit, source.indexOf('\n}', startInit) + 2);
    const startRead = source.indexOf('function readPdf$$module$synpdf(');
    const readFn = source.slice(startRead, source.indexOf('\n}', startRead) + 2);

    let destroyedTasks = 0;
    let destroyedDocs = 0;
    let resolveFirst;
    const firstPromise = new Promise(r => { resolveFirst = r; });
    const firstTask = { promise: firstPromise, destroyed: false, destroy() { this.destroyed = true; destroyedTasks++; return Promise.resolve(); } };
    const firstDoc = { numPages: 5, destroy() { destroyedDocs++; return Promise.resolve(); } };
    const secondDoc = { numPages: 8, destroy() { destroyedDocs++; return Promise.resolve(); } };
    const secondTask = { promise: Promise.resolve(secondDoc), destroyed: false, destroy() { this.destroyed = true; destroyedTasks++; return Promise.resolve(); } };
    const tasks = [firstTask, secondTask];
    const chain = { val() { return chain; }, attr() { return chain; } };
    const ctx = vm.createContext({
        pdfjsLib: { getDocument: () => tasks.shift() },
        opt$$module$synpdf: { fixwd: 2000, pagewd: 2000, pagenum: 1, lastSynced: 0 },
        deMetriek$$module$synpdf: [2000],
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
        window: { synpdfLastPageData: { width: 4000 } },
        $: () => chain,
        readPdfdoc$$module$synpdf() {}
    });
    vm.runInContext(disposeFn + '\n' + initFn + '\n' + readFn, ctx);

    ctx.readPdf$$module$synpdf('/pdfs/1.pdf', 'url');
    // Switch to a second PDF before the first finishes loading
    ctx.readPdf$$module$synpdf('/pdfs/2.pdf', 'url');
    assert.equal(destroyedTasks, 1);
    assert.equal(ctx.window.synpdfLastPageData, null);
    resolveFirst(firstDoc);
    await new Promise(r => setImmediate(r));
    assert.equal(ctx.pdfDoc$$module$synpdf, secondDoc);
    assert.equal(destroyedDocs, 1);

    // Switching again destroys the active second document/task too
    ctx.initGlobals$$module$synpdf();
    assert.equal(destroyedTasks, 2);
});
