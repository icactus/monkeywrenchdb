"""Offline entry point retained for run_preset_to_log and its preview format."""

import librosa
import numpy as np

if __package__:
    from .multi_ref_dtw import AudioSync, build_backward_mapper, load_cached_crop, stack_features
else:
    from multi_ref_dtw import AudioSync, build_backward_mapper, load_cached_crop, stack_features


def expected_dt_rec2(dt_rec1, global_median_ratio):
    return dt_rec1 * global_median_ratio


def build_timestamp_match_audit(mapped_results, ground_truth, exclude_final=True):
    """Compare by playback position, since repeats can share measure IDs."""
    mapped = [r.get("mix", i) for i, r in enumerate(mapped_results)]
    truth = [r.get("mix", i) for i, r in enumerate(ground_truth)]
    count = max(0, min(len(mapped), len(truth)) - int(exclude_final))
    return {
        "comparison_count": count,
        "excluded_mapped_indices": list(range(count, len(mapped))),
        "excluded_ground_truth_indices": list(range(count, len(truth))),
        "mapped_only_mix_ids": sorted(set(mapped) - set(truth)),
        "ground_truth_only_mix_ids": sorted(set(truth) - set(mapped)),
        "mapped_tail_ids": mapped[-5:],
        "ground_truth_tail_ids": truth[-5:],
    }


def _evaluate(rows, truth, offset, truth_offset):
    count = build_timestamp_match_audit(rows, truth)["comparison_count"]
    if not count:
        return {}
    errors = np.array([r["t"] + offset - float(t["t"]) - truth_offset
                       for r, t in zip(rows[:count], truth[:count])])
    absolute = np.abs(errors)
    return {
        "compared_count": count,
        "mae": float(absolute.mean()),
        "rmse": float(np.sqrt(np.mean(errors ** 2))),
        "p95_abs_error": float(np.percentile(absolute, 95)),
        "max_abs_error": float(absolute.max()),
        "max_abs_error_index": int(absolute.argmax()),
    }


def _mfcc(y, syncer):
    # Drop the energy coefficient to compare timbre across different recordings.
    mfcc = librosa.feature.mfcc(y=y, sr=syncer.sr, hop_length=syncer.hop_length)[1:]
    mfcc = librosa.util.normalize(mfcc, axis=0)
    delta = librosa.feature.delta(mfcc, mode="interp" if mfcc.shape[1] >= 9 else "nearest")
    features = np.vstack([mfcc, librosa.util.normalize(delta, axis=0)])
    return stack_features(features.T, 15, "causal")


def run_pipeline_custom(url1, url2, offset1, end1, offset2, end2, timestamps_list,
                        max_duration=None, timestamps_list_rec2=None,
                        rec1_timestamps_offset=0.0, rec2_timestamps_offset=0.0,
                        stream_file=None, feature_mode="chroma_onset10", hop_length=2048,
                        feature_stack=9, feature_stack_layout="centered",
                        mapping_mode="fractional_strict_plateau", compare_legacy_mapping=False,
                        dtw_backend="c", dtw_window_sec=30.0, dtw_max_workspace_bytes=512 * 1024**2):
    syncer = AudioSync(hop_length=hop_length, dtw_backend=dtw_backend,
                       dtw_window_sec=dtw_window_sec, dtw_max_workspace_bytes=dtw_max_workspace_bytes)
    y1, h1 = load_cached_crop(syncer, url1, offset1, end1, max_duration)
    y2, h2 = load_cached_crop(syncer, url2, offset2, end2, max_duration)
    rows = [{"mix": row.get("mix", i), "t": float(row["t"]) + rec1_timestamps_offset}
            for i, row in enumerate(timestamps_list)]
    if max_duration is not None:
        rows = [row for row in rows if row["t"] < offset1 + max_duration]

    def features(y, harmonic):
        return syncer.extract_features(y, hop_length, y_harmonic=harmonic, n_stack=feature_stack,
                                       feature_mode=feature_mode, stack_layout=feature_stack_layout)

    f1, f2 = features(y1, h1), features(y2, h2)
    forward = syncer.run_hybrid_sync(f1, f2)
    backward = build_backward_mapper(syncer.run_hybrid_sync(f2, f1))
    mapped = syncer.map_timestamps(forward, rows, f1, f2, backward, offset1, mapping_mode=mapping_mode)
    legacy = []
    if compare_legacy_mapping:
        legacy = syncer.map_timestamps(forward, rows, f1, f2, backward, offset1, mapping_mode="legacy")
    del f1, f2, forward

    # Keep the independent timbre and reverse-time checks used by preview fix lists.
    mfcc = build_backward_mapper(syncer.run_hybrid_sync(_mfcc(y1, syncer), _mfcc(y2, syncer)))
    reverse = build_backward_mapper(syncer.run_hybrid_sync(features(y1[::-1], h1[::-1]),
                                                          features(y2[::-1], h2[::-1])))
    step = syncer.frame_time
    for source, item in zip(rows, mapped):
        t = max(0, source["t"] - offset1)
        mfcc_t = float(mfcc(int(t / step))) * step
        reverse_frame = max(0, int((len(y1) / syncer.sr - t) / step))
        reverse_t = len(y2) / syncer.sr - float(reverse(reverse_frame)) * step
        item["rt_error"] = abs(t - float(backward(item["t"] / step)) * step)
        item["cross_feature_disagree"] = abs(item["t"] - mfcc_t)
        item["reverse_disagree"] = abs(item["t"] - reverse_t)
        error = max(item["cross_feature_disagree"], item["reverse_disagree"])
        item["confidence"] = "LOW" if error > 1.2 else "MEDIUM" if error > 0.6 else "HIGH"

    first = mapped[0]["t"] if mapped else 0.0
    truth = timestamps_list_rec2 or []
    summary = _evaluate(mapped, truth, offset2, rec2_timestamps_offset)
    print(f"DTW {dtw_backend}, {len(mapped)} markers, evaluation {summary}", file=stream_file)
    return {
        "final_results": mapped,
        "zero_based_results": [dict(row, t=round(row["t"] - first, 6)) for row in mapped],
        "first_mapped_t": first,
        "total_offset_rec2": offset2 + first,
        "evaluation_summary": summary,
        "legacy_evaluation_summary": _evaluate(legacy, truth, offset2, rec2_timestamps_offset),
        "legacy_results": legacy,
        "mapping_comparison": [{"index": row["index"], "delta_sec": row["t"] - other["t"]}
                               for row, other in zip(mapped, legacy)],
    }
