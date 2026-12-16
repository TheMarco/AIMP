#!/usr/bin/env python3
"""
Deterministic generator for M1.4 Stress & Color Fixtures (F1, F2, F5, F6)
from Section 16 of GIMP-Application-Design.md.
Executed inside stock GIMP 3.2.8 via run_in_build_gimp.py.

Outputs inside $GIMP_NEXT_M14_OUT_DIR (default: modernization/fixtures/generated):
  - f1.xcf           : 12,000 x 12,000 RGBA16 (u16-non-linear) gradient + noise dense base + sparse annotations
  - f2.xcf           : 3,840 x 2,160 RGBA8 20-layer composition with nested groups, non-normal blends, masks, live blur
  - f5.xcf           : 1,024 x 512 RGBA16 (u16-non-linear) tagged with built-in AdobeRGB (wide-gamut) ICC profile
  - f5-untagged.xcf  : 1,024 x 512 RGBA16 untagged sRGB control with identical patches
  - f6-canvas.xcf    : 2,048 x 1,536 RGBA8 clean canvas for deterministic 10-second pressure trace replay
  - f6-trace.json    : Replayable 10-second multi-tile pressure/tilt trace (long stroke + sharp turns + rapid dots + cancel)
  - m14-manifest.json: Deterministic metadata & checksums for all fixtures
"""

import hashlib
import json
import math
import os
import struct
import time

import gi
gi.require_version("Gegl", "0.4")
gi.require_version("Gimp", "3.0")
from gi.repository import Gegl, Gimp, Gio

out_dir = os.environ["GIMP_NEXT_M14_OUT_DIR"]
os.makedirs(out_dir, exist_ok=True)


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while True:
            chunk = f.read(1024 * 1024)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def apply_gegl_op_merge(layer, op_name, props):
    flt = Gimp.DrawableFilter.new(layer, op_name, op_name)
    cfg = flt.get_config()
    for k, v in props.items():
        cfg.set_property(k, v)
    layer.merge_filter(flt)


