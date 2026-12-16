//! Fixed-endpoint, zero-penalty, squared-Euclidean DTW.
//! Only two cost rows survive; each admissible cell stores a two-bit predecessor.
//! Window geometry and traceback ties match DTAIDistance window_type=0.
use std::mem::{align_of, size_of};
use std::panic::{catch_unwind, AssertUnwindSafe};

const INVALID: i32 = 1;
const ALLOCATION: i32 = 2;
const BUDGET: i32 = 3;
const UNREACHABLE: i32 = 4;
const OVERFLOW: i32 = 5;

#[derive(Clone, Copy)]
struct Band {
    start: usize,
    end: usize, // exclusive feature column
    offset: usize, // offset into packed cells
}

#[repr(C)]
#[derive(Default, Debug)]
pub struct Stats {
    pub path_len: usize,
    pub cells: usize,
    pub trace_bytes: usize,
    pub workspace_bytes: usize, // excludes borrowed inputs/caller-owned output
    pub objective_squared: f64,
}

fn filled<T: Clone>(length: usize, value: T) -> Result<Vec<T>, i32> {
    let mut values = Vec::new();
    values.try_reserve_exact(length).map_err(|_| ALLOCATION)?;
    values.resize(length, value);
    Ok(values)
}

fn layout(n: usize, m: usize, window: usize) -> Result<(Vec<Band>, usize), i32> {
    let window = if window == 0 { n.max(m) } else { window };
    let below = n.saturating_sub(m).checked_add(window - 1).ok_or(OVERFLOW)?;
    let above = m.saturating_sub(n).checked_add(window).ok_or(OVERFLOW)?;
    let mut bands = Vec::new();
    bands.try_reserve_exact(n).map_err(|_| ALLOCATION)?;
    let mut cells = 0usize;
    for i in 0..n {
        let start = i.saturating_sub(below);
        let end = i.saturating_add(above).min(m);
        bands.push(Band { start, end, offset: cells });
        cells = cells.checked_add(end.saturating_sub(start)).ok_or(OVERFLOW)?;
    }
    Ok((bands, cells))
}

#[inline]
fn put_direction(trace: &mut [u8], cell: usize, direction: u8) {
    // Each cell is visited once, and the zero-initialized field is still empty.
    trace[cell >> 2] |= direction << ((cell & 3) * 2);
}

#[inline]
fn direction(trace: &[u8], cell: usize) -> u8 {
    (trace[cell >> 2] >> ((cell & 3) * 2)) & 3
}

#[inline]
fn predecessor(diagonal: f64, left: f64, up: f64) -> (f64, u8) {
    let mut best = diagonal;
    let mut dir = 0;
    if left < best { best = left; dir = 1; }
    if up < best { best = up; dir = 2; }
    // The C traceback compares sqrt(accumulated_cost), which can collapse
    // adjacent floating-point costs to a tie. Only nearby costs need sqrt.
    // Four relative epsilons conservatively cover that rounding interval.
    let margin = 4.0 * f64::EPSILON * best;
    if dir != 0 && diagonal.is_finite() && diagonal - best <= margin
        && diagonal.sqrt() == best.sqrt() {
        dir = 0;
    } else if dir == 2 && left.is_finite() && left - best <= margin
        && left.sqrt() == best.sqrt() {
        dir = 1;
    }
    (best, dir)
}

