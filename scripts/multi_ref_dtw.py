#!/usr/bin/env python3
"""Multi-reference DTW alignment and benchmarking.

Compares single-reference DTW against multi-reference fusion strategies:
  - single_r1 / single_r2: standard bidirectional packed-Rust DTW
  - late_mean: equal average of R1->T and R2->T timestamp predictions
  - late_weighted: local match-quality weighted combination of R1->T and R2->T
  - early_template_raw: warp R1 & R2 unstacked base features onto a canonical
      average-tempo score grid, average them directly, stack temporal context,
      and run a single bidirectional DTW against T
  - early_template_norm: same canonical grid, re-normalizing averaged chroma
      to unit L2 norm before temporal stacking
  - hybrid_median3: per-marker median of (R1->T, R2->T, early_template_raw->T)
  - hybrid_mean3: per-marker mean of (R1->T, R2->T, early_template_raw->T)

All methods preserve strict monotonicity and use identical audio crops,
base features (chroma_onset10), centered temporal stacking, zero penalty,
and fractional_strict_plateau mapping with NO local refinement.
"""
import argparse
import hashlib
import json
import os
import sys
import tempfile
import time
from pathlib import Path

import librosa
import numpy as np
from scipy.interpolate import interp1d

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

from rust_dtw import warping_path as rust_warping_path
from rust_dtw import warping_path_f32 as rust_warping_path_f32


def cache_wav_path(youtube_id, cache_dir=None):
    cache_dir = Path(cache_dir) if cache_dir else ROOT / "audio_cache"
    url = f"https://www.youtube.com/watch?v={youtube_id}"
    aid = hashlib.md5(url.encode()).hexdigest()[:10]
    return cache_dir / f"{aid}.wav", aid


def cached_harmonic(y, cache_dir=None):
    y_c = np.ascontiguousarray(y, dtype=np.float32)
    identity = hashlib.sha256(y_c.tobytes()).hexdigest()
    key = hashlib.sha256(
        f"{identity}|{y_c.dtype}|{librosa.__version__}|hpss-default".encode()
    ).hexdigest()
    directory = Path(cache_dir) if cache_dir else ROOT / "audio_cache/db-pair-harmonic"
    directory.mkdir(parents=True, exist_ok=True)
    path = directory / f"{key}.npy"
    if path.exists():
        return np.load(path, allow_pickle=False)
    harmonic, _ = librosa.effects.hpss(y_c)
    harmonic_f32 = np.ascontiguousarray(harmonic, dtype=np.float32)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{key}.", suffix=".tmp", dir=str(directory))
    try:
        with os.fdopen(fd, "wb") as f:
            np.save(f, harmonic_f32)
        os.replace(tmp_name, path)
    except BaseException:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise
    return harmonic_f32


def extract_base_features(y, sr=22050, hop_length=1024, feature_mode="chroma_onset10"):
    """Extract unstacked (frames, dims) base features using AudioSync."""
    syncer = AudioSync(
        sr=sr,
        hop_length=hop_length,
        cache_dir=str(ROOT / "audio_cache"),
        dtw_backend="rust",
    )
    harmonic = cached_harmonic(y)
    base = syncer.extract_features(
        y,
        hop_length,
        y_harmonic=harmonic,
        n_stack=1,
        feature_mode=feature_mode,
        stack_layout="centered",
    )
    return np.ascontiguousarray(base, dtype=np.float64)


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


def stack_features(base_frames_by_dims, n_stack, layout="centered"):
    """Apply temporal stacking to (frames, dims) array."""
    stacked = stack_temporal_features(
        base_frames_by_dims.T, n_stack, layout=layout
    ).T
    return np.ascontiguousarray(stacked, dtype=np.float64)


def build_backward_mapper(bwd_path):
    """Build target_frame -> mean(source_frame) linear interpolator from bwd DTW path."""
    from collections import defaultdict

    frame_map = defaultdict(list)
    for j_frame, i_frame in bwd_path:
        frame_map[int(j_frame)].append(int(i_frame))
    u_j = np.array(sorted(frame_map.keys()), dtype=np.float64)
    u_i = np.array([float(np.mean(frame_map[k])) for k in u_j], dtype=np.float64)
    return interp1d(u_j, u_i, kind="linear", fill_value="extrapolate")


