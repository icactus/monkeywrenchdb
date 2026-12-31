const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const core = fs.readFileSync(path.join(root, 'synpdf_182/editmode/synpdf-full-yubsync2.js'), 'utf8');
const userscript = fs.readFileSync(path.join(root, 'tools/yubsync-fast-speed.user.js'), 'utf8');
const yubsyncPhp = fs.readFileSync(path.join(root, 'synpdf_182/editmode/yubsync.php'), 'utf8');
const clone = value => JSON.parse(JSON.stringify(value));

function extractFunction(source, name) {
    const start = source.indexOf('function ' + name + '(');
    assert.notEqual(start, -1, `Missing function ${name}`);
    let depth = 0;
    let inBody = false;
    for (let i = start; i < source.length; i++) {
        const ch = source[i];
        if (ch === '{') {
            depth++;
            inBody = true;
        } else if (ch === '}') {
            depth--;
            if (inBody && depth === 0) return source.slice(start, i + 1);
        }
    }
    throw new Error(`Unterminated function ${name}`);
}

function setupNativeBridge() {
    let nowMs = 1000;
    const posted = [];
    const ytRates = [];
    const speedState = { val: '1.00', attrs: {} };
    const iframeWindow = {
        postMessage(msg, origin) {
            posted.push({ msg, origin });
        },
    };
    const iframe = {
        tagName: 'IFRAME',
        src: 'https://www.youtube.com/embed/abcdefghijk?enablejsapi=1&origin=https%3A%2F%2Fmonkeywrenchdb.org',
        contentWindow: iframeWindow,
    };
    let ytTime = 12.5;
    const elmed = {
        getIframe: () => iframe,
        setPlaybackRate: rate => ytRates.push(rate),
        getCurrentTime: () => ytTime,
        getPlayerState: () => 1,
        seekTo: () => {},
        playVideo: () => {},
        pauseVideo: () => {},
        stopVideo: () => {},
        clearVideo: () => {},
    };
    const $ = selector => {
        if (selector === '#speed') {
            return {
                val(next) {
                    if (arguments.length === 0) return speedState.val;
                    speedState.val = String(next);
                    return this;
                },
                attr(map) {
                    Object.assign(speedState.attrs, map);
                    return this;
                },
            };
        }
        return { prop() { return this; }, hide() { return this; }, val() { return this; } };
    };
    const c = vm.createContext({
        URL,
        Math,
        Number,
        parseFloat,
        performance: { now: () => nowMs },
        location: { href: 'https://monkeywrenchdb.org/editmode/yubsync.php' },
        document: { getElementById: id => (id === 'vidyub' ? iframe : null) },
        window: {},
        $,
        pbrates$$module$synpdf: [],
        yubsyncSpeedBridgeOrigin$$module$synpdf: '',
        yubsyncMaxSpeed$$module$synpdf: 2,
        yubsyncBridgeClock$$module$synpdf: null,
        opt$$module$synpdf: { speed: 1, yubvid: 'abcdefghijk' },
        opt_url$$module$synpdf: {},
        yubchk$$module$synpdf: 1,
        elmed$$module$synpdf: elmed,
        ybplayer$$module$synpdf: elmed,
        dummyPlayer$$module$synpdf: { pause() {}, currentTime: 0 },
        media_file$$module$synpdf: '',
        mediaFnm$$module$synpdf: '',
        onYouTubeAPIContinue$$module$synpdf: () => {},
        offset$$module$synpdf: 0,
        msc_wz$$module$synpdf: { paused: false, time2x() {} },
    });
    for (const fn of [
        'initPbRates$$module$synpdf',
        'getYouTubeIframe$$module$synpdf',
        'getYouTubeIframeOrigin$$module$synpdf',
        'pingYouTubeSpeedBridge$$module$synpdf',
        'postYouTubeSpeed$$module$synpdf',
        'getYouTubeClockNow$$module$synpdf',
        'getYouTubeCurrentTime$$module$synpdf',
        'handleYouTubeSpeedBridgeMessage$$module$synpdf',
        'setSpeed$$module$synpdf',
        'resetSyncVideo$$module$synpdf',
        'playPause$$module$synpdf',
    ]) {
        vm.runInContext(extractFunction(core, fn), c);
    }
    c.initPbRates$$module$synpdf(0.1, 2, 0.05);
    return {
        c,
        posted,
        ytRates,
        speedState,
        iframe,
        iframeWindow,
        setNow: ms => { nowMs = ms; },
        setYtTime: t => { ytTime = t; },
    };
}

