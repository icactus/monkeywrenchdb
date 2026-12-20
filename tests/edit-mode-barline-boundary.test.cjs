const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const folder = path.join(__dirname, '../synpdf_182/editmode');
const tools = fs.readFileSync(path.join(folder, 'edit-mode-tools.js'), 'utf8');
const core = fs.readFileSync(path.join(folder, 'synpdf-edit-mode.js'), 'utf8');
const {findNarrowMeasures} = require(path.join(folder, 'part-count-check.js'));
function definition(source, name) {
    const start = source.indexOf('function ' + name + '(');
    assert(start >= 0, name);
    return source.slice(start, source.indexOf('\n}', start) + 2);
}
function harness(scale = 1) {
    const c = vm.createContext({deMaten$$module$synpdf: [], deTijden$$module$synpdf: [],
        deMetriek$$module$synpdf: [1000], getPdfViewScale$$module$synpdf: () => scale});
    vm.runInContext(definition(tools, 'normalizeDetectedSystemBarlines'), c);
    vm.runInContext(definition(core, 'knip$$module$synpdf'), c);
    vm.runInContext(definition(core, 'markNarrowMeasure$$module$synpdf'), c);
    return c;
}
const staff = (factor = 1) => ({cs: [100,108,116,124,132].map(y => y * factor), xs: {x1: 106 * factor, x2: 916 * factor}});
const plain = value => JSON.parse(JSON.stringify(value));

test('a detected end stroke and the saved system endpoint form one boundary, not a phantom measure', () => {
    const c = harness(), system = staff();
    const detected = [106,200,915,916];
    c.knip$$module$synpdf({}, {cxs: [system], bxs: [detected]}, 0);
    assert.equal(c.deMaten$$module$synpdf.at(-1).w, 1, 'Reproduce the reported invisible interval');
    c.deMaten$$module$synpdf = []; c.deTijden$$module$synpdf = [];
    const bars = c.normalizeDetectedSystemBarlines(system, detected, [106,916]);
    assert.deepEqual(plain(bars), [106,200,916]);
    c.knip$$module$synpdf({}, {cxs: [system], bxs: [bars]}, 0);
    assert.equal(c.deMaten$$module$synpdf.length, 2);
    assert(c.deMaten$$module$synpdf.every(box => box.w > 3));
});

function staffWithCourtesyTimeSignature({ closed = false, staggered = false, lastBar = 550, staffContinues = false } = {}) {
    const width = 640, height = 185;
    const pixelData = new Uint8ClampedArray(width * height * 4).fill(255);
    const xs = { x1: 40, x2: 580 };
    const cs = [70, 80, 90, 100, 110];
    const ink = (x, y) => pixelData.set([0, 0, 0, 255], (y * width + x) * 4);
    const edge = xs.x2 + (staffContinues ? 30 : 0);
    for (const y of cs) for (let x = xs.x1; x <= edge; x++) ink(x, y);
    const strokes = lastBar === 550 ? [546, 550] : [lastBar];
    if (closed) strokes.push(580);
    for (const x of strokes) {
        for (let y = cs[0]; y <= cs.at(-1); y++) ink(x, y);
    }
    for (let x = 562; x <= 570; x++) {
        for (let y = 73; y <= 84; y++) ink(x, y);
        if (lastBar === 550) {
            for (let y = 97; y <= 108; y++) ink(x + (staggered ? 9 : 0), y);
        }
    }
    return { system: { xs, cs }, image: { pixelData, stride: width * 4, width } };
}

test('the printed close before a courtesy time signature ends the last measure', () => {
    const c = harness();
    c.BarlineDetectV2 = require('../synpdf_182/editmode/barline-detect-v2.js');
    const { system, image } = staffWithCourtesyTimeSignature();
    const bars = c.normalizeDetectedSystemBarlines(system, [40, 210, 550], [40, 580], image);
    assert.deepEqual(plain(bars), [40, 210, 550]);
    assert.equal(system.xs.x2, 580);
    assert.deepEqual(plain(c.normalizeDetectedSystemBarlines(system, [40, 210], [40, 580], image)), [40, 210, 546]);
    assert.deepEqual(plain(c.normalizeDetectedSystemBarlines(system, [40, 210, 550], [40, -580], image)), [40, 210, 550, -580]);
    const closed = staffWithCourtesyTimeSignature({ closed: true });
    assert.deepEqual(plain(c.normalizeDetectedSystemBarlines(closed.system, [40, 210, 550], [40, 580], closed.image)),
        [40, 210, 550, 580]);
});

