#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""v1.2.1 regression tests against the live zero-GTK gimp-next-worker binary.

Covers:
  - D8: Wrong JSON types (null/int/object) on string enum arguments never SIGSEGV
  - F8: hue-saturation & color-balance adjustment layers attach real live GEGL filters
  - F9: groupSelected & mergeSelected preserve stack order regardless of input click order
  - F10: invalid afterLayerId / layerId in adjustment, frequencySeparation, select.byRange fail cleanly without mutating
  - F11: shape.update with omitted fields preserves existing shape metadata cleanly
  - F12: mask.fromPng writes linear Y u8 values (50% gray == 128, not gamma-crushed ~55)
"""

import json
import os
from pathlib import Path
import struct
import subprocess
import sys
import tempfile
import zlib

from test_m4_acceptance import Client
from test_worker_protocol import HEADER, read_exact


def make_float32_rgb_tiff(path: Path, width: int, height: int, rgb: tuple[float, float, float]) -> None:
    """Write a minimal valid uncompressed 32-bit IEEE float RGB TIFF (supports HDR > 1.0)."""
    pixel_bytes = struct.pack("<fff", *rgb) * (width * height)
    # Header (8) + IFD count (2) + 10 entries (120) + next IFD (4) = 134 bytes
    bps_offset = 134
    sf_offset = bps_offset + 6
    data_offset = sf_offset + 6
    entries = [
        (256, 4, 1, width),            # ImageWidth (LONG)
        (257, 4, 1, height),           # ImageLength (LONG)
        (258, 3, 3, bps_offset),       # BitsPerSample (3x SHORT)
        (259, 3, 1, 1),                # Compression = None
        (262, 3, 1, 2),                # PhotometricInterpretation = RGB
        (273, 4, 1, data_offset),      # StripOffsets
        (277, 3, 1, 3),                # SamplesPerPixel = 3
        (278, 4, 1, height),           # RowsPerStrip
        (279, 4, 1, len(pixel_bytes)), # StripByteCounts
        (339, 3, 3, sf_offset),        # SampleFormat = IEEEFP (3,3,3)
    ]
    out = bytearray(b"II" + struct.pack("<HI", 42, 8))
    out.extend(struct.pack("<H", len(entries)))
    for tag, typ, cnt, val in entries:
        out.extend(struct.pack("<HHII", tag, typ, cnt, val))
    out.extend(struct.pack("<I", 0))
    out.extend(struct.pack("<HHH", 32, 32, 32))
    out.extend(struct.pack("<HHH", 3, 3, 3))
    out.extend(pixel_bytes)
    path.write_bytes(bytes(out))


def inject_exif_orientation_jpeg(jpg_bytes: bytes, orientation: int) -> bytes:
    """Insert a valid EXIF APP1 segment with Orientation tag right after JPEG SOI (FF D8)."""
    assert jpg_bytes[:2] == b"\xff\xd8"
    tiff_hdr = b"II" + struct.pack("<HI", 42, 8)
    ifd0 = struct.pack("<H", 1) + struct.pack("<HHII", 0x0112, 3, 1, orientation) + struct.pack("<I", 0)
    exif_payload = b"Exif\x00\x00" + tiff_hdr + ifd0
    app1 = b"\xff\xe1" + struct.pack(">H", len(exif_payload) + 2) + exif_payload
    return jpg_bytes[:2] + app1 + jpg_bytes[2:]


def make_solid_png(path: Path, width: int, height: int, rgba: tuple[int, int, int, int]) -> None:
    def chunk(ctype: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(ctype + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + ctype + data + struct.pack(">I", crc)

    raw = bytearray()
    row = bytes(rgba) * width
    for _ in range(height):
        raw.append(0)
        raw.extend(row)
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(bytes(raw))) + chunk(b"IEND", b"")
    path.write_bytes(png)


def send_raw(client: Client, command: str, arguments: dict) -> dict:
    client.sequence += 1
    req = dict(
        protocol=1,
        session="v121",
        requestId=str(client.sequence),
        document=client.state.get("document"),
        incarnation=client.state.get("incarnation", 0),
        baseRevision=client.state.get("revision", -1),
        command=command,
        arguments=arguments,
    )
    msg = json.dumps(req).encode()
    client.process.stdin.write(HEADER.pack(len(msg), 0) + msg)
    client.process.stdin.flush()
    size, length = HEADER.unpack(read_exact(client.process.stdout, HEADER.size))
    resp = json.loads(read_exact(client.process.stdout, size))
    if length:
        read_exact(client.process.stdout, length)
    return resp


def main() -> None:
    if len(sys.argv) < 2:
        sys.exit("Usage: test_v121_regressions.py <gimp-next-worker>")
    worker_bin = Path(sys.argv[1]).resolve()

    with tempfile.TemporaryDirectory(prefix="nc-v121-reg-") as tmp:
        tmp_dir = Path(tmp)
        with subprocess.Popen(
            [str(worker_bin)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            env=dict(os.environ, G_DEBUG="fatal-warnings"),
        ) as proc:
            try:
                client = Client(proc)

                created = client.call(
                    "document.create",
                    name="V121Reg",
                    width=64,
                    height=64,
                    fill="white",
                )
                base_layer = created["snapshot"]["layers"][0]["id"]

                # D8: Wrong JSON types for string fields must return structured errors and NOT SIGSEGV
                bad_calls = [
                    ("document.create", {"name": "Bad", "width": 32, "height": 32, "fill": 123}),
                    ("layer.create", {"kind": None, "name": "BadKind"}),
                    ("layer.setMode", {"layerId": base_layer, "mode": 42}),
                    ("image.convertMode", {"mode": None}),
                    ("image.convertPrecision", {"precision": 99}),
                    ("layer.addAdjustment", {"kind": None}),
                ]
                for cmd, args in bad_calls:
                    env = send_raw(client, cmd, args)
                    assert env.get("ok") is False, f"D8 expected error for {cmd}({args}), got {env}"
                    assert proc.poll() is None, f"D8 worker crashed on {cmd}({args})!"

                # Verify worker still alive & responsive after malformed calls
                ping = client.call("session.ping")
                assert ping.get("pong") is True

                # Fill base layer mid-gray so tonal adjustments like Color Balance visibly shift RGB channels
                client.call("layer.fill", layerId=base_layer, colorHex="#808080")

                # F8: hue-saturation & color-balance adjustment layers must succeed and attach live filters
                hs = client.call(
                    "layer.addAdjustment",
                    kind="hue-saturation",
                    afterLayerId=base_layer,
                )
                hs_id = hs["layerId"]
                hs_node = next(l for l in hs["snapshot"]["layers"] if l["id"] == hs_id)
                assert len(hs_node.get("filters", [])) >= 1, f"F8 hue-saturation attached no filter: {hs_node}"
                assert hs_node["filters"][0]["operation"] == "gegl:hue-chroma", hs_node["filters"]

                cb = client.call(
                    "layer.addAdjustment",
                    kind="color-balance",
                    afterLayerId=hs_id,
                )
                cb_id = cb["layerId"]
                cb_fid = cb["filterId"]
                cb_node = next(l for l in cb["snapshot"]["layers"] if l["id"] == cb_id)
                assert len(cb_node.get("filters", [])) >= 1, f"F8 color-balance attached no filter: {cb_node}"
                assert cb_node["filters"][0]["operation"] == "gimp:color-balance", cb_node["filters"]
                assert cb_node["filters"][0]["properties"].get("range") == "midtones", cb_node["filters"][0]

                # v1.2.2: Color Balance filter properties must be live-editable and actually shift rendered pixels!
                before_px = client.call("color.sample", x=32, y=32)
                cb_rev = client.call(
                    "filter.revise",
                    layerId=cb_id,
                    filterId=cb_fid,
                    properties={
                        "range": "midtones",
                        "cyanRed": 0.9,
                        "magentaGreen": -0.5,
                        "yellowBlue": -0.6,
                        "preserveLuminosity": False,
                    },
                )
                cb_rev_node = next(l for l in cb_rev["snapshot"]["layers"] if l["id"] == cb_id)
                cb_props = cb_rev_node["filters"][0]["properties"]
                assert abs(float(cb_props["cyanRed"]) - 0.9) < 0.01, cb_props
                assert abs(float(cb_props["yellowBlue"]) - (-0.6)) < 0.01, cb_props
                after_px = client.call("color.sample", x=32, y=32)
                br, bg, bb = before_px["srgb8"][:3]
                ar, ag, ab = after_px["srgb8"][:3]
                assert ar > br + 25 and ar > ab + 35, (
                    f"Color Balance revise did not affect rendered pixels! before={before_px['srgb8']}, after={after_px['srgb8']}"
                )
                cb = cb_rev

                # F10: Invalid afterLayerId / layerId must fail cleanly without mutating document
                rev_before = cb["snapshot"]["revision"]
                n_layers_before = len(cb["snapshot"]["layers"])
                for cmd, args in [
                    ("layer.addAdjustment", {"kind": "exposure", "afterLayerId": "nonexistent-layer"}),
                    ("layer.frequencySeparation", {"layerId": "nonexistent-layer", "radius": 3.0}),
                    ("select.byRange", {"layerId": "nonexistent-layer", "range": "highlights"}),
                ]:
                    env = send_raw(client, cmd, args)
                    assert env.get("ok") is False, f"F10 expected failure for {cmd}, got {env}"
                snap_after = client.call("document.snapshot")["snapshot"]
                assert snap_after["revision"] == rev_before, "F10 failed command mutated revision"
                assert len(snap_after["layers"]) == n_layers_before, "F10 failed command mutated layer list"

                # F9: groupSelected must preserve top-to-bottom stack order even when IDs are supplied bottom-to-top
                l_a = client.call("layer.create", kind="layer", name="BottomA", position=0)["layerId"]
                l_b = client.call("layer.create", kind="layer", name="TopB", position=0)["layerId"]
                # Stack top-to-bottom is [TopB, BottomA, ...]; pass reversed click order [BottomA, TopB]
                grp = client.call(
                    "layer.groupSelected",
                    layerIds=[l_a, l_b],
                    name="OrderedGroup",
                )
                grp_id = grp.get("groupId") or grp.get("layerId")
                assert grp_id, f"Missing group ID in {grp}"
                grp_node = next(l for l in grp["snapshot"]["layers"] if l["id"] == grp_id)
                child_names = [c["name"] for c in grp_node["children"]]
                assert child_names == ["TopB", "BottomA"], f"F9 expected ['TopB', 'BottomA'], got {child_names}"

                # F11: shape.update omitting optional fields must preserve existing fill/stroke without UAF
                sh = client.call(
                    "shape.create",
                    kind="rounded-rect",
                    x=8,
                    y=8,
                    width=32,
                    height=24,
                    fillHex="#12ab34",
                    strokeHex="#ff0088",
                    strokeWidth=3.0,
                    cornerRadius=6.0,
                )
                sh_id = sh["layerId"]
                sh2 = client.call(
                    "shape.update",
                    layerId=sh_id,
                    cornerRadius=12.0,
                )
                sh_node = next(l for l in sh2["snapshot"]["layers"] if l["id"] == sh_id)
                shape_meta = sh_node.get("shape") or {}
                assert shape_meta.get("fillHex") == "#12ab34", f"F11 corrupted fillHex: {shape_meta}"
                assert shape_meta.get("strokeHex") == "#ff0088", f"F11 corrupted strokeHex: {shape_meta}"
                assert abs(float(shape_meta.get("cornerRadius", 0)) - 12.0) < 0.01, shape_meta

                # F12: mask.fromPng must write linear Y u8 (50% gray == 128, not gamma-crushed ~55)
                gray_png = tmp_dir / "gray128.png"
                make_solid_png(gray_png, 64, 64, (128, 128, 128, 255))
                m_layer = client.call("layer.create", kind="layer", name="MaskLinearTest", position=0)["layerId"]
                client.call(
                    "mask.fromPng",
                    layerId=m_layer,
                    path=str(gray_png),
                )
                mask_raw = tmp_dir / "mask_out.gray"
                client.call(
                    "layer.exportPng",
                    layerId=m_layer,
                    path=str(mask_raw),
                    raw=True,
                    mask=True,
                    bitDepth=8,
                )
                exported = mask_raw.read_bytes()
                assert len(exported) == 64 * 64
                center_val = exported[32 * 64 + 32]
                assert 126 <= center_val <= 130, f"F12 expected linear mask ~128, got {center_val} (gamma crush!)"

                # v1.2.2-A: Clipping mask MUST visibly clip to the base layer alpha even over an opaque white background!
                clip_doc = client.call(
                    "document.create",
                    name="ClipOverOpaqueBg",
                    width=64,
                    height=64,
                    background="white",
                )
                clip_bg = clip_doc["snapshot"]["layers"][0]["id"]
                client.call("layer.fill", layerId=clip_bg, colorHex="#ffffff")
                # Verify background is genuinely opaque white before testing clipping
                bg_check = client.call("color.sample", x=5, y=5)["srgb8"]
                assert bg_check == [255, 255, 255, 255], f"Expected opaque white bg, got {bg_check}"
                # Create a transparent subject layer with an opaque blue 20x20 square centered at (22, 22)
                subj_png = tmp_dir / "subj20.png"
                make_solid_png(subj_png, 20, 20, (0, 64, 255, 255))
                subj_res = client.call(
                    "layer.pastePng",
                    path=str(subj_png),
                    name="SubjectSquare",
                    x=22,
                    y=22,
                )
                # Create a solid red 64x64 overlay above SubjectSquare and clip it to SubjectSquare
                ov_id = client.call("layer.create", kind="layer", name="RedOverlay", position=0)["layerId"]
                client.call("layer.fill", layerId=ov_id, colorHex="#ff0000")
                client.call("layer.setClipping", layerId=ov_id, clipped=True)

                inside = client.call("color.sample", x=32, y=32)["srgb8"]
                outside = client.call("color.sample", x=5, y=5)["srgb8"]
                assert inside[0] > 230 and inside[1] < 25 and inside[2] < 25, (
                    f"Clipped overlay inside base square should be RED, got {inside}"
                )
                assert outside[0] > 240 and outside[1] > 240 and outside[2] > 240, (
                    f"Clipped overlay outside base square over opaque white bg MUST be WHITE (not leaked red!), got {outside}"
                )
                # Unclipping must non-destructively restore full red overlay outside the square
                client.call("layer.setClipping", layerId=ov_id, clipped=False)
                outside_unclipped = client.call("color.sample", x=5, y=5)["srgb8"]
                assert outside_unclipped[0] > 230 and outside_unclipped[1] < 25, (
                    f"Unclipped overlay should restore full red, got {outside_unclipped}"
                )

                # v1.2.2-B: Sideways phone photo (EXIF Orientation = 6 -> 90 deg CW) must auto-rotate upright on import!
                orient_doc = client.call("document.create", name="SidewaysSrc", width=40, height=20, background="white")
                orient_layer = orient_doc["snapshot"]["layers"][0]["id"]
                client.call("layer.fill", layerId=orient_layer, colorHex="#0000ff")
                client.call("select.rect", x=0, y=0, width=20, height=20)
                client.call("layer.fill", layerId=orient_layer, colorHex="#ff0000")
                client.call("select.clear")
                raw_jpg = tmp_dir / "raw_40x20.jpg"
                client.call("document.exportImage", destPath=str(raw_jpg), format="jpeg", quality=98)
                exif_jpg = tmp_dir / "sideways_exif6.jpg"
                exif_jpg.write_bytes(inject_exif_orientation_jpeg(raw_jpg.read_bytes(), 6))

                imp_rot = client.call("document.importImage", path=str(exif_jpg))
                rot_snap = imp_rot["snapshot"]
                assert (rot_snap["width"], rot_snap["height"]) == (20, 40), (
                    f"EXIF Orientation=6 40x20 JPEG must rotate to 20x40 upright, got {rot_snap['width']}x{rot_snap['height']}"
                )
                top_px = client.call("color.sample", x=10, y=5)["srgb8"]
                bot_px = client.call("color.sample", x=10, y=35)["srgb8"]
                assert top_px[0] > 200 and top_px[2] < 60, f"Rotated top should be RED (left half rotated 90 CW), got {top_px}"
                assert bot_px[2] > 200 and bot_px[0] < 60, f"Rotated bottom should be BLUE, got {bot_px}"

                # v1.2.2-C: 32-bit float TIFF must import at 32-bit float precision (NOT 8-bit!) preserving HDR > 1.0
                hdr_tif = tmp_dir / "hdr_float32.tif"
                make_float32_rgb_tiff(hdr_tif, 16, 16, (2.5, 0.5, 0.25))
                imp_tif = client.call("document.importImage", path=str(hdr_tif))
                tif_snap = imp_tif["snapshot"]
                assert tif_snap["precision"] in ("float-linear", "float-non-linear"), (
                    f"32-bit float TIFF must open at 32-bit float precision, got {tif_snap['precision']}"
                )
                hdr_px = client.call("color.sample", x=8, y=8)["documentRgba"]
                assert hdr_px[0] > 2.0 and abs(hdr_px[1] - 0.5) < 0.05, (
                    f"32-bit float TIFF must preserve HDR values > 1.0, got {hdr_px}"
                )

                # v1.4.2-A: Non-undoable blend mode hover preview + baselineMode commit (preserves Redo & Undo!)
                ux_doc = client.call(
                    "document.create",
                    name="UxParityV142",
                    width=64,
                    height=64,
                    background="white",
                )
                ux_layer = ux_doc["snapshot"]["layers"][0]["id"]
                client.call("layer.fill", layerId=ux_layer, colorHex="#808080")
                client.call("layer.rename", layerId=ux_layer, name="RenamedBeforeUndo")
                client.call("history.undo")  # puts "Rename layer" on Redo stack
                hist_before = client.call("history.list")
                assert len(hist_before["redo"]) >= 1, f"Expected redo entry before blend preview: {hist_before}"
                undo_depth_before = len(hist_before["undo"])

                # Hover preview 3 blend modes with preview=True: must NOT alter undo/redo stack!
                for m in ("multiply", "screen", "overlay"):
                    prev_snap = client.call("layer.setMode", layerId=ux_layer, mode=m, preview=True)["snapshot"]
                    assert prev_snap["layers"][0]["mode"] == m
                hist_during = client.call("history.list")
                assert len(hist_during["undo"]) == undo_depth_before, f"preview=True polluted undo: {hist_during}"
                assert len(hist_during["redo"]) == len(hist_before["redo"]), f"preview=True cleared redo: {hist_during}"

                # Commit blend mode with baselineMode="normal": ONE undo step reverts straight to "normal"
                client.call("layer.setMode", layerId=ux_layer, mode="difference", baselineMode="normal")
                after_undo_blend = client.call("history.undo")["snapshot"]
                assert after_undo_blend["layers"][0]["mode"] == "normal", (
                    f"Single undo after baselineMode commit must restore normal, got {after_undo_blend['layers'][0]['mode']}"
                )

                # v1.4.2-B: paint.begin opacity + paint.commit replicas (Symmetry/Wrap) = 1 single Undo step!
                undo_before_sym = len(client.call("history.list")["undo"])
                beg = client.call(
                    "paint.begin",
                    layerId=ux_layer,
                    component="layer",
                    tool="brush",
                    brushSize=8.0,
                    hardness=1.0,
                    pressureToOpacity=False,
                    opacity=0.5,
                    colorHex="#ff0000",
                    coords={"x": 12.0, "y": 12.0, "pressure": 1.0},
                )
                sid = beg["strokeId"]
                client.call("paint.append", strokeId=sid, points=[{"x": 14.0, "y": 12.0, "pressure": 1.0, "timeMs": 10}])
                client.call(
                    "paint.commit",
                    strokeId=sid,
                    replicas=[
                        [{"x": 52.0, "y": 12.0, "pressure": 1.0, "timeMs": 0}, {"x": 50.0, "y": 12.0, "pressure": 1.0, "timeMs": 10}],
                        [{"x": 12.0, "y": 52.0, "pressure": 1.0, "timeMs": 0}, {"x": 14.0, "y": 52.0, "pressure": 1.0, "timeMs": 10}],
                    ],
                )
                # Both primary and mirrored replica pixels must have been painted!
                p_main = client.call("color.sample", x=12, y=12)["srgb8"]
                p_rep = client.call("color.sample", x=52, y=12)["srgb8"]
                assert p_main[0] > p_main[2] + 30 and p_rep[0] > p_rep[2] + 30, (
                    f"Symmetry replica stroke did not paint both points: main={p_main}, rep={p_rep}"
                )
                undo_after_sym = len(client.call("history.list")["undo"])
                assert undo_after_sym == undo_before_sym + 1, (
                    f"Symmetry stroke with replicas must consume 1 undo step, got {undo_after_sym - undo_before_sym}"
                )
                client.call("history.undo")
                p_rep_undone = client.call("color.sample", x=52, y=12)["srgb8"]
                assert abs(p_rep_undone[0] - p_rep_undone[2]) < 5, (
                    f"Single undo must revert replica pixels too, got {p_rep_undone}"
                )

                # v1.4.2-C: layer.fill & paint.bucketFill & paint.gradient targeting mask component!
                client.call("mask.add", layerId=ux_layer, init="white")
                client.call("layer.fill", layerId=ux_layer, component="mask", colorHex="#000000")
                mask_raw2 = tmp_dir / "mask_filled.gray"
                client.call("layer.exportPng", layerId=ux_layer, path=str(mask_raw2), raw=True, mask=True, bitDepth=8)
                assert mask_raw2.read_bytes()[32 * 64 + 32] < 5, "layer.fill on mask failed to fill black"
                client.call("paint.bucketFill", layerId=ux_layer, component="mask", x=32, y=32, colorHex="#ffffff", threshold=20.0)
                client.call("layer.exportPng", layerId=ux_layer, path=str(mask_raw2), raw=True, mask=True, bitDepth=8)
                assert mask_raw2.read_bytes()[32 * 64 + 32] > 250, "paint.bucketFill on mask failed to fill white"
                client.call(
                    "paint.gradient",
                    layerId=ux_layer,
                    component="mask",
                    startX=0.0,
                    startY=32.0,
                    endX=63.0,
                    endY=32.0,
                    fgHex="#000000",
                    bgHex="#ffffff",
                    shape="linear",
                )
                client.call("layer.exportPng", layerId=ux_layer, path=str(mask_raw2), raw=True, mask=True, bitDepth=8)
                grad_bytes = mask_raw2.read_bytes()
                assert grad_bytes[32 * 64 + 2] < 40 and grad_bytes[32 * 64 + 61] > 215, (
                    f"paint.gradient on mask failed: left={grad_bytes[32 * 64 + 2]}, right={grad_bytes[32 * 64 + 61]}"
                )

                # v1.4.2-D: layer.duplicate with dx/dy & layer.setTransform with offsetX/offsetY = 1 Undo step each!
                undo_before_dup = len(client.call("history.list")["undo"])
                dup_res = client.call("layer.duplicate", layerId=ux_layer, dx=10, dy=15)
                dup_id = dup_res["layerId"]
                dup_node = next(l for l in dup_res["snapshot"]["layers"] if l["id"] == dup_id)
                assert dup_node["offsetX"] == 10 and dup_node["offsetY"] == 15, f"Duplicate offset wrong: {dup_node}"
                assert len(client.call("history.list")["undo"]) == undo_before_dup + 1

                undo_before_xf = len(client.call("history.list")["undo"])
                xf_res = client.call(
                    "layer.setTransform",
                    layerId=dup_id,
                    scaleX=0.5,
                    scaleY=0.5,
                    offsetX=4,
                    offsetY=6,
                    allowResample=True,
                )
                xf_node = next(l for l in xf_res["snapshot"]["layers"] if l["id"] == dup_id)
                assert xf_node["offsetX"] == 4 and xf_node["offsetY"] == 6, f"setTransform offset wrong: {xf_node}"
                assert len(client.call("history.list")["undo"]) == undo_before_xf + 1

                proc.stdin.close()
                assert proc.wait(timeout=60) == 0, proc.returncode
            finally:
                if proc.poll() is None:
                    proc.kill()

    print("V121_WORKER_REGRESSIONS_PASS (D8, F8, F9, F10, F11, F12 verified)")


if __name__ == "__main__":
    main()
