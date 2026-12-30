//~ Copyright (C) 2015-2025
//~ Isaac Trapkus,
//~ Willem Vree, contributions Stéphane David.
//~ This program is free software; you can redistribute it and/or modify it under the terms of the
//~ GNU General Public License as published by the Free Software Foundation; either version 2 of
//~ the License, or (at your option) any later version.
//~ This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY;
//~ without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
//~ See the GNU General Public License for more details. <http://www.gnu.org/licenses/gpl.html>.

//  This is a heavily modified and stripped version of Synpdf v.182. The original software
//  can be found at https://wim.vree.org/js2/index.html.

// The legacy build includes the polyfills needed by Safari on iPadOS 16.
// Keep the library and worker on the same pinned legacy CDN build.
let pdfjsReady$$module$synpdf = null;
let sharedPdfWorker$$module$synpdf = null;
const pdfjsBaseUrl$$module$synpdf = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.9.155/legacy/build/';
function getSharedPdfWorker$$module$synpdf(pdfjsLib) {
    if (!pdfjsLib || typeof pdfjsLib.PDFWorker !== 'function') return null;
    if (!sharedPdfWorker$$module$synpdf || sharedPdfWorker$$module$synpdf.destroyed) {
        try {
            sharedPdfWorker$$module$synpdf = new pdfjsLib.PDFWorker({ name: 'mw-pdf-worker' });
            if (sharedPdfWorker$$module$synpdf.promise && typeof sharedPdfWorker$$module$synpdf.promise.catch === 'function') {
                sharedPdfWorker$$module$synpdf.promise.catch(function () {
                    sharedPdfWorker$$module$synpdf = null;
                });
            }
        } catch (error) {
            sharedPdfWorker$$module$synpdf = null;
            return null;
        }
    }
    return sharedPdfWorker$$module$synpdf;
}
function initializePDFjs() {
    if (!pdfjsReady$$module$synpdf) {
        pdfjsReady$$module$synpdf = import(pdfjsBaseUrl$$module$synpdf + 'pdf.min.mjs')
            .then(function (pdfjsLib) {
                pdfjsLib.GlobalWorkerOptions.workerSrc = pdfjsBaseUrl$$module$synpdf + 'pdf.worker.min.mjs';
                window.pdfjsLib = pdfjsLib;
                // Boot the worker during warmup so first click & part switches skip 1.4 MB worker startup.
                getSharedPdfWorker$$module$synpdf(pdfjsLib);
                return pdfjsLib;
            })
            .catch(function (error) {
                pdfjsReady$$module$synpdf = null; // Allow Retry after a failed import.
                throw error;
            });
    }
    return pdfjsReady$$module$synpdf;
}
let pdfjsWarmupScheduled$$module$synpdf = false;
function schedulePDFjsWarmup() {
    if (pdfjsReady$$module$synpdf || pdfjsWarmupScheduled$$module$synpdf) return;
    pdfjsWarmupScheduled$$module$synpdf = true;
    const warmup = function () {
        // A score opened before this background task may already be loading it.
        if (pdfjsReady$$module$synpdf) return;
        initializePDFjs().catch(function (error) {
            console.error('Failed to preload PDF.js:', error);
        });
    };
    // Give the rendered navigation/catalog a paint opportunity before importing.
    requestAnimationFrame(function () {
        requestAnimationFrame(function () {
            if (typeof window.requestIdleCallback === 'function') {
                window.requestIdleCallback(warmup, { timeout: 1000 });
            } else {
                setTimeout(warmup, 0);
            }
        });
    });
}
function schedulePDFjsForPage() {
    // Direct piece/recording links open a score immediately; start PDF.js right away.
    if (document.body && document.body.classList && document.body.classList.contains('initial-recording-target')) {
        initializePDFjs().catch(function (error) {
            console.error('Failed to preload PDF.js:', error);
        });
        return;
    }
    // The homepage schedules after its asynchronous catalog has rendered.
    if (!document.getElementById('study-home')) schedulePDFjsWarmup();
}
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', schedulePDFjsForPage, { once: true });
} else {
    schedulePDFjsForPage();
}

// History Logic
function toggleHistoryMenu() {
    const modal = document.getElementById('history-modal');
    const backdrop = document.getElementById('history-backdrop');
    const toggleBtn = document.getElementById('history-toggle-btn');
    const isVisible = modal.classList.contains('visible');

    if (!isVisible) {
        // Position below user dropdown trigger on desktop only (>1024px)
        const isMobileOrTablet = window.matchMedia("(max-width: 1024px)").matches;
        const userTrigger = document.querySelector('.nav-user-trigger');

        if (!isMobileOrTablet && userTrigger) {
            const rect = userTrigger.getBoundingClientRect();
            modal.style.position = 'fixed';
            modal.style.top = (rect.bottom + 8) + 'px';
            modal.style.left = 'auto';
            modal.style.right = Math.max(12, document.documentElement.clientWidth - rect.right) + 'px';
            modal.style.transform = 'none';
        } else {
            // Mobile: clear inline styles so CSS centering takes over
            modal.style.position = '';
            modal.style.top = '';
            modal.style.left = '';
            modal.style.right = '';
            modal.style.transform = '';
        }

        fetchHistory();
        modal.classList.add('visible');
        modal.style.display = 'block'; // Force display to prevent CSS overriding
        if (backdrop) backdrop.classList.add('visible');
    } else {
        modal.classList.remove('visible');
        // Clean up inline styles
        modal.style.display = '';
        modal.style.position = '';
        modal.style.top = '';
        modal.style.left = '';
        modal.style.right = '';
        modal.style.transform = '';

        if (backdrop) backdrop.classList.remove('visible');
    }
}

// Close history modal when clicking outside or on backdrop
document.addEventListener('click', function (event) {
    const modal = document.getElementById('history-modal');
    const backdrop = document.getElementById('history-backdrop');
    const toggleBtn = document.getElementById('history-toggle-btn');
    const mobileMenu = document.getElementById('mobile-header-menu');

    // Close if clicking on backdrop
    if (event.target === backdrop) {
        modal.classList.remove('visible');
        modal.style.display = ''; // Revert display style
        backdrop.classList.remove('visible');
        return;
    }

    // If modal is visible and click is NOT on modal AND NOT on toggle button AND NOT from mobile menu
    if (modal &&
        modal.classList.contains('visible') &&
        !modal.contains(event.target) &&
        (!toggleBtn || !toggleBtn.contains(event.target)) &&
        (!mobileMenu || !mobileMenu.contains(event.target))) {

        modal.classList.remove('visible');
        modal.style.display = ''; // Revert display style
        if (backdrop) backdrop.classList.remove('visible');
    }
});

function addToHistory(pieceId, metricArrId, recordingId) {
    if (!window.loggedInUserId) return; // Silent return for guests

    const formData = new FormData();
    formData.append('piece_id', pieceId);
    formData.append('metric_arr_id', metricArrId);
    formData.append('recording_id', recordingId);

    fetch('history_api.php?action=add', {
        method: 'POST',
        body: formData
    })
        .then(res => res.json())
        .then(data => {
            if (data.status !== 'success') {
                console.warn("Failed to add history:", data.error);
            }
            window.dispatchEvent(new CustomEvent('mw-account-changed'));
            // If the history menu is open, refresh it
            const modal = document.getElementById('history-modal');
            if (modal && modal.classList.contains('visible')) {
                fetchHistory();
            }
        })
        .catch(err => console.error("History add error:", err));
}

function clearHistory() {
    const formData = new FormData();
    formData.append('clear_all', 'true');
    fetch('history_api.php?action=delete', {
        method: 'POST',
        body: formData
    }).then(() => fetchHistory());
}

// Favorites Logic
window.toggleFavoritesMenu = function () {
    const modal = document.getElementById('favorites-modal');
    const backdrop = document.getElementById('favorites-backdrop');
    const isVisible = modal.classList.contains('visible');

    if (!isVisible) {
        // Position below user dropdown trigger on desktop only (>1024px)
        const isMobileOrTablet = window.matchMedia("(max-width: 1024px)").matches;
        const userTrigger = document.querySelector('.nav-user-trigger');

        if (!isMobileOrTablet && userTrigger) {
            const rect = userTrigger.getBoundingClientRect();
            modal.style.position = 'fixed';
            modal.style.top = (rect.bottom + 8) + 'px';
            modal.style.left = 'auto';
            modal.style.right = Math.max(12, document.documentElement.clientWidth - rect.right) + 'px';
            modal.style.transform = 'none';
        } else {
            // Mobile: clear inline styles so CSS centering takes over
            modal.style.position = '';
            modal.style.top = '';
            modal.style.left = '';
            modal.style.right = '';
            modal.style.transform = '';
        }

        fetchFavorites();
        modal.classList.add('visible');
        modal.style.display = 'block';
        if (backdrop) backdrop.classList.add('visible');
    } else {
        modal.classList.remove('visible');
        modal.style.display = '';
        modal.style.position = '';
        modal.style.top = '';
        modal.style.left = '';
        modal.style.right = '';
        modal.style.transform = '';
        if (backdrop) backdrop.classList.remove('visible');
    }
};

// Close favorites modal when clicking outside or on backdrop
document.addEventListener('click', function (event) {
    const modal = document.getElementById('favorites-modal');
    const backdrop = document.getElementById('favorites-backdrop');
    const toggleBtn = document.getElementById('favorites-toggle-btn');
    const mobileMenu = document.getElementById('mobile-header-menu');

    if (!modal) return;

    // Close if clicking on backdrop
    if (event.target === backdrop) {
        modal.classList.remove('visible');
        modal.style.display = '';
        backdrop.classList.remove('visible');
        return;
    }

    // If modal is visible and click is NOT on modal AND NOT on toggle button AND NOT from mobile menu
    if (modal.classList.contains('visible') &&
        !modal.contains(event.target) &&
        (!toggleBtn || !toggleBtn.contains(event.target)) &&
        (!mobileMenu || !mobileMenu.contains(event.target))) {

        modal.classList.remove('visible');
        modal.style.display = '';
        if (backdrop) backdrop.classList.remove('visible');
    }
});

// Toggle favorite for current piece
window.toggleFavorite = function () {
    if (!window.loggedInUserId) {
        toast('Sign in to save favorites.');
        return;
    }

    const pieceId = window.currentPieceGlobal;
    const metricArrId = window.currentMetricArrGlobal;
    const recordingId = window.currentRecordingGlobal;

    if (!pieceId || !metricArrId || !recordingId) {
        console.warn('Cannot toggle favorite: missing piece data');
        return;
    }

    const starBtn = document.getElementById('favorite-btn');
    const isFavorited = starBtn && starBtn.classList.contains('favorited');

    if (isFavorited) {
        // Remove from favorites
        const formData = new FormData();
        formData.append('piece_id', pieceId);
        window.fetch('favorites_api.php?action=delete', {
            method: 'POST',
            body: formData
        })
            .then(res => res.json())
            .then(data => {
                if (data.status === 'success') {
                    updateFavoriteButton(false);
                    window.dispatchEvent(new CustomEvent('mw-account-changed'));
                }
            })
            .catch(err => console.error('Favorite delete error:', err));
    } else {
        // Add to favorites
        const formData = new FormData();
        formData.append('piece_id', pieceId);
        formData.append('metric_arr_id', metricArrId);
        formData.append('recording_id', recordingId);
        window.fetch('favorites_api.php?action=add', {
            method: 'POST',
            body: formData
        })
            .then(res => res.json())
            .then(data => {
                if (data.status === 'success') {
                    updateFavoriteButton(true);
                    window.dispatchEvent(new CustomEvent('mw-account-changed'));
                } else if (data.error) {
                    console.error('Favorite API error:', data.error);
                }
            })
            .catch(err => console.error('Favorite add error:', err));
    }
};

// Update star button appearance
// Update star button appearance
window.updateFavoriteButton = function (isFavorited) {
    const starBtn = document.getElementById('favorite-btn');
    if (!starBtn) return;

    const outlineStar = starBtn.querySelector('#star-outline');
    const filledStar = starBtn.querySelector('#star-filled');

    if (isFavorited) {
        starBtn.classList.add('favorited');
        starBtn.title = 'Remove from Favorites';
        if (outlineStar) outlineStar.style.display = 'none';
        if (filledStar) filledStar.style.display = '';  // Empty string reverts to default
    } else {
        starBtn.classList.remove('favorited');
        starBtn.title = 'Add to Favorites';
        if (outlineStar) outlineStar.style.display = '';
        if (filledStar) filledStar.style.display = 'none';
    }
};

// Check if current piece is favorited
window.checkIfFavorited = function (pieceId) {
    if (!window.loggedInUserId || !pieceId) {
        updateFavoriteButton(false);
        return;
    }

    window.fetch('favorites_api.php?action=check&piece_id=' + pieceId)
        .then(res => res.json())
        .then(data => {
            updateFavoriteButton(data.favorited === true);
        })
        .catch(err => {
            console.error('Check favorite error:', err);
            updateFavoriteButton(false);
        });
};

// Show/hide favorite button based on piece loaded state
window.showFavoriteButton = function (show) {
    const btn = document.getElementById('favorite-btn');
    if (btn) {
        // Show button if requested (auth check handled on click)
        const displayVal = show ? 'flex' : 'none';
        btn.style.setProperty('display', displayVal, 'important');
    }
};

var opt$$module$synpdf, times_arr$$module$synpdf, offset_js$$module$synpdf, pdf_file$$module$synpdf, pdf_data$$module$synpdf, jpg_data$$module$synpdf, media_dir$$module$synpdf, metric_arr$$module$synpdf, pdfDoc$$module$synpdf, pdfData$$module$synpdf, jpgData$$module$synpdf, nPage$$module$synpdf =
    1,
    Cs$$module$synpdf = [],
    times$$module$synpdf, tixlb$$module$synpdf, ybplayer$$module$synpdf, yubchk$$module$synpdf = 0,
    pbrates$$module$synpdf = [],
    bodyWidth$$module$synpdf, opt_url$$module$synpdf = {},
    offset$$module$synpdf = 0,
    rendering$$module$synpdf = 0,
    doresize$$module$synpdf = 0,
    resizeTimer$$module$synpdf = -1,
    mediaFnm$$module$synpdf, pdfFnm$$module$synpdf, scoreFnm$$module$synpdf, bottomSpace$$module$synpdf = 500,
    touch_tb$$module$synpdf,
    touch_moved$$module$synpdf = 0,
    touchDev$$module$synpdf = void 0,
    dottedHeight$$module$synpdf = 30,
    m1_timer$$module$synpdf, spatium$$module$synpdf, deMaten$$module$synpdf = [],
    deTijden$$module$synpdf = [],
    demix$$module$synpdf, detix$$module$synpdf, lastSynced$$module$synpdf = -1,
    deMetriek$$module$synpdf = [],
    repMaten$$module$synpdf = [],
    deNot$$module$synpdf = 0,
    pageStfIx$$module$synpdf = [],
    fullmenu$$module$synpdf, pageNumChanged$$module$synpdf = {},
    xcurprev$$module$synpdf = -1,
    ycurprev$$module$synpdf = -1,
    scrollYCurPrev$$module$synpdf = -1,
    dummyPlayer$$module$synpdf = new DummyPlayer$$module$synpdf,
    TOFF$$module$synpdf = .01,
    elmed$$module$synpdf, msc_wz$$module$synpdf, doReadPdf$$module$synpdf, skipn$$module$synpdf = null,
    onYouTubeAPIContinue$$module$synpdf,
    // PDF loading cancellation support
    currentPdfLoadingTask$$module$synpdf = null,
    lastPdfLoadParams$$module$synpdf = null,

    //default options for page reading//
    opt_default$$module$synpdf = {
        no_menu: 0,
        btns: 1,
        spdctl: 1,
        cropx: 0,
        drmpl: .4,
        pagewd: 1E3,
        synbox: 0,
        wpdf: 1,
        lncsr: 0,
        nomed: 0,
        noplyr: 0,
        nodash: 0,
        skipn: 0,
        bpmsr: "4-20-1",
        fscr: 0,
        pagenum: 1,
        playbtn: 0,
        mmin: "",
        fixwd: 1E3,
        lastSynced: -2,
        eerst: 0,
        sysprf: 0,
        onestf: 0
    };
window.onYouTubeIframeAPIReady = yubApiReady$$module$synpdf;

function initPreload$$module$synpdf() {
    //sets options to default//
    opt$$module$synpdf = opt_default$$module$synpdf;
    metric_arr$$module$synpdf = pdf_data$$module$synpdf = offset_js$$module$synpdf = times_arr$$module$synpdf = void 0;
    pdf_file$$module$synpdf = pdfFnm$$module$synpdf = mediaFnm$$module$synpdf =
        "";
    yubchk$$module$synpdf = 0;
    elmed$$module$synpdf = null;
    deMetriek$$module$synpdf[0] = opt$$module$synpdf.pagewd
}

function initGlobals$$module$synpdf() {
    // Each new PDF must refit after its pages restore the vertical scrollbar.
    window.__didInitialOneUpFit = false;
    offset$$module$synpdf = offset_js$$module$synpdf || 0; // need this =offsetjs || part otherwise offset stays 0 on instrument swap
    pdfDoc$$module$synpdf = {};
    jpgData$$module$synpdf = pdfData$$module$synpdf = null;
    //replacing below since deTijden seems always equal to times_arr outside editmode
    deTijden$$module$synpdf = times_arr$$module$synpdf;
    //    (deTijden$$module$synpdf = times_arr$$module$synpdf ? times_arr$$module$synpdf : []) && deTijden$$module$synpdf.length && deTijden$$module$synpdf[0].length && (deTijden$$module$synpdf = deTijden$$module$synpdf.reduce(function(a, b) {
    //        return a.concat(b.slice(1))
    //    }), deTijden$$module$synpdf = deTijden$$module$synpdf.map(function(a, b) {
    //        return {
    //            t: a,
    //            mix: b
    //        }
    //    }));
    detix$$module$synpdf =
        0;
    lastSynced$$module$synpdf = -2 == opt$$module$synpdf.lastSynced ? deTijden$$module$synpdf.length - 1 : opt$$module$synpdf.lastSynced;
    doReadPdf$$module$synpdf = 0;
    repMaten$$module$synpdf = []
}

