// SPDX-License-Identifier: GPL-3.0-or-later
// Local Apple Neural Engine (Vision) / Metal CoreImage bridge, CIE LAB Match Color,
// Select & Mask edge refinement / color decontamination, and Photoshop .abr brush extractor.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::process::Command;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CapturedWindowLayer {
    pub name: String,
    pub path: String,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CapturedDesktopResult {
    pub width: u32,
    pub height: u32,
    pub layers: Vec<CapturedWindowLayer>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AbrBrushTip {
    pub name: String,
    pub width: u32,
    pub height: u32,
    pub spacing: f32,
    pub data_url: String,
}

pub fn find_macos_helper() -> Option<PathBuf> {
    if let Ok(env_path) = std::env::var("AIMP_MACOS_HELPER") {
        let p = PathBuf::from(env_path);
        if p.is_file() {
            return Some(p);
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let bundled = dir.join("aimp-macos-helper");
            if bundled.is_file() {
                return Some(bundled);
            }
            // Walk up from target/debug or target/release into repo _build-ref/modernization
            for anc in dir.ancestors().take(6) {
                let dev = anc.join("_build-ref/modernization/aimp-macos-helper");
                if dev.is_file() {
                    return Some(dev);
                }
            }
        }
    }
    let fallback = PathBuf::from("/Users/marcovhv/projects/GIT/gimp/gimp-3.2.8/_build-ref/modernization/aimp-macos-helper");
    if fallback.is_file() {
        return Some(fallback);
    }
    None
}

pub fn run_macos_helper(args: &[&str]) -> Result<Value, String> {
    let helper = find_macos_helper().ok_or_else(|| {
        "Apple Vision / Metal helper (aimp-macos-helper) not found in bundle".to_string()
    })?;
    let out = Command::new(&helper)
        .args(args)
        .output()
        .map_err(|e| format!("Failed launching aimp-macos-helper: {e}"))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr);
        return Err(format!("aimp-macos-helper failed: {}", stderr.trim()));
    }
    let stdout = String::from_utf8_lossy(&out.stdout);
    serde_json::from_str::<Value>(stdout.trim())
        .map_err(|e| format!("Invalid JSON from aimp-macos-helper: {e} ({stdout})"))
}

// --- Pure-Rust CIE L*a*b* Reinhard Match Color ---

fn srgb_to_linear(c: f64) -> f64 {
    if c <= 0.04045 {
        c / 12.92
    } else {
        ((c + 0.055) / 1.055).powf(2.4)
    }
}

fn linear_to_srgb(c: f64) -> f64 {
    let v = c.clamp(0.0, 1.0);
    if v <= 0.0031308 {
        v * 12.92
    } else {
        1.055 * v.powf(1.0 / 2.4) - 0.055
    }
}

fn rgb_to_lab(r8: u8, g8: u8, b8: u8) -> (f64, f64, f64) {
    let r = srgb_to_linear(r8 as f64 / 255.0);
    let g = srgb_to_linear(g8 as f64 / 255.0);
    let b = srgb_to_linear(b8 as f64 / 255.0);
    let x = (r * 0.4124564 + g * 0.3575761 + b * 0.1804375) / 0.95047;
    let y = (r * 0.2126729 + g * 0.7151522 + b * 0.0721750) / 1.00000;
    let z = (r * 0.0193339 + g * 0.1191920 + b * 0.9503041) / 1.08883;
    let f = |t: f64| {
        if t > 0.008856 {
            t.cbrt()
        } else {
            7.787 * t + 16.0 / 116.0
        }
    };
    let fx = f(x);
    let fy = f(y);
    let fz = f(z);
    (116.0 * fy - 16.0, 500.0 * (fx - fy), 200.0 * (fy - fz))
}

