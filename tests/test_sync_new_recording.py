"""Unit tests for generalized multi-ref repeat-aware sync pipeline."""
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

from sync_new_recording import (
    _convex_band_min_clearance,
    _map_convex_path_times,
    analyze_nonmusic_audio,
    build_movement_mix_ranges,
    build_nref_timelines_and_template,
    build_review_regions,
    detect_outer_music_bounds,
    detect_reference_movement_breaks,
    detect_target_movement_blocks,
    ensure_recording_features,
    filter_reference_recordings,
    huber_fuse_many,
    slice_bundle_features,
    slice_ref_block,
    synthesize_no_repeat_variant,
    synthesize_no_repeat_variants,
    synthesize_second_half_repeat,
)


def _make_synthetic_music_with_applause(sr=22050):
    """Build 5s silence + 12s tonal chord + 10s loud broadband applause."""
    rng = np.random.default_rng(42)
    t_sil = np.zeros(int(5.0 * sr), dtype=np.float32)
    t = np.arange(int(12.0 * sr), dtype=np.float32) / sr
    # Rich tonal chord (B-flat major triad with harmonics)
    music = (
        0.35 * np.sin(2 * np.pi * 233.08 * t)
        + 0.25 * np.sin(2 * np.pi * 293.66 * t)
        + 0.25 * np.sin(2 * np.pi * 349.23 * t)
        + 0.15 * np.sin(2 * np.pi * 466.16 * t)
    ).astype(np.float32)
    # Loud broadband noise simulating roaring concert applause (same RMS as music!)
    applause = (0.35 * rng.standard_normal(int(10.0 * sr))).astype(np.float32)
    return np.concatenate([t_sil, music, applause])


def test_blind_applause_and_silence_trim():
    y = _make_synthetic_music_with_applause()
    an = analyze_nonmusic_audio(y, sr=22050, hop=2048)
    s, e = detect_outer_music_bounds(an)
    # Music truly spans 5.0s .. 17.0s (followed by 10s of LOUD broadband applause!)
    assert 4.0 <= s <= 6.0, f"Expected start near 5s, got {s:.2f}s"
    assert 16.0 <= e <= 18.0, f"Expected loud applause trimmed near 17s, got {e:.2f}s"


def test_sentinel_9999_ignored_during_reference_slicing():
    sr = 22050
    y = np.zeros(int(30.0 * sr), dtype=np.float32)
    rows = [{"mix": i, "t": float(i * 1.0)} for i in range(20)]
    rows.append({"mix": 20, "t": 9999.0})  # YubSync end sentinel!
    rec = {"recording_id": 1, "offset": 2.0, "rows": rows}
    blk = {"name": "M1", "mix_start": 0, "mix_end": 20, "is_final_block": True}

    y_seg, rel_rows, start_sec = slice_ref_block(rec, y, blk, pad_pre=0.5, final_decay_sec=3.5)
    # Should exclude mix 20 (9999 sentinel) and crop cleanly around 2.0 + 19.0 + 3.5 = 24.5s
    assert len(rel_rows) == 20
    assert rel_rows[-1]["mix"] == 19
    assert 22.0 <= len(y_seg) / sr <= 24.5


