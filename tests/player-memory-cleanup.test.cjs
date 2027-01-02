// Run with: node --test tests/player-memory-cleanup.test.cjs
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const synpdfSource = fs.readFileSync(path.join(__dirname, '../stripped-synpdf.js'), 'utf8');
const extrasSource = fs.readFileSync(path.join(__dirname, '../stripped-synpdf-extras.js'), 'utf8');
const homepageSource = fs.readFileSync(path.join(__dirname, '../js/homepage.js'), 'utf8');
const playerPaneSource = fs.readFileSync(path.join(__dirname, '../js/player-pane.js'), 'utf8');
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };

test('setupPlayPauseButton binds click handler only once across repeated calls', () => {
    const start = extrasSource.indexOf('function handlePlayPauseButtonClick()');
    const end = extrasSource.indexOf('function toggleSettingsMenu()');
    const listeners = [];
    let playCalls = 0;
    const button = {
        addEventListener(type, fn) { if (type === 'click') listeners.push(fn); }
    };
    const context = vm.createContext({
        document: {
            getElementById: id => id === 'play-pause-button' ? button : null
        },
        YT: { PlayerState: { PLAYING: 1 } },
        ybplayer$$module$synpdf: {
            getPlayerState: () => 2,
            playVideo: () => { playCalls++; },
            pauseVideo: () => {}
        },
        setTimeout: () => 1
    });
    vm.runInContext(extrasSource.slice(start, end), context);

    context.setupPlayPauseButton();
    context.setupPlayPauseButton();
    context.setupPlayPauseButton();
    assert.equal(listeners.length, 1, 'repeated setupPlayPauseButton calls must not stack click handlers');
    listeners[0]();
    assert.equal(playCalls, 1);
});

test('Wijzer and startIntf deduplicate document/rollijn listeners and zero removed canvas buffers', () => {
    const docListeners = new Map();
    const rollijnListeners = new Map();
    const offCalls = [];
    const oldCanvas = {
        width: 2000,
        height: 2600,
        classList: { removed: [], remove(c) { this.removed.push(c); } }
    };
    const scrollerEl = {
        querySelectorAll: sel => sel === 'canvas' ? [oldCanvas] : []
    };
    function makeJQuerySet(target) {
        return {
            length: target === '#control-buttons-row' ? 1 : 1,
            0: target === '#notation-scroll' ? scrollerEl : target,
            empty() { return this; },
            append() { return this; },
            css() { return this; },
            prop() { return this; },
            off(ev) {
                if (target === 'DOCUMENT') {
                    ev.split(/\s+/).forEach(e => docListeners.delete(e));
                } else if (target === '#rollijn') {
                    ev.split(/\s+/).forEach(e => rollijnListeners.delete(e));
                } else {
                    offCalls.push(target);
                }
                return this;
            },
            on(ev, fn) {
                if (target === 'DOCUMENT') {
                    ev.split(/\s+/).forEach(e => {
                        if (!docListeners.has(e)) docListeners.set(e, []);
                        docListeners.get(e).push(fn);
                    });
                } else if (target === '#rollijn') {
                    ev.split(/\s+/).forEach(e => {
                        if (!rollijnListeners.has(e)) rollijnListeners.set(e, []);
                        rollijnListeners.get(e).push(fn);
                    });
                }
                return this;
            }
        };
    }

    const wijzerStart = synpdfSource.indexOf('function Wijzer$$module$synpdf(');
    const wijzerEnd = synpdfSource.indexOf('Wijzer$$module$synpdf.prototype.setOffsetX');
    const releaseStart = synpdfSource.indexOf('function releaseCanvasesInContainer$$module$synpdf(');
    const releaseEnd = synpdfSource.indexOf('function refreshMetricGeometry$$module$synpdf(');
    const startIntfStart = synpdfSource.indexOf('function startIntf$$module$synpdf(');
    const startIntfEnd = synpdfSource.indexOf('// Vars for restoring position');

    const winListeners = [];
    const context = vm.createContext({
        window: {
            twoUpMode: false,
            addEventListener(ev, fn) { winListeners.push({ ev, fn }); },
            removeEventListener(ev, fn) {
                const idx = winListeners.findIndex(x => x.ev === ev && x.fn === fn);
                if (idx >= 0) winListeners.splice(idx, 1);
            }
        },
        document: {
            getElementById: () => null,
            documentElement: { clientWidth: 1200, classList: { contains: () => false, toggle() {} } }
        },
        localStorage: { getItem: () => null, setItem() {} },
        $: sel => makeJQuerySet(sel === context.document ? 'DOCUMENT' : sel),
        setRollijnVisible() {},
        setZoomControlsEnabled() {},
        initIntersectionObserver() {},
        setupPlayPauseButton() {},
        globalHighlightColor: '#00d4ff',
        tixlb$$module$synpdf: [],
        times$$module$synpdf: [],
        elmed$$module$synpdf: {},
        dummyPlayer$$module$synpdf: {},
        msc_wz$$module$synpdf: null,
        lijn_shift$$module$synpdf() {},
        opt$$module$synpdf: {},
        doresize$$module$synpdf: 0,
        setTimeout: () => 1,
        clearTimeout() {}
    });
    context.window = Object.assign(context, context.window);
    vm.runInContext(
        synpdfSource.slice(releaseStart, releaseEnd) + '\n' +
        synpdfSource.slice(wijzerStart, wijzerEnd) + '\n' +
        'Wijzer$$module$synpdf.prototype.setTmargin = function () {};\n' +
        synpdfSource.slice(startIntfStart, startIntfEnd),
        context
    );

    // Rebuild 4 times (simulating part switches / two-up toggles)
    for (let i = 0; i < 4; i++) {
        oldCanvas.width = 2000;
        oldCanvas.height = 2600;
        context.startIntf$$module$synpdf({ width: 1000 });
        assert.equal(oldCanvas.width, 0, 'old canvas width zeroed before empty');
        assert.equal(oldCanvas.height, 0, 'old canvas height zeroed before empty');
    }
    assert.equal(offCalls.filter(x => x === oldCanvas).length, 4, 'jQuery handlers detached from cleared canvases');
    assert.equal((docListeners.get('fullscreenchange.synpdfToolbar') || []).length, 0, 'no redundant fullscreenchange toolbar listener');
    assert.equal(rollijnListeners.get('mousedown.synpdfRollijn').length, 1, '#rollijn mousedown listener does not stack');
    assert.equal(winListeners.filter(x => x.ev === 'resize').length, 0, 'no redundant window resize toolbar listener');
});

