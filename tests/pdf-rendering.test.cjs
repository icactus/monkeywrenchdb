// Run with: node --test tests/pdf-rendering.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(require('node:path').join(__dirname, '../stripped-synpdf.js'), 'utf8');
const renderer = source.slice(source.indexOf('let renderedPages = 1;'), source.indexOf('function compPage$$module$synpdf('));
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

function setup(twoUp = false) {
    const canvases = new Map();
    const started = [];
    const pending = [];
    const scroller = { scrollTop: 0 };
    for (let p = 1; p <= 40; p++) {
        const classes = new Set();
        canvases.set(`canvas${p}`, {
            id: `canvas${p}`, width: 1, height: 1,
            style: { width: '1000px', height: '1300px' },
            classList: { contains: c => classes.has(c), add: c => classes.add(c), remove: c => classes.delete(c) },
            getContext: () => ({})
        });
    }
    const context = vm.createContext({
        console, queueMicrotask,
        window: { twoUpMode: twoUp, innerWidth: 1200, innerHeight: 900, devicePixelRatio: 2 },
        document: { getElementById: id => id === 'notation-scroll' ? scroller : canvases.get(id) },
        IntersectionObserver: class { observe() {} disconnect() {} },
        $: () => ({ show() {} }),
        deMetriek$$module$synpdf: [1000], canShowDemaat: false,
        pdfDoc$$module$synpdf: {
            numPages: 40,
            getPage: async p => ({
                _pageInfo: { view: [0, 0, 1000, 1300] }, rotate: 0,
                getViewport: ({ scale }) => ({ width: 1000 * scale, height: 1300 * scale }),
                render: () => {
                    started.push(p);
                    let resolve, reject;
                    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
                    pending.push({ page: p, resolve, reject });
                    return { promise, cancel: () => reject({ name: 'RenderingCancelledException' }) };
                }
            })
        }
    });
    vm.runInContext(renderer, context);
    const run = code => vm.runInContext(code, context);
    const intersect = (visible, hidden = [], scrollTop = 0) => {
        scroller.scrollTop = scrollTop;
        context.handleIntersect([
            ...hidden.map(p => ({ target: canvases.get(`canvas${p}`), isIntersecting: false })),
            ...visible.map(p => ({ target: canvases.get(`canvas${p}`), isIntersecting: true }))
        ]);
    };
    const drain = async () => {
        for (let i = 0; i < 20; i++) {
            pending.splice(0).forEach(job => job.resolve());
            await flush();
            if (!run('renderingQueue.running') && !run('renderingQueue.queue.length')) return;
        }
        assert.fail('Rendering queue did not drain');
    };
    return { context, run, canvases, started, pending, intersect, drain };
}

test('eviction frees pixels, preserves layout and rerenders on revisit', async () => {
    const h = setup();
    h.run('MAX_RENDERED_PAGES = 3');
    h.intersect([1]);
    await h.drain();
    for (let p = 5; p <= 30; p += 5) {
        h.intersect([p], p === 5 ? [1] : [p - 5], p * 1300);
        await h.drain();
        assert.ok([...h.canvases.values()].filter(c => c.width > 1).length <= 3);
    }
    const first = h.canvases.get('canvas1');
    assert.equal(first.width, 1);
    assert.equal(first.height, 1);
    assert.deepEqual(first.style, { width: '1000px', height: '1300px' });
    h.intersect([1], [30]);
    await h.drain();
    assert.equal(first.width, 2000);
    assert.ok(first.classList.contains('rendered'));
});

test('visible pages start before neighbors, with at most two renders', async () => {
    const h = setup();
    h.intersect([10, 11], [], 13000);
    await flush();
    assert.deepEqual(h.started, [10, 11]);
    assert.equal(h.run('renderingQueue.running'), 2);
    await h.drain();
    assert.deepEqual(h.started, [10, 11, 12, 13, 9]);
});

