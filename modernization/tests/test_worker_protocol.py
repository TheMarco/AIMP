#!/usr/bin/env python3
# SPDX-License-Identifier: GPL-3.0-or-later
"""Exercise protocol v1 over a single worker's stdin/stdout pipes."""

import json
from pathlib import Path
import struct
import subprocess
import sys
import tempfile


FIXTURES = Path(__file__).resolve().parents[1] / "fixtures" / "f0"
HEADER = struct.Struct("<II")


def read_exact(pipe, count):
    result = bytearray()
    while len(result) < count:
        part = pipe.read(count - len(result))
        if not part:
            raise EOFError(f"worker stopped after {len(result)} of {count} bytes")
        result.extend(part)
    return bytes(result)


class Client:
    def __init__(self, process):
        self.process = process
        self.document = None
        self.incarnation = 0
        self.sequence = 0

    def call(self, command, *, error=None, base=-1, **args):
        self.sequence += 1
        request = {
            "protocol": 1,
            "requestId": str(self.sequence),
            "session": "m1-test",
            "command": command,
            "document": self.document,
            "incarnation": self.incarnation,
            "baseRevision": base,
            "arguments": args,
        }
        message = json.dumps(request, ensure_ascii=False).encode("utf-8")
        self.process.stdin.write(HEADER.pack(len(message), 0))
        self.process.stdin.write(message)
        self.process.stdin.flush()

        stdout = self.process.stdout
        size, length = HEADER.unpack(read_exact(stdout, HEADER.size))
        assert 0 < size <= 4 * 1024**2 and length <= 32 * 1024**2, (size, length)
        response = json.loads(read_exact(stdout, size).decode("utf-8"))
        payload = read_exact(stdout, length)
        for key in ("protocol", "requestId", "session"):
            assert response[key] == request[key], (command, response)
        assert response["workerMs"] >= 0
        assert response["ok"] is (error is None), (command, response)
        if error:
            assert response["error"]["code"] == error, (command, response)
            assert response["error"]["message"] and response["error"]["target"]
            assert not payload
            return

        data = response["data"]
        if command == "projection.readRect":
            assert data["format"] == "RGBA8" and data["stride"] == 4 * data["width"]
            assert len(payload) == data["stride"] * data["height"]
            return data, payload

        assert not payload, command
        if command == "document.open":
            state = data["snapshot"]
            self.document = state["document"]
            self.incarnation = state["incarnation"]
        elif not command.startswith(("session.", "document.")):
            for rect in data["dirtyRegions"]:
                assert 0 <= rect["x"] < rect["x"] + rect["width"] <= 1024
                assert 0 <= rect["y"] < rect["y"] + rect["height"] <= 768
        return data

    def snapshot(self):
        return self.call("document.snapshot")["snapshot"]


def layer(state, name):
    return next(item for item in state["layers"] if item["name"] == name)


def check_projection(client):
    read = "projection.readRect"
    rect = dict(x=0, y=0, width=256, height=256)
    meta, full = client.call(read, **rect)
    assert meta["scale"] == 1 and len(full) == 256 * 256 * 4 and any(full)
    meta, half = client.call(read, **rect, scale=0.5)
    assert meta["scale"] == 0.5 and len(half) == len(full) and any(half) and half != full
    # Offsets and dimensions both refer to the scaled output grid.
    meta, tile = client.call(read, x=32, y=64, width=16, height=1, scale=0.5)
    start = 4 * (64 * 256 + 32)
    assert tile == half[start:start + 16 * 4]
    meta, tile = client.call(read, x=500, y=375, width=100, height=100, scale=0.5)
    assert (meta["width"], meta["height"], len(tile)) == (12, 9, 12 * 9 * 4)
    client.call(read, **rect, scale=0.05, error="INVALID_ARGUMENT")


