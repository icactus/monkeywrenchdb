const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const onnxHelpersSource = fs.readFileSync(path.join(__dirname, '../synpdf_182/editmode/onnx-runtime-helpers.js'), 'utf8');
const staffGeomSource = fs.readFileSync(path.join(__dirname, '../synpdf_182/editmode/staff-geometry.js'), 'utf8');
const fsDetectSource = fs.readFileSync(path.join(__dirname, '../synpdf_182/editmode/fullscore-cnn-detect.js'), 'utf8');
const erSource = fs.readFileSync(path.join(__dirname, '../synpdf_182/editmode/exception-review.js'), 'utf8');

function loadFullScoreModule() {
    const ctx = vm.createContext({
        console, Math, Array, Object, Number, String, Boolean, Set, Map, JSON,
        Float32Array, Float64Array, Uint8Array, Uint8ClampedArray, Int16Array, Int32Array
    });
    ctx.self = ctx;
    ctx.window = ctx;
    vm.runInContext(onnxHelpersSource, ctx);
    vm.runInContext(staffGeomSource, ctx);
    vm.runInContext(fsDetectSource, ctx);
    return ctx.SynpdfFullScoreCnn;
}

function drawLine(gray, w, h, x0, y0, x1, y1, thickness = 1, val = 20) {
    const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1) * 2;
    const half = Math.floor(thickness / 2);
    for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const x = Math.round(x0 + (x1 - x0) * t);
        const y = Math.round(y0 + (y1 - y0) * t);
        for (let dy = -half; dy <= half; dy++) {
            for (let dx = -half; dx <= half; dx++) {
                const xx = x + dx, yy = y + dy;
                if (xx >= 0 && xx < w && yy >= 0 && yy < h) {
                    gray[yy * w + xx] = Math.min(gray[yy * w + xx], val);
                }
            }
        }
    }
}

function makeSyntheticScorePage({
    width = 1200,
    height = 1600,
    systems = [[120, 220, 320, 420], [740, 840, 940, 1040]],
    sp = 10,
    x1 = 120,
    x2 = 1080,
    barXs = [360, 600, 840],
    slope = 0.0,
    wobbleAmp = 0.0,
    segmentedBreakIndex = -1
} = {}) {
    const gray = new Uint8Array(width * height).fill(255);
    const cx = width * 0.5;
    for (const sysYs of systems) {
        const yTopAll = sysYs[0];
        const yBotAll = sysYs[sysYs.length - 1] + 4 * sp;
        const yMidAll = 0.5 * (yTopAll + yBotAll);

        // Draw 5-line staves with linear slope
        for (const y0 of sysYs) {
            for (let k = 0; k < 5; k++) {
                const yl = y0 + k * sp + (x1 - cx) * slope;
                const yr = y0 + k * sp + (x2 - cx) * slope;
                drawLine(gray, width, height, x1, yl, x2, yr, 1, 25);
            }
        }

        // Draw left & right system spines
        const x1Top = x1 - (yTopAll - yMidAll) * slope;
        const x1Bot = x1 - (yBotAll - yMidAll) * slope;
        drawLine(gray, width, height, x1Top, yTopAll, x1Bot, yBotAll, 2, 15);
        const x2Top = x2 - (yTopAll - yMidAll) * slope;
        const x2Bot = x2 - (yBotAll - yMidAll) * slope;
        drawLine(gray, width, height, x2Top, yTopAll, x2Bot, yBotAll, 2, 15);

        // Draw barlines (continuous or segmented, optionally skewed + wobbly!)
        for (const bx of barXs) {
            for (let si = 0; si < sysYs.length; si++) {
                const stTop = sysYs[si];
                const stBot = stTop + 4 * sp;
                const stMid = 0.5 * (stTop + stBot);
                const phase = sysYs.length > 1 ? (si / (sysYs.length - 1)) * Math.PI : 0;
                const wb = wobbleAmp * Math.sin(phase);
                const xTop = bx - (stTop - yMidAll) * slope + wb;
                const xBot = bx - (stBot - yMidAll) * slope + wb;
                drawLine(gray, width, height, xTop, stTop, xBot, stBot, 2, 15);

                // Bridge gap to next staff unless segmented break
                if (si < sysYs.length - 1 && si !== segmentedBreakIndex) {
                    const nextTop = sysYs[si + 1];
                    const nextPhase = ((si + 1) / (sysYs.length - 1)) * Math.PI;
                    const nextWb = wobbleAmp * Math.sin(nextPhase);
                    const xNext = bx - (nextTop - yMidAll) * slope + nextWb;
                    drawLine(gray, width, height, xBot, stBot, xNext, nextTop, 2, 15);
                }
            }
        }
    }
    return gray;
}

