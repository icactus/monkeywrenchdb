(function (global) {
    'use strict';

    function clamp(value, minValue, maxValue) {
        return Math.max(minValue, Math.min(maxValue, value));
    }

    function reluInPlace(arr) {
        for (var i = 0; i < arr.length; i++) {
            if (arr[i] < 0) arr[i] = 0;
        }
        return arr;
    }

    function sigmoid(x) {
        return 1 / (1 + Math.exp(-x));
    }

    function convSame(input, inH, inW, inC, layerData, strideY, strideX) {
        var kernelShape = layerData.kernel_shape;
        var outC = kernelShape[3];
        var kernel = layerData.kernel;
        var bias = layerData.bias;
        var sY = strideY || 1;
        var sX = strideX || 1;
        var outH = Math.ceil(inH / sY);
        var outW = Math.ceil(inW / sX);
        var output = new Float32Array(outH * outW * outC);
        var kH = kernelShape[0];
        var kW = kernelShape[1];
        var padTotalY = Math.max(0, (outH - 1) * sY + kH - inH);
        var padTotalX = Math.max(0, (outW - 1) * sX + kW - inW);
        var padY = Math.floor(padTotalY / 2);
        var padX = Math.floor(padTotalX / 2);

        for (var y = 0; y < outH; y++) {
            for (var x = 0; x < outW; x++) {
                var baseY = y * sY - padY;
                var baseX = x * sX - padX;
                for (var oc = 0; oc < outC; oc++) {
                    var sum = bias[oc];
                    for (var ky = 0; ky < kH; ky++) {
                        var iy = baseY + ky;
                        if (iy < 0 || iy >= inH) continue;
                        for (var kx = 0; kx < kW; kx++) {
                            var ix = baseX + kx;
                            if (ix < 0 || ix >= inW) continue;
                            var baseInput = ((iy * inW) + ix) * inC;
                            var baseKernel = (((ky * kW) + kx) * inC) * outC + oc;
                            for (var ic = 0; ic < inC; ic++) {
                                sum += input[baseInput + ic] * kernel[baseKernel + ic * outC];
                            }
                        }
                    }
                    output[((y * outW) + x) * outC + oc] = sum;
                }
            }
        }
        return output;
    }

    function globalMaxPool(input, inH, inW, inC) {
        var output = new Float32Array(inC);
        output.fill(-Infinity);
        for (var y = 0; y < inH; y++) {
            for (var x = 0; x < inW; x++) {
                var base = ((y * inW) + x) * inC;
                for (var c = 0; c < inC; c++) {
                    var v = input[base + c];
                    if (v > output[c]) output[c] = v;
                }
            }
        }
        return output;
    }

    function maxPool2x2(input, inH, inW, inC) {
        var outH = Math.floor(inH / 2);
        var outW = Math.floor(inW / 2);
        var output = new Float32Array(outH * outW * inC);
        for (var y = 0; y < outH; y++) {
            for (var x = 0; x < outW; x++) {
                for (var c = 0; c < inC; c++) {
                    var maxVal = -Infinity;
                    for (var dy = 0; dy < 2; dy++) {
                        for (var dx = 0; dx < 2; dx++) {
                            var iy = y * 2 + dy;
                            var ix = x * 2 + dx;
                            var val = input[((iy * inW) + ix) * inC + c];
                            if (val > maxVal) maxVal = val;
                        }
                    }
                    output[((y * outW) + x) * inC + c] = maxVal;
                }
            }
        }
        return { data: output, height: outH, width: outW, channels: inC };
    }

    function globalAveragePool(input, inH, inW, inC) {
        var output = new Float32Array(inC);
        var denom = Math.max(1, inH * inW);
        for (var y = 0; y < inH; y++) {
            for (var x = 0; x < inW; x++) {
                var base = ((y * inW) + x) * inC;
                for (var c = 0; c < inC; c++) {
                    output[c] += input[base + c];
                }
            }
        }
        for (var i = 0; i < inC; i++) output[i] /= denom;
        return output;
    }

    function dense(input, layerData, applyRelu) {
        var kernelShape = layerData.kernel_shape;
        var outUnits = kernelShape[1];
        var kernel = layerData.kernel;
        var bias = layerData.bias;
        var output = new Float32Array(outUnits);
        for (var o = 0; o < outUnits; o++) {
            var sum = bias[o];
            for (var i = 0; i < input.length; i++) {
                sum += input[i] * kernel[i * outUnits + o];
            }
            output[o] = applyRelu ? Math.max(0, sum) : sum;
        }
        return output;
    }

    function grayToBinary(pixelData, stride, width, x, y) {
        if (x < 0 || x >= width) return 0;
        var height = Math.floor(pixelData.length / stride);
        if (y < 0 || y >= height) return 0;
        var idx = y * stride + x * 4;
        if (idx < 0 || idx + 2 >= pixelData.length) return 0;
        var avg = (pixelData[idx] + pixelData[idx + 1] + pixelData[idx + 2]) / 3;
        return avg < 128 ? 1 : 0;
    }

    function cropCandidatePatch(pixelData, stride, width, xCol, staffTop, staffBot, spatium, xSpatiums, ySpatiums, patchWidth, patchHeight) {
        var pixelLen = pixelData.length;
        var height = Math.floor(pixelLen / stride);
        var xMargin = Math.max(1, Math.round(xSpatiums * spatium));
        var yMargin = Math.max(1, Math.round(ySpatiums * spatium));
        var x0 = Math.round(xCol - xMargin);
        var x1 = Math.round(xCol + xMargin);
        var y0 = Math.round(staffTop - yMargin);
        var y1 = Math.round(staffBot + yMargin);
        if (x1 <= x0 || y1 <= y0 || x1 < 0 || x0 >= width || y1 < 0 || y0 >= height) return null;

        var srcW = x1 - x0 + 1;
        var srcH = y1 - y0 + 1;
        var scale = Math.min(patchWidth / srcW, patchHeight / srcH);
        var scaledW = Math.max(1, Math.round(srcW * scale));
        var scaledH = Math.max(1, Math.round(srcH * scale));
        var patch = new Float32Array(patchWidth * patchHeight);
        var xOff = Math.floor((patchWidth - scaledW) / 2);
        var yOff = Math.floor((patchHeight - scaledH) / 2);
        if (scale < 0.5) {
            // High-res (>=3000px) downsampling: check the full source cell so thin
            // 2-3px barlines and staff lines cannot fall between nearest-neighbor samples.
            var cellX0 = new Int32Array(scaledW);
            var cellX1 = new Int32Array(scaledW);
            for (var cxi = 0; cxi < scaledW; cxi++) {
                var sxStart = x0 + Math.min(srcW - 1, Math.floor(cxi / scale));
                var sxEnd = x0 + Math.min(srcW, Math.max(Math.floor(cxi / scale) + 1, Math.floor((cxi + 1) / scale)));
                cellX0[cxi] = Math.max(0, sxStart);
                cellX1[cxi] = Math.min(width, sxEnd);
            }
            for (var pyArea = 0; pyArea < scaledH; pyArea++) {
                var syStart = Math.max(0, y0 + Math.min(srcH - 1, Math.floor(pyArea / scale)));
                var syEnd = Math.min(height, y0 + Math.min(srcH, Math.max(Math.floor(pyArea / scale) + 1, Math.floor((pyArea + 1) / scale))));
                if (syEnd <= syStart) continue;
                var dstRowArea = (pyArea + yOff) * patchWidth + xOff;
                for (var pxArea = 0; pxArea < scaledW; pxArea++) {
                    var cx0 = cellX0[pxArea], cx1 = cellX1[pxArea];
                    if (cx1 <= cx0) continue;
                    var darkFound = false;
                    for (var sy = syStart; sy < syEnd && !darkFound; sy++) {
                        var rOff = sy * stride;
                        for (var sx = cx0; sx < cx1; sx++) {
                            var aIdx = rOff + sx * 4;
                            if (aIdx >= 0 && aIdx + 2 < pixelLen && (pixelData[aIdx] + pixelData[aIdx + 1] + pixelData[aIdx + 2] < 384)) {
                                darkFound = true;
                                break;
                            }
                        }
                    }
                    if (darkFound) patch[dstRowArea + pxArea] = 1;
                }
            }
            return patch;
        }

        var srcXs = new Int32Array(scaledW);
        for (var pxInit = 0; pxInit < scaledW; pxInit++) {
            var sx = x0 + Math.min(srcW - 1, Math.floor(pxInit / scale));
            srcXs[pxInit] = (sx >= 0 && sx < width) ? sx * 4 : -1;
        }

        for (var py = 0; py < scaledH; py++) {
            var srcY = y0 + Math.min(srcH - 1, Math.floor(py / scale));
            if (srcY < 0 || srcY >= height) continue;
            var rowOffset = srcY * stride;
            var dstRow = (py + yOff) * patchWidth + xOff;
            for (var px = 0; px < scaledW; px++) {
                var colByte = srcXs[px];
                if (colByte < 0) continue;
                var idx = rowOffset + colByte;
                if (idx >= 0 && idx + 2 < pixelLen && (pixelData[idx] + pixelData[idx + 1] + pixelData[idx + 2] < 384)) {
                    patch[dstRow + px] = 1;
                }
            }
        }
        return patch;
    }

    function flattenOutputScores(outputTensor) {
        if (!outputTensor || !outputTensor.data) return null;
        var dims = outputTensor.dims || [];
        var data = outputTensor.data;
        if (dims.length === 1) {
            return Array.prototype.slice.call(data);
        }
        if (dims.length === 2 && dims[1] === 1) {
            var values = new Array(dims[0]);
            for (var i = 0; i < dims[0]; i++) values[i] = data[i];
            return values;
        }
        return Array.prototype.slice.call(data);
    }

    function createPatchCnnRuntime(options) {
        options = options || {};

        var modelDataName = options.modelDataName || 'BarlinePatchCnnModelData';
        var configName = options.configName || 'BarlinePatchCnnOnnxConfig';
        var logPrefix = options.logPrefix || 'BarlinePatchCNN';
        var onnxState = {
            metadata: null,
            metadataPromise: null,
            session: null,
            sessionPromise: null,
            workerPool: null,
            backend: null,
            failed: false,
            threadFallbackAttempted: false,
            generation: 0,
            activeCalls: 0,
            idleTimer: null
        };

        function clearIdleTimer() {
            if (onnxState.idleTimer) {
                if (typeof clearTimeout === 'function') clearTimeout(onnxState.idleTimer);
                onnxState.idleTimer = null;
            }
        }

        function release() {
            clearIdleTimer();
            onnxState.generation++;
            var pool = onnxState.workerPool;
            var session = onnxState.session;
            onnxState.workerPool = null;
            onnxState.session = null;
            onnxState.sessionPromise = null;
            onnxState.backend = null;
            if (pool && typeof pool.destroy === 'function') {
                try { pool.destroy(); } catch (_err) { /* ignore */ }
            }
            if (session && typeof session.release === 'function') {
                try { Promise.resolve(session.release()).catch(function () {}); } catch (_err) { /* ignore */ }
            }
        }

        function scheduleIdleRelease(delayMs) {
            clearIdleTimer();
            if (typeof setTimeout !== 'function') return;
            onnxState.idleTimer = setTimeout(function () {
                onnxState.idleTimer = null;
                if (onnxState.activeCalls === 0) release();
            }, delayMs != null ? delayMs : 30000);
        }

        var webGpuScriptLoadPromise = null;

        function resolveAbsoluteUrl(url) {
            if (!url) return url;
            try {
                if (global.location && global.location.href) {
                    return new URL(url, global.location.href).href;
                }
            } catch (_err) { /* Keep raw URL if URL resolution is unavailable. */ }
            return url;
        }

        function loadScriptOnce(url) {
            if (webGpuScriptLoadPromise) return webGpuScriptLoadPromise;
            if (typeof document === 'undefined' || !document.createElement) {
                return Promise.reject(new Error('DOM script loader unavailable'));
            }
            webGpuScriptLoadPromise = new Promise(function (resolve, reject) {
                var script = document.createElement('script');
                script.src = url;
                script.async = true;
                script.onload = function () { resolve(); };
                script.onerror = function () {
                    webGpuScriptLoadPromise = null;
                    reject(new Error('Failed to load script: ' + url));
                };
                (document.head || document.documentElement).appendChild(script);
            });
            return webGpuScriptLoadPromise;
        }

        async function createWasmWorkerPool(config, modelBytes) {
            if (typeof Worker !== 'function' || typeof Blob !== 'function' || typeof URL !== 'function' || typeof URL.createObjectURL !== 'function') {
                return null;
            }
            if (config.useWorkerPool === false) return null;

            var hc = (global.navigator && Number(global.navigator.hardwareConcurrency)) || 4;
            var requestedWorkers = Number(config.wasmWorkers);
            var workerCount = (isFinite(requestedWorkers) && requestedWorkers > 0)
                ? Math.floor(requestedWorkers)
                : Math.max(1, Math.min(Math.ceil(hc / 2), 8));
            if (workerCount <= 1 && global.crossOriginIsolated === true && (!isFinite(requestedWorkers) || requestedWorkers <= 0)) {
                workerCount = Math.max(1, Math.min(hc, 4));
            }
            var threadsPerWorker = workerCount > 1
                ? 1
                : (global.crossOriginIsolated === true ? Math.max(1, Math.min(hc, 4)) : 1);

            var ortUrl = resolveAbsoluteUrl(config.ortWasmScriptUrl || (config.wasmRoot ? config.wasmRoot + 'ort.wasm.min.js' : null));
            var wasmRootUrl = resolveAbsoluteUrl(config.wasmRoot || '');
            if (!ortUrl || !wasmRootUrl) return null;

            // Fetch the WASM binary once on the main thread and transfer copies to each
            // worker so N workers never race to download the 12 MB .wasm file concurrently.
            var wasmBytes = null;
            if (typeof fetch === 'function') {
                try {
                    var wasmUrl = wasmRootUrl + 'ort-wasm-simd-threaded.wasm';
                    var wasmResp = await fetch(wasmUrl);
                    if (wasmResp.ok) wasmBytes = await wasmResp.arrayBuffer();
                } catch (_err) { /* Workers can fall back to fetching from wasmPaths. */ }
            }

            var workerSource = [
                'self.onmessage = async function (event) {',
                '  var msg = event.data;',
                '  try {',
                '    if (msg.type === "init") {',
                '      importScripts(msg.ortUrl);',
                '      if (self.ort && self.ort.env && self.ort.env.wasm) {',
                '        self.ort.env.wasm.wasmPaths = msg.wasmRoot;',
                '        self.ort.env.wasm.numThreads = msg.threads;',
                '        if (msg.wasmBuffer) {',
                '          self.ort.env.wasm.wasmBinary = new Uint8Array(msg.wasmBuffer);',
                '        }',
                '      }',
                '      self._session = await self.ort.InferenceSession.create(new Uint8Array(msg.modelBuffer), {',
                '        executionProviders: ["wasm"],',
                '        graphOptimizationLevel: "all"',
                '      });',
                '      self._inputName = self._session.inputNames[0];',
                '      self._outputName = self._session.outputNames[0];',
                '      self.postMessage({ type: "ready" });',
                '      return;',
                '    }',
                '    if (msg.type === "run") {',
                '      var data = new Float32Array(msg.buffer);',
                '      var tensor = new self.ort.Tensor("float32", data, [msg.batchSize, msg.patchHeight, msg.patchWidth, 1]);',
                '      var outputs = null;',
                '      try {',
                '        var feeds = {};',
                '        feeds[self._inputName] = tensor;',
                '        outputs = await self._session.run(feeds, [self._outputName]);',
                '        var outData = outputs[self._outputName].data;',
                '        var result = new Float32Array(outData.length);',
                '        result.set(outData);',
                '        self.postMessage({ type: "result", id: msg.id, buffer: result.buffer }, [result.buffer]);',
                '      } finally {',
                '        if (tensor && typeof tensor.dispose === "function") { try { tensor.dispose(); } catch (_e) {} }',
                '        if (outputs && outputs[self._outputName] && typeof outputs[self._outputName].dispose === "function") { try { outputs[self._outputName].dispose(); } catch (_e) {} }',
                '      }',
                '    }',
                '  } catch (err) {',
                '    self.postMessage({ type: "error", id: msg && msg.id, message: err && err.message ? err.message : String(err) });',
                '  }',
                '};'
            ].join('\n');

            var blobUrl = URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' }));
            var workers = [];
            var idleWorkers = [];
            var queue = [];
            var nextJobId = 1;
            var destroyed = false;

            function destroyAll() {
                if (destroyed) return;
                destroyed = true;
                for (var i = 0; i < workers.length; i++) {
                    var activeJob = workers[i].currentJob;
                    workers[i].currentJob = null;
                    if (activeJob) {
                        try { activeJob.reject(new Error('Worker pool destroyed')); } catch (_err) { /* ignore */ }
                    }
                    try { workers[i].worker.terminate(); } catch (_err) { /* ignore */ }
                }
                while (queue.length > 0) {
                    var pendingJob = queue.shift();
                    try { pendingJob.reject(new Error('Worker pool destroyed')); } catch (_err) { /* ignore */ }
                }
                workers = [];
                idleWorkers = [];
                try { URL.revokeObjectURL(blobUrl); } catch (_err) { /* ignore */ }
            }

            function pump() {
                while (!destroyed && idleWorkers.length > 0 && queue.length > 0) {
                    var slot = idleWorkers.shift();
                    var job = queue.shift();
                    slot.currentJob = job;
                    slot.worker.postMessage({
                        type: 'run',
                        id: job.id,
                        batchSize: job.batchSize,
                        patchHeight: job.patchHeight,
                        patchWidth: job.patchWidth,
                        buffer: job.buffer
                    }, [job.buffer]);
                }
            }

            var initPromises = [];
            for (var w = 0; w < workerCount; w++) {
                initPromises.push(new Promise(function (resolve, reject) {
                    var worker;
                    try {
                        worker = new Worker(blobUrl);
                    } catch (err) {
                        reject(err);
                        return;
                    }
                    var slot = { worker: worker, currentJob: null };
                    var initialized = false;
                    workers.push(slot);

                    worker.onerror = function (errEvent) {
                        var err = new Error(errEvent && errEvent.message ? errEvent.message : 'Worker error');
                        if (!initialized) {
                            reject(err);
                        } else if (slot.currentJob) {
                            var failedJob = slot.currentJob;
                            slot.currentJob = null;
                            failedJob.reject(err);
                        }
                    };
                    worker.onmessage = function (event) {
                        var msg = event.data;
                        if (!initialized) {
                            if (msg && msg.type === 'ready') {
                                initialized = true;
                                idleWorkers.push(slot);
                                resolve(slot);
                            } else {
                                reject(new Error(msg && msg.message ? msg.message : 'Worker init failed'));
                            }
                            return;
                        }
                        var job = slot.currentJob;
                        slot.currentJob = null;
                        if (!destroyed) idleWorkers.push(slot);
                        if (job) {
                            if (msg && msg.type === 'result') {
                                job.resolve(new Float32Array(msg.buffer));
                            } else {
                                job.reject(new Error(msg && msg.message ? msg.message : 'Worker inference failed'));
                            }
                        }
                        pump();
                    };

                    var bytesCopy = modelBytes.slice(0);
                    var transfers = [bytesCopy];
                    var wasmCopy = null;
                    if (wasmBytes) {
                        wasmCopy = (w === workerCount - 1) ? wasmBytes : wasmBytes.slice(0);
                        transfers.push(wasmCopy);
                    }
                    worker.postMessage({
                        type: 'init',
                        ortUrl: ortUrl,
                        wasmRoot: wasmRootUrl,
                        threads: threadsPerWorker,
                        modelBuffer: bytesCopy,
                        wasmBuffer: wasmCopy
                    }, transfers);
                }));
            }

            return Promise.all(initPromises).then(function () {
                return {
                    workerCount: workerCount,
                    threadsPerWorker: threadsPerWorker,
                    runChunk: function (inputData, batchSize, patchHeight, patchWidth) {
                        return new Promise(function (resolve, reject) {
                            if (destroyed) {
                                reject(new Error('Worker pool destroyed'));
                                return;
                            }
                            queue.push({
                                id: nextJobId++,
                                batchSize: batchSize,
                                patchHeight: patchHeight,
                                patchWidth: patchWidth,
                                buffer: inputData.buffer,
                                resolve: resolve,
                                reject: reject
                            });
                            pump();
                        });
                    },
                    destroy: destroyAll
                };
            }).catch(function (err) {
                destroyAll();
                console.warn(logPrefix + ' WASM worker pool unavailable, falling back to single session:', err && err.message ? err.message : err);
                return null;
            });
        }

        async function tryCreateWebGpuSession(config, modelBytes, metadata) {
            if (config.webGpuEnabled === false || !config.ortWebGpuScriptUrl) return null;
            if (!global.navigator || !global.navigator.gpu || typeof global.navigator.gpu.requestAdapter !== 'function') {
                return null;
            }
            try {
                var adapter = await global.navigator.gpu.requestAdapter();
                if (!adapter) return null;
                await loadScriptOnce(resolveAbsoluteUrl(config.ortWebGpuScriptUrl));
                if (!global.ort || !global.ort.InferenceSession) return null;
                if (global.ort.env && global.ort.env.wasm && config.wasmRoot) {
                    global.ort.env.wasm.wasmPaths = resolveAbsoluteUrl(config.wasmRoot);
                }
                var session = await global.ort.InferenceSession.create(new Uint8Array(modelBytes), {
                    executionProviders: ['webgpu'],
                    graphOptimizationLevel: 'all'
                });
                // Verify finite output on a tiny 1-patch warmup before committing to WebGPU.
                var inputShape = (metadata && metadata.input_shape) || [64, 32, 1];
                var h = inputShape[0];
                var w = inputShape[1];
                var dummy = new global.ort.Tensor('float32', new Float32Array(h * w), [1, h, w, 1]);
                var out = null;
                var scores = null;
                try {
                    var feeds = {};
                    feeds[session.inputNames[0]] = dummy;
                    out = await session.run(feeds, [session.outputNames[0]]);
                    scores = flattenOutputScores(out[session.outputNames[0]]);
                } finally {
                    if (dummy && typeof dummy.dispose === 'function') { try { dummy.dispose(); } catch (_e) {} }
                    if (out && out[session.outputNames[0]] && typeof out[session.outputNames[0]].dispose === 'function') { try { out[session.outputNames[0]].dispose(); } catch (_e) {} }
                }
                if (!scores || scores.length !== 1 || !isFinite(scores[0])) {
                    if (typeof session.release === 'function') await session.release();
                    return null;
                }
                return session;
            } catch (err) {
                console.warn(logPrefix + ' WebGPU init failed, using WASM workers:', err && err.message ? err.message : err);
                return null;
            }
        }

        function getModelData() {
            return global[modelDataName] || null;
        }

        function getFallbackMetadata() {
            var modelData = getModelData() || {};
            return {
                input_shape: modelData.input_shape || [64, 32, 1],
                crop_config: modelData.crop_config || { x_spatiums: 1.5, y_spatiums: 1.0 }
            };
        }

        function getRuntimeConfig() {
            return global[configName] || null;
        }

        function getCurrentMetadataSync() {
            return onnxState.metadata || getFallbackMetadata();
        }

        function inferFromPatchFallback(patch, metadata) {
            var modelData = getModelData();
            if (!modelData) {
                throw new Error(modelDataName + " is not loaded.");
            }
            var inputShape = metadata.input_shape || [64, 32, 1];
            var inH = inputShape[0];
            var inW = inputShape[1];
            var layers = modelData.layers;
            var x = patch;

            if (modelData.architecture === 'v2_stride21' || layers.b1_conv) {
                var c1 = layers.b1_conv.kernel_shape[3];
                x = reluInPlace(convSame(x, inH, inW, 1, layers.b1_conv, 2, 1));
                var p1 = maxPool2x2(x, Math.ceil(inH / 2), inW, c1);

                var c2 = layers.b2_conv.kernel_shape[3];
                x = reluInPlace(convSame(p1.data, p1.height, p1.width, c1, layers.b2_conv, 1, 1));
                var c3 = layers.b3_conv.kernel_shape[3];
                x = reluInPlace(convSame(x, p1.height, p1.width, c2, layers.b3_conv, 1, 1));
                var p2 = maxPool2x2(x, p1.height, p1.width, c3);

                var c4 = layers.b4_conv.kernel_shape[3];
                x = reluInPlace(convSame(p2.data, p2.height, p2.width, c3, layers.b4_conv, 1, 1));
                var p3 = maxPool2x2(x, p2.height, p2.width, c4);

                var c5 = layers.b5_conv.kernel_shape[3];
                x = reluInPlace(convSame(p3.data, p3.height, p3.width, c4, layers.b5_conv, 1, 1));

                var gapV2 = globalAveragePool(x, p3.height, p3.width, c5);
                var gmpV2 = globalMaxPool(x, p3.height, p3.width, c5);
                var spV2 = reluInPlace(convSame(x, p3.height, p3.width, c5, layers.sp_conv, 1, 1));
                var concat = new Float32Array(gapV2.length + gmpV2.length + spV2.length);
                concat.set(gapV2, 0);
                concat.set(gmpV2, gapV2.length);
                concat.set(spV2, gapV2.length + gmpV2.length);
                var d1 = dense(concat, layers.dense_1, true);
                var d2 = dense(d1, layers.prob, false);
                return sigmoid(d2[0]);
            }

            x = reluInPlace(convSame(x, inH, inW, 1, layers.conv2d));
            x = reluInPlace(convSame(x, inH, inW, 32, layers.conv2d_1));
            var pooled1 = maxPool2x2(x, inH, inW, 32);

            x = reluInPlace(convSame(pooled1.data, pooled1.height, pooled1.width, pooled1.channels, layers.conv2d_2));
            x = reluInPlace(convSame(x, pooled1.height, pooled1.width, 64, layers.conv2d_3));
            var pooled2 = maxPool2x2(x, pooled1.height, pooled1.width, 64);

            x = reluInPlace(convSame(pooled2.data, pooled2.height, pooled2.width, pooled2.channels, layers.conv2d_4));
            var gap = globalAveragePool(x, pooled2.height, pooled2.width, 128);
            var dense1 = dense(gap, layers.dense, true);
            var dense2 = dense(dense1, layers.dense_1, false);
            return sigmoid(dense2[0]);
        }

        async function getOnnxMetadata() {
            if (onnxState.metadata) return onnxState.metadata;
            if (onnxState.failed) return null;
            var config = getRuntimeConfig();
            if (!config || !config.enabled || !config.metadataUrl || typeof fetch !== 'function') {
                return null;
            }
            if (!onnxState.metadataPromise) {
                onnxState.metadataPromise = fetch(config.metadataUrl, { cache: 'no-store' })
                    .then(function (response) {
                        if (!response.ok) {
                            throw new Error("Metadata HTTP " + response.status);
                        }
                        return response.json();
                    })
                    .then(function (metadata) {
                        onnxState.metadata = metadata;
                        return metadata;
                    })
                    .catch(function (err) {
                        console.warn(logPrefix + " ONNX metadata load failed:", err);
                        onnxState.failed = true;
                        return null;
                    });
            }
            return onnxState.metadataPromise;
        }

        async function getOnnxSession() {
            clearIdleTimer();
            if (onnxState.workerPool || onnxState.session) return onnxState.workerPool || onnxState.session;
            if (onnxState.failed) return null;
            var config = getRuntimeConfig();
            if (!config || !config.enabled || !config.modelUrl || !global.ort || !global.ort.InferenceSession) {
                return null;
            }
            if (!onnxState.sessionPromise) {
                var initGen = onnxState.generation;
                onnxState.sessionPromise = (async function () {
                    var metadata = await getOnnxMetadata();
                    if (initGen !== onnxState.generation) return null;
                    var modelBytes = null;
                    if (typeof fetch === 'function') {
                        try {
                            var resp = await fetch(config.modelUrl);
                            if (resp.ok) modelBytes = await resp.arrayBuffer();
                        } catch (_err) { /* Fall back to URL loading in ORT. */ }
                    }
                    if (initGen !== onnxState.generation) return null;

                    // 1. Prefer WebGPU when a real GPU adapter and full ORT bundle are available.
                    if (modelBytes) {
                        var gpuSession = await tryCreateWebGpuSession(config, modelBytes, metadata);
                        if (gpuSession) {
                            if (initGen !== onnxState.generation) {
                                if (typeof gpuSession.release === 'function') {
                                    try { Promise.resolve(gpuSession.release()).catch(function () {}); } catch (_e) { /* ignore */ }
                                }
                                return null;
                            }
                            onnxState.session = gpuSession;
                            onnxState.backend = 'webgpu';
                            console.log(logPrefix + ' initialized backend: webgpu');
                            if (onnxState.activeCalls === 0) scheduleIdleRelease();
                            return gpuSession;
                        }
                    }
                    if (initGen !== onnxState.generation) return null;

                    // 2. Otherwise use a parallel WASM Web Worker pool to utilize all CPU cores
                    // without blocking the main UI thread (works with or without crossOriginIsolated).
                    if (modelBytes) {
                        var pool = await createWasmWorkerPool(config, modelBytes);
                        if (pool) {
                            if (initGen !== onnxState.generation) {
                                try { pool.destroy(); } catch (_e) { /* ignore */ }
                                return null;
                            }
                            onnxState.workerPool = pool;
                            onnxState.backend = 'wasm-pool(' + pool.workerCount + 'w x ' + pool.threadsPerWorker + 't)';
                            console.log(logPrefix + ' initialized backend: ' + onnxState.backend);
                            if (onnxState.activeCalls === 0) scheduleIdleRelease();
                            return pool;
                        }
                    }
                    if (initGen !== onnxState.generation) return null;

                    // 3. Fallback: single main-thread ONNX Runtime WASM session.
                    var threadCounts = [];
                    var hc = (global.navigator && Number(global.navigator.hardwareConcurrency)) || 4;
                    var requestedThreads = config.wasmThreads || Math.max(1, Math.min(hc, 8));
                    if (global.crossOriginIsolated === true && requestedThreads > 1) {
                        threadCounts.push(requestedThreads);
                    }
                    threadCounts.push(1);

                    for (var i = 0; i < threadCounts.length; i++) {
                        if (initGen !== onnxState.generation) return null;
                        var threadCount = threadCounts[i];
                        try {
                            if (global.ort.env && global.ort.env.wasm) {
                                if (config.wasmRoot) {
                                    global.ort.env.wasm.wasmPaths = resolveAbsoluteUrl(config.wasmRoot);
                                }
                                global.ort.env.wasm.numThreads = threadCount;
                            }
                            var source = modelBytes ? new Uint8Array(modelBytes) : config.modelUrl;
                            var session = await global.ort.InferenceSession.create(source, {
                                executionProviders: ['wasm'],
                                graphOptimizationLevel: 'all'
                            });
                            if (initGen !== onnxState.generation) {
                                if (typeof session.release === 'function') {
                                    try { Promise.resolve(session.release()).catch(function () {}); } catch (_e) { /* ignore */ }
                                }
                                return null;
                            }
                            if (threadCount !== requestedThreads) {
                                console.warn(logPrefix + " ONNX fell back to single-threaded wasm.", {
                                    requestedThreads: requestedThreads
                                });
                                onnxState.threadFallbackAttempted = true;
                            }
                            onnxState.session = session;
                            onnxState.backend = 'wasm(' + threadCount + 't)';
                            console.log(logPrefix + ' initialized backend: ' + onnxState.backend);
                            if (onnxState.activeCalls === 0) scheduleIdleRelease();
                            return session;
                        } catch (err) {
                            console.warn(logPrefix + " ONNX session init failed:", err && err.message ? err.message : err, {
                                crossOriginIsolated: typeof global.crossOriginIsolated === 'boolean' ? global.crossOriginIsolated : null,
                                wasmThreads: threadCount,
                                wasmRoot: config.wasmRoot,
                                modelUrl: config.modelUrl
                            });
                        }
                    }

                    if (initGen === onnxState.generation) {
                        onnxState.failed = true;
                    }
                    return null;
                })();
            }
            return onnxState.sessionPromise;
        }

        async function getOnnxResources() {
            var results = await Promise.all([getOnnxMetadata(), getOnnxSession()]);
            if (!results[0] || !results[1]) return null;
            return {
                metadata: results[0],
                session: onnxState.session,
                workerPool: onnxState.workerPool
            };
        }

        async function inferPatchesOnnxAsync(patches, metadata) {
            onnxState.activeCalls++;
            clearIdleTimer();
            try {
                var resources = await getOnnxResources();
                if (!resources) return null;

                var inputShape = metadata.input_shape || [64, 32, 1];
                var patchHeight = inputShape[0];
                var patchWidth = inputShape[1];
                var patchArea = patchHeight * patchWidth;
                var batchSize = patches.length;

                if (resources.workerPool) {
                    var pool = resources.workerPool;
                    var chunkCount = (pool.workerCount > 1 && batchSize >= 16)
                        ? Math.min(pool.workerCount, Math.ceil(batchSize / 16))
                        : 1;
                    if (chunkCount === 1) {
                        var singleData = new Float32Array(batchSize * patchArea);
                        for (var s = 0; s < batchSize; s++) {
                            singleData.set(patches[s], s * patchArea);
                        }
                        var singleOut = await pool.runChunk(singleData, batchSize, patchHeight, patchWidth);
                        return Array.prototype.slice.call(singleOut);
                    }
                    var chunkPromises = [];
                    var baseSize = Math.floor(batchSize / chunkCount);
                    var remainder = batchSize % chunkCount;
                    var offset = 0;
                    for (var c = 0; c < chunkCount; c++) {
                        var len = baseSize + (c < remainder ? 1 : 0);
                        var chunkData = new Float32Array(len * patchArea);
                        for (var p = 0; p < len; p++) {
                            chunkData.set(patches[offset + p], p * patchArea);
                        }
                        offset += len;
                        chunkPromises.push(pool.runChunk(chunkData, len, patchHeight, patchWidth));
                    }
                    var chunkOutputs = await Promise.all(chunkPromises);
                    var merged = new Array(batchSize);
                    var writeIdx = 0;
                    for (var co = 0; co < chunkOutputs.length; co++) {
                        var arr = chunkOutputs[co];
                        for (var k = 0; k < arr.length; k++) {
                            merged[writeIdx++] = arr[k];
                        }
                    }
                    return merged;
                }

                var session = resources.session;
                var inputData = new Float32Array(batchSize * patchArea);

                for (var i = 0; i < batchSize; i++) {
                    inputData.set(patches[i], i * patchArea);
                }

                var inputName = session.inputNames[0];
                var outputName = session.outputNames[0];
                var tensor = new global.ort.Tensor('float32', inputData, [batchSize, patchHeight, patchWidth, 1]);
                var outputs = null;
                try {
                    outputs = await session.run((function () {
                        var feeds = {};
                        feeds[inputName] = tensor;
                        return feeds;
                    })(), [outputName]);
                    return flattenOutputScores(outputs[outputName]);
                } finally {
                    if (tensor && typeof tensor.dispose === 'function') { try { tensor.dispose(); } catch (_e) {} }
                    if (outputs && outputs[outputName] && typeof outputs[outputName].dispose === 'function') { try { outputs[outputName].dispose(); } catch (_e) {} }
                }
            } finally {
                onnxState.activeCalls = Math.max(0, onnxState.activeCalls - 1);
                if (onnxState.activeCalls === 0 && (onnxState.workerPool || onnxState.session)) {
                    scheduleIdleRelease();
                }
            }
        }

        async function predictBatchCandidatesAsync(pixelData, stride, width, candidates) {
            var metadata = (await getOnnxMetadata()) || getFallbackMetadata();
            var inputShape = metadata.input_shape || [64, 32, 1];
            var patchHeight = inputShape[0];
            var patchWidth = inputShape[1];
            var cropConfig = metadata.crop_config || {};
            var xSpatiums = cropConfig.x_spatiums != null ? cropConfig.x_spatiums : 1.5;
            var ySpatiums = cropConfig.y_spatiums != null ? cropConfig.y_spatiums : 1.0;
            var scores = new Array(candidates.length).fill(null);
            var patches = [];
            var patchIndices = [];

            for (var i = 0; i < candidates.length; i++) {
                var candidate = candidates[i];
                var patch = cropCandidatePatch(
                    pixelData,
                    stride,
                    width,
                    candidate.xCol,
                    candidate.staffTop,
                    candidate.staffBot,
                    candidate.spatium,
                    xSpatiums,
                    ySpatiums,
                    patchWidth,
                    patchHeight
                );
                if (!patch) continue;
                patches.push(patch);
                patchIndices.push(i);
            }

            if (!patches.length) return scores;

            try {
                var onnxScores = await inferPatchesOnnxAsync(patches, metadata);
                if (onnxScores) {
                    for (var ps = 0; ps < patchIndices.length; ps++) {
                        scores[patchIndices[ps]] = onnxScores[ps];
                    }
                    return scores;
                }
            } catch (err) {
                console.warn(logPrefix + " ONNX inference failed, falling back to JS runtime:", err);
                if (!err || !/destroyed/i.test(String(err.message || ''))) {
                    onnxState.failed = true;
                }
            }

            for (var fp = 0; fp < patchIndices.length; fp++) {
                scores[patchIndices[fp]] = inferFromPatchFallback(patches[fp], metadata);
            }
            return scores;
        }

        async function predictCandidateAsync(pixelData, stride, width, xCol, staffTop, staffBot, spatium) {
            var scores = await predictBatchCandidatesAsync(pixelData, stride, width, [{
                xCol: xCol,
                staffTop: staffTop,
                staffBot: staffBot,
                spatium: spatium
            }]);
            return scores[0];
        }

        function predictCandidateSync(pixelData, stride, width, xCol, staffTop, staffBot, spatium) {
            var metadata = getCurrentMetadataSync();
            var inputShape = metadata.input_shape || [64, 32, 1];
            var cropConfig = metadata.crop_config || {};
            var patchHeight = inputShape[0];
            var patchWidth = inputShape[1];
            var xSpatiums = cropConfig.x_spatiums != null ? cropConfig.x_spatiums : 1.5;
            var ySpatiums = cropConfig.y_spatiums != null ? cropConfig.y_spatiums : 1.0;
            var patch = cropCandidatePatch(
                pixelData, stride, width, xCol, staffTop, staffBot, spatium,
                xSpatiums, ySpatiums, patchWidth, patchHeight
            );
            if (!patch) return null;
            return inferFromPatchFallback(patch, metadata);
        }

        return {
            cropCandidatePatch: cropCandidatePatch,
            predictFromPatch: function (patch) {
                return inferFromPatchFallback(patch, getCurrentMetadataSync());
            },
            predictCandidate: predictCandidateSync,
            predictCandidateAsync: predictCandidateAsync,
            predictBatchCandidatesAsync: predictBatchCandidatesAsync,
            loadAsync: async function () {
                return getOnnxResources();
            },
            release: release,
            isOnnxConfigured: function () {
                var config = getRuntimeConfig();
                return !!(config && config.enabled);
            },
            hasModelData: function () {
                return !!getModelData();
            },
            getBackendInfo: function () {
                return onnxState.backend || (onnxState.failed ? 'js-fallback' : 'uninitialized');
            }
        };
    }

    /**
     * Extract a rectified, isotropic 64 x W_strip [0, 1] area-averaged ink strip
     * for the Stride-4 1D barline FCN.
     *
     * Pixel (ix, iy) spans [ix, ix+1] x [iy, iy+1] with center (ix+0.5, iy+0.5).
     * Exact box integration over [sx - half, sx + half] x [cy - half, cy + half]
     * with half = 0.5 * max(1, pxPerCol) smoothly unifies exact bilinear sampling
     * (pxPerCol <= 1) and exact area downsampling (pxPerCol > 1).
     */
    function extractRectifiedAreaStrip(pixelData, stride, width, geom, opts) {
        opts = opts || {};
        if (!pixelData || !geom) return null;
        var sp = Number(geom.spatium);
        var x1 = Number(geom.x1);
        var x2 = Number(geom.x2);
        if (!isFinite(sp) || sp < 4 || !isFinite(x1) || !isFinite(x2) || x2 <= x1 + 2 * sp) return null;

        var pixelLen = pixelData.length;
        var imgHeight = Math.floor(pixelLen / stride);
        if (imgHeight <= 0 || width <= 0) return null;

        var stripH = opts.stripHeight || 64;
        var xPadSp = opts.xPadSpatiums != null ? opts.xPadSpatiums : 1.5;
        var yPadSp = opts.yPadSpatiums != null ? opts.yPadSpatiums : 1.0;
        var pxPerCol = (3.0 * sp) / 32.0;
        var xOrigin = x1 - xPadSp * sp;
        var xEnd = x2 + xPadSp * sp;
        var wRaw = Math.max(32, Math.ceil((xEnd - xOrigin) / pxPerCol));
        var wStrip = ((wRaw + 3) >> 2) << 2;

        var colTops = geom.colTops || null;
        var colBots = geom.colBots || null;
        var topL = geom.topL != null ? Number(geom.topL) : 0;
        var topR = geom.topR != null ? Number(geom.topR) : topL;
        var botL = geom.botL != null ? Number(geom.botL) : 0;
        var botR = geom.botR != null ? Number(geom.botR) : botL;
        var spanX = Math.max(1, x2 - x1);
        var slope = Number(geom.staffSlope) || 0;
        if (slope < -0.08) slope = -0.08;
        else if (slope > 0.08) slope = 0.08;

        var cxArr = new Float32Array(wStrip);
        var y0Arr = new Float32Array(wStrip);
        var ySpanArr = new Float32Array(wStrip);
        var yMidArr = new Float32Array(wStrip);
        var minY = Infinity;
        var maxY = -Infinity;
        var minX = Infinity;
        var maxX = -Infinity;
        var x1Clamped = Math.max(0, Math.min(width - 1, Math.round(x1)));
        var x2Clamped = Math.max(0, Math.min(width - 1, Math.round(x2)));

        for (var u = 0; u < wStrip; u++) {
            var cx = xOrigin + (u + 0.5) * pxPerCol;
            cxArr[u] = cx;
            var top, bot;
            if (colTops && colBots) {
                var cxC = cx < x1Clamped ? x1Clamped : (cx > x2Clamped ? x2Clamped : cx);
                var c0 = Math.floor(cxC);
                var c1 = c0 + 1 < width ? c0 + 1 : c0;
                var cf = cxC - c0;
                top = colTops[c0] + (colTops[c1] - colTops[c0]) * cf;
                bot = colBots[c0] + (colBots[c1] - colBots[c0]) * cf;
            } else {
                var t = (cx - x1) / spanX;
                if (t < 0) t = 0;
                else if (t > 1) t = 1;
                top = topL + t * (topR - topL);
                bot = botL + t * (botR - botL);
            }
            var y0 = top - yPadSp * sp;
            var y1 = bot + yPadSp * sp;
            y0Arr[u] = y0;
            ySpanArr[u] = Math.max(1, y1 - y0);
            yMidArr[u] = 0.5 * (top + bot);
            if (y0 < minY) minY = y0;
            if (y1 > maxY) maxY = y1;
            var xDrift = Math.abs(0.5 * (y1 - y0) * slope);
            if (cx - xDrift < minX) minX = cx - xDrift;
            if (cx + xDrift > maxX) maxX = cx + xDrift;
        }

        var boxSize = pxPerCol > 1.0 ? pxPerCol : 1.0;
        var halfBox = 0.5 * boxSize;
        var pad = Math.ceil(halfBox) + 2;
        var bandY0 = Math.max(0, Math.floor(minY) - pad);
        var bandY1 = Math.min(imgHeight, Math.ceil(maxY) + pad + 1);
        var bandX0 = Math.max(0, Math.floor(minX) - pad);
        var bandX1 = Math.min(width, Math.ceil(maxX) + pad + 1);
        var bandH = bandY1 - bandY0;
        var bandW = bandX1 - bandX0;
        if (bandH <= 0 || bandW <= 0) return null;

        var useGray = opts.inputMode === 'gray_box';
        var rgbSums = (opts.rgbSums && opts.rgbSums.length >= imgHeight * width && stride === width * 4)
            ? opts.rgbSums
            : null;
        // Exact 2D Summed-Area Table (integral image) on the cropped staff band:
        // Bilinear interpolation of the SAT gives the exact fractional-edge box integral
        // in O(1) per output pixel (4x faster at 4K, <1e-7 float32 parity).
        var satW = bandW + 1;
        var sat = new Float64Array((bandH + 1) * satW);
        var inv765 = 1.0 / 765.0;

        if (rgbSums) {
            for (var by = 0; by < bandH; by++) {
                var srcRow = (bandY0 + by) * width + bandX0;
                var prevSat = by * satW;
                var curSat = prevSat + satW;
                var rowSum = 0.0;
                if (useGray) {
                    for (var bx = 0; bx < bandW; bx++) {
                        rowSum += (765 - rgbSums[srcRow + bx]) * inv765;
                        sat[curSat + bx + 1] = sat[prevSat + bx + 1] + rowSum;
                    }
                } else {
                    for (var bx2 = 0; bx2 < bandW; bx2++) {
                        if (rgbSums[srcRow + bx2] < 384) rowSum += 1.0;
                        sat[curSat + bx2 + 1] = sat[prevSat + bx2 + 1] + rowSum;
                    }
                }
            }
        } else {
            for (var by2 = 0; by2 < bandH; by2++) {
                var rOff = (bandY0 + by2) * stride;
                var prevSat2 = by2 * satW;
                var curSat2 = prevSat2 + satW;
                var rowSum2 = 0.0;
                if (useGray) {
                    for (var bx3 = 0; bx3 < bandW; bx3++) {
                        var pIdx = rOff + (bandX0 + bx3) * 4;
                        rowSum2 += (765 - (pixelData[pIdx] + pixelData[pIdx + 1] + pixelData[pIdx + 2])) * inv765;
                        sat[curSat2 + bx3 + 1] = sat[prevSat2 + bx3 + 1] + rowSum2;
                    }
                } else {
                    for (var bx4 = 0; bx4 < bandW; bx4++) {
                        var pIdx2 = rOff + (bandX0 + bx4) * 4;
                        if (pixelData[pIdx2] + pixelData[pIdx2 + 1] + pixelData[pIdx2 + 2] < 384) rowSum2 += 1.0;
                        sat[curSat2 + bx4 + 1] = sat[prevSat2 + bx4 + 1] + rowSum2;
                    }
                }
            }
        }

        var strip = new Float32Array(stripH * wStrip);
        var invBoxArea = 1.0 / (boxSize * boxSize);
        var invStripH = 1.0 / stripH;

        function sampleSat(x, y) {
            if (x <= 0 || y <= 0) return 0.0;
            if (x > bandW) x = bandW;
            if (y > bandH) y = bandH;
            var ix = x | 0;
            var iy = y | 0;
            var fx = x - ix;
            var fy = y - iy;
            var r0 = iy * satW + ix;
            var r1 = (iy < bandH ? iy + 1 : bandH) * satW + ix;
            var dx1 = ix < bandW ? 1 : 0;
            var v00 = sat[r0];
            var v10 = sat[r0 + dx1];
            var v01 = sat[r1];
            var v11 = sat[r1 + dx1];
            return v00 + (v10 - v00) * fx + (v01 - v00) * fy + (v11 - v10 - v01 + v00) * fx * fy;
        }

        for (var v = 0; v < stripH; v++) {
            var fracY = (v + 0.5) * invStripH;
            var outRow = v * wStrip;
            for (var u2 = 0; u2 < wStrip; u2++) {
                var cy = y0Arr[u2] + fracY * ySpanArr[u2];
                var sx = slope === 0 ? cxArr[u2] : (cxArr[u2] - (cy - yMidArr[u2]) * slope);
                // Shift by +0.5 so pixel index ix spans [ix, ix+1] centered at ix+0.5
                var lx0 = (sx + 0.5) - halfBox - bandX0;
                var lx1 = lx0 + boxSize;
                var ly0 = (cy + 0.5) - halfBox - bandY0;
                var ly1 = ly0 + boxSize;
                var val = (sampleSat(lx1, ly1) - sampleSat(lx0, ly1) - sampleSat(lx1, ly0) + sampleSat(lx0, ly0)) * invBoxArea;
                strip[outRow + u2] = val > 1.0 ? 1.0 : (val < 0.0 ? 0.0 : val);
            }
        }

        return {
            data: strip,
            height: stripH,
            width: wStrip,
            bins: wStrip >> 2,
            xOrigin: xOrigin,
            pxPerCol: pxPerCol
        };
    }

    function decodeFcnLogitsToProbsDx(rawData, bins) {
        var probs = new Float32Array(bins);
        var dx = new Float32Array(bins);
        for (var k = 0; k < bins; k++) {
            var logit = rawData[k * 2];
            if (logit > 30) logit = 30;
            else if (logit < -30) logit = -30;
            probs[k] = 1.0 / (1.0 + Math.exp(-logit));
            dx[k] = 0.6 * Math.tanh(rawData[k * 2 + 1]);
        }
        return { probs: probs, dx: dx, bins: bins };
    }

    function createFcnRuntime(options) {
        options = options || {};
        var configName = options.configName || 'BarlineFcnOnnxConfig';
        var logPrefix = options.logPrefix || 'BarlineFcnCNN';
        var state = {
            metadata: null,
            metadataPromise: null,
            session: null,
            sessionPromise: null,
            workerPool: null,
            backend: null,
            failed: false,
            generation: 0,
            activeCalls: 0,
            idleTimer: null
        };

        function clearIdleTimer() {
            if (state.idleTimer) {
                if (typeof clearTimeout === 'function') clearTimeout(state.idleTimer);
                state.idleTimer = null;
            }
        }

        function release() {
            clearIdleTimer();
            state.generation++;
            var pool = state.workerPool;
            var session = state.session;
            state.workerPool = null;
            state.session = null;
            state.sessionPromise = null;
            state.backend = null;
            if (pool && typeof pool.destroy === 'function') {
                try { pool.destroy(); } catch (_e) { /* ignore */ }
            }
            if (session && typeof session.release === 'function') {
                try { Promise.resolve(session.release()).catch(function () {}); } catch (_e) { /* ignore */ }
            }
        }

        function scheduleIdleRelease(delayMs) {
            clearIdleTimer();
            if (typeof setTimeout !== 'function') return;
            state.idleTimer = setTimeout(function () {
                state.idleTimer = null;
                if (state.activeCalls === 0) release();
            }, delayMs != null ? delayMs : 30000);
        }

        function getConfig() {
            return global[configName] || null;
        }

        function resolveAbsoluteUrl(url) {
            if (!url) return url;
            try {
                if (global.location && global.location.href) {
                    return new URL(url, global.location.href).href;
                }
            } catch (_err) { /* keep raw url */ }
            return url;
        }

        async function getMetadata() {
            if (state.metadata) return state.metadata;
            if (state.failed) return null;
            var config = getConfig();
            if (!config || !config.enabled) return null;
            if (!config.metadataUrl || typeof fetch !== 'function') {
                state.metadata = config.metadata || {
                    architecture: 'stride4_1d_fcn',
                    strip_height: 64,
                    horizontal_stride: 4,
                    input_mode: 'binary_box'
                };
                return state.metadata;
            }
            if (!state.metadataPromise) {
                state.metadataPromise = fetch(config.metadataUrl, { cache: 'no-store' })
                    .then(function (resp) {
                        if (!resp.ok) throw new Error('Metadata HTTP ' + resp.status);
                        return resp.json();
                    })
                    .then(function (meta) {
                        state.metadata = meta;
                        return meta;
                    })
                    .catch(function (err) {
                        console.warn(logPrefix + ' metadata load failed:', err);
                        state.metadata = config.metadata || {
                            architecture: 'stride4_1d_fcn',
                            strip_height: 64,
                            horizontal_stride: 4,
                            input_mode: 'binary_box'
                        };
                        return state.metadata;
                    });
            }
            return state.metadataPromise;
        }

        async function createFcnWasmWorkerPool(config, modelBytes) {
            if (typeof Worker !== 'function' || typeof Blob !== 'function' || typeof URL !== 'function' || typeof URL.createObjectURL !== 'function') {
                return null;
            }
            if (config.useWorkerPool === false) return null;
            var hc = (global.navigator && Number(global.navigator.hardwareConcurrency)) || 4;
            var requestedWorkers = Number(config.wasmWorkers);
            var workerCount = (isFinite(requestedWorkers) && requestedWorkers > 0)
                ? Math.floor(requestedWorkers)
                : Math.max(1, Math.min(Math.ceil(hc / 2), 6));
            var ortUrl = resolveAbsoluteUrl(config.ortWasmScriptUrl || (config.wasmRoot ? config.wasmRoot + 'ort.wasm.min.js' : null));
            var wasmRootUrl = resolveAbsoluteUrl(config.wasmRoot || '');
            if (!ortUrl || !wasmRootUrl) return null;

            var wasmBytes = null;
            if (typeof fetch === 'function') {
                try {
                    var wasmResp = await fetch(wasmRootUrl + 'ort-wasm-simd-threaded.wasm');
                    if (wasmResp.ok) wasmBytes = await wasmResp.arrayBuffer();
                } catch (_err) { /* ignore */ }
            }

            var workerSource = [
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
                '      self._session = await self.ort.InferenceSession.create(new Uint8Array(msg.modelBuffer), {',
                '        executionProviders: ["wasm"],',
                '        graphOptimizationLevel: "all"',
                '      });',
                '      self._inputName = self._session.inputNames[0];',
                '      self._outputName = self._session.outputNames[0];',
                '      self.postMessage({ type: "ready" });',
                '      return;',
                '    }',
                '    if (msg.type === "run") {',
                '      var data = new Float32Array(msg.buffer);',
                '      var tensor = new self.ort.Tensor("float32", data, [1, msg.stripHeight, msg.stripWidth, 1]);',
                '      var outputs = null;',
                '      try {',
                '        var feeds = {};',
                '        feeds[self._inputName] = tensor;',
                '        outputs = await self._session.run(feeds, [self._outputName]);',
                '        var outData = outputs[self._outputName].data;',
                '        var result = new Float32Array(outData.length);',
                '        result.set(outData);',
                '        self.postMessage({ type: "result", id: msg.id, buffer: result.buffer }, [result.buffer]);',
                '      } finally {',
                '        if (tensor && typeof tensor.dispose === "function") { try { tensor.dispose(); } catch (_e) {} }',
                '        if (outputs && outputs[self._outputName] && typeof outputs[self._outputName].dispose === "function") { try { outputs[self._outputName].dispose(); } catch (_e) {} }',
                '      }',
                '    }',
                '  } catch (err) {',
                '    self.postMessage({ type: "error", id: msg && msg.id, message: err && err.message ? err.message : String(err) });',
                '  }',
                '};'
            ].join('\n');

            var blobUrl = URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' }));
            var workers = [];
            var idleWorkers = [];
            var queue = [];
            var nextJobId = 1;
            var destroyed = false;

            function destroyAll() {
                if (destroyed) return;
                destroyed = true;
                for (var i = 0; i < workers.length; i++) {
                    var activeJob = workers[i].currentJob;
                    workers[i].currentJob = null;
                    if (activeJob) {
                        try { activeJob.reject(new Error('FCN worker pool destroyed')); } catch (_e) { /* ignore */ }
                    }
                    try { workers[i].worker.terminate(); } catch (_e) { /* ignore */ }
                }
                while (queue.length > 0) {
                    var pendingJob = queue.shift();
                    try { pendingJob.reject(new Error('FCN worker pool destroyed')); } catch (_e) { /* ignore */ }
                }
                workers = [];
                idleWorkers = [];
                try { URL.revokeObjectURL(blobUrl); } catch (_e) { /* ignore */ }
            }

            function pump() {
                while (!destroyed && idleWorkers.length > 0 && queue.length > 0) {
                    var slot = idleWorkers.shift();
                    var job = queue.shift();
                    slot.currentJob = job;
                    slot.worker.postMessage({
                        type: 'run',
                        id: job.id,
                        stripHeight: job.stripHeight,
                        stripWidth: job.stripWidth,
                        buffer: job.buffer
                    }, [job.buffer]);
                }
            }

            var initPromises = [];
            for (var w = 0; w < workerCount; w++) {
                initPromises.push(new Promise(function (resolve, reject) {
                    var worker;
                    try { worker = new Worker(blobUrl); } catch (err) { reject(err); return; }
                    var slot = { worker: worker, currentJob: null };
                    var initialized = false;
                    workers.push(slot);
                    worker.onerror = function (errEvent) {
                        var err = new Error(errEvent && errEvent.message ? errEvent.message : 'FCN Worker error');
                        if (!initialized) reject(err);
                        else if (slot.currentJob) {
                            var fj = slot.currentJob;
                            slot.currentJob = null;
                            fj.reject(err);
                        }
                    };
                    worker.onmessage = function (event) {
                        var msg = event.data;
                        if (!initialized) {
                            if (msg && msg.type === 'ready') {
                                initialized = true;
                                idleWorkers.push(slot);
                                resolve(slot);
                            } else {
                                reject(new Error(msg && msg.message ? msg.message : 'FCN Worker init failed'));
                            }
                            return;
                        }
                        var job = slot.currentJob;
                        slot.currentJob = null;
                        if (!destroyed) idleWorkers.push(slot);
                        if (job) {
                            if (msg && msg.type === 'result') job.resolve(new Float32Array(msg.buffer));
                            else job.reject(new Error(msg && msg.message ? msg.message : 'FCN Worker run failed'));
                        }
                        pump();
                    };
                    var bytesCopy = modelBytes.slice(0);
                    var transfers = [bytesCopy];
                    var wasmCopy = null;
                    if (wasmBytes) {
                        wasmCopy = (w === workerCount - 1) ? wasmBytes : wasmBytes.slice(0);
                        transfers.push(wasmCopy);
                    }
                    worker.postMessage({
                        type: 'init',
                        ortUrl: ortUrl,
                        wasmRoot: wasmRootUrl,
                        modelBuffer: bytesCopy,
                        wasmBuffer: wasmCopy
                    }, transfers);
                }));
            }

            return Promise.all(initPromises).then(function () {
                return {
                    workerCount: workerCount,
                    runStrip: function (stripData, stripHeight, stripWidth) {
                        return new Promise(function (resolve, reject) {
                            if (destroyed) { reject(new Error('FCN worker pool destroyed')); return; }
                            var copy = new Float32Array(stripData.length);
                            copy.set(stripData);
                            queue.push({
                                id: nextJobId++,
                                stripHeight: stripHeight,
                                stripWidth: stripWidth,
                                buffer: copy.buffer,
                                resolve: resolve,
                                reject: reject
                            });
                            pump();
                        });
                    },
                    destroy: destroyAll
                };
            }).catch(function (err) {
                destroyAll();
                console.warn(logPrefix + ' WASM worker pool unavailable:', err && err.message ? err.message : err);
                return null;
            });
        }

        async function getSession() {
            clearIdleTimer();
            if (state.workerPool || state.session) return state.workerPool || state.session;
            if (state.failed) return null;
            var config = getConfig();
            if (!config || !config.enabled || !config.modelUrl || !global.ort || !global.ort.InferenceSession) {
                return null;
            }
            if (!state.sessionPromise) {
                var initGen = state.generation;
                state.sessionPromise = (async function () {
                    await getMetadata();
                    if (initGen !== state.generation) return null;
                    var modelBytes = null;
                    if (typeof fetch === 'function') {
                        try {
                            var resp = await fetch(config.modelUrl);
                            if (resp.ok) modelBytes = await resp.arrayBuffer();
                        } catch (_e) { /* fallback */ }
                    }
                    if (initGen !== state.generation) return null;
                    if (modelBytes) {
                        var pool = await createFcnWasmWorkerPool(config, modelBytes);
                        if (pool) {
                            if (initGen !== state.generation) {
                                try { pool.destroy(); } catch (_e) { /* ignore */ }
                                return null;
                            }
                            state.workerPool = pool;
                            state.backend = 'wasm-pool(' + pool.workerCount + 'w x 1t)';
                            if (state.activeCalls === 0) scheduleIdleRelease();
                            return pool;
                        }
                    }
                    if (initGen !== state.generation) return null;
                    var hc = (global.navigator && Number(global.navigator.hardwareConcurrency)) || 4;
                    var requestedThreads = config.wasmThreads || Math.max(1, Math.min(hc, 8));
                    var threadCounts = [];
                    if (global.crossOriginIsolated === true && requestedThreads > 1) {
                        threadCounts.push(requestedThreads);
                    }
                    threadCounts.push(1);
                    for (var i = 0; i < threadCounts.length; i++) {
                        if (initGen !== state.generation) return null;
                        try {
                            if (global.ort.env && global.ort.env.wasm) {
                                if (config.wasmRoot) global.ort.env.wasm.wasmPaths = resolveAbsoluteUrl(config.wasmRoot);
                                global.ort.env.wasm.numThreads = threadCounts[i];
                            }
                            var src = modelBytes ? new Uint8Array(modelBytes) : config.modelUrl;
                            var sess = await global.ort.InferenceSession.create(src, {
                                executionProviders: ['wasm'],
                                graphOptimizationLevel: 'all'
                            });
                            if (initGen !== state.generation) {
                                if (typeof sess.release === 'function') {
                                    try { Promise.resolve(sess.release()).catch(function () {}); } catch (_e) { /* ignore */ }
                                }
                                return null;
                            }
                            state.session = sess;
                            state.backend = 'wasm(' + threadCounts[i] + 't)';
                            if (state.activeCalls === 0) scheduleIdleRelease();
                            return sess;
                        } catch (err) {
                            console.warn(logPrefix + ' ONNX init failed:', err && err.message ? err.message : err);
                        }
                    }
                    if (initGen === state.generation) {
                        state.failed = true;
                    }
                    return null;
                })();
            }
            return state.sessionPromise;
        }

        async function getResources() {
            var res = await Promise.all([getMetadata(), getSession()]);
            if (!res[0] || !res[1]) return null;
            return { metadata: res[0], session: state.session, workerPool: state.workerPool };
        }

        async function inferStripAsync(stripData, stripHeight, stripWidth) {
            state.activeCalls++;
            clearIdleTimer();
            try {
                var resources = await getResources();
                if (!resources) return null;
                var bins = stripWidth >> 2;
                var rawOut;
                if (resources.workerPool) {
                    rawOut = await resources.workerPool.runStrip(stripData, stripHeight, stripWidth);
                } else {
                    var sess = resources.session;
                    var inName = sess.inputNames[0];
                    var outName = sess.outputNames[0];
                    var inTensor = new global.ort.Tensor('float32', stripData, [1, stripHeight, stripWidth, 1]);
                    var outputs = null;
                    try {
                        var feeds = {};
                        feeds[inName] = inTensor;
                        outputs = await sess.run(feeds, [outName]);
                        return decodeFcnLogitsToProbsDx(outputs[outName].data, bins);
                    } finally {
                        if (inTensor && typeof inTensor.dispose === 'function') { try { inTensor.dispose(); } catch (_e) {} }
                        if (outputs && outputs[outName] && typeof outputs[outName].dispose === 'function') { try { outputs[outName].dispose(); } catch (_e) {} }
                    }
                }
                return decodeFcnLogitsToProbsDx(rawOut, bins);
            } finally {
                state.activeCalls = Math.max(0, state.activeCalls - 1);
                if (state.activeCalls === 0 && (state.workerPool || state.session)) {
                    scheduleIdleRelease();
                }
            }
        }

        async function inferStripsBatchAsync(strips) {
            state.activeCalls++;
            clearIdleTimer();
            try {
                var resources = await getResources();
                if (!resources) return null;
                if (!strips || !strips.length) return [];
                if (resources.workerPool) {
                    return await Promise.all(strips.map(function (st) {
                        if (!st) return Promise.resolve(null);
                        return resources.workerPool.runStrip(st.data, st.height, st.width).then(function (rawOut) {
                            return decodeFcnLogitsToProbsDx(rawOut, st.width >> 2);
                        });
                    }));
                }
                var results = new Array(strips.length);
                var sess = resources.session;
                var inName = sess.inputNames[0];
                var outName = sess.outputNames[0];
                for (var i = 0; i < strips.length; i++) {
                    var st = strips[i];
                    if (!st) { results[i] = null; continue; }
                    var inTensor = new global.ort.Tensor('float32', st.data, [1, st.height, st.width, 1]);
                    var outputs = null;
                    try {
                        var feeds = {};
                        feeds[inName] = inTensor;
                        outputs = await sess.run(feeds, [outName]);
                        results[i] = decodeFcnLogitsToProbsDx(outputs[outName].data, st.width >> 2);
                    } finally {
                        if (inTensor && typeof inTensor.dispose === 'function') { try { inTensor.dispose(); } catch (_e) {} }
                        if (outputs && outputs[outName] && typeof outputs[outName].dispose === 'function') { try { outputs[outName].dispose(); } catch (_e) {} }
                    }
                }
                return results;
            } finally {
                state.activeCalls = Math.max(0, state.activeCalls - 1);
                if (state.activeCalls === 0 && (state.workerPool || state.session)) {
                    scheduleIdleRelease();
                }
            }
        }

        return {
            extractRectifiedAreaStrip: extractRectifiedAreaStrip,
            decodeFcnLogitsToProbsDx: decodeFcnLogitsToProbsDx,
            inferStripAsync: inferStripAsync,
            inferStripsBatchAsync: inferStripsBatchAsync,
            loadAsync: async function () {
                return getResources();
            },
            release: release,
            getMetadataSync: function () {
                return state.metadata;
            },
            isOnnxConfigured: function () {
                var config = getConfig();
                return !!(config && config.enabled);
            },
            getBackendInfo: function () {
                return state.backend || (state.failed ? 'failed' : 'uninitialized');
            }
        };
    }

    global.extractRectifiedAreaStrip = extractRectifiedAreaStrip;
    global.createFcnRuntime = createFcnRuntime;
    global.BarlineFcnCNN = createFcnRuntime({
        configName: 'BarlineFcnOnnxConfig',
        logPrefix: 'BarlineFcnCNN'
    });
    global.createPatchCnnRuntime = createPatchCnnRuntime;
    global.BarlinePatchCNN = createPatchCnnRuntime({
        modelDataName: 'BarlinePatchCnnModelData',
        configName: 'BarlinePatchCnnOnnxConfig',
        logPrefix: 'BarlinePatchCNN'
    });
})(typeof window !== 'undefined' ? window : globalThis);
