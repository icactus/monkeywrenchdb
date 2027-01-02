# Edit Mode proofing and barline benchmark history

**Goal:** reduce time spent finding and correcting barlines, grouping and multimeasure rests. Record actual minutes per page alongside unflagged errors and unnecessary review cards. The editor estimated about one minute per page. One Mahler 4 violin I pass took about ten minutes for 16 pages. No timed follow-up has established a speedup.

## Current benchmark · 2026-12-19

Use one reviewed string part per instrument and composer. The browser benchmark measures **printed interior single-staff barlines**. It excludes structural endpoints, marked rest divisions and 78 masked systems (494 interior boundaries). It cannot establish divisi accuracy, rest-count accuracy or proofing time.

| Instrument | Work | Metric | Width | Pages | Truth | Misses | Extras | PDF pages with errors |
|---|---|---:|---:|---:|---:|---:|---:|---|
| Violin I | Sibelius 5 | 967 | 4000 | 22 | 710 | 1 | 2 | Miss p13, extras pp4, 11 |
| Violin II | Mahler 4 | 1011 | 2700 | 12 | 662 | 1 | 2 | Miss p12, both extras p10 |
| Viola | Bartók, Concerto for Orchestra | 894 | 2000 | 18 | 1,178 | 2 | 1 | Misses pp2, 6, extra p10 |
| Cello | Schumann 1 | 1003 | 2700 | 10 | 1,130 | 2 | 2 | Misses pp6, 8, extras pp2, 6 |
| Double bass | Beethoven, Leonora Overture No. 3 | 997 | 2700 | 7 | 446 | 0 | 1 | Extra p1 |
| **All five** | | | | **69** | **4,126** | **6** | **8** | **4,120 correct, F1 99.83%** |
| **Outside barline training** | Excludes Bartók | | | **51** | **2,948** | **4** | **7** | **2,944 correct** |

All five available Bartók string parts appear in the December 11 barline model's `train_docs`. Use the viola as a regression control. The other four IDs are outside that model's training list. Sibelius and Mahler have informed editor tuning. Recheck overlap for each new model and reserve fresh documents for independent testing.

**No proposal or staff-geometry misses on the scored systems.** Five misses were CNN rejections. On Schumann p6, suppression left a detection at x=1205 against truth x=1218. The six-pixel tolerance counts this as a miss and an extra, potentially one correction. Inspect individual errors before changing proposal rules.

### Initial review coverage · 2026-12-19

Full editor replay at the widths above reproduced 11/14 benchmark discrepancies. Extras at 1011 p10 x2392, 1003 p2 x734 and 997 p1 x2123 were absent. Matching the same staff and direction within six pixels, Balanced flagged six. Thorough added 967 p11 x551 (time signature) and 894 p2 x1556 (bar under rehearsal 220). Find missed measures added none. These are initial queues without a reference. Supplying the reviewed count delta separately added no hits at these locations.

Neither preset flagged the real bar at 967 p13 x2920 beside accidentals or the dashed stroke counted as a bar at 894 p10 x567. The remaining unmatched coordinate is the other edge of the 1003 p6 repeat sign. Review flagged x1205 but did not suggest x1218. Count this as one flagged location when measuring the hunt. This audit covers the original discrepancies only.

### Stride-4 1D FCN & exhaustive review rollout · 2026-12-19

**Decision.** Deployed in `dc890b0` (cPanel deploy `1539`). Promoted `synpdf_182/models/barline-fcn-s4-area.onnx` (`31665f720566`, `A4_clean_hc`, 469 KB) as the default single-staff barline detector in Edit Mode (`autoAccept = 0.45`, Balanced `acceptBelow = 0.98`, `acceptMinContinuity = 0.50`, `rejectAbove = 0.05`, Thorough `rejectAbove = 0.02`, Count Solver `actionable >= 0.10`), keeping `barline-patch-cnn-3x6.onnx` intact as fallback and for 2-staff `autoDivisi` systems. Preserved deskewed `strokeContinuity`, `possibleBars`, `possibleRests` (`0.40+` unreadable rests), and automatic post-bar-edit MMR refresh.

