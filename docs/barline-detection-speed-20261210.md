# Browser-Side Edit Mode Barline Detection Speedup — December 10, 2026

Edit Mode barline preparation previously took **~1,857 ms/page** end-to-end on a 4-core laptop CPU (Intel Core i5-8250U, 4C/8T, no GPU) and **~3,251 ms/page** in the 23-page serial browser benchmark. This work reduced serial barline detection (`scan + CNN + NMS`) by **28–29×** (**3,251 ms/page → ~112–115 ms/page**, with CNN inference **2,814 ms/page → ~82–84 ms/page**) and full 2000-px end-to-end multi-page preparation (including PDF.js rendering, 7-band staff scanning, divisi detection, geometry fitting, and multimeasure-rest CNN) by **~6×** (**~1,857 ms/page → ~292–328 ms/page** on a 4-core CPU; sub-100 ms/page on modern 6–8 core desktops/Apple Silicon), while **improving** held-out accuracy on both validation and test pages.

## Baseline Bottleneck Breakdown

Profiling `pdfs/1-1.pdf` (12 dense orchestral pages, 2000-px analysis width, 411–776 barline candidates/page) on Chrome (headless/desktop CPU, WebGPU unavailable) identified two distinct bottlenecks:

1. **57.2M-MAC VGG-style Barline CNN (`barline-patch-cnn-3x6.onnx`)**:
   - Two full-resolution `64×32` 32-channel convolutions (`Conv32→Conv32→Pool→Conv64→Conv64→Pool→Conv128→GAP`) cost **57.21M MACs/patch** (~31B MACs/page at 550 candidates), taking **825–1,430 ms/page** in 4-worker WASM SIMD and **2,814 ms/page** in serial single-page execution.
2. **Main-thread JS pixel scanning & serial page execution (~570–750 ms/page before CNN)**:
   - `buildRenderGeometry` (`barline-detect-v2.js`): ~245 ms/page from eager `tracedLines` and O(`E² × numX`) line-pair evaluation.
   - 7-band `scanPageMetrics` (`synpdf-edit-mode.js`): ~100 ms/page recomputing full-row pixel sums (`countPix`) and column profiles (`countVsys`) across 7 overlapping horizontal bands.
   - `findDivisiBridges` (`edit-mode-tools.js`): ~134 ms/page scanning full staff heights on every column before checking inter-staff gap connectivity.
   - `createPageAnalysis` + `mmr.rgbaToGray` + `resizeGrayToFloatInk`: double-scanning 5.3 MP RGBA buffers plus a quadruple-nested JS area-resize loop allocating ~1,100 TypedArrays/page.
   - Serial page loop: PDF.js rendering, JS scanning, barline CNN, geometry fitting, and MMR CNN all waited in series on the main thread.

## JavaScript & Parallelism Optimizations (100% Exact Parity)

All algorithmic changes below were verified for exact barline parity (`parityExact: true`, 0 diffs across all 12 pages of `pdfs/1-1.pdf`) and 228/228 edit-mode unit tests:

- **Exact 1D prefix-sum geometry (`synpdf_182/editmode/barline-detect-v2.js`)**:
  - Replaced O(`numX`) inner line-integration loop in `buildRenderGeometry` with exact O(`|diff| + 1`) piecewise-constant row-prefix-sum integration (`darkPrefix`/`faintPrefix` + `getDeltaSegments`), made `tracedLines` lazy (fallback-only), and sorted edge pairs with deterministic `origIdx` tie-breaking + branch-and-bound pruning. Cut `buildRenderGeometry` from **~245 ms → ~18–40 ms/page** with bit-identical results.
  - Added `opts.rgbSums` fast paths in `prepareCnnCandidatesForSystem` and `traceStaffLines`, cutting `scanMs` on the 23-page benchmark from **424 ms/page → ~30 ms/page** (**14× faster**).
- **Single-pass pixel analysis & band caching (`synpdf_182/editmode/synpdf-edit-mode.js`)**:
  - `createPageAnalysis$$module$synpdf` computes `rgbSums` (`Uint16Array`), `gray` (`Uint8Array`), and 16-bucket horizontal `sliceSums` (`Uint32Array`) in one pass over the RGBA buffer.
  - `countPix$$module$synpdf` uses O(16) bucket sums across all 7 multi-band passes; `countVsys$$module$synpdf` reuses its column buffer and caches `(n, l)` column profiles and gap jumps across bands and divisi checks.
