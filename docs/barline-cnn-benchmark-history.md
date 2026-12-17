# Single-Staff Barline CNN Benchmark History

See the [Edit Mode proofing history](edit-mode-proofing-history.md) for browser replays, failed experiments, review workload and the training inventory across models.

Longitudinal benchmark log for `synpdf_182/models/barline-patch-cnn-3x6.onnx`. Append a new row and section whenever the single-staff barline CNN is retrained and promoted so accuracy, hard-case error rate, calibration, and Exception Review load can be tracked over time.

## Release Timeline

| Release | Architecture | Params / MACs / ONNX | Corpus Size | Threshold | Holdout Split | All-Test Acc / F1 / Errs | Unseen Library Test | Hard-Case Test | Summary Snapshot |
|---|---|---|---:|---:|---|---|---|---|---|
| **2026-11-14** | `gap` VGG (legacy) | 147K / 57.2M / 593 KB | 69,416 patches (99 docs) | `0.394` | `20261114` (5,005 test) | 98.90% / — / `55` errs (`18` HC) | — | `18 / 191` HC errs | [barline-training-comparison-20261114.md](barline-training-comparison-20261114.md) |
| **2026-12-10** | `fast_compact` (`stride=(2,1)`, distilled α=0.25) | 51K / 1.9M / 209 KB | 69,416 patches (99 docs) | `0.534` | `20261114` (5,005 test) | 99.34% / 98.65% / `33` errs (`9` HC) | `53 / 8,014` errs (`99.34%` acc, `98.77%` F1) on `20261211` test | `24 / 40` errs (`40.0%` acc) on `20261211` unseen lib HC | [barline-patch-cnn-3x6-summary-20261210-114000.json](../synpdf_182/models/history/barline-patch-cnn-3x6-summary-20261210-114000.json) / [barline-detection-speed-20261210.md](barline-detection-speed-20261210.md) |
| **2026-12-11** | `fast_compact` (`stride=(2,1)`, fresh + prior-calibrated) | 51K / 1.9M / 211 KB | **410,102 patches** (173 docs, 1,904 pgs) | `0.534` | `20261211` (10,001 test) | **99.77% / 99.58% / `23` errs** (`0.0105` BCE) | **`10 / 8,014` errs (`99.88%` acc, `99.77%` F1, `0.99999` AUC, `0.0031` BCE)** | **`3 / 40` errs (`92.5%` acc, `88.0%` F1, `0.994` AUC)** on unseen lib HC | [barline-patch-cnn-3x6-summary-20261211.json](../synpdf_182/models/history/barline-patch-cnn-3x6-summary-20261211.json) |

---

## 2026-12-11 — Expanded Library Retrain (`410,102` patches)

- **Why:** First full single-staff retrain incorporating the live reviewed `cnnTraining` library parts (`metric-871` through `metric-951`, excluding `177-4`/`177-5` whose live PDFs were recompressed to 4K after their 2K submission), `305-93..95` hardcases, and `divisi: 1` filtering + `4000px` native extraction support. Nearly **6×** more patches than the `2026-12-10` model (`410,102` vs `69,416`).
- **Split (`artifacts/barline-retrain-20261211/split.json`):** Page-case-budget split (`seed=42`) with whole-page and pixel-hash isolation:
  - Train: `390,074` patches (`73,274` pos, `316,800` neg, `3,483` hardcases, `1,714` pages, `173` docs)
  - Val: `10,027` patches (`2,490` pos, `7,537` neg, `119` hardcases, `85` pages, `85` docs)
  - Test: `10,001` patches (`2,731` pos, `7,270` neg, `112` hardcases, `105` pages, `104` docs)
- **Training & Calibration:**
  - `fast_compact` (`12, 16, 24, 36, 64`, `50,989` params), fresh init, `batch_size=128`, `epochs=14` (early-stopped at epoch 10, best weights from epoch 5), `hardcase_weight=4.0`, cosine LR decay, BatchNorm folded (`max_abs_diff = 1.25e-6`).
  - Applied exact validation-calibrated Platt prior-shift bias (`delta_b = -1.552086`, aligning val minimum-error plateau `[0.838, 0.850]` midpoint `0.844` cleanly onto the live `0.534` threshold), reducing val BCE from `0.01044 → 0.00846` with zero runtime threshold edits required.
- **Head-to-Head vs `2026-12-10` Live Model on Untouched `20261211` Test Split (`@ 0.534`):**