- **Architecture, input mode & runtime.** Dense 1D FCN over isotropic rectified 64×W `gray_box` strips (exact 2D bilinear summed-area table, stride 4 with sub-bin `dx_offset` regression) inside the PDF.js + ONNX Runtime Web WASM page worker pool. Runs ~3× faster than the patch CNN (`5.8 ms/sys` vs `19–32 ms/sys` WASM). In real headless Chrome A/B on PDF.js-rendered 1-bit CCITT scans, preserving anti-aliased continuous ink (`gray_box`) beat `binary_box` (`99.87%` vs `99.84%` F1, halving genuine misses `4 → 2`), and linear `buildRenderGeometry` beat `useTracedCurve` (`99.87%` vs `99.79%`).
- **Training recipe & controlled ablation on leak-free 102-page VAL (`8,844` bars, 0% overlap with Dec 11 weights):** Warm-started from cached `pool3` convolutional features (8 epochs) followed by 6 unfrozen cosine epochs (`3e-4 → 1.5e-5`, `±1px` vertical jitter + gamma `[0.82, 1.22]`), making full CPU ablations fast while preserving end-to-end learning.
  - `A1_longer` (70 live): `99.94%` F1 (`FP=5, FN=6`), `acc<0.98 = 19`.
  - `A2_plus_live` (+ piece 214, 75 live): `99.94%` F1 (`FP=7, FN=4`), `acc<0.98 = 13`.
  - `A3_plus_legacy` (+ 28 legacy `*-td.json`): **Rejected** (`99.85%`, `acc<0.98 = 167`; 26.4% of legacy labels shifted 1–2 bins off ink, doubling training loss).
  - `A4_clean_hc` (`A2` + 2,927 human-verified hardcases across 88 engravings): **Winner** (`99.92%` VAL; cut real Chrome FPs 3× on strings and nearly halved unseen multi-genre FPs).
  - `A5_clean_distill` (`alpha = 0.25` from patch teacher): **Rejected** (`99.89%`, `acc<0.98` exploded `13 → 2,444`).
- **Real headless Chrome A/B (`A4_clean_hc` vs production patch CNN):**
  - **5-part strings (69p, 4,126 bars):** `TP=4,121, FP=7, FN=5 (99.85% F1)` with only `4` genuine FPs and `2` genuine FNs (`0` unflagged genuine errors; `32` barline cards = `0.46/pg`, 2.8× fewer than production).
  - **9-part fresh unseen multi-genre (58p, 3,852 bars — Tuba `978`, Trombone `980`, Trumpet `983`, Horn `987`, Bassoon `990` + dense unseen strings `969/971/973/976`, 0% in Dec 11):** `TP=3,852/3,852 (100.00% recall, 0 FNs!)`, `FP=3 (99.96% F1)`, `10` barline cards (`0.17/pg`).
- **Full Edit Mode end-to-end replay (9 parts — 5 strings + Mahler 4 Vln I + unseen Tuba `978`, Trumpet `983`, Bassoon `990`):**
  - **0 unflagged single-staff FNs and 0 unflagged FPs in Balanced across all 9 parts** (all 10 original benchmark errors resolved or flagged in Balanced: `967 p13 x2920` auto-detected at `0.9882`, `894 p10 x567` dashed barline flagged via `strokeContinuity = 0.377`, `967 p11` time sig & `967 p4` / `1011 p10` extras eliminated, `1003 p6` repeat fixed).
  - Across the 5 string parts, total Balanced cards fell `273 → 244 (-29)` and Thorough fell `520 → 456 (-64)`; exact measure totals on `894` (`1693/1693`), `1003` (`1285/1285`), and `997` (`638/638`). On the 3 unseen brass/winds (`2,004` bars), `0` FNs, `2` flagged FPs, and only `8` Balanced barline cards total. Remaining proofing workload is dominated by divisi grouping splits and ornate multimeasure rest numerals.

### Live proofing & timed runs (Mahler 3 Bass & Cello) · 2026-12-20

