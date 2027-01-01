// Copyright (C) 2023-2025 Isaac Trapkus - All Rights Reserved.

// Helper: Convert edition label to URL/filename-safe slug
function slugifyEdition(text) {
    if (!text) return '';
    return text
        .toLowerCase()
        .trim()
        .replace(/[äàáâãå]/g, 'a')
        .replace(/[éèêë]/g, 'e')
        .replace(/[íìîï]/g, 'i')
        .replace(/[öòóôõø]/g, 'o')
        .replace(/[üùúû]/g, 'u')
        .replace(/[ñ]/g, 'n')
        .replace(/[ç]/g, 'c')
        .replace(/[ß]/g, 'ss')
        .replace(/[^a-z0-9]+/g, '_')  // Replace non-alphanumeric with underscore
        .replace(/^_+|_+$/g, '')       // Trim leading/trailing underscores
        .replace(/_+/g, '_');          // Collapse multiple underscores
}

// Helper: Build PDF filename with optional edition label
// Returns: "50-92.pdf" or "50-92-anna_magdalena_bach.pdf"
function buildPdfFilename(pieceId, instrumentId, editionLabel) {
    const base = `${pieceId}-${instrumentId}`;
    if (editionLabel) {
        const slug = slugifyEdition(editionLabel);
        return slug ? `${base}-${slug}.pdf` : `${base}.pdf`;
    }
    return `${base}.pdf`;
}

