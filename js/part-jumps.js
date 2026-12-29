/* Saved part reading order. Recording mix values address the expanded boxes. */
(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.SynpdfPartJumps = api;
})(typeof window === 'undefined' ? null : window, function () {
    'use strict';
    function layout(metrics) {
        if (!Array.isArray(metrics) || metrics.length < 2) throw Error('Wait for all page metrics before marking jumps.');
        const measures = [], segments = [], shape = [];
        for (let p = 1; p < metrics.length; p++) {
            const page = metrics[p];
            if (!page || !Array.isArray(page.bxs) || !Array.isArray(page.cxs) || page.bxs.length !== page.cxs.length) {
                throw Error('Wait for all page metrics before marking jumps.');
            }
            shape.push(page.bxs.map(bars => {
                if (!Array.isArray(bars) || !bars.every(Number.isFinite)) throw Error('Invalid measure geometry.');
                return bars.map(x => x < 0 ? '-' : '+').join('');
            }));
            page.bxs.forEach((bars, system) => {
                for (let bar = 0; bar < bars.length - 1; bar++) {
                    const continuation = bars[bar] < 0 && measures.length > 0;
                    const segment = { page: p, system, bar, printed: continuation ? measures.length - 1 : measures.length };
                    segments.push(segment);
                    if (!continuation) measures.push(segment);
                }
            });
        }
        return { measures, segments, shape: JSON.stringify(shape) };
    }
    function metadata(metrics) { return metrics?.[1]?.partJumps; }
    function inspect(metrics) {
        const data = layout(metrics), saved = metadata(metrics);
        const jumps = saved?.jumps || [];
        const version = saved ? saved.version : 2;
        if (saved && version !== 1 && version !== 2) {
            throw Error('Saved Jump / Repeat marks are invalid.');
        }
        if (saved && (saved.shape !== data.shape || !Array.isArray(saved.jumps))) {
            throw Error('Barlines changed. Remove and mark the Jump / Repeat pairs again.');
        }
        const order = [], slots = [];
        let joined = 0;
        if (version === 1) {
            const bySource = new Map();
            for (const jump of jumps) {
                if (jump.join || !Number.isInteger(jump.jmp) || !Number.isInteger(jump.dst) || jump.dst < 0 ||
                    jump.dst > jump.jmp || jump.jmp >= data.measures.length || bySource.has(jump.jmp)) {
                    throw Error('Each Jump needs the same or an earlier Repeat measure and a unique Jump measure.');
                }
                bySource.set(jump.jmp, jump);
            }
            const used = new Set();
            for (let i = 0; i < data.measures.length;) {
                if (order.length >= 100000) throw Error('Too many repeated measures.');
                order.push(i);
                slots.push([i]);
                const jump = bySource.get(i);
                if (jump && !used.has(i)) { used.add(i); i = jump.dst; }
                else i++;
            }
        } else {
            for (const jump of jumps) {
                if (!Number.isInteger(jump.jmp) || !Number.isInteger(jump.dst) ||
                    jump.jmp < 0 || jump.jmp >= data.measures.length ||
                    jump.dst < 0 || jump.dst >= data.measures.length) {
                    throw Error('Each Jump needs valid Jump and destination measures.');
                }
                if (jump.join && jump.jmp === jump.dst) {
                    throw Error('Cannot join a measure with itself.');
                }
            }
            let nextJump = 0;
            for (let i = 0; i < data.measures.length;) {
                if (slots.length >= 100000) throw Error('Too many repeated measures.');
                const group = [i];
                let jumped = false;
                while (nextJump < jumps.length && i === jumps[nextJump].jmp) {
                    const jump = jumps[nextJump++];
                    if (jump.join) {
                        if (group.length >= 16) throw Error('Too many joined measures in one bar.');
                        joined++;
                        i = jump.dst;
                        group.push(i);
                    } else {
                        i = jump.dst;
                        jumped = true;
                        break;
                    }
                }
                slots.push(group);
                order.push(group[0]);
                if (!jumped) i++;
            }
            if (nextJump < jumps.length) {
                throw Error(`Jump_${nextJump + 1} is never reached. Mark jumps in playback order.`);
            }
        }
        const movementStarts = saved?.movementStarts || [];
        if (!Array.isArray(movementStarts) || movementStarts.some((n, i) =>
            !Number.isInteger(n) || n < 0 || n >= data.measures.length || (i && n <= movementStarts[i - 1]))) {
            throw Error('Invalid movement start markers.');
        }
        const resolveMix = start => jumps.length ? slots.findIndex(group => group.includes(start)) : start;
        let rawMovements;
        if (saved?.movements !== undefined) {
            if (!Array.isArray(saved.movements) || saved.movements.length !== movementStarts.length) {
                throw Error('Invalid movement start markers.');
            }
            const seenStarts = new Set();
            const allowedStarts = new Set(movementStarts);
            rawMovements = saved.movements.map(item => {
                if (!item || typeof item !== 'object' || !Number.isInteger(item.start) ||
                    !allowedStarts.has(item.start) || seenStarts.has(item.start) ||
                    (item.name !== undefined && typeof item.name !== 'string')) {
                    throw Error('Invalid movement start markers.');
                }
                seenStarts.add(item.start);
                return { start: item.start, name: typeof item.name === 'string' ? item.name.trim() : '' };
            });
        } else {
            rawMovements = movementStarts.map(start => ({ start, name: '' }));
        }
        const movements = rawMovements.map(item => ({
            start: item.start,
            name: item.name,
            mix: resolveMix(item.start)
        }));
        return { ...data, movementStarts, movements, version, jumps, order, slots, joined, printed: data.measures.length, added: order.length - data.measures.length };
    }
    function save(metrics, jumps, options = {}) {
        const { version = 2 } = options;
        const data = layout(metrics);
        const previous = metadata(metrics);
        let movementStarts, rawMovements;
        if (options.movements !== undefined) {
            if (!Array.isArray(options.movements)) throw Error('Invalid movement start markers.');
            rawMovements = options.movements.map(item => ({
                start: item?.start,
                name: typeof item?.name === 'string' ? item.name.trim() : (item?.name === undefined ? '' : item.name)
            }));
            movementStarts = rawMovements.map(item => item.start).slice().sort((a, b) => a - b);
        } else if (options.movementStarts !== undefined) {
            if (!Array.isArray(options.movementStarts)) throw Error('Invalid movement start markers.');
            movementStarts = options.movementStarts.slice();
            if (Array.isArray(previous?.movements)) {
                const startSet = new Set(movementStarts);
                const prevNames = new Map(previous.movements.map(item => [item.start, typeof item.name === 'string' ? item.name.trim() : '']));
                const kept = previous.movements.map(item => item.start).filter(n => startSet.has(n));
                const keptSet = new Set(kept);
                const ordered = [...kept, ...movementStarts.filter(n => !keptSet.has(n))];
                if (ordered.length === movementStarts.length) {
                    rawMovements = ordered.map(start => ({ start, name: prevNames.get(start) || '' }));
                }
            }
        } else {
            movementStarts = (previous?.movementStarts || []).slice();
            if (Array.isArray(previous?.movements)) {
                rawMovements = previous.movements.map(item => ({
                    start: item.start,
                    name: typeof item.name === 'string' ? item.name.trim() : ''
                }));
            }
        }
        const candidate = {
            version,
            shape: data.shape,
            jumps: jumps.map(jump => (jump.join ? { jmp: jump.jmp, dst: jump.dst, join: true } : { jmp: jump.jmp, dst: jump.dst }))
        };
        if (movementStarts.length) candidate.movementStarts = movementStarts.slice();
        if (rawMovements && rawMovements.length) candidate.movements = rawMovements;
        metrics[1].partJumps = candidate;
        try {
            const info = inspect(metrics);
            // DTW works in playback order. A repeated printed start belongs to its first pass.
            if (movementStarts.length && jumps.length) {
                candidate.movementMixes = [...new Set(info.movements.map(item => item.mix).filter(n => n >= 0))]
                    .sort((a, b) => a - b);
            }
            const needsMovements = info.movements.some((item, i) => item.name !== '' || item.start !== info.movementStarts[i]);
            if (needsMovements) {
                candidate.movements = info.movements.map(item => {
                    const entry = { start: item.start };
                    if (item.name) entry.name = item.name;
                    if (jumps.length && item.mix >= 0) entry.mix = item.mix;
                    return entry;
                });
            } else {
                delete candidate.movements;
            }
        }
        catch (error) {
            if (previous === undefined) delete metrics[1].partJumps;
            else metrics[1].partJumps = previous;
            throw error;
        }
        if (!jumps.length && !movementStarts.length) delete metrics[1].partJumps;
        return metrics;
    }
    function findMeasureAt(metrics, page, x, y, bounds) {
        const info = inspect(metrics);
        const hit = info.segments.find(s => {
            if (s.page !== page) return false;
            const bars = metrics[page].bxs[s.system];
            if (x < Math.abs(bars[s.bar]) || x >= Math.abs(bars[s.bar + 1])) return false;
            const b = bounds(metrics[page].cxs[s.system], x, s.system);
            return b && y >= b.top - 6 && y <= b.bottom + 6;
        });
        if (!hit) return null;
        const index = info.movements.findIndex(item => item.start === hit.printed);
        const existing = index >= 0 ? info.movements[index] : null;
        return {
            ...hit,
            existing: !!existing,
            index,
            name: existing ? existing.name : ''
        };
    }
    function setMovement(metrics, printed, name = '') {
        const info = inspect(metrics);
        const cleanName = typeof name === 'string' ? name.trim() : '';
        const next = info.movements.map(item => ({ start: item.start, name: item.name }));
        const existingIndex = next.findIndex(item => item.start === printed);
        let created = false, index;
        if (existingIndex >= 0) {
            next[existingIndex].name = cleanName;
            index = existingIndex;
        } else {
            next.push({ start: printed, name: cleanName });
            index = next.length - 1;
            created = true;
        }
        save(metrics, info.jumps, { version: info.version, movements: next });
        return { start: printed, name: cleanName, index, created };
    }
    function removeMovement(metrics, printed) {
        const info = inspect(metrics);
        const next = info.movements.filter(item => item.start !== printed).map(item => ({ start: item.start, name: item.name }));
        if (next.length === info.movements.length) return false;
        save(metrics, info.jumps, { version: info.version, movements: next });
        return true;
    }
    function toggleMovementAt(metrics, page, x, y, bounds) {
        const hit = findMeasureAt(metrics, page, x, y, bounds);
        if (!hit) return false;
        if (hit.existing) removeMovement(metrics, hit.printed);
        else setMovement(metrics, hit.printed, '');
        return true;
    }
    function movementLabels(info) {
        const list = Array.isArray(info?.movements)
            ? info.movements
            : (info?.movementStarts || []).map(start => ({ start, name: '' }));
        return list.map((item, i) => ({
            ...info.measures[item.start],
            start: item.start,
            index: i,
            name: item.name || '',
            text: item.name ? `M${i + 1}: ${item.name}` : `M${i + 1}`
        }));
    }
    function movementLinks(metrics) {
        if (!metadata(metrics)) return [];
        let info;
        try { info = inspect(metrics); }
        catch (_error) { return []; }
        return info.movements
            .filter(item => item.name && item.mix >= 0)
            .map(item => ({ start: item.start, mix: item.mix, name: item.name }));
    }
    function movementBoundaries(metrics) {
        if (!metadata(metrics)) return [];
        let info;
        try { info = inspect(metrics); }
        catch (_error) { return []; }
        return [...new Set(info.movements.map(item => item.mix).filter(n => n >= 0))].sort((a, b) => a - b);
    }
    let activeMovementEditor = null;
    function closeMovementEditor({ commit = false } = {}) {
        const current = activeMovementEditor;
        if (!current) return;
        if (commit) current.commit();
        else current.close();
    }
    function openMovementEditor(options = {}) {
        if (activeMovementEditor) activeMovementEditor.commit();
        const doc = options.doc || (typeof document !== 'undefined' ? document : null);
        const win = options.win || doc?.defaultView || (typeof window !== 'undefined' ? window : null);
        if (!doc?.body || typeof doc.createElement !== 'function') return null;
        const dark = !!doc.documentElement?.classList?.contains?.('inverted');
        const popover = doc.createElement('div');
        popover.id = 'mw-movement-editor';
        popover.className = 'mw-movement-editor';
        popover.setAttribute?.('role', 'dialog');
        popover.setAttribute?.('aria-label', options.label ? `${options.label} movement name` : 'Movement name');
        const vw = Number(win?.innerWidth) || 1024;
        const vh = Number(win?.innerHeight) || 768;
        const width = 264;
        const approxHeight = 118;
        const anchorX = Number.isFinite(options.anchor?.clientX) ? options.anchor.clientX
            : (Number.isFinite(options.anchor?.left) ? options.anchor.left : 40);
        const anchorY = Number.isFinite(options.anchor?.clientY) ? options.anchor.clientY + 14
            : (Number.isFinite(options.anchor?.bottom) ? options.anchor.bottom + 8 : 80);
        const left = Math.max(10, Math.min(anchorX, vw - width - 10));
        const top = Math.max(10, Math.min(anchorY, vh - approxHeight - 10));
        Object.assign(popover.style, {
            position: 'fixed',
            left: left + 'px',
            top: top + 'px',
            width: width + 'px',
            boxSizing: 'border-box',
            padding: '10px 12px',
            borderRadius: '10px',
            border: dark ? '1px solid rgba(148, 163, 184, 0.3)' : '1px solid rgba(15, 23, 42, 0.14)',
            background: dark ? '#1b2629' : '#ffffff',
            color: dark ? '#e6eded' : '#0f172a',
            boxShadow: dark ? '0 10px 28px rgba(0,0,0,0.55)' : '0 10px 28px rgba(15,23,42,0.18)',
            fontFamily: "'IBM Plex Sans', system-ui, -apple-system, sans-serif",
            fontSize: '13px',
            lineHeight: '1.35',
            zIndex: '10020',
            userSelect: 'text',
            webkitUserSelect: 'text'
        });

        const header = doc.createElement('div');
        Object.assign(header.style, { display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' });
        const badge = doc.createElement('span');
        badge.textContent = options.label || 'M';
        Object.assign(badge.style, {
            display: 'inline-block', padding: '1px 6px', borderRadius: '4px',
            background: '#087f72', color: '#ffffff', fontWeight: '700', fontSize: '12px'
        });
        const heading = doc.createElement('span');
        heading.textContent = 'Movement label';
        Object.assign(heading.style, { fontWeight: '600', fontSize: '13px' });
        header.appendChild(badge);
        header.appendChild(heading);

        const input = doc.createElement('input');
        input.type = 'text';
        input.className = 'mw-movement-name-input';
        input.placeholder = 'Movement name (optional)';
        input.value = typeof options.name === 'string' ? options.name : '';
        input.autocomplete = 'off';
        Object.assign(input.style, {
            display: 'block', width: '100%', boxSizing: 'border-box',
            padding: '7px 9px', borderRadius: '6px',
            border: dark ? '1px solid rgba(148, 163, 184, 0.35)' : '1px solid rgba(15, 23, 42, 0.22)',
            background: dark ? '#11191b' : '#f8fafc',
            color: dark ? '#f1f5f9' : '#0f172a',
            fontFamily: 'inherit', fontSize: '13px', outline: 'none',
            userSelect: 'text', webkitUserSelect: 'text'
        });

        const actions = doc.createElement('div');
        Object.assign(actions.style, { display: 'flex', alignItems: 'center', gap: '6px', marginTop: '8px' });

        const makeBtn = (text, action, styles) => {
            const btn = doc.createElement('button');
            btn.type = 'button';
            btn.textContent = text;
            if (!btn.dataset) btn.dataset = {};
            btn.dataset.movementAction = action;
            Object.assign(btn.style, {
                padding: '5px 10px', borderRadius: '6px', fontFamily: 'inherit',
                fontSize: '12px', fontWeight: '600', cursor: 'pointer', lineHeight: '1.2', ...styles
            });
            return btn;
        };
        const saveBtn = makeBtn('Save', 'save', {
            background: '#087f72', color: '#ffffff', border: '1px solid #087f72'
        });
        const removeBtn = makeBtn('Remove', 'remove', {
            background: 'transparent', color: dark ? '#f87171' : '#b91c1c',
            border: dark ? '1px solid rgba(248, 113, 113, 0.4)' : '1px solid rgba(185, 28, 28, 0.35)'
        });
        const cancelBtn = makeBtn('Cancel', 'cancel', {
            background: 'transparent', color: dark ? '#94a3b8' : '#475569',
            border: '1px solid transparent', marginLeft: 'auto'
        });
        actions.appendChild(saveBtn);
        actions.appendChild(removeBtn);
        actions.appendChild(cancelBtn);

        popover.appendChild(header);
        popover.appendChild(input);
        popover.appendChild(actions);

        let closed = false;
        const ownsTarget = target => {
            if (!target) return false;
            if (typeof popover.contains === 'function') return popover.contains(target);
            return target === popover || target === input || target === saveBtn || target === removeBtn || target === cancelBtn || target === header || target === badge || target === heading || target === actions;
        };
        const onOutsidePointer = event => {
            if (closed || ownsTarget(event?.target)) return;
            commit();
        };
        function cleanup() {
            if (closed) return false;
            closed = true;
            if (activeMovementEditor === handle) activeMovementEditor = null;
            doc.removeEventListener?.('mousedown', onOutsidePointer, true);
            doc.removeEventListener?.('touchstart', onOutsidePointer, true);
            popover.remove?.();
            return true;
        }
        function commit() {
            if (!cleanup()) return;
            options.onSave?.(typeof input.value === 'string' ? input.value.trim() : '');
        }
        function remove() {
            if (!cleanup()) return;
            options.onRemove?.();
        }
        function cancel() {
            if (!cleanup()) return;
            options.onCancel?.();
        }
        const stop = event => { event.stopPropagation?.(); };
        popover.addEventListener('mousedown', stop);
        popover.addEventListener('touchstart', stop);
        popover.addEventListener('click', stop);
        popover.addEventListener('keydown', event => {
            event.stopPropagation?.();
            if (event.key === 'Enter') { event.preventDefault?.(); commit(); }
            else if (event.key === 'Escape') { event.preventDefault?.(); cancel(); }
        });
        popover.addEventListener('keyup', stop);
        popover.addEventListener('keypress', stop);
        saveBtn.addEventListener('click', commit);
        removeBtn.addEventListener('click', remove);
        cancelBtn.addEventListener('click', cancel);
        doc.body.appendChild(popover);
        doc.addEventListener?.('mousedown', onOutsidePointer, true);
        doc.addEventListener?.('touchstart', onOutsidePointer, true);
        input.focus?.();
        input.select?.();

        const handle = { close: cleanup, commit, remove, cancel, element: popover, input, saveBtn, removeBtn, cancelBtn };
        activeMovementEditor = handle;
        return handle;
    }
    function expandBoxes(metrics, boxes) {
        if (!metadata(metrics)) return boxes;
        const data = forEditing(metrics);
        if (!data.jumps.length) return boxes;
        if (boxes.length !== data.printed) throw Error('Part geometry does not match its saved jumps.');
        return data.slots.map(group => {
            const primary = JSON.parse(JSON.stringify(boxes[group[0]]));
            primary.page = primary.page || data.measures[group[0]].page;
            primary.printedMeasure = group[0];
            if (Array.isArray(primary.linkedBoxes)) {
                for (const box of primary.linkedBoxes) {
                    if (box.printedMeasure === undefined) box.printedMeasure = group[0];
                }
            }
            if (group.length > 1) {
                primary.printedMeasures = group.slice();
                primary.split = true;
                const linked = Array.isArray(primary.linkedBoxes) ? primary.linkedBoxes : [];
                for (let g = 1; g < group.length; g++) {
                    const part = JSON.parse(JSON.stringify(boxes[group[g]]));
                    const nested = Array.isArray(part.linkedBoxes) ? part.linkedBoxes : [];
                    delete part.linkedBoxes;
                    part.page = part.page || data.measures[group[g]].page;
                    part.printedMeasure = group[g];
                    for (const box of nested) {
                        box.page = box.page || part.page;
                        if (box.printedMeasure === undefined) box.printedMeasure = group[g];
                    }
                    linked.push(part, ...nested);
                }
                primary.linkedBoxes = linked;
            }
            return primary;
        });
    }
    function forEditing(metrics) {
        try { return inspect(metrics); }
        catch (error) {
            if (!metadata(metrics)) throw error;
            // Bad old marks must not prevent opening the PDF or marking a new
            // reading order. Only discard metadata after geometry is usable.
            layout(metrics);
            delete metrics[1].partJumps;
            return inspect(metrics);
        }
    }
    function hasValidJumps(metrics) {
        if (!metadata(metrics)) return false;
        try { return inspect(metrics).jumps.length > 0; }
        catch (_error) { return false; }
    }
    function segmentAnchor(metrics, segment, atEnd) {
        const page = metrics[segment.page], system = page.cxs[segment.system];
        const bars = page.bxs[segment.system], factor = 1000 / metrics[0];
        return { page: segment.page, x: Math.abs(bars[segment.bar + (atEnd ? 1 : 0)]) * factor,
            top: Math.min(...system.cs) * factor, bottom: Math.max(...system.cs) * factor };
    }
    function measureAnchor(metrics, printed, atEnd, data) {
        const info = data || layout(metrics);
        const segments = info.segments.filter(segment => segment.printed === printed);
        if (!segments.length) return null;
        return segmentAnchor(metrics, atEnd ? segments.at(-1) : segments[0], atEnd);
    }
    function locateAnchor(metrics, old, atEnd, data) {
        if (!old) return null;
        const next = data || layout(metrics);
        const candidates = next.segments.map(segment => {
            const candidate = segmentAnchor(metrics, segment, atEnd);
            const distance = Math.abs(candidate.x - old.x);
            return candidate.page === old.page && distance < .75 &&
                candidate.top <= old.bottom && candidate.bottom >= old.top
                ? { printed: segment.printed, distance } : null;
        }).filter(Boolean);
        const best = candidates.reduce((min, item) => Math.min(min, item.distance), Infinity);
        const matches = new Set(candidates.filter(item => item.distance <= best + 1e-6).map(item => item.printed));
        return matches.size === 1 ? [...matches][0] : null;
    }
    function rebase(before, after, { verifyBoundaries = false } = {}) {
        if (!metadata(before)) return after;
        const previous = inspect(before), next = layout(after);
        if (!verifyBoundaries && previous.shape === next.shape) {
            save(after, previous.jumps, { version: previous.version, movements: previous.movements });
            return after;
        }
        function locate(printed, atEnd) {
            const matched = locateAnchor(after, measureAnchor(before, printed, atEnd, previous), atEnd, next);
            if (matched === null) throw Error('This edit removes or changes a Jump / Repeat boundary. The edit was cancelled to preserve your jumps.');
            return matched;
        }
        save(after, previous.jumps.map(jump => ({
            jmp: locate(jump.jmp, true),
            dst: locate(jump.dst, false),
            ...(jump.join ? { join: true } : {})
        })), { version: previous.version, movements: previous.movements.map(item => {
            const found = locateAnchor(after, measureAnchor(before, item.start, false, previous), false, next);
            if (found === null) throw Error('Remove the movement start before changing its barline.');
            return { start: found, name: item.name };
        }) });
        return after;
    }
    // Stage the whole scan, including page one's jump metadata. A failed
    // boundary check must leave both the live geometry and the marks intact.
    function applyDetectedPages(metrics, replacements) {
        const candidate = metrics.slice();
        for (const [page, data] of replacements) candidate[page] = data;
        if (metadata(metrics)) {
            candidate[1] = { ...candidate[1] };
            rebase(metrics, candidate, { verifyBoundaries: true });
        }
        for (const [page] of replacements) metrics[page] = candidate[page];
        metrics[1] = candidate[1];
    }
    function containsPrintedMeasure(box, printed) {
        if (!box || printed === undefined) return false;
        if (Array.isArray(box.printedMeasures)) return box.printedMeasures.includes(printed);
        return box.printedMeasure === printed;
    }
    function samePrintedMeasure(boxes, first, second) {
        if (first === second) return true;
        const printed = boxes[first]?.printedMeasure;
        return printed !== undefined && containsPrintedMeasure(boxes[second], printed);
    }

    function wrappedMeasureLink(metrics, pageNumber, systemIndex, x) {
        const current = metrics?.[pageNumber]?.bxs?.[systemIndex];
        const end = current?.at(-1);
        const distance = Math.abs(x - Math.abs(end));
        if (!(current?.length >= 2 && distance <= 10 && distance <= Math.abs(x - Math.abs(current.at(-2))))) return null;

        for (let page = pageNumber; page < metrics.length; page++) {
            const systems = metrics[page]?.bxs;
            if (!Array.isArray(systems)) return null;
            const index = page === pageNumber ? systemIndex + 1 : 0;
            if (index >= systems.length) continue;
            const next = systems[index], start = next?.[0];
            if (!(next?.length >= 2 && Number.isFinite(start))) return null;

            const marked = end < 0 && start < 0;
            // Negative zero loses its sign in JSON. A tenth of a pixel at
            // the saved metric width survives normalization and round trips.
            const minX = metrics[0] / 10000;
            const startX = Math.abs(start);
            const zeroStart = metrics[page].cxs?.[index]?.xs?.x1 === 0 && startX <= minX;
            return {
                nextPage: page,
                marked,
                toggle() {
                    current[current.length - 1] = marked ? Math.abs(end) : -Math.abs(end);
                    next[0] = marked ? (zeroStart ? 0 : startX) : -Math.max(startX, minX);
                    return true;
                }
            };
        }
        return null;
    }

    return { toggleMovementAt, findMeasureAt, setMovement, removeMovement, movementLabels, movementLinks, movementBoundaries, openMovementEditor, closeMovementEditor, applyDetectedPages, layout, metadata, inspect, save, expandBoxes, containsPrintedMeasure, samePrintedMeasure, rebase, forEditing, wrappedMeasureLink, hasValidJumps, measureAnchor, locateAnchor };
});