def test_auto_movement_breaks_and_attacca_merge():
    # Two refs with a clear 14s movement break between mix 49 and 50
    def make_ref(rid, gap1, gap2):
        rows = []
        t = 0.0
        for m in range(120):
            rows.append({"mix": m, "t": t})
            if m == 49:
                t += gap1
            elif m == 89:
                t += gap2
            else:
                t += 1.0
        rows.append({"mix": 120, "t": 9999.0})
        return {"recording_id": rid, "offset": 1.0, "rows": rows}

    r1 = make_ref(1, 14.0, 12.0)
    r2 = make_ref(2, 10.0, 9.0)
    breaks = detect_reference_movement_breaks([r1, r2])
    assert breaks == [(49, 50), (89, 90)]

    ranges = build_movement_mix_ranges([r1, r2], breaks)
    assert ranges == [("M1", 0, 49), ("M2", 50, 89), ("M3", 90, 120)]

    # Simulate target where break 1 has a 5s silence, but break 2 is TRUE ATTACCA (no silence!)
    hop = 2048
    sr = 22050
    dur = 130.0
    n_f = int(dur * sr / hop)
    nm = np.zeros(n_f, dtype=bool)
    # Break 1 near ~43% of 130s ≈ 56s: 5s silence at 53..58s
    nm[int(53 * sr / hop):int(58 * sr / hop)] = True
    rel_db = np.where(nm, -60.0, -10.0)
    an = {
        "nonmusic": nm, "rel_db": rel_db, "hop": hop, "sr": sr, "duration": dur,
    }
    blocks = detect_target_movement_blocks(an, [r1, r2], ranges)
    # Break 1 splits M1 from M2; break 2 (attacca) merges M2+M3 cleanly!
    assert len(blocks) == 2
    assert blocks[0]["name"] == "M1" and blocks[0]["mix_end"] == 49
    assert blocks[1]["name"] == "M2+M3" and blocks[1]["mix_start"] == 50 and blocks[1]["mix_end"] == 120


def test_huber_fuse_many_rejects_single_outlier():
    # 3 references + 1 template: ref 0 jumps +1.5s off at bar 2, others agree near 10.0s
    preds = np.array([
        [1.0, 5.0, 11.5, 15.0],
        [1.02, 4.98, 10.01, 15.02],
        [0.98, 5.02, 9.99, 14.98],
        [1.00, 5.00, 10.00, 15.00],
    ])
    fused = huber_fuse_many(preds, delta=0.12)
    # At bar 2, outlier 11.5 should be strongly rejected (< 50ms pull!)
    assert abs(fused[2] - 10.0) < 0.05


def test_repeat_synthesis_and_nref_template_bridging():
    # Winner has repeat: 0,1,2,3(1st ending),1,2,4; other skips repeat: 0,1,2,4
    w_rows = [{"mix": m, "t": float(i)} for i, m in enumerate([0, 1, 2, 3, 1, 2, 4])]
    o_rows = [{"mix": m, "t": float(i)} for i, m in enumerate([0, 1, 2, 4])]
    fr = 22050 / 1024
    w_base = np.ones((int(9 * fr), 13), dtype=np.float64)
    o_base = np.full((int(6 * fr), 13), 2.0, dtype=np.float64)

    nr = synthesize_no_repeat_variant(w_base, w_rows)
    assert nr is not None
    assert [r["mix"] for r in nr[1]] == [0, 1, 2, 4]

    matched_b, matched_r, has_ref, canon_b, canon_r = build_nref_timelines_and_template(
        w_base, w_rows, [w_base, o_base], [w_rows, o_rows], renormalize_chroma=True
    )
    assert len(canon_r) == 7
    assert has_ref.shape == (2, 7)
    # Other ref played every bar EXCEPT index 3 (mix 3, the skipped 1st ending)
    assert has_ref[1].tolist() == [True, True, True, False, True, True, True]


def test_filter_excludes_dtw_generated_references():
    recs = {
        468: {"recording_id": 468, "youtube_id": "-pmpyUOcTgQ", "sync_source": "manual"},
        469: {"recording_id": 469, "youtube_id": "vJ1kI5IeJmg", "sync_source": "manual"},
        685: {"recording_id": 685, "youtube_id": "xJ_C4nUDbWA", "sync_source": "dtw"},
    }
    eligible, skipped = filter_reference_recordings(recs, "newTargetId1")
    assert [r["recording_id"] for r in eligible] == [468, 469]
    assert skipped == [685]

    # Explicit --refs naming a DTW recording should raise unless include_dtw=True
    try:
        filter_reference_recordings(recs, "newTargetId1", explicit_ref_ids=[468, 685])
        assert False, "Expected ValueError when explicitly selecting a DTW recording"
    except ValueError:
        pass

    eligible_override, skipped_override = filter_reference_recordings(
        recs, "newTargetId1", explicit_ref_ids=[468, 685], include_dtw=True
    )
    assert [r["recording_id"] for r in eligible_override] == [468, 469, 685]
    assert skipped_override == []


