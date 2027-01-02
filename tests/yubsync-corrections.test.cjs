const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');
const root = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'synpdf_182/editmode/yubsync-live-edit.js'), 'utf8');
const clone = value => JSON.parse(JSON.stringify(value));

function setup({ allowed = true, failSave = false, pageCount = 1 } = {}) {
    const keys = {}, docListenerList = new Map(), pointer = {}, requests = [], buttons = {}, overlays = [];
    const node = () => {
        const el = { disabled: false, hidden: true, listeners: {}, attributes: {}, style: {}, children: [], dataset: {}, classList: { toggle() {} },
            setAttribute(key, value) { this.attributes[key] = value; },
            appendChild(child) { this.children.push(child); child._parent = this; return child; },
            contains(target) { return target === this || this.children.some(c => c.contains?.(target)); },
            remove() { if (this._parent) this._parent.children = this._parent.children.filter(c => c !== this); },
            blur() {},
            addEventListener(type, handler) {
                this.listeners[type] = handler;
                (this._allListeners ||= new Map()).set(type, [...(this._allListeners.get(type) || []), handler]);
            },
            dispatch(type, event = {}) { for (const fn of this._allListeners?.get(type) || []) fn(event); },
            click() { if (!this.disabled) return this.listeners.click?.(); } };
        return el;
    };
    const body = node();
    const modes = ['q', 'w', 's', 'y'].map(mode => ({ ...node(), dataset: { yubEdit: mode } }));
    const toolbar = { ...node(), hidden: true, querySelectorAll: () => modes, contains: () => false };
    const canvases = Array.from({ length: pageCount }, (_, i) => ({
        width: 1000, height: 600, dataset: { pdfPage: String(i + 1), pageOffset: String(i * 600) },
        getBoundingClientRect: () => ({ left: 0, top: i * 600, right: 1000, bottom: (i + 1) * 600, width: 1000, height: 600 }),
        getContext: () => ({ getImageData: () => ({ data: new Uint8ClampedArray(0) }) })
    }));
    const canvas = canvases[0];
    const notation = { ...node(), scrollTop: 130, scrollLeft: 15,
        querySelectorAll: selector => selector.startsWith('canvas') ? canvases : overlays.slice(), setPointerCapture() {},
        appendChild(child) { overlays.push(child); child.remove = () => overlays.splice(overlays.indexOf(child), 1); },
        addEventListener(type, handler) { pointer[type] = handler; } };
    for (const id of ['yubsync-edit-status', 'yubsync-edit-save', 'yubsync-edit-cancel', 'yubsync-edit-undo', 'yubsync-split-popup', 'synbox']) buttons[id] = node();
    const metrics = [1000, ...canvases.map(() => ({
        cxs: [{ cs: [100, 140], xs: { x1: 50, x2: 950 } }], bxs: [[50, 500, 950]]
    }))];
    const c = vm.createContext({
        yubsyncCanEditScore: allowed,
        document: { activeElement: { blur() {} }, body,
            createElement: () => node(), createElementNS: () => node(), querySelectorAll: () => canvases,
            getElementById: id => id === 'yubsync-edit-toolbar' ? toolbar : id === 'notation' ? notation : buttons[id],
            addEventListener(type, handler) {
                keys[type] = handler;
                if (!docListenerList.has(type)) docListenerList.set(type, []);
                docListenerList.get(type).push(handler);
            },
            removeEventListener(type, handler) {
                const list = docListenerList.get(type);
                if (list) docListenerList.set(type, list.filter(item => item !== handler));
            } },
        addEventListener() {}, cancelAnimationFrame() {}, scrollTo() {}, scrollX: 0, scrollY: 0, innerWidth: 1000, innerHeight: 600,
        rendering$$module$synpdf: 0, pdfDoc$$module$synpdf: { numPages: pageCount },
        yubsyncMetricContext: { metricArrId: 819, metrics }, deMetriek$$module$synpdf: metrics,
        opt$$module$synpdf: { synbox: 1 }, elmed$$module$synpdf: { currentTime: 9.75 }, yubchk$$module$synpdf: false,
        deTijden$$module$synpdf: [{ t: 0, mix: 0 }], offset$$module$synpdf: 7.25, lastSynced$$module$synpdf: 0,
        detix$$module$synpdf: 0, demix$$module$synpdf: 0, repMaten$$module$synpdf: [],
        deMaten$$module$synpdf: [{ x: 50, y: 100, w: 450, h: 40 }],
        refreshMetricGeometry$$module$synpdf() {},
        msc_wz$$module$synpdf: { cursorTime: 2.5, maatloper: { css() {} }, showSyncInfo() {} },
        BarlineDetectV2: {
            buildRenderGeometry(system) { return { left: { lines: system.cs.slice() }, right: { lines: system.cs.slice() } }; },
            findBarLinesV2() { return [500]; }
        },
        FormData: class { constructor() { this.values = {}; } append(key, value) { this.values[key] = value; } },
        fetch: async (url, options) => {
            requests.push({ url, values: options.body.values });
            return { ok: !failSave, json: async () => ({ success: !failSave, message: 'Save failed' }) };
        },
        SynpdfPartJumps: require(path.join(root, 'js/part-jumps.js')),
        console: { error() {} }, prompt: () => assert.fail('S mode must use the on-page count box')
    });
    c.window = c;
    vm.runInContext(source, c);
    function key(key, options = {}, type = 'keydown') {
        const event = { key, target: { closest: () => null }, prevented: false,
            preventDefault() { this.prevented = true; }, stopImmediatePropagation() {}, ...options };
        keys[type](event); return event;
    }
    function click(x, y, touch = false, modifiers = {}, duration = 30) {
        const event = { clientX: x, clientY: y, button: 0, pointerId: 1, preventDefault() {}, stopImmediatePropagation() {}, ...modifiers };
        for (const fn of [...(docListenerList.get(touch ? 'touchstart' : 'mousedown') || [])]) fn(event);
        pointer.pointerdown({ ...event, timeStamp: 100 });
        if (touch) pointer.touchstart({ ...event, touches: [{ clientX: x, clientY: y }] });
        else pointer.mousedown(event);
        pointer.pointerup({ ...event, timeStamp: 100 + duration });
        if (touch) pointer.touchend(event);
        else { pointer.mouseup(event); pointer.click(event); }
    }
    function editor() {
        const el = body.children.find(child => child.id === 'mw-movement-editor');
        if (!el) return null;
        const walk = n => [n, ...(n.children || []).flatMap(walk)];
        const all = walk(el);
        return {
            el,
            input: all.find(n => n.className === 'mw-movement-name-input'),
            saveBtn: all.find(n => n.dataset?.movementAction === 'save'),
            removeBtn: all.find(n => n.dataset?.movementAction === 'remove'),
            cancelBtn: all.find(n => n.dataset?.movementAction === 'cancel')
        };
    }
    function drag(x1, y1, x2, y2) {
        const event = { button: 0, pointerId: 1, preventDefault() {}, stopImmediatePropagation() {} };
        pointer.pointerdown({ ...event, clientX: x1, clientY: y1 });
        pointer.pointerup({ ...event, clientX: x2, clientY: y2 });
    }
    const snapshot = () => clone({ times: c.deTijden$$module$synpdf, offset: c.offset$$module$synpdf,
        last: c.lastSynced$$module$synpdf, detix: c.detix$$module$synpdf, demix: c.demix$$module$synpdf,
        time: c.elmed$$module$synpdf.currentTime, cursor: c.msc_wz$$module$synpdf.cursorTime,
        scrollTop: notation.scrollTop, scrollLeft: notation.scrollLeft });
    const hold = (x, y, touch = false) => click(x, y, touch, {}, 600);
    return { c, toolbar, buttons, modes, requests, key, click, hold, drag, snapshot, overlays, canvas, editor };
}