fn align(a: &[f64], n: usize, b: &[f64], m: usize, dims: usize,
         window: usize, budget: usize, output: &mut [usize]) -> Result<Stats, i32> {
    if n == 0 || m == 0 || dims == 0 || a.len() != n.checked_mul(dims).ok_or(OVERFLOW)?
        || b.len() != m.checked_mul(dims).ok_or(OVERFLOW)?
        || output.len() < n.checked_add(m).and_then(|v| v.checked_mul(2)).ok_or(OVERFLOW)?
        || a.iter().chain(b).any(|v| !v.is_finite()) {
        return Err(INVALID);
    }
    let row_len = m.checked_add(1).ok_or(OVERFLOW)?;
    let metadata_bytes = n.checked_mul(size_of::<Band>()).ok_or(OVERFLOW)?;
    if budget != 0 && metadata_bytes > budget { return Err(BUDGET); }
    let (bands, cells) = layout(n, m, window)?;
    let trace_bytes = cells.checked_add(3).ok_or(OVERFLOW)? / 4;
    let workspace_bytes = row_len.checked_mul(2 * size_of::<f64>())
        .and_then(|v| v.checked_add(metadata_bytes))
        .and_then(|v| v.checked_add(trace_bytes)).ok_or(OVERFLOW)?;
    if budget != 0 && workspace_bytes > budget { return Err(BUDGET); }
    let mut trace = filled(trace_bytes, 0u8)?;
    let mut prev = filled(row_len, f64::INFINITY)?;
    let mut curr = filled(row_len, f64::INFINITY)?;
    prev[0] = 0.0;
    // Inclusive active columns in the preceding DP row, including origin.
    let mut prev_start = 0;
    let mut prev_end = 0;
    for (i, band) in bands.iter().enumerate() {
        let arow = &a[i * dims..(i + 1) * dims];
        let mut left = f64::INFINITY;
        for j in band.start..band.end {
            let diagonal = if j >= prev_start && j <= prev_end { prev[j] } else { f64::INFINITY };
            let up = if j + 1 >= prev_start && j + 1 <= prev_end { prev[j + 1] } else { f64::INFINITY };
            let (best, dir) = predecessor(diagonal, left, up);
            let brow = &b[j * dims..(j + 1) * dims];
            let mut local = 0.0;
            for k in 0..dims {
                let delta = arow[k] - brow[k];
                local += delta * delta;
            }
            let cost = local + best;
            curr[j + 1] = cost;
            left = cost;
            put_direction(&mut trace, band.offset + j - band.start, if cost.is_finite() { dir } else { 3 });
        }
        prev_start = band.start + 1;
        prev_end = band.end;
        std::mem::swap(&mut prev, &mut curr);
    }
    let objective_squared = prev[m];
    if !objective_squared.is_finite() { return Err(UNREACHABLE); }
    let (mut i, mut j, mut length) = (n - 1, m - 1, 0usize);
    loop {
        output[2 * length] = i;
        output[2 * length + 1] = j;
        length += 1;
        if i == 0 && j == 0 { break; }
        let band = bands[i];
        if j < band.start || j >= band.end { return Err(UNREACHABLE); }
        match direction(&trace, band.offset + j - band.start) {
            0 if i > 0 && j > 0 => { i -= 1; j -= 1; }
            1 if j > 0 => { j -= 1; }
            2 if i > 0 => { i -= 1; }
            _ => return Err(UNREACHABLE),
        }
    }
    for k in 0..length / 2 {
        output.swap(2 * k, 2 * (length - 1 - k));
        output.swap(2 * k + 1, 2 * (length - 1 - k) + 1);
    }
    Ok(Stats { path_len: length, cells, trace_bytes, workspace_bytes, objective_squared })
}

#[inline]
fn sq_dist_f32_scalar(a: &[f32], b: &[f32]) -> f32 {
    let mut s0 = 0.0f32;
    let mut s1 = 0.0f32;
    let mut s2 = 0.0f32;
    let mut s3 = 0.0f32;
    let n = a.len();
    let chunks = n / 4;
    for c in 0..chunks {
        let k = c * 4;
        let d0 = a[k] - b[k];
        let d1 = a[k + 1] - b[k + 1];
        let d2 = a[k + 2] - b[k + 2];
        let d3 = a[k + 3] - b[k + 3];
        s0 += d0 * d0;
        s1 += d1 * d1;
        s2 += d2 * d2;
        s3 += d3 * d3;
    }
    let mut sum = (s0 + s1) + (s2 + s3);
    for k in (chunks * 4)..n {
        let d = a[k] - b[k];
        sum += d * d;
    }
    sum
}

#[cfg(any(target_arch = "x86", target_arch = "x86_64"))]
#[target_feature(enable = "avx2,fma")]
unsafe fn sq_dist_f32_avx2(a: &[f32], b: &[f32]) -> f32 {
    #[cfg(target_arch = "x86")]
    use std::arch::x86::*;
    #[cfg(target_arch = "x86_64")]
    use std::arch::x86_64::*;

    let n = a.len();
    let ap = a.as_ptr();
    let bp = b.as_ptr();
    let mut acc0 = _mm256_setzero_ps();
    let mut acc1 = _mm256_setzero_ps();
    let mut acc2 = _mm256_setzero_ps();
    let mut acc3 = _mm256_setzero_ps();
    let mut k = 0usize;
    while k + 32 <= n {
        let d0 = _mm256_sub_ps(_mm256_loadu_ps(ap.add(k)), _mm256_loadu_ps(bp.add(k)));
        let d1 = _mm256_sub_ps(_mm256_loadu_ps(ap.add(k + 8)), _mm256_loadu_ps(bp.add(k + 8)));
        let d2 = _mm256_sub_ps(_mm256_loadu_ps(ap.add(k + 16)), _mm256_loadu_ps(bp.add(k + 16)));
        let d3 = _mm256_sub_ps(_mm256_loadu_ps(ap.add(k + 24)), _mm256_loadu_ps(bp.add(k + 24)));
        acc0 = _mm256_fmadd_ps(d0, d0, acc0);
        acc1 = _mm256_fmadd_ps(d1, d1, acc1);
        acc2 = _mm256_fmadd_ps(d2, d2, acc2);
        acc3 = _mm256_fmadd_ps(d3, d3, acc3);
        k += 32;
    }
    let mut acc = _mm256_add_ps(_mm256_add_ps(acc0, acc1), _mm256_add_ps(acc2, acc3));
    while k + 8 <= n {
        let d = _mm256_sub_ps(_mm256_loadu_ps(ap.add(k)), _mm256_loadu_ps(bp.add(k)));
        acc = _mm256_fmadd_ps(d, d, acc);
        k += 8;
    }
    let hi = _mm256_extractf128_ps(acc, 1);
    let lo = _mm256_castps256_ps128(acc);
    let s128 = _mm_add_ps(lo, hi);
    let shuf = _mm_movehdup_ps(s128);
    let s64 = _mm_add_ps(s128, shuf);
    let shuf2 = _mm_movehl_ps(shuf, s64);
    let mut sum = _mm_cvtss_f32(_mm_add_ss(s64, shuf2));
    while k < n {
        let d = *ap.add(k) - *bp.add(k);
        sum += d * d;
        k += 1;
    }
    sum
}