fn lab_to_rgb(l: f64, a: f64, b: f64) -> (u8, u8, u8) {
    let fy = (l + 16.0) / 116.0;
    let fx = a / 500.0 + fy;
    let fz = fy - b / 200.0;
    let finv = |t: f64| {
        let t3 = t * t * t;
        if t3 > 0.008856 {
            t3
        } else {
            (t - 16.0 / 116.0) / 7.787
        }
    };
    let x = finv(fx) * 0.95047;
    let y = finv(fy) * 1.00000;
    let z = finv(fz) * 1.08883;
    let r = x * 3.2404542 + y * -1.5371385 + z * -0.4985314;
    let g = x * -0.9692660 + y * 1.8760108 + z * 0.0415560;
    let bl = x * 0.0556434 + y * -0.2040259 + z * 1.0572252;
    (
        (linear_to_srgb(r) * 255.0).round().clamp(0.0, 255.0) as u8,
        (linear_to_srgb(g) * 255.0).round().clamp(0.0, 255.0) as u8,
        (linear_to_srgb(bl) * 255.0).round().clamp(0.0, 255.0) as u8,
    )
}

fn lab_stats(rgba: &[u8]) -> ([f64; 3], [f64; 3]) {
    let mut sum = [0.0f64; 3];
    let mut sum_sq = [0.0f64; 3];
    let mut count = 0.0f64;
    for px in rgba.chunks_exact(4) {
        if px[3] < 16 {
            continue;
        }
        let (l, a, b) = rgb_to_lab(px[0], px[1], px[2]);
        sum[0] += l;
        sum[1] += a;
        sum[2] += b;
        sum_sq[0] += l * l;
        sum_sq[1] += a * a;
        sum_sq[2] += b * b;
        count += 1.0;
    }
    if count < 1.0 {
        return ([50.0, 0.0, 0.0], [1.0, 1.0, 1.0]);
    }
    let mut mean = [0.0; 3];
    let mut std = [1.0; 3];
    for c in 0..3 {
        mean[c] = sum[c] / count;
        let var = (sum_sq[c] / count - mean[c] * mean[c]).max(1e-4);
        std[c] = var.sqrt();
    }
    (mean, std)
}

/// Transfers CIE L*a*b* color mood (mean + spread) from `ref_rgba` onto `src_rgba` in-place.
pub fn reinhard_match_color_rgba(src_rgba: &mut [u8], ref_rgba: &[u8], strength: f32) {
    let mix = (strength as f64).clamp(0.0, 1.0);
    let (s_mean, s_std) = lab_stats(src_rgba);
    let (r_mean, r_std) = lab_stats(ref_rgba);

    // Prevent extreme chromatic blow-up on near-monochrome inputs
    let ratio = [
        (r_std[0] / s_std[0]).clamp(0.35, 2.5),
        (r_std[1] / s_std[1]).clamp(0.25, 2.5),
        (r_std[2] / s_std[2]).clamp(0.25, 2.5),
    ];

    for px in src_rgba.chunks_exact_mut(4) {
        if px[3] == 0 {
            continue;
        }
        let (l, a, b) = rgb_to_lab(px[0], px[1], px[2]);
        let nl = (l - s_mean[0]) * ratio[0] + r_mean[0];
        let na = (a - s_mean[1]) * ratio[1] + r_mean[1];
        let nb = (b - s_mean[2]) * ratio[2] + r_mean[2];
        let (tr, tg, tb) = lab_to_rgb(nl, na, nb);
        px[0] = (px[0] as f64 * (1.0 - mix) + tr as f64 * mix).round().clamp(0.0, 255.0) as u8;
        px[1] = (px[1] as f64 * (1.0 - mix) + tg as f64 * mix).round().clamp(0.0, 255.0) as u8;
        px[2] = (px[2] as f64 * (1.0 - mix) + tb as f64 * mix).round().clamp(0.0, 255.0) as u8;
    }
}

// --- Pure-Rust Select & Mask / Refine Edge & Foreground Color Decontamination ---