def check_opacity(client, subject):
    call = client.call
    start = client.snapshot()
    begin = call("opacity.begin", layerId=subject)
    gesture = begin["gestureId"]
    assert begin["baseline"] == layer(start, "Subject")["opacity"]
    call("opacity.begin", layerId=subject, error="BUSY_INTERACTION")
    for tick in range(10):
        update = call("opacity.update", gestureId=gesture, opacity=0.1 + tick * 0.05)
        assert update["dirtyRegions"]
    canceled = call("opacity.cancel", gestureId=gesture)
    assert canceled["canceled"] and canceled["snapshot"] == start

    gesture = call("opacity.begin", layerId=subject)["gestureId"]
    call("opacity.update", gestureId=gesture, opacity=0.4)
    result = call("opacity.commit", gestureId=gesture, base=start["revision"])
    state = result["snapshot"]
    assert result["committed"] and state["dirty"]
    assert state["revision"] == start["revision"] + 1
    assert state["history"]["undoDepth"] == start["history"]["undoDepth"] + 1
    assert state["history"]["canUndo"] and state["history"]["undoLabel"]
    assert layer(state, "Subject")["opacity"] == 0.4
    call("layer.setVisibility", layerId=subject, visible=False,
         base=start["revision"], error="STALE_REVISION")


def check_paint(client, background):
    call = client.call
    start = client.snapshot()
    brush = dict(layerId=background, component="layer", brushSize=32, hardness=1,
                 pressureToOpacity=False, colorHex="#00ff00",
                 coords=dict(x=80, y=80, pressure=1))
    sample = dict(x=80, y=80, width=1, height=1)
    original = call("projection.readRect", **sample)[1]
    stroke = call("paint.begin", **brush)["strokeId"]
    canceled = call("paint.cancel", strokeId=stroke)
    assert canceled["canceled"] and canceled["snapshot"] == start
    assert call("projection.readRect", **sample)[1] == original

    stroke = call("paint.begin", **brush)["strokeId"]
    points = [dict(x=x, y=80, pressure=1, xtilt=0.1, ytilt=0, timeMs=i * 8)
              for i, x in enumerate(range(90, 151, 10), 1)]
    assert call("paint.append", strokeId=stroke, points=points)["dirtyRegions"]
    result = call("paint.commit", strokeId=stroke)
    assert result["committed"] and result["snapshot"]["revision"] == start["revision"] + 1
    assert call("projection.readRect", **sample)[1] == b"\x00\xff\x00\xff"


def check_filters(client, background):
    call = client.call
    start = client.snapshot()
    blur = dict(layerId=background, operation="gegl:gaussian-blur",
                name="Worker blur", stdDevX=1, stdDevY=1)
    preview = call("filter.previewBegin", **blur)["previewId"]
    assert not layer(client.snapshot(), "Background")["filters"]
    aborted = call("filter.previewAbort", previewId=preview)
    assert aborted["aborted"] and aborted["snapshot"] == start

    preview = call("filter.previewBegin", **blur)["previewId"]
    values = dict(stdDevX=2.5, stdDevY=3.5)
    assert call("filter.previewUpdate", previewId=preview, **values)["dirtyRegions"]
    assert client.snapshot()["history"] == start["history"]
    result = call("filter.commitLive", previewId=preview)
    target = dict(layerId=background, filterId=result["filterId"])

    def effect(state):
        return next(f for f in layer(state, "Background")["filters"]
                    if f["id"] == target["filterId"])

    assert effect(result["snapshot"])["properties"] == values
    assert result["snapshot"]["revision"] == start["revision"] + 1
    revised = dict(stdDevX=4, stdDevY=5)
    state = call("filter.revise", **target, **revised)["snapshot"]
    assert effect(state)["properties"] == revised
    assert state["revision"] == start["revision"] + 2

    # Undo must roll back an in-flight preview before popping native history.
    gesture = call("opacity.begin", layerId=background)["gestureId"]
    call("opacity.update", gestureId=gesture, opacity=0.25)
    undo = call("history.undo")["snapshot"]
    assert layer(undo, "Background")["opacity"] == 1
    assert undo["revision"] == state["revision"] + 1 and undo["history"]["canRedo"]
    assert effect(undo)["properties"] == values
    redo = call("history.redo")["snapshot"]
    assert redo["revision"] == undo["revision"] + 1
    assert effect(redo)["properties"] == revised
    for visible in (False, True):
        result = call("filter.setVisible", **target, visible=visible)
        assert effect(result["snapshot"])["visible"] is visible


