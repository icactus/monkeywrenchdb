/// Fast, cache-friendly 2D image processing kernels matching OpenCV conventions.
use std::sync::OnceLock;

/// Configured internal worker thread count (`MONKEYWRENCH_DESKEW_THREADS`, default 2, capped 1..=4).
pub fn num_threads() -> usize {
    static THREADS: OnceLock<usize> = OnceLock::new();
    *THREADS.get_or_init(|| {
        std::env::var("MONKEYWRENCH_DESKEW_THREADS")
            .ok()
            .and_then(|s| s.trim().parse::<usize>().ok())
            .unwrap_or(2)
            .clamp(1, 4)
    })
}

#[inline]
pub fn reflect_101(mut idx: isize, len: usize) -> usize {
    if len <= 1 {
        return 0;
    }
    let last = (len - 1) as isize;
    while idx < 0 || idx > last {
        if idx < 0 {
            idx = -idx;
        }
        if idx > last {
            idx = 2 * last - idx;
        }
    }
    idx as usize
}

/// Build normalized 1D Gaussian kernel matching `cv2.getGaussianKernel(ksize, sigma)`.
pub fn gaussian_kernel_1d(ksize: usize, sigma: f64) -> Vec<f64> {
    let k = ksize | 1;
    let half = (k / 2) as isize;
    let s = if sigma > 0.0 {
        sigma
    } else {
        0.3 * (((k - 1) as f64) * 0.5 - 1.0) + 0.8
    };
    let inv2s2 = 0.5 / (s * s);
    let mut kern = vec![0.0f64; k];
    let mut sum = 0.0f64;
    for i in 0..k {
        let x = (i as isize - half) as f64;
        let v = (-x * x * inv2s2).exp();
        kern[i] = v;
        sum += v;
    }
    if sum > 0.0 {
        for v in &mut kern {
            *v /= sum;
        }
    }
    kern
}

/// Horizontal 1D binary morphological opening directly from grayscale `gray < thresh` in O(W*H).
pub fn morph_open_horiz_lt(gray: &[u8], w: usize, h: usize, thresh: u8, k_len: usize) -> Vec<u8> {
    let mut out = vec![0u8; w * h];
    let half_l = (k_len.saturating_sub(1)) / 2;
    let half_r = k_len / 2;
    for y in 0..h {
        let src = &gray[y * w..(y + 1) * w];
        let dst = &mut out[y * w..(y + 1) * w];
        let mut x = 0usize;
        while x < w {
            if src[x] >= thresh {
                x += 1;
                continue;
            }
            let start = x;
            while x < w && src[x] < thresh {
                x += 1;
            }
            let end = x;
            let eff_len = (end - start)
                + if start == 0 { half_l } else { 0 }
                + if end == w { half_r } else { 0 };
            if eff_len >= k_len {
                dst[start..end].fill(1);
            }
        }
    }
    out
}

/// Horizontal 1D binary morphological opening with kernel `(1, k_len)` in O(W*H).
/// Exact equivalent of `cv2.morphologyEx(bin, MORPH_OPEN, np.ones((1, k_len), np.uint8))`
/// with OpenCV's default BORDER_CONSTANT (value 0 for erosion/dilation? Wait: OpenCV
/// morphologyEx uses BORDER_CONSTANT with borderValue=morphologyDefaultBorderValue(),
/// which is +inf for erode and -inf for dilate — meaning border pixels do NOT shrink
/// runs touching the left/right image edge!).
pub fn morph_open_horiz(bin: &[u8], w: usize, h: usize, k_len: usize) -> Vec<u8> {
    let mut out = vec![0u8; w * h];
    if k_len <= 1 {
        out.copy_from_slice(bin);
        return out;
    }
    let half_l = (k_len - 1) / 2;
    let half_r = k_len / 2;
    for y in 0..h {
        let src = &bin[y * w..(y + 1) * w];
        let dst = &mut out[y * w..(y + 1) * w];
        let mut x = 0usize;
        while x < w {
            if src[x] == 0 {
                x += 1;
                continue;
            }
            let start = x;
            while x < w && src[x] != 0 {
                x += 1;
            }
            let end = x;
            // Effective length accounting for OpenCV's +inf border padding on erosion:
            let eff_len = (end - start)
                + if start == 0 { half_l } else { 0 }
                + if end == w { half_r } else { 0 };
            if eff_len >= k_len {
                dst[start..end].fill(1);
            }
        }
    }
    out
}

/// Vertical 1D binary morphological opening with kernel `(k_len, 1)` in O(W*H) row-major.
pub fn morph_open_vert(bin: &[u8], w: usize, h: usize, k_len: usize) -> Vec<u8> {
    let mut out = vec![0u8; w * h];
    if k_len <= 1 {
        out.copy_from_slice(bin);
        return out;
    }
    let half_t = (k_len - 1) / 2;
    let half_b = k_len / 2;
    let mut run = vec![0usize; w];
    for y in 0..=h {
        if y < h {
            let src = &bin[y * w..(y + 1) * w];
            for x in 0..w {
                if src[x] != 0 {
                    run[x] += 1;
                } else if run[x] > 0 {
                    let r = run[x];
                    let start = y - r;
                    let eff = r + if start == 0 { half_t } else { 0 };
                    if eff >= k_len {
                        for yy in start..y {
                            out[yy * w + x] = 1;
                        }
                    }
                    run[x] = 0;
                }
            }
        } else {
            for x in 0..w {
                let r = run[x];
                if r > 0 {
                    let start = h - r;
                    let eff = r + if start == 0 { half_t } else { 0 } + half_b;
                    if eff >= k_len {
                        for yy in start..h {
                            out[yy * w + x] = 1;
                        }
                    }
                }
            }
        }
    }
    out
}

