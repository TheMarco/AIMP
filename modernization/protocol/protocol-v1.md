# GIMP-next Worker Protocol v1

Binary-framed JSON-RPC over inherited `stdin` (requests) and `stdout` (responses). `stderr` is strictly reserved for GIMP/GEGL diagnostic logs and never carries protocol frames.

## Frame Format (Little-Endian)

```text
Offset  Size      Field
0       4 bytes   json_len (uint32 LE, max 4 MiB)
4       4 bytes   bin_len  (uint32 LE, max 32 MiB)
8       json_len  UTF-8 JSON payload
8+json  bin_len   Raw binary payload (0 bytes unless noted)
```

## Request Envelope

```json
{
  "protocol": 1,
  "requestId": "req-1",
  "command": "document.open",
  "session": "session-1",
  "document": "doc-1",
  "incarnation": 1,
  "baseRevision": 0,
  "arguments": {}
}
```

- `session`, `document`, `incarnation`, and `baseRevision` may be omitted for `session.ping` and `document.open`.
- Invalid `document` or `incarnation` returns `STALE_INCARNATION`.
- If `baseRevision >= 0` is supplied on a mutating command and differs from the document's current `revision`, returns `STALE_REVISION`.

## Response Envelopes

Success:
```json
{
  "protocol": 1,
  "requestId": "req-1",
  "ok": true,
  "session": "session-1",
  "workerMs": 4.12,
  "data": {}
}
```

Error:
```json
{
  "protocol": 1,
  "requestId": "req-1",
  "ok": false,
  "session": "session-1",
  "workerMs": 0.35,
  "error": {
    "code": "TARGET_LOCKED",
    "message": "Content locked: Subject mask",
    "target": "mask-12"
  }
}
```

Standard error codes: `TARGET_LOCKED`, `INVALID_TARGET`, `STALE_INCARNATION`, `STALE_REVISION`, `STALE_INTERACTION`, `STALE_SESSION`, `INVALID_ARGUMENT`, `INVALID_JSON`, `BUSY_INTERACTION`, `FRAME_TOO_LARGE`, `UNSUPPORTED_PROTOCOL`, `UNKNOWN_COMMAND`, `FAILED`.

## Snapshot Schema

```json
{
  "document": "doc-1",
  "incarnation": 1,
  "revision": 0,
  "path": "/abs/path/f0.xcf",
  "name": "f0.xcf",
  "width": 1024,
  "height": 768,
  "precision": "u8-non-linear",
  "colorProfile": {
    "name": "GIMP built-in sRGB",
    "isRgb": true,
    "isLinear": false,
    "isBuiltin": true
  },
  "dirty": false,
  "dirtyCount": 0,
  "warnings": [],
  "history": {
    "canUndo": false,
    "undoLabel": null,
    "canRedo": false,
    "redoLabel": null,
    "undoDepth": 0,
    "redoDepth": 0
  },
  "layers": [
    {
      "id": "layer-4",
      "name": "Subject",
      "kind": "layer",
      "offsetX": 180,
      "offsetY": 120,
      "width": 512,
      "height": 384,
      "opacity": 0.85,
      "visible": true,
      "lockContent": false,
      "hasMask": true,
      "maskId": "mask-5",
      "maskLockContent": false,
      "filters": [
        {
          "id": "filter-1",
          "name": "F0 Subject Blur",
          "operation": "gegl:gaussian-blur",
          "visible": true,
          "properties": {
            "stdDevX": 3.0,
            "stdDevY": 3.0
          }
        }
      ],
      "children": []
    }
  ]
}
```

- Item IDs derive from native GIMP IDs (`"layer-<gimp_item_id>"`, `"mask-<gimp_item_id>"`, `"filter-<gimp_drawable_filter_id>"`) so handles stay stable across reorders, snapshots, and undo/redo within a document incarnation.
- `dirtyRegions` is an array of `{"x": int, "y": int, "width": int, "height": int}` in image coordinates captured from `GimpProjection::update` during the command.

## Supported Commands (M1.3 + M2: 38 Commands)