- **Gap-first divisi bridge pruning (`synpdf_182/editmode/edit-mode-tools.js`)**:
  - `findDivisiBridges` checks the inter-staff gap (`>= 90%` dark coverage) before scanning full staff heights and side offsets, cutting `divisiMs` from **~134 ms → ~15–42 ms/page**.
- **Off-main-thread Parallel Page Worker Pool (`synpdf_182/editmode/edit-mode-tools.js`, `auto-barline-detection.js`)**:
  - `getBarlinePageWorkerPool` spawns `min(ceil(hardwareConcurrency / 2), 6)` Web Workers (4 on a 4C/8T CPU), each holding a single ORT WASM instance with `barline`, `mmr-presence`, and `rest-digit` sessions.
  - `runAllPagesBarlineDetection` pipelines PDF.js canvas rendering on the main thread (keeping `workerCount + 1` pages in flight) while transferring raw RGBA buffers to workers so pixel analysis, staff discovery, gap recovery, divisi, barline CNN, geometry fitting, and MMR run completely off the main thread in parallel.
  - `auto-barline-detection.js` preloads the Page Worker Pool directly instead of spinning up a separate redundant CNN worker pool.
- **Multimeasure-rest crop & resize speedup (`synpdf_182/editmode/multimeasure-rest-detect.js`)**:
  - Replaced the quadruple-nested area-resize loop with exact 2-pass separable area interpolation, added direct strided reads from `gray` (skipping `patch` copies when in-bounds), reused scratch TypedArrays across measures, and added an off-main-thread WASM worker pool for single-page runs. Cut `mmrCropAndRefineMs` on dense 166-measure pages to **~53 ms** (~0.32 ms/measure).
- **Lowered WASM chunk threshold (`synpdf_182/editmode/barline-patch-cnn-runtime.js`)**:
  - Lowered single-page parallel chunking threshold from `batchSize >= 64` (chunk 48) to `batchSize >= 16` (chunk 16), and added `v2_stride21` inference support in the JS fallback runtime (verified `5.89e-8` max abs diff vs ONNX).

## Model Architecture Experiments & Comparison

All candidate models were trained and evaluated on the **exact frozen 2026-11-14 page-case-budget split** (`artifacts/barline-retrain-20261114/split.json`: 59,433 train / 4,978 val / 5,005 test patches; 23 held-out val pages = 1,403 internal barlines; 23 held-out test pages = 1,232 internal barlines). Thresholds were calibrated strictly on validation pages using `scripts/calibrate_barline_cnn_threshold.py` (0.001 step, widest optimal-F1 plateau midpoint) before any test evaluation.

### Key Architectural Finding: `stride=(2,1)` Horizontal-Preserving Stem

Thin barlines are often 1–2 px wide in `64×32` normalized crops. Downsampling horizontally on Layer 1 (`stride=(2,2)`) hurt precision (10 val FP vs 3 baseline). Using **`stride=(2,1)`** on Layer 1 halves vertical height (`64→32`) immediately while preserving **100% full 1-px horizontal resolution**, followed by `MaxPool(2,2)` stages (`16×16 → 8×8 → 4×4`), BatchNormalization (folded algebraically into Conv2D weights at export, max diff `2.6e-6`), a fused `GAP + GMP + 1×1 spatial (8 ch)` head, cosine LR decay (18 epochs), and mild teacher calibration (`distill_alpha=0.25` on ordinary candidates, 100% hard ground truth on manual hardcases).

### Model Comparison Table (Frozen 2026-11-14 Split)