test('discovers all staves and separates 2-system synthetic full score with continuous barlines', async () => {
    const mod = loadFullScoreModule();
    const gray = makeSyntheticScorePage({
        systems: [[140, 240, 340, 440], [780, 880, 980, 1080]],
        barXs: [350, 590, 830]
    });
    const staves = mod.discoverFullScoreStaves(gray, 1200, 1600);
    assert.equal(staves.length, 8);

    // Mock Stage-1 break CNN using actual left-edge gap ink density from the 96x64 crop
    const breakPredictFn = async (flat, count) => {
        const out = new Float32Array(count);
        for (let i = 0; i < count; i++) {
            let gapInk = 0;
            // Center of left view is around col 24-28 (xLeft), gap band is rows 36..60
            for (let r = 38; r < 58; r++) {
                let rowMax = 0;
                for (let c = 20; c < 32; c++) {
                    const v = flat[i * 96 * 64 + r * 64 + c];
                    if (v > rowMax) rowMax = v;
                }
                gapInk += rowMax;
            }
            out[i] = (gapInk / 20) > 0.35 ? 0.98 : 0.02;
        }
        return out;
    };
    const barlinePredictFn = async (flat, count) => {
        const out = new Float32Array(count);
        for (let i = 0; i < count; i++) {
            // Check center vertical ink in ch1 (max ink) at center columns 14..18
            let centerInk = 0;
            for (let r = 8; r < 120; r++) {
                let cMax = 0;
                for (let c = 14; c <= 18; c++) {
                    const v = flat[(i * 128 * 32 + r * 32 + c) * 3 + 1];
                    if (v > cMax) cMax = v;
                }
                centerInk += cMax;
            }
            out[i] = (centerInk / 112) > 0.45 ? 0.99 : 0.01;
        }
        return out;
    };

    const res = await mod.detectFullScorePageAsync(gray, 1200, 1600, { breakPredictFn, barlinePredictFn });
    assert.equal(res.cxs.length, 2);
    assert.equal(res.cxs[0].autoFullScore.staffCount, 4);
    assert.equal(res.cxs[1].autoFullScore.staffCount, 4);
    for (let s = 0; s < 2; s++) {
        const intBars = res.bxs[s].slice(1, -1);
        assert.equal(intBars.length, 3, `sys ${s} bars=${JSON.stringify(intBars)}`);
        assert(Math.abs(intBars[0] - 350) <= 4);
        assert(Math.abs(intBars[1] - 590) <= 4);
        assert(Math.abs(intBars[2] - 830) <= 4);
    }
});

test('tracks skewed AND wobbly AND segmented choir barlines without missing any', () => {
    const mod = loadFullScoreModule();
    // 1.7 degree skew (slope = 0.03 -> ~25px shift across 6 staves!) + 9px nonlinear bow + segmented gap break between staves 2 & 3!
    const gray = makeSyntheticScorePage({
        width: 1200,
        height: 1500,
        systems: [[160, 260, 360, 480, 580, 680]],
        sp: 10,
        barXs: [340, 560, 790, 940],
        slope: 0.03,
        wobbleAmp: 9.0,
        segmentedBreakIndex: 2
    });
    const staves = mod.discoverFullScoreStaves(gray, 1200, 1500);
    assert.equal(staves.length, 6);
    const { bounds, candidates } = mod.proposeFullScoreBarlineCandidates(gray, 1200, 1500, staves);
    assert(Math.abs(bounds.slope - 0.03) < 0.008, `slope=${bounds.slope}`);

    for (const gx of [340, 560, 790, 940]) {
        const hit = candidates.find(c => Math.abs(c.x - gx) <= 10);
        assert(hit, `missed skewed/wobbly/segmented barline at x=${gx}; got ${candidates.map(c => Math.round(c.x))}`);
        const patch = mod.extractFullScoreBarlinePatch(gray, 1200, 1500, staves, hit);
        assert.equal(patch.length, 128 * 32 * 3);
        // Verify seam straightened the wobbly barline into the center columns (14..18) across the staff rows (ch2 > 0.5)
        let staffRows = 0, centeredRows = 0;
        for (let r = 0; r < 128; r++) {
            const occ = patch[(r * 32 + 16) * 3 + 2];
            if (occ > 0.5) {
                staffRows++;
                let cMax = 0;
                for (let c = 13; c <= 19; c++) cMax = Math.max(cMax, patch[(r * 32 + c) * 3 + 1]);
                if (cMax > 0.4) centeredRows++;
            }
        }
        assert(centeredRows / Math.max(1, staffRows) >= 0.85, `seam alignment too weak: ${centeredRows}/${staffRows}`);
    }
});

test('returns empty systems cleanly on blank/title pages', async () => {
    const mod = loadFullScoreModule();
    const gray = new Uint8Array(1000 * 1400).fill(255);
    const res = await mod.detectFullScorePageAsync(gray, 1000, 1400);
    assert.equal(res.cxs.length, 0);
    assert.equal(res.bxs.length, 0);
});

