const { fixtureUrl, fixtureFetch } = require('./library-fixture.cjs');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, '../stripped-synpdf-extras.js'), 'utf8');
const playerSource = fs.readFileSync(path.join(__dirname, '../stripped-synpdf.js'), 'utf8');
const flush = async () => { for (let i = 0; i < 50; i++) await Promise.resolve(); };
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const response = data => ({ ok: true, json: async () => data });

function setup() {
    const elements = new Map(), handlers = {}, pdfs = [], videos = [];
    const partSelector = { id: 'instruments-dropdown' };
    const recordingSelector = { id: 'recordings-dropdown' };
    function element() {
        return { children: [], innerHTML: '', setAttribute() {},
            append(...nodes) { nodes.forEach(n => { n.parent = this; this.children.push(n); if (n.id) elements.set(n.id, n); }); },
            remove() { this.parent.children = this.parent.children.filter(n => n !== this); elements.delete(this.id); },
            addEventListener(type, fn) { this[type] = fn; } };
    }
    const notation = element(), scroller = element(); scroller.innerHTML = 'old score';
    elements.set('notation', notation); elements.set('notation-scroll', scroller);
    let part = { metric_arr_id: 42, instrument_id: 2, displayText: 'Violin 2' };
    let recording = { piece_id: 1, recording_id: 91, offset_js: 0, youtube_id: 'old' };
    const piece = { piece_id: 1, composer_last: 'Example', piece_name: 'Work',
        parts: [41, 42, 43].map(id => ({ metric_arr_id: id, instrument_id: id === 43 ? 3 : 2, metric_url: fixtureUrl('metrics', id) })),
        recordings: [91, 92].map(id => ({ recording_id: id, youtube_id: id === 92 ? 'new' : 'old', offset_js: 0, times_url: fixtureUrl('times', id) })) };
    const context = { URLSearchParams, structuredClone, console: { log() {}, error() {} },
        document: { getElementById: id => elements.get(id), createElement: element },
        $: selector => ({ change: fn => { handlers[selector] = fn; },
            find: () => ({ data: key => key === 'instrumentData' ? part : recording }),
            trigger: () => handlers[selector].call(selector === '#instruments-dropdown' ? partSelector : recordingSelector) }),
        fetch: fixtureFetch({ pieces: [piece] }),
        currentPdfLoadingTask$$module$synpdf: null, renderedCanvasesQueue: new Set(), renderingTasks: [], renderingQueue: { clear() {} },
        cancelPdfLoad$$module$synpdf() {
            if (this.currentPdfLoadingTask$$module$synpdf) this.currentPdfLoadingTask$$module$synpdf.destroy();
            this.currentPdfLoadingTask$$module$synpdf = null;
        },
        readPdf$$module$synpdf: url => { pdfs.push(url); scroller.innerHTML = 'new score'; },
        getPdfBaseDir: () => '/pdfs/', buildPdfFilename: (piece, inst) => `${piece}-${inst}.pdf`,
        metricArrCacheBusters: {}, dummyPlayer$$module$synpdf: { clearKlok() {} },
        elmed$$module$synpdf: { getCurrentTime: () => 10, getPlayerState: () => 2,
            cueVideoById: data => videos.push(data), loadVideoById: data => videos.push(data) },
        YT: { PlayerState: { PLAYING: 1 } }, findCurrentMeasureTime: async () => {}, TOFF$$module$synpdf: 0 };
    context.window = context;
    scroller.focus = () => { context.document.activeElement = scroller; };
    vm.createContext(context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '../js/library-data.js'), 'utf8'), context);
    vm.runInContext(source.slice(source.indexOf('var currentInstrumentGlobal'), source.indexOf('// --- Hi-Res PDFs toggle')), context);
    vm.runInContext(source.slice(source.indexOf('async function sendVarToSynpdf'), source.indexOf('function addInvertButtonListener')), context);
    context.loadRecording = async (data, seq) => { context.MW.player.recordingData = data; await context.sendVarToSynpdf(data, seq); };
    context.MW.player.recordingData = { ...recording, metric_arr_id: 41 };
    vm.runInContext(source.slice(source.indexOf("$('#instruments-dropdown').change"), source.indexOf('// FOR LOADING VIA CLICK IN RECORDINGS MENU OR FROM URL')), context);
    return { context, elements, pdfs, videos, scroller, piece, partSelector, recordingSelector,
        part: data => { part = { ...part, ...data }; handlers['#instruments-dropdown'].call(partSelector); },
        recording: data => { recording = { ...recording, ...data }; return handlers['#recordings-dropdown'].call(recordingSelector); } };
}

test('selecting a part immediately returns focus to the PDF while it loads', async () => {
    const h = setup();
    h.piece.parts.find(part => part.metric_arr_id === 42).instrument_id = 50;
    h.context.document.activeElement = h.partSelector;
    h.context.msc_wz$$module$synpdf = {};
    h.part({ instrument_id: 50, displayText: 'Full Score' });
    assert.equal(h.context.document.activeElement, h.scroller);
    assert.equal(h.context.msc_wz$$module$synpdf, null, 'the old part no longer accepts navigation');
    const video = { id: 'vidyub' };
    h.context.document.activeElement = video;
    await flush();
    assert.deepEqual(h.pdfs, ['/pdfs/1-50.pdf']);
    assert.equal(h.context.document.activeElement, video);
});

