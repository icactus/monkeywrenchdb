const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const synpdfSource = fs.readFileSync(path.join(__dirname, '../stripped-synpdf.js'), 'utf8');
const readerSource = synpdfSource.slice(
    synpdfSource.indexOf('function pdfCacheBustUrl$$module$synpdf'),
    synpdfSource.indexOf('let renderedPages = 1;')
);
const flush = async () => { for (let i = 0; i < 40; i++) await Promise.resolve(); };

function makeFakeBytes(length, seed = 17) {
    const buf = new Uint8Array(length);
    for (let i = 0; i < length; i++) buf[i] = (i * 31 + seed) & 0xff;
    return buf;
}

function makeRangeServer(filesByUrl, { onRequest } = {}) {
    const requests = [];
    const fetchImpl = async (url, init = {}) => {
        const headers = init.headers || {};
        const rangeHeader = typeof headers.get === 'function'
            ? (headers.get('Range') || headers.get('range'))
            : (headers.Range || headers.range || null);
        const rec = { url, range: rangeHeader || 'FULL', aborted: false };
        if (init.signal) {
            if (init.signal.aborted) {
                const err = new Error('Aborted');
                err.name = 'AbortError';
                throw err;
            }
            init.signal.addEventListener('abort', () => { rec.aborted = true; });
        }
        requests.push(rec);
        if (onRequest) {
            const custom = await onRequest(url, rangeHeader, rec, init);
            if (custom) return custom;
        }
        const cleanUrl = url.replace(/\?.*$/, '');
        const bytes = filesByUrl[url] || filesByUrl[cleanUrl];
        if (!bytes) {
            return { status: 404, ok: false, headers: new Headers(), arrayBuffer: async () => new ArrayBuffer(0) };
        }
        if (rangeHeader) {
            const match = /^bytes=(\d+)-(\d+)$/.exec(rangeHeader);
            if (match) {
                const start = parseInt(match[1], 10);
                const end = Math.min(bytes.byteLength - 1, parseInt(match[2], 10));
                if (start >= bytes.byteLength) {
                    return { status: 416, ok: false, headers: new Headers(), arrayBuffer: async () => new ArrayBuffer(0) };
                }
                const slice = bytes.subarray(start, end + 1).slice();
                return {
                    status: 206,
                    ok: true,
                    headers: new Headers({
                        'content-range': `bytes ${start}-${end}/${bytes.byteLength}`,
                        'content-length': String(slice.byteLength)
                    }),
                    arrayBuffer: async () => slice.buffer
                };
            }
        }
        const copy = bytes.slice();
        return {
            status: 200,
            ok: true,
            headers: new Headers({ 'content-length': String(copy.byteLength) }),
            arrayBuffer: async () => copy.buffer
        };
    };
    return { fetchImpl, requests };
}

function setupHarness(filesByUrl, options = {}) {
    const server = makeRangeServer(filesByUrl, options);
    const getDocumentCalls = [];
    const errors = [];
    const built = [];

    class FakePDFDataRangeTransport {
        constructor(length, initialData, progressiveDone = false) {
            this.length = length;
            this.initialData = initialData;
            this.progressiveDone = progressiveDone;
            this._rangeListeners = [];
            this._progressListeners = [];
        }
        addRangeListener(fn) { this._rangeListeners.push(fn); }
        addProgressListener(fn) { this._progressListeners.push(fn); }
        onDataRange(begin, chunk) { this._rangeListeners.forEach(fn => fn(begin, chunk)); }
        onDataProgress(loaded, total) { this._progressListeners.forEach(fn => fn(loaded, total)); }
        abort() {}
    }

    const pdfjsLib = {
        PDFDataRangeTransport: FakePDFDataRangeTransport,
        getDocument(opts) {
            const call = { opts, destroyed: 0 };
            getDocumentCalls.push(call);
            const task = {
                promise: Promise.resolve({ numPages: 10, _opts: opts }),
                destroy() { call.destroyed++; return Promise.resolve(); }
            };
            call.task = task;
            return task;
        }
    };

    const context = {
        console: { debug() {}, error() {}, warn() {} },
        fetch: server.fetchImpl,
        AbortController,
        Headers,
        Uint8Array,
        ArrayBuffer,
        Map,
        Set,
        Promise,
        Number,
        Math,
        Date,
        setTimeout,
        clearTimeout,
        currentPdfLoadingTask$$module$synpdf: null,
        lastPdfLoadParams$$module$synpdf: null,
        pdfDoc$$module$synpdf: null,
        rendering$$module$synpdf: 0,
        initGlobals$$module$synpdf() { context.pdfDoc$$module$synpdf = {}; },
        clearPlayerLoadError() {},
        showPlayerLoadError: (kind, text, retry) => errors.push({ kind, text, retry }),
        readPdfdoc$$module$synpdf: () => { built.push(context.pdfDoc$$module$synpdf); return Promise.resolve(); },
        getPdfBaseDir: () => '/pdfs/',
        buildPdfFilename: (p, i, e) => e ? `${p}-${i}-${e}.pdf` : `${p}-${i}.pdf`,
        pdfjsLib
    };
    context.window = context;
    context.globalThis = context;
    vm.createContext(context);
    vm.runInContext(readerSource, context);
    return { context, requests: server.requests, getDocumentCalls, errors, built };
}