/// Fast 1D horizontal binary dilation with odd kernel `kw`.
pub fn dilate_horiz_bin(bin: &[u8], w: usize, h: usize, kw: usize) -> Vec<u8> {
    if kw <= 1 {
        return bin.to_vec();
    }
    let rad = (kw / 2) as isize;
    let mut out = vec![0u8; w * h];
    for y in 0..h {
        let src = &bin[y * w..(y + 1) * w];
        let dst = &mut out[y * w..(y + 1) * w];
        let mut last_one = -1_000_000_isize;
        for x in 0..w {
            if src[x] != 0 {
                last_one = x as isize;
            }
            if (x as isize) - last_one <= rad {
                dst[x] = 1;
            }
        }
        let mut next_one = 1_000_000_000_isize;
        for x in (0..w).rev() {
            if src[x] != 0 {
                next_one = x as isize;
            }
            if next_one - (x as isize) <= rad {
                dst[x] = 1;
            }
        }
    }
    out
}

/// Fast 1D vertical binary dilation with odd kernel `kh`.
pub fn dilate_vert_bin(bin: &[u8], w: usize, h: usize, kh: usize) -> Vec<u8> {
    if kh <= 1 {
        return bin.to_vec();
    }
    let rad = (kh / 2) as isize;
    let mut out = vec![0u8; w * h];
    let mut last_one = vec![-1_000_000_isize; w];
    for y in 0..h {
        let yi = y as isize;
        let src = &bin[y * w..(y + 1) * w];
        let dst = &mut out[y * w..(y + 1) * w];
        for x in 0..w {
            if src[x] != 0 {
                last_one[x] = yi;
            }
            if yi - last_one[x] <= rad {
                dst[x] = 1;
            }
        }
    }
    let mut next_one = vec![1_000_000_000_isize; w];
    for y in (0..h).rev() {
        let yi = y as isize;
        let src = &bin[y * w..(y + 1) * w];
        let dst = &mut out[y * w..(y + 1) * w];
        for x in 0..w {
            if src[x] != 0 {
                next_one[x] = yi;
            }
            if next_one[x] - yi <= rad {
                dst[x] = 1;
            }
        }
    }
    out
}

/// Separable rectangular binary dilation `(kh, kw)`.
pub fn dilate_rect_bin(bin: &[u8], w: usize, h: usize, kh: usize, kw: usize) -> Vec<u8> {
    let tmp = dilate_horiz_bin(bin, w, h, kw);
    dilate_vert_bin(&tmp, w, h, kh)
}

fn gaussian_blur_x_u8_to_f32_rows(
    src: &[u8],
    src_stride: usize,
    x0: usize,
    sub_w: usize,
    y_start: usize,
    y_end: usize,
    kern: &[f32],
    out_slice: &mut [f32],
) {
    let rad = kern.len() / 2;
    let padded_len = sub_w + 2 * rad;
    let mut row_buf = vec![0.0f32; padded_len];
    let mut psum = vec![0u32; padded_len + 1];
    let kc = kern[rad];
    let kptr = kern.as_ptr();

    for y in y_start..y_end {
        let srow = &src[y * src_stride + x0..y * src_stride + x0 + sub_w];
        let mut any_nz = false;
        let mut sx = 0usize;
        while sx + 8 <= sub_w {
            let w8 = u64::from_ne_bytes([
                srow[sx],
                srow[sx + 1],
                srow[sx + 2],
                srow[sx + 3],
                srow[sx + 4],
                srow[sx + 5],
                srow[sx + 6],
                srow[sx + 7],
            ]);
            if w8 != 0 {
                any_nz = true;
                break;
            }
            sx += 8;
        }
        if !any_nz {
            while sx < sub_w {
                if srow[sx] != 0 {
                    any_nz = true;
                    break;
                }
                sx += 1;
            }
        }
        if !any_nz {
            continue;
        }

        let mut running = 0u32;
        psum[0] = 0;
        for i in 0..rad {
            let v = srow[reflect_101(i as isize - rad as isize, sub_w)];
            row_buf[i] = v as f32;
            running += v as u32;
            psum[i + 1] = running;
        }
        for x in 0..sub_w {
            let v = srow[x];
            row_buf[rad + x] = v as f32;
            running += v as u32;
            psum[rad + x + 1] = running;
        }
        for i in 0..rad {
            let v = srow[reflect_101((sub_w + i) as isize, sub_w)];
            row_buf[rad + sub_w + i] = v as f32;
            running += v as u32;
            psum[rad + sub_w + i + 1] = running;
        }

        let local_y = y - y_start;
        let drow = &mut out_slice[local_y * sub_w..(local_y + 1) * sub_w];
        let rptr = row_buf.as_ptr();
        let mut x = 0usize;
        while x + 16 <= sub_w {
            if psum[x + 16 + 2 * rad] == psum[x] {
                x += 16;
                continue;
            }
            let base = x + rad;
            let mut acc = [0.0f32; 16];
            unsafe {
                for i in 0..16 {
                    acc[i] = *rptr.add(base + i) * kc;
                }
                for d in 1..=rad {
                    let kd = *kptr.add(rad - d);
                    let lp = rptr.add(base - d);
                    let rp = rptr.add(base + d);
                    for i in 0..16 {
                        acc[i] = (*lp.add(i) + *rp.add(i)).mul_add(kd, acc[i]);
                    }
                }
            }
            drow[x..x + 16].copy_from_slice(&acc);
            x += 16;
        }
        while x < sub_w {
            if psum[x + 1 + 2 * rad] == psum[x] {
                x += 1;
                continue;
            }
            let base = x + rad;
            let mut acc = row_buf[base] * kc;
            for d in 1..=rad {
                acc = (row_buf[base - d] + row_buf[base + d]).mul_add(kern[rad - d], acc);
            }
            drow[x] = acc;
            x += 1;
        }
    }
}

