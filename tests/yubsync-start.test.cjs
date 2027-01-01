const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const folder = path.join(__dirname, '../synpdf_182/editmode');
const core = fs.readFileSync(path.join(folder, 'synpdf-full-yubsync2.js'), 'utf8');
const alignmentSource = fs.readFileSync(path.join(folder, '../../js/system-alignment.js'), 'utf8');
const tools = fs.readFileSync(path.join(folder, 'yubsync-tools.js'), 'utf8');
const clone = value => JSON.parse(JSON.stringify(value));
function definition(name, source = core) {
    const start = source.indexOf('function ' + name + '(');
    assert(start >= 0, name);
    return source.slice(start, source.indexOf('\n}', start) + 2);
}
function setup({ sync = true, pending = false, confirm = true } = {}) {
    const calls = [];
    const jq = { blur() {}, css() { return this; }, attr() { return this; }, html() { return this; }, toggle() { return this; }, prop(key, value) { calls.push([key, value]); return this; } };
    const c = vm.createContext({
        window: { innerHeight: 900, confirm(message) { calls.push(['confirm', message]); return confirm; } }, $: selector => Object.assign(Object.create(jq), {
            toggle(value) { calls.push(['toggle', selector, value]); return this; },
            hide() { calls.push(['hide', selector]); return this; },
            val(value) { calls.push(['value', selector, value]); return this; }
        }),
        Wijzer$$module$synpdf: function () {},
        document: { getElementById() { return null; } }, localStorage: { getItem() { return null; } },
        deNot$$module$synpdf: { clientHeight: 500, clientTop: 0, querySelector: () => null, getBoundingClientRect: () => ({ top: 0 }) },
        opt$$module$synpdf: { synbox: +sync, lastSynced: -1 },
        startSyncOnLoad$$module$synpdf: pending, rendering$$module$synpdf: 0,
        deTijden$$module$synpdf: [], deMaten$$module$synpdf: [], Cs$$module$synpdf: [],
        repMaten$$module$synpdf: [], lastSynced$$module$synpdf: -1,
        detix$$module$synpdf: 0, demix$$module$synpdf: 0, offset$$module$synpdf: 0,
        xcurprev$$module$synpdf: -1, ycurprev$$module$synpdf: -1, m1_timer$$module$synpdf: null,
        yubchk$$module$synpdf: false, elmed$$module$synpdf: { currentTime: 0 }, TOFF$$module$synpdf: .01,
        opt_url$$module$synpdf: {}, ybplayer$$module$synpdf: null,
        dummyPlayer$$module$synpdf: { currentTime: 0, pause() {} },
        pauseer$$module$synpdf() { calls.push(['pause']); },
        setPauseState$$module$synpdf(paused) { c.msc_wz$$module$synpdf.paused = paused; },
        doeRol$$module$synpdf(top, immediate) { calls.push(['scroll', top, immediate]); },
        playPause2$$module$synpdf(play, time) {
            calls.push(['seek', play, time]);
            c.elmed$$module$synpdf.currentTime = time;
            c.msc_wz$$module$synpdf.time2x(time - c.offset$$module$synpdf);
        },
        alert(message) { throw new Error(message); }
    });
    vm.runInContext(alignmentSource, c);
    for (const name of ['knip', 'addDummySys', 'syncChk', 'initGlobals', 'resetSyncVideo', 'getPdfViewScale', 'systemScrollTarget']) {
        vm.runInContext(definition(name + '$$module$synpdf'), c);
    }
    for (const name of ['startSync', 'keySync', 'time2x', 'endSyncHere', 'changeOffset', 'changeTimesKeyb', 'setTmargin']) {
        const start = core.indexOf('Wijzer$$module$synpdf.prototype.' + name + ' =');
        vm.runInContext(core.slice(start, core.indexOf('\n};', start) + 3), c);
    }
    c.msc_wz$$module$synpdf = new c.Wijzer$$module$synpdf();
    Object.assign(c.msc_wz$$module$synpdf, {
        tmargin: 30, cursorTime: 0, paused: false, maatloper: [{ style: {} }],
        setTmargin() {}, showSyncInfo() { calls.push(['info']); }
    });
    return { c, calls };
}
function renderPage(c, top = 100) {
    const system = { cs: [top, top + 120], xs: { x1: 50, x2: 950 } };
    c.knip$$module$synpdf({}, { cxs: [system], bxs: [[50, 500, 950]] }, 0);
    c.Cs$$module$synpdf.push(system);
}

test('database Load discards previous session options and arms sync only after rendering', async () => {
    const { c, calls } = setup();
    c.window = c;
    c.opt$$module$synpdf = { synbox: 0, lastSynced: 88, btime: 120 };
    c.fetch = async () => ({ ok: true, json: async () => ({ metric_arr_id: 819, pdf_file: '108-1.pdf', metric_arr: [] }) });
    c.msc_check_preload$$module$synpdf = () => c.initGlobals$$module$synpdf();
    const start = tools.indexOf('async function bootFromDB(');
    vm.runInContext(tools.slice(start, tools.indexOf('// Re-added function', start)), c);
    await c.bootFromDB('108', '1');
    assert.equal(c.startSyncOnLoad$$module$synpdf, true);
    assert.equal(c.opt$$module$synpdf.synbox, 1);
    assert.equal(c.opt$$module$synpdf.btime, 0);
    assert.equal(c.lastSynced$$module$synpdf, -1);
    c.syncChk$$module$synpdf();
    assert(!calls.some(call => ['seek', 'info'].includes(call[0])), 'an old score/player must not be restarted during the fetch');
    renderPage(c); renderPage(c, 1400);
    assert.equal(c.deTijden$$module$synpdf.length, 0);
    c.addDummySys$$module$synpdf();
    assert.equal(c.startSyncOnLoad$$module$synpdf, false);
    assert.equal(c.msc_wz$$module$synpdf.paused, true);
    assert.equal(c.detix$$module$synpdf, -1);
    assert.equal(c.demix$$module$synpdf, -1);
    assert.deepEqual(clone(c.deTijden$$module$synpdf), []);
    assert(calls.some(call => call[0] === 'seek' && call[2] === 0));
    assert(calls.some(call => call[0] === 'checked' && call[1] === true));
});

