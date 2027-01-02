const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');

const review = require('../synpdf_182/editmode/exception-review.js');

function loadEditModeFunction(name) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'synpdf_182/editmode/edit-mode-tools.js'), 'utf8');
    const re = new RegExp(`^function\\s+${name}\\s*\\(`, 'm');
    const match = re.exec(src);
    assert.ok(match, `Could not find function ${name}`);
    const end = src.indexOf('\n}', match.index) + 2;
    const code = src.slice(match.index, end);
    const sandbox = {};
    vm.runInNewContext(`${code}; this.fn = ${name};`, sandbox);
    return sandbox.fn;
}

const buildSystemReviewSignals = loadEditModeFunction('buildSystemReviewSignals');

test('buildSystemReviewSignals captures accepted scores, clustered rejects, NMS conflicts, and structural flags', () => {
    const system = {
        cs: [100, 108, 116, 124, 132],
        xs: { x1: 60, x2: 940 }
    };
    const finalBarlines = [60, 260, 520, 760, 940];
    const diagnostics = [
        { x: 60, cnnScore: 0.99 }, // endpoint -> ignored
        { x: 260, cnnScore: 0.996, vetoReason: 'accepted_cnn_only' },
        { x: 520, cnnScore: 0.72, vetoReason: 'accepted_cnn_only' },
        { x: 530, cnnScore: 0.68, vetoReason: 'NMS_suppression' }, // competing near 520 (10px away)
        { x: 760, cnnScore: 0.992, vetoReason: 'accepted_cnn_only' },
        { x: 390, cnnScore: 0.14, vetoReason: 'cnn_low_score' },
        { x: 394, cnnScore: 0.21, vetoReason: 'cnn_low_score' }, // same cluster as 390 -> keep 394
        { x: 640, cnnScore: 0.01, vetoReason: 'cnn_low_score' } // below 0.02 floor -> ignored
    ];
    const sig = buildSystemReviewSignals(system, finalBarlines, diagnostics, {
        threshold: 0.394,
        gapRecovered: true,
        trimmedEnd: true
    });

    const plain = JSON.parse(JSON.stringify(sig));
    assert.equal(plain.t, 0.394);
    assert.equal(plain.sp, 8);
    assert.equal(plain.gap, 1);
    assert.equal(plain.trim, 1);
    assert.deepEqual(plain.acc, [
        { x: 260, s: 0.996 },
        { x: 520, s: 0.72 },
        { x: 760, s: 0.992 }
    ]);
    assert.deepEqual(plain.rej, [{ x: 394, s: 0.21 }]);
    assert.deepEqual(plain.nms, [{ x: 530, s: 0.68, wx: 520, ws: 0.72 }]);
});

test('buildExceptionQueue respects presets, live edits, signed continuations, and sorting', () => {
    const metrics = [
        1000,
        {
            cxs: [
                { cs: [100, 108, 116, 124, 132], xs: { x1: 60, x2: 940 } },
                { cs: [260, 268, 276, 284, 292], xs: { x1: 60, x2: 940 } }
            ],
            bxs: [
                [60, 200, 340, 480, 940], // 480..940 is wide, intentionally NOT flagged as wide_measure
                [-60, 68, 300, 600, 940] // -60..68 is signed continuation -> NOT narrow_measure
            ],
            reviewSignals: [
                {
                    t: 0.394,
                    sp: 8,
                    gap: 0,
                    trim: 0,
                    divisi: 0,
                    acc: [
                        { x: 200, s: 0.999 },
                        { x: 340, s: 0.93 }, // flagged in balanced (<0.98), NOT in tight (<0.90)
                        { x: 480, s: 0.991 } // flagged only in thorough (<0.995)
                    ],
                    rej: [
                        { x: 700, s: 0.11 }, // balanced & thorough, NOT tight (>=0.15)
                        { x: 820, s: 0.04 }  // thorough only
                    ],
                    nms: [
                        { x: 210, s: 0.75, wx: 200, ws: 0.999 }
                    ]
                },
                {
                    t: 0.394,
                    sp: 8,
                    gap: 1,
                    trim: 1,
                    divisi: 0,
                    acc: [],
                    rej: [],
                    nms: []
                }
            ]
        }
    ];

    assert.equal(review.hasReviewSignals(metrics), true);

    const tight = review.buildExceptionQueue(metrics, { preset: 'tight' });
    assert.deepEqual(tight.map(i => i.kind), ['gap_staff', 'trimmed_end']);

    // Default sort groups by type (borderline_reject -> low_accept -> gap_staff -> trimmed_end); nms_conflict is Thorough-only
    const balanced = review.buildExceptionQueue(metrics, { preset: 'balanced' });
    assert.deepEqual(balanced.map(i => i.kind), [
        'borderline_reject',
        'low_accept',
        'gap_staff',
        'trimmed_end'
    ]);

    // Explicit page order preserves chronological x order
    const byPage = review.buildExceptionQueue(metrics, { preset: 'balanced', sort: 'page' });
    assert.deepEqual(byPage.map(i => i.kind), [
        'low_accept',
        'borderline_reject',
        'gap_staff',
        'trimmed_end'
    ]);

    const thorough = review.buildExceptionQueue(metrics, { preset: 'thorough' });
    assert.equal(thorough.filter(i => i.kind === 'low_accept').length, 2);
    assert.equal(thorough.filter(i => i.kind === 'borderline_reject').length, 2);
    assert.equal(thorough.filter(i => i.kind === 'nms_conflict').length, 1);

    // Risk sorting puts highest risk first
    const byRisk = review.buildExceptionQueue(metrics, { preset: 'balanced', sort: 'risk' });
    for (let i = 1; i < byRisk.length; i++) {
        assert.ok(byRisk[i - 1].risk >= byRisk[i].risk);
    }

    // Adding barline at 700 removes borderline_reject automatically
    const added = review.addBarlineToMetrics(metrics, 1, 0, 700);
    assert.ok(added);
    const afterAdd = review.buildExceptionQueue(metrics, { preset: 'balanced' });
    assert.equal(afterAdd.some(i => i.kind === 'borderline_reject' && Math.round(i.x) === 700), false);

    // Removing barline at 340 removes low_accept automatically; endpoints cannot be removed
    assert.equal(review.removeBarlineFromMetrics(metrics, 1, 0, 60), null);
    assert.equal(review.removeBarlineFromMetrics(metrics, 1, 0, 940), null);
    const removed = review.removeBarlineFromMetrics(metrics, 1, 0, 340);
    assert.ok(removed);
    const afterRemove = review.buildExceptionQueue(metrics, { preset: 'balanced' });
    assert.equal(afterRemove.some(i => i.kind === 'low_accept' && Math.round(i.x) === 340), false);

    // Swapping NMS winner 200 -> 210 updates bxs and clears conflict
    const swapped = review.swapBarlineInMetrics(metrics, 1, 0, 200, 210);
    assert.ok(swapped);
    assert.ok(metrics[1].bxs[0].includes(210));
    assert.equal(metrics[1].bxs[0].includes(200), false);
});

test('schaalMetriek scales reviewSignals coordinates when width changes', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'synpdf_182/editmode/synpdf-edit-mode.js'), 'utf8');
    const start = src.indexOf('function schaalMetriek$$module$synpdf()');
    assert.ok(start >= 0);
    const end = src.indexOf('\n}', start) + 2;
    const fnCode = src.slice(start, end);

    const sandbox = {
        opt$$module$synpdf: { pagewd: 1000 },
        deMetriek$$module$synpdf: [
            2000,
            {
                cxs: [{ cs: [200, 216], xs: { x1: 120, x2: 1880 } }],
                bxs: [[120, 600, 1880]],
                reviewSignals: [{
                    t: 0.394,
                    sp: 16,
                    gap: 0,
                    trim: 0,
                    divisi: 0,
                    acc: [{ x: 600, s: 0.7 }],
                    rej: [{ x: 1000, s: 0.15 }],
                    nms: [{ x: 620, s: 0.65, wx: 600, ws: 0.7 }]
                }]
            }
        ]
    };
    vm.runInNewContext(`${fnCode}; schaalMetriek$$module$synpdf();`, sandbox);
    const sig = sandbox.deMetriek$$module$synpdf[1].reviewSignals[0];
    assert.equal(sig.sp, 8);
    assert.equal(sig.acc[0].x, 300);
    assert.equal(sig.acc[0].s, 0.7);
    assert.equal(sig.rej[0].x, 500);
    assert.equal(sig.nms[0].x, 310);
    assert.equal(sig.nms[0].wx, 300);
});

test('processMetricData strips reviewSignals on publish while scaling geometry', () => {
    const php = fs.readFileSync(path.join(__dirname, '..', 'phpfiles/metric-arr-functions.php'), 'utf8');
    const conversion = php.slice(php.indexOf('function processMetricData('));
    const input = [
        2000,
        {
            cxs: [{ cs: [200, 264], xs: { x1: 120, x2: 1880 } }],
            bxs: [[120, 600, 1880]],
            reviewSignals: [{ t: 0.394, sp: 16, acc: [{ x: 600, s: 0.7 }], rej: [], nms: [] }]
        }
    ];
    const output = JSON.parse(execFileSync('php', ['-r', conversion + '\necho processMetricData(stream_get_contents(STDIN));'], {
        input: JSON.stringify(input),
        encoding: 'utf8'
    }));
    assert.equal(output[0], 1000);
    assert.equal('reviewSignals' in output[1], false);
    assert.deepEqual(output[1].bxs[0], [60, 300, 940]);
});

test('roundValuesInArray preserves fractional CNN probabilities inside reviewSignals', () => {
    const roundValuesInArray = loadEditModeFunction('roundValuesInArray');
    const data = [
        2000,
        {
            cxs: [{ cs: [100.4, 132.6], xs: { x1: 60.2, x2: 940.8 } }],
            bxs: [[60.2, 300.7, 940.8]],
            reviewSignals: [{
                t: 0.394,
                sp: 8.25,
                acc: [{ x: 300.7, s: 0.9123 }],
                rej: [{ x: 610.4, s: 0.1456 }],
                nms: []
            }]
        }
    ];
    roundValuesInArray(data);
    assert.deepEqual(data[1].bxs[0], [60, 301, 941]);
    assert.equal(data[1].reviewSignals[0].t, 0.394);
    assert.equal(data[1].reviewSignals[0].acc[0].s, 0.9123);
    assert.equal(data[1].reviewSignals[0].rej[0].s, 0.1456);
});