/// Horizontal 1D Gaussian blur on binary `u8` (0/1) input producing `f32`,
/// matching `cv2.GaussianBlur(src.astype(float32), (kw, 1), sigma)` with BORDER_REFLECT_101.
/// Exploits row/block sparsity of binary staff masks + 16-wide AVX2 FMA + optional multi-threading.
pub fn gaussian_blur_x_u8_to_f32(
    src: &[u8],
    src_stride: usize,
    x0: usize,
    sub_w: usize,
    h: usize,
    kw: usize,
    sigma: f64,
) -> Vec<f32> {
    assert!(src.len() >= h * src_stride && x0 + sub_w <= src_stride);
    let kern_f64 = gaussian_kernel_1d(kw, sigma);
    let kern: Vec<f32> = kern_f64.iter().map(|&v| v as f32).collect();
    let mut out = vec![0.0f32; sub_w * h];
    let nt = num_threads();

    if nt > 1 && h >= 128 && sub_w * h >= 250_000 {
        let rows_per = (h + nt - 1) / nt;
        std::thread::scope(|s| {
            let mut rest = out.as_mut_slice();
            let mut y0 = 0usize;
            while y0 < h {
                let y1 = (y0 + rows_per).min(h);
                let chunk_len = (y1 - y0) * sub_w;
                let (chunk, next) = rest.split_at_mut(chunk_len);
                rest = next;
                let kern_ref = &kern;
                s.spawn(move || {
                    gaussian_blur_x_u8_to_f32_rows(src, src_stride, x0, sub_w, y0, y1, kern_ref, chunk);
                });
                y0 = y1;
            }
        });
    } else {
        gaussian_blur_x_u8_to_f32_rows(src, src_stride, x0, sub_w, 0, h, &kern, &mut out);
    }
    out
}

/// Vertical 1D Gaussian blur on 1D `f64` strip (`len`) with BORDER_REFLECT_101.
pub fn gaussian_blur_1d_f64(src: &[f64], ksize: usize, sigma: f64) -> Vec<f64> {
    let n = src.len();
    let kern = gaussian_kernel_1d(ksize, sigma);
    let rad = kern.len() / 2;
    let mut padded = vec![0.0f64; n + 2 * rad];
    for i in 0..rad {
        padded[i] = src[reflect_101(i as isize - rad as isize, n)];
    }
    padded[rad..rad + n].copy_from_slice(src);
    for i in 0..rad {
        padded[rad + n + i] = src[reflect_101((n + i) as isize, n)];
    }
    let mut out = vec![0.0f64; n];
    for i in 0..n {
        let mut acc = padded[i + rad] * kern[rad];
        for d in 1..=rad {
            acc += (padded[i + rad - d] + padded[i + rad + d]) * kern[rad - d];
        }
        out[i] = acc;
    }
    out
}

/// Vertical 1D Gaussian blur on 1D `f32` vector with BORDER_REFLECT_101.
pub fn gaussian_blur_1d_f32(src: &[f32], ksize: usize, sigma: f64) -> Vec<f32> {
    let tmp: Vec<f64> = src.iter().map(|&v| v as f64).collect();
    gaussian_blur_1d_f64(&tmp, ksize, sigma)
        .into_iter()
        .map(|v| v as f32)
        .collect()
}

fn convolve_y_sym_relu_f32_rows(
    src: &[f32],
    w: usize,
    h: usize,
    y_start: usize,
    y_end: usize,
    kc: f32,
    taps: &[(usize, f32)],
    row_nz: &[bool],
    out_slice: &mut [f32],
) {
    const X_TILE: usize = 64;
    let sptr = src.as_ptr();
    let dptr = out_slice.as_mut_ptr();
    let mut pair_taps: Vec<(usize, usize, f32)> = Vec::with_capacity(taps.len());
    let mut single_taps: Vec<(usize, f32)> = Vec::with_capacity(taps.len());

    for x0 in (0..w).step_by(X_TILE) {
        let x1 = (x0 + X_TILE).min(w);
        let tw = x1 - x0;
        let tw16 = tw & !15;
        for y in y_start..y_end {
            pair_taps.clear();
            single_taps.clear();
            let c_nz = row_nz[y];
            for &(d, kd) in taps {
                let y_up = reflect_101(y as isize - d as isize, h);
                let y_dn = reflect_101(y as isize + d as isize, h);
                match (row_nz[y_up], row_nz[y_dn]) {
                    (true, true) => pair_taps.push((y_up * w + x0, y_dn * w + x0, kd)),
                    (true, false) => single_taps.push((y_up * w + x0, kd)),
                    (false, true) => single_taps.push((y_dn * w + x0, kd)),
                    (false, false) => {}
                }
            }
            if !c_nz && pair_taps.is_empty() && single_taps.is_empty() {
                continue;
            }
            let c_off = y * w + x0;
            let d_off = (y - y_start) * w + x0;

            let mut bx = 0usize;
            while bx < tw16 {
                let mut acc = [0.0f32; 16];
                unsafe {
                    if c_nz {
                        let sc = sptr.add(c_off + bx);
                        for i in 0..16 {
                            acc[i] = *sc.add(i) * kc;
                        }
                    }
                    for &(up_off, dn_off, kd) in &pair_taps {
                        let su = sptr.add(up_off + bx);
                        let sd = sptr.add(dn_off + bx);
                        for i in 0..16 {
                            acc[i] = (*su.add(i) + *sd.add(i)).mul_add(kd, acc[i]);
                        }
                    }
                    for &(t_off, kd) in &single_taps {
                        let st = sptr.add(t_off + bx);
                        for i in 0..16 {
                            acc[i] = (*st.add(i)).mul_add(kd, acc[i]);
                        }
                    }
                    let dp = dptr.add(d_off + bx);
                    for i in 0..16 {
                        *dp.add(i) = if acc[i] > 0.0 { acc[i] } else { 0.0 };
                    }
                }
                bx += 16;
            }
            while bx < tw {
                unsafe {
                    let mut acc = if c_nz { *sptr.add(c_off + bx) * kc } else { 0.0 };
                    for &(up_off, dn_off, kd) in &pair_taps {
                        acc = (*sptr.add(up_off + bx) + *sptr.add(dn_off + bx)).mul_add(kd, acc);
                    }
                    for &(t_off, kd) in &single_taps {
                        acc = (*sptr.add(t_off + bx)).mul_add(kd, acc);
                    }
                    *dptr.add(d_off + bx) = if acc > 0.0 { acc } else { 0.0 };
                }
                bx += 1;
            }
        }
    }
}