#[inline]
fn predecessor_fast(diagonal: f64, left: f64, up: f64) -> (f64, u8) {
    let mut best = diagonal;
    let mut dir = 0;
    if left < best { best = left; dir = 1; }
    if up < best { best = up; dir = 2; }
    (best, dir)
}

fn align_f32_with<F>(a: &[f32], n: usize, b: &[f32], m: usize, dims: usize,
                     window: usize, budget: usize, output: &mut [usize], dist_fn: F) -> Result<Stats, i32>
where
    F: Fn(&[f32], &[f32]) -> f32,
{
    if n == 0 || m == 0 || dims == 0 || a.len() != n.checked_mul(dims).ok_or(OVERFLOW)?
        || b.len() != m.checked_mul(dims).ok_or(OVERFLOW)?
        || output.len() < n.checked_add(m).and_then(|v| v.checked_mul(2)).ok_or(OVERFLOW)?
        || a.iter().chain(b).any(|v| !v.is_finite()) {
        return Err(INVALID);
    }
    let row_len = m.checked_add(1).ok_or(OVERFLOW)?;
    let metadata_bytes = n.checked_mul(size_of::<Band>()).ok_or(OVERFLOW)?;
    if budget != 0 && metadata_bytes > budget { return Err(BUDGET); }
    let (bands, cells) = layout(n, m, window)?;
    let trace_bytes = cells.checked_add(3).ok_or(OVERFLOW)? / 4;
    let workspace_bytes = row_len.checked_mul(2 * size_of::<f64>())
        .and_then(|v| v.checked_add(metadata_bytes))
        .and_then(|v| v.checked_add(trace_bytes)).ok_or(OVERFLOW)?;
    if budget != 0 && workspace_bytes > budget { return Err(BUDGET); }
    let mut trace = filled(trace_bytes, 0u8)?;
    let mut prev = filled(row_len, f64::INFINITY)?;
    let mut curr = filled(row_len, f64::INFINITY)?;
    prev[0] = 0.0;
    let mut prev_start = 0;
    let mut prev_end = 0;
    for (i, band) in bands.iter().enumerate() {
        let arow = &a[i * dims..(i + 1) * dims];
        let mut left = f64::INFINITY;
        for j in band.start..band.end {
            let diagonal = if j >= prev_start && j <= prev_end { prev[j] } else { f64::INFINITY };
            let up = if j + 1 >= prev_start && j + 1 <= prev_end { prev[j + 1] } else { f64::INFINITY };
            let (best, dir) = predecessor_fast(diagonal, left, up);
            let brow = &b[j * dims..(j + 1) * dims];
            let local = dist_fn(arow, brow) as f64;
            let cost = local + best;
            curr[j + 1] = cost;
            left = cost;
            put_direction(&mut trace, band.offset + j - band.start, if cost.is_finite() { dir } else { 3 });
        }
        prev_start = band.start + 1;
        prev_end = band.end;
        std::mem::swap(&mut prev, &mut curr);
    }
    let objective_squared = prev[m];
    if !objective_squared.is_finite() { return Err(UNREACHABLE); }
    let (mut i, mut j, mut length) = (n - 1, m - 1, 0usize);
    loop {
        output[2 * length] = i;
        output[2 * length + 1] = j;
        length += 1;
        if i == 0 && j == 0 { break; }
        let band = bands[i];
        if j < band.start || j >= band.end { return Err(UNREACHABLE); }
        match direction(&trace, band.offset + j - band.start) {
            0 if i > 0 && j > 0 => { i -= 1; j -= 1; }
            1 if j > 0 => { j -= 1; }
            2 if i > 0 => { i -= 1; }
            _ => return Err(UNREACHABLE),
        }
    }
    for k in 0..length / 2 {
        output.swap(2 * k, 2 * (length - 1 - k));
        output.swap(2 * k + 1, 2 * (length - 1 - k) + 1);
    }
    Ok(Stats { path_len: length, cells, trace_bytes, workspace_bytes, objective_squared })
}

