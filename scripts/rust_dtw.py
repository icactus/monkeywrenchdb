"""NumPy/ctypes interface to the opt-in packed Rust DTW backend.

ctypes.CDLL releases the GIL. Buffers remain owned by Python during the call;
the library borrows input arrays and writes into a caller-owned path buffer.
Each call owns its native workspace; concurrent alignments share no state.
"""
import ctypes
from functools import lru_cache
import operator
import os
from pathlib import Path
import sys

import numpy as np

VERSION = "0.1.0"
ROOT = Path(__file__).resolve().parents[1]
DEFAULT_WORKSPACE_BYTES = 512 * 1024 * 1024


class _Stats(ctypes.Structure):
    _fields_ = [(name, ctypes.c_size_t) for name in ("path_len", "cells", "trace_bytes", "workspace_bytes")]
    _fields_.append(("objective_squared", ctypes.c_double))


def library_path(path=None):
    if path is not None:
        return Path(path).resolve()
    if os.environ.get("MONKEYWRENCH_DTW_LIBRARY"):
        return Path(os.environ["MONKEYWRENCH_DTW_LIBRARY"]).resolve()
    name = "monkeywrench_dtw.dll" if sys.platform == "win32" else (
        "libmonkeywrench_dtw.dylib" if sys.platform == "darwin" else "libmonkeywrench_dtw.so")
    return ROOT / "native/packed_dtw/target/release" / name


@lru_cache(maxsize=4)
def _load(path):
    if not path.is_file():
        raise RuntimeError("Rust DTW library is missing. Run: python scripts/build_rust_dtw.py --test")
    lib = ctypes.CDLL(str(path))
    lib.mw_dtw_abi_version.argtypes = []
    lib.mw_dtw_abi_version.restype = ctypes.c_uint32
    if lib.mw_dtw_abi_version() != 1:
        raise RuntimeError("Rust DTW ABI mismatch; rebuild the native library")
    size = ctypes.c_size_t
    lib.mw_dtw_path.argtypes = [ctypes.POINTER(ctypes.c_double), size,
        ctypes.POINTER(ctypes.c_double), size, size, size, size,
        ctypes.POINTER(size), size, ctypes.POINTER(_Stats)]
    lib.mw_dtw_path.restype = ctypes.c_int
    if hasattr(lib, "mw_dtw_path_f32"):
        lib.mw_dtw_path_f32.argtypes = [ctypes.POINTER(ctypes.c_float), size,
            ctypes.POINTER(ctypes.c_float), size, size, size, size,
            ctypes.POINTER(size), size, ctypes.POINTER(_Stats)]
        lib.mw_dtw_path_f32.restype = ctypes.c_int
    if hasattr(lib, "mw_dtw_path_convex_f32"):
        lib.mw_dtw_path_convex_f32.argtypes = [ctypes.POINTER(ctypes.c_float), size,
            ctypes.POINTER(ctypes.c_float), size, size, size, size,
            ctypes.POINTER(size), size, ctypes.POINTER(_Stats)]
        lib.mw_dtw_path_convex_f32.restype = ctypes.c_int
    return lib


