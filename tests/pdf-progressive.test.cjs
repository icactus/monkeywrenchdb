const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../stripped-synpdf.js'), 'utf8');
const builder = source.slice(source.indexOf('async function buildAllPageShells$$module$synpdf('),
    source.indexOf('function pdfCacheBustUrl$$module$synpdf'));
const helperStart = source.indexOf('function getPdfPage$$module$synpdf(');
const helper = source.slice(helperStart, source.indexOf('\n}', helperStart) + 2);
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };

function setup({ twoUp = false, pages = 12 } = {}) {
    const requests = [], pending = new Map(), canvases = [], rendered = [], frames = [], timers = [];
    let current = true, maxPending = 0;
    const pdf = { numPages: pages, getPage(number) {
        requests.push(number);
        return new Promise((resolve, reject) => {
            pending.set(number, { resolve, reject });
            maxPending = Math.max(maxPending, pending.size);
        });
    } };
    const context = vm.createContext({
        console, Promise,
        pdfDoc$$module$synpdf: pdf,
        pageCache: {}, pageView: {}, pageRenderPriorities: new Map(),
        deNot$$module$synpdf: { classList: { contains: () => twoUp } },
        deMetriek$$module$synpdf: [900],
        document: { createElement: () => ({ style: {}, classList: { remove() {} } }) },
        getComputedStyle: () => ({ rowGap: '20px' }),
        requestAnimationFrame: callback => frames.push(callback),
        setTimeout: callback => timers.push(callback),
        compPage$$module$synpdf(canvas, number, y) {
            canvases.push({ number, y, width: parseFloat(canvas.style.width), height: parseFloat(canvas.style.height) });
            return canvas;
        },
        renderPageIfNotRendered: number => rendered.push(number)
    });
    vm.runInContext(helper + '\n' + builder, context);
    const resolve = (number, { width = 600, height = 800, rotation = 0 } = {}) => {
        const task = pending.get(number); pending.delete(number);
        task.resolve({ rotate: rotation, getViewport: () => ({ width, height }) });
    };
    const finish = async () => {
        for (let i = 0; i < 100; i++) {
            frames.splice(0).forEach(fn => fn());
            timers.splice(0).forEach(fn => fn());
            [...pending.keys()].forEach(number => resolve(number));
            await flush();
            if (canvases.length === pages) return;
        }
        assert.fail('layout did not finish');
    };
    const build = () => context.buildAllPageShells$$module$synpdf(pdf, () => current);
    return { context, pdf, requests, pending, canvases, rendered, frames, timers, resolve, finish, build,
        cancel() { current = false; }, maxPending: () => maxPending };
}

test('first page renders before requesting later metadata, then prefetches a bounded window', async () => {
    const h = setup();
    const done = h.build();
    assert.deepEqual(h.requests, [1]);
    h.resolve(1); await flush();
    assert.deepEqual(h.rendered, [1]);
    assert.equal(h.canvases.length, 1);
    assert.deepEqual(h.requests, [1], 'first paint gets priority over later metadata');
    h.frames.shift()(); h.timers.shift()(); await flush();
    assert.deepEqual(h.requests, [1, 2, 3, 4, 5]);
    await h.finish(); await done;
    assert.ok(h.maxPending() <= 4);
    assert.equal(new Set(h.requests).size, h.requests.length, 'each page is fetched once');
    assert.deepEqual(h.canvases.map(c => c.number), Array.from({ length: 12 }, (_, i) => i + 1));
});

test('two-up prepares both visible pages first and preserves mixed page heights and rotation', async () => {
    const h = setup({ twoUp: true, pages: 4 });
    const done = h.build();
    assert.deepEqual(h.requests, [1, 2]);
    h.resolve(1); h.resolve(2, { height: 900 }); await flush();
    assert.deepEqual(h.rendered, [1, 2]);
    assert.equal(h.canvases[0].y, h.canvases[1].y);
    h.frames.shift()(); h.timers.shift()(); await flush();
    h.resolve(3, { width: 800, height: 600, rotation: 90 }); h.resolve(4); await flush();
    await done;
    assert.deepEqual(h.canvases.map(c => c.y), [0, 0, 1370, 1370]);
    assert.equal(h.canvases[2].height, 675);
    assert.equal(h.context.pageView[3].rotation, 90);
});

test('a canceled layout cannot append late pages or request the rest of the score', async () => {
    const h = setup();
    const done = h.build();
    h.cancel(); h.resolve(1); await done;
    assert.equal(h.canvases.length, 0);
    assert.deepEqual(h.requests, [1]);
});

test('layout and raster requests share page promises; failed requests can be retried', async () => {
    const h = setup();
    const first = h.context.getPdfPage$$module$synpdf(h.pdf, 1);
    const second = h.context.getPdfPage$$module$synpdf(h.pdf, 1);
    assert.deepEqual(h.requests, [1]);
    h.resolve(1);
    assert.equal(await first, await second);
    const failed = h.context.getPdfPage$$module$synpdf(h.pdf, 2);
    h.pending.get(2).reject(new Error('temporary'));
    h.pending.delete(2);
    await assert.rejects(failed, /temporary/);
    const retry = h.context.getPdfPage$$module$synpdf(h.pdf, 2);
    h.resolve(2); await retry;
    assert.deepEqual(h.requests, [1, 2, 2]);
});

