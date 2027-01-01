const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../stripped-synpdf.js'), 'utf8');
const alignmentSource = fs.readFileSync(path.join(__dirname, '../js/system-alignment.js'), 'utf8');
const section = (start, end) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));

function setup({ twoUp = false, paused = false, measures, storage = new Map() } = {}) {
    measures ??= [
        { x: 100, y: 500, w: 300, h: 100, page: 1 },
        { x: 800, y: 500, w: 300, h: 100, page: 1 },
        { x: 100, y: 800, w: 300, h: 100, page: 1 },
        { x: 800, y: 800, w: 300, h: 100, page: 1 },
        { x: 100, y: 1100, w: 300, h: 100, page: 1 }
    ];
    let top = 750, left = 100, pending;
    const calls = [];
    const classes = new Set(twoUp ? ['two-up'] : []);
    const timers = new Set();
    const scroller = {
        style: {}, clientWidth: 1000, clientHeight: 500, clientTop: 0,
        getBoundingClientRect: () => ({ top: 0 }),
        classList: {
            contains: value => classes.has(value),
            add: value => classes.add(value),
            remove: value => classes.delete(value),
            toggle: (value, enabled) => enabled ? classes.add(value) : classes.delete(value)
        },
        get scrollTop() { return top; },
        set scrollTop(value) { this.scrollTo({ top: value, left }); },
        get scrollLeft() { return left; },
        set scrollLeft(value) { this.scrollTo({ top, left: value }); },
        scrollTo(options) {
            const target = { top: Math.max(0, options.top), left: Math.max(0, options.left) };
            const behavior = options.behavior ?? this.style['scroll-behavior'];
            calls.push({ ...target, behavior });
            // A new native smooth scroll replaces the previous animation, including its other axis.
            pending = undefined;
            if (behavior === 'smooth') pending = target;
            else { top = target.top; left = target.left; }
        }
    };
    const highlight = { style: {} };
    const guide = { style: {}, getBoundingClientRect: () => ({ top: parseFloat(guide.style.top) || 0 }) };
    const alignment = {
        elements: ['top', 'middle', 'bottom'].map(value => ({ value })),
        get selected() { return this.elements.find(option => option.checked)?.value; },
        choose(value) { this.change({ target: { value } }); },
        addEventListener(event, handler) { this[event] = handler; }
    };
    const shaderCheckbox = { checked: false, addEventListener: alignment.addEventListener };
    const jquery = {
        remove() {}, hide() {}, show() {}, val() {}, css() {}, prop() { return false; },
        offset: () => ({ top: 0 }), height: () => scroller.clientHeight
    };
    const context = vm.createContext({
        console, window: { innerHeight: 900, addEventListener: alignment.addEventListener },
        setTimeout(fn) { timers.add(fn); return fn; },
        clearTimeout(fn) { timers.delete(fn); },
        localStorage: { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) },
        document: {
            body: { classList: { contains: () => true } }, activeElement: null,
            getElementById(id) {
                if (id === 'notation-scroll') return scroller;
                if (id === 'rollijn') return guide;
                if (id === 'system-alignment') return alignment;
                if (id === 'hide-shader-playing') return shaderCheckbox;
                return { offsetTop: 0 };
            }
        },
        $: () => jquery,
        Wijzer$$module$synpdf: function () {},
        msc_wz$$module$synpdf: null,
        deMaten$$module$synpdf: measures,
        deTijden$$module$synpdf: measures.map((_, mix) => ({ mix, t: mix * 2 })),
        demix$$module$synpdf: 3, detix$$module$synpdf: 3,
        xcurprev$$module$synpdf: measures[3]?.x ?? -1,
        ycurprev$$module$synpdf: measures[3]?.y ?? -1,
        scrollYCurPrev$$module$synpdf: measures[3]?.scrollY ?? measures[3]?.y ?? -1,
        deNot$$module$synpdf: scroller,
        opt$$module$synpdf: { synbox: false }, m1_timer$$module$synpdf: 0,
        canShowDemaat: true, twoUpInitialScrollPending: false,
        scrollFlag: paused ? 1 : 0,
        offset$$module$synpdf: 0, TOFF$$module$synpdf: 0.01,
        yubchk$$module$synpdf: false,
        elmed$$module$synpdf: { paused, currentTime: 6, getPlayerState: () => paused ? 2 : 1 },
        pdfDoc$$module$synpdf: { numPages: 2 },
        pageLeftInNotation: page => twoUp && page % 2 === 0 ? 1200 : 0,
        pauseer$$module$synpdf() {},
        isSwitchingRecording: false, blockTime2x: false
    });
    vm.runInContext(section('Wijzer$$module$synpdf.prototype.time2x =', 'Wijzer$$module$synpdf.prototype.changeTimesKeyb ='), context);
    vm.runInContext(section('Wijzer$$module$synpdf.prototype.setTmargin =', 'Wijzer$$module$synpdf.prototype.compCountIn ='), context);
    vm.runInContext(section('function doeRol$$module$synpdf(', 'function knip$$module$synpdf('), context);
    vm.runInContext(alignmentSource, context);
    context.initScoreSettings();
    vm.runInContext(section('function playPause$$module$synpdf(', 'function pauseer$$module$synpdf('), context);
    vm.runInContext(section('function keyDown$$module$synpdf(', 'function msc_check_preload$$module$synpdf('), context);
    vm.runInContext(section('function tick$$module$synpdf(', '//Long-click/touch handling'), context);
    const cursor = context.msc_wz$$module$synpdf = new context.Wijzer$$module$synpdf();
    Object.assign(cursor, { maatloper: [highlight], tmargin: 50, paused });
    const key = (key, modifiers) => {
        let prevented = false;
        context.keyDown$$module$synpdf({ key, ...modifiers, preventDefault() { prevented = true; } });
        return prevented;
    };
    const finish = () => {
        if (pending) { top = pending.top; left = pending.left; pending = undefined; }
    };
    const visible = () => {
        const measure = measures[context.demix$$module$synpdf];
        const x = context.pageLeftInNotation(measure.page) + measure.x;
        assert.ok(measure.y >= top, `measure top ${measure.y} above viewport ${top}`);
        assert.ok(measure.y + measure.h <= top + scroller.clientHeight, 'measure below viewport');
        assert.ok(x >= left && x + measure.w <= left + scroller.clientWidth, 'measure outside horizontal viewport');
    };
    return { context, cursor, scroller, highlight, calls, key, finish, visible, alignment, guide, shaderCheckbox, timers };
}