def align_pair_features(
    f_src,
    f_tgt,
    src_timestamps_rel,
    *,
    sr=22050,
    hop_length=1024,
    window_sec=30.0,
    mapping_mode="fractional_strict_plateau",
    max_workspace_bytes=1024 * 1024 * 1024,
    fwd_result=None,
    bwd_result=None,
    use_f32=False,
    compute_local_diagnostics=True,
):
    """Run forward + backward packed Rust DTW and map relative timestamps.

    src_timestamps_rel: list of dicts with {'t': rel_sec, 'mix': int}
    Optional `fwd_result` / `bwd_result` allow callers to pass precomputed
    `(path, stats)` tuples from an external parallel scheduler.
    Returns dict with predicted relative times, raw mapped records, paths,
    and per-marker local path diagnostics.
    """
    window_frames = int(round(window_sec * sr / hop_length)) if window_sec else 0
    wp_fn = rust_warping_path_f32 if use_f32 else rust_warping_path
    if fwd_result is None:
        fwd_path, fwd_stats = wp_fn(
            f_src, f_tgt, window=window_frames, max_workspace_bytes=max_workspace_bytes
        )
    else:
        fwd_path, fwd_stats = fwd_result
    if bwd_result is None:
        bwd_path, bwd_stats = wp_fn(
            f_tgt, f_src, window=window_frames, max_workspace_bytes=max_workspace_bytes
        )
    else:
        bwd_path, bwd_stats = bwd_result

    syncer = AudioSync(
        sr=sr,
        hop_length=hop_length,
        cache_dir=str(ROOT / "audio_cache"),
        dtw_backend="rust",
        dtw_window_sec=window_sec,
    )
    bwd_mapper = build_backward_mapper(bwd_path)
    mapped = syncer.map_timestamps(
        fwd_path,
        src_timestamps_rel,
        f_src,
        f_tgt,
        bwd_mapper=bwd_mapper,
        offset1=0.0,
        mapping_mode=mapping_mode,
        dtw_window_frames=window_frames,
    )

    preds = np.array([float(r["t"]) for r in mapped], dtype=np.float64)

    frame_rate = sr / hop_length
    n_src, n_tgt = len(f_src), len(f_tgt)
    local_dists = np.ones(len(mapped), dtype=np.float64)
    local_contrasts = np.ones(len(mapped), dtype=np.float64)
    rt_errs = np.zeros(len(mapped), dtype=np.float64)

    for idx, rec in enumerate(src_timestamps_rel):
        fi = int(round(float(rec["t"]) * frame_rate))
        fi = max(0, min(fi, n_src - 1))
        fj = int(round(preds[idx] * frame_rate))
        fj = max(0, min(fj, n_tgt - 1))
        i_back = float(bwd_mapper(fj))
        rt_errs[idx] = abs(fi - i_back) / frame_rate

        if compute_local_diagnostics:
            lo_o = max(-2, -fi, -fj)
            hi_o = min(2, n_src - 1 - fi, n_tgt - 1 - fj)
            if hi_o >= lo_o:
                offs = np.arange(lo_o, hi_o + 1)
                diff = f_src[fi + offs] - f_tgt[fj + offs]
                d_match = float(np.mean(np.sum(diff * diff, axis=1)))
            else:
                diff = f_src[fi] - f_tgt[fj]
                d_match = float(np.sum(diff * diff))
            local_dists[idx] = d_match

            decoy_shifts = [
                int(round(s * frame_rate)) for s in (-1.5, -0.8, -0.4, 0.4, 0.8, 1.5)
            ]
            decoy_dists = []
            for sh in decoy_shifts:
                fj2 = fj + sh
                if 0 <= fj2 < n_tgt:
                    d2 = float(np.sum((f_src[fi] - f_tgt[fj2]) ** 2))
                    decoy_dists.append(d2)
            if decoy_dists:
                d_decoy = float(np.median(decoy_dists))
                local_contrasts[idx] = d_decoy / (d_match + 1e-8)

    # Normalize local_dists relative to this pair's own median to remove hall/EQ baseline
    med_dist = float(np.median(local_dists)) + 1e-8
    rel_dists = local_dists / med_dist

    return {
        "preds": preds,
        "mapped": mapped,
        "fwd_path": fwd_path,
        "bwd_path": bwd_path,
        "fwd_stats": fwd_stats,
        "bwd_stats": bwd_stats,
        "local_dists": local_dists,
        "rel_dists": rel_dists,
        "local_contrasts": local_contrasts,
        "rt_errs": rt_errs,
    }


