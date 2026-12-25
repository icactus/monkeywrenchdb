use std::f64::consts::PI;

use crate::fft::autocorrelate_sum;
use crate::imgops::{
    connected_components_8, convolve_y_sym_relu_f32, dilate_horiz_bin, gaussian_blur_1d_f64,
    gaussian_blur_x_u8_to_f32, morph_open_horiz, morph_open_horiz_lt, morph_open_vert,
    remap_gray_from_grid, remap_gray_y_linear_from_grid, sample_grid_bilinear,
};
use crate::linalg::{
    damp_outside, median_f64, natural_cubic_spline_basis, percentile_f32, polyfit_linear,
    solve_weighted_ridge,
};

#[derive(Clone, Debug)]
pub struct StaffRow {
    pub intercept: f64,
    pub intercept_x0: f64,
    pub slope: f64,
    pub angle: f64,
    pub sag: f64,
    pub rms: f64,
    pub xs: Vec<f64>,
    pub ys: Vec<f64>,
    pub ws: Vec<f64>,
}

pub type BBox = (f64, f64, f64, f64);

fn has_five_line_group_from_counts(row_counts: &[usize], w: usize) -> bool {
    let min_row_sum = ((w as f64) * 0.3).ceil() as usize;
    let h = row_counts.len();
    let mut peaks: Vec<f64> = Vec::new();
    let mut y = 0usize;
    while y < h {
        if row_counts[y] >= min_row_sum {
            let mut sum_y = y as f64;
            let mut cnt = 1.0f64;
            y += 1;
            while y < h && row_counts[y] >= min_row_sum {
                sum_y += y as f64;
                cnt += 1.0;
                y += 1;
            }
            peaks.push(sum_y / cnt);
        } else {
            y += 1;
        }
    }
    if peaks.len() < 5 {
        return false;
    }
    for start in 0..=(peaks.len() - 5) {
        let mut gaps = [0.0f64; 4];
        for i in 0..4 {
            gaps[i] = peaks[start + i + 1] - peaks[start + i];
        }
        let spacing = median_f64(&gaps);
        if (3.0..=30.0).contains(&spacing) {
            let tol = 1.2f64.max(spacing * 0.2);
            if gaps.iter().all(|&g| (g - spacing).abs() <= tol) {
                return true;
            }
        }
    }
    false
}

/// Fast exact equivalent of `has_staff(gray, angle)` using Q16 fixed-point stepping
/// and zero-allocation first pass.
pub fn has_staff(gray: &[u8], w: usize, h: usize, angle_deg: f64) -> bool {
    let rad = angle_deg * PI / 180.0;
    let cos_a = rad.cos();
    let sin_a = rad.sin();
    let cx = (w as f64) * 0.5;
    let cy = (h as f64) * 0.5;
    let wi = w as i32;
    let hi = h as i32;

    let cos_fp = (cos_a * 65536.0).round() as i32;
    let sin_fp = (sin_a * 65536.0).round() as i32;

    // Pass 1: count dark pixels per rotated row without allocating a 2MB mask
    let mut row_counts = vec![0usize; h];
    for y in 0..h {
        let dy = (y as f64) - cy;
        let mut sx_fp = ((cx - sin_a * dy - cos_a * cx) * 65536.0).round() as i32 + 32768;
        let mut sy_fp = ((cy + cos_a * dy - sin_a * cx) * 65536.0).round() as i32 + 32768;
        let mut cnt = 0usize;
        for _ in 0..w {
            let sx = sx_fp >> 16;
            let sy = sy_fp >> 16;
            if (sx as u32) < (wi as u32) && (sy as u32) < (hi as u32) {
                if gray[(sy as usize) * w + (sx as usize)] < 150 {
                    cnt += 1;
                }
            }
            sx_fp += cos_fp;
            sy_fp += sin_fp;
        }
        row_counts[y] = cnt;
    }
    if has_five_line_group_from_counts(&row_counts, w) {
        return true;
    }

    // Pass 2 (rare fallback): materialize aligned mask and apply horizontal opening
    let mut aligned = vec![0u8; w * h];
    for y in 0..h {
        let dy = (y as f64) - cy;
        let mut sx_fp = ((cx - sin_a * dy - cos_a * cx) * 65536.0).round() as i32 + 32768;
        let mut sy_fp = ((cy + cos_a * dy - sin_a * cx) * 65536.0).round() as i32 + 32768;
        let dst = &mut aligned[y * w..(y + 1) * w];
        for x in 0..w {
            let sx = sx_fp >> 16;
            let sy = sy_fp >> 16;
            if (sx as u32) < (wi as u32) && (sy as u32) < (hi as u32) {
                if gray[(sy as usize) * w + (sx as usize)] < 150 {
                    dst[x] = 1;
                }
            }
            sx_fp += cos_fp;
            sy_fp += sin_fp;
        }
    }
    let open_len = 30usize.max(((w as f64) * 0.1) as usize);
    let opened = morph_open_horiz(&aligned, w, h, open_len);
    for y in 0..h {
        let row = &opened[y * w..(y + 1) * w];
        row_counts[y] = row.iter().map(|&v| v as usize).sum();
    }
    has_five_line_group_from_counts(&row_counts, w)
}

/// Exact equivalent of `estimate_staff_spacing(horiz_ink)`.
pub fn estimate_staff_spacing(horiz_ink: &[u8], w: usize, h: usize) -> f64 {
    let x0 = ((w as f64) * 0.12) as usize;
    let x1 = ((w as f64) * 0.88) as usize;
    let n_strips = 16usize;
    let mut edges = vec![0usize; n_strips + 1];
    for s in 0..=n_strips {
        edges[s] = (x0 as f64 + (x1 - x0) as f64 * (s as f64) / (n_strips as f64)) as usize;
    }

    let k = 21usize.max((((h as f64) * 0.025).round() as usize) | 1);
    let sigma = (k as f64) / 5.0;

    let mut strips: Vec<Vec<f64>> = Vec::with_capacity(n_strips);
    for s in 0..n_strips {
        let sx0 = edges[s];
        let sx1 = (sx0 + 1).max(edges[s + 1]).min(w);
        let inv_sw = 1.0 / ((sx1 - sx0).max(1) as f64);
        let mut col = vec![0.0f64; h];
        for y in 0..h {
            let row = &horiz_ink[y * w + sx0..y * w + sx1];
            let sum: usize = row.iter().map(|&v| v as usize).sum();
            col[y] = (sum as f64) * inv_sw;
        }
        let baseline = gaussian_blur_1d_f64(&col, k, sigma);
        for y in 0..h {
            col[y] -= baseline[y];
        }
        strips.push(col);
    }

    let ac = autocorrelate_sum(&strips, h);

    let max_d = 32usize.min(14usize.max(((h as f64) * 0.022) as usize));
    let mut best_d = 6.0f64;
    let mut best_score = -1e18_f64;
    for d in 3..=max_d {
        if 4 * d >= h {
            break;
        }
        let mut score = ac[d] + 0.85 * ac[2 * d] + 0.55 * ac[3 * d] + 0.25 * ac[4 * d];
        let half_lo = d / 2;
        let half_hi = (d + 1) / 2;
        let half_peak = ac[half_lo].max(ac[half_hi]);
        if d >= 6 && half_peak > 0.35 * ac[d] {
            score -= 1.5 * half_peak;
        }
        if score > best_score {
            best_score = score;
            best_d = d as f64;
        }
    }
    let di = best_d as usize;
    if di > 3 && di < max_d {
        let v0 = ac[di - 1];
        let v1 = ac[di];
        let v2 = ac[di + 1];
        let denom = v0 - 2.0 * v1 + v2;
        if denom.abs() > 1e-9 {
            best_d += (0.5 * (v0 - v2) / denom).clamp(-0.45, 0.45);
        }
    }
    best_d
}

