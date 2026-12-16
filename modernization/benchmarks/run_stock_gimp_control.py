#!/usr/bin/env python3
"""
Native stock GIMP 3.2.8 headless control benchmark (Section 16 comparison baseline).
Executed inside stock gimp-console-3.2 via run_in_build_gimp.py against identical F1, F2, F5 fixtures.
"""

import json
import os
import time

import gi
gi.require_version("Gegl", "0.4")
gi.require_version("Gimp", "3.0")
from gi.repository import Gegl, Gimp, Gio

gen_dir = os.environ["GIMP_NEXT_M14_OUT_DIR"]
out_path = os.environ["GIMP_NEXT_STOCK_BENCH_OUT"]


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
    results = {}

    # 1. F1 (12,000 x 12,000 RGBA16) open + scaled 0.1x fit read
    t0 = time.perf_counter()
    f1 = Gimp.file_load(Gimp.RunMode.NONINTERACTIVE, Gio.File.new_for_path(os.path.join(gen_dir, "f1.xcf")))
    f1_open_ms = (time.perf_counter() - t0) * 1000.0
    t1 = time.perf_counter()
    dup = f1.duplicate()
    merged = dup.merge_visible_layers(Gimp.MergeType.CLIP_TO_IMAGE)
    mbuf = merged.get_buffer()
    _ = mbuf.get(Gegl.Rectangle.new(0, 0, 1200, 1200), 0.1, "R'G'B'A u8", Gegl.AbyssPolicy.NONE)
    f1_fit_ms = (time.perf_counter() - t1) * 1000.0
    dup.delete()
    f1.delete()
    results["F1"] = {
        "open_ms": round(f1_open_ms, 2),
        "merge_plus_fit_read_ms": round(f1_fit_ms, 2),
    }

    # 2. F2 (3840x2160 20 layers) open + 50 opacity steps + blur filter add
    t0 = time.perf_counter()
    f2 = Gimp.file_load(Gimp.RunMode.NONINTERACTIVE, Gio.File.new_for_path(os.path.join(gen_dir, "f2.xcf")))
    f2_open_ms = (time.perf_counter() - t0) * 1000.0
    hero = find_layer(f2.get_layers(), "HeroScrub")
    op_times = []
    for step in range(50):
        t_s = time.perf_counter()
        hero.set_opacity(100.0 - 75.0 * (step + 1) / 50.0)
        op_times.append((time.perf_counter() - t_s) * 1000.0)

    t_b = time.perf_counter()
    blur = Gimp.DrawableFilter.new(hero, "gegl:gaussian-blur", "Stock F2 Blur")
    cfg = blur.get_config()
    cfg.set_property("std-dev-x", 8.0)
    cfg.set_property("std-dev-y", 8.0)
    hero.append_filter(blur)
    blur_add_ms = (time.perf_counter() - t_b) * 1000.0
    f2.delete()

    op_sorted = sorted(op_times)
    results["F2"] = {
        "open_ms": round(f2_open_ms, 2),
        "opacity_50_p50_ms": round(op_sorted[24], 3),
        "opacity_50_p95_ms": round(op_sorted[47], 3),
        "opacity_50_max_ms": round(max(op_times), 3),
        "blur_append_ms": round(blur_add_ms, 2),
    }

    # 3. F5 AdobeRGB 16-bit verification
    f5 = Gimp.file_load(Gimp.RunMode.NONINTERACTIVE, Gio.File.new_for_path(os.path.join(gen_dir, "f5.xcf")))
    prof = f5.get_effective_color_profile()
    results["F5"] = {
        "precision": f5.get_precision().value_nick,
        "profile_label": prof.get_label() if prof else None,
        "is_rgb": bool(prof.is_rgb()) if prof else False,
    }
    f5.delete()

    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as f:
        json.dump(results, f, indent=2)
    print("STOCK GIMP CONTROL BENCHMARK:", json.dumps(results, indent=2))


main()
