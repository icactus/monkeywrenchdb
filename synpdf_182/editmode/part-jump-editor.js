/* The same Jump_n / Repeat_n gesture as synchronization, saved with the part. */
(function () {
    'use strict';
    let pending = null, suppressClick = false, signature = '', renderedTokens = [], status, undo, notation, queued = false;
    const api = window.SynpdfPartJumps;
    const metrics = () => window.deMetriek$$module$synpdf;
    const documentKey = () => window.pdfFnm$$module$synpdf || window.scoreFnm$$module$synpdf || '';
    function changed() {
        MetricStore.setMetricData(metrics(), { clone: false });
        signature = '';
        refresh();
        document.dispatchEvent(new CustomEvent('synpdf:part-jumps-changed'));
    }
    function removeLast() {
        if (pending) pending = null;
        else {
            const jumps = api.metadata(metrics())?.jumps || [];
            if (!jumps.length) return;
            // After structural edits all old anchors need review, not renumbering.
            try { const info = api.inspect(metrics()); api.save(metrics(), jumps.slice(0, -1), { version: info.version }); }
            catch (_error) {
                if (!window.confirm('The saved repeats no longer match the barlines. Remove all Jump / Repeat pairs from this part?')) return;
                delete metrics()[1].partJumps;
            }
        }
        changed();
    }
    function syncPending(data, info) {
        if (!pending) return;
        if (pending.document !== documentKey()) { pending = null; return; }
        if (pending.shape === info.shape) return;
        const matched = pending.anchor && api.locateAnchor ? api.locateAnchor(data, pending.anchor, true, info) : null;
        if (matched === null) pending = null;
        else pending = { ...pending, jmp: matched, shape: info.shape };
    }
    function refresh() {
        if (!notation || !status) return;
        if (pending && pending.document !== documentKey()) {
            pending = null;
            api.closeMovementEditor?.({ commit: false });
        }
        const data = metrics(), pageNumber = Number(window.opt$$module$synpdf?.pagenum) || 1;
        const page = data?.[pageNumber];
        const pendingShape = pending ? (() => { try { return api.layout(data).shape; } catch (_error) { return null; } })() : null;
        const next = JSON.stringify([documentKey(), data?.[0], data?.[1]?.partJumps, pageNumber, page?.bxs, page?.cxs, pending, pendingShape]);
        const currentTokens = notation.querySelectorAll('.part-repeat-token');
        const tokensIntact = renderedTokens.length === currentTokens.length &&
            renderedTokens.every(node => node.parentNode === notation || node._parent === notation);
        if (signature === next && tokensIntact) return;
        signature = next;
        currentTokens.forEach(node => node.remove());
        renderedTokens = [];
        if (!undo && !data?.[1]) { status.textContent = ''; return; }
        let info;
        try { info = api.inspect(data); }
        catch (error) { status.textContent = error.message; if (undo) undo.disabled = !api.metadata(data); return; }
        syncPending(data, info);
        signature = JSON.stringify([documentKey(), data?.[0], data?.[1]?.partJumps, pageNumber, page?.bxs, page?.cxs, pending, pending ? info.shape : null]);
        const unit = (Number(data?.[0]) > 0 ? Number(data[0]) : 1000) / 1000;
        const marks = info.jumps.map(jump => ({ ...jump }));
        if (pending) marks.push({ jmp: pending.jmp });
        const stackCounts = new Map();
        marks.forEach((jump, index) => {
            const jmpAnchor = info.segments.filter(s => s.printed === jump.jmp).at(-1);
            const dstAnchor = jump.dst === undefined ? null : info.measures[jump.dst];
            const sameSegment = Boolean(dstAnchor && jmpAnchor === dstAnchor);
            const dstLabel = jump.dst !== undefined && jump.dst > jump.jmp ? 'To_' : 'Repeat_';
            const joinSuffix = jump.join ? ' (join)' : '';
            const jmpColor = jump.join ? '#7c3aed' : 'blue';
            const dstColor = jump.join ? '#7c3aed' : 'red';
            const sameKey = sameSegment && jmpAnchor ? `${jmpAnchor.page}:${jmpAnchor.system}:${jmpAnchor.bar}` : null;
            const sameBase = sameKey ? (stackCounts.get(sameKey) || 0) : 0;
            for (const [field, label, color, fraction] of [['jmp', 'Jump_', jmpColor, .75], ['dst', dstLabel, dstColor, 0]]) {
                if (jump[field] === undefined) continue;
                // A Jump belongs at the end of a wrapped measure.
                const anchor = field === 'jmp' ? jmpAnchor : dstAnchor;
                if (!anchor || anchor.page !== pageNumber) continue;
                const key = `${anchor.page}:${anchor.system}:${anchor.bar}`;
                const level = sameSegment ? (field === 'jmp' ? sameBase + 1 : sameBase) : (stackCounts.get(key) || 0);
                if (!sameSegment) stackCounts.set(key, level + 1);
                const system = page.cxs[anchor.system], bars = page.bxs[anchor.system];
                const token = document.createElement('div');
                token.className = 'part-repeat-token';
                token.textContent = label + (index + 1) + joinSuffix;
                const top = Math.max(0, Math.min(...system.cs) - (26 + level * 22) * unit);
                Object.assign(token.style, {
                    position: 'absolute',
                    pointerEvents: 'none',
                    zIndex: '5',
                    color,
                    fontSize: Math.round(16 * unit) + 'px',
                    fontWeight: '700',
                    lineHeight: '1.15',
                    whiteSpace: 'nowrap',
                    background: 'rgba(255, 255, 255, 0.85)',
                    padding: `${Math.round(1 * unit)}px ${Math.round(4 * unit)}px`,
                    borderRadius: `${Math.round(3 * unit)}px`,
                    left: (Math.abs(bars[anchor.bar]) + fraction * (Math.abs(bars[anchor.bar + 1]) - Math.abs(bars[anchor.bar]))) + 'px',
                    top: top + 'px'
                });
                notation.appendChild(token);
                renderedTokens.push(token);
            }
            if (sameKey && jmpAnchor.page === pageNumber) stackCounts.set(sameKey, sameBase + 2);
        });
        for (const mark of api.movementLabels(info)) {
            if (mark.page !== pageNumber) continue;
            const x = Math.abs(page.bxs[mark.system][mark.bar]);
            const bounds = getSystemHitBounds(pageNumber, mark.system, page.cxs[mark.system].cs, x);
            const level = stackCounts.get(mark.page + ':' + mark.system + ':' + mark.bar) || 0;
            const token = document.createElement('div');
            token.className = 'part-repeat-token';
            token.textContent = mark.text;
            if (!token.dataset) token.dataset = {};
            token.dataset.movementStart = String(mark.start);
            token.title = mark.name
                ? `${mark.text} (click to edit or remove)`
                : `${mark.text} (click to add name or remove)`;
            Object.assign(token.style, {
                position: 'absolute', pointerEvents: 'auto', cursor: 'pointer', zIndex: '6', color: 'white',
                fontWeight: 'bold', fontSize: Math.round(15 * unit) + 'px', background: '#087f72',
                padding: `${Math.round(1 * unit)}px ${Math.round(5 * unit)}px`, borderRadius: `${Math.round(3 * unit)}px`,
                whiteSpace: 'nowrap', maxWidth: Math.round(240 * unit) + 'px', overflow: 'hidden', textOverflow: 'ellipsis',
                left: x + 'px',
                top: Math.max(0, bounds.top - (26 + level * 22) * unit) + 'px'
            });
            notation.appendChild(token);
            renderedTokens.push(token);
        }
        const deltaText = info.added < 0 ? `- ${Math.abs(info.added)} skipped` : `+ ${info.added} repeated`;
        const joinedText = info.joined ? ` (${info.joined} joined)` : '';
        status.textContent = pending ? `Jump_${info.jumps.length + 1}: long click the destination measure for Repeat_${info.jumps.length + 1} / To_${info.jumps.length + 1}.`
            : info.jumps.length ? `${info.jumps.length} Jump pair${info.jumps.length === 1 ? '' : 's'}${joinedText} · ${info.printed} printed ${deltaText} = ${info.order.length} measures.`
                : !undo ? '' : 'Long click Jump then destination (in playback order). Alt-click a jump measure to join halves across it. G removes the last pair.';
        if (info.movementStarts.length) status.textContent += ' Movement starts marked: ' + info.movementStarts.length;
        if (undo) undo.disabled = !pending && !info.jumps.length;
    }
    function findMovementToken(target) {
        if (!target) return null;
        if (typeof target.closest === 'function') return target.closest('[data-movement-start]');
        return target.dataset?.movementStart !== undefined ? target : null;
    }
    function pointerAnchor(event) {
        const pt = event.touches?.[0] || event.changedTouches?.[0] || event;
        return { clientX: pt.clientX, clientY: pt.clientY };
    }
    function openMovementEditorFor(printed, anchor) {
        if (typeof api.openMovementEditor !== 'function') return;
        const dataAtOpen = metrics(), docAtOpen = documentKey();
        const info = api.inspect(dataAtOpen);
        const idx = info.movements.findIndex(item => item.start === printed);
        if (idx < 0) return;
        const current = info.movements[idx];
        api.openMovementEditor({
            doc: document,
            win: window,
            anchor,
            label: 'M' + (idx + 1),
            name: current.name,
            onSave(nextName) {
                if (metrics() !== dataAtOpen || documentKey() !== docAtOpen) return;
                try {
                    const latest = api.inspect(dataAtOpen);
                    const entry = latest.movements.find(item => item.start === printed);
                    if (!entry || entry.name === nextName) return;
                    api.setMovement(dataAtOpen, printed, nextName);
                    changed();
                } catch (error) { if (status) status.textContent = error.message; }
            },
            onRemove() {
                if (metrics() !== dataAtOpen || documentKey() !== docAtOpen) return;
                try {
                    if (api.removeMovement(dataAtOpen, printed)) changed();
                } catch (error) { if (status) status.textContent = error.message; }
            }
        });
    }
    function markMovement(event) {
        if (window.opt$$module$synpdf?.synbox || (event.button != null && event.button !== 0)) return;
        const token = findMovementToken(event.target);
        if (!token && !window.MovementModeActive) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        suppressClick = true;
        try {
            if (window.rendering$$module$synpdf || window.metricPrecomputeInProgress$$module$synpdf || window.SynpdfAutoBarlines?.running ||
                metrics()?.length !== window.pdfDoc$$module$synpdf?.numPages + 1) throw Error('Wait for the score to finish loading.');
            if (token) {
                const printed = Number(token.dataset.movementStart);
                if (Number.isInteger(printed) && printed >= 0) openMovementEditorFor(printed, pointerAnchor(event));
                return;
            }
            const point = getNotationPoint(event.touches?.[0] || event);
            const page = Number(window.opt$$module$synpdf.pagenum);
            const hit = api.findMeasureAt(metrics(), page, point.x, point.y,
                (system, x, i) => getSystemHitBounds(page, i, system.cs, x));
            if (!hit) return;
            if (!hit.existing) {
                api.setMovement(metrics(), hit.printed, '');
                changed();
            }
            openMovementEditorFor(hit.printed, pointerAnchor(event));
        } catch (error) { status.textContent = error.message; }
    }
    function handleLongClick(point) {
        if (window.opt$$module$synpdf?.synbox || window.WisActive || window.SisActive || window.YisActive || window.GeometryModeActive || window.NisActive) return false;
        suppressClick = true;
        try {
            if (window.rendering$$module$synpdf || window.metricPrecomputeInProgress$$module$synpdf || window.SynpdfAutoBarlines?.running ||
                metrics()?.length !== window.pdfDoc$$module$synpdf?.numPages + 1) throw Error('Wait for all page metrics before marking jumps.');
            const info = api.inspect(metrics());
            const pageNumber = Number(window.opt$$module$synpdf.pagenum), page = metrics()[pageNumber];
            const hit = info.segments.find(segment => {
                if (segment.page !== pageNumber) return false;
                const bars = page.bxs[segment.system], system = page.cxs[segment.system];
                const bounds = getSystemHitBounds(pageNumber, segment.system, system.cs, point.xInNotation);
                return point.xInNotation >= Math.abs(bars[segment.bar]) && point.xInNotation <= Math.abs(bars[segment.bar + 1]) &&
                    point.yInNotation >= bounds.top && point.yInNotation <= bounds.bottom;
            });
            if (!hit) return true;
            syncPending(metrics(), info);
            if (!pending) pending = {
                jmp: hit.printed,
                shape: info.shape,
                document: documentKey(),
                anchor: api.measureAnchor ? api.measureAnchor(metrics(), hit.printed, true, info) : null
            };
            else {
                api.save(metrics(), [...info.jumps, { jmp: pending.jmp, dst: hit.printed }]);
                pending = null;
            }
            changed();
        } catch (error) { if (status) status.textContent = error.message; }
        return true;
    }
    function handleAltClick(point) {
        if (window.opt$$module$synpdf?.synbox || window.WisActive || window.SisActive || window.YisActive || window.GeometryModeActive || window.NisActive) return false;
        if (pending?.document === documentKey()) return false;
        if (!api.metadata(metrics())) return false;
        try {
            if (window.rendering$$module$synpdf || window.metricPrecomputeInProgress$$module$synpdf || window.SynpdfAutoBarlines?.running ||
                metrics()?.length !== window.pdfDoc$$module$synpdf?.numPages + 1) return false;
            const info = api.inspect(metrics());
            if (!info.jumps.length) return false;
            const pageNumber = Number(window.opt$$module$synpdf.pagenum), page = metrics()[pageNumber];
            const exactHits = new Set(), nearHits = new Set();
            for (const segment of info.segments) {
                if (segment.page !== pageNumber) continue;
                const bars = page.bxs[segment.system], system = page.cxs[segment.system];
                const bounds = getSystemHitBounds(pageNumber, segment.system, system.cs, point.xInNotation);
                if (point.yInNotation < bounds.top || point.yInNotation > bounds.bottom) continue;
                const left = Math.abs(bars[segment.bar]), right = Math.abs(bars[segment.bar + 1]);
                if (point.xInNotation >= left && point.xInNotation <= right) exactHits.add(segment.printed);
                else if (point.xInNotation >= left - 10 && point.xInNotation <= right + 10) nearHits.add(segment.printed);
            }
            const hits = exactHits.size ? exactHits : nearHits;
            if (!hits.size) return false;
            let matchIndex = -1;
            for (let i = info.jumps.length - 1; i >= 0; i--) {
                if (hits.has(info.jumps[i].jmp) || hits.has(info.jumps[i].dst)) { matchIndex = i; break; }
            }
            if (matchIndex < 0) return false;
            const updated = info.jumps.map((jump, i) => i === matchIndex
                ? (jump.join ? { jmp: jump.jmp, dst: jump.dst } : { jmp: jump.jmp, dst: jump.dst, join: true })
                : { ...jump });
            api.save(metrics(), updated);
            changed();
            return true;
        } catch (error) {
            if (status) status.textContent = error.message;
            return true;
        }
    }
    function validateSubmission() {
        api.closeMovementEditor?.({ commit: true });
        if (pending?.document === documentKey()) throw Error('Add the destination mark or remove the pending Jump before submitting the part.');
        if (api.metadata(metrics())) api.inspect(metrics());
    }
    window.SynpdfPartJumpEditor = { handleLongClick, handleAltClick, refresh, validateSubmission };
    document.addEventListener('DOMContentLoaded', function () {
        notation = document.getElementById('notation');
        if (!notation) return;
        status = document.getElementById('part-jump-status');
        if (!status) {
            undo = document.createElement('button');
            const panel = document.createElement('div');
            panel.id = 'part-jump-controls';
            panel.style.cssText = 'padding:6px 10px;font-size:12px;';
            status = document.createElement('span');
            status.setAttribute('role', 'status');
            undo.type = 'button'; undo.textContent = 'Remove repeat marks (G)';
            undo.style.marginLeft = '8px'; undo.addEventListener('click', removeLast);
            panel.append(status, undo);
            const toolbar = document.getElementById('pdf-edit-toolbar');
            if (toolbar) toolbar.after(panel); else notation.before(panel);
        }
        notation.addEventListener('mousedown', markMovement, true);
        notation.addEventListener('touchstart', markMovement, {capture:true, passive:false});
        notation.addEventListener('mousedown', () => { suppressClick = false; }, true);
        notation.addEventListener('touchstart', () => { suppressClick = false; }, true);
        notation.addEventListener('click', event => {
            if (!suppressClick) return;
            suppressClick = false;
            event.preventDefault(); event.stopImmediatePropagation();
        }, true);
        document.addEventListener('keydown', event => {
            if (isEditorKeyboardInput(event) || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || window.opt$$module$synpdf?.synbox) return;
            if (event.key === 'g') { event.preventDefault(); removeLast(); }
        });
        document.addEventListener('submit', event => {
            if (event.target.id !== 'addnewmetricform') return;
            try { validateSubmission(); }
            catch (error) { event.preventDefault(); event.stopImmediatePropagation(); status.textContent = error.message; }
        }, true);
        const observer = new MutationObserver(() => {
            if (queued) return;
            queued = true;
            setTimeout(() => { queued = false; refresh(); }, 0);
        });
        observer.observe(notation, { childList: true });
        document.addEventListener('synpdf:part-jumps-changed', refresh);
        refresh();
    });
})();
