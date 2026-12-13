"""Pure diagnostics for dtaidistance's default two-diagonal DTW band."""

from __future__ import annotations

import math
from collections import defaultdict

import numpy as np


FLOAT64_BYTES = np.dtype(np.float64).itemsize


def effective_window_frames(length1, length2, window_frames):
    """Mirror dtaidistance: window 0/None means an unrestricted matrix."""
    if window_frames is None or int(window_frames) == 0:
        return max(int(length1), int(length2))
    return min(int(window_frames), max(int(length1), int(length2)))


def compact_wps_shape(length1, length2, window_frames):
    """Return the exact compact float64 WPS shape used by dtaidistance 2.3.x."""
    length1 = int(length1)
    length2 = int(length2)
    if window_frames is None or int(window_frames) == 0:
        width = length2 + 1
    else:
        window = effective_window_frames(length1, length2, window_frames)
        width = min(length2 + 1, abs(length1 - length2) + 2 * window + 1)
    return length1 + 1, width


def dtw_band_row_bounds(row, length1, length2, window_frames):
    """Return inclusive feature-column bounds for one zero-based feature row.

    These equations mirror the Python and C recurrences for dtaidistance's
    default ``window_type=0``. The booleans identify restrictive band edges;
    a bound clipped to the natural matrix edge is not a band collision.
    """
    row = int(row)
    length1 = int(length1)
    length2 = int(length2)
    if not 0 <= row < length1:
        raise IndexError(f"row {row} outside [0, {length1})")
    if length2 < 1:
        raise ValueError("length2 must be positive")

    window = effective_window_frames(length1, length2, window_frames)
    lower_raw = row - max(0, length1 - length2) - window + 1
    upper_raw = row + max(0, length2 - length1) + window - 1
    lower = max(0, lower_raw)
    upper = min(length2 - 1, upper_raw)
    return {
        "lower": int(lower),
        "upper": int(upper),
        "lower_is_active_band": bool(lower_raw > 0),
        "upper_is_active_band": bool(upper_raw < length2 - 1),
    }


def required_window_for_cell(row, column, length1, length2):
    """Smallest dtaidistance window that admits a zero-based feature cell."""
    row = int(row)
    column = int(column)
    return max(
        1,
        row - max(0, int(length1) - int(length2)) - column + 1,
        column - row - max(0, int(length2) - int(length1)) + 1,
    )


def _cell_clearance(row, column, length1, length2, window_frames):
    bounds = dtw_band_row_bounds(row, length1, length2, window_frames)
    if not bounds["lower"] <= column <= bounds["upper"]:
        raise ValueError(
            f"Path cell ({row}, {column}) lies outside DTW band "
            f"[{bounds['lower']}, {bounds['upper']}]"
        )

    candidates = []
    if bounds["lower_is_active_band"]:
        candidates.append((column - bounds["lower"], "lower"))
    if bounds["upper_is_active_band"]:
        candidates.append((bounds["upper"] - column, "upper"))
    if not candidates:
        clearance, side = None, None
    else:
        clearance, side = min(candidates)
    return {
        **bounds,
        "clearance_frames": int(clearance) if clearance is not None else None,
        "nearest_active_boundary": side,
    }