test('recordHardCaseInMetrics normalizes sloped staff coords, dedupes, excludes divisi/endpoints, and supports undo', () => {
    const metrics = [
        2000,
        {
            cxs: [
                {
                    cs: [200, 264],
                    csl: [200, 216, 232, 248, 264],
                    csr: [240, 256, 272, 288, 304], // slopes down by 40px from x1=120 to x2=1880
                    xs: { x1: 120, x2: 1880 }
                },
                {
                    cs: [400, 464],
                    xs: { x1: 120, x2: 1880 },
                    autoDivisi: { width: 2000, staves: [] }
                }
            ],
            bxs: [
                [120, 1000, 1880],
                [120, 1000, 1880]
            ]
        }
    ];

    // Midpoint x=1000 has fraction = 0.5 -> sloped lines [220..284] -> center y = 252 -> at 1000w: x=500, y=126
    const first = review.recordHardCaseInMetrics(metrics, 1, 0, 1000, 1);
    assert.ok(first);
    assert.deepEqual(first.entry, { page: 1, x: 500, y: 126, label: 1 });
    assert.equal(metrics[1].reviewHardCases.length, 1);

    // Updating the same location replaces the entry instead of duplicating
    const updated = review.recordHardCaseInMetrics(metrics, 1, 0, 1001, 0);
    assert.ok(updated);
    assert.equal(metrics[1].reviewHardCases.length, 1);
    assert.equal(metrics[1].reviewHardCases[0].label, 0);

    // Endpoints and autoDivisi staves are excluded
    assert.equal(review.recordHardCaseInMetrics(metrics, 1, 0, 120, 1), null);
    assert.equal(review.recordHardCaseInMetrics(metrics, 1, 0, 1880, 1), null);
    assert.equal(review.recordHardCaseInMetrics(metrics, 1, 1, 1000, 1), null);

    // Closeness kinds are excluded from hard-case logging
    assert.equal(review.CLOSENESS_KINDS.has('nms_conflict'), true);
    assert.equal(review.CLOSENESS_KINDS.has('narrow_measure'), true);
    assert.equal(review.CLOSENESS_KINDS.has('low_accept'), false);
    assert.equal(review.CLOSENESS_KINDS.has('borderline_reject'), false);

    // Undo restores prior list cleanly
    review.restoreHardCasesInMetrics(metrics, first.beforeHardCases);
    assert.equal('reviewHardCases' in metrics[1], false);
});

test('processMetricData strips raw reviewHardCases while keeping stamped cnnCorrections unscaled', () => {
    const php = fs.readFileSync(path.join(__dirname, '..', 'phpfiles/metric-arr-functions.php'), 'utf8');
    const conversion = php.slice(php.indexOf('function processMetricData('));
    const input = [
        2000,
        {
            cxs: [{ cs: [200, 264], xs: { x1: 120, x2: 1880 } }],
            bxs: [[120, 600, 1880]],
            reviewHardCases: [{ page: 1, x: 300.5, y: 116.2, label: 1 }],
            cnnCorrections: {
                pdfSha256: 'a'.repeat(64),
                events: [{ page: 1, x: 300.5, y: 116.2, label: 1 }]
            }
        }
    ];
    const output = JSON.parse(execFileSync('php', ['-r', conversion + '\necho processMetricData(stream_get_contents(STDIN));'], {
        input: JSON.stringify(input),
        encoding: 'utf8'
    }));
    assert.equal('reviewHardCases' in output[1], false);
    assert.deepEqual(output[1].cnnCorrections.events, [{ page: 1, x: 300.5, y: 116.2, label: 1 }]);
});

test('mwPdfQueueSanitizeHardCases filters invalid entries and deduplicates valid events', () => {
    const php = fs.readFileSync(path.join(__dirname, '..', 'phpfiles/part_pdf_queue.php'), 'utf8');
    const start = php.indexOf('function mwPdfQueueSanitizeHardCases(');
    const end = php.indexOf('\nfunction mwPdfQueuePublish(', start);
    assert.ok(start > 0 && end > start);
    const fnCode = php.slice(start, end);
    const raw = [
        { page: 1, x: 300.14, y: 116.26, label: 1 },
        { page: 1, x: 300.12, y: 116.29, label: 0 }, // rounds to same 300.1:116.3 -> replaces
        { page: 0, x: 100, y: 100, label: 1 },       // invalid page
        { page: 3, x: 100, y: 100, label: 1 },       // page > 2
        { page: 2, x: 1005, y: 100, label: 1 },      // x > 1000
        { page: 2, x: 250, y: 80, label: 2 },        // invalid label
        { page: 2, x: 450.5, y: 92.0, label: 1 }
    ];
    const output = JSON.parse(execFileSync('php', ['-r', fnCode + '\necho json_encode(mwPdfQueueSanitizeHardCases(json_decode(stream_get_contents(STDIN), true), 2));'], {
        input: JSON.stringify(raw),
        encoding: 'utf8'
    }));
    assert.deepEqual(output, [
        { page: 1, x: 300.1, y: 116.3, label: 0 },
        { page: 2, x: 450.5, y: 92, label: 1 }
    ]);
});

test('end-of-line and start-of-line double barlines within 3*spatium of endpoints are never flagged as missed barlines', () => {
    const system = {
        cs: [200, 216, 232, 248, 264], // spatium = 16 -> minGap = 48
        xs: { x1: 120, x2: 1880 }
    };
    const finalBarlines = [120, 600, 1200, 1880];
    const diagnostics = [
        { x: 160, cnnScore: 0.28, vetoReason: 'cnn_low_score' },  // 40px from left endpoint (<48) -> ignore
        { x: 1840, cnnScore: 0.278, vetoReason: 'cnn_low_score' }, // inner stroke of final double bar (40px < 48 from 1880) -> ignore
        { x: 640, cnnScore: 0.278, vetoReason: 'cnn_low_score' },  // 40px from interior bar 600 (<48) -> ignore
        { x: 900, cnnScore: 0.278, vetoReason: 'cnn_low_score' }   // genuine interior candidate -> keep
    ];
    const sig = buildSystemReviewSignals(system, finalBarlines, diagnostics, { threshold: 0.394 });
    assert.deepEqual(JSON.parse(JSON.stringify(sig.rej)), [{ x: 900, s: 0.278 }]);

    // Even on an older draft that already stored x=1840/640 in sig.rej, buildExceptionQueue filters them out
    const olderMetrics = [
        2000,
        {
            cxs: [system],
            bxs: [finalBarlines],
            reviewSignals: [{
                t: 0.394,
                sp: 16,
                gap: 0,
                trim: 0,
                divisi: 0,
                acc: [],
                rej: [
                    { x: 160, s: 0.28 },
                    { x: 640, s: 0.278 },
                    { x: 1840, s: 0.278 },
                    { x: 900, s: 0.278 }
                ],
                nms: []
            }]
        }
    ];
    const queue = review.buildExceptionQueue(olderMetrics, { preset: 'balanced' });
    assert.deepEqual(queue.map(i => i.x), [900]);
});

test('multimeasure rest signals: auto-split suppression of narrow_measure, TACET, ref-delta matching, and setRestSplitCountInMetrics', () => {
    const metrics = [
        2000,
        {
            cxs: [{ cs: [200, 216, 232, 248, 264], xs: { x1: 120, x2: 1880 }, restSplitXs: [220, 240, 260, 280, 300, 320, 340, 360, 380, 400] }],
            bxs: [[120, 200, 220, 240, 260, 280, 300, 320, 340, 360, 380, 400, 420, 900, 1400, 1880]],
            reviewSignals: [{
                t: 0.394,
                sp: 16,
                gap: 0,
                trim: 0,
                divisi: 0,
                acc: [],
                rej: [],
                nms: [],
                mmr: [
                    // 11-bar auto-filled rest (200..420, step=20px < 1.8*16=28.8px -> MUST NOT trigger narrow_measure!)
                    { x0: 200, x1: 420, c: 11, p: 0.99, k: 'hbar', auto: 1, alt: [14, 0.20] },
                    // Unapplied borderline suggestion (420..900)
                    { x0: 420, x1: 900, c: 6, p: 0.72, k: 'block', auto: 0 },
                    // Strong H-bar with TACET / no numeral (900..1400)
                    { x0: 900, x1: 1400, c: 0, p: 0, k: 'tacet', auto: 0 }
                ]
            }]
        }
    ];

    // Balanced (no ref mismatch): 11-bar auto-fill (p=0.99) is silent; no phantom narrow_measure on its 20px splits!
    // Default type grouping orders mmr_tacet before mmr_suggest
    const balanced = review.buildExceptionQueue(metrics, { preset: 'balanced' });
    assert.deepEqual(balanced.map(i => i.kind), ['mmr_tacet', 'mmr_suggest']);

    // If reference count says 3 fewer (delta = -3), the 11-bar rest's alt=14 (+3) surfaces at highest risk!
    const withRef = review.buildExceptionQueue(metrics, { preset: 'balanced', referenceDelta: -3, sort: 'risk' });
    assert.equal(withRef[0].kind, 'mmr_verify');
    assert.equal(withRef[0].mmrAltMatchesRef, true);
    assert.equal(withRef[0].mmrAltCount, 14);

    // Thorough shows all auto-filled rests even without ref mismatch
    const thorough = review.buildExceptionQueue(metrics, { preset: 'thorough' });
    assert.equal(thorough.some(i => i.kind === 'mmr_verify'), true);

    // Applying count=4 on 420..900 inserts 3 evenly spaced virtual splits into bxs and restSplitXs
    const applied = review.setRestSplitCountInMetrics(metrics, 1, 0, 420, 900, 4);
    assert.ok(applied);
    assert.deepEqual(metrics[1].cxs[0].restSplitXs.filter(x => x > 420 && x < 900), [540, 660, 780]);
    assert.ok(metrics[1].bxs[0].includes(540) && metrics[1].bxs[0].includes(660) && metrics[1].bxs[0].includes(780));

    // Reverting 200..420 back to 1 bar removes all 10 virtual splits cleanly while leaving 420..900 intact
    const reverted = review.setRestSplitCountInMetrics(metrics, 1, 0, 200, 420, 1);
    assert.ok(reverted);
    assert.deepEqual(metrics[1].cxs[0].restSplitXs.filter(x => x > 200 && x < 420), []);
    assert.deepEqual(metrics[1].cxs[0].restSplitXs.filter(x => x > 420 && x < 900), [540, 660, 780]);
});

test('rest review fits the entire padded strip for two or more staves', () => {
    const layout = review.computeStripDisplayLayout;
    const pair = { cs: [200, 216, 232, 248, 264, 530, 546, 562, 578, 594] };
    const fullScore = { autoFullScore: { cnn: true } };
    for (const kind of ['mmr_verify', 'mmr_suggest', 'mmr_tacet']) {
        const item = { kind, spatium: 16 };
        for (const [width, height, system] of [[656, 543, pair], [740, 833, fullScore], [2150, 450, fullScore]]) {
            const result = layout(width, height, item, system, null);
            assert.equal(result.scrollable, false);
            assert.equal(result.destScale, Math.min(980 / width, 340 / height));
            assert.ok(result.dw <= 980 && result.dh <= 340);
        }
    }
    const bar = { kind: 'low_accept', spatium: 16 };
    assert.equal(layout(656, 543, bar, pair, null).scrollable, true);
    assert.equal(layout(656, 543, bar, pair, null, true).dh, 340, 'manual Set rest also fits');
});