function decodeHtmlEntities(value) {
    if (value === null || value === undefined) return '';

    const raw = String(value).replace(/\$([a-zA-Z][a-zA-Z0-9]+);/g, '&$1;');
    if (!/[&][#a-zA-Z0-9]+;/.test(raw)) return raw;

    decodeHtmlEntities.textarea = decodeHtmlEntities.textarea || document.createElement('textarea');
    decodeHtmlEntities.textarea.innerHTML = raw;
    return decodeHtmlEntities.textarea.value;
}

var currentInstrumentGlobal = 0;
var currentRecordingGlobal = 0;
var currentMetricArrGlobal = 0;
let canvasesGlobal = [];
let currentDeTijdenIndex = 0;
let currentMeasureIndex = 0;
let newPlayerCue;
let startTime;
let currentCursorTime = 0;
let bypassTickFlag = 0;
let currentMeasureTime = 0;
let newInstrumentTime2xFlag = 0;
let scrollFlag = 0;
let twoUpInitialScrollPending = false;
let globalHighlightColor = '#7fd5d6';
let blockTime2x = false; // Flag to disable time2x during recording change
let isSwitchingRecording = false;
let canShowDemaat = false;
let activeStarterPieceId = null;
window.pieceRecordingsCache = window.pieceRecordingsCache || {};
//So back button will go to homepage only if on a recording
window.isRecordingState = false;
window.recordingFullyLoaded = false;
let currentGlobalScaleAmount = 100;
// Cumulative CSS scale for canvases and the same factor for deMaten coordinates
window.__cssScale = window.__cssScale || 1;    // multiplies canvas.style width/height
window.__deMScale = window.__deMScale || 1;    // multiplies x,y,w,h in deMaten
window.__isTogglingFullscreen = false;   // suppress auto-zoom during FS transitions
window.__preFS = null;                   // stash zoom + position before toggling
window.MW = window.MW || {};
let __mwSwitchSeq = 0;
let __mwPartSwitchSeq = 0;
let __mwPartsDropdownSeq = 0;
window.MW.player = {
    get instrumentId() { return currentInstrumentGlobal; },
    set instrumentId(v) { currentInstrumentGlobal = v; },
    get metricArrId() { return currentMetricArrGlobal; },
    set metricArrId(v) { currentMetricArrGlobal = v; },
    get recordingId() { return currentRecordingGlobal; },
    set recordingId(v) { currentRecordingGlobal = v; },
    get pieceId() { return window.currentPieceGlobal; },
    set pieceId(v) { window.currentPieceGlobal = v; },
    get recordingData() { return window.currentRecordingFullData; },
    set recordingData(v) { window.currentRecordingFullData = v; },
    get cssScale() { return window.__cssScale; },
    set cssScale(v) { window.__cssScale = v; },
    get deMScale() { return window.__deMScale; },
    set deMScale(v) { window.__deMScale = v; },
    get preFS() { return window.__preFS; },
    set preFS(v) { window.__preFS = v; },
    get switching() { return isSwitchingRecording; },
    set switching(v) { isSwitchingRecording = v; },
    get blockTime2x() { return blockTime2x; },
    set blockTime2x(v) { blockTime2x = v; },
    get bypassTick() { return bypassTickFlag; },
    set bypassTick(v) { bypassTickFlag = v; },
    get switchSeq() { return __mwSwitchSeq; },
    nextSwitch() { return ++__mwSwitchSeq; }
};

function clearPlayerLoadError(kind) {
    document.getElementById('player-load-error-' + kind)?.remove();
    const overlay = document.getElementById('player-load-errors');
    if (overlay && !overlay.children.length) overlay.remove();
}

function showPlayerLoadError(kind, text, retry) {
    clearPlayerLoadError(kind);
    let overlay = document.getElementById('player-load-errors');
    if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = 'player-load-errors';
        document.getElementById('notation').append(overlay);
    }
    const card = document.createElement('div');
    card.id = 'player-load-error-' + kind;
    card.setAttribute('role', 'alert');
    const info = document.createElement('p');
    info.textContent = text;
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Retry';
    button.addEventListener('click', () => { clearPlayerLoadError(kind); retry(); });
    card.append(info, button);
    overlay.append(card);
}

async function fetchPlayerJson(url, options) {
    const response = await fetch(url, options);
    if (!response.ok) throw new Error('Request failed (' + response.status + ')');
    const data = await response.json();
    if (data.error) throw new Error(data.error);
    return data;
}

// --- Hi-Res PDFs toggle ---
window.hiResPdfsEnabled = false;
function getPdfBaseDir() {
    return window.hiResPdfsEnabled ? '/hd-pdfs/' : '/pdfs/';
}

const sheetMusicSvg = ` 
<span class="sheet-music-icon">
<?xml version="1.0" encoding="UTF-8" standalone="no"?>
<svg
   width="13"
   height="15"
   version="1.1"
   id="svg411"
   xmlns="http://www.w3.org/2000/svg"
   xmlns:svg="http://www.w3.org/2000/svg">
  <defs
     id="defs415" />
  <path
     id="rect407"
     d="m 1,14 h 11 v 1 H 1 Z m 11,-1 h 1 v 1 H 12 Z M 0,13 h 1 v 1 H 0 Z m 12,-1 h 1 v 1 H 12 Z M 0,12 h 1 v 1 H 0 Z m 12,-1 h 1 v 1 H 12 Z M 0,11 h 1 v 1 H 0 Z m 12,-1 h 1 v 1 H 12 Z M 2,10 h 8 v 1 H 2 Z m -2,0 h 1 v 1 H 0 Z M 12,9 h 1 v 1 H 12 Z M 0,9 h 1 v 1 H 0 Z M 12,8 h 1 V 9 H 12 Z M 0,8 H 1 V 9 H 0 Z M 12,7 h 1 V 8 H 12 Z M 2,7 h 8 V 8 H 2 Z M 0,7 H 1 V 8 H 0 Z M 12,6 h 1 V 7 H 12 Z M 0,6 H 1 V 7 H 0 Z M 12,5 h 1 V 6 H 12 Z M 0,5 H 1 V 6 H 0 Z M 8,4 h 5 V 5 H 8 Z M 2,4 H 6 V 5 H 2 Z M 0,4 H 1 V 5 H 0 Z M 12,3 h 1 V 4 H 12 Z M 8,3 H 9 V 4 H 8 Z M 0,3 H 1 V 4 H 0 Z M 11,2 h 1 V 3 H 11 Z M 8,2 H 9 V 3 H 8 Z M 0,2 H 1 V 3 H 0 Z M 10,1 h 1 V 2 H 10 Z M 8,1 H 9 V 2 H 8 Z M 0,1 H 1 V 2 H 0 Z M 1,0 h 9 V 1 H 1 Z"
   fill="currentColor"/>
</svg>
</span>`

//Color change for measure highlighting
$("#favcolor").on("input", function () {
    $(".demaat").css("background", $(this).val());
    globalHighlightColor = this.value;
});

//color change reset button
$("#reset-button").on("click", function () {
    console.log('clicked');
    $(".demaat").css("background", globalHighlightColor);
    $("#favcolor").val(globalHighlightColor);
});


//Prevent resize with mousewheel on the notation section as this redisplays the advanced settings
function stopWheelZoom(event) {
    if (event.ctrlKey) {
        event.preventDefault();
    }
}

window.addEventListener('DOMContentLoaded', () => {
    document.body.addEventListener('wheel', stopWheelZoom, { passive: false });
});

function handlePlayPauseButtonClick() {
    if (ybplayer$$module$synpdf.getPlayerState() == YT.PlayerState.PLAYING) {
        ybplayer$$module$synpdf.pauseVideo();
    } else {
        const recentMeasureClickTime = (typeof getRecentMeasureClickMediaTime$$module$synpdf === 'function')
            ? getRecentMeasureClickMediaTime$$module$synpdf()
            : null;
        if (recentMeasureClickTime != null &&
            typeof primeMeasureClickPlaybackStart$$module$synpdf === 'function' &&
            typeof clearRecentMeasureClickMediaTime$$module$synpdf === 'function') {
            clearRecentMeasureClickMediaTime$$module$synpdf();
            primeMeasureClickPlaybackStart$$module$synpdf(recentMeasureClickTime);
            playPause2$$module$synpdf(true, recentMeasureClickTime);
        } else {
            ybplayer$$module$synpdf.playVideo();
        }
    }
    // Update the play-pause button after a delay to ensure the player's state has changed
    setTimeout(updatePlayPauseButton, 250);
}

function setupPlayPauseButton() {
    if (typeof ybplayer$$module$synpdf === 'undefined' || typeof ybplayer$$module$synpdf.getPlayerState !== 'function') {
        // The YouTube Player is not ready yet, exit the function
        return;
    }
    var playPauseButton = document.getElementById("play-pause-button");
    if (!playPauseButton) return; // Exit if button doesn't exist yet
    if (!playPauseButton.__mwPlayPauseBound) {
        playPauseButton.__mwPlayPauseBound = true;
        playPauseButton.addEventListener("click", handlePlayPauseButtonClick);
    }
    // Ensure the correct button is displayed when the buttons are created
    updatePlayPauseButton();
}

function updatePlayPauseButton() {
    var playIcon = document.getElementById("play-icon");
    var playIcon = document.getElementById("play-icon");
    var pauseIcon = document.getElementById("pause-icon");
    if (!playIcon || !pauseIcon) return; // Exit if icons don't exist yet
    if (ybplayer$$module$synpdf.getPlayerState() == YT.PlayerState.PLAYING) {
        playIcon.style.display = "none";
        pauseIcon.style.display = "flex";
    } else {
        playIcon.style.display = "flex";
        pauseIcon.style.display = "none";
    }
}


function toggleSettingsMenu() {
    toggleHelpLinkMenu();
}

function toggleHelpLinkMenu() {
    var helpModal = document.getElementById("help");
    var helpBackdrop = document.getElementById("help-backdrop");
    var aboutModal = document.getElementById("about");
    var aboutBackdrop = document.getElementById("about-backdrop");

    // Close about if open
    if (aboutModal) aboutModal.classList.remove("showabout");
    if (aboutBackdrop) aboutBackdrop.classList.remove("visible");

    // Toggle help
    if (helpModal) {
        helpModal.classList.toggle("showhlp");
        if (helpBackdrop) {
            helpBackdrop.classList.toggle("visible", helpModal.classList.contains("showhlp"));
        }
    }
}

function toggleAboutLinkMenu() {
    var aboutModal = document.getElementById("about");
    var aboutBackdrop = document.getElementById("about-backdrop");
    var helpModal = document.getElementById("help");
    var helpBackdrop = document.getElementById("help-backdrop");

    // Close help if open
    if (helpModal) helpModal.classList.remove("showhlp");
    if (helpBackdrop) helpBackdrop.classList.remove("visible");

    // Toggle about
    if (aboutModal) {
        aboutModal.classList.toggle("showabout");
        if (aboutBackdrop) {
            aboutBackdrop.classList.toggle("visible", aboutModal.classList.contains("showabout"));
        }
    }
}

// Close help/about modals when clicking outside or on backdrop
document.addEventListener("click", function (e) {
    var helpModal = document.getElementById("help");
    var helpBackdrop = document.getElementById("help-backdrop");
    var aboutModal = document.getElementById("about");
    var aboutBackdrop = document.getElementById("about-backdrop");
    var helpLink = document.getElementById("help-link");
    var aboutLink = document.getElementById("about-link");

    // Close help if clicking backdrop
    if (e.target === helpBackdrop) {
        if (helpModal) helpModal.classList.remove("showhlp");
        helpBackdrop.classList.remove("visible");
        return;
    }

    // Close about if clicking backdrop
    if (e.target === aboutBackdrop) {
        if (aboutModal) aboutModal.classList.remove("showabout");
        aboutBackdrop.classList.remove("visible");
        return;
    }

    // Check if help is open and click was outside
    if (helpModal && helpModal.classList.contains("showhlp")) {
        if (!helpModal.contains(e.target) && e.target !== helpLink && !e.target.closest("#mobile-header-menu")) {
            helpModal.classList.remove("showhlp");
            if (helpBackdrop) helpBackdrop.classList.remove("visible");
        }
    }

    // Check if about is open and click was outside
    if (aboutModal && aboutModal.classList.contains("showabout")) {
        if (!aboutModal.contains(e.target) && e.target !== aboutLink && !e.target.closest("#mobile-header-menu")) {
            aboutModal.classList.remove("showabout");
            if (aboutBackdrop) aboutBackdrop.classList.remove("visible");
        }
    }
});

function toggleMobileHeaderMenu() {
    var menu = document.getElementById("mobile-header-menu");
    var burger = document.getElementById("mobile-header-burger");
    if (!menu) {
        console.error("mobile-header-menu not found");
        return;
    }
    var currentDisplay = window.getComputedStyle(menu).display;
    console.log("Mobile menu current display:", currentDisplay);

    if (currentDisplay === "none") {
        menu.style.display = "flex";

        // Add click outside listener
        setTimeout(function () {
            var clickOutside = function (e) {
                if (!menu.contains(e.target) && (!burger || !burger.contains(e.target))) {
                    menu.style.display = "none";
                    document.removeEventListener("click", clickOutside);
                }
            };
            document.addEventListener("click", clickOutside);

            // Auto remove listener if menu is closed via other means (optional but safe)
            // Storing reference on DOM element could handle edge cases, but simple closure works for now.
        }, 10);

    } else {
        menu.style.display = "none";
    }
}

// HORIZONTAL FETCHINSTRUMENTS
function fetchSearchByInstrument() {
    $.ajax({
        url: 'fetchinstruments_data.php',
        method: 'GET',
        success: function (response) {
            var container = $('#instrument-links');
            container.empty();

            try {
                var groups = typeof response === 'string' ? JSON.parse(response) : response;
            } catch (e) {
                console.error('Invalid JSON:', response);
                container.append('<h3 class="coming-soon">More instruments coming soon!</h3>');
                return;
            }

            var excludedGroups = ['Voice', 'Percussion'];
            var addedSomething = false;
            var mobileLeftGroups = $('<div class="instrument-mobile-column instrument-mobile-column-left"></div>');
            var mobileRightGroups = $('<div class="instrument-mobile-column instrument-mobile-column-right"></div>');
            var mobileLayoutUsed = false;

            Object.keys(groups).forEach(function (groupId) {
                var instruments = groups[groupId];
                if (!instruments || !instruments.length) return;

                var groupNameText = instruments[0].instrument_group_name;
                if (excludedGroups.includes(groupNameText)) return;

                // Filter out instruments with fewer than 5 pieces
                instruments = instruments.filter(inst => inst.total_metric_value >= 5);
                if (!instruments.length) return;

                instruments.sort(function (a, b) {
                    return a.instrument_ids[0] - b.instrument_ids[0];
                });

                var groupDiv = $('<div class="instrument-group"></div>').attr('data-group', groupNameText);
                groupDiv.append($('<h3></h3>').text(groupNameText));

                instruments.forEach(function (instrument) {
                    groupDiv.append(
                        '<div class="instrument-link"><a href="#" class="instrument-link-a" data-id="' +
                        instrument.instrument_ids + '">' + instrument.instrument_name +
                        '</a> (' + instrument.total_metric_value + ')' + sheetMusicSvg + '</div>'
                    );
                });

                container.append(groupDiv);
                if (['Scores', 'Keyboard', 'Woodwinds'].includes(groupNameText)) {
                    mobileLeftGroups.append(groupDiv.clone(true, true));
                    mobileLayoutUsed = true;
                } else if (['Strings', 'Brass'].includes(groupNameText)) {
                    mobileRightGroups.append(groupDiv.clone(true, true));
                    mobileLayoutUsed = true;
                }
                addedSomething = true;
            });

            if (mobileLayoutUsed) {
                container.append(
                    $('<div class="instrument-mobile-layout"></div>')
                        .append(mobileLeftGroups)
                        .append(mobileRightGroups)
                );
            }

            if (!addedSomething) {
                container.append('<h3 class="coming-soon" style="margin-top:1.5em;">More instruments coming soon!</h3>');
            } else {
                container.append('<h3 class="coming-soon" style="margin-top:1.5em;">More instruments coming soon!</h3>');
            }
        },
        error: function (xhr, status, error) {
            console.error('Fetch failed:', error);
            $('#instrument-links').html('<h3 class="coming-soon">More instruments coming soon!</h3>');
        }
    });
}
//Handle Click on Instrument Link from Instruments tab
$('#instrument-links').on('click', '.instrument-link-a', function (event) {
    event.preventDefault();
    var instrumentId = $(this).data('id');

    // Grab the link text and remove parentheses if found
    var instrumentText = $(this).text();
    var lastParenthesisPosition = instrumentText.lastIndexOf('(');
    if (lastParenthesisPosition !== -1) {
        instrumentText = instrumentText.slice(0, lastParenthesisPosition).trim();
    }

    $('#instrument-links .instrument-link').removeClass('selected');
    $(this).closest('.instrument-link').addClass('selected');
    activeStarterPieceId = null;

    $('#pieces-container').empty();
    $('#recordings-container').empty();
    $('#starter-main-empty').hide();

    //display animated loading
    $('#pieces-container').html('<h2 class="loading">Loading<span class="dot">.</span><span class="dot">.</span><span class="dot">.</span></h2>');

    // Fetch pieces for this instrument
    fetchPieces(instrumentId, instrumentText);
});
// Make sure the click event propagates to the link when clicking the SVG
$('#instrument-links').on('click', '.svg-icon', function () {
    $(this).closest('.instrument-link').find('.instrument-link-a').trigger('click');
});

function fetchPieces(instrumentIds, instrumentNameArg) {
    $.ajax({
        url: 'fetch_pieces.php',
        method: 'GET',
        data: { instrumentIds: instrumentIds },
        dataType: 'json',
        success: function (data) {

            var container = $('#pieces-container');
            container.empty();

            // No pieces found
            if (data.message && data.message === "No pieces found for the selected instrument") {
                console.log(data.message);
                container.html('<p>' + data.message + '</p>');
                return;
            }

            var pieces = data.pieces || [];
            var instrumentName = (instrumentNameArg || "").trim();

            // Heading (Score vs Parts)
            const instHeading = instrumentName.endsWith("Score")
                ? `${instrumentName}s`
                : `${instrumentName} Parts`;
            container.append(`
                <div class="starter-main-header">
                    <h2>${instHeading}</h2>
                </div>
            `);

            // Inject search UI just under heading
            initPiecesSearchUI();

            // Group pieces by category
            var groupedPieces = pieces.reduce(function (acc, piece) {
                var categoryName = piece.category_name;
                if (!acc[categoryName]) acc[categoryName] = [];
                acc[categoryName].push(piece);
                return acc;
            }, {});

            // Define category keys
            let soloOrchestraKey;
            const soloPianoKey = "Solo + Piano";
            const pianoId = 50; // Piano instrument_id

            // Stash original "Solo + Orchestra" before any rename
            const originalSO = groupedPieces['Solo + Orchestra'] ? groupedPieces['Solo + Orchestra'].slice() : null;

            // Compute target SO key
            if (instrumentName === "Orchestra Full Score") {
                soloOrchestraKey = "Solo + Orchestra";
            } else {
                soloOrchestraKey = instrumentName + " + Orchestra";
            }

            // Handle Piano first, using the stashed list
            if (instrumentName === "Piano") {
                // Split concertos: piano concertos vs. other-instrument concertos (with piano accomp.)
                if (originalSO && originalSO.length) {
                    const pianoConcertos = originalSO.filter(p => p.solo_instrument_ids && p.solo_instrument_ids.includes(pianoId));
                    const otherConcertos = originalSO.filter(p => p.solo_instrument_ids && p.solo_instrument_ids.length > 0 && !p.solo_instrument_ids.includes(pianoId));

                    if (otherConcertos.length) {
                        if (!groupedPieces[soloPianoKey]) groupedPieces[soloPianoKey] = [];
                        groupedPieces[soloPianoKey] = groupedPieces[soloPianoKey].concat(otherConcertos);
                    }

                    if (pianoConcertos.length) {
                        groupedPieces[soloOrchestraKey] = pianoConcertos;
                    }
                }

                // Keep true orchestral works (no solo) under Orchestra
                if (groupedPieces['Orchestra']) {
                    const pureOrchestra = groupedPieces['Orchestra'].filter(p => !p.solo_instrument_ids || p.solo_instrument_ids.length === 0);
                    if (pureOrchestra.length) groupedPieces['Orchestra'] = pureOrchestra;
                    else delete groupedPieces['Orchestra'];
                }

                // Remove the original bucket now that we’ve redistributed it
                delete groupedPieces['Solo + Orchestra'];

            } else {
                // Non-Piano: standard renames

                // Convert instrumentIds string "11,12" to array of numbers [11, 12]
                // The argument is typically a comma-separated string from the UI
                const selectedInstrumentIds = (instrumentIds || '')
                    .toString()
                    .split(',')
                    .map(s => parseInt(s.trim(), 10))
                    .filter(n => !isNaN(n));

                // Rename "Solo + Orchestra" to "<Instrument> + Orchestra"
                if (originalSO && originalSO.length) {

                    // Filter pieces:
                    // 1. definitiveSolo: pieces where AT LEAST ONE of the solo instruments is in our selected list
                    // 2. orchestralPart: pieces where NONE of the solo instruments are in our selected list

                    const definitiveSolo = originalSO.filter(p => {
                        if (!p.solo_instrument_ids || p.solo_instrument_ids.length === 0) return false;
                        // Check intersection
                        return p.solo_instrument_ids.some(id => selectedInstrumentIds.includes(id));
                    });

                    const orchestralPart = originalSO.filter(p => {
                        if (!p.solo_instrument_ids || p.solo_instrument_ids.length === 0) return true; // Treat as orchestra if no solo info
                        // Check intersection (none)
                        return !p.solo_instrument_ids.some(id => selectedInstrumentIds.includes(id));
                    });

                    // Assign definitive solos to the "Instrument + Orchestra" key
                    if (definitiveSolo.length > 0) {
                        groupedPieces[soloOrchestraKey] = definitiveSolo;
                    }

                    // Move the rest to "Orchestra"
                    if (orchestralPart.length > 0) {
                        if (!groupedPieces['Orchestra']) {
                            groupedPieces['Orchestra'] = [];
                        }
                        // Add them to existing orchestra array
                        groupedPieces['Orchestra'] = groupedPieces['Orchestra'].concat(orchestralPart);
                    }

                    // Clean up the old key
                    delete groupedPieces['Solo + Orchestra'];
                }

                // Rename "Solo + Piano" to "<Instrument> + Piano"
                if (groupedPieces['Solo + Piano']) {
                    groupedPieces[instrumentName + ' + Piano'] = groupedPieces['Solo + Piano'];
                    delete groupedPieces['Solo + Piano'];
                }
            }
            // Desired order of categories
            var desiredOrder = instrumentName === "Piano"
                ? ['Solo', soloOrchestraKey, soloPianoKey, 'Opera', 'Chamber', 'Choral Works']
                : ['Orchestra', soloOrchestraKey, instrumentName + ' + Piano', 'Solo', 'Opera', 'Chamber', 'Choral Works'];

            // Reorder groupedPieces
            var orderedGroupedPieces = desiredOrder.reduce(function (ordered, categoryName) {
                if (groupedPieces[categoryName]) ordered[categoryName] = groupedPieces[categoryName];
                return ordered;
            }, {});

            // Render categories + pieces
            Object.keys(orderedGroupedPieces).forEach(function (categoryName) {
                orderedGroupedPieces[categoryName].sort(function (a, b) {
                    var composerA = decodeHtmlEntities(a.composer_last).toUpperCase();
                    var composerB = decodeHtmlEntities(b.composer_last).toUpperCase();
                    var result = composerA.localeCompare(composerB);
                    if (result === 0) {
                        var pieceA = decodeHtmlEntities(a.piece_name).toUpperCase();
                        var pieceB = decodeHtmlEntities(b.piece_name).toUpperCase();
                        result = pieceA.localeCompare(pieceB);
                    }
                    return result;
                });

                container.append($('<h3></h3>').text(decodeHtmlEntities(categoryName)));

                orderedGroupedPieces[categoryName].forEach(function (piece) {
                    const $row = $('<p></p>');
                    const composerName = decodeHtmlEntities(piece.composer_last);
                    const pieceName = decodeHtmlEntities(piece.piece_name);
                    const searchText = [
                        composerName,
                        pieceName
                    ].join(' ').toLowerCase();
                    const normalizedSearch = stripDiacritics(searchText);

                    const $a = $('<a href="#" class="pieces-link"></a>')
                        .attr('data-id', piece.metric_arr_id)
                        .attr('data-piece-id', piece.piece_id)
                        .attr('data-instrument-id', instrumentIds);
                    const $title = $('<span class="piece-title"></span>');
                    $('<b></b>').text(composerName).appendTo($title);
                    $title.append(' - ' + pieceName);
                    $a.append($title);
                    $a.append($('<span class="piece-count"></span>').text(`${piece.total_recordings_value} recordings`));

                    $a.data('parts', piece.parts || []);
                    $row.addClass('piece-row').attr('data-search', normalizedSearch);
                    $row.append($a);
                    container.append($row);
                });
            });
        },
        error: function (jqXHR, textStatus, errorThrown) {
            console.log("AJAX error: " + textStatus + ' : ' + errorThrown);
            console.log("Status code: " + jqXHR.status);
            console.log("Response text: " + jqXHR.responseText);
        }
    });
}

$('#pieces-container').on('click', '.pieces-link', function (event) {
    event.preventDefault();

    const clickedLink = $(this);
    const pieceRow = clickedLink.closest('.piece-row');
    const pieceId = clickedLink.data('piece-id');
    const parts = clickedLink.data('parts') || [];

    if (activeStarterPieceId === pieceId && pieceRow.hasClass('expanded')) {
        pieceRow.removeClass('expanded');
        pieceRow.next('.piece-expanded-panel').remove();
        activeStarterPieceId = null;
        return;
    }

    activeStarterPieceId = pieceId;
    $('#pieces-container .piece-row').removeClass('expanded');
    $('#pieces-container .piece-expanded-panel').remove();
    pieceRow.addClass('expanded');
    $('#recordings-container').empty();

    const panel = $(`
        <div class="piece-expanded-panel">
            <div class="piece-part-picker"></div>
            <div class="piece-recordings-list"></div>
        </div>
    `);
    pieceRow.after(panel);

    const partPicker = panel.find('.piece-part-picker');
    const recordingsList = panel.find('.piece-recordings-list');
    loadPieceRecordings(pieceId);

    if (parts.length === 1) {
        partPicker.empty();
        fetchRecordings(parts[0].metric_arr_id, pieceId, parts[0], recordingsList);
        window.MW.player.metricArrId = parts[0].metric_arr_id;
        return;
    }

    if (parts.length > 1) {
        partPicker.append('<h3>Choose Part</h3>');
        const partList = $('<div class="piece-part-list"></div>');
        parts.forEach(function (part) {
            var label = formatPartLabel(part);
            var partButton = $('<button type="button" class="piece-part-button"></button>')
                .text(label)
                .data('metric-arr-id', part.metric_arr_id)
                .on('click', function () {
                    partList.find('.piece-part-button').removeClass('selected');
                    $(this).addClass('selected');
                    fetchRecordings($(this).data('metric-arr-id'), pieceId, part, recordingsList);
                    window.MW.player.metricArrId = $(this).data('metric-arr-id');
                });
            partList.append(partButton);
        });
        partPicker.append(partList);
        recordingsList.html('<p class="starter-muted">Select a part to see recordings.</p>');
        return;
    }

    // No parts (edge case)
    recordingsList.html('<p>No parts found for this selection.</p>');
});

async function generateInstrumentsDropdown(recordingId, piece = null) {
    const seq = ++__mwPartsDropdownSeq;
    const dropdown = document.getElementById('instruments-dropdown');
    const defaultOption = document.createElement('option');
    defaultOption.textContent = 'Change Part';
    defaultOption.disabled = true;
    defaultOption.hidden = true;
    defaultOption.selected = true;
    dropdown.replaceChildren(defaultOption);

    const snapshot = piece || await window.MWLibrary.piece({ recordingId });
    const data = snapshot.parts;
    if (seq !== __mwPartsDropdownSeq) return;
    if (!Array.isArray(data)) throw new Error('Invalid part list');

    for (const part of data) {
        const option = document.createElement('option');
        // An instrument can have multiple editions; select the actual metric array.
        option.value = String(part.metric_arr_id);
        option.textContent = decodeHtmlEntities(part.displayText);
        option.dataset.instrumentData = JSON.stringify(part);
        dropdown.appendChild(option);
    }
    dropdown.value = String(window.MW.player.metricArrId);
}

function loadPieceRecordings(pieceId) {
    if (!pieceId) return null;
    // Bridge to the legacy jQuery caller while sharing the revision-aware loader.
    return $.Deferred(function (request) {
        window.MWLibrary.piece({ pieceId }).then(data => request.resolve(data), error => request.reject(error));
    }).promise();
}


function fetchRecordings(metricArrId, pieceId, partContext, renderTarget) {
    return new Promise(function (resolve, reject) {
        const loadMetadataFallback = function () {
            const requestData = pieceId ? { pieceId: pieceId } : { metricArrId: metricArrId };
            return $.ajax({
                url: 'fetchrecordings_data.php',
                method: 'GET',
                data: requestData
            });
        };

        const request = pieceId
            ? loadPieceRecordings(pieceId).catch(function () {
                delete window.pieceRecordingsCache[pieceId];
                return loadMetadataFallback();
            })
            : loadMetadataFallback();
        const loadingTimer = setTimeout(function () {
            const container = renderTarget ? $(renderTarget) : $('#recordings-container');
            if (!container.children().length) {
                container.html('<h3>Recordings</h3>');
            }
        }, 180);

        request
            .done(function (response) {
                clearTimeout(loadingTimer);
                var container = renderTarget ? $(renderTarget) : $('#recordings-container');
                var recordingsDropdown = $('#recordings-dropdown');
                recordingsDropdown.empty();
                if (response === "No recordings found for the selected piece") {
                    container.html('<p>No recordings found for the selected piece</p>');
                    reject("No recordings found");
                } else {
                    var responseData = typeof response === 'string' ? JSON.parse(response) : response;
                    var pieceMetadata = {};
                    var recordings = responseData;
                    if (responseData && Array.isArray(responseData.recordings)) {
                        pieceMetadata = {
                            piece_id: responseData.piece_id,
                            composer_last: responseData.composer_last,
                            piece_name: responseData.piece_name
                        };
                        recordings = responseData.recordings.map(function (recording) {
                            return Object.assign({}, pieceMetadata, recording);
                        });
                    }

                    if (!Array.isArray(recordings)) {
                        container.html('<p>No recordings found for the selected piece</p>');
                        reject("No recordings found");
                        return;
                    }

                    if (partContext) {
                        recordings = recordings.map(function (recording) {
                            return Object.assign({}, recording, {
                                metric_arr_id: partContext.metric_arr_id,
                                instrument_id: partContext.instrument_id,
                                instrument_name: partContext.instrument_name,
                                edition_label: partContext.edition_label || null
                            });
                        });
                    }
                    if (!Array.isArray(recordings) || recordings.length === 0) {
                        container.html('<p>No recordings found for the selected piece</p>');
                        reject("No recordings found");
                        return;
                    }
                    window.MW.player.metricArrId = metricArrId;
                    container.empty().append('<h3>Recordings</h3>');

                    recordingsDropdown.append('<option value="" disabled hidden selected>Change Recording</option>');
                    recordings.sort(function (a, b) {
                        // Compare year
                        var yearComparison = a.year - b.year;
                        if (yearComparison !== 0) return yearComparison;

                        // Compare conductor_name
                        var conductorComparison = decodeHtmlEntities(a.conductor_name).localeCompare(decodeHtmlEntities(b.conductor_name));
                        if (conductorComparison !== 0) return conductorComparison;

                        // Compare ensemble_name
                        return decodeHtmlEntities(a.ensemble_name).localeCompare(decodeHtmlEntities(b.ensemble_name));
                    });
                    recordings.forEach(function (recordingFullData) {
                        var conductorName = decodeHtmlEntities(recordingFullData.conductor_name);
                        var ensembleName = decodeHtmlEntities(recordingFullData.ensemble_name);
                        var year = decodeHtmlEntities(recordingFullData.year);

                        var linkText =
                            (year ? year + ' - ' : '') +
                            (conductorName ? conductorName : '') +
                            (conductorName && ensembleName ? ' - ' : '') +
                            (ensembleName ? ensembleName : '');
                        var link = $('<p><a href="#" class="recordings-link"></a></p>');
                        link.children('a').text(linkText);
                        link.children('a').data('recordingFullData', recordingFullData); // Attach the recording data to the <a> element
                        container.append(link);
                        var option = $('<option></option>')
                            .attr('value', recordingFullData.recording_id)
                            .text(linkText);
                        option.data('recordingFullData', recordingFullData);
                        recordingsDropdown.append(option);
                    });

                    resolve(recordings); // Resolve the Promise with the recordings data
                }
            })
            .fail(function (error) {
                clearTimeout(loadingTimer);
                reject(error); // Reject the Promise with the error message
            });
    });
}

//This version updates the recordings dropdown with new info when the instrument is changed but without regenerating it.
//NEED TO GET RID OF THIS IF ONLY USING ONE MEASURES VERSION. LOOKS LIKE NEEDLESSLY REFETCHING RECORDING DATA.
// function updateRecordingsData(metricArrId) {
//     return new Promise(function(resolve, reject) {
//         $.ajax({
//             url: 'fetchrecordings_data.php',
//             method: 'GET',
//             data: { metricArrId: metricArrId },
//             success: function(response) {
//                 if (response === "No recordings found for the selected piece") {
//                     $('#recordings-container').html('<p>No recordings found for the selected piece</p>');
//                     reject("No recordings found");
//                 } else {
//                     var recordings = JSON.parse(response);
//                     var recordingsDropdown = $('#recordings-dropdown');
//                     var options = recordingsDropdown.find('option');
//                     // Update the data for each option, skipping the first one
//                     options.each(function(index, option) {
//                         if (index !== 0 && index - 1 < recordings.length) { // Ensure there is a corresponding recording
//                             var recordingFullData = recordings[index - 1];
//                             $(option).data('recordingFullData', recordingFullData);
//                         }
//                     });
//                     resolve(recordings); // Resolve the Promise with the recordings data
//                 }
//             },
//             error: function(error) {
//                 reject(error); // Reject the Promise with the error message
//             }
//         });
//     });
// }


let recordingCache = {};
const MAX_RECORDING_CACHE_ENTRIES = 20;

function cacheRecordingData(storedId, data) {
    if (Object.prototype.hasOwnProperty.call(recordingCache, storedId)) {
        delete recordingCache[storedId];
    } else {
        const keys = Object.keys(recordingCache);
        while (keys.length >= MAX_RECORDING_CACHE_ENTRIES) {
            delete recordingCache[keys.shift()];
        }
    }
    recordingCache[storedId] = data;
}

function capturePosthogPieceLoad(recordingFullData, pageTitle) {
    if (!window.posthog || typeof window.posthog.capture !== 'function') {
        return;
    }

    window.posthog.capture('piece_loaded', {
        piece_id: recordingFullData.piece_id,
        piece_name: recordingFullData.piece_name,
        composer_last: recordingFullData.composer_last,
        metric_arr_id: recordingFullData.metric_arr_id,
        recording_id: recordingFullData.recording_id,
        instrument_id: recordingFullData.instrument_id,
        instrument_name: recordingFullData.instrument_name,
        edition_label: recordingFullData.edition_label || '',
        page_title: pageTitle,
        page_path: window.location.pathname
    });
}

// Header title follows the viewport: piece name on mobile, site name on desktop.
const headerTitleQuery = window.matchMedia('(max-width: 767px), (max-height: 500px) and (orientation: landscape)');
const siteHeaderTitleEl = document.querySelector('#monkeywrench-logo-text h2');
const siteHeaderTitle = siteHeaderTitleEl ? siteHeaderTitleEl.textContent : 'MONKEY WRENCH DATABASE';
function updateHeaderTitle() {
    const headerTitle = document.querySelector('#monkeywrench-logo-text h2');
    if (!headerTitle) return;
    if (headerTitleQuery.matches && window.__recordingTitle) {
        headerTitle.textContent = window.__recordingTitle;
        headerTitle.title = window.__recordingTitle;
    } else {
        headerTitle.textContent = siteHeaderTitle;
        headerTitle.title = '';
    }
}
if (typeof headerTitleQuery.addEventListener === 'function') {
    headerTitleQuery.addEventListener('change', updateHeaderTitle);
} else if (typeof headerTitleQuery.addListener === 'function') {
    headerTitleQuery.addListener(updateHeaderTitle);
}

async function loadRecording(recordingFullData, partSeq = null, prepared = null) {
    // Remember the exact numbered part/edition, including changes made in the player.
    try {
        localStorage.setItem('mw-home-part-' + recordingFullData.piece_id, JSON.stringify(Number(recordingFullData.metric_arr_id)));
        localStorage.setItem('mw-home-recording-' + recordingFullData.piece_id, JSON.stringify(Number(recordingFullData.recording_id)));
    } catch (e) {}
    window.MW.player.cssScale = 1;
    window.MW.player.deMScale = 1;
    // Update the document title
    let newTitle = `${decodeHtmlEntities(recordingFullData.composer_last)} - ${decodeHtmlEntities(recordingFullData.piece_name)}`;
    document.title = newTitle;

    // Add title to composer-piece-name Div
    let targetDiv = document.getElementById('composer-piece-name');
    targetDiv.replaceChildren($('<h3></h3>').text(newTitle)[0]);

    // Mobile header shows the piece name; desktop keeps the site name
    // and shows the piece title in the sidebar instead.
    window.__recordingTitle = newTitle;
    updateHeaderTitle();

    // Track History
    if (typeof addToHistory === 'function') {
        addToHistory(recordingFullData.piece_id, recordingFullData.metric_arr_id, recordingFullData.recording_id);
    }

    // Create a unique ID for the recording
    let metricId = recordingFullData.metric_arr_id;
    let recordingId = recordingFullData.recording_id;
    window.MW.player.recordingData = recordingFullData;
    let storedId = metricId + '-' + recordingId;

    recordingFullData.pdf_file_name = `${getPdfBaseDir()}${buildPdfFilename(recordingFullData.piece_id, recordingFullData.instrument_id, recordingFullData.edition_label)}`;
    cacheRecordingData(storedId, recordingFullData);
    const assets = await sendVarToSynpdf(recordingFullData, partSeq, prepared);

    // Send a page view event to Google Analytics with the updated title
    gtag('event', 'page_view', {
        'page_title': newTitle,
        'page_path': window.location.pathname
    });

    capturePosthogPieceLoad(recordingFullData, newTitle);
    return assets;
}


// Fetch metric_arr and times_arr from static JSON files in parallel
async function sendVarToSynpdf(recordingFullData, partSeq = null, prepared = null) {
    const recordingSeq = window.MW.player.switchSeq;
    const assets = prepared || await window.MWLibrary.prepare(recordingFullData);
    if (partSeq !== null && partSeq !== __mwPartSwitchSeq) return assets;
    const current = assets.recordingData;
    pdf_file$$module$synpdf = `${getPdfBaseDir()}${buildPdfFilename(current.piece_id, current.instrument_id, current.edition_label)}`;
    deMetriek$$module$synpdf = metric_arr$$module$synpdf = assets.metricData;
    window.MW.player.pieceData = assets.piece || null;
    // A recording switch may finish while the part's metrics are downloading.
    if (recordingSeq === window.MW.player.switchSeq) {
        offset$$module$synpdf = offset_js$$module$synpdf = parseFloat(current.offset_js);
        opt$$module$synpdf = { yubvid: current.youtube_id };
        window.MW.player.recordingData = current;
        deTijden$$module$synpdf = times_arr$$module$synpdf = assets.timesData;
        document.dispatchEvent?.(new CustomEvent('synpdf:recording-loaded'));
    }
    if (typeof window.refreshMovementsSidebar === 'function') {
        window.refreshMovementsSidebar();
    }
    return assets;
}

(function initMovementsSidebar() {
    let lastSignature = '';
    let renderedLinks = [];
    let renderedBoundaries = [];
    let renderedButtons = [];
    let lastActiveBoundary = null;

    function notifyPlayerPaneMovements() {
        if (typeof window.syncPlayerPaneMovements === 'function') {
            window.syncPlayerPaneMovements();
        }
    }

    function resolveMovementsForSidebar() {
        const api = window.SynpdfPartJumps;
        const metrics = typeof deMetriek$$module$synpdf !== 'undefined' ? deMetriek$$module$synpdf : window.deMetriek$$module$synpdf;
        const partLinks = (api && typeof api.movementLinks === 'function' && Array.isArray(metrics))
            ? api.movementLinks(metrics)
            : [];
        if (partLinks.length) {
            const boundaries = typeof api.movementBoundaries === 'function'
                ? api.movementBoundaries(metrics)
                : [...new Set(partLinks.map(item => item.mix))].sort((a, b) => a - b);
            return { links: partLinks, boundaries };
        }
        const piece = window.MW?.player?.pieceData;
        const currentMetricArrId = Number(window.MW?.player?.metricArrId || window.currentMetricArrGlobal || 0);
        if (piece && Number(piece.movements_metric_arr_id) > 0 && Number(piece.movements_metric_arr_id) === currentMetricArrId) {
            return { links: [], boundaries: [] };
        }
        if (piece && Array.isArray(piece.movements) && piece.movements.length) {
            const links = piece.movements
                .filter(item => item && typeof item.name === 'string' && item.name.trim() && Number.isInteger(item.mix) && item.mix >= 0)
                .map(item => ({ name: item.name.trim(), mix: item.mix }));
            if (links.length) {
                const boundaries = Array.isArray(piece.movement_boundaries) && piece.movement_boundaries.length
                    ? piece.movement_boundaries.filter(n => Number.isInteger(n) && n >= 0).slice().sort((a, b) => a - b)
                    : [...new Set(links.map(item => item.mix))].sort((a, b) => a - b);
                return { links, boundaries };
            }
        }
        return { links: [], boundaries: [] };
    }

    function updateActiveMovementSidebar(currentMix) {
        if (!renderedButtons.length) return;
        let activeBoundary = -1;
        if (typeof currentMix === 'number' && Number.isFinite(currentMix) && currentMix >= 0) {
            for (let i = 0; i < renderedBoundaries.length; i++) {
                if (renderedBoundaries[i] <= currentMix) activeBoundary = renderedBoundaries[i];
                else break;
            }
        }
        if (activeBoundary === lastActiveBoundary) return;
        lastActiveBoundary = activeBoundary;
        for (const button of renderedButtons) {
            const isActive = activeBoundary >= 0 && Number(button.dataset.movementMix) === activeBoundary;
            button.classList.toggle('is-active', isActive);
            if (isActive) button.setAttribute('aria-current', 'true');
            else button.removeAttribute('aria-current');
        }
        notifyPlayerPaneMovements();
    }

    function refreshMovementsSidebar() {
        const section = document.getElementById('movements-section');
        const list = document.getElementById('movements-list');
        if (!section || !list) return;
        const { links, boundaries } = resolveMovementsForSidebar();
        const signature = JSON.stringify([links, boundaries]);
        if (signature !== lastSignature) {
            lastSignature = signature;
            renderedLinks = links.map(item => ({ name: item.name, mix: item.mix }));
            renderedBoundaries = boundaries;
            renderedButtons = [];
            lastActiveBoundary = null;
            if (!links.length) {
                section.hidden = true;
                list.replaceChildren();
                notifyPlayerPaneMovements();
                return;
            }
            const fragment = document.createDocumentFragment();
            for (const item of links) {
                const li = document.createElement('li');
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'movement-link';
                button.textContent = item.name;
                button.dataset.movementMix = String(item.mix);
                button.addEventListener('click', function (event) {
                    if (typeof window.seekToMovementMix$$module$synpdf === 'function') {
                        window.seekToMovementMix$$module$synpdf(item.mix);
                    }
                    if (event.detail > 0) {
                        document.getElementById('notation-scroll')?.focus({ preventScroll: true });
                    }
                });
                li.appendChild(button);
                fragment.appendChild(li);
                renderedButtons.push(button);
            }
            list.replaceChildren(fragment);
            section.hidden = false;
        }
        const currentMix = typeof demix$$module$synpdf === 'number'
            ? demix$$module$synpdf
            : (typeof window.demix$$module$synpdf === 'number' ? window.demix$$module$synpdf : -1);
        updateActiveMovementSidebar(currentMix);
        notifyPlayerPaneMovements();
    }

    window.getMovementsSidebarState = function () {
        return {
            links: renderedLinks.map(item => ({ name: item.name, mix: item.mix })),
            boundaries: renderedBoundaries.slice(),
            activeBoundary: lastActiveBoundary
        };
    };
    window.refreshMovementsSidebar = refreshMovementsSidebar;
    window.updateActiveMovementSidebar = updateActiveMovementSidebar;
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
        document.addEventListener('synpdf:movements-changed', refreshMovementsSidebar);
    }
})();