fn align_f32(a: &[f32], n: usize, b: &[f32], m: usize, dims: usize,
             window: usize, budget: usize, output: &mut [usize]) -> Result<Stats, i32> {
    #[cfg(any(target_arch = "x86", target_arch = "x86_64"))]
    {
        if is_x86_feature_detected!("avx2") && is_x86_feature_detected!("fma") {
            return align_f32_with(a, n, b, m, dims, window, budget, output, |x, y| unsafe {
                sq_dist_f32_avx2(x, y)
            });
        }
    }
    align_f32_with(a, n, b, m, dims, window, budget, output, sq_dist_f32_scalar)
}

#[inline]
fn put_dir4(trace: &mut [u8], cell: usize, dir: u8) {
    let shift = (cell & 1) * 4;
    trace[cell >> 1] |= (dir & 0x0F) << shift;
}

#[inline]
fn dir4(trace: &[u8], cell: usize) -> u8 {
    (trace[cell >> 1] >> ((cell & 1) * 4)) & 0x0F
}

fn layout_proportional(n: usize, m: usize, window: usize) -> Result<(Vec<Band>, usize), i32> {
    let width = if window == 0 {
        m
    } else {
        window.checked_mul(2).and_then(|v| v.checked_add(1)).ok_or(OVERFLOW)?.min(m)
    };
    let mut bands = Vec::new();
    bands.try_reserve_exact(n).map_err(|_| ALLOCATION)?;
    let mut cells = 0usize;
    let denom = if n > 1 { (n - 1) as u128 } else { 1u128 };
    let max_j = (m - 1) as u128;
    for i in 0..n {
        let start = if width >= m {
            0
        } else {
            let jc = (((i as u128) * max_j + denom / 2) / denom) as usize;
            jc.saturating_sub(window).min(m - width)
        };
        let end = start + width;
        bands.push(Band { start, end, offset: cells });
        cells = cells.checked_add(width).ok_or(OVERFLOW)?;
    }
    Ok((bands, cells))
}

// Every step inside a rectangle of identical features costs zero, even escapes.
// Break these ties after traceback so the local endpoints are known. Compact in
// place and retain the original route if a new step would leave the band.
fn spread_flat_ties(path: &mut [usize], a: &[f32], b: &[f32], dims: usize, bands: &[Band]) -> usize {
    let mut read = 0;
    let mut written = 0;
    while read < path.len() {
        let (i0, j0) = (path[read], path[read + 1]);
        let value = &a[i0 * dims..(i0 + 1) * dims];
        let mut end = read;
        if value == &b[j0 * dims..(j0 + 1) * dims] {
            while end + 2 < path.len() {
                // Include frames skipped by compound steps, not just path vertices.
                let same_a = (path[end] + 1..=path[end + 2]).all(|i| &a[i * dims..(i + 1) * dims] == value);
                let same_b = (path[end + 1] + 1..=path[end + 3]).all(|j| &b[j * dims..(j + 1) * dims] == value);
                if !same_a || !same_b { break; }
                end += 2;
            }
        }
        let (di, dj) = (path[end] - i0, path[end + 1] - j0);
        // Use diagonal and 2:1 or 1:2 steps, adding escapes only beyond 2x.
        let steps = di.min(dj).max(di.abs_diff(dj));
        let point = |k: usize| {
            let scale = |d: usize| ((k as u128 * d as u128 + (steps / 2) as u128) / steps as u128) as usize;
            (i0 + scale(di), j0 + scale(dj))
        };
        let inside = |i: usize, j: usize| bands[i].start <= j && j < bands[i].end;
        if steps > 0 && steps <= (end - read) / 2 && (1..=steps).all(|k| {
            let (i, j) = point(k);
            let (prev_i, prev_j) = point(k - 1);
            inside(i, j) && (i - prev_i < 2 || inside(i - 1, j))
                && (j - prev_j < 2 || inside(i, j - 1))
        }) {
            for k in 0..=steps {
                let (i, j) = point(k);
                path[written] = i;
                path[written + 1] = j;
                written += 2;
            }
        } else {
            path.copy_within(read..end + 2, written);
            written += end + 2 - read;
        }
        read = end + 2;
    }
    written / 2
}

