/**
 * fullscore-cnn-detect.js — Browser & Worker Full-Score & Chamber-Score CNN pipeline:
 *   Stage 0: Multi-band 5-line comb staff discovery (handles 30-staff pages, 1px vector PDFs, mixed piano+string sizes, skew)
 *   Stage 1: fullscore-break-cnn.onnx (96x64x1 slope-deskewed dual-edge 3-band adjacent-staff system grouping)
 *   Stage 2: Skew- & wobble-tracking Viterbi DP candidate generator + fullscore-barline-cnn.onnx (128x32x3 seam-aligned mean/max/staff-mask CNN)
 *
 * CNN inputs mirror scripts/fullscore_cnn_common.py. Edit Mode also tracks system edges and retains display paths.
 */
(function (global) {
    'use strict';

    var BREAK_H = 96;
    var BREAK_LEFT_W = 40;
    var BREAK_RIGHT_W = 24;
    var BREAK_W = BREAK_LEFT_W + BREAK_RIGHT_W; // 64

    var FS_BAR_H = 128;
    var FS_BAR_W = 32;
    var FS_BAR_C = 3;

    var breakSessionState = { promise: null, session: null, meta: null, failed: false };
    var barlineSessionState = { promise: null, session: null, meta: null, failed: false };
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
        releaseSessionState(breakSessionState);
        releaseSessionState(barlineSessionState);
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
        return global.FullScoreCnnOnnxConfig || null;
    }

    function isAvailable() {
        var cfg = getConfig();
        return !!(cfg && cfg.enabled && cfg.barlineModelUrl && global.ort && global.ort.InferenceSession);
    }

    function isBreakAvailable() {
        var cfg = getConfig();
        return !!(isAvailable() && cfg.breakModelUrl);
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
                    console.warn('[FullScoreCnn] ' + label + ' init failed:', err && err.message ? err.message : err);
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
            if (runtimeLifecycle.activeCalls === 0 && (breakSessionState.session || barlineSessionState.session)) {
                scheduleIdleRelease();
            }
        }
    }

    async function loadAsync() {
        var cfg = getConfig();
        if (!cfg || !cfg.enabled) return false;
        var results = await Promise.all([
            loadOnnxSession(breakSessionState, cfg.breakModelUrl, cfg.breakMetaUrl, 'break'),
            loadOnnxSession(barlineSessionState, cfg.barlineModelUrl, cfg.barlineMetaUrl, 'barline')
        ]);
        return !!(results[0] && results[1]);
    }

    // -------------------------------------------------------------------------
    // Math & Sampling Helpers (1:1 parity with scripts/fullscore_cnn_common.py)
    // -------------------------------------------------------------------------

    function medianNum(arr) {
        if (!arr || !arr.length) return 0;
        var s = arr.slice().sort(function (a, b) { return a - b; });
        var m = s.length >> 1;
        return (s.length & 1) ? s[m] : 0.5 * (s[m - 1] + s[m]);
    }

    function percentileNum(arr, p) {
        if (!arr || !arr.length) return 0;
        var s = arr.slice().sort(function (a, b) { return a - b; });
        var idx = (p / 100.0) * (s.length - 1);
        var lo = Math.floor(idx);
        var hi = Math.min(s.length - 1, lo + 1);
        var frac = idx - lo;
        return s[lo] + (s[hi] - s[lo]) * frac;
    }

    function maxFilter1D(arr, size) {
        var n = arr.length;
        var out = new Float32Array(n);
        if (n === 0 || size <= 1) {
            out.set(arr);
            return out;
        }
        // Match scipy maximum_filter1d(mode='nearest', origin=0 if odd else -1):
        // Window for index i covers [i - halfL .. i + halfR] where halfL = floor((size - 1) / 2), halfR = floor(size / 2)
        var halfL = (size - 1) >> 1;
        var halfR = size >> 1;
        for (var i = 0; i < n; i++) {
            var a = i - halfL;
            var b = i + halfR;
            if (a < 0) a = 0;
            if (b >= n) b = n - 1;
            var mv = arr[a];
            for (var j = a + 1; j <= b; j++) {
                if (arr[j] > mv) mv = arr[j];
            }
            out[i] = mv;
        }
        return out;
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

    function estimateStavesSlope(staves) {
        var slopes = [];
        for (var i = 0; i < staves.length; i++) {
            var st = staves[i];
            var dx = st.x2 - st.x1;
            if (dx >= 40.0) {
                var dy = 0.5 * ((st.rtop - st.ltop) + (st.rbot - st.lbot));
                slopes.push(dy / dx);
            }
        }
        if (!slopes.length) return 0.0;
        var s = medianNum(slopes);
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

    function linRegSlopeIntercept(xs, ys) {
        var n = xs.length;
        if (n < 2) return { slope: 0, intercept: n ? ys[0] : 0 };
        var mx = 0, my = 0;
        for (var i = 0; i < n; i++) { mx += xs[i]; my += ys[i]; }
        mx /= n; my /= n;
        var num = 0, den = 0;
        for (var j = 0; j < n; j++) {
            var dx = xs[j] - mx;
            num += dx * (ys[j] - my);
            den += dx * dx;
        }
        var slope = den > 1e-9 ? num / den : 0;
        return { slope: slope, intercept: my - slope * mx };
    }

    // -------------------------------------------------------------------------
    // Stage 0: Multi-band 5-line Comb Staff Discovery
    // -------------------------------------------------------------------------

    function verifyStaffLines(gray, gw, gh, st) {
        var x1 = Math.max(0, Math.round(st.x1));
        var x2 = Math.min(gw - 1, Math.round(st.x2));
        var sp = Math.max(2.0, st.sp);
        var step = gw >= 1200 ? 2 : 1;
        var n = Math.floor((x2 - x1) / step) + 1;
        if (n < 10) return false;
        var dx = Math.max(1.0, st.x2 - st.x1);
        var tol = Math.max(1, Math.min(3, Math.round(0.28 * sp)));
        var inv255 = 1.0 / 255.0;

        var lineRuns = new Array(5);
        var lineInkSum = 0.0;
        var allDark = new Uint8Array(n);

        for (var k = 0; k < 5; k++) {
            var kOff = k * sp;
            var bestR = 0, curR = 0, gap = 0;
            var inkSumK = 0.0;
            for (var i = 0; i < n; i++) {
                var x = x1 + i * step;
                var t = (x - st.x1) / dx;
                var yk = Math.round(st.ltop + t * (st.rtop - st.ltop) + kOff);
                var yLo = yk - tol;
                var yHi = yk + tol;
                if (yLo < 0) yLo = 0;
                if (yHi >= gh) yHi = gh - 1;
                var minG = 255;
                for (var yy = yLo; yy <= yHi; yy++) {
                    var gv = gray[yy * gw + x];
                    if (gv < minG) minG = gv;
                }
                inkSumK += (255 - minG) * inv255;
                if (minG <= 220) {
                    allDark[i]++;
                    curR++;
                    gap = 0;
                    if (curR > bestR) bestR = curR;
                } else {
                    gap++;
                    if (gap <= 1 && curR > 0) {
                        curR++;
                    } else {
                        curR = 0;
                    }
                }
            }
            lineInkSum += inkSumK / n;
            lineRuns[k] = (bestR * step) / sp;
        }

        var spaceInkSum = 0.0;
        for (var s = 0; s < 4; s++) {
            var sOff = (s + 0.5) * sp;
            var sInk = 0.0;
            for (var i2 = 0; i2 < n; i2++) {
                var x2s = x1 + i2 * step;
                var t2 = (x2s - st.x1) / dx;
                var ys = Math.round(st.ltop + t2 * (st.rtop - st.ltop) + sOff);
                if (ys < 0) ys = 0; else if (ys >= gh) ys = gh - 1;
                sInk += (255 - gray[ys * gw + x2s]) * inv255;
            }
            spaceInkSum += sInk / n;
        }

        var sortedRuns = lineRuns.slice().sort(function (a, b) { return a - b; });
        var secondMinRun = sortedRuns[1];
        var medRun = sortedRuns[2];
        var cnt4 = 0;
        for (var j = 0; j < n; j++) {
            if (allDark[j] >= 4) cnt4++;
        }
        var frac4 = cnt4 / n;
        var contrast = (lineInkSum * 0.2) - (spaceInkSum * 0.25);

        var spanSp = Math.max(1.0, (x2 - x1) / sp);
        var minMedRun = Math.min(10.0, Math.max(5.5, spanSp * 0.55));
        var minSminRun = Math.min(6.5, Math.max(4.5, spanSp * 0.42));
        return medRun >= minMedRun && secondMinRun >= minSminRun && frac4 >= 0.35 && contrast >= 0.12;
    }

    function fitStaffHorizontalBounds(gray, gw, gh, yMidTop, sp, slope) {
        var cx = gw * 0.5;
        var tol = Math.max(2, Math.min(5, Math.round(0.35 * sp)));
        var xStride = gw >= 1200 ? 2 : 1;
        var activeIndices = [];
        var inkThreshGray = 219; // (255 - 219) / 255 = 0.141
        for (var x = 0; x < gw; x += xStride) {
            var yBase = yMidTop + (x - cx) * slope;
            var hits = 0;
            for (var k = 0; k < 5; k++) {
                var yk = Math.round(yBase + k * sp);
                var yLo = yk - tol;
                var yHi = yk + tol;
                if (yLo < 0) yLo = 0;
                if (yHi >= gh) yHi = gh - 1;
                var minGray = 255;
                for (var yy = yLo; yy <= yHi; yy++) {
                    var gVal = gray[yy * gw + x];
                    if (gVal < minGray) minGray = gVal;
                }
                if (minGray <= inkThreshGray) hits++;
            }
            if (hits >= 3) activeIndices.push(x);
        }

        var minActive = Math.max(10, Math.floor((gw * 0.08) / xStride));
        if (activeIndices.length < minActive) return null;

        var maxGap = Math.max(10, Math.round(2.0 * sp));
        var spans = [];
        var sStart = activeIndices[0];
        var sPrev = activeIndices[0];
        var sCnt = xStride;
        for (var i = 1; i < activeIndices.length; i++) {
            var cur = activeIndices[i];
            if (cur - sPrev > maxGap) {
                spans.push([sStart, sPrev, sCnt]);
                sStart = cur;
                sCnt = xStride;
            } else {
                sCnt += xStride;
            }
            sPrev = cur;
        }
        spans.push([sStart, sPrev, sCnt]);

        var bigGap = Math.max(24, Math.round(6.5 * sp));
        var minSup = Math.max(10, Math.floor(1.5 * sp));
        var merged = [spans[0]];
        for (var j = 1; j < spans.length; j++) {
            var prev = merged[merged.length - 1];
            var spn = spans[j];
            if (spn[0] - prev[1] <= bigGap && prev[2] >= minSup && spn[2] >= minSup) {
                prev[1] = spn[1];
                prev[2] += spn[2];
            } else {
                merged.push(spn);
            }
        }

        var best = merged[0];
        for (var m = 1; m < merged.length; m++) {
            if ((merged[m][1] - merged[m][0]) > (best[1] - best[0])) best = merged[m];
        }
        var x1 = best[0], x2 = best[1], activeCnt = best[2];
        if ((x2 - x1) < Math.max(40, Math.floor(gw * 0.12))) return null;
        if (activeCnt / Math.max(1.0, x2 - x1) < 0.35) return null;

        var ltop = yMidTop + (x1 - cx) * slope;
        var rtop = yMidTop + (x2 - cx) * slope;
        var st = {
            x1: x1,
            x2: x2,
            ltop: ltop,
            rtop: rtop,
            lbot: ltop + 4.0 * sp,
            rbot: rtop + 4.0 * sp,
            sp: sp
        };
        if (!verifyStaffLines(gray, gw, gh, st)) return null;
        return st;
    }

    function detectStavesAtSp(bandProf, bandXc, gw, gh, sp, thresh) {
        var hValid = gh - Math.ceil(4.0 * sp) - 2;
        if (hValid <= 20) return [];
        var nBands = bandProf.length;
        var maxWin = sp >= 9.0 ? 3 : 2;
        var bandResp = new Array(nBands);

        var lineOffs = [0, Math.round(sp), Math.round(2 * sp), Math.round(3 * sp), Math.round(4 * sp)];
        var spaceOffs = [Math.round(0.5 * sp), Math.round(1.5 * sp), Math.round(2.5 * sp), Math.round(3.5 * sp)];

        for (var b = 0; b < nBands; b++) {
            var bp = bandProf[b];
            var srcOn = maxFilter1D(bp, maxWin);
            var resp = new Float32Array(hValid);
            for (var y = 0; y < hValid; y++) {
                var l0 = srcOn[y + lineOffs[0]];
                var l1 = srcOn[y + lineOffs[1]];
                var l2 = srcOn[y + lineOffs[2]];
                var l3 = srcOn[y + lineOffs[3]];
                var l4 = srcOn[y + lineOffs[4]];
                var onMean = (l0 + l1 + l2 + l3 + l4) * 0.2;
                var offMean = (bp[y + spaceOffs[0]] + bp[y + spaceOffs[1]] + bp[y + spaceOffs[2]] + bp[y + spaceOffs[3]]) * 0.25;
                var contrast = onMean - offMean;
                if (contrast <= 0.06) continue;
                // Find 2nd smallest of the 5 lines
                var m1 = l0, m2 = 1e9;
                var arr = [l1, l2, l3, l4];
                for (var k = 0; k < 4; k++) {
                    var v = arr[k];
                    if (v < m1) { m2 = m1; m1 = v; }
                    else if (v < m2) { m2 = v; }
                }
                if (m2 > offMean + 0.025) resp[y] = contrast;
            }
            bandResp[b] = resp;
        }

        var win = Math.max(5, Math.round(3.6 * sp));
        var bandPeaks = new Array(nBands);
        for (var b2 = 0; b2 < nBands; b2++) {
            var r2 = bandResp[b2];
            var lm = maxFilter1D(r2, win);
            var pks = [];
            for (var y2 = 0; y2 < hValid; y2++) {
                if (r2[y2] > thresh && r2[y2] >= lm[y2] - 1e-7) {
                    if (y2 > 0 && r2[y2 - 1] >= r2[y2]) continue;
                    pks.push([y2, r2[y2]]);
                }
            }
            bandPeaks[b2] = pks;
        }

        var tracks = [];
        var maxDyUnit = Math.max(5.0, 0.9 * sp);
        for (var b3 = 0; b3 < nBands; b3++) {
            var used = new Set();
            var pList = bandPeaks[b3];
            for (var pi = 0; pi < pList.length; pi++) {
                var py = pList[pi][0], psc = pList[pi][1];
                var bestTi = -1, bestDy = 1e9;
                for (var ti = 0; ti < tracks.length; ti++) {
                    if (used.has(ti)) continue;
                    var pts = tracks[ti].pts;
                    var last = pts[pts.length - 1];
                    var db = b3 - last[0];
                    if (db <= 0 || db > 3) continue;
                    var predY = last[1];
                    if (pts.length >= 2) {
                        predY = last[1] + ((last[1] - pts[0][1]) / (last[0] - pts[0][0])) * db;
                    }
                    var dy = Math.abs(py - predY);
                    if (dy <= maxDyUnit * db && dy < bestDy) {
                        bestDy = dy;
                        bestTi = ti;
                    }
                }
                if (bestTi >= 0) {
                    tracks[bestTi].pts.push([b3, py, psc]);
                    used.add(bestTi);
                } else {
                    tracks.push({ pts: [[b3, py, psc]] });
                }
            }
        }

        var out = [];
        for (var t = 0; t < tracks.length; t++) {
            var tpts = tracks[t].pts;
            var scSum = 0;
            for (var q = 0; q < tpts.length; q++) scSum += tpts[q][2];
            var meanSc = scSum / tpts.length;
            if (tpts.length >= 2 || (tpts.length === 1 && meanSc >= 0.18)) {
                var slope = 0.0, yMid = tpts[0][1];
                if (tpts.length >= 2) {
                    var xs = [], ys = [];
                    for (var q2 = 0; q2 < tpts.length; q2++) {
                        xs.push(bandXc[tpts[q2][0]]);
                        ys.push(tpts[q2][1]);
                    }
                    var reg = linRegSlopeIntercept(xs, ys);
                    slope = reg.slope < -0.08 ? -0.08 : (reg.slope > 0.08 ? 0.08 : reg.slope);
                    yMid = reg.intercept + slope * (gw * 0.5);
                }
                out.push({
                    yMidTop: yMid,
                    sp: sp,
                    slope: slope,
                    support: tpts.length,
                    score: meanSc * tpts.length
                });
            }
        }
        return out;
    }

    function discoverFullScoreStaves(gray, gw, gh, options) {
        options = options || {};
        var scaleW = gw / 2000.0;
        var minSp = options.minSp != null ? options.minSp : Math.max(3.0, Math.round(4.5 * scaleW * 4) / 4.0);
        var maxSp = options.maxSp != null ? options.maxSp : Math.max(18.0, Math.round(32.0 * scaleW * 4) / 4.0);

        var nBands = 6;
        var x0All = Math.floor(gw * 0.08);
        var x1All = Math.floor(gw * 0.92);
        var bw = (x1All - x0All) / nBands;
        var bandProf = new Array(nBands);
        var bandXc = new Float32Array(nBands);

        var bandStride = gw >= 1200 ? 2 : 1;
        for (var b = 0; b < nBands; b++) {
            var xa = Math.floor(x0All + b * bw);
            var xb = Math.max(xa + 1, Math.floor(x0All + (b + 1) * bw));
            var nCols = Math.ceil((xb - xa) / bandStride);
            var invW = 1.0 / (nCols * 255.0);
            var prof = new Float32Array(gh);
            for (var y = 0; y < gh; y++) {
                var rowBase = y * gw;
                var darkSum = 0;
                for (var x = xa; x < xb; x += bandStride) {
                    darkSum += 255 - gray[rowBase + x];
                }
                prof[y] = darkSum * invW;
            }
            bandProf[b] = prof;
            bandXc[b] = 0.5 * (xa + xb);
        }

        var midRaw = [bandProf[1], bandProf[2], bandProf[3], bandProf[4]];
        var midMax2 = [
            maxFilter1D(midRaw[0], 2),
            maxFilter1D(midRaw[1], 2),
            maxFilter1D(midRaw[2], 2),
            maxFilter1D(midRaw[3], 2)
        ];

        var spStep = gw >= 1500 ? 0.25 : 0.20;
        var bestSp = 10.0 * scaleW;
        var bestSc = 0.0;
        var spCurve = [];
        var maxBReuse = new Float32Array(gh);

        function evalSpCandidate(sp) {
            var hValid = gh - Math.ceil(4.0 * sp) - 2;
            if (hValid <= 20) return null;
            var srcOn = sp >= 7.5 * scaleW ? midMax2 : midRaw;
            var l0 = 0, l1 = Math.round(sp), l2 = Math.round(2 * sp), l3 = Math.round(3 * sp), l4 = Math.round(4 * sp);
            var s0 = Math.round(0.5 * sp), s1 = Math.round(1.5 * sp), s2 = Math.round(2.5 * sp), s3 = Math.round(3.5 * sp);
            var maxB = maxBReuse.subarray(0, hValid);
            maxB.fill(0);

            for (var mb = 0; mb < 4; mb++) {
                var sOn = srcOn[mb];
                var sRaw = midRaw[mb];
                for (var y2 = 0; y2 < hValid; y2++) {
                    var a0 = sOn[y2 + l0];
                    var a1 = sOn[y2 + l1];
                    var a2 = sOn[y2 + l2];
                    var a3 = sOn[y2 + l3];
                    var a4 = sOn[y2 + l4];
                    var onMin = a0 < a1 ? a0 : a1;
                    if (a2 < onMin) onMin = a2;
                    if (a3 < onMin) onMin = a3;
                    if (a4 < onMin) onMin = a4;
                    var offMean = (sRaw[y2 + s0] + sRaw[y2 + s1] + sRaw[y2 + s2] + sRaw[y2 + s3]) * 0.25;
                    if (onMin <= offMean + 0.035) continue;
                    var contrast = (a0 + a1 + a2 + a3 + a4) * 0.2 - offMean;
                    if (contrast <= 0.075) continue;
                    var rVal = contrast * Math.sqrt(onMin > 1 ? 1 : (onMin < 0 ? 0 : onMin));
                    if (rVal > maxB[y2]) maxB[y2] = rVal;
                }
            }

            var lmWin = Math.max(5, Math.round(3.5 * sp));
            var lm = maxFilter1D(maxB, lmWin);
            var pkSum = 0, pkCnt = 0;
            for (var y3 = 0; y3 < hValid; y3++) {
                if (maxB[y3] > 0.04 && maxB[y3] >= lm[y3] - 1e-7) {
                    if (y3 > 0 && maxB[y3 - 1] >= maxB[y3]) continue;
                    pkSum += maxB[y3];
                    pkCnt++;
                }
            }
            var sc = pkCnt > 0 ? pkSum * (pkSum / pkCnt) : 0.0;
            return [sp, sc, pkCnt];
        }

        // Two-pass coarse-to-fine spatium search (~3x faster, identical precision)
        var coarseStep = Math.max(spStep * 3, 0.75);
        var coarseRes = [];
        var seenSp = new Set();
        for (var spC = minSp; spC <= maxSp + 1e-6; spC += coarseStep) {
            var spKey = Math.round(spC / spStep) * spStep;
            var resC = evalSpCandidate(spKey);
            if (!resC) break;
            seenSp.add(Math.round(spKey * 100));
            coarseRes.push(resC);
            spCurve.push(resC);
            if (resC[1] > bestSc) { bestSc = resC[1]; bestSp = resC[0]; }
        }
        // Refine around top 4 coarse peaks at exact spStep resolution
        coarseRes.sort(function (a, b) { return b[1] - a[1]; });
        var refineCenters = coarseRes.slice(0, 4);
        for (var rcI = 0; rcI < refineCenters.length; rcI++) {
            var cSp = refineCenters[rcI][0];
            for (var spF = Math.max(minSp, cSp - coarseStep); spF <= Math.min(maxSp, cSp + coarseStep) + 1e-6; spF += spStep) {
                var fKey = Math.round(spF / spStep) * spStep;
                var fTag = Math.round(fKey * 100);
                if (seenSp.has(fTag)) continue;
                seenSp.add(fTag);
                var resF = evalSpCandidate(fKey);
                if (!resF) continue;
                spCurve.push(resF);
                if (resF[1] > bestSc) { bestSc = resF[1]; bestSp = resF[0]; }
            }
        }

        if (bestSc <= 0.015) return [];

        var rawCands = detectStavesAtSp(bandProf, bandXc, gw, gh, bestSp, 0.085);

        // Secondary staff size check (e.g., Piano Trio/Quartet/Quintet or solo/ossia staves)
        var bestSecSp = null, bestSecSc = 0;
        for (var ci = 0; ci < spCurve.length; ci++) {
            var csp = spCurve[ci][0], csc = spCurve[ci][1], ccnt = spCurve[ci][2];
            if (ccnt >= 2 && (csp < bestSp * 0.78 || csp > bestSp * 1.25) && csc >= bestSc * 0.14) {
                if (csc > bestSecSc) { bestSecSc = csc; bestSecSp = csp; }
            }
        }
        if (bestSecSp !== null) {
            var extra = detectStavesAtSp(bandProf, bandXc, gw, gh, bestSecSp, 0.10);
            for (var ei = 0; ei < extra.length; ei++) rawCands.push(extra[ei]);
        }

        var fitted = [];
        for (var ri = 0; ri < rawCands.length; ri++) {
            var rc = rawCands[ri];
            var st = fitStaffHorizontalBounds(gray, gw, gh, rc.yMidTop, rc.sp, rc.slope);
            if (!st) continue;
            st._score = rc.score;
            fitted.push(st);
        }
        if (!fitted.length) return [];

        fitted.sort(function (a, b) {
            return 0.5 * (a.ltop + a.rtop) - 0.5 * (b.ltop + b.rtop);
        });

        var dedup = [];
        for (var di = 0; di < fitted.length; di++) {
            var curSt = fitted[di];
            var stTop = 0.5 * (curSt.ltop + curSt.rtop);
            var stBot = 0.5 * (curSt.lbot + curSt.rbot);
            if (dedup.length) {
                var prevSt = dedup[dedup.length - 1];
                var pTop = 0.5 * (prevSt.ltop + prevSt.rtop);
                var pBot = 0.5 * (prevSt.lbot + prevSt.rbot);
                var overlap = Math.min(stBot, pBot) - Math.max(stTop, pTop);
                var minSpPair = Math.min(curSt.sp, prevSt.sp);
                if (overlap > -0.25 * minSpPair || (stTop - pTop) < 3.6 * minSpPair) {
                    if (curSt._score > prevSt._score) dedup[dedup.length - 1] = curSt;
                    continue;
                }
            }
            dedup.push(curSt);
        }
        for (var fi = 0; fi < dedup.length; fi++) delete dedup[fi]._score;
        return dedup;
    }

    // -------------------------------------------------------------------------
    // Stage 1: System-Break Cropper & Grouping
    // -------------------------------------------------------------------------

    function extract3BandEdgeView(gray, gw, gh, xCenter, upper, lower, outW, xLeftSp, xRightSp) {
        var u = interpStaffAtX(upper, xCenter);
        var l = interpStaffAtX(lower, xCenter);
        if (l.top <= u.bot - 0.5 * u.sp) return null;
        var meanSp = 0.5 * (u.sp + l.sp);
        var slope = estimateStavesSlope([upper, lower]);
        var yMid = 0.5 * (u.top + l.bot);

        var uY0 = u.top - 0.8 * u.sp;
        var uY1 = u.bot + 0.8 * u.sp;
        var gY0 = u.bot;
        var gY1 = Math.max(gY0 + 1.0, l.top);
        var lY0 = l.top - 0.8 * l.sp;
        var lY1 = l.bot + 0.8 * l.sp;

        var out = new Float32Array(BREAK_H * outW);
        var dxArr = new Float32Array(outW);
        var xSpan = (xLeftSp + xRightSp) / outW;
        for (var c = 0; c < outW; c++) {
            dxArr[c] = (-xLeftSp + (c + 0.5) * xSpan) * meanSp;
        }

        for (var r = 0; r < BREAK_H; r++) {
            var sy;
            if (r < 36) sy = uY0 + (r + 0.5) * ((uY1 - uY0) / 36.0);
            else if (r < 60) sy = gY0 + (r - 36 + 0.5) * ((gY1 - gY0) / 24.0);
            else sy = lY0 + (r - 60 + 0.5) * ((lY1 - lY0) / 36.0);
            var xBase = xCenter - (sy - yMid) * slope;
            var rowOff = r * outW;
            for (var c2 = 0; c2 < outW; c2++) {
                out[rowOff + c2] = bilinearSampleInk(gray, gw, gh, xBase + dxArr[c2], sy);
            }
        }
        return out;
    }

    function extractBreakCrop(gray, gw, gh, upper, lower) {
        var xLeft = Math.min(upper.x1, lower.x1);
        var xRight = Math.max(upper.x2, lower.x2);
        var leftView = extract3BandEdgeView(gray, gw, gh, xLeft, upper, lower, BREAK_LEFT_W, 3.2, 1.8);
        var rightView = extract3BandEdgeView(gray, gw, gh, xRight, upper, lower, BREAK_RIGHT_W, 1.5, 1.0);
        if (!leftView || !rightView) return null;
        var out = new Float32Array(BREAK_H * BREAK_W);
        for (var r = 0; r < BREAK_H; r++) {
            out.set(leftView.subarray(r * BREAK_LEFT_W, (r + 1) * BREAK_LEFT_W), r * BREAK_W);
            out.set(rightView.subarray(r * BREAK_RIGHT_W, (r + 1) * BREAK_RIGHT_W), r * BREAK_W + BREAK_LEFT_W);
        }
        return out;
    }

    async function predictBreaksAsync(flatArr, count) {
        var cfg = getConfig();
        if (!cfg || !cfg.breakModelUrl) return null;
        return runSessionBatch(breakSessionState, cfg.breakModelUrl, cfg.breakMetaUrl, 'break', flatArr, [count, BREAK_H, BREAK_W, 1]);
    }

    function measureGapSpine(gray, gw, gh, upper, lower, slope) {
        var sp = Math.max(2.0, 0.5 * (upper.sp + lower.sp));
        var yA = 0.5 * (upper.lbot + upper.rbot);
        var yB = 0.5 * (lower.ltop + lower.rtop);
        var gapH = yB - yA;
        if (gapH < 0.8 * sp) return { left: 1.0, right: 1.0, mid: 0.0 };

        var nRows = 17;
        var yMid = 0.5 * (yA + yB);
        var ys = new Float32Array(nRows);
        for (var r = 0; r < nRows; r++) {
            ys[r] = yA + (0.12 + (0.76 * r) / (nRows - 1)) * gapH;
        }

        function maxBandSpine(xa, xb) {
            var xaI = Math.max(2, Math.round(xa));
            var xbI = Math.min(gw - 3, Math.round(xb));
            var len = xbI - xaI;
            if (len <= 0) return 0.0;
            var hits = new Uint8Array(len);
            for (var ri = 0; ri < nRows; ri++) {
                var yyF = ys[ri];
                var yy = Math.round(yyF);
                if (yy < 0 || yy >= gh) continue;
                var rowOff = yy * gw;
                var xSh = Math.round(-(yyF - yMid) * slope);
                for (var c = 0; c < len; c++) {
                    var xi = xaI + c + xSh;
                    if (xi < 2) xi = 2; else if (xi > gw - 3) xi = gw - 3;
                    var p = rowOff + xi;
                    var mg = gray[p];
                    if (gray[p - 1] < mg) mg = gray[p - 1];
                    if (gray[p + 1] < mg) mg = gray[p + 1];
                    if (gray[p - 2] < mg) mg = gray[p - 2];
                    if (gray[p + 2] < mg) mg = gray[p + 2];
                    if (mg <= 215) hits[c]++;
                }
            }
            var best = 0;
            for (var c2 = 0; c2 < len; c2++) {
                if (hits[c2] > best) best = hits[c2];
            }
            return best / nRows;
        }

        var leftSpine = maxBandSpine(Math.min(upper.x1, lower.x1) - 2.5 * sp, Math.max(upper.x1, lower.x1) + 6.0 * sp);
        var rightSpine = maxBandSpine(Math.min(upper.x2, lower.x2) - 3.5 * sp, Math.max(upper.x2, lower.x2) + 2.5 * sp);
        var ix0 = Math.max(upper.x1, lower.x1) + 4.0 * sp;
        var ix1 = Math.min(upper.x2, lower.x2) - 3.0 * sp;
        var midSpine = ix1 > ix0 + 20.0 ? maxBandSpine(ix0, ix1) : 0.0;
        return { left: leftSpine, right: rightSpine, mid: midSpine };
    }

    function applyGapSpineGate(prob, spine) {
        var bestEdge = spine.left > spine.right ? spine.left : spine.right;
        if (bestEdge < 0.65 && spine.mid < 0.75) {
            return prob < 0.10 ? prob : 0.10;
        }
        if (spine.left >= 0.94 && spine.right >= 0.85 && prob >= 0.15) {
            return prob > 0.85 ? prob : 0.85;
        }
        return prob;
    }

    async function groupFullScoreSystemsAsync(gray, gw, gh, staves, options) {
        options = options || {};
        var n = staves.length;
        if (n === 0) return [];
        if (n === 1) return [{ staves: [staves[0]], breakProbs: [], minUncertainProb: null }];

        var crops = [];
        var validIdx = [];
        for (var i = 0; i < n - 1; i++) {
            var crop = extractBreakCrop(gray, gw, gh, staves[i], staves[i + 1]);
            if (crop) {
                crops.push(crop);
                validIdx.push(i);
            }
        }

        var probs = new Float32Array(n - 1);
        probs.fill(1.0);
        var th = 0.5;
        if (options.breakThreshold != null) th = options.breakThreshold;
        else if (breakSessionState.meta && breakSessionState.meta.crop_config && typeof breakSessionState.meta.crop_config.threshold === 'number') {
            th = breakSessionState.meta.crop_config.threshold;
        }

        if (crops.length > 0) {
            var patchLen = BREAK_H * BREAK_W;
            var flat = new Float32Array(crops.length * patchLen);
            for (var c = 0; c < crops.length; c++) flat.set(crops[c], c * patchLen);
            var predFn = typeof options.breakPredictFn === 'function' ? options.breakPredictFn : predictBreaksAsync;
            var out = await predFn(flat, crops.length);
            if (out && out.length >= crops.length) {
                if (options.breakThreshold == null && breakSessionState.meta && breakSessionState.meta.crop_config && typeof breakSessionState.meta.crop_config.threshold === 'number') {
                    th = breakSessionState.meta.crop_config.threshold;
                }
                for (var k = 0; k < validIdx.length; k++) {
                    probs[validIdx[k]] = out[k];
                }
            }
        }

        if (!options.skipSpineGate) {
            var pageSlope = estimateStavesSlope(staves);
            for (var si = 0; si < n - 1; si++) {
                var spine = measureGapSpine(gray, gw, gh, staves[si], staves[si + 1], pageSlope);
                probs[si] = applyGapSpineGate(probs[si], spine);
            }
        }

        // In a reduction, another small solo staff followed by a full-size
        // piano pair starts a new system, even when the page is tightly set.
        if (options.piano) {
            for (var k = 2; k + 2 < n; k++) {
                var pairSp = Math.min(staves[k - 2].sp, staves[k - 1].sp, staves[k + 1].sp, staves[k + 2].sp);
                if (staves[k].sp < 0.78 * pairSp) probs[k - 1] = 0;
            }
        }

        var groups = [];
        var cur = [staves[0]];
        var curProbs = [];
        for (var j = 0; j < n - 1; j++) {
            var pSame = probs[j];
            if (pSame >= th) {
                cur.push(staves[j + 1]);
                curProbs.push(pSame);
            } else {
                groups.push({
                    staves: cur,
                    internalProbs: curProbs,
                    breakAfterProb: pSame
                });
                cur = [staves[j + 1]];
                curProbs = [];
            }
        }
        groups.push({
            staves: cur,
            internalProbs: curProbs,
            breakAfterProb: null
        });

        // Annotate each group with its tightest/most uncertain boundary probability for Exception Review
        for (var gi = 0; gi < groups.length; gi++) {
            var g = groups[gi];
            var prevBreak = gi > 0 ? groups[gi - 1].breakAfterProb : null;
            var nextBreak = g.breakAfterProb;
            var minInternal = g.internalProbs.length ? Math.min.apply(null, g.internalProbs) : null;
            var worstConf = 1.0;
            var uncertainReason = null;
            if (prevBreak !== null && prevBreak > 0.15 && (1.0 - prevBreak) < worstConf) {
                worstConf = 1.0 - prevBreak;
                uncertainReason = 'top_break';
            }
            if (nextBreak !== null && nextBreak > 0.15 && (1.0 - nextBreak) < worstConf) {
                worstConf = 1.0 - nextBreak;
                uncertainReason = 'bottom_break';
            }
            if (minInternal !== null && minInternal < 0.85 && minInternal < worstConf) {
                worstConf = minInternal;
                uncertainReason = 'internal_link';
            }
            // Identify the most likely internal split gap (lowest internal prob; ties broken by largest vertical gap)
            var suggestedSplitY = null;
            if (g.staves.length >= 2 && g.internalProbs.length === g.staves.length - 1) {
                var bestIdx = -1;
                var bestProb = Infinity;
                var bestGapH = -1;
                for (var ipi = 0; ipi < g.internalProbs.length; ipi++) {
                    var ip = g.internalProbs[ipi];
                    var stU = g.staves[ipi];
                    var stL = g.staves[ipi + 1];
                    var gapH = 0.5 * (stL.ltop + stL.rtop) - 0.5 * (stU.lbot + stU.rbot);
                    if (ip < bestProb - 0.02 || (Math.abs(ip - bestProb) <= 0.02 && gapH > bestGapH)) {
                        bestProb = ip;
                        bestGapH = gapH;
                        bestIdx = ipi;
                    }
                }
                if (bestIdx >= 0) {
                    var uSt = g.staves[bestIdx];
                    var lSt = g.staves[bestIdx + 1];
                    suggestedSplitY = Math.round(0.25 * (uSt.lbot + uSt.rbot + lSt.ltop + lSt.rtop));
                }
            }
            g.systemConf = worstConf;
            g.uncertainReason = uncertainReason;
            g.minInternalProb = minInternal;
            g.suggestedSplitY = suggestedSplitY;
            g.breakThreshold = th;
        }
        return groups;
    }

    // -------------------------------------------------------------------------
    // System Left-Margin Spine Refinement & Open-Staff Courtesy End Trimming
    // -------------------------------------------------------------------------

    function colVerticalSpine(gray, gw, gh, staves, xc, slope, yMid) {
        var K = staves.length;
        if (K === 0) return { staffCov: 0.0, gapCov: 0.0 };
        var staffHits = 0;
        for (var k = 0; k < K; k++) {
            var st = staves[k];
            var yt = 0.5 * (st.ltop + st.rtop);
            var yb = 0.5 * (st.lbot + st.rbot);
            var ym = 0.5 * (yt + yb);
            var hk = Math.max(4.0, yb - yt);
            var xi = Math.round(xc - (ym - yMid) * slope);
            if (xi < 2 || xi > gw - 3) continue;
            var hits = 0;
            for (var si = 0; si < 9; si++) {
                var yy = Math.round(yt + (0.05 + (0.90 * si) / 8.0) * hk);
                if (yy >= 0 && yy < gh) {
                    var p = yy * gw + xi;
                    var mg = gray[p];
                    if (gray[p - 1] < mg) mg = gray[p - 1];
                    if (gray[p + 1] < mg) mg = gray[p + 1];
                    if (mg <= 215) hits++;
                }
            }
            if (hits >= 7) staffHits++;
        }
        if (K === 1) return { staffCov: staffHits, gapCov: 1.0 };
        var gapHits = 0;
        var validGaps = 0;
        for (var g = 0; g < K - 1; g++) {
            var ya = 0.5 * (staves[g].lbot + staves[g].rbot);
            var yb2 = 0.5 * (staves[g + 1].ltop + staves[g + 1].rtop);
            var ghGap = yb2 - ya;
            if (ghGap < 3.0) continue;
            validGaps++;
            var ym2 = 0.5 * (ya + yb2);
            var xi2 = Math.round(xc - (ym2 - yMid) * slope);
            if (xi2 < 2 || xi2 > gw - 3) continue;
            var ghits = 0;
            for (var gi2 = 0; gi2 < 7; gi2++) {
                var yy2 = Math.round(ya + (0.15 + (0.70 * gi2) / 6.0) * ghGap);
                if (yy2 >= 0 && yy2 < gh) {
                    var p2 = yy2 * gw + xi2;
                    var mg2 = gray[p2];
                    if (gray[p2 - 2] < mg2) mg2 = gray[p2 - 2];
                    if (gray[p2 - 1] < mg2) mg2 = gray[p2 - 1];
                    if (gray[p2 + 1] < mg2) mg2 = gray[p2 + 1];
                    if (gray[p2 + 2] < mg2) mg2 = gray[p2 + 2];
                    if (mg2 <= 215) ghits++;
                }
            }
            if (ghits >= 5) gapHits++;
        }
        return {
            staffCov: staffHits / K,
            gapCov: validGaps > 0 ? gapHits / validGaps : 1.0
        };
    }

    function staffLinePresence(gray, gw, gh, staves, xa, xb) {
        var xaI = Math.max(0, Math.round(xa));
        var xbI = Math.min(gw, Math.round(xb));
        var len = xbI - xaI;
        if (len <= 1 || !staves.length) return 0.0;
        var hits = 0;
        var midX = 0.5 * (xaI + xbI);
        for (var k = 0; k < staves.length; k++) {
            var st = staves[k];
            var sp = Math.max(2.0, st.sp);
            var tol = Math.max(1, Math.min(3, Math.round(0.25 * sp)));
            var dx = Math.max(1.0, st.x2 - st.x1);
            var t = (midX - st.x1) / dx;
            if (t < 0) t = 0; else if (t > 1) t = 1;
            var lineHits = 0;
            for (var li = 0; li < 5; li++) {
                var yl = st.ltop + li * sp;
                var yr = st.rtop + li * sp;
                var yy = Math.round(yl + t * (yr - yl));
                var y0 = Math.max(0, yy - tol);
                var y1 = Math.min(gh, yy + tol + 1);
                if (y1 <= y0) continue;
                var darkCols = 0;
                for (var x = xaI; x < xbI; x++) {
                    var dark = false;
                    for (var y = y0; y < y1; y++) {
                        if (gray[y * gw + x] <= 225) { dark = true; break; }
                    }
                    if (dark) darkCols++;
                }
                if (darkCols / len >= 0.65) lineHits++;
            }
            if (lineHits >= 4) hits++;
        }
        return hits / staves.length;
    }

    // A scan can shear vertically even when all five staff lines are level.
    // Follow the opening/closing stroke through alternating staff and gap bands
    // without forcing it to be perpendicular to the staves.
    function traceSystemEdge(gray, gw, gh, staves, bounds, left) {
        var sp = bounds.sp, n = staves.length;
        if (n < 2) return null;
        var reach = Math.max(3 * sp, 0.035 * (bounds.yBot - bounds.yTop));
        var start = Math.max(1, Math.floor((left ? bounds.x1 : bounds.x2) - reach));
        var end = Math.min(gw - 2, Math.ceil(left
            ? Math.min(bounds.x2 - 4 * sp, bounds.x1 + Math.min(0.32 * gw, 40 * sp))
            : bounds.x2 + reach));
        var width = end - start + 1;
        if (width < 3) return null;

        var bands = [], back = [], prev = new Float32Array(width);
        var radius = Math.max(1, Math.round(0.35 * sp));
        var step = Math.max(2, Math.ceil(0.25 * sp));
        for (var k = 0; k < 2 * n - 1; k++) {
            var st = staves[k >> 1], gap = k % 2;
            var ink = new Float32Array(width);
            for (var i = 0; i < width; i++) {
                var x = start + i;
                var lines = interpStaffAtX(st, x);
                var top = gap ? lines.bot : lines.top;
                var bot = gap ? interpStaffAtX(staves[(k >> 1) + 1], x).top : lines.bot;
                for (var j = 0; j < 13; j++) {
                    var y = Math.round(top + (bot - top) * (0.1 + 0.8 * j / 12));
                    if (y >= 0 && y < gh && gray[y * gw + x] <= 200) ink[i]++;
                }
            }
            bands.push(ink);
            var next = new Float32Array(width), offsets = new Int16Array(width);
            for (var p = 0; p < width; p++) {
                // Prefer the center of a heavy continuous stroke to a thin
                // parallel bracket, but retain evidence for one-pixel rules.
                var support = 0;
                for (var r = 1; r <= radius; r++) {
                    support += Math.min(ink[p - r] || 0, ink[p + r] || 0);
                }
                var best = prev[p];
                for (var d = Math.max(-step, -p); d <= Math.min(step, width - 1 - p); d++) {
                    var score = prev[p + d] - 3 * d * d / (step * step);
                    if (score > best) { best = score; offsets[p] = d; }
                }
                next[p] = best + ink[p] + 0.5 * support / radius;
            }
            back.push(offsets);
            prev = next;
        }

        var pos = 0;
        for (var q = 1; q < width; q++) if (prev[q] > prev[pos]) pos = q;
        var xs = new Array(n), staffHits = 0, gapHits = 0, before = 0, after = 0;
        for (var b = bands.length - 1; b >= 0; b--) {
            if (b % 2) {
                if (bands[b][pos] >= 9) gapHits++;
            } else {
                if (bands[b][pos] >= 10) staffHits++;
                var bx = xs[b >> 1] = start + pos;
                var one = [staves[b >> 1]];
                before += staffLinePresence(gray, gw, gh, one, bx - 4.5 * sp, bx - 0.8 * sp);
                after += staffLinePresence(gray, gw, gh, one, bx + 0.6 * sp, bx + 5 * sp);
            }
            pos += back[b][pos];
        }
        if (staffHits < 0.70 * n) return null;
        // Closing strokes can stop between instrument families. Require every
        // staff to end on ink at the traced x before relaxing the gap check.
        if (gapHits < 0.55 * (n - 1) && (left || staffHits !== n ||
            !staves.every(function (st, index) { return Math.abs(st.x2 - xs[index]) <= 0.6 * sp; }))) return null;
        // Reject interior measures, outer brackets and vertical text strokes.
        if ((left ? before : after) > 0.40 * n || (left ? after : before) < 0.55 * n) return null;
        return xs;
    }

    function refineLeftBoundary(gray, gw, gh, staves, bounds, path) {
        if (path === undefined) path = traceSystemEdge(gray, gw, gh, staves, bounds, true);
        if (path) return medianNum(path);
        // Keep the straight-spine fallback for short systems and faint scans.
        var K = staves.length;
        if (K === 0) return bounds.x1;
        var sp = bounds.sp, slope = bounds.slope, yMid = bounds.yMid;
        var x1 = bounds.x1, x2 = bounds.x2;
        var xa = Math.max(2, Math.round(x1 - 2.0 * sp));
        var xb = Math.min(Math.round(x2 - 4.0 * sp), Math.round(x1 + Math.min(0.28 * gw, 32.0 * sp)));
        if (xb <= xa + 4) return x1;
        var bestX = null;
        var step = sp >= 6.0 ? 2 : 1;
        for (var xc = xa; xc <= xb; xc += step) {
            var spn = colVerticalSpine(gray, gw, gh, staves, xc, slope, yMid);
            if (spn.staffCov >= 0.70 && (K === 1 || spn.gapCov >= 0.55)) {
                var peakX = xc;
                var peakV = spn.staffCov + 0.5 * spn.gapCov;
                for (var dx = -2; dx <= 2; dx++) {
                    var nx = xc + dx;
                    if (nx >= xa && nx <= xb) {
                        var spn2 = colVerticalSpine(gray, gw, gh, staves, nx, slope, yMid);
                        var v2 = spn2.staffCov + 0.5 * spn2.gapCov;
                        if (v2 > peakV) { peakV = v2; peakX = nx; }
                    }
                }
                var leftP = staffLinePresence(gray, gw, gh, staves, peakX - 4.5 * sp, peakX - 0.8 * sp);
                var rightP = staffLinePresence(gray, gw, gh, staves, peakX + 0.6 * sp, peakX + 5.0 * sp);
                if (leftP > 0.55) break;
                if (leftP <= 0.40 && rightP >= 0.55) {
                    bestX = peakX;
                }
            }
        }
        return bestX !== null ? bestX : x1;
    }

    function findOpenStaffEndBoundary(gray, gw, gh, staves, bounds, acceptedXs) {
        var K = staves.length;
        if (K === 0) return null;
        var sp = bounds.sp, slope = bounds.slope, yMid = bounds.yMid;
        var x1 = bounds.x1, x2 = bounds.x2;
        if (x2 - x1 < 8.0 * sp) return null;

        var rBestSc = 0.0, rBestGc = 0.0;
        var rx0 = Math.max(Math.round(x1 + 4.0 * sp), Math.round(x2 - 1.4 * sp));
        var rx1 = Math.min(gw - 3, Math.round(x2 + 0.8 * sp));
        for (var xc = rx0; xc <= rx1; xc++) {
            var spn = colVerticalSpine(gray, gw, gh, staves, xc, slope, yMid);
            if (spn.staffCov + 0.3 * spn.gapCov > rBestSc + 0.3 * rBestGc) {
                rBestSc = spn.staffCov;
                rBestGc = spn.gapCov;
            }
        }

        var openNoStroke = rBestSc < 0.50;
        var openNoGapSpine = (K >= 2 && rBestGc < 0.15);
        if (!openNoStroke && !openNoGapSpine) return null;
        if (staffLinePresence(gray, gw, gh, staves, x2 + 0.6 * sp, x2 + 2.6 * sp) >= 0.35) return null;

        var minTail = 1.0 * sp;
        var maxTail = Math.min(9.5 * sp, 0.14 * (x2 - x1));
        var rad = Math.max(2, Math.round(0.4 * sp));

        function evalClosingX(bx, strictUnseen) {
            var bSc = 0.0, bGc = 0.0;
            for (var dx = -rad; dx <= rad; dx++) {
                var s2 = colVerticalSpine(gray, gw, gh, staves, bx + dx, slope, yMid);
                if (s2.staffCov + 0.3 * s2.gapCov > bSc + 0.3 * bGc) {
                    bSc = s2.staffCov;
                    bGc = s2.gapCov;
                }
            }
            if (strictUnseen) {
                if (bSc < 0.78 || (K >= 2 && bGc < 0.55)) return false;
            } else {
                if (bSc < 0.65 || (K >= 2 && bGc < 0.35 && bSc < 0.80)) return false;
            }
            if (!openNoStroke && K >= 2 && bGc < 0.50) return false;
            var tailStaff = staffLinePresence(gray, gw, gh, staves, bx + 0.6 * sp, x2 - 0.3 * sp);
            return tailStaff >= 0.55;
        }

        var candXs = (acceptedXs || []).filter(function (bx) {
            return bx >= x2 - maxTail && bx <= x2 - minTail;
        }).sort(function (a, b) { return b - a; });
        for (var i = 0; i < candXs.length; i++) {
            if (evalClosingX(candXs[i], false)) return candXs[i];
        }

        var scanLo = Math.max(Math.round(x1 + 4.0 * sp), Math.round(x2 - Math.min(6.0 * sp, maxTail)));
        var scanHi = Math.round(x2 - minTail);
        for (var sx = scanHi; sx >= scanLo; sx -= 2) {
            var spn3 = colVerticalSpine(gray, gw, gh, staves, sx, slope, yMid);
            if (spn3.staffCov >= 0.78 && (K === 1 || spn3.gapCov >= 0.55)) {
                if (evalClosingX(sx, true)) return sx;
            }
        }
        return null;
    }

    // -------------------------------------------------------------------------
    // Stage 2A: Skew- & Wobble-Tracking Viterbi DP Candidate Generator
    // -------------------------------------------------------------------------

    function computeSystemBounds(staves) {
        var x1s = [], x2s = [], sps = [];
        for (var i = 0; i < staves.length; i++) {
            var s = staves[i];
            x1s.push(s.x1);
            x2s.push(s.x2);
            sps.push(Math.max(2.0, 0.5 * ((s.lbot - s.ltop) + (s.rbot - s.rtop)) / 4.0));
        }
        var x1 = x1s.length >= 3 ? percentileNum(x1s, 10) : Math.min.apply(null, x1s);
        var x2 = x2s.length >= 3 ? percentileNum(x2s, 90) : Math.max.apply(null, x2s);
        var sp = medianNum(sps);
        var slope = estimateStavesSlope(staves);
        var yTop = 0.5 * (staves[0].ltop + staves[0].rtop);
        var yBot = 0.5 * (staves[staves.length - 1].lbot + staves[staves.length - 1].rbot);
        var yMid = 0.5 * (yTop + yBot);
        return { x1: x1, x2: x2, sp: sp, slope: slope, yTop: yTop, yBot: yBot, yMid: yMid };
    }

    function proposeFullScoreBarlineCandidates(gray, gw, gh, staves, maxCandidates) {
        maxCandidates = maxCandidates || 64;
        var K = staves.length;
        if (K === 0) return { bounds: null, candidates: [] };
        var bounds = computeSystemBounds(staves);
        bounds.leftXs = traceSystemEdge(gray, gw, gh, staves, bounds, true);
        bounds.rightXs = traceSystemEdge(gray, gw, gh, staves, bounds, false);
        bounds.x1 = refineLeftBoundary(gray, gw, gh, staves, bounds, bounds.leftXs);
        if (bounds.rightXs) bounds.x2 = medianNum(bounds.rightXs);
        var x1 = bounds.x1, x2 = bounds.x2, sp = bounds.sp, slope = bounds.slope, yMid = bounds.yMid;
        if (x2 - x1 < Math.max(24.0, 4.0 * sp)) return { bounds: bounds, candidates: [] };

        var ix0 = Math.max(2, Math.floor(x1));
        var ix1 = Math.min(gw - 3, Math.ceil(x2));
        var wSys = ix1 - ix0 + 1;
        if (wSys < 16) return { bounds: bounds, candidates: [] };

        var dxSide = Math.max(2, Math.round(0.55 * sp));
        var E = new Array(K);
        var staffYmids = new Float32Array(K);
        var covSum = new Float32Array(wSys);
        var hitSum = new Float32Array(wSys);
        var cov = new Float32Array(wSys);

        var inv255 = 1.0 / 255.0;
        for (var k = 0; k < K; k++) {
            var st = staves[k];
            var ykTop = 0.5 * (st.ltop + st.rtop);
            var ykBot = 0.5 * (st.lbot + st.rbot);
            var ykMid = 0.5 * (ykTop + ykBot);
            staffYmids[k] = ykMid;
            var xShiftInt = Math.round(ix0 - (ykMid - yMid) * slope);
            var hK = Math.max(4.0, ykBot - ykTop);
            covSum.fill(0);
            hitSum.fill(0);
            var nSamp = 11;
            for (var si = 0; si < nSamp; si++) {
                var yf = -0.10 + (1.20 * si) / (nSamp - 1);
                var yy = Math.round(ykTop + yf * hK);
                if (yy < 0 || yy >= gh) continue;
                var rowOff = yy * gw;
                for (var xi = 0; xi < wSys; xi++) {
                    var gx = xShiftInt + xi;
                    if (gx < 1) gx = 1; else if (gx > gw - 2) gx = gw - 2;
                    var idx = rowOff + gx;
                    var v0 = (255 - gray[idx]) * inv255;
                    var vl = (255 - gray[idx - 1]) * inv255;
                    var vr = (255 - gray[idx + 1]) * inv255;
                    var vn = vl > vr ? vl : vr;
                    var v = v0 > 0.85 * vn ? v0 : 0.85 * vn;
                    covSum[xi] += v;
                    if (v >= 0.16) hitSum[xi] += 1.0;
                }
            }
            var invN = 1.0 / nSamp;
            for (var xi2 = 0; xi2 < wSys; xi2++) cov[xi2] = covSum[xi2] * invN;
            var ek = new Float32Array(wSys);
            for (var xi3 = 0; xi3 < wSys; xi3++) {
                var lc = xi3 >= dxSide ? cov[xi3 - dxSide] : cov[0];
                var rc = xi3 + dxSide < wSys ? cov[xi3 + dxSide] : cov[wSys - 1];
                var val = 0.55 * cov[xi3] + 0.45 * (hitSum[xi3] * invN) - 0.45 * 0.5 * (lc + rc);
                ek[xi3] = val < 0 ? 0 : (val > 1 ? 1 : val);
            }
            E[k] = ek;
        }

        var B = new Array(Math.max(0, K - 1));
        for (var g = 0; g < K - 1; g++) {
            var bg = new Float32Array(wSys);
            var yA = 0.5 * (staves[g].lbot + staves[g].rbot);
            var yB = 0.5 * (staves[g + 1].ltop + staves[g + 1].rtop);
            var gapH = yB - yA;
            if (gapH >= Math.max(3.0, 0.5 * sp)) {
                var ygMid = 0.5 * (yA + yB);
                var gShift = -(ygMid - yMid) * slope;
                covSum.fill(0);
                hitSum.fill(0);
                var nGs = 7;
                for (var gsi = 0; gsi < nGs; gsi++) {
                    var yy2 = Math.round(yA + (0.15 + (0.70 * gsi) / (nGs - 1)) * gapH);
                    if (yy2 < 0 || yy2 >= gh) continue;
                    var rOff2 = yy2 * gw;
                    for (var xi4 = 0; xi4 < wSys; xi4++) {
                        var gx2 = Math.round(ix0 + xi4 + gShift);
                        if (gx2 < 1) gx2 = 1; else if (gx2 > gw - 2) gx2 = gw - 2;
                        var gv0 = (255 - gray[rOff2 + gx2]) / 255.0;
                        var gvl = (255 - gray[rOff2 + gx2 - 1]) / 255.0;
                        var gvr = (255 - gray[rOff2 + gx2 + 1]) / 255.0;
                        var gvn = gvl > gvr ? gvl : gvr;
                        var gv = gv0 > 0.85 * gvn ? gv0 : 0.85 * gvn;
                        covSum[xi4] += gv;
                        if (gv >= 0.16) hitSum[xi4] += 1.0;
                    }
                }
                var invG = 1.0 / nGs;
                for (var xi5 = 0; xi5 < wSys; xi5++) cov[xi5] = covSum[xi5] * invG;
                for (var xi6 = 0; xi6 < wSys; xi6++) {
                    var glc = xi6 >= dxSide ? cov[xi6 - dxSide] : cov[0];
                    var grc = xi6 + dxSide < wSys ? cov[xi6 + dxSide] : cov[wSys - 1];
                    var gval = 0.55 * cov[xi6] + 0.45 * (hitSum[xi6] * invG) - 0.40 * 0.5 * (glc + grc);
                    bg[xi6] = gval < 0 ? 0 : (gval > 1 ? 1 : gval);
                }
            }
            B[g] = bg;
        }

        var Etot = new Array(K);
        for (var k2 = 0; k2 < K; k2++) {
            var rowE = new Float32Array(wSys);
            var ek2 = E[k2];
            if (K === 1) {
                rowE.set(ek2);
            } else {
                var hasPrev = k2 > 0;
                var hasNext = k2 < K - 1;
                var invCnt = (hasPrev && hasNext) ? 0.175 : 0.35;
                var bPrev = hasPrev ? B[k2 - 1] : null;
                var bNext = hasNext ? B[k2] : null;
                for (var xj = 0; xj < wSys; xj++) {
                    var bSum = (bPrev ? bPrev[xj] : 0) + (bNext ? bNext[xj] : 0);
                    rowE[xj] = ek2[xj] + bSum * invCnt;
                }
            }
            Etot[k2] = rowE;
        }

        // Forward-Backward Viterbi DP across staves
        var stepMax = Math.max(2, Math.min(6, Math.round(0.42 * sp)));
        var spRatio = Math.max(1.0, sp / 10.0);
        var stepPen = 0.018 / (spRatio * spRatio);

        var F = new Array(K);
        var Fprev = new Array(K);
        F[0] = new Float32Array(Etot[0]);
        Fprev[0] = new Int16Array(wSys);

        for (var kf = 1; kf < K; kf++) {
            var fCur = new Float32Array(wSys);
            var fPrevIdx = new Int16Array(wSys);
            var fPrevRow = F[kf - 1];
            var eRow = Etot[kf];
            for (var xf = 0; xf < wSys; xf++) {
                var bestV = -1e9;
                var bestD = 0;
                for (var d = -stepMax; d <= stepMax; d++) {
                    var nx = xf + d;
                    if (nx < 0 || nx >= wSys) continue;
                    var candV = fPrevRow[nx] - stepPen * d * d;
                    if (candV > bestV) { bestV = candV; bestD = d; }
                }
                fCur[xf] = eRow[xf] + bestV;
                fPrevIdx[xf] = bestD;
            }
            F[kf] = fCur;
            Fprev[kf] = fPrevIdx;
        }

        var R = new Array(K);
        var Rnext = new Array(K);
        R[K - 1] = new Float32Array(Etot[K - 1]);
        Rnext[K - 1] = new Int16Array(wSys);
        for (var kr = K - 2; kr >= 0; kr--) {
            var rCur = new Float32Array(wSys);
            var rNextIdx = new Int16Array(wSys);
            var rNextRow = R[kr + 1];
            var eRow2 = Etot[kr];
            for (var xr = 0; xr < wSys; xr++) {
                var bestV2 = -1e9;
                var bestD2 = 0;
                for (var d2 = -stepMax; d2 <= stepMax; d2++) {
                    var nx2 = xr + d2;
                    if (nx2 < 0 || nx2 >= wSys) continue;
                    var candV2 = rNextRow[nx2] - stepPen * d2 * d2;
                    if (candV2 > bestV2) { bestV2 = candV2; bestD2 = d2; }
                }
                rCur[xr] = eRow2[xr] + bestV2;
                rNextIdx[xr] = bestD2;
            }
            R[kr] = rCur;
            Rnext[kr] = rNextIdx;
        }

        var kMid = K >> 1;
        var profile = new Float32Array(wSys);
        var invK = 1.0 / K;
        for (var xp = 0; xp < wSys; xp++) {
            profile[xp] = (F[kMid][xp] + R[kMid][xp] - Etot[kMid][xp]) * invK;
        }

        var margin = Math.max(4, Math.round(1.4 * sp));
        var nmsW = Math.max(3, Math.round(0.75 * sp));
        var lm = maxFilter1D(profile, 2 * nmsW + 1);
        var p92 = percentileNum(Array.from(profile), 92);
        var candThresh = Math.max(0.22, Math.min(0.32, p92 * 0.45));

        var peakIndices = [];
        for (var xm = margin; xm < wSys - margin; xm++) {
            var pv = profile[xm];
            if (pv >= candThresh && pv >= lm[xm] - 1e-6) {
                if (xm > margin && profile[xm - 1] >= pv) continue;
                peakIndices.push([xm, pv]);
            }
        }
        peakIndices.sort(function (a, b) { return b[1] - a[1]; });
        var selected = [];
        for (var pi2 = 0; pi2 < peakIndices.length; pi2++) {
            var px = peakIndices[pi2][0], psc2 = peakIndices[pi2][1];
            var tooClose = false;
            for (var si2 = 0; si2 < selected.length; si2++) {
                if (Math.abs(px - selected[si2][0]) < nmsW) { tooClose = true; break; }
            }
            if (tooClose) continue;
            selected.push([px, psc2]);
            if (selected.length >= maxCandidates) break;
        }
        selected.sort(function (a, b) { return a[0] - b[0]; });

        var candidates = [];
        for (var ci2 = 0; ci2 < selected.length; ci2++) {
            var xiSel = selected[ci2][0];
            var scSel = selected[ci2][1];
            var relPath = new Int32Array(K);
            relPath[kMid] = xiSel;
            var cur = xiSel;
            for (var ku = kMid; ku > 0; ku--) {
                cur = cur + Fprev[ku][cur];
                if (cur < 0) cur = 0; else if (cur >= wSys) cur = wSys - 1;
                relPath[ku - 1] = cur;
            }
            cur = xiSel;
            for (var kd = kMid; kd < K - 1; kd++) {
                cur = cur + Rnext[kd][cur];
                if (cur < 0) cur = 0; else if (cur >= wSys) cur = wSys - 1;
                relPath[kd + 1] = cur;
            }

            var seamXs = new Array(K);
            var seamYs = new Array(K);
            var staffHits = 0;
            for (var ks = 0; ks < K; ks++) {
                var xDeskew = ix0 + relPath[ks];
                seamXs[ks] = xDeskew - (staffYmids[ks] - yMid) * slope;
                seamYs[ks] = staffYmids[ks];
                if (E[ks][relPath[ks]] >= 0.25) staffHits++;
            }
            var gapHits = 0;
            for (var gs = 0; gs < K - 1; gs++) {
                var xmRel = Math.round(0.5 * (relPath[gs] + relPath[gs + 1]));
                if (B[gs][xmRel] >= 0.25) gapHits++;
            }

            candidates.push({
                x: medianNum(seamXs),
                xMidDeskew: ix0 + xiSel,
                score: scSel,
                staffCov: staffHits / K,
                gapCov: K > 1 ? gapHits / (K - 1) : 1.0,
                seamXs: seamXs,
                seamYs: seamYs
            });
        }

        return { bounds: bounds, candidates: candidates };
    }

    // -------------------------------------------------------------------------
    // Stage 2B: Seam-Aligned 3-Channel Strip Patcher (128 x 32 x 3)
    // -------------------------------------------------------------------------

    function interp1DClamped(x, xs, ys) {
        var n = xs.length;
        if (n === 1 || x <= xs[0]) return ys[0];
        if (x >= xs[n - 1]) return ys[n - 1];
        // Linear scan (n <= 35 staves, tiny and fast)
        for (var i = 0; i < n - 1; i++) {
            if (x <= xs[i + 1]) {
                var den = xs[i + 1] - xs[i];
                var t = den > 1e-6 ? (x - xs[i]) / den : 0;
                return ys[i] + (ys[i + 1] - ys[i]) * t;
            }
        }
        return ys[n - 1];
    }

    function extractFullScoreBarlinePatch(gray, gw, gh, staves, cand, halfWSp) {
        halfWSp = halfWSp != null ? halfWSp : 1.8;
        var K = staves.length;
        if (K === 0) return null;
        var sps = new Array(K);
        for (var i = 0; i < K; i++) {
            sps[i] = Math.max(2.0, 0.5 * ((staves[i].lbot - staves[i].ltop) + (staves[i].rbot - staves[i].rtop)) / 4.0);
        }
        var sp = medianNum(sps);
        var yTop = 0.5 * (staves[0].ltop + staves[0].rtop) - 0.6 * sp;
        var yBot = 0.5 * (staves[K - 1].lbot + staves[K - 1].rbot) + 0.6 * sp;
        if (yBot <= yTop + 4.0) return null;

        var seamXs = cand.seamXs;
        var seamYs = cand.seamYs;
        var staffIntervals = new Array(K);
        for (var k = 0; k < K; k++) {
            var inf = interpStaffAtX(staves[k], seamXs[k]);
            staffIntervals[k] = [inf.top, inf.bot];
        }

        var dxCols = new Float32Array(FS_BAR_W);
        var xStep = (2.0 * halfWSp) / FS_BAR_W;
        for (var c = 0; c < FS_BAR_W; c++) {
            dxCols[c] = (-halfWSp + (c + 0.5) * xStep) * sp;
        }

        var binH = (yBot - yTop) / FS_BAR_H;
        var nSub = Math.max(1, Math.min(4, Math.ceil(binH)));
        var invSub = 1.0 / nSub;
        var out = new Float32Array(FS_BAR_H * FS_BAR_W * FS_BAR_C);

        for (var r = 0; r < FS_BAR_H; r++) {
            var ra = yTop + r * binH;
            var rb = ra + binH;
            // Staff occupancy mask for row bin r
            var ov = 0.0;
            for (var sk = 0; sk < K; sk++) {
                var lo = ra > staffIntervals[sk][0] ? ra : staffIntervals[sk][0];
                var hi = rb < staffIntervals[sk][1] ? rb : staffIntervals[sk][1];
                if (hi > lo) ov += (hi - lo);
            }
            var occ = ov / Math.max(1e-6, binH);
            if (occ > 1.0) occ = 1.0;

            var rowBase = r * FS_BAR_W * FS_BAR_C;
            if (nSub === 1) {
                var sy1 = ra + 0.5 * binH;
                var sxSeam1 = interp1DClamped(sy1, seamYs, seamXs);
                for (var c1 = 0; c1 < FS_BAR_W; c1++) {
                    var ink1 = bilinearSampleInk(gray, gw, gh, sxSeam1 + dxCols[c1], sy1);
                    var o1 = rowBase + c1 * FS_BAR_C;
                    out[o1] = ink1;
                    out[o1 + 1] = ink1;
                    out[o1 + 2] = occ;
                }
            } else {
                for (var c2 = 0; c2 < FS_BAR_W; c2++) {
                    var sumV = 0.0;
                    var maxV = 0.0;
                    var dx = dxCols[c2];
                    for (var s = 0; s < nSub; s++) {
                        var sy = ra + ((s + 0.5) * invSub) * binH;
                        var sxSeam = interp1DClamped(sy, seamYs, seamXs);
                        var iv = bilinearSampleInk(gray, gw, gh, sxSeam + dx, sy);
                        sumV += iv;
                        if (iv > maxV) maxV = iv;
                    }
                    var o2 = rowBase + c2 * FS_BAR_C;
                    out[o2] = sumV * invSub;
                    out[o2 + 1] = maxV;
                    out[o2 + 2] = occ;
                }
            }
        }
        return out;
    }

    async function predictBarlinesAsync(flatArr, count) {
        var cfg = getConfig();
        if (!cfg || !cfg.barlineModelUrl) return null;
        return runSessionBatch(barlineSessionState, cfg.barlineModelUrl, cfg.barlineMetaUrl, 'barline', flatArr, [count, FS_BAR_H, FS_BAR_W, FS_BAR_C]);
    }

    // -------------------------------------------------------------------------
    // Full-Page End-to-End Detection (Stage 0 -> Stage 1 -> Stage 2)
    // -------------------------------------------------------------------------

    function buildFullScoreSystemObject(staves, bounds, gw, groupMeta) {
        var topSt = staves[0];
        var botSt = staves[staves.length - 1];
        var x1 = Math.round(bounds.x1);
        var x2 = Math.round(bounds.x2);
        var ltop = Math.round(interpStaffAtX(topSt, x1).top);
        var rtop = Math.round(interpStaffAtX(topSt, x2).top);
        var lbot = Math.round(interpStaffAtX(botSt, x1).bot);
        var rbot = Math.round(interpStaffAtX(botSt, x2).bot);
        var yTop = Math.round(0.5 * (ltop + rtop));
        var yBot = Math.round(0.5 * (lbot + rbot));

        var memberStaves = staves.map(function (st) {
            var sp = st.sp;
            var cs = [];
            var csl = [];
            var csr = [];
            var yMidTop = 0.5 * (st.ltop + st.rtop);
            for (var k = 0; k < 5; k++) {
                cs.push(Math.round(yMidTop + k * sp));
                csl.push(Math.round(st.ltop + k * sp));
                csr.push(Math.round(st.rtop + k * sp));
            }
            return {
                cs: cs,
                csl: csl,
                csr: csr,
                xs: { x1: Math.round(st.x1), x2: Math.round(st.x2) }
            };
        });

        return {
            cs: [yTop, yBot],
            csl: [ltop, lbot],
            csr: [rtop, rbot],
            xs: { x1: x1, x2: x2 },
            autoFullScore: {
                width: gw,
                cnn: true,
                sp: Math.round(bounds.sp * 100) / 100,
                slope: Math.round(bounds.slope * 100000) / 100000,
                staffCount: staves.length,
                systemConf: groupMeta && Number.isFinite(groupMeta.systemConf) ? Math.round(groupMeta.systemConf * 10000) / 10000 : 1.0,
                uncertainReason: groupMeta ? (groupMeta.uncertainReason || null) : null,
                suggestedSplitY: groupMeta && Number.isFinite(groupMeta.suggestedSplitY) ? Math.round(groupMeta.suggestedSplitY) : null,
                trimmedEnd: !!(bounds && bounds.trimmedEnd),
                staves: memberStaves
            }
        };
    }

    function memberStaffToGeom(st, ratio) {
        if (!st || !st.xs) return null;
        var csl = Array.isArray(st.csl) && st.csl.length >= 2 ? st.csl : st.cs;
        var csr = Array.isArray(st.csr) && st.csr.length >= 2 ? st.csr : st.cs;
        if (!Array.isArray(csl) || csl.length < 2 || !Array.isArray(csr) || csr.length < 2) return null;
        var ltop = Number(csl[0]) * ratio;
        var lbot = Number(csl[csl.length - 1]) * ratio;
        var rtop = Number(csr[0]) * ratio;
        var rbot = Number(csr[csr.length - 1]) * ratio;
        var x1 = Number(st.xs.x1) * ratio;
        var x2 = Number(st.xs.x2) * ratio;
        if (!Number.isFinite(ltop) || !Number.isFinite(lbot) || !(lbot > ltop) || !(x2 > x1 + 10)) return null;
        var sp = Math.max(2.0, 0.5 * ((lbot - ltop) + (rbot - rtop)) / 4.0);
        return { x1: x1, x2: x2, ltop: ltop, rtop: rtop, lbot: lbot, rbot: rbot, sp: sp };
    }

    // Member staves and paths stay in detection pixels when metrics are scaled.
    function getBarlinePath(system, x, targetWidth) {
        var meta = system.autoFullScore;
        if (!meta || !meta.barlineXs || !meta.width || !Array.isArray(meta.staves)) return null;
        var ratio = (targetWidth || meta.width) / meta.width;
        var raw = meta.barlineXs[Math.round(Math.abs(x) / ratio)];
        if (!Array.isArray(raw) || raw.length < 2 || raw.length !== meta.staves.length) return null;
        var xs = [], ys = [], top, bot;
        for (var i = 0; i < raw.length; i++) {
            var staff = memberStaffToGeom(meta.staves[i], ratio);
            if (!staff || !Number.isFinite(raw[i])) return null;
            var sx = raw[i] * ratio;
            var lines = interpStaffAtX(staff, sx);
            xs.push(sx);
            if (i === 0) top = lines.top;
            if (i === raw.length - 1) bot = lines.bot;
            var mid = (lines.top + lines.bot) / 2;
            if (i && mid <= ys[i - 1]) return null;
            ys.push(mid);
        }
        // Extend the first and last segments to the outside staff lines.
        var last = xs.length - 1;
        function extend(i, j, y) {
            return xs[i] + (xs[j] - xs[i]) * (y - ys[i]) / (ys[j] - ys[i]);
        }
        var xTop = extend(0, 1, top), xBot = extend(last, last - 1, bot);
        xs.unshift(xTop);
        ys.unshift(top);
        xs.push(xBot);
        ys.push(bot);
        return { xs: xs, ys: ys };
    }

    function barlineXAtY(system, x, y, width) {
        var path = getBarlinePath(system, x, width);
        return path ? interp1DClamped(y, path.ys, path.xs) : Math.abs(x);
    }

    function splitMemberStavesAtY(system, splitY, targetWidth) {
        if (!system || !system.autoFullScore || !Array.isArray(system.autoFullScore.staves) || system.autoFullScore.staves.length < 2) {
            return null;
        }
        var refW = Number(system.autoFullScore.width) || targetWidth || 1;
        var ratio = (targetWidth > 0 && refW > 0) ? (targetWidth / refW) : 1.0;
        var geoms = [];
        for (var i = 0; i < system.autoFullScore.staves.length; i++) {
            var g = memberStaffToGeom(system.autoFullScore.staves[i], ratio);
            if (g) geoms.push(g);
        }
        geoms.sort(function (a, b) {
            return 0.25 * (a.ltop + a.rtop + a.lbot + a.rbot) - 0.25 * (b.ltop + b.rtop + b.lbot + b.rbot);
        });
        if (geoms.length < 2) return null;
        var upper = [];
        var lower = [];
        for (var j = 0; j < geoms.length; j++) {
            var ym = 0.25 * (geoms[j].ltop + geoms[j].rtop + geoms[j].lbot + geoms[j].rbot);
            if (ym < splitY) upper.push(geoms[j]);
            else lower.push(geoms[j]);
        }
        if (!upper.length || !lower.length) return null;
        return [upper, lower];
    }

    function mergeMemberStaves(upperSys, lowerSys, targetWidth) {
        function extractStaves(sys) {
            if (!sys) return [];
            var refW = Number(sys.autoFullScore && sys.autoFullScore.width) || targetWidth || 1;
            var ratio = (targetWidth > 0 && refW > 0) ? (targetWidth / refW) : 1.0;
            var out = [];
            if (sys.autoFullScore && Array.isArray(sys.autoFullScore.staves) && sys.autoFullScore.staves.length > 0) {
                for (var i = 0; i < sys.autoFullScore.staves.length; i++) {
                    var g = memberStaffToGeom(sys.autoFullScore.staves[i], ratio);
                    if (g) out.push(g);
                }
            } else {
                var single = memberStaffToGeom(sys, 1.0);
                if (single) out.push(single);
            }
            return out;
        }
        var combined = extractStaves(upperSys).concat(extractStaves(lowerSys));
        combined.sort(function (a, b) {
            return 0.25 * (a.ltop + a.rtop + a.lbot + a.rbot) - 0.25 * (b.ltop + b.rtop + b.lbot + b.rbot);
        });
        return combined.length >= 2 ? combined : null;
    }

    function getMemberStaffGaps(system, targetWidth) {
        if (!system || !system.autoFullScore || !Array.isArray(system.autoFullScore.staves) || system.autoFullScore.staves.length < 2) {
            return [];
        }
        var refW = Number(system.autoFullScore.width) || targetWidth || 1;
        var ratio = (targetWidth > 0 && refW > 0) ? (targetWidth / refW) : 1.0;
        var geoms = [];
        for (var i = 0; i < system.autoFullScore.staves.length; i++) {
            var g = memberStaffToGeom(system.autoFullScore.staves[i], ratio);
            if (g) geoms.push(g);
        }
        geoms.sort(function (a, b) {
            return 0.25 * (a.ltop + a.rtop + a.lbot + a.rbot) - 0.25 * (b.ltop + b.rtop + b.lbot + b.rbot);
        });
        var rawSuggested = Number.isFinite(system.autoFullScore.suggestedSplitY)
            ? system.autoFullScore.suggestedSplitY * ratio
            : null;
        var gaps = [];
        var maxHeight = -1;
        var maxHeightIdx = -1;
        for (var j = 0; j < geoms.length - 1; j++) {
            var topY = 0.5 * (geoms[j].lbot + geoms[j].rbot);
            var botY = 0.5 * (geoms[j + 1].ltop + geoms[j + 1].rtop);
            var midY = 0.5 * (topY + botY);
            var height = botY - topY;
            if (height > maxHeight) { maxHeight = height; maxHeightIdx = j; }
            gaps.push({
                index: j,
                topY: topY,
                botY: botY,
                midY: midY,
                height: height,
                upperCount: j + 1,
                lowerCount: geoms.length - (j + 1),
                suggested: false
            });
        }
        if (gaps.length) {
            if (rawSuggested !== null) {
                var bestI = 0, bestD = Infinity;
                for (var gi = 0; gi < gaps.length; gi++) {
                    var d = Math.abs(gaps[gi].midY - rawSuggested);
                    if (d < bestD) { bestD = d; bestI = gi; }
                }
                gaps[bestI].suggested = true;
            } else if (maxHeightIdx >= 0) {
                gaps[maxHeightIdx].suggested = true;
            }
        }
        return gaps;
    }

    async function detectFullScoreGroupsAsync(gray, gw, gh, staffGroups, options) {
        options = options || {};
        var groups = (staffGroups || []).map(function (g) {
            return Array.isArray(g) ? { staves: g, systemConf: 1.0, uncertainReason: null } : g;
        }).filter(function (g) { return g && Array.isArray(g.staves) && g.staves.length > 0; });
        if (!groups.length) {
            return { cxs: [], bxs: [], diagnostics: [], threshold: 0.5, staffCount: 0 };
        }
        var patchLen = FS_BAR_H * FS_BAR_W * FS_BAR_C;
        var sysPlans = [];
        var allPatches = [];

        for (var gi = 0; gi < groups.length; gi++) {
            var grp = groups[gi];
            var prop = proposeFullScoreBarlineCandidates(gray, gw, gh, grp.staves, options.maxCandidates || 64);
            if (!prop.bounds) continue;
            var startIdx = allPatches.length;
            var validCands = [];
            for (var ci = 0; ci < prop.candidates.length; ci++) {
                var c = prop.candidates[ci];
                var p = extractFullScoreBarlinePatch(gray, gw, gh, grp.staves, c, options.halfWSp || 1.8);
                if (p) {
                    allPatches.push(p);
                    validCands.push(c);
                }
            }
            sysPlans.push({
                group: grp,
                bounds: prop.bounds,
                candidates: validCands,
                patchStart: startIdx,
                patchCount: validCands.length
            });
        }

        var th = 0.45;
        if (options.barlineThreshold != null) th = options.barlineThreshold;
        else if (barlineSessionState.meta && barlineSessionState.meta.crop_config && typeof barlineSessionState.meta.crop_config.threshold === 'number') {
            th = barlineSessionState.meta.crop_config.threshold;
        }

        var allProbs = null;
        if (allPatches.length > 0) {
            var flat = new Float32Array(allPatches.length * patchLen);
            for (var pi = 0; pi < allPatches.length; pi++) {
                flat.set(allPatches[pi], pi * patchLen);
            }
            var predFn = typeof options.barlinePredictFn === 'function' ? options.barlinePredictFn : predictBarlinesAsync;
            allProbs = await predFn(flat, allPatches.length);
            if (options.barlineThreshold == null && barlineSessionState.meta && barlineSessionState.meta.crop_config && typeof barlineSessionState.meta.crop_config.threshold === 'number') {
                th = barlineSessionState.meta.crop_config.threshold;
            }
        }

        var cxs = [];
        var bxs = [];
        var diagnostics = [];

        for (var si = 0; si < sysPlans.length; si++) {
            var plan = sysPlans[si];
            var bounds = plan.bounds;
            var sp = bounds.sp;
            var xLeft = Math.round(bounds.x1);
            var xRight = Math.round(bounds.x2);
            var sysObj = buildFullScoreSystemObject(plan.group.staves, bounds, gw, plan.group);

            var scored = [];
            for (var j = 0; j < plan.patchCount; j++) {
                var cand = plan.candidates[j];
                var prob = (allProbs && allProbs.length > plan.patchStart + j) ? Number(allProbs[plan.patchStart + j]) : 0.0;
                var sx = Math.round(cand.x);
                var entry = {
                    x: sx,
                    cnnScore: prob,
                    dpScore: cand.score,
                    staffCov: cand.staffCov,
                    gapCov: cand.gapCov
                };
                if (prob >= th) {
                    var spine = colVerticalSpine(gray, gw, gh, plan.group.staves, sx, bounds.slope, bounds.yMid);
                    entry.colStaffCov = spine.staffCov;
                    entry.colGapCov = spine.gapCov;
                }
                scored.push(entry);
            }

            var minGap = Math.max(4, Math.round(3.0 * sp));
            var borderMargin = Math.max(4, Math.round(3.0 * sp));
            // The solo staff can have a separate, shorter stroke. Check the
            // piano pair before suppression so a stem cannot beat a nearby bar.
            var members = plan.group.staves;
            var pair = options.piano && (members.length === 2 || members.length === 3) ? members.slice(-2) : null;
            var passing = scored.filter(function (s) {
                return s.cnnScore >= th && s.x > xLeft + borderMargin && s.x < xRight - borderMargin;
            });
            if (pair) {
                var radius = Math.max(1, Math.round(0.2 * sp));
                var separate = [];
                var bridged = [];
                for (var pi = 0; pi < passing.length; pi++) {
                    var s = passing[pi];
                    var both = false;
                    var hasBridge = false;
                    for (var offset = -radius; offset <= radius; offset++) {
                        var ink = colVerticalSpine(gray, gw, gh, pair, s.x + offset, bounds.slope, bounds.yMid);
                        if (ink.staffCov !== 1) continue;
                        if (ink.gapCov === 1) { hasBridge = true; break; }
                        both = true;
                    }
                    if (hasBridge) bridged.push(s);
                    else if (both) separate.push(s);
                    else s.filteredOut = true;
                }
                // Some editions draw separate strokes on the two staves.
                if (bridged.length) {
                    for (var si2 = 0; si2 < separate.length; si2++) separate[si2].filteredOut = true;
                    passing = bridged;
                } else {
                    passing = separate;
                }
            }
            passing.sort(function (a, b) { return b.cnnScore - a.cnnScore; });

            var accepted = [];
            for (var ai = 0; ai < passing.length; ai++) {
                var item = passing[ai];
                var close = false;
                for (var ak = 0; ak < accepted.length; ak++) {
                    if (Math.abs(accepted[ak].x - item.x) < minGap) { close = true; break; }
                }
                if (!close) accepted.push(item);
            }
            accepted.sort(function (a, b) { return a.x - b.x; });

            // Check for open-staff courtesy key/time signature ending at x2
            var accXs = accepted.map(function (a) { return a.x; });
            var trimX = bounds.rightXs ? null : findOpenStaffEndBoundary(gray, gw, gh, plan.group.staves, bounds, accXs);
            if (trimX !== null) {
                var roundedTrim = Math.round(trimX);
                bounds.x2 = roundedTrim;
                bounds.trimmedEnd = true;
                xRight = roundedTrim;
                accepted = accepted.filter(function (a) { return a.x < roundedTrim - minGap * 0.5; });
                sysObj = buildFullScoreSystemObject(plan.group.staves, bounds, gw, plan.group);
            }

            // Keep bxs numeric for editing, ordering and split markers. Key the
            // paths by their original x so inserts/deletes cannot reassign them.
            var barlines = [xLeft];
            var paths = {};
            if (bounds.leftXs) paths[xLeft] = bounds.leftXs;
            for (var bi = 0; bi < accepted.length; bi++) {
                var bar = accepted[bi];
                barlines.push(bar.x);
                paths[bar.x] = plan.candidates[scored.indexOf(bar)].seamXs.map(Math.round);
            }
            barlines.push(xRight);
            if (bounds.rightXs) paths[xRight] = bounds.rightXs;
            if (plan.group.staves.length > 1) sysObj.autoFullScore.barlineXs = paths;

            cxs.push(sysObj);
            bxs.push(barlines);
            diagnostics.push(scored);
        }

        var totalStaves = groups.reduce(function (acc, g) { return acc + g.staves.length; }, 0);
        return {
            cxs: cxs,
            bxs: bxs,
            diagnostics: diagnostics,
            threshold: th,
            staffCount: totalStaves
        };
    }

    async function detectFullScorePageAsync(gray, gw, gh, options) {
        options = options || {};
        var staves = Array.isArray(options.staves) ? options.staves : discoverFullScoreStaves(gray, gw, gh, options);
        if (!staves.length) {
            return { cxs: [], bxs: [], diagnostics: [], threshold: 0.5, staffCount: 0 };
        }
        var groups = await groupFullScoreSystemsAsync(gray, gw, gh, staves, options);
        return detectFullScoreGroupsAsync(gray, gw, gh, groups, options);
    }

    global.SynpdfFullScoreCnn = {
        BREAK_H: BREAK_H,
        BREAK_W: BREAK_W,
        FS_BAR_H: FS_BAR_H,
        FS_BAR_W: FS_BAR_W,
        FS_BAR_C: FS_BAR_C,
        isAvailable: isAvailable,
        isBreakAvailable: isBreakAvailable,
        loadAsync: loadAsync,
        release: release,
        interpStaffAtX: interpStaffAtX,
        estimateStavesSlope: estimateStavesSlope,
        bilinearSampleInk: bilinearSampleInk,
        discoverFullScoreStaves: discoverFullScoreStaves,
        verifyStaffLines: verifyStaffLines,
        extractBreakCrop: extractBreakCrop,
        measureGapSpine: measureGapSpine,
        applyGapSpineGate: applyGapSpineGate,
        groupFullScoreSystemsAsync: groupFullScoreSystemsAsync,
        colVerticalSpine: colVerticalSpine,
        staffLinePresence: staffLinePresence,
        refineLeftBoundary: refineLeftBoundary,
        findOpenStaffEndBoundary: findOpenStaffEndBoundary,
        computeSystemBounds: computeSystemBounds,
        proposeFullScoreBarlineCandidates: proposeFullScoreBarlineCandidates,
        extractFullScoreBarlinePatch: extractFullScoreBarlinePatch,
        predictBreaksAsync: predictBreaksAsync,
        predictBarlinesAsync: predictBarlinesAsync,
        getBarlinePath: getBarlinePath,
        barlineXAtY: barlineXAtY,
        splitMemberStavesAtY: splitMemberStavesAtY,
        mergeMemberStaves: mergeMemberStaves,
        getMemberStaffGaps: getMemberStaffGaps,
        detectFullScoreGroupsAsync: detectFullScoreGroupsAsync,
        detectFullScorePageAsync: detectFullScorePageAsync
    };
})(typeof self !== 'undefined' ? self : window);