def test_compact_feature_cache_removes_wav_and_hits_cache(tmp_path):
    import hashlib
    import soundfile as sf

    yid = "TestVid1234"
    aid = hashlib.md5(f"https://www.youtube.com/watch?v={yid}".encode()).hexdigest()[:10]
    audio_dir = tmp_path / "audio"
    feat_dir = tmp_path / "features"
    audio_dir.mkdir()

    y = _make_synthetic_music_with_applause()
    wav_path = audio_dir / f"{aid}.wav"
    webm_path = audio_dir / f"{aid}.webm"
    sf.write(str(wav_path), y, 22050)
    webm_path.write_bytes(b"dummy")

    bundle, fpath, hit1 = ensure_recording_features(
        yid, cache_dir=feat_dir, audio_cache_dir=audio_dir, remove_source_audio=True
    )
    assert hit1 is False
    assert fpath.exists() and fpath.stat().st_size > 0
    # Source WAV and compressed audio MUST be deleted once .npz is saved!
    assert not wav_path.exists()
    assert not webm_path.exists()
    # Second call MUST hit compact .npz cache with zero audio files present!
    bundle2, fpath2, hit2 = ensure_recording_features(
        yid, cache_dir=feat_dir, audio_cache_dir=audio_dir, remove_source_audio=True
    )
    assert hit2 is True and fpath2 == fpath
    base, mfcc, actual_start = slice_bundle_features(bundle2, 5.0, 17.0)
    assert base.shape[1] == 13 and mfcc.shape[1] == 38
    assert abs(actual_start - 5.0) < 0.05


def test_outer_bounds_trims_intro_and_outro_channel_bumpers():
    """Short YouTube intro/outro channel jingles separated by >=6s applause must be trimmed."""
    sr = 22050
    hop = 2048
    dur = 200.0
    n = int(round(dur * sr / hop))
    nm = np.zeros(n, dtype=bool)
    f = lambda sec: int(round(sec * sr / hop))
    # 0..4s intro jingle, 4..20s entrance applause, 20..165s symphony, 165..197s ending applause, 197..200s outro logo
    nm[f(4.0):f(20.0)] = True
    nm[f(165.0):f(197.0)] = True
    s, e = detect_outer_music_bounds({"nonmusic": nm, "hop": hop, "sr": sr, "duration": dur})
    assert 19.0 <= s <= 21.0, f"Expected sym_start ~20s after intro jingle+applause, got {s:.2f}s"
    assert 164.0 <= e <= 166.0, f"Expected sym_end ~165s before outro applause+logo, got {e:.2f}s"


def test_da_capo_menuetto_to_finale_movement_break():
    """Menuetto (0..39) -> Trio (40..59) -> Da Capo (0..39) -> Finale (60..119) must split cleanly."""
    def _make_ref(gap_sec):
        rows = []
        t = 0.0
        for m in range(0, 40):
            rows.append({"mix": m, "t": t}); t += 1.0
        for m in range(40, 60):
            rows.append({"mix": m, "t": t}); t += 1.0
        for m in range(0, 40):
            rows.append({"mix": m, "t": t}); t += 1.0
        t += gap_sec  # break at 39 -> 60 (da capo end -> finale start)
        for m in range(60, 120):
            rows.append({"mix": m, "t": t}); t += 1.0
        rows.append({"mix": 120, "t": 9999.0})
        return {"rows": rows}

    recs = [_make_ref(7.0), _make_ref(6.5)]
    breaks = detect_reference_movement_breaks(recs)
    assert breaks == [(39, 60)], f"Expected da capo break [(39, 60)], got {breaks}"
    ranges = build_movement_mix_ranges(recs, breaks)
    # M1 must cover 0..59 (Menuetto + Trio + Da Capo), M2 covers 60..120
    assert ranges == [("M1", 0, 59), ("M2", 60, 120)], f"Unexpected ranges: {ranges}"


