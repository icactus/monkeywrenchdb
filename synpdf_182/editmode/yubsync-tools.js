// Copyright (C) 2024 Isaac Trapkus

async function fetchPartsForPiece(pieceId) {
    const url = `./get_parts.php?piece_id=${encodeURIComponent(pieceId)}`;
    const r = await fetch(url, { cache: 'no-store' });
    if (!r.ok) {
        const txt = await r.text();
        throw new Error(txt || `Failed to fetch parts (${r.status})`);
    }
    return r.json(); // [{part_id,label,...}]
}

function populateSyncPartDropdown(parts, pieceId) {
    const sel = document.getElementById('sync-part');
    if (!sel) return;

    // Clear + disable by default
    sel.innerHTML = '';
    sel.disabled = true;

    if (!Array.isArray(parts) || parts.length === 0) {
        const opt = document.createElement('option');
        opt.value = '';
        opt.textContent = 'No parts found';
        sel.appendChild(opt);
        return;
    }

    // Fill options
    parts.forEach(p => {
        const opt = document.createElement('option');
        opt.value = String(p.part_id);
        opt.textContent = p.label;
        sel.appendChild(opt);
    });

    // Restore last-used part for this piece, else default to first
    const key = `ys:lastPart:${pieceId}`;
    const last = localStorage.getItem(key);
    if (last && [...sel.options].some(o => o.value === last)) {
        sel.value = last;
    } else {
        sel.selectedIndex = 0;
    }

    sel.disabled = false;

    // Remember choice
    sel.addEventListener('change', () => {
        localStorage.setItem(key, sel.value);
    }, { once: true });
}

async function bootFromDB(pieceId, partId) {
    if (window.YubSyncLiveEdit?.active) throw new Error('Save or cancel score corrections before loading another score.');
    window.dispatchEvent?.(new CustomEvent('yubsync:before-score-load'));
    const url = `./get_metric_arr.php?piece_id=${encodeURIComponent(pieceId)}&part=${encodeURIComponent(partId)}`;
    const r = await fetch(url, { cache: 'no-store' });
    if (!r.ok) {
        const txt = await r.text();
        throw new Error(txt || `Failed to load metric_arr (${r.status})`);
    }
    const data = await r.json();
    if (window.YubSyncLiveEdit?.active) throw new Error('Save or cancel score corrections before loading another score.');
    window.resetSyncVideo$$module$synpdf();

    // Bind edits to the loaded row, never to dropdowns changed after loading.
    window.yubsyncMetricContext = {
        metricArrId: Number(data.metric_arr_id),
        pieceId: String(pieceId), partId: String(partId), pdfFile: data.pdf_file,
        metrics: data.metric_arr
    };

    // Set globals for synpdf boot:
    window.pdf_file$$module$synpdf = '../pdfs/' + data.pdf_file;      // e.g., "100-82.pdf"
    window.metric_arr$$module$synpdf = data.metric_arr;    // array
    window.adv_settings$$module$synpdf = data.adv_settings || {};
    window.times_arr$$module$synpdf = undefined;          // new sync
    window.offset_js$$module$synpdf = 0;
    // A database Load begins a fresh session; arm it after the PDF is rendered.
    window.opt$$module$synpdf.synbox = 1;
    window.opt$$module$synpdf.lastSynced = -1;
    window.opt$$module$synpdf.btime = 0;
    window.startSyncOnLoad$$module$synpdf = true;

    // Keep existing downstream code happy (add recording form expects this):
    window.scoreFnm$$module$synpdf = data.pdf_file;

    if (typeof window.msc_check_preload$$module$synpdf === 'function') {
        window.msc_check_preload$$module$synpdf();
    }
}