/// Strictly-convex Müller/slope-constrained banded DTW in f32 (AVX2+FMA) with f64 DP costs.
/// Step set:
///   0: (1, 1)  weight 2.0
///   3: (2, 1)  weight 3.15 (midpoint averaged)
///   4: (1, 2)  weight 3.15 (midpoint averaged)
///   5: (3, 2)  weight 5.05 (two midpoints averaged)
///   6: (2, 3)  weight 5.05 (two midpoints averaged)
///   1: (1, 0)  weight 3.5  (high-cost escape for >2x fermatas/pauses)
///   2: (0, 1)  weight 3.5  (high-cost escape for >2x fermatas/pauses)
fn align_convex_f32_with<F>(
    a: &[f32], n: usize, b: &[f32], m: usize, dims: usize,
    window: usize, budget: usize, output: &mut [usize], dist_fn: F,
) -> Result<Stats, i32>
where
    F: Fn(&[f32], &[f32]) -> f32,
{
    if n == 0 || m == 0 || dims == 0 || a.len() != n.checked_mul(dims).ok_or(OVERFLOW)?
        || b.len() != m.checked_mul(dims).ok_or(OVERFLOW)?
        || output.len() < n.checked_add(m).and_then(|v| v.checked_mul(2)).ok_or(OVERFLOW)?
        || a.iter().chain(b).any(|v| !v.is_finite()) {
        return Err(INVALID);
    }
    let metadata_bytes = n.checked_mul(size_of::<Band>()).ok_or(OVERFLOW)?;
    if budget != 0 && metadata_bytes > budget { return Err(BUDGET); }
    let (bands, cells) = layout_proportional(n, m, window)?;
    let trace_bytes = cells.checked_add(1).ok_or(OVERFLOW)? / 2;
    let ring_bytes = m.checked_mul(8 * size_of::<f64>()).ok_or(OVERFLOW)?;
    let workspace_bytes = ring_bytes
        .checked_add(metadata_bytes)
        .and_then(|v| v.checked_add(trace_bytes)).ok_or(OVERFLOW)?;
    if budget != 0 && workspace_bytes > budget { return Err(BUDGET); }

    let mut trace = filled(trace_bytes, 0u8)?;
    let mut dp = [
        filled(m, f64::INFINITY)?,
        filled(m, f64::INFINITY)?,
        filled(m, f64::INFINITY)?,
        filled(m, f64::INFINITY)?,
    ];
    let mut lc = [
        filled(m, f64::INFINITY)?,
        filled(m, f64::INFINITY)?,
        filled(m, f64::INFINITY)?,
        filled(m, f64::INFINITY)?,
    ];
    let mut row_start = [0usize; 4];
    let mut row_end = [0usize; 4];

    const W11: f64 = 2.0;
    const W21_HALF: f64 = 3.15 * 0.5;
    const W32_THIRD: f64 = 5.05 / 3.0;
    const W_ESC: f64 = 3.5;

    for (i, band) in bands.iter().enumerate() {
        let arow = &a[i * dims..(i + 1) * dims];
        let r0 = i & 3;
        let r1 = i.wrapping_sub(1) & 3;
        let r2 = i.wrapping_sub(2) & 3;
        let r3 = i.wrapping_sub(3) & 3;
        let (s1, e1) = if i >= 1 { (row_start[r1], row_end[r1]) } else { (0, 0) };
        let (s2, e2) = if i >= 2 { (row_start[r2], row_end[r2]) } else { (0, 0) };
        let (s3, e3) = if i >= 3 { (row_start[r3], row_end[r3]) } else { (0, 0) };

        for j in band.start..band.end {
            let brow = &b[j * dims..(j + 1) * dims];
            let dist = dist_fn(arow, brow) as f64;
            lc[r0][j] = dist;

            if i == 0 && j == 0 {
                dp[r0][0] = dist;
                put_dir4(&mut trace, band.offset, 0);
                continue;
            }

            let mut best = f64::INFINITY;
            let mut bdir: u8 = 7;

            // 0: (1, 1)
            if i >= 1 && j >= 1 && j - 1 >= s1 && j - 1 < e1 {
                let v = dp[r1][j - 1] + W11 * dist;
                if v < best { best = v; bdir = 0; }
            }
            // 3: (2, 1) from (i-2, j-1) via (i-1, j)
            if i >= 2 && j >= 1 && j - 1 >= s2 && j - 1 < e2 && j >= s1 && j < e1 {
                let v = dp[r2][j - 1] + W21_HALF * (lc[r1][j] + dist);
                if v < best { best = v; bdir = 3; }
            }
            // 4: (1, 2) from (i-1, j-2) via (i, j-1)
            if i >= 1 && j >= 2 && j > band.start && j - 2 >= s1 && j - 2 < e1 {
                let v = dp[r1][j - 2] + W21_HALF * (lc[r0][j - 1] + dist);
                if v < best { best = v; bdir = 4; }
            }
            // 5: (3, 2) from (i-3, j-2) via (i-2, j-1), (i-1, j)
            if i >= 3 && j >= 2
                && j - 2 >= s3 && j - 2 < e3
                && j - 1 >= s2 && j - 1 < e2
                && j >= s1 && j < e1
            {
                let v = dp[r3][j - 2] + W32_THIRD * (lc[r2][j - 1] + lc[r1][j] + dist);
                if v < best { best = v; bdir = 5; }
            }
            // 6: (2, 3) from (i-2, j-3) via (i-1, j-2), (i, j-1)
            if i >= 2 && j >= 3 && j > band.start
                && j - 3 >= s2 && j - 3 < e2
                && j - 2 >= s1 && j - 2 < e1
            {
                let v = dp[r2][j - 3] + W32_THIRD * (lc[r1][j - 2] + lc[r0][j - 1] + dist);
                if v < best { best = v; bdir = 6; }
            }
            // 1: (1, 0) escape
            if i >= 1 && j >= s1 && j < e1 {
                let v = dp[r1][j] + W_ESC * dist;
                if v < best { best = v; bdir = 1; }
            }
            // 2: (0, 1) escape
            if j > band.start {
                let v = dp[r0][j - 1] + W_ESC * dist;
                if v < best { best = v; bdir = 2; }
            }

            dp[r0][j] = best;
            put_dir4(&mut trace, band.offset + j - band.start, if best.is_finite() { bdir } else { 7 });
        }
        row_start[r0] = band.start;
        row_end[r0] = band.end;
    }

    let last_r = (n - 1) & 3;
    let last_band = bands[n - 1];
    if m - 1 < last_band.start || m - 1 >= last_band.end {
        return Err(UNREACHABLE);
    }
    let objective_squared = dp[last_r][m - 1];
    if !objective_squared.is_finite() { return Err(UNREACHABLE); }

    let (mut i, mut j, mut length) = (n - 1, m - 1, 0usize);
    loop {
        output[2 * length] = i;
        output[2 * length + 1] = j;
        length += 1;
        if i == 0 && j == 0 { break; }
        let band = bands[i];
        if j < band.start || j >= band.end { return Err(UNREACHABLE); }
        match dir4(&trace, band.offset + j - band.start) {
            0 if i >= 1 && j >= 1 => { i -= 1; j -= 1; }
            1 if i >= 1 => { i -= 1; }
            2 if j >= 1 => { j -= 1; }
            3 if i >= 2 && j >= 1 => { i -= 2; j -= 1; }
            4 if i >= 1 && j >= 2 => { i -= 1; j -= 2; }
            5 if i >= 3 && j >= 2 => { i -= 3; j -= 2; }
            6 if i >= 2 && j >= 3 => { i -= 2; j -= 3; }
            _ => return Err(UNREACHABLE),
        }
    }
    for k in 0..length / 2 {
        output.swap(2 * k, 2 * (length - 1 - k));
        output.swap(2 * k + 1, 2 * (length - 1 - k) + 1);
    }
    let length = spread_flat_ties(&mut output[..2 * length], a, b, dims, &bands);
    Ok(Stats { path_len: length, cells, trace_bytes, workspace_bytes, objective_squared })
}