function addInvertButtonListener() {
    const invertButton = document.getElementById('invert-button');
    if (invertButton) {
        invertButton.addEventListener('click', function () {
            document.body.classList.toggle('inverted');
            var img = document.getElementById('monkey-logo');
            if (img) {
                img.src = document.body.classList.contains('inverted') ? 'assets/img/monkeydark.png' : 'assets/img/monkeywrench-monkey100x100.png';
            }
        });
    } else {
        console.error('Invert button not found in the DOM.');
    }
}

$('#instruments-dropdown').change(function () {
    const selectedOption = $(this).find('option:selected');
    const instrumentData = selectedOption.data('instrumentData');
    if (!instrumentData || !instrumentData.metric_arr_id) return;
    const seq = ++__mwPartSwitchSeq;
    clearPlayerLoadError('part');
    clearPlayerLoadError('pdf');
    console.log('INSTRUMENT DROPDOWN DATA:', instrumentData);
    window.MW.player.instrumentId = instrumentData.instrument_id;
    window.MW.player.metricArrId = instrumentData.metric_arr_id;
    cancelPdfLoad$$module$synpdf();
    const activePieceId = window.MW.player.recordingData?.piece_id || window.MW.player.pieceId;
    if (activePieceId && typeof window.prefetchPdfForPart === 'function') {
        const curMediaTime = (typeof elmed$$module$synpdf !== 'undefined' && elmed$$module$synpdf)
            ? ((typeof elmed$$module$synpdf.getCurrentTime === 'function')
                ? elmed$$module$synpdf.getCurrentTime()
                : Number(elmed$$module$synpdf.currentTime || 0))
            : 0;
        const curScoreTime = curMediaTime - (typeof offset$$module$synpdf === 'number' ? offset$$module$synpdf : 0);
        window.prefetchPdfForPart(
            activePieceId,
            instrumentData.instrument_id,
            instrumentData.edition_label,
            instrumentData.pdf_bytes,
            curScoreTime > 5 ? { skipPage1Prewarm: true } : null
        );
    }
    msc_wz$$module$synpdf = null;
    const scroller = document.getElementById('notation-scroll');
    if (typeof window.releaseCanvasesInContainer$$module$synpdf === 'function') {
        window.releaseCanvasesInContainer$$module$synpdf(scroller);
    }
    scroller.innerHTML = '';
    if (document.activeElement === this) scroller.focus({ preventScroll: true });

    // Read the recording after metadata arrives, since it may change in the meantime.
    Promise.resolve(instrumentData)
        .then(partData => {
            if (seq !== __mwPartSwitchSeq) return;
            const recordingFullData = $('#recordings-dropdown').find('option:selected').data('recordingFullData') || {};
            if (renderedCanvasesQueue && typeof renderedCanvasesQueue.clear === 'function') {
                renderedCanvasesQueue.clear();
            } else {
                renderedCanvasesQueue = new Set();
            }
            renderingTasks = [];
            renderingQueue.clear();
            canShowDemaat = false;

            // Update only part-specific data (metric_arr_data fetched from static file by sendVarToSynpdf)
            const updatedRecordingFullData = {
                ...recordingFullData,
                metric_arr_id: partData.metric_arr_id,
                metric_url: partData.metric_url,
                instrument_id: instrumentData.instrument_id,
                instrument_name: instrumentData.displayText,
                edition_label: instrumentData.edition_label,
                pdf_bytes: instrumentData.pdf_bytes,
                pdf_file_name: `${getPdfBaseDir()}${buildPdfFilename(window.MW.player.recordingData.piece_id, instrumentData.instrument_id, instrumentData.edition_label)}`
            };

            return loadRecording(updatedRecordingFullData, seq)
                .then(() => {
                    if (seq !== __mwPartSwitchSeq) return;
                    newInstrumentTime2xFlag = 1;
                    twoUpInitialScrollPending = window.twoUpMode ? true : false;
                    window.__twoUpPrevPage = undefined;
                    readPdf$$module$synpdf(pdf_file$$module$synpdf, "url");
                    scrollFlag = 1;

                    // Re-initialize annotations for the new part
                    if (typeof initAnnotations === 'function') {
                        initAnnotations(partData.metric_arr_id);
                    }
                });
        })
        .catch(error => {
            if (seq !== __mwPartSwitchSeq) return;
            console.error('Part load failed:', error);
            showPlayerLoadError('part', 'Could not load this part. Check your connection and try again.', () => $('#instruments-dropdown').trigger('change'));
        });
});


