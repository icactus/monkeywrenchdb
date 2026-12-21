'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const divisiCnn = require(path.join(__dirname, '..', 'synpdf_182/editmode/divisi-cnn-detect.js'));
const mmrDetect = require(path.join(__dirname, '..', 'synpdf_182/editmode/multimeasure-rest-detect.js'));
const review = require(path.join(__dirname, '..', 'synpdf_182/editmode/exception-review.js'));
const BarlineDetectV2 = require(path.join(__dirname, '..', 'synpdf_182/editmode/barline-detect-v2.js'));

function makeWhiteImage(w, h) {
    const rgba = new Uint8ClampedArray(w * h * 4);
    rgba.fill(255);
    const gray = new Uint8Array(w * h);
    gray.fill(255);
    return { rgba, gray, width: w, height: h, stride: w * 4 };
}

function drawRect(img, x0, y0, x1, y1, val = 20) {
    const xa = Math.max(0, Math.round(x0)), xb = Math.min(img.width - 1, Math.round(x1));
    const ya = Math.max(0, Math.round(y0)), yb = Math.min(img.height - 1, Math.round(y1));
    for (let y = ya; y <= yb; y++) {
        for (let x = xa; x <= xb; x++) {
            img.gray[y * img.width + x] = val;
            const o = y * img.stride + x * 4;
            img.rgba[o] = val;
            img.rgba[o + 1] = val;
            img.rgba[o + 2] = val;
            img.rgba[o + 3] = 255;
        }
    }
}

function draw5Lines(img, x1, x2, ltop, rtop, sp) {
    for (let k = 0; k < 5; k++) {
        for (let x = Math.round(x1); x <= Math.round(x2); x++) {
            const t = (x - x1) / Math.max(1, x2 - x1);
            const y = Math.round(ltop + k * sp + t * (rtop - ltop));
            if (y >= 0 && y < img.height && x >= 0 && x < img.width) {
                img.gray[y * img.width + x] = 40;
                const o = y * img.stride + x * 4;
                img.rgba[o] = 40; img.rgba[o + 1] = 40; img.rgba[o + 2] = 40; img.rgba[o + 3] = 255;
            }
        }
    }
}

function makeStaffObj(x1, x2, ltop, rtop, sp) {
    const csl = [0, 1, 2, 3, 4].map(k => ltop + k * sp);
    const csr = [0, 1, 2, 3, 4].map(k => rtop + k * sp);
    const cs = csl.map((v, i) => 0.5 * (v + csr[i]));
    return { cs, csl, csr, xs: { x1, x2 } };
}

test('union candidate generator proposes connected, disconnected, and 1.5-deg tilted 2-staff barlines', () => {
    const img = makeWhiteImage(900, 380);
    const sp = 14;
    // Slight downward slope: +20 px over 800 px (~1.43 deg)
    const upperSys = makeStaffObj(50, 850, 70, 90, sp);
    const lowerSys = makeStaffObj(50, 850, 190, 210, sp);
    draw5Lines(img, 50, 850, 70, 90, sp);
    draw5Lines(img, 50, 850, 190, 210, sp);

    const upper = divisiCnn.staffGeomFromSystem(upperSys);
    const lower = divisiCnn.staffGeomFromSystem(lowerSys);
    const slope = divisiCnn.estimatePairSlope(upper, lower);
    assert.ok(Math.abs(slope - 20 / 800) < 1e-4);

    // Connected tilted barline at xMid = 260
    const yMid = 0.5 * (80 + 256);
    for (let y = 74; y <= 258; y++) {
        const x = Math.round(260 - (y - yMid) * slope);
        drawRect(img, x, y, x + 1, y, 25);
    }
    // Disconnected tilted barline at xMid = 540 (upper + lower ONLY, gap completely white!)
    for (let y = 80; y <= 140; y++) {
        const x = Math.round(540 - (y - yMid) * slope);
        drawRect(img, x, y, x + 1, y, 25);
    }
    for (let y = 200; y <= 262; y++) {
        const x = Math.round(540 - (y - yMid) * slope);
        drawRect(img, x, y, x + 1, y, 25);
    }

    const cands = divisiCnn.proposeDivisiBarlineCandidates(img.gray, img.width, img.height, upper, lower);
    assert.ok(cands.some(x => Math.abs(x - 260) <= 2), 'connected tilted barline proposed');
    assert.ok(cands.some(x => Math.abs(x - 540) <= 2), 'disconnected tilted barline proposed');

    // Verify 3-band deskewed patch keeps tilted connected barline razor-vertical in center column 15..16
    const patch = divisiCnn.extract3BandPatch(img.gray, img.width, img.height, 260, upper, lower, 32, 1.5, 1.5);
    let centerDarkRows = 0;
    for (let r = 8; r < 88; r++) {
        if (Math.max(patch[r * 32 + 15], patch[r * 32 + 16]) > 0.5) centerDarkRows++;
    }
    assert.ok(centerDarkRows >= 72, `expected vertical deskewed barline across >=72/80 rows, got ${centerDarkRows}`);
});