test('fast jumps discard old neighbors and render the destination next', async () => {
    const h = setup();
    h.intersect([10, 11], [], 13000);
    await flush();
    h.intersect([30], [10, 11], 39000);
    await h.drain();
    assert.deepEqual(h.started, [10, 11, 30, 31, 32, 29]);
    assert.equal(h.run('renderingStatus[9]'), 'idle');
    h.intersect([9], [30], 11700);
    await h.drain();
    assert.ok(h.canvases.get('canvas9').classList.contains('rendered'));
});

test('two-up prefetches complete adjacent spreads in scrolling direction', async () => {
    const h = setup(true);
    h.intersect([9, 10], [], 10000);
    await h.drain();
    assert.deepEqual(h.started, [9, 10, 11, 12, 13, 14, 7, 8]);
    h.started.length = 0;
    h.intersect([3, 4], [9, 10], 2000);
    await h.drain();
    assert.deepEqual(h.started, [3, 4, 1, 2, 5, 6]);
});

test('visible canvases survive even when they exceed the cache budget', async () => {
    const h = setup();
    h.run('MAX_RENDERED_PAGES = 2');
    h.intersect([1, 2, 3, 4]);
    await h.drain();
    for (const p of [1, 2, 3, 4]) assert.ok(h.canvases.get(`canvas${p}`).width > 1);
});

test('a canceled render becomes retryable', async () => {
    const h = setup();
    h.intersect([1]);
    await flush();
    h.pending.find(job => job.page === 1).reject({ name: 'RenderingCancelledException' });
    await h.drain();
    assert.equal(h.run('renderingStatus[1]'), 'idle');
    h.intersect([1]);
    await h.drain();
    assert.ok(h.canvases.get('canvas1').classList.contains('rendered'));
});

test('a page that becomes obsolete while fetching does not rasterize', async () => {
    const h = setup();
    let resolve;
    const originalGetPage = h.context.pdfDoc$$module$synpdf.getPage;
    h.context.pdfDoc$$module$synpdf.getPage = p => p === 1
        ? new Promise(yes => { resolve = async () => yes(await originalGetPage(p)); })
        : originalGetPage(p);
    h.intersect([1]);
    await flush();
    h.intersect([30], [1], 39000);
    await resolve();
    await h.drain();
    assert.ok(!h.started.includes(1));
    assert.ok(h.started.includes(30));
});

test('late completion cannot mark a replacement canvas as rendered', async () => {
    const h = setup();
    h.intersect([1]);
    await flush();
    const old = h.canvases.get('canvas1');
    const replacement = { ...old, width: 1, height: 1 };
    h.canvases.set('canvas1', replacement);
    await h.drain();
    assert.equal(old.width, 1);
    assert.equal(replacement.width, 1);
    assert.equal(h.run("renderedCanvasesQueue.has('canvas1')"), false);
});

test('fast scroll cancels off-screen in-flight renders, releases canvas pixels, and calls page.cleanup()', async () => {
    const cleaned = [];
    const h = setup();
    const origGetPage = h.context.pdfDoc$$module$synpdf.getPage;
    h.context.pdfDoc$$module$synpdf.getPage = async p => {
        const page = await origGetPage(p);
        page.cleanup = () => { cleaned.push(p); };
        return page;
    };
    h.intersect([1, 2], [], 0);
    await flush();
    assert.equal(h.pending.length, 2, 'pages 1 and 2 are actively rendering');
    assert.ok(h.canvases.get('canvas1').width > 1);

    // Rapidly jump to page 30 while pages 1 & 2 are still mid-render.
    h.intersect([30], [1, 2], 39000);
    await flush();
    // Both off-screen renders were immediately cancelled and their canvases cleared to 1x1!
    assert.equal(h.canvases.get('canvas1').width, 1, 'cancelled canvas1 releases GPU buffer');
    assert.equal(h.canvases.get('canvas2').width, 1, 'cancelled canvas2 releases GPU buffer');
    assert.ok(cleaned.includes(1) && cleaned.includes(2), 'page.cleanup() freed cancelled pages');

    await h.drain();
    assert.ok(h.canvases.get('canvas30').classList.contains('rendered'));
    assert.ok(cleaned.includes(30), 'page.cleanup() ran after rendering page 30');
});

