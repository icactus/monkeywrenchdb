// ==UserScript==
// @name         Monkey Wrench YubSync Fast Speed (up to 4x)
// @namespace    https://monkeywrenchdb.org/
// @version      1.0.0
// @description  Allows Monkey Wrench Database YubSync playback speeds up to 4x on YouTube embeds.
// @match        https://www.youtube.com/embed/*
// @match        https://www.youtube.com/embed?*
// @match        https://www.youtube-nocookie.com/embed/*
// @match        https://www.youtube-nocookie.com/embed?*
// @match        https://monkeywrenchdb.org/editmode/yubsync.php*
// @match        https://monkeywrenchdb.org/editmode/yubsync-tutorial.php*
// @match        https://www.monkeywrenchdb.org/editmode/yubsync.php*
// @match        https://www.monkeywrenchdb.org/editmode/yubsync-tutorial.php*
// @match        http://localhost/*yubsync.php*
// @match        http://localhost/*yubsync-tutorial.php*
// @match        http://127.0.0.1/*yubsync.php*
// @match        http://127.0.0.1/*yubsync-tutorial.php*
// @run-at       document-start
// @grant        none
// ==/UserScript==

(function () {
    'use strict';

    const MAX_RATE = 4;
    const MIN_RATE = 0.1;
    const ALLOWED_YT_ORIGINS = new Set([
        'https://www.youtube.com',
        'https://www.youtube-nocookie.com',
    ]);

    function isAllowedParentOrigin(origin) {
        if (!origin || typeof origin !== 'string') return false;
        try {
            const url = new URL(origin);
            if (url.origin !== origin) return false;
            if (url.protocol === 'https:' && (url.hostname === 'monkeywrenchdb.org' || url.hostname === 'www.monkeywrenchdb.org')) {
                return true;
            }
            if ((url.protocol === 'http:' || url.protocol === 'https:') && (url.hostname === 'localhost' || url.hostname === '127.0.0.1')) {
                return true;
            }
        } catch (_e) {}
        return false;
    }

    function clampRate(value) {
        const num = Number(value);
        if (!Number.isFinite(num)) return null;
        return Math.round(Math.max(MIN_RATE, Math.min(MAX_RATE, num)) * 100) / 100;
    }

    function buildRates(maxRate) {
        const rates = [];
        const baseMax = Math.min(maxRate, 2);
        for (let r = 0.1; r <= baseMax + 0.001; r += 0.05) {
            rates.push(Math.round(r * 100) / 100);
        }
        if (maxRate > 2) {
            for (let r = 2.25; r <= maxRate + 0.001; r += 0.25) {
                rates.push(Math.round(r * 100) / 100);
            }
        }
        return rates;
    }

    function clockNow() {
        return typeof performance !== 'undefined' && typeof performance.now === 'function'
            ? performance.now()
            : Date.now();
    }

    // -------------------------------------------------------------------------
    // Mode 1: Inside the YouTube embed iframe (sets HTML5 <video>.playbackRate
    // and streams exact <video>.currentTime back when speed > 2x)
    // -------------------------------------------------------------------------
    function runYouTubeEmbed() {
        if (window.top === window.self) return;

        let parentOrigin = '';
        try {
            const paramOrigin = new URLSearchParams(location.search).get('origin');
            if (isAllowedParentOrigin(paramOrigin)) parentOrigin = paramOrigin;
        } catch (_e) {}
        if (!parentOrigin && document.referrer) {
            try {
                const refOrigin = new URL(document.referrer).origin;
                if (isAllowedParentOrigin(refOrigin)) parentOrigin = refOrigin;
            } catch (_e) {}
        }

        let desiredRate = null;
        let enforce = false;
        let applyWindowStart = 0;
        let appliesInWindow = 0;
        let clockTimer = null;
        const boundVideos = new WeakSet();

        function announceReady() {
            if (!parentOrigin) return;
            try {
                window.parent.postMessage({ type: 'mw-yubsync-speed-ready', maxRate: MAX_RATE }, parentOrigin);
            } catch (_e) {}
        }

        function postClock(video) {
            if (!parentOrigin || !enforce || !video) return;
            const ct = Number(video.currentTime);
            const pr = Number(video.playbackRate);
            if (!Number.isFinite(ct) || ct < 0 || !Number.isFinite(pr) || pr <= 0) return;
            try {
                window.parent.postMessage({
                    type: 'mw-yubsync-clock',
                    currentTime: ct,
                    playbackRate: pr,
                    playing: !video.paused && !video.ended && video.readyState >= 3,
                }, parentOrigin);
            } catch (_e) {}
        }

        function syncClockTimer() {
            const video = document.querySelector('video');
            const needTimer = enforce && video && !video.paused && !video.ended;
            if (needTimer && !clockTimer) {
                clockTimer = setInterval(() => {
                    const current = document.querySelector('video');
                    if (!enforce || !current || current.paused || current.ended) {
                        clearInterval(clockTimer);
                        clockTimer = null;
                        if (current && enforce) postClock(current);
                        return;
                    }
                    applyRate(current, false);
                    postClock(current);
                }, 100);
            } else if (!needTimer && clockTimer) {
                clearInterval(clockTimer);
                clockTimer = null;
            }
        }

        function applyRate(video, force) {
            if (!video || desiredRate == null) return;
            if (!force && !enforce) return;
            if (Math.abs(video.playbackRate - desiredRate) <= 0.005) return;
            const now = Date.now();
            if (now - applyWindowStart > 1000) {
                applyWindowStart = now;
                appliesInWindow = 0;
            }
            if (++appliesInWindow > 25) return;
            try {
                video.playbackRate = desiredRate;
            } catch (_e) {}
        }

        function applyToAllVideos(force) {
            const videos = document.querySelectorAll('video');
            for (const video of videos) {
                bindVideo(video);
                applyRate(video, force);
                if (enforce) postClock(video);
            }
            syncClockTimer();
        }

        function bindVideo(video) {
            if (!video || boundVideos.has(video)) return;
            boundVideos.add(video);
            const onMediaEvent = () => {
                if (enforce) {
                    applyRate(video, false);
                    postClock(video);
                }
                syncClockTimer();
            };
            for (const evt of [
                'ratechange', 'play', 'playing', 'pause', 'waiting', 'stalled',
                'loadedmetadata', 'canplay', 'seeked', 'durationchange', 'timeupdate', 'ended',
            ]) {
                video.addEventListener(evt, onMediaEvent, true);
            }
            if (enforce) {
                applyRate(video, false);
                postClock(video);
                syncClockTimer();
            }
        }

        window.addEventListener('message', (event) => {
            if (event.source !== window.parent) return;
            if (!isAllowedParentOrigin(event.origin)) return;
            const data = event.data;
            if (!data || typeof data !== 'object') return;
            parentOrigin = event.origin;

            if (data.type === 'mw-yubsync-speed-ping') {
                announceReady();
                return;
            }
            if (data.type === 'mw-yubsync-set-rate') {
                const rate = clampRate(data.rate);
                if (rate == null) return;
                desiredRate = rate;
                enforce = rate > 2;
                applyWindowStart = 0;
                appliesInWindow = 0;
                applyToAllVideos(true);
            }
        });

        function startObserver() {
            applyToAllVideos(false);
            if (!document.documentElement || typeof MutationObserver === 'undefined') return;
            const observer = new MutationObserver(() => {
                const videos = document.querySelectorAll('video');
                for (const video of videos) bindVideo(video);
            });
            observer.observe(document.documentElement, { childList: true, subtree: true });
            announceReady();
        }

        announceReady();
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', startObserver, { once: true });
        } else {
            startObserver();
        }
    }

    // -------------------------------------------------------------------------
    // Mode 2: Fallback top-frame shim for YubSync before native bridge deploys
    // -------------------------------------------------------------------------
    function runYubSyncFallback() {
        function init() {
            if (window.__mwYubSyncNativeSpeedBridge) return;
            if (typeof window.setSpeed$$module$synpdf !== 'function') return;

            let bridgeOrigin = '';
            let bridgeClock = null;
            const wrappedPlayers = new WeakSet();

            function getIframe() {
                const elmed = window.elmed$$module$synpdf;
                if (elmed && typeof elmed.getIframe === 'function') return elmed.getIframe();
                const yb = window.ybplayer$$module$synpdf;
                if (yb && typeof yb.getIframe === 'function') return yb.getIframe();
                const el = document.getElementById('vidyub');
                return el && el.tagName === 'IFRAME' ? el : null;
            }

            function getIframeOrigin(iframe) {
                try {
                    const origin = iframe && iframe.src ? new URL(iframe.src, location.href).origin : '';
                    return ALLOWED_YT_ORIGINS.has(origin) ? origin : '';
                } catch (_e) {
                    return '';
                }
            }

            function pingIframe() {
                const iframe = getIframe();
                const origin = getIframeOrigin(iframe);
                if (!iframe || !iframe.contentWindow || !origin) return;
                try {
                    iframe.contentWindow.postMessage({ type: 'mw-yubsync-speed-ping' }, origin);
                } catch (_e) {}
            }

            function postRate(rate) {
                const iframe = getIframe();
                const origin = bridgeOrigin || getIframeOrigin(iframe);
                if (!iframe || !iframe.contentWindow || !origin) return;
                try {
                    iframe.contentWindow.postMessage({ type: 'mw-yubsync-set-rate', rate }, origin);
                } catch (_e) {}
            }

            function wrapPlayerClock(player) {
                if (!player || wrappedPlayers.has(player) || typeof player.getCurrentTime !== 'function') return;
                wrappedPlayers.add(player);
                const origGetCurrentTime = player.getCurrentTime.bind(player);
                player.getCurrentTime = function patchedGetCurrentTime() {
                    const opt = window.opt$$module$synpdf;
                    if (bridgeClock && bridgeOrigin && opt && opt.speed > 2) {
                        const ageMs = clockNow() - bridgeClock.receivedAt;
                        if (ageMs >= 0 && ageMs < 1000) {
                            return bridgeClock.currentTime + (bridgeClock.playing ? (ageMs / 1000) * bridgeClock.playbackRate : 0);
                        }
                    }
                    return origGetCurrentTime();
                };
                if (typeof player.seekTo === 'function') {
                    const origSeekTo = player.seekTo.bind(player);
                    player.seekTo = function patchedSeekTo() {
                        bridgeClock = null;
                        return origSeekTo.apply(null, arguments);
                    };
                }
                if (typeof player.cueVideoById === 'function') {
                    const origCue = player.cueVideoById.bind(player);
                    player.cueVideoById = function patchedCue() {
                        bridgeClock = null;
                        return origCue.apply(null, arguments);
                    };
                }
            }

            const speedForm = document.getElementById('spdlbl');
            if (speedForm) {
                speedForm.addEventListener('submit', (event) => {
                    event.preventDefault();
                    window.setSpeed$$module$synpdf(2);
                    const speedInput = document.getElementById('speed');
                    if (speedInput) speedInput.blur();
                });
            }

            window.setSpeed$$module$synpdf = function patchedSetSpeed(action) {
                const opt = window.opt$$module$synpdf;
                const rates = window.pbrates$$module$synpdf;
                const speedInput = document.getElementById('speed');
                if (!opt || !Array.isArray(rates) || !rates.length) return;

                if (action == 2 && speedInput) {
                    const parsed = parseFloat(speedInput.value);
                    if (!Number.isFinite(parsed)) {
                        action = 0;
                    } else {
                        const diff = parsed - opt.speed;
                        if (diff === 0) action = 0;
                        else if (Math.abs(diff) <= 0.06) action = diff > 0 ? 1 : -1;
                        else {
                            opt.speed = parsed;
                            action = 0;
                        }
                    }
                }
                const nearest = rates
                    .map((r, i) => ({ x: Math.abs(r - opt.speed), i }))
                    .sort((x, y) => x.x - y.x)[0].i;
                if (action == -1 && nearest > 0) opt.speed = rates[nearest - 1];
                if (action == 1 && nearest < rates.length - 1) opt.speed = rates[nearest + 1];
                if (action == 0) opt.speed = rates[nearest];
                if (speedInput) speedInput.value = opt.speed.toFixed(2);

                const elmed = window.elmed$$module$synpdf;
                const isYouTube = !!window.yubchk$$module$synpdf;
                if (elmed && !isYouTube) {
                    elmed.playbackRate = opt.speed;
                }
                if (elmed && isYouTube) {
                    wrapPlayerClock(elmed);
                    if (opt.speed > 2 && bridgeOrigin) {
                        postRate(opt.speed);
                    } else {
                        if (bridgeOrigin) postRate(opt.speed);
                        elmed.setPlaybackRate(opt.speed);
                    }
                }
            };

            window.addEventListener('message', (event) => {
                const data = event.data;
                if (!data || typeof data !== 'object') return;
                if (data.type !== 'mw-yubsync-speed-ready' && data.type !== 'mw-yubsync-clock') return;
                if (!ALLOWED_YT_ORIGINS.has(event.origin)) return;
                const iframe = getIframe();
                if (!iframe || !iframe.contentWindow || event.source !== iframe.contentWindow) return;

                if (data.type === 'mw-yubsync-clock') {
                    const ct = Number(data.currentTime);
                    const pr = Number(data.playbackRate);
                    if (Number.isFinite(ct) && ct >= 0 && Number.isFinite(pr) && pr > 0) {
                        bridgeClock = {
                            currentTime: ct,
                            playbackRate: pr,
                            playing: !!data.playing,
                            receivedAt: clockNow(),
                        };
                    }
                    return;
                }

                const maxRate = Math.max(2, Math.min(MAX_RATE, Number(data.maxRate) || 2));
                bridgeOrigin = event.origin;
                window.pbrates$$module$synpdf = buildRates(maxRate);
                const speedInput = document.getElementById('speed');
                if (speedInput) {
                    speedInput.max = maxRate.toFixed(1);
                    speedInput.title = `0.1 <= float <= ${maxRate.toFixed(1)}`;
                }
                if (window.elmed$$module$synpdf && window.yubchk$$module$synpdf) {
                    wrapPlayerClock(window.elmed$$module$synpdf);
                }
                if (window.opt$$module$synpdf && window.yubchk$$module$synpdf && window.elmed$$module$synpdf && window.opt$$module$synpdf.speed > 2) {
                    postRate(window.opt$$module$synpdf.speed);
                }
            });

            const wrapper = document.getElementById('player-wrapper') || document.body;
            if (wrapper && typeof MutationObserver !== 'undefined') {
                const observer = new MutationObserver(() => pingIframe());
                observer.observe(wrapper, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });
            }
            pingIframe();
        }

        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', init, { once: true });
        } else {
            init();
        }
    }

    if (ALLOWED_YT_ORIGINS.has(location.origin) && location.pathname.startsWith('/embed')) {
        runYouTubeEmbed();
    } else if (isAllowedParentOrigin(location.origin)) {
        runYubSyncFallback();
    }
})();