def warp_base_features_to_canonical_grid(
    base_list,
    times_rel_list,
    *,
    sr=22050,
    hop_length=1024,
    weights=None,
    renormalize_chroma=False,
    tail_sec=0.0,
):
    """Build a canonical average-tempo score-time base feature matrix from K references.

    Parameters
    ----------
    base_list : list of (N_k, D) arrays
        Unstacked base features for each reference (e.g. 12 chroma + 1 onset).
    times_rel_list : list of 1D arrays of length M
        Relative measure timestamps (in seconds within each reference's cropped clip)
        for the SAME M aligned musical occurrences.
    weights : optional list of floats (sum to 1)
    renormalize_chroma : bool
        If True, re-normalize the first 12 dims (chroma) to unit L2 norm after averaging.
    tail_sec : float
        Extra audio duration after the last marker to include in canonical grid.

    Returns
    -------
    canonical_base : (N_canon, D) float64 array
    canon_marker_times : (M,) float64 array of marker times in canonical seconds
    """
    k_refs = len(base_list)
    assert k_refs >= 2
    if weights is None:
        weights = np.ones(k_refs, dtype=np.float64) / k_refs
    else:
        weights = np.asarray(weights, dtype=np.float64)
        weights = weights / weights.sum()

    t_mat = np.vstack([np.asarray(t, dtype=np.float64) for t in times_rel_list])  # (K, M)
    m_count = t_mat.shape[1]
    frame_rate = sr / hop_length

    # Average measure durations across references -> canonical marker times starting at t0_avg
    t0 = float(np.dot(weights, t_mat[:, 0]))
    deltas = np.diff(t_mat, axis=1)  # (K, M-1)
    canon_deltas = np.dot(weights, deltas)
    canon_deltas = np.maximum(canon_deltas, 1.0 / frame_rate)
    canon_marker_times = np.concatenate([[t0], t0 + np.cumsum(canon_deltas)])

    total_sec = float(canon_marker_times[-1]) + max(0.0, float(tail_sec))
    n_canon = max(2, int(round(total_sec * frame_rate)) + 1)
    canon_frame_times = np.arange(n_canon, dtype=np.float64) / frame_rate

    # For each reference, map every canonical frame time -> reference frame coordinate
    # piecewise-linearly through the M exact measure anchors (plus 0 and end).
    dims = base_list[0].shape[1]
    acc = np.zeros((n_canon, dims), dtype=np.float64)

    for r_idx, (base, t_ref) in enumerate(zip(base_list, t_mat)):
        n_ref = len(base)
        ref_dur = (n_ref - 1) / frame_rate

        # Build anchor pairs (canon_t -> ref_t)
        c_anchors = list(canon_marker_times)
        r_anchors = list(t_ref)
        if c_anchors[0] > 0.0:
            c_anchors.insert(0, 0.0)
            r_anchors.insert(0, 0.0)
        if tail_sec > 0.0:
            c_anchors.append(total_sec)
            r_anchors.append(min(ref_dur, float(t_ref[-1]) + tail_sec))

        c_anchors = np.asarray(c_anchors, dtype=np.float64)
        r_anchors = np.asarray(r_anchors, dtype=np.float64)

        ref_t_mapped = np.interp(canon_frame_times, c_anchors, r_anchors)
        ref_f_mapped = np.clip(ref_t_mapped * frame_rate, 0.0, n_ref - 1.0)

        # Vectorized linear interpolation of base features along frame axis
        f0 = np.floor(ref_f_mapped).astype(np.int64)
        f1 = np.minimum(f0 + 1, n_ref - 1)
        alpha = (ref_f_mapped - f0)[:, None]
        warped = (1.0 - alpha) * base[f0] + alpha * base[f1]
        acc += weights[r_idx] * warped

    if renormalize_chroma and dims >= 12:
        chroma_part = acc[:, :12]
        norms = np.linalg.norm(chroma_part, axis=1, keepdims=True)
        valid = norms[:, 0] > 1e-8
        chroma_part[valid] = chroma_part[valid] / norms[valid]
        acc[:, :12] = chroma_part

    return np.ascontiguousarray(acc, dtype=np.float64), canon_marker_times


