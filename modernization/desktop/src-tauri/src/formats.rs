use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportedPsdLayer {
    pub name: String,
    pub png_path: String,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub opacity: f64,
    pub visible: bool,
    pub mode: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalImportResult {
    pub kind: String, // "raster" | "psd-layers"
    pub name: String,
    pub width: u32,
    pub height: u32,
    pub raster_path: Option<String>,
    pub layers: Vec<ImportedPsdLayer>,
    pub format_label: String,
}

#[derive(Debug, Clone)]
pub struct PsdExportLayer {
    pub name: String,
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub opacity: f64,
    pub visible: bool,
    pub mode: String,
    pub rgba: Vec<u8>,
}

fn crc32(data: &[u8]) -> u32 {
    let mut crc: u32 = 0xFFFF_FFFF;
    for &b in data {
        crc ^= b as u32;
        for _ in 0..8 {
            if (crc & 1) != 0 {
                crc = (crc >> 1) ^ 0xEDB8_8320;
            } else {
                crc >>= 1;
            }
        }
    }
    !crc
}

fn adler32(data: &[u8]) -> u32 {
    let mut a: u32 = 1;
    let mut b: u32 = 0;
    for &byte in data {
        a = (a + byte as u32) % 65521;
        b = (b + a) % 65521;
    }
    (b << 16) | a
}

fn push_png_chunk(out: &mut Vec<u8>, kind: &[u8; 4], payload: &[u8]) {
    out.extend_from_slice(&(payload.len() as u32).to_be_bytes());
    let start = out.len();
    out.extend_from_slice(kind);
    out.extend_from_slice(payload);
    let c = crc32(&out[start..]);
    out.extend_from_slice(&c.to_be_bytes());
}

/// Zero-dependency standard RGBA8 PNG encoder using valid zlib stored blocks.
pub fn encode_rgba_png(width: u32, height: u32, rgba: &[u8]) -> Vec<u8> {
    let row_bytes = (width as usize) * 4;
    let mut raw = Vec::with_capacity((row_bytes + 1) * (height as usize));
    for y in 0..(height as usize) {
        raw.push(0u8);
        let row_start = y * row_bytes;
        raw.extend_from_slice(&rgba[row_start..row_start + row_bytes]);
    }

    let mut zlib = Vec::with_capacity(raw.len() + (raw.len() / 65535 + 1) * 5 + 6);
    zlib.push(0x78);
    zlib.push(0x01);
    let mut offset = 0usize;
    while offset < raw.len() {
        let chunk_len = (raw.len() - offset).min(65535);
        let is_final = offset + chunk_len >= raw.len();
        zlib.push(if is_final { 0x01 } else { 0x00 });
        let len16 = chunk_len as u16;
        zlib.extend_from_slice(&len16.to_le_bytes());
        zlib.extend_from_slice(&(!len16).to_le_bytes());
        zlib.extend_from_slice(&raw[offset..offset + chunk_len]);
        offset += chunk_len;
    }
    zlib.extend_from_slice(&adler32(&raw).to_be_bytes());

    let mut png = Vec::with_capacity(zlib.len() + 64);
    png.extend_from_slice(&[137, 80, 78, 71, 13, 10, 26, 10]);

    let mut ihdr = Vec::with_capacity(13);
    ihdr.extend_from_slice(&width.to_be_bytes());
    ihdr.extend_from_slice(&height.to_be_bytes());
    ihdr.push(8);
    ihdr.push(6);
    ihdr.push(0);
    ihdr.push(0);
    ihdr.push(0);
    push_png_chunk(&mut png, b"IHDR", &ihdr);
    push_png_chunk(&mut png, b"IDAT", &zlib);
    push_png_chunk(&mut png, b"IEND", &[]);
    png
}

/// Decodes standard images (PNG, JPEG, WebP, GIF, BMP) in pure Rust across all platforms,
/// with automatic fallback to Apple ImageIO (`aimp-macos-helper`) on macOS for HEIC/RAW/TIFF.
pub fn decode_png_to_rgba(path: &Path) -> Result<(u32, u32, Vec<u8>), String> {
    if let Ok(img) = image::open(path) {
        let rgba = img.to_rgba8();
        let (w, h) = rgba.dimensions();
        return Ok((w, h, rgba.into_raw()));
    }
    #[cfg(target_os = "macos")]
    {
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let tmp = std::env::temp_dir().join(format!("aimp-dec-{ts}.rgba"));
        let meta = crate::vision::run_macos_helper(&[
            "decode-rgba",
            &path.to_string_lossy(),
            &tmp.to_string_lossy(),
        ])?;
        let w = meta.get("width").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
        let h = meta.get("height").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
        let bytes = std::fs::read(&tmp).map_err(|e| format!("Failed reading decoded RGBA: {e}"))?;
        let _ = std::fs::remove_file(&tmp);
        return Ok((w, h, bytes));
    }
    #[cfg(not(target_os = "macos"))]
    {
        Err(format!("Failed decoding image at {}", path.display()))
    }
}

/// Zero-dependency standard RGBA8 PNG writer using valid zlib stored blocks.
pub fn write_rgba_png(path: &Path, width: u32, height: u32, rgba: &[u8]) -> Result<(), String> {
    if width == 0 || height == 0 {
        return Err("PNG dimensions must be positive".into());
    }
    let expected = (width as usize) * (height as usize) * 4;
    if rgba.len() < expected {
        return Err(format!(
            "RGBA buffer too small: got {}, expected {}",
            rgba.len(),
            expected
        ));
    }
    let png = encode_rgba_png(width, height, &rgba[..expected]);

    fs::write(path, &png).map_err(|e| format!("Failed to write PNG: {e}"))
}

fn packbits_encode(row: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(row.len() + row.len() / 64 + 2);
    let n = row.len();
    let mut i = 0;
    while i < n {
        // Check for run of >= 3 identical bytes
        let mut run_len = 1;
        while i + run_len < n && run_len < 128 && row[i + run_len] == row[i] {
            run_len += 1;
        }
        if run_len >= 3 {
            out.push((257 - run_len) as u8);
            out.push(row[i]);
            i += run_len;
        } else {
            let lit_start = i;
            let mut lit_len = 0;
            while i + lit_len < n && lit_len < 128 {
                if i + lit_len + 2 < n
                    && row[i + lit_len] == row[i + lit_len + 1]
                    && row[i + lit_len] == row[i + lit_len + 2]
                {
                    break;
                }
                lit_len += 1;
            }
            if lit_len == 0 {
                lit_len = 1;
            }
            out.push((lit_len - 1) as u8);
            out.extend_from_slice(&row[lit_start..lit_start + lit_len]);
            i += lit_len;
        }
    }
    out
}

fn packbits_decode(src: &[u8], expected: usize) -> Vec<u8> {
    let mut out = Vec::with_capacity(expected);
    let mut i = 0;
    while i < src.len() && out.len() < expected {
        let header = src[i] as i8;
        i += 1;
        if header >= 0 {
            let count = (header as usize) + 1;
            let end = (i + count).min(src.len());
            let take = (expected - out.len()).min(end - i);
            out.extend_from_slice(&src[i..i + take]);
            i = end;
        } else if header != -128 {
            let count = (1 - (header as i32)) as usize;
            if i >= src.len() {
                break;
            }
            let val = src[i];
            i += 1;
            let take = (expected - out.len()).min(count);
            out.resize(out.len() + take, val);
        }
    }
    if out.len() < expected {
        out.resize(expected, 0);
    }
    out
}

fn gimp_mode_to_psd_key(mode: &str) -> [u8; 4] {
    match mode {
        "multiply" | "multiply-legacy" => *b"mul ",
        "screen" | "screen-legacy" => *b"scrn",
        "overlay" | "overlay-legacy" => *b"over",
        "darken-only" | "darken-only-legacy" => *b"dark",
        "lighten-only" | "lighten-only-legacy" => *b"lite",
        "difference" | "difference-legacy" => *b"diff",
        "exclusion" => *b"smud",
        "softlight" | "softlight-legacy" => *b"sLit",
        "hardlight" | "hardlight-legacy" => *b"hLit",
        "vivid-light" => *b"vLit",
        "linear-light" => *b"lLit",
        "pin-light" => *b"pLit",
        "dodge" | "dodge-legacy" => *b"div ",
        "burn" | "burn-legacy" => *b"idiv",
        "linear-burn" => *b"lbrn",
        "hsl-hue" | "hsv-hue-legacy" => *b"hue ",
        "hsl-saturation" | "hsv-saturation-legacy" => *b"sat ",
        "hsl-color" | "hsl-color-legacy" => *b"colr",
        "lch-lightness" | "hsv-value-legacy" => *b"lum ",
        "dissolve" => *b"diss",
        _ => *b"norm",
    }
}

fn psd_key_to_gimp_mode(key: &[u8]) -> &'static str {
    match key {
        b"mul " => "multiply",
        b"scrn" => "screen",
        b"over" => "overlay",
        b"dark" => "darken-only",
        b"lite" => "lighten-only",
        b"diff" => "difference",
        b"smud" => "exclusion",
        b"sLit" => "softlight",
        b"hLit" => "hardlight",
        b"vLit" => "vivid-light",
        b"lLit" => "linear-light",
        b"pLit" => "pin-light",
        b"div " => "dodge",
        b"idiv" => "burn",
        b"lbrn" => "linear-burn",
        b"hue " => "hsl-hue",
        b"sat " => "hsl-saturation",
        b"colr" => "hsl-color",
        b"lum " => "lch-lightness",
        b"diss" => "dissolve",
        _ => "normal",
    }
}

