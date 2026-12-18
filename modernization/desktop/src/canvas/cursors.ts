import type { ActiveTool, SelectionMode } from "./TileCanvasController";

export type ZoomToolMode = "in" | "out";

export interface CursorContext {
  tool: ActiveTool;
  spaceHeld: boolean;
  isPanning: boolean;
  altHeld: boolean;
  shiftHeld: boolean;
  zoomMode: ZoomToolMode;
  selectionMode: SelectionMode;
  overSplitDivider?: boolean;
  overSelectionInterior?: boolean;
  overMoveLayer?: boolean;
  overTransformHandle?: "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | null;
  overRotateCorner?: boolean;
  overCropHandle?: "move" | "nw" | "ne" | "sw" | "se" | "n" | "s" | "e" | "w" | null;
  isScrubbingZoom?: boolean;
}

function svgCursor(svgBody: string, hotX: number, hotY: number, fallback: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">${svgBody}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${hotX} ${hotY}, ${fallback}`;
}

function modifierBadgeSvg(op: SelectionMode): string {
  if (op === "add") {
    return (
      `<circle cx="18.5" cy="18.5" r="4.8" fill="#0B0F17" stroke="#FFFFFF" stroke-width="1.2"/>` +
      `<path d="M18.5 16.1v4.8M16.1 18.5h4.8" stroke="#FFFFFF" stroke-width="1.5" stroke-linecap="round"/>`
    );
  }
  if (op === "subtract") {
    return (
      `<circle cx="18.5" cy="18.5" r="4.8" fill="#0B0F17" stroke="#FFFFFF" stroke-width="1.2"/>` +
      `<path d="M16.1 18.5h4.8" stroke="#FFFFFF" stroke-width="1.5" stroke-linecap="round"/>`
    );
  }
  if (op === "intersect") {
    return (
      `<circle cx="18.5" cy="18.5" r="4.8" fill="#0B0F17" stroke="#FFFFFF" stroke-width="1.2"/>` +
      `<path d="M16.7 16.7l3.6 3.6M20.3 16.7l-3.6 3.6" stroke="#FFFFFF" stroke-width="1.4" stroke-linecap="round"/>`
    );
  }
  return "";
}

const PRECISION_CROSSHAIR_BASE =
  `<path d="M11 3v5M11 14v5M3 11h5M14 11h5" stroke="#000000" stroke-width="2.6" stroke-linecap="round"/>` +
  `<path d="M11 3v5M11 14v5M3 11h5M14 11h5" stroke="#FFFFFF" stroke-width="1.2" stroke-linecap="round"/>` +
  `<circle cx="11" cy="11" r="1.2" fill="#FFFFFF" stroke="#000000" stroke-width="0.9"/>`;

const LASSO_BASE =
  `<path d="M4 19c-1.5-2.8.5-7.8 4.8-10.3 4.3-2.5 9.1-1.6 10.2 1.2 1.1 2.7-1.4 6.5-5.6 8.3-3.1 1.3-6.4 1.4-8.3.3" fill="none" stroke="#000000" stroke-width="2.8" stroke-linecap="round"/>` +
  `<path d="M4 19c-1.5-2.8.5-7.8 4.8-10.3 4.3-2.5 9.1-1.6 10.2 1.2 1.1 2.7-1.4 6.5-5.6 8.3-3.1 1.3-6.4 1.4-8.3.3" fill="none" stroke="#FFFFFF" stroke-width="1.3" stroke-linecap="round"/>` +
  `<circle cx="4" cy="19" r="2.1" fill="#38BDF8" stroke="#000000" stroke-width="1"/>`;