test('an open edge does not require a particular glyph after a nearby printed barline', () => {
    const c = harness();
    c.BarlineDetectV2 = require('../synpdf_182/editmode/barline-detect-v2.js');
    const staggered = staffWithCourtesyTimeSignature({ staggered: true });
    assert.deepEqual(plain(c.normalizeDetectedSystemBarlines(staggered.system, [40, 210, 550, 578], [40, 580], staggered.image)),
        [40, 210, 550]);

    const open = staffWithCourtesyTimeSignature({ lastBar: 510 });
    assert.deepEqual(plain(c.normalizeDetectedSystemBarlines(open.system, [40, 510], [40, 580], open.image)), [40, 510]);
    assert.equal(open.system.xs.x2, 580, 'Keep the physical edge available for manual split marking');
    assert.deepEqual(plain(c.normalizeDetectedSystemBarlines(open.system, [-40, 510], [-40, -580], open.image)),
        [-40, 510, -580]);
    assert.deepEqual(plain(c.normalizeDetectedSystemBarlines(open.system, [40, 510], [40, 540], open.image)),
        [40, 510, 540]);
});

test('a distant last detection or an early staff scan does not remove the final measure', () => {
    const c = harness();
    c.BarlineDetectV2 = require('../synpdf_182/editmode/barline-detect-v2.js');
    for (const variant of [{ lastBar: 430 }, { lastBar: 510, staffContinues: true }]) {
        const { system, image } = staffWithCourtesyTimeSignature(variant);
        const bars = [40, variant.lastBar, 580];
        assert.deepEqual(plain(c.normalizeDetectedSystemBarlines(system, bars, [40, 580], image)), bars);
    }
});

test('a courtesy key signature with no time signature still trims the open end to the printed close', () => {
    const detector = require('../synpdf_182/editmode/barline-detect-v2.js');
    const width = 640, height = 185;
    const pixelData = new Uint8ClampedArray(width * height * 4).fill(255);
    const cs = [70, 80, 90, 100, 110];
    const ink = (x, y) => pixelData.set([0, 0, 0, 255], (y * width + x) * 4);
    const xs = { x1: 40, x2: 580 };
    for (const y of cs) for (let x = xs.x1; x <= xs.x2; x++) ink(x, y);
    for (const x of [510, 514]) for (let y = cs[0]; y <= cs.at(-1); y++) ink(x, y);
    // Courtesy key signature: thick accidentals spanning several columns, ending short of x2
    for (let x = 530; x <= 568; x++) for (let y = 66; y <= 114; y += 1) if ((x % 6) < 4 && ((y - 66) % 16) < 12) ink(x, y);
    const system = { xs, cs };
    const bars = [40, 300, 514, 580];
    const res = detector.findOpenStaffEndBoundary(system, bars, pixelData, width * 4, width);
    assert.ok(res !== null && Math.abs(res - 514) <= 4, `expected trim to the printed close near 514, got ${res}`);

    // A real closing barline at x2 must never be treated as open
    for (let y = cs[0]; y <= cs.at(-1); y++) ink(580, y);
    assert.equal(detector.findOpenStaffEndBoundary(system, bars, pixelData, width * 4, width), null);
});

