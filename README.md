# Monkey Wrench Database

**[monkeywrenchdb.org](https://monkeywrenchdb.org)** — free, interactive sheet music synchronized measure-by-measure with YouTube performances.

Monkey Wrench Database is a passion project by Isaac Trapkus, bassist with the New York Philharmonic. Follow orchestral full scores, opera scores, chamber scores, and individual instrumental parts as recordings play—click any measure to jump straight there, or switch between recordings and parts mid-piece without losing your place.

---

## Features

- **Measure-level score following**: Tap or click any measure to seek the video, navigate with keyboard shortcuts (`Space`, arrow keys, `PgUp`/`PgDn`, `+`/`−` speed), and handle repeats/jumps accurately across parts and scores.
- **Instant part & recording switching**: Compare interpretations across conductors and orchestras, or switch between a full score and any instrumental part at the exact current measure.
- **Practice tools**: Playback speed control, looping, two-page spread view, dark mode, personal score markings/annotations, favorites, practice history, and user requests for missing parts or recordings.
- **Fast PDF streaming**: Score PDFs are prepared with 1-bit CCITT Group 4 compression and tail-packed PDF object streams (`/ObjStm`) so PDF.js can display the first pages in a couple of byte-range requests while streaming the rest in the background.

---

## How It Works

Behind the public player is a full pipeline for turning scanned public-domain sheet music (e.g., IMSLP) and YouTube recordings into synchronized interactive scores:

1. **Web Player & Library Snapshots (`index.php`, `stripped-synpdf*.js`, `js/`, `phpfiles/`)**
   - Built on a heavily modified core of **SynPdf** by Willem Vree, using vanilla JavaScript, PHP, and MySQL—with no frontend build step required.
   - Normal page loads read immutable, content-hashed JSON snapshots under `data/library/` via a lightweight file-backed pointer (`library-manifest.php`), avoiding MySQL queries on routine playback.
   - Part-level repeat/jump maps (`js/part-jumps.js`) let parts and full scores stay aligned even when editions differ in printed repeats.

2. **PDF Preparation & Edit Mode OMR (`synpdf_182/editmode/`, `synpdf_182/models/`, `scripts/`)**
   - Uploaded score PDFs are automatically straightened/dewarped (`scripts/deskew-pdf.py`), compressed to crisp 1-bit Group 4 pages (`scripts/compress-pdf-low-memory.py`), and optimized for byte-range loading (`scripts/optimize-pdfs-fast-load.py`).
   - **Edit Mode** runs lightweight ONNX CNN models directly in the browser (via ONNX Runtime Web) to detect staves, barlines, multi-measure rest digits, divisi groupings, and full-score systems, followed by an exception-focused human proofing pass.

3. **Recording Synchronization (`synpdf_182/editmode/yubsync.php`, `scripts/sync_new_recording.py`, `native/packed_dtw/`)**
   - **YubSync** provides browser-based live tap syncing (and live timing/barline editing) against YouTube playback for reference recordings.
   - Additional recordings of already-synced works can be aligned locally with a multi-reference convex Dynamic Time Warping pipeline (`scripts/sync_new_recording.py`) backed by an AVX2+FMA Rust kernel (`native/packed_dtw/`), using chroma, DLNCO, onset, and MFCC features with automatic movement/repeat handling and confidence flagging for review.

---

## Repository Overview

| Path | Description |
| --- | --- |
| `index.php`, `homepage.php`, `piece.php` | Public library browser, player shell, and piece landing pages |
| `stripped-synpdf.js`, `stripped-synpdf-extras.js` | Core synchronized score renderer and player controls |
| `js/` | Modular client features (homepage search, library snapshot loader, annotations, part jumps, favorites, history, player toolbar) |
| `phpfiles/` | Backend API logic, snapshot/cache builders, PDF queue, and sync submission handlers |
| `synpdf_182/editmode/` | Admin/contributor Edit Mode (barline proofing, CNN detection, PDF upload queue) and YubSync |
| `synpdf_182/models/` | Browser ONNX models for barline, multi-measure rest, divisi, and full-score detection |
| `scripts/` | Python & PHP tooling for PDF deskew/compression, multi-ref DTW audio sync, model training, and static cache rebuilds |
| `native/packed_dtw/` | Rust SIMD-accelerated convex DTW library used by the audio-sync pipeline |
| `tools/` | Standalone client-side utilities (including the PDF passage swapper in `tools/pdf-region-swapper.html`) |
| `tests/` | Automated Node.js, PHP, and Python test suites |
| `docs/` | Architecture notes, benchmarks, proofing history, and SQL migrations |

---

## Development & Maintenance Notes

### Dependencies & PDF Loading
- Deploying or running the website requires **no npm build step**.
- The player loads the pinned **PDF.js 4.9.155** legacy build and worker from jsDelivr after the homepage catalog renders (or immediately when opening a score directly). Other browser libraries (jQuery, PDF-lib, and Edit Mode's ONNX Runtime) are served directly from the repository.
- PDF loading relies on HTTP byte ranges with streaming and automatic fetching enabled so initial pages render before the full file downloads; servers without range support fall back to a full response through PDF.js.

### Running Tests
Node.js is used for JavaScript tests (`@napi-rs/canvas` is used by the PDF passage swapper tests):

```sh
npm ci
npm run test:pdf
node --test tests/<name>.test.cjs
```

PHP and Python test suites live alongside them in `tests/`:

```sh
php tests/library-cache.test.php
python3 -m unittest discover -s tests -p "test_*.py"
```

### Rebuilding Library Snapshots & Static JSON
Normal recording saves, part saves, and live corrections update the library snapshots automatically. After initial setup, recovery, or direct database edits, rebuild them from the CLI:

```sh
# Immutable player/catalog snapshots (data/library/ + phpfiles/cache/library/current.json)
php scripts/rebuild-library-cache.php
php scripts/rebuild-library-cache.php --config=/path/to/config.php --webroot=/path/to/public_html

# Static per-piece recording/metric JSON exports (data/)
php scripts/export_static_json.php
php scripts/export_static_json.php --config=/path/to/config.php --webroot=/path/to/public_html
```

Keep `data/library/` and `phpfiles/cache/library/` writable by the PHP user. Any CDN rule for `/data/library/` may safely cache immutable content-hashed JSON paths, while `library-manifest.php` freshness checks (`POST` / `GET` with `ETag`) must reach PHP.

---

## Contributing

Without volunteers, this database can't scale. Whether you're a musician interested in syncing scores and recordings, or a developer interested in score rendering, OMR, or audio alignment, I'd love to hear from you.

**Contact:** **monkeywrenchdb@gmail.com**

---

## Origins & Credits

This project is built on a heavily modified core of **[SynPdf](https://wim.vree.org/js2/index.html)** by **Willem Vree** (with contributions by Stéphane David), licensed under the GPL. Without his open-source work, none of this would have been possible. See [NOTICE](NOTICE) for attribution details.

---

## License & Legal

### Source Code — AGPL-3.0
The source code in this repository is licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)**, ensuring that modifications or network deployments contribute back to the open-source community. See [LICENSE](LICENSE) for full terms.

### ⚠️ Database Content — Proprietary
The database content (synchronization timestamps, barline maps, piece/recording metadata, and SQL dumps) is **not** open source and is excluded from the AGPL-3.0 license. See [DATA_LICENSE](DATA_LICENSE) for usage terms, or contact **monkeywrenchdb@gmail.com** for permission beyond personal, non-commercial use.

### Trademarks
The "Monkey Wrench Database" name and logo are trademarks of Isaac Trapkus and may not be used in a commercial product or service without prior written permission.
