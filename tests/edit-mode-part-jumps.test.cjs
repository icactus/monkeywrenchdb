const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const folder = path.join(__dirname, '../synpdf_182/editmode');
const tools = fs.readFileSync(path.join(folder, 'edit-mode-tools.js'), 'utf8');
const store = fs.readFileSync(path.join(folder, 'metric-store.js'), 'utf8');
const logger = fs.readFileSync(path.join(folder, 'correction-log-tools.js'), 'utf8');
const jumpEditor = fs.readFileSync(path.join(folder, 'part-jump-editor.js'), 'utf8');
const partJumps = require('../js/part-jumps.js');

const clone = value => JSON.parse(JSON.stringify(value));

function definition(name) {
    const start = tools.indexOf('function ' + name + '(');
    assert(start >= 0, 'Missing function ' + name);
    return tools.slice(start, tools.indexOf('\n}', start) + 2);
}

function makeElement(tag = 'div') {
    const listeners = new Map();
    const el = {
        tagName: tag.toUpperCase(),
        id: '',
        className: '',
        textContent: '',
        style: {},
        disabled: false,
        hidden: false,
        children: [],
        attributes: {},
        dataset: {},
        setAttribute(k, v) { this.attributes[k] = String(v); },
        addEventListener(type, fn) {
            if (!listeners.has(type)) listeners.set(type, []);
            listeners.get(type).push(fn);
        },
        dispatch(type, event = {}) {
            for (const fn of listeners.get(type) || []) fn(event);
        },
        append(...nodes) { this.children.push(...nodes); },
        appendChild(node) { this.children.push(node); return node; },
        contains(target) { return target === el || this.children.some(c => c.contains?.(target)); },
        before() {},
        after() {},
        remove() {
            const parent = el._parent;
            if (parent) parent.children = parent.children.filter(c => c !== el);
        },
        querySelectorAll(selector) {
            const cls = selector.startsWith('.') ? selector.slice(1) : '';
            return this.children.filter(c => c.className === cls);
        }
    };
    const origAppend = el.appendChild.bind(el);
    el.appendChild = node => { node._parent = el; return origAppend(node); };
    return el;
}

