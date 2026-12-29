const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');
const jumps = require('../js/part-jumps.js');
const { countDetixValues } = require('../synpdf_182/editmode/part-count-check.js');
const page = bars => ({ bxs: bars, cxs: bars.map(() => ({ cs: [100, 140], xs: { x1: 0, x2: 1200 } })) });
const fixture = () => [1000, page([Array.from({ length: 13 }, (_, i) => i * 100)])];
const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');

test('a backward Jump / Repeat pair adds distinct score positions without changing printed geometry', () => {
    const metrics = fixture(), original = JSON.stringify(metrics);
    jumps.save(metrics, [{ jmp: 7, dst: 4 }]);
    const info = jumps.inspect(metrics);
    assert.deepEqual(info.order, [0,1,2,3,4,5,6,7,4,5,6,7,8,9,10,11]);
    assert.equal(info.printed, 12);
    assert.equal(info.added, 4);
    assert.equal(countDetixValues(metrics), 17); // Includes the stop marker.
    jumps.save(metrics, []);
    assert.equal(JSON.stringify(metrics), original);
});

test('multiple backward jumps fire once each and cannot create an infinite loop', () => {
    const metrics = fixture();
    jumps.save(metrics, [{ jmp: 3, dst: 1 }, { jmp: 8, dst: 6 }]);
    assert.deepEqual(jumps.inspect(metrics).order, [0,1,2,3,1,2,3,4,5,6,7,8,6,7,8,9,10,11]);
});

test('a same-measure Jump / Repeat pair duplicates that measure once without looping', () => {
    const metrics = fixture();
    jumps.save(metrics, [{ jmp: 3, dst: 3 }]);
    const info = jumps.inspect(metrics);
    assert.deepEqual(info.order, [0,1,2,3,3,4,5,6,7,8,9,10,11]);
    assert.equal(info.printed, 12);
    assert.equal(info.added, 1);
    assert.equal(countDetixValues(metrics), 14);
    const boxes = Array.from({ length: 12 }, (_, i) => ({ x: i * 100, y: 100, w: 100, h: 40, page: 1 }));
    const expanded = jumps.expandBoxes(metrics, boxes);
    assert.equal(expanded.length, 13);
    assert.equal(expanded[3].printedMeasure, 3);
    assert.equal(expanded[4].printedMeasure, 3);
    assert.notEqual(expanded[3], expanded[4]);
    assert(jumps.samePrintedMeasure(expanded, 3, 4));
    assert(!jumps.samePrintedMeasure(expanded, 4, 5));

    const shifted = structuredClone(metrics);
    shifted[1].bxs[0].splice(1, 0, 50);
    jumps.rebase(metrics, shifted);
    assert.deepEqual(shifted[1].partJumps.jumps, [{ jmp: 4, dst: 4 }]);

    const split = structuredClone(metrics);
    split[1].bxs[0].splice(4, 0, 350);
    jumps.rebase(metrics, split);
    assert.deepEqual(split[1].partJumps.jumps, [{ jmp: 4, dst: 3 }]);
});

test('fractional, out-of-bounds, and out-of-order jumps are rejected atomically', () => {
    const metrics = fixture();
    jumps.save(metrics, [{ jmp: 7, dst: 4 }]);
    const original = JSON.stringify(metrics);
    for (const pair of [{jmp:12,dst:0}, {jmp:3,dst:12}, {jmp:3,dst:-1}, {jmp:3.5,dst:0}]) {
        assert.throws(() => jumps.save(metrics, [pair]));
        assert.equal(JSON.stringify(metrics), original);
    }
    // Jump_2 at measure 1 is never reached after Jump_1 jumps 7 -> 4.
    assert.throws(() => jumps.save(metrics, [{jmp:7,dst:4},{jmp:1,dst:0}]), /Jump_2 is never reached/);
    assert.equal(JSON.stringify(metrics), original);
    // Two jumps from the same measure where the second isn't revisited is also rejected.
    assert.throws(() => jumps.save(metrics, [{jmp:7,dst:8},{jmp:7,dst:2}]), /Jump_2 is never reached/);
    assert.equal(JSON.stringify(metrics), original);
});