test('Exception Review includes full-score CNN systems and surfaces uncertain system breaks & barlines', () => {
    const ctx = vm.createContext({
        console, Math, Array, Object, Number, String, Boolean, Set, Map, JSON,
        document: {
            getElementById: () => null,
            querySelector: () => null,
            addEventListener: () => {}
        },
        window: {}
    });
    ctx.window = ctx;
    vm.runInContext(erSource, ctx);

    const metrics = [2000, {
        cxs: [{
            cs: [120, 1100],
            csl: [120, 1100],
            csr: [120, 1100],
            xs: { x1: 150, x2: 1850 },
            autoFullScore: { width: 2000, cnn: true, sp: 10, staffCount: 12, systemConf: 0.62, uncertainReason: 'bottom_break', staves: [] }
        }],
        bxs: [[150, 520, 910, 1420, 1850]],
        reviewSignals: [{
            t: 0.42,
            sp: 10,
            fullScoreCnn: 1,
            systemConf: 0.62,
            uncertainReason: 'bottom_break',
            divisi: 0,
            acc: [{ x: 520, s: 0.999 }, { x: 910, s: 0.72 }, { x: 1420, s: 0.998 }],
            rej: [{ x: 1160, s: 0.31 }],
            nms: []
        }]
    }];

    const queue = ctx.SynpdfExceptionReview.buildExceptionQueue(metrics, { preset: 'balanced' });
    const kinds = Array.from(queue.map(q => q.kind));
    // While system grouping is unresolved, barline flags for that same system are deferred
    assert.deepEqual(kinds, ['fullscore_system_check'], `expected only fullscore_system_check before confirmation, got ${JSON.stringify(kinds)}`);

    // Once system grouping is confirmed, barline flags for that system immediately surface
    const queueAfterConfirm = ctx.SynpdfExceptionReview.buildExceptionQueue(metrics, {
        preset: 'balanced',
        dismissed: new Set(['p1:s0:fullscore_system_check'])
    });
    const kindsAfter = queueAfterConfirm.map(q => q.kind);
    assert(kindsAfter.includes('low_accept'), `missing low_accept after confirm in ${JSON.stringify(kindsAfter)}`);
    assert(kindsAfter.includes('borderline_reject'), `missing borderline_reject after confirm in ${JSON.stringify(kindsAfter)}`);

    // Tall full-score system preview must stay zoomed to readable scale and scrollable (never crushed to 340px!)
    const fsSys = metrics[1].cxs[0];
    const fsSig = metrics[1].reviewSignals[0];
    const fsLayout = ctx.SynpdfExceptionReview.computeStripDisplayLayout(1040, 2100, { kind: 'low_accept', spatium: 11 }, fsSys, fsSig);
    assert.equal(fsLayout.scrollable, true);
    assert(fsLayout.destScale >= 0.85, `expected zoomed full-score scale >= 0.85, got ${fsLayout.destScale}`);
    assert(fsLayout.dw >= 900 && fsLayout.dh >= 1700, `expected readable canvas size, got ${fsLayout.dw}x${fsLayout.dh}`);

    // Normal single staff stays un-scrolled and fitted within 340px height
    const singleLayout = ctx.SynpdfExceptionReview.computeStripDisplayLayout(900, 140, { kind: 'low_accept', spatium: 12 }, { cs: [100, 148] }, null);
    assert.equal(singleLayout.scrollable, false);
    assert(singleLayout.dh <= 340);
});

test('wide-margin gap-spine gate prevents false merging two separate systems even if Stage-1 CNN outputs 0.95', async () => {
    const mod = loadFullScoreModule();
    const gray = makeSyntheticScorePage({
        systems: [[140, 240, 340], [660, 760, 860]],
        barXs: [350, 620, 860]
    });
    const staves = mod.discoverFullScoreStaves(gray, 1200, 1600);
    assert.equal(staves.length, 6);

    // Deliberately hostile CNN that guesses 0.95 ("same system") for EVERY pair including the blank inter-system gap!
    const alwaysMergeCnn = async (_flat, count) => new Float32Array(count).fill(0.95);
    const groups = await mod.groupFullScoreSystemsAsync(gray, 1200, 1600, staves, {
        breakPredictFn: alwaysMergeCnn,
        breakThreshold: 0.5
    });
    assert.equal(groups.length, 2, `gap-spine gate must separate blank inter-system break; got ${groups.length} groups`);
    assert.equal(groups[0].staves.length, 3);
    assert.equal(groups[1].staves.length, 3);
});