test('focused rest count accepts X or a single bar without saving a false detection', () => {
    const src = fs.readFileSync(path.join(__dirname, '../synpdf_182/editmode/exception-review.js'), 'utf8');
    const metrics = [1000, {
        cxs: [{ cs: [10, 20, 30, 40, 50], xs: { x1: 10, x2: 810 }, restSplitXs: [510] }],
        bxs: [[10, 210, 410, 510, 610, 810]],
        reviewSignals: [{ mmr: [
            { x0: 10, x1: 210, k: 'tacet' },
            { x0: 210, x1: 410, k: 'tacet' },
            { x0: 410, x1: 610, c: 2, auto: 1, p: 0.6 }
        ] }]
    }];
    let saves = 0;
    const ctx = {
        window: { deMetriek$$module$synpdf: metrics },
        document: { addEventListener() {}, getElementById() {}, dispatchEvent() {} },
        CustomEvent: function () {},
        MetricStore: { setMetricData() { saves++; } },
        isEditorKeyboardInput: () => true
    };
    vm.runInNewContext(src.replace('window.SynpdfExceptionReview = {',
        'window.SynpdfExceptionReview = { state, handleKeydown, actSetRestCount, recomputeQueue, getActiveItem,'), ctx);
    const api = ctx.window.SynpdfExceptionReview;
    api.state.open = true;
    api.recomputeQueue();
    function press(key, options = {}) {
        let consumed = false;
        api.handleKeydown({
            key, target: { classList: { contains: name => name === 'er-mmr-input' } },
            preventDefault() { consumed = true; }, stopImmediatePropagation() {}, ...options
        });
        return consumed;
    }

    assert.equal(api.getActiveItem().kind, 'mmr_tacet');
    for (const key of ['1', 'Backspace', 'Enter']) assert.equal(press(key), false);
    for (const mod of ['ctrlKey', 'metaKey', 'altKey', 'isComposing']) assert.equal(press('x', { [mod]: true }), false);
    assert.equal(press('x', { target: {} }), false);
    assert.equal(press('x'), true);
    assert.equal(press('x', { repeat: true }), true);
    assert.equal(api.getActiveItem().x0, 210);
    api.actSetRestCount('1');
    assert.equal(api.state.dismissed.size, 2);
    assert.equal(saves, 0);

    // On an already split rest, X must still undo the automatic splits.
    assert.equal(api.getActiveItem().kind, 'mmr_verify');
    assert.equal(press('X'), true);
    assert.equal(saves, 1);
    assert.deepEqual(Array.from(metrics[1].bxs[0]), [10, 210, 410, 610, 810]);
    assert.equal(metrics[1].cxs[0].restSplitXs, undefined);
});

test('schaalMetriek scales reviewSignals.mmr x0/x1 coordinates when width changes', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'synpdf_182/editmode/synpdf-edit-mode.js'), 'utf8');
    const start = src.indexOf('function schaalMetriek$$module$synpdf()');
    const end = src.indexOf('\n}', start) + 2;
    const fnCode = src.slice(start, end);
    const sandbox = {
        opt$$module$synpdf: { pagewd: 1000 },
        deMetriek$$module$synpdf: [
            2000,
            {
                cxs: [{ cs: [200, 216], xs: { x1: 120, x2: 1880 }, restSplitXs: [400, 600] }],
                bxs: [[120, 200, 400, 600, 800, 1880]],
                reviewSignals: [{
                    t: 0.394, sp: 16, gap: 0, trim: 0, divisi: 0, acc: [], rej: [], nms: [],
                    mmr: [{ x0: 200, x1: 800, c: 3, p: 0.99, k: 'block', auto: 1 }]
                }]
            }
        ]
    };
    vm.runInNewContext(`${fnCode}; schaalMetriek$$module$synpdf();`, sandbox);
    assert.deepEqual(sandbox.deMetriek$$module$synpdf[1].cxs[0].restSplitXs, [200, 300]);
    assert.equal(sandbox.deMetriek$$module$synpdf[1].reviewSignals[0].mmr[0].x0, 100);
    assert.equal(sandbox.deMetriek$$module$synpdf[1].reviewSignals[0].mmr[0].x1, 400);
});

test('browser multimeasure-rest-detect finds H-bar rests, auto-applies splits, and flags TACET H-bars', async () => {
    const mmrDetect = require(path.join(__dirname, '..', 'synpdf_182/editmode/multimeasure-rest-detect.js'));
    const width = 1000;
    const height = 260;
    const gray = new Uint8Array(width * height).fill(255);
    const fillRect = (x0, y0, x1, y1, val = 0) => {
        for (let y = Math.max(0, y0); y < Math.min(height, y1); y++) {
            for (let x = Math.max(0, x0); x < Math.min(width, x1); x++) {
                gray[y * width + x] = val;
            }
        }
    };
    // 5 staff lines: top=100, sp=16 -> 100, 116, 132, 148, 164
    const sp = 16;
    for (let k = 0; k < 5; k++) fillRect(60, 100 + k * sp, 940, 100 + k * sp + 2, 20);
    // Measure 1 (x=100..400): strong H-bar on line 2 (y=126..139) + numeral glyph above staff (y=68..90)
    fillRect(180, 126, 320, 139, 0);
    fillRect(242, 68, 258, 90, 0); // single digit blob above staff
    // Measure 2 (x=400..700): strong H-bar on line 2 with NO numeral above -> TACET
    fillRect(480, 126, 620, 139, 0);

    const pageData = {
        cxs: [{ cs: [100, 116, 132, 148, 164], xs: { x1: 60, x2: 940 } }],
        bxs: [[60, 100, 400, 700, 940]],
        reviewSignals: [null]
    };

    const predictFn = async (blobs) => blobs.map(() => {
        const p = new Float32Array(11);
        p[8] = 0.97; // class "8"
        p[3] = 0.02;
        return p;
    });

    await mmrDetect.detectPage({ gray, width, height }, pageData, width, { autoApply: true, predictFn });
    const mmr = pageData.reviewSignals[0].mmr;
    assert.equal(mmr.length, 2);
    assert.equal(mmr[0].c, 8);
    assert.equal(mmr[0].auto, 1);
    assert.equal(mmr[0].k, 'hbar');
    assert.equal(pageData.cxs[0].restSplitXs.length, 7);
    assert.equal(mmr[1].c, 0);
    assert.equal(mmr[1].k, 'tacet');
    assert.equal(mmr[1].auto, 0);
});

test('browser two-stage presence CNN path splits touching 2-digit numerals and surfaces TACET', async () => {
    const mmrDetect = require(path.join(__dirname, '..', 'synpdf_182/editmode/multimeasure-rest-detect.js'));
    const width = 1000;
    const height = 260;
    const gray = new Uint8Array(width * height).fill(255);
    const fillRect = (x0, y0, x1, y1, val = 0) => {
        for (let y = Math.max(0, y0); y < Math.min(height, y1); y++) {
            for (let x = Math.max(0, x0); x < Math.min(width, x1); x++) {
                gray[y * width + x] = val;
            }
        }
    };
    const sp = 16;
    for (let k = 0; k < 5; k++) fillRect(60, 100 + k * sp, 940, 100 + k * sp + 2, 20);
    // Measure 1 (100..400): touching 2-digit numeral blob above staff (w=34, h=22 with a 1-px bridge in middle)
    fillRect(230, 68, 245, 90, 0);
    fillRect(245, 78, 248, 80, 0); // 1-px bridge joining digits
    fillRect(248, 68, 264, 90, 0);
    // Measure 2 (400..700): no numeral above staff (TACET)

    const pageData = {
        cxs: [{ cs: [100, 116, 132, 148, 164], xs: { x1: 60, x2: 940 } }],
        bxs: [[60, 100, 400, 700, 940]],
        reviewSignals: [null]
    };

    // 4 measures on staff: [60..100], [100..400], [400..700], [700..940]
    const presencePredictFn = async (crops) => {
        assert.equal(crops.length, 4);
        assert.equal(crops[0].length, 64 * 96);
        return new Float32Array([0.01, 0.99, 0.98, 0.02]);
    };
    // Blob 0 = unsplit touching blob -> non_digit; blobs 1 & 2 = split halves -> '1' and '2' => 12 bars!
    const predictFn = async (blobs) => blobs.map((_b, idx) => {
        const p = new Float32Array(11);
        if (idx === 0) p[10] = 0.85;
        else if (idx === 1) p[1] = 0.96;
        else if (idx === 2) p[2] = 0.95;
        else p[10] = 0.95;
        return p;
    });

    await mmrDetect.detectPage({ gray, width, height }, pageData, width, {
        autoApply: true,
        presencePredictFn,
        predictFn
    });
    const mmr = pageData.reviewSignals[0].mmr;
    assert.equal(mmr.length, 2);
    assert.equal(mmr[0].c, 12);
    assert.equal(mmr[0].k, 'cnn');
    assert.equal(mmr[0].auto, 1);
    assert.equal(pageData.cxs[0].restSplitXs.length, 11);
    assert.equal(mmr[1].c, 0);
    assert.equal(mmr[1].k, 'tacet');
    assert.equal(mmr[1].auto, 0);
});

test('combined divisi staves (autoDivisi, trainingDivisi, sig.divisi, tall 2-line envelopes) are excluded from Exception Review', () => {
    const metrics = [
        2000,
        {
            cxs: [
                // Normal single staff (height = 64)
                { cs: [100, 116, 132, 148, 164], xs: { x1: 100, x2: 1900 } },
                // Auto-combined divisi
                { cs: [240, 420], xs: { x1: 100, x2: 1900 }, autoDivisi: { width: 2000, staves: [] } },
                // Manually merged divisi (trainingDivisi)
                { cs: [500, 680], xs: { x1: 100, x2: 1900 }, trainingDivisi: true },
                // Older tall 2-line combined envelope (height = 180 > 1.65 * 64) without explicit flag
                { cs: [760, 940], xs: { x1: 100, x2: 1900 } }
            ],
            bxs: [
                [100, 500, 1000, 1900],
                [100, 500, 1000, 1900],
                [100, 500, 1000, 1900],
                [100, 500, 1000, 1900]
            ],
            reviewSignals: [
                { t: 0.394, sp: 16, gap: 0, trim: 0, divisi: 0, acc: [{ x: 500, s: 0.55 }], rej: [], nms: [] },
                { t: 0.394, sp: 16, gap: 0, trim: 0, divisi: 1, acc: [{ x: 500, s: 0.55 }], rej: [{ x: 750, s: 0.25 }], nms: [] },
                { t: 0.394, sp: 16, gap: 0, trim: 0, divisi: 1, acc: [{ x: 500, s: 0.55 }], rej: [{ x: 750, s: 0.25 }], nms: [] },
                { t: 0.394, sp: 16, gap: 0, trim: 0, divisi: 0, acc: [{ x: 500, s: 0.55 }], rej: [{ x: 750, s: 0.25 }], nms: [] }
            ]
        }
    ];

    const queue = review.buildExceptionQueue(metrics, { preset: 'thorough' });
    assert.ok(queue.length > 0);
    assert.equal(queue.every(i => i.systemIndex === 0), true);
    assert.equal(review.recordHardCaseInMetrics(metrics, 1, 3, 500, 1), null);
});