const WAND_BASE =
  `<path d="M5 19L15 9" stroke="#000000" stroke-width="3.2" stroke-linecap="round"/>` +
  `<path d="M5 19L15 9" stroke="#FFFFFF" stroke-width="1.6" stroke-linecap="round"/>` +
  `<path d="M15 4v3M15 11v3M10 9h3M17 9h3" stroke="#000000" stroke-width="2.2" stroke-linecap="round"/>` +
  `<path d="M15 4v3M15 11v3M10 9h3M17 9h3" stroke="#FACC15" stroke-width="1.2" stroke-linecap="round"/>`;

export const CURSORS = {
  brushDot: svgCursor(
    `<circle cx="12" cy="12" r="2.2" fill="#FFFFFF" stroke="#000000" stroke-width="1.2"/>`,
    12,
    12,
    "crosshair"
  ),
  cloneTarget: svgCursor(
    `<circle cx="12" cy="12" r="7.2" fill="none" stroke="#000000" stroke-width="2.8"/>` +
      `<circle cx="12" cy="12" r="7.2" fill="none" stroke="#FBBF24" stroke-width="1.4"/>` +
      `<path d="M12 2.5v4.5M12 17v4.5M2.5 12h4.5M17 12h4.5" stroke="#000000" stroke-width="2.6" stroke-linecap="round"/>` +
      `<path d="M12 2.5v4.5M12 17v4.5M2.5 12h4.5M17 12h4.5" stroke="#FFFFFF" stroke-width="1.2" stroke-linecap="round"/>` +
      `<circle cx="12" cy="12" r="1.4" fill="#FBBF24" stroke="#000000" stroke-width="0.8"/>`,
    12,
    12,
    "crosshair"
  ),
  eyedropper: svgCursor(
    `<path d="M4 20l4.2-1.1 9.5-9.5-3.1-3.1-9.5 9.5L4 20z" fill="#FFFFFF" stroke="#000000" stroke-width="1.6" stroke-linejoin="round"/>` +
      `<path d="M14.2 5.4l3.5-2.6a1.6 1.6 0 012.2.2l1.1 1.1a1.6 1.6 0 01.2 2.2l-2.6 3.5" fill="#38BDF8" stroke="#000000" stroke-width="1.4" stroke-linejoin="round"/>` +
      `<path d="M12.5 4.8l6.7 6.7" stroke="#000000" stroke-width="2.2" stroke-linecap="round"/>`,
    3,
    20,
    "crosshair"
  ),
  bucket: svgCursor(
    `<path d="M5 13l7-7 7 7-5.8 5.8a1.7 1.7 0 01-2.4 0L5 13z" fill="#FFFFFF" stroke="#000000" stroke-width="1.5" stroke-linejoin="round"/>` +
      `<path d="M4.2 15.6c-1.5 2-2.2 3.1-2.2 4.1a2.2 2.2 0 004.4 0c0-1-.7-2.1-2.2-4.1z" fill="#38BDF8" stroke="#000000" stroke-width="1.2"/>`,
    4,
    20,
    "crosshair"
  ),
  gradient: svgCursor(
    PRECISION_CROSSHAIR_BASE +
      `<rect x="14.5" y="16" width="8" height="4.5" rx="1" fill="#FFFFFF" stroke="#000000" stroke-width="1.1"/>` +
      `<rect x="15.3" y="16.8" width="3.2" height="2.9" fill="#0B0F17"/>`,
    11,
    11,
    "crosshair"
  ),
  pen: svgCursor(
    `<path d="M4 3l14 5.5-5.2 2.3-2.3 5.2L4 3z" fill="#FFFFFF" stroke="#000000" stroke-width="1.5" stroke-linejoin="round"/>` +
      `<path d="M12.8 10.8l6.2 6.2" stroke="#000000" stroke-width="2.6" stroke-linecap="round"/>` +
      `<path d="M12.8 10.8l6.2 6.2" stroke="#FFFFFF" stroke-width="1.2" stroke-linecap="round"/>` +
      `<circle cx="9.2" cy="8.2" r="1.3" fill="#000000"/>`,
    4,
    3,
    "crosshair"
  ),
  crop: svgCursor(
    `<path d="M7 3v14h14M3 7h14v14" fill="none" stroke="#000000" stroke-width="3" stroke-linecap="square"/>` +
      `<path d="M7 3v14h14M3 7h14v14" fill="none" stroke="#FFFFFF" stroke-width="1.4" stroke-linecap="square"/>`,
    12,
    12,
    "crosshair"
  ),
  moveDuplicate: svgCursor(
    `<path d="M4 2.5v13l3.6-3.2 2.8 5.2 2.1-1.1-2.8-5.1 4.6-.3L4 2.5z" fill="#0B0F17" stroke="#FFFFFF" stroke-width="1.3" stroke-linejoin="round"/>` +
      `<path d="M11 6.5v11.2l3.1-2.7 2.4 4.4 1.8-1-2.4-4.3 4-.3L11 6.5z" fill="#FFFFFF" stroke="#0B0F17" stroke-width="1.2" stroke-linejoin="round"/>`,
    4,
    3,
    "copy"
  ),
  rotateCorner: svgCursor(
    `<path d="M7 10a5.8 5.8 0 019.8-2.4M17 14a5.8 5.8 0 01-9.8 2.4" fill="none" stroke="#000000" stroke-width="3.2" stroke-linecap="round"/>` +
      `<path d="M7 10a5.8 5.8 0 019.8-2.4M17 14a5.8 5.8 0 01-9.8 2.4" fill="none" stroke="#FFFFFF" stroke-width="1.6" stroke-linecap="round"/>` +
      `<polygon points="18.2,4.5 18.6,9.5 13.8,8.4" fill="#FFFFFF" stroke="#000000" stroke-width="0.9"/>` +
      `<polygon points="5.8,19.5 5.4,14.5 10.2,15.6" fill="#FFFFFF" stroke="#000000" stroke-width="0.9"/>`,
    12,
    12,
    "grab"
  ),
  selectCross: {
    replace: svgCursor(PRECISION_CROSSHAIR_BASE, 11, 11, "crosshair"),
    add: svgCursor(PRECISION_CROSSHAIR_BASE + modifierBadgeSvg("add"), 11, 11, "crosshair"),
    subtract: svgCursor(PRECISION_CROSSHAIR_BASE + modifierBadgeSvg("subtract"), 11, 11, "crosshair"),
    intersect: svgCursor(PRECISION_CROSSHAIR_BASE + modifierBadgeSvg("intersect"), 11, 11, "crosshair"),
  },
  lasso: {
    replace: svgCursor(LASSO_BASE, 4, 19, "crosshair"),
    add: svgCursor(LASSO_BASE + modifierBadgeSvg("add"), 4, 19, "crosshair"),
    subtract: svgCursor(LASSO_BASE + modifierBadgeSvg("subtract"), 4, 19, "crosshair"),
    intersect: svgCursor(LASSO_BASE + modifierBadgeSvg("intersect"), 4, 19, "crosshair"),
  },
  wand: {
    replace: svgCursor(WAND_BASE, 15, 9, "crosshair"),
    add: svgCursor(WAND_BASE + modifierBadgeSvg("add"), 15, 9, "crosshair"),
    subtract: svgCursor(WAND_BASE + modifierBadgeSvg("subtract"), 15, 9, "crosshair"),
    intersect: svgCursor(WAND_BASE + modifierBadgeSvg("intersect"), 15, 9, "crosshair"),
  },
} as const;