fn align_convex_f32(
    a: &[f32], n: usize, b: &[f32], m: usize, dims: usize,
    window: usize, budget: usize, output: &mut [usize],
) -> Result<Stats, i32> {
    #[cfg(any(target_arch = "x86", target_arch = "x86_64"))]
    {
        if is_x86_feature_detected!("avx2") && is_x86_feature_detected!("fma") {
            return align_convex_f32_with(a, n, b, m, dims, window, budget, output, |x, y| unsafe {
                sq_dist_f32_avx2(x, y)
            });
        }
    }
    align_convex_f32_with(a, n, b, m, dims, window, budget, output, sq_dist_f32_scalar)
}

#[no_mangle]
pub extern "C" fn mw_dtw_abi_version() -> u32 { 1 }

/// # Safety
/// Same safety contract as mw_dtw_path_f32, using strictly-convex slope step weights
/// ((1,1), (3,2)/(2,3), (2,1)/(1,2) + high-cost (1,0)/(0,1) escape) with AVX2+FMA.
#[no_mangle]
pub unsafe extern "C" fn mw_dtw_path_convex_f32(a: *const f32, n: usize, b: *const f32, m: usize,
    dims: usize, window: usize, budget: usize, output: *mut usize, capacity: usize,
    stats: *mut Stats) -> i32 {
    if a.is_null() || b.is_null() || output.is_null() || stats.is_null()
        || (a as usize) % align_of::<f32>() != 0 || (b as usize) % align_of::<f32>() != 0
        || (output as usize) % align_of::<usize>() != 0 || (stats as usize) % align_of::<Stats>() != 0 {
        return INVALID;
    }
    *stats = Stats::default();
    let checked_len = |x: usize, y: usize, size: usize| {
        x.checked_mul(y).filter(|v| *v <= isize::MAX as usize / size).ok_or(OVERFLOW)
    };
    let result = catch_unwind(AssertUnwindSafe(|| {
        let alen = checked_len(n, dims, size_of::<f32>())?;
        let blen = checked_len(m, dims, size_of::<f32>())?;
        let olen = checked_len(capacity, 2, size_of::<usize>())?;
        align_convex_f32(std::slice::from_raw_parts(a, alen), n,
                         std::slice::from_raw_parts(b, blen), m, dims, window, budget,
                         std::slice::from_raw_parts_mut(output, olen))
    }));
    match result {
        Ok(Ok(value)) => { *stats = value; 0 }
        Ok(Err(code)) => code,
        Err(_) => 99,
    }
}