| Command | Arguments | Response `data` (+ binary) |
|---|---|---|
| `session.ping` | `{}` | `{ pong: true, protocol: 1, gimpVersion }` |
| `document.create` | `{ name?, width, height, precision?, background?, resolutionX?, resolutionY? }` | `{ document, incarnation, revision, snapshot }` |
| `document.open` | `{ path }` | `{ document, incarnation, revision, snapshot }` |
| `document.snapshot` | `{}` | `{ snapshot }` |
| `document.saveCopy` | `{ destPath }` | `{ destPath, snapshot }` |
| `document.close` | `{}` | `{ closed: true }` |
| `layer.create` | `{ name?, kind?: "layer"\|"group", fill?: "transparent"\|"white"\|"black", parentId?, position? }` | `{ layerId, snapshot, dirtyRegions }` |
| `layer.duplicate` | `{ layerId }` | `{ layerId, snapshot, dirtyRegions }` |
| `layer.delete` | `{ layerId }` | `{ snapshot, dirtyRegions }` |
| `layer.rename` | `{ layerId, name }` | `{ snapshot, dirtyRegions }` |
| `layer.reorder` | `{ layerId, parentId?, position }` | `{ snapshot, dirtyRegions }` |
| `layer.setMode` | `{ layerId, mode }` | `{ snapshot, dirtyRegions }` |
| `layer.translate` | `{ layerId, dx, dy }` | `{ snapshot, dirtyRegions }` |
| `layer.setVisibility` | `{ layerId, visible }` | `{ snapshot, dirtyRegions }` |
| `layer.setLockContent` | `{ layerId, component: "layer"\|"mask", locked }` | `{ snapshot, dirtyRegions }` |
| `layer.thumbnail` | `{ layerId, component: "layer"\|"mask", maxSize? }` | `{ layerId, component, width, height, stride, format: "RGBA8", revision }` + **raw RGBA8 binary payload** |
| `mask.add` | `{ layerId, init?: "white"\|"black"\|"alpha" }` | `{ maskId, snapshot, dirtyRegions }` |
| `mask.delete` | `{ layerId, apply?: bool }` | `{ snapshot, dirtyRegions }` |
| `mask.setShow` | `{ layerId, show: bool }` | `{ snapshot, dirtyRegions }` |
| `mask.setDisabled` | `{ layerId, disabled: bool }` | `{ snapshot, dirtyRegions }` |
| `opacity.begin` | `{ layerId }` | `{ gestureId, baseline }` |
| `opacity.update` | `{ gestureId, opacity }` | `{ gestureId, opacity, dirtyRegions }` |
| `opacity.cancel` | `{ gestureId }` | `{ gestureId, canceled: true, snapshot, dirtyRegions }` |
| `opacity.commit` | `{ gestureId }` | `{ gestureId, committed: bool, snapshot, dirtyRegions }` |
| `paint.begin` | `{ layerId, component: "layer"\|"mask", brushSize, hardness, pressureToOpacity, colorHex?, coords: { x, y, pressure, xtilt?, ytilt? } }` | `{ strokeId, dirtyRegions }` |
| `paint.append` | `{ strokeId, points: [{ x, y, pressure, xtilt?, ytilt?, timeMs }] }` | `{ strokeId, dirtyRegions }` |
| `paint.cancel` | `{ strokeId }` | `{ strokeId, canceled: true, snapshot, dirtyRegions }` |
| `paint.commit` | `{ strokeId }` | `{ strokeId, committed: true, snapshot, dirtyRegions }` |
| `filter.previewBegin` | `{ layerId, operation, name?, stdDevX, stdDevY }` | `{ previewId, dirtyRegions }` |
| `filter.previewUpdate` | `{ previewId, stdDevX, stdDevY }` | `{ previewId, dirtyRegions }` |
| `filter.previewAbort` | `{ previewId }` | `{ previewId, aborted: true, snapshot, dirtyRegions }` |
| `filter.commitLive` | `{ previewId }` | `{ previewId, filterId, snapshot, dirtyRegions }` |
| `filter.revise` | `{ layerId, filterId, stdDevX, stdDevY }` | `{ filterId, snapshot, dirtyRegions }` |
| `filter.setVisible` | `{ layerId, filterId, visible }` | `{ filterId, snapshot, dirtyRegions }` |
| `filter.remove` | `{ layerId, filterId }` | `{ filterId, snapshot, dirtyRegions }` |
| `history.undo` | `{}` | `{ snapshot, dirtyRegions }` |
| `history.redo` | `{}` | `{ snapshot, dirtyRegions }` |
| `projection.readRect` | `{ x, y, width, height, scale? }` | `{ revision, x, y, width, height, scale, stride, format: "RGBA8" }` + **raw RGBA8 binary payload** (`height * stride` bytes; `scale` in `(0.05..1.0]`) |