/// Exact equivalent of `detect_staff_geometry(gray, fixed_spacing=None)`.
pub fn detect_staff_geometry(
    gray: &[u8],
    w: usize,
    h: usize,
    fixed_spacing: Option<f64>,
) -> (Vec<StaffRow>, f64, Option<BBox>) {
    let k_len = 9usize.max((((w as f64) * 0.0065).round() as usize) | 1);
    let horiz = morph_open_horiz_lt(gray, w, h, 170, k_len);
    let thick = morph_open_vert(&horiz, w, h, 4);

    let mut horiz_sum = 0usize;
    let mut thin_sum = 0usize;
    let mut thin_horiz = vec![0u8; w * h];
    for i in 0..horiz.len() {
        let hv = horiz[i];
        horiz_sum += hv as usize;
        let tv = hv.saturating_sub(thick[i]);
        thin_horiz[i] = tv;
        thin_sum += tv as usize;
    }
    let thin_ref: &[u8] = if (thin_sum as f64) < (horiz_sum as f64) * 0.2 {
        &horiz
    } else {
        &thin_horiz
    };

    let d = match fixed_spacing {
        Some(fs) => fs,
        None => estimate_staff_spacing(thin_ref, w, h),
    };
    if !(3.0..=30.0).contains(&d) {
        return (Vec::new(), d, None);
    }

    // 5-line symmetric vertical comb filter
    let half_k = ((2.6 * d).ceil() as isize) + 2;
    let comb_len = (2 * half_k + 1) as usize;
    let sigma = 0.75f64.max(d * 0.22);
    let inv2s2 = 0.5 / (sigma * sigma);
    let mut comb_f64 = vec![0.0f64; comb_len];
    for i in 0..comb_len {
        let ky = (i as isize - half_k) as f64;
        let mut val = 0.0f64;
        for &m in &[-2.0, -1.0, 0.0, 1.0, 2.0] {
            let diff = ky - m * d;
            val += (-diff * diff * inv2s2).exp();
        }
        for &m in &[-1.5, -0.5, 0.5, 1.5] {
            let diff = ky - m * d;
            val -= 0.75 * (-diff * diff * inv2s2).exp();
        }
        comb_f64[i] = val;
    }
    let mean_c = comb_f64.iter().sum::<f64>() / (comb_len as f64);
    for v in &mut comb_f64 {
        *v -= mean_c;
    }
    let abs_sum: f64 = comb_f64.iter().map(|v| v.abs()).sum::<f64>() + 1e-6;
    let comb: Vec<f32> = comb_f64.iter().map(|&v| (v / abs_sum) as f32).collect();

    let sig_x = 3.5f64.max((w as f64) * 0.0065);
    let kw_x = ((sig_x * 4.0).round() as usize) | 1;
    let h_smooth = gaussian_blur_x_u8_to_f32(thin_ref, w, 0, w, h, kw_x, sig_x);
    let resp = convolve_y_sym_relu_f32(&h_smooth, w, h, &comb);
    drop(h_smooth);

    // Horizontal music body bounds ignoring outer 4.5% margins
    let y_start = ((h as f64) * 0.03) as usize;
    let y_end = ((h as f64) * 0.97) as usize;
    let mut col_energy = vec![0.0f32; w];
    for y in y_start..y_end {
        let row = &resp[y * w..(y + 1) * w];
        for x in 0..w {
            if row[x] > col_energy[x] {
                col_energy[x] = row[x];
            }
        }
    }
    let m_left = ((w as f64) * 0.045) as usize;
    let m_right = ((w as f64) * 0.955) as usize;
    for x in 0..m_left.min(w) {
        col_energy[x] = 0.0;
    }
    for x in m_right.min(w)..w {
        col_energy[x] = 0.0;
    }

    let pos: Vec<f32> = col_energy.iter().copied().filter(|&v| v > 0.01).collect();
    if (pos.len() as f64) < (w as f64) * 0.25 {
        return (Vec::new(), d, None);
    }
    let thresh_col = 0.05f64.max(percentile_f32(&pos, 50.0) * 0.35) as f32;
    let active_cols: Vec<usize> = col_energy
        .iter()
        .enumerate()
        .filter_map(|(x, &v)| if v > thresh_col { Some(x) } else { None })
        .collect();
    if (active_cols.len() as f64) < (w as f64) * 0.25 {
        return (Vec::new(), d, None);
    }

    let max_gap = (w as f64) * 0.02;
    let mut best_l = active_cols[0];
    let mut best_r = active_cols[0];
    let mut run_l = active_cols[0];
    for i in 1..active_cols.len() {
        if ((active_cols[i] - active_cols[i - 1]) as f64) > max_gap {
            let run_r = active_cols[i - 1];
            if run_r - run_l > best_r - best_l {
                best_l = run_l;
                best_r = run_r;
            }
            run_l = active_cols[i];
        }
    }
    let last_r = *active_cols.last().unwrap();
    if last_r - run_l > best_r - best_l {
        best_l = run_l;
        best_r = last_r;
    }
    let (x_left, x_right) = (best_l, best_r);
    if ((x_right - x_left) as f64) < (w as f64) * 0.30 {
        return (Vec::new(), d, None);
    }

    // Sharper outer 12% strips for tight book-spine curls
    let sig_edge = 2.0f64.max((w as f64) * 0.0032);
    let kw_edge = ((sig_edge * 4.0).round() as usize) | 1;
    let edge_pad = kw_edge / 2 + 2;
    let span_w = 1.0f64.max((x_right - x_left) as f64);
    let edge_w = 16usize.max((span_w * 0.12).ceil() as usize);
    let l0 = x_left.saturating_sub(edge_pad);
    let l1 = (x_left + edge_w + edge_pad).min(w);
    let r0 = x_right.saturating_sub(edge_w + edge_pad);
    let r1 = (x_right + edge_pad).min(w);
    let lw = l1 - l0;
    let rw = r1 - r0;

    let (resp_edge_l, resp_edge_r) = if crate::imgops::num_threads() > 1 {
        std::thread::scope(|s| {
            let h_l = s.spawn(|| {
                let smooth_l = gaussian_blur_x_u8_to_f32(thin_ref, w, l0, lw, h, kw_edge, sig_edge);
                convolve_y_sym_relu_f32(&smooth_l, lw, h, &comb)
            });
            let smooth_r = gaussian_blur_x_u8_to_f32(thin_ref, w, r0, rw, h, kw_edge, sig_edge);
            let rr = convolve_y_sym_relu_f32(&smooth_r, rw, h, &comb);
            (h_l.join().unwrap(), rr)
        })
    } else {
        let smooth_l = gaussian_blur_x_u8_to_f32(thin_ref, w, l0, lw, h, kw_edge, sig_edge);
        let rl = convolve_y_sym_relu_f32(&smooth_l, lw, h, &comb);
        drop(smooth_l);
        let smooth_r = gaussian_blur_x_u8_to_f32(thin_ref, w, r0, rw, h, kw_edge, sig_edge);
        let rr = convolve_y_sym_relu_f32(&smooth_r, rw, h, &comb);
        (rl, rr)
    };

    let n_cols = 55usize;
    let inset = 3.0f64.max((w as f64) * 0.0035);
    let sx_start = (x_left as f64) + inset;
    let sx_end = (x_right as f64) - inset;
    let mut sample_xs = vec![0.0f64; n_cols];
    for c in 0..n_cols {
        sample_xs[c] = sx_start + (sx_end - sx_start) * (c as f64) / ((n_cols - 1) as f64);
    }

    let min_sep = 10usize.max((4.1 * d).round() as usize);
    let mid_idx = n_cols / 2;
    let mid_cols: Vec<usize> = ((mid_idx - 2)..=(mid_idx + 2))
        .map(|k| sample_xs[k].round() as usize)
        .collect();
    let mut mid_prof = vec![0.0f32; h];
    for y in 0..h {
        let mut s = 0.0f32;
        for &c in &mid_cols {
            s += resp[y * w + c];
        }
        mid_prof[y] = s / (mid_cols.len() as f32);
    }
    let pos_prof: Vec<f32> = mid_prof.iter().copied().filter(|&v| v > 0.01).collect();
    if pos_prof.is_empty() {
        return (Vec::new(), d, None);
    }
    let peak_thresh = 0.045f64.max(percentile_f32(&pos_prof, 60.0) * 0.32) as f32;

    // 1D max dilation for seed peaks
    let mut seed_ys = Vec::new();
    let y_margin = 2.2 * d;
    for y in 0..h {
        let yf = y as f64;
        if !(yf > y_margin && yf < (h as f64) - y_margin) {
            continue;
        }
        let v = mid_prof[y];
        if v < peak_thresh {
            continue;
        }
        let lo = y.saturating_sub(min_sep);
        let hi = (y + min_sep).min(h - 1);
        let mut is_max = true;
        for yy in lo..=hi {
            if mid_prof[yy] > v {
                is_max = false;
                break;
            }
        }
        if is_max {
            seed_ys.push(y);
        }
    }

    let search_r = 3isize.max((d * 0.6).round() as isize);

    let refine_peak = |buf: &[f32], stride: usize, col_x: usize, center: f64, thresh: f32| -> Option<(f64, f64)> {
        let c = center.round() as isize;
        let lo = 1isize.max(c - search_r) as usize;
        let hi = ((h as isize) - 2).min(c + search_r);
        if (lo as isize) >= hi {
            return None;
        }
        let hi = hi as usize;
        let mut best_y = lo;
        let mut best_val = buf[lo * stride + col_x];
        for y in (lo + 1)..=hi {
            let v = buf[y * stride + col_x];
            if v > best_val {
                best_val = v;
                best_y = y;
            }
        }
        if best_val < thresh {
            return None;
        }
        let v0 = buf[(best_y - 1) * stride + col_x] as f64;
        let v1 = best_val as f64;
        let v2 = buf[(best_y + 1) * stride + col_x] as f64;
        let denom = v0 - 2.0 * v1 + v2;
        let delta = if denom.abs() > 1e-6 {
            (0.5 * (v0 - v2) / denom).clamp(-0.5, 0.5)
        } else {
            0.0
        };
        Some((best_y as f64 + delta, v1))
    };

    let mut profile: Vec<StaffRow> = Vec::new();
    let mid_col_x = sample_xs[mid_idx].round() as usize;

    for &sy in &seed_ys {
        let mut ys_arr = vec![f64::NAN; n_cols];
        let mut ws_arr = vec![0.0f64; n_cols];
        let Some((y0, w0)) = refine_peak(&resp, w, mid_col_x, sy as f64, peak_thresh * 0.6) else {
            continue;
        };
        ys_arr[mid_idx] = y0;
        ws_arr[mid_idx] = w0;

        for &direction in &[1isize, -1isize] {
            let mut cur_y = y0;
            let mut cur_slope = 0.0f64;
            let mut coast = 0usize;
            let mut c = (mid_idx as isize) + direction;
            while c >= 0 && (c as usize) < n_cols {
                let cu = c as usize;
                let xi = sample_xs[cu].round() as usize;
                let u = (sample_xs[cu] - (x_left as f64)) / span_w;
                let pred = cur_y + cur_slope;
                let hit = if u < 0.10 && xi >= l0 && xi < l1 {
                    refine_peak(&resp_edge_l, lw, xi - l0, pred, peak_thresh * 0.50)
                } else if u > 0.90 && xi >= r0 && xi < r1 {
                    refine_peak(&resp_edge_r, rw, xi - r0, pred, peak_thresh * 0.50)
                } else {
                    refine_peak(&resp, w, xi, pred, peak_thresh * 0.50)
                };
                if let Some((yp, wp)) = hit {
                    if (yp - pred).abs() <= (search_r as f64) {
                        ys_arr[cu] = yp;
                        ws_arr[cu] = wp;
                        let step = (yp - cur_y).clamp(-d * 0.45, d * 0.45);
                        cur_slope = 0.45 * cur_slope + 0.55 * step;
                        cur_y = yp;
                        coast = 0;
                    } else {
                        coast += 1;
                        cur_y = pred;
                        if coast > 5 {
                            break;
                        }
                    }
                } else {
                    coast += 1;
                    cur_y = pred;
                    if coast > 5 {
                        break;
                    }
                }
                c += direction;
            }
        }

        let valid_count = ys_arr.iter().filter(|v| v.is_finite()).count();
        if (valid_count as f64) < (n_cols as f64) * 0.45 {
            continue;
        }
        let mid_valid = ys_arr[(n_cols / 4)..((3 * n_cols) / 4)]
            .iter()
            .filter(|v| v.is_finite())
            .count();
        if mid_valid < 5 {
            continue;
        }

        let mut xs_v = Vec::with_capacity(valid_count);
        let mut ys_v = Vec::with_capacity(valid_count);
        let mut ws_v = Vec::with_capacity(valid_count);
        for c in 0..n_cols {
            if ys_arr[c].is_finite() {
                xs_v.push(sample_xs[c]);
                ys_v.push(ys_arr[c]);
                ws_v.push(ws_arr[c]);
            }
        }
        let (slope, intercept_x0) = polyfit_linear(&xs_v, &ys_v);
        let angle = slope.atan().to_degrees();
        if angle.abs() > 5.0 {
            continue;
        }
        let y_ref = median_f64(&ys_v);
        let mut min_res = f64::INFINITY;
        let mut max_res = f64::NEG_INFINITY;
        let mut sq_sum = 0.0f64;
        for (&x, &y) in xs_v.iter().zip(ys_v.iter()) {
            let r = y - (slope * x + intercept_x0);
            if r < min_res {
                min_res = r;
            }
            if r > max_res {
                max_res = r;
            }
            let dy = y - y_ref;
            sq_sum += dy * dy;
        }
        let sag_norm = (max_res - min_res) / (h as f64);
        let rms_norm = (sq_sum / (ys_v.len() as f64)).sqrt() / (h as f64);
        profile.push(StaffRow {
            intercept: y_ref,
            intercept_x0,
            slope,
            angle,
            sag: sag_norm,
            rms: rms_norm,
            xs: xs_v,
            ys: ys_v,
            ws: ws_v,
        });
    }

    if profile.is_empty() {
        return (Vec::new(), d, None);
    }

    let ang_list: Vec<f64> = profile.iter().map(|r| r.angle).collect();
    let med_a = median_f64(&ang_list);
    let min_a = ang_list.iter().copied().fold(f64::INFINITY, f64::min);
    let max_a = ang_list.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    let mut passed = false;
    let mut tested = Vec::with_capacity(3);
    for a in [med_a, min_a, max_a] {
        if tested.iter().any(|&prev: &f64| (prev - a).abs() < 1e-9) {
            continue;
        }
        tested.push(a);
        if has_staff(gray, w, h, a) {
            passed = true;
            break;
        }
    }
    if !passed {
        return (Vec::new(), d, None);
    }

    profile.sort_by(|a, b| a.intercept.total_cmp(&b.intercept));
    let y_top = profile.first().unwrap().intercept - 2.4 * d;
    let y_bot = profile.last().unwrap().intercept + 2.4 * d;
    (profile, d, Some((x_left as f64, y_top, x_right as f64, y_bot)))
}