$('#recordings-dropdown').change(async function () {
    const selectedOption = $(this).find('option:selected');
    const recordingFullData = selectedOption.data('recordingFullData');
    if (!recordingFullData || !recordingFullData.recording_id) return;
    if (document.activeElement === this) document.getElementById('notation-scroll').focus({ preventScroll: true });
    const seq = window.MW.player.nextSwitch();
    clearPlayerLoadError('recording');
    window.MW.player.recordingId = recordingFullData.recording_id;
    window.MW.player.bypassTick = 1;
    window.MW.player.blockTime2x = true;
    window.MW.player.switching = true;

    // Fetch times_arr from static file
    let selected;
    try {
        selected = await window.MWLibrary.recording(recordingFullData);
    } catch (error) {
        if (seq !== window.MW.player.switchSeq) return;
        window.MW.player.bypassTick = 0;
        window.MW.player.blockTime2x = false;
        window.MW.player.switching = false;
        console.error('Recording load failed:', error);
        showPlayerLoadError('recording', 'Could not load this recording. Check your connection and try again.', () => $('#recordings-dropdown').trigger('change'));
        return;
    }
    if (seq !== window.MW.player.switchSeq) return;
    Object.assign(recordingFullData, selected.recordingData);
    if (selected.piece) window.MW.player.pieceData = selected.piece;
    deTijden$$module$synpdf = times_arr$$module$synpdf = selected.timesData;
    offset$$module$synpdf = offset_js$$module$synpdf = parseFloat(recordingFullData.offset_js);
    opt$$module$synpdf = { yubvid: recordingFullData.youtube_id };
    window.MW.player.recordingData = { ...window.MW.player.recordingData,
        recording_id: recordingFullData.recording_id, offset_js: recordingFullData.offset_js, youtube_id: recordingFullData.youtube_id };
    if (typeof window.refreshMovementsSidebar === 'function') {
        window.refreshMovementsSidebar();
    }

    document.dispatchEvent?.(new CustomEvent('synpdf:recording-loaded'));
    dummyPlayer$$module$synpdf.clearKlok();
    console.log("Switch started. Blocking time2x, hiding overlay, stopping tick.");

    const currentTime = elmed$$module$synpdf.getCurrentTime();
    const wasPlaying = elmed$$module$synpdf.getPlayerState() === YT.PlayerState.PLAYING;
    console.log("Current time (old video):", currentTime, "Was playing:", wasPlaying);

    findCurrentMeasureTime()
        .then(() => {
            if (seq !== window.MW.player.switchSeq) return;
            newPlayerCue = (currentMeasureTime !== undefined ? currentMeasureTime : (currentTime - offset$$module$synpdf)) + offset$$module$synpdf + TOFF$$module$synpdf;
            console.log("Target time for new video (newPlayerCue):", newPlayerCue);

            if (wasPlaying) {
                elmed$$module$synpdf.loadVideoById({
                    videoId: recordingFullData.youtube_id,
                    startSeconds: newPlayerCue
                });
                console.log("Loading new video with startSeconds (playing).");
            } else {
                elmed$$module$synpdf.cueVideoById({
                    videoId: recordingFullData.youtube_id,
                    startSeconds: newPlayerCue
                });
                console.log("Cueing new video with startSeconds (paused).");
            }
        })
        .catch((error) => {
            if (seq !== window.MW.player.switchSeq) return;
            console.error("Error finding measure time:", error);
            newPlayerCue = currentTime;
            if (wasPlaying) {
                elmed$$module$synpdf.loadVideoById({
                    videoId: recordingFullData.youtube_id,
                    startSeconds: newPlayerCue
                });
                console.log("Loading new video with startSeconds (playing, fallback).");
            } else {
                elmed$$module$synpdf.cueVideoById({
                    videoId: recordingFullData.youtube_id,
                    startSeconds: newPlayerCue
                });
                console.log("Cueing new video with startSeconds (paused, fallback).");
            }
        });
});


