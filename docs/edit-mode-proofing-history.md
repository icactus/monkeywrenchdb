# Edit Mode proofing experiment history

Use this log for end-to-end part proofing, including experiments that were rejected. The [barline model history](barline-cnn-benchmark-history.md) tracks releases and patch-level accuracy. The [divisi notes](divisi-cnn-20261210.md) describe the two-staff pipeline.

For future entries, record the code revision, model hashes, exact PDF and render width, reference revision, what was changed, which pieces informed tuning, which were tested afterwards, extra cards, missed errors, false alarms, and the decision. Record time to finish proofing when a person actually measures it. Keep failed trials so later sessions can distinguish changes to proposal generation, classification, numeral reading, review and playback.

## 2026-12-17 — Finding misses after Balanced review

**Decision.** Keep Balanced as the everyday review. A local **Find missed measures** button in Exception Review opens a separate list. It leaves the regular sensitivity setting and automatic barlines alone. Use A to add a proposed barline, X to ignore, digits and Enter to set a rest count, O to inspect a line ending on the page, and Z to undo. The additional barline and rest signals come from fresh detection. Older drafts lack them. Preserve manual work before rerunning detection.

**Problem.** Proofing Mahler 4 Violin I took the editor about ten minutes over 16 pages. Regular review went quickly. The remaining time went into scanning for a small number of errors, listening for the highlight drifting in the player and stepping back and forth with the arrow keys. The count check provides a net difference. It cannot locate the change, and opposite errors can cancel. No timed human retest has been performed.

### Replay protocol

Base revision `11e4a1e` with local review changes. No weights changed. In headless Chromium, load the production PDF bytes into the local Edit Mode file input, set the detection width from the saved `cnnTraining.renderWidth`, and run the normal PDF.js and ONNX page workers. Wait for `SynpdfAutoBarlines.preparation === 'complete'`. Compare the resulting `deMetriek$$module$synpdf` with saved metrics separately. Never use saved bar locations to generate candidates.

For an initial queue count call `SynpdfExceptionReview.buildExceptionQueue(metrics, options)` with `{preset: 'balanced'}`, `{preset: 'thorough'}` and `{missedOnly: true}` separately, with no dismissals or reference delta. These are initial card counts. After editing, a changed span, dismissal or manual grouping can change the list. Some short endings already appear in regular review under another label.

Match each suggestion by page and staff top within six units at width 1000. Scale x by the ratio of metric widths. Count a barline match if a saved printed interior boundary lies within three units, a rest match if a saved virtual split is inside the span, and an ending match if the saved line ends at the proposed span's left boundary within three units. These tests measure agreement with the saved part at the suggested locations. They do not measure all remaining errors, exact digit recognition, playback quality or the number of unique manual fixes.

| Work and role | PDF / metric ID | SHA-256 prefix | Pages / width | Balanced | Thorough | Extra barlines | Extra rests | Short endings |
|---|---|---|---:|---:|---:|---:|---:|---:|
| Mahler 4 Violin I, tuning | 311-1 / 1012 | 53f547173129 | 16 / 2700 | 102 | 159 | 3/3 | 7/7 | 1/1 |
| Mahler 4 Violin II, tuning | 311-2 / 1011 | 2a833f028368 | 12 / 2700 | 90 | 158 | 2/2 | 0/0 | 1/1 |
| Sibelius 5 Violin I, subsequent test | 224-1 / 967 | 3eb7a77a8500 | 22 / 4000 | 115 | 148 | 3/3 | 0/1 | 1/1 |
| Schumann 3 Double Bass, subsequent test | 235-5 / 991 | bc68b77d3bd7 | 10 / 2700 | 10 | 18 | 1/1 | 0/0 | 0/0 |

The last three columns show matches / suggestions. Across 60 pages, 19 of 20 locations matched. On the two works checked after tuning, 5 of 6 matched. **The only extra rest on those two works was a false positive**, Sibelius p12 system 8, x 1663–2045 at width 4000. More unseen parts with genuine misses are needed, especially divisi rests. All Mahler automatic `bxs` arrays were identical before and after the change. Violin I starts with 1,240 measures versus 1,252 saved. All six saved Mahler parts including the score count to 1,252. The raw discrepancy includes unresolved grouping and rest-count errors.