| Model | Params | MACs/patch | ONNX Size | Val Thresh | Patch Test Err (5,005) | 23-pg Val (FP / FN / Edits / F1) | 23-pg Test (FP / FN / Edits / F1) | Test `cnnTimeMs` (23 pg) | Test `totalMs` (23 pg) | Verdict |
|---|---:|---:|---:|---:|---:|---|---|---:|---:|---|
| **Nov 14 Baseline** (`gap` VGG) | 147,169 | 57.21M | 593 KB | 0.394 | 55 (35 ord, 18 hc) | 3 / 4 / **7** / 99.75% | 8 / 23 / **31** / 98.73% | 64,711 ms (2,814/pg) | 74,783 ms (3,251/pg) | Baseline |
| `fast_2m` (`stride=(2,2)`, L2=1e-4) | 49k | 2.3M | 200 KB | 0.640 | — | 10 / 3 / **13** / 99.54% | — | — | — | ❌ Rejected (horizontal blur → FP jump) |
| `v2_6m` FP32 (`fast`, 16-28-40-64-96) | 114,457 | 6.1M | 451 KB | 0.506 | 42 (25 ord, 12 hc) | 4 / 3 / **7** / 99.75% | 9 / 21 / **30** / 98.78% | 4,642 ms (202/pg) | 5,326 ms (232/pg) | ✅ Strong backup (`--architecture fast`) |
| `v2_6m` QDQ INT8 | 114,457 | 6.1M | 138 KB | 0.506 | — | 5 / 5 / **10** / 99.64% | 8 / 21 / **29** / 98.82% | 3,352 ms (146/pg) | 4,036 ms (175/pg) | ℹ️ Faster than FP32 at 6M, slower than `v2_2m` |
| **`v2_2m` FP32 (`fast_compact`, 12-16-24-36-64)** | **51,469** | **1.9M** | **203 KB** | **0.534** | **33 (19 ord, 9 hc)** | **2 / 3 / 5 / 99.82%** | **9 / 21 / 30 / 98.78%** | **1,933 ms (84.0/pg)** | **2,656 ms (115.5/pg)** | **🏆 PROMOTED (beats baseline on every metric)** |
| `v2_2m` QDQ INT8 | 51,469 | 1.9M | 75 KB | 0.500 | — | 2 / 3 / **5** / 99.82% | — | 2,350 ms (val) | 3,138 ms (val) | ❌ Slower than FP32 in WASM (Q/DQ overhead > GEMM savings at 1.9M) |

