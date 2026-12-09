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