function Wijzer$$module$synpdf(timeline, canvas, line, timeIndex) {
    this.width = canvas.width;
    this.$cvs = $(canvas);
    const $notation = $("#notation");

    // ensure the scroll container exists
    let $scroll = $("#notation-scroll");
    if (!$scroll.length) {
        $scroll = $('<div id="notation-scroll"></div>').prependTo($notation);
    }

    // clear only the pages, not the controls
    releaseCanvasesInContainer$$module$synpdf($scroll[0]);
    $scroll.empty();

    // ensure the controls exist (create once, don’t re-create each time)
    let $controls = $("#control-buttons-row");
    if (!$controls.length) {
        $controls = $(
            `<style>
                #control-buttons-row {
                    position: fixed;
                    bottom: 8px;
                    left: 50%;
                    transform: translateX(-50%);
                    background: rgba(240, 240, 245, 0.95);
                    backdrop-filter: blur(12px);
                    -webkit-backdrop-filter: blur(12px);
                    border-radius: 50px;
                    padding: 8px 20px;
                    box-shadow: 0 4px 20px rgba(0,0,0,0.18);
                    display: flex;
                    flex-wrap: wrap;
                    justify-content: center;
                    width: max-content;
                    max-width: calc(100% - 20px);
                    box-sizing: border-box;
                    gap: 12px;
                    align-items: center;
                    z-index: 100; /* Standardized: Controls (was 10000) */
                    border: 1px solid rgba(0,0,0,0.08);
                    transition: opacity 0.25s ease;
                }
                #control-buttons-row.toolbar-hidden {
                    opacity: 0;
                    pointer-events: none;
                }
                #control-buttons-row .toolbar-btn {
                    background: transparent;
                    border: none;
                    cursor: pointer;
                    padding: 8px;
                    border-radius: 50%;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    transition: background 0.15s ease;
                }
                #control-buttons-row .toolbar-btn:hover {
                    background: rgba(0,0,0,0.08);
                }
                #control-buttons-row .toolbar-btn.copied {
                    background: rgba(33,150,243,0.18);
                }
                #control-buttons-row #more-tools-btn-mobile {
                    display: none;
                }
                #control-buttons-row .toolbar-btn svg {
                    width: 20px;
                    height: 20px;
                    fill: #333;
                    stroke: #333;
                }
                /* Favorited star styling */
                #control-buttons-row #favorite-btn.favorited #star-filled {
                    fill: #f4c542;
                    stroke: #f4c542;
                }
                #control-buttons-row .toolbar-divider {
                    width: 1px;
                    height: 24px;
                    background: rgba(0,0,0,0.15);
                }
                #control-buttons-row .toolbar-speed {
                    display: flex;
                    align-items: center;
                    gap: 2px;
                }
                #control-buttons-row .toolbar-speed button {
                    background: rgba(0,0,0,0.06);
                    border: none;
                    cursor: pointer;
                    width: 36px;
                    height: 36px;
                    border-radius: 50%;
                    font-size: 18px;
                    font-weight: 700;
                    line-height: 1;
                    color: #333;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    transition: background 0.15s ease, transform 0.1s ease;
                    touch-action: manipulation;
                }
                #control-buttons-row .toolbar-speed button:hover {
                    background: rgba(0,0,0,0.12);
                }
                #control-buttons-row .toolbar-speed button:active {
                    background: rgba(0,0,0,0.18);
                    transform: scale(0.92);
                }
                #control-buttons-row .toolbar-speed-stack {
                    display: flex;
                    flex-direction: column;
                    align-items: center;
                    line-height: 1.15;
                }
                #control-buttons-row .toolbar-speed-label {
                    font-size: 7px;
                    font-weight: 700;
                    text-transform: uppercase;
                    letter-spacing: 0.08em;
                    color: #888;
                    white-space: nowrap;
                }
                #control-buttons-row #toolbar-speed-val {
                    font-size: 12px;
                    font-weight: 600;
                    min-width: 44px;
                    text-align: center;
                    color: #333;
                }
                /* Tablet/mobile: keep only fullscreen / fit-width / 2-up, then speed,
                   then play / fav / share. Zoom is pinch-redundant, so the zoom
                   buttons are desktop-only. Dividers off, spacing on. */
                @media screen and (max-width: 1024px), screen and (max-height: 500px) and (orientation: landscape) {
                    #control-buttons-row {
                        gap: 6px;
                    }
                    #control-buttons-row .toolbar-divider {
                        display: none !important;
                    }
                    #control-buttons-row .toolbar-zoom-out,
                    #control-buttons-row .toolbar-zoom-in {
                        display: none !important;
                    }
                }
                /* Toggle Switch Styles */
                .toggle-switch input:checked + .toggle-slider {
                    background: #4CAF50;
                }
                .toggle-switch input:checked + .toggle-slider span {
                    transform: translateX(20px);
                }
                @media (max-width: 600px) {
                    #control-buttons-row {
                        max-width: calc(100vw - 20px);
                        padding: 6px 8px;
                        gap: 2px;
                        border-radius: 30px;
                    }
                    #control-buttons-row .toolbar-btn {
                        padding: 5px;
                    }
                    #control-buttons-row .toolbar-btn svg {
                        width: 18px;
                        height: 18px;
                    }
                    #control-buttons-row .toolbar-speed button {
                        width: 30px;
                        height: 30px;
                        font-size: 16px;
                    }
                    #control-buttons-row .toolbar-speed-label {
                        font-size: 6px;
                    }
                }
                @media (max-width: 767px) and (orientation: portrait) {
                    #control-buttons-row #more-tools-btn-mobile {
                        display: flex;
                    }
                }
            </style>
            <div id="control-buttons-row">
                <button class="toolbar-btn" onclick="toggleFullscreen(event)" title="Fullscreen">
                    <svg viewBox="0 0 14 14"><path d="M2,9 L0,9 L0,14 L5,14 L5,12 L2,12 L2,9 Z M0,5 L2,5 L2,2 L5,2 L5,0 L0,0 L0,5 Z M12,12 L9,12 L9,14 L14,14 L14,9 L12,9 L12,12 Z M9,0 L9,2 L12,2 L12,5 L14,5 L14,0 L9,0 Z"/></svg>
                </button>
                <div class="toolbar-divider"></div>
                <button class="toolbar-btn" onclick="resizePageFitToWidth()" title="Fit Width">
                    <svg viewBox="0 0 24 24" fill="none" stroke-width="2"><line x1="4" y1="12" x2="20" y2="12"/><polyline points="8 8 4 12 8 16"/><polyline points="16 8 20 12 16 16"/><line x1="4" y1="4" x2="4" y2="20"/><line x1="20" y1="4" x2="20" y2="20"/></svg>
                </button>
                <button class="toolbar-btn" onclick="toggleTwoUpMode()" id="two-up-button" title="Two-Page View">
                    <svg viewBox="0 0 24 24" style="fill:none; stroke:#555; stroke-width:2px; stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="8" height="16" rx="1" /><path d="M4 8h4 M4 12h4 M4 16h4" /><rect x="14" y="4" width="8" height="16" rx="1" /><path d="M16 8h4 M16 12h4 M16 16h4" /></svg>
                </button>
                <div class="toolbar-divider"></div>
                <button class="toolbar-btn toolbar-zoom-out" onclick="resizeDematenAndCanvas(90, true)" title="Zoom Out">
                    <svg viewBox="0 0 24 24"><circle cx="10" cy="10" r="7" fill="none" stroke-width="2"/><line x1="16" y1="16" x2="21" y2="21" stroke-width="2"/><line x1="7" y1="10" x2="13" y2="10" stroke-width="2"/></svg>
                </button>
                <button class="toolbar-btn toolbar-zoom-in" onclick="resizeDematenAndCanvas(110, true)" title="Zoom In">
                    <svg viewBox="0 0 24 24"><circle cx="10" cy="10" r="7" fill="none" stroke-width="2"/><line x1="16" y1="16" x2="21" y2="21" stroke-width="2"/><line x1="7" y1="10" x2="13" y2="10" stroke-width="2"/><line x1="10" y1="7" x2="10" y2="13" stroke-width="2"/></svg>
                </button>
                <div class="toolbar-divider"></div>
                <div class="toolbar-speed" title="Playback speed">
                    <button onclick="decrementSpeed()" aria-label="Slow down">−</button>
                    <span class="toolbar-speed-stack"><span class="toolbar-speed-label">Playback rate</span><span id="toolbar-speed-val">1.00x</span></span>
                    <button onclick="incrementSpeed()" aria-label="Speed up">+</button>
                </div>
                <button class="toolbar-btn" id="play-pause-button" title="Play/Pause">
                    <svg id="play-icon" viewBox="0 0 24 24" fill="none" stroke-width="2"><polygon points="5 3 19 12 5 21 5 3"/></svg>
                    <svg id="pause-icon" style="display:none" viewBox="0 0 24 24" fill="none" stroke-width="2"><rect x="6" y="4" width="4" height="16"/><rect x="14" y="4" width="4" height="16"/></svg>
                </button>
                <button class="toolbar-btn" id="annotation-edit-btn" onclick="toggleAnnotationMode()" title="Edit Markings" style="display:none;">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path fill="none" d="M12 19l7-7 3 3-7 7-3-3z"/><path fill="none" d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z"/><path fill="none" d="M2 2l7.586 7.586"/></svg>
                </button>
                <button class="toolbar-btn" id="favorite-btn" onclick="toggleFavorite()" title="Add to Favorites" style="display:none;">
                    <svg id="star-outline" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
                    <svg id="star-filled" style="display:none" viewBox="0 0 24 24" fill="#f4c542" stroke="#f4c542" stroke-width="2"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
                </button>
                <button class="toolbar-btn" id="share-btn-dock" title="Share Link" aria-label="Share Link">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <circle cx="18" cy="5" r="3"/>
                        <circle cx="6" cy="12" r="3"/>
                        <circle cx="18" cy="19" r="3"/>
                        <line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/>
                        <line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/>
                    </svg>
                </button>
                <button class="toolbar-btn" id="more-tools-btn-mobile" onclick="toggleMobileDrawer(event)" title="More">
                    <svg viewBox="0 0 24 24" fill="none" stroke-width="2"><circle cx="12" cy="5" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="12" cy="19" r="1.5"/></svg>
                </button>
            </div>
            <div id="rollijn" class="dashed"></div>
            <div id="mobile-drawer-backdrop" onclick="toggleMobileDrawer(event)"></div>`
        ).appendTo($notation);


    }
    setRollijnVisible(!window.twoUpMode);
    if (typeof setZoomControlsEnabled === 'function') {
        setZoomControlsEnabled(!window.twoUpMode);
    }
    window.toggleMobileDrawer = function (clickEvent) {
        if (clickEvent) clickEvent.stopPropagation();
        const drawer = $('sidecontentbar');
        const backdrop = $('#mobile-drawer-backdrop');

        const isActive = drawer.hasClass('active');
        if (isActive) {
            drawer.removeClass('active');
            backdrop.removeClass('visible');
        } else {
            drawer.addClass('active');
            backdrop.addClass('visible');
            // Ensure content is visible when opening
            $('.change-recording-wrapper').show();
            $('#first-controls').show();

        }
    };

    // Dark Mode - mobile menu checkbox + desktop floating button, persisted in localStorage
    const applyDarkModeState = function (isDark) {
        if (typeof window.setDarkMode === 'function') {
            window.setDarkMode(isDark);
            return;
        }
        document.documentElement.classList.toggle('inverted', isDark);
        $('html').toggleClass('inverted', isDark);
        $('#invert-check-menu-mobile').prop('checked', isDark);
        const logo = document.getElementById('monkey-logo');
        if (logo) {
            logo.src = isDark
                ? 'assets/img/monkeydark.png'
                : 'assets/img/monkeywrench-monkey100x100.png';
        }
        try {
            localStorage.setItem('darkMode', isDark ? '1' : '0');
        } catch (storageError) { /* ignore storage errors */ }
    };
    $('#invert-check-menu-mobile, #invert-check-menu-desktop').off('change').on('change', function () {
        applyDarkModeState($(this).is(':checked'));
    });
    $('#darkmode-fab').off('click').on('click', function () {
        applyDarkModeState(!document.documentElement.classList.contains('inverted'));
    });

    // Sync checkbox and logo with loaded dark mode preference (from head script)
    try {
        const isDark = localStorage.getItem('darkMode') === '1';
        $('#invert-check-menu-mobile, #invert-check-menu-desktop').prop('checked', isDark);
        const logo = document.getElementById('monkey-logo');
        if (logo && isDark) {
            logo.src = 'assets/img/monkeydark.png';
        }
    } catch (storageError) { /* ignore storage errors */ }

    // Share Link
    $('#share-btn-dock, #share-btn-mobile').off('click').on('click', async function () {
        const btn = $(this);
        const isIconButton = btn.hasClass('toolbar-btn');
        const originalText = btn.text();
        const originalTitle = btn.attr('title');

        if (isIconButton) {
            btn.addClass('copied');
            btn.attr('title', 'Copying...');
        } else {
            btn.text('...');
        }

        // Construct proper shareable URL with metricArrId and recordingId
        let url = window.location.origin + window.location.pathname;

        // Try to get current metric arr ID and recording ID from global variables
        if (typeof currentMetricArrGlobal !== 'undefined' && typeof currentRecordingGlobal !== 'undefined'
            && currentMetricArrGlobal && currentRecordingGlobal) {
            url += '?metricArrId=' + currentMetricArrGlobal + '&recordingId=' + currentRecordingGlobal;

            // Add current playback time if > 0
            const rawTime = elmed$$module$synpdf?.getCurrentTime?.() ?? elmed$$module$synpdf?.currentTime ?? 0;
            const currentTime = Math.round(rawTime * 10) / 10;
            if (currentTime > 0) {
                url += '&t=' + currentTime;
            }

            // Check if annotations are visible and include share token
            const annotationsHidden = document.body.classList.contains('annotations-hidden');
            if (!annotationsHidden && typeof window.shareAnnotations === 'function') {
                try {
                    // Get share token from annotation API
                    const response = await fetch('annotations_api.php', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            action: 'share',
                            metric_arr_id: currentMetricArrGlobal
                        })
                    })
                        .catch(err => {
                            console.error('Fetch error for annotations_api.php:', err);
                            throw err; // Re-throw to be caught by the outer try-catch
                        });
                    const data = await response.json();
                    if (data.success && data.share_token) {
                        url += '&share=' + data.share_token;
                    }
                } catch (err) {
                    console.error('Failed to get annotation share token:', err);
                }
            }
        } else if (window.location.search) {
            // Fallback to current URL params if globals aren't set
            url += window.location.search;
        }

        navigator.clipboard.writeText(url).then(() => {
            if (typeof toast === 'function') {
                toast('Link copied to clipboard!');
            }
            if (isIconButton) {
                btn.attr('title', 'Copied!');
                setTimeout(() => {
                    btn.removeClass('copied');
                    btn.attr('title', originalTitle || 'Share Link');
                }, 2000);
            } else {
                btn.text('Copied!');
                setTimeout(() => btn.text(originalText), 2000);
            }
        }).catch(err => {
            console.error('Failed to copy: ', err);
            if (isIconButton) {
                btn.removeClass('copied');
                btn.attr('title', originalTitle || 'Share Link');
            } else {
                btn.text(originalText);
            }
            prompt("Copy this link:", url);
        });
    });

    // Position toolbar centered on #notation (not viewport) when not fullscreen
    function repositionToolbar() {
        const toolbar = document.getElementById('control-buttons-row');
        const annotationToolbar = document.getElementById('annotation-toolbar');
        const notation = document.getElementById('notation');
        if (!notation) return;

        const isFullscreen = !!(document.fullscreenElement || document.webkitFullscreenElement);

        if (isFullscreen) {
            // Center on viewport
            if (toolbar) {
                toolbar.style.left = '50%';
                toolbar.style.transform = 'translateX(-50%)';
            }
            if (annotationToolbar) {
                annotationToolbar.style.left = '50%';
                annotationToolbar.style.transform = 'translateX(-50%)';
            }
        } else {
            // Center on #notation
            const notationRect = notation.getBoundingClientRect();
            const centerX = notationRect.left + (notationRect.width / 2);
            if (toolbar) {
                // Center on the score while keeping the complete toolbar on screen.
                const halfWidth = toolbar.getBoundingClientRect().width / 2;
                const viewportWidth = document.documentElement.clientWidth;
                const safeCenterX = Math.max(halfWidth + 10,
                    Math.min(centerX, viewportWidth - halfWidth - 10));
                toolbar.style.left = safeCenterX + 'px';
                toolbar.style.transform = 'translateX(-50%)';
            }
            if (annotationToolbar) {
                annotationToolbar.style.left = centerX + 'px';
                annotationToolbar.style.transform = 'translateX(-50%)';
            }
        }
    }

    // Initial positioning and on fullscreen change or window resize
    repositionToolbar();
    $(document)
        .off('fullscreenchange.synpdfToolbar webkitfullscreenchange.synpdfToolbar')
        .on('fullscreenchange.synpdfToolbar webkitfullscreenchange.synpdfToolbar', repositionToolbar);
    // The canvas resize setup clears jQuery resize listeners; keep this one native.
    if (window.__repositionPlayerToolbar) {
        window.removeEventListener('resize', window.__repositionPlayerToolbar);
    }
    window.__repositionPlayerToolbar = repositionToolbar;
    window.addEventListener('resize', repositionToolbar);

    // Auto-hide the floating toolbar after a few seconds idle so it never
    // covers the bottom measures; any activity brings it straight back.
    if (!window.__toolbarAutohideInit) {
        window.__toolbarAutohideInit = true;
        const TOOLBAR_IDLE_MS = 3000;
        let toolbarIdleTimer = null;
        const getToolbar = () => document.getElementById('control-buttons-row');
        function scheduleToolbarHide() {
            clearTimeout(toolbarIdleTimer);
            toolbarIdleTimer = setTimeout(() => {
                const bar = getToolbar();
                if (!bar) return;
                // Stay visible while the pointer rests on the toolbar itself.
                if (bar.matches(':hover')) {
                    scheduleToolbarHide();
                } else {
                    bar.classList.add('toolbar-hidden');
                }
            }, TOOLBAR_IDLE_MS);
        }
        function wakeToolbar() {
            const bar = getToolbar();
            if (bar) bar.classList.remove('toolbar-hidden');
            scheduleToolbarHide();
        }
        const notationEl = document.getElementById('notation');
        if (notationEl) {
            ['pointermove', 'pointerdown', 'touchstart', 'wheel', 'keydown'].forEach(evt =>
                notationEl.addEventListener(evt, wakeToolbar, { passive: true })
            );
        }
        scheduleToolbarHide();
    }

    initIntersectionObserver(); // Initialize observer for page rendering 
    setupPlayPauseButton();
    this.maatloper = $('<div class="demaat" style="background:' + globalHighlightColor + '; opacity:0.2; left:0px; top:0px; width:0px; height:0px; z-index:2"></div>');
    $("#notation-scroll").append(this.maatloper);
    this.times = timeline;
    this.tixlb = tixlb$$module$synpdf;
    this.cursorTime = 0;
    this.time_ix = timeIndex;
    var cursor = this;
    setTimeout(function () {
        cursor.setOffsetX.call(cursor)
    }, 0);
    this.line = line;
    this.repcnt = this.msre = 1;
    this.tmargin = this.lastTix = this.lastSync = 0;
    this.setTmargin();
    this.sinfo = $("#sync_info");
    this.paused = !0
}
Wijzer$$module$synpdf.prototype.drawRepTokens = function () {
    function appendRepeatToken(measureIndex, tokenSpec, tokenCounts) {
        var tokenLeft = tokenSpec[0],
            tokenColor = tokenSpec[1],
            tokenLabel = tokenSpec[2],
            tokenSuffix = tokenSpec[3];
        var tokenLevel = tokenCounts[measureIndex] || 1;
        tokenCounts[measureIndex] = tokenLevel + 1;
        var measureBox = deMaten$$module$synpdf[measureIndex];
        const canvasX = pageLeftInNotation(measureBox.page ?? 1);
        tokenLeft = measureBox.x + tokenLeft * measureBox.w + canvasX;
        var tokenElement = $('<div class="reptkn">' + tokenLabel + tokenSuffix + "</div>");
        tokenElement.css({
            top: measureBox.y - 25 * tokenLevel,
            left: tokenLeft,
            position: "absolute",
            color: tokenColor
        });
        $("#notation-scroll").append(tokenElement)
    }
    var jumpTokenCounts = [],
        destinationTokenCounts = [];
    $(".reptkn").remove();
    repMaten$$module$synpdf.forEach(function (repeat) {
        appendRepeatToken(repeat.jmp, repeat.tkj, jumpTokenCounts);
        void 0 != repeat.dst && appendRepeatToken(repeat.dst, repeat.tkd, destinationTokenCounts)
    });
    $(".reptkn").toggle(!!opt$$module$synpdf.synbox)
};

Wijzer$$module$synpdf.prototype.setOffsetX = function () {
    // keep xoffset for compatibility, but compute in notation-space
    this.xoffset = pageLeftInNotation(1); // left page in spread
    const scoreTime = (window.__restoreTime != null)
        ? window.__restoreTime
        : (this.cursorTime ?? (elmed$$module$synpdf?.getCurrentTime?.() ?? elmed$$module$synpdf?.currentTime ?? 0) - (window.offset$$module$synpdf || 0));
    this.time2x(scoreTime);
    if (window.__restoreTime != null) window.__restoreTime = null;
};

Wijzer$$module$synpdf.prototype.time2x = function (scoreTime, isPlaybackUpdate) {
    var timelineIndex, timelineEntry;
    this.cursorTime = scoreTime;
    // Saved repeats address the expanded reading order, which is finalized
    // after all measure geometry is assembled. Replay this time on completion.
    if (typeof rendering$$module$synpdf !== 'undefined' && rendering$$module$synpdf &&
        deMetriek$$module$synpdf[1]?.partJumps) return;

    var low = 0;
    var high = deTijden$$module$synpdf.length - 1;
    var mid;
    var foundIndex = -1;

    while (low <= high) {
        mid = Math.floor((low + high) / 2);
        var currentMeasure = deTijden$$module$synpdf[mid];
        if (currentMeasure.t <= scoreTime) {
            foundIndex = mid;
            low = mid + 1;
        } else {
            high = mid - 1;
        }
    }

    if (foundIndex !== -1) {
        timelineIndex = foundIndex;
        timelineEntry = deTijden$$module$synpdf[timelineIndex];
        demix$$module$synpdf = timelineEntry.mix;
        detix$$module$synpdf = timelineIndex;
        if (typeof window !== 'undefined' && typeof window.updateActiveMovementSidebar === 'function') {
            window.updateActiveMovementSidebar(demix$$module$synpdf);
        }

        if (!opt$$module$synpdf.synbox && detix$$module$synpdf === deTijden$$module$synpdf.length - 1 && !m1_timer$$module$synpdf) {
            msc_wz$$module$synpdf.goMsre(1);
            pauseer$$module$synpdf();
            return;
        }

        var measureBox = deMaten$$module$synpdf[demix$$module$synpdf];
        if (measureBox) {
            var measureX = measureBox.x;
            var measureWidth = measureBox.w;
            var measureY = measureBox.y;
            var measureHeight = measureBox.h;
            var measureScrollY = (typeof measureBox.scrollY === "number") ? measureBox.scrollY : measureY;

            if (this.highlightedMeasure === measureBox && measureX === xcurprev$$module$synpdf && measureY === ycurprev$$module$synpdf) {
                return;
            }
            var previousMeasureBox = this.highlightedMeasure;
            this.highlightedMeasure = measureBox;

            var distanceToScrollY = measureScrollY - scrollYCurPrev$$module$synpdf;
            // Playback leaves manual vertical scrolling alone until the next
            // system. Explicit seeks/navigation still recover offscreen boxes.
            // Use the system anchor, since sloped boxes vary in Y within a row.
            var followVertically = !isPlaybackUpdate || !previousMeasureBox ||
                distanceToScrollY !== 0 || (previousMeasureBox.page ?? 1) !== (measureBox.page ?? 1) ||
                twoUpInitialScrollPending;
            var distanceToScrollX = measureX - xcurprev$$module$synpdf; // Track X change
            xcurprev$$module$synpdf = measureX;
            ycurprev$$module$synpdf = measureY;
            scrollYCurPrev$$module$synpdf = measureScrollY;

            var maatlooperStyle = this.maatloper[0].style;
            const canvasX = pageLeftInNotation(measureBox.page ?? 1);
            const measureLeft = canvasX + measureX;
            const measureRight = measureLeft + measureWidth;
            maatlooperStyle.left = measureLeft + "px";
            maatlooperStyle.top = measureY + "px";
            maatlooperStyle.width = measureWidth + "px";
            maatlooperStyle.height = measureHeight + "px";
            if ([measureBox.ytl, measureBox.ytr, measureBox.ybl, measureBox.ybr].every(function (coordinate) { return typeof coordinate === "number"; })) {
                const clipPolygon = 'polygon(' +
                    '0px ' + (measureBox.ytl - measureBox.y) + 'px,' +
                    measureWidth + 'px ' + (measureBox.ytr - measureBox.y) + 'px,' +
                    measureWidth + 'px ' + (measureBox.ybr - measureBox.y) + 'px,' +
                    '0px ' + (measureBox.ybl - measureBox.y) + 'px)';
                maatlooperStyle.clipPath = clipPolygon;
                maatlooperStyle.webkitClipPath = clipPolygon;
            } else {
                maatlooperStyle.clipPath = '';
                maatlooperStyle.webkitClipPath = '';
            }

            // Handle linkedBoxes for split measures
            $('.linked-maatloper').remove();  // Clear old linked highlights
            if (measureBox.linkedBoxes && measureBox.linkedBoxes.length > 0) {
                for (var linkedBoxIndex = 0; linkedBoxIndex < measureBox.linkedBoxes.length; linkedBoxIndex++) {
                    var linkedBox = measureBox.linkedBoxes[linkedBoxIndex];
                    var linkedCanvasX = pageLeftInNotation(linkedBox.page ?? measureBox.page ?? 1);
                    var linkedCanvasY = pageTopInNotation(linkedBox.page ?? measureBox.page ?? 1);

                    // If page not rendered yet, skip drawing linked box
                    if (linkedCanvasY === null) continue;

                    var topPos = (typeof linkedBox.relativeY !== 'undefined')
                        ? (linkedCanvasY + linkedBox.relativeY)
                        : (linkedBox.y); // Fallback for old data or if relativeY missing (shouldn't happen with new knip)

                    var linkedDiv = $('<div class="linked-maatloper demaat"/>').css({
                        position: 'absolute',
                        left: (linkedCanvasX + linkedBox.x) + 'px',
                        top: topPos + 'px',
                        width: linkedBox.w + 'px',
                        height: linkedBox.h + 'px',
                        background: globalHighlightColor,  // Same as main maatloper
                        opacity: 0.2,  // Same as main maatloper
                        pointerEvents: 'none',
                        zIndex: 2  // Same as main maatloper
                    });
                    if ([linkedBox.ytl, linkedBox.ytr, linkedBox.ybl, linkedBox.ybr].every(function (coordinate) { return typeof coordinate === 'number'; })) {
                        var linkedClipPolygon = 'polygon(' +
                            '0px ' + (linkedBox.ytl - linkedBox.y) + 'px,' +
                            linkedBox.w + 'px ' + (linkedBox.ytr - linkedBox.y) + 'px,' +
                            linkedBox.w + 'px ' + (linkedBox.ybr - linkedBox.y) + 'px,' +
                            '0px ' + (linkedBox.ybl - linkedBox.y) + 'px)';
                        linkedDiv.css({
                            clipPath: linkedClipPolygon,
                            webkitClipPath: linkedClipPolygon
                        });
                    }
                    $('#notation-scroll').append(linkedDiv);  // Same container as main maatloper
                }
            }

            $('.demaat').hide();
            if (canShowDemaat) {
                $('.demaat').show();
            }

            var notationEl = document.getElementById('notation-scroll');
            var viewportWidth = notationEl.clientWidth;
            var viewportHeight = notationEl.clientHeight;
            var currentScrollLeft = notationEl.scrollLeft;
            var currentScrollTop = notationEl.scrollTop;
            var targetScrollTop = currentScrollTop;
            var targetScrollLeft = currentScrollLeft;
            var marginX = Math.min(200, Math.max(0, (viewportWidth - measureWidth) / 2));

            // Determine if we're at a line end and scrolled right
            var isLineEndReset = currentScrollLeft > 0 && distanceToScrollX < -500; // Big leftward jump
            var useInstantScroll = isLineEndReset || scrollFlag === 1;

            const inTwoUp = notationEl.classList.contains('two-up');

            if (!inTwoUp) {
                // Navigation also checks visibility in case a previous animation
                // or manual scroll left the destination outside the viewport.
                if (followVertically && (distanceToScrollY !== 0 || measureY < currentScrollTop ||
                    measureY + Math.min(measureHeight, viewportHeight) > currentScrollTop + viewportHeight)) {
                    targetScrollTop = measureScrollY - this.tmargin;
                    useInstantScroll ||= Math.abs(distanceToScrollY) > 500;
                }
            } else if (followVertically) {
                const curPage = measureBox.page ?? 1;
                // 1-based spreads are (1|2), (3|4), ... . Start from the
                // spread anchor, then keep the selected measure visible at zoom.
                const spreadStart = (curPage % 2 === 0) ? curPage - 1 : curPage;
                const desiredLeft = pageLeftInNotation(spreadStart);
                const anchor = document.getElementById('canvas' + spreadStart);
                const needHorizSnap = Math.abs(currentScrollLeft - desiredLeft) > 8;
                const needVertSnap = !!anchor && Math.abs(anchor.offsetTop - currentScrollTop) > 8;

                if (twoUpInitialScrollPending || needHorizSnap || needVertSnap) {
                    if (anchor) targetScrollTop = anchor.offsetTop;
                    targetScrollLeft = desiredLeft;
                    useInstantScroll = true;
                    twoUpInitialScrollPending = false;
                }
                window.__twoUpPrevPage = curPage;
            }

            // Keep the whole shaded box in view when it fits. Only override
            // the guide and the top-edge clamp for oversized systems.
            if (followVertically) {
                const bottomTarget = updateSystemAlignment(measureBox, notationEl);
                targetScrollTop = bottomTarget ?? Math.max(0, Math.min(measureY,
                    Math.max(targetScrollTop, measureY + Math.min(measureHeight, viewportHeight) - viewportHeight)));
            }
            if (measureLeft < targetScrollLeft + marginX) {
                targetScrollLeft = Math.max(0, measureLeft - marginX);
            } else if (measureRight > targetScrollLeft + viewportWidth - marginX) {
                targetScrollLeft = Math.min(measureLeft, measureRight - viewportWidth + marginX);
            }
            useInstantScroll ||= Math.abs(currentScrollLeft - targetScrollLeft) > 500;

            // One native scroll must own both axes. Separate smooth scrollTop
            // and scrollLeft assignments cancel each other's animation.
            scrollNotationTo$$module$synpdf(targetScrollTop, targetScrollLeft, useInstantScroll);
        }
    }
};

// The draggable guide only applies when the score isn't following the bottom staff.
function updateSystemAlignment(measureBox, scroller) {
    const viewportHeight = scroller.clientHeight;
    const alignBottom = viewportHeight > 0 && measureBox.h > viewportHeight &&
        document.getElementById('align-tall-systems-bottom')?.checked;
    setRollijnVisible(!scroller.classList.contains('two-up') && !alignBottom);
    if (!alignBottom) return null;
    const padding = 100;
    return measureBox.y + measureBox.h - viewportHeight + padding;
}

function setRollijnVisible(show) {
    const scrollGuide = document.getElementById('rollijn');
    if (!scrollGuide) return;
    // Keep it laid out so .offset() calls don’t break
    scrollGuide.style.visibility = show ? 'visible' : 'hidden';
    scrollGuide.style.pointerEvents = show ? '' : 'none';
}

function bindScoreCheckbox(id, storageKey, apply) {
    const checkbox = document.getElementById(id);
    if (!checkbox) return;
    try {
        checkbox.checked = localStorage.getItem(storageKey) === '1';
    } catch (error) { /* Storage may be disabled. */ }
    apply(checkbox.checked);
    checkbox.addEventListener('change', () => {
        try {
            localStorage.setItem(storageKey, checkbox.checked ? '1' : '0');
        } catch (error) { /* The choice still applies to the current session. */ }
        apply(checkbox.checked);
    });
}

function initScoreSettings() {
    bindScoreCheckbox('align-tall-systems-bottom', 'alignTallSystemsBottom', () => {
        // Apply immediately, even when paused on an already highlighted measure.
        const scroller = deNot$$module$synpdf;
        const measure = deMaten$$module$synpdf[demix$$module$synpdf];
        if (!msc_wz$$module$synpdf || !scroller || !measure || measure.h <= scroller.clientHeight) return;
        const bottomTarget = updateSystemAlignment(measure, scroller);
        scrollNotationTo$$module$synpdf(bottomTarget ?? measure.y, scroller.scrollLeft, true);
    });
    bindScoreCheckbox('hide-shader-playing', 'hideShaderPlaying', hide => {
        deNot$$module$synpdf.classList.toggle('hide-playback-shader', hide);
    });
}

let clickedMeasureTimer;
function previewClickedMeasure() {
    const scroller = deNot$$module$synpdf;
    if (!scroller.classList.contains('score-playing') || !scroller.classList.contains('hide-playback-shader')) return;
    // A seek during playback doesn't always emit a new play event.
    clearTimeout(clickedMeasureTimer);
    scroller.classList.add('show-clicked-measure');
    clickedMeasureTimer = setTimeout(() => scroller.classList.remove('show-clicked-measure'), 500);
}

function setShaderPlaying(playing) {
    const scroller = deNot$$module$synpdf;
    if (!scroller) return;
    scroller.classList.toggle('score-playing', playing);
    if (!playing) {
        clearTimeout(clickedMeasureTimer);
        scroller.classList.remove('show-clicked-measure');
    }
}

function scrollNotationTo$$module$synpdf(targetY, targetX, instant) {
    var notation = deNot$$module$synpdf;
    targetY = Math.round(targetY);
    targetX = Math.round(targetX);
    if (notation.scrollTop !== targetY || notation.scrollLeft !== targetX) {
        if (instant && typeof markProgrammaticScroll === 'function') {
            markProgrammaticScroll(targetY);
        }
        notation.style["scroll-behavior"] = instant ? "auto" : "smooth";
        notation.scrollTo({ top: targetY, left: targetX, behavior: instant ? "instant" : "smooth" });
    }
}