test('sequential Da Capo al Fine and two-Trio Scherzo jumps expand cleanly in playback order', () => {
    // Minuet (0..3), Trio (4..7), Finale (8..11) -> Minuet, Trio, Minuet, Finale
    const minuet = fixture();
    jumps.save(minuet, [{ jmp: 7, dst: 0 }, { jmp: 3, dst: 8 }]);
    const dcInfo = jumps.inspect(minuet);
    assert.equal(dcInfo.version, 2);
    assert.deepEqual(dcInfo.order, [0,1,2,3, 4,5,6,7, 0,1,2,3, 8,9,10,11]);
    assert.equal(dcInfo.added, 4);
    assert.equal(countDetixValues(minuet), 17);

    // Adding a barline inside Minuet (m.1) shifts Trio end, Fine, and Finale start anchors.
    const edited = structuredClone(minuet);
    edited[1].bxs[0].splice(2, 0, 150);
    jumps.rebase(minuet, edited);
    assert.deepEqual(edited[1].partJumps.jumps, [{ jmp: 8, dst: 0 }, { jmp: 4, dst: 9 }]);
    assert.equal(jumps.inspect(edited).order.length, 18);

    // Deleting the Finale start barline (Jump_2 dst boundary) is rejected.
    const broken = structuredClone(minuet);
    broken[1].bxs[0].splice(8, 1);
    assert.throws(() => jumps.rebase(minuet, broken), /preserve your jumps/);

    // Schumann 1 style: Scherzo (0..3), Trio I (4..6), Trio II (7..9), Coda (10..11).
    // Reuses both jmp=3 (Scherzo end) and dst=0 (Scherzo start).
    const scherzo = fixture();
    jumps.save(scherzo, [
        { jmp: 6, dst: 0 },
        { jmp: 3, dst: 7 },
        { jmp: 9, dst: 0 },
        { jmp: 3, dst: 10 }
    ]);
    const sInfo = jumps.inspect(scherzo);
    assert.deepEqual(sInfo.order, [0,1,2,3, 4,5,6, 0,1,2,3, 7,8,9, 0,1,2,3, 10,11]);
    assert.equal(sInfo.added, 8);
    assert.equal(countDetixValues(scherzo), 21);

    // Pure forward skip reduces expanded measure count cleanly.
    const skip = fixture();
    jumps.save(skip, [{ jmp: 2, dst: 7 }]);
    assert.deepEqual(jumps.inspect(skip).order, [0,1,2, 7,8,9,10,11]);
    assert.equal(jumps.inspect(skip).added, -4);
});

test('legacy version 1 unordered backward jumps remain compatible through inspect and rebase', () => {
    const metrics = fixture();
    const shape = jumps.layout(metrics).shape;
    metrics[1].partJumps = { version: 1, shape, jumps: [{ jmp: 8, dst: 6 }, { jmp: 3, dst: 1 }] };
    const info = jumps.inspect(metrics);
    assert.equal(info.version, 1);
    assert.deepEqual(info.order, [0,1,2,3,1,2,3,4,5,6,7,8,6,7,8,9,10,11]);

    const shifted = structuredClone(metrics);
    shifted[1].bxs[0].splice(1, 0, 50);
    jumps.rebase(metrics, shifted);
    assert.equal(shifted[1].partJumps.version, 1);
    assert.deepEqual(shifted[1].partJumps.jumps, [{ jmp: 9, dst: 7 }, { jmp: 4, dst: 2 }]);
    assert.equal(jumps.inspect(shifted).order.length, 19);
});

