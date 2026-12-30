const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../stripped-synpdf.js'), 'utf8');
const reader = source.slice(source.indexOf('function pdfCacheBustUrl$$module$synpdf'),
    source.indexOf('let renderedPages = 1;'));
const flush = async () => { for (let index = 0; index < 30; index++) await Promise.resolve(); };
const deferred = () => {
    let resolve, reject;
    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
    return { promise, resolve, reject };
};

function setup({ build = () => Promise.resolve(), destroy = () => Promise.resolve() } = {}) {
    const requests = [], errors = [], built = [], timers = new Map(), elements = new Map();
    let now = 100000, timerId = 0;
    const scroller = { innerHTML: '', clientWidth: 800, classList: { contains: () => false } };
    elements.set('notation-scroll', scroller);
    const context = {
        console: { debug() {}, error() {} },
        Date: class extends Date {
            constructor(...args) { super(...(args.length ? args : [now])); }
            static now() { return now; }
        },
        currentPdfLoadingTask$$module$synpdf: null,
        lastPdfLoadParams$$module$synpdf: null,
        pdfDoc$$module$synpdf: null,
        rendering$$module$synpdf: 0,
        initGlobals$$module$synpdf() { context.pdfDoc$$module$synpdf = {}; },
        clearPlayerLoadError() {},
        showPlayerLoadError: (kind, text, retry) => errors.push({ kind, text, retry }),
        readPdfdoc$$module$synpdf: (params, attempt) => {
            built.push(context.pdfDoc$$module$synpdf);
            return build(context.pdfDoc$$module$synpdf, params, attempt);
        },
        document: {
            getElementById: id => elements.get(id) || null,
            createElement: () => ({ style: {}, classList: { remove() {} } })
        },
        $: selector => ({
            get length() { return elements.has(selector.slice(1)) ? 1 : 0; },
            html(value) {
                scroller.innerHTML = value;
                for (const match of value.matchAll(/id="([^"]+)"/g)) {
                    const id = match[1];
                    elements.set(id, { textContent: '', removeAttribute(name) { delete this[name]; } });
                }
                return this;
            },
            attr() { return this; },
            hide() { return this; }
        }),
        setTimeout(fn, delay) { timers.set(++timerId, { fn, delay, at: now + delay }); return timerId; },
        clearTimeout: id => timers.delete(id),
        pdfjsLib: {
            getDocument(options) {
                const result = deferred();
                const request = { options, ...result, destroyed: 0 };
                request.task = { promise: result.promise, destroy() { request.destroyed++; return destroy(); } };
                requests.push(request);
                return request.task;
            }
        }
    };
    context.window = context;
    vm.createContext(context);
    vm.runInContext(reader, context);
    return {
        context, requests, errors, built, timers, elements,
        open: url => context.readPdf$$module$synpdf(url, 'url'),
        async advance(milliseconds) {
            const target = now + milliseconds;
            for (;;) {
                const due = [...timers].filter(([, timer]) => timer.at <= target)
                    .sort((left, right) => left[1].at - right[1].at)[0];
                if (!due) break;
                timers.delete(due[0]); now = due[1].at; due[1].fn();
                await flush();
            }
            now = target;
            await flush();
        }
    };
}

test('a queued retry cannot reload a newer, successfully loaded score', async () => {
    const h = setup();
    await h.open('/pdfs/A.pdf');
    h.requests[0].reject(new Error('offline')); await flush();
    const oldRetry = [...h.timers.values()].find(timer => timer.delay === 2000).fn;
    await h.open('/pdfs/B.pdf');
    const pdf = { numPages: 2 };
    h.requests[1].resolve(pdf); await flush();
    oldRetry(); await h.advance(60000);
    assert.equal(h.requests.length, 2);
    assert.equal(h.context.pdfDoc$$module$synpdf, pdf);
});

test('switch cancellation stops retries even before the next PDF request starts', async () => {
    const h = setup();
    await h.open('/pdfs/A.pdf');
    h.requests[0].reject(new Error('offline')); await flush();
    h.context.cancelPdfLoad$$module$synpdf();
    await h.advance(60000);
    assert.equal(h.requests.length, 1);
    assert.equal(h.context.lastPdfLoadParams$$module$synpdf, null);
    h.errors[0].retry(); await flush();
    assert.equal(h.requests.length, 1, 'a stale error button cannot restore the old score');
});