| Subset | `2026-12-10` Live | `2026-12-11` New | Delta |
|---|---:|---:|---|
| **All Test** (`10,001` patches) | `60` errs (`47` FP / `13` FN), `99.40%` acc, `98.91%` F1, `0.0239` BCE | **`23` errs** (`9` FP / `14` FN), **`99.77%` acc**, **`99.58%` F1**, **`0.0105` BCE** | **-62% errors** |
| **Unseen Library Test** (`8,014` patches, unseen by both) | `53` errs (`46` FP / `7` FN), `99.34%` acc, `98.77%` F1, `0.99967` AUC, `0.0244` BCE | **`10` errs** (`7` FP / `3` FN), **`99.88%` acc**, **`99.77%` F1**, **`0.99999` AUC**, **`0.0031` BCE** | **-81% errors** |
| **All Hard Cases** (`112` patches) | `30` errs (`73.2%` acc, `65.9%` F1, `0.855` AUC, `1.039` BCE) | **`9` errs** (**`92.0%` acc**, **`88.6%` F1**, **`0.922` AUC**, **`0.588` BCE**) | **-70% errors** |
| **Unseen Library Hard Cases** (`40` patches) | `24` errs (`40.0%` acc, `29.4%` F1, `0.565` AUC, `1.930` BCE) | **`3` errs** (**`92.5%` acc**, **`88.0%` F1**, **`0.994` AUC**, **`0.113` BCE**) | **-88% errors** |
| **Exception Review balanced flags** (`8,014` unseen lib) | `88` cards (`67` low-accept, `21` borderline-reject) | **`40` cards** (`27` low-accept, `13` borderline-reject) | **-55% review cards** |

- **Verification:**
  - ONNX SHA-256: `1c3a2a40158f298760905113a9e40dc8bfca3844a6ba4798f2772b906df49ac8` (`synpdf_182/models/barline-patch-cnn-3x6.onnx`, `210,636` bytes)
  - Parity: Keras vs ONNX `1.19e-07`, JS vs ONNX `1.19e-07`

---

## 2-Staff Divisi Barline CNN (`divisi-barline-cnn.onnx`)

| Release | Corpus Size | Threshold | `val_orch` (6,892) | `val_kb` (8,739) | `test_orch` (3,596) | `test_live_new` (6,409 / 4 unseen live pieces) | Summary Snapshot |
|---|---|---:|---|---|---|---|---|
| **2026-12-10** | 131,163 train (165 legacy sources) | `0.577` | `24` errs, `98.97%` F1, `0.99781` AUC, `0.0224` BCE | `17` errs, `98.61%` F1, `0.0121` BCE | `16` errs (`310/310` `75-5`), `98.82%` F1 | `4` errs (`2` FP / `2` FN), `99.80%` F1, `0.0052` BCE | [divisi-barline-cnn-20261210-summary.json](../synpdf_182/models/history/divisi-barline-cnn-20261210-summary.json) |
| **2026-12-11** | **153,896 train** (+10 new live orchestral pieces, **77 `6×`-weighted `divisi: 1` hard cases**; prior-calibrated) | `0.577` | `26` errs (`4` FP), **`0.99832` AUC**, **`0.0222` BCE** | **`12` errs**, **`99.02%` F1**, **`0.0055` BCE** | **`15` errs** (`310/310` `75-5`), **`98.89%` F1** | **`2` errs (`0` FP / `2` FN)**, **`99.97%` acc**, **`99.90%` F1**, **`1.00000` AUC**, **`0.00095` BCE** | [divisi-barline-cnn-20261211-summary.json](../synpdf_182/models/history/divisi-barline-cnn-20261211-summary.json) |

- **2026-12-11 Notes:**
  - `divisi-pair-cnn.onnx` kept at `2026-12-10` (already **0/415 errors on `test_orch`** and **0/526 errors on `test_live_new`**, `100.00%` F1 — the 22 false divisi pairs on pieces `177`/`212` were 100% caused by the JS no-bracket rescue rule fixed in commit `127edf9`).
  - `divisi-barline-cnn.onnx` ONNX SHA-256: `8b7361dae10a0672f6e780ddc7aeeb21499e2341f820638cb5bb1df10d50a78b` (`334,232` bytes; Keras↔ONNX parity `8.03e-08`; prior-shift bias `delta_b = -1.1404` from combined `val_orch+val_kb` plateau midpoint `0.810 → 0.577`).
