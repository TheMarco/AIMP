// SPDX-License-Identifier: GPL-3.0-or-later
// Complete ground-truth Protocol v1 command schema catalog for NeuralChroma's
// 120 native GNU GIMP 3.2.8 C worker commands + 4 local Vision host commands.
// Kept in 100% parity with `worker::allowed_json_commands()` (verified by unit tests).

use serde_json::{json, Value};

fn cmd_entry(
    command: &str,
    category: &str,
    mutates: bool,
    creates_undo: bool,
    external_agent_allowed: bool,
    summary: &str,
    arguments: Value,
    returns: &str,
    example_args: Value,
) -> Value {
    json!({
        "command": command,
        "category": category,
        "mutatesDocument": mutates,
        "createsUndo": creates_undo,
        "externalAgentAllowed": external_agent_allowed,
        "summary": summary,
        "arguments": arguments,
        "returns": returns,
        "example": { "command": command, "arguments": example_args }
    })
}

pub fn all_protocol_command_schemas() -> Vec<Value> {
    vec![
        // ================= SESSION (4) =================
        cmd_entry(
            "session.ping", "session", false, false, true,
            "Health probe returning active session ID and GIMP engine version.",
            json!({}),
            "{ session, gimpVersion }",
            json!({}),
        ),
        cmd_entry(
            "session.inventory", "session", false, false, true,
            "Lists installed GEGL operations, file loaders/exporters, and engine capabilities.",
            json!({}),
            "{ operations, formats, capabilities }",
            json!({}),
        ),
        cmd_entry(
            "session.commands", "session", false, false, true,
            "Returns the live Protocol v1 command registry reported by the C worker.",
            json!({}),
            "{ protocol, count, commands: [{ id, category, mutatesDocument, createsUndo, requiredGrants }] }",
            json!({}),
        ),
        cmd_entry(
            "session.documents", "session", false, false, true,
            "Lists all currently open documents in the worker session (document ID, incarnation, name, dimensions, revision, layerCount).",
            json!({}),
            "{ count, documents: [{ document, incarnation, name, path?, width, height, revision, layerCount }] }",
            json!({}),
        ),

        // ================= DOCUMENT (8) =================
        cmd_entry(
            "document.create", "document", false, false, true,
            "Create a new empty canvas document with optional background color/transparency and bit-depth precision.",
            json!({
                "name": "string? (default 'Untitled.xcf')",
                "width": "int (1..32768, required)",
                "height": "int (1..32768, required)",
                "background": "'transparent'|'white'|'black'|'#rrggbb' (default 'transparent')",
                "precision": "'u8-non-linear'|'u16-non-linear'|'u16-linear'|'half-linear'|'float-linear' (default 'u8-non-linear')",
                "resolutionX": "number? (DPI, default 300)",
                "resolutionY": "number? (DPI, default 300)"
            }),
            "{ document, incarnation, snapshot }",
            json!({ "name": "Technical Diagram", "width": 1600, "height": 1000, "background": "#0f172a" }),
        ),
        cmd_entry(
            "document.open", "document", false, false, false,
            "Open an XCF/PSD/image file from disk (interactive desktop only; blocked for sandboxed external MCP agents).",
            json!({ "path": "string (absolute file path)" }),
            "{ document, incarnation, snapshot }",
            json!({ "path": "/path/to/artwork.xcf" }),
        ),
        cmd_entry(
            "document.importImage", "document", false, false, false,
            "Import a raster image file as a new document (interactive desktop only; external agents use neuralchroma_add_image_layer).",
            json!({ "path": "string (absolute file path)" }),
            "{ document, incarnation, snapshot }",
            json!({ "path": "/path/to/photo.png" }),
        ),
        cmd_entry(
            "document.snapshot", "document", false, false, true,
            "Fetch full live document state including layer tree, masks, filters, paths, selection, precision, color profile, and history.",
            json!({}),
            "{ snapshot }",
            json!({}),
        ),
        cmd_entry(
            "document.save", "document", true, false, false,
            "Save document to its current path or destPath (interactive desktop only; blocked for external agents).",
            json!({ "destPath": "string? (absolute path)", "expectedRevision": "int?" }),
            "{ saved, path, revision }",
            json!({ "destPath": "/path/to/artwork.xcf" }),
        ),
        cmd_entry(
            "document.saveCopy", "document", false, false, false,
            "Save a copy of the document to destPath without changing active path (interactive desktop only).",
            json!({ "destPath": "string (absolute path)" }),
            "{ path }",
            json!({ "destPath": "/path/to/copy.xcf" }),
        ),
        cmd_entry(
            "document.exportImage", "document", false, false, false,
            "Export flattened image (PNG/JPEG/WebP/TIFF) to destPath (interactive desktop only; external agents use neuralchroma_export_preview).",
            json!({
                "destPath": "string (absolute path)",
                "format": "'png'|'jpeg'|'webp'|'tiff'?",
                "quality": "int? (1..100)",
                "bitDepth": "int? (8|16|32)",
                "matteHex": "'#rrggbb'?"
            }),
            "{ path, bytes, width, height }",
            json!({ "destPath": "/path/to/output.png", "format": "png" }),
        ),
        cmd_entry(
            "document.close", "document", false, false, true,
            "Close the active document in the worker session. Local MCP automatically falls back to another open document if available.",
            json!({}),
            "{ closed: true }",
            json!({}),
        ),

        // ================= BATCH / EXPORT / ASSIST / PROJECTION / COLOR (7) =================
        cmd_entry(
            "batch.resizeExport", "batch", false, false, false,
            "Resize and export a file on disk in one headless worker call (interactive desktop Batch Automation only).",
            json!({
                "inputPath": "string (absolute path)",
                "destPath": "string (absolute path)",
                "maxLongEdge": "int (16..16384)",
                "format": "'png'|'jpeg'|'webp'|'tiff'",
                "quality": "int? (1..100)",
                "matteHex": "'#rrggbb'?",
                "dryRun": "bool?"
            }),
            "{ origWidth, origHeight, outWidth, outHeight, resized, bytes, warnings }",
            json!({ "inputPath": "/in/a.png", "destPath": "/out/a.jpg", "maxLongEdge": 1920, "format": "jpeg", "quality": 90 }),
        ),
        cmd_entry(
            "export.recipeRun", "export", false, false, false,
            "Run a multi-output export recipe to disk (interactive desktop only).",
            json!({
                "outputs": "array (1..16) of { destPath, format, scale?, quality?, source?: 'merged'|'layer', layerId?, trim?: bool }"
            }),
            "{ outputs: [{ destPath, bytes, width, height }] }",
            json!({ "outputs": [{ "destPath": "/out/hero@2x.png", "format": "png", "scale": 2.0 }] }),
        ),
        cmd_entry(
            "export.estimateSize", "export", false, false, true,
            "Estimate encoded byte size for exporting the active document at a given format and quality without writing to disk.",
            json!({
                "format": "'png'|'jpeg'|'webp'|'tiff' (default 'png')",
                "quality": "int? (1..100, default 90)",
                "bitDepth": "int? (8|16|32)",
                "matteHex": "'#rrggbb'?"
            }),
            "{ format, bytes, width, height }",
            json!({ "format": "jpeg", "quality": 85 }),
        ),
        cmd_entry(
            "edit.copyToPng", "edit", true, true, false,
            "Copy or cut selection/layer to a PNG file on disk (interactive desktop only).",
            json!({ "path": "string (absolute path)", "layerId": "string?", "merged": "bool?", "cut": "bool?" }),
            "{ width, height, x, y }",
            json!({ "path": "/tmp/clipboard.png", "merged": true }),
        ),
        cmd_entry(
            "assist.capturePatch", "assist", false, false, false,
            "Capture a padded selection crop and mask PNG for generative inpainting (internal desktop host use).",
            json!({ "cropPath": "string", "maskPath": "string", "layerId": "string?", "padding": "int?" }),
            "{ x, y, width, height }",
            json!({ "cropPath": "/tmp/crop.png", "maskPath": "/tmp/mask.png", "padding": 32 }),
        ),
        cmd_entry(
            "assist.insertCandidate", "assist", true, true, false,
            "Insert an inpainted candidate PNG with soft mask at exact coordinates (internal desktop host use).",
            json!({ "candidatePath": "string", "maskPath": "string", "x": "int", "y": "int", "width": "int", "height": "int", "sourceLayerId": "string?", "expectedRevision": "int?", "allowStalePlacement": "bool?" }),
            "{ layerId }",
            json!({ "candidatePath": "/tmp/cand.png", "maskPath": "/tmp/mask.png", "x": 0, "y": 0, "width": 512, "height": 512 }),
        ),
        cmd_entry(
            "projection.readRect", "query", false, false, false,
            "Binary tile query reading RGBA pixels of a document rectangle (used internally by desktop viewport renderer; external agents use neuralchroma_export_preview).",
            json!({ "x": "int", "y": "int", "width": "int (1..2048)", "height": "int (1..2048)", "scale": "number (0.05..1.0)", "bitDepth": "int? (8|16)" }),
            "binary RGBA frame + { width, height, stride }",
            json!({ "x": 0, "y": 0, "width": 512, "height": 512, "scale": 1.0 }),
        ),
        cmd_entry(
            "color.sample", "query", false, false, true,
            "Sample averaged pixel color (r, g, b, a, hex) at canvas coordinate (x, y).",
            json!({
                "x": "int (required)",
                "y": "int (required)",
                "radius": "int? (0..64, default 1)",
                "scope": "'merged'|'layer' (default 'merged')",
                "layerId": "string? (required when scope='layer')"
            }),
            "{ r, g, b, a, hex, x, y }",
            json!({ "x": 320, "y": 240, "radius": 3, "scope": "merged" }),
        ),

        // ================= IMAGE (12) =================
        cmd_entry(
            "image.histogram", "query", false, false, true,
            "Compute RGB + luminance Value histogram of the merged canvas or a single layer.",
            json!({
                "scope": "'merged'|'layer' (default 'merged')",
                "layerId": "string? (when scope='layer')",
                "bins": "int? (16..256, default 64)"
            }),
            "{ bins, red, green, blue, value, mean, median }",
            json!({ "scope": "merged", "bins": 64 }),
        ),
        cmd_entry(
            "image.setResolution", "image", true, true, true,
            "Set document print resolution in PPI/DPI.",
            json!({ "resolutionX": "number (1..65536)", "resolutionY": "number (1..65536)" }),
            "{ resolutionX, resolutionY }",
            json!({ "resolutionX": 300, "resolutionY": 300 }),
        ),
        cmd_entry(
            "image.convertMode", "image", true, true, true,
            "Convert image color mode between RGB, Grayscale, or Indexed palette.",
            json!({ "mode": "'rgb'|'grayscale'|'indexed' (required)", "maxColors": "int? (2..256 for indexed)" }),
            "{ baseType }",
            json!({ "mode": "rgb" }),
        ),
        cmd_entry(
            "image.convertPrecision", "image", true, true, true,
            "Convert document channel precision / bit depth (8-bit, 16-bit, 16f HDR, 32f linear).",
            json!({ "precision": "'u8-non-linear'|'u8-linear'|'u16-non-linear'|'u16-linear'|'half-linear'|'float-linear' (required)" }),
            "{ precision }",
            json!({ "precision": "u16-linear" }),
        ),
        cmd_entry(
            "image.colorProfile", "image", true, true, true,
            "Inspect, assign, convert, or soft-proof ICC color profiles (sRGB, Display P3, Adobe RGB, ProPhoto, CMYK).",
            json!({
                "action": "'info'|'assign'|'convert'|'softProof' (default 'info')",
                "preset": "'srgb'|'display-p3'|'adobe-rgb'|'prophoto'|'cmyk'|'none'?",
                "intent": "'perceptual'|'relative'|'saturation'|'absolute'?",
                "bpc": "bool? (black point compensation)"
            }),
            "{ profileLabel, profileSummary, isLinear, simulationLabel? }",
            json!({ "action": "convert", "preset": "display-p3", "intent": "perceptual", "bpc": true }),
        ),
        cmd_entry(
            "image.resizeCanvas", "image", true, true, true,
            "Resize canvas boundaries without scaling pixel content.",
            json!({
                "width": "int (1..32768, required)",
                "height": "int (1..32768, required)",
                "offsetX": "int? (default centered)",
                "offsetY": "int? (default centered)"
            }),
            "{ width, height }",
            json!({ "width": 2048, "height": 2048 }),
        ),
        cmd_entry(
            "image.scale", "image", true, true, true,
            "Resample/scale the entire document to new pixel dimensions.",
            json!({
                "width": "int (1..32768, required)",
                "height": "int (1..32768, required)",
                "interpolation": "'none'|'linear'|'cubic'|'nohalo'|'lohalo' (default 'cubic')"
            }),
            "{ width, height }",
            json!({ "width": 1280, "height": 720, "interpolation": "nohalo" }),
        ),
        cmd_entry(
            "image.flip", "image", true, true, true,
            "Flip the entire image horizontally or vertically.",
            json!({ "direction": "'horizontal'|'vertical' (required)" }),
            "{ flipped: true }",
            json!({ "direction": "horizontal" }),
        ),
        cmd_entry(
            "image.rotate90", "image", true, true, true,
            "Rotate the entire image by 90° CW, 90° CCW, or 180°.",
            json!({ "direction": "'cw'|'ccw'|'180' (required)" }),
            "{ width, height }",
            json!({ "direction": "cw" }),
        ),
        cmd_entry(
            "image.flatten", "image", true, true, true,
            "Flatten all visible layers into a single opaque Background layer.",
            json!({}),
            "{ flattened: true }",
            json!({}),
        ),
        cmd_entry(
            "image.crop", "image", true, true, true,
            "Crop the entire canvas to a pixel rectangle.",
            json!({
                "x": "int (required)",
                "y": "int (required)",
                "width": "int (required)",
                "height": "int (required)",
                "deletePixels": "bool? (default false — preserves cropped layer pixels when false)"
            }),
            "{ width, height }",
            json!({ "x": 0, "y": 0, "width": 1080, "height": 1080, "deletePixels": false }),
        ),
        cmd_entry(
            "image.frequencySeparation", "image", true, true, true,
            "Split a layer into High Frequency (texture, Linear Light) and Low Frequency (tone/color) retouching layers inside a group.",
            json!({ "layerId": "string (layer name, ID, or 'active')", "radius": "number? (0.5..50, default 4.0)" }),
            "{ groupId, lowLayerId, highLayerId }",
            json!({ "layerId": "$activeLayer", "radius": 4.5 }),
        ),

        // ================= LAYER (38) =================
        cmd_entry(
            "layer.thumbnail", "query", false, false, false,
            "Binary query reading a downscaled layer or mask thumbnail (desktop Layers panel use).",
            json!({ "layerId": "string", "component": "'layer'|'mask'", "maxSize": "int (8..128)" }),
            "binary RGBA thumbnail",
            json!({ "layerId": "$activeLayer", "component": "layer", "maxSize": 64 }),
        ),
        cmd_entry(
            "layer.create", "layer", true, true, true,
            "Create a new empty raster layer or layer group at an optional parent group and stack position.",
            json!({
                "kind": "'layer'|'group' (default 'layer')",
                "name": "string?",
                "fill": "'transparent'|'white'|'black'|'#rrggbb' (default 'transparent', raster layers only)",
                "parentId": "string|null? (parent group layer ID or name)",
                "position": "int? (0 = top of parent)"
            }),
            "{ layerId }",
            json!({ "kind": "group", "name": "Engine Assembly" }),
        ),
        cmd_entry(
            "layer.duplicate", "layer", true, true, true,
            "Duplicate a layer or group (including masks, filters, and parasites).",
            json!({ "layerId": "string (layer name, ID, or 'active')" }),
            "{ layerId }",
            json!({ "layerId": "$activeLayer" }),
        ),
        cmd_entry(
            "layer.viaCopy", "layer", true, true, true,
            "Photoshop Layer via Copy (Cmd+J) or Layer via Cut (Shift+Cmd+J) of the active selection.",
            json!({ "layerId": "string", "cut": "bool? (default false)" }),
            "{ layerId }",
            json!({ "layerId": "$activeLayer", "cut": false }),
        ),
        cmd_entry(
            "layer.delete", "layer", true, true, true,
            "Delete a layer or layer group (undoable).",
            json!({ "layerId": "string" }),
            "{ deleted: true }",
            json!({ "layerId": "$activeLayer" }),
        ),
        cmd_entry(
            "layer.mergeDown", "layer", true, true, true,
            "Merge a layer down into the visible layer directly beneath it.",
            json!({ "layerId": "string" }),
            "{ layerId }",
            json!({ "layerId": "$activeLayer" }),
        ),
        cmd_entry(
            "layer.mergeSelected", "layer", true, true, true,
            "Merge multiple specified layers into a single raster layer.",
            json!({ "layerIds": "string[] (2+ layer IDs or names)" }),
            "{ layerId }",
            json!({ "layerIds": ["layer-2", "layer-3"] }),
        ),
        cmd_entry(
            "layer.mergeVisible", "layer", true, true, true,
            "Merge all visible layers into one layer (optionally discarding hidden layers).",
            json!({ "discardInvisible": "bool? (default false)" }),
            "{ layerId }",
            json!({ "discardInvisible": false }),
        ),
        cmd_entry(
            "layer.stampVisible", "layer", true, true, true,
            "Create a new top layer containing a merged copy of all visible layers (Photoshop Shift+Opt+Cmd+E).",
            json!({ "name": "string?" }),
            "{ layerId }",
            json!({ "name": "Stamped Composite" }),
        ),
        cmd_entry(
            "layer.groupSelected", "layer", true, true, true,
            "Group multiple layers together inside a new named Layer Group (Photoshop Cmd+G).",
            json!({
                "layerIds": "string[] (1+ layer IDs or layer names, required)",
                "name": "string? (default 'Group')"
            }),
            "{ layerId }",
            json!({ "layerIds": ["Piston", "Connecting Rod"], "name": "Reciprocating Assembly" }),
        ),
        cmd_entry(
            "layer.ungroup", "layer", true, true, true,
            "Promote all children of a Layer Group up one level and remove the empty group.",
            json!({ "layerId": "string (group layer ID or name)" }),
            "{ ungrouped: true }",
            json!({ "layerId": "Group" }),
        ),
        cmd_entry(
            "layer.rasterize", "layer", true, true, true,
            "Rasterize a live text or parametric shape layer into an editable raster pixel layer.",
            json!({ "layerId": "string" }),
            "{ layerId }",
            json!({ "layerId": "$activeLayer" }),
        ),
        cmd_entry(
            "layer.flip", "layer", true, true, true,
            "Flip a single layer horizontally or vertically in place.",
            json!({ "layerId": "string", "direction": "'horizontal'|'vertical' (default 'horizontal')" }),
            "{ flipped: true }",
            json!({ "layerId": "$activeLayer", "direction": "horizontal" }),
        ),
        cmd_entry(
            "layer.rotate90", "layer", true, true, true,
            "Rotate a single layer by 90° CW, 90° CCW, or 180°.",
            json!({ "layerId": "string", "direction": "'cw'|'ccw'|'180' (default 'cw')" }),
            "{ rotated: true }",
            json!({ "layerId": "$activeLayer", "direction": "cw" }),
        ),
        cmd_entry(
            "layer.rotate", "layer", true, true, true,
            "Rotate a layer by an arbitrary angle in degrees (-360..360) around its center.",
            json!({ "layerId": "string", "angleDeg": "number (-360..360, required)" }),
            "{ rotated: true }",
            json!({ "layerId": "$activeLayer", "angleDeg": 21.0 }),
        ),
        cmd_entry(
            "layer.setTransform", "layer", true, true, true,
            "Scale a layer non-uniformly or uniformly (scaleX, scaleY in 0.05..10.0).",
            json!({
                "layerId": "string",
                "scaleX": "number (0.05..10.0)",
                "scaleY": "number (0.05..10.0)",
                "allowResample": "bool? (default true for raster layers)"
            }),
            "{ width, height }",
            json!({ "layerId": "$activeLayer", "scaleX": 1.25, "scaleY": 1.25, "allowResample": true }),
        ),
        cmd_entry(
            "layer.fill", "layer", true, true, true,
            "Fill a raster layer (respecting active selection if any) with a solid hex color and opacity.",
            json!({ "layerId": "string", "colorHex": "'#rrggbb' (default '#000000')", "opacity": "number? (0.0..1.0, default 1.0)" }),
            "{ filled: true }",
            json!({ "layerId": "$activeLayer", "colorHex": "#1e293b", "opacity": 1.0 }),
        ),
        cmd_entry(
            "layer.rename", "layer", true, true, true,
            "Rename a layer or layer group.",
            json!({ "layerId": "string", "name": "string (required)" }),
            "{ layerId, name }",
            json!({ "layerId": "$activeLayer", "name": "Hero Subject" }),
        ),
        cmd_entry(
            "layer.reorder", "layer", true, true, true,
            "Move a layer to a new stack position and/or into or out of a parent Layer Group.",
            json!({
                "layerId": "string (required)",
                "parentId": "string|null? (target group ID/name, or null for root level)",
                "position": "int (0 = top of parent stack)"
            }),
            "{ reordered: true }",
            json!({ "layerId": "Headline", "parentId": "Callouts", "position": 0 }),
        ),
        cmd_entry(
            "layer.setMode", "layer", true, true, true,
            "Set a layer's blend mode.",
            json!({
                "layerId": "string",
                "mode": "'normal'|'multiply'|'screen'|'overlay'|'softlight'|'hardlight'|'addition'|'subtract'|'difference'|'darken-only'|'lighten-only'|'dodge'|'burn'|'vivid-light'|'linear-light'|'hsl-color'|'lch-hue'|'lch-chroma'|'lch-lightness'|'luminance'"
            }),
            "{ mode }",
            json!({ "layerId": "$activeLayer", "mode": "multiply" }),
        ),
        cmd_entry(
            "layer.setVisibility", "layer", true, true, true,
            "Show or hide a layer or group.",
            json!({ "layerId": "string", "visible": "bool (required)" }),
            "{ visible }",
            json!({ "layerId": "$activeLayer", "visible": false }),
        ),
        cmd_entry(
            "layer.setLockContent", "layer", true, false, true,
            "Lock or unlock a layer's pixel content against accidental edits.",
            json!({ "layerId": "string", "locked": "bool (required)" }),
            "{ locked }",
            json!({ "layerId": "$activeLayer", "locked": true }),
        ),
        cmd_entry(
            "layer.setClipping", "layer", true, true, true,
            "Clip a layer to the opaque pixels of the layer directly beneath it (Photoshop Clipping Mask, Opt+Cmd+G).",
            json!({ "layerId": "string", "clipped": "bool (required)" }),
            "{ clipped }",
            json!({ "layerId": "$activeLayer", "clipped": true }),
        ),
        cmd_entry(
            "layer.translate", "layer", true, true, true,
            "Translate (move) a layer by (dx, dy) pixels.",
            json!({ "layerId": "string", "dx": "int", "dy": "int" }),
            "{ offsetX, offsetY }",
            json!({ "layerId": "$activeLayer", "dx": 40, "dy": -20 }),
        ),
        cmd_entry(
            "layer.alignCenter", "layer", true, true, true,
            "Center a layer horizontally and vertically inside the document canvas.",
            json!({ "layerId": "string" }),
            "{ offsetX, offsetY }",
            json!({ "layerId": "$activeLayer" }),
        ),
        cmd_entry(
            "layer.align", "layer", true, true, true,
            "Align or distribute one or more layers relative to the canvas or another reference layer (`relativeTo`).",
            json!({
                "alignment": "'left'|'centerH'|'right'|'top'|'centerV'|'bottom'|'distributeH'|'distributeV' (required)",
                "layerId": "string? (single layer)",
                "layerIds": "string[]? (multiple layers; required for distributeH/distributeV)",
                "relativeTo": "string? (optional reference layer ID or name; defaults to full canvas)"
            }),
            "{ aligned: true }",
            json!({ "layerId": "Label", "alignment": "centerH", "relativeTo": "Cylinder Body" }),
        ),
        cmd_entry(
            "layer.resizeToImage", "layer", true, true, true,
            "Expand or crop a layer's boundary to exactly match the full document canvas.",
            json!({ "layerId": "string" }),
            "{ width, height }",
            json!({ "layerId": "$activeLayer" }),
        ),
        cmd_entry(
            "layer.pickAt", "query", false, false, true,
            "Hit-test the topmost visible non-transparent layer at canvas coordinate (x, y).",
            json!({ "x": "int (required)", "y": "int (required)" }),
            "{ layerId|null }",
            json!({ "x": 500, "y": 300 }),
        ),
        cmd_entry(
            "layer.addAlpha", "layer", true, true, true,
            "Add an alpha transparency channel to a layer if it does not already have one.",
            json!({ "layerId": "string" }),
            "{ hasAlpha: true }",
            json!({ "layerId": "$activeLayer" }),
        ),
        cmd_entry(
            "layer.addAdjustment", "filter", true, true, true,
            "Create a non-destructive Adjustment Layer with built-in white mask and live GEGL/GIMP filter (clippable to layer below).",
            json!({
                "kind": "'curves'|'levels'|'hue-saturation'|'color-balance'|'brightness-contrast'|'exposure'|'bw-mono'|'vibrance'|'invert'|'color-temperature' (required)",
                "name": "string?",
                "clipToBelow": "bool? (default false)",
                "afterLayerId": "string? (insert directly above this layer)",
                "parentId": "string? (optional parent group ID or name)",
                "position": "int? (stack position inside parent)"
            }),
            "{ layerId, filterId }",
            json!({ "kind": "exposure", "name": "Highlight Lift", "clipToBelow": true, "afterLayerId": "$activeLayer" }),
        ),
        cmd_entry(
            "layer.applyStyle", "style", true, true, true,
            "Apply Photoshop-grade Layer Styles (dropShadow, innerShadow, outerGlow, innerGlow, bevel, stroke, colorOverlay, gradientOverlay) synced as a non-destructive companion FX layer.",
            json!({
                "layerId": "string (required; raster, text, or shape layer)",
                "styles": {
                    "globalLightAngle": "number? (degrees, default 135)",
                    "dropShadow": "{ enabled: bool, color?: '#000000', opacity?: 0.55, blur?: 16, distance?: 10, angle?: number }?",
                    "innerShadow": "{ enabled: bool, color?: '#000000', opacity?: 0.5, blur?: 10, distance?: 6, angle?: number }?",
                    "outerGlow": "{ enabled: bool, color?: '#5EA3FF', opacity?: 0.75, radius?: 16 }?",
                    "innerGlow": "{ enabled: bool, color?: '#FFFFFF', opacity?: 0.6, radius?: 10 }?",
                    "bevel": "{ enabled: bool, size?: 6, opacity?: 0.55, angle?: number }?",
                    "stroke": "{ enabled: bool, color?: '#FFFFFF', size?: 4, opacity?: 1.0, position?: 'outside'|'inside'|'center' }?",
                    "colorOverlay": "{ enabled: bool, color?: '#3B82F6', opacity?: 0.5 }?",
                    "gradientOverlay": "{ enabled: bool, startColor?: '#3B82F6', endColor?: '#A855F7', opacity?: 0.65, angle?: 90 }?"
                }
            }),
            "{ fxLayerId }",
            json!({
                "layerId": "$activeLayer",
                "styles": {
                    "globalLightAngle": 120,
                    "bevel": { "enabled": true, "size": 5, "opacity": 0.6 },
                    "dropShadow": { "enabled": true, "color": "#000000", "blur": 14, "distance": 8, "opacity": 0.45 }
                }
            }),
        ),
        cmd_entry(
            "layer.applyLut", "filter", true, true, false,
            "Apply a .cube 3D LUT file to a layer (interactive desktop only).",
            json!({ "layerId": "string", "path": "string (.cube path)", "strength": "number? (0..1)", "asNewLayer": "bool?" }),
            "{ layerId }",
            json!({ "layerId": "$activeLayer", "path": "/path/to/film.cube", "strength": 0.8 }),
        ),
        cmd_entry(
            "layer.setAiRecipe", "layer", true, true, true,
            "Attach reproducible non-destructive AI generation recipe metadata (provider, model, prompt, seed) onto a layer.",
            json!({ "layerId": "string", "recipe": "object (JSON metadata)" }),
            "{ saved: true }",
            json!({ "layerId": "$activeLayer", "recipe": { "provider": "fal", "prompt": "studio lighting" } }),
        ),
        cmd_entry(
            "layer.pastePng", "layer", true, true, false,
            "Import a PNG file from disk as a new layer (desktop only; external agents use neuralchroma_add_image_layer).",
            json!({ "path": "string (absolute path)", "name": "string?", "x": "int?", "y": "int?", "parentId": "string?", "position": "int?" }),
            "{ layerId }",
            json!({ "path": "/tmp/img.png", "name": "Overlay" }),
        ),
        cmd_entry(
            "layer.exportPng", "layer", false, false, false,
            "Export a single layer or its mask to a PNG file on disk (desktop only).",
            json!({ "layerId": "string", "path": "string", "mask": "bool?", "raw": "bool?", "bitDepth": "int?" }),
            "{ width, height }",
            json!({ "layerId": "$activeLayer", "path": "/tmp/layer.png" }),
        ),
        cmd_entry(
            "layer.replacePixels", "layer", true, true, false,
            "Replace a layer's pixels from a PNG file on disk (desktop only).",
            json!({ "layerId": "string", "path": "string" }),
            "{ layerId }",
            json!({ "layerId": "$activeLayer", "path": "/tmp/updated.png" }),
        ),
        cmd_entry(
            "layer.placeLinked", "layer", true, true, false,
            "Place an external file as a smart/linked layer (desktop only).",
            json!({ "path": "string (absolute path)", "name": "string?" }),
            "{ layerId }",
            json!({ "path": "/path/to/logo.png" }),
        ),
        cmd_entry(
            "layer.repairLink", "layer", true, true, false,
            "Relink a missing smart/linked layer to a new file path (desktop only).",
            json!({ "layerId": "string", "path": "string (absolute path)" }),
            "{ layerId }",
            json!({ "layerId": "$activeLayer", "path": "/path/to/logo.png" }),
        ),

        // ================= VECTOR SHAPES (2) =================
        cmd_entry(
            "shape.create", "shape", true, true, true,
            "Create a high-precision vector shape layer (rect, rounded-rect, ellipse, line, arrow, polygon, polyline, or arbitrary SVG cubic-Bezier/arc path) with rotation, multi-stop linear/radial gradient fill, CAD hatch/grid pattern fill, dashed strokes, line caps/joins, and independent fill/stroke opacity.",
            json!({
                "kind": "'rect'|'rounded-rect'|'ellipse'|'line'|'arrow'|'polygon'|'polyline'|'path' (required)",
                "x": "number? (required for rect/rounded-rect/ellipse; optional for line/arrow if x1/y1/x2/y2 given)",
                "y": "number?",
                "width": "number?",
                "height": "number?",
                "x1": "number? (explicit start X for line/arrow)",
                "y1": "number? (explicit start Y for line/arrow)",
                "x2": "number? (explicit end X for line/arrow)",
                "y2": "number? (explicit end Y for line/arrow)",
                "points": "array? of [x,y] or {x,y} (required for polygon/polyline)",
                "closed": "bool? (default true for polygon, false for polyline)",
                "svgPath": "string? (full SVG 1.1 path d-string M/L/H/V/C/S/Q/T/A/Z; required for kind='path')",
                "fillRule": "'nonzero'|'evenodd' (default 'nonzero')",
                "rotation": "number? (degrees clockwise, -360..360)",
                "pivotX": "number? (rotation pivot X; defaults to shape center)",
                "pivotY": "number? (rotation pivot Y; defaults to shape center)",
                "fillHex": "'#rrggbb' (default '#5ea3ff')",
                "fillOpacity": "number? (0.0..1.0, default 1.0)",
                "fillEnabled": "bool? (default true except line/arrow/polyline)",
                "fillGradient": "{ type: 'linear'|'radial', angle?: number, x1?, y1?, x2?, y2?, cx?, cy?, r?, fx?, fy?, units?: 'objectBoundingBox'|'userSpaceOnUse', stops: [{ offset: 0..1, color: '#rrggbb', opacity?: 0..1 }] }?",
                "fillPattern": "{ kind: 'hatch'|'crosshatch'|'dots'|'grid', color?: '#rrggbb', backgroundHex?: '#rrggbb', spacing?: 10, lineWidth?: 1.5, angle?: 45, opacity?: 0.8 }?",
                "strokeHex": "'#rrggbb' (default '#ffffff')",
                "strokeOpacity": "number? (0.0..1.0, default 1.0)",
                "strokeEnabled": "bool?",
                "strokeWidth": "number? (0.5..200, default 4)",
                "dashArray": "number[]? (e.g. [12, 6, 3, 6] for centerlines)",
                "dashOffset": "number?",
                "lineCap": "'butt'|'round'|'square' (default 'round')",
                "lineJoin": "'miter'|'round'|'bevel' (default 'round')",
                "miterLimit": "number? (default 10)",
                "cornerRadius": "number? (for rounded-rect)",
                "name": "string?",
                "parentId": "string? (parent group ID or name)",
                "position": "int? (stack position)"
            }),
            "{ layerId }",
            json!({
                "kind": "path",
                "name": "Cam Lobe",
                "svgPath": "M 200 120 C 260 120 300 200 280 280 C 260 340 140 340 120 280 C 100 200 140 120 200 120 Z",
                "rotation": 21,
                "fillGradient": { "type": "linear", "angle": 135, "stops": [{ "offset": 0, "color": "#cbd5e1" }, { "offset": 1, "color": "#475569" }] },
                "strokeEnabled": true, "strokeHex": "#0f172a", "strokeWidth": 2.5
            }),
        ),
        cmd_entry(
            "shape.update", "shape", true, true, true,
            "Non-destructively update any property (geometry, points, svgPath, rotation, gradient, pattern, stroke, dashes) of an existing parametric shape layer.",
            json!({
                "layerId": "string (required — existing shape layer ID or name)",
                "kind": "'rect'|'rounded-rect'|'ellipse'|'line'|'arrow'|'polygon'|'polyline'|'path'?",
                "x": "number?", "y": "number?", "width": "number?", "height": "number?",
                "x1": "number?", "y1": "number?", "x2": "number?", "y2": "number?",
                "points": "array?", "closed": "bool?", "svgPath": "string?", "fillRule": "'nonzero'|'evenodd'?",
                "rotation": "number?", "pivotX": "number?", "pivotY": "number?",
                "fillHex": "string?", "fillOpacity": "number?", "fillEnabled": "bool?",
                "fillGradient": "object|null?", "fillPattern": "object|null?",
                "strokeHex": "string?", "strokeOpacity": "number?", "strokeEnabled": "bool?", "strokeWidth": "number?",
                "dashArray": "number[]|null?", "dashOffset": "number?", "lineCap": "string?", "lineJoin": "string?", "cornerRadius": "number?"
            }),
            "{ layerId }",
            json!({ "layerId": "Cam Lobe", "rotation": -15, "strokeWidth": 3.0 }),
        ),

        // ================= VECTOR PATHS (4) =================
        cmd_entry(
            "path.create", "path", true, true, true,
            "Create a native GIMP cubic Bezier vector path (`GimpPath`) with optional in/out control handles.",
            json!({
                "name": "string? (default 'Path')",
                "closed": "bool? (default false)",
                "points": "array (required, >=2 items) of { x: number, y: number, handleInX?: number, handleInY?: number, handleOutX?: number, handleOutY?: number }"
            }),
            "{ pathId }",
            json!({
                "name": "Intake Runner",
                "closed": false,
                "points": [
                    { "x": 100, "y": 200, "handleOutX": 180, "handleOutY": 140 },
                    { "x": 320, "y": 260, "handleInX": 240, "handleInY": 260 }
                ]
            }),
        ),
        cmd_entry(
            "path.delete", "path", true, true, true,
            "Delete a native vector path by pathId.",
            json!({ "pathId": "string (e.g. 'path-1' or '$lastPath')" }),
            "{ deleted: true }",
            json!({ "pathId": "$lastPath" }),
        ),
        cmd_entry(
            "path.toSelection", "path", true, true, true,
            "Convert a native vector path into a crisp antialiased canvas selection.",
            json!({
                "pathId": "string (e.g. 'path-1' or '$lastPath')",
                "mode": "'replace'|'add'|'subtract'|'intersect' (default 'replace')"
            }),
            "{ converted: true }",
            json!({ "pathId": "$lastPath", "mode": "replace" }),
        ),
        cmd_entry(
            "path.stroke", "path", true, true, true,
            "Stroke a native vector path directly onto a raster layer with color and line width.",
            json!({
                "pathId": "string (e.g. 'path-1' or '$lastPath')",
                "layerId": "string (target raster layer ID or name)",
                "colorHex": "'#rrggbb' (default '#ffffff')",
                "lineWidth": "number? (0.5..200, default 2.0)"
            }),
            "{ stroked: true }",
            json!({ "pathId": "$lastPath", "layerId": "$activeLayer", "colorHex": "#38bdf8", "lineWidth": 3.0 }),
        ),

        // ================= TEXT / TYPOGRAPHY (3) =================
        cmd_entry(
            "text.listFonts", "text", false, false, true,
            "List all font families installed and available to Pango/GIMP on this machine.",
            json!({}),
            "{ fonts: string[] }",
            json!({}),
        ),
        cmd_entry(
            "text.create", "text", true, true, true,
            "Create a live editable GIMP text layer with full typography controls (font, size, letterSpacing, lineSpacing, boxWidth wrapping, anchor alignment, rotation, and parent group).",
            json!({
                "content": "string (required)",
                "name": "string?",
                "font": "string? (use text.listFonts to discover exact installed family names)",
                "fontSize": "number? (4..1000, default 48)",
                "colorHex": "'#rrggbb' (default '#ffffff')",
                "x": "int? (anchor X coordinate)",
                "y": "int? (anchor Y coordinate)",
                "anchorX": "'left'|'center'|'right' (default 'left' — aligns text layer relative to x)",
                "anchorY": "'top'|'middle'|'bottom'|'baseline' (default 'top' — aligns text layer relative to y)",
                "justify": "'left'|'center'|'right'|'fill' (default 'left')",
                "letterSpacing": "number? (tracking in px)",
                "lineSpacing": "number? (leading adjustment in px)",
                "boxMode": "'dynamic'|'fixed' (auto-set to 'fixed' when boxWidth > 0)",
                "boxWidth": "number? (fixed wrapping width in px)",
                "boxHeight": "number? (fixed box height in px)",
                "rotation": "number? (degrees clockwise -360..360, e.g. -90 for vertical axis labels)",
                "parentId": "string? (parent group ID or name)",
                "position": "int? (stack position)"
            }),
            "{ layerId }",
            json!({
                "content": "TDC · 0°",
                "x": 800, "y": 90,
                "anchorX": "center", "anchorY": "middle",
                "font": "Helvetica Neue Bold", "fontSize": 28, "letterSpacing": 2.0, "colorHex": "#f8fafc"
            }),
        ),
        cmd_entry(
            "text.update", "text", true, true, true,
            "Edit text content, font, size, color, tracking, leading, alignment, or box size of an existing live text layer.",
            json!({
                "layerId": "string (required)",
                "content": "string?", "font": "string?", "fontSize": "number?", "colorHex": "'#rrggbb'?",
                "justify": "'left'|'center'|'right'|'fill'?", "letterSpacing": "number?", "lineSpacing": "number?",
                "boxMode": "'dynamic'|'fixed'?", "boxWidth": "number?", "boxHeight": "number?", "clearMarkup": "bool?"
            }),
            "{ layerId }",
            json!({ "layerId": "$activeLayer", "content": "Updated Callout", "colorHex": "#38bdf8" }),
        ),

        // ================= SELECTIONS (14) =================
        cmd_entry(
            "select.all", "selection", true, true, true,
            "Select the entire canvas.",
            json!({}),
            "{ selection }",
            json!({}),
        ),
        cmd_entry(
            "select.clear", "selection", true, true, true,
            "Deselect / clear the active selection.",
            json!({}),
            "{ selection }",
            json!({}),
        ),
        cmd_entry(
            "select.invert", "selection", true, true, true,
            "Invert the active selection.",
            json!({}),
            "{ selection }",
            json!({}),
        ),
        cmd_entry(
            "select.rect", "selection", true, true, true,
            "Create or combine a rectangular selection with optional feather radius.",
            json!({ "x": "number", "y": "number", "width": "number", "height": "number", "feather": "number?", "mode": "'replace'|'add'|'subtract'|'intersect'" }),
            "{ selection }",
            json!({ "x": 100, "y": 100, "width": 500, "height": 300, "feather": 4, "mode": "replace" }),
        ),
        cmd_entry(
            "select.ellipse", "selection", true, true, true,
            "Create or combine an elliptical selection with optional feather radius.",
            json!({ "x": "number", "y": "number", "width": "number", "height": "number", "feather": "number?", "mode": "'replace'|'add'|'subtract'|'intersect'" }),
            "{ selection }",
            json!({ "x": 200, "y": 150, "width": 400, "height": 400, "mode": "replace" }),
        ),
        cmd_entry(
            "select.lasso", "selection", true, true, true,
            "Create a polygonal/freehand lasso selection from an array of canvas points.",
            json!({
                "points": "array (3+ items) of { x: number, y: number } or [x, y]",
                "feather": "number? (default 0)",
                "mode": "'replace'|'add'|'subtract'|'intersect' (default 'replace')"
            }),
            "{ selection }",
            json!({ "points": [{ "x": 120, "y": 100 }, { "x": 360, "y": 140 }, { "x": 280, "y": 320 }], "feather": 2 }),
        ),
        cmd_entry(
            "select.fromLayerAlpha", "selection", true, true, true,
            "Load a layer's non-transparent alpha silhouette (or its layer mask when fromMask=true) directly as the canvas selection (Photoshop Cmd+Click layer or mask thumbnail).",
            json!({
                "layerId": "string (required)",
                "mode": "'replace'|'add'|'subtract'|'intersect' (default 'replace')",
                "fromMask": "bool? (default false — when true, loads the layer's mask channel instead of alpha)"
            }),
            "{ selection }",
            json!({ "layerId": "$activeLayer", "mode": "replace" }),
        ),
        cmd_entry(
            "select.contiguous", "selection", true, true, true,
            "Magic Wand contiguous region selection starting at seed pixel (x, y).",
            json!({
                "x": "number (required)", "y": "number (required)",
                "threshold": "number? (0..255, default 15)",
                "sampleMerged": "bool? (default false)",
                "antialias": "bool? (default true)",
                "layerId": "string? (when sampleMerged=false)",
                "mode": "'replace'|'add'|'subtract'|'intersect'"
            }),
            "{ selection }",
            json!({ "x": 50, "y": 50, "threshold": 24, "sampleMerged": true }),
        ),
        cmd_entry(
            "select.byRange", "selection", true, true, true,
            "Luminosity or tonal range selection (select shadows, midtones, or highlights within min..max 0..1).",
            json!({
                "layerId": "string? (optional; defaults to merged canvas)",
                "min": "number (0.0..1.0, default 0.5)",
                "max": "number (0.0..1.0, default 1.0)",
                "feather": "number? (default 0)",
                "invert": "bool? (default false)"
            }),
            "{ selection }",
            json!({ "min": 0.7, "max": 1.0, "feather": 6 }),
        ),
        cmd_entry(
            "select.refine", "selection", true, true, true,
            "Grow, shrink, or feather the active selection boundary.",
            json!({
                "operation": "'feather'|'grow'|'shrink' (or pass feather/grow/shrink radius directly)",
                "radius": "number (px, >0)"
            }),
            "{ selection }",
            json!({ "operation": "feather", "radius": 8 }),
        ),
        cmd_entry(
            "select.clearPixels", "selection", true, true, true,
            "Clear/erase pixels inside the active selection on the target raster layer (Delete key).",
            json!({ "layerId": "string" }),
            "{ cleared: true }",
            json!({ "layerId": "$activeLayer" }),
        ),
        cmd_entry(
            "select.moveContent", "selection", true, true, true,
            "Move either the selected pixels (detach/float & anchor) or just the selection outline by (dx, dy).",
            json!({ "dx": "int", "dy": "int", "layerId": "string?", "detach": "bool?", "translateOutlineOnly": "bool?" }),
            "{ selection }",
            json!({ "dx": 24, "dy": 0, "translateOutlineOnly": true }),
        ),
        cmd_entry(
            "select.stroke", "selection", true, true, true,
            "Stroke the active selection outline directly onto a raster layer.",
            json!({
                "layerId": "string (target raster layer)",
                "colorHex": "'#rrggbb' (default '#ffffff')",
                "lineWidth": "number? (0.5..200, default 2.0)"
            }),
            "{ stroked: true }",
            json!({ "layerId": "$activeLayer", "colorHex": "#facc15", "lineWidth": 3.0 }),
        ),
        cmd_entry(
            "select.maskBackground", "selection", true, true, true,
            "Convert the current selection into a layer mask on the target layer, hiding unselected background.",
            json!({ "layerId": "string" }),
            "{ maskId }",
            json!({ "layerId": "$activeLayer" }),
        ),

        // ================= MASKS (6) =================
        cmd_entry(
            "mask.add", "mask", true, true, true,
            "Add a layer mask initialized to white, black, alpha, current selection, or inverted selection (optionally replacing an existing mask).",
            json!({
                "layerId": "string (required)",
                "init": "'white'|'black'|'alpha'|'selection'|'selection-inverted' (default 'white')",
                "replace": "bool? (default false — if true, replaces any existing mask on the layer)"
            }),
            "{ maskId }",
            json!({ "layerId": "$activeLayer", "init": "selection", "replace": true }),
        ),
        cmd_entry(
            "mask.delete", "mask", true, true, true,
            "Delete a layer's mask, optionally applying (baking) it permanently into the layer's alpha channel.",
            json!({ "layerId": "string", "apply": "bool? (default false)" }),
            "{ deleted: true }",
            json!({ "layerId": "$activeLayer", "apply": false }),
        ),
        cmd_entry(
            "mask.setShow", "mask", false, false, true,
            "Toggle solo visualization of a layer's grayscale mask channel in the viewport.",
            json!({ "layerId": "string", "show": "bool" }),
            "{ show }",
            json!({ "layerId": "$activeLayer", "show": true }),
        ),
        cmd_entry(
            "mask.setDisabled", "mask", true, true, true,
            "Temporarily disable or re-enable a layer mask without deleting it (Shift+Click mask).",
            json!({ "layerId": "string", "disabled": "bool" }),
            "{ disabled }",
            json!({ "layerId": "$activeLayer", "disabled": false }),
        ),
        cmd_entry(
            "mask.invert", "mask", true, true, true,
            "Invert a layer's mask values (black <-> white).",
            json!({ "layerId": "string" }),
            "{ inverted: true }",
            json!({ "layerId": "$activeLayer" }),
        ),
        cmd_entry(
            "mask.fromPng", "mask", true, true, false,
            "Load a grayscale/alpha PNG file from disk as a layer's mask (desktop host only).",
            json!({ "layerId": "string", "path": "string", "invert": "bool?" }),
            "{ maskId }",
            json!({ "layerId": "$activeLayer", "path": "/tmp/matte.png", "invert": false }),
        ),

        // ================= OPACITY (4) =================
        cmd_entry(
            "opacity.begin", "opacity", false, false, true,
            "Start an interactive live opacity drag gesture on a layer.",
            json!({ "layerId": "string" }),
            "{ gestureId, baseline }",
            json!({ "layerId": "$activeLayer" }),
        ),
        cmd_entry(
            "opacity.update", "opacity", false, false, true,
            "Preview a new opacity value (0.0..1.0) during an active opacity gesture.",
            json!({ "gestureId": "string", "opacity": "number (0.0..1.0)" }),
            "{ opacity }",
            json!({ "gestureId": "gesture-1", "opacity": 0.65 }),
        ),
        cmd_entry(
            "opacity.cancel", "opacity", false, false, true,
            "Cancel an active opacity gesture and restore the baseline opacity.",
            json!({ "gestureId": "string" }),
            "{ canceled: true }",
            json!({ "gestureId": "gesture-1" }),
        ),
        cmd_entry(
            "opacity.commit", "opacity", true, true, true,
            "Commit layer opacity. In neuralchroma_batch_execute, pass { layerId, opacity } directly for one-step atomic opacity update (or { gestureId } to finish a live gesture).",
            json!({ "layerId": "string? (single-step mode)", "opacity": "number? (0.0..1.0, single-step mode)", "gestureId": "string? (gesture mode)" }),
            "{ committed: true }",
            json!({ "layerId": "$activeLayer", "opacity": 0.75 }),
        ),

        // ================= PAINT / GRADIENTS / BUCKET FILL (6) =================
        cmd_entry(
            "paint.gradient", "paint", true, true, true,
            "Render a smooth 2-color or multi-stop gradient (linear, radial, bilinear, conical) directly onto a raster layer OR onto a layer's mask (`target: 'mask'`). Respects active selection and clipping!",
            json!({
                "layerId": "string (required — raster layer ID or name)",
                "startX": "number (required)", "startY": "number (required)",
                "endX": "number (required)", "endY": "number (required)",
                "shape": "'linear'|'radial'|'bilinear'|'conical' (default 'linear')",
                "mode": "'fg-bg'|'fg-transparent' (default 'fg-bg'; ignored when stops[] is supplied)",
                "fgHex": "'#rrggbb' (default '#ffffff')",
                "bgHex": "'#rrggbb' (default '#000000')",
                "stops": "array? of { offset: 0.0..1.0, color: '#rrggbb', opacity?: 0.0..1.0 } (2+ stops for rich multi-stop metallic/studio gradients)",
                "target": "'layer'|'mask' (default 'layer'; 'mask' paints directly onto the layer mask, creating a white mask automatically if absent)",
                "opacity": "number? (0.0..1.0, default 1.0)",
                "reverse": "bool? (default false)"
            }),
            "{ painted: true }",
            json!({
                "layerId": "$activeLayer",
                "startX": 100, "startY": 0, "endX": 100, "endY": 600,
                "shape": "linear",
                "stops": [
                    { "offset": 0.0, "color": "#f8fafc", "opacity": 1.0 },
                    { "offset": 0.5, "color": "#94a3b8", "opacity": 1.0 },
                    { "offset": 1.0, "color": "#1e293b", "opacity": 1.0 }
                ]
            }),
        ),
        cmd_entry(
            "paint.bucketFill", "paint", true, true, true,
            "Flood-fill a contiguous region (or transparent area) on a raster layer starting at (x, y).",
            json!({
                "layerId": "string (required)",
                "x": "number (required)", "y": "number (required)",
                "colorHex": "'#rrggbb' (default '#ffffff')",
                "threshold": "number? (0..255, default 15)",
                "opacity": "number? (0.0..1.0, default 1.0)",
                "sampleMerged": "bool? (default false)",
                "fillTransparent": "bool? (default true)"
            }),
            "{ filled: true }",
            json!({ "layerId": "$activeLayer", "x": 200, "y": 200, "colorHex": "#3b82f6", "threshold": 20 }),
        ),
        cmd_entry(
            "paint.begin", "paint", false, false, true,
            "Begin a freehand brush/eraser/pencil/clone/heal/smudge/dodge/burn stroke on a raster layer or its mask.",
            json!({
                "layerId": "string (required)",
                "tool": "'brush'|'pencil'|'eraser'|'clone'|'heal'|'smudge'|'dodge'|'burn' (default 'brush')",
                "component": "'layer'|'mask' (default 'layer')",
                "colorHex": "'#rrggbb' (default '#ffffff')",
                "brushSize": "number (1..1000, default 24)",
                "hardness": "number? (0.0..1.0, default 0.8)",
                "opacity": "number? (0.0..1.0, default 1.0)",
                "pressureToOpacity": "bool?",
                "sourceX": "number? (for clone/heal)", "sourceY": "number? (for clone/heal)",
                "sourceLayerId": "string?", "aligned": "bool?", "sampleMerged": "bool?",
                "coords": "array of { x: number, y: number, pressure?: 0..1 }"
            }),
            "{ strokeId }",
            json!({ "layerId": "$activeLayer", "tool": "brush", "colorHex": "#f43f5e", "brushSize": 18, "hardness": 0.5, "coords": [{ "x": 100, "y": 100, "pressure": 1.0 }] }),
        ),
        cmd_entry(
            "paint.append", "paint", false, false, true,
            "Append additional dab coordinates to an active paint stroke started by paint.begin.",
            json!({ "strokeId": "string (required)", "coords": "array of { x: number, y: number, pressure?: 0..1 }" }),
            "{ appended: true }",
            json!({ "strokeId": "stroke-1", "coords": [{ "x": 160, "y": 130 }, { "x": 240, "y": 160 }] }),
        ),
        cmd_entry(
            "paint.cancel", "paint", false, false, true,
            "Cancel an active paint stroke and discard preview dabs.",
            json!({ "strokeId": "string (required)" }),
            "{ canceled: true }",
            json!({ "strokeId": "stroke-1" }),
        ),
        cmd_entry(
            "paint.commit", "paint", true, true, true,
            "Commit an active paint stroke onto the layer/mask as a single undo entry.",
            json!({ "strokeId": "string (required)" }),
            "{ committed: true }",
            json!({ "strokeId": "stroke-1" }),
        ),

        // ================= LIVE FILTERS (7) =================
        cmd_entry(
            "filter.previewBegin", "filter", false, false, true,
            "Begin a live non-destructive GEGL/GIMP filter preview on a layer.",
            json!({
                "layerId": "string (required)",
                "operation": "'gegl:gaussian-blur'|'gegl:exposure'|'gegl:levels'|'gegl:hue-chroma'|'gegl:unsharp-mask'|'gegl:dropshadow'|'gegl:vignette'|'gegl:brightness-contrast'|'gegl:saturation'|'gegl:mono-mixer'|'gegl:invert-gamma'|'gegl:color-temperature'|'gimp:color-balance'|'gimp:curves'",
                "name": "string?",
                "properties": "object (operation-specific parameters)"
            }),
            "{ previewId }",
            json!({ "layerId": "$activeLayer", "operation": "gegl:gaussian-blur", "properties": { "std-dev-x": 8.0, "std-dev-y": 8.0 } }),
        ),
        cmd_entry(
            "filter.previewUpdate", "filter", false, false, true,
            "Update parameters of an active filter preview.",
            json!({ "previewId": "string (required)", "properties": "object (required)" }),
            "{ updated: true }",
            json!({ "previewId": "preview-1", "properties": { "std-dev-x": 12.0, "std-dev-y": 12.0 } }),
        ),
        cmd_entry(
            "filter.previewAbort", "filter", false, false, true,
            "Abort and discard an active filter preview.",
            json!({ "previewId": "string (required)" }),
            "{ aborted: true }",
            json!({ "previewId": "preview-1" }),
        ),
        cmd_entry(
            "filter.commitLive", "filter", true, true, true,
            "Attach and commit a non-destructive live GEGL/GIMP filter. In neuralchroma_batch_execute, pass { layerId, operation, name?, properties? } directly for single-step attachment (or { previewId } to commit an active preview).",
            json!({
                "layerId": "string? (single-step mode)",
                "operation": "string? (single-step mode)",
                "name": "string?",
                "properties": "object?",
                "previewId": "string? (preview commit mode)"
            }),
            "{ filterId }",
            json!({ "layerId": "$activeLayer", "operation": "gegl:exposure", "name": "Exposure Lift", "properties": { "exposure": 0.45, "black-level": 0.0 } }),
        ),
        cmd_entry(
            "filter.revise", "filter", true, true, true,
            "Edit parameters of an already-attached non-destructive live filter on a layer (including Adjustment Layers).",
            json!({ "layerId": "string (required)", "filterId": "string (required, e.g. 'filter-3')", "properties": "object (required)" }),
            "{ filterId }",
            json!({ "layerId": "$activeLayer", "filterId": "filter-1", "properties": { "exposure": 0.7 } }),
        ),
        cmd_entry(
            "filter.setVisible", "filter", true, false, true,
            "Toggle visibility (bypass/enable) of a live filter attached to a layer.",
            json!({ "layerId": "string (required)", "filterId": "string (required)", "visible": "bool (required)" }),
            "{ filterId }",
            json!({ "layerId": "$activeLayer", "filterId": "filter-1", "visible": false }),
        ),
        cmd_entry(
            "filter.remove", "filter", true, true, true,
            "Remove a non-destructive live filter from a layer (undoable).",
            json!({ "layerId": "string (required)", "filterId": "string (required)" }),
            "{ filterId }",
            json!({ "layerId": "$activeLayer", "filterId": "filter-1" }),
        ),

        // ================= HISTORY (4) =================
        cmd_entry(
            "history.undo", "history", true, false, true,
            "Undo the most recent undoable operation on the active document.",
            json!({}),
            "{ history }",
            json!({}),
        ),
        cmd_entry(
            "history.redo", "history", true, false, true,
            "Redo the most recently undone operation on the active document.",
            json!({}),
            "{ history }",
            json!({}),
        ),
        cmd_entry(
            "history.list", "history", false, false, true,
            "Return the named undo/redo history stack entries for the active document.",
            json!({}),
            "{ undoDepth, redoDepth, entries: [{ index, label, kind }] }",
            json!({}),
        ),
        cmd_entry(
            "history.jump", "history", true, false, true,
            "Jump multiple steps backward or forward in the undo/redo history stack.",
            json!({ "direction": "'undo'|'redo' (required)", "steps": "int (1..100, required)" }),
            "{ history }",
            json!({ "direction": "undo", "steps": 3 }),
        ),

        // ================= LOCAL VISION HOST SHORTCUTS (4) =================
        cmd_entry(
            "vision.liftSubject", "vision", true, true, true,
            "Run local Apple Neural Engine / fallback salient subject matting and attach as a non-destructive layer mask.",
            json!({ "layerId": "string (required)", "invertMask": "bool? (default false)" }),
            "{ ok, layerId }",
            json!({ "layerId": "$activeLayer", "invertMask": false }),
        ),
        cmd_entry(
            "vision.selectSky", "vision", true, true, true,
            "Run local sky segmentation and attach as a non-destructive layer mask.",
            json!({ "layerId": "string (required)", "invertMask": "bool? (default false)" }),
            "{ ok, layerId }",
            json!({ "layerId": "$activeLayer" }),
        ),
        cmd_entry(
            "vision.autoEnhance", "vision", true, true, true,
            "Run local CoreImage / auto-levels tonal enhancement onto a layer.",
            json!({ "layerId": "string (required)" }),
            "{ ok, layerId }",
            json!({ "layerId": "$activeLayer" }),
        ),
        cmd_entry(
            "vision.superRes", "vision", true, true, true,
            "Run local 2x/4x Metal/Lanczos super-resolution upscaling on a layer.",
            json!({ "layerId": "string (required)", "scale": "number? (default 2.0)" }),
            "{ ok, layerId }",
            json!({ "layerId": "$activeLayer", "scale": 2.0 }),
        ),
    ]
}

