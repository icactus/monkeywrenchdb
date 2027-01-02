// Copyright (C) 2024 Isaac Trapkus

var SplitclickCoordinates = [];
var SplitclickY = 0;
var QisActive = false;
var MovementModeActive = false;
var NisActive = false;
var SisActive = false;
var tacetModeActive = false;
var YisActive = false;
var GeometryModeActive = false;
var DeleteStaffModeActive = false;
var staffAddInProgress = false;
var WisActive = false;
var splitInputPopup = null;
var splitInputState = null;
var splitSelectionBox = null;
var splitDragState = null;
var suppressNextSplitClick = false;
var ySelectionBox = null;
var yDragState = null;
var suppressNextYClick = false;
var divisiSplitInProgress = false;
var MarkDivisiModeActive = false;

let indicatorElement;
let notation;

function getActiveModeTooltipLabel() {
    if (MovementModeActive) return 'M';
    if (QisActive) return 'Q';
    if (NisActive) return 'E';
    if (WisActive) return 'W';
    if (SisActive) return 'S';
    if (tacetModeActive) return 'T';
    if (YisActive) return 'Y';
    if (GeometryModeActive) return '$';
    if (DeleteStaffModeActive) return 'X';
    if (MarkDivisiModeActive) return 'DIVISI';
    return '';
}

function refreshModeTooltip() {
    var tooltip = document.getElementById('tooltip');
    if (!tooltip) return;
    tooltip.innerHTML = getActiveModeTooltipLabel();
    document.getElementById('toggle-movement-starts')?.setAttribute('aria-pressed', String(MovementModeActive));
    document.querySelectorAll('#pdf-edit-toolbar [data-edit-mode]').forEach(function (button) {
        button.setAttribute('aria-pressed', String(button.dataset.editMode.toUpperCase() === getActiveModeTooltipLabel()));
    });
}

function getSystemHitBounds(pageNumber, systemIndex, csGroup, xJson) {
    if (window.SynpdfCorrectionTools && typeof SynpdfCorrectionTools.getSystemVerticalBounds === 'function') {
        var bounds = SynpdfCorrectionTools.getSystemVerticalBounds(pageNumber, systemIndex, xJson, csGroup);
        if (bounds) {
            return bounds;
        }
    }
    return {
        top: Math.min.apply(null, csGroup),
        bottom: Math.max.apply(null, csGroup)
    };
}

function clearExclusiveModeState() {
    MovementModeActive = false;
    QisActive = false;
    NisActive = false;
    SisActive = false;
    tacetModeActive = false;
    YisActive = false;
    GeometryModeActive = false;
    DeleteStaffModeActive = false;
    MarkDivisiModeActive = false;
    const divisiStatus = document.getElementById('training-divisi-status');
    if (divisiStatus) divisiStatus.hidden = true;
    WisActive = false;
    startPoint = null;
    endPoint = null;
    exactBoundariesMode = false;
    hideSplitSelectionBox();
    hideYSelectionBox();
    cancelPendingSplitInput();
    splitDragState = null;
    yDragState = null;

    if (indicatorElement) {
        indicatorElement.innerText = 'OFF';
        indicatorElement.classList.remove('active-indicator');
        indicatorElement.classList.add('inactive-indicator');
        indicatorElement.classList.remove('crosshair-cursor');
    }
    if (document && document.body) {
        document.body.style.cursor = 'default';
    }
    refreshModeTooltip();
}

async function fetchPartsForPiece(pieceId) {
    const url = `./get_parts.php?piece_id=${encodeURIComponent(pieceId)}`;
    const response = await fetch(url, { cache: 'no-store' });
    if (!response.ok) {
        const txt = await response.text();
        throw new Error(txt || `Failed to fetch parts (${response.status})`);
    }
    return response.json();
}

function populateEditModePartDropdown(parts, pieceId) {
    const sel = document.getElementById('sync-part');
    if (!sel) return;

    sel.innerHTML = '';
    sel.disabled = true;

    if (!Array.isArray(parts) || !parts.length) {
        const opt = document.createElement('option');
        opt.value = '';
        opt.textContent = 'No parts found';
        sel.appendChild(opt);
        return;
    }

    parts.forEach(function (part) {
        const opt = document.createElement('option');
        opt.value = String(part.part_id);
        opt.textContent = part.label;
        sel.appendChild(opt);
    });

    const key = `ys:lastPart:${pieceId}`;
    const last = localStorage.getItem(key);
    if (last && Array.from(sel.options).some(function (opt) { return opt.value === last; })) {
        sel.value = last;
    } else {
        sel.selectedIndex = 0;
    }
    sel.disabled = false;
    sel.addEventListener('change', function () {
        localStorage.setItem(key, sel.value);
    }, { once: true });
}

async function bootEditModeFromDb(pieceId, partId) {
    const url = `./get_metric_arr.php?piece_id=${encodeURIComponent(pieceId)}&part=${encodeURIComponent(partId)}`;
    const response = await fetch(url, { cache: 'no-store' });
    if (!response.ok) {
        const txt = await response.text();
        throw new Error(txt || `Failed to load metric_arr (${response.status})`);
    }
    const data = await response.json();
    const liveMetric = MetricStore.clone(data.metric_arr);

    window.pdf_file$$module$synpdf = '/pdfs/' + data.pdf_file;
    window.metric_arr$$module$synpdf = liveMetric;
    window.adv_settings$$module$synpdf = data.adv_settings || {};
    window.times_arr$$module$synpdf = undefined;
    window.offset_js$$module$synpdf = 0;
    window.scoreFnm$$module$synpdf = data.pdf_file.replace(/\.[^.]+$/, '');
    window.mlLoadedMetricContext = { pieceId: String(pieceId), partId: String(partId) };

    MetricStore.setGroundTruthMetricData(data.metric_arr, {
        pieceId: String(pieceId),
        partId: String(partId),
        pdfFile: data.pdf_file,
        editionLabel: data.edition_label || null,
        loadedAt: new Date().toISOString()
    });
    MetricStore.setMetricData(liveMetric, { clone: false });

    if (typeof window.msc_check_preload$$module$synpdf === 'function') {
        window.msc_check_preload$$module$synpdf();
    }
}

function exportCurrentMetricDataAsTd() {
    const loadedContext = window.mlLoadedMetricContext || null;
    const allPagesData = MetricStore.getMetricData();

    if (!allPagesData || allPagesData.length === 0) {
        alert('No metric data found in memory or localStorage. Please load a PDF and try again.');
        return;
    }

    const pieceId = loadedContext && loadedContext.pieceId
        ? loadedContext.pieceId
        : (document.querySelector('#addnewmetricform [name=piece_id]')?.value || (document.getElementById('piece_id1') ? document.getElementById('piece_id1').value : ''));
    const partId = loadedContext && loadedContext.partId
        ? loadedContext.partId
        : (document.querySelector('#addnewmetricform [name=instrument_id]')?.value || (document.getElementById('sync-part') ? document.getElementById('sync-part').value : ''));

    if (!pieceId || !partId) {
        alert('Please load a piece and part first.');
        return;
    }

    let exportData = MetricStore.clone(allPagesData);
    // Retain the coordinate width; detection can run at 2000px or another width.
    for (let i = 1; i < exportData.length; i++) {
        if (!exportData[i]) {
            exportData[i] = { cxs: [], bxs: [] };
        }
    }

    const jsonText = JSON.stringify(exportData, null, 0)
        .replace(/{"cs"/g, '\n{"cs"')
        .replace(/,\[/g, ',\n[')
        .replace(/,"bxs":\[/g, ',\n"bxs":[\n')
        .replace(/,{"cxs":/g, ',\n{"cxs":');
    const href = 'data:text/json;charset=utf-8,' + encodeURIComponent(jsonText);
    const link = document.createElement('a');
    link.setAttribute('href', href);
    link.setAttribute('download', `${pieceId}-${partId}-td.json`);
    document.body.appendChild(link);
    link.click();
    link.remove();
}

function activateExclusiveMode(mode) {
    clearExclusiveModeState();

    switch (mode) {
        case 'M':
            MovementModeActive = true;
            break;
        case 'q':
            QisActive = true;
            break;
        case 'e':
            NisActive = true;
            break;
        case 't':
            tacetModeActive = true;
            break;
        case 's':
            SisActive = true;
            break;
        case 'y':
            YisActive = true;
            break;
        case '$':
            GeometryModeActive = true;
            break;
        case 'x':
            DeleteStaffModeActive = true;
            break;
        case 'divisi':
            MarkDivisiModeActive = true;
            break;
        case 'w':
            WisActive = true;
            exactBoundariesMode = false;
            break;
        case 'W':
            WisActive = true;
            exactBoundariesMode = true;
            break;
        default:
            return;
    }

    if (indicatorElement) {
        indicatorElement.innerText = mode;
        indicatorElement.classList.remove('inactive-indicator');
        indicatorElement.classList.add('active-indicator');
        indicatorElement.classList.add('crosshair-cursor');
    }
    if (document && document.body) {
        document.body.style.cursor = 'crosshair';
    }
    refreshModeTooltip();
}

function toggleExclusiveMode(mode) {
    var isActive = false;
    switch (mode) {
        case 'M':
            isActive = MovementModeActive;
            break;
        case 'q':
            isActive = QisActive;
            break;
        case 'e':
            isActive = NisActive;
            break;
        case 't':
            isActive = tacetModeActive;
            break;
        case 's':
            isActive = SisActive;
            break;
        case 'y':
            isActive = YisActive;
            break;
        case '$':
            isActive = GeometryModeActive;
            break;
        case 'x':
            isActive = DeleteStaffModeActive;
            break;
        case 'divisi':
            isActive = MarkDivisiModeActive;
            break;
        case 'w':
        case 'W':
            isActive = WisActive && exactBoundariesMode === (mode === 'W');
            break;
    }

    if (isActive) {
        clearExclusiveModeState();
    } else {
        activateExclusiveMode(mode);
    }
}

// Convert viewport coordinates to the unchanged detection-pixel coordinates.
function getNotationPoint(event) {
    var rect = notation.getBoundingClientRect();
    var scale = typeof getPdfViewScale$$module$synpdf === 'function' ? getPdfViewScale$$module$synpdf() : 1;
    return {
        x: (event.clientX - rect.left + (notation.scrollLeft || 0)) / scale,
        y: (event.clientY - rect.top + (notation.scrollTop || 0)) / scale
    };
}

function bindPdfEditToolbar() {
    const toolbar = document.getElementById('pdf-edit-toolbar');
    if (!toolbar) return;
    var widthInput = document.getElementById('pdf-width-value');
    if (widthInput) widthInput.addEventListener('change', function () {
        setPdfDetectionWidth$$module$synpdf(widthInput.value);
    });
    toolbar.addEventListener('click', function (event) {
        const button = event.target.closest('button');
        if (!button || button.disabled) return;
        if (button.dataset.editMode) {
            if (!msc_wz$$module$synpdf || rendering$$module$synpdf) return;
            toggleExclusiveMode(button.dataset.editMode);
        } else {
            switch (button.id) {
                case 'toolbar-open-pdf':
                    document.getElementById('fknp').click();
                    break;
                case 'toolbar-prev-page':
                case 'toolbar-next-page':
                    if (!msc_wz$$module$synpdf || rendering$$module$synpdf) return;
                    keyDown$$module$synpdf({ key: button.id === 'toolbar-prev-page' ? 'PageUp' : 'PageDown' });
                    persistMetricData();
                    break;
                case 'pdf-width-decrease':
                case 'pdf-width-increase':
                    changePdfWidth$$module$synpdf(button.id === 'pdf-width-increase' ? 1 : -1);
                    break;
                case 'pdf-zoom-decrease':
                case 'pdf-zoom-increase':
                    changePdfViewZoom$$module$synpdf(button.id === 'pdf-zoom-increase' ? 1 : -1);
                    break;
                case 'barline-threshold-decrease':
                case 'barline-threshold-increase':
                    changeBarlineThreshold(button.id === 'barline-threshold-increase' ? 1 : -1);
                    break;
            }
        }
    });
}

document.addEventListener("DOMContentLoaded", function () {
    indicatorElement = document.getElementById('indicator');
    notation = document.getElementById('notation');
    SynpdfCorrectionTools.init({ notation: notation });
    ensureSplitInputPopup();
    ensureSplitSelectionBox();
    ensureYSelectionBox();
    bindPdfEditToolbar();
    document.getElementById('toggle-database-menus')?.addEventListener('click', () => $('#database-menus').toggle());
    document.getElementById('toggle-movement-starts')?.addEventListener('click', () => toggleExclusiveMode('M'));

    if (notation) {
        notation.addEventListener('mousedown', function handleSplitMouseDown(event) {
            if (!SisActive || event.button !== 0) {
                return;
            }

            cancelPendingSplitInput();
            const point = getNotationPoint(event);
            splitDragState = {
                startClientX: event.clientX,
                startClientY: event.clientY,
                startX: Math.round(point.x),
                startY: Math.round(point.y),
                active: false
            };
            document.addEventListener('mousemove', handleActiveSplitDragMove, true);
            document.addEventListener('mouseup', handleActiveSplitDragEnd, true);
        }, true);

        notation.addEventListener('mousedown', function handleYMouseDown(event) {
            if (!YisActive || divisiSplitInProgress || event.button !== 0 || event.ctrlKey) {
                return;
            }

            const point = getNotationPoint(event);
            yDragState = {
                startClientX: event.clientX,
                startClientY: event.clientY,
                startX: Math.round(point.x),
                startY: Math.round(point.y),
                active: false
            };
            document.addEventListener('mousemove', handleActiveYDragMove, true);
            document.addEventListener('mouseup', handleActiveYDragEnd, true);
        }, true);

        notation.addEventListener('click', function handleClick(event) {
            if (divisiSplitInProgress) return;
            if (tacetModeActive) {
                if (toggleTacetAtPoint(event)) clearExclusiveModeState();
                return;
            }
            if (MarkDivisiModeActive) {
                markStaffDivisiForTraining(event);
                return;
            }
            // Alt+Click: Mark/unmark barline as split continuation
            if (event.altKey && QisActive) {
                handleSplitMark(event);
                return;
            }
            if (handleSplit(event)) return;
            if (handleWCxs(event)) return;
            if (handleYCxs(event)) return;
            if (DeleteStaffModeActive) {
                handleDeleteStaffClick(event);
                return;
            }
            if (handleSCxs(event)) return;
            else if (!QisActive && !NisActive) return;
            if (addRemoveBxs$$module$synpdf(event, { logForCnn: NisActive })) return;
        });

        notation.addEventListener('mousemove', function (e) {
            var tooltip = document.getElementById('tooltip');
            if (tooltip) {
                tooltip.style.left = Math.max(0, e.clientX - 24) + 'px';
                tooltip.style.top = Math.max(0, e.clientY - 110) + 'px';
                refreshModeTooltip();
            }
        });
    }

    // Initialize Form Listeners
    const addNewComposerForm = document.getElementById('addnewcomposerform');
    if (addNewComposerForm) {
        addNewComposerForm.addEventListener('submit', function (event) {
            event.preventDefault();
            const formData = new FormData(this);
            formData.append('action', 'add_composer');
            fetch('./dispatcher.php', { method: 'POST', headers: window.mwCsrfToken ? { 'X-CSRF-Token': window.mwCsrfToken } : {}, body: formData })
                .then(response => response.json())
                .then(data => {
                    if (data.success) {
                        alert(data.message || 'Composer added successfully!');
                        const composerDropdowns = document.querySelectorAll('select[name="composer_id"], select[name="composers_list"]');
                        if (composerDropdowns.length > 0 && data.composers) {
                            composerDropdowns.forEach(dropdown => {
                                dropdown.innerHTML = '';
                                data.composers.forEach(composer => {
                                    const opt = document.createElement('option');
                                    opt.value = composer.id;
                                    opt.textContent = composer.name;
                                    dropdown.appendChild(opt);
                                });
                            });
                        }
                    } else {
                        alert('Error: ' + data.message);
                    }
                })
                .catch(error => { console.error('Error adding composer:', error); alert('An error occurred.'); });
        });
    }

    const addNewPieceForm = document.getElementById('addnewpieceform');
    if (addNewPieceForm) {
        addNewPieceForm.addEventListener('submit', function (event) {
            event.preventDefault();
            const formData = new FormData(this);
            formData.append('action', 'add_piece');
            fetch('./dispatcher.php', { method: 'POST', headers: window.mwCsrfToken ? { 'X-CSRF-Token': window.mwCsrfToken } : {}, body: formData })
                .then(response => response.json())
                .then(data => {
                    if (data.success) {
                        alert(data.message || 'Piece added successfully!');
                        if (data.pieces) {
                            const pieceDropdowns = document.querySelectorAll("select[name='piece_id']");
                            const sortedPieces = data.pieces.sort((a, b) => a.name.localeCompare(b.name));
                            pieceDropdowns.forEach(dropdown => {
                                dropdown.innerHTML = "";
                                sortedPieces.forEach(piece => {
                                    const option = document.createElement("option");
                                    option.value = piece.id;
                                    option.textContent = piece.name;
                                    dropdown.appendChild(option);
                                });
                            });
                        }
                    } else {
                        alert('Error: ' + data.message);
                    }
                })
                .catch(error => { console.error('Error adding piece:', error); alert('An error occurred.'); });
        });
    }

    const addNewMetricForm = document.getElementById("addnewmetricform");
    if (addNewMetricForm) {
        addNewMetricForm.addEventListener("submit", function (event) {
            event.preventDefault();
            const formData = new FormData(addNewMetricForm);
            formData.append('action', 'add_metric_arr');

            // Auto-use the currently loaded PDF as the SD version
            const loadedPdfFiles = document.getElementById('fknp')?.files;
            if (loadedPdfFiles && loadedPdfFiles[0]) {
                formData.set('file', loadedPdfFiles[0]);
                console.log('Using loaded PDF as SD version:', loadedPdfFiles[0].name);
            } else {
                console.warn('No PDF loaded - SD version will be missing');
            }

            // Auto-grab metric data from localStorage (same as 'j' key copies)
            const metricArray = MetricStore.getMetricData();
            const metricData = metricArray ? JSON.stringify(metricArray) : null;
            if (metricData) {
                const formattedData = formatCode(metricData);
                formData.set('metric_arr_data', formattedData);
                console.log('Using metric data from localStorage');
            } else {
                console.warn('No metric data in localStorage');
            }

            fetch("./dispatcher.php", { method: "POST", headers: window.mwCsrfToken ? { 'X-CSRF-Token': window.mwCsrfToken } : {}, body: formData })
                .then(response => response.text())
                .then(data => {
                    console.log(data);

                    // Check if response is JSON warning
                    try {
                        const jsonData = JSON.parse(data);
                        if (jsonData.warning) {
                            // Show confirmation dialog
                            const confirmed = confirm(jsonData.message + "\n\nExisting size: " + jsonData.existing_size + " bytes\nNew size: " + jsonData.new_size + " bytes\n\nClick OK to overwrite, or Cancel to abort.");
                            if (confirmed) {
                                // Resubmit with force_overwrite flag
                                formData.set('force_overwrite', 'true');
                                return fetch("./dispatcher.php", { method: "POST", headers: window.mwCsrfToken ? { 'X-CSRF-Token': window.mwCsrfToken } : {}, body: formData })
                                    .then(r => r.text())
                                    .then(d => {
                                        console.log(d);
                                        if (d.includes("The data has been updated.")) {
                                            alert("Saved successfully (overwrite confirmed)");
                                        } else {
                                            alert("Save failed: " + d);
                                        }
                                    });
                            } else {
                                alert("Save cancelled. Consider adding an edition label if this is a new manuscript.");
                            }
                            return;
                        }
                    } catch (e) {
                        // Not JSON, continue with normal handling
                    }

                    const isSuccess = data.includes("The data has been inserted.") || data.includes("The data has been updated.");
                    if (isSuccess) {
                        alert("Saved successfully");
                    } else {
                        alert("Save failed: " + data);
                    }
                })
                .catch(error => { console.error(error); alert("An error occurred during save."); });
        });
    }
});


// A TACET belongs to the printed span, independent of its playback count.
// Its midpoint uses the same coordinate space as restSplitXs, even if a
// virtual split happens to land exactly there.
function toggleTacetAtPoint(event) {
    const metrics = MetricStore.getMetricData();
    const pageNumber = Number(document.getElementById('pagenum').value);
    const page = metrics?.[pageNumber];
    if (!page?.cxs || !page.bxs) return false;
    const { x, y } = getNotationPoint(event);
    const index = findStaffAtPoint(page.cxs, x, y);
    const staff = page.cxs[index];
    const bars = page.bxs[index];
    if (!staff || !Array.isArray(bars)) return false;

    const virtual = new Set((staff.restSplitXs || []).map(Math.abs));
    const printed = bars.filter((bar, i) => !i || i === bars.length - 1 || bar < 0 || !virtual.has(bar));
    const end = printed.findIndex(bar => Math.abs(bar) > x);
    if (end <= 0) return false;
    const left = Math.abs(printed[end - 1]), right = Math.abs(printed[end]);
    if (x <= left) return false;
    const inside = px => px > left && px < right;
    const labels = staff.tacetXs || [];
    if (labels.some(inside)) {
        staff.tacetXs = labels.filter(px => !inside(px));
        if (!staff.tacetXs.length) delete staff.tacetXs;
    } else {
        staff.tacetXs = labels.concat((left + right) / 2);
        // Clear the old prediction only on first marking. Unmarking preserves timing.
        page.bxs[index] = bars.filter(bar => !(inside(bar) && virtual.has(bar)));
        if (staff.restSplitXs) {
            staff.restSplitXs = staff.restSplitXs.filter(px => !inside(Math.abs(px)));
            if (!staff.restSplitXs.length) delete staff.restSplitXs;
        }
        const before = bars.length !== page.bxs[index].length && metrics[1]?.partJumps &&
            typeof SynpdfPartJumps !== 'undefined' ? MetricStore.getMetricData() : null;
        if (before && (!SynpdfPartJumps.hasValidJumps || SynpdfPartJumps.hasValidJumps(before))) {
            try {
                SynpdfPartJumps.rebase(before, metrics);
            } catch (error) {
                alert(error.message);
                return false;
            }
        }
    }
    MetricStore.setMetricData(metrics, { clone: false });
    document.dispatchEvent(new CustomEvent('synpdf:part-jumps-changed'));
    requestRefresh({ preferLiveData: true });
    return true;
}

function handleSplit(event) {
    if (SisActive || (QisActive && event.shiftKey)) {
        if (suppressNextSplitClick) {
            suppressNextSplitClick = false;
            return true;
        }
        cancelPendingSplitInput();
        SplitclickCoordinates = [event.clientX];
        SplitclickY = event.clientY;

        SplitgenerateCoordinates([...SplitclickCoordinates], event);
        SplitclickCoordinates = [];
        return true;
    }
    return false;
}

function ensureSplitInputPopup() {
    if (splitInputPopup) {
        return splitInputPopup;
    }

    splitInputPopup = document.createElement('div');
    splitInputPopup.id = 'split-input-popup';
    splitInputPopup.style.position = 'fixed';
    splitInputPopup.style.display = 'none';
    splitInputPopup.style.zIndex = '3000';
    splitInputPopup.style.padding = '6px 8px';
    splitInputPopup.style.border = '1px solid #333';
    splitInputPopup.style.borderRadius = '4px';
    splitInputPopup.style.background = '#fff';
    splitInputPopup.style.color = '#111';
    splitInputPopup.style.fontFamily = 'monospace';
    splitInputPopup.style.fontSize = '14px';
    splitInputPopup.style.boxShadow = '0 2px 8px rgba(0,0,0,0.25)';
    splitInputPopup.style.pointerEvents = 'none';
    splitInputPopup.style.minWidth = '48px';
    splitInputPopup.style.textAlign = 'center';
    splitInputPopup.style.filter = 'invert(1)';
    document.body.appendChild(splitInputPopup);
    return splitInputPopup;
}

function ensureSplitSelectionBox() {
    if (splitSelectionBox) {
        return splitSelectionBox;
    }

    splitSelectionBox = document.createElement('div');
    splitSelectionBox.className = 'selector';
    splitSelectionBox.style.position = 'fixed';
    splitSelectionBox.style.display = 'none';
    splitSelectionBox.style.pointerEvents = 'none';
    splitSelectionBox.style.zIndex = '2500';
    document.body.appendChild(splitSelectionBox);
    return splitSelectionBox;
}

function hideSplitSelectionBox() {
    if (splitSelectionBox) {
        splitSelectionBox.style.display = 'none';
    }
}

function ensureYSelectionBox() {
    if (ySelectionBox) {
        return ySelectionBox;
    }

    ySelectionBox = document.createElement('div');
    ySelectionBox.className = 'selector';
    ySelectionBox.style.position = 'fixed';
    ySelectionBox.style.display = 'none';
    ySelectionBox.style.pointerEvents = 'none';
    ySelectionBox.style.zIndex = '2501';
    ySelectionBox.style.border = '1px solid #00aa00';
    ySelectionBox.style.backgroundColor = 'rgba(0, 255, 0, 0.18)';
    document.body.appendChild(ySelectionBox);
    return ySelectionBox;
}

function hideYSelectionBox() {
    if (ySelectionBox) {
        ySelectionBox.style.display = 'none';
    }
}

function updateYSelectionBox(event) {
    if (!yDragState) {
        return;
    }

    const left = Math.min(yDragState.startClientX, event.clientX);
    const top = Math.min(yDragState.startClientY, event.clientY);
    const width = Math.abs(event.clientX - yDragState.startClientX);
    const height = Math.abs(event.clientY - yDragState.startClientY);
    const box = ensureYSelectionBox();

    box.style.left = left + 'px';
    box.style.top = top + 'px';
    box.style.width = Math.max(1, width) + 'px';
    box.style.height = Math.max(1, height) + 'px';
    box.style.display = 'block';
}

function updateSplitSelectionBox(event) {
    if (!splitDragState) {
        return;
    }

    const left = Math.min(splitDragState.startClientX, event.clientX);
    const top = Math.min(splitDragState.startClientY, event.clientY);
    const width = Math.abs(event.clientX - splitDragState.startClientX);
    const height = Math.abs(event.clientY - splitDragState.startClientY);
    const box = ensureSplitSelectionBox();

    box.style.left = left + 'px';
    box.style.top = top + 'px';
    box.style.width = Math.max(1, width) + 'px';
    box.style.height = Math.max(1, height) + 'px';
    box.style.display = 'block';
}

function clearActiveSplitDragListeners() {
    document.removeEventListener('mousemove', handleActiveSplitDragMove, true);
    document.removeEventListener('mouseup', handleActiveSplitDragEnd, true);
}

function handleActiveSplitDragMove(event) {
    if (!splitDragState) {
        return;
    }

    const dragDx = event.clientX - splitDragState.startClientX;
    const dragDy = event.clientY - splitDragState.startClientY;
    if (!splitDragState.active && Math.hypot(dragDx, dragDy) >= 6) {
        splitDragState.active = true;
    }
    if (splitDragState.active) {
        updateSplitSelectionBox(event);
    }
}

function handleActiveSplitDragEnd(event) {
    if (!splitDragState) {
        clearActiveSplitDragListeners();
        return;
    }

    if (splitDragState.active) {
        event.preventDefault();
        removeBarlinesInSplitDrag(event);
        suppressNextSplitClick = true;
    }

    splitDragState = null;
    hideSplitSelectionBox();
    clearActiveSplitDragListeners();
}

function clearActiveYDragListeners() {
    document.removeEventListener('mousemove', handleActiveYDragMove, true);
    document.removeEventListener('mouseup', handleActiveYDragEnd, true);
}

function handleActiveYDragMove(event) {
    if (!yDragState) {
        return;
    }

    const dragDx = event.clientX - yDragState.startClientX;
    const dragDy = event.clientY - yDragState.startClientY;
    if (!yDragState.active && Math.hypot(dragDx, dragDy) >= 6) {
        yDragState.active = true;
    }
    if (yDragState.active) {
        updateYSelectionBox(event);
    }
}

function handleActiveYDragEnd(event) {
    if (!yDragState) {
        clearActiveYDragListeners();
        return;
    }

    if (yDragState.active) {
        event.preventDefault();
        mergeSystemsInYDrag(event);
        suppressNextYClick = true;
    }

    yDragState = null;
    hideYSelectionBox();
    clearActiveYDragListeners();
}

function removeBarlinesInSplitDrag(event) {
    if (!splitDragState || !notation) {
        return false;
    }

    let cxsBxsData = MetricStore.getMetricData();
    let pagenum = parseInt(document.getElementById('pagenum').value);
    if (!cxsBxsData || pagenum < 1 || pagenum >= cxsBxsData.length) {
        return false;
    }
    const beforePartJumps = typeof SynpdfPartJumps !== 'undefined' && cxsBxsData[1]?.partJumps &&
        (SynpdfPartJumps.hasValidJumps ? SynpdfPartJumps.hasValidJumps(cxsBxsData) : true)
        ? MetricStore.getMetricData() : null;

    const point = getNotationPoint(event);
    const endX = Math.round(point.x);
    const endY = Math.round(point.y);
    const minX = Math.min(splitDragState.startX, endX);
    const maxX = Math.max(splitDragState.startX, endX);
    const minY = Math.min(splitDragState.startY, endY);
    const maxY = Math.max(splitDragState.startY, endY);
    let removedAny = false;

    for (let j = 0; j < cxsBxsData[pagenum].cxs.length; j++) {
        let cs_group = cxsBxsData[pagenum].cxs[j].cs;
        let bxs_group = cxsBxsData[pagenum].bxs[j];
        if (!Array.isArray(bxs_group) || bxs_group.length === 0) {
            continue;
        }

        cxsBxsData[pagenum].bxs[j] = bxs_group.filter(function (barlineX) {
            const absX = Math.abs(barlineX);
            const system = cxsBxsData[pagenum].cxs[j];
            const cnn = window.SynpdfFullScoreCnn;
            const path = cnn?.getBarlinePath(system, absX, cxsBxsData[0]);
            if (path) {
                const xs = [minY, maxY].map(y => cnn.barlineXAtY(system, absX, y, cxsBxsData[0]));
                path.ys.forEach((y, i) => { if (y > minY && y < maxY) xs.push(path.xs[i]); });
                if (Math.max(...xs) < minX || Math.min(...xs) > maxX) return true;
            } else if (absX < minX || absX > maxX) return true;

            const hitBounds = getSystemHitBounds(pagenum, j, cs_group, absX);
            const intersectsY = !(hitBounds.bottom < minY || hitBounds.top > maxY);
            if (intersectsY) {
                removedAny = true;
                return false;
            }
            return true;
        });
        const staff = cxsBxsData[pagenum].cxs[j];
        if (staff.restSplitXs) {
            staff.restSplitXs = staff.restSplitXs.filter(x => cxsBxsData[pagenum].bxs[j].some(bar => Math.abs(bar) === x));
        }
    }

    if (removedAny) {
        if (beforePartJumps) {
            try {
                SynpdfPartJumps.rebase(beforePartJumps, cxsBxsData);
            } catch (error) {
                alert(error.message);
                return false;
            }
        }
        MetricStore.setMetricData(cxsBxsData, { clone: false });
        if (typeof document !== 'undefined' && typeof document.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
            document.dispatchEvent(new CustomEvent('synpdf:part-jumps-changed'));
        }
        requestRefresh();
    }

    return removedAny;
}

function showSplitInputPopup(clientX, clientY, value) {
    var popup = ensureSplitInputPopup();
    popup.textContent = value || '_';
    popup.style.left = (clientX + 12) + 'px';
    popup.style.top = (clientY + 12) + 'px';
    popup.style.display = 'block';
}

function updateSplitInputPopup() {
    if (!splitInputPopup || !splitInputState) {
        return;
    }
    splitInputPopup.textContent = splitInputState.value || '_';
}

function hideSplitInputPopup() {
    if (splitInputPopup) {
        splitInputPopup.style.display = 'none';
    }
}

function cancelPendingSplitInput() {
    splitInputState = null;
    hideSplitInputPopup();
}

function extractDigitKey(event) {
    if (event.code && event.code.indexOf('Digit') === 0 && event.code.length === 6) {
        return event.code.slice(5);
    }
    if (event.code && event.code.indexOf('Numpad') === 0 && event.code.length === 7) {
        return event.code.slice(6);
    }
    if (/^[0-9]$/.test(event.key)) {
        return event.key;
    }
    return null;
}

function applySplitCount(splitState, measureCount) {
    if (!splitState || !Number.isInteger(measureCount) || measureCount < 1) {
        alert('Invalid input for N');
        return false;
    }

    let cxsBxsData = MetricStore.getMetricData();
    if (!cxsBxsData || !cxsBxsData[splitState.pageNumber] || !cxsBxsData[splitState.pageNumber].bxs[splitState.systemIndex]) {
        alert('Metric data is not available for this split.');
        return false;
    }
    const beforePartJumps = typeof SynpdfPartJumps !== 'undefined' && cxsBxsData[1]?.partJumps &&
        (SynpdfPartJumps.hasValidJumps ? SynpdfPartJumps.hasValidJumps(cxsBxsData) : true)
        ? MetricStore.getMetricData() : null;

    const page = cxsBxsData[splitState.pageNumber];
    let bxs_group = page.bxs[splitState.systemIndex];
    const staff = page.cxs[splitState.systemIndex];
    const startPoint = splitState.startPoint;
    const endPoint = splitState.endPoint;
    let count = measureCount + 1;
    const step = (endPoint - startPoint) / (count - 1);

    for (let i = 1; i < count - 1; i++) {
        let coordinate = startPoint + i * step;
        coordinate = Math.round(coordinate * 10) / 10;
        if (!bxs_group.some(bar => Math.abs(bar) === Math.abs(coordinate))) {
            bxs_group.push(coordinate);
            (staff.restSplitXs ||= []).push(Math.abs(coordinate));
        }
    }

    bxs_group.sort((a, b) => Math.abs(a) - Math.abs(b));
    if (beforePartJumps) {
        try {
            SynpdfPartJumps.rebase(beforePartJumps, cxsBxsData);
        } catch (error) {
            alert(error.message);
            return false;
        }
    }
    MetricStore.setMetricData(cxsBxsData, { clone: false });
    if (typeof document !== 'undefined' && typeof document.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
        document.dispatchEvent(new CustomEvent('synpdf:part-jumps-changed'));
    }
    requestRefresh();
    return true;
}

function commitPendingSplitInput(rawValue) {
    if (!splitInputState) {
        return false;
    }

    const parsed = parseInt(rawValue, 10);
    const committed = applySplitCount(splitInputState, parsed);
    cancelPendingSplitInput();
    return committed;
}

function SplitgenerateCoordinates(clickCoords, clickEvent) {
    console.log(clickCoords);
    let cxsBxsData = MetricStore.getMetricData();
    let pagenum = parseInt(document.getElementById('pagenum').value);

    if (pagenum < 1 || pagenum >= cxsBxsData.length) {
        alert('Invalid page number');
        return;
    }

    let point = getNotationPoint({ clientX: clickCoords[0], clientY: SplitclickY });
    let x = Math.round(point.x);
    let y = Math.round(point.y);
    for (let j = 0; j < cxsBxsData[pagenum].cxs.length; j++) {
        let cs_group = cxsBxsData[pagenum].cxs[j].cs;
        let hitBounds = getSystemHitBounds(pagenum, j, cs_group, x);

        // Check if y falls within this range
        if (y >= hitBounds.top && y <= hitBounds.bottom) {
            let bxs_group = cxsBxsData[pagenum].bxs[j];
            let closestLeft = null;
            let closestRight = null;

            for (let i = 0; i < bxs_group.length; i++) {
                const boundary = Math.abs(bxs_group[i]);
                const edge = window.SynpdfFullScoreCnn?.barlineXAtY(cxsBxsData[pagenum].cxs[j], boundary, y, cxsBxsData[0]) ?? boundary;
                if (edge < x) {
                    closestLeft = boundary;
                } else if (edge > x) {
                    closestRight = boundary;
                    break;
                }
            }

            if (closestLeft === null || closestRight === null) {
                alert('Could not find two points to split between');
                return;
            }

            const startPoint = closestLeft;
            const endPoint = closestRight;
            console.log(startPoint, endPoint);

            splitInputState = {
                pageNumber: pagenum,
                systemIndex: j,
                startPoint: startPoint,
                endPoint: endPoint,
                value: ''
            };
            showSplitInputPopup(clickEvent.clientX, clickEvent.clientY, '');
            return;
        }
    }
}


// Alt+Click handler: Toggle barline as split measure continuation
// Marks BOTH: the clicked barline AND the first barline of the next staff
// This links both halves of a split measure so they share one detix/demix
function handleSplitMark(event) {
    let cxsBxsData = MetricStore.getMetricData();
    let pagenum = parseInt(document.getElementById('pagenum').value);

    if (pagenum < 1 || pagenum >= cxsBxsData.length) {
        console.error('Invalid page number for split mark');
        return;
    }
    const beforePartJumps = typeof SynpdfPartJumps !== 'undefined' && cxsBxsData?.[1]?.partJumps &&
        (SynpdfPartJumps.hasValidJumps ? SynpdfPartJumps.hasValidJumps(cxsBxsData) : true)
        ? MetricStore.getMetricData() : null;

    var point = getNotationPoint(event);
    var x = point.x;
    var y = Math.round(point.y);

    const edgeX = (j, bar) => window.SynpdfFullScoreCnn?.barlineXAtY(
        cxsBxsData[pagenum].cxs[j], bar, y, cxsBxsData[0]) ?? Math.abs(bar);
    let clickingWrappedBarline = false;
    for (let j = 0; j < cxsBxsData[pagenum].cxs.length; j++) {
        let hitBounds = getSystemHitBounds(pagenum, j, cxsBxsData[pagenum].cxs[j].cs, x);
        if (y >= hitBounds.top && y <= hitBounds.bottom) {
            if (cxsBxsData[pagenum].bxs[j].some(bar => bar < 0 && Math.abs(x - edgeX(j, bar)) <= 10)) {
                clickingWrappedBarline = true;
            }
            break;
        }
    }
    if (!clickingWrappedBarline && typeof window !== 'undefined' &&
        window.SynpdfPartJumpEditor?.handleAltClick?.({ xInNotation: x, yInNotation: y })) {
        return;
    }

    for (let j = 0; j < cxsBxsData[pagenum].cxs.length; j++) {
        let cs_group = cxsBxsData[pagenum].cxs[j].cs;
        let hitBounds = getSystemHitBounds(pagenum, j, cs_group, x);

        // Check if y falls within this staff
        if (y >= hitBounds.top && y <= hitBounds.bottom) {
            let bxs_group = cxsBxsData[pagenum].bxs[j];

            // Find nearest barline within 10px
            for (let i = 0; i < bxs_group.length; i++) {
                let barlineX = Math.abs(bxs_group[i]); // Handle already-negative values

                if (Math.abs(x - edgeX(j, barlineX)) <= 10) {
                    // Determine if we're marking or unmarking
                    const isMarking = bxs_group[i] >= 0;

                    // Toggle the clicked barline
                    if (isMarking) {
                        cxsBxsData[pagenum].bxs[j][i] = -Math.abs(bxs_group[i]);
                        console.log('Marked barline as split (first half):', barlineX);
                    } else {
                        cxsBxsData[pagenum].bxs[j][i] = Math.abs(bxs_group[i]);
                        console.log('Unmarked barline (first half):', barlineX);
                    }

                    // Also toggle the FIRST barline of the NEXT staff (second half of split)
                    const nextStaffIndex = j + 1;
                    if (nextStaffIndex < cxsBxsData[pagenum].bxs.length) {
                        // Next staff is on the same page
                        const nextBxs = cxsBxsData[pagenum].bxs[nextStaffIndex];
                        if (nextBxs && nextBxs.length > 0) {
                            if (isMarking) {
                                // Mark the first barline of next staff as negative
                                cxsBxsData[pagenum].bxs[nextStaffIndex][0] = -Math.abs(nextBxs[0]);
                                console.log('Marked first barline of next staff (second half):', Math.abs(nextBxs[0]));
                            } else {
                                // Unmark
                                cxsBxsData[pagenum].bxs[nextStaffIndex][0] = Math.abs(nextBxs[0]);
                                console.log('Unmarked first barline of next staff:', Math.abs(nextBxs[0]));
                            }
                            // Sort next staff's bxs
                            cxsBxsData[pagenum].bxs[nextStaffIndex].sort((a, b) => Math.abs(a) - Math.abs(b));
                        }
                    } else if (pagenum + 1 < cxsBxsData.length) {
                        // We're at the last staff of this page - check NEXT PAGE's first staff
                        const nextPageNum = pagenum + 1;
                        const nextPageBxs = cxsBxsData[nextPageNum].bxs;
                        if (nextPageBxs && nextPageBxs.length > 0 && nextPageBxs[0].length > 0) {
                            if (isMarking) {
                                // Mark the first barline of first staff on next page as negative
                                cxsBxsData[nextPageNum].bxs[0][0] = -Math.abs(nextPageBxs[0][0]);
                                console.log('Marked first barline of NEXT PAGE (cross-page split):', Math.abs(nextPageBxs[0][0]));
                            } else {
                                // Unmark
                                cxsBxsData[nextPageNum].bxs[0][0] = Math.abs(nextPageBxs[0][0]);
                                console.log('Unmarked first barline of NEXT PAGE:', Math.abs(nextPageBxs[0][0]));
                            }
                            // Sort next page's first staff's bxs
                            cxsBxsData[nextPageNum].bxs[0].sort((a, b) => Math.abs(a) - Math.abs(b));
                        }
                    } else {
                        console.warn('No next staff found - split marking incomplete (last page)');
                    }

                    // Re-sort current staff by ABSOLUTE value to maintain position
                    cxsBxsData[pagenum].bxs[j].sort((a, b) => Math.abs(a) - Math.abs(b));

                    if (beforePartJumps) {
                        try {
                            SynpdfPartJumps.rebase(beforePartJumps, cxsBxsData);
                        } catch (error) {
                            alert(error.message);
                            return;
                        }
                    }
                    MetricStore.setMetricData(cxsBxsData, { clone: false });
                    if (typeof document !== 'undefined' && typeof document.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
                        document.dispatchEvent(new CustomEvent('synpdf:part-jumps-changed'));
                    }
                    requestRefresh();
                    return;
                }
            }

            console.log('No barline found within 10px of click');
            return;
        }
    }
}


function toggleQActivity() {
    console.log(QisActive ? 'Q mode is OFF' : 'Q mode is ON');
    toggleExclusiveMode('q');
}

// function toggleSActivity() { ... } Removed

function toggleWActivity() {
    console.log(WisActive ? 'W mode is OFF' : 'W mode is ON (auto-adjust:' + !exactBoundariesMode + ')');
    toggleExclusiveMode(exactBoundariesMode ? 'W' : 'w');
}

//Makes sure deMetriek is only saving integers when using P
function roundValuesInArray(obj) {
    for (var k in obj) {
        if (k === 'reviewSignals' || k === 'reviewHardCases') continue;
        if (typeof obj[k] === 'object' && obj[k] !== null) {
            roundValuesInArray(obj[k]);
        } else if (typeof obj[k] === 'number') {
            obj[k] = Math.round(obj[k]);
        }
    }
}

function toggleNActivity() {
    console.log(NisActive ? 'E mode is OFF' : 'E mode is ON');
    toggleExclusiveMode('e');
}

function toggleSActivity() {
    console.log(SisActive ? 'S mode is OFF' : 'S mode is ON');
    toggleExclusiveMode('s');
}

function toggleYActivity() {
    console.log(YisActive ? 'Y mode is OFF' : 'Y mode is ON');
    toggleExclusiveMode('y');
}

function toggleGeometryModeActivity() {
    console.log(GeometryModeActive ? '$ mode is OFF' : '$ mode is ON');
    toggleExclusiveMode('$');
}

function getStoredMetricData() {
    return MetricStore.getStoredMetricData();
}

function persistMetricData(metricData) {
    const dataToPersist = metricData || deMetriek$$module$synpdf;

    if (!Array.isArray(dataToPersist) || dataToPersist.length === 0) {
        console.warn('Metric data is not ready to persist.');
        return false;
    }

    roundValuesInArray(dataToPersist);
    return MetricStore.setMetricData(dataToPersist, { clone: false });
}

function seedMetricStorageFromMemory() {
    if (!MetricStore.seedMetricDataFromMemory()) {
        console.warn('Unable to seed localStorage from live deMetriek state.');
        return false;
    }

    console.log('Seeded localStorage jsonString from live deMetriek state.');
    return true;
}

function getDisplayedPageNumber() {
    var pageInput = document.getElementById('pagenum');
    return pageInput ? parseInt(pageInput.value, 10) : opt$$module$synpdf.pagenum;
}

function isCanvasReadyForAnalysis(canvas) {
    return !!(canvas &&
        canvas.width > 1 &&
        canvas.height > 1);
}

function getCurrentPageImageData() {
    const canvas = getCurrentPageCanvas();
    if (!isCanvasReadyForAnalysis(canvas)) {
        return null;
    }

    const context = canvas.getContext('2d');
    if (!context) {
        return null;
    }

    return {
        pixelData: context.getImageData(0, 0, canvas.width, canvas.height).data,
        stride: canvas.width * 4,
        width: canvas.width
    };
}

function getCurrentPageCanvas() {
    const notationCanvases = document.querySelectorAll('#notation canvas');
    if (notationCanvases.length) {
        return notationCanvases[notationCanvases.length - 1];
    }

    const canvases = document.querySelectorAll('canvas');
    return canvases.length ? canvases[canvases.length - 1] : null;
}

function rebuildCurrentPageMetricData(pagenum, forceSingleStaves, restoreOnestf, useMultiBandStaffScan, scanOptions) {
    scanOptions = scanOptions || {};
    var imageSource = scanOptions.pageImageData || getCurrentPageCanvas();
    if (!imageSource || typeof countPix$$module$synpdf !== 'function') {
        return null;
    }

    var previousOnestf = opt$$module$synpdf.onestf;
    if (forceSingleStaves) {
        opt$$module$synpdf.onestf = 1;
    }

    try {
        var scanFunction = useMultiBandStaffScan && typeof scanPageMetrics$$module$synpdf === 'function'
            ? scanPageMetrics$$module$synpdf
            : countPix$$module$synpdf;
        var pageData = scanFunction === scanPageMetrics$$module$synpdf
            ? scanFunction(imageSource, parseInt(opt$$module$synpdf.seln), {
                analysis: scanOptions.pageAnalysis || imageSource.analysis,
                skipBarlines: !!scanOptions.skipBarlines
            })
            : scanFunction(imageSource, parseInt(opt$$module$synpdf.seln));
        if (!pageData || !pageData.cxs) {
            return null;
        }

        if (forceSingleStaves && useMultiBandStaffScan) {
            // These are fresh pixel measurements, not reviewed boundaries. The
            // legacy scan can omit a close final stroke; do not let its last
            // interior detection truncate the staff before CNN inference.
            pageData.bxs = pageData.cxs.map(function (system, index) {
                return normalizeDetectedSystemBarlines(system, pageData.bxs && pageData.bxs[index],
                    [system.xs.x1, system.xs.x2]);
            });
            const scoreName = typeof scoreFnm$$module$synpdf === 'string' ? scoreFnm$$module$synpdf : '';
            const pdfName = typeof pdfFnm$$module$synpdf === 'string' ? pdfFnm$$module$synpdf : '';
            const partExclusion = typeof window !== 'undefined' && window.SynpdfAutoBarlines?.exclusion;
            if (scanOptions.skipBarlines && imageSource.pixelData && partExclusion && !partExclusion(scoreName) && !partExclusion(pdfName)) {
                recoverStavesInGaps(pageData, imageSource);
            }
        }

        if (scanOptions.previewOnly) return pageData;
        const savedPartJumps = deMetriek$$module$synpdf[pagenum]?.partJumps;
        deMetriek$$module$synpdf[pagenum] = pageData.cxs.length ? pageData : { cxs: [], bxs: [] };
        if (savedPartJumps) deMetriek$$module$synpdf[pagenum].partJumps = savedPartJumps;
        if (!scanOptions.skipPersist) {
            MetricStore.setMetricData(deMetriek$$module$synpdf, { clone: false });
        }

        if (!scanOptions.skipBaseline && typeof SynpdfCorrectionTools !== 'undefined' && SynpdfCorrectionTools.snapshotV2BaselineForPage) {
            SynpdfCorrectionTools.snapshotV2BaselineForPage(pagenum, deMetriek$$module$synpdf[pagenum], [], []);
        }

        return deMetriek$$module$synpdf[pagenum];
    } finally {
        if (forceSingleStaves && restoreOnestf !== false) {
            opt$$module$synpdf.onestf = previousOnestf;
        }
    }
}

var barlineModelPreparation = null;
var barlineModelPrepared = false;
var barlineModelPreparedMode = null;

function resetBarlineModelPreparation() {
    barlineModelPreparation = null;
    barlineModelPrepared = false;
    barlineModelPreparedMode = null;
}

// Paint progress in visible tabs, but never make scanning wait for a hidden
// tab's animation frames. A posted task also avoids per-staff timer throttling.
function yieldBarlineDetection() {
    return new Promise(function (resolve) {
        var resumed = false, frame;
        function resume() {
            if (resumed) return;
            resumed = true;
            document.removeEventListener?.('visibilitychange', visibilityChanged);
            if (frame !== undefined && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame);
            if (typeof MessageChannel === 'function') {
                var channel = new MessageChannel();
                channel.port1.onmessage = function () {
                    channel.port1.close(); channel.port2.close();
                    resolve();
                };
                channel.port2.postMessage(null);
            } else setTimeout(resolve, 0);
        }
        function visibilityChanged() { if (document.hidden) resume(); }
        document.addEventListener?.('visibilitychange', visibilityChanged);
        if (document.hidden || typeof requestAnimationFrame !== 'function') resume();
        else frame = requestAnimationFrame(resume);
    });
}


async function prepareBarlineDetectionModel(runMode) {
    var targetMode = runMode === 'full_score' ? 'full_score' : 'cnn_only';
    if (barlineModelPrepared && (!barlineModelPreparedMode || barlineModelPreparedMode === targetMode)) return;
    if (barlineModelPrepared && barlineModelPreparedMode !== targetMode) {
        barlineModelPrepared = false;
        barlineModelPreparation = null;
        barlineModelPreparedMode = null;
    }
    var hasFullScore = typeof SynpdfFullScoreCnn !== 'undefined' && SynpdfFullScoreCnn &&
        typeof SynpdfFullScoreCnn.loadAsync === 'function' &&
        SynpdfFullScoreCnn.isAvailable && SynpdfFullScoreCnn.isAvailable();
    var hasFcn = typeof BarlineFcnCNN !== 'undefined' && BarlineFcnCNN &&
        typeof BarlineFcnCNN.isOnnxConfigured === 'function' && BarlineFcnCNN.isOnnxConfigured() &&
        typeof BarlineFcnCNN.loadAsync === 'function';
    var hasPatchCnn = typeof BarlinePatchCNN !== 'undefined' && BarlinePatchCNN &&
        typeof BarlinePatchCNN.loadAsync === 'function' &&
        (typeof BarlinePatchCNN.isOnnxConfigured !== 'function' || BarlinePatchCNN.isOnnxConfigured());
    if (targetMode === 'full_score') {
        if (!hasFullScore) return;
    } else if (!hasFcn && !hasPatchCnn) {
        return;
    }
    const loading = typeof SynpdfPdfLoading !== 'undefined' ? SynpdfPdfLoading : null;
    if (loading) loading.show('model', 'Loading CNN model…', 'The first run downloads the model and prepares the detector. This can take a little longer.');
    try {
        if (!barlineModelPreparation) {
            // Paint the model-loading message before downloading and initializing.
            barlineModelPreparation = yieldBarlineDetection().then(function () {
                if (targetMode === 'full_score') {
                    return SynpdfFullScoreCnn.loadAsync();
                }
                var tasks = [hasFcn ? BarlineFcnCNN.loadAsync() : BarlinePatchCNN.loadAsync()];
                if (typeof SynpdfMultimeasureRestDetect !== 'undefined' &&
                    typeof SynpdfMultimeasureRestDetect.loadAsync === 'function' &&
                    SynpdfMultimeasureRestDetect.isAvailable && SynpdfMultimeasureRestDetect.isAvailable()) {
                    tasks.push(SynpdfMultimeasureRestDetect.loadAsync().catch(function () {}));
                }
                if (typeof SynpdfDivisiCnn !== 'undefined' &&
                    typeof SynpdfDivisiCnn.loadAsync === 'function' &&
                    SynpdfDivisiCnn.isAvailable && SynpdfDivisiCnn.isAvailable()) {
                    tasks.push(SynpdfDivisiCnn.loadAsync().catch(function () {}));
                }
                return Promise.all(tasks);
            }).then(function () {
                barlineModelPrepared = true;
                barlineModelPreparedMode = targetMode;
            });
        }
        await barlineModelPreparation;
    } catch (error) {
        barlineModelPreparation = null;
        barlineModelPreparedMode = null;
        throw error;
    } finally {
        if (loading) loading.hide('model');
    }
}

var barlineDetectionProgress = null;

function startBarlineDetectionProgress(totalPages) {
    barlineDetectionProgress = { totalPages: totalPages, completedPages: 0 };
    const panel = document.getElementById('barline-detection-progress');
    if (!panel) return;
    panel.hidden = false;
    panel.setAttribute('aria-busy', 'true');
    document.getElementById('barline-detection-meter').value = 0;
    document.getElementById('barline-detection-status').textContent = 'Starting barline detection…';
    if (typeof SynpdfPdfLoading !== 'undefined') SynpdfPdfLoading.show('detection', 'Detecting barlines and fitting geometry…');
}

async function updateBarlineDetectionProgress(pageNumber, completedSystems, totalSystems) {
    if (!barlineDetectionProgress) return;
    const progress = barlineDetectionProgress;
    const fraction = totalSystems ? completedSystems / totalSystems : 0;
    const percent = Math.min(100, Math.floor(100 * (progress.completedPages + fraction) / progress.totalPages));
    const status = document.getElementById('barline-detection-status');
    const meter = document.getElementById('barline-detection-meter');
    if (meter) meter.value = percent;
    if (status) {
        status.textContent = progress.totalPages > 1
            ? 'Page ' + pageNumber + ' of ' + progress.totalPages + ' · ' + percent + '%'
            : 'Page ' + pageNumber + ' · ' + percent + '%';
    }
    await yieldBarlineDetection();
}

function finishBarlineDetectionProgress(error) {
    const progress = barlineDetectionProgress;
    barlineDetectionProgress = null;
    if (!progress) return;
    const panel = document.getElementById('barline-detection-progress');
    const status = document.getElementById('barline-detection-status');
    const meter = document.getElementById('barline-detection-meter');
    if (panel) panel.setAttribute('aria-busy', 'false');
    if (meter && !error) meter.value = 100;
    if (status) status.textContent = error ? 'Barline detection stopped: ' + error :
        'Barline detection complete · ' + progress.totalPages + (progress.totalPages === 1 ? ' page' : ' pages');
    if (typeof SynpdfPdfLoading !== 'undefined') SynpdfPdfLoading.hide('detection');
}

function setBatchButtonState(isRunning, currentPage, lastPage, activeMode) {
    const batchButtons = [
        ['#run-cnn-all-btn', 'cnn', 'Detect barlines', 'Detecting barlines…'],
        ['#run-piano-all-btn', 'piano', 'Run Piano All Pages', 'Regrouping piano staves…'],
        ['#run-piano-geom-all-btn', 'piano_geom', 'Run Piano Geometry All Pages', 'Rebuilding piano staves…'],
        ['#run-fullscore-all-btn', 'fullscore', 'Run Full Score All Pages', 'Regrouping full score…']
    ];
    batchButtons.forEach(function (entry) {
        const button = $(entry[0]);
        const idleLabel = button.attr('data-idle-label') || entry[2];
        button.prop('disabled', isRunning).text(isRunning && activeMode === entry[1]
            ? entry[3] + ' ' + currentPage + '/' + lastPage
            : idleLabel);
    });
    $('#run-cnn-btn, #run-v2-btn, #run-geom-btn, #export-td-btn, #pdf-edit-toolbar button, #pdf-width-value, #addnewmetricform input[type=submit]').prop('disabled', isRunning);
    if (!isRunning && typeof window !== 'undefined') window.SynpdfExceptionReview?.refresh?.();
    const currentPageButton = $('#run-cnn-btn');
    currentPageButton.text(isRunning && activeMode === 'cnn_page' ? 'Detecting barlines…' :
        currentPageButton.attr('data-idle-label') || 'Detect barlines (current page)');
}

function runPageGeometryOnly(options) {
    options = options || {};
    if (typeof BarlineDetectV2 === 'undefined') {
        if (!options.suppressAlerts) alert("V2 Detection module is not loaded.");
        return false;
    }

    const pageImageData = getCurrentPageImageData();
    if (!pageImageData) {
        if (!options.suppressAlerts) alert("No page pixel data available from the current canvas. Please reload the page.");
        return false;
    }

    let pagenumElement = document.getElementById('pagenum');
    let pagenum = pagenumElement ? parseInt(pagenumElement.value) : opt$$module$synpdf.pagenum;

    if (typeof deMetriek$$module$synpdf === 'undefined' || !deMetriek$$module$synpdf || pagenum < 0 || pagenum >= deMetriek$$module$synpdf.length) {
        if (!options.suppressAlerts) alert('Invalid page number or deMetriek data missing.');
        return false;
    }

    let pageData = deMetriek$$module$synpdf[pagenum];
    if (!pageData || !pageData.cxs || pageData.cxs.length === 0) {
        if (!options.suppressAlerts) alert("No staff systems found on this page to fit geometry for.");
        return false;
    }

    let pixelData = pageImageData.pixelData;
    let stride = pageImageData.stride;
    let width = pageImageData.width;
    if (!pixelData || pixelData.length === 0) {
        if (!options.suppressAlerts) alert('Pixel data extraction failed. Please reload the page.');
        return false;
    }

    console.log("Running staff geometry fit on page " + pagenum + " for " + pageData.cxs.length + " systems...");
    pageData = fitPageSystemsWithStandardGeometry(pageData, pageImageData);
    deMetriek$$module$synpdf[pagenum] = pageData;

    if (!persistMetricData()) {
        if (!options.suppressAlerts) alert("Could not save updated staff geometry. Aborting refresh.");
        return false;
    }

    if (!options.suppressRefresh) {
        requestRefresh({ preferLiveData: true });
    }
    console.log("Staff geometry fit completed and saved.");
    return true;
}

function fitPageSystemsWithStandardGeometry(pageData, pageImageData, preserveRightEdge) {
    let pixelData = pageImageData.pixelData;
    let stride = pageImageData.stride;
    let width = pageImageData.width;

    const fittedSystems = JSON.parse(JSON.stringify(pageData.cxs));
    fittedSystems.forEach(function (system, index) {
        const printedRightEdge = system.xs?.x2;
        applyExistingBoundaryXs(system, pageData.bxs && pageData.bxs[index]);
        if (preserveRightEdge && Number.isFinite(printedRightEdge)) system.xs.x2 = Math.max(system.xs.x2, printedRightEdge);
    });

    const systemRenderGeometry = fittedSystems.map(function (system) {
        if (system.autoDivisi || system.autoFullScore) return null;
        if (!systemSupportsRenderGeometryFit(system)) return null;
        return BarlineDetectV2.buildRenderGeometry(system, pixelData, stride, width);
    });

    pageData.cxs = fittedSystems.map(function (system, index) {
        if (system.autoFullScore) return system;
        if (system.autoDivisi) {
            const staves = getDivisiSingleStaves(system, width);
            staves.forEach(function (staff) {
                const geometry = BarlineDetectV2.buildRenderGeometry(staff, pixelData, stride, width);
                if (geometry) applyRenderGeometryToSystem(staff, geometry, { expandSparse: true, fixedXs: staff.xs });
            });
            if (staves.length >= 2) {
                system.autoDivisi.staves = staves;
                system.autoDivisi.width = width;
                system.csl = [Math.min.apply(null, staves.map(s => (s.csl || s.cs)[0])),
                    Math.max.apply(null, staves.map(s => (s.csl || s.cs).slice(-1)[0]))];
                system.csr = [Math.min.apply(null, staves.map(s => (s.csr || s.cs)[0])),
                    Math.max.apply(null, staves.map(s => (s.csr || s.cs).slice(-1)[0]))];
                system.cs = system.csl.map((y, i) => (y + system.csr[i]) / 2);
            }
            return system;
        }
        if (!systemRenderGeometry[index]) return system;
        return applyRenderGeometryToSystem(system, systemRenderGeometry[index], {
            fixedXs: preserveRightEdge ? system.xs : getSystemBoundaryXs(system, pageData.bxs && pageData.bxs[index])
        });
    });

    return pageData;
}

function removeDuplicateFittedStaves(pageData, seeds, diagnostics) {
    function sameStaff(a, b, seedA, seedB) {
        if (a.autoDivisi || b.autoDivisi || a.autoFullScore || b.autoFullScore || !a.xs || !b.xs ||
            ![a.csl, a.csr, b.csl, b.csr].every(lines => Array.isArray(lines) && lines.length === 5)) return false;

        const left = Math.max(a.xs.x1, b.xs.x1), right = Math.min(a.xs.x2, b.xs.x2);
        const span = Math.max(a.xs.x2, b.xs.x2) - Math.min(a.xs.x1, b.xs.x1);
        if (right <= left || right - left < 0.9 * span) return false;

        const spacing = Math.min(a.cs[4] - a.cs[0], b.cs[4] - b.cs[0]) / 4;
        // Keep distinct staff seeds even if the fitter snaps them to the same ink.
        if (!(spacing > 0) || Math.abs(center(seedA) - center(seedB)) > 2 * spacing) return false;
        return [left, right].every(x => a.csl.every((_, line) =>
            Math.abs(lineAt(a, line, x) - lineAt(b, line, x)) <= spacing / 4));
    }
    function center(system) {
        return (system.cs[0] + system.cs[system.cs.length - 1]) / 2;
    }
    function lineAt(system, line, x) {
        const fraction = (x - system.xs.x1) / (system.xs.x2 - system.xs.x1);
        return system.csl[line] + fraction * (system.csr[line] - system.csl[line]);
    }

    const systems = pageData.cxs;
    const kept = [];
    systems.forEach(function (system, index) {
        const match = kept.findIndex(other => sameStaff(system, systems[other], seeds[index], seeds[other]));
        if (match < 0) {
            kept.push(index);
        } else {
            // Keep the barlines from the candidate whose seed needed less correction.
            const other = kept[match];
            if (Math.abs(center(system) - center(seeds[index])) < Math.abs(center(systems[other]) - center(seeds[other]))) {
                kept[match] = index;
            }
        }
    });
    if (kept.length === systems.length) return;
    const select = values => kept.map(index => values[index]);
    pageData.cxs = select(systems);
    pageData.bxs = select(pageData.bxs);
    if (pageData.quarterSources && pageData.quarterSources.length === systems.length) {
        pageData.quarterSources = select(pageData.quarterSources);
    }
    if (pageData.reviewSignals && pageData.reviewSignals.length === systems.length) {
        pageData.reviewSignals = select(pageData.reviewSignals);
    }
    if (diagnostics) diagnostics.splice(0, diagnostics.length, ...select(diagnostics));
}

function runPagePianoGeometryOnly(options) {
    options = options || {};

    const pageImageData = getCurrentPageImageData();
    if (!pageImageData) {
        if (!options.suppressAlerts) alert("No page pixel data available from the current canvas. Please reload the page.");
        return false;
    }

    let pagenumElement = document.getElementById('pagenum');
    let pagenum = pagenumElement ? parseInt(pagenumElement.value) : opt$$module$synpdf.pagenum;

    if (typeof deMetriek$$module$synpdf === 'undefined' || !deMetriek$$module$synpdf || pagenum < 0 || pagenum >= deMetriek$$module$synpdf.length) {
        if (!options.suppressAlerts) alert('Invalid page number or deMetriek data missing.');
        return false;
    }

    let pageData = rebuildCurrentPageMetricData(pagenum, true);
    if (!pageData || !pageData.cxs || pageData.cxs.length === 0) {
        if (!options.suppressAlerts) alert("Could not rebuild single-staff systems on this page.");
        return false;
    }

    pageData = fitPageSystemsWithStandardGeometry(pageData, pageImageData);
    normalizePageToPianoSystems(pageData, pageImageData);
    deMetriek$$module$synpdf[pagenum] = pageData;

    if (!persistMetricData()) {
        if (!options.suppressAlerts) alert("Could not save updated piano staff geometry.");
        return false;
    }

    if (!options.suppressRefresh) {
        requestRefresh({ preferLiveData: true });
    }

    return true;
}

function waitForRenderIdle(timeoutMs) {
    var hasTimeout = typeof timeoutMs === 'number' && isFinite(timeoutMs) && timeoutMs > 0;
    return new Promise(function (resolve, reject) {
        var startedAt = performance.now();
        function poll() {
            if (typeof rendering$$module$synpdf === 'undefined' || !rendering$$module$synpdf) {
                resolve();
                return;
            }
            if (hasTimeout && performance.now() - startedAt > timeoutMs) {
                reject(new Error('Timed out waiting for current render to finish'));
                return;
            }
            setTimeout(poll, 50);
        }
        poll();
    });
}

function waitForRenderedPage(targetPage, options) {
    options = options || {};
    var requireNewCanvas = !!options.requireNewCanvas;
    var sawRenderStart = !requireNewCanvas;
    var timeoutMs = typeof options.timeoutMs === 'number' && isFinite(options.timeoutMs) && options.timeoutMs > 0
        ? options.timeoutMs
        : null;
    return new Promise(function (resolve, reject) {
        var startedAt = performance.now();
        function poll() {
            if (options.isCurrent && !options.isCurrent()) {
                reject(new Error("The loaded PDF changed."));
                return;
            }
            var pageVal = getDisplayedPageNumber();
            var canvas = getCurrentPageCanvas();
            var imageData = isCanvasReadyForAnalysis(canvas)
                ? {
                    pixelData: canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data,
                    stride: canvas.width * 4,
                    width: canvas.width
                }
                : null;

            if (typeof rendering$$module$synpdf !== 'undefined' && rendering$$module$synpdf) {
                sawRenderStart = true;
                if (timeoutMs !== null && performance.now() - startedAt > timeoutMs) {
                    reject(new Error('Timed out waiting for page render'));
                    return;
                }
                setTimeout(poll, 50);
                return;
            }

            if (pageVal !== targetPage) {
                if (timeoutMs !== null && performance.now() - startedAt > timeoutMs) {
                    reject(new Error('Rendered page number did not update'));
                    return;
                }
                setTimeout(poll, 50);
                return;
            }

            if (requireNewCanvas) {
                if (!sawRenderStart) {
                    if (timeoutMs !== null && performance.now() - startedAt > timeoutMs) {
                        reject(new Error('Render did not start for target page'));
                        return;
                    }
                    setTimeout(poll, 50);
                    return;
                }
            }

            if (!imageData || !imageData.pixelData || !imageData.pixelData.length) {
                if (timeoutMs !== null && performance.now() - startedAt > timeoutMs) {
                    reject(new Error('Rendered page image data unavailable'));
                    return;
                }
                setTimeout(poll, 50);
                return;
            }

            setTimeout(resolve, 40);
        }
        poll();
    });
}

async function goToRenderedPage(targetPage, options) {
    options = options || {};
    await waitForRenderIdle();
    if (options.isCurrent && !options.isCurrent()) return;
    var previousPage = getDisplayedPageNumber();
    opt$$module$synpdf.pagenum = targetPage;
    if (typeof setPagenum$$module$synpdf === 'function') {
        setPagenum$$module$synpdf(previousPage);
    }
    await waitForRenderedPage(targetPage, {
        requireNewCanvas: !!options.forceRerender,
        isCurrent: options.isCurrent
    });
}

function setSingleStaffMode(isEnabled) {
    opt$$module$synpdf.onestf = isEnabled ? 1 : 0;
    var singleStaffInput = document.querySelector('#menu input#onestf');
    if (singleStaffInput) {
        singleStaffInput.checked = !!isEnabled;
    }
}

function normalizeDetectedSystemBarlines(system, detectedBarlines, existingBarlines, image) {
    const currentBarlines = Array.isArray(existingBarlines) ? existingBarlines.slice() : [];
    const leftBoundary = currentBarlines.length > 0 ? currentBarlines[0] : system.xs.x1;
    const rightBoundary = currentBarlines.length > 0 ? currentBarlines[currentBarlines.length - 1] : system.xs.x2;
    let leftAbs = Math.abs(leftBoundary);
    let rightAbs = Math.abs(rightBoundary);
    if (!Number.isFinite(leftAbs) || !Number.isFinite(rightAbs) || rightAbs <= leftAbs) return currentBarlines;
    // Only replace freshly inferred edges. Signed continuations and previously
    // shifted musical boundaries already encode a user decision.
    if (image && leftBoundary === system.xs.x1 &&
        typeof BarlineDetectV2 !== 'undefined' && typeof BarlineDetectV2.findLeftStaffStartBoundary === 'function') {
        const printedStart = BarlineDetectV2.findLeftStaffStartBoundary(system, image.pixelData, image.stride, image.width);
        if (printedStart > leftAbs && printedStart < rightAbs) leftAbs = printedStart;
    }
    if (image && rightBoundary === system.xs.x2 && Array.isArray(detectedBarlines) &&
        typeof BarlineDetectV2 !== 'undefined' && typeof BarlineDetectV2.findOpenStaffEndBoundary === 'function') {
        const printedEnd = BarlineDetectV2.findOpenStaffEndBoundary(system, detectedBarlines, image.pixelData, image.stride, image.width);
        if (printedEnd > leftAbs && printedEnd < rightAbs) rightAbs = printedEnd;
    }
    const staves = system.autoDivisi?.staves?.length ? system.autoDivisi.staves : [system];
    const gaps = [];
    staves.forEach(function (staff) {
        const lines = staff.csl?.length >= 5 ? staff.csl : staff.cs || [];
        if (lines.length === 2) gaps.push(Math.abs(lines[1] - lines[0]) / 4);
        else for (let i = 1; i < lines.length; i++) {
            const gap = lines[i] - lines[i - 1];
            if (Number.isFinite(gap) && gap > 0) gaps.push(gap);
        }
    });
    gaps.sort((a, b) => a - b);
    const spacing = gaps[Math.floor(gaps.length / 2)] || (rightAbs - leftAbs) * 0.01;
    // A detected stroke beside a structural boundary is the same endpoint,
    // not another measure. Scale the snap radius with the printed staff size.
    const boundaryTolerance = Math.max(1, Math.min(spacing * 0.5, (rightAbs - leftAbs) * 0.005));
    const byKey = new Map();

    function addBarline(value) {
        if (typeof value !== 'number' || !isFinite(value)) {
            return;
        }

        value = Math.abs(value);
        if (value <= leftAbs + boundaryTolerance || value >= rightAbs - boundaryTolerance) return;
        const rounded = Math.round(value);
        if (!byKey.has(rounded)) {
            byKey.set(rounded, value);
        }
    }

    if (Array.isArray(detectedBarlines)) {
        detectedBarlines.forEach(addBarline);
    }
    const normalized = [leftAbs, ...Array.from(byKey.values()).sort(function (a, b) {
        return a - b;
    }), rightAbs];

    if (leftBoundary < 0) {
        normalized[0] = -Math.abs(normalized[0]);
    }
    if (rightBoundary < 0) {
        normalized[normalized.length - 1] = -Math.abs(normalized[normalized.length - 1]);
    }

    return normalized;
}

function buildSystemReviewSignals(system, finalBarlines, diagnostics, options) {
    options = options || {};
    var threshold = Number.isFinite(options.threshold) ? options.threshold : 0.534;
    var bars = Array.isArray(finalBarlines) ? finalBarlines : [];
    var leftAbs = bars.length > 0 ? Math.abs(bars[0]) : Math.abs(system?.xs?.x1 || 0);
    var rightAbs = bars.length > 1 ? Math.abs(bars[bars.length - 1]) : Math.abs(system?.xs?.x2 || 0);
    var internal = bars.length > 2 ? bars.slice(1, -1).map(Math.abs) : [];
    var spatiumSource = (system && system.autoDivisi && Array.isArray(system.autoDivisi.staves) && system.autoDivisi.staves.length >= 2)
        ? system.autoDivisi.staves[system.autoDivisi.hasCue ? 1 : 0]
        : system;
    var spatium = (system && system.autoFullScore && Number.isFinite(system.autoFullScore.sp) && system.autoFullScore.sp > 0)
        ? system.autoFullScore.sp
        : (typeof getSystemEstimatedSpatium === 'function' ? getSystemEstimatedSpatium(spatiumSource) : 0);
    if (!Number.isFinite(spatium) || spatium <= 0) {
        var lines = system?.csl?.length >= 5 ? system.csl : (system?.cs || []);
        spatium = lines.length >= 2 ? Math.abs(lines[lines.length - 1] - lines[0]) / Math.max(1, lines.length - 1) : 7;
    }
    var minGap = Math.max(3, 3 * spatium);
    var boundaryTol = Math.max(2, Math.min(spatium * 0.6, (rightAbs - leftAbs) * 0.008));
    var matchTol = Math.max(3, 0.5 * spatium);
    var nmsMinDx = Math.max(4, 0.6 * spatium);
    var round1 = function (v) { return Math.round(v * 10) / 10; };
    var round4 = function (v) { return Math.round(v * 10000) / 10000; };
    var diagList = Array.isArray(diagnostics) ? diagnostics.filter(function (d) {
        return d && Number.isFinite(d.x) && Number.isFinite(d.cnnScore) &&
            d.x > leftAbs + boundaryTol && d.x < rightAbs - boundaryTol;
    }) : [];

    var accepted = [];
    var acceptedDiagByFx = new Map();
    for (var i = 0; i < internal.length; i++) {
        var fx = internal[i];
        var best = null, bestDist = Infinity;
        for (var j = 0; j < diagList.length; j++) {
            var dist = Math.abs(diagList[j].x - fx);
            if (dist < bestDist) {
                bestDist = dist;
                best = diagList[j];
            }
        }
        if (best && bestDist <= matchTol) {
            acceptedDiagByFx.set(fx, best);
            var accEntry = { x: round1(fx), s: round4(best.cnnScore) };
            var rawCont = best.features && Number.isFinite(best.features.strokeContinuity)
                ? best.features.strokeContinuity
                : null;
            if (rawCont !== null && rawCont < 0.75) {
                accEntry.c = round4(rawCont);
            }
            accepted.push(accEntry);
        }
    }

    var rawRejected = diagList.filter(function (d) {
        if (d.cnnScore >= threshold || d.cnnScore < 0.02) return false;
        if (d.x <= leftAbs + minGap || d.x >= rightAbs - minGap) return false;
        for (var k = 0; k < internal.length; k++) {
            if (Math.abs(d.x - internal[k]) < minGap) return false;
        }
        return true;
    }).sort(function (a, b) { return a.x - b.x; });

    var rejected = [];
    var cluster = [];
    function flushRejected() {
        if (!cluster.length) return;
        var winner = cluster[0];
        for (var c = 1; c < cluster.length; c++) {
            if (cluster[c].cnnScore > winner.cnnScore) winner = cluster[c];
        }
        rejected.push({ x: round1(winner.x), s: round4(winner.cnnScore) });
        cluster = [];
    }
    for (var r = 0; r < rawRejected.length; r++) {
        if (!cluster.length || rawRejected[r].x - cluster[cluster.length - 1].x >= minGap) {
            flushRejected();
            cluster.push(rawRejected[r]);
        } else {
            cluster.push(rawRejected[r]);
        }
    }
    flushRejected();

    var nmsConflicts = [];
    var nmsByWinner = new Map();
    for (var n = 0; n < diagList.length; n++) {
        var cand = diagList[n];
        if (cand.filteredOut === true) continue;
        if (cand.cnnScore < threshold) continue;
        if (cand.x <= leftAbs + minGap || cand.x >= rightAbs - minGap) continue;
        if (!internal.length) continue;
        var nearestFx = internal[0], nearestDist = Math.abs(cand.x - internal[0]);
        for (var m = 1; m < internal.length; m++) {
            var d = Math.abs(cand.x - internal[m]);
            if (d < nearestDist) {
                nearestDist = d;
                nearestFx = internal[m];
            }
        }
        if (nearestDist < nmsMinDx || nearestDist >= minGap + 6) continue;
        var winDiag = acceptedDiagByFx.get(nearestFx);
        var candStaffCov = Number.isFinite(cand.colStaffCov) ? cand.colStaffCov
            : (Number.isFinite(cand.staffCov) ? cand.staffCov : null);
        var candGapCov = Number.isFinite(cand.colGapCov) ? cand.colGapCov
            : (Number.isFinite(cand.gapCov) ? cand.gapCov : null);
        if (candStaffCov !== null && candStaffCov < 0.5) continue;
        if (candGapCov !== null && candGapCov <= 0) {
            var winGapCov = winDiag
                ? (Number.isFinite(winDiag.colGapCov) ? winDiag.colGapCov
                    : (Number.isFinite(winDiag.gapCov) ? winDiag.gapCov : null))
                : null;
            if ((winGapCov !== null && winGapCov > 0) || !(candStaffCov !== null && candStaffCov >= 0.75)) continue;
        }
        var winScore = winDiag && Number.isFinite(winDiag.cnnScore) ? winDiag.cnnScore : null;
        if (winScore !== null && winScore >= 0.98 &&
            !(cand.cnnScore >= 0.95 && nearestDist >= 1.5 * spatium)) {
            continue;
        }
        var prev = nmsByWinner.get(nearestFx);
        if (!prev || cand.cnnScore > prev.cnnScore) {
            nmsByWinner.set(nearestFx, cand);
        }
    }
    nmsByWinner.forEach(function (cand, winnerFx) {
        var winnerEntry = accepted.find(function (a) { return Math.abs(a.x - winnerFx) <= 1; });
        nmsConflicts.push({
            x: round1(cand.x),
            s: round4(cand.cnnScore),
            wx: round1(winnerFx),
            ws: winnerEntry ? winnerEntry.s : null
        });
    });
    nmsConflicts.sort(function (a, b) { return a.x - b.x; });

    var isDivisiCnn2 = !!(options.divisiCnn || (system && system.autoDivisi && system.autoDivisi.cnn === true && Array.isArray(system.autoDivisi.staves) && system.autoDivisi.staves.length === (system.autoDivisi.hasCue ? 3 : 2)));
    var isFullScoreCnn = !!(options.fullScoreCnn || (system && system.autoFullScore && system.autoFullScore.cnn === true));
    var sigOut = {
        t: round4(threshold),
        sp: Math.round(spatium * 100) / 100,
        gap: options.gapRecovered ? 1 : 0,
        trim: (options.trimmedEnd || (system && system.autoFullScore && system.autoFullScore.trimmedEnd)) ? 1 : 0,
        divisi: (!isDivisiCnn2 && !isFullScoreCnn && system && (system.autoDivisi || system.trainingDivisi)) ? 1 : 0,
        acc: accepted,
        rej: rejected,
        nms: nmsConflicts
    };
    if (Array.isArray(options.reviewCandidates)) {
        var possibleBars = [];
        options.reviewCandidates.forEach(function (candidate) {
            if (candidate.x <= leftAbs + minGap || candidate.x >= rightAbs - minGap ||
                internal.some(function (x) { return Math.abs(candidate.x - x) < minGap; }) ||
                rejected.some(function (entry) { return Math.abs(candidate.x - entry.x) < minGap; })) return;
            var last = possibleBars[possibleBars.length - 1];
            var hit = { x: round1(candidate.x), s: round4(candidate.s) };
            if (!last || hit.x - last.x >= minGap) possibleBars.push(hit);
            else if (hit.s > last.s) possibleBars[possibleBars.length - 1] = hit;
        });
        if (possibleBars.length) sigOut.possibleBars = possibleBars;
    }
    if (isDivisiCnn2) {
        sigOut.divisiCnn = 1;
        if (Number.isFinite(options.pairProb)) sigOut.pairProb = round4(options.pairProb);
    }
    if (isFullScoreCnn) {
        sigOut.fullScoreCnn = 1;
        if (Number.isFinite(options.systemConf)) sigOut.systemConf = round4(options.systemConf);
        else if (system && system.autoFullScore && Number.isFinite(system.autoFullScore.systemConf)) {
            sigOut.systemConf = round4(system.autoFullScore.systemConf);
        }
        if (options.uncertainReason) sigOut.uncertainReason = options.uncertainReason;
        else if (system && system.autoFullScore && system.autoFullScore.uncertainReason) {
            sigOut.uncertainReason = system.autoFullScore.uncertainReason;
        }
    }
    return sigOut;
}

function getSystemBoundaryXs(system, existingBarlines) {
    var fallbackXs = system && system.xs ? system.xs : { x1: 0, x2: 0 };
    if (Array.isArray(existingBarlines) && existingBarlines.length >= 2) {
        return {
            x1: Math.round(Math.abs(existingBarlines[0])),
            x2: Math.round(Math.abs(existingBarlines[existingBarlines.length - 1]))
        };
    }
    return {
        x1: Math.round(fallbackXs.x1 || 0),
        x2: Math.round(fallbackXs.x2 || 0)
    };
}

function applyExistingBoundaryXs(system, existingBarlines) {
    if (!system) return system;
    var fixedXs = getSystemBoundaryXs(system, existingBarlines);
    system.xs = {
        x1: fixedXs.x1,
        x2: fixedXs.x2
    };
    return system;
}

function applyRenderGeometryToSystem(system, renderGeometry, options) {
    options = options || {};
    if (!system || !renderGeometry || !renderGeometry.left || !renderGeometry.right) {
        return system;
    }

    const leftLines = Array.isArray(renderGeometry.left.lines) ? renderGeometry.left.lines.slice() : null;
    const rightLines = Array.isArray(renderGeometry.right.lines) ? renderGeometry.right.lines.slice() : null;
    if (!leftLines || !rightLines || leftLines.length < 2 || leftLines.length !== rightLines.length) {
        return system;
    }

    if (options.fixedXs && typeof options.fixedXs.x1 === 'number' && typeof options.fixedXs.x2 === 'number') {
        system.xs = {
            x1: Math.round(options.fixedXs.x1),
            x2: Math.round(options.fixedXs.x2)
        };
    } else if (renderGeometry.xs && typeof renderGeometry.xs.x1 === 'number' && typeof renderGeometry.xs.x2 === 'number') {
        system.xs = {
            x1: Math.round(renderGeometry.xs.x1),
            x2: Math.round(renderGeometry.xs.x2)
        };
    }

    var originalCs = Array.isArray(system.cs) ? system.cs.slice() : [];
    var sparseBoundsMode = originalCs.length === 2 && !options.expandSparse;

    if (sparseBoundsMode) {
        system.csl = [leftLines[0], leftLines[leftLines.length - 1]];
        system.csr = [rightLines[0], rightLines[rightLines.length - 1]];
        system.cs = [
            Math.round((system.csl[0] + system.csr[0]) / 2),
            Math.round((system.csl[1] + system.csr[1]) / 2)
        ];
        return system;
    }

    system.csl = leftLines;
    system.csr = rightLines;
    // The next fit uses cs as its seed, while drawing uses the edge lines.
    // Keep all three arrays consistent even when their lengths are unchanged.
    system.cs = leftLines.map(function (leftY, index) {
        return Math.round((leftY + rightLines[index]) / 2);
    });
    return system;
}

function systemSupportsRenderGeometryFit(system) {
    if (!system) return false;
    // The pixel fitter searches for one five-line staff. A score envelope is
    // not a sparse staff seed, and fitting it can move its edges into a neighbor.
    if (Array.isArray(system.cs)) {
        var lines = system.cs.slice().sort(function (a, b) { return a - b; });
        if (lines.length === 2 && lines[1] - lines[0] > 160) return false;
        if (lines.length > 5) {
            var gaps = lines.slice(1).map(function (y, i) { return y - lines[i]; });
            var sortedGaps = gaps.slice().sort(function (a, b) { return a - b; });
            var spacing = sortedGaps[Math.floor(sortedGaps.length / 2)];
            if (gaps.some(function (gap) { return gap > spacing * 2; })) return false;
        }
    }
    if (Array.isArray(system.cs) && system.cs.length >= 2) return true;
    if (Array.isArray(system.csl) && Array.isArray(system.csr) &&
        system.csl.length >= 2 && system.csl.length === system.csr.length) {
        return true;
    }
    return false;
}

function getSystemSortTop(system) {
    if (system && Array.isArray(system.csl) && system.csl.length) return system.csl[0];
    if (system && Array.isArray(system.csr) && system.csr.length) return system.csr[0];
    if (system && Array.isArray(system.cs) && system.cs.length) return system.cs[0];
    return 0;
}

function updateBarlineThresholdControl() {
    var value = Number(opt$$module$synpdf.mtdrmpl);
    var output = document.getElementById('barline-threshold-value');
    if (output) output.textContent = Number.isFinite(value) ? value.toFixed(2) : '—';
    var input = document.getElementById('mtdrmpl');
    if (input && Number.isFinite(value)) input.value = value;
}

function applyCurrentPageBarlineThreshold() {
    var button = document.getElementById('barline-threshold-increase');
    if (rendering$$module$synpdf || (button && button.disabled)) return false;
    var data = MetricStore.getMetricData();
    var pageNum = getDisplayedPageNumber();
    var page = data && data[pageNum];
    var image = getCurrentPageImageData();
    if (!page || !Array.isArray(page.cxs) || !page.cxs.length || !image) return false;

    var height = Math.floor(image.pixelData.length / image.stride);
    var sums = new Uint16Array(image.width * height);
    for (var i = 0; i < sums.length; i++) {
        var offset = i * 4;
        sums[i] = image.pixelData[offset] + image.pixelData[offset + 1] + image.pixelData[offset + 2];
    }
    var previousWhite = witArr$$module$synpdf;
    var previousSpatium = spatium$$module$synpdf;
    var barlines = [];
    try {
        page.cxs.forEach(function (system) {
            var top = Math.round(system.cs[0]);
            var bottom = Math.round(system.cs[system.cs.length - 1]);
            if (!Number.isFinite(top) || !Number.isFinite(bottom) || top < 0 || bottom >= height || bottom <= top) {
                throw new Error('Staff bounds are outside the current page.');
            }
            // Rebuild the image detector's brightness baseline for this existing
            // system; a prior scan's cache may belong to different staff groups.
            var white = 0;
            for (var x = 0; x < image.width; x++) {
                var total = 0;
                for (var y = top; y < bottom; y++) total += sums[y * image.width + x];
                white = Math.max(white, total / (3 * (bottom - top)));
            }
            witArr$$module$synpdf = [white * opt$$module$synpdf.zwgrens];
            // Sparse merged systems describe an envelope, not a single staff's
            // four spaces. Retain the last measured staff spacing for them.
            spatium$$module$synpdf = system.cs.length > 2 ? getSystemEstimatedSpatium(system) : previousSpatium;
            if (!Number.isFinite(spatium$$module$synpdf) || spatium$$module$synpdf <= 0) spatium$$module$synpdf = 8;
            var detected = findBarLines$$module$synpdf([system], image.stride, image.pixelData, { rgbSums: sums })[0];
            if (!Array.isArray(detected) || !detected.every(Number.isFinite)) throw new Error('Invalid barline result.');
            barlines.push(detected);
        });
    } catch (error) {
        console.error('Barline threshold update failed:', error);
        return false;
    } finally {
        witArr$$module$synpdf = previousWhite;
        spatium$$module$synpdf = previousSpatium;
    }
    if (data[1]?.partJumps) {
        try {
            SynpdfPartJumps.applyDetectedPages(data, [[pageNum, { ...page, bxs: barlines }]]);
        } catch (error) {
            alert(error.message);
            return false;
        }
    } else {
        page.bxs = barlines;
    }
    MetricStore.setMetricData(data, { clone: false });
    if (typeof SynpdfCorrectionTools !== 'undefined' && SynpdfCorrectionTools.updateAcceptedBarlinesForPage) {
        SynpdfCorrectionTools.updateAcceptedBarlinesForPage(pageNum, data[pageNum]);
    }
    // Repaint the existing staff geometry, without rescanning or undoing Y merges.
    pageNumChanged$$module$synpdf = 1;
    resizePdfSyn$$module$synpdf();
    return true;
}

function changeBarlineThreshold(direction) {
    var previous = Number(opt$$module$synpdf.mtdrmpl);
    if (!Number.isFinite(previous)) previous = 0.8;
    var next = Math.max(0, Math.min(1, Math.round((previous + direction * 0.01) * 100) / 100));
    if (next === previous) return false;
    opt$$module$synpdf.mtdrmpl = next;
    if (!applyCurrentPageBarlineThreshold()) {
        opt$$module$synpdf.mtdrmpl = previous;
        updateBarlineThresholdControl();
        return false;
    }
    updateBarlineThresholdControl();
    return true;
}

document.addEventListener('keydown', function (event) {
    if (isEditorKeyboardInput(event) || event.ctrlKey || event.metaKey || event.altKey) return;
    const synbox = document.querySelector('#synbox');
    if (synbox && synbox.checked) {
        return;
    }
    if (splitInputState) {
        const digit = extractDigitKey(event);
        if (event.key === 'Escape') {
            event.preventDefault();
            cancelPendingSplitInput();
            return;
        }
        if (event.key === 'Backspace') {
            event.preventDefault();
            if (splitInputState.value.length > 0) {
                splitInputState.value = splitInputState.value.slice(0, -1);
                updateSplitInputPopup();
            } else {
                cancelPendingSplitInput();
            }
            return;
        }
        if (digit !== null) {
            event.preventDefault();
            if (event.shiftKey) {
                splitInputState.value += digit;
                updateSplitInputPopup();
            } else {
                commitPendingSplitInput(digit);
            }
            return;
        }
        if (event.key === 'Enter' && splitInputState.value) {
            event.preventDefault();
            commitPendingSplitInput(splitInputState.value);
            return;
        }
    }
    switch (event.key) {
        case 'a':
            $("#menu input#advncd").click();
            break;
        case 'F':
            $("#menu input#eerst").click();
            break;
        case 'Y':
            $("#menu input#sysprf").click();
            break;
        case 'T':
            $("#menu input#onestf").click();
            break;
        case 'q':
            toggleQActivity();
            break;
        case 'e':
            toggleNActivity();
            break;
        case 't':
            if (!event.repeat) toggleExclusiveMode('t');
            break;
        case 's':
            toggleSActivity();
            break;
        case 'y':
            toggleYActivity();
            break;
        case '$':
            toggleGeometryModeActivity();
            break;
        case 'x':
        case 'X':
            toggleExclusiveMode('x');
            break;
        case 'S':
            saveTiming$$module$synpdf();
            break;
        case 'W':
            // Capital W: toggle exact boundaries mode (use clicked points, no staff line adjustment)
            if (!WisActive) {
                exactBoundariesMode = true;
                toggleWActivity();
                console.log('Exact boundaries mode ON');
            } else {
                // Clear points if already active
                startPoint = null;
                endPoint = null;
            }
            break;
        case 'w':
            // Lowercase w: toggle auto-adjust mode (detect staff lines near click points)
            if (!WisActive) {
                exactBoundariesMode = false;
                toggleWActivity();
                console.log('Auto-adjust mode ON');
            } else {
                toggleWActivity(); // Turn off
            }
            break;
        case 'D':
            keyDown$$module$synpdf({
                key: "PageUp"
            });
            // Auto-save metric data after page change (same as 'p' key)
            persistMetricData();
            break;
        case 'd':
            keyDown$$module$synpdf({
                key: "PageDown"
            });
            // Auto-save metric data after page change (same as 'p' key)
            persistMetricData();
            break;
        case 'o':
            resizePdfSyn$$module$synpdf();
            break;
        case 'p': // Puts current shaded measures into memory
            persistMetricData();
            break;

        case 'j':
            let metricData = MetricStore.getMetricData();
            let jsonCode = metricData ? JSON.stringify(metricData) : '';
            let formattedCode = formatCode(jsonCode);
            navigator.clipboard.writeText(formattedCode)
                .then(() => {
                    console.log("bxscxs copied to clipboard");
                    console.log(MetricStore.getMetricData());
                })
                .catch((error) => {
                    console.error('Failed to copy coordinates to clipboard:', error);
                });
            break;
        case '[':
            if (parseFloat(opt$$module$synpdf.drmpl) <= 0.1) {
                break;
            };
            opt$$module$synpdf.drmpl = ((Math.round(opt$$module$synpdf.drmpl * 10) - 1) / 10);
            resizePdfSyn$$module$synpdf();
            break;
        // Now, whenever you update opt$$module$synpdf.drmpl, it also updates the input field:
        case ']':
            if (parseFloat(opt$$module$synpdf.drmpl) >= 0.9) {
                break
            };
            opt$$module$synpdf.drmpl = ((Math.round(opt$$module$synpdf.drmpl * 10) + 1) / 10);
            resizePdfSyn$$module$synpdf();
            break;
        case ';':
            if (parseFloat(opt$$module$synpdf.drmpl2) <= 0) {
                break;
            };
            opt$$module$synpdf.drmpl2 = ((Math.round(opt$$module$synpdf.drmpl2 * 10) - 1) / 10);
            resizePdfSyn$$module$synpdf();
            break;
        // Now, whenever you update opt$$module$synpdf.drmpl, it also updates the input field:
        case '\'':
            if (parseFloat(opt$$module$synpdf.drmpl2) >= 2) {
                break
            };
            opt$$module$synpdf.drmpl2 = ((Math.round(opt$$module$synpdf.drmpl2 * 10) + 1) / 10);
            resizePdfSyn$$module$synpdf();
            break;
        case '.':
            event.preventDefault();
            changeBarlineThreshold(-1);
            break;
        case '/':
            event.preventDefault();
            changeBarlineThreshold(1);
            break;
        case '\\':
            if (opt$$module$synpdf.eerst === 1) {
                opt$$module$synpdf.eerst = 0;
            }
            else {
                opt$$module$synpdf.eerst = 1;
            }
            resizePdfSyn$$module$synpdf();
            break;
        case 'M':
            event.preventDefault();
            if (!event.repeat) toggleExclusiveMode('M');
            break;
        case 'B':
            if (!event.repeat) $('#database-menus').toggle();
            break;
    }
});



function copyToClipboard(text) {
    navigator.clipboard.writeText(text).then(function () {
        console.log('Copying to clipboard was successful!');
    }, function (err) {
        console.error('Could not copy text: ', err);
    });
}

function addRemoveBxs$$module$synpdf(event, options) {
    options = options || {};
    const shouldLogForCnn = !!options.logForCnn;
    // Retrieve and parse data from local storage
    let cxsBxsData = MetricStore.getMetricData();

    // Validate the page number
    let pagenum = parseInt(document.getElementById('pagenum').value);
    if (pagenum < 1 || pagenum >= cxsBxsData.length) {
        alert('Invalid page number');
        return;
    }
    const beforePartJumps = typeof SynpdfPartJumps !== 'undefined' && cxsBxsData?.[1]?.partJumps &&
        (SynpdfPartJumps.hasValidJumps ? SynpdfPartJumps.hasValidJumps(cxsBxsData) : true)
        ? MetricStore.getMetricData() : null;

    // Calculate x and y coordinates of the click event relative to the 'notation' element
    var point = getNotationPoint(event);
    var x = point.x;
    var y = Math.round(point.y);

    for (let j = 0; j < cxsBxsData[pagenum].cxs.length; j++) {
        let cs_group = cxsBxsData[pagenum].cxs[j].cs;
        let hitBounds = getSystemHitBounds(pagenum, j, cs_group, x);

        // Check if y falls within this range
        if (y >= hitBounds.top && y <= hitBounds.bottom) {
            let isValueRemoved = false;
            let removedX = null;

            // Check each bxs value
            for (let i = 0; i < cxsBxsData[pagenum].bxs[j].length; i++) {
                const bar = cxsBxsData[pagenum].bxs[j][i];
                const edge = window.SynpdfFullScoreCnn?.barlineXAtY(cxsBxsData[pagenum].cxs[j], bar, y, cxsBxsData[0]) ?? bar;
                if (Math.abs(x - edge) <= 5) {
                    // Remove the value from the array
                    removedX = Math.abs(cxsBxsData[pagenum].bxs[j][i]);
                    cxsBxsData[pagenum].bxs[j].splice(i, 1);
                    isValueRemoved = true;
                    break;
                }
            }

            // If no value was removed, add a new value
            if (!isValueRemoved) {
                // Push the x coordinate to the corresponding bxs index
                cxsBxsData[pagenum].bxs[j].push(x);
                // Sort the 'bxs' group from low to high
                cxsBxsData[pagenum].bxs[j].sort((a, b) => Math.abs(a) - Math.abs(b));
            }
            if (beforePartJumps) {
                try {
                    SynpdfPartJumps.rebase(beforePartJumps, cxsBxsData);
                } catch (error) {
                    alert(error.message);
                    return false;
                }
            }
            if (!isValueRemoved) {
                if (typeof window !== 'undefined' && window.SynpdfExceptionReview &&
                    typeof window.SynpdfExceptionReview.recordHardCaseInMetrics === 'function') {
                    window.SynpdfExceptionReview.recordHardCaseInMetrics(cxsBxsData, pagenum, j, x, 1);
                }
                if (shouldLogForCnn) {
                    SynpdfCorrectionTools.recordBarlineCorrection({
                        pageNumber: pagenum,
                        systemIndex: j,
                        action: 'add',
                        xJson: x,
                        yJson: y
                    });
                }
            } else {
                const staff = cxsBxsData[pagenum].cxs[j];
                const wasRestSplit = staff.restSplitXs?.includes(removedX);
                if (wasRestSplit) staff.restSplitXs = staff.restSplitXs.filter(x => x !== removedX);
                if (!wasRestSplit && typeof window !== 'undefined' && window.SynpdfExceptionReview &&
                    typeof window.SynpdfExceptionReview.recordHardCaseInMetrics === 'function') {
                    window.SynpdfExceptionReview.recordHardCaseInMetrics(cxsBxsData, pagenum, j, removedX, 0);
                }
                if (shouldLogForCnn && !wasRestSplit) {
                    SynpdfCorrectionTools.recordBarlineCorrection({
                        pageNumber: pagenum,
                        systemIndex: j,
                        action: 'delete',
                        xJson: removedX,
                        yJson: y
                    });
                }
            }

            MetricStore.setMetricData(cxsBxsData, { clone: false });
            if (typeof document !== 'undefined' && typeof document.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
                document.dispatchEvent(new CustomEvent('synpdf:part-jumps-changed'));
            }
            SynpdfCorrectionTools.updateAcceptedBarlinesForPage(pagenum, cxsBxsData[pagenum]);
            //deMetriek$$module$synpdf = JSON.parse(localStorage.getItem('jsonString'));  /*this works but scrolls page on refresh*/
            //setPagenum$$module$synpdf(opt$$module$synpdf.pagenum);
            requestRefresh();
            return true;
        }
    }
    return false;
}

//format json to pretty
function formatCode(s) {
    return s
        .replace(/{"cs"/g, '\n{"cs"')
        .replace(/,\[/g, ',\n[')
        .replace(/,"bxs":\[/g, ',\n"bxs":[\n')
        .replace(/,{"cxs":/g, ',\n{"cxs":');
}







function handleWCxs(event) {
    if (WisActive) {
        editCxsGroups$$module$synpdf(event);
        return true;
    }
    return false;
}


let startPoint = null;
let endPoint = null;
let exactBoundariesMode = false; // true = use exact clicked points, false = auto-adjust to staff lines

function editCxsGroups$$module$synpdf(event) {
    var point = getNotationPoint(event);

    if (!startPoint) {
        startPoint = {
            x: point.x,
            y: Math.round(point.y),
        };
    } else {
        endPoint = {
            x: point.x,
            y: Math.round(point.y),
            shiftKey: event.shiftKey  // Track if shift was held for snapping
        };
        console.log(startPoint.y, endPoint.y, 'shift:', endPoint.shiftKey);
        let cxsBxsData = MetricStore.getMetricData() || [];

        let pagenum = parseInt(document.getElementById('pagenum').value);
        if (pagenum < 0 || pagenum >= cxsBxsData.length) {
            alert('Invalid page number');
            return;
        }
        const beforePartJumps = typeof SynpdfPartJumps !== 'undefined' && cxsBxsData?.[1]?.partJumps &&
            (SynpdfPartJumps.hasValidJumps ? SynpdfPartJumps.hasValidJumps(cxsBxsData) : true)
            ? MetricStore.getMetricData() : null;

        if (!cxsBxsData[pagenum].cxs) {
            cxsBxsData[pagenum].cxs = [];
        }
        if (!cxsBxsData[pagenum].bxs) {
            cxsBxsData[pagenum].bxs = [];
        }

        let overlappingGroupsIndexes = [];

        for (let j = 0; j < cxsBxsData[pagenum].cxs.length; j++) {
            let cs_group = cxsBxsData[pagenum].cxs[j].cs;
            let midX = Math.round((startPoint.x + endPoint.x) / 2);
            let hitBounds = getSystemHitBounds(pagenum, j, cs_group, midX);

            if (hitBounds.bottom >= startPoint.y && hitBounds.top <= endPoint.y) {
                overlappingGroupsIndexes.push(j);
            }
        }

        // Remove overlapping cxs and bxs groups
        for (let i = overlappingGroupsIndexes.length - 1; i >= 0; i--) {
            let index = overlappingGroupsIndexes[i];
            cxsBxsData[pagenum].cxs.splice(index, 1);
            cxsBxsData[pagenum].bxs.splice(index, 1);
        }

        // Auto-detect barlines for the new system
        var newBarlines = [];
        var optimizedCs = null;

        try {
            if (window.detectBarlinesInRect) {
                const modeInfo = exactBoundariesMode ? " (exact boundaries)" : " (auto-adjust)";
                console.log("Auto-detecting barlines for w-mode..." + modeInfo + (endPoint.shiftKey ? " (with snapping)" : ""));
                var res = window.detectBarlinesInRect(startPoint.y, endPoint.y, startPoint.x, endPoint.x, endPoint.shiftKey);

                // Handle new return format (Object) vs old (Array)
                if (res && res.barlines) {
                    newBarlines = res.barlines;
                    // Only use optimized CS if NOT in exact boundaries mode
                    if (!exactBoundariesMode) {
                        optimizedCs = res.cs;
                    }
                    console.log("Auto-detection finished. Found: " + newBarlines.length);
                    console.log("Optimized CS: " + (exactBoundariesMode ? "skipped (exact mode)" : JSON.stringify(optimizedCs)));
                } else if (Array.isArray(res)) {
                    newBarlines = res; // Fallback for safety
                }
            } else {
                console.log("window.detectBarlinesInRect not found.");
            }
        } catch (e) {
            console.error("Auto-detection failed:", e);
        }

        // In exact boundaries mode, always use raw click coordinates
        var finalCs = [startPoint.y, endPoint.y]; // Default: exact clicked points

        if (!exactBoundariesMode && optimizedCs && optimizedCs.length === 5) {
            finalCs = optimizedCs; // Use optimized staff line positions
        }

        cxsBxsData[pagenum].cxs.push({
            cs: finalCs,
            csl: finalCs.slice(),
            csr: finalCs.slice(),
            xs: { x1: startPoint.x, x2: endPoint.x }
        });

        // If detection returned lines, use them. Otherwise fallback to start/end.
        if (newBarlines && newBarlines.length > 0) {
            cxsBxsData[pagenum].bxs.push(newBarlines);
        } else {
            cxsBxsData[pagenum].bxs.push([startPoint.x, endPoint.x]);
        }

        let oldCxsOrder = [...cxsBxsData[pagenum].cxs];
        cxsBxsData[pagenum].cxs.sort((a, b) => getSystemSortTop(a) - getSystemSortTop(b));
        let newBxsOrder = [];
        for (let i = 0; i < cxsBxsData[pagenum].cxs.length; i++) {
            let oldIndex = oldCxsOrder.indexOf(cxsBxsData[pagenum].cxs[i]);
            newBxsOrder[i] = cxsBxsData[pagenum].bxs[oldIndex];
        }
        cxsBxsData[pagenum].bxs = newBxsOrder;

        if (beforePartJumps) {
            try {
                SynpdfPartJumps.rebase(beforePartJumps, cxsBxsData);
            } catch (error) {
                startPoint = null;
                endPoint = null;
                alert(error.message);
                return;
            }
        }
        MetricStore.setMetricData(cxsBxsData, { clone: false });
        if (typeof document !== 'undefined' && typeof document.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
            document.dispatchEvent(new CustomEvent('synpdf:part-jumps-changed'));
        }
        console.log("System saved to localStorage.");

        // Reset the start and end points
        startPoint = null;
        endPoint = null;

        // Auto-refresh execution
        requestRefresh();
    }
}

function requestRefresh(options) {
    options = options || {};

    setTimeout(function () {
        if (typeof disableScrollingCheck !== 'undefined') disableScrollingCheck = 1;
        if (typeof initialScrollTop !== 'undefined') initialScrollTop = window.scrollY;

        var element = document.getElementById('notation');
        if (element) {
            element.style.overflowY = 'visible';
            element.style.overflowX = 'visible';
        }

        // Reload data and refresh page, but do not wipe valid in-memory data with empty storage.
        const storedMetricData = getStoredMetricData();
        if (!options.preferLiveData && storedMetricData) {
            deMetriek$$module$synpdf = storedMetricData;
        } else if (!storedMetricData) {
            console.warn('Skipping metric reload because localStorage jsonString is empty or invalid.');
        }

        if (typeof setPagenum$$module$synpdf === 'function') {
            setPagenum$$module$synpdf(opt$$module$synpdf.pagenum);
        }

        SynpdfCorrectionTools.scheduleV2CandidateOverlayRender();
    }, 50);
}

function cloneSystemForGeometrySeed(system) {
    return JSON.parse(JSON.stringify(system));
}

function getSystemTopSeedY(system, xJson) {
    var bounds = getSystemHitBounds(
        parseInt(document.getElementById('pagenum').value),
        -1,
        Array.isArray(system.cs) ? system.cs : [],
        xJson
    );
    if (bounds && typeof bounds.top === 'number') {
        return bounds.top;
    }
    if (Array.isArray(system.csl) && system.csl.length) return system.csl[0];
    if (Array.isArray(system.cs) && system.cs.length) return system.cs[0];
    return null;
}

function shiftSystemSeedToTopLine(system, targetTopY, targetX) {
    var shifted = cloneSystemForGeometrySeed(system);
    var currentTopY = null;

    // Recover older fits that updated the edges but left their central seed stale.
    if (Array.isArray(shifted.csl) && Array.isArray(shifted.csr) &&
        shifted.csl.length >= 2 && shifted.csl.length === shifted.csr.length) {
        shifted.cs = shifted.csl.map(function (leftY, index) {
            return Math.round((leftY + shifted.csr[index]) / 2);
        });
    }
    if (Array.isArray(shifted.csl) && shifted.csl.length) {
        currentTopY = shifted.csl[0];
    } else if (Array.isArray(shifted.cs) && shifted.cs.length) {
        currentTopY = shifted.cs[0];
    }
    if (Number.isFinite(targetX)) {
        currentTopY = getSystemTopBottomAtX(shifted, targetX).top;
    }
    if (typeof currentTopY !== 'number' || !isFinite(currentTopY)) {
        return shifted;
    }

    var delta = Math.round(targetTopY - currentTopY);
    if (!delta) return shifted;

    if (Array.isArray(shifted.cs)) {
        shifted.cs = shifted.cs.map(function (y) { return Math.round(y + delta); });
    }
    if (Array.isArray(shifted.csl)) {
        shifted.csl = shifted.csl.map(function (y) { return Math.round(y + delta); });
    }
    if (Array.isArray(shifted.csr)) {
        shifted.csr = shifted.csr.map(function (y) { return Math.round(y + delta); });
    }

    return shifted;
}

function findNearestSystemIndexForPoint(pageData, pagenum, x, y) {
    var bestIndex = -1;
    var bestDistance = Infinity;
    for (let j = 0; j < pageData.cxs.length; j++) {
        // Diagnostic overlays can describe an older fit. Select from live geometry.
        let hitBounds = getSystemTopBottomAtX(pageData.cxs[j], x);
        if (y >= hitBounds.top && y <= hitBounds.bottom) {
            return j;
        }
        var dist = 0;
        if (y < hitBounds.top) dist = hitBounds.top - y;
        else if (y > hitBounds.bottom) dist = y - hitBounds.bottom;
        if (dist < bestDistance) {
            bestDistance = dist;
            bestIndex = j;
        }
    }
    return bestIndex;
}

function getRepresentativeSystemLines(system, side) {
    if (!system) return null;

    var source = null;
    if (side === 'left' && Array.isArray(system.csl) && system.csl.length >= 2) {
        source = system.csl.slice();
    } else if (side === 'right' && Array.isArray(system.csr) && system.csr.length >= 2) {
        source = system.csr.slice();
    } else if (Array.isArray(system.cs) && system.cs.length >= 2) {
        source = system.cs.slice();
    } else if (Array.isArray(system.csl) && system.csl.length >= 2) {
        source = system.csl.slice();
    } else if (Array.isArray(system.csr) && system.csr.length >= 2) {
        source = system.csr.slice();
    }

    if (!source) return null;
    source.sort(function (a, b) { return a - b; });
    if (source.length === 5) return source;
    if (source.length === 2) {
        var top = source[0];
        var bot = source[1];
        var sp = (bot - top) / 4;
        return [top, top + sp, top + 2 * sp, top + 3 * sp, bot].map(function (v) { return Math.round(v); });
    }
    if (source.length > 5) {
        return source.slice(0, 5);
    }
    return null;
}

function getSystemEnvelopeLines(system, side) {
    if (!system) return null;

    var source = null;
    if (side === 'left' && Array.isArray(system.csl) && system.csl.length >= 2) {
        source = system.csl.slice();
    } else if (side === 'right' && Array.isArray(system.csr) && system.csr.length >= 2) {
        source = system.csr.slice();
    } else if (Array.isArray(system.cs) && system.cs.length >= 2) {
        source = system.cs.slice();
    } else if (Array.isArray(system.csl) && system.csl.length >= 2) {
        source = system.csl.slice();
    } else if (Array.isArray(system.csr) && system.csr.length >= 2) {
        source = system.csr.slice();
    }

    if (!source) return null;
    source.sort(function (a, b) { return a - b; });
    if (source.length === 2) {
        var top = source[0];
        var bot = source[1];
        var sp = (bot - top) / 4;
        return [top, top + sp, top + 2 * sp, top + 3 * sp, bot].map(function (v) { return Math.round(v); });
    }
    return source;
}

function estimateSpatiumFromEnvelopeLines(lines) {
    if (!Array.isArray(lines) || lines.length < 2) return 8;
    var gaps = [];
    for (var i = 1; i < lines.length; i++) {
        var gap = lines[i] - lines[i - 1];
        if (isFinite(gap) && gap > 0) gaps.push(gap);
    }
    if (!gaps.length) return 8;
    gaps.sort(function (a, b) { return a - b; });
    if (gaps.length >= 6) {
        gaps = gaps.slice(0, gaps.length - 1);
    }
    var mid = Math.floor(gaps.length / 2);
    var median = gaps.length % 2 ? gaps[mid] : (gaps[mid - 1] + gaps[mid]) / 2;
    return Math.max(4, median);
}

function computeSubStaffIndexGroups(midLines) {
    if (!Array.isArray(midLines) || midLines.length < 2) return [];
    var sorted = midLines.slice().sort(function (a, b) { return a - b; });
    if (sorted.length <= 5) {
        return [{ start: 0, end: sorted.length - 1 }];
    }

    var gaps = [];
    for (var i = 0; i < sorted.length - 1; i++) {
        gaps.push(sorted[i + 1] - sorted[i]);
    }
    var sortedGaps = gaps.slice().sort(function (a, b) { return a - b; });
    var medianGap = sortedGaps[Math.floor(sortedGaps.length / 2)] || 8;
    var breakThreshold = medianGap * 2.0;

    var groups = [];
    var start = 0;
    for (var gi = 0; gi < gaps.length; gi++) {
        if (gaps[gi] > breakThreshold) {
            groups.push({ start: start, end: gi });
            start = gi + 1;
        }
    }
    groups.push({ start: start, end: sorted.length - 1 });
    return groups;
}

function getSortedSystemLineArrays(system) {
    if (!system) return null;
    var mid = Array.isArray(system.cs) ? system.cs.slice() : [];
    var left = Array.isArray(system.csl) && system.csl.length === mid.length ? system.csl.slice() : mid.slice();
    var right = Array.isArray(system.csr) && system.csr.length === mid.length ? system.csr.slice() : mid.slice();
    if (!mid.length || left.length !== mid.length || right.length !== mid.length) return null;

    var rows = mid.map(function (y, idx) {
        return { mid: y, left: left[idx], right: right[idx] };
    }).sort(function (a, b) { return a.mid - b.mid; });

    return {
        mid: rows.map(function (r) { return r.mid; }),
        left: rows.map(function (r) { return r.left; }),
        right: rows.map(function (r) { return r.right; })
    };
}

function expandSystemsToStaffItems(cxs, bxsGroups) {
    var items = [];
    if (!Array.isArray(cxs)) return items;

    for (var i = 0; i < cxs.length; i++) {
        var system = cxs[i];
        var lineArrays = getSortedSystemLineArrays(system);
        var existingBxs = Array.isArray(bxsGroups && bxsGroups[i]) ? bxsGroups[i].slice() : [];
        if (!lineArrays || lineArrays.mid.length < 2) {
            items.push({ system: cloneSystemForGeometrySeed(system), bxs: existingBxs });
            continue;
        }

        var groups = computeSubStaffIndexGroups(lineArrays.mid);
        if (!groups.length) {
            items.push({ system: cloneSystemForGeometrySeed(system), bxs: existingBxs });
            continue;
        }

        for (var g = 0; g < groups.length; g++) {
            var start = groups[g].start;
            var end = groups[g].end;
            items.push({
                system: {
                    cs: lineArrays.mid.slice(start, end + 1),
                    csl: lineArrays.left.slice(start, end + 1),
                    csr: lineArrays.right.slice(start, end + 1),
                    xs: {
                        x1: system.xs && typeof system.xs.x1 === 'number' ? Math.round(system.xs.x1) : 0,
                        x2: system.xs && typeof system.xs.x2 === 'number' ? Math.round(system.xs.x2) : 0
                    }
                },
                bxs: existingBxs.slice()
            });
        }
    }

    return items.sort(function (a, b) {
        return getSystemSortTop(a.system) - getSystemSortTop(b.system);
    });
}

function isDarkAtColumn(pageImageData, x, y, threshold) {
    var pixelData = pageImageData.pixelData;
    var stride = pageImageData.stride;
    var width = pageImageData.width;
    var col = Math.round(x);
    var row = Math.round(y);
    if (row < 0 || col < 0 || col >= width) return false;

    for (var driftX = -1; driftX <= 1; driftX++) {
        var cx = col + driftX;
        if (cx < 0 || cx >= width) continue;
        var idx = row * stride + cx * 4;
        if (idx < 0 || idx + 2 >= pixelData.length) continue;
        var brightness = (pixelData[idx] + pixelData[idx + 1] + pixelData[idx + 2]) / 3;
        if (brightness < threshold) return true;
    }
    return false;
}

function isDarkInVerticalBand(pageImageData, x, y, threshold, halfWidth, driftRadius) {
    var pixelData = pageImageData.pixelData;
    var stride = pageImageData.stride;
    var width = pageImageData.width;
    var row = Math.round(y);
    if (row < 0) return false;

    halfWidth = Math.max(0, Math.round(halfWidth || 0));
    driftRadius = Math.max(0, Math.round(driftRadius || 0));

    var dark = 0;
    var total = 0;
    for (var driftX = -driftRadius; driftX <= driftRadius; driftX++) {
        var centerX = Math.round(x + driftX);
        for (var bandX = -halfWidth; bandX <= halfWidth; bandX++) {
            var cx = centerX + bandX;
            if (cx < 0 || cx >= width) continue;
            var idx = row * stride + cx * 4;
            if (idx < 0 || idx + 2 >= pixelData.length) continue;
            total++;
            var brightness = (pixelData[idx] + pixelData[idx + 1] + pixelData[idx + 2]) / 3;
            if (brightness < threshold) dark++;
        }
    }
    if (!total) return false;
    return dark / total >= 0.26;
}

function averageColumnBrightness(pageImageData, x, y1, y2) {
    var pixelData = pageImageData.pixelData;
    var stride = pageImageData.stride;
    var width = pageImageData.width;
    var col = Math.round(x);
    if (col < 0 || col >= width) return 255;
    var top = Math.max(0, Math.round(y1));
    var bottom = Math.min(Math.floor(pixelData.length / stride) - 1, Math.round(y2));
    var sum = 0;
    var count = 0;
    for (var row = top; row <= bottom; row++) {
        var idx = row * stride + col * 4;
        if (idx < 0 || idx + 2 >= pixelData.length) continue;
        sum += (pixelData[idx] + pixelData[idx + 1] + pixelData[idx + 2]) / 3;
        count++;
    }
    return count ? sum / count : 255;
}

function detectFullScoreVerticalClusters(pageImageData, staffItems) {
    var width = pageImageData.width;
    var height = Math.floor(pageImageData.pixelData.length / pageImageData.stride);
    var dominantSp = staffItems.reduce(function (maxSp, item) {
        return Math.max(maxSp, getSystemEstimatedSpatium(item.system));
    }, 8);
    var threshold = 170;
    var maxHole = Math.max(2, Math.round(0.75 * dominantSp));
    var minDensity = 0.28;
    var minSegmentHeight = Math.max(Math.round(10 * dominantSp), Math.round(height * 0.08));
    var xTolerance = Math.max(2, Math.round(0.45 * dominantSp));
    var maxWidth = Math.max(3, Math.round(0.75 * dominantSp));
    var bandHalfWidth = Math.max(1, Math.round(0.28 * dominantSp));
    var driftRadius = Math.max(1, Math.round(0.35 * dominantSp));
    var segments = [];

    for (var x = 1; x < width - 1; x++) {
        var y = 0;
        while (y < height) {
            while (y < height && !isDarkInVerticalBand(pageImageData, x, y, threshold, bandHalfWidth, driftRadius)) {
                y++;
            }
            if (y >= height) break;

            var startY = y;
            var lastDarkY = y;
            var darkCount = 0;
            while (y < height && (y - lastDarkY) <= maxHole) {
                if (isDarkInVerticalBand(pageImageData, x, y, threshold, bandHalfWidth, driftRadius)) {
                    darkCount++;
                    lastDarkY = y;
                }
                y++;
            }

            var endY = lastDarkY;
            var runHeight = endY - startY + 1;
            var density = darkCount / Math.max(1, runHeight);
            if (runHeight >= minSegmentHeight && density >= minDensity) {
                segments.push({
                    x: x,
                    y1: startY,
                    y2: endY,
                    height: runHeight,
                    density: density
                });
            }
        }
    }

    if (!segments.length) return [];

    segments.sort(function (a, b) { return a.x - b.x || a.y1 - b.y1; });
    var clusters = [];
    var current = {
        segments: [segments[0]],
        xMin: segments[0].x,
        xMax: segments[0].x
    };

    for (var i = 1; i < segments.length; i++) {
        if (segments[i].x - current.xMax <= xTolerance) {
            current.segments.push(segments[i]);
            current.xMax = segments[i].x;
        } else {
            clusters.push(current);
            current = {
                segments: [segments[i]],
                xMin: segments[i].x,
                xMax: segments[i].x
            };
        }
    }
    clusters.push(current);

    return clusters.map(function (cluster) {
        var weightedX = 0;
        var weightSum = 0;
        var yMin = Infinity;
        var yMax = -Infinity;
        var strongestSeg = null;
        cluster.segments.forEach(function (seg) {
            weightedX += seg.x * seg.height;
            weightSum += seg.height;
            if (seg.y1 < yMin) yMin = seg.y1;
            if (seg.y2 > yMax) yMax = seg.y2;
            if (!strongestSeg || seg.height > strongestSeg.height) strongestSeg = seg;
        });

        var centerX = Math.round(weightedX / Math.max(1, weightSum));
        var support = [];
        for (var si = 0; si < staffItems.length; si++) {
            var item = staffItems[si];
            var score = scoreClusterSupportForStaff({
                x: centerX,
                segments: cluster.segments
            }, item);
            if (score >= 0.72) {
                support.push({ index: si, score: score });
            }
        }

        var longestContiguousRun = support.length ? 1 : 0;
        var currentRun = support.length ? 1 : 0;
        support.sort(function (a, b) { return a.index - b.index; });
        for (var si = 1; si < support.length; si++) {
            if (support[si].index === support[si - 1].index + 1) {
                currentRun++;
                if (currentRun > longestContiguousRun) longestContiguousRun = currentRun;
            } else {
                currentRun = 1;
            }
        }

        return {
            x: centerX,
            xMin: cluster.xMin,
            xMax: cluster.xMax,
            yMin: yMin,
            yMax: yMax,
            totalHeight: yMax - yMin + 1,
            width: cluster.xMax - cluster.xMin + 1,
            strongSupportCount: support.length,
            longestContiguousRun: longestContiguousRun,
            support: support,
            supportIndices: support.map(function (entry) { return entry.index; }),
            segments: cluster.segments
        };
    }).filter(function (cluster) {
        return cluster.width <= maxWidth
            && cluster.totalHeight >= minSegmentHeight
            && cluster.supportIndices.length >= 2
            && cluster.longestContiguousRun >= 2;
    });
}

function getVerticalOverlapLength(y1, y2, targetTop, targetBottom) {
    return Math.max(0, Math.min(y2, targetBottom) - Math.max(y1, targetTop) + 1);
}

function getBestClusterSupportMetrics(cluster, item) {
    var spatium = getSystemEstimatedSpatium(item.system);
    var bounds = getSystemTopBottomAtX(item.system, cluster.x);
    var targetTop = Math.round(bounds.top - 0.20 * spatium);
    var targetBottom = Math.round(bounds.bottom + 0.20 * spatium);
    var targetHeight = Math.max(1, targetBottom - targetTop + 1);
    var edgeWindow = Math.max(2, Math.round(0.75 * spatium));
    var topEdgeTop = Math.round(bounds.top - 0.35 * spatium);
    var topEdgeBottom = topEdgeTop + edgeWindow - 1;
    var bottomEdgeBottom = Math.round(bounds.bottom + 0.35 * spatium);
    var bottomEdgeTop = bottomEdgeBottom - edgeWindow + 1;
    var best = {
        score: 0,
        overlapRatio: 0,
        segmentRatio: 0,
        topTouch: 0,
        bottomTouch: 0,
        edgeCoverage: 0,
        segmentHeight: 0
    };

    for (var i = 0; i < cluster.segments.length; i++) {
        var seg = cluster.segments[i];
        var overlap = getVerticalOverlapLength(seg.y1, seg.y2, targetTop, targetBottom);
        if (overlap <= 0) continue;

        var overlapRatio = overlap / targetHeight;
        var segmentRatio = seg.height / targetHeight;
        var topTouch = getVerticalOverlapLength(seg.y1, seg.y2, topEdgeTop, topEdgeBottom) / edgeWindow;
        var bottomTouch = getVerticalOverlapLength(seg.y1, seg.y2, bottomEdgeTop, bottomEdgeBottom) / edgeWindow;
        var edgeCoverage = Math.min(topTouch, bottomTouch);
        var score = overlapRatio * 0.50 + Math.min(1, segmentRatio) * 0.15 + edgeCoverage * 0.35;

        // Short aligned stems can overlap part of a staff, but they usually do not
        // reach both outer staff edges the way a true barline does.
        if (topTouch < 0.20 || bottomTouch < 0.20) {
            score = Math.min(score, 0.54);
        } else if (topTouch < 0.45 || bottomTouch < 0.45) {
            score *= 0.85;
        }

        if (score > best.score) {
            best = {
                score: score,
                overlapRatio: overlapRatio,
                segmentRatio: segmentRatio,
                topTouch: topTouch,
                bottomTouch: bottomTouch,
                edgeCoverage: edgeCoverage,
                segmentHeight: seg.height
            };
        }
    }

    return best;
}

function scoreClusterSupportForStaff(cluster, item) {
    return getBestClusterSupportMetrics(cluster, item).score;
}

function annotateFullScoreClusters(clusters, staffItems) {
    return clusters.map(function (cluster) {
        var support = [];
        for (var i = 0; i < staffItems.length; i++) {
            var score = scoreClusterSupportForStaff(cluster, staffItems[i]);
            if (score >= 0.72) {
                support.push({ index: i, score: score });
            }
        }
        cluster.support = support;
        cluster.supportIndices = support.map(function (s) { return s.index; });
        cluster.strongSupportCount = support.length;
        return cluster;
    });
}

function getClusterSupportScore(cluster, staffIndex) {
    if (!cluster || !Array.isArray(cluster.support)) return 0;
    for (var i = 0; i < cluster.support.length; i++) {
        if (cluster.support[i].index === staffIndex) {
            return cluster.support[i].score || 0;
        }
    }
    return 0;
}

function shouldMergeAdjacentFullScoreStaffsFromSegments(indexA, indexB, annotatedClusters, staffItems) {
    var shared = 0;
    var sharedStrong = 0;
    var countA = 0;
    var countB = 0;

    for (var i = 0; i < annotatedClusters.length; i++) {
        var cluster = annotatedClusters[i];
        if ((cluster.strongSupportCount || 0) < 2) continue;
        var scoreA = getClusterSupportScore(cluster, indexA);
        var scoreB = getClusterSupportScore(cluster, indexB);
        var hasA = scoreA >= 0.55;
        var hasB = scoreB >= 0.55;
        if (hasA) countA++;
        if (hasB) countB++;
        if (hasA && hasB) {
            shared++;
            if (Math.min(scoreA, scoreB) >= 0.72) {
                sharedStrong++;
            }
        }
    }

    if (shared < 2) return false;
    var ratio = shared / Math.max(1, Math.min(countA, countB));
    if (ratio < 0.18) return false;
    if (sharedStrong < 1 && shared < 3) return false;

    var upper = staffItems[indexA].system;
    var lower = staffItems[indexB].system;
    var sampleX = Math.round((Math.max(upper.xs.x1, lower.xs.x1) + Math.min(upper.xs.x2, lower.xs.x2)) / 2);
    var upperBounds = getSystemTopBottomAtX(upper, sampleX);
    var lowerBounds = getSystemTopBottomAtX(lower, sampleX);
    var dominantSp = Math.max(getSystemEstimatedSpatium(upper), getSystemEstimatedSpatium(lower), 4);
    var gapSp = (lowerBounds.top - upperBounds.bottom) / dominantSp;
    if (gapSp < -0.75 || gapSp > 18.0) return false;

    return true;
}

function buildFullScoreBxsFromSegments(group, annotatedClusters, mergedSystem) {
    return buildFullScoreBxsFromSegmentsWithDebug(group, annotatedClusters, mergedSystem, null);
}

function buildFullScoreBxsFromSegmentsWithDebug(group, annotatedClusters, mergedSystem, debugCollector) {
    var dominantSp = group.reduce(function (maxSp, item) {
        return Math.max(maxSp, getSystemEstimatedSpatium(item.system));
    }, 4);

    if (group.length === 1) {
        if (debugCollector) {
            debugCollector.push({
                x: Math.round(mergedSystem.xs.x1),
                decision: 'anchor_start',
                groupSize: group.length
            });
            debugCollector.push({
                x: Math.round(mergedSystem.xs.x2),
                decision: 'anchor_end',
                groupSize: group.length
            });
        }
        return [
            Math.round(mergedSystem.xs.x1),
            Math.round(mergedSystem.xs.x2)
        ];
    }

    var accepted = [Math.round(mergedSystem.xs.x1)];
    if (debugCollector) {
        debugCollector.push({
            x: Math.round(mergedSystem.xs.x1),
            decision: 'anchor_start',
            groupSize: group.length
        });
    }

    annotatedClusters.forEach(function (cluster) {
        var entry = debugCollector ? {
            x: Math.round(cluster.x),
            strongSupportCount: cluster.strongSupportCount || 0,
            supportIndices: Array.isArray(cluster.supportIndices) ? cluster.supportIndices.slice() : [],
            groupSize: group.length
        } : null;
        if ((cluster.strongSupportCount || 0) < 2) {
            if (entry) {
                entry.decision = 'reject_not_multistaff';
                debugCollector.push(entry);
            }
            return;
        }
        var supportedCount = 0;
        var supportedStrong = 0;
        var supportIndices = [];
        for (var gi = 0; gi < group.length; gi++) {
            var supportScore = getClusterSupportScore(cluster, group[gi].groupIndex);
            if (supportScore >= 0.55) {
                supportedCount++;
                supportIndices.push(gi);
            }
            if (supportScore >= 0.72) {
                supportedStrong++;
            }
        }
        var longestRun = 0;
        var currentRun = 0;
        for (var si = 0; si < supportIndices.length; si++) {
            if (si === 0 || supportIndices[si] === supportIndices[si - 1] + 1) {
                currentRun++;
            } else {
                currentRun = 1;
            }
            if (currentRun > longestRun) longestRun = currentRun;
        }
        var requiredSupport = Math.max(2, Math.min(5, Math.ceil(group.length * 0.6)));
        var requiredRun = Math.max(2, Math.min(3, Math.ceil(group.length * 0.5)));
        if (entry) {
            entry.supportedCount = supportedCount;
            entry.supportedStrong = supportedStrong;
            entry.localSupportIndices = supportIndices.slice();
            entry.longestRun = longestRun;
            entry.requiredSupport = requiredSupport;
            entry.requiredRun = requiredRun;
        }
        if (supportedCount < requiredSupport && longestRun < requiredRun) {
            if (entry) {
                entry.decision = 'reject_support';
                debugCollector.push(entry);
            }
            return;
        }
        if (supportedStrong < 1) {
            if (entry) {
                entry.decision = 'reject_no_strong';
                debugCollector.push(entry);
            }
            return;
        }
        accepted.push(cluster.x);
        if (entry) {
            entry.decision = 'accept';
            debugCollector.push(entry);
        }
    });

    accepted.push(Math.round(mergedSystem.xs.x2));
    if (debugCollector) {
        debugCollector.push({
            x: Math.round(mergedSystem.xs.x2),
            decision: 'anchor_end',
            groupSize: group.length
        });
    }
    return clusterBarlineXs(accepted, Math.max(3, Math.round(2.0 * dominantSp)));
}

function getInteriorBxsValues(bxs) {
    if (!Array.isArray(bxs) || bxs.length <= 2) return [];
    return bxs.slice(1, -1).map(function (x) { return Math.round(x); });
}

function countAlignedBarlines(bxsA, bxsB, tolerance) {
    var barsA = getInteriorBxsValues(bxsA);
    var barsB = getInteriorBxsValues(bxsB);
    if (!barsA.length || !barsB.length) {
        return {
            shared: 0,
            ratio: 0,
            minCount: Math.min(barsA.length, barsB.length)
        };
    }

    var used = new Set();
    var shared = 0;
    for (var i = 0; i < barsA.length; i++) {
        var bestIndex = -1;
        var bestDist = Infinity;
        for (var j = 0; j < barsB.length; j++) {
            if (used.has(j)) continue;
            var dist = Math.abs(barsA[i] - barsB[j]);
            if (dist <= tolerance && dist < bestDist) {
                bestIndex = j;
                bestDist = dist;
            }
        }
        if (bestIndex >= 0) {
            used.add(bestIndex);
            shared++;
        }
    }

    return {
        shared: shared,
        ratio: shared / Math.max(1, Math.min(barsA.length, barsB.length)),
        minCount: Math.min(barsA.length, barsB.length)
    };
}

function getGroupClusterXs(group, annotatedClusters) {
    var indices = new Set(group.map(function (item) { return item.groupIndex; }));
    var xs = [];
    annotatedClusters.forEach(function (cluster) {
        if ((cluster.strongSupportCount || 0) < 2) return;
        var hit = false;
        for (var i = 0; i < cluster.support.length; i++) {
            if (indices.has(cluster.support[i].index)) {
                hit = true;
                break;
            }
        }
        if (hit) xs.push(Math.round(cluster.x));
    });
    return clusterBarlineXs(xs, 4);
}

function countAlignedXs(xsA, xsB, tolerance) {
    if (!Array.isArray(xsA) || !Array.isArray(xsB) || !xsA.length || !xsB.length) {
        return { shared: 0, ratio: 0, minCount: Math.min(xsA ? xsA.length : 0, xsB ? xsB.length : 0) };
    }

    var used = new Set();
    var shared = 0;
    for (var i = 0; i < xsA.length; i++) {
        var bestIndex = -1;
        var bestDist = Infinity;
        for (var j = 0; j < xsB.length; j++) {
            if (used.has(j)) continue;
            var dist = Math.abs(xsA[i] - xsB[j]);
            if (dist <= tolerance && dist < bestDist) {
                bestIndex = j;
                bestDist = dist;
            }
        }
        if (bestIndex >= 0) {
            used.add(bestIndex);
            shared++;
        }
    }

    return {
        shared: shared,
        ratio: shared / Math.max(1, Math.min(xsA.length, xsB.length)),
        minCount: Math.min(xsA.length, xsB.length)
    };
}

function shouldMergeAdjacentFullScoreGroupsByBarlines(groupA, barsA, groupB, barsB, annotatedClusters) {
    var dominantSp = Math.max(
        groupA.reduce(function (maxSp, item) { return Math.max(maxSp, getSystemEstimatedSpatium(item.system)); }, 4),
        groupB.reduce(function (maxSp, item) { return Math.max(maxSp, getSystemEstimatedSpatium(item.system)); }, 4)
    );
    var tolerance = Math.max(4, Math.round(0.6 * dominantSp));
    var clusterXsA = getGroupClusterXs(groupA, annotatedClusters);
    var clusterXsB = getGroupClusterXs(groupB, annotatedClusters);
    var aligned = countAlignedXs(clusterXsA, clusterXsB, tolerance);
    if (aligned.shared < 3 || aligned.ratio < 0.55) {
        aligned = countAlignedBarlines(barsA, barsB, tolerance);
    }
    if (aligned.shared < 3) return false;
    if (aligned.ratio < 0.55) return false;

    var upper = groupA[groupA.length - 1].system;
    var lower = groupB[0].system;
    var sampleX = Math.round((Math.max(upper.xs.x1, lower.xs.x1) + Math.min(upper.xs.x2, lower.xs.x2)) / 2);
    var upperBounds = getSystemTopBottomAtX(upper, sampleX);
    var lowerBounds = getSystemTopBottomAtX(lower, sampleX);
    var gapSp = (lowerBounds.top - upperBounds.bottom) / dominantSp;
    if (gapSp < -0.75 || gapSp > 18.0) {
        if (!(aligned.shared >= 4 && aligned.ratio >= 0.75 && gapSp <= 24.0)) {
            return false;
        }
    }

    return true;
}

function formatFullScoreMergeDecision(kind, indexA, indexB, details) {
    return Object.assign({
        kind: kind,
        pair: [indexA, indexB]
    }, details || {});
}

function emitFullScoreDebugReport(pagenum, debugInfo) {
    if (!debugInfo) return;
    var summary = {
        page: pagenum,
        rawStaffItems: debugInfo.rawItemCount || 0,
        clusterCount: Array.isArray(debugInfo.clusters) ? debugInfo.clusters.length : 0,
        firstPassGroups: Array.isArray(debugInfo.firstPassGroups) ? debugInfo.firstPassGroups.length : 0,
        finalGroups: Array.isArray(debugInfo.groups) ? debugInfo.groups.length : 0,
        finalSystems: Array.isArray(debugInfo.finalBxs) ? debugInfo.finalBxs.length : 0
    };
    console.groupCollapsed('[FullScoreDebug] page ' + pagenum);
    console.log('summary', summary);
    if (Array.isArray(debugInfo.mergeDecisions) && debugInfo.mergeDecisions.length) {
        console.table(debugInfo.mergeDecisions);
    }
    if (Array.isArray(debugInfo.leftMarkers) && debugInfo.leftMarkers.length) {
        debugInfo.leftMarkers.forEach(function (marker, idx) {
            console.groupCollapsed('[FullScoreDebug] left marker ' + idx);
            console.log('group', marker.groupIndices, 'chosenX', marker.x, 'valid', marker.valid);
            if (Array.isArray(marker.components) && marker.components.length) {
                console.table(marker.components);
            }
            console.groupEnd();
        });
    }
    if (Array.isArray(debugInfo.finalGroupReports) && debugInfo.finalGroupReports.length) {
        debugInfo.finalGroupReports.forEach(function (report, idx) {
            console.groupCollapsed('[FullScoreDebug] final group ' + idx);
            console.log('group', report.groupIndices, 'leftMarker', report.leftMarker, 'bounds', report.bounds, 'bxs', report.bxs);
            if (Array.isArray(report.clusterDecisions) && report.clusterDecisions.length) {
                console.table(report.clusterDecisions);
            }
            if (Array.isArray(report.candidates) && report.candidates.length) {
                console.table(report.candidates);
            }
            console.groupEnd();
        });
    }
    console.groupEnd();
    window.__lastFullScoreDebug = debugInfo;
}

function getSystemEstimatedSpatium(system) {
    var lines = getSystemEnvelopeLines(system, 'left') || getSystemEnvelopeLines(system, 'right');
    return estimateSpatiumFromEnvelopeLines(lines);
}

function getSystemTopBottomAtX(system, x) {
    var xs = system && system.xs ? system.xs : { x1: 0, x2: 1 };
    var t = (xs.x2 !== xs.x1) ? (x - xs.x1) / (xs.x2 - xs.x1) : 0;
    t = Math.max(0, Math.min(1, t));
    var leftLines = getSystemEnvelopeLines(system, 'left');
    var rightLines = getSystemEnvelopeLines(system, 'right');
    if (!leftLines || !rightLines || leftLines.length !== rightLines.length) {
        var fallback = getSystemEnvelopeLines(system, 'left') || getSystemEnvelopeLines(system, 'right');
        if (!fallback) {
            return { top: 0, bottom: 0 };
        }
        return { top: fallback[0], bottom: fallback[fallback.length - 1] };
    }
    var top = leftLines[0] + t * (rightLines[0] - leftLines[0]);
    var bottom = leftLines[leftLines.length - 1] + t * (rightLines[rightLines.length - 1] - leftLines[leftLines.length - 1]);
    return { top: top, bottom: bottom };
}

function getSystemVerticalEnvelope(system, sampleXs) {
    if (!system) {
        return { top: 0, bottom: 0 };
    }

    var xs = system.xs || { x1: 0, x2: 0 };
    var top = Infinity;
    var bottom = -Infinity;
    for (var i = 0; i < sampleXs.length; i++) {
        var probeX = Math.max(xs.x1, Math.min(xs.x2, sampleXs[i]));
        var bounds = getSystemTopBottomAtX(system, probeX);
        if (bounds.top < top) top = bounds.top;
        if (bounds.bottom > bottom) bottom = bounds.bottom;
    }
    if (!isFinite(top) || !isFinite(bottom)) {
        var fallback = getSystemTopBottomAtX(system, Math.round((xs.x1 + xs.x2) / 2));
        top = fallback.top;
        bottom = fallback.bottom;
    }
    return { top: top, bottom: bottom };
}

function scoreRowDarkness(pixelData, stride, width, row, x0, x1) {
    var y = Math.round(row);
    if (y < 1) y = 1;
    var dark = 0;
    var samples = 0;
    for (var x = Math.max(0, x0); x <= Math.min(width - 1, x1); x += 2) {
        var isDark = false;
        for (var dy = -1; dy <= 1; dy++) {
            var sy = y + dy;
            var idx = sy * stride + x * 4;
            if (idx < 0 || idx + 2 >= pixelData.length) continue;
            var bright = (pixelData[idx] + pixelData[idx + 1] + pixelData[idx + 2]) / 3;
            if (bright < 150) {
                isDark = true;
                break;
            }
        }
        samples++;
        if (isDark) dark++;
    }
    return samples > 0 ? dark / samples : 0;
}

function fitLineThroughSamples(points, x1, x2) {
    if (!Array.isArray(points) || !points.length) return null;
    if (points.length === 1) {
        return {
            y1: points[0].y,
            y2: points[0].y
        };
    }

    var weightSum = 0;
    var meanX = 0;
    var meanY = 0;
    for (var i = 0; i < points.length; i++) {
        var weight = typeof points[i].weight === 'number' ? points[i].weight : 1;
        weightSum += weight;
        meanX += points[i].x * weight;
        meanY += points[i].y * weight;
    }
    if (weightSum <= 0) return null;
    meanX /= weightSum;
    meanY /= weightSum;

    var numerator = 0;
    var denominator = 0;
    for (var j = 0; j < points.length; j++) {
        var pointWeight = typeof points[j].weight === 'number' ? points[j].weight : 1;
        var dx = points[j].x - meanX;
        numerator += pointWeight * dx * (points[j].y - meanY);
        denominator += pointWeight * dx * dx;
    }

    var slope = denominator > 1e-6 ? numerator / denominator : 0;
    var intercept = meanY - slope * meanX;
    return {
        y1: slope * x1 + intercept,
        y2: slope * x2 + intercept
    };
}

function findBestOuterBoundaryRow(pixelData, stride, width, centerX, seedY, spatium) {
    var searchRadius = Math.max(4, Math.round(1.5 * spatium));
    var bandHalfWidth = Math.max(12, Math.round(2.2 * spatium));
    var maxRow = Math.floor(pixelData.length / stride) - 1;
    var startRow = Math.max(2, Math.round(seedY - searchRadius));
    var endRow = Math.min(maxRow - 2, Math.round(seedY + searchRadius));
    var best = null;

    for (var row = startRow; row <= endRow; row++) {
        var darkness = scoreRowDarkness(pixelData, stride, width, row, centerX - bandHalfWidth, centerX + bandHalfWidth);
        var distancePenalty = Math.abs(row - seedY) / Math.max(1, searchRadius);
        var score = darkness - distancePenalty * 0.10;
        if (!best || score > best.score) {
            best = {
                y: row,
                score: score,
                darkness: darkness
            };
        }
    }

    if (!best || best.darkness < 0.16) {
        return {
            y: Math.round(seedY),
            score: 0
        };
    }

    return best;
}

function buildPianoOuterBoxGeometry(system, pageImageData) {
    if (!system || !pageImageData || !pageImageData.pixelData || !system.xs) {
        return null;
    }

    var xs = system.xs || { x1: 0, x2: 0 };
    var widthSpan = Math.max(1, xs.x2 - xs.x1);
    var spatium = Math.max(4, getSystemEstimatedSpatium(system) || 8);
    var sampleXs = [
        Math.round(xs.x1 + widthSpan * 0.08),
        Math.round(xs.x1 + widthSpan * 0.30),
        Math.round(xs.x1 + widthSpan * 0.50),
        Math.round(xs.x1 + widthSpan * 0.70),
        Math.round(xs.x1 + widthSpan * 0.92)
    ].map(function (probeX) {
        return Math.max(xs.x1, Math.min(xs.x2, probeX));
    });

    var topPoints = [];
    var bottomPoints = [];
    sampleXs.forEach(function (probeX) {
        var bounds = getSystemTopBottomAtX(system, probeX);
        var topFit = findBestOuterBoundaryRow(pageImageData.pixelData, pageImageData.stride, pageImageData.width, probeX, bounds.top, spatium);
        var bottomFit = findBestOuterBoundaryRow(pageImageData.pixelData, pageImageData.stride, pageImageData.width, probeX, bounds.bottom, spatium);
        topPoints.push({ x: probeX, y: topFit.y, weight: Math.max(0.25, topFit.score + 0.25) });
        bottomPoints.push({ x: probeX, y: bottomFit.y, weight: Math.max(0.25, bottomFit.score + 0.25) });
    });

    var topLine = fitLineThroughSamples(topPoints, xs.x1, xs.x2);
    var bottomLine = fitLineThroughSamples(bottomPoints, xs.x1, xs.x2);
    if (!topLine || !bottomLine) return null;

    if (bottomLine.y1 - topLine.y1 < spatium * 6 || bottomLine.y2 - topLine.y2 < spatium * 6) {
        return null;
    }

    return {
        left: {
            x: Math.round(xs.x1),
            lines: [Math.round(topLine.y1), Math.round(bottomLine.y1)]
        },
        right: {
            x: Math.round(xs.x2),
            lines: [Math.round(topLine.y2), Math.round(bottomLine.y2)]
        },
        xs: {
            x1: Math.round(xs.x1),
            x2: Math.round(xs.x2)
        }
    };
}

function fitPianoSystemsOnPage(pageData, pageImageData) {
    if (!pageData || !Array.isArray(pageData.cxs) || !pageData.cxs.length) {
        return false;
    }

    var changed = false;
    for (var i = 0; i < pageData.cxs.length; i++) {
        var system = pageData.cxs[i];
        if (!Array.isArray(system.cs) || system.cs.length !== 2) {
            continue;
        }
        var xs = system.xs || { x1: 0, x2: 0 };
        var probeX = Math.round((xs.x1 + xs.x2) / 2);
        var probeBounds = getSystemTopBottomAtX(system, probeX);
        var probeSpatium = Math.max(4, getSystemEstimatedSpatium(system) || 8);
        var heightInSp = (probeBounds.bottom - probeBounds.top) / probeSpatium;
        if (!isFinite(heightInSp) || heightInSp < 8.0 || heightInSp > 17.0) {
            continue;
        }

        var fittedGeometry = buildPianoOuterBoxGeometry(system, pageImageData);
        if (!fittedGeometry) continue;

        var updatedSystem = applyRenderGeometryToSystem(cloneSystemForGeometrySeed(system), fittedGeometry, {
            fixedXs: getSystemBoundaryXs(system, pageData.bxs && pageData.bxs[i])
        });

        var beforeTop = getSystemTopBottomAtX(system, system.xs.x1 || 0);
        var beforeBottom = getSystemTopBottomAtX(system, system.xs.x2 || 0);
        var afterTop = getSystemTopBottomAtX(updatedSystem, updatedSystem.xs.x1 || 0);
        var afterBottom = getSystemTopBottomAtX(updatedSystem, updatedSystem.xs.x2 || 0);
        if (Math.round(beforeTop.top) !== Math.round(afterTop.top) ||
            Math.round(beforeTop.bottom) !== Math.round(afterTop.bottom) ||
            Math.round(beforeBottom.top) !== Math.round(afterBottom.top) ||
            Math.round(beforeBottom.bottom) !== Math.round(afterBottom.bottom)) {
            changed = true;
        }

        pageData.cxs[i] = updatedSystem;
    }

    return changed;
}

function detectStaffBundleAroundPoint(pixelData, stride, width, x, y, seedSpatium, staffHint) {
    const spacing = Math.max(3, Number(seedSpatium) || 8);
    const height = Math.floor(pixelData.length / stride);
    const xs = staffHint?.xs || { x1: 0, x2: width - 1 };
    const halfWidth = Math.max(24, 10 * spacing);
    const x1 = Math.max(0, Math.ceil(Math.max(xs.x1, x - halfWidth)));
    const x2 = Math.min(width - 1, Math.floor(Math.min(xs.x2, x + halfWidth)));
    if (x2 - x1 < 12) return null;
    const slope = staffHint?.csl?.length && staffHint?.csr?.length && xs.x2 > xs.x1
        ? (staffHint.csr[0] - staffHint.csl[0]) / (xs.x2 - xs.x1) : 0;
    const scores = new Map();
    function rowScore(row) {
        const key = Math.round(row * 2);
        if (scores.has(key)) return scores.get(key);
        let dark = 0, faint = 0, samples = 0;
        for (let col = x1; col <= x2; col += 2) {
            const sampleY = Math.round(row + slope * (col - x));
            if (sampleY < 0 || sampleY >= height) continue;
            const offset = sampleY * stride + col * 4;
            const brightness = pixelData[offset] + pixelData[offset + 1] + pixelData[offset + 2];
            dark += brightness < 540 ? 1 : 0;
            faint += brightness < 648 ? 1 : 0;
            samples++;
        }
        // Recover faint continuous staff lines without giving isolated light
        // marks the same support as a printed line across this strip.
        const darkCoverage = samples ? dark / samples : 0;
        const faintCoverage = samples ? faint / samples : 0;
        const score = darkCoverage < 0.25 && faintCoverage >= 0.6 ? faintCoverage : darkCoverage;
        scores.set(key, score);
        return score;
    }
    const peaks = [];
    const top = Math.max(1, Math.floor(y - 6 * spacing));
    const bottom = Math.min(height - 2, Math.ceil(y + 6 * spacing));
    for (let row = top; row <= bottom; row++) {
        const score = rowScore(row);
        if (score >= 0.2 && score >= rowScore(row - 1) && score >= rowScore(row + 1)) peaks.push({ y: row, score });
    }
    // Thick lines must contribute one peak, not consume the candidate budget.
    peaks.sort((a, b) => b.score - a.score);
    const candidates = [];
    for (const peak of peaks) {
        if (candidates.every(other => Math.abs(other.y - peak.y) >= Math.max(2, spacing * 0.45))) candidates.push(peak);
        if (candidates.length === 18) break;
    }
    candidates.sort((a, b) => a.y - b.y);
    let best = null;
    for (let a = 0; a < candidates.length - 4; a++) {
        for (let b = a + 1; b < candidates.length - 3; b++) {
            for (let c = b + 1; c < candidates.length - 2; c++) {
                for (let d = c + 1; d < candidates.length - 1; d++) {
                    for (let e = d + 1; e < candidates.length; e++) {
                        const rows = [a,b,c,d,e].map(index => candidates[index]);
                        const lines = rows.map(row => row.y);
                        const gaps = lines.slice(1).map((line, i) => line - lines[i]);
                        const mean = (lines[4] - lines[0]) / 4;
                        if (mean < Math.max(2, spacing * 0.7) || mean > Math.min(40, spacing * 1.35)) continue;
                        if (gaps.some(gap => Math.abs(gap - mean) > mean * 0.25)) continue;
                        if (y < lines[0] - 0.75 * mean || y > lines[4] + 0.75 * mean) continue;
                        const coverage = rows.reduce((total, row) => total + row.score, 0) / 5;
                        const weakest = Math.min(...rows.map(row => row.score));
                        if (coverage < 0.45 || weakest < 0.25) continue;
                        const spaces = lines.slice(1).reduce((total, line, i) => total + rowScore((line + lines[i]) / 2), 0) / 4;
                        const outside = Math.max(lines[0] - y, y - lines[4], 0) / mean;
                        const variance = gaps.reduce((total, gap) => total + ((gap - mean) / mean) ** 2, 0);
                        const score = coverage + weakest * 0.4 - spaces * 0.4 - variance * 0.2 - outside * 0.1;
                        if (!best || score > best.score) best = { score, lines };
                    }
                }
            }
        }
    }
    // An unsupported click must leave the previous geometry intact.
    return best ? best.lines : null;
}

function clusterBarlineXs(xsValues, minGap) {
    var values = xsValues
        .filter(function (x) { return typeof x === 'number' && isFinite(x); })
        .map(function (x) { return Math.round(Math.abs(x)); })
        .sort(function (a, b) { return a - b; });
    if (!values.length) return [];

    var clusters = [[values[0]]];
    for (var i = 1; i < values.length; i++) {
        if (values[i] - clusters[clusters.length - 1][clusters[clusters.length - 1].length - 1] < minGap) {
            clusters[clusters.length - 1].push(values[i]);
        } else {
            clusters.push([values[i]]);
        }
    }
    return clusters.map(function (cluster) {
        return Math.round(cluster.reduce(function (sum, v) { return sum + v; }, 0) / cluster.length);
    });
}

function collectMergedSystemBarlineCandidates(pageImageData, mergedSystem, dominantSpatium) {
    var pixelData = pageImageData.pixelData;
    var stride = pageImageData.stride;
    var width = pageImageData.width;
    var xs = mergedSystem.xs;
    var spatium = Math.max(4, dominantSpatium || 8);
    var dx = Math.max(2, Math.round(0.45 * spatium));
    var candidates = [];

    function avgBrightness(col, top, bot) {
        var sum = 0;
        var count = 0;
        for (var row = top; row <= bot; row++) {
            var idx = row * stride + col * 4;
            if (idx < 0 || idx + 2 >= pixelData.length) continue;
            sum += (pixelData[idx] + pixelData[idx + 1] + pixelData[idx + 2]) / 3;
            count++;
        }
        return count > 0 ? sum / count : 255;
    }

    for (var col = Math.max(5, xs.x1 + 2); col <= Math.min(width - 6, xs.x2 - 2); col++) {
        var bounds = getSystemTopBottomAtX(mergedSystem, col);
        var top = Math.max(0, Math.round(bounds.top));
        var bot = Math.min(Math.floor(pixelData.length / stride) - 1, Math.round(bounds.bottom));
        var height = bot - top + 1;

        var blackCount = 0;
        var consecutiveDark = 0;
        var maxConsecutive = 0;
        for (var row = top; row <= bot; row++) {
            var dark = false;
            for (var drift = -1; drift <= 1; drift++) {
                var cx = col + drift;
                if (cx < 0 || cx >= width) continue;
                var idx = row * stride + cx * 4;
                if (idx < 0 || idx + 2 >= pixelData.length) continue;
                if ((pixelData[idx] + pixelData[idx + 1] + pixelData[idx + 2]) / 3 < 160) {
                    dark = true;
                    break;
                }
            }
            if (dark) {
                blackCount++;
                consecutiveDark++;
                if (consecutiveDark > maxConsecutive) maxConsecutive = consecutiveDark;
            } else {
                consecutiveDark = 0;
            }
        }

        var centerBright = avgBrightness(col, top, bot);
        var leftBright = avgBrightness(Math.max(0, col - dx), top, bot);
        var rightBright = avgBrightness(Math.min(width - 1, col + dx), top, bot);
        var supportRatio = blackCount / Math.max(1, height);
        var contrast = ((leftBright + rightBright) * 0.5 - centerBright) / 255;

        // For piano, accept candidates based on total supported vertical coverage,
        // not uninterrupted continuity through notation clutter.
        if (supportRatio < 0.70 || contrast < 0.03) continue;
        candidates.push({
            x: col,
            top: top,
            bot: bot,
            spatium: spatium,
            score: supportRatio * 0.80 + contrast * 0.20
        });
    }

    return {
        xs: xs,
        spatium: spatium,
        minGap: Math.max(3, Math.round(2.0 * spatium)),
        candidates: candidates
    };
}

function detectMergedSystemBarlines(pageImageData, mergedSystem, dominantSpatium) {
    var candidateInfo = collectMergedSystemBarlineCandidates(pageImageData, mergedSystem, dominantSpatium);
    var xs = candidateInfo.xs;
    var candidates = candidateInfo.candidates;
    candidates.sort(function (a, b) { return b.score - a.score; });
    var accepted = [Math.round(xs.x1), Math.round(xs.x2)];
    var minGap = candidateInfo.minGap;
    for (var i = 0; i < candidates.length; i++) {
        var cand = candidates[i].x;
        var tooClose = accepted.some(function (existing) { return Math.abs(existing - cand) < minGap; });
        if (!tooClose) {
            accepted.push(cand);
        }
    }
    return accepted.sort(function (a, b) { return a - b; });
}

function getInteriorBarlines(bxs) {
    if (!Array.isArray(bxs) || bxs.length <= 2) return [];
    return bxs.slice(1, -1).map(function (x) { return Math.abs(Math.round(x)); });
}

function findNearestInteriorBarlineX(bxs, targetX, tolerance) {
    var bars = getInteriorBarlines(bxs);
    var best = null;
    var bestDist = Infinity;
    for (var i = 0; i < bars.length; i++) {
        var dist = Math.abs(bars[i] - targetX);
        if (dist <= tolerance && dist < bestDist) {
            bestDist = dist;
            best = bars[i];
        }
    }
    return best;
}

function averageBrightnessInColumnBand(pageImageData, x, top, bottom) {
    var pixelData = pageImageData.pixelData;
    var stride = pageImageData.stride;
    var width = pageImageData.width;
    var col = Math.max(0, Math.min(width - 1, Math.round(x)));
    var sum = 0;
    var count = 0;
    for (var row = Math.max(0, Math.round(top)); row <= Math.round(bottom); row++) {
        for (var drift = -1; drift <= 1; drift++) {
            var cx = col + drift;
            if (cx < 0 || cx >= width) continue;
            var idx = row * stride + cx * 4;
            if (idx < 0 || idx + 2 >= pixelData.length) continue;
            sum += (pixelData[idx] + pixelData[idx + 1] + pixelData[idx + 2]) / 3;
            count++;
        }
    }
    return count ? sum / count : 255;
}

function scoreSystemVerticalEvidence(pageImageData, system, x) {
    var bounds = getSystemTopBottomAtX(system, x);
    var top = Math.round(bounds.top);
    var bottom = Math.round(bounds.bottom);
    var height = bottom - top + 1;
    if (height < 8) return 0;

    var pixelData = pageImageData.pixelData;
    var stride = pageImageData.stride;
    var width = pageImageData.width;
    var col = Math.max(0, Math.min(width - 1, Math.round(x)));
    var darkCount = 0;
    var consecutiveDark = 0;
    var maxConsecutive = 0;

    for (var row = top; row <= bottom; row++) {
        var dark = false;
        for (var drift = -1; drift <= 1; drift++) {
            var cx = col + drift;
            if (cx < 0 || cx >= width) continue;
            var idx = row * stride + cx * 4;
            if (idx < 0 || idx + 2 >= pixelData.length) continue;
            if ((pixelData[idx] + pixelData[idx + 1] + pixelData[idx + 2]) / 3 < 170) {
                dark = true;
                break;
            }
        }
        if (dark) {
            darkCount++;
            consecutiveDark++;
            if (consecutiveDark > maxConsecutive) maxConsecutive = consecutiveDark;
        } else {
            consecutiveDark = 0;
        }
    }

    var connectivity = maxConsecutive / Math.max(1, height);
    var blackRatio = darkCount / Math.max(1, height);
    return connectivity * 0.7 + blackRatio * 0.3;
}

function buildDefaultBarlineProfile() {
    return {
        usableMin: 0.58,
        strongMin: 0.72,
        bridgeMin: 0.58
    };
}

function quantileValue(values, q) {
    if (!Array.isArray(values) || !values.length) return null;
    var sorted = values.slice().sort(function (a, b) { return a - b; });
    var pos = Math.max(0, Math.min(sorted.length - 1, (sorted.length - 1) * q));
    var low = Math.floor(pos);
    var high = Math.ceil(pos);
    if (low === high) return sorted[low];
    var t = pos - low;
    return sorted[low] * (1 - t) + sorted[high] * t;
}

function deriveFullScoreBarlineProfile(pageImageData, items) {
    var defaultProfile = buildDefaultBarlineProfile();
    if (!Array.isArray(items) || items.length < 2) return defaultProfile;

    var recurringEvidence = [];
    var bridgeEvidence = [];

    for (var i = 0; i < items.length - 1; i++) {
        var evidence = computeAdjacentAlignmentEvidence(pageImageData, items[i], items[i + 1], defaultProfile);
        if (!evidence || !Array.isArray(evidence.samples)) continue;
        evidence.samples.forEach(function (sample) {
            if (sample.supportCount >= 2 || sample.bridgeEvidence >= 0.45) {
                recurringEvidence.push(sample.anchorScore);
                bridgeEvidence.push(sample.bridgeEvidence);
            }
        });
    }

    if (recurringEvidence.length < 3) {
        return defaultProfile;
    }

    var medianAnchor = quantileValue(recurringEvidence, 0.5);
    var lowerAnchor = quantileValue(recurringEvidence, 0.25);
    var medianBridge = bridgeEvidence.length ? quantileValue(bridgeEvidence, 0.5) : defaultProfile.bridgeMin;

    return {
        usableMin: Math.max(0.52, Math.min(0.68, lowerAnchor - 0.03)),
        strongMin: Math.max(0.64, Math.min(0.82, medianAnchor - 0.01)),
        bridgeMin: Math.max(0.52, Math.min(0.72, medianBridge - 0.02))
    };
}

function classifySystemVerticalEvidence(score, profile) {
    profile = profile || buildDefaultBarlineProfile();
    if (!isFinite(score)) return 'none';
    if (score >= profile.strongMin) return 'strong';
    if (score >= profile.usableMin) return 'usable';
    return 'weak';
}

function scoreInterSystemBridge(pageImageData, upperSystem, lowerSystem, x) {
    if (!upperSystem || !lowerSystem) return 0;
    var upperBounds = getSystemTopBottomAtX(upperSystem, x);
    var lowerBounds = getSystemTopBottomAtX(lowerSystem, x);
    var gapTop = Math.round(upperBounds.bottom) + 1;
    var gapBottom = Math.round(lowerBounds.top) - 1;
    if (gapBottom <= gapTop) return 0;
    var height = gapBottom - gapTop + 1;
    if (height < 2) return 0;

    var centerBright = averageBrightnessInColumnBand(pageImageData, x, gapTop, gapBottom);
    var sideBright = (
        averageBrightnessInColumnBand(pageImageData, x - 3, gapTop, gapBottom) +
        averageBrightnessInColumnBand(pageImageData, x + 3, gapTop, gapBottom)
    ) * 0.5;
    var darkness = (255 - centerBright) / 255;
    var contrast = Math.max(0, (sideBright - centerBright) / 255);
    return darkness * 0.65 + contrast * 0.35;
}

function clusterFullScoreCandidates(candidates, tolerance) {
    if (!candidates.length) return [];
    var sorted = candidates.slice().sort(function (a, b) { return a.x - b.x; });
    var clusters = [{ members: [sorted[0]] }];
    for (var i = 1; i < sorted.length; i++) {
        var cluster = clusters[clusters.length - 1];
        var lastX = cluster.members[cluster.members.length - 1].x;
        if (Math.abs(sorted[i].x - lastX) <= tolerance) {
            cluster.members.push(sorted[i]);
        } else {
            clusters.push({ members: [sorted[i]] });
        }
    }
    return clusters;
}

function computeAdjacentAlignmentEvidence(pageImageData, upperItem, lowerItem, profile) {
    profile = profile || buildDefaultBarlineProfile();
    var upperBars = getInteriorBarlines(upperItem.bxs);
    var lowerBars = getInteriorBarlines(lowerItem.bxs);
    var dominantSp = Math.max(getSystemEstimatedSpatium(upperItem.system), getSystemEstimatedSpatium(lowerItem.system), 4);
    var tolerance = Math.max(4, Math.round(0.75 * dominantSp));
    if (!upperBars.length || !lowerBars.length) {
        return {
            matchedCount: 0,
            minCount: Math.min(upperBars.length, lowerBars.length),
            ratio: 0,
            tolerance: tolerance,
            matchedXs: [],
            bridgeCount: 0,
            weightedScore: 0
        };
    }

    var usedLower = new Set();
    var matches = [];
    var bridgeCount = 0;
    var weightedScore = 0;
    var strongAnchorCount = 0;
    var usableAnchorCount = 0;
    var samples = [];

    for (var i = 0; i < upperBars.length; i++) {
        var bestIndex = -1;
        var bestDist = Infinity;
        for (var j = 0; j < lowerBars.length; j++) {
            if (usedLower.has(j)) continue;
            var dist = Math.abs(upperBars[i] - lowerBars[j]);
            if (dist <= tolerance && dist < bestDist) {
                bestDist = dist;
                bestIndex = j;
            }
        }
        if (bestIndex < 0) continue;

        usedLower.add(bestIndex);
        var canonicalX = Math.round((upperBars[i] + lowerBars[bestIndex]) / 2);
        var upperEvidence = scoreSystemVerticalEvidence(pageImageData, upperItem.system, canonicalX);
        var lowerEvidence = scoreSystemVerticalEvidence(pageImageData, lowerItem.system, canonicalX);
        var bridgeEvidence = scoreInterSystemBridge(pageImageData, upperItem.system, lowerItem.system, canonicalX);
        var upperClass = classifySystemVerticalEvidence(upperEvidence, profile);
        var lowerClass = classifySystemVerticalEvidence(lowerEvidence, profile);
        var hasStrongAnchor = upperClass === 'strong' || lowerClass === 'strong';
        var hasUsableAnchor = hasStrongAnchor || upperClass === 'usable' || lowerClass === 'usable';
        var anchorScore = Math.max(upperEvidence, lowerEvidence);
        samples.push({
            x: canonicalX,
            upperEvidence: upperEvidence,
            lowerEvidence: lowerEvidence,
            anchorScore: anchorScore,
            bridgeEvidence: bridgeEvidence,
            supportCount: 2
        });

        if (!hasUsableAnchor && bridgeEvidence < profile.bridgeMin) {
            continue;
        }

        if (bridgeEvidence >= 0.45) bridgeCount++;
        if (hasStrongAnchor) strongAnchorCount++;
        if (hasUsableAnchor) usableAnchorCount++;
        weightedScore += 1 + 0.5 * upperEvidence + 0.5 * lowerEvidence + 1.25 * bridgeEvidence;
        matches.push(canonicalX);
    }

    return {
        matchedCount: matches.length,
        minCount: Math.min(upperBars.length, lowerBars.length),
        ratio: matches.length / Math.max(1, Math.min(upperBars.length, lowerBars.length)),
        tolerance: tolerance,
        matchedXs: matches,
        bridgeCount: bridgeCount,
        weightedScore: weightedScore,
        strongAnchorCount: strongAnchorCount,
        usableAnchorCount: usableAnchorCount,
        samples: samples
    };
}

function shouldMergeAdjacentFullScoreItems(pageImageData, upperItem, lowerItem, profile) {
    var evidence = computeAdjacentAlignmentEvidence(pageImageData, upperItem, lowerItem, profile);
    if (evidence.matchedCount === 0) return false;
    if (evidence.strongAnchorCount === 0 && evidence.bridgeCount === 0) return false;
    if (evidence.bridgeCount >= 2 && evidence.usableAnchorCount >= 2) return true;
    if (evidence.strongAnchorCount >= 2 && evidence.matchedCount >= 3 && evidence.ratio >= 0.35) return true;
    if (evidence.strongAnchorCount >= 1 && evidence.matchedCount >= 4 && evidence.ratio >= 0.45) return true;
    return false;
}

function buildFullScoreBarlinesFromSelection(pageImageData, selected, mergedSystem, profile) {
    profile = profile || buildDefaultBarlineProfile();
    var dominantSp = selected.reduce(function (maxSp, item) {
        return Math.max(maxSp, getSystemEstimatedSpatium(item.system));
    }, 4);
    var tolerance = Math.max(4, Math.round(0.75 * dominantSp));

    if (selected.length === 1) {
        var singleBars = [Math.round(mergedSystem.xs.x1)];
        getInteriorBarlines(selected[0].bxs).forEach(function (x) {
            if (classifySystemVerticalEvidence(scoreSystemVerticalEvidence(pageImageData, selected[0].system, x), profile) !== 'weak') {
                singleBars.push(x);
            }
        });
        singleBars.push(Math.round(mergedSystem.xs.x2));
        return clusterBarlineXs(singleBars, Math.max(3, Math.round(2.0 * dominantSp)));
    }

    var candidates = [];

    selected.forEach(function (item, index) {
        getInteriorBarlines(item.bxs).forEach(function (x) {
            candidates.push({
                x: x,
                itemIndex: index,
                system: item.system,
                verticalEvidence: scoreSystemVerticalEvidence(pageImageData, item.system, x)
            });
        });
    });

    var clusters = clusterFullScoreCandidates(candidates, tolerance);
    var accepted = [Math.round(mergedSystem.xs.x1)];

    clusters.forEach(function (cluster) {
        var sourceCount = new Set(cluster.members.map(function (m) { return m.itemIndex; })).size;
        var bridgeScore = 0;
        for (var i = 0; i < selected.length - 1; i++) {
            var clusterX = cluster.members.reduce(function (sum, member) { return sum + member.x; }, 0) / cluster.members.length;
            bridgeScore = Math.max(bridgeScore, scoreInterSystemBridge(pageImageData, selected[i].system, selected[i + 1].system, clusterX));
        }
        var strongAnchors = 0;
        var usableAnchors = 0;
        cluster.members.forEach(function (member) {
            var cls = classifySystemVerticalEvidence(member.verticalEvidence, profile);
            if (cls === 'strong') strongAnchors++;
            if (cls === 'strong' || cls === 'usable') usableAnchors++;
        });

        if (strongAnchors === 0 && bridgeScore < profile.bridgeMin) {
            return;
        }
        if (sourceCount < 2 && bridgeScore < 0.7) {
            return;
        }
        if (usableAnchors < 2 && bridgeScore < 0.62) {
            return;
        }

        var weightedSum = 0;
        var totalWeight = 0;
        cluster.members.forEach(function (member) {
            var weight = 1 + member.verticalEvidence;
            weightedSum += member.x * weight;
            totalWeight += weight;
        });
        var canonicalX = Math.round(weightedSum / Math.max(1, totalWeight));

        var perStaffSupport = 0;
        var perStaffStrong = 0;
        var fullBridgeCount = 0;
        for (var si = 0; si < selected.length; si++) {
            var matchedX = findNearestInteriorBarlineX(selected[si].bxs, canonicalX, tolerance);
            if (matchedX == null) continue;
            var supportScore = scoreSystemVerticalEvidence(pageImageData, selected[si].system, matchedX);
            var supportClass = classifySystemVerticalEvidence(supportScore, profile);
            if (supportClass === 'weak' || supportClass === 'none') continue;
            perStaffSupport++;
            if (supportClass === 'strong') perStaffStrong++;
        }
        for (var bi = 0; bi < selected.length - 1; bi++) {
            if (scoreInterSystemBridge(pageImageData, selected[bi].system, selected[bi + 1].system, canonicalX) >= profile.bridgeMin) {
                fullBridgeCount++;
            }
        }

        var requiredStaffSupport = selected.length <= 3 ? selected.length : selected.length - 1;
        var hasFullBridge = fullBridgeCount >= selected.length - 1;
        if (!hasFullBridge) {
            if (perStaffSupport < requiredStaffSupport) {
                return;
            }
            if (perStaffStrong < 1) {
                return;
            }
        } else if (perStaffStrong < 1 && strongAnchors < 1) {
            return;
        }

        accepted.push(canonicalX);
    });

    accepted.push(Math.round(mergedSystem.xs.x2));
    return clusterBarlineXs(accepted, Math.max(3, Math.round(2.0 * dominantSp)));
}

function systemLooksLikeMergedGrandStaff(system) {
    if (!system) return false;
    var xs = system.xs || { x1: 0, x2: 0 };
    var midX = Math.round((xs.x1 + xs.x2) / 2);
    var bounds = getSystemTopBottomAtX(system, midX);
    var height = bounds.bottom - bounds.top;
    var spatium = getSystemEstimatedSpatium(system);
    var lineCount = Math.max(
        (getSystemEnvelopeLines(system, 'left') || []).length,
        (getSystemEnvelopeLines(system, 'right') || []).length
    );
    if (!isFinite(height) || !isFinite(spatium) || spatium <= 0) return false;
    var heightInSp = height / spatium;
    return lineCount >= 8 && heightInSp >= 8.0 && heightInSp <= 17.0;
}

function canMergeAsGrandStaff(currentItem, nextItem) {
    if (!currentItem || !nextItem || !currentItem.system || !nextItem.system) {
        return false;
    }

    var currentSystem = currentItem.system;
    var nextSystem = nextItem.system;
    var currentXs = currentSystem.xs || { x1: 0, x2: 0 };
    var nextXs = nextSystem.xs || { x1: 0, x2: 0 };
    var dominantSpatium = Math.max(
        getSystemEstimatedSpatium(currentSystem),
        getSystemEstimatedSpatium(nextSystem),
        4
    );

    var overlapLeft = Math.max(currentXs.x1, nextXs.x1);
    var overlapRight = Math.min(currentXs.x2, nextXs.x2);
    var sampleX = overlapLeft <= overlapRight
        ? Math.round((overlapLeft + overlapRight) / 2)
        : Math.round((Math.max(currentXs.x1, nextXs.x1) + Math.min(currentXs.x2, nextXs.x2)) / 2);

    sampleX = Math.max(
        Math.min(sampleX, Math.max(currentXs.x2, nextXs.x2)),
        Math.min(currentXs.x1, nextXs.x1)
    );

    var currentBounds = getSystemTopBottomAtX(currentSystem, sampleX);
    var nextBounds = getSystemTopBottomAtX(nextSystem, sampleX);
    var currentHeightSp = (currentBounds.bottom - currentBounds.top) / dominantSpatium;
    var nextHeightSp = (nextBounds.bottom - nextBounds.top) / dominantSpatium;
    var gapSp = (nextBounds.top - currentBounds.bottom) / dominantSpatium;
    var mergedHeightSp = (nextBounds.bottom - currentBounds.top) / dominantSpatium;

    if (!isFinite(currentHeightSp) || !isFinite(nextHeightSp) || !isFinite(gapSp) || !isFinite(mergedHeightSp)) {
        return false;
    }

    if (currentHeightSp > 6.5 || nextHeightSp > 6.5) {
        return false;
    }

    if (gapSp < -0.75 || gapSp > 9.0) {
        return false;
    }

    if (mergedHeightSp < 8.0 || mergedHeightSp > 17.0) {
        return false;
    }

    return true;
}

function buildMergedSystemFromSelection(selected) {
    if (!selected || selected.length < 2) {
        return null;
    }

    selected.sort(function (a, b) { return getSystemSortTop(a.system) - getSystemSortTop(b.system); });
    var first = selected[0].system;
    var last = selected[selected.length - 1].system;
    var firstLeft = getRepresentativeSystemLines(first, 'left');
    var firstRight = getRepresentativeSystemLines(first, 'right');
    var lastLeft = getRepresentativeSystemLines(last, 'left');
    var lastRight = getRepresentativeSystemLines(last, 'right');
    if (!firstLeft || !firstRight || !lastLeft || !lastRight) {
        return null;
    }

    var dominantSpatium = 0;
    selected.forEach(function (item) {
        dominantSpatium = Math.max(dominantSpatium, getSystemEstimatedSpatium(item.system));
    });
    if (!dominantSpatium) dominantSpatium = 8;

    return {
        system: {
            cs: [
                Math.round((firstLeft[0] + firstRight[0]) / 2),
                Math.round((lastLeft[lastLeft.length - 1] + lastRight[lastRight.length - 1]) / 2)
            ],
            csl: [Math.round(firstLeft[0]), Math.round(lastLeft[lastLeft.length - 1])],
            csr: [Math.round(firstRight[0]), Math.round(lastRight[lastRight.length - 1])],
            xs: {
                x1: Math.min.apply(null, selected.map(function (item) { return getSystemBoundaryXs(item.system, item.bxs).x1; })),
                x2: Math.max.apply(null, selected.map(function (item) { return getSystemBoundaryXs(item.system, item.bxs).x2; }))
            }
        },
        dominantSpatium: dominantSpatium
    };
}

function countLongestConsecutiveIndices(indices) {
    if (!Array.isArray(indices) || !indices.length) return 0;
    var sorted = indices.slice().sort(function (a, b) { return a - b; });
    var best = 1;
    var current = 1;
    for (var i = 1; i < sorted.length; i++) {
        if (sorted[i] === sorted[i - 1] + 1) {
            current++;
            if (current > best) best = current;
        } else if (sorted[i] !== sorted[i - 1]) {
            current = 1;
        }
    }
    return best;
}

function getSelectionSystemInfo(selection) {
    if (!Array.isArray(selection) || !selection.length) return null;

    var mergeInfo = selection.length > 1 ? buildMergedSystemFromSelection(selection.slice()) : null;
    var system = mergeInfo ? mergeInfo.system : cloneSystemForGeometrySeed(selection[0].system);
    var dominantSp = mergeInfo ? mergeInfo.dominantSpatium : getSystemEstimatedSpatium(selection[0].system);
    if (!dominantSp) dominantSp = 8;

    var x1 = Math.min.apply(null, selection.map(function (item) {
        return getSystemBoundaryXs(item.system, item.bxs).x1;
    }));
    var x2 = Math.max.apply(null, selection.map(function (item) {
        return getSystemBoundaryXs(item.system, item.bxs).x2;
    }));
    system.xs = {
        x1: Math.round(x1),
        x2: Math.round(x2)
    };

    var sampleX = Math.round(system.xs.x1);
    var top = Infinity;
    var bottom = -Infinity;
    selection.forEach(function (item) {
        var bounds = getSystemTopBottomAtX(item.system, sampleX);
        if (bounds.top < top) top = bounds.top;
        if (bounds.bottom > bottom) bottom = bounds.bottom;
    });
    if (!isFinite(top) || !isFinite(bottom)) {
        var fallback = getSystemTopBottomAtX(system, Math.round((system.xs.x1 + system.xs.x2) / 2));
        top = fallback.top;
        bottom = fallback.bottom;
    }

    return {
        system: system,
        dominantSpatium: dominantSp,
        top: Math.round(top),
        bottom: Math.round(bottom)
    };
}

function measureVerticalRunAtX(pageImageData, x, top, bottom, options) {
    options = options || {};
    var threshold = typeof options.threshold === 'number' ? options.threshold : 170;
    var bandHalfWidth = Math.max(0, Math.round(options.bandHalfWidth || 0));
    var driftRadius = Math.max(0, Math.round(options.driftRadius || 0));
    var maxHole = Math.max(0, Math.round(options.maxHole || 0));
    var sideDx = Math.max(2, Math.round(options.sideDx || 3));
    var edgeWindow = Math.max(2, Math.round(options.edgeWindow || 4));
    var pixelHeight = Math.floor(pageImageData.pixelData.length / pageImageData.stride);
    var clampedTop = Math.max(0, Math.round(top));
    var clampedBottom = Math.min(pixelHeight - 1, Math.round(bottom));
    if (clampedBottom <= clampedTop) {
        return {
            score: 0,
            darkRatio: 0,
            connectivity: 0,
            contrast: 0,
            topTouch: 0,
            bottomTouch: 0,
            start: clampedTop,
            end: clampedTop,
            span: 0
        };
    }

    var totalRows = clampedBottom - clampedTop + 1;
    var darkCount = 0;
    var bestStart = clampedTop;
    var bestEnd = clampedTop;
    var bestSpan = 0;
    var currentStart = null;
    var currentLastDark = null;

    for (var row = clampedTop; row <= clampedBottom; row++) {
        var dark = isDarkInVerticalBand(pageImageData, x, row, threshold, bandHalfWidth, driftRadius);
        if (dark) {
            darkCount++;
            if (currentStart === null) {
                currentStart = row;
            }
            currentLastDark = row;
            continue;
        }

        if (currentStart !== null && currentLastDark !== null && (row - currentLastDark) <= maxHole) {
            continue;
        }

        if (currentStart !== null && currentLastDark !== null) {
            var span = currentLastDark - currentStart + 1;
            if (span > bestSpan) {
                bestSpan = span;
                bestStart = currentStart;
                bestEnd = currentLastDark;
            }
        }
        currentStart = null;
        currentLastDark = null;
    }

    if (currentStart !== null && currentLastDark !== null) {
        var trailingSpan = currentLastDark - currentStart + 1;
        if (trailingSpan > bestSpan) {
            bestSpan = trailingSpan;
            bestStart = currentStart;
            bestEnd = currentLastDark;
        }
    }

    var topEdgeBottom = Math.min(clampedBottom, clampedTop + edgeWindow - 1);
    var bottomEdgeTop = Math.max(clampedTop, clampedBottom - edgeWindow + 1);
    var topTouch = getVerticalOverlapLength(bestStart, bestEnd, clampedTop, topEdgeBottom) / Math.max(1, topEdgeBottom - clampedTop + 1);
    var bottomTouch = getVerticalOverlapLength(bestStart, bestEnd, bottomEdgeTop, clampedBottom) / Math.max(1, clampedBottom - bottomEdgeTop + 1);
    var darkRatio = darkCount / totalRows;
    var connectivity = bestSpan / totalRows;
    var centerBright = averageColumnBrightness(pageImageData, x, clampedTop, clampedBottom);
    var leftBright = averageColumnBrightness(pageImageData, x - sideDx, clampedTop, clampedBottom);
    var rightBright = averageColumnBrightness(pageImageData, x + sideDx, clampedTop, clampedBottom);
    var contrast = Math.max(0, ((leftBright + rightBright) * 0.5 - centerBright) / 255);
    var score = connectivity * 0.45 + darkRatio * 0.25 + contrast * 0.15 + Math.min(topTouch, bottomTouch) * 0.15;

    return {
        score: score,
        darkRatio: darkRatio,
        connectivity: connectivity,
        contrast: contrast,
        topTouch: topTouch,
        bottomTouch: bottomTouch,
        start: bestStart,
        end: bestEnd,
        span: bestSpan
    };
}

function detectLeftMarkerComponents(pageImageData, info) {
    var dominantSp = info.dominantSpatium;
    var width = pageImageData.width;
    var x1 = info.system.xs.x1;
    var zoneStart = Math.max(1, Math.round(x1 - 3.0 * dominantSp));
    var zoneEnd = Math.min(width - 2, Math.round(Math.min(x1 + 20 * dominantSp, width * 0.35)));
    if (zoneEnd <= zoneStart) {
        zoneEnd = Math.min(width - 2, zoneStart + Math.max(12, Math.round(12 * dominantSp)));
    }

    var columnCandidates = [];
    for (var x = zoneStart; x <= zoneEnd; x++) {
        var metrics = measureVerticalRunAtX(pageImageData, x, info.top - 0.40 * dominantSp, info.bottom + 0.40 * dominantSp, {
            threshold: 178,
            bandHalfWidth: Math.max(1, Math.round(0.22 * dominantSp)),
            driftRadius: Math.max(1, Math.round(0.28 * dominantSp)),
            maxHole: Math.max(2, Math.round(1.0 * dominantSp)),
            sideDx: Math.max(2, Math.round(0.8 * dominantSp)),
            edgeWindow: Math.max(3, Math.round(0.9 * dominantSp))
        });

        if (metrics.connectivity < 0.48 || metrics.darkRatio < 0.24) continue;
        if (metrics.topTouch < 0.12 || metrics.bottomTouch < 0.12) continue;

        columnCandidates.push({
            x: x,
            metrics: metrics,
            columnScore: metrics.score + Math.min(metrics.topTouch, metrics.bottomTouch) * 0.10
        });
    }

    if (!columnCandidates.length) return [];

    var clusters = [];
    var current = [columnCandidates[0]];
    var maxGap = Math.max(1, Math.round(0.35 * dominantSp));
    for (var i = 1; i < columnCandidates.length; i++) {
        if (columnCandidates[i].x - current[current.length - 1].x <= maxGap) {
            current.push(columnCandidates[i]);
        } else {
            clusters.push(current);
            current = [columnCandidates[i]];
        }
    }
    clusters.push(current);

    return clusters.map(function (cluster) {
        var weightedX = 0;
        var weightSum = 0;
        var bestMetrics = cluster[0].metrics;
        var scoreSum = 0;
        var darkRatioSum = 0;
        var connectivitySum = 0;
        var contrastSum = 0;
        var topTouchSum = 0;
        var bottomTouchSum = 0;
        var yMin = Infinity;
        var yMax = -Infinity;

        cluster.forEach(function (entry) {
            var weight = Math.max(0.01, entry.columnScore);
            weightedX += entry.x * weight;
            weightSum += weight;
            scoreSum += entry.columnScore;
            darkRatioSum += entry.metrics.darkRatio;
            connectivitySum += entry.metrics.connectivity;
            contrastSum += entry.metrics.contrast;
            topTouchSum += entry.metrics.topTouch;
            bottomTouchSum += entry.metrics.bottomTouch;
            if (entry.metrics.score > bestMetrics.score) {
                bestMetrics = entry.metrics;
            }
            if (entry.metrics.start < yMin) yMin = entry.metrics.start;
            if (entry.metrics.end > yMax) yMax = entry.metrics.end;
        });

        var componentWidth = cluster[cluster.length - 1].x - cluster[0].x + 1;
        var componentSpan = yMax - yMin + 1;
        var avgDarkRatio = darkRatioSum / cluster.length;
        var avgConnectivity = connectivitySum / cluster.length;
        var avgContrast = contrastSum / cluster.length;
        var avgTopTouch = topTouchSum / cluster.length;
        var avgBottomTouch = bottomTouchSum / cluster.length;
        var expectedWidth = Math.max(2, Math.round(0.9 * dominantSp));
        var widthPenalty = Math.abs(componentWidth - expectedWidth) / Math.max(expectedWidth, 1);
        var leftBias = (cluster[0].x - zoneStart) / Math.max(1, zoneEnd - zoneStart);
        var componentScore =
            avgConnectivity * 0.30 +
            avgDarkRatio * 0.24 +
            avgContrast * 0.10 +
            Math.min(avgTopTouch, avgBottomTouch) * 0.16 +
            Math.min(1, componentSpan / Math.max(1, info.bottom - info.top + 1)) * 0.12 +
            Math.min(1, componentWidth / Math.max(1, expectedWidth)) * 0.08 -
            Math.max(0, widthPenalty - 0.75) * 0.06 -
            leftBias * 0.03;

        return {
            x: Math.round(weightedX / Math.max(1e-6, weightSum)),
            xMin: cluster[0].x,
            xMax: cluster[cluster.length - 1].x,
            width: componentWidth,
            yMin: yMin,
            yMax: yMax,
            span: componentSpan,
            score: componentScore,
            metrics: {
                score: bestMetrics.score,
                darkRatio: avgDarkRatio,
                connectivity: avgConnectivity,
                contrast: avgContrast,
                topTouch: avgTopTouch,
                bottomTouch: avgBottomTouch
            },
            valid: avgConnectivity >= 0.60 &&
                avgDarkRatio >= 0.30 &&
                avgContrast >= 0.02 &&
                avgTopTouch >= 0.22 &&
                avgBottomTouch >= 0.22 &&
                componentSpan >= Math.round(0.72 * (info.bottom - info.top + 1)) &&
                componentWidth >= 1 &&
                componentWidth <= Math.max(10, Math.round(1.75 * dominantSp))
        };
    }).sort(function (a, b) {
        return b.score - a.score;
    });
}

function findLeftSystemMarkerForSelection(pageImageData, selection) {
    var info = getSelectionSystemInfo(selection);
    if (!info) return null;

    var components = detectLeftMarkerComponents(pageImageData, info);
    if (!components.length) return null;

    var best = components[0];
    best.system = info.system;
    best.top = info.top;
    best.bottom = info.bottom;
    best.dominantSpatium = info.dominantSpatium;
    best.components = components.slice(0, 6).map(function (component) {
        return {
            x: component.x,
            xMin: component.xMin,
            xMax: component.xMax,
            width: component.width,
            span: component.span,
            score: Math.round(component.score * 1000) / 1000,
            valid: component.valid
        };
    });
    return best;
}

function scoreStaffBarlineSegmentAtX(pageImageData, system, x) {
    var spatium = getSystemEstimatedSpatium(system);
    var bounds = getSystemTopBottomAtX(system, x);
    var metrics = measureVerticalRunAtX(
        pageImageData,
        x,
        bounds.top - 0.30 * spatium,
        bounds.bottom + 0.30 * spatium,
        {
            threshold: 168,
            bandHalfWidth: Math.max(0, Math.round(0.18 * spatium)),
            driftRadius: Math.max(1, Math.round(0.22 * spatium)),
            maxHole: Math.max(1, Math.round(0.60 * spatium)),
            sideDx: Math.max(2, Math.round(0.7 * spatium)),
            edgeWindow: Math.max(2, Math.round(0.75 * spatium))
        }
    );
    var edgeCoverage = Math.min(metrics.topTouch, metrics.bottomTouch);
    var score = metrics.score;
    if (metrics.topTouch < 0.20 || metrics.bottomTouch < 0.20) {
        score = Math.min(score, 0.54);
    } else {
        score += edgeCoverage * 0.10;
    }
    metrics.edgeCoverage = edgeCoverage;
    metrics.score = score;
    return metrics;
}

function buildFullScoreGroupsFromLeftMarkers(pageImageData, items, debugInfo) {
    var groups = [];
    var decisions = [];

    for (var start = 0; start < items.length;) {
        var best = null;
        for (var end = start; end < items.length; end++) {
            var selection = items.slice(start, end + 1);
            var marker = findLeftSystemMarkerForSelection(pageImageData, selection);
            var selectionScore = marker ? marker.score + Math.min(0.12, 0.03 * (selection.length - 1)) : -Infinity;
            decisions.push({
                pair: [start, end],
                kind: 'left_marker',
                merged: !!(marker && marker.valid),
                markerX: marker ? marker.x : null,
                score: marker ? Math.round(marker.score * 1000) / 1000 : null
            });

            if (!marker || !marker.valid) {
                if (end > start) break;
                continue;
            }

            // A continuous left system marker defines the complete system.
            // Small score fluctuations must not prefer a shorter strip.
            if (!best || end > best.end) {
                best = {
                    items: selection,
                    end: end,
                    marker: marker,
                    selectionScore: selectionScore
                };
            }
        }

        if (!best) {
            var fallbackMarker = findLeftSystemMarkerForSelection(pageImageData, [items[start]]);
            best = {
                items: [items[start]],
                end: start,
                marker: fallbackMarker || {
                    x: Math.round(getSystemBoundaryXs(items[start].system, items[start].bxs).x1),
                    score: 0,
                    metrics: {
                        connectivity: 0,
                        darkRatio: 0,
                        contrast: 0,
                        topTouch: 0,
                        bottomTouch: 0
                    },
                    valid: false
                },
                selectionScore: fallbackMarker ? fallbackMarker.score : 0
            };
        }

        groups.push(best);
        start = best.end + 1;
    }

    if (debugInfo) {
        debugInfo.mergeDecisions = decisions;
    }
    return groups;
}

function detectFullScoreBarlinesForGroup(pageImageData, groupInfo) {
    var selection = groupInfo.items;
    var systemInfo = getSelectionSystemInfo(selection);
    if (!systemInfo) return null;

    var dominantSp = systemInfo.dominantSpatium;
    var leftX = groupInfo.marker && typeof groupInfo.marker.x === 'number'
        ? Math.round(groupInfo.marker.x)
        : Math.round(systemInfo.system.xs.x1);
    var rightX = Math.round(systemInfo.system.xs.x2);
    var groupSystem = cloneSystemForGeometrySeed(systemInfo.system);
    groupSystem.xs.x1 = leftX;
    groupSystem.xs.x2 = rightX;

    var searchStart = Math.max(leftX + Math.round(1.5 * dominantSp), leftX + 2);
    var searchEnd = Math.max(searchStart, rightX - Math.round(1.5 * dominantSp));
    var minGap = Math.max(3, Math.round(2.0 * dominantSp));
    var candidates = [];

    for (var x = searchStart; x <= searchEnd; x++) {
        var fullMetrics = measureVerticalRunAtX(
            pageImageData,
            x,
            systemInfo.top - 0.35 * dominantSp,
            systemInfo.bottom + 0.35 * dominantSp,
            {
                threshold: 168,
                bandHalfWidth: Math.max(0, Math.round(0.18 * dominantSp)),
                driftRadius: Math.max(1, Math.round(0.25 * dominantSp)),
                maxHole: Math.max(2, Math.round(0.8 * dominantSp)),
                sideDx: Math.max(2, Math.round(0.9 * dominantSp)),
                edgeWindow: Math.max(3, Math.round(0.9 * dominantSp))
            }
        );

        var usableIndices = [];
        var strongIndices = [];
        var supportScoreSum = 0;
        var bridgeCount = 0;

        for (var i = 0; i < selection.length; i++) {
            var support = scoreStaffBarlineSegmentAtX(pageImageData, selection[i].system, x);
            supportScoreSum += support.score;
            if (support.score >= 0.56) usableIndices.push(i);
            if (support.score >= 0.72) strongIndices.push(i);
        }

        for (var bi = 0; bi < selection.length - 1; bi++) {
            var bridgeScore = scoreInterSystemBridge(pageImageData, selection[bi].system, selection[bi + 1].system, x);
            if (bridgeScore >= 0.42) bridgeCount++;
        }

        var usableRatio = selection.length ? usableIndices.length / selection.length : 0;
        var strongRatio = selection.length ? strongIndices.length / selection.length : 0;
        var longestRunRatio = selection.length ? countLongestConsecutiveIndices(usableIndices) / selection.length : 0;
        var bridgeRatio = selection.length > 1 ? bridgeCount / (selection.length - 1) : 1;
        var averageSupport = selection.length ? supportScoreSum / selection.length : 0;
        var fullStrong = fullMetrics.connectivity >= 0.78 &&
            fullMetrics.darkRatio >= 0.38 &&
            fullMetrics.contrast >= 0.04 &&
            fullMetrics.topTouch >= 0.35 &&
            fullMetrics.bottomTouch >= 0.35;
        var segmentedStrong = strongIndices.length >= 2 &&
            countLongestConsecutiveIndices(usableIndices) >= Math.max(2, Math.ceil(selection.length * 0.5));
        var segmentedUsable = usableIndices.length >= Math.max(2, Math.ceil(selection.length * 0.6)) &&
            bridgeCount >= Math.max(1, Math.ceil((selection.length - 1) * 0.35));

        if (!fullStrong && !segmentedStrong && !segmentedUsable) {
            continue;
        }

        candidates.push({
            x: x,
            score: fullMetrics.score * 0.42 + usableRatio * 0.20 + longestRunRatio * 0.18 + strongRatio * 0.12 + bridgeRatio * 0.08 + averageSupport * 0.05,
            fullMetrics: fullMetrics,
            usableIndices: usableIndices.slice(),
            strongIndices: strongIndices.slice(),
            bridgeCount: bridgeCount
        });
    }

    candidates.sort(function (a, b) { return b.score - a.score; });
    var accepted = [leftX, rightX];
    var acceptedDebug = [];
    var acceptedSet = new Set();
    for (var ci = 0; ci < candidates.length; ci++) {
        var cand = candidates[ci];
        var tooClose = accepted.some(function (existingX) {
            return Math.abs(existingX - cand.x) < minGap;
        });
        if (tooClose) continue;
        accepted.push(cand.x);
        acceptedSet.add(cand.x);
        acceptedDebug.push({
            x: cand.x,
            score: Math.round(cand.score * 1000) / 1000,
            usable: cand.usableIndices.slice(),
            strong: cand.strongIndices.slice(),
            bridgeCount: cand.bridgeCount,
            connectivity: Math.round(cand.fullMetrics.connectivity * 1000) / 1000,
            darkRatio: Math.round(cand.fullMetrics.darkRatio * 1000) / 1000
        });
    }

    var candidateDebug = candidates.slice(0, 80).map(function (cand) {
        return {
            x: cand.x,
            accepted: acceptedSet.has(cand.x),
            score: Math.round(cand.score * 1000) / 1000,
            usable: cand.usableIndices.slice(),
            strong: cand.strongIndices.slice(),
            bridgeCount: cand.bridgeCount,
            connectivity: Math.round(cand.fullMetrics.connectivity * 1000) / 1000,
            darkRatio: Math.round(cand.fullMetrics.darkRatio * 1000) / 1000,
            contrast: Math.round(cand.fullMetrics.contrast * 1000) / 1000,
            topTouch: Math.round(cand.fullMetrics.topTouch * 1000) / 1000,
            bottomTouch: Math.round(cand.fullMetrics.bottomTouch * 1000) / 1000
        };
    });

    return {
        system: groupSystem,
        bxs: accepted.sort(function (a, b) { return a - b; }),
        debug: acceptedDebug,
        candidateDebug: candidateDebug,
        bounds: {
            top: systemInfo.top,
            bottom: systemInfo.bottom,
            leftX: leftX,
            rightX: rightX
        }
    };
}

function normalizePageToPianoSystems(pageData, pageImageData) {
    if (!pageData || !Array.isArray(pageData.cxs) || !Array.isArray(pageData.bxs) || pageData.cxs.length === 0) {
        return false;
    }

    var items = pageData.cxs.map(function (system, index) {
        var seededSystem = cloneSystemForGeometrySeed(system);
        applyExistingBoundaryXs(seededSystem, pageData.bxs && pageData.bxs[index]);
        if (typeof BarlineDetectV2 !== 'undefined' &&
            !systemLooksLikeMergedGrandStaff(seededSystem) &&
            systemSupportsRenderGeometryFit(seededSystem)) {
            var renderGeometry = BarlineDetectV2.buildRenderGeometry(
                seededSystem,
                pageImageData.pixelData,
                pageImageData.stride,
                pageImageData.width
            );
            if (renderGeometry) {
                seededSystem = applyRenderGeometryToSystem(seededSystem, renderGeometry, {
                    fixedXs: getSystemBoundaryXs(seededSystem, pageData.bxs && pageData.bxs[index])
                });
            }
        }
        return {
            system: seededSystem,
            bxs: Array.isArray(pageData.bxs[index]) ? pageData.bxs[index].slice() : []
        };
    }).sort(function (a, b) {
        return getSystemSortTop(a.system) - getSystemSortTop(b.system);
    });

    var normalizedCxs = [];
    var normalizedBxs = [];
    var changed = false;

    function detectForSystem(system, priorBxs) {
        var detected = detectMergedSystemBarlines(pageImageData, system, getSystemEstimatedSpatium(system));
        if (!Array.isArray(priorBxs) || priorBxs.length !== detected.length) {
            changed = true;
            return detected;
        }
        for (var bi = 0; bi < detected.length; bi++) {
            if (Math.round(Math.abs(priorBxs[bi])) !== Math.round(Math.abs(detected[bi]))) {
                changed = true;
                break;
            }
        }
        return detected;
    }

    for (var i = 0; i < items.length; i++) {
        var current = items[i];
        var currentMerged = systemLooksLikeMergedGrandStaff(current.system);
        if (currentMerged || i === items.length - 1) {
            normalizedCxs.push(current.system);
            normalizedBxs.push(detectForSystem(current.system, current.bxs));
            continue;
        }

        var next = items[i + 1];
        if (systemLooksLikeMergedGrandStaff(next.system)) {
            normalizedCxs.push(current.system);
            normalizedBxs.push(detectForSystem(current.system, current.bxs));
            continue;
        }

        if (!canMergeAsGrandStaff(current, next)) {
            normalizedCxs.push(current.system);
            normalizedBxs.push(detectForSystem(current.system, current.bxs));
            continue;
        }

        var mergeInfo = buildMergedSystemFromSelection([current, next]);
        if (!mergeInfo) {
            normalizedCxs.push(current.system);
            normalizedBxs.push(detectForSystem(current.system, current.bxs));
            continue;
        }

        normalizedCxs.push(mergeInfo.system);
        normalizedBxs.push(detectForSystem(mergeInfo.system, current.bxs));
        changed = true;
        i += 1;
    }

    if (!changed) {
        return false;
    }

    pageData.cxs = normalizedCxs;
    pageData.bxs = normalizedBxs;
    return true;
}

function normalizePageToFullScoreSystems(pageData, pageImageData, debugInfo) {
    if (!pageData || !Array.isArray(pageData.cxs) || !Array.isArray(pageData.bxs) || pageData.cxs.length === 0) {
        return false;
    }

    var rawItems = expandSystemsToStaffItems(pageData.cxs, pageData.bxs);
    if (!rawItems.length) return false;

    var items = rawItems.map(function (item, index) {
        var seededSystem = cloneSystemForGeometrySeed(item.system);
        applyExistingBoundaryXs(seededSystem, item.bxs);
        if (typeof BarlineDetectV2 !== 'undefined' && systemSupportsRenderGeometryFit(seededSystem)) {
            var renderGeometry = BarlineDetectV2.buildRenderGeometry(seededSystem, pageImageData.pixelData, pageImageData.stride, pageImageData.width);
            if (renderGeometry) {
                seededSystem = applyRenderGeometryToSystem(seededSystem, renderGeometry, {
                    fixedXs: getSystemBoundaryXs(seededSystem, item.bxs)
                });
            }
        }
        return {
            groupIndex: index,
            system: seededSystem,
            bxs: Array.isArray(item.bxs) ? item.bxs.slice() : []
        };
    });

    if (debugInfo) {
        debugInfo.rawItemCount = items.length;
        debugInfo.finalGroupReports = [];
        debugInfo.clusters = [];
        debugInfo.leftMarkers = [];
    }

    var groups = buildFullScoreGroupsFromLeftMarkers(pageImageData, items, debugInfo);
    var normalizedCxs = [];
    var normalizedBxs = [];

    groups.forEach(function (groupInfo) {
        var detected = detectFullScoreBarlinesForGroup(pageImageData, groupInfo);
        if (!detected) return;
        normalizedCxs.push(detected.system);
        normalizedBxs.push(detected.bxs);
        if (debugInfo) {
            debugInfo.leftMarkers.push({
                groupIndices: groupInfo.items.map(function (item) { return item.groupIndex; }),
                top: groupInfo.marker ? groupInfo.marker.top : detected.bounds.top,
                bottom: groupInfo.marker ? groupInfo.marker.bottom : detected.bounds.bottom,
                x: groupInfo.marker ? groupInfo.marker.x : detected.bounds.leftX,
                valid: !!(groupInfo.marker && groupInfo.marker.valid),
                components: groupInfo.marker && Array.isArray(groupInfo.marker.components)
                    ? groupInfo.marker.components.map(function (component) {
                        return {
                            x: component.x,
                            xMin: component.xMin,
                            xMax: component.xMax,
                            width: component.width,
                            span: component.span,
                            score: component.score,
                            valid: !!component.valid
                        };
                    })
                    : []
            });
            debugInfo.finalGroupReports.push({
                groupIndices: groupInfo.items.map(function (item) { return item.groupIndex; }),
                leftMarker: groupInfo.marker ? {
                    x: groupInfo.marker.x,
                    score: Math.round(groupInfo.marker.score * 1000) / 1000,
                    valid: !!groupInfo.marker.valid
                } : null,
                clusterDecisions: detected.debug,
                candidates: detected.candidateDebug,
                bounds: detected.bounds,
                bxs: detected.bxs.slice()
            });
        }
    });

    if (!normalizedCxs.length) {
        return false;
    }

    var normalizedPage = { cxs: normalizedCxs, bxs: normalizedBxs };
    mergeOverlappingStaffSystems$$module$synpdf(normalizedPage);
    normalizedCxs = normalizedPage.cxs;
    normalizedBxs = normalizedPage.bxs;

    if (debugInfo) {
        debugInfo.groups = groups.map(function (groupInfo) {
            return groupInfo.items.map(function (item) { return item.groupIndex; });
        });
        debugInfo.firstPassGroups = debugInfo.groups.slice();
    }

    var currentCxs = pageData.cxs || [];
    var currentBxs = pageData.bxs || [];
    var changed = normalizedCxs.length !== currentCxs.length || normalizedBxs.length !== currentBxs.length;
    if (!changed) {
        changed = normalizedBxs.some(function (bars, idx) {
            var prior = currentBxs[idx] || [];
            if (prior.length !== bars.length) return true;
            for (var j = 0; j < bars.length; j++) {
                if (Math.round(Math.abs(prior[j])) !== Math.round(Math.abs(bars[j]))) return true;
            }
            return false;
        });
    }

    if (!changed) {
        changed = normalizedCxs.some(function (system, idx) {
            var prior = currentCxs[idx];
            if (!prior || !prior.xs || !system.xs) return true;
            return Math.round(prior.xs.x1) !== Math.round(system.xs.x1) ||
                Math.round(prior.xs.x2) !== Math.round(system.xs.x2) ||
                Math.round(getSystemSortTop(prior)) !== Math.round(getSystemSortTop(system));
        });
    }

    if (!changed) return false;

    pageData.cxs = normalizedCxs;
    pageData.bxs = normalizedBxs;
    return true;
}

function scanDivisiGroupCandidates(image) {
    if (typeof countPix$$module$synpdf !== 'function' || typeof createPageAnalysis$$module$synpdf !== 'function') return [];
    var previous = { onestf: opt$$module$synpdf.onestf, band: opt$$module$synpdf.staffScanBand,
        skip: skipn$$module$synpdf, white: witArr$$module$synpdf, spatium: spatium$$module$synpdf };
    var canvas = { width: image.width, height: Math.floor(image.pixelData.length / image.stride),
        getContext: function () { return { getImageData: function () { return { data: image.pixelData }; } }; } };
    try {
        opt$$module$synpdf.onestf = 0;
        delete opt$$module$synpdf.staffScanBand;
        skipn$$module$synpdf = 0;
        var baseAnalysis = image.analysis || createPageAnalysis$$module$synpdf(canvas);
        var scanAnalysis = baseAnalysis ? Object.assign({}, baseAnalysis, { skipBarlines: true }) : undefined;
        return countPix$$module$synpdf(canvas, 0, scanAnalysis).cxs || [];
    } finally {
        opt$$module$synpdf.onestf = previous.onestf;
        opt$$module$synpdf.staffScanBand = previous.band;
        skipn$$module$synpdf = previous.skip;
        witArr$$module$synpdf = previous.white;
        spatium$$module$synpdf = previous.spatium;
    }
}

function normalizeDivisiStaff(system, image) {
    if (!Array.isArray(system.cs) || system.cs.length === 5 || system.cs.length < 4 || system.cs.length > 7) return system;
    // Resolve extra staff/ledger candidates from pixels, without CNN inference.
    var geometry = BarlineDetectV2.buildRenderGeometry(system, image.pixelData, image.stride, image.width);
    if (!geometry || geometry.left.lines.length !== 5 || geometry.right.lines.length !== 5) return system;
    return applyRenderGeometryToSystem(cloneSystemForGeometrySeed(system), geometry, { expandSparse: true, fixedXs: system.xs });
}

function divisiStaffSpacing(system) {
    var gaps = system.cs.slice(1).map(function (y, i) { return y - system.cs[i]; }).filter(function (gap) { return gap > 0; });
    gaps.sort(function (a, b) { return a - b; });
    return gaps[Math.floor(gaps.length / 2)] || 0;
}

function divisiProposalPairs(items, candidates) {
    var pairs = new Set();
    candidates.forEach(function (candidate) {
        if (!Array.isArray(candidate.cs) || candidate.cs.length < 8 || !candidate.xs) return;
        var top = Math.min.apply(null, candidate.cs), bottom = Math.max.apply(null, candidate.cs);
        var members = [];
        items.forEach(function (item, index) {
            var system = item.system, first = system.cs[0], last = system.cs.slice(-1)[0];
            var tolerance = divisiStaffSpacing(system);
            var overlap = Math.min(system.xs.x2, candidate.xs.x2) - Math.max(system.xs.x1, candidate.xs.x1);
            if (first >= top - tolerance && last <= bottom + tolerance &&
                overlap >= 0.85 * (system.xs.x2 - system.xs.x1)) members.push(index);
        });
        if (members.length < 2 || members.length > 3 || members.some(function (index, i) { return i && index !== members[i - 1] + 1; })) return;
        for (var i = 1; i < members.length; i++) pairs.add(members[i - 1] + ':' + members[i]);
    });
    return pairs;
}

// Discover simultaneous staves from pixels before asking the single-staff CNN.
function findDivisiBridges(upper, lower, image, minimumBridges) {
    minimumBridges = minimumBridges || 2;
    if (!upper || !lower || !upper.xs || !lower.xs ||
        !Array.isArray(upper.cs) || !Array.isArray(lower.cs) ||
        upper.cs.length < 4 || upper.cs.length > 7 || lower.cs.length < 4 || lower.cs.length > 7) return [];
    // Use the measured spacing here; the general estimator clamps tiny cue staves.
    var spA = divisiStaffSpacing(upper), spB = divisiStaffSpacing(lower);
    var sp = Math.max(spA, spB);
    if (!(sp > 0) || Math.min(spA, spB) / sp < 0.8) return [];
    var widthA = upper.xs.x2 - upper.xs.x1, widthB = lower.xs.x2 - lower.xs.x1;
    if (Math.min(widthA, widthB) / Math.max(widthA, widthB) < 0.85 ||
        Math.abs(upper.xs.x1 - lower.xs.x1) > 4 * sp || Math.abs(upper.xs.x2 - lower.xs.x2) > 4 * sp) return [];
    var mid = (Math.max(upper.xs.x1, lower.xs.x1) + Math.min(upper.xs.x2, lower.xs.x2)) / 2;
    var a = getSystemTopBottomAtX(upper, mid), b = getSystemTopBottomAtX(lower, mid);
    var gap = (b.top - a.bottom) / sp;
    if (gap < 1 || gap > 12 || (a.bottom - a.top) / sp > 5.5 || (b.bottom - b.top) / sp > 5.5) return [];
    var pixelData = image.pixelData;
    var stride = image.stride;
    var imgWidth = image.width;
    var height = Math.floor(pixelData.length / stride);
    var rgbSums = image.analysis && image.analysis.rgbSums ? image.analysis.rgbSums : null;
    var step = Math.max(3, Math.round(sp * 0.6));
    var bridges = [], bridgeScores = [];
    // Ignore brackets/clefs and structural endpoints: require multiple interior bridges.
    var startX = Math.ceil(Math.max(upper.xs.x1, lower.xs.x1) + 3 * sp);
    var endX = Math.min(upper.xs.x2, lower.xs.x2, imgWidth - step) - 3 * sp;
    for (var x = startX; x < endX; x++) {
        var top = getSystemTopBottomAtX(upper, x), bottom = getSystemTopBottomAtX(lower, x);
        var y1 = Math.max(0, Math.round(top.top)), y2 = Math.min(height - 1, Math.round(bottom.bottom));
        var gapTop = Math.round(top.bottom) + 1, gapBottom = Math.round(bottom.top) - 1;
        var gapLen = Math.max(1, gapBottom - gapTop + 1);
        var maxGapMisses = Math.floor(gapLen * 0.1 + 1e-9);
        var hasLeft1 = x - 1 >= 0 && x - 1 < imgWidth;
        var hasMid = x >= 0 && x < imgWidth;
        var hasRight1 = x + 1 >= 0 && x + 1 < imgWidth;
        var hasLeftStep = x - step >= 0 && x - step < imgWidth;
        var hasRightStep = x + step >= 0 && x + step < imgWidth;

        // Exact early-exit: a bridge must cover >= 90% of the inter-staff gap.
        // Checking the gap first skips 99%+ of columns without scanning full staff heights or side offsets.
        var gapCovered = 0;
        var gapMisses = 0;
        var gapStartY = Math.max(y1, gapTop);
        var gapEndY = Math.min(y2, gapBottom);
        if (gapStartY <= gapEndY) {
            if (rgbSums) {
                for (var gy = gapStartY; gy <= gapEndY; gy++) {
                    var gRow = gy * imgWidth;
                    var gInk = (hasMid && rgbSums[gRow + x] < 450) ||
                        (hasLeft1 && rgbSums[gRow + x - 1] < 450) ||
                        (hasRight1 && rgbSums[gRow + x + 1] < 450) ? 1 : 0;
                    if (gInk) gapCovered++;
                    else if (++gapMisses > maxGapMisses) break;
                }
            } else {
                var gxB = x * 4, gxm1B = (x - 1) * 4, gxp1B = (x + 1) * 4;
                for (var gy2 = gapStartY; gy2 <= gapEndY; gy2++) {
                    var gRowOff = gy2 * stride;
                    var gInk2 = (hasMid && (pixelData[gRowOff + gxB] + pixelData[gRowOff + gxB + 1] + pixelData[gRowOff + gxB + 2] < 450)) ||
                        (hasLeft1 && (pixelData[gRowOff + gxm1B] + pixelData[gRowOff + gxm1B + 1] + pixelData[gRowOff + gxm1B + 2] < 450)) ||
                        (hasRight1 && (pixelData[gRowOff + gxp1B] + pixelData[gRowOff + gxp1B + 1] + pixelData[gRowOff + gxp1B + 2] < 450)) ? 1 : 0;
                    if (gInk2) gapCovered++;
                    else if (++gapMisses > maxGapMisses) break;
                }
            }
        }
        if (gapCovered / gapLen < 0.9) continue;

        var covered = 0, sides = 0, centerCovered = 0;
        if (rgbSums) {
            for (var y = y1; y <= y2; y++) {
                var rowBase = y * imgWidth;
                var dMid = hasMid && rgbSums[rowBase + x] < 450 ? 1 : 0;
                var ink = dMid || (hasLeft1 && rgbSums[rowBase + x - 1] < 450) || (hasRight1 && rgbSums[rowBase + x + 1] < 450) ? 1 : 0;
                covered += ink;
                centerCovered += dMid;
                var dLS = hasLeftStep && rgbSums[rowBase + x - step] < 450 ? 1 : 0;
                var dRS = hasRightStep && rgbSums[rowBase + x + step] < 450 ? 1 : 0;
                sides += (dLS + dRS) * 0.5;
            }
        } else {
            var xByte = x * 4, xm1Byte = (x - 1) * 4, xp1Byte = (x + 1) * 4;
            var xlsByte = (x - step) * 4, xrsByte = (x + step) * 4;
            for (var y = y1; y <= y2; y++) {
                var rowOff = y * stride;
                var dMid = hasMid && (pixelData[rowOff + xByte] + pixelData[rowOff + xByte + 1] + pixelData[rowOff + xByte + 2] < 450) ? 1 : 0;
                var ink = dMid ||
                    (hasLeft1 && (pixelData[rowOff + xm1Byte] + pixelData[rowOff + xm1Byte + 1] + pixelData[rowOff + xm1Byte + 2] < 450)) ||
                    (hasRight1 && (pixelData[rowOff + xp1Byte] + pixelData[rowOff + xp1Byte + 1] + pixelData[rowOff + xp1Byte + 2] < 450)) ? 1 : 0;
                covered += ink;
                centerCovered += dMid;
                var dLS = hasLeftStep && (pixelData[rowOff + xlsByte] + pixelData[rowOff + xlsByte + 1] + pixelData[rowOff + xlsByte + 2] < 450) ? 1 : 0;
                var dRS = hasRightStep && (pixelData[rowOff + xrsByte] + pixelData[rowOff + xrsByte + 1] + pixelData[rowOff + xrsByte + 2] < 450) ? 1 : 0;
                sides += (dLS + dRS) * 0.5;
            }
        }
        var span = y2 - y1 + 1;
        if (span > 0 && covered / span >= 0.85 && gapCovered / gapLen >= 0.9 &&
            (covered - sides) / span >= 0.35) {
            if (!bridges.length || x - bridges[bridges.length - 1] > 3 * sp) {
                bridges.push(x); bridgeScores.push(centerCovered);
            } else if (centerCovered > bridgeScores[bridgeScores.length - 1]) {
                bridges[bridges.length - 1] = x; bridgeScores[bridgeScores.length - 1] = centerCovered;
            }
        }
    }
    return bridges.length >= minimumBridges ? bridges : [];
}

function divisiGroupingSuppressed(system, overrides, width) {
    var bounds = getSystemTopBottomAtX(system, (system.xs.x1 + system.xs.x2) / 2);
    var center = (bounds.top + bounds.bottom) / 2;
    return (overrides || []).some(function (region) {
        var scale = width / region.width;
        return Number.isFinite(scale) && scale > 0 && center >= region.top * scale && center <= region.bottom * scale &&
            Math.min(system.xs.x2, region.right * scale) > Math.max(system.xs.x1, region.left * scale);
    });
}

function detectDivisiBarlines(system, staves, image) {
    // The legacy detector's white threshold must be measured over this new group.
    var previousWhite = witArr$$module$synpdf, previousSpatium = spatium$$module$synpdf;
    var top = Math.round(system.cs[0]), bottom = Math.round(system.cs[system.cs.length - 1]);
    var height = Math.floor(image.pixelData.length / image.stride);
    if (top < 0 || bottom >= height || bottom <= top) return [];
    try {
        var white = 0;
        for (var x = 0; x < image.width; x++) {
            var sum = 0;
            for (var y = top; y < bottom; y++) {
                var offset = y * image.stride + x * 4;
                sum += image.pixelData[offset] + image.pixelData[offset + 1] + image.pixelData[offset + 2];
            }
            white = Math.max(white, sum / (3 * (bottom - top)));
        }
        witArr$$module$synpdf = [white * opt$$module$synpdf.zwgrens];
        spatium$$module$synpdf = Math.max.apply(null, staves.map(getSystemEstimatedSpatium));
        // The original scanner samples two staff spaces beyond the group.
        if (top < 2 * spatium$$module$synpdf || bottom + 2 * spatium$$module$synpdf >= height) return [];
        return (findBarLines$$module$synpdf([system], image.stride, image.pixelData)[0] || []).filter(function (x) {
            return x >= system.xs.x1 && x <= system.xs.x2;
        });
    } finally {
        witArr$$module$synpdf = previousWhite;
        spatium$$module$synpdf = previousSpatium;
    }
}

// Only probe near an established opening or a bar found in another gap.
function divisiStrokeNear(image, x, radius, top, bottom) {
    var first = Math.max(0, Math.round(top));
    var last = Math.min(Math.floor(image.pixelData.length / image.stride) - 1, Math.round(bottom));
    if (last <= first) return null;
    var data = image.pixelData, best = null, bestScore = -1;
    for (var col = Math.max(1, Math.round(x - radius)); col <= Math.min(image.width - 2, x + radius); col++) {
        var hits = 0, exact = 0;
        for (var y = first; y <= last; y++) {
            var off = y * image.stride + 4 * col;
            if (data[off] + data[off+1] + data[off+2] < 450) {
                exact++;
                hits++;
            } else if (data[off-4] + data[off-3] + data[off-2] < 450 ||
                data[off+4] + data[off+5] + data[off+6] < 450) hits++;
        }
        if (hits >= 0.85 * (last - first + 1) && hits + exact > bestScore) {
            best = col;
            bestScore = hits + exact;
        }
    }
    return best;
}

// Vote once per gap. A tilted bar can move several pixels between staves,
// and a damaged stroke can disappear from one of the three gaps.
function sharedDivisiBars(gaps, group, image, cnnConfirmed) {
    var sp = divisiStaffSpacing(group[0].system);
    var hits = [];
    gaps.forEach(function (xs, gap) {
        xs.forEach(function (x) { hits.push({ x: x, gap: gap }); });
    });
    hits.sort(function (a, b) { return a.x - b.x; });
    var bars = [], support = gaps.map(function () { return 0; });
    for (var i = 0; i < hits.length;) {
        var j = i + 1;
        while (j < hits.length && hits[j].x - hits[i].x <= 0.75 * sp) j++;
        // findDivisiBridges already separates hits in one gap by > 3 spaces.
        if (j - i >= 2) {
            var sum = 0;
            for (var k = i; k < j; k++) {
                support[hits[k].gap]++;
                sum += hits[k].x;
            }
            bars.push(Math.round(sum / (j - i)));
        }
        i = j;
    }
    // Require repeated agreement across the entire stack before taking a
    // four-staff system away from the full-score workflow, unless Stage-1 CNN
    // already confirmed the braced multi-staff chain across every edge.
    if (!cnnConfirmed && gaps.length === 3 && (bars.length < 3 || support.some(function (n, gap) {
        return n < 2 || n < gaps[gap].length * 0.6;
    }))) return [];
    // In a confirmed stack, recheck a lone strong bridge against the
    // other gaps with slightly more tolerance for scan dropout.
    if (gaps.length === 3 || (cnnConfirmed && gaps.length >= 2)) hits.forEach(function (hit) {
        if (bars.some(function (x) { return Math.abs(x - hit.x) <= sp; })) return;
        for (var g = 0; g < gaps.length; g++) {
            if (g === hit.gap) continue;
            var top = getSystemTopBottomAtX(group[g].system, hit.x).bottom;
            var bottom = getSystemTopBottomAtX(group[g + 1].system, hit.x).top;
            var other = divisiStrokeNear(image, hit.x, 0.6 * sp, top, bottom);
            if (other !== null) {
                bars.push(Math.round((hit.x + other) / 2));
                break;
            }
        }
    });
    return bars;
}

// Cues may have separate interior barlines. Verify both the common opening
// and the cue's own bar positions before including it in the system envelope.
function attachDivisiCues(jobs, image, overrides) {
    for (var i = jobs.length - 1; i > 0; i--) {
        var job = jobs[i], div = job.system.autoDivisi, cue = jobs[i - 1].system;
        if (!div || div.hasCue || cue.autoDivisi || cue.cs.length !== 5 ||
            divisiGroupingSuppressed(cue, overrides, image.width)) continue;
        var main = div.staves[0], sp = divisiStaffSpacing(main), cueSp = divisiStaffSpacing(cue);
        if (!(sp > 0 && cueSp >= 0.5 * sp && cueSp < 0.8 * sp) ||
            Math.abs(main.xs.x2 - cue.xs.x2) > 2 * sp) continue;
        // Faint cue lines can leave a truncated horizontal scan. Search at
        // the playing staff's start and require ink through the opening gap.
        var start = Math.max.apply(null, div.staves.map(function (staff) { return staff.xs.x1; }));
        var upper = getSystemTopBottomAtX(cue, start), lower = getSystemTopBottomAtX(main, start);
        var gap = lower.top - upper.bottom;
        if (gap < sp || gap > 10 * sp) continue;
        var opening = divisiStrokeNear(image, start, 1.5 * sp, upper.top, lower.top);
        if (opening === null) continue;
        var bars = job.divisiResult ? job.divisiResult.barlines : job.legacyBarlines;
        if (!bars || bars.length < 4) continue;
        var matching = bars.slice(1, -1).filter(function (x) {
            var bounds = getSystemTopBottomAtX(cue, x);
            return divisiStrokeNear(image, x, 0.65 * sp, bounds.top, bounds.bottom) !== null;
        });
        if (matching.length < Math.max(2, (bars.length - 2) / 2)) continue;
        var merged = buildMergedSystemFromSelection([jobs[i - 1], job]);
        if (!merged) continue;
        div.hasCue = true;
        div.staves.unshift(cloneSystemForGeometrySeed(cue));
        // A brace can extend left of the bar which joins the cue.
        if (opening > job.bxs[0] + 0.45 * sp && opening < bars[1]) {
            job.bxs[0] = opening;
            if (job.legacyBarlines) job.legacyBarlines[0] = opening;
        }
        Object.assign(job.system, { cs: merged.system.cs, csl: merged.system.csl, csr: merged.system.csr });
        jobs.splice(i - 1, 1);
    }
    return jobs;
}

function buildDivisiDetectionJobs(systems, barlines, image, overrides) {
    var items = systems.map(function (system, index) { return { system: normalizeDivisiStaff(system, image), bxs: barlines[index] }; })
        .sort(function (a, b) { return getSystemSortTop(a.system) - getSystemSortTop(b.system); });
    var proposals = divisiProposalPairs(items, scanDivisiGroupCandidates(image));
    var jobs = [];
    for (var i = 0; i < items.length;) {
        var group = [items[i]], bridges = [], gaps = [];
        var j = i;
        while (j + 1 < items.length && !divisiGroupingSuppressed(items[j].system, overrides, image.width) &&
            !divisiGroupingSuppressed(items[j + 1].system, overrides, image.width)) {
            var pairBridges = findDivisiBridges(items[j].system, items[j + 1].system, image, proposals.has(j + ':' + (j + 1)) ? 1 : 2);
            if (!pairBridges.length) break;
            gaps.push(pairBridges);
            bridges = bridges.concat(pairBridges);
            group.push(items[++j]);
        }
        var shared = group.length === 3 || group.length === 4
            ? sharedDivisiBars(gaps, group, image) : [];
        if (group.length === 2 || group.length === 3 || shared.length) {
            var merged = buildMergedSystemFromSelection(group);
            var staves = group.map(function (item) { return cloneSystemForGeometrySeed(item.system); });
            var detected = merged && group.length < 4 ? detectDivisiBarlines(merged.system, staves, image) : [];
            var tolerance = Math.max.apply(null, staves.map(getSystemEstimatedSpatium));
            var matched = bridges.filter(function (x) { return detected.some(function (bar) { return Math.abs(bar - x) <= tolerance; }); });
            if (merged) {
                merged.system.autoDivisi = { width: image.width, staves: staves, bridgeXs: bridges };
                // Layout evidence establishes the group. Weak legacy barline
                // results must never send its connected member staves to CNN.
                if (detected.length < 3 || matched.length < Math.min(2, bridges.length) || !detected.every(Number.isFinite)) {
                    detected = normalizeDetectedSystemBarlines(merged.system, shared.length >= 3 ? shared : bridges,
                        [merged.system.xs.x1, merged.system.xs.x2], image);
                } else {
                    // Keep single-gap lines confirmed by the original detector, too.
                    var missing = shared.filter(function (x) {
                        return !detected.some(function (bar) { return Math.abs(bar - x) <= tolerance; });
                    });
                    if (missing.length) detected = detected.concat(missing).sort(function (a, b) { return a - b; });
                    var leftTrimmed = typeof BarlineDetectV2 !== 'undefined' && typeof BarlineDetectV2.findLeftStaffStartBoundary === 'function'
                        ? BarlineDetectV2.findLeftStaffStartBoundary(merged.system, image.pixelData, image.stride, image.width)
                        : null;
                    if (leftTrimmed > merged.system.xs.x1 && leftTrimmed < merged.system.xs.x2) {
                        detected = normalizeDetectedSystemBarlines(merged.system, detected, [leftTrimmed, merged.system.xs.x2]);
                    }
                }
                var startX = detected.length > 0 ? Math.abs(detected[0]) : merged.system.xs.x1;
                jobs.push({ system: merged.system, bxs: [startX, merged.system.xs.x2], legacyBarlines: detected });
            } else jobs.push.apply(jobs, group);
        } else jobs.push.apply(jobs, group);
        i = j + 1;
    }
    return attachDivisiCues(jobs, image, overrides);
}

async function buildDivisiDetectionJobsAsync(systems, barlines, image, overrides, divisiCnnOptions) {
    divisiCnnOptions = divisiCnnOptions || {};
    var divisiMod = typeof SynpdfDivisiCnn !== 'undefined' ? SynpdfDivisiCnn : null;
    var hasCustomCnn = typeof divisiCnnOptions.pairPredictFn === 'function' && typeof divisiCnnOptions.barlinePredictFn === 'function';
    var canUseCnn = !!(divisiMod && (hasCustomCnn || (divisiMod.isPairAvailable && divisiMod.isPairAvailable())));
    if (!canUseCnn || !image || !image.pixelData || !Array.isArray(systems) || systems.length < 2) {
        return buildDivisiDetectionJobs(systems, barlines, image, overrides);
    }

    var items = systems.map(function (system, index) {
        return { system: normalizeDivisiStaff(system, image), bxs: barlines[index] };
    }).sort(function (a, b) {
        return getSystemSortTop(a.system) - getSystemSortTop(b.system);
    });

    var gw = image.width;
    var gh = image.height || Math.floor(image.pixelData.length / image.stride);
    var gray = (image.analysis && image.analysis.gray instanceof Uint8Array) ? image.analysis.gray : null;
    if (!gray) {
        if (typeof SynpdfMultimeasureRestDetect !== 'undefined' && typeof SynpdfMultimeasureRestDetect.rgbaToGray === 'function') {
            gray = SynpdfMultimeasureRestDetect.rgbaToGray(image.pixelData, gw, gh);
        } else {
            gray = new Uint8Array(gw * gh);
            for (var gi = 0, gp = 0; gi < gray.length; gi++, gp += 4) {
                gray[gi] = (77 * image.pixelData[gp] + 150 * image.pixelData[gp + 1] + 29 * image.pixelData[gp + 2] + 128) >> 8;
            }
        }
    }

    var staffSystems = items.map(function (it) { return it.system; });
    var suppressedFn = function (sys) { return divisiGroupingSuppressed(sys, overrides, gw); };
    var chosenPairs = null;
    try {
        chosenPairs = await divisiMod.selectDivisiPairsCnnAsync(gray, gw, gh, staffSystems, suppressedFn, divisiCnnOptions);
    } catch (err) {
        console.warn('[DivisiCnn] Pairing failed, falling back to legacy divisi:', err);
        chosenPairs = null;
    }
    if (!Array.isArray(chosenPairs)) {
        return buildDivisiDetectionJobs(systems, barlines, image, overrides);
    }

    var pairByStart = {};
    var pairedSet = {};
    for (var cp = 0; cp < chosenPairs.length; cp++) {
        var pi = chosenPairs[cp];
        pairByStart[pi.idx] = pi;
        pairedSet[pi.idx] = true;
        pairedSet[pi.idx + 1] = true;
    }

    var multiChainByStart = {};
    var rawMultiChains = Array.isArray(chosenPairs.multiChains) ? chosenPairs.multiChains : [];
    for (var mc = 0; mc < rawMultiChains.length; mc++) {
        var chain = rawMultiChains[mc];
        if (!chain || (chain.staffCount !== 3 && chain.staffCount !== 4)) continue;
        if (!(chain.minEdgeP >= 0.85)) continue;
        if (chain.start < 0 || chain.end >= items.length || chain.end - chain.start + 1 !== chain.staffCount) continue;
        var chainBlocked = false;
        for (var ci = chain.start; ci <= chain.end; ci++) {
            if (pairedSet[ci] || divisiGroupingSuppressed(items[ci].system, overrides, gw)) {
                chainBlocked = true;
                break;
            }
        }
        if (chainBlocked) continue;
        multiChainByStart[chain.start] = chain;
        for (var cm = chain.start; cm <= chain.end; cm++) pairedSet[cm] = true;
    }

    var jobs = [];
    for (var i = 0; i < items.length;) {
        if (pairByStart[i]) {
            var pairInfo = pairByStart[i];
            var pairGroup = [items[i], items[i + 1]];
            var merged = buildMergedSystemFromSelection(pairGroup);
            var staves = pairGroup.map(function (it) { return cloneSystemForGeometrySeed(it.system); });
            var barRes = pairInfo.cachedBarResult;
            if (!barRes && merged) {
                try {
                    barRes = await divisiMod.detectDivisiBarlinesCnnAsync(gray, gw, gh, staves[0], staves[1], divisiCnnOptions);
                } catch (_bErr) {
                    barRes = null;
                }
            }
            if (merged && barRes && Array.isArray(barRes.barlines) && barRes.barlines.length >= 2) {
                merged.system.autoDivisi = {
                    width: image.width,
                    staves: staves,
                    bridgeXs: pairInfo.bridges || [],
                    cnn: true,
                    pairProb: Math.round(pairInfo.effP * 10000) / 10000
                };
                jobs.push({
                    system: merged.system,
                    bxs: [merged.system.xs.x1, merged.system.xs.x2],
                    divisiCnn: true,
                    divisiResult: barRes,
                    pairProb: pairInfo.effP
                });
            } else {
                // Fallback to legacy divisi on this pair if Stage-2 CNN errored
                var legSub = buildDivisiDetectionJobs(pairGroup.map(function (g) { return g.system; }), pairGroup.map(function (g) { return g.bxs; }), image, overrides);
                jobs.push.apply(jobs, legSub);
            }
            i += 2;
        } else if (multiChainByStart[i]) {
            var chainInfo = multiChainByStart[i];
            var chainGroup = items.slice(chainInfo.start, chainInfo.end + 1);
            var chainMerged = buildMergedSystemFromSelection(chainGroup);
            var chainStaves = chainGroup.map(function (it) { return cloneSystemForGeometrySeed(it.system); });
            if (chainMerged) {
                var chainGaps = [];
                var chainBridges = [];
                for (var cg = 0; cg + 1 < chainGroup.length; cg++) {
                    var gapBars = findDivisiBridges(chainGroup[cg].system, chainGroup[cg + 1].system, image, 1);
                    chainGaps.push(gapBars);
                    chainBridges = chainBridges.concat(gapBars);
                }
                var chainShared = sharedDivisiBars(chainGaps, chainGroup, image, true);
                var chainDetected = chainGroup.length < 4 ? detectDivisiBarlines(chainMerged.system, chainStaves, image) : [];
                var chainTol = Math.max.apply(null, chainStaves.map(getSystemEstimatedSpatium));
                var chainMatched = chainBridges.filter(function (x) {
                    return chainDetected.some(function (bar) { return Math.abs(bar - x) <= chainTol; });
                });
                chainMerged.system.autoDivisi = {
                    width: image.width,
                    staves: chainStaves,
                    bridgeXs: chainBridges,
                    pairProb: Math.round(chainInfo.minEdgeP * 10000) / 10000
                };
                var chainLeftStart = chainMerged.system.xs.x1;
                if (typeof BarlineDetectV2 !== 'undefined' && typeof BarlineDetectV2.findLeftStaffStartBoundary === 'function') {
                    var chainLeftTrimmed = BarlineDetectV2.findLeftStaffStartBoundary(chainMerged.system, image.pixelData, image.stride, image.width);
                    if (chainLeftTrimmed > chainMerged.system.xs.x1 && chainLeftTrimmed < chainMerged.system.xs.x2) {
                        chainLeftStart = chainLeftTrimmed;
                    }
                }
                if (chainDetected.length < 3 || chainMatched.length < Math.min(2, chainBridges.length) || !chainDetected.every(Number.isFinite)) {
                    chainDetected = normalizeDetectedSystemBarlines(
                        chainMerged.system,
                        chainShared,
                        [chainLeftStart, chainMerged.system.xs.x2],
                        image
                    );
                } else {
                    var chainMissing = chainShared.filter(function (x) {
                        return !chainDetected.some(function (bar) { return Math.abs(bar - x) <= chainTol; });
                    });
                    if (chainMissing.length) chainDetected = chainDetected.concat(chainMissing).sort(function (a, b) { return a - b; });
                    chainDetected = normalizeDetectedSystemBarlines(chainMerged.system, chainDetected, [chainLeftStart, chainMerged.system.xs.x2], image);
                }
                var chainStartX = chainDetected.length > 0 ? Math.abs(chainDetected[0]) : chainLeftStart;
                jobs.push({
                    system: chainMerged.system,
                    bxs: [chainStartX, chainMerged.system.xs.x2],
                    legacyBarlines: chainDetected
                });
            } else {
                jobs.push.apply(jobs, chainGroup);
            }
            i = chainInfo.end + 1;
        } else {
            // Contiguous unpaired run: if >= 3 staves, run legacy fallback for multi-staff divisi; else single staves
            var runStart = i;
            while (i < items.length && !pairedSet[i]) i++;
            var runLen = i - runStart;
            if (runLen >= 3) {
                var subItems = items.slice(runStart, i);
                var subJobs = buildDivisiDetectionJobs(subItems.map(function (g) { return g.system; }), subItems.map(function (g) { return g.bxs; }), image, overrides);
                jobs.push.apply(jobs, subJobs);
            } else {
                for (var sIdx = runStart; sIdx < i; sIdx++) jobs.push(items[sIdx]);
            }
        }
    }
    return attachDivisiCues(jobs, image, overrides);
}

function getDivisiSingleStaves(system, width) {
    var metadata = system && system.autoDivisi;
    if (!metadata || !Array.isArray(metadata.staves) || metadata.staves.length < 2 || !(metadata.width > 0)) return [];
    var scale = width / metadata.width;
    return metadata.staves.map(function (source) {
        var staff = cloneSystemForGeometrySeed(source);
        delete staff.autoDivisi;
        ['cs', 'csl', 'csr'].forEach(function (key) {
            if (Array.isArray(staff[key])) staff[key] = staff[key].map(function (y) { return y * scale; });
        });
        staff.xs = { x1: staff.xs.x1 * scale, x2: staff.xs.x2 * scale };
        return staff;
    });
}

async function splitAutoFullScoreSystem(pageNumber, systemIndex, splitY, image) {
    var detectButton = document.getElementById('run-cnn-btn');
    if (divisiSplitInProgress || (detectButton && detectButton.disabled) ||
        (typeof rendering$$module$synpdf !== 'undefined' && rendering$$module$synpdf)) return false;
    if (typeof SynpdfFullScoreCnn === 'undefined' || typeof SynpdfFullScoreCnn.splitMemberStavesAtY !== 'function' ||
        typeof SynpdfFullScoreCnn.detectFullScoreGroupsAsync !== 'function') return false;
    var data = MetricStore.getMetricData(), page = data && data[pageNumber];
    var system = page && page.cxs && page.cxs[systemIndex];
    if (!system || !system.autoFullScore || !Array.isArray(system.autoFullScore.staves) || system.autoFullScore.staves.length < 2) {
        return false;
    }
    var halves = SynpdfFullScoreCnn.splitMemberStavesAtY(system, splitY, image.width);
    if (!halves) {
        alert('Click in the gap between the upper and lower systems to split them.');
        return false;
    }
    var originalPage = JSON.stringify(page), canvas = getCurrentPageCanvas();
    divisiSplitInProgress = true;
    startBarlineDetectionProgress(1);
    setBatchButtonState(true, pageNumber, pageNumber, 'fullscore');
    var error = null;
    try {
        if (typeof SynpdfFullScoreCnn.loadAsync === 'function') {
            await SynpdfFullScoreCnn.loadAsync();
        }
        await updateBarlineDetectionProgress(pageNumber, 0, 2);
        var fsHeight = image.height || Math.floor(image.pixelData.length / image.stride);
        var totalPx = image.width * fsHeight;
        var gray = new Uint8Array(totalPx);
        for (var gp = 0, go = 0; gp < totalPx; gp++, go += 4) {
            gray[gp] = (image.pixelData[go] * 77 + image.pixelData[go + 1] * 150 + image.pixelData[go + 2] * 29) >> 8;
        }
        var res = await SynpdfFullScoreCnn.detectFullScoreGroupsAsync(gray, image.width, fsHeight, halves, {
            piano: typeof window !== 'undefined' && window.SynpdfAutoBarlines?.isPiano?.()
        });
        if (!res || !Array.isArray(res.cxs) || res.cxs.length !== 2) {
            throw new Error('Could not re-detect barlines for the split systems.');
        }
        var current = MetricStore.getMetricData();
        if (getDisplayedPageNumber() !== pageNumber || getCurrentPageCanvas() !== canvas ||
            !current || JSON.stringify(current[pageNumber]) !== originalPage) {
            throw new Error('The page changed while splitting the system. Please try again.');
        }
        var beforePartJumps = typeof SynpdfPartJumps !== 'undefined' && current[1]?.partJumps &&
            (SynpdfPartJumps.hasValidJumps ? SynpdfPartJumps.hasValidJumps(current) : true)
            ? MetricStore.clone(current) : null;
        page.cxs.splice.apply(page.cxs, [systemIndex, 1].concat(res.cxs));
        page.bxs.splice.apply(page.bxs, [systemIndex, 1].concat(res.bxs));
        if (Array.isArray(page.reviewSignals) && typeof buildSystemReviewSignals === 'function') {
            var newSigs = res.cxs.map(function (sys, idx) {
                return buildSystemReviewSignals(sys, res.bxs[idx], (res.diagnostics && res.diagnostics[idx]) || [], {
                    threshold: res.threshold,
                    fullScoreCnn: true
                });
            });
            page.reviewSignals.splice.apply(page.reviewSignals, [systemIndex, 1].concat(newSigs));
        }
        current[pageNumber] = page;
        if (beforePartJumps) {
            SynpdfPartJumps.rebase(beforePartJumps, current);
        }
        if (!MetricStore.setMetricData(current, { clone: false })) throw new Error('Could not save the split full-score systems.');
        if (typeof document !== 'undefined' && typeof document.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
            document.dispatchEvent(new CustomEvent('synpdf:part-jumps-changed'));
        }
        if (typeof SynpdfCorrectionTools !== 'undefined' && SynpdfCorrectionTools.replaceSystemBaselinesForPage) {
            SynpdfCorrectionTools.replaceSystemBaselinesForPage(pageNumber, page, systemIndex, res.diagnostics || []);
        }
        requestRefresh({ preferLiveData: true });
        await updateBarlineDetectionProgress(pageNumber, 2, 2);
        return true;
    } catch (err) {
        error = err.message;
        console.error('Full-score split failed:', err);
        alert(error);
        return false;
    } finally {
        divisiSplitInProgress = false;
        setBatchButtonState(false);
        finishBarlineDetectionProgress(error);
    }
}

async function splitAutoDivisiSystem(pageNumber, systemIndex, image) {
    var detectButton = document.getElementById('run-cnn-btn');
    if (divisiSplitInProgress || (detectButton && detectButton.disabled) ||
        (typeof rendering$$module$synpdf !== 'undefined' && rendering$$module$synpdf)) return false;
    var data = MetricStore.getMetricData(), page = data && data[pageNumber];
    var system = page && page.cxs[systemIndex];
    var staves = getDivisiSingleStaves(system, image.width);
    if (!staves.length) return false;
    var originalPage = JSON.stringify(page), canvas = getCurrentPageCanvas();
    divisiSplitInProgress = true;
    startBarlineDetectionProgress(1);
    setBatchButtonState(true, pageNumber, pageNumber, 'cnn_page');
    var error = null;
    try {
        var bars = [], diagnostics = [];
        var useFcn = false;
        var cnnThreshold = 0.534;
        var fcnInputMode = 'gray_box';
        if (typeof BarlineFcnCNN !== 'undefined' && BarlineFcnCNN &&
            typeof BarlineFcnCNN.isOnnxConfigured === 'function' && BarlineFcnCNN.isOnnxConfigured() &&
            typeof BarlineFcnCNN.loadAsync === 'function' &&
            typeof BarlineDetectV2.findBarLinesFcnAsync === 'function') {
            try {
                var fcnRes = await BarlineFcnCNN.loadAsync();
                if (fcnRes) {
                    useFcn = true;
                    cnnThreshold = (fcnRes.metadata && typeof fcnRes.metadata.threshold === 'number')
                        ? fcnRes.metadata.threshold : 0.45;
                    if (fcnRes.metadata && fcnRes.metadata.input_mode) fcnInputMode = fcnRes.metadata.input_mode;
                }
            } catch (_fcnErr) { /* fall back to patch CNN */ }
        }
        for (var index = 0; index < staves.length; index++) {
            await updateBarlineDetectionProgress(pageNumber, index, staves.length);
            var opts = {
                classifierMode: 'cnn_only',
                allowV1Fallback: false,
                cnnThreshold: cnnThreshold,
                fcnInputMode: fcnInputMode,
                reviewMinScore: 0.02,
                diagnostics: [],
                perfStats: {}
            };
            var detected = useFcn
                ? await BarlineDetectV2.findBarLinesFcnAsync(staves[index], image.stride, image.pixelData, image.width, opts)
                : await BarlineDetectV2.findBarLinesV2(staves[index], image.stride, image.pixelData, image.width, opts);
            if (!Array.isArray(detected) || detected.length < 1 || !detected.every(Number.isFinite)) throw new Error('Could not detect barlines for each single staff.');
            bars.push(normalizeDetectedSystemBarlines(staves[index], detected, [], image));
            diagnostics.push(opts.diagnostics);
        }
        var current = MetricStore.getMetricData();
        if (getDisplayedPageNumber() !== pageNumber || getCurrentPageCanvas() !== canvas ||
            !current || JSON.stringify(current[pageNumber]) !== originalPage) throw new Error('The page changed while detecting staves. Please try again.');
        var beforePartJumps = typeof SynpdfPartJumps !== 'undefined' && current[1]?.partJumps &&
            (SynpdfPartJumps.hasValidJumps ? SynpdfPartJumps.hasValidJumps(current) : true)
            ? MetricStore.clone(current) : null;
        page.cxs.splice.apply(page.cxs, [systemIndex, 1].concat(staves));
        page.bxs.splice.apply(page.bxs, [systemIndex, 1].concat(bars));
        if (Array.isArray(page.reviewSignals) && typeof buildSystemReviewSignals === 'function') {
            var newSigs = staves.map(function (st, idx) {
                return buildSystemReviewSignals(st, bars[idx], diagnostics[idx] || [], { threshold: cnnThreshold });
            });
            page.reviewSignals.splice.apply(page.reviewSignals, [systemIndex, 1].concat(newSigs));
        }
        var bounds = getSystemVerticalEnvelope(system, [system.xs.x1, system.xs.x2]);
        page.divisiSingles = (page.divisiSingles || []).concat([{
            width: image.width, top: bounds.top, bottom: bounds.bottom, left: system.xs.x1, right: system.xs.x2
        }]);
        // All inference succeeded: publish this page once, preserving all other pages.
        current[pageNumber] = page;
        if (beforePartJumps) {
            SynpdfPartJumps.rebase(beforePartJumps, current);
        }
        if (!MetricStore.setMetricData(current, { clone: false })) throw new Error('Could not save the single-staff correction.');
        if (typeof document !== 'undefined' && typeof document.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
            document.dispatchEvent(new CustomEvent('synpdf:part-jumps-changed'));
        }
        SynpdfCorrectionTools.replaceSystemBaselinesForPage(pageNumber, page, systemIndex, diagnostics);
        requestRefresh({ preferLiveData: true });
        await updateBarlineDetectionProgress(pageNumber, staves.length, staves.length);
        return true;
    } catch (err) {
        error = err.message;
        console.error('Divisi split failed:', err);
        alert(error);
        return false;
    } finally {
        divisiSplitInProgress = false;
        setBatchButtonState(false);
        finishBarlineDetectionProgress(error);
    }
}

function buildYMergeFromSelection(selected, startX, startY) {
    if (!Array.isArray(selected) || selected.length < 2) return null;

    // Choose the source from the actual gesture origin, before ordering the
    // merged geometry. An upward drag must retain the lower system's bars.
    var source = null;
    var nearestDistance = Infinity;
    selected.forEach(function (item) {
        var bounds = getSystemTopBottomAtX(item.system, startX);
        var verticalDistance = Math.max(bounds.top - startY, startY - bounds.bottom, 0);
        var xs = item.system.xs;
        var horizontalDistance = xs ? Math.max(xs.x1 - startX, startX - xs.x2, 0) : 0;
        var distance = Math.hypot(horizontalDistance, verticalDistance);
        if (distance < nearestDistance) {
            source = item;
            nearestDistance = distance;
        }
    });
    if (!source || !Array.isArray(source.bxs) || source.bxs.length < 2 ||
        !source.bxs.every(Number.isFinite)) return null;

    var xs = {
        x1: Math.abs(source.bxs[0]),
        x2: Math.abs(source.bxs[source.bxs.length - 1])
    };
    if (xs.x2 <= xs.x1) return null;
    var leftTop = Infinity, leftBottom = -Infinity;
    var rightTop = Infinity, rightBottom = -Infinity;
    selected.forEach(function (item) {
        // Read each complete system envelope. Representative five-line bundles
        // describe individual staves and can truncate an existing full score.
        var left = getSystemTopBottomAtX(item.system, xs.x1);
        var right = getSystemTopBottomAtX(item.system, xs.x2);
        leftTop = Math.min(leftTop, left.top);
        leftBottom = Math.max(leftBottom, left.bottom);
        rightTop = Math.min(rightTop, right.top);
        rightBottom = Math.max(rightBottom, right.bottom);
    });
    if (![leftTop, leftBottom, rightTop, rightBottom].every(Number.isFinite)) return null;
    var system = {
        cs: [(leftTop + rightTop) / 2, (leftBottom + rightBottom) / 2],
        csl: [leftTop, leftBottom],
        csr: [rightTop, rightBottom],
        xs: xs,
        trainingDivisi: true
    };
    if (source.system.restSplitXs) system.restSplitXs = source.system.restSplitXs.slice();
    if (source.system.tacetXs) system.tacetXs = source.system.tacetXs.slice();
    return { system: system, bxs: source.bxs.slice() };
}

function markStaffDivisiForTraining(event) {
    const metrics = MetricStore.getMetricData();
    const page = metrics?.[Number(document.getElementById('pagenum').value)];
    if (!page) return;
    const { x, y } = getNotationPoint(event);
    const staff = page.cxs[findStaffAtPoint(page.cxs, x, y)];
    const status = document.getElementById('training-divisi-status');
    if (!staff) {
        status.textContent = 'Click within the staff lines.';
    } else if (staff.autoDivisi) {
        status.textContent = 'This divisi is already excluded from CNN training.';
    } else {
        staff.trainingDivisi = !staff.trainingDivisi;
        MetricStore.setMetricData(metrics, { clone: false });
        status.textContent = staff.trainingDivisi ? 'Staff excluded from CNN training.' : 'Staff included in CNN training.';
    }
    status.hidden = false;
}

function mergeSystemsInYDrag(event) {
    return mergeSystemsInYSelection(event, false);
}

function mergeSystemsInYSelection(event, wholePage) {
    if (!notation || (!wholePage && !yDragState)) return false;
    let pageData = MetricStore.getMetricData();
    let pagenum = parseInt(document.getElementById('pagenum').value);
    if (!pageData || pagenum < 1 || pagenum >= pageData.length || !pageData[pagenum] ||
        !Array.isArray(pageData[pagenum].cxs) || !Array.isArray(pageData[pagenum].bxs)) {
        return false;
    }
    const beforePartJumps = typeof SynpdfPartJumps !== 'undefined' && pageData[1]?.partJumps &&
        (SynpdfPartJumps.hasValidJumps ? SynpdfPartJumps.hasValidJumps(pageData) : true)
        ? MetricStore.getMetricData() : null;

    const point = getNotationPoint(event);
    const endX = Math.round(point.x);
    const endY = Math.round(point.y);
    const startX = wholePage ? endX : yDragState.startX;
    const startY = wholePage ? endY : yDragState.startY;
    const minX = Math.min(startX, endX);
    const maxX = Math.max(startX, endX);
    const minY = Math.min(startY, endY);
    const maxY = Math.max(startY, endY);
    const selected = [];

    for (let j = 0; j < pageData[pagenum].cxs.length; j++) {
        var sys = pageData[pagenum].cxs[j];
        var bounds = getSystemVerticalEnvelope(sys, [
            minX,
            Math.round((minX + maxX) / 2),
            maxX
        ]);
        if (wholePage || !(bounds.bottom < minY || bounds.top > maxY)) {
            selected.push({ index: j, system: sys, bxs: (pageData[pagenum].bxs[j] || []).slice() });
        }
    }

    if (selected.length < 2) return false;
    // A page-wide merge needs an actual clicked source. Clicking the page
    // margin or the gap between systems must not combine the whole page.
    if (wholePage && !selected.some(function (item) {
        var bounds = getSystemTopBottomAtX(item.system, startX);
        var xs = item.system.xs;
        return xs && startX >= xs.x1 && startX <= xs.x2 && startY >= bounds.top && startY <= bounds.bottom;
    })) return false;
    var mergeInfo = buildYMergeFromSelection(selected, startX, startY);
    if (!mergeInfo) {
        alert('Could not merge these systems. Start on a system with valid barlines and boundaries.');
        return false;
    }

    // Remove by original index, regardless of the systems' vertical ordering.
    selected.map(function (item) { return item.index; }).sort(function (a, b) { return b - a; }).forEach(function (index) {
        pageData[pagenum].cxs.splice(index, 1);
        pageData[pagenum].bxs.splice(index, 1);
    });
    pageData[pagenum].cxs.push(mergeInfo.system);
    pageData[pagenum].bxs.push(mergeInfo.bxs);

    var pairs = pageData[pagenum].cxs.map(function (system, index) {
        return { system: system, bxs: pageData[pagenum].bxs[index] };
    }).sort(function (a, b) { return getSystemSortTop(a.system) - getSystemSortTop(b.system); });
    pageData[pagenum].cxs = pairs.map(function (item) { return item.system; });
    pageData[pagenum].bxs = pairs.map(function (item) { return item.bxs; });

    if (beforePartJumps) {
        try {
            SynpdfPartJumps.rebase(beforePartJumps, pageData);
        } catch (error) {
            alert(error.message);
            return false;
        }
    }

    MetricStore.setMetricData(pageData, { clone: false });
    if (typeof document !== 'undefined' && typeof document.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
        document.dispatchEvent(new CustomEvent('synpdf:part-jumps-changed'));
    }
    requestRefresh({ preferLiveData: true });
    return true;
}

function refitSystemAtPoint(system, barlines, x, y, image) {
    const result = cloneSystemForGeometrySeed(system);
    const members = result.autoDivisi ? getDivisiSingleStaves(result, image.width) : [result];
    if (!members.length) return null;
    const index = findNearestSystemIndexForPoint({ cxs: members }, 0, x, y);
    const member = members[index];
    const bounds = getSystemTopBottomAtX(member, x);
    const edgeLines = member.csl || member.cs;
    const spacing = edgeLines.length === 2 ? Math.max(3, (bounds.bottom - bounds.top) / 4) : getSystemEstimatedSpatium(member);
    const xs = result.autoDivisi ? member.xs : getSystemBoundaryXs(member, barlines);
    if (x < xs.x1 - spacing || x > xs.x2 + spacing) return null;
    // The click locates the printed staff, even when its old vertical box misses
    // it. Pixel support and the click anchor still have to validate all five lines.
    const spacings = [spacing];
    if (edgeLines.length !== 5) {
        // Missing lines inflate adjacent gaps; extra detections shrink them.
        // Also try the outer bounds as a four-space staff instead of trusting
        // how many lines recognition happened to return.
        const boundsSpacing = (bounds.bottom - bounds.top) / 4;
        if (boundsSpacing >= 3 && boundsSpacing <= 40 && Math.abs(boundsSpacing - spacing) > 0.5) {
            spacings.push(boundsSpacing);
        }
    }
    let geometry = null;
    for (const hint of [{ ...member, xs }, { xs }]) {
        // A bad fitted slope can erase real lines from the local projection.
        // Retry without that slope, retaining the same pixel validation.
        for (const candidateSpacing of spacings) {
            const lines = detectStaffBundleAroundPoint(image.pixelData, image.stride, image.width, x, y, candidateSpacing, hint);
            if (!lines) continue;
            const seed = { cs: lines, csl: lines.slice(), csr: lines.slice(), xs };
            geometry = BarlineDetectV2.buildRenderGeometry(seed, image.pixelData, image.stride, image.width,
                { anchor: { x, lines } });
            if (geometry) break;
        }
        if (geometry) break;
    }
    if (!geometry) return null;
    const fitted = applyRenderGeometryToSystem(member, geometry, { fixedXs: xs, expandSparse: true });
    if (!result.autoDivisi) return fitted;
    result.autoDivisi.staves = members;
    result.autoDivisi.width = image.width;
    result.csl = [Math.min(...members.map(staff => (staff.csl || staff.cs)[0])),
        Math.max(...members.map(staff => (staff.csl || staff.cs).at(-1)))];
    result.csr = [Math.min(...members.map(staff => (staff.csr || staff.cs)[0])),
        Math.max(...members.map(staff => (staff.csr || staff.cs).at(-1)))];
    result.cs = result.csl.map((line, i) => (line + result.csr[i]) / 2);
    return result;
}

function refitDetectedStaves(page, image) {
    const { pixelData, stride, width } = image;
    const height = Math.floor(pixelData.length / stride);

    function inkCoverage(system) {
        const left = system.csl || system.cs;
        const right = system.csr || system.cs;
        return left.map(function (line, index) {
            let hits = 0;
            for (let sample = 0; sample < 32; sample++) {
                const fraction = (sample + 0.5) / 32;
                const x = Math.round(system.xs.x1 + fraction * (system.xs.x2 - system.xs.x1));
                const y = Math.round(line + fraction * (right[index] - line));
                if (x < 0 || x >= width || y < 0 || y >= height) continue;
                const offset = y * stride + x * 4;
                if (pixelData[offset] + pixelData[offset + 1] + pixelData[offset + 2] < 648) hits++;
            }
            return hits / 32;
        });
    }

    function alignment(coverage) {
        return Math.min(...coverage) + coverage.reduce((sum, hits) => sum + hits, 0) / coverage.length;
    }

    page.cxs = page.cxs.map(function (system) {
        // Grouped systems can contain several staves. Only refit single-staff candidates.
        if (system.autoDivisi || system.cs.length < 4 || system.cs.length > 7 ||
            !systemSupportsRenderGeometryFit(system)) return system;
        const { x1, x2 } = system.xs;
        const original = inkCoverage(system);
        if (original.length === 5 && Math.min(...original) >= 0.875) return system;
        const originalAlignment = alignment(original);

        for (const fraction of [0.5, 1 / 3, 2 / 3]) {
            const x = Math.round(x1 + fraction * (x2 - x1));
            const { top, bottom } = getSystemTopBottomAtX(system, x);
            const y = Math.round((top + bottom) / 2);
            const fitted = refitSystemAtPoint(system, null, x, y, image);
            if (!fitted) continue;
            const bounds = getSystemTopBottomAtX(fitted, x);
            const spacing = (bounds.bottom - bounds.top) / 4;
            // The estimated center must still belong to this bundle. A much
            // shorter fit can be one member of a noisy or partial grouped scan.
            if (Math.abs(y - (bounds.top + bounds.bottom) / 2) > 1.5 * spacing ||
                bottom - top > 6 * spacing) continue;
            if (original.length !== 5 || alignment(inkCoverage(fitted)) > originalAlignment) return fitted;
        }
        return system;
    });
}

function handleYCxs(event) {
    if (!YisActive) {
        return false;
    }
    if (suppressNextYClick) {
        suppressNextYClick = false;
        return true;
    }
    if (typeof divisiSplitInProgress !== 'undefined' && divisiSplitInProgress) return true;

    if (event.ctrlKey) {
        event.preventDefault();
        mergeSystemsInYSelection(event, true);
        return true;
    }

    let pageData = MetricStore.getMetricData();
    let pagenum = parseInt(document.getElementById('pagenum').value);
    if (!pageData || pagenum < 1 || pagenum >= pageData.length || !pageData[pagenum] || !Array.isArray(pageData[pagenum].cxs)) {
        return true;
    }

    const pageImageData = getCurrentPageImageData();
    if (!pageImageData) {
        alert("No page pixel data available from the current canvas. Please reload the page.");
        return true;
    }

    var point = getNotationPoint(event);
    var x = Math.round(point.x);
    var y = Math.round(point.y);
    var systemIndex = findNearestSystemIndexForPoint(pageData[pagenum], pagenum, x, y);
    var system = systemIndex >= 0 ? pageData[pagenum].cxs[systemIndex] : null;
    var existingBarlines = systemIndex >= 0 && pageData[pagenum].bxs ? pageData[pagenum].bxs[systemIndex] : null;
    if (system && system.autoFullScore && Array.isArray(system.autoFullScore.staves) && system.autoFullScore.staves.length >= 2 &&
        x >= system.xs.x1 && x <= system.xs.x2) {
        var fsBounds = getSystemTopBottomAtX(system, x);
        if (y >= fsBounds.top && y <= fsBounds.bottom) {
            splitAutoFullScoreSystem(pagenum, systemIndex, y, pageImageData);
            return true;
        }
    }
    if (system && system.autoDivisi && x >= system.xs.x1 && x <= system.xs.x2) {
        var groupBounds = getSystemTopBottomAtX(system, x);
        if (y >= groupBounds.top && y <= groupBounds.bottom) {
            splitAutoDivisiSystem(pagenum, systemIndex, pageImageData);
            return true;
        }
    }
    if (!system) return true;
    const fitted = refitSystemAtPoint(system, existingBarlines, x, y, pageImageData);
    if (!fitted) {
        alert("Could not fit that staff. Click within its printed five lines, away from dense notes.");
        return true;
    }
    pageData[pagenum].cxs[systemIndex] = fitted;

    MetricStore.setMetricData(pageData, { clone: false });
    requestRefresh({ preferLiveData: true });
    return true;
}

function findStaffAtPoint(systems, x, y, maxDistance = 0) {
    let found = -1;
    let closestCenter = Infinity;
    systems.forEach(function (system, index) {
        if (!system.xs || x < system.xs.x1 || x > system.xs.x2) return;
        const bounds = getSystemTopBottomAtX(system, x);
        if (y < bounds.top - maxDistance || y > bounds.bottom + maxDistance) return;
        const distance = Math.abs(y - (bounds.top + bounds.bottom) / 2);
        if (distance < closestCenter) {
            closestCenter = distance;
            found = index;
        }
    });
    return found;
}

function findClickedStaffGeometry(image, x, y, nearbyStaff) {
    const { pixelData, stride, width } = image;
    const height = Math.floor(pixelData.length / stride);
    if (x < 0 || x >= width || y < 0 || y >= height) return null;
    const spacings = [nearbyStaff ? getSystemEstimatedSpatium(nearbyStaff) : width / 120, 4, 6, 9, 13, 18, 25, 34];
    for (const spacing of spacings) {
        const lines = detectStaffBundleAroundPoint(pixelData, stride, width, x, y, spacing);
        if (!lines) continue;
        const spatium = (lines[4] - lines[0]) / 4;
        const edgeTolerance = Math.max(1, 0.16 * spatium);
        if (y < lines[0] - edgeTolerance || y > lines[4] + edgeTolerance) continue;
        function countLinesAt(col, offset) {
            return lines.filter(function (line) {
                const row = line + offset;
                return [-1, 0, 1].some(function (delta) {
                    const sample = row + delta;
                    const i = sample * stride + col * 4;
                    return sample >= 0 && sample < height && pixelData[i] + pixelData[i + 1] + pixelData[i + 2] < 648;
                });
            }).length;
        }
        function findEdge(direction) {
            let edge = x;
            let offset = 0;
            // Follow tilted lines from the click and bridge short breaks in ink.
            for (let col = x; col >= 0 && col < width && Math.abs(col - edge) <= 2 * spatium; col += direction) {
                let bestOffset = offset;
                let strongest = 3;
                for (const delta of [0, -1, 1, -2, 2]) {
                    const supported = countLinesAt(col, offset + delta);
                    if (supported <= strongest) continue;
                    strongest = supported;
                    bestOffset = offset + delta;
                    if (supported === 5) break;
                }
                if (strongest >= 4) {
                    edge = col;
                    offset = bestOffset;
                }
            }
            return edge;
        }
        const xs = { x1: findEdge(-1), x2: findEdge(1) };
        if (xs.x2 - xs.x1 < 8 * spatium) continue;
        const seed = { cs: lines, xs };
        const fit = BarlineDetectV2.buildRenderGeometry(seed, pixelData, stride, width, { anchor: { x, lines } });
        if (fit) return applyRenderGeometryToSystem(seed, fit, { fixedXs: xs });
    }
    return null;
}

function recoverStavesInGaps(pageData, image) {
    const systems = pageData.cxs;
    if (systems.length < 2) return;

    const spacing = medianNumber$$module$synpdf(systems.map(getSystemEstimatedSpatium));
    const centers = systems.map(getStaffSystemCenter$$module$synpdf);
    const gaps = centers.slice(1).map((center, i) => center - centers[i]);
    const openGaps = gaps.filter(gap => gap >= 6 * spacing);
    // Individual close divisi pairs are fine. A page dominated by closely spaced
    // staves is a grouped layout and is unsuitable for this single-part pass.
    if (!(spacing > 0) || openGaps.length < gaps.length / 2) return;
    // Leave the largest interval out when estimating the usual spacing.
    const typicalGap = medianNumber$$module$synpdf(openGaps.sort((a, b) => a - b).slice(0, -1));
    const minimumGap = Math.max(15 * spacing, 1.6 * typicalGap);
    const recovered = [];

    gaps.forEach((gap, i) => {
        if (gap < minimumGap) return;
        const upper = systems[i];
        const lower = systems[i + 1];
        const left = Math.max(upper.xs.x1, lower.xs.x1);
        const right = Math.min(upper.xs.x2, lower.xs.x2);
        if (right - left < 20 * spacing) return;
        const columns = [0.30, 0.50, 0.70].map(fraction => Math.round(left + (right - left) * fraction));
        const top = Math.ceil(Math.max(...columns.map(x => getSystemTopBottomAtX(upper, x).bottom)));
        const bottom = Math.floor(Math.min(...columns.map(x => getSystemTopBottomAtX(lower, x).top)));
        const step = Math.max(1, Math.round(2 * spacing));

        for (let y = top + step; y <= bottom - step; y += step) {
            if (recovered.some(staff => Math.abs(getStaffSystemCenter$$module$synpdf(staff.system) - y) <= 3 * spacing)) continue;
            const seeds = columns.map(x => ({ x, lines: detectStaffBundleAroundPoint(image.pixelData, image.stride, image.width, x, y, spacing) }))
                .filter(seed => seed.lines && y >= seed.lines[0] && y <= seed.lines[4]);
            const supported = seeds.find(seed => seeds.some(other => other !== seed && Math.abs(seed.lines[2] - other.lines[2]) <= spacing));
            if (!supported) continue;
            const fitted = findClickedStaffGeometry(image, supported.x, supported.lines[2], upper);
            if (!fitted || fitted.xs.x2 - fitted.xs.x1 < (right - left) / 2) continue;
            const ends = [getSystemTopBottomAtX(fitted, fitted.xs.x1), getSystemTopBottomAtX(fitted, fitted.xs.x2)];
            if (ends.some(end => end.top <= top || end.bottom >= bottom)) continue;
            recovered.push({ index: i + 1, system: fitted });
        }
    });

    for (const { index, system } of recovered.reverse()) {
        systems.splice(index, 0, system);
        pageData.bxs.splice(index, 0, [system.xs.x1, system.xs.x2]);
        pageData.quarterSources?.splice(index, 0, 'gap_scan');
    }
}

function staffEditNeighborBars(metrics, pageNumber, index, direction) {
    while (pageNumber > 0 && pageNumber < metrics.length) {
        const systems = metrics[pageNumber]?.bxs || [];
        const bars = systems[index === null ? (direction < 0 ? systems.length - 1 : 0) : index];
        if (bars?.length) return bars;
        pageNumber += direction;
        index = null;
    }
    return null;
}

function saveStaffEdit(metrics, pageNumber, index, removeCount, system, bars, diagnostics = null, reviewThreshold = 0.534) {
    const page = metrics[pageNumber];
    const before = metrics[1]?.partJumps && typeof SynpdfPartJumps !== 'undefined' &&
        (SynpdfPartJumps.hasValidJumps ? SynpdfPartJumps.hasValidJumps(metrics) : true)
        ? MetricStore.getMetricData() : null;
    if (!system || !removeCount) {
        const removed = removeCount ? page.bxs[index] : null;
        const previous = staffEditNeighborBars(metrics, pageNumber, index - 1, -1);
        const following = staffEditNeighborBars(metrics, pageNumber, index + removeCount, 1);
        // Removing or inserting a staff must not link the wrong split measure.
        const interruptedSplit = !removed && previous?.at(-1) < 0 && following?.[0] < 0;
        if (interruptedSplit || (previous?.at(-1) < 0 && removed?.[0] < 0)) {
            previous[previous.length - 1] = Math.abs(previous.at(-1));
        }
        if (interruptedSplit || (following?.[0] < 0 && removed?.at(-1) < 0)) {
            following[0] = Math.abs(following[0]);
        }
    }
    page.cxs.splice(index, removeCount, ...(system ? [system] : []));
    page.bxs.splice(index, removeCount, ...(system ? [bars] : []));
    if (page.quarterSources?.length === page.cxs.length + removeCount - (system ? 1 : 0)) {
        page.quarterSources.splice(index, removeCount, ...(system ? ['manual'] : []));
    }
    if (page.reviewSignals?.length === page.cxs.length + removeCount - (system ? 1 : 0)) {
        const replacement = system && diagnostics && typeof buildSystemReviewSignals === 'function'
            ? [buildSystemReviewSignals(system, bars, diagnostics, { threshold: reviewThreshold })]
            : (system ? [null] : []);
        page.reviewSignals.splice(index, removeCount, ...replacement);
    }
    if (before) {
        try {
            SynpdfPartJumps.rebase(before, metrics);
        } catch (error) {
            alert(error.message);
            return;
        }
    }
    if (!MetricStore.setMetricData(metrics, { clone: false })) return;
    if (typeof document !== 'undefined' && typeof document.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
        document.dispatchEvent(new CustomEvent('synpdf:part-jumps-changed'));
    }
    window.SynpdfCorrectionTools?.replaceSystemBaselinesForPage?.(pageNumber, page, index, system ? [diagnostics] : [], removeCount);
    requestRefresh({ preferLiveData: true });
}

async function insertClickedStaff(metrics, pageNumber, system, image) {
    const canvas = getCurrentPageCanvas();
    const originalPage = JSON.stringify(metrics[pageNumber]);
    const canUseFcn = typeof BarlineFcnCNN !== 'undefined' && BarlineFcnCNN &&
        typeof BarlineFcnCNN.isOnnxConfigured === 'function' && BarlineFcnCNN.isOnnxConfigured() &&
        typeof BarlineFcnCNN.loadAsync === 'function' &&
        typeof BarlineDetectV2.findBarLinesFcnAsync === 'function';
    const canUsePatchCnn = typeof BarlinePatchCNN !== 'undefined' &&
        typeof BarlinePatchCNN.predictBatchCandidatesAsync === 'function';
    const diagnostics = (canUseFcn || canUsePatchCnn) ? [] : null;
    staffAddInProgress = true;
    try {
        let bars;
        let reviewThreshold = 0.534;
        let useFcn = false;
        let fcnInputMode = 'gray_box';
        if (canUseFcn) {
            try {
                const fcnRes = await BarlineFcnCNN.loadAsync();
                if (fcnRes) {
                    useFcn = true;
                    reviewThreshold = (fcnRes.metadata && typeof fcnRes.metadata.threshold === 'number')
                        ? fcnRes.metadata.threshold : 0.45;
                    if (fcnRes.metadata && fcnRes.metadata.input_mode) fcnInputMode = fcnRes.metadata.input_mode;
                }
            } catch (_fcnErr) { /* fall back to patch CNN or heuristic below */ }
        }
        if (useFcn) {
            const detected = await BarlineDetectV2.findBarLinesFcnAsync(system, image.stride, image.pixelData, image.width, {
                classifierMode: 'cnn_only',
                cnnThreshold: reviewThreshold,
                fcnInputMode,
                reviewMinScore: 0.02,
                allowV1Fallback: false,
                diagnostics
            });
            bars = normalizeDetectedSystemBarlines(system, detected, undefined, image);
        } else if (canUsePatchCnn) {
            await prepareBarlineDetectionModel();
            const detected = await BarlineDetectV2.findBarLinesV2(system, image.stride, image.pixelData, image.width,
                { classifierMode: 'cnn_only', cnnThreshold: 0.534, allowV1Fallback: false, diagnostics });
            bars = normalizeDetectedSystemBarlines(system, detected, undefined, image);
        } else {
            bars = detectMergedSystemBarlines(image, system, getSystemEstimatedSpatium(system));
        }
        const live = MetricStore.getMetricData();
        const page = live?.[pageNumber];
        // The CNN can finish after navigation or a separate edit to this page.
        if (getDisplayedPageNumber() !== pageNumber || getCurrentPageCanvas() !== canvas ||
            JSON.stringify(page) !== originalPage) return;
        const top = getSystemSortTop(system);
        const next = page.cxs.findIndex(staff => getSystemSortTop(staff) > top);
        saveStaffEdit(live, pageNumber, next < 0 ? page.cxs.length : next, 0, system, bars, diagnostics, reviewThreshold);
    } catch (error) {
        console.error('Could not add the detected staff:', error);
        if (getDisplayedPageNumber() === pageNumber && getCurrentPageCanvas() === canvas) {
            alert('Could not detect barlines for that staff. Click it again to retry.');
        }
    } finally {
        staffAddInProgress = false;
    }
}

function handleDeleteStaffClick(event) {
    const metrics = MetricStore.getMetricData();
    const pageNumber = getDisplayedPageNumber();
    const page = metrics?.[pageNumber];
    if (!page?.cxs?.length || !Array.isArray(page.bxs)) return;
    const { x, y } = getNotationPoint(event);
    const index = findStaffAtPoint(page.cxs, x, y);
    if (index < 0) return;

    const system = page.cxs[index];
    if (!system.autoDivisi) {
        saveStaffEdit(metrics, pageNumber, index, 1);
        return;
    }
    const members = getDivisiSingleStaves(system, metrics[0]);
    const memberIndex = findStaffAtPoint(members, x, y);
    if (memberIndex < 0) return;
    members.splice(memberIndex, 1);
    const bars = page.bxs[index];
    if (members.length === 1) {
        applyExistingBoundaryXs(members[0], bars);
        if (system.restSplitXs) members[0].restSplitXs = system.restSplitXs.slice();
        if (system.tacetXs) members[0].tacetXs = system.tacetXs.slice();
        saveStaffEdit(metrics, pageNumber, index, 1, members[0], bars);
        return;
    }
    system.autoDivisi.staves = members;
    system.autoDivisi.width = metrics[0];
    for (const side of ['csl', 'csr']) {
        system[side] = [Math.min(...members.map(staff => (staff[side] || staff.cs)[0])),
            Math.max(...members.map(staff => (staff[side] || staff.cs).at(-1)))];
    }
    system.cs = system.csl.map((line, i) => (line + system.csr[i]) / 2);
    saveStaffEdit(metrics, pageNumber, index, 1, system, bars);
}

function handleSCxs(event) {
    if (!GeometryModeActive) {
        return false;
    }
    if (staffAddInProgress) return true;
    if (typeof BarlineDetectV2 === 'undefined') {
        alert("V2 Detection module is not loaded.");
        return true;
    }

    let pageData = MetricStore.getMetricData();
    let pagenum = parseInt(document.getElementById('pagenum').value);
    const page = pageData?.[pagenum];
    if (!page || !Array.isArray(page.cxs) || !Array.isArray(page.bxs)) {
        return true;
    }

    const pageImageData = getCurrentPageImageData();
    if (!pageImageData) {
        alert("No page pixel data available from the current canvas. Please reload the page.");
        return true;
    }

    var point = getNotationPoint(event);
    var x = Math.round(point.x);
    var y = Math.round(point.y);
    let systemIndex = findStaffAtPoint(page.cxs, x, y);
    let fitted = null;
    if (systemIndex >= 0) {
        fitted = refitSystemAtPoint(page.cxs[systemIndex], page.bxs[systemIndex], x, y, pageImageData);
    } else {
        const nearby = findStaffAtPoint(page.cxs, x, y, pageImageData.width / 12);
        const existing = page.cxs[nearby];
        const printed = findClickedStaffGeometry(pageImageData, x, y, existing);
        if (printed) {
            const spacing = getSystemEstimatedSpatium(printed);
            if (existing && !existing.autoDivisi) {
                const bounds = getSystemTopBottomAtX(existing, x);
                const center = Math.round((bounds.top + bounds.bottom) / 2);
                const printedBounds = getSystemTopBottomAtX(printed, x);
                const distance = Math.abs(center - (printedBounds.top + printedBounds.bottom) / 2);
                // The old refit can recover a misplaced seed. Keep a nearby
                // detected staff intact if its own location has printed lines.
                if (distance <= 2 * spacing || (distance <= 6 * spacing &&
                    !refitSystemAtPoint(existing, page.bxs[nearby], x, center, pageImageData))) {
                    fitted = refitSystemAtPoint(existing, page.bxs[nearby], x, y, pageImageData);
                    systemIndex = nearby;
                }
            }
            if (systemIndex < 0) {
                return insertClickedStaff(pageData, pagenum, printed, pageImageData);
            }
        }
    }

    if (!fitted) {
        alert("Could not fit that staff. Click within its printed five lines, away from dense notes.");
        return true;
    }
    page.cxs[systemIndex] = fitted;

    MetricStore.setMetricData(pageData, { clone: false });
    requestRefresh({ preferLiveData: true });
    return true;
}

// Example: Submitting the "Add Composer" form



//Allows user to manually mass correct timing across a range - adjustTimeValues(deTijden$$module$synpdf, 5, 10, 0.5);
const adjT = (startIndex, endIndex, timeShift) => (startIndex < 0 || endIndex >= deTijden$$module$synpdf.length || startIndex > endIndex) ? console.error("Invalid indices") : deTijden$$module$synpdf.slice(startIndex, endIndex + 1).forEach(item => item.t += timeShift);

function avgT(startIndex, endIndex) {
    // Ensure the indices are within the bounds of the array
    if (startIndex < 0 || endIndex >= deTijden$$module$synpdf.length || startIndex > endIndex) {
        console.error("Invalid indices");
        return;
    }

    // Calculate the total range and average increment
    const totalRange = deTijden$$module$synpdf[endIndex].t - deTijden$$module$synpdf[startIndex].t;
    const count = endIndex - startIndex;
    const averageIncrement = totalRange / count;

    // Update the "t" values in the specified range with the calculated average increment, rounded to 3 decimal places
    for (let i = 1; i <= count; i++) {
        deTijden$$module$synpdf[startIndex + i].t = parseFloat((deTijden$$module$synpdf[startIndex].t + i * averageIncrement).toFixed(3));
    }
}

function gotoMeasure() {
    const input = document.getElementById('detix-input');
    let measureNumber = input.value === "" ? NaN : parseInt(input.value, 10);
    const maxMeasure = deTijden$$module$synpdf.length - 2; //2 because 1 is final cutoff and 2 is last measure starting barline

    if (isNaN(measureNumber) || measureNumber < 0) {
        measureNumber = 0;
    } else if (measureNumber > maxMeasure) {
        measureNumber = maxMeasure;
    }
    msc_wz$$module$synpdf.time2x(deTijden$$module$synpdf[measureNumber].t);
    input.blur();
    notation.focus();
    return false;
}

function limitInputLength(input) {
    if (input.value.length > 4) {
        input.value = input.value.slice(0, 4);
    }
}

function addM(startMix, endMix, initialT, incrementT) {
    const currentMeasure = deTijden$$module$synpdf[detix$$module$synpdf];
    const newEntries = [];

    for (let mix = startMix; mix <= endMix; mix++) {
        const t = initialT + (mix - startMix) * incrementT + currentMeasure.t;
        newEntries.push({ "t": t, "mix": mix });
    }

    // Insert new entries after the current measure
    deTijden$$module$synpdf.splice(detix$$module$synpdf + 1, 0, ...newEntries);

    // Check if the next mix value after the inserted entries is sequential
    const nextMixIndex = detix$$module$synpdf + newEntries.length + 1;
    const expectedNextMix = endMix + 1;

    if (nextMixIndex < deTijden$$module$synpdf.length) {
        for (let i = nextMixIndex; i < deTijden$$module$synpdf.length; i++) {
            if (deTijden$$module$synpdf[i].mix === expectedNextMix) {
                // Delete all entries from nextMixIndex to i-1
                deTijden$$module$synpdf.splice(nextMixIndex, i - nextMixIndex);
                break;
            }
        }
    }
};

let measureThreshold = 0.35;
let timingMatches = [];
let currentMatchIndex = -1;

function findTimingMatches() {
    timingMatches = [];
    for (let i = 0; i < deTijden$$module$synpdf.length - 1; i++) {
        let time_diff = deTijden$$module$synpdf[i + 1]['t'] - deTijden$$module$synpdf[i]['t'];
        if (time_diff <= measureThreshold) {
            timingMatches.push(i);
        }
    }
}

function updateMeasureThreshold() {
    const newThreshold = parseFloat(document.getElementById('threshold-input').value);
    if (newThreshold !== measureThreshold) {
        measureThreshold = newThreshold;
        currentMatchIndex = -1; // Reset current match index
        findTimingMatches(); // Recalculate matches
    }
}

function checkTiming() {
    updateMeasureThreshold();

    if (timingMatches.length > 0) {
        // Find the next match index
        currentMatchIndex = (currentMatchIndex + 1) % timingMatches.length;
        detix$$module$synpdf = timingMatches[currentMatchIndex];
        msc_wz$$module$synpdf.time2x(deTijden$$module$synpdf[detix$$module$synpdf].t);
        document.getElementById('match-info').textContent = `${currentMatchIndex + 1}/${timingMatches.length}`;
    } else {
        console.log('No measure found with time difference less than', measureThreshold, 'seconds.');
        document.getElementById('match-info').textContent = '0/0';
    }
}

function prevTiming() {
    updateMeasureThreshold();

    if (timingMatches.length > 0) {
        // Find the previous match index
        currentMatchIndex = (currentMatchIndex - 1 + timingMatches.length) % timingMatches.length;
        detix$$module$synpdf = timingMatches[currentMatchIndex];
        msc_wz$$module$synpdf.time2x(deTijden$$module$synpdf[detix$$module$synpdf].t);
        document.getElementById('match-info').textContent = `${currentMatchIndex + 1}/${timingMatches.length}`;
    } else {
        console.log('No measure found with time difference less than', measureThreshold, 'seconds.');
        document.getElementById('match-info').textContent = '0/0';
    }
}

function refreshMatches() {
    const previousDetix = detix$$module$synpdf;
    findTimingMatches();
    // Keep the current measure index the same if it's still in the matches, otherwise find the closest
    currentMatchIndex = timingMatches.indexOf(previousDetix);
    if (currentMatchIndex === -1 && timingMatches.length > 0) {
        // If the current measure is not in the matches, find the closest match
        currentMatchIndex = timingMatches.findIndex(match => match > previousDetix);
        if (currentMatchIndex === -1) {
            currentMatchIndex = timingMatches.length - 1; // If no match is found, use the last match
        }
    }
    document.getElementById('match-info').textContent = currentMatchIndex !== -1
        ? `${currentMatchIndex + 1}/${timingMatches.length}`
        : `0/${timingMatches.length}`;
    console.log('Timing matches refreshed.');
}

function frontT(startIndex, endIndex) {
    // Calculate the total time between startIndex and endIndex + 1
    if (startIndex < 0 || endIndex + 1 >= deTijden$$module$synpdf.length) {
        console.error("Invalid index values provided.");
        return;
    }

    const totalT = deTijden$$module$synpdf[endIndex + 1]['t'] - deTijden$$module$synpdf[startIndex]['t'];

    // Update the time of the first measure to include the total time
    deTijden$$module$synpdf[startIndex + 1]['t'] += totalT;

    // Update the subsequent measures with a minimal increment
    for (let i = startIndex + 2; i <= endIndex; i++) {
        deTijden$$module$synpdf[i]['t'] = deTijden$$module$synpdf[i - 1]['t'] + 0.001;
    }
}


// Function to fetch and load a .js file via load_js.php
function fetchAndLoadJsFile(pieceId) {
    // Construct the URL to the load_js.php script with the piece_id parameter
    const loadJsUrl = `./load_file.php?piece_id=${encodeURIComponent(pieceId)}`;

    fetch(loadJsUrl)
        .then(response => {
            if (!response.ok) {
                // If the response is not OK, throw an error to be caught below
                return response.text().then(text => {
                    throw new Error(text || `HTTP error! status: ${response.status}`);
                });
            }
            return response.text(); // Since it's a .js file
        })
        .then(rawJsContent => {
            // Create a Blob from the raw JS content
            const blob = new Blob([rawJsContent], { type: 'application/javascript' });

            // Attempt to extract the filename from the raw JS content (optional)
            // Assuming you have a comment in the .js file like "// Filename: 183-39.js"
            const filenameMatch = rawJsContent.match(/\/\/\s*Filename:\s*(\S+)/i);
            const filename = filenameMatch ? filenameMatch[1] : `${pieceId}-unknown.js`;

            // Create a File object from the Blob
            const file = new File([blob], filename, { type: 'application/javascript' });

            // Pass the File object to your existing processing function
            readLocalFile$$module$synpdf(file);
        })
        .catch(error => {
            console.error('Error fetching or processing .js file:', error);
            $("#err").text(`Error loading file: ${error.message}`);
        });
}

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
                populateRecordingsDropdown(data.data);
            } else {
                console.error('Error fetching recordings:', data.data);
                document.getElementById("err").textContent = `Error fetching recordings: ${data.data}`;
            }
        })
        .catch(error => {
            console.error('Error fetching recordings:', error);
            document.getElementById("err").textContent = `Error fetching recordings: ${error.message}`;
        });
}

// Global Set to store YouTube IDs
const youtubeIds = new Set();

// Function to decode HTML entities
function decodeHTMLEntities(text) {
    var parser = new DOMParser();
    var dom = parser.parseFromString('<!doctype html><body>' + text, 'text/html');
    return dom.body.textContent;
}

// Function to populate the recordings dropdown
function populateRecordingsDropdown(recordings) {
    const dropdown = document.getElementById('recordingsAlready');

    // Clear existing options
    dropdown.options.length = 0;

    youtubeIds.clear(); // Ensure it's empty before adding new IDs

    if (recordings.length === 0) {
        const option = document.createElement('option');
        option.text = 'No recordings available';
        option.value = '';
        dropdown.add(option);
        return;
    }

    recordings.forEach((recording, index) => {
        const option = document.createElement('option');
        // Decode HTML entities before setting the text
        const decodedConductor = decodeHTMLEntities(recording.conductor_name);
        const decodedEnsemble = decodeHTMLEntities(recording.ensemble_name);
        option.text = `${recording.year} - ${decodedConductor} (${decodedEnsemble})`;
        option.value = index;
        dropdown.add(option);
        youtubeIds.add(recording.youtube_id.trim());
    });
}

document.addEventListener('DOMContentLoaded', function () {
    const gotoForm = document.getElementById('goto-measure-form');
    if (gotoForm) gotoForm.addEventListener('submit', function (event) {
        event.preventDefault();
        return gotoMeasure();
    });

    const checkTimingBtn = document.getElementById('check-timing-btn');
    if (checkTimingBtn) checkTimingBtn.addEventListener('click', checkTiming);

    const prevTimingBtn = document.getElementById('prev-timing-btn');
    if (prevTimingBtn) prevTimingBtn.addEventListener('click', prevTiming);

    const refreshBtn = document.getElementById('refresh-btn');
    if (refreshBtn) refreshBtn.addEventListener('click', refreshMatches);

    var form = document.getElementById('addnewrecordingform');
    if (form) {
        form.addEventListener('submit', function (event) {
            event.preventDefault(); // Prevent the default form submission

            // Update form data with dynamically modified values
            var updatedJsonData = JSON.stringify(deTijden$$module$synpdf);
            document.getElementById('times_arr_data').value = updatedJsonData;

            var youtubeId = opt$$module$synpdf.yubvid;
            if (!youtubeId || youtubeId.trim() === '') {
                alert("YouTube ID is missing");
                return;
            }
            document.getElementById('youtube_id').value = youtubeId;

            var offsetJs = (offset$$module$synpdf);
            document.getElementById('offset_js').value = offsetJs;

            var scoreFnm = scoreFnm$$module$synpdf;
            if (!scoreFnm || !scoreFnm.includes('-')) {
                alert("No file selected or filename is incorrectly formatted.");
                return;
            }
            var pieceId = scoreFnm.split('-')[0];
            document.getElementById('piece_id').value = pieceId;

            // Prepare FormData object for AJAX request
            const formData = new FormData(form);
            formData.append('action', 'add_recording');

            // Perform the AJAX request
            fetch('./dispatcher.php', {
                method: "POST",
                headers: window.mwCsrfToken ? { 'X-CSRF-Token': window.mwCsrfToken } : {},
                body: formData
            })
                .then(response => response.text())  // Assuming the server responds with plain text
                .then(data => {
                    console.log(data);  // Log server response to the console
                    if (data.startsWith('Error')) {
                        alert("Form submission failed: " + data);  // Show error if starts with 'Error'
                    } else if (data === "success") {
                        alert("Form submitted successfully");
                        // Optionally reset the form or redirect the user
                        // form.reset();
                        // window.location.href = 'some-confirmation-page.html';
                    }
                })
                .catch(error => {
                    console.error("Error during form submission: ", error);
                    alert("An error occurred: " + error.message);
                });
        });
    }

    const loadBtn = document.getElementById('loadBtn');
    const pieceSelect = document.getElementById('piece_id1');
    const partSelect = document.getElementById('sync-part');
    const pdfInput = document.getElementById('fknp');
    const exportTdBtn = document.getElementById('export-td-btn');
    if (pieceSelect && partSelect && !window.location.href.includes('ml-label')) {
        pieceSelect.addEventListener('change', async function () {
            const pieceId = pieceSelect.value.trim();
            if (!pieceId) {
                partSelect.innerHTML = '<option value="">— choose a piece first —</option>';
                partSelect.disabled = true;
                return;
            }

            try {
                const parts = await fetchPartsForPiece(pieceId);
                populateEditModePartDropdown(parts, pieceId);
            } catch (err) {
                console.error(err);
                partSelect.innerHTML = '<option value="">(Error loading parts)</option>';
                partSelect.disabled = true;
            }
        });
    }
    if (loadBtn && pieceSelect) {
        // Only attach if it's the intended load button on the normal edit mode
        // In ML labeler, ML label tools handles this
        if (!window.location.href.includes('ml-label')) {
            loadBtn.addEventListener('click', async function () {
                const pieceId = pieceSelect.value.trim();

                if (!pieceId) {
                    alert('Please select a piece.');
                    return;
                }

                if (partSelect && partSelect.value) {
                    try {
                        await bootEditModeFromDb(pieceId, partSelect.value.trim());
                    } catch (err) {
                        console.error('Error loading score from DB:', err);
                        alert('Error loading score: ' + err.message);
                        return;
                    }
                } else {
                    if (MetricStore && typeof MetricStore.clearGroundTruthMetricData === 'function') {
                        MetricStore.clearGroundTruthMetricData();
                    }
                    fetchAndLoadJsFile(pieceId);
                }
                loadAlreadySyncedRecordings(pieceId);
            });
        }
    }
    if (pdfInput && MetricStore && typeof MetricStore.clearGroundTruthMetricData === 'function') {
        pdfInput.addEventListener('change', function () {
            MetricStore.clearGroundTruthMetricData();
        });
    }
    if (exportTdBtn) {
        exportTdBtn.addEventListener('click', function () {
            exportCurrentMetricDataAsTd();
        });
    }

    const rewindBtn = document.getElementById('rewind');
    if (rewindBtn) {
        rewindBtn.addEventListener('click', function () {
            lastSynced$$module$synpdf = -1;
            detix$$module$synpdf = 0;
            demix$$module$synpdf = 0;
            opt$$module$synpdf.pagenum = 1;
            msc_wz$$module$synpdf.time2x(0);
            resetTiming$$module$synpdf();
        });
    }
});



//Prevent resize with mousewheel on the notation section as this redisplays the advanced settings
function stopWheelZoom(event) {
    if (event.ctrlKey == true) {
        event.preventDefault();
    }
}
const notContainer = document.getElementById('notation');
if (notContainer) {
    notContainer.addEventListener('mousewheel', stopWheelZoom);
}

//hide database tools on page load
$('#database-menus').hide()

// --- Barline Detect V2 Integration ---
$(document).ready(function () {
    let batchDetectionInProgress = false;

    $('#advncd').on('change', function () {
        if (!this.checked) {
            return;
        }

        seedMetricStorageFromMemory();
    });

    var barlinePageWorkerPoolState = { promise: null, pool: null, mode: null, failed: false, generation: 0, idleTimer: null };

    function clearBarlinePageWorkerPoolIdleTimer() {
        if (barlinePageWorkerPoolState.idleTimer) {
            clearTimeout(barlinePageWorkerPoolState.idleTimer);
            barlinePageWorkerPoolState.idleTimer = null;
        }
    }

    function releaseBarlinePageWorkerPool() {
        clearBarlinePageWorkerPoolIdleTimer();
        barlinePageWorkerPoolState.generation++;
        var pool = barlinePageWorkerPoolState.pool;
        barlinePageWorkerPoolState.pool = null;
        barlinePageWorkerPoolState.promise = null;
        barlinePageWorkerPoolState.mode = null;
        if (pool && typeof pool.destroy === 'function') {
            try { pool.destroy(); } catch (_e) { /* ignore */ }
        }
    }

    function releaseStandaloneCnnRuntimes() {
        if (typeof resetBarlineModelPreparation === 'function') resetBarlineModelPreparation();
        if (typeof BarlineFcnCNN !== 'undefined' && BarlineFcnCNN && typeof BarlineFcnCNN.release === 'function') {
            try { BarlineFcnCNN.release(); } catch (_e) { /* ignore */ }
        }
        if (typeof BarlinePatchCNN !== 'undefined' && BarlinePatchCNN && typeof BarlinePatchCNN.release === 'function') {
            try { BarlinePatchCNN.release(); } catch (_e) { /* ignore */ }
        }
        if (typeof SynpdfMultimeasureRestDetect !== 'undefined' && SynpdfMultimeasureRestDetect && typeof SynpdfMultimeasureRestDetect.release === 'function') {
            try { SynpdfMultimeasureRestDetect.release(); } catch (_e) { /* ignore */ }
        }
        if (typeof SynpdfDivisiCnn !== 'undefined' && SynpdfDivisiCnn && typeof SynpdfDivisiCnn.release === 'function') {
            try { SynpdfDivisiCnn.release(); } catch (_e) { /* ignore */ }
        }
        if (typeof SynpdfFullScoreCnn !== 'undefined' && SynpdfFullScoreCnn && typeof SynpdfFullScoreCnn.release === 'function') {
            try { SynpdfFullScoreCnn.release(); } catch (_e) { /* ignore */ }
        }
    }

    function releaseAllCnnRuntimes() {
        releaseBarlinePageWorkerPool();
        releaseStandaloneCnnRuntimes();
    }

    function scheduleBarlinePageWorkerPoolIdleRelease(delayMs) {
        clearBarlinePageWorkerPoolIdleTimer();
        if (typeof setTimeout !== 'function') return;
        barlinePageWorkerPoolState.idleTimer = setTimeout(function () {
            barlinePageWorkerPoolState.idleTimer = null;
            if (!batchDetectionInProgress) {
                releaseBarlinePageWorkerPool();
            }
        }, delayMs != null ? delayMs : 30000);
    }

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('pagehide', releaseAllCnnRuntimes);
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
        document.addEventListener('synpdf:part-submitted', releaseAllCnnRuntimes);
    }

    function extractColumnZeroEditorFunctions(sourceText) {
        var text = String(sourceText || '').replace(/\r\n/g, '\n');
        var out = [];
        var re = /^(?:async )?function\s+[\w$]+\s*\(/gm;
        var match;
        while ((match = re.exec(text)) !== null) {
            var endIdx = text.indexOf('\n}', re.lastIndex);
            if (endIdx < 0) break;
            out.push(text.slice(match.index, endIdx + 2));
            re.lastIndex = endIdx + 2;
        }
        return out.join('\n');
    }

    function findLoadedScriptUrl(filename) {
        if (typeof document === 'undefined' || !document.scripts) return null;
        for (var i = 0; i < document.scripts.length; i++) {
            var src = document.scripts[i] && document.scripts[i].src;
            if (!src) continue;
            var clean = src.split(/[?#]/)[0];
            if (clean.endsWith('/' + filename) || clean === filename) return src;
        }
        try {
            if (typeof window !== 'undefined' && window.location && window.location.href) {
                return new URL(filename, window.location.href).href;
            }
        } catch (_e) { /* ignore */ }
        return null;
    }

    function canUseBarlinePageWorkerPool(runMode) {
        if (barlinePageWorkerPoolState.failed) return false;
        if (typeof Worker !== 'function' || typeof Blob !== 'function' ||
            typeof URL !== 'function' || typeof URL.createObjectURL !== 'function' ||
            typeof fetch !== 'function') {
            return false;
        }
        var isFullScoreMode = runMode === 'full_score';
        var cfg = typeof BarlinePatchCnnOnnxConfig !== 'undefined' ? BarlinePatchCnnOnnxConfig : null;
        if (isFullScoreMode) {
            var fsCfg = typeof window !== 'undefined' ? window.FullScoreCnnOnnxConfig : null;
            if (!fsCfg || !fsCfg.enabled || !fsCfg.breakModelUrl || !fsCfg.barlineModelUrl ||
                !(fsCfg.wasmRoot || (cfg && cfg.wasmRoot)) || fsCfg.usePageWorkerPool === false ||
                (cfg && cfg.usePageWorkerPool === false)) {
                return false;
            }
            return true;
        }
        var fcnCfg = typeof window !== 'undefined' ? window.BarlineFcnOnnxConfig : null;
        var hasPartModel = !!((fcnCfg && fcnCfg.enabled && fcnCfg.modelUrl) || (cfg && cfg.enabled && cfg.modelUrl));
        var wasmRoot = (fcnCfg && fcnCfg.wasmRoot) || (cfg && cfg.wasmRoot);
        if (!hasPartModel || !wasmRoot || (cfg && cfg.usePageWorkerPool === false) || (fcnCfg && fcnCfg.usePageWorkerPool === false)) {
            return false;
        }
        return true;
    }

    async function getBarlinePageWorkerPool(runMode, options) {
        var poolMode = runMode === 'full_score' ? 'full_score' : 'cnn_only';
        var reqWidth = Number(options && options.targetWidth) || 0;
        var highResPool = reqWidth >= 3000;
        clearBarlinePageWorkerPoolIdleTimer();
        if ((barlinePageWorkerPoolState.pool || barlinePageWorkerPoolState.promise) &&
            barlinePageWorkerPoolState.mode !== poolMode) {
            releaseBarlinePageWorkerPool();
        }
        if (barlinePageWorkerPoolState.pool) return barlinePageWorkerPoolState.pool;
        if (!canUseBarlinePageWorkerPool(poolMode)) return null;
        if (!barlinePageWorkerPoolState.promise) {
            var initGen = barlinePageWorkerPoolState.generation;
            barlinePageWorkerPoolState.mode = poolMode;
            barlinePageWorkerPoolState.promise = (async function () {
                var destroyAll = null;
                try {
                    var isFullScorePool = poolMode === 'full_score';
                    var cfg = (typeof BarlinePatchCnnOnnxConfig !== 'undefined' && BarlinePatchCnnOnnxConfig) || {};
                    var mmrCfg = typeof RestDigitCnnOnnxConfig !== 'undefined' ? RestDigitCnnOnnxConfig : null;
                    var fcnCfg = typeof window !== 'undefined' ? window.BarlineFcnOnnxConfig : null;
                    var divisiCfg = typeof window !== 'undefined' ? window.DivisiCnnOnnxConfig : null;
                    var fsCfg = typeof window !== 'undefined' ? window.FullScoreCnnOnnxConfig : null;
                    var resolveUrl = function (u) {
                        if (!u) return null;
                        try { return new URL(u, window.location.href).href; } catch (_e) { return u; }
                    };

                    var wasmRootUrl = resolveUrl((isFullScorePool && fsCfg && fsCfg.wasmRoot) || (fcnCfg && fcnCfg.wasmRoot) || cfg.wasmRoot);
                    var ortUrl = resolveUrl(cfg.ortWasmScriptUrl || (fcnCfg && fcnCfg.ortWasmScriptUrl) || (wasmRootUrl + 'ort.wasm.min.js'));
                    var runtimeUrl = isFullScorePool ? null : findLoadedScriptUrl('barline-patch-cnn-runtime.js');
                    var barlineDetectUrl = isFullScorePool ? null : findLoadedScriptUrl('barline-detect-v2.js');
                    var mmrDetectUrl = isFullScorePool ? null : findLoadedScriptUrl('multimeasure-rest-detect.js');
                    var divisiDetectUrl = isFullScorePool ? null : findLoadedScriptUrl('divisi-cnn-detect.js');
                    var fsDetectUrl = isFullScorePool ? findLoadedScriptUrl('fullscore-cnn-detect.js') : null;
                    var synpdfUrl = findLoadedScriptUrl('synpdf-edit-mode.js');
                    var toolsUrl = findLoadedScriptUrl('edit-mode-tools.js');
                    if (!ortUrl || !synpdfUrl || !toolsUrl ||
                        (isFullScorePool ? !fsDetectUrl : (!runtimeUrl || !barlineDetectUrl))) {
                        throw new Error('Missing script URLs for page worker pool');
                    }

                    // Only fetch and initialize the ONNX models actually used by this pool mode.
                    var fcnModelUrl = (!isFullScorePool && fcnCfg && fcnCfg.enabled && fcnCfg.modelUrl) ? resolveUrl(fcnCfg.modelUrl) : null;
                    var fcnMetaUrl = (!isFullScorePool && fcnCfg && fcnCfg.enabled && fcnCfg.metadataUrl) ? resolveUrl(fcnCfg.metadataUrl) : null;
                    var needPatchModel = !isFullScorePool && !fcnModelUrl;
                    var modelUrl = (needPatchModel && cfg.enabled && cfg.modelUrl) ? resolveUrl(cfg.modelUrl) : null;
                    var metaUrl = (needPatchModel && cfg.metadataUrl) ? resolveUrl(cfg.metadataUrl) : null;
                    var mmrPresUrl = (!isFullScorePool && mmrCfg && mmrCfg.enabled && mmrCfg.presenceModelUrl) ? resolveUrl(mmrCfg.presenceModelUrl) : null;
                    var mmrDigUrl = (!isFullScorePool && mmrCfg && mmrCfg.enabled && mmrCfg.modelUrl) ? resolveUrl(mmrCfg.modelUrl) : null;
                    var divPairUrl = (!isFullScorePool && divisiCfg && divisiCfg.enabled && divisiCfg.pairModelUrl) ? resolveUrl(divisiCfg.pairModelUrl) : null;
                    var divBarUrl = (!isFullScorePool && divisiCfg && divisiCfg.enabled && divisiCfg.barlineModelUrl) ? resolveUrl(divisiCfg.barlineModelUrl) : null;
                    var divBarMetaUrl = (!isFullScorePool && divisiCfg && divisiCfg.enabled && divisiCfg.barlineMetaUrl) ? resolveUrl(divisiCfg.barlineMetaUrl) : null;
                    var divMmrUrl = (!isFullScorePool && divisiCfg && divisiCfg.enabled && divisiCfg.mmrModelUrl) ? resolveUrl(divisiCfg.mmrModelUrl) : null;
                    var fsBreakUrl = (isFullScorePool && fsCfg && fsCfg.enabled && fsCfg.breakModelUrl) ? resolveUrl(fsCfg.breakModelUrl) : null;
                    var fsBreakMetaUrl = (isFullScorePool && fsCfg && fsCfg.enabled && fsCfg.breakMetaUrl) ? resolveUrl(fsCfg.breakMetaUrl) : null;
                    var fsBarUrl = (isFullScorePool && fsCfg && fsCfg.enabled && fsCfg.barlineModelUrl) ? resolveUrl(fsCfg.barlineModelUrl) : null;
                    var fsBarMetaUrl = (isFullScorePool && fsCfg && fsCfg.enabled && fsCfg.barlineMetaUrl) ? resolveUrl(fsCfg.barlineMetaUrl) : null;

                    var resps = await Promise.all([
                        fetch(synpdfUrl),
                        fetch(toolsUrl),
                        modelUrl ? fetch(modelUrl) : Promise.resolve(null),
                        metaUrl ? fetch(metaUrl, { cache: 'no-store' }) : Promise.resolve(null),
                        fetch(wasmRootUrl + 'ort-wasm-simd-threaded.wasm').catch(function () { return null; }),
                        mmrPresUrl ? fetch(mmrPresUrl).catch(function () { return null; }) : Promise.resolve(null),
                        mmrDigUrl ? fetch(mmrDigUrl).catch(function () { return null; }) : Promise.resolve(null),
                        divPairUrl ? fetch(divPairUrl).catch(function () { return null; }) : Promise.resolve(null),
                        divBarUrl ? fetch(divBarUrl).catch(function () { return null; }) : Promise.resolve(null),
                        divBarMetaUrl ? fetch(divBarMetaUrl, { cache: 'no-store' }).catch(function () { return null; }) : Promise.resolve(null),
                        divMmrUrl ? fetch(divMmrUrl).catch(function () { return null; }) : Promise.resolve(null),
                        fsBreakUrl ? fetch(fsBreakUrl).catch(function () { return null; }) : Promise.resolve(null),
                        fsBreakMetaUrl ? fetch(fsBreakMetaUrl, { cache: 'no-store' }).catch(function () { return null; }) : Promise.resolve(null),
                        fsBarUrl ? fetch(fsBarUrl).catch(function () { return null; }) : Promise.resolve(null),
                        fsBarMetaUrl ? fetch(fsBarMetaUrl, { cache: 'no-store' }).catch(function () { return null; }) : Promise.resolve(null),
                        fcnModelUrl ? fetch(fcnModelUrl).catch(function () { return null; }) : Promise.resolve(null),
                        fcnMetaUrl ? fetch(fcnMetaUrl, { cache: 'no-store' }).catch(function () { return null; }) : Promise.resolve(null)
                    ]);
                    if (initGen !== barlinePageWorkerPoolState.generation) return null;
                    if (!resps[0].ok || !resps[1].ok) {
                        throw new Error('Failed to fetch page worker assets');
                    }
                    var synpdfText = await resps[0].text();
                    var toolsText = await resps[1].text();
                    var editorDefs = extractColumnZeroEditorFunctions(synpdfText) + '\n' + extractColumnZeroEditorFunctions(toolsText);
                    var barlineModelBytes = (resps[2] && resps[2].ok) ? await resps[2].arrayBuffer() : null;
                    var barlineMeta = (resps[3] && resps[3].ok) ? await resps[3].json() : { input_shape: [64, 32, 1], crop_config: { x_spatiums: 1.5, y_spatiums: 1.0 } };
                    var wasmBytes = (resps[4] && resps[4].ok) ? await resps[4].arrayBuffer() : null;
                    var mmrPresBytes = (resps[5] && resps[5].ok) ? await resps[5].arrayBuffer() : null;
                    var mmrDigBytes = (resps[6] && resps[6].ok) ? await resps[6].arrayBuffer() : null;
                    var divPairBytes = (resps[7] && resps[7].ok) ? await resps[7].arrayBuffer() : null;
                    var divBarBytes = (resps[8] && resps[8].ok) ? await resps[8].arrayBuffer() : null;
                    var divBarMeta = (resps[9] && resps[9].ok) ? await resps[9].json() : null;
                    var divMmrBytes = (resps[10] && resps[10].ok) ? await resps[10].arrayBuffer() : null;
                    var fsBreakBytes = (resps[11] && resps[11].ok) ? await resps[11].arrayBuffer() : null;
                    var fsBreakMeta = (resps[12] && resps[12].ok) ? await resps[12].json() : null;
                    var fsBarBytes = (resps[13] && resps[13].ok) ? await resps[13].arrayBuffer() : null;
                    var fsBarMeta = (resps[14] && resps[14].ok) ? await resps[14].json() : null;
                    var fcnModelBytes = (resps[15] && resps[15].ok) ? await resps[15].arrayBuffer() : null;
                    var fcnMeta = (resps[16] && resps[16].ok) ? await resps[16].json() : null;
                    // Fall back to the patch model if FCN was configured but its fetch failed.
                    if (!isFullScorePool && !fcnModelBytes && !barlineModelBytes && cfg.enabled && cfg.modelUrl) {
                        var patchFallbackResp = await fetch(resolveUrl(cfg.modelUrl));
                        if (patchFallbackResp && patchFallbackResp.ok) {
                            barlineModelBytes = await patchFallbackResp.arrayBuffer();
                        }
                        if (cfg.metadataUrl) {
                            try {
                                var patchMetaResp = await fetch(resolveUrl(cfg.metadataUrl), { cache: 'no-store' });
                                if (patchMetaResp && patchMetaResp.ok) barlineMeta = await patchMetaResp.json();
                            } catch (_me) { /* keep default metadata */ }
                        }
                    }
                    if (initGen !== barlinePageWorkerPoolState.generation) return null;
                    if (isFullScorePool ? (!fsBreakBytes || !fsBarBytes) : (!fcnModelBytes && !barlineModelBytes)) {
                        throw new Error('Failed to fetch required ONNX model for ' + poolMode + ' worker pool');
                    }

                    var hc = (typeof navigator !== 'undefined' && Number(navigator.hardwareConcurrency)) || 4;
                    var maxWorkers = highResPool ? 3 : (isFullScorePool ? 4 : 6);
                    var workerCount = Math.max(1, Math.min(Math.ceil(hc / 2), maxWorkers));

                    var workerSource = [
                        'self.window = self;',
                        'function _disposeOrtTensor(t) { if (t && typeof t.dispose === "function") { try { t.dispose(); } catch (_e) {} } }',
                        'async function _runOrtSingle(sess, flatArr, dims) {',
                        '  var inN = sess.inputNames[0], outN = sess.outputNames[0];',
                        '  var inT = new self.ort.Tensor("float32", flatArr, dims);',
                        '  var outMap = null;',
                        '  try {',
                        '    var feeds = {}; feeds[inN] = inT;',
                        '    outMap = await sess.run(feeds, [outN]);',
                        '    return new Float32Array(outMap[outN].data);',
                        '  } finally {',
                        '    _disposeOrtTensor(inT);',
                        '    if (outMap) _disposeOrtTensor(outMap[outN]);',
                        '  }',
                        '}',
                        'self.$ = function (sel) { return { prop: function () { return sel === "#sysprf" && !!(self.opt$$module$synpdf && self.opt$$module$synpdf.sysprf); } }; };',
                        'self.opt$$module$synpdf = { onestf: 1, drmpl: 0.4, drmpl2: 0.1, eerst: 0, skipn: 0, seln: 0, zwgrens: 0.7, voorna: 0.9, mtdrmpl: 0.8, dx: 5, fixwd: 2000 };',
                        'self.skipn$$module$synpdf = 0;',
                        'self.spatium$$module$synpdf = 10;',
                        'self.annot_fontpx$$module$synpdf = 40;',
                        'self.witArr$$module$synpdf = [];',
                        'self._barlineSession = null;',
                        'self._barlineMeta = null;',
                        'self._fcnSession = null;',
                        'self._fcnMeta = null;',
                        'self._mmrPresSession = null;',
                        'self._mmrDigSession = null;',
                        'self._divPairSession = null;',
                        'self._divBarSession = null;',
                        'self._divBarMeta = null;',
                        'self._divMmrSession = null;',
                        'self._fsBreakSession = null;',
                        'self._fsBreakMeta = null;',
                        'self._fsBarSession = null;',
                        'self._fsBarMeta = null;',
                        'self.onmessage = async function (event) {',
                        '  var msg = event.data;',
                        '  try {',
                        '    if (msg.type === "init") {',
                        '      importScripts(msg.ortUrl);',
                        '      if (msg.runtimeUrl) importScripts(msg.runtimeUrl);',
                        '      if (msg.barlineDetectUrl) importScripts(msg.barlineDetectUrl);',
                        '      if (msg.divisiDetectUrl) importScripts(msg.divisiDetectUrl);',
                        '      if (msg.fsDetectUrl) importScripts(msg.fsDetectUrl);',
                        '      if (msg.mmrDetectUrl) importScripts(msg.mmrDetectUrl);',
                        '      (0, eval)(msg.editorDefs);',
                        '      if (self.ort && self.ort.env && self.ort.env.wasm) {',
                        '        self.ort.env.wasm.wasmPaths = msg.wasmRoot;',
                        '        self.ort.env.wasm.numThreads = 1;',
                        '        if (msg.wasmBuffer) self.ort.env.wasm.wasmBinary = new Uint8Array(msg.wasmBuffer);',
                        '      }',
                        '      self._barlineMeta = msg.barlineMeta;',
                        '      if (msg.barlineModelBuffer) {',
                        '        self._barlineSession = await self.ort.InferenceSession.create(new Uint8Array(msg.barlineModelBuffer), {',
                        '          executionProviders: ["wasm"], graphOptimizationLevel: "all"',
                        '        });',
                        '      }',
                        '      if (msg.mmrPresBuffer) {',
                        '        self._mmrPresSession = await self.ort.InferenceSession.create(new Uint8Array(msg.mmrPresBuffer), {',
                        '          executionProviders: ["wasm"], graphOptimizationLevel: "all"',
                        '        });',
                        '      }',
                        '      if (msg.mmrDigBuffer) {',
                        '        self._mmrDigSession = await self.ort.InferenceSession.create(new Uint8Array(msg.mmrDigBuffer), {',
                        '          executionProviders: ["wasm"], graphOptimizationLevel: "all"',
                        '        });',
                        '      }',
                        '      self._divBarMeta = msg.divBarMeta || null;',
                        '      if (msg.divPairBuffer) {',
                        '        self._divPairSession = await self.ort.InferenceSession.create(new Uint8Array(msg.divPairBuffer), {',
                        '          executionProviders: ["wasm"], graphOptimizationLevel: "all"',
                        '        });',
                        '      }',
                        '      if (msg.divBarBuffer) {',
                        '        self._divBarSession = await self.ort.InferenceSession.create(new Uint8Array(msg.divBarBuffer), {',
                        '          executionProviders: ["wasm"], graphOptimizationLevel: "all"',
                        '        });',
                        '      }',
                        '      if (msg.divMmrBuffer) {',
                        '        self._divMmrSession = await self.ort.InferenceSession.create(new Uint8Array(msg.divMmrBuffer), {',
                        '          executionProviders: ["wasm"], graphOptimizationLevel: "all"',
                        '        });',
                        '      }',
                        '      self._fsBreakMeta = msg.fsBreakMeta || null;',
                        '      self._fsBarMeta = msg.fsBarMeta || null;',
                        '      if (msg.fsBreakBuffer) {',
                        '        self._fsBreakSession = await self.ort.InferenceSession.create(new Uint8Array(msg.fsBreakBuffer), {',
                        '          executionProviders: ["wasm"], graphOptimizationLevel: "all"',
                        '        });',
                        '      }',
                        '      if (msg.fsBarBuffer) {',
                        '        self._fsBarSession = await self.ort.InferenceSession.create(new Uint8Array(msg.fsBarBuffer), {',
                        '          executionProviders: ["wasm"], graphOptimizationLevel: "all"',
                        '        });',
                        '      }',
                        '      self._fcnMeta = msg.fcnMeta || null;',
                        '      if (msg.fcnModelBuffer) {',
                        '        self._fcnSession = await self.ort.InferenceSession.create(new Uint8Array(msg.fcnModelBuffer), {',
                        '          executionProviders: ["wasm"], graphOptimizationLevel: "all"',
                        '        });',
                        '        var stripFn = self.BarlineFcnCNN && self.BarlineFcnCNN.extractRectifiedAreaStrip;',
                        '        var decodeFn = self.BarlineFcnCNN && self.BarlineFcnCNN.decodeFcnLogitsToProbsDx;',
                        '        self.BarlineFcnCNN = {',
                        '          extractRectifiedAreaStrip: stripFn,',
                        '          decodeFcnLogitsToProbsDx: decodeFn,',
                        '          isOnnxConfigured: function () { return true; },',
                        '          getMetadataSync: function () { return self._fcnMeta; },',
                        '          inferStripAsync: async function (stripData, stripH, stripW) {',
                        '            var outArr = await _runOrtSingle(self._fcnSession, stripData, [1, stripH, stripW, 1]);',
                        '            return decodeFn(outArr, stripW >> 2);',
                        '          },',
                        '          inferStripsBatchAsync: async function (strips) {',
                        '            var fs = self._fcnSession;',
                        '            var outList = new Array(strips.length);',
                        '            for (var si = 0; si < strips.length; si++) {',
                        '              var st = strips[si];',
                        '              if (!st) { outList[si] = null; continue; }',
                        '              var outArr = await _runOrtSingle(fs, st.data, [1, st.height, st.width, 1]);',
                        '              outList[si] = decodeFn(outArr, st.width >> 2);',
                        '            }',
                        '            return outList;',
                        '          }',
                        '        };',
                        '      }',
                        '      if (self._barlineSession && self.BarlinePatchCNN) {',
                        '        var cropFn = self.BarlinePatchCNN.cropCandidatePatch;',
                        '        self.BarlinePatchCNN = {',
                        '          cropCandidatePatch: cropFn,',
                        '          predictBatchCandidatesAsync: async function (pixelData, stride, width, candidates) {',
                        '            var meta = self._barlineMeta || { input_shape: [64, 32, 1], crop_config: { x_spatiums: 1.5, y_spatiums: 1.0 } };',
                        '            var inShape = meta.input_shape || [64, 32, 1];',
                        '            var ph = inShape[0], pw = inShape[1], area = ph * pw;',
                        '            var cc = meta.crop_config || {};',
                        '            var xSp = cc.x_spatiums != null ? cc.x_spatiums : 1.5;',
                        '            var ySp = cc.y_spatiums != null ? cc.y_spatiums : 1.0;',
                        '            var scores = new Array(candidates.length).fill(null);',
                        '            var patches = [], indices = [];',
                        '            for (var i = 0; i < candidates.length; i++) {',
                        '              var c = candidates[i];',
                        '              var p = cropFn(pixelData, stride, width, c.xCol, c.staffTop, c.staffBot, c.spatium, xSp, ySp, pw, ph);',
                        '              if (!p) continue;',
                        '              patches.push(p); indices.push(i);',
                        '            }',
                        '            if (!patches.length) return scores;',
                        '            var batch = new Float32Array(patches.length * area);',
                        '            for (var b = 0; b < patches.length; b++) batch.set(patches[b], b * area);',
                        '            var outData = await _runOrtSingle(self._barlineSession, batch, [patches.length, ph, pw, 1]);',
                        '            for (var k = 0; k < indices.length; k++) scores[indices[k]] = outData[k];',
                        '            return scores;',
                        '          }',
                        '        };',
                        '      }',
                        '      self.postMessage({ type: "ready" });',
                        '      return;',
                        '    }',
                        '    if (msg.type === "processPage") {',
                        '      var tPage0 = performance.now();',
                        '      var pixelData = new Uint8ClampedArray(msg.buffer);',
                        '      var width = msg.width, height = msg.height, stride = msg.stride;',
                        '      if (msg.mode === "full_score" && self.SynpdfFullScoreCnn && self._fsBreakSession && self._fsBarSession) {',
                        '        var totalPx = width * height;',
                        '        var grayBuf = new Uint8Array(totalPx);',
                        '        for (var gp = 0, go = 0; gp < totalPx; gp++, go += 4) {',
                        '          grayBuf[gp] = (pixelData[go] * 77 + pixelData[go + 1] * 150 + pixelData[go + 2] * 29) >> 8;',
                        '        }',
                        '        var fsOpts = {',
                        '          piano: msg.piano,',
                        '          breakPredictFn: async function (flatArr, count) {',
                        '            return _runOrtSingle(self._fsBreakSession, flatArr, [count, 96, 64, 1]);',
                        '          },',
                        '          barlinePredictFn: async function (flatArr, count) {',
                        '            return _runOrtSingle(self._fsBarSession, flatArr, [count, 128, 32, 3]);',
                        '          }',
                        '        };',
                        '        if (self._fsBreakMeta && self._fsBreakMeta.crop_config && typeof self._fsBreakMeta.crop_config.threshold === "number") {',
                        '          fsOpts.breakThreshold = self._fsBreakMeta.crop_config.threshold;',
                        '        }',
                        '        if (self._fsBarMeta && self._fsBarMeta.crop_config && typeof self._fsBarMeta.crop_config.threshold === "number") {',
                        '          fsOpts.barlineThreshold = self._fsBarMeta.crop_config.threshold;',
                        '        }',
                        '        var fsRes = await self.SynpdfFullScoreCnn.detectFullScorePageAsync(grayBuf, width, height, fsOpts);',
                        '        var fsPage = { cxs: fsRes.cxs || [], bxs: fsRes.bxs || [] };',
                        '        if (msg.savedPartJumps) fsPage.partJumps = msg.savedPartJumps;',
                        '        if (typeof buildSystemReviewSignals === "function" && fsPage.cxs.length) {',
                        '          fsPage.reviewSignals = fsPage.cxs.map(function (sys, idx) {',
                        '            return buildSystemReviewSignals(sys, fsPage.bxs[idx], (fsRes.diagnostics && fsRes.diagnostics[idx]) || [], {',
                        '              threshold: fsRes.threshold,',
                        '              fullScoreCnn: true',
                        '            });',
                        '          });',
                        '        }',
                        '        self.postMessage({ type: "result", id: msg.id, result: { ok: true, empty: fsPage.cxs.length === 0, pageData: fsPage, systemDiagnostics: fsRes.diagnostics || [], systemPerf: [], totalMs: performance.now() - tPage0 } });',
                        '        pixelData = null; grayBuf = null;',
                        '        return;',
                        '      }',
                        '      self.opt$$module$synpdf = Object.assign({}, msg.opt, { onestf: 1 });',
                        '      self.skipn$$module$synpdf = parseInt(self.opt$$module$synpdf.skipn) || 0;',
                        '      self.witArr$$module$synpdf = [];',
                        '      var pageImageData = { pixelData: pixelData, stride: stride, width: width, height: height };',
                        '      pageImageData.analysis = createPageAnalysis$$module$synpdf(pageImageData);',
                        '      var pageData = scanPageMetrics$$module$synpdf(pageImageData, parseInt(self.opt$$module$synpdf.seln) || 0, {',
                        '        analysis: pageImageData.analysis, skipBarlines: true',
                        '      });',
                        '      if (!pageData || !pageData.cxs) pageData = { cxs: [], bxs: [] };',
                        '      if (pageData.cxs.length) {',
                        '        pageData.bxs = pageData.cxs.map(function (sys, idx) {',
                        '          return normalizeDetectedSystemBarlines(sys, pageData.bxs && pageData.bxs[idx], [sys.xs.x1, sys.xs.x2]);',
                        '        });',
                        '        if (msg.allowGapRecovery) recoverStavesInGaps(pageData, pageImageData);',
                        '      }',
                        '      if (msg.divisiSingles) pageData.divisiSingles = msg.divisiSingles;',
                        '      if (msg.savedPartJumps) pageData.partJumps = msg.savedPartJumps;',
                        '      if (!pageData.cxs || !pageData.cxs.length) {',
                        '        self.synpdfLastPageData = null;',
                        '        pixelData = null; pageImageData = null; pageData = null;',
                        '        self.postMessage({ type: "result", id: msg.id, result: { ok: !!msg.allowEmptyPages, empty: true, pageData: { cxs: [], bxs: [] }, systemDiagnostics: [], totalMs: performance.now() - tPage0 } });',
                        '        return;',
                        '      }',
                        '      var systemsForDetection = JSON.parse(JSON.stringify(pageData.cxs));',
                        '      systemsForDetection.forEach(function (sys, idx) { applyExistingBoundaryXs(sys, pageData.bxs && pageData.bxs[idx]); });',
                        '      var divCnnOpts = {};',
                        '      if (self._divPairSession && self._divBarSession) {',
                        '        divCnnOpts.pairPredictFn = async function (flatArr, count) {',
                        '          return _runOrtSingle(self._divPairSession, flatArr, [count, 96, 64, 1]);',
                        '        };',
                        '        divCnnOpts.barlinePredictFn = async function (flatArr, count) {',
                        '          return _runOrtSingle(self._divBarSession, flatArr, [count, 96, 32, 1]);',
                        '        };',
                        '        if (self._divBarMeta && self._divBarMeta.crop_config && typeof self._divBarMeta.crop_config.threshold === "number") {',
                        '          divCnnOpts.threshold = self._divBarMeta.crop_config.threshold;',
                        '        }',
                        '      }',
                        '      var detectionJobs = await buildDivisiDetectionJobsAsync(systemsForDetection, pageData.bxs, pageImageData, pageData.divisiSingles, divCnnOpts);',
                        '      systemsForDetection = detectionJobs.map(function (job) { return job.system; });',
                        '      var cnnThreshold = msg.cnnThreshold != null ? msg.cnnThreshold : 0.534;',
                        '      var useFcn = !!(self._fcnSession && typeof BarlineDetectV2.findPageBarLinesFcnAsync === "function");',
                        '      var activeBarThreshold = useFcn ? ((self._fcnMeta && typeof self._fcnMeta.threshold === "number") ? self._fcnMeta.threshold : 0.45) : cnnThreshold;',
                        '      var fcnInputMode = (self._fcnMeta && self._fcnMeta.input_mode) ? self._fcnMeta.input_mode : "gray_box";',
                        '      var systemDiagnostics = new Array(systemsForDetection.length);',
                        '      var systemPerf = new Array(systemsForDetection.length);',
                        '      var v2Barlines = new Array(systemsForDetection.length);',
                        '      var cnnIndices = [], cnnSystems = [], cnnOptsList = [];',
                        '      for (var i = 0; i < systemsForDetection.length; i++) {',
                        '        systemDiagnostics[i] = [];',
                        '        systemPerf[i] = {};',
                        '        if (detectionJobs[i].divisiCnn && detectionJobs[i].divisiResult) {',
                        '          v2Barlines[i] = detectionJobs[i].divisiResult.barlines;',
                        '          systemDiagnostics[i] = detectionJobs[i].divisiResult.diagnostics || [];',
                        '        } else if (detectionJobs[i].legacyBarlines) {',
                        '          v2Barlines[i] = detectionJobs[i].legacyBarlines;',
                        '        } else {',
                        '          cnnIndices.push(i);',
                        '          cnnSystems.push(systemsForDetection[i]);',
                        '          cnnOptsList.push({ allowV1Fallback: false, classifierMode: "cnn_only", cnnThreshold: activeBarThreshold, fcnInputMode: fcnInputMode, reviewMinScore: 0.02, rescueReviewThreshold: 0.534, reviewCandidates: detectionJobs[i].reviewCandidates = [], diagnostics: systemDiagnostics[i], perfStats: systemPerf[i], rgbSums: pageImageData.analysis.rgbSums });',
                        '        }',
                        '      }',
                        '      if (cnnSystems.length > 0) {',
                        '        var pageDetected = useFcn',
                        '          ? await BarlineDetectV2.findPageBarLinesFcnAsync(cnnSystems, stride, pixelData, width, cnnOptsList)',
                        '          : await BarlineDetectV2.findPageBarLinesCnnOnlyAsync(cnnSystems, stride, pixelData, width, cnnOptsList);',
                        '        for (var ci = 0; ci < cnnIndices.length; ci++) v2Barlines[cnnIndices[ci]] = pageDetected[ci];',
                        '      }',
                        '      pageData.cxs = systemsForDetection;',
                        '      var trimmedEnds = new Array(v2Barlines.length).fill(false);',
                        '      pageData.bxs = v2Barlines.map(function (detectedBarlines, idx) {',
                        '        delete pageData.cxs[idx].restSplitXs;',
                        '        var imgForEnd = (!detectionJobs[idx].legacyBarlines || detectionJobs[idx].divisiCnn) ? pageImageData : undefined;',
                        '        var existing = detectionJobs[idx].bxs;',
                        '        var rightBefore = Array.isArray(existing) && existing.length > 0 ? Math.abs(existing[existing.length - 1]) : Math.abs((pageData.cxs[idx] && pageData.cxs[idx].xs && pageData.cxs[idx].xs.x2) || 0);',
                        '        var normalized = normalizeDetectedSystemBarlines(pageData.cxs[idx], detectedBarlines, existing, imgForEnd);',
                        '        var rightAfter = normalized.length > 0 ? Math.abs(normalized[normalized.length - 1]) : rightBefore;',
                        '        if (imgForEnd && rightAfter < rightBefore - 0.5) trimmedEnds[idx] = true;',
                        '        return normalized;',
                        '      });',
                        '      if (typeof buildSystemReviewSignals === "function") {',
                        '        var sameQuarterCount = Array.isArray(pageData.quarterSources) && pageData.quarterSources.length === pageData.cxs.length;',
                        '        pageData.reviewSignals = pageData.cxs.map(function (sys, idx) {',
                        '          var isDiv2 = !!detectionJobs[idx].divisiCnn;',
                        '          return buildSystemReviewSignals(sys, pageData.bxs[idx], systemDiagnostics[idx], {',
                        '            threshold: isDiv2 && detectionJobs[idx].divisiResult ? detectionJobs[idx].divisiResult.threshold : activeBarThreshold,',
                        '            divisiCnn: isDiv2, reviewCandidates: detectionJobs[idx].reviewCandidates,',
                        '            pairProb: isDiv2 ? detectionJobs[idx].pairProb : undefined,',
                        '            gapRecovered: sameQuarterCount && pageData.quarterSources[idx] === "gap_scan", trimmedEnd: trimmedEnds[idx]',
                        '          });',
                        '        });',
                        '      }',
                        '      pageData = fitPageSystemsWithStandardGeometry(pageData, pageImageData, true);',
                        '      removeDuplicateFittedStaves(pageData, systemsForDetection, systemDiagnostics);',
                        '      if (self.SynpdfMultimeasureRestDetect && self._mmrDigSession) {',
                        '        var mmrOpts = {',
                        '          autoApply: true,',
                        '          predictFn: async function (blobs) {',
                        '            if (!blobs.length) return [];',
                        '            var bArr = new Float32Array(blobs.length * 784);',
                        '            for (var bi = 0; bi < blobs.length; bi++) bArr.set(blobs[bi], bi * 784);',
                        '            var dt = await _runOrtSingle(self._mmrDigSession, bArr, [blobs.length, 28, 28, 1]);',
                        '            var rows = new Array(blobs.length);',
                        '            for (var r = 0; r < blobs.length; r++) rows[r] = dt.subarray(r * 11, (r + 1) * 11);',
                        '            return rows;',
                        '          }',
                        '        };',
                        '        if (self._mmrPresSession) {',
                        '          mmrOpts.presencePredictFn = async function (crops) {',
                        '            if (!crops.length) return new Float32Array(0);',
                        '            var sz = 64 * 96;',
                        '            var cArr = new Float32Array(crops.length * sz);',
                        '            for (var ci2 = 0; ci2 < crops.length; ci2++) cArr.set(crops[ci2], ci2 * sz);',
                        '            return _runOrtSingle(self._mmrPresSession, cArr, [crops.length, 64, 96, 1]);',
                        '          };',
                        '        }',
                        '        if (self._divMmrSession) {',
                        '          mmrOpts.divisiPresencePredictFn = async function (crops) {',
                        '            if (!crops.length) return new Float32Array(0);',
                        '            var sz2 = 96 * 96;',
                        '            var dArr = new Float32Array(crops.length * sz2);',
                        '            for (var ci3 = 0; ci3 < crops.length; ci3++) dArr.set(crops[ci3], ci3 * sz2);',
                        '            return _runOrtSingle(self._divMmrSession, dArr, [crops.length, 96, 96, 1]);',
                        '          };',
                        '        }',
                        '        try {',
                        '          await self.SynpdfMultimeasureRestDetect.detectPage({ gray: pageImageData.analysis.gray, width: width, height: height }, pageData, msg.metricWidth || width, mmrOpts);',
                        '        } catch (_mmrErr) { /* skip MMR on error */ }',
                        '      }',
                        '      self.postMessage({ type: "result", id: msg.id, result: { ok: true, pageData: pageData, systemDiagnostics: systemDiagnostics, systemPerf: systemPerf, totalMs: performance.now() - tPage0 } });',
                        '      self.synpdfLastPageData = null;',
                        '      pixelData = null; pageImageData = null; pageData = null;',
                        '    }',
                        '  } catch (err) {',
                        '    self.postMessage({ type: "error", id: msg && msg.id, message: err && err.stack ? err.stack : (err && err.message ? err.message : String(err)) });',
                        '  }',
                        '};'
                    ].join('\n');

                    var blobUrl = URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' }));
                    var workers = [], idleWorkers = [], queue = [], nextJobId = 1, destroyed = false;

                    destroyAll = function () {
                        if (destroyed) return;
                        destroyed = true;
                        for (var i = 0; i < workers.length; i++) {
                            var activeJob = workers[i].currentJob;
                            workers[i].currentJob = null;
                            if (activeJob) {
                                try { activeJob.reject(new Error('Page worker pool destroyed')); } catch (_e) { /* ignore */ }
                            }
                            try { workers[i].worker.terminate(); } catch (_e) { /* ignore */ }
                        }
                        while (queue.length > 0) {
                            var pendingJob = queue.shift();
                            try { pendingJob.reject(new Error('Page worker pool destroyed')); } catch (_e) { /* ignore */ }
                        }
                        workers = [];
                        idleWorkers = [];
                        try { URL.revokeObjectURL(blobUrl); } catch (_e) { /* ignore */ }
                    };

                    function pump() {
                        while (!destroyed && idleWorkers.length > 0 && queue.length > 0) {
                            var slot = idleWorkers.shift();
                            var job = queue.shift();
                            slot.currentJob = job;
                            slot.worker.postMessage(job.payload, [job.payload.buffer]);
                        }
                    }

                    var initPromises = [];
                    for (var w = 0; w < workerCount; w++) {
                        initPromises.push(new Promise(function (resolve, reject) {
                            var worker = new Worker(blobUrl);
                            var slot = { worker: worker, currentJob: null };
                            var initialized = false;
                            workers.push(slot);
                            worker.onerror = function (errEvent) {
                                var err = new Error(errEvent && errEvent.message ? errEvent.message : 'Page worker error');
                                if (!initialized) reject(err);
                                else if (slot.currentJob) {
                                    var failedJob = slot.currentJob;
                                    slot.currentJob = null;
                                    failedJob.reject(err);
                                }
                            };
                            worker.onmessage = function (ev) {
                                var msg = ev.data;
                                if (!initialized) {
                                    if (msg && msg.type === 'ready') {
                                        initialized = true;
                                        idleWorkers.push(slot);
                                        resolve(slot);
                                    } else {
                                        reject(new Error(msg && msg.message ? msg.message : 'Page worker init failed'));
                                    }
                                    return;
                                }
                                var job = slot.currentJob;
                                slot.currentJob = null;
                                if (!destroyed) idleWorkers.push(slot);
                                if (job) {
                                    if (msg && msg.type === 'result') job.resolve(msg.result);
                                    else job.reject(new Error(msg && msg.message ? msg.message : 'Page worker processing failed'));
                                }
                                pump();
                            };

                            var isLast = (w === workerCount - 1);
                            var transfers = [];
                            var bBuf = barlineModelBytes ? (isLast ? barlineModelBytes : barlineModelBytes.slice(0)) : null;
                            if (bBuf) transfers.push(bBuf);
                            var wBuf = wasmBytes ? (isLast ? wasmBytes : wasmBytes.slice(0)) : null;
                            if (wBuf) transfers.push(wBuf);
                            var mpBuf = mmrPresBytes ? (isLast ? mmrPresBytes : mmrPresBytes.slice(0)) : null;
                            if (mpBuf) transfers.push(mpBuf);
                            var mdBuf = mmrDigBytes ? (isLast ? mmrDigBytes : mmrDigBytes.slice(0)) : null;
                            if (mdBuf) transfers.push(mdBuf);
                            var dpBuf = divPairBytes ? (isLast ? divPairBytes : divPairBytes.slice(0)) : null;
                            if (dpBuf) transfers.push(dpBuf);
                            var dbBuf = divBarBytes ? (isLast ? divBarBytes : divBarBytes.slice(0)) : null;
                            if (dbBuf) transfers.push(dbBuf);
                            var dmBuf = divMmrBytes ? (isLast ? divMmrBytes : divMmrBytes.slice(0)) : null;
                            if (dmBuf) transfers.push(dmBuf);
                            var fsBrkBuf = fsBreakBytes ? (isLast ? fsBreakBytes : fsBreakBytes.slice(0)) : null;
                            if (fsBrkBuf) transfers.push(fsBrkBuf);
                            var fsBarBuf = fsBarBytes ? (isLast ? fsBarBytes : fsBarBytes.slice(0)) : null;
                            if (fsBarBuf) transfers.push(fsBarBuf);
                            var fcnBuf = fcnModelBytes ? (isLast ? fcnModelBytes : fcnModelBytes.slice(0)) : null;
                            if (fcnBuf) transfers.push(fcnBuf);

                            worker.postMessage({
                                type: 'init',
                                ortUrl: ortUrl,
                                wasmRoot: wasmRootUrl,
                                runtimeUrl: runtimeUrl,
                                barlineDetectUrl: barlineDetectUrl,
                                divisiDetectUrl: divisiDetectUrl,
                                fsDetectUrl: fsDetectUrl,
                                mmrDetectUrl: mmrDetectUrl,
                                editorDefs: editorDefs,
                                barlineMeta: barlineMeta,
                                barlineModelBuffer: bBuf,
                                fcnMeta: fcnMeta,
                                fcnModelBuffer: fcnBuf,
                                wasmBuffer: wBuf,
                                mmrPresBuffer: mpBuf,
                                mmrDigBuffer: mdBuf,
                                divPairBuffer: dpBuf,
                                divBarBuffer: dbBuf,
                                divBarMeta: divBarMeta,
                                divMmrBuffer: dmBuf,
                                fsBreakBuffer: fsBrkBuf,
                                fsBreakMeta: fsBreakMeta,
                                fsBarBuffer: fsBarBuf,
                                fsBarMeta: fsBarMeta
                            }, transfers);
                        }));
                    }

                    await Promise.all(initPromises);
                    if (initGen !== barlinePageWorkerPoolState.generation) {
                        destroyAll();
                        return null;
                    }
                    console.log('BarlinePageWorkerPool initialized (' + workerCount + ' ' + poolMode + ' page workers)');
                    barlinePageWorkerPoolState.pool = {
                        mode: poolMode,
                        workerCount: workerCount,
                        processPage: function (payload) {
                            clearBarlinePageWorkerPoolIdleTimer();
                            return new Promise(function (resolve, reject) {
                                if (destroyed) {
                                    reject(new Error('Page worker pool destroyed'));
                                    return;
                                }
                                payload.type = 'processPage';
                                payload.id = nextJobId++;
                                queue.push({ payload: payload, resolve: resolve, reject: reject });
                                pump();
                            });
                        },
                        destroy: destroyAll
                    };
                    if (!batchDetectionInProgress) {
                        scheduleBarlinePageWorkerPoolIdleRelease(30000);
                    }
                    return barlinePageWorkerPoolState.pool;
                } catch (err) {
                    if (destroyAll) {
                        try { destroyAll(); } catch (_e) { /* ignore */ }
                    }
                    if (initGen === barlinePageWorkerPoolState.generation) {
                        barlinePageWorkerPoolState.promise = null;
                        barlinePageWorkerPoolState.mode = null;
                        barlinePageWorkerPoolState.failed = true;
                    }
                    console.warn('BarlinePageWorkerPool unavailable, falling back to main-thread pipeline:', err && err.message ? err.message : err);
                    return null;
                }
            })();
        }
        return barlinePageWorkerPoolState.promise;
    }

    async function runPageBarlineDetection(runMode, options) {
        options = options || {};
        if (typeof BarlineDetectV2 === 'undefined') {
            alert("V2 Detection module is not loaded.");
            return false;
        }
        if (runMode === 'cnn_only' && (typeof BarlinePatchCNN === 'undefined' || typeof BarlinePatchCnnModelData === 'undefined')) {
            alert("CNN runtime/model is not loaded.");
            return false;
        }

        const pageImageData = options.pageImageData || getCurrentPageImageData();
        if (!pageImageData) {
            alert("No page pixel data available from the current canvas. Please reload the page.");
            return false;
        }

        // Validate the page number
        let pagenumElement = document.getElementById('pagenum');
        let pagenum = options.pageNum !== undefined ? options.pageNum : (pagenumElement ? parseInt(pagenumElement.value) : opt$$module$synpdf.pagenum);

        if (typeof deMetriek$$module$synpdf === 'undefined' || !deMetriek$$module$synpdf || pagenum < 0 || pagenum >= deMetriek$$module$synpdf.length) {
            alert('Invalid page number or deMetriek data missing.');
            return false;
        }

        if (runMode === 'cnn_only' && !pageImageData.analysis && typeof createPageAnalysis$$module$synpdf === 'function') {
            pageImageData.analysis = options.pageAnalysis || createPageAnalysis$$module$synpdf(pageImageData);
        }

        function acceptPage(page, diagnostics, geometry) {
            if (options.pendingPages) {
                options.pendingPages.set(pagenum, { page, diagnostics, geometry });
                return true;
            }
            if (deMetriek$$module$synpdf[1]?.partJumps) {
                try {
                    SynpdfPartJumps.applyDetectedPages(deMetriek$$module$synpdf, [[pagenum, page]]);
                } catch (error) {
                    alert(error.message);
                    return false;
                }
            } else {
                deMetriek$$module$synpdf[pagenum] = page;
            }
            SynpdfCorrectionTools.snapshotV2BaselineForPage(pagenum, deMetriek$$module$synpdf[pagenum], diagnostics, geometry);
            return true;
        }

        let pageData = deMetriek$$module$synpdf[pagenum];
        if (pageData) pageData = JSON.parse(JSON.stringify(pageData));
        if (runMode === 'full_score') {
            if (typeof SynpdfFullScoreCnn === 'undefined' || !SynpdfFullScoreCnn.isAvailable()) {
                return runCurrentPageFullScoreNormalize(options);
            }
            const fsPixelData = pageImageData.pixelData;
            const fsWidth = pageImageData.width;
            const fsHeight = pageImageData.height || Math.floor(fsPixelData.length / pageImageData.stride);
            if (!fsPixelData || !fsPixelData.length) {
                alert('Pixel data extraction failed. Please reload the page.');
                return false;
            }
            if (!options.skipProgressYield) {
                await updateBarlineDetectionProgress(pagenum, 0, 0);
            }
            if (options.isCurrent && !options.isCurrent()) return false;
            const totalPx = fsWidth * fsHeight;
            const gray = new Uint8Array(totalPx);
            for (var gi = 0, go = 0; gi < totalPx; gi++, go += 4) {
                gray[gi] = (fsPixelData[go] * 77 + fsPixelData[go + 1] * 150 + fsPixelData[go + 2] * 29) >> 8;
            }
            const fsRes = await SynpdfFullScoreCnn.detectFullScorePageAsync(gray, fsWidth, fsHeight, { piano: options.piano });
            if (options.isCurrent && !options.isCurrent()) return false;
            const savedJumps = pageData && pageData.partJumps ? JSON.parse(JSON.stringify(pageData.partJumps)) : null;
            const fsPage = { cxs: fsRes.cxs || [], bxs: fsRes.bxs || [] };
            if (savedJumps) fsPage.partJumps = savedJumps;
            if (typeof buildSystemReviewSignals === 'function' && fsPage.cxs.length) {
                fsPage.reviewSignals = fsPage.cxs.map(function (sys, idx) {
                    return buildSystemReviewSignals(sys, fsPage.bxs[idx], (fsRes.diagnostics && fsRes.diagnostics[idx]) || [], {
                        threshold: fsRes.threshold,
                        fullScoreCnn: true
                    });
                });
            }
            if (!acceptPage(fsPage, fsRes.diagnostics || [], [])) return false;
            if (!options.skipPersist && !persistMetricData()) {
                alert("Failed to save full-score barline data to storage.");
                return false;
            }
            if (!options.suppressRefresh) {
                requestRefresh({ preferLiveData: true });
            }
            return true;
        }

        if (runMode === 'cnn_only') {
            const divisiSingles = pageData && pageData.divisiSingles;
            if (!options.skipProgressYield) {
                await updateBarlineDetectionProgress(pagenum, 0, 0);
            }
            if (options.isCurrent && !options.isCurrent()) return false;
            pageData = rebuildCurrentPageMetricData(pagenum, true, undefined, true, {
                pageImageData: pageImageData,
                pageAnalysis: pageImageData.analysis,
                skipBarlines: true,
                previewOnly: true
            }) || pageData;
            if (divisiSingles) pageData.divisiSingles = JSON.parse(JSON.stringify(divisiSingles));
        }
        if (!pageData || !pageData.cxs || pageData.cxs.length === 0) {
            if (options.allowEmptyPages && pageData && Array.isArray(pageData.cxs)) {
                return acceptPage(pageData, [], []) && (options.skipPersist || persistMetricData());
            }
            alert("No staff systems found on this page to detect barlines for.");
            return false;
        }

        let pixelData = pageImageData.pixelData;
        let stride = pageImageData.stride;
        let width = pageImageData.width;

        // Ensure pixelData dimension sanity
        if (!pixelData || pixelData.length === 0) {
            alert('Pixel data extraction failed. Please reload the page.');
            return false;
        }

        const pagePerfStart = performance.now();
        console.log("Running " + (runMode === 'cnn_only' ? 'CNN-only dev detection' : 'V2 ML Detection') + " on page " + pagenum + " for " + pageData.cxs.length + " systems...");

        let systemsForDetection = JSON.parse(JSON.stringify(pageData.cxs));
        systemsForDetection.forEach(function (system, index) {
            applyExistingBoundaryXs(system, pageData.bxs && pageData.bxs[index]);
        });
        const detectionJobs = runMode === 'cnn_only'
            ? (typeof buildDivisiDetectionJobsAsync === 'function'
                ? await buildDivisiDetectionJobsAsync(systemsForDetection, pageData.bxs, pageImageData, pageData.divisiSingles)
                : buildDivisiDetectionJobs(systemsForDetection, pageData.bxs, pageImageData, pageData.divisiSingles))
            : systemsForDetection.map(function (system, index) { return { system: system, bxs: pageData.bxs[index] }; });
        systemsForDetection = detectionJobs.map(function (job) { return job.system; });
        let prefitMs = 0;
        if (runMode !== 'cnn_only') {
            const prefitStart = performance.now();
            const initialRenderGeometry = systemsForDetection.map(function (system) {
                if (!systemSupportsRenderGeometryFit(system)) return null;
                return BarlineDetectV2.buildRenderGeometry(system, pixelData, stride, width);
            });
            initialRenderGeometry.forEach(function (renderGeometry, index) {
                applyRenderGeometryToSystem(systemsForDetection[index], renderGeometry, {
                    expandSparse: true,
                    fixedXs: getSystemBoundaryXs(systemsForDetection[index], pageData.bxs && pageData.bxs[index])
                });
            });
            prefitMs = performance.now() - prefitStart;
        }

        const detectionOpts = {
            allowV1Fallback: false,
            classifierMode: runMode === 'cnn_only' ? 'cnn_only' : 'rf'
        };
        let useMainFcn = false;
        let mainFcnInputMode = 'gray_box';
        if (runMode === 'cnn_only') {
            detectionOpts.cnnThreshold = 0.534;
            if (typeof BarlineFcnCNN !== 'undefined' && BarlineFcnCNN &&
                typeof BarlineFcnCNN.isOnnxConfigured === 'function' && BarlineFcnCNN.isOnnxConfigured() &&
                typeof BarlineDetectV2.findPageBarLinesFcnAsync === 'function') {
                const fcnRes = await BarlineFcnCNN.loadAsync();
                if (fcnRes) {
                    useMainFcn = true;
                    if (fcnRes.metadata && typeof fcnRes.metadata.threshold === 'number') {
                        detectionOpts.cnnThreshold = fcnRes.metadata.threshold;
                    } else {
                        detectionOpts.cnnThreshold = 0.45;
                    }
                    if (fcnRes.metadata && fcnRes.metadata.input_mode) {
                        mainFcnInputMode = fcnRes.metadata.input_mode;
                    }
                }
            }
        }
        const systemDiagnostics = [];
        const systemRenderGeometry = [];
        const systemPerf = [];
        let v2Barlines = [];
        if (runMode === 'cnn_only' && (useMainFcn || typeof BarlineDetectV2.findPageBarLinesCnnOnlyAsync === 'function')) {
            if (!options.skipProgressYield) {
                await updateBarlineDetectionProgress(pagenum, 0, systemsForDetection.length);
            }
            if (options.isCurrent && !options.isCurrent()) return false;
            const cnnIndices = [];
            const cnnSystems = [];
            const cnnOptsList = [];
            v2Barlines = new Array(systemsForDetection.length);
            for (let index = 0; index < systemsForDetection.length; index++) {
                systemDiagnostics[index] = [];
                systemPerf[index] = {};
                systemRenderGeometry[index] = null;
                if (detectionJobs[index].divisiCnn && detectionJobs[index].divisiResult) {
                    v2Barlines[index] = detectionJobs[index].divisiResult.barlines;
                    systemDiagnostics[index] = detectionJobs[index].divisiResult.diagnostics || [];
                } else if (detectionJobs[index].legacyBarlines) {
                    v2Barlines[index] = detectionJobs[index].legacyBarlines;
                } else {
                    cnnIndices.push(index);
                    cnnSystems.push(systemsForDetection[index]);
                    cnnOptsList.push(Object.assign({}, detectionOpts, {
                        fcnInputMode: mainFcnInputMode,
                        reviewMinScore: 0.02,
                        rescueReviewThreshold: 0.534,
                        diagnostics: systemDiagnostics[index],
                        reviewCandidates: detectionJobs[index].reviewCandidates = [],
                        perfStats: systemPerf[index],
                        rgbSums: pageImageData.analysis && pageImageData.analysis.rgbSums ? pageImageData.analysis.rgbSums : null
                    }));
                }
            }
            if (cnnSystems.length > 0) {
                const pageDetected = useMainFcn
                    ? await BarlineDetectV2.findPageBarLinesFcnAsync(cnnSystems, stride, pixelData, width, cnnOptsList)
                    : await BarlineDetectV2.findPageBarLinesCnnOnlyAsync(cnnSystems, stride, pixelData, width, cnnOptsList);
                if (options.isCurrent && !options.isCurrent()) return false;
                for (let ci = 0; ci < cnnIndices.length; ci++) {
                    v2Barlines[cnnIndices[ci]] = pageDetected[ci];
                }
            }
            if (!options.skipProgressYield) {
                await updateBarlineDetectionProgress(pagenum, systemsForDetection.length, systemsForDetection.length);
            }
        } else {
            for (let index = 0; index < systemsForDetection.length; index++) {
                if (runMode === 'cnn_only' && !options.skipProgressYield) {
                    await updateBarlineDetectionProgress(pagenum, index, systemsForDetection.length);
                }
                if (options.isCurrent && !options.isCurrent()) return false;
                const system = systemsForDetection[index];
                const perSystemOpts = Object.assign({}, detectionOpts, { diagnostics: [], perfStats: {} });
                const detected = detectionJobs[index].legacyBarlines ||
                    await Promise.resolve(BarlineDetectV2.findBarLinesV2(system, stride, pixelData, width, perSystemOpts));
                if (options.isCurrent && !options.isCurrent()) return false;
                systemDiagnostics[index] = perSystemOpts.diagnostics.slice();
                systemPerf[index] = perSystemOpts.perfStats;
                systemRenderGeometry[index] = runMode !== 'cnn_only' && systemSupportsRenderGeometryFit(system)
                    ? BarlineDetectV2.buildRenderGeometry(system, pixelData, stride, width)
                    : null;
                v2Barlines.push(detected);
            }
            if (runMode === 'cnn_only' && !options.skipProgressYield) {
                await updateBarlineDetectionProgress(pagenum, systemsForDetection.length, systemsForDetection.length);
            }
        }
        if (options.isCurrent && !options.isCurrent()) return false;

        if (v2Barlines && v2Barlines.length === systemsForDetection.length) {
            if (runMode === 'cnn_only') {
                pageData.cxs = systemsForDetection;
            } else {
                pageData.cxs = systemsForDetection.map(function (system, index) {
                    return applyRenderGeometryToSystem(system, systemRenderGeometry[index], {
                        fixedXs: getSystemBoundaryXs(system, pageData.bxs && pageData.bxs[index])
                    });
                });
            }
            const trimmedEnds = new Array(v2Barlines.length).fill(false);
            pageData.bxs = v2Barlines.map(function (detectedBarlines, index) {
                delete pageData.cxs[index].restSplitXs;
                const imageForEnding = runMode === 'cnn_only' && (!detectionJobs[index].legacyBarlines || detectionJobs[index].divisiCnn) ? pageImageData : undefined;
                const existing = detectionJobs[index].bxs;
                const rightBefore = Array.isArray(existing) && existing.length > 0
                    ? Math.abs(existing[existing.length - 1])
                    : Math.abs(pageData.cxs[index]?.xs?.x2 || 0);
                const normalized = normalizeDetectedSystemBarlines(pageData.cxs[index], detectedBarlines, existing, imageForEnding);
                const rightAfter = normalized.length > 0 ? Math.abs(normalized[normalized.length - 1]) : rightBefore;
                if (imageForEnding && rightAfter < rightBefore - 0.5) trimmedEnds[index] = true;
                return normalized;
            });
            if (runMode === 'cnn_only') {
                if (typeof buildSystemReviewSignals === 'function') {
                    const sameQuarterCount = Array.isArray(pageData.quarterSources) && pageData.quarterSources.length === pageData.cxs.length;
                    pageData.reviewSignals = pageData.cxs.map(function (system, index) {
                        const isDiv2 = !!detectionJobs[index].divisiCnn;
                        return buildSystemReviewSignals(system, pageData.bxs[index], systemDiagnostics[index], {
                            threshold: isDiv2 && detectionJobs[index].divisiResult ? detectionJobs[index].divisiResult.threshold : detectionOpts.cnnThreshold,
                            divisiCnn: isDiv2,
                            reviewCandidates: detectionJobs[index].reviewCandidates,
                            pairProb: isDiv2 ? detectionJobs[index].pairProb : undefined,
                            gapRecovered: sameQuarterCount && pageData.quarterSources[index] === 'gap_scan',
                            trimmedEnd: trimmedEnds[index]
                        });
                    });
                }
                // Refit after detection, just like the staff geometry button.
                pageData = fitPageSystemsWithStandardGeometry(pageData, pageImageData, true);
                removeDuplicateFittedStaves(pageData, systemsForDetection, systemDiagnostics);
            }
            if (runMode === 'cnn_only' && typeof SynpdfMultimeasureRestDetect !== 'undefined' &&
                typeof SynpdfMultimeasureRestDetect.detectPage === 'function' &&
                SynpdfMultimeasureRestDetect.isAvailable && SynpdfMultimeasureRestDetect.isAvailable()) {
                try {
                    const mmrMetricWidth = Number(deMetriek$$module$synpdf[0]) || width;
                    const mmrHeight = pageImageData.height || Math.floor(pixelData.length / stride);
                    const mmrImageInput = (pageImageData.analysis && pageImageData.analysis.gray instanceof Uint8Array)
                        ? { gray: pageImageData.analysis.gray, width: width, height: mmrHeight }
                        : { data: pixelData, width: width, height: mmrHeight };
                    await SynpdfMultimeasureRestDetect.detectPage(
                        mmrImageInput,
                        pageData,
                        mmrMetricWidth,
                        { autoApply: true }
                    );
                    if (options.isCurrent && !options.isCurrent()) return false;
                } catch (mmrErr) {
                    console.warn('[MultimeasureRestDetect] page ' + pagenum + ' skipped:', mmrErr);
                }
            }

            if (options.isCurrent && !options.isCurrent()) return false;
            if (!acceptPage(pageData, systemDiagnostics, runMode === 'cnn_only' ? [] : systemRenderGeometry)) return false;
            if (options.pendingPages) return true;

            // Persist the updated live metric array before re-rendering.
            if (!options.skipPersist && !persistMetricData()) {
                alert("Could not save updated barlines. Aborting refresh.");
                return false;
            }

            if (!options.suppressRefresh) {
                // Re-render and apply the new barline values onto the page
                requestRefresh({ preferLiveData: true });
            }
            if (typeof window !== 'undefined') window.SynpdfExceptionReview?.refresh?.();
            const totalMs = performance.now() - pagePerfStart;
            const perfSummary = systemPerf.reduce(function (acc, entry) {
                if (!entry) return acc;
                acc.systems++;
                acc.scanMs += entry.scanMs || 0;
                acc.cnnTimeMs += entry.cnnTimeMs || 0;
                acc.nmsMs += entry.nmsMs || 0;
                acc.detectMs += entry.totalMs || 0;
                acc.candidateCount += entry.candidateCount || 0;
                acc.cnnCalls += entry.cnnCalls || 0;
                acc.acceptedCount += entry.acceptedCount || 0;
                return acc;
            }, { systems: 0, scanMs: 0, cnnTimeMs: 0, nmsMs: 0, detectMs: 0, candidateCount: 0, cnnCalls: 0, acceptedCount: 0 });
            console.log("[BarlineDetectPerf]", {
                mode: runMode,
                page: pagenum,
                systems: perfSummary.systems,
                prefitMs: Math.round(prefitMs * 10) / 10,
                detectMs: Math.round(perfSummary.detectMs * 10) / 10,
                scanMs: Math.round(perfSummary.scanMs * 10) / 10,
                cnnTimeMs: Math.round(perfSummary.cnnTimeMs * 10) / 10,
                nmsMs: Math.round(perfSummary.nmsMs * 10) / 10,
                candidateCount: perfSummary.candidateCount,
                cnnCalls: perfSummary.cnnCalls,
                acceptedCount: perfSummary.acceptedCount,
                totalMs: Math.round(totalMs * 10) / 10,
                perSystem: systemPerf.map(function (entry, idx) {
                    return entry ? {
                        systemIndex: idx,
                        totalMs: Math.round((entry.totalMs || 0) * 10) / 10,
                        scanMs: Math.round((entry.scanMs || 0) * 10) / 10,
                        cnnTimeMs: Math.round((entry.cnnTimeMs || 0) * 10) / 10,
                        nmsMs: Math.round((entry.nmsMs || 0) * 10) / 10,
                        candidateCount: entry.candidateCount || 0,
                        cnnCalls: entry.cnnCalls || 0,
                        acceptedCount: entry.acceptedCount || 0
                    } : null;
                }).filter(Boolean)
            });
            console.log((runMode === 'cnn_only' ? "CNN-only dev detection" : "V2 Barline Detection") + " completed and saved.");
            return true;
        } else {
            alert("V2 Detection failed to return valid barlines for all systems. Aborting update.");
            return false;
        }
    }

    async function runCurrentPageBarlineDetection() {
        if (batchDetectionInProgress || divisiSplitInProgress) return;
        const currentName = (typeof scoreFnm$$module$synpdf === 'string' && scoreFnm$$module$synpdf) ||
            (typeof pdfFnm$$module$synpdf === 'string' && pdfFnm$$module$synpdf) || '';
        const auto = typeof window !== 'undefined' && window.SynpdfAutoBarlines;
        const piano = !!auto?.isPiano?.(currentName);
        const useFullScore = !!((piano || auto?.isFullScore?.(currentName)) &&
            typeof SynpdfFullScoreCnn !== 'undefined' && SynpdfFullScoreCnn.isAvailable());
        const pageMode = useFullScore ? 'full_score' : 'cnn_only';
        batchDetectionInProgress = true;
        startBarlineDetectionProgress(1);
        setBatchButtonState(true, getDisplayedPageNumber(), getDisplayedPageNumber(), useFullScore ? 'fullscore' : 'cnn_page');
        var error = null;
        try {
            await prepareBarlineDetectionModel(pageMode);
            if (!await runPageBarlineDetection(pageMode, { piano })) error = 'Could not process the current page.';
        } catch (err) {
            error = err.message;
            console.error('Current-page barline detection aborted:', err);
        } finally {
            batchDetectionInProgress = false;
            setBatchButtonState(false);
            finishBarlineDetectionProgress(error);
        }
    }

    async function runAllPagesBarlineDetection(runMode, options) {
        options = options || {};
        var isCurrent = options.isCurrent || function () { return true; };
        if (batchDetectionInProgress || divisiSplitInProgress) return;
        if (runMode !== 'cnn_only' && runMode !== 'full_score') return;
        var isFullScoreMode = runMode === 'full_score';
        var piano = isFullScoreMode && (options.piano ?? (typeof window !== 'undefined' && window.SynpdfAutoBarlines?.isPiano?.()));

        var sourceDoc = (typeof pdfDoc$$module$synpdf !== 'undefined' && pdfDoc$$module$synpdf && typeof pdfDoc$$module$synpdf.getPage === 'function')
            ? pdfDoc$$module$synpdf
            : null;
        var canRenderOffscreen = !!(sourceDoc &&
            typeof renderMetricPage$$module$synpdf === 'function' &&
            typeof document !== 'undefined' &&
            typeof document.createElement === 'function');

        if (typeof deMetriek$$module$synpdf === 'undefined' || !deMetriek$$module$synpdf ||
            (!canRenderOffscreen && deMetriek$$module$synpdf.length <= 1)) {
            alert('No metric data loaded.');
            return;
        }

        var lastPage = canRenderOffscreen ? (sourceDoc.numPages || 0) : (deMetriek$$module$synpdf.length - 1);
        if (lastPage < 1) {
            alert('No metric data loaded.');
            return;
        }
        if (canRenderOffscreen) {
            for (var initP = 1; initP <= lastPage; initP++) {
                if (!deMetriek$$module$synpdf[initP]) {
                    deMetriek$$module$synpdf[initP] = { cxs: [], bxs: [] };
                }
            }
        }

        batchDetectionInProgress = true;
        startBarlineDetectionProgress(lastPage);
        var error = null;
        var extraLoadingTasks = [];
        var detectionFinished = false;
        var extraDocsPromise = null;
        var wakeBufferProducersRef = null;
        async function destroyExtraLoadingTasks() {
            for (var t = 0; t < extraLoadingTasks.length; t++) {
                var task = extraLoadingTasks[t];
                if (task && !task.destroyed) {
                    try { await task.destroy(); } catch (_err) { /* ignore */ }
                }
            }
        }
        // A jump can span multiple pages. Validate the entire proposed batch
        // before publishing any of its pages or correction baselines.
        var pendingPages = deMetriek$$module$synpdf[1]?.partJumps ? new Map() : null;
        function acceptBatch() {
            if (pendingPages) {
                SynpdfPartJumps.applyDetectedPages(deMetriek$$module$synpdf,
                    Array.from(pendingPages, ([num, result]) => [num, result.page]));
                for (const [num, result] of pendingPages) {
                    SynpdfCorrectionTools.snapshotV2BaselineForPage(num, deMetriek$$module$synpdf[num], result.diagnostics, result.geometry);
                }
            }
            if (!persistMetricData()) throw new Error('Could not save updated barlines.');
        }
        try {
            if (!isCurrent()) return false;

            if (!canRenderOffscreen) {
                await prepareBarlineDetectionModel(runMode);
                for (var pageNum = 1; pageNum <= lastPage; pageNum++) {
                    if (!isCurrent()) return false;
                    setBatchButtonState(true, pageNum, lastPage, isFullScoreMode ? 'fullscore' : 'cnn');
                    await updateBarlineDetectionProgress(pageNum, 0, 0);
                    if (getDisplayedPageNumber() !== pageNum) {
                        await goToRenderedPage(pageNum, { forceRerender: true, isCurrent: isCurrent });
                    }
                    if (!isCurrent()) return false;
                    // Navigation restores per-page options, including onestf. Apply
                    // single-staff mode on each page and rebuild immediately before
                    // inference, exactly as the current-page CNN button does.
                    if (!isFullScoreMode) setSingleStaffMode(true);
                    var pageOptions = { suppressRefresh: true };
                    if (piano) pageOptions.piano = true;
                    if (pendingPages) Object.assign(pageOptions, { pendingPages, skipPersist: true });
                    if (options.automatic) Object.assign(pageOptions, { allowEmptyPages: true, isCurrent: isCurrent });
                    var ok = await runPageBarlineDetection(runMode, pageOptions);
                    if (!isCurrent()) return false;
                    if (!ok) {
                        throw new Error('Detection failed on page ' + pageNum);
                    }
                    barlineDetectionProgress.completedPages++;
                }
                if (pendingPages) acceptBatch();
                await goToRenderedPage(1, { forceRerender: true, isCurrent: isCurrent });
                if (!isCurrent()) return false;
                console.log('CNN-only dev detection completed for all pages.');
                return true;
            }

            // Fast offscreen pipelined path: initialize page workers (or the CNN model),
            // decode PDF pages across parallel PDF.js workers, and run complete pages in
            // parallel Web Workers off the main thread.
            var targetWidth = Number(deMetriek$$module$synpdf[0]) || Number(opt$$module$synpdf.fixwd) || 2000;
            var usePagePool = (typeof getBarlinePageWorkerPool === 'function' && lastPage >= 2 &&
                typeof canUseBarlinePageWorkerPool === 'function' && canUseBarlinePageWorkerPool(runMode));
            var pageWorkerPoolPromise = usePagePool ? getBarlinePageWorkerPool(runMode, { targetWidth: targetWidth }) : Promise.resolve(null);
            var modelReadyPromise = usePagePool ? Promise.resolve() : prepareBarlineDetectionModel(runMode);
            var displayedPageNum = getDisplayedPageNumber();
            var cachedDisplayedImage = null;
            if (displayedPageNum >= 1 && displayedPageNum <= lastPage) {
                var liveImg = getCurrentPageImageData();
                if (liveImg && liveImg.width === targetWidth && liveImg.pixelData && liveImg.pixelData.length) {
                    cachedDisplayedImage = {
                        pageNum: displayedPageNum,
                        imageData: liveImg
                    };
                }
            }

            var renderDocs = [sourceDoc];
            extraDocsPromise = (async function () {
                if (lastPage < 4 || typeof pdfjsLib === 'undefined' || !pdfjsLib.getDocument ||
                    !sourceDoc.getData || !sourceDoc.getPermissions) {
                    return [];
                }
                try {
                    if (detectionFinished || !isCurrent()) return [];
                    if (await sourceDoc.getPermissions() !== null || detectionFinished || !isCurrent()) return [];
                    var pdfBytes = await sourceDoc.getData();
                    if (detectionFinished || !isCurrent()) return [];
                    var hc = (typeof navigator !== 'undefined' && Number(navigator.hardwareConcurrency)) || 4;
                    var extraCount = targetWidth >= 3000
                        ? 1
                        : Math.min(2, Math.max(1, Math.floor((hc - 1) / 2)));
                    if (lastPage < 6) extraCount = 1;
                    var spawned = [];
                    for (var e = 0; e < extraCount; e++) {
                        if (detectionFinished || !isCurrent()) break;
                        var task = pdfjsLib.getDocument({ data: pdfBytes.slice() });
                        task.onPassword = function () { task.destroy(); };
                        extraLoadingTasks.push(task);
                        if (detectionFinished || !isCurrent()) {
                            await destroyExtraLoadingTasks();
                            return [];
                        }
                        spawned.push(task.promise.catch(function () { return null; }));
                    }
                    if (!spawned.length) return [];
                    var resolved = await Promise.all(spawned);
                    if (detectionFinished || !isCurrent()) {
                        await destroyExtraLoadingTasks();
                        return [];
                    }
                    return resolved.filter(Boolean);
                } catch (_err) {
                    return [];
                }
            })();

            // Bounded lookahead render queue (keep all page workers fed without unbounded RAM).
            var nextRenderPage = 1;
            var maxBuffered = targetWidth >= 3000 ? 2 : (usePagePool ? 6 : 3);
            var readyByPage = new Map();
            var waitersByPage = new Map();
            var renderError = null;
            var bufferNotify = [];

            function wakeBufferProducers() {
                while (bufferNotify.length) bufferNotify.shift()();
            }
            wakeBufferProducersRef = wakeBufferProducers;

            function publishRenderedPage(pNum, imageData) {
                readyByPage.set(pNum, imageData);
                var waiter = waitersByPage.get(pNum);
                if (waiter) {
                    waitersByPage.delete(pNum);
                    waiter.resolve(imageData);
                }
            }

            function failAllRenderWaiters(err) {
                renderError = renderError || err;
                waitersByPage.forEach(function (waiter) { waiter.reject(renderError); });
                waitersByPage.clear();
                wakeBufferProducers();
            }

            function takeRenderedPage(pNum) {
                if (readyByPage.has(pNum)) {
                    var img = readyByPage.get(pNum);
                    readyByPage.delete(pNum);
                    wakeBufferProducers();
                    return Promise.resolve(img);
                }
                if (renderError) return Promise.reject(renderError);
                return new Promise(function (resolve, reject) {
                    waitersByPage.set(pNum, {
                        resolve: function (img) {
                            readyByPage.delete(pNum);
                            wakeBufferProducers();
                            resolve(img);
                        },
                        reject: reject
                    });
                });
            }

            async function runPdfRenderWorker(doc) {
                var canvas = document.createElement('canvas');
                try {
                    while (!detectionFinished && isCurrent() && !renderError && nextRenderPage <= lastPage) {
                        while (!detectionFinished && isCurrent() && !renderError && readyByPage.size >= maxBuffered) {
                            if (targetWidth >= 3000 && (canvas.width || canvas.height)) {
                                canvas.width = 0;
                                canvas.height = 0;
                            }
                            await new Promise(function (resolve) { bufferNotify.push(resolve); });
                        }
                        if (detectionFinished || !isCurrent() || renderError || nextRenderPage > lastPage) break;
                        var pNum = nextRenderPage++;
                        if (cachedDisplayedImage && cachedDisplayedImage.pageNum === pNum) {
                            var cachedCopy = cachedDisplayedImage.imageData;
                            cachedDisplayedImage = null;
                            publishRenderedPage(pNum, {
                                pixelData: usePagePool ? cachedCopy.pixelData.slice() : cachedCopy.pixelData,
                                stride: cachedCopy.stride,
                                width: cachedCopy.width,
                                height: cachedCopy.height || Math.floor(cachedCopy.pixelData.length / cachedCopy.stride)
                            });
                            continue;
                        }
                        var page = await doc.getPage(pNum);
                        if (!isCurrent() || renderError) {
                            if (page && page.cleanup) page.cleanup();
                            break;
                        }
                        await renderMetricPage$$module$synpdf(page, canvas, targetWidth);
                        if (!isCurrent() || renderError) {
                            if (page && page.cleanup) page.cleanup();
                            break;
                        }
                        var ctx = canvas.getContext('2d', { willReadFrequently: true });
                        var rawPixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
                        var renderedImage = {
                            pixelData: rawPixels,
                            stride: canvas.width * 4,
                            width: canvas.width,
                            height: canvas.height
                        };
                        if (page && page.cleanup) page.cleanup();
                        publishRenderedPage(pNum, renderedImage);
                    }
                } catch (err) {
                    failAllRenderWaiters(err);
                } finally {
                    canvas.width = canvas.height = 0;
                }
            }

            // Start rendering immediately with primary doc, and add extra workers as they open.
            var renderWorkerPromises = [runPdfRenderWorker(sourceDoc)];
            extraDocsPromise.then(function (docs) {
                for (var di = 0; di < docs.length; di++) {
                    if (!detectionFinished && isCurrent() && !renderError && nextRenderPage <= lastPage) {
                        renderDocs.push(docs[di]);
                        renderWorkerPromises.push(runPdfRenderWorker(docs[di]));
                    }
                }
            });

            var pageWorkerPool = await pageWorkerPoolPromise;
            if (!pageWorkerPool && usePagePool) {
                await prepareBarlineDetectionModel(runMode);
            } else {
                await modelReadyPromise;
            }
            if (!isCurrent()) return false;

            if (!isFullScoreMode) setSingleStaffMode(true);
            var nextProcessPage = 1;
            var pipelineError = null;
            var maxPageConcurrency = targetWidth >= 3000 ? 3 : (pageWorkerPool ? pageWorkerPool.workerCount : 3);
            var pageConcurrency = pageWorkerPool
                ? Math.min(lastPage, pageWorkerPool.workerCount, maxPageConcurrency)
                : Math.min(lastPage, 3);
            var optSnapshot = pageWorkerPool ? Object.assign({}, opt$$module$synpdf, { onestf: 1 }) : null;
            var scoreNameForGap = typeof scoreFnm$$module$synpdf === 'string' ? scoreFnm$$module$synpdf : '';
            var pdfNameForGap = typeof pdfFnm$$module$synpdf === 'string' ? pdfFnm$$module$synpdf : '';
            var partExclusionFn = typeof window !== 'undefined' && window.SynpdfAutoBarlines && window.SynpdfAutoBarlines.exclusion;
            var allowGapRecovery = !isFullScoreMode && !!(partExclusionFn && !partExclusionFn(scoreNameForGap) && !partExclusionFn(pdfNameForGap));

            async function runPagePipelineWorker() {
                while (isCurrent() && !pipelineError && nextProcessPage <= lastPage) {
                    var pNum = nextProcessPage++;
                    var pageImageData = await takeRenderedPage(pNum);
                    if (!isCurrent() || pipelineError) break;
                    setBatchButtonState(true, Math.min(lastPage, barlineDetectionProgress.completedPages + 1), lastPage, isFullScoreMode ? 'fullscore' : 'cnn');
                    var ok = false;
                    if (pageWorkerPool) {
                        var existingPage = deMetriek$$module$synpdf[pNum];
                        var rawBuf = pageImageData.pixelData.buffer;
                        if (pageImageData.pixelData.byteOffset !== 0 || pageImageData.pixelData.byteLength !== rawBuf.byteLength) {
                            rawBuf = pageImageData.pixelData.slice().buffer;
                        }
                        var workerRes = await pageWorkerPool.processPage({
                            pNum: pNum,
                            mode: runMode,
                            piano: piano,
                            width: pageImageData.width,
                            height: pageImageData.height || Math.floor(pageImageData.pixelData.length / pageImageData.stride),
                            stride: pageImageData.stride,
                            metricWidth: targetWidth,
                            buffer: rawBuf,
                            opt: optSnapshot,
                            divisiSingles: existingPage && existingPage.divisiSingles ? JSON.parse(JSON.stringify(existingPage.divisiSingles)) : null,
                            savedPartJumps: existingPage && existingPage.partJumps ? JSON.parse(JSON.stringify(existingPage.partJumps)) : null,
                            allowGapRecovery: allowGapRecovery,
                            allowEmptyPages: !!options.automatic || isFullScoreMode,
                            cnnThreshold: 0.534
                        });
                        pageImageData.pixelData = null;
                        pageImageData.analysis = null;
                        if (!isCurrent()) break;
                        ok = !!(workerRes && workerRes.ok);
                        if (ok && workerRes.pageData && pendingPages) {
                            pendingPages.set(pNum, { page: workerRes.pageData, diagnostics: workerRes.systemDiagnostics || [], geometry: [] });
                        } else if (ok && workerRes.pageData) {
                            deMetriek$$module$synpdf[pNum] = workerRes.pageData;
                            if (typeof SynpdfCorrectionTools !== 'undefined' && SynpdfCorrectionTools.snapshotV2BaselineForPage) {
                                SynpdfCorrectionTools.snapshotV2BaselineForPage(pNum, workerRes.pageData, workerRes.systemDiagnostics || [], []);
                            }
                        }
                    } else {
                        var pageOptions = {
                            suppressRefresh: true,
                            pageNum: pNum,
                            piano: piano,
                            pageImageData: pageImageData,
                            skipPersist: true,
                            pendingPages,
                            skipProgressYield: true,
                            allowEmptyPages: !!options.automatic,
                            isCurrent: isCurrent
                        };
                        ok = await runPageBarlineDetection(runMode, pageOptions);
                        // Release pixel data immediately after this page completes.
                        pageImageData.pixelData = null;
                        pageImageData.analysis = null;
                    }
                    if (!isCurrent()) break;
                    if (!ok) {
                        throw new Error('Detection failed on page ' + pNum);
                    }
                    barlineDetectionProgress.completedPages++;
                    await updateBarlineDetectionProgress(barlineDetectionProgress.completedPages, 0, 0);
                }
            }

            var pipelineWorkers = [];
            for (var pw = 0; pw < pageConcurrency; pw++) {
                pipelineWorkers.push(runPagePipelineWorker());
            }
            var pipelineOutcomes = await Promise.allSettled(pipelineWorkers);
            for (var po = 0; po < pipelineOutcomes.length; po++) {
                if (pipelineOutcomes[po].status === 'rejected') {
                    pipelineError = pipelineOutcomes[po].reason;
                    failAllRenderWaiters(pipelineError);
                    throw pipelineError;
                }
            }
            if (!isCurrent()) return false;

            acceptBatch();
            if (getDisplayedPageNumber() === 1) {
                requestRefresh({ preferLiveData: true });
            } else {
                await goToRenderedPage(1, { forceRerender: true, isCurrent: isCurrent });
            }
            if (!isCurrent()) return false;
            console.log('CNN-only dev detection completed for all pages.');
            return true;
        } catch (err) {
            error = err.message;
            if (!isCurrent()) return false;
            console.error('All-pages CNN detection aborted:', err);
            if (!options.automatic) alert('All-pages CNN detection stopped: ' + err.message);
            return false;
        } finally {
            detectionFinished = true;
            if (wakeBufferProducersRef) wakeBufferProducersRef();
            if (readyByPage) readyByPage.clear();
            cachedDisplayedImage = null;
            await destroyExtraLoadingTasks();
            if (extraDocsPromise && typeof extraDocsPromise.then === 'function') {
                extraDocsPromise.then(destroyExtraLoadingTasks, destroyExtraLoadingTasks);
            }
            batchDetectionInProgress = false;
            if (typeof releaseBarlinePageWorkerPool === 'function') {
                releaseBarlinePageWorkerPool();
            }
            setBatchButtonState(false);
            if (isCurrent()) finishBarlineDetectionProgress(error);
            else {
                barlineDetectionProgress = null;
                if (typeof SynpdfPdfLoading !== 'undefined') SynpdfPdfLoading.hide('detection');
            }
        }
    }

    function runCurrentPagePianoNormalize(options) {
        options = options || {};
        const pageImageData = options.pageImageData || getCurrentPageImageData();
        if (!pageImageData) {
            alert("No page pixel data available from the current canvas. Please reload the page.");
            return false;
        }

        let pagenumElement = document.getElementById('pagenum');
        let pagenum = pagenumElement ? parseInt(pagenumElement.value) : opt$$module$synpdf.pagenum;
        if (typeof deMetriek$$module$synpdf === 'undefined' || !deMetriek$$module$synpdf || pagenum < 0 || pagenum >= deMetriek$$module$synpdf.length) {
            alert('Invalid page number or deMetriek data missing.');
            return false;
        }

        let pageData = deMetriek$$module$synpdf[pagenum];
        if (!pageData || !pageData.cxs || pageData.cxs.length === 0) {
            alert("No staff systems found on this page.");
            return false;
        }

        var changed = normalizePageToPianoSystems(pageData, pageImageData);
        deMetriek$$module$synpdf[pagenum] = pageData;

        if (!changed) {
            console.log('Piano normalization found nothing to merge on page ' + pagenum + '.');
            return true;
        }

        if (!persistMetricData()) {
            alert("Could not save piano-normalized systems.");
            return false;
        }

        if (!options.suppressRefresh) {
            requestRefresh({ preferLiveData: true });
        }
        console.log('Piano normalization completed on page ' + pagenum + '.');
        return true;
    }

    function runCurrentPageFullScoreNormalize(options) {
        options = options || {};
        const pageImageData = options.pageImageData || getCurrentPageImageData();
        if (!pageImageData) {
            alert("No page pixel data available from the current canvas. Please reload the page.");
            return false;
        }

        let pagenumElement = document.getElementById('pagenum');
        let pagenum = pagenumElement ? parseInt(pagenumElement.value) : opt$$module$synpdf.pagenum;
        if (typeof deMetriek$$module$synpdf === 'undefined' || !deMetriek$$module$synpdf || pagenum < 0 || pagenum >= deMetriek$$module$synpdf.length) {
            alert('Invalid page number or deMetriek data missing.');
            return false;
        }

        let pageData = deMetriek$$module$synpdf[pagenum];
        if (!pageData || !pageData.cxs || pageData.cxs.length === 0) {
            alert("No staff systems found on this page.");
            return false;
        }

        var debugInfo = {};
        var changed = normalizePageToFullScoreSystems(pageData, pageImageData, debugInfo);
        deMetriek$$module$synpdf[pagenum] = pageData;
        if (typeof SynpdfCorrectionTools !== 'undefined' && SynpdfCorrectionTools.snapshotFullScoreDebugForPage) {
            SynpdfCorrectionTools.snapshotFullScoreDebugForPage(pagenum, pageData, debugInfo);
        }
        emitFullScoreDebugReport(pagenum, Object.assign({}, debugInfo, { finalBxs: pageData.bxs }));

        if (!changed) {
            console.log('Full-score normalization found nothing to regroup on page ' + pagenum + '.');
            return true;
        }

        if (!persistMetricData()) {
            alert("Could not save full-score normalized systems.");
            return false;
        }

        if (!options.suppressRefresh) {
            requestRefresh({ preferLiveData: true });
        }
        console.log('Full-score normalization completed on page ' + pagenum + '.');
        return true;
    }

    async function runAllPagesPianoNormalize() {
        if (batchDetectionInProgress || divisiSplitInProgress) return;
        if (typeof deMetriek$$module$synpdf === 'undefined' || !deMetriek$$module$synpdf || deMetriek$$module$synpdf.length <= 1) {
            alert('No metric data loaded.');
            return;
        }

        var lastPage = deMetriek$$module$synpdf.length - 1;
        batchDetectionInProgress = true;
        try {
            for (var pageNum = 1; pageNum <= lastPage; pageNum++) {
                setBatchButtonState(true, pageNum, lastPage, 'piano');
                await goToRenderedPage(pageNum, { forceRerender: true });
                var ok = runCurrentPagePianoNormalize({ suppressRefresh: true });
                if (!ok) {
                    throw new Error('Piano normalization failed on page ' + pageNum);
                }
            }
            requestRefresh({ preferLiveData: true });
            console.log('Piano normalization completed for all pages.');
        } catch (err) {
            console.error('All-pages piano normalization aborted:', err);
            alert('All-pages piano normalization stopped: ' + err.message);
        } finally {
            batchDetectionInProgress = false;
            setBatchButtonState(false);
        }
    }

    async function runAllPagesPianoGeometry() {
        if (batchDetectionInProgress || divisiSplitInProgress) return;
        if (typeof deMetriek$$module$synpdf === 'undefined' || !deMetriek$$module$synpdf || deMetriek$$module$synpdf.length <= 1) {
            alert('No metric data loaded.');
            return;
        }

        var lastPage = deMetriek$$module$synpdf.length - 1;
        batchDetectionInProgress = true;
        try {
            for (var pageNum = 1; pageNum <= lastPage; pageNum++) {
                setBatchButtonState(true, pageNum, lastPage, 'piano_geom');
                await goToRenderedPage(pageNum, { forceRerender: true });
                var ok = runPagePianoGeometryOnly({ suppressRefresh: true });
                if (!ok) {
                    throw new Error('Piano geometry failed on page ' + pageNum);
                }
            }
            requestRefresh({ preferLiveData: true });
            console.log('Piano geometry completed for all pages.');
        } catch (err) {
            console.error('All-pages piano geometry aborted:', err);
            alert('All-pages piano geometry stopped: ' + err.message);
        } finally {
            batchDetectionInProgress = false;
            setBatchButtonState(false);
        }
    }

    async function runAllPagesFullScoreNormalize() {
        if (batchDetectionInProgress || divisiSplitInProgress) return;
        if (typeof SynpdfFullScoreCnn !== 'undefined' && SynpdfFullScoreCnn.isAvailable()) {
            return runAllPagesBarlineDetection('full_score');
        }
        if (typeof deMetriek$$module$synpdf === 'undefined' || !deMetriek$$module$synpdf || deMetriek$$module$synpdf.length <= 1) {
            alert('No metric data loaded.');
            return;
        }

        var lastPage = deMetriek$$module$synpdf.length - 1;
        batchDetectionInProgress = true;
        try {
            if (typeof SynpdfCorrectionTools !== 'undefined' && SynpdfCorrectionTools.clearFullScoreDebugState) {
                SynpdfCorrectionTools.clearFullScoreDebugState();
            }
            for (var pageNum = 1; pageNum <= lastPage; pageNum++) {
                setBatchButtonState(true, pageNum, lastPage, 'fullscore');
                await goToRenderedPage(pageNum, { forceRerender: true });
                var ok = runCurrentPageFullScoreNormalize({ suppressRefresh: true });
                if (!ok) {
                    throw new Error('Full-score normalization failed on page ' + pageNum);
                }
                await new Promise(function (resolve) { setTimeout(resolve, 10); });
            }
            requestRefresh({ preferLiveData: true });
            console.log('Full-score normalization completed for all pages.');
        } catch (err) {
            console.error('All-pages full-score normalization aborted:', err);
            alert('All-pages full-score normalization stopped: ' + err.message);
        } finally {
            batchDetectionInProgress = false;
            setBatchButtonState(false);
        }
    }

    window.SynpdfBarlineDetection = {
        runAllPages: runAllPagesBarlineDetection,
        preloadPageWorkerPool: getBarlinePageWorkerPool,
        releasePageWorkerPool: releaseBarlinePageWorkerPool,
        releaseStandaloneRuntimes: releaseStandaloneCnnRuntimes,
        releaseAllRuntimes: releaseAllCnnRuntimes,
        supportsDirectPdfRender: true,
        get busy() { return batchDetectionInProgress; }
    };

    $('#run-v2-btn').on('click', async function () {
        await runPageBarlineDetection('rf');
    });

    $('#run-cnn-btn').on('click', async function () {
        await runCurrentPageBarlineDetection();
    });
    $('#run-cnn-all-btn').on('click', function () {
        runAllPagesBarlineDetection('cnn_only');
    });
    $('#run-piano-all-btn').on('click', function () {
        runAllPagesPianoNormalize();
    });
    $('#run-piano-geom-all-btn').on('click', function () {
        runAllPagesPianoGeometry();
    });
    $('#run-fullscore-all-btn').on('click', function () {
        runAllPagesFullScoreNormalize();
    });

    $('#run-geom-btn').on('click', function () {
        runPageGeometryOnly();
    });

});

document.addEventListener('keyup', function (event) {
    if (isEditorKeyboardInput(event) || event.ctrlKey || event.metaKey || event.altKey) return;
    if (!splitInputState) {
        return;
    }
    if (event.key === 'Shift' && splitInputState.value) {
        event.preventDefault();
        commitPendingSplitInput(splitInputState.value);
    }
});
