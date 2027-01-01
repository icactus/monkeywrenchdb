# Correcting a score while syncing

YubSync supports focused score corrections while preserving the current synchronization session.

**Load** prepares a fresh, paused sync at the beginning of the score and recording. Load the YouTube recording, press Play, and use B to record barlines. Sync mode starts automatically after the PDF renders and ends at the final marker; there is no manual Start Sync checkbox. Preview timestamps are generated only outside sync mode. Loading another score clears the previous session, while resizing an active sync keeps its recorded timings.

On desktop, the PDF fills the left pane. Score selection, recording setup, submission, and correction tools live in the right sidebar. The setup area scrolls independently beneath the video, Help button, and current measure/duration/offset information. The score keeps its own scrolling area for inspecting full-score systems and later pages.

The magnifying-glass buttons above the score zoom its display from 20% to 200%.
Zoom reuses the existing page canvases and geometry, preserving sync timings and
playback position without a page-by-page loading pass. Score clicks, correction
tools and cursor scrolling follow the displayed scale. The `−` and `+` keys
continue to change playback speed.

Load a saved part in YubSync and wait for the PDF to finish rendering. Correction shortcuts are currently enabled only for the configured superuser (`MW_SUPER_ADMIN_USER_ID`, default user ID 1). The correction toolbar stays hidden for everyone; keyboard access does not depend on its visibility.

| Tool | Action |
| --- | --- |
| Q | Click to add or remove a barline. At least two boundaries must remain in a system. |
| Long-click in Q | Hold for over half a second and release. Repeat on the same measure to give it two timing slots. For a jump, long-click the source and then the destination in playback order. |
| G in Q | Cancel the pending score jump or remove the last score jump. Outside Q, G still removes a recording jump. |
| W | Click two opposite corners to draw a staff. Staff geometry and barlines are fitted from the existing page pixels. |
| S | Click a multimeasure rest to show the count box beside it. One digit applies immediately; hold Shift to enter multiple digits, then release Shift or press Enter to apply. Backspace edits the count, and Escape cancels it. |
| Y | Click to refit one staff; drag across systems to merge using the starting system's exact barlines. Ctrl-click merges the page using the clicked source. |
| Shift+M | Click inside the first measure of each movement or variation to mark and optionally name it. Click an M label or marked measure to rename or remove it. |
| Ctrl/Cmd + Z | Undo the last unsaved score correction outside text fields. |

Movement markers are saved with the score in creation order (so named movements link in the desktop/tablet sidebar in the order created, even when a PDF prints movements in a different order). You can add or name them in Live Edit, regular Edit Mode, or YubSync. They leave the existing recording times intact. In regular Edit Mode, Shift+B opens the database menus. During DTW, the first occurrence of each marked measure in the manual references helps locate a nearby pause in the new recording. Sections can stay together when the performance continues without a pause.

For a missing measure, press Q and long-click the same printed measure twice. Check the repeat label and new measure count, then press Q again and stamp both passes with B. Submitting saves the new reading order on the loaded part for all recordings. Other parts keep their own reading order. Use the normal Shift-click jumps outside Q for a repeat specific to one recording.

Q applies short clicks on release and rebuilds the measure boxes immediately. Correction status appears above the piece selector without showing the toolbar. Playback, its current position, and the normal current-measure highlight stay intact. B, Backspace, and Space remain available while correcting the score. Escape cancels a pending jump. Pressing a tool's key again or Escape with no pending jump returns to normal score clicks. Form typing and browser modifier shortcuts do not activate geometry tools.

Recording submission saves pending score corrections first, writing the current geometry to the exact loaded database metric row through the existing live-edit endpoint, which verifies superuser access for YubSync correction saves. There is no Ctrl/Cmd + S save shortcut. Measures already work before saving, and saving preserves sync points recorded after a correction. **Ctrl/Cmd + Z** undoes a correction while preserving the latest timings and playback position. Edits to already recorded measures retain their timestamps by measure number, as in live edit; use Backspace to redo affected timings if needed. Saved Jump / Repeat boundaries are rebased using the live editor's helper. No PDF download or rerender is needed.