function createHarness(pages) {
    const stored = new Map();
    const alerts = [];
    const docListeners = new Map();
    const notation = makeElement('div');
    notation.id = 'notation';
    const body = makeElement('body');
    const pagenumInput = { value: '1', addEventListener() {} };
    const statusEl = { textContent: '' };

    const metrics = [1000, ...pages.map(p => clone(p))];
    const c = vm.createContext({
        console,
        Blob,
        SynpdfPartJumps: partJumps,
        pdfFnm$$module$synpdf: '101-1.pdf',
        scoreFnm$$module$synpdf: '101-1',
        pdfDoc$$module$synpdf: { numPages: pages.length },
        opt$$module$synpdf: { pagenum: 1, synbox: false },
        deMetriek$$module$synpdf: metrics,
        rendering$$module$synpdf: false,
        metricPrecomputeInProgress$$module$synpdf: false,
        QisActive: true,
        NisActive: false,
        WisActive: false,
        SisActive: false,
        YisActive: false,
        GeometryModeActive: false,
        splitDragState: null,
        yDragState: null,
        notation,
        startPoint: null,
        endPoint: null,
        exactBoundariesMode: true,
        getNotationPoint: event => ({ x: event.clientX, y: event.clientY }),
        getSystemHitBounds: (_page, _sys, cs) => ({ top: Math.min(...cs), bottom: Math.max(...cs) }),
        getSystemSortTop: system => Math.min(...system.cs),
        getSystemTopBottomAtX: system => ({ top: Math.min(...system.cs), bottom: Math.max(...system.cs) }),
        getSystemVerticalEnvelope: system => ({ top: Math.min(...system.cs), bottom: Math.max(...system.cs) }),
        isEditorKeyboardInput: () => false,
        requestRefresh() { c.SynpdfPartJumpEditor.refresh(); },
        alert: message => alerts.push(message),
        setTimeout: fn => { fn(); return 1; },
        clearTimeout() {},
        CustomEvent: function CustomEvent(type) { this.type = type; },
        MutationObserver: function MutationObserver() { this.observe = () => {}; },
        localStorage: {
            getItem: key => stored.get(key) ?? null,
            setItem: (key, value) => stored.set(key, value)
        },
        innerWidth: 1200,
        innerHeight: 800,
        document: {
            body,
            createElement: tag => makeElement(tag),
            getElementById: id => ({
                notation,
                pagenum: pagenumInput,
                'correction-log-status': statusEl
            })[id] ?? null,
            addEventListener(type, fn) {
                if (!docListeners.has(type)) docListeners.set(type, []);
                docListeners.get(type).push(fn);
            },
            removeEventListener(type, fn) {
                const list = docListeners.get(type);
                if (list) docListeners.set(type, list.filter(item => item !== fn));
            },
            dispatchEvent(event) {
                for (const fn of [...(docListeners.get(event.type) || [])]) fn(event);
            }
        }
    });
    c.window = c;

    vm.runInContext(store, c);
    vm.runInContext(logger, c);
    c.SynpdfCorrectionTools.init();
    vm.runInContext(jumpEditor, c);
    c.document.dispatchEvent({ type: 'DOMContentLoaded' });

    for (const name of [
        'removeBarlinesInSplitDrag',
        'toggleTacetAtPoint',
        'applySplitCount',
        'handleSplitMark',
        'addRemoveBxs$$module$synpdf',
        'editCxsGroups$$module$synpdf',
        'buildYMergeFromSelection',
        'mergeSystemsInYSelection'
    ]) {
        vm.runInContext(definition(name), c);
    }

    return {
        c,
        alerts,
        notation,
        body,
        editor() {
            const el = body.children.find(node => node.id === 'mw-movement-editor');
            if (!el) return null;
            const walk = node => [node, ...(node.children || []).flatMap(walk)];
            const all = walk(el);
            return {
                el,
                input: all.find(n => n.className === 'mw-movement-name-input'),
                saveBtn: all.find(n => n.dataset?.movementAction === 'save'),
                removeBtn: all.find(n => n.dataset?.movementAction === 'remove'),
                cancelBtn: all.find(n => n.dataset?.movementAction === 'cancel')
            };
        },
        setPage(n) {
            c.opt$$module$synpdf.pagenum = n;
            pagenumInput.value = String(n);
            c.SynpdfPartJumpEditor.refresh();
        },
        tokens() {
            return notation.querySelectorAll('.part-repeat-token').map(node => ({
                text: node.textContent,
                left: node.style.left,
                top: node.style.top,
                fontSize: node.style.fontSize
            }));
        },
        jumps() {
            return clone(c.deMetriek$$module$synpdf[1].partJumps?.jumps || []);
        }
    };
}

function makeStaff(top = 100) {
    return {
        cs: [top, top + 8, top + 16, top + 24, top + 32],
        csl: [top, top + 8, top + 16, top + 24, top + 32],
        csr: [top, top + 8, top + 16, top + 24, top + 32],
        xs: { x1: 50, x2: 950 }
    };
}

test('adding barlines in editmode before, inside, and after repeated measures rebases saved jumps without reclicking', () => {
    const h = createHarness([
        { cxs: [makeStaff(100)], bxs: [[50, 200, 350, 500, 650, 800, 950]] }
    ]);

    // Long-click Jump_1 on measure 4 ([650, 800]), then Repeat_1 on measure 2 ([350, 500]).
    assert.equal(h.c.SynpdfPartJumpEditor.handleLongClick({ xInNotation: 720, yInNotation: 116 }), true);
    assert.equal(h.c.SynpdfPartJumpEditor.handleLongClick({ xInNotation: 420, yInNotation: 116 }), true);
    assert.deepEqual(h.jumps(), [{ jmp: 4, dst: 2 }]);
    assert.equal(h.tokens().length, 2);

    // Add a barline BEFORE Repeat_1 at x=120 -> both dst and jmp shift by +1.
    assert.equal(h.c.addRemoveBxs$$module$synpdf({ clientX: 120, clientY: 116 }), true);
    assert.deepEqual(h.jumps(), [{ jmp: 5, dst: 3 }]);
    assert.equal(h.tokens().length, 2);
    assert.doesNotThrow(() => h.c.SynpdfPartJumpEditor.validateSubmission());

    // Add a barline INSIDE Repeat_1 at x=420 -> dst stays on [350, 420] (3), jmp shifts to 6.
    assert.equal(h.c.addRemoveBxs$$module$synpdf({ clientX: 420, clientY: 116 }), true);
    assert.deepEqual(h.jumps(), [{ jmp: 6, dst: 3 }]);

    // Add a barline INSIDE Jump_1 at x=720 -> jmp shifts to [720, 800] (7).
    assert.equal(h.c.addRemoveBxs$$module$synpdf({ clientX: 720, clientY: 116 }), true);
    assert.deepEqual(h.jumps(), [{ jmp: 7, dst: 3 }]);

    // Add a barline AFTER Jump_1 at x=880 -> indices stay [7, 3] and shape stays valid.
    assert.equal(h.c.addRemoveBxs$$module$synpdf({ clientX: 880, clientY: 116 }), true);
    assert.deepEqual(h.jumps(), [{ jmp: 7, dst: 3 }]);
    assert.doesNotThrow(() => h.c.SynpdfPartJumpEditor.validateSubmission());

    // Remove the non-boundary barline at x=120 -> indices shift back by -1.
    assert.equal(h.c.addRemoveBxs$$module$synpdf({ clientX: 120, clientY: 116 }), true);
    assert.deepEqual(h.jumps(), [{ jmp: 6, dst: 2 }]);
    assert.equal(h.alerts.length, 0);
});