test('Exception Review bounds high-res pageCache to 2 pages and zeroes disposed canvases', () => {
    assert.equal(review.getMaxPageCacheEntries(2000), 4);
    assert.equal(review.getMaxPageCacheEntries(2999), 4);
    assert.equal(review.getMaxPageCacheEntries(3000), 2);
    assert.equal(review.getMaxPageCacheEntries(4000), 2);

    const fakeCanvas = { width: 4000, height: 5200 };
    review.disposeCanvas(fakeCanvas);
    assert.equal(fakeCanvas.width, 0);
    assert.equal(fakeCanvas.height, 0);
    assert.doesNotThrow(() => review.disposeCanvas(null));

    const src = fs.readFileSync(path.join(__dirname, '..', 'synpdf_182/editmode/exception-review.js'), 'utf8');
    assert.match(src, /function closeDialog\(\)[\s\S]*?clearPageCache\(\);[\s\S]*?disposeCanvas\(stripCanvas\);/);
    assert.match(src, /dialog\.addEventListener\('close'[\s\S]*?clearPageCache\(\);[\s\S]*?disposeCanvas\(stripCanvas\);/);
    assert.match(src, /while \(state\.pageCache\.size > maxEntries\)[\s\S]*?disposeCanvas\(oldestCanvas\);/);
    assert.match(src, /page\.cleanup\?\.\(\)/);
});

test('Edit Mode releases parallel page worker pool after batch detection and caps 4K lookahead buffer', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'synpdf_182/editmode/edit-mode-tools.js'), 'utf8');
    assert.match(src, /var maxBuffered = targetWidth >= 3000 \? 2 : \(usePagePool \? 6 : 3\);/);
    assert.match(src, /function releaseBarlinePageWorkerPool\(\)[\s\S]*?barlinePageWorkerPoolState\.generation\+\+;[\s\S]*?barlinePageWorkerPoolState\.pool = null;[\s\S]*?barlinePageWorkerPoolState\.promise = null;[\s\S]*?pool\.destroy\(\)/);
    assert.match(src, /if \(initGen !== barlinePageWorkerPoolState\.generation\) \{\s*destroyAll\(\);\s*return null;\s*\}/);
    assert.match(src, /finally \{[\s\S]*?if \(readyByPage\) readyByPage\.clear\(\);[\s\S]*?releaseBarlinePageWorkerPool\(\);/);
    assert.match(src, /releasePageWorkerPool: releaseBarlinePageWorkerPool/);
});

test('review keeps the changing part count out of the dialog header', () => {
    const folder = path.join(__dirname, '..', 'synpdf_182/editmode');
    const source = fs.readFileSync(path.join(folder, 'exception-review.js'), 'utf8');
    assert.match(source, /titleGroup\.append\(title, progressPill\)/);
    assert.doesNotMatch(source, /er-count-banner|syncCountBanner/);
    assert.doesNotMatch(fs.readFileSync(path.join(folder, 'exception-review.css'), 'utf8'), /er-count-banner/);
});

test('Rescued barlines surface in Balanced while low-confidence rests stay in Find missed measures', () => {
    const sys = {cs: [10, 20, 30, 40, 50], xs: {x1: 10, x2: 810}};
    const bars = [10, 210, 410, 610, 810];
    const sig = buildSystemReviewSignals(sys, bars, [], {
        reviewCandidates: [{x: 211, s: 1}, {x: 300, s: .82}, {x: 302, s: .88}]
    });
    sig.possibleRests = [{x0: 410, x1: 610, p: .35}];
    const metrics = [1000, {cxs: [sys], bxs: [bars], reviewSignals: [sig]}];
    const find = (dismissed) => review.buildExceptionQueue(metrics, {missedOnly: true, dismissed});
    const before = JSON.stringify(metrics);
    // Tight omits rescued barlines; Balanced and Thorough surface them directly (and keep weak rests out).
    assert.equal(review.buildExceptionQueue(metrics, {preset: 'tight'}).length, 0);
    for (const preset of ['balanced', 'thorough']) {
        const pq = review.buildExceptionQueue(metrics, {preset});
        assert.equal(pq.length, 1);
        assert.equal(pq[0].kind, 'borderline_reject');
        assert.equal(pq[0].x, 302);
    }
    const q = find();
    assert.equal(q.length, 2);
    assert.equal(q[0].x, 302);
    assert.equal(q[1].kind, 'mmr_tacet');
    assert.equal(q[1].mmrCount, 0);
    assert.equal(JSON.stringify(metrics), before);
    assert.equal(find(new Set(q.map(item => item.id))).length, 0);
    review.addBarlineToMetrics(metrics, 1, 0, 302);
    assert.equal(find().length, 1);
    assert.equal(review.buildExceptionQueue(metrics, {preset: 'balanced'}).length, 0);
    review.setRestSplitCountInMetrics(metrics, 1, 0, 410, 610, 3);
    assert.equal(find().length, 0);
});

test('Second look and Balanced both check 3+ staff divisi bridges and short ends without offering to delete the closing barline', () => {
    const staff = {cs: [10, 20, 30, 40, 50]};
    const sys = {cs: [10, 240], autoDivisi: {width: 2000, staves: [staff,staff,staff], bridgeXs: [302, 480, 303]}};
    const page = {cxs: [sys], bxs: [[10, 310, 610, 900, 930]], reviewSignals: [{sp: 10,divisi: 1}]};
    const find = () => review.buildExceptionQueue([1000, page], {missedOnly: true});
    const bal = () => review.buildExceptionQueue([1000, page], {preset: 'balanced'});
    const q = find();
    assert.deepEqual(q.map(i => i.kind), ['borderline_reject', 'trimmed_end']);
    assert.deepEqual(bal().map(i => i.kind), ['borderline_reject', 'trimmed_end']);
    assert.equal(q[0].x, 151.25);
    page.bxs[0][1] = -310;
    sys.restSplitXs = [900];
    assert.equal(find().length, 0);
    assert.equal(bal().length, 0);
});

test('Multimeasure rest decoder rejects vertical letters embedded in words and falls back to below-staff numeral', async () => {
    const detector = require('../synpdf_182/editmode/multimeasure-rest-detect.js');
    const width = 600, height = 260;
    const gray = new Uint8Array(width * height).fill(255);
    // Draw 5 staff lines at y = 100, 112, 124, 136, 148 (sp = 12)
    for (let k = 0; k < 5; k++) {
        const y = 100 + k * 12;
        for (let x = 50; x < 550; x++) gray[y * width + x] = 20;
    }
    // Draw a 5-letter word above the staff (x=180..255, y=74..90): 3 non-digits + 2 thin vertical strokes
    const wordBoxes = [
        [180, 74, 10, 16], [194, 74, 10, 16], [208, 74, 4, 16], [216, 74, 4, 16], [224, 74, 10, 16]
    ];
    for (const [bx, by, bw, bh] of wordBoxes) {
        for (let y = by; y < by + bh; y++) {
            for (let x = bx; x < bx + bw; x++) gray[y * width + x] = 0;
        }
    }
    // Draw a single clean numeral blob below the staff (x=210..222, y=156..174)
    for (let y = 156; y < 174; y++) {
        for (let x = 210; x < 222; x++) gray[y * width + x] = 0;
    }
    const page = {
        cxs: [{ cs: [100, 112, 124, 136, 148], xs: { x1: 50, x2: 550 } }],
        bxs: [[50, 550]],
        reviewSignals: [{}]
    };
    let call = 0;
    await detector.detectPage({ gray, width, height }, page, width, {
        autoApply: true,
        presencePredictFn: async () => [0.99],
        predictFn: async (blobs) => {
            call++;
            if (call === 1) {
                // Above-staff pass: 5 blobs in the word; blobs 2 & 3 look like '1', others are non-digits (class 10)
                return blobs.map((_, idx) => {
                    const p = new Float32Array(11);
                    if (idx === 2 || idx === 3) p[1] = 0.96;
                    else p[10] = 0.95;
                    return p;
                });
            }
            // Retry pass: morph-close above (5 blobs) + below-staff (1 blob -> digit 9!)
            return blobs.map((_, idx) => {
                const p = new Float32Array(11);
                if (idx === blobs.length - 1) p[9] = 0.98;
                else if (idx === 2 || idx === 3) p[1] = 0.96;
                else p[10] = 0.95;
                return p;
            });
        }
    });
    const mmr = page.reviewSignals[0].mmr;
    assert.equal(mmr.length, 1);
    assert.equal(mmr[0].c, 9);
    assert.equal(page.cxs[0].restSplitXs.length, 8);
});

test('Multimeasure rest decoder clusters overlapping broken multi-digit blobs and splits w/h>=1.00 pairs (15 vs 5)', async () => {
    const detector = require('../synpdf_182/editmode/multimeasure-rest-detect.js');
    const width = 400, height = 220;
    const gray = new Uint8Array(width * height).fill(255);
    // 5 staff lines at y=90, 106, 122, 138, 154 (sp = 16)
    for (let k = 0; k < 5; k++) {
        const y = 90 + k * 16;
        for (let x = 40; x < 360; x++) gray[y * width + x] = 20;
    }
    // Draw a broken "15" above staff: left blob ('1' + touching bottom-left dot of '5') at x=180..199, y=58..84,
    // overlapping right blob (rest of '5') at x=193..210, y=59..84 by 7px (> 0.2*sp), separated by a 1px gap that morphClose bridges.
    for (let y = 58; y <= 84; y++) {
        for (let x = 180; x <= 187; x++) gray[y * width + x] = 0;
    }
    for (let y = 76; y <= 84; y++) {
        for (let x = 187; x <= 199; x++) gray[y * width + x] = 0;
    }
    // Right part of '5' separated by 1px white diagonal/vertical gap at x=200 (morphClose3x3 bridges 1px gap)
    for (let y = 59; y <= 73; y++) {
        for (let x = 193; x <= 210; x++) gray[y * width + x] = 0;
    }
    for (let y = 73; y <= 84; y++) {
        for (let x = 201; x <= 210; x++) gray[y * width + x] = 0;
    }
    const page = {
        cxs: [{ cs: [90, 106, 122, 138, 154], xs: { x1: 40, x2: 360 } }],
        bxs: [[40, 360]],
        reviewSignals: [{}]
    };
    let call = 0;
    await detector.detectPage({ gray, width, height }, page, width, {
        autoApply: true,
        presencePredictFn: async () => [0.99],
        predictFn: async (blobs) => {
            call++;
            if (call === 1) {
                // Pass 1: overlapping non-digit left blob + right '5' blob -> must cluster together & reject lone '5'
                return blobs.map((_, idx) => {
                    const p = new Float32Array(11);
                    if (idx === 0) p[10] = 0.98;
                    else p[5] = 0.999;
                    return p;
                });
            }
            // Pass 2 (morphClose3x3): single merged 31x27 blob (w/h = 1.15/1.11) + split pair [L='1', R='5']
            assert.equal(blobs.length, 3, 'expected unsplit merged blob + 2 split halves');
            return [
                (() => { const p = new Float32Array(11); p[10] = 0.85; p[6] = 0.08; return p; })(),
                (() => { const p = new Float32Array(11); p[1] = 0.99; return p; })(),
                (() => { const p = new Float32Array(11); p[5] = 0.999; return p; })()
            ];
        }
    });
    const mmr = page.reviewSignals[0].mmr;
    assert.equal(mmr.length, 1);
    assert.equal(mmr[0].c, 15);
    assert.equal(page.cxs[0].restSplitXs.length, 14);
});

