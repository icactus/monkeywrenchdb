# Packed DTW engine

Dependency-free Rust `cdylib`, called from Python through `ctypes`. Build once:

```bash
python scripts/build_rust_dtw.py --test
```

The build requires a Rust toolchain, uses Cargo's offline mode, and records the
compiler and source hashes in `target/release/build-info.json`. There are no
third-party Rust crates. Alignment never installs dependencies or compiles code.
The local isolated toolchain under `artifacts/rust-dtw-toolchain/` is supported
by the builder; a normal Rust installation on PATH also works.

Use from the existing pipeline:

```python
from scripts.improved_audio_sync import AudioSync

syncer = AudioSync(dtw_backend="rust")
path = syncer.run_hybrid_sync(features1, features2)
```

The full runner also accepts `run_pipeline_custom(..., dtw_backend="rust")`.
Its forward, backward, MFCC, and reversed-feature DTW passes use that choice.
The default remains `"c"`. A missing Rust build raises a clear error when Rust
is selected; it does not silently switch engines.

The preset CLI accepts `--dtw-backend rust`, `--dtw-window-sec SECONDS`,
`--dtw-unrestricted`, and `--dtw-workspace-mib MIB`. Use the usual feature-mode,
hop-length, and feature-stack flags for controlled quality experiments.

For feature experiments, pass any nonempty real `(frames, dimensions)` arrays
with matching dimensions. The Python wrapper converts to aligned contiguous
float64 storage. `scripts.rust_dtw.warping_path(a, b, window=322)` returns a
NumPy path and allocation/objective statistics. No input is retained after a
call. Each call owns its workspace, and `ctypes.CDLL` releases the GIL.
Keep feature buffers stable for the duration of active alignment calls.

Supported objective: squared Euclidean local distance, fixed endpoints, zero
penalty, no pruning/psi relaxation. Window geometry matches DTAIDistance's
default two-diagonal window, including the sequence-length difference.
Traceback favors diagonal, then left, then up, including ties introduced by
square-root rounding in the C backend. Accumulated costs stay float64.
Unsupported objectives are not approximated. Onset snapping and local
refinement remain disabled in the pipeline.

`AudioSync(dtw_backend="rust", dtw_window_sec=None)` enables unrestricted
global search; positive seconds configure a wider/narrower two-diagonal band.
Timestamp band diagnostics use the same configured window. The low-level
wrapper uses `window=0` for unrestricted search.

## Memory

For lengths `n`, `m` and positive frame window `w`, let
`t = max(0, min(n, m) - w)`. The number of admissible cells is
`n*m - t*(t+1)`. Unrestricted search admits `n*m` cells. Logical native
workspace is:

```text
ceil(cells / 4)                  two-bit traceback
+ 2*(m+1)*8                    rolling float64 cost rows
+ 3*n*sizeof(size_t)           row starts, ends, packed offsets
```

The wrapper's default native workspace limit is 512 MiB per call. Override
with `max_workspace_bytes=...`, or `dtw_max_workspace_bytes=...` on AudioSync
and the full runner. An excessive request raises `MemoryError` before allocating
the traceback/cost rows. Allocation failures and numerical overflow also return
explicit errors; native panics do not unwind through Python.

This is a workspace limit, not a process limit: input arrays, float64 copies,
caller-owned path storage, Python imports, audio/feature extraction, and other
concurrent passes are separate. RSS measurements in the benchmark capture
resident inputs/imports and alignment, excluding feature extraction.

## Validation

```bash
python scripts/build_rust_dtw.py --test
OPENBLAS_NUM_THREADS=2 python -m pytest -q tests/test_rust_dtw.py
python -u scripts/benchmark_rust_dtw.py \
  --out dtw_logs/rust-packed-reproduction
```

The recording suite reuses frozen inputs and annotations from the version
benchmark, runs fresh compact C/Rust processes sequentially, and excludes the
first/last two eligible markers from primary scoring. Larger fixed edge margins,
full raw scores, structural boundaries, and low-source-energy diagnostics remain
available. The short Beethoven excerpt overlaps the full symphony.

The algorithm uses the usual DTW recurrence; upstream compatibility details
were checked against the pinned DTAIDistance 2.5.1 source distribution from
[PyPI](https://pypi.org/project/dtaidistance/2.5.1/). The C ABI follows the
[Rust FFI documentation](https://doc.rust-lang.org/nomicon/ffi.html).