def enforce_monotonic(times, min_step=0.001):
    out = np.asarray(times, dtype=np.float64).copy()
    for i in range(1, len(out)):
        if out[i] <= out[i - 1]:
            out[i] = out[i - 1] + min_step
    return out


def huber_fuse3(p1, p2, p3, delta=0.12, iters=6):
    """Smooth outlier-resistant fusion of 3 predictions (Huber / IRLS around median).

    When all 3 predictions agree within ~delta, weights are ~equal (variance reduction).
    When 1 prediction is an outlier and 2 agree, the outlier's weight shrinks smoothly
    as delta / |r|, rejecting single-reference jumps without hard discontinuity.
    """
    stack = np.vstack([p1, p2, p3])  # (3, M)
    est = np.median(stack, axis=0)
    for _ in range(iters):
        res = np.abs(stack - est[None, :])
        w = np.where(res <= delta, 1.0, delta / (res + 1e-12))
        est = np.sum(w * stack, axis=0) / np.sum(w, axis=0)
    return enforce_monotonic(est)


def fuse_two_refs(res1, res2, res_tpl_raw=None, res_tpl_norm=None):
    """Compute all multi-reference fusion predictions from aligned results."""
    p1 = res1["preds"]
    p2 = res2["preds"]

    # 1. Equal average
    late_mean = enforce_monotonic(0.5 * (p1 + p2))

    # 2. Local match-quality weighted average:
    # Combine inverse relative distance and match contrast (sharpness),
    # smoothed over a ±2 measure neighborhood so weights reflect local passage quality.
    def quality_score(res):
        # Smooth rel_dist and contrast over 5-bar window
        k = np.array([0.1, 0.2, 0.4, 0.2, 0.1])
        rd = np.convolve(np.pad(res["rel_dists"], 2, mode="edge"), k, mode="valid")
        ct = np.convolve(np.pad(res["local_contrasts"], 2, mode="edge"), k, mode="valid")
        rt = np.convolve(np.pad(res["rt_errs"], 2, mode="edge"), k, mode="valid")
        # Higher contrast & lower rel_dist & lower RT err => higher score
        return np.clip(ct, 0.2, 5.0) / (np.clip(rd, 0.2, 5.0) * (1.0 + 2.0 * rt))

    q1 = quality_score(res1)
    q2 = quality_score(res2)
    w1 = q1 / (q1 + q2 + 1e-12)
    late_weighted = enforce_monotonic(w1 * p1 + (1.0 - w1) * p2)

    out = {
        "single_r1": p1,
        "single_r2": p2,
        "late_mean": late_mean,
        "late_weighted": late_weighted,
        "ref_disagree": np.abs(p1 - p2),
        "w1": w1,
    }

    if res_tpl_raw is not None:
        pt = res_tpl_raw["preds"]
        out["early_template_raw"] = pt
        out["hybrid_median3"] = enforce_monotonic(np.median(np.vstack([p1, p2, pt]), axis=0))
        out["hybrid_mean3"] = enforce_monotonic((p1 + p2 + pt) / 3.0)
        out["hybrid_huber3"] = huber_fuse3(p1, p2, pt)
        out["spread3"] = np.max(np.vstack([p1, p2, pt]), axis=0) - np.min(
            np.vstack([p1, p2, pt]), axis=0
        )

    if res_tpl_norm is not None:
        ptn = res_tpl_norm["preds"]
        out["early_template_norm"] = ptn
        out["hybrid_median3_norm"] = enforce_monotonic(
            np.median(np.vstack([p1, p2, ptn]), axis=0)
        )
        out["hybrid_huber3_norm"] = huber_fuse3(p1, p2, ptn)

    return out