Wijzer$$module$synpdf.prototype.x2time = function (clickX, clickY, isLongPress, shiftKey) {
    var measureIndex;

    // Check whether the notation-space click is within a measure box.
    function isClickInBox(box, clickX, clickY, pageOffset) {
        const boxLeft = (box.x + pageOffset);
        const boxRight = boxLeft + box.w;
        const boxTop = box.y;
        const boxBottom = box.y + box.h;
        return !(clickY > boxBottom || clickX > boxRight || clickX < boxLeft || clickY < boxTop);
    }

    for (measureIndex = 0; measureIndex < deMaten$$module$synpdf.length; ++measureIndex) {
        var measureBox = deMaten$$module$synpdf[measureIndex];
        const pageOffset = pageLeftInNotation(measureBox.page ?? 1);
        const exLeft = (measureBox.x + pageOffset);
        const exRight = exLeft + measureBox.w;

        // Check main measure box
        let isInMeasure = isClickInBox(measureBox, clickX, clickY, pageOffset);
        let clickedBox = measureBox;  // Track which box was clicked
        let clickedBoxOffset = pageOffset;  // Track the page offset of clicked box

        // Also check linkedBoxes (for split measures)
        if (!isInMeasure && measureBox.linkedBoxes) {
            for (let linkedBoxIndex = 0; linkedBoxIndex < measureBox.linkedBoxes.length; linkedBoxIndex++) {
                const linkedBox = measureBox.linkedBoxes[linkedBoxIndex];
                const linkedPageOffset = pageLeftInNotation(linkedBox.page ?? measureBox.page ?? 1);
                const linkedPageTop = pageTopInNotation(linkedBox.page ?? measureBox.page ?? 1) ?? 0;

                // Create a temporary box with corrected Y coordinates using relativeY
                const adjustedBox = {
                    x: linkedBox.x,
                    w: linkedBox.w,
                    h: linkedBox.h,
                    y: (typeof linkedBox.relativeY !== 'undefined')
                        ? (linkedPageTop + linkedBox.relativeY)
                        : linkedBox.y,
                    printedMeasure: linkedBox.printedMeasure
                };

                if (isClickInBox(adjustedBox, clickX, clickY, linkedPageOffset)) {
                    isInMeasure = true;
                    clickedBox = adjustedBox;  // Use the linked box for calculations
                    clickedBoxOffset = linkedPageOffset;
                    break;
                }
            }
        }

        if (isInMeasure) {
            const clickedBoxLeft = clickedBox.x + clickedBoxOffset;

            if (clickX < clickedBoxLeft) {
                keyDown$$module$synpdf({
                    key: " "
                });
                break;
            }
            if (opt$$module$synpdf.synbox) {
                if (isLongPress) {
                    this.setRepeat(measureIndex);
                    break;
                }
                if (!msc_wz$$module$synpdf.paused) {
                    this.keySync(0);
                    break;
                }
            }
            currentMeasureIndex = measureIndex;

            // Find the matching time entry - if shiftKey, find LAST occurrence (for repeats)
            var timeIndex = -1;
            var matchCount = 0;
            var clickedPrinted = clickedBox?.printedMeasure;
            for (var searchIdx = 0; searchIdx < deTijden$$module$synpdf.length; ++searchIdx) {
                var candidateMix = deTijden$$module$synpdf[searchIdx].mix;
                if (measureIndex == candidateMix ||
                    (typeof SynpdfPartJumps !== 'undefined' && (
                        (clickedPrinted !== undefined && SynpdfPartJumps.containsPrintedMeasure)
                            ? SynpdfPartJumps.containsPrintedMeasure(deMaten$$module$synpdf[candidateMix], clickedPrinted)
                            : SynpdfPartJumps.samePrintedMeasure(deMaten$$module$synpdf, measureIndex, candidateMix)
                    ))) {
                    matchCount++;
                    if (shiftKey) {
                        timeIndex = searchIdx; // Keep updating to get the last one
                    } else if (timeIndex === -1) {
                        timeIndex = searchIdx; // Take the first one
                        break;
                    }
                }
            }

            if (timeIndex >= 0) {
                var selectedTimeIndex = timeIndex;
                currentMeasureIndex = deTijden$$module$synpdf[selectedTimeIndex].mix;
                var measureStartTime = deTijden$$module$synpdf[selectedTimeIndex].t;
                currentMeasureTime = measureStartTime;
                previewClickedMeasure();
                window.__lastMeasureClickTime = Date.now(); // Track when user clicked on a measure
                var nextMeasureTime = selectedTimeIndex < deTijden$$module$synpdf.length - 1 ? deTijden$$module$synpdf[selectedTimeIndex + 1].t : measureStartTime + 2;
                // Use clicked box dimensions for position calculation
                var interpolatedTime = measureStartTime + (nextMeasureTime - measureStartTime) * (clickX - clickedBox.x - clickedBoxOffset) / clickedBox.w;
                const targetMediaTime = (opt$$module$synpdf.lncsr ? interpolatedTime : measureStartTime + TOFF$$module$synpdf) + offset$$module$synpdf;
                window.__pendingMeasureClickMediaTime = targetMediaTime;
                if (elmed$$module$synpdf.getPlayerState() === 5) {
                    elmed$$module$synpdf.seekTo(targetMediaTime);
                    msc_wz$$module$synpdf.time2x(targetMediaTime - offset$$module$synpdf);
                } else {
                    isLongPress ? opt$$module$synpdf.loop && this.doLoopTag(clickX, clickedBox.y, interpolatedTime, measureStartTime, nextMeasureTime, {
                        x1: clickedBox.x + clickedBoxOffset,
                        x2: clickedBox.x + clickedBoxOffset + clickedBox.w
                    }) : playPause2$$module$synpdf(!1, targetMediaTime);
                }
            }
            break;
        }
    }
};

function seekToMovementMix$$module$synpdf(mix) {
    if (!Number.isInteger(mix) || mix < 0) return false;
    if (!Array.isArray(deTijden$$module$synpdf) || !deTijden$$module$synpdf.length) return false;
    var timeIndex = deTijden$$module$synpdf.findIndex(function (entry) { return entry && entry.mix === mix; });
    if (timeIndex < 0) return false;
    var entry = deTijden$$module$synpdf[timeIndex];
    var measureStartTime = entry.t;
    currentMeasureIndex = entry.mix;
    currentMeasureTime = measureStartTime;
    if (typeof previewClickedMeasure === 'function') previewClickedMeasure();
    window.__lastMeasureClickTime = Date.now();
    var targetMediaTime = measureStartTime + TOFF$$module$synpdf + offset$$module$synpdf;
    window.__pendingMeasureClickMediaTime = targetMediaTime;
    if (typeof document !== 'undefined' && document.getElementById('notation-scroll')?.classList.contains('two-up')) {
        window.twoUpInitialScrollPending = true;
        window.__twoUpPrevPage = undefined;
    }
    if (elmed$$module$synpdf && yubchk$$module$synpdf && typeof elmed$$module$synpdf.getPlayerState === 'function' && elmed$$module$synpdf.getPlayerState() === 5) {
        elmed$$module$synpdf.seekTo(targetMediaTime);
        msc_wz$$module$synpdf && msc_wz$$module$synpdf.time2x(targetMediaTime - offset$$module$synpdf);
    } else if (elmed$$module$synpdf) {
        playPause2$$module$synpdf(!1, targetMediaTime);
    } else {
        msc_wz$$module$synpdf && msc_wz$$module$synpdf.time2x(targetMediaTime - offset$$module$synpdf);
    }
    return true;
}
if (typeof window !== 'undefined') {
    window.seekToMovementMix$$module$synpdf = seekToMovementMix$$module$synpdf;
}

function getRecentMeasureClickMediaTime$$module$synpdf() {
    if (typeof window.__lastMeasureClickTime === 'undefined' ||
        Date.now() - window.__lastMeasureClickTime >= 2000 ||
        typeof window.__pendingMeasureClickMediaTime !== 'number') {
        return null;
    }
    return window.__pendingMeasureClickMediaTime;
}

function clearRecentMeasureClickMediaTime$$module$synpdf() {
    window.__lastMeasureClickTime = undefined;
    window.__pendingMeasureClickMediaTime = undefined;
}

function primeMeasureClickPlaybackStart$$module$synpdf(mediaTime) {
    window.__measureClickPlayMediaTime = mediaTime;
    window.__measureClickPlaySuppressUntil = Date.now() + 1200;
    if (msc_wz$$module$synpdf) {
        msc_wz$$module$synpdf.time2x(mediaTime - offset$$module$synpdf);
    }
}

function findCurrentMeasureTime() {
    return new Promise((resolve, reject) => {
        let measureTime;
        for (let timelineIndex = 0; timelineIndex < deTijden$$module$synpdf.length; timelineIndex++) {
            if (demix$$module$synpdf === deTijden$$module$synpdf[timelineIndex].mix) {
                measureTime = deTijden$$module$synpdf[timelineIndex].t;
                currentMeasureTime = measureTime;
                resolve();
                break;
            }
        }
        reject("Measure time not found");
    });
}



// No wrap-around on measure navigation
Wijzer$$module$synpdf.prototype.goMsre = function (next) {
    if (0 == deTijden$$module$synpdf.length) return;

    // normalize current index
    if (typeof detix$$module$synpdf !== "number" || isNaN(detix$$module$synpdf))
        detix$$module$synpdf = 0;

    const lastIx = deTijden$$module$synpdf.length - 1;

    if (next) {
        // Right arrow → clamp at last
        if (detix$$module$synpdf >= lastIx) {
            detix$$module$synpdf = lastIx;  // stay on last measure
            return;
        }
        detix$$module$synpdf++;
    } else {
        // Left arrow → clamp at first
        if (detix$$module$synpdf <= 0) {
            detix$$module$synpdf = 0;       // stay on first measure
            return;
        }
        detix$$module$synpdf--;
    }

    playPause2$$module$synpdf(
        !1,
        deTijden$$module$synpdf[detix$$module$synpdf].t + TOFF$$module$synpdf + offset$$module$synpdf
    );
};

// 1-based page index + linear wrap (…1→2→3→…)
Wijzer$$module$synpdf.prototype.goUpDown = function (isDown, isPageJump, keyEvent) {
    if (keyEvent && (keyEvent.altKey || keyEvent.ctrlKey || keyEvent.shiftKey || keyEvent.metaKey)) return;
    keyEvent && keyEvent.preventDefault && keyEvent.preventDefault();
    if (!deMaten$$module$synpdf || !deMaten$$module$synpdf.length) return;

    const pageOf = (measureBox) => (measureBox && measureBox.page != null) ? measureBox.page : 1; // 1-based

    const rowKeyOf = (measureBox) => (measureBox && typeof measureBox.scrollY === "number") ? measureBox.scrollY : measureBox.y;

    const collectRows = (pageIdx) => {
        const set = Object.create(null);
        for (let measureIndex = 0; measureIndex < deMaten$$module$synpdf.length; measureIndex++) {
            const measureBox = deMaten$$module$synpdf[measureIndex];
            if (pageOf(measureBox) === pageIdx) set[rowKeyOf(measureBox)] = 1;
        }
        return Object.keys(set).map(Number).sort((leftRowY, rightRowY) => leftRowY - rightRowY);
    };

    const cur = deMaten$$module$synpdf[demix$$module$synpdf];
    let curPage = pageOf(cur);

    let rows = collectRows(curPage);
    if (!rows.length) return;

    // row containing current system scroll anchor
    let rowIdx = 0;
    const curRowKey = rowKeyOf(cur);
    while (rowIdx < rows.length && rows[rowIdx] < curRowKey) rowIdx++;

    const pageCount = (pdfDoc$$module$synpdf && pdfDoc$$module$synpdf.numPages) || nPage$$module$synpdf || 1;

    let targetPage = curPage;
    let targetRowKey;

    if (isPageJump) {
        // Jump to previous/next actual PDF page
        const pageCount = (pdfDoc$$module$synpdf && pdfDoc$$module$synpdf.numPages) || nPage$$module$synpdf || 1;
        if (isDown) {
            // PageDown - go to next page
            if (curPage < pageCount) {
                targetPage = curPage + 1;
                rows = collectRows(targetPage);
                if (!rows.length) return;
                targetRowKey = rows[0]; // first row of next page
            } else {
                // Already on last page - stay on last row
                targetPage = curPage;
                targetRowKey = rows[rows.length - 1];
            }
        } else {
            // PageUp - go to previous page
            if (curPage > 1) {
                targetPage = curPage - 1;
                rows = collectRows(targetPage);
                if (!rows.length) return;
                targetRowKey = rows[0]; // first row of previous page
            } else {
                // Already on first page - stay on first row
                targetPage = curPage;
                targetRowKey = rows[0];
            }
        }
    } else {
        if (isDown) {
            if (rowIdx < rows.length - 1) {
                targetRowKey = rows[rowIdx + 1];
            } else {
                if (curPage + 1 > pageCount) {
                    // clamp at the last row of the last page
                    targetPage = curPage;
                    targetRowKey = rows[rows.length - 1];
                } else {
                    targetPage = curPage + 1;
                    rows = collectRows(targetPage);
                    if (!rows.length) return;
                    targetRowKey = rows[0];
                }
            }
        } else {
            if (rowIdx > 0) {
                targetRowKey = rows[rowIdx - 1];
            } else {
                if (curPage - 1 < 1) {
                    // clamp at the first row of the first page
                    targetPage = curPage;
                    targetRowKey = rows[0];
                } else {
                    targetPage = curPage - 1;
                    rows = collectRows(targetPage);
                    if (!rows.length) return;
                    targetRowKey = rows[rows.length - 1];
                }
            }
        }
    }

    // safe X inside a measure on the target row (avoid indent no-ops)
    function pickTargetMeasure(targetPage, targetRowKey, preferInnerX) {
        const candidates = [];
        for (let measureIndex = 0; measureIndex < deMaten$$module$synpdf.length; measureIndex++) {
            const measureBox = deMaten$$module$synpdf[measureIndex];
            if (pageOf(measureBox) !== targetPage) continue;
            if (Math.abs(rowKeyOf(measureBox) - targetRowKey) <= 2) candidates.push(measureBox);
        }
        if (!candidates.length) {
            // No measures on target row - find any on target page
            for (let measureIndex = 0; measureIndex < deMaten$$module$synpdf.length; measureIndex++) {
                const measureBox = deMaten$$module$synpdf[measureIndex];
                if (pageOf(measureBox) === targetPage) return measureBox;
            }
            return null;
        }

        // Sort candidates by X position to find leftmost/rightmost
        candidates.sort((leftMeasure, rightMeasure) => leftMeasure.x - rightMeasure.x);
        const leftmost = candidates[0];
        const rightmost = candidates[candidates.length - 1];

        // If preferred X is left of the leftmost measure, use the leftmost measure's center
        if (preferInnerX < leftmost.x) {
            return leftmost;
        }

        // If preferred X is right of the rightmost measure, use the rightmost measure's center
        if (preferInnerX > rightmost.x + rightmost.w) {
            return rightmost;
        }

        // Find the closest measure to the preferred X
        let best = candidates[0], bestDist = Math.abs((best.x + best.w * 0.5) - preferInnerX);
        for (let candidateIndex = 1; candidateIndex < candidates.length; candidateIndex++) {
            const measureCenterX = candidates[candidateIndex].x + candidates[candidateIndex].w * 0.5;
            const distance = Math.abs(measureCenterX - preferInnerX);
            if (distance < bestDist) { bestDist = distance; best = candidates[candidateIndex]; }
        }

        return best;
    }

    const preferInnerX = cur.x + cur.w * 0.5;
    const targetMeasure = pickTargetMeasure(targetPage, targetRowKey, preferInnerX);
    if (!targetMeasure) return;
    const pageLeft = pageLeftInNotation(targetPage);
    const absX = pageLeft + Math.min(targetMeasure.x + targetMeasure.w - 1, Math.max(targetMeasure.x + 1, preferInnerX));
    const targetY = targetMeasure.y + Math.min(targetMeasure.h - 1, Math.max(2, targetMeasure.h * 0.5));
    this.x2time(absX, targetY, !1, false);
};

Wijzer$$module$synpdf.prototype.changeTimesKeyb = function (timeDelta) {
    if (!(detix$$module$synpdf >= deTijden$$module$synpdf.length - 1)) {
        var nextTimeEntry = deTijden$$module$synpdf[detix$$module$synpdf + 1];
        nextTimeEntry.t += timeDelta;
        nextTimeEntry.t = Math.round(1E3 * nextTimeEntry.t) / 1E3
    }
};
Wijzer$$module$synpdf.prototype.changeOffset = function (offsetDelta) {
    offset$$module$synpdf += offsetDelta;
    offset$$module$synpdf = Math.round(1E3 * offset$$module$synpdf) / 1E3;
    for (var timelineIndex = 1; timelineIndex < deTijden$$module$synpdf.length; ++timelineIndex) {
        var timeEntry = deTijden$$module$synpdf[timelineIndex];
        timeEntry.t -= offsetDelta;
        timeEntry.t = Math.round(1E3 * timeEntry.t) / 1E3
    }
};

Wijzer$$module$synpdf.prototype.setTmargin = function () {
    const scroller = document.getElementById('notation-scroll');
    const measureBox = deMaten$$module$synpdf[demix$$module$synpdf] || deMaten$$module$synpdf[0];
    if (!scroller || !measureBox) return;
    var notationTop = $("#notation-scroll").offset().top,
        guideTop = $("#rollijn").offset().top;
    guideTop < notationTop && (guideTop = notationTop + 15, $("#rollijn").css("top", guideTop + "px"));
    guideTop > measureBox.y + notationTop && (guideTop = notationTop + measureBox.y - dottedHeight$$module$synpdf, $("#rollijn").css("top", guideTop + "px"));
    var notationHeight = $("#notation-scroll").height();
    guideTop + 2 * dottedHeight$$module$synpdf > notationTop + notationHeight && (guideTop = notationTop + notationHeight - 2 * dottedHeight$$module$synpdf, $("#rollijn").css("top", guideTop + "px"));
    this.tmargin = dottedHeight$$module$synpdf + guideTop - notationTop;
    const bottomTarget = updateSystemAlignment(measureBox, scroller);
    if (bottomTarget !== null) {
        doeRol$$module$synpdf(bottomTarget, 1);
    } else if (!scroller.classList.contains('two-up')) {
        doeRol$$module$synpdf(measureBox.y - this.tmargin, 1);
    }
};

Wijzer$$module$synpdf.prototype.compCountIn = function () {
    var countIn = {
        time: 2.5,
        num: 4
    },
        beatSettings = opt$$module$synpdf.bpmsr.split("-").map(function (setting) {
            return parseInt(setting)
        });
    countIn.time = (deTijden$$module$synpdf[detix$$module$synpdf + 1].t - deTijden$$module$synpdf[detix$$module$synpdf].t) / beatSettings[0];
    countIn.num = beatSettings[0];
    return arecordingFullData
};


function DummyPlayer$$module$synpdf() {
    this.paused = !0;
    this.currentTime = 0;
    this.klok = -1;
    this.step = 200;
    this.playing = 0;
}
DummyPlayer$$module$synpdf.prototype.pause = function () {
    this.clearKlok();
    this.paused = !0;
    setShaderPlaying(false);
    this.klok = -1;
};
DummyPlayer$$module$synpdf.prototype.play = function () {
    this.paused = !1;
    setShaderPlaying(true);
    // Re-show measure highlight if it was hidden during annotation mode zoom
    $('.demaat').show();
    $('.linked-maatloper').show();
    if (-1 == this.klok) {
        var player = this;
        this.setKlok(function () {
            player.currentTime += player.step / 1E3;
            tick$$module$synpdf()
        }, this.step)
    }
};

DummyPlayer$$module$synpdf.prototype.setKlok = function (callback, intervalMs) {
    -1 != this.klok && clearInterval(this.klok);
    this.klok = callback ? setInterval(callback, intervalMs) : -1;
    this.paused = !1
};
DummyPlayer$$module$synpdf.prototype.clearKlok = function () {
    -1 != this.klok && clearInterval(this.klok);
    this.klok = -1;
    this.paused = !0;
    tick$$module$synpdf()
};

function setPagenum$$module$synpdf(pageEvent) {
    1 > opt$$module$synpdf.pagenum && (opt$$module$synpdf.pagenum = pdfDoc$$module$synpdf.numPages);
    opt$$module$synpdf.pagenum > pdfDoc$$module$synpdf.numPages && (opt$$module$synpdf.pagenum = 1);
    $("#pagenum").val(opt$$module$synpdf.pagenum);
    elmed$$module$synpdf.currentTime = 0;
    pageNumChanged$$module$synpdf = 1;
    resizePdfSyn$$module$synpdf()
}

function doeRol$$module$synpdf(scrollTop, instantScroll) {
    if (0 > scrollTop) {
        var measureBox = deMaten$$module$synpdf[demix$$module$synpdf] || deMaten$$module$synpdf[0];
        deNot$$module$synpdf.scrollTop = 0;
        $("#rollijn").css("top", measureBox.y + $("#notation-scroll").offset().top - dottedHeight$$module$synpdf - 1);
        msc_wz$$module$synpdf && msc_wz$$module$synpdf.setTmargin();
    } else {
        scrollTop = Math.round(scrollTop);
        if (deNot$$module$synpdf.scrollTop != scrollTop) {
            if (scrollFlag === 1) {
                deNot$$module$synpdf.style["scroll-behavior"] = "auto";
                deNot$$module$synpdf.scrollTop = scrollTop;
            }
            else {
                deNot$$module$synpdf.style["scroll-behavior"] = instantScroll ? "auto" : "smooth";
                deNot$$module$synpdf.scrollTop = scrollTop;
            }
        }
    }
}


function knip$$module$synpdf(canvas, pageMetricArray, cumulativeHeight, pageNum) {
    let parsedPageMetricArr = JSON.parse(JSON.stringify(pageMetricArray.cxs));
    let pageBarlineArray = JSON.parse(JSON.stringify(pageMetricArray.bxs));
    parsedPageMetricArr.forEach(function (staffSystem) {
        //convert each page's staff line pixel coordinates so they are relative to total pdf height
        staffSystem.cs = staffSystem.cs.map(function (staffLineLoc) {
            return 1 * staffLineLoc + cumulativeHeight;
        });
        if (Array.isArray(staffSystem.csl)) {
            staffSystem.csl = staffSystem.csl.map(function (staffLineLoc) {
                return 1 * staffLineLoc + cumulativeHeight;
            });
        }
        if (Array.isArray(staffSystem.csr)) {
            staffSystem.csr = staffSystem.csr.map(function (staffLineLoc) {
                return 1 * staffLineLoc + cumulativeHeight;
            });
        }
    });
    function getSystemEdgeLines(system) {
        var staffLines = Array.isArray(system.cs) ? system.cs.slice() : [];
        function normalizeEdgeLines(edgeLines) {
            if (!Array.isArray(edgeLines) || edgeLines.length < 2) return null;
            if (staffLines.length === 2 && edgeLines.length > 2) {
                return [edgeLines[0], edgeLines[edgeLines.length - 1]];
            }
            return edgeLines.slice();
        }
        var leftStaffLines = normalizeEdgeLines(system.csl);
        var rightStaffLines = normalizeEdgeLines(system.csr);
        if ((!leftStaffLines || !rightStaffLines || leftStaffLines.length !== rightStaffLines.length) && staffLines.length >= 2) {
            leftStaffLines = staffLines.slice();
            rightStaffLines = staffLines.slice();
        }
        if ((!leftStaffLines || !rightStaffLines || leftStaffLines.length !== rightStaffLines.length) && staffLines.length < 2) {
            leftStaffLines = null;
            rightStaffLines = null;
        }
        if (staffLines.length < 2 && leftStaffLines && rightStaffLines && leftStaffLines.length === rightStaffLines.length) {
            staffLines = leftStaffLines.map(function (leftY, index) {
                return (leftY + rightStaffLines[index]) / 2;
            });
        }
        return {
            cs: staffLines,
            left: leftStaffLines || staffLines.slice(),
            right: rightStaffLines || staffLines.slice()
        };
    }
    function interpolateSystemLine(system, lineIndex, x) {
        var systemBounds = system.xs || { x1: 0, x2: 0 };
        var edges = getSystemEdgeLines(system);
        var left = edges.left[lineIndex];
        var right = edges.right[lineIndex];
        if (typeof left !== 'number' || typeof right !== 'number') return null;
        if (systemBounds.x2 === systemBounds.x1) return left;
        var positionRatio = (x - systemBounds.x1) / (systemBounds.x2 - systemBounds.x1);
        positionRatio = Math.max(0, Math.min(1, positionRatio));
        return left + positionRatio * (right - left);
    }
    for (let systemIndex = 0; systemIndex < parsedPageMetricArr.length; ++systemIndex) {
        //staff means not just one staff but the entire system if applicable
        let system = parsedPageMetricArr[systemIndex];
        let edgeLines = getSystemEdgeLines(system);
        let staff = edgeLines.cs;
        var staffTopLine = staff[0];
        var staffBottomLine = staff[staff.length - 1];
        var staffBarlineArr = pageBarlineArray[systemIndex];
        for (let barlineIndex = 0; barlineIndex < staffBarlineArr.length - 1; ++barlineIndex) {
            // Use absolute values for coordinates (negative = split marker)
            var measureLeftBarline = Math.abs(staffBarlineArr[barlineIndex]);
            var measureRightBarline = Math.abs(staffBarlineArr[barlineIndex + 1]);
            const geometryScale = (window.__deMScale || 1);
            var topLeft = interpolateSystemLine(system, 0, measureLeftBarline);
            var topRight = interpolateSystemLine(system, 0, measureRightBarline);
            var bottomLeft = interpolateSystemLine(system, staff.length - 1, measureLeftBarline);
            var bottomRight = interpolateSystemLine(system, staff.length - 1, measureRightBarline);
            if ([topLeft, topRight, bottomLeft, bottomRight].some(function (coordinate) { return typeof coordinate !== 'number'; })) {
                topLeft = topRight = staffTopLine;
                bottomLeft = bottomRight = staffBottomLine;
            }
            var boxTop = Math.min(topLeft, topRight, bottomLeft, bottomRight);
            var boxBottom = Math.max(topLeft, topRight, bottomLeft, bottomRight);

            // If LEFT barline is negative, this is a continuation segment
            // Add it to the previous measure's linkedBoxes instead of creating new entry
            if (staffBarlineArr[barlineIndex] < 0 && deMaten$$module$synpdf.length > 0) {
                var prevMeasure = deMaten$$module$synpdf[deMaten$$module$synpdf.length - 1];
                if (!prevMeasure.linkedBoxes) {
                    prevMeasure.linkedBoxes = [];
                }
                prevMeasure.linkedBoxes.push({
                    x: (measureLeftBarline * geometryScale),
                    y: (boxTop * geometryScale),
                    scrollY: (staffTopLine * geometryScale),
                    relativeY: ((boxTop - cumulativeHeight) * geometryScale),
                    w: ((measureRightBarline - measureLeftBarline) * geometryScale),
                    h: ((boxBottom - boxTop) * geometryScale),
                    ytl: (topLeft * geometryScale),
                    ytr: (topRight * geometryScale),
                    ybl: (bottomLeft * geometryScale),
                    ybr: (bottomRight * geometryScale),
                    page: pageNum
                });
                prevMeasure.split = true;
                continue;
            }

            // Normal measure - create new entry
            var isSplit = staffBarlineArr[barlineIndex + 1] < 0;
            deMaten$$module$synpdf.push({
                x: (measureLeftBarline * geometryScale),
                y: (boxTop * geometryScale),
                scrollY: (staffTopLine * geometryScale),
                relativeY: ((boxTop - cumulativeHeight) * geometryScale),
                w: ((measureRightBarline - measureLeftBarline) * geometryScale),
                h: ((boxBottom - boxTop) * geometryScale),
                ytl: (topLeft * geometryScale),
                ytr: (topRight * geometryScale),
                ybl: (bottomLeft * geometryScale),
                ybr: (bottomRight * geometryScale),
                page: pageNum,
                split: isSplit
            });
        }
    }
    return canvas
}