test('splitMemberStavesAtY and detectFullScoreGroupsAsync cleanly split a merged full-score system into 2 systems', async () => {
    const mod = loadFullScoreModule();
    const gray = makeSyntheticScorePage({
        systems: [[140, 240, 340], [660, 760, 860]],
        barXs: [350, 620, 860]
    });
    const staves = mod.discoverFullScoreStaves(gray, 1200, 1600);
    const fakeMerged = {
        cs: [140, 900],
        xs: { x1: 120, x2: 1080 },
        autoFullScore: {
            width: 1200,
            cnn: true,
            staves: staves.map(st => ({
                cs: [0, 1, 2, 3, 4].map(k => Math.round(st.ltop + k * st.sp)),
                csl: [0, 1, 2, 3, 4].map(k => Math.round(st.ltop + k * st.sp)),
                csr: [0, 1, 2, 3, 4].map(k => Math.round(st.rtop + k * st.sp)),
                xs: { x1: Math.round(st.x1), x2: Math.round(st.x2) }
            }))
        }
    };
    const halves = mod.splitMemberStavesAtY(fakeMerged, 510, 1200);
    assert(Array.isArray(halves) && halves.length === 2);
    assert.equal(halves[0].length, 3);
    assert.equal(halves[1].length, 3);

    const barlinePredictFn = async (flat, count) => {
        const out = new Float32Array(count);
        for (let i = 0; i < count; i++) {
            let centerInk = 0;
            for (let r = 8; r < 120; r++) {
                let cMax = 0;
                for (let c = 14; c <= 18; c++) cMax = Math.max(cMax, flat[(i * 128 * 32 + r * 32 + c) * 3 + 1]);
                centerInk += cMax;
            }
            out[i] = (centerInk / 112) > 0.45 ? 0.99 : 0.01;
        }
        return out;
    };
    const splitRes = await mod.detectFullScoreGroupsAsync(gray, 1200, 1600, halves, { barlinePredictFn });
    assert.equal(splitRes.cxs.length, 2);
    assert.equal(splitRes.bxs[0].slice(1, -1).length, 3);
    assert.equal(splitRes.bxs[1].slice(1, -1).length, 3);
});

test('refineLeftBoundary snaps x1 past left-margin instrument labels onto the printed left system barline', () => {
    const mod = loadFullScoreModule();
    const gw = 1200, gh = 800, sp = 10;
    const gray = new Uint8Array(gw * gh).fill(255);
    const xLeftBar = 260, xRightBar = 1080;
    const staffTops = [120, 220, 320, 420];
    // Draw staves starting at xLeftBar and ending at xRightBar
    for (const top of staffTops) {
        for (let k = 0; k < 5; k++) {
            const y = top + k * sp;
            for (let x = xLeftBar; x <= xRightBar; x++) gray[y * gw + x] = 20;
        }
        // Dense instrument label ink blobs extending from x=155..242 at staff y-heights
        for (let x = 155; x <= 242; x++) {
            if ((x % 7) < 4) {
                for (let y = top + 10; y <= top + 28; y++) gray[y * gw + x] = 35;
            }
        }
    }
    // Left system barline at xLeftBar and right closing barline at xRightBar
    for (let y = staffTops[0]; y <= staffTops[staffTops.length - 1] + 4 * sp; y++) {
        for (let dx = -1; dx <= 1; dx++) {
            gray[y * gw + xLeftBar + dx] = 15;
            gray[y * gw + xRightBar + dx] = 15;
        }
    }
    const staves = staffTops.map(top => ({
        x1: 155, // polluted by instrument labels
        x2: xRightBar,
        ltop: top,
        rtop: top,
        lbot: top + 4 * sp,
        rbot: top + 4 * sp,
        sp
    }));
    const bounds = mod.computeSystemBounds(staves);
    const refinedX1 = mod.refineLeftBoundary(gray, gw, gh, staves, bounds);
    assert(Math.abs(refinedX1 - xLeftBar) <= 2, `expected refined x1 near ${xLeftBar}, got ${refinedX1}`);
});

test('level staves with sheared barlines keep the heavy opening stroke beyond the part names', async () => {
    const mod = loadFullScoreModule();
    const w = 1200, h = 1400, sp = 10;
    const gray = new Uint8Array(w * h).fill(255);
    const staves = [];
    const drift = y => (y - 670) * 0.03;
    for (let top = 100; top <= 1200; top += 100) {
        for (let y = top; y <= top + 40; y += sp) {
            drawLine(gray, w, h, 260 + drift(y), y, 1080 + drift(y), y);
        }
        // Dense, aligned text strokes stop at each staff, unlike the system bar.
        for (let x = 80; x <= 216; x += 8) drawLine(gray, w, h, x, top, x, top + 40, 4);
        staves.push({ x1: 80, x2: 1080 + drift(top + 20), ltop: top, rtop: top,
            lbot: top + 40, rbot: top + 40, sp });
    }
    for (const x of [260, 600, 1080]) {
        drawLine(gray, w, h, x + drift(100), 100, x + drift(1240), 1240, x === 260 ? 6 : 2);
    }
    const result = await mod.detectFullScoreGroupsAsync(gray, w, h, [staves], {
        barlinePredictFn: async (_, count) => new Float32Array(count).fill(1)
    });
    const [sys] = result.cxs;
    const [bars] = result.bxs;
    assert.equal(bars.length, 3);
    for (const [i, center] of [260, 600, 1080].entries()) {
        assert(Math.abs(bars[i] - center) <= 2, String(bars));
        for (const y of [100, 670, 1240]) {
            const x = mod.barlineXAtY(sys, bars[i], y, w);
            assert(Math.abs(x - (center + drift(y))) <= 2, 'x=' + x + ' at y=' + y);
        }
    }
    assert.equal(sys.xs.x1, bars[0]);
    assert.equal(sys.xs.x2, bars.at(-1));
});

