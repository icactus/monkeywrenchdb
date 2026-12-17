const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../synpdf_182/editmode/synpdf-full-yubsync2.js'), 'utf8');
function definition(name) {
    const start = source.indexOf(`function ${name}(`);
    assert(start >= 0, name);
    return source.slice(start, source.indexOf('\n}', start) + 2);
}

function setup({ removeLoaderOnRender = false } = {}) {
    const elements = {}, tasks = [], renders = [], spinners = [], images = [];
    const notation = { appendChild(element) { elements[element.id] = element; } };
    const context = vm.createContext({
        document: {
            getElementById: id => id === 'notation' ? notation : elements[id],
            createElement() {
                const children = { '.nl-line': { style: {} }, '.nl-text': { textContent: '' } };
                return { style: {}, querySelector: selector => children[selector] };
            }
        },
        pdfLoadGeneration$$module$synpdf: 0,
        pdfLoadTask$$module$synpdf: null,
        pdfView$$module$synpdf: null,
        initGlobals$$module$synpdf() { context.pdfDoc$$module$synpdf = {}; },
        setBtnLoading(value) { spinners.push(value); },
        readPdfdoc$$module$synpdf() {
            renders.push(context.pdfDoc$$module$synpdf);
            // The real player replaces notation children when rendering begins.
            if (removeLoaderOnRender) delete elements['notation-loader'];
        },
        pdfjsLib: { getDocument() {
            let resolve, reject;
            const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
            const task = { promise, resolve, reject };
            tasks.push(task); return task;
        } },
        Image: function () { images.push(this); },
        $: () => ({ attr() {} }), setTimeout() {}
    });
    for (const name of ['ensureNotationLoader', 'updateNotationLoader', 'hideNotationLoader', 'readPdf$$module$synpdf']) {
        vm.runInContext(definition(name), context);
    }
    return { context, tasks, renders, spinners, images,
        open: url => context.readPdf$$module$synpdf(url, 'url'),
        loader: () => elements['notation-loader'] };
}
const flush = () => new Promise(resolve => setImmediate(resolve));

test('PDF progress never displays a percentage above 100', () => {
    const h = setup(); h.open('/score.pdf');
    h.tasks[0].onProgress({ loaded: 101, total: 100 });
    assert.match(h.loader().querySelector('.nl-text').textContent, /100%/);
    assert.doesNotMatch(h.loader().querySelector('.nl-text').textContent, /101%/);
    assert.equal(h.loader().querySelector('.nl-line').style.width, '100%');
});

test('late PDF progress cannot reopen or recreate the overlay after rendering starts', async () => {
    for (const removeLoaderOnRender of [false, true]) {
        const h = setup({ removeLoaderOnRender }); h.open('/score.pdf');
        const task = h.tasks[0], queuedProgress = task.onProgress;
        task.resolve({ numPages: 2 }); await flush();
        assert.equal(task.onProgress, null);
        assert.equal(h.renders.length, 1);
        queuedProgress({ loaded: 101, total: 100 });
        assert.equal(removeLoaderOnRender ? h.loader() : h.loader().style.display,
            removeLoaderOnRender ? undefined : 'none');
        assert.deepEqual(h.spinners, [true, false]);
    }
});

test('an older PDF cannot overwrite progress or finish loading over a newer part', async () => {
    const h = setup(); h.open('/first.pdf');
    const older = h.tasks[0], queuedProgress = older.onProgress;
    let destroyed = false;
    older.destroy = async () => { destroyed = true; };
    h.open('/second.pdf');
    assert.equal(destroyed, true);
    const newer = h.tasks[1], newerProgress = newer.onProgress;
    newerProgress({ loaded: 25, total: 100 });
    const text = h.loader().querySelector('.nl-text').textContent;
    queuedProgress({ loaded: 101, total: 100 });
    older.resolve({ numPages: 1 }); await flush();
    assert.equal(h.loader().querySelector('.nl-text').textContent, text);
    assert.equal(h.loader().style.display, 'flex');
    assert.equal(h.renders.length, 0);
    assert.deepEqual(h.spinners, [true, true]);
    const document = { numPages: 3 };
    newer.resolve(document); await flush();
    assert.equal(h.context.pdfDoc$$module$synpdf, document);
    assert.equal(h.loader().style.display, 'none');
    newerProgress({ loaded: 101, total: 100 });
    assert.equal(h.loader().style.display, 'none');
});