/// Even-symmetric vertical 1D convolution clamped to >= 0.0, L1-tiled, 16-wide AVX2 FMA,
/// exact row-sparsity skipping, and optional multi-threading.
/// `comb` has odd length `2 * rad + 1` with `comb[rad - d] == comb[rad + d]`.
pub fn convolve_y_sym_relu_f32(src: &[f32], w: usize, h: usize, comb: &[f32]) -> Vec<f32> {
    assert!(src.len() >= w * h);
    let rad = comb.len() / 2;
    let mut out = vec![0.0f32; w * h];
    let kc = comb[rad];

    let mut row_nz = vec![false; h];
    for y in 0..h {
        let row = &src[y * w..(y + 1) * w];
        row_nz[y] = row.iter().any(|&v| v != 0.0);
    }

    let mut taps: Vec<(usize, f32)> = Vec::with_capacity(rad);
    for d in 1..=rad {
        let kd = comb[rad - d];
        if kd != 0.0 {
            taps.push((d, kd));
        }
    }

    let nt = num_threads();
    if nt > 1 && h >= 128 && w * h >= 250_000 {
        let rows_per = (h + nt - 1) / nt;
        std::thread::scope(|s| {
            let mut rest = out.as_mut_slice();
            let mut y0 = 0usize;
            while y0 < h {
                let y1 = (y0 + rows_per).min(h);
                let chunk_len = (y1 - y0) * w;
                let (chunk, next) = rest.split_at_mut(chunk_len);
                rest = next;
                let taps_ref = &taps;
                let nz_ref = &row_nz;
                s.spawn(move || {
                    convolve_y_sym_relu_f32_rows(src, w, h, y0, y1, kc, taps_ref, nz_ref, chunk);
                });
                y0 = y1;
            }
        });
    } else {
        convolve_y_sym_relu_f32_rows(src, w, h, 0, h, kc, &taps, &row_nz, &mut out);
    }
    out
}

#[derive(Clone, Copy, Debug)]
pub struct CcStat {
    pub x: usize,
    pub y: usize,
    pub w: usize,
    pub h: usize,
    #[allow(dead_code)]
    pub area: usize,
}

/// Exact 8-connectivity connected components with bounding-box stats,
/// matching `cv2.connectedComponentsWithStats(mask, connectivity=8)`.
/// Label 0 is background; labels 1..num_labels are foreground components.
pub fn connected_components_8(mask: &[u8], w: usize, h: usize) -> (Vec<u32>, Vec<CcStat>) {
    let mut labels = vec![0u32; w * h];
    let mut parent: Vec<u32> = vec![0];

    #[inline]
    fn find(parent: &mut [u32], mut x: u32) -> u32 {
        while parent[x as usize] != x {
            let gp = parent[parent[x as usize] as usize];
            parent[x as usize] = gp;
            x = gp;
        }
        x
    }

    #[inline]
    fn union(parent: &mut [u32], a: u32, b: u32) -> u32 {
        let ra = find(parent, a);
        let rb = find(parent, b);
        if ra == rb {
            ra
        } else if ra < rb {
            parent[rb as usize] = ra;
            ra
        } else {
            parent[ra as usize] = rb;
            rb
        }
    }

    for y in 0..h {
        let row_off = y * w;
        let mrow = &mask[row_off..row_off + w];
        let mut x = 0usize;
        while x < w {
            while x + 8 <= w {
                let w8 = u64::from_ne_bytes([
                    mrow[x],
                    mrow[x + 1],
                    mrow[x + 2],
                    mrow[x + 3],
                    mrow[x + 4],
                    mrow[x + 5],
                    mrow[x + 6],
                    mrow[x + 7],
                ]);
                if w8 == 0 {
                    x += 8;
                } else {
                    break;
                }
            }
            if x >= w {
                break;
            }
            if mrow[x] == 0 {
                x += 1;
                continue;
            }
            let mut best = 0u32;
            // Check 4 already-visited 8-neighbors: (x-1,y), (x-1,y-1), (x,y-1), (x+1,y-1)
            if x > 0 {
                let l = labels[row_off + x - 1];
                if l != 0 {
                    best = l;
                }
            }
            if y > 0 {
                let prev = row_off - w;
                if x > 0 {
                    let l = labels[prev + x - 1];
                    if l != 0 {
                        best = if best == 0 { l } else { union(&mut parent, best, l) };
                    }
                }
                let l = labels[prev + x];
                if l != 0 {
                    best = if best == 0 { l } else { union(&mut parent, best, l) };
                }
                if x + 1 < w {
                    let l = labels[prev + x + 1];
                    if l != 0 {
                        best = if best == 0 { l } else { union(&mut parent, best, l) };
                    }
                }
            }
            if best == 0 {
                best = parent.len() as u32;
                parent.push(best);
            }
            labels[row_off + x] = best;
            x += 1;
        }
    }

    // Flatten roots and assign compact IDs 1..K
    let mut remap = vec![0u32; parent.len()];
    let mut next_id = 1u32;
    for i in 1..parent.len() {
        let r = find(&mut parent, i as u32) as usize;
        if remap[r] == 0 {
            remap[r] = next_id;
            next_id += 1;
        }
        remap[i] = remap[r];
    }

    let num_labels = next_id as usize;
    let mut min_x = vec![usize::MAX; num_labels];
    let mut min_y = vec![usize::MAX; num_labels];
    let mut max_x = vec![0usize; num_labels];
    let mut max_y = vec![0usize; num_labels];
    let mut area = vec![0usize; num_labels];

    for y in 0..h {
        let row_off = y * w;
        for x in 0..w {
            let l = labels[row_off + x] as usize;
            if l == 0 {
                continue;
            }
            let nl = remap[l];
            labels[row_off + x] = nl;
            let idx = nl as usize;
            if x < min_x[idx] {
                min_x[idx] = x;
            }
            if x > max_x[idx] {
                max_x[idx] = x;
            }
            if y < min_y[idx] {
                min_y[idx] = y;
            }
            if y > max_y[idx] {
                max_y[idx] = y;
            }
            area[idx] += 1;
        }
    }

    let mut stats = Vec::with_capacity(num_labels);
    stats.push(CcStat {
        x: 0,
        y: 0,
        w,
        h,
        area: w * h - area.iter().skip(1).sum::<usize>(),
    });
    for i in 1..num_labels {
        stats.push(CcStat {
            x: min_x[i],
            y: min_y[i],
            w: max_x[i] - min_x[i] + 1,
            h: max_y[i] - min_y[i] + 1,
            area: area[i],
        });
    }
    (labels, stats)
}