test('1D DP pairing picks globally optimal non-overlapping pairs and excludes 3+ connected chains', async () => {
    assert.deepEqual(divisiCnn.solveOptimalNonOverlappingPairs(5, [1.5, 4.0, 1.2, 3.5]), [1, 3]);
    assert.deepEqual(divisiCnn.solveOptimalNonOverlappingPairs(4, [3.0, -Infinity, 3.0]), [0, 2]);

    // Test 3-staff chain exclusion + no-bracket Stage-2 interior confirmation
    const img = makeWhiteImage(900, 720);
    const sp = 12;
    const staves = [
        makeStaffObj(50, 850, 40, 40, sp),
        makeStaffObj(50, 850, 140, 140, sp),
        makeStaffObj(50, 850, 240, 240, sp),
        // Separate 2-staff no-bracket pair (staves 3 and 4) with 3 solid interior bridges
        makeStaffObj(50, 850, 420, 420, sp),
        makeStaffObj(50, 850, 520, 520, sp)
    ];
    staves.forEach(s => draw5Lines(img, 50, 850, s.csl[0], s.csr[0], sp));
    for (const bx of [220, 440, 660]) {
        drawRect(img, bx, 420, bx + 1, 568, 20);
    }

    const chosen = await divisiCnn.selectDivisiPairsCnnAsync(img.gray, img.width, img.height, staves, null, {
        // Pretend edges 0-1 and 1-2 BOTH score high (3-staff chain -> excluded!), edge 2-3 low, edge 3-4 low (no bracket)
        pairPredictFn: async (_arr, count) => Float32Array.from(Array.from({ length: count }, (_, idx) => (idx <= 1 ? 0.98 : 0.05))),
        // Stage-2 interior barline CNN confirms the 3 bridges on (3, 4)
        barlinePredictFn: async (_arr, count) => new Float32Array(count).fill(0.95),
        threshold: 0.50
    });
    assert.equal(chosen.length, 1);
    assert.equal(chosen[0].idx, 3, '3-staff chain (0,1,2) excluded; no-bracket pair (3,4) confirmed via Stage-2 interior bars');
    assert.ok(chosen[0].effP >= 0.70 && chosen[0].effP < 0.85, 'Rescued no-bracket pair stays below 0.85 for Exception Review check');
    assert.ok(Array.isArray(chosen.multiChains) && chosen.multiChains.length === 1, '3-staff chain metadata preserved on multiChains');
    assert.equal(chosen.multiChains[0].start, 0);
    assert.equal(chosen.multiChains[0].end, 2);
    assert.equal(chosen.multiChains[0].staffCount, 3);
    assert.ok(chosen.multiChains[0].minEdgeP >= 0.95);
});