def test_binary_partial_repeat_and_second_half_sonata_repeat_synthesis():
    fr = 22050 / 1024
    # Binary |: 0..3 :||: 4..9 :|
    bin_mixes = [0, 1, 2, 3, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 4, 5, 6, 7, 8, 9]
    bin_rows = [{"mix": m, "t": float(i)} for i, m in enumerate(bin_mixes)]
    bin_base = np.ones((int((len(bin_mixes) + 2) * fr), 13), dtype=np.float64)
    variants = {lbl: [r["mix"] for r in rows] for lbl, _, rows in synthesize_no_repeat_variants(bin_base, bin_rows)}
    assert "synthesized_skip_r2" in variants
    # Taking 1st repeat (0..3 x2) and skipping 2nd repeat (4..9 x1)
    assert variants["synthesized_skip_r2"] == [0, 1, 2, 3, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9]
    assert variants["synthesized_skip_all"] == list(range(10))

    # Sonata with exposition repeat only: Expo (0..19) x2 + SecondHalf (20..39)
    son_mixes = list(range(20)) + list(range(20)) + list(range(20, 40))
    son_rows = [{"mix": m, "t": float(i)} for i, m in enumerate(son_mixes)]
    son_base = np.ones((int((len(son_mixes) + 2) * fr), 13), dtype=np.float64)
    sh = synthesize_second_half_repeat(son_base, son_rows)
    assert sh is not None
    lbl, _, sh_rows = sh
    assert lbl == "synthesized_add_2nd_half"
    assert [r["mix"] for r in sh_rows] == list(range(20)) + list(range(20)) + list(range(20, 40)) + list(range(20, 40))


def test_build_review_regions_uses_fused_mad_and_groups_nearby_bars():
    records = [{"mix": i, "abs_t": float(i), "fused_mad": 0.05, "ref_disagree": 0.10} for i in range(45)]
    # Single outlier among 4 refs (ref_disagree=0.35, but fused_mad=0.04) must NOT trigger
    records[5]["ref_disagree"] = 0.35
    records[5]["fused_mad"] = 0.04
    # Genuine cluster around detix 12..15 (fused_mad >= 0.25, one >= 0.45 -> LOW)
    records[12]["fused_mad"] = 0.30
    records[12]["ref_disagree"] = 0.60
    records[15]["fused_mad"] = 0.55
    records[15]["ref_disagree"] = 1.10
    # Isolated single-bar ref_disagree at detix 30 must be suppressed by default (Option B)
    records[30]["fused_mad"] = 0.52
    records[30]["ref_disagree"] = 1.04
    # Multi-bar MEDIUM region at detix 39..41 must still be kept
    records[39]["fused_mad"] = 0.28
    records[39]["ref_disagree"] = 0.56
    records[41]["fused_mad"] = 0.31
    records[41]["ref_disagree"] = 0.62

    regions = build_review_regions(records, offset_sec=0.0)
    assert len(regions) == 2
    assert regions[0]["detix"] == 12 and regions[0]["region_end_detix"] == 15
    assert regions[0]["confidence"] == "LOW" and regions[0]["fused_mad"] == 0.55
    assert regions[1]["detix"] == 39 and regions[1]["region_end_detix"] == 41
    assert regions[1]["confidence"] == "MEDIUM"

    # Opt-in flag keeps isolated single-bar ref_disagree when explicitly requested
    all_regions = build_review_regions(records, offset_sec=0.0, drop_single_bar_ref_disagree=False)
    assert len(all_regions) == 3 and all_regions[1]["detix"] == 30


def test_isolated_mfcc_warnings_survive_reference_only_filter():
    records = [{"mix": i, "abs_t": float(i), "ref_dt": 1.0} for i in range(40)]
    records[5]["cross_feature_disagree"] = 1.5
    records[15]["cross_feature_disagree"] = 0.8
    records[25].update(fused_mad=0.3, cross_feature_disagree=0.6)
    records[35].update(fused_mad=0.5, cross_feature_disagree=0.1)
    regions = build_review_regions(records, 0.0)
    assert [(r["detix"], r["confidence"], r["reason"]) for r in regions] == [
        (5, "LOW", "cross_feature_disagree"),
        (15, "MEDIUM", "cross_feature_disagree"),
        (25, "LOW", "cross_feature_disagree+ref_disagree"),
    ]


