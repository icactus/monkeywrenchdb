import os
import subprocess
import time
import numpy as np
import librosa
import yt_dlp
import json
import warnings
import gc
import concurrent.futures
import multiprocessing

# Globals no longer needed for memmap
#_pool_f1_hires = None
#_pool_f2_hires = None

from dtaidistance import dtw_cc, dtw_ndim

try:
    from .dtw_diagnostics import analyze_path_band, timestamp_band_clearance
except ImportError:
    from dtw_diagnostics import analyze_path_band, timestamp_band_clearance


def _micro_refine_core(y1_slice, y2_slice, t1_local_sec, t2_est_local_sec, y1_start_sec, y2_start_sec, sr):
    """
    Stage 3: Ultra-High-Res Micro-Refinement (1.5ms resolution)
    Operates on very small (e.g. 0.6s) raw audio slices.
    """
    # If the slice is empty or too short, fallback
    if len(y1_slice) < 512 or len(y2_slice) < 512:
        return t2_est_local_sec, 1.0
        
    micro_hop = 32  # ~1.45ms resolution
    n_fft = 2048    # Keep high freq res
    
    # Extract Log-Mel Spectrograms on the fly (much faster than CQT for tiny slices)
    # Mel captures timbre/attacks better than chroma for sub-frame matching
    try:
        S1 = librosa.feature.melspectrogram(y=y1_slice, sr=sr, n_fft=n_fft, hop_length=micro_hop, n_mels=128)
        S2 = librosa.feature.melspectrogram(y=y2_slice, sr=sr, n_fft=n_fft, hop_length=micro_hop, n_mels=128)
        
        # Log scale
        f1_micro = librosa.power_to_db(S1, ref=np.max).T
        f2_micro = librosa.power_to_db(S2, ref=np.max).T
        
        # Normalize
        f1_micro = f1_micro / (np.linalg.norm(f1_micro, axis=1, keepdims=True) + 1e-8)
        f2_micro = f2_micro / (np.linalg.norm(f2_micro, axis=1, keepdims=True) + 1e-8)
        
    except Exception as e:
        print(f"Micro-refine feature extraction failed: {e}")
        return t2_est_local_sec, 1.0

    # Ensure minimum frames
    if len(f1_micro) < 5 or len(f2_micro) < 5:
        return t2_est_local_sec, 1.0

    from dtaidistance import dtw_ndim
    f1_c = np.ascontiguousarray(f1_micro, dtype=np.float64)
    f2_c = np.ascontiguousarray(f2_micro, dtype=np.float64)
    
    micro_path = dtw_ndim.warping_path(f1_c, f2_c, use_c=True)
    
    # Convert absolute request time to relative frame inside the STFT slice
    t1_relative_sec = t1_local_sec - y1_start_sec
    t1_micro_frame = int(t1_relative_sec * sr / micro_hop)
    t1_micro_frame = max(0, min(t1_micro_frame, len(f1_micro) - 1))
    
    path_arr = np.array(micro_path)
    mask = path_arr[:, 0] == t1_micro_frame
    
    if mask.any():
        t2_micro_frame = int(np.mean(path_arr[mask, 1]))
    else:
        diffs = np.abs(path_arr[:, 0] - t1_micro_frame)
        nearest_idx = np.argmin(diffs)
        t2_micro_frame = int(path_arr[nearest_idx, 1])
        
    t2_micro_frame = max(0, min(t2_micro_frame, len(f2_micro) - 1))
    
    # Convert relative mapped frame back to absolute seconds
    t2_micro_relative_sec = t2_micro_frame * micro_hop / sr
    t2_micro_absolute_sec = y2_start_sec + t2_micro_relative_sec
    
    # Distance calculation
    u = f1_micro[t1_micro_frame]
    v = f2_micro[t2_micro_frame]
    u_norm = np.linalg.norm(u)
    v_norm = np.linalg.norm(v)

    if u_norm < 1e-8 or v_norm < 1e-8:
        dist = 1.0
    else:
        cos_sim = np.dot(u, v) / (u_norm * v_norm)
        cos_sim = max(-1.0, min(1.0, cos_sim))
        dist = float(1.0 - cos_sim)
        
    return t2_micro_absolute_sec, dist

def _local_refine_core(f1, f2, t1_sec, t2_est_sec, window_sec, local_hop, sr):
    """
    Refine a single timestamp using rigid sliding-window cross-correlation.
    
    Design for rubato-heavy music:
    - SHORT template (±0.5s): Rubato stretches inter-note timing. A ±2s
      template encompasses a full phrase, which is shaped differently in each
      performance. A ±0.5s window covers ~1 beat — too short for rubato to
      distort meaningfully.
    - TIGHT search (±0.2s): The coarse DTW at ~93ms resolution only needs
      sub-frame corrections. Searching ±0.2s prevents the xcorr from
      "discovering" a wrong match further away.
    - CONFIDENCE GATE: Only accept the shift if the peak is clearly dominant
      (peak/second_peak > 1.15). Otherwise, trust the coarse estimate.
    
    Args:
        f1, f2: High-res feature arrays (frames, dims)
        t1_sec: Timestamp in rec1 (seconds)
        t2_est_sec: Coarse DTW estimate for rec2 (seconds)
        window_sec: IGNORED (kept for API compat). Template uses TEMPLATE_HALF_SEC.
        local_hop: Hop length of the high-res features
        sr: Sample rate
        
    Returns:
        (t2_refined, feature_distance)
    """
    frame_rate = sr / local_hop
    
    # --- Template: short window around t1 in rec1 ---
    # ±0.5s ≈ 1 beat at ♩=60. Short enough to survive rubato intact.
    TEMPLATE_HALF_SEC = 0.5
    t1_frame = int(t1_sec * frame_rate)
    tmpl_half = int(TEMPLATE_HALF_SEC * frame_rate)
    tmpl_start = max(0, t1_frame - tmpl_half)
    tmpl_end = min(len(f1), t1_frame + tmpl_half)
    template = f1[tmpl_start:tmpl_end]
    
    # --- Search region: tight margin around coarse estimate in rec2 ---
    # Coarse DTW resolution ~93ms, so ±0.2s covers the quantization error
    # plus a small margin. Any larger and we start finding wrong matches.
    SEARCH_MARGIN_SEC = 0.2
    t2_frame = int(t2_est_sec * frame_rate)
    search_half = int((TEMPLATE_HALF_SEC + SEARCH_MARGIN_SEC) * frame_rate)
    search_start = max(0, t2_frame - search_half)
    search_end = min(len(f2), t2_frame + search_half)
    search_region = f2[search_start:search_end]
    
    # Need enough frames
    tmpl_len = len(template)
    if tmpl_len < 5 or len(search_region) < tmpl_len:
        return t2_est_sec, 1.0
    
    num_positions = len(search_region) - tmpl_len + 1
    if num_positions <= 1:
        # Only one position = no meaningful search, keep coarse
        return t2_est_sec, 1.0
    
    # Flatten template for efficient dot product
    tmpl_flat = template.flatten()
    tmpl_norm = np.linalg.norm(tmpl_flat)
    if tmpl_norm < 1e-8:
        return t2_est_sec, 1.0
    tmpl_flat = tmpl_flat / tmpl_norm
    
    # Sliding-window cosine similarity
    similarities = np.zeros(num_positions)
    for p in range(num_positions):
        win = search_region[p:p + tmpl_len].flatten()
        win_norm = np.linalg.norm(win)
        if win_norm < 1e-8:
            similarities[p] = 0.0
        else:
            similarities[p] = np.dot(tmpl_flat, win / win_norm)
    
    # Find primary peak
    peak_idx = np.argmax(similarities)
    peak_val = float(similarities[peak_idx])
    
    # --- Confidence gate ---
    # Find second-highest peak (at least 50ms away from primary)
    min_sep_frames = max(1, int(0.05 * frame_rate))
    mask = np.ones(num_positions, dtype=bool)
    mask[max(0, peak_idx - min_sep_frames):min(num_positions, peak_idx + min_sep_frames + 1)] = False
    
    if mask.any():
        second_peak_val = float(np.max(similarities[mask]))
    else:
        second_peak_val = 0.0
    
    confidence_ratio = peak_val / max(second_peak_val, 1e-8)
    
    # Only accept if the peak is clearly dominant.
    # With a ±0.5s template, similar regions will all score ~0.95+.
    # A ratio of 1.15 means the peak is 15% better than the next candidate.
    MIN_CONFIDENCE_RATIO = 1.15
    
    if confidence_ratio < MIN_CONFIDENCE_RATIO:
        # Not confident — trust the coarse estimate
        # Still compute feature distance at the coarse position for diagnostics
        coarse_local_frame = t2_frame - search_start
        coarse_local_frame = max(0, min(coarse_local_frame, num_positions - 1))
        feature_distance = float(1.0 - similarities[coarse_local_frame]) if coarse_local_frame < num_positions else 1.0
        return t2_est_sec, feature_distance
    
    # Convert peak position to absolute time
    tmpl_center_offset = t1_frame - tmpl_start
    matched_frame = search_start + peak_idx + tmpl_center_offset
    t2_refined = matched_frame / frame_rate
    
    feature_distance = float(1.0 - peak_val)
    
    return t2_refined, feature_distance