test('a long 13-spatium open courtesy key signature trims to its printed double barline', () => {
    const detector = require('../synpdf_182/editmode/barline-detect-v2.js');
    const width = 640, height = 185;
    const pixelData = new Uint8ClampedArray(width * height * 4).fill(255);
    const cs = [70, 80, 90, 100, 110];
    const ink = (x, y) => pixelData.set([0, 0, 0, 255], (y * width + x) * 4);
    const xs = { x1: 40, x2: 580 };
    for (const y of cs) for (let x = xs.x1; x <= xs.x2; x++) ink(x, y);
    // Double barline 13.2 spatiums (132 px) before open right edge x2=580
    for (const x of [444, 448]) for (let y = cs[0]; y <= cs.at(-1); y++) ink(x, y);
    // 8 courtesy accidentals spanning x=460..568
    for (let a = 0; a < 8; a++) {
        const ax = 460 + a * 14;
        for (let y = 72; y <= 106; y++) ink(ax, y);
    }
    const system = { xs, cs };
    const res = detector.findOpenStaffEndBoundary(system, [40, 240, 448, 580], pixelData, width * 4, width);
    assert.ok(res !== null && Math.abs(res - 448) <= 4, `expected trim to double bar near 448, got ${res}`);

    // Closing barline at x2 still prevents trimming
    for (let y = cs[0]; y <= cs.at(-1); y++) ink(580, y);
    assert.equal(detector.findOpenStaffEndBoundary(system, [40, 240, 448, 580], pixelData, width * 4, width), null);
});

function staffWithLeftBracket({
    bracketKind = 'square',
    gapPx = 22,
    faded = false,
    tiltedBar = false,
    speckle = false,
    noBracket = false,
    narrowFirstBar = null
} = {}) {
    const width = 640, height = 185;
    const pixelData = new Uint8ClampedArray(width * height * 4).fill(255);
    const cs = [70, 80, 90, 100, 110];
    const ink = (x, y) => {
        if (x >= 0 && x < width && y >= 0 && y < height) {
            pixelData.set([0, 0, 0, 255], (y * width + x) * 4);
        }
    };
    const x1 = 40;
    const x2 = 580;
    const staffStart = noBracket ? x1 : x1 + gapPx;
    for (const y of cs) {
        for (let x = staffStart; x <= x2; x++) {
            // Simulate a faded/low-quality left edge: 2 of 5 lines drop out in the opening 40px
            if (faded && x < staffStart + 40 && (y === cs[1] || y === cs[3])) continue;
            if (faded && (x % 7 === 0)) continue;
            ink(x, y);
        }
    }
    // Printed opening barline at staffStart (optionally tilted/slightly broken)
    for (let y = cs[0]; y <= cs.at(-1); y++) {
        if (faded && (y % 5 === 0)) continue;
        const bx = tiltedBar && y > cs[2] ? staffStart + 1 : staffStart;
        ink(bx, y);
    }
    // Closing right barline
    for (let y = cs[0]; y <= cs.at(-1); y++) ink(x2, y);
    // Optional narrow opening measure barline inside real staff
    if (narrowFirstBar !== null) {
        for (let y = cs[0]; y <= cs.at(-1); y++) ink(narrowFirstBar, y);
    }
    if (!noBracket) {
        if (bracketKind === 'square') {
            for (let bx = x1; bx <= x1 + 4; bx++) {
                for (let y = cs[0] - 6; y <= cs.at(-1) + 6; y++) ink(bx, y);
            }
            for (let hx = x1; hx <= x1 + 10; hx++) {
                ink(hx, cs[0] - 6);
                ink(hx, cs.at(-1) + 6);
            }
        } else if (bracketKind === 'brace') {
            // Curly brace curving near x1..x1+10, leaving clean gap before staffStart
            for (let y = cs[0]; y <= cs.at(-1); y++) {
                const t = (y - cs[0]) / (cs.at(-1) - cs[0]);
                const bx = Math.round(x1 + 8 * Math.sin(Math.PI * t));
                ink(bx, y);
                ink(bx + 1, y);
            }
        }
        if (speckle) {
            ink(x1 + Math.floor(gapPx / 2), cs[2]);
        }
    }
    return { system: { xs: { x1, x2 }, cs }, image: { pixelData, stride: width * 4, width }, staffStart };
}