function usePlayerGeometry(h) {
    const core = fs.readFileSync(path.join(root, 'synpdf_182/editmode/synpdf-full-yubsync2.js'), 'utf8');
    Object.assign(h.c, { Cs$$module$synpdf: [], pageStfIx$$module$synpdf: [], startSyncOnLoad$$module$synpdf: false,
        $: () => ({ toggle() {} }), maatStrepen$$module$synpdf() {} });
    Object.assign(h.c.msc_wz$$module$synpdf, { setTmargin() {}, drawRepTokens() {},
        maatloper: { css(box) { this.box = clone(box); } } });
    for (const name of ['knip$$module$synpdf', 'addDummySys$$module$synpdf', 'refreshMetricGeometry$$module$synpdf']) {
        const start = core.indexOf(`function ${name}(`);
        vm.runInContext(core.slice(start, core.indexOf('\n}', start) + 2), h.c);
    }
}

test('corrections ignore unpainted pages until the bitmap is ready', () => {
    const h = setup();
    h.key('q');
    for (const state of ['pending', 'failed']) {
        h.canvas.dataset.pdfState = state;
        h.click(300, 120);
        assert.deepEqual(clone(h.c.deMetriek$$module$synpdf[1].bxs[0]), [50, 500, 950]);
    }
    h.canvas.dataset.pdfState = 'ready';
    h.click(300, 120);
    assert.deepEqual(clone(h.c.deMetriek$$module$synpdf[1].bxs[0]), [50, 300, 500, 950]);
});