def _worker_task(args):
    """Worker function for ProcessPoolExecutor using memmap files"""
    t1, t2_est, win, hop, sr, f1_shape, f1_path, f2_shape, f2_path, y1_slice, y2_slice, y1_start_sec, y2_start_sec = args
    
    # Load read-only memmap using shapes passed
    f1_mmap = np.memmap(f1_path, dtype='float32', mode='r', shape=f1_shape)
    f2_mmap = np.memmap(f2_path, dtype='float32', mode='r', shape=f2_shape)
    
    # Stage 2: Local Refinement (11ms resolution)
    t2_local_refined, feature_dist = _local_refine_core(f1_mmap, f2_mmap, t1, t2_est, win, hop, sr)
    
    # Micro-refinement DISABLED: compounds errors from local refinement in
    # rubato-heavy music where the local DTW can converge on wrong patterns.
    # The coarse+local pipeline is sufficient.
        
    return t2_local_refined, feature_dist



# Suppress warnings
warnings.filterwarnings("ignore")


# Global worker function for HPSS (must be picklable)
def _hpss_worker_task(args):
    """
    Worker to compute HPSS and save to cache.
    Args:
        audio_path: Path to audio file
        offset: Start offset
        duration: Duration to read
        sr: Sample rate
        cache_path: Output path for .npy
    """
    audio_path, offset, duration, sr, cache_path = args
    
    # Load audio
    y, _ = librosa.load(audio_path, sr=sr, offset=offset, duration=duration)
    
    # Compute HPSS
    y_harmonic, _ = librosa.effects.hpss(y)
    
    # Save to cache
    np.save(cache_path, y_harmonic)
    
    return True