test('large PDF with known pdf_bytes fires head and tail range requests in parallel and serves tail from memory', async () => {
    const fileSize = 4 * 1024 * 1024 + 50000; // 4 MiB + 50 KiB (final aligned chunk < 128 KiB -> grabs last 2 aligned chunks)
    const fileBytes = makeFakeBytes(fileSize);
    const h = setupHarness({ '/pdfs/106-82.pdf': fileBytes });

    h.context.prefetchPdfForPart(106, 82, null, fileSize);
    await h.context.readPdf$$module$synpdf('/pdfs/106-82.pdf', 'url');
    await flush();

    // Only 2 HTTP requests: chunk 0 and tail (last 2 aligned chunks in 1 request), NO full GET.
    assert.equal(h.requests.length, 2);
    assert.equal(h.requests[0].range, 'bytes=0-262143');
    assert.equal(h.requests[1].range, `bytes=${3932160}-${fileSize - 1}`);
    assert.equal(h.getDocumentCalls.length, 1);

    const opts = h.getDocumentCalls[0].opts;
    assert.ok(opts.range, 'uses custom PDFDataRangeTransport');
    assert.equal(opts.length, fileSize);
    assert.equal(opts.disableStream, true);
    assert.equal(opts.disableAutoFetch, true);
    assert.equal(opts.range.initialData.byteLength, 262144);

    // Asking transport for either tail chunk must resolve from memory with ZERO new network requests.
    const received = [];
    opts.range.addRangeListener((begin, chunk) => received.push({ begin, len: chunk.byteLength, firstByte: chunk[0] }));
    opts.range.requestDataRange(4194304, fileSize);
    opts.range.requestDataRange(3932160, 4194304);
    await flush();

    assert.equal(h.requests.length, 2, 'tail chunks served directly from prefetched memory');
    assert.equal(received.length, 2);
    assert.equal(received[0].begin, 4194304);
    assert.equal(received[0].len, 50000);
    assert.equal(received[0].firstByte, fileBytes[4194304]);
    assert.equal(received[1].begin, 3932160);
    assert.equal(received[1].len, 262144);
    assert.equal(received[1].firstByte, fileBytes[3932160]);
});

test('small PDF (<= 512 KiB) downloads in a single GET and opens via direct data buffer', async () => {
    const fileBytes = makeFakeBytes(300 * 1024);
    const h = setupHarness({ '/pdfs/10-1.pdf': fileBytes });

    h.context.prefetchPdfForPart(10, 1, null, fileBytes.byteLength);
    await h.context.readPdf$$module$synpdf('/pdfs/10-1.pdf', 'url');
    await flush();

    assert.equal(h.requests.length, 1);
    assert.equal(h.requests[0].range, 'FULL');
    assert.equal(h.getDocumentCalls.length, 1);
    assert.equal(h.getDocumentCalls[0].opts.data.byteLength, 300 * 1024);
});

test('stale pdf_bytes self-heals from actual Content-Range total without corrupting tail data', async () => {
    const actualSize = 2 * 1024 * 1024 + 200000;
    const staleSize = 3 * 1024 * 1024;
    const fileBytes = makeFakeBytes(actualSize);
    const h = setupHarness({ '/pdfs/50-39.pdf': fileBytes });

    h.context.prefetchPdfForPart(50, 39, null, staleSize);
    await h.context.readPdf$$module$synpdf('/pdfs/50-39.pdf', 'url');
    await flush();

    const opts = h.getDocumentCalls[0].opts;
    assert.equal(opts.length, actualSize, 'uses authoritative Content-Range total length');
    assert.ok(h.requests[1].aborted, 'stale speculative tail request is aborted');
    assert.equal(h.requests[2].range, `bytes=${2097152}-${actualSize - 1}`, 'fetches true tail range');
});