test('W redraws a tall system in place without refitting one staff or losing the current sync', async () => {
    const h = setup(); usePlayerGeometry(h);
    const page = h.c.deMetriek$$module$synpdf[1];
    page.cxs[0] = { cs: [85, 450], csl: [82, 447], csr: [88, 453], xs: { x1: 30, x2: 975 },
        restSplitXs: [500], tacetXs: [700] };
    page.bxs[0] = [30, 255, 500, 850, 975];
    h.c.BarlineDetectV2.buildRenderGeometry = () => assert.fail('Cannot fit a full score as a single staff');
    h.c.deTijden$$module$synpdf.push({ t: 4, mix: 1 });
    h.c.detix$$module$synpdf = h.c.demix$$module$synpdf = h.c.lastSynced$$module$synpdf = 1;
    const before = h.snapshot(), oldPage = clone(page);
    h.key('w'); h.click(65, 100);
    assert.equal(h.overlays[0].children[0].attributes.cx, 65);
    h.click(935, 480);
    assert.deepEqual(clone(page.bxs), [[65, 255, 500, 850, 935]]);
    assert.deepEqual(clone(page.cxs), [{ cs: [100, 480], xs: { x1: 65, x2: 935 }, restSplitXs: [500], tacetXs: [700] }]);
    assert.deepEqual(h.c.msc_wz$$module$synpdf.maatloper.box, { left: 255, top: 100, width: 245, height: 380 });
    assert.equal(h.overlays[0].children[0].attributes.points, '65,100 935,100 935,480 65,480');
    assert.deepEqual(h.snapshot(), before);
    h.key('z', { ctrlKey: true });
    assert.deepEqual(clone(h.c.deMetriek$$module$synpdf[1]), oldPage);
    assert.deepEqual(h.snapshot(), before);
    assert.equal(h.overlays.length, 0);
    h.click(65, 100); h.click(935, 480);
    h.key('Escape');
    assert.equal(h.overlays.length, 0);
    assert.equal(await h.c.YubSyncLiveEdit.prepareSubmission(), true);
    assert.deepEqual(JSON.parse(h.requests[0].values.metric_arr_data)[1].bxs, [[65, 255, 500, 850, 935]]);
});

test('W keeps compact full-score systems out of the single-staff fitter', () => {
    const h = setup(); usePlayerGeometry(h);
    h.c.yubsyncMetricContext.partId = '39';
    const page = h.c.deMetriek$$module$synpdf[1];
    page.bxs[0] = [50, 155, 420, 800, 950];
    h.key('w'); h.drag(45, 95, 955, 177);
    assert.deepEqual(clone(page.bxs[0]), [45, 155, 420, 800, 955]);
    assert.deepEqual(clone(page.cxs[0].cs), [95, 177]);
    assert.equal(h.c.msc_wz$$module$synpdf.maatloper.box.height, 82);
});

test('Shift+W uses the exact dragged rectangle on page two, keeping wrapped measures', () => {
    const h = setup({ pageCount: 2 }); usePlayerGeometry(h);
    const metrics = h.c.deMetriek$$module$synpdf;
    metrics[1].bxs[0][2] = -950;
    metrics[2].bxs[0][0] = -50;
    h.c.BarlineDetectV2.buildRenderGeometry = () => assert.fail('Exact redraw should bypass fitting');
    const before = h.snapshot();
    h.key('W', { shiftKey: true });
    h.drag(925, 749, 70, 698);
    assert.deepEqual(clone(metrics[2].bxs), [[-70, 500, 925]]);
    assert.deepEqual(clone(metrics[2].cxs[0].cs), [98, 149]);
    assert.equal(h.overlays[0].style.top, '600px');
    assert.equal(h.c.deMaten$$module$synpdf[1].linkedBoxes[0].y, 698);
    assert.deepEqual(h.snapshot(), before);
});

test('W still detects single-staff bars and falls back to the drawn corners if fitting fails', () => {
    const h = setup(); usePlayerGeometry(h);
    const page = h.c.deMetriek$$module$synpdf[1];
    h.c.BarlineDetectV2.findBarLinesV2 = () => [230, 435, 720];
    h.key('w'); h.click(55, 98, true); h.click(920, 142, true);
    assert.deepEqual(clone(page.bxs), [[55, 230, 435, 720, 920]]);
    h.c.BarlineDetectV2.buildRenderGeometry = () => null;
    h.click(60, 90); h.click(910, 150);
    assert.deepEqual(clone(page.cxs[0].cs), [90, 150]);
    assert.deepEqual(clone(page.bxs), [[60, 230, 435, 720, 910]]);
});

test('Q mouse clicks immediately update the loaded array and split the current player highlight', () => {
    const h = setup(), before = h.snapshot(); usePlayerGeometry(h);
    const loaded = h.c.deMetriek$$module$synpdf;
    h.key('q'); h.click(300, 120);
    assert.equal(h.c.deMetriek$$module$synpdf, loaded);
    assert.equal(h.c.deMaten$$module$synpdf.length, 4);
    assert.equal(h.c.msc_wz$$module$synpdf.maatloper.box.width, 250);
    assert.deepEqual(clone(h.c.deMetriek$$module$synpdf[1].bxs[0]), [50, 300, 500, 950]);
    assert.equal(h.overlays.length, 0);
    assert.equal(h.buttons['yubsync-edit-status'].hidden, false);
    assert.deepEqual(h.snapshot(), before);
    h.key('z', { ctrlKey: true });
    assert.equal(h.c.msc_wz$$module$synpdf.maatloper.box.width, 450);
    assert.deepEqual(clone(h.c.deMetriek$$module$synpdf[1].bxs[0]), [50, 500, 950]);
    h.key('Escape');
    assert.equal(h.overlays.length, 0);
});

test('Q updates a future boundary without moving the highlight or changing recorded timings', () => {
    const h = setup(), before = h.snapshot(); usePlayerGeometry(h);
    h.key('q'); h.click(700, 120);
    assert.equal(h.c.deMaten$$module$synpdf.length, 4);
    assert.equal(h.c.msc_wz$$module$synpdf.maatloper.box.width, 450);
    assert.deepEqual(clone(h.c.deMetriek$$module$synpdf[1].bxs[0]), [50, 500, 700, 950]);
    assert.deepEqual(h.snapshot(), before);
});