/// Precomputed 64-phase Q12 (`sum = 4096`) OpenCV Catmull-Rom (`a = -0.75`) cubic weight table.
const CUBIC_TAB_Q12: [[i32; 4]; 64] = {
    let mut tab = [[0i32; 4]; 64];
    let mut p = 0usize;
    while p < 64 {
        let t = (p as f64) / 64.0;
        let a = -0.75_f64;
        let t1 = t + 1.0;
        let u = 1.0 - t;
        let w0 = ((a * t1 - 5.0 * a) * t1 + 8.0 * a) * t1 - 4.0 * a;
        let w1 = ((a + 2.0) * t - (a + 3.0)) * t * t + 1.0;
        let w2 = ((a + 2.0) * u - (a + 3.0)) * u * u + 1.0;
        let s0 = w0 * 4096.0;
        let s1 = w1 * 4096.0;
        let s2 = w2 * 4096.0;
        let i0 = if s0 >= 0.0 { (s0 + 0.5) as i32 } else { (s0 - 0.5) as i32 };
        let i1 = if s1 >= 0.0 { (s1 + 0.5) as i32 } else { (s1 - 0.5) as i32 };
        let i2 = if s2 >= 0.0 { (s2 + 0.5) as i32 } else { (s2 - 0.5) as i32 };
        let i3 = 4096 - i0 - i1 - i2;
        tab[p] = [i0, i1, i2, i3];
        p += 1;
    }
    tab
};

#[inline(always)]
unsafe fn load_u32_le_unchecked(ptr: *const u8, off: usize) -> u32 {
    u32::from_le(ptr.add(off).cast::<u32>().read_unaligned())
}

#[inline(always)]
unsafe fn load_u128_unchecked(ptr: *const u8, off: usize) -> u128 {
    ptr.add(off).cast::<u128>().read_unaligned()
}

/// Partition `0..w` into `(x_start, x_end)` intervals for each cell `c in 0..(gw - 1)`.
pub fn build_grid_x_spans(w: usize, gw: usize) -> Vec<(usize, usize)> {
    let sx_g = (gw - 1) as f32 / (w.saturating_sub(1).max(1) as f32);
    let mut spans = vec![(w, w); gw - 1];
    let mut cur_c = 0usize;
    spans[0].0 = 0;
    for x in 0..w {
        let c = (((x as f32) * sx_g) as usize).min(gw - 2);
        if c != cur_c {
            spans[cur_c].1 = x;
            for mid in (cur_c + 1)..c {
                spans[mid] = (x, x);
            }
            spans[c].0 = x;
            cur_c = c;
        }
    }
    spans[cur_c].1 = w;
    for mid in (cur_c + 1)..(gw - 1) {
        spans[mid] = (w, w);
    }
    spans
}

