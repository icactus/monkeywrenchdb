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
                [60, 200, 340, 480, 940], // 480..940 is 460px (> 2.4 * 140 median = 336) -> wide_measure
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
    assert.deepEqual(tight.map(i => i.kind), ['nms_conflict', 'gap_staff', 'trimmed_end']);

    const balanced = review.buildExceptionQueue(metrics, { preset: 'balanced' });
    assert.deepEqual(balanced.map(i => i.kind), [
        'nms_conflict',
        'low_accept',
        'borderline_reject',
        'wide_measure',
        'gap_staff',
        'trimmed_end'
    ]);

    const thorough = review.buildExceptionQueue(metrics, { preset: 'thorough' });
    assert.equal(thorough.filter(i => i.kind === 'low_accept').length, 2);
    assert.equal(thorough.filter(i => i.kind === 'borderline_reject').length, 2);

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

test('end-of-line and start-of-line double barlines within 2*spatium of endpoints are never flagged as missed barlines', () => {
    const system = {
        cs: [200, 216, 232, 248, 264], // spatium = 16 -> minGap = 32
        xs: { x1: 120, x2: 1880 }
    };
    const finalBarlines = [120, 600, 1200, 1880];
    const diagnostics = [
        { x: 140, cnnScore: 0.28, vetoReason: 'cnn_low_score' },  // 20px from left endpoint (<32) -> ignore
        { x: 1860, cnnScore: 0.278, vetoReason: 'cnn_low_score' }, // inner stroke of final double bar (<32 from 1880) -> ignore
        { x: 900, cnnScore: 0.278, vetoReason: 'cnn_low_score' }   // genuine interior candidate -> keep
    ];
    const sig = buildSystemReviewSignals(system, finalBarlines, diagnostics, { threshold: 0.394 });
    assert.deepEqual(JSON.parse(JSON.stringify(sig.rej)), [{ x: 900, s: 0.278 }]);

    // Even on an older draft that already stored x=1860 in sig.rej, buildExceptionQueue filters it out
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
                    { x: 140, s: 0.28 },
                    { x: 1860, s: 0.278 },
                    { x: 900, s: 0.278 }
                ],
                nms: []
            }]
        }
    ];
    const queue = review.buildExceptionQueue(olderMetrics, { preset: 'balanced' });
    assert.deepEqual(queue.map(i => i.x), [900]);
});
