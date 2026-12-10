# 2-Staff Divisi CNN Pipeline & Resolution Scaling (2026-12-10)

## Motivation
The legacy automatic divisi detector ([automatic-divisi.md](automatic-divisi.md)) relied on rigid heuristics (`|x1_a - x1_b| <= 4 * sp`, `cs.length in 4..7`, and zero-tilt `x ± 1 px` gap-crossing scans), causing it to miss 5 of 31 divisi systems on untouched orchestral test part `75-5.pdf` (`26/31 = 83.9%` pairing recall) and forcing grouped systems onto the legacy SynPDF image barline detector instead of a CNN. Meanwhile, the manual `PianoBarlinePatchCNN` (97.5% acc / 98.4% F1) did not reach the **99.9%+** reliability bar needed for automatic Edit Mode preparation.

This release replaces the 2-staff divisi pairing and barline path with a dedicated **three-model, slope-deskewed, gap-invariant 2-staff CNN pipeline** while keeping 3+ staff divisi systems on the existing legacy fallback and preserving full Edit Mode parity (Exception Review, Live Edit hard-case logging, Parallel Page Worker Pool, open-staff / courtesy time-signature trimming, and multimeasure rests including centered in-between-staves rest counts).

---

## Architecture & Geometry Normalization

Shared Python/JS reference implementation:
- Python training/extraction: [scripts/divisi_cnn_common.py](../scripts/divisi_cnn_common.py)
- Browser & Worker runtime: [synpdf_182/editmode/divisi-cnn-detect.js](../synpdf_182/editmode/divisi-cnn-detect.js) (verified to `1.54e-5` max abs patch diff and 112/112 bit-exact candidate parity vs Python)

### Key Design Choices
1. **Continuous grayscale ink `(255 - gray) / 255.0` (bilinear-sampled)** instead of hard `< 128` binarization, preserving thin anti-aliased barlines and staff lines.
2. **Perpendicular slope deskewing:** `x(y) = xCenter - (y - yMid) * slope` using the weighted average slope of the upper and lower member staves, eliminating the 4+ px drift that broke legacy vertical scans on 1–2° tilted scans.
3. **Gap-invariant 3-band crops:** Inter-staff spacing varies wildly across editions (`2–14 × spatium`). Cropping the upper staff, inter-staff gap, and lower staff into three fixed-height vertical bands (`36 px upper + 24 px gap + 36 px lower = 96 px`) makes every model invariant to inter-staff gap height while preserving exact vertical alignment across all three bands.
4. **Band-aware CNN head + BN folding:** Each model uses a `stride=(2, 1)` stem, residual depthwise/standard conv blocks, exact 3-band `AvgPool(4, 4) + MaxPool(4, 4)` + `1×1` spatial pooling, and BatchNorm folded algebraically into `Conv2D` weights (max diff `<= 7.2e-7`) before ONNX FP32 export.

---

## Dataset & Models

Extracted by [scripts/extract_divisi_dataset.py](../scripts/extract_divisi_dataset.py) across **165 unique piece-isolated 2-staff sources** (54 orchestral train, 74 keyboard/harp train, 13 orchestral `val_orch`, 8 keyboard `val_kb`, 16 untouched orchestral `test_orch` anchored by `75-5`), filtering out legacy unflagged virtual multimeasure rest splits and strictly excluding 3+ staff systems:

