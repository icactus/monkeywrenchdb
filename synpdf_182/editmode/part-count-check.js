/* Compare a new part's geometry with one saved part for the same piece. */
(function () {
    'use strict';
    const jumpsApi = typeof module !== 'undefined' && module.exports ? require('../../js/part-jumps.js') : window.SynpdfPartJumps;
    function identityFromFilename(filename) {
        const basename = String(filename || '').split(/[\\/]/).pop().split(/[?#]/)[0];
        const match = basename.match(/^(\d+)-(\d+)(?:[._-]|$)/);
        if (!match || Number(match[1]) < 1 || Number(match[2]) < 1) return null;
        return { pieceId: Number(match[1]), partId: Number(match[2]), filename: basename };
    }
    // Match knip's measure construction, without counting the currently rendered
    // page alone or repeat-expanded recording timings. The player adds one end marker.
    function countDetixValues(metrics) {
        if (!Array.isArray(metrics) || metrics.length < 2) return null;
        if (jumpsApi && jumpsApi.metadata(metrics)) {
            try {
                const info = jumpsApi.inspect(metrics);
                return info.order.length ? info.order.length + 1 : 0;
            } catch (_error) { return null; }
        }
        let measures = 0;
        for (let p = 1; p < metrics.length; p++) {
            const page = metrics[p];
            if (!page || !Array.isArray(page.bxs) || !Array.isArray(page.cxs) || page.bxs.length !== page.cxs.length) return null;
            for (const bars of page.bxs) {
                if (!Array.isArray(bars) || !bars.every(Number.isFinite)) return null;
                for (let b = 0; b < bars.length - 1; b++) {
                    if (bars[b] < 0 && measures > 0) continue;
                    measures++;
                }
            }
        }
        return measures ? measures + 1 : 0;
    }
    function chooseReference(parts, currentPartId) {
        if (!Array.isArray(parts)) return null;
        const valid = parts.filter(part => Number.isInteger(Number(part.part_id)) && Number(part.part_id) > 0);
        // Another part is useful when reviewing an existing version of this one.
        const first = valid.find(part => Number(part.part_id) !== currentPartId) || valid[0];
        if (!first) return null;
        // get_metric_arr.php loads the latest edition/row for an instrument.
        return valid.filter(part => Number(part.part_id) === Number(first.part_id))
            .sort((a, b) => Number(b.metric_arr_id) - Number(a.metric_arr_id))[0];
    }
    function findNarrowMeasures(metrics) {
        if (!Array.isArray(metrics) || !(metrics[0] > 0)) return [];
        const result = [], threshold = 3 * metrics[0] / 1000;
        metrics.slice(1).forEach((page, p) => {
            page?.bxs?.forEach((bars, s) => {
                for (let i = 1; i < bars.length; i++) {
                    // Signed boundaries describe a shared measure continuation.
                    const width = Math.abs(bars[i]) - Math.abs(bars[i - 1]);
                    if (width > 0 && (bars[i - 1] < 0 || bars[i] < 0)) continue;
                    if (Number.isFinite(width) && width <= threshold) result.push({page: p + 1, system: s + 1, width});
                }
            });
        });
        return result;
    }
    if (typeof module !== 'undefined' && module.exports) module.exports = { identityFromFilename, countDetixValues, chooseReference, findNarrowMeasures };
    if (typeof document === 'undefined') return;
    const panel = document.getElementById('part-count-check');
    const status = document.getElementById('part-count-status');
    const recheck = document.getElementById('part-count-recheck');
    if (!panel || !status) return;
    let reference = null, timer = null;
    function show(state, text) {
        panel.dataset.state = state;
        if (status.textContent !== text) status.textContent = text;
    }
    async function fetchReference(identity) {
        const request = { pieceId: identity.pieceId, partId: identity.partId, pending: true };
        reference = request;
        try {
            const response = await fetch(`./get_parts.php?piece_id=${identity.pieceId}`, { cache: 'no-store' });
            if (response.status === 404) request.missing = true;
            else {
                if (!response.ok) throw new Error('Saved parts could not be loaded.');
                const part = chooseReference(await response.json(), identity.partId);
                if (!part) request.missing = true;
                else {
                    const metricResponse = await fetch(`./get_metric_arr.php?piece_id=${identity.pieceId}&part=${Number(part.part_id)}`, { cache: 'no-store' });
                    if (!metricResponse.ok) throw new Error('The saved part could not be loaded.');
                    const data = await metricResponse.json();
                    const count = countDetixValues(data.metric_arr);
                    if (count === null || count === 0) throw new Error('The saved part has no usable measure count.');
                    request.data = { count, label: part.label, filename: data.pdf_file };
                }
            }
        } catch (error) {
            request.error = error.message;
            setTimeout(() => { if (reference === request) { reference = null; refresh(); } }, 10000);
        }
        finally {
            request.pending = false;
            // An older response must never replace a newly loaded piece's reference.
            if (reference === request) refresh();
        }
    }
    function refresh() {
        const filename = window.scoreFnm$$module$synpdf || window.pdfFnm$$module$synpdf;
        const identity = identityFromFilename(filename);
        const pages = window.pdfDoc$$module$synpdf?.numPages;
        if (!identity) reference = null;
        else if (!reference || reference.pieceId !== identity.pieceId || reference.partId !== identity.partId) fetchReference(identity);
        if (recheck) recheck.disabled = !identity || !!reference.pending;
        if (!filename && !pages) {
            show('idle', 'Open a PDF to see its total.');
            return;
        }
        const metrics = window.deMetriek$$module$synpdf;
        const ready = pages && metrics?.length === pages + 1 && !window.rendering$$module$synpdf &&
            !window.metricPrecomputeInProgress$$module$synpdf && !window.barlineDetectionProgress &&
            !window.SynpdfPdfLoading?.active && !window.SynpdfAutoBarlines?.running;
        let count = null, jumpInfo = null;
        if (ready) {
            if (jumpsApi?.metadata(metrics)) {
                try { jumpInfo = jumpsApi.inspect(metrics); }
                catch (error) { show('error', error.message); return; }
                count = jumpInfo.order.length ? jumpInfo.order.length + 1 : 0;
            } else {
                count = countDetixValues(metrics);
            }
        }
        const current = count === null ? '' : `Current: ${count} detix values. `;
        if (!identity && count !== null) {
            show('unavailable', `${current}A filename like 108-1.pdf is needed to find a saved part.`); return;
        }
        if (!identity) {
            show('loading', 'Waiting for the current part’s page metrics to finish…'); return;
        }
        if (reference.pending) {
            show('loading', `${current}Looking up a saved part for piece ${identity.pieceId}…`); return;
        }
        if (reference.error) { show('error', `${current}${reference.error} Retrying automatically…`); return; }
        if (reference.missing) { show('unavailable', `${current}No saved part found for piece ${identity.pieceId} yet.`); return; }
        if (count === null) {
            show('loading', 'Waiting for the current part’s page metrics to finish…'); return;
        }
        const saved = reference.data;
        if (!count) { show('unavailable', 'No measures found in the current part yet.'); return; }
        const difference = count - saved.count;
        const ref = `${saved.label || 'Saved part'} (${saved.filename})`;
        const jumpDelta = jumpInfo ? (jumpInfo.added < 0 ? `- ${Math.abs(jumpInfo.added)} skipped` : `+ ${jumpInfo.added} repeated`) : '';
        const jumpJoined = jumpInfo?.joined ? ` (${jumpInfo.joined} joined)` : '';
        const jumpText = jumpInfo ? ` ${jumpInfo.printed} printed ${jumpDelta} = ${jumpInfo.order.length} measures${jumpJoined}.` : '';
        show(difference ? 'mismatch' : 'match', (difference
            ? `Current: ${count} detix values · saved: ${saved.count} · ${Math.abs(difference)} ${difference > 0 ? 'more' : 'fewer'}. Reference: ${ref}.`
            : `Counts match: ${count} detix values. Reference: ${ref}.`) + jumpText);
        if (typeof CustomEvent === 'function' && typeof document.dispatchEvent === 'function') {
            document.dispatchEvent(new CustomEvent('synpdf:part-count-updated', { detail: { count, savedCount: saved.count, delta: difference } }));
        }
    }
    function getLiveDelta() {
        const savedCount = reference && !reference.pending && reference.data ? reference.data.count : null;
        if (!(savedCount > 0)) return null;
        const metrics = window.deMetriek$$module$synpdf;
        const pages = window.pdfDoc$$module$synpdf?.numPages;
        if (!pages || metrics?.length !== pages + 1) return null;
        const count = countDetixValues(metrics);
        if (!(count > 0)) return null;
        return count - savedCount;
    }
    window.SynpdfPartCountCheck = {
        getDelta: getLiveDelta,
        getReferenceCount: () => (reference && !reference.pending && reference.data ? reference.data.count : null),
        refresh
    };
    function schedule() { clearTimeout(timer); timer = setTimeout(refresh, 120); }
    recheck?.addEventListener('click', () => { reference = null; refresh(); });
    document.addEventListener('synpdf:part-submitted', () => { reference = null; refresh(); });
    document.addEventListener('synpdf:part-jumps-changed', schedule);
    document.getElementById('fknp')?.addEventListener('change', schedule);
    // Redraws follow geometry edits. The wait/render indicators also cover hidden
    // page precomputation, which completes without redrawing the visible canvas.
    const observer = new MutationObserver(schedule);
    const notation = document.getElementById('notation');
    if (notation) observer.observe(notation, { childList: true });
    const workspace = document.getElementById('pdf-workspace');
    if (workspace) observer.observe(workspace, { attributes: true, attributeFilter: ['aria-busy'] });
    for (const id of ['wait', 'render', 'barline-detection-progress']) {
        const element = document.getElementById(id);
        if (element) observer.observe(element, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'aria-busy'] });
    }
    schedule();
})();