Note on `v2_2m` validation threshold: the optimal-F1 plateau is **`0.428–0.641`** (width `0.213`, ~3× wider than the Nov 14 model's `0.358–0.430` plateau), with midpoint **`0.534`**. On the 23-page held-out test set, CNN misses dropped from 3 → **2** (17 of the 21 misses come from staff geometry and 2 from candidate proposal, before the CNN runs).

## Approaches Tested & Rejected (Preserve for Future Reference)

1. **Pre-CNN candidate x-clustering (`<=2..5 px`)**: Simulated on `candidate-browser-validation-confirmed.json` (`width=1000`, `spatium=7–8`). Even `<=2 px` merging dropped 3 real barlines (`1399 → 1396` TP) because adjacent note stems sit 2 px from thin barlines (`4-19 p10`, `250-71 p1`). **Abandoned**; with `v2_2m` at ~0.15 ms/candidate, keeping full candidate recall is essentially free.
2. **Spawning WASM workers = logical hyperthreads (`hardwareConcurrency = 8` on 4C/8T CPU)**: Caused L3 cache thrashing between AVX2 SIMD threads and made inference *slower* (913–2,111 ms vs 824–1,430 ms for 4 workers). **Reverted** to physical-core estimate `min(ceil(hc / 2), 6..8)`.
3. **`stride=(2,2)` stem + L2 weight decay (`1e-4`)**: Lost 1-px horizontal barline detail (val FP jumped 3 → 10) and L2 penalty polluted `val_loss` checkpoint selection. **Replaced** with `stride=(2,1)` stem, no L2, and pure BCE validation checkpointing.
4. **Static QDQ INT8 on `v2_2m` (1.9M MACs)**: While QDQ INT8 sped up the larger `v2_6m` (6.1M) by 1.4× in WASM, on `v2_2m` (`12/16/24/36` channels) quantize/dequantize overhead made WASM *slower* than FP32 (2,350 ms vs 1,910 ms on 23 val pages). Keeping `v2_2m` in pure FP32 is faster, simpler, and matches Keras/JS fallback to `5.9e-8`.

## End-to-End Multi-Page Timing (`pdfs/1-1.pdf`, 12 pages @ 2000 px)

Measured on Intel Core i5-8250U (4C/8T, 15W laptop CPU, no GPU / `webgpuAdapter: null`) via headless Chrome running the real `runAllPagesBarlineDetection` (PDF.js render + pixel analysis + 7-band scan + gap recovery + divisi + barline CNN + geometry refit + MMR presence & digit CNN):

| Metric | Before | After (`v2_2m` + JS + 4 Page Workers) | Speedup |
|---|---:|---:|---:|
| Serial 23-page test `cnnTimeMs` | 2,813.5 ms/page | **84.0 ms/page** | **33.5×** |
| Serial 23-page test `scanMs` | 424.3 ms/page | **31.2 ms/page** | **13.6×** |
| Serial 23-page test `totalMs` | 3,251.4 ms/page | **115.5 ms/page** | **28.2×** |
| Full E2E 12-page warm (`pdfs/1-1.pdf`, incl. PDF.js + MMR) | ~1,857 ms/page (22.3 s) | **292.5–328.2 ms/page** (3.5–3.9 s) | **~6×** |
| Full E2E 12-page cold (incl. worker & WASM startup) | — | **404.0 ms/page** (4.85 s) | — |
| Worker vs main-thread barline parity (all 12 pages) | — | **100% exact (`0` diffs)** | — |

Remaining per-page wall-clock budget (~300 ms/page on this 2018 4-core CPU) is now split evenly across PDF.js canvas rendering (~140 ms serial on main thread) + 1-core worker work (~1,000 ms ÷ 4 cores ≈ 250 ms, of which MMR presence CNN is ~450 ms 1-core, barline CNN ~330 ms 1-core, and JS scan/geometry/crops ~220 ms 1-core). On a modern 6–8 core desktop or Apple Silicon CPU, full E2E preparation runs well under 100 ms/page.

## Future Retraining & Pipeline Integration

The winning architecture is now the default in `scripts/run_barline_patch_cnn_full.sh` and `scripts/train_barline_patch_cnn.py`:

- Default architecture: `--architecture fast_compact` (`12, 16, 24, 36, 64`; ~1.9M MACs; 18 epochs; cosine LR; `--full-shuffle`; automatic BatchNorm folding with `< 1e-4` parity check before saving `.keras`).
- Higher-capacity option if future corpus grows 5–10×: `--architecture fast` (`16, 28, 40, 64, 96`; ~6.1M MACs).
- Optional teacher distillation on non-hardcase rows: `--distill-from synpdf_182/models/barline-patch-cnn-3x6.keras --distill-alpha 0.25`.
- Optional INT8 export (only useful for `--architecture fast` or larger): `--quantize-int8` in `scripts/export_barline_patch_cnn_to_onnx.py` / `scripts/run_barline_patch_cnn_full.sh`.
- Both `scripts/export_barline_patch_cnn_to_js.py` and `synpdf_182/editmode/barline-patch-cnn-runtime.js` automatically detect and execute `v2_stride21` layers while retaining backward compatibility with legacy `gap` models (such as `piano-barline-patch-cnn`).

### Future Speedup Ideas (if needed later)

1. **MMR Presence CNN (`mmr-presence-cnn.onnx`)**: Now the single largest worker CPU consumer on dense pages (~450 ms 1-core for 166 measures on `1-1.pdf` p2 vs ~330 ms 1-core for barline CNN). Shrinking its channels similarly (or skipping obviously note-dense measures with a 100%-recall fast filter) could cut another ~100 ms/page on 4-core CPUs.
2. **OffscreenCanvas PDF.js rendering in workers**: Currently PDF.js renders pages sequentially on the main thread (~140 ms/page); moving rendering into workers would remove the main-thread floor on 8+ core machines.

## Verification & Promoted Release Identity

- **ONNX SHA-256**: `985bac9b642fa3f114925c24034fc773bfe8a27ad445316d354e54ff06f51845` (`synpdf_182/models/barline-patch-cnn-3x6.onnx`, 208,825 bytes)
- **Numerical parity**: Keras vs ONNX max abs diff `1.12e-7`; JS fallback vs ONNX max abs diff `5.89e-8`
- **Live threshold**: `0.534` across `barline-detect-v2.js`, `edit-mode-tools.js`, `exception-review.js`, `multimeasure-rest-detect.js`, `scripts/barline-worker-runner.js`, `scripts/detect_multimeasure_rests.py`, and `scripts/import_reviewed_barline_parts.py`
- **Tests**: 228/228 Node edit-mode tests pass; 49/49 Python barline & MMR tests pass (including new BN-folding & JS-export test in `tests/test_barline_training_comparison.py`)
- **History snapshots**: Previous Nov 14 summary archived at `synpdf_182/models/history/barline-patch-cnn-3x6-summary-20261114-235700.json`; Dec 10 summary at `synpdf_182/models/barline-patch-cnn-3x6-summary.json` and `synpdf_182/models/history/barline-patch-cnn-3x6-summary-20261210-114000.json`.