def analyze_path_band(path, length1, length2, window_frames, hop_length, sr,
                      proximity_frames=3):
    """Summarize how closely a recovered path approaches restrictive edges."""
    length1 = int(length1)
    length2 = int(length2)
    window = effective_window_frames(length1, length2, window_frames)
    frame_seconds = float(hop_length) / float(sr)
    active = []
    required_window = 1
    row_index = defaultdict(list)

    for row_value, column_value in path:
        row = int(row_value)
        column = int(column_value)
        detail = _cell_clearance(row, column, length1, length2, window)
        detail.update({"row": row, "column": column})
        row_index[row].append(detail)
        required_window = max(
            required_window,
            required_window_for_cell(row, column, length1, length2),
        )
        if detail["clearance_frames"] is not None:
            active.append(detail)

    minimum = min(
        active,
        key=lambda item: (item["clearance_frames"], item["row"], item["column"]),
        default=None,
    )
    proximity = [
        item for item in active
        if item["clearance_frames"] <= int(proximity_frames)
    ]
    compact_shape = compact_wps_shape(length1, length2, window)
    summary = {
        "length1": length1,
        "length2": length2,
        "window_frames": int(window),
        "window_sec": float(window * frame_seconds),
        "compact_shape": compact_shape,
        "compact_matrix_mib": (
            compact_shape[0] * compact_shape[1] * FLOAT64_BYTES / 1024 ** 2
        ),
        "required_window_frames_for_recovered_path": int(required_window),
        "required_window_sec_for_recovered_path": float(required_window * frame_seconds),
        "active_boundary_path_points": len(active),
        "near_boundary_threshold_frames": int(proximity_frames),
        "near_boundary_path_points": len(proximity),
        "touching_boundary_path_points": sum(
            item["clearance_frames"] == 0 for item in active
        ),
        "minimum_active_clearance_frames": (
            minimum["clearance_frames"] if minimum is not None else None
        ),
        "minimum_active_clearance_sec": (
            minimum["clearance_frames"] * frame_seconds
            if minimum is not None else None
        ),
        "minimum_active_clearance_point": minimum,
        "near_boundary_points": proximity,
        "row_index": dict(row_index),
    }
    return summary


def timestamp_band_clearance(path_analysis, t1_frame_float, hop_length, sr,
                             proximity_frames=3):
    """Return the closest path-to-band clearance at the nearest rec1 row."""
    length1 = path_analysis["length1"]
    row = max(0, min(int(round(float(t1_frame_float))), length1 - 1))
    row_details = path_analysis["row_index"].get(row, [])
    active = [
        item for item in row_details if item["clearance_frames"] is not None
    ]
    nearest = min(
        active,
        key=lambda item: (item["clearance_frames"], item["column"]),
        default=None,
    )
    frame_seconds = float(hop_length) / float(sr)
    if nearest is None:
        bounds = dtw_band_row_bounds(
            row,
            path_analysis["length1"],
            path_analysis["length2"],
            path_analysis["window_frames"],
        )
        return {
            "dtw_band_row": row,
            "dtw_band_lower_frame": bounds["lower"],
            "dtw_band_upper_frame": bounds["upper"],
            "dtw_band_clearance_frames": None,
            "dtw_band_clearance_sec": None,
            "dtw_band_nearest_boundary": None,
            "dtw_band_near_boundary": False,
        }
    clearance = nearest["clearance_frames"]
    return {
        "dtw_band_row": row,
        "dtw_band_lower_frame": nearest["lower"],
        "dtw_band_upper_frame": nearest["upper"],
        "dtw_band_clearance_frames": clearance,
        "dtw_band_clearance_sec": float(clearance * frame_seconds),
        "dtw_band_nearest_boundary": nearest["nearest_active_boundary"],
        "dtw_band_near_boundary": bool(clearance <= int(proximity_frames)),
    }


def path_squared_euclidean_objective(path, sequence1, sequence2, penalty=0.0):
    """Independently calculate dtaidistance's internal squared objective."""
    sequence1 = np.asarray(sequence1, dtype=np.float64)
    sequence2 = np.asarray(sequence2, dtype=np.float64)
    value = 0.0
    previous = None
    internal_penalty = float(penalty) ** 2
    for row, column in path:
        delta = sequence1[int(row)] - sequence2[int(column)]
        value += float(np.sum(delta * delta))
        if previous is not None:
            dr = int(row) - previous[0]
            dc = int(column) - previous[1]
            if (dr, dc) in ((1, 0), (0, 1)):
                value += internal_penalty
        previous = (int(row), int(column))
    return value


def best_path_full_with_c_tie_order(paths, penalty=0.0):
    """Backtrack an expanded WPS using dtw_best_path's diagonal/left/up ties."""
    paths = np.asarray(paths)
    row = int(paths.shape[0] - 1)
    column = int(paths.shape[1] - 1)
    internal_penalty = float(penalty) ** 2
    reverse_path = []
    if paths[row, column] != -1:
        reverse_path.append((row - 1, column - 1))

    while row > 0 and column > 0:
        diagonal = paths[row - 1, column - 1]
        left = paths[row, column - 1] + internal_penalty
        up = paths[row - 1, column] + internal_penalty
        if diagonal <= left and diagonal <= up:
            row -= 1
            column -= 1
        elif left <= up:
            column -= 1
        else:
            row -= 1
        if paths[row, column] != -1:
            reverse_path.append((row - 1, column - 1))

    reverse_path.pop()
    reverse_path.reverse()
    return reverse_path