test('mobile viewport uses single-page concurrency, 4-page canvas cap, and 1-page-ahead prefetch', async () => {
    const canvases = new Map();
    const started = [];
    const pending = [];
    const scroller = { scrollTop: 0 };
    for (let p = 1; p <= 20; p++) {
        const classes = new Set();
        canvases.set(`canvas${p}`, {
            id: `canvas${p}`, width: 1, height: 1,
            style: { width: '390px', height: '507px' },
            classList: { contains: c => classes.has(c), add: c => classes.add(c), remove: c => classes.delete(c) },
            getContext: () => ({})
        });
    }
    const context = vm.createContext({
        console, queueMicrotask,
        window: { twoUpMode: false, innerWidth: 390, innerHeight: 844, devicePixelRatio: 3 },
        document: { getElementById: id => id === 'notation-scroll' ? scroller : canvases.get(id) },
        IntersectionObserver: class { observe() {} disconnect() {} },
        $: () => ({ show() {} }),
        deMetriek$$module$synpdf: [390], canShowDemaat: false,
        pdfDoc$$module$synpdf: {
            numPages: 20,
            getPage: async p => ({
                _pageInfo: { view: [0, 0, 1000, 1300] }, rotate: 0,
                cleanup() {},
                getViewport: ({ scale }) => ({ width: 1000 * scale, height: 1300 * scale }),
                render: () => {
                    started.push(p);
                    let resolve, reject;
                    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
                    pending.push({ page: p, resolve, reject });
                    return { promise, cancel: () => reject({ name: 'RenderingCancelledException' }) };
                }
            })
        }
    });
    vm.runInContext(renderer, context);
    assert.equal(vm.runInContext('phoneCheck', context), true);
    assert.equal(vm.runInContext('MAX_RENDERED_PAGES', context), 4);
    assert.equal(vm.runInContext('renderingQueue.concurrency', context), 1);

    context.handleIntersect([{ target: canvases.get('canvas10'), isIntersecting: true }]);
    await flush();
    assert.deepEqual(started, [10], 'mobile renders only 1 page concurrently');
    for (let i = 0; i < 10; i++) {
        pending.splice(0).forEach(j => j.resolve());
        await flush();
    }
    assert.deepEqual(started, [10, 11, 9], 'mobile prefetches only 1 ahead and 1 behind (skipping +2)');
});

test('visible single page gets exclusive worker priority over off-screen prefetch on desktop', async () => {
    const h = setup();
    // Only page 10 is visible (priority 0); neighbors 11, 12, 9 are off-screen prefetch (priority >= 2).
    h.intersect([10], [], 13000);
    await flush();
    assert.deepEqual(h.started, [10], 'does not launch off-screen neighbor 11 while visible page 10 is still rendering');
    assert.equal(h.run('renderingQueue.running'), 1);

    // Once visible page 10 finishes, background prefetch resumes concurrently.
    await h.drain();
    assert.deepEqual(h.started, [10, 11, 12, 9]);
});

