const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const jumps = require('../js/part-jumps.js');

const root = path.join(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8');

function makeNode(tag = 'div') {
    const classes = new Set();
    const listeners = new Map();
    const attrs = new Map();
    const node = {
        tagName: tag.toUpperCase(),
        id: '',
        type: '',
        className: '',
        textContent: '',
        hidden: false,
        dataset: {},
        children: [],
        focused: false,
        classList: {
            add: (...names) => names.forEach(n => classes.add(n)),
            remove: (...names) => names.forEach(n => classes.delete(n)),
            toggle: (name, force) => {
                if (force === undefined) classes.has(name) ? classes.delete(name) : classes.add(name);
                else if (force) classes.add(name);
                else classes.delete(name);
            },
            contains: name => classes.has(name)
        },
        setAttribute(k, v) { attrs.set(k, String(v)); },
        getAttribute(k) { return attrs.get(k) ?? null; },
        removeAttribute(k) { attrs.delete(k); },
        addEventListener(type, fn) {
            if (!listeners.has(type)) listeners.set(type, []);
            listeners.get(type).push(fn);
        },
        click(event = { detail: 1 }) {
            for (const fn of listeners.get('click') || []) fn(event);
        },
        appendChild(child) {
            if (child.isFragment) {
                this.children.push(...child.children);
                child.children = [];
            } else {
                this.children.push(child);
            }
            return child;
        },
        replaceChildren(...items) {
            this.children = [];
            for (const item of items) this.appendChild(item);
        },
        focus() { this.focused = true; }
    };
    return node;
}

function createSidebarHarness() {
    const extrasSrc = read('stripped-synpdf-extras.js');
    const sidebarStart = extrasSrc.indexOf('(function initMovementsSidebar()');
    const sidebarEnd = extrasSrc.indexOf('})();', sidebarStart) + 5;
    assert(sidebarStart > 0 && sidebarEnd > sidebarStart, 'initMovementsSidebar IIFE must exist');

    const synpdfSrc = read('stripped-synpdf.js');
    const seekStart = synpdfSrc.indexOf('function seekToMovementMix$$module$synpdf(');
    const seekEnd = synpdfSrc.indexOf('function getRecentMeasureClickMediaTime$$module$synpdf()', seekStart);
    assert(seekStart > 0 && seekEnd > seekStart, 'seekToMovementMix$$module$synpdf must exist');

    const section = makeNode('nav'); section.id = 'movements-section'; section.hidden = true;
    const list = makeNode('ul'); list.id = 'movements-list';
    const scroller = makeNode('div'); scroller.id = 'notation-scroll';
    const docListeners = new Map();
    const seeks = [];
    const cuedSeeks = [];
    const time2xCalls = [];
    let playerState = 1;

    const metrics = [1000, {
        cxs: [{ cs: [100, 140], xs: { x1: 0, x2: 1200 } }],
        bxs: [Array.from({ length: 13 }, (_, i) => i * 100)]
    }];
    const timeline = Array.from({ length: 17 }, (_, mix) => ({ t: mix * 5, mix }));

    const context = vm.createContext({
        SynpdfPartJumps: jumps,
        MW: { player: { metricArrId: 100, pieceData: null } },
        deMetriek$$module$synpdf: metrics,
        deTijden$$module$synpdf: timeline,
        demix$$module$synpdf: 0,
        offset$$module$synpdf: 2,
        TOFF$$module$synpdf: 0.01,
        yubchk$$module$synpdf: true,
        currentMeasureIndex: 0,
        currentMeasureTime: 0,
        elmed$$module$synpdf: {
            getPlayerState: () => playerState,
            seekTo: t => cuedSeeks.push(t)
        },
        msc_wz$$module$synpdf: {
            time2x: t => time2xCalls.push(t)
        },
        previewClickedMeasure: () => {},
        playPause2$$module$synpdf: (play, time) => seeks.push({ play, time }),
        document: {
            getElementById: id => ({ 'movements-section': section, 'movements-list': list, 'notation-scroll': scroller })[id] || null,
            createElement: tag => makeNode(tag),
            createDocumentFragment: () => ({ isFragment: true, children: [], appendChild(c) { this.children.push(c); } }),
            addEventListener(type, fn) {
                if (!docListeners.has(type)) docListeners.set(type, []);
                docListeners.get(type).push(fn);
            },
            dispatchEvent(ev) {
                for (const fn of docListeners.get(ev.type) || []) fn(ev);
            }
        }
    });
    context.window = context;
    vm.runInContext(synpdfSrc.slice(seekStart, seekEnd), context);
    vm.runInContext(extrasSrc.slice(sidebarStart, sidebarEnd), context);

    return {
        c: context,
        section,
        list,
        scroller,
        seeks,
        cuedSeeks,
        time2xCalls,
        setPlayerState: s => { playerState = s; },
        buttons: () => list.children.map(li => li.children[0])
    };
}

test('index.php, preview-editor.php, and CSS wire the Movements heading for desktop/tablet only', () => {
    const html = read('index.php');
    assert.match(html, /<nav id="movements-section"[^>]*hidden>/);
    assert.match(html, /<h3 id="movements-heading">Movements<\/h3>/);
    assert.match(html, /<ul id="movements-list"/);
    assert.match(read('preview-editor.php'), /require __DIR__ \. '\/index\.php';/);
    const css = read('assets/css/stripped-synpdf-styles.css');
    assert.match(css, /body:not\(\.recording-loaded\)[\s\S]*#movements-section/);
    assert.match(css, /@media screen and \(max-width: 767px\), screen and \(max-height: 500px\) and \(orientation: landscape\)[\s\S]*#movements-section\s*\{[\s\S]*display:\s*none\s*!important/);
    assert.match(css, /\.movement-link\.is-active\s*\{[\s\S]*background:\s*var\(--home-teal-soft[\s\S]*border-color:\s*var\(--home-strong-line[\s\S]*color:\s*var\(--home-teal/);
    const homeCss = read('assets/css/homepage.css');
    assert.match(homeCss, /body\.recording-loaded sidecontentbar\s*\{[\s\S]*overflow:\s*hidden;/);
    assert.match(homeCss, /body\.recording-loaded #movements-list\s*\{[\s\S]*overflow-y:\s*auto;/);
});

test('Movements sidebar stays hidden without named movements and renders creation order with accurate seeking', () => {
    const h = createSidebarHarness();
    // Initially no movement marks -> hidden
    h.c.refreshMovementsSidebar();
    assert.equal(h.section.hidden, true);
    assert.equal(h.buttons().length, 0);

    // Unnamed movement marks -> still hidden
    jumps.setMovement(h.c.deMetriek$$module$synpdf, 0, '');
    jumps.setMovement(h.c.deMetriek$$module$synpdf, 8, '');
    h.c.refreshMovementsSidebar();
    assert.equal(h.section.hidden, true);

    // Named out-of-order movements (m.8 created before m.4, plus repeat jump shifting m.8 -> mix 12)
    jumps.removeMovement(h.c.deMetriek$$module$synpdf, 8);
    jumps.setMovement(h.c.deMetriek$$module$synpdf, 0, 'I. Allegro');
    jumps.setMovement(h.c.deMetriek$$module$synpdf, 8, 'II. Andante');
    jumps.setMovement(h.c.deMetriek$$module$synpdf, 4, 'III. Scherzo');
    jumps.save(h.c.deMetriek$$module$synpdf, [{ jmp: 7, dst: 4 }]); // m.8 -> mix 12, m.4 -> mix 4
    h.c.document.dispatchEvent({ type: 'synpdf:movements-changed' });

    assert.equal(h.section.hidden, false);
    const btns = h.buttons();
    assert.deepEqual(btns.map(b => b.textContent), ['I. Allegro', 'II. Andante', 'III. Scherzo']);
    assert.deepEqual(btns.map(b => Number(b.dataset.movementMix)), [0, 12, 4]);

    // Clicking "II. Andante" seeks to mix 12 (t=60, + offset 2 + TOFF 0.01 = 62.01) and focuses notation-scroll
    btns[1].click({ detail: 1 });
    assert.deepEqual(h.seeks, [{ play: false, time: 62.01 }]);
    assert.equal(h.scroller.focused, true);

    // Clicking "III. Scherzo" while YouTube is cued (state 5) seeks and calls time2x directly
    h.setPlayerState(5);
    btns[2].click({ detail: 0 });
    assert.deepEqual(h.cuedSeeks, [22.01]);
    assert.deepEqual(h.time2xCalls, [20.01]);
});

test('Movements sidebar uses piece-level fallback on other parts and tracks active movement by playback mix', () => {
    const h = createSidebarHarness();
    // Current part (metricArrId=200) has no marks of its own; piece snapshot has movements from Full Score (metricArrId=100).
    h.c.MW.player.metricArrId = 200;
    h.c.MW.player.pieceData = {
        movements_metric_arr_id: 100,
        movements: [
            { name: 'I. Allegro', mix: 0 },
            { name: 'II. Andante', mix: 10 },
            { name: 'III. Scherzo', mix: 4 }
        ],
        movement_boundaries: [0, 4, 7, 10] // mix 7 is an unnamed movement boundary
    };
    h.c.refreshMovementsSidebar();
    assert.equal(h.section.hidden, false);
    const btns = h.buttons();
    assert.deepEqual(btns.map(b => b.textContent), ['I. Allegro', 'II. Andante', 'III. Scherzo']);

    // At mix 5 -> largest boundary <= 5 is 4 -> "III. Scherzo" (index 2) is active!
    h.c.updateActiveMovementSidebar(5);
    assert.deepEqual(btns.map(b => b.classList.contains('is-active')), [false, false, true]);
    assert.equal(btns[2].getAttribute('aria-current'), 'true');

    // At mix 8 -> largest boundary <= 8 is 7 (unnamed) -> none highlighted!
    h.c.updateActiveMovementSidebar(8);
    assert.deepEqual(btns.map(b => b.classList.contains('is-active')), [false, false, false]);

    // At mix 12 -> largest boundary <= 12 is 10 -> "II. Andante" (index 1) is active!
    h.c.updateActiveMovementSidebar(12);
    assert.deepEqual(btns.map(b => b.classList.contains('is-active')), [false, true, false]);

    // When editing the source part (metricArrId=100) and removing all names, stale pieceData does NOT resurrect them!
    h.c.MW.player.metricArrId = 100;
    h.c.refreshMovementsSidebar();
    assert.equal(h.section.hidden, true);
    assert.equal(h.buttons().length, 0);
});

test('Movements sidebar publishes state and notifies mobile player-pane popover on load, active change, and clear', () => {
    const h = createSidebarHarness();
    let notifications = 0;
    h.c.syncPlayerPaneMovements = () => { notifications++; };

    h.c.MW.player.metricArrId = 200;
    h.c.MW.player.pieceData = {
        movements_metric_arr_id: 100,
        movements: [
            { name: '1. Allegro', mix: 0 },
            { name: '2. Adagio', mix: 8 }
        ],
        movement_boundaries: [0, 8]
    };
    h.c.refreshMovementsSidebar();
    assert.ok(notifications >= 1);
    assert.deepEqual(JSON.parse(JSON.stringify(h.c.getMovementsSidebarState())), {
        links: [
            { name: '1. Allegro', mix: 0 },
            { name: '2. Adagio', mix: 8 }
        ],
        boundaries: [0, 8],
        activeBoundary: 0
    });

    const prevCount = notifications;
    h.c.updateActiveMovementSidebar(10);
    assert.equal(notifications, prevCount + 1);
    assert.equal(h.c.getMovementsSidebarState().activeBoundary, 8);

    h.c.MW.player.metricArrId = 100;
    h.c.refreshMovementsSidebar();
    assert.deepEqual(JSON.parse(JSON.stringify(h.c.getMovementsSidebarState())), {
        links: [],
        boundaries: [],
        activeBoundary: null
    });

    const paneCss = read('assets/css/player-pane.css');
    assert.match(paneCss, /#notation #control-buttons-row #player-pane-movements\s*\{/);
    assert.match(paneCss, /#player-pane-movements-list\s*\{[\s\S]*overflow-y:\s*auto;/);
    assert.match(paneCss, /background:\s*linear-gradient\(180deg,\s*#f7d155 0%,\s*#f4c63a 100%\)/);
    assert.match(paneCss, /#mobile-header-burger\s*\{[\s\S]*background:\s*transparent;\s*border:\s*0;/);

    const indexPhp = read('index.php');
    assert.match(indexPhp, /assets\/css\/homepage\.css\?v=27/);
    assert.match(indexPhp, /assets\/css\/player-pane\.css\?v=5/);
    assert.match(indexPhp, /stripped-synpdf-extras\.js\?v=305/);
    assert.match(indexPhp, /js\/player-pane\.js\?v=5/);
    assert.match(read('preview-editor.php'), /require __DIR__ \. '\/index\.php';/);

    const homeCss = read('assets/css/homepage.css');
    assert.match(homeCss, /@media \(max-width: 767px\)[\s\S]*body #header\s*\{\s*background:\s*linear-gradient\(180deg,\s*#f7d155 0%,\s*#f4c63a 100%\)/);
    assert.match(homeCss, /body #mobile-header-burger\s*\{[\s\S]*background:\s*transparent;\s*border:\s*0;/);

    const requestsCss = read('assets/css/requests.css');
    assert.match(requestsCss, /@media\(max-width:767px\)[\s\S]*\.request-header\{[^}]*background:linear-gradient\(180deg,#f7d155 0%,#f4c63a 100%\)/);
    assert.match(requestsCss, /@media\(max-width:767px\)[\s\S]*#mobile-header-burger\{[^}]*background:transparent;border:0;/);
    assert.match(read('requests.php'), /assets\/css\/requests\.css\?v=8/);
});