test('2-staff open-end / courtesy time signature boundary trims to printed close barline', () => {
    const img = makeWhiteImage(1000, 320);
    const sp = 14;
    const uSys = makeStaffObj(60, 940, 50, 50, sp);
    const lSys = makeStaffObj(60, 940, 170, 170, sp);
    draw5Lines(img, 60, 940, 50, 50, sp);
    draw5Lines(img, 60, 940, 170, 170, sp);

    // Printed closing barline at x = 885 (leaving open tail 885..940 with courtesy time signature on both staves!)
    drawRect(img, 885, 50, 886, 226, 20);
    // Courtesy time signature digits (stacked upper + lower blocks inside staff, clean outside) at x = 908..922
    drawRect(img, 908, 54, 922, 74, 20);
    drawRect(img, 908, 82, 922, 102, 20);
    drawRect(img, 908, 174, 922, 194, 20);
    drawRect(img, 908, 202, 922, 222, 20);

    const merged = {
        cs: [50, 226], csl: [50, 226], csr: [50, 226],
        xs: { x1: 60, x2: 940 },
        autoDivisi: { width: 1000, staves: [uSys, lSys], cnn: true }
    };
    const trimmed = BarlineDetectV2.findOpenStaffEndBoundary(merged, [60, 450, 885, 940], img.rgba, img.stride, img.width);
    assert.equal(trimmed, 885, '2-staff divisi trims trailing open staff / courtesy time signature to x=885');

    // Now draw a real closing barline at right edge x=940 -> must NOT trim!
    drawRect(img, 940, 50, 941, 226, 20);
    const notTrimmed = BarlineDetectV2.findOpenStaffEndBoundary(merged, [60, 450, 885, 940], img.rgba, img.stride, img.width);
    assert.equal(notTrimmed, null, '2-staff divisi with printed closing barline at x2 must not trim');
});

test('2-staff MMR reads centered IN-BETWEEN numeral (Zone B alone) and boosts dual-zone agreement', async () => {
    global.SynpdfDivisiCnn = divisiCnn;
    const img = makeWhiteImage(1000, 360);
    const sp = 14;
    const uSys = makeStaffObj(50, 950, 70, 70, sp);
    const lSys = makeStaffObj(50, 950, 220, 220, sp); // wide 6.7-sp gap: uBot=126 .. lTop=220!
    draw5Lines(img, 50, 950, 70, 70, sp);
    draw5Lines(img, 50, 950, 220, 220, sp);

    // Measure 1 (x=200..460): ONLY a single shared numeral dead-center in the wide gap (y=160..182, 4.1 sp above lower!)
    drawRect(img, 326, 160, 336, 182, 20);
    // Measure 2 (x=500..760): Numeral above upper (y=36..58) AND matching numeral in gap (y=186..208)
    drawRect(img, 626, 36, 636, 58, 20);
    drawRect(img, 626, 186, 636, 208, 20);

    const pageData = {
        cxs: [{
            cs: [70, 276], csl: [70, 276], csr: [70, 276],
            xs: { x1: 50, x2: 950 },
            autoDivisi: { width: 1000, staves: [uSys, lSys], cnn: true }
        }],
        bxs: [[50, 200, 460, 500, 760, 950]],
        reviewSignals: [null]
    };

    // Mock 2-staff MMR presence CNN firing on measures 1 (idx 1) and 3 (idx 3), and digit reader predicting '8'
    const prob8 = Float32Array.from([0.001, 0.001, 0.001, 0.001, 0.001, 0.001, 0.001, 0.001, 0.96, 0.001, 0.005]);
    await mmrDetect.detectPage({ gray: img.gray, width: img.width, height: img.height }, pageData, 1000, {
        autoApply: true,
        divisiPresencePredictFn: async (crops) => Float32Array.from(crops.map((_, idx) => (idx === 1 || idx === 3 ? 0.98 : 0.01))),
        predictFn: async (blobs) => blobs.map(() => prob8)
    });

    const mmr = pageData.reviewSignals[0]?.mmr || [];
    assert.equal(mmr.length, 2, 'detected both 2-staff MMR measures');
    assert.equal(mmr[0].c, 8, 'centered in-between numeral in wide gap read as 8 (not TACET!)');
    assert.equal(mmr[0].auto, 1);
    assert.equal(mmr[1].c, 8, 'dual-zone matching numeral read as 8');
    assert.ok(mmr[1].p > mmr[0].p, `dual-zone agreement boosts confidence (${mmr[1].p} > ${mmr[0].p})`);
    assert.ok(Array.isArray(pageData.cxs[0].restSplitXs) && pageData.cxs[0].restSplitXs.length === 14, 'auto-applied 7+7 rest splits');

    const cue = makeStaffObj(50,950,5,5,8);
    const extra = makeStaffObj(50,950,310,310,sp);
    for (const staves of [[cue,uSys,lSys],[cue,uSys,lSys,extra,makeStaffObj(50,950,440,440,sp)]]) {
        const group = {xs:{x1:50,x2:950}, cs:[5,staves.at(-1).cs.at(-1)],
            autoDivisi:{width:1000,hasCue:true,staves}};
        const data = {cxs:[group],bxs:[[50,200,460,500,760,950]],reviewSignals:[null]};
        await mmrDetect.detectPage({gray:img.gray,width:img.width,height:img.height},data,1000,{
            divisiPresencePredictFn:async crops=>{
                assert.equal(crops.length,5,'one rest prediction per interval');
                return Float32Array.from(crops.map((_,i)=>i===1 || i===3 ? 0.98 : 0.01));
            },
            predictFn:async blobs=>blobs.map(()=>prob8)
        });
        assert.deepEqual(data.bxs,pageData.bxs,'use the playing pair and apply the shared count once');
    }
});