test('Edit Mode draws and edits the saved contour after scaling, including split measures', () => {
    const cnn = loadFullScoreModule();
    const elements = [];
    const sys = {
        cs: [50, 270], xs: { x1: 50, x2: 550 },
        autoFullScore: { width: 1200, barlineXs: { 600: [570, 610, 600] },
            staves: [100, 300, 500].map(y => ({ cs: [y, y + 40], xs: { x1: 100, x2: 1100 } })) }
    };
    const metrics = [600, { cxs: [sys], bxs: [[50, 150, -300, 550]] }];
    const ctx = vm.createContext({
        SynpdfFullScoreCnn: cnn, deMetriek$$module$synpdf: metrics,
        deMaten$$module$synpdf: [], deTijden$$module$synpdf: [], opt$$module$synpdf: { advncd: true },
        $(name) {
            if (name === '.maten') return { remove() {} };
            if (name === '#notation') return { append(el) { elements.push(el); } };
            return { css(style) { Object.assign(this, style); return this; } };
        },
        document: { getElementById: () => ({ value: '1' }) },
        getNotationPoint: e => e, getSystemHitBounds: () => ({ top: 50, bottom: 270 }),
        MetricStore: { getMetricData: () => metrics, setMetricData() {} },
        SynpdfCorrectionTools: { updateAcceptedBarlinesForPage() {} }, requestRefresh() {}
    });
    ctx.window = ctx;
    function load(file, functions) {
        const source = fs.readFileSync(path.join(__dirname, '../synpdf_182/editmode', file), 'utf8');
        for (const name of functions) {
            const start = source.indexOf('function ' + name + '(');
            vm.runInContext(source.slice(start, source.indexOf('\n}', start) + 2), ctx);
        }
    }
    load('synpdf-edit-mode.js', ['knip$$module$synpdf', 'markNarrowMeasure$$module$synpdf', 'maatStrepen$$module$synpdf']);
    load('edit-mode-tools.js', ['addRemoveBxs$$module$synpdf']);
    ctx.knip$$module$synpdf({}, metrics[1], 800);
    ctx.maatStrepen$$module$synpdf();
    assert.equal(elements.length, 3);
    assert.equal(elements[1].width, 155); // interior bow reaches x=305
    assert.equal(elements[2].left, 283); // extrapolated to the top of the first staff
    assert(elements[1].clipPath.includes('155px 110px'));
    assert(elements[2].clipPath.includes('22px 110px'));
    assert.equal(cnn.barlineXAtY(sys, 150, 60, 600), 150, 'inserted bar stays independent');
    metrics[1].bxs[0][2] = 300;
    ctx.addRemoveBxs$$module$synpdf({ x: 285, y: 60 });
    assert.deepEqual(metrics[1].bxs[0], [50, 150, 550]);
});

test('findOpenStaffEndBoundary trims open-staff courtesy key/time signature tails without trimming closed systems', () => {
    const mod = loadFullScoreModule();
    const gw = 1200, gh = 800, sp = 10;
    const xLeftBar = 160, xCloseBar = 1020, xOpenEnd = 1075;
    const staffTops = [120, 220, 320, 420];

    function buildPage(closedAtEnd) {
        const gray = new Uint8Array(gw * gh).fill(255);
        for (const top of staffTops) {
            for (let k = 0; k < 5; k++) {
                const y = top + k * sp;
                for (let x = xLeftBar; x <= xOpenEnd; x++) gray[y * gw + x] = 20;
            }
        }
        // Left spine + interior barline at x=600 + closing barline at xCloseBar
        for (const bx of [xLeftBar, 600, xCloseBar]) {
            for (let y = staffTops[0]; y <= staffTops[staffTops.length - 1] + 4 * sp; y++) {
                for (let dx = -1; dx <= 1; dx++) gray[y * gw + bx + dx] = 15;
            }
        }
        if (closedAtEnd) {
            for (let y = staffTops[0]; y <= staffTops[staffTops.length - 1] + 4 * sp; y++) {
                for (let dx = -1; dx <= 1; dx++) gray[y * gw + xOpenEnd + dx] = 15;
            }
        } else {
            // Courtesy key signature accidentals inside the open tail (x=1040..1060), no full-system closing barline at xOpenEnd
            for (const top of staffTops) {
                for (let y = top + 5; y <= top + 28; y++) {
                    gray[y * gw + 1044] = 25;
                    gray[y * gw + 1052] = 25;
                }
            }
        }
        return gray;
    }

    const staves = staffTops.map(top => ({
        x1: xLeftBar,
        x2: xOpenEnd,
        ltop: top,
        rtop: top,
        lbot: top + 4 * sp,
        rbot: top + 4 * sp,
        sp
    }));
    const bounds = mod.computeSystemBounds(staves);

    const openGray = buildPage(false);
    const trimmed = mod.findOpenStaffEndBoundary(openGray, gw, gh, staves, bounds, [600, xCloseBar]);
    assert.equal(trimmed, xCloseBar, `expected open courtesy tail to trim to ${xCloseBar}, got ${trimmed}`);

    const closedGray = buildPage(true);
    const notTrimmed = mod.findOpenStaffEndBoundary(closedGray, gw, gh, staves, bounds, [600, xCloseBar]);
    assert.equal(notTrimmed, null, `expected normal closed system NOT to be trimmed, got ${notTrimmed}`);
});