test('stale download failures and image completion cannot affect the next PDF', async () => {
    const h = setup(); h.open('/image.jpg');
    const image = h.images[0];
    h.open('/older.pdf'); const older = h.tasks[0];
    h.open('/current.pdf');
    image.onload();
    older.reject(new Error('Old download stopped')); await flush();
    assert.equal(h.renders.length, 0);
    assert.equal(h.loader().style.display, 'flex');
    assert.equal(h.loader().querySelector('.nl-text').textContent, 'Starting download…');
    assert.deepEqual(h.spinners, [true, true, true]);
});

function scoreFixture(count = 100) {
    const canvases = [], drawn = [], cancelled = [], ready = [];
    const requests = new Map();
    let observer;
    const metrics = [1000, ...Array.from({ length: count }, () => ({
        cxs: [{ cs: [50, 150], xs: { x1: 10, x2: 990 } }], bxs: [[10, 990]]
    }))];
    const jq = {
        toggle() {}, prop() {}, on() {}, hide() {}, show() {}, text() { return this; },
        append(canvas) { canvases.push(canvas); }
    };
    const context = vm.createContext({
        window: { YubSyncGuidance: { scoreReady() { ready.push(drawn.slice()); } } },
        document: { createElement() {
            return { dataset: {}, style: {}, addEventListener(type, fn) { this[type] = fn; },
                getContext: () => ({ fillText() {} }) };
        } },
        IntersectionObserver: class {
            constructor(callback) { observer = this; this.callback = callback; }
            observe() {}
            disconnect() { this.disconnected = true; }
        },
        pdfDoc$$module$synpdf: { numPages: count, async getPage(number) {
            return {
                getViewport: ({ scale }) => ({ width: 1000 * scale, height: (number === 2 ? 1600 : 1400) * scale }),
                render() {
                    drawn.push(number);
                    let resolve, reject;
                    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
                    requests.set(number, { resolve, reject });
                    return { promise, cancel() {
                        cancelled.push(number);
                        reject({ name: 'RenderingCancelledException' });
                    } };
                }
            };
        } },
        $: () => jq, deNot$$module$synpdf: { scrollTop: 0 }, getPdfViewScale$$module$synpdf: () => 1,
        pdfView$$module$synpdf: null, deMetriek$$module$synpdf: metrics,
        opt$$module$synpdf: { synbox: 1 }, startSyncOnLoad$$module$synpdf: true,
        rendering$$module$synpdf: 1, doresize$$module$synpdf: 0, demix$$module$synpdf: -1,
        deMaten$$module$synpdf: [], deTijden$$module$synpdf: [], repMaten$$module$synpdf: [],
        Cs$$module$synpdf: [], pageStfIx$$module$synpdf: [], msc_wz$$module$synpdf: null,
        startIntf$$module$synpdf() { context.msc_wz$$module$synpdf = { setTmargin() {}, maatloper: [{ style: {} }] }; },
        pauseer$$module$synpdf() {}, syncChk$$module$synpdf() {}, kliklang$$module$synpdf() {},
        maatStrepen$$module$synpdf() {}, disableScrollingCheck: 0
    });
    for (const name of ['goPage', 'compPage', 'knip', 'addDummySys']) {
        vm.runInContext(definition(name + '$$module$synpdf'), context);
    }
    return { context, metrics, canvases, drawn, cancelled, ready, requests,
        start: () => context.goPage$$module$synpdf(),
        observe(...numbers) {
            observer.callback(numbers.map(n => ({ target: canvases[Math.abs(n) - 1], isIntersecting: n > 0 })));
        },
        get observer() { return observer; }
    };
}

