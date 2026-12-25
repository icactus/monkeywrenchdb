use crate::imgops::{
    connected_components_8, dilate_horiz_bin, dilate_rect_bin, gaussian_blur_1d_f32,
};
use crate::linalg::{median_f64, percentile_f64};
use crate::staff::BBox;

/// Clean thin dark scanner border strips touching the outermost 3-pixel boundary,
/// mutating `img` in-place and returning how many pixel positions were modified.
pub fn clean_frame_borders_inplace(
    img: &mut [u8],
    w: usize,
    h: usize,
    channels: usize,
    fill: [u8; 3],
) -> usize {
    let mut changed = 0usize;

    let pixel_is_ink = |buf: &[u8], idx: usize| -> u8 {
        if channels == 1 {
            if buf[idx] < 170 { 1 } else { 0 }
        } else {
            let p = idx * 3;
            // OpenCV COLOR_RGB2GRAY: 0.299*R + 0.587*G + 0.114*B
            let g = (0.299 * (buf[p] as f32) + 0.587 * (buf[p + 1] as f32) + 0.114 * (buf[p + 2] as f32)).round();
            if g < 170.0 { 1 } else { 0 }
        }
    };

    let set_fill = |buf: &mut [u8], idx: usize, changed: &mut usize| {
        if channels == 1 {
            if buf[idx] != fill[0] {
                buf[idx] = fill[0];
                *changed += 1;
            }
        } else {
            let p = idx * 3;
            let mut diff = false;
            for c in 0..3 {
                if buf[p + c] != fill[c] {
                    buf[p + c] = fill[c];
                    diff = true;
                }
            }
            if diff {
                *changed += 1;
            }
        }
    };

    let max_h = 8usize.max(((h as f64) * 0.018) as usize);
    let band_h = (max_h * 2).min(h);
    if band_h > 0 {
        for &is_top in &[true, false] {
            let y0 = if is_top { 0 } else { h - band_h };
            let mut strip = vec![0u8; band_h * w];
            let mut sum = 0usize;
            for dy in 0..band_h {
                let gy = y0 + dy;
                for x in 0..w {
                    let v = pixel_is_ink(img, gy * w + x);
                    strip[dy * w + x] = v;
                    sum += v as usize;
                }
            }
            if sum == 0 {
                continue;
            }
            let (labels, stats) = connected_components_8(&strip, w, band_h);
            for lbl in 1..stats.len() {
                let st = stats[lbl];
                let touches_edge = if is_top {
                    st.y <= 2
                } else {
                    st.y + st.h >= band_h.saturating_sub(3)
                };
                if touches_edge && st.h <= max_h {
                    for dy in st.y..(st.y + st.h) {
                        let gy = y0 + dy;
                        for dx in st.x..(st.x + st.w) {
                            if labels[dy * w + dx] as usize == lbl {
                                set_fill(img, gy * w + dx, &mut changed);
                            }
                        }
                    }
                }
            }
        }
    }

    let thin_w = 5usize.max(((w as f64) * 0.006) as usize);
    let band_w = (thin_w * 2).min(w);
    if band_w > 0 {
        for &is_left in &[true, false] {
            let x0 = if is_left { 0 } else { w - band_w };
            let mut strip = vec![0u8; h * band_w];
            let mut sum = 0usize;
            for y in 0..h {
                for dx in 0..band_w {
                    let v = pixel_is_ink(img, y * w + (x0 + dx));
                    strip[y * band_w + dx] = v;
                    sum += v as usize;
                }
            }
            if sum == 0 {
                continue;
            }
            let (labels, stats) = connected_components_8(&strip, band_w, h);
            for lbl in 1..stats.len() {
                let st = stats[lbl];
                let touches_edge = if is_left {
                    st.x <= 2
                } else {
                    st.x + st.w >= band_w.saturating_sub(3)
                };
                if touches_edge && st.w <= thin_w {
                    for dy in st.y..(st.y + st.h) {
                        for dx in st.x..(st.x + st.w) {
                            if labels[dy * band_w + dx] as usize == lbl {
                                set_fill(img, dy * w + (x0 + dx), &mut changed);
                            }
                        }
                    }
                }
            }
        }
    }

    changed
}

