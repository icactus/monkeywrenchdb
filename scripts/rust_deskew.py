"""Thin binary-pipe client for the static Rust PDF deskew worker (`mw-pdf-deskew-worker`).

Runs a single persistent static-musl child process per Python process, keeping
virtual memory tiny (no OpenCV) and working identically on Ubuntu and cPanel el8.
"""
import atexit
import os
from pathlib import Path
import struct
import subprocess
import threading

import numpy as np

ABI_VERSION = 1
OP_PING = 0
OP_DETECT_STAFF = 1
OP_BUILD_SURFACE_WARP = 2
OP_COMPUTE_GUTTER_SEAMS = 3
OP_PROCESS_SURFACE_PAGE = 4
OP_CLEAN_FRAME_BORDERS = 5
OP_ENCODE_CCITT4 = 6
OP_DETECT_STAFF_CCITT4 = 7
OP_PROCESS_SURFACE_CCITT4 = 8

ROOT = Path(__file__).resolve().parents[1]


def worker_binary_path(path=None):
    if path is not None:
        return Path(path).resolve()
    env_path = os.environ.get("MONKEYWRENCH_DESKEW_WORKER")
    if env_path:
        return Path(env_path).resolve()
    candidates = [
        Path(__file__).resolve().with_name("mw-pdf-deskew-worker"),
        ROOT / "native/pdf_deskew/target/x86_64-unknown-linux-musl/release/mw-pdf-deskew-worker",
        ROOT / "native/pdf_deskew/bin/mw-pdf-deskew-worker",
        ROOT / "native/pdf_deskew/target/release/mw-pdf-deskew-worker",
    ]
    for cand in candidates:
        if cand.is_file() and os.access(cand, os.X_OK):
            return cand
    return candidates[0]


def is_available(path=None):
    p = worker_binary_path(path)
    return p.is_file() and os.access(p, os.X_OK)


def _read_exact(stream, n):
    buf = bytearray(n)
    mv = memoryview(buf)
    got = 0
    while got < n:
        chunk = stream.readinto(mv[got:])
        if not chunk:
            raise RuntimeError("Rust deskew worker closed stdout unexpectedly.")
        got += chunk
    return buf