test('removing a Jump or Repeat boundary barline in editmode cancels cleanly and preserves jumps and CNN log', () => {
    const h = createHarness([
        { cxs: [makeStaff(100)], bxs: [[50, 200, 350, 500, 650, 800, 950]] }
    ]);
    assert.equal(h.c.SynpdfPartJumpEditor.handleLongClick({ xInNotation: 720, yInNotation: 116 }), true);
    assert.equal(h.c.SynpdfPartJumpEditor.handleLongClick({ xInNotation: 420, yInNotation: 116 }), true);
    const snapshot = clone(h.c.deMetriek$$module$synpdf);

    // Click right on the Jump_1 end barline (x=800) with E logging enabled.
    assert.equal(h.c.addRemoveBxs$$module$synpdf({ clientX: 800, clientY: 116 }, { logForCnn: true }), false);
    assert.match(h.alerts[0], /preserve your jumps/);
    assert.deepEqual(clone(h.c.deMetriek$$module$synpdf), snapshot);
    assert.equal(h.c.MetricStore.getCorrectionLog().length, 0);
});

test('adding a barline while a Jump is still pending keeps the pending Jump anchored to its measure', () => {
    const h = createHarness([
        { cxs: [makeStaff(100)], bxs: [[50, 250, 450, 650, 850]] },
        { cxs: [makeStaff(100)], bxs: [[50, 350, 650, 950]] }
    ]);

    // Go to page 2 and long-click measure 5 ([350, 650]) as pending Jump_1.
    h.setPage(2);
    assert.equal(h.c.SynpdfPartJumpEditor.handleLongClick({ xInNotation: 500, yInNotation: 116 }), true);
    assert.deepEqual(h.tokens().map(t => t.text), ['Jump_1']);

    // Go back to page 1, add a missing barline at x=150, then long-click Repeat_1 on measure 2 ([250, 450]).
    h.setPage(1);
    assert.equal(h.c.addRemoveBxs$$module$synpdf({ clientX: 150, clientY: 116 }), true);
    assert.equal(h.c.SynpdfPartJumpEditor.handleLongClick({ xInNotation: 350, yInNotation: 116 }), true);

    // Pending Jump_1 shifted from 5 -> 6 and paired with Repeat_1 at measure 2!
    assert.deepEqual(h.jumps(), [{ jmp: 6, dst: 2 }]);
    assert.doesNotThrow(() => h.c.SynpdfPartJumpEditor.validateSubmission());
});