test('default speed range stays capped at 2.0x without the userscript bridge', () => {
    const h = setupNativeBridge();
    assert.equal(h.c.pbrates$$module$synpdf.at(-1), 2);
    h.speedState.val = '3.00';
    h.c.setSpeed$$module$synpdf(2);
    assert.equal(h.c.opt$$module$synpdf.speed, 2);
    assert.equal(h.speedState.val, '2.00');
    assert.deepEqual(h.ytRates, [2]);
    assert.deepEqual(h.posted, []);
});

test('bridge handshake rejects untrusted origins or non-iframe sources and accepts the YouTube embed', () => {
    const h = setupNativeBridge();
    assert.equal(h.c.handleYouTubeSpeedBridgeMessage$$module$synpdf({
        origin: 'https://evil.example',
        source: h.iframeWindow,
        data: { type: 'mw-yubsync-speed-ready', maxRate: 4 },
    }), false);
    assert.equal(h.c.handleYouTubeSpeedBridgeMessage$$module$synpdf({
        origin: 'https://www.youtube.com',
        source: {},
        data: { type: 'mw-yubsync-speed-ready', maxRate: 4 },
    }), false);
    assert.equal(h.c.yubsyncMaxSpeed$$module$synpdf, 2);

    assert.equal(h.c.handleYouTubeSpeedBridgeMessage$$module$synpdf({
        origin: 'https://www.youtube.com',
        source: h.iframeWindow,
        data: { type: 'mw-yubsync-speed-ready', maxRate: 4 },
    }), true);
    assert.equal(h.c.yubsyncMaxSpeed$$module$synpdf, 4);
    assert.equal(h.speedState.attrs.max, '4.0');
    assert.deepEqual(
        clone(h.c.pbrates$$module$synpdf.slice(-9)),
        [2, 2.25, 2.5, 2.75, 3, 3.25, 3.5, 3.75, 4]
    );
});

test('speeds above 2x route exclusively to the iframe bridge while <= 2x release override and update YouTube', () => {
    const h = setupNativeBridge();
    h.c.handleYouTubeSpeedBridgeMessage$$module$synpdf({
        origin: 'https://www.youtube.com',
        source: h.iframeWindow,
        data: { type: 'mw-yubsync-speed-ready', maxRate: 4 },
    });

    h.speedState.val = '2.00';
    h.c.setSpeed$$module$synpdf(2);
    assert.equal(h.c.opt$$module$synpdf.speed, 2);
    assert.deepEqual(h.ytRates, [2]);
    assert.deepEqual(clone(h.posted.at(-1)), {
        msg: { type: 'mw-yubsync-set-rate', rate: 2 },
        origin: 'https://www.youtube.com',
    });

    // Stepping up with + crosses 2x in 0.25 increments without calling setPlaybackRate().
    for (const expected of [2.25, 2.5, 2.75, 3]) {
        h.c.setSpeed$$module$synpdf(1);
        assert.equal(h.c.opt$$module$synpdf.speed, expected);
        assert.equal(h.speedState.val, expected.toFixed(2));
        assert.deepEqual(clone(h.posted.at(-1)), {
            msg: { type: 'mw-yubsync-set-rate', rate: expected },
            origin: 'https://www.youtube.com',
        });
    }
    assert.deepEqual(h.ytRates, [2]);

    // Resuming playback calls setSpeed(0); must stay at 3.00 and not clamp YouTube to 2x.
    h.c.setSpeed$$module$synpdf(0);
    assert.equal(h.c.opt$$module$synpdf.speed, 3);
    assert.deepEqual(h.ytRates, [2]);
    assert.deepEqual(clone(h.posted.at(-1)), {
        msg: { type: 'mw-yubsync-set-rate', rate: 3 },
        origin: 'https://www.youtube.com',
    });

    // Dropping back to 1.50 informs the iframe to release >2x enforcement AND updates YouTube.
    h.speedState.val = '1.50';
    h.c.setSpeed$$module$synpdf(2);
    assert.equal(h.c.opt$$module$synpdf.speed, 1.5);
    assert.deepEqual(h.ytRates, [2, 1.5]);
    assert.deepEqual(clone(h.posted.at(-1)), {
        msg: { type: 'mw-yubsync-set-rate', rate: 1.5 },
        origin: 'https://www.youtube.com',
    });
});

