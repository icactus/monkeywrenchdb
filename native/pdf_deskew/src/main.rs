mod ccitt4;
mod fft;
mod gutter;
mod imgops;
mod linalg;
mod staff;

use std::io::{self, BufReader, BufWriter, Read, Write};

use ccitt4::{decode_ccitt4_downsampled, decode_ccitt4_to_u8, Ccitt4Encoder};
use gutter::{
    clean_frame_borders_inplace, compute_gutter_seams, estimate_paper_color, expand_seam_to_height,
};
use imgops::{
    build_grid_x_spans, num_threads, remap_span_gray_to_bin_q14, remap_span_gray_u8_q14,
    sample_cubic_rgb_q14,
};
use staff::{build_surface_warp, detect_staff_geometry, BBox, StaffRow};

const ABI_VERSION: u32 = 1;
const OP_PING: u8 = 0;
const OP_DETECT_STAFF: u8 = 1;
const OP_BUILD_SURFACE_WARP: u8 = 2;
const OP_COMPUTE_GUTTER_SEAMS: u8 = 3;
const OP_PROCESS_SURFACE_PAGE: u8 = 4;
const OP_CLEAN_FRAME_BORDERS: u8 = 5;
const OP_ENCODE_CCITT4: u8 = 6;
const OP_DETECT_STAFF_CCITT4: u8 = 7;
const OP_PROCESS_SURFACE_CCITT4: u8 = 8;

fn read_u8<R: Read>(r: &mut R) -> io::Result<u8> {
    let mut b = [0u8; 1];
    r.read_exact(&mut b)?;
    Ok(b[0])
}

fn read_u32<R: Read>(r: &mut R) -> io::Result<u32> {
    let mut b = [0u8; 4];
    r.read_exact(&mut b)?;
    Ok(u32::from_le_bytes(b))
}

fn read_f64<R: Read>(r: &mut R) -> io::Result<f64> {
    let mut b = [0u8; 8];
    r.read_exact(&mut b)?;
    Ok(f64::from_le_bytes(b))
}

fn read_f32_vec<R: Read>(r: &mut R, n: usize) -> io::Result<Vec<f32>> {
    let mut bytes = vec![0u8; n * 4];
    r.read_exact(&mut bytes)?;
    let mut out = Vec::with_capacity(n);
    for chunk in bytes.chunks_exact(4) {
        out.push(f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]));
    }
    Ok(out)
}

fn read_f64_vec<R: Read>(r: &mut R, n: usize) -> io::Result<Vec<f64>> {
    let mut bytes = vec![0u8; n * 8];
    r.read_exact(&mut bytes)?;
    let mut out = Vec::with_capacity(n);
    for chunk in bytes.chunks_exact(8) {
        out.push(f64::from_le_bytes([
            chunk[0], chunk[1], chunk[2], chunk[3], chunk[4], chunk[5], chunk[6], chunk[7],
        ]));
    }
    Ok(out)
}

fn write_u8<W: Write>(w: &mut W, v: u8) -> io::Result<()> {
    w.write_all(&[v])
}

fn write_u32<W: Write>(w: &mut W, v: u32) -> io::Result<()> {
    w.write_all(&v.to_le_bytes())
}

fn write_f64<W: Write>(w: &mut W, v: f64) -> io::Result<()> {
    w.write_all(&v.to_le_bytes())
}

fn write_f32_slice<W: Write>(w: &mut W, vals: &[f32]) -> io::Result<()> {
    let mut buf = Vec::with_capacity(vals.len() * 4);
    for &v in vals {
        buf.extend_from_slice(&v.to_le_bytes());
    }
    w.write_all(&buf)
}

fn write_f64_slice<W: Write>(w: &mut W, vals: &[f64]) -> io::Result<()> {
    let mut buf = Vec::with_capacity(vals.len() * 8);
    for &v in vals {
        buf.extend_from_slice(&v.to_le_bytes());
    }
    w.write_all(&buf)
}