test('outer square bracket or curly brace left of staff snaps bars[0] to real opening barline even on faded scans', () => {
    const c = harness();
    c.BarlineDetectV2 = require('../synpdf_182/editmode/barline-detect-v2.js');

    const sq = staffWithLeftBracket({ bracketKind: 'square', gapPx: 22 });
    const barsSq = c.normalizeDetectedSystemBarlines(sq.system, [40, sq.staffStart, 260, 580], [40, 580], sq.image);
    assert.deepEqual(plain(barsSq), [sq.staffStart, 260, 580]);
    // Preserves signed left continuation or previously user-shifted left boundary
    assert.deepEqual(plain(c.normalizeDetectedSystemBarlines(sq.system, [40, sq.staffStart, 260], [-40, 580], sq.image)),
        [-40, sq.staffStart, 260, 580]);
    assert.deepEqual(plain(c.normalizeDetectedSystemBarlines(sq.system, [40, 260], [50, 580], sq.image)),
        [50, 260, 580]);

    const fadedBrace = staffWithLeftBracket({ bracketKind: 'brace', gapPx: 24, faded: true, tiltedBar: true, speckle: true });
    const barsBrace = c.normalizeDetectedSystemBarlines(
        fadedBrace.system, [40, fadedBrace.staffStart, 300, 580], [40, 580], fadedBrace.image
    );
    assert.ok(Math.abs(barsBrace[0] - fadedBrace.staffStart) <= 1, `expected left snap near ${fadedBrace.staffStart}, got ${barsBrace[0]}`);
    assert.equal(barsBrace.length, 3, 'redetected left barline must be absorbed into bars[0]');
});

test('real opening barlines without brackets are never clipped, even on faded scans or narrow first measures', () => {
    const detector = require('../synpdf_182/editmode/barline-detect-v2.js');
    for (const opts of [
        { noBracket: true },
        { noBracket: true, faded: true },
        { noBracket: true, narrowFirstBar: 62 },
        { noBracket: true, faded: true, narrowFirstBar: 62 }
    ]) {
        const { system, image } = staffWithLeftBracket(opts);
        assert.equal(detector.findLeftStaffStartBoundary(system, image.pixelData, image.stride, image.width), null);
    }
});

test('divisi left bracket trim snaps group bars[0] when one member bridged onto bracket', () => {
    const c = harness();
    c.BarlineDetectV2 = require('../synpdf_182/editmode/barline-detect-v2.js');
    const width = 640, height = 280;
    const pixelData = new Uint8ClampedArray(width * height * 4).fill(255);
    const ink = (x, y) => pixelData.set([0, 0, 0, 255], (y * width + x) * 4);
    const cs1 = [60, 70, 80, 90, 100];
    const cs2 = [160, 170, 180, 190, 200];
    const bracketX = 40, staffStart = 64, x2 = 580;
    // Outer square bracket spanning both staves
    for (let bx = bracketX; bx <= bracketX + 4; bx++) {
        for (let y = cs1[0] - 6; y <= cs2.at(-1) + 6; y++) ink(bx, y);
    }
    // Both staves start at staffStart=64 with real left barline
    for (const cs of [cs1, cs2]) {
        for (const y of cs) for (let x = staffStart; x <= x2; x++) ink(x, y);
    }
    for (let y = cs1[0]; y <= cs2.at(-1); y++) {
        ink(staffStart, y);
        ink(x2, y);
    }
    const system = {
        xs: { x1: bracketX, x2 },
        cs: [cs1[0], cs2.at(-1)],
        autoDivisi: {
            staves: [
                { xs: { x1: bracketX, x2 }, cs: cs1 },
                { xs: { x1: staffStart, x2 }, cs: cs2 }
            ]
        }
    };
    const image = { pixelData, stride: width * 4, width };
    const bars = c.normalizeDetectedSystemBarlines(system, [bracketX, staffStart, 300, x2], [bracketX, x2], image);
    assert.deepEqual(plain(bars), [staffStart, 300, x2]);

    // A heavy brace extends into the search area and printed lines project
    // slightly beyond the bar. The continuous opening stroke resolves both.
    for (let y=60; y<=200; y++) {
        const x = Math.round(44 + 3*Math.sin((y-60)*Math.PI/70));
        for (let dx=0; dx<4; dx++) ink(x+dx,y);
    }
    for (const y of cs1.concat(cs2)) {
        ink(staffStart-1,y);
        ink(staffStart-2,y);
    }
    const start = () => c.BarlineDetectV2.findLeftStaffStartBoundary(system, pixelData, image.stride, width);
    assert.equal(start(), staffStart);
    for (let y=101; y<160; y++) {
        const offset = y*image.stride + 4*staffStart;
        pixelData.fill(255,offset,offset+4);
    }
    assert.equal(start(),null,'two isolated strokes cannot justify the relaxed margin');
    for (let y=101; y<160; y++) ink(staffStart,y);
    for (const y of cs1.concat(cs2)) for (let x=bracketX; x<staffStart; x++) ink(x,y);
    assert.equal(start(),null,'preserve a genuine narrow first measure');
});