function bindDatabaseLoad(c) {
    c.window = c;
    c.msc_check_preload$$module$synpdf = () => {
        c.initGlobals$$module$synpdf();
        assert.equal(c.opt$$module$synpdf.yubvid, '', 'preload cannot reuse the previous video');
    };
    const start = tools.indexOf('async function bootFromDB(');
    vm.runInContext(tools.slice(start, tools.indexOf('// Re-added function', start)), c);
}

test('loading another part clears the video and its input after preserving the previous progress', async () => {
    const { c, calls } = setup();
    bindDatabaseLoad(c);
    c.opt$$module$synpdf.yubvid = c.opt_url$$module$synpdf.yubvid = c.yubsyncLoadedVideoId = 'abcdefghijk';
    c.yubchk$$module$synpdf = true;
    c.elmed$$module$synpdf = c.ybplayer$$module$synpdf = {
        stopVideo() { calls.push(['stop-video']); }, clearVideo() { calls.push(['clear-video']); }
    };
    c.CustomEvent = class { constructor(type) { this.type = type; } };
    c.dispatchEvent = event => { calls.push([event.type, c.yubsyncLoadedVideoId]); };
    c.fetch = async () => ({ ok: true, json: async () => ({ metric_arr_id: 820, pdf_file: '108-2.pdf', metric_arr: [] }) });
    await c.bootFromDB('108', '2');
    assert.deepEqual(calls[0], ['yubsync:before-score-load', 'abcdefghijk']);
    assert.equal(c.yubsyncLoadedVideoId, null);
    assert.equal(c.yubchk$$module$synpdf, 0);
    assert.equal(c.opt_url$$module$synpdf.yubvid, undefined);
    assert.equal(c.elmed$$module$synpdf, c.dummyPlayer$$module$synpdf);
    assert.equal(c.msc_wz$$module$synpdf.paused, true);
    assert(calls.some(call => call[0] === 'stop-video'));
    assert(calls.some(call => call[0] === 'clear-video'));
    assert(calls.some(call => call[0] === 'hide' && call[1].includes('#vidyub')));
    assert(calls.some(call => call[0] === 'value' && call[1].includes('#yubid') && call[2] === ''));
    assert.equal(c.yubsyncMetricContext.partId, '2');
});

test('a failed part load retains the current recording', async () => {
    const { c, calls } = setup();
    bindDatabaseLoad(c);
    c.opt$$module$synpdf.yubvid = c.yubsyncLoadedVideoId = 'abcdefghijk';
    c.fetch = async () => ({ ok: false, status: 503, text: async () => 'Try again' });
    await assert.rejects(c.bootFromDB('108', '2'), /Try again/);
    assert.equal(c.opt$$module$synpdf.yubvid, 'abcdefghijk');
    assert.equal(c.yubsyncLoadedVideoId, 'abcdefghijk');
    assert.deepEqual(calls, []);
});

test('delayed YouTube callbacks cannot reload a recording cleared by a new part', () => {
    const { c, calls } = setup();
    const callbacks = [];
    c.window = c;
    c.opt$$module$synpdf.yubvid = 'abcdefghijk';
    c.ybplayer$$module$synpdf = { stopVideo() {}, cueVideoById() { calls.push(['cue']); } };
    c.yubload$$module$synpdf = callback => { callbacks.push(callback); c.onYouTubeAPIContinue$$module$synpdf = callback; };
    vm.runInContext(definition('setPlayer$$module$synpdf'), c);
    c.setPlayer$$module$synpdf('', '');
    c.resetSyncVideo$$module$synpdf();
    c.onYouTubeAPIContinue$$module$synpdf();
    callbacks[0]();
    assert(!calls.some(call => call[0] === 'cue'));
    assert.equal(c.yubsyncLoadedVideoId, null);

    let events;
    c.YT = { Player: function (id, options) { events = options.events; }, PlayerState: { PLAYING: 1 } };
    vm.runInContext(definition('yubApiReady$$module$synpdf'), c);
    c.yubApiReady$$module$synpdf();
    assert.doesNotThrow(() => events.onStateChange({ data: 1 }), 'old state changes cannot restart the sync clock');
});