test('Multimeasure rest decoder rejects morph-closed word fragments via wide non-digit obstacles and flags above-vs-below numeral conflicts', async () => {
    const detector = require('../synpdf_182/editmode/multimeasure-rest-detect.js');
    const width = 400, height = 240;

    // Part A: morph-close merges adjacent letters ("trin") wider than 2.6*sp; isolated 's' must still be rejected so below '4' wins
    const grayA = new Uint8Array(width * height).fill(255);
    for (let k = 0; k < 5; k++) {
        const y = 90 + k * 14;
        for (let x = 40; x < 360; x++) grayA[y * width + x] = 20;
    }
    // Isolated 's' at x=120..133, y=64..82; adjacent letters 2px apart at x=137..190 (merged by morphClose -> w=53 > 2.6*14=36.4)
    for (let y = 64; y <= 82; y++) for (let x = 120; x <= 133; x++) grayA[y * width + x] = 0;
    for (const [lx0, lx1] of [[137, 148], [150, 162], [164, 176], [178, 190]]) {
        for (let y = 64; y <= 82; y++) for (let x = lx0; x <= lx1; x++) grayA[y * width + x] = 0;
    }
    // Clean '4' below staff (y=154..176, h=22 >= 0.95*sp)
    for (let y = 154; y <= 176; y++) for (let x = 190; x <= 206; x++) grayA[y * width + x] = 0;

    const pageA = {
        cxs: [{ cs: [90, 104, 118, 132, 146], xs: { x1: 40, x2: 360 } }],
        bxs: [[40, 360]],
        reviewSignals: [{}]
    };
    let callA = 0;
    await detector.detectPage({ gray: grayA, width, height }, pageA, width, {
        autoApply: true,
        presencePredictFn: async () => [0.99],
        predictFn: async (blobs) => {
            callA++;
            if (callA === 1) {
                return blobs.map((_, idx) => {
                    const p = new Float32Array(11);
                    if (idx === 0) p[8] = 0.998;
                    else p[10] = 0.90;
                    return p;
                });
            }
            // Pass 2: 's' above (blob 0 -> '8' 0.998, rejected via wide 'trin' obstacle!) + '4' below (last blob -> '4' 0.97)
            return blobs.map((_, idx) => {
                const p = new Float32Array(11);
                if (idx === blobs.length - 1) p[4] = 0.97;
                else p[8] = 0.998;
                return p;
            });
        }
    });
    assert.equal(pageA.reviewSignals[0].mmr[0].c, 4);

    // Part B: standalone above-staff digit '8' conflicting with rest-sized below-staff '4' must cap confidence <= 0.88 & attach alt
    const grayB = new Uint8Array(width * height).fill(255);
    for (let k = 0; k < 5; k++) {
        const y = 90 + k * 14;
        for (let x = 40; x < 360; x++) grayB[y * width + x] = 20;
    }
    for (let y = 60; y <= 80; y++) for (let x = 150; x <= 164; x++) grayB[y * width + x] = 0;
    for (let y = 154; y <= 176; y++) for (let x = 190; x <= 206; x++) grayB[y * width + x] = 0;
    const pageB = {
        cxs: [{ cs: [90, 104, 118, 132, 146], xs: { x1: 40, x2: 360 } }],
        bxs: [[40, 360]],
        reviewSignals: [{}]
    };
    let callB = 0;
    await detector.detectPage({ gray: grayB, width, height }, pageB, width, {
        autoApply: true,
        presencePredictFn: async () => [0.99],
        predictFn: async (blobs) => {
            callB++;
            return blobs.map(() => {
                const p = new Float32Array(11);
                if (callB === 1) p[8] = 0.998;
                else p[4] = 0.96;
                return p;
            });
        }
    });
    const detB = pageB.reviewSignals[0].mmr[0];
    assert.equal(detB.c, 8);
    assert.ok(detB.p <= 0.88, `expected confidence capped <= 0.88 on above/below conflict, got ${detB.p}`);
    assert.deepEqual(detB.alt[0], 4);
});

test('A below-threshold rest can be reviewed without auto-splitting or reading digits', async () => {
    const detector = require('../synpdf_182/editmode/multimeasure-rest-detect.js');
    const width = 1000, height = 200;
    const page = {cxs: [{cs: [60, 70, 80, 90, 100], xs: {x1: 50, x2: 950}}],
        bxs: [[50, 350, 650, 950]], reviewSignals: [{}]};
    await detector.detectPage({gray: new Uint8Array(width * height).fill(255), width, height}, page, width, {
        predictFn: async () => assert.fail('weak signals are for manual review only'),
        presencePredictFn: async () => [.01, .35, .02]
    });
    assert.deepEqual(page.bxs, [[50, 350, 650, 950]]);
    assert.deepEqual(page.reviewSignals[0].possibleRests, [{x0: 350, x1: 650, p: .35}]);
    assert.equal(review.buildExceptionQueue([width, page]).length, 0);
    assert.equal(review.buildExceptionQueue([width, page], {missedOnly:true}).length, 1);
});

test('Count-constrained DP solver has exact forward/backward parity and jointly surfaces weak missed barline + weak rest', () => {
    const metrics = [
        1000,
        {
            cxs: [
                { cs: [60, 70, 80, 90, 100], xs: { x1: 50, x2: 950 } },
                { cs: [160, 170, 180, 190, 200], xs: { x1: 50, x2: 950 } }
            ],
            bxs: [
                [50, 350, 650, 950],
                [50, 350, 650, 950]
            ],
            reviewSignals: [
                {
                    t: 0.50, sp: 10, gap: 0, trim: 0, divisi: 0,
                    acc: [{ x: 350, s: 0.999 }, { x: 650, s: 0.999 }],
                    rej: [{ x: 200, s: 0.048 }, { x: 800, s: 0.001 }],
                    nms: []
                },
                {
                    t: 0.50, sp: 10, gap: 0, trim: 0, divisi: 0,
                    acc: [{ x: 350, s: 0.999 }, { x: 650, s: 0.999 }],
                    rej: [],
                    nms: [],
                    possibleRests: [{ x0: 350, x1: 650, p: 0.32 }]
                }
            ]
        }
    ];
    // Without a reference delta (or when delta === 0), Balanced stays completely clean.
    assert.equal(review.buildExceptionQueue(metrics, { preset: 'balanced' }).length, 0);
    assert.equal(review.buildExceptionQueue(metrics, { preset: 'balanced', referenceDelta: 0 }).length, 0);

    // 3 measures short (referenceDelta = -3 => targetDelta = +3):
    // weak rejected barline at x=200 (+1) + weak possibleRest (+2 -> 3-bar rest) jointly explain +3!
    const sol = review.solveCountConstrainedPosteriors(metrics, -3);
    assert.ok(sol && sol.feasible, 'solver should find a feasible joint assignment');
    assert.ok(Math.abs(sol.logZ - sol.backwardLogZ) < 1e-9,
        `forward/backward logZ mismatch: ${sol.logZ} vs ${sol.backwardLogZ}`);

    const q = review.buildExceptionQueue(metrics, { preset: 'balanced', referenceDelta: -3 });
    assert.ok(q.some(it => it.kind === 'borderline_reject' && it.x === 200 && it.countPosterior > 0.10),
        'expected weak rejected barline at x=200 surfaced by count solver');
    assert.ok(q.some(it => it.kind === 'mmr_tacet' && it.systemIndex === 1 && it.countPosterior > 0.50),
        'expected weak possible rest surfaced by count solver');
    assert.ok(!q.some(it => it.x === 800), 'very low-probability reject should not displace real explanation');
});

test('Count-constrained DP solver jointly resolves opposite-sign canceling errors (MMR alts + false barline)', () => {
    const metrics = [
        1000,
        {
            cxs: [
                { cs: [60, 70, 80, 90, 100], xs: { x1: 50, x2: 950 }, restSplitXs: Array.from({ length: 10 }, (_, i) => 100 + i * 20) }
            ],
            bxs: [
                [50, 350, 500, 650, 950]
            ],
            reviewSignals: [
                {
                    t: 0.50, sp: 10, gap: 0, trim: 0, divisi: 0,
                    // Barline at x=500 is weaker (0.72), others near-certain
                    acc: [{ x: 350, s: 0.999 }, { x: 500, s: 0.72 }, { x: 650, s: 0.999 }],
                    rej: [],
                    nms: [],
                    // Auto-filled 11-bar rest whose 2nd digit hypothesis is 14 (prob 0.04, below old 0.10 alt cutoff!)
                    mmr: [{ x0: 50, x1: 350, c: 11, p: 0.93, auto: 1, alts: [[14, 0.04], [12, 0.002]] }]
                }
            ]
        }
    ];
    // Net count is 2 short (referenceDelta = -2 => targetDelta = +2):
    // MMR 11 -> 14 (+3) plus deleting false barline at x=500 (-1) = +2!
    const sol = review.solveCountConstrainedPosteriors(metrics, -2);
    assert.ok(sol && sol.feasible);
    assert.ok(Math.abs(sol.logZ - sol.backwardLogZ) < 1e-9);

    const q = review.buildExceptionQueue(metrics, { preset: 'balanced', referenceDelta: -2 });
    const mmrItem = q.find(it => it.kind === 'mmr_verify');
    const barItem = q.find(it => it.kind === 'low_accept' && it.x === 500);
    assert.ok(mmrItem, 'expected auto-filled MMR card surfaced via alts');
    assert.equal(mmrItem.countSuggestedCount, 14);
    assert.equal(mmrItem.mmrAltCount, 14);
    assert.equal(mmrItem.mmrAltMatchesRef, true);
    assert.ok(barItem && barItem.countPosterior > 0.3, 'expected canceling false barline at x=500 surfaced');
});

test('Count-constrained DP solver surfaces weakest high-confidence barline when extra (+1) and respects dismissal', () => {
    const metrics = [
        1000,
        {
            cxs: [{ cs: [60, 70, 80, 90, 100], xs: { x1: 50, x2: 950 } }],
            bxs: [[50, 300, 600, 950]],
            reviewSignals: [{
                t: 0.50, sp: 10, gap: 0, trim: 0, divisi: 0,
                acc: [{ x: 300, s: 0.988 }, { x: 600, s: 0.999 }],
                rej: [], nms: []
            }]
        }
    ];
    assert.equal(review.buildExceptionQueue(metrics, { preset: 'balanced' }).length, 0);

    const q1 = review.buildExceptionQueue(metrics, { preset: 'balanced', referenceDelta: +1 });
    assert.equal(q1.length, 1);
    assert.equal(q1[0].kind, 'low_accept');
    assert.equal(q1[0].x, 300);
    assert.ok(q1[0].countPosterior > 0.85);

    // Dismissing x=300 shifts the solver posterior onto x=600
    const q2 = review.buildExceptionQueue(metrics, { preset: 'balanced', referenceDelta: +1, dismissed: new Set([q1[0].id]) });
    assert.equal(q2.length, 1);
    assert.equal(q2[0].kind, 'low_accept');
    assert.equal(q2[0].x, 600);
});

