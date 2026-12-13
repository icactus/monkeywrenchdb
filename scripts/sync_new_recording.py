#!/usr/bin/env python3
"""Generalized, multi-core, N-reference repeat-aware DTW sync pipeline.

Aligns any new unannotated YouTube recording onto an existing piece using 1..N
annotated reference recordings already in the Monkey Wrench database:

  1. Downloads/caches target & reference WAVs via scripts/fetch_audio.py.
  2. Blindly trims leading/trailing silence AND loud live applause on the target
     using fast STFT-domain HPSS + chroma entropy + spectral flatness.
  3. Automatically detects inter-movement breaks from reference relative bar gaps
     (>= 4s and >= 4x local median) and matches them to target silence/applause
     valleys (gracefully keeping attacca or unsplit movements joined).
  4. Never relies on the final end sentinel ts[-1] (handles 60s tails and 9999
     sentinels identically): crops & aligns through ts[-2] + decay pad, and sets
     the output's ts[-1] to target video duration - offset.
  5. Automatically selects per-movement repeat structure by comparing DTW fit
     quality (avg squared cost + diagonal ratio) across distinct reference mix
     sequences (and synthesized no-repeat variants when all references share a
     repeat), then repeat-matches all other references so every reference helps
     on every shared bar.
  6. Parallelizes feature extraction and Rust packed-DTW forward/backward passes
     across CPU cores (ctypes.CDLL releases the GIL), fusing all individual
     references + the L2-normalized canonical N-ref template with an outlier-
     resistant N-way Huber M-estimator.
  7. Writes a preview-editor.php JSON, a live monkeywrenchdb.org #data= HTML
     launcher, and full diagnostic summaries.

Usage:
  python3 scripts/sync_new_recording.py --piece 165 --youtube xJ_C4nUDbWA
  python3 scripts/sync_new_recording.py --piece 13 --youtube UtkIWqISreY --refs 164,224
"""
import argparse
import base64
import concurrent.futures
import json
import os
import subprocess
import sys
import tempfile
import time
import uuid
from pathlib import Path

import librosa
import numpy as np
from scipy.ndimage import median_filter

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

from dtw_diagnostics import analyze_path_band
from fetch_audio import ensure_wav
from improved_audio_sync import AudioSync
from multi_ref_dtw import (
    align_pair_features,
    build_backward_mapper,
    cache_wav_path,
    enforce_monotonic,
    load_piece_recordings,
    stack_features,
)
from rust_dtw import warping_path as rust_warping_path
from rust_dtw import warping_path_f32 as rust_warping_path_f32

SR = 22050
HOP = 1024
HOP_NM = 2048
DEFAULT_DTW_HOP = 2048
N_STACK = 17
WINDOW_SEC = 45.0
FEATURE_CACHE_DIR = ROOT / "audio_cache" / "features"
FEATURE_SCHEMA_VERSION = 1


# ---------------------------------------------------------------------------
# 1. Fast blind audio-only non-music / applause / silence detector
# ---------------------------------------------------------------------------

def _contiguous_runs(mask):
    """Return list of (start_idx, end_idx_exclusive) for True runs in 1D bool mask."""
    m = np.asarray(mask, dtype=bool)
    if len(m) == 0:
        return []
    padded = np.concatenate([[False], m, [False]])
    diff = np.diff(padded.astype(np.int8))
    starts = np.where(diff == 1)[0]
    ends = np.where(diff == -1)[0]
    return list(zip(starts.tolist(), ends.tolist()))


def analyze_nonmusic_audio(y, sr=SR, hop=2048):
    """Fast STFT-domain non-music detector catching both silence AND loud live applause.

    Uses STFT magnitude HPSS (~2s for a 40-min symphony vs ~60s for waveform HPSS),
    chroma entropy (diffuse pitch = non-tonal noise/applause), harmonic energy fraction,
    and spectral flatness.
    """
    S = np.abs(librosa.stft(y, n_fft=2048, hop_length=hop))
    S_harm, S_perc = librosa.decompose.hpss(S, margin=1.0)

    # Frame energy in dB relative to 99th percentile (robust against single mic pops)
    rms = librosa.feature.rms(S=S, frame_length=2048, hop_length=hop)[0]
    ref_rms = float(np.percentile(rms, 99)) + 1e-12
    rel_db = 20.0 * np.log10(np.maximum(rms, 1e-12) / ref_rms)

    # Harmonic energy fraction
    e_h = np.sum(S_harm * S_harm, axis=0)
    e_p = np.sum(S_perc * S_perc, axis=0)
    harm_frac = e_h / np.maximum(e_h + e_p, 1e-12)

    # Spectral flatness (high for broadband applause/noise, low for tonal music)
    flatness = librosa.feature.spectral_flatness(S=S)[0]

    # Chroma entropy on harmonic spectrogram (near 1.0 = flat/diffuse pitch = noise/applause)
    chroma = librosa.feature.chroma_stft(S=S_harm * S_harm, sr=sr)
    c_prob = chroma / np.maximum(np.sum(chroma, axis=0, keepdims=True), 1e-12)
    c_ent = -np.sum(c_prob * np.log(np.maximum(c_prob, 1e-12)), axis=0) / np.log(12.0)

    # Median-smooth over ~0.6s so brief orchestral cymbal crashes or snare hits aren't flagged
    width = max(3, int(round(0.6 * sr / hop)) | 1)
    db_s = median_filter(rel_db, size=width, mode="nearest")
    h_s = median_filter(harm_frac, size=width, mode="nearest")
    fl_s = median_filter(flatness, size=width, mode="nearest")
    ent_s = median_filter(c_ent, size=width, mode="nearest")

    # Quiet non-music (silence / soft hall ambiance) OR loud non-music (applause / crowd / speech)
    quiet_nm = (db_s <= -42.0) | ((db_s <= -28.0) & (ent_s >= 0.93))
    loud_nm = (ent_s >= 0.94) & (h_s <= 0.65) & (fl_s >= 0.001)
    nonmusic = quiet_nm | loud_nm

    times = np.arange(len(nonmusic), dtype=np.float64) * hop / sr
    return {
        "nonmusic": nonmusic,
        "quiet_nm": quiet_nm,
        "loud_nm": loud_nm,
        "rel_db": db_s,
        "harm_frac": h_s,
        "flatness": fl_s,
        "chroma_entropy": ent_s,
        "times": times,
        "hop": hop,
        "sr": sr,
        "duration": len(y) / sr,
    }


def _merge_runs_sec(runs_sec, max_gap_sec=1.5):
    if not runs_sec:
        return []
    merged = [list(runs_sec[0])]
    for s, e in runs_sec[1:]:
        if s - merged[-1][1] <= max_gap_sec:
            merged[-1][1] = max(merged[-1][1], e)
        else:
            merged.append([s, e])
    return [(s, e) for s, e in merged]


def detect_outer_music_bounds(analysis):
    """Find (sym_start, sym_end) trimming leading intro/applause/silence and trailing applause/silence.

    Never relies on target timestamps. Merges nearby non-music clusters separated by <= 1.5s
    so a brief cough or 'bravo' inside applause stays part of the applause cluster.
    """
    nm = analysis["nonmusic"]
    hop = analysis["hop"]
    sr = analysis["sr"]
    dur = analysis["duration"]

    raw_runs = [(s * hop / sr, e * hop / sr) for s, e in _contiguous_runs(nm) if (e - s) * hop / sr >= 0.4]
    clusters = _merge_runs_sec(raw_runs, max_gap_sec=1.5)

    sym_start = 0.0
    sym_end = dur

    # Leading non-music cluster (reaches within 2.5s of file start)
    if clusters and clusters[0][0] <= 2.5 and (clusters[0][1] - clusters[0][0]) >= 0.8:
        sym_start = clusters[0][1]

    # Trailing non-music cluster (reaches within 2.5s of file end, lasts >= 2.0s)
    if clusters and (dur - clusters[-1][1]) <= 2.5 and (clusters[-1][1] - clusters[-1][0]) >= 2.0:
        sym_end = clusters[-1][0]

    # Sanity guard: never trim away >80% of the file
    if sym_end - sym_start < max(5.0, 0.2 * dur):
        return 0.0, dur
    return float(sym_start), float(sym_end)


# ---------------------------------------------------------------------------
# 1b. Compact .npz feature cache (no WAV or HPSS files retained on disk!)
# ---------------------------------------------------------------------------

def feature_cache_path(youtube_id, cache_dir=FEATURE_CACHE_DIR):
    safe_id = youtube_id.replace("/", "_")
    return Path(cache_dir) / f"{safe_id}_sr{SR}_hop{HOP}.npz"


