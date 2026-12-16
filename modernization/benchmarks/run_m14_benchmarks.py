#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""
M1.4 Benchmark Suite for GIMP-next (Section 16 of GIMP-Application-Design.md).
Measures persistent zero-GTK gimp-next-worker across F1, F2, F5, F6 and
20-cycle memory stability, recording raw JSON + concise summary table.
"""

import json
import math
import os
import platform
import statistics
import struct
import subprocess
import sys
import tempfile
import time
from pathlib import Path

HEADER = struct.Struct("<II")


def read_exact(pipe, count):
    buf = bytearray()
    while len(buf) < count:
        part = pipe.read(count - len(buf))
        if not part:
            raise EOFError(f"worker EOF after {len(buf)}/{count} bytes")
        buf.extend(part)
    return bytes(buf)


def get_rss_mib(pid):
    out = subprocess.check_output(["ps", "-o", "rss=", "-p", str(pid)], text=True).strip()
    return round(int(out) / 1024.0, 2) if out else 0.0


def pct(values, p):
    if not values:
        return 0.0
    s = sorted(values)
    idx = min(len(s) - 1, max(0, int(math.ceil((p / 100.0) * len(s))) - 1))
    return round(s[idx], 3)


def summarize_ms(values):
    if not values:
        return {"count": 0, "p50_ms": 0.0, "p95_ms": 0.0, "max_ms": 0.0, "mean_ms": 0.0}
    return {
        "count": len(values),
        "p50_ms": pct(values, 50),
        "p95_ms": pct(values, 95),
        "max_ms": round(max(values), 3),
        "mean_ms": round(statistics.mean(values), 3),
    }


class WorkerClient:
    def __init__(self, binary_path):
        self.binary_path = str(binary_path)
        t0 = time.perf_counter()
        self.proc = subprocess.Popen(
            [self.binary_path],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
        )
        self.seq = 0
        self.session = None
        ping_resp, _, ping_wall = self.call("session.ping")
        self.launch_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        self.session = ping_resp["session"]
        self.ping_wall_ms = ping_wall

    def call(self, command, *, document=None, incarnation=None, base_revision=-1, **args):
        self.seq += 1
        req = {
            "protocol": 1,
            "requestId": f"b-{self.seq}",
            "command": command,
            "arguments": args,
        }
        if self.session:
            req["session"] = self.session
        if document is not None:
            req["document"] = document
            req["incarnation"] = incarnation
            req["baseRevision"] = base_revision

        raw = json.dumps(req, separators=(",", ":")).encode("utf-8")
        t0 = time.perf_counter()
        self.proc.stdin.write(HEADER.pack(len(raw), 0))
        self.proc.stdin.write(raw)
        self.proc.stdin.flush()

        json_len, bin_len = HEADER.unpack(read_exact(self.proc.stdout, HEADER.size))
        resp = json.loads(read_exact(self.proc.stdout, json_len).decode("utf-8"))
        payload = read_exact(self.proc.stdout, bin_len) if bin_len else b""
        wall_ms = (time.perf_counter() - t0) * 1000.0
        if not resp.get("ok"):
            raise RuntimeError(f"{command} failed: {resp}")
        return resp, payload, wall_ms

    def close(self):
        try:
            self.proc.stdin.close()
            self.proc.wait(timeout=15)
        except Exception:
            self.proc.kill()
            self.proc.wait()


def find_layer(layers, name):
    for l in layers:
        if l["name"] == name:
            return l
        found = find_layer(l.get("children", []), name)
        if found:
            return found
    return None


def read_tiled_grid(client, doc_id, inc, img_w, img_h, scale, tile_size=256, max_w=None, max_h=None, start_x=0, start_y=0):
    scaled_w = math.ceil(img_w * scale)
    scaled_h = math.ceil(img_h * scale)
    end_x = min(scaled_w, start_x + (max_w if max_w is not None else scaled_w))
    end_y = min(scaled_h, start_y + (max_h if max_h is not None else scaled_h))

    wall_list = []
    worker_list = []
    total_bytes = 0
    t0 = time.perf_counter()
    for ty in range(start_y, end_y, tile_size):
        th = min(tile_size, end_y - ty)
        for tx in range(start_x, end_x, tile_size):
            tw = min(tile_size, end_x - tx)
            resp, payload, wall_ms = client.call(
                "projection.readRect",
                document=doc_id,
                incarnation=inc,
                x=tx,
                y=ty,
                width=tw,
                height=th,
                scale=scale,
            )
            wall_list.append(wall_ms)
            worker_list.append(resp["workerMs"])
            total_bytes += len(payload)
    total_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    return {
        "tiles": len(wall_list),
        "total_ms": total_ms,
        "total_bytes": total_bytes,
        "tile_wall": summarize_ms(wall_list),
        "tile_worker": summarize_ms(worker_list),
    }


def read_dirty_tiles(client, doc_id, inc, dirty_regions, img_w, img_h, scale=1.0, tile_size=256):
    scaled_w = math.ceil(img_w * scale)
    scaled_h = math.ceil(img_h * scale)
    tile_coords = set()
    for r in dirty_regions:
        x0 = max(0, int(math.floor(r["x"] * scale)) // tile_size)
        y0 = max(0, int(math.floor(r["y"] * scale)) // tile_size)
        x1 = min((scaled_w - 1) // tile_size, int(math.floor((r["x"] + r["width"] - 1) * scale)) // tile_size)
        y1 = min((scaled_h - 1) // tile_size, int(math.floor((r["y"] + r["height"] - 1) * scale)) // tile_size)
        for ty in range(y0, y1 + 1):
            for tx in range(x0, x1 + 1):
                tile_coords.add((tx, ty))

    total_bytes = 0
    t0 = time.perf_counter()
    for tx, ty in sorted(tile_coords):
        rx = tx * tile_size
        ry = ty * tile_size
        rw = min(tile_size, scaled_w - rx)
        rh = min(tile_size, scaled_h - ry)
        _, payload, _ = client.call(
            "projection.readRect",
            document=doc_id,
            incarnation=inc,
            x=rx,
            y=ry,
            width=rw,
            height=rh,
            scale=scale,
        )
        total_bytes += len(payload)
    return len(tile_coords), total_bytes, (time.perf_counter() - t0) * 1000.0


def bench_f1(worker_bin, f1_path):
    client = WorkerClient(worker_bin)
    try:
        rss_before = get_rss_mib(client.proc.pid)
        resp, _, open_ms = client.call("document.open", path=str(f1_path))
        snap = resp["data"]["snapshot"]
        doc_id, inc = snap["document"], snap["incarnation"]
        rss_after_open = get_rss_mib(client.proc.pid)

        # First useful fit preview: power-of-two mipmap scale=0.0625 (750x750 = 9 tiles) & scale=0.125 (1500x1500 = 36 tiles)
        fit_0625 = read_tiled_grid(client, doc_id, inc, snap["width"], snap["height"], scale=0.0625)
        fit_preview = read_tiled_grid(client, doc_id, inc, snap["width"], snap["height"], scale=0.125)
        rss_after_fit = get_rss_mib(client.proc.pid)

        # 100% zoom 1920x1080 center viewport (8x5 = 40 tiles @ 1.0)
        vp_100 = read_tiled_grid(
            client, doc_id, inc, snap["width"], snap["height"],
            scale=1.0, max_w=1920, max_h=1080, start_x=5040, start_y=5460,
        )

        # Partial damage on 12K: 32px brush dab on SparseAnnotations
        ann = find_layer(snap["layers"], "SparseAnnotations")
        b_resp, _, b_ms = client.call(
            "paint.begin",
            document=doc_id,
            incarnation=inc,
            layerId=ann["id"],
            component="layer",
            brushSize=32.0,
            hardness=0.8,
            pressureToOpacity=True,
            colorHex="#91bfff",
            coords={"x": 6000.0, "y": 6000.0, "pressure": 0.9},
        )
        stroke_id = b_resp["data"]["strokeId"]
        c_resp, _, c_ms = client.call(
            "paint.commit", document=doc_id, incarnation=inc, strokeId=stroke_id
        )
        dirty_rects = b_resp["data"].get("dirtyRegions", []) + c_resp["data"].get("dirtyRegions", [])
        dirty_area = sum(r["width"] * r["height"] for r in dirty_rects)
        n_tiles, dirty_bytes, dirty_read_ms = read_dirty_tiles(
            client, doc_id, inc, dirty_rects, snap["width"], snap["height"], scale=1.0
        )
        rss_peak = get_rss_mib(client.proc.pid)
        client.call("document.close", document=doc_id, incarnation=inc)
        rss_after_close = get_rss_mib(client.proc.pid)

        return {
            "launch_ms": client.launch_ms,
            "file_mib": round(os.path.getsize(f1_path) / (1024 * 1024), 1),
            "precision": snap["precision"],
            "open_wall_ms": round(open_ms, 2),
            "open_worker_ms": round(resp["workerMs"], 2),
            "first_fit_preview_0625_ms": round(open_ms + fit_0625["total_ms"], 2),
            "fit_tiles_0625": fit_0625,
            "first_fit_preview_0125_ms": round(open_ms + fit_preview["total_ms"], 2),
            "fit_tiles_0125": fit_preview,
            "viewport_1920x1080_at_100pct": vp_100,
            "local_32px_mark": {
                "begin_ms": round(b_ms, 2),
                "commit_ms": round(c_ms, 2),
                "dirty_rects": len(dirty_rects),
                "dirty_area_pct": round(100.0 * dirty_area / (snap["width"] * snap["height"]), 5),
                "dirty_tiles_read": n_tiles,
                "dirty_bytes": dirty_bytes,
                "dirty_read_ms": round(dirty_read_ms, 2),
            },
            "rss_mib": {
                "before_open": rss_before,
                "after_open": rss_after_open,
                "after_fit": rss_after_fit,
                "peak": rss_peak,
                "after_close": rss_after_close,
            },
        }
    finally:
        client.close()


def bench_f2(worker_bin, f2_path):
    client = WorkerClient(worker_bin)
    try:
        resp, _, open_ms = client.call("document.open", path=str(f2_path))
        snap = resp["data"]["snapshot"]
        doc_id, inc = snap["document"], snap["incarnation"]
        hero = find_layer(snap["layers"], "HeroScrub")

        # Warm viewport at 0.5x (1920x1080 = full 4K fit!)
        warm_fit = read_tiled_grid(client, doc_id, inc, snap["width"], snap["height"], scale=0.5)

        # 50-step opacity scrub (100% -> 25%) + cancel (measuring preview update + every-5th-tick full fit read)
        g_id = client.call("opacity.begin", document=doc_id, incarnation=inc, layerId=hero["id"])[0]["data"]["gestureId"]
        scrub_cmd_ms = []
        scrub_preview_total_ms = []
        for step in range(50):
            op = round(1.0 - (0.75 * (step + 1) / 50.0), 4)
            u_resp, _, u_ms = client.call(
                "opacity.update", document=doc_id, incarnation=inc, gestureId=g_id, opacity=op
            )
            scrub_cmd_ms.append(u_ms)
            if step % 5 == 0:
                # Measure full 1920x1080 scaled preview delivery after opacity tick
                grid = read_tiled_grid(client, doc_id, inc, snap["width"], snap["height"], scale=0.5)
                scrub_preview_total_ms.append(u_ms + grid["total_ms"])

        cancel_resp, _, cancel_ms = client.call("opacity.cancel", document=doc_id, incarnation=inc, gestureId=g_id)
        assert not cancel_resp["data"]["snapshot"]["dirty"]
        assert cancel_resp["data"]["snapshot"]["history"]["undoDepth"] == 0

        # Repeat scrub + commit
        g_id2 = client.call("opacity.begin", document=doc_id, incarnation=inc, layerId=hero["id"])[0]["data"]["gestureId"]
        client.call("opacity.update", document=doc_id, incarnation=inc, gestureId=g_id2, opacity=0.45)
        commit_resp, _, commit_ms = client.call("opacity.commit", document=doc_id, incarnation=inc, gestureId=g_id2)
        assert commit_resp["data"]["snapshot"]["history"]["undoDepth"] == 1
        commit_converge = read_tiled_grid(client, doc_id, inc, snap["width"], snap["height"], scale=0.5)

        # Live Gaussian blur on full-area 4K HeroScrub (Section 16 Filter gate: first scaled preview <= 250ms, cancel <= 100ms)
        fb_resp, _, fb_ms = client.call(
            "filter.previewBegin",
            document=doc_id,
            incarnation=inc,
            layerId=hero["id"],
            operation="gegl:gaussian-blur",
            name="F2 Blur",
            stdDevX=8.0,
            stdDevY=8.0,
        )
        prev_id = fb_resp["data"]["previewId"]
        blur_fit = read_tiled_grid(client, doc_id, inc, snap["width"], snap["height"], scale=0.5)
        abort_resp, _, abort_ms = client.call(
            "filter.previewAbort", document=doc_id, incarnation=inc, previewId=prev_id
        )
        assert abort_resp["data"]["aborted"]

        # Undo opacity commit back to clean
        client.call("history.undo", document=doc_id, incarnation=inc)
        client.call("document.close", document=doc_id, incarnation=inc)

        return {
            "open_wall_ms": round(open_ms, 2),
            "warm_fit_1920x1080": warm_fit,
            "opacity_50_scrub_cmd": summarize_ms(scrub_cmd_ms),
            "opacity_scrub_plus_full_1920x1080_tiles": summarize_ms(scrub_preview_total_ms),
            "opacity_cancel_ms": round(cancel_ms, 2),
            "opacity_commit_ms": round(commit_ms, 2),
            "opacity_commit_plus_fit_ms": round(commit_ms + commit_converge["total_ms"], 2),
            "blur_preview_begin_ms": round(fb_ms, 2),
            "blur_first_scaled_fit_total_ms": round(fb_ms + blur_fit["total_ms"], 2),
            "blur_cancel_ack_ms": round(abort_ms, 2),
            "rss_mib": get_rss_mib(client.proc.pid),
        }
    finally:
        client.close()


def bench_f5(worker_bin, f5_path, f5_untagged_path):
    client = WorkerClient(worker_bin)
    try:
        r_tagged, _, ms_tagged = client.call("document.open", path=str(f5_path))
        snap_t = r_tagged["data"]["snapshot"]
        # Sample in-gamut skin-tone patch (x=800, y=64): working-space values differ between
        # Adobe RGB (1998) and sRGB, while single-step ICC display conversion matches sRGB!
        cs_t, _, _ = client.call(
            "color.sample",
            document=snap_t["document"],
            incarnation=snap_t["incarnation"],
            x=800,
            y=64,
            radius=1,
            scope="merged",
        )
        _, px_tagged, _ = client.call(
            "projection.readRect",
            document=snap_t["document"],
            incarnation=snap_t["incarnation"],
            x=800,
            y=64,
            width=1,
            height=1,
            scale=1.0,
        )
        with tempfile.TemporaryDirectory() as tmp:
            copy_path = os.path.join(tmp, "f5-copy.xcf")
            client.call(
                "document.saveCopy",
                document=snap_t["document"],
                incarnation=snap_t["incarnation"],
                destPath=copy_path,
            )
            r_reopen, _, _ = client.call("document.open", path=copy_path)
            snap_r = r_reopen["data"]["snapshot"]
            assert snap_r["precision"] == "u16-non-linear"
            client.call("document.close", document=snap_r["document"], incarnation=snap_r["incarnation"])

        client.call("document.close", document=snap_t["document"], incarnation=snap_t["incarnation"])

        r_un, _, _ = client.call("document.open", path=str(f5_untagged_path))
        snap_u = r_un["data"]["snapshot"]
        cs_u, _, _ = client.call(
            "color.sample",
            document=snap_u["document"],
            incarnation=snap_u["incarnation"],
            x=800,
            y=64,
            radius=1,
            scope="merged",
        )
        _, px_untagged, _ = client.call(
            "projection.readRect",
            document=snap_u["document"],
            incarnation=snap_u["incarnation"],
            x=800,
            y=64,
            width=1,
            height=1,
            scale=1.0,
        )
        client.call("document.close", document=snap_u["document"], incarnation=snap_u["incarnation"])

        doc_t = cs_t["data"]["documentRgba"]
        doc_u = cs_u["data"]["documentRgba"]
        assert abs(doc_t[0] - doc_u[0]) > 0.03, (
            f"Expected distinct AdobeRGB vs sRGB working-space values: {doc_t} vs {doc_u}"
        )
        assert all(abs(int(a) - int(b)) <= 1 for a, b in zip(px_tagged, px_untagged)), (
            f"Expected single ICC display transform to match sRGB skin tone: {list(px_tagged)} vs {list(px_untagged)}"
        )

        return {
            "open_ms": round(ms_tagged, 2),
            "tagged_precision": snap_t["precision"],
            "reopened_precision": snap_r["precision"],
            "tagged_profile": snap_t.get("colorProfile"),
            "reopened_profile": snap_r.get("colorProfile"),
            "untagged_profile": snap_u.get("colorProfile"),
            "skin_patch_work_adobe_rgba": [round(v, 4) for v in doc_t],
            "skin_patch_work_srgb_rgba": [round(v, 4) for v in doc_u],
            "skin_patch_rgba8_adobe_to_srgb": list(px_tagged),
            "skin_patch_rgba8_untagged_srgb": list(px_untagged),
        }
    finally:
        client.close()


def bench_f6(worker_bin, canvas_path, trace_path):
    trace = json.loads(Path(trace_path).read_text(encoding="utf-8"))
    client = WorkerClient(worker_bin)
    try:
        resp, _, _ = client.call("document.open", path=str(canvas_path))
        snap = resp["data"]["snapshot"]
        doc_id, inc = snap["document"], snap["incarnation"]
        layer_id = snap["layers"][0]["id"]
        full_frame_bytes = snap["width"] * snap["height"] * 4

        results = {}
        for key in ("brush_soft", "brush_pencil"):
            brush = trace[key]
            pts = trace["main_stroke"]
            b_resp, _, b_ms = client.call(
                "paint.begin",
                document=doc_id,
                incarnation=inc,
                layerId=layer_id,
                component="layer",
                brushSize=brush["brushSize"],
                hardness=brush["hardness"],
                pressureToOpacity=brush["pressureToOpacity"],
                colorHex=brush["colorHex"],
                coords={k: pts[0][k] for k in ("x", "y", "pressure", "xtilt", "ytilt")},
            )
            stroke_id = b_resp["data"]["strokeId"]

            # Replay in 4-point coalesced batches (simulating 60 Hz frame delivery of 240 Hz pen / coalesced input)
            batch_e2e_ms = []
            batch_append_ms = []
            batch_dirty_bytes = []
            batch_dirty_tiles = []
            for i in range(1, len(pts), 4):
                batch = pts[i : i + 4]
                a_resp, _, a_ms = client.call(
                    "paint.append",
                    document=doc_id,
                    incarnation=inc,
                    strokeId=stroke_id,
                    points=batch,
                )
                dirty = a_resp["data"].get("dirtyRegions", [])
                n_tiles, d_bytes, d_ms = read_dirty_tiles(
                    client, doc_id, inc, dirty, snap["width"], snap["height"], scale=1.0
                )
                batch_append_ms.append(a_ms)
                batch_e2e_ms.append(a_ms + d_ms)
                batch_dirty_bytes.append(d_bytes)
                batch_dirty_tiles.append(n_tiles)

            c_resp, _, c_ms = client.call(
                "paint.commit", document=doc_id, incarnation=inc, strokeId=stroke_id
            )
            assert c_resp["data"]["committed"]

            results[key] = {
                "samples": len(pts),
                "batches": len(batch_append_ms),
                "begin_ms": round(b_ms, 2),
                "append_only": summarize_ms(batch_append_ms),
                "append_plus_dirty_tiles": summarize_ms(batch_e2e_ms),
                "commit_ms": round(c_ms, 2),
                "avg_dirty_bytes_per_batch": int(statistics.mean(batch_dirty_bytes)),
                "avg_dirty_pct_of_full_frame": round(
                    100.0 * statistics.mean(batch_dirty_bytes) / full_frame_bytes, 2
                ),
                "avg_dirty_tiles_per_batch": round(statistics.mean(batch_dirty_tiles), 2),
            }

        # Rapid dots (20 separate 1-point strokes -> 20 undo entries)
        undo_before = client.call("document.snapshot", document=doc_id, incarnation=inc)[0]["data"]["snapshot"]["history"]["undoDepth"]
        dot_ms = []
        for dot in trace["rapid_dots"]:
            t0 = time.perf_counter()
            b = client.call(
                "paint.begin",
                document=doc_id,
                incarnation=inc,
                layerId=layer_id,
                component="layer",
                brushSize=12.0,
                hardness=0.9,
                pressureToOpacity=True,
                colorHex="#ff3b6b",
                coords={"x": dot["x"], "y": dot["y"], "pressure": dot["pressure"]},
            )[0]["data"]["strokeId"]
            client.call("paint.commit", document=doc_id, incarnation=inc, strokeId=b)
            dot_ms.append((time.perf_counter() - t0) * 1000.0)
        undo_after = client.call("document.snapshot", document=doc_id, incarnation=inc)[0]["data"]["snapshot"]["history"]["undoDepth"]
        assert undo_after == undo_before + len(trace["rapid_dots"])

        # Canceled stroke -> zero undo change
        cpts = trace["cancel_stroke"]
        cb = client.call(
            "paint.begin",
            document=doc_id,
            incarnation=inc,
            layerId=layer_id,
            component="layer",
            brushSize=32.0,
            hardness=0.6,
            pressureToOpacity=True,
            colorHex="#ffffff",
            coords={"x": cpts[0]["x"], "y": cpts[0]["y"], "pressure": cpts[0]["pressure"]},
        )[0]["data"]["strokeId"]
        client.call("paint.append", document=doc_id, incarnation=inc, strokeId=cb, points=cpts[1:])
        c_res, _, cancel_ms = client.call("paint.cancel", document=doc_id, incarnation=inc, strokeId=cb)
        assert c_res["data"]["snapshot"]["history"]["undoDepth"] == undo_after

        client.call("document.close", document=doc_id, incarnation=inc)
        results["rapid_20_dots"] = summarize_ms(dot_ms)
        results["cancel_stroke_ms"] = round(cancel_ms, 2)
        return results
    finally:
        client.close()


def bench_memory_20_cycles(worker_bin, f2_path):
    client = WorkerClient(worker_bin)
    try:
        rss_per_cycle = []
        for cycle in range(1, 21):
            resp, _, _ = client.call("document.open", path=str(f2_path))
            snap = resp["data"]["snapshot"]
            doc_id, inc = snap["document"], snap["incarnation"]
            hero = find_layer(snap["layers"], "HeroScrub")
            gid = client.call("opacity.begin", document=doc_id, incarnation=inc, layerId=hero["id"])[0]["data"]["gestureId"]
            client.call("opacity.update", document=doc_id, incarnation=inc, gestureId=gid, opacity=0.5)
            client.call("opacity.commit", document=doc_id, incarnation=inc, gestureId=gid)
            client.call(
                "projection.readRect",
                document=doc_id,
                incarnation=inc,
                x=0,
                y=0,
                width=256,
                height=256,
                scale=0.5,
            )
            client.call("document.close", document=doc_id, incarnation=inc)
            rss_per_cycle.append(get_rss_mib(client.proc.pid))

        rss_c5 = rss_per_cycle[4]
        rss_c20 = rss_per_cycle[19]
        growth_pct = round(100.0 * (rss_c20 - rss_c5) / max(1.0, rss_c5), 2)
        return {
            "fixture": "F2 (3840x2160, 20 layers)",
            "rss_cycle_1_mib": rss_per_cycle[0],
            "rss_cycle_5_mib": rss_c5,
            "rss_cycle_10_mib": rss_per_cycle[9],
            "rss_cycle_15_mib": rss_per_cycle[14],
            "rss_cycle_20_mib": rss_c20,
            "growth_c5_to_c20_pct": growth_pct,
            "all_cycles_mib": rss_per_cycle,
        }
    finally:
        client.close()


def main():
    repo = Path(__file__).resolve().parents[2]
    worker_bin = Path(sys.argv[1]) if len(sys.argv) > 1 else repo / "_build-ref/modernization/adapter/gimp-next-worker"
    gen_dir = repo / "modernization/fixtures/generated"
    out_dir = repo / "modernization/benchmarks/out"
    out_dir.mkdir(parents=True, exist_ok=True)

    # Warm launch (2nd spawn after OS page cache warm)
    c1 = WorkerClient(worker_bin)
    cold_launch_ms = c1.launch_ms
    c1.close()
    c2 = WorkerClient(worker_bin)
    warm_launch_ms = c2.launch_ms
    c2.close()

    report = {
        "env": {
            "os": platform.platform(),
            "machine": platform.machine(),
            "python": platform.python_version(),
            "worker_bin": str(worker_bin),
        },
        "launch": {
            "first_ms": cold_launch_ms,
            "warm_ms": warm_launch_ms,
        },
        "F1": bench_f1(worker_bin, gen_dir / "f1.xcf"),
        "F2": bench_f2(worker_bin, gen_dir / "f2.xcf"),
        "F5": bench_f5(worker_bin, gen_dir / "f5.xcf", gen_dir / "f5-untagged.xcf"),
        "F6": bench_f6(worker_bin, gen_dir / "f6-canvas.xcf", gen_dir / "f6-trace.json"),
        "memory_20_cycles": bench_memory_20_cycles(worker_bin, gen_dir / "f2.xcf"),
    }

    out_path = out_dir / "m14-worker-benchmarks.json"
    out_path.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))
    print(f"\nWROTE BENCHMARK REPORT: {out_path}")


if __name__ == "__main__":
    main()