/// Estimate bright paper background RGB color matching `estimate_paper_color(img)`.
pub fn estimate_paper_color(rgb: &[u8], w: usize, h: usize) -> [u8; 3] {
    let mut lumas = Vec::new();
    let mut samples = Vec::new();
    let mut y = 0usize;
    while y < h {
        let mut x = 0usize;
        while x < w {
            let p = (y * w + x) * 3;
            let r = rgb[p] as f64;
            let g = rgb[p + 1] as f64;
            let b = rgb[p + 2] as f64;
            lumas.push((r + g + b) / 3.0);
            samples.push([r, g, b]);
            x += 8;
        }
        y += 8;
    }
    if lumas.is_empty() {
        return [255, 255, 255];
    }
    let thr = percentile_f64(&lumas, 80.0);
    let mut rs = Vec::new();
    let mut gs = Vec::new();
    let mut bs = Vec::new();
    for (l, rgb_s) in lumas.iter().zip(samples.iter()) {
        if *l >= thr {
            rs.push(rgb_s[0]);
            gs.push(rgb_s[1]);
            bs.push(rgb_s[2]);
        }
    }
    if rs.is_empty() {
        return [255, 255, 255];
    }
    [
        median_f64(&rs) as u8,
        median_f64(&gs) as u8,
        median_f64(&bs) as u8,
    ]
}