test('a new video can be explicitly loaded after switching parts', () => {
    const { c, calls } = setup();
    c.window = c;
    c.ybplayer$$module$synpdf = {
        stopVideo() {}, clearVideo() {}, cueVideoById(options) { calls.push(['cue', clone(options)]); }
    };
    c.resetSyncVideo$$module$synpdf();
    c.setSpeed$$module$synpdf = c.setNotationHeight$$module$synpdf = () => {};
    c.CustomEvent = class { constructor(type) { this.type = type; } };
    c.dispatchEvent = event => { calls.push([event.type]); };
    c.yubload$$module$synpdf = callback => callback();
    vm.runInContext(definition('setPlayer$$module$synpdf'), c);
    c.opt$$module$synpdf.yubvid = 'lmnopqrstuv';
    c.setPlayer$$module$synpdf('', '');
    assert.equal(c.yubsyncLoadedVideoId, 'lmnopqrstuv');
    assert.equal(c.yubchk$$module$synpdf, 1);
    assert.equal(c.elmed$$module$synpdf, c.ybplayer$$module$synpdf);
    assert.deepEqual(calls.find(call => call[0] === 'cue'), ['cue', { videoId: 'lmnopqrstuv', startSeconds: 0 }]);
    assert(calls.some(call => call[0] === 'yubsync:video-ready'));
});

test('Start Sync resets preview navigation without inventing recorded measures', () => {
    const { c, calls } = setup();
    renderPage(c);
    c.deTijden$$module$synpdf = [{ t: 0, mix: 0 }, { t: 2, mix: 1 }];
    c.detix$$module$synpdf = c.demix$$module$synpdf = 1;
    c.offset$$module$synpdf = 27;
    c.msc_wz$$module$synpdf.startSync();
    assert.deepEqual(clone(c.deTijden$$module$synpdf), []);
    assert.equal(c.detix$$module$synpdf, -1);
    assert.equal(c.demix$$module$synpdf, -1);
    assert.equal(c.offset$$module$synpdf, 0);
    assert(calls.some(call => call[0] === 'scroll' && call[1] === 70 && call[2] === 1));
    c.msc_wz$$module$synpdf.time2x(30);
    assert.equal(c.detix$$module$synpdf, -1, 'Play cannot advance an unrecorded score');
    c.msc_wz$$module$synpdf.startSync();
    assert.equal(c.detix$$module$synpdf, -1, 'toggling Start Sync twice stays before the first barline');
});

test('sync follows the saved bottom preference at zoom, preserving manual scroll within a system', () => {
    const { c } = setup();
    const score = c.deNot$$module$synpdf, cursor = c.msc_wz$$module$synpdf;
    const guide = { style: {} };
    c.document.getElementById = id => id === 'rollijn' ? guide : null;
    c.localStorage.getItem = key => key === 'alignTallSystemsBottom' ? '1' : null;
    c.window.YubSyncViewZoom = { scale: 1.25 };
    Object.assign(c, { disableScrollingCheck: 0, hasSmooth$$module$synpdf: true });
    score.style = {};
    vm.runInContext(definition('doeRol$$module$synpdf'), c);
    c.deMaten$$module$synpdf = [
        { x: 10, y: 100, w: 200, h: 480 },
        { x: 210, y: 100, w: 200, h: 480 },
        { x: 10, y: 700, w: 200, h: 600 },
        { x: 10, y: 1400, w: 200, h: 400 },
        { x: 10, y: 1900, w: 200, h: 100 }
    ];
    cursor.startSync();
    assert.equal(score.scrollTop, 325, 'first system leaves 100 screen pixels below the bottom staff');
    assert.equal(guide.style.visibility, 'hidden');
    c.deTijden$$module$synpdf = c.deMaten$$module$synpdf.map((_, mix) => ({ t: mix * 2, mix }));
    cursor.time2x(0);
    score.scrollTop = 180;
    cursor.time2x(2);
    assert.equal(score.scrollTop, 180);
    cursor.time2x(4);
    assert.equal(score.scrollTop, 1225);
    cursor.time2x(6);
    assert.equal(score.scrollTop, 1750, 'an exact fit uses the full viewport');
    assert.equal(guide.style.visibility, 'visible');
    cursor.time2x(8);
    assert.equal(score.scrollTop, Math.round((1900 - cursor.tmargin) * 1.25));
    c.localStorage.getItem = () => '0';
    cursor.time2x(4);
    assert.equal(score.scrollTop, 875, 'Top aligns the first staff even with a low guide');
});

test('T realigns the playing system at zoom without changing the timeline or seeking', () => {
    const { c, calls } = setup();
    for (const name of ['keyDown', 'toggleSystemAlignment']) vm.runInContext(definition(name + '$$module$synpdf'), c);
    const stored = new Map();
    c.localStorage = { getItem: key => stored.get(key), setItem: (key, value) => stored.set(key, value) };
    c.window.YubSyncViewZoom = { scale: 1.25 };
    c.cancelAnimationFrame = () => {};
    c.deMaten$$module$synpdf = [{ y: 100, h: 120 }, { y: 700, h: 480 }];
    c.demix$$module$synpdf = c.detix$$module$synpdf = 1;
    c.deTijden$$module$synpdf = [{ mix: 0, t: 0 }, { mix: 1, t: 3 }];
    const before = clone(c.deTijden$$module$synpdf);
    const press = options => c.keyDown$$module$synpdf({ key: 't', ...options });
    press();
    assert.equal(stored.get('systemAlignment'), 'middle');
    assert.deepEqual(calls, [['scroll', 740, 1]]);
    for (const options of [{ repeat: true }, { originalEvent: { repeat: true } }, { ctrlKey: true },
        { metaKey: true }, { altKey: true }, { isComposing: true }, { target: { closest: () => true } }]) press(options);
    c.opt$$module$synpdf.synbox = 0;
    press();
    assert.equal(stored.get('systemAlignment'), 'bottom');
    press();
    assert.equal(stored.get('systemAlignment'), 'top');
    assert.deepEqual(calls, [['scroll', 740, 1], ['scroll', 860, 1], ['scroll', 700, 1]]);
    assert.equal(c.msc_wz$$module$synpdf.paused, false);
    assert.equal(c.detix$$module$synpdf, 1);
    assert.deepEqual(clone(c.deTijden$$module$synpdf), before);
    c.demix$$module$synpdf = -1;
    c.localStorage.setItem = () => { throw new Error('Storage blocked'); };
    press();
    assert.equal(calls.length, 3, 'keep fitting systems in place before the first marker');
    assert.equal(vm.runInContext('SystemAlignment.get()', c), 'middle');
});