test('Exception Review includes 2-staff CNN autoDivisi and tags Live Edit hardcases with divisi=1', () => {
    const uSys = makeStaffObj(100, 1900, 240, 240, 16);
    const lSys = makeStaffObj(100, 1900, 360, 360, 16);
    const metrics = [
        2000,
        {
            cxs: [
                { cs: [240, 424], xs: { x1: 100, x2: 1900 }, autoDivisi: { width: 2000, staves: [uSys, lSys], cnn: true, pairProb: 0.99 } },
                // Legacy non-CNN divisi still excluded
                { cs: [520, 704], xs: { x1: 100, x2: 1900 }, autoDivisi: { width: 2000, staves: [uSys, lSys] } }
            ],
            bxs: [
                [100, 600, 1200, 1900],
                [100, 600, 1200, 1900]
            ],
            reviewSignals: [
                { t: 0.50, sp: 16, gap: 0, trim: 0, divisi: 0, divisiCnn: 1, acc: [{ x: 600, s: 0.58 }], rej: [{ x: 900, s: 0.42 }], nms: [] },
                { t: 0.50, sp: 16, gap: 0, trim: 0, divisi: 1, acc: [{ x: 600, s: 0.58 }], rej: [{ x: 900, s: 0.42 }], nms: [] }
            ]
        }
    ];
    const queue = review.buildExceptionQueue(metrics, { preset: 'thorough' });
    assert.ok(queue.length >= 2, '2-staff CNN divisi generates Exception Review items');
    assert.ok(queue.every(item => item.systemIndex === 0), 'legacy non-CNN divisi remains excluded');

    const hc = review.recordHardCaseInMetrics(metrics, 1, 0, 900, 1);
    assert.ok(hc && hc.entry.divisi === 1, 'Live Edit correction on 2-staff CNN divisi records divisi: 1 hardcase');
    assert.equal(review.recordHardCaseInMetrics(metrics, 1, 1, 900, 1), null, 'legacy non-CNN divisi still skipped for hardcases');

    // Borderline pairProb (< 0.85) generates a dedicated divisi_pair_check card
    metrics[1].reviewSignals[0].pairProb = 0.62;
    const queueWithPair = review.buildExceptionQueue(metrics, { preset: 'balanced' });
    assert.ok(queueWithPair.some(it => it.kind === 'divisi_pair_check' && it.systemIndex === 0),
        'Expected divisi_pair_check card for borderline 2-staff divisi');

    // Marking "Not a divisi" splits into 2 single staves, records divisiSingles, and purges polluted barline hardcases
    const splitRes = review.splitWrongDivisiInMetrics(
        metrics, 1, 0,
        [uSys, lSys],
        [[100, 600, 1900], [100, 600, 1900]],
        [{ sp: 16, acc: [], rej: [], nms: [] }, { sp: 16, acc: [], rej: [], nms: [] }]
    );
    assert.ok(splitRes, 'Expected splitWrongDivisiInMetrics result');
    assert.equal(metrics[1].cxs.length, 3, 'Expected 2 split single staves + 1 untouched legacy divisi');
    assert.equal(metrics[1].bxs.length, 3);
    assert.equal(metrics[1].reviewSignals.length, 3);
    assert.equal(metrics[1].divisiSingles.length, 1, 'Expected negative pairing record in divisiSingles');
    assert.equal(metrics[1].reviewHardCases, undefined, 'Expected polluted barline hardcase purged on split');
});