test('Exception Review full-score split replaces merged system signals, purges stale hardcases, and remaps dismissed IDs', () => {
    const er = require(path.join(__dirname, '..', 'synpdf_182/editmode/exception-review.js'));
    const mkStaff = top => ({ cs: [top, top + 10, top + 20, top + 30, top + 40], xs: { x1: 150, x2: 1850 } });
    const mergedSys = {
        cs: [100, 740],
        csl: [100, 740],
        csr: [100, 740],
        xs: { x1: 150, x2: 1850 },
        autoFullScore: {
            width: 2000,
            cnn: true,
            sp: 10,
            systemConf: 0.92,
            suggestedSplitY: 420,
            staves: [mkStaff(100), mkStaff(220), mkStaff(540), mkStaff(660)]
        }
    };
    const nextSys = {
        cs: [900, 1100],
        xs: { x1: 150, x2: 1850 },
        autoFullScore: { width: 2000, cnn: true, sp: 10, systemConf: 0.99, staves: [mkStaff(900), mkStaff(1060)] }
    };

    const gaps = er.getSplitGapsForSystem(mergedSys, 2000);
    assert.equal(gaps.length, 3);
    assert.equal(gaps[1].suggested, true, 'middle inter-system gap should be marked suggested');
    assert.equal(gaps[1].upperCount, 2);
    assert.equal(gaps[1].lowerCount, 2);

    const metrics = [2000, {
        cxs: [mergedSys, nextSys],
        bxs: [[150, 500, 950, 1850], [150, 1000, 1850]],
        reviewSignals: [
            { t: 0.289, sp: 10, fullScoreCnn: 1, systemConf: 0.92, acc: [{ x: 950, s: 0.45 }], rej: [], nms: [] },
            { t: 0.289, sp: 10, fullScoreCnn: 1, systemConf: 0.99, acc: [{ x: 1000, s: 0.60 }], rej: [], nms: [] }
        ],
        reviewHardCases: [{ page: 1, x: 475, y: 210, label: 0, fullScore: 1 }]
    }];

    const upperSys = { cs: [100, 260], xs: { x1: 150, x2: 1850 }, autoFullScore: { width: 2000, cnn: true, sp: 10, systemConf: 1.0, staves: [mkStaff(100), mkStaff(220)] } };
    const lowerSys = { cs: [540, 700], xs: { x1: 150, x2: 1850 }, autoFullScore: { width: 2000, cnn: true, sp: 10, systemConf: 1.0, staves: [mkStaff(540), mkStaff(660)] } };
    const applied = er.applyFullScoreSplitToMetrics(
        metrics, 1, 0,
        [upperSys, lowerSys],
        [[150, 620, 1850], [150, 780, 1280, 1850]],
        [
            { t: 0.289, sp: 10, fullScoreCnn: 1, systemConf: 1.0, acc: [{ x: 620, s: 0.99 }], rej: [], nms: [] },
            { t: 0.289, sp: 10, fullScoreCnn: 1, systemConf: 1.0, acc: [{ x: 780, s: 0.65 }, { x: 1280, s: 0.99 }], rej: [], nms: [] }
        ]
    );
    assert.ok(applied);
    assert.equal(metrics[1].cxs.length, 3);
    assert.equal(metrics[1].bxs.length, 3);
    assert.equal(metrics[1].reviewSignals.length, 3);
    assert.equal(metrics[1].reviewHardCases, undefined, 'polluted merged-system hardcase should be purged');

    const dismissed = new Set(['p1:s0:low_accept:950', 'p1:s1:low_accept:1000', 'p2:s0:low_accept:400']);
    const remapped = er.remapDismissedAfterSystemReplace(dismissed, 1, 0, 1);
    assert.equal(remapped.has('p1:s0:low_accept:950'), false, 'stale merged-system dismissal removed');
    assert.equal(remapped.has('p1:s2:low_accept:1000'), true, 'downstream system on same page shifted from s1 -> s2');
    assert.equal(remapped.has('p2:s0:low_accept:400'), true, 'other pages preserved');

    // Recomputed queue drops stale x=950 barline and surfaces ONLY freshly recalculated x=780 barline on lower half (s1)
    const queue = er.buildExceptionQueue(metrics, { preset: 'balanced', dismissed: remapped });
    assert.equal(queue.length, 1);
    assert.equal(queue[0].systemIndex, 1);
    assert.equal(queue[0].x, 780);
});