fn write_profile<W: Write>(w: &mut W, profile: &[StaffRow]) -> io::Result<()> {
    write_u32(w, profile.len() as u32)?;
    for row in profile {
        write_f64(w, row.intercept)?;
        write_f64(w, row.intercept_x0)?;
        write_f64(w, row.slope)?;
        write_f64(w, row.angle)?;
        write_f64(w, row.sag)?;
        write_f64(w, row.rms)?;
        write_u32(w, row.xs.len() as u32)?;
        write_f64_slice(w, &row.xs)?;
        write_f64_slice(w, &row.ys)?;
        write_f64_slice(w, &row.ws)?;
    }
    Ok(())
}

fn read_profile<R: Read>(r: &mut R) -> io::Result<Vec<StaffRow>> {
    let n = read_u32(r)? as usize;
    let mut profile = Vec::with_capacity(n);
    for _ in 0..n {
        let intercept = read_f64(r)?;
        let intercept_x0 = read_f64(r)?;
        let slope = read_f64(r)?;
        let angle = read_f64(r)?;
        let sag = read_f64(r)?;
        let rms = read_f64(r)?;
        let m = read_u32(r)? as usize;
        let xs = read_f64_vec(r, m)?;
        let ys = read_f64_vec(r, m)?;
        let ws = read_f64_vec(r, m)?;
        profile.push(StaffRow {
            intercept,
            intercept_x0,
            slope,
            angle,
            sag,
            rms,
            xs,
            ys,
            ws,
        });
    }
    Ok(profile)
}

