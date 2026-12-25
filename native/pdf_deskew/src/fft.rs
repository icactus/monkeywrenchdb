use std::f64::consts::PI;

/// In-place iterative radix-2 Cooley-Tukey FFT on power-of-two complex buffers.
pub fn fft_radix2(re: &mut [f64], im: &mut [f64], inverse: bool) {
    let n = re.len();
    debug_assert!(n.is_power_of_two() && im.len() == n);
    if n <= 1 {
        return;
    }

    // Bit-reversal permutation
    let mut j = 0usize;
    for i in 1..n {
        let mut bit = n >> 1;
        while (j & bit) != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j ^= bit;
        if i < j {
            re.swap(i, j);
            im.swap(i, j);
        }
    }

    let sign = if inverse { 1.0 } else { -1.0 };
    let mut len = 2usize;
    while len <= n {
        let half = len >> 1;
        let ang = sign * 2.0 * PI / (len as f64);
        let wlen_re = ang.cos();
        let wlen_im = ang.sin();
        let mut start = 0usize;
        while start < n {
            let mut w_re = 1.0f64;
            let mut w_im = 0.0f64;
            for k in 0..half {
                let u_idx = start + k;
                let v_idx = u_idx + half;
                let u_re = re[u_idx];
                let u_im = im[u_idx];
                let v_re = re[v_idx] * w_re - im[v_idx] * w_im;
                let v_im = re[v_idx] * w_im + im[v_idx] * w_re;
                re[u_idx] = u_re + v_re;
                im[u_idx] = u_im + v_im;
                re[v_idx] = u_re - v_re;
                im[v_idx] = u_im - v_im;
                let next_re = w_re * wlen_re - w_im * wlen_im;
                let next_im = w_re * wlen_im + w_im * wlen_re;
                w_re = next_re;
                w_im = next_im;
            }
            start += len;
        }
        len <<= 1;
    }

    if inverse {
        let inv_n = 1.0 / (n as f64);
        for i in 0..n {
            re[i] *= inv_n;
            im[i] *= inv_n;
        }
    }
}

/// Real autocorrelation via zero-padded radix-2 FFT, returning the first `out_len` lags.
pub fn autocorrelate_sum(strips: &[Vec<f64>], out_len: usize) -> Vec<f64> {
    let mut n_fft = 8usize;
    while n_fft < 2 * out_len {
        n_fft <<= 1;
    }
    let mut power = vec![0.0f64; n_fft];
    let mut re = vec![0.0f64; n_fft];
    let mut im = vec![0.0f64; n_fft];

    for strip in strips {
        let m = strip.len().min(n_fft);
        re[..m].copy_from_slice(&strip[..m]);
        re[m..].fill(0.0);
        im.fill(0.0);
        fft_radix2(&mut re, &mut im, false);
        for i in 0..n_fft {
            power[i] += re[i] * re[i] + im[i] * im[i];
        }
    }

    im.fill(0.0);
    fft_radix2(&mut power, &mut im, true);
    power.truncate(out_len);
    power
}
