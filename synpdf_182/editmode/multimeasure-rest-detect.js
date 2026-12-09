/**
 * multimeasure-rest-detect.js — Browser-side 2000-px multimeasure rest detector
 *
 * Mirrors scripts/detect_multimeasure_rests.py 1:1 using staff-interior geometry
 * plus the 28x28 11-class ONNX digit CNN (../models/rest-digit-cnn.onnx) via
 * ONNX Runtime Web (ort).
 *
 * Auto-fills high-confidence restSplitXs (p >= 0.85) and attaches compact
 * reviewSignals[s].mmr entries for Exception Review (including TACET / unreadable
 * H-bars and alternate digit hypotheses for piece-math matching).
 */
(function (global) {
    'use strict';

    var AUTO_APPLY_PROB = 0.85;
    var SUGGEST_PROB = 0.50;
    var REVIEW_BELOW_PROB = 0.96;

    var sessionState = {
        promise: null,
        session: null,
        inputName: null,
        outputName: null,
        failed: false
    };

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

    async function getSession() {
        if (sessionState.session) return sessionState.session;
        if (sessionState.failed) return null;
        if (!isAvailable()) return null;
        if (!sessionState.promise) {
            sessionState.promise = (async function () {
                var cfg = getConfig();
                try {
                    if (global.ort.env && global.ort.env.wasm) {
                        if (cfg.wasmRoot && !global.ort.env.wasm.wasmPaths) {
                            global.ort.env.wasm.wasmPaths = resolveAbsoluteUrl(cfg.wasmRoot);
                        }
                        if (!global.ort.env.wasm.numThreads) {
                            global.ort.env.wasm.numThreads = 1;
                        }
                    }
                    var modelSource = resolveAbsoluteUrl(cfg.modelUrl);
                    if (typeof fetch === 'function') {
                        try {
                            var resp = await fetch(modelSource);
                            if (resp && resp.ok) {
                                modelSource = new Uint8Array(await resp.arrayBuffer());
                            }
                        } catch (_fetchErr) { /* let ORT load URL directly */ }
                    }
                    var session = await global.ort.InferenceSession.create(modelSource, {
                        executionProviders: ['wasm'],
                        graphOptimizationLevel: 'all'
                    });
                    sessionState.session = session;
                    sessionState.inputName = (session.inputNames && session.inputNames[0]) || 'input';
                    sessionState.outputName = (session.outputNames && session.outputNames[0]) || null;
                    return session;
                } catch (err) {
                    sessionState.failed = true;
                    console.warn('[MultimeasureRestDetect] ONNX session init failed:', err && err.message ? err.message : err);
                    return null;
                }
            })();
        }
        return sessionState.promise;
    }

    async function predictBlobsOnnx(blobs) {
        var n = blobs.length;
        if (!n) return [];
        var session = await getSession();
        if (!session) return null;
        var batch = new Float32Array(n * 28 * 28);
        for (var i = 0; i < n; i++) {
            batch.set(blobs[i], i * 784);
        }
        var tensor = new global.ort.Tensor('float32', batch, [n, 28, 28, 1]);
        var feeds = {};
        feeds[sessionState.inputName] = tensor;
        var outMap = await session.run(feeds);
        var outTensor = sessionState.outputName && outMap[sessionState.outputName]
            ? outMap[sessionState.outputName]
            : outMap[Object.keys(outMap)[0]];
        var data = outTensor.data;
        var rows = new Array(n);
        for (var r = 0; r < n; r++) {
            rows[r] = data.subarray(r * 11, (r + 1) * 11);
        }
        return rows;
    }

    function rgbaToGray(rgba, width, height) {
        var total = width * height;
        var gray = new Uint8Array(total);
        for (var i = 0, p = 0; i < total; i++, p += 4) {
            gray[i] = (77 * rgba[p] + 150 * rgba[p + 1] + 29 * rgba[p + 2] + 128) >> 8;
        }
        return gray;
    }

    function normalizeDigitBlob(cropGray, w, h) {
        var out = new Float32Array(28 * 28);
        if (w <= 0 || h <= 0) return out;
        var scale = 22.0 / Math.max(h, w);
        var nw = Math.max(1, Math.round(w * scale));
        var nh = Math.max(1, Math.round(h * scale));
        var y0 = Math.floor((28 - nh) / 2);
        var x0 = Math.floor((28 - nw) / 2);

        if (scale < 1.0) {
            // Area averaging (matches cv2.INTER_AREA)
            var scaleX = w / nw;
            var scaleY = h / nh;
            for (var dy = 0; dy < nh; dy++) {
                var sy0 = dy * scaleY;
                var sy1 = (dy + 1) * scaleY;
                var iy0 = Math.floor(sy0);
                var iy1 = Math.min(h, Math.ceil(sy1));
                for (var dx = 0; dx < nw; dx++) {
                    var sx0 = dx * scaleX;
                    var sx1 = (dx + 1) * scaleX;
                    var ix0 = Math.floor(sx0);
                    var ix1 = Math.min(w, Math.ceil(sx1));
                    var sum = 0.0;
                    var wsum = 0.0;
                    for (var sy = iy0; sy < iy1; sy++) {
                        var wy = Math.min(sy + 1, sy1) - Math.max(sy, sy0);
                        var rowOff = sy * w;
                        for (var sx = ix0; sx < ix1; sx++) {
                            var wx = Math.min(sx + 1, sx1) - Math.max(sx, sx0);
                            var wt = wx * wy;
                            sum += cropGray[rowOff + sx] * wt;
                            wsum += wt;
                        }
                    }
                    var val = wsum > 0 ? Math.round(sum / wsum) : 255;
                    out[(y0 + dy) * 28 + (x0 + dx)] = (255.0 - val) / 255.0;
                }
            }
        } else {
            // Bilinear interpolation (matches cv2.INTER_LINEAR)
            for (var by = 0; by < nh; by++) {
                var fy = (by + 0.5) * (h / nh) - 0.5;
                var yLo = Math.max(0, Math.min(h - 1, Math.floor(fy)));
                var yHi = Math.max(0, Math.min(h - 1, yLo + 1));
                var ty = Math.max(0, Math.min(1, fy - yLo));
                for (var bx = 0; bx < nw; bx++) {
                    var fx = (bx + 0.5) * (w / nw) - 0.5;
                    var xLo = Math.max(0, Math.min(w - 1, Math.floor(fx)));
                    var xHi = Math.max(0, Math.min(w - 1, xLo + 1));
                    var tx = Math.max(0, Math.min(1, fx - xLo));
                    var v00 = cropGray[yLo * w + xLo];
                    var v01 = cropGray[yLo * w + xHi];
                    var v10 = cropGray[yHi * w + xLo];
                    var v11 = cropGray[yHi * w + xHi];
                    var v0 = v00 + (v01 - v00) * tx;
                    var v1 = v10 + (v11 - v10) * tx;
                    var interp = Math.round(v0 + (v1 - v0) * ty);
                    out[(y0 + by) * 28 + (x0 + bx)] = (255.0 - interp) / 255.0;
                }
            }
        }
        return out;
    }

    function connectedComponents8(bw, w, h) {
        var total = w * h;
        var labels = new Int32Array(total);
        var queue = new Int32Array(total);
        var stats = []; // 1-based: stats[lbl - 1]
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

        var prof = new Float32Array(profLen);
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

    function detectInteriorSymbol(gray, gw, gh, x0, x1, top, sp, isSysStart) {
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

        // 1. Horizontal H-bar centered on line 2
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

        // 2. Diagonal/slanted H-bar across s1..s2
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

        // 3. Breitkopf/Boosey vertical rest blocks (2-bar or 4-bar)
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

    function extractCandidateBlobs(gray, gw, gh, scanX0, x1, top, sp, blockXs) {
        var y0 = Math.max(0, Math.round(top - 3.3 * sp));
        var y1 = Math.min(gh, Math.max(y0 + 5, Math.round(top - 0.10 * sp)));
        var bh = y1 - y0;
        var bwW = x1 - scanX0;
        if (bh <= 4 || bwW <= 4) {
            return { cands: [], nearTopInk: null, bwW: bwW, bh: bh, blockXs: blockXs, scanX0: scanX0, sp: sp };
        }

        var bw = new Uint8Array(bh * bwW);
        for (var y = 0; y < bh; y++) {
            var gOff = (y0 + y) * gw + scanX0;
            var bOff = y * bwW;
            for (var x = 0; x < bwW; x++) {
                if (gray[gOff + x] < 165) bw[bOff + x] = 1;
            }
        }
        var cc = connectedComponents8(bw, bwW, bh);

        // Identify hollow rehearsal boxes
        var boxes = [];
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
        for (var j = 0; j < cc.stats.length; j++) {
            var c = cc.stats[j];
            if (c.y <= 0 || c.x <= 0 || c.x + c.w >= bwW) continue;
            if (c.h < 0.72 * sp || c.h > 2.4 * sp || c.w < 0.15 * sp || c.w > 1.7 * sp || c.area < 0.11 * sp * sp) {
                continue;
            }
            if (bh - (c.y + c.h) > 1.5 * sp) continue;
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

            var crop = new Uint8Array(c.w * c.h);
            for (var ry = 0; ry < c.h; ry++) {
                var srcGrayOff = (y0 + c.y + ry) * gw + scanX0 + c.x;
                var srcLblOff = (c.y + ry) * bwW + c.x;
                var dstOff = ry * c.w;
                for (var rx = 0; rx < c.w; rx++) {
                    crop[dstOff + rx] = cc.labels[srcLblOff + rx] === c.label ? gray[srcGrayOff + rx] : 255;
                }
            }
            cands.push({
                x: c.x,
                y: c.y,
                w: c.w,
                h: c.h,
                by_bot: c.y + c.h,
                blob: normalizeDigitBlob(crop, c.w, c.h)
            });
        }

        return { cands: cands, nearTopInk: nearTopInk, bwW: bwW, bh: bh, blockXs: blockXs, scanX0: scanX0, sp: sp };
    }

    function decodeNumeralFromProbs(ctx, probsList) {
        var nearTopInk = ctx.nearTopInk;
        var bwW = ctx.bwW;
        var bh = ctx.bh;
        var sp = ctx.sp;
        var scanX0 = ctx.scanX0;
        var blockXs = ctx.blockXs;

        function totalClutter() {
            if (!nearTopInk || bwW <= 0) return false;
            var sum = 0;
            for (var i = 0; i < bwW; i++) sum += nearTopInk[i];
            return (sum / Math.max(1, bwW)) > 0.35;
        }

        if (!ctx.cands.length) {
            return { hyps: [], cluttered: totalClutter() };
        }

        var digitBlobs = [];
        for (var i = 0; i < ctx.cands.length; i++) {
            var pr = probsList[i];
            if (!pr) continue;
            var pNonDig = Number(pr[10]);
            if (pNonDig > 0.65) continue;
            var best1Idx = 0, best1Val = -1, best2Idx = 1, best2Val = -1;
            for (var d = 0; d < 10; d++) {
                var v = Number(pr[d]);
                if (v > best1Val) {
                    best2Idx = best1Idx; best2Val = best1Val;
                    best1Idx = d; best1Val = v;
                } else if (v > best2Val) {
                    best2Idx = d; best2Val = v;
                }
            }
            digitBlobs.push({
                x: ctx.cands[i].x,
                y: ctx.cands[i].y,
                w: ctx.cands[i].w,
                h: ctx.cands[i].h,
                by_bot: ctx.cands[i].by_bot,
                top2: [[best1Idx, best1Val], [best2Idx, best2Val]],
                p_digit: 1.0 - pNonDig
            });
        }

        if (!digitBlobs.length) {
            return { hyps: [], cluttered: totalClutter() };
        }

        digitBlobs.sort(function (a, b) { return a.x - b.x; });
        var clusters = [];
        for (var bi = 0; bi < digitBlobs.length; bi++) {
            var b = digitBlobs[bi];
            var placed = false;
            for (var ci = 0; ci < clusters.length; ci++) {
                var cl = clusters[ci];
                var last = cl[cl.length - 1];
                var gap = b.x - (last.x + last.w);
                if (gap >= -0.2 * sp && gap <= 0.85 * sp &&
                    Math.abs(b.by_bot - last.by_bot) <= 0.45 * sp &&
                    Math.max(b.h, last.h) / Math.max(1.0, Math.min(b.h, last.h)) <= 1.45) {
                    cl.push(b);
                    placed = true;
                    break;
                }
            }
            if (!placed) clusters.push([b]);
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
                dSum += bh - cl[idx].by_bot;
            }
            var meanP = pSum / cl.length;
            var distPen = Math.abs(cx - preferredCx) / Math.max(1.0, bwW);
            var meanDist = (dSum / cl.length) / Math.max(1.0, sp);
            return meanP - 0.35 * distPen - 0.15 * meanDist;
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
        for (var vi = 0; vi < hyps.length && valid.length < 3; vi++) {
            var val = hyps[vi][0];
            if (val >= 2 && val <= 299) {
                valid.push([val, Math.pow(hyps[vi][1], 1.0 / nd)]);
            }
        }
        return { hyps: valid, cluttered: false };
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

    /**
     * Detect multimeasure rests on one scanned page.
     *
     * @param {ImageData|{gray:Uint8Array,width:number,height:number}} imageSource
     * @param {object} pageData - { cxs, bxs, reviewSignals }
     * @param {number} metricWidth - coordinate space width (e.g. 2000)
     * @param {object} [options] - { autoApply?: boolean, predictFn?: function(blobs) }
     */
    async function detectPage(imageSource, pageData, metricWidth, options) {
        options = options || {};
        var autoApply = options.autoApply !== false;
        var predictFn = typeof options.predictFn === 'function' ? options.predictFn : predictBlobsOnnx;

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

        // Pass 1: find interior rest symbols and collect all candidate digit blobs for a single batched ONNX run.
        var pendingMeasures = [];
        var allBlobs = [];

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
                var inset = Math.max(4, Math.round(0.28 * sp0));
                var x0 = Math.max(0, Math.round(left * scale) + inset);
                var x1 = Math.min(gw, Math.round(right * scale) - inset);
                if (x1 - x0 < Math.floor(1.2 * sp0)) continue;

                var refined = refineLocalStaff(gray, gw, gh, x0, x1, estTop, estBot);
                var top = refined[0], sp = refined[2];
                var isSysStart = Math.abs(left - xStart) < 2.0;
                var sym = detectInteriorSymbol(gray, gw, gh, x0, x1, top, sp, isSysStart);
                if (!sym.kind) continue;

                var candCtx = extractCandidateBlobs(gray, gw, gh, sym.scanX0, x1, top, sp, sym.blockXs);
                var blobStart = allBlobs.length;
                for (var ci = 0; ci < candCtx.cands.length; ci++) {
                    allBlobs.push(candCtx.cands[ci].blob);
                }
                pendingMeasures.push({
                    sIdx: sIdx,
                    edges: edges,
                    barIdx: bIdx,
                    left: left,
                    right: right,
                    symKind: sym.kind,
                    candCtx: candCtx,
                    blobStart: blobStart,
                    blobCount: candCtx.cands.length
                });
            }
        }

        if (!pendingMeasures.length) {
            return pageData;
        }

        // Pass 2: single batched ONNX digit classification for the whole page.
        var allProbs = allBlobs.length ? await predictFn(allBlobs) : [];
        if (allBlobs.length && !allProbs) {
            return pageData;
        }

        // Pass 3: decode counts per system, apply consecutive-counter veto, auto-fill splits, emit reviewSignals.mmr.
        var bySystem = {};
        for (var pm = 0; pm < pendingMeasures.length; pm++) {
            var item = pendingMeasures[pm];
            var sliceProbs = item.blobCount ? allProbs.slice(item.blobStart, item.blobStart + item.blobCount) : [];
            var decoded = decodeNumeralFromProbs(item.candCtx, sliceProbs);
            if (decoded.cluttered) continue;

            var baseKind = (item.symKind === 'hbar' || item.symKind === 'hbar_strong') ? 'hbar' : item.symKind;
            var det = null;
            if (decoded.hyps.length && decoded.hyps[0][1] >= SUGGEST_PROB) {
                var candC = decoded.hyps[0][0];
                var candP = decoded.hyps[0][1];
                if (baseKind === 'block' && candC > 12) continue;
                var alt = null;
                if (decoded.hyps.length > 1 && decoded.hyps[1][1] >= 0.10) {
                    alt = [Math.round(decoded.hyps[1][0]), Math.round(decoded.hyps[1][1] * 10000) / 10000];
                }
                det = {
                    bar_idx: item.barIdx,
                    x0: Math.round(item.left * 10) / 10,
                    x1: Math.round(item.right * 10) / 10,
                    count: Math.round(candC),
                    p: Math.round(candP * 10000) / 10000,
                    kind: baseKind,
                    alt: alt
                };
            } else if (item.symKind === 'hbar_strong') {
                det = {
                    bar_idx: item.barIdx,
                    x0: Math.round(item.left * 10) / 10,
                    x1: Math.round(item.right * 10) / 10,
                    count: 0,
                    p: 0.0,
                    kind: 'tacet',
                    alt: null
                };
            }
            if (det) {
                if (!bySystem[item.sIdx]) bySystem[item.sIdx] = { edges: item.edges, dets: [] };
                bySystem[item.sIdx].dets.push(det);
            }
        }

        var systemKeys = Object.keys(bySystem);
        for (var sk = 0; sk < systemKeys.length; sk++) {
            var sysIdx = Number(systemKeys[sk]);
            var group = bySystem[sysIdx];
            var dets = suppressConsecutiveCounters(group.dets);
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
                mmrEntries.push(entry);
            }

            if (!signals[sysIdx]) {
                signals[sysIdx] = {
                    t: 0.394,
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

    var api = {
        AUTO_APPLY_PROB: AUTO_APPLY_PROB,
        SUGGEST_PROB: SUGGEST_PROB,
        REVIEW_BELOW_PROB: REVIEW_BELOW_PROB,
        isAvailable: isAvailable,
        getSession: getSession,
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
