# Edit Mode controls and instrument-part workflow

Reviewed 2026-10-15. Initial volunteer scope: adding instrument parts, with manual divisi handling. Volunteers do not generate or export training data.

## Working process

1. Open a part PDF, or load an existing part. Wait for page metrics. Initial loading retains normal grouping; it does not automatically run the single-staff CNN.
2. Test detection on the displayed page, then detect all pages. The single-staff CNN action rebuilds staff geometry and detects barlines. No separate geometry button is required. Detection belongs before manual work because reruns replace geometry and barlines.
3. Review every page. Correct missing staves, system boundaries, divisi, barlines and multimeasure rests.
4. Open Part Details, select the piece and instrument, check the edition and optional HD PDF, then Save Part. This uses the existing database save path. Local browser storage alone does not complete the addition.

The main editor now presents this sequence separately from the expert controls. Creating a composer or piece is a separate disclosure within Part Details. Training data export, candidate overlays, correction logs, and heuristic piano and full-score operations remain in the expert area.

New instrument parts use the 3×6 single-staff CNN and the divisi models. Keep the single-staff browser weights available for the JavaScript fallback when ONNX is unavailable. The local `barline-test.html` comparison page loads the random forest from its own directory. Neither editor loads those weights. Piano and full-score PDFs skip automatic detection.

## Control inventory

These are conclusions from tracing the handlers in `synpdf_182/editmode/edit-mode-tools.js`, rather than evidence of which buttons people actually click. No usage telemetry was found in these handlers. Retain older paths for comparison until retirement is agreed; do not delete the shared detection module solely because the random forest button is older.

| Existing control | Actual operation | Placement |
|---|---|---|
| Run CNN-only (dev) | Rebuilds single staves and runs the single-staff barline CNN on the displayed page | Main workflow: Detect current page |
| Run CNN-only All Pages | Visits each page, reapplies single-staff mode and runs the same preparation/detection path | Main workflow: Detect all pages |
| Fit Staff Geometry Only | Refits existing systems; retains their boundary anchors | Expert repair |
| Run Piano Geometry All Pages | Rebuilds single staves, fits them, pairs piano staves and generates heuristic barlines | Specialist preparation, expert |
| Run Piano All Pages | Regroups existing piano staves and regenerates heuristic barlines | Alternate specialist path, expert |
| Run Full Score All Pages | Regroups score systems using left markers and detects barlines with score heuristics | Specialist path, expert; this is not a full-score CNN |
| Export TD JSON | Exports metric geometry for the labeling/training workflow | Expert; not a volunteer task |
| Show V2 candidates / correction log controls / E mode | Diagnostic overlays and model feedback | Expert; not a volunteer task |
| Database Save | Uploads the loaded PDF and writes metric data through `dispatcher.php` and `metric-arr-post.php` | End of the part-addition workflow, labeled Save Part |
| Save preload / Shift+S | Saves editor settings and synchronization data as a preload file | Existing backup/synchronization facility, separate from Save Part |

“Remove last training log entry” previously said “Undo last.” Its handler removes a correction log entry; it does not undo the underlying score edit. The label now states that distinction.

## Toolbar and width

The toolbar directly above the PDF has Open PDF, previous/next page, barline editing, staff drawing, staff refit/merge, rest splitting, PDF width and Part Details / Save. Hover and keyboard focus show the action and its shortcut. Editing modes expose their active state through `aria-pressed` and share the same mode functions as keyboard shortcuts.

The primary detection button is labeled **Detect barlines**; the adjacent trial action is **Detect barlines (current page)**. Both show a progress bar with the page number, completed staff count and overall percentage. Detection yields to the browser before page preparation and individual staff inference so the indicator can paint. Controls stay locked until completion or failure, and a stopped run retains its partial progress with an error message. Detection behavior is unchanged. The tools script uses its existing file-modification-time cache version.

The review step also compares the current part's detix count with one saved part for the piece identified by the loaded PDF filename. Any existing part can supply the reference; the panel identifies it and displays matching counts or the exact difference. Counts use all pages' measure geometry, count signed continuation segments as one wrapped measure, and include the final endpoint. They do not depend on repeat-expanded recording timestamps or the displayed page alone. The reference is fetched once per piece through the existing read endpoints; redraws and completed scans update the current count without another lookup. Recheck saved part refreshes the reference. Pending metrics, missing saved parts and read failures have separate states, and mismatches do not block saving.