function addDummySys$$module$synpdf(geometryOnly) {
    // Guard: PDF never loaded (stalled/failed download) leaves Cs/deMaten empty.
    // Without this, reading the last system's bounds masks the real PDF error.
    if (!Array.isArray(Cs$$module$synpdf) || !Cs$$module$synpdf.length) return;
    if (!Array.isArray(deMaten$$module$synpdf) || !deMaten$$module$synpdf.length) return;
    if (!Array.isArray(deTijden$$module$synpdf) || !deTijden$$module$synpdf.length) return;
    var lastSystem = Cs$$module$synpdf[Cs$$module$synpdf.length - 1],
        rightEdge = lastSystem && lastSystem.xs ? lastSystem.xs.x2 : null;
    if (typeof rightEdge !== 'number') return;
    Cs$$module$synpdf.push({
        cs: [lastSystem.cs[0], lastSystem.cs[lastSystem.cs.length - 1]],
        csl: Array.isArray(lastSystem.csl) ? lastSystem.csl.slice() : [lastSystem.cs[0], lastSystem.cs[lastSystem.cs.length - 1]],
        csr: Array.isArray(lastSystem.csr) ? lastSystem.csr.slice() : [lastSystem.cs[0], lastSystem.cs[lastSystem.cs.length - 1]],
        xs: {
            x1: rightEdge,
            x2: rightEdge - 4
        }
    });
    $("#render").toggle(!1);
    if (typeof SynpdfPartJumps !== 'undefined') {
        deMaten$$module$synpdf = SynpdfPartJumps.expandBoxes(deMetriek$$module$synpdf, deMaten$$module$synpdf);
    }
    var lastMeasure = deMaten$$module$synpdf[deMaten$$module$synpdf.length - 1];
    deMaten$$module$synpdf.push({
        x: lastMeasure.x + lastMeasure.w,
        y: lastMeasure.y,
        scrollY: (typeof lastMeasure.scrollY === "number") ? lastMeasure.scrollY : lastMeasure.y,
        w: 2,
        h: lastMeasure.h,
        page: lastMeasure.page   // <-- keep the dummy on the correct page
    });
    if (typeof window !== 'undefined' && typeof window.refreshMovementsSidebar === 'function') {
        window.refreshMovementsSidebar();
    }
    // Live edits reuse the existing timeline, scroll margin, and bottom spacer.
    if (geometryOnly) return;
    var timelineIndex = deTijden$$module$synpdf.length;
    !deTijden$$module$synpdf.at(-1)?.end && timelineIndex < deMaten$$module$synpdf.length && deTijden$$module$synpdf.push({
        t: deTijden$$module$synpdf[timelineIndex - 1].t + 2,
        mix: timelineIndex
    });
    $("#notation-scroll").append('<div id="leeg" style="height:' + bottomSpace$$module$synpdf +
        'px">&nbsp;</div>');
    msc_wz$$module$synpdf && msc_wz$$module$synpdf.setTmargin()
}

function readPdfdoc$$module$synpdf(loadParams, attempt) {
    // Guard: never build shells from a missing/failed PDF doc. Previously this
    // produced cascading `xs` TypeErrors and a blank notation div.
    if (!pdfDoc$$module$synpdf || !Number.isFinite(pdfDoc$$module$synpdf.numPages)) {
        return Promise.reject(new Error('PDF not loaded'));
    }
    const pdfDocument = pdfDoc$$module$synpdf;
    // make sure the first 2-up spread of each new doc refits/re-syncs
    window.__didInitialTwoUpFit = false;
    const scroller = deNot$$module$synpdf;
    const layoutToken = {};
    scroller.__pdfLayoutToken = layoutToken;
    const isCurrent = () => pdfDoc$$module$synpdf === pdfDocument &&
        scroller.__pdfLayoutToken === layoutToken &&
        (!loadParams || isCurrentPdfLoad$$module$synpdf(loadParams, attempt));
    if (scroller?.classList.contains('two-up')) {
        const styles = getComputedStyle(scroller);
        const colGap = parseFloat(styles.columnGap) || 0;
        opt$$module$synpdf.pagewd = Math.max(100, Math.floor((scroller.clientWidth - colGap) / 2));
    } else {
        opt$$module$synpdf.pagewd = scroller.clientWidth;
    }
    schaalMetriek$$module$synpdf();
    Cs$$module$synpdf = [];
    pageStfIx$$module$synpdf = [];
    deMaten$$module$synpdf = [];
    demix$$module$synpdf = 0;
    msc_wz$$module$synpdf = null;
    skipn$$module$synpdf = parseInt(opt$$module$synpdf.skipn);
    rendering$$module$synpdf = 1;

    // Reset caches and observer
    renderingQueue.clear();
    Object.values(activeRenderTasks).forEach(task => task.cancel());
    activeRenderTasks = {};
    renderingStatus = {};
    renderedCanvasesQueue.clear();
    // Release any decoded page bitmaps before discarding the old page cache.
    if (typeof pageCache !== 'undefined' && pageCache) {
        Object.values(pageCache).forEach(entry => {
            if (entry && typeof entry.cleanup === 'function') {
                try { entry.cleanup(); } catch (e) {}
            }
        });
    }
    pageCache = {}; pageView = {};
    if (observer) observer.disconnect();
    initIntersectionObserver();

    // Start the first spread before preparing the remaining layout in batches.
    return buildAllPageShells$$module$synpdf(pdfDocument, isCurrent, loadParams?.startTime).then(function () {
        if (!isCurrent()) return;
        rendering$$module$synpdf = 0;
        addDummySys$$module$synpdf();
        $("#loadingMessage2").hide();
        if (scroller && scroller.classList.contains('two-up')) {
            const prev = window.__TwoUpAllowScaleOnce;
            window.__TwoUpAllowScaleOnce = true;
            try { resizePageFitToHeight(); } finally { window.__TwoUpAllowScaleOnce = prev; }
        } else if (!window.twoUpMode && !window.__didInitialOneUpFit && typeof resizePageFitToWidth === 'function') {
            resizePageFitToWidth();
            window.__didInitialOneUpFit = true;
        }
        // Snap immediately to any deferred seek / mid-piece part switch target
        // without waiting for the next media player tick.
        if (msc_wz$$module$synpdf && msc_wz$$module$synpdf.cursorTime > 0) {
            const prevScrollFlag = typeof scrollFlag !== 'undefined' ? scrollFlag : 0;
            if (typeof scrollFlag !== 'undefined') scrollFlag = 1;
            try {
                msc_wz$$module$synpdf.time2x(msc_wz$$module$synpdf.cursorTime);
            } finally {
                if (typeof scrollFlag !== 'undefined') scrollFlag = prevScrollFlag;
            }
        }
    }).catch(function (error) {
        if (!isCurrent()) return;
        rendering$$module$synpdf = 0;
        throw error;
    });
}

async function buildAllPageShells$$module$synpdf(pdfDocument = pdfDoc$$module$synpdf,
    isCurrent = () => pdfDoc$$module$synpdf === pdfDocument, startTime = 0) {
    let cumulativeHeight = 0;
    const scroller = deNot$$module$synpdf;
    const isTwoUp = scroller?.classList.contains('two-up');
    const rowGap = isTwoUp ? (parseFloat(getComputedStyle(scroller).rowGap) || 0) : 0;
    const spreadSize = isTwoUp ? 2 : 1;
    const cache = pageCache;
    const views = pageView;
    const prefetch = (first, count) => {
        for (let page = first; page < first + count && page <= pdfDocument.numPages; page++) {
            // Surface failures through the ordered builder, rather than an
            // unhandled rejection from an ahead-of-view metadata request.
            getPdfPage$$module$synpdf(pdfDocument, page, cache).catch(() => {});
        }
    };
    const yieldForPaint = () => new Promise(resolve => {
        requestAnimationFrame(() => setTimeout(resolve, 0));
    });
    const jumpTarget = computeInitialPdfJumpTarget$$module$synpdf(pdfDocument, spreadSize, startTime);
    const targetSpreadStart = jumpTarget
        ? (isTwoUp ? jumpTarget.page - ((jumpTarget.page - 1) % 2) : jumpTarget.page)
        : 1;
    const deferredObservedCanvases = [];
    if (scroller) scroller.__initialPdfJumpTarget = jumpTarget;
    let jumpCompleted = !jumpTarget;

    const flushDeferredObservers = () => {
        if (scroller) scroller.__initialPdfJumpTarget = null;
        if (typeof observer !== 'undefined' && observer) {
            for (const c of deferredObservedCanvases) observer.observe(c);
        }
        deferredObservedCanvases.length = 0;
    };

    try {
        for (let pageNumber = 1; pageNumber <= pdfDocument.numPages; pageNumber += spreadSize) {
            if (!isCurrent()) return;
            // Fetch only the initial spread before first paint when starting at page 1.
            // When jumping directly to a later target page, keep the bounded 4-page
            // metadata window active from page 1 so we reach the target spread immediately.
            prefetch(pageNumber, (!jumpTarget && pageNumber === 1) ? spreadSize : 4);
            let rowMaxH = 0;
            const spreadTopY = cumulativeHeight;
            for (let side = 0; side < spreadSize && pageNumber + side <= pdfDocument.numPages; side++) {
                const number = pageNumber + side;
                const page = await getPdfPage$$module$synpdf(pdfDocument, number, cache);
                if (!isCurrent()) return;
                const viewport = page.getViewport({ scale: 1 });
                const cssW = deMetriek$$module$synpdf[0];
                const cssH = cssW * viewport.height / viewport.width;
                views[number] = { w: viewport.width, h: viewport.height, rotation: page.rotate || 0 };
                let canvas = document.createElement('canvas');
                canvas.id = `canvas${number}`;
                canvas.width = 1; canvas.height = 1;
                canvas.style.width = cssW + 'px';
                canvas.style.height = cssH + 'px';
                canvas = compPage$$module$synpdf(canvas, number, cumulativeHeight);
                if (!jumpCompleted) {
                    deferredObservedCanvases.push(canvas);
                }
                // compPage observes every new shell when not deferring for a jump;
                // raster work stays bounded by the render queue and canvas memory budget.
                if (!jumpTarget && pageNumber === 1) {
                    pageRenderPriorities.set(number, 0);
                    renderPageIfNotRendered(number);
                }
                // Release page-level PDF.js streams and avoid keeping every off-screen
                // PDFPageProxy pinned in pageCache across 100+ page scores.
                const isEagerPage = (!jumpTarget && pageNumber === 1) ||
                    (jumpTarget && !jumpCompleted && pageNumber >= targetSpreadStart);
                if (!isEagerPage && cache[number] === page && !pageRenderPriorities.has(number)) {
                    if (typeof page.cleanup === 'function') {
                        try { page.cleanup(); } catch (e) {}
                    }
                    delete cache[number];
                }
                rowMaxH = Math.max(rowMaxH, cssH);
            }
            cumulativeHeight += isTwoUp ? rowMaxH + rowGap : rowMaxH;

            if (jumpTarget && !jumpCompleted && pageNumber >= targetSpreadStart) {
                jumpCompleted = true;
                // Scroll straight to the target spread BEFORE connecting observers so
                // page 1 is never observed, rasterized, or flashed to the user.
                if (scroller && typeof scroller.scrollTop === 'number') {
                    const cssScale = (typeof window !== 'undefined' && window.__cssScale) ? window.__cssScale : 1;
                    const prevBehavior = scroller.style ? scroller.style['scroll-behavior'] : undefined;
                    if (scroller.style) scroller.style['scroll-behavior'] = 'auto';
                    const targetTop = Math.max(0, Math.round(spreadTopY * cssScale));
                    if (typeof markProgrammaticScroll === 'function') {
                        markProgrammaticScroll(targetTop);
                    }
                    scroller.scrollTop = targetTop;
                    if (scroller.style && prevBehavior !== undefined) scroller.style['scroll-behavior'] = prevBehavior;
                }
                for (let side = 0; side < spreadSize && pageNumber + side <= pdfDocument.numPages; side++) {
                    const number = pageNumber + side;
                    pageRenderPriorities.set(number, 0);
                    renderPageIfNotRendered(number);
                }
                flushDeferredObservers();
                if (pageNumber + spreadSize <= pdfDocument.numPages) {
                    await yieldForPaint();
                }
            } else if (pageNumber + spreadSize <= pdfDocument.numPages) {
                if (!jumpTarget && pageNumber === 1) await yieldForPaint();
                else if ((pageNumber - 1) % (jumpCompleted ? 16 : 32) === 0 && pageNumber > 1) {
                    await new Promise(resolve => setTimeout(resolve, 0));
                }
            }
        }
    } finally {
        if (!jumpCompleted && isCurrent()) {
            flushDeferredObservers();
        } else if (scroller && scroller.__initialPdfJumpTarget === jumpTarget) {
            scroller.__initialPdfJumpTarget = null;
        }
    }
}

function computeInitialPdfJumpTarget$$module$synpdf(pdfDocument, spreadSize, startTime = 0) {
    if (!pdfDocument || !(pdfDocument.numPages > spreadSize)) return null;
    if (typeof deMetriek$$module$synpdf === 'undefined' || !Array.isArray(deMetriek$$module$synpdf)) return null;
    if (typeof deTijden$$module$synpdf === 'undefined' || !Array.isArray(deTijden$$module$synpdf) || !deTijden$$module$synpdf.length) return null;

    let targetScoreTime = 0;
    const offset = (typeof offset$$module$synpdf === 'number' && Number.isFinite(offset$$module$synpdf))
        ? offset$$module$synpdf
        : 0;
    if (typeof newInstrumentTime2xFlag !== 'undefined' && newInstrumentTime2xFlag === 1 &&
        typeof elmed$$module$synpdf !== 'undefined' && elmed$$module$synpdf) {
        const rawTime = (typeof elmed$$module$synpdf.getCurrentTime === 'function')
            ? elmed$$module$synpdf.getCurrentTime()
            : Number(elmed$$module$synpdf.currentTime || 0);
        targetScoreTime = rawTime - offset;
    } else if (startTime > 0) {
        targetScoreTime = startTime - offset;
    }
    if (!(targetScoreTime > 0)) return null;

    // Binary search deTijden (same lookup as Wijzer.time2x) to find target measure index.
    let low = 0;
    let high = deTijden$$module$synpdf.length - 1;
    let idx = 0;
    while (low <= high) {
        const mid = (low + high) >> 1;
        if (deTijden$$module$synpdf[mid].t <= targetScoreTime) {
            idx = mid;
            low = mid + 1;
        } else {
            high = mid - 1;
        }
    }
    const entry = deTijden$$module$synpdf[idx];
    if (!entry || typeof entry.mix !== 'number') return null;

    // Map physical measures to page numbers using the same rule as knip (skip negative split continuations).
    let pageForMeasure = [];
    const maxPages = Math.min(pdfDocument.numPages, deMetriek$$module$synpdf.length - 1);
    for (let p = 1; p <= maxPages; p++) {
        const bxs = deMetriek$$module$synpdf[p]?.bxs;
        if (!Array.isArray(bxs)) continue;
        for (const sys of bxs) {
            if (!Array.isArray(sys) || sys.length < 2) continue;
            for (let bi = 0; bi < sys.length - 1; bi++) {
                if (sys[bi] < 0 && pageForMeasure.length > 0) continue;
                pageForMeasure.push(p);
            }
        }
    }
    if (!pageForMeasure.length) return null;
    if (typeof SynpdfPartJumps !== 'undefined' && deMetriek$$module$synpdf[1]?.partJumps) {
        const { order } = SynpdfPartJumps.forEditing(deMetriek$$module$synpdf);
        pageForMeasure = order.map(printed => pageForMeasure[printed]);
    }
    const clampedMix = Math.max(0, Math.min(entry.mix, pageForMeasure.length - 1));
    const targetPage = pageForMeasure[clampedMix];
    if (!Number.isInteger(targetPage) || targetPage <= spreadSize) return null;
    return { page: targetPage, mix: clampedMix, scoreTime: targetScoreTime };
}

function pdfCacheBustUrl$$module$synpdf(url) {
    if (typeof url !== 'string') return url;
    const hashIndex = url.indexOf('#');
    const fragment = hashIndex < 0 ? '' : url.slice(hashIndex);
    const resource = hashIndex < 0 ? url : url.slice(0, hashIndex);
    const queryIndex = resource.indexOf('?');
    const pathname = queryIndex < 0 ? resource : resource.slice(0, queryIndex);
    const query = queryIndex < 0 ? [] : resource.slice(queryIndex + 1).split('&')
        .filter(parameter => parameter && !/^_cb(?:=|$)/.test(parameter));
    query.push('_cb=' + Date.now());
    return pathname + '?' + query.join('&') + fragment;
}

const PDF_RANGE_CHUNK_SIZE$$module$synpdf = 262144; // 256 KiB aligned chunks
const PDF_SMALL_FULL_FETCH_BYTES$$module$synpdf = 524288; // <= 512 KiB fetched in 1 RTT
const PDF_CACHE_MAX_PER_DOC_BYTES$$module$synpdf = 1024 * 1024; // Keep head+tail per PDF; avoid duplicating scrolled body pages
const PDF_CACHE_MAX_DOCS$$module$synpdf = 6;
const PDF_CACHE_MAX_BYTES$$module$synpdf = 16 * 1024 * 1024;
const pdfRangeCache$$module$synpdf = new Map();
let pdfRangeCacheBytes$$module$synpdf = 0;
let activePdfPrefetch$$module$synpdf = null;

function isCompactPdfMemoryDevice$$module$synpdf() {
    if (typeof window === 'undefined' || typeof window.innerWidth !== 'number' || typeof window.innerHeight !== 'number') {
        return false;
    }
    return Math.min(window.innerWidth, window.innerHeight) <= 768;
}

function isCacheablePdfUrl$$module$synpdf(url) {
    return typeof url === 'string' && url.length > 0 &&
        !/^(?:blob|data):/i.test(url) && !/[?&]_cb=/.test(url);
}

function canUseFastRangeTransport$$module$synpdf(url, pdfjsLib) {
    return typeof url === 'string' && url.length > 0 &&
        !/^(?:blob|data):/i.test(url) && !/jpe?g$/i.test(url) &&
        typeof fetch === 'function' && typeof AbortController === 'function' &&
        (!pdfjsLib || typeof pdfjsLib.PDFDataRangeTransport === 'function');
}

function computePdfTailRange$$module$synpdf(totalLength) {
    const chunk = PDF_RANGE_CHUNK_SIZE$$module$synpdf;
    if (!(totalLength > chunk)) return null;
    const lastChunkStart = Math.floor((totalLength - 1) / chunk) * chunk;
    const lastChunkBytes = totalLength - lastChunkStart;
    // If the final aligned chunk is small (< 128 KiB), include the previous aligned
    // chunk so XRef + /ObjStm spanning a chunk boundary arrive in a single RTT.
    const start = (lastChunkBytes < chunk / 2 && lastChunkStart >= chunk)
        ? lastChunkStart - chunk
        : lastChunkStart;
    return { start, end: totalLength };
}

function parseContentRangeTotal$$module$synpdf(headerValue) {
    if (typeof headerValue !== 'string') return NaN;
    const match = headerValue.match(/bytes\s+(\d+)-(\d+)\/(\d+)/i);
    if (!match) return NaN;
    return {
        start: parseInt(match[1], 10),
        end: parseInt(match[2], 10),
        total: parseInt(match[3], 10)
    };
}

function createPdfHttpError$$module$synpdf(status, message) {
    const error = new Error(message || `HTTP ${status}`);
    error.status = status;
    if (status === 404 || status === 410) error.missing = true;
    return error;
}

function evictPdfRangeCache$$module$synpdf(keepUrl) {
    const compact = isCompactPdfMemoryDevice$$module$synpdf();
    const maxDocs = compact ? 2 : PDF_CACHE_MAX_DOCS$$module$synpdf;
    const maxBytes = compact ? (2 * 1024 * 1024) : PDF_CACHE_MAX_BYTES$$module$synpdf;
    for (const [url, entry] of pdfRangeCache$$module$synpdf) {
        if (pdfRangeCache$$module$synpdf.size <= maxDocs &&
            pdfRangeCacheBytes$$module$synpdf <= maxBytes) {
            break;
        }
        if (url === keepUrl) continue;
        pdfRangeCache$$module$synpdf.delete(url);
        pdfRangeCacheBytes$$module$synpdf = Math.max(0, pdfRangeCacheBytes$$module$synpdf - entry.totalBytes);
    }
}

function getOrCreatePdfCacheEntry$$module$synpdf(url, length) {
    if (!isCacheablePdfUrl$$module$synpdf(url)) {
        return { url, length, fullData: null, chunks: new Map(), totalBytes: 0, volatile: true };
    }
    let entry = pdfRangeCache$$module$synpdf.get(url);
    if (entry && entry.length !== length) {
        pdfRangeCache$$module$synpdf.delete(url);
        pdfRangeCacheBytes$$module$synpdf = Math.max(0, pdfRangeCacheBytes$$module$synpdf - entry.totalBytes);
        entry = null;
    }
    if (!entry) {
        entry = { url, length, fullData: null, chunks: new Map(), totalBytes: 0, volatile: false };
    } else {
        pdfRangeCache$$module$synpdf.delete(url);
    }
    pdfRangeCache$$module$synpdf.set(url, entry);
    evictPdfRangeCache$$module$synpdf(url);
    return entry;
}

function storePdfCacheFull$$module$synpdf(url, bytes) {
    if (!isCacheablePdfUrl$$module$synpdf(url) || !bytes || bytes.byteLength > 2 * 1024 * 1024) return;
    const entry = getOrCreatePdfCacheEntry$$module$synpdf(url, bytes.byteLength);
    if (entry.volatile) return;
    pdfRangeCacheBytes$$module$synpdf = Math.max(0, pdfRangeCacheBytes$$module$synpdf - entry.totalBytes);
    entry.chunks.clear();
    entry.fullData = bytes.slice();
    entry.totalBytes = entry.fullData.byteLength;
    pdfRangeCacheBytes$$module$synpdf += entry.totalBytes;
    evictPdfRangeCache$$module$synpdf(url);
}

function storePdfCacheChunks$$module$synpdf(entry, begin, bytes) {
    if (!entry || !bytes || !bytes.byteLength) return;
    const chunk = PDF_RANGE_CHUNK_SIZE$$module$synpdf;
    if (begin % chunk !== 0) return;
    let offset = 0;
    while (offset < bytes.byteLength) {
        const chunkBegin = begin + offset;
        const expectedLen = Math.min(chunk, entry.length - chunkBegin);
        if (bytes.byteLength - offset < expectedLen) break;
        const prev = entry.chunks.get(chunkBegin);
        // Never grow the JS chunk cache past 1 MiB per document: head + tail stay
        // cached for instant part switches while middle pages rely on PDF.js + HTTP cache.
        if (!prev && entry.totalBytes + expectedLen > PDF_CACHE_MAX_PER_DOC_BYTES$$module$synpdf) {
            break;
        }
        const slice = bytes.subarray(offset, offset + expectedLen).slice();
        if (!entry.volatile && prev) {
            pdfRangeCacheBytes$$module$synpdf = Math.max(0, pdfRangeCacheBytes$$module$synpdf - prev.byteLength);
            entry.totalBytes = Math.max(0, entry.totalBytes - prev.byteLength);
        }
        entry.chunks.set(chunkBegin, slice);
        entry.totalBytes += slice.byteLength;
        if (!entry.volatile) {
            pdfRangeCacheBytes$$module$synpdf += slice.byteLength;
        }
        offset += expectedLen;
    }
    if (!entry.volatile) {
        evictPdfRangeCache$$module$synpdf(entry.url);
    }
}

function readPdfCacheRange$$module$synpdf(entry, begin, end) {
    if (!entry) return null;
    if (entry.fullData) {
        return entry.fullData.subarray(begin, end).slice();
    }
    const chunk = PDF_RANGE_CHUNK_SIZE$$module$synpdf;
    const firstChunk = Math.floor(begin / chunk) * chunk;
    const lastChunk = Math.floor((end - 1) / chunk) * chunk;
    for (let pos = firstChunk; pos <= lastChunk; pos += chunk) {
        if (!entry.chunks.has(pos)) return null;
    }
    if (firstChunk === lastChunk) {
        const stored = entry.chunks.get(firstChunk);
        const startOffset = begin - firstChunk;
        return stored.subarray(startOffset, startOffset + (end - begin)).slice();
    }
    const out = new Uint8Array(end - begin);
    let writePos = 0;
    for (let pos = firstChunk; pos <= lastChunk; pos += chunk) {
        const stored = entry.chunks.get(pos);
        const sliceStart = Math.max(begin, pos) - pos;
        const sliceEnd = Math.min(end, pos + stored.byteLength) - pos;
        out.set(stored.subarray(sliceStart, sliceEnd), writePos);
        writePos += (sliceEnd - sliceStart);
    }
    return out;
}

function abortPdfPrefetch$$module$synpdf(preserveUrl = null) {
    const current = activePdfPrefetch$$module$synpdf;
    if (!current) return;
    if (preserveUrl && current.url === preserveUrl) return;
    activePdfPrefetch$$module$synpdf = null;
    current.aborted = true;
    try { current.headController.abort(); } catch (e) {}
    try { current.tailController.abort(); } catch (e) {}
    if (!current.adopted && current.loadingTask) {
        const task = current.loadingTask;
        current.loadingTask = null;
        destroyPdfLoadingTask$$module$synpdf(task);
    }
}

function openPrefetchedPdfTask$$module$synpdf(pdfjsLib, prefetched, onRangeError) {
    if (!pdfjsLib || !prefetched) return null;
    const worker = (typeof getSharedPdfWorker$$module$synpdf === 'function')
        ? getSharedPdfWorker$$module$synpdf(pdfjsLib)
        : null;
    if (prefetched.mode === 'full') {
        const opts = {
            data: prefetched.data,
            verbosity: 1,
            disableFontFace: true
        };
        if (worker) opts.worker = worker;
        return pdfjsLib.getDocument(opts);
    }
    if (prefetched.mode === 'range') {
        const rangeTransport = createFastPdfRangeTransport$$module$synpdf(
            pdfjsLib,
            prefetched,
            onRangeError
        );
        const opts = {
            range: rangeTransport,
            length: prefetched.length,
            rangeChunkSize: PDF_RANGE_CHUNK_SIZE$$module$synpdf,
            disableRange: false,
            disableStream: true,
            disableAutoFetch: true,
            disableFontFace: true,
            verbosity: 1
        };
        if (worker) opts.worker = worker;
        return pdfjsLib.getDocument(opts);
    }
    return null;
}