test('joined jumps merge partial measures across repeats into linkedBoxes, rebase cleanly, and seek accurately', () => {
    // Minuet pickup (0), body (1..2), end (3), Trio (4..6), Trio end (7), Finale pickup (8), body (9..11).
    // Pass 1: m.3 (beats 1-2) joins Trio pickup m.4 (beat 3).
    // Trio end m.7 (beats 1-2) joins Minuet pickup m.0 (beat 3).
    // Pass 2: m.3 (beats 1-2) joins Finale pickup m.8 (beat 3).
    const metrics = fixture();
    jumps.save(metrics, [
        { jmp: 3, dst: 4, join: true },
        { jmp: 7, dst: 0, join: true },
        { jmp: 3, dst: 8, join: true }
    ]);
    const info = jumps.inspect(metrics);
    assert.equal(info.joined, 3);
    assert.deepEqual(info.slots, [[0],[1],[2],[3,4],[5],[6],[7,0],[1],[2],[3,8],[9],[10],[11]]);
    assert.deepEqual(info.order, [0,1,2,3,5,6,7,1,2,3,9,10,11]);
    assert.equal(countDetixValues(metrics), 14); // 13 expanded measures + stop marker

    // Reject joining a measure with itself.
    assert.throws(() => jumps.save(metrics, [{ jmp: 3, dst: 3, join: true }]), /Cannot join a measure with itself/);
    assert.equal(metrics[1].partJumps.jumps.length, 3);

    // Rebasing preserves join: true across barline edits.
    const edited = structuredClone(metrics);
    edited[1].bxs[0].splice(2, 0, 150);
    jumps.rebase(metrics, edited);
    assert.deepEqual(edited[1].partJumps.jumps, [
        { jmp: 4, dst: 5, join: true },
        { jmp: 8, dst: 0, join: true },
        { jmp: 4, dst: 9, join: true }
    ]);

    // PHP save normalization preserves join: true.
    const php = read('update_monkeywrench_metric_arr.php');
    const conversion = php.slice(php.indexOf('function normalizeMetricDataForStorage('), php.indexOf('\ntry {'));
    const saved = JSON.parse(execFileSync('php', ['-r', conversion + '\necho normalizeMetricDataForStorage(stream_get_contents(STDIN));'],
        { input: JSON.stringify(metrics), encoding: 'utf8' }));
    assert.deepEqual(saved[1].partJumps, metrics[1].partJumps);

    // Real player expansion + click / Shift-click seeking across joined halves.
    const boxes = Array.from({ length: 12 }, (_, i) => ({ x: i * 100, y: 100, relativeY: 100, w: 100, h: 40, page: 1 }));
    const expanded = jumps.expandBoxes(metrics, boxes);
    assert.equal(expanded.length, 13);
    assert.equal(expanded[6].printedMeasure, 7);
    assert.deepEqual(expanded[6].printedMeasures, [7, 0]);
    assert.equal(expanded[6].split, true);
    assert.equal(expanded[6].linkedBoxes.length, 1);
    assert.equal(expanded[6].linkedBoxes[0].printedMeasure, 0);
    assert.equal(expanded[9].linkedBoxes[0].printedMeasure, 8);

    // Verify x2time in stripped-synpdf.js: clicking m.0 seeks pass 1 (mix 0), Shift-click seeks pass 2 (mix 6);
    // clicking m.8 (linkedBox of mix 9) seeks mix 9 (never mix 3!).
    const source = read('stripped-synpdf.js');
    const start = source.indexOf('Wijzer$$module$synpdf.prototype.x2time = function');
    const end = source.indexOf('\n};', start) + 3;
    const times = Array.from({ length: 14 }, (_, mix) => ({ t: mix * 3, mix }));
    const seeks = [];
    const c = vm.createContext({
        SynpdfPartJumps: jumps,
        Wijzer$$module$synpdf: function () {},
        deMaten$$module$synpdf: expanded,
        deTijden$$module$synpdf: times,
        opt$$module$synpdf: { synbox: false },
        pageLeftInNotation: () => 0,
        pageTopInNotation: () => 0,
        offset$$module$synpdf: 0,
        TOFF$$module$synpdf: 0.01,
        elmed$$module$synpdf: { getPlayerState: () => 1 },
        previewClickedMeasure: () => {},
        playPause2$$module$synpdf: (_playing, time) => seeks.push(time),
        window: {}
    });
    vm.runInContext(source.slice(start, end), c);
    const cursor = new c.Wijzer$$module$synpdf();
    cursor.x2time(50, 120, false, false);  // click m.0 -> pass 1 (mix 0, t=0)
    cursor.x2time(50, 120, false, true);   // Shift-click m.0 -> pass 2 (mix 6, t=18)
    cursor.x2time(850, 120, false, false); // click m.8 (linked half of [3,8]) -> mix 9 (t=27)
    cursor.x2time(350, 120, false, false); // click m.3 -> pass 1 (mix 3, t=9)
    cursor.x2time(350, 120, false, true);  // Shift-click m.3 -> pass 2 (mix 9, t=27)
    assert.deepEqual(seeks, [0.01, 18.01, 27.01, 9.01, 27.01]);
});