function formatPartLabel(part) {
    var label = part.instrument_name + (part.part_number ? (' ' + part.part_number) : '');
    if (part.edition_label) {
        label += ' (' + part.edition_label + ')';
    }
    return label;
}

function displayMultiplePartLinks(data, clickedLink) {
    var linksContainer = $('<div class="instrument-links"></div>');
    data.forEach(function (item) {

        var label = formatPartLabel(item);
        var instrumentLink = $('<a href="#" class="instrument-link"></a>')
            .text(label)
            .data('metric-arr-id', item.metric_arr_id)
            .on('click', function (e) {
                e.preventDefault();
                fetchRecordings($(this).data('metric-arr-id'), clickedLink.data('piece-id'), item);
                window.MW.player.metricArrId = ($(this).data('metric-arr-id'));
                // Switch to Recordings tab
                openTab("tab-recordings");
            });
        linksContainer.append(instrumentLink).append('<br>');
    });
    clickedLink.after(linksContainer);
}
// FOR LOADING VIA CLICK IN RECORDINGS MENU OR FROM URL
function handleRecordingSelection(recordingFullData, prepared = null) {
    let sidecontentbar = document.querySelector('sidecontentbar'); // Size sidecontentbar for mobile
    let section2 = document.querySelector('section2'); // same as above
    sidecontentbar.classList.add('sidecontentbar-min-height');
    section2.classList.add('section2-margin-top');
    document.body.classList.add('recording-loaded'); // Enable hamburger transition

    let recordingId = recordingFullData.recording_id;
    // Setting the global instrument and recording values for dropdown use
    window.MW.player.instrumentId = recordingFullData.instrument_id;
    window.MW.player.recordingId = recordingFullData.recording_id;
    window.MW.player.pieceId = recordingFullData.piece_id;
    window.MW.player.metricArrId = recordingFullData.metric_arr_id;

    if (typeof window.prefetchPdfForPart === 'function') {
        window.prefetchPdfForPart(
            recordingFullData.piece_id,
            recordingFullData.instrument_id,
            recordingFullData.edition_label,
            recordingFullData.pdf_bytes
        );
    }

    const notationScrollEl = document.getElementById("notation-scroll");
    if (typeof window.releaseCanvasesInContainer$$module$synpdf === 'function') {
        window.releaseCanvasesInContainer$$module$synpdf(notationScrollEl);
    }
    notationScrollEl.innerHTML = "";  // clear notation section so it looks responsive faster
    if (typeof window.dispatchEvent === 'function' && typeof Event === 'function') {
        window.dispatchEvent(new Event('mw-player-opened'));
    }

    // Show favorite button and check status
    if (typeof window.showFavoriteButton === 'function') {
        window.showFavoriteButton(true);
    }

    if (typeof window.checkIfFavorited === 'function') {
        window.checkIfFavorited(recordingFullData.piece_id);
    }

    return loadRecording(recordingFullData, null, prepared)
        .then(function (assets) {
            //Creating history so back button goes back to homepage
            history.pushState({ page: 'recording' }, '', window.location.pathname);
            // Set a global flag to indicate we’re in the recording state
            window.isRecordingState = true;
            msc_check_preload$$module$synpdf();
            $("#sidecontent").show();
            return generateInstrumentsDropdown(recordingId, assets.piece)
                .then(function () {
                    $('#recordings-dropdown').val(window.MW.player.recordingId);
                    window.recordingFullyLoaded = true;

                    // Initialize annotations for logged-in users
                    if (typeof window.initAnnotations === 'function' && window.MW.player.metricArrId) {
                        window.initAnnotations(window.MW.player.metricArrId);
                        // Force show pen button in case initAnnotations failed to style it
                        const penBtn = document.getElementById('annotation-edit-btn');
                        if (penBtn) penBtn.style.display = 'flex';
                    }
                })
                .catch(function (error) {
                    console.error("An error occurred while generating instruments dropdown:", error);
                });
        })
        .catch(function (error) {
            console.error("An error occurred while loading recording:", error);
            showPlayerLoadError('part', 'Could not load this piece. Check your connection and try again.', () => {
                clearPlayerLoadError('part');
                handleRecordingSelection(recordingFullData);
            });
        });
}
//Listener so back button goes to homepage but only if on recording page
window.addEventListener('popstate', function () {
    console.log('popstate');
    // Only reload if we are in the recording state and the recording has fully loaded.
    if (window.isRecordingState) {
        if (window.recordingFullyLoaded) {
            // Fully loaded: reload the page to go back to the homepage.
            location.reload();
        }
    }
    // Otherwise, do nothing (the browser will navigate as normal)
});

$(document).on('click', '.recordings-link', function (event) {
    event.preventDefault();
    let recordingFullData = $(this).data('recordingFullData');
    handleRecordingSelection(recordingFullData);
});


// Speed is controlled from the bottom toolbar (#control-buttons-row).
// The sidebar speed control was removed; guard the legacy refs.
const incrementButton = document.getElementById('incrementButton');
const decrementButton = document.getElementById('decrementButton');

let playbackSpeed = 1;