test('a verified printed right bar and its open staff edge yield separate training labels', () => {
    const detector = require('../synpdf_182/editmode/barline-detect-v2.js');
    const { system, image } = staffWithCourtesyTimeSignature();
    const examples = detector.rightEndpointTrainingCandidates(system, 550, image.pixelData, image.stride, image.width);
    assert.deepEqual(examples.map(row => [row.crop.xCol, row.trainingLabel]), [[550, 1], [580, 0]]);
    assert.deepEqual(detector.rightEndpointTrainingCandidates(system, 580, image.pixelData, image.stride, image.width), []);
});

test('fresh CNN preparation retains the measured staff edge when the legacy barline scan stops early', () => {
    const c = harness(), system = {cs: [844,860,877,893,910], xs: {x1: 93,x2: 1907}};
    c.opt$$module$synpdf = {onestf: 0,seln: 0};
    c.deMetriek$$module$synpdf = [2000, {partJumps: [{from: 3,to: 1}]}];
    c.getCurrentPageCanvas = () => ({});
    c.countPix$$module$synpdf = () => assert.fail('Use the requested multiband scan');
    c.scanPageMetrics$$module$synpdf = () => ({cxs: [system],bxs: [[93,379,1698,1869]]});
    c.MetricStore = {setMetricData() {}};
    vm.runInContext(definition(tools, 'rebuildCurrentPageMetricData'), c);
    const page = c.rebuildCurrentPageMetricData(1, true, undefined, true);
    assert.deepEqual(plain(page.bxs[0]), [93,379,1698,1869,1907]);
    assert.equal(page.cxs[0].xs.x2, 1907);
    assert.deepEqual(plain(page.partJumps), [{from: 3,to: 1}]);
    assert.equal(c.opt$$module$synpdf.onestf, 0);
});

test('single-part CNN preparation checks gaps and skips specialist scores', () => {
    const c = harness();
    const image = { pixelData: new Uint8ClampedArray(4), stride: 4, width: 1 };
    const staffPage = { cxs: [staff()], bxs: [[106, 916]] };
    const recovered = [];
    c.opt$$module$synpdf = { onestf: 0, seln: 0 };
    c.deMetriek$$module$synpdf = [1000, {}];
    c.countPix$$module$synpdf = () => assert.fail('Use the requested multiband scan');
    c.scanPageMetrics$$module$synpdf = () => structuredClone(staffPage);
    c.recoverStavesInGaps = data => recovered.push(data);
    c.window = { SynpdfAutoBarlines: { exclusion: name => /-(39|50)(?:[.-]|$)|chamber score/i.test(name) } };
    vm.runInContext(definition(tools, 'rebuildCurrentPageMetricData'), c);

    for (const [name, pdf] of [['73-1', '73-1.pdf'], ['73-39', '73-39.pdf'], ['73-50', '73-50.pdf'], ['73-1', 'Chamber score.pdf']]) {
        c.scoreFnm$$module$synpdf = name;
        c.pdfFnm$$module$synpdf = pdf;
        c.rebuildCurrentPageMetricData(1, true, undefined, true, { pageImageData: image, skipBarlines: true, skipPersist: true });
    }
    assert.equal(recovered.length, 1);
});