/// Ultra-fast Q14 fixed-point single-channel bicubic sampling (`sx_q14 = round(sx * 16384)`).
/// Exact 4x4 uniform white/black fast-path + Q12 integer Catmull-Rom LUT (zero bounds checks!).
///
/// # Safety
/// Caller must ensure `ptr` points to at least `w * h` readable bytes.
#[inline(always)]
pub unsafe fn sample_cubic_gray_q14_ptr(
    ptr: *const u8,
    w: usize,
    h: usize,
    sx_q14: i32,
    sy_q14: i32,
    border: u8,
) -> u8 {
    let sxs = sx_q14 + 128;
    let sys = sy_q14 + 128;
    let ix = sxs >> 14;
    let iy = sys >> 14;
    let wi = w as i32;
    let hi = h as i32;

    if ix >= 1 && ix + 2 < wi && iy >= 1 && iy + 2 < hi {
        let off0 = ((iy - 1) as usize) * w + ((ix - 1) as usize);
        let r0 = load_u32_le_unchecked(ptr, off0);
        let r1 = load_u32_le_unchecked(ptr, off0 + w);
        let r2 = load_u32_le_unchecked(ptr, off0 + 2 * w);
        let r3 = load_u32_le_unchecked(ptr, off0 + 3 * w);
        // Mathematically exact fast-path: Catmull-Rom weights sum to 1.0 identically!
        if (r0 & r1 & r2 & r3) == 0xFFFF_FFFF {
            return 255;
        }
        if (r0 | r1 | r2 | r3) == 0 {
            return 0;
        }
        let wx = *CUBIC_TAB_Q12.get_unchecked(((sxs >> 8) & 63) as usize);
        let wy = *CUBIC_TAB_Q12.get_unchecked(((sys >> 8) & 63) as usize);
        let rv0 = ((r0 & 0xFF) as i32 * wx[0]
            + ((r0 >> 8) & 0xFF) as i32 * wx[1]
            + ((r0 >> 16) & 0xFF) as i32 * wx[2]
            + (r0 >> 24) as i32 * wx[3]
            + 32)
            >> 6;
        let rv1 = ((r1 & 0xFF) as i32 * wx[0]
            + ((r1 >> 8) & 0xFF) as i32 * wx[1]
            + ((r1 >> 16) & 0xFF) as i32 * wx[2]
            + (r1 >> 24) as i32 * wx[3]
            + 32)
            >> 6;
        let rv2 = ((r2 & 0xFF) as i32 * wx[0]
            + ((r2 >> 8) & 0xFF) as i32 * wx[1]
            + ((r2 >> 16) & 0xFF) as i32 * wx[2]
            + (r2 >> 24) as i32 * wx[3]
            + 32)
            >> 6;
        let rv3 = ((r3 & 0xFF) as i32 * wx[0]
            + ((r3 >> 8) & 0xFF) as i32 * wx[1]
            + ((r3 >> 16) & 0xFF) as i32 * wx[2]
            + (r3 >> 24) as i32 * wx[3]
            + 32)
            >> 6;
        let acc = rv0 * wy[0] + rv1 * wy[1] + rv2 * wy[2] + rv3 * wy[3];
        return ((acc + (1 << 17)) >> 18).clamp(0, 255) as u8;
    }

    if ix < -2 || iy < -2 || ix > wi + 1 || iy > hi + 1 {
        return border;
    }
    let wx = *CUBIC_TAB_Q12.get_unchecked(((sxs >> 8) & 63) as usize);
    let wy = *CUBIC_TAB_Q12.get_unchecked(((sys >> 8) & 63) as usize);
    let b = border as i32;
    let mut acc = 0i32;
    for j in 0..4i32 {
        let yy = iy - 1 + j;
        let rv = if yy < 0 || yy >= hi {
            b << 6
        } else {
            let row_off = (yy as usize) * w;
            let mut s = 32i32;
            for i in 0..4i32 {
                let xx = ix - 1 + i;
                let v = if xx < 0 || xx >= wi {
                    b
                } else {
                    *ptr.add(row_off + xx as usize) as i32
                };
                s += v * wx[i as usize];
            }
            s >> 6
        };
        acc += rv * wy[j as usize];
    }
    ((acc + (1 << 17)) >> 18).clamp(0, 255) as u8
}

/// Remap a linear span `xa..xb` of 1-bit grayscale pixels (`dst_bin[x] = 1 if >= 128 else 0`)
/// using 12-pixel `u128` uniform-white/black fast-skipping + zero-bounds-check Q12 bicubic!
#[inline]
pub fn remap_span_gray_to_bin_q14(
    src: &[u8],
    w: usize,
    h: usize,
    dst_bin: &mut [u8],
    xa: usize,
    xb: usize,
    mut sxi: i32,
    mut syi: i32,
    dsxi: i32,
    dsyi: i32,
) {
    assert!(src.len() >= w * h && dst_bin.len() >= xb);
    let ptr = src.as_ptr();
    let dptr = dst_bin.as_mut_ptr();
    let wi = w as i32;
    let hi = h as i32;
    let mut x = xa;

    unsafe {
        while x + 12 <= xb {
            let ix0 = (sxi + 128) >> 14;
            let iy0 = (syi + 128) >> 14;
            let ix1 = (sxi + 11 * dsxi + 128) >> 14;
            let iy1 = (syi + 11 * dsyi + 128) >> 14;
            if iy0 == iy1
                && ix1 >= ix0
                && (ix1 - ix0) <= 12
                && ix0 >= 1
                && ix0 + 15 <= wi
                && iy0 >= 1
                && iy0 + 2 < hi
            {
                let base = ((iy0 - 1) as usize) * w + ((ix0 - 1) as usize);
                let v0 = load_u128_unchecked(ptr, base);
                let v1 = load_u128_unchecked(ptr, base + w);
                let v2 = load_u128_unchecked(ptr, base + 2 * w);
                let v3 = load_u128_unchecked(ptr, base + 3 * w);
                if (v0 & v1 & v2 & v3) == u128::MAX {
                    std::ptr::write_bytes(dptr.add(x), 1u8, 12);
                    x += 12;
                    sxi += 12 * dsxi;
                    syi += 12 * dsyi;
                    continue;
                }
                if (v0 | v1 | v2 | v3) == 0 {
                    std::ptr::write_bytes(dptr.add(x), 0u8, 12);
                    x += 12;
                    sxi += 12 * dsxi;
                    syi += 12 * dsyi;
                    continue;
                }
            }
            for k in 0..12 {
                let v = sample_cubic_gray_q14_ptr(ptr, w, h, sxi, syi, 255);
                *dptr.add(x + k) = if v >= 128 { 1 } else { 0 };
                sxi += dsxi;
                syi += dsyi;
            }
            x += 12;
        }
        while x < xb {
            let v = sample_cubic_gray_q14_ptr(ptr, w, h, sxi, syi, 255);
            *dptr.add(x) = if v >= 128 { 1 } else { 0 };
            sxi += dsxi;
            syi += dsyi;
            x += 1;
        }
    }
}

