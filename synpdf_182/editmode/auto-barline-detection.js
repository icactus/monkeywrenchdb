(() => {
    'use strict';
    const status = document.getElementById('auto-barline-status');
    if (!status) return;
    const overlay = document.getElementById('pdf-loading-overlay');
    const loadingStages = new Map();
    function renderLoading() {
        if (!overlay) return;
        const active = loadingStages.size > 0;
        overlay.hidden = !active;
        document.body?.classList.toggle('pdf-preparing', active);
        document.getElementById('pdf-workspace')?.setAttribute('aria-busy', String(active));
        for (const id of ['notation', 'pdf-edit-toolbar']) {
            const element = document.getElementById(id);
            if (element) element.inert = active;
        }
        const source = ['model', 'detection', 'preparation', 'document'].find(name => loadingStages.has(name));
        const stage = loadingStages.get(source);
        if (stage) {
            document.getElementById('pdf-loading-title').textContent = stage.title;
            const detail = document.getElementById('pdf-loading-detail');
            detail.textContent = stage.detail;
            detail.hidden = !stage.detail;
        }
        document.getElementById('pdf-loading-stage-meter').hidden = source === 'detection';
        const progress = document.getElementById('barline-detection-progress');
        if (progress) progress.hidden = source !== 'detection';
    }
    const loading = window.SynpdfPdfLoading = {
        show(source, title, detail = '') { loadingStages.set(source, { title, detail }); renderLoading(); },
        hide(source) { loadingStages.delete(source); renderLoading(); },
        reset() { loadingStages.clear(); renderLoading(); },
        get active() { return loadingStages.size > 0; }
    };
    const rerun = document.getElementById('rerun-barline-detection');
    let generation = 0, running = false, preparation = 'idle', nextQueueDraft;
    const pianoIds = new Set([50, 83]);
    const fullScoreIds = new Set([39, 48, 81, 82, 84, 85, 88, 89, 90, 91]);
    function parseInstrumentInfo(filename) {
        const name = String(filename || '').split(/[\\/]/).pop().split(/[?#]/)[0];
        const match = /^(\d+)-(\d+)(?:[._-]|$)/.exec(name);
        if (match) {
            const id = Number(match[2]);
            const options = document.querySelector('#addnewmetricform [name=instrument_id]')?.options || [];
            const label = Array.from(options).find(option => Number(option.value) === id)?.textContent || '';
            return { name, id, label };
        }
        return { name, id: null, label: '' };
    }
    function isFullScore(filename) {
        const { name, id, label } = parseInstrumentInfo(filename);
        if (id !== null) {
            if (fullScoreIds.has(id)) return true;
            if (pianoIds.has(id)) return false;
            return /score|opera/i.test(label);
        }
        return /score|opera/i.test(name);
    }
    function isPiano(filename = window.scoreFnm$$module$synpdf || window.pdfFnm$$module$synpdf) {
        if (isFullScore(filename)) return false;
        const { name, id, label } = parseInstrumentInfo(filename);
        if (id !== null) {
            return pianoIds.has(id) || /piano/i.test(label);
        }
        return /piano/i.test(name);
    }
    function report(text) {
        if (running) {
            if (text) loading.show('preparation', text);
            status.hidden = true;
            status.textContent = '';
        } else {
            status.hidden = !text;
            status.textContent = text;
        }
    }
    function setPreparation(value) {
        preparation = value;
        running = value === 'running';
        if (rerun) rerun.disabled = running;
        if (!running) {
            loading.hide('preparation');
            window.SynpdfExceptionReview?.refresh?.();
        }
    }
    function needsPreparation(draft, piano = false) {
        if (!draft) return false;
        if (['pending', 'failed'].includes(draft.barline_preparation)) return true;
        // Old piano drafts can contain manual edits without any fitted staff geometry.
        if (piano || ['complete', 'excluded'].includes(draft.barline_preparation)) return false;
        // Older autosaves contain the initial grouped scan without any fitted
        // geometry. A saved scan alone is not evidence that CNN preparation ran.
        return !draft.metrics?.slice(1).some(page => page?.cxs?.some(system =>
            system.csl?.length >= 2 && system.csr?.length >= 2));
    }
    function opened(options = {}) {
        if (options.rerun && (running || window.SynpdfBarlineDetection?.busy || !window.pdfDoc$$module$synpdf?.numPages)) return;
        const draft = nextQueueDraft;
        nextQueueDraft = undefined;
        const ticket = ++generation;
        loading.reset();
        setPreparation('idle');
        loading.show('document', 'Loading PDF…');
        function documentReady() {
            if (ticket !== generation) return;
            const skipGroupedWait = running && window.SynpdfBarlineDetection?.supportsDirectPdfRender;
            if (!window.pdfDoc$$module$synpdf?.numPages || window.rendering$$module$synpdf ||
                window.metricPrecomputeInProgress$$module$synpdf ||
                (!skipGroupedWait && !window.hasCompleteMetricPages$$module$synpdf?.())) {
                loading.show('document', window.pdfDoc$$module$synpdf?.numPages && !window.rendering$$module$synpdf
                    ? 'Finding staff systems…' : 'Loading PDF…');
                setTimeout(documentReady, 100);
                return;
            }
            loading.hide('document');
        }
        setTimeout(documentReady, 0);
        const currentName = window.scoreFnm$$module$synpdf || window.pdfFnm$$module$synpdf;
        const piano = isPiano(currentName);
        const fullScore = isFullScore(currentName) || (piano && window.SynpdfFullScoreCnn?.isBreakAvailable?.());
        const excluded = piano && !fullScore;
        if (rerun) rerun.hidden = excluded;
        const progress = document.getElementById('barline-detection-progress');
        if (progress) progress.hidden = true;
        if (!options.rerun && !needsPreparation(draft, piano) &&
            Array.isArray(window.metric_arr$$module$synpdf) && window.metric_arr$$module$synpdf.length > 1) {
            setPreparation(excluded ? 'excluded' : 'complete');
            report('Saved barlines restored.');
            return;
        }
        if (excluded) {
            setPreparation('excluded');
            report('Piano part: automatic barline detection is off.');
            return;
        }
        setPreparation('running');
        report('Loading PDF…');
        // Warm up the mode-specific parallel page worker pool (or ONNX runtime) while PDF.js loads and renders page 1.
        const preloadMode = fullScore ? 'full_score' : 'cnn_only';
        if (window.SynpdfBarlineDetection?.preloadPageWorkerPool) {
            Promise.resolve().then(() => window.SynpdfBarlineDetection.preloadPageWorkerPool(preloadMode)).catch(() => {});
        } else if (fullScore && window.SynpdfFullScoreCnn?.loadAsync && window.SynpdfFullScoreCnn?.isAvailable?.()) {
            Promise.resolve().then(() => window.SynpdfFullScoreCnn.loadAsync()).catch(() => {});
        } else if (!fullScore && window.BarlineFcnCNN?.loadAsync && window.BarlineFcnCNN?.isOnnxConfigured?.()) {
            Promise.resolve().then(() => window.BarlineFcnCNN.loadAsync()).catch(() => {});
        } else if (!fullScore && window.BarlinePatchCNN?.loadAsync && window.BarlinePatchCNN?.isOnnxConfigured?.()) {
            Promise.resolve().then(() => window.BarlinePatchCNN.loadAsync()).catch(() => {});
        }
        async function ready() {
            if (ticket !== generation) return;
            const doc = window.pdfDoc$$module$synpdf;
            const detector = window.SynpdfBarlineDetection;
            if (!doc?.numPages || window.rendering$$module$synpdf || window.metricPrecomputeInProgress$$module$synpdf ||
                (!detector?.supportsDirectPdfRender && !window.hasCompleteMetricPages$$module$synpdf?.()) || !detector || detector.busy) {
                report(!doc?.numPages || window.rendering$$module$synpdf ? 'Loading PDF…' :
                    'Finding staff systems…');
                setTimeout(ready, 100);
                return;
            }
            report('');
            const isCurrent = () => ticket === generation && window.pdfDoc$$module$synpdf === doc;
            try {
                const runMode = fullScore ? 'full_score' : 'cnn_only';
                const completed = await detector.runAllPages(runMode, { automatic: true, piano, isCurrent });
                if (isCurrent()) {
                    setPreparation(completed === true ? 'complete' : 'failed');
                    if (completed !== true) {
                        report('Barline detection did not finish. Use Rerun detection to try again.');
                        if (!window.hasCompleteMetricPages$$module$synpdf?.()) {
                            window.precomputeAdvancedMetrics$$module$synpdf?.();
                        }
                    }
                }
            } catch (error) {
                if (isCurrent()) {
                    setPreparation('failed');
                    report('Barline detection stopped: ' + error.message);
                    if (!window.hasCompleteMetricPages$$module$synpdf?.()) {
                        window.precomputeAdvancedMetrics$$module$synpdf?.();
                    }
                }
            } finally {
                if (ticket === generation && running) setPreparation('failed');
            }
        }
        setTimeout(ready, 0);
    }
    window.SynpdfAutoBarlines = {
        // Piano stays excluded from the single-staff gap recovery pass.
        opened, exclusion: isPiano, isPiano, isFullScore, needsPreparation,
        setQueueDraft(draft) { nextQueueDraft = draft; },
        get running() { return running; },
        get preparation() { return preparation; },
        get prepared() { return preparation === 'complete' || preparation === 'excluded'; }
    };
    rerun?.addEventListener('click', () => opened({ rerun: true }));
    document.addEventListener('synpdf:part-submitted', () => report(''));

    const editingKeys = new Set(['q', 'w', 'e', 'r', 'y', 's', 'd', 'o', 'j', 'v', 'PageDown', 'PageUp', '+', '=', '-', '_', '.', '/']);
    function guardEditing(event) {
        if ((running || loading.active) && !event.ctrlKey && !event.metaKey && !event.altKey &&
            editingKeys.has(event.key?.length === 1 ? event.key.toLowerCase() : event.key) &&
            !event.target.closest('input, textarea, select, [contenteditable=true]')) {
            event.preventDefault(); event.stopImmediatePropagation();
        }
    }
    document.addEventListener?.('keydown', guardEditing, true);
    document.addEventListener?.('keyup', guardEditing, true);
    document.addEventListener?.('mousedown', event => {
        if ((running || loading.active) && event.target.closest('#notation')) { event.preventDefault(); event.stopImmediatePropagation(); }
    }, true);

    const help = document.getElementById('editor-help-dialog');
    if (help) {
        const open = () => { if (!help.open) help.showModal(); };
        document.getElementById('editor-help-button').addEventListener('click', open);
        document.getElementById('editor-help-close').addEventListener('click', () => help.close());
        document.getElementById('helpm')?.addEventListener('click', event => { event.stopImmediatePropagation(); open(); }, true);
        help.addEventListener('click', event => {
            const r = help.getBoundingClientRect();
            if (event.target === help && (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom)) help.close();
        });
        document.addEventListener('keydown', event => {
            if (help.open && !['Escape', 'Tab'].includes(event.key)) {
                event.stopImmediatePropagation();
                if (event.key.toLowerCase() === 'h') { event.preventDefault(); help.close(); }
            } else if (event.key.toLowerCase() === 'h' && !event.ctrlKey && !event.metaKey && !event.altKey &&
                !event.target.closest('input, textarea, select, [contenteditable=true]')) {
                event.preventDefault(); event.stopImmediatePropagation(); open();
            }
        }, true);
    }
})();