// Re-added function to load already synced recordings dropdown
let syncedRecordingsData = []; // Global variable to store fetched recordings data
function loadAlreadySyncedRecordings(pieceId) {
    // Construct the URL to the get_recordings.php script with the piece_id parameter
    const getRecordingsUrl = `./get_recordings_already_synced.php?piece_id=${encodeURIComponent(pieceId)}`;

    fetch(getRecordingsUrl)
        .then(response => {
            if (!response.ok) {
                // If the response is not OK, throw an error to be caught below
                return response.text().then(text => {
                    throw new Error(text || `HTTP error! status: ${response.status}`);
                });
            }
            return response.json(); // Expecting JSON response
        })
        .then(data => {
            if (data.status === 'success') {
                syncedRecordingsData = data.data; // Store the fetched data
                populateRecordingsDropdown(syncedRecordingsData);
            } else {
                console.error('Error fetching recordings:', data.data);
                document.getElementById("err").textContent = `Error fetching recordings: ${data.data}`;
                syncedRecordingsData = []; // Clear data on error
                populateRecordingsDropdown(syncedRecordingsData); // Clear dropdown
            }
        })
        .catch(error => {
            console.error('Error fetching recordings:', error);
            document.getElementById("err").textContent = `Error fetching recordings: ${error.message}`;
            syncedRecordingsData = []; // Clear data on error
            populateRecordingsDropdown(syncedRecordingsData); // Clear dropdown
        });
}

// Global Set to store YouTube IDs - Keep this for the check in readMediaYub$$module$synpdf
const youtubeIds = new Set();

// Re-added function to decode HTML entities
function decodeHTMLEntities(text) {
    var parser = new DOMParser();
    var dom = parser.parseFromString('<!doctype html><body>' + text, 'text/html');
    return dom.body.textContent;
}

// Re-added function to populate the recordings dropdown
function populateRecordingsDropdown(recordings) {
    const dropdown = document.getElementById('recordingsAlready');

    // Clear existing options
    dropdown.options.length = 0;

    youtubeIds.clear(); // Ensure it's empty before adding new IDs

    // Add a default option
    const defaultOption = document.createElement('option');
    defaultOption.text = recordings.length === 0 ? 'No recordings available' : '-- Existing Recordings --';
    defaultOption.value = '';
    dropdown.add(defaultOption);

    recordings.forEach((recording, index) => {
        const option = document.createElement('option');
        // Decode HTML entities before setting the text
        const decodedConductor = decodeHTMLEntities(recording.conductor_name);
        const decodedEnsemble = decodeHTMLEntities(recording.ensemble_name);
        option.text = `${recording.year} - ${decodedConductor} (${decodedEnsemble})`;
        option.value = index; // Use index to easily access data later
        dropdown.add(option);
        youtubeIds.add(recording.youtube_id.trim()); // Add YouTube ID to the set
    });
}