test('shader preference applies immediately, persists and keeps the cursor following playback', () => {
    const storage = new Map();
    const h = setup({ storage });
    const classes = h.scroller.classList;
    h.cursor.time2x(0);
    h.context.setPauseState$$module$synpdf(false);
    assert.equal(classes.contains('score-playing'), true);
    assert.equal(classes.contains('hide-playback-shader'), false);
    h.shaderCheckbox.checked = true;
    h.shaderCheckbox.change();
    assert.equal(classes.contains('hide-playback-shader'), true);
    assert.equal(setup({ storage }).shaderCheckbox.checked, true);
    h.cursor.time2x(4, true);
    h.finish();
    h.visible();
    assert.equal(h.highlight.style.top, '800px');
    h.context.setPauseState$$module$synpdf(true);
    assert.equal(classes.contains('score-playing'), false);
    h.cursor.x2time(150, 520, false, false);
    assert.equal(h.highlight.style.top, '500px');
    assert.equal(h.timers.size, 0, 'paused clicks stay visible until play');
    h.context.setPauseState$$module$synpdf(false);
    assert.equal(classes.contains('score-playing'), true);
    assert.equal(classes.contains('show-clicked-measure'), false);
    h.shaderCheckbox.checked = false;
    h.shaderCheckbox.change();
    assert.equal(classes.contains('hide-playback-shader'), false);
    assert.equal(setup({ storage }).shaderCheckbox.checked, false);
});