def score_predictions(preds, gt, trim=2):
    """Score predictions vs ground truth (excludes final endpoint + first/last trim)."""
    n = len(gt) - 1  # exclude final shared endpoint per repo convention
    idx = np.arange(trim, n - trim) if trim > 0 else np.arange(0, n)
    err = preds[idx] - gt[idx]
    ae = np.abs(err)
    return {
        "n": int(len(idx)),
        "mae_ms": float(np.mean(ae) * 1000.0),
        "median_ms": float(np.median(ae) * 1000.0),
        "p95_ms": float(np.percentile(ae, 95) * 1000.0),
        "max_ms": float(np.max(ae) * 1000.0),
        "signed_mean_ms": float(np.mean(err) * 1000.0),
        "within_100ms_pct": float(np.mean(ae <= 0.10) * 100.0),
        "within_200ms_pct": float(np.mean(ae <= 0.20) * 100.0),
        "within_300ms_pct": float(np.mean(ae <= 0.30) * 100.0),
        "within_500ms_pct": float(np.mean(ae <= 0.50) * 100.0),
        "over_500ms": int(np.sum(ae > 0.50)),
    }


def load_piece_recordings(piece_id, rec_ids=None):
    """Load recording metadata and timestamps from data/library/pieces/*.json."""
    for p in (ROOT / "data/library/pieces").glob("*.json"):
        d = json.loads(p.read_text())
        if d.get("piece_id") == piece_id:
            recs = {}
            for r in d["recordings"]:
                rid = int(r["recording_id"])
                if rec_ids is None or rid in rec_ids:
                    ts = json.loads((ROOT / r["times_url"]).read_text())
                    recs[rid] = {
                        "recording_id": rid,
                        "youtube_id": r["youtube_id"],
                        "offset": float(r["offset_js"] or 0.0),
                        "conductor": r.get("conductor_name") or "",
                        "ensemble": r.get("ensemble_name") or "",
                        "sync_source": r.get("sync_source") or "manual",
                        "rows": ts,
                    }
            return d, recs
    raise ValueError(f"Piece {piece_id} not found")


def crop_recording_audio(rec, sr=22050, pad_after_sec=1.0):
    """Load WAV and crop cleanly to musical bounds [offset, offset + last_t + pad].

    Note: for target recordings in a blind test we must NOT leak target last_t;
    see crop_recording_audio_blind for blind cropping. Here we support explicit
    bounds so both reference and benchmark target crops are transparent.
    """
    wav, aid = cache_wav_path(rec["youtube_id"])
    if not wav.exists():
        raise FileNotFoundError(f"Missing cached wav for {rec['youtube_id']}: {wav}")
    y_full, _ = librosa.load(str(wav), sr=sr)
    start_sec = max(0.0, rec["offset"])
    end_sec = min(len(y_full) / sr, start_sec + float(rec["rows"][-1]["t"]) + pad_after_sec)
    s0 = int(round(start_sec * sr))
    s1 = int(round(end_sec * sr))
    y_crop = y_full[s0:s1]
    actual_start = s0 / sr
    rel_rows = [
        {"mix": int(r["mix"]), "t": float(r["t"]) + (rec["offset"] - actual_start)}
        for r in rec["rows"]
    ]
    return y_crop, rel_rows, actual_start, aid