fn encode_plane_rle(plane: &[u8], width: usize, height: usize) -> Vec<u8> {
    let mut row_lens = Vec::with_capacity(height);
    let mut encoded_rows = Vec::with_capacity(plane.len() / 2 + 64);
    for y in 0..height {
        let row = &plane[y * width..(y + 1) * width];
        let enc = packbits_encode(row);
        row_lens.push(enc.len() as u16);
        encoded_rows.extend_from_slice(&enc);
    }
    let mut out = Vec::with_capacity(2 + height * 2 + encoded_rows.len());
    out.extend_from_slice(&1u16.to_be_bytes()); // Compression = 1 (PackBits RLE)
    for l in row_lens {
        out.extend_from_slice(&l.to_be_bytes());
    }
    out.extend_from_slice(&encoded_rows);
    out
}

/// Write a spec-compliant Adobe Photoshop `.psd` file with individual layers + composite preview.
/// Layers should be passed in Photoshop bottom-to-top order (index 0 = bottommost layer).
pub fn write_psd_multilayer(
    dest: &Path,
    width: u32,
    height: u32,
    layers: &[PsdExportLayer],
    composite_rgba: &[u8],
) -> Result<(), String> {
    if width == 0 || height == 0 || width > 30000 || height > 30000 {
        return Err("PSD dimensions must be between 1 and 30,000 px".into());
    }
    let comp_expected = (width as usize) * (height as usize) * 4;
    if composite_rgba.len() < comp_expected {
        return Err("Composite RGBA buffer is too small for PSD export".into());
    }

    let mut psd = Vec::new();
    // 1. File Header (26 bytes)
    psd.extend_from_slice(b"8BPS");
    psd.extend_from_slice(&1u16.to_be_bytes()); // Version 1 (PSD)
    psd.extend_from_slice(&[0u8; 6]); // Reserved
    psd.extend_from_slice(&4u16.to_be_bytes()); // Channels: RGBA
    psd.extend_from_slice(&height.to_be_bytes());
    psd.extend_from_slice(&width.to_be_bytes());
    psd.extend_from_slice(&8u16.to_be_bytes()); // 8 bits per channel
    psd.extend_from_slice(&3u16.to_be_bytes()); // Color mode: RGB (3)

    // 2. Color Mode Data Section (empty for RGB)
    psd.extend_from_slice(&0u32.to_be_bytes());

    // 3. Image Resources Section (empty)
    psd.extend_from_slice(&0u32.to_be_bytes());

    // 4. Layer and Mask Information Section
    let mut layer_info = Vec::new();
    let layer_count = layers.len() as i16;
    // Negative layer count indicates first alpha channel in merged data contains transparency
    layer_info.extend_from_slice(&(-layer_count).to_be_bytes());

    let mut all_channel_blobs: Vec<Vec<u8>> = Vec::with_capacity(layers.len() * 4);
    for layer in layers {
        let lw = layer.width as usize;
        let lh = layer.height as usize;
        let npix = lw * lh;
        let mut r_plane = vec![0u8; npix];
        let mut g_plane = vec![0u8; npix];
        let mut b_plane = vec![0u8; npix];
        let mut a_plane = vec![255u8; npix];
        for i in 0..npix {
            let base = i * 4;
            if base + 3 < layer.rgba.len() {
                r_plane[i] = layer.rgba[base];
                g_plane[i] = layer.rgba[base + 1];
                b_plane[i] = layer.rgba[base + 2];
                a_plane[i] = layer.rgba[base + 3];
            }
        }
        let a_blob = encode_plane_rle(&a_plane, lw, lh);
        let r_blob = encode_plane_rle(&r_plane, lw, lh);
        let g_blob = encode_plane_rle(&g_plane, lw, lh);
        let b_blob = encode_plane_rle(&b_plane, lw, lh);

        let top = layer.y;
        let left = layer.x;
        let bottom = layer.y + (layer.height as i32);
        let right = layer.x + (layer.width as i32);

        layer_info.extend_from_slice(&top.to_be_bytes());
        layer_info.extend_from_slice(&left.to_be_bytes());
        layer_info.extend_from_slice(&bottom.to_be_bytes());
        layer_info.extend_from_slice(&right.to_be_bytes());
        layer_info.extend_from_slice(&4u16.to_be_bytes()); // 4 channels: -1(A), 0(R), 1(G), 2(B)

        for (cid, blob) in [(-1i16, &a_blob), (0i16, &r_blob), (1i16, &g_blob), (2i16, &b_blob)] {
            layer_info.extend_from_slice(&cid.to_be_bytes());
            layer_info.extend_from_slice(&(blob.len() as u32).to_be_bytes());
        }

        layer_info.extend_from_slice(b"8BIM");
        layer_info.extend_from_slice(&gimp_mode_to_psd_key(&layer.mode));
        let op_byte = (layer.opacity.clamp(0.0, 1.0) * 255.0).round() as u8;
        layer_info.push(op_byte);
        layer_info.push(0); // Clipping: base
        let flags: u8 = if layer.visible { 0 } else { 2 }; // bit 1 = invisible
        layer_info.push(flags);
        layer_info.push(0); // Filler

        // Extra data field: mask(4=0) + blending ranges(4=0) + Pascal name padded to multiple of 4
        let name_bytes: Vec<u8> = layer
            .name
            .bytes()
            .take(255)
            .collect();
        let mut pascal = Vec::with_capacity(name_bytes.len() + 4);
        pascal.push(name_bytes.len() as u8);
        pascal.extend_from_slice(&name_bytes);
        while pascal.len() % 4 != 0 {
            pascal.push(0);
        }
        let extra_len = 4 + 4 + pascal.len();
        layer_info.extend_from_slice(&(extra_len as u32).to_be_bytes());
        layer_info.extend_from_slice(&0u32.to_be_bytes()); // Layer mask data len
        layer_info.extend_from_slice(&0u32.to_be_bytes()); // Layer blending ranges len
        layer_info.extend_from_slice(&pascal);

        all_channel_blobs.push(a_blob);
        all_channel_blobs.push(r_blob);
        all_channel_blobs.push(g_blob);
        all_channel_blobs.push(b_blob);
    }

    for blob in all_channel_blobs {
        layer_info.extend_from_slice(&blob);
    }
    if layer_info.len() % 2 != 0 {
        layer_info.push(0);
    }

    let mut lm_section = Vec::with_capacity(layer_info.len() + 12);
    lm_section.extend_from_slice(&(layer_info.len() as u32).to_be_bytes());
    lm_section.extend_from_slice(&layer_info);
    lm_section.extend_from_slice(&0u32.to_be_bytes()); // Global layer mask info len

    psd.extend_from_slice(&(lm_section.len() as u32).to_be_bytes());
    psd.extend_from_slice(&lm_section);

    // 5. Merged Composite Image Data (PackBits RLE, planar R, G, B, A)
    let w = width as usize;
    let h = height as usize;
    let total = w * h;
    let mut comp_planes = [
        vec![0u8; total],
        vec![0u8; total],
        vec![0u8; total],
        vec![255u8; total],
    ];
    for i in 0..total {
        let base = i * 4;
        comp_planes[0][i] = composite_rgba[base];
        comp_planes[1][i] = composite_rgba[base + 1];
        comp_planes[2][i] = composite_rgba[base + 2];
        comp_planes[3][i] = composite_rgba[base + 3];
    }

    let mut comp_row_lens: Vec<u16> = Vec::with_capacity(h * 4);
    let mut comp_data: Vec<u8> = Vec::with_capacity(total * 2);
    for plane in &comp_planes {
        for y in 0..h {
            let enc = packbits_encode(&plane[y * w..(y + 1) * w]);
            comp_row_lens.push(enc.len() as u16);
            comp_data.extend_from_slice(&enc);
        }
    }
    psd.extend_from_slice(&1u16.to_be_bytes()); // RLE compression
    for l in comp_row_lens {
        psd.extend_from_slice(&l.to_be_bytes());
    }
    psd.extend_from_slice(&comp_data);

    // Atomic write via sibling temp file
    let tmp = dest.with_extension("psd.tmp");
    fs::write(&tmp, &psd).map_err(|e| format!("Failed writing PSD: {e}"))?;
    fs::rename(&tmp, dest).map_err(|e| format!("Failed finalizing PSD: {e}"))?;
    Ok(())
}