Count validation: ten new tests cover filename identity, all-page counting against the actual player builder, wrapped measures, pending data, reference selection, live corrections, lookup failures/retry and stale responses. All 78 targeted editor tests pass. A local Chrome check loaded `108-1.pdf` with mock database responses, showed matching counts, then changed to “1 more” after a real Q-mode barline click without fetching the reference again. No browser errors or duplicate IDs occurred. Artifacts are in `artifacts/edit-mode-part-count/`; production database writes and deployment were not performed.

Progress validation: 60 targeted editor tests pass, covering completion, partial failure, retry and paint scheduling. A local Chrome check exercised both actual button handlers with a delayed mock detector across three synthetic pages, confirmed intermediate progress and restored controls, and reported no browser errors or duplicate IDs. Artifacts are in `artifacts/edit-mode-detection-progress/`; no database writes or deployment were performed.

| Action | Shortcut |
|---|---|
| Previous / next page | Shift+D / D |
| Edit barlines | Q |
| Draw staff with automatic line fitting | W (unshifted; Shift+W remains exact bounds) |
| Refit or merge staves | Y |
| Split a multimeasure rest | S (unshifted), or Shift-click in barline mode |
| Increase width | + or = |
| Decrease width | - or _ |

Width changes by 100 pixels, bounded to 500–3000 pixels. Shift does not change the width action. These keys replace the old playback-speed bindings in the shared Edit Mode script. Typing in fields, IME input and browser modifier shortcuts remain untouched. The playback speed field remains available.

Width changes reuse the reviewed metrics rather than rescanning the displayed page. Coordinate scaling includes `cs`, `csl`, `csr`, horizontal bounds and signed barlines; blank and pending pages are retained. The database save conversion also scales coordinates exactly once; its old `cs` and `xs` handling applied the factor twice at widths other than 1000. The PDF viewport can scroll horizontally at larger widths. Batch detection disables toolbar actions and database submission while its page loop runs.

## Entry points and remaining work

- `synpdf-edit-mode.php` is the main part editor and currently requires an admin session. This cleanup does not create volunteer accounts or grant publishing permissions.
- `CNN-editor-mode.php` is a local-file-oriented standalone variant using the same processing tools, with its own layout/mode overrides and no matching admin gate at the top. Keep it as a specialist entry point pending consolidation. Its distinct defaults require separate validation before treating it as interchangeable with the main editor.
- `ml-label-editor.php` is a model-labeling tool. It is not the volunteer part editor.
- `yubsync.php` uses a separate player script and is an audio synchronization stage.

Before broader onboarding, define volunteer access and whether Save Part should publish directly or submit for review. The current backend is an administrator save, without a contributor draft/review queue. Browser storage uses shared keys rather than document-scoped drafts. Batch operations have no general rollback or cancel button. These are process requirements beyond rearranging the controls.

The expert TD exporter still assumes width 1000 and a database-selected part; it should be corrected before future labeling use at other widths. It is deliberately outside the volunteer workflow.

Model readiness cannot be inferred from button names or patch-level training accuracy. The working tree includes preexisting model weights, detector changes and a single-staff threshold override that differ from HEAD. This interface change does not promote those models or tune thresholds. Prior measured single-staff geometry/CNN behavior is recorded in `edit-mode-staff-workflow-review.md`; piano and full-score controls are not promoted into volunteer scope on that evidence.

## Validation

- 33 targeted Node tests cover editor shortcuts, form/IME/browser shortcut exclusions, shared staff discovery, background metrics, message handling, width bounds, preservation of sloped geometry and signed barlines, batch labels/locks and the PHP save conversion at widths 500, 900, 1000, 1100 and 3000.
- A local Chrome check used the main template with PHP session/database rendering removed, the actual editor scripts and `priority_gap/pdfs/108-1.pdf`. It exercised mode activation, width button increase, Shift+minus decrease, preservation of an inserted barline, opening Part Details and the hover shortcut. No page errors or duplicate IDs were observed. Artifacts are in `artifacts/edit-mode-toolbar/`.
- PHP and JavaScript syntax and changed-file whitespace checks pass. Database writes and production deployment were not part of this validation.