class RustDeskewWorker:
    def __init__(self, binary_path=None):
        self.binary = worker_binary_path(binary_path)
        if not (self.binary.is_file() and os.access(self.binary, os.X_OK)):
            raise RuntimeError(f"Rust deskew worker binary not found at {self.binary}")
        self._lock = threading.Lock()
        self._proc = subprocess.Popen(
            [str(self.binary)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            bufsize=0,
        )
        self._ping()

    def _ping(self):
        self._proc.stdin.write(bytes([OP_PING]))
        self._proc.stdin.flush()
        status, abi = struct.unpack("<BI", _read_exact(self._proc.stdout, 5))
        if status != 0 or abi != ABI_VERSION:
            self.close()
            raise RuntimeError(f"Rust deskew worker ABI mismatch: status={status} abi={abi}")

    def peak_rss_kb(self):
        proc = self._proc
        if proc is None or proc.poll() is not None:
            return 0
        try:
            for line in Path(f"/proc/{proc.pid}/status").read_text().splitlines():
                if line.startswith("VmHWM:"):
                    return int(line.split()[1])
        except OSError:
            pass
        return 0

    def close(self):
        proc = self._proc
        self._proc = None
        if proc is None:
            return
        try:
            if proc.stdin:
                proc.stdin.close()
        except OSError:
            pass
        try:
            proc.wait(timeout=2)
        except Exception:
            proc.kill()
            proc.wait()
        try:
            if proc.stdout:
                proc.stdout.close()
        except OSError:
            pass

    def _ensure_alive(self):
        if self._proc is None or self._proc.poll() is not None:
            self.close()
            self._proc = subprocess.Popen(
                [str(self.binary)],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                bufsize=0,
            )
            self._ping()

    def _read_detect_staff_body(self, out):
        border_changed, spacing, has_bbox = struct.unpack("<IdB", _read_exact(out, 13))
        bbox = None
        if has_bbox:
            bbox = struct.unpack("<4d", _read_exact(out, 32))
        n_rows = struct.unpack("<I", _read_exact(out, 4))[0]
        profile = []
        for _ in range(n_rows):
            intercept, intercept_x0, slope, angle, sag, rms, m = struct.unpack(
                "<6dI", _read_exact(out, 52)
            )
            raw = _read_exact(out, m * 24)
            xs = np.frombuffer(raw, dtype="<f8", count=m, offset=0).copy()
            ys = np.frombuffer(raw, dtype="<f8", count=m, offset=m * 8).copy()
            ws = np.frombuffer(raw, dtype="<f8", count=m, offset=m * 16).copy()
            profile.append({
                "intercept": intercept,
                "intercept_x0": intercept_x0,
                "slope": slope,
                "angle": angle,
                "sag": sag,
                "rms": rms,
                "xs": xs,
                "ys": ys,
                "ws": ws,
            })
        return profile, spacing, bbox, border_changed

    def send_detect_staff(self, gray, fixed_spacing=None, clean_borders=False):
        gray_c = np.ascontiguousarray(gray, dtype=np.uint8)
        height, width = gray_c.shape
        has_fixed = 1 if fixed_spacing is not None else 0
        fixed_val = float(fixed_spacing) if fixed_spacing is not None else 0.0
        header = struct.pack(
            "<BIIBdB",
            OP_DETECT_STAFF,
            width,
            height,
            has_fixed,
            fixed_val,
            1 if clean_borders else 0,
        )
        self._lock.acquire()
        try:
            self._ensure_alive()
            self._proc.stdin.write(header)
            self._proc.stdin.write(memoryview(gray_c))
            self._proc.stdin.flush()
        except Exception:
            self._lock.release()
            raise
        return ("gray", width, height, bool(clean_borders))

    def recv_detect_staff(self, token):
        kind, width, height, flag = token
        try:
            out = self._proc.stdout
            status = struct.unpack("<B", _read_exact(out, 1))[0]
            if kind == "ccitt4" and status == 2:
                return None
            if status != 0:
                raise RuntimeError(f"Rust detect_staff_geometry ({kind}) failed with status {status}")
            profile, spacing, bbox, border_changed = self._read_detect_staff_body(out)
            cleaned = None
            if kind == "gray":
                if flag:
                    cleaned = np.frombuffer(_read_exact(out, width * height), dtype=np.uint8).reshape(
                        height, width
                    ).copy()
            else:
                has_gray = struct.unpack("<B", _read_exact(out, 1))[0]
                if has_gray:
                    cleaned = np.frombuffer(_read_exact(out, width * height), dtype=np.uint8).reshape(
                        height, width
                    ).copy()
            return profile, spacing, bbox, border_changed, cleaned
        finally:
            self._lock.release()

    def detect_staff_geometry(self, gray, fixed_spacing=None, clean_borders=False):
        tok = self.send_detect_staff(gray, fixed_spacing=fixed_spacing, clean_borders=clean_borders)
        return self.recv_detect_staff(tok)

    def send_detect_staff_ccitt4(
        self,
        raw_bytes,
        src_w,
        src_h,
        dst_w,
        dst_h,
        invert=False,
        fixed_spacing=None,
        clean_borders=False,
        return_gray_mode=2,
    ):
        has_fixed = 1 if fixed_spacing is not None else 0
        fixed_val = float(fixed_spacing) if fixed_spacing is not None else 0.0
        header = struct.pack(
            "<BIIIIBBdBBI",
            OP_DETECT_STAFF_CCITT4,
            src_w,
            src_h,
            dst_w,
            dst_h,
            1 if invert else 0,
            has_fixed,
            fixed_val,
            1 if clean_borders else 0,
            int(return_gray_mode),
            len(raw_bytes),
        )
        self._lock.acquire()
        try:
            self._ensure_alive()
            self._proc.stdin.write(header)
            self._proc.stdin.write(raw_bytes)
            self._proc.stdin.flush()
        except Exception:
            self._lock.release()
            raise
        return ("ccitt4", dst_w, dst_h, int(return_gray_mode))

    def detect_staff_geometry_ccitt4(
        self,
        raw_bytes,
        src_w,
        src_h,
        dst_w,
        dst_h,
        invert=False,
        fixed_spacing=None,
        clean_borders=False,
        return_gray_mode=2,
    ):
        tok = self.send_detect_staff_ccitt4(
            raw_bytes,
            src_w,
            src_h,
            dst_w,
            dst_h,
            invert=invert,
            fixed_spacing=fixed_spacing,
            clean_borders=clean_borders,
            return_gray_mode=return_gray_mode,
        )
        return self.recv_detect_staff(tok)

    def process_surface_ccitt4(
        self,
        raw_bytes,
        width,
        height,
        invert=False,
        dx_grid=None,
        dy_grid=None,
        trim_borders=False,
        seams=None,
    ):
        has_warp = dx_grid is not None and dy_grid is not None
        left_seam = seams.get("left_seam") if seams else None
        right_seam = seams.get("right_seam") if seams else None
        left_arr = np.ascontiguousarray(left_seam, dtype="<f4") if left_seam is not None else None
        right_arr = np.ascontiguousarray(right_seam, dtype="<f4") if right_seam is not None else None

        header = struct.pack(
            "<BIIBBBII",
            OP_PROCESS_SURFACE_CCITT4,
            width,
            height,
            1 if invert else 0,
            1 if has_warp else 0,
            1 if trim_borders else 0,
            len(left_arr) if left_arr is not None else 0,
            len(right_arr) if right_arr is not None else 0,
        )
        with self._lock:
            self._ensure_alive()
            stdin = self._proc.stdin
            stdin.write(header)
            if has_warp:
                stdin.write(memoryview(np.ascontiguousarray(dx_grid, dtype="<f4")))
                stdin.write(memoryview(np.ascontiguousarray(dy_grid, dtype="<f4")))
            if left_arr is not None:
                stdin.write(memoryview(left_arr))
            if right_arr is not None:
                stdin.write(memoryview(right_arr))
            stdin.write(struct.pack("<I", len(raw_bytes)))
            stdin.write(raw_bytes)
            stdin.flush()

            out = self._proc.stdout
            status = struct.unpack("<B", _read_exact(out, 1))[0]
            if status == 2:
                return None
            if status != 0:
                raise RuntimeError(f"Rust process_surface_ccitt4 failed with status {status}")
            r0, g0, b0, out_mode, payload_len = struct.unpack("<BBBBI", _read_exact(out, 8))
            payload = bytes(_read_exact(out, payload_len))
        return (r0, g0, b0), out_mode, payload

    def build_surface_warp(self, gray, profile, spacing, bbox):
        gray_c = np.ascontiguousarray(gray, dtype=np.uint8)
        height, width = gray_c.shape
        parts = [
            struct.pack(
                "<BII5dI",
                OP_BUILD_SURFACE_WARP,
                width,
                height,
                float(spacing),
                float(bbox[0]),
                float(bbox[1]),
                float(bbox[2]),
                float(bbox[3]),
                len(profile),
            )
        ]
        for row in profile:
            xs = np.ascontiguousarray(row["xs"], dtype="<f8")
            ys = np.ascontiguousarray(row["ys"], dtype="<f8")
            ws = np.ascontiguousarray(row["ws"], dtype="<f8")
            parts.append(
                struct.pack(
                    "<6dI",
                    float(row["intercept"]),
                    float(row["intercept_x0"]),
                    float(row["slope"]),
                    float(row["angle"]),
                    float(row["sag"]),
                    float(row["rms"]),
                    len(xs),
                )
            )
            parts.append(xs.tobytes())
            parts.append(ys.tobytes())
            parts.append(ws.tobytes())

        with self._lock:
            self._ensure_alive()
            for p in parts:
                self._proc.stdin.write(p)
            self._proc.stdin.write(memoryview(gray_c))
            self._proc.stdin.flush()

            out = self._proc.stdout
            status, ok = struct.unpack("<BB", _read_exact(out, 2))
            if status != 0:
                raise RuntimeError(f"Rust build_surface_warp failed with status {status}")
            if not ok:
                return None
            n_grid = 128 * 128
            dx_g = np.frombuffer(_read_exact(out, n_grid * 4), dtype="<f4").reshape(128, 128).copy()
            dy_g = np.frombuffer(_read_exact(out, n_grid * 4), dtype="<f4").reshape(128, 128).copy()
            cand = np.frombuffer(_read_exact(out, width * height), dtype=np.uint8).reshape(
                height, width
            ).copy()
        return dx_g, dy_g, cand

    def compute_gutter_seams(self, gray, bbox=None):
        gray_c = np.ascontiguousarray(gray, dtype=np.uint8)
        height, width = gray_c.shape
        if bbox is not None:
            header = struct.pack(
                "<BIIB4d",
                OP_COMPUTE_GUTTER_SEAMS,
                width,
                height,
                1,
                float(bbox[0]),
                float(bbox[1]),
                float(bbox[2]),
                float(bbox[3]),
            )
        else:
            header = struct.pack("<BIIB", OP_COMPUTE_GUTTER_SEAMS, width, height, 0)

        with self._lock:
            self._ensure_alive()
            self._proc.stdin.write(header)
            self._proc.stdin.write(memoryview(gray_c))
            self._proc.stdin.flush()

            out = self._proc.stdout
            status = struct.unpack("<B", _read_exact(out, 1))[0]
            if status != 0:
                raise RuntimeError(f"Rust compute_gutter_seams failed with status {status}")
            left_len = struct.unpack("<I", _read_exact(out, 4))[0]
            left_seam = (
                np.frombuffer(_read_exact(out, left_len * 4), dtype="<f4").copy()
                if left_len > 0
                else None
            )
            right_len = struct.unpack("<I", _read_exact(out, 4))[0]
            right_seam = (
                np.frombuffer(_read_exact(out, right_len * 4), dtype="<f4").copy()
                if right_len > 0
                else None
            )
        return {"left_seam": left_seam, "right_seam": right_seam}

    def process_surface_page(
        self,
        pixels,
        width,
        height,
        channels,
        is_1bit,
        dx_grid=None,
        dy_grid=None,
        trim_borders=False,
        seams=None,
        on_sent=None,
    ):
        has_warp = dx_grid is not None and dy_grid is not None
        left_seam = seams.get("left_seam") if seams else None
        right_seam = seams.get("right_seam") if seams else None
        left_arr = np.ascontiguousarray(left_seam, dtype="<f4") if left_seam is not None else None
        right_arr = np.ascontiguousarray(right_seam, dtype="<f4") if right_seam is not None else None

        header = struct.pack(
            "<BIIBBBBII",
            OP_PROCESS_SURFACE_PAGE,
            width,
            height,
            channels,
            1 if is_1bit else 0,
            1 if has_warp else 0,
            1 if trim_borders else 0,
            len(left_arr) if left_arr is not None else 0,
            len(right_arr) if right_arr is not None else 0,
        )
        with self._lock:
            self._ensure_alive()
            stdin = self._proc.stdin
            stdin.write(header)
            if has_warp:
                stdin.write(memoryview(np.ascontiguousarray(dx_grid, dtype="<f4")))
                stdin.write(memoryview(np.ascontiguousarray(dy_grid, dtype="<f4")))
            if left_arr is not None:
                stdin.write(memoryview(left_arr))
            if right_arr is not None:
                stdin.write(memoryview(right_arr))
            mv = memoryview(pixels)
            stdin.write(mv)
            del mv
            pixels = None
            stdin.flush()
            if on_sent is not None:
                on_sent()

            out = self._proc.stdout
            status, r0, g0, b0, out_mode, payload_len = struct.unpack("<BBBBBI", _read_exact(out, 9))
            if status != 0:
                raise RuntimeError(f"Rust process_surface_page failed with status {status}")
            payload = bytes(_read_exact(out, payload_len))
        return (r0, g0, b0), out_mode, payload

    def clean_frame_borders(self, img, fill_value=255):
        arr = np.ascontiguousarray(img, dtype=np.uint8)
        height, width = arr.shape[:2]
        channels = 3 if arr.ndim == 3 else 1
        if isinstance(fill_value, tuple):
            f0, f1, f2 = int(fill_value[0]), int(fill_value[1]), int(fill_value[2])
        else:
            f0 = f1 = f2 = int(fill_value)
        header = struct.pack("<BIIBBBB", OP_CLEAN_FRAME_BORDERS, width, height, channels, f0, f1, f2)
        with self._lock:
            self._ensure_alive()
            self._proc.stdin.write(header)
            self._proc.stdin.write(memoryview(arr))
            self._proc.stdin.flush()

            out = self._proc.stdout
            status, changed = struct.unpack("<BI", _read_exact(out, 5))
            if status != 0:
                raise RuntimeError(f"Rust clean_frame_borders failed with status {status}")
            buf = _read_exact(out, width * height * channels)
        shape = (height, width, 3) if channels == 3 else (height, width)
        return np.frombuffer(buf, dtype=np.uint8).reshape(shape).copy(), changed

    def encode_ccitt4(self, gray, threshold=128):
        arr = np.ascontiguousarray(gray, dtype=np.uint8)
        height, width = arr.shape
        header = struct.pack("<BIIB", OP_ENCODE_CCITT4, width, height, int(threshold))
        with self._lock:
            self._ensure_alive()
            self._proc.stdin.write(header)
            self._proc.stdin.write(memoryview(arr))
            self._proc.stdin.flush()

            out = self._proc.stdout
            status, payload_len = struct.unpack("<BI", _read_exact(out, 5))
            if status != 0:
                raise RuntimeError(f"Rust encode_ccitt4 failed with status {status}")
            return bytes(_read_exact(out, payload_len))


_SHARED_LOCK = threading.Lock()
_SHARED_WORKER = None


def get_worker(binary_path=None):
    global _SHARED_WORKER
    with _SHARED_LOCK:
        if _SHARED_WORKER is None:
            _SHARED_WORKER = RustDeskewWorker(binary_path)
            atexit.register(_shutdown_shared)
        return _SHARED_WORKER


def shared_worker_peak_rss_kb():
    with _SHARED_LOCK:
        return _SHARED_WORKER.peak_rss_kb() if _SHARED_WORKER is not None else 0


def _shutdown_shared():
    global _SHARED_WORKER
    with _SHARED_LOCK:
        if _SHARED_WORKER is not None:
            _SHARED_WORKER.close()
            _SHARED_WORKER = None
