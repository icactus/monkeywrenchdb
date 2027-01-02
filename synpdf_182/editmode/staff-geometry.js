/**
 * staff-geometry.js — Shared browser staff geometry & pixel sampling helpers
 * used across Divisi, Full-Score, and Multimeasure-Rest CNN detectors.
 */
(function (global) {
    'use strict';

    function rgbaToGray(rgba, width, height) {
        var n = width * height;
        var gray = new Uint8Array(n);
        for (var i = 0, p = 0; i < n; i++, p += 4) {
            gray[i] = ((rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8);
        }
        return gray;
    }

    function staffGeomFromSystem(sys) {
        if (!sys || !sys.xs || !Array.isArray(sys.cs) || sys.cs.length < 2) return null;
        var csl = (Array.isArray(sys.csl) && sys.csl.length >= 2) ? sys.csl : sys.cs;
        var csr = (Array.isArray(sys.csr) && sys.csr.length >= 2) ? sys.csr : sys.cs;
        var x1 = Number(sys.xs.x1);
        var x2 = Number(sys.xs.x2);
        if (!Number.isFinite(x1) || !Number.isFinite(x2) || x2 <= x1 + 10) return null;
        var ltop = Number(csl[0]);
        var lbot = Number(csl[csl.length - 1]);
        var rtop = Number(csr[0]);
        var rbot = Number(csr[csr.length - 1]);
        if (!(lbot > ltop) || !(rbot > rtop)) return null;
        return { x1: x1, x2: x2, ltop: ltop, rtop: rtop, lbot: lbot, rbot: rbot };
    }

    function interpStaffAtX(staff, x) {
        var dx = staff.x2 - staff.x1;
        var t = Math.abs(dx) > 1e-6 ? (x - staff.x1) / dx : 0.0;
        if (t < 0) t = 0; else if (t > 1) t = 1;
        var top = staff.ltop + t * (staff.rtop - staff.ltop);
        var bot = staff.lbot + t * (staff.rbot - staff.lbot);
        var sp = Math.max(2.0, (bot - top) / 4.0);
        return { top: top, bot: bot, sp: sp };
    }

    function bilinearSampleInk(gray, gw, gh, sx, sy) {
        var x0 = Math.floor(sx);
        var y0 = Math.floor(sy);
        var fx = sx - x0;
        var fy = sy - y0;
        var x1 = x0 + 1;
        var y1 = y0 + 1;
        var v00 = (x0 >= 0 && x0 < gw && y0 >= 0 && y0 < gh) ? gray[y0 * gw + x0] : 255;
        var v01 = (x1 >= 0 && x1 < gw && y0 >= 0 && y0 < gh) ? gray[y0 * gw + x1] : 255;
        var v10 = (x0 >= 0 && x0 < gw && y1 >= 0 && y1 < gh) ? gray[y1 * gw + x0] : 255;
        var v11 = (x1 >= 0 && x1 < gw && y1 >= 0 && y1 < gh) ? gray[y1 * gw + x1] : 255;
        var top = v00 + (v01 - v00) * fx;
        var bot = v10 + (v11 - v10) * fx;
        var val = top + (bot - top) * fy;
        var ink = (255.0 - val) / 255.0;
        return ink < 0 ? 0 : (ink > 1 ? 1 : ink);
    }

    var api = {
        rgbaToGray: rgbaToGray,
        staffGeomFromSystem: staffGeomFromSystem,
        interpStaffAtX: interpStaffAtX,
        bilinearSampleInk: bilinearSampleInk
    };

    global.MwStaffGeometry = api;
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
})(typeof self !== 'undefined' ? self : (typeof window !== 'undefined' ? window : globalThis));
