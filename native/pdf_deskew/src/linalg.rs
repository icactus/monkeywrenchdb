/// Small-system linear algebra, spline basis, and robust statistics (zero dependencies).

pub fn median_f64(values: &[f64]) -> f64 {
    if values.is_empty() {
        return 0.0;
    }
    let mut tmp = values.to_vec();
    tmp.sort_by(|a, b| a.total_cmp(b));
    let mid = tmp.len() / 2;
    if tmp.len() % 2 == 1 {
        tmp[mid]
    } else {
        0.5 * (tmp[mid - 1] + tmp[mid])
    }
}

/// Linear-interpolated percentile matching `numpy.percentile(..., method='linear')`.
pub fn percentile_f64(values: &[f64], q: f64) -> f64 {
    if values.is_empty() {
        return 0.0;
    }
    let mut tmp = values.to_vec();
    tmp.sort_by(|a, b| a.total_cmp(b));
    let n = tmp.len();
    if n == 1 {
        return tmp[0];
    }
    let pos = (q / 100.0).clamp(0.0, 1.0) * ((n - 1) as f64);
    let lo = pos.floor() as usize;
    let hi = (lo + 1).min(n - 1);
    let frac = pos - (lo as f64);
    tmp[lo] * (1.0 - frac) + tmp[hi] * frac
}

pub fn percentile_f32(values: &[f32], q: f64) -> f64 {
    if values.is_empty() {
        return 0.0;
    }
    let mut tmp = values.to_vec();
    tmp.sort_by(|a, b| a.total_cmp(b));
    let n = tmp.len();
    if n == 1 {
        return tmp[0] as f64;
    }
    let pos = (q / 100.0).clamp(0.0, 1.0) * ((n - 1) as f64);
    let lo = pos.floor() as usize;
    let hi = (lo + 1).min(n - 1);
    let frac = pos - (lo as f64);
    (tmp[lo] as f64) * (1.0 - frac) + (tmp[hi] as f64) * frac
}

/// Ordinary least-squares linear fit y = slope * x + intercept.
pub fn polyfit_linear(xs: &[f64], ys: &[f64]) -> (f64, f64) {
    let n = xs.len() as f64;
    if xs.len() < 2 {
        return (0.0, ys.first().copied().unwrap_or(0.0));
    }
    let mean_x = xs.iter().sum::<f64>() / n;
    let mean_y = ys.iter().sum::<f64>() / n;
    let mut sxx = 0.0f64;
    let mut sxy = 0.0f64;
    for (&x, &y) in xs.iter().zip(ys.iter()) {
        let dx = x - mean_x;
        sxx += dx * dx;
        sxy += dx * (y - mean_y);
    }
    if sxx.abs() <= 1e-18 {
        return (0.0, mean_y);
    }
    let slope = sxy / sxx;
    let intercept = mean_y - slope * mean_x;
    (slope, intercept)
}

/// Natural cubic spline basis matching `natural_cubic_spline_basis(x, knots)`.
/// Returns row-major `(x.len(), knots.len())`.
pub fn natural_cubic_spline_basis(xs: &[f64], knots: &[f64]) -> Vec<f64> {
    let n = xs.len();
    let k_count = knots.len();
    let mut basis = vec![0.0f64; n * k_count];
    let t_last = knots[k_count - 1];
    let t_prev = knots[k_count - 2];
    let inv_prev = 1.0 / (t_last - t_prev);

    let mut inv_denoms = vec![0.0f64; k_count.saturating_sub(2)];
    for k in 0..inv_denoms.len() {
        inv_denoms[k] = 1.0 / (t_last - knots[k]);
    }

    for (i, &u) in xs.iter().enumerate() {
        let row = &mut basis[i * k_count..(i + 1) * k_count];
        row[0] = 1.0;
        row[1] = u;
        let p_last = (u - t_last).max(0.0);
        let c_last = p_last * p_last * p_last;
        let p_prev = (u - t_prev).max(0.0);
        let d_last = (p_prev * p_prev * p_prev - c_last) * inv_prev;
        for k in 0..inv_denoms.len() {
            let pk = (u - knots[k]).max(0.0);
            let dk = (pk * pk * pk - c_last) * inv_denoms[k];
            row[k + 2] = dk - d_last;
        }
    }
    basis
}

