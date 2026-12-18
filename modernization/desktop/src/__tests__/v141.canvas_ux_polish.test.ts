/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";
import {
  CURSORS,
  resolveCanvasCursor,
  resolveEffectiveSelectionOp,
  resolveEffectiveZoomMode,
  supportsAltQuickEyedropper,
} from "../canvas/cursors";
import {
  isZoomInShortcut,
  isZoomOutShortcut,
  matchLetterShortcut,
} from "../canvas/shortcuts";
import appSrc from "../App.tsx?raw";
import controllerSrc from "../canvas/TileCanvasController.ts?raw";
import inlineAiSrc from "../components/InlineAiBar.tsx?raw";
import layerTreeSrc from "../components/LayerTree.tsx?raw";

const baseCtx = {
  tool: "move" as const,
  spaceHeld: false,
  isPanning: false,
  altHeld: false,
  shiftHeld: false,
  zoomMode: "in" as const,
  selectionMode: "replace" as const,
};

describe("Canvas cursor & live modifier resolution", () => {
  it("flips Zoom cursor instantaneously between zoom-in and zoom-out when holding Option/Alt", () => {
    expect(resolveCanvasCursor({ ...baseCtx, tool: "zoom", zoomMode: "in", altHeld: false })).toBe(
      "zoom-in"
    );
    expect(resolveCanvasCursor({ ...baseCtx, tool: "zoom", zoomMode: "in", altHeld: true })).toBe(
      "zoom-out"
    );
    expect(resolveCanvasCursor({ ...baseCtx, tool: "zoom", zoomMode: "out", altHeld: false })).toBe(
      "zoom-out"
    );
    expect(resolveCanvasCursor({ ...baseCtx, tool: "zoom", zoomMode: "out", altHeld: true })).toBe(
      "zoom-in"
    );
    expect(
      resolveCanvasCursor({ ...baseCtx, tool: "zoom", isScrubbingZoom: true })
    ).toBe("ew-resize");
    expect(resolveEffectiveZoomMode("in", true)).toBe("out");
    expect(resolveEffectiveZoomMode("out", true)).toBe("in");
  });

  it("shows +, −, and × modifier badges on selection tools and stops showing move inside selection when Shift/Option is held", () => {
    expect(resolveEffectiveSelectionOp("replace", false, false)).toBe("replace");
    expect(resolveEffectiveSelectionOp("replace", true, false)).toBe("add");
    expect(resolveEffectiveSelectionOp("replace", false, true)).toBe("subtract");
    expect(resolveEffectiveSelectionOp("replace", true, true)).toBe("intersect");

    // Hovering inside an active selection in replace mode shows move only without modifiers
    expect(
      resolveCanvasCursor({
        ...baseCtx,
        tool: "rect-select",
        overSelectionInterior: true,
      })
    ).toBe("move");
    expect(
      resolveCanvasCursor({
        ...baseCtx,
        tool: "rect-select",
        overSelectionInterior: true,
        shiftHeld: true,
      })
    ).toBe(CURSORS.selectCross.add);
    expect(
      resolveCanvasCursor({
        ...baseCtx,
        tool: "ellipse-select",
        overSelectionInterior: true,
        altHeld: true,
      })
    ).toBe(CURSORS.selectCross.subtract);
    expect(
      resolveCanvasCursor({
        ...baseCtx,
        tool: "rect-select",
        overSelectionInterior: true,
        shiftHeld: true,
        altHeld: true,
      })
    ).toBe(CURSORS.selectCross.intersect);

    // Lasso and Wand also get distinct +/−/× badges
    expect(resolveCanvasCursor({ ...baseCtx, tool: "lasso", shiftHeld: true })).toBe(
      CURSORS.lasso.add
    );
    expect(resolveCanvasCursor({ ...baseCtx, tool: "poly-lasso", altHeld: true })).toBe(
      CURSORS.lasso.subtract
    );
    expect(
      resolveCanvasCursor({ ...baseCtx, tool: "wand", shiftHeld: true, altHeld: true })
    ).toBe(CURSORS.wand.intersect);
  });

  it("switches Clone/Heal to bullseye reticle and paint tools to quick Eyedropper on Option", () => {
    expect(resolveCanvasCursor({ ...baseCtx, tool: "clone", altHeld: false })).toBe(
      CURSORS.brushDot
    );
    expect(resolveCanvasCursor({ ...baseCtx, tool: "clone", altHeld: true })).toBe(
      CURSORS.cloneTarget
    );
    expect(resolveCanvasCursor({ ...baseCtx, tool: "heal", altHeld: true })).toBe(
      CURSORS.cloneTarget
    );

    for (const paintTool of ["brush", "pencil", "bucket", "gradient"] as const) {
      expect(supportsAltQuickEyedropper(paintTool)).toBe(true);
      expect(resolveCanvasCursor({ ...baseCtx, tool: paintTool, altHeld: true })).toBe(
        CURSORS.eyedropper
      );
    }
    expect(supportsAltQuickEyedropper("eraser")).toBe(false);
    expect(resolveCanvasCursor({ ...baseCtx, tool: "eraser", altHeld: true })).toBe(
      CURSORS.brushDot
    );
  });

  it("shows Move duplicate cursor on Option over a layer and restores cursor cleanly when leaving split divider", () => {
    expect(
      resolveCanvasCursor({ ...baseCtx, tool: "move", overMoveLayer: true, altHeld: false })
    ).toBe("move");
    expect(
      resolveCanvasCursor({ ...baseCtx, tool: "move", overMoveLayer: true, altHeld: true })
    ).toBe(CURSORS.moveDuplicate);
    expect(
      resolveCanvasCursor({ ...baseCtx, tool: "move", overMoveLayer: false, altHeld: true })
    ).toBe("default");
    expect(
      resolveCanvasCursor({ ...baseCtx, tool: "brush", overSplitDivider: true })
    ).toBe("ew-resize");
    expect(
      resolveCanvasCursor({ ...baseCtx, tool: "brush", overSplitDivider: false })
    ).toBe(CURSORS.brushDot);
  });
});

