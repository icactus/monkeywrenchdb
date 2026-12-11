# Single-Staff Barline CNN Benchmark History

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
