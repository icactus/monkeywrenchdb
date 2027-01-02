/* Focused score corrections for YubSync. No page/detection shortcuts are installed. */
(function () {
    'use strict';
    const SynpdfPartJumps = typeof module !== 'undefined' && module.exports
        ? require('../../js/part-jumps.js') : window.SynpdfPartJumps;
    const copy = value => JSON.parse(JSON.stringify(value));
    const origin = (page, system) => `${page}:${system}`;
    function bounds(system, x) {
        const ratio = (x - system.xs.x1) / (system.xs.x2 - system.xs.x1 || 1);
        // Saved metrics compress cs to top/bottom while retaining all edge lines.
        const hasEdges = system.csl?.length >= 2 && system.csl.length === system.csr?.length;
        const left = hasEdges ? system.csl : system.cs, right = hasEdges ? system.csr : system.cs;
        const ys = left.map((y, i) => y + (right[i] - y) * ratio);
        return { top: Math.min(...ys), bottom: Math.max(...ys) };
    }
    function hit(page, x, y, barlineMode = false) {
        return page.cxs.findIndex(system => {
            const b = bounds(system, x);
            const margin = barlineMode ? 10 : 6;
            return (barlineMode || (x >= system.xs.x1 - margin && x <= system.xs.x2 + margin)) &&
                y >= b.top - margin && y <= b.bottom + margin;
        });
    }
    function sortPage(page, owners) {
        const order = page.cxs.map((_, i) => i).sort((a, b) => bounds(page.cxs[a], page.cxs[a].xs.x1).top - bounds(page.cxs[b], page.cxs[b].xs.x1).top);
        const systems = page.cxs, bars = page.bxs, prior = owners.slice();
        page.cxs = order.map(i => systems[i]);
        page.bxs = order.map(i => bars[i]);
        owners.splice(0, owners.length, ...order.map(i => prior[i]));
    }
    function merge(page, owners, sourceIndex, selection) {
        if (sourceIndex < 0 || selection.length < 2 || !selection.includes(sourceIndex)) return false;
        const bars = page.bxs[sourceIndex].slice();
        if (bars.length < 2 || !bars.every(Number.isFinite) || Math.abs(bars.at(-1)) <= Math.abs(bars[0])) return false;
        const xs = { x1: Math.abs(bars[0]), x2: Math.abs(bars.at(-1)) };
        const left = selection.map(i => bounds(page.cxs[i], xs.x1));
        const right = selection.map(i => bounds(page.cxs[i], xs.x2));
        const csl = [Math.min(...left.map(b => b.top)), Math.max(...left.map(b => b.bottom))];
        const csr = [Math.min(...right.map(b => b.top)), Math.max(...right.map(b => b.bottom))];
        const system = { cs: csl.map((y, i) => (y + csr[i]) / 2), csl, csr, xs, trainingDivisi: true };
        const source = page.cxs[sourceIndex];
        if (source.restSplitXs) system.restSplitXs = source.restSplitXs.slice();
        if (source.tacetXs) system.tacetXs = source.tacetXs.slice();
        const lineage = [...new Set(selection.flatMap(i => owners[i]))];
        selection.slice().sort((a, b) => b - a).forEach(i => { page.cxs.splice(i, 1); page.bxs.splice(i, 1); owners.splice(i, 1); });
        page.cxs.push(system); page.bxs.push(bars); owners.push(lineage);
        sortPage(page, owners);
        return true;
    }
    // Mirror knip's signed continuation handling, including the final stop marker.
    function measures(metrics, lineage) {
        const result = [];
        for (let p = 1; p < metrics.length; p++) {
            metrics[p].bxs.forEach((bars, s) => {
                for (let b = 0; b < bars.length - 1; b++) {
                    if (bars[b] < 0 && result.length) continue;
                    result.push({ page: p, x: Math.abs(bars[b]), owners: lineage?.[p]?.[s] || [origin(p, s)] });
                }
            });
        }
        if (result.length) result.push({ end: true });
        return result;
    }
    function playbackMeasures(metrics, lineage) {
        const printed = measures(metrics, lineage);
        if (!metrics[1]?.partJumps?.jumps?.length) return printed;
        // Repeated visits share the same printed anchor. Match each pass separately.
        const visits = new Map();
        const expanded = SynpdfPartJumps.inspect(metrics).order.map(index => {
            const visit = visits.get(index) || 0;
            visits.set(index, visit + 1);
            return { ...printed[index], visit };
        });
        return expanded.concat({ end: true });
    }
    function remapSession(metrics, draft, lineage, state, beforeLineage, { wrappedEdit, jumpEdit } = {}) {
        const before = playbackMeasures(metrics, beforeLineage), after = playbackMeasures(draft, lineage);
        const byOwner = new Map();
        after.forEach((next, index) => {
            if (next.end) return;
            next.owners.forEach(owner => {
                const key = `${next.page}/${owner}/${next.visit || 0}`;
                if (!byOwner.has(key)) byOwner.set(key, []);
                byOwner.get(key).push({ x: next.x, index });
            });
        });
        const mapping = before.map(old => {
            if (old.end) return after.length - 1;
            const matches = new Set(old.owners.flatMap(owner => byOwner.get(`${old.page}/${owner}/${old.visit || 0}`) || [])
                .filter(next => Math.abs(old.x - next.x) < 0.75).map(next => next.index));
            // Distinguish a removed anchor from an ambiguous match across repeats.
            if (!matches.size) return -1;
            if (matches.size === 1) return matches.values().next().value;
        });
        let conflict = false;
        function required(index) {
            if (index === -1) return -1;
            if (!Number.isInteger(index) || mapping[index] === undefined || mapping[index] < 0) {
                conflict = true; return -1;
            }
            return mapping[index];
        }
        const seen = new Map();
        // knip pads the array for preview/navigation. Only lastSynced identifies
        // real recordings; never retain or validate generated future timestamps.
        const recorded = state.times.slice(0, Math.max(0, state.lastSynced + 1));
        let times = recorded.map((point, i) => {
            const mix = required(point.mix);
            // Unlinking restores a boundary with no timestamp of its own.
            // Keep the later timestamps tied to their existing printed anchors.
            if ((i === 0 && point.mix === 0 && mix !== 0) ||
                (!wrappedEdit && i > 0 && point.mix === recorded[i - 1].mix + 1 && mix !== required(recorded[i - 1].mix) + 1) ||
                (seen.has(mix) && seen.get(mix) !== point.mix))
                conflict = true;
            seen.set(mix, point.mix);
            return { ...point, mix };
        });
        const repeats = state.repeats.map(repeat => ({ ...repeat, jmp: required(repeat.jmp),
            ...(repeat.dst === undefined ? {} : { dst: required(repeat.dst) }) }));
        const current = mapping[state.demix];
        const preview = !state.sync && state.lastSynced < 0;
        if ((wrappedEdit || jumpEdit) && conflict) {
            const removed = recorded.find(point => mapping[point.mix] === -1);
            if (removed) {
                const measure = `Measure ${removed.mix + 1} on page ${before[removed.mix].page}`;
                throw new Error(`${measure} already has a timestamp. Select it and use Backspace to clear timing from there before changing the score.`);
            }
            throw new Error('This score correction would move an existing timestamp or repeat mark. Use Backspace to redo the affected timing or clear the recording repeat first.');
        }
        if (conflict && !preview) {
            // Like live edit, a geometry correction must not be rolled back just
            // because these measure numbers already have timestamps. Retain
            // those timestamps; Backspace can redo any affected timing later.
            const last = after.length - 1;
            times = recorded.filter(point => point.end || point.mix === before.length - 1 || point.mix < last)
                .map(point => ({ ...point, mix: point.end || point.mix === before.length - 1 ? last : point.mix }));
            const detix = Math.min(state.detix, times.length - 1);
            const clamp = mix => Math.max(0, Math.min(mix, last));
            return { ...state, times, detix, lastSynced: times.length - 1,
                demix: state.demix < 0 ? -1 : clamp(state.demix),
                repeats: state.repeats.map(repeat => ({ ...repeat, jmp: clamp(repeat.jmp),
                    ...(repeat.dst === undefined ? {} : { dst: clamp(repeat.dst) }) })) };
        }
        if (preview) times = after.map((_, mix) => ({ t: mix * 2, mix }));
        const detix = preview ? Math.max(0, current ?? 0) : Math.min(state.detix, times.length - 1);
        return { ...state, times, repeats, detix, lastSynced: Math.min(state.lastSynced, times.length - 1),
            demix: current >= 0 ? current : (times[detix]?.mix ?? -1) };
    }
    const geometry = { bounds, hit, merge, measures, remapSession };
    if (typeof module !== 'undefined' && module.exports) module.exports = geometry;
    if (typeof document === 'undefined') return;

    const toolbar = document.getElementById('yubsync-edit-toolbar');
    const notation = document.getElementById('notation');
    if (!toolbar || !notation) return;
    const status = document.getElementById('yubsync-edit-status');
    const saveButton = document.getElementById('yubsync-edit-save');
    const cancelButton = document.getElementById('yubsync-edit-cancel');
    const undoButton = document.getElementById('yubsync-edit-undo');
    const splitPopup = document.getElementById('yubsync-split-popup');
    const get = name => window[name + '$$module$synpdf'];
    const set = (name, value) => { window[name + '$$module$synpdf'] = value; };
    const canEdit = () => window.yubsyncCanEditScore === true;
    let session = null, mode = '', first = null, gesture = null, busy = false, savePromise = null;
    let draft, lineage, splitInput = null, pendingJump = null, history = [];
    // Full-score and piano instrument IDs used by the PDF queue. Compact
    // groups can be shorter than the single-staff fitter's height limit.
    const groupedPartIds = new Set([39, 48, 50, 81, 82, 83, 84, 85, 88, 89, 90, 91]);
    const drawing = () => mode === 'w' || mode === 'exact';
    const hints = {
        movement: 'Shift+M · Click the first measure of a movement or variation to mark and optionally name it. Click an M label to edit or remove it.',
        q: 'Q: click to edit a barline. Long-click the same measure twice to repeat it, or long-click From then To. G removes the last score jump. Alt-click the last barline to link or unlink a wrapped measure.',
        w: 'W: click opposite corners or drag around a system. Shift+W keeps your exact boundaries.',
        exact: 'Shift+W: click opposite corners or drag to set exact system boundaries.',
        s: 'S: click a multimeasure rest, then press its measure count. Hold Shift for multiple digits.',
        y: 'Y: click to refit a staff, drag to combine systems using the starting system’s bars, or Ctrl-click to combine the page.'
    };
    function message(text) { status.textContent = text; status.hidden = !text; }
    function cancelSplit() {
        splitInput = null;
        splitPopup.hidden = true;
    }
    function showSplit() {
        splitPopup.textContent = `${splitInput.value || '_'} measures · Shift for multiple digits`;
        splitPopup.hidden = false;
    }
    function applySplit(value) {
        const count = Number(value);
        if (!Number.isInteger(count) || count < 1 || count > 100) {
            message('Enter a whole number from 1 to 100. Escape cancels this split.'); return;
        }
        const selection = splitInput;
        cancelSplit();
        if (count === 1) { message(hints.s); return; }
        commit(selection.page, () => {
            const { left, end, right, index } = selection;
            if ((end - left) / count < 1) throw new Error('Too many divisions for this rest’s width.');
            const page = draft[selection.page];
            const points = Array.from({ length: count - 1 }, (_, i) => left + (i + 1) * (end - left) / count);
            page.bxs[index].splice(right, 0, ...points);
            (page.cxs[index].restSplitXs ||= []).push(...points);
            return true;
        });
    }
    function digit(event) {
        if (/^(Digit|Numpad)[0-9]$/.test(event.code || '')) return event.code.at(-1);
        return /^[0-9]$/.test(event.key) ? event.key : null;
    }
    function update() {
        toolbar.classList.toggle('is-editing', !!session);
        toolbar.setAttribute('aria-busy', String(busy));
        toolbar.querySelectorAll('[data-yub-edit]').forEach(button => {
            button.setAttribute('aria-pressed', String(!!session && (drawing() ? 'w' : mode) === button.dataset.yubEdit));
            button.disabled = busy || !!session?.saved;
        });
        saveButton.disabled = !session || busy || (!history.length && !session.saved);
        cancelButton.disabled = !session || busy || !!session.saved;
        undoButton.disabled = !session || busy || !!session.saved || !history.length || !!history.at(-1).restored;
        saveButton.textContent = busy ? 'Saving…' : session?.storagePending ? 'Retry save' : 'Save changes';
        notation.classList.toggle('yubsync-correcting', !!mode);
    }
    function captureState() {
        const player = get('elmed');
        const time = get('yubchk') ? player.getCurrentTime() : player.currentTime;
        return {
            times: copy(get('deTijden')), offset: get('offset'), lastSynced: get('lastSynced'),
            detix: get('detix'), demix: get('demix'), sync: get('opt').synbox,
            repeats: copy(get('repMaten')), cursor: get('msc_wz').cursorTime,
            mediaTime: time, scrollTop: notation.scrollTop, scrollLeft: notation.scrollLeft,
            windowX: window.scrollX, windowY: window.scrollY
        };
    }
    function begin(nextMode) {
        if (!canEdit()) return;
        if (busy || session?.saved) return;
        window.SynpdfPartJumps?.closeMovementEditor?.({ commit: true });
        cancelSplit();
        if (!session) {
            const context = window.yubsyncMetricContext;
            const canvases = notation.querySelectorAll('canvas[data-pdf-page]');
            if (get('rendering') || !get('pdfDoc')?.numPages || canvases.length !== get('pdfDoc').numPages ||
                !get('msc_wz') || !context || !Number.isInteger(context.metricArrId) || context.metricArrId <= 0 || context.metrics !== get('deMetriek')) {
                message('Load a database score and wait for it to finish rendering before correcting it.'); return;
            }
            if (get('opt').advncd) { message('Score corrections require the normal scrolling score view.'); return; }
            draft = get('deMetriek');
            lineage = draft.map((page, p) => p ? page.cxs.map((_, s) => [origin(p, s)]) : null);
            session = { context: { ...context }, metrics: copy(draft), lineage: copy(lineage) };
            history = [];
        }
        mode = mode === nextMode ? '' : nextMode;
        first = gesture = pendingJump = null;
        if (!mode && !history.length) { finish(); message('Continue syncing.'); return; }
        message(mode ? hints[mode] : 'Changes are active. Continue syncing; submitting the recording saves them.');
        paint(); update();
    }
    function restore(state, metrics) {
        set('deMetriek', metrics); set('metric_arr', metrics);
        window.yubsyncMetricContext.metrics = metrics;
        set('deTijden', copy(state.times)); set('repMaten', copy(state.repeats));
        set('offset', state.offset); set('lastSynced', state.lastSynced);
        set('detix', state.detix); set('demix', state.demix);
        get('opt').synbox = state.sync;
        document.getElementById('synbox').checked = !!state.sync;
        get('refreshMetricGeometry')();
        get('msc_wz').cursorTime = state.cursor;
        // Paint directly: time2x can scroll, select another repeat at an equal
        // timestamp, or signal the end of playback while we are restoring.
        const box = get('deMaten')[state.demix];
        get('msc_wz').maatloper.css(box ? { left: box.x, top: box.y, width: box.w, height: box.h } : { width: 0 });
        get('msc_wz').showSyncInfo();
        cancelAnimationFrame(get('msc_wz').__stm_raf || 0);
        notation.scrollTop = state.scrollTop; notation.scrollLeft = state.scrollLeft;
        window.scrollTo(state.windowX, state.windowY);
    }
    function finish() {
        window.SynpdfPartJumps?.closeMovementEditor?.({ commit: false });
        cancelSplit();
        session = null; mode = ''; first = gesture = pendingJump = null; history = [];
        paint(); update(); document.activeElement?.blur();
    }
    function save() {
        window.SynpdfPartJumps?.closeMovementEditor?.({ commit: true });
        if (savePromise) return savePromise;
        if (!session) return Promise.resolve(true);
        if (!canEdit()) return Promise.resolve(false);
        if (pendingJump !== null) {
            message('Long-click the destination measure or press Escape to cancel the pending score jump before submitting.');
            return Promise.resolve(false);
        }
        if (splitInput) {
            message('Finish entering the measure count, or press Escape to cancel the split before submitting.');
            return Promise.resolve(false);
        }
        savePromise = persist().finally(() => { savePromise = null; });
        return savePromise;
    }
    async function persist() {
        busy = true; update(); message('Saving score corrections…');
        try {
            if (history.length && (!session.saved || session.storagePending)) {
                const body = new FormData();
                body.append('action', 'update_metric_arr');
                body.append('source', 'yubsync');
                body.append('metric_arr_id', session.context.metricArrId);
                body.append('metric_arr_data', JSON.stringify(draft));
                const response = await fetch('/update_monkeywrench_metric_arr.php', {
                    method: 'POST',
                    headers: window.mwCsrfToken ? { 'X-CSRF-Token': window.mwCsrfToken } : {},
                    body
                });
                const result = await response.json();
                if (result.metric_saved || result.success) session.saved = true;
                session.storagePending = session.saved && (!response.ok || !result.success);
                if (!response.ok || !result.success) throw new Error(result.message || `Save failed (${response.status}).`);
            }
            finish(); message('Saved. Continue syncing.');
            return true;
        } catch (error) {
            console.error('[YubSync] Score correction save failed:', error);
            message(session.saved ? `Score saved to the database. ${error.message} Your sync is preserved; retry submitting to finish.` :
                `Save could not be confirmed: ${error.message} Your edits and sync are preserved. Retry to finish saving.`);
            return false;
        } finally { busy = false; update(); }
    }
    function context(event, canvas) {
        const point = event.touches?.[0] || event.changedTouches?.[0] || event;
        if (!canvas) canvas = Array.from(notation.querySelectorAll('canvas[data-pdf-page]')).find(c => {
            const rect = c.getBoundingClientRect();
            return point.clientX >= rect.left && point.clientX <= rect.right && point.clientY >= rect.top && point.clientY <= rect.bottom;
        });
        if (!canvas || (canvas.dataset.pdfState && canvas.dataset.pdfState !== 'ready')) return null;
        const rect = canvas.getBoundingClientRect();
        const scale = Number(draft[0]) / rect.width;
        return { page: Number(canvas.dataset.pdfPage), canvas,
            x: (point.clientX - rect.left) * scale,
            y: (point.clientY - rect.top) * scale };
    }
    function fit(system, canvas, optional = false) {
        const envelope = bounds(system, (system.xs.x1 + system.xs.x2) / 2);
        if (system.cs.length > 5 || envelope.bottom - envelope.top > canvas.width * 0.1) {
            if (optional) return null;
            throw new Error('Click refitting is for a single staff. Drag in Y mode to merge full-score systems.');
        }
        const image = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
        const fitted = window.BarlineDetectV2.buildRenderGeometry(system, image.data, canvas.width * 4, canvas.width);
        if (!fitted && optional) return null;
        if (!fitted) throw new Error('Could not fit those staff lines. Try drawing a tighter staff box.');
        // Retain horizontal barline anchors. Endpoint fits supply the sloping staff envelope.
        system.csl = fitted.left.lines.slice(); system.csr = fitted.right.lines.slice();
        system.cs = system.csl.map((y, i) => (y + system.csr[i]) / 2);
        return image;
    }
    function commit(pageNumber, action, { wrap = null, jumpEdit = false } = {}) {
        if (busy || session?.saved) return;
        // Keep snapshots only for pages the edit can change.
        const backup = { pages: [...new Set([pageNumber, wrap?.nextPage ?? pageNumber])].map(number =>
            ({ number, data: copy(draft[number]), lineage: copy(lineage[number]) })),
            jumps: copy(draft[1].partJumps || null), wrappedEdit: !!wrap, jumpEdit };
        const before = draft.slice(), beforeLineage = lineage.slice(), state = captureState();
        for (const page of backup.pages) {
            before[page.number] = page.data;
            beforeLineage[page.number] = page.lineage;
        }
        // Rebasing an edit on a later page also replaces page one's metadata.
        if (backup.jumps && before[1] === draft[1]) before[1] = { ...before[1], partJumps: backup.jumps };
        try {
            const change = action();
            if (!change) return;
            // Only rebase geometry edits. A repeat edit supplies its own new reading order.
            if (!jumpEdit && backup.jumps) SynpdfPartJumps.rebase(before, draft);
            const mapped = remapSession(before, draft, lineage, state, beforeLineage, backup);
            restore(mapped, draft);
            pendingJump = null;
            history.push(backup); first = null; paint(drawing() ? change : null); update();
            const success = jumpEdit ? change : wrap ? (wrap.marked ? 'Measure unlinked.' : 'Measure linked across lines.') : 'Measure geometry updated.';
            message(`${success} ${hints[mode]} Unsaved corrections: ${history.length}.`);
        } catch (error) {
            for (const page of backup.pages) {
                draft[page.number] = page.data;
                lineage[page.number] = page.lineage;
            }
            if (backup.jumps) draft[1].partJumps = backup.jumps;
            else delete draft[1].partJumps;
            restore(state, draft);
            message(error.message); paint();
        }
    }
    function changeScoreJump(destination) {
        // Only page one's partJumps changes, even for a jump between later pages.
        commit(1, () => {
            const info = SynpdfPartJumps.inspect(draft);
            const removing = destination === undefined;
            if (removing && !info.jumps.length) {
                message('No score jumps to remove. Leave Q mode to edit recording repeats.');
                return false;
            }
            const jumps = removing ? info.jumps.slice(0, -1)
                : [...info.jumps, { jmp: pendingJump, dst: destination }];
            SynpdfPartJumps.save(draft, jumps, { version: info.version });
            const count = SynpdfPartJumps.inspect(draft).order.length;
            const action = removing ? 'Score jump removed' : pendingJump === destination
                ? 'Measure repeated once' : 'Score jump added';
            return `${action} · ${count} measures.`;
        }, { jumpEdit: true });
    }
    function markScoreJump(ctx) {
        try {
            const hit = SynpdfPartJumps.findMeasureAt(draft, ctx.page, ctx.x, ctx.y, bounds);
            if (!hit) { message('Long-click inside a measure to mark a score jump.'); return; }
            if (pendingJump !== null) { changeScoreJump(hit.printed); return; }
            pendingJump = hit.printed;
            paint();
            message('Long-click this measure again to repeat it once, or long-click the destination measure. Escape cancels.');
        } catch (error) { message(error.message); }
    }
    function cancelPendingJump() {
        pendingJump = gesture = null;
        paint(); message(hints.q);
    }
    function findMovementToken(target) {
        if (!target) return null;
        if (typeof target.closest === 'function') return target.closest('[data-movement-start]');
        return target.dataset?.movementStart !== undefined ? target : null;
    }
    function openMovementLabelEditor(printed, anchor, createdUndoEntry = null) {
        if (typeof window.SynpdfPartJumps?.openMovementEditor !== 'function') return;
        const info = SynpdfPartJumps.inspect(draft);
        const idx = info.movements.findIndex(item => item.start === printed);
        if (idx < 0) return;
        const current = info.movements[idx];
        const sessionAtOpen = session;
        SynpdfPartJumps.openMovementEditor({
            doc: document,
            win: window,
            anchor,
            label: 'M' + (idx + 1),
            name: current.name,
            onSave(nextName) {
                if (!session || session !== sessionAtOpen || session.saved || busy) return;
                try {
                    const latest = SynpdfPartJumps.inspect(draft);
                    const entry = latest.movements.find(item => item.start === printed);
                    if (!entry || entry.name === nextName) return;
                    if (!createdUndoEntry) history.push({ movement: true, jumps: copy(draft[1].partJumps || null) });
                    SynpdfPartJumps.setMovement(draft, printed, nextName);
                    paint(); update();
                    message(hints.movement + ' Marked starts: ' + (draft[1].partJumps?.movementStarts?.length || 0));
                } catch (error) { message(error.message); }
            },
            onRemove() {
                if (!session || session !== sessionAtOpen || session.saved || busy) return;
                try {
                    const beforeJumps = copy(draft[1].partJumps || null);
                    if (SynpdfPartJumps.removeMovement(draft, printed)) {
                        history.push({ movement: true, jumps: beforeJumps });
                        paint(); update();
                        message(hints.movement + ' Marked starts: ' + (draft[1].partJumps?.movementStarts?.length || 0));
                    }
                } catch (error) { message(error.message); }
            }
        });
    }
    function act(ctx, event) {
        const page = draft[ctx.page], owners = lineage[ctx.page];
        const index = hit(page, ctx.x, ctx.y, mode === 'q');
        if (mode === 'movement') {
            try {
                const hitMove = SynpdfPartJumps.findMeasureAt(draft, ctx.page, ctx.x, ctx.y, bounds);
                if (!hitMove) return;
                let createdUndo = null;
                if (!hitMove.existing) {
                    const jumps = copy(draft[1].partJumps || null);
                    SynpdfPartJumps.setMovement(draft, hitMove.printed, '');
                    createdUndo = { movement: true, jumps };
                    history.push(createdUndo);
                    paint(); update();
                    message(hints.movement + ' Marked starts: ' + (draft[1].partJumps?.movementStarts?.length || 0));
                }
                openMovementLabelEditor(hitMove.printed, { clientX: event.clientX, clientY: event.clientY }, createdUndo);
            } catch (error) { message(error.message); }
            return;
        }
        if (drawing()) {
            if (!first || first.page !== ctx.page) { first = ctx; paint(); message('W: now click the opposite corner on this page.'); return; }
            const start = first; first = null;
            commit(ctx.page, () => {
                const xs = { x1: Math.min(start.x, ctx.x), x2: Math.max(start.x, ctx.x) };
                const top = Math.min(start.y, ctx.y), bottom = Math.max(start.y, ctx.y);
                if (xs.x2 - xs.x1 < 20 || bottom - top < 8) throw new Error('Draw a box around the staff, from its top-left to bottom-right corner.');
                const selection = page.cxs.flatMap((staff, i) => {
                    if (staff.xs.x2 <= xs.x1 || staff.xs.x1 >= xs.x2) return [];
                    const b = bounds(staff, (xs.x1 + xs.x2) / 2);
                    return b.bottom >= top && b.top <= bottom ? [i] : [];
                });
                const system = { cs: [top, bottom], xs };
                // Five-line fitting is useful for a single staff only. A system
                // redraw must still work with multiple staves or a faint scan.
                const source = selection[0], previous = page.cxs[source];
                const prior = page.bxs[source] || [];
                const grouped = groupedPartIds.has(Number(session.context.partId)) || selection.length > 1 ||
                    previous?.autoFullScore || previous?.autoDivisi || previous?.trainingDivisi || previous?.cs.length > 5;
                const image = mode === 'w' && !grouped && fit(system, ctx.canvas, true);
                let interior;
                if (image) {
                    const detected = window.BarlineDetectV2.findBarLinesV2(system, ctx.canvas.width * 4, image.data, ctx.canvas.width, { classifierMode: 'heuristic' });
                    interior = [...new Set(detected.filter(x => x > xs.x1 + 3 && x < xs.x2 - 3))].sort((a, b) => a - b);
                } else {
                    // Keep the existing measure anchors when adjusting a system
                    // envelope, including signed continuations and manual splits.
                    interior = prior.slice(1, -1).filter(x => Math.abs(x) > xs.x1 && Math.abs(x) < xs.x2);
                    if (previous?.restSplitXs) system.restSplitXs = previous.restSplitXs.filter(x => interior.some(b => Math.abs(b) === x));
                    if (previous?.tacetXs) system.tacetXs = previous.tacetXs.filter(x => x > xs.x1 && x < xs.x2);
                    if (previous?.trainingDivisi || previous?.autoDivisi || selection.length > 1) system.trainingDivisi = true;
                }
                const bars = [prior[0] < 0 ? -Math.max(xs.x1, draft[0] / 10000) : xs.x1,
                    ...interior, prior.at(-1) < 0 ? -xs.x2 : xs.x2];
                const inherited = [...new Set(selection.flatMap(i => owners[i]))];
                if (!inherited.length) inherited.push('draw:' + history.length);
                selection.sort((a, b) => b - a).forEach(i => { page.cxs.splice(i, 1); page.bxs.splice(i, 1); owners.splice(i, 1); });
                page.cxs.push(system); page.bxs.push(bars); owners.push(inherited);
                sortPage(page, owners);
                return { canvas: ctx.canvas, system };
            });
        } else if (index >= 0 && mode === 'q') {
            if (event.altKey) {
                const edit = window.SynpdfPartJumps?.wrappedMeasureLink?.(draft, ctx.page, index, ctx.x);
                if (!edit) {
                    message('Alt-click the last barline on a line with a following staff.');
                    return;
                }
                commit(ctx.page, edit.toggle, { wrap: edit });
                return;
            }
            commit(ctx.page, () => {
                const bars = page.bxs[index];
                const near = bars.findIndex(x => Math.abs(Math.abs(x) - ctx.x) <= 5);
                if (near >= 0) {
                    if (bars.length <= 2) throw new Error('Keep at least the two system boundaries.');
                    const [removed] = bars.splice(near, 1);
                    const staff = page.cxs[index];
                    if (staff.restSplitXs) staff.restSplitXs = staff.restSplitXs.filter(x => x !== Math.abs(removed));
                } else bars.push(ctx.x);
                bars.sort((a, b) => Math.abs(a) - Math.abs(b));
                const system = page.cxs[index];
                const x1 = Math.abs(bars[0]), x2 = Math.abs(bars.at(-1));
                const prev = system.xs;
                if (prev && (prev.x1 !== x1 || prev.x2 !== x2) && prev.x2 !== prev.x1 &&
                    Array.isArray(system.csl) && Array.isArray(system.csr) &&
                    system.csl.length >= 2 && system.csl.length === system.csr.length &&
                    (system.cs.length === 2 || system.cs.length === system.csl.length)) {
                    const left = system.csl, right = system.csr;
                    const at = x => left.map((y, i) => y + (right[i] - y) * (x - prev.x1) / (prev.x2 - prev.x1));
                    system.csl = at(x1);
                    system.csr = at(x2);
                    const middle = system.csl.map((y, i) => (y + system.csr[i]) / 2);
                    system.cs = system.cs.length === 2 ? [middle[0], middle[middle.length - 1]] : middle;
                }
                system.xs = { x1, x2 };
                return true;
            });
        } else if (index >= 0 && mode === 's') {
            const bars = page.bxs[index];
            const right = bars.findIndex(x => Math.abs(x) > ctx.x);
            if (right < 1) return;
            splitInput = { page: ctx.page, index, right, left: Math.abs(bars[right - 1]), end: Math.abs(bars[right]), value: '' };
            splitPopup.style.left = `${Math.max(8, Math.min(event.clientX + 12, window.innerWidth - 240))}px`;
            splitPopup.style.top = `${Math.max(8, Math.min(event.clientY + 12, window.innerHeight - 70))}px`;
            showSplit();
            message(hints.s);
        } else if (index >= 0 && mode === 'y') {
            commit(ctx.page, () => {
                if (event.ctrlKey) return merge(page, owners, index, page.cxs.map((_, i) => i));
                fit(page.cxs[index], ctx.canvas); return true;
            });
        } else if (index < 0) message('Click within the staff lines to change its measures.');
    }
    function paintScoreJumps() {
        const info = SynpdfPartJumps.inspect(draft);
        const canvases = new Map(Array.from(notation.querySelectorAll('canvas[data-pdf-page]'),
            c => [Number(c.dataset.pdfPage), c]));
        const ends = new Map(info.segments.map(segment => [segment.printed, segment]));
        const levels = new Map();
        function label(anchor, text, color) {
            const canvas = canvases.get(anchor.page);
            if (!canvas) return;
            const page = draft[anchor.page], x = Math.abs(page.bxs[anchor.system][anchor.bar]);
            const y = bounds(page.cxs[anchor.system], x).top;
            const level = levels.get(anchor) || 0;
            levels.set(anchor, level + 1);
            const token = document.createElement('span');
            token.className = 'yubsync-edit-overlay';
            token.textContent = text;
            Object.assign(token.style, { position: 'absolute', pointerEvents: 'none', zIndex: 4,
                left: x + 'px', top: ((Number(canvas.dataset.pageOffset) || 0) + Math.max(0, y - 22 * (level + 1))) + 'px',
                fontSize: '14px', fontWeight: 'bold', color: 'white', background: color,
                padding: '1px 4px', borderRadius: '3px', whiteSpace: 'nowrap' });
            notation.appendChild(token);
        }
        info.jumps.forEach(({ jmp, dst, join }, i) => {
            if (jmp === dst) label(ends.get(jmp), `Repeat ${i + 1} ×2`, '#087f72');
            else {
                label(ends.get(jmp), `${join ? 'Join' : 'From'} ${i + 1}`, '#2255aa');
                label(info.measures[dst], `To ${i + 1}`, '#ae3434');
            }
        });
        if (pendingJump !== null) label(ends.get(pendingJump), 'From…', '#2255aa');
    }
    function paint(result) {
        notation.querySelectorAll('.yubsync-edit-overlay').forEach(el => el.remove());
        if (mode === 'q' && (pendingJump !== null || draft[1].partJumps?.jumps?.length)) paintScoreJumps();
        if (mode === 'movement' && draft[1].partJumps?.movementStarts?.length) {
            const info = SynpdfPartJumps.inspect(draft);
            const canvases = new Map(Array.from(notation.querySelectorAll('canvas[data-pdf-page]'),
                c => [Number(c.dataset.pdfPage), c]));
            for (const mark of SynpdfPartJumps.movementLabels(info)) {
                const page = draft[mark.page], canvas = canvases.get(mark.page);
                if (!canvas) continue;
                const x = Math.abs(page.bxs[mark.system][mark.bar]);
                const y = bounds(page.cxs[mark.system], x).top;
                const token = document.createElement('span');
                token.className = 'yubsync-edit-overlay';
                token.textContent = mark.text;
                if (!token.dataset) token.dataset = {};
                token.dataset.movementStart = String(mark.start);
                token.title = mark.name
                    ? `${mark.text} (click to edit or remove)`
                    : `${mark.text} (click to add name or remove)`;
                Object.assign(token.style, { position: 'absolute', pointerEvents: 'auto', cursor: 'pointer', zIndex: 4,
                    left: x + 'px', top: ((Number(canvas.dataset.pageOffset) || 0) + Math.max(0, y - 24)) + 'px',
                    fontSize: '15px', fontWeight: 'bold', color: 'white', background: '#087f72',
                    padding: '1px 5px', borderRadius: '3px', whiteSpace: 'nowrap', maxWidth: '220px',
                    overflow: 'hidden', textOverflow: 'ellipsis' });
                notation.appendChild(token);
            }
        }
        if (!drawing() || (!first && !result)) return;
        // Sync highlights just the playing measure. Show the actual redraw
        // separately, even when editing a different system during playback.
        const { canvas, system } = result || first;
        const scale = draft[0] / canvas.getBoundingClientRect().width;
        const overlay = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        overlay.setAttribute('class', 'yubsync-edit-overlay');
        Object.assign(overlay.style, { position: 'absolute', pointerEvents: 'none', zIndex: 4,
            left: '0', top: (Number(canvas.dataset.pageOffset) || 0) + 'px',
            width: draft[0] + 'px', height: canvas.height + 'px' });
        const shape = document.createElementNS('http://www.w3.org/2000/svg', system ? 'polygon' : 'circle');
        if (system) {
            const { x1, x2 } = system.xs, left = bounds(system, x1), right = bounds(system, x2);
            shape.setAttribute('points', `${x1},${left.top} ${x2},${right.top} ${x2},${right.bottom} ${x1},${left.bottom}`);
            shape.setAttribute('fill', 'none');
            shape.setAttribute('stroke', '#087f72');
            shape.setAttribute('stroke-width', 2 * scale);
        } else {
            shape.setAttribute('cx', first.x);
            shape.setAttribute('cy', first.y);
            shape.setAttribute('r', 4 * scale);
            shape.setAttribute('fill', '#087f72');
        }
        overlay.appendChild(shape);
        notation.appendChild(overlay);
    }
    function block(event) { event.preventDefault(); event.stopImmediatePropagation(); }
    function field(target) { return target?.closest('input:not([type="button"]):not([type="submit"]):not([type="checkbox"]), textarea, select, [contenteditable]:not([contenteditable="false"])'); }
    document.addEventListener('keydown', event => {
        if (!canEdit()) return;
        if (field(event.target) || event.isComposing || event.keyCode === 229 || event.altKey) return;
        const key = event.key.toLowerCase();
        if (event.ctrlKey || event.metaKey) {
            if (session && !event.shiftKey && key === 'z') {
                block(event);
                if (!busy && !event.repeat) {
                    if (pendingJump !== null) cancelPendingJump();
                    else undoButton.click();
                }
            }
            return;
        }
        if (splitInput) {
            const number = digit(event);
            if (event.key === 'Escape') {
                block(event); cancelSplit(); message('Split cancelled. ' + hints.s); return;
            }
            if (event.key === 'Backspace') {
                block(event);
                if (splitInput.value) { splitInput.value = splitInput.value.slice(0, -1); showSplit(); }
                else cancelSplit();
                return;
            }
            if (number !== null) {
                block(event);
                if (!event.repeat) {
                    if (event.shiftKey) { splitInput.value = (splitInput.value + number).slice(0, 3); showSplit(); }
                    else applySplit(number);
                }
                return;
            }
            if (event.key === 'Enter') {
                block(event); if (splitInput.value && !event.repeat) applySplit(splitInput.value); return;
            }
        }
        if (event.key === 'M' || (key === 'm' && event.shiftKey)) {
            block(event); if (!event.repeat) begin('movement'); return;
        }
        if ('qwsy'.includes(key) && key.length === 1) { block(event); if (!event.repeat) begin(key === 'w' && event.shiftKey ? 'exact' : key); return; }
        if (busy) { block(event); return; }
        if (mode === 'q' && (key === 'g' || (pendingJump !== null && key === 'escape'))) {
            block(event);
            if (event.repeat || session.saved) return;
            if (pendingJump !== null) cancelPendingJump();
            else changeScoreJump();
            return;
        }
        if (session && event.key === 'Escape') {
            block(event);
            window.SynpdfPartJumps?.closeMovementEditor?.({ commit: false });
            mode = ''; first = gesture = null;
            if (!history.length) finish();
            paint(); update(); message('Continue syncing. Submitting the recording saves pending corrections.');
        }
    }, true);
    document.addEventListener('keyup', event => {
        if (!canEdit() || !splitInput || field(event.target) || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
        if (event.key === 'Shift' && splitInput.value) { block(event); applySplit(splitInput.value); }
    }, true);
    notation.addEventListener('pointerdown', event => {
        if (!session || (mode !== 'q' && mode !== 'y' && !drawing())) return;
        block(event);
        if (busy || session.saved || (event.button !== undefined && event.button !== 0)) return;
        const ctx = context(event); if (!ctx) return;
        if (mode !== 'y' || !event.ctrlKey) {
            gesture = { ...ctx, clientX: event.clientX, clientY: event.clientY, pointerId: event.pointerId,
                started: event.timeStamp, altKey: event.altKey };
            notation.setPointerCapture(event.pointerId);
        } else act(ctx, event);
    }, true);
    // Q, W and Y use pointer capture for both clicks and drags. Ignore their
    // compatibility mouse/touch events so each gesture is applied only once.
    ['mousedown', 'touchstart'].forEach(type => notation.addEventListener(type, event => {
        if (!session || !mode) return;
        block(event);
        if (mode === 'q' || mode === 'y' || drawing() || busy || session.saved || (event.button !== undefined && event.button !== 0)) return;
        if (mode === 'movement') {
            const token = findMovementToken(event.target);
            if (token) {
                const printed = Number(token.dataset.movementStart);
                const pt = event.touches?.[0] || event;
                if (Number.isInteger(printed) && printed >= 0) openMovementLabelEditor(printed, { clientX: pt.clientX, clientY: pt.clientY });
                return;
            }
        }
        const ctx = context(event);
        if (ctx) act(ctx, event.touches?.[0] || event);
    }, { capture: true, passive: false }));
    function movedInQ(start, event) {
        return Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) > 10;
    }
    notation.addEventListener('pointermove', event => {
        if (mode === 'q' && gesture && gesture.pointerId === event.pointerId && movedInQ(gesture, event)) gesture = null;
    }, true);
    notation.addEventListener('pointerup', event => {
        if (!session || !mode) return;
        block(event);
        if (!gesture || gesture.pointerId !== event.pointerId || busy) return;
        const start = gesture; gesture = null;
        if (mode === 'q') {
            if (movedInQ(start, event) || session.saved) return;
            if (!start.altKey && event.timeStamp - start.started > 500) markScoreJump(start);
            else if (pendingJump !== null) message('Long-click the destination measure or press Escape to cancel the score jump.');
            else act(start, { altKey: start.altKey });
            return;
        }
        const end = context(event, drawing() ? undefined : start.canvas);
        if (!end) return;
        const moved = Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) > 5;
        if (!moved) { act(start, event); return; }
        if (drawing()) {
            if (end.page !== start.page) { message('Finish the box on the same page.'); return; }
            first = start;
            act(end, event);
            return;
        }
        const page = draft[start.page], source = hit(page, start.x, start.y);
        const minY = Math.min(start.y, end.y), maxY = Math.max(start.y, end.y);
        const selected = page.cxs.map((s, i) => ({ i, b: bounds(s, start.x) })).filter(({ b }) => b.bottom >= minY && b.top <= maxY).map(({ i }) => i);
        commit(start.page, () => merge(page, lineage[start.page], source, selected));
    }, true);
    notation.addEventListener('pointercancel', () => { gesture = null; });
    // Legacy player handlers use mouse/touch events, including synthetic compatibility events.
    ['mouseup', 'click', 'dblclick', 'touchend', 'contextmenu'].forEach(type => notation.addEventListener(type, event => {
        if (session && (mode || busy)) block(event);
    }, { capture: true, passive: false }));
    toolbar.querySelectorAll('[data-yub-edit]').forEach(button => button.addEventListener('click', () => { begin(button.dataset.yubEdit); button.blur(); }));
    saveButton.addEventListener('click', save);
    undoButton.addEventListener('click', () => {
        if (!canEdit() || busy || session?.saved || !history.length || history.at(-1).restored) return;
        window.SynpdfPartJumps?.closeMovementEditor?.({ commit: false });
        cancelSplit();
        const prior = history.at(-1), target = draft.slice(), owners = lineage.slice();
        if (prior.movement) {
            if (prior.jumps) draft[1].partJumps = prior.jumps;
            else delete draft[1].partJumps;
            history.pop(); paint(); update(); message('Movement change undone.');
            return;
        }
        for (const page of prior.pages) {
            target[page.number] = copy(page.data);
            owners[page.number] = copy(page.lineage);
        }
        try {
            // Jump metadata lives on page one even when the edited measure does not.
            target[1] = { ...target[1] };
            if (prior.jumps) target[1].partJumps = prior.jumps;
            else delete target[1].partJumps;
            const mapped = remapSession(draft, target, owners, captureState(), lineage, prior);
            restore(mapped, target); draft = target; lineage = owners; history.pop();
            first = gesture = null; paint(); update(); message('Last correction undone.');
        } catch (error) { message(error.message); }
    });
    cancelButton.addEventListener('click', () => {
        if (!canEdit() || !session || busy || session.saved) return;
        window.SynpdfPartJumps?.closeMovementEditor?.({ commit: false });
        try {
            const metrics = copy(session.metrics);
            const mapped = remapSession(draft, metrics, session.lineage, captureState(), lineage, {
                wrappedEdit: history.some(edit => edit.wrappedEdit || edit.restored),
                jumpEdit: history.some(edit => edit.jumpEdit)
            });
            restore(mapped, metrics); finish(); message('Corrections cancelled. Continue syncing.');
        } catch (error) { message(error.message); }
    });
    document.addEventListener('submit', event => {
        if (session && event.target.id !== 'addnewrecordingform' && !toolbar.contains(event.target)) {
            block(event); message('Save or cancel score corrections before loading another score.');
        }
    }, true);
    window.addEventListener('beforeunload', event => {
        if (session && (history.length || busy) && !window.YubSyncProgress?.save()) {
            event.preventDefault(); event.returnValue = '';
        }
    });
    window.YubSyncLiveEdit = {
        get active() { return !!session; }, get busy() { return busy; },
        prepareSubmission: save,
        exportProgress() { return history.length ? { baseline: session.metrics, lineage } : null; },
        restoreProgress(state, metrics, editor) {
            if (busy) throw new Error('Wait for the current save to finish.');
            if (editor && !canEdit()) throw new Error('Only the superuser can restore unsaved score corrections. Sign in with that account to continue.');
            restore(state, metrics); finish();
            if (editor) {
                draft = metrics; lineage = copy(editor.lineage);
                session = { context: { ...window.yubsyncMetricContext }, metrics: copy(editor.baseline),
                    lineage: editor.baseline.map((page, p) => p ? page.cxs.map((_, s) => [origin(p, s)]) : null) };
                history = [{ restored: true }];
                update(); message('Saved progress restored, including local score corrections. Submitting the recording saves them to the database.');
            }
        }
    };
    update();
})();
