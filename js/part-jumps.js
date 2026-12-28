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
        return { ...data, movementStarts, version, jumps, order, slots, joined, printed: data.measures.length, added: order.length - data.measures.length };
    }
    function save(metrics, jumps, { version = 2, movementStarts = metadata(metrics)?.movementStarts || [] } = {}) {
        const data = layout(metrics);
        const candidate = {
            version,
            shape: data.shape,
            jumps: jumps.map(jump => (jump.join ? { jmp: jump.jmp, dst: jump.dst, join: true } : { jmp: jump.jmp, dst: jump.dst }))
        };
        const previous = metadata(metrics);
        if (movementStarts.length) candidate.movementStarts = movementStarts.slice();
        metrics[1].partJumps = candidate;
        try {
            const info = inspect(metrics);
            // DTW works in playback order. A repeated printed start belongs to its first pass.
            if (movementStarts.length && jumps.length) {
                candidate.movementMixes = movementStarts.map(n => info.order.indexOf(n))
                    .filter(n => n >= 0).sort((a, b) => a - b);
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
    function toggleMovementAt(metrics, page, x, y, bounds) {
        const info = inspect(metrics);
        const hit = info.segments.find(s => {
            if (s.page !== page) return false;
            const bars = metrics[page].bxs[s.system];
            if (x < Math.abs(bars[s.bar]) || x >= Math.abs(bars[s.bar + 1])) return false;
            const b = bounds(metrics[page].cxs[s.system], x, s.system);
            return b && y >= b.top - 6 && y <= b.bottom + 6;
        });
        if (!hit) return false;
        const starts = new Set(info.movementStarts);
        if (!starts.delete(hit.printed)) starts.add(hit.printed);
        save(metrics, info.jumps, { version: info.version, movementStarts: [...starts].sort((a,b) => a - b) });
        return true;
    }
    function movementLabels(info) {
        return info.movementStarts.map((n, i) => ({
            ...info.measures[n], text: 'M' + (i + 1)
        }));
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
            save(after, previous.jumps, { version: previous.version, movementStarts: previous.movementStarts });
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
        })), { version: previous.version, movementStarts: previous.movementStarts.map(n => {
            const found = locateAnchor(after, measureAnchor(before, n, false, previous), false, next);
            if (found === null) throw Error('Remove the movement start before changing its barline.');
            return found;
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

    return { toggleMovementAt, movementLabels, applyDetectedPages, layout, metadata, inspect, save, expandBoxes, containsPrintedMeasure, samePrintedMeasure, rebase, forEditing, wrappedMeasureLink, hasValidJumps, measureAnchor, locateAnchor };
});