test('two Q holds on one printed measure add one timing slot and save only the loaded score', async () => {
    const h = setup({ pageCount: 2 }); usePlayerGeometry(h);
    const c = h.c, metrics = c.deMetriek$$module$synpdf;
    c.SynpdfPartJumps.setMovement(metrics, 3, '2. Adagio');
    c.repMaten$$module$synpdf = [{ jmp: 3, dst: 0 }];
    const before = h.snapshot(), bars = clone(metrics[2].bxs);
    h.key('q'); h.hold(300, 720);
    assert.equal(h.overlays[0].textContent, 'From…');
    assert.equal(h.c.YubSyncLiveEdit.exportProgress(), null);
    assert.equal(await h.c.YubSyncLiveEdit.prepareSubmission(), false);
    assert.equal(h.requests.length, 0);
    h.hold(300, 720, true);
    assert.deepEqual(clone(metrics[2].bxs), bars);
    assert.deepEqual(clone(metrics[1].partJumps.jumps), [{ jmp: 2, dst: 2 }]);
    assert.deepEqual(c.SynpdfPartJumps.movementLinks(metrics), [{ start: 3, mix: 4, name: '2. Adagio' }]);
    assert.equal(h.overlays[0].textContent, 'Repeat 1 ×2');
    assert.equal(c.deMaten$$module$synpdf.length, 6);
    assert.deepEqual(clone(c.deMaten$$module$synpdf[2]), clone(c.deMaten$$module$synpdf[3]));
    assert.deepEqual(clone(c.repMaten$$module$synpdf), [{ jmp: 4, dst: 0 }]);
    assert.deepEqual(h.snapshot(), before);
    h.key('q');
    assert.equal(h.overlays.length, 0);
    assert.equal(await c.YubSyncLiveEdit.prepareSubmission(), true);
    assert.equal(h.requests.length, 1);
    assert.equal(h.requests[0].values.metric_arr_id, 819);
    assert.deepEqual(c.SynpdfPartJumps.inspect(JSON.parse(h.requests[0].values.metric_arr_data)).order, [0, 1, 2, 2, 3]);
});

test('Q cancels incomplete holds and keeps short clicks and dragging out of pending jumps', () => {
    const h = setup(); usePlayerGeometry(h);
    h.key('q');
    h.drag(300, 120, 400, 120);
    h.hold(100, 120, true);
    h.click(300, 120);
    assert.equal(h.overlays.length, 1);
    h.key('Escape');
    assert.equal(h.overlays.length, 0);
    h.hold(100, 120); h.key('z', { ctrlKey: true });
    assert.equal(h.overlays.length, 0);
    h.hold(100, 120); h.key('g');
    assert.equal(h.overlays.length, 0);
    assert.equal(h.c.YubSyncLiveEdit.exportProgress(), null);
    h.click(300, 120);
    assert.deepEqual(clone(h.c.deMetriek$$module$synpdf[1].bxs[0]), [50, 300, 500, 950]);
});

test('score repeats support G, undo, cancel, and cross-page jumps without removing recording jumps', () => {
    const h = setup({ pageCount: 2 }); usePlayerGeometry(h);
    const c = h.c;
    const order = () => c.SynpdfPartJumps.inspect(c.deMetriek$$module$synpdf).order;
    c.repMaten$$module$synpdf = [{ jmp: 1, dst: 0 }];
    h.key('q'); h.hold(300, 720); h.hold(700, 120);
    assert.deepEqual(order(), [0, 1, 2, 1, 2, 3]);
    assert.equal(h.key('g').prevented, true);
    assert.deepEqual(order(), [0, 1, 2, 3]);
    h.key('z', { ctrlKey: true });
    assert.deepEqual(order(), [0, 1, 2, 1, 2, 3]);
    h.key('z', { ctrlKey: true });
    assert.deepEqual(order(), [0, 1, 2, 3]);
    h.hold(100, 120); h.hold(100, 120);
    assert.deepEqual(order(), [0, 0, 1, 2, 3]);
    h.buttons['yubsync-edit-cancel'].click();
    assert.deepEqual(order(), [0, 1, 2, 3]);
    assert.deepEqual(clone(c.repMaten$$module$synpdf), [{ jmp: 1, dst: 0 }]);
    assert.equal(h.key('g').prevented, false);
});

test('a timed second pass survives further edits and cannot be silently removed', () => {
    const h = setup({ pageCount: 2 }); usePlayerGeometry(h);
    const c = h.c;
    h.key('q'); h.hold(100, 120); h.hold(100, 120);
    c.deTijden$$module$synpdf.push({ t: 2, mix: 1 });
    c.demix$$module$synpdf = c.detix$$module$synpdf = c.lastSynced$$module$synpdf = 1;
    const timed = h.snapshot();
    h.click(300, 720);
    assert.equal(c.deMaten$$module$synpdf.length, 7);
    h.key('z', { ctrlKey: true });
    assert.equal(c.deMaten$$module$synpdf.length, 6);
    h.key('g');
    assert.match(h.buttons['yubsync-edit-status'].textContent, /Backspace/);
    assert.equal(c.deMaten$$module$synpdf.length, 6);
    assert.deepEqual(h.snapshot(), timed);
});