test('splitting measures, dense multimeasure rest splits, drag removals, and wrapped marks rebase jumps', () => {
    const h = createHarness([
        {
            cxs: [makeStaff(80), makeStaff(180), makeStaff(280)],
            bxs: [[50, 250, 450, 950], [50, 350, 650, 950], [50, 350, 650, 950]]
        }
    ]);

    // Printed measures: sys0=[0,1,2], sys1=[3,4,5], sys2=[6,7,8].
    // Mark Jump_1 on sys2 measure 7 ([350, 650]) -> Repeat_1 on sys2 measure 6 ([50, 350]).
    assert.equal(h.c.SynpdfPartJumpEditor.handleLongClick({ xInNotation: 500, yInNotation: 296 }), true);
    assert.equal(h.c.SynpdfPartJumpEditor.handleLongClick({ xInNotation: 200, yInNotation: 296 }), true);
    assert.deepEqual(h.jumps(), [{ jmp: 7, dst: 6 }]);

    // Split system 0 measure 0 ([50, 250]) into 4 measures (+3 barlines).
    assert.equal(h.c.applySplitCount({ pageNumber: 1, systemIndex: 0, startPoint: 50, endPoint: 250 }, 4), true);
    assert.deepEqual(h.jumps(), [{ jmp: 10, dst: 9 }]);

    // Dense multimeasure rest split right inside Repeat_1 (sys2 [50, 350] into 450 measures -> step ~0.67px < 0.75px!).
    assert.equal(h.c.applySplitCount({ pageNumber: 1, systemIndex: 2, startPoint: 50, endPoint: 350 }, 450), true);
    assert.deepEqual(h.jumps(), [{ jmp: 459, dst: 9 }]);

    // Drag-remove interior rest split barlines on system 0 ([80..220]), keeping boundary barlines intact.
    h.c.splitDragState = { startX: 80, startY: 75 };
    assert.equal(h.c.removeBarlinesInSplitDrag({ clientX: 220, clientY: 120 }), true);
    assert.deepEqual(h.jumps(), [{ jmp: 456, dst: 6 }]);

    // Alt+Click wrap system 0 end (950) into system 1 start (50): earlier wrapped measure shifts jumps by -1.
    h.c.handleSplitMark({ clientX: 950, clientY: 96 });
    assert.deepEqual(h.jumps(), [{ jmp: 455, dst: 5 }]);
    // Alt+Click again to unwrap -> indices shift back by +1.
    h.c.handleSplitMark({ clientX: 950, clientY: 96 });
    assert.deepEqual(h.jumps(), [{ jmp: 456, dst: 6 }]);
});

test('marking a misread four-bar TACET then splitting it into 54 keeps both repeat boundaries', () => {
    const h = createHarness([{
        cxs: [{ ...makeStaff(), restSplitXs: [100, 150, 200] }],
        bxs: [[50, 100, 150, 200, 250, 400, 600, 800, 950]]
    }]);
    const metrics = () => h.c.deMetriek$$module$synpdf;
    partJumps.save(metrics(), [{ jmp: 6, dst: 5 }]);
    h.c.findStaffAtPoint = () => 0;
    assert.equal(h.c.toggleTacetAtPoint({clientX: 130, clientY: 116}), true);
    assert.deepEqual(h.jumps(), [{ jmp: 3, dst: 2 }]);
    assert.equal(h.c.applySplitCount({pageNumber: 1, systemIndex: 0, startPoint: 50, endPoint: 250}, 54), true);
    assert.deepEqual(h.jumps(), [{ jmp: 56, dst: 55 }]);
    assert.deepEqual(clone(metrics()[1].cxs[0].tacetXs), [150]);
    assert.doesNotThrow(() => h.c.SynpdfPartJumpEditor.validateSubmission());
});

test('G asks before clearing stale pairs and still removes one valid pair without a prompt', () => {
    const h = createHarness([{ cxs: [makeStaff()], bxs: [[50, 200, 400, 600, 800, 950]] }]);
    const data = h.c.deMetriek$$module$synpdf;
    const pressG = () => h.c.document.dispatchEvent({ type: 'keydown', key: 'g', preventDefault() {} });
    const pairs = [{ jmp: 2, dst: 0 }, { jmp: 4, dst: 3 }];
    partJumps.save(data, pairs);
    pressG();
    assert.deepEqual(h.jumps(), pairs.slice(0, 1));
    partJumps.save(data, pairs);
    data[1].bxs[0].splice(1, 0, 100);
    h.c.confirm = message => { assert.match(message, /Remove all/); return false; };
    pressG();
    assert.deepEqual(h.jumps(), pairs);
    h.c.confirm = () => true;
    pressG();
    assert.deepEqual(h.jumps(), []);
});