struct VerticalWarpModel {
    xl_n: f64,
    xr_n: f64,
    yt_n: f64,
    yb_n: f64,
    kx: Vec<f64>,
    ky: Option<Vec<f64>>,
    px: usize,
    py: usize,
    coef: Vec<f64>, // (px, py) row-major
}

impl VerticalWarpModel {
    fn eval(&self, xn_grid: &[f64], yn_grid: &[f64]) -> Vec<f64> {
        let xc = damp_outside(xn_grid, self.xl_n, self.xr_n, 0.055);
        let yc = damp_outside(yn_grid, self.yt_n, self.yb_n, 0.08);
        let bx = natural_cubic_spline_basis(&xc, &self.kx); // (nx, px)
        let by = match &self.ky {
            Some(ky) => natural_cubic_spline_basis(&yc, ky),
            None => {
                let mut m = Vec::with_capacity(yc.len() * 2);
                for &y in &yc {
                    m.push(1.0);
                    m.push(y);
                }
                m
            }
        };
        let nx = xn_grid.len();
        let ny = yn_grid.len();
        // (by @ coef^T) @ bx^T -> shape (ny, nx)
        let mut tmp = vec![0.0f64; ny * self.px];
        for iy in 0..ny {
            let by_row = &by[iy * self.py..(iy + 1) * self.py];
            for ix in 0..self.px {
                let mut s = 0.0f64;
                for k in 0..self.py {
                    s += by_row[k] * self.coef[ix * self.py + k];
                }
                tmp[iy * self.px + ix] = s;
            }
        }
        let mut out = vec![0.0f64; ny * nx];
        for iy in 0..ny {
            let t_row = &tmp[iy * self.px..(iy + 1) * self.px];
            let d_row = &mut out[iy * nx..(iy + 1) * nx];
            for ix in 0..nx {
                let bx_row = &bx[ix * self.px..(ix + 1) * self.px];
                let mut s = 0.0f64;
                for k in 0..self.px {
                    s += t_row[k] * bx_row[k];
                }
                d_row[ix] = s;
            }
        }
        out
    }
}