test('Q touch clicks add and remove exactly once with stale horizontal staff bounds', () => {
    const h = setup(); usePlayerGeometry(h);
    h.c.deMetriek$$module$synpdf[1].cxs[0].xs.x2 = 600;
    h.key('q'); h.click(700, 147, true);
    assert.deepEqual(clone(h.c.deMetriek$$module$synpdf[1].bxs[0]), [50, 500, 700, 950]);
    h.click(700, 147, true);
    assert.deepEqual(clone(h.c.deMetriek$$module$synpdf[1].bxs[0]), [50, 500, 950]);
});

test('Q maps clicks into logical metric coordinates rather than the canvas pixel buffer', () => {
    const h = setup(); usePlayerGeometry(h);
    h.canvas.width = 2000; h.canvas.height = 1200;
    h.key('q'); h.click(300, 120);
    assert.deepEqual(clone(h.c.deMetriek$$module$synpdf[1].bxs[0]), [50, 300, 500, 950]);
    assert.equal(h.c.msc_wz$$module$synpdf.maatloper.box.width, 250);
});

test('Alt-click in Q links and unlinks across lines and leaves interior barlines alone', () => {
    const h = setup(); usePlayerGeometry(h);
    const page = h.c.deMetriek$$module$synpdf[1];
    page.cxs.push({ cs: [220, 260], xs: { x1: 50, x2: 950 } });
    page.bxs.push([50, 500, 950]);
    h.key('q');
    h.click(500, 120, false, { altKey: true });
    assert.deepEqual(clone(page.bxs), [[50, 500, 950], [50, 500, 950]]);
    h.click(950, 240, false, { altKey: true });
    assert.equal(h.c.YubSyncLiveEdit.exportProgress(), null);
    h.click(950, 120, false, { altKey: true });
    assert.deepEqual(clone(page.bxs), [[50, 500, -950], [-50, 500, 950]]);
    assert.equal(h.c.deMaten$$module$synpdf.length, 4);
    assert.equal(h.c.deMaten$$module$synpdf[1].linkedBoxes[0].y, 220);
    assert.match(h.buttons['yubsync-edit-status'].textContent, /Measure linked across lines/);
    h.click(950, 120, false, { altKey: true });
    assert.deepEqual(clone(page.bxs), [[50, 500, 950], [50, 500, 950]]);
    assert.equal(h.c.deMaten$$module$synpdf.length, 5);
});

test('cross-page Alt-click saves both endpoints and maps the sync or undo as one edit', async () => {
    const h = setup({ pageCount: 3 }); usePlayerGeometry(h);
    h.c.deMetriek$$module$synpdf[2] = { cxs: [], bxs: [] };
    h.c.deTijden$$module$synpdf.push({ t: 2, mix: 1 }, { t: 6, mix: 3 });
    h.c.lastSynced$$module$synpdf = 2;
    const before = h.snapshot();
    const original = clone(h.c.deMetriek$$module$synpdf);
    h.key('q');
    h.click(950, 120, false, { altKey: true });
    assert.deepEqual(clone(h.c.deTijden$$module$synpdf), [{ t: 0, mix: 0 }, { t: 2, mix: 1 }, { t: 6, mix: 2 }]);
    h.key('z', { ctrlKey: true });
    assert.deepEqual(clone(h.c.deMetriek$$module$synpdf), original);
    assert.deepEqual(h.snapshot(), before);
    h.click(950, 120, false, { altKey: true });
    assert.equal(await h.c.YubSyncLiveEdit.prepareSubmission(), true);
    const saved = JSON.parse(h.requests[0].values.metric_arr_data);
    assert.deepEqual(saved.slice(1).map(page => page.bxs), [[[50, 500, -950]], [], [[-50, 500, 950]]]);
});

test('linking a timed continuation keeps the geometry and every timestamp intact', () => {
    const h = setup({ pageCount: 2 }); usePlayerGeometry(h);
    h.c.deTijden$$module$synpdf.push({ t: 2, mix: 1 }, { t: 4, mix: 2 }, { t: 6, mix: 3 });
    h.c.lastSynced$$module$synpdf = 3;
    const before = h.snapshot();
    const original = clone(h.c.deMetriek$$module$synpdf);
    h.key('q'); h.click(950, 120, false, { altKey: true });
    assert.deepEqual(clone(h.c.deMetriek$$module$synpdf), original);
    assert.deepEqual(h.snapshot(), before);
    assert.equal(h.c.YubSyncLiveEdit.exportProgress(), null);
    assert.match(h.buttons['yubsync-edit-status'].textContent, /Measure 3 on page 2.*Backspace/);
});