pub fn damp_outside(u: &[f64], lo: f64, hi: f64, tau: f64) -> Vec<f64> {
    u.iter()
        .map(|&v| {
            if v < lo {
                lo - tau * ((lo - v) / tau).tanh()
            } else if v > hi {
                hi + tau * ((v - hi) / tau).tanh()
            } else {
                v
            }
        })
        .collect()
}

/// Solve small dense linear system `A x = b` (`p x p`) via Gaussian elimination with partial pivoting.
/// Falls back to tiny diagonal jitter if near-singular.
pub fn solve_dense(mut a: Vec<f64>, mut b: Vec<f64>, p: usize) -> Vec<f64> {
    for col in 0..p {
        let mut pivot_row = col;
        let mut pivot_val = a[col * p + col].abs();
        for row in (col + 1)..p {
            let v = a[row * p + col].abs();
            if v > pivot_val {
                pivot_val = v;
                pivot_row = row;
            }
        }
        if pivot_val < 1e-15 {
            a[col * p + col] += 1e-12;
        } else if pivot_row != col {
            for k in col..p {
                a.swap(col * p + k, pivot_row * p + k);
            }
            b.swap(col, pivot_row);
        }
        let diag = a[col * p + col];
        if diag.abs() < 1e-18 {
            continue;
        }
        let inv_diag = 1.0 / diag;
        for row in (col + 1)..p {
            let factor = a[row * p + col] * inv_diag;
            if factor == 0.0 {
                continue;
            }
            a[row * p + col] = 0.0;
            for k in (col + 1)..p {
                a[row * p + k] -= factor * a[col * p + k];
            }
            b[row] -= factor * b[col];
        }
    }
    let mut x = vec![0.0f64; p];
    for i in (0..p).rev() {
        let mut sum = b[i];
        for k in (i + 1)..p {
            sum -= a[i * p + k] * x[k];
        }
        let diag = a[i * p + i];
        x[i] = if diag.abs() > 1e-18 { sum / diag } else { 0.0 };
    }
    x
}

/// Weighted ridge least squares: minimize sum_i w_i (a_i . x - b_i)^2 + sum_j reg_j x_j^2
/// (plus optional unweighted extra rows `(extra_a, extra_b)`).
pub fn solve_weighted_ridge(
    design: &[f64],
    rhs: &[f64],
    weights: &[f64],
    extra_a: Option<(&[f64], &[f64])>,
    reg_diag: &[f64],
    p: usize,
) -> Vec<f64> {
    let mut ata = vec![0.0f64; p * p];
    let mut atb = vec![0.0f64; p];

    let n = rhs.len();
    for i in 0..n {
        let w = weights[i];
        if w <= 0.0 {
            continue;
        }
        let row = &design[i * p..(i + 1) * p];
        let wb = w * rhs[i];
        for r in 0..p {
            let wr = w * row[r];
            atb[r] += row[r] * wb;
            let dst = &mut ata[r * p..(r + 1) * p];
            for c in r..p {
                dst[c] += wr * row[c];
            }
        }
    }

    if let Some((ea, eb)) = extra_a {
        let m = eb.len();
        for i in 0..m {
            let row = &ea[i * p..(i + 1) * p];
            let bi = eb[i];
            for r in 0..p {
                let ar = row[r];
                atb[r] += ar * bi;
                let dst = &mut ata[r * p..(r + 1) * p];
                for c in r..p {
                    dst[c] += ar * row[c];
                }
            }
        }
    }

    for r in 0..p {
        ata[r * p + r] += reg_diag[r];
        for c in (r + 1)..p {
            ata[c * p + r] = ata[r * p + c];
        }
    }
    solve_dense(ata, atb, p)
}