fn fit_vertical_warp(profile: &[StaffRow], w: usize, h: usize, bbox: BBox) -> VerticalWarpModel {
    let wf = w as f64;
    let hf = h as f64;
    let (_, y_top, _, y_bot) = bbox;

    let mut all_x = Vec::new();
    let mut all_y = Vec::new();
    let mut all_dy = Vec::new();
    let mut all_w = Vec::new();
    for row in profile {
        let y_ref = row.intercept;
        for i in 0..row.xs.len() {
            all_x.push(row.xs[i] / wf);
            all_y.push(y_ref / hf);
            all_dy.push((row.ys[i] - y_ref) / hf);
            all_w.push(row.ws[i]);
        }
    }

    let xl_n = all_x.iter().copied().fold(f64::INFINITY, f64::min);
    let xr_n = all_x.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    let yt_n = (y_top / hf).max(0.02);
    let yb_n = (y_bot / hf).min(0.98);

    let mut kx = vec![0.0f64; 9];
    for i in 0..9 {
        let cheb = 0.5 * (1.0 - (PI * (i as f64) / 8.0).cos());
        kx[i] = xl_n + cheb * (xr_n - xl_n);
    }
    let use_y_spline = profile.len() >= 6 && (yb_n - yt_n) > 0.35;
    let ky = if use_y_spline {
        Some(vec![yt_n, 0.5 * (yt_n + yb_n), yb_n])
    } else {
        None
    };

    let bx = natural_cubic_spline_basis(&all_x, &kx);
    let px = kx.len();
    let (by, py) = match &ky {
        Some(ky_v) => (natural_cubic_spline_basis(&all_y, ky_v), ky_v.len()),
        None => {
            let mut m = Vec::with_capacity(all_y.len() * 2);
            for &y in &all_y {
                m.push(1.0);
                m.push(y);
            }
            (m, 2)
        }
    };
    let n = all_x.len();
    let p = px * py;
    let mut design = vec![0.0f64; n * p];
    for i in 0..n {
        let bx_r = &bx[i * px..(i + 1) * px];
        let by_r = &by[i * py..(i + 1) * py];
        let d_r = &mut design[i * p..(i + 1) * p];
        for ix in 0..px {
            for iy in 0..py {
                d_r[ix * py + iy] = bx_r[ix] * by_r[iy];
            }
        }
    }

    let mut reg = vec![0.0f64; p];
    for ix in 0..px {
        for iy in 0..py {
            let mut pen = 0.0;
            if ix >= 2 {
                pen += 5e-5;
            }
            if iy >= 2 {
                pen += 4e-4;
            }
            if ix >= 2 && iy >= 2 {
                pen += 1.5e-3;
            }
            reg[ix * py + iy] = pen;
        }
    }

    let med_w = median_f64(&all_w) + 1e-9;
    let base_w: Vec<f64> = all_w.iter().map(|&v| v / med_w).collect();
    let mut weights = base_w.clone();
    let mut coef = vec![0.0f64; p];
    let mut abs_resid = vec![0.0f64; n];

    for _ in 0..10 {
        coef = solve_weighted_ridge(&design, &all_dy, &weights, None, &reg, p);
        for i in 0..n {
            let row = &design[i * p..(i + 1) * p];
            let mut pred = 0.0;
            for j in 0..p {
                pred += row[j] * coef[j];
            }
            abs_resid[i] = (all_dy[i] - pred).abs();
        }
        let mad = (median_f64(&abs_resid) * 1.4826).max(0.25 / hf);
        for i in 0..n {
            let huber = (2.0 * mad / abs_resid[i].max(1e-12)).min(1.0);
            weights[i] = base_w[i] * huber;
        }
    }

    VerticalWarpModel {
        xl_n,
        xr_n,
        yt_n,
        yb_n,
        kx,
        ky,
        px,
        py,
        coef,
    }
}

