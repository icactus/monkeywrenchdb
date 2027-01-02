/**
 * multimeasure-rest-detect.js — Browser-side 2000-px two-stage ONNX multimeasure rest detector
 *
 * Mirrors scripts/detect_multimeasure_rests.py 1:1 using ONNX Runtime Web (ort):
 *   Stage 1 (../models/mmr-presence-cnn.onnx): 64x96 measure crop -> P(is_multimeasure_rest)
 *     (falls back to staff-interior geometry rules if presence model is unavailable)
 *   Stage 2 (../models/rest-digit-cnn.onnx): 28x28 11-class digit reader with touching
 *     2-digit splitting + 3x3 morph-close retry for broken antique strokes -> bar count
 *
 * Auto-fills high-confidence restSplitXs (p >= 0.85) and attaches compact
 * reviewSignals[s].mmr entries for Exception Review (including TACET / unreadable
 * multimeasure rests and alternate digit hypotheses for piece-math matching).
 */
(function (global) {
    'use strict';

    var PRESENCE_TRIGGER = 0.40;
    var PRESENCE_TACET_PROB = 0.65;
    var AUTO_APPLY_PROB = 0.85;
    var SUGGEST_PROB = 0.50;
    var REVIEW_BELOW_PROB = 0.96;

    var PRESENCE_H = 64;
    var PRESENCE_W = 96;
    var PRESENCE_ABOVE_SP = 3.6;
    var PRESENCE_BELOW_SP = 1.4;

    var digitSessionState = { promise: null, session: null, inputName: null, outputName: null, failed: false };
    var presenceSessionState = { promise: null, session: null, inputName: null, outputName: null, failed: false };
    var mmrWorkerPoolState = { promise: null, pool: null, failed: false };
    var mmrLifecycle = { generation: 0, activeCalls: 0, idleTimer: null };

    function clearIdleTimer() {
        if (mmrLifecycle.idleTimer) {
            if (typeof clearTimeout === 'function') clearTimeout(mmrLifecycle.idleTimer);
            mmrLifecycle.idleTimer = null;
        }
    }

    function releaseSessionState(state) {
        var sess = state.session;
        state.session = null;
        state.promise = null;
        state.inputName = null;
        state.outputName = null;
        state.failed = false;
        if (sess && typeof sess.release === 'function') {
            try { Promise.resolve(sess.release()).catch(function () {}); } catch (_e) { /* ignore */ }
        }
    }

    function release() {
        clearIdleTimer();
        mmrLifecycle.generation++;
        var pool = mmrWorkerPoolState.pool;
        mmrWorkerPoolState.pool = null;
        mmrWorkerPoolState.promise = null;
        if (pool && typeof pool.destroy === 'function') {
            try { pool.destroy(); } catch (_e) { /* ignore */ }
        }
        releaseSessionState(digitSessionState);
        releaseSessionState(presenceSessionState);
        _rsHtmp = new Float32Array(0);
        _rsIx0 = new Int32Array(0);
        _rsIx1 = new Int32Array(0);
        _rsSx0 = new Float64Array(0);
        _rsSx1 = new Float64Array(0);
        _rsInvWx = new Float64Array(0);
        _cropPatchBuf = new Uint8Array(0);
        _refineProfBuf = new Float32Array(0);
    }

    function scheduleIdleRelease(delayMs) {
        clearIdleTimer();
        if (typeof setTimeout !== 'function') return;
        mmrLifecycle.idleTimer = setTimeout(function () {
            mmrLifecycle.idleTimer = null;
            if (mmrLifecycle.activeCalls === 0) release();
        }, delayMs != null ? delayMs : 30000);
    }

    function resolveAbsoluteUrl(url) {
        if (!url || typeof url !== 'string') return url;
        try {
            if (global.location && global.location.href) {
                return new URL(url, global.location.href).href;
            }
        } catch (_err) { /* ignore */ }
        return url;
    }

    function getConfig() {
        return global.RestDigitCnnOnnxConfig || null;
    }

    function isAvailable() {
        var cfg = getConfig();
        return !!(cfg && cfg.enabled && cfg.modelUrl && global.ort && global.ort.InferenceSession);
    }

    function isPresenceAvailable() {
        var cfg = getConfig();
        return !!(isAvailable() && cfg.presenceModelUrl);
    }

    async function createCachedSession(state, modelUrl, label) {
        clearIdleTimer();
        if (state.session) return state.session;
        if (state.failed) return null;
        if (!modelUrl || !global.ort || !global.ort.InferenceSession) return null;
        if (!state.promise) {
            var initGen = mmrLifecycle.generation;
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
                    var modelSource = resolveAbsoluteUrl(modelUrl);
                    if (typeof fetch === 'function') {
                        try {
                            var resp = await fetch(modelSource);
                            if (resp && resp.ok) {
                                modelSource = new Uint8Array(await resp.arrayBuffer());
                            }
                        } catch (_fetchErr) { /* let ORT load URL directly */ }
                    }
                    if (initGen !== mmrLifecycle.generation) return null;
                    var session = await global.ort.InferenceSession.create(modelSource, {
                        executionProviders: ['wasm'],
                        graphOptimizationLevel: 'all'
                    });
                    if (initGen !== mmrLifecycle.generation) {
                        if (typeof session.release === 'function') {
                            try { Promise.resolve(session.release()).catch(function () {}); } catch (_e) { /* ignore */ }
                        }
                        return null;
                    }
                    state.session = session;
                    state.inputName = (session.inputNames && session.inputNames[0]) || 'input';
                    state.outputName = (session.outputNames && session.outputNames[0]) || null;
                    if (mmrLifecycle.activeCalls === 0) scheduleIdleRelease();
                    return session;
                } catch (err) {
                    if (initGen === mmrLifecycle.generation) {
                        state.failed = true;
                    }
                    console.warn('[MultimeasureRestDetect] ' + label + ' ONNX init failed:', err && err.message ? err.message : err);
                    return null;
                }
            })();
        }
        return state.promise;
    }

    async function getSession() {
        var cfg = getConfig();
        return createCachedSession(digitSessionState, cfg && cfg.modelUrl, 'digit');
    }

    async function getPresenceSession() {
        var cfg = getConfig();
        return createCachedSession(presenceSessionState, cfg && cfg.presenceModelUrl, 'presence');
    }

    async function getMmrWorkerPool() {
        clearIdleTimer();
        if (mmrWorkerPoolState.pool) return mmrWorkerPoolState.pool;
        if (mmrWorkerPoolState.failed) return null;
        if (typeof Worker !== 'function' || typeof Blob !== 'function' || typeof URL !== 'function' || typeof URL.createObjectURL !== 'function') {
            return null;
        }
        var cfg = getConfig();
        if (!cfg || !cfg.enabled || cfg.useWorkerPool === false || !cfg.wasmRoot || !cfg.presenceModelUrl) {
            return null;
        }
        if (!mmrWorkerPoolState.promise) {
            var initGen = mmrLifecycle.generation;
            mmrWorkerPoolState.promise = (async function () {
                var destroyAll = null;
                try {
                    var hc = (global.navigator && Number(global.navigator.hardwareConcurrency)) || 4;
                    var requestedWorkers = Number(cfg.wasmWorkers);
                    var workerCount = (isFinite(requestedWorkers) && requestedWorkers > 0)
                        ? Math.floor(requestedWorkers)
                        : Math.max(1, Math.min(4, Math.ceil(hc / 2)));
                    var wasmRootUrl = resolveAbsoluteUrl(cfg.wasmRoot);
                    var ortUrl = resolveAbsoluteUrl(cfg.ortWasmScriptUrl || (wasmRootUrl + 'ort.wasm.min.js'));
                    var presUrl = resolveAbsoluteUrl(cfg.presenceModelUrl);
                    var digUrl = cfg.modelUrl ? resolveAbsoluteUrl(cfg.modelUrl) : null;

                    var fetches = [fetch(presUrl)];
                    fetches.push(digUrl ? fetch(digUrl) : Promise.resolve(null));
                    fetches.push(fetch(wasmRootUrl + 'ort-wasm-simd-threaded.wasm').catch(function () { return null; }));
                    var resps = await Promise.all(fetches);
                    if (initGen !== mmrLifecycle.generation) return null;
                    if (!resps[0] || !resps[0].ok) throw new Error('Failed to fetch presence model');
                    var presBytes = await resps[0].arrayBuffer();
                    var digBytes = (resps[1] && resps[1].ok) ? await resps[1].arrayBuffer() : null;
                    var wasmBytes = (resps[2] && resps[2].ok) ? await resps[2].arrayBuffer() : null;
                    if (initGen !== mmrLifecycle.generation) return null;

                    var workerSrc = [
                        'self.onmessage = async function (event) {',
                        '  var msg = event.data;',
                        '  try {',
                        '    if (msg.type === "init") {',
                        '      importScripts(msg.ortUrl);',
                        '      if (self.ort && self.ort.env && self.ort.env.wasm) {',
                        '        self.ort.env.wasm.wasmPaths = msg.wasmRoot;',
                        '        self.ort.env.wasm.numThreads = 1;',
                        '        if (msg.wasmBuffer) self.ort.env.wasm.wasmBinary = new Uint8Array(msg.wasmBuffer);',
                        '      }',
                        '      self._pres = await self.ort.InferenceSession.create(new Uint8Array(msg.presBuffer), { executionProviders: ["wasm"], graphOptimizationLevel: "all" });',
                        '      self._presIn = self._pres.inputNames[0]; self._presOut = self._pres.outputNames[0];',
                        '      if (msg.digBuffer) {',
                        '        self._dig = await self.ort.InferenceSession.create(new Uint8Array(msg.digBuffer), { executionProviders: ["wasm"], graphOptimizationLevel: "all" });',
                        '        self._digIn = self._dig.inputNames[0]; self._digOut = self._dig.outputNames[0];',
                        '      }',
                        '      self.postMessage({ type: "ready" });',
                        '      return;',
                        '    }',
                        '    if (msg.type === "run") {',
                        '      var sess = msg.kind === "digit" ? self._dig : self._pres;',
                        '      var inName = msg.kind === "digit" ? self._digIn : self._presIn;',
                        '      var outName = msg.kind === "digit" ? self._digOut : self._presOut;',
                        '      var data = new Float32Array(msg.buffer);',
                        '      var tensor = new self.ort.Tensor("float32", data, msg.dims);',
                        '      var outMap = null;',
                        '      try {',
                        '        var feeds = {}; feeds[inName] = tensor;',
                        '        outMap = await sess.run(feeds, [outName]);',
                        '        var outData = outMap[outName].data;',
                        '        var result = new Float32Array(outData.length); result.set(outData);',
                        '        self.postMessage({ type: "result", id: msg.id, buffer: result.buffer }, [result.buffer]);',
                        '      } finally {',
                        '        if (tensor && typeof tensor.dispose === "function") { try { tensor.dispose(); } catch (_e) {} }',
                        '        if (outMap && outMap[outName] && typeof outMap[outName].dispose === "function") { try { outMap[outName].dispose(); } catch (_e) {} }',
                        '      }',
                        '    }',
                        '  } catch (err) {',
                        '    self.postMessage({ type: "error", id: msg && msg.id, message: err && err.message ? err.message : String(err) });',
                        '  }',
                        '};'
                    ].join('\n');

                    var blobUrl = URL.createObjectURL(new Blob([workerSrc], { type: 'text/javascript' }));
                    var workers = [], idle = [], queue = [], nextJobId = 1, destroyed = false;
                    destroyAll = function () {
                        if (destroyed) return;
                        destroyed = true;
                        for (var i = 0; i < workers.length; i++) {
                            var activeJob = workers[i].currentJob;
                            workers[i].currentJob = null;
                            if (activeJob) {
                                try { activeJob.reject(new Error('MMR pool destroyed')); } catch (_e) {}
                            }
                            try { workers[i].worker.terminate(); } catch (_e) {}
                        }
                        while (queue.length) {
                            var pendingJob = queue.shift();
                            try { pendingJob.reject(new Error('MMR pool destroyed')); } catch (_e) {}
                        }
                        workers = []; idle = [];
                        try { URL.revokeObjectURL(blobUrl); } catch (_e) {}
                    };
                    function pump() {
                        while (!destroyed && idle.length && queue.length) {
                            var pickedIdx = -1;
                            for (var qi = 0; qi < queue.length; qi++) {
                                if (queue[qi].kind !== 'digit') { pickedIdx = qi; break; }
                                if (idle.some(function (s) { return s.hasDigit; })) { pickedIdx = qi; break; }
                            }
                            if (pickedIdx < 0) break;
                            var job = queue.splice(pickedIdx, 1)[0];
                            var slotIdx = job.kind === 'digit'
                                ? idle.findIndex(function (s) { return s.hasDigit; })
                                : 0;
                            var slot = idle.splice(slotIdx, 1)[0];
                            slot.currentJob = job;
                            slot.worker.postMessage({
                                type: 'run', id: job.id, kind: job.kind, dims: job.dims, buffer: job.buffer
                            }, [job.buffer]);
                        }
                    }

                    var initPromises = [];
                    for (var w = 0; w < workerCount; w++) {
                        initPromises.push(new Promise(function (resolve, reject) {
                            var worker = new Worker(blobUrl);
                            var hasDigit = (w === 0 && !!digBytes);
                            var slot = { worker: worker, currentJob: null, hasDigit: hasDigit };
                            var initialized = false;
                            workers.push(slot);
                            worker.onerror = function (ev) {
                                var err = new Error(ev && ev.message ? ev.message : 'MMR worker error');
                                if (!initialized) reject(err);
                                else if (slot.currentJob) { var fj = slot.currentJob; slot.currentJob = null; fj.reject(err); }
                            };
                            worker.onmessage = function (ev) {
                                var msg = ev.data;
                                if (!initialized) {
                                    if (msg && msg.type === 'ready') { initialized = true; idle.push(slot); resolve(slot); }
                                    else reject(new Error(msg && msg.message ? msg.message : 'MMR worker init failed'));
                                    return;
                                }
                                var job = slot.currentJob; slot.currentJob = null;
                                if (!destroyed) idle.push(slot);
                                if (job) {
                                    if (msg && msg.type === 'result') job.resolve(new Float32Array(msg.buffer));
                                    else job.reject(new Error(msg && msg.message ? msg.message : 'MMR inference failed'));
                                }
                                pump();
                            };
                            var pBuf = (w === workerCount - 1) ? presBytes : presBytes.slice(0);
                            var transfers = [pBuf];
                            var dBuf = hasDigit ? digBytes : null;
                            if (dBuf) transfers.push(dBuf);
                            var wBuf = wasmBytes ? ((w === workerCount - 1) ? wasmBytes : wasmBytes.slice(0)) : null;
                            if (wBuf) transfers.push(wBuf);
                            worker.postMessage({
                                type: 'init', ortUrl: ortUrl, wasmRoot: wasmRootUrl,
                                presBuffer: pBuf, digBuffer: dBuf, wasmBuffer: wBuf
                            }, transfers);
                        }));
                    }
                    await Promise.all(initPromises);
                    if (initGen !== mmrLifecycle.generation) {
                        destroyAll();
                        return null;
                    }
                    mmrWorkerPoolState.pool = {
                        workerCount: workerCount,
                        hasDigit: !!digBytes,
                        runChunk: function (kind, floatArr, dims) {
                            clearIdleTimer();
                            return new Promise(function (resolve, reject) {
                                if (destroyed) { reject(new Error('MMR pool destroyed')); return; }
                                queue.push({ id: nextJobId++, kind: kind, dims: dims, buffer: floatArr.buffer, resolve: resolve, reject: reject });
                                pump();
                            });
                        },
                        destroy: destroyAll
                    };
                    if (mmrLifecycle.activeCalls === 0) scheduleIdleRelease();
                    return mmrWorkerPoolState.pool;
                } catch (err) {
                    if (destroyAll) {
                        try { destroyAll(); } catch (_e) {}
                    }
                    if (initGen === mmrLifecycle.generation) {
                        mmrWorkerPoolState.promise = null;
                        mmrWorkerPoolState.failed = true;
                    }
                    console.warn('[MultimeasureRestDetect] Worker pool unavailable, using main-thread session:', err && err.message ? err.message : err);
                    return null;
                }
            })();
        }
        return mmrWorkerPoolState.promise;
    }

    async function predictPresenceOnnx(crops) {
        var n = crops.length;
        if (!n) return new Float32Array(0);
        mmrLifecycle.activeCalls++;
        clearIdleTimer();
        try {
            var cropSize = PRESENCE_H * PRESENCE_W;
            var pool = await getMmrWorkerPool();
            if (pool) {
                var chunkCount = (pool.workerCount > 1 && n >= 16) ? Math.min(pool.workerCount, Math.ceil(n / 16)) : 1;
                if (chunkCount === 1) {
                    var single = new Float32Array(n * cropSize);
                    for (var s = 0; s < n; s++) single.set(crops[s], s * cropSize);
                    return await pool.runChunk('presence', single, [n, PRESENCE_H, PRESENCE_W, 1]);
                }
                var promises = [], base = Math.floor(n / chunkCount), rem = n % chunkCount, off = 0;
                for (var c = 0; c < chunkCount; c++) {
                    var len = base + (c < rem ? 1 : 0);
                    var chunk = new Float32Array(len * cropSize);
                    for (var p = 0; p < len; p++) chunk.set(crops[off + p], p * cropSize);
                    off += len;
                    promises.push(pool.runChunk('presence', chunk, [len, PRESENCE_H, PRESENCE_W, 1]));
                }
                var outs = await Promise.all(promises);
                var merged = new Float32Array(n);
                var wIdx = 0;
                for (var o = 0; o < outs.length; o++) {
                    merged.set(outs[o], wIdx);
                    wIdx += outs[o].length;
                }
                return merged;
            }
            var session = await getPresenceSession();
            if (!session) return null;
            var batch = new Float32Array(n * cropSize);
            for (var i = 0; i < n; i++) {
                batch.set(crops[i], i * cropSize);
            }
            var tensor = new global.ort.Tensor('float32', batch, [n, PRESENCE_H, PRESENCE_W, 1]);
            var outTensor = null;
            try {
                var feeds = {};
                feeds[presenceSessionState.inputName] = tensor;
                var outMap = await session.run(feeds);
                outTensor = presenceSessionState.outputName && outMap[presenceSessionState.outputName]
                    ? outMap[presenceSessionState.outputName]
                    : outMap[Object.keys(outMap)[0]];
                return new Float32Array(outTensor.data);
            } finally {
                if (tensor && typeof tensor.dispose === 'function') { try { tensor.dispose(); } catch (_e) {} }
                if (outTensor && typeof outTensor.dispose === 'function') { try { outTensor.dispose(); } catch (_e) {} }
            }
        } finally {
            mmrLifecycle.activeCalls = Math.max(0, mmrLifecycle.activeCalls - 1);
            if (mmrLifecycle.activeCalls === 0 && (mmrWorkerPoolState.pool || presenceSessionState.session || digitSessionState.session)) {
                scheduleIdleRelease();
            }
        }
    }

    async function predictBlobsOnnx(blobs) {
        var n = blobs.length;
        if (!n) return [];
        mmrLifecycle.activeCalls++;
        clearIdleTimer();
        try {
            var pool = await getMmrWorkerPool();
            if (pool && pool.hasDigit) {
                var batchW = new Float32Array(n * 28 * 28);
                for (var iw = 0; iw < n; iw++) batchW.set(blobs[iw], iw * 784);
                var dataW = await pool.runChunk('digit', batchW, [n, 28, 28, 1]);
                var rowsW = new Array(n);
                for (var rw = 0; rw < n; rw++) rowsW[rw] = dataW.subarray(rw * 11, (rw + 1) * 11);
                return rowsW;
            }
            var session = await getSession();
            if (!session) return null;
            var batch = new Float32Array(n * 28 * 28);
            for (var i = 0; i < n; i++) {
                batch.set(blobs[i], i * 784);
            }
            var tensor = new global.ort.Tensor('float32', batch, [n, 28, 28, 1]);
            var outTensor = null;
            var data = null;
            try {
                var feeds = {};
                feeds[digitSessionState.inputName] = tensor;
                var outMap = await session.run(feeds);
                outTensor = digitSessionState.outputName && outMap[digitSessionState.outputName]
                    ? outMap[digitSessionState.outputName]
                    : outMap[Object.keys(outMap)[0]];
                data = new Float32Array(outTensor.data);
            } finally {
                if (tensor && typeof tensor.dispose === 'function') { try { tensor.dispose(); } catch (_e) {} }
                if (outTensor && typeof outTensor.dispose === 'function') { try { outTensor.dispose(); } catch (_e) {} }
            }
            var rows = new Array(n);
            for (var r = 0; r < n; r++) {
                rows[r] = data.subarray(r * 11, (r + 1) * 11);
            }
            return rows;
        } finally {
            mmrLifecycle.activeCalls = Math.max(0, mmrLifecycle.activeCalls - 1);
            if (mmrLifecycle.activeCalls === 0 && (mmrWorkerPoolState.pool || presenceSessionState.session || digitSessionState.session)) {
                scheduleIdleRelease();
            }
        }
    }

    function rgbaToGray(rgba, width, height) {
        var total = width * height;
        var gray = new Uint8Array(total);
        for (var i = 0, p = 0; i < total; i++, p += 4) {
            gray[i] = (77 * rgba[p] + 150 * rgba[p + 1] + 29 * rgba[p + 2] + 128) >> 8;
        }
        return gray;
    }

    // Reusable scratch buffers to avoid per-measure TypedArray allocations (100+ crops/page)
    var _rsHtmp = new Float32Array(0);
    var _rsIx0 = new Int32Array(0);
    var _rsIx1 = new Int32Array(0);
    var _rsSx0 = new Float64Array(0);
    var _rsSx1 = new Float64Array(0);
    var _rsInvWx = new Float64Array(0);
    var _cropPatchBuf = new Uint8Array(0);
    var _refineProfBuf = new Float32Array(0);

    function resizeGrayRegionToFloatInk(srcGray, srcStride, offX, offY, srcW, srcH, dstW, dstH, useArea) {
        var out = new Float32Array(dstW * dstH);
        if (srcW <= 0 || srcH <= 0 || dstW <= 0 || dstH <= 0) return out;
        if (useArea) {
            // Separable 2-pass exact area interpolation: O(srcH * srcW + srcH * dstW)
            var scaleX = srcW / dstW;
            var scaleY = srcH / dstH;
            var needTmp = srcH * dstW;
            if (_rsHtmp.length < needTmp) _rsHtmp = new Float32Array(needTmp);
            if (_rsIx0.length < dstW) {
                _rsIx0 = new Int32Array(dstW);
                _rsIx1 = new Int32Array(dstW);
                _rsSx0 = new Float64Array(dstW);
                _rsSx1 = new Float64Array(dstW);
                _rsInvWx = new Float64Array(dstW);
            }
            var hTmp = _rsHtmp;
            var ix0Arr = _rsIx0;
            var ix1Arr = _rsIx1;
            var sx0Arr = _rsSx0;
            var sx1Arr = _rsSx1;
            var invWxArr = _rsInvWx;
            for (var dx = 0; dx < dstW; dx++) {
                var sx0 = dx * scaleX;
                var sx1 = (dx + 1) * scaleX;
                var ix0 = Math.floor(sx0);
                var ix1 = Math.min(srcW, Math.ceil(sx1));
                ix0Arr[dx] = ix0;
                ix1Arr[dx] = ix1;
                sx0Arr[dx] = sx0;
                sx1Arr[dx] = sx1;
                var wTot = 0;
                for (var sxW = ix0; sxW < ix1; sxW++) {
                    wTot += (sxW + 1 < sx1 ? sxW + 1 : sx1) - (sxW > sx0 ? sxW : sx0);
                }
                invWxArr[dx] = wTot > 0 ? (1.0 / wTot) : 0;
            }
            for (var sy = 0; sy < srcH; sy++) {
                var srcRow = (offY + sy) * srcStride + offX;
                var tmpRow = sy * dstW;
                for (var dx2 = 0; dx2 < dstW; dx2++) {
                    var xLo = ix0Arr[dx2];
                    var xHi = ix1Arr[dx2];
                    var f0 = sx0Arr[dx2];
                    var f1 = sx1Arr[dx2];
                    var hSum = 0.0;
                    if (xHi - xLo === 1) {
                        var wxSingle = (xLo + 1 < f1 ? xLo + 1 : f1) - (xLo > f0 ? xLo : f0);
                        hSum = srcGray[srcRow + xLo] * wxSingle;
                    } else if (xHi > xLo) {
                        var wFirst = (xLo + 1 < f1 ? xLo + 1 : f1) - (xLo > f0 ? xLo : f0);
                        hSum = srcGray[srcRow + xLo] * wFirst;
                        var xLast = xHi - 1;
                        for (var sx = xLo + 1; sx < xLast; sx++) {
                            hSum += srcGray[srcRow + sx];
                        }
                        var wLast = (xLast + 1 < f1 ? xLast + 1 : f1) - (xLast > f0 ? xLast : f0);
                        hSum += srcGray[srcRow + xLast] * wLast;
                    }
                    hTmp[tmpRow + dx2] = hSum * invWxArr[dx2];
                }
            }
            for (var dy = 0; dy < dstH; dy++) {
                var sy0 = dy * scaleY;
                var sy1 = (dy + 1) * scaleY;
                var iy0 = Math.floor(sy0);
                var iy1 = Math.min(srcH, Math.ceil(sy1));
                var wySum = 0.0;
                for (var syW = iy0; syW < iy1; syW++) {
                    wySum += (syW + 1 < sy1 ? syW + 1 : sy1) - (syW > sy0 ? syW : sy0);
                }
                var invWy = wySum > 0 ? (1.0 / wySum) : 0;
                var outRow = dy * dstW;
                for (var dx3 = 0; dx3 < dstW; dx3++) {
                    var vSum = 0.0;
                    for (var sy2 = iy0; sy2 < iy1; sy2++) {
                        var wy = (sy2 + 1 < sy1 ? sy2 + 1 : sy1) - (sy2 > sy0 ? sy2 : sy0);
                        vSum += hTmp[sy2 * dstW + dx3] * wy;
                    }
                    var val = invWy > 0 ? Math.round(vSum * invWy) : 255;
                    out[outRow + dx3] = (255.0 - val) / 255.0;
                }
            }
        } else {
            for (var by = 0; by < dstH; by++) {
                var fy = (by + 0.5) * (srcH / dstH) - 0.5;
                var yLo = Math.max(0, Math.min(srcH - 1, Math.floor(fy)));
                var yHi = Math.max(0, Math.min(srcH - 1, yLo + 1));
                var ty = Math.max(0, Math.min(1, fy - yLo));
                var rowLo = (offY + yLo) * srcStride + offX;
                var rowHi = (offY + yHi) * srcStride + offX;
                for (var bx = 0; bx < dstW; bx++) {
                    var fx = (bx + 0.5) * (srcW / dstW) - 0.5;
                    var xLo = Math.max(0, Math.min(srcW - 1, Math.floor(fx)));
                    var xHi = Math.max(0, Math.min(srcW - 1, xLo + 1));
                    var tx = Math.max(0, Math.min(1, fx - xLo));
                    var v00 = srcGray[rowLo + xLo];
                    var v01 = srcGray[rowLo + xHi];
                    var v10 = srcGray[rowHi + xLo];
                    var v11 = srcGray[rowHi + xHi];
                    var v0 = v00 + (v01 - v00) * tx;
                    var v1 = v10 + (v11 - v10) * tx;
                    var interp = Math.round(v0 + (v1 - v0) * ty);
                    out[by * dstW + bx] = (255.0 - interp) / 255.0;
                }
            }
        }
        return out;
    }

    function resizeGrayToFloatInk(srcGray, srcW, srcH, dstW, dstH, useArea) {
        return resizeGrayRegionToFloatInk(srcGray, srcW, 0, 0, srcW, srcH, dstW, dstH, useArea);
    }

    function extractPresenceCrop(gray, gw, gh, x0, x1, top, bot, sp) {
        var y0 = Math.round(top - PRESENCE_ABOVE_SP * sp);
        var y1 = Math.round(bot + PRESENCE_BELOW_SP * sp);
        var pw = x1 - x0;
        var ph = y1 - y0;
        if (pw <= 2 || ph <= 4) return null;
        var sy0 = Math.max(0, y0);
        var sy1 = Math.min(gh, y1);
        var sx0 = Math.max(0, x0);
        var sx1 = Math.min(gw, x1);
        if (sy1 <= sy0 || sx1 <= sx0) return null;

        var useArea = pw > PRESENCE_W || ph > PRESENCE_H;
        if (sy0 === y0 && sy1 === y1 && sx0 === x0 && sx1 === x1) {
            return resizeGrayRegionToFloatInk(gray, gw, x0, y0, pw, ph, PRESENCE_W, PRESENCE_H, useArea);
        }
        var need = pw * ph;
        if (_cropPatchBuf.length < need) _cropPatchBuf = new Uint8Array(need);
        var patch = _cropPatchBuf;
        patch.fill(255, 0, need);
        var copyW = sx1 - sx0;
        for (var y = sy0; y < sy1; y++) {
            var dstRow = (y - y0) * pw + (sx0 - x0);
            var srcRow = y * gw + sx0;
            patch.set(gray.subarray(srcRow, srcRow + copyW), dstRow);
        }
        return resizeGrayRegionToFloatInk(patch, pw, 0, 0, pw, ph, PRESENCE_W, PRESENCE_H, useArea);
    }

    function normalizeDigitBlob(cropGray, w, h) {
        var out = new Float32Array(28 * 28);
        if (w <= 0 || h <= 0) return out;
        var scale = 22.0 / Math.max(h, w);
        var nw = Math.max(1, Math.round(w * scale));
        var nh = Math.max(1, Math.round(h * scale));
        var y0 = Math.floor((28 - nh) / 2);
        var x0 = Math.floor((28 - nw) / 2);
        var resized = resizeGrayToFloatInk(cropGray, w, h, nw, nh, scale < 1.0);
        for (var dy = 0; dy < nh; dy++) {
            for (var dx = 0; dx < nw; dx++) {
                out[(y0 + dy) * 28 + (x0 + dx)] = resized[dy * nw + dx];
            }
        }
        return out;
    }

    function morphClose3x3(bw, w, h) {
        var dil = new Uint8Array(w * h);
        for (var y = 0; y < h; y++) {
            var yLo = y > 0 ? y - 1 : 0;
            var yHi = y + 1 < h ? y + 1 : h - 1;
            for (var x = 0; x < w; x++) {
                var xLo = x > 0 ? x - 1 : 0;
                var xHi = x + 1 < w ? x + 1 : w - 1;
                var hit = 0;
                for (var ny = yLo; ny <= yHi && !hit; ny++) {
                    var row = ny * w;
                    for (var nx = xLo; nx <= xHi; nx++) {
                        if (bw[row + nx]) { hit = 1; break; }
                    }
                }
                dil[y * w + x] = hit;
            }
        }
        var out = new Uint8Array(w * h);
        for (var y2 = 0; y2 < h; y2++) {
            var yLo2 = y2 > 0 ? y2 - 1 : 0;
            var yHi2 = y2 + 1 < h ? y2 + 1 : h - 1;
            for (var x2 = 0; x2 < w; x2++) {
                var xLo2 = x2 > 0 ? x2 - 1 : 0;
                var xHi2 = x2 + 1 < w ? x2 + 1 : w - 1;
                var all = 1;
                for (var ny2 = yLo2; ny2 <= yHi2 && all; ny2++) {
                    var row2 = ny2 * w;
                    for (var nx2 = xLo2; nx2 <= xHi2; nx2++) {
                        if (!dil[row2 + nx2]) { all = 0; break; }
                    }
                }
                out[y2 * w + x2] = all;
            }
        }
        return out;
    }

    function connectedComponents8(bw, w, h) {
        var total = w * h;
        var labels = new Int32Array(total);
        var queue = new Int32Array(total);
        var stats = [];
        var nextLabel = 0;

        for (var idx = 0; idx < total; idx++) {
            if (!bw[idx] || labels[idx]) continue;
            nextLabel++;
            labels[idx] = nextLabel;
            var head = 0;
            var tail = 0;
            queue[tail++] = idx;
            var x0 = idx % w;
            var y0 = (idx - x0) / w;
            var minX = x0, maxX = x0, minY = y0, maxY = y0, area = 0;

            while (head < tail) {
                var cur = queue[head++];
                area++;
                var cx = cur % w;
                var cy = (cur - cx) / w;
                if (cx < minX) minX = cx;
                if (cx > maxX) maxX = cx;
                if (cy < minY) minY = cy;
                if (cy > maxY) maxY = cy;

                var nyStart = cy > 0 ? cy - 1 : 0;
                var nyEnd = cy + 1 < h ? cy + 1 : h - 1;
                var nxStart = cx > 0 ? cx - 1 : 0;
                var nxEnd = cx + 1 < w ? cx + 1 : w - 1;
                for (var ny = nyStart; ny <= nyEnd; ny++) {
                    var row = ny * w;
                    for (var nx = nxStart; nx <= nxEnd; nx++) {
                        var nIdx = row + nx;
                        if (bw[nIdx] && !labels[nIdx]) {
                            labels[nIdx] = nextLabel;
                            queue[tail++] = nIdx;
                        }
                    }
                }
            }
            stats.push({
                label: nextLabel,
                x: minX,
                y: minY,
                w: maxX - minX + 1,
                h: maxY - minY + 1,
                area: area
            });
        }
        return { labels: labels, stats: stats };
    }

    // A short two-bar rest may be a solid block in the second space
    // repeated at the same x on both divisi staves. A half-space whole
    // rest, or a stem crossing the neighbouring spaces, is weak evidence.
    function hasPairedRestBlocks(gray, gw, m) {
        var sp = m.sp;
        function dark(x, y) { return gray[Math.round(y) * gw + x] < 160; }
        function blockAt(x, top) {
            return dark(x, top + 1.25 * sp) && dark(x, top + 1.5 * sp) &&
                dark(x, top + 1.75 * sp) && !dark(x, top + 0.5 * sp) && !dark(x, top + 2.5 * sp);
        }
        var run = 0;
        for (var x = m.x0 + Math.ceil(0.3 * sp); x < m.x1 - 0.3 * sp; x++) {
            if (blockAt(x, m.uTop) && blockAt(x, m.lTop)) {
                if (++run >= Math.max(2, 0.22 * sp)) return true;
            } else run = 0;
        }
        return false;
    }

    // Keep only coordinates for the optional second look. These signals never
    // participate in automatic splitting or in the normal digit classifier.
    function rememberPossibleRest(signals, m, probability) {
        var sig = signals[m.sIdx] || (signals[m.sIdx] = {});
        if (!sig.possibleRests) sig.possibleRests = [];
        sig.possibleRests.push({ x0: m.left, x1: m.right, p: Math.round(probability * 10000) / 10000 });
    }

    function staffEdges(staff) {
        if (!staff || typeof staff !== 'object' || staff.autoDivisi || staff.trainingDivisi) return null;
        var lines = staff.cs || [];
        if (lines.length !== 2 && lines.length !== 5) return null;
        var left = staff.csl || lines;
        var right = staff.csr || lines;
        if ((left.length !== 2 && left.length !== 5) || (right.length !== 2 && right.length !== 5)) return null;
        var lTop = Number(left[0]);
        var lBot = Number(left[left.length - 1]);
        var rTop = Number(right[0]);
        var rBot = Number(right[right.length - 1]);
        if (!(lBot > lTop) || !(rBot > rTop)) return null;
        return [[lTop, lBot], [rTop, rBot]];
    }

    function refineLocalStaff(gray, gw, gh, x0, x1, estTop, estBot) {
        var sp = (estBot - estTop) / 4.0;
        var spanW = x1 - x0;
        if (sp < 4 || spanW < 12) return [estTop, estBot, sp];
        var pad = Math.round(0.6 * sp);
        var y0 = Math.max(0, Math.round(estTop) - pad);
        var y1 = Math.min(gh, Math.round(estBot) + pad);
        var profLen = y1 - y0;
        if (profLen <= 0) return [estTop, estBot, sp];

        if (_refineProfBuf.length < profLen) _refineProfBuf = new Float32Array(profLen);
        var prof = _refineProfBuf;
        var invW = 1.0 / spanW;
        for (var y = y0; y < y1; y++) {
            var rowOff = y * gw;
            var dark = 0;
            for (var x = x0; x < x1; x++) {
                if (gray[rowOff + x] < 170) dark++;
            }
            prof[y - y0] = dark * invW;
        }

        var bestShift = 0.0;
        var bestScore = -1.0;
        for (var si = 0; si < 19; si++) {
            var sh = (-0.45 + (0.90 * si) / 18.0) * sp;
            var sc = 0.0;
            for (var k = 0; k < 5; k++) {
                var row = Math.round(estTop + sh + k * sp) - y0;
                if (row >= 0 && row < profLen) {
                    var lo = row > 0 ? row - 1 : 0;
                    var hi = row + 1 < profLen ? row + 1 : profLen - 1;
                    var mx = prof[lo];
                    for (var r = lo + 1; r <= hi; r++) {
                        if (prof[r] > mx) mx = prof[r];
                    }
                    sc += mx;
                }
            }
            if (sc > bestScore) {
                bestScore = sc;
                bestShift = sh;
            }
        }
        return [estTop + bestShift, estBot + bestShift, sp];
    }

    function skipSystemStartPrefix(gray, gw, gh, x0, x1, top, sp, isSysStart) {
        var scanX0 = x0;
        if (isSysStart && (x1 - x0) > Math.floor(4.0 * sp)) {
            var sp3Y0 = Math.max(0, Math.round(top + 3.22 * sp));
            var sp3Y1 = Math.min(gh, Math.max(sp3Y0 + 1, Math.round(top + 3.78 * sp)));
            var sp0Y0 = Math.max(0, Math.round(top + 0.22 * sp));
            var sp0Y1 = Math.min(gh, Math.max(sp0Y0 + 1, Math.round(top + 0.78 * sp)));
            var leftLim = x0 + Math.floor(0.62 * (x1 - x0));
            var lastIdx = -1;
            for (var cx = leftLim - 1; cx >= x0; cx--) {
                var hit = false;
                for (var y = sp3Y0; y < sp3Y1; y++) {
                    if (gray[y * gw + cx] < 160) { hit = true; break; }
                }
                if (!hit) {
                    for (var y2 = sp0Y0; y2 < sp0Y1; y2++) {
                        if (gray[y2 * gw + cx] < 160) { hit = true; break; }
                    }
                }
                if (hit) {
                    lastIdx = cx - x0;
                    break;
                }
            }
            if (lastIdx >= 0) {
                scanX0 = Math.min(x1 - Math.floor(1.4 * sp), x0 + lastIdx + Math.floor(0.30 * sp));
            }
        }
        return scanX0;
    }

    function detectInteriorSymbol(gray, gw, gh, x0, x1, top, sp, isSysStart) {
        var scanX0 = skipSystemStartPrefix(gray, gw, gh, x0, x1, top, sp, isSysStart);
        var w = x1 - scanX0;
        if (w < Math.floor(1.0 * sp)) {
            return { kind: null, scanX0: scanX0, blockXs: [] };
        }

        function bandDark(aSp, bSp) {
            var sy0 = Math.max(0, Math.round(top + aSp * sp));
            var sy1 = Math.min(gh, Math.max(sy0 + 1, Math.round(top + bSp * sp)));
            var rows = sy1 - sy0;
            var res = new Float32Array(w);
            if (rows <= 0) return res;
            var invRows = 1.0 / rows;
            for (var x = 0; x < w; x++) {
                var dark = 0;
                var px = scanX0 + x;
                for (var y = sy0; y < sy1; y++) {
                    if (gray[y * gw + px] < 165) dark++;
                }
                res[x] = dark * invRows;
            }
            return res;
        }

        var s0 = bandDark(0.24, 0.76);
        var s1 = bandDark(1.24, 1.76);
        var s2 = bandDark(2.24, 2.76);
        var s3 = bandDark(3.24, 3.76);
        var s1Bot = bandDark(1.52, 1.84);
        var below = bandDark(4.22, 4.95);

        var cntS0 = 0, cntS3 = 0, cntBelow = 0;
        for (var i = 0; i < w; i++) {
            if (s0[i] > 0.25) cntS0++;
            if (s3[i] > 0.25) cntS3++;
            if (below[i] > 0.35) cntBelow++;
        }
        var dirtyS0 = cntS0 / w;
        var dirtyS3 = cntS3 / w;
        var dirtyBelow = cntBelow / w;
        if (dirtyS0 >= 0.14 || dirtyS3 >= 0.14 || dirtyBelow >= 0.14) {
            return { kind: null, scanX0: scanX0, blockXs: [] };
        }

        var midBand = bandDark(1.74, 2.26);
        var aboveBar = bandDark(1.12, 1.48);
        var belowBar = bandDark(2.52, 2.88);
        var maxHbar = 0, curHbar = 0;
        for (var hIdx = 0; hIdx < w; hIdx++) {
            var isBar = midBand[hIdx] >= 0.78 && s0[hIdx] < 0.15 && s3[hIdx] < 0.15 &&
                aboveBar[hIdx] < 0.25 && belowBar[hIdx] < 0.25;
            if (isBar) {
                curHbar++;
                if (curHbar > maxHbar) maxHbar = curHbar;
            } else {
                curHbar = 0;
            }
        }
        if (maxHbar >= 1.25 * sp) {
            var strong = maxHbar >= 2.2 * sp && dirtyS0 < 0.08 && dirtyS3 < 0.08;
            return { kind: strong ? 'hbar_strong' : 'hbar', scanX0: scanX0, blockXs: [] };
        }

        var diagY0 = Math.max(0, Math.round(top + 1.15 * sp));
        var diagY1 = Math.min(gh, Math.max(diagY0 + 1, Math.round(top + 2.85 * sp)));
        var diagH = diagY1 - diagY0;
        if (diagH > 0) {
            var midPatch = new Uint8Array(diagH * w);
            for (var dy = 0; dy < diagH; dy++) {
                var gOff = (diagY0 + dy) * gw + scanX0;
                var pOff = dy * w;
                for (var dx = 0; dx < w; dx++) {
                    if (gray[gOff + dx] < 165) midPatch[pOff + dx] = 1;
                }
            }
            var ccDiag = connectedComponents8(midPatch, w, diagH);
            for (var ci = 0; ci < ccDiag.stats.length; ci++) {
                var st = ccDiag.stats[ci];
                var fill = st.area / Math.max(1, st.w * st.h);
                if (st.w >= 1.8 * sp && st.h >= 0.9 * sp && fill >= 0.18 && fill <= 0.65) {
                    var leftEnd = Math.floor(st.w / 3);
                    var rightStart = Math.floor((2 * st.w) / 3);
                    var lySum = 0, lyCnt = 0, rySum = 0, ryCnt = 0;
                    for (var sy = 0; sy < st.h; sy++) {
                        var mRow = (st.y + sy) * w + st.x;
                        for (var lx = 0; lx < leftEnd; lx++) {
                            if (midPatch[mRow + lx]) { lySum += sy; lyCnt++; }
                        }
                        for (var rx = rightStart; rx < st.w; rx++) {
                            if (midPatch[mRow + rx]) { rySum += sy; ryCnt++; }
                        }
                    }
                    if (lyCnt > 5 && ryCnt > 5 && Math.abs((lySum / lyCnt) - (rySum / ryCnt)) >= 0.45 * sp) {
                        return { kind: 'diag_bar', scanX0: scanX0, blockXs: [scanX0 + st.x + 0.5 * st.w] };
                    }
                }
            }
        }

        var runs = [];
        var curStart = -1;
        for (var bi = 0; bi < w; bi++) {
            var isBlk = s0[bi] < 0.20 && s3[bi] < 0.20 && (
                (s1[bi] >= 0.65 && s1Bot[bi] >= 0.60) ||
                (s1[bi] >= 0.55 && s2[bi] >= 0.65)
            );
            if (isBlk && curStart < 0) curStart = bi;
            else if (!isBlk && curStart >= 0) {
                runs.push([curStart, bi]);
                curStart = -1;
            }
        }
        if (curStart >= 0) runs.push([curStart, w]);

        var blockBars = 0;
        var blockXs = [];
        for (var ri = 0; ri < runs.length; ri++) {
            var a = runs[ri][0], b = runs[ri][1];
            var rLen = b - a;
            if (rLen >= 0.16 * sp && rLen <= 1.2 * sp) {
                blockXs.push(scanX0 + 0.5 * (a + b));
                var s2Sum = 0;
                for (var k2 = a; k2 < b; k2++) s2Sum += s2[k2];
                blockBars += (s2Sum / rLen) >= 0.55 ? 4 : 2;
            }
        }
        if (blockBars >= 2) {
            return { kind: 'block', scanX0: scanX0, blockXs: blockXs };
        }
        return { kind: null, scanX0: scanX0, blockXs: [] };
    }

    function splitTouchingBlob(subGray, bx, by, w, h) {
        var lo = Math.max(2, Math.round(0.25 * w));
        var hi = Math.min(w - 2, Math.round(0.75 * w));
        if (hi <= lo) return null;
        var bestCol = lo;
        var bestInk = Infinity;
        for (var x = lo; x < hi; x++) {
            var ink = 0;
            for (var y = 0; y < h; y++) {
                if (subGray[y * w + x] < 175) ink++;
            }
            if (ink < bestInk) {
                bestInk = ink;
                bestCol = x;
            }
        }
        var ranges = [[0, bestCol], [bestCol, w]];
        var parts = [];
        for (var r = 0; r < 2; r++) {
            var sx0 = ranges[r][0], sx1 = ranges[r][1];
            var minX = sx1, maxX = -1, minY = h, maxY = -1, cnt = 0;
            for (var py = 0; py < h; py++) {
                var row = py * w;
                for (var px = sx0; px < sx1; px++) {
                    if (subGray[row + px] < 175) {
                        cnt++;
                        if (px < minX) minX = px;
                        if (px > maxX) maxX = px;
                        if (py < minY) minY = py;
                        if (py > maxY) maxY = py;
                    }
                }
            }
            if (cnt < 4 || maxX < minX || maxY < minY) return null;
            var pw = maxX - minX + 1;
            var ph = maxY - minY + 1;
            var crop = new Uint8Array(pw * ph);
            for (var cy = 0; cy < ph; cy++) {
                var sRow = (minY + cy) * w + minX;
                var dRow = cy * pw;
                for (var cx = 0; cx < pw; cx++) {
                    crop[dRow + cx] = subGray[sRow + cx];
                }
            }
            parts.push({
                x: bx + minX,
                y: by + minY,
                w: pw,
                h: ph,
                by_bot: by + maxY + 1,
                blob: normalizeDigitBlob(crop, pw, ph)
            });
        }
        return parts;
    }

    function extractCandidateBlobs(gray, gw, gh, scanX0, x1, top, sp, blockXs, morphClose, customYRange) {
        var isGapZone = !!(customYRange && customYRange.isGapZone);
        var y0 = customYRange ? Math.max(0, Math.round(customYRange.y0)) : Math.max(0, Math.round(top - 4.2 * sp));
        var y1 = customYRange ? Math.min(gh, Math.max(y0 + 5, Math.round(customYRange.y1))) : Math.min(gh, Math.max(y0 + 5, Math.round(top - 0.08 * sp)));
        var bh = y1 - y0;
        var bwW = x1 - scanX0;
        if (bh <= 4 || bwW <= 4) {
            return { cands: [], splitPairs: [], nearTopInk: null, bwW: bwW, bh: bh, blockXs: blockXs, scanX0: scanX0, sp: sp, isGapZone: isGapZone };
        }

        var bw = new Uint8Array(bh * bwW);
        for (var y = 0; y < bh; y++) {
            var gOff = (y0 + y) * gw + scanX0;
            var bOff = y * bwW;
            for (var x = 0; x < bwW; x++) {
                if (gray[gOff + x] < 165) bw[bOff + x] = 1;
            }
        }
        if (morphClose) {
            bw = morphClose3x3(bw, bwW, bh);
        }
        var cc = connectedComponents8(bw, bwW, bh);

        var boxes = [];
        var boxLabels = {};
        for (var i = 0; i < cc.stats.length; i++) {
            var st = cc.stats[i];
            if (st.w >= 1.3 * sp && st.h >= 1.2 * sp && st.area < 0.55 * st.w * st.h) {
                var topCnt = 0, botCnt = 0;
                var topRow = st.y * bwW + st.x;
                var botRow = (st.y + st.h - 1) * bwW + st.x;
                for (var bx = 0; bx < st.w; bx++) {
                    if (cc.labels[topRow + bx] === st.label) topCnt++;
                    if (cc.labels[botRow + bx] === st.label) botCnt++;
                }
                if (topCnt / st.w > 0.6 && botCnt / st.w > 0.6) {
                    boxes.push([st.x, st.y, st.x + st.w, st.y + st.h]);
                    boxLabels[st.label] = true;
                }
            }
        }

        var clutY0 = Math.max(0, bh - Math.round(1.6 * sp));
        var clutY1 = Math.min(bh, Math.max(clutY0 + 1, bh - Math.round(0.30 * sp)));
        var nearTopInk = new Uint8Array(bwW);
        for (var cx = 0; cx < bwW; cx++) {
            for (var cy = clutY0; cy < clutY1; cy++) {
                if (bw[cy * bwW + cx]) { nearTopInk[cx] = 1; break; }
            }
        }

        var cands = [];
        var splitPairs = [];
        var nonDigitObstacles = [];
        for (var j = 0; j < cc.stats.length; j++) {
            var c = cc.stats[j];
            var inBand = isGapZone || (bh - (c.y + c.h) <= 2.2 * sp);
            var touchesEdge = (c.x <= 0 || c.x + c.w >= bwW);
            var midX = c.x + 0.5 * c.w;
            var midY = c.y + 0.5 * c.h;
            var insideBox = false;
            for (var bi = 0; bi < boxes.length; bi++) {
                var box = boxes[bi];
                if (midX >= box[0] && midX <= box[2] && midY >= box[1] && midY <= box[3]) {
                    insideBox = true;
                    break;
                }
            }
            if (insideBox) continue;

            // Keep wide merged-word chunks (e.g. morph-closed letters) and
            // edge-clipped text glyphs as non-digit neighbors so word filtering
            // does not leave an adjacent letter (like 's' -> '8') isolated.
            if (inBand && !boxLabels[c.label]) {
                var isWideWordChunk = !touchesEdge && c.w > 2.6 * sp && c.w < 0.92 * bwW &&
                    c.h >= 0.45 * sp && c.h <= 2.6 * sp && c.area >= 0.10 * sp * sp;
                var isEdgeWordGlyph = touchesEdge && c.w >= 0.30 * sp && c.w <= 4.0 * sp &&
                    c.h >= 0.45 * sp && c.h <= 2.2 * sp && c.area >= 0.10 * sp * sp;
                if (isWideWordChunk || isEdgeWordGlyph) {
                    nonDigitObstacles.push({
                        x: c.x,
                        y: c.y,
                        w: c.w,
                        h: c.h,
                        by_bot: c.y + c.h,
                        nonDigWeight: c.w > 2.6 * sp ? 2 : 1
                    });
                    continue;
                }
            }

            if (touchesEdge) continue;
            if (c.h < 0.65 * sp || c.h > 2.6 * sp || c.w < 0.15 * sp || c.w > 2.6 * sp || c.area < 0.10 * sp * sp) {
                continue;
            }
            if (!inBand) continue;

            var crop = new Uint8Array(c.w * c.h);
            for (var ry = 0; ry < c.h; ry++) {
                var srcGrayOff = (y0 + c.y + ry) * gw + scanX0 + c.x;
                var srcLblOff = (c.y + ry) * bwW + c.x;
                var dstOff = ry * c.w;
                for (var rx = 0; rx < c.w; rx++) {
                    crop[dstOff + rx] = cc.labels[srcLblOff + rx] === c.label ? gray[srcGrayOff + rx] : 255;
                }
            }
            var candIdx = cands.length;
            cands.push({
                x: c.x,
                y: c.y,
                w: c.w,
                h: c.h,
                by_bot: c.y + c.h,
                blob: normalizeDigitBlob(crop, c.w, c.h)
            });
            if (c.w >= 1.00 * c.h && c.w >= 0.90 * sp) {
                var parts = splitTouchingBlob(crop, c.x, c.y, c.w, c.h);
                if (parts) {
                    splitPairs.push({ candIdx: candIdx, parts: parts });
                }
            }
        }

        return { cands: cands, splitPairs: splitPairs, nonDigitObstacles: nonDigitObstacles, nearTopInk: nearTopInk, bwW: bwW, bh: bh, blockXs: blockXs, scanX0: scanX0, sp: sp, isGapZone: isGapZone };
    }

    function decodeSingleProb(pr) {
        var pNonDig = Number(pr[10]);
        var best1Idx = 0, best1Val = -1, best2Idx = 1, best2Val = -1, best3Idx = 2, best3Val = -1;
        for (var d = 0; d < 10; d++) {
            var v = Number(pr[d]);
            if (v > best1Val) {
                best3Idx = best2Idx; best3Val = best2Val;
                best2Idx = best1Idx; best2Val = best1Val;
                best1Idx = d; best1Val = v;
            } else if (v > best2Val) {
                best3Idx = best2Idx; best3Val = best2Val;
                best2Idx = d; best2Val = v;
            } else if (v > best3Val) {
                best3Idx = d; best3Val = v;
            }
        }
        return { pNonDig: pNonDig, top2: [[best1Idx, best1Val], [best2Idx, best2Val], [best3Idx, best3Val]] };
    }

    function decodeNumeralFromProbs(ctx, probsList, useClutterGuard) {
        var nearTopInk = ctx.nearTopInk;
        var bwW = ctx.bwW;
        var bh = ctx.bh;
        var sp = ctx.sp;
        var scanX0 = ctx.scanX0;
        var blockXs = ctx.blockXs;

        function totalClutter() {
            if (!useClutterGuard || !nearTopInk || bwW <= 0) return false;
            var sum = 0;
            for (var i = 0; i < bwW; i++) sum += nearTopInk[i];
            return (sum / Math.max(1, bwW)) > 0.35;
        }

        if (!ctx.cands.length) {
            return { hyps: [], cluttered: totalClutter() };
        }

        var splitMap = {};
        var splitBase = ctx.cands.length;
        for (var spIdx = 0; spIdx < ctx.splitPairs.length; spIdx++) {
            var pair = ctx.splitPairs[spIdx];
            splitMap[pair.candIdx] = { off: splitBase + spIdx * 2, parts: pair.parts };
        }

        var allBlobs = [];
        var hasAnyDigit = false;
        for (var i = 0; i < ctx.cands.length; i++) {
            var pr = probsList[i];
            if (!pr) continue;
            var dec = decodeSingleProb(pr);
            var unsplitScore = dec.pNonDig <= 0.65 ? (dec.top2[0][1] * (1.0 - dec.pNonDig)) : 0.0;

            var useSplit = false;
            var spEntry = splitMap[i];
            if (spEntry && probsList[spEntry.off] && probsList[spEntry.off + 1]) {
                var lDec = decodeSingleProb(probsList[spEntry.off]);
                var rDec = decodeSingleProb(probsList[spEntry.off + 1]);
                if (lDec.pNonDig <= 0.65 && rDec.pNonDig <= 0.65) {
                    var splitScore = Math.sqrt(
                        (lDec.top2[0][1] * (1.0 - lDec.pNonDig)) *
                        (rDec.top2[0][1] * (1.0 - rDec.pNonDig))
                    );
                    if (splitScore > unsplitScore && splitScore >= 0.45) {
                        useSplit = true;
                        hasAnyDigit = true;
                        var lPart = spEntry.parts[0], rPart = spEntry.parts[1];
                        allBlobs.push({ x: lPart.x, y: lPart.y, w: lPart.w, h: lPart.h, by_bot: lPart.by_bot, top2: lDec.top2, p_digit: 1.0 - lDec.pNonDig, isDigit: true });
                        allBlobs.push({ x: rPart.x, y: rPart.y, w: rPart.w, h: rPart.h, by_bot: rPart.by_bot, top2: rDec.top2, p_digit: 1.0 - rDec.pNonDig, isDigit: true });
                    }
                }
            }

            if (!useSplit) {
                var isDig = dec.pNonDig <= 0.65 && ctx.cands[i].w <= 1.75 * sp;
                if (isDig) hasAnyDigit = true;
                allBlobs.push({
                    x: ctx.cands[i].x,
                    y: ctx.cands[i].y,
                    w: ctx.cands[i].w,
                    h: ctx.cands[i].h,
                    by_bot: ctx.cands[i].by_bot,
                    top2: dec.top2,
                    p_digit: 1.0 - dec.pNonDig,
                    isDigit: isDig
                });
            }
        }

        if (!hasAnyDigit) {
            return { hyps: [], cluttered: totalClutter() };
        }

        if (Array.isArray(ctx.nonDigitObstacles) && ctx.nonDigitObstacles.length) {
            for (var oi = 0; oi < ctx.nonDigitObstacles.length; oi++) {
                var obs = ctx.nonDigitObstacles[oi];
                allBlobs.push({
                    x: obs.x,
                    y: obs.y,
                    w: obs.w,
                    h: obs.h,
                    by_bot: obs.by_bot,
                    top2: null,
                    p_digit: 0.0,
                    isDigit: false,
                    nonDigWeight: obs.nonDigWeight || 1
                });
            }
        }

        // Cluster ALL glyphs on the same baseline before filtering non-digits so vertical
        // strokes inside text words (e.g. "Wieder gemächlich." -> "111") and broken/touching
        // multi-digit parts (e.g. broken "15" overlapping by ~0.4sp) stay grouped together.
        allBlobs.sort(function (a, b) { return a.x - b.x; });
        var rawTokens = [];
        for (var bi = 0; bi < allBlobs.length; bi++) {
            var b = allBlobs[bi];
            var placed = false;
            for (var ci = 0; ci < rawTokens.length; ci++) {
                var tok = rawTokens[ci];
                var last = tok[tok.length - 1];
                var gap = b.x - (last.x + last.w);
                var minOverlapGap = -Math.max(0.2 * sp, 0.75 * Math.min(last.w, b.w));
                var maxHScale = (b.isDigit && last.isDigit) ? 1.45 : 1.75;
                if (gap >= minOverlapGap && gap <= 0.85 * sp &&
                    Math.abs(b.by_bot - last.by_bot) <= 0.45 * sp &&
                    Math.max(b.h, last.h) / Math.max(1.0, Math.min(b.h, last.h)) <= maxHScale) {
                    tok.push(b);
                    placed = true;
                    break;
                }
            }
            if (!placed) rawTokens.push([b]);
        }

        var clusters = [];
        for (var ti = 0; ti < rawTokens.length; ti++) {
            var token = rawTokens[ti];
            var digs = [];
            var nonDigCount = 0;
            for (var tj = 0; tj < token.length; tj++) {
                if (token[tj].isDigit) digs.push(token[tj]);
                else nonDigCount += (token[tj].nonDigWeight || 1);
            }
            if (!digs.length) continue;
            // Reject digits embedded inside multi-letter text words (4+ glyphs with letters, or >=50% non-digit letters)
            if (nonDigCount > 0 && (digs.length + nonDigCount >= 4 || nonDigCount >= digs.length)) {
                continue;
            }
            clusters.push(digs);
        }

        if (!clusters.length) {
            return { hyps: [], cluttered: totalClutter() };
        }

        var preferredCx = 0.50 * bwW;
        if (blockXs && blockXs.length) {
            var bSum = 0;
            for (var k = 0; k < blockXs.length; k++) bSum += blockXs[k];
            preferredCx = (bSum / blockXs.length) - scanX0;
        }

        function clusterScore(cl) {
            if (cl.length > 3) return -1e9;
            var cx = 0.5 * (cl[0].x + cl[cl.length - 1].x + cl[cl.length - 1].w);
            var pSum = 0, dSum = 0;
            for (var idx = 0; idx < cl.length; idx++) {
                pSum += cl[idx].top2[0][1] * cl[idx].p_digit;
                if (ctx.isGapZone) {
                    var cy = cl[idx].y + 0.5 * cl[idx].h;
                    dSum += Math.min(Math.abs(cy - 0.5 * bh), bh - cl[idx].by_bot);
                } else {
                    dSum += bh - cl[idx].by_bot;
                }
            }
            var meanP = pSum / cl.length;
            var distPen = Math.abs(cx - preferredCx) / Math.max(1.0, bwW);
            var meanDist = (dSum / cl.length) / Math.max(1.0, sp);
            return meanP - 0.35 * distPen - (ctx.isGapZone ? 0.05 : 0.15) * meanDist;
        }

        var bestCl = clusters[0];
        var bestSc = clusterScore(bestCl);
        for (var cs = 1; cs < clusters.length; cs++) {
            var sc = clusterScore(clusters[cs]);
            if (sc > bestSc) {
                bestSc = sc;
                bestCl = clusters[cs];
            }
        }

        if (useClutterGuard && nearTopInk) {
            var clX0 = Math.max(0, bestCl[0].x - Math.floor(0.4 * sp));
            var clX1 = Math.min(bwW, bestCl[bestCl.length - 1].x + bestCl[bestCl.length - 1].w + Math.floor(0.4 * sp));
            var clutterSum = 0;
            for (var cx2 = 0; cx2 < bwW; cx2++) {
                if (cx2 >= clX0 && cx2 < clX1) continue;
                clutterSum += nearTopInk[cx2];
            }
            var outsideCols = Math.max(1, bwW - (clX1 - clX0));
            if (clutterSum / outsideCols > 0.35) {
                return { hyps: [], cluttered: true };
            }
        }

        var hyps = [[0, 1.0]];
        for (var hi = 0; hi < bestCl.length; hi++) {
            var nextHyps = [];
            var top2 = bestCl[hi].top2;
            for (var pIdx = 0; pIdx < hyps.length; pIdx++) {
                for (var tIdx = 0; tIdx < top2.length; tIdx++) {
                    nextHyps.push([hyps[pIdx][0] * 10 + top2[tIdx][0], hyps[pIdx][1] * top2[tIdx][1]]);
                }
            }
            nextHyps.sort(function (a, b) { return b[1] - a[1]; });
            hyps = nextHyps.slice(0, 4);
        }

        var nd = bestCl.length;
        var valid = [];
        for (var vi = 0; vi < hyps.length && valid.length < 4; vi++) {
            var val = hyps[vi][0];
            if (val >= 2 && val <= 299) {
                valid.push([val, Math.pow(hyps[vi][1], 1.0 / nd)]);
            }
        }
        var meanH = 0;
        for (var bhIdx = 0; bhIdx < bestCl.length; bhIdx++) meanH += bestCl[bhIdx].h;
        meanH = bestCl.length ? (meanH / bestCl.length) : 0;
        return { hyps: valid, cluttered: false, meanH: meanH };
    }

    function pushCtxBlobs(candCtx, targetBlobs) {
        var start = targetBlobs.length;
        for (var ci = 0; ci < candCtx.cands.length; ci++) {
            targetBlobs.push(candCtx.cands[ci].blob);
        }
        for (var si = 0; si < candCtx.splitPairs.length; si++) {
            targetBlobs.push(candCtx.splitPairs[si].parts[0].blob);
            targetBlobs.push(candCtx.splitPairs[si].parts[1].blob);
        }
        return { start: start, count: targetBlobs.length - start };
    }

    function suppressConsecutiveCounters(systemDetections) {
        var n = systemDetections.length;
        if (n < 3) return systemDetections;
        var drop = {};
        for (var i = 0; i < n - 2; i++) {
            var a = systemDetections[i];
            var b = systemDetections[i + 1];
            var c = systemDetections[i + 2];
            if (a.bar_idx + 1 === b.bar_idx && b.bar_idx + 1 === c.bar_idx &&
                a.count >= 2 && b.count === a.count + 1 && c.count === b.count + 1 &&
                a.kind === 'block' && b.kind === 'block' && c.kind === 'block') {
                drop[i] = drop[i + 1] = drop[i + 2] = true;
            }
        }
        return systemDetections.filter(function (_item, idx) { return !drop[idx]; });
    }

    function applyRestSplitsToSystem(staff, bars, x0, x1, count) {
        if (count < 2) return;
        var step = (x1 - x0) / count;
        var existing = {};
        for (var i = 0; i < bars.length; i++) {
            existing[Math.round(Math.abs(bars[i]) * 10) / 10] = true;
        }
        if (!Array.isArray(staff.restSplitXs)) staff.restSplitXs = [];
        for (var k = 1; k < count; k++) {
            var coord = Math.round((x0 + k * step) * 10) / 10;
            if (!existing[coord]) {
                bars.push(coord);
                staff.restSplitXs.push(coord);
                existing[coord] = true;
            }
        }
        bars.sort(function (a, b) { return Math.abs(a) - Math.abs(b); });
    }

    function collectAltHyps(hyps, primaryCount, probScale, extraAlts) {
        var byCount = {};
        if (Array.isArray(hyps)) {
            for (var i = 0; i < hyps.length; i++) {
                var c = Math.round(hyps[i][0]);
                var rawP = hyps[i][1];
                if (c < 2 || c === primaryCount || rawP < 0.015) continue;
                var sp = Math.round(probScale * rawP * 10000) / 10000;
                if (sp > 0 && (!byCount[c] || sp > byCount[c])) byCount[c] = sp;
            }
        }
        if (Array.isArray(extraAlts)) {
            for (var j = 0; j < extraAlts.length; j++) {
                var ec = Math.round(extraAlts[j][0]);
                var ep = extraAlts[j][1];
                if (ec < 2 || ec === primaryCount || ep < 0.01) continue;
                if (!byCount[ec] || ep > byCount[ec]) byCount[ec] = ep;
            }
        }
        var list = Object.keys(byCount).map(function (k) { return [Number(k), byCount[k]]; });
        list.sort(function (a, b) { return b[1] - a[1]; });
        return list.length ? list.slice(0, 3) : null;
    }

    function fuseTwoZoneDivisiHyps(hypsA, hypsB, pPres) {
        var hasA = hypsA && hypsA.length && hypsA[0][1] >= SUGGEST_PROB;
        var hasB = hypsB && hypsB.length && hypsB[0][1] >= SUGGEST_PROB;
        if (hasA && hasB) {
            var cA = Math.round(hypsA[0][0]), pA = hypsA[0][1];
            var cB = Math.round(hypsB[0][0]), pB = hypsB[0][1];
            if (cA === cB) {
                var boosted = 1.0 - (1.0 - pA) * (1.0 - pB);
                var altAgree = (hypsA.length > 1 && hypsA[1][1] >= 0.10) ? [Math.round(hypsA[1][0]), Math.round(pPres * hypsA[1][1] * 10000) / 10000] : null;
                var altsAgree = collectAltHyps(hypsA, cA, pPres, collectAltHyps(hypsB, cA, pPres));
                return { count: cA, p: Math.round(pPres * boosted * 10000) / 10000, kind: 'cnn', alt: altAgree, alts: altsAgree };
            }
            // Disagreement between above-upper and in-between gap: pick stronger, cap below auto-apply for review
            if (pA >= pB) {
                var altFromB = [cB, Math.round(pPres * pB * 10000) / 10000];
                return { count: cA, p: Math.round(Math.min(0.80, pPres * pA) * 10000) / 10000, kind: 'cnn', alt: altFromB, alts: collectAltHyps(hypsA, cA, pPres, [altFromB]) };
            }
            var altFromA = [cA, Math.round(pPres * pA * 10000) / 10000];
            return { count: cB, p: Math.round(Math.min(0.80, pPres * pB) * 10000) / 10000, kind: 'cnn', alt: altFromA, alts: collectAltHyps(hypsB, cB, pPres, [altFromA]) };
        }
        var chosen = hasB ? hypsB : (hasA ? hypsA : null);
        if (chosen) {
            var chosenCount = Math.round(chosen[0][0]);
            var altOne = (chosen.length > 1 && chosen[1][1] >= 0.10)
                ? [Math.round(chosen[1][0]), Math.round(pPres * chosen[1][1] * 10000) / 10000]
                : null;
            return {
                count: chosenCount,
                p: Math.round(pPres * chosen[0][1] * 10000) / 10000,
                kind: 'cnn',
                alt: altOne,
                alts: collectAltHyps(chosen, chosenCount, pPres)
            };
        }
        if (pPres >= PRESENCE_TACET_PROB) {
            return { count: 0, p: Math.round(pPres * 10000) / 10000, kind: 'tacet', alt: null, alts: null };
        }
        return null;
    }

    async function detectTwoStaffDivisiMmr(gray, gw, gh, pageData, scale, predictFn, options) {
        var divisiMod = global.SynpdfDivisiCnn;
        var hasCustomDivPres = typeof options.divisiPresencePredictFn === 'function';
        var canDivPres = hasCustomDivPres || !!(divisiMod && typeof divisiMod.isMmrAvailable === 'function' && divisiMod.isMmrAvailable());
        if (!canDivPres || !divisiMod || typeof divisiMod.extractDivisiMmrCrop !== 'function') return;

        var cxs = pageData.cxs;
        var bxs = pageData.bxs;
        var signals = pageData.reviewSignals;
        var autoApply = options.autoApply !== false;
        var divPresFn = hasCustomDivPres ? options.divisiPresencePredictFn : divisiMod.predictMmrPresenceAsync;

        var measures = [];
        var crops = [];
        for (var sIdx = 0; sIdx < cxs.length; sIdx++) {
            var staff = cxs[sIdx];
            var bars = bxs[sIdx];
            if (!staff || !staff.autoDivisi || !Array.isArray(staff.autoDivisi.staves)) continue;
            // Read the top two playing staves once, even when a smaller cue
            // sits above them. Rest splits belong to the shared timeline.
            var first = staff.autoDivisi.hasCue ? 1 : 0;
            var playing = staff.autoDivisi.staves.length - first;
            if (playing < 2 || playing > 4) continue;
            if (!Array.isArray(bars) || bars.length < 2 || !staff.xs) continue;

            var memScale = (staff.autoDivisi.width > 0) ? (gw / staff.autoDivisi.width) : scale;
            var rawU = staff.autoDivisi.staves[first], rawL = staff.autoDivisi.staves[first + 1];
            var gU = divisiMod.staffGeomFromSystem(rawU);
            var gL = divisiMod.staffGeomFromSystem(rawL);
            if (!gU || !gL) continue;
            var upper = { x1: gU.x1 * memScale, x2: gU.x2 * memScale, ltop: gU.ltop * memScale, rtop: gU.rtop * memScale, lbot: gU.lbot * memScale, rbot: gU.rbot * memScale };
            var lower = { x1: gL.x1 * memScale, x2: gL.x2 * memScale, ltop: gL.ltop * memScale, rtop: gL.rtop * memScale, lbot: gL.lbot * memScale, rbot: gL.rbot * memScale };
            var xStart = Number(staff.xs.x1);
            var origBars = bars.slice();

            for (var bIdx = 0; bIdx < origBars.length - 1; bIdx++) {
                var leftRaw = origBars[bIdx], rightRaw = origBars[bIdx + 1];
                if (leftRaw < 0 || rightRaw < 0) continue;
                var left = Number(leftRaw), right = Number(rightRaw);
                if (right - left < 4) continue;
                var xm = 0.5 * (left + right) * scale;
                var uAt = divisiMod.interpStaffAtX(upper, xm);
                var lAt = divisiMod.interpStaffAtX(lower, xm);
                var sp0 = 0.5 * (uAt.sp + lAt.sp);
                var inset = Math.max(2, Math.round(0.15 * sp0));
                var x0 = Math.max(0, Math.round(left * scale) + inset);
                var x1 = Math.min(gw, Math.round(right * scale) - inset);
                if (x1 - x0 < Math.max(6, Math.floor(0.8 * sp0))) continue;

                var crop = divisiMod.extractDivisiMmrCrop(gray, gw, gh, x0, x1, upper, lower);
                if (!crop) continue;
                measures.push({
                    sIdx: sIdx,
                    edges: [[upper.ltop / scale, upper.lbot / scale], [upper.rtop / scale, upper.rbot / scale]],
                    barIdx: bIdx,
                    left: left,
                    right: right,
                    x0: x0,
                    x1: x1,
                    uTop: uAt.top,
                    uBot: uAt.bot,
                    lTop: lAt.top,
                    lBot: lAt.bot,
                    sp: sp0,
                    isSysStart: Math.abs(left - xStart) < 2.0
                });
                crops.push(crop);
            }
        }
        if (!measures.length) return;

        var presProbs = await divPresFn(crops);
        if (!presProbs) return;

        var flagged = [];
        var digitBlobs1 = [];
        for (var mi = 0; mi < measures.length; mi++) {
            var pPres = Number(presProbs[mi]);
            if (pPres < PRESENCE_TRIGGER) {
                if (pPres >= 0.15 || (pPres >= 0.02 && hasPairedRestBlocks(gray, gw, measures[mi]))) {
                    rememberPossibleRest(signals, measures[mi], pPres);
                }
                continue;
            }
            var m = measures[mi];
            var scanX0 = skipSystemStartPrefix(gray, gw, gh, m.x0, m.x1, m.uTop, m.sp, m.isSysStart);
            var ctxA = extractCandidateBlobs(gray, gw, gh, scanX0, m.x1, m.uTop, m.sp, [], false);
            var spanA = pushCtxBlobs(ctxA, digitBlobs1);
            var gapRange = { y0: m.uBot + 0.08 * m.sp, y1: m.lTop - 0.08 * m.sp, isGapZone: true };
            var ctxB = extractCandidateBlobs(gray, gw, gh, scanX0, m.x1, m.lTop, m.sp, [], false, gapRange);
            var spanB = pushCtxBlobs(ctxB, digitBlobs1);
            flagged.push({
                m: m, pPres: pPres, scanX0: scanX0, gapRange: gapRange,
                belowRange: { y0: m.lBot + 0.08 * m.sp, y1: m.lBot + 4.0 * m.sp, isGapZone: true },
                ctxA: ctxA, spanA: spanA, ctxB: ctxB, spanB: spanB,
                hypsA: [], hypsB: [], hypsBelow: []
            });
        }
        if (!flagged.length) return;

        var probs1 = digitBlobs1.length ? await predictFn(digitBlobs1) : [];
        if (digitBlobs1.length && !probs1) return;

        var retryItems = [];
        var digitBlobs2 = [];
        for (var fi = 0; fi < flagged.length; fi++) {
            var fl = flagged[fi];
            var slA = fl.spanA.count ? probs1.slice(fl.spanA.start, fl.spanA.start + fl.spanA.count) : [];
            var slB = fl.spanB.count ? probs1.slice(fl.spanB.start, fl.spanB.start + fl.spanB.count) : [];
            fl.hypsA = decodeNumeralFromProbs(fl.ctxA, slA, false).hyps;
            fl.hypsB = decodeNumeralFromProbs(fl.ctxB, slB, false).hyps;
            var okA = fl.hypsA.length && fl.hypsA[0][1] >= SUGGEST_PROB;
            var okB = fl.hypsB.length && fl.hypsB[0][1] >= SUGGEST_PROB;
            if (!okA && !okB) {
                var rA = extractCandidateBlobs(gray, gw, gh, fl.scanX0, fl.m.x1, fl.m.uTop, fl.m.sp, [], true);
                var rB = extractCandidateBlobs(gray, gw, gh, fl.scanX0, fl.m.x1, fl.m.lTop, fl.m.sp, [], true, fl.gapRange);
                var rC = extractCandidateBlobs(gray, gw, gh, fl.scanX0, fl.m.x1, fl.m.lBot, fl.m.sp, [], false, fl.belowRange);
                var rsA = pushCtxBlobs(rA, digitBlobs2);
                var rsB = pushCtxBlobs(rB, digitBlobs2);
                var rsC = pushCtxBlobs(rC, digitBlobs2);
                if (rsA.count || rsB.count || rsC.count) {
                    retryItems.push({ fl: fl, ctxA: rA, spanA: rsA, ctxB: rB, spanB: rsB, ctxC: rC, spanC: rsC });
                }
            }
        }
        if (retryItems.length && digitBlobs2.length) {
            var probs2 = await predictFn(digitBlobs2);
            if (probs2) {
                for (var ri = 0; ri < retryItems.length; ri++) {
                    var rIt = retryItems[ri];
                    if (rIt.spanA.count) {
                        var decA2 = decodeNumeralFromProbs(rIt.ctxA, probs2.slice(rIt.spanA.start, rIt.spanA.start + rIt.spanA.count), false);
                        if (decA2.hyps.length && (!rIt.fl.hypsA.length || decA2.hyps[0][1] > rIt.fl.hypsA[0][1])) rIt.fl.hypsA = decA2.hyps;
                    }
                    if (rIt.spanB.count) {
                        var decB2 = decodeNumeralFromProbs(rIt.ctxB, probs2.slice(rIt.spanB.start, rIt.spanB.start + rIt.spanB.count), false);
                        if (decB2.hyps.length && (!rIt.fl.hypsB.length || decB2.hyps[0][1] > rIt.fl.hypsB[0][1])) rIt.fl.hypsB = decB2.hyps;
                    }
                    if (rIt.spanC.count) {
                        var decC2 = decodeNumeralFromProbs(rIt.ctxC, probs2.slice(rIt.spanC.start, rIt.spanC.start + rIt.spanC.count), false);
                        if (decC2.hyps.length && (!rIt.fl.hypsBelow.length || decC2.hyps[0][1] > rIt.fl.hypsBelow[0][1])) rIt.fl.hypsBelow = decC2.hyps;
                    }
                }
            }
        }

        var bySystem = {};
        for (var fi2 = 0; fi2 < flagged.length; fi2++) {
            var item = flagged[fi2];
            var fused = fuseTwoZoneDivisiHyps(item.hypsA, item.hypsB, item.pPres);
            if ((!fused || fused.kind === 'tacet') && item.hypsBelow.length && item.hypsBelow[0][1] >= SUGGEST_PROB) {
                var bCount = Math.round(item.hypsBelow[0][0]);
                var bProb = Math.min(0.92, Math.round(item.pPres * item.hypsBelow[0][1] * 10000) / 10000);
                var bAlt = item.hypsBelow.length > 1 && item.hypsBelow[1][1] >= 0.10
                    ? [Math.round(item.hypsBelow[1][0]), Math.round(item.pPres * item.hypsBelow[1][1] * 10000) / 10000]
                    : null;
                fused = { count: bCount, p: bProb, kind: 'cnn', alt: bAlt, alts: collectAltHyps(item.hypsBelow, bCount, item.pPres) };
            }
            if (!fused) {
                if (item.pPres >= 0.15) rememberPossibleRest(signals, item.m, item.pPres);
                continue;
            }
            if (!bySystem[item.m.sIdx]) bySystem[item.m.sIdx] = { edges: item.m.edges, dets: [] };
            bySystem[item.m.sIdx].dets.push({
                bar_idx: item.m.barIdx,
                x0: Math.round(item.m.left * 10) / 10,
                x1: Math.round(item.m.right * 10) / 10,
                count: fused.count,
                p: fused.p,
                kind: fused.kind,
                alt: fused.alt,
                alts: fused.alts
            });
        }
        commitSystemDetections(pageData, cxs, bxs, signals, bySystem, autoApply, false);
    }

    function commitSystemDetections(pageData, cxs, bxs, signals, bySystem, autoApply, useCounterVeto) {
        var systemKeys = Object.keys(bySystem);
        for (var sk = 0; sk < systemKeys.length; sk++) {
            var sysIdx = Number(systemKeys[sk]);
            var group = bySystem[sysIdx];
            var dets = useCounterVeto ? suppressConsecutiveCounters(group.dets) : group.dets;
            if (!dets.length) continue;

            var mmrEntries = [];
            for (var di = 0; di < dets.length; di++) {
                var dItem = dets[di];
                var auto = !!(autoApply && dItem.count >= 2 && dItem.p >= AUTO_APPLY_PROB);
                if (auto) {
                    applyRestSplitsToSystem(cxs[sysIdx], bxs[sysIdx], dItem.x0, dItem.x1, dItem.count);
                }
                var entry = {
                    x0: dItem.x0,
                    x1: dItem.x1,
                    c: dItem.count,
                    p: dItem.p,
                    k: dItem.kind,
                    auto: auto ? 1 : 0
                };
                if (dItem.alt) entry.alt = dItem.alt;
                if (dItem.alts && dItem.alts.length) entry.alts = dItem.alts;
                mmrEntries.push(entry);
            }

            if (!signals[sysIdx]) {
                signals[sysIdx] = {
                    t: 0.534,
                    sp: Math.round(((group.edges[0][1] - group.edges[0][0]) / 4.0) * 100) / 100,
                    gap: 0,
                    trim: 0,
                    divisi: 0,
                    acc: [],
                    rej: [],
                    nms: []
                };
            }
            signals[sysIdx].mmr = mmrEntries;
        }
        return pageData;
    }

    /**
     * Detect multimeasure rests on one scanned page.
     *
     * @param {ImageData|{gray:Uint8Array,width:number,height:number}|{pixelData,width,height,stride}} imageSource
     * @param {object} pageData - { cxs, bxs, reviewSignals }
     * @param {number} metricWidth - coordinate space width (e.g. 2000)
     * @param {object} [options] - { autoApply?: boolean, predictFn?: fn, presencePredictFn?: fn }
     */
    async function detectPage(imageSource, pageData, metricWidth, options) {
        options = options || {};
        var autoApply = options.autoApply !== false;
        var predictFn = typeof options.predictFn === 'function' ? options.predictFn : predictBlobsOnnx;
        var hasCustomPresence = typeof options.presencePredictFn === 'function';
        var usePresenceCnn = hasCustomPresence || (!options.predictFn && isPresenceAvailable());
        var presencePredictFn = hasCustomPresence ? options.presencePredictFn : predictPresenceOnnx;

        if (!pageData || !Array.isArray(pageData.cxs) || !Array.isArray(pageData.bxs) ||
            !pageData.cxs.length || pageData.cxs.length !== pageData.bxs.length) {
            return pageData;
        }

        var gw, gh, gray;
        if (imageSource && imageSource.gray instanceof Uint8Array) {
            gray = imageSource.gray;
            gw = imageSource.width;
            gh = imageSource.height;
        } else if (imageSource && (imageSource.data || imageSource.pixelData) && imageSource.width) {
            var rgba = imageSource.data || imageSource.pixelData;
            gw = imageSource.width;
            gh = imageSource.height || Math.floor(rgba.length / (imageSource.stride || (gw * 4)));
            gray = rgbaToGray(rgba, gw, gh);
        } else {
            return pageData;
        }

        if (!options.predictFn && !isAvailable()) {
            return pageData;
        }

        var scale = gw / Math.max(1, Number(metricWidth) || gw);
        var cxs = pageData.cxs;
        var bxs = pageData.bxs;
        var signals = Array.isArray(pageData.reviewSignals) && pageData.reviewSignals.length === cxs.length
            ? pageData.reviewSignals
            : new Array(cxs.length).fill(null);
        pageData.reviewSignals = signals;

        for (var si = 0; si < cxs.length; si++) {
            var signal = signals[si];
            if (signal) {
                delete signal.possibleRests;
            }
        }

        // Two-stage ONNX path: Stage 1 (64x96 presence CNN) -> Stage 2 (28x28 digit CNN + morph-close retry)
        if (usePresenceCnn) {
            var measures = [];
            var crops = [];
            for (var sIdx = 0; sIdx < cxs.length; sIdx++) {
                var staff = cxs[sIdx];
                var bars = bxs[sIdx];
                var edges = staffEdges(staff);
                if (!edges || !Array.isArray(bars) || bars.length < 2 || !staff.xs) continue;

                var xStart = Number(staff.xs.x1);
                var xEnd = Number(staff.xs.x2);
                var origBars = bars.slice();

                for (var bIdx = 0; bIdx < origBars.length - 1; bIdx++) {
                    var leftRaw = origBars[bIdx];
                    var rightRaw = origBars[bIdx + 1];
                    if (leftRaw < 0 || rightRaw < 0) continue;
                    var left = Number(leftRaw);
                    var right = Number(rightRaw);
                    if (right - left < 4) continue;

                    var r = Math.max(0, Math.min(1, (0.5 * (left + right) - xStart) / Math.max(1.0, xEnd - xStart)));
                    var estTop = ((1.0 - r) * edges[0][0] + r * edges[1][0]) * scale;
                    var estBot = ((1.0 - r) * edges[0][1] + r * edges[1][1]) * scale;
                    var sp0 = (estBot - estTop) / 4.0;
                    var inset = Math.max(2, Math.round(0.15 * sp0));
                    var x0 = Math.max(0, Math.round(left * scale) + inset);
                    var x1 = Math.min(gw, Math.round(right * scale) - inset);
                    if (x1 - x0 < Math.max(6, Math.floor(0.8 * sp0))) continue;

                    var refined = refineLocalStaff(gray, gw, gh, x0, x1, estTop, estBot);
                    var top = refined[0], bot = refined[1], sp = refined[2];
                    var crop = extractPresenceCrop(gray, gw, gh, x0, x1, top, bot, sp);
                    if (!crop) continue;

                    measures.push({
                        sIdx: sIdx,
                        edges: edges,
                        barIdx: bIdx,
                        left: left,
                        right: right,
                        x0: x0,
                        x1: x1,
                        top: top,
                        bot: bot,
                        sp: sp,
                        isSysStart: Math.abs(left - xStart) < 2.0
                    });
                    crops.push(crop);
                }
            }

            if (measures.length) {
                var presProbs = await presencePredictFn(crops);
                if (presProbs) {
                    var flagged = [];
                    var digitBlobs1 = [];
                    for (var mi = 0; mi < measures.length; mi++) {
                        var pPres = Number(presProbs[mi]);
                        if (pPres < PRESENCE_TRIGGER) {
                            if (pPres >= 0.15) rememberPossibleRest(signals, measures[mi], pPres);
                            continue;
                        }
                        var m = measures[mi];
                        var scanX0 = skipSystemStartPrefix(gray, gw, gh, m.x0, m.x1, m.top, m.sp, m.isSysStart);
                        var candCtx = extractCandidateBlobs(gray, gw, gh, scanX0, m.x1, m.top, m.sp, [], false);
                        var spanInfo = pushCtxBlobs(candCtx, digitBlobs1);
                        flagged.push({
                            m: m,
                            pPres: pPres,
                            scanX0: scanX0,
                            candCtx: candCtx,
                            blobStart: spanInfo.start,
                            blobCount: spanInfo.count,
                            hyps: []
                        });
                    }

                    if (!flagged.length) {
                        await detectTwoStaffDivisiMmr(gray, gw, gh, pageData, scale, predictFn, options);
                        return pageData;
                    }

                    var probs1 = digitBlobs1.length ? await predictFn(digitBlobs1) : [];
                    if (digitBlobs1.length && !probs1) return pageData;

                    // Decode pass 1; queue morph-close above retry + below-staff fallback when no clear
                    // numeral found above, and also check tight below-staff zone for competing numerals
                    // (e.g. unboxed rehearsal number above vs real rest count printed below).
                    var retryItems = [];
                    var digitBlobs2 = [];
                    for (var fi = 0; fi < flagged.length; fi++) {
                        var fItem = flagged[fi];
                        var slice1 = fItem.blobCount ? probs1.slice(fItem.blobStart, fItem.blobStart + fItem.blobCount) : [];
                        var dec1 = decodeNumeralFromProbs(fItem.candCtx, slice1, false);
                        fItem.hyps = dec1.hyps;
                        fItem.fromBelow = false;
                        fItem.belowConflict = null;
                        var staffBotY = Number.isFinite(fItem.m.bot) ? fItem.m.bot : (fItem.m.top + 4.0 * fItem.m.sp);
                        if (!(dec1.hyps.length && dec1.hyps[0][1] >= SUGGEST_PROB)) {
                            var retryCtx = extractCandidateBlobs(gray, gw, gh, fItem.scanX0, fItem.m.x1, fItem.m.top, fItem.m.sp, [], true);
                            var belowRange = { y0: staffBotY + 0.08 * fItem.m.sp, y1: staffBotY + 4.0 * fItem.m.sp, isGapZone: true };
                            var belowCtx = extractCandidateBlobs(gray, gw, gh, fItem.scanX0, fItem.m.x1, staffBotY, fItem.m.sp, [], false, belowRange);
                            var rSpan = retryCtx.cands.length ? pushCtxBlobs(retryCtx, digitBlobs2) : { start: 0, count: 0 };
                            var bSpan = belowCtx.cands.length ? pushCtxBlobs(belowCtx, digitBlobs2) : { start: 0, count: 0 };
                            if (rSpan.count || bSpan.count) {
                                retryItems.push({
                                    fItem: fItem,
                                    candCtx: retryCtx, blobStart: rSpan.start, blobCount: rSpan.count,
                                    belowCtx: belowCtx, belowStart: bSpan.start, belowCount: bSpan.count,
                                    isConflictCheck: false
                                });
                            }
                        } else {
                            var tightBelowRange = { y0: staffBotY + 0.08 * fItem.m.sp, y1: staffBotY + 2.4 * fItem.m.sp, isGapZone: true };
                            var belowCheckCtx = extractCandidateBlobs(gray, gw, gh, fItem.scanX0, fItem.m.x1, staffBotY, fItem.m.sp, [], false, tightBelowRange);
                            var hasRestSizedBelow = false;
                            for (var bc = 0; bc < belowCheckCtx.cands.length; bc++) {
                                if (belowCheckCtx.cands[bc].h >= 0.95 * fItem.m.sp) {
                                    hasRestSizedBelow = true;
                                    break;
                                }
                            }
                            if (hasRestSizedBelow) {
                                var bcSpan = pushCtxBlobs(belowCheckCtx, digitBlobs2);
                                retryItems.push({
                                    fItem: fItem,
                                    candCtx: null, blobStart: 0, blobCount: 0,
                                    belowCtx: belowCheckCtx, belowStart: bcSpan.start, belowCount: bcSpan.count,
                                    isConflictCheck: true
                                });
                            }
                        }
                    }

                    if (retryItems.length && digitBlobs2.length) {
                        var probs2 = await predictFn(digitBlobs2);
                        if (probs2) {
                            for (var ri = 0; ri < retryItems.length; ri++) {
                                var rItem = retryItems[ri];
                                if (rItem.blobCount) {
                                    var slice2 = probs2.slice(rItem.blobStart, rItem.blobStart + rItem.blobCount);
                                    var dec2 = decodeNumeralFromProbs(rItem.candCtx, slice2, false);
                                    if (dec2.hyps.length && (!rItem.fItem.hyps.length || dec2.hyps[0][1] > rItem.fItem.hyps[0][1])) {
                                        rItem.fItem.hyps = dec2.hyps;
                                        rItem.fItem.fromBelow = false;
                                    }
                                }
                                var aboveStrong = rItem.fItem.hyps.length && rItem.fItem.hyps[0][1] >= SUGGEST_PROB;
                                if (!aboveStrong && rItem.belowCount) {
                                    var sliceB = probs2.slice(rItem.belowStart, rItem.belowStart + rItem.belowCount);
                                    var decB = decodeNumeralFromProbs(rItem.belowCtx, sliceB, false);
                                    if (decB.hyps.length && decB.hyps[0][1] >= SUGGEST_PROB) {
                                        rItem.fItem.hyps = decB.hyps;
                                        rItem.fItem.fromBelow = true;
                                    }
                                } else if (aboveStrong && rItem.belowCount) {
                                    var sliceBC = probs2.slice(rItem.belowStart, rItem.belowStart + rItem.belowCount);
                                    var decBC = decodeNumeralFromProbs(rItem.belowCtx, sliceBC, false);
                                    if (decBC.hyps.length && decBC.hyps[0][1] >= 0.75 &&
                                        decBC.meanH >= 0.95 * rItem.fItem.m.sp &&
                                        Math.round(decBC.hyps[0][0]) !== Math.round(rItem.fItem.hyps[0][0])) {
                                        var aboveCount = Math.round(rItem.fItem.hyps[0][0]);
                                        var aboveProb = rItem.fItem.hyps[0][1];
                                        var belowCount = Math.round(decBC.hyps[0][0]);
                                        var belowProb = decBC.hyps[0][1];
                                        if (belowProb >= 0.90 && belowProb > aboveProb + 0.12) {
                                            rItem.fItem.hyps = decBC.hyps;
                                            rItem.fItem.fromBelow = true;
                                            rItem.fItem.belowConflict = [aboveCount, aboveProb];
                                        } else {
                                            rItem.fItem.belowConflict = [belowCount, belowProb];
                                        }
                                    }
                                }
                            }
                        }
                    }

                    var bySystemCnn = {};
                    for (var fi2 = 0; fi2 < flagged.length; fi2++) {
                        var fl = flagged[fi2];
                        var hyps = fl.hyps;
                        var det = null;
                        if (hyps.length && hyps[0][1] >= SUGGEST_PROB) {
                            var candC = hyps[0][0];
                            var combP = fl.pPres * hyps[0][1];
                            if (fl.fromBelow) combP = Math.min(combP, 0.92);
                            var extraAlts = null;
                            if (fl.belowConflict) {
                                combP = Math.min(combP, 0.88);
                                extraAlts = [[fl.belowConflict[0], Math.round(fl.pPres * fl.belowConflict[1] * 10000) / 10000]];
                            }
                            var alt = extraAlts ? extraAlts[0] : null;
                            if (!alt && hyps.length > 1 && hyps[1][1] >= 0.10) {
                                alt = [Math.round(hyps[1][0]), Math.round(fl.pPres * hyps[1][1] * 10000) / 10000];
                            }
                            var alts = collectAltHyps(hyps, Math.round(candC), fl.pPres, extraAlts);
                            det = {
                                bar_idx: fl.m.barIdx,
                                x0: Math.round(fl.m.left * 10) / 10,
                                x1: Math.round(fl.m.right * 10) / 10,
                                count: Math.round(candC),
                                p: Math.round(combP * 10000) / 10000,
                                kind: 'cnn',
                                alt: alt,
                                alts: alts
                            };
                        } else if (fl.pPres >= PRESENCE_TACET_PROB) {
                            det = {
                                bar_idx: fl.m.barIdx,
                                x0: Math.round(fl.m.left * 10) / 10,
                                x1: Math.round(fl.m.right * 10) / 10,
                                count: 0,
                                p: Math.round(fl.pPres * 10000) / 10000,
                                kind: 'tacet',
                                alt: null
                            };
                        }
                        if (det) {
                            if (!bySystemCnn[fl.m.sIdx]) bySystemCnn[fl.m.sIdx] = { edges: fl.m.edges, dets: [] };
                            bySystemCnn[fl.m.sIdx].dets.push(det);
                        } else if (fl.pPres >= 0.15) {
                            rememberPossibleRest(signals, fl.m, fl.pPres);
                        }
                    }
                    commitSystemDetections(pageData, cxs, bxs, signals, bySystemCnn, autoApply, false);
                    await detectTwoStaffDivisiMmr(gray, gw, gh, pageData, scale, predictFn, options);
                    return pageData;
                }
            }
            if (!measures.length) {
                await detectTwoStaffDivisiMmr(gray, gw, gh, pageData, scale, predictFn, options);
                return pageData;
            }
        }

        // Fallback geometry-only Stage 1 when presence ONNX is unavailable
        var pendingMeasures = [];
        var allBlobs = [];
        for (var gsIdx = 0; gsIdx < cxs.length; gsIdx++) {
            var gStaff = cxs[gsIdx];
            var gBars = bxs[gsIdx];
            var gEdges = staffEdges(gStaff);
            if (!gEdges || !Array.isArray(gBars) || gBars.length < 2 || !gStaff.xs) continue;

            var gXStart = Number(gStaff.xs.x1);
            var gXEnd = Number(gStaff.xs.x2);
            var gOrigBars = gBars.slice();

            for (var gbIdx = 0; gbIdx < gOrigBars.length - 1; gbIdx++) {
                var gLeftRaw = gOrigBars[gbIdx];
                var gRightRaw = gOrigBars[gbIdx + 1];
                if (gLeftRaw < 0 || gRightRaw < 0) continue;
                var gLeft = Number(gLeftRaw);
                var gRight = Number(gRightRaw);
                if (gRight - gLeft < 4) continue;

                var gr = Math.max(0, Math.min(1, (0.5 * (gLeft + gRight) - gXStart) / Math.max(1.0, gXEnd - gXStart)));
                var gEstTop = ((1.0 - gr) * gEdges[0][0] + gr * gEdges[1][0]) * scale;
                var gEstBot = ((1.0 - gr) * gEdges[0][1] + gr * gEdges[1][1]) * scale;
                var gSp0 = (gEstBot - gEstTop) / 4.0;
                var gInset = Math.max(4, Math.round(0.28 * gSp0));
                var gX0 = Math.max(0, Math.round(gLeft * scale) + gInset);
                var gX1 = Math.min(gw, Math.round(gRight * scale) - gInset);
                if (gX1 - gX0 < Math.floor(1.2 * gSp0)) continue;

                var gRefined = refineLocalStaff(gray, gw, gh, gX0, gX1, gEstTop, gEstBot);
                var gTop = gRefined[0], gSp = gRefined[2];
                var gIsSysStart = Math.abs(gLeft - gXStart) < 2.0;
                var sym = detectInteriorSymbol(gray, gw, gh, gX0, gX1, gTop, gSp, gIsSysStart);
                if (!sym.kind) continue;

                var gCandCtx = extractCandidateBlobs(gray, gw, gh, sym.scanX0, gX1, gTop, gSp, sym.blockXs, false);
                var gSpan = pushCtxBlobs(gCandCtx, allBlobs);
                pendingMeasures.push({
                    sIdx: gsIdx,
                    edges: gEdges,
                    barIdx: gbIdx,
                    left: gLeft,
                    right: gRight,
                    symKind: sym.kind,
                    candCtx: gCandCtx,
                    blobStart: gSpan.start,
                    blobCount: gSpan.count
                });
            }
        }

        if (!pendingMeasures.length) {
            await detectTwoStaffDivisiMmr(gray, gw, gh, pageData, scale, predictFn, options);
            return pageData;
        }
        var allProbs = allBlobs.length ? await predictFn(allBlobs) : [];
        if (allBlobs.length && !allProbs) return pageData;

        var bySystemGeo = {};
        for (var pm = 0; pm < pendingMeasures.length; pm++) {
            var item = pendingMeasures[pm];
            var sliceProbs = item.blobCount ? allProbs.slice(item.blobStart, item.blobStart + item.blobCount) : [];
            var decoded = decodeNumeralFromProbs(item.candCtx, sliceProbs, true);
            if (decoded.cluttered) continue;

            var baseKind = (item.symKind === 'hbar' || item.symKind === 'hbar_strong') ? 'hbar' : item.symKind;
            var gDet = null;
            if (decoded.hyps.length && decoded.hyps[0][1] >= SUGGEST_PROB) {
                var gCandC = decoded.hyps[0][0];
                var gCandP = decoded.hyps[0][1];
                if (baseKind === 'block' && gCandC > 12) continue;
                var gAlt = null;
                if (decoded.hyps.length > 1 && decoded.hyps[1][1] >= 0.10) {
                    gAlt = [Math.round(decoded.hyps[1][0]), Math.round(decoded.hyps[1][1] * 10000) / 10000];
                }
                var gAlts = collectAltHyps(decoded.hyps, Math.round(gCandC), 1.0);
                gDet = {
                    bar_idx: item.barIdx,
                    x0: Math.round(item.left * 10) / 10,
                    x1: Math.round(item.right * 10) / 10,
                    count: Math.round(gCandC),
                    p: Math.round(gCandP * 10000) / 10000,
                    kind: baseKind,
                    alt: gAlt,
                    alts: gAlts
                };
            } else if (item.symKind === 'hbar_strong') {
                gDet = {
                    bar_idx: item.barIdx,
                    x0: Math.round(item.left * 10) / 10,
                    x1: Math.round(item.right * 10) / 10,
                    count: 0,
                    p: 0.0,
                    kind: 'tacet',
                    alt: null
                };
            }
            if (gDet) {
                if (!bySystemGeo[item.sIdx]) bySystemGeo[item.sIdx] = { edges: item.edges, dets: [] };
                bySystemGeo[item.sIdx].dets.push(gDet);
            }
        }
        commitSystemDetections(pageData, cxs, bxs, signals, bySystemGeo, autoApply, true);
        await detectTwoStaffDivisiMmr(gray, gw, gh, pageData, scale, predictFn, options);
        return pageData;
    }

    var api = {
        PRESENCE_TRIGGER: PRESENCE_TRIGGER,
        PRESENCE_TACET_PROB: PRESENCE_TACET_PROB,
        AUTO_APPLY_PROB: AUTO_APPLY_PROB,
        SUGGEST_PROB: SUGGEST_PROB,
        REVIEW_BELOW_PROB: REVIEW_BELOW_PROB,
        isAvailable: isAvailable,
        isPresenceAvailable: isPresenceAvailable,
        loadAsync: async function () {
            var pool = await getMmrWorkerPool();
            if (pool) return pool;
            if (isPresenceAvailable()) await getPresenceSession();
            return getSession();
        },
        release: release,
        getSession: getSession,
        getPresenceSession: getPresenceSession,
        extractPresenceCrop: extractPresenceCrop,
        detectPage: detectPage,
        normalizeDigitBlob: normalizeDigitBlob,
        applyRestSplitsToSystem: applyRestSplitsToSystem,
        rgbaToGray: rgbaToGray
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
    if (global) {
        global.SynpdfMultimeasureRestDetect = api;
    }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
