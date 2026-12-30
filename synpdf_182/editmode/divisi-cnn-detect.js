/**
 * divisi-cnn-detect.js — Browser-side 2-staff divisi CNN suite:
 *   Stage 1: divisi-pair-cnn.onnx (96x64 dual-edge 3-band crop + interior confirmation + 1D DP)
 *   Stage 2: divisi-barline-cnn.onnx (96x32 slope-deskewed 3-band crop + union candidate generator)
 *   Stage 3: divisi-mmr-presence-cnn.onnx (96x96 5-band measure + full inter-staff gap crop)
 *
 * Mirrors scripts/divisi_cnn_common.py 1:1 for sub-pixel parity between Python training and browser inference.
 */
(function (global) {
    'use strict';

    var BARLINE_H = 96;
    var BARLINE_W = 32;
    var PAIR_H = 96;
    var PAIR_LEFT_W = 40;
    var PAIR_RIGHT_W = 24;
    var PAIR_W = PAIR_LEFT_W + PAIR_RIGHT_W;
    var MMR_H = 96;
    var MMR_W = 96;
    var MMR_BANDS = [22, 16, 26, 16, 16];

    var pairSessionState = { promise: null, session: null, meta: null, failed: false };
    var barlineSessionState = { promise: null, session: null, meta: null, failed: false };
    var mmrSessionState = { promise: null, session: null, meta: null, failed: false };
    var runtimeLifecycle = { generation: 0, activeCalls: 0, idleTimer: null };

    function clearIdleTimer() {
        if (runtimeLifecycle.idleTimer) {
            if (typeof clearTimeout === 'function') clearTimeout(runtimeLifecycle.idleTimer);
            runtimeLifecycle.idleTimer = null;
        }
    }

    function releaseSessionState(state) {
        var sess = state.session;
        state.session = null;
        state.promise = null;
        if (sess && typeof sess.release === 'function') {
            try { Promise.resolve(sess.release()).catch(function () {}); } catch (_e) { /* ignore */ }
        }
    }

    function release() {
        clearIdleTimer();
        runtimeLifecycle.generation++;
        releaseSessionState(pairSessionState);
        releaseSessionState(barlineSessionState);
        releaseSessionState(mmrSessionState);
    }

    function scheduleIdleRelease(delayMs) {
        clearIdleTimer();
        if (typeof setTimeout !== 'function') return;
        runtimeLifecycle.idleTimer = setTimeout(function () {
            runtimeLifecycle.idleTimer = null;
            if (runtimeLifecycle.activeCalls === 0) release();
        }, delayMs != null ? delayMs : 30000);
    }

    function resolveAbsoluteUrl(url) {
        if (!url || typeof url !== 'string') return url;
        try {
            if (global.location && global.location.href) {
                return new URL(url, global.location.href).href;
            }
        } catch (_e) { /* ignore */ }
        return url;
    }

    function getConfig() {
        return global.DivisiCnnOnnxConfig || null;
    }

    function isAvailable() {
        var cfg = getConfig();
        return !!(cfg && cfg.enabled && cfg.barlineModelUrl && global.ort && global.ort.InferenceSession);
    }

    function isPairAvailable() {
        var cfg = getConfig();
        return !!(isAvailable() && cfg.pairModelUrl);
    }

    function isMmrAvailable() {
        var cfg = getConfig();
        return !!(isAvailable() && cfg.mmrModelUrl);
    }

    async function loadOnnxSession(state, modelUrl, metaUrl, label) {
        clearIdleTimer();
        if (state.session) return state;
        if (state.failed) return null;
        if (!modelUrl || !global.ort || !global.ort.InferenceSession) return null;
        if (!state.promise) {
            var initGen = runtimeLifecycle.generation;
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
                    if (initGen !== runtimeLifecycle.generation) return null;
                    var results = await Promise.all([
                        global.ort.InferenceSession.create(modelSource, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' }),
                        metaPromise
                    ]);
                    if (initGen !== runtimeLifecycle.generation) {
                        if (results[0] && typeof results[0].release === 'function') {
                            try { Promise.resolve(results[0].release()).catch(function () {}); } catch (_e) { /* ignore */ }
                        }
                        return null;
                    }
                    state.session = results[0];
                    state.meta = results[1];
                    if (runtimeLifecycle.activeCalls === 0) scheduleIdleRelease();
                    return state;
                } catch (err) {
                    if (initGen === runtimeLifecycle.generation) {
                        state.failed = true;
                    }
                    console.warn('[DivisiCnn] ' + label + ' init failed:', err && err.message ? err.message : err);
                    return null;
                }
            })();
        }
        return state.promise;
    }

    async function runSessionBatch(state, modelUrl, metaUrl, label, flatArr, dims) {
        runtimeLifecycle.activeCalls++;
        clearIdleTimer();
        try {
            var loaded = await loadOnnxSession(state, modelUrl, metaUrl, label);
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
            runtimeLifecycle.activeCalls = Math.max(0, runtimeLifecycle.activeCalls - 1);
            if (runtimeLifecycle.activeCalls === 0 && (pairSessionState.session || barlineSessionState.session || mmrSessionState.session)) {
                scheduleIdleRelease();
            }
        }
    }

    function staffGeomFromSystem(sys) {
        if (!sys || !sys.xs || !Array.isArray(sys.cs) || sys.cs.length < 2) return null;
        var csl = (Array.isArray(sys.csl) && sys.csl.length >= 2) ? sys.csl : sys.cs;
        var csr = (Array.isArray(sys.csr) && sys.csr.length >= 2) ? sys.csr : sys.cs;
        var x1 = Number(sys.xs.x1);
        var x2 = Number(sys.xs.x2);
        if (!Number.isFinite(x1) || !Number.isFinite(x2) || x2 <= x1 + 10) return null;
        var ltop = Number(csl[0]);
        var lbot = Number(csl[csl.length - 1]);
        var rtop = Number(csr[0]);
        var rbot = Number(csr[csr.length - 1]);
        if (!(lbot > ltop) || !(rbot > rtop)) return null;
        return { x1: x1, x2: x2, ltop: ltop, rtop: rtop, lbot: lbot, rbot: rbot };
    }

    function interpStaffAtX(staff, x) {
        var dx = staff.x2 - staff.x1;
        var t = Math.abs(dx) > 1e-6 ? (x - staff.x1) / dx : 0.0;
        if (t < 0) t = 0; else if (t > 1) t = 1;
        var top = staff.ltop + t * (staff.rtop - staff.ltop);
        var bot = staff.lbot + t * (staff.rbot - staff.lbot);
        var sp = Math.max(2.0, (bot - top) / 4.0);
        return { top: top, bot: bot, sp: sp };
    }

    function estimatePairSlope(upper, lower) {
        var sum = 0, cnt = 0;
        var arr = [upper, lower];
        for (var i = 0; i < 2; i++) {
            var st = arr[i];
            var dx = st.x2 - st.x1;
            if (dx >= 40.0) {
                var dy = 0.5 * ((st.rtop - st.ltop) + (st.rbot - st.lbot));
                sum += dy / dx;
                cnt++;
            }
        }
        if (!cnt) return 0.0;
        var s = sum / cnt;
        return s < -0.08 ? -0.08 : (s > 0.08 ? 0.08 : s);
    }

    function bilinearSampleInk(gray, gw, gh, sx, sy) {
        var x0 = Math.floor(sx);
        var y0 = Math.floor(sy);
        var fx = sx - x0;
        var fy = sy - y0;
        var x1 = x0 + 1;
        var y1 = y0 + 1;
        var v00 = (x0 >= 0 && x0 < gw && y0 >= 0 && y0 < gh) ? gray[y0 * gw + x0] : 255;
        var v01 = (x1 >= 0 && x1 < gw && y0 >= 0 && y0 < gh) ? gray[y0 * gw + x1] : 255;
        var v10 = (x0 >= 0 && x0 < gw && y1 >= 0 && y1 < gh) ? gray[y1 * gw + x0] : 255;
        var v11 = (x1 >= 0 && x1 < gw && y1 >= 0 && y1 < gh) ? gray[y1 * gw + x1] : 255;
        var top = v00 + (v01 - v00) * fx;
        var bot = v10 + (v11 - v10) * fx;
        var val = top + (bot - top) * fy;
        var ink = (255.0 - val) / 255.0;
        return ink < 0 ? 0 : (ink > 1 ? 1 : ink);
    }

    function extract3BandPatch(gray, gw, gh, xCenter, upper, lower, outW, xLeftSp, xRightSp) {
        outW = outW || BARLINE_W;
        xLeftSp = xLeftSp != null ? xLeftSp : 1.5;
        xRightSp = xRightSp != null ? xRightSp : 1.5;
        var u = interpStaffAtX(upper, xCenter);
        var l = interpStaffAtX(lower, xCenter);
        if (l.top <= u.bot - 0.5 * u.sp) return null;

        var meanSp = 0.5 * (u.sp + l.sp);
        var slope = estimatePairSlope(upper, lower);
        var yMid = 0.5 * (u.top + l.bot);

        var uY0 = u.top - 0.8 * u.sp;
        var uY1 = u.bot + 0.8 * u.sp;
        var gY0 = u.bot;
        var gY1 = Math.max(gY0 + 1.0, l.top);
        var lY0 = l.top - 0.8 * l.sp;
        var lY1 = l.bot + 0.8 * l.sp;

        var out = new Float32Array(BARLINE_H * outW);
        var dxArr = new Float32Array(outW);
        var xSpan = (xLeftSp + xRightSp) / outW;
        for (var c = 0; c < outW; c++) {
            dxArr[c] = (-xLeftSp + (c + 0.5) * xSpan) * meanSp;
        }

        for (var r = 0; r < BARLINE_H; r++) {
            var sy;
            if (r < 36) {
                sy = uY0 + (r + 0.5) * ((uY1 - uY0) / 36.0);
            } else if (r < 60) {
                sy = gY0 + (r - 36 + 0.5) * ((gY1 - gY0) / 24.0);
            } else {
                sy = lY0 + (r - 60 + 0.5) * ((lY1 - lY0) / 36.0);
            }
            var xBase = xCenter - (sy - yMid) * slope;
            var rowOff = r * outW;
            for (var c2 = 0; c2 < outW; c2++) {
                out[rowOff + c2] = bilinearSampleInk(gray, gw, gh, xBase + dxArr[c2], sy);
            }
        }
        return out;
    }

    function extract3BandPairCrop(gray, gw, gh, upper, lower) {
        var xLeft = Math.min(upper.x1, lower.x1);
        var xRight = Math.max(upper.x2, lower.x2);
        var leftView = extract3BandPatch(gray, gw, gh, xLeft, upper, lower, PAIR_LEFT_W, 3.0, 1.5);
        var rightView = extract3BandPatch(gray, gw, gh, xRight, upper, lower, PAIR_RIGHT_W, 1.5, 1.0);
        if (!leftView || !rightView) return null;
        var out = new Float32Array(PAIR_H * PAIR_W);
        for (var r = 0; r < PAIR_H; r++) {
            out.set(leftView.subarray(r * PAIR_LEFT_W, (r + 1) * PAIR_LEFT_W), r * PAIR_W);
            out.set(rightView.subarray(r * PAIR_RIGHT_W, (r + 1) * PAIR_RIGHT_W), r * PAIR_W + PAIR_LEFT_W);
        }
        return out;
    }

    function resizeBandToInk(gray, gw, gh, ix0, ix1, iy0, iy1, dstW, dstH, out, outRowOffset) {
        var pw = ix1 - ix0;
        var ph = iy1 - iy0;
        if (pw <= 0 || ph <= 0) return;
        var useArea = pw > dstW || ph > dstH;
        if (useArea) {
            var scaleX = pw / dstW;
            var scaleY = ph / dstH;
            var hTmp = new Float32Array(ph * dstW);
            for (var sy = 0; sy < ph; sy++) {
                var gy = iy0 + sy;
                var inY = gy >= 0 && gy < gh;
                var gRow = gy * gw + ix0;
                var tmpRow = sy * dstW;
                for (var dx = 0; dx < dstW; dx++) {
                    var sx0 = dx * scaleX;
                    var sx1 = (dx + 1) * scaleX;
                    var xLo = Math.floor(sx0);
                    var xHi = Math.min(pw, Math.ceil(sx1));
                    var sum = 0, wSum = 0;
                    for (var sx = xLo; sx < xHi; sx++) {
                        var wx = (sx + 1 < sx1 ? sx + 1 : sx1) - (sx > sx0 ? sx : sx0);
                        var pxVal = inY ? gray[gRow + sx] : 255;
                        sum += pxVal * wx;
                        wSum += wx;
                    }
                    hTmp[tmpRow + dx] = wSum > 0 ? sum / wSum : 255;
                }
            }
            for (var dy = 0; dy < dstH; dy++) {
                var sy0 = dy * scaleY;
                var sy1 = (dy + 1) * scaleY;
                var yLo = Math.floor(sy0);
                var yHi = Math.min(ph, Math.ceil(sy1));
                var dstRow = (outRowOffset + dy) * dstW;
                for (var dx2 = 0; dx2 < dstW; dx2++) {
                    var vSum = 0, wySum = 0;
                    for (var sy2 = yLo; sy2 < yHi; sy2++) {
                        var wy = (sy2 + 1 < sy1 ? sy2 + 1 : sy1) - (sy2 > sy0 ? sy2 : sy0);
                        vSum += hTmp[sy2 * dstW + dx2] * wy;
                        wySum += wy;
                    }
                    var val = wySum > 0 ? Math.round(vSum / wySum) : 255;
                    out[dstRow + dx2] = (255.0 - val) / 255.0;
                }
            }
        } else {
            for (var by = 0; by < dstH; by++) {
                var fy = (by + 0.5) * (ph / dstH) - 0.5;
                var yLo2 = Math.max(0, Math.min(ph - 1, Math.floor(fy)));
                var yHi2 = Math.max(0, Math.min(ph - 1, yLo2 + 1));
                var ty = Math.max(0, Math.min(1, fy - yLo2));
                var gyLo = iy0 + yLo2;
                var gyHi = iy0 + yHi2;
                var dstRow2 = (outRowOffset + by) * dstW;
                for (var bx = 0; bx < dstW; bx++) {
                    var fx = (bx + 0.5) * (pw / dstW) - 0.5;
                    var xLo2 = Math.max(0, Math.min(pw - 1, Math.floor(fx)));
                    var xHi2 = Math.max(0, Math.min(pw - 1, xLo2 + 1));
                    var tx = Math.max(0, Math.min(1, fx - xLo2));
                    var p00 = (gyLo >= 0 && gyLo < gh) ? gray[gyLo * gw + ix0 + xLo2] : 255;
                    var p01 = (gyLo >= 0 && gyLo < gh) ? gray[gyLo * gw + ix0 + xHi2] : 255;
                    var p10 = (gyHi >= 0 && gyHi < gh) ? gray[gyHi * gw + ix0 + xLo2] : 255;
                    var p11 = (gyHi >= 0 && gyHi < gh) ? gray[gyHi * gw + ix0 + xHi2] : 255;
                    var v0 = p00 + (p01 - p00) * tx;
                    var v1 = p10 + (p11 - p10) * tx;
                    var interp = Math.round(v0 + (v1 - v0) * ty);
                    out[dstRow2 + bx] = (255.0 - interp) / 255.0;
                }
            }
        }
    }

    function extractDivisiMmrCrop(gray, gw, gh, x0, x1, upper, lower) {
        var ix0 = Math.max(0, Math.round(x0));
        var ix1 = Math.min(gw, Math.round(x1));
        if (ix1 - ix0 < 4) return null;
        var xm = 0.5 * (ix0 + ix1);
        var u = interpStaffAtX(upper, xm);
        var l = interpStaffAtX(lower, xm);
        if (l.top <= u.bot) return null;
        var ranges = [
            [u.top - 3.6 * u.sp, u.top, MMR_BANDS[0]],
            [u.top, u.bot, MMR_BANDS[1]],
            [u.bot, l.top, MMR_BANDS[2]],
            [l.top, l.bot, MMR_BANDS[3]],
            [l.bot, l.bot + 1.4 * l.sp, MMR_BANDS[4]]
        ];
        var out = new Float32Array(MMR_H * MMR_W);
        var rowOff = 0;
        for (var i = 0; i < ranges.length; i++) {
            var iy0 = Math.round(ranges[i][0]);
            var iy1 = Math.max(iy0 + 1, Math.round(ranges[i][1]));
            resizeBandToInk(gray, gw, gh, ix0, ix1, iy0, iy1, MMR_W, ranges[i][2], out, rowOff);
            rowOff += ranges[i][2];
        }
        return out;
    }

    function singleStaffBarlinePeaks(gray, gw, gh, staff, darkThresh) {
        darkThresh = darkThresh || 195;
        var x1 = Math.max(2, Math.round(staff.x1) + 2);
        var x2 = Math.min(gw - 3, Math.round(staff.x2) - 2);
        if (x2 <= x1 + 4) return { xs: [], scores: [] };

        var dxSpan = staff.x2 - staff.x1;
        var slope = dxSpan >= 40 ? Math.max(-0.08, Math.min(0.08, 0.5 * ((staff.rtop - staff.ltop) + (staff.rbot - staff.lbot)) / dxSpan)) : 0;
        var len = x2 - x1 + 1;
        var cov = new Float32Array(len);
        var score = new Float32Array(len);
        var fracsLen = 17;

        for (var i = 0; i < len; i++) {
            var x = x1 + i;
            var t = dxSpan > 1 ? Math.max(0, Math.min(1, (x - staff.x1) / dxSpan)) : 0;
            var top = staff.ltop + t * (staff.rtop - staff.ltop);
            var bot = staff.lbot + t * (staff.rbot - staff.lbot);
            var ymid = 0.5 * (top + bot);
            var span = bot - top;
            var hit = 0;
            var inkSum = 0;
            for (var k = 0; k < fracsLen; k++) {
                var f = 0.05 + (0.90 * k) / (fracsLen - 1);
                var y = Math.max(0, Math.min(gh - 1, Math.round(top + f * span)));
                var xf = Math.round(x - (y - ymid) * slope);
                var row = y * gw;
                var x0 = xf < 0 ? 0 : (xf >= gw ? gw - 1 : xf);
                var xm1 = x0 > 0 ? x0 - 1 : 0;
                var xp1 = x0 + 1 < gw ? x0 + 1 : gw - 1;
                var g0 = gray[row + x0];
                var gMin = g0 < gray[row + xm1] ? g0 : gray[row + xm1];
                if (gray[row + xp1] < gMin) gMin = gray[row + xp1];
                if (gMin < darkThresh) hit++;
                inkSum += (255.0 - g0) / 255.0;
            }
            var cVal = hit / fracsLen;
            cov[i] = cVal;
            score[i] = cVal * 0.75 + (inkSum / fracsLen) * 0.25;
        }

        var candX = [], candSc = [];
        var runStart = -1;
        for (var j = 0; j <= len; j++) {
            var active = j < len && cov[j] >= 0.65;
            if (active && runStart < 0) {
                runStart = j;
            } else if (!active && runStart >= 0) {
                var runEnd = j;
                // Bridge 1-px gap if next pixel is active
                if (j + 1 < len && cov[j + 1] >= 0.65) continue;
                var runLen = runEnd - runStart;
                if (runLen <= 6) {
                    var bestIdx = runStart;
                    for (var m = runStart + 1; m < runEnd; m++) {
                        if (score[m] > score[bestIdx]) bestIdx = m;
                    }
                    candX.push(x1 + bestIdx);
                    candSc.push(score[bestIdx]);
                } else {
                    for (var p = runStart; p < runEnd; p++) {
                        var lo = Math.max(0, p - 2), hi = Math.min(len - 1, p + 2);
                        var isMax = true;
                        for (var q = lo; q <= hi; q++) {
                            if (score[q] > score[p] + 1e-6) { isMax = false; break; }
                        }
                        if (isMax && (!candX.length || (x1 + p) - candX[candX.length - 1] >= 3)) {
                            candX.push(x1 + p);
                            candSc.push(score[p]);
                        }
                    }
                }
                runStart = -1;
            }
        }
        return { xs: candX, scores: candSc };
    }

    function gapStrokePeaks(gray, gw, gh, upper, lower, darkThresh, covMin) {
        darkThresh = darkThresh || 195;
        covMin = covMin != null ? covMin : 0.60;
        var x1 = Math.max(2, Math.round(Math.max(upper.x1, lower.x1)) + 2);
        var x2 = Math.min(gw - 3, Math.round(Math.min(upper.x2, lower.x2)) - 2);
        if (x2 <= x1 + 4) return { xs: [], scores: [] };

        var slope = estimatePairSlope(upper, lower);
        var len = x2 - x1 + 1;
        var cov = new Float32Array(len);
        var score = new Float32Array(len);
        var du = Math.max(1.0, upper.x2 - upper.x1);
        var dl = Math.max(1.0, lower.x2 - lower.x1);
        var fracsLen = 16;

        for (var i = 0; i < len; i++) {
            var x = x1 + i;
            var tu = Math.max(0, Math.min(1, (x - upper.x1) / du));
            var tl = Math.max(0, Math.min(1, (x - lower.x1) / dl));
            var uTop = upper.ltop + tu * (upper.rtop - upper.ltop);
            var uBot = upper.lbot + tu * (upper.rbot - upper.lbot);
            var lTop = lower.ltop + tl * (lower.rtop - lower.ltop);
            var lBot = lower.lbot + tl * (lower.rbot - lower.lbot);
            var yMid = 0.5 * (uTop + lBot);
            var gapSpan = Math.max(1.0, lTop - uBot);
            var hit = 0;
            var inkSum = 0;
            for (var k = 0; k < fracsLen; k++) {
                var f = 0.08 + (0.84 * k) / (fracsLen - 1);
                var y = Math.max(0, Math.min(gh - 1, Math.round(uBot + f * gapSpan)));
                var xf = Math.round(x - (y - yMid) * slope);
                var row = y * gw;
                var x0 = xf < 0 ? 0 : (xf >= gw ? gw - 1 : xf);
                var xm1 = x0 > 0 ? x0 - 1 : 0;
                var xp1 = x0 + 1 < gw ? x0 + 1 : gw - 1;
                var g0 = gray[row + x0];
                var gMin = g0 < gray[row + xm1] ? g0 : gray[row + xm1];
                if (gray[row + xp1] < gMin) gMin = gray[row + xp1];
                if (gMin < darkThresh) hit++;
                inkSum += (255.0 - g0) / 255.0;
            }
            var cVal = hit / fracsLen;
            cov[i] = cVal;
            score[i] = cVal * 0.75 + (inkSum / fracsLen) * 0.25;
        }

        var candX = [], candSc = [];
        var runStart = -1;
        for (var j = 0; j <= len; j++) {
            var active = j < len && cov[j] >= covMin;
            if (active && runStart < 0) runStart = j;
            else if (!active && runStart >= 0) {
                if (j + 1 < len && cov[j + 1] >= covMin) continue;
                var bestIdx = runStart;
                for (var m = runStart + 1; m < j; m++) {
                    if (score[m] > score[bestIdx]) bestIdx = m;
                }
                candX.push(x1 + bestIdx);
                candSc.push(score[bestIdx]);
                runStart = -1;
            }
        }
        return { xs: candX, scores: candSc };
    }

    function proposeDivisiBarlineCandidates(gray, gw, gh, upper, lower) {
        var slope = estimatePairSlope(upper, lower);
        var uP = singleStaffBarlinePeaks(gray, gw, gh, upper, 195);
        var lP = singleStaffBarlinePeaks(gray, gw, gh, lower, 195);
        var gP = gapStrokePeaks(gray, gw, gh, upper, lower, 195, 0.60);

        var uMidY = 0.25 * (upper.ltop + upper.rtop + upper.lbot + upper.rbot);
        var lMidY = 0.25 * (lower.ltop + lower.rtop + lower.lbot + lower.rbot);
        var jointMidY = 0.5 * (0.5 * (upper.ltop + upper.rtop) + 0.5 * (lower.lbot + lower.rbot));

        var items = [];
        var uAdj = (uMidY - jointMidY) * slope;
        var lAdj = (lMidY - jointMidY) * slope;
        for (var i = 0; i < uP.xs.length; i++) items.push({ x: Math.round(uP.xs[i] + uAdj), sc: uP.scores[i] });
        for (var j = 0; j < lP.xs.length; j++) items.push({ x: Math.round(lP.xs[j] + lAdj), sc: lP.scores[j] });
        for (var k = 0; k < gP.xs.length; k++) items.push({ x: gP.xs[k], sc: gP.scores[k] + 0.15 });
        if (!items.length) return [];

        items.sort(function (a, b) { return a.x - b.x; });
        var xLo = Math.round(Math.max(upper.x1, lower.x1)) + 2;
        var xHi = Math.round(Math.min(upper.x2, lower.x2)) - 2;
        var spU = Number.isFinite(upper.spatium) ? upper.spatium : 0.5 * ((upper.lbot - upper.ltop) + (upper.rbot - upper.rtop)) / 4.0;
        var spL = Number.isFinite(lower.spatium) ? lower.spatium : 0.5 * ((lower.lbot - lower.ltop) + (lower.rbot - lower.rtop)) / 4.0;
        var sp = 0.5 * (spU + spL);
        var mergeDist = sp > 16 ? Math.max(2, Math.round(sp * 0.15)) : 2;
        var merged = [];
        for (var m = 0; m < items.length; m++) {
            var it = items[m];
            if (it.x < xLo || it.x > xHi) continue;
            if (merged.length && it.x - merged[merged.length - 1].x <= mergeDist) {
                if (it.sc > merged[merged.length - 1].sc) merged[merged.length - 1] = it;
            } else {
                merged.push({ x: it.x, sc: it.sc });
            }
        }
        return merged.map(function (item) { return item.x; });
    }

    function measureGapBarlineCoverage(gray, gw, gh, upper, lower, xCenter) {
        var slope = estimatePairSlope(upper, lower);
        var u = interpStaffAtX(upper, xCenter);
        var l = interpStaffAtX(lower, xCenter);
        var sp = Math.max(2.0, 0.5 * (u.sp + l.sp));
        var y0 = Math.round(u.bot + 0.15 * sp);
        var y1 = Math.round(l.top - 0.15 * sp);
        var total = y1 - y0;
        if (total < 4) return 0;
        var yMid = 0.5 * (u.top + l.bot);
        var halfWin = sp > 16 ? 2 : 1;
        var dark = 0;
        for (var y = y0; y < y1; y++) {
            if (y < 0 || y >= gh) continue;
            var cx = Math.round(xCenter - (y - yMid) * slope);
            var xLo = Math.max(0, cx - halfWin);
            var xHi = Math.min(gw - 1, cx + halfWin);
            var rowOff = y * gw;
            var hit = false;
            for (var x = xLo; x <= xHi; x++) {
                if (gray[rowOff + x] < 185) { hit = true; break; }
            }
            if (hit) dark++;
        }
        return dark / total;
    }

    function countInteriorGapBridges(gray, gw, gh, upper, lower) {
        var spU = 0.5 * ((upper.lbot - upper.ltop) + (upper.rbot - upper.rtop)) / 4.0;
        var spL = 0.5 * ((lower.lbot - lower.ltop) + (lower.rbot - lower.rtop)) / 4.0;
        var sp = Math.max(2.0, 0.5 * (spU + spL));
        var gP = gapStrokePeaks(gray, gw, gh, upper, lower, 165, 0.60);
        var xLo = Math.max(upper.x1, lower.x1) + 2.5 * sp;
        var xHi = Math.min(upper.x2, lower.x2) - 2.5 * sp;
        var clusters = [];
        for (var i = 0; i < gP.xs.length; i++) {
            var x = gP.xs[i];
            if (x < xLo || x > xHi) continue;
            if (!clusters.length || x - clusters[clusters.length - 1] >= 2.5 * sp) clusters.push(x);
        }
        return clusters;
    }

    /**
     * Globally optimal non-overlapping 2-staff pairing via 1D DP over N staves.
     * scores[i] = log-odds > 0 for pairing (i, i+1), or -Infinity if ineligible.
     * Returns array of pair start indices [i0, i1, ...].
     */
    function solveOptimalNonOverlappingPairs(nStaves, pairWeights) {
        if (nStaves < 2) return [];
        var dp = new Float64Array(nStaves + 1);
        var take = new Uint8Array(nStaves + 1);
        for (var i = nStaves - 2; i >= 0; i--) {
            var skip = dp[i + 1];
            var w = pairWeights[i];
            if (Number.isFinite(w) && w > 0 && (w + dp[i + 2] > skip)) {
                dp[i] = w + dp[i + 2];
                take[i] = 1;
            } else {
                dp[i] = skip;
                take[i] = 0;
            }
        }
        var picked = [];
        for (var j = 0; j < nStaves - 1;) {
            if (take[j]) {
                picked.push(j);
                j += 2;
            } else {
                j += 1;
            }
        }
        return picked;
    }

    async function detectDivisiBarlinesCnnAsync(gray, gw, gh, upperSys, lowerSys, options) {
        options = options || {};
        var upper = upperSys.ltop != null ? upperSys : staffGeomFromSystem(upperSys);
        var lower = lowerSys.ltop != null ? lowerSys : staffGeomFromSystem(lowerSys);
        if (!upper || !lower) return null;

        var cfg = getConfig() || {};
        var predictFn = typeof options.barlinePredictFn === 'function'
            ? options.barlinePredictFn
            : async function (flatArr, count) {
                return runSessionBatch(barlineSessionState, cfg.barlineModelUrl, cfg.barlineMetaUrl, 'barline', flatArr, [count, BARLINE_H, BARLINE_W, 1]);
            };

        var spU = 0.5 * ((upper.lbot - upper.ltop) + (upper.rbot - upper.rtop)) / 4.0;
        var spL = 0.5 * ((lower.lbot - lower.ltop) + (lower.rbot - lower.rtop)) / 4.0;
        var meanSp = Math.max(4.0, 0.5 * (spU + spL));
        var xLeftEnd = Math.min(upper.x1, lower.x1);
        var xRightEnd = Math.max(upper.x2, lower.x2);

        var rawCands = proposeDivisiBarlineCandidates(gray, gw, gh, upper, lower);
        var cands = [];
        for (var i = 0; i < rawCands.length; i++) {
            var c = rawCands[i];
            if (c > xLeftEnd + 3.0 * meanSp && c < xRightEnd - 3.0 * meanSp) cands.push(c);
        }

        var threshold = typeof options.threshold === 'number'
            ? options.threshold
            : (barlineSessionState.meta && barlineSessionState.meta.crop_config && typeof barlineSessionState.meta.crop_config.threshold === 'number'
                ? barlineSessionState.meta.crop_config.threshold
                : 0.50);

        if (!cands.length) {
            return {
                barlines: [Math.round(xLeftEnd), Math.round(xRightEnd)],
                diagnostics: [],
                threshold: threshold
            };
        }

        var patchArea = BARLINE_H * BARLINE_W;
        var validCands = [];
        var patches = [];
        for (var ci = 0; ci < cands.length; ci++) {
            var p = extract3BandPatch(gray, gw, gh, cands[ci], upper, lower, BARLINE_W, 1.5, 1.5);
            if (!p) continue;
            validCands.push(cands[ci]);
            patches.push(p);
        }
        if (!patches.length) {
            return {
                barlines: [Math.round(xLeftEnd), Math.round(xRightEnd)],
                diagnostics: [],
                threshold: threshold
            };
        }

        var batch = new Float32Array(patches.length * patchArea);
        for (var bi = 0; bi < patches.length; bi++) batch.set(patches[bi], bi * patchArea);
        var scores = await predictFn(batch, patches.length);
        if (!scores) return null;

        // Re-read calibrated threshold from metadata if session just initialized
        if (typeof options.threshold !== 'number' && barlineSessionState.meta &&
            barlineSessionState.meta.crop_config && typeof barlineSessionState.meta.crop_config.threshold === 'number') {
            threshold = barlineSessionState.meta.crop_config.threshold;
        }

        // NMS suppression (matches single-staff BarlineDetectV2 minimum barline gap)
        var minDist = Math.max(6, Math.round(3.0 * meanSp));
        var diag = new Array(validCands.length);
        var accepted = [];
        for (var k = 0; k < validCands.length; k++) {
            var sc = Number(scores[k]);
            var ok = Number.isFinite(sc) && sc >= threshold;
            var entry = {
                x: validCands[k],
                score: sc,
                cnnScore: sc,
                valid: ok,
                vetoReason: ok ? 'accepted_divisi_cnn' : 'cnn_low_score',
                suppressed: false
            };
            diag[k] = entry;
            if (ok) accepted.push(entry);
        }

        accepted.sort(function (a, b) { return b.score - a.score; });
        var kept = [];
        for (var a = 0; a < accepted.length; a++) {
            var cand = accepted[a];
            var conflict = false;
            for (var b = 0; b < kept.length; b++) {
                if (Math.abs(kept[b].x - cand.x) < minDist) {
                    conflict = true;
                    break;
                }
            }
            if (conflict) {
                cand.valid = false;
                cand.suppressed = true;
                cand.vetoReason = 'nms_suppressed';
            } else {
                kept.push(cand);
            }
        }

        var barlines = [Math.round(xLeftEnd)];
        kept.sort(function (a, b) { return a.x - b.x; });
        for (var ki = 0; ki < kept.length; ki++) barlines.push(kept[ki].x);
        barlines.push(Math.round(xRightEnd));

        return {
            barlines: barlines,
            diagnostics: diag,
            threshold: threshold
        };
    }

    /**
     * Evaluate all adjacent staff pairs on a page using Stage-1 divisi-pair-cnn + interior Stage-2 confirmation
     * and return globally optimal non-overlapping 2-staff pair indices (leaving 3+ chains to existing fallback).
     */
    async function selectDivisiPairsCnnAsync(gray, gw, gh, staffSystems, suppressedFn, options) {
        options = options || {};
        var n = staffSystems.length;
        if (n < 2) return [];

        var cfg = getConfig() || {};
        var pairPredictFn = typeof options.pairPredictFn === 'function'
            ? options.pairPredictFn
            : async function (flatArr, count) {
                return runSessionBatch(pairSessionState, cfg.pairModelUrl, cfg.pairMetaUrl, 'pair', flatArr, [count, PAIR_H, PAIR_W, 1]);
            };

        var geoms = staffSystems.map(staffGeomFromSystem);
        var eligible = [];
        var crops = [];
        for (var i = 0; i < n - 1; i++) {
            var a = geoms[i], b = geoms[i + 1];
            if (!a || !b) continue;
            if (suppressedFn && (suppressedFn(staffSystems[i]) || suppressedFn(staffSystems[i + 1]))) continue;
            var spA = 0.5 * ((a.lbot - a.ltop) + (a.rbot - a.rtop)) / 4.0;
            var spB = 0.5 * ((b.lbot - b.ltop) + (b.rbot - b.rtop)) / 4.0;
            if (spA < 4 || spB < 4) continue;
            var spRatio = Math.min(spA, spB) / Math.max(spA, spB);
            if (spRatio < 0.72) continue;
            var wA = a.x2 - a.x1, wB = b.x2 - b.x1;
            var ov = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1);
            var ovRatio = ov / Math.max(1, Math.min(wA, wB));
            if (ovRatio < 0.70) continue;
            var spM = 0.5 * (spA + spB);
            var gapSp = (0.5 * (b.ltop + b.rtop) - 0.5 * (a.lbot + a.rbot)) / spM;
            if (gapSp < 0.8 || gapSp > 18.0) continue;
            var crop = extract3BandPairCrop(gray, gw, gh, a, b);
            if (!crop) continue;
            eligible.push({ idx: i, upper: a, lower: b, spRatio: spRatio, ovRatio: ovRatio, gapSp: gapSp });
            crops.push(crop);
        }
        if (!eligible.length) return [];

        var cropArea = PAIR_H * PAIR_W;
        var batch = new Float32Array(crops.length * cropArea);
        for (var c = 0; c < crops.length; c++) batch.set(crops[c], c * cropArea);
        var probs = await pairPredictFn(batch, crops.length);
        if (!probs) return null;

        var pairWeights = new Float64Array(n - 1);
        for (var k = 0; k < n - 1; k++) pairWeights[k] = -Infinity;
        var pairInfoByIdx = {};

        for (var e = 0; e < eligible.length; e++) {
            var item = eligible[e];
            var pEdge = Number(probs[e]);
            var bridges = countInteriorGapBridges(gray, gw, gh, item.upper, item.lower);
            var effP = pEdge;
            var cachedBarResult = null;

            // Interior Stage-2 confirmation for no-bracket divisi:
            // Only rescue when >= 2 detected interior barlines actually continue solidly (>=85% ink)
            // straight across the inter-staff gap (eliminating false positives from coincidental
            // barline alignment + unrelated note stems/dynamics in the gap).
            if (pEdge < 0.50 && bridges.length >= 2 && item.ovRatio >= 0.85 && item.spRatio >= 0.80) {
                cachedBarResult = await detectDivisiBarlinesCnnAsync(gray, gw, gh, item.upper, item.lower, options);
                var interiorBars = cachedBarResult && Array.isArray(cachedBarResult.barlines) && cachedBarResult.barlines.length > 2
                    ? cachedBarResult.barlines.slice(1, -1)
                    : [];
                var solidGapBars = 0;
                for (var bi = 0; bi < interiorBars.length; bi++) {
                    if (measureGapBarlineCoverage(gray, gw, gh, item.upper, item.lower, Math.abs(interiorBars[bi])) >= 0.85) {
                        solidGapBars++;
                    }
                }
                if (solidGapBars >= 2 && solidGapBars * 2 >= interiorBars.length) {
                    effP = Math.max(pEdge, 0.72);
                }
            }

            if (effP >= 0.50) {
                var pClip = Math.max(1e-4, Math.min(1 - 1e-4, effP));
                pairWeights[item.idx] = Math.log(pClip / (1.0 - pClip));
                pairInfoByIdx[item.idx] = {
                    idx: item.idx,
                    pEdge: pEdge,
                    effP: effP,
                    bridges: bridges,
                    cachedBarResult: cachedBarResult
                };
            }
        }

        // Exclude contiguous chains of 3+ positive pairs (i.e. >= 2 adjacent positive edges -> 3+ staves)
        // from 2-staff pairing, while attaching chain metadata so buildDivisiDetectionJobsAsync can
        // auto-group strongly braced 3-4 staff divisi even with 0-2 interior barlines.
        var multiChains = [];
        var positiveMask = new Uint8Array(n - 1);
        for (var pm = 0; pm < n - 1; pm++) {
            if (pairWeights[pm] > 0) positiveMask[pm] = 1;
        }
        for (var run = 0; run < n - 1;) {
            if (!positiveMask[run]) { run++; continue; }
            var runEnd = run;
            while (runEnd + 1 < n - 1 && positiveMask[runEnd + 1]) runEnd++;
            if (runEnd - run >= 1) {
                // >= 2 consecutive positive edges => 3+ connected staves; suppress all edges in chain
                var chainEdges = [];
                var minEdgeP = 1.0;
                for (var clr = run; clr <= runEnd; clr++) {
                    pairWeights[clr] = -Infinity;
                    var info = pairInfoByIdx[clr];
                    var ep = info ? info.pEdge : 0;
                    if (ep < minEdgeP) minEdgeP = ep;
                    chainEdges.push({
                        idx: clr,
                        pEdge: ep,
                        effP: info ? info.effP : 0,
                        bridges: info && info.bridges ? info.bridges : []
                    });
                }
                multiChains.push({
                    start: run,
                    end: runEnd + 1,
                    staffCount: runEnd - run + 2,
                    minEdgeP: minEdgeP,
                    edges: chainEdges
                });
            }
            run = runEnd + 1;
        }

        var chosen = solveOptimalNonOverlappingPairs(n, pairWeights);
        var result = chosen.map(function (idx) { return pairInfoByIdx[idx]; });
        result.multiChains = multiChains;
        return result;
    }

    var api = {
        BARLINE_H: BARLINE_H,
        BARLINE_W: BARLINE_W,
        PAIR_H: PAIR_H,
        PAIR_W: PAIR_W,
        MMR_H: MMR_H,
        MMR_W: MMR_W,
        isAvailable: isAvailable,
        isPairAvailable: isPairAvailable,
        isMmrAvailable: isMmrAvailable,
        loadAsync: async function () {
            var cfg = getConfig();
            if (!cfg || !cfg.enabled) return null;
            var tasks = [];
            if (cfg.barlineModelUrl) tasks.push(loadOnnxSession(barlineSessionState, cfg.barlineModelUrl, cfg.barlineMetaUrl, 'barline'));
            if (cfg.pairModelUrl) tasks.push(loadOnnxSession(pairSessionState, cfg.pairModelUrl, cfg.pairMetaUrl, 'pair'));
            if (cfg.mmrModelUrl) tasks.push(loadOnnxSession(mmrSessionState, cfg.mmrModelUrl, cfg.mmrMetaUrl, 'mmr'));
            return Promise.all(tasks);
        },
        release: release,
        predictMmrPresenceAsync: async function (crops) {
            if (!crops || !crops.length) return new Float32Array(0);
            var cfg = getConfig() || {};
            var area = MMR_H * MMR_W;
            var batch = new Float32Array(crops.length * area);
            for (var i = 0; i < crops.length; i++) batch.set(crops[i], i * area);
            return runSessionBatch(mmrSessionState, cfg.mmrModelUrl, cfg.mmrMetaUrl, 'mmr', batch, [crops.length, MMR_H, MMR_W, 1]);
        },
        staffGeomFromSystem: staffGeomFromSystem,
        interpStaffAtX: interpStaffAtX,
        estimatePairSlope: estimatePairSlope,
        extract3BandPatch: extract3BandPatch,
        extract3BandPairCrop: extract3BandPairCrop,
        extractDivisiMmrCrop: extractDivisiMmrCrop,
        measureGapBarlineCoverage: measureGapBarlineCoverage,
        proposeDivisiBarlineCandidates: proposeDivisiBarlineCandidates,
        countInteriorGapBridges: countInteriorGapBridges,
        solveOptimalNonOverlappingPairs: solveOptimalNonOverlappingPairs,
        detectDivisiBarlinesCnnAsync: detectDivisiBarlinesCnnAsync,
        selectDivisiPairsCnnAsync: selectDivisiPairsCnnAsync
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
    if (global) {
        global.SynpdfDivisiCnn = api;
    }
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this));