test('switching parts back to a recently viewed PDF reuses cached chunks with zero network requests and detached-safe copies', async () => {
    const partA = makeFakeBytes(1024 * 1024, 5);
    const partB = makeFakeBytes(1024 * 1024, 9);
    const h = setupHarness({ '/pdfs/1-39.pdf': partA, '/pdfs/1-1.pdf': partB });

    h.context.prefetchPdfForPart(1, 39, null, partA.byteLength);
    await h.context.readPdf$$module$synpdf('/pdfs/1-39.pdf', 'url');
    await flush();
    const reqsAfterA = h.requests.length;
    assert.equal(reqsAfterA, 2);

    // Mutate the handed-out initialData buffer to simulate worker transfer / detachment.
    h.getDocumentCalls[0].opts.range.initialData[0] = 255 ^ partA[0];

    // Switch to Part B, then back to Part A.
    h.context.prefetchPdfForPart(1, 1, null, partB.byteLength);
    await h.context.readPdf$$module$synpdf('/pdfs/1-1.pdf', 'url');
    await flush();
    const reqsAfterB = h.requests.length;
    assert.equal(reqsAfterB, 4);

    h.context.prefetchPdfForPart(1, 39, null, partA.byteLength);
    await h.context.readPdf$$module$synpdf('/pdfs/1-39.pdf', 'url');
    await flush();

    assert.equal(h.requests.length, reqsAfterB, 'returning to Part A requires zero network requests');
    assert.equal(h.getDocumentCalls[2].opts.range.initialData[0], partA[0], 'cached bytes are isolated from earlier buffer mutations');

    // Cache-busted retry must bypass the in-memory LRU cache.
    await h.context.readPdf$$module$synpdf('/pdfs/1-39.pdf?_cb=12345', 'url');
    await flush();
    assert.ok(h.requests.length > reqsAfterB, 'cache-busted retry bypasses LRU cache');
});

test('404 PDF error reports missing score immediately without retrying', async () => {
    const h = setupHarness({});
    await h.context.readPdf$$module$synpdf('/pdfs/missing-1.pdf', 'url');
    await flush();
    assert.equal(h.errors.length, 1);
    assert.match(h.errors[0].text, /not found/i);
});

test('scrolling through a large score caps per-document JS chunk cache at 1 MiB instead of duplicating the whole file', async () => {
    const fileSize = 6 * 1024 * 1024;
    const fileBytes = makeFakeBytes(fileSize, 11);
    const h = setupHarness({ '/pdfs/big-score.pdf': fileBytes });

    h.context.prefetchPdfUrl$$module$synpdf('/pdfs/big-score.pdf', fileSize);
    await h.context.readPdf$$module$synpdf('/pdfs/big-score.pdf', 'url');
    await flush();

    const transport = h.getDocumentCalls[0].opts.range;
    // Simulate scrolling through 12 middle chunks (3 MiB of body pages)
    for (let chunkIdx = 2; chunkIdx < 14; chunkIdx++) {
        transport.requestDataRange(chunkIdx * 262144, (chunkIdx + 1) * 262144);
    }
    await flush();
    const cachedBytes = vm.runInContext('pdfRangeCacheBytes$$module$synpdf', h.context);
    assert.ok(cachedBytes <= 1024 * 1024, `expected <= 1 MiB cached per doc, got ${cachedBytes}`);
});

test('prefetch pre-opens PDFDocumentProxy and readPdf adopts it; abandoned prefetches destroy cleanly', async () => {
    const bytesA = makeFakeBytes(300 * 1024, 3);
    const bytesB = makeFakeBytes(300 * 1024, 7);
    const h = setupHarness({ '/pdfs/1-1.pdf': bytesA, '/pdfs/2-1.pdf': bytesB });

    // Simulate expanding Piece 1 on homepage — document pre-opens in background.
    h.context.prefetchPdfForPart(1, 1, null, bytesA.byteLength);
    await flush();
    assert.equal(h.getDocumentCalls.length, 1, 'document pre-opens during prefetch');
    assert.equal(h.getDocumentCalls[0].destroyed, 0);

    // User instead expands Piece 2 without clicking Play on Piece 1.
    h.context.prefetchPdfForPart(2, 1, null, bytesB.byteLength);
    await flush();
    assert.equal(h.getDocumentCalls[0].destroyed, 1, 'abandoned pre-opened document is destroyed cleanly');
    assert.equal(h.getDocumentCalls.length, 2, 'Piece 2 pre-opens');

    // User clicks Play on Piece 2 — readPdf adopts the already-open loadingTask without calling getDocument again.
    await h.context.readPdf$$module$synpdf('/pdfs/2-1.pdf', 'url');
    await flush();
    assert.equal(h.getDocumentCalls.length, 2, 'readPdf adopts pre-opened loadingTask with zero duplicate getDocument');
    assert.equal(h.built.length, 1);
});