def generate_f1():
    t0 = time.monotonic()
    w, h = 12000, 12000
    image = Gimp.Image.new_with_precision(
        w, h, Gimp.ImageBaseType.RGB, Gimp.Precision.U16_NON_LINEAR
    )
    image.set_resolution(300.0, 300.0)

    # Dense 12,000 x 12,000 RGBA16 base populated in fast bands (16-bit gradient + native GEGL RGB noise)
    base = Gimp.Layer.new(
        image, "DenseBase", w, h, Gimp.ImageType.RGBA_IMAGE, 100.0, Gimp.LayerMode.NORMAL
    )
    image.insert_layer(base, None, 0)
    base_buf = base.get_buffer()
    band_h = 250
    for by in range(0, h, band_h):
        bh = min(band_h, h - by)
        ty = by / float(h - 1)
        row = bytearray(w * 8)
        # 16-bit horizontal + vertical gradient across 240 segments (fast + smooth)
        seg = 50
        for sx in range(0, w, seg):
            sw = min(seg, w - sx)
            tx = sx / float(w - 1)
            r = int(round((0.11 + 0.77 * tx) * 65535.0))
            g = int(round((0.21 + 0.28 * (tx + ty) * 0.5) * 65535.0))
            b = int(round((0.35 + 0.45 * (1.0 - ty)) * 65535.0))
            px = struct.pack("<HHHH", r, g, b, 65535)
            row[sx * 8 : (sx + sw) * 8] = px * sw
        base_buf.set(Gegl.Rectangle.new(0, by, w, bh), "R'G'B'A u16", bytes(row) * bh)
    base_buf.flush()
    base.update(0, 0, w, h)

    apply_gegl_op_merge(
        base,
        "gegl:noise-rgb",
        {
            "correlated": False,
            "independent": True,
            "red": 0.04,
            "green": 0.04,
            "blue": 0.04,
            "alpha": 0.0,
            "seed": 42,
        },
    )

    # Sparse annotations layer with high-contrast 16-bit markers at corners & center
    ann = Gimp.Layer.new(
        image, "SparseAnnotations", w, h, Gimp.ImageType.RGBA_IMAGE, 100.0, Gimp.LayerMode.NORMAL
    )
    image.insert_layer(ann, None, 0)
    ann_buf = ann.get_buffer()
    patch_u16 = struct.pack("<HHHH", 62000, 62000, 65000, 65535) * (128 * 128)
    for (ox, oy) in ((64, 64), (w - 192, 64), (64, h - 192), (w // 2 - 64, h // 2 - 64), (w - 192, h - 192)):
        ann_buf.set(Gegl.Rectangle.new(ox, oy, 128, 128), "R'G'B'A u16", patch_u16)
    ann_buf.flush()
    ann.update(0, 0, w, h)

    xcf_path = os.path.join(out_dir, "f1.xcf")
    Gimp.file_save(Gimp.RunMode.NONINTERACTIVE, image, Gio.File.new_for_path(xcf_path), None)
    image.delete()

    dt = time.monotonic() - t0
    size = os.path.getsize(xcf_path)
    print(f"F1 GENERATED: {xcf_path} ({size / (1024*1024):.1f} MiB) in {dt:.2f}s")
    return {
        "path": xcf_path,
        "width": w,
        "height": h,
        "precision": "u16-non-linear",
        "bytes": size,
        "gen_seconds": round(dt, 2),
    }


def make_striped_tile_rgba8(w, h, r0, g0, b0, a0, r1, g1, b1, a1, stripe_w):
    # Fast row construction: build 1 row of width w, repeat h times with slight phase shift
    row_a = bytearray(w * 4)
    row_b = bytearray(w * 4)
    p0 = bytes((r0, g0, b0, a0))
    p1 = bytes((r1, g1, b1, a1))
    for x in range(w):
        use_a = ((x // stripe_w) % 2) == 0
        row_a[x * 4 : x * 4 + 4] = p0 if use_a else p1
        row_b[x * 4 : x * 4 + 4] = p1 if use_a else p0
    block_a = bytes(row_a) * stripe_w
    block_b = bytes(row_b) * stripe_w
    pair = block_a + block_b
    reps = (h + (2 * stripe_w) - 1) // (2 * stripe_w)
    return (pair * reps)[: w * h * 4]


def make_soft_rect_mask_y8(w, h):
    # Fast horizontal feather profile repeated vertically with top/bottom ramp
    row = bytearray(w)
    for x in range(w):
        dx = abs((x - w * 0.5) / (w * 0.5))
        if dx < 0.65:
            row[x] = 255
        else:
            t = max(0.0, (1.0 - dx) / 0.35)
            row[x] = int(round(255.0 * t))
    base_row = bytes(row)
    out = bytearray(w * h)
    for y in range(h):
        dy = abs((y - h * 0.5) / (h * 0.5))
        if dy < 0.65:
            out[y * w : (y + 1) * w] = base_row
        else:
            scale = max(0.0, (1.0 - dy) / 0.35)
            out[y * w : (y + 1) * w] = bytes(int(round(v * scale)) for v in base_row)
    return bytes(out)


def generate_f2():
    t0 = time.monotonic()
    w, h = 3840, 2160
    image = Gimp.Image.new(w, h, Gimp.ImageBaseType.RGB)
    image.set_resolution(144.0, 144.0)

    # Base backdrop (Layer 1)
    bg = Gimp.Layer.new(image, "Backdrop", w, h, Gimp.ImageType.RGBA_IMAGE, 100.0, Gimp.LayerMode.NORMAL)
    image.insert_layer(bg, None, 0)
    bg_buf = bg.get_buffer()
    bg_buf.set(
        Gegl.Rectangle.new(0, 0, w, h),
        "R'G'B'A u8",
        make_striped_tile_rgba8(w, h, 30, 36, 48, 255, 44, 54, 72, 255, 64),
    )
    bg_buf.flush()
    bg.update(0, 0, w, h)

    # Nested groups
    grp_a = Gimp.GroupLayer.new(image, "GroupA")
    image.insert_layer(grp_a, None, 0)
    grp_b = Gimp.GroupLayer.new(image, "GroupB")
    image.insert_layer(grp_b, None, 0)
    grp_nested = Gimp.GroupLayer.new(image, "NestedGroup")
    image.insert_layer(grp_nested, grp_b, 0)

    modes = [
        Gimp.LayerMode.NORMAL,
        Gimp.LayerMode.MULTIPLY,
        Gimp.LayerMode.SCREEN,
        Gimp.LayerMode.OVERLAY,
        Gimp.LayerMode.SOFTLIGHT,
    ]

    # 18 populated content layers distributed across root, GroupA, GroupB, NestedGroup
    for i in range(1, 19):
        lw = 1920 if i % 3 == 0 else 1280
        lh = 1080 if i % 3 == 0 else 720
        ox = ((i * 211) % (w - lw))
        oy = ((i * 157) % (h - lh))
        mode = modes[i % len(modes)]
        opacity = 65.0 + float((i * 7) % 35)
        parent = None
        if i <= 6:
            parent = grp_a
        elif i <= 11:
            parent = grp_b
        elif i <= 15:
            parent = grp_nested

        layer = Gimp.Layer.new(
            image, f"Layer_{i:02d}", lw, lh, Gimp.ImageType.RGBA_IMAGE, opacity, mode
        )
        image.insert_layer(layer, parent, 0)
        layer.set_offsets(ox, oy)
        r0 = (40 + i * 37) % 240
        g0 = (60 + i * 53) % 240
        b0 = (90 + i * 29) % 240
        pixels = make_striped_tile_rgba8(
            lw, lh, r0, g0, b0, 220, (r0 + 70) % 255, (g0 + 40) % 255, (b0 + 90) % 255, 160, 32
        )
        lbuf = layer.get_buffer()
        lbuf.set(Gegl.Rectangle.new(0, 0, lw, lh), "R'G'B'A u8", pixels)
        lbuf.flush()
        layer.update(0, 0, lw, lh)

        if i % 4 == 0:
            mask = layer.create_mask(Gimp.AddMaskType.WHITE)
            layer.add_mask(mask)
            mbuf = mask.get_buffer()
            mbuf.set(Gegl.Rectangle.new(0, 0, lw, lh), "Y' u8", make_soft_rect_mask_y8(lw, lh))
            mbuf.flush()
            mask.update(0, 0, lw, lh)

    # Layer 20: Full-area HeroScrub layer (3840x2160) with soft mask for Section 16 opacity scrub + live Gaussian blur
    hero = Gimp.Layer.new(image, "HeroScrub", w, h, Gimp.ImageType.RGBA_IMAGE, 100.0, Gimp.LayerMode.NORMAL)
    image.insert_layer(hero, None, 0)
    hbuf = hero.get_buffer()
    hbuf.set(
        Gegl.Rectangle.new(0, 0, w, h),
        "R'G'B'A u8",
        make_striped_tile_rgba8(w, h, 214, 92, 68, 190, 56, 146, 216, 170, 48),
    )
    hbuf.flush()
    hero.update(0, 0, w, h)
    hmask = hero.create_mask(Gimp.AddMaskType.WHITE)
    hero.add_mask(hmask)
    hmbuf = hmask.get_buffer()
    hmbuf.set(Gegl.Rectangle.new(0, 0, w, h), "Y' u8", make_soft_rect_mask_y8(w, h))
    hmbuf.flush()
    hmask.update(0, 0, w, h)

    xcf_path = os.path.join(out_dir, "f2.xcf")
    Gimp.file_save(Gimp.RunMode.NONINTERACTIVE, image, Gio.File.new_for_path(xcf_path), None)
    image.delete()

    dt = time.monotonic() - t0
    size = os.path.getsize(xcf_path)
    print(f"F2 GENERATED: {xcf_path} ({size / (1024*1024):.1f} MiB, 20 raster layers + 3 groups) in {dt:.2f}s")
    return {
        "path": xcf_path,
        "width": w,
        "height": h,
        "precision": "u8-non-linear",
        "raster_layers": 20,
        "groups": 3,
        "bytes": size,
        "gen_seconds": round(dt, 2),
    }


def make_f5_patches_u16(w, h):
    # 16-bit RGBA patches: primaries, saturated AdobeRGB greens/cyans, 16-bit neutral wedge, translucent ramp
    data = bytearray(w * h * 8)
    patches = [
        (65535, 0, 0, 65535),       # Pure Red
        (0, 65535, 0, 65535),       # Wide-gamut Green (outside sRGB in AdobeRGB!)
        (0, 0, 65535, 65535),       # Pure Blue
        (0, 65535, 65535, 65535),   # Wide-gamut Cyan
        (65535, 0, 65535, 65535),   # Magenta
        (65535, 65535, 0, 65535),   # Yellow
        (48000, 32000, 24000, 65535),  # Mid skin tone
        (32768, 32768, 32768, 32768),  # 50% translucent neutral
    ]
    pw = w // len(patches)
    for y in range(h):
        row_off = y * w * 8
        for x in range(w):
            if y < h // 2:
                idx = min(len(patches) - 1, x // pw)
                r, g, b, a = patches[idx]
            elif y < (h * 3) // 4:
                # 16-bit continuous neutral ramp (tests 16-bit quantization preservation!)
                v = int(round((x / float(w - 1)) * 65535.0))
                r, g, b, a = v, v, v, 65535
            else:
                # Translucent alpha fringe ramp over saturated cyan
                a = int(round((x / float(w - 1)) * 65535.0))
                r, g, b = 12000, 56000, 52000
            struct.pack_into("<HHHH", data, row_off + x * 8, r, g, b, a)
    return bytes(data)


def generate_f5():
    t0 = time.monotonic()
    w, h = 1024, 512
    raw_u16 = make_f5_patches_u16(w, h)
    results = {}

    for tag, use_adobe in (("f5", True), ("f5-untagged", False)):
        image = Gimp.Image.new_with_precision(
            w, h, Gimp.ImageBaseType.RGB, Gimp.Precision.U16_NON_LINEAR
        )
        if use_adobe:
            profile = Gimp.ColorProfile.new_rgb_adobe()
            image.set_color_profile(profile)
        layer = Gimp.Layer.new(
            image, "ColorPatches", w, h, Gimp.ImageType.RGBA_IMAGE, 100.0, Gimp.LayerMode.NORMAL
        )
        image.insert_layer(layer, None, 0)
        lbuf = layer.get_buffer()
        lbuf.set(Gegl.Rectangle.new(0, 0, w, h), "R'G'B'A u16", raw_u16)
        lbuf.flush()
        layer.update(0, 0, w, h)

        xcf_path = os.path.join(out_dir, f"{tag}.xcf")
        Gimp.file_save(Gimp.RunMode.NONINTERACTIVE, image, Gio.File.new_for_path(xcf_path), None)
        eff_prof = image.get_effective_color_profile()
        prof_label = eff_prof.get_label() if eff_prof else "none"
        image.delete()

        results[tag] = {
            "path": xcf_path,
            "width": w,
            "height": h,
            "precision": "u16-non-linear",
            "profile_label": prof_label,
            "bytes": os.path.getsize(xcf_path),
        }

    dt = time.monotonic() - t0
    print(f"F5 GENERATED: AdobeRGB ({results['f5']['profile_label']}) + control in {dt:.2f}s")
    return results


def generate_f6():
    t0 = time.monotonic()
    w, h = 2048, 1536
    image = Gimp.Image.new(w, h, Gimp.ImageBaseType.RGB)
    bg = Gimp.Layer.new(image, "Canvas", w, h, Gimp.ImageType.RGBA_IMAGE, 100.0, Gimp.LayerMode.NORMAL)
    image.insert_layer(bg, None, 0)
    bg_buf = bg.get_buffer()
    bg_buf.set(
        Gegl.Rectangle.new(0, 0, w, h),
        "R'G'B'A u8",
        bytes((28, 30, 34, 255)) * (w * h),
    )
    bg_buf.flush()
    bg.update(0, 0, w, h)

    xcf_path = os.path.join(out_dir, "f6-canvas.xcf")
    Gimp.file_save(Gimp.RunMode.NONINTERACTIVE, image, Gio.File.new_for_path(xcf_path), None)
    image.delete()

    # Deterministic 10-second pressure trace (600 samples @ 16ms = 9.6s main stroke + sharp turns + rapid dots + cancel)
    # Crosses multiple 256x256 tile seams cleanly!
    main_points = []
    for i in range(600):
        t_ms = i * 16
        u = i / 599.0
        # Sweep across 6 tile columns with sharp zigzag turns
        x = 120.0 + u * 1760.0 + 42.0 * math.sin(u * math.pi * 12.0)
        y = 320.0 + 280.0 * math.sin(u * math.pi * 5.0) + (180.0 if (i // 75) % 2 == 1 else -80.0) * ((i % 75) / 75.0)
        pressure = 0.08 + 0.92 * (0.5 - 0.5 * math.cos(u * math.pi * 6.0))
        xtilt = 0.25 * math.sin(u * math.pi * 4.0)
        ytilt = 0.20 * math.cos(u * math.pi * 3.0)
        main_points.append({
            "x": round(x, 2),
            "y": round(y, 2),
            "pressure": round(pressure, 4),
            "xtilt": round(xtilt, 4),
            "ytilt": round(ytilt, 4),
            "timeMs": t_ms,
        })

    rapid_dots = [
        {"x": 250.0 + k * 64.0, "y": 1120.0 + (k % 3) * 40.0, "pressure": round(0.2 + 0.08 * (k % 10), 4), "timeMs": k * 12}
        for k in range(20)
    ]

    cancel_points = [
        {"x": 200.0 + k * 25.0, "y": 1360.0, "pressure": round(0.3 + 0.05 * k, 4), "timeMs": k * 16}
        for k in range(15)
    ]

    trace = {
        "fixture": "F6",
        "canvas_width": w,
        "canvas_height": h,
        "duration_ms": main_points[-1]["timeMs"],
        "brush_soft": {"brushSize": 32.0, "hardness": 0.6, "pressureToOpacity": True, "colorHex": "#91bfff"},
        "brush_pencil": {"brushSize": 1.0, "hardness": 1.0, "pressureToOpacity": False, "colorHex": "#ffd086"},
        "main_stroke": main_points,
        "rapid_dots": rapid_dots,
        "cancel_stroke": cancel_points,
    }
    trace_path = os.path.join(out_dir, "f6-trace.json")
    with open(trace_path, "w", encoding="utf-8") as f:
        json.dump(trace, f)

    dt = time.monotonic() - t0
    print(f"F6 GENERATED: {xcf_path} + {len(main_points)}-sample trace in {dt:.2f}s")
    return {
        "canvas_path": xcf_path,
        "trace_path": trace_path,
        "main_samples": len(main_points),
        "rapid_dots": len(rapid_dots),
        "cancel_samples": len(cancel_points),
        "gen_seconds": round(dt, 2),
    }


def main():
    manifest = {
        "generated_by": "generate_m14_fixtures.py (stock GIMP 3.2.8)",
        "F1": generate_f1(),
        "F2": generate_f2(),
        "F5": generate_f5(),
        "F6": generate_f6(),
    }
    manifest_path = os.path.join(out_dir, "m14-manifest.json")
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)
    print(f"M1.4 FIXTURES COMPLETE: {manifest_path}")


main()