document.addEventListener('DOMContentLoaded', function() {
    // Keep event listeners for navigation and timing check controls (if they were intended to be kept)
    // Based on the provided code where these were commented out, I will leave them commented.
    // If you intended to keep these, uncomment them here.
    // document.getElementById('goto-measure-form').addEventListener('submit', function(event) {
    //     event.preventDefault();
    //     return gotoMeasure();
    // });
    // document.getElementById('check-timing-btn').addEventListener('click', checkTiming);
    // document.getElementById('prev-timing-btn').addEventListener('click', prevTiming);
    // document.getElementById('refresh-btn').addEventListener('click', refreshMatches);

    // Save score corrections before posting the timings that refer to them.
    const form = document.getElementById('addnewrecordingform');
    const submitButton = form.querySelector('[type="submit"]');
    const submitStatus = document.getElementById('yubsync-submit-status');
    let submitting = false;
    form.addEventListener('submit', async function(event) {
        event.preventDefault();
        // The standalone tutorial never enters the recording/geometry save path.
        if (window.YubSyncTutorial) {
            await window.YubSyncTutorial.submit();
            return;
        }
        if (submitting) return;
        submitting = true;
        submitButton.disabled = true;
        submitButton.value = 'Submitting…';
        form.setAttribute('aria-busy', 'true');
        submitStatus.textContent = 'Preparing recording…';
        console.info('[YubSync] Recording submission started.');
        window.YubSyncProgress?.save();
        try {
            const youtubeId = opt$$module$synpdf.yubvid;
            if (!youtubeId || !/^[A-Za-z0-9_-]{11}$/.test(youtubeId)) {
                throw new Error('Load a YouTube video before submitting.');
            }
            const pieceId = window.yubsyncMetricContext?.pieceId;
            if (!pieceId || !/^\d+$/.test(pieceId)) throw new Error('Load a score before submitting.');
            if (lastSynced$$module$synpdf < 0 || !deTijden$$module$synpdf.length) {
                throw new Error('Record measure timings before submitting.');
            }
            if (!window.YubSyncGuidance?.canSubmit()) {
                throw new Error('Finish syncing first. Press B a few seconds after the final cutoff to complete the piece.');
            }
            if (window.YubSyncLiveEdit?.active) {
                submitStatus.textContent = 'Saving score corrections…';
                if (!await window.YubSyncLiveEdit.prepareSubmission()) {
                    throw new Error('Score corrections could not be saved. Check your connection and try Submit again.');
                }
            }
            document.getElementById('times_arr_data').value = JSON.stringify(deTijden$$module$synpdf);
            document.getElementById('youtube_id').value = youtubeId;
            document.getElementById('offset_js').value = offset$$module$synpdf;
            document.getElementById('piece_id').value = pieceId;
            const formData = new FormData(form);
            formData.append('action', 'add_recording');
            submitStatus.textContent = 'Submitting recording…';
            const response = await fetch('./dispatcher.php', {
                method: 'POST',
                headers: window.mwCsrfToken ? { 'X-CSRF-Token': window.mwCsrfToken } : {},
                body: formData
            });
            const result = (await response.text()).trim();
            if (!response.ok || result !== 'success') {
                console.error('[YubSync] Submission response:', response.status, result);
                throw new Error(response.redirected || /<(!doctype|html)/i.test(result)
                    ? 'Your login may have expired. Sign in again before retrying.'
                    : `Server did not confirm the recording was saved (${response.status}): ${result.slice(0, 300) || response.statusText}`);
            }
            console.info('[YubSync] Recording submitted successfully.');
            window.dispatchEvent(new CustomEvent('yubsync:submitted'));
            submitStatus.textContent = 'Recording submitted successfully.';
        } catch (error) {
            console.error('[YubSync] Recording submission failed:', error);
            const saved = window.YubSyncProgress?.save();
            submitStatus.textContent = `Submission failed: ${error.message} Your sync is preserved. ` +
                (saved ? 'Your timestamps are saved in this browser. Load the same score and video to restore them.' :
                    'Automatic browser saving could not be confirmed. Keep this page open and try again.');
        } finally {
            submitting = false;
            submitButton.disabled = false;
            submitButton.value = 'Submit recording';
            form.setAttribute('aria-busy', 'false');
            window.YubSyncGuidance?.update();
        }
    });

    // Keep event listeners for loading piece
    const loadBtn = document.getElementById('loadBtn');
    const pieceSelect = document.getElementById('piece_id1');
    const partSelect = document.getElementById('sync-part');

    // When piece changes: fetch parts and fill #sync-part
    pieceSelect.addEventListener('change', async function() {
        const pieceId = pieceSelect.value.trim();
        populateRecordingsDropdown([]); syncedRecordingsData = [];

        if (!pieceId) {
            if (partSelect) {
                partSelect.innerHTML = '<option value=\"\">— choose a piece —</option>';
                partSelect.disabled = true;
            }
            return;
        }

        partSelect.disabled = true;
        partSelect.replaceChildren(new Option('Loading parts…', ''));
        try {
            const parts = await fetchPartsForPiece(pieceId);
            if (pieceSelect.value !== pieceId) return;
            populateSyncPartDropdown(parts, pieceId);
        } catch (err) {
            if (pieceSelect.value !== pieceId) return;
            console.error(err);
            if (partSelect) {
                partSelect.innerHTML = '<option value=\"\">(Error loading parts)</option>';
                partSelect.disabled = true;
            }
            document.getElementById('err')?.append?.(` ${err.message}`);
        }
    });

    // Load button kicks off bootFromDB (not the old js-file path)
    loadBtn.addEventListener('click', async function() {
        const pieceId = pieceSelect.value.trim();
        const partId = partSelect?.value?.trim();

        if (!pieceId) { alert('Please select a piece.'); return; }
        if (!partId) { alert('Please select a part.'); return; }

        try {
            await bootFromDB(pieceId, partId);
            // Now load already-synced recordings for this piece, same as before:
            loadAlreadySyncedRecordings(pieceId); // you already have this function
        } catch (err) {
            console.error('Error booting from DB:', err);
            window.YubSyncGuidance?.scoreReady();
            document.getElementById('err')?.append?.(` ${err.message}`);
            alert(`Error loading score: ${err.message}`);
        }
    });
});