/// Remap a linear span `xa..xb` of 8-bit grayscale pixels using 12-pixel `u128` uniform fast-path
/// + zero-bounds-check Q12 bicubic!
#[inline]
pub fn remap_span_gray_u8_q14(
    src: &[u8],
    w: usize,
    h: usize,
    dst: &mut [u8],
    xa: usize,
    xb: usize,
    mut sxi: i32,
    mut syi: i32,
    dsxi: i32,
    dsyi: i32,
    border: u8,
) {
    assert!(src.len() >= w * h && dst.len() >= xb);
    let ptr = src.as_ptr();
    let dptr = dst.as_mut_ptr();
    let wi = w as i32;
    let hi = h as i32;
    let mut x = xa;

    unsafe {
        while x + 12 <= xb {
            let ix0 = (sxi + 128) >> 14;
            let iy0 = (syi + 128) >> 14;
            let ix1 = (sxi + 11 * dsxi + 128) >> 14;
            let iy1 = (syi + 11 * dsyi + 128) >> 14;
            if iy0 == iy1
                && ix1 >= ix0
                && (ix1 - ix0) <= 12
                && ix0 >= 1
                && ix0 + 15 <= wi
                && iy0 >= 1
                && iy0 + 2 < hi
            {
                let base = ((iy0 - 1) as usize) * w + ((ix0 - 1) as usize);
                let v0 = load_u128_unchecked(ptr, base);
                let v1 = load_u128_unchecked(ptr, base + w);
                let v2 = load_u128_unchecked(ptr, base + 2 * w);
                let v3 = load_u128_unchecked(ptr, base + 3 * w);
                if (v0 & v1 & v2 & v3) == u128::MAX {
                    std::ptr::write_bytes(dptr.add(x), 255u8, 12);
                    x += 12;
                    sxi += 12 * dsxi;
                    syi += 12 * dsyi;
                    continue;
                }
                if (v0 | v1 | v2 | v3) == 0 {
                    std::ptr::write_bytes(dptr.add(x), 0u8, 12);
                    x += 12;
                    sxi += 12 * dsxi;
                    syi += 12 * dsyi;
                    continue;
                }
            }
            for k in 0..12 {
                *dptr.add(x + k) = sample_cubic_gray_q14_ptr(ptr, w, h, sxi, syi, border);
                sxi += dsxi;
                syi += dsyi;
            }
            x += 12;
        }
        while x < xb {
            *dptr.add(x) = sample_cubic_gray_q14_ptr(ptr, w, h, sxi, syi, border);
            sxi += dsxi;
            syi += dsyi;
            x += 1;
        }
    }
}

/// Ultra-fast Q14 fixed-point 3-channel RGB bicubic sampling.
#[inline(always)]
pub fn sample_cubic_rgb_q14(
    src: &[u8],
    w: usize,
    h: usize,
    sx_q14: i32,
    sy_q14: i32,
    border: [u8; 3],
) -> [u8; 3] {
    let sxs = sx_q14 + 128;
    let sys = sy_q14 + 128;
    let ix = sxs >> 14;
    let iy = sys >> 14;
    let wi = w as i32;
    let hi = h as i32;

    if ix >= 1 && ix + 2 < wi && iy >= 1 && iy + 2 < hi {
        let wx = CUBIC_TAB_Q12[((sxs >> 8) & 63) as usize];
        let wy = CUBIC_TAB_Q12[((sys >> 8) & 63) as usize];
        let x0 = (ix - 1) as usize;
        let y0 = (iy - 1) as usize;
        let mut acc = [0i32; 3];
        for j in 0..4 {
            let off = ((y0 + j) * w + x0) * 3;
            let wj = wy[j];
            for c in 0..3 {
                let rv = (src[off + c] as i32 * wx[0]
                    + src[off + 3 + c] as i32 * wx[1]
                    + src[off + 6 + c] as i32 * wx[2]
                    + src[off + 9 + c] as i32 * wx[3]
                    + 32)
                    >> 6;
                acc[c] += rv * wj;
            }
        }
        return [
            ((acc[0] + (1 << 17)) >> 18).clamp(0, 255) as u8,
            ((acc[1] + (1 << 17)) >> 18).clamp(0, 255) as u8,
            ((acc[2] + (1 << 17)) >> 18).clamp(0, 255) as u8,
        ];
    }

    if ix < -2 || iy < -2 || ix > wi + 1 || iy > hi + 1 {
        return border;
    }
    let wx = CUBIC_TAB_Q12[((sxs >> 8) & 63) as usize];
    let wy = CUBIC_TAB_Q12[((sys >> 8) & 63) as usize];
    let mut acc = [0i32; 3];
    for j in 0..4i32 {
        let yy = iy - 1 + j;
        let wj = wy[j as usize];
        if yy < 0 || yy >= hi {
            for c in 0..3 {
                acc[c] += ((border[c] as i32) << 6) * wj;
            }
        } else {
            let row_off = (yy as usize) * w;
            let mut rv = [32i32; 3];
            for i in 0..4i32 {
                let xx = ix - 1 + i;
                let wxi = wx[i as usize];
                if xx < 0 || xx >= wi {
                    for c in 0..3 {
                        rv[c] += (border[c] as i32) * wxi;
                    }
                } else {
                    let p = (row_off + xx as usize) * 3;
                    for c in 0..3 {
                        rv[c] += (src[p + c] as i32) * wxi;
                    }
                }
            }
            for c in 0..3 {
                acc[c] += (rv[c] >> 6) * wj;
            }
        }
    }
    [
        ((acc[0] + (1 << 17)) >> 18).clamp(0, 255) as u8,
        ((acc[1] + (1 << 17)) >> 18).clamp(0, 255) as u8,
        ((acc[2] + (1 << 17)) >> 18).clamp(0, 255) as u8,
    ]
}

