"""Feature extraction and path mapping for the offline DTW benchmarks."""

import librosa
import numpy as np
from scipy.interpolate import interp1d

if __package__:
    from .dtw_diagnostics import analyze_path_band, timestamp_band_clearance
else:
    from dtw_diagnostics import analyze_path_band, timestamp_band_clearance


def stack_temporal_features(features, n_stack, layout="causal"):
    """Add causal or symmetric temporal context to (dims, frames) features."""
    if n_stack <= 1:
        return features
    if layout == "causal":
        return librosa.feature.stack_memory(features, n_steps=n_stack, delay=1)
    if layout != "centered":
        raise ValueError(f"Unknown temporal stack layout: {layout}")
    if n_stack % 2 == 0:
        raise ValueError("Centered temporal stack depth must be odd")

    radius = n_stack // 2
    padded = np.pad(features, ((0, 0), (radius, radius)), mode="edge")
    frame_count = features.shape[1]
    return np.vstack([
        padded[:, radius + offset:radius + offset + frame_count]
        for offset in range(-radius, radius + 1)
    ])


def _interpolate(frames, values):
    if len(frames) == 1:
        return lambda query: np.full_like(query, values[0], dtype=float)
    return interp1d(frames, values, fill_value="extrapolate", assume_sorted=True)


def _path_bounds(path):
    """Each DTW row visits consecutive columns, so its mean equals its midpoint."""
    if not len(path):
        raise ValueError("A DTW path must contain at least one frame pair")
    source, target = np.asarray(path, dtype=np.int64).T
    starts = np.r_[0, np.flatnonzero(np.diff(source)) + 1]
    ends = np.r_[starts[1:] - 1, len(source) - 1]
    return source[starts], target[starts], target[ends]


def build_backward_mapper(bwd_path):
    frames, left, right = _path_bounds(bwd_path)
    return _interpolate(frames, (left + right) / 2)