test('high-precision bridge clock extrapolates cleanly above 2x, freezes while paused, and clears on seek', () => {
    const h = setupNativeBridge();
    h.c.handleYouTubeSpeedBridgeMessage$$module$synpdf({
        origin: 'https://www.youtube.com',
        source: h.iframeWindow,
        data: { type: 'mw-yubsync-speed-ready', maxRate: 4 },
    });
    h.speedState.val = '3.00';
    h.c.setSpeed$$module$synpdf(2);

    h.setNow(2000);
    h.c.handleYouTubeSpeedBridgeMessage$$module$synpdf({
        origin: 'https://www.youtube.com',
        source: h.iframeWindow,
        data: { type: 'mw-yubsync-clock', currentTime: 40, playbackRate: 3, playing: true },
    });
    h.setNow(2200);
    assert.ok(Math.abs(h.c.getYouTubeCurrentTime$$module$synpdf() - 40.6) < 1e-6);

    // Stale sample (>1s) falls back to YouTube getCurrentTime().
    h.setNow(3200);
    assert.equal(h.c.getYouTubeCurrentTime$$module$synpdf(), 12.5);

    // Paused sample stays pinned without extrapolating.
    h.setNow(4000);
    h.c.handleYouTubeSpeedBridgeMessage$$module$synpdf({
        origin: 'https://www.youtube.com',
        source: h.iframeWindow,
        data: { type: 'mw-yubsync-clock', currentTime: 55, playbackRate: 3, playing: false },
    });
    h.setNow(4400);
    assert.equal(h.c.getYouTubeCurrentTime$$module$synpdf(), 55);

    // Seeking clears the cached clock sample immediately.
    h.c.playPause$$module$synpdf('false:20.00:false', 0);
    assert.equal(h.c.yubsyncBridgeClock$$module$synpdf, null);
    assert.equal(h.c.getYouTubeCurrentTime$$module$synpdf(), 12.5);
});

function runUserscriptIframe({ referrer, search, video }) {
    const parentPosts = [];
    const winListeners = {};
    const parentWindow = {
        postMessage(msg, origin) {
            parentPosts.push({ msg, origin });
        },
    };
    const videoListeners = {};
    const media = Object.assign({
        playbackRate: 1,
        currentTime: 0,
        paused: false,
        ended: false,
        readyState: 4,
        addEventListener(type, fn) {
            (videoListeners[type] ||= []).push(fn);
        },
        dispatch(type) {
            for (const fn of videoListeners[type] || []) fn();
        },
    }, video || {});
    const videos = [media];
    const context = vm.createContext({
        URL,
        URLSearchParams,
        Set,
        WeakSet,
        Math,
        Number,
        Date,
        performance: { now: () => 500 },
        setInterval: () => 1,
        clearInterval: () => {},
        location: {
            origin: 'https://www.youtube.com',
            pathname: '/embed/abcdefghijk',
            search: search ?? '?enablejsapi=1&origin=https%3A%2F%2Fmonkeywrenchdb.org',
        },
        document: {
            referrer: referrer ?? 'https://monkeywrenchdb.org/editmode/yubsync.php',
            readyState: 'complete',
            documentElement: {},
            querySelector: sel => (sel === 'video' ? videos[0] : null),
            querySelectorAll: sel => (sel === 'video' ? videos : []),
            addEventListener() {},
        },
        window: null,
    });
    context.window = {
        top: parentWindow,
        parent: parentWindow,
        addEventListener(type, fn) {
            (winListeners[type] ||= []).push(fn);
        },
    };
    context.window.self = context.window;
    vm.runInContext(userscript, context);
    return {
        parentPosts,
        media,
        parentWindow,
        sendFromParent(data, origin = 'https://monkeywrenchdb.org', source = parentWindow) {
            for (const fn of winListeners.message || []) fn({ data, origin, source });
        },
    };
}