/// Fused streaming surface page processing:
///   1. Estimate paper fill color (for RGB) or 255 (for gray).
///   2. Optional in-place `clean_frame_borders` (zero full-page copy!).
///   3. Row-by-row Catmull-Rom bicubic remap directly from 128x128 (dx, dy) grid
///      + optional left/right gutter seam fill.
///   4. If `is_1bit && channels == 1`: stream directly into CCITT Group 4 encoder
///      (NEVER allocating a full-res output buffer!).
fn process_surface_page(
    mut pixels: Vec<u8>,
    w: usize,
    h: usize,
    channels: usize,
    is_1bit: bool,
    dx_grid: Option<&[f32]>,
    dy_grid: Option<&[f32]>,
    trim_borders: bool,
    left_seam: Option<&[f32]>,
    right_seam: Option<&[f32]>,
) -> ([u8; 3], u8, Vec<u8>) {
    let fill = if channels == 3 {
        estimate_paper_color(&pixels, w, h)
    } else {
        [255, 255, 255]
    };

    if trim_borders {
        clean_frame_borders_inplace(&mut pixels, w, h, channels, fill);
    }

    let left_xs = left_seam.map(|s| expand_seam_to_height(s, h, w));
    let right_xs = right_seam.map(|s| expand_seam_to_height(s, h, w));

    let has_warp = dx_grid.is_some() && dy_grid.is_some();
    let gw = 128usize;
    let gh = 128usize;
    let sx_g = (gw - 1) as f32 / (w.saturating_sub(1).max(1) as f32);
    let sy_g = (gh - 1) as f32 / (h.saturating_sub(1).max(1) as f32);
    let spans = if has_warp {
        build_grid_x_spans(w, gw)
    } else {
        Vec::new()
    };
    let wf = w as f32;
    let hf = h as f32;

    if channels == 1 && is_1bit {
        // Streaming 1-bit CCITT Group 4: process in 128-row bands (~740 KB) so we can
        // parallelize bicubic remapping across `num_threads()` while never allocating a full output raster!
        let mut enc = Ccitt4Encoder::new(w, h);
        let nt = num_threads();
        if let (Some(dxg), Some(dyg)) = (dx_grid, dy_grid) {
            const BAND_H: usize = 128;
            let mut band_bin = vec![1u8; BAND_H * w];
            let left_ref = left_xs.as_deref();
            let right_ref = right_xs.as_deref();
            let pixels_ref = &pixels;
            let spans_ref = &spans;

            let remap_rows_range = |y_from: usize, y_to: usize, dst_band: &mut [u8]| {
                let mut dx_row_g = vec![0.0f32; gw];
                let mut dy_row_g = vec![0.0f32; gw];
                for y in y_from..y_to {
                    let row_bin = &mut dst_band[(y - y_from) * w..(y - y_from + 1) * w];
                    let l_cut = left_ref.map_or(0usize, |v| (v[y].ceil().max(0.0) as usize).min(w));
                    let r_cut = right_ref.map_or(w, |v| (v[y].ceil().max(0.0) as usize).min(w));
                    if l_cut > 0 {
                        row_bin[..l_cut].fill(1);
                    }
                    if r_cut < w {
                        row_bin[r_cut..w].fill(1);
                    }
                    if l_cut < r_cut {
                        let gy = (y as f32) * sy_g;
                        let iy0 = (gy as usize).min(gh - 2);
                        let fy = gy - iy0 as f32;
                        let r0 = iy0 * gw;
                        let r1 = r0 + gw;
                        for c in 0..gw {
                            dx_row_g[c] = (dxg[r0 + c] + (dxg[r1 + c] - dxg[r0 + c]) * fy) * wf;
                            dy_row_g[c] = (dyg[r0 + c] + (dyg[r1 + c] - dyg[r0 + c]) * fy) * hf;
                        }
                        let yf = y as f32;
                        for (c, &(span_a, span_b)) in spans_ref.iter().enumerate() {
                            let xa = span_a.max(l_cut);
                            let xb = span_b.min(r_cut);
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
                            remap_span_gray_to_bin_q14(
                                pixels_ref, w, h, row_bin, xa, xb, sxi, syi, dsxi, dsyi,
                            );
                        }
                    }
                }
            };

            let mut by = 0usize;
            while by < h {
                let bh = BAND_H.min(h - by);
                let active_band = &mut band_bin[..bh * w];
                if nt > 1 && bh >= 32 {
                    let rows_per = (bh + nt - 1) / nt;
                    std::thread::scope(|s| {
                        let mut rest = active_band;
                        let mut off_y = 0usize;
                        while off_y < bh {
                            let next_y = (off_y + rows_per).min(bh);
                            let len = (next_y - off_y) * w;
                            let (chunk, tail) = rest.split_at_mut(len);
                            rest = tail;
                            let y0 = by + off_y;
                            let y1 = by + next_y;
                            s.spawn(move || remap_rows_range(y0, y1, chunk));
                            off_y = next_y;
                        }
                    });
                } else {
                    remap_rows_range(by, by + bh, active_band);
                }
                for ly in 0..bh {
                    enc.encode_row(&band_bin[ly * w..(ly + 1) * w]);
                }
                by += bh;
            }
        } else {
            let mut row_bin = vec![1u8; w];
            for y in 0..h {
                let l_cut = left_xs
                    .as_ref()
                    .map_or(0usize, |v| (v[y].ceil().max(0.0) as usize).min(w));
                let r_cut = right_xs
                    .as_ref()
                    .map_or(w, |v| (v[y].ceil().max(0.0) as usize).min(w));
                if l_cut > 0 {
                    row_bin[..l_cut].fill(1);
                }
                if r_cut < w {
                    row_bin[r_cut..w].fill(1);
                }
                if l_cut < r_cut {
                    let srow = &pixels[y * w..(y + 1) * w];
                    for x in l_cut..r_cut {
                        row_bin[x] = if srow[x] >= 128 { 1 } else { 0 };
                    }
                }
                enc.encode_row(&row_bin);
            }
        }
        return (fill, 1u8, enc.finish());
    }

    // 8-bit grayscale or 24-bit RGB output
    if !has_warp {
        // Apply gutter seams in-place — ZERO full-page output allocation!
        for y in 0..h {
            let l_cut = left_xs
                .as_ref()
                .map_or(0usize, |v| (v[y].ceil().max(0.0) as usize).min(w));
            let r_cut = right_xs
                .as_ref()
                .map_or(w, |v| (v[y].ceil().max(0.0) as usize).min(w));
            if channels == 1 {
                let row = &mut pixels[y * w..(y + 1) * w];
                if l_cut > 0 {
                    row[..l_cut].fill(fill[0]);
                }
                if r_cut < w {
                    row[r_cut..w].fill(fill[0]);
                }
            } else {
                let row = &mut pixels[y * w * 3..(y + 1) * w * 3];
                for x in 0..l_cut {
                    row[x * 3] = fill[0];
                    row[x * 3 + 1] = fill[1];
                    row[x * 3 + 2] = fill[2];
                }
                for x in r_cut..w {
                    row[x * 3] = fill[0];
                    row[x * 3 + 1] = fill[1];
                    row[x * 3 + 2] = fill[2];
                }
            }
        }
        return (fill, 0u8, pixels);
    }

    let dxg = dx_grid.unwrap();
    let dyg = dy_grid.unwrap();
    let mut out = vec![0u8; w * h * channels];
    let mut dx_row_g = vec![0.0f32; gw];
    let mut dy_row_g = vec![0.0f32; gw];

    for y in 0..h {
        let l_cut = left_xs
            .as_ref()
            .map_or(0usize, |v| (v[y].ceil().max(0.0) as usize).min(w));
        let r_cut = right_xs
            .as_ref()
            .map_or(w, |v| (v[y].ceil().max(0.0) as usize).min(w));
        let gy = (y as f32) * sy_g;
        let iy0 = (gy as usize).min(gh - 2);
        let fy = gy - iy0 as f32;
        let r0 = iy0 * gw;
        let r1 = r0 + gw;
        for c in 0..gw {
            dx_row_g[c] = (dxg[r0 + c] + (dxg[r1 + c] - dxg[r0 + c]) * fy) * wf;
            dy_row_g[c] = (dyg[r0 + c] + (dyg[r1 + c] - dyg[r0 + c]) * fy) * hf;
        }
        let yf = y as f32;

        if channels == 1 {
            let dst = &mut out[y * w..(y + 1) * w];
            if l_cut > 0 {
                dst[..l_cut].fill(fill[0]);
            }
            if r_cut < w {
                dst[r_cut..w].fill(fill[0]);
            }
            for (c, &(span_a, span_b)) in spans.iter().enumerate() {
                let xa = span_a.max(l_cut);
                let xb = span_b.min(r_cut);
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
                remap_span_gray_u8_q14(&pixels, w, h, dst, xa, xb, sxi, syi, dsxi, dsyi, fill[0]);
            }
        } else {
            let dst = &mut out[y * w * 3..(y + 1) * w * 3];
            for x in 0..l_cut {
                dst[x * 3] = fill[0];
                dst[x * 3 + 1] = fill[1];
                dst[x * 3 + 2] = fill[2];
            }
            for x in r_cut..w {
                dst[x * 3] = fill[0];
                dst[x * 3 + 1] = fill[1];
                dst[x * 3 + 2] = fill[2];
            }
            for (c, &(span_a, span_b)) in spans.iter().enumerate() {
                let xa = span_a.max(l_cut);
                let xb = span_b.min(r_cut);
                if xa >= xb {
                    continue;
                }
                let ddx = dx_row_g[c + 1] - dx_row_g[c];
                let ddy = dy_row_g[c + 1] - dy_row_g[c];
                let fx0 = (xa as f32) * sx_g - (c as f32);
                let sx0 = (xa as f32) + dx_row_g[c] + ddx * fx0;
                let sy0 = yf + dy_row_g[c] + ddy * fx0;
                let mut sxi = (sx0 * 16384.0).round() as i32;
                let mut syi = (sy0 * 16384.0).round() as i32;
                let dsxi = ((1.0 + ddx * sx_g) * 16384.0).round() as i32;
                let dsyi = ((ddy * sx_g) * 16384.0).round() as i32;
                for x in xa..xb {
                    let rgb = sample_cubic_rgb_q14(&pixels, w, h, sxi, syi, fill);
                    dst[x * 3] = rgb[0];
                    dst[x * 3 + 1] = rgb[1];
                    dst[x * 3 + 2] = rgb[2];
                    sxi += dsxi;
                    syi += dsyi;
                }
            }
        }
    }

    (fill, 0u8, out)
}