Model SHA-256 prefixes were `1c3a2a40158f` for single barlines, `ce295e6e840c` for single rest presence, `a7414a0284a4` for digits, `18f50e4b034f` for divisi pairing, `8b7361dae10a` for divisi barlines and `196a1e36901f` for divisi rest presence.

### Trials and decisions

1. **Thorough as the default — rejected.** On Violin I it added 57 cards, comprising 23 accepted barlines, six rejected barlines and 28 already filled rests. None of the seven missing rest spans surfaced. The rest presence gate runs before review sensitivity takes effect.
2. **Change width alone — insufficient.** An exploratory 2100 px replay still counted the same seven rest spans as one bar on matching systems. This was a spot check. Width can change staff grouping.
3. **Vertical ink alone — rejected.** The exploratory detector found 932 clusters at 85% vertical coverage on Violin I. Penalizing ink to the sides and beyond the staff reduced that to nine on Violin I and 14 on Violin II. Stems still passed. Avoid sending those raw results to the editor.
4. **Wider single-staff proposals with the existing CNN — retained for review only.** On Violin I p7, detected system 5, the normal diagnostics had no proposal at either missing barline. When proposed, both scored above 0.999. A broad rerun also shifted existing boundaries. Keep the normal scan unchanged. For columns rejected by the side-ink or continuity checks, try at least 65% of peak blackness and 35% continuity. Score in the existing batch, require 0.90, cluster nearby columns, exclude existing boundaries and ordinary review candidates, and keep them out of automatic acceptance and baseline diagnostics. The two suggestions landed at x 1885 and 2367. Both Violin II suggestions also matched on pp6 and 12.
5. **Three or more staves — targeted check retained.** The two-staff model does not cover these groups. Near-coincident gap bridges at x 514 and 515 flagged the missing p13 opening-system barline on Violin I. This does not solve grouping errors such as the four-staff system at the bottom of p13.
6. **Lower rest thresholds alone — rejected for divisi.** Three single-staff misses scored 0.3590, 0.3683 and 0.3361 against the normal 0.40 gate. Two true divisi rests scored only 0.0281 and 0.0275. Keeping single scores from 0.15 and paired scores from 0.02 produced 15 + 9 extra rest cards on the Mahler parts. Only seven matched.
7. **Paired block check — retained for review only.** For weak divisi predictions, require aligned dark blocks in the second space of both staves with clear adjacent spaces. This reduced the 24 rest cards to seven on Mahler. Violin I contained two-bar rests on pp2, 5, 8 and 16, and three-bar rests on pp5, 10 and 11. Several numerals sit below the staff or between staves. The user supplies the count. The check can miss other engraving styles. The digit reader is a separate problem, for example the p1 last-system suggestion of 111 for a saved nine.
8. **Line endings — inspect on the page.** Flag a short last span below both four staff spaces and half the median printed width. At Violin I p16 the correct edge was x 2470 instead of 2534. Removing the interior line would have discarded the true closing barline. Use Open on page for the boundary edit.

Browser smoke test on Violin I covered switching queues, adding a barline, undo, setting a two-bar rest, skipping, restoring Balanced and closing. `node --test tests/edit-mode-*.test.cjs` passed 253 tests. No production deployment, model promotion or training run was part of this experiment.

### Training inventory on 2026-12-17

Read-only snapshot through metric ID 1012. Compare with `artifacts/barline-retrain-20261211/split.json`, `artifacts/divisi-cnn-20261210/split.json`, `artifacts/divisi-cnn-20261211/live_library_manifest.json` and `artifacts/fullscore-cnn-20261216/dataset_summary.json`. The single-staff barline release included IDs through 951. The later divisi library snapshot extends through 953. The older rest and pairing estimates use conservative ID cutoffs after the model file dates and production PDF modification dates. The database lacks row creation times and the exact Dec 9 training manifest was unavailable. Treat these as candidate pools. The windows overlap.