class AudioSync:
    stack_temporal_features = staticmethod(stack_temporal_features)

    def __init__(self, sr=22050, hop_length=2048, cache_dir="audio_cache",
                 dtw_backend="c", dtw_window_sec=30.0,
                 dtw_max_workspace_bytes=512 * 1024 * 1024):
        if dtw_backend not in ("c", "rust"):
            raise ValueError(f"Unknown DTW backend: {dtw_backend}")
        if dtw_window_sec is not None and (not np.isfinite(dtw_window_sec) or dtw_window_sec <= 0):
            raise ValueError("dtw_window_sec must be positive or None for unrestricted DTW")
        if not isinstance(dtw_max_workspace_bytes, (int, np.integer)) or dtw_max_workspace_bytes < 1:
            raise ValueError("dtw_max_workspace_bytes must be a positive integer")
        self.dtw_backend = dtw_backend
        self.dtw_window_sec = dtw_window_sec
        self.dtw_max_workspace_bytes = int(dtw_max_workspace_bytes)
        self.sr = sr
        self.hop_length = hop_length
        self.cache_dir = cache_dir
        self.frame_time = hop_length / sr

    def _dtw_window_frames(self):
        return 0 if self.dtw_window_sec is None else max(1, int(self.dtw_window_sec * self.sr / self.hop_length))

    def extract_features(self, y, hop_length, y_harmonic=None, n_stack=15,
                         feature_mode="chroma_onset20", stack_layout="causal",
                         analysis_n_fft=2048, pitch_tuning=None):
        """Return stacked feature vectors, one per frame, including quiet passages."""
        if y_harmonic is None:
            y_harmonic, _ = librosa.effects.hpss(y, n_fft=analysis_n_fft)
        mode, onset, weight = feature_mode.partition("_onset")
        if mode == "cqt":
            cqt = np.abs(librosa.cqt(y=y_harmonic, sr=self.sr, hop_length=hop_length, n_bins=60))
            db = librosa.amplitude_to_db(cqt, ref=np.max)
            db -= db.min()
            pitch = db / (db.max() + 1e-8)
        elif mode in ("chroma", "chroma_delta", "full"):
            chroma = librosa.feature.chroma_cqt(y=y_harmonic, sr=self.sr, hop_length=hop_length,
                                                tuning=pitch_tuning)
            pitch = librosa.util.normalize(chroma, axis=0)
        else:
            raise ValueError(f"Unknown feature mode: {feature_mode}")

        channels = [pitch]
        if mode in ("chroma_delta", "full"):
            delta = librosa.feature.delta(pitch, mode="interp" if pitch.shape[1] >= 9 else "nearest")
            channels.append(librosa.util.normalize(delta, axis=0))
        if onset or mode == "full":
            strength = librosa.onset.onset_strength(y=y, sr=self.sr, hop_length=hop_length,
                                                     n_fft=analysis_n_fft)
            channels.append(float(weight or 5) * (strength[None, :] / (strength.max() + 1e-8)))
        if mode == "full":
            rms = librosa.feature.rms(y=y, hop_length=hop_length, frame_length=analysis_n_fft)
            channels.append(rms / (rms.max() + 1e-8))
        length = min(c.shape[1] for c in channels)
        features = np.vstack([c[:, :length] for c in channels])
        return stack_temporal_features(features, n_stack, stack_layout).T

    def run_hybrid_sync(self, f1, f2):
        a = np.ascontiguousarray(f1, dtype=np.float64)
        b = np.ascontiguousarray(f2, dtype=np.float64)
        window = self._dtw_window_frames()
        if self.dtw_backend == "rust":
            if __package__:
                from .rust_dtw import warping_path
            else:
                from rust_dtw import warping_path
            return warping_path(a, b, window=window, max_workspace_bytes=self.dtw_max_workspace_bytes)[0]

        from dtaidistance import dtw_cc, dtw_ndim
        _, matrix = dtw_ndim.warping_paths_fast(a, b, window=window, penalty=0, compact=True)
        return dtw_cc.best_path_compact(matrix, len(a), len(b), window=window, penalty=0)

    def map_timestamps(
        self,
        coarse_path,
        manual_timestamps_list,
        f1_coarse,
        f2_coarse,
        bwd_mapper=None,
        offset1=0,
        movement_pause_threshold_sec=3.0,
        movement_pause_context_sec=8.0,
        plateau_frame_tolerance=0.5,
        mapping_mode="fractional_strict_plateau",
        dtw_window_frames=None,
        dtw_band_proximity_frames=3,
    ):
        """Map by playback index, preserving repeated measure IDs and pause diagnostics."""
        if mapping_mode not in ("legacy", "fractional_strict_plateau"):
            raise ValueError(f"Unknown mapping_mode: {mapping_mode}")

        if dtw_window_frames is None:
            dtw_window_frames = self._dtw_window_frames()
        band_diagnostics = analyze_path_band(
            coarse_path,
            len(f1_coarse),
            len(f2_coarse),
            dtw_window_frames,
            self.hop_length,
            self.sr,
            proximity_frames=dtw_band_proximity_frames,
        )

        u_i, u_j_left, u_j_right = _path_bounds(coarse_path)
        u_j_mean = (u_j_left + u_j_right) / 2
        left_mapper = _interpolate(u_i, u_j_left)
        right_mapper = _interpolate(u_i, u_j_right)
        mean_mapper = _interpolate(u_i, u_j_mean)

        # Anchor on frames whose round trip is within one frame of the source.
        anchor_u_i, mapper = u_i, mean_mapper
        if bwd_mapper is not None:
            anchors = np.abs(bwd_mapper(u_j_mean) - u_i) <= 1
            if np.count_nonzero(anchors) >= 2:
                anchor_u_i = u_i[anchors]
                mapper = _interpolate(anchor_u_i, u_j_mean[anchors])

        pauses = {}
        for idx in np.flatnonzero((u_j_right - u_j_left) * self.frame_time >= movement_pause_threshold_sec):
            frame = int(u_i[idx])
            pauses[frame] = {
                "i_frame": frame, "rec1_time": frame * self.frame_time,
                "rec2_start": float(u_j_left[idx] * self.frame_time),
                "rec2_end": float(u_j_right[idx] * self.frame_time),
                "span_sec": float((u_j_right[idx] - u_j_left[idx]) * self.frame_time),
            }

        pause_blocks = []
        for pause in pauses.values():
            if (
                not pause_blocks
                or pause["i_frame"] - pause_blocks[-1]["i_end_frame"] > 2
                or pause["rec2_start"] - pause_blocks[-1]["rec2_end"] > 2.0
            ):
                pause_blocks.append({
                    "i_start_frame": pause["i_frame"],
                    "i_end_frame": pause["i_frame"],
                    "rec1_start": pause["rec1_time"],
                    "rec1_end": pause["rec1_time"],
                    "rec2_start": pause["rec2_start"],
                    "rec2_end": pause["rec2_end"],
                    "span_sec": pause["span_sec"],
                })
            else:
                block = pause_blocks[-1]
                block["i_end_frame"] = pause["i_frame"]
                block["rec1_end"] = pause["rec1_time"]
                block["rec2_start"] = min(block["rec2_start"], pause["rec2_start"])
                block["rec2_end"] = max(block["rec2_end"], pause["rec2_end"])
                block["span_sec"] = block["rec2_end"] - block["rec2_start"]

        rec1_duration_sec = max(len(f1_coarse) - 1, 0) * self.hop_length / self.sr
        rec2_duration_sec = max(len(f2_coarse) - 1, 0) * self.hop_length / self.sr
        results = []
        for i, record in enumerate(manual_timestamps_list):
            mix_num = record.get("mix", 0)
            t1_rel = max(0.0, float(record["t"]) - offset1)

            t1_frame_float = float(t1_rel * self.sr / self.hop_length)
            t1_frame_query = float(int(t1_frame_float)) if mapping_mode == "legacy" else t1_frame_float
            t1_frame_idx = max(0, min(int(round(t1_frame_float)), len(f1_coarse) - 1))
            t1_frame_fraction = float(t1_frame_float - np.floor(t1_frame_float))
            timestamp_band = timestamp_band_clearance(
                band_diagnostics,
                t1_frame_float,
                self.hop_length,
                self.sr,
                proximity_frames=dtw_band_proximity_frames,
            )

            plateau_span_frames = float(right_mapper(t1_frame_idx) - left_mapper(t1_frame_idx))
            plateau_count = int(plateau_span_frames) + 1
            t_path_left = float(left_mapper(t1_frame_query)) * self.frame_time
            t_path_right = float(right_mapper(t1_frame_query)) * self.frame_time
            t_forward = float(mean_mapper(t1_frame_query)) * self.frame_time
            t_bidirectional = float(mapper(t1_frame_query)) * self.frame_time

            exact_policy = pauses.get(t1_frame_idx)
            on_strict_plateau = (
                mapping_mode == "fractional_strict_plateau"
                and exact_policy is not None
                and abs(t1_frame_float - t1_frame_idx) <= plateau_frame_tolerance
            )
            nearest_pause = None
            pause_distance_sec = None
            if pause_blocks:
                def block_distance(block):
                    if t1_frame_idx < block["i_start_frame"]:
                        return block["i_start_frame"] - t1_frame_idx
                    if t1_frame_idx > block["i_end_frame"]:
                        return t1_frame_idx - block["i_end_frame"]
                    return 0

                nearest_pause = min(pause_blocks, key=block_distance)
                pause_distance_frames = block_distance(nearest_pause)
                pause_distance_sec = pause_distance_frames * self.hop_length / self.sr

            pause_candidate = (
                nearest_pause is not None
                and pause_distance_sec is not None
                and pause_distance_sec <= movement_pause_context_sec
            )

            if on_strict_plateau and exact_policy is not None:
                t_after_plateau = exact_policy["rec2_end"]
                mapping_policy = "strict_right_edge"
            else:
                t_after_plateau = t_bidirectional
                mapping_policy = "legacy_mean_integer" if mapping_mode == "legacy" else "fractional_bidirectional"

            anchor_adjust_sec = t_bidirectional - t_forward
            plateau_adjust_sec = t_after_plateau - t_bidirectional

            insert = int(np.searchsorted(anchor_u_i, t1_frame_idx))
            adjacent = anchor_u_i[max(0, insert - 1):insert + 1]
            nearest_anchor_frames = int(np.min(np.abs(adjacent - t1_frame_idx)))

            # Compute feature distance at mapped position (for confidence scoring)
            t2_frame_idx = max(0, min(int(round(t_after_plateau * self.sr / self.hop_length)), len(f2_coarse) - 1))

            u = f1_coarse[t1_frame_idx]
            v = f2_coarse[t2_frame_idx]
            u_norm = np.linalg.norm(u)
            v_norm = np.linalg.norm(v)

            if u_norm < 1e-8 or v_norm < 1e-8:
                feature_dist = 1.0
            else:
                cos_sim = np.dot(u, v) / (u_norm * v_norm)
                cos_sim = max(-1.0, min(1.0, cos_sim))
                feature_dist = float(1.0 - cos_sim)
            rec1_edge_sec = min(t1_rel, max(0.0, rec1_duration_sec - t1_rel))
            rec2_edge_sec = min(t_after_plateau, max(0.0, rec2_duration_sec - t_after_plateau))

            results.append({
                "index": i,
                "mix": mix_num,
                "t": t_after_plateau,
                "t1_frame_float": round(t1_frame_float, 6),
                "t1_frame_idx": int(t1_frame_idx),
                "t1_frame_fraction": round(t1_frame_fraction, 6),
                "t_coarse": round(t_after_plateau, 6),
                "t_forward": round(t_forward, 6),
                "t_mean": round(t_forward, 6),
                "t_path_mean": round(t_forward, 6),
                "t_path_median": round(t_forward, 6),
                "t_path_left": round(t_path_left, 6),
                "t_path_right": round(t_path_right, 6),
                "t_bidirectional": round(t_bidirectional, 6),
                "t_selected": round(t_after_plateau, 6),
                "t_refined": round(t_after_plateau, 6),
                "t_before_monotonic": round(t_after_plateau, 6),
                "t_after_monotonic": round(t_after_plateau, 6),
                "refine_delta": 0.0,
                "anchor_adjust_sec": round(anchor_adjust_sec, 6),
                "plateau_adjust_sec": round(plateau_adjust_sec, 6),
                "monotonic_adjust_sec": 0.0,
                "total_adjust_sec": round(t_after_plateau - t_forward, 6),
                "smoothed": False,
                "feature_distance": round(feature_dist, 4),
                "plateau_count": int(plateau_count),
                "plateau_span_sec": round(plateau_span_frames * self.hop_length / self.sr, 6),
                "plateau_policy": "strict_right_edge" if on_strict_plateau else "right_edge_candidate" if exact_policy else "mean",
                "mapping_policy": mapping_policy,
                "pause_candidate": bool(pause_candidate),
                "nearest_pause_distance_sec": round(pause_distance_sec, 6) if pause_distance_sec is not None else None,
                "nearest_pause_span_sec": round(nearest_pause["span_sec"], 6) if nearest_pause else 0.0,
                "nearest_pause_rec1_sec": round(nearest_pause["rec1_start"], 6) if nearest_pause else None,
                "nearest_pause_rec2_start_sec": round(nearest_pause["rec2_start"], 6) if nearest_pause else None,
                "nearest_pause_rec2_end_sec": round(nearest_pause["rec2_end"], 6) if nearest_pause else None,
                "nearest_anchor_sec": round(nearest_anchor_frames * self.hop_length / self.sr, 6),
                "mapper_shift_sec": round(anchor_adjust_sec, 6),
                "rec1_edge_sec": round(rec1_edge_sec, 6),
                "rec2_edge_sec": round(rec2_edge_sec, 6)
            })
            results[-1].update(timestamp_band)

        for i in range(1, len(results)):
            if results[i]['t'] <= results[i-1]['t']:
                prev_t = results[i-1]['t']
                next_t = None
                for k in range(i+1, len(results)):
                    if results[k]['t'] > prev_t:
                        next_t = results[k]['t']
                        break
                before_monotonic = results[i]['t']
                if next_t is not None:
                    midpoint = (prev_t + next_t) / 2
                    results[i]['t'] = max(round(midpoint, 6), float(np.nextafter(prev_t, np.inf)))
                else:
                    results[i]['t'] = round(prev_t + 0.001, 6)
                results[i]['t_before_monotonic'] = round(before_monotonic, 6)
                results[i]['t_after_monotonic'] = round(results[i]['t'], 6)
                results[i]['monotonic_adjust_sec'] = round(results[i]['t'] - before_monotonic, 6)
                results[i]['total_adjust_sec'] = round(results[i]['t'] - results[i].get('t_forward', before_monotonic), 6)
                results[i]['smoothed'] = True
        return results