function prewarmPrefetchedDocument$$module$synpdf(state, prefetched) {
    if (!state || state.aborted || state.adopted || state.loadingTask || !prefetched) return;
    if (prefetched.mode !== 'full' && prefetched.mode !== 'range') return;
    const libPromise = globalThis.pdfjsLib
        ? Promise.resolve(globalThis.pdfjsLib)
        : (typeof initializePDFjs === 'function' ? initializePDFjs().catch(() => null) : Promise.resolve(null));
    libPromise.then(pdfjsLib => {
        if (!pdfjsLib || state.aborted || state.adopted || state.loadingTask) return;
        if (typeof pdfjsLib.PDFDataRangeTransport !== 'function') return;
        const task = openPrefetchedPdfTask$$module$synpdf(pdfjsLib, prefetched, function (err) {
            if (typeof state.onRangeError === 'function') state.onRangeError(err);
        });
        if (!task) return;
        state.loadingTask = task;
        task.promise.then(doc => {
            if (state.aborted || state.skipPage1Prewarm || !doc || typeof doc.getPage !== 'function') return;
            // Pre-decode Page 1 (and its image stream) in the warm worker while the
            // user is still selecting a recording or awaiting piece metadata.
            doc.getPage(1).then(page => {
                if (!state.aborted && page && typeof page.getOperatorList === 'function') {
                    page.getOperatorList().catch(() => {});
                }
            }).catch(() => {});
        }).catch(() => {});
    }).catch(() => {});
}

function startTailRangeFetch$$module$synpdf(url, tail, expectedTotal, entry, controller, pendingRanges) {
    if (!tail || !entry) return null;
    const chunk = PDF_RANGE_CHUNK_SIZE$$module$synpdf;
    const promise = fetch(url, {
        headers: { Range: `bytes=${tail.start}-${tail.end - 1}` },
        signal: controller.signal
    }).then(async response => {
        if (response.status !== 206) return null;
        const parsed = parseContentRangeTotal$$module$synpdf(response.headers.get('content-range'));
        if (!parsed || parsed.start !== tail.start || (expectedTotal && parsed.total !== expectedTotal)) {
            return null;
        }
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (bytes.byteLength !== (tail.end - tail.start)) return null;
        storePdfCacheChunks$$module$synpdf(entry, tail.start, bytes);
        return bytes;
    }).catch(() => null).finally(() => {
        for (let pos = tail.start; pos < tail.end; pos += chunk) {
            if (pendingRanges.get(pos) === promise) pendingRanges.delete(pos);
        }
    });
    for (let pos = tail.start; pos < tail.end; pos += chunk) {
        pendingRanges.set(pos, promise);
    }
    return promise;
}

function prefetchPdfUrl$$module$synpdf(url, knownLength = 0, options = null) {
    if (!canUseFastRangeTransport$$module$synpdf(url, null)) return null;
    if (typeof initializePDFjs === 'function') {
        initializePDFjs().catch(() => {});
    }
    const existing = activePdfPrefetch$$module$synpdf;
    if (existing && !existing.aborted && existing.url === url) {
        return existing;
    }
    abortPdfPrefetch$$module$synpdf();

    const headController = new AbortController();
    const tailController = new AbortController();
    const state = {
        url,
        aborted: false,
        adopted: false,
        skipPage1Prewarm: !!(options && options.skipPage1Prewarm),
        loadingTask: null,
        onRangeError: null,
        headController,
        tailController,
        promise: null
    };
    activePdfPrefetch$$module$synpdf = state;

    const cleanLength = (Number.isFinite(Number(knownLength)) && Number(knownLength) > 0)
        ? Math.floor(Number(knownLength))
        : 0;

    state.promise = (async () => {
        // Fast path: in-memory LRU hit (e.g. switching back to a previously opened part).
        if (isCacheablePdfUrl$$module$synpdf(url)) {
            const cached = pdfRangeCache$$module$synpdf.get(url);
            if (cached) {
                pdfRangeCache$$module$synpdf.delete(url);
                pdfRangeCache$$module$synpdf.set(url, cached);
                if (cached.fullData) {
                    return { mode: 'full', data: cached.fullData.slice(), length: cached.length };
                }
                const headChunk = cached.chunks.get(0);
                if (headChunk && cached.length > 0) {
                    const pendingRanges = new Map();
                    const tail = computePdfTailRange$$module$synpdf(cached.length);
                    if (tail && !readPdfCacheRange$$module$synpdf(cached, tail.start, tail.end)) {
                        startTailRangeFetch$$module$synpdf(url, tail, cached.length, cached, tailController, pendingRanges);
                    }
                    return {
                        mode: 'range',
                        url,
                        length: cached.length,
                        initialData: headChunk.slice(),
                        cacheEntry: cached,
                        pendingRanges
                    };
                }
            }
        }

        // Small PDFs (<= 512 KiB) finish in one single GET request.
        if (cleanLength > 0 && cleanLength <= PDF_SMALL_FULL_FETCH_BYTES$$module$synpdf) {
            const res = await fetch(url, { signal: headController.signal });
            if (!res.ok) throw createPdfHttpError$$module$synpdf(res.status, `Failed to fetch PDF (${res.status})`);
            const bytes = new Uint8Array(await res.arrayBuffer());
            storePdfCacheFull$$module$synpdf(url, bytes);
            return { mode: 'full', data: bytes.slice(), length: bytes.byteLength };
        }

        const chunk = PDF_RANGE_CHUNK_SIZE$$module$synpdf;
        const specTail = cleanLength > PDF_SMALL_FULL_FETCH_BYTES$$module$synpdf
            ? computePdfTailRange$$module$synpdf(cleanLength)
            : null;
        // Fire head (0..256 KiB) and tail (XRef + /ObjStm) IN PARALLEL when length is known.
        const headFetch = fetch(url, {
            headers: { Range: `bytes=0-${chunk - 1}` },
            signal: headController.signal
        });
        const specTailFetch = specTail ? fetch(url, {
            headers: { Range: `bytes=${specTail.start}-${specTail.end - 1}` },
            signal: tailController.signal
        }).catch(() => null) : null;

        const headRes = await headFetch;
        if (headRes.status === 200) {
            try { tailController.abort(); } catch (e) {}
            const bytes = new Uint8Array(await headRes.arrayBuffer());
            storePdfCacheFull$$module$synpdf(url, bytes);
            return { mode: 'full', data: bytes.slice(), length: bytes.byteLength };
        }
        if (headRes.status === 416) {
            try { tailController.abort(); } catch (e) {}
            return { mode: 'fallback' };
        }
        if (headRes.status !== 206) {
            try { tailController.abort(); } catch (e) {}
            throw createPdfHttpError$$module$synpdf(headRes.status, `Failed to fetch PDF (${headRes.status})`);
        }

        const parsed = parseContentRangeTotal$$module$synpdf(headRes.headers.get('content-range'));
        const headBytes = new Uint8Array(await headRes.arrayBuffer());
        if (!parsed || parsed.start !== 0 || !(parsed.total > 0)) {
            try { tailController.abort(); } catch (e) {}
            return { mode: 'fallback' };
        }
        if (headBytes.byteLength >= parsed.total) {
            try { tailController.abort(); } catch (e) {}
            storePdfCacheFull$$module$synpdf(url, headBytes);
            return { mode: 'full', data: headBytes.slice(), length: parsed.total };
        }

        const entry = getOrCreatePdfCacheEntry$$module$synpdf(url, parsed.total);
        storePdfCacheChunks$$module$synpdf(entry, 0, headBytes);
        const pendingRanges = new Map();
        const realTail = computePdfTailRange$$module$synpdf(parsed.total);

        if (specTail && specTailFetch && parsed.total === cleanLength) {
            const tailAttach = specTailFetch.then(async tailRes => {
                if (!tailRes || tailRes.status !== 206) return null;
                const tailParsed = parseContentRangeTotal$$module$synpdf(tailRes.headers.get('content-range'));
                if (!tailParsed || tailParsed.start !== specTail.start || tailParsed.total !== parsed.total) return null;
                const tailBytes = new Uint8Array(await tailRes.arrayBuffer());
                if (tailBytes.byteLength !== (specTail.end - specTail.start)) return null;
                storePdfCacheChunks$$module$synpdf(entry, specTail.start, tailBytes);
                return tailBytes;
            }).catch(() => null).finally(() => {
                for (let pos = specTail.start; pos < specTail.end; pos += chunk) {
                    if (pendingRanges.get(pos) === tailAttach) pendingRanges.delete(pos);
                }
            });
            for (let pos = specTail.start; pos < specTail.end; pos += chunk) {
                pendingRanges.set(pos, tailAttach);
            }
        } else {
            // Either knownLength was omitted or the file size changed on disk; abort
            // any mismatched speculative request and fetch the real tail immediately.
            try { tailController.abort(); } catch (e) {}
            if (realTail && !readPdfCacheRange$$module$synpdf(entry, realTail.start, realTail.end)) {
                const freshTailController = new AbortController();
                state.tailController = freshTailController;
                startTailRangeFetch$$module$synpdf(url, realTail, parsed.total, entry, freshTailController, pendingRanges);
            }
        }

        return {
            mode: 'range',
            url,
            length: parsed.total,
            initialData: headBytes.slice(),
            cacheEntry: entry,
            pendingRanges
        };
    })();

    // Pre-open the PDFDocumentProxy + decode Page 1 in the warm worker as soon as
    // head bytes arrive, and suppress unhandled rejection noise if abandoned.
    state.promise.then(prefetched => {
        prewarmPrefetchedDocument$$module$synpdf(state, prefetched);
    }, () => {});
    return state;
}

function prefetchPdfForPart$$module$synpdf(pieceId, instrumentId, editionLabel, knownLength, options = null) {
    if (!pieceId || !instrumentId || typeof buildPdfFilename !== 'function') return null;
    const baseDir = (typeof getPdfBaseDir === 'function') ? getPdfBaseDir() : '/pdfs/';
    const url = `${baseDir}${buildPdfFilename(pieceId, instrumentId, editionLabel)}`;
    // knownLength in library metadata tracks /pdfs/, not /hd-pdfs/.
    const expectedBytes = (baseDir === '/pdfs/') ? knownLength : 0;
    return prefetchPdfUrl$$module$synpdf(url, expectedBytes, options);
}
if (typeof window !== 'undefined') {
    window.prefetchPdfUrl = prefetchPdfUrl$$module$synpdf;
    window.prefetchPdfForPart = prefetchPdfForPart$$module$synpdf;
}

function createFastPdfRangeTransport$$module$synpdf(pdfjsLib, state, onRangeError) {
    class FastPdfRangeTransport extends pdfjsLib.PDFDataRangeTransport {
        constructor() {
            super(state.length, state.initialData, false, null);
            this._url = state.url;
            this._cacheEntry = state.cacheEntry;
            this._pendingRanges = state.pendingRanges || new Map();
            // Ephemeral rolling buffer for 1-chunk streamed lookahead (never stored in cross-doc LRU).
            this._lookaheadChunks = new Map();
            this._inFlightChunks = new Map();
            this._loadedBytes = state.initialData ? state.initialData.byteLength : 0;
            this._aborted = false;
            this._controllers = new Set();
            this._onRangeError = onRangeError;
        }

        _storeLookaheadChunk(chunkBegin, bytes) {
            if (!bytes || !bytes.byteLength) return;
            const maxChunks = isCompactPdfMemoryDevice$$module$synpdf() ? 1 : 3;
            this._lookaheadChunks.delete(chunkBegin);
            this._lookaheadChunks.set(chunkBegin, bytes);
            while (this._lookaheadChunks.size > maxChunks) {
                const oldestKey = this._lookaheadChunks.keys().next().value;
                this._lookaheadChunks.delete(oldestKey);
            }
        }

        _readChunkFromMemory(chunkBegin) {
            if (this._cacheEntry && this._cacheEntry.chunks && this._cacheEntry.chunks.has(chunkBegin)) {
                return this._cacheEntry.chunks.get(chunkBegin);
            }
            if (this._lookaheadChunks.has(chunkBegin)) {
                return this._lookaheadChunks.get(chunkBegin);
            }
            return null;
        }

        _readRangeFromMemory(begin, end) {
            const cached = readPdfCacheRange$$module$synpdf(this._cacheEntry, begin, end);
            if (cached) return cached;
            if (!this._lookaheadChunks.size) return null;
            const chunk = PDF_RANGE_CHUNK_SIZE$$module$synpdf;
            const firstChunk = Math.floor(begin / chunk) * chunk;
            const lastChunk = Math.floor((end - 1) / chunk) * chunk;
            for (let pos = firstChunk; pos <= lastChunk; pos += chunk) {
                if (!this._readChunkFromMemory(pos)) return null;
            }
            if (firstChunk === lastChunk) {
                const stored = this._readChunkFromMemory(firstChunk);
                const startOffset = begin - firstChunk;
                return stored.subarray(startOffset, startOffset + (end - begin)).slice();
            }
            const out = new Uint8Array(end - begin);
            let writePos = 0;
            for (let pos = firstChunk; pos <= lastChunk; pos += chunk) {
                const stored = this._readChunkFromMemory(pos);
                const sliceStart = Math.max(begin, pos) - pos;
                const sliceEnd = Math.min(end, pos + stored.byteLength) - pos;
                out.set(stored.subarray(sliceStart, sliceEnd), writePos);
                writePos += (sliceEnd - sliceStart);
            }
            return out;
        }

        _shouldLookaheadNextChunk(begin, end) {
            const chunk = PDF_RANGE_CHUNK_SIZE$$module$synpdf;
            if (!(begin > 0) || (begin % chunk !== 0) || (end - begin !== chunk) || end >= this.length) {
                return false;
            }
            const nextBegin = end;
            if (this._readChunkFromMemory(nextBegin)) return false;
            if (this._pendingRanges.has(nextBegin) || this._inFlightChunks.has(nextBegin)) return false;
            return true;
        }

        async _fetchRangeWithRetry(begin, end) {
            const expectedLen = end - begin;
            const chunk = PDF_RANGE_CHUNK_SIZE$$module$synpdf;
            const wantLookahead = this._shouldLookaheadNextChunk(begin, end);
            const nextBegin = end;
            const nextEnd = wantLookahead ? Math.min(this.length, nextBegin + chunk) : end;
            const nextLen = nextEnd - nextBegin;

            let resolveLookahead = null;
            let lookaheadSettled = false;
            const finishLookahead = (value) => {
                if (!wantLookahead || lookaheadSettled) return;
                lookaheadSettled = true;
                if (this._inFlightChunks.get(nextBegin) === lookaheadPromise) {
                    this._inFlightChunks.delete(nextBegin);
                }
                if (resolveLookahead) resolveLookahead(value);
            };
            const lookaheadPromise = wantLookahead
                ? new Promise(resolve => { resolveLookahead = resolve; })
                : null;
            if (wantLookahead) {
                this._inFlightChunks.set(nextBegin, lookaheadPromise);
            }

            let lastError = null;
            let streamingLookaheadActive = false;
            try {
                for (let attempt = 0; attempt < 3; attempt++) {
                    if (this._aborted) return null;
                    const fetchEnd = (wantLookahead && attempt === 0) ? nextEnd : end;
                    const usingLookahead = fetchEnd > end;
                    if (!usingLookahead) finishLookahead(null);
                    const controller = new AbortController();
                    this._controllers.add(controller);
                    let keepControllerForDrain = false;
                    try {
                        const response = await fetch(this._url, {
                            headers: { Range: `bytes=${begin}-${fetchEnd - 1}` },
                            signal: controller.signal
                        });
                        if (response.status === 206) {
                            if (usingLookahead && response.body && typeof response.body.getReader === 'function') {
                                const reader = response.body.getReader();
                                const firstBuf = new Uint8Array(expectedLen);
                                const secondBuf = new Uint8Array(nextLen);
                                let received = 0;
                                let streamDone = false;
                                while (received < expectedLen) {
                                    const { value, done } = await reader.read();
                                    if (done) {
                                        streamDone = true;
                                        break;
                                    }
                                    if (!value || !value.byteLength) continue;
                                    const firstSpace = expectedLen - received;
                                    if (value.byteLength <= firstSpace) {
                                        firstBuf.set(value, received);
                                        received += value.byteLength;
                                    } else {
                                        firstBuf.set(value.subarray(0, firstSpace), received);
                                        const overflow = value.subarray(firstSpace);
                                        const secondCopyLen = Math.min(overflow.byteLength, nextLen);
                                        if (secondCopyLen > 0) {
                                            secondBuf.set(overflow.subarray(0, secondCopyLen), 0);
                                        }
                                        received += value.byteLength;
                                    }
                                }
                                if (received < expectedLen) {
                                    try { reader.cancel(); } catch (e) {}
                                    lastError = createPdfHttpError$$module$synpdf(502, `Incomplete range response (${received}/${expectedLen})`);
                                } else {
                                    storePdfCacheChunks$$module$synpdf(this._cacheEntry, begin, firstBuf);
                                    if (received >= expectedLen + nextLen) {
                                        this._storeLookaheadChunk(nextBegin, secondBuf);
                                        storePdfCacheChunks$$module$synpdf(this._cacheEntry, nextBegin, secondBuf);
                                        finishLookahead(secondBuf);
                                        if (!streamDone) {
                                            reader.cancel().catch(() => {});
                                        }
                                    } else if (streamDone) {
                                        finishLookahead(null);
                                    } else {
                                        // First chunk is complete: deliver it immediately while
                                        // draining the adjacent lookahead chunk on the same stream.
                                        keepControllerForDrain = true;
                                        streamingLookaheadActive = true;
                                        (async () => {
                                            try {
                                                let secondPos = Math.max(0, received - expectedLen);
                                                while (secondPos < nextLen) {
                                                    const { value, done } = await reader.read();
                                                    if (done) break;
                                                    if (!value || !value.byteLength) continue;
                                                    const take = Math.min(value.byteLength, nextLen - secondPos);
                                                    secondBuf.set(value.subarray(0, take), secondPos);
                                                    secondPos += take;
                                                }
                                                if (!this._aborted && secondPos === nextLen) {
                                                    this._storeLookaheadChunk(nextBegin, secondBuf);
                                                    storePdfCacheChunks$$module$synpdf(this._cacheEntry, nextBegin, secondBuf);
                                                    finishLookahead(secondBuf);
                                                } else {
                                                    finishLookahead(null);
                                                }
                                            } catch (e) {
                                                finishLookahead(null);
                                            } finally {
                                                this._controllers.delete(controller);
                                            }
                                        })();
                                    }
                                    return firstBuf;
                                }
                            } else {
                                const bytes = new Uint8Array(await response.arrayBuffer());
                                if (usingLookahead && bytes.byteLength === expectedLen + nextLen) {
                                    const firstBuf = bytes.subarray(0, expectedLen).slice();
                                    const secondBuf = bytes.subarray(expectedLen).slice();
                                    storePdfCacheChunks$$module$synpdf(this._cacheEntry, begin, firstBuf);
                                    this._storeLookaheadChunk(nextBegin, secondBuf);
                                    storePdfCacheChunks$$module$synpdf(this._cacheEntry, nextBegin, secondBuf);
                                    finishLookahead(secondBuf);
                                    return firstBuf;
                                }
                                if (bytes.byteLength === expectedLen) {
                                    storePdfCacheChunks$$module$synpdf(this._cacheEntry, begin, bytes);
                                    finishLookahead(null);
                                    return bytes;
                                }
                                lastError = createPdfHttpError$$module$synpdf(502, `Incomplete range response (${bytes.byteLength}/${expectedLen})`);
                            }
                        } else if (response.status === 200) {
                            const fullBytes = new Uint8Array(await response.arrayBuffer());
                            storePdfCacheFull$$module$synpdf(this._url, fullBytes);
                            if (usingLookahead) {
                                finishLookahead(fullBytes.subarray(nextBegin, nextEnd).slice());
                            }
                            return fullBytes.subarray(begin, end).slice();
                        } else {
                            lastError = createPdfHttpError$$module$synpdf(response.status, `Range fetch failed (${response.status})`);
                            if (response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429) {
                                throw lastError;
                            }
                        }
                    } catch (error) {
                        if (this._aborted || (error && error.name === 'AbortError')) return null;
                        lastError = error;
                        const status = Number(error && error.status);
                        if (status >= 400 && status < 500 && status !== 408 && status !== 429) {
                            throw error;
                        }
                    } finally {
                        if (!keepControllerForDrain) {
                            this._controllers.delete(controller);
                        }
                    }
                    if (attempt < 2 && !this._aborted) {
                        await new Promise(resolve => setTimeout(resolve, attempt === 0 ? 250 : 800));
                    }
                }
                throw lastError || new Error('Range fetch failed');
            } finally {
                if (!streamingLookaheadActive) {
                    finishLookahead(null);
                }
            }
        }

        requestDataRange(begin, end) {
            if (this._aborted) return;
            // Always deliver asynchronously: PDFDataTransportStream registers the
            // range reader right after requestDataRange() returns.
            Promise.resolve().then(async () => {
                if (this._aborted) return;
                let bytes = this._readRangeFromMemory(begin, end);
                if (!bytes) {
                    const chunk = PDF_RANGE_CHUNK_SIZE$$module$synpdf;
                    const firstChunk = Math.floor(begin / chunk) * chunk;
                    const lastChunk = Math.floor((end - 1) / chunk) * chunk;
                    const waits = new Set();
                    for (let pos = firstChunk; pos <= lastChunk; pos += chunk) {
                        const pending = this._pendingRanges.get(pos);
                        if (pending) waits.add(pending);
                        const inflight = this._inFlightChunks.get(pos);
                        if (inflight) waits.add(inflight);
                    }
                    if (waits.size > 0) {
                        await Promise.all([...waits]);
                        if (this._aborted) return;
                        bytes = this._readRangeFromMemory(begin, end);
                    }
                }
                if (!bytes) {
                    bytes = await this._fetchRangeWithRetry(begin, end);
                }
                if (this._aborted || !bytes) return;
                this._loadedBytes = Math.min(this.length, this._loadedBytes + bytes.byteLength);
                this.onDataProgress(this._loadedBytes, this.length);
                this.onDataRange(begin, bytes.slice());
            }).catch(error => {
                if (this._aborted) return;
                if (typeof this._onRangeError === 'function') {
                    this._onRangeError(error);
                }
            });
        }

        abort() {
            this._aborted = true;
            for (const controller of this._controllers) {
                try { controller.abort(); } catch (e) {}
            }
            this._controllers.clear();
            this._lookaheadChunks.clear();
            this._inFlightChunks.clear();
        }
    }
    return new FastPdfRangeTransport();
}

function isCurrentPdfLoad$$module$synpdf(loadParams, attempt) {
    return !!loadParams && lastPdfLoadParams$$module$synpdf === loadParams &&
        !loadParams.cancelled && (attempt == null || loadParams.attempt === attempt);
}

function clearPdfStallTimer$$module$synpdf(loadParams = lastPdfLoadParams$$module$synpdf) {
    if (loadParams && loadParams.stallTimer != null) {
        if (typeof clearTimeout === 'function') clearTimeout(loadParams.stallTimer);
        loadParams.stallTimer = null;
    }
}

function destroyPdfLoadingTask$$module$synpdf(loadingTask) {
    if (!loadingTask || typeof loadingTask.destroy !== 'function') return;
    try {
        Promise.resolve(loadingTask.destroy()).catch(function (error) {
            console.debug('[PDF] Cleanup failed:', error);
        });
    } catch (error) {
        console.debug('[PDF] Cleanup failed:', error);
    }
}

let activeJpegBlobUrl$$module$synpdf = null;

function revokeActiveJpegBlobUrl$$module$synpdf() {
    if (activeJpegBlobUrl$$module$synpdf && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
        try { URL.revokeObjectURL(activeJpegBlobUrl$$module$synpdf); } catch (e) {}
    }
    activeJpegBlobUrl$$module$synpdf = null;
}

function cancelPdfLoad$$module$synpdf(preservePrefetchUrl = null) {
    abortPdfPrefetch$$module$synpdf(preservePrefetchUrl);
    revokeActiveJpegBlobUrl$$module$synpdf();
    const loadParams = lastPdfLoadParams$$module$synpdf;
    const loadingTask = currentPdfLoadingTask$$module$synpdf;
    lastPdfLoadParams$$module$synpdf = null;
    currentPdfLoadingTask$$module$synpdf = null;
    if (loadParams) {
        loadParams.cancelled = true;
        clearPdfStallTimer$$module$synpdf(loadParams);
        if (loadParams.retryTimer != null && typeof clearTimeout === 'function') {
            clearTimeout(loadParams.retryTimer);
        }
        loadParams.retryTimer = null;
        destroyPdfLoadingTask$$module$synpdf(loadParams.loadingTask);
        if (loadingTask !== loadParams.loadingTask) destroyPdfLoadingTask$$module$synpdf(loadingTask);
    } else {
        destroyPdfLoadingTask$$module$synpdf(loadingTask);
    }
    if (typeof renderingQueue !== 'undefined' && renderingQueue && typeof renderingQueue.clear === 'function') {
        renderingQueue.clear();
    }
    if (typeof activeRenderTasks !== 'undefined' && activeRenderTasks) {
        Object.values(activeRenderTasks).forEach(task => {
            try { task.cancel(); } catch (e) {}
        });
        activeRenderTasks = {};
    }
    if (typeof renderingStatus !== 'undefined') renderingStatus = {};
    if (typeof renderedCanvasesQueue !== 'undefined' && renderedCanvasesQueue && typeof renderedCanvasesQueue.clear === 'function') {
        renderedCanvasesQueue.clear();
    }
    if (typeof visiblePages !== 'undefined' && visiblePages && typeof visiblePages.clear === 'function') {
        visiblePages.clear();
    }
    if (typeof pageRenderPriorities !== 'undefined' && pageRenderPriorities && typeof pageRenderPriorities.clear === 'function') {
        pageRenderPriorities.clear();
    }
    if (typeof observer !== 'undefined' && observer && typeof observer.disconnect === 'function') {
        observer.disconnect();
    }
    if (typeof scrollActivityEl !== 'undefined' && scrollActivityEl &&
        typeof scrollActivityListener !== 'undefined' && scrollActivityListener &&
        typeof scrollActivityEl.removeEventListener === 'function') {
        scrollActivityEl.removeEventListener('scroll', scrollActivityListener);
        scrollActivityEl = null;
        scrollActivityListener = null;
    }
    if (typeof clearFastScrollState === 'function') clearFastScrollState();
    if (typeof pageCache !== 'undefined' && pageCache) {
        Object.values(pageCache).forEach(entry => {
            if (entry && typeof entry.cleanup === 'function') {
                try { entry.cleanup(); } catch (e) {}
            }
        });
        pageCache = {};
    }
    if (typeof pageView !== 'undefined') pageView = {};
    // Invalidate page builders that are still awaiting pages from this document.
    pdfDoc$$module$synpdf = null;
    rendering$$module$synpdf = 0;
}