pub fn describe_protocol_commands(query: Option<&str>) -> Value {
    let catalog = all_protocol_command_schemas();
    let total_documented = catalog.len();
    let q_raw = query.map(str::trim).unwrap_or("");
    let tokens: Vec<String> = q_raw
        .to_ascii_lowercase()
        .split_whitespace()
        .map(String::from)
        .collect();

    let matches: Vec<Value> = if tokens.is_empty() {
        catalog
    } else {
        catalog
            .into_iter()
            .filter(|entry| {
                let hay = format!(
                    "{} {} {} {} {}",
                    entry.get("command").and_then(Value::as_str).unwrap_or(""),
                    entry.get("category").and_then(Value::as_str).unwrap_or(""),
                    entry.get("summary").and_then(Value::as_str).unwrap_or(""),
                    entry.get("returns").and_then(Value::as_str).unwrap_or(""),
                    entry
                        .get("arguments")
                        .map(|a| a.to_string())
                        .unwrap_or_default()
                )
                .to_ascii_lowercase();
                tokens.iter().all(|tok| hay.contains(tok.as_str()))
            })
            .collect()
    };

    json!({
        "query": q_raw,
        "totalDocumented": total_documented,
        "matchCount": matches.len(),
        "tip": "In neuralchroma_batch_execute you can pass layer names, 'active', '$activeLayer', '$lastLayer', '$lastPath', 'top', or 'bottom' in layerId / parentId / relativeTo / layerIds fields — and every step now returns its native `data` payload!",
        "commands": matches
    })
}
