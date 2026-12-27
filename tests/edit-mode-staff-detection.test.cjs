const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const staffSource = fs.readFileSync(path.join(__dirname, '../synpdf_182/editmode/synpdf-edit-mode.js'), 'utf8');
const toolsSource = fs.readFileSync(path.join(__dirname, '../synpdf_182/editmode/edit-mode-tools.js'), 'utf8');
const plain = value => JSON.parse(JSON.stringify(value));
const staffFunctions = staffSource.slice(staffSource.indexOf('function scanPageMetrics$$module$synpdf('), staffSource.indexOf('function countVsys$$module$synpdf('));

function scanner(width, band) {
    const pixels = new Uint8ClampedArray(width * 4 * 3).fill(255);
    // A black line with deliberately different green/blue/alpha values.
    for (let x = 0; x < width; x++) pixels.set([0, 30, 60, 255], (width + x) * 4);
    let profile;
    const context = vm.createContext({
        window: {}, opt$$module$synpdf: { eerst: 0, onestf: 1, staffScanBand: band },
        skipn$$module$synpdf: 0,
        drawRes$$module$synpdf: rows => { profile = rows; return []; },
        countVsys$$module$synpdf: rows => rows,
        findBarLines$$module$synpdf: () => []
    });
    vm.runInContext(staffFunctions, context);
    context.countPix$$module$synpdf({ width, height: 3, getContext: () => ({ getImageData: () => ({ data: pixels }) }) }, 0);
    return { context, profile };
}

test('all scan bands read whole RGBA pixels at odd and even render widths', () => {
    for (const width of [999, 1000, 1001, 1201]) {
        for (const band of [undefined, [0, .25], [.125, .375], [.1875, .4375], [.75, 1]]) {
            const { profile } = scanner(width, band);
            assert(profile.every(Number.isFinite), `${width}: ${band}`);
            assert.equal(profile[0], 255 / 4);
            assert.equal(profile[1], 30 / 4);
        }
    }
});

function documentHarness() {
    const checkbox = { checked: false };
    const reads = [];
    const context = vm.createContext({
        console, skipn$$module$synpdf: 0,
        $: () => ({
            prop: (name, value) => { if (name === 'checked') checkbox.checked = value; },
            css() {}, html() {}, text() {}
        }),
        initLoopRec$$module$synpdf() {},
        FileReader: class { readAsArrayBuffer(file) { reads.push(file); } }
    });
    const defaults = staffSource.slice(staffSource.indexOf('    opt_default$$module$synpdf = {'),
        staffSource.indexOf('    //advanced options for identifying measures//'));
    vm.runInContext('var ' + defaults.trim().replace(/,$/, ';'), context);
    vm.runInContext(staffSource.slice(staffSource.indexOf('function initPreload$$module$synpdf('),
        staffSource.indexOf('function initGlobals$$module$synpdf(')), context);
    vm.runInContext(staffSource.slice(staffSource.indexOf('function readLocalFile$$module$synpdf('),
        staffSource.indexOf('function readMedia$$module$synpdf(')), context);
    vm.runInContext(staffFunctions, context);
    context.initPreload$$module$synpdf();
    return { context, checkbox, reads };
}

test('fresh PDFs default to native 2000-pixel analysis at the existing display zoom', () => {
    const { context } = documentHarness();
    assert.equal(context.opt_default$$module$synpdf.fixwd, 2000);
    assert.equal(context.opt$$module$synpdf.fixwd, 2000);
    assert.equal(context.opt$$module$synpdf.pagewd, 2000);
    assert.equal(context.opt$$module$synpdf.viewZoom, .5);
    assert.deepEqual(plain(context.deMetriek$$module$synpdf), [2000]);
});