class AudioSync:
    """
    Single-Pass DTW Audio Synchronization using dtaidistance C backend.
    
    Features: Chroma (12) + Chroma Delta (12) = 24 dimensions
    Uses Sakoe-Chiba band constraint for memory efficiency.
    """
    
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
        self.frame_time = hop_length / sr  # ~93ms per frame @ 2048 hop
        
        # DTW Parameter Notes:
        # - sr=22050, hop_length=2048 (~10.7Hz): Default to prevent O(N^2) memory 
        #   blowout in dtaidistance while maintaining sub-100ms accuracy.
        # - penalty=0.0: Crucial. Additive penalty in dtaidistance forces a linear path.
        #   normalized features (0.0-1.0) need 0.0 penalty to allow warping around fermatas.
        
        if not os.path.exists(cache_dir):
            os.makedirs(cache_dir)

    def _dtw_window_frames(self):
        return 0 if self.dtw_window_sec is None else max(1, int(self.dtw_window_sec * self.sr / self.hop_length))

    def _summarize_path_runs(self, path):
        """
        Summarize consecutive one-sided DTW runs.

        Horizontal run: rec2 advances while rec1 is frozen.
        Vertical run: rec1 advances while rec2 is frozen.
        """
        if len(path) < 2:
            return {
                "diag_steps": 0,
                "horiz_steps": 0,
                "vert_steps": 0,
                "jump_steps": 0,
                "runs": [],
            }

        diag_steps = 0
        horiz_steps = 0
        vert_steps = 0
        jump_steps = 0
        runs = []

        current_kind = None
        run_start_idx = None
        run_start = None
        run_end = None

        def close_run():
            nonlocal current_kind, run_start_idx, run_start, run_end
            if current_kind is None or run_start is None or run_end is None:
                current_kind = None
                run_start_idx = None
                run_start = None
                run_end = None
                return

            di_total = run_end[0] - run_start[0]
            dj_total = run_end[1] - run_start[1]
            rec1_span_sec = di_total * self.hop_length / self.sr
            rec2_span_sec = dj_total * self.hop_length / self.sr
            run_span_sec = max(rec1_span_sec, rec2_span_sec)
            runs.append({
                "kind": current_kind,
                "start_path_idx": int(run_start_idx),
                "end_path_idx": int(run_start_idx + max(di_total, dj_total)),
                "start_i": int(run_start[0]),
                "start_j": int(run_start[1]),
                "end_i": int(run_end[0]),
                "end_j": int(run_end[1]),
                "rec1_time_start": float(run_start[0] * self.hop_length / self.sr),
                "rec1_time_end": float(run_end[0] * self.hop_length / self.sr),
                "rec2_time_start": float(run_start[1] * self.hop_length / self.sr),
                "rec2_time_end": float(run_end[1] * self.hop_length / self.sr),
                "rec1_span_sec": float(rec1_span_sec),
                "rec2_span_sec": float(rec2_span_sec),
                "run_span_sec": float(run_span_sec),
            })
            current_kind = None
            run_start_idx = None
            run_start = None
            run_end = None

        for idx in range(1, len(path)):
            prev_i, prev_j = path[idx - 1]
            curr_i, curr_j = path[idx]
            di = curr_i - prev_i
            dj = curr_j - prev_j

            if di == 1 and dj == 1:
                diag_steps += 1
                close_run()
                continue

            if di == 0 and dj == 1:
                horiz_steps += 1
                kind = "horiz"
            elif di == 1 and dj == 0:
                vert_steps += 1
                kind = "vert"
            else:
                jump_steps += 1
                close_run()
                continue

            if current_kind != kind:
                close_run()
                current_kind = kind
                run_start_idx = idx - 1
                run_start = path[idx - 1]
            run_end = path[idx]

        close_run()

        return {
            "diag_steps": diag_steps,
            "horiz_steps": horiz_steps,
            "vert_steps": vert_steps,
            "jump_steps": jump_steps,
            "runs": runs,
        }
            
    # ... (skipping to run_hybrid_sync)



    def download_audio(self, youtube_url, output_name):
        """Downloads audio from YouTube using yt-dlp (robust: see fetch_audio)."""
        output_path = os.path.join(self.cache_dir, f"{output_name}.m4a")
        if os.path.exists(output_path):
            print(f"  [Cache hit] {output_path}")
            return output_path

        print(f"  Downloading {youtube_url}...")
        ydl_opts = {
            'format': '140/bestaudio[ext=m4a]/bestaudio/best',
            'outtmpl': output_path.replace('.m4a', ''),
            'postprocessors': [{
                'key': 'FFmpegExtractAudio',
                'preferredcodec': 'm4a',
            }],
            'quiet': True,
            'retries': 10,
            'fragment_retries': 10,
            'retry_sleep': {'http': 2, 'fragment': 2, 'extractor': 5},
            'socket_timeout': 30,
            'force_ipv4': True,
            'concurrent_fragments': 1,
            'sleep_interval_requests': 2,
            'extractor_args': {'youtube': {'player_client': ['android', 'ios', 'mweb', 'web']}},
        }
        try:
            with yt_dlp.YoutubeDL(ydl_opts) as ydl:
                ydl.download([youtube_url])
        except Exception:
            time.sleep(3)
            ydl_opts['extractor_args'] = {'youtube': {'player_client': ['ios', 'mweb']}}
            with yt_dlp.YoutubeDL(ydl_opts) as ydl:
                ydl.download([youtube_url])
        return output_path

    def _ensure_wav(self, m4a_path):
        """Convert m4a to wav if not already done. Returns wav path.
        
        wav files are natively supported by soundfile/librosa, avoiding the
        audioread/ffmpeg pipe fallback which times out on large files (>1hr).
        We also resample to self.sr and convert to mono here so librosa.load()
        doesn't have to.
        """
        wav_path = m4a_path.rsplit('.', 1)[0] + '.wav'
        if not os.path.exists(wav_path):
            print(f"  Converting {m4a_path} → {wav_path}...")
            subprocess.run([
                'ffmpeg', '-i', m4a_path,
                '-ar', str(self.sr), '-ac', '1',
                '-sample_fmt', 's16',
                wav_path, '-y'
            ], capture_output=True, check=True)
            print(f"  Conversion complete.")
        else:
            print(f"  [Cache hit] {wav_path}")
        return wav_path

    @staticmethod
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

    def extract_features(self, y, hop_length, saliency_threshold=0.05, y_harmonic=None,
                         n_stack=15, feature_mode="chroma_onset20", stack_layout="causal",
                         analysis_n_fft=2048, pitch_tuning=None):
        """
        Extracts features with zero-cost silence matching.
        
        feature_mode options:
        - "full": Chroma (12) + Chroma Delta (12) + Onset (1x5) + Energy (1) = 26 dims
        - "chroma": Just chroma = 12 dims
        - "chroma_delta": Chroma + delta = 24 dims
        - "chroma_onset": Chroma + onset (5x) = 13 dims
        - "chroma_onset1": Chroma + onset (1x) = 13 dims
        - "chroma_onset10": Chroma + onset (10x) = 13 dims

        analysis_n_fft controls HPSS, RMS and onset window lengths; its default
        preserves existing extraction. pitch_tuning optionally supplies a
        separately estimated chroma tuning (None retains automatic estimation).
        """
        # 1. HPSS: Separate harmonic content from percussive noise
        if y_harmonic is None:
            y_harmonic, _ = librosa.effects.hpss(y, n_fft=analysis_n_fft)
        
        # 2. Pitch content (Chroma or CQT)
        if feature_mode.startswith("cqt_onset"):
            # Compute Constant-Q transform (60 bins = 5 octaves)
            cqt_raw = np.abs(librosa.cqt(y=y_harmonic, sr=self.sr, hop_length=self.hop_length, n_bins=60))
            # Normalize log-scaled CQT
            cqt_db = librosa.amplitude_to_db(cqt_raw, ref=np.max)
            # Normalize to 0..1 scale so it balances with onset like chroma does
            cqt_db = cqt_db - cqt_db.min()
            pitch_feature = cqt_db / (cqt_db.max() + 1e-8)
        else:
            # Standard Chroma (Harmonic content) - KEY for music alignment
            chroma_raw = librosa.feature.chroma_cqt(y=y_harmonic, sr=self.sr, hop_length=self.hop_length,
                                                  tuning=pitch_tuning)
            # Normalize chroma
            pitch_feature = librosa.util.normalize(chroma_raw, axis=0)
        
        # Compute RMS energy for silence detection
        rms = librosa.feature.rms(y=y, hop_length=self.hop_length, frame_length=analysis_n_fft)[0]
        rms_norm = rms / (rms.max() + 1e-8)

        # Build features based on mode
        if feature_mode == "chroma":
            min_len = pitch_feature.shape[1]
            features = pitch_feature[:, :min_len]
        else:
            # don't compute delta for modes that don't need it
            chroma_delta = librosa.feature.delta(pitch_feature)
            chroma_delta = librosa.util.normalize(chroma_delta, axis=0)
            
            if feature_mode == "chroma_delta":
                min_len = min(pitch_feature.shape[1], chroma_delta.shape[1])
                features = np.vstack([pitch_feature[:, :min_len], chroma_delta[:, :min_len]])
            else:
                # 4. Onset Strength (Rhythmic articulation)
                onset_env = librosa.onset.onset_strength(y=y, sr=self.sr, hop_length=self.hop_length,
                                                        n_fft=analysis_n_fft)
                onset_env = onset_env / (onset_env.max() + 1e-8)
                
                # Different weightings for onset
                if feature_mode.startswith("chroma_onset"):
                    weight_str = feature_mode[12:] # len("chroma_onset")
                    onset_weight = float(weight_str) if weight_str else 5.0
                elif feature_mode.startswith("chroma_delta_onset"):
                    weight_str = feature_mode[18:] # len("chroma_delta_onset")
                    onset_weight = float(weight_str) if weight_str else 5.0
                elif feature_mode.startswith("cqt_onset"):
                    weight_str = feature_mode[9:] # len("cqt_onset")
                    onset_weight = float(weight_str) if weight_str else 5.0
                else:  # full
                    onset_weight = 5.0
                onset_env = onset_env.reshape(1, -1) * onset_weight
                
                # Ensure same length
                min_len = min(pitch_feature.shape[1], chroma_delta.shape[1], onset_env.shape[1], len(rms_norm))
                pitch_feature = pitch_feature[:, :min_len]
                chroma_delta = chroma_delta[:, :min_len]
                onset_env = onset_env[:, :min_len]
                rms_norm = rms_norm[:min_len].reshape(1, -1)
                
                if feature_mode.startswith("chroma_onset"):
                    features = np.vstack([pitch_feature, onset_env])
                elif feature_mode.startswith("chroma_delta_onset"):
                    features = np.vstack([pitch_feature, chroma_delta, onset_env])
                elif feature_mode.startswith("cqt_onset"):
                    features = np.vstack([pitch_feature, onset_env])
                else:  # full
                    # Stack: (pitch+delta+1+1, frames)
                    features = np.vstack([pitch_feature, chroma_delta, onset_env, rms_norm])
        
        # Silence zeroing REMOVED — normalized chroma already distinguishes
        # pitched content (clear harmonic peaks) from ambient noise (featureless).
        # Artificial zeroing was causing DTW to skip over soft musical passages
        # where RMS momentarily dipped below threshold.
        
        # 5. Feature Stacking (Timbre Context)
        # Adds temporal context to each frame to distinguish identical notes
        # (e.g. m.81 repeated in m.82). Even if the note is identical,
        # the *history* (previous frames) will differ.
        features = self.stack_temporal_features(features, n_stack, stack_layout)

        return features.T  # Return (frames, 26 * n_stack)

    def extract_features_mfcc(self, y, hop_length, n_mfcc=20, n_stack=15):
        """
        Extract MFCC-based features for multi-feature DTW verification.
        
        MFCCs capture timbral spectral shape — genuinely independent from
        chroma (pitch class). By running DTW with both feature sets and
        comparing, we can detect ambiguous regions where the path is uncertain.
        
        Uses MFCCs 1-19 (coeff 0 is just loudness, not useful for matching
        across different recordings/pianos).
        """
        # MFCCs: spectral envelope shape
        mfcc = librosa.feature.mfcc(y=y, sr=self.sr, hop_length=hop_length, n_mfcc=n_mfcc)
        # Skip coeff 0 (energy) — varies too much across recordings
        mfcc = mfcc[1:]  # (n_mfcc-1, frames)
        mfcc = librosa.util.normalize(mfcc, axis=0)
        
        # MFCC delta (temporal dynamics)
        mfcc_delta = librosa.feature.delta(mfcc)
        mfcc_delta = librosa.util.normalize(mfcc_delta, axis=0)
        
        # Ensure same length
        min_len = min(mfcc.shape[1], mfcc_delta.shape[1])
        features = np.vstack([mfcc[:, :min_len], mfcc_delta[:, :min_len]])
        
        # Stack memory for temporal context (same as chroma features)
        if n_stack > 1:
            features = librosa.feature.stack_memory(features, n_steps=n_stack, delay=1)
        
        return features.T  # (frames, dims)

    def run_hybrid_sync(self, f1, f2):
        """
        Calculate exact global DTW with compact C or opt-in packed Rust storage.
        Rust bounds its per-call native workspace; input/extraction/other passes
        remain separate memory costs. Neither backend performs local refinement.
        """
        print(f"\n--- DTW Alignment ({self.dtw_backend} backend) ---")
        print(f"  Sample Rate: {self.sr} Hz, Hop: {self.hop_length}")
        
        frame_rate = self.sr / self.hop_length
        
        print(f"  Resolution: {len(f1)} x {len(f2)} frames (~{frame_rate:.1f}Hz, ~{self.hop_length/self.sr*1000:.0f}ms/frame)")
        
        # dtaidistance window_type=0: band around both endpoint diagonals.
        window_sec = self.dtw_window_sec
        window_frames = self._dtw_window_frames()
        
        if window_sec is None:
            print("  DTW search: unrestricted")
        else:
            print(f"  DTW two-diagonal window: {window_frames} frames ({window_sec}s)")
        print(f"  Computing DTW ({self.dtw_backend})...")
        
        import time
        start = time.time()
        
        # Ensure contiguous arrays just in case
        f1_c = np.ascontiguousarray(f1, dtype=np.float64)
        f2_c = np.ascontiguousarray(f2, dtype=np.float64)
        
        if self.dtw_backend == "rust":
            try:
                from .rust_dtw import warping_path
            except ImportError:
                from rust_dtw import warping_path
            path, native_stats = warping_path(f1_c, f2_c, window=window_frames,
                                            max_workspace_bytes=self.dtw_max_workspace_bytes)
            compact_width = min(len(f2_c) + 1, abs(len(f1_c) - len(f2_c)) + 2 * window_frames + 1) if window_frames else len(f2_c) + 1
            print(f"  Packed traceback: {native_stats['trace_bytes'] / 1024 / 1024:.1f} MiB; "
                  f"native workspace: {native_stats['workspace_bytes'] / 1024 / 1024:.1f} MiB")
        else:
            _, compact_paths = dtw_ndim.warping_paths_fast(
                f1_c, f2_c, window=window_frames, penalty=0.0, compact=True,
            )
            compact_width = compact_paths.shape[1]
            print(
                "  Compact DTW matrix: "
                f"{compact_paths.shape[0]} x {compact_width} "
                f"({compact_paths.nbytes / 1024 / 1024:.1f} MB)"
            )
            path = dtw_cc.best_path_compact(
                compact_paths, len(f1_c), len(f2_c), window=window_frames, penalty=0.0,
            )

        band_diagnostics = analyze_path_band(
            path,
            len(f1_c),
            len(f2_c),
            window_frames,
            self.hop_length,
            self.sr,
        )
        minimum_clearance = band_diagnostics["minimum_active_clearance_frames"]
        minimum_clearance_sec = band_diagnostics["minimum_active_clearance_sec"]
        print(
            "  Band geometry: "
            f"default two-diagonal band, equivalent compact width={compact_width}; "
            f"recovered path requires window >= "
            f"{band_diagnostics['required_window_frames_for_recovered_path']} frames "
            f"({band_diagnostics['required_window_sec_for_recovered_path']:.3f}s)"
        )
        if minimum_clearance is None:
            print("  Band clearance: no restrictive band edge exists for this matrix")
        else:
            print(
                "  Band clearance: minimum "
                f"{minimum_clearance} frames ({minimum_clearance_sec:.3f}s); "
                f"touching={band_diagnostics['touching_boundary_path_points']}, "
                f"within {band_diagnostics['near_boundary_threshold_frames']} frames="
                f"{band_diagnostics['near_boundary_path_points']}"
            )

        elapsed = time.time() - start
        print(f"  Path length: {len(path)}")
        path_summary = self._summarize_path_runs(path)
        total_steps = (
            path_summary["diag_steps"]
            + path_summary["horiz_steps"]
            + path_summary["vert_steps"]
            + path_summary["jump_steps"]
        )
        if total_steps > 0:
            diag_pct = 100.0 * path_summary["diag_steps"] / total_steps
            horiz_pct = 100.0 * path_summary["horiz_steps"] / total_steps
            vert_pct = 100.0 * path_summary["vert_steps"] / total_steps
            print(
                "  Step mix: "
                f"diag={path_summary['diag_steps']} ({diag_pct:.1f}%), "
                f"rec2-only={path_summary['horiz_steps']} ({horiz_pct:.1f}%), "
                f"rec1-only={path_summary['vert_steps']} ({vert_pct:.1f}%)"
            )
        if path_summary["jump_steps"] > 0:
            print(f"  Warning: non-unit DTW steps detected: {path_summary['jump_steps']}")

        runs = path_summary["runs"]
        if runs:
            longest_h = max((r for r in runs if r["kind"] == "horiz"), key=lambda r: r["run_span_sec"], default=None)
            longest_v = max((r for r in runs if r["kind"] == "vert"), key=lambda r: r["run_span_sec"], default=None)
            if longest_h is not None:
                print(
                    "  Longest rec2-only run: "
                    f"{longest_h['run_span_sec']:.3f}s "
                    f"(rec1 ~{longest_h['rec1_time_start']:.3f}s, "
                    f"rec2 {longest_h['rec2_time_start']:.3f}->{longest_h['rec2_time_end']:.3f}s)"
                )
            if longest_v is not None:
                print(
                    "  Longest rec1-only run: "
                    f"{longest_v['run_span_sec']:.3f}s "
                    f"(rec1 {longest_v['rec1_time_start']:.3f}->{longest_v['rec1_time_end']:.3f}s, "
                    f"rec2 ~{longest_v['rec2_time_start']:.3f}s)"
                )

            suspicious_runs = [r for r in runs if r["run_span_sec"] >= 1.0]
            print(f"  One-sided runs >= 1.0s: {len(suspicious_runs)}")
            for run in sorted(suspicious_runs, key=lambda r: r["run_span_sec"], reverse=True)[:5]:
                if run["kind"] == "horiz":
                    desc = (
                        f"rec2-only {run['run_span_sec']:.3f}s "
                        f"at rec1 ~{run['rec1_time_start']:.3f}s, "
                        f"rec2 {run['rec2_time_start']:.3f}->{run['rec2_time_end']:.3f}s"
                    )
                else:
                    desc = (
                        f"rec1-only {run['run_span_sec']:.3f}s "
                        f"at rec1 {run['rec1_time_start']:.3f}->{run['rec1_time_end']:.3f}s, "
                        f"rec2 ~{run['rec2_time_start']:.3f}s"
                    )
                print(f"    - {desc}")
        print(f"  Computation time: {elapsed:.2f}s")

        return path

    def local_refine(self, f1_hires, f2_hires, t1_sec, t2_est_sec, 
                      window_sec=2.0, local_hop=256):
        """
        Refine a single timestamp using pre-computed high-res features.
        
        Slices ±window_sec windows from pre-computed feature arrays and runs
        a small local DTW. No feature extraction per-call — just array slicing + DTW.
        
        Args:
            f1_hires: Pre-computed high-res features for rec1 (frames, dims)
            f2_hires: Pre-computed high-res features for rec2 (frames, dims)
            t1_sec: Timestamp in rec1 (seconds)
            t2_est_sec: Global DTW estimate for rec2 (seconds)
            window_sec: Half-window size in seconds (default 2.0)
            local_hop: Hop length used for the high-res features (default 256)
            
        Returns:
            Refined t2 in seconds
        """
        """
        Refine a single timestamp using pre-computed high-res features.
        Wrapper around static _local_refine_core.
        """
        return _local_refine_core(f1_hires, f2_hires, t1_sec, t2_est_sec, 
                                window_sec, local_hop, self.sr)

    def cross_correlate_refine(self, f1_hires, f2_hires, t1_sec, t2_est_sec,
                                window_sec=1.5, search_sec=0.5, local_hop=256):
        """
        Refine a single timestamp using sliding-window cosine similarity on
        pre-computed high-resolution chroma features.
        
        Why chroma cross-correlation instead of raw waveform or local DTW:
        - Raw waveform xcorr fails across different performances (different
          performers, instruments, room acoustics = completely different waveforms).
        - Local DTW on chroma (the old local_refine) allows path warping, which
          converges to wrong local minima in dense textures (hurt 215/446 points).
        - Rigid sliding-window correlation on chroma uses the SAME pitch-class
          features but forces a fixed alignment — no warping to wrong minima.
        - The wider template (±1.5s) provides enough context to discriminate measures.
        
        Args:
            f1_hires: Pre-computed high-res features for rec1 (frames, 26)
            f2_hires: Pre-computed high-res features for rec2 (frames, 26)
            t1_sec: Timestamp in rec1 (seconds)
            t2_est_sec: Coarse DTW estimate for rec2 (seconds)
            window_sec: Half-window for template in rec1 (default ±1.5s)
            search_sec: Half-window for search in rec2 (default ±0.5s)
            local_hop: Hop length of the high-res features (default 256)
            
        Returns:
            (t2_refined, confidence_ratio):
                t2_refined: Refined t2 in seconds
                confidence_ratio: peak / second_peak — higher = more confident.
        """
        frame_rate = self.sr / local_hop  # ~86 Hz
        
        # Template: ±window_sec around t1 in rec1
        t1_frame = int(t1_sec * frame_rate)
        tmpl_half = int(window_sec * frame_rate)
        tmpl_start = max(0, t1_frame - tmpl_half)
        tmpl_end = min(len(f1_hires), t1_frame + tmpl_half)
        template = f1_hires[tmpl_start:tmpl_end]  # (N, 26)
        
        # Search region: ±(window_sec + search_sec) around coarse estimate in rec2
        # Must be wider than template to allow sliding
        t2_frame = int(t2_est_sec * frame_rate)
        search_half = int((window_sec + search_sec) * frame_rate)
        search_start = max(0, t2_frame - search_half)
        search_end = min(len(f2_hires), t2_frame + search_half)
        search_region = f2_hires[search_start:search_end]  # (M, 26)
        
        # Need enough frames for meaningful correlation
        if len(template) < 10 or len(search_region) < len(template):
            return t2_est_sec, 0.0
        
        # Sliding-window cosine similarity:
        # For each position p in search_region, compute similarity between
        # template and search_region[p:p+len(template)]
        tmpl_len = len(template)
        num_positions = len(search_region) - tmpl_len + 1
        
        if num_positions <= 0:
            return t2_est_sec, 0.0
        
        # Flatten template for efficient dot product
        tmpl_flat = template.flatten()
        tmpl_norm = np.linalg.norm(tmpl_flat)
        if tmpl_norm < 1e-8:
            return t2_est_sec, 0.0
        tmpl_flat = tmpl_flat / tmpl_norm
        
        # Compute similarity at each position using vectorized sliding window
        similarities = np.zeros(num_positions)
        for p in range(num_positions):
            window = search_region[p:p + tmpl_len].flatten()
            win_norm = np.linalg.norm(window)
            if win_norm < 1e-8:
                similarities[p] = 0.0
            else:
                similarities[p] = np.dot(tmpl_flat, window / win_norm)
        
        # Find primary peak
        peak_idx = np.argmax(similarities)
        peak_val = similarities[peak_idx]
        
        # Find second-highest peak (at least 0.1s away from primary)
        min_sep_frames = int(0.1 * frame_rate)
        mask = np.ones(num_positions, dtype=bool)
        mask[max(0, peak_idx - min_sep_frames):min(num_positions, peak_idx + min_sep_frames + 1)] = False
        
        if mask.any():
            second_peak_val = float(np.max(similarities[mask]))
        else:
            second_peak_val = 0.0
        
        # Confidence: peak-to-sidelobe ratio
        confidence_ratio = float(peak_val) / max(float(second_peak_val), 1e-8)
        
        # Convert peak position to absolute time in rec2
        # peak_idx is the start of the best-matching window in search_region
        # The center of the template corresponds to t1's position within it
        tmpl_center_offset = t1_frame - tmpl_start  # where t1 sits within template
        matched_frame = search_start + peak_idx + tmpl_center_offset
        t2_refined = matched_frame / frame_rate
        
        return t2_refined, confidence_ratio

    def extract_features_hires(self, y, local_hop=256, y_harmonic=None):
        """
        Pre-compute high-resolution features for local refinement.
        Computed once per recording, then sliced for each local DTW.
        
        Returns: (features array (frames, 26), raw onset envelope)
        """
        print(f"  Computing high-res features (hop={local_hop}, ~{self.sr/local_hop:.0f}Hz)...")
        
        # HPSS: Use harmonic component for cleaner chroma (skip if pre-computed)
        if y_harmonic is None:
            y_harmonic, _ = librosa.effects.hpss(y)
        
        chroma = librosa.feature.chroma_cqt(y=y_harmonic, sr=self.sr, hop_length=local_hop)
        chroma = librosa.util.normalize(chroma, axis=0)
        
        delta = librosa.feature.delta(chroma)
        delta = librosa.util.normalize(delta, axis=0)
        

        
        onset_raw = librosa.onset.onset_strength(y=y, sr=self.sr, hop_length=local_hop)
        onset = onset_raw / (onset_raw.max() + 1e-8)
        onset = onset * 5.0  # Boost weight
        
        # Compute RMS for high-res
        rms = librosa.feature.rms(y=y, hop_length=local_hop)[0]
        rms_norm = rms / (rms.max() + 1e-8)
        
        min_len = min(chroma.shape[1], delta.shape[1], len(onset), len(rms_norm))
        features = np.vstack([
            chroma[:, :min_len], 
            delta[:, :min_len], 
            onset[:min_len].reshape(1, -1),
            rms_norm[:min_len].reshape(1, -1)
        ]).T  # (frames, 26)
        
        print(f"  High-res features: {features.shape[0]} frames ({features.shape[0] * local_hop / self.sr:.1f}s)")
        
        # Explicit cleanup of large intermediates
        del chroma, delta, onset_raw, rms_norm
        if 'y_harmonic' not in locals(): # Only delete if we created it locally
             del y_harmonic
        gc.collect()
        
        return features, onset[:min_len]




    def map_timestamps(
        self,
        coarse_path,
        manual_timestamps_list,
        f1_coarse,
        f2_coarse,
        bwd_mapper=None,
        offset1=0,
        f1_hires=None,
        f2_hires=None,
        local_hop=256,
        movement_pause_threshold_sec=3.0,
        movement_pause_context_sec=8.0,
        plateau_frame_tolerance=0.5,
        mapping_mode="fractional_strict_plateau",
        dtw_window_frames=None,
        dtw_band_proximity_frames=3,
    ):
        """
        Maps timestamps using the Global DTW Path + Bi-directional Anchoring,
        with optional high-resolution local cross-correlation refinement.
        
        When f1_hires/f2_hires are provided (hop=256, ~11ms), each coarse
        estimate is refined via _local_refine_core which searches ±200ms
        around the coarse position using rigid sliding-window xcorr.
        A confidence gate (peak/second_peak > 1.15) prevents bad refinements.
        
        TERMINOLOGY NOTE:
        - mix: The measure number (e.g. 100). NOT UNIQUE if there are repeats.
        - detix / index: The unique array index of the measure playback (0 to N).
          ALWAYS use the index/detix for alignment verification and mapping
          to avoid ambiguity during repeated sections.
        """
        do_refine = f1_hires is not None and f2_hires is not None
        if do_refine:
            print(f"\n--- Mapping Timestamps (Global DTW + Bi-directional Anchors + Local Refinement) ---")
            print(f"  Local refinement: hop={local_hop} (~{self.sr/local_hop:.0f}Hz, ~{local_hop/self.sr*1000:.1f}ms/frame)")
        else:
            print(f"\n--- Mapping Timestamps (Global DTW + Bi-directional Anchors) ---")
        
        import time
        t_start = time.time()
        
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

        # Create interpolation functions from global path. Keep every path
        # aggregation available so mapping changes are auditable without rerunning
        # DTW.
        from collections import defaultdict
        frame_map = defaultdict(list)
        for i_frame, j_frame in coarse_path:
            frame_map[i_frame].append(j_frame)
        
        u_i = np.array(sorted(frame_map.keys()))
        u_j_left = []
        u_j_right = []
        u_j_mean = []
        u_j_median = []
        frame_policy = {}
        pause_candidates = []
        pause_threshold_frames = movement_pause_threshold_sec * self.sr / self.hop_length

        for k in u_i:
            matches = frame_map[k]
            min_j = float(min(matches))
            max_j = float(max(matches))
            mean_j = float(np.mean(matches))
            median_j = float(np.median(matches))
            span_frames = max_j - min_j
            span_sec = span_frames * self.hop_length / self.sr
            is_pause_plateau = span_frames >= pause_threshold_frames

            info = {
                "i_frame": int(k),
                "rec1_time": float(k * self.hop_length / self.sr),
                "rec2_start": float(min_j * self.hop_length / self.sr),
                "rec2_end": float(max_j * self.hop_length / self.sr),
                "span_sec": float(span_sec),
                "policy": "right_edge_candidate" if is_pause_plateau else "mean",
                "adjust_sec": float((max_j - mean_j) * self.hop_length / self.sr),
            }
            frame_policy[int(k)] = info
            if is_pause_plateau:
                pause_candidates.append(info)

            u_j_left.append(min_j)
            u_j_right.append(max_j)
            u_j_mean.append(mean_j)
            u_j_median.append(median_j)

        u_j_left = np.array(u_j_left)
        u_j_right = np.array(u_j_right)
        u_j_mean = np.array(u_j_mean)
        u_j_median = np.array(u_j_median)
        
        from scipy.interpolate import interp1d
        left_mapper = interp1d(u_i, u_j_left, kind='linear', fill_value="extrapolate")
        right_mapper = interp1d(u_i, u_j_right, kind='linear', fill_value="extrapolate")
        mean_mapper = interp1d(u_i, u_j_mean, kind='linear', fill_value="extrapolate")
        median_mapper = interp1d(u_i, u_j_median, kind='linear', fill_value="extrapolate")
        coarse_mapper = mean_mapper

        pause_blocks = []
        for pause in pause_candidates:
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
        if pause_candidates:
            max_pause = max(pause_candidates, key=lambda p: p["span_sec"])
            print(
                "  Plateau diagnostics: "
                f"{len(pause_candidates)} rec2-only plateaus >= {movement_pause_threshold_sec:.1f}s "
                f"(max {max_pause['span_sec']:.3f}s at rec1 ~{max_pause['rec1_time']:.3f}s; "
                f"{len(pause_blocks)} merged pause blocks); mapping_mode={mapping_mode}"
            )
        else:
            print(
                "  Plateau diagnostics: no rec2-only plateaus >= "
                f"{movement_pause_threshold_sec:.1f}s; mapping_mode={mapping_mode}"
            )

        rec1_duration_sec = max(len(f1_coarse) - 1, 0) * self.hop_length / self.sr
        rec2_duration_sec = max(len(f2_coarse) - 1, 0) * self.hop_length / self.sr
        
        # --- BI-DIRECTIONAL ANCHOR INTERPOLATION ---
        if bwd_mapper is not None:
            print("  [Computing Bi-directional Anchors]")
            interp_start = time.time()
            
            anchor_indices = []
            MAX_RT_ERR_FRAMES = 1.0  # Allow half-frame rounding in both directions
            
            for idx, i_frame in enumerate(u_i):
                j_frame_fwd = u_j_mean[idx]
                try:
                    i_frame_bwd = bwd_mapper(j_frame_fwd)
                    rt_err_frames = abs(i_frame - i_frame_bwd)
                    if rt_err_frames <= MAX_RT_ERR_FRAMES:
                        anchor_indices.append(idx)
                except ValueError:
                    pass
            
            if len(anchor_indices) < 2:
                print(f"  Warning: Found too few true anchors ({len(anchor_indices)}). Falling back to standard mapper.")
                anchor_u_i = u_i
                anchor_u_j = u_j_mean
            else:
                print(f"  Anchor Analysis: Found {len(anchor_indices)} anchors out of {len(u_i)} points.")
                anchor_u_i = u_i[anchor_indices]
                anchor_u_j = u_j_mean[anchor_indices]
                
            mapper = interp1d(anchor_u_i, anchor_u_j, kind='linear', fill_value="extrapolate")
            print(f"  Bi-directional anchor compute: {time.time() - interp_start:.2f}s")
        else:
            print("  Warning: bwd_mapper not provided. Using raw coarse mapper.")
            mapper = coarse_mapper
            anchor_u_i = u_i
            anchor_u_j = u_j_mean
        
        # --- Map each timestamp and compute feature distance ---
        results = []
        for i, record in enumerate(manual_timestamps_list):
            t1 = record['t']
            mix_num = record.get('mix', 0)
            
            # Convert t1 to relative time within the audio buffer
            t1_rel = t1 - offset1
            if t1_rel < 0:
                t1_rel = 0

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

            raw_matches = frame_map.get(t1_frame_idx, [])
            plateau_count = len(raw_matches)
            if plateau_count > 0:
                plateau_span_frames = float(max(raw_matches) - min(raw_matches))
            else:
                plateau_span_frames = 0.0

            t2_frame_left = float(left_mapper(t1_frame_query))
            t2_frame_right = float(right_mapper(t1_frame_query))
            t2_frame_mean = float(mean_mapper(t1_frame_query))
            t2_frame_median = float(median_mapper(t1_frame_query))
            t2_frame_bidirectional = float(mapper(t1_frame_query))

            t_path_left = float(t2_frame_left * self.hop_length / self.sr)
            t_path_right = float(t2_frame_right * self.hop_length / self.sr)
            t_path_mean = float(t2_frame_mean * self.hop_length / self.sr)
            t_path_median = float(t2_frame_median * self.hop_length / self.sr)
            t_bidirectional = float(t2_frame_bidirectional * self.hop_length / self.sr)
            t_forward = t_path_mean

            exact_policy = frame_policy.get(t1_frame_idx)
            on_strict_plateau = (
                mapping_mode == "fractional_strict_plateau"
                and exact_policy is not None
                and exact_policy["span_sec"] >= movement_pause_threshold_sec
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

            if len(anchor_u_i) > 0:
                anchor_insert = int(np.searchsorted(anchor_u_i, t1_frame_idx))
                anchor_candidates = []
                if anchor_insert < len(anchor_u_i):
                    anchor_candidates.append(abs(int(anchor_u_i[anchor_insert]) - t1_frame_idx))
                if anchor_insert > 0:
                    anchor_candidates.append(abs(int(anchor_u_i[anchor_insert - 1]) - t1_frame_idx))
                nearest_anchor_frames = min(anchor_candidates) if anchor_candidates else len(f1_coarse)
            else:
                nearest_anchor_frames = len(f1_coarse)
            
            # --- Local Cross-Correlation Refinement ---
            if do_refine:
                t2_refined, feature_dist = _local_refine_core(
                    f1_hires, f2_hires, t1_rel, t_after_plateau,
                    0.5,  # window_sec (ignored inside, kept for API compat)
                    local_hop, self.sr
                )
                refine_delta = t2_refined - t_after_plateau
            else:
                t2_refined = t_after_plateau
                refine_delta = 0.0
                # Compute feature distance at mapped position (for confidence scoring)
                t2_frame_idx = max(0, min(int(round(t2_refined * self.sr / self.hop_length)), len(f2_coarse) - 1))
                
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
            rec2_edge_sec = min(t2_refined, max(0.0, rec2_duration_sec - t2_refined))

            t_before_monotonic = float(t2_refined)
            results.append({
                "index": i,
                "mix": mix_num,
                "t": t2_refined,
                "t1_frame_float": round(t1_frame_float, 6),
                "t1_frame_idx": int(t1_frame_idx),
                "t1_frame_fraction": round(t1_frame_fraction, 6),
                "t_coarse": round(t_after_plateau, 6),
                "t_forward": round(t_forward, 6),
                "t_mean": round(t_path_mean, 6),
                "t_path_mean": round(t_path_mean, 6),
                "t_path_median": round(t_path_median, 6),
                "t_path_left": round(t_path_left, 6),
                "t_path_right": round(t_path_right, 6),
                "t_bidirectional": round(t_bidirectional, 6),
                "t_selected": round(t_after_plateau, 6),
                "t_refined": round(t2_refined, 6),
                "t_before_monotonic": round(t_before_monotonic, 6),
                "t_after_monotonic": round(t_before_monotonic, 6),
                "refine_delta": round(refine_delta, 6),
                "anchor_adjust_sec": round(anchor_adjust_sec, 6),
                "plateau_adjust_sec": round(plateau_adjust_sec, 6),
                "monotonic_adjust_sec": 0.0,
                "total_adjust_sec": round(t_before_monotonic - t_forward, 6),
                "smoothed": False,
                "feature_distance": round(feature_dist, 4),
                "plateau_count": int(plateau_count),
                "plateau_span_sec": round(plateau_span_frames * self.hop_length / self.sr, 6),
                "plateau_policy": "strict_right_edge" if on_strict_plateau else exact_policy["policy"] if exact_policy else "interpolated",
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
        
        elapsed = time.time() - t_start
        print(f"  Mapped {len(results)} timestamps")
        near_band = [row for row in results if row["dtw_band_near_boundary"]]
        print(
            "  DTW band: recovered path minimum active-edge clearance "
            f"{band_diagnostics['minimum_active_clearance_frames']} frames; "
            f"requested timestamps near active edge={len(near_band)}"
        )
        print(f"  Total Time: {elapsed:.1f}s ({elapsed/max(len(results),1)*1000:.0f}ms/point)")
        
        # ----- MONOTONICITY ENFORCEMENT -----
        # Ensure timestamps are strictly increasing
        mono_fixes = 0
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
                    results[i]['t'] = round((prev_t + next_t) / 2, 6)
                else:
                    results[i]['t'] = round(prev_t + 0.001, 6)
                results[i]['t_before_monotonic'] = round(before_monotonic, 6)
                results[i]['t_after_monotonic'] = round(results[i]['t'], 6)
                results[i]['monotonic_adjust_sec'] = round(results[i]['t'] - before_monotonic, 6)
                results[i]['total_adjust_sec'] = round(results[i]['t'] - results[i].get('t_forward', before_monotonic), 6)
                results[i]['smoothed'] = True
                mono_fixes += 1
        
        if mono_fixes > 0:
            print(f"  Monotonicity: fixed {mono_fixes} inversions")
        
        return results



    def compute_hpss_parallel(self, inputs):
        """
        Compute HPSS in parallel for multiple inputs.
        
        inputs: List of tuples (id_str, audio_path, offset, duration)
        
        Returns:
            list of y_harmonic arrays (in same order as inputs)
        """
        results = [None] * len(inputs)
        missing_indices = []
        tasks = []
        
        print(f"  [Parallel HPSS] Checking cache for {len(inputs)} items...")
        
        for i, (id_str, audio_path, offset, duration) in enumerate(inputs):
            # Include offset/duration in cache key so different trim ranges
            # of the same YouTube video don't collide (e.g. short test vs full run)
            cache_suffix = f"_{offset}_{duration}" if (offset or duration) else ""
            cache_path = os.path.join(self.cache_dir, f"{id_str}{cache_suffix}_harmonic.npy")
            
            if os.path.exists(cache_path):
                print(f"    [Cache hit] {cache_path}")
                try:
                    results[i] = np.load(cache_path)
                except Exception as e:
                    print(f"    [Cache corrupt] {e}. Recomputing.")
                    missing_indices.append(i)
            else:
                missing_indices.append(i)
                
        if not missing_indices:
            return results
            
        print(f"  [Parallel HPSS] Computing {len(missing_indices)} items on {min(len(missing_indices), multiprocessing.cpu_count())} cores...")
        
        # Prepare tasks for missing items
        for i in missing_indices:
            id_str, audio_path, offset, duration = inputs[i]
            cache_suffix = f"_{offset}_{duration}" if (offset or duration) else ""
            cache_path = os.path.join(self.cache_dir, f"{id_str}{cache_suffix}_harmonic.npy")
            tasks.append((audio_path, offset, duration, self.sr, cache_path))
            
        # Run parallel
        import time
        t0 = time.time()
        
        # Use ProcessPoolExecutor
        # Note: We re-load audio in worker to avoid pickling the huge 'y' array if we had it.
        # But here run_sync calls this *before* it returns anything, so we might as well 
        # let the worker load it.
        # HOWEVER, run_sync already loaded 'y' for duration logging. 
        # To avoid double-loading, we could pass 'y', but that is slow IPC.
        # Efficient path: Worker loads -> computes -> saves. Main -> loads from cache.
        
        with concurrent.futures.ProcessPoolExecutor() as executor:
            list(executor.map(_hpss_worker_task, tasks))
            
        print(f"  [Parallel HPSS] Finished in {time.time() - t0:.1f}s")
        
        # Load newly computed results
        for i in missing_indices:
            id_str, audio_path, offset, duration = inputs[i]
            cache_suffix = f"_{offset}_{duration}" if (offset or duration) else ""
            cache_path = os.path.join(self.cache_dir, f"{id_str}{cache_suffix}_harmonic.npy")
            results[i] = np.load(cache_path)
            
        return results

    def run_sync(self, url1, url2, output_json="sync_path.json", 
                 offset1=0, end1=None, offset2=0, end2=None,
                 feature_mode="chroma_onset10", n_stack=9, stack_layout="centered"):
        """
        Main execution pipeline using Hybrid 2-Pass DTW.
        """
        # 1. Download/Load Audio
        print(f"\n[1/3] Downloading audio...")
        import os
        import hashlib
        
        if not os.path.exists("audio_cache"):
            os.makedirs("audio_cache")
            
        def get_url_hash(url):
            return hashlib.md5(url.encode('utf-8')).hexdigest()[:10]
            
        id1 = get_url_hash(url1)
        id2 = get_url_hash(url2)
        
        f1_path = f"audio_cache/{id1}.m4a"
        f2_path = f"audio_cache/{id2}.m4a"
        
        print(f"  Rec 1 ID: {id1}")
        print(f"  Rec 2 ID: {id2}")
        
        if not os.path.exists(f1_path):
            self.download_audio(url1, id1)
        else:
            print(f"  [Cache hit] {f1_path}")
            
        if not os.path.exists(f2_path):
            self.download_audio(url2, id2)
        else:
            print(f"  [Cache hit] {f2_path}")
        
        # Convert m4a to wav (soundfile can read wav natively, avoiding
        # audioread/ffmpeg pipe timeout on large files)
        f1_wav = self._ensure_wav(f1_path)
        f2_wav = self._ensure_wav(f2_path)
            
        print(f"\n[2/3] Loading audio...")
        
        # Calculate durations
        duration1 = (end1 - offset1) if end1 else None
        duration2 = (end2 - offset2) if end2 else None
        
        # Parallel HPSS + Caching
        # We need y1, y2 for later (features extract needs y + y_harmonic). 
        # We could load them now, OR let the cache loading step happen.
        # Optimized flow:
        # 1. Trigger HPSS background jobs (if needed).
        # 2. While they run (or after), load y1/y2 in main thread.
        # 3. Load y1_harmonic/y2_harmonic from cache.
        
        hpss_inputs = [
            (id1, f1_wav, offset1, duration1),
            (id2, f2_wav, offset2, duration2)
        ]
        
        # This will block until HPSS is done and loaded
        print("  Computing HPSS (harmonic separation) in parallel...")
        harmonics = self.compute_hpss_parallel(hpss_inputs)
        y1_harmonic = harmonics[0]
        y2_harmonic = harmonics[1]
        
        # Load raw audio (fast compared to HPSS)
        print("  Loading raw audio waveforms...")
        y1, sr = librosa.load(f1_wav, sr=self.sr, offset=offset1, duration=duration1)
        y2, sr = librosa.load(f2_wav, sr=self.sr, offset=offset2, duration=duration2)
        
        print(f"  Recording 1: {len(y1)/sr:.1f}s (offset={offset1}s, end={end1 or 'full'})")
        print(f"  Recording 2: {len(y2)/sr:.1f}s (offset={offset2}s, end={end2 or 'full'})")
        
        # Extract features using pre-computed harmonics
        f1 = self.extract_features(
            y1, self.hop_length, y_harmonic=y1_harmonic,
            feature_mode=feature_mode, n_stack=n_stack, stack_layout=stack_layout,
        )
        f2 = self.extract_features(
            y2, self.hop_length, y_harmonic=y2_harmonic,
            feature_mode=feature_mode, n_stack=n_stack, stack_layout=stack_layout,
        )
        
        print(f"\n[3/3] Running Hybrid 2-Pass Sync...")
        path = self.run_hybrid_sync(f1, f2)
        
        if output_json:
            path_list = [(int(i), int(j)) for i, j in path]
            with open(output_json, 'w') as f:
                json.dump({
                    'path': path_list,
                    'frame_time_sec': self.frame_time,
                    'sr': self.sr,
                    'hop_length': self.hop_length,
                    'offset1': offset1,
                    'offset2': offset2
                }, f)
            print(f"Results saved to {output_json}")
        
        return path, y1, y2, f1, f2, y1_harmonic, y2_harmonic

if __name__ == "__main__":
    syncer = AudioSync()
    url1 = 'https://www.youtube.com/watch?v=shMmbJBcW5A' # Moonlight Sonata Rec 1
    url2 = 'https://www.youtube.com/watch?v=q5OaSju0qNc' # Moonlight Sonata Rec 2
    
    # Test on a 5-minute segment first to confirm speed and accuracy
    path, y1, y2, f1, f2, y1h, y2h = syncer.run_sync(url1, url2)