fn detect_systems(
    gray_yrect: &[u8],
    w: usize,
    h: usize,
    profile: &[StaffRow],
    spacing: f64,
    bbox: BBox,
) -> Vec<(f64, f64)> {
    let (x_left, y_top, x_right, y_bot) = bbox;
    if profile.len() <= 1 {
        return vec![(y_top, y_bot)];
    }
    let wf = w as f64;
    let hf = h as f64;
    let xl0 = (x_left - wf * 0.015).max(0.0) as usize;
    let xl1 = (x_left + wf * 0.015).min(wf) as usize;
    let xr0 = (x_right - wf * 0.015).max(0.0) as usize;
    let xr1 = (x_right + wf * 0.015).min(wf) as usize;

    let max_col_cov = |y0: usize, y1: usize, cx0: usize, cx1: usize| -> f64 {
        if cx1 <= cx0 || y1 <= y0 {
            return 0.0;
        }
        let inv_h = 1.0 / ((y1 - y0) as f64);
        let mut best = 0.0f64;
        for x in cx0..cx1 {
            let mut cnt = 0usize;
            for y in y0..y1 {
                if gray_yrect[y * w + x] < 175 {
                    cnt += 1;
                }
            }
            let c = (cnt as f64) * inv_h;
            if c > best {
                best = c;
            }
        }
        best
    };

    let mut systems = Vec::new();
    let mut cur_start = profile[0].intercept;
    let min_gap = 6isize.max((spacing * 1.5).round() as isize);
    for k in 0..(profile.len() - 1) {
        let y1 = profile[k].intercept;
        let y2 = profile[k + 1].intercept;
        let gap_top = (y1 + 2.3 * spacing).round() as isize;
        let gap_bot = (y2 - 2.3 * spacing).round() as isize;
        let mut is_break = false;
        if gap_bot - gap_top >= min_gap {
            let gt = gap_top.clamp(0, h as isize) as usize;
            let gb = gap_bot.clamp(0, h as isize) as usize;
            let left_cov = max_col_cov(gt, gb, xl0, xl1);
            let right_cov = max_col_cov(gt, gb, xr0, xr1);
            if left_cov.max(right_cov) < 0.45 {
                is_break = true;
            }
        }
        if is_break {
            systems.push(((cur_start - 2.4 * spacing).max(0.0), (y1 + 2.4 * spacing).min(hf)));
            cur_start = y2;
        }
    }
    systems.push((
        (cur_start - 2.4 * spacing).max(0.0),
        (profile.last().unwrap().intercept + 2.4 * spacing).min(hf),
    ));
    systems
}

struct BarSegment {
    x_ref: f64,
    ys: Vec<f64>,
    xs: Vec<f64>,
    ws: Vec<f64>,
    height: usize,
}