test('boundary snapping scales with staff geometry and retains the canonical fractional endpoints', () => {
    for (const factor of [.5,1,2,3]) {
        const c = harness(), system = staff(factor);
        const left = 106.2 * factor, right = 916.2 * factor;
        const bars = c.normalizeDetectedSystemBarlines(system,
            [left - factor, left + factor, 300 * factor, right - factor, right + factor], [left,right]);
        assert.deepEqual(plain(bars), [left,300 * factor,right]);
    }
});

test('outside detections cannot extend a staff or steal its signed continuation boundaries', () => {
    const c = harness();
    assert.deepEqual(plain(c.normalizeDetectedSystemBarlines(staff(),
        [0,105,106,107,300,915,916,917,1000,NaN,Infinity], [-106,-916])), [-106,300,-916]);
});

test('real short measures away from the endpoint stroke remain intact', () => {
    const c = harness();
    assert.deepEqual(plain(c.normalizeDetectedSystemBarlines(staff(), [106,300,900,908,916], [106,916])), [106,300,900,908,916]);
});

test('divisi uses member staff spacing when snapping the joint system boundaries', () => {
    const c = harness(), system = {cs: [100,332], xs: {x1: 106,x2: 916}, autoDivisi: {staves: [staff(), {cs: [300,308,316,324,332]}]}};
    assert.deepEqual(plain(c.normalizeDetectedSystemBarlines(system, [106,300,910,915,916], [106,916])), [106,300,910,916]);
});

test('tiny saved measures are marked at a visible screen width without changing their musical geometry', () => {
    const c = harness(.5), box = {x: 915,y: 100,w: 1,h: 32,ytl: 100,ytr: 101,ybl: 132,ybr: 133};
    const before = JSON.stringify(box), styles = {}, attrs = {};
    const element = {attr(key,value) {attrs[key] = value; return this;}, css(value) {Object.assign(styles,value); return this;}};
    c.markNarrowMeasure$$module$synpdf(element, box);
    assert.equal(attrs['data-narrow-measure'], 'true');
    assert.equal(styles.width * .5, 8);
    assert.equal(styles.clipPath, 'none', 'A sloping one-pixel polygon must not clip away the warning');
    assert.equal(JSON.stringify(box), before);
    for (const measure of [{...box,w: 0},{...box,w: 0,split: true}]) {
        delete attrs['data-narrow-measure'];
        c.markNarrowMeasure$$module$synpdf(element, measure);
        assert.equal(attrs['data-narrow-measure'], 'true');
    }
});

test('the playback endpoint and intentional positive-width continuation segments are not flagged', () => {
    const c = harness(), element = {attr() {assert.fail('An intentional marker is not an error');}};
    c.markNarrowMeasure$$module$synpdf(element, {x: 916,w: 2,endMarker: true});
    c.markNarrowMeasure$$module$synpdf(element, {x: 915,w: 1,split: true});
    c.markNarrowMeasure$$module$synpdf(element, {x: 200,w: 80});
});

test('saved endpoint duplicates across pages are reported; valid continuations are retained', () => {
    const metrics = [1000, {bxs: [[106,200,915,916]]}, {bxs: [[100,400,927,928],[100,600,927,928]]}];
    assert.deepEqual(findNarrowMeasures(metrics), [
        {page: 1,system: 1,width: 1}, {page: 2,system: 1,width: 1}, {page: 2,system: 2,width: 1}
    ]);
    assert.equal(findNarrowMeasures([2000,{bxs: [[100,400,800,802]]}]).length, 1);
    assert.deepEqual(findNarrowMeasures([1000,{bxs: [[100,-101],[-101,102,500]]}]), []);
    assert.equal(findNarrowMeasures([1000,{bxs: [[100,-100]]}]).length, 1, 'A zero-width continuation is still invalid');
});