## Y-mode merges for parts and full scores

Y-mode dragging now combines all selected staves or systems using the barlines from the system at the gesture origin. Dragging upward therefore uses the lower starting system, rather than the topmost system in the selection. Signed continuation markers and fractional barline positions are copied exactly. The source barline boundaries also define the merged horizontal extent.

The merged vertical geometry includes the complete envelopes of all selected systems, including systems containing multiple staves and sparse top/bottom bounds. Other systems and pages retain their own geometry and barlines. This manual merge does not call a CNN or regenerate barlines. A single Y click retains its existing staff-refitting behavior.

Geometry refits now keep central staff coordinates (`cs`) synchronized with fitted left/right endpoints (`csl`/`csr`), including when the number of lines is unchanged. Previously, $ mode could save new endpoints while retaining the old seed; the second click then shifted a different seed and visibly corrected the first click's jump. $ also anchors its top-line click at the actual horizontal position, includes horizontal scrolling, and repairs inconsistent seeds left by older fits. Geometry hit testing reads the current envelope instead of stale diagnostic bounds. Existing signed barlines are preserved.

Refit validation: eight new regression tests cover repeated clicks, actual synthetic staff pixels, sloping/horizontally scrolled staves, sparse bounds and stale seeds; all 68 targeted editor tests pass. A local Chrome check loaded `priority_gap/pdfs/108-1.pdf`, introduced stale central coordinates, and confirmed that two real $-mode clicks produced identical geometry after refresh, with unchanged barlines and no browser errors. Artifacts are in `artifacts/edit-mode-geometry-refit/`. No database writes or deployment were performed.

Validation: seven new regression tests bring the targeted editor suite to 40 passing tests. A Chrome check loaded the 45-page full score `pdfs/108-39.pdf`, split an existing system into two test fragments, and used real mouse events to drag upward from the lower fragment. The merged result retained the full original vertical extent, the lower source's exact signed barlines, the expected number of systems and active Y mode. No browser errors occurred. Local artifacts are in `artifacts/edit-mode-y-merge/`; no database writes or deployment were performed for this follow-up.

### Ctrl-click for the whole page

In Y mode, Ctrl-click inside a system merges every system on the current page into one, taking the clicked system's exact barlines and horizontal boundaries. The merged geometry spans every system's full vertical extent. Other pages are unchanged. The click does not refit a staff or run detection, and clicks in page margins or gaps do not trigger the operation. The toolbar tooltip and workflow instructions describe this shortcut.

Five additional regression tests cover the page-wide shortcut, clicked-source selection, signed/fractional barlines, invalid clicks and gesture suppression, bringing the targeted editor suite to 45 passing tests. A local Chrome test used real Ctrl-mousedown/mouseup events on `pdfs/108-39.pdf` and confirmed the whole page merged with the clicked source's barlines and full page-system extent. Artifacts are in `artifacts/edit-mode-y-ctrl-click/`; this follow-up has not been deployed.

## Threshold freeze guard and global view width

The old `countVsys` boundary-run loop could freeze the tab and grow its temporary array without limit. A reconstructed staff outside the image yields undefined pixel reads and NaN column values. At such a column, both loop comparisons fail, the index never advances, and the loop keeps pushing the same interval. A synthetic out-of-image candidate reproduced the old failure under a 50 ms VM timeout, without opening a PDF.

The scanner now rejects nonfinite, out-of-image, reversed and zero-height candidates. It explicitly advances past invalid columns and handles an empty boundary-run array before indexing its first entry. The whitespace cache follows accepted candidates. The renderer also tolerates an empty result without dereferencing a missing final system/measure. The existing threshold ranges remain available.

Page width is now a global view setting, removed from the per-page scan-parameter list. Navigation therefore ignores widths stored in older per-page settings while retaining each page's actual detection thresholds. Width buttons, shortcuts and the numeric menu field reuse reviewed geometry and render only the displayed page in page-editing mode. Stored coordinates are scaled to the common width; other pages are not rasterized or redetected because of the width change.