test('recording changes do not cancel a pending part or leave blank notation', async () => {
    const h = setup(), metadata = deferred(), fetch = h.context.fetch;
    h.context.fetch = url => url.includes('/metrics/') ? metadata.promise : fetch(url);
    h.part({});
    assert.equal(h.scroller.innerHTML, '', 'part changes clear immediately');
    h.context.document.activeElement = h.recordingSelector;
    await h.recording({ recording_id: 92, youtube_id: 'new' });
    assert.equal(h.context.document.activeElement, h.scroller);
    metadata.resolve(response({ metric_arr_id: 42 })); await flush();
    assert.equal(h.pdfs.length, 1);
    assert.equal(h.videos[0].videoId, 'new');
    assert.equal(h.context.times_arr$$module$synpdf[0].url, fixtureUrl('times', 92));
});

test('part selection cancels old PDF recovery before awaiting metadata, even without an active download', async () => {
    const h = setup(), metadata = deferred(), fetch = h.context.fetch;
    let cancellations = 0;
    h.context.cancelPdfLoad$$module$synpdf = () => { cancellations++; };
    h.context.fetch = url => url.includes('/metrics/') ? metadata.promise : fetch(url);
    assert.equal(h.context.currentPdfLoadingTask$$module$synpdf, null);
    h.part({});
    assert.equal(cancellations, 1);
    assert.equal(h.pdfs.length, 0, 'the new PDF has not started while metadata is pending');
    metadata.resolve(response({ metric_arr_id: 42 })); await flush();
    assert.equal(h.pdfs.length, 1);
});

test('late part sync data cannot replace a newer recording timeline', async () => {
    const h = setup(), metrics = deferred(), fetch = h.context.fetch;
    h.context.fetch = url => url.includes('metrics/') ? metrics.promise : fetch(url);
    h.part({}); await flush();
    await h.recording({ recording_id: 92, youtube_id: 'new' });
    metrics.resolve(response(['new part metrics'])); await flush();
    assert.equal(h.pdfs.length, 1);
    assert.equal(h.context.times_arr$$module$synpdf[0].url, fixtureUrl('times', 92));
});

test('late metrics from an obsolete part cannot overwrite the selected part', async () => {
    const h = setup(), metrics = deferred(), fetch = h.context.fetch;
    h.context.fetch = url => url === fixtureUrl('metrics', 42) ? metrics.promise : fetch(url);
    h.part({}); await flush();
    h.part({ metric_arr_id: 43, instrument_id: 3 }); await flush();
    metrics.resolve(response(['obsolete metrics'])); await flush();
    assert.equal(h.context.metric_arr$$module$synpdf[0].url, fixtureUrl('metrics', 43));
    assert.deepEqual(h.pdfs, ['/pdfs/1-3.pdf']);
});

test('refreshing after another editor saves revalidates cached barlines', async () => {
    // Both the old immutable URL and a previously loaded new URL may be cached.
    const cache = new Map([['data/metrics/42.json', ['old immutable barlines']]]);
    let savedBarlines = ['first saved barlines'];
    const openPart = async () => {
        const h = setup(), fetch = h.context.fetch;
        h.piece.parts.find(p => p.metric_arr_id === 42).metric_url = fixtureUrl('metrics', JSON.stringify(savedBarlines));
        h.context.fetch = async (url, options) => {
            if (!url.includes('metrics/')) return fetch(url, options);
            if (!cache.has(url) || options?.cache === 'no-cache') cache.set(url, savedBarlines);
            return response(cache.get(url));
        };
        h.part({}); await flush();
        return h.context.metric_arr$$module$synpdf;
    };
    assert.deepEqual(await openPart(), ['first saved barlines']);
    savedBarlines = ['corrected barlines saved by another editor'];
    assert.deepEqual(await openPart(), savedBarlines);
});

test('barlines refresh even when CDN caching overrides revalidation and purges fail', async () => {
    const h = setup(), fetch = h.context.fetch;
    const edgeCache = new Map();
    let now = 1000, savedBarlines = ['original barlines'];
    h.context.Date = { now: () => now };
    h.context.fetch = async url => {
        if (!url.includes('metrics/')) return fetch(url);
        // This CDN ignores request cache directives and keeps every GET URL.
        if (!edgeCache.has(url)) edgeCache.set(url, savedBarlines);
        return response(edgeCache.get(url));
    };
    h.part({}); await flush();
    assert.deepEqual(h.context.metric_arr$$module$synpdf, ['original barlines']);
    savedBarlines = ['corrected barlines']; now++;
    h.piece.parts.find(p => p.metric_arr_id === 42).metric_url = fixtureUrl('metrics', 'corrected');
    h.part({}); await flush();
    assert.deepEqual(h.context.metric_arr$$module$synpdf, savedBarlines);
});

