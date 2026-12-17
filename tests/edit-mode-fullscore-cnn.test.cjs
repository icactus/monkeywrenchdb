const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const fsDetectSource = fs.readFileSync(path.join(__dirname, '../synpdf_182/editmode/fullscore-cnn-detect.js'), 'utf8');
const erSource = fs.readFileSync(path.join(__dirname, '../synpdf_182/editmode/exception-review.js'), 'utf8');

function loadFullScoreModule() {
    const ctx = vm.createContext({
        console, Math, Array, Object, Number, String, Boolean, Set, Map, JSON,
        Float32Array, Float64Array, Uint8Array, Uint8ClampedArray, Int16Array, Int32Array
    });
    ctx.self = ctx;
    ctx.window = ctx;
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
    const kinds = queue.map(q => q.kind);
    assert(kinds.includes('fullscore_system_check'), `missing fullscore_system_check in ${JSON.stringify(kinds)}`);
    assert(kinds.includes('low_accept'), `missing low_accept in ${JSON.stringify(kinds)}`);
    assert(kinds.includes('borderline_reject'), `missing borderline_reject in ${JSON.stringify(kinds)}`);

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