test('discoverFullScoreStaves rejects multi-line printed text / titles while keeping real 5-line staves', () => {
    const mod = loadFullScoreModule();
    const gw = 1200, gh = 900, sp = 10;
    const gray = new Uint8Array(gw * gh).fill(255);

    // Draw 5 rows of choppy simulated title/prose text at y = 120, 130, 140, 150, 160 (sp=10 apart, letter blocks + spaces!)
    for (let row = 0; row < 5; row++) {
        const y0 = 120 + row * sp;
        for (let x = 220; x <= 980; x++) {
            // Simulate letters (4px strokes, 3px letter gaps, 18px word spaces)
            const inWord = (x % 62) < 44;
            const inStroke = (x % 7) < 3;
            if (inWord && inStroke) {
                for (let dy = 0; dy <= 2; dy++) gray[(y0 + dy) * gw + x] = 25;
            }
        }
    }

    // Draw a real 2-staff system below (continuous 5-line staves at y=400 and y=520)
    for (const top of [400, 520]) {
        for (let k = 0; k < 5; k++) {
            const y = top + k * sp;
            for (let x = 150; x <= 1050; x++) gray[y * gw + x] = 20;
        }
    }
    const staves = mod.discoverFullScoreStaves(gray, gw, gh);
    assert.equal(staves.length, 2, `expected only the 2 real staves (no text block), got ${staves.length}`);
    assert(staves.every(st => st.ltop > 350), `text block above y=350 should be rejected: ${JSON.stringify(staves.map(s => s.ltop))}`);
});

test('Exception Review merge and delete helpers handle falsely split systems and false text systems', () => {
    const mod = loadFullScoreModule();
    const er = require(path.join(__dirname, '..', 'synpdf_182/editmode/exception-review.js'));
    const mkStaff = top => ({ cs: [top, top + 10, top + 20, top + 30, top + 40], xs: { x1: 150, x2: 1850 } });
    const sysA = {
        cs: [100, 240],
        xs: { x1: 150, x2: 1850 },
        autoFullScore: { width: 2000, cnn: true, sp: 10, systemConf: 0.62, uncertainReason: 'bottom_break', staves: [mkStaff(100), mkStaff(200)] }
    };
    const sysB = {
        cs: [320, 360],
        xs: { x1: 150, x2: 1850 },
        autoFullScore: { width: 2000, cnn: true, sp: 10, systemConf: 0.62, uncertainReason: 'top_break', staves: [mkStaff(320)] }
    };
    const sysC = {
        cs: [600, 740],
        xs: { x1: 150, x2: 1850 },
        autoFullScore: { width: 2000, cnn: true, sp: 10, systemConf: 0.99, staves: [mkStaff(600), mkStaff(700)] }
    };

    const combined = mod.mergeMemberStaves(sysA, sysB, 2000);
    assert.equal(combined.length, 3, 'mergeMemberStaves combines upper + lower staves in top-to-bottom order');

    const metrics = [2000, {
        cxs: [sysA, sysB, sysC],
        bxs: [[150, 900, 1850], [150, 900, 1850], [150, 1000, 1850]],
        reviewSignals: [
            { t: 0.289, sp: 10, fullScoreCnn: 1, systemConf: 0.62, uncertainReason: 'bottom_break', acc: [], rej: [], nms: [] },
            { t: 0.289, sp: 10, fullScoreCnn: 1, systemConf: 0.62, uncertainReason: 'top_break', acc: [], rej: [], nms: [] },
            { t: 0.289, sp: 10, fullScoreCnn: 1, systemConf: 0.99, acc: [{ x: 1000, s: 0.70 }], rej: [], nms: [] }
        ]
    }];

    const mergedCx = { cs: [100, 360], xs: { x1: 150, x2: 1850 }, autoFullScore: { width: 2000, cnn: true, sp: 10, systemConf: 1.0, staves: [mkStaff(100), mkStaff(200), mkStaff(320)] } };
    const mergedRes = er.applyFullScoreMergeToMetrics(
        metrics, 1, 0, mergedCx, [150, 900, 1850],
        { t: 0.289, sp: 10, fullScoreCnn: 1, systemConf: 1.0, acc: [{ x: 900, s: 0.99 }], rej: [], nms: [] }
    );
    assert.ok(mergedRes);
    assert.equal(metrics[1].cxs.length, 2);
    assert.equal(metrics[1].bxs.length, 2);
    assert.equal(metrics[1].reviewSignals.length, 2);

    const remapped = er.remapDismissedAfterSystemReplace(new Set(['p1:s0:fullscore_system_check', 'p1:s1:fullscore_system_check', 'p1:s2:low_accept:1000']), 1, 0, -1, 2);
    assert.equal(remapped.has('p1:s0:fullscore_system_check'), false);
    assert.equal(remapped.has('p1:s1:low_accept:1000'), true, 'system index 2 shifts down to index 1 after merging 0+1');

    // Delete false system helper
    const delRes = er.deleteSystemFromMetrics(metrics, 1, 1);
    assert.ok(delRes);
    assert.equal(metrics[1].cxs.length, 1);
    assert.equal(metrics[1].bxs.length, 1);
    assert.equal(metrics[1].reviewSignals.length, 1);
});