/// Exact equivalent of `compute_gutter_seams(gray, bbox=None)`.
pub fn compute_gutter_seams(
    gray: &[u8],
    w: usize,
    h: usize,
    bbox: Option<BBox>,
) -> (Option<Vec<f32>>, Option<Vec<f32>>) {
    let wf = w as f64;
    let hf = h as f64;
    let (x_left, _, x_right, _) = bbox.unwrap_or((wf * 0.10, hf * 0.05, wf * 0.90, hf * 0.95));

    let mut left_seam: Option<Vec<f32>> = None;
    let mut right_seam: Option<Vec<f32>> = None;

    for &is_left in &[true, false] {
        let (x0, zone_w) = if is_left {
            let zw = ((wf * 0.085) as usize)
                .min((x_left as isize - (wf * 0.006) as isize).max(0) as usize);
            if zw < 16 {
                continue;
            }
            (0usize, zw)
        } else {
            let start = ((wf * 0.915) as usize).max((x_right as usize) + ((wf * 0.005) as usize));
            if start >= w || w - start < 16 {
                continue;
            }
            (start, w - start)
        };

        let sw = zone_w;
        let mut strip_m = vec![0u8; h * sw];
        if is_left {
            for y in 0..h {
                for c in 0..sw {
                    if gray[y * w + (sw - 1 - c)] < 185 {
                        strip_m[y * sw + c] = 1;
                    }
                }
            }
        } else {
            for y in 0..h {
                for c in 0..sw {
                    if gray[y * w + (x0 + c)] < 185 {
                        strip_m[y * sw + c] = 1;
                    }
                }
            }
        }

        let outer_55 = sw.min(10usize.max((wf * 0.055) as usize));
        let o55_start = sw - outer_55;
        let mut outer_slice = vec![0u8; h * outer_55];
        for y in 0..h {
            outer_slice[y * outer_55..(y + 1) * outer_55]
                .copy_from_slice(&strip_m[y * sw + o55_start..(y + 1) * sw]);
        }
        let dil_outer = dilate_horiz_bin(&outer_slice, outer_55, h, 7);
        let mut col_cov = vec![0.0f64; outer_55];
        for y in 0..h {
            let row = &dil_outer[y * outer_55..(y + 1) * outer_55];
            for c in 0..outer_55 {
                col_cov[c] += row[c] as f64;
            }
        }
        for v in &mut col_cov {
            *v /= hf;
        }
        let max_cov = col_cov.iter().copied().fold(0.0f64, f64::max);
        let has_spine_line = max_cov >= 0.22;

        let outer_35 = sw.min(8usize.max((wf * 0.035) as usize));
        let o35_start = sw - outer_35;
        let mut deciles_hit = 0usize;
        for d_i in 0..10 {
            let y0 = ((hf * (d_i as f64)) / 10.0) as usize;
            let y1 = ((hf * ((d_i + 1) as f64)) / 10.0) as usize;
            let mut s = 0usize;
            for y in y0..y1 {
                for c in o35_start..sw {
                    s += strip_m[y * sw + c] as usize;
                }
            }
            if s >= 6 {
                deciles_hit += 1;
            }
        }
        let has_facing_bleed = deciles_hit >= 3;
        if !(has_spine_line || has_facing_bleed) {
            continue;
        }

        let mut bleed_seed = vec![0u8; h * sw];
        if has_facing_bleed {
            for y in 0..h {
                bleed_seed[y * sw + o35_start..(y + 1) * sw]
                    .copy_from_slice(&strip_m[y * sw + o35_start..(y + 1) * sw]);
            }
        }
        let mut c_spine_inner: Option<usize> = None;
        if has_spine_line {
            if let Some(first_sc) = col_cov.iter().position(|&v| v >= 0.20) {
                let inner = (o55_start + first_sc).saturating_sub(2);
                c_spine_inner = Some(inner);
                for y in 0..h {
                    bleed_seed[y * sw + inner..(y + 1) * sw]
                        .copy_from_slice(&strip_m[y * sw + inner..(y + 1) * sw]);
                }
            }
        }

        let bridged = dilate_rect_bin(&strip_m, sw, h, 3, 3);
        let (cc_labels, cc_stats) = connected_components_8(&bridged, sw, h);
        let mut bleed_mask = vec![0u8; h * sw];
        let mut keep_mask = vec![0u8; h * sw];
        let outer_touch_thr = sw.saturating_sub(6usize.max((wf * 0.02) as usize));
        let mut bleed_sum = 0usize;

        for lbl in 1..cc_stats.len() {
            let st = cc_stats[lbl];
            if st.x <= 2 && (st.x + st.w) < sw.saturating_sub(4) {
                for dy in st.y..(st.y + st.h) {
                    for dx in st.x..(st.x + st.w) {
                        if cc_labels[dy * sw + dx] as usize == lbl {
                            keep_mask[dy * sw + dx] = 1;
                        }
                    }
                }
                continue;
            }
            let mut has_seed = false;
            'seed_scan: for dy in st.y..(st.y + st.h) {
                for dx in st.x..(st.x + st.w) {
                    if cc_labels[dy * sw + dx] as usize == lbl && bleed_seed[dy * sw + dx] != 0 {
                        has_seed = true;
                        break 'seed_scan;
                    }
                }
            }
            let is_bleed = if has_seed {
                let touches_outer = (st.x + st.w) >= outer_touch_thr;
                let is_tall_spine = (st.h as f64) >= hf * 0.15;
                let on_or_outside = c_spine_inner.map_or(false, |ci| (st.x + st.w) >= ci);
                touches_outer || is_tall_spine || on_or_outside || st.x >= o35_start
            } else {
                false
            };
            for dy in st.y..(st.y + st.h) {
                for dx in st.x..(st.x + st.w) {
                    if cc_labels[dy * sw + dx] as usize == lbl {
                        if is_bleed {
                            bleed_mask[dy * sw + dx] = 1;
                            bleed_sum += 1;
                        } else {
                            keep_mask[dy * sw + dx] = 1;
                        }
                    }
                }
            }
        }

        if bleed_sum < 40 {
            continue;
        }

        let keep_block = dilate_rect_bin(&keep_mask, sw, h, 7, 9);
        let bleed_block = dilate_rect_bin(&bleed_mask, sw, h, 7, 7);
        let step_y = 4usize;
        let nh = (h + step_y - 1) / step_y;
        let mut dp_cost = vec![0.0f32; nh * sw];
        let mut outer_pref = vec![0.0f32; sw];
        for c in 0..sw {
            outer_pref[c] = 20.0 * (c as f32) / ((sw - 1).max(1) as f32);
        }

        let mut kb = vec![0u8; sw];
        let mut bb = vec![0u8; sw];
        for r in 0..nh {
            let r0 = r * step_y;
            let r1 = (r0 + step_y).min(h);
            kb.fill(0);
            bb.fill(0);
            for y in r0..r1 {
                let off = y * sw;
                for c in 0..sw {
                    if keep_block[off + c] != 0 {
                        kb[c] = 1;
                    }
                    if bleed_block[off + c] != 0 {
                        bb[c] = 1;
                    }
                }
            }
            let mut keep_to_right = vec![false; sw];
            let mut seen_k = false;
            for c in (0..sw).rev() {
                if kb[c] != 0 {
                    seen_k = true;
                }
                keep_to_right[c] = seen_k;
            }
            let mut seen_b = false;
            let dst = &mut dp_cost[r * sw..(r + 1) * sw];
            for c in 0..sw {
                if bb[c] != 0 {
                    seen_b = true;
                }
                let mut cost = -outer_pref[c];
                if keep_to_right[c] {
                    cost += 50000.0;
                }
                if seen_b {
                    cost += 8000.0;
                }
                if kb[c] != 0 {
                    cost += 100000.0;
                }
                if bb[c] != 0 {
                    cost += 2000.0;
                }
                if c < 3 {
                    cost += 5000.0;
                }
                if c >= sw.saturating_sub(2) {
                    cost += 5000.0;
                }
                dst[c] = cost;
            }
        }

        let mut dp_prev = dp_cost[..sw].to_vec();
        let mut dp_cur = vec![0.0f32; sw];
        let mut back = vec![0u16; nh * sw];
        for r in 1..nh {
            let cost_r = &dp_cost[r * sw..(r + 1) * sw];
            let back_r = &mut back[r * sw..(r + 1) * sw];
            for c in 0..sw {
                let mut best_v = f32::INFINITY;
                let mut best_p = c as u16;
                for dx in -2isize..=2isize {
                    let prev_c = (c as isize) + dx;
                    if prev_c < 0 || (prev_c as usize) >= sw {
                        continue;
                    }
                    let cand = dp_prev[prev_c as usize] + cost_r[c] + (dx.abs() as f32) * 3.0;
                    if cand < best_v {
                        best_v = cand;
                        best_p = prev_c as u16;
                    }
                }
                dp_cur[c] = best_v;
                back_r[c] = best_p;
            }
            std::mem::swap(&mut dp_prev, &mut dp_cur);
        }

        let mut seam_r = vec![0usize; nh];
        let mut best_last = 0usize;
        let mut best_val = dp_prev[0];
        for c in 1..sw {
            if dp_prev[c] < best_val {
                best_val = dp_prev[c];
                best_last = c;
            }
        }
        seam_r[nh - 1] = best_last;
        for r in (0..(nh - 1)).rev() {
            seam_r[r] = back[(r + 1) * sw + seam_r[r + 1]] as usize;
        }

        // Linear interpolation to full height + Gaussian smooth (1, 31), sigma=5.0
        let mut seam_raw = vec![0.0f32; h];
        for y in 0..h {
            let pos = ((y as f64) - (step_y as f64) * 0.5) / (step_y as f64);
            if pos <= 0.0 {
                seam_raw[y] = seam_r[0] as f32;
            } else if pos >= (nh - 1) as f64 {
                seam_raw[y] = seam_r[nh - 1] as f32;
            } else {
                let i0 = pos.floor() as usize;
                let f = (pos - i0 as f64) as f32;
                seam_raw[y] = (seam_r[i0] as f32) * (1.0 - f) + (seam_r[i0 + 1] as f32) * f;
            }
        }
        let seam_m = gaussian_blur_1d_f32(&seam_raw, 31, 5.0);

        let mut keep_clipped = 0usize;
        let mut bleed_removed = 0usize;
        for y in 0..h {
            let xc = seam_m[y].round() as isize;
            if xc >= 0 && (xc as usize) < sw {
                let xcu = xc as usize;
                let off = y * sw;
                for c in xcu..sw {
                    keep_clipped += keep_mask[off + c] as usize;
                    bleed_removed += bleed_mask[off + c] as usize;
                }
            }
        }
        if keep_clipped > 10 || bleed_removed < 40 {
            continue;
        }

        if is_left {
            let out: Vec<f32> = seam_m
                .iter()
                .map(|&s| (((zone_w as f32) - 1.0 - s) / (w as f32)).clamp(0.0, 0.10))
                .collect();
            left_seam = Some(out);
        } else {
            let out: Vec<f32> = seam_m
                .iter()
                .map(|&s| (((x0 as f32) + s) / (w as f32)).clamp(0.90, 1.0))
                .collect();
            right_seam = Some(out);
        }
    }

    (left_seam, right_seam)
}

/// Interpolate a normalized seam curve to pixel x-coordinates for target `height` and `width`.
pub fn expand_seam_to_height(seam: &[f32], height: usize, width: usize) -> Vec<f32> {
    let n = seam.len();
    let wf = width as f32;
    if n == 0 {
        return vec![0.0; height];
    }
    if n == 1 {
        return vec![seam[0] * wf; height];
    }
    let scale = ((n - 1) as f64) / ((height.saturating_sub(1).max(1)) as f64);
    let mut out = vec![0.0f32; height];
    for y in 0..height {
        let pos = (y as f64) * scale;
        let i0 = (pos.floor() as usize).min(n - 2);
        let f = (pos - i0 as f64) as f32;
        out[y] = (seam[i0] * (1.0 - f) + seam[i0 + 1] * f) * wf;
    }
    out
}