| Model | File (`synpdf_182/models/`) | Size | Input Shape | Architecture | Key Validation / Test Metrics |
|---|---|---:|---|---|---|
| **Stage 1: Pairing CNN** | `divisi-pair-cnn.onnx` | 313 KB | `96×64×1` (`40 px` left edge + `24 px` right edge) | 78,429 params | **`test_orch` (415 pairs / 16 unseen parts): 76/76 TP, 0 FP, 0 FN → 100.00% acc, 1.0000 AUC.** `val_orch` (952 pairs): 0 FP, 10/10 (100%) disconnected-barline divisi recall; 6 no-bracket `142-4` FNs recovered by Stage-2 interior barline confirmation (`bridges >= 2`). |
| **Stage 2: Barline CNN** | `divisi-barline-cnn.onnx` | 327 KB | `96×32×1` (`±1.5 sp`) | 81,801 params (cal. `th = 0.577`) | **`test_orch` clean orchestral parts (14 parts, 662 barlines): 662/662 TP (100.00% recall), 2 FP → 99.85% F1, 99.94% acc.** Untouched `75-5`: **310/310 (100.00% F1)**. `val_orch`: 99.65% acc, 0.9978 AUC. `val_kb`: 99.81% acc, 0.9999 AUC. |
| **Stage 3: 2-Staff MMR Presence CNN** | `divisi-mmr-presence-cnn.onnx` | 337 KB | `96×96×1` (5 bands: `22+16+26+16+16`) | 84,597 params (`th = 0.45`) | **`test_orch` (631 spans): 10/10 TP, 0 FP, 0 FN → 100.00% F1, 1.0000 AUC.** `val_orch` (1,231 spans): 0.9975 AUC. **Centered in-between-staves numeral recall @ 0.40: 100.0%.** |

Training scripts & archived summaries:
- [scripts/train_divisi_pair_cnn.py](../scripts/train_divisi_pair_cnn.py) → [divisi-pair-cnn-20261210-summary.json](../synpdf_182/models/history/divisi-pair-cnn-20261210-summary.json)
- [scripts/train_divisi_barline_cnn.py](../scripts/train_divisi_barline_cnn.py) → [divisi-barline-cnn-20261210-summary.json](../synpdf_182/models/history/divisi-barline-cnn-20261210-summary.json)
- [scripts/train_divisi_mmr_cnn.py](../scripts/train_divisi_mmr_cnn.py) → [divisi-mmr-presence-cnn-20261210-summary.json](../synpdf_182/models/history/divisi-mmr-presence-cnn-20261210-summary.json)

---

## Edit Mode Feature Parity
1. **Globally optimal non-overlapping pairing (`solveOptimalNonOverlappingPairs`):** 1D dynamic programming selects the highest-scoring disjoint 2-staff pairs per page, guards contiguous 3+ connected chains for legacy fallback, and confirms no-bracket divisi pairs via interior Stage-2 barlines (`bridges >= 2`).
2. **Multimeasure rests with in-between counts ([multimeasure-rest-detect.js](../synpdf_182/editmode/multimeasure-rest-detect.js)):** `detectTwoStaffDivisiMmr` scans both **Zone A** (above the upper staff) and **Zone B** (full inter-staff gap `uBot + 0.08·sp .. lTop - 0.08·sp` with no `2.2·sp` bottom cutoff so centered in-between counts are always found). Dual-zone agreement boosts confidence; Zone B alone reads centered counts cleanly instead of `TACET`; Zone A/B disagreement caps confidence `≤ 0.80` with `alt` for Exception Review.
3. **Open-staff end / courtesy signature trimming ([barline-detect-v2.js](../synpdf_182/editmode/barline-detect-v2.js)):** Extended `findOpenStaffEndBoundary` to evaluate both member staves of a 2-staff `autoDivisi` system, trimming trailing courtesy time/key signatures when both staves are open at `x2`.
4. **Exception Review & Hard-Case Logging ([exception-review.js](../synpdf_182/editmode/exception-review.js)):** 2-staff CNN divisi systems (`autoDivisi.cnn === true` / `sig.divisiCnn === 1`) participate in Exception Review and tag Live Edit fixes with `divisi: 1` while keeping legacy non-CNN divisi and tall 2-line envelopes excluded.
5. **Parallel Page Worker Pool ([edit-mode-tools.js](../synpdf_182/editmode/edit-mode-tools.js)):** Loads all three divisi ONNX models inside each worker alongside the single-staff CNN and MMR models for multi-core page-level parallelism.