def run_leave_one_out_benchmark(
    piece_id, rec_ids, *, hop=1024, n_stack=17, window_sec=30.0, trim=2
):
    """Run 3-fold leave-one-out benchmark comparing 1-ref vs 2-ref methods."""
    piece, recs = load_piece_recordings(piece_id, set(rec_ids))
    print(f"\n=== Leave-One-Out 2-Ref Benchmark: Piece {piece_id} ({piece['composer_last']} - {piece['piece_name']}) ===")
    print(f"  Recordings: {rec_ids} | hop={hop}, stack={n_stack}, window={window_sec}s, trim={trim}")

    # Load and extract base + stacked features once per recording
    prepared = {}
    for rid in rec_ids:
        rec = recs[rid]
        y, rel_rows, start_sec, aid = crop_recording_audio(rec)
        base = extract_base_features(y, hop_length=hop)
        stacked = stack_features(base, n_stack, "centered")
        prepared[rid] = {
            "rec": rec,
            "y": y,
            "rel_rows": rel_rows,
            "t_rel": np.array([r["t"] for r in rel_rows], dtype=np.float64),
            "base": base,
            "stacked": stacked,
            "dur": len(y) / 22050.0,
        }
        print(
            f"  Loaded rec {rid} ({rec['conductor']}): dur={prepared[rid]['dur']:.1f}s, "
            f"markers={len(rel_rows)}, base={base.shape}, stacked={stacked.shape}"
        )

    fold_results = []
    for tgt_id in rec_ids:
        r1_id, r2_id = [r for r in rec_ids if r != tgt_id]
        p_r1, p_r2, p_tgt = prepared[r1_id], prepared[r2_id], prepared[tgt_id]
        print(f"\n--- Fold: refs=({r1_id}, {r2_id}) -> target={tgt_id} ({p_tgt['rec']['conductor']}) ---")

        res1 = align_pair_features(
            p_r1["stacked"], p_tgt["stacked"], p_r1["rel_rows"],
            hop_length=hop, window_sec=window_sec,
        )
        res2 = align_pair_features(
            p_r2["stacked"], p_tgt["stacked"], p_r2["rel_rows"],
            hop_length=hop, window_sec=window_sec,
        )

        # Early fusion templates (raw and renormalized chroma)
        tail = 1.0
        tpl_raw_base, canon_t = warp_base_features_to_canonical_grid(
            [p_r1["base"], p_r2["base"]],
            [p_r1["t_rel"], p_r2["t_rel"]],
            hop_length=hop,
            renormalize_chroma=False,
            tail_sec=tail,
        )
        tpl_raw_stacked = stack_features(tpl_raw_base, n_stack, "centered")
        canon_rows = [
            {"mix": int(r["mix"]), "t": float(t)}
            for r, t in zip(p_r1["rel_rows"], canon_t)
        ]
        res_tpl_raw = align_pair_features(
            tpl_raw_stacked, p_tgt["stacked"], canon_rows,
            hop_length=hop, window_sec=window_sec,
        )

        tpl_norm_base, canon_t_n = warp_base_features_to_canonical_grid(
            [p_r1["base"], p_r2["base"]],
            [p_r1["t_rel"], p_r2["t_rel"]],
            hop_length=hop,
            renormalize_chroma=True,
            tail_sec=tail,
        )
        tpl_norm_stacked = stack_features(tpl_norm_base, n_stack, "centered")
        res_tpl_norm = align_pair_features(
            tpl_norm_stacked, p_tgt["stacked"], canon_rows,
            hop_length=hop, window_sec=window_sec,
        )

        fused = fuse_two_refs(res1, res2, res_tpl_raw, res_tpl_norm)
        gt = p_tgt["t_rel"]

        scores = {}
        method_order = [
            "single_r1",
            "single_r2",
            "late_mean",
            "late_weighted",
            "early_template_raw",
            "early_template_norm",
            "hybrid_median3",
            "hybrid_mean3",
            "hybrid_median3_norm",
        ]
        print(f"  {'Method':<22} {'MAE':>7} {'Med':>7} {'P95':>7} {'Max':>8} {'<100':>6} {'<200':>6} {'>500':>5} {'Bias':>7}")
        for m in method_order:
            sc = score_predictions(fused[m], gt, trim=trim)
            scores[m] = sc
            print(
                f"  {m:<22} {sc['mae_ms']:7.1f} {sc['median_ms']:7.1f} {sc['p95_ms']:7.1f} "
                f"{sc['max_ms']:8.1f} {sc['within_100ms_pct']:5.1f}% {sc['within_200ms_pct']:5.1f}% "
                f"{sc['over_500ms']:5d} {sc['signed_mean_ms']:+7.1f}"
            )

        # Also check how predictive ref_disagree is for catching real errors!
        n_end = len(gt) - 1
        idx = np.arange(trim, n_end - trim)
        best_err = np.abs(fused["hybrid_mean3"][idx] - gt[idx])
        disagree = fused["ref_disagree"][idx]
        corr = float(np.corrcoef(disagree, best_err)[0, 1]) if np.std(disagree) > 0 else 0.0
        # Check error when refs agree (<150ms) vs disagree (>=250ms)
        agree_mask = disagree < 0.15
        dis_mask = disagree >= 0.25
        print(
            f"  Cross-ref disagreement diagnostics: corr(disagree, err)={corr:.3f} | "
            f"agree(<150ms): n={int(agree_mask.sum())}, MAE={np.mean(best_err[agree_mask])*1000 if agree_mask.any() else 0:.1f}ms | "
            f"disagree(>=250ms): n={int(dis_mask.sum())}, MAE={np.mean(best_err[dis_mask])*1000 if dis_mask.any() else 0:.1f}ms"
        )
        fold_results.append({
            "target": tgt_id,
            "refs": [r1_id, r2_id],
            "scores": scores,
            "corr_disagree_err": corr,
        })

    # Aggregate across all folds
    print(f"\n=== Aggregate across {len(fold_results)} folds (mean of fold metrics) ===")
    all_single_mae = np.mean([
        0.5 * (f["scores"]["single_r1"]["mae_ms"] + f["scores"]["single_r2"]["mae_ms"])
        for f in fold_results
    ])
    all_single_p95 = np.mean([
        0.5 * (f["scores"]["single_r1"]["p95_ms"] + f["scores"]["single_r2"]["p95_ms"])
        for f in fold_results
    ])
    all_single_max = np.mean([
        0.5 * (f["scores"]["single_r1"]["max_ms"] + f["scores"]["single_r2"]["max_ms"])
        for f in fold_results
    ])
    all_single_o500 = np.sum([
        f["scores"]["single_r1"]["over_500ms"] + f["scores"]["single_r2"]["over_500ms"]
        for f in fold_results
    ]) / 2.0
    print(
        f"  {'Avg Single-Ref':<22} MAE={all_single_mae:6.1f}ms  P95={all_single_p95:6.1f}ms  "
        f"Max={all_single_max:7.1f}ms  >500ms={all_single_o500:5.1f}"
    )
    for m in [
        "late_mean",
        "late_weighted",
        "early_template_raw",
        "early_template_norm",
        "hybrid_median3",
        "hybrid_mean3",
        "hybrid_median3_norm",
    ]:
        mae = np.mean([f["scores"][m]["mae_ms"] for f in fold_results])
        p95 = np.mean([f["scores"][m]["p95_ms"] for f in fold_results])
        mx = np.mean([f["scores"][m]["max_ms"] for f in fold_results])
        o500 = np.sum([f["scores"][m]["over_500ms"] for f in fold_results])
        pct = 100.0 * (all_single_mae - mae) / all_single_mae
        print(
            f"  {m:<22} MAE={mae:6.1f}ms ({pct:+5.1f}%)  P95={p95:6.1f}ms  "
            f"Max={mx:7.1f}ms  >500ms={o500:5d}"
        )
    return fold_results


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--benchmark-piece", type=int, help="Piece ID for leave-one-out benchmark")
    ap.add_argument("--recs", help="Comma-separated 3 recording IDs")
    ap.add_argument("--hop", type=int, default=1024)
    ap.add_argument("--stack", type=int, default=17)
    ap.add_argument("--window", type=float, default=30.0)
    ap.add_argument("--trim", type=int, default=2)
    args = ap.parse_args()
    if args.benchmark_piece and args.recs:
        rec_ids = [int(x) for x in args.recs.split(",")]
        run_leave_one_out_benchmark(
            args.benchmark_piece,
            rec_ids,
            hop=args.hop,
            n_stack=args.stack,
            window_sec=args.window,
            trim=args.trim,
        )


if __name__ == "__main__":
    main()