def test_build_review_regions_catches_shared_bar_duration_spike_but_ignores_real_fermata():
    # Steady 1.0s/bar references, target 1.05s/bar everywhere EXCEPT:
    # - detix 10: real fermata (both ref_dt=2.5s and target=2.6s) -> must NOT flag!
    # - detix 25: shared DTW glitch (ref_dt=1.0s, target=1.75s, fused_mad=0.05) -> MUST flag!
    records = []
    t = 0.0
    for i in range(40):
        ref_dt = 2.5 if i == 10 else 1.0
        tgt_dt = 2.6 if i == 10 else (1.75 if i == 25 else 1.05)
        records.append({
            "block": "M1", "mix": i, "abs_t": t, "ref_dt": ref_dt,
            "fused_mad": 0.05, "ref_disagree": 0.10,
        })
        t += tgt_dt

    regions = build_review_regions(records, offset_sec=0.0)
    assert len(regions) == 1, f"Expected only detix 25 flagged, got {regions}"
    assert regions[0]["detix"] == 25
    assert regions[0]["reason"] == "bar_duration"
    assert regions[0]["confidence"] == "LOW"


def test_detect_reference_movement_breaks_rejects_musical_cadenza_when_bundles_provided():
    # Two long gaps in timestamps:
    # - mix 29->30: 14s solo cadenza (continuous music -> nonmusic=False) -> must be REJECTED
    # - mix 69->70: 8s inter-movement silence (nonmusic=True for 6s) -> must be ACCEPTED
    rows = []
    t = 0.0
    for m in range(100):
        rows.append({"mix": m, "t": t})
        if m == 29:
            t += 14.0
        elif m == 69:
            t += 8.0
        else:
            t += 1.0
    rows.append({"mix": 100, "t": t + 60.0})

    sr, hop_nm = 22050, 2048
    n_frames = int((t + 10.0) * sr / hop_nm) + 10
    nm = np.zeros(n_frames, dtype=bool)
    # Mark silence only inside the true movement break (mix 69..70: t=82..90s)
    t_brk0 = rows[69]["t"]
    t_brk1 = rows[70]["t"]
    nm[int((t_brk0 + 1.0) * sr / hop_nm) : int((t_brk1 - 1.0) * sr / hop_nm)] = True

    bundle = {
        "sr": sr,
        "hop_nm": hop_nm,
        "duration_sec": t + 10.0,
        "nm_nonmusic": nm,
        "nm_rel_db": np.where(nm, -50.0, -5.0).astype(np.float32),
    }
    r1 = {"recording_id": 1, "youtube_id": "refA", "offset": 0.0, "rows": rows}
    r2 = {"recording_id": 2, "youtube_id": "refB", "offset": 0.0, "rows": rows}

    # Without bundles, timestamp heuristic sees both 29->30 and 69->70
    assert detect_reference_movement_breaks([r1, r2]) == [(29, 30), (69, 70)]
    # With audio bundles, the musical cadenza at 29->30 is rejected and only 69->70 remains!
    assert detect_reference_movement_breaks([r1, r2], ref_bundles={"refA": bundle, "refB": bundle}) == [(69, 70)]


def test_slice_bundle_features_dlnco_mfcc_and_hop2048():
    rng = np.random.default_rng(7)
    n_frames = 400
    bundle = {
        "sr": 22050,
        "hop": 1024,
        "hop_nm": 2048,
        "duration_sec": n_frames * 1024 / 22050,
        "chroma": rng.uniform(0.05, 1.0, size=(n_frames, 12)).astype(np.float32),
        "onset_raw": rng.uniform(0.0, 5.0, size=(n_frames,)).astype(np.float32),
        "mfcc": rng.normal(size=(n_frames, 38)).astype(np.float32),
    }
    for target_hop in (1024, 2048):
        base, mfcc, actual_start = slice_bundle_features(
            bundle, 1.0, 15.0, target_hop=target_hop, feature_mode="dlnco_mfcc"
        )
        assert base.shape[1] == 37
        assert mfcc.shape[1] == 38
        assert np.isfinite(base).all()
        assert abs(actual_start - 1.0) < 0.1
        # First 12 dims are L2-normalized chroma
        norms = np.linalg.norm(base[:, :12], axis=1)
        np.testing.assert_allclose(norms, np.ones_like(norms), atol=1e-6)