test('clicks while playing briefly reveal the shader even when playback never pauses', () => {
    const h = setup();
    const classes = h.scroller.classList;
    h.shaderCheckbox.checked = true;
    h.shaderCheckbox.change();
    h.context.setPauseState$$module$synpdf(false);
    h.cursor.x2time(150, 520, false, false);
    h.cursor.x2time(150, 520, false, false);
    assert.equal(classes.contains('show-clicked-measure'), true);
    assert.equal(h.timers.size, 1);
    for (const callback of h.timers) callback();
    h.timers.clear();
    assert.equal(classes.contains('show-clicked-measure'), false);
    h.cursor.x2time(850, 520, false, false);
    h.context.setPauseState$$module$synpdf(true);
    assert.equal(h.timers.size, 0);
    assert.equal(classes.contains('show-clicked-measure'), false);
    assert.equal(classes.contains('score-playing'), false);
});

test('YouTube buffering during a seek preserves the original 500ms preview', async () => {
    const h = setup();
    const c = h.context;
    const states = { PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 };
    Object.assign(c, {
        YT: { PlayerState: states }, bypassTickFlag: 0,
        dummyPlayer$$module$synpdf: { setKlok() {}, clearKlok() {} },
        updatePlayPauseButton() {}
    });
    vm.runInContext(section('async function onPlayerStateChange(event)', '// Global variable to track the latest seek request'), c);
    h.shaderCheckbox.checked = true;
    h.shaderCheckbox.change();
    await c.onPlayerStateChange({ data: states.PLAYING });
    h.cursor.x2time(150, 520, false, false);
    const [preview] = [...h.timers].filter(fn => fn !== c.updatePlayPauseButton);
    for (const data of [states.BUFFERING, states.PLAYING]) {
        await c.onPlayerStateChange({ data });
        assert.ok(h.timers.has(preview));
        assert.ok(h.scroller.classList.contains('show-clicked-measure'));
    }
    preview();
    assert.equal(h.scroller.classList.contains('show-clicked-measure'), false);
    assert.ok(h.scroller.classList.contains('score-playing'));
    await c.onPlayerStateChange({ data: states.PAUSED });
    assert.equal(h.scroller.classList.contains('score-playing'), false);
});

test('a first system above the guide stops at zero without recursively adjusting the margin', () => {
    const h = setup();
    h.context.demix$$module$synpdf = 0;
    h.context.deMaten$$module$synpdf[0].y = 28.84;
    h.scroller.getBoundingClientRect = () => ({ top: 347 });
    h.guide.style.top = '260px';
    h.cursor.setTmargin();
    h.cursor.setTmargin();
    assert.equal(h.guide.style.top, '347px');
    assert.equal(h.scroller.scrollTop, 0);
    assert.equal(h.calls.length, 1);
    assert.equal(h.cursor.tmargin, 30);
});

test('a scrolled window keeps a fractional first system aligned in viewport coordinates', () => {
    const h = setup();
    h.context.demix$$module$synpdf = 0;
    h.context.deMaten$$module$synpdf[0].y = 44.24;
    h.scroller.getBoundingClientRect = () => ({ top: 347 });
    h.context.window.scrollY = 8;
    h.guide.style.top = '368px';
    h.cursor.setTmargin();
    assert.equal(h.guide.style.top, '361.24px');
    assert.equal(h.scroller.scrollTop, 0);
    h.context.demix$$module$synpdf = 2;
    h.cursor.setTmargin();
    assert.equal(h.scroller.scrollTop, 756);
});

function bottomGap({ scroller, context }) {
    const measure = context.deMaten$$module$synpdf[context.demix$$module$synpdf];
    return scroller.scrollTop + scroller.clientHeight - (measure.y + measure.h);
}