## Automatic progress recovery

Unfinished syncs save automatically in this browser, separately for each loaded score and YouTube video. Recovery includes recorded timings, offset, current measure, playback position, recording details, viewport position, and local geometry corrections. Future preview timestamps are excluded. Progress is saved after keyboard/pointer input, periodically, and when hiding or closing the tab.

After loading the score and the same YouTube video again, a prompt offers to continue or start over. Restoring leaves playback paused at the saved position; Space continues. Saved geometry is scaled to the current window width, and unsaved database corrections remain available through **Save changes**. Loading a different video starts a fresh timeline. Successful submission clears that video's saved draft. Automatic recovery does not submit a recording or write metric changes to the database.

The toolbar shares the scrollable setup sidebar. Undo snapshots retain only the changed page. Y merges preserve complete full-score envelopes, and a single-staff refit cannot collapse a large score system. Saved sparse geometry and sloping endpoints are supported.

## Recorded and unsynced measures

Timing indices are mapped through geometry edits using system ancestry and barline positions. Generated future preview timestamps are not treated as recordings. Edits after the recorded section can change measure counts without losing the recorded prefix.

An edit that removes a recorded start, collapses distinct recorded measures or inserts a gap inside an already recorded sequence is rejected before changing the live geometry. The toolbar explains the problem. Use Backspace to resume before that section, then correct it and sync forward again. The existing timestamps are never guessed or stretched to fit new measures.

## Save recovery

A failed database save retains the working geometry and sync for retry. The endpoint reports `metric_saved` when the database has accepted the update, including a subsequent static-file write failure. Once the database has saved, further edits and cancellation are disabled until retry finishes, preventing the local view from reverting to obsolete geometry. Local progress recovery includes corrections awaiting a database save.

## Validation

- Immediate-edit/recovery checks: 32 YubSync tests cover timing preservation, merged-system ancestry, protected Undo, stored-draft validation, per-video/score keys, and geometry scaling. Chrome fixtures with mocked database writes verified click-to-add/remove without overlays, B using a new boundary before Save, continued sync through Save, and actual tab close/reopen with restore at another window width. Recovery, separate videos, Start over, and successful-submission cleanup passed without browser errors.
- October 2026 startup/scrolling regression checks: 34 targeted tests cover Load, stale preview positions, the first B presses, resize, wheel input and page scroll chaining, alongside live-edit preservation and save recovery. A local Chrome fixture using the actual template, scripts and a two-page PDF verified Load → Play → B, reloading after recorded timings, and score/page scrolling at 1440×1000, 1024×600 and 800×400. Database reads and YouTube media methods were mocked; no production data was written and no browser errors occurred.
- 96 targeted tests pass: existing editor and live-edit save tests plus YubSync tests for merges, signed continuations, recorded-prefix preservation, generated timings, repeated measures, pending score loads, sparse/sloping geometry, and measure-box rebuilding without placeholder timing leakage.
- A local Chrome fixture used the actual YubSync template/scripts and `108-1.pdf`, with mocked database reads, writes and YouTube media methods. Native keyboard/pointer events exercised Q/W/S/Y, upward merges, Ctrl-click page merging, Undo/Cancel, form/modifier guards, save failure, partial database-save recovery, and successful save/resume. Player and canvas identities, timestamps, offset, media time and scroll position were preserved. Backspace removed the last timing, B recorded another, and an invalid edit to a recorded boundary was blocked before POST. No browser errors occurred. Artifacts are in `artifacts/yubsync-live-edit/`.
- PHP/JavaScript syntax checks pass. Validation made no production database writes. Mahler 6 was not loaded or tested.

New runtime files are covered by `.cpanel.yml`, and changed scripts/styles have cache versions in `yubsync.php`.