test('Y-mode system merge rebases jumps on other systems and preserves jumps on the source system', () => {
    const h = createHarness([
        {
            cxs: [makeStaff(80), makeStaff(150), makeStaff(260)],
            bxs: [[50, 500, 950], [50, 300, 600, 950], [50, 400, 700, 950]]
        }
    ]);
    // Printed measures: sys0=[0,1], sys1=[2,3,4], sys2=[5,6,7]. Mark Jump_1=7, Repeat_1=6.
    assert.equal(h.c.SynpdfPartJumpEditor.handleLongClick({ xInNotation: 800, yInNotation: 276 }), true);
    assert.equal(h.c.SynpdfPartJumpEditor.handleLongClick({ xInNotation: 550, yInNotation: 276 }), true);
    assert.deepEqual(h.jumps(), [{ jmp: 7, dst: 6 }]);

    // Merge sys0 and sys1 starting on sys0 (keeps sys0's 2 measures instead of 2+3=5 -> shifts by -3).
    h.c.yDragState = { startX: 200, startY: 96 };
    assert.equal(h.c.mergeSystemsInYSelection({ clientX: 200, clientY: 170 }, false), true);
    assert.deepEqual(h.jumps(), [{ jmp: 4, dst: 3 }]);
});

test('Exception Review add, rest split, remove, boundary protection, and undo keep jumps synchronized', () => {
    const reviewSrc = fs.readFileSync(path.join(folder, 'exception-review.js'), 'utf8');
    const metrics = [
        1000,
        {
            cxs: [makeStaff(100)],
            bxs: [[50, 200, 400, 600, 800, 950]],
            reviewSignals: [{
                spatium: 8,
                candidates: [
                    { x: 120, score: 0.45, accepted: false },
                    { x: 200, score: 0.60, accepted: true },
                    { x: 800, score: 0.60, accepted: true }
                ]
            }]
        }
    ];
    partJumps.save(metrics, [{ jmp: 3, dst: 2 }]); // [400,600]..[600,800]

    const noticeEl = { textContent: '', hidden: true };
    const ctx = vm.createContext({
        console,
        window: {},
        SynpdfPartJumps: partJumps,
        deMetriek$$module$synpdf: metrics,
        pdfFnm$$module$synpdf: '101-1.pdf',
        pdfDoc$$module$synpdf: { numPages: 1 },
        opt$$module$synpdf: { pagenum: 1 },
        MetricStore: {
            setMetricData(data) { ctx.deMetriek$$module$synpdf = data; return true; }
        },
        document: {
            addEventListener() {},
            dispatchEvent() {},
            getElementById: () => null,
            createElement: () => makeElement('div')
        },
        CustomEvent: function CustomEvent(type) { this.type = type; },
        setTimeout: () => 1,
        clearTimeout() {},
        requestRefresh() {}
    });
    ctx.window = ctx;

    // Run exception-review.js in a browser-like VM and expose internal actions for testing.
    const instrumented = reviewSrc.replace(
        '    window.SynpdfExceptionReview = {',
        `    window.__erTest = { state, actAddCandidate, actRemoveBarline, actSetRestCount, actUndo,
            setNotice: el => { noticeEl = el; },
            clickStrip(x) {
                stripCanvas = { width: 1000, getBoundingClientRect: () => ({left: 0, width: 1000}) };
                state.lastCropInfo = { sx: 0, destScale: 1, item: {page: 1, systemIndex: 0, spatium: 8} };
                handleStripClick({clientX: x});
            }
        };
        window.SynpdfExceptionReview = {`
    );
    vm.runInContext(instrumented, ctx);
    ctx.__erTest.setNotice(noticeEl);
    ctx.__erTest.state.documentKey = '101-1.pdf:1';

    // 1. Add barline before Repeat_1 (x=120) -> jumps shift [3,2] -> [4,3].
    ctx.__erTest.state.pinnedItem = { id: 'add-1', kind: 'borderline_reject', page: 1, systemIndex: 0, x: 120, spatium: 8 };
    ctx.__erTest.actAddCandidate();
    assert.deepEqual(clone(metrics[1].partJumps.jumps), [{ jmp: 4, dst: 3 }]);

    // 2. Undo add -> jumps restore to [3,2].
    ctx.__erTest.actUndo();
    assert.deepEqual(clone(metrics[1].partJumps.jumps), [{ jmp: 3, dst: 2 }]);

    // 3. Set multimeasure rest count on measure 0 ([50, 200]) to 3 measures (+2 barlines) -> [5,4].
    ctx.__erTest.state.pinnedItem = { id: 'mmr-1', kind: 'mmr_verify', page: 1, systemIndex: 0, x0: 50, x1: 200, spatium: 8 };
    ctx.__erTest.actSetRestCount(3);
    assert.deepEqual(clone(metrics[1].partJumps.jumps), [{ jmp: 5, dst: 4 }]);

    // 4. Undo rest split -> jumps restore to [3,2].
    ctx.__erTest.actUndo();
    assert.deepEqual(clone(metrics[1].partJumps.jumps), [{ jmp: 3, dst: 2 }]);

    // 5. Try to remove Jump_1 boundary barline (x=800) -> rolled back with notice, jumps untouched!
    const beforeBlocked = clone(metrics);
    ctx.__erTest.state.pinnedItem = { id: 'rm-boundary', kind: 'low_accept', page: 1, systemIndex: 0, x: 800, spatium: 8 };
    ctx.__erTest.actRemoveBarline();
    assert.equal(noticeEl.hidden, false);
    assert.match(noticeEl.textContent, /preserve your jumps/);
    assert.deepEqual(clone(metrics), beforeBlocked);

    // 6. Remove non-boundary barline (x=200) -> jumps shift [3,2] -> [2,1].
    ctx.__erTest.state.pinnedItem = { id: 'rm-ok', kind: 'low_accept', page: 1, systemIndex: 0, x: 200, spatium: 8 };
    ctx.__erTest.actRemoveBarline();
    assert.deepEqual(clone(metrics[1].partJumps.jumps), [{ jmp: 2, dst: 1 }]);

    const beforeStrip = clone(metrics);
    ctx.__erTest.clickStrip(120);
    assert.deepEqual(clone(partJumps.inspect(metrics).jumps), [{ jmp: 3, dst: 2 }]);
    ctx.__erTest.clickStrip(120);
    assert.deepEqual(clone(partJumps.inspect(metrics).jumps), [{ jmp: 2, dst: 1 }]);
    ctx.__erTest.actUndo();
    ctx.__erTest.actUndo();
    assert.deepEqual(clone(metrics), beforeStrip);
    ctx.__erTest.clickStrip(800);
    assert.deepEqual(clone(metrics), beforeStrip);

    // A new repeat placed after this edit depends on the added barline.
    ctx.__erTest.clickStrip(120);
    partJumps.save(metrics, [{ jmp: 3, dst: 1 }]);
    const withNewRepeat = clone(metrics);
    const undoDepth = ctx.__erTest.state.undoStack.length;
    ctx.__erTest.actUndo();
    assert.deepEqual(clone(metrics), withNewRepeat);
    assert.equal(ctx.__erTest.state.undoStack.length, undoDepth);
});