test('normal loading uses grouped discovery until single-staff mode is explicitly enabled', () => {
    const { context } = documentHarness();
    let selected;
    context.countPixMultiBands$$module$synpdf = () => { selected = 'multi'; return {}; };
    context.countPix$$module$synpdf = () => { selected = 'legacy'; return { cxs: [{}], bxs: [[]] }; };
    context.scanPageMetrics$$module$synpdf({}, 0, { analysis: {} });
    assert.equal(selected, 'legacy');
    context.opt$$module$synpdf.onestf = 1;
    context.scanPageMetrics$$module$synpdf({}, 0, { analysis: {} });
    assert.equal(selected, 'multi');
});

test('single-staff processing cannot mutate the defaults for the next initialization', () => {
    const { context } = documentHarness();
    context.opt$$module$synpdf.onestf = 1;
    context.adv_parms$$module$synpdf[4] = { onestf: 1 };
    context.initPreload$$module$synpdf();
    assert.equal(context.opt_default$$module$synpdf.onestf, 0);
    assert.equal(context.opt$$module$synpdf.onestf, 0);
    assert.notEqual(context.opt$$module$synpdf, context.opt_default$$module$synpdf);
    assert.deepEqual(plain(context.adv_parms$$module$synpdf), {});
});

test('opening a new full score after CNN processing resets single-staff mode and saved page options', () => {
    const { context, checkbox, reads } = documentHarness();
    context.opt$$module$synpdf.onestf = 1;
    context.opt$$module$synpdf.fixwd = 1200;
    context.adv_parms$$module$synpdf[4] = { onestf: 1 };
    checkbox.checked = true;
    const file = { name: 'full-score.pdf' };
    context.readLocalFile$$module$synpdf(file);
    assert.equal(context.opt$$module$synpdf.onestf, 0);
    assert.equal(checkbox.checked, false);
    assert.deepEqual(plain(context.adv_parms$$module$synpdf), {});
    assert.equal(context.opt$$module$synpdf.fixwd, 1200);
    assert.deepEqual(reads, [file]);
});

test('first-quarter selection retains a real short staff and restores scan options', () => {
    const { context } = scanner(1000);
    const short = { cs: [100, 105, 110, 115, 120], xs: { x1: 45, x2: 256 } };
    const full = { cs: [200, 208, 216, 224, 232], xs: { x1: 45, x2: 960 } };
    context.opt$$module$synpdf = { eerst: 1, onestf: 1, skipn: 0, staffScanBand: undefined };
    context.skipn$$module$synpdf = 3;
    context.runStaffScanPass$$module$synpdf = (_image, band) => ({
        cxs: band[0] === 0 ? [short, full] : [full], bxs: band[0] === 0 ? [[45, 256], [45, 960]] : [[45, 960]]
    });
    const image = { width: 1000, height: 1, getContext: () => ({ getImageData: () => ({ data: new Uint8ClampedArray(4000) }) }) };
    const result = context.countPixMultiBands$$module$synpdf(image, 0);
    assert.deepEqual(plain(result.cxs), [short, full]);
    assert.deepEqual(plain(result.bxs), [[45, 256], [45, 960]]);
    assert.equal(context.opt$$module$synpdf.eerst, 1);
    assert.equal(context.opt$$module$synpdf.staffScanBand, undefined);
    assert.equal(context.skipn$$module$synpdf, 3);
});

test('multi-band discovery reads pixels once per scan and refreshes them for the next scan', () => {
    const { context } = scanner(1000);
    let reads = 0;
    const analyses = [];
    const image = { width: 1000, height: 3, getContext: () => ({ getImageData: () => {
        reads++;
        return { data: new Uint8ClampedArray(12000).fill(reads) };
    } }) };
    context.drawRes$$module$synpdf = (_rows, _width, _height, _pixels, analysis) => {
        analyses.push(analysis);
        return [];
    };
    context.countPixMultiBands$$module$synpdf(image, 0);
    assert.equal(reads, 1);
    assert.equal(analyses.length, 7);
    assert(analyses.every(a => a === analyses[0]));
    assert.equal(analyses[0].rgbSums[0], 3);
    context.countPixMultiBands$$module$synpdf(image, 0);
    assert.equal(reads, 2);
    assert.equal(analyses.length, 14);
    assert.notEqual(analyses[0], analyses[7]);
    assert.equal(analyses[7].rgbSums[0], 6);
});

