#!/usr/bin/env python3
"""
Deterministic generator for Fixture F0 (Section 16 of GIMP-Application-Design.md).
Executed inside stock GIMP 3.2.8 via python-fu-eval (tools/in-build-gimp.py).

Produces inside $GIMP_NEXT_F0_OUT_DIR:
  - f0.xcf              : 1024x768 layered XCF (Background + rotated asymmetric
                          marker, offset Subject with soft mask + live Gaussian
                          blur, OverlayGroup/Badge, live Title text layer)
  - f0-reference.png    : Stock GIMP PNG export of the composite
  - f0-reference.rgba   : Raw 1024x768 R'G'B'A u8 composite bytes from stock GIMP
  - f0-manifest.json    : Expected tree metadata, filter params, and SHA-256 hashes
  - f0-missing-op.xcf   : Valid XCF copy with 'gegl:gaussian-blur' patched to
                          equal-length 'gegl:missing-op-xx' for T7 warning test
"""

import hashlib
import json
import math
import os
import sys

import gi
gi.require_version("Gegl", "0.4")
gi.require_version("Gimp", "3.0")
from gi.repository import Gegl, Gimp, Gio

W, H = 1024, 768
out_dir = os.environ["GIMP_NEXT_F0_OUT_DIR"]
os.makedirs(out_dir, exist_ok=True)


def set_layer_rgba8(drawable, width, height, buf_bytes):
    buf = drawable.get_buffer()
    rect = Gegl.Rectangle.new(0, 0, width, height)
    buf.set(rect, "R'G'B'A u8", buf_bytes)
    buf.flush()
    drawable.update(0, 0, width, height)


def set_mask_y8(mask, width, height, buf_bytes):
    buf = mask.get_buffer()
    rect = Gegl.Rectangle.new(0, 0, width, height)
    buf.set(rect, "Y' u8", buf_bytes)
    buf.flush()
    mask.update(0, 0, width, height)