test('buildAllPageShells cleans up off-screen pages and does not pin all PDFPageProxy entries in pageCache', async () => {
    const builder = synpdfSource.slice(
        synpdfSource.indexOf('async function buildAllPageShells$$module$synpdf('),
        synpdfSource.indexOf('function pdfCacheBustUrl$$module$synpdf')
    );
    const helperStart = synpdfSource.indexOf('function getPdfPage$$module$synpdf(');
    const helper = synpdfSource.slice(helperStart, synpdfSource.indexOf('\n}', helperStart) + 2);

    const cleanedPages = [];
    const pdf = {
        numPages: 20,
        getPage: async number => ({
            rotate: 0,
            getViewport: () => ({ width: 600, height: 800 }),
            cleanup() { cleanedPages.push(number); }
        })
    };
    const context = vm.createContext({
        console, Promise,
        pdfDoc$$module$synpdf: pdf,
        pageCache: {}, pageView: {}, pageRenderPriorities: new Map(),
        deNot$$module$synpdf: { classList: { contains: () => false } },
        deMetriek$$module$synpdf: [900],
        document: { createElement: () => ({ style: {}, classList: { remove() {} } }) },
        getComputedStyle: () => ({ rowGap: '0px' }),
        requestAnimationFrame: cb => cb(),
        setTimeout: cb => cb(),
        compPage$$module$synpdf: canvas => canvas,
        renderPageIfNotRendered() {}
    });
    vm.runInContext(helper + '\n' + builder, context);
    await context.buildAllPageShells$$module$synpdf(pdf, () => true);

    assert.equal(Object.keys(context.pageView).length, 20, 'pageView retains lightweight geometry for every page');
    assert.deepEqual(Object.keys(context.pageCache), ['1'], 'only eager page 1 remains cached in pageCache');
    assert.equal(cleanedPages.length, 19, 'all 19 non-eager pages had page.cleanup() called');
});

test('desktop rendering caps DPR at 2, clamps oversized canvas area to 6 MP, and bounds cache to 8/10 pages', async () => {
    const renderer = synpdfSource.slice(
        synpdfSource.indexOf('let renderedPages = 1;'),
        synpdfSource.indexOf('function compPage$$module$synpdf(')
    );
    const canvases = new Map();
    const classes = new Set();
    canvases.set('canvas1', {
        id: 'canvas1', width: 1, height: 1,
        style: { width: '1400px', height: '1900px' },
        classList: { contains: c => classes.has(c), add: c => classes.add(c), remove: c => classes.delete(c) },
        getContext: () => ({})
    });
    const context = vm.createContext({
        console, queueMicrotask,
        window: { twoUpMode: false, innerWidth: 1600, innerHeight: 1000, devicePixelRatio: 3 },
        document: { getElementById: id => canvases.get(id) || null },
        IntersectionObserver: class { observe() {} disconnect() {} },
        $: () => ({ show() {} }),
        deMetriek$$module$synpdf: [1400], canShowDemaat: false,
        pdfDoc$$module$synpdf: {
            numPages: 10,
            getPage: async () => ({
                _pageInfo: { view: [0, 0, 1000, 1400] }, rotate: 0,
                cleanup() {},
                getViewport: ({ scale }) => ({ width: 1000 * scale, height: 1400 * scale }),
                render: () => ({ promise: Promise.resolve(), cancel() {} })
            })
        }
    });
    vm.runInContext(renderer, context);

    assert.equal(vm.runInContext('MAX_RENDERED_PAGES', context), 8, 'desktop 1-up cache budget is 8');
    context.window.twoUpMode = true;
    context.updateMaxRenderedPages();
    assert.equal(vm.runInContext('MAX_RENDERED_PAGES', context), 10, 'desktop 2-up cache budget is 10');

    context.handleIntersect([{ target: canvases.get('canvas1'), isIntersecting: true }]);
    await flush();
    const c1 = canvases.get('canvas1');
    // At DPR 3 -> clamped to DPR 2 (2800x3920 = 10.98 MP) -> clamped to <= 6 MP!
    assert.ok(c1.width * c1.height <= 6000000, `desktop canvas area ${c1.width}x${c1.height} must stay <= 6 MP`);
    assert.ok(c1.width > 1800, 'canvas remains crisp high-res');
});