test('download failures stop after the initial request and two automatic retries', async () => {
    const h = setup();
    await h.open('/pdfs/A.pdf');
    for (let attempt = 0; attempt < 3; attempt++) {
        h.requests[attempt].reject(new Error('offline')); await flush();
        await h.advance(2000);
    }
    await h.advance(60000);
    assert.equal(h.requests.length, 3);
    assert.equal(h.timers.size, 0);
    assert.match(h.requests[2].options.url, /^\/pdfs\/A\.pdf\?_cb=\d+$/);
});

test('successful PDF parsing does not reset retries when page building fails', async () => {
    const h = setup({ build: () => Promise.reject(new Error('page read failed')) });
    await h.open('/pdfs/A.pdf');
    for (let attempt = 0; attempt < 3; attempt++) {
        h.requests[attempt].resolve({ numPages: 2 }); await flush();
        await h.advance(2000);
    }
    await h.advance(60000);
    assert.equal(h.requests.length, 3);
    assert.equal(h.errors.length, 3);
    assert.equal(h.timers.size, 0);
    assert.equal(h.context.rendering$$module$synpdf, 0);
});

test('a late page-building failure cannot show an error or retry over a newer score', async () => {
    const oldBuild = deferred();
    const h = setup({ build: pdf => pdf.old ? oldBuild.promise : Promise.resolve() });
    await h.open('/pdfs/A.pdf');
    h.requests[0].resolve({ numPages: 2, old: true }); await flush();
    await h.open('/pdfs/B.pdf');
    h.requests[1].resolve({ numPages: 2 }); await flush();
    oldBuild.reject(new Error('late failure')); await h.advance(60000);
    assert.equal(h.requests.length, 2);
    assert.equal(h.errors.length, 0);
});

for (const error of [
    { name: 'MissingPDFException' }, { status: 404 }, { status: 403 }, { status: 410 },
    { name: 'ResponseException', missing: true }, { name: 'PasswordException' }, { name: 'TypeError' }, { name: 'RangeError' }
]) {
    test(`a permanent PDF failure does not automatically retry: ${JSON.stringify(error)}`, async () => {
        const h = setup(); await h.open('/pdfs/A.pdf');
        h.requests[0].reject(Object.assign(new Error('unavailable'), error)); await flush();
        await h.advance(60000);
        assert.equal(h.requests.length, 1);
        assert.equal(h.errors.length, 1);
    });
}

test('a temporary server error automatically retries', async () => {
    const h = setup(); await h.open('/pdfs/A.pdf');
    h.requests[0].reject(Object.assign(new Error('temporary'), { status: 503 })); await flush();
    await h.advance(2000);
    assert.equal(h.requests.length, 2);
});

test('manual retry cancels the queued automatic retry and starts a fresh budget', async () => {
    const h = setup(); await h.open('/pdfs/A.pdf');
    h.requests[0].reject(new Error('offline')); await flush();
    h.errors[0].retry(); await flush();
    assert.equal(h.requests.length, 2);
    assert.equal([...h.timers.values()].filter(timer => timer.delay === 2000).length, 0);
    for (let attempt = 1; attempt < 4; attempt++) {
        h.requests[attempt].reject(new Error('offline')); await flush();
        await h.advance(2000);
    }
    assert.equal(h.requests.length, 4);
});

test('only increasing byte counts extend the download stall deadline', async () => {
    const h = setup(); await h.open('/pdfs/A.pdf');
    await h.advance(15000);
    h.requests[0].task.onProgress({ loaded: 100, total: 1000 });
    await h.advance(15000);
    h.requests[0].task.onProgress({ loaded: 100, total: 1000 });
    await h.advance(5000);
    assert.equal(h.errors.length, 1, 'repeated progress notifications must not hide a stall');
    assert.equal(h.requests[0].destroyed, 1);
    await h.advance(2000);
    assert.equal(h.requests.length, 2);
});