export function resolveEffectiveSelectionOp(
  baseMode: SelectionMode,
  shiftHeld: boolean,
  altHeld: boolean
): SelectionMode {
  if (shiftHeld && altHeld) return "intersect";
  if (shiftHeld) return "add";
  if (altHeld) return "subtract";
  return baseMode;
}

export function resolveEffectiveZoomMode(
  baseMode: ZoomToolMode,
  altHeld: boolean
): ZoomToolMode {
  if (!altHeld) return baseMode;
  return baseMode === "in" ? "out" : "in";
}

export function supportsAltQuickEyedropper(tool: ActiveTool): boolean {
  return (
    tool === "brush" ||
    tool === "pencil" ||
    tool === "bucket" ||
    tool === "gradient"
  );
}

export function resolveCanvasCursor(ctx: CursorContext): string {
  if (ctx.isPanning) return "grabbing";
  if (ctx.spaceHeld || ctx.tool === "hand") return "grab";
  if (ctx.overSplitDivider) return "ew-resize";

  if (ctx.tool === "zoom") {
    if (ctx.isScrubbingZoom) return "ew-resize";
    return resolveEffectiveZoomMode(ctx.zoomMode, ctx.altHeld) === "out"
      ? "zoom-out"
      : "zoom-in";
  }

  if (ctx.tool === "move") {
    if (ctx.overTransformHandle) {
      const h = ctx.overTransformHandle;
      return h === "nw" || h === "se"
        ? "nwse-resize"
        : h === "ne" || h === "sw"
        ? "nesw-resize"
        : h === "n" || h === "s"
        ? "ns-resize"
        : "ew-resize";
    }
    if (ctx.overRotateCorner) return CURSORS.rotateCorner;
    if (ctx.overSelectionInterior) return "move";
    if (ctx.overMoveLayer === false) return "default";
    if (ctx.altHeld) return CURSORS.moveDuplicate;
    return "move";
  }

  if (ctx.tool === "crop") {
    if (ctx.overCropHandle) {
      const h = ctx.overCropHandle;
      return h === "nw" || h === "se"
        ? "nwse-resize"
        : h === "ne" || h === "sw"
        ? "nesw-resize"
        : h === "n" || h === "s"
        ? "ns-resize"
        : h === "e" || h === "w"
        ? "ew-resize"
        : "move";
    }
    return CURSORS.crop;
  }

  if (ctx.tool === "rect-select" || ctx.tool === "ellipse-select") {
    const op = resolveEffectiveSelectionOp(
      ctx.selectionMode,
      ctx.shiftHeld,
      ctx.altHeld
    );
    if (ctx.overSelectionInterior && op === "replace" && !ctx.shiftHeld && !ctx.altHeld) {
      return "move";
    }
    return CURSORS.selectCross[op];
  }

  if (ctx.tool === "lasso" || ctx.tool === "poly-lasso") {
    const op = resolveEffectiveSelectionOp(
      ctx.selectionMode,
      ctx.shiftHeld,
      ctx.altHeld
    );
    return CURSORS.lasso[op];
  }

  if (ctx.tool === "wand") {
    const op = resolveEffectiveSelectionOp(
      ctx.selectionMode,
      ctx.shiftHeld,
      ctx.altHeld
    );
    return CURSORS.wand[op];
  }

  if (ctx.tool === "clone" || ctx.tool === "heal") {
    return ctx.altHeld ? CURSORS.cloneTarget : CURSORS.brushDot;
  }

  if (supportsAltQuickEyedropper(ctx.tool) && ctx.altHeld) {
    return CURSORS.eyedropper;
  }

  if (
    ctx.tool === "brush" ||
    ctx.tool === "eraser" ||
    ctx.tool === "pencil" ||
    ctx.tool === "dodge" ||
    ctx.tool === "burn" ||
    ctx.tool === "smudge"
  ) {
    return CURSORS.brushDot;
  }

  if (ctx.tool === "eyedropper") return CURSORS.eyedropper;
  if (ctx.tool === "bucket") return CURSORS.bucket;
  if (ctx.tool === "gradient") return CURSORS.gradient;
  if (ctx.tool === "pen") return CURSORS.pen;
  if (ctx.tool === "shape") return CURSORS.selectCross.replace;
  if (ctx.tool === "text") return "text";

  return "crosshair";
}
