---
description: How to update version numbers for cache busting
---

# Updating Version Numbers

When you modify JavaScript or CSS files, increment their `?v=N` query string in the pages that include them so browsers and CDNs fetch the updated assets immediately.

## Pages to Check
- `index.php` (also serves `preview-editor.php` and `piece.php`)
  - `assets/css/site-shell.css`, `assets/css/stripped-synpdf-styles.css`, `assets/css/homepage.css`, `assets/css/player-pane.css`, `assets/css/request-notifications.css`, `assets/css/leaderboard.css`
  - `stripped-synpdf.js`, `stripped-synpdf-extras.js`, `synpdf-editor-extension.js`, `admin-live-edit.js`
  - `js/homepage.js`, `js/player-pane.js`, `js/library-data.js`, `js/part-jumps.js`, `js/system-alignment.js`, `js/history-manager.js`, `js/favorites-manager.js`, `js/request-notifications.js`, `js/leaderboard.js`, `js/contact-email.js`
- `requests.php`
  - `assets/css/site-shell.css`, `assets/css/requests.css`, `js/requests.js`
- `synpdf_182/editmode/yubsync.php`
  - `synpdf-full-yubsync2.js`, `yubsync-tools.js`, `yubsync-live-edit.js`, `yubsync-live-edit.css`, `yubsync-progress.js`, `yubsync-tutorial.js`, `yubsync-tutorial.css`, `js/yubsync-page.js`, `js/yubsync-piece-search.js`
- `synpdf_182/editmode/synpdf-edit-mode.php`
  - `onnx-runtime-helpers.js`, `staff-geometry.js`, `synpdf-edit-mode.js`, `multimeasure-rest-detect.js`, `metric-store.js`, `correction-log-tools.js`, `part-pdf-queue.js`, `part-pdf-queue.css`, `auto-barline-detection.js`, `part-jump-editor.js`, `part-count-check.js`, `exception-review.js`, `exception-review.css` *(files using `filemtime()` auto-bust)*

## Test Assertions
After bumping `?v=` query strings, grep `tests/` for `\?v=` (e.g. `tests/movements-sidebar.test.cjs`, `tests/yubsync-speed.test.cjs`) and update any pinned version assertions to match.