test('Jump / Repeat token font size and stacking offsets scale with metric width so they stay readable under notation zoom', () => {
    for (const width of [1000, 2000, 3000, 4000]) {
        const unit = width / 1000;
        const h = createHarness([
            {
                cxs: [{ cs: [100 * unit, 132 * unit], xs: { x1: 50 * unit, x2: 950 * unit } }],
                bxs: [[50 * unit, 500 * unit, 950 * unit]]
            }
        ]);
        h.c.deMetriek$$module$synpdf[0] = width;
        h.c.MetricStore.setMetricData(h.c.deMetriek$$module$synpdf, { clone: false });
        // Same-measure Jump_1 / Repeat_1 pair so both tokens stack cleanly.
        assert.equal(h.c.SynpdfPartJumpEditor.handleLongClick({ xInNotation: 250 * unit, yInNotation: 116 * unit }), true);
        assert.equal(h.c.SynpdfPartJumpEditor.handleLongClick({ xInNotation: 250 * unit, yInNotation: 116 * unit }), true);
        const tokens = h.tokens();
        assert.equal(tokens.length, 2);
        const jumpToken = tokens.find(t => t.text === 'Jump_1');
        const repeatToken = tokens.find(t => t.text === 'Repeat_1');
        assert.equal(jumpToken.fontSize, `${16 * unit}px`);
        assert.equal(repeatToken.fontSize, `${16 * unit}px`);
        // Rendered size at default 50% zoom (scale = 0.5 * 2000 / width) stays 16px on screen at every width.
        const defaultScale = 0.5 * 2000 / width;
        assert.equal(parseFloat(jumpToken.fontSize) * defaultScale, 16);
        assert.equal(parseFloat(repeatToken.top) - parseFloat(jumpToken.top), 22 * unit);
    }
});

