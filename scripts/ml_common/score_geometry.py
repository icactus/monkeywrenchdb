"""Shared score geometry and bilinear ink sampling helpers (1:1 parity with browser staff-geometry.js)."""

import numpy as np


def interp_staff_at_x(staff, x):
    """Linearly interpolate (top, bot, sp) for a fitted staff at horizontal coordinate x."""
    x1 = float(staff["x1"])
    x2 = float(staff["x2"])
    dx = x2 - x1
    t = (float(x) - x1) / dx if abs(dx) > 1e-6 else 0.0
    if t < 0.0:
        t = 0.0
    elif t > 1.0:
        t = 1.0
    top = float(staff["ltop"]) + t * (float(staff["rtop"]) - float(staff["ltop"]))
    bot = float(staff["lbot"]) + t * (float(staff["rbot"]) - float(staff["lbot"]))
    sp = max(2.0, (bot - top) / 4.0)
    return top, bot, sp


def bilinear_sample_ink(gray, sx, sy):
    """Vectorized bilinear sample of normalized ink (255 - gray) / 255.0 with white (0.0) out-of-bounds."""
    gh, gw = gray.shape
    x0 = np.floor(sx).astype(np.int32)
    y0 = np.floor(sy).astype(np.int32)
    fx = (sx - x0).astype(np.float32)
    fy = (sy - y0).astype(np.float32)

    def fetch(xi, yi):
        valid = (xi >= 0) & (xi < gw) & (yi >= 0) & (yi < gh)
        xc = np.clip(xi, 0, gw - 1)
        yc = np.clip(yi, 0, gh - 1)
        vals = gray[yc, xc].astype(np.float32)
        return np.where(valid, vals, 255.0)

    v00 = fetch(x0, y0)
    v01 = fetch(x0 + 1, y0)
    v10 = fetch(x0, y0 + 1)
    v11 = fetch(x0 + 1, y0 + 1)
    top = v00 + (v01 - v00) * fx
    bot = v10 + (v11 - v10) * fx
    val = top + (bot - top) * fy
    return np.clip((255.0 - val) / 255.0, 0.0, 1.0).astype(np.float32)