for (const twoUp of [false, true]) {
    test(`tall systems switch alignment immediately and retain padding on resize in ${twoUp ? 'two-up' : 'one-up'}`, () => {
        const storage = new Map();
        const h = setup({ twoUp, paused: true, storage });
        const measures = h.context.deMaten$$module$synpdf;
        measures[0].h = 700;
        h.cursor.time2x(0);
        assert.equal(h.alignment.selected, 'top');
        assert.equal(h.scroller.scrollTop, 500);
        const left = h.scroller.scrollLeft;
        h.alignment.choose('middle');
        assert.equal(h.scroller.scrollTop, 600);
        assert.equal(h.guide.style.visibility, 'hidden');
        assert.equal(setup({ storage }).alignment.selected, 'middle');
        h.scroller.clientHeight = 400;
        h.cursor.setTmargin();
        assert.equal(h.scroller.scrollTop, 650);
        h.alignment.choose('bottom');
        assert.equal(bottomGap(h), 100);
        assert.equal(h.scroller.scrollLeft, left);
        assert.equal(h.guide.style.visibility, 'hidden');
        assert.equal(setup({ storage }).alignment.selected, 'bottom');
        h.scroller.clientHeight = 450;
        h.cursor.setTmargin();
        assert.equal(bottomGap(h), 100);
        h.alignment.choose('top');
        assert.equal(h.scroller.scrollTop, 500);
        assert.equal(h.guide.style.visibility, twoUp ? 'hidden' : 'visible');
        assert.equal(setup({ storage }).alignment.selected, 'top');
    });
}

test('legacy bottom preference is honored until a new alignment is chosen', () => {
    const storage = new Map([['alignTallSystemsBottom', '1']]);
    const h = setup({ storage });
    assert.equal(h.alignment.selected, 'bottom');
    storage.set('systemAlignment', 'middle');
    h.context.window.storage({ key: 'systemAlignment' });
    assert.equal(h.alignment.selected, 'middle');
    h.alignment.choose('top');
    assert.equal(setup({ storage }).alignment.selected, 'top');
});

test('bottom alignment follows new systems, preserves manual scrolling and leaves fitting rows alone', () => {
    const h = setup({ measures: [
        { x: 100, y: 500, w: 300, h: 700 },
        { x: 400, y: 500, w: 300, h: 700 },
        { x: 100, y: 1300, w: 300, h: 600 },
        { x: 100, y: 2000, w: 300, h: 500 },
        { x: 100, y: 2600, w: 300, h: 100 },
        { x: 100, y: 2800, w: 300, h: 100 }
    ] });
    h.alignment.choose('bottom');
    assert.equal(h.calls.length, 0, 'changing the setting on a fitting row keeps its position');
    h.cursor.time2x(0);
    h.finish();
    assert.equal(bottomGap(h), 100);
    h.scroller.scrollTop = 610;
    h.finish();
    h.cursor.time2x(2, true);
    h.finish();
    assert.equal(h.scroller.scrollTop, 610);
    h.cursor.time2x(4, true);
    h.finish();
    assert.equal(bottomGap(h), 100);
    h.cursor.time2x(6, true);
    h.finish();
    assert.equal(h.scroller.scrollTop, 2000, 'an exact fit has no padding');
    assert.equal(h.guide.style.visibility, 'visible');
    h.cursor.time2x(8, true);
    h.finish();
    assert.equal(h.scroller.scrollTop, 2550, 'shorter systems follow the guide');
});

test('horizontal arrows are consumed during loading and navigate the current PDF once ready', () => {
    const h = setup();
    h.context.msc_wz$$module$synpdf = null;
    assert.equal(h.key('ArrowLeft'), true);
    assert.equal(h.key('ArrowRight'), true);
    assert.equal(h.context.demix$$module$synpdf, 3);
    h.context.msc_wz$$module$synpdf = h.cursor;
    assert.equal(h.key('ArrowLeft'), true);
    assert.equal(h.context.demix$$module$synpdf, 2);
    assert.equal(h.key('ArrowRight'), true);
    assert.equal(h.context.demix$$module$synpdf, 3);
    assert.equal(h.key('ArrowLeft', { ctrlKey: true }), false);
    assert.equal(h.context.demix$$module$synpdf, 3);
});

test('horizontal arrows respect explicit media focus', () => {
    const h = setup();
    h.context.document.activeElement = { closest: selector => selector.split(', ').includes('video') };
    assert.equal(h.key('ArrowLeft'), false);
    assert.equal(h.context.demix$$module$synpdf, 3);
});