test('Da Capo and multi-Trio forward/backward jumps label To_n vs Repeat_n and stack per measure', () => {
    // 6 measures: Scherzo (0..1), Trio I (2), Trio II (3), Coda (4..5).
    const h = createHarness([
        { cxs: [makeStaff(120)], bxs: [[50, 200, 350, 500, 650, 800, 950]] }
    ]);
    // Jump_1: Trio I (m.2) -> Scherzo (m.0)
    assert.equal(h.c.SynpdfPartJumpEditor.handleLongClick({ xInNotation: 420, yInNotation: 136 }), true);
    assert.equal(h.c.SynpdfPartJumpEditor.handleLongClick({ xInNotation: 120, yInNotation: 136 }), true);
    // Jump_2: Scherzo end (m.1) -> Trio II (m.3) [forward]
    assert.equal(h.c.SynpdfPartJumpEditor.handleLongClick({ xInNotation: 270, yInNotation: 136 }), true);
    assert.equal(h.c.SynpdfPartJumpEditor.handleLongClick({ xInNotation: 570, yInNotation: 136 }), true);
    // Jump_3: Trio II (m.3) -> Scherzo (m.0)
    assert.equal(h.c.SynpdfPartJumpEditor.handleLongClick({ xInNotation: 570, yInNotation: 136 }), true);
    assert.equal(h.c.SynpdfPartJumpEditor.handleLongClick({ xInNotation: 120, yInNotation: 136 }), true);
    // Jump_4: Scherzo end (m.1) -> Coda (m.4) [forward, reuses m.1]
    assert.equal(h.c.SynpdfPartJumpEditor.handleLongClick({ xInNotation: 270, yInNotation: 136 }), true);
    assert.equal(h.c.SynpdfPartJumpEditor.handleLongClick({ xInNotation: 720, yInNotation: 136 }), true);

    assert.deepEqual(h.jumps(), [
        { jmp: 2, dst: 0 },
        { jmp: 1, dst: 3 },
        { jmp: 3, dst: 0 },
        { jmp: 1, dst: 4 }
    ]);
    assert.deepEqual(partJumps.inspect(h.c.deMetriek$$module$synpdf).order, [0,1, 2, 0,1, 3, 0,1, 4,5]);

    const tokens = h.tokens();
    assert.deepEqual(tokens.map(t => t.text), ['Jump_1', 'Repeat_1', 'Jump_2', 'To_2', 'Jump_3', 'Repeat_3', 'Jump_4', 'To_4']);
    // Shared measure m.1 stacks Jump_2 and Jump_4 22px apart; shared m.0 stacks Repeat_1 and Repeat_3 22px apart.
    const byText = Object.fromEntries(tokens.map(t => [t.text, parseFloat(t.top)]));
    assert.equal(byText.Jump_2 - byText.Jump_4, 22);
    assert.equal(byText.Repeat_1 - byText.Repeat_3, 22);
    // Unshared measure m.4 (To_4) sits at the base offset right above the staff, not pushed up by global index.
    assert.equal(byText.To_4, byText.Jump_1);
});

test('Alt-click on a jump measure in Edit Mode toggles joining the two partial measures across the jump', () => {
    const h = createHarness([
        { cxs: [makeStaff(120)], bxs: [[50, 200, 350, 500, 650, 800, 950]] }
    ]);
    // Set Jump_1: m.3 ([500,650]) -> m.0 ([50,200]) with two long clicks.
    assert.equal(h.c.SynpdfPartJumpEditor.handleLongClick({ xInNotation: 570, yInNotation: 136 }), true);
    assert.equal(h.c.SynpdfPartJumpEditor.handleLongClick({ xInNotation: 120, yInNotation: 136 }), true);
    assert.deepEqual(h.jumps(), [{ jmp: 3, dst: 0 }]);
    assert.equal(partJumps.inspect(h.c.deMetriek$$module$synpdf).order.length, 10);

    // Alt-click on the destination measure (m.0) joins m.3 + m.0 into one bar!
    h.c.handleSplitMark({ clientX: 120, clientY: 136 });
    assert.deepEqual(h.jumps(), [{ jmp: 3, dst: 0, join: true }]);
    assert.equal(partJumps.inspect(h.c.deMetriek$$module$synpdf).order.length, 9);
    assert.deepEqual(h.tokens().map(t => t.text), ['Jump_1 (join)', 'Repeat_1 (join)']);

    // Adding a barline inside m.1 preserves join: true while rebasing anchors.
    assert.equal(h.c.addRemoveBxs$$module$synpdf({ clientX: 275, clientY: 136 }), true);
    assert.deepEqual(h.jumps(), [{ jmp: 4, dst: 0, join: true }]);

    // Alt-click on the Jump_1 measure (now m.4, [500,650]) unjoins cleanly.
    h.c.handleSplitMark({ clientX: 570, clientY: 136 });
    assert.deepEqual(h.jumps(), [{ jmp: 4, dst: 0 }]);
    assert.deepEqual(h.tokens().map(t => t.text), ['Jump_1', 'Repeat_1']);

    // Clearing #notation (as Wijzer / page redraws do via $("#notation").empty()) must redraw tokens immediately.
    h.notation.children.forEach(node => { node._parent = null; });
    h.notation.children.length = 0;
    assert.equal(h.tokens().length, 0);
    h.c.SynpdfPartJumpEditor.refresh();
    assert.deepEqual(h.tokens().map(t => t.text), ['Jump_1', 'Repeat_1']);
});