def warping_path(a, b, *, window=0, max_workspace_bytes=DEFAULT_WORKSPACE_BYTES, native_library=None):
    """Return (path, stats) with C-compatible window, endpoints, and zero penalty.

    Workspace budget excludes inputs, their possible dtype/contiguity copies,
    and output. It is a per-call limit, not a whole-process/concurrency limit.
    window=0 means unrestricted. No pruning, psi relaxation, or nonzero penalty
    is implemented; unsupported behavior is not silently approximated.
    """
    window = operator.index(window)
    budget = operator.index(max_workspace_bytes)
    if window < 0 or budget < 1:
        raise ValueError("window must be nonnegative and max_workspace_bytes positive")
    if window > np.iinfo(np.uintp).max or budget > np.iinfo(np.uintp).max:
        raise OverflowError("window/workspace budget exceeds the native integer range")
    a = np.asarray(a)
    b = np.asarray(b)
    if a.ndim != 2 or b.ndim != 2 or not len(a) or not len(b) or not a.shape[1] or a.shape[1] != b.shape[1]:
        raise ValueError("Features must be nonempty (frames, dimensions) arrays with matching dimensions")
    if not np.issubdtype(a.dtype, np.number) or not np.issubdtype(b.dtype, np.number) or np.iscomplexobj(a) or np.iscomplexobj(b):
        raise ValueError("Features must be real numeric arrays")
    a = np.require(a, dtype=np.float64, requirements=["C", "A"])
    b = np.require(b, dtype=np.float64, requirements=["C", "A"])
    # Native code checks finiteness again for callers other than this wrapper.
    if not np.isfinite(a).all() or not np.isfinite(b).all():
        raise ValueError("Features contain NaN or infinity")
    lib = _load(library_path(native_library))
    output = np.empty((len(a) + len(b), 2), dtype=np.uintp)
    stats = _Stats()
    status = lib.mw_dtw_path(a.ctypes.data_as(ctypes.POINTER(ctypes.c_double)), len(a),
        b.ctypes.data_as(ctypes.POINTER(ctypes.c_double)), len(b), a.shape[1], window, budget,
        output.ctypes.data_as(ctypes.POINTER(ctypes.c_size_t)), len(output), ctypes.byref(stats))
    if status in (2, 3):
        raise MemoryError("Rust DTW allocation failed or exceeded max_workspace_bytes")
    if status == 5:
        raise OverflowError("Rust DTW dimensions overflow the native address range")
    if status == 4:
        raise ValueError("No finite DTW path: local or accumulated costs overflowed")
    if status:
        raise RuntimeError(f"Rust DTW failed with native status {status}")
    if not 1 <= stats.path_len <= len(output):
        raise RuntimeError("Rust DTW returned an invalid path length")
    # Copy only the completed path, allowing the oversized output to be freed.
    path = output[:stats.path_len].astype(np.int64)
    return path, {name: getattr(stats, name) for name, _ in _Stats._fields_}


def warping_path_f32(a, b, *, window=0, max_workspace_bytes=DEFAULT_WORKSPACE_BYTES, native_library=None):
    """Fast AVX2+FMA f32-feature packed Rust DTW with f64 accumulated path costs."""
    window = operator.index(window)
    budget = operator.index(max_workspace_bytes)
    if window < 0 or budget < 1:
        raise ValueError("window must be nonnegative and max_workspace_bytes positive")
    if window > np.iinfo(np.uintp).max or budget > np.iinfo(np.uintp).max:
        raise OverflowError("window/workspace budget exceeds the native integer range")
    a = np.asarray(a)
    b = np.asarray(b)
    if a.ndim != 2 or b.ndim != 2 or not len(a) or not len(b) or not a.shape[1] or a.shape[1] != b.shape[1]:
        raise ValueError("Features must be nonempty (frames, dimensions) arrays with matching dimensions")
    if not np.issubdtype(a.dtype, np.number) or not np.issubdtype(b.dtype, np.number) or np.iscomplexobj(a) or np.iscomplexobj(b):
        raise ValueError("Features must be real numeric arrays")
    a = np.require(a, dtype=np.float32, requirements=["C", "A"])
    b = np.require(b, dtype=np.float32, requirements=["C", "A"])
    if not np.isfinite(a).all() or not np.isfinite(b).all():
        raise ValueError("Features contain NaN or infinity")
    lib = _load(library_path(native_library))
    if not hasattr(lib, "mw_dtw_path_f32"):
        return warping_path(a, b, window=window, max_workspace_bytes=max_workspace_bytes, native_library=native_library)
    output = np.empty((len(a) + len(b), 2), dtype=np.uintp)
    stats = _Stats()
    status = lib.mw_dtw_path_f32(a.ctypes.data_as(ctypes.POINTER(ctypes.c_float)), len(a),
        b.ctypes.data_as(ctypes.POINTER(ctypes.c_float)), len(b), a.shape[1], window, budget,
        output.ctypes.data_as(ctypes.POINTER(ctypes.c_size_t)), len(output), ctypes.byref(stats))
    if status in (2, 3):
        raise MemoryError("Rust DTW allocation failed or exceeded max_workspace_bytes")
    if status == 5:
        raise OverflowError("Rust DTW dimensions overflow the native address range")
    if status == 4:
        raise ValueError("No finite DTW path: local or accumulated costs overflowed")
    if status:
        raise RuntimeError(f"Rust DTW failed with native status {status}")
    if not 1 <= stats.path_len <= len(output):
        raise RuntimeError("Rust DTW returned an invalid path length")
    path = output[:stats.path_len].astype(np.int64)
    return path, {name: getattr(stats, name) for name, _ in _Stats._fields_}