test('a completely downloaded PDF can keep parsing without a network stall timeout', async () => {
    const h = setup(); await h.open('/pdfs/A.pdf');
    h.requests[0].task.onProgress({ loaded: 1000, total: 1000 });
    await h.advance(60000);
    assert.equal(h.errors.length, 0);
    assert.equal(h.requests.length, 1);
    assert.equal(h.requests[0].destroyed, 0);
});

test('the initial indicator updates progress and handles an unknown file size', async () => {
    const h = setup(); await h.open('/pdfs/A.pdf');
    assert.ok(h.elements.has('progress-bar'));
    assert.equal(h.elements.get('progress-bar').value, undefined, 'start with an indeterminate bar');
    h.requests[0].task.onProgress({ loaded: 1024, total: 2048 });
    assert.equal(h.elements.get('progress-bar').value, 50);
    h.requests[0].task.onProgress({ loaded: 2048, total: 0 });
    assert.equal(h.elements.get('progress-bar').value, undefined);
    assert.match(h.elements.get('progress-info').textContent, /downloaded/);
    assert.doesNotMatch(h.elements.get('progress-info').textContent, /NaN|Infinity/);
});

test('fresh URLs preserve other query parameters and fragments without accumulating cache busters', () => {
    const h = setup();
    const fresh = h.context.pdfCacheBustUrl$$module$synpdf('/pdfs/A.pdf?_cb=12&edition=2#page=3');
    assert.match(fresh, /^\/pdfs\/A\.pdf\?edition=2&_cb=\d+#page=3$/);
    assert.equal((h.context.pdfCacheBustUrl$$module$synpdf(fresh).match(/_cb=/g) || []).length, 1);
});

test('rejected asynchronous PDF cleanup cannot prevent opening the next score', async () => {
    const h = setup({ destroy: () => Promise.reject(new Error('worker already stopped')) });
    await h.open('/pdfs/A.pdf'); await h.open('/pdfs/B.pdf'); await flush();
    assert.equal(h.requests.length, 2);
    assert.equal(h.errors.length, 0);
});

function useRealPageBuilder(h) {
    const c = h.context;
    Object.assign(c, {
        deNot$$module$synpdf: h.elements.get('notation-scroll'),
        deMetriek$$module$synpdf: [1000], opt$$module$synpdf: { skipn: 0 },
        schaalMetriek$$module$synpdf() {}, addDummySys$$module$synpdf() {},
        renderingQueue: { clear() {} }, activeRenderTasks: {}, renderedCanvasesQueue: new Set(),
        observer: null, initIntersectionObserver() {}, pageRenderPriorities: new Map(),
        renderPageIfNotRendered() {},
        compPage$$module$synpdf(canvas, pageNumber) { h.built.push([c.pdfDoc$$module$synpdf.id, pageNumber]); return canvas; }
    });
    vm.runInContext(source.slice(source.indexOf('function readPdfdoc$$module$synpdf'),
        source.indexOf('function pdfCacheBustUrl$$module$synpdf')), c);
    const helperStart = source.indexOf('function getPdfPage$$module$synpdf(');
    vm.runInContext(source.slice(helperStart, source.indexOf('\n}', helperStart) + 2), c);
}

test('a page from a cancelled document cannot append to the new score', async () => {
    const oldPage = deferred(); const h = setup(); useRealPageBuilder(h);
    const page = { getViewport: () => ({ width: 600, height: 800 }) };
    await h.open('/pdfs/A.pdf');
    h.requests[0].resolve({ id: 'A', numPages: 1, getPage: () => oldPage.promise }); await flush();
    await h.open('/pdfs/B.pdf');
    h.requests[1].resolve({ id: 'B', numPages: 1, getPage: () => Promise.resolve(page) }); await flush();
    oldPage.resolve(page); await flush();
    assert.deepEqual(h.built, [['B', 1]]);
    assert.equal(h.context.rendering$$module$synpdf, 0);
});

test('a page-building rejection releases the rendering flag before retrying', async () => {
    const h = setup(); useRealPageBuilder(h);
    await h.open('/pdfs/A.pdf');
    h.requests[0].resolve({ id: 'A', numPages: 1, getPage: () => Promise.reject(new Error('page unavailable')) });
    await flush();
    assert.equal(h.context.rendering$$module$synpdf, 0);
    assert.equal(h.context.pdfDoc$$module$synpdf, null);
    assert.equal(h.errors.length, 1);
    await h.advance(2000);
    assert.equal(h.requests.length, 2);
});

test('a stale layout failure cannot discard a newer layout of the same PDF', async () => {
    const oldPage = deferred(); const h = setup(); useRealPageBuilder(h);
    let requests = 0;
    const page = { getViewport: () => ({ width: 600, height: 800 }) };
    const pdf = { id: 'A', numPages: 1, getPage: () => ++requests === 1 ? oldPage.promise : Promise.resolve(page) };
    await h.open('/pdfs/A.pdf');
    h.requests[0].resolve(pdf); await flush();
    await h.context.readPdfdoc$$module$synpdf();
    oldPage.reject(new Error('obsolete layout')); await flush();
    assert.equal(h.context.pdfDoc$$module$synpdf, pdf);
    assert.equal(h.context.rendering$$module$synpdf, 0);
    assert.equal(h.errors.length, 0);
    assert.deepEqual(h.built, [['A', 1]]);
});

test('a late resize completion cannot move the cursor of a newer score', async () => {
    const h = setup(), oldBuild = deferred(), cursorUpdates = [];
    const c = h.context;
    c.pdfDoc$$module$synpdf = { id: 'A', numPages: 2 };
    c.readPdfdoc$$module$synpdf = () => oldBuild.promise;
    c.msc_wz$$module$synpdf = { time2x: time => cursorUpdates.push(time), setTmargin() {} };
    c.$ = () => ({ text() { return this; }, css() { return this; } });
    vm.runInContext(source.slice(source.indexOf('function resizePdf$$module$synpdf('),
        source.indexOf('function resizePdfSyn$$module$synpdf(')), c);
    c.resizePdf$$module$synpdf();
    c.pdfDoc$$module$synpdf = { id: 'B', numPages: 2 };
    oldBuild.resolve(); await flush();
    assert.deepEqual(cursorUpdates, []);
});

test('a stalled first range is aborted and retried before PDF.js creates a task', async () => {
    const h = setup();
    const calls = [];
    Object.assign(h.context, {
        AbortController,
        fetch(url, { signal }) {
            calls.push({ url, signal });
            return new Promise(() => {});
        }
    });
    h.context.pdfjsLib.PDFDataRangeTransport = class {};
    const first = h.open('/pdfs/A.pdf');
    await h.advance(20000);
    await first;
    assert.equal(h.errors.length, 1);
    assert.equal(calls[0].signal.aborted, true);
    await h.advance(2000);
    assert.match(calls[1].url, /A.pdf\?_cb=/);
    h.context.cancelPdfLoad$$module$synpdf();
    await h.advance(25000);
    assert.equal(h.errors.length, 1);
});

test('an import resolving after the startup deadline cannot open a late document', async () => {
    const h = setup(), ready = deferred(), lib = h.context.pdfjsLib;
    delete h.context.pdfjsLib;
    h.context.initializePDFjs = () => ready.promise;
    const first = h.open('/pdfs/A.pdf');
    await h.advance(20000);
    await first;
    ready.resolve(lib);
    await flush();
    assert.equal(h.errors.length, 1);
    assert.equal(h.requests.length, 0);
    await h.advance(2000);
    assert.equal(h.requests.length, 1);
});

test('a timestamp survives early media cueing and PDF retries but not another selection', async () => {
    const h = setup(), c = h.context;
    c.urlStartTimeOverride = 42;
    const first = h.open('/pdfs/A.pdf');
    delete c.urlStartTimeOverride;
    await first;
    h.requests[0].reject(new Error('temporary'));
    await h.advance(2000);
    assert.equal(c.lastPdfLoadParams$$module$synpdf.startTime, 42);
    await h.open('/pdfs/B.pdf');
    assert.equal(c.lastPdfLoadParams$$module$synpdf.startTime, 0);
});