test('Count-constrained DP solver never floods queue with 100% barlines for large extra-bar deltas and skips hard-case confirm logging on >=98% solid bars', () => {
    const cxs = [];
    const bxs = [];
    const reviewSignals = [];
    for (let s = 0; s < 10; s++) {
        const y0 = 60 + s * 100;
        cxs.push({ cs: [y0, y0 + 10, y0 + 20, y0 + 30, y0 + 40], xs: { x1: 50, x2: 950 } });
        const bars = [50, 200, 350, 500, 650, 800, 950];
        bxs.push(bars);
        reviewSignals.push({
            t: 0.577, sp: 10, gap: 0, trim: 0, divisi: 0,
            acc: [200, 350, 500, 650, 800].map(x => ({ x, s: 1.0 })),
            rej: [], nms: []
        });
    }
    const metrics = [1000, { cxs, bxs, reviewSignals }];
    // 26 extra measures across 50 identical 100% barlines => ~52% smeared posterior each,
    // but large refDelta must NEVER flood Uncertain barlines with 100% solid barlines.
    const qLarge = review.buildExceptionQueue(metrics, { preset: 'balanced', referenceDelta: 26 });
    assert.equal(qLarge.filter(it => it.kind === 'low_accept').length, 0);

    // Even for +1 extra across 50 identical 100% barlines, uniform 2% posterior must not surface.
    const qFlatOne = review.buildExceptionQueue(metrics, { preset: 'balanced', referenceDelta: 1 });
    assert.equal(qFlatOne.filter(it => it.kind === 'low_accept').length, 0);

    // Confirming a >=98% solid barline never logs a CNN hard case; genuinely weak or broken ones do.
    assert.equal(review.shouldLogConfirmHardCase({ kind: 'low_accept', score: 1.0 }), false);
    assert.equal(review.shouldLogConfirmHardCase({ kind: 'low_accept', score: 0.985 }), false);
    assert.equal(review.shouldLogConfirmHardCase({ kind: 'low_accept', score: 0.999, continuity: 0.42 }), true);
    assert.equal(review.shouldLogConfirmHardCase({ kind: 'low_accept', score: 0.85 }), true);
    assert.equal(review.shouldLogConfirmHardCase({ kind: 'borderline_reject', score: 0.12 }), true);
});

test('Wide unsplit measures are never surfaced in Balanced, Thorough, or Count Solver', () => {
    const metrics = [
        1200,
        {
            cxs: [{ cs: [60, 70, 80, 90, 100], xs: { x1: 50, x2: 1150 } }],
            // Measures: 180, 180, 380 (~2.1x median), 180, 180
            bxs: [[50, 230, 410, 790, 970, 1150]],
            reviewSignals: [{
                t: 0.45, sp: 10, gap: 0, trim: 0, divisi: 0,
                acc: [230, 410, 790, 970].map(x => ({ x, s: 0.999 })),
                rej: [], nms: []
            }]
        }
    ];
    assert.equal(review.buildExceptionQueue(metrics, { preset: 'balanced' }).length, 0);
    assert.equal(review.buildExceptionQueue(metrics, { preset: 'thorough' }).length, 0);
    assert.equal(review.buildExceptionQueue(metrics, { preset: 'balanced', referenceDelta: -1 }).length, 0);
});

test('Multimeasure rest detector preserves sub-0.10 secondary digit hypotheses in sig.mmr[].alts', async () => {
    const detector = require('../synpdf_182/editmode/multimeasure-rest-detect.js');
    const width = 600, height = 240;
    const gray = new Uint8Array(width * height).fill(255);
    for (let k = 0; k < 5; k++) {
        const y = 100 + k * 12;
        for (let x = 50; x < 550; x++) gray[y * width + x] = 20;
    }
    // Single numeral blob above the staff
    for (let y = 72; y < 90; y++) {
        for (let x = 294; x < 306; x++) gray[y * width + x] = 0;
    }
    const page = {
        cxs: [{ cs: [100, 112, 124, 136, 148], xs: { x1: 50, x2: 550 } }],
        bxs: [[50, 550]],
        reviewSignals: [{}]
    };
    await detector.detectPage({ gray, width, height }, page, width, {
        autoApply: true,
        presencePredictFn: async () => [0.99],
        predictFn: async (blobs) => blobs.map(() => {
            const p = new Float32Array(11);
            p[8] = 0.91;
            p[6] = 0.05;
            p[3] = 0.025;
            return p;
        })
    });
    const entry = page.reviewSignals[0].mmr[0];
    assert.equal(entry.c, 8);
    assert.equal(entry.alt, undefined, 'alt remains unset below 0.10 for backwards compatibility');
    assert.ok(Array.isArray(entry.alts) && entry.alts.length === 2, 'alts preserves 2nd and 3rd hypotheses >= 0.015');
    assert.equal(entry.alts[0][0], 6);
    assert.equal(entry.alts[1][0], 3);
});

test('Low stroke continuity flags high-confidence dashed/non-vertical barlines in Balanced and Count Solver', () => {
    const system = { cs: [100, 110, 120, 130, 140], xs: { x1: 50, x2: 950 } };
    const finalBarlines = [50, 300, 600, 950];
    const diagnostics = [
        { x: 300, cnnScore: 0.9995, features: { strokeContinuity: 0.377 }, vetoReason: 'accepted_cnn_only' },
        { x: 600, cnnScore: 0.9998, features: { strokeContinuity: 0.98 }, vetoReason: 'accepted_cnn_only' }
    ];
    const sig = buildSystemReviewSignals(system, finalBarlines, diagnostics, { threshold: 0.534 });
    assert.equal(sig.acc[0].c, 0.377, 'broken stroke continuity < 0.75 is preserved on sig.acc');
    assert.equal(sig.acc[1].c, undefined, 'solid stroke continuity >= 0.75 is omitted for compact JSON');

    const metrics = [1000, { cxs: [system], bxs: [finalBarlines], reviewSignals: [sig] }];
    const bal = review.buildExceptionQueue(metrics, { preset: 'balanced' });
    assert.equal(bal.length, 1);
    assert.equal(bal[0].kind, 'low_accept');
    assert.equal(bal[0].x, 300);
    assert.match(bal[0].label, /Broken\/non-vertical/);
    assert.equal(review.buildExceptionQueue(metrics, { preset: 'tight' }).length, 0);

    // Count solver with 1 extra measure strongly favors removing the 0.377-continuity barline
    const solved = review.solveCountConstrainedPosteriors(metrics, 1);
    assert.equal(solved.feasible, true);
    const pBroken = solved.posteriors.get('p1:s0:low_accept:300');
    const pSolid = solved.posteriors.get('p1:s0:low_accept:600');
    assert.ok(pBroken && pBroken.posterior > 0.9, `expected broken barline posterior > 0.9, got ${pBroken?.posterior}`);
    assert.ok(!pSolid || pSolid.posterior < 0.05);
});

test('Multimeasure rest 0.40..0.65 presence without readable digit falls back to possibleRests and surfaces in Balanced', async () => {
    const detector = require('../synpdf_182/editmode/multimeasure-rest-detect.js');
    const width = 600, height = 240;
    const gray = new Uint8Array(width * height).fill(255);
    for (let k = 0; k < 5; k++) {
        const y = 100 + k * 12;
        for (let x = 50; x < 550; x++) gray[y * width + x] = 20;
    }
    const page = {
        cxs: [{ cs: [100, 112, 124, 136, 148], xs: { x1: 50, x2: 550 } }],
        bxs: [[50, 550]],
        reviewSignals: [{}]
    };
    await detector.detectPage({ gray, width, height }, page, width, {
        autoApply: true,
        presencePredictFn: async () => [0.54],
        predictFn: async (blobs) => blobs.map(() => new Float32Array(11))
    });
    const pos = page.reviewSignals[0].possibleRests;
    assert.ok(Array.isArray(pos) && pos.length === 1, '0.54 unreadable rest must not be silently dropped');
    assert.equal(pos[0].p, 0.54);

    const metrics = [width, page];
    const bal = review.buildExceptionQueue(metrics, { preset: 'balanced' });
    assert.equal(bal.length, 1);
    assert.equal(bal[0].kind, 'mmr_tacet');
    assert.equal(bal[0].mmrProb, 0.54);
    assert.equal(review.buildExceptionQueue(metrics, { preset: 'tight' }).length, 0);
});

test('Possible barline rescue candidates between 0.534 and 0.75 surface in Thorough and Find missed measures without crowding Balanced', () => {
    const system = { cs: [100, 110, 120, 130, 140], xs: { x1: 50, x2: 950 } };
    const metrics = [1000, {
        cxs: [system],
        bxs: [[50, 950]],
        reviewSignals: [{
            t: 0.534, sp: 10, gap: 0, trim: 0, divisi: 0,
            acc: [], rej: [], nms: [],
            possibleBars: [{ x: 320, s: 0.56 }, { x: 640, s: 0.82 }]
        }]
    }];
    const bal = review.buildExceptionQueue(metrics, { preset: 'balanced' });
    const tho = review.buildExceptionQueue(metrics, { preset: 'thorough' });
    const mis = review.buildExceptionQueue(metrics, { missedOnly: true });
    assert.deepEqual(bal.map(i => i.x), [640]);
    assert.deepEqual(tho.map(i => i.x).sort((a, b) => a - b), [320, 640]);
    assert.deepEqual(mis.map(i => i.x).sort((a, b) => a - b), [320, 640]);
});

test('Courtesy signature trimmed_end review supports removing end barline and restoring staff edge safely', () => {
    const system = { cs: [100, 110, 120, 130, 140], xs: { x1: 50, x2: 950 } };
    const metrics = [1000, {
        cxs: [system],
        bxs: [[50, 350, 650, 922, 950]],
        reviewSignals: [{
            t: 0.45, sp: 10, gap: 0, trim: 0, divisi: 0,
            acc: [], rej: [], nms: []
        }]
    }];
    const bal = review.buildExceptionQueue(metrics, { preset: 'balanced' });
    assert.equal(bal.length, 1);
    assert.equal(bal[0].kind, 'trimmed_end');
    assert.equal(bal[0].x, 950);

    // Removing the trailing courtesy-sig barline drops 950, keeps xs.x2=950, and clears the card
    const removed = review.removeEndBarlineFromMetrics(metrics, 1, 0);
    assert.ok(removed);
    assert.equal(removed.removedX, 950);
    assert.equal(removed.newRightX, 922);
    assert.deepEqual(metrics[1].bxs[0], [50, 350, 650, 922]);
    assert.equal(metrics[1].cxs[0].xs.x2, 950);
    assert.equal(review.buildExceptionQueue(metrics, { preset: 'balanced' }).length, 0);

    // Restoring the staff edge brings 950 back if an auto-trim cut off a real final measure
    const restored = review.restoreEndBarlineInMetrics(metrics, 1, 0);
    assert.ok(restored);
    assert.equal(restored.addedX, 950);
    assert.deepEqual(metrics[1].bxs[0], [50, 350, 650, 922, 950]);
    assert.equal(review.restoreEndBarlineInMetrics(metrics, 1, 0), null, 'cannot restore past xs.x2');

    // Guardrails: never remove from a single-measure system or a negative continuation endpoint
    const oneBar = [1000, { cxs: [{ cs: [100, 140], xs: { x1: 50, x2: 950 } }], bxs: [[50, 950]] }];
    assert.equal(review.removeEndBarlineFromMetrics(oneBar, 1, 0), null);
    const contEnd = [1000, { cxs: [{ cs: [100, 140], xs: { x1: 50, x2: 950 } }], bxs: [[50, 500, -950]] }];
    assert.equal(review.removeEndBarlineFromMetrics(contEnd, 1, 0), null);
});