function scanReadings(printed, bands, slice = 0) {
    const width = 800, height = 600;
    const pixelData = new Uint8ClampedArray(width * height * 4).fill(255);
    for (const staff of printed) {
        for (let x = staff.xs.x1; x <= staff.xs.x2; x++) {
            const tilt = Math.round((x - width / 2) / 75);
            for (const y of staff.cs) pixelData.set([0, 0, 0, 255], ((y + tilt) * width + x) * 4);
        }
    }
    const { context } = scanner(width);
    let i = 0;
    context.runStaffScanPass$$module$synpdf = () => {
        const cxs = bands[i++] || [];
        return { cxs, bxs: cxs.map(s => [s.xs.x1, s.xs.x2]) };
    };
    return plain(context.countPixMultiBands$$module$synpdf({ width, height, pixelData }, slice));
}

function readingAt(center, spacing = 10, left = 40) {
    return { cs: [-2, -1, 0, 1, 2].map(i => center + spacing * i), xs: { x1: left, x2: 760 } };
}

test('multi-band scan drops unsupported rows above and below real tilted one-measure staves', () => {
    const upper = readingAt(110), lower = readingAt(280);
    const above = readingAt(77), below = readingAt(322, 10, 200);
    const bands = [[above, upper, lower], [upper, lower, below]];
    const page = scanReadings([upper, lower], bands);
    assert.deepEqual(page.cxs, [upper, lower]);
    assert.deepEqual(page.bxs, [[40, 760], [40, 760]]);
    assert.deepEqual(page.quarterSources, ['last_quarter', 'last_quarter']);
    assert.deepEqual(scanReadings([upper, lower], bands, 2).cxs, [lower]);
});

test('corroborated five-line reading replaces a distorted divisi member with matching bounds and source', () => {
    const upper = readingAt(100), lower = readingAt(205, 10, 55), next = readingAt(360);
    const stretched = readingAt(227, 15);
    const primary = [upper, stretched, next];
    const printed = [upper, lower, next];
    const page = scanReadings(printed, [primary, [lower], [readingAt(206)]]);
    assert.deepEqual(page.cxs, printed);
    assert.deepEqual(page.bxs[1], [55, 760]);
    assert.deepEqual(page.quarterSources, ['last_quarter', 'first_quarter', 'last_quarter']);
    assert.equal(page.quarterDebug.addedAlternateCount, 1);
    assert.deepEqual(scanReadings(printed, [primary, [lower]]).cxs, primary);
    assert.deepEqual(scanReadings([], [primary, [lower], [lower]]).cxs, primary);
});

test('preserve close printed staves, an isolated faint staff and a short independent fragment', () => {
    const upper = readingAt(100), lower = readingAt(145);
    const faint = readingAt(300), fragment = readingAt(340, 10, 590);
    const systems = [upper, lower, faint, fragment];
    assert.deepEqual(scanReadings([upper, lower, fragment], [systems]).cxs, systems);
});

function gapFixture(missingStaffIsPrinted) {
    const width = 800, height = 535;
    const pixelData = new Uint8ClampedArray(width * height * 4).fill(255);
    const staff = (top, left) => ({ cs: [0, 8, 16, 24, 32].map(offset => offset + top), xs: { x1: left, x2: 740 } });
    const systems = [staff(30, 45), staff(75, 45), staff(155, 45), staff(235, 45), staff(395, 45), staff(475, 45)];
    const missed = staff(315, 165);
    for (const { cs, xs } of missingStaffIsPrinted ? [...systems, missed] : systems) {
        for (const y of cs) {
            for (let x = xs.x1; x <= xs.x2; x++) pixelData.set([0, 0, 0, 255], (y * width + x) * 4);
        }
    }
    const page = { cxs: systems, bxs: systems.map(({xs}) => [xs.x1, xs.x2]), quarterSources: systems.map(() => 'last_quarter') };
    return { page, missed, image: { pixelData, stride: 4 * width, width } };
}