test('MWLibrary.prepare overlaps known metric_url and times_url fetches with library-manifest.php', async () => {
    const { fixtureUrl, fixtureFetch } = require('./library-fixture.cjs');
    const libSource = fs.readFileSync(path.join(__dirname, '../js/library-data.js'), 'utf8');
    const metricUrl = fixtureUrl('metrics', 'v1');
    const timesUrl = fixtureUrl('times', 'v1');
    const piece = {
        piece_id: 1, composer_last: 'Beethoven', piece_name: 'Sym 1',
        parts: [{ metric_arr_id: 42, instrument_id: 39, metric_url: metricUrl }],
        recordings: [{ recording_id: 91, youtube_id: 'abc', offset_js: 0, times_url: timesUrl }]
    };
    const base = fixtureFetch({ pieces: [piece], assets: { [metricUrl]: [1000, {}], [timesUrl]: [{ t: 0 }] } });
    let releaseManifest;
    const manifestGate = new Promise(r => { releaseManifest = r; });
    const started = [];
    const context = vm.createContext({
        URLSearchParams, structuredClone, window: {},
        fetch: async (url, opts) => {
            started.push(url);
            if (url.includes('library-manifest.php')) await manifestGate;
            return base(url, opts);
        }
    });
    vm.runInContext(libSource, context);

    const prep = context.window.MWLibrary.prepare({
        piece_id: 1, metric_arr_id: 42, recording_id: 91,
        metric_url: metricUrl, times_url: timesUrl
    });
    await flush();
    // Before library-manifest.php even resolves, both immutable JSON assets are already fetching in parallel!
    assert.ok(started.includes(metricUrl), 'metric_url started in parallel with library-manifest.php');
    assert.ok(started.includes(timesUrl), 'times_url started in parallel with library-manifest.php');
    releaseManifest();
    const res = await prep;
    assert.deepEqual(res.metricData, [1000, {}]);
    assert.equal(started.filter(u => u === metricUrl).length, 1, 'metric_url fetched only once');
});

test('real PDF.js loads an /ObjStm-optimized multi-page PDF via FastPdfRangeTransport in 2 range requests', async () => {
    const samplePath = path.join(__dirname, '../pdfs/1-39.pdf');
    if (!fs.existsSync(samplePath)) return;
    const { execFileSync } = require('node:child_process');
    const os = require('node:os');
    const tmpPdf = path.join(os.tmpdir(), `mw-fastload-test-${process.pid}.pdf`);
    try {
        execFileSync('python3', ['-c',
            `import fitz, sys; d=fitz.open(sys.argv[1]); d.save(sys.argv[2], garbage=3, deflate=True, use_objstms=True); d.close()`,
            samplePath, tmpPdf
        ]);
        const fileBytes = new Uint8Array(fs.readFileSync(tmpPdf));
        const pdfjsLib = await import(path.resolve(__dirname, '../assets/vendor/pdfjs/4.9.155/pdf.min.mjs'));
        const { pathToFileURL } = require('node:url');
        pdfjsLib.GlobalWorkerOptions.workerSrc = pathToFileURL(
            path.resolve(__dirname, '../assets/vendor/pdfjs/4.9.155/pdf.worker.min.mjs')
        ).href;

        const server = makeRangeServer({ '/pdfs/1-39.pdf': fileBytes });
        let openedDoc = null;
        const context = {
            console: { debug() {}, error() {}, warn() {} },
            fetch: server.fetchImpl,
            AbortController, Headers, Uint8Array, ArrayBuffer, Map, Set, Promise, Number, Math, Date, setTimeout, clearTimeout,
            currentPdfLoadingTask$$module$synpdf: null,
            lastPdfLoadParams$$module$synpdf: null,
            pdfDoc$$module$synpdf: null,
            rendering$$module$synpdf: 0,
            initGlobals$$module$synpdf() {},
            clearPlayerLoadError() {},
            showPlayerLoadError(kind, msg) { throw new Error(`${kind}: ${msg}`); },
            readPdfdoc$$module$synpdf() { openedDoc = context.pdfDoc$$module$synpdf; return Promise.resolve(); },
            getPdfBaseDir: () => '/pdfs/',
            buildPdfFilename: (p, i) => `${p}-${i}.pdf`,
            pdfjsLib
        };
        context.window = context;
        context.globalThis = context;
        vm.createContext(context);
        vm.runInContext(readerSource, context);

        const t0 = performance.now();
        context.prefetchPdfForPart(1, 39, null, fileBytes.byteLength);
        await context.readPdf$$module$synpdf('/pdfs/1-39.pdf', 'url');
        for (let i = 0; i < 200 && !openedDoc; i++) await new Promise(r => setTimeout(r, 10));
        assert.ok(openedDoc, 'real PDF.js document resolved');
        const page1 = await openedDoc.getPage(1);
        await page1.getOperatorList();
        for (let p = 2; p <= openedDoc.numPages; p++) await openedDoc.getPage(p);
        const elapsedMs = performance.now() - t0;

        assert.equal(server.requests.length, 2, 'entire 87-page document + page 1 render + all shells in 2 range requests');
        assert.ok(elapsedMs < 1000, `expected < 1000ms, got ${Math.round(elapsedMs)}ms`);
        await openedDoc.destroy();
    } finally {
        if (fs.existsSync(tmpPdf)) fs.unlinkSync(tmpPdf);
    }
});