function updateSpeedField() {
    const speedField = document.getElementById('speedField');
    if (speedField) {
        speedField.value = (playbackSpeed.toFixed(2) + 'x');
    }
    const toolbarSpeedVal = document.getElementById('toolbar-speed-val');
    if (toolbarSpeedVal) {
        toolbarSpeedVal.textContent = (playbackSpeed.toFixed(2) + 'x');
    }
}

//set the playback speed to 1 by default
updateSpeedField();

function incrementSpeed() {
    playbackSpeed = Math.round((playbackSpeed + 0.05) * 100) / 100;
    if (playbackSpeed > 2) {
        playbackSpeed = 2;
    }
    elmed$$module$synpdf.setPlaybackRate(playbackSpeed);
    updateSpeedField();
}

function decrementSpeed() {
    playbackSpeed = Math.round((playbackSpeed - 0.05) * 100) / 100;
    if (playbackSpeed < 0.25) {
        playbackSpeed = 0.25;
    }
    elmed$$module$synpdf.setPlaybackRate(playbackSpeed);
    updateSpeedField();
}

if (incrementButton) incrementButton.addEventListener('click', incrementSpeed);
if (decrementButton) decrementButton.addEventListener('click', decrementSpeed);
// One handler for all vendor events
let __fsRefreshPending = false;
function refreshAfterFullscreen() {
    // Debounce: only run once per fullscreen change
    if (__fsRefreshPending) return;
    __fsRefreshPending = true;

    const isFullscreen = !!(document.fullscreenElement || document.webkitFullscreenElement);

    // Wait for layout to settle before adjusting
    setTimeout(() => {
        __fsRefreshPending = false;

        // Rebuild and re-render at the new viewport/DPR (keeps pages crisp)
        if (typeof reflowForViewportChange === 'function') {
            reflowForViewportChange();
        }

        const scroller = document.getElementById('notation-scroll');
        const pre = window.MW.player.preFS || {};

        // Delay zoom adjustment until after reflowForViewportChange's async logic completes
        requestAnimationFrame(() => {
            requestAnimationFrame(() => {
                if (isFullscreen) {
                    // 2-up stays a clear fit-to-height, same as outside fullscreen.
                    // Fit-to-width here overscales the spread so the toolbar covers music.
                    const inTwoUp = !!scroller?.classList.contains('two-up') || !!pre.inTwoUp;
                    if (inTwoUp) {
                        if (typeof resizePageFitToHeight === 'function') {
                            resizePageFitToHeight();
                        }
                    } else if (typeof resizePageFitToWidth === 'function') {
                        resizePageFitToWidth();
                    }
                } else {
                    // Exiting fullscreen: restore previous zoom in 1-up (2-up uses fit-to-height logic)
                    const inTwoUp = !!scroller?.classList.contains('two-up') || !!pre.inTwoUp;
                    if (inTwoUp) {
                        if (typeof resizePageFitToHeight === 'function') {
                            resizePageFitToHeight();
                        }
                    } else if (!pre.inTwoUp && pre.scale && window.MW.player.cssScale) {
                        const ratio = pre.scale / window.MW.player.cssScale;
                        if (Math.abs(ratio - 1) > 1e-3) {
                            resizeDematenAndCanvas(ratio * 100);
                        }
                    }
                }

                // Prefer musical time anchor; fallback to proportional scroll
                if (typeof pre.cursorTime === 'number') {
                    try { window.msc_wz$$module$synpdf?.time2x(pre.cursorTime); } catch (_) { }
                } else if (scroller && typeof pre.scrollTopRatio === 'number') {
                    scroller.scrollTop = Math.round(
                        pre.scrollTopRatio * Math.max(0, scroller.scrollHeight - scroller.clientHeight)
                    );
                }

                scroller?.focus();
                window.__isTogglingFullscreen = false;
                window.MW.player.preFS = null;
            });
        });
    }, 100);
}

// Listen for all vendor fullscreen change events
['fullscreenchange', 'webkitfullscreenchange', 'mozfullscreenchange', 'MSFullscreenChange']
    .forEach(ev => document.addEventListener(ev, refreshAfterFullscreen));

function toggleFullscreen(event) {
    const scroller = document.getElementById('notation-scroll');

    // Save current zoom + position so we can restore after the FS swap
    window.MW.player.preFS = {
        scale: window.MW.player.cssScale || 1,
        inTwoUp: !!scroller?.classList.contains('two-up'),
        cursorTime: window.msc_wz$$module$synpdf?.cursorTime ?? null,
        scrollTopRatio: scroller
            ? (scroller.scrollTop / Math.max(1, scroller.scrollHeight - scroller.clientHeight))
            : null
    };
    window.__isTogglingFullscreen = true;

    const notationDiv = document.getElementById("notation");
    const annotationToolbar = document.getElementById("annotation-toolbar");

    if (!document.fullscreenElement) {
        // Move annotation toolbar into notation div for fullscreen visibility
        if (annotationToolbar && notationDiv) {
            window.__annotationToolbarParent = annotationToolbar.parentNode;
            notationDiv.appendChild(annotationToolbar);
        }
        if (notationDiv.requestFullscreen) notationDiv.requestFullscreen();
        else if (notationDiv.mozRequestFullScreen) notationDiv.mozRequestFullScreen();
        else if (notationDiv.webkitRequestFullscreen) notationDiv.webkitRequestFullscreen();
        else if (notationDiv.msRequestFullscreen) notationDiv.msRequestFullscreen();
    } else {
        if (document.exitFullscreen) document.exitFullscreen();
        else if (document.mozCancelFullScreen) document.mozCancelFullScreen();
        else if (document.webkitExitFullscreen) document.webkitExitFullscreen();
        else if (document.msExitFullscreen) document.msExitFullscreen();
        // Restore annotation toolbar to original parent after exiting fullscreen
        if (annotationToolbar && window.__annotationToolbarParent) {
            window.__annotationToolbarParent.appendChild(annotationToolbar);
            window.__annotationToolbarParent = null;
        }
    }
}


// Need this to get left edge of notation
function canvasXInNotation($canvas) {
    const notation = document.getElementById('notation-scroll');
    const c = $canvas[0].getBoundingClientRect();
    const n = notation.getBoundingClientRect();
    // position of canvas-left measured in the scrollable content space of #notation
    return (c.left - n.left) + notation.scrollLeft;
}

function canvasYInNotation($canvas) {
    const notation = document.getElementById('notation-scroll');
    const c = $canvas[0].getBoundingClientRect();
    const n = notation.getBoundingClientRect();
    // position of canvas-top measured in the scrollable content space of #notation
    return (c.top - n.top) + notation.scrollTop;
}

function pageLeftInNotation(pageNum) {
    // Measures are 1-based; canvases are #canvas1, #canvas2, ...
    const p = (pageNum != null ? pageNum : 1);
    const $cv = $('#canvas' + p);
    return $cv.length ? canvasXInNotation($cv) : 0;
}

function pageTopInNotation(pageNum) {
    const p = (pageNum != null ? pageNum : 1);
    const $cv = $('#canvas' + p);
    return $cv.length ? canvasYInNotation($cv) : null;
}

function refreshCurrentMeasureHighlightAfterResize(preserveScroll) {
    const wz = (typeof msc_wz$$module$synpdf !== 'undefined') ? msc_wz$$module$synpdf : null;
    if (!wz || typeof wz.time2x !== 'function') return;

    const scroller = document.getElementById('notation-scroll');
    const scrollTop = scroller ? scroller.scrollTop : 0;
    const scrollLeft = scroller ? scroller.scrollLeft : 0;
    const scrollBehavior = scroller ? scroller.style["scroll-behavior"] : '';
    const preserveHidden = $('.demaat').length > 0 && $('.demaat').toArray().every(function (el) {
        return getComputedStyle(el).display === 'none';
    });
    const t = (typeof wz.cursorTime === 'number')
        ? wz.cursorTime
        : ((elmed$$module$synpdf?.getCurrentTime?.() ?? elmed$$module$synpdf?.currentTime ?? 0)
            - (offset$$module$synpdf || 0));

    xcurprev$$module$synpdf = -1;
    ycurprev$$module$synpdf = -1;
    scrollYCurPrev$$module$synpdf = -1;

    try {
        wz.time2x(t);
    } finally {
        if (preserveHidden) {
            $('.demaat').hide();
            $('.linked-maatloper').hide();
        }
        if (preserveScroll && scroller) {
            scroller.style["scroll-behavior"] = "auto";
            scroller.scrollTop = scrollTop;
            scroller.scrollLeft = scrollLeft;
            scroller.style["scroll-behavior"] = scrollBehavior;
        }
    }
}

function getSynpdfPausedState() {
    const internalPaused = msc_wz$$module$synpdf && msc_wz$$module$synpdf.paused;

    let actualPlayerPaused = false;
    if (typeof yubchk$$module$synpdf !== 'undefined' && yubchk$$module$synpdf) {
        actualPlayerPaused = !elmed$$module$synpdf || elmed$$module$synpdf.getPlayerState?.() !== 1;
    } else if (elmed$$module$synpdf) {
        actualPlayerPaused = elmed$$module$synpdf.paused;
    }

    return {
        internalPaused,
        actualPlayerPaused,
        isPaused: internalPaused || actualPlayerPaused
    };
}

// Keep the PDF point under the fingers (or viewport center for toolbar zoom)
// in place even when earlier pages resize or narrower pages are centered.
function capturePdfZoomAnchor(scroller) {
    const viewport = scroller.getBoundingClientRect();
    const centerX = scroller.__pinchCenter?.x ?? (viewport.left + scroller.clientLeft + scroller.clientWidth / 2);
    const centerY = scroller.__pinchCenter?.y ?? (viewport.top + scroller.clientTop + scroller.clientHeight / 2);
    let anchor = null;
    let nearestDistance = Infinity;
    for (const page of scroller.querySelectorAll('canvas[id^="canvas"]')) {
        const rect = page.getBoundingClientRect();
        if (!rect.width || !rect.height) continue;
        const x = Math.max(rect.left, Math.min(centerX, rect.right));
        const y = Math.max(rect.top, Math.min(centerY, rect.bottom));
        const distance = (x - centerX) ** 2 + (y - centerY) ** 2;
        if (distance >= nearestDistance) continue;
        nearestDistance = distance;
        anchor = {
            page,
            x: (x - rect.left) / rect.width,
            y: (y - rect.top) / rect.height,
            viewportX: x - viewport.left - scroller.clientLeft,
            viewportY: y - viewport.top - scroller.clientTop
        };
    }
    return anchor;
}

function restorePdfZoomAnchor(scroller, anchor) {
    const viewport = scroller.getBoundingClientRect();
    const rect = anchor.page.getBoundingClientRect();
    const left = scroller.scrollLeft + rect.left + anchor.x * rect.width
        - viewport.left - scroller.clientLeft - anchor.viewportX;
    const top = scroller.scrollTop + rect.top + anchor.y * rect.height
        - viewport.top - scroller.clientTop - anchor.viewportY;
    // Zoom and its scroll correction must happen together, without animation.
    scroller.scrollTo({ left, top, behavior: 'instant' });
}

// RESIZE ALL CANVASES USING CSS
function resizeDematenAndCanvas(scaleAmount, preserveViewport = false) {
    const sc = document.getElementById('notation-scroll');
    if (sc?.classList.contains('two-up') && window.__twoUpLockZoom && !window.__TwoUpAllowScaleOnce) {
        return; // ignore zoom in/out while 2-up
    }
    window.__TwoUpAllowScaleOnce = false;
    const zoomAnchor = preserveViewport && sc ? capturePdfZoomAnchor(sc) : null;

    const k = (scaleAmount / 100);      // multiply factor this call
    window.MW.player.cssScale *= k;
    window.MW.player.deMScale *= k;

    var canvas = document.getElementsByTagName('canvas')[0];
    if (canvas) {
        var notationDiv = document.getElementById("notation");
        var canvasRect = canvas.getBoundingClientRect();
        var notationDivRect = notationDiv.getBoundingClientRect();
        scaleCanvasElements(scaleAmount);

        const pausedState = getSynpdfPausedState();
        var isPaused = pausedState.isPaused;
        console.log('[resizeDematenAndCanvas] isPaused:', isPaused, 'internal:', pausedState.internalPaused, 'actual:', pausedState.actualPlayerPaused);

        if (!isPaused && window.msc_wz$$module$synpdf) {
            msc_wz$$module$synpdf.setOffsetX();
        }

        var newCanvasRect = canvas.getBoundingClientRect();
        var newNotationDivRect = notationDiv.getBoundingClientRect();
        deMaten$$module$synpdf = scaleNestedArray(deMaten$$module$synpdf, scaleAmount);

        // During a pinch the highlight redraw never scrolls. Only the anchor
        // restoration below should move the viewport.
        refreshCurrentMeasureHighlightAfterResize(!sc?.__pinchCenter && (isPaused || !!zoomAnchor));
        if (zoomAnchor) restorePdfZoomAnchor(sc, zoomAnchor);
    }
}