test('userscript iframe enforces 3x against YouTube resets and stays silent on non-MonkeyWrench embeds', () => {
    const outsider = runUserscriptIframe({
        referrer: 'https://other-site.example/page',
        search: '?enablejsapi=1&origin=https%3A%2F%2Fother-site.example',
    });
    assert.deepEqual(outsider.parentPosts, []);
    outsider.sendFromParent({ type: 'mw-yubsync-set-rate', rate: 3 }, 'https://other-site.example');
    assert.equal(outsider.media.playbackRate, 1);

    const embed = runUserscriptIframe({});
    assert(embed.parentPosts.some(p => p.msg.type === 'mw-yubsync-speed-ready' && p.msg.maxRate === 4 && p.origin === 'https://monkeywrenchdb.org'));

    embed.media.currentTime = 33.25;
    embed.sendFromParent({ type: 'mw-yubsync-set-rate', rate: 3 });
    assert.equal(embed.media.playbackRate, 3);
    assert(embed.parentPosts.some(p => p.msg.type === 'mw-yubsync-clock' && p.msg.currentTime === 33.25 && p.msg.playbackRate === 3 && p.msg.playing === true));

    // Simulate YouTube snapping playbackRate back to 2x on play/seek.
    embed.media.playbackRate = 2;
    embed.media.dispatch('ratechange');
    assert.equal(embed.media.playbackRate, 3);

    // Lowering back to 1.5x releases enforcement so YouTube controls work normally.
    embed.sendFromParent({ type: 'mw-yubsync-set-rate', rate: 1.5 });
    assert.equal(embed.media.playbackRate, 1.5);
    embed.media.playbackRate = 1;
    embed.media.dispatch('ratechange');
    assert.equal(embed.media.playbackRate, 1);
});

test('userscript top-frame fallback yields to native YubSync bridge and works on legacy YubSync', () => {
    function runTopFrame({ nativeBridge }) {
        const posted = [];
        const ytRates = [];
        const winListeners = {};
        const iframeWindow = { postMessage(msg, origin) { posted.push({ msg, origin }); } };
        const iframe = {
            tagName: 'IFRAME',
            src: 'https://www.youtube.com/embed/abcdefghijk?enablejsapi=1',
            contentWindow: iframeWindow,
        };
        const speedInput = { value: '1.00', max: '2.0', title: '0.1 <= float <= 2.0', blur() {} };
        const origSetSpeed = () => { origSetSpeed.called++; };
        origSetSpeed.called = 0;
        const player = {
            getIframe: () => iframe,
            setPlaybackRate: r => ytRates.push(r),
            getCurrentTime: () => 5,
            seekTo: () => {},
            cueVideoById: () => {},
        };
        const win = {
            __mwYubSyncNativeSpeedBridge: nativeBridge,
            setSpeed$$module$synpdf: origSetSpeed,
            pbrates$$module$synpdf: [1, 2],
            opt$$module$synpdf: { speed: 1 },
            elmed$$module$synpdf: player,
            yubchk$$module$synpdf: 1,
            addEventListener(type, fn) {
                (winListeners[type] ||= []).push(fn);
            },
        };
        const context = vm.createContext({
            URL,
            Set,
            WeakSet,
            Math,
            Number,
            Date,
            parseFloat,
            performance: { now: () => 1000 },
            location: { origin: 'https://monkeywrenchdb.org', href: 'https://monkeywrenchdb.org/editmode/yubsync.php', pathname: '/editmode/yubsync.php' },
            document: {
                readyState: 'complete',
                body: {},
                getElementById: id => (id === 'speed' ? speedInput : id === 'vidyub' ? iframe : null),
            },
            window: win,
        });
        vm.runInContext(userscript, context);
        return {
            win,
            posted,
            ytRates,
            speedInput,
            origSetSpeed,
            sendFromIframe(data) {
                for (const fn of winListeners.message || []) {
                    fn({ data, origin: 'https://www.youtube.com', source: iframeWindow });
                }
            },
        };
    }

    const nativePage = runTopFrame({ nativeBridge: true });
    assert.equal(nativePage.win.setSpeed$$module$synpdf, nativePage.origSetSpeed);

    const legacyPage = runTopFrame({ nativeBridge: false });
    assert.notEqual(legacyPage.win.setSpeed$$module$synpdf, legacyPage.origSetSpeed);
    legacyPage.sendFromIframe({ type: 'mw-yubsync-speed-ready', maxRate: 4 });
    assert.equal(legacyPage.speedInput.max, '4.0');
    legacyPage.speedInput.value = '3.00';
    legacyPage.win.setSpeed$$module$synpdf(2);
    assert.equal(legacyPage.win.opt$$module$synpdf.speed, 3);
    assert.deepEqual(legacyPage.ytRates, []);
    assert.deepEqual(clone(legacyPage.posted.at(-1)), {
        msg: { type: 'mw-yubsync-set-rate', rate: 3 },
        origin: 'https://www.youtube.com',
    });

    legacyPage.sendFromIframe({ type: 'mw-yubsync-clock', currentTime: 25, playbackRate: 3, playing: true });
    assert.equal(legacyPage.win.elmed$$module$synpdf.getCurrentTime(), 25);
});

test('yubsync.php cache-busts synpdf-full-yubsync2.js', () => {
    assert.match(yubsyncPhp, /synpdf-full-yubsync2\.js\?v=89/);
});
