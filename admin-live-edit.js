
/**
 * Admin Live Edit Script
 * Loaded dynamically on "Enable Admin Tools"
 */

(function startLiveEdit(retried = false) {
    // The player can stay open across a release. Its score helper is loaded at
    // page startup, while Live Edit is fetched only when the admin enables it.
    const api = window.SynpdfPartJumps;
    if (typeof api?.toggleMovementAt !== 'function' || typeof api?.movementLabels !== 'function' ||
        typeof api?.setMovement !== 'function' || typeof api?.removeMovement !== 'function' ||
        typeof api?.findMeasureAt !== 'function' || typeof api?.movementLinks !== 'function' ||
        typeof api?.openMovementEditor !== 'function') {
        const failed = () => {
            document.getElementById('admin-live-edit-script')?.remove();
            alert('Live Edit could not load the score tools. Open Live Edit again to retry.');
        };
        if (retried) return failed();
        const script = document.createElement('script');
        script.src = '/js/part-jumps.js?v=12-live-' + Date.now();
        script.onload = () => startLiveEdit(true);
        script.onerror = failed;
        document.body.appendChild(script);
        return;
    }
    console.log("Admin Live Edit Script Loaded");

    let liveEditActive = false;
    let liveEditMode = "barline";
    let exactBoundariesMode = false;
    let systemStartPoint = null;
    let savedMetricArr = null;
    let barlinePress = null;
    let pendingJump = null;
    let suppressClick = false;
    let markSignature = '';
    let markMetrics = null;
    let repeatTokens = [];
    const pendingCorrections = new WeakMap();

    // Create UI elements
    const saveBtn = document.createElement("button");
    saveBtn.id = "live-edit-save-btn";
    saveBtn.textContent = "Save Changes";
    saveBtn.style.cssText = "position: fixed; bottom: 80px; right: 20px; z-index: 10000; padding: 10px 20px; background: #d9534f; color: white; border: none; border-radius: 4px; display: none; cursor: pointer; font-weight: bold; box-shadow: 0 4px 6px rgba(0,0,0,0.1);";
    document.body.appendChild(saveBtn);

    const indicator = document.createElement("div");
    indicator.id = "live-edit-indicator";
    indicator.textContent = "EDIT MODE: BARLINES (Q)";
    indicator.style.cssText = "position: fixed; top: 10px; right: 20px; z-index: 10000; padding: 5px 10px; background: rgba(0,0,0,0.7); color: #0f0; font-family: monospace; border-radius: 4px; display: none; pointer-events: none;";
    document.body.appendChild(indicator);

    const jumpNotice = document.createElement("div");
    jumpNotice.id = "live-edit-jump-notice";
    jumpNotice.style.cssText = "position: fixed; top: 44px; right: 20px; z-index: 10000; max-width: 340px; padding: 6px 10px; background: rgba(185,28,28,0.92); color: #fff; font: 12px/1.35 sans-serif; border-radius: 4px; display: none; pointer-events: none;";
    document.body.appendChild(jumpNotice);

    function showJumpError(message) {
        if (message) jumpStatus.textContent = message;
        jumpNotice.textContent = message || '';
        jumpNotice.style.display = message && liveEditActive ? 'block' : 'none';
    }

    const controlsHelp = document.createElement("section");
    controlsHelp.id = "live-edit-controls-help";
    controlsHelp.style.cssText = "margin-top: 16px; padding-top: 12px; border-top: 1px solid currentColor; font-size: 13px; line-height: 1.5; cursor: default;";
    controlsHelp.innerHTML = '<strong>Live edit controls</strong>' +
        '<ul style="margin: 8px 0; padding-left: 18px;">' +
        '<li><b>Q</b>: click to add or remove barlines.</li>' +
        '<li><b>E</b>: add or remove an interior barline and queue the correction for single-staff CNN training on save.</li>' +
        '<li><b>S</b>: click between barlines to split a measure.</li>' +
        '<li><b>W</b>: click two corners to draw a system.</li>' +
        '<li><b>Shift + W</b>: draw exact system boundaries.</li>' +
        '<li><b>Shift+M</b>: click the first measure of a movement or variation to mark and optionally name it. Click an M label to rename or remove it.</li>' +
        '<li><b>Shift-click</b>: split a measure in barline mode.</li>' +
        '<li><b>Alt-click in Q mode</b>: click a jump measure to join/unjoin halves across the jump, or click the last barline on a line to link across lines.</li>' +
        '<li><b>Long click</b>: mark Jump, then long click the destination measure in playback order (Q mode).</li>' +
        '<li><b>G</b>: remove the last jump pair, or the pending Jump.</li></ul>' +
        '<p style="margin: 0;">Press the current mode key again to stop editing. Use Save Changes to save your edits.</p>';
    const jumpStatus = document.createElement('div');
    jumpStatus.id = 'live-edit-jump-status';
    jumpStatus.style.cssText = 'margin-top:8px;';
    jumpStatus.setAttribute?.('role', 'status');
    controlsHelp.appendChild(jumpStatus);
    const movementModeBtn = document.createElement('button');
    movementModeBtn.id = 'live-edit-movement-btn';
    movementModeBtn.type = 'button';
    movementModeBtn.textContent = 'Edit Movement Labels (Shift+M)';
    movementModeBtn.style.cssText = 'margin-top:8px;padding:6px 10px;border-radius:6px;border:1px solid #087f72;background:#087f72;color:#fff;font-size:12px;font-weight:600;cursor:pointer;';
    movementModeBtn.addEventListener('click', () => setLiveEditMode('movement'));
    controlsHelp.appendChild(movementModeBtn);
    document.getElementById("sidecontent")?.appendChild(controlsHelp);

    // Timing edits belong to the recording, independently of score geometry.
    const movements = document.getElementById('movements-section');
    if (movements && window.MW?.player && !location.pathname.endsWith('/preview-editor.php')) {
        installTimingControls(window.MW.player);
    }

    function installTimingControls(player) {
        const panel = document.createElement('section');
        panel.id = 'live-edit-timing';
        panel.style.cssText = 'flex:none;margin:10px 0;padding:10px;border:1px solid var(--home-line);border-radius:8px;font:13px/1.4 system-ui;color:var(--home-ink);background:var(--home-surface);cursor:default';
        panel.innerHTML = `
            <strong>Recording timing</strong>
            <label style="display:block;margin-top:8px" for="live-edit-offset">Offset (seconds)</label>
            <div style="display:flex;gap:6px;margin:4px 0 10px">
                <input id="live-edit-offset" type="number" step="0.01" required style="width:0;min-width:0;flex:1;padding:5px;font:inherit;background:var(--home-soft);color:inherit;border:1px solid var(--home-strong-line);border-radius:5px">
                <button type="button" id="live-edit-save-offset">Save Offset</button>
            </div>
            <b>Ctrl + Shift + ← / →</b> moves the highlighted measure and all later measures 0.1 s earlier or later.
            <div style="display:flex;gap:6px;margin-top:8px">
                <button type="button" id="live-edit-save-times">Save Timings</button>
                <button type="button" id="live-edit-undo-time">Undo shift</button>
            </div>
            <div role="status" style="margin-top:5px;font-variant-numeric:tabular-nums"></div>`;
        movements.before(panel);
        const input = panel.querySelector('input');
        const status = panel.querySelector('[role=status]');
        const saveOffset = panel.querySelector('#live-edit-save-offset');
        const saveTimes = panel.querySelector('#live-edit-save-times');
        const undo = panel.querySelector('#live-edit-undo-time');
        for (const button of [saveOffset, saveTimes, undo]) {
            button.style.cssText = 'padding:5px 8px;border:1px solid var(--home-strong-line);border-radius:5px;font:inherit;font-weight:600';
        }
        let draft = null, anchor = null;

        function refresh(message) {
            if (!draft) return;
            input.disabled = draft.saving;
            saveOffset.disabled = draft.saving || !input.validity.valid || input.valueAsNumber === draft.savedOffset;
            saveTimes.disabled = draft.saving || !draft.shifts.size;
            undo.disabled = draft.saving || !draft.history.length;
            for (const button of [saveOffset, saveTimes, undo]) {
                const primary = !button.disabled && button !== undo;
                button.style.background = primary ? 'var(--home-teal)' : 'var(--home-soft)';
                button.style.color = primary ? 'var(--home-surface)' : 'var(--home-muted)';
                button.style.cursor = button.disabled ? 'default' : 'pointer';
                button.style.opacity = button.disabled ? '0.65' : '1';
            }
            if (message !== undefined) status.textContent = message;
        }

        function bindRecording() {
            const id = Number(player.recordingId);
            const row = player.pieceData?.recordings?.find(item => Number(item.recording_id) === id);
            const times = window.deTijden$$module$synpdf;
            anchor = null;
            draft = null;
            panel.hidden = true;
            if (!row || !times?.length || player.recordingData?.times_arr_data || row.youtube_id !== player.recordingData?.youtube_id ||
                !row.times_url || !Number.isFinite(window.offset$$module$synpdf)) return;
            draft = { id, row, times, savedOffset: Number(row.offset_js), shifts: new Map(), history: [], saving: false };
            input.value = window.offset$$module$synpdf.toFixed(2);
            panel.hidden = controlsHelp.hidden;
            refresh('');
        }
        bindRecording();
        document.addEventListener('synpdf:recording-loaded', bindRecording);
        new MutationObserver(() => { panel.hidden = !draft || controlsHelp.hidden; })
            .observe(controlsHelp, { attributes: true, attributeFilter: ['hidden'] });

        function ready() {
            return draft && !draft.saving && !player.switching && !panel.hidden &&
                draft.id === Number(player.recordingId) && draft.times === window.deTijden$$module$synpdf &&
                draft.row.youtube_id === player.recordingData?.youtube_id;
        }

        function pending() {
            return draft && (draft.saving || draft.shifts.size || draft.savedOffset !== window.offset$$module$synpdf);
        }
        window.addEventListener('beforeunload', event => {
            if (!pending()) return;
            event.preventDefault();
            event.returnValue = true;
        });
        document.addEventListener('change', event => {
            const id = event.target.id;
            if (!['recordings-dropdown', 'instruments-dropdown'].includes(id) || !pending()) return;
            if (!draft.saving && confirm('Discard unsaved recording timing and offset changes?')) return;
            event.stopImmediatePropagation();
            event.target.value = id === 'recordings-dropdown' ? draft.id : player.metricArrId;
        }, true);

        input.addEventListener('input', () => {
            if (!ready()) return;
            if (input.validity.valid) {
                window.offset$$module$synpdf = window.offset_js$$module$synpdf = input.valueAsNumber;
                refresh('Previewing offset');
            } else refresh('Enter seconds to two decimal places.');
        });
        input.addEventListener('keydown', event => {
            if (event.key === 'Escape' && ready()) {
                input.value = draft.savedOffset.toFixed(2);
                input.dispatchEvent(new Event('input'));
                refresh('Offset restored.');
            }
            if (event.key === 'Enter') input.blur();
        });

        function shift(index, step, reverse = false) {
            const { times, shifts, history } = draft;
            const point = times[index];
            if (!point || point.end || index === times.length - 1) return refresh('Select a measure first.');
            if (index === 0) return refresh('Use Offset to move the entire recording.');
            const move = t => Math.round(t * 1000 + step * 100) / 1000;
            if (move(point.t) <= times[index - 1].t) return refresh('Cannot move past the previous measure.');
            const last = times.at(-1);
            const fixedEnd = last.end || last.t === 9999;
            if (fixedEnd && move(times.at(-2).t) >= last.t) return refresh('Cannot move past the end.');
            for (let i = index; i < times.length - Number(fixedEnd); i++) times[i].t = move(times[i].t);
            const total = (shifts.get(index) || 0) + step;
            if (total) shifts.set(index, total);
            else shifts.delete(index);
            if (reverse) history.pop();
            else history.push({ index, step });
            refresh(`Measure ${point.mix + 1} onward · ${total > 0 ? '+' : ''}${(total / 10).toFixed(1)} s`);
        }

        document.addEventListener('keydown', event => {
            if (!event.ctrlKey || !event.shiftKey || event.altKey || event.metaKey || event.isComposing ||
                event.defaultPrevented || event.target?.isContentEditable || event.target?.closest?.('input,textarea,select') ||
                !['ArrowLeft', 'ArrowRight'].includes(event.key) || !ready()) return;
            event.preventDefault();
            // Keep repeated nudges on the same occurrence even if playback moves on.
            anchor ??= window.detix$$module$synpdf;
            shift(anchor, event.key === 'ArrowLeft' ? -1 : 1);
        });
        document.addEventListener('keyup', event => {
            if (!event.ctrlKey || !event.shiftKey) anchor = null;
        });
        window.addEventListener('blur', () => { anchor = null; });
        undo.addEventListener('click', () => {
            if (!ready() || !draft.history.length) return;
            const { index, step } = draft.history.at(-1);
            shift(index, -step, true);
        });

        async function save(field) {
            if (!ready()) return;
            const current = draft;
            const offset = field === 'offset';
            const label = offset ? 'offset' : 'measure timings';
            if (!confirm(`Save only the ${label} for recording #${current.id}?`)) return;
            const form = new FormData();
            form.append('action', 'update_recording_sync');
            form.append('recording_id', current.id);
            form.append('youtube_id', current.row.youtube_id);
            form.append('live_field', field);
            if (offset) {
                form.append('offset_js', input.valueAsNumber.toFixed(2));
                form.append('previous_offset', current.savedOffset);
            } else {
                form.append('times_url', current.row.times_url);
                form.append('shifts', JSON.stringify(Object.fromEntries(current.shifts)));
            }
            current.saving = true;
            refresh('Saving…');
            try {
                const response = await fetch('/editmode/dispatcher.php', {
                    method: 'POST',
                    headers: window.mwCsrfToken ? { 'X-CSRF-Token': window.mwCsrfToken } : {},
                    body: form
                });
                const result = await response.json();
                if (!response.ok || !result.success) throw Error(result.error || 'Save failed.');
                if (current !== draft) return;
                if (offset) {
                    current.savedOffset = Number(result.offset_js);
                    current.row.offset_js = player.recordingData.offset_js = result.offset_js;
                } else {
                    current.row.times_url = player.recordingData.times_url = result.times_url;
                    current.shifts.clear();
                    current.history.length = 0;
                }
                refresh(offset ? 'Offset saved.' : 'Measure timings saved.');
            } catch (error) {
                if (current === draft) refresh(error instanceof SyntaxError ? 'Save not confirmed. Check your login.' : error.message);
            } finally {
                current.saving = false;
                if (current === draft) refresh();
            }
        }
        saveOffset.addEventListener('click', () => save('offset'));
        saveTimes.addEventListener('click', () => save('timings'));
    }

    function notifyMovementsChanged() {
        window.refreshMovementsSidebar?.();
        if (typeof CustomEvent === 'function') {
            document.dispatchEvent?.(new CustomEvent('synpdf:movements-changed'));
        }
    }

    function findMovementToken(target) {
        if (!target) return null;
        if (typeof target.closest === 'function') return target.closest('[data-movement-start]');
        return target.dataset?.movementStart !== undefined ? target : null;
    }

    function openMovementLabelEditor(metrics, printed, anchor) {
        const jumpApi = window.SynpdfPartJumps;
        if (!jumpApi || typeof jumpApi.openMovementEditor !== 'function') return;
        const info = jumpApi.inspect(metrics);
        const idx = info.movements.findIndex(item => item.start === printed);
        if (idx < 0) return;
        const current = info.movements[idx];
        const partAtOpen = partIdentity();
        jumpApi.openMovementEditor({
            doc: document,
            win: window,
            anchor,
            label: 'M' + (idx + 1),
            name: current.name,
            onSave(nextName) {
                const liveMetrics = window.deMetriek$$module$synpdf || window.metric_arr$$module$synpdf;
                if (liveMetrics !== metrics || partIdentity() !== partAtOpen) return;
                try {
                    const latest = jumpApi.inspect(metrics);
                    const entry = latest.movements.find(item => item.start === printed);
                    if (!entry) return;
                    if (entry.name === nextName) return;
                    jumpApi.setMovement(metrics, printed, nextName);
                    showJumpError('');
                    drawRepeatMarks();
                    notifyMovementsChanged();
                } catch (error) { showJumpError(error.message); }
            },
            onRemove() {
                const liveMetrics = window.deMetriek$$module$synpdf || window.metric_arr$$module$synpdf;
                if (liveMetrics !== metrics || partIdentity() !== partAtOpen) return;
                try {
                    if (jumpApi.removeMovement(metrics, printed)) {
                        showJumpError('');
                        drawRepeatMarks();
                        notifyMovementsChanged();
                    }
                } catch (error) { showJumpError(error.message); }
            }
        });
    }

    // Save Logic
    saveBtn.addEventListener("click", function () {
        if (saveBtn.disabled) return;
        if (!confirm("Are you sure you want to save these changes to the live database?")) return;
        saveToDatabase();
    });

    // Toggle Logic
    document.addEventListener("keydown", function (e) {
        // Ignore if typing in an input
        if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target?.tagName) || e.target?.isContentEditable ||
            e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;

        const key = (e.key || "").toLowerCase();

        if (e.key === 'M' || (key === 'm' && e.shiftKey)) {
            e.preventDefault?.();
            if (!e.repeat) setLiveEditMode("movement");
        } else if (key === "q") {
            setLiveEditMode("barline");
        } else if (key === "e" && !e.repeat) {
            e.preventDefault?.();
            setLiveEditMode("correction");
        } else if (key === "s") {
            setLiveEditMode("split");
        } else if (key === "w") {
            setLiveEditMode("system", e.shiftKey);
        } else if (key === 'g' && liveEditActive && !e.repeat) {
            e.preventDefault?.();
            removeRepeatMarks();
        }
    });

    function updateIndicator() {
        if (liveEditMode === "movement") {
            indicator.textContent = "M · Movement starts";
            return;
        }
        if (liveEditMode === "split") {
            indicator.textContent = "EDIT MODE: SPLIT (S)";
            return;
        }
        if (liveEditMode === "system") {
            indicator.textContent = exactBoundariesMode
                ? "EDIT MODE: SYSTEMS EXACT (SHIFT+W)"
                : "EDIT MODE: SYSTEMS (W)";
            return;
        }
        indicator.textContent = liveEditMode === "correction"
            ? "EDIT MODE: CNN CORRECTIONS (E)" : "EDIT MODE: BARLINES (Q)";
    }

    function resetModeState() {
        systemStartPoint = null;
        barlinePress = null;
        pendingJump = null;
        suppressClick = false;
    }

    function setLiveEditMode(mode, exactMode) {
        window.SynpdfPartJumps?.closeMovementEditor?.({ commit: true });
        const nextExactBoundariesMode = mode === "system" ? !!exactMode : false;
        const isSameMode = liveEditActive
            && liveEditMode === mode
            && exactBoundariesMode === nextExactBoundariesMode;

        if (mode !== liveEditMode) resetModeState();
        liveEditMode = mode;
        exactBoundariesMode = nextExactBoundariesMode;
        updateIndicator();

        if (isSameMode) {
            liveEditActive = false;
            resetModeState();
        } else {
            liveEditActive = true;
        }

        console.log("Live Edit Mode:", liveEditActive ? liveEditMode.toUpperCase() : "OFF");
        controlsHelp.hidden = !liveEditActive;

        if (liveEditActive) {
            indicator.style.display = "block";
            saveBtn.style.display = "block";
            document.body.style.cursor = "crosshair";
            document.getElementById("notation").style.cursor = "crosshair";

            // Disable player interactions if possible, or just override them
            // The main player uses mousedown/touchstart on canvas. We will intercept.
        } else {
            indicator.style.display = "none";
            jumpNotice.style.display = "none";
            saveBtn.style.display = "none";
            document.body.style.cursor = "default";
            document.getElementById("notation").style.cursor = "default";
            resetModeState();
        }
        drawRepeatMarks();
    }

    // Interaction Logic (Intercept pointer presses on notation)
    const notation = document.getElementById("notation");

    function getPointerClientCoords(event) {
        const touch = event.touches && event.touches[0]
            ? event.touches[0]
            : (event.changedTouches && event.changedTouches[0] ? event.changedTouches[0] : null);
        if (touch) {
            return { clientX: touch.clientX, clientY: touch.clientY };
        }
        return { clientX: event.clientX, clientY: event.clientY };
    }

    function handleLiveEditPointer(event) {
        if (!liveEditActive) return;
        if (event.type === "mousedown" && event.button !== 0) return;

        event.preventDefault();
        if (typeof event.stopImmediatePropagation === "function") {
            event.stopImmediatePropagation();
        }
        event.stopPropagation();
        suppressClick = true;
        barlinePress = null;

        const metrics = window.deMetriek$$module$synpdf || window.metric_arr$$module$synpdf;
        savedMetricArr = null;
        const movementToken = findMovementToken(event.target);
        if (movementToken) {
            const printed = Number(movementToken.dataset.movementStart);
            if (Number.isInteger(printed) && printed >= 0) {
                try {
                    if (window.rendering$$module$synpdf) throw Error('Wait for the score to finish loading.');
                    openMovementLabelEditor(metrics, printed, getPointerClientCoords(event));
                } catch (error) { showJumpError(error.message); }
            }
            return;
        }
        if (liveEditMode === 'movement') {
            const ctx = getEventContext(event);
            if (!ctx) return;
            try {
                if (window.rendering$$module$synpdf) throw Error('Wait for the score to finish loading.');
                const hit = window.SynpdfPartJumps.findMeasureAt(metrics, ctx.pageIdx, ctx.x, ctx.y, getSystemHitBounds);
                if (!hit) return;
                if (!hit.existing) {
                    window.SynpdfPartJumps.setMovement(metrics, hit.printed, '');
                    showJumpError('');
                    drawRepeatMarks();
                    notifyMovementsChanged();
                }
                openMovementLabelEditor(metrics, hit.printed, getPointerClientCoords(event));
            } catch (error) { showJumpError(error.message); }
            return;
        }
        if (metrics?.[1]?.partJumps) {
            try {
                if (!window.SynpdfPartJumps) throw Error('Reload the page before editing a part with Jump / Repeat marks.');
                jumpInfo(metrics);
                if (metrics[1].partJumps) savedMetricArr = JSON.parse(JSON.stringify(metrics));
            } catch (error) { alert(error.message); return; }
        }

        if (event.altKey && (liveEditMode === "barline" || liveEditMode === "correction")) {
            if (liveEditMode === "barline") handleWrappedMeasureMark(event);
        } else if (liveEditMode === "system") {
            handleSystem(event);
        } else if (liveEditMode === "split" || event.shiftKey) {
            handleSplit(event);
        } else {
            const coords = getPointerClientCoords(event);
            const ctx = getEventContext(event);
            if (ctx) barlinePress = { started: Date.now(), coords, ctx, metrics,
                part: partIdentity(), event: { target: event.target, clientX: coords.clientX, clientY: coords.clientY } };
        }
    }

    // Use capture so we beat the main player handlers.
    notation.addEventListener("mousedown", handleLiveEditPointer, true);
    notation.addEventListener("touchstart", handleLiveEditPointer, { capture: true, passive: false });
    document.addEventListener('mousemove', trackBarlinePress, true);
    document.addEventListener('touchmove', trackBarlinePress, { capture: true, passive: false });
    document.addEventListener('mouseup', finishBarlinePress, true);
    document.addEventListener('touchend', finishBarlinePress, { capture: true, passive: false });
    document.addEventListener('touchcancel', () => { barlinePress = null; }, true);
    document.addEventListener('scroll', () => { barlinePress = null; }, true);
    notation.addEventListener('click', event => {
        if (!suppressClick) return;
        suppressClick = false;
        event.preventDefault(); event.stopImmediatePropagation();
    }, true);

    function partIdentity() {
        return window.MW?.player?.metricArrId || window.currentMetricArrGlobal ||
            window.currentRecordingFullData?.metric_arr_id ||
            (window.location?.search && new URLSearchParams(window.location.search).get('metricArrId')) || '';
    }

    function jumpInfo(metrics) {
        const api = window.SynpdfPartJumps;
        if (!api) throw Error('Reload the page to add Jump / Repeat marks.');
        if (api.forEditing) return api.forEditing(metrics);
        // An already-open viewer may still have the previous helper loaded.
        try { return api.inspect(metrics); }
        catch (_error) {
            api.layout(metrics);
            delete metrics[1].partJumps;
            return api.inspect(metrics);
        }
    }

    function trackBarlinePress(event) {
        if (!barlinePress) return;
        const coords = getPointerClientCoords(event);
        if (Math.abs(coords.clientX - barlinePress.coords.clientX) + Math.abs(coords.clientY - barlinePress.coords.clientY) > 10) barlinePress = null;
    }

    function finishBarlinePress(event) {
        const press = barlinePress;
        if (!press) return;
        trackBarlinePress(event);
        if (!barlinePress) return;
        barlinePress = null;
        event.preventDefault(); event.stopImmediatePropagation(); event.stopPropagation();
        if (!liveEditActive || press.metrics !== window.deMetriek$$module$synpdf || press.part !== partIdentity()) return;
        if (liveEditMode === 'correction') {
            handleBarline(press.event, true);
        } else if (liveEditMode === 'barline') {
            if (Date.now() - press.started > 500) addRepeatMark(press.ctx);
            else handleBarline(press.event);
        }
    }

    function addRepeatMark(ctx) {
        savedMetricArr = null;
        try {
            const api = window.SynpdfPartJumps, metrics = window.deMetriek$$module$synpdf;
            if (!api) throw Error('Reload the page to add Jump / Repeat marks.');
            if (markMetrics !== metrics) { pendingJump = null; markMetrics = metrics; markSignature = ''; }
            const info = jumpInfo(metrics), page = metrics[ctx.pageIdx];
            const hit = info.segments.find(segment => {
                if (segment.page !== ctx.pageIdx) return false;
                const bars = page.bxs[segment.system], bounds = getSystemHitBounds(page.cxs[segment.system], ctx.x);
                return bounds && ctx.y >= bounds.top - 10 && ctx.y <= bounds.bottom + 10 &&
                    ctx.x >= Math.abs(bars[segment.bar]) && ctx.x <= Math.abs(bars[segment.bar + 1]);
            });
            if (!hit) return;
            if (pendingJump && (pendingJump.metrics !== metrics || pendingJump.part !== partIdentity() || pendingJump.shape !== info.shape)) pendingJump = null;
            if (!pendingJump) pendingJump = { jmp: hit.printed, metrics, part: partIdentity(), shape: info.shape };
            else {
                api.save(metrics, [...info.jumps, { jmp: pendingJump.jmp, dst: hit.printed }]);
                pendingJump = null;
                refreshPlayer();
            }
            showJumpError('');
            drawRepeatMarks();
        } catch (error) { showJumpError(error.message); }
    }

    function removeRepeatMarks() {
        barlinePress = null;
        savedMetricArr = null;
        showJumpError('');
        if (pendingJump) pendingJump = null;
        else {
            const metrics = window.deMetriek$$module$synpdf, saved = metrics?.[1]?.partJumps;
            if (!saved) return;
            try {
                const info = window.SynpdfPartJumps.inspect(metrics);
                window.SynpdfPartJumps.save(metrics, saved.jumps.slice(0, -1), { version: info.version });
            } catch (_error) { delete metrics[1].partJumps; }
            refreshPlayer();
        }
        drawRepeatMarks();
    }

    function drawRepeatMarks() {
        const metrics = window.deMetriek$$module$synpdf;
        if (markMetrics !== metrics || (pendingJump && pendingJump.part !== partIdentity())) {
            pendingJump = null; markMetrics = metrics; markSignature = '';
        }
        let info;
        try { if (window.SynpdfPartJumps) info = jumpInfo(metrics); }
        catch (error) { jumpStatus.textContent = error.message; }
        if (pendingJump && pendingJump.shape !== info?.shape) pendingJump = null;
        const marks = info ? info.jumps.map(jump => ({ ...jump })) : [];
        if (pendingJump) marks.push({ jmp: pendingJump.jmp });
        const placements = [];
        const stackCounts = new Map();
        marks.forEach((jump, index) => {
            const jmpSegment = info.segments.filter(s => s.printed === jump.jmp).at(-1);
            const dstSegment = jump.dst === undefined ? null : info.measures[jump.dst];
            const sameSegment = Boolean(dstSegment && jmpSegment === dstSegment);
            const dstLabel = jump.dst !== undefined && jump.dst > jump.jmp ? 'To_' : 'Repeat_';
            const joinSuffix = jump.join ? ' (join)' : '';
            const jmpColor = jump.join ? '#7c3aed' : 'blue';
            const dstColor = jump.join ? '#7c3aed' : 'red';
            const sameKey = sameSegment && jmpSegment ? `${jmpSegment.page}:${jmpSegment.system}:${jmpSegment.bar}` : null;
            const sameBase = sameKey ? (stackCounts.get(sameKey) || 0) : 0;
            for (const [field, label, color, fraction] of [['jmp','Jump_',jmpColor,.75], ['dst',dstLabel,dstColor,0]]) {
                if (jump[field] === undefined) continue;
                const segment = field === 'jmp' ? jmpSegment : dstSegment;
                const canvas = document.getElementById('canvas' + segment.page);
                if (!canvas) continue;
                const key = `${segment.page}:${segment.system}:${segment.bar}`;
                const level = sameSegment ? (field === 'jmp' ? sameBase + 1 : sameBase) : (stackCounts.get(key) || 0);
                if (!sameSegment) stackCounts.set(key, level + 1);
                const page = metrics[segment.page], bars = page.bxs[segment.system];
                const x = Math.abs(bars[segment.bar]) + fraction * (Math.abs(bars[segment.bar + 1]) - Math.abs(bars[segment.bar]));
                const bounds = getSystemHitBounds(page.cxs[segment.system], x);
                const scale = canvas.getBoundingClientRect().width / metrics[0];
                if (!(scale > 0)) continue;
                placements.push({ text: label + (index + 1) + joinSuffix, color,
                    left: (canvas.offsetLeft || 0) + x * scale,
                    top: (canvas.offsetTop || 0) + bounds.top * scale - 25 - level * 15 });
            }
            if (sameKey && document.getElementById('canvas' + jmpSegment.page)) stackCounts.set(sameKey, sameBase + 2);
        });
        if (info?.movementStarts?.length) {
            for (const mark of window.SynpdfPartJumps.movementLabels(info)) {
                const canvas = document.getElementById('canvas' + mark.page);
                if (!canvas) continue;
                const page = metrics[mark.page], x = Math.abs(page.bxs[mark.system][mark.bar]);
                const scale = canvas.getBoundingClientRect().width / metrics[0];
                const bounds = getSystemHitBounds(page.cxs[mark.system], x);
                const level = stackCounts.get(mark.page + ':' + mark.system + ':' + mark.bar) || 0;
                if (bounds && scale > 0) placements.push({ text: mark.text, color: '#087f72',
                    isMovement: true, movementStart: mark.start, movementName: mark.name,
                    left: (canvas.offsetLeft || 0) + x * scale,
                    top: (canvas.offsetTop || 0) + Math.max(0, bounds.top * scale - 25 - level * 16) });
            }
        }
        const container = document.getElementById('notation-scroll') || notation;
        const tokensIntact = !liveEditActive || (
            repeatTokens.length === placements.length &&
            repeatTokens.every(token => typeof token.isConnected === 'boolean'
                ? token.isConnected
                : (container?.children ? container.children.includes(token) : true))
        );
        const signature = JSON.stringify([liveEditActive, liveEditMode, partIdentity(), placements, metrics?.[1]?.partJumps, pendingJump?.jmp]);
        if (signature === markSignature && tokensIntact) return;
        markSignature = signature;
        repeatTokens.forEach(token => token.remove?.()); repeatTokens = [];
        if (!liveEditActive) return;
        if (info) {
            const deltaText = info.added < 0 ? `- ${Math.abs(info.added)} skipped` : `+ ${info.added} repeated`;
            const joinedText = info.joined ? ` (${info.joined} joined)` : '';
            jumpStatus.textContent = liveEditMode === 'movement'
                ? `Click a measure to mark and name a movement, or click an M label to edit or remove it. ${info.movementStarts.length} marked. Use Save Changes to keep them.`
                : pendingJump ? `Jump_${info.jumps.length + 1}: long click the destination measure for Repeat_${info.jumps.length + 1} / To_${info.jumps.length + 1}.`
                : info.jumps.length ? `${info.jumps.length} Jump pair${info.jumps.length === 1 ? '' : 's'}${joinedText} · ${info.printed} printed ${deltaText} = ${info.order.length} measures.`
                    : 'Long click Jump then destination (in playback order). Alt-click a jump measure to join halves across it. G removes jump marks.';
        }
        placements.forEach(placement => {
            const token = document.createElement('div');
            token.className = 'live-edit-repeat-token'; token.textContent = placement.text;
            if (placement.isMovement) {
                if (!token.dataset) token.dataset = {};
                token.dataset.movementStart = String(placement.movementStart);
                token.title = placement.movementName
                    ? `${placement.text} (click to edit or remove)`
                    : `${placement.text} (click to add name or remove)`;
                Object.assign(token.style, { position:'absolute', pointerEvents:'auto', cursor:'pointer', zIndex:'6',
                    background:'#087f72', color:'#ffffff', fontWeight:'600', padding:'1px 6px', borderRadius:'4px',
                    whiteSpace:'nowrap', maxWidth:'220px', overflow:'hidden', textOverflow:'ellipsis',
                    left:placement.left+'px', top:placement.top+'px', fontSize:'13px',
                    boxShadow:'0 1px 3px rgba(0,0,0,0.2)' });
            } else {
                Object.assign(token.style, { position:'absolute', pointerEvents:'none', zIndex:'5', color:placement.color,
                    left:placement.left+'px', top:placement.top+'px', fontSize:'14px' });
            }
            container.appendChild(token); repeatTokens.push(token);
        });
    }

    if (typeof MutationObserver !== 'undefined') {
        let scheduled = false;
        const observer = new MutationObserver(() => {
            if ((!liveEditActive && repeatTokens.length === 0) || scheduled) return;
            scheduled = true;
            requestAnimationFrame(() => { scheduled = false; drawRepeatMarks(); });
        });
        observer.observe(notation, { childList:true, subtree:true, attributes:true, attributeFilter:['style'] });
        const scroller = document.getElementById('notation-scroll');
        if (scroller && scroller !== notation) observer.observe(scroller, { childList:true });
        window.addEventListener('resize', () => {
            if (liveEditActive || repeatTokens.length > 0) drawRepeatMarks();
        });
    }


    // --- Core Editing Logic Prototypes (Ported) ---

    function resolveCanvasFromEvent(event) {
        const coords = getPointerClientCoords(event);
        let target = event.target;
        if (target && target.tagName === 'CANVAS' && target.id.startsWith('canvas')) {
            return target;
        }

        if (target && typeof target.closest === 'function') {
            const closestCanvas = target.closest('canvas[id^="canvas"]');
            if (closestCanvas) return closestCanvas;
        }

        if (typeof document.elementsFromPoint === 'function') {
            const hitStack = document.elementsFromPoint(coords.clientX, coords.clientY);
            for (const el of hitStack) {
                if (el && el.tagName === 'CANVAS' && el.id && el.id.startsWith('canvas')) {
                    return el;
                }
            }
        }

        return null;
    }

    function getEventContext(event) {
        let target = resolveCanvasFromEvent(event);
        if (!target) {
            return null;
        }

        const pageIdx = parseInt(target.id.replace('canvas', ''));
        if (isNaN(pageIdx)) return null;

        // Metric data is stored in logical page-width coordinates, not canvas buffer pixels.
        // The viewer renders canvases at higher DPR internally, so map from displayed CSS size
        // back into metric-space instead of using target.width/height.
        const metricArr = window.deMetriek$$module$synpdf || window.metric_arr$$module$synpdf;
        const logicalPageWidth = Array.isArray(metricArr) && typeof metricArr[0] === 'number'
            ? metricArr[0]
            : target.offsetWidth;
        const scale = logicalPageWidth / target.getBoundingClientRect().width;

        const coords = getPointerClientCoords(event);
        const rect = target.getBoundingClientRect();
        const x = (coords.clientX - rect.left) * scale;
        const y = (coords.clientY - rect.top) * scale;

        return { x, y, pageIdx };
    }

    function refreshPlayer() {
        let applied = true;
        if (savedMetricArr) {
            try {
                window.SynpdfPartJumps.rebase(savedMetricArr, window.deMetriek$$module$synpdf || window.metric_arr$$module$synpdf);
            } catch (error) {
                window.deMetriek$$module$synpdf = window.metric_arr$$module$synpdf = savedMetricArr;
                alert(error.message);
                applied = false;
            }
            savedMetricArr = null;
        }
        // Geometry edits do not need a new PDF viewer or playback cursor.
        if (typeof window.refreshMetricGeometry$$module$synpdf === 'function') {
            window.refreshMetricGeometry$$module$synpdf();
        } else {
            console.error("refreshMetricGeometry not found!");
        }
        drawRepeatMarks();
        notifyMovementsChanged();
        return applied;
    }

    function handleBarline(event, logForCnn = false) {
        const ctx = getEventContext(event);
        if (!ctx) return;
        const { x, y, pageIdx } = ctx;

        // Ensure we operate on the global metric array
        let metricArr = window.deMetriek$$module$synpdf || window.metric_arr$$module$synpdf;

        if (!metricArr || !metricArr[pageIdx]) {
            console.error("No metric data found for page " + pageIdx);
            return;
        }

        const pageData = metricArr[pageIdx];

        // Ensure cxs exists
        if (!pageData.cxs) {
            console.error("No cxs data for page " + pageIdx);
            return;
        }

        // Find which system (cxs) was clicked
        for (let j = 0; j < pageData.cxs.length; j++) {
            const system = pageData.cxs[j];
            const bounds = getSystemHitBounds(system, x);
            if (!bounds) continue;

            // Expand hit area slightly
            if (y >= bounds.top - 10 && y <= bounds.bottom + 10) {
                const bxs_group = pageData.bxs[j];
                const removedIndex = bxs_group.findIndex(bar => Math.abs(x - Math.abs(bar)) <= 5);
                const removed = removedIndex >= 0;
                const correctionX = removed ? Math.abs(bxs_group[removedIndex]) : x;
                const interior = correctionX > Math.abs(bxs_group[0]) && correctionX < Math.abs(bxs_group.at(-1));
                const restSplit = system.restSplitXs?.includes(correctionX);
                if (removed) {
                    bxs_group.splice(removedIndex, 1);
                    if (restSplit) system.restSplitXs = system.restSplitXs.filter(split => split !== correctionX);
                } else {
                    bxs_group.push(x);
                    bxs_group.sort((a, b) => Math.abs(a) - Math.abs(b));
                }

                updateSystemBarlineBounds(system, bxs_group);
                const isTwoStaffCnnDivisi = !!(system.autoDivisi && system.autoDivisi.cnn);
                const allowCnnLog = (!system.autoDivisi && !system.trainingDivisi) || isTwoStaffCnnDivisi;
                if (refreshPlayer() && logForCnn && interior && !restSplit && allowCnnLog) {
                    const staff = getSystemHitBounds(system, correctionX);
                    // Keep the event in the storage width even if the viewer is zoomed.
                    const scale = 1000 / metricArr[0];
                    const part = partIdentity();
                    let pending = pendingCorrections.get(metricArr);
                    if (pending?.part !== part) {
                        pending = { part, events: [] };
                        pendingCorrections.set(metricArr, pending);
                    }
                    const ev = { page: pageIdx, x: Math.round(correctionX * scale * 10) / 10,
                        y: Math.round((staff.top + staff.bottom) / 2 * scale * 10) / 10, label: removed ? 0 : 1 };
                    if (isTwoStaffCnnDivisi) ev.divisi = 1;
                    pending.events.push(ev);
                }
                return;
            }
        }
    }

    function handleSplit(event) {
        const ctx = getEventContext(event);
        if (!ctx) return;
        const { x, y, pageIdx } = ctx;

        let metricArr = window.deMetriek$$module$synpdf || window.metric_arr$$module$synpdf;
        if (!metricArr || !metricArr[pageIdx]) return;

        const pageData = metricArr[pageIdx];

        for (let j = 0; j < pageData.cxs.length; j++) {
            const system = pageData.cxs[j];
            const bounds = getSystemHitBounds(system, x);
            if (bounds && y >= bounds.top - 10 && y <= bounds.bottom + 10) {
                let bxs_group = pageData.bxs[j];

                // Find enclosing barlines
                let closestLeft = null;
                let closestRight = null;

                for (let i = 0; i < bxs_group.length; i++) {
                    const barlineX = Math.abs(bxs_group[i]);
                    if (barlineX < x) closestLeft = barlineX;
                    else if (barlineX > x) {
                        closestRight = barlineX;
                        break;
                    }
                }

                if (closestLeft === null || closestRight === null) {
                    alert('Could not find two points to split between');
                    return;
                }

                let countStr = prompt("Enter number of measures to split into:", "2");
                if (countStr === null) return; // Cancelled

                let count = parseInt(countStr);
                if (isNaN(count) || count < 2) return;

                const step = (closestRight - closestLeft) / count;

                for (let i = 1; i < count; i++) {
                    let newX = closestLeft + (i * step);
                    // Avoid duplicates if they somehow exist, though unlikely with math
                    if (!bxs_group.some(existingX => Math.abs(existingX - newX) < 0.001)) {
                        bxs_group.push(newX);
                        (system.restSplitXs ||= []).push(newX);
                    }
                }

                bxs_group.sort((a, b) => Math.abs(a) - Math.abs(b));
                refreshPlayer();
                return;
            }
        }
    }

    function toggleJumpJoin(ctx, metrics) {
        const api = window.SynpdfPartJumps;
        if (!api || !api.metadata(metrics) || pendingJump) return false;
        try {
            const info = jumpInfo(metrics), page = metrics[ctx.pageIdx];
            if (!info.jumps.length) return false;
            const exactHits = new Set(), nearHits = new Set();
            for (const segment of info.segments) {
                if (segment.page !== ctx.pageIdx) continue;
                const bars = page.bxs[segment.system], bounds = getSystemHitBounds(page.cxs[segment.system], ctx.x);
                if (!bounds || ctx.y < bounds.top - 10 || ctx.y > bounds.bottom + 10) continue;
                const left = Math.abs(bars[segment.bar]), right = Math.abs(bars[segment.bar + 1]);
                if (ctx.x >= left && ctx.x <= right) exactHits.add(segment.printed);
                else if (ctx.x >= left - 10 && ctx.x <= right + 10) nearHits.add(segment.printed);
            }
            const hits = exactHits.size ? exactHits : nearHits;
            if (!hits.size) return false;
            let matchIndex = -1;
            for (let i = info.jumps.length - 1; i >= 0; i--) {
                if (hits.has(info.jumps[i].jmp) || hits.has(info.jumps[i].dst)) { matchIndex = i; break; }
            }
            if (matchIndex < 0) return false;
            savedMetricArr = null;
            const updated = info.jumps.map((jump, i) => i === matchIndex
                ? (jump.join ? { jmp: jump.jmp, dst: jump.dst } : { jmp: jump.jmp, dst: jump.dst, join: true })
                : { ...jump });
            api.save(metrics, updated);
            showJumpError('');
            refreshPlayer();
            drawRepeatMarks();
            return true;
        } catch (error) {
            showJumpError(error.message);
            return true;
        }
    }

    function handleWrappedMeasureMark(event) {
        const ctx = getEventContext(event);
        if (!ctx) return;
        const { x, y, pageIdx } = ctx;
        const metricArr = window.deMetriek$$module$synpdf || window.metric_arr$$module$synpdf;
        const pageData = metricArr?.[pageIdx];
        if (!pageData?.cxs) return;
        const link = window.SynpdfPartJumps?.wrappedMeasureLink;
        if (!link) {
            jumpStatus.textContent = 'Reload the page to link a wrapped measure.';
            return;
        }
        let wrapEdit = null;
        for (let index = 0; index < pageData.cxs.length; index++) {
            const bounds = getSystemHitBounds(pageData.cxs[index], x);
            if (!bounds || y < bounds.top || y > bounds.bottom) continue;
            wrapEdit = link(metricArr, pageIdx, index, x);
            if (wrapEdit) break;
        }
        if (wrapEdit?.marked) {
            wrapEdit.toggle();
            if (refreshPlayer() !== false) jumpStatus.textContent = 'Measure unlinked.';
            return;
        }
        if (toggleJumpJoin(ctx, metricArr)) return;
        if (wrapEdit) {
            wrapEdit.toggle();
            if (refreshPlayer() !== false) {
                jumpStatus.textContent = wrapEdit.marked ? 'Measure unlinked.' : 'Measure linked across lines.';
            }
            return;
        }
        jumpStatus.textContent = 'Alt-click a jump measure to join halves across it, or the last barline on a line to link across lines.';
    }

    function getSystemSortTop(system) {
        if (system && Array.isArray(system.csl) && system.csl.length) return system.csl[0];
        if (system && Array.isArray(system.csr) && system.csr.length) return system.csr[0];
        if (system && Array.isArray(system.cs) && system.cs.length) return system.cs[0];
        return 0;
    }

    function getSystemHitBounds(system, x) {
        const cs = Array.isArray(system?.cs) ? system.cs : [];
        if (!cs.length) {
            return null;
        }

        if (Array.isArray(system?.csl) && Array.isArray(system?.csr) &&
            system.csl.length === system.csr.length &&
            system.csl.length >= 2 &&
            system.xs &&
            system.xs.x2 !== system.xs.x1) {
            const ratio = (x - system.xs.x1) / (system.xs.x2 - system.xs.x1);
            const ys = system.csl.map((_, idx) => {
                const left = system.csl[idx];
                const right = system.csr[idx];
                if (typeof left === "number" && typeof right === "number") {
                    return left + ((right - left) * ratio);
                }
                return cs[Math.min(idx, cs.length - 1)];
            });
            return {
                top: Math.min(...ys),
                bottom: Math.max(...ys)
            };
        }

        return {
            top: Math.min(...cs),
            bottom: Math.max(...cs)
        };
    }

    function updateSystemBarlineBounds(system, bars) {
        if (bars.length < 2) return;
        const x1 = Math.abs(bars[0]), x2 = Math.abs(bars[bars.length - 1]);
        const previous = system.xs;
        if (previous && previous.x1 === x1 && previous.x2 === x2) return;
        if (previous && previous.x2 !== previous.x1 &&
            Array.isArray(system.csl) && Array.isArray(system.csr) &&
            system.csl.length >= 2 && system.csl.length === system.csr.length &&
            (system.cs.length === 2 || system.cs.length === system.csl.length)) {
            const left = system.csl, right = system.csr;
            // Edge coordinates belong to xs. Re-evaluate both edges at the new
            // boundaries so existing notes/measure boxes retain their slope.
            const at = x => left.map((y, i) => y + (right[i] - y) * (x - previous.x1) / (previous.x2 - previous.x1));
            system.csl = at(x1);
            system.csr = at(x2);
            const middle = system.csl.map((y, i) => (y + system.csr[i]) / 2);
            system.cs = system.cs.length === 2 ? [middle[0], middle[middle.length - 1]] : middle;
        }
        system.xs = { x1, x2 };
    }

    function handleSystem(event) {
        const ctx = getEventContext(event);
        if (!ctx) return;

        if (!systemStartPoint) {
            systemStartPoint = {
                x: ctx.x,
                y: ctx.y,
                pageIdx: ctx.pageIdx
            };
            console.log("System start point set:", systemStartPoint);
            return;
        }

        if (systemStartPoint.pageIdx !== ctx.pageIdx) {
            systemStartPoint = {
                x: ctx.x,
                y: ctx.y,
                pageIdx: ctx.pageIdx
            };
            console.warn("System draw restarted on different page:", systemStartPoint.pageIdx);
            return;
        }

        const metricArr = window.deMetriek$$module$synpdf || window.metric_arr$$module$synpdf;
        const pageData = metricArr?.[ctx.pageIdx];
        if (!pageData) {
            systemStartPoint = null;
            return;
        }

        pageData.cxs = Array.isArray(pageData.cxs) ? pageData.cxs : [];
        pageData.bxs = Array.isArray(pageData.bxs) ? pageData.bxs : [];

        const startX = Math.min(systemStartPoint.x, ctx.x);
        const endX = Math.max(systemStartPoint.x, ctx.x);
        const startY = Math.min(systemStartPoint.y, ctx.y);
        const endY = Math.max(systemStartPoint.y, ctx.y);
        const midX = Math.round((startX + endX) / 2);

        const overlappingIndexes = [];
        for (let j = 0; j < pageData.cxs.length; j++) {
            const bounds = getSystemHitBounds(pageData.cxs[j], midX);
            if (!bounds) continue;
            if (bounds.bottom >= startY && bounds.top <= endY) {
                overlappingIndexes.push(j);
            }
        }

        for (let i = overlappingIndexes.length - 1; i >= 0; i--) {
            const index = overlappingIndexes[i];
            pageData.cxs.splice(index, 1);
            pageData.bxs.splice(index, 1);
        }

        let newBarlines = [];
        let optimizedCs = null;

        try {
            if (typeof window.detectBarlinesInRect === "function") {
                const res = window.detectBarlinesInRect(startY, endY, startX, endX, event.shiftKey);
                if (res && Array.isArray(res.barlines)) {
                    newBarlines = res.barlines;
                    if (!exactBoundariesMode && Array.isArray(res.cs)) {
                        optimizedCs = res.cs;
                    }
                } else if (Array.isArray(res)) {
                    newBarlines = res;
                }
            }
        } catch (error) {
            console.error("System auto-detection failed:", error);
        }

        const finalCs = (!exactBoundariesMode && optimizedCs && optimizedCs.length === 5)
            ? optimizedCs
            : [startY, endY];

        pageData.cxs.push({
            cs: finalCs,
            csl: finalCs.slice(),
            csr: finalCs.slice(),
            xs: { x1: startX, x2: endX }
        });

        pageData.bxs.push(newBarlines && newBarlines.length ? newBarlines : [startX, endX]);

        const oldCxsOrder = [...pageData.cxs];
        pageData.cxs.sort((a, b) => getSystemSortTop(a) - getSystemSortTop(b));
        pageData.bxs = pageData.cxs.map(system => pageData.bxs[oldCxsOrder.indexOf(system)]);

        systemStartPoint = null;
        refreshPlayer();
    }

    function saveToDatabase() {
        window.SynpdfPartJumps?.closeMovementEditor?.({ commit: true });
        if (pendingJump && (pendingJump.metrics !== window.deMetriek$$module$synpdf || pendingJump.part !== partIdentity())) pendingJump = null;
        if (pendingJump) {
            alert('Add the destination mark or press G to remove the pending Jump before saving.');
            return;
        }
        const metricArr = window.deMetriek$$module$synpdf;
        if (!metricArr) {
            alert("No data to save.");
            return;
        }

        // Deep clone current viewer data and let the server normalize it back to 1000-wide storage.
        let dataToSave = JSON.parse(JSON.stringify(metricArr));
        if (dataToSave[1]?.partJumps) {
            try {
                if (!window.SynpdfPartJumps) throw Error('Reload the page before saving a part with Jump / Repeat marks.');
                jumpInfo(dataToSave);
            } catch (error) { alert(error.message); return; }
        }

        const metricArrId = partIdentity();
        if (!metricArrId) {
            alert("Could not identify Metric Array ID (Global or URL). Cannot save.");
            return;
        }

        // POST to backend
        const formData = new FormData();
        formData.append('action', 'update_metric_arr');
        formData.append('metric_arr_id', metricArrId);
        formData.append('metric_arr_data', JSON.stringify(dataToSave));
        const pending = pendingCorrections.get(metricArr);
        const corrections = pending?.part === metricArrId ? pending.events : null;
        const correctionCount = corrections?.length || 0;
        if (correctionCount) formData.append('cnn_corrections', JSON.stringify(corrections));

        // Disable button during save
        saveBtn.textContent = "Saving...";
        saveBtn.disabled = true;

        fetch('update_monkeywrench_metric_arr.php', {
            method: 'POST',
            headers: window.mwCsrfToken ? { 'X-CSRF-Token': window.mwCsrfToken } : {},
            body: formData
        })
            .then(async res => {
                const responseText = await res.text();
                let data = null;
                try {
                    data = JSON.parse(responseText);
                } catch (parseError) {
                    throw new Error(`HTTP ${res.status} ${res.statusText}${responseText ? ': ' + responseText.slice(0, 300) : ''}`);
                }
                if (!res.ok) {
                    throw new Error(data.message || `HTTP ${res.status} ${res.statusText}`);
                }
                return data;
            })
            .then(data => {
                if (data.success) {
                    corrections?.splice(0, correctionCount);
                    const queued = data.cnn_corrections_saved;
                    alert(queued
                        ? `Saved changes and queued ${queued} barline correction${queued === 1 ? '' : 's'} for CNN training.`
                        : (data.cnn_corrections_message || "Saved successfully!"));
                } else {
                    alert("Error saving: " + data.message);
                }
            })
            .catch(err => {
                console.error(err);
                alert("Save failed: " + err.message);
            })
            .finally(() => {
                saveBtn.textContent = "Save Changes";
                saveBtn.disabled = false;
            });
    }

})();