fn trace_barlines_in_systems(
    gray_yrect: &[u8],
    w: usize,
    h: usize,
    systems: &[(f64, f64)],
    spacing: f64,
    bbox: BBox,
) -> Vec<BarSegment> {
    let (x_left, _, x_right, _) = bbox;
    let mut ink = vec![0u8; w * h];
    for i in 0..ink.len() {
        if gray_yrect[i] < 175 {
            ink[i] = 1;
        }
    }
    let ink_d = dilate_horiz_bin(&ink, w, h, 3);
    let kv = 21usize.max(((spacing * 3.8).max((h as f64) * 0.018).round() as usize) | 1);
    let opened = morph_open_vert(&ink_d, w, h, kv);
    let mut vert = vec![0u8; w * h];
    let pad = ((w as f64) * 0.01).round() as usize;
    let xl_keep = (x_left as usize).saturating_sub(pad);
    let xr_keep = ((x_right as usize) + pad).min(w);
    for y in 0..h {
        let off = y * w;
        for x in xl_keep..xr_keep {
            vert[off + x] = opened[off + x] & ink_d[off + x];
        }
    }

    let mut segments = Vec::new();
    let min_seg_h = (((h as f64) * 0.08) as usize).max((spacing * 14.0).round() as usize);
    for &(sys_top, sys_bot) in systems {
        let sy0 = (sys_top.round().max(0.0) as usize).min(h);
        let sy1 = (sys_bot.round().max(0.0) as usize).min(h);
        if sy1 <= sy0 || (sy1 - sy0) < min_seg_h {
            continue;
        }
        let sh = sy1 - sy0;
        let sub = &vert[sy0 * w..sy1 * w];
        let (labels, stats) = connected_components_8(sub, w, sh);
        for lbl in 1..stats.len() {
            let st = stats[lbl];
            if st.h < min_seg_h || st.w > 12usize.max(((st.h as f64) * 0.07) as usize + 8) {
                continue;
            }
            let n_bins = (st.h as f64 / 18.0f64.max((h as f64) * 0.025))
                .round()
                .clamp(5.0, 28.0) as usize;
            let mut bin_edges = vec![0usize; n_bins + 1];
            for b in 0..=n_bins {
                bin_edges[b] = st.y + ((st.h as f64) * (b as f64) / (n_bins as f64)) as usize;
            }
            let mut ys_pts = Vec::with_capacity(n_bins);
            let mut xs_pts = Vec::with_capacity(n_bins);
            let mut ws_pts = Vec::with_capacity(n_bins);
            let mut col_mass = vec![0.0f64; st.w];

            for b in 0..n_bins {
                let r0 = bin_edges[b] - st.y;
                let r1 = (r0 + 1).max(bin_edges[b + 1] - st.y).min(st.h);
                col_mass.fill(0.0);
                for dy in r0..r1 {
                    let ly = st.y + dy;
                    let gy = sy0 + ly;
                    let l_off = ly * w + st.x;
                    let g_off = gy * w + st.x;
                    for dx in 0..st.w {
                        if labels[l_off + dx] as usize == lbl {
                            let val = (195.0 - gray_yrect[g_off + dx] as f64).max(0.0);
                            col_mass[dx] += val;
                        }
                    }
                }
                let tot: f64 = col_mass.iter().sum();
                if tot <= 0.0 {
                    continue;
                }
                let max_m = col_mass.iter().copied().fold(0.0f64, f64::max);
                let thr = max_m * 0.25;
                let mut first_x = None;
                let mut last_x = 0usize;
                for (dx, &m) in col_mass.iter().enumerate() {
                    if m > thr {
                        if first_x.is_none() {
                            first_x = Some(dx);
                        }
                        last_x = dx;
                    }
                }
                let Some(fx) = first_x else { continue };
                if last_x - fx > 10 {
                    continue;
                }
                let mut dot = 0.0f64;
                for (dx, &m) in col_mass.iter().enumerate() {
                    dot += (dx as f64) * m;
                }
                xs_pts.push((st.x as f64) + dot / tot);
                ys_pts.push((sy0 + st.y) as f64 + 0.5 * ((r0 + r1) as f64));
                ws_pts.push(tot.sqrt());
            }

            if ys_pts.len() >= 4 {
                let (slope, intercept) = polyfit_linear(&ys_pts, &xs_pts);
                if slope.atan().to_degrees().abs() > 5.0 {
                    continue;
                }
                let mut sq = 0.0f64;
                for (&y, &x) in ys_pts.iter().zip(xs_pts.iter()) {
                    let r = x - (slope * y + intercept);
                    sq += r * r;
                }
                let lin_res = (sq / (ys_pts.len() as f64)).sqrt();
                if lin_res > 3.5f64.max((w as f64) * 0.003) {
                    continue;
                }
                segments.push(BarSegment {
                    x_ref: median_f64(&xs_pts),
                    ys: ys_pts,
                    xs: xs_pts,
                    ws: ws_pts,
                    height: st.h,
                });
            }
        }
    }
    segments
}

struct HorizontalWarpModel {
    xl_n: f64,
    xr_n: f64,
    yt_n: f64,
    yb_n: f64,
    kx: Vec<f64>,
    ky: Vec<f64>,
    px: usize,
    py: usize,
    coef: Vec<f64>,
}

impl HorizontalWarpModel {
    fn eval(&self, xn_grid: &[f64], yn_grid: &[f64]) -> Vec<f64> {
        let xc = damp_outside(xn_grid, self.xl_n, self.xr_n, 0.06);
        let yc = damp_outside(yn_grid, self.yt_n, self.yb_n, 0.08);
        let bx = natural_cubic_spline_basis(&xc, &self.kx);
        let by = natural_cubic_spline_basis(&yc, &self.ky);
        let nx = xn_grid.len();
        let ny = yn_grid.len();
        let mut tmp = vec![0.0f64; ny * self.px];
        for iy in 0..ny {
            let by_r = &by[iy * self.py..(iy + 1) * self.py];
            for ix in 0..self.px {
                let mut s = 0.0;
                for k in 0..self.py {
                    s += by_r[k] * self.coef[ix * self.py + k];
                }
                tmp[iy * self.px + ix] = s;
            }
        }
        let mut out = vec![0.0f64; ny * nx];
        for iy in 0..ny {
            let t_r = &tmp[iy * self.px..(iy + 1) * self.px];
            let d_r = &mut out[iy * nx..(iy + 1) * nx];
            for ix in 0..nx {
                let bx_r = &bx[ix * self.px..(ix + 1) * self.px];
                let mut s = 0.0;
                for k in 0..self.px {
                    s += t_r[k] * bx_r[k];
                }
                d_r[ix] = s;
            }
        }
        out
    }
}

fn linspace(start: f64, end: f64, n: usize) -> Vec<f64> {
    if n <= 1 {
        return vec![start];
    }
    (0..n)
        .map(|i| start + (end - start) * (i as f64) / ((n - 1) as f64))
        .collect()
}

fn gradient_axis1(grid: &[f64], ny: usize, nx: usize, x_coords: &[f64]) -> Vec<f64> {
    let mut grad = vec![0.0f64; ny * nx];
    for y in 0..ny {
        let row = &grid[y * nx..(y + 1) * nx];
        let dst = &mut grad[y * nx..(y + 1) * nx];
        if nx < 2 {
            continue;
        }
        dst[0] = (row[1] - row[0]) / (x_coords[1] - x_coords[0]);
        dst[nx - 1] = (row[nx - 1] - row[nx - 2]) / (x_coords[nx - 1] - x_coords[nx - 2]);
        for x in 1..(nx - 1) {
            dst[x] = (row[x + 1] - row[x - 1]) / (x_coords[x + 1] - x_coords[x - 1]);
        }
    }
    grad
}