for (const paused of [false, true]) {
    test(`Up from the rightmost measure keeps both axes in view while ${paused ? 'paused' : 'playing'}`, () => {
        const h = setup({ paused });
        h.key('ArrowUp');
        assert.equal(h.context.demix$$module$synpdf, 1);
        h.finish();
        h.visible();
    });

    test(`Left across a system boundary keeps the previous row in view while ${paused ? 'paused' : 'playing'}`, () => {
        const h = setup({ paused });
        h.context.demix$$module$synpdf = h.context.detix$$module$synpdf = 2;
        h.context.xcurprev$$module$synpdf = 100;
        h.key('ArrowLeft');
        assert.equal(h.context.demix$$module$synpdf, 1);
        h.finish();
        h.visible();
    });
}

test('playback updates do not undo or restart the keyboard scroll', () => {
    const h = setup();
    h.key('ArrowUp');
    for (let i = 0; i < 5; i++) h.context.tick$$module$synpdf();
    assert.equal(h.calls.length, 1);
    h.finish();
    h.visible();
});

test('Left again before a smooth scroll finishes preserves the destination row', () => {
    const h = setup();
    h.key('ArrowUp');
    h.key('ArrowLeft');
    assert.equal(h.context.demix$$module$synpdf, 0);
    h.finish();
    h.visible();
});

test('a same-row move recovers when the highlight is above the viewport', () => {
    const h = setup();
    h.context.demix$$module$synpdf = h.context.detix$$module$synpdf = 1;
    h.context.ycurprev$$module$synpdf = h.context.scrollYCurPrev$$module$synpdf = 500;
    h.key('ArrowLeft');
    h.finish();
    h.visible();
});

test('two-up keeps a lower system visible when the page is taller than the viewport', () => {
    const h = setup({ twoUp: true });
    h.key('ArrowUp');
    h.finish();
    h.visible();
});

test('two-up redraws the highlight on the other page even at identical local coordinates', () => {
    const measures = [
        { x: 100, y: 100, w: 300, h: 100, page: 1 },
        { x: 100, y: 100, w: 300, h: 100, page: 2 },
        { x: 100, y: 500, w: 300, h: 100, page: 2 }
    ];
    const h = setup({ twoUp: true, measures });
    h.cursor.time2x(0);
    h.cursor.time2x(2);
    assert.equal(h.highlight.style.left, '1300px');
    h.finish();
    h.visible();
});

for (const twoUp of [false, true]) {
    for (const manualTop of [250, 800]) {
        test(`playback preserves a manual vertical scroll to ${manualTop} until the next system in ${twoUp ? 'two-up' : 'one-up'}`, () => {
            const measures = [
                // Sloped, full-score systems: box tops vary within one row.
                { x: 100, y: 500, scrollY: 500, w: 200, h: 700, page: 1 },
                { x: 300, y: 505, scrollY: 500, w: 200, h: 700, page: 1 },
                { x: 500, y: 510, scrollY: 500, w: 200, h: 700, page: 1 },
                { x: 100, y: 1400, scrollY: 1400, w: 200, h: 100, page: 1 },
                { x: 300, y: 1400, scrollY: 1400, w: 200, h: 100, page: 1 }
            ];
            const h = setup({ twoUp, measures });
            h.cursor.time2x(0);
            h.finish();
            h.scroller.style['scroll-behavior'] = 'auto';
            h.scroller.scrollTop = manualTop;
            h.calls.length = 0;
            for (const time of [2, 2.5, 4, 4.5]) {
                h.context.elmed$$module$synpdf.currentTime = time;
                h.context.tick$$module$synpdf();
                h.finish();
                assert.equal(h.scroller.scrollTop, manualTop);
            }
            assert.equal(h.highlight.style.left, '500px', 'the highlight still advances');
            assert.equal(h.calls.length, 0);

            h.context.elmed$$module$synpdf.currentTime = 6;
            h.context.tick$$module$synpdf();
            h.finish();
            h.visible();
        });
    }
}