test('piano reductions keep disconnected solo bars and reject stems confined to one hand', async () => {
    const mod = loadFullScoreModule();
    const gray = makeSyntheticScorePage({
        systems: [[100, 210, 330]], segmentedBreakIndex: 0, barXs: [350, 830]
    });
    drawLine(gray, 1200, 1600, 590, 200, 590, 268, 2);
    const staves = mod.discoverFullScoreStaves(gray, 1200, 1600);
    assert.equal(staves.length, 3);
    const barlinePredictFn = async (_, count) => new Float32Array(count).fill(0.99);
    const detect = piano => mod.detectFullScoreGroupsAsync(gray, 1200, 1600, [staves], {barlinePredictFn, piano});
    const baseline = await detect(false);
    assert.ok(baseline.bxs[0].some(x => Math.abs(x - 590) < 4));
    const result = await detect(true);
    const bars = result.bxs[0];
    assert.equal(bars.length, 4);
    assert.ok(Math.abs(bars[1] - 350) < 4 && Math.abs(bars[2] - 830) < 4);
    assert.equal(result.cxs[0].autoFullScore.staves.length, 3);
});

test('piano editions with separate strokes on both staves still detect measures', async () => {
    const mod = loadFullScoreModule();
    const gray = makeSyntheticScorePage({
        systems: [[100, 210]], segmentedBreakIndex: 0, barXs: [350, 830]
    });
    const staves = mod.discoverFullScoreStaves(gray, 1200, 1600);
    const result = await mod.detectFullScoreGroupsAsync(gray, 1200, 1600, [staves], {
        barlinePredictFn: async (_, count) => new Float32Array(count).fill(0.99), piano: true
    });
    assert.equal(result.bxs[0].length, 4);
});

test('a new small solo staff above the next piano pair separates tightly spaced systems', async () => {
    const mod = loadFullScoreModule();
    const staves = [6, 10, 10, 6, 10, 10].map((sp, i) => ({
        sp, x1: 50, x2: 950, ltop: 100 + 100*i, rtop: 100 + 100*i,
        lbot: 100 + 100*i + 4*sp, rbot: 100 + 100*i + 4*sp
    }));
    const gray = new Uint8Array(1000 * 800).fill(255);
    const group = piano => mod.groupFullScoreSystemsAsync(gray, 1000, 800, staves, {
        breakPredictFn: async (_, count) => new Float32Array(count).fill(0.98),
        skipSpineGate: true, piano
    });
    assert.equal((await group(false)).length, 1);
    assert.deepEqual(Array.from(await group(true), g => g.staves.length), [3, 3]);
});

test('full-score diagnostics expose straight-column spine coverage and mark piano-filtered stems', async () => {
    const mod = loadFullScoreModule();
    const gray = makeSyntheticScorePage({
        systems: [[100, 210, 320, 430]], barXs: [350, 830]
    });
    // Single-staff stem ~1.5 spatiums (15px) left of the real 4-staff barline at x=830
    drawLine(gray, 1200, 1600, 815, 208, 815, 252, 2);
    const staves = mod.discoverFullScoreStaves(gray, 1200, 1600);
    assert.equal(staves.length, 4);

    const res = await mod.detectFullScoreGroupsAsync(gray, 1200, 1600, [staves], {
        barlinePredictFn: async (_, count) => new Float32Array(count).fill(0.99)
    });
    const diag = res.diagnostics[0];
    const realBar = diag.find(d => Math.abs(d.x - 830) <= 3);
    assert.ok(realBar, 'expected real barline diagnostic near x=830');
    assert.equal(realBar.colStaffCov, 1);
    assert.equal(realBar.colGapCov, 1);

    // Check piano pair filtering marks rejected single-hand stems with filteredOut=true
    const pianoGray = makeSyntheticScorePage({
        systems: [[100, 210, 330]], segmentedBreakIndex: 0, barXs: [350, 830]
    });
    drawLine(pianoGray, 1200, 1600, 590, 200, 590, 268, 2);
    const pianoStaves = mod.discoverFullScoreStaves(pianoGray, 1200, 1600);
    const pianoRes = await mod.detectFullScoreGroupsAsync(pianoGray, 1200, 1600, [pianoStaves], {
        barlinePredictFn: async (_, count) => new Float32Array(count).fill(0.99),
        piano: true
    });
    const stemDiag = pianoRes.diagnostics[0].find(d => Math.abs(d.x - 590) <= 4);
    assert.ok(stemDiag, 'expected single-hand stem in piano diagnostics');
    assert.equal(stemDiag.filteredOut, true);
});
