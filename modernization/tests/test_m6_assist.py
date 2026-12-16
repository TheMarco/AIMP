#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""W4/A12 assist round-trip over a persistent protocol v1 worker."""

import hashlib
import os
import subprocess
import sys
import tempfile
from pathlib import Path

from test_m4_acceptance import Client
from test_m5_artwork import decode_png, find_layer, write_rgba_png


GREEN = (0, 255, 0, 255)
WHITE = bytes((255, 255, 255, 255))
BLACK = bytes((0, 0, 0, 255))


def check_assist(client, directory):
    call = client.call
    start = call("document.create", width=80, height=80,
                 precision="u16-non-linear", background="white")["snapshot"]
    assert start["precision"] == "u16-non-linear"
    background = start["layers"][0]["id"]
    # A mark crossing the selection boundary makes crop alignment observable.
    dab = dict(layerId=background, component="layer", brushSize=5, hardness=1,
               pressureToOpacity=False, colorHex="#000000",
               coords=dict(x=20, y=32, pressure=1))
    stroke = call("paint.begin", **dab)["strokeId"]
    for command in ("assist.capturePatch", "assist.insertCandidate"):
        call(command, error="BUSY_INTERACTION")
    call("paint.append", strokeId=stroke,
         points=[dict(x=36, y=32, pressure=1, timeMs=8)])
    call("paint.commit", strokeId=stroke)
    subject = call("layer.create", name="Subject")["layerId"]

    crop, mask = directory / "patch.png", directory / "patch-mask.png"
    paths = dict(cropPath=str(crop), maskPath=str(mask))
    empty = call("assist.capturePatch", **paths, error="INVALID_ARGUMENT")
    assert empty["message"] == "Make a selection before capturing a repair region"
    call("select.rect", x=24, y=24, width=32, height=32)
    pre = client.state
    for invalid in (dict(padding=-1), dict(padding=257), dict(padding=0.5),
                    dict(scope="layer"), dict(scope="unknown"), dict(cropPath="crop.png"),
                    dict(maskPath=str(directory / "PATCH.PNG")),
                    dict(maskPath=str(directory / "missing" / "mask.png"))):
        call("assist.capturePatch", **dict(paths, **invalid), error="INVALID_ARGUMENT")
    assert not crop.exists() and not mask.exists()
    captured = call("assist.capturePatch", **paths, padding=8)
    assert captured["cropPath"] == str(crop) and captured["maskPath"] == str(mask)
    assert captured["bounds"] == dict(x=16, y=16, width=48, height=48)
    assert captured["selectionBounds"] == dict(x=24, y=24, width=32, height=32)
    assert captured["scope"] == "merged" and captured["layerId"] is None
    assert captured["revision"] == pre["revision"]
    assert captured["incarnation"] == pre["incarnation"]
    assert captured["sourcePrecision"] == "u16-non-linear"
    assert captured["convertedTo8BitSrgb"] is True
    pixels = call("projection.readRect", **captured["bounds"])
    assert captured["patchSha256"] == hashlib.sha256(pixels).hexdigest()
    assert call("document.snapshot")["snapshot"] == pre

    cw, ch, crop_px = decode_png(crop)
    mw, mh, mask_px = decode_png(mask)
    assert (cw, ch) == (48, 48) == (mw, mh)
    assert crop_px == pixels and crop_px != WHITE * (48 * 48)
    for y in range(48):
        for x in range(48):
            want = WHITE if 8 <= x < 40 and 8 <= y < 40 else BLACK
            assert mask_px[(y * 48 + x) * 4:(y * 48 + x) * 4 + 4] == want

    # Mutate another layer and delete the source while the patch is in flight.
    call("layer.translate", layerId=background, dx=2, dy=-1)
    call("layer.delete", layerId=subject)
    pre_insert = client.state
    before = client.projection()

    candidate = directory / "candidate.png"
    write_rgba_png(candidate, 48, 48, lambda x, y: GREEN)
    insert = dict(candidatePath=str(candidate), maskPath=str(mask),
                  name="AssistCandidate", sourceLayerId=subject,
                  expectedRevision=captured["revision"], **captured["bounds"])
    stale = call("assist.insertCandidate", allowStalePlacement=False,
                 error="STALE_ALIGNMENT", **insert)
    assert stale["target"] == "expectedRevision"
    assert call("document.snapshot")["snapshot"] == pre_insert
    assert client.projection() == before

    bad = directory / "invalid.png"
    write_rgba_png(bad, 48, 47, lambda x, y: GREEN)
    for invalid in (dict(candidatePath=str(bad)), dict(maskPath=str(bad)), dict(x=-32769),
                    dict(y=32769), dict(width=0), dict(maskPath="relative.png"), dict(name="")):
        call("assist.insertCandidate", allowStalePlacement=True,
             error="INVALID_ARGUMENT", **dict(insert, **invalid))
    damaged = bytearray(candidate.read_bytes())
    damaged[damaged.index(b"IDAT") + 4] ^= 1
    bad.write_bytes(damaged)
    error = call("assist.insertCandidate", allowStalePlacement=True, error="INVALID_ARGUMENT",
                 **dict(insert, maskPath=str(bad)))
    assert error["target"] == "maskPath"
    assert call("document.snapshot")["snapshot"] == pre_insert

    placed = call("assist.insertCandidate", allowStalePlacement=True, **insert)
    assert placed["placedAboveDeletedSource"] is True
    assert placed["dirtyRegions"]
    post = placed["snapshot"]
    assert post["precision"] == "u16-non-linear"
    assert post["revision"] == pre_insert["revision"] + 1
    assert post["history"]["undoDepth"] == pre_insert["history"]["undoDepth"] + 1
    assert post["history"]["undoLabel"] == "Insert repaired area"
    node = find_layer(post, name="AssistCandidate")
    assert node["id"] == placed["layerId"] == post["layers"][0]["id"]
    assert node["maskId"] == placed["maskId"] and node["hasMask"] and node["maskApplied"]
    assert node["hasAlpha"] and not node["maskLockContent"]
    assert (node["offsetX"], node["offsetY"], node["width"], node["height"]) == (16, 16, 48, 48)
    after = client.projection()
    expected = bytearray(before)
    for y in range(24, 56):
        offset = (y * post["width"] + 24) * 4
        expected[offset:offset + 32 * 4] = bytes(GREEN) * 32
    assert after == expected and after != before

    # Native history must retain both buffers after the job files disappear.
    candidate.unlink()
    mask.unlink()
    undone = call("history.undo")["snapshot"]
    assert undone["layers"] == pre_insert["layers"]
    assert undone["precision"] == "u16-non-linear"
    assert client.projection() == before
    redone = call("history.redo")["snapshot"]
    assert redone["layers"] == post["layers"]
    assert client.projection() == after

    saved = directory / "assist.xcf"
    call("document.save", destPath=str(saved))
    call("document.close")
    reopened = call("document.open", path=str(saved))["snapshot"]
    assert reopened["precision"] == "u16-non-linear"
    restored = find_layer(reopened, name="AssistCandidate")
    assert restored["hasMask"] and restored["maskApplied"] and not restored["maskLockContent"]
    assert client.projection() == after
    call("mask.setDisabled", layerId=restored["id"], disabled=True)
    assert client.pixel(17, 17) == bytes(GREEN)
    call("history.undo")
    assert client.projection() == after
    call("assist.capturePatch", cropPath=str(saved), maskPath=str(mask), error="INVALID_ARGUMENT")
    assert not mask.exists()
    call("document.close")