test('below-staff MMR numeral fallback reads counts printed underneath single staves and 2-staff divisi', async () => {
    const gw = 1200, gh = 700, sp = 14;
    const gray = new Uint8Array(gw * gh).fill(255);
    const drawStaff = (topY) => {
        for (let k = 0; k < 5; k++) {
            const y = topY + k * sp;
            for (let x = 100; x <= 900; x++) gray[y * gw + x] = 20;
        }
        for (let x of [100, 500, 900]) {
            for (let y = topY; y <= topY + 4 * sp; y++) gray[y * gw + x] = 10;
        }
        // Thick H-bar in measure 1 (x=100..500)
        for (let y = topY + Math.round(1.6 * sp); y <= topY + Math.round(2.4 * sp); y++) {
            for (let x = 180; x <= 420; x++) gray[y * gw + x] = 10;
        }
    };
    const drawDigitBlob = (cx, topY) => {
        for (let y = topY; y < topY + Math.round(1.8 * sp); y++) {
            for (let x = cx - 8; x <= cx + 8; x++) gray[y * gw + x] = 10;
        }
    };
    // Single staff at y=100..156 with count ONLY below the staff (y=170)
    drawStaff(100);
    drawDigitBlob(300, 100 + 4 * sp + 12);

    const sSys = makeStaffObj(100, 900, 100, 100, sp);
    const pageData = { cxs: [sSys], bxs: [[100, 500, 900]], reviewSignals: [null] };
    await mmrDetect.detectPage(
        { gray, width: gw, height: gh },
        pageData,
        gw,
        {
            autoApply: true,
            presencePredictFn: async (crops) => Float32Array.from(crops.map((_, idx) => (idx === 0 ? 0.98 : 0.01))),
            predictFn: async (blobs) => blobs.map(() => {
                const p = new Float32Array(11); p[8] = 0.99; return p;
            })
        }
    );
    const sig = pageData.reviewSignals[0];
    assert.ok(sig && Array.isArray(sig.mmr) && sig.mmr.length === 1, 'Expected below-staff single-staff MMR detected');
    assert.equal(sig.mmr[0].c, 8, 'Expected below-staff digit count 8');
    assert.ok(sig.mmr[0].p <= 0.92 && sig.mmr[0].p >= 0.85, 'Expected below-staff confidence capped at <=0.92 for quick review');
    assert.equal(sig.mmr[0].auto, 1, 'Expected high-confidence below-staff count auto-applied');
});