test('homepage releases global listeners and catalog state once #study-home disconnects on player open', async () => {
    const docListeners = new Set();
    const winListeners = new Set();
    const mqListeners = new Set();
    let connected = true;

    const makeStubEl = () => ({
        dataset: {}, style: {}, className: '', hidden: false, value: '', children: [],
        get isConnected() { return connected; },
        addEventListener() {}, removeEventListener() {},
        setAttribute() {}, getAttribute: () => null, removeAttribute() {},
        append() {}, replaceChildren() {}, querySelectorAll: () => [],
        focus() {}, classList: { toggle() { return false; }, remove() {}, add() {}, contains: () => false }
    });
    const els = new Map();
    const getEl = id => { if (!els.has(id)) els.set(id, makeStubEl()); return els.get(id); };

    const winHandlers = new Map();
    const ctx = vm.createContext({
        console, URLSearchParams, URL, setTimeout: () => 1, clearTimeout() {},
        requestAnimationFrame() {},
        location: { search: '', href: 'http://localhost/', pathname: '/' },
        history: { replaceState() {} },
        localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
        fetch: async () => ({ ok: true, json: async () => ({ pieces: [], instruments: [] }) }),
        matchMedia: () => ({
            matches: false,
            addEventListener(type, fn) { mqListeners.add(fn); },
            removeEventListener(type, fn) { mqListeners.delete(fn); }
        }),
        document: {
            getElementById: getEl,
            createElement: makeStubEl,
            createElementNS: () => makeStubEl(),
            createTextNode: t => String(t),
            querySelector: () => null,
            activeElement: { tagName: 'BODY' },
            body: { classList: { contains: () => false } },
            addEventListener(type, fn) { docListeners.add(`${type}:${fn.name || 'fn'}`); },
            removeEventListener(type, fn) { docListeners.delete(`${type}:${fn.name || 'fn'}`); }
        },
        MWLibrary: { catalog: async () => ({ pieces: [], instruments: [] }) },
        decodeHtmlEntities: v => String(v || ''),
        addEventListener(type, fn) {
            winListeners.add(type);
            if (!winHandlers.has(type)) winHandlers.set(type, []);
            winHandlers.get(type).push(fn);
        },
        removeEventListener(type, fn) {
            const list = winHandlers.get(type) || [];
            const idx = list.indexOf(fn);
            if (idx >= 0) list.splice(idx, 1);
            if (!list.length) winListeners.delete(type);
        },
        dispatchEvent() {}
    });
    ctx.window = ctx;
    vm.runInContext(homepageSource, ctx);
    await flush();

    assert.equal(docListeners.size, 1, 'document keydown listener attached while homepage is live');
    assert.equal(mqListeners.size, 1, 'matchMedia listener attached while homepage is live');
    assert.ok(winListeners.has('mw-player-opened'));

    // Opening player removes #study-home from DOM and fires mw-player-opened
    connected = false;
    (winHandlers.get('mw-player-opened') || []).slice().forEach(fn => fn());
    assert.equal(docListeners.size, 0, 'document keydown listener detached after player opens');
    assert.equal(mqListeners.size, 0, 'matchMedia listener detached after player opens');
    assert.equal(winListeners.size, 0, 'all window listeners detached after player opens');
});

test('player-pane observes #notation direct children only (no subtree) and cleans up observers on re-enhance', () => {
    assert.match(playerPaneSource, /new MutationObserver\(enhance\)\.observe\(notation,\s*\{\s*childList:\s*true\s*\}\)/);
    assert.match(playerPaneSource, /function disposePane\(\)/);
    assert.match(playerPaneSource, /obs\.disconnect\(\)/);
});

test('index.php disables PostHog session recording and surveys while preserving autocapture and piece_loaded capture', () => {
    const indexPhp = fs.readFileSync(path.join(__dirname, '../index.php'), 'utf8');
    assert.match(indexPhp, /posthog\.init\([\s\S]*?disable_session_recording:\s*true/);
    assert.match(indexPhp, /posthog\.init\([\s\S]*?disable_surveys:\s*true/);
    assert.doesNotMatch(indexPhp, /autocapture:\s*false/);
    assert.match(extrasSource, /window\.posthog\.capture\('piece_loaded'/);
});