test('wrapped measures count once, including a jump spanning pages', () => {
    const metrics = [1000, page([[50,400,-950]]), page([[-50,400,600,950]])];
    jumps.save(metrics, [{ jmp: 3, dst: 1 }]);
    assert.deepEqual(jumps.inspect(metrics).order, [0,1,2,3,1,2,3]);
    assert.equal(countDetixValues(metrics), 8);
    assert.equal(jumps.inspect(metrics).segments.filter(segment => segment.printed === 1).length, 2);
});

test('structural edits invalidate marks while geometry adjustments and width changes keep them', () => {
    const metrics = fixture();
    jumps.save(metrics, [{ jmp: 7, dst: 4 }]);
    metrics[0] = 500;
    metrics[1].bxs[0] = metrics[1].bxs[0].map(x => x / 2);
    metrics[1].cxs[0].cs = [200,240];
    assert.equal(jumps.inspect(metrics).order.length, 16);
    metrics[1].bxs[0].splice(2, 0, 75);
    assert.throws(() => jumps.inspect(metrics), /Barlines changed/);
    assert.equal(countDetixValues(metrics), null);
});

test('opening a part with corrupted old jumps uses its printed boxes and permits new marks', () => {
    const metrics=fixture(),bars=JSON.stringify(metrics[1].bxs);
    metrics[1].partJumps={version:.9,jumps:[{jmp:6.3,dst:3.6}]};
    const boxes=Array.from({length:12},(_,printed)=>({x:printed*100,y:100,w:100,h:40}));
    assert.equal(jumps.expandBoxes(metrics,boxes),boxes);
    assert.equal(metrics[1].partJumps,undefined);
    assert.equal(JSON.stringify(metrics[1].bxs),bars);
    jumps.save(metrics,[{jmp:7,dst:4}]);
    assert.equal(jumps.expandBoxes(metrics,boxes).length,16);
});

test('setting aside invalid marks never hides incomplete page geometry or removes valid marks', () => {
    const metrics=fixture();jumps.save(metrics,[{jmp:7,dst:4}]);
    const saved=metrics[1].partJumps;
    jumps.forEditing(metrics);assert.equal(metrics[1].partJumps,saved);
    metrics.push(null);
    assert.throws(()=>jumps.forEditing(metrics),/Wait for all page metrics/);
    assert.equal(metrics[1].partJumps,saved);
});

test('database save normalization and JSON reload preserve jump indices and schema version at every width', () => {
    const php = read('phpfiles/metric-arr-functions.php');
    const conversion = php.slice(php.indexOf('function processMetricData('));
    for (const width of [500, 1000, 1500, 3000]) {
        const metrics = fixture();
        metrics[0] = width;
        metrics[1].bxs[0] = metrics[1].bxs[0].map(x => x * width / 1000);
        jumps.save(metrics, [{ jmp: 7, dst: 4 }]);
        const stored = JSON.parse(execFileSync('php', ['-r', conversion + '\necho processMetricData(stream_get_contents(STDIN));'],
            { input: JSON.stringify(metrics), encoding: 'utf8' }));
        assert.deepEqual(stored[1].partJumps, metrics[1].partJumps);
        assert.equal(jumps.inspect(stored).order.length, 16);
    }
});

test('the live save endpoint preserves jumps at viewer widths that previously scaled their indices', () => {
    const php = read('update_monkeywrench_metric_arr.php');
    const conversion = php.slice(php.indexOf('function normalizeMetricDataForStorage('), php.indexOf('\ntry {'));
    for (const width of [500, 1096, 1500, 3000]) {
        const metrics = fixture();
        metrics[0] = width;
        metrics[1].bxs[0] = metrics[1].bxs[0].map(x => x * width / 1000);
        jumps.save(metrics, [{jmp:7,dst:4}]);
        const saved = JSON.parse(execFileSync('php', ['-r', conversion + '\necho normalizeMetricDataForStorage(stream_get_contents(STDIN));'],
            { input: JSON.stringify(metrics), encoding: 'utf8' }));
        assert.deepEqual(saved[1].partJumps, metrics[1].partJumps);
        assert.equal(jumps.inspect(saved).order.length, 16);
        assert.deepEqual(saved[1].bxs, fixture()[1].bxs);
    }
});