test('layout changes retain bottom alignment and fall back to the top guide if storage is blocked', () => {
    const { c, calls } = setup();
    const cursor = c.msc_wz$$module$synpdf;
    delete cursor.setTmargin;
    c.deMaten$$module$synpdf = [{ y: 1000, h: 650 }];
    c.localStorage.getItem = () => '1';
    c.cancelAnimationFrame = () => {};
    c.requestAnimationFrame = callback => callback();
    cursor.setTmargin();
    assert.deepEqual(calls.at(-1), ['scroll', 1250, 1]);
    c.localStorage.getItem = () => { throw new Error('Storage blocked'); };
    cursor.setTmargin();
    assert.deepEqual(calls.at(-1), ['scroll', 1000, 1]);
});

test('the first two B presses record measures zero and one with their actual times', () => {
    const { c } = setup({ pending: true });
    renderPage(c); renderPage(c, 1400); c.addDummySys$$module$synpdf();
    c.msc_wz$$module$synpdf.paused = false;
    c.elmed$$module$synpdf.currentTime = 5;
    c.msc_wz$$module$synpdf.keySync('b');
    assert.deepEqual(clone(c.deTijden$$module$synpdf), [{ t: 0, mix: 0 }]);
    assert.equal(c.offset$$module$synpdf, 4.8);
    c.elmed$$module$synpdf.currentTime = 7;
    c.msc_wz$$module$synpdf.keySync('b');
    assert.deepEqual(clone(c.deTijden$$module$synpdf), [{ t: 0, mix: 0 }, { t: 2, mix: 1 }]);
    assert.equal(c.lastSynced$$module$synpdf, 1);
});

test('a new sync starts and finishes without changing a checkbox, leaving its information visible', () => {
    const { c, calls } = setup({ pending: true });
    renderPage(c); renderPage(c, 1400); c.addDummySys$$module$synpdf();
    c.msc_wz$$module$synpdf.paused = false;
    for (let measure = 0; measure < c.deMaten$$module$synpdf.length; measure++) {
        c.elmed$$module$synpdf.currentTime = 5 + measure * 2;
        c.msc_wz$$module$synpdf.keySync('b');
    }
    assert.equal(c.opt$$module$synpdf.synbox, 0, 'the final marker automatically switches to review');
    assert.equal(c.lastSynced$$module$synpdf, c.deMaten$$module$synpdf.length - 1);
    assert.equal(c.deTijden$$module$synpdf.length, c.deMaten$$module$synpdf.length);
    assert.deepEqual(calls.filter(call => call[0] === 'toggle' && call[1] === '#sync_out').at(-1),
        ['toggle', '#sync_out', true]);
    assert(calls.some(call => call[0] === 'checked' && call[1] === false));
    assert.equal(c.msc_wz$$module$synpdf.paused, true);
});

for (const state of [0, 1, 2, 3]) {
    test(`the final B rewinds and pauses YouTube from player state ${state}`, () => {
        const { c, calls } = setup();
        renderPage(c); c.addDummySys$$module$synpdf();
        c.deTijden$$module$synpdf = [{ t: 0, mix: 0 }, { t: 2, mix: 1 }];
        c.detix$$module$synpdf = c.demix$$module$synpdf = c.lastSynced$$module$synpdf = 1;
        c.offset$$module$synpdf = 4.8;
        c.msc_wz$$module$synpdf.paused = state !== 1;
        c.yubchk$$module$synpdf = true;
        c.sok$$module$synpdf = null;
        let playerState = state, time = 10;
        c.elmed$$module$synpdf = {
            getCurrentTime() { return time; },
            getPlayerState() { return playerState; },
            seekTo(target) {
                calls.push(['seek-video', target]);
                time = target;
                // Model a seek restarting an ended video while state updates lag.
                if (playerState === 0) playerState = 3;
            },
            playVideo() { assert.fail('Completing a sync must never request playback'); },
            pauseVideo() { calls.push(['pause-video']); playerState = 2; }
        };
        for (const name of ['playPause', 'playPause2', 'pauseer', 'keyDown']) {
            vm.runInContext(definition(name + '$$module$synpdf'), c);
        }
        let saved;
        c.window.YubSyncProgress = { save() { saved = clone(c.deTijden$$module$synpdf); } };
        c.keyDown$$module$synpdf({ key: 'B', preventDefault() {} });
        assert.equal(c.opt$$module$synpdf.synbox, 0);
        assert.deepEqual(saved.at(-1), { t: 5, mix: 2 });
        assert.equal(c.demix$$module$synpdf, 0, 'return to the first measure');
        assert.equal(time, 4.81, 'rewind to the recording start');
        assert.equal(playerState, 2);
        assert.equal(c.msc_wz$$module$synpdf.paused, true);
        assert.deepEqual(calls.filter(call => ['seek-video', 'pause-video'].includes(call[0])),
            [['seek-video', 4.81], ['pause-video']]);
    });
}