**Revisions & review UX fixes deployed during live testing** (FCN `31665f720566`, single presence `c24d67fa793d`, divisi presence `5316e68fe85e`, Dec 9 digits `a7414a0284a4`):
- `adb8ca3`: added `Remove end barline (X)` / `Restore staff edge (R)` on `trimmed_end` cards (logging `reason: 'end_of_line_no_barline'`) and deployed the tightened `hasClosingRightBarline` / key-only courtesy-ending auto-trim in `barline-detect-v2.js`.
- `4635d64`: removed `wide_measure` from Balanced, Thorough, and Count Solver (0/52 unique rescues across the 9-part FCN replay), replaced raw-index cursor reuse in `recomputeQueue` with successor-anchored advancement (`chooseNextQueueIndex`), and fixed `KIND_ORDER[kind] ?? 99` so `divisi_pair_check`/`fullscore_system_check` (`0`) sort first.
- `847b8a9`: fixed divisi `possibleRests` gate (`pPres >= 0.15` without requiring church-rest-only `hasPairedRestBlocks`), added inline `Set rest (M)` on barline cards, and persisted `state.dismissed` per document in `sessionStorage`.
- `30fe58e`: added a glanceable `22px` predicted bar-count pill directly on the preview canvas for `mmr_verify` / `mmr_suggest` cards.