test('Group-by-type ordering puts divisi/system checks first and keeps queue cursor anchored in current group', () => {
    // KIND_ORDER=0 (divisi_pair_check) must sort before borderline_reject (1), NOT fall back to 99
    const metrics = [1000, {
        cxs: [
            { cs: [100, 110, 120, 130, 140], xs: { x1: 50, x2: 950 } },
            {
                cs: [220, 340],
                xs: { x1: 50, x2: 950 },
                autoDivisi: {
                    cnn: true,
                    pairProb: 0.55,
                    staves: [
                        { cs: [220, 230, 240, 250, 260], xs: { x1: 50, x2: 950 } },
                        { cs: [300, 310, 320, 330, 340], xs: { x1: 50, x2: 950 } }
                    ]
                }
            }
        ],
        bxs: [[50, 500, 950], [50, 500, 950]],
        reviewSignals: [
            { t: 0.45, sp: 10, gap: 0, trim: 0, divisi: 0, acc: [], rej: [{ x: 250, s: 0.25 }], nms: [] },
            { t: 0.577, sp: 10, gap: 0, trim: 0, divisi: 0, divisiCnn: 1, pairProb: 0.55, acc: [], rej: [], nms: [] }
        ]
    }];
    const grouped = review.buildExceptionQueue(metrics, { preset: 'balanced', sort: 'type' });
    assert.deepEqual(grouped.map(i => i.kind), ['divisi_pair_check', 'borderline_reject']);

    // Staying in current group when new earlier-kind cards appear at index 0
    const prevQ = [
        { id: 'mmr1', kind: 'mmr_tacet' },
        { id: 'mmr2', kind: 'mmr_tacet' },
        { id: 'trim1', kind: 'trimmed_end' }
    ];
    const nextWithNewEarlier = [
        { id: 'rej_new', kind: 'borderline_reject' },
        { id: 'mmr2', kind: 'mmr_tacet' },
        { id: 'trim1', kind: 'trimmed_end' }
    ];
    assert.equal(review.chooseNextQueueIndex(prevQ, 0, nextWithNewEarlier, { sort: 'type' }), 1,
        'must stay on mmr2 instead of jumping back to newly inserted borderline_reject');

    // Advancing to next group without skipping when earlier cards disappear
    const prevMid = [
        { id: 'rej1', kind: 'borderline_reject' },
        { id: 'rej2', kind: 'borderline_reject' },
        { id: 'mmr1', kind: 'mmr_tacet' },
        { id: 'mmr2', kind: 'mmr_tacet' },
        { id: 'trim1', kind: 'trimmed_end' }
    ];
    const nextShrunk = [
        { id: 'mmr2', kind: 'mmr_tacet' },
        { id: 'trim1', kind: 'trimmed_end' }
    ];
    assert.equal(review.chooseNextQueueIndex(prevMid, 2, nextShrunk, { sort: 'type' }), 0,
        'must land on mmr2 when earlier items vanish instead of skipping to trim1');

    // Moving cleanly to the next group after finishing a group even if earlier items remain
    const nextAfterMmr = [
        { id: 'rej_new', kind: 'borderline_reject' },
        { id: 'trim1', kind: 'trimmed_end' }
    ];
    assert.equal(review.chooseNextQueueIndex(prevQ, 1, nextAfterMmr, { sort: 'type' }), 1,
        'must advance to trim1 before wrapping back to earlier groups');

    // End of pass wraps to 0 to catch remaining earlier items
    assert.equal(review.chooseNextQueueIndex(nextAfterMmr, 1, [{ id: 'rej_new', kind: 'borderline_reject' }], { sort: 'type' }), 0);

    // keepCurrentId follows the active card even if new cards insert ahead of it
    assert.equal(review.chooseNextQueueIndex(prevQ, 1, nextWithNewEarlier, { keepCurrentId: true, sort: 'type' }), 1);
    assert.equal(review.chooseNextQueueIndex(prevQ, 1, nextWithNewEarlier, { resetIndex: true, sort: 'type' }), 0);
});

test('Divisi H-bar rest at 0.37 presence enters possibleRests without needing church-rest space-2 blocks', async () => {
    const detector = require('../synpdf_182/editmode/multimeasure-rest-detect.js');
    const divisiMod = require('../synpdf_182/editmode/divisi-cnn-detect.js');
    const prevDivisi = global.SynpdfDivisiCnn;
    global.SynpdfDivisiCnn = divisiMod;
    try {
        const width = 600, height = 300;
        const gray = new Uint8Array(width * height).fill(255);
        // Draw two blank staves with an H-bar strictly on line 3 (y = top + 2*sp), so space 2 (1.25..1.75*sp) is empty
        for (const top of [60, 180]) {
            for (let k = 0; k < 5; k++) {
                const y = top + k * 10;
                for (let x = 50; x < 550; x++) gray[y * width + x] = 20;
            }
            for (let y = top + 19; y <= top + 21; y++) {
                for (let x = 340; x < 510; x++) gray[y * width + x] = 0;
            }
        }
        const page = {
            cxs: [{
                cs: [60, 220],
                xs: { x1: 50, x2: 550 },
                autoDivisi: {
                    cnn: true,
                    width,
                    staves: [
                        { cs: [60, 70, 80, 90, 100], xs: { x1: 50, x2: 550 } },
                        { cs: [180, 190, 200, 210, 220], xs: { x1: 50, x2: 550 } }
                    ]
                }
            }],
            bxs: [[50, 300, 550]],
            reviewSignals: [{}]
        };
        await detector.detectPage({ gray, width, height }, page, width, {
            autoApply: true,
            divisiPresencePredictFn: async () => [0.01, 0.37],
            predictFn: async (blobs) => blobs.map(() => new Float32Array(11))
        });
        const pos = page.reviewSignals[0].possibleRests;
        assert.ok(Array.isArray(pos) && pos.length === 1, '0.37 divisi H-bar must be saved in possibleRests');
        assert.equal(pos[0].x0, 300);
        assert.equal(pos[0].x1, 550);
        assert.equal(pos[0].p, 0.37);

        const mis = review.buildExceptionQueue([width, page], { missedOnly: true });
        assert.equal(mis.length, 1);
        assert.equal(mis[0].kind, 'mmr_tacet');
    } finally {
        if (prevDivisi === undefined) delete global.SynpdfDivisiCnn;
        else global.SynpdfDivisiCnn = prevDivisi;
    }
});

test('findMeasureSpanAtX resolves enclosing and left-adjacent printed spans while skipping restSplitXs', () => {
    const system = {
        cs: [100, 110, 120, 130, 140],
        xs: { x1: 100, x2: 900 },
        restSplitXs: [250, 300]
    };
    const bars = [100, 250, 300, 350, 600, 900];
    // Interior rejected candidate inside [350, 600]
    assert.deepEqual(review.findMeasureSpanAtX(system, bars, 470), { x0: 350, x1: 600, currentCount: 1 });
    // Barline at x=600 prefers span to its left [350, 600]
    assert.deepEqual(review.findMeasureSpanAtX(system, bars, 600), { x0: 350, x1: 600, currentCount: 1 });
    // Span containing existing virtual rest splits reports full printed span [100, 350] with currentCount=3
    assert.deepEqual(review.findMeasureSpanAtX(system, bars, 275), { x0: 100, x1: 350, currentCount: 3 });
    // Left endpoint prefers first span [100, 350]
    assert.deepEqual(review.findMeasureSpanAtX(system, bars, 100), { x0: 100, x1: 350, currentCount: 3 });
});

test('Dismissed review card IDs persist per document key and clear cleanly', () => {
    const map = new Map();
    const mockStorage = {
        getItem: k => (map.has(k) ? map.get(k) : null),
        setItem: (k, v) => map.set(k, String(v)),
        removeItem: k => map.delete(k)
    };
    assert.equal(review.saveDismissedIds(':0', new Set(['a']), mockStorage), false);
    assert.equal(review.saveDismissedIds('mahler3.pdf:19', new Set(['p1:s0:mmr:100:200', 'p2:s1:low_accept:300']), mockStorage), true);
    const loaded = review.loadDismissedIds('mahler3.pdf:19', mockStorage);
    assert.deepEqual(Array.from(loaded).sort(), ['p1:s0:mmr:100:200', 'p2:s1:low_accept:300']);
    assert.equal(review.loadDismissedIds('other.pdf:10', mockStorage).size, 0);
    review.clearDismissedIds('mahler3.pdf:19', mockStorage);
    assert.equal(review.loadDismissedIds('mahler3.pdf:19', mockStorage).size, 0);
});

test('removeStartBarlineFromMetrics trims outer bracket start barline while keeping redetected left barline and xs.x1', () => {
    const system = { cs: [100, 110, 120, 130, 140], xs: { x1: 110, x2: 950 } };
    const metrics = [1000, {
        cxs: [system],
        bxs: [[110, 126, 400, 680, 950]],
        reviewSignals: [{ t: 0.45, sp: 10, gap: 0, trim: 0, divisi: 0, acc: [], rej: [], nms: [] }]
    }];
    const bal = review.buildExceptionQueue(metrics, { preset: 'balanced' });
    assert.equal(bal.length, 1);
    assert.equal(bal[0].kind, 'narrow_measure');
    assert.equal(bal[0].x0, 110);

    const res = review.removeStartBarlineFromMetrics(metrics, 1, 0);
    assert.ok(res);
    assert.equal(res.removedX, 110);
    assert.equal(res.newLeftX, 126);
    assert.deepEqual(metrics[1].bxs[0], [126, 400, 680, 950]);
    assert.equal(metrics[1].cxs[0].xs.x1, 110, 'preserve xs.x1 for slope interpolation');
    assert.equal(review.buildExceptionQueue(metrics, { preset: 'balanced' }).length, 0);

    // Guardrails: never remove from a single-measure system or negative continuation start
    const oneBar = [1000, { cxs: [{ cs: [100, 140], xs: { x1: 50, x2: 950 } }], bxs: [[50, 950]] }];
    assert.equal(review.removeStartBarlineFromMetrics(oneBar, 1, 0), null);
    const contStart = [1000, { cxs: [{ cs: [100, 140], xs: { x1: 50, x2: 950 } }], bxs: [[-50, 120, 950]] }];
    assert.equal(review.removeStartBarlineFromMetrics(contStart, 1, 0), null);
});

test('recordHardCaseInMetrics skips anything within 3*spatium of edges or neighbor barlines and inside MMR spans', () => {
    const metrics = [
        2000,
        {
            cxs: [{
                cs: [200, 216, 232, 248, 264], // sp = 16 -> 3*sp = 48
                xs: { x1: 120, x2: 1880 },
                restSplitXs: [1320, 1440, 1560]
            }],
            bxs: [[120, 600, 1200, 1320, 1440, 1560, 1680, 1880]],
            reviewSignals: [{ t: 0.534, sp: 16, gap: 0, trim: 0, divisi: 0, acc: [], rej: [], nms: [] }]
        }
    ];

    // Within 3*sp (48px) of left or right boundary -> rejected
    assert.equal(review.recordHardCaseInMetrics(metrics, 1, 0, 160, 0), null);
    assert.equal(review.recordHardCaseInMetrics(metrics, 1, 0, 1840, 0), null);
    // Within 3*sp (48px) of an existing interior barline (600) -> rejected (e.g. double barline)
    assert.equal(review.recordHardCaseInMetrics(metrics, 1, 0, 560, 0), null);
    assert.equal(review.recordHardCaseInMetrics(metrics, 1, 0, 640, 0), null);
    // On a virtual restSplitX or strictly inside the MMR span (1200..1680) -> rejected
    assert.equal(review.recordHardCaseInMetrics(metrics, 1, 0, 1440, 0), null);
    assert.equal(review.recordHardCaseInMetrics(metrics, 1, 0, 1380, 1), null);
    // Genuine interior barline (900, >=300px from neighbors) -> logged
    const ok = review.recordHardCaseInMetrics(metrics, 1, 0, 900, 1);
    assert.ok(ok);
    assert.equal(metrics[1].reviewHardCases.length, 1);
    // Updating exact existing barline (600, distance 0 from itself, >=480px from other bars) -> logged
    const selfOk = review.recordHardCaseInMetrics(metrics, 1, 0, 600, 1);
    assert.ok(selfOk);
    assert.equal(metrics[1].reviewHardCases.length, 2);
});