function shouldRetryPdfLoad$$module$synpdf(loadParams, error) {
    if (loadParams.dataType !== 'url' || typeof loadParams.pdfData !== 'string' ||
        /^(?:blob|data):/i.test(loadParams.pdfData)) return false;
    if (error && (error.missing || ['MissingPDFException', 'PasswordException',
        'RenderingCancelledException', 'AbortException', 'AbortError',
        'TypeError', 'ReferenceError', 'SyntaxError'].includes(error.name))) return false;
    const status = Number(error && error.status);
    return !(status >= 400 && status < 500 && status !== 408 && status !== 429);
}

function showPdfLoadFailure$$module$synpdf(loadParams, attempt, error) {
    if (!isCurrentPdfLoad$$module$synpdf(loadParams, attempt)) return;
    clearPdfStallTimer$$module$synpdf(loadParams);
    currentPdfLoadingTask$$module$synpdf = null;
    const loadingTask = loadParams.loadingTask;
    loadParams.loadingTask = null;
    pdfDoc$$module$synpdf = null;
    destroyPdfLoadingTask$$module$synpdf(loadingTask);
    rendering$$module$synpdf = 0;
    if (error && ['RenderingCancelledException', 'AbortException', 'AbortError'].includes(error.name)) return;
    console.error('[PDF] Load failed:', error);
    const missing = error && (error.name === 'MissingPDFException' || error.missing ||
        error.status === 404 || error.status === 410);
    if (typeof showPlayerLoadError === 'function') {
        showPlayerLoadError('pdf', missing ? 'This score PDF was not found.' :
            'Could not load the PDF. Check your connection and try again.', function () {
                retryPdfLoad$$module$synpdf(loadParams);
            });
    }
    schedulePdfAutoRetry$$module$synpdf(loadParams, attempt, error);
}

function handlePdfLoadFailure$$module$synpdf(loadingTask, error, loadParams, attempt) {
    if (!isCurrentPdfLoad$$module$synpdf(loadParams, attempt) || loadParams.loadingTask !== loadingTask) return;
    showPdfLoadFailure$$module$synpdf(loadParams, attempt, error);
}

function schedulePdfAutoRetry$$module$synpdf(loadParams, attempt, error) {
    const maxRetries = 2;
    if (!isCurrentPdfLoad$$module$synpdf(loadParams, attempt) || loadParams.retryTimer != null ||
        loadParams.autoRetries >= maxRetries || !shouldRetryPdfLoad$$module$synpdf(loadParams, error) ||
        typeof setTimeout !== 'function') return;
    loadParams.retryTimer = setTimeout(function () {
        loadParams.retryTimer = null;
        if (!isCurrentPdfLoad$$module$synpdf(loadParams, attempt)) return;
        loadParams.autoRetries++;
        readPdf$$module$synpdf(pdfCacheBustUrl$$module$synpdf(loadParams.pdfData), loadParams.dataType, true, loadParams);
    }, 2000);
}

function handlePdfBuildFailure$$module$synpdf(error, loadParams, attempt) {
    if (error && error.message === 'PDF not loaded') return;
    showPdfLoadFailure$$module$synpdf(loadParams, attempt, error);
}

function showPdfLoadingProgress$$module$synpdf() {
    if (typeof $ !== 'function' || typeof document === 'undefined') return;
    if ($('#progress-container').length === 0) {
        $('#notation-scroll').html(`
            <div id="progress-container" style="width: 100%; text-align: center; margin: 20px 0;">
                <progress id="progress-bar" max="100" style="width: 80%; height: 20px;"></progress>
                <div id="progress-info" style="margin-top: 10px; font-size: 20px;">Loading score…</div>
                <button id="pdf-retry-btn" class="pdf-retry-btn" onclick="retryPdfLoad$$module$synpdf()">Retry</button>
            </div>
        `);
    }
}

async function readPdf$$module$synpdf(pdfData, dataType, isRetry, loadParams) {
    if (isRetry) {
        if (!isCurrentPdfLoad$$module$synpdf(loadParams)) return;
        abortPdfPrefetch$$module$synpdf();
    } else {
        cancelPdfLoad$$module$synpdf(dataType === 'url' ? pdfData : null);
        // All attempts for one selection share a budget and cancellation state.
        // The player consumes the URL timestamp independently of PDF startup.
        const startTime = typeof window !== 'undefined' ? Number(window.urlStartTimeOverride) || 0 : 0;
        loadParams = { pdfData, dataType, startTime, autoRetries: 0, attempt: 0,
            retryTimer: null, stallTimer: null, loadingTask: null, cancelled: false };
        lastPdfLoadParams$$module$synpdf = loadParams;
    }
    const attempt = ++loadParams.attempt;
    clearPdfStallTimer$$module$synpdf(loadParams);
    if (loadParams.retryTimer != null && typeof clearTimeout === 'function') clearTimeout(loadParams.retryTimer);
    loadParams.retryTimer = null;
    currentPdfLoadingTask$$module$synpdf = null;
    destroyPdfLoadingTask$$module$synpdf(loadParams.loadingTask);
    loadParams.loadingTask = null;
    if (typeof clearPlayerLoadError === 'function') clearPlayerLoadError('pdf');

    initGlobals$$module$synpdf();

    let pdfCopy = pdfData;
    let isJpegUrl;

    // Debugging: Log input parameters
    console.debug("[PDF] Loading PDF with dataType:", dataType);
    if (dataType === "pdfbin") console.debug("[PDF] PDF binary data length:", pdfData.length);

    // Handle JPEG/Blob URLs
    if (dataType === "url") {
        isJpegUrl = /jpe?g$/i.test(pdfCopy);
        console.debug("[PDF] Detected URL type (JPEG/Blob):", pdfCopy);
    }

    // Convert to Uint8Array for PDF binary data
    if (dataType === "pdfbin") {
        try {
            pdfData = new Uint8Array(pdfData);
            console.debug("[PDF] Converted to Uint8Array successfully");
        } catch (error) {
            console.error("[PDF] Failed to convert to Uint8Array:", error);
            return;
        }
    }

    // Handle JPEG binary data
    if (dataType === "jpgbin") {
        try {
            revokeActiveJpegBlobUrl$$module$synpdf();
            const jpgData = new Uint8Array(pdfData);
            dataType = "url";
            pdfCopy = new Blob([jpgData], { type: "image/jpeg" });
            pdfCopy = URL.createObjectURL(pdfCopy);
            activeJpegBlobUrl$$module$synpdf = pdfCopy;
            console.debug("[PDF] Created Blob URL for JPEG:", pdfCopy);
        } catch (error) {
            console.error("[PDF] JPEG Blob creation failed:", error);
            return;
        }
    }

    // Load as Image (JPEG/Blob)
    if (dataType === "url" && (isJpegUrl || /^blob:/.test(pdfCopy))) {
        console.debug("[PDF] Loading as image:", pdfCopy);
        pdfDoc$$module$synpdf = new Image();
        pdfDoc$$module$synpdf.crossOrigin = "anonymous";
        pdfDoc$$module$synpdf.src = pdfCopy;
        pdfDoc$$module$synpdf.onload = function () {
            if (!isCurrentPdfLoad$$module$synpdf(loadParams, attempt)) return;
            console.debug("[PDF] Image loaded successfully");
            Promise.resolve().then(() => readPdfdoc$$module$synpdf(loadParams, attempt)).then(function () {
                if (isCurrentPdfLoad$$module$synpdf(loadParams, attempt)) loadParams.autoRetries = 0;
            }).catch(function (error) {
                handlePdfBuildFailure$$module$synpdf(error, loadParams, attempt);
            });
        };
        pdfDoc$$module$synpdf.onerror = function (err) {
            showPdfLoadFailure$$module$synpdf(loadParams, attempt, err);
        };
    } else {
        // Load PDF with pdfjsLib (enhanced error handling)
        let shouldUpdate = true;
        const startTime = new Date().getTime();
        const PDF_STALL_TIMEOUT_MS = 20000;
        let lastLoadedBytes = 0;

        const armStallTimer = function (loadingTask) {
            clearPdfStallTimer$$module$synpdf(loadParams);
            if (typeof setTimeout !== 'function') return;
            loadParams.stallTimer = setTimeout(function () {
                if (!isCurrentPdfLoad$$module$synpdf(loadParams, attempt)) return;
                handlePdfLoadFailure$$module$synpdf(loadingTask, new Error('PDF load stalled'), loadParams, attempt);
            }, PDF_STALL_TIMEOUT_MS);
        };

        const existingLib = globalThis.pdfjsLib;
        const useFastTransport = dataType === 'url' &&
            canUseFastRangeTransport$$module$synpdf(pdfData, existingLib);
        let progressDelayTimer = null;
        const clearProgressDelayTimer = function () {
            if (progressDelayTimer != null && typeof clearTimeout === 'function') {
                clearTimeout(progressDelayTimer);
                progressDelayTimer = null;
            }
        };
        if (useFastTransport && typeof setTimeout === 'function') {
            // Avoid flashing "Loading score…" when prefetched/cached PDFs render in < 180 ms.
            progressDelayTimer = setTimeout(function () {
                progressDelayTimer = null;
                if (isCurrentPdfLoad$$module$synpdf(loadParams, attempt) && shouldUpdate) {
                    showPdfLoadingProgress$$module$synpdf();
                }
            }, 180);
        } else {
            // Create the complete indicator before the first progress event.
            showPdfLoadingProgress$$module$synpdf();
        }

        // Debugging: Log PDF.js config
        const pdfjsOptions = {
            url: pdfData,
            verbosity: 1, // Enable PDF.js internal logging
            disableRange: false,
            // Fetch only the required chunks (head + tail + visible pages) so large
            // scores open in < 1s without downloading the whole file upfront.
            disableStream: true,
            disableAutoFetch: true,
            rangeChunkSize: PDF_RANGE_CHUNK_SIZE$$module$synpdf,
            disableFontFace: true, // Bypass font issues
        };
        console.debug("[PDF] PDF.js options:", pdfjsOptions);

        let loadingTask;
        let isFastRangeMode = false;
        let prefetchState;
        try {
            // A stalled import or first byte request has no PDF.js task yet.
            // Give both waits a single deadline, then switch to byte progress.
            const startupDeadline = existingLib && !useFastTransport ? null : new Promise((_, reject) => {
                if (typeof setTimeout !== 'function') return;
                loadParams.stallTimer = setTimeout(() => reject(new Error('PDF startup stalled')), PDF_STALL_TIMEOUT_MS);
            });
            prefetchState = useFastTransport
                ? prefetchPdfUrl$$module$synpdf(pdfData, 0)
                : null;
            const pdfjsLib = existingLib || await Promise.race([initializePDFjs(), startupDeadline]);
            // A different score may have been selected while the module loaded.
            if (!isCurrentPdfLoad$$module$synpdf(loadParams, attempt)) {
                clearProgressDelayTimer();
                return;
            }

            const sharedWorker = (typeof getSharedPdfWorker$$module$synpdf === 'function')
                ? getSharedPdfWorker$$module$synpdf(pdfjsLib)
                : null;
            if (sharedWorker) pdfjsOptions.worker = sharedWorker;

            if (prefetchState && typeof pdfjsLib.PDFDataRangeTransport === 'function') {
                const prefetched = await Promise.race([prefetchState.promise, startupDeadline]);
                if (!isCurrentPdfLoad$$module$synpdf(loadParams, attempt)) {
                    clearProgressDelayTimer();
                    return;
                }
                if (activePdfPrefetch$$module$synpdf === prefetchState) {
                    activePdfPrefetch$$module$synpdf = null;
                }
                prefetchState.adopted = true;
                if (prefetchState.loadingTask) {
                    isFastRangeMode = true;
                    loadingTask = prefetchState.loadingTask;
                    prefetchState.onRangeError = function (rangeError) {
                        handlePdfLoadFailure$$module$synpdf(loadingTask, rangeError, loadParams, attempt);
                    };
                } else if (prefetched && (prefetched.mode === 'full' || prefetched.mode === 'range')) {
                    isFastRangeMode = true;
                    loadingTask = openPrefetchedPdfTask$$module$synpdf(
                        pdfjsLib,
                        prefetched,
                        function (rangeError) {
                            handlePdfLoadFailure$$module$synpdf(loadingTask, rangeError, loadParams, attempt);
                        }
                    );
                } else {
                    loadingTask = pdfjsLib.getDocument(pdfjsOptions);
                }
            } else {
                loadingTask = pdfjsLib.getDocument(pdfjsOptions);
            }
        } catch (error) {
            clearProgressDelayTimer();
            if (!isCurrentPdfLoad$$module$synpdf(loadParams, attempt)) return;
            clearPdfStallTimer$$module$synpdf(loadParams);
            if (prefetchState && activePdfPrefetch$$module$synpdf === prefetchState) abortPdfPrefetch$$module$synpdf();
            if (error && error.name === 'AbortError') return;
            // Import/startup or initial range failures happen before a loading task exists.
            console.error('[PDF] PDF.js startup failed:', error);
            showPdfLoadFailure$$module$synpdf(loadParams, attempt, error);
            return;
        }
        currentPdfLoadingTask$$module$synpdf = loadingTask; // Store for cancellation
        loadParams.loadingTask = loadingTask;
        armStallTimer(loadingTask);

        // Progress handler
        loadingTask.onProgress = function (progressData) {
            if (!isCurrentPdfLoad$$module$synpdf(loadParams, attempt) ||
                currentPdfLoadingTask$$module$synpdf !== loadingTask) return;
            const loaded = Math.max(0, Number(progressData.loaded) || 0);
            const total = Math.max(0, Number(progressData.total) || 0);
            if (total > 0 && loaded >= total) {
                // Downloading is complete; large PDFs may still take time to parse.
                clearPdfStallTimer$$module$synpdf(loadParams);
            } else if (loaded > lastLoadedBytes) {
                armStallTimer(loadingTask);
            }
            lastLoadedBytes = Math.max(lastLoadedBytes, loaded);
            if (shouldUpdate && !isFastRangeMode) {
                const currentTime = new Date().getTime();
                const elapsedTime = Math.max(0.001, (currentTime - startTime) / 1000);
                const loadedMB = (loaded / (1024 * 1024)).toFixed(2);
                const totalMB = (total / (1024 * 1024)).toFixed(2);
                const speedMBps = (loadedMB / elapsedTime).toFixed(2);
                showPdfLoadingProgress$$module$synpdf();
                const progressBar = typeof document === 'undefined' ? null : document.getElementById('progress-bar');
                const progressInfo = typeof document === 'undefined' ? null : document.getElementById('progress-info');
                if (progressBar && progressInfo) {
                    if (total > 0) progressBar.value = Math.min(100, loaded / total * 100);
                    else progressBar.removeAttribute('value');
                    progressInfo.textContent = total > 0
                        ? `${loadedMB} MB / ${totalMB} MB - ${speedMBps} MBps`
                        : `${loadedMB} MB downloaded - ${speedMBps} MBps`;
                }

                if (typeof $ === 'function') $("#loadingMessage2").hide();
            }
        };

        // Handle PDF load
        loadingTask.promise
            .then(async function (pdf) {
                clearProgressDelayTimer();
                if (!isCurrentPdfLoad$$module$synpdf(loadParams, attempt) ||
                    currentPdfLoadingTask$$module$synpdf !== loadingTask) return;
                console.debug("[PDF] PDF.js loaded successfully");
                currentPdfLoadingTask$$module$synpdf = null; // Clear on success
                clearPdfStallTimer$$module$synpdf(loadParams);
                pdfDoc$$module$synpdf = pdf;
                if (typeof $ === 'function') $("#pagenum").attr("max", pdf.numPages);
                shouldUpdate = false;
                try {
                    await readPdfdoc$$module$synpdf(loadParams, attempt);
                    if (isCurrentPdfLoad$$module$synpdf(loadParams, attempt)) loadParams.autoRetries = 0;
                } catch (error) {
                    handlePdfBuildFailure$$module$synpdf(error, loadParams, attempt);
                }
            })
            .catch(function (error) {
                clearProgressDelayTimer();
                handlePdfLoadFailure$$module$synpdf(loadingTask, error, loadParams, attempt);
            });
    }
}

// Retry function for stalled/failed PDF loads (with cache-busting)
function retryPdfLoad$$module$synpdf(loadParams = lastPdfLoadParams$$module$synpdf) {
    if (!isCurrentPdfLoad$$module$synpdf(loadParams)) return;
    // An explicit user action starts a fresh retry budget for the same score.
    loadParams.autoRetries = 0;
    readPdf$$module$synpdf(pdfCacheBustUrl$$module$synpdf(loadParams.pdfData), loadParams.dataType, true, loadParams);
}



let renderedPages = 1;
// Initialize an array to store rendering tasks
var renderingTasks = [];

function isPhone() {
    if (typeof window === 'undefined' || typeof window.innerWidth !== 'number' || typeof window.innerHeight !== 'number') {
        return false;
    }
    const width = window.innerWidth;
    const height = window.innerHeight;

    // Consider it a phone if either dimension is small
    return Math.min(width, height) <= 768; // Typical phone breakpoint
}
let phoneCheck = isPhone();

// IntersectionObserver related variables and functions
let observer;
let pageCache = {};            // { [pageNum]: PDFPageProxy }
let pageView = {};            // { [pageNum]: { w, h, rotation } }

// Layout and raster work share in-flight page requests. Capture the cache so a
// late request from an old score cannot populate the new score's page cache.
function getPdfPage$$module$synpdf(pdf, pageNumber, cache = pageCache) {
    if (cache[pageNumber]) return Promise.resolve(cache[pageNumber]);
    const pending = pdf.getPage(pageNumber).then(page => {
        if (cache[pageNumber] === pending) cache[pageNumber] = page;
        return page;
    }, error => {
        if (cache[pageNumber] === pending) delete cache[pageNumber];
        throw error;
    });
    cache[pageNumber] = pending;
    return pending;
}
let renderedCanvasesQueue = new Set(); // Track rendered canvases
let MAX_RENDERED_PAGES = phoneCheck ? 4 : 8; // baseline

function updateMaxRenderedPages() {
    MAX_RENDERED_PAGES = phoneCheck
        ? 4
        : (window.twoUpMode ? 10 : 8);
    if (renderingQueue) {
        renderingQueue.concurrency = phoneCheck ? 1 : 2;
    }
}

let visiblePages = new Set();
let pageRenderPriorities = new Map();
let previousRenderScrollTop = 0;
let renderScrollDirection = 1;
var renderingStatus = {}; // Tracks the rendering status of each page
let activeRenderTasks = {}; // Tracks active PDF RenderTasks for cancellation

// Fast-scroll settling gate: during a rapid scrollbar drag or fling across dozens
// of pages, defer starting new PDF.js worker decodes until scrolling slows or
// settles (~85 ms). PDF.js worker GetOperatorList tasks cannot be preempted mid-decode,
// so queuing intermediate passing pages floods the single-threaded worker and adds
// multi-second latency when landing on the destination page.
const FAST_SCROLL_JUMP_MIN_PX = 900;
const FAST_SCROLL_SPEED_PX_PER_MS = 2.0;
const FAST_SCROLL_SETTLE_SPEED_PX_PER_MS = 0.35;
const FAST_SCROLL_SETTLE_MS = 85;
let scrollActivityEl = null;
let scrollActivityListener = null;
let fastScrollActive = false;
let fastScrollSettleTimer = null;
let lastScrollEventTop = 0;
let lastScrollEventTime = 0;
let slowScrollFrames = 0;
let programmaticScrollTargetY = null;
let programmaticScrollUntil = 0;

function nowMsForScroll() {
    return (typeof performance !== 'undefined' && typeof performance.now === 'function')
        ? performance.now()
        : Date.now();
}

function clearFastScrollState() {
    fastScrollActive = false;
    slowScrollFrames = 0;
    if (fastScrollSettleTimer !== null && typeof clearTimeout === 'function') {
        clearTimeout(fastScrollSettleTimer);
    }
    fastScrollSettleTimer = null;
}

function markProgrammaticScroll(targetY) {
    programmaticScrollTargetY = Math.round(targetY);
    programmaticScrollUntil = nowMsForScroll() + 120;
    clearFastScrollState();
}

function schedulePrioritizedPageRenders() {
    if (fastScrollActive) {
        renderingQueue.discardObsolete();
        return;
    }
    [...pageRenderPriorities.keys()].forEach(renderPageIfNotRendered);
    renderingQueue.runNext();
}

function flushFastScrollRenders() {
    const wasFast = fastScrollActive;
    clearFastScrollState();
    if (!wasFast) return;
    schedulePrioritizedPageRenders();
}

function onNotationScroll() {
    const scroller = document.getElementById('notation-scroll');
    if (!scroller) return;
    const now = nowMsForScroll();
    const scrollTop = scroller.scrollTop || 0;
    const dy = Math.abs(scrollTop - lastScrollEventTop);
    const dt = lastScrollEventTime > 0 ? (now - lastScrollEventTime) : Infinity;
    lastScrollEventTop = scrollTop;
    lastScrollEventTime = now;

    if (programmaticScrollTargetY !== null &&
        now <= programmaticScrollUntil &&
        Math.abs(scrollTop - programmaticScrollTargetY) <= 4) {
        programmaticScrollTargetY = null;
        programmaticScrollUntil = 0;
        clearFastScrollState();
        return;
    }

    const viewportHeight = scroller.clientHeight || 0;
    const jumpThreshold = Math.max(viewportHeight * 1.25, FAST_SCROLL_JUMP_MIN_PX);
    const speed = (dt > 0 && dt < 250) ? (dy / dt) : 0;
    const isFastStep = dy >= jumpThreshold || speed >= FAST_SCROLL_SPEED_PX_PER_MS;

    if (isFastStep) {
        fastScrollActive = true;
        slowScrollFrames = 0;
        if (fastScrollSettleTimer !== null && typeof clearTimeout === 'function') {
            clearTimeout(fastScrollSettleTimer);
        }
        if (typeof setTimeout === 'function') {
            fastScrollSettleTimer = setTimeout(flushFastScrollRenders, FAST_SCROLL_SETTLE_MS);
        }
        return;
    }

    if (fastScrollActive) {
        // Exit early once trackpad/touch momentum slows onto the destination page.
        if (dt > 0 && dt < 120 && speed < FAST_SCROLL_SETTLE_SPEED_PX_PER_MS) {
            slowScrollFrames++;
            if (slowScrollFrames >= 2) {
                flushFastScrollRenders();
                return;
            }
        } else {
            slowScrollFrames = 0;
        }
        if (fastScrollSettleTimer !== null && typeof clearTimeout === 'function') {
            clearTimeout(fastScrollSettleTimer);
        }
        if (typeof setTimeout === 'function') {
            fastScrollSettleTimer = setTimeout(flushFastScrollRenders, FAST_SCROLL_SETTLE_MS);
        }
    }
}

let Demaat = false;

// RenderingQueue Class for Controlled Concurrency
class RenderingQueue {
    constructor(concurrency = 2) { // Adjust concurrency as needed
        this.queue = [];
        this.running = 0;
        this.runningJobs = new Set();
        this.concurrency = concurrency;
    }

    enqueue(task, priority, onDiscard) {
        this.queue.push({ task, priority, onDiscard });
        // Batch an observer update so visible pages precede speculative work.
        queueMicrotask(() => this.runNext());
    }

    discardObsolete() {
        this.queue = this.queue.filter(job => {
            if (Number.isFinite(job.priority())) return true;
            job.onDiscard();
            return false;
        });
    }

    hasActiveVisibleJob() {
        for (const job of this.runningJobs) {
            if (job.priority() <= 1) return true;
        }
        return false;
    }

    runNext() {
        this.discardObsolete();
        if (fastScrollActive) return;
        this.queue.sort((leftJob, rightJob) => leftJob.priority() - rightJob.priority());
        while (this.running < this.concurrency && this.queue.length) {
            const nextPriority = this.queue[0].priority();
            // Never let off-screen prefetch (priority >= 2) steal single-threaded
            // worker CPU or network bandwidth while a visible page (priority <= 1) renders.
            if (nextPriority >= 2 && this.hasActiveVisibleJob()) {
                break;
            }
            const job = this.queue.shift();
            this.running++;
            this.runningJobs.add(job);
            Promise.resolve().then(job.task).catch(error => {
                console.error('Rendering task failed:', error);
            }).finally(() => {
                this.running--;
                this.runningJobs.delete(job);
                this.runNext();
            });
        }
    }

    clear() {
        this.queue.forEach(job => job.onDiscard());
        this.queue = [];
    }
}

// Initialize the rendering queue with desired concurrency (1 on phones to cut peak bitmap RAM in half)
var renderingQueue = new RenderingQueue(phoneCheck ? 1 : 2);
updateMaxRenderedPages();

// Initialize IntersectionObserver
function initIntersectionObserver() {
    if (observer) observer.disconnect();
    if (scrollActivityEl && scrollActivityListener && typeof scrollActivityEl.removeEventListener === 'function') {
        scrollActivityEl.removeEventListener('scroll', scrollActivityListener);
    }
    scrollActivityEl = null;
    scrollActivityListener = null;
    clearFastScrollState();
    programmaticScrollTargetY = null;
    programmaticScrollUntil = 0;

    visiblePages.clear();
    pageRenderPriorities.clear();
    const scroller = document.getElementById('notation-scroll');
    previousRenderScrollTop = scroller?.scrollTop || 0;
    lastScrollEventTop = previousRenderScrollTop;
    lastScrollEventTime = 0;
    renderScrollDirection = 1;
    if (scroller && typeof scroller.addEventListener === 'function') {
        scrollActivityEl = scroller;
        scrollActivityListener = onNotationScroll;
        scroller.addEventListener('scroll', scrollActivityListener, { passive: true });
    }
    const options = {
        root: scroller,
        // Track actual visibility; neighboring pages are scheduled separately.
        rootMargin: '0px',
        threshold: 0
    };
    observer = new IntersectionObserver(handleIntersect, options);
}