test('body range fetch streams a 2-chunk lookahead, delivers chunk 1 immediately, and serves chunk 2 with zero extra RTT', async () => {
    const fileSize = 4 * 1024 * 1024;
    const fileBytes = makeFakeBytes(fileSize, 41);
    let releaseChunk2;
    const chunk2Gate = new Promise(resolve => { releaseChunk2 = resolve; });
    const h = setupHarness({ '/pdfs/lookahead.pdf': fileBytes }, {
        onRequest(url, rangeHeader) {
            // Stream chunk 4 + chunk 5 as two halves so we prove chunk 4 arrives before chunk 5 finishes!
            if (rangeHeader === 'bytes=1048576-1572863') {
                const firstHalf = fileBytes.subarray(1048576, 1310720).slice();
                const secondHalf = fileBytes.subarray(1310720, 1572864).slice();
                let step = 0;
                return {
                    status: 206,
                    ok: true,
                    headers: new Headers({
                        'content-range': `bytes 1048576-1572863/${fileSize}`,
                        'content-length': '524288'
                    }),
                    body: {
                        getReader() {
                            return {
                                async read() {
                                    if (step === 0) { step = 1; return { value: firstHalf, done: false }; }
                                    if (step === 1) { await chunk2Gate; step = 2; return { value: secondHalf, done: false }; }
                                    return { value: undefined, done: true };
                                },
                                cancel() { return Promise.resolve(); }
                            };
                        }
                    }
                };
            }
            return null;
        }
    });

    h.context.prefetchPdfUrl$$module$synpdf('/pdfs/lookahead.pdf', fileSize);
    await h.context.readPdf$$module$synpdf('/pdfs/lookahead.pdf', 'url');
    await flush();
    const initialReqs = h.requests.length;

    const transport = h.getDocumentCalls[0].opts.range;
    const received = [];
    transport.addRangeListener((begin, chunk) => received.push({ begin, len: chunk.byteLength, firstByte: chunk[0] }));

    // Request chunk 4 (1 MiB..1.25 MiB) — should fire ONE 512 KiB range request (chunks 4 + 5).
    transport.requestDataRange(1048576, 1310720);
    await flush();

    // Chunk 4 MUST already be delivered while chunk 5 is still gated on the network!
    assert.equal(h.requests.length, initialReqs + 1);
    assert.equal(h.requests[initialReqs].range, 'bytes=1048576-1572863');
    assert.equal(received.length, 1, 'chunk 1 delivers immediately without waiting for chunk 2');
    assert.equal(received[0].begin, 1048576);
    assert.equal(received[0].firstByte, fileBytes[1048576]);

    // PDF.js now asks for chunk 5 while it is still streaming on the same connection.
    transport.requestDataRange(1310720, 1572864);
    await flush();
    assert.equal(h.requests.length, initialReqs + 1, 'chunk 5 deduplicates onto the in-flight lookahead stream (no 2nd HTTP request)');
    assert.equal(received.length, 1, 'chunk 5 awaits the remaining bytes');

    // Finish streaming chunk 5 -> delivered immediately with ZERO extra HTTP request!
    releaseChunk2();
    await flush();
    assert.equal(h.requests.length, initialReqs + 1);
    assert.equal(received.length, 2);
    assert.equal(received[1].begin, 1310720);
    assert.equal(received[1].len, 262144);
    assert.equal(received[1].firstByte, fileBytes[1310720]);
});
