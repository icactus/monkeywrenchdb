/**
 * onnx-runtime-helpers.js — Shared ONNX Runtime Web session lifecycle,
 * idle-release, URL resolution, and batch-execution helpers for Edit Mode CNNs.
 */
(function (global) {
    'use strict';

    function resolveAbsoluteUrl(url) {
        if (!url || typeof url !== 'string') return url;
        try {
            if (global.location && global.location.href) {
                return new URL(url, global.location.href).href;
            }
        } catch (_e) { /* ignore */ }
        return url;
    }

    function createSessionManager(options) {
        options = options || {};
        var getConfig = options.getConfig || function () { return null; };
        var logPrefix = options.logPrefix || 'OnnxRuntime';
        var onRelease = typeof options.onRelease === 'function' ? options.onRelease : null;
        var states = [];
        var lifecycle = { generation: 0, activeCalls: 0, idleTimer: null };

        function clearIdleTimer() {
            if (lifecycle.idleTimer) {
                if (typeof clearTimeout === 'function') clearTimeout(lifecycle.idleTimer);
                lifecycle.idleTimer = null;
            }
        }

        function createState() {
            var state = { promise: null, session: null, meta: null, failed: false };
            states.push(state);
            return state;
        }

        function releaseState(state) {
            var sess = state.session;
            state.session = null;
            state.promise = null;
            state.failed = false;
            if (sess && typeof sess.release === 'function') {
                try { Promise.resolve(sess.release()).catch(function () {}); } catch (_e) { /* ignore */ }
            }
        }

        function hasActiveSession() {
            for (var i = 0; i < states.length; i++) {
                if (states[i].session) return true;
            }
            return false;
        }

        function release() {
            clearIdleTimer();
            lifecycle.generation++;
            for (var i = 0; i < states.length; i++) {
                releaseState(states[i]);
            }
            if (onRelease) onRelease();
        }

        function scheduleIdleRelease(delayMs) {
            clearIdleTimer();
            if (typeof setTimeout !== 'function') return;
            lifecycle.idleTimer = setTimeout(function () {
                lifecycle.idleTimer = null;
                if (lifecycle.activeCalls === 0) release();
            }, delayMs != null ? delayMs : 30000);
        }

        async function loadSession(state, modelUrl, metaUrl, label) {
            clearIdleTimer();
            if (state.session) return state;
            if (!modelUrl || !global.ort || !global.ort.InferenceSession) return null;
            if (!state.promise) {
                var initGen = lifecycle.generation;
                state.failed = false;
                state.promise = (async function () {
                    var cfg = getConfig() || {};
                    try {
                        if (global.ort.env && global.ort.env.wasm) {
                            if (cfg.wasmRoot && !global.ort.env.wasm.wasmPaths) {
                                global.ort.env.wasm.wasmPaths = resolveAbsoluteUrl(cfg.wasmRoot);
                            }
                            if (!global.ort.env.wasm.numThreads) {
                                global.ort.env.wasm.numThreads = 1;
                            }
                        }
                        var absModel = resolveAbsoluteUrl(modelUrl);
                        var modelSource = absModel;
                        var metaPromise = state.meta
                            ? Promise.resolve(state.meta)
                            : (metaUrl
                                ? fetch(resolveAbsoluteUrl(metaUrl)).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; })
                                : Promise.resolve(null));
                        if (typeof fetch === 'function') {
                            try {
                                var resp = await fetch(absModel);
                                if (resp && resp.ok) modelSource = new Uint8Array(await resp.arrayBuffer());
                            } catch (_fe) { /* let ORT fetch */ }
                        }
                        if (initGen !== lifecycle.generation) return null;
                        var results = await Promise.all([
                            global.ort.InferenceSession.create(modelSource, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' }),
                            metaPromise
                        ]);
                        if (initGen !== lifecycle.generation) {
                            if (results[0] && typeof results[0].release === 'function') {
                                try { Promise.resolve(results[0].release()).catch(function () {}); } catch (_e) { /* ignore */ }
                            }
                            return null;
                        }
                        state.session = results[0];
                        state.meta = results[1];
                        if (lifecycle.activeCalls === 0) scheduleIdleRelease();
                        return state;
                    } catch (err) {
                        if (initGen === lifecycle.generation) {
                            state.failed = true;
                            state.promise = null;
                        }
                        console.warn('[' + logPrefix + '] ' + label + ' init failed:', err && err.message ? err.message : err);
                        return null;
                    }
                })();
            }
            return state.promise;
        }

        async function runBatch(state, modelUrl, metaUrl, label, flatArr, dims) {
            lifecycle.activeCalls++;
            clearIdleTimer();
            try {
                var loaded = await loadSession(state, modelUrl, metaUrl, label);
                if (!loaded || !loaded.session) return null;
                var sess = loaded.session;
                var inName = sess.inputNames[0];
                var outName = sess.outputNames[0];
                var inTensor = new global.ort.Tensor('float32', flatArr, dims);
                var outMap = null;
                try {
                    var feeds = {};
                    feeds[inName] = inTensor;
                    outMap = await sess.run(feeds, [outName]);
                    return new Float32Array(outMap[outName].data);
                } finally {
                    if (inTensor && typeof inTensor.dispose === 'function') { try { inTensor.dispose(); } catch (_e) {} }
                    if (outMap && outMap[outName] && typeof outMap[outName].dispose === 'function') { try { outMap[outName].dispose(); } catch (_e) {} }
                }
            } finally {
                lifecycle.activeCalls = Math.max(0, lifecycle.activeCalls - 1);
                if (lifecycle.activeCalls === 0 && hasActiveSession()) {
                    scheduleIdleRelease();
                }
            }
        }

        return {
            createState: createState,
            loadSession: loadSession,
            runBatch: runBatch,
            release: release,
            scheduleIdleRelease: scheduleIdleRelease,
            clearIdleTimer: clearIdleTimer,
            lifecycle: lifecycle
        };
    }

    var api = {
        resolveAbsoluteUrl: resolveAbsoluteUrl,
        createSessionManager: createSessionManager
    };

    global.MwOnnxHelpers = api;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
})(typeof self !== 'undefined' ? self : (typeof window !== 'undefined' ? window : globalThis));