// Callback for IntersectionObserver
function handleIntersect(entries) {
    const scroller = document.getElementById('notation-scroll');
    const scrollTop = scroller?.scrollTop || 0;
    if (scrollTop !== previousRenderScrollTop) {
        renderScrollDirection = scrollTop > previousRenderScrollTop ? 1 : -1;
        previousRenderScrollTop = scrollTop;
    }
    entries.forEach(entry => {
        const canvas = entry.target;
        if (document.getElementById(canvas.id) !== canvas) return;
        const pageNumber = parseInt(canvas.id.replace('canvas', ''), 10);

        if (entry.isIntersecting) {
            visiblePages.add(pageNumber);
        } else {
            visiblePages.delete(pageNumber);
        }
    });

    pageRenderPriorities.clear();
    const max = pdfDoc$$module$synpdf?.numPages || 0;
    const spreadSize = window.twoUpMode ? 2 : 1;
    const prioritize = (page, priority) => {
        if (page < 1 || page > max) return;
        pageRenderPriorities.set(page, Math.min(priority, pageRenderPriorities.get(page) ?? Infinity));
    };
    visiblePages.forEach(page => {
        prioritize(page, 0);
        const spreadStart = spreadSize === 2 ? page - ((page - 1) % 2) : page;
        for (let side = 0; side < spreadSize; side++) {
            prioritize(spreadStart + side, 1); // include the other half of a spread
            prioritize(spreadStart + side + renderScrollDirection * spreadSize, 2);
            if (!phoneCheck) {
                prioritize(spreadStart + side + renderScrollDirection * spreadSize * 2, 3);
            }
            prioritize(spreadStart + side - renderScrollDirection * spreadSize, phoneCheck ? 3 : 4);
        }
    });
    // Abort in-flight renders for pages left behind by a fast scroll/jump so they
    // release worker decode memory immediately instead of piling up behind the fling.
    Object.keys(activeRenderTasks).forEach(pageKey => {
        const pageNum = Number(pageKey);
        if (!Number.isFinite(pageRenderPriorities.get(pageNum))) {
            const task = activeRenderTasks[pageKey];
            delete activeRenderTasks[pageKey];
            try { task.cancel(); } catch (e) {}
        }
    });
    // Reprioritize existing jobs and remove pages left behind by a jump.
    schedulePrioritizedPageRenders();
}

// Keep speculative pages at normal resolution. Only visible pages need extra
// pixels after a pinch. Use the rotated page aspect ratio to cap backing memory.
function pageRasterWidth(pageIndex, geometry) {
    const density = Math.min(window.devicePixelRatio || 1, phoneCheck ? 1.5 : 2);
    const touch = phoneCheck || window.navigator?.maxTouchPoints > 0;
    const zoom = touch && visiblePages.has(pageIndex) ? Math.max(1, window.__cssScale || 1) : 1;
    const maxPixels = phoneCheck ? 2400000 : 6000000;
    return Math.min(deMetriek$$module$synpdf[0] * density * zoom,
        Math.sqrt(maxPixels * geometry.w / geometry.h));
}

function renderPageIfNotRendered(pageIndex) {
    const canvasId = `canvas${pageIndex}`;
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;

    const upgrading = canvas.classList.contains('rendered');
    if (upgrading) {
        renderedCanvasesQueue.delete(canvasId);
        renderedCanvasesQueue.add(canvasId);
        // Keep sharper pixels when zooming out. A pixel of tolerance avoids
        // repeated renders from rounding the fractional PDF.js viewport.
        if (!visiblePages.has(pageIndex) || !pageView[pageIndex] ||
            pageRasterWidth(pageIndex, pageView[pageIndex]) <= canvas.width + 1) return;
    }
    if (renderingStatus[pageIndex] === 'rendering' || renderingStatus[pageIndex] === 'queued') return;
    const pdf = pdfDoc$$module$synpdf;
    const cache = pageCache;
    const isCurrent = () => pdfDoc$$module$synpdf === pdf && cache === pageCache &&
        document.getElementById(canvasId) === canvas;
    const priority = () => {
        if (!isCurrent()) return Infinity;
        // Fill empty visible pages first, then sharpen, then prefetch.
        if (upgrading) return visiblePages.has(pageIndex) ? 1 : Infinity;
        return pageRenderPriorities.get(pageIndex) ?? Infinity;
    };
    const syncStatus = () => {
        if (isCurrent()) renderingStatus[pageIndex] = canvas.classList.contains('rendered') ? 'rendered' : 'idle';
    };
    renderingStatus[pageIndex] = 'queued';

    renderingQueue.enqueue(async () => {
        if (!Number.isFinite(priority())) { syncStatus(); return; }
        renderingStatus[pageIndex] = 'rendering';
        let renderTask, loadedPage, buffer;
        let rendered = false;
        try {
            loadedPage = await getPdfPage$$module$synpdf(pdf, pageIndex, cache);
            if (!Number.isFinite(priority())) return;
            if (!pageView[pageIndex]) {
                const natural = loadedPage.getViewport({ scale: 1 });
                pageView[pageIndex] = { w: natural.width, h: natural.height, rotation: loadedPage.rotate || 0 };
            }
            const geometry = pageView[pageIndex];
            const width = pageRasterWidth(pageIndex, geometry);
            if (upgrading && width <= canvas.width + 1) return;
            const viewport = loadedPage.getViewport({ scale: width / geometry.w, rotation: geometry.rotation || 0 });

            // Never let PDF.js clear a page the reader can already see.
            if (upgrading) buffer = document.createElement('canvas');
            const target = buffer || canvas;
            target.width = Math.floor(viewport.width);
            target.height = Math.floor(viewport.height);
            const context = target.getContext('2d');
            if (!context) return;
            context.imageSmoothingEnabled = !phoneCheck;

            renderTask = loadedPage.render({ canvasContext: context, viewport });
            activeRenderTasks[pageIndex] = renderTask;
            await renderTask.promise;
            if (!isCurrent() || activeRenderTasks[pageIndex] !== renderTask) return;
            if (upgrading) {
                if (!visiblePages.has(pageIndex) || pageRasterWidth(pageIndex, geometry) <= canvas.width + 1) return;
                // Resize and copy in the same turn, preserving the live element,
                // CSS geometry, observers, click handlers and scroll position.
                const live = canvas.getContext('2d');
                if (!live || context.isContextLost?.() || live.isContextLost?.()) return;
                canvas.width = buffer.width;
                canvas.height = buffer.height;
                live.drawImage(buffer, 0, 0);
            } else {
                canvas.classList.add('rendered');
                manageRenderedCanvases(canvasId);
            }
            rendered = true;
        } catch (err) {
            if (err?.name !== 'RenderingCancelledException') {
                console.error(`[PDF] Render failed for page ${pageIndex}: `, err);
            }
        } finally {
            if (buffer) buffer.width = buffer.height = 0;
            if (!upgrading && !rendered && !canvas.classList.contains('rendered')) clearCanvas(canvas);
            if (renderTask && activeRenderTasks[pageIndex] === renderTask) {
                delete activeRenderTasks[pageIndex];
            }
            syncStatus();
            if (loadedPage && typeof loadedPage.cleanup === 'function') {
                try { loadedPage.cleanup(); } catch (e) {}
            }
            if (loadedPage && cache[pageIndex] === loadedPage && !visiblePages.has(pageIndex)) {
                delete cache[pageIndex];
            }
            // A pinch can finish while the first paint or an earlier upgrade
            // is running. Check the latest scale once, without retrying errors.
            if (rendered && isCurrent() && visiblePages.has(pageIndex)) renderPageIfNotRendered(pageIndex);
        }
    }, priority, syncStatus);
}

// Function to manage the rendered canvases queue
function manageRenderedCanvases(canvasId) {
    canShowDemaat = true;
    $('.demaat').show();

    // If the canvas is already in the set, remove it to re-add (to update its position)
    if (renderedCanvasesQueue.has(canvasId)) {
        renderedCanvasesQueue.delete(canvasId);
    }

    // Add the canvasId to the set
    renderedCanvasesQueue.add(canvasId);

    // If the number of rendered pages exceeds the maximum, remove the oldest
    while (renderedCanvasesQueue.size > MAX_RENDERED_PAGES) {
        let toDrop = null;
        for (const cachedCanvasId of renderedCanvasesQueue) {
            const cachedPageIndex = parseInt(cachedCanvasId.replace('canvas', ''), 10);
            if (!visiblePages.has(cachedPageIndex)) {
                toDrop = cachedCanvasId;
                break;
            }
        }

        // Never erase a page the reader can currently see, even when zoomed out.
        if (!toDrop) break;

        if (toDrop) {
            renderedCanvasesQueue.delete(toDrop);
            const cnv = document.getElementById(toDrop);
            if (cnv) clearCanvas(cnv);
            const evictedPage = parseInt(toDrop.replace('canvas', ''), 10);
            if (!Number.isNaN(evictedPage) && renderingStatus[evictedPage] === 'rendered') {
                renderingStatus[evictedPage] = 'idle';
            }
        }
    }
}

// Function to clear a canvas
function clearCanvas(canvas) {
    // CSS dimensions preserve layout while the large pixel buffer is released.
    canvas.width = 1;
    canvas.height = 1;
    canvas.classList.remove('rendered'); // Mark the canvas as not rendered
}

// Release canvas backing stores and jQuery event data before removing score DOM.
function releaseCanvasesInContainer$$module$synpdf(container) {
    if (!container || typeof container.querySelectorAll !== 'function') return;
    const canvases = container.querySelectorAll('canvas');
    for (let i = 0; i < canvases.length; i++) {
        const canvas = canvases[i];
        if (typeof $ === 'function') {
            try { $(canvas).off(); } catch (e) {}
        }
        canvas.classList?.remove('rendered');
        canvas.width = 0;
        canvas.height = 0;
    }
}
if (typeof window !== 'undefined') {
    window.releaseCanvasesInContainer$$module$synpdf = releaseCanvasesInContainer$$module$synpdf;
}

function refreshMetricGeometry$$module$synpdf() {
    const cursor = msc_wz$$module$synpdf;
    const notation = deNot$$module$synpdf;
    if (!cursor || !notation || rendering$$module$synpdf) return;

    const scrollTop = notation.scrollTop;
    const scrollLeft = notation.scrollLeft;
    const scrollBehavior = notation.style['scroll-behavior'];
    const previousScrollFlag = scrollFlag;
    const scoreTime = cursor.cursorTime;

    deMaten$$module$synpdf = [];
    Cs$$module$synpdf = [];
    pageStfIx$$module$synpdf = [];
    document.querySelectorAll('#notation-scroll > canvas[id^="canvas"]').forEach(function (canvas) {
        const pageNum = Number(canvas.id.replace('canvas', ''));
        const page = deMetriek$$module$synpdf[pageNum];
        knip$$module$synpdf(canvas, page, Number(canvas.dataset.pageOffset), pageNum);
        pageStfIx$$module$synpdf.push(Cs$$module$synpdf.length);
        Cs$$module$synpdf = Cs$$module$synpdf.concat(page.cxs);
    });
    if (Cs$$module$synpdf.length && deMaten$$module$synpdf.length) addDummySys$$module$synpdf(true);

    xcurprev$$module$synpdf = ycurprev$$module$synpdf = scrollYCurPrev$$module$synpdf = -1;
    try {
        scrollFlag = 1;
        cursor.time2x(scoreTime);
    } finally {
        // Keep the page being edited in place, including when it is away from
        // the playback cursor. Cancel any automatic highlight scrolling.
        notation.scrollTo({ top: scrollTop, left: scrollLeft, behavior: 'instant' });
        notation.style['scroll-behavior'] = scrollBehavior;
        scrollFlag = previousScrollFlag;
    }
}

function compPage$$module$synpdf(canvas, pageNum, cumulativeHeight) {
    canvas.dataset.pageOffset = cumulativeHeight;
    var pageMetricArray = deMetriek$$module$synpdf[pageNum];
    pageNumChanged$$module$synpdf = 0;
    canvas = knip$$module$synpdf(canvas, pageMetricArray, cumulativeHeight, pageNum); // Generates measure boxes (deMaten)
    pageStfIx$$module$synpdf.push(Cs$$module$synpdf.length);
    Cs$$module$synpdf = Cs$$module$synpdf.concat(pageMetricArray.cxs);
    msc_wz$$module$synpdf || startIntf$$module$synpdf(canvas);
    $("#notation-scroll").append(canvas);

    const deferJump = (typeof deNot$$module$synpdf !== 'undefined' && deNot$$module$synpdf && deNot$$module$synpdf.__initialPdfJumpTarget) || null;
    if (!window.twoUpMode && pageNum === 1 && !window.__didInitialOneUpFit && !deferJump) {
        requestAnimationFrame(() => {
            resizePageFitToWidth();         // now measures scroller.clientWidth
            window.__didInitialOneUpFit = true;
        });
    }
    // If user already zoomed / we already fit a spread, bring newly appended canvas to that scale
    if (window.__cssScale && window.__cssScale !== 1) {
        const baseW = parseFloat(canvas.style.width) || canvas.clientWidth || 0;
        const baseH = parseFloat(canvas.style.height) || canvas.clientHeight || 0;
        canvas.style.width = (baseW * window.__cssScale) + 'px';
        canvas.style.height = (baseH * window.__cssScale) + 'px';
    }

    // Start observing the canvas for visibility (deferred when jumping directly to a later page)
    if (observer && !deferJump) {
        observer.observe(canvas);
    }
    if (pageNum === 1 && newInstrumentTime2xFlag === 1) {
        const scoreTime = deferJump
            ? deferJump.scoreTime
            : ((elmed$$module$synpdf?.getCurrentTime?.() ?? elmed$$module$synpdf?.currentTime ?? 0) - offset$$module$synpdf);
        if (deferJump) {
            demix$$module$synpdf = deferJump.mix;
            msc_wz$$module$synpdf.cursorTime = scoreTime;
        } else {
            msc_wz$$module$synpdf.time2x(scoreTime);
        }
        newInstrumentTime2xFlag = 0;
    } else if (pageNum === 1 && deferJump && msc_wz$$module$synpdf) {
        demix$$module$synpdf = deferJump.mix;
        msc_wz$$module$synpdf.cursorTime = deferJump.scoreTime;
    }
    if (window.twoUpMode && !window.__didInitialTwoUpFit && !deferJump && pageNum === 2) {
        requestAnimationFrame(() => {
            // 2-up fit for the current viewport (height + spread width)
            const prev = window.__TwoUpAllowScaleOnce;
            window.__TwoUpAllowScaleOnce = true;
            try { resizePageFitToHeight(); } finally { window.__TwoUpAllowScaleOnce = prev; }

            // Wait an extra frame so layout settles before positioning the shader
            requestAnimationFrame(() => {
                window.__didInitialTwoUpFit = true;
                const scoreTime = (msc_wz$$module$synpdf?.cursorTime)
                    ?? ((elmed$$module$synpdf?.getCurrentTime?.() ?? elmed$$module$synpdf?.currentTime ?? 0)
                        - (window.offset$$module$synpdf || 0));
                xcurprev$$module$synpdf = -1;
                ycurprev$$module$synpdf = -1;
                scrollYCurPrev$$module$synpdf = -1;
                msc_wz$$module$synpdf?.time2x(scoreTime);
            });
        });
    }
    $(canvas).on("mousedown touchstart", kliklang$$module$synpdf);
    if (!deferJump && deMaten$$module$synpdf.length >= demix$$module$synpdf && msc_wz$$module$synpdf.cursorTime) {
        msc_wz$$module$synpdf.time2x(msc_wz$$module$synpdf.cursorTime);
    }
    return canvas;
}


function tick$$module$synpdf(frameCount) {
    if (elmed$$module$synpdf && msc_wz$$module$synpdf && (!yubchk$$module$synpdf || elmed$$module$synpdf == ybplayer$$module$synpdf)) {
        var mediaTime = yubchk$$module$synpdf ? elmed$$module$synpdf.getCurrentTime() : elmed$$module$synpdf.currentTime;
        var scoreTime = mediaTime - offset$$module$synpdf;
        if (window.__measureClickPlaySuppressUntil &&
            Date.now() < window.__measureClickPlaySuppressUntil &&
            typeof window.__measureClickPlayMediaTime === 'number') {
            if (Math.abs(mediaTime - window.__measureClickPlayMediaTime) > 0.2) {
                msc_wz$$module$synpdf.time2x(window.__measureClickPlayMediaTime - offset$$module$synpdf);
                scrollFlag = 0;
                return;
            }
            window.__measureClickPlaySuppressUntil = 0;
            window.__measureClickPlayMediaTime = undefined;
        }
        if (isSwitchingRecording || blockTime2x) {
            console.log("Tick blocked. Time:", scoreTime, "Switching:", isSwitchingRecording, "blockTime2x:", blockTime2x);
        } else if (frameCount && 0 != frameCount % 10) {
            // Skip update to throttle calls
        } else {
            msc_wz$$module$synpdf.time2x(scoreTime, true);
        }
        scrollFlag = 0;
    }
}

//Long-click/touch handling
function kliklang$$module$synpdf(startEvent) {
    void 0 == touchDev$$module$synpdf && (touchDev$$module$synpdf = "touchstart" == startEvent.type);

    // Allow 2-finger gestures (pinch zoom) to bubble up - only intercept single-finger touches
    if (startEvent.type === "touchstart" && startEvent.originalEvent && startEvent.originalEvent.touches && startEvent.originalEvent.touches.length >= 2) {
        return; // Let pinch zoom handler on notation-scroll handle it
    }

    var $gestureTarget = touchDev$$module$synpdf ? $(this) : $("body");
    startEvent.stopPropagation();
    if (hideMenuHelp$$module$synpdf(0) || touchDev$$module$synpdf && "mousedown" == startEvent.type) startEvent.preventDefault();
    else {
        touch_moved$$module$synpdf = 0;
        var touchPoint = touchDev$$module$synpdf ? startEvent.originalEvent.changedTouches[0] : startEvent;
        var startClientY = touchPoint.clientY,
            startClientX = touchPoint.clientX;
        touch_tb$$module$synpdf = (new Date).getTime();
        var shiftHeld = touchPoint.shiftKey;
        $gestureTarget.on(touchDev$$module$synpdf ? "touchmove" : "mousemove",
            function (moveEvent) {
                moveEvent.stopPropagation();
                var movePoint = touchDev$$module$synpdf ? moveEvent.originalEvent.changedTouches[0] : moveEvent;
                touch_moved$$module$synpdf = 10 < Math.abs(movePoint.clientY - startClientY) + Math.abs(movePoint.clientX - startClientX);
            });
        $gestureTarget.on(touchDev$$module$synpdf ? "touchend" : "mouseup", function (endEvent) {
            endEvent.stopPropagation();
            if (endEvent.cancelable) endEvent.preventDefault();
            $gestureTarget.off("mousemove touchmove mouseup touchend");
            if (!touch_moved$$module$synpdf) {
                var endPoint = touchDev$$module$synpdf ? endEvent.originalEvent.changedTouches[0] : endEvent;
                var longPress = 500 < (new Date).getTime() - touch_tb$$module$synpdf;
                const $sc = $("#notation-scroll");
                // client coordinates and the viewport rect stay aligned when the page scrolls.
                const rect = $sc[0].getBoundingClientRect();
                const notationX = endPoint.clientX - rect.left + $sc.scrollLeft(); // notation-space X
                const notationY = endPoint.clientY - rect.top + $sc.scrollTop();   // notation-space Y

                // Double-tap detection for mobile
                var now = Date.now();
                var isDoubleTap = false;
                if (window.__lastTapTime && (now - window.__lastTapTime) < 400) {
                    // Double-tap detected
                    isDoubleTap = true;
                    window.__lastTapTime = 0; // Reset to prevent triple-tap
                } else {
                    window.__lastTapTime = now;
                }

                longPress && opt$$module$synpdf.annot ? msc_wz$$module$synpdf.annot(notationX, notationY) : msc_wz$$module$synpdf.x2time(notationX, notationY, longPress, isDoubleTap || shiftHeld);


            }
        });
    }
}

function startIntf$$module$synpdf(canvas) {
    elmed$$module$synpdf || (elmed$$module$synpdf = dummyPlayer$$module$synpdf);
    msc_wz$$module$synpdf = new Wijzer$$module$synpdf(times$$module$synpdf, canvas, msc_wz$$module$synpdf ? msc_wz$$module$synpdf.line : 0, msc_wz$$module$synpdf ? msc_wz$$module$synpdf.time_ix : 1);
    $("#wait").css("display", "none");
    $("#rollijn")
        .off("mousedown.synpdfRollijn touchstart.synpdfRollijn")
        .on("mousedown.synpdfRollijn touchstart.synpdfRollijn", lijn_shift$$module$synpdf);
    opt$$module$synpdf.offrol && $("#rollijn").css("top", opt$$module$synpdf.offrol);
    doresize$$module$synpdf = 0;

    // Show favorite and annotation buttons now that toolbar is created
    if (typeof window.showFavoriteButton === 'function' && window.currentPieceGlobal) {
        window.showFavoriteButton(true);
    }
    if (typeof window.checkIfFavorited === 'function' && window.currentPieceGlobal) {
        window.checkIfFavorited(window.currentPieceGlobal);
    }
    if (typeof window.initAnnotations === 'function' && window.currentMetricArrGlobal) {
        window.initAnnotations(window.currentMetricArrGlobal);
    }
}

// Vars for restoring position after resizing/rotating
let __restoreTime = null;
let __restoreMix = null;

function resizePdf$$module$synpdf(scrollType) {
    if (scrollType === 1) {
        doresize$$module$synpdf = 1;
        deNot$$module$synpdf.style["scroll-behavior"] = "auto";
    }
    if (!pdfDoc$$module$synpdf || !Number.isFinite(pdfDoc$$module$synpdf.numPages)) return;
    const pdfDocument = pdfDoc$$module$synpdf;

    $("#wait").text("Recomputing systems ...").css({ display: "block", background: "rgb(200,200,255)" });

    readPdfdoc$$module$synpdf().then(function () {
        if (pdfDoc$$module$synpdf !== pdfDocument) return;
        // Decide how to restore position
        const scroller = document.getElementById('notation-scroll');
        const inTwoUp = !!scroller && scroller.classList.contains('two-up');

        let scoreTime;
        if (inTwoUp && typeof __restoreMix === 'number' &&
            Array.isArray(deTijden$$module$synpdf) &&
            deTijden$$module$synpdf[__restoreMix]) {
            // Anchor to the same measure to keep the same spread
            scoreTime = deTijden$$module$synpdf[__restoreMix].t;
            // ensure time2x() executes the 2-up spread snap branch
            window.twoUpInitialScrollPending = true;
        } else {
            // fall back to time-based restore
            const now = (elmed$$module$synpdf?.getCurrentTime?.() ?? elmed$$module$synpdf?.currentTime ?? 0);
            scoreTime = (__restoreTime != null) ? __restoreTime : (now - offset$$module$synpdf);
        }

        // force a reposition even if measure coords match cached previous
        xcurprev$$module$synpdf = -1;
        ycurprev$$module$synpdf = -1;
        scrollYCurPrev$$module$synpdf = -1;

        msc_wz$$module$synpdf.time2x(scoreTime);
        msc_wz$$module$synpdf.setTmargin();

        // clear restore hints
        __restoreTime = null;
        __restoreMix = null;
    }).catch(function (err) {
        if (pdfDoc$$module$synpdf !== pdfDocument) return;
        if (err && err.message === 'PDF not loaded') return;
        console.error('[PDF] Rebuild failed:', err);
    });
}

function resizePdfSyn$$module$synpdf() {
    rendering$$module$synpdf ? (doresize$$module$synpdf = 1, $("#wait").html("Resize waits on rendering ..."), $("#wait").css({
        display: "block",
        background: "rgb(255,200,200)"
    })) : resizePdf$$module$synpdf()
}

function yubApiReady$$module$synpdf() {
    ybplayer$$module$synpdf = new YT.Player("vidyub", {
        playerVars: {
            disablekb: 1 // keyboard controls mess up measure nav
        },
        events: {
            'onReady': function () {
                $("#yubuse").prop("checked", !0);
                yubload$$module$synpdf();
                setupPlayPauseButton();
                onPlayerReady();

            },
            'onStateChange': onPlayerStateChange
        }
    });
}
function onPlayerReady() {
    document.getElementById('notation').focus();
}


async function onPlayerStateChange(event) {
    if (bypassTickFlag === 1) {
        try {
            console.log(newPlayerCue);
            await seekToPromise(newPlayerCue); // Seek to the calculated time
            elmed$$module$synpdf.playVideo();
            bypassTickFlag = 0;
            isSwitchingRecording = false; // Reset flag after successful seek
            blockTime2x = false;
        } catch (error) {
            if (error.message === 'Cancelled') {
                console.log('Seek cancelled (new request started).');
                // Do NOT reset flags; let the new request handle it.
                return;
            }
            console.error('Failed to seek video:', error);
            isSwitchingRecording = false; // Reset even on error (real error)
            bypassTickFlag = 0;
        }
    }

    if (event.data == YT.PlayerState.CUED) {
        scrollFlag = 1;

        if (document.getElementById('notation-scroll')?.classList.contains('two-up')) {
            window.twoUpInitialScrollPending = true;
            window.__twoUpPrevPage = undefined;
        }
        if (msc_wz$$module$synpdf) {
            msc_wz$$module$synpdf.time2x(newPlayerCue - offset$$module$synpdf);
        }
        setNotationHeight$$module$synpdf();
        isSwitchingRecording = false; // Reset flag after cueing
    }

    if (event.data == YT.PlayerState.PLAYING) {
        dummyPlayer$$module$synpdf.setKlok(tick$$module$synpdf, 50);
        setPauseState$$module$synpdf(false);
    } else {
        dummyPlayer$$module$synpdf.clearKlok();
        setPauseState$$module$synpdf(true, event.data === YT.PlayerState.BUFFERING);
    }

    if (event.data == YT.PlayerState.PAUSED) {
        scrollFlag = 1;
    }

    setTimeout(updatePlayPauseButton, 250); // Update UI
}



// Global variable to track the latest seek request
let latestSeekId = 0;

function seekToPromise(time) {
    const seekId = ++latestSeekId; // Increment ID for this new request
    return new Promise((resolve, reject) => {
        elmed$$module$synpdf.seekTo(time, true);

        // Listen for the video time to update
        const interval = setInterval(() => {
            // Check if a newer seek has started
            if (seekId !== latestSeekId) {
                clearInterval(interval);
                reject(new Error('Cancelled'));
                return;
            }

            // Use a small tolerance for time comparison (0.5s)
            if (Math.abs(elmed$$module$synpdf.getCurrentTime() - time) < 0.5) {
                clearInterval(interval);
                resolve();
            }
        }, 100);

        // Add a timeout
        setTimeout(() => {
            clearInterval(interval);
            if (seekId === latestSeekId) {
                // Only reject if we are still the active seek
                reject(new Error('Timeout after trying to seek to the desired time'));
            } else {
                // If superseded, reject as cancelled
                reject(new Error('Cancelled'));
            }
        }, 10000);  // 10 seconds timeout
    });
}

function yubload$$module$synpdf(readyCallback) {
    function setLoadingDisabled(isDisabled) {
        $("#yubuse").attr("disabled", isDisabled);
        $("#yublbl").css("color", isDisabled ? "#aaa" : "#000");
        $("#yubload").toggle(isDisabled)
    }
    readyCallback && (onYouTubeAPIContinue$$module$synpdf = readyCallback);
    "undefined" == typeof YT ? (setLoadingDisabled(!0), $("#yubuse").prop("checked", !1), $.getScript("https://www.youtube.com/iframe_api")) : (setLoadingDisabled(!1), onYouTubeAPIContinue$$module$synpdf())
}