test('a seek during incremental layout preserves its time without using incomplete repeat geometry', () => {
    const context = vm.createContext({
        Wijzer$$module$synpdf: function () {},
        rendering$$module$synpdf: 1,
        deMetriek$$module$synpdf: [1000, { partJumps: { jumps: [{ jmp: 10, dst: 2 }] } }]
    });
    const start = source.indexOf('Wijzer$$module$synpdf.prototype.time2x =');
    vm.runInContext(source.slice(start, source.indexOf('\n};', start) + 3), context);
    const cursor = new context.Wijzer$$module$synpdf();
    cursor.time2x(120);
    assert.equal(cursor.cursorTime, 120);
});

test('mid-piece part switch calculates target page, jumps scrollTop directly, and renders target page without flashing page 1', async () => {
    const requests = [], pending = new Map(), rendered = [], observedAtScrollTop = [], frames = [], timers = [];
    const scroller = {
        scrollTop: 0,
        style: {},
        classList: { contains: () => false }
    };
    const pdf = {
        numPages: 10,
        getPage(number) {
            requests.push(number);
            return new Promise((resolve, reject) => { pending.set(number, { resolve, reject }); });
        }
    };
    // 10 pages, 4 measures per page (40 measures total, 2s per measure = 80s).
    const deMetriek = [900];
    for (let p = 1; p <= 10; p++) {
        deMetriek[p] = { bxs: [[10, 100, 200, 300, 400]] };
    }
    const deTijden = Array.from({ length: 40 }, (_, i) => ({ t: i * 2, mix: i }));
    const context = vm.createContext({
        console, Promise,
        pdfDoc$$module$synpdf: pdf,
        pageCache: {}, pageView: {}, pageRenderPriorities: new Map(),
        deNot$$module$synpdf: scroller,
        deMetriek$$module$synpdf: deMetriek,
        deTijden$$module$synpdf: deTijden,
        offset$$module$synpdf: 0,
        newInstrumentTime2xFlag: 1,
        elmed$$module$synpdf: { getCurrentTime: () => 74 }, // measure 37 -> page 10!
        observer: { observe: c => observedAtScrollTop.push({ id: c.id, scrollTop: scroller.scrollTop }) },
        document: { createElement: () => ({ style: {}, classList: { remove() {} } }) },
        getComputedStyle: () => ({ rowGap: '20px' }),
        requestAnimationFrame: cb => frames.push(cb),
        setTimeout: cb => timers.push(cb),
        compPage$$module$synpdf: (canvas) => canvas,
        renderPageIfNotRendered: number => rendered.push(number)
    });
    vm.runInContext(helper + '\n' + builder, context);

    const done = context.buildAllPageShells$$module$synpdf(pdf, () => true);
    for (let i = 0; i < 40; i++) {
        frames.splice(0).forEach(fn => fn());
        timers.splice(0).forEach(fn => fn());
        [...pending.entries()].forEach(([num, task]) => {
            pending.delete(num);
            task.resolve({ rotate: 0, getViewport: () => ({ width: 600, height: 800 }) });
        });
        await flush();
    }
    await done;

    // Page 10 (NOT Page 1!) was the first and only eagerly rendered page.
    assert.deepEqual(rendered, [10], 'renders page 10 directly without rendering page 1');
    // scroller.scrollTop jumped to page 10 (9 * 1200 = 10800) BEFORE any canvas was observed.
    assert.equal(scroller.scrollTop, 10800);
    assert.equal(observedAtScrollTop.length, 10);
    assert.ok(observedAtScrollTop.every(o => o.scrollTop === 10800), 'observers only connect after scrollTop jumps to target page');
});

test('timestamps and mid-piece switches use the expanded page order for repeated parts', () => {
    const h = setup({ pages: 5 }), c = h.context;
    c.SynpdfPartJumps = require('../js/part-jumps.js');
    c.deMetriek$$module$synpdf = [900, ...Array.from({ length: 5 }, () => ({
        cxs: [{ cs: [10, 20] }], bxs: [[0, 450, 900]]
    }))];
    c.deTijden$$module$synpdf = Array.from({ length: 12 }, (_, mix) => ({ mix, t: mix }));
    c.offset$$module$synpdf = 2;
    const target = () => c.computeInitialPdfJumpTarget$$module$synpdf(h.pdf, 1, 8);
    assert.equal(target().page, 4);
    c.SynpdfPartJumps.save(c.deMetriek$$module$synpdf, [{ jmp: 1, dst: 0 }]);
    assert.equal(target().page, 3);
    c.newInstrumentTime2xFlag = 1;
    c.elmed$$module$synpdf = { getCurrentTime: () => 10 };
    assert.equal(target().page, 4);
});