function earlyEndingFixture(options) {
    const h = setup(options), { c } = h;
    renderPage(c); renderPage(c, 1400); renderPage(c, 2700); renderPage(c, 4000);
    c.addDummySys$$module$synpdf();
    // A jump reaches a cadenza, with one later timing that must be discarded.
    c.deTijden$$module$synpdf = [{ t: 0, mix: 0 }, { t: 12, mix: 6 }, { t: 20, mix: 7 }];
    c.lastSynced$$module$synpdf = 2;
    c.msc_wz$$module$synpdf.time2x(15);
    h.calls.length = 0;
    return h;
}

test('ending at a jumped-to measure confirms, trims later timings and holds the highlight', () => {
    const { c, calls } = earlyEndingFixture();
    let saved;
    c.window.YubSyncProgress = { save() { saved = clone(c.deTijden$$module$synpdf); } };
    const cursor = c.msc_wz$$module$synpdf.maatloper[0].style;
    const before = clone(cursor);
    assert.equal(c.msc_wz$$module$synpdf.endSyncHere(), true);
    assert.match(calls[0][1], /unusual.*measure 7/);
    assert.deepEqual(saved, [{ t: 0, mix: 0 }, { t: 12, mix: 6 }, { t: 9999, mix: 8, end: true }]);
    assert.equal(c.lastSynced$$module$synpdf, 2);
    assert.equal(c.detix$$module$synpdf, 1);
    assert.equal(c.demix$$module$synpdf, 6);
    assert.deepEqual(clone(cursor), before);
    assert.equal(c.msc_wz$$module$synpdf.paused, true);
    assert.equal(c.opt$$module$synpdf.synbox, 0);
    assert(!calls.some(call => call[0] === 'seek'), 'ending must not advance or rewind the video');
    c.msc_wz$$module$synpdf.time2x(100);
    assert.equal(c.demix$$module$synpdf, 6, 'later playback holds the final selected measure');
});

test('cancelling an early ending preserves all timings and playback state', () => {
    const { c, calls } = earlyEndingFixture({ confirm: false });
    const times = clone(c.deTijden$$module$synpdf);
    assert.equal(c.msc_wz$$module$synpdf.endSyncHere(), false);
    assert.deepEqual(clone(c.deTijden$$module$synpdf), times);
    assert.equal(c.opt$$module$synpdf.synbox, 1);
    assert.equal(c.msc_wz$$module$synpdf.paused, false);
    assert.deepEqual(calls.map(call => call[0]), ['confirm']);
});

test('ending is unavailable before recording or during a score save', () => {
    const { c, calls } = setup();
    assert.equal(c.msc_wz$$module$synpdf.endSyncHere(), false);
    c.deTijden$$module$synpdf = [{ t: 0, mix: 0 }];
    c.detix$$module$synpdf = c.lastSynced$$module$synpdf = 0;
    c.window.YubSyncLiveEdit = { busy: true };
    assert.equal(c.msc_wz$$module$synpdf.endSyncHere(), false);
    assert.deepEqual(calls, []);
});

test('ending suppresses fillers through review, score rerenders and player loads', () => {
    const { c } = earlyEndingFixture();
    c.msc_wz$$module$synpdf.endSyncHere();
    const times = clone(c.deTijden$$module$synpdf);
    c.syncChk$$module$synpdf();
    c.deMaten$$module$synpdf = []; c.Cs$$module$synpdf = [];
    renderPage(c); renderPage(c, 1400); renderPage(c, 2700); renderPage(c, 4000);
    c.addDummySys$$module$synpdf();
    assert.deepEqual(clone(c.deTijden$$module$synpdf), times);

    const player = fs.readFileSync(path.join(folder, '../../stripped-synpdf.js'), 'utf8');
    vm.runInContext(definition('addDummySys$$module$synpdf', player), c);
    c.bottomSpace$$module$synpdf = 500;
    c.$ = () => ({ toggle() {}, append() {} });
    c.deMaten$$module$synpdf.pop();
    c.addDummySys$$module$synpdf();
    assert.deepEqual(clone(c.deTijden$$module$synpdf), times);
});

test('timing adjustments keep the closing timestamp exactly 9999', () => {
    const { c } = earlyEndingFixture();
    c.msc_wz$$module$synpdf.endSyncHere();
    c.msc_wz$$module$synpdf.changeOffset(.1);
    assert.equal(c.deTijden$$module$synpdf[1].t, 11.9);
    c.msc_wz$$module$synpdf.changeTimesKeyb(.1);
    assert.equal(c.deTijden$$module$synpdf.at(-1).t, 9999);
});

test('resuming an early ending removes its closing marker before recording more measures', () => {
    const { c } = earlyEndingFixture();
    c.msc_wz$$module$synpdf.endSyncHere();
    c.opt$$module$synpdf.synbox = 1;
    c.syncChk$$module$synpdf();
    assert.deepEqual(clone(c.deTijden$$module$synpdf), [{ t: 0, mix: 0 }, { t: 12, mix: 6 }]);
    assert.equal(c.lastSynced$$module$synpdf, 1);
    assert.equal(c.demix$$module$synpdf, 6);
});