**Mahler 3, Double bass (`metric-1013`, piece 273, width `2000`, 19 pages, 2,342 measures, PDF SHA-256 `df85df48b510`, 0% training overlap; 186 single-staff FCN + 24 divisi systems):**
- **Barlines:** **0 missed and 0 extra interior barlines across all 19 pages.** Only boundary miss was `p18 s3` (8-accidental courtesy key change spanning `211 px = 13.2 × spatium`, exceeding `findOpenStaffEndBoundary`'s `11 × spatium` cap).
- **Multimeasure rests (5 misses/misreads outside Balanced):** `p13 s9` (`10`-bar divisi H-bar scored `0.3703`, silently dropped before `847b8a9`), `p11 s1` (`3`-bar church rest with `molto rit.` above & `3` below, `0.0650`), `p10 s10` (`3`-bar church rest with 4-accidental key change + `2/4` + `Sempre l'istesso` above & `3` below), plus **2 high-confidence misread auto-filled rests that bypassed Balanced (`> 96%` `mmrVerifyBelow`) and were only surfaced by Thorough (`mmrVerifyBelow = 1.01`)**: `p11 s10` (touching digits `15 → 5` at **99.4%**) and `p17 s6` (rehearsal number `8` above staff read instead of `4` below at **99.8%**).

**Mahler 3, Cello (`metric-1014`, piece 273, width `2700`, 27 pages, 2,342 measures, PDF SHA-256 `549dfdc9f905`, 0% training overlap; 194 single-staff FCN + 69 divisi systems) — timed run on `30fe58e`:**
- **Measured time:** Balanced ~5.5 min (`2,319` measures, `-23` vs Bass) → Thorough ~2.5 min (`+7` across `p2 s1`, `p15 s1`, `p17 s6`, `p17 s7` → `2,326`, `-16`) → manual hunt ~15 min (paused at 9 min; **~23–24 min total, ~0.87 min/page**).
- **Manual-hunt breakdown (16 systems after Balanced + Thorough):** `11` unflagged single-staff FCN barline misses (`rej = []`), `1` over-trimmed right end (`p4 s10`, `sig.trim = 1`, real 2-bar final church rest), `2` missed open courtesy ends (`p25 s2` divisi, `p26 s4`), `1` missed 5-bar divisi rest (`p14 s7`), `1` divisi barline (`p27 s1`), `1` page-9 system merge (`7 → 6` systems).
- **FCN blind-spot diagnosis (all 11 unflagged single-staff misses re-scored on `optimized.pdf`):**

| Location | Pattern | `FCN_A4` (live) | `FCN_A2` | Dec 11 `PatchCNN` |
|---|---|---:|---:|---:|
| `p6 s3` x1395 | Mid-system Tenor clef (`C\|`) | `0.0000` | `0.0000` | `0.3511` |
| `p14 s8` x1674 | Mid-system Bass clef (`?:\|`) | `0.0084` | `0.9337` | `0.9949` |
| `p19 s4` x672 | Mid-system Bass clef (`?:\|`) | `0.0000` | `0.0001` | `0.1289` |
| `p19 s5` x972 | Mid-system Tenor clef (`C\|`) | `0.1122` | `0.0152` | `0.1794` |
| `p20 s2` x1924 | Mid-system Bass clef (`?:\|`) | `0.0001` | `0.0001` | `0.3965` |
| `p23 s5` x906 | Mid-system Tenor clef (`C\|`) | `0.0001` | `0.2295` | `0.8538` |
| `p27 s3` x2101 | Mid-system Bass clef (`?:\|`) + faint | `0.0000` | `0.0000` | `0.2105` |
| `p1 s5` x2356 | 32nd-note run + `ff` | `0.0009` | `0.0001` | `0.5284` |
| `p4 s7` x734 | Double bar with `f` stamped over it | `0.0000` | `0.0000` | `0.0000` |
| `p15 s2` x693 | Faint/thin vertical scan dropout | `0.0254` | `0.0036` | `0.4060` |
| `p21 s10` x562 | Faint/broken barline | `0.0000` | `0.0000` | `0.3730` |

- **Takeaways for next iteration:** (1) `7/11` misses were barlines immediately after mid-system clef changes (`C|` / `?:|`), where `FCN_A4`'s wide context + limited multi-clef live training + `w = 4.0` clef hardcase negatives suppressed true barlines to `0.0000` (`p14 s8`: `0.9337 → 0.0084`; `p23 s5`: `0.2295 → 0.0001`). (2) `3/11` were faint 1-px strokes diluted by `gray_box` at `2700 px` without thin-ink/dropout augmentation. (3) `PatchCNN` scored `0.13–0.995` on `10/11` of these misses — making both a `PatchCNN` disagreement safety net on non-FCN vertical strokes and an FCN v2 retrain (adding `1013`/`1014`, mid-system clef positives, faint-ink/dropout aug, and auditing clef hardcase negatives) the highest-value next steps.

### Reproduce

From the repo root with reviewed PDFs in `pdfs/metric-ID.pdf` and annotations in `data/metrics/cnn-training/metric-ID.json`, run:

```bash
python3 scripts/run_barline_cnn_browser_benchmark.py --out /tmp/string-baseline.json
```

The browser and runner default to `metric-967,metric-1011,metric-894,metric-1003,metric-997`, multi-band geometry, threshold 0.534 and six-pixel tolerance. Local baseline on `d1dfac3` plus working-tree benchmark and courtesy-ending changes. The five PDF and metric hashes matched the live catalog and piece snapshots. Local result: `artifacts/barline-strings-20261219/baseline.json`. Check `settings.sources`, `skippedWithoutRestTracking`, model hash and widths. Use page attribution and final matches to count errors, including unmatched systems.

For benchmarks only, require reviewed `cnnTraining` metadata and a native `restSplitXs` entry matching an interior boundary before manifest corrections. Check at document level to retain rest-free pages. A fully rest-free document cannot prove eligibility this way. The default suite fails if incomplete. Patch exports and training retain their own selection rules.

## Next evaluation

1. Replay the actual editor with small real count mismatches, canceling mistakes and no reference. Compare Balanced with and without the solver on identical metrics. Measure true fixes in the first five cards, wrong automatic counts, unflagged errors, final playback alignment and time per page.
2. Check grouping before individual bars. Start with Mahler 4 violin II p10 and Sibelius 5 violin I pp17–19. Verify four-staff groups against false merges on full scores. Rerun rest detection after regrouping.
3. Test document-specific numeral matching on Sibelius. Keep rehearsal-mark OCR and a deskewed-crop retrain deferred. Require an improvement in real corrections per card before promoting new candidates.

For each run record revision, model and PDF hashes, reference version, widths, tuning overlap, per-part errors and rejected trials. Keep raw per-page results outside this log.

## December 19 · Review and grouping

**Before the count solver.** A 60-page replay at `6580c56` with local changes found 101 of 313 Balanced cards inside 16 grouping discrepancies. Multiple detected systems fell within one saved system, allowing six vertical units at width 1000. They added 101 local measures before other errors canceled some. The card count is exposure, not measured savings.

| Part | Split groups | Cards in groups / total | Local excess measures |
|---|---:|---:|---:|
| Mahler 4 violin I, 1012 | 6 | 24/98 | 48 |
| Mahler 4 violin II, 1011 | 3 | 13/88 | 9 |
| Sibelius 5 violin I, 967 | 7 | 64/117 | 44 |
| Schumann 3 bass, 991 | 0 | 0/10 | 0 |

Mahler violin I pp6–7 showed a single plus a pair, p13 a four-staff group. The pairing CNN defers chains to a fallback accepting only two or three staves. See [divisi pipeline](divisi-cnn-20261210.md).

On matched systems, saved edits supported intervention on 40/41 unreadable rest cards, 16/17 suggested rests, 16/28 rejected barlines, 4/72 low-confidence accepts, 2/36 wide measures and 1/34 automatic rest checks. Bar tolerance was four units at width 1000. Unmatched cards included 41 low-confidence accepts. These ratios measure location usefulness, not suggested digit accuracy. Sibelius surfaced all 27 problematic rests, but 22 lacked counts and five suggested counts disagreed with the saved part.

**Gemini changes.** Deployed `f9a1781` added a count-constrained solver, secondary rest hypotheses, interior staff sampling, divisi merge spacing from staff geometry, white padding at crop edges and C3 below. `d1dfac3` restored the sidebar review button. The solver ranks combinations of additions, removals, rest changes and endings for absolute count differences of 1–60. Zero or absent delta leaves review unchanged. A wide-measure fallback flags an interval without rescanning it. Unit-tested, still awaiting real ranking validation.

**Courtesy endings.** A local fix at handoff tightened the closing-stroke test for single and paired staves and allowed key-only courtesy signatures. Mahler 4 bass went from three discrepancies to zero over 107 systems. Five historical controls (720 systems, including legacy data) showed no new false trims. Verify deployment before attributing this to production. Manual endpoint corrections lack a dedicated log. The deployed model had zero endpoint training rows.

## December 19 · Candidate experiments

**Historical suites.** The previous reviewed main set (871, 950) had two misses and one extra over 1,415 boundaries. Six held documents had 46 misses and three extras over 5,130 boundaries. Beethoven bass dominated. Retain 917 p10 (Beethoven 4, 12 geometry and 15 proposal misses on suspicious 60 px spacing) and 931 p6 (Beethoven 2, 12 geometry misses) as stress cases. The other 77 pages had seven misses and three extras. Historical held results (misses/extras) were Beethoven bass 6 (906, 0/0), 4 (917, 28/0), 2 (931, 14/0), 1 (938, 1/1), Bruckner 9 violin I (952, 1/0) and Mahler 9 bass (953, 2/2).

**Retired legacy inputs:** 4-6, 256-71, 218-69, 73-3 and 88-1. On 4-6 p12 system index 5 the labels counted eight virtual divisions of a nine-bar rest as printed lines. Two more on 73-3 p9 appear virtual. Changing the suite changed the denominator. Never compare raw totals across those suites as a model gain.

| Gemini browser trial | Old main misses, including legacy | Old held misses | Decision |
|---|---:|---:|---|
| Original | 54 | 50 | Reference |
| Replace centers with slope-aligned centroids | 59 | 55 | Rejected |
| Add centroids | 53 | 49 | 20% more calls for two recoveries |
| C3, bridge gaps up to `max(1, floor(0.16 × staff spacing))` at ≥85% dark coverage | 43 | 46 | Kept, 2.9% more calls and one extra false positive |

C3 reduced proposal misses from 13 to two on 871 and five to one on 953. Looser variants cost 17–32% more calls. No divisi gain was measured. Any future crop retrain should match browser sampling and test deskew and position jitter jointly.

**Claude's stroke hypothesis.** A temporary test sampled four heights in each staff space at slopes 0 and ±0.04, required 11/16 dark samples across at least three spaces and added at most eight crops per system outside existing proposals and rescue locations. Across the historical 13 PDFs, 486 extra crops yielded one match (871 p4 x=734, 0.999) and one unmatched suggestion (950 p1 x=1791, 0.816) at 0.75. Neither came from held documents. No promotion.

The benchmark omits the editor's secondary `reviewCandidates` path. Of 42 historical proposal misses, 26 lay on suspect geometries, ten appeared virtual, four already had high-scoring rescue matches, one was newly recovered and one remained unresolved. Candidate scores do not prove final acceptance. Separately, none of 155 extra peaks in 34 wide regions reached 0.75.

**Crop simulation.** Of 26,628 adjacent one-pixel pairs, 181 crossed 0.534. Grouping 56,773 crops within 0.4 staff spaces and keeping only the middle lost 44 positive groups. Retrying uncertain groups (0.01–0.995) used 23,883 calls and lost one. Starting with first and middle used 38,910 and kept all 3,331 positives. Pre-suppression simulation only. Final localization and runtime parity remain unverified.

## December 17 · Rest recognition and review

The live snapshot through 1012 had 134 records, two hash mismatches (940/941) and six duplicates. Split by piece. Validation used 160/163/212, prior tests 156/309 and new tests 224/235/311. Promote single presence `c24d67fa793d` and divisi presence `5316e68fe85e`. New-test divisi F1 rose from 85.93% to 91.55%. Keep December 9 digits `a7414a0284a4`. Two replacements improved selected glyph metrics but regressed exact counts or silently read 12 and 17 as 2.

At `22db091`, the decoder gained below-staff divisi geometry and word filtering. After primary suppression, rescue scores ≥0.95 could fill gaps and 0.75–0.95 went to review. Balanced gained multi-staff bridges and short endings. Lower rest thresholds alone generated noise. Find missed measures keeps weaker hints separate. Fresh detection supplies signals older drafts can lack.

| Replay vs old baseline | Balanced cards | Auto-exact rests | Missed after Balanced |
|---|---:|---:|---:|
| Mahler 4 violin I, 1012 | 102 → 98 | 48 → 55 | 8 → 5 |
| Mahler 4 violin II, 1011 | 90 → 88 | 62 → 67 | 6 → 4 |
| Sibelius 5 violin I, 967 | 115 → 117 | 1 → 1 | 0 → 0 |
| Schumann 3 bass, 991 | 10 → 10 | 6 → 6 | 0 → 0 |
| Scheherazade violin I, 888 | 68 → 68 | 47 → 48 | 2 → 2 |
| Bartók viola, 894 | 51 → 48 | 71 → 73 | 0 → 0 |
| **Total** | **436 → 429** | **235 → 250** | **16 → 11** |

Wrong automatic counts fell from four (one unflagged) to one (flagged). Nine skipped bars were automatically accepted. For replays, use the saved render width, wait for preparation to complete, build Balanced, Thorough and missed-only queues separately, then compare with reviewed metrics. Never use saved boundaries to generate candidates.

## Model release reference

| Release | Corpus and threshold | Patch results |
|---|---|---|
| [Nov 14 VGG](barline-training-comparison-20261114.md) | 69,416 patches, 0.394 | 55/5,005 errors |
| [Dec 10 fast compact](barline-detection-speed-20261210.md) | Same corpus, 0.534 | 33/5,005 errors |
| [Dec 11 single staff](../synpdf_182/models/history/barline-patch-cnn-3x6-summary-20261211.json) | 410,102 patches, 173 documents, 0.534 | 23/10,001 errors vs 60 for Dec 10 on the same split. Unseen library errors 53 → 10 of 8,014, hard cases 24 → 3 of 40, Balanced flags 88 → 40 |
| [Dec 11 divisi](../synpdf_182/models/history/divisi-barline-cnn-20261211-summary.json) | 153,896 training patches, 0.577 | New live test errors 4 → 2 of 6,409. Dec 10 pairing retained. No-bracket rescue fixed in `127edf9` |
| [Dec 19 stride-4 1D FCN](../synpdf_182/models/barline-fcn-s4-area.onnx.json) | 75 live parts + 2,927 hardcases, `gray_box`, 0.45 | Leak-free VAL 99.92% F1 (8,844 bars); Chrome strings 99.85% F1 (0.46 cards/pg); unseen multi-genre 100.00% recall / 99.96% F1 (3,852 bars); 0 unflagged errors across 9 full editor replays (`dc890b0`) |
| [Dec 22 divisi pair & MMR](../synpdf_182/models/history/divisi-pair-cnn-20261222-summary.json) | 146 live parts (19 train works incl. all of `309`, 4 `val_live`, 5 untouched `test_live`) + legacy `20261210` | **Promoted `divisi-pair-cnn`** (`val_orch` err `6 → 3`, `val_live` err `17 → 3`, `test_orch` `1.0000`, `test_live` `100.0%` recall / `0.9967` F1; Chrome `metric-1012` false pairings `4 → 0`) and **[`divisi-mmr-presence-cnn`](../synpdf_182/models/history/divisi-mmr-presence-cnn-20261222-summary.json)** (`val_orch` `100.0%`, `test_orch` `83.3% → 100.0%`, `test_live` `89.7% → 95.1%`, errors `15 → 7`; promoted Chrome `metric-1012` `bar 156/156`, cards `63 → 59`, `75-5` cards `27 → 25`). **Retained Dec 11 `divisi-barline-cnn`** after 14-part unseen Chrome A/B (`1,750/1,751` TP, `1` FP, `1` FN, `99.943%` F1 vs. candidate's `99.886%`) |
| [Jan 1 2027 FCN & divisi MMR](../synpdf_182/models/history/divisi-mmr-presence-cnn-20270101-summary.json) | 263 verified live PDFs (48 works); FCN: 186 live parts / 34 works (`hc_weight=0`, 0.45); Divisi MMR: 1,423 live + 188 legacy pos (0.45) | **Promoted `barline-fcn-s4-area`** (`9692aa2`, `clean_live_2027`): across 35,298 unseen ONNX test bars (`HOLDOUT_STRINGS + MAHLER3_ALL + TEST_2027`), `genFN` `75 → 48` (-36%), Balanced `unflg05` `41 → 29` (-29%), Thorough cards `473 → 426` (-10%), Mahler 3 Bass `100.00%`, trading `genFP` `34 → 63`. **Promoted [`divisi-mmr-presence-cnn`](../synpdf_182/models/history/divisi-mmr-presence-cnn-20270101-summary.json)**: `val_live` `96.15% → 98.11%`, `test_live` `95.83% → 97.26%` (`FN 4 → 2`, short rests `38/41 → 40/41`), `test_orch` `100.00%`, `test_2027` `100%` recall (`0 FN`). **Retained Dec 17 `mmr-presence-cnn`** (candidate cut test FP `17 → 12` but increased FN `35 → 47`) |

Single-staff FCN ONNX SHA-256 `e956000bd07a515f036d283e21cf57b526887c89b8722fcef14ab796b1a3813f`. Legacy single-staff patch ONNX SHA-256 `1c3a2a40158f298760905113a9e40dc8bfca3844a6ba4798f2772b906df49ac8`. Divisi pair ONNX SHA-256 `b8d790b749904c9bb4175a7e26aab64b7ba407c32e32f3d4f03927a40450c71f`. Divisi barline ONNX `8b7361dae10a0672f6e780ddc7aeeb21499e2341f820638cb5bb1df10d50a78b`. Divisi MMR presence ONNX SHA-256 `57b4c721b1126290ae168a3e90cd871324e1715da16e90d6c2031ed4aa078d33`. Patch accuracy excludes failures before classification.