test('gap recovery inserts a printed indented staff, keeps a close divisi pair, and skips a blank gap', () => {
    const { context } = scanner(800);
    for (const name of ['getSystemEnvelopeLines', 'estimateSpatiumFromEnvelopeLines', 'getSystemTopBottomAtX',
        'getSystemEstimatedSpatium', 'detectStaffBundleAroundPoint', 'findClickedStaffGeometry',
        'applyRenderGeometryToSystem', 'recoverStavesInGaps']) {
        const start = toolsSource.indexOf(`function ${name}(`);
        assert(start >= 0, name);
        vm.runInContext(toolsSource.slice(start, toolsSource.indexOf('\n}', start) + 2), context);
    }
    context.BarlineDetectV2 = require('../synpdf_182/editmode/barline-detect-v2.js');

    const blank = gapFixture(false);
    const original = plain(blank.page);
    context.recoverStavesInGaps(blank.page, blank.image);
    assert.deepEqual(blank.page, original);

    const printed = gapFixture(true);
    context.recoverStavesInGaps(printed.page, printed.image);
    assert.equal(printed.page.cxs.length, original.cxs.length + 1);
    assert.deepEqual(plain(printed.page.cxs.slice(0, 4)), original.cxs.slice(0, 4));
    const added = plain(printed.page.cxs[4]);
    assert.deepEqual(added.cs, printed.missed.cs);
    assert.deepEqual(added.xs, printed.missed.xs);
    assert.deepEqual(plain(printed.page.bxs[4]), [165, 740]);
    assert.equal(printed.page.quarterSources[4], 'gap_scan');
});

function batchHarness(failPage) {
    let displayed = 3;
    const visited = [], detections = [], buttonStates = [], alerts = [];
    const context = vm.createContext({
        batchDetectionInProgress: false, divisiSplitInProgress: false,
        deMetriek$$module$synpdf: [1000, {}, {}, {}],
        opt$$module$synpdf: { onestf: 0 },
        getDisplayedPageNumber: () => displayed,
        goToRenderedPage: async p => {
            displayed = p;
            // Page navigation restores previously saved options.
            context.opt$$module$synpdf.onestf = 0;
            visited.push(p);
        },
        setSingleStaffMode: enabled => { context.opt$$module$synpdf.onestf = enabled ? 1 : 0; },
        runPageBarlineDetection: async (mode, options) => {
            detections.push({ page: displayed, mode, options: plain(options), single: context.opt$$module$synpdf.onestf });
            return displayed !== failPage;
        },
        setBatchButtonState: (...args) => buttonStates.push(args),
        requestRefresh: () => {}, alert: m => alerts.push(m),
        console: { log() {}, error() {} }
    });
    const elements = new Map(['barline-detection-progress', 'barline-detection-status', 'barline-detection-meter'].map(id => [id, {
        hidden: true, value: 0, textContent: '', setAttribute(name, value) { this[name] = value; }
    }]));
    context.document = { getElementById: id => elements.get(id) };
    context.requestAnimationFrame = fn => fn();
    context.setTimeout = fn => fn();
    vm.runInContext(toolsSource.slice(toolsSource.indexOf('var barlineModelPreparation ='), toolsSource.indexOf('function setBatchButtonState(')), context);
    vm.runInContext(toolsSource.slice(toolsSource.indexOf('    async function runAllPagesBarlineDetection('), toolsSource.indexOf('    function runCurrentPagePianoNormalize(')), context);
    return { context, visited, detections, buttonStates, alerts, elements };
}

test('all-pages CNN uses fresh current-page preparation once per page, despite restored options', async () => {
    const h = batchHarness();
    await h.context.runAllPagesBarlineDetection('cnn_only');
    assert.deepEqual(h.visited, [1, 2, 3, 1]);
    assert.deepEqual(h.detections, [1, 2, 3].map(page => ({
        page, mode: 'cnn_only', options: { suppressRefresh: true }, single: 1
    })));
    assert.equal(h.context.batchDetectionInProgress, false);
    assert.deepEqual(h.buttonStates.at(-1), [false]);
    assert.deepEqual(h.alerts, []);
    assert.equal(h.elements.get('barline-detection-meter').value, 100);
    assert.match(h.elements.get('barline-detection-status').textContent, /complete · 3 pages/);
    assert.equal(h.elements.get('barline-detection-progress')['aria-busy'], 'false');
});