test('live edits before and inside a repeated passage retain the original boundary anchors', () => {
    const before = fixture();
    jumps.save(before, [{jmp:7,dst:4}]);
    const after = structuredClone(before);
    after[1].bxs[0].splice(2,0,150);
    jumps.rebase(before,after);
    assert.deepEqual(after[1].partJumps.jumps,[{jmp:8,dst:5}]);
    assert.equal(jumps.inspect(after).added,4);
    const split = structuredClone(after);
    split[1].bxs[0].splice(7,0,550);
    jumps.rebase(after,split);
    assert.deepEqual(split[1].partJumps.jumps,[{jmp:9,dst:5}]);
    assert.equal(jumps.inspect(split).added,5);
});

test('geometry-only edits preserve exact indices and deleting a Jump / Repeat boundary is rejected', () => {
    const before = fixture();
    jumps.save(before, [{jmp:7,dst:4}]);
    const after = structuredClone(before);
    after[1].cxs[0].cs = [110,150];
    jumps.rebase(before,after);
    assert.deepEqual(after[1].partJumps,before[1].partJumps);
    for (const index of [4,8]) {
        const removed = structuredClone(before);
        removed[1].bxs[0].splice(index,1);
        assert.throws(()=>jumps.rebase(before,removed),/preserve your jumps/);
    }
});

function dummyHarness(file) {
    const source = read(file), start = source.indexOf('function addDummySys$$module$synpdf(');
    const end = source.indexOf('\n}', start) + 2;
    const metrics = fixture();
    jumps.save(metrics, [{ jmp: 7, dst: 4 }]);
    const times = Array.from({length:17}, (_, mix) => ({ t: mix * 3, mix }));
    const boxes = Array.from({length:12}, (_, i) => ({x:i*100,y:100,w:100,h:40,page:1,linkedBoxes:[{x:i*100,y:150,w:20,h:40,page:1}]}));
    const context = vm.createContext({
        SynpdfPartJumps: jumps, deMetriek$$module$synpdf: metrics, deMaten$$module$synpdf: boxes,
        Cs$$module$synpdf: metrics[1].cxs.slice(), deTijden$$module$synpdf: times,
        msc_wz$$module$synpdf: { setTmargin() {} }, bottomSpace$$module$synpdf: 0,
        opt$$module$synpdf: { synbox:false }, startSyncOnLoad$$module$synpdf:false,
        $: () => ({ toggle() {}, append() {} })
    });
    vm.runInContext(source.slice(start,end), context);
    context.addDummySys$$module$synpdf();
    return {context,times,boxes,source};
}

for (const file of ['stripped-synpdf.js', 'synpdf_182/editmode/synpdf-full-yubsync2.js']) {
    test(`${file} expands real player boxes and preserves independent recording timestamps`, () => {
        const {context,times,boxes} = dummyHarness(file);
        const expanded = context.deMaten$$module$synpdf;
        assert.equal(expanded.length, 17);
        assert.equal(expanded[8].printedMeasure, 4);
        assert.equal(expanded[8].x, boxes[4].x);
        assert.notEqual(expanded[8], expanded[4]);
        expanded[8].linkedBoxes[0].x += 20;
        assert.equal(expanded[4].linkedBoxes[0].x, boxes[4].linkedBoxes[0].x);
        assert.equal(context.deTijden$$module$synpdf, times);
        assert.equal(times[4].t, 12);
        assert.equal(times[8].t, 24);
        assert.equal(times[12].t, 36);
        assert.equal(times[16].mix, 16);
        assert(jumps.samePrintedMeasure(expanded, 4, 8));
        assert(!jumps.samePrintedMeasure(expanded, 8, 12));
    });
}

test('click and Shift-click select the first and last appearance of the printed measure', () => {
    const {context:c,source} = dummyHarness('stripped-synpdf.js');
    const start = source.indexOf('Wijzer$$module$synpdf.prototype.x2time = function');
    const end = source.indexOf('\n};',start)+3;
    c.Wijzer$$module$synpdf = function() {};
    c.pageLeftInNotation = () => 0;
    c.pageTopInNotation = () => 0;
    c.offset$$module$synpdf = 0;
    c.TOFF$$module$synpdf = .01;
    c.elmed$$module$synpdf = {getPlayerState:()=>1};
    c.previewClickedMeasure = () => {};
    const seeks = [];
    c.playPause2$$module$synpdf = (_playing,time) => seeks.push(time);
    c.window = {};
    vm.runInContext(source.slice(start,end),c);
    const cursor = new c.Wijzer$$module$synpdf();
    cursor.x2time(450,120,false,false);
    cursor.x2time(450,120,false,true);
    assert.deepEqual(seeks,[12.01,24.01]);
    assert.equal(c.currentMeasureIndex,8);
});