def test_silent_windows_do_not_propagate_nan_to_dlnco_features():
    rng = np.random.default_rng(0)
    chroma = rng.random((600, 12), dtype=np.float32)
    chroma[250:400] = 0.0
    bundle = dict(sr=22050, hop=1024, chroma=chroma, mfcc=rng.random((600, 38)),
                  onset_raw=rng.random(600))
    for hop in (1024, 2048):
        with np.errstate(invalid="raise"):
            base, _, _ = slice_bundle_features(bundle, 0, 27, target_hop=hop, feature_mode="dlnco_mfcc")
        assert np.isfinite(base).all()


def test_long_intermission_before_short_finale_is_not_a_promo():
    for end in (575, 595):
        nm = np.zeros(600, dtype=bool)
        nm[530:555] = True
        nm[end:] = True
        analysis = dict(hop=1, sr=1, duration=600, nonmusic=nm, rel_db=np.where(nm, -60.0, -10.0))
        rows = [{"mix": i, "t": t} for i, t in enumerate([0, 528, 555, end - 3, 9999])]
        ranges = [("M1", 0, 1), ("M2", 2, 4)]
        blocks = detect_target_movement_blocks(analysis, [{"rows": rows}], ranges)
        assert [(b["sound_start"], b["sound_end"]) for b in blocks] == [(0, 530), (555, end)]


def test_outer_bounds_trims_trailing_promo_and_ignores_tiny_end_silence():
    """Long >=20s applause followed by <=60s outro promo + tiny 0.5s end silence must still trim."""
    sr, hop, dur = 22050, 2048, 600.0
    n = int(round(dur * sr / hop))
    nm = np.zeros(n, dtype=bool)
    f = lambda sec: int(round(sec * sr / hop))
    # 0..530s symphony, 530..565s applause (35s), 565..599.4s promo (34.4s), 599.4..600.0s tiny silence (0.6s)
    nm[f(530.0):f(565.0)] = True
    nm[f(599.4):] = True
    s, e = detect_outer_music_bounds({"nonmusic": nm, "hop": hop, "sr": sr, "duration": dur})
    assert s == 0.0
    assert 529.0 <= e <= 531.0, f"Expected trim before 35s applause+promo at ~530s, got {e:.2f}s"
    # A long reference finale is incompatible with a 35s tail.
    _, e = detect_outer_music_bounds(
        {"nonmusic": nm, "hop": hop, "sr": sr, "duration": dur}, final_movement_fraction=0.4
    )
    assert 529.0 <= e <= 531.0


def test_convex_path_mapping_and_clearance():
    # Exact 1.5x linear warp from n=100 to m=150
    path = np.column_stack([np.arange(100), np.round(np.linspace(0, 149, 100)).astype(int)])
    rows = [{"mix": 1, "t": 0.0}, {"mix": 2, "t": 2.0}, {"mix": 3, "t": 4.0}]
    preds = _map_convex_path_times(path, rows, sr=22050, hop=2048)
    assert abs(preds[0] - 0.0) < 0.01
    assert abs(preds[1] - 3.0) < 0.1
    assert abs(preds[2] - 6.0) < 0.1
    clr = _convex_band_min_clearance(path, 100, 150, window=20)
    assert clr is not None and clr >= 19