function setPlayer$$module$synpdf(mediaUrl, srcUrl) {
    srcUrl = srcUrl.replace("www.dropbox", "dl.dropboxusercontent").split("?")[0];
    mediaFnm$$module$synpdf = 0 == srcUrl.indexOf("http") ? srcUrl : mediaUrl;
    mediaUrl = mediaUrl.split("?")[0];
    $("#vid, #aud").attr("src", "");
    ybplayer$$module$synpdf && ybplayer$$module$synpdf.stopVideo();
    dummyPlayer$$module$synpdf.pause();
    var startTimeFallback = 0 <= opt$$module$synpdf.btime ? opt$$module$synpdf.btime : offset$$module$synpdf;
    if (mediaUrl) {
        yubchk$$module$synpdf = 0;
        if (/\.webm$|\.mp4$/i.test(mediaUrl)) {
            mediaUrl = $("#vid");
            if (0 == mediaUrl.length) return;
            $("#vidyub, #aud").css("display",
                "none")
        } else {
            mediaUrl = $("#aud");
            if (0 == mediaUrl.length) return;
            $("#vidyub, #vid").css("display", "none")
        }
        mediaUrl.css("display", "inline-block");
        elmed$$module$synpdf = mediaUrl.get(0);
        /\.ogg$/i.test(srcUrl) && (elmed$$module$synpdf.canPlayType("audio/ogg") || (srcUrl = srcUrl.replace(/\.ogg$/i, ".mp3")));
        /\.webm$/i.test(srcUrl) && (elmed$$module$synpdf.canPlayType("video/webm") || (srcUrl = srcUrl.replace(/\.webm$/i, ".mp4")));
        mediaUrl.attr("src", srcUrl);
        mediaUrl.on("playing", function () {
            dummyPlayer$$module$synpdf.setKlok(null, 0);
            setPauseState$$module$synpdf(!1)
        });
        mediaUrl.on("pause", function () {
            dummyPlayer$$module$synpdf.clearKlok();
            setPauseState$$module$synpdf(!0)
        });
        mediaUrl.on("loadedmetadata", function () {
            setNotationHeight$$module$synpdf();
            elmed$$module$synpdf.currentTime = startTimeFallback
        });
        setNotationHeight$$module$synpdf()
        // below media_height is changed from 30% to 200px
    } else yubchk$$module$synpdf = 1, opt$$module$synpdf.media_height || (opt$$module$synpdf.media_height = "200px"), $("#vid, #aud").css("display", "none"), $("#vidyub").css("display", "inline-block"), yubload$$module$synpdf(function () {
        elmed$$module$synpdf = ybplayer$$module$synpdf;
        // Use URL start time override if set (for share links with ?t=), otherwise use default
        var startTime = (window.urlStartTimeOverride > 0) ? window.urlStartTimeOverride : startTimeFallback;
        if (window.urlStartTimeOverride) {
            console.log('Using URL start time override:', startTime);
            delete window.urlStartTimeOverride; // Clear after use
        }
        newPlayerCue = startTime;
        elmed$$module$synpdf.cueVideoById({
            videoId: opt$$module$synpdf.yubvid,
            startSeconds: startTime
        });
    })
}

function changeStartTime(newTime) {
    elmed$$module$synpdf.cueVideoById({
        videoId: opt$$module$synpdf.yubvid,
        startSeconds: newTime
    });

}
function setNotationHeight$$module$synpdf() {
    $("#buttons").toggleClass("noheight", !!opt$$module$synpdf.noplyr);
    $("#knop").toggle(!!opt$$module$synpdf.playbtn);
    var buttonsHeight = parseFloat($("#buttons").css("height"));
    // $("#vidyub").css("width", (1.52 * buttonsHeight).toFixed());
    msc_wz$$module$synpdf && msc_wz$$module$synpdf.setTmargin();
}

function lijn_shift$$module$synpdf(startEvent) {
    startEvent.preventDefault();
    startEvent.stopPropagation();
    var isTouch = "touchstart" == startEvent.type;
    $("#rollijn").toggleClass("rolgroen");
    var dragTarget = isTouch ? $("#rollijn") : $("body");
    dragTarget.on(isTouch ? "touchmove" : "mousemove", function (moveEvent) {
        $("#notation-scroll").offset();
        opt$$module$synpdf.offrol = (100 * ((isTouch ? moveEvent.originalEvent.touches[0].clientY : moveEvent.clientY) - dottedHeight$$module$synpdf / 2) / document.body.clientHeight).toFixed(2) + "%";
        $("#rollijn").css("top", opt$$module$synpdf.offrol);
        msc_wz$$module$synpdf && msc_wz$$module$synpdf.setTmargin()
    });
    dragTarget.on(isTouch ? "touchend" : "mouseup", function (endEvent) {
        dragTarget.off("mousemove touchmove mouseup touchend");
        $("#rollijn").toggleClass("rolgroen")
    })
}

var in_count_in$$module$synpdf = 0;

function do_count_in$$module$synpdf(playSpec, startDelayMs) {
    function clearCountIn() {
        $("#countin").toggle(!1);
        clearInterval(in_count_in$$module$synpdf);
        in_count_in$$module$synpdf = 0
    }

    function advanceCountIn() {
        $("#countin").html("<b>" + countIn.num + "</b>").toggle(!0);
        0 == countIn.num-- && (clearCountIn(), playPause$$module$synpdf(playSpec, startDelayMs))
    }
    if (in_count_in$$module$synpdf) clearCountIn();
    else {
        playSpec = playSpec.replace(":true", ":false");
        var countIn = msc_wz$$module$synpdf.compCountIn();
        advanceCountIn();
        in_count_in$$module$synpdf = setInterval(advanceCountIn, 1E3 * countIn.time)
    }
}

function playPause$$module$synpdf(playSpec, startDelayMs) {
    if (elmed$$module$synpdf) {
        var specParts = playSpec.split(":"),
            shouldPlay = "true" == specParts[0],
            seekTimeSeconds = parseFloat(specParts[1]);
        var wantCountIn = "true" == specParts[2];
        var playerState = yubchk$$module$synpdf ? elmed$$module$synpdf.getPlayerState() : 0,
            isPausedNeedingPlay = yubchk$$module$synpdf ? 1 != playerState : elmed$$module$synpdf.paused;
        yubchk$$module$synpdf ? 5 != playerState && elmed$$module$synpdf.seekTo(seekTimeSeconds, !0) : elmed$$module$synpdf.currentTime = seekTimeSeconds;
        // make 2-up snap on this seek/cue
        if (document.getElementById('notation-scroll')?.classList.contains('two-up')) {
            window.twoUpInitialScrollPending = true;
            window.__twoUpPrevPage = undefined;
        }
        msc_wz$$module$synpdf && msc_wz$$module$synpdf.time2x(seekTimeSeconds - offset$$module$synpdf);
        if (shouldPlay) {
            if (isPausedNeedingPlay) {
                if (wantCountIn) {
                    do_count_in$$module$synpdf(playSpec,
                        startDelayMs);
                    return
                }
                if (startDelayMs) {
                    setTimeout(function () {
                        playPause$$module$synpdf(playSpec, 0)
                    }, startDelayMs);
                    return
                }
                yubchk$$module$synpdf ? elmed$$module$synpdf.playVideo() : elmed$$module$synpdf.play()
            } else yubchk$$module$synpdf ? 5 != playerState && elmed$$module$synpdf.pauseVideo() : elmed$$module$synpdf.pause();
            msc_wz$$module$synpdf && (msc_wz$$module$synpdf.paused = !isPausedNeedingPlay)
        }
    }
}

function playPause2$$module$synpdf(play, time) {
    play = play + ":" + time.toFixed(2) + ":" + (play && $("#cntin").prop("checked"));
    playPause$$module$synpdf(play, 0)
}

function setPauseState$$module$synpdf(isPaused, buffering = false) {
    // A seek may buffer between play events. Preserve the click preview timer.
    if (!buffering) setShaderPlaying(!isPaused);
    msc_wz$$module$synpdf && (msc_wz$$module$synpdf.paused = isPaused, $("#knop").val(isPaused ? "Play" : "Pause"), $("#sync_out").css("background", isPaused ? "" : "#ff0"))
}

function pauseer$$module$synpdf() {
    yubchk$$module$synpdf ? 1 == elmed$$module$synpdf.getPlayerState() && elmed$$module$synpdf.pauseVideo() : elmed$$module$synpdf.paused || elmed$$module$synpdf.pause()
}

function keyDown$$module$synpdf(keyEvent) {
    // Homepage controls and native form/button actions own their keyboard events.
    if (!document.body.classList.contains('recording-loaded') || keyEvent.defaultPrevented || keyEvent.isDefaultPrevented?.()) return;
    var activeEl = document.activeElement;
    if (activeEl && (activeEl.isContentEditable || activeEl.closest('input, textarea, select, button, a[href], [role="button"], [role="tab"], audio, video, iframe'))) {
        return;
    }
    var pressedKey = keyEvent.key,
        handled = 1;
    switch (pressedKey) {
        case "ArrowLeft":
        case "Left":
        case "ArrowRight":
        case "Right":
            if (keyEvent.altKey || keyEvent.ctrlKey || keyEvent.shiftKey || keyEvent.metaKey) break;
            // The score owns these keys even while its measure cursor is being rebuilt.
            keyEvent.preventDefault?.();
            msc_wz$$module$synpdf?.goMsre(pressedKey === "ArrowRight" || pressedKey === "Right");
            break;
        case "ArrowUp":
        case "Up":
            msc_wz$$module$synpdf?.goUpDown(0, 0, keyEvent);
            break;
        case "ArrowDown":
        case "Down":
            msc_wz$$module$synpdf?.goUpDown(1, 0, keyEvent);
            break;
        case "PageUp":
            msc_wz$$module$synpdf?.goUpDown(0, 1, keyEvent);
            break;
        case "PageDown":
            msc_wz$$module$synpdf?.goUpDown(1, 1, keyEvent);
            break;
        case "Spacebar":
        case " ":
            keyEvent.preventDefault &&
                keyEvent.preventDefault();
            if (!elmed$$module$synpdf) break;
            var time;
            const recentMeasureClickTime = getRecentMeasureClickMediaTime$$module$synpdf();
            if (recentMeasureClickTime != null) {
                time = recentMeasureClickTime;
                clearRecentMeasureClickMediaTime$$module$synpdf();
                primeMeasureClickPlaybackStart$$module$synpdf(time);
            } else {
                time = yubchk$$module$synpdf ? elmed$$module$synpdf.getCurrentTime() : elmed$$module$synpdf.currentTime;
            }
            playPause2$$module$synpdf(!0, time);
            break;
        case "a":
            $("#about").toggleClass("showabout");
            $("#help").toggleClass("showhlp", !1);
            break;
        case "f":
            $("#btns").click();
            break;
        case "h":
            if (keyEvent.altKey) break;
            $("#help").toggleClass("showhlp");
            $("#about").toggleClass("showabout", !1);
            break;
        case "l":
            $("#lncsr").click();
            break;
        case "m":
            $("#menu").toggle();
            break;
        case "+":
        case "=":
            incrementSpeed();
            break;
        case "-":
            decrementSpeed();
            break;
        case "Escape":
            $("#menu, #saveDlg").toggle(!1);
            $("#help").toggleClass("showhlp", !1);
            $("#about").toggleClass("showabout", !1);
            break;

        default:
            handled = 0
    }
}

function msc_check_preload$$module$synpdf() {
    // fills out opt with defaults in needed
    for (var optionName in opt_default$$module$synpdf) opt$$module$synpdf[optionName] = optionName in opt$$module$synpdf ? opt$$module$synpdf[optionName] : opt_default$$module$synpdf[optionName];
    metric_arr$$module$synpdf && (deMetriek$$module$synpdf = metric_arr$$module$synpdf, schaalMetriek$$module$synpdf());
    media_dir$$module$synpdf && pdf_file$$module$synpdf && (pdf_file$$module$synpdf = media_dir$$module$synpdf + pdf_file$$module$synpdf);
    pdfFnm$$module$synpdf = pdf_file$$module$synpdf;
    pdf_file$$module$synpdf && readPdf$$module$synpdf(pdf_file$$module$synpdf, "url");
    offset_js$$module$synpdf && (offset$$module$synpdf = offset_js$$module$synpdf);
    opt$$module$synpdf.yubvid && !opt$$module$synpdf.nomed && setPlayer$$module$synpdf("", "");
    opt$$module$synpdf.no_menu && !fullmenu$$module$synpdf && ($("#sync").css("display", "none"), opt$$module$synpdf.btns = 0, $("body").on("contextmenu", function (contextMenuEvent) {
        contextMenuEvent.preventDefault()
    }));
}

function schaalMetriek$$module$synpdf() {
    var pageWidth = (deMetriek$$module$synpdf[0]),
        scaleFactor = 1;
    null == pageWidth ? (pageWidth = opt$$module$synpdf.pagewd, scaleFactor = pageWidth / 1E3) : deMetriek$$module$synpdf[0] != opt$$module$synpdf.pagewd && (pageWidth = opt$$module$synpdf.pagewd, scaleFactor = pageWidth / deMetriek$$module$synpdf[0]);
    deMetriek$$module$synpdf[0] = pageWidth;
    1 != scaleFactor && deMetriek$$module$synpdf.forEach(function (pageMetrics, pageIndex) {
        0 != pageIndex && (pageMetrics.cxs.forEach(function (staffSystem) {
            staffSystem.cs.forEach(function (coordinate, coordinateIndex) {
                return staffSystem.cs[coordinateIndex] = coordinate * scaleFactor
            });
            Array.isArray(staffSystem.csl) && staffSystem.csl.forEach(function (coordinate, coordinateIndex) {
                return staffSystem.csl[coordinateIndex] = coordinate * scaleFactor
            });
            Array.isArray(staffSystem.csr) && staffSystem.csr.forEach(function (coordinate, coordinateIndex) {
                return staffSystem.csr[coordinateIndex] = coordinate * scaleFactor
            });
            if (Array.isArray(staffSystem.restSplitXs)) {
                staffSystem.restSplitXs = staffSystem.restSplitXs.map(x => x * scaleFactor);
            }
            if (Array.isArray(staffSystem.tacetXs)) {
                staffSystem.tacetXs = staffSystem.tacetXs.map(x => x * scaleFactor);
            }
            staffSystem.xs.x1 *= scaleFactor;
            staffSystem.xs.x2 *= scaleFactor
        }), pageMetrics.bxs.forEach(function (barlines) {
            barlines.forEach(function (coordinate, coordinateIndex) {
                return barlines[coordinateIndex] = coordinate * scaleFactor
            })
        }))
    })
}

function doResize$$module$synpdf() {
    var bodyWidth = $("body").prop("clientWidth");
    bodyWidth == bodyWidth$$module$synpdf ? msc_wz$$module$synpdf && msc_wz$$module$synpdf.setTmargin() : (bodyWidth$$module$synpdf = bodyWidth, clearTimeout(resizeTimer$$module$synpdf), resizeTimer$$module$synpdf = setTimeout(function () {
        resizePdfSyn$$module$synpdf()
    }, 100))
}

function hideMenuHelp$$module$synpdf(togglePlayback) {
    const menu = $("#menu"), help = $("#help");
    if (menu.is(":visible") || help.hasClass("showhlp")) {
        menu.hide();
        help.removeClass("showhlp");
        return true;
    }
    if (togglePlayback) keyDown$$module$synpdf({ key: " " });
    return false;
}

// Re-render pages crisply after viewport changes (rotation/resize)
let vpTimer;
function reflowForViewportChange() {
    // Re-evaluate phone heuristics (affects scale cap)
    phoneCheck = isPhone(); // was only set on DOM ready
    updateMaxRenderedPages();
    // Force fresh high-res draws at the new CSS width/DPR
    renderingStatus = {};
    renderedCanvasesQueue.clear();
    visiblePages.clear();

    const scroller = document.getElementById('notation-scroll');
    const inTwoUp = scroller && scroller.classList.contains('two-up');
    if (inTwoUp) {
        // ensure time2x will snap to the current spread after rebuild
        twoUpInitialScrollPending = true;
        window.__twoUpPrevPage = undefined;
    }

    // remember location so rebuild doesn't jump to top or lose highlight
    __restoreTime =
        (window.msc_wz$$module$synpdf?.cursorTime)
        ?? ((elmed$$module$synpdf?.getCurrentTime?.() ?? elmed$$module$synpdf?.currentTime ?? 0)
            - (window.offset$$module$synpdf || 0));
    __restoreMix = (typeof demix$$module$synpdf === 'number') ? demix$$module$synpdf : null;

    resizePdfSyn$$module$synpdf(); // rebuild shells + re-render visible pages

    // NEW: in 2-up, immediately refit the spread to the visible height
    if (inTwoUp) {
        // allow a single scale change despite the 2-up zoom lock
        window.__TwoUpAllowScaleOnce = true;
        // wait a frame to ensure clientHeight is up-to-date after layout
        requestAnimationFrame(() => {
            window.__TwoUpAllowScaleOnce = true; // set again in case other work ran
            resizePageFitToHeight();
            let scoreTime;
            if (inTwoUp && typeof __restoreMix === 'number' && Array.isArray(deTijden$$module$synpdf) && deTijden$$module$synpdf[__restoreMix]) {
                scoreTime = deTijden$$module$synpdf[__restoreMix].t;  // prefer the exact measure we were on
            } else {
                scoreTime = (window.msc_wz$$module$synpdf?.cursorTime)
                    ?? ((elmed$$module$synpdf?.getCurrentTime?.() ?? elmed$$module$synpdf?.currentTime ?? 0)
                        - (window.offset$$module$synpdf || 0));
            }
            // ensure a one-shot snap to this spread after rebuild
            if (inTwoUp) {
                twoUpInitialScrollPending = true;
                window.__twoUpPrevPage = undefined;
            }
            try { window.msc_wz$$module$synpdf?.time2x(scoreTime); } catch (_) { }
        });
    }
}


function toggleTwoUpMode(on = !window.twoUpMode) {
    // flip + persist
    window.twoUpMode = !!on;

    if (typeof setZoomControlsEnabled === 'function') {
        setZoomControlsEnabled(!window.twoUpMode); // disable in 2-up, enable in 1-up
    }

    setRollijnVisible(!window.twoUpMode);

    // update render budget and observer
    updateMaxRenderedPages();
    if (observer) observer.disconnect();
    initIntersectionObserver();

    // remember where we are so a rebuild won't jump to the top
    __restoreTime =
        (window.msc_wz$$module$synpdf?.cursorTime)
        ?? ((elmed$$module$synpdf?.getCurrentTime?.() ?? elmed$$module$synpdf?.currentTime ?? 0)
            - (window.offset$$module$synpdf || 0));

    __restoreMix = (typeof demix$$module$synpdf === 'number') ? demix$$module$synpdf : null;

    // apply layout class and rebuild/rescale
    document.getElementById('notation-scroll')
        .classList.toggle('two-up', window.twoUpMode);

    // Each mode rebuilds pages at its own viewport width. Do not carry the
    // previous spread's fit multiplier into those freshly sized pages.
    window.__cssScale = 1;
    window.__deMScale = 1;
    if (!window.twoUpMode) window.__didInitialOneUpFit = false;

    resizePdfSyn$$module$synpdf(); // this calls readPdfdoc -> rebuild shells -> render visible

    if (window.twoUpMode && typeof resizePageFitToHeight === 'function') {
        const prev = window.__TwoUpAllowScaleOnce;
        window.__TwoUpAllowScaleOnce = true;
        // wait a tick so the two-up layout has settled
        requestAnimationFrame(() => {
            try { resizePageFitToHeight(); } finally { window.__TwoUpAllowScaleOnce = prev; }
        });
    }
}

$(document).ready(function () {
    deNot$$module$synpdf = document.getElementById("notation-scroll");
    initScoreSettings();
    bodyWidth$$module$synpdf = $("body").prop("clientWidth");
    initPreload$$module$synpdf()
    phoneCheck = isPhone();
    window.twoUpMode = false;
    updateMaxRenderedPages();
    const scroller = document.getElementById('notation-scroll');
    if (scroller) scroller.classList.remove('two-up');
    $("body").keydown(keyDown$$module$synpdf);
    $("#buttons, #sync").keydown(function (keyEvent) {
        " " == keyEvent.key && keyEvent.stopPropagation()
    });

    $("#closehelp").click(function () {
        $("#help").toggleClass("showhlp", 0)
    });
    $("#closeabout").click(function () {
        $("#about").toggleClass("showabout", 0)
    });
    $("#helpm").click(function () {
        $("#help").toggleClass("showhlp")
    });
    $("input[type=number]").keydown(function (keyEvent) {
        keyEvent.stopPropagation()
    });
    $(window).resize(function () {
        msc_wz$$module$synpdf && msc_wz$$module$synpdf.setTmargin();
    });
    window.addEventListener("message", function (messageEvent) {
        if (typeof messageEvent.data !== 'string') return; // Ignore non-string messages (e.g., from YouTube)
        "play" == messageEvent.data && keyDown$$module$synpdf({
            key: " "
        });
        var keyMatch;
        messageEvent.data.startsWith("key=") &&
            (keyMatch = messageEvent.data.match(/^key=(.+)$/)) && keyDown$$module$synpdf({
                key: keyMatch[1]
            })
    });

    window.addEventListener('resize', () => {
        // Skip if in the middle of a fullscreen toggle - refreshAfterFullscreen handles it
        if (window.__isTogglingFullscreen) return;
        clearTimeout(vpTimer);
        vpTimer = setTimeout(reflowForViewportChange, 150);
    }, { passive: true });

    window.addEventListener('orientationchange', () => {
        // some devices fire resize before orientation settles
        setTimeout(reflowForViewportChange, 75);
    });
});

// Custom Pinch-to-Zoom for PDF Only
// Uses CAPTURE phase to intercept events BEFORE they reach canvas handlers
(function initPinchZoom() {
    function setupPinchZoom() {
        var notationScroller = document.getElementById('notation-scroll');
        if (!notationScroller) return false;

        var startDist = 0;
        var lastDist = 0;
        var isPinching = false;
        var pinchCenterX = 0;
        var pinchCenterY = 0;

        function getDistance(touches) {
            if (touches.length < 2) return 0;
            var dx = touches[0].clientX - touches[1].clientX;
            var dy = touches[0].clientY - touches[1].clientY;
            return Math.sqrt(dx * dx + dy * dy);
        }

        function getCenter(touches) {
            return {
                x: (touches[0].clientX + touches[1].clientX) / 2,
                y: (touches[0].clientY + touches[1].clientY) / 2
            };
        }

        function isInNotationScroll(target) {
            return notationScroller.contains(target);
        }

        // Use CAPTURE phase to intercept events before canvas handlers
        document.addEventListener('touchstart', function (touchEvent) {
            if (touchEvent.touches.length === 2 && isInNotationScroll(touchEvent.target)) {
                isPinching = true;
                startDist = getDistance(touchEvent.touches);
                lastDist = startDist;
                var center = getCenter(touchEvent.touches);
                pinchCenterX = center.x;
                pinchCenterY = center.y;

                // Set transform origin to the pinch center relative to the notation scroller.
                var rect = notationScroller.getBoundingClientRect();
                var originX = ((pinchCenterX - rect.left) / rect.width * 100) + '%';
                var originY = ((pinchCenterY - rect.top) / rect.height * 100) + '%';
                notationScroller.style.transformOrigin = originX + ' ' + originY;

                // Hide annotation canvases during gesture using CSS class (has !important)
                document.body.classList.add('annotations-hidden');
            }
        }, { passive: true, capture: true });

        document.addEventListener('touchmove', function (touchEvent) {
            if (isPinching && touchEvent.touches.length === 2) {
                lastDist = getDistance(touchEvent.touches);

                // Calculate current scale ratio (no clamping - natural zoom)
                var ratio = lastDist / startDist;

                // Apply CSS transform for visual feedback
                notationScroller.style.transform = 'scale(' + ratio + ')';

                // Prevent default to stop scrolling during pinch
                if (touchEvent.cancelable) touchEvent.preventDefault();
            }
        }, { passive: false, capture: true });

        document.addEventListener('touchend', function (touchEvent) {
            if (isPinching) {
                // Remove transform preview
                notationScroller.style.transform = '';
                notationScroller.style.transformOrigin = '';

                // Show annotation canvases again (remove the hiding class)
                document.body.classList.remove('annotations-hidden');

                if (startDist > 0 && lastDist > 0) {
                    var ratio = lastDist / startDist;
                    // No clamping - let zoom be completely natural

                    // Only trigger if there's any meaningful change (> 1%)
                    if (Math.abs(ratio - 1.0) > 0.01) {
                        // Check if annotation toolbar is visible
                        var toolbar = document.getElementById('annotation-toolbar');
                        var inAnnotationMode = toolbar && toolbar.style.display !== 'none' && toolbar.offsetParent !== null;

                        // Also check paused state
                        var isPausedNow = window.msc_wz$$module$synpdf && window.msc_wz$$module$synpdf.paused;

                        if (inAnnotationMode && isPausedNow) {
                            // Hide measure highlight so it doesn't interfere with marking
                            $('.demaat').hide();
                            $('.linked-maatloper').hide();
                        }

                        // === SCROLL PRESERVATION ===
                        // Calculate the content position under the pinch center BEFORE resize
                        var elRect = notationScroller.getBoundingClientRect();
                        // Position of pinch center relative to the scroller's viewport position
                        var relX = pinchCenterX - elRect.left;
                        var relY = pinchCenterY - elRect.top;
                        // Content position under the pinch (scroll + relative offset)
                        var contentX = notationScroller.scrollLeft + relX;
                        var contentY = notationScroller.scrollTop + relY;

                        // Do the actual resize
                        if (typeof resizeDematenAndCanvas === 'function') {
                            resizeDematenAndCanvas(ratio * 100);
                        }

                        // After resize, position the pinch center's content back to the same screen location
                        // Content scaled by ratio, so new content position = old * ratio
                        var newContentX = contentX * ratio;
                        var newContentY = contentY * ratio;
                        // Set scroll so that position is at the same relative screen location
                        notationScroller.scrollLeft = newContentX - relX;
                        notationScroller.scrollTop = newContentY - relY;

                        // Let layout and intersection observers settle before
                        // sharpening pages that stayed in view through the pinch.
                        requestAnimationFrame(() => {
                            if (!isPinching && !fastScrollActive) visiblePages.forEach(renderPageIfNotRendered);
                        });
                    }
                }

                // Reset state
                isPinching = false;
                startDist = 0;
                lastDist = 0;
            }
        }, { passive: true, capture: true });

        console.log('[PinchZoom] Capture-phase handler with visual feedback attached');
        return true;
    }

    // Try immediately
    if (!setupPinchZoom()) {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', setupPinchZoom);
        } else {
            setTimeout(setupPinchZoom, 500);
        }
    }
})();