---

## Adaptive `min(4000, nativeWidth)` Resolution Scaling
Investigation of thin-line 4000×5200 1-bit scans (`177-4.pdf`) showed that pre-compressing to 2000px 1-bit monochrome permanently destroys **36–48%** of staff-line rows and ~20% of barlines, while keeping Group 4 1-bit scans at 3000–4000px adds only modest file size (~0.74 MB at 3000px / ~1.09 MB at 4000px per 10 pages vs ~0.43 MB at 2000px).

Updated both browser Edit Mode ([synpdf-edit-mode.js](../synpdf_182/editmode/synpdf-edit-mode.js), [synpdf-edit-mode.php](../synpdf_182/editmode/synpdf-edit-mode.php), [barline-detect-v2.js](../synpdf_182/editmode/barline-detect-v2.js), [barline-patch-cnn-runtime.js](../synpdf_182/editmode/barline-patch-cnn-runtime.js)) and the server upload queue ([compress-pdf-low-memory.py](../scripts/compress-pdf-low-memory.py), [process-pdf-queue.py](../scripts/process-pdf-queue.py)) to:
- Automatically process and store at **`min(4000, nativeRasterWidth)`** without upscaling existing 2000px scans.
- Remove server-side barline scanning (`scan-pdf-barlines.py`, `barline-worker-runner.js`, `barline-worker-requirements.txt`) so the server queue only deskews and compresses PDFs while all barline/divisi/MMR detection runs in the browser.
- Widen staff-gap limits (`40 → 90 px`) and switch `cropCandidatePatch` to cell area-min when `scale < 0.5` so thin 2–3px lines never fall between nearest-neighbor samples at 4000px — requiring **zero retraining** of any CNN.

---

## Real Google Chrome E2E Verification
Verified end-to-end in headless Google Chrome (PDF.js + ONNX Runtime Web WASM, single-threaded serial harness; Parallel Page Worker Pool divides per-page wall time further by ~3–4×):

- **`75-5.pdf` (14 pages, untouched test part, auto `2000px`):**
  - Divisi pairing: **31 / 31 TP, 0 FP (100.00% F1)** (vs legacy 26/31 = 83.9%).
  - Divisi barlines (with single-staff-matched double-barline NMS `1.8 × sp`): **300 / 300 TP, 0 FP, 0 FN (100.00% F1)**.
  - Serial browser speed: 635 ms/page (~160–200 ms/page effective with 4-worker pool); `75-5 p6` (7 divisi pairs / 14 staves) took 519 ms total detection on 1 thread.
- **`1-1.pdf` (pure single-staff part, auto `2000px`):** **0 false divisi pairings** across 50 staves, 463 ms/pg serial.
- **`299-5.pdf` (4 pages, auto `2000px`):** 5 CNN divisi pairs, 0 legacy fallbacks, 451 ms/pg serial.
- **`177-4.pdf` (first 4 pages, thin-line 4000×5200 scan):**
  - At `auto 4000px`: detected **12 CNN divisi pairs (0 legacy fallbacks)** across pages 1–4 (`p1: 1, p2: 3, p3: 4, p4: 4`), recovering **2 divisi pairs** on pages 1 & 4 that `2000px` missed (`10 CNN + 1 legacy`).
- **Automated test suites:**
  - Node Edit Mode & Divisi CNN suite ([tests/edit-mode-divisi-cnn.test.cjs](../tests/edit-mode-divisi-cnn.test.cjs) + all `edit-mode-*.test.cjs`, `auto-barline-detection.test.cjs`, `reviewed-barline-crops.test.cjs`): **234/234 PASS**.
  - Python low-memory PDF compressor ([tests/test_pdf_low_memory.py](../tests/test_pdf_low_memory.py)): **10/10 PASS** (108 MP scan compresses to 4000px under 200 MiB RSS; smaller 1600px scans never upscaled).