test('playback still follows horizontally across a zoomed system without resetting vertical scroll', () => {
    const h = setup();
    h.cursor.time2x(0);
    h.finish();
    h.scroller.style['scroll-behavior'] = 'auto';
    h.scroller.scrollTop = 650;
    h.context.elmed$$module$synpdf.currentTime = 2;
    h.context.tick$$module$synpdf();
    h.finish();
    assert.equal(h.scroller.scrollTop, 650);
    assert.ok(h.scroller.scrollLeft > 0, 'the next measure remains reachable horizontally');
});

test('playback follows a page change even when two-up systems have identical vertical anchors', () => {
    const measures = [
        { x: 100, y: 500, scrollY: 500, w: 300, h: 100, page: 1 },
        { x: 100, y: 500, scrollY: 500, w: 300, h: 100, page: 2 },
        { x: 100, y: 900, scrollY: 900, w: 300, h: 100, page: 2 }
    ];
    const h = setup({ twoUp: true, measures });
    h.cursor.time2x(0);
    h.finish();
    h.scroller.style['scroll-behavior'] = 'auto';
    h.scroller.scrollTop = 1000;
    h.context.elmed$$module$synpdf.currentTime = 2;
    h.context.tick$$module$synpdf();
    h.finish();
    h.visible();
});

test('Alt+H leaves PDF resolution and help alone while H still opens help', () => {
    const h = setup();
    const changes = [];
    h.context.toggleHiResPdfs = () => assert.fail('unexpected high-resolution toggle');
    h.context.$ = selector => ({ toggleClass(name) { changes.push([selector, name]); } });
    assert.equal(h.key('h', { altKey: true }), false);
    assert.deepEqual(changes, []);
    h.key('h');
    assert.deepEqual(changes, [['#help', 'showhlp'], ['#about', 'showabout']]);
});

test('playing through a mobile pinch redraws the highlight without following it until the next scroll', () => {
    const h = setup();
    const { context: c, cursor, scroller } = h;
    const extras = fs.readFileSync(path.join(__dirname, '../stripped-synpdf-extras.js'), 'utf8');
    // The PDF starts below a fixed gap which stays the same size as the canvas scales.
    const canvas = {
        style: { width: '1200px', height: '1600px' },
        getBoundingClientRect() {
            const left = -scroller.scrollLeft, top = 12 - scroller.scrollTop;
            const width = parseFloat(this.style.width), height = parseFloat(this.style.height);
            return { left, top, width, height, right: left + width, bottom: top + height };
        }
    };
    Object.assign(scroller, {
        clientLeft: 0, clientTop: 0, contains: () => true, querySelectorAll: () => [canvas],
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 1000, height: 500 })
    });
    const handlers = {};
    const byId = c.document.getElementById;
    Object.assign(c.document.body.classList, { add() {}, remove() {} });
    Object.assign(c.document, {
        getElementById: id => id === 'annotation-toolbar' ? null : id === 'notation' ? scroller : byId(id),
        getElementsByTagName: () => [canvas],
        addEventListener: (type, fn) => { handlers[type] = fn; }
    });
    c.window.MW = { player: { cssScale: 1, deMScale: 1 } };
    c.window.msc_wz$$module$synpdf = cursor;
    c.requestAnimationFrame = () => {};
    vm.runInContext(section('Wijzer$$module$synpdf.prototype.setOffsetX =', 'Wijzer$$module$synpdf.prototype.time2x ='), c);
    vm.runInContext(extras.slice(extras.indexOf('function refreshCurrentMeasureHighlightAfterResize('),
        extras.indexOf('//DEBOUNCE FOR WINDOW RESIZE')), c);
    vm.runInContext(source.slice(source.indexOf('(function initPinchZoom()')), c);

    cursor.time2x(0);
    h.finish();
    scroller.scrollTo({ left: 60, top: 380, behavior: 'instant' });
    const touches = distance => [-1, 1].map(sign => ({ clientX: 220 + sign * distance, clientY: 130 }));
    handlers.touchstart({ touches: touches(45) });
    h.calls.length = 0;
    handlers.touchmove({ touches: touches(90) });
    cursor.time2x(2, true);
    assert.equal(h.highlight.style.left, '800px');
    assert.equal(h.calls.length, 0, 'a measure change during the gesture must not pan the score');
    handlers.touchend({ type: 'touchend' });
    cursor.time2x(2.1, true);
    h.finish();
    assert.equal(h.highlight.style.left, '1600px', 'highlight scales while outside the pinch viewport');
    assert.equal(h.calls.length, 1, 'only one correction around the fingers');
    assert.equal(h.calls[0].behavior, 'instant');
    assert.equal(scroller.scrollLeft, 340);
    assert.ok(Math.abs(scroller.scrollTop - 878) < 0.01);
    cursor.time2x(4, true);
    h.finish();
    assert.equal(scroller.scrollTop, 1550, 'the next system resumes normal vertical following');
    assert.equal(scroller.scrollLeft, 0);

    handlers.touchstart({ touches: touches(50) });
    handlers.touchmove({ touches: touches(75) });
    handlers.touchcancel({ type: 'touchcancel' });
    assert.equal(scroller.style.transform, '');
    assert.equal(canvas.style.width, '2400px', 'cancel does not commit the zoom');
    cursor.time2x(6, true);
    h.finish();
    assert.ok(scroller.scrollLeft > 0, 'horizontal following resumes after cancellation');
    assert.equal(scroller.scrollTop, 1550);
});