test('regular edit mode can mark, name in creation order, edit from M badges, and remove movements without modifying bars', () => {
    const h = createHarness([1,2].map(()=>({cxs:[makeStaff()],bxs:[[50,300,600,950]]})));
    h.c.MovementModeActive = true;
    const click = x => {
        const ev = { type: 'mousedown', button: 0, clientX: x, clientY: 112, preventDefault(){}, stopImmediatePropagation(){} };
        h.c.document.dispatchEvent(ev);
        h.notation.dispatch('mousedown', ev);
    };
    // Mark page 2 (m.4) first and name it in the popover right when adding
    h.setPage(2); click(300);
    let ed = h.editor();
    assert.ok(ed);
    ed.input.value = 'II. Andante';
    ed.saveBtn.dispatch('click');
    assert.deepEqual(h.tokens().map(t=>t.text), ['M1: II. Andante']);

    // Mark page 1 (m.0) second without naming it yet -> stays M2 in creation order while page 2 stays M1!
    h.setPage(1); click(120);
    assert.deepEqual(clone(h.c.deMetriek$$module$synpdf[1].partJumps.movementStarts), [0, 4]);
    assert.deepEqual(clone(h.c.deMetriek$$module$synpdf[1].partJumps.movements), [
        { start: 4, name: 'II. Andante' },
        { start: 0 }
    ]);
    assert.deepEqual(h.tokens().map(t=>t.text), ['M2']);

    // Exit M mode (back to Q mode) and click the M2 badge directly to name it, then commit on submit!
    h.c.MovementModeActive = false;
    const badge = h.notation.querySelectorAll('.part-repeat-token')[0];
    const badgeEv = { type: 'mousedown', target: badge, button: 0, clientX: 60, clientY: 90, preventDefault(){}, stopImmediatePropagation(){} };
    h.c.document.dispatchEvent(badgeEv);
    h.notation.dispatch('mousedown', badgeEv);
    ed = h.editor();
    assert.ok(ed);
    ed.input.value = 'III. Scherzo';
    h.c.SynpdfPartJumpEditor.validateSubmission();
    assert.deepEqual(h.tokens().map(t=>t.text), ['M2: III. Scherzo']);
    assert.deepEqual(clone(h.c.deMetriek$$module$synpdf[1].partJumps.movements), [
        { start: 4, name: 'II. Andante' },
        { start: 0, name: 'III. Scherzo' }
    ]);

    // Switch to page 2: M1 is still M1: II. Andante; clicking its measure in M mode opens editor and Remove deletes it.
    h.c.MovementModeActive = true;
    h.setPage(2);
    assert.deepEqual(h.tokens().map(t=>t.text), ['M1: II. Andante']);
    click(420);
    ed = h.editor();
    assert.equal(ed.input.value, 'II. Andante');
    ed.removeBtn.dispatch('click');
    assert.deepEqual(h.tokens(), []);
    assert.deepEqual(clone(h.c.deMetriek$$module$synpdf[1].partJumps.movementStarts), [0]);
    assert.deepEqual(h.c.deMetriek$$module$synpdf[2].bxs, [[50,300,600,950]]);
});