test('piano reruns keep grouped staves and piano checks on the current page and across pages', async () => {
    const h = batchHarness();
    const c = h.context;
    c.window = c;
    c.SynpdfAutoBarlines = { isPiano: () => true };
    c.SynpdfFullScoreCnn = { isAvailable: () => true };
    vm.runInContext(toolsSource.slice(toolsSource.indexOf('    async function runCurrentPageBarlineDetection('),
        toolsSource.indexOf('    async function runAllPagesBarlineDetection(')), c);
    await c.runCurrentPageBarlineDetection();
    await c.runAllPagesBarlineDetection('full_score', { piano: true });
    assert.equal(h.detections.length, 4);
    for (const detection of h.detections) {
        assert.equal(detection.mode, 'full_score');
        assert.equal(detection.options.piano, true);
        assert.equal(detection.single, 0);
    }
});

test('failed CNN page stops subsequent processing and restores buttons', async () => {
    const h = batchHarness(2);
    await h.context.runAllPagesBarlineDetection('cnn_only');
    assert.deepEqual(h.visited, [1, 2]);
    assert.equal(h.context.batchDetectionInProgress, false);
    assert.deepEqual(h.buttonStates.at(-1), [false]);
    assert.match(h.alerts[0], /Detection failed on page 2/);
    assert.equal(h.elements.get('barline-detection-meter').value, 33);
    assert.match(h.elements.get('barline-detection-status').textContent, /stopped: Detection failed on page 2/);
    assert.equal(h.elements.get('barline-detection-progress')['aria-busy'], 'false');
});

test('progress reports page completion and percentage before yielding to the browser', async () => {
    const h = batchHarness();
    let painted;
    h.context.requestAnimationFrame = fn => {
        painted = h.elements.get('barline-detection-status').textContent;
        fn();
    };
    h.context.startBarlineDetectionProgress(4);
    h.context.barlineDetectionProgress.completedPages = 1;
    await h.context.updateBarlineDetectionProgress(2, 3, 6);
    assert.equal(h.elements.get('barline-detection-progress').hidden, false);
    assert.equal(h.elements.get('barline-detection-meter').value, 37);
    assert.equal(painted, 'Page 2 of 4 · 37%');
});

test('current-page failure clears busy state and allows retry', async () => {
    const h = batchHarness(3);
    vm.runInContext(toolsSource.slice(toolsSource.indexOf('    async function runCurrentPageBarlineDetection('), toolsSource.indexOf('    async function runAllPagesBarlineDetection(')), h.context);
    await h.context.runCurrentPageBarlineDetection();
    assert.equal(h.context.batchDetectionInProgress, false);
    assert.equal(h.elements.get('barline-detection-progress')['aria-busy'], 'false');
    assert.match(h.elements.get('barline-detection-status').textContent, /stopped/);
    h.context.runPageBarlineDetection = async () => true;
    await h.context.runCurrentPageBarlineDetection();
    assert.equal(h.elements.get('barline-detection-meter').value, 100);
    assert.match(h.elements.get('barline-detection-status').textContent, /complete · 1 page$/);
});

test('automatic detection stops after the PDF changes, without advancing or showing an old error', async () => {
    const h = batchHarness();
    let current = true;
    h.context.runPageBarlineDetection = async () => { current = false; return true; };
    const result = await h.context.runAllPagesBarlineDetection('cnn_only', { automatic: true, isCurrent: () => current });
    assert.equal(result, false);
    assert.deepEqual(h.visited, [1]);
    assert.deepEqual(h.alerts, []);
    assert.equal(h.context.batchDetectionInProgress, false);
    assert.equal(h.context.barlineDetectionProgress, null);
});