/// # Safety
/// Same safety contract as mw_dtw_path, using f32 feature arrays with AVX2+FMA acceleration
/// and f64 accumulated path costs.
#[no_mangle]
pub unsafe extern "C" fn mw_dtw_path_f32(a: *const f32, n: usize, b: *const f32, m: usize,
    dims: usize, window: usize, budget: usize, output: *mut usize, capacity: usize,
    stats: *mut Stats) -> i32 {
    if a.is_null() || b.is_null() || output.is_null() || stats.is_null()
        || (a as usize) % align_of::<f32>() != 0 || (b as usize) % align_of::<f32>() != 0
        || (output as usize) % align_of::<usize>() != 0 || (stats as usize) % align_of::<Stats>() != 0 {
        return INVALID;
    }
    *stats = Stats::default();
    let checked_len = |x: usize, y: usize, size: usize| {
        x.checked_mul(y).filter(|v| *v <= isize::MAX as usize / size).ok_or(OVERFLOW)
    };
    let result = catch_unwind(AssertUnwindSafe(|| {
        let alen = checked_len(n, dims, size_of::<f32>())?;
        let blen = checked_len(m, dims, size_of::<f32>())?;
        let olen = checked_len(capacity, 2, size_of::<usize>())?;
        align_f32(std::slice::from_raw_parts(a, alen), n,
                  std::slice::from_raw_parts(b, blen), m, dims, window, budget,
                  std::slice::from_raw_parts_mut(output, olen))
    }));
    match result {
        Ok(Ok(value)) => { *stats = value; 0 }
        Ok(Err(code)) => code,
        Err(_) => 99,
    }
}