// Keep event listener to stop propagation for text inputs
document.querySelectorAll('input[type="text"], textarea').forEach(function(input) {
    input.addEventListener('keydown', function(e) {
        e.stopPropagation();
    });
});


// Route wheel input to the score even after its canvases are rebuilt on resize.
// At the score's edges, let the browser continue scrolling the outer page.
function scrollSyncScore(event) {
    if (event.ctrlKey) {
        event.preventDefault();
        return;
    }
    const score = event.currentTarget;
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? score.clientHeight : 1;
    let dx = (event.deltaX || 0) * unit, dy = (event.deltaY || 0) * unit;
    if (event.shiftKey && !dx) { dx = dy; dy = 0; }
    const top = Math.max(0, Math.min(score.scrollHeight - score.clientHeight, score.scrollTop + dy));
    const left = Math.max(0, Math.min(score.scrollWidth - score.clientWidth, score.scrollLeft + dx));
    if (top === score.scrollTop && left === score.scrollLeft) return;
    event.preventDefault();
    score.scrollTo({ top, left, behavior: 'instant' });
}
document.getElementById('notation').addEventListener('wheel', scrollSyncScore, { passive: false });

// Keep line to hide database tools on page load (if you want it hidden by default)
//$('#database-menus').hide()

// Display-only zoom leaves the rendered canvases, geometry and sync session intact.
(function bindSyncViewZoom() {
    const notation = document.getElementById('notation');
    const decrease = document.getElementById('yubsync-zoom-out');
    const increase = document.getElementById('yubsync-zoom-in');
    const output = document.getElementById('yubsync-zoom-value');
    if (!notation || !decrease || !increase || !output) return;
    let scale = 1;
    function ready() { return !!window.YubSyncGuidance?.state().scoreReady; }
    function update() {
        const loaded = ready();
        decrease.disabled = !loaded || scale === 0.2;
        increase.disabled = !loaded || scale === 2;
    }
    function change(direction) {
        if (!ready()) return;
        const next = Math.max(0.2, Math.min(2, Math.round((scale + direction * 0.1) * 100) / 100));
        if (next === scale) return;
        const ratio = next / scale;
        const top = notation.scrollTop * ratio, left = notation.scrollLeft * ratio;
        const cursor = window.msc_wz$$module$synpdf;
        if (cursor) {
            cancelAnimationFrame(cursor.__stm_raf || 0);
            if (Number.isFinite(cursor.tmargin)) cursor.tmargin /= ratio;
        }
        scale = next;
        notation.style.setProperty('--yubsync-view-scale', scale);
        notation.scrollTo({ top, left, behavior: 'instant' });
        output.textContent = Math.round(scale * 100) + '%';
        update();
    }
    window.YubSyncViewZoom = { get scale() { return scale; }, change, update };
    decrease.addEventListener('click', () => change(-1));
    increase.addEventListener('click', () => change(1));
    update();
})();