| Model | Starting metric ID | New material before extraction and holdout |
|---|---:|---|
| Single-staff barlines, Dec 11 | 952 | 57 unique reviewed PDFs, 583 pages, 5,498 single staves, 36,289 printed interior boundaries and 941 correction events without a divisi flag |
| Single-staff rest presence, Dec 9 | 928 | About 74 PDFs, 60,367 printed single-staff spans including 3,120 explicit multimeasure rests, 1,378 of length two or three |
| Rest digits, Dec 9 | 928 | Same 3,120 potential single-staff rest spans. Usable digit crops require extraction and label checks |
| Divisi pairing, Dec 10 | 942 | 637 two-staff systems in 36 of 64 unique PDFs, before generating adjacent negative pairs |
| Divisi rest presence, Dec 10 | 942 | 4,289 two-staff spans, including 155 explicit rests, 90 of length two or three |
| Divisi barlines, Dec 11 | 954 | 484 two-staff systems in 27 PDFs, 2,668 printed internal boundaries and 107 divisi correction events |
| Full-score breaks and barlines, Dec 16 | 1007 | One newer full score, Mahler 4, 123 pages, 171 systems and 1,081 interior boundaries. Earlier unimported scores are outside this estimate |

Require the live PDF SHA-256 to match `cnnTraining.pdfSha256`. Keep the latest record per identical PDF digest. The 58 qualifying post-951 records include duplicate PDFs 997/999. The earlier window also has duplicates 930/931 and 937/938. Metrics 940/941 have mismatched source hashes. Metric 1002 has 16 matching correction events but no reviewed training marker, so it is separate. Collapse virtual `restSplitXs` into one printed span and omit signed continuations from rest counts. Exclude manual divisi and groups of three or more from single and paired counts. Keep four TACET markers distinct from counted rest splits. These totals precede crop validation, piece separation, patch deduplication and any event filtering. Correction events include confirmations.

**Next run.** Prioritize single-staff and divisi rest presence. Mine real short rests, ordinary whole rests and numbered note passages as negatives where appropriate. Inspect the real-digit miner in `scripts/train_rest_digit_cnn.py` before training digits. It currently crops above a single staff, so it misses the below-staff and between-staff examples that motivated this work. Keep complete pieces and duplicate PDFs together in any split. Preserve prior holdouts, reserve new unseen pieces, and compare the old and candidate weights on identical browser replays. Track unflagged errors after Balanced, false positives per part, wrong auto-filled counts, total cards and measured human proofing time. A future barline retrain can use the new corpus, but retain the proposal test because retraining alone cannot score a location the scan skipped.

## 2026-12-17 — Rest presence and digit retrain (corpus through metric 1012)

**Decision.** Promoted retrained `mmr-presence-cnn.onnx` (`c24d67fa793d`, replacing `ce295e6e840c`) and `divisi-mmr-presence-cnn.onnx` (`5316e68fe85e`, replacing `196a1e36901f`). Held `rest-digit-cnn.onnx` at Dec 9 (`a7414a0284a4`) after two multi-zone digit trials improved clutter rejection and Mahler 4 counts but regressed prior holdouts (`metric-888` / `metric-967`). No code, deployment, or barline weights changed in this run.

### Corpus and piece-isolated split

Synced 134 live `cnn_training` non-score entries (`metric-871` through `metric-1012`), skipping hash-mismatched `940`/`941` and superseding six duplicate PDFs (`905→906`, `916→917`, `925→926`, `930→931`, `937→938`, `997→999`), leaving **126 unique reviewed PDFs across 24 pieces** (zero piece overlap with legacy `artifacts/divisi-cnn-20261210/split.json` `val_orch`/`test_orch`):

- **Train (16 live pieces, 64 parts):** `{100, 108, 111, 159, 165, 177, 214, 221, 222, 223, 226, 270, 271, 297, 305, 308}` — `55,522` single-staff crops (`1,928` pos), `3,155` live 2-staff divisi crops (`95` explicit pos, `56` of length 2–3) combined with legacy divisi `train` (`188` pos, `2,157` neg). Explicit live `restSplitXs` divisi positives were kept directly without filtering through the old single-staff presence CNN.
- **Validation (3 pieces, 14 parts, used strictly for model selection):** `{160, 163, 212}` (`11,662` single crops / `341` pos; `1,208` live divisi crops / `28` pos, plus legacy `val_orch` `1,231` / `88` pos).
- **Preserved prior holdout (`test_prior`, 2 pieces, 33 parts):** `{156, 309}` (`31,526` single / `3,287` pos; `1,114` live divisi / `35` pos), plus legacy `test_orch` (`631` / `10` pos).
- **Unseen replay holdout (`test_new`, 3 pieces, 15 parts):** `{224, 235, 311}` (Sibelius 5, Schumann 3, Mahler 4 — `13,603` single / `585` pos; `1,850` live divisi / `71` pos).

### Patch-level results (`@ 0.40`)