def exercise(client, directory):
    call = client.call
    assert call("session.ping")["pong"]
    state = call("document.open", path=str(FIXTURES / "f0.xcf"))["snapshot"]
    assert state == client.snapshot() and not state["warnings"]
    assert (state["width"], state["height"], state["revision"]) == (1024, 768, 0)
    assert not state["dirty"] and state["dirtyCount"] == 0
    assert call("history.undo")["snapshot"] == state
    assert layer(state, "Title")["kind"] == "text"
    assert layer(state, "OverlayGroup")["children"][0]["name"] == "Badge"
    subject = layer(state, "Subject")
    assert subject["maskId"].startswith("mask-")
    assert subject["filters"][0]["properties"] == {"stdDevX": 3, "stdDevY": 3}
    background = layer(state, "Background")["id"]
    check_projection(client)

    mask = dict(layerId=subject["id"], component="mask")
    locked = call("layer.setLockContent", **mask, locked=True)["snapshot"]
    assert layer(locked, "Subject")["maskLockContent"]
    call("paint.begin", **mask, brushSize=20, hardness=1, pressureToOpacity=True,
         colorHex="#000000", coords=dict(x=300, y=220, pressure=1), error="TARGET_LOCKED")
    call("layer.setLockContent", **mask, locked=False)
    check_opacity(client, subject["id"])
    check_paint(client, background)
    check_filters(client, background)
    hidden = call("layer.setVisibility", layerId=subject["id"], visible=False)
    assert hidden["dirtyRegions"] and not layer(hidden["snapshot"], "Subject")["visible"]

    dest = directory / "worker-copy.xcf"
    call("document.saveCopy", destPath=str(dest))
    assert dest.read_bytes().startswith(b"gimp xcf")
    assert client.snapshot() == hidden["snapshot"]

    # Keep both images alive. A valid native ID from the first document
    # must not resolve in the reopened copy, even for the same layer name.
    saved = client.document, client.incarnation
    copy = call("document.open", path=str(dest))["snapshot"]
    assert copy["incarnation"] > saved[1] and not layer(copy, "Subject")["visible"]
    call("layer.setVisibility", layerId=subject["id"], visible=True, error="INVALID_TARGET")
    call("opacity.begin", layerId=layer(copy, "Background")["id"])
    call("document.close")
    client.document, client.incarnation = saved
    assert client.snapshot() == hidden["snapshot"]

    old_incarnation = client.incarnation
    assert call("document.close")["closed"]
    call("document.snapshot", error="STALE_INCARNATION")
    missing = call("document.open", path=str(FIXTURES / "f0-missing-op.xcf"))["snapshot"]
    assert missing["incarnation"] > old_incarnation and missing["warnings"]
    assert client.snapshot()["warnings"] == missing["warnings"]
    call("document.close")


def main():
    with tempfile.TemporaryDirectory() as directory, subprocess.Popen(
        [sys.argv[1]], stdin=subprocess.PIPE, stdout=subprocess.PIPE
    ) as process:
        try:
            exercise(Client(process), Path(directory))
            process.stdin.close()
            assert process.stdout.read() == b"", "unexpected bytes after last response"
            assert process.wait(timeout=15) == 0
        finally:
            if process.poll() is None:
                process.kill()


if __name__ == "__main__":
    main()
