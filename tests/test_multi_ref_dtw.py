"""Offline benchmark regression tests using only synthetic input."""
import numpy as np
import pytest
import soundfile as sf

from scripts import multi_ref_dtw as benchmark
from scripts.rust_dtw import library_path


def test_precomputed_paths_preserve_fractional_times_pauses_and_repeats():
    path = [(i, i) for i in range(4)] + [(4, j) for j in range(4, 9)] + [(5, 9)]
    rows = [{"t": t, "mix": mix} for t, mix in [(0.5, 1), (4, 2), (5, 1)]]
    result = benchmark.align_pair_features(
        np.ones((6, 2)), np.ones((10, 2)), rows, sr=10, hop_length=10,
        fwd_result=(path, {}), bwd_result=([(j, i) for i, j in path], {}),
    )
    np.testing.assert_allclose(result["preds"], [0.5, 8.0, 9.0])
    assert [row["mix"] for row in result["mapped"]] == [1, 2, 1]
    assert result["mapped"][1]["mapping_policy"] == "strict_right_edge"


@pytest.fixture
def noise_cache(tmp_path, monkeypatch):
    monkeypatch.setattr(benchmark, "ROOT", tmp_path)
    cache = tmp_path / "audio_cache"
    cache.mkdir()
    samples = np.random.default_rng(10).normal(0, 0.1, 22050 * 4)
    for rid in (1, 2, 3):
        sf.write(benchmark.cache_wav_path(str(rid))[0], samples, 22050)
    return tmp_path


@pytest.mark.skipif(not library_path().is_file(), reason="Build the packed Rust DTW library first")
def test_three_fold_benchmark_from_cached_wavs(noise_cache, monkeypatch):
    rows = [{"mix": i, "t": i / 4} for i in range(9)]
    recs = {i: {"youtube_id": str(i), "rows": rows, "offset": 0, "conductor": ""}
            for i in (1, 2, 3)}
    piece = {"piece_name": "Noise", "composer_last": "Test"}
    monkeypatch.setattr(benchmark, "load_piece_recordings", lambda *args: (piece, recs))
    folds = benchmark.run_leave_one_out_benchmark(1, [1, 2, 3], n_stack=3)
    assert [fold["target"] for fold in folds] == [1, 2, 3]
    for fold in folds:
        assert len(fold["scores"]) == 9
        assert fold["scores"]["single_r1"]["mae_ms"] < 1e-6
        assert all(np.isfinite(score["mae_ms"]) for score in fold["scores"].values())


def test_preset_preview_offsets_and_verification(noise_cache, monkeypatch):
    from scripts.run_full_pipeline_web import run_pipeline_custom

    monkeypatch.chdir(noise_cache)
    rows = [{"mix": 1, "t": 0.25}, {"mix": 2, "t": 1.25}, {"mix": 1, "t": 2.25}]
    result = run_pipeline_custom(
        "https://www.youtube.com/watch?v=1", "https://www.youtube.com/watch?v=2",
        0.125, None, 0.125, None, rows, timestamps_list_rec2=rows, compare_legacy_mapping=True,
    )
    assert result["total_offset_rec2"] == pytest.approx(0.25)
    assert result["evaluation_summary"]["mae"] < 1e-6
    assert result["legacy_evaluation_summary"]["mae"] > 0
    assert [r["t"] for r in result["zero_based_results"]] == [0, 1, 2]
    assert all(r["confidence"] == "HIGH" for r in result["zero_based_results"])