test('fast scroll defers intermediate passing pages and renders destination cleanly after settling', async () => {
    const canvases = new Map();
    const started = [];
    const pending = [];
    const scrollListeners = [];
    let fakeNow = 1000;
    const timers = new Map();
    let nextTimerId = 1;
    const scroller = {
        scrollTop: 0,
        clientHeight: 850,
        addEventListener: (ev, fn) => { if (ev === 'scroll') scrollListeners.push(fn); },
        removeEventListener: (ev, fn) => {
            const idx = scrollListeners.indexOf(fn);
            if (idx >= 0) scrollListeners.splice(idx, 1);
        }
    };
    for (let p = 1; p <= 100; p++) {
        const classes = new Set();
        canvases.set(`canvas${p}`, {
            id: `canvas${p}`, width: 1, height: 1,
            style: { width: '1000px', height: '1300px' },
            classList: { contains: c => classes.has(c), add: c => classes.add(c), remove: c => classes.delete(c) },
            getContext: () => ({})
        });
    }
    const context = vm.createContext({
        console, queueMicrotask,
        performance: { now: () => fakeNow },
        setTimeout: (fn, ms) => { const id = nextTimerId++; timers.set(id, { fn, at: fakeNow + ms }); return id; },
        clearTimeout: id => { timers.delete(id); },
        window: { twoUpMode: false, innerWidth: 1400, innerHeight: 950, devicePixelRatio: 2 },
        document: { getElementById: id => id === 'notation-scroll' ? scroller : canvases.get(id) },
        IntersectionObserver: class { observe() {} disconnect() {} },
        $: () => ({ show() {} }),
        deMetriek$$module$synpdf: [1000], canShowDemaat: false,
        pdfDoc$$module$synpdf: {
            numPages: 100,
            getPage: async p => ({
                _pageInfo: { view: [0, 0, 1000, 1300] }, rotate: 0,
                cleanup() {},
                getViewport: ({ scale }) => ({ width: 1000 * scale, height: 1300 * scale }),
                render: () => {
                    started.push(p);
                    let resolve, reject;
                    const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
                    pending.push({ page: p, resolve, reject });
                    return { promise, cancel: () => reject({ name: 'RenderingCancelledException' }) };
                }
            })
        }
    });
    vm.runInContext(renderer, context);
    context.initIntersectionObserver();

    const scrollTo = (y, visiblePage, prevPage, dtMs) => {
        fakeNow += dtMs;
        scroller.scrollTop = y;
        scrollListeners.forEach(fn => fn());
        const entries = [];
        if (prevPage) entries.push({ target: canvases.get(`canvas${prevPage}`), isIntersecting: false });
        entries.push({ target: canvases.get(`canvas${visiblePage}`), isIntersecting: true });
        context.handleIntersect(entries);
    };

    // Simulate dragging scrollbar rapidly across pages 4, 8, 12, ..., 80 (every 40ms).
    let prev = null;
    for (let page = 4; page <= 80; page += 4) {
        scrollTo(page * 1300, page, prev, 40);
        prev = page;
        await flush();
    }
    // ZERO intermediate pages were sent to PDF.js during the fast scroll!
    assert.deepEqual(started, [], 'no passing pages start rendering mid-fling');

    // Advance past settle timer (85ms) -> destination page 80 starts immediately.
    fakeNow += 100;
    for (const [id, t] of [...timers.entries()]) {
        if (t.at <= fakeNow) { timers.delete(id); t.fn(); }
    }
    await flush();
    assert.deepEqual(started, [80], 'renders destination page 80 first after settling');

    // Drain page 80 and neighbors.
    for (let i = 0; i < 10; i++) {
        pending.splice(0).forEach(j => j.resolve());
        await flush();
    }
    assert.deepEqual(started, [80, 81, 82, 79]);
    assert.ok(canvases.get('canvas80').classList.contains('rendered'));

    // Programmatic jump bypasses fast-scroll deferral and renders immediately.
    started.length = 0;
    fakeNow += 500;
    context.markProgrammaticScroll(20 * 1300);
    scrollTo(20 * 1300, 20, 80, 10);
    await flush();
    assert.deepEqual(started, [20], 'programmatic jump renders immediately with zero settle delay');
});

function setupPinch() {
    const h = setup();
    const { context: c, run } = h;
    const buffers = [], copies = [], handlers = {};
    const scroller = c.document.getElementById('notation-scroll');
    Object.assign(scroller, {
        style: {}, scrollLeft: 0, contains: () => true,
        scrollTo({ left, top }) { this.scrollLeft = left; this.scrollTop = top; },
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 390, height: 844 })
    });
    Object.assign(c.window, { innerWidth: 390, innerHeight: 844, devicePixelRatio: 3, __cssScale: 1 });
    c.deMetriek$$module$synpdf[0] = 390;
    run('phoneCheck = isPhone(); updateMaxRenderedPages()');
    for (const [id, canvas] of h.canvases) {
        const number = Number(id.slice(6));
        canvas.style = { width: '390px', height: '507px' };
        canvas.getContext = () => ({
            drawImage(buffer) { copies.push([number, buffer.width, buffer.height]); }
        });
    }
    c.document.createElement = tag => {
        assert.equal(tag, 'canvas');
        const buffer = { getContext: () => ({}) };
        buffers.push(buffer);
        return buffer;
    };
    c.document.body = { classList: { add() {}, remove() {} } };
    c.document.addEventListener = (type, handler) => { handlers[type] = handler; };
    c.requestAnimationFrame = fn => queueMicrotask(fn);
    c.resizeDematenAndCanvas = percent => {
        c.window.__cssScale *= percent / 100;
        for (const canvas of h.canvases.values()) {
            canvas.style.width = 390 * c.window.__cssScale + 'px';
            canvas.style.height = 507 * c.window.__cssScale + 'px';
        }
    };
    run(source.slice(source.indexOf('(function initPinchZoom()')));
    const pinch = ratio => {
        const touches = distance => [1, -1].map(sign => ({clientX: 180 + sign * distance, clientY: 200}));
        handlers.touchstart({ touches: touches(50) });
        handlers.touchmove({ touches: touches(50 * ratio) });
        handlers.touchend({});
    };
    return { ...h, pinch, buffers, copies, scroller };
}

