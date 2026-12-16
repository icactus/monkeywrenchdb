"""Independent C-backend equivalence and native-boundary regression checks."""
import ctypes
from contextlib import redirect_stdout
import io
from concurrent.futures import ThreadPoolExecutor
import unittest
from unittest.mock import patch

import numpy as np
from dtaidistance import dtw_cc, dtw_ndim

from scripts.dtw_diagnostics import dtw_band_row_bounds
from scripts.rust_dtw import _load, _Stats, library_path, warping_path, warping_path_convex_f32
from scripts.improved_audio_sync import AudioSync


@unittest.skipUnless(library_path().is_file(), "Build Rust DTW with python scripts/build_rust_dtw.py --test")
class RustDtwTests(unittest.TestCase):
    def compare(self, a, b, window):
        a64 = np.ascontiguousarray(a, dtype=np.float64)
        b64 = np.ascontiguousarray(b, dtype=np.float64)
        distance, matrix = dtw_ndim.warping_paths_fast(a64, b64, window=window, penalty=0, compact=True)
        expected = np.asarray(dtw_cc.best_path_compact(matrix, len(a), len(b), window=window, penalty=0))
        path, stats = warping_path(a, b, window=window)
        np.testing.assert_array_equal(path[[0, -1]], [[0, 0], [len(a) - 1, len(b) - 1]])
        steps = np.diff(path, axis=0)
        self.assertTrue(np.all((steps >= 0) & (steps <= 1)) and np.all(steps.sum(axis=1) > 0))
        for i, j in path:
            band = dtw_band_row_bounds(i, len(a), len(b), window)
            self.assertTrue(band["lower"] <= j <= band["upper"])
        np.testing.assert_array_equal(path, expected)
        cost = np.sum((a64[path[:, 0]] - b64[path[:, 1]]) ** 2)
        self.assertAlmostEqual(cost, distance ** 2, places=8)
        self.assertAlmostEqual(stats["objective_squared"], distance ** 2, places=8)
        self.assertEqual(stats["trace_bytes"], (stats["cells"] + 3) // 4)
        tail = max(0, min(len(a), len(b)) - (window or max(len(a), len(b))))
        self.assertEqual(stats["cells"], len(a) * len(b) - tail * (tail + 1))
        return path, stats

    def test_unequal_lengths_bands_silence_and_repeated_notes(self):
        rng = np.random.default_rng(1024)
        for n, m in ((1, 1), (1, 9), (9, 1), (2, 17), (17, 2), (7, 7), (31, 47), (47, 31)):
            for dims in (1, 3, 13):
                for window in (0, 1, 2, 8):
                    for kind in ("random", "silence", "quantized"):
                        with self.subTest(n=n, m=m, dims=dims, window=window, kind=kind):
                            if kind == "silence":
                                a, b = np.zeros((n, dims)), np.zeros((m, dims))
                            elif kind == "quantized":
                                a = rng.integers(-2, 3, (n, dims)).astype(float)
                                b = rng.integers(-2, 3, (m, dims)).astype(float)
                            else:
                                a, b = rng.normal(size=(n, dims)), rng.normal(size=(m, dims))
                            self.compare(a, b, window)

    def test_float32_and_noncontiguous_features(self):
        rng = np.random.default_rng(4)
        a = rng.normal(size=(37, 26)).astype(np.float32)[:, ::2]
        b = rng.normal(size=(43, 26)).astype(np.float32)[:, ::2]
        self.compare(a, b, 4)
        self.compare(a[::-1], b[::-1], 4)

    def test_concurrent_calls_have_independent_workspaces(self):
        rng = np.random.default_rng(9)
        pairs = [(rng.normal(size=(250, dims)), rng.normal(size=(281, dims))) for dims in (13, 117, 600)]
        expected = [self.compare(a, b, 8)[0] for a, b in pairs]
        with ThreadPoolExecutor(max_workers=3) as pool:
            results = list(pool.map(lambda k: warping_path(*pairs[k % 3], window=8)[0], range(9)))
        for k, path in enumerate(results):
            np.testing.assert_array_equal(path, expected[k % 3])

    def test_full_runner_keeps_all_verification_channels_and_json_results(self):
        import json
        from scripts import run_full_pipeline_web as pipeline
        rng = np.random.default_rng(43)
        a, b = rng.normal(size=(32, 117)), rng.normal(size=(39, 117))
        y1 = rng.normal(size=(31 * 1024 + 1)).astype(np.float32)
        y2 = rng.normal(size=(38 * 1024 + 1)).astype(np.float32)
        calls = []
        original = pipeline.AudioSync.run_hybrid_sync
        def tracked(self, f1, f2):
            calls.append((self.dtw_backend, f1.shape[1]))
            return original(self, f1, f2)
        def cached(self, *args, **kwargs):
            return self.run_hybrid_sync(a, b), y1, y2, a, b, y1, y2
        def reverse_features(self, y, *args, **kwargs):
            return (a if len(y) == len(y1) else b)[::-1].copy()
        timestamps = [{"mix": k + 1, "t": t} for k, t in enumerate((0.1, 0.3, 0.7, 1.1))]
        outputs = []
        with patch.object(pipeline.AudioSync, "run_sync", cached), \
             patch.object(pipeline.AudioSync, "run_hybrid_sync", tracked), \
             patch.object(pipeline.AudioSync, "extract_features", reverse_features), \
             patch.object(pipeline.AudioSync, "download_audio", side_effect=AssertionError("Unexpected download")):
            for backend in ("c", "rust"):
                calls.clear()
                result = pipeline.run_pipeline_custom("cached:source", "cached:target", 0, None, 0, None,
                    timestamps, hop_length=1024, dtw_backend=backend)
                self.assertEqual(len(calls), 4)
                self.assertTrue(all(engine == backend for engine, _ in calls))
                self.assertEqual(sum(dims == 117 for _, dims in calls), 3)
                self.assertTrue(any(dims > 117 for _, dims in calls))
                outputs.append(json.dumps(result["final_results"], sort_keys=True, allow_nan=False))
        self.assertEqual(outputs[0], outputs[1])

    def test_pipeline_uses_selected_backend_and_configured_window(self):
        rng = np.random.default_rng(33)
        a, b = rng.normal(size=(31, 13)), rng.normal(size=(39, 13))
        for window_sec in (0.1, None):
            c = AudioSync(sr=100, hop_length=10, dtw_window_sec=window_sec)
            rust = AudioSync(sr=100, hop_length=10, dtw_backend="rust", dtw_window_sec=window_sec)
            logs = io.StringIO()
            with redirect_stdout(logs):
                expected = c.run_hybrid_sync(a, b)
                actual = rust.run_hybrid_sync(a, b)
            np.testing.assert_array_equal(actual, expected)
            self.assertIn("Packed traceback:", logs.getvalue())
        with self.assertRaises(ValueError):
            AudioSync(dtw_backend="typo")

    def test_memory_budget_and_overflow_errors_are_explicit(self):
        a = np.zeros((10, 3))
        with self.assertRaises(MemoryError):
            warping_path(a, a, max_workspace_bytes=1)
        with self.assertRaises(ValueError):
            warping_path(np.array([[np.finfo(float).max]]), np.array([[-np.finfo(float).max]]))
        with self.assertRaises(OverflowError):
            warping_path(a, a, window=2 ** 100)

    def test_invalid_features_fail_before_native_alignment(self):
        good = np.zeros((5, 3))
        for bad in (np.zeros((0, 3)), np.zeros((5, 0)), np.zeros((5, 4)),
                    np.zeros(5), np.full((5, 3), np.nan), np.full((5, 3), np.inf),
                    np.zeros((5, 3), dtype=complex), np.full((5, 3), "x")):
            with self.subTest(shape=bad.shape, dtype=bad.dtype):
                with self.assertRaises(ValueError):
                    warping_path(bad, good)
        with self.assertRaises(ValueError):
            warping_path(good, good, window=-1)

    def test_ffi_rejects_null_and_overflow_without_reading_invalid_lengths(self):
        lib = _load(library_path())
        a = np.zeros((1, 1))
        pointer = a.ctypes.data_as(ctypes.POINTER(ctypes.c_double))
        output = np.empty((2, 2), dtype=np.uintp)
        out = output.ctypes.data_as(ctypes.POINTER(ctypes.c_size_t))
        stats = _Stats()
        self.assertEqual(lib.mw_dtw_path(None, 1, pointer, 1, 1, 0, 1024, out, 2, ctypes.byref(stats)), 1)
        self.assertEqual(lib.mw_dtw_path(pointer, np.iinfo(np.uintp).max, pointer, 1, 3, 0,
                                         1024, out, 2, ctypes.byref(stats)), 5)

    def test_zero_cost_ties_between_distinct_anchors_progress_smoothly(self):
        for n, m in [(60, 90), (90, 60)]:
            a, b = np.ones((n, 4)), np.ones((m, 4))
            a[0] = b[0] = 2
            a[-1] = b[-1] = -2
            path, stats = warping_path_convex_f32(a, b, window=30)
            self.assertEqual(stats["objective_squared"], 0)
            self.assertTrue(np.all(np.diff(path, axis=0) > 0))
            pred = np.interp(np.arange(n), path[:, 0], path[:, 1])
            np.testing.assert_allclose(pred, np.linspace(0, m - 1, n), atol=1)

    def test_convex_f32_matches_reference_dp_and_avoids_flat_stalls(self):
        rng = np.random.default_rng(2026)
        a = rng.normal(size=(45, 21)).astype(np.float32)
        b = rng.normal(size=(53, 21)).astype(np.float32)
        for window in (0, 12):
            path, stats = warping_path_convex_f32(a, b, window=window)
            self.assertEqual(tuple(path[0]), (0, 0))
            self.assertEqual(tuple(path[-1]), (len(a) - 1, len(b) - 1))
            self.assertTrue(np.all(np.diff(path, axis=0) >= 0))
            self.assertEqual(stats["path_len"], len(path))
            self.assertGreater(stats["trace_bytes"], 0)

            # Exact reference DP parity check
            n, m = len(a), len(b)
            C = np.sum((a[:, None, :].astype(np.float64) - b[None, :, :].astype(np.float64)) ** 2, axis=2)
            INF = 1e30
            dp = np.full((n, m), INF, dtype=np.float64)
            width = m if window == 0 else min(m, 2 * window + 1)
            denom = max(1, n - 1)
            dp[0, 0] = C[0, 0]
            for i in range(n):
                if width >= m:
                    lo, hi = 0, m - 1
                else:
                    jc = (i * (m - 1) + denom // 2) // denom
                    lo = min(max(0, jc - window), m - width)
                    hi = lo + width - 1
                for j in range(lo, hi + 1):
                    if i == 0 and j == 0:
                        continue
                    c = C[i, j]
                    best = INF
                    if i >= 1 and j >= 1 and dp[i - 1, j - 1] < INF:
                        best = min(best, dp[i - 1, j - 1] + 2.0 * c)
                    if i >= 2 and j >= 1 and dp[i - 2, j - 1] < INF and dp[i - 1, j] < INF:
                        best = min(best, dp[i - 2, j - 1] + 3.15 * (0.5 * (C[i - 1, j] + c)))
                    if i >= 1 and j >= 2 and dp[i - 1, j - 2] < INF and j > lo:
                        best = min(best, dp[i - 1, j - 2] + 3.15 * (0.5 * (C[i, j - 1] + c)))
                    if (
                        i >= 3 and j >= 2 and dp[i - 3, j - 2] < INF
                        and dp[i - 2, j - 1] < INF and dp[i - 1, j] < INF
                    ):
                        best = min(best, dp[i - 3, j - 2] + 5.05 * ((C[i - 2, j - 1] + C[i - 1, j] + c) / 3.0))
                    if (
                        i >= 2 and j >= 3 and j > lo
                        and dp[i - 2, j - 3] < INF and dp[i - 1, j - 2] < INF
                    ):
                        best = min(best, dp[i - 2, j - 3] + 5.05 * ((C[i - 1, j - 2] + C[i, j - 1] + c) / 3.0))
                    if i >= 1 and dp[i - 1, j] < INF:
                        best = min(best, dp[i - 1, j] + 3.5 * c)
                    if j > lo and dp[i, j - 1] < INF:
                        best = min(best, dp[i, j - 1] + 3.5 * c)
                    dp[i, j] = best
            self.assertAlmostEqual(stats["objective_squared"], dp[n - 1, m - 1], delta=1e-2)

        # Flat sustained region (tempo 1.5x slower in b) must progress proportionally, not stall
        flat_a = np.full((60, 4), 1.0, dtype=np.float32)
        flat_b = np.full((90, 4), 1.0, dtype=np.float32)
        flat_a[0] = 2.0
        flat_b[0] = 2.0
        flat_a[-1] = -2.0
        flat_b[-1] = -2.0
        flat_a[1:-1] += 0.25
        flat_b[1:-1] -= 0.25
        fpath, _ = warping_path_convex_f32(flat_a, flat_b, window=30)
        mid_j = float(np.median(fpath[fpath[:, 0] == 30, 1]))
        self.assertAlmostEqual(mid_j, 45.0, delta=3.0)

        # Memory budget and invalid input validation
        with self.assertRaises(MemoryError):
            warping_path_convex_f32(a, b, window=10, max_workspace_bytes=1)
        with self.assertRaises(ValueError):
            warping_path_convex_f32(a, b, window=-1)
        with self.assertRaises(ValueError):
            warping_path_convex_f32(np.full((5, 3), np.nan, dtype=np.float32), np.zeros((5, 3), dtype=np.float32))


if __name__ == "__main__":
    unittest.main()