- **Divisi rest presence (`divisi-mmr-presence-cnn.onnx`, `5316e68fe85e`, BN-folded, `344,504` bytes, parity `6.31e-08`):**
  - `val_orch`: F1 `91.71 → 98.88` (`FP 10→2`, `FN 5→0`, BCE `0.0346 → 0.0118`)
  - `val_live`: F1 `72.34 → 88.46` (`FP 2→1`, `FN 11→5`, short 2–3 `13/17 → 16/17`)
  - `test_prior` (`156, 309`): F1 `72.00 → 94.29` (`FP 13→2`, `FN 8→2`, short 2–3 `16/22 → 21/22`)
  - `test_new` (`224, 235, 311`): F1 `85.93 → 91.55` (`FP 6→6`, `FN 13→6`, short 2–3 `31/39 → 36/39`, BCE `0.0290 → 0.0199`); Mahler 4 (`311`) alone `FP 4→1`, `FN 10→5`, F1 `86.54 → 94.34`.
- **Single-staff rest presence (`mmr-presence-cnn.onnx`, `c24d67fa793d`, `362,390` bytes, parity `4.47e-08`):**
  - `val`: F1 `99.12 → 99.41` (`FP 1→1`, `FN 5→3`, short 2–3 `170/174 → 172/174`, BCE `0.00991 → 0.00702`)
  - `test_prior`: AUC `0.99995 → 0.99998`, BCE `0.00866 → 0.00712` (`FP 3→4`, `FN 5→11` — note Dec 9 early-stopped directly on `{156, 309}`)
  - `test_new`: BCE `0.01174 → 0.00800`, short 2–3 `267/274 → 269/274`; Mahler 4 (`311`) alone `FP 0→0`, `FN 5→2`, F1 `99.29 → 99.72`.
- **Rest digits (`rest-digit-cnn.onnx` — rejected / held at `a7414a0284a4`):**
  - Extended miner harvested `5,998` real digits (`5,430` single-above, `346` single-below, `206` divisi-gap, `14` divisi-above, `2` divisi-below) + `947` real word-clutter glyphs.
  - Candidate v1 raised clutter rejection (`78.1% → 86.8%` prior, `76.2% → 88.7%` new) and eliminated both unflagged wrong auto-fills on Mahler 4 Vln I, but dropped `test_prior` digit accuracy (`99.28% → 98.34%`, `metric-888` exact `47 → 43`).
  - Candidate v2 (with real-digit augmentation and cosine LR) improved `test_new` glyph accuracy (`90.76% → 92.21%`) and below/gap accuracy (`90.73% → 91.39%`), but introduced unflagged `wrong_auto:2` errors on Sibelius 5 (`12 → 2`) and Mahler 4 Vln II (`17 → 2`).
  - Root-cause audit showed two runtime decoder bugs in `multimeasure-rest-detect.js` driving these errors: (1) `m.lBot` is missing from 2-staff divisi measure objects so `belowRange` evaluates to `NaN`, and (2) `decodeNumeralFromProbs` drops non-digit neighbors before clustering, allowing vertical strokes inside `"Wieder gemächlich."` to form `111` instead of falling back to the printed `9` below the staff.

### Head-to-head browser replays (base `11e4a1e` + local review changes, promoted presence models + kept Dec 9 digit model)

| Unseen part (width) | Balanced cards (old→new) | Auto exact rests (old→new) | Wrong auto (unflagged) | Missed rests after Balanced | False auto / Balanced rests |
|---|---:|---:|---:|---:|---:|
| Mahler 4 Vln I (`1012`, 2700) | `102 → 93` (-9) | `48 → 55` (+7) | `2(0) → 2(2)` | `8 → 5` (4 in 2nd look) | `0/1 → 0/1` |
| Mahler 4 Vln II (`1011`, 2700) | `90 → 87` (-3) | `62 → 65` (+3) | `1(0) → 3(0)` | `6 → 4` (1 in 2nd look) | `0/0 → 0/1` |
| Sibelius 5 Vln I (`967`, 4000) | `115 → 115` | `1 → 1` | `0(0) → 0(0)` | `0 → 0` | `0/0 → 0/0` |
| Schumann 3 Bass (`991`, 2700) | `10 → 10` | `6 → 6` | `0(0) → 0(0)` | `0 → 0` | `0/0 → 0/0` |
| Prior holdout `156` (`888`, 2000) | `68 → 66` (-2) | `47 → 48` (+1) | `1(1) → 1(1)` | `2 → 2` | `0/0 → 0/0` |
| Prior holdout `309` (`894`, 2000) | `51 → 46` (-5) | `71 → 73` (+2) | `0(0) → 0(0)` | `0 → 0` | `0/1 → 0/0` |