test('scans validate boundaries even when the measure count stays the same', () => {
    const metrics = [1000, page([[0, 100, 200]]), page([[0, 100, 200]])];
    jumps.save(metrics, [{ jmp: 2, dst: 1 }]);
    const before = JSON.stringify(metrics);
    for (const bars of [[0, 200], [0, 130, 200]]) {
        assert.throws(() => jumps.applyDetectedPages(metrics, [
            [1, page([[0, 50, 100, 200]])], [2, page([bars])]
        ]), /boundary/);
        assert.equal(JSON.stringify(metrics), before);
    }
    jumps.applyDetectedPages(metrics, [[1, page([[0, 50, 100, 200]])]]);
    assert.deepEqual(jumps.inspect(metrics).jumps, [{ jmp: 3, dst: 2 }]);
});

test('movement starts use printed anchors, rebase with barlines, and map to the first playback pass', () => {
    const m = fixture(), bounds = () => ({ top: 100, bottom: 140 });
    const toggle = x => jumps.toggleMovementAt(m, 1, x, 120, bounds);
    assert.ok(toggle(800));
    assert.ok(toggle(430));
    assert.deepEqual(jumps.inspect(m).movementStarts, [4, 8]);
    assert.equal(countDetixValues(m), 13);
    assert.equal(jumps.hasValidJumps(m), false);
    jumps.save(m, [{ jmp: 7, dst: 4 }]);
    assert.deepEqual(m[1].partJumps.movementMixes, [4, 12]);
    const shifted = structuredClone(m);
    shifted[1].bxs[0].splice(1, 0, 50);
    jumps.rebase(m, shifted);
    assert.deepEqual(shifted[1].partJumps.movementStarts, [5, 9]);
    assert.deepEqual(shifted[1].partJumps.movementMixes, [5, 13]);
    jumps.save(m, []);
    const missing = structuredClone(m);
    missing[1].bxs[0].splice(4, 1);
    assert.throws(() => jumps.rebase(m, missing), /movement start/);
    toggle(850); toggle(450);
    assert.equal(m[1].partJumps, undefined);
});

test('movement on the continuation belongs to the start of the wrapped measure', () => {
    const m = [1000,page([[100,300,-700]]),page([[-50,500,800]])];
    jumps.toggleMovementAt(m,2,100,120,()=>({top:100,bottom:140}));
    const [label] = jumps.movementLabels(jumps.inspect(m));
    assert.deepEqual([label.page,label.bar,label.text],[1,1,'M1']);
});