test('undo or cancel keeps a timestamp recorded after unlinking the continuation', () => {
    const h = setup({ pageCount: 2 }); usePlayerGeometry(h);
    h.c.deMetriek$$module$synpdf[1].bxs[0][2] = -950;
    h.c.deMetriek$$module$synpdf[2].bxs[0][0] = -50;
    h.key('q'); h.click(950, 120, false, { altKey: true });
    assert.equal(h.c.deMetriek$$module$synpdf[2].bxs[0][0], 50);
    h.c.deTijden$$module$synpdf.push({ t: 2, mix: 1 }, { t: 4, mix: 2 });
    h.c.lastSynced$$module$synpdf = 2;
    const before = h.snapshot();
    h.key('z', { ctrlKey: true });
    h.buttons['yubsync-edit-cancel'].click();
    assert.equal(h.c.deMetriek$$module$synpdf[2].bxs[0][0], 50);
    assert.deepEqual(h.snapshot(), before);
    assert(h.c.YubSyncLiveEdit.active);
    assert.match(h.buttons['yubsync-edit-status'].textContent, /Measure 3 on page 2.*Backspace/);
});

test('Q adds and removes boundaries inside already recorded measures without rolling the edit back', () => {
    const h = setup(); usePlayerGeometry(h);
    h.c.deTijden$$module$synpdf.push({ t: 2, mix: 1 });
    h.c.lastSynced$$module$synpdf = 1;
    const before = h.snapshot();
    h.key('q'); h.click(300, 120);
    assert.deepEqual(clone(h.c.deMetriek$$module$synpdf[1].bxs[0]), [50, 300, 500, 950]);
    assert.deepEqual(h.snapshot(), before);
    h.click(300, 120);
    assert.deepEqual(clone(h.c.deMetriek$$module$synpdf[1].bxs[0]), [50, 500, 950]);
    assert.deepEqual(h.snapshot(), before);
    assert.equal(h.buttons['yubsync-edit-status'].hidden, false);
    assert.match(h.buttons['yubsync-edit-status'].textContent, /geometry updated/);
    assert.equal(h.toolbar.hidden, true);
});

test('Q rebases saved part jumps using live edit logic and rebuilds the expanded player boxes', () => {
    const h = setup(); usePlayerGeometry(h);
    h.c.SynpdfPartJumps = require(path.join(root, 'js/part-jumps.js'));
    h.c.SynpdfPartJumps.save(h.c.deMetriek$$module$synpdf, [{ jmp: 1, dst: 0 }]);
    h.key('q'); h.click(700, 120);
    assert.deepEqual(clone(h.c.deMetriek$$module$synpdf[1].bxs[0]), [50, 500, 700, 950]);
    assert.deepEqual(clone(h.c.deMetriek$$module$synpdf[1].partJumps.jumps), [{ jmp: 2, dst: 0 }]);
    assert.equal(h.c.deMaten$$module$synpdf.length, 7);
    h.key('z', { ctrlKey: true });
    assert.deepEqual(clone(h.c.deMetriek$$module$synpdf[1].bxs[0]), [50, 500, 950]);
    assert.deepEqual(clone(h.c.deMetriek$$module$synpdf[1].partJumps.jumps), [{ jmp: 1, dst: 0 }]);
    assert.equal(h.c.deMaten$$module$synpdf.length, 5);
});

test('Q edits in a finished sync retain the concluding 9999 timestamp without generating extra times', () => {
    const h = setup(); usePlayerGeometry(h);
    h.c.deTijden$$module$synpdf.push({ t: 2, mix: 1 }, { t: 9999, mix: 2, end: true });
    h.c.lastSynced$$module$synpdf = 2;
    h.c.opt$$module$synpdf.synbox = 0;
    h.key('q'); h.click(300, 120);
    assert.deepEqual(clone(h.c.deTijden$$module$synpdf), [{ t: 0, mix: 0 }, { t: 2, mix: 1 }, { t: 9999, mix: 3, end: true }]);
    assert.equal(h.c.deMaten$$module$synpdf.length, 4);
});

test('S shows its count box by the measure and a digit immediately splits the player boxes', () => {
    const h = setup(), before = h.snapshot(); usePlayerGeometry(h);
    h.key('s'); h.click(300, 120);
    const popup = h.buttons['yubsync-split-popup'];
    assert.equal(popup.hidden, false);
    assert.match(popup.textContent, /^_ measures/);
    assert.equal(popup.style.left, '312px');
    assert.equal(popup.style.top, '132px');
    assert.equal(h.c.YubSyncLiveEdit.exportProgress(), null);
    assert.equal(h.key('4').prevented, true);
    assert.equal(popup.hidden, true);
    assert.equal(h.c.deMaten$$module$synpdf.length, 6);
    assert.equal(h.c.msc_wz$$module$synpdf.maatloper.box.width, 112.5);
    assert.deepEqual(clone(h.c.deMetriek$$module$synpdf[1].bxs[0]), [50, 162.5, 275, 387.5, 500, 950]);
    assert.deepEqual(clone(h.c.deMetriek$$module$synpdf[1].cxs[0].restSplitXs), [162.5, 275, 387.5]);
    assert.deepEqual(h.snapshot(), before);
    h.key('z', { ctrlKey: true });
    assert.equal(h.c.msc_wz$$module$synpdf.maatloper.box.width, 450);
    assert.equal(h.c.deMetriek$$module$synpdf[1].cxs[0].restSplitXs, undefined);
});