fn read_u16_be(data: &[u8], pos: &mut usize) -> Result<u16, String> {
    if *pos + 2 > data.len() {
        return Err("Unexpected EOF reading PSD u16".into());
    }
    let v = u16::from_be_bytes([data[*pos], data[*pos + 1]]);
    *pos += 2;
    Ok(v)
}

fn read_i16_be(data: &[u8], pos: &mut usize) -> Result<i16, String> {
    Ok(read_u16_be(data, pos)? as i16)
}

fn read_u32_be(data: &[u8], pos: &mut usize) -> Result<u32, String> {
    if *pos + 4 > data.len() {
        return Err("Unexpected EOF reading PSD u32".into());
    }
    let v = u32::from_be_bytes([data[*pos], data[*pos + 1], data[*pos + 2], data[*pos + 3]]);
    *pos += 4;
    Ok(v)
}

fn read_i32_be(data: &[u8], pos: &mut usize) -> Result<i32, String> {
    Ok(read_u32_be(data, pos)? as i32)
}

/// Pure-Rust Adobe PSD v1 (8-bit RGB/RGBA) multi-layer parser.
/// Extracts every valid pixel layer as a lossless RGBA PNG in `out_dir`.
pub fn read_psd_multilayer(
    psd_path: &Path,
    out_dir: &Path,
) -> Result<(u32, u32, Vec<ImportedPsdLayer>), String> {
    let data = fs::read(psd_path).map_err(|e| format!("Failed to read PSD: {e}"))?;
    if data.len() < 26 || &data[0..4] != b"8BPS" {
        return Err("Not a valid PSD file (missing 8BPS header)".into());
    }
    let mut pos = 4;
    let version = read_u16_be(&data, &mut pos)?;
    if version != 1 {
        return Err(format!("Unsupported PSD version {version}"));
    }
    pos += 6; // reserved
    let _channels = read_u16_be(&data, &mut pos)?;
    let doc_height = read_u32_be(&data, &mut pos)?;
    let doc_width = read_u32_be(&data, &mut pos)?;
    let depth = read_u16_be(&data, &mut pos)?;
    let color_mode = read_u16_be(&data, &mut pos)?;
    if depth != 8 || color_mode != 3 {
        return Err(format!(
            "PSD uses depth={depth}, color_mode={color_mode}; using composite fallback"
        ));
    }

    // Skip Color Mode Data
    let color_len = read_u32_be(&data, &mut pos)? as usize;
    pos = pos.checked_add(color_len).ok_or("PSD color mode overflow")?;
    // Skip Image Resources
    let res_len = read_u32_be(&data, &mut pos)? as usize;
    pos = pos.checked_add(res_len).ok_or("PSD resource overflow")?;
    // Layer and Mask Information Section
    let lm_len = read_u32_be(&data, &mut pos)? as usize;
    if lm_len == 0 || pos + lm_len > data.len() {
        return Ok((doc_width, doc_height, Vec::new()));
    }
    let layer_info_len = read_u32_be(&data, &mut pos)? as usize;
    if layer_info_len == 0 || pos + layer_info_len > data.len() {
        return Ok((doc_width, doc_height, Vec::new()));
    }
    let raw_count = read_i16_be(&data, &mut pos)?;
    let count = raw_count.unsigned_abs() as usize;

    struct RawLayerRec {
        top: i32,
        left: i32,
        bottom: i32,
        right: i32,
        channels: Vec<(i16, usize)>,
        mode: String,
        opacity: f64,
        visible: bool,
        name: String,
    }

    let mut recs = Vec::with_capacity(count);
    for idx in 0..count {
        let top = read_i32_be(&data, &mut pos)?;
        let left = read_i32_be(&data, &mut pos)?;
        let bottom = read_i32_be(&data, &mut pos)?;
        let right = read_i32_be(&data, &mut pos)?;
        let ch_count = read_u16_be(&data, &mut pos)? as usize;
        let mut channels = Vec::with_capacity(ch_count);
        for _ in 0..ch_count {
            let cid = read_i16_be(&data, &mut pos)?;
            let clen = read_u32_be(&data, &mut pos)? as usize;
            channels.push((cid, clen));
        }
        if pos + 16 > data.len() || &data[pos..pos + 4] != b"8BIM" {
            return Err("Malformed PSD layer signature".into());
        }
        pos += 4;
        let mode = psd_key_to_gimp_mode(&data[pos..pos + 4]).to_string();
        pos += 4;
        let opacity = (data[pos] as f64) / 255.0;
        let _clipping = data[pos + 1];
        let flags = data[pos + 2];
        let visible = (flags & 2) == 0;
        pos += 4; // opacity, clipping, flags, filler

        let extra_len = read_u32_be(&data, &mut pos)? as usize;
        let extra_end = pos.checked_add(extra_len).ok_or("PSD extra overflow")?;
        if extra_end > data.len() {
            return Err("PSD extra data out of bounds".into());
        }
        // Mask data
        let mask_len = read_u32_be(&data, &mut pos)? as usize;
        pos += mask_len;
        // Blending ranges
        let blend_len = read_u32_be(&data, &mut pos)? as usize;
        pos += blend_len;
        // Pascal string name
        let name = if pos < extra_end {
            let nlen = data[pos] as usize;
            pos += 1;
            let end = (pos + nlen).min(extra_end);
            let s = String::from_utf8_lossy(&data[pos..end]).trim().to_string();
            if s.is_empty() {
                format!("Layer {}", idx + 1)
            } else {
                s
            }
        } else {
            format!("Layer {}", idx + 1)
        };
        pos = extra_end;

        recs.push(RawLayerRec {
            top,
            left,
            bottom,
            right,
            channels,
            mode,
            opacity,
            visible,
            name,
        });
    }

    fs::create_dir_all(out_dir).map_err(|e| format!("Failed creating PSD import dir: {e}"))?;
    let mut imported = Vec::new();
    for (idx, rec) in recs.iter().enumerate() {
        let lw = (rec.right - rec.left).max(0) as usize;
        let lh = (rec.bottom - rec.top).max(0) as usize;
        let npix = lw * lh;
        let mut r_plane: Option<Vec<u8>> = None;
        let mut g_plane: Option<Vec<u8>> = None;
        let mut b_plane: Option<Vec<u8>> = None;
        let mut a_plane: Option<Vec<u8>> = None;

        for &(cid, clen) in &rec.channels {
            if pos + clen > data.len() || clen < 2 {
                return Err("PSD channel data truncated".into());
            }
            let ch_slice = &data[pos..pos + clen];
            pos += clen;
            if npix == 0 {
                continue;
            }
            let comp = u16::from_be_bytes([ch_slice[0], ch_slice[1]]);
            let decoded = match comp {
                0 => {
                    let mut v = ch_slice[2..].to_vec();
                    v.resize(npix, 0);
                    v
                }
                1 => {
                    // Skip 2*lh scanline byte-count table
                    let table_end = 2 + lh * 2;
                    if table_end > ch_slice.len() {
                        vec![0u8; npix]
                    } else {
                        packbits_decode(&ch_slice[table_end..], npix)
                    }
                }
                _ => return Err(format!("Unsupported PSD channel compression {comp}")),
            };
            match cid {
                0 => r_plane = Some(decoded),
                1 => g_plane = Some(decoded),
                2 => b_plane = Some(decoded),
                -1 => a_plane = Some(decoded),
                _ => {}
            }
        }

        if lw == 0 || lh == 0 {
            continue;
        }
        let mut rgba = vec![0u8; npix * 4];
        for i in 0..npix {
            rgba[i * 4] = r_plane.as_ref().map(|v| v[i]).unwrap_or(0);
            rgba[i * 4 + 1] = g_plane.as_ref().map(|v| v[i]).unwrap_or(0);
            rgba[i * 4 + 2] = b_plane.as_ref().map(|v| v[i]).unwrap_or(0);
            rgba[i * 4 + 3] = a_plane.as_ref().map(|v| v[i]).unwrap_or(255);
        }
        let png_path = out_dir.join(format!("psd-layer-{idx:03}.png"));
        write_rgba_png(&png_path, lw as u32, lh as u32, &rgba)?;
        imported.push(ImportedPsdLayer {
            name: rec.name.clone(),
            png_path: png_path.to_string_lossy().to_string(),
            x: rec.left,
            y: rec.top,
            width: lw as u32,
            height: lh as u32,
            opacity: rec.opacity,
            visible: rec.visible,
            mode: rec.mode.clone(),
        });
    }

    Ok((doc_width, doc_height, imported))
}