def _extract_chunk_worker(args):
    """Top-level picklable worker for multi-core chunked single-STFT feature extraction.

    Runs ONE STFT (hop=1024) + ONE spectrogram HPSS + ONE harmonic-only ISTFT per chunk
    (eliminating duplicate HPSS and percussive ISTFT) and slices off the ±pad overlap.
    """
    y_chunk, sr, hop, keep_f0, keep_f1 = args
    # Compute STFT ONCE at hop=1024 (2x fewer frames than librosa.effects.hpss default hop=512)
    D = librosa.stft(y_chunk, n_fft=2048, hop_length=hop)
    S = np.abs(D)
    S_harm, S_perc = librosa.decompose.hpss(S, margin=1.0)

    # Non-music / applause diagnostics computed from the SAME STFT+HPSS (zero duplicate HPSS!)
    rms = librosa.feature.rms(S=S, frame_length=2048, hop_length=hop)[0]
    e_h = np.sum(S_harm * S_harm, axis=0)
    e_p = np.sum(S_perc * S_perc, axis=0)
    harm_frac = e_h / np.maximum(e_h + e_p, 1e-12)
    flatness = librosa.feature.spectral_flatness(S=S)[0]
    c_stft = librosa.feature.chroma_stft(S=S_harm * S_harm, sr=sr)
    c_prob = c_stft / np.maximum(np.sum(c_stft, axis=0, keepdims=True), 1e-12)
    c_ent = -np.sum(c_prob * np.log(np.maximum(c_prob, 1e-12)), axis=0) / np.log(12.0)

    # Reconstruct ONLY harmonic waveform (skips percussive ISTFT completely!)
    phase = np.divide(D, S, out=np.zeros_like(D), where=S > 1e-12)
    y_harm = librosa.istft(S_harm * phase, hop_length=hop, length=len(y_chunk))

    chroma_raw = librosa.feature.chroma_cqt(y=y_harm, sr=sr, hop_length=hop)
    chroma = librosa.util.normalize(chroma_raw, axis=0)

    onset_raw = librosa.onset.onset_strength(y=y_chunk, sr=sr, hop_length=hop, n_fft=2048)

    mfcc = librosa.feature.mfcc(y=y_chunk, sr=sr, hop_length=hop, n_mfcc=20)[1:]
    mfcc = librosa.util.normalize(mfcc, axis=0)
    mfcc_delta = librosa.util.normalize(librosa.feature.delta(mfcc), axis=0)

    min_len = min(
        chroma.shape[1], len(onset_raw), mfcc.shape[1], mfcc_delta.shape[1],
        len(rms), len(harm_frac), len(flatness), len(c_ent),
    )
    f0 = max(0, min(keep_f0, min_len))
    f1 = max(f0, min(keep_f1, min_len))

    return (
        np.ascontiguousarray(chroma[:, f0:f1].T, dtype=np.float32),
        np.ascontiguousarray(onset_raw[f0:f1], dtype=np.float32),
        np.ascontiguousarray(np.vstack([mfcc[:, f0:f1], mfcc_delta[:, f0:f1]]).T, dtype=np.float32),
        np.ascontiguousarray(rms[f0:f1], dtype=np.float32),
        np.ascontiguousarray(harm_frac[f0:f1], dtype=np.float32),
        np.ascontiguousarray(flatness[f0:f1], dtype=np.float32),
        np.ascontiguousarray(c_ent[f0:f1], dtype=np.float32),
    )