test('the guide tracks the visible score as the desktop heading scrolls away and returns', () => {
    const h = setup({ storage: new Map([['systemAlignment', 'bottom']]) });
    const { context, cursor, scroller, guide } = h;
    let top = 180;
    scroller.getBoundingClientRect = () => ({ top });
    context.demix$$module$synpdf = 0;
    context.deMaten$$module$synpdf[0].h = 550;
    context.ResizeObserver = class {
        constructor(callback) { context.resize = callback; }
        observe(element) { assert.equal(element, scroller); }
    };
    vm.runInContext('SystemAlignment.watch(deNot$$module$synpdf, keep => msc_wz$$module$synpdf.setTmargin(null, keep))', context);
    cursor.tmargin = 0;
    cursor.setTmargin();
    assert.equal(bottomGap(h), 100);
    top -= 100;
    scroller.clientHeight += 100;
    context.window.scroll();
    assert.equal(scroller.scrollTop, 455);
    assert.equal(guide.style.top, '95px');
    assert.equal(guide.style.visibility, 'visible');
    cursor.setTmargin(320);
    assert.equal(bottomGap(h), 0, 'dragging down cannot cut off the bottom staff');
    assert.equal(guide.style.top, '100px');
    top += 100;
    scroller.clientHeight -= 100;
    context.resize();
    assert.equal(bottomGap(h), 100);
    scroller.scrollTop = 800;
    scroller.clientHeight += 100;
    context.resize();
    assert.equal(scroller.scrollTop, 800, 'manual scrolling survives a change in header height');
});

test('the initial website guide rises for a near fit, including a sloped system after scaling', () => {
    const { context, cursor, guide, scroller } = setup();
    const extras = fs.readFileSync(path.join(__dirname, '../stripped-synpdf-extras.js'), 'utf8');
    vm.runInContext(section('function knip$$module$synpdf(', 'function addDummySys$$module$synpdf('), context);
    vm.runInContext(extras.slice(extras.indexOf('function scaleNestedArray('), extras.indexOf('function scaleCanvasElements(')), context);
    context.deMaten$$module$synpdf = [];
    context.knip$$module$synpdf({}, { cxs: [{ cs: [220, 1160], csl: [200, 1140], csr: [240, 1180],
        xs: { x1: 50, x2: 950 } }], bxs: [[50, 500, 950]] }, 0, 1);
    context.deMaten$$module$synpdf = context.scaleNestedArray(context.deMaten$$module$synpdf, 50);
    context.demix$$module$synpdf = 0;
    cursor.tmargin = 0;
    cursor.setTmargin();
    assert.equal(scroller.scrollTop, 90);
    assert.equal(guide.style.height, '10px');
    scroller.clientHeight = 490;
    cursor.setTmargin();
    assert.equal(scroller.scrollTop, 100);
    scroller.clientHeight = 450;
    cursor.setTmargin();
    assert.equal(scroller.scrollTop, 100, 'top alignment stays flush after resize');
});