test('S supports Shift-held multiple digits and applies them on Shift release', () => {
    const h = setup(); usePlayerGeometry(h);
    h.key('s'); h.click(700, 120);
    h.key('!', { code: 'Digit1', shiftKey: true });
    h.key('@', { code: 'Digit2', shiftKey: true });
    assert.match(h.buttons['yubsync-split-popup'].textContent, /^12 measures/);
    assert.equal(h.c.YubSyncLiveEdit.exportProgress(), null);
    assert.equal(h.key('Shift', {}, 'keyup').prevented, true);
    assert.equal(h.buttons['yubsync-split-popup'].hidden, true);
    assert.equal(h.c.deMaten$$module$synpdf.length, 14);
});

test('S consumes Backspace for count entry, handles invalid input, and cancels without altering sync', () => {
    const h = setup(), before = h.snapshot(), metrics = clone(h.c.deMetriek$$module$synpdf);
    h.key('s'); h.click(700, 120);
    assert.equal(h.key('0').prevented, true);
    assert.match(h.buttons['yubsync-edit-status'].textContent, /1 to 100/);
    h.key('!', { code: 'Digit1', shiftKey: true });
    assert.equal(h.key('Backspace').prevented, true);
    assert.match(h.buttons['yubsync-split-popup'].textContent, /^_ measures/);
    assert.equal(h.key('Escape').prevented, true);
    assert.equal(h.buttons['yubsync-split-popup'].hidden, true);
    assert.deepEqual(clone(h.c.deMetriek$$module$synpdf), metrics);
    assert.deepEqual(h.snapshot(), before);
    h.click(700, 120);
    assert.equal(h.buttons['yubsync-split-popup'].hidden, false, 'Escape cancels only the count, leaving S active');
    h.key('q');
    assert.equal(h.buttons['yubsync-split-popup'].hidden, true);
    assert.equal(h.key('3').prevented, false);
});

test('pending S input must be finished or cancelled before submission and does not capture text fields', async () => {
    const h = setup(); h.key('s'); h.click(700, 120);
    assert.equal(h.key('3', { target: { closest: () => ({}) } }).prevented, false);
    assert.equal(h.key('s', { ctrlKey: true }).prevented, false);
    assert.equal(await h.c.YubSyncLiveEdit.prepareSubmission(), false);
    assert.equal(h.buttons['yubsync-split-popup'].hidden, false);
    assert.equal(h.requests.length, 0);
    h.key('3', { shiftKey: true });
    assert.equal(h.key('Enter').prevented, true);
    assert.equal(await h.c.YubSyncLiveEdit.prepareSubmission(), true);
    assert.equal(h.requests.length, 1);
});

test('Y merges save the training exclusion and leave the chosen barlines intact', async () => {
    const h = setup();
    const page = h.c.deMetriek$$module$synpdf[1];
    page.cxs.push({ cs: [180, 220], xs: { x1: 50, x2: 950 } });
    page.bxs.push([50, 300, 950]);
    h.key('y'); h.click(300, 120, false, { ctrlKey: true });
    assert.equal(await h.c.YubSyncLiveEdit.prepareSubmission(), true);
    const saved = JSON.parse(h.requests[0].values.metric_arr_data)[1];
    assert.deepEqual(saved.bxs, [[50, 500, 950]]);
    assert.equal(saved.cxs[0].trainingDivisi, true);
});

for (const mode of ['q', 'w', 's', 'y']) {
    test(`the superuser can use ${mode.toUpperCase()} with a hidden toolbar and preserve the sync`, async () => {
        const h = setup(), before = h.snapshot();
        assert.equal(h.key(mode).prevented, true);
        assert.equal(h.c.YubSyncLiveEdit.active, true);
        if (mode === 'w') { h.click(50, 280); h.click(950, 320); }
        else h.click(700, 120);
        if (mode === 'y') assert.equal(h.c.deMetriek$$module$synpdf[1].cxs[0].trainingDivisi, undefined);
        if (mode === 's') h.key('3');
        assert(h.c.YubSyncLiveEdit.exportProgress(), h.buttons['yubsync-edit-status'].textContent);
        assert.deepEqual(h.snapshot(), before);
        assert.equal(h.toolbar.hidden, true);
        h.key('Escape');
        assert.equal(h.c.YubSyncLiveEdit.active, true, 'Escape keeps unsaved corrections');
        assert.equal(await h.c.YubSyncLiveEdit.prepareSubmission(), true);
        assert.equal(h.requests.length, 1);
        assert.equal(h.requests[0].values.source, 'yubsync');
        assert.equal(h.requests[0].values.metric_arr_id, 819);
        assert.deepEqual(h.snapshot(), before);
        assert.equal(h.c.YubSyncLiveEdit.active, false);
        assert.equal(h.toolbar.hidden, true);
    });
}

test('ordinary admins cannot activate correction keys or hidden buttons', () => {
    for (const allowed of [false, undefined, 'true']) {
        const h = setup({ allowed }), before = clone(h.c.deMetriek$$module$synpdf);
        if (allowed === undefined) delete h.c.yubsyncCanEditScore;
        for (const mode of ['q', 'w', 's', 'y']) assert.equal(h.key(mode).prevented, false);
        for (const button of h.modes) button.click();
        assert.equal(h.c.YubSyncLiveEdit.active, false);
        assert.deepEqual(clone(h.c.deMetriek$$module$synpdf), before);
        assert.equal(h.requests.length, 0);
    }
});