fn gradient_axis0(grid: &[f64], ny: usize, nx: usize, y_coords: &[f64]) -> Vec<f64> {
    let mut grad = vec![0.0f64; ny * nx];
    if ny < 2 {
        return grad;
    }
    let inv_top = 1.0 / (y_coords[1] - y_coords[0]);
    let inv_bot = 1.0 / (y_coords[ny - 1] - y_coords[ny - 2]);
    for x in 0..nx {
        grad[x] = (grid[nx + x] - grid[x]) * inv_top;
        grad[(ny - 1) * nx + x] = (grid[(ny - 1) * nx + x] - grid[(ny - 2) * nx + x]) * inv_bot;
    }
    for y in 1..(ny - 1) {
        let inv_dy = 1.0 / (y_coords[y + 1] - y_coords[y - 1]);
        for x in 0..nx {
            grad[y * nx + x] = (grid[(y + 1) * nx + x] - grid[(y - 1) * nx + x]) * inv_dy;
        }
    }
    grad
}

fn fit_horizontal_warp(
    gray_yrect: &[u8],
    w: usize,
    h: usize,
    v_model: &VerticalWarpModel,
    profile: &[StaffRow],
    spacing: f64,
    bbox: BBox,
) -> HorizontalWarpModel {
    let wf = w as f64;
    let hf = h as f64;
    let (x_left, y_top, x_right, y_bot) = bbox;
    let systems = detect_systems(gray_yrect, w, h, profile, spacing, bbox);
    let segments = trace_barlines_in_systems(gray_yrect, w, h, &systems, spacing, bbox);

    let xl_n = (x_left / wf).max(0.02);
    let xr_n = (x_right / wf).min(0.98);
    let yt_n = (y_top / hf).max(0.02);
    let yb_n = (y_bot / hf).min(0.98);
    let kx = linspace(xl_n, xr_n, 3);
    let ky = linspace(yt_n, yb_n, 4);
    let px = kx.len();
    let py = ky.len();
    let p = px * py;

    let build_design = |xs: &[f64], ys: &[f64]| -> Vec<f64> {
        let bx = natural_cubic_spline_basis(xs, &kx);
        let by = natural_cubic_spline_basis(ys, &ky);
        let n = xs.len();
        let mut out = vec![0.0f64; n * p];
        for i in 0..n {
            for ix in 0..px {
                for iy in 0..py {
                    out[i * p + ix * py + iy] = bx[i * px + ix] * by[i * py + iy];
                }
            }
        }
        out
    };

    // Orthogonality prior
    let gn = 16usize;
    let gx = linspace(xl_n, xr_n, gn);
    let gy = linspace(yt_n, yb_n, gn);
    let dy_g: Vec<f64> = v_model.eval(&gx, &gy).into_iter().map(|v| v * hf).collect();
    let gx_px: Vec<f64> = gx.iter().map(|&v| v * wf).collect();
    let dydx_g = gradient_axis1(&dy_g, gn, gn, &gx_px);
    let dy_step = (gy[1] - gy[0]) * hf;
    let mut dx_ortho_px = vec![0.0f64; gn * gn];
    for x in 0..gn {
        let mut acc = 0.0;
        for y in 0..gn {
            acc += dydx_g[y * gn + x];
            dx_ortho_px[y * gn + x] = -acc * dy_step;
        }
        let mid_v = dx_ortho_px[(gn / 2) * gn + x];
        for y in 0..gn {
            dx_ortho_px[y * gn + x] -= mid_v;
        }
    }
    let mut grid_x = Vec::with_capacity(gn * gn);
    let mut grid_y = Vec::with_capacity(gn * gn);
    for y in 0..gn {
        for x in 0..gn {
            grid_x.push(gx[x]);
            grid_y.push(gy[y]);
        }
    }
    let a_prior_raw = build_design(&grid_x, &grid_y);
    let mut a_prior = vec![0.0f64; gn * gn * p];
    let mut b_prior = vec![0.0f64; gn * gn];
    for x in 0..gn {
        let mut mean_b = 0.0;
        let mut mean_a = vec![0.0f64; p];
        for y in 0..gn {
            let idx = y * gn + x;
            mean_b += dx_ortho_px[idx] / wf;
            for j in 0..p {
                mean_a[j] += a_prior_raw[idx * p + j];
            }
        }
        mean_b /= gn as f64;
        for j in 0..p {
            mean_a[j] /= gn as f64;
        }
        for y in 0..gn {
            let idx = y * gn + x;
            b_prior[idx] = dx_ortho_px[idx] / wf - mean_b;
            for j in 0..p {
                a_prior[idx * p + j] = a_prior_raw[idx * p + j] - mean_a[j];
            }
        }
    }

    let total_bar_h: usize = segments.iter().map(|s| s.height).sum();
    let bar_x_span = if segments.len() >= 2 {
        let min_x = segments.iter().map(|s| s.x_ref).fold(f64::INFINITY, f64::min);
        let max_x = segments.iter().map(|s| s.x_ref).fold(f64::NEG_INFINITY, f64::max);
        (max_x - min_x) / wf
    } else {
        0.0
    };
    let has_strong_bars =
        segments.len() >= 3 && bar_x_span > 0.25 && (total_bar_h as f64) >= hf * 0.5;

    let mut reg = vec![0.0f64; p];
    for ix in 0..px {
        for iy in 0..py {
            let mut pen = 1e-5;
            if ix >= 2 {
                pen += 4e-4;
            }
            if iy >= 2 {
                pen += 4e-4;
            }
            if ix >= 2 && iy >= 2 {
                pen += 1.5e-3;
            }
            reg[ix * py + iy] = pen;
        }
    }

    let y_mid = vec![0.5 * (yt_n + yb_n); gn];
    let a_zero_raw = build_design(&gx, &y_mid);
    let mut a_zero = vec![0.0f64; p];
    for i in 0..gn {
        for j in 0..p {
            a_zero[j] += a_zero_raw[i * p + j];
        }
    }
    for j in 0..p {
        a_zero[j] = (a_zero[j] / (gn as f64)) * 2.0;
    }

    let solve_prior_only = || -> Vec<f64> {
        let mut extra_a = a_prior.clone();
        extra_a.extend_from_slice(&a_zero);
        let mut extra_b = b_prior.clone();
        extra_b.push(0.0);
        solve_weighted_ridge(&[], &[], &[], Some((&extra_a, &extra_b)), &reg, p)
    };

    let coef = if !has_strong_bars {
        solve_prior_only()
    } else {
        let mut a_bars = Vec::new();
        let mut b_bars = Vec::new();
        let mut base_w = Vec::new();
        for seg in &segments {
            let xs_n = vec![seg.x_ref / wf; seg.ys.len()];
            let ys_n: Vec<f64> = seg.ys.iter().map(|&y| y / hf).collect();
            let a_s = build_design(&xs_n, &ys_n);
            let w_sum: f64 = seg.ws.iter().sum::<f64>() + 1e-9;
            let ws_norm: Vec<f64> = seg.ws.iter().map(|&v| v / w_sum).collect();
            let mut mean_a = vec![0.0f64; p];
            let mut mean_x = 0.0f64;
            for i in 0..seg.ys.len() {
                let wi = ws_norm[i];
                mean_x += wi * seg.xs[i];
                for j in 0..p {
                    mean_a[j] += wi * a_s[i * p + j];
                }
            }
            let sw_seg = ((seg.height as f64) / hf).sqrt();
            for i in 0..seg.ys.len() {
                for j in 0..p {
                    a_bars.push(a_s[i * p + j] - mean_a[j]);
                }
                b_bars.push((seg.xs[i] - mean_x) / wf);
                base_w.push(sw_seg);
            }
        }
        let med_bw = median_f64(&base_w) + 1e-9;
        for v in &mut base_w {
            *v /= med_bw;
        }
        let prior_w = (0.12 * (b_bars.len() as f64) / (b_prior.len().max(1) as f64))
            .max(0.05)
            .sqrt();
        let mut extra_a: Vec<f64> = a_prior.iter().map(|&v| v * prior_w).collect();
        extra_a.extend_from_slice(&a_zero);
        let mut extra_b: Vec<f64> = b_prior.iter().map(|&v| v * prior_w).collect();
        extra_b.push(0.0);

        let n_b = b_bars.len();
        let mut weights = base_w.clone();
        let mut c_fit = vec![0.0f64; p];
        let mut abs_resid = vec![0.0f64; n_b];

        for _ in 0..8 {
            c_fit = solve_weighted_ridge(
                &a_bars,
                &b_bars,
                &weights,
                Some((&extra_a, &extra_b)),
                &reg,
                p,
            );
            for i in 0..n_b {
                let row = &a_bars[i * p..(i + 1) * p];
                let mut pred = 0.0;
                for j in 0..p {
                    pred += row[j] * c_fit[j];
                }
                abs_resid[i] = (b_bars[i] - pred).abs();
            }
            let mad = (median_f64(&abs_resid) * 1.4826).max(0.3 / wf);
            for i in 0..n_b {
                weights[i] = base_w[i] * (2.0 * mad / abs_resid[i].max(1e-12)).min(1.0);
            }
        }

        let bar_rms_px = (abs_resid.iter().map(|&r| (r * wf) * (r * wf)).sum::<f64>()
            / (n_b as f64))
            .sqrt();
        let before_rms = (b_bars.iter().map(|&b| (b * wf) * (b * wf)).sum::<f64>()
            / (n_b as f64))
            .sqrt();
        if bar_rms_px > 3.0f64.max(before_rms * 0.85) {
            solve_prior_only()
        } else {
            c_fit
        }
    };

    HorizontalWarpModel {
        xl_n,
        xr_n,
        yt_n,
        yb_n,
        kx,
        ky,
        px,
        py,
        coef,
    }
}

