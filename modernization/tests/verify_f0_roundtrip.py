#!/usr/bin/env python3
"""
Cross-editor stock GIMP verifier for M1.1-M1.2 round-trip output.
Opens $GIMP_NEXT_VERIFY_XCF in stock GIMP 3.2.8, asserts layer tree +
soft mask + editable text layer + revised live gegl:gaussian-blur (~9.0),
and compares stock GIMP's composite RGBA8 pixels against
$GIMP_NEXT_VERIFY_HARNESS_RGBA.
"""

import math
import os
import sys

import gi
gi.require_version("Gegl", "0.4")
gi.require_version("Gimp", "3.0")
from gi.repository import Gegl, Gimp, Gio

xcf_path = os.environ["GIMP_NEXT_VERIFY_XCF"]
harness_rgba_path = os.environ.get("GIMP_NEXT_VERIFY_HARNESS_RGBA", "")
merged_rgba_path = os.environ.get("GIMP_NEXT_VERIFY_MERGED_RGBA", "")


def find_layer(layers, name):
    for l in layers:
        if l.get_name() == name:
            return l
        if isinstance(l, Gimp.GroupLayer):
            found = find_layer(l.get_children(), name)
            if found:
                return found
    return None


def main():
    xcf_file = Gio.File.new_for_path(xcf_path)
    image = Gimp.file_load(Gimp.RunMode.NONINTERACTIVE, xcf_file)
    assert image is not None, f"Stock GIMP failed to open {xcf_path}"
    assert image.get_width() == 1024 and image.get_height() == 768, (
        f"Unexpected dims: {image.get_width()}x{image.get_height()}"
    )

    layers = image.get_layers()
    bg = find_layer(layers, "Background")
    subj = find_layer(layers, "Subject")
    grp = find_layer(layers, "OverlayGroup")
    badge = find_layer(layers, "Badge")
    title = find_layer(layers, "Title")

    assert bg is not None, "Missing Background"
    assert subj is not None, "Missing Subject"
    assert subj.get_mask() is not None, "Subject soft mask lost on round-trip!"
    assert isinstance(grp, Gimp.GroupLayer), "OverlayGroup lost group type!"
    assert badge is not None, "Missing Badge inside OverlayGroup"
    assert isinstance(title, Gimp.TextLayer), "Title lost editable GimpTextLayer type!"

    # Verify Subject's original F0 live blur survived
    subj_blurs = [f for f in subj.get_filters() if f.get_operation_name() == "gegl:gaussian-blur"]
    assert len(subj_blurs) >= 1, "Subject's F0 live blur lost!"

    # Verify Background's newly added & revised live blur survived with std-dev ~ 9.0
    bg_blurs = [f for f in bg.get_filters() if f.get_operation_name() == "gegl:gaussian-blur"]
    assert len(bg_blurs) >= 1, "Background's revised live blur lost on round-trip!"
    cfg = bg_blurs[0].get_config()
    sx = float(cfg.get_property("std-dev-x"))
    sy = float(cfg.get_property("std-dev-y"))
    assert math.isclose(sx, 9.0, rel_tol=1e-4, abs_tol=1e-3), f"Expected std-dev-x ~9.0, got {sx}"
    assert math.isclose(sy, 9.0, rel_tol=1e-4, abs_tol=1e-3), f"Expected std-dev-y ~9.0, got {sy}"
    print(f"STOCK GIMP STRUCTURE OK: Background live blur std-dev=({sx:.3f}, {sy:.3f}), Subject mask+blur OK, Title TextLayer OK")

    # Compare stock GIMP rendered composite against harness outputs
    if (harness_rgba_path and os.path.isfile(harness_rgba_path)) or (
        merged_rgba_path and os.path.isfile(merged_rgba_path)
    ):
        dup = image.duplicate()
        merged = dup.merge_visible_layers(Gimp.MergeType.CLIP_TO_IMAGE)
        rect = Gegl.Rectangle.new(0, 0, 1024, 768)
        stock_rgba = merged.get_buffer().get(rect, 1.0, "R'G'B'A u8", Gegl.AbyssPolicy.NONE)
        dup.delete()

        def compare_buf(label, path, max_allowed, max_mismatch_bytes=None):
            other = open(path, "rb").read()
            assert len(stock_rgba) == len(other), (
                f"{label} size mismatch: stock={len(stock_rgba)} other={len(other)}"
            )
            mismatches = 0
            max_diff = 0
            for a, b in zip(stock_rgba, other):
                d = abs(a - b)
                if d:
                    mismatches += 1
                    if d > max_diff:
                        max_diff = d
            print(f"STOCK GIMP PIXEL PARITY ({label}): byte_mismatches={mismatches}/{len(stock_rgba)} max_channel_diff={max_diff}")
            assert max_diff <= max_allowed, (
                f"{label} exceeded tolerance {max_allowed}: max_diff={max_diff}, mismatches={mismatches}"
            )
            if max_mismatch_bytes is not None:
                assert mismatches <= max_mismatch_bytes, (
                    f"{label} mismatch count {mismatches} exceeded cap {max_mismatch_bytes}"
                )

        # Across separate GIMP processes, babl's startup fast-path fish benchmark can
        # select slightly different SIMD/scalar rounding (verified: stock GIMP vs
        # itself on f0-revised-2.xcf varies by 0-23 bytes out of 3,145,728, max_diff=1).
        if merged_rgba_path and os.path.isfile(merged_rgba_path):
            compare_buf("merged-export", merged_rgba_path, max_allowed=1, max_mismatch_bytes=128)
        if harness_rgba_path and os.path.isfile(harness_rgba_path):
            compare_buf("live-projection", harness_rgba_path, max_allowed=1)

    image.delete()
    print("STOCK GIMP CROSS-EDITOR VERIFICATION PASSED!")


main()