Totals across the 6 unseen parts: Balanced cards `436 → 417` (**-19 cards**), exact auto-filled rests `235 → 248` (**+13**), missed rests after Balanced `16 → 11` (**-31%**), false auto-filled rests `0 → 0`. Summary snapshots saved to `synpdf_182/models/history/mmr-presence-cnn-20261217-summary.json` and `synpdf_182/models/history/divisi-mmr-presence-cnn-20261217-summary.json`. `node --test tests/edit-mode-*.test.cjs` passed 253/253 tests.

## 2026-12-17 — Gap-filling barline rescue, rest decoder fixes, and Balanced integration

**Changes.**
1. **Gap-filling barline rescue (`barline-detect-v2.js`):** Keeps primary scan + NMS completely untouched (zero shifted primary boundaries), then runs a post-NMS gap pass (`>= 2*sp` from all accepted barlines): auto-accepts interrupted/side-ink candidates scoring `>= 0.95` (logging `accepted_cnn_rescue` so `0.95..0.98` still surfaces in Balanced `low_accept`), and sends `0.75..0.95` to `possibleBars` for Balanced `borderline_reject`.
2. **Rest decoder fixes (`multimeasure-rest-detect.js`):** Added missing `lBot: lAt.bot` on 2-staff divisi measure objects so below-staff divisi numerals scan properly; updated `decodeNumeralFromProbs` to cluster all baseline blobs before filtering non-digits and reject multi-letter words (`>= 4` glyphs with letters or `>= 50%` non-digits), preventing `"Wieder gemächlich."` from emitting `111` so below-staff `9` is read cleanly.
3. **Balanced integration (`exception-review.js`):** Surfaced `possibleBars` (`0.75..0.95`), `3+ staff` coincident gap bridges, and `short_end` courtesy-signature checks directly in Balanced/Thorough (omitted from Tight), kept lower-confidence rest hints in `Find missed measures`, and added a one-click empty-state fallback button when `part-count-check` still shows a mismatch.

**Head-to-head browser replay across all 6 unseen parts (old baseline → promoted presence models + fixes 1–3):**

| Unseen part (width) | Balanced cards | Auto exact rests | Wrong auto (unflagged) | Missed rests after Balanced | False auto / Bal rests | Auto-accepted skipped bars |
|---|---:|---:|---:|---:|---:|---:|
| Mahler 4 Vln I (`1012`, 2700) | `102 → 98` | `48 → 55` (+7) | `2(0) → 0(0)` | `8 → 5` | `0/1 → 0/1` | `+2` (`p7` x=1887, 2368) |
| Mahler 4 Vln II (`1011`, 2700) | `90 → 88` | `62 → 67` (+5) | `1(0) → 1(0)` | `6 → 4` | `0/0 → 0/1` | `+2` (`pp6, 12`) |
| Sibelius 5 Vln I (`967`, 4000) | `115 → 117` | `1 → 1` | `0(0) → 0(0)` | `0 → 0` | `0/0 → 0/0` | `+2` |
| Schumann 3 Bass (`991`, 2700) | `10 → 10` | `6 → 6` | `0(0) → 0(0)` | `0 → 0` | `0/0 → 0/0` | `+1` (`p8`) |
| Prior holdout `156` (`888`, 2000) | `68 → 68` | `47 → 48` (+1) | `1(1) → 0(0)` | `2 → 2` | `0/0 → 0/0` | `+1` |
| Prior holdout `309` (`894`, 2000) | `51 → 48` | `71 → 73` (+2) | `0(0) → 0(0)` | `0 → 0` | `0/1 → 0/0` | `+1` |
| **Total (6 parts)** | **`436 → 429` (-7)** | **`235 → 250` (+15)** | **`4(1) → 1(0)`** | **`16 → 11` (-31%)** | **`0/2 → 0/2`** | **`+9`** |

`node --test tests/edit-mode-*.test.cjs` passed 254/254 tests (including new regression tests for gap-filling rescue, Balanced surfacing, and word-clutter rejection).