test('a failed part request displays a working Retry over the PDF area', async () => {
    const h = setup(), fetch = h.context.fetch;
    h.context.fetch = async () => ({ ok: false, status: 503 });
    h.part({}); await flush();
    const card = h.elements.get('player-load-error-part');
    assert.match(card.children[0].textContent, /Could not load this part/);
    h.context.fetch = fetch; card.children[1].click(); await flush();
    assert.equal(h.pdfs.length, 1);
    assert.equal(h.elements.has('player-load-errors'), false);
});

test('a recording failure releases switch flags and can be retried', async () => {
    const h = setup(), fetch = h.context.fetch;
    h.context.fetch = async () => { throw new Error('offline'); };
    await h.recording({ recording_id: 92, youtube_id: 'new' });
    assert.equal(h.context.MW.player.switching, false);
    assert.equal(h.context.MW.player.blockTime2x, false);
    const card = h.elements.get('player-load-error-recording');
    assert.match(card.children[0].textContent, /Could not load this recording/);
    h.context.fetch = fetch; card.children[1].click(); await flush();
    assert.equal(h.videos[0].videoId, 'new');
});

test('native controls own Space while the score retains playback and navigation shortcuts', () => {
    let loaded = false, interactive = false, prevented = 0, played = 0, navigated = 0;
    const c = vm.createContext({ document: { body: { classList: { contains: () => loaded } },
        activeElement: { closest: () => interactive } }, elmed$$module$synpdf: { currentTime: 10 },
        yubchk$$module$synpdf: false, getRecentMeasureClickMediaTime$$module$synpdf: () => null,
        playPause2$$module$synpdf: () => played++, msc_wz$$module$synpdf: { goMsre: () => navigated++ } });
    vm.runInContext(playerSource.slice(playerSource.indexOf('function keyDown$$module$synpdf'), playerSource.indexOf('function msc_check_preload$$module$synpdf')), c);
    const space = { key: ' ', preventDefault: () => prevented++ };
    c.keyDown$$module$synpdf(space);
    assert.equal(prevented, 0, 'homepage Space retains native activation');
    loaded = true; interactive = true; c.keyDown$$module$synpdf(space);
    assert.equal(prevented, 0, 'player buttons retain native activation');
    interactive = false; c.keyDown$$module$synpdf(space);
    c.keyDown$$module$synpdf({ key: 'ArrowRight' });
    assert.equal(played, 1); assert.equal(prevented, 1); assert.equal(navigated, 1);
});

test('a PDF download failure shows Retry and retries the same PDF', async () => {
    const requests = [], errors = [];
    const c = vm.createContext({ console: { debug() {}, error() {} },
        currentPdfLoadingTask$$module$synpdf: null, lastPdfLoadParams$$module$synpdf: null,
        initGlobals$$module$synpdf() {},
        clearPlayerLoadError() {}, showPlayerLoadError: (kind, text, retry) => errors.push({ kind, text, retry }),
        pdfjsLib: { getDocument: options => {
            let reject;
            const task = { promise: new Promise((_, no) => { reject = no; }), destroy() {} };
            requests.push({ options, reject }); return task;
        } } });
    vm.runInContext(playerSource.slice(playerSource.indexOf('function pdfCacheBustUrl$$module$synpdf'), playerSource.indexOf('let renderedPages = 1;')), c);
    c.readPdf$$module$synpdf('/pdfs/1-2.pdf', 'url');
    requests[0].reject(new Error('offline')); await flush();
    assert.match(errors[0].text, /Could not load the PDF/);
    errors[0].retry(); await flush();
    assert.match(requests[1].options.url, /^\/pdfs\/1-2\.pdf\?_cb=\d+$/);
});

test('a stalled PDF load auto-retries with cache-bust', async () => {
    const requests = [], errors = [];
    const timers = [];
    const c = vm.createContext({ console: { debug() {}, error() {} },
        currentPdfLoadingTask$$module$synpdf: null, lastPdfLoadParams$$module$synpdf: null,
        initGlobals$$module$synpdf() {},
        clearPlayerLoadError() {}, showPlayerLoadError: (kind, text, retry) => errors.push({ kind, text, retry }),
        setTimeout: (fn) => { timers.push(fn); return timers.length; },
        clearTimeout: () => {},
        pdfjsLib: { getDocument: options => {
            const task = { promise: new Promise(() => {}), destroy() {} };
            requests.push({ options }); return task;
        } } });
    vm.runInContext(playerSource.slice(playerSource.indexOf('function pdfCacheBustUrl$$module$synpdf'), playerSource.indexOf('let renderedPages = 1;')), c);
    c.readPdf$$module$synpdf('/pdfs/1-2.pdf', 'url');
    assert.equal(requests.length, 1);
    assert.equal(timers.length, 1, 'stall timer armed');
    timers.shift()(); await flush();
    assert.match(errors[0].text, /Could not load the PDF/);
    timers.shift()(); await flush();
    assert.match(requests[1].options.url, /^\/pdfs\/1-2\.pdf\?_cb=\d+$/);
});