fn blur_f32_separable(src: &[f32], w: usize, h: usize, radius: usize) -> Vec<f32> {
    if radius == 0 || w <= 1 || h <= 1 {
        return src.to_vec();
    }
    let mut cur = src.to_vec();
    let mut tmp = vec![0.0f32; w * h];
    let mut out = vec![0.0f32; w * h];
    let r = ((radius as f32) * 0.58).round().max(1.0) as isize;
    let inv = 1.0 / (2 * r + 1) as f32;

    for _pass in 0..3 {
        for y in 0..h {
            let row = &cur[y * w..(y + 1) * w];
            let mut acc = 0.0f32;
            for x in -r..=r {
                acc += row[x.clamp(0, w as isize - 1) as usize];
            }
            for x in 0..w {
                tmp[y * w + x] = acc * inv;
                let add_x = (x as isize + r + 1).clamp(0, w as isize - 1) as usize;
                let sub_x = (x as isize - r).clamp(0, w as isize - 1) as usize;
                acc += row[add_x] - row[sub_x];
            }
        }
        for x in 0..w {
            let mut acc = 0.0f32;
            for y in -r..=r {
                acc += tmp[y.clamp(0, h as isize - 1) as usize * w + x];
            }
            for y in 0..h {
                out[y * w + x] = acc * inv;
                let add_y = (y as isize + r + 1).clamp(0, h as isize - 1) as usize;
                let sub_y = (y as isize - r).clamp(0, h as isize - 1) as usize;
                acc += tmp[add_y * w + x] - tmp[sub_y * w + x];
            }
        }
        cur.copy_from_slice(&out);
    }
    out
}

/// Refines a 0..255 matte with Smooth, Shift Edge (-1..+1), Contrast (0..1), Feather (px),
/// and optional foreground edge color decontamination on `src_rgba`.
pub fn refine_matte_and_decontaminate(
    src_rgba: &mut [u8],
    matte_gray: &[u8],
    w: usize,
    h: usize,
    smooth_px: f32,
    feather_px: f32,
    contrast: f32,
    shift_edge: f32,
    decontaminate: f32,
) -> Vec<u8> {
    let n = w * h;
    let mut m: Vec<f32> = matte_gray.iter().take(n).map(|&v| v as f32 / 255.0).collect();
    if m.len() < n {
        m.resize(n, 0.0);
    }

    // 1. Smooth jagged mask edges
    if smooth_px >= 0.5 {
        m = blur_f32_separable(&m, w, h, smooth_px.round() as usize);
    }

    // 2. Shift Edge (-1.0 shrink / erode .. +1.0 expand / dilate)
    if shift_edge.abs() > 0.01 {
        let spread = (shift_edge.abs() * 14.0).round().max(1.0) as usize;
        let blurred = blur_f32_separable(&m, w, h, spread);
        let bias = shift_edge * 0.45;
        for i in 0..n {
            m[i] = (blurred[i] + bias).clamp(0.0, 1.0);
        }
    }

    // 3. Contrast push around 0.5 midpoint
    if contrast > 0.01 {
        let gain = 1.0 + contrast.clamp(0.0, 1.0) * 6.0;
        for v in &mut m {
            *v = ((*v - 0.5) * gain + 0.5).clamp(0.0, 1.0);
        }
    }

    // 4. Feather
    if feather_px >= 0.5 {
        m = blur_f32_separable(&m, w, h, feather_px.round() as usize);
    }

    // 5. Edge color decontamination: pull semi-transparent hair/edge RGB toward nearby opaque core
    let decon = decontaminate.clamp(0.0, 1.0);
    if decon > 0.01 && src_rgba.len() >= n * 4 {
        let mut core_r = vec![0.0f32; n];
        let mut core_g = vec![0.0f32; n];
        let mut core_b = vec![0.0f32; n];
        let mut core_w = vec![0.0f32; n];
        for i in 0..n {
            let wt = if m[i] > 0.85 { 1.0 } else { 0.0 };
            core_w[i] = wt;
            core_r[i] = src_rgba[i * 4] as f32 * wt;
            core_g[i] = src_rgba[i * 4 + 1] as f32 * wt;
            core_b[i] = src_rgba[i * 4 + 2] as f32 * wt;
        }
        let rad = 8usize;
        let br = blur_f32_separable(&core_r, w, h, rad);
        let bg = blur_f32_separable(&core_g, w, h, rad);
        let bb = blur_f32_separable(&core_b, w, h, rad);
        let bw = blur_f32_separable(&core_w, w, h, rad);
        for i in 0..n {
            if m[i] > 0.02 && m[i] < 0.88 && bw[i] > 0.01 {
                let edge_factor = (1.0 - m[i]) * decon;
                let nr = br[i] / bw[i];
                let ng = bg[i] / bw[i];
                let nb = bb[i] / bw[i];
                src_rgba[i * 4] = (src_rgba[i * 4] as f32 * (1.0 - edge_factor) + nr * edge_factor)
                    .round()
                    .clamp(0.0, 255.0) as u8;
                src_rgba[i * 4 + 1] = (src_rgba[i * 4 + 1] as f32 * (1.0 - edge_factor) + ng * edge_factor)
                    .round()
                    .clamp(0.0, 255.0) as u8;
                src_rgba[i * 4 + 2] = (src_rgba[i * 4 + 2] as f32 * (1.0 - edge_factor) + nb * edge_factor)
                    .round()
                    .clamp(0.0, 255.0) as u8;
            }
        }
    }

    m.into_iter()
        .map(|v| (v * 255.0).round().clamp(0.0, 255.0) as u8)
        .collect()
}