fn sips_to_png(src: &Path, dst_png: &Path) -> Result<(), String> {
    let out = Command::new("/usr/bin/sips")
        .args([
            "-s",
            "format",
            "png",
            src.to_string_lossy().as_ref(),
            "--out",
            dst_png.to_string_lossy().as_ref(),
        ])
        .output()
        .map_err(|e| format!("Failed invoking macOS sips: {e}"))?;
    if !out.status.success() || !dst_png.is_file() {
        return Err(format!(
            "macOS sips failed converting {}: {}",
            src.display(),
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    Ok(())
}

/// Convert any non-native external format (PSD, HEIC, AVIF, SVG, PDF, RAW, GIF, BMP)
/// into either multi-layer PSD descriptors or a crisp lossless RGBA PNG ready for GIMP import.
pub fn prepare_external_import(src: &Path, work_root: &Path) -> Result<ExternalImportResult, String> {
    let ext = src
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let stem = src
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Imported")
        .to_string();
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let job_dir = work_root.join(format!("import-{ts}"));
    fs::create_dir_all(&job_dir).map_err(|e| format!("Failed creating import dir: {e}"))?;

    if ext == "psd" {
        if let Ok((w, h, layers)) = read_psd_multilayer(src, &job_dir) {
            if !layers.is_empty() && w > 0 && h > 0 {
                return Ok(ExternalImportResult {
                    kind: "psd-layers".into(),
                    name: stem,
                    width: w,
                    height: h,
                    raster_path: None,
                    layers,
                    format_label: "Photoshop PSD (Multi-Layer)".into(),
                });
            }
        }
        // Fallback for CMYK / 16-bit / composite-only PSDs
        let out_png = job_dir.join(format!("{stem}.png"));
        sips_to_png(src, &out_png)?;
        return Ok(ExternalImportResult {
            kind: "raster".into(),
            name: stem,
            width: 0,
            height: 0,
            raster_path: Some(out_png.to_string_lossy().to_string()),
            layers: Vec::new(),
            format_label: "Photoshop PSD (Composite)".into(),
        });
    }

    if ext == "svg" {
        let out_png = job_dir.join(format!("{stem}.png"));
        let rsvg_bin = if Path::new("/opt/homebrew/bin/rsvg-convert").is_file() {
            "/opt/homebrew/bin/rsvg-convert"
        } else {
            "rsvg-convert"
        };
        let status = Command::new(rsvg_bin)
            .args([
                "-w",
                "2048",
                "--keep-aspect-ratio",
                "-o",
                out_png.to_string_lossy().as_ref(),
                src.to_string_lossy().as_ref(),
            ])
            .output();
        if let Ok(out) = status {
            if out.status.success() && out_png.is_file() {
                return Ok(ExternalImportResult {
                    kind: "raster".into(),
                    name: stem,
                    width: 0,
                    height: 0,
                    raster_path: Some(out_png.to_string_lossy().to_string()),
                    layers: Vec::new(),
                    format_label: "SVG Vector (2048px)".into(),
                });
            }
        }
        sips_to_png(src, &out_png)?;
        return Ok(ExternalImportResult {
            kind: "raster".into(),
            name: stem,
            width: 0,
            height: 0,
            raster_path: Some(out_png.to_string_lossy().to_string()),
            layers: Vec::new(),
            format_label: "SVG Vector".into(),
        });
    }

    if ext == "pdf" {
        let prefix = job_dir.join(&stem);
        let out_png = job_dir.join(format!("{stem}.png"));
        let pdftoppm = if Path::new("/opt/homebrew/bin/pdftoppm").is_file() {
            "/opt/homebrew/bin/pdftoppm"
        } else {
            "pdftoppm"
        };
        let status = Command::new(pdftoppm)
            .args([
                "-png",
                "-r",
                "300",
                "-f",
                "1",
                "-l",
                "1",
                "-singlefile",
                src.to_string_lossy().as_ref(),
                prefix.to_string_lossy().as_ref(),
            ])
            .output();
        if let Ok(out) = status {
            if out.status.success() && out_png.is_file() {
                return Ok(ExternalImportResult {
                    kind: "raster".into(),
                    name: stem,
                    width: 0,
                    height: 0,
                    raster_path: Some(out_png.to_string_lossy().to_string()),
                    layers: Vec::new(),
                    format_label: "PDF Page 1 (300 DPI)".into(),
                });
            }
        }
        sips_to_png(src, &out_png)?;
        return Ok(ExternalImportResult {
            kind: "raster".into(),
            name: stem,
            width: 0,
            height: 0,
            raster_path: Some(out_png.to_string_lossy().to_string()),
            layers: Vec::new(),
            format_label: "PDF Document".into(),
        });
    }

    // HEIC, HEIF, AVIF, GIF, BMP, and Camera RAW (DNG, CR2, CR3, NEF, ARW, ORF, RAF)
    let out_png = job_dir.join(format!("{stem}.png"));
    sips_to_png(src, &out_png)?;
    Ok(ExternalImportResult {
        kind: "raster".into(),
        name: stem,
        width: 0,
        height: 0,
        raster_path: Some(out_png.to_string_lossy().to_string()),
        layers: Vec::new(),
        format_label: ext.to_uppercase(),
    })
}

/// Convert a lossless PNG exported by GIMP worker into HEIC or PDF via macOS sips.
pub fn convert_png_to_external_format(
    src_png: &Path,
    dest: &Path,
    format: &str,
    quality: u32,
) -> Result<u64, String> {
    let mut cmd = Command::new("/usr/bin/sips");
    cmd.args(["-s", "format", format]);
    if format == "heic" {
        cmd.args(["-s", "formatOptions", &quality.clamp(10, 100).to_string()]);
    }
    let tmp = PathBuf::from(format!("{}.tmp.{}", dest.display(), format));
    cmd.args([
        src_png.to_string_lossy().as_ref(),
        "--out",
        tmp.to_string_lossy().as_ref(),
    ]);
    let out = cmd
        .output()
        .map_err(|e| format!("Failed invoking macOS sips for {format} export: {e}"))?;
    if !out.status.success() || !tmp.is_file() {
        let _ = fs::remove_file(&tmp);
        return Err(format!(
            "macOS sips failed exporting {format}: {}",
            String::from_utf8_lossy(&out.stderr).trim()
        ));
    }
    fs::rename(&tmp, dest).map_err(|e| format!("Failed finalizing {format}: {e}"))?;
    let bytes = fs::metadata(dest).map(|m| m.len()).unwrap_or(0);
    Ok(bytes)
}

/// Pure-Rust baseline 4-channel 8-bit CMYK TIFF encoder (works on macOS, Linux, and Windows with zero dependencies!).
pub fn write_pure_rust_cmyk_tiff(
    dest: &Path,
    width: u32,
    height: u32,
    rgba: &[u8],
) -> Result<u64, String> {
    let w = width as usize;
    let h = height as usize;
    if w == 0 || h == 0 || rgba.len() < w * h * 4 {
        return Err("Invalid RGBA buffer for CMYK TIFF".into());
    }
    let mut cmyk = Vec::with_capacity(w * h * 4);
    for px in rgba.chunks_exact(4).take(w * h) {
        let a = px[3] as f32 / 255.0;
        // Matte over pure white paper
        let r = (px[0] as f32 / 255.0) * a + (1.0 - a);
        let g = (px[1] as f32 / 255.0) * a + (1.0 - a);
        let b = (px[2] as f32 / 255.0) * a + (1.0 - a);
        let k = 1.0 - r.max(g).max(b);
        let (c, m, y) = if k >= 0.9999 {
            (0.0, 0.0, 0.0)
        } else {
            let inv = 1.0 / (1.0 - k);
            ((1.0 - r - k) * inv, (1.0 - g - k) * inv, (1.0 - b - k) * inv)
        };
        cmyk.push((c * 255.0).round().clamp(0.0, 255.0) as u8);
        cmyk.push((m * 255.0).round().clamp(0.0, 255.0) as u8);
        cmyk.push((y * 255.0).round().clamp(0.0, 255.0) as u8);
        cmyk.push((k * 255.0).round().clamp(0.0, 255.0) as u8);
    }

    // Little-endian Baseline TIFF with PhotometricInterpretation = 5 (Separated / CMYK), SamplesPerPixel = 4
    let mut tif: Vec<u8> = Vec::with_capacity(256 + cmyk.len());
    tif.extend_from_slice(b"II");
    tif.extend_from_slice(&42u16.to_le_bytes());
    let ifd_offset = 8u32;
    tif.extend_from_slice(&ifd_offset.to_le_bytes());

    let num_entries = 10u16;
    let bps_offset = ifd_offset + 2 + (num_entries as u32) * 12 + 4;
    let strip_offset = bps_offset + 8;

    let push_entry = |buf: &mut Vec<u8>, tag: u16, typ: u16, count: u32, val: u32| {
        buf.extend_from_slice(&tag.to_le_bytes());
        buf.extend_from_slice(&typ.to_le_bytes());
        buf.extend_from_slice(&count.to_le_bytes());
        buf.extend_from_slice(&val.to_le_bytes());
    };

    tif.extend_from_slice(&num_entries.to_le_bytes());
    push_entry(&mut tif, 256, 4, 1, width); // ImageWidth
    push_entry(&mut tif, 257, 4, 1, height); // ImageLength
    push_entry(&mut tif, 258, 3, 4, bps_offset); // BitsPerSample = [8,8,8,8]
    push_entry(&mut tif, 259, 3, 1, 1); // Compression = None
    push_entry(&mut tif, 262, 3, 1, 5); // PhotometricInterpretation = 5 (CMYK Separated)
    push_entry(&mut tif, 273, 4, 1, strip_offset); // StripOffsets
    push_entry(&mut tif, 277, 3, 1, 4); // SamplesPerPixel = 4
    push_entry(&mut tif, 278, 4, 1, height); // RowsPerStrip
    push_entry(&mut tif, 279, 4, 1, cmyk.len() as u32); // StripByteCounts
    push_entry(&mut tif, 284, 3, 1, 1); // PlanarConfiguration = Chunky
    tif.extend_from_slice(&0u32.to_le_bytes()); // Next IFD = 0
    for _ in 0..4 {
        tif.extend_from_slice(&8u16.to_le_bytes());
    }
    tif.extend_from_slice(&cmyk);

    let tmp = PathBuf::from(format!("{}.tmp.tif", dest.display()));
    fs::write(&tmp, &tif).map_err(|e| format!("Failed writing CMYK TIFF: {e}"))?;
    fs::rename(&tmp, dest).map_err(|e| format!("Failed finalizing CMYK TIFF: {e}"))?;
    Ok(tif.len() as u64)
}

/// Convert an opaque RGB image into a genuine 4-channel CMYK TIFF or JPEG via Apple ColorSync (`sips --matchTo`),
/// with automatic pure-Rust CMYK TIFF fallback on non-Apple platforms!
pub fn convert_rgb_to_cmyk_format(
    src_rgb: &Path,
    dest: &Path,
    target_format: &str,
    quality: u32,
    icc_path: Option<&str>,
) -> Result<u64, String> {
    #[cfg(target_os = "macos")]
    {
        if Path::new("/usr/bin/sips").is_file() {
            let profile = icc_path
                .filter(|p| !p.trim().is_empty() && Path::new(p).is_file())
                .unwrap_or("/System/Library/ColorSync/Profiles/Generic CMYK Profile.icc");
            let ext = if target_format == "jpeg" { "jpg" } else { "tif" };
            let tmp = PathBuf::from(format!("{}.tmp.{ext}", dest.display()));
            let mut cmd = Command::new("/usr/bin/sips");
            cmd.args(["-s", "format", target_format]);
            if target_format == "jpeg" {
                cmd.args(["-s", "formatOptions", &quality.clamp(10, 100).to_string()]);
            }
            cmd.args([
                "--matchTo",
                profile,
                src_rgb.to_string_lossy().as_ref(),
                "--out",
                tmp.to_string_lossy().as_ref(),
            ]);
            if let Ok(out) = cmd.output() {
                if out.status.success() && tmp.is_file() {
                    fs::rename(&tmp, dest)
                        .map_err(|e| format!("Failed finalizing CMYK {target_format}: {e}"))?;
                    return Ok(fs::metadata(dest).map(|m| m.len()).unwrap_or(0));
                }
            }
            let _ = fs::remove_file(&tmp);
        }
    }
    let _ = (quality, icc_path);
    if target_format == "tiff" {
        if let Ok((w, h, rgba)) = decode_png_to_rgba(src_rgb) {
            return write_pure_rust_cmyk_tiff(dest, w, h, &rgba);
        }
    }
    Err(format!(
        "CMYK {target_format} export requires Apple ColorSync on macOS or ImageMagick on Linux/Windows"
    ))
}

/// Pure-Rust Animated GIF89a encoder (6x6x6 RGB cube + 40 gray ramp, NETSCAPE2.0 loop, valid LZW).
/// Works 100% offline on macOS, Linux, and Windows with zero external binaries or crates.
pub fn write_animated_gif89a(
    dest_path: &Path,
    width: u16,
    height: u16,
    delay_cs: u16,
    frames_rgba: &[Vec<u8>],
) -> Result<u64, String> {
    if width == 0 || height == 0 || frames_rgba.is_empty() {
        return Err("Animated GIF requires non-empty dimensions and at least 1 frame".into());
    }
    let pixel_count = width as usize * height as usize;
    for (idx, fr) in frames_rgba.iter().enumerate() {
        if fr.len() < pixel_count * 4 {
            return Err(format!("GIF frame {} truncated ({} < {})", idx, fr.len(), pixel_count * 4));
        }
    }

    // Build 256-color Global Color Table: 216 RGB cube (6x6x6) + 40 fine grayscale steps
    let mut gct = Vec::with_capacity(256 * 3);
    for r in 0..6u8 {
        for g in 0..6u8 {
            for b in 0..6u8 {
                gct.push(r * 51);
                gct.push(g * 51);
                gct.push(b * 51);
            }
        }
    }
    for i in 0..40u8 {
        let v = ((i as u32 * 255) / 39) as u8;
        gct.push(v);
        gct.push(v);
        gct.push(v);
    }

    let quantize_frame = |rgba: &[u8]| -> Vec<u8> {
        let mut out = Vec::with_capacity(pixel_count);
        for i in 0..pixel_count {
            let o = i * 4;
            let a = rgba[o + 3] as u32;
            // Matte semi-transparent pixels over deep studio dark
            let r = ((rgba[o] as u32 * a + 15 * (255 - a)) / 255) as u8;
            let g = ((rgba[o + 1] as u32 * a + 18 * (255 - a)) / 255) as u8;
            let b = ((rgba[o + 2] as u32 * a + 24 * (255 - a)) / 255) as u8;
            let max_c = r.max(g).max(b);
            let min_c = r.min(g).min(b);
            if max_c.saturating_sub(min_c) <= 8 {
                let gi = ((r as u32 + g as u32 + b as u32) * 39 / (3 * 255)).min(39) as u8;
                out.push(216 + gi);
            } else {
                let ri = ((r as u32 * 5 + 127) / 255).min(5) as u8;
                let gi = ((g as u32 * 5 + 127) / 255).min(5) as u8;
                let bi = ((b as u32 * 5 + 127) / 255).min(5) as u8;
                out.push(ri * 36 + gi * 6 + bi);
            }
        }
        out
    };

    // Standard variable-width GIF LZW compressor (min_code_size = 8)
    let lzw_compress = |indices: &[u8]| -> Vec<u8> {
        let min_code_size: u8 = 8;
        let clear_code: u16 = 256;
        let eoi_code: u16 = 257;

        let mut bit_buf: u32 = 0;
        let mut bit_count: u8 = 0;
        let mut stream = Vec::with_capacity(indices.len() / 2 + 64);

        let mut emit = |code: u16, code_size: u8, s: &mut Vec<u8>| {
            bit_buf |= (code as u32) << bit_count;
            bit_count += code_size;
            while bit_count >= 8 {
                s.push((bit_buf & 0xFF) as u8);
                bit_buf >>= 8;
                bit_count -= 8;
            }
        };

        let mut dict: std::collections::HashMap<(u16, u8), u16> = std::collections::HashMap::with_capacity(4096);
        let mut next_code: u16 = 258;
        let mut code_size: u8 = 9;
        emit(clear_code, code_size, &mut stream);

        if let Some(&first) = indices.first() {
            let mut prefix = first as u16;
            for &k in &indices[1..] {
                if let Some(&existing) = dict.get(&(prefix, k)) {
                    prefix = existing;
                } else {
                    emit(prefix, code_size, &mut stream);
                    if next_code < 4096 {
                        dict.insert((prefix, k), next_code);
                        next_code += 1;
                        if next_code > (1u16 << code_size) && code_size < 12 {
                            code_size += 1;
                        }
                    } else {
                        emit(clear_code, code_size, &mut stream);
                        dict.clear();
                        next_code = 258;
                        code_size = 9;
                    }
                    prefix = k as u16;
                }
            }
            emit(prefix, code_size, &mut stream);
        }
        emit(eoi_code, code_size, &mut stream);
        if bit_count > 0 {
            stream.push((bit_buf & 0xFF) as u8);
        }

        // Pack into GIF sub-blocks (<= 255 bytes each)
        let mut blocks = Vec::with_capacity(stream.len() + stream.len() / 255 + 4);
        blocks.push(min_code_size);
        for chunk in stream.chunks(255) {
            blocks.push(chunk.len() as u8);
            blocks.extend_from_slice(chunk);
        }
        blocks.push(0); // block terminator
        blocks
    };

    let mut gif = Vec::with_capacity(pixel_count * frames_rgba.len() / 2 + 1024);
    // Header + Logical Screen Descriptor
    gif.extend_from_slice(b"GIF89a");
    gif.extend_from_slice(&width.to_le_bytes());
    gif.extend_from_slice(&height.to_le_bytes());
    gif.push(0xF7); // GCT flag=1, color res=7, sort=0, GCT size=7 (256 entries)
    gif.push(0);    // background color index
    gif.push(0);    // pixel aspect ratio
    gif.extend_from_slice(&gct);

    // NETSCAPE2.0 Infinite Loop Extension
    gif.extend_from_slice(&[
        0x21, 0xFF, 0x0B,
        b'N', b'E', b'T', b'S', b'C', b'A', b'P', b'E', b'2', b'.', b'0',
        0x03, 0x01, 0x00, 0x00, 0x00,
    ]);

    let delay = delay_cs.max(2);
    for frame in frames_rgba {
        // Graphic Control Extension
        gif.extend_from_slice(&[0x21, 0xF9, 0x04, 0x04]);
        gif.extend_from_slice(&delay.to_le_bytes());
        gif.extend_from_slice(&[0x00, 0x00]);
        // Image Descriptor
        gif.push(0x2C);
        gif.extend_from_slice(&0u16.to_le_bytes());
        gif.extend_from_slice(&0u16.to_le_bytes());
        gif.extend_from_slice(&width.to_le_bytes());
        gif.extend_from_slice(&height.to_le_bytes());
        gif.push(0x00); // no local color table, non-interlaced
        let idx = quantize_frame(frame);
        gif.extend_from_slice(&lzw_compress(&idx));
    }
    gif.push(0x3B); // GIF Trailer

    fs::write(dest_path, &gif).map_err(|e| format!("Failed writing animated GIF: {e}"))?;
    Ok(gif.len() as u64)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_valid_animated_gif89a_frames() {
        let dir = std::env::temp_dir().join(format!("aimp-gif-test-{}", std::process::id()));
        let _ = fs::create_dir_all(&dir);
        let out = dir.join("anim.gif");
        let f1 = vec![40u8, 120, 240, 255].repeat(32 * 24);
        let f2 = vec![240u8, 80, 140, 255].repeat(32 * 24);
        let sz = write_animated_gif89a(&out, 32, 24, 10, &[f1, f2]).expect("write gif");
        assert!(sz > 800);
        let bytes = fs::read(&out).unwrap();
        assert_eq!(&bytes[..6], b"GIF89a");
        assert_eq!(*bytes.last().unwrap(), 0x3B);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn roundtrips_multilayer_psd_and_validates_with_macos_sips() {
        let dir = std::env::temp_dir().join("aimp-psd-roundtrip-test");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let w = 64u32;
        let h = 48u32;
        let mut bg = vec![0u8; (w * h * 4) as usize];
        for px in bg.chunks_exact_mut(4) {
            px.copy_from_slice(&[30, 60, 120, 255]);
        }
        let mut fg = vec![0u8; (32 * 24 * 4) as usize];
        for px in fg.chunks_exact_mut(4) {
            px.copy_from_slice(&[240, 80, 50, 200]);
        }

        let layers = vec![
            PsdExportLayer {
                name: "Background".into(),
                x: 0,
                y: 0,
                width: w,
                height: h,
                opacity: 1.0,
                visible: true,
                mode: "normal".into(),
                rgba: bg.clone(),
            },
            PsdExportLayer {
                name: "Accent Overlay".into(),
                x: 16,
                y: 12,
                width: 32,
                height: 24,
                opacity: 0.75,
                visible: false,
                mode: "multiply".into(),
                rgba: fg,
            },
        ];

        let psd_path = dir.join("test-multi.psd");
        write_psd_multilayer(&psd_path, w, h, &layers, &bg).expect("write PSD");
        assert!(psd_path.is_file());

        // Read back with our pure-Rust multi-layer PSD reader
        let out_dir = dir.join("decoded");
        let (rw, rh, decoded) = read_psd_multilayer(&psd_path, &out_dir).expect("read PSD");
        assert_eq!((rw, rh), (64, 48));
        assert_eq!(decoded.len(), 2);
        assert_eq!(decoded[0].name, "Background");
        assert_eq!(decoded[0].visible, true);
        assert_eq!(decoded[0].mode, "normal");
        assert_eq!(decoded[1].name, "Accent Overlay");
        assert_eq!((decoded[1].x, decoded[1].y, decoded[1].width, decoded[1].height), (16, 12, 32, 24));
        assert_eq!(decoded[1].visible, false);
        assert_eq!(decoded[1].mode, "multiply");
        assert!((decoded[1].opacity - 0.75).abs() < 0.02);
        assert!(Path::new(&decoded[0].png_path).is_file());
        assert!(Path::new(&decoded[1].png_path).is_file());

        // Also validate our generated PSD parses cleanly in Apple macOS ImageIO (sips)!
        #[cfg(target_os = "macos")]
        {
            let out = Command::new("/usr/bin/sips")
                .args(["-g", "pixelWidth", "-g", "pixelHeight", psd_path.to_string_lossy().as_ref()])
                .output()
                .expect("sips probe");
            let stdout = String::from_utf8_lossy(&out.stdout);
            assert!(out.status.success(), "sips failed: {stdout}");
            assert!(stdout.contains("pixelWidth: 64"), "unexpected sips width: {stdout}");
            assert!(stdout.contains("pixelHeight: 48"), "unexpected sips height: {stdout}");

            // Also verify genuine 4-channel CMYK TIFF export via Apple ColorSync
            let rgb_jpg = dir.join("rgb-src.jpg");
            let cmyk_tif = dir.join("press-cmyk.tif");
            let s1 = Command::new("/usr/bin/sips")
                .args(["-s", "format", "jpeg", psd_path.to_string_lossy().as_ref(), "--out", rgb_jpg.to_string_lossy().as_ref()])
                .output()
                .expect("rgb jpg");
            assert!(s1.status.success());
            let bytes = convert_rgb_to_cmyk_format(&rgb_jpg, &cmyk_tif, "tiff", 95, None)
                .expect("CMYK TIFF export");
            assert!(bytes > 100);
            let probe = Command::new("/usr/bin/sips")
                .args(["-g", "space", "-g", "samplesPerPixel", cmyk_tif.to_string_lossy().as_ref()])
                .output()
                .expect("probe cmyk");
            let p_out = String::from_utf8_lossy(&probe.stdout);
            assert!(p_out.contains("space: CMYK"), "expected CMYK: {p_out}");
            assert!(p_out.contains("samplesPerPixel: 4"), "expected 4 channels: {p_out}");
        }

        let _ = fs::remove_dir_all(&dir);
    }
}