// THIS WILL SCALE THE DEMATEN ARRAY - scaleAmount is percent (100, 125, 150)
function scaleNestedArray(arr, scaleAmount) {
    const k = (scaleAmount / 100);

    return arr.map(item => {
        if (Array.isArray(item)) {
            return scaleNestedArray(item, scaleAmount, dx);
        }
        if (item && typeof item === 'object' && ('x' in item || 'y' in item || 'w' in item || 'h' in item)) {
            // clone and preserve all extra fields like `page`
            const out = { ...item };
            if ('x' in out) out.x = (out.x * k) + 0;
            if ('y' in out) out.y = (out.y * k);
            if ('scrollY' in out) out.scrollY = (out.scrollY * k);
            if ('scrollH' in out) out.scrollH *= k;
            if ('w' in out) out.w = (out.w * k);
            if ('h' in out) out.h = (out.h * k);
            if ('ytl' in out) out.ytl = (out.ytl * k);
            if ('ytr' in out) out.ytr = (out.ytr * k);
            if ('ybl' in out) out.ybl = (out.ybl * k);
            if ('ybr' in out) out.ybr = (out.ybr * k);
            if ('relativeY' in out) out.relativeY = (out.relativeY * k);

            // Recurse into linkedBoxes (for split measures)
            if (out.linkedBoxes && Array.isArray(out.linkedBoxes)) {
                out.linkedBoxes = scaleNestedArray(out.linkedBoxes, scaleAmount);
            }

            return out;
        }
        return item;
    });
}


// THIS SCALES THE CANVAS
function scaleCanvasElements(scaleAmount) {
    var canvases = document.getElementsByTagName('canvas');
    for (var i = 0; i < canvases.length; i++) {
        var canvas = canvases[i];
        var currentWidth = canvas.style.width;
        var currentHeight = canvas.style.height;
        canvas.style.width = (parseFloat(currentWidth) * (scaleAmount / 100)) + 'px';
        canvas.style.height = (parseFloat(currentHeight) * (scaleAmount / 100)) + 'px';
        // canvas.style.marginLeft = 'auto';
        // canvas.style.marginRight = 'auto';
    }
}

//DEBOUNCE FOR WINDOW RESIZE AND POSSIBLY OTHER PLACES
function debounce(func, wait) {
    var timeout;
    return function () {
        var context = this, args = arguments;
        var later = function () {
            timeout = null;
            func.apply(context, args);
        };
        clearTimeout(timeout);
        timeout = setTimeout(later, wait);
    };
}

//  RESIZE CANVAS AND DEMATEN WHEN WINDOW CHANGES INCLUDING FULLSCREEN AND MOBILE ROTATION
function resizeCanvasTrigger() {
    var previousWidth = $("#notation").width();

    $(window).off("resize").on("resize", debounce(function () {
        if (window.__isTogglingFullscreen) return;
        if (window.__isRotating) return; // Suppress resize during rotation to prevent flashing

        // In 2-up, ignore width-delta scaling. reflowForViewportChange + fit-to-height will handle it.
        if (document.getElementById('notation-scroll')?.classList.contains('two-up')) return;

        var newWidth = $("#notation").width();
        var scaleAmount = (newWidth / previousWidth) * 100;
        resizeDematenAndCanvas(scaleAmount);
        previousWidth = newWidth;
    }, 100)); // 100 ms debounce

    // Trigger fit-to-width on orientation change to fix PDF scaling issues
    window.addEventListener("orientationchange", function () {
        window.__isRotating = true; // Set flag to suppress resize events
        setTimeout(function () {
            if (document.getElementById('notation-scroll')?.classList.contains('two-up')) {
                if (typeof resizePageFitToHeight === 'function') {
                    resizePageFitToHeight();
                }
            } else if (typeof resizePageFitToWidth === 'function') {
                resizePageFitToWidth();
            }
            // Reset flag after layout settles
            setTimeout(() => { window.__isRotating = false; }, 100);
        }, 300); // 300ms delay to ensure layout has settled
    });
}

// Replace existing function in stripped-synpdf-extras.js
function resizePageFitToHeight() {
    const scroller = document.getElementById('notation-scroll');
    if (!scroller) return;

    // If the controls live inside the scroller, discount them from the usable height
    const controls = document.getElementById('control-buttons-row');
    const controlsH = (controls && scroller.contains(controls)) ? controls.offsetHeight : 0;

    // Viewport we can actually use
    const viewportH = Math.max(0, scroller.clientHeight - controlsH);
    const viewportW = scroller.clientWidth;

    // Use the first canvas in the scroller as the page size exemplar
    const first = scroller.querySelector('canvas');
    if (!first || viewportH <= 0 || viewportW <= 0) return;

    // Match the fractional CSS dimensions that scaleCanvasElements multiplies.
    const pageW = parseFloat(first.style.width) || first.getBoundingClientRect().width || 1;
    const pageH = parseFloat(first.style.height) || first.getBoundingClientRect().height || 1;

    // Column gap between the two columns (from CSS)
    const styles = getComputedStyle(scroller);
    const colGap =
        parseFloat(styles.columnGap) ||
        parseFloat(styles.getPropertyValue('--page-gap')) || 0;

    // Height fit always applies
    const heightFit = viewportH / pageH;

    // In 2-up we must also fit the whole spread width (two pages + the column gap)
    const widthFit = window.twoUpMode
        ? (viewportW - colGap) / (pageW * 2)
        : viewportW / pageW;

    // In 2-up pick the tighter scale; in 1-up the widthFit equals the single page width, so min() is also safe
    let scale = Math.min(heightFit, widthFit);

    // Clamp to something sane; convert to percent for resizeDematenAndCanvas
    scale = Math.max(0.1, Math.min(scale, 4.0)) * 100;

    // Allow this controlled scale even when 2-up zoom is otherwise locked
    const prev = window.__TwoUpAllowScaleOnce;
    window.__TwoUpAllowScaleOnce = true;
    try { resizeDematenAndCanvas(scale); } finally { window.__TwoUpAllowScaleOnce = prev; }
}
// stripped-synpdf-extras.js
function resizePageFitToWidth() {
    const scroller = document.getElementById('notation-scroll');
    if (!scroller) return;

    let viewportW = scroller.clientWidth;          // excludes scrollbar width ✅

    // On mobile, subtract a small safety buffer to prevent horizontal scrolling due to rounding/safe-areas
    if (window.innerWidth < 900) {
        viewportW -= 4;
    } else {
        viewportW -= 1; // Leave room for fractional browser layout rounding.
    }
    const first = scroller.querySelector('canvas');
    if (!first) return;

    // If 2-up, include the column gap. (No harm in 1-up.)
    const styles = getComputedStyle(scroller);
    const colGap =
        parseFloat(styles.columnGap) ||
        parseFloat(styles.getPropertyValue('--page-gap')) || 0;

    // clientWidth rounds to whole pixels, so it can report a fit while the
    // actual canvas is still wider. Scale from the same CSS width we modify.
    const pageW = parseFloat(first.style.width) || first.getBoundingClientRect().width;
    if (pageW <= 0 || viewportW <= 0) return;
    const contentW = window.twoUpMode ? pageW * 2 : pageW;
    const availableW = window.twoUpMode ? viewportW - colGap : viewportW;
    const scaleAmount = Math.max(0.1, Math.min(4.0, availableW / contentW)) * 100;

    resizeDematenAndCanvas(scaleAmount, true);

    // Refresh the highlight after layout settles, keeping the PDF anchor's
    // corrected scroll position even when playback is active.
    requestAnimationFrame(function () {
        requestAnimationFrame(function () {
            if (window.msc_wz$$module$synpdf) {
                refreshCurrentMeasureHighlightAfterResize(true);
            }
        });
    });
}

function setZoomControlsEnabled(enabled) {
    const row = document.getElementById('control-buttons-row');
    if (!row) return;
    const selectors = [
        'button[onclick^="resizeDematenAndCanvas("]',
        'button[onclick="resizePageFitToWidth()"]'
    ];
    selectors.forEach(sel =>
        row.querySelectorAll(sel).forEach(btn => {
            btn.disabled = !enabled;
            btn.style.opacity = enabled ? '' : '0.45';
            btn.style.pointerEvents = enabled ? '' : 'none';
            if (!enabled && !btn.dataset.origTitle) btn.dataset.origTitle = btn.title || '';
        })
    );
}

function openTab(tabId) {
    // Make the target tab-header active
    $('.tab-header').removeClass('active');
    const $targetTabHeader = $('.tab-header[data-tab="' + tabId + '"]');
    $targetTabHeader.removeClass('disabled').addClass('active');

    // Hide all tab-contents
    $('.tab-content').hide();

    // Show the matching content
    $('#' + tabId).show();
}

function addShareButtonListener() {
    const shareButton = document.getElementById('share-button');
    if (shareButton) {
        shareButton.addEventListener('click', function () {
            const metricArrId = window.MW.player.metricArrId;
            const recordingId = window.MW.player.recordingId;

            if (metricArrId && recordingId) {
                // Dynamically construct the base URL using the current window location
                const protocol = window.location.protocol;
                const host = window.location.host;
                const path = '/index.php';

                const baseUrl = `${protocol}//${host}${path}`;

                // Get current playback time (in seconds, rounded to 1 decimal)
                const player = elmed$$module$synpdf || window.elmed$$module$synpdf;
                const rawTime = player?.getCurrentTime?.() ?? player?.currentTime ?? 0;
                const currentTime = Math.round(rawTime * 10) / 10;
                console.log('Share link - current time:', currentTime);

                // Construct the query parameters
                const params = {
                    metricArrId: metricArrId,
                    recordingId: recordingId,
                };
                // Only add time if > 0 (so links to the start don't have unnecessary params)
                if (currentTime > 0) {
                    params.t = currentTime;
                }
                const queryParams = new URLSearchParams(params).toString();

                // Combine base URL with query parameters to form the full URL
                const fullUrl = `${baseUrl}?${queryParams}`;

                // Copy the URL to the clipboard
                navigator.clipboard
                    .writeText(fullUrl)
                    .then(() => {
                        console.log('Share link copied to clipboard:', fullUrl);

                        // Show the notification
                        const notification = document.getElementById('notification');
                        notification.style.display = 'block';

                        // Hide the notification after 2 seconds
                        setTimeout(() => {
                            notification.style.display = 'none';
                        }, 2000);
                    })
                    .catch((err) => {
                        console.error('Failed to copy link', err);
                    });
            } else {
                console.error('Missing parameters. Unable to generate share link.');
            }
        });
    } else {
        console.error('Share button not found in the DOM.');
    }
}