def extract_recording_feature_bundle(y, *, sr=SR, hop=HOP, hop_nm=HOP_NM, extract_workers=None):
    """Extract compact full-recording features using multi-core chunked single-STFT HPSS.

    Never writes HPSS audio to disk. Splits long recordings into overlapping chunks
    across CPU cores so a 35-minute symphony extracts in ~15-25s instead of ~270s.
    """
    y_f32 = np.ascontiguousarray(y, dtype=np.float32)
    n_samples = len(y_f32)
    dur = n_samples / sr
    n_total_frames = 1 + n_samples // hop

    n_cpu = max(1, min(4, (os.cpu_count() or 2) // 2 or 1))
    n_workers = extract_workers if extract_workers is not None else n_cpu

    # Only chunk long recordings (>= 180s) where multiprocessing pays off cleanly
    if dur < 180.0 or n_workers <= 1:
        parts = [_extract_chunk_worker((y_f32, sr, hop, 0, n_total_frames))]
    else:
        n_chunks = min(max(n_workers, 4), max(2, int(dur // 120.0)))
        pad_frames = int(round(4.0 * sr / hop))  # 4s overlap eliminates seam artifacts
        edges = np.linspace(0, n_total_frames, n_chunks + 1, dtype=np.int64)
        tasks = []
        for idx in range(n_chunks):
            out_f0 = int(edges[idx])
            out_f1 = int(edges[idx + 1])
            pad_f0 = max(0, out_f0 - pad_frames)
            pad_f1 = min(n_total_frames, out_f1 + pad_frames)
            s0 = pad_f0 * hop
            s1 = min(n_samples, pad_f1 * hop)
            tasks.append((y_f32[s0:s1], sr, hop, out_f0 - pad_f0, out_f1 - pad_f0))
        with concurrent.futures.ProcessPoolExecutor(max_workers=min(n_workers, len(tasks))) as ex:
            parts = list(ex.map(_extract_chunk_worker, tasks))

    chroma_t = np.ascontiguousarray(np.vstack([p[0] for p in parts]), dtype=np.float32)
    onset_t = np.ascontiguousarray(np.concatenate([p[1] for p in parts]), dtype=np.float32)
    mfcc_t = np.ascontiguousarray(np.vstack([p[2] for p in parts]), dtype=np.float32)
    rms_all = np.concatenate([p[3] for p in parts]).astype(np.float64)
    hf_all = np.concatenate([p[4] for p in parts]).astype(np.float64)
    fl_all = np.concatenate([p[5] for p in parts]).astype(np.float64)
    ent_all = np.concatenate([p[6] for p in parts]).astype(np.float64)

    # Downsample non-music diagnostics to hop_nm (stride = hop_nm // hop) and median-filter
    stride = max(1, hop_nm // hop)
    rms_ds = rms_all[::stride]
    hf_ds = hf_all[::stride]
    fl_ds = fl_all[::stride]
    ent_ds = ent_all[::stride]

    ref_rms = float(np.percentile(rms_ds, 99)) + 1e-12
    rel_db = 20.0 * np.log10(np.maximum(rms_ds, 1e-12) / ref_rms)

    width = max(3, int(round(0.6 * sr / hop_nm)) | 1)
    db_s = median_filter(rel_db, size=width, mode="nearest")
    h_s = median_filter(hf_ds, size=width, mode="nearest")
    fl_s = median_filter(fl_ds, size=width, mode="nearest")
    ent_s = median_filter(ent_ds, size=width, mode="nearest")

    quiet_nm = (db_s <= -42.0) | ((db_s <= -28.0) & (ent_s >= 0.93))
    loud_nm = (ent_s >= 0.94) & (h_s <= 0.65) & (fl_s >= 0.001)
    nonmusic = quiet_nm | loud_nm

    return {
        "chroma": chroma_t,
        "onset_raw": onset_t,
        "mfcc": mfcc_t,
        "nm_nonmusic": np.asarray(nonmusic, dtype=bool),
        "nm_rel_db": np.asarray(db_s, dtype=np.float32),
        "duration_sec": float(dur),
        "sr": int(sr),
        "hop": int(hop),
        "hop_nm": int(hop_nm),
        "schema_version": FEATURE_SCHEMA_VERSION,
    }


def save_feature_bundle(bundle, path):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp.npz")
    np.savez_compressed(
        tmp,
        chroma=bundle["chroma"],
        onset_raw=bundle["onset_raw"],
        mfcc=bundle["mfcc"],
        nm_nonmusic=bundle["nm_nonmusic"],
        nm_rel_db=bundle["nm_rel_db"],
        duration_sec=np.float64(bundle["duration_sec"]),
        sr=np.int32(bundle["sr"]),
        hop=np.int32(bundle["hop"]),
        hop_nm=np.int32(bundle["hop_nm"]),
        schema_version=np.int32(bundle["schema_version"]),
    )
    tmp.replace(path)
    return path


def load_feature_bundle(path):
    with np.load(path, allow_pickle=False) as d:
        if int(d["schema_version"]) != FEATURE_SCHEMA_VERSION:
            raise ValueError(f"Unsupported feature cache schema in {path}")
        return {
            "chroma": np.asarray(d["chroma"], dtype=np.float32),
            "onset_raw": np.asarray(d["onset_raw"], dtype=np.float32),
            "mfcc": np.asarray(d["mfcc"], dtype=np.float32),
            "nm_nonmusic": np.asarray(d["nm_nonmusic"], dtype=bool),
            "nm_rel_db": np.asarray(d["nm_rel_db"], dtype=np.float32),
            "duration_sec": float(d["duration_sec"]),
            "sr": int(d["sr"]),
            "hop": int(d["hop"]),
            "hop_nm": int(d["hop_nm"]),
            "schema_version": int(d["schema_version"]),
        }


def bundle_to_nonmusic_analysis(bundle):
    return {
        "nonmusic": bundle["nm_nonmusic"],
        "rel_db": bundle["nm_rel_db"].astype(np.float64),
        "hop": bundle["hop_nm"],
        "sr": bundle["sr"],
        "duration": bundle["duration_sec"],
    }


def ensure_recording_features(
    youtube_id,
    *,
    cache_dir=FEATURE_CACHE_DIR,
    audio_cache_dir=ROOT / "audio_cache",
    remove_source_audio=True,
):
    """Return compact feature bundle for `youtube_id`.

    On cache hit: loads the small (~5-8 MB) .npz file in milliseconds with zero audio I/O.
    On cache miss: uses any existing cached WAV or downloads into a temporary directory,
    computes features in RAM (no HPSS .npy written!), saves the .npz atomically, and
    deletes the temporary/downloaded WAV & compressed audio files immediately.
    """
    fpath = feature_cache_path(youtube_id, cache_dir=cache_dir)
    if fpath.exists() and fpath.stat().st_size > 0:
        return load_feature_bundle(fpath), fpath, True

    # Check if a legacy WAV already exists in audio_cache; otherwise download to a temp dir
    legacy_wav, aid = cache_wav_path(youtube_id, cache_dir=audio_cache_dir)
    if legacy_wav.exists() and legacy_wav.stat().st_size > 0:
        y, _ = librosa.load(str(legacy_wav), sr=SR)
        bundle = extract_recording_feature_bundle(y, sr=SR, hop=HOP, hop_nm=HOP_NM)
        del y
        save_feature_bundle(bundle, fpath)
        if remove_source_audio:
            for ext in ("wav", "m4a", "webm", "opus"):
                p = Path(audio_cache_dir) / f"{aid}.{ext}"
                if p.exists():
                    try:
                        p.unlink()
                    except OSError:
                        pass
        return bundle, fpath, False

    with tempfile.TemporaryDirectory(prefix="mw_dtw_audio_") as tmp_dir:
        wav_str = ensure_wav(youtube_id, cache_dir=tmp_dir, keep_m4a=False)
        y, _ = librosa.load(wav_str, sr=SR)
        bundle = extract_recording_feature_bundle(y, sr=SR, hop=HOP, hop_nm=HOP_NM)
        del y
        save_feature_bundle(bundle, fpath)
    # TemporaryDirectory automatically deletes all downloaded audio & WAV files here!
    return bundle, fpath, False


def slice_bundle_features(bundle, start_sec, end_sec, *, onset_weight=10.0, target_hop=HOP):
    """Slice (chroma_onset10_base, mfcc_base, actual_start_sec) from a cached feature bundle.

    When `target_hop == 2048` (2x cached hop=1024), downsamples by averaging adjacent
    frame pairs (with L2 chroma renormalization & max-pooled onset peaks) in ~1ms.
    """
    sr = bundle["sr"]
    src_hop = bundle["hop"]
    factor = max(1, int(round(target_hop / src_hop)))
    if target_hop != src_hop * factor:
        raise ValueError(f"target_hop={target_hop} must be an integer multiple of cached hop={src_hop}")

    n_total = len(bundle["chroma"])
    f0 = max(0, min(n_total - factor, int(round(start_sec * sr / src_hop))))
    # Align f0 to factor boundary for clean frame spacing
    f0 = (f0 // factor) * factor
    f1 = max(f0 + 2 * factor, min(n_total, int(round(end_sec * sr / src_hop))))
    usable = ((f1 - f0) // factor) * factor
    f1 = f0 + usable
    actual_start = f0 * src_hop / sr

    chroma = bundle["chroma"][f0:f1].astype(np.float64)
    onset = bundle["onset_raw"][f0:f1].astype(np.float64)
    mfcc = bundle["mfcc"][f0:f1].astype(np.float64)

    if factor > 1:
        n_out = usable // factor
        chroma = chroma.reshape(n_out, factor, chroma.shape[1]).mean(axis=1)
        c_norms = np.linalg.norm(chroma, axis=1, keepdims=True)
        valid = c_norms[:, 0] > 1e-8
        chroma[valid] = chroma[valid] / c_norms[valid]
        onset = onset.reshape(n_out, factor).max(axis=1)
        mfcc = mfcc.reshape(n_out, factor, mfcc.shape[1]).mean(axis=1)

    onset = (onset / (float(np.max(onset)) + 1e-8)) * onset_weight
    base = np.ascontiguousarray(np.hstack([chroma, onset[:, None]]), dtype=np.float64)
    mfcc = np.ascontiguousarray(mfcc, dtype=np.float64)
    return base, mfcc, actual_start


def slice_ref_block_from_bundle(rec, bundle, block, pad_pre=0.5, final_decay_sec=3.5, target_hop=HOP):
    """Slice a movement block's features directly from a reference's compact .npz bundle.

    Always ignores the final end sentinel ts[-1] (handles 60s tails & 9999 cleanly).
    """
    off = float(rec["offset"])
    rows_all = rec["rows"]
    musical_rows = rows_all[:-1] if len(rows_all) >= 2 else rows_all
    m0, m1 = block["mix_start"], block["mix_end"]
    rows = [r for r in musical_rows if m0 <= int(r["mix"]) <= m1]
    if not rows:
        raise ValueError(f"Rec {rec['recording_id']} has no bars in mix {m0}..{m1}")

    t0_abs = off + float(rows[0]["t"])
    t1_abs = off + float(rows[-1]["t"]) + (final_decay_sec if block["is_final_block"] else 2.0)
    start_sec = max(0.0, t0_abs - pad_pre)
    end_sec = min(bundle["duration_sec"], t1_abs)
    base, mfcc, actual_start = slice_bundle_features(bundle, start_sec, end_sec, target_hop=target_hop)
    rel_rows = [
        {"mix": int(r["mix"]), "t": float(r["t"]) + off - actual_start}
        for r in rows
    ]
    return base, mfcc, rel_rows, actual_start


# ---------------------------------------------------------------------------
# 2. Automatic movement-break detection (from references) & target matching
# ---------------------------------------------------------------------------

def detect_reference_movement_breaks(ref_recs, min_gap_sec=6.0, min_ratio=4.0):
    """Automatically detect inter-movement mix boundaries from reference timestamps.

    Ignores the final entry ts[-1] (end sentinel / 9999). A break at mix_end -> mix_next
    requires a large gap relative to neighboring bars (>= min_gap_sec AND >= min_ratio * local_med).
    Returns sorted list of (mix_end_of_prev_mvt, mix_start_of_next_mvt).
    """
    candidate_votes = {}
    per_ref_gaps = []

    for rec in ref_recs:
        rows = rec["rows"]
        # Use only musical bar downbeats 0 .. N-2 (never ts[-1] end sentinel!)
        n_mus = max(0, len(rows) - 1)
        if n_mus < 25:
            per_ref_gaps.append({})
            continue
        ts = np.array([float(r["t"]) for r in rows[:n_mus]], dtype=np.float64)
        dts = np.diff(ts)
        ref_map = {}
        for i in range(10, len(dts) - 10):
            # Local neighborhood median excluding the candidate bar itself
            lo = max(0, i - 8)
            hi = min(len(dts), i + 9)
            nbrs = np.concatenate([dts[lo:i], dts[i + 1 : hi]])
            loc_med = float(np.median(nbrs)) if len(nbrs) else 1.0
            dt = float(dts[i])
            ratio = dt / max(loc_med, 0.25)
            key = (int(rows[i]["mix"]), int(rows[i + 1]["mix"]))
            # Only non-repeat forward transitions (mix_next == mix_prev + 1)
            if key[1] != key[0] + 1:
                continue
            ref_map[key] = (dt, ratio)
            if dt >= min_gap_sec and ratio >= min_ratio:
                candidate_votes[key] = candidate_votes.get(key, 0) + 1
        per_ref_gaps.append(ref_map)

    if not candidate_votes:
        return []

    n_refs = len(ref_recs)
    accepted = []
    for key, votes in sorted(candidate_votes.items()):
        # Confirm break: either >= half of refs hit strong threshold, OR at least 1 hit
        # strong threshold and another ref also shows a notable pause (>=2.5s & >=2.5x)
        if n_refs == 1:
            ok = votes >= 1
        else:
            soft_support = sum(
                1 for rm in per_ref_gaps
                if key in rm and rm[key][0] >= 2.5 and rm[key][1] >= 2.5
            )
            ok = (votes >= max(1, (n_refs + 1) // 2)) or (votes >= 1 and soft_support >= max(2, (n_refs + 1) // 2))
        if ok:
            # Enforce minimum separation of 30 bars between movement breaks
            if not accepted or (key[0] - accepted[-1][0]) >= 30:
                accepted.append(key)
    return accepted


def build_movement_mix_ranges(ref_recs, breaks):
    """Build list of (name, mix_start, mix_end) ranges covering all bars."""
    all_mixes = [int(r["mix"]) for rec in ref_recs for r in rec["rows"]]
    min_mix, max_mix = min(all_mixes), max(all_mixes)
    if not breaks:
        return [("M1", min_mix, max_mix)]
    ranges = []
    cur = min_mix
    for idx, (m_end, m_next) in enumerate(breaks, start=1):
        ranges.append((f"M{idx}", cur, m_end))
        cur = m_next
    ranges.append((f"M{len(breaks) + 1}", cur, max_mix))
    return ranges


def detect_target_movement_blocks(analysis, ref_recs, mvt_ranges):
    """Map reference movement ranges onto target audio crops using non-music valleys
    (silence OR applause!) guided by reference expected cumulative fractions.

    If a break has no matching valley on the target (e.g. true attacca), automatically
    merges those two adjacent movements into one alignment block!
    Returns list of dicts: {'name', 'mix_start', 'mix_end', 'crop_start', 'crop_end',
                            'sound_start', 'sound_end', 'is_final_block'}.
    """
    sym_start, sym_end = detect_outer_music_bounds(analysis)
    sym_dur = sym_end - sym_start
    dur = analysis["duration"]

    if len(mvt_ranges) == 1:
        name, m0, m1 = mvt_ranges[0]
        return [{
            "name": name,
            "mix_start": m0,
            "mix_end": m1,
            "crop_start": max(0.0, sym_start - 0.8),
            "crop_end": min(dur, sym_end + 1.5),
            "sound_start": sym_start,
            "sound_end": sym_end,
            "is_final_block": True,
        }]

    # Expected fractional break positions from references (using ts[-2] as musical end!)
    n_breaks = len(mvt_ranges) - 1
    expected_fracs = [[] for _ in range(n_breaks)]
    for rec in ref_recs:
        rows = rec["rows"]
        t_end = float(rows[-2]["t"]) + 3.0 if len(rows) >= 2 else float(rows[-1]["t"])
        if t_end <= 1.0:
            continue
        for b_idx in range(n_breaks):
            m_end = mvt_ranges[b_idx][2]
            idxs = [i for i, r in enumerate(rows[:-1]) if int(r["mix"]) <= m_end]
            if idxs and idxs[-1] + 1 < len(rows) - 1:
                i_last = idxs[-1]
                mid = 0.5 * (float(rows[i_last]["t"]) + float(rows[i_last + 1]["t"]))
                expected_fracs[b_idx].append(mid / t_end)

    target_expected = [
        sym_start + (float(np.mean(f)) if f else (b_idx + 1) / len(mvt_ranges)) * sym_dur
        for b_idx, f in enumerate(expected_fracs)
    ]

    # Collect all internal non-music valleys (silence OR applause >= 0.25s)
    hop = analysis["hop"]
    sr = analysis["sr"]
    rel_db = analysis["rel_db"]
    valleys = []
    for s_f, e_f in _contiguous_runs(analysis["nonmusic"]):
        t0, t1 = s_f * hop / sr, e_f * hop / sr
        if t0 > sym_start + 30.0 and t1 < sym_end - 30.0 and (t1 - t0) >= 0.25:
            min_db = float(np.min(rel_db[s_f:e_f]))
            valleys.append((t0, t1, t1 - t0, min_db))
    # Also include merged applause clusters (separated by <= 1.0s) as candidate breaks
    merged_v = _merge_runs_sec([(v[0], v[1]) for v in valleys], max_gap_sec=1.0)
    for t0, t1 in merged_v:
        f0, f1 = int(t0 * sr / hop), max(int(t0 * sr / hop) + 1, int(t1 * sr / hop))
        min_db = float(np.min(rel_db[f0:min(len(rel_db), f1)]))
        valleys.append((t0, t1, t1 - t0, min_db))

    search_tol = max(45.0, 0.08 * sym_dur)
    picked_breaks = []  # None if attacca / no valley found
    prev_end = sym_start
    for b_idx, exp_t in enumerate(target_expected):
        cands = [
            v for v in valleys
            if abs(0.5 * (v[0] + v[1]) - exp_t) <= search_tol and v[0] > prev_end + 30.0
        ]
        if not cands:
            picked_breaks.append(None)
        else:
            best = max(
                cands,
                key=lambda v: min(v[2], 8.0) - 0.05 * abs(0.5 * (v[0] + v[1]) - exp_t) - 0.08 * v[3],
            )
            picked_breaks.append((best[0], best[1]))
            prev_end = best[1]

    # Assemble blocks, automatically merging adjacent movements where break is None (attacca)
    blocks = []
    cur_name = mvt_ranges[0][0]
    cur_m0 = mvt_ranges[0][1]
    cur_m1 = mvt_ranges[0][2]
    cur_sound_start = sym_start
    prev_gap_start = 0.0

    for b_idx in range(n_breaks):
        brk = picked_breaks[b_idx]
        nxt_name, nxt_m0, nxt_m1 = mvt_ranges[b_idx + 1]
        if brk is None:
            # Merge attacca movements into one alignment block
            cur_name = f"{cur_name}+{nxt_name}"
            cur_m1 = nxt_m1
        else:
            gap_start, gap_end = brk
            pad_pre = 0.8 if not blocks else min(0.8, 0.45 * (cur_sound_start - prev_gap_start))
            pad_post = min(1.0, 0.45 * (gap_end - gap_start))
            blocks.append({
                "name": cur_name,
                "mix_start": cur_m0,
                "mix_end": cur_m1,
                "crop_start": max(0.0, cur_sound_start - pad_pre),
                "crop_end": min(dur, gap_start + pad_post),
                "sound_start": cur_sound_start,
                "sound_end": gap_start,
                "is_final_block": False,
            })
            prev_gap_start = gap_start
            cur_name = nxt_name
            cur_m0 = nxt_m0
            cur_m1 = nxt_m1
            cur_sound_start = gap_end

    pad_pre = 0.8 if not blocks else min(0.8, 0.45 * (cur_sound_start - prev_gap_start))
    blocks.append({
        "name": cur_name,
        "mix_start": cur_m0,
        "mix_end": cur_m1,
        "crop_start": max(0.0, cur_sound_start - pad_pre),
        "crop_end": min(dur, sym_end + 1.5),
        "sound_start": cur_sound_start,
        "sound_end": sym_end,
        "is_final_block": True,
    })
    return blocks


# ---------------------------------------------------------------------------
# 3. Safe reference slicing (always ignores ts[-1] end sentinel / 9999!)
# ---------------------------------------------------------------------------

def slice_ref_block(rec, y_full, block, pad_pre=0.5, final_decay_sec=3.5):
    """Slice a movement block from a reference recording.

    For the final block, ALWAYS drops the end sentinel ts[-1] from alignment and
    crops at ts[-2] + final_decay_sec so 60s tails or t=9999 never distort DTW.
    """
    off = float(rec["offset"])
    rows_all = rec["rows"]
    # Musical rows exclude the very last end sentinel of the piece!
    musical_rows = rows_all[:-1] if len(rows_all) >= 2 else rows_all
    m0, m1 = block["mix_start"], block["mix_end"]
    rows = [r for r in musical_rows if m0 <= int(r["mix"]) <= m1]
    if not rows:
        raise ValueError(f"Rec {rec['recording_id']} has no bars in mix {m0}..{m1}")

    t0_abs = off + float(rows[0]["t"])
    if block["is_final_block"]:
        t1_abs = off + float(rows[-1]["t"]) + final_decay_sec
    else:
        # Use a short pad after the last bar of this movement (never extending into pause/applause)
        t1_abs = off + float(rows[-1]["t"]) + 2.0

    s0 = max(0, int(round((t0_abs - pad_pre) * SR)))
    s1 = min(len(y_full), int(round(t1_abs * SR)))
    actual_start = s0 / SR
    rel_rows = [
        {"mix": int(r["mix"]), "t": float(r["t"]) + off - actual_start}
        for r in rows
    ]
    return y_full[s0:s1], rel_rows, actual_start


# ---------------------------------------------------------------------------
# 4. Repeat-variant synthesis, N-ref template building, and N-way Huber fusion
# ---------------------------------------------------------------------------

def synthesize_no_repeat_variant(base, rows, *, sr=SR, hop_length=HOP):
    """If `rows` contains a musical repeat (backward mix jump), synthesize the
    no-repeat feature timeline and row list by excising the first pass + 1st ending.
    Returns (nr_base, nr_rows) or None if no backward repeat jump exists.
    """
    mixes = [int(r["mix"]) for r in rows]
    jump_idx = next((i for i in range(1, len(mixes)) if mixes[i] < mixes[i - 1]), None)
    if jump_idx is None:
        return None
    # Locate start of first pass (first occurrence of mixes[jump_idx]) and end of 1st pass
    repeat_target_mix = mixes[jump_idx]
    first_start = next((i for i in range(jump_idx) if mixes[i] == repeat_target_mix), None)
    if first_start is None:
        return None
    # Keep 0 .. first_start-1, then skip straight to jump_idx .. end!
    # (Using the 2nd pass audio which transitions naturally into the 2nd ending!)
    keep_indices = list(range(0, first_start)) + list(range(jump_idx, len(rows)))
    frame_rate = sr / hop_length
    dur = (len(base) - 1) / frame_rate
    times = np.array([float(r["t"]) for r in rows], dtype=np.float64)

    chunks = []
    lead_n = max(0, int(round(times[0] * frame_rate)))
    if lead_n > 0:
        chunks.append(base[:lead_n])
    cur = lead_n
    nr_rows = []
    for pos, idx in enumerate(keep_indices):
        nr_rows.append({"mix": mixes[idx], "t": float(cur / frame_rate)})
        t0 = times[idx]
        t1 = times[idx + 1] if idx + 1 < len(rows) else min(dur, t0 + 1.0)
        f0 = int(np.clip(round(t0 * frame_rate), 0, len(base) - 1))
        f1 = int(np.clip(round(t1 * frame_rate), f0 + 1, len(base)))
        seg = base[f0:f1]
        chunks.append(seg)
        cur += len(seg)
    return np.ascontiguousarray(np.vstack(chunks), dtype=np.float64), nr_rows


def _sample_span(base, t_start, t_end, n_out, frame_rate):
    if n_out <= 0:
        return np.empty((0, base.shape[1]), dtype=np.float64)
    n_b = len(base)
    if n_out == 1:
        f_pos = np.array([np.clip(t_start * frame_rate, 0.0, n_b - 1.0)])
    else:
        ts = np.linspace(t_start, t_end, n_out, endpoint=False)
        f_pos = np.clip(ts * frame_rate, 0.0, n_b - 1.0)
    f0 = np.floor(f_pos).astype(np.int64)
    f1 = np.minimum(f0 + 1, n_b - 1)
    alpha = (f_pos - f0)[:, None]
    return (1.0 - alpha) * base[f0] + alpha * base[f1]


def build_nref_timelines_and_template(
    winner_base,
    winner_rows,
    ref_bases,
    ref_rows_list,
    *,
    sr=SR,
    hop_length=HOP,
    renormalize_chroma=True,
    tail_sec=1.5,
):
    """Repeat-match every reference to `winner_rows`'s exact mix sequence AND build
    an L2-normalized N-reference canonical average-tempo base feature template.

    Returns:
      matched_bases: list of (N_k, D) arrays (one per reference)
      matched_rows_list: list of row lists (each length M)
      has_ref_matrix: (K, M) bool array (True where ref k genuinely played bar i)
      canon_base: (N_c, D) float64 canonical template base features
      canon_rows: list of M dicts
    """
    frame_rate = sr / hop_length
    m_count = len(winner_rows)
    k_refs = len(ref_bases)
    w_mixes = [int(r["mix"]) for r in winner_rows]
    w_times = np.array([float(r["t"]) for r in winner_rows], dtype=np.float64)
    w_dur = (len(winner_base) - 1) / frame_rate

    # Precompute bar intervals per reference
    ref_bar_maps = []
    for base, rows in zip(ref_bases, ref_rows_list):
        dur = (len(base) - 1) / frame_rate
        ts = np.array([float(r["t"]) for r in rows], dtype=np.float64)
        bmap = {}
        for idx, r in enumerate(rows):
            t0 = ts[idx]
            if idx + 1 < len(rows):
                dt = max(ts[idx + 1] - t0, 1.0 / frame_rate)
            else:
                dt = tail_sec
            t1 = min(dur, t0 + dt)
            bmap.setdefault(int(r["mix"]), []).append((t0, t1))
        ref_bar_maps.append(bmap)

    # Match each winner bar occurrence to each reference
    has_ref = np.zeros((k_refs, m_count), dtype=bool)
    matched_spans = [[None] * m_count for _ in range(k_refs)]
    seen = {}
    for i, mx in enumerate(w_mixes):
        occ = seen.get(mx, 0)
        seen[mx] = occ + 1
        for k in range(k_refs):
            cands = ref_bar_maps[k].get(mx)
            if cands:
                matched_spans[k][i] = cands[occ] if occ < len(cands) else cands[-1]
                has_ref[k, i] = True

    # Build per-reference repeat-matched base arrays
    matched_bases = []
    matched_rows_list = []
    for k in range(k_refs):
        # Fast path: identical mix sequence -> reuse original base & rows verbatim!
        if [int(r["mix"]) for r in ref_rows_list[k]] == w_mixes:
            matched_bases.append(ref_bases[k])
            matched_rows_list.append(ref_rows_list[k])
            continue

        lead_k = max(0.0, float(ref_rows_list[k][0]["t"]))
        n_lead = max(0, int(round(lead_k * frame_rate)))
        chunks = []
        if n_lead > 0:
            chunks.append(_sample_span(ref_bases[k], 0.0, lead_k, n_lead, frame_rate))
        cur = n_lead
        m_rows = []
        for i in range(m_count):
            m_rows.append({"mix": w_mixes[i], "t": float(cur / frame_rate)})
            if has_ref[k, i]:
                t0, t1 = matched_spans[k][i]
                dt = max(t1 - t0, 1.0 / frame_rate)
                n_f = max(1, int(round(dt * frame_rate)))
                chunks.append(_sample_span(ref_bases[k], t0, t1, n_f, frame_rate))
            else:
                wt0 = w_times[i]
                wt1 = min(w_dur, w_times[i + 1]) if i + 1 < m_count else min(w_dur, wt0 + tail_sec)
                dt = max(wt1 - wt0, 1.0 / frame_rate)
                n_f = max(1, int(round(dt * frame_rate)))
                chunks.append(_sample_span(winner_base, wt0, wt1, n_f, frame_rate))
            cur += n_f
        matched_bases.append(np.ascontiguousarray(np.vstack(chunks), dtype=np.float64))
        matched_rows_list.append(m_rows)

    # Build N-reference canonical average-tempo template
    lead_c = float(np.mean([max(0.0, float(rows[0]["t"])) for rows in ref_rows_list]))
    n_lead_c = max(0, int(round(lead_c * frame_rate)))
    c_chunks = []
    if n_lead_c > 0:
        acc_lead = np.zeros((n_lead_c, winner_base.shape[1]), dtype=np.float64)
        for k in range(k_refs):
            lk = max(0.0, float(ref_rows_list[k][0]["t"]))
            acc_lead += _sample_span(ref_bases[k], 0.0, lk, n_lead_c, frame_rate)
        c_chunks.append(acc_lead / k_refs)

    cur_c = n_lead_c
    canon_rows = []
    for i in range(m_count):
        canon_rows.append({"mix": w_mixes[i], "t": float(cur_c / frame_rate)})
        active_ks = [k for k in range(k_refs) if has_ref[k, i]]
        if active_ks:
            dts = [max(matched_spans[k][i][1] - matched_spans[k][i][0], 1.0 / frame_rate) for k in active_ks]
            n_c = max(1, int(round(float(np.mean(dts)) * frame_rate)))
            acc = np.zeros((n_c, winner_base.shape[1]), dtype=np.float64)
            for k in active_ks:
                t0, t1 = matched_spans[k][i]
                acc += _sample_span(ref_bases[k], t0, t1, n_c, frame_rate)
            c_chunks.append(acc / len(active_ks))
        else:
            wt0 = w_times[i]
            wt1 = min(w_dur, w_times[i + 1]) if i + 1 < m_count else min(w_dur, wt0 + tail_sec)
            n_c = max(1, int(round(max(wt1 - wt0, 1.0 / frame_rate) * frame_rate)))
            c_chunks.append(_sample_span(winner_base, wt0, wt1, n_c, frame_rate))
        cur_c += n_c

    canon_base = np.ascontiguousarray(np.vstack(c_chunks), dtype=np.float64)
    if renormalize_chroma and canon_base.shape[1] >= 12:
        ch = canon_base[:, :12]
        norms = np.linalg.norm(ch, axis=1, keepdims=True)
        valid = norms[:, 0] > 1e-8
        ch[valid] = ch[valid] / norms[valid]
        canon_base[:, :12] = ch

    return matched_bases, matched_rows_list, has_ref, canon_base, canon_rows


def huber_fuse_many(pred_matrix, valid_mask=None, delta=0.12, iters=6):
    """Outlier-resistant N-way Huber M-estimator across K predictions per bar.

    pred_matrix: (K, M) float64 array
    valid_mask: optional (K, M) bool array (True = include this estimate for bar i)
    """
    k_count, m_count = pred_matrix.shape
    if valid_mask is None:
        valid_mask = np.ones((k_count, m_count), dtype=bool)
    out = np.zeros(m_count, dtype=np.float64)
    for i in range(m_count):
        vals = pred_matrix[valid_mask[:, i], i]
        if len(vals) == 0:
            vals = pred_matrix[:, i]
        if len(vals) == 1:
            out[i] = vals[0]
            continue
        est = float(np.median(vals))
        for _ in range(iters):
            res = np.abs(vals - est)
            w = np.where(res <= delta, 1.0, delta / (res + 1e-12))
            est = float(np.sum(w * vals) / np.sum(w))
        out[i] = est
    return enforce_monotonic(out)


# ---------------------------------------------------------------------------
# 5. End-to-end multi-core piece sync
# ---------------------------------------------------------------------------

def load_piece_from_db(piece_id, rec_ids=None):
    """Load piece metadata + recordings directly from local MySQL via PHP config."""
    php = (
        "$m=new mysqli(DB_HOST,DB_USER,DB_PASSWORD,DB_NAME);"
        "$m->set_charset('utf8mb4');"
        "$hasSync=$m->query(\"SHOW COLUMNS FROM recordings LIKE 'sync_source'\")->num_rows>0;"
        "$syncCol=$hasSync?',sync_source':'';"
        f"$p=$m->query('SELECT p.piece_id,p.piece_name,c.composer_last FROM pieces p JOIN composers c ON p.composer_id=c.composer_id WHERE p.piece_id={int(piece_id)}')->fetch_assoc();"
        f"$ma=$m->query('SELECT metric_arr_id,instrument_id FROM metric_arr WHERE piece_id={int(piece_id)} ORDER BY (instrument_id=39) DESC, metric_arr_id ASC LIMIT 1')->fetch_assoc();"
        f"$rs=$m->query(\"SELECT recording_id,youtube_id,offset_js,conductor_name,ensemble_name,year{{$syncCol}},times_arr_data FROM recordings WHERE piece_id={int(piece_id)} AND times_arr_data IS NOT NULL AND LENGTH(times_arr_data)>50 ORDER BY recording_id\");"
        "$recs=[];while($r=$rs->fetch_assoc()){$recs[]=$r;}"
        "echo json_encode(['piece'=>$p,'part'=>$ma,'recordings'=>$recs]);"
    )
    out = subprocess.run(
        ["php", "-r", f"require 'phpfiles/config.php';{php}"],
        capture_output=True, text=True, cwd=str(ROOT), check=True,
    )
    data = json.loads(out.stdout)
    piece = data["piece"]
    piece["parts"] = [{"metric_arr_id": int(data["part"]["metric_arr_id"])}]
    recs = {}
    for r in data["recordings"]:
        rid = int(r["recording_id"])
        if rec_ids is None or rid in rec_ids:
            recs[rid] = {
                "recording_id": rid,
                "youtube_id": r["youtube_id"],
                "offset": float(r["offset_js"] or 0.0),
                "conductor": r.get("conductor_name") or "",
                "ensemble": r.get("ensemble_name") or "",
                "sync_source": r.get("sync_source") or "manual",
                "rows": json.loads(r["times_arr_data"]),
            }
    return piece, recs


def filter_reference_recordings(recs_map, target_youtube_id, *, explicit_ref_ids=None, include_dtw=False):
    """Select eligible reference recordings, excluding the target and DTW-generated recordings."""
    skipped_dtw = []
    eligible = []
    for rec in recs_map.values():
        if rec["youtube_id"] == target_youtube_id:
            continue
        is_dtw = (rec.get("sync_source") or "manual") == "dtw"
        if is_dtw and not include_dtw:
            skipped_dtw.append(rec["recording_id"])
            continue
        eligible.append(rec)

    if explicit_ref_ids and skipped_dtw and not include_dtw:
        raise ValueError(
            f"Explicit --refs included DTW-generated recording(s) {skipped_dtw}. "
            "DTW-generated recordings are excluded as references by default (pass --include-dtw to override)."
        )
    return eligible, skipped_dtw


def sync_piece(
    piece_id,
    target_youtube_id,
    *,
    ref_ids=None,
    max_refs=6,
    from_db=False,
    include_dtw=False,
    dtw_hop=DEFAULT_DTW_HOP,
    workers=None,
    run_mfcc=None,
    write_preview=True,
    out_dir=None,
):
    t_start = time.time()
    n_workers = workers or min(6, max(2, (os.cpu_count() or 4) - 1))
    dtw_stack = 9 if dtw_hop == 2048 else (17 if dtw_hop == 1024 else max(3, int(round(0.75 * SR / dtw_hop)) | 1))

    if from_db:
        piece, recs_map = load_piece_from_db(piece_id, set(ref_ids) if ref_ids else None)
    else:
        piece, recs_map = load_piece_recordings(piece_id, set(ref_ids) if ref_ids else None)

    ref_list, skipped_dtw = filter_reference_recordings(
        recs_map, target_youtube_id, explicit_ref_ids=ref_ids, include_dtw=include_dtw
    )
    if skipped_dtw:
        print(f"  Excluded DTW-generated recording(s) from reference pool: {skipped_dtw}", flush=True)
    if not ref_list:
        raise RuntimeError(f"No manual reference recordings found for piece {piece_id}")
    if len(ref_list) > max_refs:
        ref_list = ref_list[:max_refs]

    # When 2+ references are fused, cross-reference disagreement replaces MFCC by default (faster!).
    # Single-reference runs keep MFCC verification ON automatically.
    do_mfcc = (len(ref_list) == 1) if run_mfcc is None else bool(run_mfcc)

    metric_arr_id = str(piece["parts"][0]["metric_arr_id"])
    print(
        f"=== Multi-Ref Sync: Piece {piece_id} ({piece['composer_last']} - {piece['piece_name']}) ===\n"
        f"  Target: {target_youtube_id} | Refs ({len(ref_list)}): "
        f"{[(r['recording_id'], r['conductor'] or r['youtube_id']) for r in ref_list]}\n"
        f"  DTW: hop={dtw_hop}, stack={dtw_stack}, f32_avx2=True, mfcc={do_mfcc} | Workers: {n_workers} | metric_arr_id={metric_arr_id}",
        flush=True,
    )

    # 1. Load or extract compact .npz feature bundles (auto-deletes WAV/m4a/webm; zero HPSS on disk!)
    all_yids = [target_youtube_id] + [r["youtube_id"] for r in ref_list]
    bundles = {}
    hits = 0
    for yid in all_yids:
        t_f = time.time()
        bundle, fpath, was_hit = ensure_recording_features(yid)
        bundles[yid] = bundle
        if was_hit:
            hits += 1
        sz_mb = fpath.stat().st_size / (1024 * 1024)
        print(
            f"  Features {'[CACHE HIT]' if was_hit else '[EXTRACTED]'} {yid}: "
            f"{bundle['duration_sec']:.1f}s ({sz_mb:.1f} MB .npz) in {time.time()-t_f:.1f}s",
            flush=True,
        )
    tgt_bundle = bundles[target_youtube_id]
    tgt_dur = tgt_bundle["duration_sec"]
    print(f"  All {len(bundles)} feature bundles ready ({hits} cache hits) in {time.time()-t_start:.1f}s", flush=True)

    # 2. Blind non-music/applause analysis on target (from cached bundle) + auto movement detection
    analysis = bundle_to_nonmusic_analysis(tgt_bundle)
    breaks = detect_reference_movement_breaks(ref_list)
    mvt_ranges = build_movement_mix_ranges(ref_list, breaks)
    blocks = detect_target_movement_blocks(analysis, ref_list, mvt_ranges)
    print(
        f"  Target audio analysis: ref_breaks={len(breaks)} -> {len(blocks)} alignment block(s):",
        flush=True,
    )
    for blk in blocks:
        print(
            f"    {blk['name']:8s} mix {blk['mix_start']}..{blk['mix_end']} | "
            f"crop {blk['crop_start']:.2f}..{blk['crop_end']:.2f}s "
            f"(sound {blk['sound_start']:.2f}..{blk['sound_end']:.2f}s)",
            flush=True,
        )

    # Process each block (slicing compact features in milliseconds + parallel AVX2 Rust DTW!)
    all_abs_records = []
    block_reports = []

    for blk in blocks:
        t_b = time.time()
        print(f"\n--- Block {blk['name']} (mix {blk['mix_start']}..{blk['mix_end']}) ---", flush=True)
        base_t, mfcc_t, actual_t_start = slice_bundle_features(
            tgt_bundle, blk["crop_start"], blk["crop_end"], target_hop=dtw_hop
        )
        stk_t = stack_features(base_t, dtw_stack, "centered")

        ref_bases = []
        ref_mfccs = []
        ref_rows_list = []
        for r in ref_list:
            b_r, m_r, rows_r, _ = slice_ref_block_from_bundle(
                r, bundles[r["youtube_id"]], blk, target_hop=dtw_hop
            )
            ref_bases.append(b_r)
            ref_mfccs.append(m_r)
            ref_rows_list.append(rows_r)

        # Collect distinct repeat structures among references (+ synthesized no-repeat if all share a repeat)
        candidates = []  # (label, base, rows, source_idx_or_None)
        seen_sigs = set()
        for idx_r, (r, b_r, rows_r) in enumerate(zip(ref_list, ref_bases, ref_rows_list)):
            sig = tuple(int(x["mix"]) for x in rows_r)
            if sig not in seen_sigs:
                seen_sigs.add(sig)
                candidates.append((f"ref_{r['recording_id']}", b_r, rows_r, idx_r))
        if len(candidates) == 1:
            nr = synthesize_no_repeat_variant(candidates[0][1], candidates[0][2], hop_length=dtw_hop)
            if nr is not None:
                nr_sig = tuple(int(x["mix"]) for x in nr[1])
                if nr_sig not in seen_sigs:
                    candidates.append(("synthesized_no_repeat", nr[0], nr[1], None))

        repeat_fit_report = {}
        if len(candidates) == 1:
            w_label, w_base, w_rows, w_idx = candidates[0]
        else:
            win_test = int(round(90.0 * SR / dtw_hop))

            def _score_cand(cand):
                lbl, b_c, rows_c, src_i = cand
                stk_c = stack_features(b_c, dtw_stack, "centered")
                p, st = rust_warping_path_f32(stk_c, stk_t, window=win_test, max_workspace_bytes=1024 * 1024 * 1024)
                avg_c = float(st["objective_squared"] / st["path_len"])
                diffs = np.diff(p, axis=0)
                diag_pct = float(100.0 * np.mean((diffs[:, 0] == 1) & (diffs[:, 1] == 1)))
                return lbl, avg_c, diag_pct, len(rows_c), cand

            with concurrent.futures.ThreadPoolExecutor(max_workers=min(n_workers, len(candidates))) as ex:
                scored = list(ex.map(_score_cand, candidates))
            for lbl, avg_c, diag_pct, nbars, _ in scored:
                repeat_fit_report[lbl] = {"bars": nbars, "avg_sq_cost": avg_c, "diag_pct": diag_pct}
                print(f"  Repeat fit [{lbl}, {nbars} bars]: avg_sq_cost={avg_c:.2f}, diag={diag_pct:.1f}%", flush=True)
            best_scored = min(scored, key=lambda x: x[1])
            w_label, w_base, w_rows, w_idx = best_scored[4]
            print(f"  => Selected repeat structure: {w_label} ({len(w_rows)} bars)", flush=True)

        # Build repeat-matched timelines for all N references + L2-normalized canonical template
        matched_bases, matched_rows_list, has_ref, canon_base, canon_rows = (
            build_nref_timelines_and_template(
                w_base, w_rows, ref_bases, ref_rows_list,
                hop_length=dtw_hop, renormalize_chroma=True, tail_sec=1.5,
            )
        )

        # Run ALL forward + backward AVX2 f32 DTW passes IN PARALLEL across cores,
        # automatically widening the search band if any path presses against an active edge!
        dtw_specs = [(f"ref_{k}", stack_features(matched_bases[k], dtw_stack, "centered"), matched_rows_list[k])
                     for k in range(len(ref_list))]
        if len(ref_list) >= 2:
            dtw_specs.append(("template", stack_features(canon_base, dtw_stack, "centered"), canon_rows))

        def _run_wp_auto_widen(a_arr, b_arr):
            for win_s in (WINDOW_SEC, 90.0, 150.0, 0.0):
                wf_try = int(round(win_s * SR / dtw_hop)) if win_s > 0 else 0
                path, stats = rust_warping_path_f32(
                    a_arr, b_arr, window=wf_try, max_workspace_bytes=1024 * 1024 * 1024
                )
                if wf_try == 0:
                    return path, stats, wf_try
                diag = analyze_path_band(path, len(a_arr), len(b_arr), wf_try, dtw_hop, SR)
                clr = diag["minimum_active_clearance_frames"]
                if clr is None or clr > 3:
                    return path, stats, wf_try
            return path, stats, wf_try

        raw_paths = {}
        mfcc_preds = None
        with concurrent.futures.ThreadPoolExecutor(max_workers=n_workers) as ex:
            futs = {}
            for tag, stk_src, _ in dtw_specs:
                futs[ex.submit(_run_wp_auto_widen, stk_src, stk_t)] = (tag, "fwd")
                futs[ex.submit(_run_wp_auto_widen, stk_t, stk_src)] = (tag, "bwd")
            mfcc_futs = None
            if do_mfcc and w_idx is not None:
                f_mr = stack_features(ref_mfccs[w_idx], dtw_stack, "causal")
                f_mt = stack_features(mfcc_t, dtw_stack, "causal")
                mfcc_futs = (ex.submit(_run_wp_auto_widen, f_mr, f_mt), ex.submit(_run_wp_auto_widen, f_mt, f_mr), f_mr, f_mt)

            for fut in concurrent.futures.as_completed(futs):
                tag, direction = futs[fut]
                p, st, wf_used = fut.result()
                raw_paths.setdefault(tag, {})[direction] = (p, st, wf_used)

            if mfcc_futs is not None:
                fwd_m, _, wf_m = mfcc_futs[0].result()
                bwd_m, _, _ = mfcc_futs[1].result()
                syncer_m = AudioSync(sr=SR, hop_length=dtw_hop, cache_dir=str(ROOT / "audio_cache"), dtw_backend="rust")
                mapped_m = syncer_m.map_timestamps(
                    fwd_m, ref_rows_list[w_idx], mfcc_futs[2], mfcc_futs[3],
                    bwd_mapper=build_backward_mapper(bwd_m), offset1=0.0,
                    mapping_mode="fractional_strict_plateau", dtw_window_frames=wf_m,
                )
                mfcc_preds = np.array([float(x["t"]) for x in mapped_m], dtype=np.float64)

        dtw_results = {}
        for tag, stk_src, rows_src in dtw_specs:
            fp, fs, fwf = raw_paths[tag]["fwd"]
            bp, bs, _ = raw_paths[tag]["bwd"]
            used_win_sec = (fwf * dtw_hop / SR) if fwf else None
            dtw_results[tag] = align_pair_features(
                stk_src, stk_t, rows_src,
                hop_length=dtw_hop, window_sec=used_win_sec or WINDOW_SEC,
                fwd_result=(fp, fs),
                bwd_result=(bp, bs),
                use_f32=True,
                compute_local_diagnostics=False,
            )

        # Fuse all available references + canonical template via N-way Huber M-estimator!
        m_count = len(w_rows)
        pred_rows = [dtw_results[f"ref_{k}"]["preds"] for k in range(len(ref_list))]
        valid_rows = [has_ref[k] for k in range(len(ref_list))]
        if "template" in dtw_results:
            pred_rows.append(dtw_results["template"]["preds"])
            valid_rows.append(np.ones(m_count, dtype=bool))
        pred_mat = np.vstack(pred_rows)
        valid_mat = np.vstack(valid_rows)
        fused_rel = huber_fuse_many(pred_mat, valid_mat, delta=0.12)

        # Compute cross-reference spread across actual individual references (excluding template)
        ref_only_mat = np.vstack([dtw_results[f"ref_{k}"]["preds"] for k in range(len(ref_list))])
        ref_spread = np.zeros(m_count, dtype=np.float64)
        for i in range(m_count):
            vals = ref_only_mat[has_ref[:, i], i]
            if len(vals) >= 2:
                ref_spread[i] = float(np.max(vals) - np.min(vals))

        shared_mask = np.sum(has_ref, axis=0) >= 2
        if shared_mask.any():
            sp = ref_spread[shared_mask]
            print(
                f"  Block {blk['name']} done in {time.time()-t_b:.1f}s | "
                f"Cross-Ref Spread (n={int(shared_mask.sum())}): "
                f"Med={np.median(sp)*1000:.1f}ms, P95={np.percentile(sp,95)*1000:.1f}ms, "
                f"<200ms={np.mean(sp<0.20)*100:.1f}%",
                flush=True,
            )

        t0_t = actual_t_start
        for i, row in enumerate(w_rows):
            abs_t = t0_t + float(fused_rel[i])
            xf_d = float(abs(fused_rel[i] - mfcc_preds[i])) if mfcc_preds is not None else 0.0
            rt_e = float(min(dtw_results[f"ref_{k}"]["rt_errs"][i] for k in range(len(ref_list)) if has_ref[k, i])) if has_ref[:, i].any() else 0.0
            all_abs_records.append({
                "block": blk["name"],
                "mix": int(row["mix"]),
                "abs_t": abs_t,
                "ref_disagree": float(ref_spread[i]),
                "cross_feature_disagree": xf_d,
                "reverse_disagree": rt_e,
                "n_refs": int(np.sum(has_ref[:, i])),
            })

        block_reports.append({
            "block": blk["name"],
            "bars": m_count,
            "repeat_fit": repeat_fit_report,
            "winner": w_label,
            "crop_sec": [blk["crop_start"], blk["crop_end"]],
            "ref_spread_median_ms": float(np.median(ref_spread[shared_mask]) * 1000) if shared_mask.any() else 0.0,
            "ref_spread_p95_ms": float(np.percentile(ref_spread[shared_mask], 95) * 1000) if shared_mask.any() else 0.0,
        })

    # Rebase so measure 0 starts at t=0.0, and append the final end sentinel ts[-1] cleanly!
    offset_sec = round(all_abs_records[0]["abs_t"], 3)
    times_arr = []
    fix_list = []
    for detix, rec in enumerate(all_abs_records):
        rel_t = round(max(0.0, rec["abs_t"] - offset_sec), 3)
        if times_arr and rel_t <= times_arr[-1]["t"]:
            rel_t = round(times_arr[-1]["t"] + 0.001, 3)
        times_arr.append({"mix": rec["mix"], "t": rel_t})

        ref_d = rec["ref_disagree"]
        xf_d = rec["cross_feature_disagree"]
        is_low = (ref_d >= 0.45) or (ref_d >= 0.30 and xf_d >= 0.60) or (xf_d >= 1.20)
        is_med = (not is_low) and ((ref_d >= 0.25) or (xf_d >= 0.80))
        if is_low or is_med:
            fix_list.append({
                "t": rel_t,
                "mix": rec["mix"],
                "index": detix,
                "detix": detix,
                "confidence": "LOW" if is_low else "MEDIUM",
                "ref_disagree": round(ref_d, 4),
                "cross_feature_disagree": round(xf_d, 4),
                "reverse_disagree": round(rec["reverse_disagree"], 4),
                "low_energy": False,
            })

    # Append final end sentinel mix (from references' last entry) set to end of target video!
    final_mix = int(ref_list[0]["rows"][-1]["mix"])
    end_t = round(max(times_arr[-1]["t"] + 1.0, tgt_dur - offset_sec), 3)
    times_arr.append({"mix": final_mix, "t": end_t})

    # Save diagnostics, preview JSON, and live website #data= launcher
    out_path = Path(out_dir) if out_dir else ROOT / f"dtw_logs/sync-piece{piece_id}-{target_youtube_id}"
    out_path.mkdir(parents=True, exist_ok=True)

    summary = {
        "piece_id": piece_id,
        "metric_arr_id": metric_arr_id,
        "target_youtube_id": target_youtube_id,
        "reference_ids": [r["recording_id"] for r in ref_list],
        "offset_sec": offset_sec,
        "total_bars": len(times_arr),
        "flagged_total": len(fix_list),
        "elapsed_sec": round(time.time() - t_start, 1),
        "blocks": block_reports,
    }
    (out_path / "summary.json").write_text(json.dumps(summary, indent=2))
    (out_path / "times_arr_data.json").write_text(json.dumps(times_arr, separators=(",", ":")))

    preview_id = f"preview_{int(time.time())}_{str(uuid.uuid4())[:8]}"
    preview_json_path = ROOT / "assets/previews" / f"{preview_id}.json"
    if write_preview:
        preview_json_path.parent.mkdir(parents=True, exist_ok=True)
        preview_json_path.write_text(json.dumps({
            "metric_arr_id": metric_arr_id,
            "youtube_id": target_youtube_id,
            "offset": offset_sec,
            "times_arr_data": json.dumps(times_arr, separators=(",", ":")),
            "fix_list": fix_list,
            "created_at": time.time(),
        }))

    # Build live monkeywrenchdb.org preview launcher HTML
    hash_payload = json.dumps({
        "times_arr_data": times_arr,
        "offset": offset_sec,
        "youtube_id": target_youtube_id,
        "fix_list": fix_list,
    }, separators=(",", ":"))
    b64 = base64.b64encode(hash_payload.encode("utf-8")).decode("ascii")
    live_url = f"https://monkeywrenchdb.org/preview-editor.php?metricArrId={metric_arr_id}#data={b64}"
    (out_path / "live-preview-url.txt").write_text(live_url + "\n")
    html_path = out_path / "live-preview.html"
    html_path.write_text(
        "<!DOCTYPE html><html><head><meta charset=\"utf-8\">"
        f"<title>DTW Preview — Piece {piece_id} ({target_youtube_id})</title></head>"
        "<body><p>Opening live preview on monkeywrenchdb.org…</p>"
        f"<p><a href=\"{live_url}\">Click here if not redirected</a></p>"
        f"<script>location.replace({json.dumps(live_url)});</script></body></html>"
    )

    print(
        f"\n=== SYNC COMPLETE in {summary['elapsed_sec']}s ===\n"
        f"  Offset: {offset_sec:.3f}s | Bars: {len(times_arr)} | Flagged: {len(fix_list)}\n"
        f"  Preview JSON: {preview_json_path}\n"
        f"  Live Launcher: {html_path}",
        flush=True,
    )
    return summary, times_arr, fix_list


def main():
    ap = argparse.ArgumentParser(description="Multi-ref, repeat-aware DTW sync for any piece.")
    ap.add_argument("--piece", type=int, required=True, help="Piece ID")
    ap.add_argument("--youtube", required=True, help="Target YouTube ID or URL")
    ap.add_argument("--refs", help="Optional comma-separated reference recording IDs")
    ap.add_argument("--max-refs", type=int, default=6, help="Max number of references to fuse")
    ap.add_argument("--from-db", action="store_true", help="Load references from local MySQL instead of static JSON")
    ap.add_argument("--include-dtw", action="store_true", help="Allow DTW-generated recordings as references (disabled by default)")
    ap.add_argument("--hop", type=int, default=DEFAULT_DTW_HOP, choices=[1024, 2048], help="DTW hop length (default 2048 = ~8x faster; 1024 = finer)")
    ap.add_argument("--workers", type=int, default=None, help="Parallel worker threads")
    ap.add_argument("--mfcc", action="store_true", help="Force MFCC cross-feature pass (auto-enabled for 1 ref, skipped by default for 2+ refs)")
    ap.add_argument("--no-mfcc", action="store_true", help="Force-disable MFCC cross-feature pass")
    ap.add_argument("--out-dir", help="Output directory")
    args = ap.parse_args()

    yid = args.youtube.split("v=")[-1].split("&")[0].strip() if "http" in args.youtube else args.youtube.strip()
    ref_ids = [int(x) for x in args.refs.split(",")] if args.refs else None
    run_mfcc = True if args.mfcc else (False if args.no_mfcc else None)
    sync_piece(
        args.piece,
        yid,
        ref_ids=ref_ids,
        max_refs=args.max_refs,
        from_db=args.from_db,
        include_dtw=args.include_dtw,
        dtw_hop=args.hop,
        workers=args.workers,
        run_mfcc=run_mfcc,
        out_dir=args.out_dir,
    )


if __name__ == "__main__":
    main()