function bindGuidance(c) {
    const elements = new Map();
    function element(id) {
        if (!elements.has(id)) elements.set(id, {
            textContent: '', hidden: false, disabled: false, dataset: {}, listeners: {}, style: {},
            classList: { toggle() {} }, getAttribute() { return null; },
            addEventListener(type, handler) { this.listeners[type] = handler; },
            querySelector() { return element('submit'); }
        });
        return elements.get(id);
    }
    c.confirm = c.window.confirm;
    c.window = c;
    c.document = { getElementById: element };
    const events = {};
    c.addEventListener = (name, handler) => { events[name] = handler; };
    c.elmed$$module$synpdf.pauseVideo = () => {};
    c.setInterval = () => {};
    c.deMetriek$$module$synpdf = [];
    c.pdfDoc$$module$synpdf = { numPages: 4 };
    c.yubsyncMetricContext = { metrics: c.deMetriek$$module$synpdf };
    c.yubsyncLoadedVideoId = c.opt$$module$synpdf.yubvid = 'abcdefghijk';
    c.yubchk$$module$synpdf = true;
    vm.runInContext(tools.slice(tools.indexOf('(function bindYubSyncGuidance()')), c);
    return { element, events };
}

test('one tip opt-out persists across guide stages and reloads, with a reset in Help', () => {
    const stored = new Map();
    function open() {
        const { c } = setup();
        renderPage(c); c.addDummySys$$module$synpdf();
        c.localStorage = { getItem: key => stored.get(key), setItem: (key, value) => stored.set(key, value) };
        const { element } = bindGuidance(c);
        return { c, element, guide: element('yubsync-guide') };
    }
    const { c, element, guide } = open();
    assert.equal(guide.dataset.stage, 'ready');
    assert.equal(guide.hidden, false);
    const hide = element('yubsync-hide-tips');
    hide.checked = true;
    hide.listeners.change();
    assert.equal(guide.hidden, true);
    assert.equal(element('yubsync-show-tips').checked, false);
    c.yubsyncLoadedVideoId = null;
    c.YubSyncGuidance.update();
    assert.equal(guide.dataset.stage, 'video');
    assert.equal(guide.hidden, true);
    const next = open();
    assert.equal(next.guide.hidden, true);
    next.c.deTijden$$module$synpdf = [{ t: 0, mix: 0 }, { t: 2, mix: 1 }];
    next.c.lastSynced$$module$synpdf = 1;
    next.c.YubSyncGuidance.update();
    assert.equal(next.guide.dataset.stage, 'finish');
    assert.equal(next.guide.hidden, true);
    next.c.deTijden$$module$synpdf.push({ t: 4, mix: 2 });
    next.c.lastSynced$$module$synpdf = 2;
    next.c.YubSyncGuidance.update();
    assert.equal(next.element('yubsync-completion').hidden, false);
    const show = next.element('yubsync-show-tips');
    show.checked = true;
    show.listeners.change();
    assert.equal(open().guide.hidden, false);
});

test('Resume syncing discards only the final B after rewind, saves the draft and enables Backspace', () => {
    const { c, calls } = setup();
    renderPage(c); c.addDummySys$$module$synpdf();
    c.deTijden$$module$synpdf = [{ t: 0, mix: 0 }, { t: 2, mix: 1 }];
    c.offset$$module$synpdf = 4.8;
    c.detix$$module$synpdf = c.demix$$module$synpdf = c.lastSynced$$module$synpdf = 1;
    const { element } = bindGuidance(c), resume = element('yubsync-resume-sync');
    const edits = c.deMetriek$$module$synpdf;
    c.elmed$$module$synpdf.getCurrentTime = () => 10;
    assert.equal(resume.hidden, true);
    c.msc_wz$$module$synpdf.keySync('b');
    assert.equal(c.demix$$module$synpdf, 0);
    assert.equal(resume.hidden, false);
    assert.equal(resume.disabled, false);
    element('year').value = '2026';
    let saved;
    c.YubSyncProgress = { save() {
        saved = { times: clone(c.deTijden$$module$synpdf), sync: c.opt$$module$synpdf.synbox };
    } };
    resume.listeners.click();
    assert.equal(c.demix$$module$synpdf, 1);
    assert.equal(c.detix$$module$synpdf, 1);
    assert.equal(c.lastSynced$$module$synpdf, 1);
    assert.equal(c.msc_wz$$module$synpdf.paused, true);
    assert.equal(c.offset$$module$synpdf, 4.8);
    assert.equal(c.deMetriek$$module$synpdf, edits);
    assert.deepEqual(saved, { times: [{ t: 0, mix: 0 }, { t: 2, mix: 1 }], sync: 1 });
    assert(calls.some(call => call[0] === 'seek' && Math.abs(call[2] - 6.81) < 1e-6));
    assert.equal(element('synbox').checked, true);
    assert.equal(element('yubsync-completion').hidden, true);
    assert.equal(element('year').value, '2026');
    assert.equal(c.YubSyncGuidance.canSubmit(), false);
    resume.listeners.click();
    assert.equal(c.lastSynced$$module$synpdf, 1, 'double click cannot remove another marker');
    for (const name of ['keyDown', 'resetTiming']) vm.runInContext(definition(name + '$$module$synpdf'), c);
    c.keyDown$$module$synpdf({ key: 'Backspace', preventDefault() {} });
    assert.deepEqual(clone(c.deTijden$$module$synpdf), [{ t: 0, mix: 0 }]);
});