Validation: 52 targeted editor tests pass, including bounded synthetic regression cases for the runaway array, empty scans, corrupted pixel profiles, global width across navigation and numeric width entry. No Mahler 6 PDF was loaded or tested for this investigation. JavaScript/PHP syntax and changed-file whitespace checks pass. These follow-up changes have not yet been committed or deployed.

## Restored barline threshold control

The main PDF toolbar now exposes the original image-based barline threshold (`mtdrmpl`) with its current value and decrease/increase buttons. Outside synchronization mode, `.` decreases and `/` increases it in 0.01 steps, bounded to 0–1. Lower values admit weaker lines; higher values retain stronger ones. Form input and browser modifier shortcuts remain untouched, and `.` keeps its timing action in synchronization mode.

Toolbar and advanced-menu adjustments recalculate barlines on the displayed page using the existing staff geometry. Y-mode merges and other pages are preserved; the staff detector and CNN are not rerun. This replaces the current page's barlines, including manual barline edits. Brightness baselines are rebuilt for the current system grouping and temporary scan caches are restored afterward. Busy renderers, batch locks, unavailable pixels and detector failures prevent shortcut changes from committing partial data. The displayed value follows the per-page threshold on navigation.

Validation: 58 targeted editor tests pass, including actual legacy detector behavior on synthetic strong/weak barlines, preservation of staff geometry and other pages, limits/failure handling and sync-mode shortcut compatibility. A local Chrome check on `priority_gap/pdfs/108-1.pdf` exercised the toolbar button, both shortcuts and the advanced menu input, with matching values, unchanged staff geometry/other pages and no browser errors. Artifacts are in `artifacts/edit-mode-barline-threshold/`. This follow-up is local and has not been deployed.

## Multimeasure-rest prototype on hold

Paused 2026-12-06. Keep using the manual **S** tool to enter the printed rest count. An edition can print `7`, `8`, `9` over successive single-measure rests to indicate their positions in a run. Each printed measure still counts as one. Cue-note passages, rehearsal numbers and consecutive rest numbers all belong in a future check for false suggestions. A wrong split shifts the subsequent measure count in the part. Compare the time to check and correct suggestions with the time to enter the counts manually before adding this to Edit Mode.

The [offline prototype](../scripts/multimeasure_rest_cnn.py) crops intervals between existing barlines and predicts the rest length from a 96 × 72 grayscale image. The crop includes the rest symbol and room for a number above or below the staff. Existing `restSplitXs` annotations provide labels for the virtual divisions. The trial used 937 eligible annotated rests from 19 parts, with all parts of a work kept in the same split. Local Bartók timing was about 61 ms for 157 crops and batched inference across two already rendered pages, plus about 0.46 seconds to load the model once.

The full-crop model counted 61 of its 63 suggestions correctly on three held-out parts with 172 annotated rests. A model shown only the number areas got 10 of its top 63 right. Before the suggestion cutoff, the full model counted 99 of 107 rests of 2–4 bars correctly, 0 of 40 rests of 5–9 bars, and 1 of 25 rests of 10 or more bars. Reviewed Bartók pages 8 and 9 yielded two correct suggestions across seven multimeasure rests and three false suggestions on ordinary measures.

If work resumes, rebalance the existing examples by count and replay the same split. The trial included 39 training examples and 15 held-out examples of 5-bar rests, all printed as 4 + 1 blocks with a numeral. The 4-bar block spans two staff spaces, while the 2-bar block in a 3-bar rest spans one. Measuring that distance against the fitted staff lines would provide an independent count check in the block style. A sharper numeral crop and more reviewed longer rests across editions would help test the horizontal-bar style.

The trial used validation works `305,100`, test work `156`, seed `46` and up to nine epochs in each view. The `prepare`, `train` and `score` commands describe their inputs with `--help`. The local `artifacts/multimeasure-rest-cnn/` directory contains both models, the holdout review, the long-rest misses with original and model crops, and the Bartók review with its manual labels.