/// Bilinear lookup into a `(grid_h, grid_w)` `f32` displacement grid at normalized coords `(gx, gy)`.
#[inline(always)]
pub fn sample_grid_bilinear(grid: &[f32], gw: usize, gh: usize, gx: f32, gy: f32) -> f32 {
    let x = gx.clamp(0.0, (gw - 1) as f32);
    let y = gy.clamp(0.0, (gh - 1) as f32);
    let ix0 = (x.floor() as usize).min(gw - 2);
    let iy0 = (y.floor() as usize).min(gh - 2);
    let fx = x - ix0 as f32;
    let fy = y - iy0 as f32;
    let r0 = iy0 * gw + ix0;
    let r1 = r0 + gw;
    let v0 = grid[r0] + (grid[r0 + 1] - grid[r0]) * fx;
    let v1 = grid[r1] + (grid[r1 + 1] - grid[r1]) * fx;
    v0 + (v1 - v0) * fy
}

/// Fast streaming bicubic remap of a grayscale image using cell-linear Q14 stepping.
pub fn remap_gray_from_grid(
    src: &[u8],
    w: usize,
    h: usize,
    dx_grid: &[f32],
    dy_grid: &[f32],
    gw: usize,
    gh: usize,
    border: u8,
) -> Vec<u8> {
    let mut out = vec![border; w * h];
    let sx_g = (gw - 1) as f32 / (w.saturating_sub(1).max(1) as f32);
    let sy_g = (gh - 1) as f32 / (h.saturating_sub(1).max(1) as f32);
    let wf = w as f32;
    let hf = h as f32;
    let spans = build_grid_x_spans(w, gw);

    let mut dx_row_g = vec![0.0f32; gw];
    let mut dy_row_g = vec![0.0f32; gw];

    for y in 0..h {
        let gy = (y as f32) * sy_g;
        let iy0 = (gy as usize).min(gh - 2);
        let fy = gy - iy0 as f32;
        let r0 = iy0 * gw;
        let r1 = r0 + gw;
        for c in 0..gw {
            dx_row_g[c] = (dx_grid[r0 + c] + (dx_grid[r1 + c] - dx_grid[r0 + c]) * fy) * wf;
            dy_row_g[c] = (dy_grid[r0 + c] + (dy_grid[r1 + c] - dy_grid[r0 + c]) * fy) * hf;
        }
        let yf = y as f32;
        let dst = &mut out[y * w..(y + 1) * w];
        for (c, &(xa, xb)) in spans.iter().enumerate() {
            if xa >= xb {
                continue;
            }
            let ddx = dx_row_g[c + 1] - dx_row_g[c];
            let ddy = dy_row_g[c + 1] - dy_row_g[c];
            let fx0 = (xa as f32) * sx_g - (c as f32);
            let sx0 = (xa as f32) + dx_row_g[c] + ddx * fx0;
            let sy0 = yf + dy_row_g[c] + ddy * fx0;
            let sxi = (sx0 * 16384.0).round() as i32;
            let syi = (sy0 * 16384.0).round() as i32;
            let dsxi = ((1.0 + ddx * sx_g) * 16384.0).round() as i32;
            let dsyi = ((ddy * sx_g) * 16384.0).round() as i32;
            remap_span_gray_u8_q14(src, w, h, dst, xa, xb, sxi, syi, dsxi, dsyi, border);
        }
    }
    out
}

/// Fast vertical-only linear remap for `gray_yrect` (used during barline tracing).
pub fn remap_gray_y_linear_from_grid(
    src: &[u8],
    w: usize,
    h: usize,
    dy_grid: &[f32],
    gw: usize,
    gh: usize,
    border: u8,
) -> Vec<u8> {
    let mut out = vec![border; w * h];
    let sx_g = (gw - 1) as f32 / (w.saturating_sub(1).max(1) as f32);
    let sy_g = (gh - 1) as f32 / (h.saturating_sub(1).max(1) as f32);
    let hf = h as f32;
    let spans = build_grid_x_spans(w, gw);
    let mut dy_row_g = vec![0.0f32; gw];
    let hi = h as i32;

    for y in 0..h {
        let gy = (y as f32) * sy_g;
        let iy0 = (gy as usize).min(gh - 2);
        let fy = gy - iy0 as f32;
        let r0 = iy0 * gw;
        let r1 = r0 + gw;
        for c in 0..gw {
            dy_row_g[c] = (dy_grid[r0 + c] + (dy_grid[r1 + c] - dy_grid[r0 + c]) * fy) * hf;
        }
        let yf = y as f32;
        let dst = &mut out[y * w..(y + 1) * w];
        for (c, &(xa, xb)) in spans.iter().enumerate() {
            if xa >= xb {
                continue;
            }
            let ddy = dy_row_g[c + 1] - dy_row_g[c];
            let fx0 = (xa as f32) * sx_g - (c as f32);
            let sy0 = yf + dy_row_g[c] + ddy * fx0;
            let mut syi = (sy0 * 16384.0).round() as i32;
            let dsyi = ((ddy * sx_g) * 16384.0).round() as i32;
            for x in xa..xb {
                let iy = syi >> 14;
                if iy >= 0 && iy + 1 < hi {
                    let frac = syi & 16383;
                    let v0 = src[(iy as usize) * w + x] as i32;
                    let v1 = src[((iy + 1) as usize) * w + x] as i32;
                    dst[x] = if v0 == v1 {
                        v0 as u8
                    } else {
                        ((v0 << 14) + (v1 - v0) * frac + 8192 >> 14) as u8
                    };
                } else if iy == -1 {
                    let frac = syi & 16383;
                    let v0 = border as i32;
                    let v1 = src[x] as i32;
                    dst[x] = ((v0 << 14) + (v1 - v0) * frac + 8192 >> 14) as u8;
                } else if iy == hi - 1 {
                    let frac = syi & 16383;
                    let v0 = src[((hi - 1) as usize) * w + x] as i32;
                    let v1 = border as i32;
                    dst[x] = ((v0 << 14) + (v1 - v0) * frac + 8192 >> 14) as u8;
                } else {
                    dst[x] = border;
                }
                syi += dsyi;
            }
        }
    }
    out
}
