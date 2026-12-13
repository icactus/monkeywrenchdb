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

#[no_mangle]
pub extern "C" fn mw_dtw_abi_version() -> u32 { 1 }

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
}