def check_layer_patch(client, directory):
    call = client.call
    state = call("document.create", width=96, height=32, background="white")["snapshot"]
    background = state["layers"][0]["id"]
    group = call("layer.create", kind="group")["layerId"]
    layer = call("layer.create", parentId=group, fill="black")["layerId"]
    sibling = call("layer.create", parentId=group)["layerId"]
    call("layer.translate", layerId=layer, dx=6, dy=0)
    call("mask.add", layerId=layer, init="white")
    call("mask.setShow", layerId=layer, show=True)
    call("select.rect", x=10, y=8, width=12, height=12, feather=2)
    shown = client.state
    assert client.pixel(14, 11) == WHITE
    crop, mask = directory / "region.png", directory / "coverage.png"
    for scope in ({}, dict(scope="layer", layerId=layer)):
        patch = call("assist.capturePatch", cropPath=str(crop), maskPath=str(mask), **scope)
        assert patch["scope"] == scope.get("scope", "merged")
        assert patch["layerId"] == scope.get("layerId")
        assert not patch["convertedTo8BitSrgb"]
        sel = patch["selectionBounds"]
        width = sel["x"] + sel["width"] + 32
        assert patch["bounds"] == dict(x=0, y=0, width=width, height=32)
        # Both renders suppress mask inspection. Only merged includes the white backdrop.
        left = bytes(4) if scope else WHITE
        assert decode_png(crop) == (width, 32, (left * 6 + BLACK * (width - 6)) * 32)
        assert client.pixel(14, 11) == WHITE
        assert call("document.snapshot")["snapshot"] == shown

    coverage = decode_png(mask)[2][::4]
    assert any(0 < value < 255 for value in coverage)
    call("mask.setShow", layerId=layer, show=False)
    for target in (layer, background):
        call("layer.setVisibility", layerId=target, visible=False)
    # Place over transparency so the alpha bytes measure the exact mask coverage.
    candidate = directory / "solid.png"
    write_rgba_png(candidate, width, 32, lambda x, y: GREEN)
    result = call("assist.insertCandidate", candidatePath=str(candidate), maskPath=str(mask),
                  sourceLayerId=layer, expectedRevision=client.state["revision"], **patch["bounds"])
    assert not result["placedAboveDeletedSource"]
    children = find_layer(client.state, layer_id=group)["children"]
    assert [item["id"] for item in children] == [sibling, result["layerId"], layer]
    assert children[1]["name"] == "Repair Candidate"
    assert call("projection.readRect", **patch["bounds"])[3::4] == coverage
    call("document.close")


def main():
    with tempfile.TemporaryDirectory() as directory, subprocess.Popen(
        [sys.argv[1]], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
        env=dict(os.environ, G_DEBUG="fatal-warnings"),
    ) as process:
        try:
            client = Client(process)
            check_assist(client, Path(directory))
            check_layer_patch(client, Path(directory))
            process.stdin.close()
            assert process.wait(timeout=15) == 0, process.returncode
        finally:
            if process.poll() is None:
                process.kill()
    print("M6 assist passed")


if __name__ == "__main__":
    main()