test('Resume syncing is unavailable during saving and after submission', () => {
    const { c } = earlyEndingFixture();
    const { element, events } = bindGuidance(c);
    element('yubsync-end-here').listeners.click();
    const resume = element('yubsync-resume-sync');
    const before = clone(c.deTijden$$module$synpdf);
    element('addnewrecordingform').getAttribute = () => 'true';
    c.YubSyncGuidance.update();
    assert.equal(resume.disabled, true);
    resume.listeners.click();
    element('addnewrecordingform').getAttribute = () => 'false';
    c.YubSyncLiveEdit = { busy: true };
    resume.listeners.click();
    c.YubSyncLiveEdit.busy = false;
    events['yubsync:submitted']();
    assert.equal(resume.hidden, true);
    resume.listeners.click();
    assert.deepEqual(clone(c.deTijden$$module$synpdf), before);
    assert.equal(c.opt$$module$synpdf.synbox, 0);
});

test('the End sync here button enables submission for a selected section', () => {
    const { c } = earlyEndingFixture();
    const { element } = bindGuidance(c);
    assert.equal(element('yubsync-end-here').hidden, false);
    assert.equal(element('yubsync-end-here').disabled, false);
    assert.equal(c.YubSyncGuidance.canSubmit(), false);
    element('yubsync-end-here').listeners.click();
    assert.equal(c.YubSyncGuidance.canSubmit(), true);
    assert.equal(element('yubsync-end-here').hidden, true);
    assert.equal(element('addnewrecordingform').hidden, false);
    assert.equal(element('submit').disabled, false);
    assert.equal(element('yubsync-completion-eyebrow').textContent, 'SELECTED SECTION SYNCED');
    assert.match(element('yubsync-completion-copy').textContent, /ends at measure 7.*Later measures are excluded/);
    element('conductor_name').value = 'Practice performer';
    element('yubsync-completion-close').listeners.click();
    c.YubSyncGuidance.update();
    c.YubSyncGuidance.update();
    assert.equal(element('yubsync-completion').hidden, true, 'polling preserves dismissal');
    assert.equal(element('yubsync-show-details').hidden, false);
    assert.equal(c.YubSyncGuidance.canSubmit(), true, 'closing does not change completion');
    element('yubsync-show-details').listeners.click();
    assert.equal(element('yubsync-completion').hidden, false);
    assert.equal(element('yubsync-show-details').hidden, true);
    assert.equal(element('conductor_name').value, 'Practice performer');
    element('yubsync-resume-sync').listeners.click();
    assert.deepEqual(clone(c.deTijden$$module$synpdf), [{ t: 0, mix: 0 }, { t: 12, mix: 6 }]);
    assert.equal(c.demix$$module$synpdf, 6);
    assert.equal(c.opt$$module$synpdf.synbox, 1);
    assert.equal(element('yubsync-completion').hidden, true);
});

test('sync information shows the current measure and duration, including before the first barline', () => {
    const { c } = setup();
    const start = core.indexOf('Wijzer$$module$synpdf.prototype.showSyncInfo =');
    vm.runInContext(core.slice(start, core.indexOf('\n};', start) + 3), c);
    delete c.msc_wz$$module$synpdf.showSyncInfo;
    let information = '';
    c.msc_wz$$module$synpdf.sinfo = {
        html(value) { information = value; },
        append(value) { information += value; }
    };
    c.detix$$module$synpdf = -1;
    c.msc_wz$$module$synpdf.showSyncInfo();
    assert.match(information, /^Ready/);
    c.deTijden$$module$synpdf = [{ t: 0, mix: 0 }, { t: 2.5, mix: 1 }];
    c.detix$$module$synpdf = 0;
    c.offset$$module$synpdf = 4.8;
    c.msc_wz$$module$synpdf.showSyncInfo();
    assert.match(information, /Measure 1/);
    assert.match(information, /2\.500 s/);
    assert.doesNotMatch(information, /overall.*offset/);
});

test('rendering an active sync preserves recorded timings without adding future ones', () => {
    const { c } = setup();
    c.deTijden$$module$synpdf = [{ t: 0, mix: 0 }];
    c.lastSynced$$module$synpdf = 0;
    renderPage(c); renderPage(c, 1400); c.addDummySys$$module$synpdf();
    assert.deepEqual(clone(c.deTijden$$module$synpdf), [{ t: 0, mix: 0 }]);
    c.msc_wz$$module$synpdf.startSync();
    assert.equal(c.detix$$module$synpdf, 0);
    assert.equal(c.demix$$module$synpdf, 0);
    assert.equal(c.offset$$module$synpdf, 0);
});

test('a score outside sync mode still gets preview timestamps', () => {
    const { c } = setup({ sync: false });
    renderPage(c); c.addDummySys$$module$synpdf();
    assert.deepEqual(clone(c.deTijden$$module$synpdf), [{ t: 0, mix: 0 }, { t: 2, mix: 1 }, { t: 4, mix: 2 }]);
    assert.equal(c.lastSynced$$module$synpdf, -1);
});

test('resizing a ready sync keeps the cursor before its first barline', () => {
    const { c } = setup();
    c.detix$$module$synpdf = c.demix$$module$synpdf = -1;
    c.deNot$$module$synpdf = { clientWidth: 1000 };
    c.schaalMetriek$$module$synpdf = () => {};
    c.pdfDoc$$module$synpdf = {};
    c.goPage$$module$synpdf = () => {};
    vm.runInContext(definition('readPdfdoc$$module$synpdf'), c);
    c.readPdfdoc$$module$synpdf();
    assert.equal(c.detix$$module$synpdf, -1);
    assert.equal(c.demix$$module$synpdf, -1);
    assert.deepEqual(clone(c.deTijden$$module$synpdf), []);
});