test('typing and browser modifiers cannot start a correction session', () => {
    const h = setup();
    for (const mode of ['q', 'w', 's', 'y']) {
        for (const options of [{ ctrlKey: true }, { metaKey: true }, { altKey: true },
            { isComposing: true }, { target: { closest: () => ({}) } }]) {
            assert.equal(h.key(mode, options).prevented, false);
        }
    }
    assert.equal(h.c.YubSyncLiveEdit.active, false);
});

test('Ctrl+Z undoes a correction while submitting saves without visible controls', async () => {
    const h = setup(), before = clone(h.c.deMetriek$$module$synpdf);
    h.key('q'); h.click(700, 120);
    assert.equal(h.key('z', { ctrlKey: true }).prevented, true);
    assert.deepEqual(clone(h.c.deMetriek$$module$synpdf), before);
    h.click(700, 120);
    assert.equal(await h.c.YubSyncLiveEdit.prepareSubmission(), true);
    assert.equal(h.requests.length, 1);
    assert.equal(h.c.YubSyncLiveEdit.active, false);
    assert.equal(h.toolbar.hidden, true);
});

test('Ctrl+S and Cmd+S never save score corrections', () => {
    const h = setup();
    h.key('q'); h.click(700, 120);
    const before = clone(h.c.deMetriek$$module$synpdf);
    for (const key of ['s', 'S']) {
        for (const modifier of ['ctrlKey', 'metaKey']) {
            assert.equal(h.key(key, { [modifier]: true }).prevented, false);
        }
    }
    assert.equal(h.requests.length, 0);
    assert.equal(h.c.YubSyncLiveEdit.active, true);
    assert.deepEqual(clone(h.c.deMetriek$$module$synpdf), before);
});

test('a failed correction save preserves edits and sync for retry', async () => {
    const h = setup({ failSave: true }), before = h.snapshot();
    h.key('q'); h.click(700, 120);
    assert.equal(await h.c.YubSyncLiveEdit.prepareSubmission(), false);
    assert.equal(h.c.YubSyncLiveEdit.active, true);
    assert(h.c.YubSyncLiveEdit.exportProgress());
    assert.deepEqual(h.snapshot(), before);
});

test('YubSync save requests enforce the configured superuser before database access', (t) => {
    const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'yubsync-save-'));
    t.after(() => fs.rmSync(fixture, { recursive: true, force: true }));
    const endpoint = 'update_monkeywrench_metric_arr.php';
    fs.copyFileSync(path.join(root, endpoint), path.join(fixture, endpoint));
    fs.mkdirSync(path.join(fixture, 'phpfiles'));
    fs.writeFileSync(path.join(fixture, 'session_config.php'), '<?php // Session supplied by the test.');
    fs.writeFileSync(path.join(fixture, 'phpfiles/library_cache.php'), '<?php exit("allowed");');
    for (const [role, id, source, configured, allowed] of [
        ['admin', 1, 'yubsync', null, true], ['admin', 2, 'yubsync', null, false],
        ['user', 1, 'yubsync', null, false], ['admin', 2, '', null, true],
        ['admin', 7, 'yubsync', 7, true], ['admin', 1, 'yubsync', 7, false]
    ]) {
        fs.writeFileSync(path.join(fixture, 'phpfiles/config.php'), configured === null
            ? '<?php' : `<?php define('MW_SUPER_ADMIN_USER_ID', ${configured});`);
        const php = `$_SESSION = ['user_role' => '${role}', 'user_id' => ${id}]; $_POST = ['source' => '${source}']; require '${endpoint}';`;
        const result = execFileSync('php', ['-r', php], { encoding: 'utf8', cwd: fixture });
        assert.equal(result === 'allowed', allowed, `${role} ${id}, source ${source}, configured ${configured}`);
        if (!allowed) assert.equal(JSON.parse(result).success, false);
    }
});

test('Shift+M marks across pages in creation order, supports naming and Undo, and saves without changing sync', async () => {
    const h = setup({ pageCount: 2 }), before = h.snapshot();
    assert.equal(h.key('m').prevented, false);
    assert.equal(h.key('M', { shiftKey: true }).prevented, true);
    h.click(600, 720);
    let ed = h.editor();
    assert.ok(ed);
    ed.input.value = 'II. Adagio';
    ed.saveBtn.dispatch('click');
    h.click(250, 120, true);
    assert.deepEqual(h.overlays.map(token => token.textContent), ['M1: II. Adagio','M2']);
    assert.equal(h.overlays[0].style.left, '500px');
    assert.equal(h.overlays[1].style.left, '50px');
    h.key('z',{ ctrlKey:true });
    assert.deepEqual(h.overlays.map(token => token.textContent), ['M1: II. Adagio']);
    assert.deepEqual(h.snapshot(), before);
    h.key('Escape');
    assert.equal(h.overlays.length, 0);
    assert.equal(await h.c.YubSyncLiveEdit.prepareSubmission(), true);
    const saved = JSON.parse(h.requests[0].values.metric_arr_data)[1].partJumps;
    assert.deepEqual(saved.movementStarts, [3]);
    assert.deepEqual(saved.movements, [{ start: 3, name: 'II. Adagio' }]);
    assert.deepEqual(h.snapshot(), before);
});