def array_mib(*shape, itemsize=FLOAT64_BYTES):
    return math.prod(int(value) for value in shape) * int(itemsize) / 1024 ** 2


def estimate_beethoven_memory_scenarios():
    """Measured-calibrated projections for the requested full-piece scenarios."""
    base_hop = 2048
    base_length1 = 19079
    base_length2 = 21092
    sr = 22050
    base_forward_peak_mib = 1391.07421875
    base_complete_peak_mib = 3538.6

    def lengths_for_hop(hop):
        scale = base_hop / hop
        return int(round(base_length1 * scale)), int(round(base_length2 * scale))

    def dynamic_components(hop, stack_depth, window_sec, concurrent):
        length1, length2 = lengths_for_hop(hop)
        window = None if window_sec is None else int(window_sec * sr / hop)
        forward_shape = compact_wps_shape(length1, length2, window)
        backward_shape = compact_wps_shape(length2, length1, window)
        forward_wps = array_mib(*forward_shape)
        backward_wps = array_mib(*backward_shape)
        primary_dims = 13 * stack_depth
        primary_features = array_mib(length1 + length2, primary_dims)
        reverse_features = primary_features
        mfcc_features = array_mib(length1 + length2, 38 * 15)
        if concurrent:
            verification_wps = backward_wps + 2 * forward_wps
        else:
            verification_wps = max(backward_wps, forward_wps)
        complete_dynamic = (
            primary_features + reverse_features + mfcc_features + verification_wps
        )
        return {
            "length1": length1,
            "length2": length2,
            "window_frames": window,
            "compact_width": forward_shape[1],
            "forward_wps_mib": forward_wps,
            "backward_wps_mib": backward_wps,
            "primary_feature_pair_mib": primary_features,
            "complete_dynamic_mib": complete_dynamic,
        }

    base = dynamic_components(base_hop, 9, 30, concurrent=True)
    base_sequential = dynamic_components(base_hop, 9, 30, concurrent=False)
    forward_fixed_mib = (
        base_forward_peak_mib
        - base["primary_feature_pair_mib"]
        - base["backward_wps_mib"]
    )
    complete_fixed_mib = base_complete_peak_mib - base["complete_dynamic_mib"]

    requested = [
        (2048, 9, 30),
        (2048, 9, 45),
        (2048, 9, 60),
        (2048, 9, None),
        (1024, 9, 30),
        (1024, 17, 30),
        (512, 17, 30),
        (512, 33, 30),
    ]
    rows = []
    for hop, depth, window_sec in requested:
        concurrent = dynamic_components(hop, depth, window_sec, concurrent=True)
        sequential = dynamic_components(hop, depth, window_sec, concurrent=False)
        forward_peak = (
            forward_fixed_mib
            + concurrent["primary_feature_pair_mib"]
            + concurrent["forward_wps_mib"]
        )
        rows.append({
            "hop_length": hop,
            "frame_ms": 1000 * hop / sr,
            "stack_depth": depth,
            "centered_context_span_sec": (depth - 1) * hop / sr,
            "window_sec": window_sec,
            **concurrent,
            "projected_forward_peak_mib": forward_peak,
            "projected_complete_concurrent_peak_mib": (
                complete_fixed_mib + concurrent["complete_dynamic_mib"]
            ),
            "projected_complete_sequential_peak_mib": (
                complete_fixed_mib + sequential["complete_dynamic_mib"]
            ),
        })

    return {
        "calibration": {
            "forward_peak_mib": base_forward_peak_mib,
            "complete_peak_mib": base_complete_peak_mib,
            "baseline_hop": base_hop,
            "baseline_stack_depth": 9,
            "baseline_window_sec": 30,
            "forward_fixed_mib": forward_fixed_mib,
            "complete_fixed_mib": complete_fixed_mib,
            "baseline_sequential_dynamic_mib": base_sequential["complete_dynamic_mib"],
        },
        "scenarios": rows,
    }