describe("macOS Option+Cmd shortcuts & Zoom key matching", () => {
  it("matches all 7 Option+Cmd letter shortcuts even when macOS mutates e.key to Unicode/Dead", () => {
    const macOptionEvents: Array<[string, { key: string; code: string }]> = [
      ["w", { key: "∑", code: "KeyW" }],
      ["e", { key: "Dead", code: "KeyE" }],
      ["r", { key: "®", code: "KeyR" }],
      ["i", { key: "Dead", code: "KeyI" }],
      ["c", { key: "ç", code: "KeyC" }],
      ["g", { key: "©", code: "KeyG" }],
      ["v", { key: "√", code: "KeyV" }],
    ];
    for (const [letter, ev] of macOptionEvents) {
      expect(matchLetterShortcut({ ...ev, altKey: true, metaKey: true }, letter)).toBe(true);
    }
    expect(matchLetterShortcut({ key: "∑", code: "KeyW" }, "e")).toBe(false);
  });

  it("recognizes Cmd+ and Cmd− keyboard zoom keys across top-row and numpad", () => {
    expect(isZoomInShortcut({ key: "=", code: "Equal" })).toBe(true);
    expect(isZoomInShortcut({ key: "+", code: "Equal", shiftKey: true })).toBe(true);
    expect(isZoomInShortcut({ key: "+", code: "NumpadAdd" })).toBe(true);
    expect(isZoomOutShortcut({ key: "-", code: "Minus" })).toBe(true);
    expect(isZoomOutShortcut({ key: "-", code: "NumpadSubtract" })).toBe(true);
    expect(isZoomInShortcut({ key: "0", code: "Digit0" })).toBe(false);
  });
});

describe("App & canvas wiring invariants for UX polish pass", () => {
  it("resolves Option+Cmd+G collision, wires Cmd+/− zoom, keeps tool HUD with selection, and adds mask/dock modifiers", () => {
    expect(appSrc).not.toMatch(/(?<!!)e\.altKey\s*&&\s*[^;\n]*e\.key\.toLowerCase\(\)/);
    expect(appSrc).toContain("isZoomInShortcut(e)");
    expect(appSrc).toContain("isZoomOutShortcut(e)");
    expect(appSrc).toContain("has-selection-stack");
    expect(appSrc).not.toContain("!(doc.selection && !doc.selection.empty) && (");
    expect(appSrc).toContain("duplicateAndTranslateActiveLayer");
    expect(appSrc).toContain("onDuplicateMoveCommit");
    expect(appSrc).toContain("onToggleShowMask=");
    expect(appSrc).toContain("onToggleDisableMask=");
    expect(appSrc).toContain("setShiftHeld(");
    expect(appSrc).toContain("visibilitychange");
    expect(inlineAiSrc).not.toContain("⌥⌘G");
    expect(layerTreeSrc).toContain("onToggleShowMask(node.id");
    expect(layerTreeSrc).toContain("onToggleDisableMask(node.id");
    expect(layerTreeSrc).toContain("onSelectLayerAlpha(node.id, mode, true)");
    expect(controllerSrc).toContain("ev.altKey ||");
    expect(controllerSrc).toContain("this.zoomScrubbed");
    expect(controllerSrc).toContain("supportsAltQuickEyedropper");
  });
});