/// Exact equivalent of `build_surface_warp(gray, profile, spacing, bbox)`.
/// Returns `(dx_comb_g[128*128], dy_comb_g[128*128], candidate_gray[w*h])`.
pub fn build_surface_warp(
    gray: &[u8],
    w: usize,
    h: usize,
    profile: &[StaffRow],
    spacing: f64,
    bbox: BBox,
) -> Option<(Vec<f32>, Vec<f32>, Vec<u8>)> {
    let v_model = fit_vertical_warp(profile, w, h, bbox);
    let gn = 128usize;
    let gx = linspace(0.0, 1.0, gn);
    let gy = linspace(0.0, 1.0, gn);
    let dy_g = v_model.eval(&gx, &gy);
    let ddy_dy = gradient_axis0(&dy_g, gn, gn, &gy);
    let min_j = 1.0 + ddy_dy.iter().copied().fold(f64::INFINITY, f64::min);
    let max_j = 1.0 + ddy_dy.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    if min_j < 0.75 || max_j > 1.35 {
        return None;
    }

    let dy_g_f32: Vec<f32> = dy_g.iter().map(|&v| v as f32).collect();
    let gray_yrect = remap_gray_y_linear_from_grid(gray, w, h, &dy_g_f32, gn, gn, 255);
    let h_model = fit_horizontal_warp(&gray_yrect, w, h, &v_model, profile, spacing, bbox);
    drop(gray_yrect);

    let mut dx_g = h_model.eval(&gx, &gy);
    let ddx_dx = gradient_axis1(&dx_g, gn, gn, &gx);
    let min_x = 1.0 + ddx_dx.iter().copied().fold(f64::INFINITY, f64::min);
    let max_x = 1.0 + ddx_dx.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    if min_x < 0.80 || max_x > 1.25 {
        dx_g.fill(0.0);
    }

    // Compose combined displacement on the 128x128 control grid:
    // (x, y) -> (x + dx(x, y), y + dy(x + dx(x, y), y))
    let mut dy_comb_g = vec![0.0f32; gn * gn];
    let mut dx_comb_g = vec![0.0f32; gn * gn];
    let gn_m1 = (gn - 1) as f32;
    for iy in 0..gn {
        let y_f = gy[iy] as f32;
        for ix in 0..gn {
            let idx = iy * gn + ix;
            let dxv = dx_g[idx];
            dx_comb_g[idx] = dxv as f32;
            let x_mid = (gx[ix] + dxv).clamp(0.0, 1.0) as f32;
            dy_comb_g[idx] = sample_grid_bilinear(&dy_g_f32, gn, gn, x_mid * gn_m1, y_f * gn_m1);
        }
    }

    let candidate = remap_gray_from_grid(gray, w, h, &dx_comb_g, &dy_comb_g, gn, gn, 255);
    Some((dx_comb_g, dy_comb_g, candidate))
}