function wheelFixture(overrides = {}) {
    const c = vm.createContext({});
    const start = tools.indexOf('function scrollSyncScore(');
    vm.runInContext(tools.slice(start, tools.indexOf('\n}', start) + 2), c);
    const score = { scrollTop: 0, scrollLeft: 0, clientHeight: 300, scrollHeight: 1500,
        clientWidth: 500, scrollWidth: 900, scrollTo({ top, left }) { this.scrollTop = top; this.scrollLeft = left; }, ...overrides };
    return { score, wheel(options) {
        const event = { currentTarget: score, deltaY: 0, deltaX: 0, deltaMode: 0, prevented: false,
            preventDefault() { this.prevented = true; }, ...options };
        c.scrollSyncScore(event);
        return event;
    } };
}

test('wheel input scrolls the score and clamps to its last page', () => {
    const { score, wheel } = wheelFixture();
    assert.equal(wheel({ deltaY: 650 }).prevented, true);
    assert.equal(score.scrollTop, 650);
    wheel({ deltaY: 650 });
    assert.equal(score.scrollTop, 1200);
});

test('wheel input at either score edge remains available for page scrolling', () => {
    const { score, wheel } = wheelFixture();
    assert.equal(wheel({ deltaY: -100 }).prevented, false);
    score.scrollTop = 1200;
    assert.equal(wheel({ deltaY: 100 }).prevented, false);
});

test('line, page and shift-wheel input retain their scrolling behavior', () => {
    const { score, wheel } = wheelFixture();
    wheel({ deltaY: 3, deltaMode: 1 });
    assert.equal(score.scrollTop, 48);
    wheel({ deltaY: 1, deltaMode: 2 });
    assert.equal(score.scrollTop, 348);
    wheel({ deltaY: 100, shiftKey: true });
    assert.equal(score.scrollLeft, 100);
    assert.equal(score.scrollTop, 348);
    const event = wheel({ deltaY: 100, ctrlKey: true });
    assert.equal(event.prevented, true);
    assert.equal(score.scrollTop, 348, 'the existing Ctrl-wheel zoom guard does not move the score');
});

test('a zoomed opening system uses only the visible score area in every alignment mode', () => {
    const { c, calls } = setup();
    const cursor = c.msc_wz$$module$synpdf;
    delete cursor.setTmargin;
    const guide = { style: { top: '50%' } };
    c.document.getElementById = id => id === 'rollijn' ? guide : null;
    c.cancelAnimationFrame = () => {};
    c.requestAnimationFrame = callback => callback();
    c.window.YubSyncViewZoom = { scale: 1.25 };
    c.window.scrollY = 100;
    c.window.innerHeight = 650;
    c.deNot$$module$synpdf.getBoundingClientRect = () => ({ top: 200 });
    c.demix$$module$synpdf = -1;
    const first = { y: 200, h: 352 };
    c.deMaten$$module$synpdf = [first];
    for (const mode of ['top', 'middle', 'bottom']) {
        c.localStorage.getItem = () => mode;
        cursor.tmargin = 0;
        first.h = 352;
        cursor.setTmargin();
        assert.deepEqual(calls.at(-1), ['scroll', 192, 1], '440px of score leaves 10px for the guide');
        assert.equal(guide.style.top, '200px');
        assert.equal(guide.style.height, '10px');
        assert.equal(guide.style.visibility, 'visible');
        first.h = 360;
        cursor.startSync();
        assert.deepEqual(calls.at(-1), ['scroll', 200, 1], 'exact fit leaves no gap');
        first.h = 400;
        cursor.setTmargin();
        assert.deepEqual(calls.at(-1), ['scroll', { top: 200, middle: 220, bottom: 320 }[mode], 1]);
    }
});

test('a sloped YubSync system fits both ends and does not move between measures', () => {
    const { c, calls } = setup();
    c.knip$$module$synpdf({}, { cxs: [{ cs: [110, 580], csl: [100, 570], csr: [120, 590],
        xs: { x1: 50, x2: 950 } }], bxs: [[50, 500, 950]] }, 0);
    c.deTijden$$module$synpdf = [{ mix: 0, t: 0 }, { mix: 1, t: 2 }];
    c.msc_wz$$module$synpdf.time2x(0);
    c.msc_wz$$module$synpdf.time2x(2);
    assert.deepEqual(calls.filter(call => call[0] === 'scroll'), [['scroll', 90, 0]]);
});

test('a short last page gets only the scroll space needed for the active system at zoom', () => {
    const { c } = setup();
    const score = c.deNot$$module$synpdf;
    c.window.YubSyncViewZoom = { scale: 1.25 };
    score.scrollTop = 300;
    score.getBoundingClientRect = () => ({ top: 90 });
    score.querySelector = () => ({ getBoundingClientRect: () => ({ bottom: 90 + 1000 - score.scrollTop }) });
    score.style = { setProperty(key, value) { this[key] = value; } };
    const position = c.systemScrollTarget$$module$synpdf;
    position({ y: 600, h: 200 }, 36);
    assert.equal(score.style['--score-tail-space'], '205px');
    c.localStorage.getItem = () => 'bottom';
    position({ y: 300, h: 480 }, 36);
    assert.equal(score.style['--score-tail-space'], '75px', 'the PDF already provides 25px of the bottom gap');
    position({ y: 100, h: 100 }, 36);
    assert.equal(score.style['--score-tail-space'], '0px');
});