// Keep guidance tied to recorded timings, never to generated preview timestamps.
(function bindYubSyncGuidance() {
    const byId = id => document.getElementById(id);
    const get = name => window[name + '$$module$synpdf'];
    const offset = byId('yubsync-offset-control');
    const timingStrip = byId('yubsync-timing-strip');
    const guide = byId('yubsync-guide');
    const completion = byId('yubsync-completion');
    const form = byId('addnewrecordingform');
    if (!offset || !guide || !completion || !form) return;
    const endHere = byId('yubsync-end-here');
    const resume = byId('yubsync-resume-sync');
    const showDetails = byId('yubsync-show-details');
    const submit = form.querySelector('[type="submit"]');
    let loadingScore = false, loadingVideo = false, submitted = false;
    const dismissedGuideStages = new Set();
    const hideTips = byId('yubsync-hide-tips');
    const showTips = byId('yubsync-show-tips');
    const tipsKey = 'yubsyncHideTips';
    let tipsHidden = false;
    try { tipsHidden = localStorage.getItem(tipsKey) === '1'; } catch (error) { /* Storage may be disabled. */ }
    if (hideTips) hideTips.checked = tipsHidden;
    if (showTips) showTips.checked = !tipsHidden;
    let completionDismissed = false;
    let context = null, video = null;

    function state() {
        const metric = window.yubsyncMetricContext;
        const times = get('deTijden') || [], boxes = get('deMaten') || [];
        const last = get('lastSynced');
        const scoreReady = !loadingScore && !!metric && metric.metrics === get('deMetriek') &&
            !!get('pdfDoc')?.numPages && !get('rendering') && !get('startSyncOnLoad') && boxes.length > 1;
        const videoReady = scoreReady && !loadingVideo && !!window.yubsyncLoadedVideoId &&
            window.yubsyncLoadedVideoId === get('opt')?.yubvid && !!get('yubchk');
        const recorded = videoReady && Number.isInteger(last) && last >= 0 && last < times.length;
        const complete = recorded && last > 0 && times[last]?.mix === boxes.length - 1;
        const current = times[get('detix')];
        return { scoreReady, videoReady, recorded, complete, last,
            endedHere: complete && !!times[last]?.end,
            canEndHere: recorded && !complete && !!get('opt')?.synbox && !!current &&
                get('detix') <= last && current.mix < boxes.length - 1,
            finishing: recorded && !complete && !!get('opt')?.synbox && times[last]?.mix === boxes.length - 2 };
    }
    function canSubmit() { return state().complete && !submitted; }
    function canResume(s) {
        return s.complete && !submitted && !window.YubSyncLiveEdit?.busy && form.getAttribute('aria-busy') !== 'true';
    }
    function text(id, value) {
        const element = byId(id);
        if (element.textContent !== value) element.textContent = value;
    }
    function update() {
        if (context !== window.yubsyncMetricContext || video !== window.yubsyncLoadedVideoId) {
            context = window.yubsyncMetricContext; video = window.yubsyncLoadedVideoId;
            submitted = false;
            dismissedGuideStages.clear();
            completionDismissed = false;
            byId('yubsync-submit-status').textContent = '';
        }
        const s = state();
        if (endHere) {
            endHere.hidden = !s.canEndHere;
            endHere.disabled = !s.canEndHere || !!window.YubSyncLiveEdit?.busy;
        }
        window.YubSyncViewZoom?.update();
        timingStrip.hidden = !s.scoreReady && !window.yubsyncLoadedVideoId;
        offset.hidden = !s.scoreReady;
        const seconds = Math.round((get('offset') || 0) * 10) / 10;
        const absolute = Math.abs(seconds);
        const timestamp = (seconds < 0 ? '−' : '') + Math.floor(absolute / 60) + ':' +
            (absolute % 60).toFixed(1).padStart(4, '0');
        text('yubsync-offset-value', s.recorded ? timestamp : '—');

        const stage = !s.scoreReady || s.complete ? '' : !s.videoReady ? 'video' : !s.recorded ? 'ready' : s.finishing ? 'finish' : '';
        guide.hidden = tipsHidden || !stage || dismissedGuideStages.has(stage);
        guide.dataset.stage = stage;
        text('yubsync-guide-eyebrow', stage === 'finish' ? 'LAST MEASURE' : 'GET STARTED');
        text('yubsync-guide-title', stage === 'video' ? 'Score loaded' : stage === 'finish' ? 'Almost finished' : 'Ready to sync');
        text('yubsync-guide-copy', stage === 'video' ? 'Load a YouTube recording in Step 2 to start syncing.' :
            stage === 'finish' ? 'Let the final measure finish. Press B a few seconds after the final cutoff to complete the sync.' :
            'Start the video. Press the first B about a second before the first note, then press B on the first beat of each next measure.');
        byId('yubsync-guide-keys').hidden = stage !== 'ready';

        if (!s.complete) completionDismissed = false;
        completion.hidden = !s.complete || completionDismissed;
        if (showDetails) showDetails.hidden = !s.complete || !completionDismissed || submitted;
        form.hidden = !s.complete || submitted;
        if (resume) {
            resume.hidden = form.hidden;
            resume.disabled = !canResume(s);
        }
        submit.disabled = !s.complete || submitted || form.getAttribute('aria-busy') === 'true';
        text('yubsync-completion-title', submitted ? 'Recording submitted' : 'Sync complete');
        text('yubsync-completion-eyebrow', s.endedHere ? 'SELECTED SECTION SYNCED' : 'ALL MEASURES SYNCED');
        text('yubsync-completion-copy', submitted ? 'Your recording has been saved. Choose another piece or recording to sync next.' :
            (s.endedHere ? `Sync ends at measure ${get('deTijden')[s.last - 1].mix + 1}. Later measures are excluded. ` : '') +
            'Fill in the recording information and submit. Leave unknown details blank.');
        window.YubSyncTutorial?.update(s);
    }
    function setTipsHidden(hidden) {
        tipsHidden = hidden;
        try { localStorage.setItem(tipsKey, hidden ? '1' : '0'); } catch (error) { /* Keep the session choice. */ }
        if (hideTips) hideTips.checked = hidden;
        if (showTips) showTips.checked = !hidden;
        if (!hidden) dismissedGuideStages.clear();
        update();
    }
    for (const checkbox of [hideTips, showTips]) {
        checkbox?.addEventListener('keydown', event => {
            // Space activates the focused checkbox without also pausing playback.
            if (event.key === ' ' || event.key === 'Spacebar') event.stopPropagation();
        });
    }
    hideTips?.addEventListener('change', () => {
        setTipsHidden(hideTips.checked);
        byId('notation')?.focus?.({ preventScroll: true });
    });
    showTips?.addEventListener('change', () => setTipsHidden(!showTips.checked));
    byId('yubsync-guide-close')?.addEventListener('click', () => {
        dismissedGuideStages.add(guide.dataset.stage);
        update();
        byId('yubsync-zoom-in')?.focus?.();
    });
    byId('yubsync-completion-close')?.addEventListener('click', () => {
        completionDismissed = true;
        update();
        (showDetails && !showDetails.hidden ? showDetails : byId('yubsync-zoom-in'))?.focus?.();
    });
    showDetails?.addEventListener('click', () => {
        completionDismissed = false;
        update();
        byId('yubsync-completion-close')?.focus?.();
    });
    resume?.addEventListener('click', () => {
        const s = state();
        if (!canResume(s)) return;
        // Completion rewinds the player. Backspace at the review cursor could
        // erase the entire sync, so trim from the recorded stop marker instead.
        window.lastSynced$$module$synpdf = s.last - 1;
        get('opt').synbox = 1;
        byId('synbox').checked = true;
        get('syncChk')();
        get('elmed').pauseVideo();
        get('setPauseState')(true);
        text('yubsync-submit-status', '');
        window.YubSyncProgress?.save();
        update();
        byId('notation')?.focus?.({ preventScroll: true });
    });
    endHere?.addEventListener('click', () => {
        if (state().canEndHere) get('msc_wz').endSyncHere();
    });
    window.addEventListener('yubsync:before-score-load', () => { loadingScore = true; update(); });
    window.addEventListener('yubsync:before-video-load', () => { loadingVideo = true; update(); });
    window.addEventListener('yubsync:video-ready', () => {
        // Let automatic progress recovery restore or reset the timeline first.
        setTimeout(() => { loadingVideo = false; update(); }, 0);
    });
    window.addEventListener('yubsync:submitted', () => { submitted = true; completionDismissed = false; update(); });
    window.YubSyncGuidance = { update, state, isComplete: () => state().complete, canSubmit,
        scoreReady() { loadingScore = false; update(); } };
    // Also catches render completion, restored drafts, and geometry updates.
    setInterval(update, 500);
    update();
})();