test('pinch keeps the current page visible until a sharper render completes, then upgrades newly visible pages', async () => {
    const h = setupPinch();
    h.intersect([1]);
    await h.drain();
    const page = h.canvases.get('canvas1');
    h.pinch(2);
    await flush();
    assert.equal(page.width, 585);
    assert.equal(page.style.width, '780px');
    assert.ok(page.classList.contains('rendered'));
    assert.equal(h.buffers[0].width, 1170);
    assert.deepEqual(h.copies, []);
    const scroll = [h.scroller.scrollLeft, h.scroller.scrollTop];
    await h.drain();
    assert.deepEqual(h.copies, [[1, 1170, 1521]]);
    assert.equal(page.width, 1170);
    assert.equal(h.buffers[0].width, 0);
    assert.deepEqual([h.scroller.scrollLeft, h.scroller.scrollTop], scroll);
    assert.equal(h.canvases.get('canvas2').width, 585);
    h.intersect([2], [1], 1050);
    await h.drain();
    assert.equal(h.canvases.get('canvas2').width, 1170);
    assert.equal(h.canvases.get('canvas3').width, 585);
});

test('a second pinch during rendering reaches the latest zoom within the mobile pixel cap', async () => {
    const h = setupPinch();
    h.intersect([1]);
    await h.drain();
    h.pinch(1.5);
    await flush();
    h.pinch(3);
    await h.drain();
    const page = h.canvases.get('canvas1');
    assert.ok(page.width * page.height <= 2400000 && page.width > 1300);
    assert.ok(h.buffers.every(b => b.width === 0 && b.height === 0));
    const count = h.buffers.length;
    h.pinch(2);
    await h.drain();
    assert.equal(h.buffers.length, count, 'zooming past the cap should not repeat the same render');
});

test('failed, cancelled and obsolete pinch renders leave the previous pixels intact', async () => {
    for (const reason of ['failure', 'cancel', 'replacement', 'zoom out']) {
        const h = setupPinch();
        h.intersect([1]);
        await h.drain();
        const page = h.canvases.get('canvas1');
        h.pinch(2);
        await flush();
        if (reason === 'failure') {
            h.context.console = { error() {} };
            h.pending[0].reject(new Error('decode failed'));
        } else if (reason === 'cancel') h.intersect([20], [1], 20000);
        else if (reason === 'replacement') h.canvases.set('canvas1', { ...page });
        else h.pinch(0.5);
        await flush();
        if (reason !== 'cancel') await h.drain();
        assert.equal(page.width, 585, reason);
        assert.ok(page.classList.contains('rendered'), reason);
        assert.equal(h.copies.length, 0, reason);
        assert.equal(h.buffers[0].width, 0, reason);
    }
});

test('a pinch during initial paint sharpens the result without another intersection event', async () => {
    const h = setupPinch();
    h.intersect([1]);
    await flush();
    h.pinch(2);
    await flush();
    assert.equal(h.pending.length, 1);
    assert.equal(h.buffers.length, 0);
    await h.drain();
    assert.deepEqual(h.copies, [[1, 1170, 1521]]);
    assert.equal(h.run('renderingStatus[1]'), 'rendered');
});