def make_background_rgba(w, h):
    data = bytearray(w * h * 4)
    # Rotated asymmetric L-marker centered near (210, 190), rotated 22 degrees
    cx, cy = 210.0, 190.0
    ang = math.radians(-22.0)
    ca, sa = math.cos(ang), math.sin(ang)

    for y in range(h):
        row_off = y * w * 4
        b_base = int(32 + (y * 96) // h)
        for x in range(w):
            r = int(28 + (x * 72) // w)
            g = int(36 + ((x + y) * 56) // (w + h))
            b = b_base

            # Crisp 64px grid ticks (helps catch sub-pixel / tile seam errors)
            if (x % 64 == 0 and y % 8 < 4) or (y % 64 == 0 and x % 8 < 4):
                r, g, b = 70, 76, 86

            # Rotated asymmetric L-shaped marker + dot in one corner
            dx = x - cx
            dy = y - cy
            rx = dx * ca - dy * sa
            ry = dx * sa + dy * ca
            in_vert = (-55.0 <= rx <= -25.0) and (-70.0 <= ry <= 55.0)
            in_horiz = (-55.0 <= rx <= 65.0) and (25.0 <= ry <= 55.0)
            in_dot = ((rx - 40.0) ** 2 + (ry + 40.0) ** 2) <= 18.0 ** 2
            if in_vert or in_horiz:
                r, g, b = 232, 92, 54
            elif in_dot:
                r, g, b = 248, 214, 72

            idx = row_off + x * 4
            data[idx] = r
            data[idx + 1] = g
            data[idx + 2] = b
            data[idx + 3] = 255
    return bytes(data)


def make_subject_rgba(w, h):
    data = bytearray(w * h * 4)
    for y in range(h):
        row_off = y * w * 4
        for x in range(w):
            # Distinct diagonal stripes + bright asymmetric corner block
            stripe = ((x + y) // 24) % 2
            if x < 96 and y < 96:
                r, g, b = 240, 240, 248
            elif stripe == 0:
                r, g, b = 52, 138, 224
            else:
                r, g, b = 34, 88, 168
            idx = row_off + x * 4
            data[idx] = r
            data[idx + 1] = g
            data[idx + 2] = b
            data[idx + 3] = 255
    return bytes(data)


def make_soft_mask_y8(w, h):
    data = bytearray(w * h)
    cx, cy = w * 0.5, h * 0.5
    rx_max, ry_max = w * 0.48, h * 0.48
    for y in range(h):
        row_off = y * w
        dy = (y - cy) / ry_max
        for x in range(w):
            dx = (x - cx) / rx_max
            dist = math.sqrt(dx * dx + dy * dy)
            if dist <= 0.55:
                v = 255
            elif dist >= 1.0:
                v = 0
            else:
                t = (1.0 - dist) / 0.45
                # Smoothstep feather
                v = int(round(255.0 * (t * t * (3.0 - 2.0 * t))))
            data[row_off + x] = v
    return bytes(data)


def make_badge_rgba(w, h):
    data = bytearray(w * h * 4)
    for y in range(h):
        row_off = y * w * 4
        for x in range(w):
            border = x < 6 or y < 6 or x >= w - 6 or y >= h - 6
            idx = row_off + x * 4
            if border:
                data[idx:idx + 4] = bytes((245, 245, 250, 255))
            elif x < 40 and y < 40:
                data[idx:idx + 4] = bytes((235, 76, 130, 235))
            else:
                data[idx:idx + 4] = bytes((38, 178, 152, 210))
    return bytes(data)


def main():
    image = Gimp.Image.new(W, H, Gimp.ImageBaseType.RGB)
    image.set_resolution(300.0, 300.0)

    # 1. Background raster layer (1024x768)
    bg = Gimp.Layer.new(image, "Background", W, H,
                        Gimp.ImageType.RGBA_IMAGE, 100.0,
                        Gimp.LayerMode.NORMAL)
    image.insert_layer(bg, None, 0)
    set_layer_rgba8(bg, W, H, make_background_rgba(W, H))

    # 2. Offset Subject raster layer (512x384 at +180, +120) with soft mask + live blur
    sub_w, sub_h = 512, 384
    sub_ox, sub_oy = 180, 120
    subj = Gimp.Layer.new(image, "Subject", sub_w, sub_h,
                          Gimp.ImageType.RGBA_IMAGE, 85.0,
                          Gimp.LayerMode.NORMAL)
    image.insert_layer(subj, None, 0)
    subj.set_offsets(sub_ox, sub_oy)
    set_layer_rgba8(subj, sub_w, sub_h, make_subject_rgba(sub_w, sub_h))

    mask = subj.create_mask(Gimp.AddMaskType.WHITE)
    subj.add_mask(mask)
    set_mask_y8(mask, sub_w, sub_h, make_soft_mask_y8(sub_w, sub_h))

    blur = Gimp.DrawableFilter.new(subj, "gegl:gaussian-blur", "F0 Subject Blur")
    blur_cfg = blur.get_config()
    blur_cfg.set_property("std-dev-x", 3.0)
    blur_cfg.set_property("std-dev-y", 3.0)
    subj.append_filter(blur)

    # 3. Group layer with nested raster child
    grp = Gimp.GroupLayer.new(image, "OverlayGroup")
    image.insert_layer(grp, None, 0)

    badge_w, badge_h = 160, 120
    badge_ox, badge_oy = 760, 80
    badge = Gimp.Layer.new(image, "Badge", badge_w, badge_h,
                           Gimp.ImageType.RGBA_IMAGE, 90.0,
                           Gimp.LayerMode.NORMAL)
    image.insert_layer(badge, grp, 0)
    badge.set_offsets(badge_ox, badge_oy)
    set_layer_rgba8(badge, badge_w, badge_h, make_badge_rgba(badge_w, badge_h))

    # 4. Live editable text layer
    font = Gimp.context_get_font()
    title = Gimp.TextLayer.new(image, "GIMP-next F0", font, 48.0, Gimp.Unit.pixel())
    title.set_name("Title")
    image.insert_layer(title, None, 0)
    text_color = Gegl.Color.new("white")
    text_color.set_rgba(0.96, 0.97, 0.99, 1.0)
    title.set_color(text_color)
    title.set_offsets(64, 650)

    # Save F0 XCF via stock GIMP
    xcf_path = os.path.join(out_dir, "f0.xcf")
    xcf_file = Gio.File.new_for_path(xcf_path)
    Gimp.file_save(Gimp.RunMode.NONINTERACTIVE, image, xcf_file, None)

    # Reopen F0 in stock GIMP so reference composite reflects exact post-reload state
    image.delete()
    reopened = Gimp.file_load(Gimp.RunMode.NONINTERACTIVE, xcf_file)

    # Export reference PNG via stock GIMP
    png_path = os.path.join(out_dir, "f0-reference.png")
    Gimp.file_save(Gimp.RunMode.NONINTERACTIVE, reopened,
                   Gio.File.new_for_path(png_path), None)

    # Compute stock GIMP composite RGBA8 bytes via duplicate + merge_visible_layers
    dup = reopened.duplicate()
    merged = dup.merge_visible_layers(Gimp.MergeType.CLIP_TO_IMAGE)
    mbuf = merged.get_buffer()
    rect = Gegl.Rectangle.new(0, 0, W, H)
    rgba_bytes = mbuf.get(rect, 1.0, "R'G'B'A u8", Gegl.AbyssPolicy.NONE)
    dup.delete()

    rgba_path = os.path.join(out_dir, "f0-reference.rgba")
    with open(rgba_path, "wb") as f:
        f.write(rgba_bytes)

    # Collect structure manifest from reopened stock document
    def dump_layer(layer):
        ok, ox, oy = layer.get_offsets()
        filters_info = []
        for flt in layer.get_filters():
            cfg = flt.get_config()
            props = {}
            if flt.get_operation_name() == "gegl:gaussian-blur":
                props["std-dev-x"] = float(cfg.get_property("std-dev-x"))
                props["std-dev-y"] = float(cfg.get_property("std-dev-y"))
            filters_info.append({
                "name": flt.get_name(),
                "operation": flt.get_operation_name(),
                "visible": bool(flt.get_visible()),
                "properties": props,
            })
        info = {
            "name": layer.get_name(),
            "type": type(layer).__name__,
            "width": layer.get_width(),
            "height": layer.get_height(),
            "offset": [ox, oy],
            "opacity": float(layer.get_opacity()),
            "visible": bool(layer.get_visible()),
            "has_mask": layer.get_mask() is not None,
            "filters": filters_info,
        }
        if isinstance(layer, Gimp.GroupLayer):
            info["children"] = [dump_layer(c) for c in layer.get_children()]
        return info

    manifest = {
        "fixture": "F0",
        "width": reopened.get_width(),
        "height": reopened.get_height(),
        "xcf_sha256": hashlib.sha256(open(xcf_path, "rb").read()).hexdigest(),
        "rgba_sha256": hashlib.sha256(rgba_bytes).hexdigest(),
        "rgba_bytes": len(rgba_bytes),
        "layers": [dump_layer(l) for l in reopened.get_layers()],
    }
    manifest_path = os.path.join(out_dir, "f0-manifest.json")
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)

    # Create T7 missing-GEGL-op fixture by equal-length op-name substitution
    xcf_raw = open(xcf_path, "rb").read()
    needle = b"gegl:gaussian-blur"
    replacement = b"gegl:missing-op-xx"
    assert len(needle) == len(replacement)
    assert needle in xcf_raw, "Expected gegl:gaussian-blur in serialized f0.xcf"
    missing_op_path = os.path.join(out_dir, "f0-missing-op.xcf")
    with open(missing_op_path, "wb") as f:
        f.write(xcf_raw.replace(needle, replacement, 1))

    reopened.delete()
    print(f"F0 GENERATED OK: {xcf_path} (rgba sha256={manifest['rgba_sha256'][:16]}...)")


main()