/// # Safety
/// Input pointers must reference n*dims and m*dims readable doubles, output
/// must reference 2*capacity writable size_t values, and stats one writable
/// Stats. Buffers must be valid and disjoint for the duration of this call.
/// No pointer is retained. Errors/panics return a status and never cross FFI.
#[no_mangle]
pub unsafe extern "C" fn mw_dtw_path(a: *const f64, n: usize, b: *const f64, m: usize,
    dims: usize, window: usize, budget: usize, output: *mut usize, capacity: usize,
    stats: *mut Stats) -> i32 {
    if a.is_null() || b.is_null() || output.is_null() || stats.is_null()
        || (a as usize) % align_of::<f64>() != 0 || (b as usize) % align_of::<f64>() != 0
        || (output as usize) % align_of::<usize>() != 0 || (stats as usize) % align_of::<Stats>() != 0 {
        return INVALID;
    }
    *stats = Stats::default();
    let checked_len = |x: usize, y: usize, size: usize| {
        x.checked_mul(y).filter(|v| *v <= isize::MAX as usize / size).ok_or(OVERFLOW)
    };
    let result = catch_unwind(AssertUnwindSafe(|| {
        let alen = checked_len(n, dims, size_of::<f64>())?;
        let blen = checked_len(m, dims, size_of::<f64>())?;
        let olen = checked_len(capacity, 2, size_of::<usize>())?;
        align(std::slice::from_raw_parts(a, alen), n,
              std::slice::from_raw_parts(b, blen), m, dims, window, budget,
              std::slice::from_raw_parts_mut(output, olen))
    }));
    match result {
        Ok(Ok(value)) => { *stats = value; 0 }
        Ok(Err(code)) => code,
        Err(_) => 99,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn packing_crosses_byte_boundaries() {
        let mut data = vec![0; 3];
        for i in 0..12 { put_direction(&mut data, i, (i % 4) as u8); }
        for i in 0..12 { assert_eq!(direction(&data, i), (i % 4) as u8); }
    }
    #[test]
    fn squared_cost_tie_is_diagonal_then_left() {
        assert_eq!(predecessor(3.0, 3.0, 3.0), (3.0, 0));
        assert_eq!(predecessor(4.0, 3.0, 3.0), (3.0, 1));
    }
    #[test]
    fn sqrt_rounding_tie_preserves_c_traceback() {
        let low = 1.0f64;
        let high = f64::from_bits(low.to_bits() + 1);
        assert_eq!(low.sqrt(), high.sqrt());
        assert_eq!(predecessor(high, low, low), (low, 0));
        assert_eq!(predecessor(2.0, high, low), (low, 1));
    }
    #[test]
    fn tight_unequal_band_matches_geometry() {
        let (bands, cells) = layout(3, 5, 1).unwrap();
        assert_eq!(cells, 9);
        assert_eq!((bands[0].start, bands[0].end), (0, 3));
        assert_eq!((bands[2].start, bands[2].end), (2, 5));
    }
    #[test]
    fn one_row_and_tied_sequences_connect_endpoints() {
        let mut output = vec![0; 12];
        let stats = align(&[0.0], 1, &[0.0; 5], 5, 1, 1, 1024, &mut output).unwrap();
        assert_eq!(stats.path_len, 5);
        assert_eq!(&output[..10], &[0,0, 0,1, 0,2, 0,3, 0,4]);
    }
    #[test]
    fn budgets_and_invalid_inputs_fail_before_large_allocation() {
        let mut output = vec![0; 16];
        assert_eq!(align(&[0.0; 4], 4, &[0.0; 4], 4, 1, 0, 1, &mut output).unwrap_err(), BUDGET);
        assert_eq!(align(&[f64::NAN], 1, &[0.0], 1, 1, 0, 0, &mut output).unwrap_err(), INVALID);
        assert_eq!(align(&[f64::MAX], 1, &[-f64::MAX], 1, 1, 0, 0, &mut output).unwrap_err(), UNREACHABLE);
    }
    #[test]
    fn convex_f32_flat_region_avoids_stalls_and_stays_proportional() {
        // Constant-cost 21x26 grid (1.25x held whole-note tie): convex DTW must avoid
        // horizontal/vertical stalls and distribute progress smoothly via (1,1)/(2,3) steps.
        let a = vec![1.0f32; 21];
        let b = vec![2.0f32; 26];
        let mut output = vec![0usize; 2 * (21 + 26)];
        let stats = align_convex_f32(&a, 21, &b, 26, 1, 10, 1024 * 1024, &mut output).unwrap();
        assert_eq!((output[0], output[1]), (0, 0));
        assert_eq!((output[2 * (stats.path_len - 1)], output[2 * (stats.path_len - 1) + 1]), (20, 25));
        for k in 1..stats.path_len {
            let di = output[2 * k] - output[2 * (k - 1)];
            let dj = output[2 * k + 1] - output[2 * (k - 1) + 1];
            assert!(di >= 1 && dj >= 1, "unexpected stall step ({}, {}) in flat region", di, dj);
        }
    }
    #[test]
    fn zero_cost_ties_follow_the_local_tempo_in_both_directions() {
        for (n, m) in [(21, 26), (26, 21), (11, 41), (41, 11)] {
            let mut output = vec![0usize; 2 * (n + m)];
            let stats = align_convex_f32(&vec![0.0; n], n, &vec![0.0; m], m, 1, 4, 0, &mut output).unwrap();
            assert_eq!(stats.objective_squared, 0.0);
            let path = &output[..2 * stats.path_len];
            assert_eq!(&path[..2], &[0, 0]);
            assert_eq!(&path[path.len() - 2..], &[n - 1, m - 1]);
            for p in path.chunks_exact(2) {
                assert!((p[0] * (m - 1)).abs_diff(p[1] * (n - 1)) <= n.max(m) / 2);
            }
        }
    }
    #[test]
    fn convex_f32_handles_extreme_pause_via_escape_steps() {
        // 1x5 grid requires (0,1) escape steps; must still connect (0,0) -> (0,4).
        let mut output = vec![0usize; 12];
        let stats = align_convex_f32(&[0.0f32], 1, &[0.0f32; 5], 5, 1, 0, 1024 * 1024, &mut output).unwrap();
        assert_eq!(stats.path_len, 5);
        assert_eq!(&output[..10], &[0,0, 0,1, 0,2, 0,3, 0,4]);
    }
}