def test_detect_reference_movement_breaks_audio_confirmed_baroque_suite_and_rejects_short_pause():
    # Slow 4s/bar suite: 0..24 (M1), 25..40 (16-bar Sarabande M2), 41..65 (M3).
    # - 24->25: 7.5s gap (ratio 1.875x < 4.0) with 2.8s continuous silence -> ACCEPTED
    # - 40->41: 7.2s gap (16 bars later, < 30 bars) with 2.6s continuous silence -> ACCEPTED
    # - 52->53: 6.5s intra-movement fermata with only 1.3s silence (< 2.2s peak) -> REJECTED
    rows = []
    t = 0.0
    for m in range(66):
        rows.append({"mix": m, "t": t})
        if m == 24:
            t += 7.5
        elif m == 40:
            t += 7.2
        elif m == 52:
            t += 6.5
        else:
            t += 4.0
    rows.append({"mix": 66, "t": t + 30.0})

    sr, hop_nm = 22050, 2048
    n_frames = int((t + 10.0) * sr / hop_nm) + 10
    nm = np.zeros(n_frames, dtype=bool)
    for m_idx, sil_sec in ((24, 2.8), (40, 2.6), (52, 1.3)):
        t_mid = rows[m_idx]["t"] + 2.0
        nm[int(t_mid * sr / hop_nm) : int((t_mid + sil_sec) * sr / hop_nm)] = True

    bundle = {
        "sr": sr,
        "hop_nm": hop_nm,
        "duration_sec": t + 10.0,
        "nm_nonmusic": nm,
        "nm_rel_db": np.where(nm, -50.0, -5.0).astype(np.float32),
    }
    r1 = {"recording_id": 1, "youtube_id": "refA", "offset": 0.0, "rows": rows}
    r2 = {"recording_id": 2, "youtube_id": "refB", "offset": 0.0, "rows": rows}

    breaks = detect_reference_movement_breaks([r1, r2], ref_bundles={"refA": bundle, "refB": bundle})
    assert breaks == [(24, 25), (40, 41)], f"Expected [(24, 25), (40, 41)], got {breaks}"








def test_movement_starts_use_expanded_indices_and_ignore_opening(tmp_path, monkeypatch):
    import sync_new_recording as sync
    monkeypatch.setattr(sync, "ROOT", tmp_path)
    assert sync.score_movement_starts({}) == []
    assert sync.score_movement_starts({"marks": {"movementStarts": [0, 6, 2, 6]}}) == [2, 6]
    (tmp_path / "score.json").write_text(
        '[1000,{"partJumps":{"jumps":[{"jmp":2,"dst":0}],"movementStarts":[0,4],"movementMixes":[0,7]}}]'
    )
    assert sync.score_movement_starts({"metric_url": "score.json"}) == [7]


def test_marked_start_uses_first_pass_and_requires_consensus(monkeypatch):
    import sync_new_recording as sync
    bundle = dict(chroma=np.ones((800,12), np.float32), hop=1, sr=8)
    refs = [dict(youtube_id=k,offset=0,rows=[
        dict(mix=0,t=0),dict(mix=1,t=40),dict(mix=1,t=75),dict(mix=2,t=99)
    ]) for k in ('a','b')]
    path = np.column_stack([np.arange(80),np.arange(80)])
    monkeypatch.setattr(sync,'rust_warping_path_f32',lambda *a,**k:(path,{}))
    assert sync.project_movement_starts([],refs,{},bundle) == {}
    assert sync.project_movement_starts([1],refs,dict(a=bundle,b=bundle),bundle) == {1:40}
    refs[1]['rows'][1]['t'] = 52
    assert sync.project_movement_starts([1],refs,dict(a=bundle,b=bundle),bundle) == {}


def test_marked_start_uses_only_a_local_pause_and_keeps_attacca_together():
    nm = np.zeros(1800, dtype=bool)
    nm[490:500] = True
    nm[750:860] = True
    analysis = dict(sr=10, hop=1, duration=180, nonmusic=nm, rel_db=np.where(nm,-60,0))
    refs = [dict(rows=[dict(mix=i,t=i) for i in range(181)])]
    ranges = [('M1',0,79),('M2',80,119),('M3',120,180)]
    blocks = detect_target_movement_blocks(analysis, refs, ranges, marked_times={80:51.,120:125.})
    assert len(blocks) == 2
    assert blocks[1]['sound_start'] == 50
    assert blocks[1]['mix_end'] == 180