function toggleHiResPdfs() {
    window.hiResPdfsEnabled = !window.hiResPdfsEnabled;

    // Recompute the current score's path
    const piece = (window.MW.player.recordingData?.piece_id);
    const inst = (window.MW.player.instrumentId ?? window.MW.player.recordingData?.instrument_id);
    if (!piece || !inst) {
        toast(`Hi-res PDFs ${window.hiResPdfsEnabled ? 'ON' : 'OFF'}`);
        return;
    }

    const edition = window.MW.player.recordingData?.edition_label;
    const newPath = `${getPdfBaseDir()}${buildPdfFilename(piece, inst, edition)}`;

    // Remember where we are (musical time) so rebuild doesn’t jump
    window.__restoreTime =
        (window.msc_wz$$module$synpdf?.cursorTime)
        ?? ((window.elmed$$module$synpdf?.getCurrentTime?.() ?? window.elmed$$module$synpdf?.currentTime ?? 0)
            - (window.offset$$module$synpdf || 0));
    window.__restoreMix = (typeof window.demix$$module$synpdf === 'number') ? window.demix$$module$synpdf : null;

    // In two-up, make the next time2x snap to the current spread
    const scroller = document.getElementById('notation-scroll');
    if (scroller?.classList.contains('two-up')) {
        window.twoUpInitialScrollPending = true;
        window.__twoUpPrevPage = undefined;
    }

    // Update globals + reload pages
    window.MW.player.recordingData.pdf_file_name = newPath;
    window.pdf_file$$module$synpdf = newPath;
    readPdf$$module$synpdf(window.pdf_file$$module$synpdf, 'url');

    toast(`Hi-res PDFs ${window.hiResPdfsEnabled ? 'ON' : 'OFF'}`);
}

// Tiny toast using the existing #notification element in index.php
function toast(msg) {
    const n = document.getElementById('notification');
    if (!n) return;
    n.textContent = msg;
    n.style.display = 'block';
    clearTimeout(window.__toastTimer);
    window.__toastTimer = setTimeout(() => (n.style.display = 'none'), 1600);
}

// we already use these for restore-before-reflow:
window.__restoreTime = window.__restoreTime ?? null;
window.__restoreMix = window.__restoreMix ?? null;


function stripDiacritics(str) {
    return str.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
}
// --- Simple fuzzy filter for the Pieces list ---
function fuzzyMatch(haystack, needle) {
    haystack = (haystack || '').toLowerCase();
    needle = (needle || '').toLowerCase();
    if (!needle) return true;

    // split the search into separate words
    const terms = needle.split(/\s+/).filter(Boolean);

    // each term must be found somewhere in haystack
    return terms.every(term => haystack.includes(term));
}

function refreshCategoryHeadings() {
    const container = document.getElementById('pieces-container');
    if (!container) return;
    const h3s = container.querySelectorAll('h3');
    h3s.forEach(h => {
        let any = false;
        let el = h.nextElementSibling;
        while (el && el.tagName !== 'H3') {
            if (el.classList && el.classList.contains('piece-row') && el.style.display !== 'none') { any = true; break; }
            el = el.nextElementSibling;
        }
        h.style.display = any ? '' : 'none';
    });
}

function initPiecesSearchUI() {
    const $container = $('#pieces-container');
    if (!$container.length) return;

    // Insert UI only once
    if (!$container.find('#pieces-search-wrap').length) {
        $container.append(`
      <div id="pieces-search-wrap">
        <input id="pieces-search" type="search" 
               placeholder="Type to filter pieces…" autocomplete="off">
      </div>
      <p id="pieces-search-empty">No matches.</p>
    `);
    }

    const $input = $container.find('#pieces-search');

    // Only refocus on Desktop (>899px) to prevent keyboard popup on mobile
    if (window.innerWidth > 899) {
        $input.focus();
    }

    const doFilter = () => {
        const q = $input.val().trim().toLowerCase();
        const $rows = $container.find('.piece-row');
        $container.find('.piece-expanded-panel').remove();
        $rows.removeClass('expanded');
        activeStarterPieceId = null;
        if (!q) {
            $rows.show();
            refreshCategoryHeadings();
            $container.find('#pieces-search-empty').hide();
            return;
        }
        let any = false;
        $rows.each(function () {
            const hay = this.dataset.search || $(this).text();
            const ok = fuzzyMatch(hay, q);
            if (ok) { $(this).show(); any = true; } else { $(this).hide(); }
        });
        refreshCategoryHeadings();
        $container.find('#pieces-search-empty').toggle(!any);
    };

    const debounced = (fn, ms = 50) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
    $input.off('input.pieces').on('input.pieces', debounced(doFilter, 50));
}

// Optional keyboard shortcut: Alt+2 toggles two-up
document.addEventListener('keydown', (e) => {
    if (e.altKey && (e.key === '2' || e.code === 'Digit2')) {
        toggleTwoUpMode();
        e.preventDefault();
    }
});

$(document).ready(function () {



    $('#monkey-logo, #monkeywrench-logo-text').on('click', 'a[href="/"]', function () {
        // Kill two-up for the homepage so the tab UI isn't laid out as a grid
        window.twoUpMode = false;
        const sc = document.getElementById('notation-scroll');
        if (sc) {
            sc.classList.remove('two-up');
            if (typeof window.releaseCanvasesInContainer$$module$synpdf === 'function') {
                window.releaseCanvasesInContainer$$module$synpdf(sc);
            }
            sc.innerHTML = '';
        }
    });
    // Click handler for tab headers
    $('.tab-header').on('click', function () {
        // If tab is disabled, ignore
        if ($(this).hasClass('disabled')) return;

        // Remove active from all tab headers, then add to clicked one
        $('.tab-header').removeClass('active');
        $(this).addClass('active');

        // Hide all tab-content
        $('.tab-content').hide();

        // Show the one matching this header's data-tab
        const tabId = $(this).data('tab');  // e.g. "tab-instruments"
        $('#' + tabId).show();
    });

    const urlParams = new URLSearchParams(window.location.search);
    const seoLandingConfig = window.seoLandingConfig || null;
    const urlMetricArrId = urlParams.get('metricArrId') || (seoLandingConfig ? String(seoLandingConfig.metricArrId || '') : '');
    const urlRecordingId = urlParams.get('recordingId') || (seoLandingConfig ? String(seoLandingConfig.recordingId || '') : '');

    // Capture share token if present (before pushState wipes it)
    const urlShareToken = urlParams.get('share');
    if (urlShareToken) {
        window.pendingShareToken = urlShareToken;
        console.log('Detected URL share token:', urlShareToken);
    }

    // Check for URL parameters 
    const urlPreview = urlParams.get('preview');

    // Check for hash fragment data (base64 encoded preview)
    const hashData = window.location.hash.startsWith('#data=')
        ? window.location.hash.substring(6)
        : null;

    if (urlMetricArrId && (urlRecordingId || urlPreview || hashData)) {
        if (typeof initializePDFjs === 'function') {
            initializePDFjs().catch(function (error) {
                console.error('Failed to preload PDF.js:', error);
            });
        }
        if (seoLandingConfig && typeof window.prefetchPdfForPart === 'function') {
            window.prefetchPdfForPart(
                seoLandingConfig.pieceId,
                seoLandingConfig.instrumentId,
                seoLandingConfig.editionLabel
            );
        }
        // Set global variables
        window.MW.player.metricArrId = urlMetricArrId;
        // If preview, we might not have a real recording ID, but we need something non-null
        window.MW.player.recordingId = urlRecordingId || 999999;

        // Get time parameter if present (for seeking)
        const urlStartTime = parseFloat(urlParams.get('t')) || 0;

        // Helper function to load preview with given data
        const loadPreviewData = (previewData) => {
            console.log("Preview data loaded:", previewData);

            fetchRecordings(
                urlMetricArrId,
                seoLandingConfig ? seoLandingConfig.pieceId : null,
                seoLandingConfig ? {
                    metric_arr_id: seoLandingConfig.metricArrId,
                    instrument_id: seoLandingConfig.instrumentId,
                    instrument_name: seoLandingConfig.instrumentName,
                    edition_label: seoLandingConfig.editionLabel
                } : null
            )
                .then(recordings => {
                    // Find a template. If recordingId provided, use that, else use first.
                    let templateRecording = null;
                    if (urlRecordingId) {
                        templateRecording = recordings.find(rec => rec.recording_id.toString() === urlRecordingId);
                    }
                    if (!templateRecording && recordings.length > 0) {
                        templateRecording = recordings[0];
                    }

                    if (templateRecording) {
                        // Clone it
                        const recordingFullData = JSON.parse(JSON.stringify(templateRecording));

                        // OVERRIDE DATA
                        // Keep the preview payload compatible with older generated links.
                        recordingFullData.times_arr_data = typeof previewData.times_arr_data === 'string'
                            ? previewData.times_arr_data
                            : JSON.stringify(previewData.times_arr_data);
                        recordingFullData.offset_js = previewData.offset;
                        if (previewData.youtube_id) {
                            recordingFullData.youtube_id = previewData.youtube_id;
                            option = { yubvid: previewData.youtube_id }; // Update options
                        }


                        // Store for editor access
                        window.MW.player.recordingData = recordingFullData;

                        // Store fix list globally because the hash is cleared by handleRecordingSelection
                        if (previewData.fix_list) {
                            window.previewFixList = previewData.fix_list;
                            console.log("Stored previewFixList:", window.previewFixList.length, "items");
                        }

                        console.log("Constructed Preview Data:", recordingFullData);

                        // Load it
                        if (urlStartTime > 0) {
                            window.urlStartTimeOverride = urlStartTime;
                        }

                        handleRecordingSelection(recordingFullData);
                        // Force UI indication
                        const indicator = document.createElement("div");
                        indicator.style.cssText = "position:fixed;top:10px;left:50%;transform:translateX(-50%);background:red;color:white;padding:5px 10px;z-index:10000;font-weight:bold;";
                        indicator.innerText = "PREVIEW MODE";
                        document.body.appendChild(indicator);
                    } else {
                        alert("No base recording found for this piece to use as template.");
                    }
                });
        };

        if (hashData) {
            // Decode base64 from hash fragment
            console.log("PREVIEW MODE DETECTED: data in URL hash");
            try {
                const jsonStr = decodeURIComponent(escape(atob(hashData)));
                const previewData = JSON.parse(jsonStr);
                loadPreviewData(previewData);
            } catch (err) {
                console.error("Failed to decode hash data:", err);
                alert("Failed to decode preview data from URL: " + err.message);
            }
        } else if (urlPreview) {
            console.log("PREVIEW MODE DETECTED: " + urlPreview);
            // Fetch the preview JSON file
            fetch(urlPreview)
                .then(res => res.json())
                .then(previewData => loadPreviewData(previewData))
                .catch(err => {
                    console.error("Failed to load preview file:", err);
                    alert("Failed to load preview file: " + err.message);
                });

        } else {
            // ORIGINAL LOGIC
            // Fetch recordings based on the Metric Arrangement ID
            fetchRecordings(
                urlMetricArrId,
                seoLandingConfig ? seoLandingConfig.pieceId : null,
                seoLandingConfig ? {
                    metric_arr_id: seoLandingConfig.metricArrId,
                    instrument_id: seoLandingConfig.instrumentId,
                    instrument_name: seoLandingConfig.instrumentName,
                    edition_label: seoLandingConfig.editionLabel
                } : null
            )
                .then(recordings => {
                    // Find the specific recording data from the list of recordings
                    const recordingFullData = recordings.find(rec => rec.recording_id.toString() === urlRecordingId);
                    if (recordingFullData) {

                        // Store URL start time globally so handleRecordingSelection can use it
                        if (urlStartTime > 0) {
                            window.urlStartTimeOverride = urlStartTime;
                            console.log('URL start time override set:', urlStartTime);
                        }

                        handleRecordingSelection(recordingFullData);

                    } else {
                        console.error('Recording not found with the provided ID:', urlRecordingId);
                    }
                })
                .catch(error => {
                    console.error('Error fetching recordings:', error);
                });
        }
    }

    //Add show-hide toggle listener
    $('#sidecontent-toggle h3').on('click', function () {
        $('.change-recording-wrapper').toggle();
        $('#first-controls').toggle();
        $(this).text($(this).text() === "[show]" ? "[hide]" : "[show]");
    });

    if (!document.getElementById('study-home')) fetchSearchByInstrument();
    resizeCanvasTrigger();

    // Preserve the old first-session drawer flag without opening the controls sheet.
    try {
        if (window.matchMedia("(max-width: 899px) and (orientation:portrait)").matches) {
            sessionStorage.setItem('mobileMenuSeen', 'true');
        }
    } catch (e) { }
});