// --- Pure-Rust Adobe Photoshop .abr Brush Pack Parser (v1/v2 & v6+ 8BIM samp) ---

fn read_u16_be(data: &[u8], off: &mut usize) -> Option<u16> {
    let b = data.get(*off..*off + 2)?;
    *off += 2;
    Some(u16::from_be_bytes([b[0], b[1]]))
}

fn read_u32_be(data: &[u8], off: &mut usize) -> Option<u32> {
    let b = data.get(*off..*off + 4)?;
    *off += 4;
    Some(u32::from_be_bytes([b[0], b[1], b[2], b[3]]))
}

fn read_i32_be(data: &[u8], off: &mut usize) -> Option<i32> {
    Some(read_u32_be(data, off)? as i32)
}

fn unpack_packbits_row(src: &[u8], expected: usize) -> Vec<u8> {
    let mut out = Vec::with_capacity(expected);
    let mut i = 0;
    while i < src.len() && out.len() < expected {
        let n = src[i] as i8;
        i += 1;
        if n >= 0 {
            let count = (n as usize + 1).min(expected - out.len());
            let avail = src.len().saturating_sub(i);
            let take = count.min(avail);
            out.extend_from_slice(&src[i..i + take]);
            i += take;
        } else if n != -128 {
            let count = ((-n) as usize + 1).min(expected - out.len());
            if let Some(&val) = src.get(i) {
                out.resize(out.len() + count, val);
                i += 1;
            }
        }
    }
    out.resize(expected, 0);
    out
}

fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((input.len() + 2) / 3 * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let v = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((v >> 18) & 63) as usize] as char);
        out.push(TABLE[((v >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 { TABLE[((v >> 6) & 63) as usize] as char } else { '=' });
        out.push(if chunk.len() > 2 { TABLE[(v & 63) as usize] as char } else { '=' });
    }
    out
}

fn gray_tip_to_data_url(gray: &[u8], w: u32, h: u32) -> Result<String, String> {
    // Downscale huge brush tips > 256px cleanly to <= 256px for snappy canvas stamping
    let max_dim = 256u32;
    let (ow, oh, sampled) = if w > max_dim || h > max_dim {
        let scale = (max_dim as f32 / w.max(h) as f32).min(1.0);
        let nw = ((w as f32 * scale).round() as u32).max(1);
        let nh = ((h as f32 * scale).round() as u32).max(1);
        let mut out = vec![0u8; (nw * nh) as usize];
        for y in 0..nh {
            let sy = ((y as f32 / nh as f32) * h as f32).min((h - 1) as f32) as u32;
            for x in 0..nw {
                let sx = ((x as f32 / nw as f32) * w as f32).min((w - 1) as f32) as u32;
                out[(y * nw + x) as usize] = gray[(sy * w + sx) as usize];
            }
        }
        (nw, nh, out)
    } else {
        (w, h, gray.to_vec())
    };
    let mut rgba = vec![255u8; (ow * oh * 4) as usize];
    for (i, &a) in sampled.iter().enumerate() {
        rgba[i * 4 + 0] = 255;
        rgba[i * 4 + 1] = 255;
        rgba[i * 4 + 2] = 255;
        rgba[i * 4 + 3] = a;
    }
    let png = crate::formats::encode_rgba_png(ow, oh, &rgba);
    Ok(format!("data:image/png;base64,{}", encode_base64(&png)))
}

fn decode_abr_image_block(
    data: &[u8],
    start: usize,
    end: usize,
    w: u32,
    h: u32,
    depth: u16,
    compression: u8,
) -> Option<Vec<u8>> {
    let bw = w as usize;
    let bh = h as usize;
    if bw == 0 || bh == 0 || bw > 4096 || bh > 4096 {
        return None;
    }
    let row_bytes = if depth == 16 { bw * 2 } else { bw };
    let mut off = start;
    let mut raw = vec![0u8; bw * bh];
    if compression == 0 {
        for y in 0..bh {
            let slice = data.get(off..off + row_bytes)?;
            off += row_bytes;
            if depth == 16 {
                for x in 0..bw {
                    raw[y * bw + x] = slice[x * 2];
                }
            } else {
                raw[y * bw..(y + 1) * bw].copy_from_slice(slice);
            }
        }
    } else if compression == 1 {
        let mut counts = Vec::with_capacity(bh);
        for _ in 0..bh {
            counts.push(read_u16_be(data, &mut off)? as usize);
        }
        for (y, &cnt) in counts.iter().enumerate() {
            if off + cnt > end {
                return None;
            }
            let row = unpack_packbits_row(&data[off..off + cnt], row_bytes);
            off += cnt;
            if depth == 16 {
                for x in 0..bw {
                    raw[y * bw + x] = row[x * 2];
                }
            } else {
                raw[y * bw..(y + 1) * bw].copy_from_slice(&row[..bw]);
            }
        }
    } else {
        return None;
    }
    Some(raw)
}

pub fn parse_abr_brushes(path: &Path) -> Result<Vec<AbrBrushTip>, String> {
    let data = std::fs::read(path).map_err(|e| format!("Failed reading .abr file: {e}"))?;
    if data.len() < 4 {
        return Err("Invalid .abr file (too short)".into());
    }
    let mut off = 0usize;
    let version = read_u16_be(&data, &mut off).ok_or("Missing ABR version")?;
    let sub_or_count = read_u16_be(&data, &mut off).ok_or("Missing ABR header")?;
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Brush");
    let mut tips = Vec::new();

    if version == 1 || version == 2 {
        // Legacy ABR v1/v2 format
        let count = sub_or_count as usize;
        for idx in 0..count.min(48) {
            let brush_type = match read_u16_be(&data, &mut off) {
                Some(v) => v,
                None => break,
            };
            let brush_size = match read_u32_be(&data, &mut off) {
                Some(v) => v as usize,
                None => break,
            };
            let next_off = (off + brush_size).min(data.len());
            if brush_type == 2 && brush_size > 24 {
                let mut cur = off;
                cur += 4; // misc
                let spacing = read_u16_be(&data, &mut cur).unwrap_or(25) as f32 / 100.0;
                let mut name = format!("{stem} {}", idx + 1);
                if version == 2 {
                    if let Some(name_len) = read_u32_be(&data, &mut cur) {
                        let byte_len = (name_len as usize).saturating_mul(2);
                        if cur + byte_len <= next_off {
                            let utf16: Vec<u16> = data[cur..cur + byte_len]
                                .chunks_exact(2)
                                .map(|c| u16::from_be_bytes([c[0], c[1]]))
                                .take_while(|&v| v != 0)
                                .collect();
                            let decoded = String::from_utf16_lossy(&utf16).trim().to_string();
                            if !decoded.is_empty() {
                                name = decoded;
                            }
                            cur += byte_len;
                        }
                    }
                }
                cur += 1; // antialias
                cur += 8; // short bounds
                if let (Some(top), Some(left), Some(bottom), Some(right), Some(depth)) = (
                    read_i32_be(&data, &mut cur),
                    read_i32_be(&data, &mut cur),
                    read_i32_be(&data, &mut cur),
                    read_i32_be(&data, &mut cur),
                    read_u16_be(&data, &mut cur),
                ) {
                    let compression = data.get(cur).copied().unwrap_or(0);
                    cur += 1;
                    let w = (right - left).max(0) as u32;
                    let h = (bottom - top).max(0) as u32;
                    if let Some(gray) = decode_abr_image_block(&data, cur, next_off, w, h, depth, compression) {
                        if let Ok(url) = gray_tip_to_data_url(&gray, w, h) {
                            tips.push(AbrBrushTip {
                                name,
                                width: w.min(256),
                                height: h.min(256),
                                spacing: spacing.clamp(0.05, 2.0),
                                data_url: url,
                            });
                        }
                    }
                }
            }
            off = next_off;
        }
    } else if version >= 6 {
        // Modern ABR v6..v10: 8BIM sections containing "samp" sampled brush tips
        let subver = sub_or_count;
        while off + 12 <= data.len() {
            if &data[off..off + 4] != b"8BIM" {
                break;
            }
            let tag = &data[off + 4..off + 8];
            let sec_len = u32::from_be_bytes([data[off + 8], data[off + 9], data[off + 10], data[off + 11]]) as usize;
            off += 12;
            let sec_end = (off + sec_len).min(data.len());
            if tag == b"samp" {
                let mut cur = off;
                let mut idx = 0usize;
                while cur + 4 <= sec_end && tips.len() < 48 {
                    let bsize = match read_u32_be(&data, &mut cur) {
                        Some(v) => v as usize,
                        None => break,
                    };
                    let padded = (bsize + 3) & !3;
                    let bend = (cur + bsize).min(sec_end);
                    let next_brush = (cur + padded).min(sec_end);
                    // Skip Pascal string key (37 bytes typical in v6.1/6.2)
                    if let Some(&key_len) = data.get(cur) {
                        let mut p = cur + 1 + key_len as usize;
                        if subver == 1 {
                            p += 10;
                        } else {
                            // v6.2: 264 bytes of sampled header before bounds
                            p = cur + 1 + key_len as usize + 264;
                        }
                        if p + 19 <= bend {
                            if let (Some(top), Some(left), Some(bottom), Some(right), Some(depth)) = (
                                read_i32_be(&data, &mut p),
                                read_i32_be(&data, &mut p),
                                read_i32_be(&data, &mut p),
                                read_i32_be(&data, &mut p),
                                read_u16_be(&data, &mut p),
                            ) {
                                let compression = data.get(p).copied().unwrap_or(0);
                                p += 1;
                                let w = (right - left).max(0) as u32;
                                let h = (bottom - top).max(0) as u32;
                                if w >= 2 && h >= 2 && w <= 4096 && h <= 4096 {
                                    if let Some(gray) = decode_abr_image_block(&data, p, bend, w, h, depth, compression) {
                                        idx += 1;
                                        if let Ok(url) = gray_tip_to_data_url(&gray, w, h) {
                                            tips.push(AbrBrushTip {
                                                name: format!("{stem} Tip {idx}"),
                                                width: w.min(256),
                                                height: h.min(256),
                                                spacing: 0.2,
                                                data_url: url,
                                            });
                                        }
                                    }
                                }
                            }
                        }
                    }
                    cur = next_brush;
                }
            }
            off = sec_end;
        }
    }

    if tips.is_empty() {
        return Err("No sampled brush tips found in this .abr file".into());
    }
    Ok(tips)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reinhard_match_color_shifts_palette_toward_reference() {
        // Cool blue source image
        let mut src = vec![0u8; 16 * 16 * 4];
        for px in src.chunks_exact_mut(4) {
            px.copy_from_slice(&[35, 85, 195, 255]);
        }
        // Warm amber reference image
        let mut reference = vec![0u8; 16 * 16 * 4];
        for px in reference.chunks_exact_mut(4) {
            px.copy_from_slice(&[220, 140, 45, 255]);
        }
        reinhard_match_color_rgba(&mut src, &reference, 1.0);
        // After transfer, red must strongly exceed blue
        assert!(src[0] > src[2] + 80, "Expected warm shift, got {:?}", &src[..4]);
    }

    #[test]
    fn refine_matte_shifts_edge_and_decontaminates_halo() {
        let w = 24usize;
        let h = 24usize;
        let mut rgba = vec![0u8; w * h * 4];
        let mut matte = vec![0u8; w * h];
        for y in 0..h {
            for x in 0..w {
                let i = y * w + x;
                let inside = x >= 6 && x < 18 && y >= 6 && y < 18;
                let border = (x == 5 || x == 18 || y == 5 || y == 18) && x >= 5 && x <= 18 && y >= 5 && y <= 18;
                if inside {
                    rgba[i * 4..i * 4 + 4].copy_from_slice(&[200, 50, 50, 255]);
                    matte[i] = 255;
                } else if border {
                    // Green screen halo on semi-transparent edge
                    rgba[i * 4..i * 4 + 4].copy_from_slice(&[20, 220, 20, 255]);
                    matte[i] = 128;
                } else {
                    rgba[i * 4..i * 4 + 4].copy_from_slice(&[0, 255, 0, 255]);
                }
            }
        }
        let refined = refine_matte_and_decontaminate(&mut rgba, &matte, w, h, 1.0, 1.0, 0.2, 0.0, 0.9);
        assert_eq!(refined.len(), w * h);
        // Check a border pixel lost green halo and shifted toward red subject
        let bi = (5 * w + 12) * 4;
        assert!(rgba[bi] > 40 && rgba[bi + 1] < 210, "Expected decontaminated edge, got {:?}", &rgba[bi..bi + 4]);
    }

    #[test]
    fn parses_synthetic_abr_v1_sampled_brush() {
        let mut abr = Vec::new();
        abr.extend_from_slice(&1u16.to_be_bytes()); // v1
        abr.extend_from_slice(&1u16.to_be_bytes()); // 1 brush
        abr.extend_from_slice(&2u16.to_be_bytes()); // sampled brush
        let mut body = Vec::new();
        body.extend_from_slice(&0u32.to_be_bytes()); // misc
        body.extend_from_slice(&25u16.to_be_bytes()); // spacing 25%
        body.push(1); // antialias
        body.extend_from_slice(&[0u8; 8]); // short bounds
        body.extend_from_slice(&0i32.to_be_bytes()); // top
        body.extend_from_slice(&0i32.to_be_bytes()); // left
        body.extend_from_slice(&8i32.to_be_bytes()); // bottom
        body.extend_from_slice(&8i32.to_be_bytes()); // right
        body.extend_from_slice(&8u16.to_be_bytes()); // 8-bit depth
        body.push(0); // raw uncompressed
        body.extend_from_slice(&[200u8; 64]); // 8x8 pixels
        abr.extend_from_slice(&(body.len() as u32).to_be_bytes());
        abr.extend_from_slice(&body);

        let tmp = std::env::temp_dir().join("aimp-test-v1.abr");
        std::fs::write(&tmp, &abr).unwrap();
        let tips = parse_abr_brushes(&tmp).expect("parse abr");
        let _ = std::fs::remove_file(&tmp);
        assert_eq!(tips.len(), 1);
        assert_eq!(tips[0].width, 8);
        assert!(tips[0].data_url.starts_with("data:image/png;base64,"));
    }
}
