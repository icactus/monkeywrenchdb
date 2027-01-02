/* Exception-only triage mode inside Edit Mode. */
(function () {
    'use strict';

    const PRESETS = {
        tight: {
            label: 'Tight',
            acceptBelow: 0.90,
            acceptMinContinuity: 0,
            rejectAbove: 0.15,
            possibleBarMinScore: 1.01,
            possibleRestMinProb: 1.01,
            includeNms: false,
            includeNarrow: true,
            includeStructural: true,
            mmrVerifyBelow: 0.85
        },
        balanced: {
            label: 'Balanced',
            acceptBelow: 0.98,
            acceptMinContinuity: 0.50,
            rejectAbove: 0.05,
            possibleBarMinScore: 0.75,
            possibleRestMinProb: 0.40,
            includeNms: false,
            includeNarrow: true,
            includeStructural: true,
            mmrVerifyBelow: 0.96
        },
        thorough: {
            label: 'Thorough',
            acceptBelow: 0.995,
            acceptMinContinuity: 0.58,
            rejectAbove: 0.02,
            possibleBarMinScore: 0.534,
            possibleRestMinProb: 0.40,
            includeNms: true,
            includeNarrow: true,
            includeStructural: true,
            mmrVerifyBelow: 1.01
        }
    };

    const KIND_ORDER = {
        divisi_pair_check: 0,
        fullscore_system_check: 0,
        borderline_reject: 1,
        low_accept: 2,
        nms_conflict: 3,
        narrow_measure: 4,
        mmr_tacet: 5,
        mmr_suggest: 6,
        mmr_verify: 7,
        gap_staff: 8,
        trimmed_end: 9
    };

    const KIND_GROUP_LABELS = {
        divisi_pair_check: 'Divisi pairs',
        fullscore_system_check: 'Score systems',
        borderline_reject: 'Missed barlines',
        low_accept: 'Uncertain barlines',
        nms_conflict: 'Close barlines',
        narrow_measure: 'Narrow measures',
        mmr_tacet: 'TACET rests',
        mmr_suggest: 'Suggested rests',
        mmr_verify: 'Auto-filled rests',
        gap_staff: 'Gap staves',
        trimmed_end: 'Trimmed ends'
    };

    function median(values) {
        if (!values.length) return 0;
        const sorted = values.slice().sort((a, b) => a - b);
        const mid = Math.floor(sorted.length / 2);
        return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    }

    function estimateSpatium(system, sig, width) {
        if (sig && Number.isFinite(sig.sp) && sig.sp > 0) return sig.sp;
        const lines = system?.csl?.length >= 5 ? system.csl : (system?.cs || []);
        if (lines.length === 2) {
            const sp = Math.abs(lines[1] - lines[0]) / 4;
            if (Number.isFinite(sp) && sp > 0) return sp;
        } else if (lines.length > 2) {
            const gaps = [];
            for (let i = 1; i < lines.length; i++) {
                const g = lines[i] - lines[i - 1];
                if (Number.isFinite(g) && g > 0) gaps.push(g);
            }
            if (gaps.length) return median(gaps);
        }
        return 7 * (width || 1000) / 1000;
    }

    function hasReviewSignals(metrics) {
        if (!Array.isArray(metrics) || metrics.length < 2) return false;
        for (let p = 1; p < metrics.length; p++) {
            const list = metrics[p]?.reviewSignals;
            if (Array.isArray(list) && list.some(Boolean)) return true;
        }
        return false;
    }

    function estimateMedianSingleStaffHeight(metrics) {
        const heights = [];
        if (!Array.isArray(metrics)) return 0;
        for (let p = 1; p < metrics.length; p++) {
            const cxs = metrics[p]?.cxs;
            if (!Array.isArray(cxs)) continue;
            for (const st of cxs) {
                if (!st || st.autoDivisi || st.trainingDivisi) continue;
                const lines = Array.isArray(st.cs) ? st.cs : [];
                if (lines.length === 5) {
                    const h = Math.abs(lines[4] - lines[0]);
                    if (Number.isFinite(h) && h > 0) heights.push(h);
                }
            }
        }
        return median(heights);
    }

    function isTwoStaffCnnDivisi(system, sig) {
        return !!(system && system.autoDivisi && Array.isArray(system.autoDivisi.staves) &&
            system.autoDivisi.staves.length === (system.autoDivisi.hasCue ? 3 : 2) && (system.autoDivisi.cnn === true || sig?.divisiCnn === 1));
    }

    function isFullScoreCnnSystem(system, sig) {
        return !!(system && ((system.autoFullScore && system.autoFullScore.cnn === true) || sig?.fullScoreCnn === 1));
    }

    function isDivisiSystem(system, sig, medianSingleHeight) {
        if (!system || typeof system !== 'object') return false;
        if (isTwoStaffCnnDivisi(system, sig)) return false;
        if (isFullScoreCnnSystem(system, sig)) return false;
        if (system.autoDivisi || system.trainingDivisi || sig?.divisi) return true;
        const lines = Array.isArray(system.cs) ? system.cs : [];
        if (lines.length > 5) return true;
        if (lines.length === 2 && medianSingleHeight > 0) {
            const h = Math.abs(lines[1] - lines[0]);
            if (Number.isFinite(h) && h > medianSingleHeight * 1.65) return true;
        }
        return false;
    }

    function buildRestSplitContext(system, bars) {
        const restSplitSet = new Set(
            Array.isArray(system?.restSplitXs)
                ? system.restSplitXs.map(v => Math.round(Math.abs(v) * 10) / 10)
                : []
        );
        const absBars = Array.isArray(bars) ? bars.map(Math.abs) : [];
        const printedBars = absBars.filter((bx, idx) =>
            idx === 0 || idx === absBars.length - 1 || !restSplitSet.has(Math.round(bx * 10) / 10)
        );
        const printedInternal = printedBars.slice(1, -1);
        const mmrSpans = [];
        const rawSplits = Array.isArray(system?.restSplitXs) ? system.restSplitXs : [];
        const tacetXs = Array.isArray(system?.tacetXs) ? system.tacetXs : [];
        for (let i = 1; i < printedBars.length; i++) {
            const x0 = printedBars[i - 1];
            const x1 = printedBars[i];
            const hasSplit = rawSplits.some(rx => {
                const arx = Math.abs(rx);
                return arx > x0 + 1 && arx < x1 - 1;
            });
            const hasTacet = tacetXs.some(tx => tx > x0 + 1 && tx < x1 - 1);
            if (hasSplit || hasTacet) {
                mmrSpans.push({ x0, x1 });
            }
        }
        const isInsideMmrSpan = (x, tol = 1) =>
            mmrSpans.some(span => x > span.x0 + tol && x < span.x1 - tol);
        return { restSplitSet, absBars, printedBars, printedInternal, mmrSpans, isInsideMmrSpan };
    }

    function isUnsplitSpan(system, bars, i) {
        const splits = new Set(
            Array.isArray(system?.restSplitXs)
                ? system.restSplitXs.map(v => Math.round(Math.abs(v) * 10) / 10)
                : []
        );
        return i > 0 && bars[i - 1] >= 0 && bars[i] > bars[i - 1] &&
            !splits.has(Math.round(Math.abs(bars[i - 1]) * 10) / 10) &&
            !splits.has(Math.round(Math.abs(bars[i]) * 10) / 10) &&
            !system.tacetXs?.some(x => x > bars[i - 1] && x < bars[i]);
    }

    function possibleBarlineItems(system, bars, sig, page, systemIndex, width, dismissed, existingXs, minScore) {
        if (system.autoFullScore || system.trainingDivisi) return [];
        const items = [];
        const spatium = estimateSpatium(system.autoDivisi?.staves?.[system.autoDivisi.hasCue ? 1 : 0] || system, sig, width);
        const common = { page, systemIndex, spatium };
        const prefix = `p${page}:s${systemIndex}:`;
        const candidates = Array.isArray(sig?.possibleBars) ? sig.possibleBars.slice() : [];
        // Legacy divisi systems with 3+ staves have no CNN proposal list.
        // Look for matching vertical bridges through multiple staff gaps.
        const div = system.autoDivisi;
        if (div?.staves?.length >= (div?.hasCue ? 4 : 3) && div.width > 0 && Array.isArray(div.bridgeXs)) {
            const xs = div.bridgeXs.map(x => x * width / div.width).sort((a, b) => a - b);
            for (let i = 1; i < xs.length; i++) {
                if (xs[i] - xs[i - 1] < spatium * 0.5) candidates.push({ x: (xs[i] + xs[i - 1]) / 2, bridge: true });
            }
        }
        let last = -Infinity;
        for (const { x, bridge, s } of candidates) {
            if (!bridge && Number.isFinite(minScore) && Number.isFinite(s) && s < minScore) continue;
            const i = bars.findIndex(b => Math.abs(b) > x);
            if (!isUnsplitSpan(system, bars, i) || x - bars[i - 1] < 3 * spatium || bars[i] - x < 3 * spatium ||
                Math.abs(x - last) < 3 * spatium) continue;
            if (Array.isArray(existingXs) && existingXs.some(ex => Math.abs(ex - x) < 3 * spatium)) continue;
            last = x;
            const id = prefix + `borderline_reject:${Math.round(x)}`;
            if (dismissed.has(id)) continue;
            items.push({ ...common, id, kind: 'borderline_reject', x, score: bridge ? undefined : s,
                risk: bridge ? 0.8 : (0.4 + (Number.isFinite(s) ? s : 0.8)),
                label: 'Possible missed barline',
                detail: bridge ? 'Vertical lines align across the divisi staves. Check the pink marker.'
                    : 'The initial scan skipped this position. The barline model recognized it on a wider search. Check the pink marker.' });
        }
        return items;
    }

    function shortEndingItem(system, bars, sig, page, systemIndex, width, dismissed) {
        if (system.autoFullScore || system.trainingDivisi) return null;
        const i = bars.length - 1;
        if (i < 3 || !isUnsplitSpan(system, bars, i) || sig?.mmr?.some(entry => Math.abs(entry.x1 - bars[i]) < 1)) return null;
        const spatium = estimateSpatium(system.autoDivisi?.staves?.[system.autoDivisi.hasCue ? 1 : 0] || system, sig, width);
        const prefix = `p${page}:s${systemIndex}:`;
        const splits = new Set(system.restSplitXs || []);
        const x0 = bars[i - 1], x1 = bars[i];
        const printed = bars.filter(x => !splits.has(x)).map(Math.abs);
        const typical = median(printed.slice(1).map((x, k) => x - printed[k]));
        const id = prefix + 'short_end:' + Math.round(x1);
        if (x1 - x0 < Math.min(4 * spatium, 0.5 * typical) && !dismissed.has(id) &&
            !dismissed.has(prefix + 'trimmed_end')) {
            return { page, systemIndex, spatium, id, kind: 'trimmed_end', x: x1, x0, x1,
                risk: 0.5, label: 'Short line ending',
                detail: 'Check whether the last narrow span is a measure or a courtesy signature. Press A to keep it, or X to remove the end barline.' };
        }
        return null;
    }

    // Second look uses lower-confidence rest hints outside the regular presets
    // (plus any unreviewed rescued barlines or short endings).
    function missedMeasureItems(system, bars, sig, page, systemIndex, width, dismissed) {
        if (system.autoFullScore || system.trainingDivisi) return [];
        const items = [];
        const spatium = estimateSpatium(system.autoDivisi?.staves?.[system.autoDivisi.hasCue ? 1 : 0] || system, sig, width);
        const common = { page, systemIndex, spatium };
        const prefix = `p${page}:s${systemIndex}:`;
        for (const entry of sig?.possibleRests || []) {
            if (!Number.isFinite(entry?.x0) || !Number.isFinite(entry.x1)) continue;
            const i = bars.findIndex(x => Math.abs(x - entry.x1) < 1);
            if (!isUnsplitSpan(system, bars, i) || Math.abs(bars[i - 1] - entry.x0) >= 1 || !Number.isFinite(entry.p)) continue;
            const x0 = bars[i - 1], x1 = bars[i];
            const id = prefix + `mmr:${Math.round(x0)}:${Math.round(x1)}`;
            if (dismissed.has(id)) continue;
            items.push({ ...common, id, kind: 'mmr_tacet', x: (x0 + x1) / 2, x0, x1,
                mmrCount: 0, mmrCurrentCount: 1, risk: entry.p,
                label: 'Possible missed rest',
                detail: 'Check for a rest count above, below or between the staves. Type the printed count and press Enter, or press X to skip.' });
        }

        items.push(...possibleBarlineItems(system, bars, sig, page, systemIndex, width, dismissed, null, 0.534));
        const shortEnd = shortEndingItem(system, bars, sig, page, systemIndex, width, dismissed);
        if (shortEnd) items.push(shortEnd);
        return items;
    }

    const COUNT_SOLVER_MAX_ABS_DELTA = 60;
    const COUNT_SOLVER_SLACK = 4;

    function clampProb(p, lo = 1e-4, hi = 1 - 1e-4) {
        if (!Number.isFinite(p)) return lo;
        return Math.max(lo, Math.min(hi, p));
    }

    function logAddExp(a, b) {
        if (a === -Infinity) return b;
        if (b === -Infinity) return a;
        const m = a > b ? a : b;
        return m + Math.log(Math.exp(a - m) + Math.exp(b - m));
    }

    function normalizeVariableOptions(rawOptions) {
        const byDelta = new Map();
        for (const opt of rawOptions) {
            if (!opt || !Number.isInteger(opt.delta) || !(opt.w > 0) || !Number.isFinite(opt.w)) continue;
            const prev = byDelta.get(opt.delta);
            if (!prev || opt.w > prev.w) byDelta.set(opt.delta, opt);
        }
        const stay = byDelta.get(0);
        if (!stay || byDelta.size < 2) return null;
        const ordered = [stay];
        for (const [d, opt] of byDelta.entries()) {
            if (d !== 0) ordered.push(opt);
        }
        let sumW = 0;
        for (const opt of ordered) sumW += opt.w;
        if (!(sumW > 0)) return null;
        return ordered.map(opt => ({
            delta: opt.delta,
            count: opt.count ?? null,
            logP: Math.log(opt.w / sumW)
        }));
    }

    /**
     * Exact log-space Forward-Backward + Viterbi MAP solver conditioned on
     * sum_i(delta_i) === targetDelta.
     */
    function runCountConstrainedDp(variables, targetDelta, slack = COUNT_SOLVER_SLACK) {
        const n = variables.length;
        if (!n || !Number.isInteger(targetDelta) || targetDelta === 0) {
            return { feasible: false, logZ: -Infinity, posteriors: new Map(), mapChoices: new Map() };
        }
        const minS = Math.min(0, targetDelta) - slack;
        const maxS = Math.max(0, targetDelta) + slack;
        const numStates = maxS - minS + 1;
        const zeroIdx = -minS;
        const targetIdx = targetDelta - minS;

        const F = new Array(n + 1);
        const V = new Array(n + 1);
        const VPrev = new Array(n + 1);
        const VChoice = new Array(n + 1);
        for (let i = 0; i <= n; i++) {
            F[i] = new Float64Array(numStates);
            F[i].fill(-Infinity);
            V[i] = new Float64Array(numStates);
            V[i].fill(-Infinity);
        }
        F[0][zeroIdx] = 0;
        V[0][zeroIdx] = 0;

        for (let i = 0; i < n; i++) {
            const opts = variables[i].options;
            const fCur = F[i];
            const fNxt = F[i + 1];
            const vCur = V[i];
            const vNxt = V[i + 1];
            const prevArr = new Int16Array(numStates).fill(-1);
            const choiceArr = new Int16Array(numStates).fill(-1);
            VPrev[i + 1] = prevArr;
            VChoice[i + 1] = choiceArr;

            for (let si = 0; si < numStates; si++) {
                const fv = fCur[si];
                if (fv === -Infinity) continue;
                const vv = vCur[si];
                for (let oi = 0; oi < opts.length; oi++) {
                    const opt = opts[oi];
                    const ns = si + opt.delta;
                    if (ns < 0 || ns >= numStates) continue;
                    const candF = fv + opt.logP;
                    fNxt[ns] = logAddExp(fNxt[ns], candF);
                    const candV = vv + opt.logP;
                    if (candV > vNxt[ns]) {
                        vNxt[ns] = candV;
                        prevArr[ns] = si;
                        choiceArr[ns] = oi;
                    }
                }
            }
        }

        const logZ = F[n][targetIdx];
        if (!Number.isFinite(logZ)) {
            return { feasible: false, logZ: -Infinity, posteriors: new Map(), mapChoices: new Map() };
        }

        // Exact Viterbi MAP edit set
        const mapChoices = new Map();
        if (Number.isFinite(V[n][targetIdx])) {
            let curS = targetIdx;
            for (let i = n; i >= 1; i--) {
                const oi = VChoice[i][curS];
                const ps = VPrev[i][curS];
                if (oi < 0 || ps < 0) break;
                const opt = variables[i - 1].options[oi];
                if (opt && opt.delta !== 0) {
                    mapChoices.set(variables[i - 1].id, opt);
                }
                curS = ps;
            }
        }

        // Exact backward sweep computing per-variable marginal posteriors on the fly
        let bNext = new Float64Array(numStates);
        bNext.fill(-Infinity);
        bNext[targetIdx] = 0;
        const posteriors = new Map();

        for (let i = n - 1; i >= 0; i--) {
            const v = variables[i];
            const opts = v.options;
            const fCur = F[i];
            const bCur = new Float64Array(numStates);
            bCur.fill(-Infinity);
            const optLogMarg = new Float64Array(opts.length);
            optLogMarg.fill(-Infinity);

            for (let si = 0; si < numStates; si++) {
                const fv = fCur[si];
                if (fv === -Infinity) continue;
                let accB = -Infinity;
                for (let oi = 0; oi < opts.length; oi++) {
                    const opt = opts[oi];
                    const ns = si + opt.delta;
                    if (ns < 0 || ns >= numStates) continue;
                    const bn = bNext[ns];
                    if (bn === -Infinity) continue;
                    const stepLog = opt.logP + bn;
                    accB = logAddExp(accB, stepLog);
                    optLogMarg[oi] = logAddExp(optLogMarg[oi], fv + stepLog);
                }
                bCur[si] = accB;
            }
            bNext = bCur;

            const pStay = optLogMarg[0] === -Infinity ? 0 : Math.min(1, Math.max(0, Math.exp(optLogMarg[0] - logZ)));
            const posterior = Math.min(1, Math.max(0, 1 - pStay));
            let bestOpt = null;
            let bestOptProb = -1;
            for (let oi = 1; oi < opts.length; oi++) {
                if (optLogMarg[oi] === -Infinity) continue;
                const op = Math.exp(optLogMarg[oi] - logZ);
                if (op > bestOptProb) {
                    bestOptProb = op;
                    bestOpt = opts[oi];
                }
            }
            const mapOpt = mapChoices.get(v.id) || null;
            if (bestOpt || mapOpt) {
                const chosen = mapOpt || bestOpt;
                posteriors.set(v.id, {
                    id: v.id,
                    posterior: Math.round(posterior * 10000) / 10000,
                    inMap: Boolean(mapOpt),
                    bestDelta: chosen.delta,
                    bestCount: chosen.count ?? null,
                    bestOptionProb: Math.round(Math.max(0, bestOptProb) * 10000) / 10000,
                    makeItem: v.makeItem
                });
            }
        }

        return {
            feasible: true,
            logZ,
            backwardLogZ: bNext[zeroIdx],
            posteriors,
            mapChoices
        };
    }

    function solveCountConstrainedPosteriors(metrics, referenceDelta, options) {
        options = options || {};
        if (!Array.isArray(metrics) || metrics.length < 2 || !(metrics[0] > 0)) {
            return { feasible: false, logZ: -Infinity, posteriors: new Map(), mapChoices: new Map() };
        }
        const refDelta = Number.isFinite(referenceDelta) ? Math.round(referenceDelta) : 0;
        if (!refDelta || Math.abs(refDelta) > COUNT_SOLVER_MAX_ABS_DELTA) {
            return { feasible: false, logZ: -Infinity, posteriors: new Map(), mapChoices: new Map() };
        }
        const targetDelta = -refDelta;
        const dismissed = options.dismissed instanceof Set ? options.dismissed : new Set();
        const width = metrics[0];
        const medianSingleHeight = estimateMedianSingleStaffHeight(metrics);
        const variables = [];
        const seenIds = new Set();

        function pushVar(id, rawOptions, makeItem) {
            if (seenIds.has(id) || dismissed.has(id)) return;
            const normalized = normalizeVariableOptions(rawOptions);
            if (!normalized) return;
            seenIds.add(id);
            variables.push({ id, options: normalized, makeItem });
        }

        for (let pageNumber = 1; pageNumber < metrics.length; pageNumber++) {
            const page = metrics[pageNumber];
            if (!page || !Array.isArray(page.cxs) || !Array.isArray(page.bxs)) continue;
            const signals = Array.isArray(page.reviewSignals) ? page.reviewSignals : [];

            for (let systemIndex = 0; systemIndex < page.cxs.length; systemIndex++) {
                const system = page.cxs[systemIndex];
                const bars = page.bxs[systemIndex];
                if (!system || !Array.isArray(bars) || bars.length < 2) continue;
                const sig = signals[systemIndex] || null;
                if (isDivisiSystem(system, sig, medianSingleHeight)) continue;

                // Mirror buildExceptionQueue: defer systems with unconfirmed grouping checks
                const isDiv2 = isTwoStaffCnnDivisi(system, sig);
                const pairProbVal = Number.isFinite(sig?.pairProb) ? sig.pairProb
                    : (Number.isFinite(system?.autoDivisi?.pairProb) ? system.autoDivisi.pairProb : null);
                if (isDiv2 && pairProbVal !== null && pairProbVal < 0.85 &&
                    !dismissed.has(`p${pageNumber}:s${systemIndex}:divisi_pair_check`)) continue;
                const isFsCnn = isFullScoreCnnSystem(system, sig);
                const sysConfVal = Number.isFinite(sig?.systemConf) ? sig.systemConf
                    : (Number.isFinite(system?.autoFullScore?.systemConf) ? system.autoFullScore.systemConf : null);
                if (isFsCnn && sysConfVal !== null && sysConfVal < 0.85 &&
                    !dismissed.has(`p${pageNumber}:s${systemIndex}:fullscore_system_check`)) continue;

                const spatium = estimateSpatium(system, sig, width);
                const minGap = Math.max(3, 3 * spatium);
                const matchTol = Math.max(4, 0.6 * spatium);
                const { absBars, printedInternal, isInsideMmrSpan } = buildRestSplitContext(system, bars);
                const leftAbs = absBars[0];
                const rightAbs = absBars[absBars.length - 1];
                const barThreshold = sig?.t || 0.534;

                // 1. Accepted interior barlines -> removal (-1 measure)
                if (sig && Array.isArray(sig.acc)) {
                    for (const entry of sig.acc) {
                        if (!entry || !Number.isFinite(entry.x) || !Number.isFinite(entry.s)) continue;
                        const liveBar = printedInternal.find(bx => Math.abs(bx - entry.x) <= matchTol);
                        if (liveBar === undefined) continue;
                        if (liveBar <= leftAbs + minGap || liveBar >= rightAbs - minGap) continue;
                        if (isInsideMmrSpan(liveBar)) continue;
                        const lowCont = Number.isFinite(entry.c) && entry.c < 0.50;
                        let pKeep = clampProb(entry.s, 1e-4, 0.9999);
                        if (lowCont) pKeep = Math.min(pKeep, clampProb(entry.c, 0.15, 0.75));
                        const id = `p${pageNumber}:s${systemIndex}:low_accept:${Math.round(liveBar)}`;
                        pushVar(id, [
                            { delta: 0, w: pKeep },
                            { delta: -1, w: 1 - pKeep }
                        ], () => ({
                            id,
                            kind: 'low_accept',
                            page: pageNumber,
                            systemIndex,
                            x: liveBar,
                            score: entry.s,
                            continuity: Number.isFinite(entry.c) ? entry.c : undefined,
                            threshold: barThreshold,
                            spatium,
                            risk: Math.max(1 - entry.s, lowCont ? (1 - entry.c) * 0.75 : 0),
                            label: lowCont && entry.s >= 0.98 ? 'Broken/non-vertical barline' : 'Low-confidence barline',
                            detail: lowCont && entry.s >= 0.98
                                ? `Stroke continuity ${(entry.c * 100).toFixed(0)}% despite ${(entry.s * 100).toFixed(1)}% CNN score. Check for a dashed barline, time signature, or broken ink.`
                                : `CNN score ${(entry.s * 100).toFixed(1)}% (cutoff ${(barThreshold * 100).toFixed(1)}%). Keep if real or remove if false.`
                        }));
                    }
                }

                // 2. Rejected + rescued interior barlines -> addition (+1 measure)
                const proposedBarXs = [];
                if (sig && Array.isArray(sig.rej)) {
                    for (const entry of sig.rej) {
                        if (!entry || !Number.isFinite(entry.x) || !Number.isFinite(entry.s)) continue;
                        if (entry.x <= leftAbs + minGap || entry.x >= rightAbs - minGap) continue;
                        if (isInsideMmrSpan(entry.x)) continue;
                        if (printedInternal.some(bx => Math.abs(bx - entry.x) < minGap)) continue;
                        const pAdd = clampProb(entry.s, 1e-4, 0.95);
                        const id = `p${pageNumber}:s${systemIndex}:borderline_reject:${Math.round(entry.x)}`;
                        proposedBarXs.push(entry.x);
                        pushVar(id, [
                            { delta: 0, w: 1 - pAdd },
                            { delta: 1, w: pAdd }
                        ], () => ({
                            id,
                            kind: 'borderline_reject',
                            page: pageNumber,
                            systemIndex,
                            x: entry.x,
                            score: entry.s,
                            threshold: barThreshold,
                            spatium,
                            risk: 0.4 + entry.s,
                            label: 'Possible missed barline',
                            detail: `Rejected candidate scored ${(entry.s * 100).toFixed(1)}%. Add if this is a real barline, or ignore.`
                        }));
                    }
                }
                if (sig && Array.isArray(sig.possibleBars)) {
                    for (const entry of sig.possibleBars) {
                        if (!entry || !Number.isFinite(entry.x)) continue;
                        if (entry.x <= leftAbs + minGap || entry.x >= rightAbs - minGap) continue;
                        if (isInsideMmrSpan(entry.x)) continue;
                        if (printedInternal.some(bx => Math.abs(bx - entry.x) < minGap)) continue;
                        if (proposedBarXs.some(px => Math.abs(px - entry.x) < minGap)) continue;
                        const rawS = Number.isFinite(entry.s) ? entry.s : 0.80;
                        const pAdd = clampProb(rawS * 0.65, 0.05, 0.80);
                        const id = `p${pageNumber}:s${systemIndex}:borderline_reject:${Math.round(entry.x)}`;
                        proposedBarXs.push(entry.x);
                        pushVar(id, [
                            { delta: 0, w: 1 - pAdd },
                            { delta: 1, w: pAdd }
                        ], () => ({
                            id,
                            kind: 'borderline_reject',
                            page: pageNumber,
                            systemIndex,
                            x: entry.x,
                            score: rawS,
                            threshold: barThreshold,
                            spatium,
                            risk: 0.4 + rawS,
                            label: 'Possible missed barline',
                            detail: 'The initial scan skipped this position. The barline model recognized it on a wider search. Check the pink marker.'
                        }));
                    }
                }

                // 3. Suppressed NMS competing barlines -> keeping both (+1 measure)
                if (sig && Array.isArray(sig.nms)) {
                    for (const entry of sig.nms) {
                        if (!entry || !Number.isFinite(entry.x) || !Number.isFinite(entry.wx)) continue;
                        if (entry.x <= leftAbs + minGap || entry.x >= rightAbs - minGap) continue;
                        if (isInsideMmrSpan(entry.wx) || isInsideMmrSpan(entry.x)) continue;
                        const hasWinner = printedInternal.some(bx => Math.abs(bx - entry.wx) <= matchTol);
                        const hasAlt = printedInternal.some(bx => Math.abs(bx - entry.x) <= matchTol);
                        if (!hasWinner || hasAlt) continue;
                        const pBoth = clampProb((Number.isFinite(entry.s) ? entry.s : 0.5) * 0.35, 0.01, 0.40);
                        const id = `p${pageNumber}:s${systemIndex}:nms_conflict:${Math.round(entry.wx)}:${Math.round(entry.x)}`;
                        pushVar(id, [
                            { delta: 0, w: 1 - pBoth },
                            { delta: 1, w: pBoth }
                        ], () => ({
                            id,
                            kind: 'nms_conflict',
                            page: pageNumber,
                            systemIndex,
                            x: entry.wx,
                            altX: entry.x,
                            score: entry.ws,
                            altScore: entry.s,
                            threshold: barThreshold,
                            spatium,
                            risk: 0.75 * (Number.isFinite(entry.s) ? entry.s : 0.5),
                            label: 'Competing nearby barline',
                            detail: `Suppressed nearby candidate (${((entry.s || 0) * 100).toFixed(1)}%) ${Math.round(Math.abs(entry.x - entry.wx))} px from accepted barline.`
                        }));
                    }
                }

                // 4. Multimeasure rest entries (auto-filled counts, alternate digits, suggestions, TACET)
                const mmrSpanIds = new Set();
                if (sig && Array.isArray(sig.mmr)) {
                    for (const entry of sig.mmr) {
                        if (!entry || !Number.isFinite(entry.x0) || !Number.isFinite(entry.x1) || entry.x1 <= entry.x0) continue;
                        if (system.tacetXs?.some(x => x > entry.x0 && x < entry.x1)) continue;
                        const currentSplits = (Array.isArray(system.restSplitXs) ? system.restSplitXs : [])
                            .filter(rx => rx > entry.x0 + 1 && rx < entry.x1 - 1).length;
                        const currentCount = currentSplits + 1;
                        const isTacet = entry.k === 'tacet' || !entry.c;
                        const isAuto = Boolean(entry.auto) || currentCount >= 2;
                        const prob = Number.isFinite(entry.p) ? entry.p : 0;
                        const id = `p${pageNumber}:s${systemIndex}:mmr:${Math.round(entry.x0)}:${Math.round(entry.x1)}`;
                        mmrSpanIds.add(id);

                        const rawOpts = [];
                        if (isTacet && currentCount === 1) {
                            const pRest = clampProb(prob > 0 ? prob : 0.35, 0.10, 0.90);
                            rawOpts.push({ delta: 0, count: 1, w: 1 - pRest });
                            const maxTacetDelta = Math.min(24, Math.max(8, Math.abs(targetDelta)));
                            let weightSum = 0;
                            const weights = [];
                            for (let d = 1; d <= maxTacetDelta; d++) {
                                const wd = 1 / (1 + 0.35 * (d - 1));
                                weights.push(wd);
                                weightSum += wd;
                            }
                            for (let d = 1; d <= maxTacetDelta; d++) {
                                rawOpts.push({ delta: d, count: d + 1, w: pRest * (weights[d - 1] / weightSum) });
                            }
                        } else if (!isTacet && entry.c >= 2) {
                            const altPairs = [];
                            if (Array.isArray(entry.alt) && Number.isInteger(entry.alt[0]) && entry.alt[0] >= 2) {
                                altPairs.push([entry.alt[0], Number.isFinite(entry.alt[1]) ? entry.alt[1] : 0.05]);
                            }
                            if (Array.isArray(entry.alts)) {
                                for (const pair of entry.alts) {
                                    if (Array.isArray(pair) && Number.isInteger(pair[0]) && pair[0] >= 2) {
                                        altPairs.push([pair[0], Number.isFinite(pair[1]) ? pair[1] : 0.03]);
                                    }
                                }
                            }
                            if (currentCount === entry.c) {
                                rawOpts.push({ delta: 0, count: currentCount, w: clampProb(prob, 0.05, 0.999) });
                                rawOpts.push({ delta: 1 - currentCount, count: 1, w: clampProb((1 - prob) * 0.6, 1e-4, 0.45) });
                                for (const [altC, altP] of altPairs) {
                                    if (altC !== currentCount) {
                                        rawOpts.push({ delta: altC - currentCount, count: altC, w: clampProb(altP, 1e-4, 0.90) });
                                    }
                                }
                            } else if (currentCount === 1) {
                                rawOpts.push({ delta: 0, count: 1, w: clampProb(1 - prob, 0.05, 0.999) });
                                rawOpts.push({ delta: entry.c - 1, count: entry.c, w: clampProb(prob, 0.01, 0.99) });
                                for (const [altC, altP] of altPairs) {
                                    if (altC !== 1) {
                                        rawOpts.push({ delta: altC - 1, count: altC, w: clampProb(altP, 1e-4, 0.90) });
                                    }
                                }
                            }
                        }

                        if (rawOpts.length >= 2) {
                            const altCount = Array.isArray(entry.alt) && Number.isInteger(entry.alt[0]) ? entry.alt[0] : null;
                            const altProb = Array.isArray(entry.alt) && Number.isFinite(entry.alt[1]) ? entry.alt[1] : 0;
                            const kind = isTacet ? 'mmr_tacet' : (isAuto ? 'mmr_verify' : 'mmr_suggest');
                            const suggestedCount = isTacet ? 0 : (currentCount >= 2 ? currentCount : entry.c);
                            pushVar(id, rawOpts, () => ({
                                id,
                                kind,
                                page: pageNumber,
                                systemIndex,
                                x: (entry.x0 + entry.x1) / 2,
                                x0: entry.x0,
                                x1: entry.x1,
                                mmrCount: suggestedCount,
                                mmrCurrentCount: currentCount,
                                mmrProb: prob,
                                mmrAltCount: altCount,
                                mmrAltProb: altProb,
                                mmrAltMatchesRef: false,
                                spatium,
                                risk: isTacet ? 0.90 : (1 - prob),
                                label: isTacet
                                    ? 'Multimeasure rest (TACET / no number)'
                                    : (kind === 'mmr_verify'
                                        ? `Auto-filled rest (${currentCount} bars)`
                                        : `Suggested multimeasure rest (${entry.c} bars)`),
                                detail: isTacet
                                    ? 'Detected a multimeasure rest bar with no readable numeral above it (likely TACET or smudged). Type the bar count and press Enter, or press X to skip.'
                                    : (kind === 'mmr_verify'
                                        ? `Auto-split as ${currentCount} bars (${(prob * 100).toFixed(1)}% confidence). Press A to keep, X to revert to 1 bar, or type a different count.`
                                        : `Detected ${entry.c}-bar rest (${(prob * 100).toFixed(1)}% confidence, not auto-applied). Press A to apply ${entry.c}, X to ignore, or type a count.`)
                            }));
                        }
                    }
                }

                // 5. Weak / possible multimeasure rests (p below presence trigger, usually 2-4 bar rests)
                if (sig && Array.isArray(sig.possibleRests)) {
                    for (const entry of sig.possibleRests) {
                        if (!entry || !Number.isFinite(entry.x0) || !Number.isFinite(entry.x1) || !Number.isFinite(entry.p)) continue;
                        const bi = bars.findIndex(x => Math.abs(x - entry.x1) < 1);
                        if (!isUnsplitSpan(system, bars, bi) || Math.abs(bars[bi - 1] - entry.x0) >= 1) continue;
                        const x0 = bars[bi - 1], x1 = bars[bi];
                        const id = `p${pageNumber}:s${systemIndex}:mmr:${Math.round(x0)}:${Math.round(x1)}`;
                        if (mmrSpanIds.has(id)) continue;
                        const pRest = clampProb(entry.p, 0.01, 0.65);
                        const rawOpts = [
                            { delta: 0, count: 1, w: 1 - pRest },
                            { delta: 1, count: 2, w: pRest * 0.50 },
                            { delta: 2, count: 3, w: pRest * 0.28 },
                            { delta: 3, count: 4, w: pRest * 0.12 },
                            { delta: 4, count: 5, w: pRest * 0.04 },
                            { delta: 5, count: 6, w: pRest * 0.03 },
                            { delta: 6, count: 7, w: pRest * 0.015 },
                            { delta: 7, count: 8, w: pRest * 0.015 }
                        ];
                        pushVar(id, rawOpts, () => ({
                            id,
                            kind: 'mmr_tacet',
                            page: pageNumber,
                            systemIndex,
                            x: (x0 + x1) / 2,
                            x0,
                            x1,
                            mmrCount: 0,
                            mmrCurrentCount: 1,
                            mmrProb: entry.p,
                            spatium,
                            risk: entry.p,
                            label: 'Possible missed rest',
                            detail: 'Check for a rest count above, below or between the staves. Type the printed count and press Enter, or press X to skip.'
                        }));
                    }
                }

                // 6. Short line endings (potential courtesy signature, -1) when extra measures exist
                if (targetDelta < 0 && !sig?.trim) {
                    const shortEnd = shortEndingItem(system, bars, sig, pageNumber, systemIndex, width, dismissed);
                    if (shortEnd) {
                        pushVar(shortEnd.id, [
                            { delta: 0, w: 0.65 },
                            { delta: -1, w: 0.35 }
                        ], () => shortEnd);
                    }
                }
            }
        }

        return runCountConstrainedDp(variables, targetDelta);
    }

    function formatCountSolverNote(entry, refDelta) {
        const pct = Math.round(entry.posterior * 100);
        const dir = refDelta > 0 ? `${refDelta} extra` : `${Math.abs(refDelta)} missing`;
        const action = entry.bestCount != null && entry.bestCount >= 2
            ? `use ${entry.bestCount} bars`
            : (entry.bestCount === 1
                ? 'revert to 1 bar'
                : (entry.bestDelta > 0 ? `+${entry.bestDelta} bar${entry.bestDelta === 1 ? '' : 's'}` : `${entry.bestDelta} bar${entry.bestDelta === -1 ? '' : 's'}`));
        return ` Count solver (${pct}% likelihood for ${dir}): ${action}.`;
    }

    function shouldSurfaceCountSolverItem(item, entry, refDelta, preset) {
        if (!item || item.kind !== 'low_accept') return true;
        const lowCont = Number.isFinite(item.continuity) && item.continuity < 0.58;
        if (lowCont) return true;
        const score = Number.isFinite(item.score) ? item.score : 0;
        if (score < preset.acceptBelow) return true;
        // High-confidence solid barlines should only surface when a small extra-bar
        // discrepancy concentrates posterior mass on a specific suspect, never when
        // a large count mismatch smears uniform probability across dozens of 100% bars.
        if (!(refDelta > 0)) return false;
        if (score >= 0.995) {
            return refDelta <= 3 && entry.posterior >= 0.50;
        }
        return refDelta <= 5 && entry.posterior >= 0.25;
    }

    function shouldLogConfirmHardCase(item) {
        if (!item) return false;
        if (item.kind === 'borderline_reject') return true;
        if (item.kind !== 'low_accept') return false;
        const lowCont = Number.isFinite(item.continuity) && item.continuity < 0.58;
        if (lowCont) return true;
        return !Number.isFinite(item.score) || item.score < 0.98;
    }

    function applyCountSolverToItem(item, entry, refDelta) {
        item.countPosterior = entry.posterior;
        item.countMapMatch = entry.inMap;
        item.countSuggestedDelta = entry.bestDelta;
        item.countSuggestedCount = entry.bestCount;
        const boostedRisk = Math.min(0.995, (entry.inMap ? 0.92 : 0.84) + 0.075 * entry.posterior);
        if (boostedRisk > item.risk) item.risk = boostedRisk;
        if (MMR_KINDS.has(item.kind) && entry.bestCount !== null && entry.bestCount >= 2 &&
            entry.bestCount !== item.mmrCurrentCount) {
            if (!item.mmrAltMatchesRef) {
                item.mmrAltCount = entry.bestCount;
                item.mmrAltMatchesRef = true;
            }
        }
        const note = formatCountSolverNote(entry, refDelta);
        if (typeof item.detail === 'string' && !item.detail.includes('Count solver (')) {
            item.detail += note;
        }
    }

    function buildExceptionQueue(metrics, options) {
        options = options || {};
        const presetName = PRESETS[options.preset] ? options.preset : 'balanced';
        const preset = PRESETS[presetName];
        const dismissed = options.dismissed instanceof Set ? options.dismissed : new Set();
        const sortMode = options.sort === 'risk' ? 'risk' : (options.sort === 'page' ? 'page' : 'type');
        if (!Array.isArray(metrics) || metrics.length < 2 || !(metrics[0] > 0)) return [];

        const width = metrics[0];
        const narrowPxFloor = 3 * width / 1000;
        const medianSingleHeight = estimateMedianSingleStaffHeight(metrics);
        const items = [];

        for (let pageNumber = 1; pageNumber < metrics.length; pageNumber++) {
            const page = metrics[pageNumber];
            if (!page || !Array.isArray(page.cxs) || !Array.isArray(page.bxs)) continue;
            const signals = Array.isArray(page.reviewSignals) ? page.reviewSignals : [];
            const quarterSources = Array.isArray(page.quarterSources) ? page.quarterSources : [];

            for (let systemIndex = 0; systemIndex < page.cxs.length; systemIndex++) {
                const system = page.cxs[systemIndex];
                const bars = page.bxs[systemIndex];
                if (!system || !Array.isArray(bars) || bars.length < 2) continue;

                const sig = signals[systemIndex] || null;
                if (options.missedOnly) {
                    items.push(...missedMeasureItems(system, bars, sig, pageNumber, systemIndex, width, dismissed));
                    continue;
                }
                if (isDivisiSystem(system, sig, medianSingleHeight)) {
                    // Legacy 3+ staff divisi systems bypass per-barline CNN review,
                    // but coincident multi-gap bridges and short courtesy ends are high precision.
                    if (presetName !== 'tight' && system.autoDivisi?.staves?.length >= 3) {
                        items.push(...possibleBarlineItems(system, bars, sig, pageNumber, systemIndex, width, dismissed, null));
                        const divShortEnd = shortEndingItem(system, bars, sig, pageNumber, systemIndex, width, dismissed);
                        if (divShortEnd) items.push(divShortEnd);
                    }
                    continue;
                }
                const spatium = estimateSpatium(system, sig, width);
                const minGap = Math.max(3, 3 * spatium);
                const matchTol = Math.max(4, 0.6 * spatium);
                const { restSplitSet, absBars, printedInternal, isInsideMmrSpan } = buildRestSplitContext(system, bars);
                const leftAbs = absBars[0];
                const rightAbs = absBars[absBars.length - 1];
                const flaggedBarXs = [];

                // 0. Borderline 2-staff CNN divisi pairing check (confirm or split without logging barline hard cases)
                let hasPendingSystemCheck = false;
                const isDiv2 = isTwoStaffCnnDivisi(system, sig);
                const pairProbVal = Number.isFinite(sig?.pairProb) ? sig.pairProb
                    : (Number.isFinite(system?.autoDivisi?.pairProb) ? system.autoDivisi.pairProb : null);
                if (isDiv2 && pairProbVal !== null && pairProbVal < 0.85) {
                    const id = `p${pageNumber}:s${systemIndex}:divisi_pair_check`;
                    if (!dismissed.has(id)) {
                        hasPendingSystemCheck = true;
                        items.push({
                            id,
                            kind: 'divisi_pair_check',
                            page: pageNumber,
                            systemIndex,
                            x: (leftAbs + rightAbs) / 2,
                            x0: leftAbs,
                            x1: rightAbs,
                            pairProb: pairProbVal,
                            spatium,
                            risk: 1.05 + (1 - pairProbVal) * 0.1,
                            label: 'Check divisi pair',
                            detail: `Paired as 2-staff divisi (edge confidence ${(pairProbVal * 100).toFixed(0)}%). Confirm grouping first, or click "Not a divisi" to split and recalculate barlines.`
                        });
                    }
                }

                // 0b. Borderline full-score multi-system boundary check
                const isFsCnn = isFullScoreCnnSystem(system, sig);
                const sysConfVal = Number.isFinite(sig?.systemConf) ? sig.systemConf
                    : (Number.isFinite(system?.autoFullScore?.systemConf) ? system.autoFullScore.systemConf : null);
                if (isFsCnn && sysConfVal !== null && sysConfVal < 0.85) {
                    const id = `p${pageNumber}:s${systemIndex}:fullscore_system_check`;
                    if (!dismissed.has(id)) {
                        hasPendingSystemCheck = true;
                        const reason = sig?.uncertainReason || system?.autoFullScore?.uncertainReason || '';
                        let detail;
                        if (reason === 'top_break' && systemIndex > 0) {
                            detail = `Uncertain split above this system (${(sysConfVal * 100).toFixed(0)}% confidence). Press A if separate, or X to merge with the system above and recalculate barlines.`;
                        } else if (reason === 'bottom_break' && systemIndex < page.cxs.length - 1) {
                            detail = `Uncertain split below this system (${(sysConfVal * 100).toFixed(0)}% confidence). Press A if separate, or X to merge with the system below and recalculate barlines.`;
                        } else if (reason === 'internal_link') {
                            detail = `Uncertain link inside this system (${(sysConfVal * 100).toFixed(0)}% confidence). Press A if grouped correctly, or X/S to split at the dashed gap and recalculate barlines.`;
                        } else {
                            detail = `System grouping confidence ${(sysConfVal * 100).toFixed(0)}%${reason ? ` (${reason.replace('_', ' ')})` : ''}. Confirm grouping, merge/split, or delete if not a real system.`;
                        }
                        items.push({
                            id,
                            kind: 'fullscore_system_check',
                            page: pageNumber,
                            systemIndex,
                            x: (leftAbs + rightAbs) / 2,
                            x0: leftAbs,
                            x1: rightAbs,
                            systemConf: sysConfVal,
                            uncertainReason: reason || null,
                            spatium,
                            risk: 1.04 + (1 - sysConfVal) * 0.1,
                            label: 'Check score system grouping',
                            detail
                        });
                    }
                }

                // Defer per-barline / per-measure flags on this system until its system grouping is confirmed or split
                if (hasPendingSystemCheck) continue;

                // 1. Low-confidence or broken/non-vertical accepted barlines
                if (sig && Array.isArray(sig.acc)) {
                    for (const entry of sig.acc) {
                        if (!entry || !Number.isFinite(entry.x) || !Number.isFinite(entry.s)) continue;
                        const lowScore = entry.s < preset.acceptBelow;
                        const lowCont = Number.isFinite(entry.c) && preset.acceptMinContinuity > 0 && entry.c < preset.acceptMinContinuity;
                        if (!lowScore && !lowCont) continue;
                        const liveBar = printedInternal.find(bx => Math.abs(bx - entry.x) <= matchTol);
                        if (liveBar === undefined) continue; // User already removed it or it's a virtual MMR split
                        if (liveBar <= leftAbs + minGap || liveBar >= rightAbs - minGap) continue;
                        if (isInsideMmrSpan(liveBar)) continue;
                        const id = `p${pageNumber}:s${systemIndex}:low_accept:${Math.round(liveBar)}`;
                        flaggedBarXs.push(liveBar);
                        if (dismissed.has(id)) continue;
                        items.push({
                            id,
                            kind: 'low_accept',
                            page: pageNumber,
                            systemIndex,
                            x: liveBar,
                            score: entry.s,
                            continuity: Number.isFinite(entry.c) ? entry.c : undefined,
                            threshold: sig.t || 0.534,
                            spatium,
                            risk: Math.max(1 - entry.s, lowCont ? (1 - entry.c) * 0.75 : 0),
                            label: lowScore ? 'Low-confidence barline' : 'Broken/non-vertical barline',
                            detail: lowScore
                                ? `CNN score ${(entry.s * 100).toFixed(1)}% (cutoff ${((sig.t || 0.534) * 100).toFixed(1)}%). Keep if real or remove if false.`
                                : `Stroke continuity ${(entry.c * 100).toFixed(0)}% despite ${(entry.s * 100).toFixed(1)}% CNN score. Check for a dashed barline, time signature, or broken ink.`
                        });
                    }
                }

                // 2. NMS competing candidates (e.g. shifted barline or double barline)
                if (preset.includeNms && sig && Array.isArray(sig.nms)) {
                    for (const entry of sig.nms) {
                        if (!entry || !Number.isFinite(entry.x) || !Number.isFinite(entry.wx)) continue;
                        if (entry.x <= leftAbs + minGap || entry.x >= rightAbs - minGap) continue;
                        if (isInsideMmrSpan(entry.wx) || isInsideMmrSpan(entry.x)) continue;
                        const hasWinner = printedInternal.some(bx => Math.abs(bx - entry.wx) <= matchTol);
                        const hasAlt = printedInternal.some(bx => Math.abs(bx - entry.x) <= matchTol);
                        if (!hasWinner || hasAlt) continue;
                        if (flaggedBarXs.some(fx => Math.abs(fx - entry.wx) <= matchTol)) continue;
                        const id = `p${pageNumber}:s${systemIndex}:nms_conflict:${Math.round(entry.wx)}:${Math.round(entry.x)}`;
                        if (dismissed.has(id)) continue;
                        items.push({
                            id,
                            kind: 'nms_conflict',
                            page: pageNumber,
                            systemIndex,
                            x: entry.wx,
                            altX: entry.x,
                            score: entry.ws,
                            altScore: entry.s,
                            threshold: sig.t || 0.534,
                            spatium,
                            risk: 0.75 * entry.s,
                            label: 'Competing nearby barline',
                            detail: `Suppressed nearby candidate (${(entry.s * 100).toFixed(1)}%) ${Math.round(Math.abs(entry.x - entry.wx))} px from accepted barline.`
                        });
                    }
                }

                // 3. Borderline rejected candidates (possible missed barlines)
                const rejectedXs = [];
                if (sig && Array.isArray(sig.rej)) {
                    for (const entry of sig.rej) {
                        if (!entry || !Number.isFinite(entry.x) || !Number.isFinite(entry.s)) continue;
                        if (entry.s < preset.rejectAbove) continue;
                        if (entry.x <= leftAbs + minGap || entry.x >= rightAbs - minGap) continue;
                        if (isInsideMmrSpan(entry.x)) continue;
                        if (printedInternal.some(bx => Math.abs(bx - entry.x) < minGap)) continue; // Already added
                        const id = `p${pageNumber}:s${systemIndex}:borderline_reject:${Math.round(entry.x)}`;
                        rejectedXs.push(entry.x);
                        if (dismissed.has(id)) continue;
                        items.push({
                            id,
                            kind: 'borderline_reject',
                            page: pageNumber,
                            systemIndex,
                            x: entry.x,
                            score: entry.s,
                            threshold: sig.t || 0.534,
                            spatium,
                            risk: 0.4 + entry.s,
                            label: 'Possible missed barline',
                            detail: `Rejected candidate scored ${(entry.s * 100).toFixed(1)}%. Add if this is a real barline, or ignore.`
                        });
                    }
                }
                if (presetName !== 'tight' && Array.isArray(sig?.possibleBars) && sig.possibleBars.length) {
                    items.push(...possibleBarlineItems(system, bars, sig, pageNumber, systemIndex, width, dismissed, rejectedXs, preset.possibleBarMinScore));
                }

                // 4. Narrow measure anomalies (always live from current bxs, ignoring virtual restSplitXs)
                for (let b = 1; b < bars.length; b++) {
                    const x0 = absBars[b - 1];
                    const x1 = absBars[b];
                    const w = x1 - x0;
                    const isSplitContinuation = bars[b - 1] < 0 || bars[b] < 0;
                    const touchesRestSplit = restSplitSet.has(Math.round(x0 * 10) / 10) || restSplitSet.has(Math.round(x1 * 10) / 10);
                    if (preset.includeNarrow && !isSplitContinuation && !touchesRestSplit && Number.isFinite(w) &&
                        w <= Math.max(narrowPxFloor, 1.8 * spatium)) {
                        // Pick interior boundary to remove if user presses Remove
                        const removableX = b < bars.length - 1 ? x1 : (b > 1 ? x0 : null);
                        const id = `p${pageNumber}:s${systemIndex}:narrow_measure:${Math.round(x0)}:${Math.round(x1)}`;
                        if (!dismissed.has(id)) {
                            items.push({
                                id,
                                kind: 'narrow_measure',
                                page: pageNumber,
                                systemIndex,
                                x: (x0 + x1) / 2,
                                x0,
                                x1,
                                removableX,
                                spatium,
                                risk: 0.85,
                                label: 'Very narrow measure',
                                detail: `Measure width is only ${Math.round(w)} px. Likely an extra barline or double-barline split.`
                            });
                        }
                    }
                }

                // 4b. Multimeasure rest signals (borderline auto-fills, unapplied suggestions, and TACET/no-numeral H-bars)
                if (sig && Array.isArray(sig.mmr)) {
                    const refDelta = Number.isFinite(options.referenceDelta) ? options.referenceDelta : null;
                    for (const entry of sig.mmr) {
                        if (!entry || !Number.isFinite(entry.x0) || !Number.isFinite(entry.x1) || entry.x1 <= entry.x0) continue;
                        // A manual TACET supersedes any old numeral prediction for this span.
                        if (system.tacetXs?.some(x => x > entry.x0 && x < entry.x1)) continue;
                        const currentSplits = (Array.isArray(system.restSplitXs) ? system.restSplitXs : [])
                            .filter(rx => rx > entry.x0 + 1 && rx < entry.x1 - 1).length;
                        const currentCount = currentSplits + 1;
                        const isTacet = entry.k === 'tacet' || !entry.c;
                        const isAuto = Boolean(entry.auto) || currentCount >= 2;
                        const prob = Number.isFinite(entry.p) ? entry.p : 0;
                        const altCount = Array.isArray(entry.alt) && Number.isInteger(entry.alt[0]) ? entry.alt[0] : null;
                        const altProb = Array.isArray(entry.alt) && Number.isFinite(entry.alt[1]) ? entry.alt[1] : 0;
                        const altMatchesRef = refDelta !== null && refDelta !== 0 && altCount !== null &&
                            (altCount - currentCount) === -refDelta;

                        if (!isTacet && isAuto && prob >= preset.mmrVerifyBelow && !altMatchesRef) continue;
                        const kind = isTacet ? 'mmr_tacet' : (isAuto ? 'mmr_verify' : 'mmr_suggest');
                        const id = `p${pageNumber}:s${systemIndex}:mmr:${Math.round(entry.x0)}:${Math.round(entry.x1)}`;
                        if (dismissed.has(id)) continue;

                        const suggestedCount = isTacet ? 0 : (currentCount >= 2 ? currentCount : entry.c);
                        let label, detail;
                        if (isTacet) {
                            label = 'Multimeasure rest (TACET / no number)';
                            detail = 'Detected a multimeasure rest bar with no readable numeral above it (likely TACET or smudged). Type the bar count and press Enter, or press X to skip.';
                        } else if (kind === 'mmr_verify') {
                            label = `Auto-filled rest (${currentCount} bars)`;
                            detail = `Auto-split as ${currentCount} bars (${(prob * 100).toFixed(1)}% confidence). Press A to keep, X to revert to 1 bar, or type a different count.`;
                            if (altMatchesRef) {
                                detail += ` Alternate reading of ${altCount} bars.`;
                            }
                        } else {
                            label = `Suggested multimeasure rest (${entry.c} bars)`;
                            detail = `Detected ${entry.c}-bar rest (${(prob * 100).toFixed(1)}% confidence, not auto-applied). Press A to apply ${entry.c}, X to ignore, or type a count.`;
                        }
                        items.push({
                            id,
                            kind,
                            page: pageNumber,
                            systemIndex,
                            x: (entry.x0 + entry.x1) / 2,
                            x0: entry.x0,
                            x1: entry.x1,
                            mmrCount: suggestedCount,
                            mmrCurrentCount: currentCount,
                            mmrProb: prob,
                            mmrAltCount: altCount,
                            mmrAltProb: altProb,
                            mmrAltMatchesRef: altMatchesRef,
                            spatium,
                            risk: altMatchesRef ? 0.99 : (isTacet ? 0.90 : (1 - prob)),
                            label,
                            detail
                        });
                    }
                }
                if (sig && Array.isArray(sig.possibleRests) && Number.isFinite(preset.possibleRestMinProb) && preset.possibleRestMinProb <= 1) {
                    const mmrSeen = new Set((sig.mmr || []).map(e => `${Math.round(e.x0)}:${Math.round(e.x1)}`));
                    for (const entry of sig.possibleRests) {
                        if (!entry || !Number.isFinite(entry.x0) || !Number.isFinite(entry.x1) || !Number.isFinite(entry.p)) continue;
                        if (entry.p < preset.possibleRestMinProb) continue;
                        const bi = bars.findIndex(x => Math.abs(x - entry.x1) < 1);
                        if (!isUnsplitSpan(system, bars, bi) || Math.abs(bars[bi - 1] - entry.x0) >= 1) continue;
                        const x0 = bars[bi - 1], x1 = bars[bi];
                        if (mmrSeen.has(`${Math.round(x0)}:${Math.round(x1)}`)) continue;
                        const id = `p${pageNumber}:s${systemIndex}:mmr:${Math.round(x0)}:${Math.round(x1)}`;
                        if (dismissed.has(id)) continue;
                        items.push({
                            id,
                            kind: 'mmr_tacet',
                            page: pageNumber,
                            systemIndex,
                            x: (x0 + x1) / 2,
                            x0,
                            x1,
                            mmrCount: 0,
                            mmrCurrentCount: 1,
                            mmrProb: entry.p,
                            spatium,
                            risk: entry.p,
                            label: 'Possible multimeasure rest',
                            detail: `Rest presence score ${(entry.p * 100).toFixed(0)}% with no readable numeral. Type the printed count and press Enter, or press X to skip.`
                        });
                    }
                }

                // 5. Structural staff flags
                if (preset.includeStructural) {
                    const isGapRecovered = Boolean(sig?.gap) || quarterSources[systemIndex] === 'gap_scan';
                    if (isGapRecovered) {
                        const id = `p${pageNumber}:s${systemIndex}:gap_staff`;
                        if (!dismissed.has(id)) {
                            items.push({
                                id,
                                kind: 'gap_staff',
                                page: pageNumber,
                                systemIndex,
                                x: (leftAbs + rightAbs) / 2,
                                x0: leftAbs,
                                x1: rightAbs,
                                spatium,
                                risk: 0.45,
                                label: 'Gap-recovered staff',
                                detail: 'Staff was recovered inside a vertical gap. Confirm it is a real staff and not a title/cue artifact.'
                            });
                        }
                    }
                    if (sig?.trim) {
                        const id = `p${pageNumber}:s${systemIndex}:trimmed_end`;
                        if (!dismissed.has(id)) {
                            items.push({
                                id,
                                kind: 'trimmed_end',
                                page: pageNumber,
                                systemIndex,
                                x: rightAbs,
                                spatium,
                                risk: 0.30,
                                label: 'Shortened staff ending',
                                detail: 'Right staff boundary was trimmed before a courtesy key/time signature or open end. Press A to keep, X to remove the end barline, or R to restore the staff edge.'
                            });
                        }
                    } else if (presetName !== 'tight') {
                        const hasNarrowLast = items.some(it => it.page === pageNumber && it.systemIndex === systemIndex &&
                            it.kind === 'narrow_measure' && Math.abs(it.x1 - rightAbs) < 1);
                        if (!hasNarrowLast) {
                            const shortEnd = shortEndingItem(system, bars, sig, pageNumber, systemIndex, width, dismissed);
                            if (shortEnd) items.push(shortEnd);
                        }
                    }
                }
            }
        }

        const refDelta = Number.isFinite(options.referenceDelta) ? Math.round(options.referenceDelta) : 0;
        if (refDelta !== 0 && Math.abs(refDelta) <= COUNT_SOLVER_MAX_ABS_DELTA) {
            const solved = solveCountConstrainedPosteriors(metrics, refDelta, { dismissed });
            if (solved.feasible) {
                const itemsById = new Map();
                for (const it of items) itemsById.set(it.id, it);
                const newlySurfaced = [];

                for (const entry of solved.posteriors.values()) {
                    const actionable = entry.posterior >= 0.10 || (entry.inMap && entry.posterior >= 0.05);
                    if (!actionable) continue;
                    const existing = itemsById.get(entry.id);
                    if (existing) {
                        applyCountSolverToItem(existing, entry, refDelta);
                    } else if (!options.missedOnly && typeof entry.makeItem === 'function') {
                        newlySurfaced.push(entry);
                    }
                }

                if (newlySurfaced.length) {
                    newlySurfaced.sort((a, b) =>
                        ((b.inMap ? 1 : 0) - (a.inMap ? 1 : 0)) ||
                        (b.posterior - a.posterior)
                    );
                    const surfaceCap = Math.min(18, Math.max(6, Math.abs(refDelta) * 3));
                    let surfacedCount = 0;
                    for (const entry of newlySurfaced) {
                        if (surfacedCount >= surfaceCap) break;
                        const created = entry.makeItem();
                        if (!created || itemsById.has(created.id)) continue;
                        if (!shouldSurfaceCountSolverItem(created, entry, refDelta, preset)) continue;
                        applyCountSolverToItem(created, entry, refDelta);
                        itemsById.set(created.id, created);
                        items.push(created);
                        surfacedCount++;
                    }
                }
            }
        }

        if (sortMode === 'risk') {
            items.sort((a, b) => (b.risk - a.risk) || (a.page - b.page) || (a.systemIndex - b.systemIndex) || (a.x - b.x));
        } else if (sortMode === 'page') {
            items.sort((a, b) =>
                (a.page - b.page) ||
                (a.systemIndex - b.systemIndex) ||
                (((KIND_ORDER[a.kind] === 0) ? 0 : 1) - ((KIND_ORDER[b.kind] === 0) ? 0 : 1)) ||
                (a.x - b.x)
            );
        } else {
            items.sort((a, b) =>
                ((KIND_ORDER[a.kind] ?? 99) - (KIND_ORDER[b.kind] ?? 99)) ||
                ((b.countMapMatch ? 1 : 0) - (a.countMapMatch ? 1 : 0)) ||
                ((b.mmrAltMatchesRef ? 1 : 0) - (a.mmrAltMatchesRef ? 1 : 0)) ||
                ((b.countPosterior || 0) - (a.countPosterior || 0)) ||
                (a.page - b.page) || (a.systemIndex - b.systemIndex) || (a.x - b.x)
            );
        }
        return items;
    }

    function addBarlineToMetrics(metrics, pageNumber, systemIndex, x) {
        const bars = metrics?.[pageNumber]?.bxs?.[systemIndex];
        if (!Array.isArray(bars)) return null;
        const rounded = Math.round(x * 10) / 10;
        if (bars.some(b => Math.abs(Math.abs(b) - rounded) <= 3)) return null;
        const before = bars.slice();
        bars.push(rounded);
        bars.sort((a, b) => Math.abs(a) - Math.abs(b));
        return { pageNumber, systemIndex, before, addedX: rounded };
    }

    function removeBarlineFromMetrics(metrics, pageNumber, systemIndex, targetX, tolerance) {
        const bars = metrics?.[pageNumber]?.bxs?.[systemIndex];
        const staff = metrics?.[pageNumber]?.cxs?.[systemIndex];
        if (!Array.isArray(bars) || bars.length <= 2) return null;
        const tol = Number.isFinite(tolerance) ? tolerance : 6;
        let bestIdx = -1, bestDist = Infinity;
        // Do not remove structural system endpoints (0 and length - 1)
        for (let i = 1; i < bars.length - 1; i++) {
            const dist = Math.abs(Math.abs(bars[i]) - targetX);
            if (dist <= tol && dist < bestDist) {
                bestDist = dist;
                bestIdx = i;
            }
        }
        if (bestIdx < 0) return null;
        const before = bars.slice();
        const removedX = Math.abs(bars[bestIdx]);
        bars.splice(bestIdx, 1);
        const beforeRestSplits = Array.isArray(staff?.restSplitXs) ? staff.restSplitXs.slice() : null;
        const wasRestSplit = !!(beforeRestSplits && beforeRestSplits.some(rx => Math.abs(rx - removedX) <= 0.5));
        if (beforeRestSplits) {
            staff.restSplitXs = beforeRestSplits.filter(rx => Math.abs(rx - removedX) > 0.5);
        }
        return { pageNumber, systemIndex, before, beforeRestSplits, removedX, wasRestSplit };
    }

    function removeStartBarlineFromMetrics(metrics, pageNumber, systemIndex) {
        const bars = metrics?.[pageNumber]?.bxs?.[systemIndex];
        const staff = metrics?.[pageNumber]?.cxs?.[systemIndex];
        if (!Array.isArray(bars) || bars.length <= 2) return null;
        if (!(bars[0] > 0)) return null;
        const before = bars.slice();
        const beforeRestSplits = Array.isArray(staff?.restSplitXs) ? staff.restSplitXs.slice() : null;
        const removedX = Math.abs(bars.shift());
        const newLeftX = Math.abs(bars[0]);
        if (beforeRestSplits) {
            const nextSplits = beforeRestSplits.filter(rx => Math.abs(rx) > newLeftX + 0.5);
            if (nextSplits.length > 0) staff.restSplitXs = nextSplits;
            else delete staff.restSplitXs;
        }
        return { pageNumber, systemIndex, before, beforeRestSplits, removedX, newLeftX };
    }

    function removeEndBarlineFromMetrics(metrics, pageNumber, systemIndex) {
        const bars = metrics?.[pageNumber]?.bxs?.[systemIndex];
        const staff = metrics?.[pageNumber]?.cxs?.[systemIndex];
        if (!Array.isArray(bars) || bars.length <= 2) return null;
        if (!(bars[bars.length - 1] > 0)) return null;
        const before = bars.slice();
        const beforeRestSplits = Array.isArray(staff?.restSplitXs) ? staff.restSplitXs.slice() : null;
        const removedX = Math.abs(bars.pop());
        const newRightX = Math.abs(bars[bars.length - 1]);
        if (beforeRestSplits) {
            const nextSplits = beforeRestSplits.filter(rx => Math.abs(rx) < newRightX - 0.5);
            if (nextSplits.length > 0) staff.restSplitXs = nextSplits;
            else delete staff.restSplitXs;
        }
        return { pageNumber, systemIndex, before, beforeRestSplits, removedX, newRightX };
    }

    function restoreEndBarlineInMetrics(metrics, pageNumber, systemIndex) {
        const bars = metrics?.[pageNumber]?.bxs?.[systemIndex];
        const staff = metrics?.[pageNumber]?.cxs?.[systemIndex];
        const edgeX = Number(staff?.xs?.x2);
        if (!Array.isArray(bars) || bars.length < 2 || !Number.isFinite(edgeX)) return null;
        const currentRight = Math.abs(bars[bars.length - 1]);
        if (!(edgeX > currentRight + 2)) return null;
        const before = bars.slice();
        const beforeRestSplits = Array.isArray(staff?.restSplitXs) ? staff.restSplitXs.slice() : null;
        const addedX = Math.round(edgeX * 10) / 10;
        bars.push(addedX);
        return { pageNumber, systemIndex, before, beforeRestSplits, addedX };
    }

    function swapBarlineInMetrics(metrics, pageNumber, systemIndex, oldX, newX, tolerance) {
        const bars = metrics?.[pageNumber]?.bxs?.[systemIndex];
        if (!Array.isArray(bars) || bars.length <= 2) return null;
        const before = bars.slice();
        const removed = removeBarlineFromMetrics(metrics, pageNumber, systemIndex, oldX, tolerance);
        if (!removed) return null;
        const rounded = Math.round(newX * 10) / 10;
        bars.push(rounded);
        bars.sort((a, b) => Math.abs(a) - Math.abs(b));
        return { pageNumber, systemIndex, before, beforeRestSplits: removed.beforeRestSplits, removedX: removed.removedX, addedX: rounded };
    }

    const CLOSENESS_KINDS = new Set(['nms_conflict', 'narrow_measure']);
    const MMR_KINDS = new Set(['mmr_verify', 'mmr_suggest', 'mmr_tacet']);
    const REST_MARK_KINDS = new Set(['borderline_reject', 'low_accept', 'nms_conflict', 'narrow_measure', 'trimmed_end']);
    const DISMISSED_STORAGE_PREFIX = 'mw_er_dismissed_v1:';
    const MAX_PERSISTED_DISMISSED = 5000;

    function findMeasureSpanAtX(system, bars, targetX) {
        if (!system || !Array.isArray(bars) || bars.length < 2 || !Number.isFinite(targetX)) return null;
        const restSplits = Array.isArray(system.restSplitXs)
            ? system.restSplitXs.map(v => Math.round(Math.abs(v) * 10) / 10)
            : [];
        const restSplitSet = new Set(restSplits);
        const printed = [];
        for (let i = 0; i < bars.length; i++) {
            const absX = Math.abs(bars[i]);
            if (!Number.isFinite(absX)) continue;
            if (i === 0 || i === bars.length - 1 || !restSplitSet.has(Math.round(absX * 10) / 10)) {
                printed.push(absX);
            }
        }
        printed.sort((a, b) => a - b);
        if (printed.length < 2) return null;

        const makeSpan = (x0, x1) => {
            if (!(x1 > x0 + 1)) return null;
            const splitsInside = restSplits.filter(rx => rx > x0 + 1 && rx < x1 - 1).length;
            return { x0, x1, currentCount: splitsInside + 1 };
        };

        // 1. Inside an interior printed span
        for (let i = 1; i < printed.length; i++) {
            if (targetX > printed[i - 1] + 1 && targetX < printed[i] - 1) {
                return makeSpan(printed[i - 1], printed[i]);
            }
        }
        // 2. Near a printed barline boundary -> prefer span immediately to its left
        let bestIdx = 0;
        let bestDist = Infinity;
        for (let i = 0; i < printed.length; i++) {
            const d = Math.abs(targetX - printed[i]);
            if (d < bestDist) {
                bestDist = d;
                bestIdx = i;
            }
        }
        if (bestIdx > 0) return makeSpan(printed[bestIdx - 1], printed[bestIdx]);
        return makeSpan(printed[0], printed[1]);
    }

    function loadDismissedIds(docKey, storage) {
        const result = new Set();
        if (!docKey || docKey === ':0') return result;
        const store = storage !== undefined ? storage : (typeof sessionStorage !== 'undefined' ? sessionStorage : null);
        if (!store || typeof store.getItem !== 'function') return result;
        try {
            const raw = store.getItem(DISMISSED_STORAGE_PREFIX + docKey);
            if (!raw) return result;
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
                for (let i = 0; i < parsed.length && result.size < MAX_PERSISTED_DISMISSED; i++) {
                    if (typeof parsed[i] === 'string' && parsed[i]) result.add(parsed[i]);
                }
            }
        } catch (_err) { /* ignore unavailable/corrupt sessionStorage */ }
        return result;
    }

    function saveDismissedIds(docKey, dismissedSet, storage) {
        if (!docKey || docKey === ':0') return false;
        const store = storage !== undefined ? storage : (typeof sessionStorage !== 'undefined' ? sessionStorage : null);
        if (!store || typeof store.setItem !== 'function') return false;
        try {
            const list = dismissedSet ? Array.from(dismissedSet).slice(-MAX_PERSISTED_DISMISSED) : [];
            if (list.length === 0 && typeof store.removeItem === 'function') {
                store.removeItem(DISMISSED_STORAGE_PREFIX + docKey);
            } else {
                store.setItem(DISMISSED_STORAGE_PREFIX + docKey, JSON.stringify(list));
            }
            return true;
        } catch (_err) {
            return false;
        }
    }

    function clearDismissedIds(docKey, storage) {
        if (!docKey || docKey === ':0') return false;
        const store = storage !== undefined ? storage : (typeof sessionStorage !== 'undefined' ? sessionStorage : null);
        if (!store || typeof store.removeItem !== 'function') return false;
        try {
            store.removeItem(DISMISSED_STORAGE_PREFIX + docKey);
            return true;
        } catch (_err) {
            return false;
        }
    }

    function setRestSplitCountInMetrics(metrics, pageNumber, systemIndex, x0, x1, newCount) {
        const page = metrics?.[pageNumber];
        const system = page?.cxs?.[systemIndex];
        const bars = page?.bxs?.[systemIndex];
        if (!system || !Array.isArray(bars) || !Number.isInteger(newCount) || newCount < 1 || newCount > 299) return null;
        if (!Number.isFinite(x0) || !Number.isFinite(x1) || x1 <= x0 + 1) return null;

        const before = bars.slice();
        const beforeRestSplits = Array.isArray(system.restSplitXs) ? system.restSplitXs.slice() : null;
        const existingSplits = new Set(
            (beforeRestSplits || []).filter(rx => rx > x0 + 1 && rx < x1 - 1).map(rx => Math.round(Math.abs(rx) * 10) / 10)
        );

        // Remove prior virtual rest splits inside (x0, x1); when applying an MMR split (newCount >= 2),
        // also remove any stray interior barline inside the rest span so it cannot linger or distort bar count.
        const nextBars = bars.filter(b => {
            const absB = Math.abs(b);
            if (existingSplits.has(Math.round(absB * 10) / 10)) return false;
            if (newCount >= 2 && absB > x0 + 1 && absB < x1 - 1) return false;
            return true;
        });
        const nextSplits = (beforeRestSplits || []).filter(rx => !(rx > x0 + 1 && rx < x1 - 1));

        if (newCount >= 2) {
            const step = (x1 - x0) / newCount;
            const existingSet = new Set(nextBars.map(b => Math.round(Math.abs(b) * 10) / 10));
            for (let i = 1; i < newCount; i++) {
                const coord = Math.round((x0 + i * step) * 10) / 10;
                if (!existingSet.has(coord)) {
                    nextBars.push(coord);
                    nextSplits.push(coord);
                    existingSet.add(coord);
                }
            }
            nextBars.sort((a, b) => Math.abs(a) - Math.abs(b));
        }

        page.bxs[systemIndex] = nextBars;
        if (nextSplits.length > 0) system.restSplitXs = nextSplits;
        else delete system.restSplitXs;

        return { pageNumber, systemIndex, before, beforeRestSplits, x0, x1, newCount };
    }

    function systemCenterAtX(system, x) {
        if (!system) return null;
        let lines = Array.isArray(system.cs) ? system.cs : [];
        if (Array.isArray(system.csl) && system.csl.length >= 2 &&
            Array.isArray(system.csr) && system.csr.length === system.csl.length &&
            system.xs && system.xs.x2 > system.xs.x1) {
            const fraction = (x - system.xs.x1) / (system.xs.x2 - system.xs.x1);
            lines = system.csl.map((left, i) => left + fraction * (system.csr[i] - left));
        }
        const finite = lines.filter(Number.isFinite);
        if (finite.length < 2) return null;
        return (Math.min(...finite) + Math.max(...finite)) / 2;
    }

    function recordHardCaseInMetrics(metrics, pageNumber, systemIndex, metricX, label) {
        if (!Array.isArray(metrics) || !(metrics[0] > 0) || !metrics[1] || (label !== 0 && label !== 1)) return null;
        const page = metrics[pageNumber];
        const system = page?.cxs?.[systemIndex];
        const bars = page?.bxs?.[systemIndex];
        if (!system || !Array.isArray(bars) || bars.length < 2) return null;
        const sig = Array.isArray(page.reviewSignals) ? page.reviewSignals[systemIndex] : null;
        if (isDivisiSystem(system, sig, estimateMedianSingleStaffHeight(metrics))) return null;
        const spatium = estimateSpatium(system, sig, metrics[0]);
        const minGap = Math.max(3, 3 * spatium);
        const { restSplitSet, absBars, printedInternal, isInsideMmrSpan } = buildRestSplitContext(system, bars);
        const leftAbs = absBars[0];
        const rightAbs = absBars[absBars.length - 1];
        if (!Number.isFinite(metricX) || metricX <= leftAbs + minGap || metricX >= rightAbs - minGap) return null;
        if (restSplitSet.has(Math.round(metricX * 10) / 10) || isInsideMmrSpan(metricX)) return null;
        if (printedInternal.some(bx => Math.abs(bx - metricX) > 1 && Math.abs(bx - metricX) < minGap)) return null;
        const metricY = systemCenterAtX(system, metricX);
        if (!Number.isFinite(metricY) || metricY < 0) return null;

        const scale = 1000 / metrics[0];
        const x1000 = Math.round(metricX * scale * 10) / 10;
        const y1000 = Math.round(metricY * scale * 10) / 10;
        if (x1000 < 0 || x1000 > 1000 || y1000 < 0) return null;

        const prevList = Array.isArray(metrics[1].reviewHardCases) ? metrics[1].reviewHardCases : null;
        const beforeHardCases = prevList ? prevList.map(ev => ({ ...ev })) : null;
        const nextList = prevList ? prevList.slice() : [];
        const existingIdx = nextList.findIndex(ev =>
            ev && ev.page === pageNumber && Math.abs(ev.x - x1000) <= 2 && Math.abs(ev.y - y1000) <= 6);
        const isDivisi2 = isTwoStaffCnnDivisi(system, sig);
        const isFullScore = isFullScoreCnnSystem(system, sig);
        const entry = isFullScore
            ? { page: pageNumber, x: x1000, y: y1000, label, fullScore: 1 }
            : (isDivisi2
                ? { page: pageNumber, x: x1000, y: y1000, label, divisi: 1 }
                : { page: pageNumber, x: x1000, y: y1000, label });
        if (existingIdx >= 0) nextList[existingIdx] = entry;
        else nextList.push(entry);
        metrics[1].reviewHardCases = nextList;
        return { beforeHardCases, entry };
    }

    function isSplittableAutoDivisi(system) {
        return !!(system && system.autoDivisi && Array.isArray(system.autoDivisi.staves) && system.autoDivisi.staves.length >= 2);
    }

    function isSplittableAutoFullScore(system) {
        return !!(system && system.autoFullScore && Array.isArray(system.autoFullScore.staves) && system.autoFullScore.staves.length >= 2);
    }

    function getSplitGapsForSystem(system, metricWidth) {
        if (!isSplittableAutoFullScore(system)) return [];
        const fsMod = typeof window !== 'undefined' ? window.SynpdfFullScoreCnn : null;
        if (fsMod && typeof fsMod.getMemberStaffGaps === 'function') {
            return fsMod.getMemberStaffGaps(system, metricWidth);
        }
        const refW = Number(system.autoFullScore.width) || metricWidth || 1;
        const ratio = (metricWidth > 0 && refW > 0) ? (metricWidth / refW) : 1.0;
        const geoms = system.autoFullScore.staves.map(st => {
            const csl = Array.isArray(st?.csl) && st.csl.length >= 2 ? st.csl : st?.cs;
            const csr = Array.isArray(st?.csr) && st.csr.length >= 2 ? st.csr : st?.cs;
            if (!Array.isArray(csl) || csl.length < 2 || !Array.isArray(csr) || csr.length < 2) return null;
            return {
                top: 0.5 * (Number(csl[0]) + Number(csr[0])) * ratio,
                bot: 0.5 * (Number(csl[csl.length - 1]) + Number(csr[csr.length - 1])) * ratio
            };
        }).filter(Boolean).sort((a, b) => (a.top + a.bot) - (b.top + b.bot));
        const rawSuggested = Number.isFinite(system.autoFullScore.suggestedSplitY)
            ? system.autoFullScore.suggestedSplitY * ratio
            : null;
        const gaps = [];
        let maxH = -1, maxIdx = -1;
        for (let i = 0; i < geoms.length - 1; i++) {
            const topY = geoms[i].bot;
            const botY = geoms[i + 1].top;
            const height = botY - topY;
            if (height > maxH) { maxH = height; maxIdx = i; }
            gaps.push({
                index: i,
                topY,
                botY,
                midY: 0.5 * (topY + botY),
                height,
                upperCount: i + 1,
                lowerCount: geoms.length - (i + 1),
                suggested: false
            });
        }
        if (gaps.length) {
            if (rawSuggested !== null) {
                let bestI = 0, bestD = Infinity;
                for (let i = 0; i < gaps.length; i++) {
                    const d = Math.abs(gaps[i].midY - rawSuggested);
                    if (d < bestD) { bestD = d; bestI = i; }
                }
                gaps[bestI].suggested = true;
            } else if (maxIdx >= 0) {
                gaps[maxIdx].suggested = true;
            }
        }
        return gaps;
    }

    function remapDismissedAfterSystemReplace(dismissedSet, pageNumber, systemIndex, deltaSystems, removedCount) {
        const span = Number.isInteger(removedCount) && removedCount >= 1 ? removedCount : 1;
        const next = new Set();
        const re = /^p(\d+):s(\d+):(.*)$/;
        for (const id of dismissedSet) {
            const m = re.exec(id);
            if (!m) {
                next.add(id);
                continue;
            }
            const p = Number(m[1]);
            const s = Number(m[2]);
            if (p !== pageNumber) {
                next.add(id);
            } else if (s >= systemIndex && s < systemIndex + span) {
                // Drop stale dismissals for the replaced/deleted system(s) so recalculated systems are reviewed fresh
                continue;
            } else if (s >= systemIndex + span) {
                next.add(`p${p}:s${s + deltaSystems}:${m[3]}`);
            } else {
                next.add(id);
            }
        }
        return next;
    }

    function applyFullScoreMergeToMetrics(metrics, pageNumber, upperSystemIndex, mergedCx, mergedBx, mergedSignal) {
        const page = metrics?.[pageNumber];
        const upper = page?.cxs?.[upperSystemIndex];
        const lower = page?.cxs?.[upperSystemIndex + 1];
        if (!page || !upper || !lower || !mergedCx || !Array.isArray(mergedBx)) return null;
        const beforePage = JSON.parse(JSON.stringify(page));
        const prevHardCases = Array.isArray(metrics[1]?.reviewHardCases)
            ? metrics[1].reviewHardCases.map(ev => ({ ...ev }))
            : null;
        const origCount = page.cxs.length;
        page.cxs.splice(upperSystemIndex, 2, mergedCx);
        page.bxs.splice(upperSystemIndex, 2, mergedBx);
        if (Array.isArray(page.reviewSignals)) {
            while (page.reviewSignals.length < origCount) page.reviewSignals.push(null);
            page.reviewSignals.splice(upperSystemIndex, 2, mergedSignal || null);
        } else if (mergedSignal) {
            page.reviewSignals = new Array(origCount).fill(null);
            page.reviewSignals.splice(upperSystemIndex, 2, mergedSignal);
        }
        purgeHardCasesForSystemInMetrics(metrics, pageNumber, upper);
        purgeHardCasesForSystemInMetrics(metrics, pageNumber, lower);
        return { pageNumber, systemIndex: upperSystemIndex, beforePage, beforeHardCases: prevHardCases };
    }

    function deleteSystemFromMetrics(metrics, pageNumber, systemIndex) {
        const page = metrics?.[pageNumber];
        const system = page?.cxs?.[systemIndex];
        if (!page || !system) return null;
        const beforePage = JSON.parse(JSON.stringify(page));
        const prevHardCases = Array.isArray(metrics[1]?.reviewHardCases)
            ? metrics[1].reviewHardCases.map(ev => ({ ...ev }))
            : null;
        page.cxs.splice(systemIndex, 1);
        if (Array.isArray(page.bxs) && systemIndex < page.bxs.length) {
            page.bxs.splice(systemIndex, 1);
        }
        if (Array.isArray(page.reviewSignals) && systemIndex < page.reviewSignals.length) {
            page.reviewSignals.splice(systemIndex, 1);
        }
        if (Array.isArray(page.quarterSources) && systemIndex < page.quarterSources.length) {
            page.quarterSources.splice(systemIndex, 1);
        }
        purgeHardCasesForSystemInMetrics(metrics, pageNumber, system);
        return { pageNumber, systemIndex, beforePage, beforeHardCases: prevHardCases };
    }

    function applyFullScoreSplitToMetrics(metrics, pageNumber, systemIndex, splitCxs, splitBxs, splitSignals) {
        const page = metrics?.[pageNumber];
        const system = page?.cxs?.[systemIndex];
        if (!page || !system || !Array.isArray(splitCxs) || splitCxs.length < 2 || !Array.isArray(splitBxs) || splitBxs.length !== splitCxs.length) {
            return null;
        }
        const beforePage = JSON.parse(JSON.stringify(page));
        const prevHardCases = Array.isArray(metrics[1]?.reviewHardCases)
            ? metrics[1].reviewHardCases.map(ev => ({ ...ev }))
            : null;
        const origCount = page.cxs.length;
        page.cxs.splice(systemIndex, 1, ...splitCxs);
        page.bxs.splice(systemIndex, 1, ...splitBxs);
        const replacementSigs = Array.isArray(splitSignals) && splitSignals.length === splitCxs.length
            ? splitSignals
            : splitCxs.map(() => null);
        if (Array.isArray(page.reviewSignals)) {
            while (page.reviewSignals.length < origCount) page.reviewSignals.push(null);
            page.reviewSignals.splice(systemIndex, 1, ...replacementSigs);
        } else if (replacementSigs.some(Boolean)) {
            page.reviewSignals = new Array(origCount).fill(null);
            page.reviewSignals.splice(systemIndex, 1, ...replacementSigs);
        }
        purgeHardCasesForSystemInMetrics(metrics, pageNumber, system);
        return { pageNumber, systemIndex, beforePage, beforeHardCases: prevHardCases };
    }

    function purgeHardCasesForSystemInMetrics(metrics, pageNumber, system) {
        if (!Array.isArray(metrics) || !(metrics[0] > 0) || !metrics[1] || !Array.isArray(metrics[1].reviewHardCases)) {
            return null;
        }
        const prevList = metrics[1].reviewHardCases;
        const beforeHardCases = prevList.map(ev => ({ ...ev }));
        const bounds = getSystemVerticalBounds(system, 10);
        const scale = 1000 / metrics[0];
        const yMin = bounds.top * scale - 8;
        const yMax = bounds.bottom * scale + 8;
        const filtered = prevList.filter(ev =>
            !(ev && ev.page === pageNumber && Number.isFinite(ev.y) && ev.y >= yMin && ev.y <= yMax)
        );
        if (filtered.length === prevList.length) return { beforeHardCases, removedCount: 0 };
        if (filtered.length === 0) delete metrics[1].reviewHardCases;
        else metrics[1].reviewHardCases = filtered;
        return { beforeHardCases, removedCount: prevList.length - filtered.length };
    }

    function splitWrongDivisiInMetrics(metrics, pageNumber, systemIndex, singleStaves, singleBars, singleSignals) {
        const page = metrics?.[pageNumber];
        const system = page?.cxs?.[systemIndex];
        if (!page || !system || !Array.isArray(singleStaves) || singleStaves.length < 2) return null;
        const beforePage = JSON.parse(JSON.stringify(page));
        const prevHardCases = Array.isArray(metrics[1]?.reviewHardCases)
            ? metrics[1].reviewHardCases.map(ev => ({ ...ev }))
            : null;
        const bounds = getSystemVerticalBounds(system, 10);
        const xs = system.xs || { x1: 0, x2: metrics[0] || 2000 };

        page.cxs.splice(systemIndex, 1, ...singleStaves);
        page.bxs.splice(systemIndex, 1, ...singleBars);
        if (Array.isArray(page.reviewSignals)) {
            const replacementSigs = Array.isArray(singleSignals) && singleSignals.length === singleStaves.length
                ? singleSignals
                : singleStaves.map(() => null);
            page.reviewSignals.splice(systemIndex, 1, ...replacementSigs);
        }
        page.divisiSingles = (Array.isArray(page.divisiSingles) ? page.divisiSingles : []).concat([{
            width: metrics[0] || 2000,
            top: bounds.top,
            bottom: bounds.bottom,
            left: xs.x1,
            right: xs.x2
        }]);
        purgeHardCasesForSystemInMetrics(metrics, pageNumber, system);
        return { pageNumber, systemIndex, beforePage, beforeHardCases: prevHardCases };
    }

    function restoreHardCasesInMetrics(metrics, beforeHardCases) {
        if (!metrics?.[1]) return;
        if (beforeHardCases === null) delete metrics[1].reviewHardCases;
        else metrics[1].reviewHardCases = beforeHardCases.map(ev => ({ ...ev }));
    }

    function countHardCases(metrics) {
        return Array.isArray(metrics?.[1]?.reviewHardCases) ? metrics[1].reviewHardCases.length : 0;
    }

    function disposeCanvas(canvas) {
        if (!canvas) return;
        try {
            canvas.width = 0;
            canvas.height = 0;
        } catch (_err) { /* ignore */ }
    }

    function chooseNextQueueIndex(prevQueue, prevIndex, nextQueue, options) {
        if (!Array.isArray(nextQueue) || nextQueue.length === 0) return 0;
        const opts = options || {};
        if (opts.resetIndex) return 0;
        const prevItem = Array.isArray(prevQueue) && prevIndex >= 0 && prevIndex < prevQueue.length
            ? prevQueue[prevIndex]
            : null;
        if (!prevItem) {
            return Math.max(0, Math.min(Number.isInteger(prevIndex) ? prevIndex : 0, nextQueue.length - 1));
        }

        const nextIndexById = new Map();
        for (let i = 0; i < nextQueue.length; i++) {
            nextIndexById.set(nextQueue[i].id, i);
        }

        if (opts.keepCurrentId && nextIndexById.has(prevItem.id)) {
            return nextIndexById.get(prevItem.id);
        }

        const sortMode = opts.sort || 'type';
        if (sortMode === 'type') {
            // 1. Stay in the current type group by following the next remaining card of the same kind.
            for (let i = prevIndex + 1; i < prevQueue.length; i++) {
                const cand = prevQueue[i];
                if (cand && cand.kind === prevItem.kind && nextIndexById.has(cand.id)) {
                    return nextIndexById.get(cand.id);
                }
            }
            // 2. If a brand-new card of the same kind just appeared (not one already skipped before prevIndex), review it before leaving the group.
            const prevBeforeIds = new Set();
            for (let i = 0; i <= prevIndex; i++) {
                if (prevQueue[i]) prevBeforeIds.add(prevQueue[i].id);
            }
            for (let i = 0; i < nextQueue.length; i++) {
                if (nextQueue[i].kind === prevItem.kind && !prevBeforeIds.has(nextQueue[i].id)) {
                    return i;
                }
            }
            // 3. Advance cleanly to the next remaining successor card from the previous queue (next group in order).
            for (let i = prevIndex + 1; i < prevQueue.length; i++) {
                const cand = prevQueue[i];
                if (cand && nextIndexById.has(cand.id)) {
                    return nextIndexById.get(cand.id);
                }
            }
            // 4. Otherwise advance to the first card of a strictly later type group before wrapping to 0.
            const prevOrder = KIND_ORDER[prevItem.kind] ?? 99;
            for (let i = 0; i < nextQueue.length; i++) {
                if ((KIND_ORDER[nextQueue[i].kind] ?? 99) > prevOrder) {
                    return i;
                }
            }
            return 0;
        }

        for (let i = prevIndex + 1; i < prevQueue.length; i++) {
            const cand = prevQueue[i];
            if (cand && nextIndexById.has(cand.id)) {
                return nextIndexById.get(cand.id);
            }
        }
        return 0;
    }

    function getMaxPageCacheEntries(targetWidth) {
        return Number(targetWidth) >= 3000 ? 2 : 4;
    }

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = {
            PRESETS,
            CLOSENESS_KINDS,
            MMR_KINDS,
            hasReviewSignals,
            solveCountConstrainedPosteriors,
            shouldLogConfirmHardCase,
            buildExceptionQueue,
            computeStripDisplayLayout,
            chooseNextQueueIndex,
            addBarlineToMetrics,
            removeBarlineFromMetrics,
            removeStartBarlineFromMetrics,
            removeEndBarlineFromMetrics,
            restoreEndBarlineInMetrics,
            swapBarlineInMetrics,
            setRestSplitCountInMetrics,
            findMeasureSpanAtX,
            loadDismissedIds,
            saveDismissedIds,
            clearDismissedIds,
            systemCenterAtX,
            recordHardCaseInMetrics,
            restoreHardCasesInMetrics,
            isSplittableAutoDivisi,
            isSplittableAutoFullScore,
            getSplitGapsForSystem,
            remapDismissedAfterSystemReplace,
            applyFullScoreSplitToMetrics,
            applyFullScoreMergeToMetrics,
            deleteSystemFromMetrics,
            splitWrongDivisiInMetrics,
            purgeHardCasesForSystemInMetrics,
            disposeCanvas,
            getMaxPageCacheEntries
        };
    }

    if (typeof document === 'undefined') return;

    const state = {
        open: false,
        preset: 'balanced',
        missedOnly: false,
        sort: 'type',
        hideOverlays: false,
        index: 0,
        queue: [],
        pinnedItem: null,
        dismissed: new Set(),
        undoStack: [],
        stats: { confirmed: 0, added: 0, removed: 0, swapped: 0 },
        documentKey: '',
        pageCache: new Map(), // key `${page}:${width}` -> HTMLCanvasElement
        pendingPages: new Map(),
        previewDeferred: false,
        lastCropInfo: null,
        fullScoreSplitMode: false,
        splitHoverGapIndex: -1,
        restMarkMode: false,
        restMarkSpan: null,
        statusNotice: null,
        renderSeq: 0
    };

    let dialog, triggerBtn, progressPill, presetSelect, sortSelect,
        typeBarEl, noticeEl, bodyEl, actionsEl, stripCanvas, loadingEl, metaBadge, metaLoc,
        metaDetail, canvasHint, missedButton;

    function getMetrics() {
        return window.deMetriek$$module$synpdf;
    }

    function currentDocKey() {
        return (window.pdfFnm$$module$synpdf || window.scoreFnm$$module$synpdf || '') + ':' + (window.pdfDoc$$module$synpdf?.numPages || 0);
    }

    function isMetricsReady() {
        const metrics = getMetrics();
        const pages = window.pdfDoc$$module$synpdf?.numPages;
        return Boolean(pages && Array.isArray(metrics) && metrics.length === pages + 1 &&
            !window.rendering$$module$synpdf && !window.metricPrecomputeInProgress$$module$synpdf &&
            !window.barlineDetectionProgress && !window.SynpdfPdfLoading?.active &&
            !window.SynpdfAutoBarlines?.running);
    }

    function getActiveItem() {
        return state.pinnedItem || state.queue[state.index] || null;
    }

    function cancelPageRender(key, job) {
        state.pendingPages.delete(key);
        job.task?.cancel();
    }

    function clearPageCache() {
        state.renderSeq++;
        state.previewDeferred = false;
        for (const [key, job] of state.pendingPages) cancelPageRender(key, job);
        for (const canvas of state.pageCache.values()) {
            disposeCanvas(canvas);
        }
        state.pageCache.clear();
    }

    function reviewVisibilityChanged() {
        if (!state.open) return;
        const item = getActiveItem();
        const key = item && `${item.page}:${Math.round(getMetrics()?.[0] || 1000)}`;
        if (!document.hidden) {
            if (item && (state.previewDeferred || !state.pageCache.has(key))) renderCurrentCardCanvas(item);
            return;
        }
        // Keep the displayed strip and its source for overlay edits. Do not
        // interrupt an edit that still needs pixels from a different page.
        for (const [pendingKey, job] of state.pendingPages) {
            if (job.preview) cancelPageRender(pendingKey, job);
        }
        for (const [cachedKey, canvas] of state.pageCache) {
            if (cachedKey === key) continue;
            state.pageCache.delete(cachedKey);
            disposeCanvas(canvas);
        }
    }

    function resetSessionIfDocChanged() {
        const key = currentDocKey();
        if (key !== state.documentKey) {
            state.documentKey = key;
            state.missedOnly = false;
            state.pinnedItem = null;
            state.restMarkMode = false;
            state.restMarkSpan = null;
            state.dismissed = loadDismissedIds(key);
            state.undoStack = [];
            state.stats = { confirmed: 0, added: 0, removed: 0, swapped: 0 };
            state.index = 0;
            clearPageCache();
        }
    }

    function getReferenceCountDelta() {
        if (window.SynpdfPartCountCheck && typeof window.SynpdfPartCountCheck.getDelta === 'function') {
            const liveDelta = window.SynpdfPartCountCheck.getDelta();
            if (Number.isFinite(liveDelta)) return liveDelta;
        }
        const panel = document.getElementById('part-count-check');
        const status = document.getElementById('part-count-status');
        if (!panel || panel.dataset.state !== 'mismatch' || !status) return null;
        const m = /(\d+)\s+(more|fewer)\b/i.exec(status.textContent || '');
        if (!m) return null;
        const n = parseInt(m[1], 10);
        return m[2].toLowerCase() === 'more' ? n : -n;
    }

    function recomputeQueue(keepCurrentId, resetIndex) {
        resetSessionIfDocChanged();
        const metrics = getMetrics();
        const prevQueue = state.queue;
        const prevIndex = state.index;
        const nextQueue = buildExceptionQueue(metrics, {
            preset: state.preset,
            missedOnly: state.missedOnly,
            sort: state.sort,
            dismissed: state.dismissed,
            referenceDelta: getReferenceCountDelta()
        });
        state.queue = nextQueue;
        state.index = chooseNextQueueIndex(prevQueue, prevIndex, nextQueue, {
            keepCurrentId: !!keepCurrentId,
            resetIndex: !!resetIndex,
            sort: state.sort
        });
        saveDismissedIds(state.documentKey, state.dismissed);
    }

    function updateTriggerButton() {
        if (!triggerBtn) return;
        const ready = isMetricsReady();
        triggerBtn.disabled = !ready;
        if (!ready) {
            triggerBtn.textContent = 'Review exceptions';
            delete triggerBtn.dataset.count;
            delete triggerBtn.dataset.hasItems;
            return;
        }
        recomputeQueue(true);
        if (state.missedOnly) return;
        const n = state.queue.length;
        triggerBtn.textContent = `Review exceptions (${n})`;
        triggerBtn.dataset.count = String(n);
        triggerBtn.dataset.hasItems = n > 0 ? 'true' : 'false';
    }

    function persistMetricsAfterEdit(pageNumber, correction) {
        const metrics = getMetrics();
        if (typeof MetricStore !== 'undefined' && MetricStore.setMetricData) {
            MetricStore.setMetricData(metrics, { clone: false });
        }
        if (correction && window.SynpdfCorrectionTools?.recordBarlineCorrection) {
            try {
                window.SynpdfCorrectionTools.recordBarlineCorrection(correction);
            } catch (_err) { /* ignore non-critical logging errors */ }
        }
        if (window.SynpdfCorrectionTools?.updateAcceptedBarlinesForPage && metrics[pageNumber]) {
            try {
                window.SynpdfCorrectionTools.updateAcceptedBarlinesForPage(pageNumber, metrics[pageNumber]);
            } catch (_err) { /* ignore */ }
        }
        document.dispatchEvent(new CustomEvent('synpdf:part-jumps-changed'));
        // If user is currently viewing the edited page in the main editor, refresh it softly
        if (Number(window.opt$$module$synpdf?.pagenum) === pageNumber && typeof requestRefresh === 'function') {
            requestRefresh({ preferLiveData: true });
        }
    }

    async function renderPdfPageOffscreen(pageNumber, targetWidth, preview = false) {
        const cacheKey = `${pageNumber}:${Math.round(targetWidth)}`;
        const pdf = window.pdfDoc$$module$synpdf;
        // The LRU only bounds completed pages. A hidden tab can leave PDF.js
        // waiting for a frame with an entire high-resolution canvas per request.
        for (const [key, job] of state.pendingPages) {
            if (job.pdf !== pdf || (preview && job.preview && key !== cacheKey)) {
                cancelPageRender(key, job);
            }
        }
        if (!state.open || !pdf || typeof pdf.getPage !== 'function') return null;
        if (state.pageCache.has(cacheKey)) {
            const cached = state.pageCache.get(cacheKey);
            state.pageCache.delete(cacheKey);
            state.pageCache.set(cacheKey, cached);
            return cached;
        }
        const existing = state.pendingPages.get(cacheKey);
        if (existing) {
            // A bar edit or staff split can need the same page as the preview.
            if (!preview) existing.preview = false;
            return existing.promise;
        }
        const job = { pdf, preview, task: null };
        state.pendingPages.set(cacheKey, job);
        job.promise = renderReviewPage(job, cacheKey, pageNumber, targetWidth);
        return job.promise;
    }

    async function renderReviewPage(job, cacheKey, pageNumber, targetWidth) {
        const current = () => state.pendingPages.get(cacheKey) === job &&
            state.open && window.pdfDoc$$module$synpdf === job.pdf;
        let page, canvas;
        try {
            page = await job.pdf.getPage(pageNumber);
            if (!current()) return null;
            const baseViewport = page.getViewport({ scale: 1 });
            const viewport = page.getViewport({ scale: targetWidth / baseViewport.width });
            canvas = document.createElement('canvas');
            canvas.width = Math.max(1, Math.round(viewport.width));
            canvas.height = Math.max(1, Math.round(viewport.height));
            const ctx = canvas.getContext('2d', { alpha: false });
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            job.task = page.render({ canvasContext: ctx, viewport });
            await job.task.promise;
            if (!current()) return null;
            state.pageCache.set(cacheKey, canvas);
        } catch (err) {
            if (!current()) return null;
            throw err;
        } finally {
            if (state.pendingPages.get(cacheKey) === job) state.pendingPages.delete(cacheKey);
            if (canvas && state.pageCache.get(cacheKey) !== canvas) disposeCanvas(canvas);
            if (page) {
                try { page.cleanup?.(); } catch (_err) { /* ignore */ }
            }
        }

        // Keep an LRU cache bounded to 2 pages at >=3000px (4 pages below) and zero evicted backing stores
        const maxEntries = getMaxPageCacheEntries(targetWidth);
        while (state.pageCache.size > maxEntries) {
            const oldestKey = state.pageCache.keys().next().value;
            const oldestCanvas = state.pageCache.get(oldestKey);
            state.pageCache.delete(oldestKey);
            disposeCanvas(oldestCanvas);
        }
        return canvas;
    }

    function getSystemVerticalBounds(system, spatium) {
        const allY = []
            .concat(Array.isArray(system?.cs) ? system.cs : [])
            .concat(Array.isArray(system?.csl) ? system.csl : [])
            .concat(Array.isArray(system?.csr) ? system.csr : [])
            .filter(Number.isFinite);
        const top = allY.length ? Math.min(...allY) : 0;
        const bottom = allY.length ? Math.max(...allY) : top + 4 * spatium;
        return { top, bottom };
    }

    function drawStripOverlays(ctx, item, pageCanvas, crop) {
        if (state.hideOverlays) return;
        const metrics = getMetrics();
        const page = metrics?.[item.page];
        const system = page?.cxs?.[item.systemIndex];
        const bars = page?.bxs?.[item.systemIndex];
        if (!system || !Array.isArray(bars)) return;

        const scale = crop.destScale;
        const toX = x => (x - crop.sx) * scale;
        const toY = y => (y - crop.sy) * scale;
        const bounds = getSystemVerticalBounds(system, item.spatium);
        const lineTop = Math.max(4, toY(bounds.top - item.spatium * 0.9));
        const lineBot = Math.min(stripCanvas.height - 4, toY(bounds.bottom + item.spatium * 0.9));

        ctx.save();

        // Highlight measure span for narrow measures, multimeasure rests, or manual rest-marking mode
        if (state.restMarkMode && state.restMarkSpan &&
            Number.isFinite(state.restMarkSpan.x0) && Number.isFinite(state.restMarkSpan.x1)) {
            const rx0 = toX(state.restMarkSpan.x0);
            const rw = Math.max(2, toX(state.restMarkSpan.x1) - rx0);
            ctx.fillStyle = 'rgba(13, 148, 136, 0.22)';
            ctx.fillRect(rx0, lineTop, rw, lineBot - lineTop);
            ctx.strokeStyle = '#0d9488';
            ctx.lineWidth = 2.5;
            ctx.strokeRect(rx0, lineTop, rw, lineBot - lineTop);
        } else if ((item.kind === 'narrow_measure' || MMR_KINDS.has(item.kind)) &&
            Number.isFinite(item.x0) && Number.isFinite(item.x1)) {
            ctx.fillStyle = item.kind === 'narrow_measure'
                ? 'rgba(239, 68, 68, 0.16)'
                : (MMR_KINDS.has(item.kind) ? 'rgba(13, 148, 136, 0.14)' : 'rgba(14, 165, 233, 0.12)');
            ctx.fillRect(toX(item.x0), lineTop, Math.max(2, toX(item.x1) - toX(item.x0)), lineBot - lineTop);
        }

        // Highlight staff envelope for gap-recovered staff
        if (item.kind === 'gap_staff') {
            ctx.strokeStyle = 'rgba(22, 163, 74, 0.75)';
            ctx.lineWidth = 2;
            ctx.strokeRect(toX(Math.abs(bars[0])), lineTop, toX(Math.abs(bars[bars.length - 1])) - toX(Math.abs(bars[0])), lineBot - lineTop);
        }

        // Existing barlines (distinguish virtual rest splits in dashed teal)
        const restSplitSet = new Set(
            Array.isArray(system.restSplitXs) ? system.restSplitXs.map(v => Math.round(Math.abs(v) * 10) / 10) : []
        );
        for (let i = 0; i < bars.length; i++) {
            const bx = Math.abs(bars[i]);
            const dx = toX(bx);
            if (dx < -4 || dx > stripCanvas.width + 4) continue;
            const isEndpoint = i === 0 || i === bars.length - 1;
            const isRestSplit = !isEndpoint && restSplitSet.has(Math.round(bx * 10) / 10);
            const isTarget = (item.kind === 'low_accept' || item.kind === 'nms_conflict' || item.kind === 'trimmed_end') &&
                Math.abs(bx - item.x) <= 3;

            if (isTarget) {
                ctx.fillStyle = 'rgba(245, 158, 11, 0.22)';
                ctx.fillRect(dx - 8, 0, 16, stripCanvas.height);
                ctx.strokeStyle = '#d97706';
                ctx.lineWidth = 3;
            } else if (isRestSplit) {
                ctx.strokeStyle = 'rgba(13, 148, 136, 0.85)';
                ctx.lineWidth = 2;
                ctx.setLineDash([4, 3]);
            } else if (isEndpoint) {
                ctx.strokeStyle = 'rgba(100, 116, 139, 0.75)';
                ctx.lineWidth = 2;
                ctx.setLineDash([4, 3]);
            } else {
                ctx.strokeStyle = 'rgba(2, 132, 199, 0.75)';
                ctx.lineWidth = 2;
                ctx.setLineDash([]);
            }
            ctx.beginPath();
            ctx.moveTo(dx, lineTop);
            ctx.lineTo(dx, lineBot);
            ctx.stroke();
            ctx.setLineDash([]);
        }

        // Candidate marker for borderline_reject or nms_conflict alternate
        if (item.kind === 'borderline_reject' || item.kind === 'nms_conflict') {
            const targetX = item.kind === 'nms_conflict' ? item.altX : item.x;
            const dx = toX(targetX);
            ctx.fillStyle = 'rgba(219, 39, 119, 0.16)';
            ctx.fillRect(dx - 7, 0, 14, stripCanvas.height);
            ctx.strokeStyle = '#db2777';
            ctx.lineWidth = 2.5;
            ctx.setLineDash([6, 4]);
            ctx.beginPath();
            ctx.moveTo(dx, 6);
            ctx.lineTo(dx, stripCanvas.height - 6);
            ctx.stroke();
            ctx.setLineDash([]);

            // Top triangle pointer
            ctx.fillStyle = '#db2777';
            ctx.beginPath();
            ctx.moveTo(dx, 14);
            ctx.lineTo(dx - 7, 3);
            ctx.lineTo(dx + 7, 3);
            ctx.closePath();
            ctx.fill();
        }

        // Top arrow for low_accept / trimmed_end
        if (item.kind === 'low_accept' || item.kind === 'trimmed_end') {
            const dx = toX(item.x);
            ctx.fillStyle = '#d97706';
            ctx.beginPath();
            ctx.moveTo(dx, 14);
            ctx.lineTo(dx - 7, 3);
            ctx.lineTo(dx + 7, 3);
            ctx.closePath();
            ctx.fill();
        }

        // Glanceable predicted bar-count pill right next to the highlighted multimeasure rest
        if ((item.kind === 'mmr_verify' || item.kind === 'mmr_suggest') &&
            !state.restMarkMode && Number.isFinite(item.x0) && Number.isFinite(item.x1)) {
            const liveSplits = (Array.isArray(system.restSplitXs) ? system.restSplitXs : [])
                .filter(rx => rx > item.x0 + 1 && rx < item.x1 - 1).length;
            const displayCount = item.kind === 'mmr_verify' ? (liveSplits + 1) : item.mmrCount;
            if (Number.isInteger(displayCount) && displayCount >= 2) {
                const isVerify = item.kind === 'mmr_verify';
                const badgeText = isVerify ? String(displayCount) : `${displayCount}?`;
                ctx.font = '700 22px system-ui, -apple-system, sans-serif';
                const tw = ctx.measureText ? ctx.measureText(badgeText).width : badgeText.length * 13;
                const ph = 32;
                const pw = Math.max(42, Math.ceil(tw + 22));
                const r = ph / 2;
                const cx = 0.5 * (toX(item.x0) + toX(item.x1));
                // Keep the badge outside the printed numeral zones used by the rest detector.
                const topClearY = toY(bounds.top - item.spatium * 4.2);
                const botClearY = toY(bounds.bottom + item.spatium * 4);
                let px, py, pointerDir = null;
                if (topClearY >= ph + 10) {
                    px = Math.max(6, Math.min(stripCanvas.width - pw - 6, cx - pw / 2));
                    py = 6;
                    pointerDir = 'down';
                } else if (stripCanvas.height - botClearY >= ph + 10) {
                    px = Math.max(6, Math.min(stripCanvas.width - pw - 6, cx - pw / 2));
                    py = stripCanvas.height - ph - 6;
                    pointerDir = 'up';
                } else {
                    const rightX = toX(item.x1) + 10;
                    const leftX = toX(item.x0) - pw - 10;
                    if (rightX + pw + 6 <= stripCanvas.width) px = rightX;
                    else if (leftX >= 6) px = leftX;
                    else {
                        // The actions still show the count when neither side has room.
                        ctx.restore();
                        return;
                    }
                    py = Math.max(6, Math.min(stripCanvas.height - ph - 6, 0.5 * (lineTop + lineBot) - ph / 2));
                }

                const fillHex = isVerify ? '#0f766e' : '#b45309';
                ctx.beginPath();
                ctx.moveTo(px + r, py);
                ctx.lineTo(px + pw - r, py);
                ctx.arcTo(px + pw, py, px + pw, py + r, r);
                ctx.arcTo(px + pw, py + ph, px + pw - r, py + ph, r);
                ctx.lineTo(px + r, py + ph);
                ctx.arcTo(px, py + ph, px, py + ph - r, r);
                ctx.arcTo(px, py, px + r, py, r);
                ctx.closePath();
                ctx.fillStyle = fillHex;
                ctx.fill();
                ctx.strokeStyle = '#ffffff';
                ctx.lineWidth = 2;
                ctx.stroke();

                if (pointerDir) {
                    const tipX = Math.max(px + 10, Math.min(px + pw - 10, cx));
                    ctx.fillStyle = fillHex;
                    ctx.beginPath();
                    if (pointerDir === 'down') {
                        ctx.moveTo(tipX, py + ph + 6);
                        ctx.lineTo(tipX - 5, py + ph - 1);
                        ctx.lineTo(tipX + 5, py + ph - 1);
                    } else {
                        ctx.moveTo(tipX, py - 6);
                        ctx.lineTo(tipX - 5, py + 1);
                        ctx.lineTo(tipX + 5, py + 1);
                    }
                    ctx.closePath();
                    ctx.fill();
                }

                ctx.fillStyle = '#ffffff';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText(badgeText, px + pw / 2, py + ph / 2 + 0.5);
                ctx.textAlign = 'left';
            }
        }

        // Full-score inter-staff split gap guides (in split mode, or subtle suggestion on internal_link system check)
        const metricWidth = metrics?.[0] || 2000;
        const showSplitGuides = state.fullScoreSplitMode && isSplittableAutoFullScore(system);
        const showSuggestedHint = !showSplitGuides && item.kind === 'fullscore_system_check' &&
            (item.uncertainReason === 'internal_link' || system?.autoFullScore?.uncertainReason === 'internal_link') &&
            isSplittableAutoFullScore(system);
        if (showSplitGuides || showSuggestedHint) {
            const gaps = getSplitGapsForSystem(system, metricWidth);
            const activeGapIdx = showSplitGuides && state.splitHoverGapIndex >= 0 && state.splitHoverGapIndex < gaps.length
                ? state.splitHoverGapIndex
                : gaps.findIndex(g => g.suggested);
            for (let gi = 0; gi < gaps.length; gi++) {
                const g = gaps[gi];
                if (!showSplitGuides && !g.suggested) continue;
                const yMidPx = toY(g.midY);
                if (yMidPx < 4 || yMidPx > stripCanvas.height - 4) continue;
                const isActive = gi === activeGapIdx;
                if (isActive) {
                    const yTopPx = Math.max(0, toY(g.topY));
                    const yBotPx = Math.min(stripCanvas.height, toY(g.botY));
                    const bandH = Math.max(12, yBotPx - yTopPx);
                    const bandTop = yBotPx - yTopPx >= 12 ? yTopPx : (yMidPx - 6);
                    ctx.fillStyle = showSplitGuides ? 'rgba(124, 58, 237, 0.22)' : 'rgba(124, 58, 237, 0.12)';
                    ctx.fillRect(0, bandTop, stripCanvas.width, bandH);
                }
                ctx.strokeStyle = isActive ? '#7c3aed' : 'rgba(124, 58, 237, 0.42)';
                ctx.lineWidth = isActive ? 2.5 : 1.5;
                ctx.setLineDash(isActive && showSplitGuides ? [10, 5] : [6, 6]);
                ctx.beginPath();
                ctx.moveTo(0, yMidPx);
                ctx.lineTo(stripCanvas.width, yMidPx);
                ctx.stroke();
                ctx.setLineDash([]);

                if (isActive) {
                    const pillText = showSplitGuides
                        ? `Click to split here (${g.upperCount} above / ${g.lowerCount} below) & recalculate barlines`
                        : `Suggested split (${g.upperCount} above / ${g.lowerCount} below)`;
                    ctx.font = '600 12px system-ui, -apple-system, sans-serif';
                    const tw = ctx.measureText ? ctx.measureText(pillText).width : pillText.length * 6.8;
                    const pw = tw + 18;
                    const ph = 22;
                    const frame = stripCanvas.parentElement;
                    const visibleCenterX = (frame && frame.classList?.contains('is-scrollable'))
                        ? Math.min(stripCanvas.width - pw / 2 - 8, Math.max(pw / 2 + 8, (frame.scrollLeft || 0) + (frame.clientWidth || stripCanvas.width) / 2))
                        : stripCanvas.width / 2;
                    const px = Math.max(6, Math.min(stripCanvas.width - pw - 6, visibleCenterX - pw / 2));
                    const py = Math.max(4, Math.min(stripCanvas.height - ph - 4, yMidPx - ph / 2));
                    ctx.fillStyle = '#6d28d9';
                    ctx.fillRect(px, py, pw, ph);
                    ctx.fillStyle = '#ffffff';
                    ctx.textBaseline = 'middle';
                    ctx.fillText(pillText, px + 9, py + ph / 2);
                }
            }
        }

        // Split-boundary indicator when checking top_break or bottom_break against an adjacent system
        if (item.kind === 'fullscore_system_check' && !state.fullScoreSplitMode && Number.isFinite(crop.breakSeamY)) {
            const seamPx = toY(crop.breakSeamY);
            if (seamPx >= 4 && seamPx <= stripCanvas.height - 4) {
                ctx.fillStyle = 'rgba(245, 158, 11, 0.16)';
                ctx.fillRect(0, Math.max(0, seamPx - 8), stripCanvas.width, 16);
                ctx.strokeStyle = '#d97706';
                ctx.lineWidth = 2.5;
                ctx.setLineDash([8, 5]);
                ctx.beginPath();
                ctx.moveTo(0, seamPx);
                ctx.lineTo(stripCanvas.width, seamPx);
                ctx.stroke();
                ctx.setLineDash([]);

                const dirLabel = crop.breakSeamDir === 'top'
                    ? 'Split boundary — press X to merge with system above'
                    : 'Split boundary — press X to merge with system below';
                ctx.font = '600 12px system-ui, -apple-system, sans-serif';
                const tw = ctx.measureText ? ctx.measureText(dirLabel).width : dirLabel.length * 6.8;
                const pw = tw + 18;
                const ph = 22;
                const px = Math.max(6, Math.min(stripCanvas.width - pw - 6, (stripCanvas.width - pw) / 2));
                const py = Math.max(4, Math.min(stripCanvas.height - ph - 4, seamPx - ph / 2));
                ctx.fillStyle = '#b45309';
                ctx.fillRect(px, py, pw, ph);
                ctx.fillStyle = '#ffffff';
                ctx.textBaseline = 'middle';
                ctx.fillText(dirLabel, px + 9, py + ph / 2);
            }
        }

        ctx.restore();
    }

    function redrawCurrentStripOverlays() {
        const crop = state.lastCropInfo;
        if (!crop || !stripCanvas) return;
        const metrics = getMetrics();
        const metricWidth = metrics?.[0] || 1000;
        const cacheKey = `${crop.item.page}:${Math.round(metricWidth)}`;
        const pageCanvas = state.pageCache.get(cacheKey);
        if (!pageCanvas) return;
        const ctx = stripCanvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, stripCanvas.width, stripCanvas.height);
        ctx.drawImage(pageCanvas, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, stripCanvas.width, stripCanvas.height);
        drawStripOverlays(ctx, crop.item, pageCanvas, crop);
    }

    function findNearestGapIndexAtY(system, metricWidth, metricY) {
        const gaps = getSplitGapsForSystem(system, metricWidth);
        if (!gaps.length) return -1;
        let bestIdx = 0, bestDist = Infinity;
        for (let i = 0; i < gaps.length; i++) {
            const d = Math.abs(gaps[i].midY - metricY);
            if (d < bestDist) { bestDist = d; bestIdx = i; }
        }
        return bestIdx;
    }

    function computeStripDisplayLayout(sw, sh, item, system, sig, fitRest = MMR_KINDS.has(item?.kind)) {
        const maxDisplayW = 980;
        const singleMaxH = 340;
        const maxCanvasDim = 4096;
        const fitWidthScale = Math.min(maxDisplayW / Math.max(1, sw), 1.35);
        const naturalH = sh * fitWidthScale;
        const isTallSystem = isFullScoreCnnSystem(system, sig) || naturalH > singleMaxH * 1.15;

        let destScale;
        // Rest counts can be above, between or below the staves. Fit all three
        // regions together even when other checks on this system need scrolling.
        if (fitRest || !isTallSystem) {
            destScale = Math.min(maxDisplayW / Math.max(1, sw), singleMaxH / Math.max(1, sh), 1.35);
        } else {
            const sp = Math.max(4, Number(item?.spatium) || 10);
            const targetSpPx = item?.kind === 'fullscore_system_check' ? 8.0 : 10.5;
            const minReadableScale = targetSpPx / sp;
            const desiredScale = item?.kind === 'fullscore_system_check'
                ? Math.min(1.2, Math.max(maxDisplayW / Math.max(1, sw), minReadableScale))
                : Math.max(Math.min(maxDisplayW / Math.max(1, sw), 1.2), Math.min(minReadableScale, 1.15));
            destScale = Math.min(desiredScale, maxCanvasDim / Math.max(1, sw, sh), 1.35);
        }

        const dw = Math.max(1, Math.round(sw * destScale));
        const dh = Math.max(1, Math.round(sh * destScale));
        const scrollable = !fitRest && isTallSystem && (dh > singleMaxH + 20 || dw > maxDisplayW + 4);
        return { destScale, dw, dh, scrollable, isTallSystem };
    }

    async function renderCurrentCardCanvas(item) {
        const seq = ++state.renderSeq;
        state.previewDeferred = document.hidden;
        if (!stripCanvas || state.previewDeferred) return;
        const metrics = getMetrics();
        const metricWidth = metrics?.[0] || 1000;
        const page = metrics?.[item.page];
        const system = page?.cxs?.[item.systemIndex];
        if (!system) return;
        const sig = Array.isArray(page?.reviewSignals) ? page.reviewSignals[item.systemIndex] : null;

        loadingEl.hidden = false;
        try {
            const pageCanvas = await renderPdfPageOffscreen(item.page, metricWidth, true);
            if (seq !== state.renderSeq || !pageCanvas) return;
            const bounds = getSystemVerticalBounds(system, item.spatium);
            const fitRest = state.restMarkMode || MMR_KINDS.has(item.kind);
            const padTop = fitRest ? Math.max(52, item.spatium * 4.8) : Math.max(36, item.spatium * 4.2);
            const padBot = fitRest ? Math.max(52, item.spatium * 4.5) : Math.max(36, item.spatium * 3.8);
            const reason = item.uncertainReason || sig?.uncertainReason || system?.autoFullScore?.uncertainReason || '';
            let cropTop = bounds.top - padTop;
            let cropBot = bounds.bottom + padBot;
            let breakSeamY = null;
            let breakSeamDir = null;
            if (item.kind === 'fullscore_system_check' && reason === 'top_break' && item.systemIndex > 0) {
                const prevSys = page?.cxs?.[item.systemIndex - 1];
                if (prevSys) {
                    const prevB = getSystemVerticalBounds(prevSys, item.spatium);
                    cropTop = Math.min(cropTop, Math.max(prevB.top - padTop, prevB.bottom - Math.max(220, item.spatium * 22)));
                    breakSeamY = 0.5 * (prevB.bottom + bounds.top);
                    breakSeamDir = 'top';
                }
            } else if (item.kind === 'fullscore_system_check' && reason === 'bottom_break' && item.systemIndex < (page?.cxs?.length || 0) - 1) {
                const nextSys = page?.cxs?.[item.systemIndex + 1];
                if (nextSys) {
                    const nextB = getSystemVerticalBounds(nextSys, item.spatium);
                    cropBot = Math.max(cropBot, Math.min(nextB.bottom + padBot, nextB.top + Math.max(220, item.spatium * 22)));
                    breakSeamY = 0.5 * (bounds.bottom + nextB.top);
                    breakSeamDir = 'bottom';
                }
            }
            const sy = Math.max(0, Math.floor(cropTop));
            const ey = Math.min(pageCanvas.height, Math.ceil(cropBot));
            const sh = Math.max(20, ey - sy);

            let sx, ex;
            if (item.kind === 'gap_staff' || item.kind === 'divisi_pair_check' || item.kind === 'fullscore_system_check') {
                sx = Math.max(0, Math.floor((item.x0 || 0) - item.spatium * 3));
                ex = Math.min(pageCanvas.width, Math.ceil((item.x1 || pageCanvas.width) + item.spatium * 3));
            } else if (MMR_KINDS.has(item.kind)) {
                const pad = Math.max(80, item.spatium * 8);
                sx = Math.max(0, Math.floor(item.x0 - pad));
                ex = Math.min(pageCanvas.width, Math.ceil(item.x1 + pad));
            } else {
                const halfSpan = Math.max(260 * (metricWidth / 1000), item.spatium * 34);
                sx = Math.max(0, Math.floor(item.x - halfSpan));
                ex = Math.min(pageCanvas.width, Math.ceil(item.x + halfSpan));
            }
            const sw = Math.max(40, ex - sx);

            const layout = computeStripDisplayLayout(sw, sh, item, system, sig, fitRest);
            const { destScale, dw, dh, scrollable } = layout;

            stripCanvas.width = dw;
            stripCanvas.height = dh;
            const ctx = stripCanvas.getContext('2d');
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, dw, dh);
            ctx.drawImage(pageCanvas, sx, sy, sw, sh, 0, 0, dw, dh);

            state.lastCropInfo = { sx, sy, sw, sh, destScale, item, breakSeamY, breakSeamDir };
            drawStripOverlays(ctx, item, pageCanvas, state.lastCropInfo);

            const frame = stripCanvas.parentElement;
            if (frame && frame.classList) {
                frame.classList.toggle('is-scrollable', scrollable);
                frame.classList.toggle('is-rest-review', fitRest);
                if (scrollable) {
                    const targetX = item.kind === 'nms_conflict' && Number.isFinite(item.altX)
                        ? 0.5 * (item.x + item.altX)
                        : (Number.isFinite(item.x) ? item.x : (sx + sw * 0.5));
                    const targetDx = (targetX - sx) * destScale;
                    frame.scrollLeft = Math.max(0, Math.round(targetDx - (frame.clientWidth || 980) / 2));
                    if (Number.isFinite(breakSeamY)) {
                        const seamDy = (breakSeamY - sy) * destScale;
                        frame.scrollTop = Math.max(0, Math.round(seamDy - (frame.clientHeight || 480) / 2));
                    } else if (item.kind === 'fullscore_system_check' && reason === 'bottom_break') {
                        frame.scrollTop = Math.max(0, frame.scrollHeight - (frame.clientHeight || 480));
                    } else if ((item.kind === 'fullscore_system_check' && reason === 'internal_link') || state.fullScoreSplitMode) {
                        const gaps = getSplitGapsForSystem(system, metricWidth);
                        const sug = gaps.find(g => g.suggested) || gaps[0];
                        if (sug) {
                            const targetDy = (sug.midY - sy) * destScale;
                            frame.scrollTop = Math.max(0, Math.round(targetDy - (frame.clientHeight || 480) / 2));
                        } else {
                            frame.scrollTop = 0;
                        }
                    } else {
                        frame.scrollTop = 0;
                    }
                } else {
                    frame.scrollTop = 0;
                    frame.scrollLeft = 0;
                }
            }
        } finally {
            if (seq === state.renderSeq) loadingEl.hidden = true;
        }
    }

    function recordUndo(entry) {
        state.undoStack.push(entry);
        if (state.undoStack.length > 100) state.undoStack.shift();
    }

    function actDismissNoLog() {
        const item = getActiveItem();
        if (!item) return;
        clearTransientModes();
        state.pinnedItem = null;
        state.dismissed.add(item.id);
        state.stats.confirmed++;
        recordUndo({ type: 'dismiss', id: item.id, stat: 'confirmed', hasHardCase: false });
        recomputeQueue(false);
        renderDialog();
        updateTriggerButton();
    }

    function actConfirm(forceHardCase) {
        const item = getActiveItem();
        if (!item) return;
        clearTransientModes();
        const wasPinned = Boolean(state.pinnedItem);
        state.pinnedItem = null;
        const metrics = getMetrics();
        let hardCase = null;
        if ((!wasPinned || forceHardCase === true) && shouldLogConfirmHardCase(item)) {
            if (item.kind === 'low_accept') {
                hardCase = recordHardCaseInMetrics(metrics, item.page, item.systemIndex, item.x, 1);
            } else if (item.kind === 'borderline_reject') {
                hardCase = recordHardCaseInMetrics(metrics, item.page, item.systemIndex, item.x, 0);
            }
        }
        state.dismissed.add(item.id);
        state.stats.confirmed++;
        recordUndo({
            type: 'dismiss',
            id: item.id,
            stat: 'confirmed',
            hasHardCase: !!hardCase,
            beforeHardCases: hardCase ? hardCase.beforeHardCases : undefined
        });
        if (hardCase) persistMetricsAfterEdit(item.page, null);
        recomputeQueue(false);
        renderDialog();
        updateTriggerButton();
    }

    function snapshotMetricsForJumpRebase(metrics) {
        const api = window.SynpdfPartJumps;
        if (!api || !metrics?.[1]?.partJumps) return null;
        if (api.hasValidJumps ? !api.hasValidJumps(metrics) : false) return null;
        return JSON.parse(JSON.stringify(metrics));
    }

    function restoreSystemBars(metrics, pageNumber, systemIndex, before, beforeRestSplits) {
        const page = metrics?.[pageNumber];
        if (!page?.bxs?.[systemIndex]) return;
        page.bxs[systemIndex] = before.slice();
        if (beforeRestSplits !== undefined && page.cxs?.[systemIndex]) {
            if (beforeRestSplits === null) delete page.cxs[systemIndex].restSplitXs;
            else page.cxs[systemIndex].restSplitXs = beforeRestSplits.slice();
        }
    }

    function rebaseJumpsOrRollback(beforeMetrics, metrics, rollbackFn) {
        if (!beforeMetrics) return true;
        try {
            window.SynpdfPartJumps.rebase(beforeMetrics, metrics);
            return true;
        } catch (error) {
            rollbackFn();
            metrics[1].partJumps = beforeMetrics[1].partJumps;
            if (noticeEl) {
                noticeEl.textContent = error.message;
                noticeEl.hidden = false;
            }
            return false;
        }
    }

    function preserveReviewJumps(before, metrics, edit) {
        if (!edit || !before) return true;
        return rebaseJumpsOrRollback(before, metrics, () => {
            restoreSystemBars(metrics, edit.pageNumber, edit.systemIndex, edit.before, edit.beforeRestSplits);
        });
    }

    async function refreshSystemMmrAfterBarEdit(metrics, pageNumber, systemIndex, editedX) {
        if (!Array.isArray(metrics) || !(metrics[0] > 0) || !Number.isFinite(editedX)) return false;
        const mmrApi = typeof window !== 'undefined' ? window.SynpdfMultimeasureRestDetect : null;
        if (!mmrApi || typeof mmrApi.detectPage !== 'function') return false;
        if (typeof mmrApi.isAvailable === 'function' && !mmrApi.isAvailable()) return false;
        const page = metrics[pageNumber];
        const system = page?.cxs?.[systemIndex];
        const bars = page?.bxs?.[systemIndex];
        if (!system || !Array.isArray(bars) || bars.length < 2) return false;
        try {
            const metricWidth = metrics[0];
            const pageCanvas = await renderPdfPageOffscreen(pageNumber, metricWidth);
            if (!pageCanvas) return false;
            const ctx = pageCanvas.getContext('2d', { willReadFrequently: true });
            const pixelData = ctx.getImageData(0, 0, pageCanvas.width, pageCanvas.height).data;
            const restSplits = new Set((system.restSplitXs || []).map(v => Math.round(Math.abs(v) * 10) / 10));
            const printedBars = bars.filter((bx, idx) =>
                idx === 0 || idx === bars.length - 1 || !restSplits.has(Math.round(Math.abs(bx) * 10) / 10)
            );
            if (printedBars.length < 2) return false;
            const sysClone = JSON.parse(JSON.stringify(system));
            delete sysClone.restSplitXs;
            const tmpPage = { cxs: [sysClone], bxs: [printedBars.slice()], reviewSignals: [null] };
            await mmrApi.detectPage({ data: pixelData, width: pageCanvas.width, height: pageCanvas.height }, tmpPage, metricWidth, { autoApply: false });
            const newSig = tmpPage.reviewSignals?.[0];
            if (!newSig) return false;
            const curPage = getMetrics()?.[pageNumber];
            if (!curPage || curPage.cxs?.[systemIndex] !== system) return false;
            if (!Array.isArray(curPage.reviewSignals)) {
                curPage.reviewSignals = new Array(curPage.cxs.length).fill(null);
            }
            const dstSig = curPage.reviewSignals[systemIndex] || (curPage.reviewSignals[systemIndex] = {
                t: 0.534, sp: estimateSpatium(system, null, metricWidth), gap: 0, trim: 0, divisi: 0, acc: [], rej: [], nms: []
            });
            const touchesEdit = (e) => e && Number.isFinite(e.x0) && Number.isFinite(e.x1) &&
                (Math.abs(e.x0 - editedX) <= 3 || Math.abs(e.x1 - editedX) <= 3 || (e.x0 < editedX && editedX < e.x1));
            const mergeSpanList = (key, incoming) => {
                if (!Array.isArray(incoming) || !incoming.length) return false;
                const kept = (Array.isArray(dstSig[key]) ? dstSig[key] : []).filter(e => !touchesEdit(e));
                let addedAny = false;
                for (const entry of incoming) {
                    if (!touchesEdit(entry)) continue;
                    kept.push(entry);
                    addedAny = true;
                }
                if (addedAny) dstSig[key] = kept;
                return addedAny;
            };
            const changedMmr = mergeSpanList('mmr', newSig.mmr);
            const changedPos = mergeSpanList('possibleRests', newSig.possibleRests);
            if (changedMmr || changedPos) {
                recomputeQueue(true);
                if (state.open) renderDialog();
                updateTriggerButton();
                return true;
            }
        } catch (_err) { /* optional live MMR refresh after barline edit */ }
        return false;
    }

    function actAddCandidate() {
        const item = getActiveItem();
        if (!item) return;
        clearTransientModes();
        const targetX = item.kind === 'nms_conflict' ? item.altX : item.x;
        const metrics = getMetrics();
        const beforeMetrics = snapshotMetricsForJumpRebase(metrics);
        const res = addBarlineToMetrics(metrics, item.page, item.systemIndex, targetX);
        if (!preserveReviewJumps(beforeMetrics, metrics, res)) return;
        state.pinnedItem = null;
        let hardCase = null;
        if (res && item.kind === 'borderline_reject') {
            hardCase = recordHardCaseInMetrics(metrics, item.page, item.systemIndex, res.addedX, 1);
        }
        state.dismissed.add(item.id);
        if (res) {
            state.stats.added++;
            recordUndo({
                type: 'edit',
                id: item.id,
                stat: 'added',
                ...res,
                hasHardCase: !!hardCase,
                beforeHardCases: hardCase ? hardCase.beforeHardCases : undefined
            });
            const bounds = getSystemVerticalBounds(metrics[item.page].cxs[item.systemIndex], item.spatium);
            persistMetricsAfterEdit(item.page, CLOSENESS_KINDS.has(item.kind) ? null : {
                pageNumber: item.page,
                systemIndex: item.systemIndex,
                action: 'add',
                xJson: res.addedX,
                yJson: Math.round((bounds.top + bounds.bottom) / 2)
            });
            refreshSystemMmrAfterBarEdit(metrics, item.page, item.systemIndex, res.addedX);
        } else {
            recordUndo({ type: 'dismiss', id: item.id, stat: 'confirmed' });
        }
        recomputeQueue(false);
        renderDialog();
        updateTriggerButton();
    }

    function actRemoveBarline() {
        const item = getActiveItem();
        if (!item) return;
        clearTransientModes();
        const targetX = item.kind === 'narrow_measure' ? item.removableX : item.x;
        if (!Number.isFinite(targetX)) {
            state.pinnedItem = null;
            actOpenOnPage();
            return;
        }
        const metrics = getMetrics();
        const beforeMetrics = snapshotMetricsForJumpRebase(metrics);
        const res = removeBarlineFromMetrics(metrics, item.page, item.systemIndex, targetX, Math.max(6, item.spatium * 0.7));
        if (!preserveReviewJumps(beforeMetrics, metrics, res)) return;
        state.pinnedItem = null;
        let hardCase = null;
        if (res && item.kind === 'low_accept') {
            hardCase = recordHardCaseInMetrics(metrics, item.page, item.systemIndex, res.removedX, 0);
        }
        state.dismissed.add(item.id);
        if (res) {
            state.stats.removed++;
            recordUndo({
                type: 'edit',
                id: item.id,
                stat: 'removed',
                ...res,
                hasHardCase: !!hardCase,
                beforeHardCases: hardCase ? hardCase.beforeHardCases : undefined
            });
            const bounds = getSystemVerticalBounds(metrics[item.page].cxs[item.systemIndex], item.spatium);
            persistMetricsAfterEdit(item.page, CLOSENESS_KINDS.has(item.kind) ? null : {
                pageNumber: item.page,
                systemIndex: item.systemIndex,
                action: 'delete',
                xJson: res.removedX,
                yJson: Math.round((bounds.top + bounds.bottom) / 2)
            });
            refreshSystemMmrAfterBarEdit(metrics, item.page, item.systemIndex, res.removedX);
        } else {
            recordUndo({ type: 'dismiss', id: item.id, stat: 'confirmed' });
        }
        recomputeQueue(false);
        renderDialog();
        updateTriggerButton();
    }

    function actRemoveStartBarline() {
        const item = getActiveItem();
        if (!item) return;
        clearTransientModes();
        const metrics = getMetrics();
        const beforeMetrics = snapshotMetricsForJumpRebase(metrics);
        const res = removeStartBarlineFromMetrics(metrics, item.page, item.systemIndex);
        if (!res) return;
        if (!preserveReviewJumps(beforeMetrics, metrics, res)) return;
        state.pinnedItem = null;
        const beforeDismissed = Array.from(state.dismissed);
        state.dismissed.add(item.id);
        state.stats.removed++;
        recordUndo({
            type: 'edit',
            id: item.id,
            stat: 'removed',
            beforeDismissed,
            ...res,
            hasHardCase: false
        });
        const bounds = getSystemVerticalBounds(metrics[item.page].cxs[item.systemIndex], item.spatium);
        persistMetricsAfterEdit(item.page, {
            pageNumber: item.page,
            systemIndex: item.systemIndex,
            action: 'delete',
            reason: 'end_of_line_no_barline',
            xJson: res.removedX,
            yJson: Math.round((bounds.top + bounds.bottom) / 2)
        });
        recomputeQueue(false);
        renderDialog();
        updateTriggerButton();
    }

    function actRemoveEndBarline() {
        const item = getActiveItem();
        if (!item || item.kind !== 'trimmed_end') return;
        clearTransientModes();
        const metrics = getMetrics();
        const beforeMetrics = snapshotMetricsForJumpRebase(metrics);
        const res = removeEndBarlineFromMetrics(metrics, item.page, item.systemIndex);
        if (!res) {
            state.pinnedItem = null;
            actOpenOnPage();
            return;
        }
        if (!preserveReviewJumps(beforeMetrics, metrics, res)) return;
        state.pinnedItem = null;
        const beforeDismissed = Array.from(state.dismissed);
        state.dismissed.add(item.id);
        state.dismissed.add(`p${item.page}:s${item.systemIndex}:trimmed_end`);
        state.stats.removed++;
        recordUndo({
            type: 'edit',
            id: item.id,
            stat: 'removed',
            beforeDismissed,
            ...res,
            hasHardCase: false
        });
        const bounds = getSystemVerticalBounds(metrics[item.page].cxs[item.systemIndex], item.spatium);
        persistMetricsAfterEdit(item.page, {
            pageNumber: item.page,
            systemIndex: item.systemIndex,
            action: 'delete',
            reason: 'end_of_line_no_barline',
            xJson: res.removedX,
            yJson: Math.round((bounds.top + bounds.bottom) / 2)
        });
        recomputeQueue(false);
        renderDialog();
        updateTriggerButton();
    }

    function actRestoreEndBarline() {
        const item = getActiveItem();
        if (!item || item.kind !== 'trimmed_end') return;
        clearTransientModes();
        const metrics = getMetrics();
        const beforeMetrics = snapshotMetricsForJumpRebase(metrics);
        const res = restoreEndBarlineInMetrics(metrics, item.page, item.systemIndex);
        if (!res) return;
        if (!preserveReviewJumps(beforeMetrics, metrics, res)) return;
        state.pinnedItem = null;
        const beforeDismissed = Array.from(state.dismissed);
        state.dismissed.add(item.id);
        state.dismissed.add(`p${item.page}:s${item.systemIndex}:trimmed_end`);
        state.dismissed.add(`p${item.page}:s${item.systemIndex}:short_end:${Math.round(res.addedX)}`);
        state.stats.added++;
        recordUndo({
            type: 'edit',
            id: item.id,
            stat: 'added',
            beforeDismissed,
            ...res,
            hasHardCase: false
        });
        const bounds = getSystemVerticalBounds(metrics[item.page].cxs[item.systemIndex], item.spatium);
        persistMetricsAfterEdit(item.page, {
            pageNumber: item.page,
            systemIndex: item.systemIndex,
            action: 'add',
            reason: 'restore_staff_edge',
            xJson: res.addedX,
            yJson: Math.round((bounds.top + bounds.bottom) / 2)
        });
        recomputeQueue(false);
        renderDialog();
        updateTriggerButton();
    }

    function actSetRestCount(newCount) {
        const item = getActiveItem();
        if (!item || !MMR_KINDS.has(item.kind)) return;
        const parsed = parseInt(String(newCount), 10);
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 299) return;
        if (parsed === 1 && item.mmrCurrentCount === 1) return actConfirm();
        clearTransientModes();
        const metrics = getMetrics();
        const beforeMetrics = snapshotMetricsForJumpRebase(metrics);
        const res = setRestSplitCountInMetrics(metrics, item.page, item.systemIndex, item.x0, item.x1, parsed);
        if (!preserveReviewJumps(beforeMetrics, metrics, res)) return;
        state.pinnedItem = null;
        state.dismissed.add(item.id);
        if (res) {
            state.stats.confirmed++;
            recordUndo({ type: 'edit', id: item.id, stat: 'confirmed', ...res, hasHardCase: false });
            persistMetricsAfterEdit(item.page, null);
        }
        recomputeQueue(false);
        renderDialog();
        updateTriggerButton();
        if (dialog?.open && !dialog.querySelector('.er-mmr-input')) dialog.focus?.();
    }

    function actSwapBarline() {
        const item = getActiveItem();
        if (!item || item.kind !== 'nms_conflict') return;
        clearTransientModes();
        const metrics = getMetrics();
        const beforeMetrics = snapshotMetricsForJumpRebase(metrics);
        const res = swapBarlineInMetrics(metrics, item.page, item.systemIndex, item.x, item.altX, Math.max(6, item.spatium * 0.7));
        if (!preserveReviewJumps(beforeMetrics, metrics, res)) return;
        state.pinnedItem = null;
        state.dismissed.add(item.id);
        if (res) {
            state.stats.swapped++;
            recordUndo({ type: 'edit', id: item.id, stat: 'swapped', ...res });
            persistMetricsAfterEdit(item.page, null);
        }
        recomputeQueue(false);
        renderDialog();
        updateTriggerButton();
    }

    let splitDivisiBusy = false;

    function clearTransientModes() {
        state.fullScoreSplitMode = false;
        state.splitHoverGapIndex = -1;
        state.restMarkMode = false;
        state.restMarkSpan = null;
        state.statusNotice = null;
        if (stripCanvas && stripCanvas.classList) stripCanvas.classList.remove('is-split-mode');
    }

    function toggleRestMarkMode(forceVal) {
        const item = getActiveItem();
        if (!item || !REST_MARK_KINDS.has(item.kind)) return;
        const next = typeof forceVal === 'boolean' ? forceVal : !state.restMarkMode;
        if (!next) {
            state.restMarkMode = false;
            state.restMarkSpan = null;
            renderDialog();
            dialog?.focus?.();
            return;
        }
        const metrics = getMetrics();
        const sys = metrics?.[item.page]?.cxs?.[item.systemIndex];
        const bars = metrics?.[item.page]?.bxs?.[item.systemIndex];
        const span = findMeasureSpanAtX(sys, bars, item.x);
        if (!span) return;
        state.fullScoreSplitMode = false;
        state.splitHoverGapIndex = -1;
        state.restMarkMode = true;
        state.restMarkSpan = span;
        renderDialog();
    }

    function actApplyManualRestCount(newCount) {
        const item = getActiveItem();
        const span = state.restMarkSpan;
        if (!item || !span) return;
        const parsed = parseInt(String(newCount), 10);
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 299) return;
        const metrics = getMetrics();
        const beforeMetrics = snapshotMetricsForJumpRebase(metrics);
        const res = setRestSplitCountInMetrics(metrics, item.page, item.systemIndex, span.x0, span.x1, parsed);
        if (!res || !preserveReviewJumps(beforeMetrics, metrics, res)) return;
        clearTransientModes();
        state.stats.confirmed++;
        recordUndo({ type: 'edit', id: null, stat: 'confirmed', ...res, hasHardCase: false });
        persistMetricsAfterEdit(item.page, null);
        state.pinnedItem = item;
        updateTriggerButton();
        renderDialog();
        if (dialog?.open) dialog.focus?.();
    }

    function toggleFullScoreSplitMode(forceVal) {
        const next = typeof forceVal === 'boolean' ? forceVal : !state.fullScoreSplitMode;
        state.fullScoreSplitMode = next;
        state.splitHoverGapIndex = -1;
        if (stripCanvas && stripCanvas.classList) stripCanvas.classList.toggle('is-split-mode', next);
        if (noticeEl) {
            if (next) {
                noticeEl.textContent = 'Split mode: click any purple horizontal gap between the two merged systems (or press S to split at the dashed gap) — barlines for both halves will recalculate automatically. Press U or Esc to cancel.';
                noticeEl.hidden = false;
            } else if (state.statusNotice) {
                noticeEl.textContent = state.statusNotice;
                noticeEl.hidden = false;
            } else {
                noticeEl.hidden = true;
            }
        }
        const item = getActiveItem();
        if (item) {
            buildActionButtons(item);
            if (next && state.lastCropInfo && stripCanvas?.parentElement?.classList?.contains('is-scrollable')) {
                const metrics = getMetrics();
                const sys = metrics?.[item.page]?.cxs?.[item.systemIndex];
                const gaps = getSplitGapsForSystem(sys, metrics?.[0] || 2000);
                const sug = gaps.find(g => g.suggested) || gaps[0];
                if (sug) {
                    const frame = stripCanvas.parentElement;
                    const targetDy = (sug.midY - state.lastCropInfo.sy) * state.lastCropInfo.destScale;
                    frame.scrollTop = Math.max(0, Math.round(targetDy - (frame.clientHeight || 480) / 2));
                }
            }
            redrawCurrentStripOverlays();
        }
    }

    function actSplitFullScoreAtSuggestedGap() {
        const item = getActiveItem();
        if (!item || splitDivisiBusy) return;
        const metrics = getMetrics();
        const sys = metrics?.[item.page]?.cxs?.[item.systemIndex];
        const gaps = getSplitGapsForSystem(sys, metrics?.[0] || 2000);
        const sug = gaps.find(g => g.suggested) || gaps[0];
        if (!sug) {
            toggleFullScoreSplitMode(true);
            return;
        }
        actSplitFullScoreAtY(sug.midY);
    }

    async function actSplitFullScoreAtY(splitY) {
        const item = getActiveItem();
        if (!item || splitDivisiBusy) return;
        const metrics = getMetrics();
        const page = metrics?.[item.page];
        const system = page?.cxs?.[item.systemIndex];
        if (!isSplittableAutoFullScore(system)) return;
        const fsMod = window.SynpdfFullScoreCnn;
        if (!fsMod || typeof fsMod.splitMemberStavesAtY !== 'function' || typeof fsMod.detectFullScoreGroupsAsync !== 'function') return;

        const metricWidth = metrics[0] || 2000;
        const halves = fsMod.splitMemberStavesAtY(system, splitY, metricWidth);
        if (!halves) {
            if (noticeEl) {
                noticeEl.textContent = 'Click in the horizontal gap between the upper and lower systems so at least one staff is above and below the split.';
                noticeEl.hidden = false;
            }
            return;
        }

        state.fullScoreSplitMode = false;
        state.splitHoverGapIndex = -1;
        if (stripCanvas && stripCanvas.classList) stripCanvas.classList.remove('is-split-mode');
        splitDivisiBusy = true;
        if (loadingEl) {
            loadingEl.textContent = 'Splitting systems and re-detecting barlines…';
            loadingEl.hidden = false;
        }
        try {
            const pageCanvas = await renderPdfPageOffscreen(item.page, metricWidth);
            if (!pageCanvas) throw new Error('Could not render page for splitting systems.');
            const ctx = pageCanvas.getContext('2d', { willReadFrequently: true });
            const pixelData = ctx.getImageData(0, 0, pageCanvas.width, pageCanvas.height).data;
            const totalPx = pageCanvas.width * pageCanvas.height;
            const gray = new Uint8Array(totalPx);
            for (let i = 0, o = 0; i < totalPx; i++, o += 4) {
                gray[i] = (pixelData[o] * 77 + pixelData[o + 1] * 150 + pixelData[o + 2] * 29) >> 8;
            }
            if (typeof fsMod.loadAsync === 'function') {
                try { await fsMod.loadAsync(); } catch (_e) { /* already loaded */ }
            }
            const res = await fsMod.detectFullScoreGroupsAsync(gray, pageCanvas.width, pageCanvas.height, halves);
            if (!res || !Array.isArray(res.cxs) || res.cxs.length !== 2) {
                throw new Error('Could not detect barlines for the split systems.');
            }
            const newSigs = res.cxs.map((sys, idx) =>
                typeof window.buildSystemReviewSignals === 'function'
                    ? window.buildSystemReviewSignals(sys, res.bxs[idx], (res.diagnostics && res.diagnostics[idx]) || [], {
                        threshold: res.threshold,
                        fullScoreCnn: true
                    })
                    : null
            );

            const beforeMetrics = snapshotMetricsForJumpRebase(metrics);
            const beforeDismissed = Array.from(state.dismissed);
            const applied = applyFullScoreSplitToMetrics(metrics, item.page, item.systemIndex, res.cxs, res.bxs, newSigs);
            if (!applied) throw new Error('Could not apply split systems to page metrics.');
            if (!rebaseJumpsOrRollback(beforeMetrics, metrics, () => {
                metrics[item.page] = applied.beforePage;
                restoreHardCasesInMetrics(metrics, applied.beforeHardCases);
            })) return;

            state.dismissed = remapDismissedAfterSystemReplace(state.dismissed, item.page, item.systemIndex, res.cxs.length - 1);
            state.pinnedItem = null;
            state.stats.confirmed++;
            recordUndo({
                type: 'split_divisi',
                id: item.id,
                stat: 'confirmed',
                pageNumber: item.page,
                beforePage: applied.beforePage,
                beforeHardCases: applied.beforeHardCases,
                beforeDismissed,
                hasHardCase: true
            });
            if (window.SynpdfCorrectionTools?.replaceSystemBaselinesForPage) {
                try {
                    window.SynpdfCorrectionTools.replaceSystemBaselinesForPage(item.page, metrics[item.page], item.systemIndex, res.diagnostics || []);
                } catch (_e) { /* optional */ }
            }
            persistMetricsAfterEdit(item.page, null);
            recomputeQueue(false);

            const m1 = Math.max(0, (res.bxs[0]?.length || 1) - 1);
            const m2 = Math.max(0, (res.bxs[1]?.length || 1) - 1);
            const recalcIdx = state.queue.findIndex(q =>
                q.page === item.page && (q.systemIndex === item.systemIndex || q.systemIndex === item.systemIndex + 1)
            );
            if (recalcIdx >= 0) {
                state.index = recalcIdx;
                state.statusNotice = `Split Page ${item.page} System ${item.systemIndex + 1} into 2 systems (${m1} + ${m2} measures) and recalculated barlines. Reviewing recalculated flags on these systems.`;
            } else {
                state.statusNotice = `Split Page ${item.page} System ${item.systemIndex + 1} into 2 systems (${m1} + ${m2} measures) and recalculated barlines — no remaining barline flags on either system.`;
            }
            renderDialog();
            updateTriggerButton();
        } catch (err) {
            console.error('[ExceptionReview] Split full-score systems failed:', err);
            if (noticeEl) {
                noticeEl.textContent = 'Could not split systems: ' + (err && err.message ? err.message : err);
                noticeEl.hidden = false;
            }
        } finally {
            splitDivisiBusy = false;
            if (loadingEl) {
                loadingEl.textContent = 'Rendering staff strip…';
                loadingEl.hidden = true;
            }
        }
    }

    async function actMergeFullScoreWithAdjacent(dir) {
        const item = getActiveItem();
        if (!item || splitDivisiBusy) return;
        const metrics = getMetrics();
        const page = metrics?.[item.page];
        const upperIndex = dir < 0 ? item.systemIndex - 1 : item.systemIndex;
        const upperSys = page?.cxs?.[upperIndex];
        const lowerSys = page?.cxs?.[upperIndex + 1];
        if (!upperSys || !lowerSys) return;
        const fsMod = window.SynpdfFullScoreCnn;
        if (!fsMod || typeof fsMod.mergeMemberStaves !== 'function' || typeof fsMod.detectFullScoreGroupsAsync !== 'function') return;

        const metricWidth = metrics[0] || 2000;
        const combinedStaves = fsMod.mergeMemberStaves(upperSys, lowerSys, metricWidth);
        if (!combinedStaves) {
            if (noticeEl) {
                noticeEl.textContent = 'Could not combine staves from the two adjacent systems.';
                noticeEl.hidden = false;
            }
            return;
        }

        clearTransientModes();
        splitDivisiBusy = true;
        if (loadingEl) {
            loadingEl.textContent = 'Merging systems and recalculating barlines…';
            loadingEl.hidden = false;
        }
        try {
            const pageCanvas = await renderPdfPageOffscreen(item.page, metricWidth);
            if (!pageCanvas) throw new Error('Could not render page for merging systems.');
            const ctx = pageCanvas.getContext('2d', { willReadFrequently: true });
            const pixelData = ctx.getImageData(0, 0, pageCanvas.width, pageCanvas.height).data;
            const totalPx = pageCanvas.width * pageCanvas.height;
            const gray = new Uint8Array(totalPx);
            for (let i = 0, o = 0; i < totalPx; i++, o += 4) {
                gray[i] = (pixelData[o] * 77 + pixelData[o + 1] * 150 + pixelData[o + 2] * 29) >> 8;
            }
            if (typeof fsMod.loadAsync === 'function') {
                try { await fsMod.loadAsync(); } catch (_e) { /* already loaded */ }
            }
            const res = await fsMod.detectFullScoreGroupsAsync(gray, pageCanvas.width, pageCanvas.height, [combinedStaves]);
            if (!res || !Array.isArray(res.cxs) || res.cxs.length !== 1) {
                throw new Error('Could not recalculate barlines for the merged system.');
            }
            const mergedCx = res.cxs[0];
            const mergedBx = res.bxs[0];
            const mergedSig = typeof window.buildSystemReviewSignals === 'function'
                ? window.buildSystemReviewSignals(mergedCx, mergedBx, (res.diagnostics && res.diagnostics[0]) || [], {
                    threshold: res.threshold,
                    fullScoreCnn: true
                })
                : null;

            const beforeMetrics = snapshotMetricsForJumpRebase(metrics);
            const beforeDismissed = Array.from(state.dismissed);
            const applied = applyFullScoreMergeToMetrics(metrics, item.page, upperIndex, mergedCx, mergedBx, mergedSig);
            if (!applied) throw new Error('Could not apply merged system to page metrics.');
            if (!rebaseJumpsOrRollback(beforeMetrics, metrics, () => {
                metrics[item.page] = applied.beforePage;
                restoreHardCasesInMetrics(metrics, applied.beforeHardCases);
            })) return;

            state.dismissed = remapDismissedAfterSystemReplace(state.dismissed, item.page, upperIndex, -1, 2);
            state.pinnedItem = null;
            state.stats.confirmed++;
            recordUndo({
                type: 'split_divisi',
                id: item.id,
                stat: 'confirmed',
                pageNumber: item.page,
                beforePage: applied.beforePage,
                beforeHardCases: applied.beforeHardCases,
                beforeDismissed,
                hasHardCase: true
            });
            persistMetricsAfterEdit(item.page, null);
            recomputeQueue(false);

            const mCount = Math.max(0, (mergedBx?.length || 1) - 1);
            const recalcIdx = state.queue.findIndex(q => q.page === item.page && q.systemIndex === upperIndex);
            if (recalcIdx >= 0) {
                state.index = recalcIdx;
                state.statusNotice = `Merged Page ${item.page} Systems ${upperIndex + 1} & ${upperIndex + 2} into 1 system (${mCount} measures) and recalculated barlines. Reviewing recalculated flags.`;
            } else {
                state.statusNotice = `Merged Page ${item.page} Systems ${upperIndex + 1} & ${upperIndex + 2} into 1 system (${mCount} measures) and recalculated barlines — no remaining flags on this system.`;
            }
            renderDialog();
            updateTriggerButton();
        } catch (err) {
            console.error('[ExceptionReview] Merge full-score systems failed:', err);
            if (noticeEl) {
                noticeEl.textContent = 'Could not merge systems: ' + (err && err.message ? err.message : err);
                noticeEl.hidden = false;
            }
        } finally {
            splitDivisiBusy = false;
            if (loadingEl) {
                loadingEl.textContent = 'Rendering staff strip…';
                loadingEl.hidden = true;
            }
        }
    }

    function actDeleteFalseSystem() {
        const item = getActiveItem();
        if (!item || splitDivisiBusy) return;
        const metrics = getMetrics();
        const page = metrics?.[item.page];
        if (!page?.cxs?.[item.systemIndex]) return;

        clearTransientModes();
        const beforeMetrics = snapshotMetricsForJumpRebase(metrics);
        const beforeDismissed = Array.from(state.dismissed);
        const applied = deleteSystemFromMetrics(metrics, item.page, item.systemIndex);
        if (!applied) return;
        if (!rebaseJumpsOrRollback(beforeMetrics, metrics, () => {
            metrics[item.page] = applied.beforePage;
            restoreHardCasesInMetrics(metrics, applied.beforeHardCases);
        })) return;

        state.dismissed = remapDismissedAfterSystemReplace(state.dismissed, item.page, item.systemIndex, -1, 1);
        state.pinnedItem = null;
        state.stats.removed++;
        recordUndo({
            type: 'split_divisi',
            id: item.id,
            stat: 'removed',
            pageNumber: item.page,
            beforePage: applied.beforePage,
            beforeHardCases: applied.beforeHardCases,
            beforeDismissed,
            hasHardCase: true
        });
        persistMetricsAfterEdit(item.page, null);
        recomputeQueue(false);
        state.statusNotice = `Deleted false system on Page ${item.page} (System ${item.systemIndex + 1}). Press Z to undo.`;
        renderDialog();
        updateTriggerButton();
    }

    async function actSplitNotDivisi() {
        const item = getActiveItem();
        if (!item || splitDivisiBusy) return;
        const metrics = getMetrics();
        const page = metrics?.[item.page];
        const system = page?.cxs?.[item.systemIndex];
        if (!isSplittableAutoDivisi(system)) return;

        splitDivisiBusy = true;
        if (loadingEl) {
            loadingEl.textContent = 'Splitting into single staves…';
            loadingEl.hidden = false;
        }
        try {
            const metricWidth = metrics[0] || 2000;
            const pageCanvas = await renderPdfPageOffscreen(item.page, metricWidth);
            if (!pageCanvas) throw new Error('Could not render page for splitting divisi.');
            const ctx = pageCanvas.getContext('2d', { willReadFrequently: true });
            const pixelData = ctx.getImageData(0, 0, pageCanvas.width, pageCanvas.height).data;
            const stride = pageCanvas.width * 4;
            const image = { pixelData, stride, width: pageCanvas.width, height: pageCanvas.height };

            const staves = typeof window.getDivisiSingleStaves === 'function'
                ? window.getDivisiSingleStaves(system, image.width)
                : system.autoDivisi.staves.map(s => {
                    const ratio = system.autoDivisi.width > 0 ? image.width / system.autoDivisi.width : 1;
                    const copy = JSON.parse(JSON.stringify(s));
                    delete copy.autoDivisi;
                    delete copy.trainingDivisi;
                    if (ratio !== 1) {
                        ['cs', 'csl', 'csr'].forEach(k => { if (Array.isArray(copy[k])) copy[k] = copy[k].map(v => v * ratio); });
                        if (copy.xs) { copy.xs.x1 *= ratio; copy.xs.x2 *= ratio; }
                    }
                    return copy;
                });
            if (!staves || staves.length < 2) throw new Error('Could not recover member staves.');

            const bars = [];
            const signals = [];
            const diagnosticsList = [];
            let useFcn = false;
            let cnnThreshold = 0.534;
            let fcnInputMode = 'gray_box';
            if (window.BarlineFcnCNN?.isOnnxConfigured?.() && window.BarlineDetectV2?.findBarLinesFcnAsync) {
                try {
                    const fcnRes = await window.BarlineFcnCNN.loadAsync();
                    if (fcnRes) {
                        useFcn = true;
                        cnnThreshold = (fcnRes.metadata && typeof fcnRes.metadata.threshold === 'number') ? fcnRes.metadata.threshold : 0.45;
                        if (fcnRes.metadata && fcnRes.metadata.input_mode) fcnInputMode = fcnRes.metadata.input_mode;
                    }
                } catch (_e) { /* fall back to patch CNN */ }
            }
            if (!useFcn && window.BarlinePatchCNN?.loadAsync) {
                try { await window.BarlinePatchCNN.loadAsync(); } catch (_e) { /* already loaded */ }
            }
            for (let i = 0; i < staves.length; i++) {
                const diag = [];
                const opts = { classifierMode: 'cnn_only', allowV1Fallback: false, cnnThreshold, fcnInputMode, reviewMinScore: 0.02, diagnostics: diag, perfStats: {} };
                let detected = null;
                if (useFcn) {
                    detected = await window.BarlineDetectV2.findBarLinesFcnAsync(staves[i], stride, pixelData, image.width, opts);
                } else if (window.BarlineDetectV2?.findBarLinesCnnOnlyAsync) {
                    detected = await window.BarlineDetectV2.findBarLinesCnnOnlyAsync(staves[i], stride, pixelData, image.width, opts);
                } else if (window.BarlineDetectV2?.findBarLinesV2) {
                    detected = await window.BarlineDetectV2.findBarLinesV2(staves[i], stride, pixelData, image.width, opts);
                }
                const normBars = typeof window.normalizeDetectedSystemBarlines === 'function'
                    ? window.normalizeDetectedSystemBarlines(staves[i], detected, [], image)
                    : (Array.isArray(detected) && detected.length >= 2 ? detected : [staves[i].xs.x1, staves[i].xs.x2]);
                bars.push(normBars);
                diagnosticsList.push(diag);
                if (typeof window.buildSystemReviewSignals === 'function') {
                    signals.push(window.buildSystemReviewSignals(staves[i], normBars, diag, { threshold: cnnThreshold }));
                } else {
                    signals.push(null);
                }
            }

            if (window.SynpdfMultimeasureRestDetect?.detectPage &&
                (!window.SynpdfMultimeasureRestDetect.isAvailable || window.SynpdfMultimeasureRestDetect.isAvailable())) {
                try {
                    const mmrSlice = { cxs: staves, bxs: bars, reviewSignals: signals };
                    await window.SynpdfMultimeasureRestDetect.detectPage(
                        { data: pixelData, width: image.width, height: image.height },
                        mmrSlice,
                        metricWidth,
                        { autoApply: true }
                    );
                } catch (_mmrErr) { /* optional MMR refresh after divisi split */ }
            }

            const beforeMetrics = snapshotMetricsForJumpRebase(metrics);
            const beforeDismissed = Array.from(state.dismissed);
            const res = splitWrongDivisiInMetrics(metrics, item.page, item.systemIndex, staves, bars, signals);
            if (res && !rebaseJumpsOrRollback(beforeMetrics, metrics, () => {
                metrics[item.page] = res.beforePage;
                restoreHardCasesInMetrics(metrics, res.beforeHardCases);
            })) return;
            state.pinnedItem = null;
            if (res) {
                state.dismissed = remapDismissedAfterSystemReplace(state.dismissed, item.page, item.systemIndex, staves.length - 1);
                state.stats.confirmed++;
                recordUndo({ type: 'split_divisi', id: item.id, stat: 'confirmed', ...res, beforeDismissed, hasHardCase: true });
                if (window.SynpdfCorrectionTools?.replaceSystemBaselinesForPage) {
                    try {
                        window.SynpdfCorrectionTools.replaceSystemBaselinesForPage(item.page, metrics[item.page], item.systemIndex, diagnosticsList);
                    } catch (_e) { /* optional baseline sync */ }
                }
                persistMetricsAfterEdit(item.page, null);
            }
            recomputeQueue(false);
            renderDialog();
            updateTriggerButton();
        } catch (err) {
            console.error('[ExceptionReview] Split not-a-divisi failed:', err);
            if (noticeEl) {
                noticeEl.textContent = 'Could not split divisi pair: ' + (err && err.message ? err.message : err);
                noticeEl.hidden = false;
            }
        } finally {
            splitDivisiBusy = false;
            if (loadingEl) {
                loadingEl.textContent = 'Rendering staff strip…';
                loadingEl.hidden = true;
            }
        }
    }

    function actUndo() {
        const entry = state.undoStack.pop();
        if (!entry) return;
        const metrics = getMetrics();
        const beforeUndo = snapshotMetricsForJumpRebase(metrics);
        let mutated = false;
        if (entry.hasHardCase) {
            restoreHardCasesInMetrics(metrics, entry.beforeHardCases);
            mutated = true;
        }
        if (entry.type === 'split_divisi') {
            if (metrics && entry.beforePage) {
                metrics[entry.pageNumber] = JSON.parse(JSON.stringify(entry.beforePage));
                mutated = true;
            }
        } else if (entry.type === 'edit') {
            const page = metrics?.[entry.pageNumber];
            if (page?.bxs?.[entry.systemIndex]) {
                restoreSystemBars(metrics, entry.pageNumber, entry.systemIndex, entry.before, entry.beforeRestSplits);
                mutated = true;
            }
        }
        // Repeats may have been edited since the review dialog was closed.
        // Keep the current pairs and cancel undo if it would remove a boundary.
        if (mutated && !rebaseJumpsOrRollback(beforeUndo, metrics, () => {
            metrics[1] = beforeUndo[1];
            if (entry.pageNumber) metrics[entry.pageNumber] = beforeUndo[entry.pageNumber];
        })) {
            state.undoStack.push(entry);
            return;
        }
        if (Array.isArray(entry.beforeDismissed)) {
            state.dismissed = new Set(entry.beforeDismissed);
        } else if (entry.id) {
            state.dismissed.delete(entry.id);
        }
        clearTransientModes();
        if (entry.stat && state.stats[entry.stat] > 0) state.stats[entry.stat]--;
        if (mutated) {
            persistMetricsAfterEdit(entry.pageNumber || 1, null);
        }
        recomputeQueue(false);
        if (entry.id) {
            state.pinnedItem = null;
            const idx = state.queue.findIndex(item => item.id === entry.id);
            if (idx >= 0) state.index = idx;
        }
        renderDialog();
        updateTriggerButton();
    }

    function actStep(delta) {
        state.pinnedItem = null;
        clearTransientModes();
        if (!state.queue.length) {
            renderDialog();
            return;
        }
        state.index = (state.index + delta + state.queue.length) % state.queue.length;
        renderDialog();
    }

    function actOpenOnPage() {
        const item = getActiveItem();
        state.pinnedItem = null;
        closeDialog();
        if (!item) return;
        if (typeof window.setPagenum$$module$synpdf === 'function') {
            window.setPagenum$$module$synpdf(item.page);
        }
        // Scroll the notation viewport near the target system once rendered
        setTimeout(() => {
            const metrics = getMetrics();
            const system = metrics?.[item.page]?.cxs?.[item.systemIndex];
            const notation = document.getElementById('notation');
            if (!system || !notation) return;
            const bounds = getSystemVerticalBounds(system, item.spatium);
            const zoom = (Number(window.opt$$module$synpdf?.zoom) || 100) / 100;
            const rect = notation.getBoundingClientRect();
            const targetTop = window.scrollY + rect.top + bounds.top * zoom - 160;
            window.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
        }, 120);
    }

    function handleStripClick(event) {
        const crop = state.lastCropInfo;
        if (!crop || !stripCanvas) return;
        const rect = stripCanvas.getBoundingClientRect();
        if (!(rect.width > 0)) return;
        if (state.fullScoreSplitMode) {
            if (!(rect.height > 0)) return;
            const canvasY = (event.clientY - rect.top) * (stripCanvas.height / rect.height);
            const metricY = crop.sy + canvasY / crop.destScale;
            const metrics = getMetrics();
            const sys = metrics?.[crop.item.page]?.cxs?.[crop.item.systemIndex];
            const metricWidth = metrics?.[0] || 2000;
            const gaps = getSplitGapsForSystem(sys, metricWidth);
            const gapIdx = findNearestGapIndexAtY(sys, metricWidth, metricY);
            const targetY = (gapIdx >= 0 && gaps[gapIdx]) ? gaps[gapIdx].midY : metricY;
            actSplitFullScoreAtY(targetY);
            return;
        }
        const canvasX = (event.clientX - rect.left) * (stripCanvas.width / rect.width);
        const metricX = crop.sx + canvasX / crop.destScale;
        const item = crop.item;
        const metrics = getMetrics();
        if (state.restMarkMode) {
            const sys = metrics?.[item.page]?.cxs?.[item.systemIndex];
            const bars = metrics?.[item.page]?.bxs?.[item.systemIndex];
            const span = findMeasureSpanAtX(sys, bars, metricX);
            if (span) {
                state.restMarkSpan = span;
                renderDialog();
            }
            return;
        }
        const tol = Math.max(6, item.spatium * 0.65);

        const isCloseness = CLOSENESS_KINDS.has(item.kind);
        const beforeMetrics = snapshotMetricsForJumpRebase(metrics);
        const activeBars = metrics?.[item.page]?.bxs?.[item.systemIndex];
        const clickedStartBar = Array.isArray(activeBars) && activeBars.length > 2 &&
            activeBars[0] > 0 && Math.abs(metricX - Math.abs(activeBars[0])) <= tol;
        if (clickedStartBar) {
            const trimmedStart = removeStartBarlineFromMetrics(metrics, item.page, item.systemIndex);
            if (!trimmedStart || !preserveReviewJumps(beforeMetrics, metrics, trimmedStart)) return;
            state.stats.removed++;
            recordUndo({
                type: 'edit',
                id: null,
                stat: 'removed',
                ...trimmedStart,
                hasHardCase: false
            });
            const bounds = getSystemVerticalBounds(metrics[item.page].cxs[item.systemIndex], item.spatium);
            persistMetricsAfterEdit(item.page, {
                pageNumber: item.page,
                systemIndex: item.systemIndex,
                action: 'delete',
                reason: 'end_of_line_no_barline',
                xJson: trimmedStart.removedX,
                yJson: Math.round((bounds.top + bounds.bottom) / 2)
            });
            state.pinnedItem = item;
            updateTriggerButton();
            renderDialog();
            return;
        }
        const clickedEndBar = (item.kind === 'trimmed_end' || item.kind === 'narrow_measure') && Array.isArray(activeBars) && activeBars.length > 2 &&
            activeBars[activeBars.length - 1] > 0 && Math.abs(metricX - Math.abs(activeBars[activeBars.length - 1])) <= tol;
        if (clickedEndBar) {
            const trimmed = removeEndBarlineFromMetrics(metrics, item.page, item.systemIndex);
            if (!trimmed || !preserveReviewJumps(beforeMetrics, metrics, trimmed)) return;
            state.stats.removed++;
            recordUndo({
                type: 'edit',
                id: null,
                stat: 'removed',
                ...trimmed,
                hasHardCase: false
            });
            const bounds = getSystemVerticalBounds(metrics[item.page].cxs[item.systemIndex], item.spatium);
            persistMetricsAfterEdit(item.page, {
                pageNumber: item.page,
                systemIndex: item.systemIndex,
                action: 'delete',
                reason: 'end_of_line_no_barline',
                xJson: trimmed.removedX,
                yJson: Math.round((bounds.top + bounds.bottom) / 2)
            });
            state.pinnedItem = item;
            updateTriggerButton();
            renderDialog();
            return;
        }
        const removed = removeBarlineFromMetrics(metrics, item.page, item.systemIndex, metricX, tol);
        if (removed) {
            if (!preserveReviewJumps(beforeMetrics, metrics, removed)) return;
            const skipHardCase = isCloseness || removed.wasRestSplit;
            const hardCase = skipHardCase ? null : recordHardCaseInMetrics(metrics, item.page, item.systemIndex, removed.removedX, 0);
            state.stats.removed++;
            recordUndo({
                type: 'edit',
                id: null,
                stat: 'removed',
                ...removed,
                hasHardCase: !!hardCase,
                beforeHardCases: hardCase ? hardCase.beforeHardCases : undefined
            });
            const bounds = getSystemVerticalBounds(metrics[item.page].cxs[item.systemIndex], item.spatium);
            persistMetricsAfterEdit(item.page, skipHardCase ? null : {
                pageNumber: item.page,
                systemIndex: item.systemIndex,
                action: 'delete',
                xJson: removed.removedX,
                yJson: Math.round((bounds.top + bounds.bottom) / 2)
            });
        } else {
            const added = addBarlineToMetrics(metrics, item.page, item.systemIndex, metricX);
            if (!added || !preserveReviewJumps(beforeMetrics, metrics, added)) return;
            const hardCase = isCloseness ? null : recordHardCaseInMetrics(metrics, item.page, item.systemIndex, added.addedX, 1);
            state.stats.added++;
            recordUndo({
                type: 'edit',
                id: null,
                stat: 'added',
                ...added,
                hasHardCase: !!hardCase,
                beforeHardCases: hardCase ? hardCase.beforeHardCases : undefined
            });
            const bounds = getSystemVerticalBounds(metrics[item.page].cxs[item.systemIndex], item.spatium);
            persistMetricsAfterEdit(item.page, isCloseness ? null : {
                pageNumber: item.page,
                systemIndex: item.systemIndex,
                action: 'add',
                xJson: added.addedX,
                yJson: Math.round((bounds.top + bounds.bottom) / 2)
            });
        }
        state.pinnedItem = item;
        updateTriggerButton();
        renderDialog();
    }

    function hasLiveBarNearItem(item) {
        if (!item || !Number.isFinite(item.x)) return false;
        const bars = getMetrics()?.[item.page]?.bxs?.[item.systemIndex];
        if (!Array.isArray(bars) || bars.length < 3) return false;
        const tol = Math.max(4, (item.spatium || 8) * 0.5);
        for (let i = 1; i < bars.length - 1; i++) {
            if (Math.abs(Math.abs(bars[i]) - item.x) <= tol) return true;
        }
        return false;
    }

    function buildActionButtons(item) {
        actionsEl.innerHTML = '';
        const leftGroup = document.createElement('div');
        leftGroup.className = 'er-action-group';
        const rightGroup = document.createElement('div');
        rightGroup.className = 'er-action-group';

        function makeBtn(label, kbd, cls, handler, disabled) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'er-btn' + (cls ? ' ' + cls : '');
            btn.disabled = !!disabled;
            btn.innerHTML = `${label}${kbd ? ` <span class="er-kbd">${kbd}</span>` : ''}`;
            btn.addEventListener('click', handler);
            return btn;
        }

        if (item) {
            if (state.restMarkMode && state.restMarkSpan && REST_MARK_KINDS.has(item.kind)) {
                const form = document.createElement('form');
                form.className = 'er-mmr-form';
                const numInput = document.createElement('input');
                numInput.type = 'number';
                numInput.min = '1';
                numInput.max = '299';
                numInput.className = 'er-mmr-input';
                numInput.placeholder = 'Bars';
                numInput.setAttribute('aria-label', 'Multimeasure rest bar count');
                if (state.restMarkSpan.currentCount >= 2) numInput.value = String(state.restMarkSpan.currentCount);
                const applyBtn = document.createElement('button');
                applyBtn.type = 'submit';
                applyBtn.className = 'er-btn er-btn-primary';
                applyBtn.textContent = 'Set rest';
                form.append(numInput, applyBtn);
                form.addEventListener('submit', ev => {
                    ev.preventDefault();
                    actApplyManualRestCount(numInput.value);
                });
                leftGroup.append(
                    form,
                    makeBtn('Cancel', 'Esc', '', () => toggleRestMarkMode(false))
                );
                setTimeout(() => { numInput.focus(); numInput.select(); }, 25);
            } else if (state.pinnedItem) {
                if (item.kind === 'borderline_reject' && !hasLiveBarNearItem(item)) {
                    leftGroup.append(
                        makeBtn('Done / Next', 'A', 'er-btn-primary', actDismissNoLog),
                        makeBtn('Not a barline', 'X', 'er-btn-danger', () => actConfirm(true)),
                        makeBtn('Add barline', '', 'er-btn-secondary', actAddCandidate)
                    );
                } else if (item.kind === 'low_accept' && hasLiveBarNearItem(item)) {
                    leftGroup.append(
                        makeBtn('Keep barline', 'A', 'er-btn-primary', () => actConfirm(true)),
                        makeBtn('Remove barline', 'X', 'er-btn-danger', actRemoveBarline),
                        makeBtn('Done / Next', 'D', '', actDismissNoLog)
                    );
                } else {
                    leftGroup.append(
                        makeBtn('Done / Next', 'A', 'er-btn-primary', actConfirm)
                    );
                }
            } else if (item.kind === 'fullscore_system_check') {
                const activeMetrics = getMetrics();
                const activePage = activeMetrics?.[item.page];
                const activeSys = activePage?.cxs?.[item.systemIndex];
                const reason = item.uncertainReason || activeSys?.autoFullScore?.uncertainReason || '';
                const canMergeAbove = item.systemIndex > 0 && !!activePage?.cxs?.[item.systemIndex - 1];
                const canMergeBelow = !!activePage?.cxs?.[item.systemIndex + 1];
                leftGroup.append(
                    makeBtn('System looks right', 'A', 'er-btn-primary', actConfirm)
                );
                if (reason === 'top_break' && canMergeAbove) {
                    leftGroup.append(
                        makeBtn('Merge with system above', 'X', 'er-btn-danger', () => actMergeFullScoreWithAdjacent(-1), splitDivisiBusy)
                    );
                } else if (reason === 'bottom_break' && canMergeBelow) {
                    leftGroup.append(
                        makeBtn('Merge with system below', 'X', 'er-btn-danger', () => actMergeFullScoreWithAdjacent(1), splitDivisiBusy)
                    );
                }
                leftGroup.append(
                    makeBtn('Not a system (delete)', '', '', actDeleteFalseSystem, splitDivisiBusy)
                );
            } else if (item.kind === 'gap_staff') {
                leftGroup.append(
                    makeBtn('Looks good', 'A', 'er-btn-primary', actConfirm),
                    makeBtn('Not a staff (delete)', 'X', 'er-btn-danger', actDeleteFalseSystem, splitDivisiBusy)
                );
            } else if (item.kind === 'divisi_pair_check') {
                leftGroup.append(
                    makeBtn('Keep as divisi', 'A', 'er-btn-primary', actConfirm),
                    makeBtn('Not a divisi (split)', 'U', 'er-btn-danger', actSplitNotDivisi, splitDivisiBusy)
                );
            } else if (item.kind === 'low_accept') {
                const activeBars = getMetrics()?.[item.page]?.bxs?.[item.systemIndex];
                const isFirstInterior = Array.isArray(activeBars) && activeBars.length > 2 && activeBars[0] > 0 &&
                    Math.abs(item.x - Math.abs(activeBars[1])) <= Math.max(4, item.spatium * 0.5);
                leftGroup.append(
                    makeBtn('Keep barline', 'A', 'er-btn-primary', actConfirm),
                    makeBtn('Remove barline', 'X', 'er-btn-danger', actRemoveBarline),
                    makeBtn('Dismiss (no log)', 'D', '', actDismissNoLog)
                );
                if (isFirstInterior) {
                    leftGroup.append(
                        makeBtn('Remove start barline', 'L', 'er-btn-secondary', actRemoveStartBarline)
                    );
                }
            } else if (item.kind === 'borderline_reject') {
                leftGroup.append(
                    makeBtn('Add barline', 'A', 'er-btn-primary', actAddCandidate),
                    makeBtn('Ignore', 'X', '', actConfirm),
                    makeBtn('Dismiss (no log)', 'D', '', actDismissNoLog)
                );
            } else if (item.kind === 'nms_conflict') {
                leftGroup.append(
                    makeBtn('Keep current', 'A', 'er-btn-primary', actConfirm),
                    makeBtn('Swap to pink', 'S', 'er-btn-secondary', actSwapBarline),
                    makeBtn('Keep both', 'B', '', actAddCandidate),
                    makeBtn('Remove current', 'X', 'er-btn-danger', actRemoveBarline)
                );
            } else if (item.kind === 'narrow_measure') {
                const activeBars = getMetrics()?.[item.page]?.bxs?.[item.systemIndex];
                const canRemoveStart = Array.isArray(activeBars) && activeBars.length > 2 && activeBars[0] > 0 &&
                    Math.abs(item.x0 - Math.abs(activeBars[0])) <= 1;
                leftGroup.append(
                    makeBtn('Keep', 'A', 'er-btn-primary', actConfirm),
                    makeBtn('Remove interior barline', 'X', 'er-btn-danger', actRemoveBarline, !Number.isFinite(item.removableX))
                );
                if (canRemoveStart) {
                    leftGroup.append(
                        makeBtn('Remove start barline', 'L', 'er-btn-secondary', actRemoveStartBarline)
                    );
                }
            } else if (MMR_KINDS.has(item.kind)) {
                if (item.kind === 'mmr_verify') {
                    leftGroup.append(
                        makeBtn(`Keep ${item.mmrCurrentCount}`, 'A', 'er-btn-primary', actConfirm),
                        makeBtn('Not a rest (1)', 'X', 'er-btn-danger', () => actSetRestCount(1))
                    );
                } else if (item.kind === 'mmr_suggest') {
                    leftGroup.append(
                        makeBtn(`Apply ${item.mmrCount}`, 'A', 'er-btn-primary', () => actSetRestCount(item.mmrCount)),
                        makeBtn('Ignore (1)', 'X', '', actConfirm)
                    );
                } else {
                    leftGroup.append(
                        makeBtn('Skip / 1 bar', 'X', '', actConfirm)
                    );
                }
                if (item.mmrAltMatchesRef && item.mmrAltCount >= 2) {
                    leftGroup.append(
                        makeBtn(`Use ${item.mmrAltCount} (matches ref!)`, '', 'er-btn-secondary', () => actSetRestCount(item.mmrAltCount))
                    );
                }
                const form = document.createElement('form');
                form.className = 'er-mmr-form';
                const numInput = document.createElement('input');
                numInput.type = 'number';
                numInput.min = '1';
                numInput.max = '299';
                numInput.className = 'er-mmr-input';
                numInput.placeholder = 'Bars';
                numInput.setAttribute('aria-label', 'Multimeasure rest bar count');
                if (item.mmrCount >= 2) numInput.value = String(item.mmrCount);
                const applyBtn = document.createElement('button');
                applyBtn.type = 'submit';
                applyBtn.className = 'er-btn' + (item.kind === 'mmr_tacet' ? ' er-btn-primary' : '');
                applyBtn.textContent = 'Set bars';
                form.append(numInput, applyBtn);
                form.addEventListener('submit', ev => {
                    ev.preventDefault();
                    actSetRestCount(numInput.value);
                });
                leftGroup.append(form);
                if (item.kind === 'mmr_tacet' && !state.missedOnly) {
                    setTimeout(() => { numInput.focus(); numInput.select(); }, 30);
                }
            } else if (item.kind === 'trimmed_end') {
                const activeMetrics = getMetrics();
                const activeSys = activeMetrics?.[item.page]?.cxs?.[item.systemIndex];
                const activeBars = activeMetrics?.[item.page]?.bxs?.[item.systemIndex];
                const canRemoveEnd = Array.isArray(activeBars) && activeBars.length > 2 && activeBars[activeBars.length - 1] > 0;
                const canRestoreEdge = Number.isFinite(activeSys?.xs?.x2) && Array.isArray(activeBars) && activeBars.length >= 2 &&
                    (activeSys.xs.x2 - Math.abs(activeBars[activeBars.length - 1])) > 2;
                leftGroup.append(
                    makeBtn('Looks good', 'A', 'er-btn-primary', actConfirm),
                    makeBtn('Remove end barline', 'X', 'er-btn-danger', actRemoveEndBarline, !canRemoveEnd)
                );
                if (canRestoreEdge) {
                    leftGroup.append(
                        makeBtn('Restore staff edge', 'R', 'er-btn-secondary', actRestoreEndBarline)
                    );
                }
            } else {
                leftGroup.append(
                    makeBtn('Looks good', 'A', 'er-btn-primary', actConfirm)
                );
            }
            if (!state.pinnedItem && item.kind !== 'divisi_pair_check') {
                const activeMetrics = getMetrics();
                const activeSys = activeMetrics?.[item.page]?.cxs?.[item.systemIndex];
                if (isSplittableAutoDivisi(activeSys)) {
                    leftGroup.append(makeBtn('Not a divisi', 'U', 'er-btn-secondary', actSplitNotDivisi, splitDivisiBusy));
                } else if (isSplittableAutoFullScore(activeSys)) {
                    const gaps = getSplitGapsForSystem(activeSys, activeMetrics?.[0] || 2000);
                    const hasSuggested = gaps.some(g => g.suggested);
                    const isInternalCheck = item.kind === 'fullscore_system_check' &&
                        (item.uncertainReason === 'internal_link' || activeSys?.autoFullScore?.uncertainReason === 'internal_link');
                    if ((state.fullScoreSplitMode || isInternalCheck) && hasSuggested) {
                        leftGroup.append(makeBtn(
                            'Split at dashed gap & recalculate',
                            isInternalCheck ? 'X' : 'S',
                            isInternalCheck ? 'er-btn-danger' : 'er-btn-secondary',
                            actSplitFullScoreAtSuggestedGap,
                            splitDivisiBusy
                        ));
                    }
                    leftGroup.append(makeBtn(
                        state.fullScoreSplitMode ? 'Cancel split' : (isInternalCheck ? 'Pick split gap' : 'Split systems'),
                        'U',
                        state.fullScoreSplitMode ? 'er-btn-danger' : (isInternalCheck ? '' : 'er-btn-secondary'),
                        () => toggleFullScoreSplitMode(),
                        splitDivisiBusy
                    ));
                }
            }
            if (!state.restMarkMode && REST_MARK_KINDS.has(item.kind)) {
                leftGroup.append(makeBtn('Set rest', 'M', 'er-btn-secondary', () => toggleRestMarkMode(true)));
            }
            leftGroup.append(makeBtn('Open on page', 'O', '', actOpenOnPage));
        }

        rightGroup.append(
            makeBtn('Undo', 'Z', '', actUndo, state.undoStack.length === 0),
            makeBtn(state.hideOverlays ? 'Show lines' : 'Hide lines', 'H', '', () => {
                state.hideOverlays = !state.hideOverlays;
                renderDialog();
            }, !item),
            makeBtn('Prev', '←', '', () => actStep(-1), state.queue.length < 2),
            makeBtn('Skip', '→', '', () => actStep(1), state.queue.length < 2)
        );
        actionsEl.append(leftGroup, rightGroup);
    }

    function renderTypeBar(activeItem) {
        if (!typeBarEl) return;
        const total = state.queue.length;
        if (!total) {
            typeBarEl.hidden = true;
            typeBarEl.innerHTML = '';
            return;
        }
        const groups = [];
        const byKind = new Map();
        for (let i = 0; i < total; i++) {
            const k = state.queue[i].kind;
            let entry = byKind.get(k);
            if (!entry) {
                entry = { kind: k, firstIndex: i, count: 0 };
                byKind.set(k, entry);
                groups.push(entry);
            }
            entry.count++;
        }
        // In non-type sort modes, display pills in stable KIND_ORDER
        if (state.sort !== 'type') {
            groups.sort((a, b) => (KIND_ORDER[a.kind] ?? 99) - (KIND_ORDER[b.kind] ?? 99));
        }
        typeBarEl.hidden = false;
        typeBarEl.innerHTML = '';
        for (const g of groups) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'er-type-pill' + (activeItem && activeItem.kind === g.kind ? ' is-active' : '');
            btn.dataset.kind = g.kind;
            if (activeItem && activeItem.kind === g.kind) {
                btn.setAttribute('aria-current', 'true');
            }
            const labelSpan = document.createElement('span');
            labelSpan.textContent = state.missedOnly && g.kind === 'mmr_tacet'
                ? 'Possible rests' : state.missedOnly && g.kind === 'trimmed_end' ? 'Short endings' : KIND_GROUP_LABELS[g.kind] || g.kind;
            const countSpan = document.createElement('span');
            countSpan.className = 'er-type-pill-count';
            countSpan.textContent = String(g.count);
            btn.append(labelSpan, countSpan);
            btn.addEventListener('click', () => {
                state.pinnedItem = null;
                state.index = g.firstIndex;
                btn.blur();
                renderDialog();
                dialog?.focus?.();
            });
            typeBarEl.appendChild(btn);
        }
    }

    function renderDialog() {
        if (!dialog || !state.open) return;
        const metrics = getMetrics();
        const hasSignals = hasReviewSignals(metrics);
        missedButton.textContent = state.missedOnly ? 'Back to exceptions' : 'Find missed measures';
        missedButton.hidden = metrics?.slice(1).some(page => page?.cxs?.some(sys => sys?.autoFullScore)) && !state.missedOnly;
        missedButton.disabled = state.fullScoreSplitMode;
        presetSelect.disabled = state.missedOnly;
        if (state.fullScoreSplitMode) {
            noticeEl.hidden = false;
            noticeEl.textContent = 'Split mode: click any purple horizontal gap between the two merged systems (or press S to split at the dashed gap) — barlines for both halves will recalculate automatically. Press U or Esc to cancel.';
        } else if (state.restMarkMode) {
            noticeEl.hidden = false;
            noticeEl.textContent = 'Set multimeasure rest: click any measure on the strip to move the teal highlight, then type the printed bar count and press Enter. Press Esc to cancel.';
        } else if (state.statusNotice) {
            noticeEl.hidden = false;
            noticeEl.textContent = state.statusNotice;
        } else if (state.missedOnly) {
            noticeEl.hidden = false;
            const delta = getReferenceCountDelta();
            const countNote = delta ? `Current part has ${Math.abs(delta)} ${delta > 0 ? 'more' : 'fewer'} measures than the reference. ` : '';
            noticeEl.textContent = countNote + 'Check possible missed rests, barlines and short endings. Only confirmed edits change the part. Older drafts need a fresh detection run for new hints.';
        } else {
            noticeEl.hidden = hasSignals;
            if (!hasSignals) {
                noticeEl.textContent = 'No CNN confidence scores are saved on this draft yet — showing structural anomalies only. Click Rerun detection to include borderline CNN barline scores.';
            }
        }

        const item = getActiveItem();
        const total = state.queue.length;
        renderTypeBar(item);
        if (state.pinnedItem) {
            progressPill.textContent = total ? `Edited · ${total} remaining` : 'Edited · press A to finish';
        } else if (!total) {
            progressPill.textContent = state.missedOnly ? 'No more hints' : 'All clear';
        } else if (state.sort === 'type' && item) {
            let groupPos = 0, groupTotal = 0;
            for (let i = 0; i < total; i++) {
                if (state.queue[i].kind === item.kind) {
                    groupTotal++;
                    if (i <= state.index) groupPos = groupTotal;
                }
            }
            progressPill.textContent = groupTotal < total
                ? `${groupPos} of ${groupTotal} in group · ${total} left`
                : `${state.index + 1} of ${total} remaining`;
        } else {
            progressPill.textContent = `${state.index + 1} of ${total} remaining`;
        }

        if (!item) {
            const canWiden = !state.missedOnly && state.preset !== 'thorough' && hasSignals;
            bodyEl.innerHTML = '';
            const empty = document.createElement('div');
            empty.className = 'er-empty';
            empty.innerHTML = `
                <h3>${state.missedOnly ? 'No more likely misses' : 'No remaining exceptions (' + PRESETS[state.preset].label + ')'}</h3>
                <p>${state.missedOnly ? 'These checks can still miss errors. Compare counts or check playback if needed.' : 'All flagged items at this sensitivity have been reviewed.'}</p>
                <div class="er-summary-stats">
                    <span>Confirmed: ${state.stats.confirmed}</span>
                    <span>Added: ${state.stats.added}</span>
                    <span>Removed: ${state.stats.removed}</span>
                    ${state.stats.swapped ? `<span>Swapped: ${state.stats.swapped}</span>` : ''}
                    <span>Hard cases logged: ${countHardCases(metrics)}</span>
                </div>
            `;
            const btnRow = document.createElement('div');
            btnRow.className = 'er-action-group';
            const refDelta = !state.missedOnly ? getReferenceCountDelta() : null;
            const missedFallback = !state.missedOnly && refDelta
                ? buildExceptionQueue(metrics, { missedOnly: true, dismissed: state.dismissed, sort: state.sort, referenceDelta: refDelta })
                : [];
            if (missedFallback.length > 0) {
                const missedFallbackBtn = document.createElement('button');
                missedFallbackBtn.type = 'button';
                missedFallbackBtn.className = 'er-btn er-btn-primary';
                missedFallbackBtn.textContent = `Count off by ${Math.abs(refDelta)} · Check ${missedFallback.length} missed-rest hint${missedFallback.length === 1 ? '' : 's'}`;
                missedFallbackBtn.addEventListener('click', () => {
                    state.missedOnly = true;
                    state.pinnedItem = null;
                    state.index = 0;
                    clearTransientModes();
                    recomputeQueue(false, true);
                    renderDialog();
                    dialog.focus();
                });
                btnRow.appendChild(missedFallbackBtn);
            }
            if (canWiden) {
                const widenBtn = document.createElement('button');
                widenBtn.type = 'button';
                widenBtn.className = 'er-btn';
                widenBtn.textContent = 'Switch to Thorough sensitivity';
                widenBtn.addEventListener('click', () => {
                    state.preset = 'thorough';
                    presetSelect.value = 'thorough';
                    recomputeQueue(false, true);
                    renderDialog();
                    updateTriggerButton();
                });
                btnRow.appendChild(widenBtn);
            }
            if (!state.missedOnly && state.dismissed.size > 0) {
                const resetBtn = document.createElement('button');
                resetBtn.type = 'button';
                resetBtn.className = 'er-btn';
                resetBtn.textContent = 'Re-review dismissed items';
                resetBtn.addEventListener('click', () => {
                    state.dismissed.clear();
                    clearDismissedIds(state.documentKey);
                    recomputeQueue(false, true);
                    renderDialog();
                    updateTriggerButton();
                });
                btnRow.appendChild(resetBtn);
            }
            const doneBtn = document.createElement('button');
            doneBtn.type = 'button';
            doneBtn.className = 'er-btn er-btn-primary';
            doneBtn.textContent = 'Close';
            doneBtn.addEventListener('click', closeDialog);
            btnRow.appendChild(doneBtn);
            empty.appendChild(btnRow);
            bodyEl.appendChild(empty);
            buildActionButtons(null);
            return;
        }

        // Ensure card skeleton exists inside bodyEl
        if (!bodyEl.contains(stripCanvas)) {
            bodyEl.innerHTML = '';
            const metaRow = document.createElement('div');
            metaRow.className = 'er-meta-row';
            const badgeGroup = document.createElement('div');
            badgeGroup.className = 'er-badge-group';
            badgeGroup.append(metaBadge, metaLoc);
            metaRow.append(badgeGroup);
            const frame = document.createElement('div');
            frame.className = 'er-canvas-frame';
            frame.append(stripCanvas, loadingEl);
            bodyEl.append(metaRow, metaDetail, frame, canvasHint);
        }

        metaBadge.dataset.kind = item.kind;
        metaBadge.textContent = item.label;
        metaLoc.textContent = `Page ${item.page} · System ${item.systemIndex + 1}`;
        metaDetail.textContent = item.detail;
        const hcNote = CLOSENESS_KINDS.has(item.kind)
            ? 'Closeness check (not logged as a CNN hard case).'
            : (MMR_KINDS.has(item.kind)
                ? 'Dashed teal = virtual rest splits. Type a number or use A/X to adjust.'
                : (item.kind === 'trimmed_end'
                    ? 'Press X (or click the amber end barline) to remove it and log as no end-of-line barline.'
                    : (item.kind === 'low_accept' || item.kind === 'borderline_reject'
                        ? (shouldLogConfirmHardCase(item)
                            ? `Decision logged as a CNN hard case (${countHardCases(metrics)} saved).`
                            : `Only removals logged as CNN hard cases (${countHardCases(metrics)} saved).`)
                        : 'Click directly on the staff strip to toggle a barline at any position.')));
        const isTallScoreCard = isFullScoreCnnSystem(metrics?.[item.page]?.cxs?.[item.systemIndex], metrics?.[item.page]?.reviewSignals?.[item.systemIndex]);
        const scrollNote = isTallScoreCard && !state.restMarkMode && !MMR_KINDS.has(item.kind)
            ? 'Scroll preview (wheel or ↑/↓) to inspect all staves · ' : '';
        canvasHint.innerHTML = `<span>${scrollNote}${hcNote}</span><span>Blue = existing · Amber = flagged barline · Pink = candidate</span>`;
        buildActionButtons(item);
        renderCurrentCardCanvas(item);
    }

    function openDialog() {
        if (!isMetricsReady()) return;
        ensureDialog();
        recomputeQueue(false, true);
        state.open = true;
        if (typeof dialog.showModal === 'function') {
            if (!dialog.open) dialog.showModal();
        } else {
            dialog.setAttribute('open', '');
        }
        renderDialog();
        updateTriggerButton();
        // Focus the dialog itself instead of the Sensitivity <select> so A/X/Z/arrows work immediately.
        if (typeof dialog.focus === 'function') dialog.focus();
    }

    function closeDialog() {
        state.open = false;
        state.missedOnly = false;
        state.pinnedItem = null;
        clearTransientModes();
        clearPageCache();
        disposeCanvas(stripCanvas);
        if (dialog?.open) {
            if (typeof dialog.close === 'function') dialog.close();
            else dialog.removeAttribute('open');
        }
        updateTriggerButton();
    }

    function ensureDialog() {
        if (dialog) return;
        dialog = document.createElement('dialog');
        dialog.id = 'exception-review-dialog';
        dialog.tabIndex = -1;
        dialog.setAttribute('aria-labelledby', 'er-dialog-title');

        const header = document.createElement('div');
        header.className = 'er-header';
        const titleGroup = document.createElement('div');
        titleGroup.className = 'er-title-group';
        const title = document.createElement('h2');
        title.id = 'er-dialog-title';
        title.className = 'er-title';
        title.textContent = 'Exception Review';
        progressPill = document.createElement('span');
        progressPill.className = 'er-progress-pill';
        titleGroup.append(title, progressPill);

        const controls = document.createElement('div');
        controls.className = 'er-controls';

        const presetLabel = document.createElement('label');
        presetLabel.textContent = 'Sensitivity';
        presetSelect = document.createElement('select');
        presetSelect.id = 'er-preset-select';
        Object.keys(PRESETS).forEach(key => {
            const opt = document.createElement('option');
            opt.value = key;
            opt.textContent = PRESETS[key].label;
            presetSelect.appendChild(opt);
        });
        presetSelect.value = state.preset;
        presetSelect.addEventListener('change', () => {
            state.preset = presetSelect.value;
            state.pinnedItem = null;
            presetSelect.blur();
            recomputeQueue(false, true);
            renderDialog();
            updateTriggerButton();
            dialog?.focus?.();
        });
        presetLabel.appendChild(presetSelect);

        const sortLabel = document.createElement('label');
        sortLabel.textContent = 'Order';
        sortSelect = document.createElement('select');
        sortSelect.id = 'er-sort-select';
        [['type', 'Grouped by type'], ['page', 'Page order'], ['risk', 'Highest risk']].forEach(([val, text]) => {
            const opt = document.createElement('option');
            opt.value = val;
            opt.textContent = text;
            sortSelect.appendChild(opt);
        });
        sortSelect.value = state.sort;
        sortSelect.addEventListener('change', () => {
            state.sort = sortSelect.value;
            state.pinnedItem = null;
            sortSelect.blur();
            recomputeQueue(true);
            renderDialog();
            dialog?.focus?.();
        });
        sortLabel.appendChild(sortSelect);

        const closeBtn = document.createElement('button');
        closeBtn.type = 'button';
        closeBtn.className = 'er-close-btn';
        closeBtn.setAttribute('aria-label', 'Close exception review');
        closeBtn.innerHTML = '&times;';
        closeBtn.addEventListener('click', closeDialog);

        missedButton = document.createElement('button');
        missedButton.type = 'button';
        missedButton.className = 'er-btn';
        missedButton.id = 'er-find-missed';
        missedButton.addEventListener('click', () => {
            if (splitDivisiBusy) return;
            state.missedOnly = !state.missedOnly;
            state.pinnedItem = null;
            state.index = 0;
            clearTransientModes();
            recomputeQueue(false, true);
            renderDialog();
            dialog.focus();
        });
        controls.append(missedButton, presetLabel, sortLabel, closeBtn);
        header.append(titleGroup, controls);

        typeBarEl = document.createElement('div');
        typeBarEl.id = 'er-type-bar';
        typeBarEl.className = 'er-type-bar';
        typeBarEl.hidden = true;

        noticeEl = document.createElement('div');
        noticeEl.className = 'er-notice';
        noticeEl.hidden = true;

        bodyEl = document.createElement('div');
        bodyEl.className = 'er-body';

        metaBadge = document.createElement('span');
        metaBadge.className = 'er-kind-badge';
        metaLoc = document.createElement('span');
        metaLoc.className = 'er-location';
        metaDetail = document.createElement('p');
        metaDetail.className = 'er-detail-text';

        stripCanvas = document.createElement('canvas');
        stripCanvas.id = 'er-strip-canvas';
        stripCanvas.addEventListener('click', handleStripClick);
        stripCanvas.addEventListener('mousemove', event => {
            if (!state.fullScoreSplitMode || !state.lastCropInfo) return;
            const rect = stripCanvas.getBoundingClientRect();
            if (!(rect.height > 0)) return;
            const canvasY = (event.clientY - rect.top) * (stripCanvas.height / rect.height);
            const metricY = state.lastCropInfo.sy + canvasY / state.lastCropInfo.destScale;
            const metrics = getMetrics();
            const sys = metrics?.[state.lastCropInfo.item.page]?.cxs?.[state.lastCropInfo.item.systemIndex];
            const gapIdx = findNearestGapIndexAtY(sys, metrics?.[0] || 2000, metricY);
            if (gapIdx !== state.splitHoverGapIndex) {
                state.splitHoverGapIndex = gapIdx;
                redrawCurrentStripOverlays();
            }
        });
        stripCanvas.addEventListener('mouseleave', () => {
            if (!state.fullScoreSplitMode || state.splitHoverGapIndex === -1) return;
            state.splitHoverGapIndex = -1;
            redrawCurrentStripOverlays();
        });

        loadingEl = document.createElement('div');
        loadingEl.className = 'er-canvas-loading';
        loadingEl.textContent = 'Rendering staff strip…';
        loadingEl.hidden = true;

        canvasHint = document.createElement('div');
        canvasHint.className = 'er-canvas-hint';

        actionsEl = document.createElement('div');
        actionsEl.className = 'er-actions';

        dialog.append(header, typeBarEl, noticeEl, bodyEl, actionsEl);
        dialog.addEventListener('close', () => {
            state.open = false;
            state.missedOnly = false;
            clearPageCache();
            disposeCanvas(stripCanvas);
            updateTriggerButton();
        });
        document.body.appendChild(dialog);
    }

    function handleKeydown(event) {
        if (state.open && event.key === 'Escape') {
            event.preventDefault();
            event.stopImmediatePropagation();
            if (state.fullScoreSplitMode) {
                toggleFullScoreSplitMode(false);
                return;
            }
            if (state.restMarkMode) {
                toggleRestMarkMode(false);
                return;
            }
            closeDialog();
            return;
        }
        if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing || event.keyCode === 229) return;
        // Let X use the card's usual action while the rest count has focus.
        // Manual rest marking on a barline card shares this input.
        const restInputX = state.open && event.target?.classList?.contains('er-mmr-input') &&
            event.key.toLowerCase() === 'x' && MMR_KINDS.has(getActiveItem()?.kind);
        if (!restInputX && typeof isEditorKeyboardInput === 'function' && isEditorKeyboardInput(event)) return;

        if (!state.open) {
            if ((event.key === 'v' || event.key === 'V') && !window.opt$$module$synpdf?.synbox && isMetricsReady()) {
                event.preventDefault();
                event.stopImmediatePropagation();
                openDialog();
            }
            return;
        }

        // Modal is open: capture review shortcuts so main editor keys don't fire behind it
        const key = event.key;
        const lower = key.toLowerCase();
        const item = getActiveItem();

        if (lower === 'z') {
            event.preventDefault();
            event.stopImmediatePropagation();
            actUndo();
            return;
        }
        if (!item) return;

        if (lower === 'a' || key === 'Enter') {
            event.preventDefault();
            event.stopImmediatePropagation();
            if (state.pinnedItem && item.kind === 'low_accept' && hasLiveBarNearItem(item)) actConfirm(true);
            else if (state.pinnedItem && item.kind === 'borderline_reject' && !hasLiveBarNearItem(item)) actDismissNoLog();
            else if (!state.pinnedItem && item.kind === 'borderline_reject') actAddCandidate();
            else if (!state.pinnedItem && item.kind === 'mmr_suggest') actSetRestCount(item.mmrCount);
            else if (item.kind !== 'mmr_tacet') actConfirm();
        } else if (lower === 'x' || key === 'Backspace') {
            event.preventDefault();
            event.stopImmediatePropagation();
            if (lower === 'x' && event.repeat) return;
            if (state.pinnedItem && item.kind === 'borderline_reject' && !hasLiveBarNearItem(item)) actConfirm(true);
            else if (state.pinnedItem && item.kind === 'low_accept' && hasLiveBarNearItem(item)) actRemoveBarline();
            else if (item.kind === 'divisi_pair_check') actSplitNotDivisi();
            else if (item.kind === 'fullscore_system_check') {
                const activeMetrics = getMetrics();
                const activePage = activeMetrics?.[item.page];
                const activeSys = activePage?.cxs?.[item.systemIndex];
                const reason = item.uncertainReason || activeSys?.autoFullScore?.uncertainReason || '';
                if (reason === 'top_break' && item.systemIndex > 0 && activePage?.cxs?.[item.systemIndex - 1]) {
                    actMergeFullScoreWithAdjacent(-1);
                } else if (reason === 'bottom_break' && activePage?.cxs?.[item.systemIndex + 1]) {
                    actMergeFullScoreWithAdjacent(1);
                } else if (reason === 'internal_link' && isSplittableAutoFullScore(activeSys)) {
                    actSplitFullScoreAtSuggestedGap();
                } else {
                    actDeleteFalseSystem();
                }
            }
            else if (item.kind === 'gap_staff') actDeleteFalseSystem();
            else if (item.kind === 'borderline_reject' || item.kind === 'mmr_suggest' || item.kind === 'mmr_tacet') actConfirm();
            else if (item.kind === 'mmr_verify') actSetRestCount(1);
            else if (item.kind === 'trimmed_end') actRemoveEndBarline();
            else if (item.kind === 'low_accept' || item.kind === 'nms_conflict' || item.kind === 'narrow_measure') actRemoveBarline();
            else actConfirm();
        } else if (lower === 'l' && (item.kind === 'narrow_measure' || item.kind === 'low_accept')) {
            const activeBars = getMetrics()?.[item.page]?.bxs?.[item.systemIndex];
            const canTrimStart = Array.isArray(activeBars) && activeBars.length > 2 && activeBars[0] > 0 && (
                (item.kind === 'narrow_measure' && Math.abs(item.x0 - Math.abs(activeBars[0])) <= 1) ||
                (item.kind === 'low_accept' && Math.abs(item.x - Math.abs(activeBars[1])) <= Math.max(4, item.spatium * 0.5))
            );
            if (canTrimStart) {
                event.preventDefault();
                event.stopImmediatePropagation();
                actRemoveStartBarline();
            }
        } else if (lower === 'm' && REST_MARK_KINDS.has(item.kind)) {
            event.preventDefault();
            event.stopImmediatePropagation();
            toggleRestMarkMode();
        } else if (lower === 'r' && item.kind === 'trimmed_end') {
            event.preventDefault();
            event.stopImmediatePropagation();
            actRestoreEndBarline();
        } else if (lower === 'u') {
            const activeMetrics = getMetrics();
            const activeSys = activeMetrics?.[item.page]?.cxs?.[item.systemIndex];
            if (isSplittableAutoDivisi(activeSys)) {
                event.preventDefault();
                event.stopImmediatePropagation();
                actSplitNotDivisi();
            } else if (isSplittableAutoFullScore(activeSys)) {
                event.preventDefault();
                event.stopImmediatePropagation();
                toggleFullScoreSplitMode();
            }
        } else if (/^[0-9]$/.test(key) && MMR_KINDS.has(item.kind)) {
            const numInput = dialog?.querySelector('.er-mmr-input');
            if (numInput) {
                event.preventDefault();
                event.stopImmediatePropagation();
                numInput.value = key;
                numInput.focus();
            }
        } else if (lower === 'd' && (item.kind === 'low_accept' || item.kind === 'borderline_reject')) {
            event.preventDefault();
            event.stopImmediatePropagation();
            actDismissNoLog();
        } else if (lower === 's' && item.kind === 'nms_conflict') {
            event.preventDefault();
            event.stopImmediatePropagation();
            actSwapBarline();
        } else if (lower === 's') {
            const activeMetrics = getMetrics();
            const activeSys = activeMetrics?.[item.page]?.cxs?.[item.systemIndex];
            const isInternalCheck = item.kind === 'fullscore_system_check' &&
                (item.uncertainReason === 'internal_link' || activeSys?.autoFullScore?.uncertainReason === 'internal_link');
            if ((state.fullScoreSplitMode || isInternalCheck) && isSplittableAutoFullScore(activeSys)) {
                event.preventDefault();
                event.stopImmediatePropagation();
                actSplitFullScoreAtSuggestedGap();
            }
        } else if (lower === 'b' && item.kind === 'nms_conflict') {
            event.preventDefault();
            event.stopImmediatePropagation();
            actAddCandidate();
        } else if (lower === 'o') {
            event.preventDefault();
            event.stopImmediatePropagation();
            actOpenOnPage();
        } else if (lower === 'h') {
            event.preventDefault();
            event.stopImmediatePropagation();
            state.hideOverlays = !state.hideOverlays;
            renderDialog();
        } else if (key === 'ArrowDown' || key === 'ArrowUp' || key === 'PageDown' || key === 'PageUp') {
            const frame = stripCanvas?.parentElement;
            if (frame && frame.classList?.contains('is-scrollable')) {
                event.preventDefault();
                event.stopImmediatePropagation();
                const delta = (key === 'PageDown' || key === 'PageUp') ? 360 : 140;
                const dir = (key === 'ArrowDown' || key === 'PageDown') ? 1 : -1;
                frame.scrollBy({ top: dir * delta, behavior: 'smooth' });
            }
        } else if (key === 'ArrowRight' || key === ' ') {
            event.preventDefault();
            event.stopImmediatePropagation();
            actStep(1);
        } else if (key === 'ArrowLeft') {
            event.preventDefault();
            event.stopImmediatePropagation();
            actStep(-1);
        } else if (key.length === 1) {
            // Keep background Edit Mode shortcuts from firing while modal is open
            event.stopImmediatePropagation();
        }
    }

    let scheduleTimer = null;
    function scheduleButtonRefresh() {
        clearTimeout(scheduleTimer);
        scheduleTimer = setTimeout(updateTriggerButton, 150);
    }

    window.SynpdfExceptionReview = {
        PRESETS,
        hasReviewSignals,
        solveCountConstrainedPosteriors,
        buildExceptionQueue,
        computeStripDisplayLayout,
        recordHardCaseInMetrics,
        open: openDialog,
        close: closeDialog,
        refresh: updateTriggerButton
    };

    document.addEventListener('DOMContentLoaded', function () {
        triggerBtn = document.getElementById('exception-review-btn');
        triggerBtn?.addEventListener('click', openDialog);
        document.addEventListener('keydown', handleKeydown, true);
        document.addEventListener('visibilitychange', reviewVisibilityChanged);

        const observer = new MutationObserver(scheduleButtonRefresh);
        const notation = document.getElementById('notation');
        if (notation) observer.observe(notation, { childList: true });
        const workspace = document.getElementById('pdf-workspace');
        if (workspace) observer.observe(workspace, { attributes: true, attributeFilter: ['aria-busy'] });
        const countPanel = document.getElementById('part-count-check');
        if (countPanel) observer.observe(countPanel, { childList: true, subtree: true, attributes: true });
        for (const id of ['wait', 'render', 'barline-detection-progress']) {
            const el = document.getElementById(id);
            if (el) observer.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ['style', 'aria-busy'] });
        }
        document.addEventListener('synpdf:part-jumps-changed', scheduleButtonRefresh);
        document.addEventListener('synpdf:part-count-updated', () => {
            if (!state.open) {
                scheduleButtonRefresh();
                return;
            }
            const prevIds = state.queue.map(it => it.id).join('|');
            recomputeQueue(true);
            const nextIds = state.queue.map(it => it.id).join('|');
            if (prevIds !== nextIds) {
                renderDialog();
            }
            updateTriggerButton();
        });
        document.addEventListener('synpdf:part-submitted', () => {
            state.dismissed.clear();
            clearDismissedIds(state.documentKey);
            state.undoStack = [];
            clearPageCache();
            scheduleButtonRefresh();
        });
        updateTriggerButton();
    });
})();