def warping_path_convex_f32(a, b, *, window=0, max_workspace_bytes=DEFAULT_WORKSPACE_BYTES, native_library=None):
    """Fast AVX2+FMA f32 strictly-convex slope-constrained Rust DTW.

    Uses proportional diagonal bands and step set (1,1), (3,2)/(2,3), (2,1)/(1,2)
    plus high-cost (1,0)/(0,1) escape steps for extreme pauses/fermatas.
    """
    window = operator.index(window)
    budget = operator.index(max_workspace_bytes)
    if window < 0 or budget < 1:
        raise ValueError("window must be nonnegative and max_workspace_bytes positive")
    if window > np.iinfo(np.uintp).max or budget > np.iinfo(np.uintp).max:
        raise OverflowError("window/workspace budget exceeds the native integer range")
    a = np.asarray(a)
    b = np.asarray(b)
    if a.ndim != 2 or b.ndim != 2 or not len(a) or not len(b) or not a.shape[1] or a.shape[1] != b.shape[1]:
        raise ValueError("Features must be nonempty (frames, dimensions) arrays with matching dimensions")
    if not np.issubdtype(a.dtype, np.number) or not np.issubdtype(b.dtype, np.number) or np.iscomplexobj(a) or np.iscomplexobj(b):
        raise ValueError("Features must be real numeric arrays")
    a = np.require(a, dtype=np.float32, requirements=["C", "A"])
    b = np.require(b, dtype=np.float32, requirements=["C", "A"])
    if not np.isfinite(a).all() or not np.isfinite(b).all():
        raise ValueError("Features contain NaN or infinity")
    lib = _load(library_path(native_library))
    if not hasattr(lib, "mw_dtw_path_convex_f32"):
        raise RuntimeError("Rust DTW library missing mw_dtw_path_convex_f32. Run: python scripts/build_rust_dtw.py --test")
    output = np.empty((len(a) + len(b), 2), dtype=np.uintp)
    stats = _Stats()
    status = lib.mw_dtw_path_convex_f32(a.ctypes.data_as(ctypes.POINTER(ctypes.c_float)), len(a),
        b.ctypes.data_as(ctypes.POINTER(ctypes.c_float)), len(b), a.shape[1], window, budget,
        output.ctypes.data_as(ctypes.POINTER(ctypes.c_size_t)), len(output), ctypes.byref(stats))
    if status in (2, 3):
        raise MemoryError("Rust convex DTW allocation failed or exceeded max_workspace_bytes")
    if status == 5:
        raise OverflowError("Rust convex DTW dimensions overflow the native address range")
    if status == 4:
        raise ValueError("No finite convex DTW path: local or accumulated costs overflowed")
    if status:
        raise RuntimeError(f"Rust convex DTW failed with native status {status}")
    if not 1 <= stats.path_len <= len(output):
        raise RuntimeError("Rust convex DTW returned an invalid path length")
    path = output[:stats.path_len].astype(np.int64)
    return path, {name: getattr(stats, name) for name, _ in _Stats._fields_}