fn main() -> io::Result<()> {
    let stdin = io::stdin();
    let stdout = io::stdout();
    let mut r = BufReader::with_capacity(256 * 1024, stdin.lock());
    let mut w = BufWriter::with_capacity(256 * 1024, stdout.lock());

    loop {
        let mut op_buf = [0u8; 1];
        match r.read_exact(&mut op_buf) {
            Ok(()) => {}
            Err(e) if e.kind() == io::ErrorKind::UnexpectedEof => break,
            Err(e) => return Err(e),
        }
        let op = op_buf[0];

        match op {
            OP_PING => {
                write_u8(&mut w, 0)?;
                write_u32(&mut w, ABI_VERSION)?;
                w.flush()?;
            }
            OP_DETECT_STAFF => {
                let width = read_u32(&mut r)? as usize;
                let height = read_u32(&mut r)? as usize;
                let has_fixed = read_u8(&mut r)? != 0;
                let fixed = read_f64(&mut r)?;
                let do_clean_borders = read_u8(&mut r)? != 0;
                let mut gray = vec![0u8; width * height];
                r.read_exact(&mut gray)?;

                let border_changed = if do_clean_borders {
                    clean_frame_borders_inplace(&mut gray, width, height, 1, [255, 255, 255])
                } else {
                    0
                };
                let (profile, spacing, bbox) = detect_staff_geometry(
                    &gray,
                    width,
                    height,
                    if has_fixed { Some(fixed) } else { None },
                );

                write_u8(&mut w, 0)?;
                write_u32(&mut w, border_changed as u32)?;
                write_f64(&mut w, spacing)?;
                if let Some((x0, y0, x1, y1)) = bbox {
                    write_u8(&mut w, 1)?;
                    write_f64(&mut w, x0)?;
                    write_f64(&mut w, y0)?;
                    write_f64(&mut w, x1)?;
                    write_f64(&mut w, y1)?;
                } else {
                    write_u8(&mut w, 0)?;
                }
                write_profile(&mut w, &profile)?;
                if do_clean_borders {
                    w.write_all(&gray)?;
                }
                w.flush()?;
            }
            OP_BUILD_SURFACE_WARP => {
                let width = read_u32(&mut r)? as usize;
                let height = read_u32(&mut r)? as usize;
                let spacing = read_f64(&mut r)?;
                let bbox: BBox = (
                    read_f64(&mut r)?,
                    read_f64(&mut r)?,
                    read_f64(&mut r)?,
                    read_f64(&mut r)?,
                );
                let profile = read_profile(&mut r)?;
                let mut gray = vec![0u8; width * height];
                r.read_exact(&mut gray)?;

                let res = build_surface_warp(&gray, width, height, &profile, spacing, bbox);
                write_u8(&mut w, 0)?;
                if let Some((dx_g, dy_g, cand)) = res {
                    write_u8(&mut w, 1)?;
                    write_f32_slice(&mut w, &dx_g)?;
                    write_f32_slice(&mut w, &dy_g)?;
                    w.write_all(&cand)?;
                } else {
                    write_u8(&mut w, 0)?;
                }
                w.flush()?;
            }
            OP_COMPUTE_GUTTER_SEAMS => {
                let width = read_u32(&mut r)? as usize;
                let height = read_u32(&mut r)? as usize;
                let has_bbox = read_u8(&mut r)? != 0;
                let bbox = if has_bbox {
                    Some((
                        read_f64(&mut r)?,
                        read_f64(&mut r)?,
                        read_f64(&mut r)?,
                        read_f64(&mut r)?,
                    ))
                } else {
                    None
                };
                let mut gray = vec![0u8; width * height];
                r.read_exact(&mut gray)?;

                let (ls, rs) = compute_gutter_seams(&gray, width, height, bbox);
                write_u8(&mut w, 0)?;
                if let Some(s) = ls {
                    write_u32(&mut w, s.len() as u32)?;
                    write_f32_slice(&mut w, &s)?;
                } else {
                    write_u32(&mut w, 0)?;
                }
                if let Some(s) = rs {
                    write_u32(&mut w, s.len() as u32)?;
                    write_f32_slice(&mut w, &s)?;
                } else {
                    write_u32(&mut w, 0)?;
                }
                w.flush()?;
            }
            OP_PROCESS_SURFACE_PAGE => {
                let width = read_u32(&mut r)? as usize;
                let height = read_u32(&mut r)? as usize;
                let channels = read_u8(&mut r)? as usize;
                let is_1bit = read_u8(&mut r)? != 0;
                let has_warp = read_u8(&mut r)? != 0;
                let trim_borders = read_u8(&mut r)? != 0;
                let left_len = read_u32(&mut r)? as usize;
                let right_len = read_u32(&mut r)? as usize;

                let (dx_g, dy_g) = if has_warp {
                    (Some(read_f32_vec(&mut r, 128 * 128)?), Some(read_f32_vec(&mut r, 128 * 128)?))
                } else {
                    (None, None)
                };
                let left_seam = if left_len > 0 {
                    Some(read_f32_vec(&mut r, left_len)?)
                } else {
                    None
                };
                let right_seam = if right_len > 0 {
                    Some(read_f32_vec(&mut r, right_len)?)
                } else {
                    None
                };
                let mut pixels = vec![0u8; width * height * channels];
                r.read_exact(&mut pixels)?;

                let (fill, out_mode, payload) = process_surface_page(
                    pixels,
                    width,
                    height,
                    channels,
                    is_1bit,
                    dx_g.as_deref(),
                    dy_g.as_deref(),
                    trim_borders,
                    left_seam.as_deref(),
                    right_seam.as_deref(),
                );
                write_u8(&mut w, 0)?;
                w.write_all(&fill)?;
                write_u8(&mut w, out_mode)?;
                write_u32(&mut w, payload.len() as u32)?;
                w.write_all(&payload)?;
                w.flush()?;
            }
            OP_CLEAN_FRAME_BORDERS => {
                let width = read_u32(&mut r)? as usize;
                let height = read_u32(&mut r)? as usize;
                let channels = read_u8(&mut r)? as usize;
                let fill = [read_u8(&mut r)?, read_u8(&mut r)?, read_u8(&mut r)?];
                let mut pixels = vec![0u8; width * height * channels];
                r.read_exact(&mut pixels)?;
                let changed = clean_frame_borders_inplace(&mut pixels, width, height, channels, fill);
                write_u8(&mut w, 0)?;
                write_u32(&mut w, changed as u32)?;
                w.write_all(&pixels)?;
                w.flush()?;
            }
            OP_ENCODE_CCITT4 => {
                let width = read_u32(&mut r)? as usize;
                let height = read_u32(&mut r)? as usize;
                let threshold = read_u8(&mut r)?;
                let mut gray = vec![0u8; width * height];
                r.read_exact(&mut gray)?;
                let mut enc = Ccitt4Encoder::new(width, height);
                let mut row_bin = vec![1u8; width];
                for y in 0..height {
                    let srow = &gray[y * width..(y + 1) * width];
                    for x in 0..width {
                        row_bin[x] = if srow[x] >= threshold { 1 } else { 0 };
                    }
                    enc.encode_row(&row_bin);
                }
                let data = enc.finish();
                write_u8(&mut w, 0)?;
                write_u32(&mut w, data.len() as u32)?;
                w.write_all(&data)?;
                w.flush()?;
            }
            OP_DETECT_STAFF_CCITT4 => {
                let src_w = read_u32(&mut r)? as usize;
                let src_h = read_u32(&mut r)? as usize;
                let dst_w = read_u32(&mut r)? as usize;
                let dst_h = read_u32(&mut r)? as usize;
                let invert = read_u8(&mut r)? != 0;
                let has_fixed = read_u8(&mut r)? != 0;
                let fixed = read_f64(&mut r)?;
                let do_clean_borders = read_u8(&mut r)? != 0;
                let return_gray_mode = read_u8(&mut r)?; // 0=never, 1=always, 2=if clean_borders or potential tier-2
                let data_len = read_u32(&mut r)? as usize;
                let mut raw = vec![0u8; data_len];
                r.read_exact(&mut raw)?;

                match decode_ccitt4_downsampled(&raw, src_w, src_h, dst_w, dst_h, invert) {
                    Ok(mut gray) => {
                        let border_changed = if do_clean_borders {
                            clean_frame_borders_inplace(&mut gray, dst_w, dst_h, 1, [255, 255, 255])
                        } else {
                            0
                        };
                        let (profile, spacing, bbox) = detect_staff_geometry(
                            &gray,
                            dst_w,
                            dst_h,
                            if has_fixed { Some(fixed) } else { None },
                        );
                        let send_gray = match return_gray_mode {
                            1 => true,
                            2 => {
                                if do_clean_borders {
                                    true
                                } else if profile.len() >= 2 {
                                    let min_a = profile.iter().map(|r| r.angle).fold(f64::INFINITY, f64::min);
                                    let max_a = profile.iter().map(|r| r.angle).fold(f64::NEG_INFINITY, f64::max);
                                    let max_sag = profile.iter().map(|r| r.sag).fold(0.0f64, f64::max);
                                    (max_a - min_a) > 0.30 || max_sag >= 0.0014
                                } else {
                                    false
                                }
                            }
                            _ => false,
                        };
                        write_u8(&mut w, 0)?;
                        write_u32(&mut w, border_changed as u32)?;
                        write_f64(&mut w, spacing)?;
                        if let Some((x0, y0, x1, y1)) = bbox {
                            write_u8(&mut w, 1)?;
                            write_f64(&mut w, x0)?;
                            write_f64(&mut w, y0)?;
                            write_f64(&mut w, x1)?;
                            write_f64(&mut w, y1)?;
                        } else {
                            write_u8(&mut w, 0)?;
                        }
                        write_profile(&mut w, &profile)?;
                        write_u8(&mut w, if send_gray { 1 } else { 0 })?;
                        if send_gray {
                            w.write_all(&gray)?;
                        }
                        w.flush()?;
                    }
                    Err(_) => {
                        // Signal caller to fall back cleanly to MuPDF rendering
                        write_u8(&mut w, 2)?;
                        w.flush()?;
                    }
                }
            }
            OP_PROCESS_SURFACE_CCITT4 => {
                let width = read_u32(&mut r)? as usize;
                let height = read_u32(&mut r)? as usize;
                let invert = read_u8(&mut r)? != 0;
                let has_warp = read_u8(&mut r)? != 0;
                let trim_borders = read_u8(&mut r)? != 0;
                let left_len = read_u32(&mut r)? as usize;
                let right_len = read_u32(&mut r)? as usize;
                let (dx_g, dy_g) = if has_warp {
                    (Some(read_f32_vec(&mut r, 128 * 128)?), Some(read_f32_vec(&mut r, 128 * 128)?))
                } else {
                    (None, None)
                };
                let left_seam = if left_len > 0 {
                    Some(read_f32_vec(&mut r, left_len)?)
                } else {
                    None
                };
                let right_seam = if right_len > 0 {
                    Some(read_f32_vec(&mut r, right_len)?)
                } else {
                    None
                };
                let data_len = read_u32(&mut r)? as usize;
                let mut raw = vec![0u8; data_len];
                r.read_exact(&mut raw)?;

                match decode_ccitt4_to_u8(&raw, width, height, invert) {
                    Ok(pixels) => {
                        drop(raw);
                        let (fill, out_mode, payload) = process_surface_page(
                            pixels,
                            width,
                            height,
                            1,
                            true,
                            dx_g.as_deref(),
                            dy_g.as_deref(),
                            trim_borders,
                            left_seam.as_deref(),
                            right_seam.as_deref(),
                        );
                        write_u8(&mut w, 0)?;
                        w.write_all(&fill)?;
                        write_u8(&mut w, out_mode)?;
                        write_u32(&mut w, payload.len() as u32)?;
                        w.write_all(&payload)?;
                        w.flush()?;
                    }
                    Err(_) => {
                        write_u8(&mut w, 2)?;
                        w.flush()?;
                    }
                }
            }
            _ => {
                write_u8(&mut w, 1)?;
                w.flush()?;
                break;
            }
        }
    }
    Ok(())
}