test('one painted page arms the entire timeline and later page sizes preserve recorded timings', async () => {
    const h = scoreFixture();
    const c = h.context;
    const opening = h.start();
    await flush();
    assert.deepEqual(h.drawn, [1]);
    assert.deepEqual(h.ready, []);
    h.requests.get(1).resolve();
    await opening;
    assert.deepEqual(h.ready, [[1]]);
    assert.equal(c.rendering$$module$synpdf, 0);
    assert.equal(c.startSyncOnLoad$$module$synpdf, false);
    assert.equal(c.deMaten$$module$synpdf.length, 101, 'all measures and one final marker');
    assert.equal(h.canvases[99].width, 1);
    const times = c.deTijden$$module$synpdf;
    times.push({ mix: 0, t: 0 });
    h.observe(1);
    await flush();
    assert.deepEqual(h.drawn, [1, 2, 3]);
    assert.equal(+h.canvases[2].dataset.pageOffset, 3000);
    assert.equal(c.deMaten$$module$synpdf[2].y, 3050);
    assert.equal(c.deMaten$$module$synpdf.at(-1).y, 99 * 1400 + 200 + 50);
    h.observe(-1, 100);
    await flush();
    assert.deepEqual(h.cancelled, [2, 3]);
    assert.deepEqual(h.drawn.slice(-2), [100, 99]);
    assert.equal(h.canvases[0].width, 1);
    h.requests.get(100).resolve();
    await flush();
    assert.equal(h.canvases[99].dataset.pdfState, 'ready');
    assert.equal(c.deTijden$$module$synpdf, times);
    assert.equal(times.length, 1);
    assert.equal(h.ready.length, 1);
    c.pdfView$$module$synpdf.stop();
    assert.equal(h.observer.disconnected, true);
    h.observe(1);
    await flush();
    assert.equal(h.drawn.length, 5);
});

test('stopping an opening page prevents late initialization of the previous score', async () => {
    const h = scoreFixture();
    const opening = h.start();
    await flush();
    h.context.pdfView$$module$synpdf.stop();
    await opening;
    assert.deepEqual(h.cancelled, [1]);
    assert.deepEqual(h.ready, []);
    assert.equal(h.canvases.length, 0);
});

test('a failed neighboring page can retry without restarting the sync', async () => {
    const h = scoreFixture(3);
    const opening = h.start();
    await flush();
    h.requests.get(1).resolve();
    await opening;
    h.observe(1);
    await flush();
    h.requests.get(2).reject(new Error('Image decode failed'));
    h.requests.get(3).resolve();
    await flush();
    assert.equal(h.canvases[1].dataset.pdfState, 'failed');
    assert.equal(h.canvases[2].dataset.pdfState, 'ready');
    h.canvases[1].click();
    await flush();
    h.requests.get(2).resolve();
    await flush();
    assert.equal(h.canvases[1].dataset.pdfState, 'ready');
    assert.equal(+h.canvases[2].dataset.pageOffset, 3000);
    assert.deepEqual(h.drawn, [1, 2, 3, 2]);
    assert.equal(h.ready.length, 1);
});

test('missing page metrics still use the rendered pixels before arming sync', async () => {
    const h = scoreFixture(2);
    const second = h.metrics.pop();
    h.context.countPix$$module$synpdf = canvas => {
        assert.equal(canvas.width, 1000);
        assert.equal(canvas.dataset.pdfState, 'ready');
        return second;
    };
    const opening = h.start();
    await flush();
    h.requests.get(1).resolve();
    await flush();
    assert.deepEqual(h.ready, []);
    h.requests.get(2).resolve();
    await opening;
    assert.deepEqual(h.ready, [[1, 2]]);
    assert.equal(h.context.deMaten$$module$synpdf.length, 3);
});