test('no-bracket divisi rescue requires solid continuous gap barlines and rejects unconnected aligned staves', async () => {
    const gw = 1200, gh = 600, sp = 14;
    const drawBaseStaves = (gray) => {
        for (const topY of [100, 240]) {
            for (let k = 0; k < 5; k++) {
                const y = topY + k * sp;
                for (let x = 100; x <= 1000; x++) gray[y * gw + x] = 20;
            }
            for (const x of [100, 400, 700, 1000]) {
                for (let y = topY; y <= topY + 4 * sp; y++) gray[y * gw + x] = 10;
            }
        }
    };

    const s1 = makeStaffObj(100, 1000, 100, 100, sp);
    const s2 = makeStaffObj(100, 1000, 240, 240, sp);

    // Case 1: Unconnected single staves with aligned barlines (x=400, 700) + partial gap stems/slurs (x=250, 550 covering ~65% of gap)
    const grayFalse = new Uint8Array(gw * gh).fill(255);
    drawBaseStaves(grayFalse);
    for (const x of [250, 550]) {
        for (let y = 168; y <= 224; y++) {
            grayFalse[y * gw + x] = 15;
            grayFalse[y * gw + x + 1] = 15;
        }
    }
    const falsePairs = await divisiCnn.selectDivisiPairsCnnAsync(
        grayFalse, gw, gh, [s1, s2], null,
        {
            pairPredictFn: async (_arr, n) => new Float32Array(n).fill(0.001),
            barlinePredictFn: async (_arr, n) => new Float32Array(n).fill(0.95)
        }
    );
    assert.equal(falsePairs.length, 0, 'Unconnected staves with random gap ink must NOT be falsely paired');

    // Case 2: Genuine no-bracket divisi where interior barlines x=400, 700 cross the gap solidly
    const grayTrue = new Uint8Array(gw * gh).fill(255);
    drawBaseStaves(grayTrue);
    for (const x of [400, 700]) {
        for (let y = 156; y <= 240; y++) {
            grayTrue[y * gw + x] = 10;
            grayTrue[y * gw + x + 1] = 10;
        }
    }
    const truePairs = await divisiCnn.selectDivisiPairsCnnAsync(
        grayTrue, gw, gh, [s1, s2], null,
        {
            pairPredictFn: async (_arr, n) => new Float32Array(n).fill(0.001),
            barlinePredictFn: async (_arr, n) => new Float32Array(n).fill(0.95)
        }
    );
    assert.equal(truePairs.length, 1, 'Genuine continuous-barline no-bracket divisi should still be rescued');
    assert.ok(truePairs[0].effP < 0.85, 'Rescued no-bracket pair should have effP < 0.85 so Exception Review verifies it');
});

test('proposeDivisiBarlineCandidates scales mergeDist from staff geometry when .spatium is absent (high-res)', () => {
    const sp = 28; // High-res ~4000px scan scale => mergeDist = round(28 * 0.15) = 4
    const img = makeWhiteImage(1200, 620);
    const upperSys = makeStaffObj(80, 1120, 80, 80, sp);
    const lowerSys = makeStaffObj(80, 1120, 320, 320, sp);
    draw5Lines(img, 80, 1120, 80, 80, sp);
    draw5Lines(img, 80, 1120, 320, 320, sp);

    const upper = divisiCnn.staffGeomFromSystem(upperSys);
    const lower = divisiCnn.staffGeomFromSystem(lowerSys);
    // staffGeomFromSystem does not attach .spatium; mergeDist must still derive sp = 28 from ltop/lbot/rtop/rbot
    assert.equal(upper.spatium, undefined);
    assert.equal(lower.spatium, undefined);

    // Draw two close split-barline peaks 4px apart (x=500 and x=504) representing a thick/double stroke at high DPI
    drawRect(img, 500, 80, 500, 432, 10);
    drawRect(img, 504, 80, 504, 432, 10);

    const cands = divisiCnn.proposeDivisiBarlineCandidates(img.gray, img.width, img.height, upper, lower);
    const near500 = cands.filter(x => Math.abs(x - 502) <= 10);
    assert.equal(near500.length, 1, `Expected 4px-apart peaks to merge at sp=28 (mergeDist=4), got ${JSON.stringify(near500)}`);
});