test('virtual restSplitXs and MMR spans never trigger low_accept, borderline_reject, nms_conflict, or count-solver bar edits', () => {
    // Reproduces Horn 3/4 Page 20 System 5: 17-bar MMR (2933..3443) whose 16th virtual split lands
    // directly on a stale low-confidence detection at 3413 (30px from x2=3443, sp=27), plus a mid-line MMR span.
    const restSplits17 = [];
    for (let i = 1; i < 17; i++) restSplits17.push(Math.round((2933 + i * (3443 - 2933) / 17) * 10) / 10);
    const midSplits = [1645, 1755, 1865, 1975]; // 5-bar MMR inside 1535..2085
    const allSplits = midSplits.concat(restSplits17);
    const bars = [244, 985, 1535, ...midSplits, 2085, 2933, ...restSplits17, 3443];

    const metrics = [
        3688,
        {
            cxs: [{
                cs: [3961, 4403],
                xs: { x1: 244, x2: 3443 },
                autoDivisi: {
                    width: 3688,
                    cnn: true,
                    pairProb: 1,
                    staves: [
                        { cs: [3961, 3988, 4015, 4042, 4070], xs: { x1: 245, x2: 3442 } },
                        { cs: [4294, 4322, 4349, 4375, 4403], xs: { x1: 244, x2: 3443 } }
                    ]
                },
                restSplitXs: allSplits
            }],
            bxs: [bars],
            reviewSignals: [{
                t: 0.577,
                sp: 27,
                gap: 0,
                trim: 0,
                divisi: 0,
                divisiCnn: 1,
                pairProb: 1,
                acc: [
                    { x: 985, s: 1.0 },
                    { x: 1535, s: 1.0 },
                    { x: 1755, s: 0.62 },  // lands on virtual split inside mid-line MMR -> MUST ignore
                    { x: 2085, s: 1.0 },
                    { x: 2933, s: 1.0 },
                    { x: 3413, s: 0.6033 } // lands on virtual split AND within 3*sp of x2 -> MUST ignore
                ],
                rej: [
                    { x: 1810, s: 0.45 }   // inside mid-line MMR span -> MUST ignore
                ],
                possibleBars: [
                    { x: 1920, s: 0.85 }   // inside mid-line MMR span -> MUST ignore
                ],
                nms: [
                    { x: 1765, s: 0.61, wx: 1755, ws: 0.62 } // inside mid-line MMR span -> MUST ignore
                ],
                mmr: [
                    { x0: 1535, x1: 2085, c: 5, p: 0.99, k: 'cnn', auto: 1 },
                    { x0: 2933, x1: 3443, c: 17, p: 0.99, k: 'cnn', auto: 1 }
                ]
            }]
        }
    ];

    const bal = review.buildExceptionQueue(metrics, { preset: 'balanced', referenceDelta: 1 });
    const tho = review.buildExceptionQueue(metrics, { preset: 'thorough', referenceDelta: 1 });
    assert.deepEqual(bal, [], 'No barline or count-solver cards should appear on virtual MMR splits');
    assert.deepEqual(tho.filter(i => !i.kind.startsWith('mmr_')), [], 'Thorough preset must also ignore stale barline detections inside MMR spans');

    const solved = review.solveCountConstrainedPosteriors(metrics, 1);
    assert.equal(solved.posteriors.has('p1:s0:low_accept:3413'), false);
    assert.equal(solved.posteriors.has('p1:s0:low_accept:1755'), false);
    assert.equal(solved.posteriors.has('p1:s0:borderline_reject:1810'), false);

    // setRestSplitCountInMetrics also clears any stray interior barline inside the rest span
    const strayMetrics = [
        3688,
        {
            cxs: [{ cs: [3961, 4070], xs: { x1: 244, x2: 3443 } }],
            bxs: [[244, 2933, 3413, 3443]]
        }
    ];
    const splitRes = review.setRestSplitCountInMetrics(strayMetrics, 1, 0, 2933, 3443, 17);
    assert.ok(splitRes);
    // 244..2933 (1 bar) + 2933..3443 (17 bars) = 18 bars -> 19 barline entries, 16 rest splits
    assert.equal(strayMetrics[1].bxs[0].length, 19);
    assert.equal(strayMetrics[1].cxs[0].restSplitXs.length, 16);
});

function reviewRenderHarness() {
    const src = fs.readFileSync(path.join(__dirname, '../synpdf_182/editmode/exception-review.js'), 'utf8');
    const tasks = [], canvases = [];
    const pdf = {
        async getPage(number) {
            return {
                getViewport: ({ scale }) => ({ width: 1000 * scale, height: 1300 * scale }),
                render() {
                    const task = { number };
                    task.promise = new Promise((resolve, reject) => {
                        task.resolve = resolve;
                        task.reject = reject;
                        task.cancel = () => { task.cancelled = true; reject(new Error('cancelled')); };
                    });
                    tasks.push(task);
                    return task;
                },
                cleanup() {}
            };
        }
    };
    const context = {
        window: { pdfDoc$$module$synpdf: pdf, deMetriek$$module$synpdf: [4000] },
        document: {
            addEventListener() {},
            createElement() {
                const canvas = { getContext: () => ({ fillRect() {} }) };
                canvases.push(canvas);
                return canvas;
            }
        }
    };
    vm.runInNewContext(src.replace('window.SynpdfExceptionReview = {',
        'window.SynpdfExceptionReview = { state, renderPdfPageOffscreen, clearPageCache, reviewVisibilityChanged,'), context);
    const api = context.window.SynpdfExceptionReview;
    api.state.open = true;
    return { ...api, tasks, canvases, pdf, document: context.document,
        render: (n, preview = true) => api.renderPdfPageOffscreen(n, 4000, preview) };
}

test('review shares a pending preview and cancels it when navigating or closing before the next frame', async () => {
    const h = reviewRenderHarness();
    const first = h.render(1), duplicate = h.render(1);
    await new Promise(setImmediate);
    assert.equal(h.tasks.length, 1);
    const next = h.render(2);
    assert.equal(await first, null);
    assert.equal(await duplicate, null);
    assert.ok(h.tasks[0].cancelled);
    assert.equal(h.canvases[0].width, 0);
    h.clearPageCache();
    assert.equal(await next, null);
    assert.ok(h.tasks[1].cancelled);
    assert.equal(h.canvases[1].height, 0);
    assert.equal(h.state.pendingPages.size, 0);
    assert.equal(h.state.pageCache.size, 0);
});

test('hiding review cancels previews but keeps a shared render needed by a bar edit', async () => {
    const h = reviewRenderHarness();
    const preview = h.render(1), edit = h.render(1, false);
    const other = h.render(2);
    await new Promise(setImmediate);
    h.document.hidden = true;
    h.reviewVisibilityChanged();
    assert.equal(await other, null);
    assert.equal(h.tasks.length, 2);
    assert.ok(!h.tasks[0].cancelled);
    h.tasks[0].resolve();
    assert.equal(await preview, await edit);
    assert.equal((await edit).width, 4000);
    assert.equal(h.state.pendingPages.size, 0);
});

test('a stale page lookup cannot replace a reopened preview, and errors release canvas memory', async () => {
    const h = reviewRenderHarness();
    const getPage = h.pdf.getPage;
    let deliver;
    h.pdf.getPage = () => new Promise(resolve => { deliver = resolve; });
    const stale = h.render(1);
    h.clearPageCache();
    h.pdf.getPage = getPage;
    const retry = h.render(1);
    deliver(await getPage(1));
    assert.equal(await stale, null);
    assert.equal(h.tasks.length, 1);
    assert.equal(h.state.pendingPages.size, 1);
    h.tasks[0].reject(new Error('failed render'));
    await assert.rejects(retry, /failed render/);
    assert.equal(h.canvases[0].width, 0);
    assert.equal(h.state.pendingPages.size, 0);
    const success = h.render(1);
    await new Promise(setImmediate);
    h.tasks[1].resolve();
    assert.equal(await success, await h.render(1));
});

test('buildSystemReviewSignals gates NMS conflicts on full-score vertical ink coverage and winner confidence', () => {
    const fsSystem = {
        cs: [100, 500],
        xs: { x1: 60, x2: 1900 },
        autoFullScore: { cnn: true, sp: 10, staffCount: 4, staves: [] }
    };
    const finalBarlines = [60, 300, 600, 900, 1200, 1500, 1900];
    const diagnostics = [
        // 300: rock-solid winner (1.0) vs 1-staff phantom halo 15px away scoring 0.99 -> blocked by staffCov & gapCov
        { x: 300, cnnScore: 1.0, colStaffCov: 1.0, colGapCov: 1.0 },
        { x: 285, cnnScore: 0.993, colStaffCov: 0.25, colGapCov: 0.0 },
        // 600: rock-solid winner (1.0) vs 3/4-staff halo with zero gap ink -> blocked by gapCov vs winner gapCov
        { x: 600, cnnScore: 1.0, colStaffCov: 1.0, colGapCov: 1.0 },
        { x: 585, cnnScore: 0.991, colStaffCov: 0.75, colGapCov: 0.0 },
        // 900: rock-solid winner (1.0) vs double-barline twin only 9px (0.9*sp < 1.5*sp) away -> blocked by winner confidence
        { x: 900, cnnScore: 1.0, colStaffCov: 1.0, colGapCov: 1.0 },
        { x: 891, cnnScore: 0.995, colStaffCov: 1.0, colGapCov: 1.0 },
        // 1200: rock-solid winner (0.999) vs genuinely crisp distinct barline 20px (2.0*sp) away with full ink -> allowed
        { x: 1200, cnnScore: 0.999, colStaffCov: 1.0, colGapCov: 1.0 },
        { x: 1220, cnnScore: 0.97, colStaffCov: 1.0, colGapCov: 1.0 },
        // 1500: uncertain winner (0.78) in separate-barline edition (both gapCov=0, staffCov=1.0) vs filteredOut stem -> keep real, drop filteredOut
        { x: 1500, cnnScore: 0.78, colStaffCov: 1.0, colGapCov: 0.0 },
        { x: 1514, cnnScore: 0.74, colStaffCov: 1.0, colGapCov: 0.0 },
        { x: 1486, cnnScore: 0.95, colStaffCov: 1.0, colGapCov: 1.0, filteredOut: true }
    ];

    const sig = buildSystemReviewSignals(fsSystem, finalBarlines, diagnostics, {
        threshold: 0.289,
        fullScoreCnn: true
    });
    assert.deepEqual(
        JSON.parse(JSON.stringify(sig.nms)),
        [
            { x: 1220, s: 0.97, wx: 1200, ws: 0.999 },
            { x: 1514, s: 0.74, wx: 1500, ws: 0.78 }
        ]
    );
});