test('named movements preserve creation order, keep sorted movementStarts, rebase names, and compute mixes across jumps', () => {
    const m = fixture();
    // Create out of PDF order: m.8 ("II. Andante"), m.0 ("I. Allegro"), m.4 (unnamed), m.10 ("IV. Finale").
    jumps.setMovement(m, 8, '  II. Andante  ');
    jumps.setMovement(m, 0, 'I. Allegro');
    jumps.setMovement(m, 4, '');
    jumps.setMovement(m, 10, 'IV. Finale');

    // movementStarts stays sorted ascending for DTW compatibility.
    assert.deepEqual(m[1].partJumps.movementStarts, [0, 4, 8, 10]);
    // movements keeps creation order, omitting empty name.
    assert.deepEqual(m[1].partJumps.movements, [
        { start: 8, name: 'II. Andante' },
        { start: 0, name: 'I. Allegro' },
        { start: 4 },
        { start: 10, name: 'IV. Finale' }
    ]);
    // Only named movements appear in sidebar links, in creation order.
    assert.deepEqual(jumps.movementLinks(m), [
        { start: 8, mix: 8, name: 'II. Andante' },
        { start: 0, mix: 0, name: 'I. Allegro' },
        { start: 10, mix: 10, name: 'IV. Finale' }
    ]);
    assert.deepEqual(jumps.movementBoundaries(m), [0, 4, 8, 10]);

    // Later naming the previously-unnamed m.4 preserves its creation slot (#3).
    jumps.setMovement(m, 4, 'III. Scherzo');
    assert.deepEqual(jumps.movementLinks(m).map(x => x.name), ['II. Andante', 'I. Allegro', 'III. Scherzo', 'IV. Finale']);
    assert.deepEqual(jumps.movementLabels(jumps.inspect(m)).map(l => l.text), [
        'M1: II. Andante', 'M2: I. Allegro', 'M3: III. Scherzo', 'M4: IV. Finale'
    ]);

    // Adding a repeat jump computes movementMixes and mix on each movement entry without losing names or order.
    jumps.save(m, [{ jmp: 7, dst: 4 }]); // order: 0,1,2,3, 4,5,6,7, 4,5,6,7, 8,9,10,11
    assert.deepEqual(m[1].partJumps.movementMixes, [0, 4, 12, 14]);
    assert.deepEqual(jumps.movementLinks(m), [
        { start: 8, mix: 12, name: 'II. Andante' },
        { start: 0, mix: 0, name: 'I. Allegro' },
        { start: 4, mix: 4, name: 'III. Scherzo' },
        { start: 10, mix: 14, name: 'IV. Finale' }
    ]);
    assert.deepEqual(m[1].partJumps.movements, [
        { start: 8, name: 'II. Andante', mix: 12 },
        { start: 0, name: 'I. Allegro', mix: 0 },
        { start: 4, name: 'III. Scherzo', mix: 4 },
        { start: 10, name: 'IV. Finale', mix: 14 }
    ]);

    // Rebasing across an added barline shifts starts & mixes while preserving creation order and names.
    const shifted = structuredClone(m);
    shifted[1].bxs[0].splice(1, 0, 50); // splits m.0 -> adds 1 bar before m.4/8/10
    jumps.rebase(m, shifted);
    assert.deepEqual(shifted[1].partJumps.movementStarts, [0, 5, 9, 11]);
    assert.deepEqual(jumps.movementLinks(shifted), [
        { start: 9, mix: 13, name: 'II. Andante' },
        { start: 0, mix: 0, name: 'I. Allegro' },
        { start: 5, mix: 5, name: 'III. Scherzo' },
        { start: 11, mix: 15, name: 'IV. Finale' }
    ]);

    // PHP save normalization in both endpoints preserves movements verbatim at any viewer width.
    const livePhp = read('update_monkeywrench_metric_arr.php');
    const liveFn = livePhp.slice(livePhp.indexOf('function normalizeMetricDataForStorage('), livePhp.indexOf('\ntry {'));
    const editPhp = read('phpfiles/metric-arr-functions.php');
    const editFn = editPhp.slice(editPhp.indexOf('function processMetricData('));
    const wide = structuredClone(shifted);
    wide[0] = 1500;
    wide[1].bxs[0] = wide[1].bxs[0].map(x => x * 1.5);
    for (const [fn, call] of [[liveFn, 'normalizeMetricDataForStorage'], [editFn, 'processMetricData']]) {
        const stored = JSON.parse(execFileSync('php', ['-r', fn + `\necho ${call}(stream_get_contents(STDIN));`],
            { input: JSON.stringify(wide), encoding: 'utf8' }));
        assert.deepEqual(stored[1].partJumps, wide[1].partJumps);
        assert.deepEqual(jumps.movementLinks(stored), jumps.movementLinks(shifted));
    }

    // Removing a movement removes it from both lists.
    assert.equal(jumps.removeMovement(m, 4), true);
    assert.equal(jumps.removeMovement(m, 4), false);
    assert.deepEqual(m[1].partJumps.movementStarts, [0, 8, 10]);
    assert.deepEqual(jumps.movementLinks(m).map(x => x.name), ['II. Andante', 'I. Allegro', 'IV. Finale']);
});

test('legacy unnamed movementStarts parts return no sidebar links and can be named in place', () => {
    const m = fixture();
    const shape = jumps.layout(m).shape;
    m[1].partJumps = { version: 2, shape, jumps: [], movementStarts: [0, 4, 8] };
    assert.deepEqual(jumps.movementLinks(m), []);
    assert.deepEqual(jumps.movementLabels(jumps.inspect(m)).map(l => l.text), ['M1', 'M2', 'M3']);
    jumps.setMovement(m, 4, 'II. Adagio');
    assert.deepEqual(jumps.movementLinks(m), [{ start: 4, mix: 4, name: 'II. Adagio' }]);
    assert.deepEqual(jumps.movementLabels(jumps.inspect(m)).map(l => l.text), ['M1', 'M2: II. Adagio', 'M3']);
});
