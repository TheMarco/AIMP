import {
  DirtyRect,
  DocumentSnapshot,
  LayerNode,
  PaintCoord,
  ShapeKind,
  readProjectionTile,
} from "../protocol";
import {
  ZoomToolMode,
  resolveCanvasCursor,
  resolveEffectiveSelectionOp,
  resolveEffectiveZoomMode,
  supportsAltQuickEyedropper,
} from "./cursors";

export type { ZoomToolMode };

export type SelectionMode = "replace" | "add" | "subtract" | "intersect";

export type ActiveTool =
  | "move"
  | "shape"
  | "rect-select"
  | "ellipse-select"
  | "lasso"
  | "poly-lasso"
  | "wand"
  | "crop"
  | "brush"
  | "eraser"
  | "pencil"
  | "clone"
  | "heal"
  | "dodge"
  | "burn"
  | "smudge"
  | "bucket"
  | "gradient"
  | "pen"
  | "eyedropper"
  | "text"
  | "hand"
  | "zoom";

export type MoveTargetMode =
  | "auto"
  | "active-layer"
  | "selection-pixels"
  | "selection-outline";

export interface CanvasLayerBox {
  id: string;
  name: string;
  kind: LayerNode["kind"];
  x: number;
  y: number;
  width: number;
  height: number;
  locked: boolean;
  visible: boolean;
}

export interface ShapeDraftConfig {
  kind: ShapeKind;
  fillEnabled: boolean;
  fillHex: string;
  strokeEnabled: boolean;
  strokeHex: string;
  strokeWidth: number;
  cornerRadius: number;
}

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ArtboardFrame {
  id: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export type InspectionBackdrop = "checker" | "white" | "black" | "garment";

export interface ViewportState {
  zoom: number;
  panX: number;
  panY: number;
  cursorDocX: number | null;
  cursorDocY: number | null;
}

export interface TileTelemetryUpdate {
  workerMs: number;
  hostMs: number;
  uploadMs: number;
  bytes: number;
  cachedTiles: number;
  totalTilesFetched: number;
  activeScale: number;
}

export interface CanvasCallbacks {
  onViewportChange: (vp: ViewportState) => void;
  onTileMetrics: (metrics: TileTelemetryUpdate) => void;
  onFrameInterval: (ms: number) => void;
  onInvalidated: (dirtyRects: number, invalidatedTiles: number) => void;
  onStrokeBegin: (coord: PaintCoord) => Promise<boolean>;
  onStrokeAppend: (points: PaintCoord[]) => Promise<void>;
  onStrokeCommit: (recordedPoints?: PaintCoord[]) => Promise<void>;
  onStrokeCancel: () => Promise<void>;
  onMoveCommit: (dx: number, dy: number) => Promise<void>;
  onDuplicateMoveCommit?: (dx: number, dy: number) => Promise<void>;
  onSelectLayerByHit?: (
    layerId: string,
    modifiers?: { shift?: boolean; toggle?: boolean }
  ) => void;
  onClearLayerSelection?: () => void;
  onDoubleClickLayer?: (layerId: string) => void;
  onResizeLayerCommit?: (
    layerId: string,
    scaleX: number,
    scaleY: number,
    dx: number,
    dy: number
  ) => Promise<void>;
  onRotateLayerCommit?: (layerId: string, angleDeg: number) => Promise<void>;
  onPickLayerAt?: (docX: number, docY: number) => Promise<string | null>;
  onLassoSelect?: (
    points: Array<{ x: number; y: number }>,
    mode?: SelectionMode
  ) => Promise<void>;
  onEllipseSelect?: (
    x: number,
    y: number,
    w: number,
    h: number,
    mode?: SelectionMode
  ) => Promise<void>;
  onBucketFill?: (x: number, y: number) => Promise<void>;
  onGradientCommit?: (
    startX: number,
    startY: number,
    endX: number,
    endY: number
  ) => Promise<void>;
  onMoveSelectionCommit?: (
    dx: number,
    dy: number,
    outlineOnly: boolean
  ) => Promise<void>;
  onShapeCommit?: (spec: {
    kind: ShapeKind;
    x: number;
    y: number;
    width: number;
    height: number;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  }) => Promise<void>;
  onContextMenu?: (info: {
    clientX: number;
    clientY: number;
    docX: number;
    docY: number;
    hitLayerId: string | null;
  }) => void;
  onRectSelect: (
    x: number,
    y: number,
    w: number,
    h: number,
    mode?: SelectionMode
  ) => Promise<void>;
  onWandSelect: (x: number, y: number, mode?: SelectionMode) => Promise<void>;
  onClearSelection?: () => Promise<void>;
  onPlaceText: (x: number, y: number) => Promise<void>;
  onSampleColor: (x: number, y: number) => Promise<void>;
  onCropRectChange: (rect: CropRect | null) => void;
  onSetCloneSource: (pt: { x: number; y: number }) => void;
  onAddPathPoint: (pt: { x: number; y: number }) => void;
  onDirectHandleMove?: (kind: "shadow" | "focus", docX: number, docY: number) => void;
  onOpenRadialPalette?: (clientX: number, clientY: number) => void;
}

interface CachedTile {
  key: string;
  incarnation: number;
  scale: number;
  tx: number;
  ty: number;
  width: number;
  height: number;
  texture: WebGLTexture;
  pixels?: Uint8Array;
  generation: number;
  dirty: boolean;
  lastUsed: number;
}

const TILE_SIZE = 256;
const MAX_CACHED_TILES = 160;
const MAX_IN_FLIGHT = 2;

const QUAD_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec2 a_pos;
uniform vec4 u_rect;
uniform vec2 u_viewport;
out vec2 v_uv;
void main() {
  vec2 px = u_rect.xy + a_pos * u_rect.zw;
  vec2 ndc = (px / u_viewport) * 2.0 - 1.0;
  ndc.y = -ndc.y;
  gl_Position = vec4(ndc, 0.0, 1.0);
  v_uv = a_pos;
}
`;

const CHECKER_FRAG = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform vec2 u_docSize;
uniform float u_zoom;
uniform int u_backdropMode;
uniform vec3 u_backdropColor;
out vec4 outColor;
void main() {
  if (u_backdropMode == 1) {
    outColor = vec4(u_backdropColor, 1.0);
    return;
  }
  vec2 screenPx = v_uv * u_docSize * u_zoom;
  vec2 cell = floor(screenPx / 10.0);
  float odd = mod(cell.x + cell.y, 2.0);
  vec3 c0 = vec3(0.26, 0.27, 0.29);
  vec3 c1 = vec3(0.35, 0.36, 0.39);
  outColor = vec4(mix(c0, c1, odd), 1.0);
}
`;

const TILE_FRAG = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_tex;
uniform int u_clipping;
uniform float u_exposureEv;
uniform int u_gamutWarn;
out vec4 outColor;

vec3 srgbToLinear(vec3 s) {
  return pow(max(s, vec3(0.0)), vec3(2.2));
}
vec3 linearToSrgb(vec3 l) {
  return pow(clamp(l, vec3(0.0), vec3(1.0)), vec3(1.0 / 2.2));
}

bool isOutOfCmykGamut(vec3 rgb) {
  float mx = max(rgb.r, max(rgb.g, rgb.b));
  float mn = min(rgb.r, min(rgb.g, rgb.b));
  float ch = mx - mn;
  if (ch < 0.42) return false;
  // CMYK inks struggle hardest with luminous greens, electric blues, cyans, and pure neon magentas.
  bool neonGreen = rgb.g > 0.72 && (rgb.g - max(rgb.r, rgb.b)) > 0.32;
  bool electricBlue = rgb.b > 0.76 && (rgb.b - max(rgb.r, rgb.g)) > 0.34;
  bool brightCyan = rgb.g > 0.75 && rgb.b > 0.75 && rgb.r < 0.25;
  bool neonMagenta = rgb.r > 0.78 && rgb.b > 0.68 && rgb.g < 0.22;
  bool hyperSat = ch > 0.78 && mx > 0.86;
  return neonGreen || electricBlue || brightCyan || neonMagenta || hyperSat;
}

void main() {
  vec4 c = texture(u_tex, v_uv);
  if (abs(u_exposureEv) > 0.001 && c.a > 0.001) {
    vec3 lin = srgbToLinear(c.rgb) * exp2(u_exposureEv);
    c.rgb = linearToSrgb(lin);
  }
  if (u_gamutWarn == 1 && c.a > 0.05 && isOutOfCmykGamut(c.rgb)) {
    vec2 cell = floor(gl_FragCoord.xy / 4.0);
    float stripe = mod(cell.x + cell.y, 2.0);
    vec3 warnCol = mix(vec3(0.54, 0.56, 0.60), vec3(0.95, 0.24, 0.62), stripe);
    c = vec4(mix(c.rgb, warnCol, 0.72), c.a);
  }
  if (u_clipping == 1 && c.a > 0.05) {
    float hi = max(c.r, max(c.g, c.b));
    float lo = min(c.r, min(c.g, c.b));
    if (hi >= 0.992) {
      c = vec4(mix(c.rgb, vec3(1.0, 0.22, 0.20), 0.78), c.a);
    } else if (lo <= 0.008) {
      c = vec4(mix(c.rgb, vec3(0.18, 0.48, 1.0), 0.78), c.a);
    }
  }
  outColor = c;
}
`;

function compileShader(
  gl: WebGL2RenderingContext,
  type: number,
  source: string
): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error("Failed to create WebGL shader");
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader) ?? "unknown shader error";
    gl.deleteShader(shader);
    throw new Error(`WebGL shader error: ${info}`);
  }
  return shader;
}

function linkProgram(
  gl: WebGL2RenderingContext,
  vertSrc: string,
  fragSrc: string
): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
  const prog = gl.createProgram();
  if (!prog) throw new Error("Failed to create WebGL program");
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const info = gl.getProgramInfoLog(prog) ?? "unknown link error";
    gl.deleteProgram(prog);
    throw new Error(`WebGL link error: ${info}`);
  }
  return prog;
}

function chooseScaleTier(zoom: number): number {
  if (zoom >= 0.65) return 1.0;
  if (zoom >= 0.35) return 0.5;
  if (zoom >= 0.18) return 0.25;
  if (zoom >= 0.09) return 0.125;
  return 0.0625;
}

export class TileCanvasController {
  private container: HTMLElement;
  private glCanvas: HTMLCanvasElement;
  private overlayCanvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private overlayCtx: CanvasRenderingContext2D;
  private callbacks: CanvasCallbacks;

  private checkerProg: WebGLProgram;
  private tileProg: WebGLProgram;
  private quadVao: WebGLVertexArrayObject;
  private quadVbo: WebGLBuffer;

  private doc: DocumentSnapshot | null = null;
  private activeLayerBounds: {
    x: number;
    y: number;
    width: number;
    height: number;
  } | null = null;
  private activeLayerId: string | null = null;
  private activeLayerResizable = false;
  private layerBoxes: CanvasLayerBox[] = [];
  private hoveredLayer: CanvasLayerBox | null = null;
  private moveTargetMode: MoveTargetMode = "auto";
  private agentMode = false;

  private shapeConfig: ShapeDraftConfig = {
    kind: "rounded-rect",
    fillEnabled: true,
    fillHex: "#5ea3ff",
    strokeEnabled: false,
    strokeHex: "#ffffff",
    strokeWidth: 4,
    cornerRadius: 18,
  };
  private isDrawingShape = false;
  private shapePointerId: number | null = null;
  private shapeStartDocX = 0;
  private shapeStartDocY = 0;
  private shapeCurDocX = 0;
  private shapeCurDocY = 0;
  private shapeConstrained = false;

  private isResizingLayer = false;
  private resizePointerId: number | null = null;
  private resizeHandle: "nw" | "ne" | "sw" | "se" | "n" | "s" | "e" | "w" | null = null;
  private resizeOriginBounds: { x: number; y: number; width: number; height: number } | null = null;
  private resizePreviewBounds: { x: number; y: number; width: number; height: number } | null = null;
  private resizeStartDocX = 0;
  private resizeStartDocY = 0;

  private isRotatingLayer = false;
  private rotatePointerId: number | null = null;
  private rotateStartAngle = 0;
  private rotateDeltaDeg = 0;
  private hoveredRotateCorner = false;
  private moveDownModifiers: { shift?: boolean; toggle?: boolean } = {};

  private isLassoSelecting = false;
  private lassoPointerId: number | null = null;
  private lassoPoints: Array<{ x: number; y: number }> = [];
  private polyLassoPoints: Array<{ x: number; y: number }> = [];
  private polyLassoCursor: { x: number; y: number } | null = null;
  private selectionMode: SelectionMode = "replace";
  private activeSelectionOp: SelectionMode = "replace";
  private isEllipseSelect = false;
  private isDraggingGradient = false;
  private gradientPointerId: number | null = null;
  private gradientStart: { x: number; y: number } | null = null;
  private gradientEnd: { x: number; y: number } | null = null;
  private showRulers = false;
  private showClippingOverlay = false;
  private hdrExposureEv = 0;
  private showGamutWarning = false;
  private snapBadges: Array<{ x1: number; y1: number; x2: number; y2: number; px: number }> = [];
  private viewRotationDeg = 0;
  private viewMirroredX = false;
  private stabilizer = 0;
  private stabX = 0;
  private stabY = 0;
  private pressureCurve: "soft" | "linear" | "firm" = "linear";
  private symmetryMode: "off" | "vertical" | "horizontal" | "quad" | "radial-6" | "radial-8" | "radial-12" = "off";
  private wrapAroundMode = false;
  private recordedStrokePoints: PaintCoord[] = [];
  private artboards: ArtboardFrame[] = [];
  private altMeasureHeld = false;
  private shiftHeld = false;
  private zoomMode: ZoomToolMode = "in";
  private isZoomPressing = false;
  private zoomPointerId: number | null = null;
  private zoomStartClientX = 0;
  private zoomAnchorCssX = 0;
  private zoomAnchorCssY = 0;
  private zoomStartScale = 1.0;
  private zoomStartDocX = 0;
  private zoomStartDocY = 0;
  private zoomScrubbed = false;
  private zoomDownAlt = false;
  private moveDuplicateMode = false;
  private lastHoverSplitDivider = false;
  private lastHoverSelectionInterior = false;
  private lastHoverMoveLayer: boolean | undefined = undefined;
  private lastHoverTransformHandle: "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | null = null;
  private lastHoverCropHandle: "move" | "nw" | "ne" | "sw" | "se" | "n" | "s" | "e" | "w" | null = null;
  private directHandle: {
    kind: "shadow" | "focus";
    originX: number;
    originY: number;
    x: number;
    y: number;
    label: string;
  } | null = null;
  private draggingDirectHandle = false;
  private directHandlePointerId: number | null = null;
  private guides: Array<{ id: string; axis: "h" | "v"; pos: number }> = [];
  private draggingGuideId: string | null = null;
  private draggingGuideAxis: "h" | "v" | null = null;
  private guidePointerId: number | null = null;

  private splitCompareActive = false;
  private splitRatio = 0.5;
  private isDraggingSplit = false;
  private splitPointerId: number | null = null;
  private beforeTiles = new Map<string, CachedTile>();

  private isMovingSelection = false;
  private moveSelectionOutlineOnly = false;
  private moveSelectionPointerId: number | null = null;
  private moveSelectionStartDocX = 0;
  private moveSelectionStartDocY = 0;
  private moveSelectionDeltaX = 0;
  private moveSelectionDeltaY = 0;

  private tool: ActiveTool = "move";
  private backdrop: InspectionBackdrop = "checker";
  private garmentHex = "#2d4a3e";
  private brushSize = 24;
  private spaceHeld = false;
  private selectionRect: { x: number; y: number; width: number; height: number } | null = null;
  private selectionShape:
    | { kind: "rect" }
    | { kind: "ellipse"; x: number; y: number; width: number; height: number }
    | { kind: "polygon"; points: Array<{ x: number; y: number }> }
    | null = null;
  private antsOffset = 0;
  private antsTimer: number | null = null;
  private isRectSelecting = false;
  private rectSelectPointerId: number | null = null;
  private rectStartDocX = 0;
  private rectStartDocY = 0;
  private rectCurDocX = 0;
  private rectCurDocY = 0;

  private isCropping = false;
  private cropPointerId: number | null = null;
  private cropStartDocX = 0;
  private cropStartDocY = 0;
  private cropMode: "create" | "move" | "nw" | "ne" | "sw" | "se" | "n" | "s" | "e" | "w" = "create";
  private cropOriginRect: CropRect | null = null;
  private cropAspect: number | null = null;
  private cropRect: CropRect | null = null;
  private snapGuideX: number | null = null;
  private snapGuideY: number | null = null;
  private cloneSource: { x: number; y: number } | null = null;
  private draftPathPoints: Array<{ x: number; y: number }> = [];

  private zoom = 1.0;
  private panX = 0;
  private panY = 0;
  private dpr = window.devicePixelRatio || 1;
  private cssWidth = 800;
  private cssHeight = 600;
  private cursorDocX: number | null = null;
  private cursorDocY: number | null = null;

  private tiles = new Map<string, CachedTile>();
  private inFlight = new Set<string>();
  private pendingQueue: Array<{
    key: string;
    incarnation: number;
    scale: number;
    tx: number;
    ty: number;
    generation: number;
    distSq: number;
  }> = [];
  private docGeneration = 0;
  private staleInFlightKeys = new Set<string>();
  private totalTilesFetched = 0;
  private lruTick = 0;

  private isPanning = false;
  private panPointerId: number | null = null;
  private panStartX = 0;
  private panStartY = 0;
  private panOriginX = 0;
  private panOriginY = 0;

  private isMoving = false;
  private movePointerId: number | null = null;
  private moveStartDocX = 0;
  private moveStartDocY = 0;
  private moveDeltaX = 0;
  private moveDeltaY = 0;

  private isPainting = false;
  private paintStarting = false;
  private paintBeginPromise: Promise<boolean> | null = null;
  private paintFlushPromise: Promise<void> | null = null;
  private paintPointerId: number | null = null;
  private pendingPaintPoints: PaintCoord[] = [];
  private provisionalStroke: Array<{ x: number; y: number }> = [];

  private rafId: number | null = null;
  private lastRenderTs = 0;
  private needsDraw = true;
  private destroyed = false;
  private resizeObserver: ResizeObserver;

  constructor(
    container: HTMLElement,
    glCanvas: HTMLCanvasElement,
    overlayCanvas: HTMLCanvasElement,
    callbacks: CanvasCallbacks
  ) {
    this.container = container;
    this.glCanvas = glCanvas;
    this.overlayCanvas = overlayCanvas;
    this.callbacks = callbacks;

    const gl = glCanvas.getContext("webgl2", {
      alpha: false,
      antialias: false,
      desynchronized: true,
      premultipliedAlpha: false,
      preserveDrawingBuffer: false,
    });
    if (!gl) {
      throw new Error("WebGL2 is unavailable in this WebView");
    }
    this.gl = gl;

    const ctx2d = overlayCanvas.getContext("2d");
    if (!ctx2d) {
      throw new Error("2D overlay canvas unavailable");
    }
    this.overlayCtx = ctx2d;

    this.checkerProg = linkProgram(gl, QUAD_VERT, CHECKER_FRAG);
    this.tileProg = linkProgram(gl, QUAD_VERT, TILE_FRAG);

    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    if (!vao || !vbo) throw new Error("Failed to allocate WebGL quad");
    this.quadVao = vao;
    this.quadVbo = vbo;

    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1]),
      gl.STATIC_DRAW
    );
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    this.bindEvents();
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);
    this.handleResize();
    this.scheduleDraw();
  }

  private bindEvents(): void {
    this.glCanvas.addEventListener("pointerdown", this.onPointerDown);
    this.glCanvas.addEventListener("pointermove", this.onPointerMove);
    this.glCanvas.addEventListener("pointerup", this.onPointerUp);
    this.glCanvas.addEventListener("pointercancel", this.onPointerCancel);
    this.glCanvas.addEventListener("lostpointercapture", this.onLostPointerCapture);
    this.glCanvas.addEventListener("pointerleave", this.onPointerLeave);
    this.glCanvas.addEventListener("wheel", this.onWheel, { passive: false });
    this.glCanvas.addEventListener("dblclick", this.onDoubleClick);
    this.glCanvas.addEventListener("contextmenu", this.onContextMenu);
  }

  public destroy(): void {
    this.destroyed = true;
    if (this.antsTimer !== null) {
      window.clearInterval(this.antsTimer);
      this.antsTimer = null;
    }
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.resizeObserver.disconnect();
    this.glCanvas.removeEventListener("pointerdown", this.onPointerDown);
    this.glCanvas.removeEventListener("pointermove", this.onPointerMove);
    this.glCanvas.removeEventListener("pointerup", this.onPointerUp);
    this.glCanvas.removeEventListener("pointercancel", this.onPointerCancel);
    this.glCanvas.removeEventListener(
      "lostpointercapture",
      this.onLostPointerCapture
    );
    this.glCanvas.removeEventListener("pointerleave", this.onPointerLeave);
    this.glCanvas.removeEventListener("wheel", this.onWheel);
    this.glCanvas.removeEventListener("dblclick", this.onDoubleClick);
    this.glCanvas.removeEventListener("contextmenu", this.onContextMenu);
    this.clearAllTiles();
    this.gl.deleteBuffer(this.quadVbo);
    this.gl.deleteVertexArray(this.quadVao);
    this.gl.deleteProgram(this.checkerProg);
    this.gl.deleteProgram(this.tileProg);
  }

  public setTool(tool: ActiveTool): void {
    this.tool = tool;
    this.lastHoverSplitDivider = false;
    this.lastHoverSelectionInterior = false;
    this.lastHoverMoveLayer = undefined;
    this.lastHoverTransformHandle = null;
    this.lastHoverCropHandle = null;
    this.hoveredRotateCorner = false;
    this.updateCursorStyle();
    this.scheduleDraw();
  }

  public setBackdrop(mode: InspectionBackdrop, garmentHex?: string): void {
    this.backdrop = mode;
    if (garmentHex) this.garmentHex = garmentHex;
    this.scheduleDraw();
  }

  public setSelectionRect(
    rect: { x: number; y: number; width: number; height: number } | null
  ): void {
    this.selectionRect = rect;
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      this.selectionShape = null;
    } else if (this.selectionShape?.kind === "ellipse") {
      const sh = this.selectionShape;
      if (
        Math.abs(sh.x - rect.x) > 4 ||
        Math.abs(sh.y - rect.y) > 4 ||
        Math.abs(sh.width - rect.width) > 4 ||
        Math.abs(sh.height - rect.height) > 4
      ) {
        this.selectionShape = { kind: "rect" };
      }
    } else if (this.selectionShape?.kind === "polygon") {
      const pts = this.selectionShape.points;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const p of pts) {
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
      }
      if (
        Math.abs(minX - rect.x) > 6 ||
        Math.abs(minY - rect.y) > 6 ||
        Math.abs(maxX - minX - rect.width) > 6 ||
        Math.abs(maxY - minY - rect.height) > 6
      ) {
        this.selectionShape = { kind: "rect" };
      }
    } else {
      this.selectionShape = { kind: "rect" };
    }
    this.syncAntsTimer();
    this.scheduleDraw();
  }

  private syncAntsTimer(): void {
    const hasActiveSel =
      Boolean(this.selectionRect && this.selectionRect.width > 0 && this.selectionRect.height > 0);
    const hasDraftSel =
      this.isRectSelecting || this.isLassoSelecting || this.polyLassoPoints.length > 0;
    const needsAnts = !this.destroyed && !this.agentMode && (hasActiveSel || hasDraftSel);
    if (needsAnts && this.antsTimer === null) {
      this.antsTimer = window.setInterval(() => {
        if (this.destroyed || this.agentMode) return;
        this.antsOffset = (this.antsOffset + 1) % 8;
        this.scheduleDraw();
      }, 75);
    } else if (!needsAnts && this.antsTimer !== null) {
      window.clearInterval(this.antsTimer);
      this.antsTimer = null;
    }
  }

  private clearActiveSelection(): void {
    if (!this.selectionRect) return;
    this.selectionRect = null;
    this.selectionShape = null;
    this.syncAntsTimer();
    this.scheduleDraw();
    void this.callbacks.onClearSelection?.();
  }

  public setBrushSize(size: number): void {
    this.brushSize = size;
    this.scheduleDraw();
  }

  public setSpaceHeld(held: boolean): void {
    if (this.spaceHeld === held) return;
    this.spaceHeld = held;
    this.updateCursorStyle();
  }

  public requestRedraw(): void {
    this.scheduleDraw();
  }

  public setActiveLayerBounds(
    bounds: { x: number; y: number; width: number; height: number } | null
  ): void {
    this.activeLayerBounds = bounds;
    this.scheduleDraw();
  }

  public setActiveLayerMeta(
    id: string | null,
    bounds: { x: number; y: number; width: number; height: number } | null,
    resizable: boolean
  ): void {
    this.activeLayerId = id;
    this.activeLayerBounds = bounds;
    this.activeLayerResizable = resizable;
    this.scheduleDraw();
  }

  public setLayerBoxes(boxes: CanvasLayerBox[]): void {
    this.layerBoxes = boxes;
    if (this.hoveredLayer) {
      this.hoveredLayer = boxes.find((b) => b.id === this.hoveredLayer?.id) ?? null;
    }
    this.scheduleDraw();
  }

  public setMoveTargetMode(mode: MoveTargetMode): void {
    this.moveTargetMode = mode;
    this.scheduleDraw();
  }

  public setSelectionMode(mode: SelectionMode): void {
    this.selectionMode = mode;
    this.updateCursorStyle();
  }

  public setZoomMode(mode: ZoomToolMode): void {
    if (this.zoomMode === mode) return;
    this.zoomMode = mode;
    this.updateCursorStyle();
  }

  public setShowRulers(show: boolean): void {
    this.showRulers = show;
    this.scheduleDraw();
  }

  public setShowClippingOverlay(show: boolean): void {
    this.showClippingOverlay = show;
    this.scheduleDraw();
  }

  public setHdrExposureEv(ev: number): void {
    const clamped = Math.max(-4, Math.min(4, Number.isFinite(ev) ? ev : 0));
    if (Math.abs(this.hdrExposureEv - clamped) < 0.0001) return;
    this.hdrExposureEv = clamped;
    this.scheduleDraw();
  }

  public setGamutWarning(show: boolean): void {
    if (this.showGamutWarning === show) return;
    this.showGamutWarning = show;
    this.scheduleDraw();
  }

  public setViewTransform(rotationDeg: number, mirroredX: boolean): void {
    this.viewRotationDeg = ((rotationDeg % 360) + 540) % 360 - 180;
    this.viewMirroredX = mirroredX;
    const xform =
      this.viewRotationDeg === 0 && !this.viewMirroredX
        ? ""
        : `${this.viewMirroredX ? "scaleX(-1) " : ""}rotate(${this.viewRotationDeg}deg)`;
    this.glCanvas.style.transformOrigin = "center center";
    this.overlayCanvas.style.transformOrigin = "center center";
    this.glCanvas.style.transform = xform;
    this.overlayCanvas.style.transform = xform;
    this.scheduleDraw();
  }

  public setPaintingEngine(opts: {
    stabilizer?: number;
    pressureCurve?: "soft" | "linear" | "firm";
    symmetryMode?: "off" | "vertical" | "horizontal" | "quad" | "radial-6" | "radial-8" | "radial-12";
    wrapAroundMode?: boolean;
  }): void {
    if (opts.stabilizer !== undefined) this.stabilizer = Math.max(0, Math.min(0.92, opts.stabilizer));
    if (opts.pressureCurve !== undefined) this.pressureCurve = opts.pressureCurve;
    if (opts.symmetryMode !== undefined) this.symmetryMode = opts.symmetryMode;
    if (opts.wrapAroundMode !== undefined) this.wrapAroundMode = opts.wrapAroundMode;
    this.scheduleDraw();
  }

  public setArtboards(frames: ArtboardFrame[]): void {
    this.artboards = frames;
    this.scheduleDraw();
  }

  public setAgentMode(enabled: boolean): void {
    this.agentMode = enabled;
    this.syncAntsTimer();
    this.scheduleDraw();
  }

  public setAltMeasureHeld(held: boolean): void {
    if (this.altMeasureHeld === held) return;
    this.altMeasureHeld = held;
    this.updateCursorStyle();
    this.scheduleDraw();
  }

  public setShiftHeld(held: boolean): void {
    if (this.shiftHeld === held) return;
    this.shiftHeld = held;
    if (this.isDrawingShape) {
      this.shapeConstrained = held;
    }
    this.updateCursorStyle();
    this.scheduleDraw();
  }

  public setDirectHandle(
    handle: {
      kind: "shadow" | "focus";
      originX: number;
      originY: number;
      x: number;
      y: number;
      label: string;
    } | null
  ): void {
    this.directHandle = handle;
    this.scheduleDraw();
  }

  public addGuide(axis: "h" | "v", pos: number): void {
    this.guides.push({
      id: `g-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      axis,
      pos: Math.round(pos),
    });
    this.scheduleDraw();
  }

  public clearGuides(): void {
    this.guides = [];
    this.scheduleDraw();
  }

  public hasDraftPolyLasso(): boolean {
    return this.polyLassoPoints.length > 0;
  }

  public commitPolyLasso(): boolean {
    if (this.polyLassoPoints.length < 3) {
      this.polyLassoPoints = [];
      this.polyLassoCursor = null;
      this.syncAntsTimer();
      this.scheduleDraw();
      return false;
    }
    const pts = this.polyLassoPoints.map((p) => ({
      x: Math.round(p.x),
      y: Math.round(p.y),
    }));
    const mode = this.activeSelectionOp;
    this.polyLassoPoints = [];
    this.polyLassoCursor = null;
    this.selectionShape = mode === "replace" ? { kind: "polygon", points: pts } : { kind: "rect" };
    this.syncAntsTimer();
    this.scheduleDraw();
    void this.callbacks.onLassoSelect?.(pts, mode);
    return true;
  }

  public popPolyLassoPoint(): boolean {
    if (this.polyLassoPoints.length === 0) return false;
    this.polyLassoPoints.pop();
    this.scheduleDraw();
    return true;
  }

  private resolveSelectionOp(ev: PointerEvent): SelectionMode {
    return resolveEffectiveSelectionOp(this.selectionMode, ev.shiftKey, ev.altKey);
  }

  public setShapeConfig(cfg: ShapeDraftConfig): void {
    this.shapeConfig = cfg;
    this.scheduleDraw();
  }

  public docToScreenRect(rect: {
    x: number;
    y: number;
    width: number;
    height: number;
  }): { left: number; top: number; width: number; height: number } {
    return {
      left: this.panX + rect.x * this.zoom,
      top: this.panY + rect.y * this.zoom,
      width: rect.width * this.zoom,
      height: rect.height * this.zoom,
    };
  }

  public captureBeforeSnapshot(): void {
    this.clearBeforeTiles();
    const gl = this.gl;
    for (const [key, tile] of this.tiles.entries()) {
      if (!tile.pixels) continue;
      const tex = gl.createTexture();
      if (!tex) continue;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA,
        tile.width,
        tile.height,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        tile.pixels
      );
      gl.bindTexture(gl.TEXTURE_2D, null);
      this.beforeTiles.set(key, {
        ...tile,
        texture: tex,
        pixels: undefined,
      });
    }
    this.scheduleDraw();
  }

  public setSplitCompare(active: boolean): void {
    if (this.splitCompareActive === active) return;
    this.splitCompareActive = active;
    if (active) {
      this.splitRatio = 0.5;
      if (this.beforeTiles.size === 0) {
        this.captureBeforeSnapshot();
      }
    }
    this.scheduleDraw();
  }

  private clearBeforeTiles(): void {
    for (const entry of this.beforeTiles.values()) {
      this.gl.deleteTexture(entry.texture);
    }
    this.beforeTiles.clear();
  }

  public cancelActiveGesture(): boolean {
    let canceled = false;
    if (this.isRotatingLayer) {
      this.isRotatingLayer = false;
      this.rotatePointerId = null;
      this.rotateDeltaDeg = 0;
      canceled = true;
    }
    if (this.isLassoSelecting) {
      this.isLassoSelecting = false;
      this.lassoPointerId = null;
      this.lassoPoints = [];
      canceled = true;
    }
    if (this.polyLassoPoints.length > 0) {
      this.polyLassoPoints = [];
      this.polyLassoCursor = null;
      canceled = true;
    }
    if (this.isDraggingGradient) {
      this.isDraggingGradient = false;
      this.gradientPointerId = null;
      this.gradientStart = null;
      this.gradientEnd = null;
      canceled = true;
    }
    if (this.isDraggingSplit) {
      this.isDraggingSplit = false;
      this.splitPointerId = null;
      canceled = true;
    }
    if (this.isResizingLayer) {
      this.isResizingLayer = false;
      this.resizePointerId = null;
      this.resizeHandle = null;
      this.resizeOriginBounds = null;
      this.resizePreviewBounds = null;
      canceled = true;
    }
    if (this.isMovingSelection) {
      this.isMovingSelection = false;
      this.moveSelectionPointerId = null;
      this.moveSelectionDeltaX = 0;
      this.moveSelectionDeltaY = 0;
      canceled = true;
    }
    if (this.isDrawingShape) {
      this.isDrawingShape = false;
      this.shapePointerId = null;
      canceled = true;
    }
    if (this.isZoomPressing) {
      this.isZoomPressing = false;
      this.zoomPointerId = null;
      this.zoomScrubbed = false;
      canceled = true;
    }
    if (this.isMoving) {
      this.isMoving = false;
      this.moveDuplicateMode = false;
      this.movePointerId = null;
      this.moveDeltaX = 0;
      this.moveDeltaY = 0;
      this.snapGuideX = null;
      this.snapGuideY = null;
      this.snapBadges = [];
      canceled = true;
    }
    if (canceled) {
      this.syncAntsTimer();
      this.updateCursorStyle();
      this.scheduleDraw();
    }
    return canceled;
  }

  private pointInSelection(docX: number, docY: number): boolean {
    if (!this.selectionRect || this.selectionRect.width <= 0 || this.selectionRect.height <= 0) {
      return false;
    }
    if (this.selectionShape?.kind === "ellipse") {
      const sh = this.selectionShape;
      const rx = Math.max(0.5, sh.width * 0.5);
      const ry = Math.max(0.5, sh.height * 0.5);
      const cx = sh.x + rx;
      const cy = sh.y + ry;
      const nx = (docX - cx) / rx;
      const ny = (docY - cy) / ry;
      return nx * nx + ny * ny <= 1.0;
    }
    return (
      docX >= this.selectionRect.x &&
      docX <= this.selectionRect.x + this.selectionRect.width &&
      docY >= this.selectionRect.y &&
      docY <= this.selectionRect.y + this.selectionRect.height
    );
  }

  private hitTestLayerAt(docX: number, docY: number): CanvasLayerBox | null {
    // Top-to-bottom visual stack; text layers always hit across their full bounding box
    // so clicking between letters never accidentally grabs the photo underneath.
    for (const box of this.layerBoxes) {
      if (!box.visible || box.kind === "group") continue;
      if (
        docX >= box.x &&
        docX <= box.x + box.width &&
        docY >= box.y &&
        docY <= box.y + box.height
      ) {
        return box;
      }
    }
    return null;
  }

  private hitTestRotateCorner(clientX: number, clientY: number): boolean {
    if (!this.activeLayerBounds || !this.activeLayerResizable || this.tool !== "move") {
      return false;
    }
    const rect = this.glCanvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const bx = this.panX + this.activeLayerBounds.x * this.zoom;
    const by = this.panY + this.activeLayerBounds.y * this.zoom;
    const bw = this.activeLayerBounds.width * this.zoom;
    const bh = this.activeLayerBounds.height * this.zoom;
    const corners: Array<[number, number]> = [
      [bx, by],
      [bx + bw, by],
      [bx, by + bh],
      [bx + bw, by + bh],
    ];
    for (const [cx, cy] of corners) {
      const d = Math.hypot(sx - cx, sy - cy);
      if (d > 9 && d <= 24) {
        const outside = sx < bx || sx > bx + bw || sy < by || sy > by + bh;
        if (outside) return true;
      }
    }
    return false;
  }

  private hitTestSplitDivider(clientX: number): boolean {
    if (!this.splitCompareActive) return false;
    const rect = this.glCanvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const splitX = this.splitRatio * this.cssWidth;
    return Math.abs(sx - splitX) <= 14;
  }

  private hitTestTransformHandle(
    clientX: number,
    clientY: number
  ): "nw" | "ne" | "sw" | "se" | "n" | "s" | "e" | "w" | null {
    if (!this.activeLayerBounds || !this.activeLayerResizable || this.tool !== "move") {
      return null;
    }
    const rect = this.glCanvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const bx = this.panX + this.activeLayerBounds.x * this.zoom;
    const by = this.panY + this.activeLayerBounds.y * this.zoom;
    const bw = this.activeLayerBounds.width * this.zoom;
    const bh = this.activeLayerBounds.height * this.zoom;
    const tol = 9;
    const midX = bx + bw * 0.5;
    const midY = by + bh * 0.5;

    if (Math.hypot(sx - bx, sy - by) <= tol) return "nw";
    if (Math.hypot(sx - (bx + bw), sy - by) <= tol) return "ne";
    if (Math.hypot(sx - bx, sy - (by + bh)) <= tol) return "sw";
    if (Math.hypot(sx - (bx + bw), sy - (by + bh)) <= tol) return "se";
    if (bw > 28 && Math.hypot(sx - midX, sy - by) <= tol) return "n";
    if (bw > 28 && Math.hypot(sx - midX, sy - (by + bh)) <= tol) return "s";
    if (bh > 28 && Math.hypot(sx - bx, sy - midY) <= tol) return "w";
    if (bh > 28 && Math.hypot(sx - (bx + bw), sy - midY) <= tol) return "e";
    return null;
  }

  public setCropRect(rect: CropRect | null): void {
    this.cropRect = rect;
    this.scheduleDraw();
  }

  public setCloneSource(pt: { x: number; y: number } | null): void {
    this.cloneSource = pt;
    this.scheduleDraw();
  }

  public setCropAspect(ratio: number | null): void {
    this.cropAspect = ratio;
  }

  private hitTestCropHandle(
    clientX: number,
    clientY: number
  ): "move" | "nw" | "ne" | "sw" | "se" | "n" | "s" | "e" | "w" | null {
    if (!this.cropRect) return null;
    const rect = this.glCanvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const cx = this.panX + this.cropRect.x * this.zoom;
    const cy = this.panY + this.cropRect.y * this.zoom;
    const cw = this.cropRect.width * this.zoom;
    const ch = this.cropRect.height * this.zoom;
    const tol = 12;

    const nearL = Math.abs(sx - cx) <= tol;
    const nearR = Math.abs(sx - (cx + cw)) <= tol;
    const nearT = Math.abs(sy - cy) <= tol;
    const nearB = Math.abs(sy - (cy + ch)) <= tol;
    const inX = sx >= cx - tol && sx <= cx + cw + tol;
    const inY = sy >= cy - tol && sy <= cy + ch + tol;

    if (nearL && nearT) return "nw";
    if (nearR && nearT) return "ne";
    if (nearL && nearB) return "sw";
    if (nearR && nearB) return "se";
    if (nearT && inX) return "n";
    if (nearB && inX) return "s";
    if (nearL && inY) return "w";
    if (nearR && inY) return "e";
    if (sx > cx && sx < cx + cw && sy > cy && sy < cy + ch) return "move";
    return null;
  }

  public setDraftPathPoints(pts: Array<{ x: number; y: number }>): void {
    this.draftPathPoints = pts;
    this.scheduleDraw();
  }

  public setDocument(doc: DocumentSnapshot | null, fitToView: boolean): void {
    const prevInc = this.doc?.incarnation ?? null;
    const prevDoc = this.doc?.document ?? null;
    const prevW = this.doc?.width ?? null;
    const prevH = this.doc?.height ?? null;
    const changedDoc =
      !doc || doc.document !== prevDoc || doc.incarnation !== prevInc;
    const changedSize =
      !changedDoc && !!doc && (doc.width !== prevW || doc.height !== prevH);

    this.doc = doc;
    if (changedDoc || changedSize) {
      this.clearAllTiles();
      this.docGeneration += 1;
      if (changedDoc) {
        this.provisionalStroke = [];
        if (doc && fitToView) {
          this.fitToViewport();
        } else {
          this.emitViewport();
        }
      }
      this.requestVisibleTiles();
      this.scheduleDraw();
    }
  }

  public invalidateDirtyRegions(regions: DirtyRect[]): void {
    if (!this.doc) return;
    this.docGeneration += 1;

    if (!regions || regions.length === 0) {
      let count = 0;
      for (const tile of this.tiles.values()) {
        if (tile.incarnation === this.doc.incarnation) {
          tile.dirty = true;
          count += 1;
        }
      }
      for (const key of this.inFlight) {
        this.staleInFlightKeys.add(key);
      }
      this.callbacks.onInvalidated(0, count);
      this.requestVisibleTiles();
      this.scheduleDraw();
      return;
    }

    const tileIntersectsRegions = (scale: number, tx: number, ty: number): boolean => {
      const tileDocX0 = (tx * TILE_SIZE) / scale;
      const tileDocY0 = (ty * TILE_SIZE) / scale;
      const tileDocX1 = ((tx + 1) * TILE_SIZE) / scale;
      const tileDocY1 = ((ty + 1) * TILE_SIZE) / scale;
      for (const r of regions) {
        if (
          r.x < tileDocX1 &&
          r.x + r.width > tileDocX0 &&
          r.y < tileDocY1 &&
          r.y + r.height > tileDocY0
        ) {
          return true;
        }
      }
      return false;
    };

    let invalidated = 0;
    for (const tile of this.tiles.values()) {
      if (tile.incarnation !== this.doc.incarnation) continue;
      if (tileIntersectsRegions(tile.scale, tile.tx, tile.ty)) {
        tile.dirty = true;
        invalidated += 1;
      }
    }
    for (const key of this.inFlight) {
      const parts = key.split(":");
      if (parts.length === 4 && Number(parts[0]) === this.doc.incarnation) {
        const sc = Number(parts[1]);
        const tx = Number(parts[2]);
        const ty = Number(parts[3]);
        if (Number.isFinite(sc) && Number.isFinite(tx) && Number.isFinite(ty) && tileIntersectsRegions(sc, tx, ty)) {
          this.staleInFlightKeys.add(key);
        }
      }
    }

    this.callbacks.onInvalidated(regions.length, invalidated);
    this.requestVisibleTiles();
    this.scheduleDraw();
  }

  public invalidateAll(): void {
    this.invalidateDirtyRegions([]);
  }

  private viewportInsets = { left: 78, right: 344, top: 68, bottom: 74 };

  public setViewportInsets(insets: { left: number; right: number; top: number; bottom: number }): void {
    this.viewportInsets = insets;
  }

  public fitToViewport(): void {
    if (!this.doc) return;
    const { left, right, top, bottom } = this.viewportInsets;
    const pad = 20;
    const availW = Math.max(120, this.cssWidth - left - right - pad * 2);
    const availH = Math.max(120, this.cssHeight - top - bottom - pad * 2);
    const scale = Math.min(availW / this.doc.width, availH / this.doc.height, 1.0);
    this.zoom = Math.max(0.05, Math.min(scale, 8.0));
    this.panX = left + pad + (availW - this.doc.width * this.zoom) * 0.5;
    this.panY = top + pad + (availH - this.doc.height * this.zoom) * 0.5;
    this.emitViewport();
    this.requestVisibleTiles();
    this.scheduleDraw();
  }

  public setActualPixels(): void {
    if (!this.doc) return;
    const { left, right, top, bottom } = this.viewportInsets;
    const availW = Math.max(120, this.cssWidth - left - right);
    const availH = Math.max(120, this.cssHeight - top - bottom);
    this.zoom = 1.0;
    this.panX = left + (availW - this.doc.width) * 0.5;
    this.panY = top + (availH - this.doc.height) * 0.5;
    this.emitViewport();
    this.requestVisibleTiles();
    this.scheduleDraw();
  }

  public zoomByFactor(factor: number, anchorCssX?: number, anchorCssY?: number): void {
    const cx = anchorCssX ?? this.cssWidth * 0.5;
    const cy = anchorCssY ?? this.cssHeight * 0.5;
    const docX = (cx - this.panX) / this.zoom;
    const docY = (cy - this.panY) / this.zoom;
    const nextZoom = Math.max(0.05, Math.min(16.0, this.zoom * factor));
    this.zoom = nextZoom;
    this.panX = cx - docX * nextZoom;
    this.panY = cy - docY * nextZoom;
    this.emitViewport();
    this.requestVisibleTiles();
    this.scheduleDraw();
  }

  public async cancelActiveStroke(): Promise<boolean> {
    if (!this.isPainting && !this.paintStarting) return false;
    this.isPainting = false;
    this.paintStarting = false;
    this.pendingPaintPoints = [];
    this.provisionalStroke = [];
    if (this.paintPointerId !== null) {
      try {
        this.glCanvas.releasePointerCapture(this.paintPointerId);
      } catch {
        // capture already released
      }
      this.paintPointerId = null;
    }
    await this.callbacks.onStrokeCancel();
    this.scheduleDraw();
    return true;
  }

  private handleResize(): void {
    const rect = this.container.getBoundingClientRect();
    this.cssWidth = Math.max(1, Math.floor(rect.width));
    this.cssHeight = Math.max(1, Math.floor(rect.height));
    this.dpr = window.devicePixelRatio || 1;

    const physW = Math.max(1, Math.round(this.cssWidth * this.dpr));
    const physH = Math.max(1, Math.round(this.cssHeight * this.dpr));

    if (this.glCanvas.width !== physW || this.glCanvas.height !== physH) {
      this.glCanvas.width = physW;
      this.glCanvas.height = physH;
    }
    if (
      this.overlayCanvas.width !== physW ||
      this.overlayCanvas.height !== physH
    ) {
      this.overlayCanvas.width = physW;
      this.overlayCanvas.height = physH;
    }
    this.requestVisibleTiles();
    this.scheduleDraw();
  }

  private updateCursorStyle(): void {
    this.glCanvas.style.cursor = resolveCanvasCursor({
      tool: this.tool,
      spaceHeld: this.spaceHeld,
      isPanning: this.isPanning,
      altHeld: this.altMeasureHeld,
      shiftHeld: this.shiftHeld,
      zoomMode: this.zoomMode,
      selectionMode: this.selectionMode,
      overSplitDivider: this.lastHoverSplitDivider,
      overSelectionInterior: this.lastHoverSelectionInterior,
      overMoveLayer: this.lastHoverMoveLayer,
      overTransformHandle: this.lastHoverTransformHandle,
      overRotateCorner: this.hoveredRotateCorner,
      overCropHandle: this.lastHoverCropHandle,
      isScrubbingZoom: this.isZoomPressing && this.zoomScrubbed,
    });
  }

  private screenToDoc(clientX: number, clientY: number): { x: number; y: number } {
    if (this.viewRotationDeg === 0 && !this.viewMirroredX) {
      const rect = this.glCanvas.getBoundingClientRect();
      const cssX = clientX - rect.left;
      const cssY = clientY - rect.top;
      return {
        x: (cssX - this.panX) / this.zoom,
        y: (cssY - this.panY) / this.zoom,
      };
    }
    const parent = this.glCanvas.parentElement ?? this.glCanvas;
    const rect = parent.getBoundingClientRect();
    const cx = rect.left + this.cssWidth * 0.5;
    const cy = rect.top + this.cssHeight * 0.5;
    const m = this.viewMirroredX ? -1 : 1;
    const sx = (clientX - cx) * m;
    const sy = clientY - cy;
    const rad = (-this.viewRotationDeg * Math.PI) / 180;
    const ca = Math.cos(rad);
    const sa = Math.sin(rad);
    const lx = sx * ca - sy * sa + this.cssWidth * 0.5;
    const ly = sx * sa + sy * ca + this.cssHeight * 0.5;
    return {
      x: (lx - this.panX) / this.zoom,
      y: (ly - this.panY) / this.zoom,
    };
  }

  private extractPressure(ev: PointerEvent): number {
    let raw = 1.0;
    if (ev.pointerType === "pen") {
      raw = Math.max(0.02, Math.min(1.0, ev.pressure > 0 ? ev.pressure : 0.5));
      // Subtle Apple Pencil / Wacom tilt boost for shading strokes
      const tiltMag = Math.hypot(ev.tiltX || 0, ev.tiltY || 0) / 90;
      raw = Math.min(1.0, raw * (1 + tiltMag * 0.12));
    } else {
      raw = ev.buttons > 0 ? 1.0 : 0.0;
    }
    if (this.pressureCurve === "soft") return Math.pow(raw, 0.65);
    if (this.pressureCurve === "firm") return Math.pow(raw, 1.55);
    return raw;
  }

  private onPointerDown = (ev: PointerEvent): void => {
    if (!this.doc) return;
    if (ev.button === 0 && this.showRulers) {
      const rect = this.glCanvas.getBoundingClientRect();
      const lx = ev.clientX - rect.left;
      const ly = ev.clientY - rect.top;
      const R = 22;
      if (ly <= R && lx > R) {
        ev.preventDefault();
        const pt = this.screenToDoc(ev.clientX, ev.clientY);
        const id = `g-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        this.guides.push({ id, axis: "h", pos: Math.round(pt.y) });
        this.draggingGuideId = id;
        this.draggingGuideAxis = "h";
        this.guidePointerId = ev.pointerId;
        try {
          this.glCanvas.setPointerCapture(ev.pointerId);
        } catch {
          // ignore
        }
        this.glCanvas.style.cursor = "ns-resize";
        this.scheduleDraw();
        return;
      }
      if (lx <= R && ly > R) {
        ev.preventDefault();
        const pt = this.screenToDoc(ev.clientX, ev.clientY);
        const id = `g-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        this.guides.push({ id, axis: "v", pos: Math.round(pt.x) });
        this.draggingGuideId = id;
        this.draggingGuideAxis = "v";
        this.guidePointerId = ev.pointerId;
        try {
          this.glCanvas.setPointerCapture(ev.pointerId);
        } catch {
          // ignore
        }
        this.glCanvas.style.cursor = "ew-resize";
        this.scheduleDraw();
        return;
      }
      // Allow Move tool to drag existing guides
      if (this.tool === "move") {
        for (const g of this.guides) {
          const gScr = g.axis === "h" ? this.panY + g.pos * this.zoom : this.panX + g.pos * this.zoom;
          if ((g.axis === "h" && Math.abs(ly - gScr) <= 5) || (g.axis === "v" && Math.abs(lx - gScr) <= 5)) {
            ev.preventDefault();
            this.draggingGuideId = g.id;
            this.draggingGuideAxis = g.axis;
            this.guidePointerId = ev.pointerId;
            try {
              this.glCanvas.setPointerCapture(ev.pointerId);
            } catch {
              // ignore
            }
            this.glCanvas.style.cursor = g.axis === "h" ? "ns-resize" : "ew-resize";
            this.scheduleDraw();
            return;
          }
        }
      }
    }

    // Pillar 2: Direct-manipulation handle hit-test (Drop Shadow / Focus Blur on-canvas drag)
    if (ev.button === 0 && this.directHandle) {
      const rect = this.glCanvas.getBoundingClientRect();
      const lx = ev.clientX - rect.left;
      const ly = ev.clientY - rect.top;
      const hx = this.panX + this.directHandle.x * this.zoom;
      const hy = this.panY + this.directHandle.y * this.zoom;
      if (Math.hypot(lx - hx, ly - hy) <= 14) {
        ev.preventDefault();
        this.draggingDirectHandle = true;
        this.directHandlePointerId = ev.pointerId;
        try {
          this.glCanvas.setPointerCapture(ev.pointerId);
        } catch {
          // ignore
        }
        this.glCanvas.style.cursor = "grabbing";
        return;
      }
    }

    if (ev.button === 0 && this.splitCompareActive && this.hitTestSplitDivider(ev.clientX)) {
      ev.preventDefault();
      this.isDraggingSplit = true;
      this.splitPointerId = ev.pointerId;
      try {
        this.glCanvas.setPointerCapture(ev.pointerId);
      } catch {
        // ignore
      }
      this.glCanvas.style.cursor = "ew-resize";
      return;
    }

    if (ev.button === 1 || this.spaceHeld || this.tool === "hand") {
      ev.preventDefault();
      this.isPanning = true;
      this.panPointerId = ev.pointerId;
      this.panStartX = ev.clientX;
      this.panStartY = ev.clientY;
      this.panOriginX = this.panX;
      this.panOriginY = this.panY;
      this.glCanvas.setPointerCapture(ev.pointerId);
      this.updateCursorStyle();
      return;
    }

    if (this.tool === "zoom" && ev.button === 0) {
      ev.preventDefault();
      const rect = this.glCanvas.getBoundingClientRect();
      this.isZoomPressing = true;
      this.zoomPointerId = ev.pointerId;
      this.zoomStartClientX = ev.clientX;
      this.zoomAnchorCssX = ev.clientX - rect.left;
      this.zoomAnchorCssY = ev.clientY - rect.top;
      this.zoomStartScale = this.zoom;
      this.zoomStartDocX = (this.zoomAnchorCssX - this.panX) / this.zoom;
      this.zoomStartDocY = (this.zoomAnchorCssY - this.panY) / this.zoom;
      this.zoomScrubbed = false;
      this.zoomDownAlt = ev.altKey;
      try {
        this.glCanvas.setPointerCapture(ev.pointerId);
      } catch {
        // ignore
      }
      return;
    }

    if (this.tool === "move" && ev.button === 0) {
      ev.preventDefault();
      const pt = this.screenToDoc(ev.clientX, ev.clientY);

      // 1. Transform resize handle takes priority when active layer is resizable
      const handle = this.hitTestTransformHandle(ev.clientX, ev.clientY);
      if (handle && this.activeLayerBounds && this.activeLayerId) {
        this.isResizingLayer = true;
        this.resizePointerId = ev.pointerId;
        this.resizeHandle = handle;
        this.resizeOriginBounds = { ...this.activeLayerBounds };
        this.resizePreviewBounds = { ...this.activeLayerBounds };
        this.resizeStartDocX = pt.x;
        this.resizeStartDocY = pt.y;
        try {
          this.glCanvas.setPointerCapture(ev.pointerId);
        } catch {
          // ignore
        }
        this.scheduleDraw();
        return;
      }

      // 1b. Corner rotation zone (just outside the 4 corners)
      if (this.hitTestRotateCorner(ev.clientX, ev.clientY) && this.activeLayerBounds && this.activeLayerId) {
        const cx = this.activeLayerBounds.x + this.activeLayerBounds.width * 0.5;
        const cy = this.activeLayerBounds.y + this.activeLayerBounds.height * 0.5;
        this.isRotatingLayer = true;
        this.rotatePointerId = ev.pointerId;
        this.rotateStartAngle = Math.atan2(pt.y - cy, pt.x - cx);
        this.rotateDeltaDeg = 0;
        try {
          this.glCanvas.setPointerCapture(ev.pointerId);
        } catch {
          // ignore
        }
        this.glCanvas.style.cursor = "grabbing";
        this.scheduleDraw();
        return;
      }

      // 2. Direct manipulation of selected pixels or selection outline when clicking inside marquee
      if (
        this.selectionRect &&
        this.pointInSelection(pt.x, pt.y) &&
        this.moveTargetMode !== "active-layer"
      ) {
        this.isMovingSelection = true;
        this.moveSelectionOutlineOnly =
          this.moveTargetMode === "selection-outline" || ev.altKey;
        this.moveSelectionPointerId = ev.pointerId;
        this.moveSelectionStartDocX = pt.x;
        this.moveSelectionStartDocY = pt.y;
        this.moveSelectionDeltaX = 0;
        this.moveSelectionDeltaY = 0;
        try {
          this.glCanvas.setPointerCapture(ev.pointerId);
        } catch {
          // ignore
        }
        this.scheduleDraw();
        return;
      }

      // 3. Clicking the dark studio surround outside the canvas always deselects everything (Figma-style)
      const outsideCanvas =
        pt.x < 0 || pt.y < 0 || pt.x > this.doc.width || pt.y > this.doc.height;

      // Auto-select layer under cursor (text bbox never clicks through)
      if (this.moveTargetMode === "auto") {
        const hit = outsideCanvas ? null : this.hitTestLayerAt(pt.x, pt.y);
        if (hit) {
          if (hit.id !== this.activeLayerId || ev.shiftKey || ev.metaKey || ev.ctrlKey) {
            this.callbacks.onSelectLayerByHit?.(hit.id, {
              shift: ev.shiftKey,
              toggle: ev.metaKey || ev.ctrlKey,
            });
            this.activeLayerId = hit.id;
            this.activeLayerBounds = {
              x: hit.x,
              y: hit.y,
              width: hit.width,
              height: hit.height,
            };
          }
        } else {
          this.activeLayerId = null;
          this.activeLayerBounds = null;
          this.hoveredLayer = null;
          this.callbacks.onClearLayerSelection?.();
          if (this.selectionRect) {
            this.clearActiveSelection();
          }
          this.scheduleDraw();
          return;
        }
      } else if (outsideCanvas) {
        this.activeLayerId = null;
        this.activeLayerBounds = null;
        this.hoveredLayer = null;
        this.callbacks.onClearLayerSelection?.();
        if (this.selectionRect) {
          this.clearActiveSelection();
        }
        this.scheduleDraw();
        return;
      }

      if (!this.activeLayerId) return;

      this.isMoving = true;
      this.moveDuplicateMode = ev.altKey && Boolean(this.callbacks.onDuplicateMoveCommit);
      this.movePointerId = ev.pointerId;
      this.moveStartDocX = pt.x;
      this.moveStartDocY = pt.y;
      this.moveDownModifiers = { shift: ev.shiftKey, toggle: ev.metaKey || ev.ctrlKey };
      this.moveDeltaX = 0;
      this.moveDeltaY = 0;
      this.snapGuideX = null;
      this.snapGuideY = null;
      try {
        this.glCanvas.setPointerCapture(ev.pointerId);
      } catch {
        // ignore
      }
      this.scheduleDraw();
      return;
    }

    if (this.tool === "shape" && ev.button === 0) {
      ev.preventDefault();
      const pt = this.screenToDoc(ev.clientX, ev.clientY);
      this.isDrawingShape = true;
      this.shapePointerId = ev.pointerId;
      this.shapeStartDocX = pt.x;
      this.shapeStartDocY = pt.y;
      this.shapeCurDocX = pt.x;
      this.shapeCurDocY = pt.y;
      this.shapeConstrained = ev.shiftKey;
      try {
        this.glCanvas.setPointerCapture(ev.pointerId);
      } catch {
        // ignore
      }
      this.scheduleDraw();
      return;
    }

    if ((this.tool === "rect-select" || this.tool === "ellipse-select") && ev.button === 0) {
      ev.preventDefault();
      const pt = this.screenToDoc(ev.clientX, ev.clientY);
      const selOp = this.resolveSelectionOp(ev);
      // Clicking inside an active marquee drags the selected pixels directly (only in replace mode without Shift/Alt)
      if (
        this.selectionRect &&
        selOp === "replace" &&
        !ev.shiftKey &&
        !ev.altKey &&
        this.pointInSelection(pt.x, pt.y)
      ) {
        this.isMovingSelection = true;
        this.moveSelectionOutlineOnly = false;
        this.moveSelectionPointerId = ev.pointerId;
        this.moveSelectionStartDocX = pt.x;
        this.moveSelectionStartDocY = pt.y;
        this.moveSelectionDeltaX = 0;
        this.moveSelectionDeltaY = 0;
        try {
          this.glCanvas.setPointerCapture(ev.pointerId);
        } catch {
          // ignore
        }
        this.scheduleDraw();
        return;
      }
      this.activeSelectionOp = selOp;
      this.isEllipseSelect = this.tool === "ellipse-select";
      this.isRectSelecting = true;
      this.rectSelectPointerId = ev.pointerId;
      this.rectStartDocX = pt.x;
      this.rectStartDocY = pt.y;
      this.rectCurDocX = pt.x;
      this.rectCurDocY = pt.y;
      try {
        this.glCanvas.setPointerCapture(ev.pointerId);
      } catch {
        // ignore
      }
      this.syncAntsTimer();
      this.scheduleDraw();
      return;
    }

    if (this.tool === "lasso" && ev.button === 0) {
      ev.preventDefault();
      const pt = this.screenToDoc(ev.clientX, ev.clientY);
      this.activeSelectionOp = this.resolveSelectionOp(ev);
      this.isLassoSelecting = true;
      this.lassoPointerId = ev.pointerId;
      this.lassoPoints = [{ x: pt.x, y: pt.y }];
      try {
        this.glCanvas.setPointerCapture(ev.pointerId);
      } catch {
        // ignore
      }
      this.syncAntsTimer();
      this.scheduleDraw();
      return;
    }

    if (this.tool === "poly-lasso" && ev.button === 0) {
      ev.preventDefault();
      const pt = this.screenToDoc(ev.clientX, ev.clientY);
      if (this.polyLassoPoints.length === 0) {
        this.activeSelectionOp = this.resolveSelectionOp(ev);
      }
      // Double-clicking with an active selection and fewer than 3 vertices cancels & deselects (Photoshop-style)
      if (ev.detail >= 2 && this.polyLassoPoints.length < 3) {
        this.polyLassoPoints = [];
        this.polyLassoCursor = null;
        if (this.selectionRect && this.activeSelectionOp === "replace") {
          this.clearActiveSelection();
        } else {
          this.syncAntsTimer();
          this.scheduleDraw();
        }
        return;
      }
      // Double-click or clicking back on the starting vertex closes and commits the polygon!
      if (this.polyLassoPoints.length >= 3) {
        const first = this.polyLassoPoints[0];
        const screenDist = Math.hypot(
          (pt.x - first.x) * this.zoom,
          (pt.y - first.y) * this.zoom
        );
        if (ev.detail >= 2 || screenDist <= 10) {
          this.commitPolyLasso();
          return;
        }
      }
      this.polyLassoPoints.push({ x: pt.x, y: pt.y });
      this.polyLassoCursor = { x: pt.x, y: pt.y };
      this.syncAntsTimer();
      this.scheduleDraw();
      return;
    }

    if (this.tool === "wand" && ev.button === 0) {
      ev.preventDefault();
      const pt = this.screenToDoc(ev.clientX, ev.clientY);
      const selOp = this.resolveSelectionOp(ev);
      if (
        selOp === "replace" &&
        (pt.x < 0 || pt.y < 0 || pt.x >= this.doc.width || pt.y >= this.doc.height)
      ) {
        if (this.selectionRect) {
          this.clearActiveSelection();
        }
        return;
      }
      this.selectionShape = { kind: "rect" };
      void this.callbacks.onWandSelect(Math.round(pt.x), Math.round(pt.y), selOp);
      return;
    }

    if (
      ev.button === 0 &&
      ev.altKey &&
      supportsAltQuickEyedropper(this.tool)
    ) {
      ev.preventDefault();
      const pt = this.screenToDoc(ev.clientX, ev.clientY);
      const ix = Math.max(0, Math.min(this.doc.width - 1, Math.floor(pt.x)));
      const iy = Math.max(0, Math.min(this.doc.height - 1, Math.floor(pt.y)));
      void this.callbacks.onSampleColor(ix, iy);
      return;
    }

    if (this.tool === "bucket" && ev.button === 0) {
      ev.preventDefault();
      const pt = this.screenToDoc(ev.clientX, ev.clientY);
      void this.callbacks.onBucketFill?.(Math.round(pt.x), Math.round(pt.y));
      return;
    }

    if (this.tool === "gradient" && ev.button === 0) {
      ev.preventDefault();
      const pt = this.screenToDoc(ev.clientX, ev.clientY);
      this.isDraggingGradient = true;
      this.gradientPointerId = ev.pointerId;
      this.gradientStart = { x: pt.x, y: pt.y };
      this.gradientEnd = { x: pt.x, y: pt.y };
      try {
        this.glCanvas.setPointerCapture(ev.pointerId);
      } catch {
        // ignore
      }
      this.scheduleDraw();
      return;
    }

    if (this.tool === "crop" && ev.button === 0) {
      ev.preventDefault();
      const pt = this.screenToDoc(ev.clientX, ev.clientY);
      const sx = Math.max(0, Math.min(this.doc.width, Math.round(pt.x)));
      const sy = Math.max(0, Math.min(this.doc.height, Math.round(pt.y)));
      const hit = this.hitTestCropHandle(ev.clientX, ev.clientY);
      this.isCropping = true;
      this.cropPointerId = ev.pointerId;
      this.cropStartDocX = sx;
      this.cropStartDocY = sy;
      if (hit && this.cropRect) {
        this.cropMode = hit;
        this.cropOriginRect = { ...this.cropRect };
      } else {
        this.cropMode = "create";
        this.cropOriginRect = null;
        this.cropRect = { x: sx, y: sy, width: 1, height: 1 };
      }
      try {
        this.glCanvas.setPointerCapture(ev.pointerId);
      } catch {
        // ignore
      }
      this.callbacks.onCropRectChange(this.cropRect);
      this.scheduleDraw();
      return;
    }

    if (this.tool === "eyedropper" && ev.button === 0) {
      ev.preventDefault();
      const pt = this.screenToDoc(ev.clientX, ev.clientY);
      const ix = Math.max(0, Math.min(this.doc.width - 1, Math.floor(pt.x)));
      const iy = Math.max(0, Math.min(this.doc.height - 1, Math.floor(pt.y)));
      void this.callbacks.onSampleColor(ix, iy);
      return;
    }

    if (this.tool === "text" && ev.button === 0) {
      ev.preventDefault();
      const pt = this.screenToDoc(ev.clientX, ev.clientY);
      void this.callbacks.onPlaceText(Math.round(pt.x), Math.round(pt.y));
      return;
    }

    if (this.tool === "pen" && ev.button === 0) {
      ev.preventDefault();
      const pt = this.screenToDoc(ev.clientX, ev.clientY);
      this.callbacks.onAddPathPoint({
        x: Math.round(pt.x),
        y: Math.round(pt.y),
      });
      return;
    }

    if ((this.tool === "clone" || this.tool === "heal") && ev.button === 0 && ev.altKey) {
      ev.preventDefault();
      const pt = this.screenToDoc(ev.clientX, ev.clientY);
      const src = { x: Math.round(pt.x), y: Math.round(pt.y) };
      this.cloneSource = src;
      this.callbacks.onSetCloneSource(src);
      this.scheduleDraw();
      return;
    }

    if (
      (this.tool === "brush" ||
        this.tool === "eraser" ||
        this.tool === "pencil" ||
        this.tool === "clone" ||
        this.tool === "heal" ||
        this.tool === "dodge" ||
        this.tool === "burn" ||
        this.tool === "smudge") &&
      ev.button === 0
    ) {
      ev.preventDefault();
      if (this.isPainting || this.paintStarting) return;
      const pt = this.screenToDoc(ev.clientX, ev.clientY);
      const coord: PaintCoord = {
        x: pt.x,
        y: pt.y,
        pressure: this.extractPressure(ev),
        xtilt: (ev.tiltX || 0) / 90,
        ytilt: (ev.tiltY || 0) / 90,
        timeMs: Math.round(ev.timeStamp),
      };

      this.paintStarting = true;
      this.paintPointerId = ev.pointerId;
      this.pendingPaintPoints = [];
      this.stabX = pt.x;
      this.stabY = pt.y;
      this.recordedStrokePoints = [coord];
      this.provisionalStroke = [{ x: pt.x, y: pt.y }];
      try {
        this.glCanvas.setPointerCapture(ev.pointerId);
      } catch {
        // synthetic pointer events may omit capture
      }
      this.scheduleDraw();

      this.paintBeginPromise = this.callbacks.onStrokeBegin(coord).then((accepted) => {
        this.paintBeginPromise = null;
        if (!this.paintStarting) {
          // Stroke was explicitly canceled while beginning (Escape / pointercancel)
          if (accepted) {
            void this.callbacks.onStrokeCancel();
          }
          return false;
        }
        this.paintStarting = false;
        if (!accepted) {
          this.isPainting = false;
          this.provisionalStroke = [];
          this.pendingPaintPoints = [];
          if (this.paintPointerId !== null) {
            try {
              this.glCanvas.releasePointerCapture(this.paintPointerId);
            } catch {
              // ignore
            }
            this.paintPointerId = null;
          }
          this.scheduleDraw();
          return false;
        }
        this.isPainting = true;
        if (this.pendingPaintPoints.length > 0) {
          void this.flushPaintQueue();
        }
        return true;
      });
    }
  };

  private onPointerMove = (ev: PointerEvent): void => {
    const pt = this.screenToDoc(ev.clientX, ev.clientY);
    this.cursorDocX = pt.x;
    this.cursorDocY = pt.y;
    let modifiersChanged = false;
    if (this.altMeasureHeld !== ev.altKey && !this.isMoving && !this.isPainting) {
      this.altMeasureHeld = ev.altKey;
      modifiersChanged = true;
    }
    if (this.shiftHeld !== ev.shiftKey) {
      this.shiftHeld = ev.shiftKey;
      modifiersChanged = true;
    }

    if (this.isZoomPressing && ev.pointerId === this.zoomPointerId) {
      const dx = ev.clientX - this.zoomStartClientX;
      if (this.zoomScrubbed || Math.abs(dx) >= 4) {
        this.zoomScrubbed = true;
        const nextZoom = Math.max(
          0.05,
          Math.min(16.0, this.zoomStartScale * Math.exp(dx * 0.0085))
        );
        this.zoom = nextZoom;
        this.panX = this.zoomAnchorCssX - this.zoomStartDocX * nextZoom;
        this.panY = this.zoomAnchorCssY - this.zoomStartDocY * nextZoom;
        this.updateCursorStyle();
        this.emitViewport();
        this.requestVisibleTiles();
        this.scheduleDraw();
      }
      return;
    }

    if (this.draggingDirectHandle && this.directHandle && ev.pointerId === this.directHandlePointerId) {
      this.directHandle = { ...this.directHandle, x: pt.x, y: pt.y };
      this.callbacks.onDirectHandleMove?.(this.directHandle.kind, pt.x, pt.y);
      this.scheduleDraw();
      return;
    }

    if (this.isDraggingSplit && ev.pointerId === this.splitPointerId) {
      const rect = this.glCanvas.getBoundingClientRect();
      this.splitRatio = Math.max(
        0.04,
        Math.min(0.96, (ev.clientX - rect.left) / Math.max(1, this.cssWidth))
      );
      this.scheduleDraw();
      return;
    }

    if (this.isRotatingLayer && ev.pointerId === this.rotatePointerId && this.activeLayerBounds) {
      const cx = this.activeLayerBounds.x + this.activeLayerBounds.width * 0.5;
      const cy = this.activeLayerBounds.y + this.activeLayerBounds.height * 0.5;
      const curAngle = Math.atan2(pt.y - cy, pt.x - cx);
      let deg = ((curAngle - this.rotateStartAngle) * 180) / Math.PI;
      while (deg > 180) deg -= 360;
      while (deg < -180) deg += 360;
      if (ev.shiftKey) {
        deg = Math.round(deg / 15) * 15;
      } else {
        deg = Math.round(deg * 2) / 2;
      }
      this.rotateDeltaDeg = deg;
      this.emitViewport();
      this.scheduleDraw();
      return;
    }

    if (this.isLassoSelecting && ev.pointerId === this.lassoPointerId) {
      const last = this.lassoPoints[this.lassoPoints.length - 1];
      const minDist = Math.max(2, 3 / Math.max(this.zoom, 0.25));
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= minDist) {
        this.lassoPoints.push({ x: pt.x, y: pt.y });
        this.emitViewport();
        this.scheduleDraw();
      }
      return;
    }

    if (this.isPanning && ev.pointerId === this.panPointerId) {
      this.panX = this.panOriginX + (ev.clientX - this.panStartX);
      this.panY = this.panOriginY + (ev.clientY - this.panStartY);
      this.emitViewport();
      this.requestVisibleTiles();
      this.scheduleDraw();
      return;
    }

    if (this.isResizingLayer && ev.pointerId === this.resizePointerId && this.resizeOriginBounds && this.resizeHandle) {
      const o = this.resizeOriginBounds;
      const ddx = pt.x - this.resizeStartDocX;
      const ddy = pt.y - this.resizeStartDocY;
      let x1 = o.x;
      let y1 = o.y;
      let x2 = o.x + o.width;
      let y2 = o.y + o.height;
      const h = this.resizeHandle;
      if (h.includes("w")) x1 = Math.min(x2 - 4, o.x + ddx);
      if (h.includes("e")) x2 = Math.max(x1 + 4, o.x + o.width + ddx);
      if (h.includes("n")) y1 = Math.min(y2 - 4, o.y + ddy);
      if (h.includes("s")) y2 = Math.max(y1 + 4, o.y + o.height + ddy);
      if (ev.shiftKey && h.length === 2 && o.height > 0) {
        const aspect = o.width / o.height;
        const nextW = Math.max(4, x2 - x1);
        const nextH = Math.max(4, nextW / aspect);
        if (h.includes("n")) y1 = y2 - nextH;
        else y2 = y1 + nextH;
      }
      this.resizePreviewBounds = {
        x: Math.round(x1),
        y: Math.round(y1),
        width: Math.max(4, Math.round(x2 - x1)),
        height: Math.max(4, Math.round(y2 - y1)),
      };
      this.emitViewport();
      this.scheduleDraw();
      return;
    }

    if (this.isMovingSelection && ev.pointerId === this.moveSelectionPointerId) {
      let dx = Math.round(pt.x - this.moveSelectionStartDocX);
      let dy = Math.round(pt.y - this.moveSelectionStartDocY);
      if (ev.shiftKey) {
        if (Math.abs(dx) >= Math.abs(dy)) dy = 0;
        else dx = 0;
      }
      this.moveSelectionDeltaX = dx;
      this.moveSelectionDeltaY = dy;
      this.emitViewport();
      this.scheduleDraw();
      return;
    }

    if (this.isDrawingShape && ev.pointerId === this.shapePointerId) {
      this.shapeCurDocX = pt.x;
      this.shapeCurDocY = pt.y;
      this.shapeConstrained = ev.shiftKey;
      this.emitViewport();
      this.scheduleDraw();
      return;
    }

    if (this.isMoving && ev.pointerId === this.movePointerId) {
      let dx = Math.round(pt.x - this.moveStartDocX);
      let dy = Math.round(pt.y - this.moveStartDocY);
      if (ev.shiftKey) {
        if (Math.abs(dx) >= Math.abs(dy)) dy = 0;
        else dx = 0;
      }
      this.snapGuideX = null;
      this.snapGuideY = null;
      this.snapBadges = [];
      if ((!ev.altKey || this.moveDuplicateMode) && this.doc && this.activeLayerBounds) {
        const snapDoc = Math.max(3, 6 / Math.max(this.zoom, 0.25));
        const b = this.activeLayerBounds;
        const candX: number[] = [0, this.doc.width * 0.5, this.doc.width];
        const candY: number[] = [0, this.doc.height * 0.5, this.doc.height];
        for (const g of this.guides) {
          if (g.axis === "v") candX.push(g.pos);
          else candY.push(g.pos);
        }
        const visibleSiblings: CanvasLayerBox[] = [];
        for (const other of this.layerBoxes) {
          if (!other.visible || other.id === this.activeLayerId || other.kind === "group") continue;
          visibleSiblings.push(other);
          candX.push(other.x, other.x + other.width * 0.5, other.x + other.width);
          candY.push(other.y, other.y + other.height * 0.5, other.y + other.height);
        }
        const curLeft = b.x + dx;
        const curMidX = b.x + dx + b.width * 0.5;
        const curRight = b.x + dx + b.width;
        let bestXDist = snapDoc + 1;
        for (const target of candX) {
          for (const [edge, offset] of [
            [curMidX, b.width * 0.5],
            [curLeft, 0],
            [curRight, b.width],
          ] as const) {
            const dist = Math.abs(edge - target);
            if (dist <= snapDoc && dist < bestXDist) {
              bestXDist = dist;
              dx = Math.round(target - offset - b.x);
              this.snapGuideX = target;
            }
          }
        }
        const curTop = b.y + dy;
        const curMidY = b.y + dy + b.height * 0.5;
        const curBottom = b.y + dy + b.height;
        let bestYDist = snapDoc + 1;
        for (const target of candY) {
          for (const [edge, offset] of [
            [curMidY, b.height * 0.5],
            [curTop, 0],
            [curBottom, b.height],
          ] as const) {
            const dist = Math.abs(edge - target);
            if (dist <= snapDoc && dist < bestYDist) {
              bestYDist = dist;
              dy = Math.round(target - offset - b.y);
              this.snapGuideY = target;
            }
          }
        }
        // Figma-style live spacing measurements to nearest horizontal & vertical siblings
        const finalL = b.x + dx;
        const finalR = finalL + b.width;
        const finalT = b.y + dy;
        const finalB = finalT + b.height;
        let nearestHGap: { x1: number; y1: number; x2: number; y2: number; px: number } | null = null;
        let nearestVGap: { x1: number; y1: number; x2: number; y2: number; px: number } | null = null;
        for (const other of visibleSiblings) {
          const oL = other.x;
          const oR = other.x + other.width;
          const oT = other.y;
          const oB = other.y + other.height;
          // Vertically overlapping -> horizontal spacing pill
          const overlapYTop = Math.max(finalT, oT);
          const overlapYBot = Math.min(finalB, oB);
          if (overlapYBot > overlapYTop) {
            const midY = (overlapYTop + overlapYBot) * 0.5;
            if (finalL >= oR) {
              const gap = Math.round(finalL - oR);
              if (gap > 0 && gap < 600 && (!nearestHGap || gap < nearestHGap.px)) {
                nearestHGap = { x1: oR, y1: midY, x2: finalL, y2: midY, px: gap };
              }
            } else if (oL >= finalR) {
              const gap = Math.round(oL - finalR);
              if (gap > 0 && gap < 600 && (!nearestHGap || gap < nearestHGap.px)) {
                nearestHGap = { x1: finalR, y1: midY, x2: oL, y2: midY, px: gap };
              }
            }
          }
          // Horizontally overlapping -> vertical spacing pill
          const overlapXLeft = Math.max(finalL, oL);
          const overlapXRight = Math.min(finalR, oR);
          if (overlapXRight > overlapXLeft) {
            const midX = (overlapXLeft + overlapXRight) * 0.5;
            if (finalT >= oB) {
              const gap = Math.round(finalT - oB);
              if (gap > 0 && gap < 600 && (!nearestVGap || gap < nearestVGap.px)) {
                nearestVGap = { x1: midX, y1: oB, x2: midX, y2: finalT, px: gap };
              }
            } else if (oT >= finalB) {
              const gap = Math.round(oT - finalB);
              if (gap > 0 && gap < 600 && (!nearestVGap || gap < nearestVGap.px)) {
                nearestVGap = { x1: midX, y1: finalB, x2: midX, y2: oT, px: gap };
              }
            }
          }
        }
        if (nearestHGap) this.snapBadges.push(nearestHGap);
        if (nearestVGap) this.snapBadges.push(nearestVGap);
      }
      this.moveDeltaX = dx;
      this.moveDeltaY = dy;
      this.emitViewport();
      this.scheduleDraw();
      return;
    }

    if (this.draggingGuideId && ev.pointerId === this.guidePointerId) {
      const g = this.guides.find((item) => item.id === this.draggingGuideId);
      if (g) {
        g.pos = Math.round(g.axis === "h" ? pt.y : pt.x);
      }
      this.emitViewport();
      this.scheduleDraw();
      return;
    }

    if (this.isDraggingGradient && ev.pointerId === this.gradientPointerId && this.gradientStart) {
      let gx = pt.x;
      let gy = pt.y;
      if (ev.shiftKey) {
        const dx = gx - this.gradientStart.x;
        const dy = gy - this.gradientStart.y;
        const dist = Math.hypot(dx, dy);
        const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
        gx = this.gradientStart.x + Math.cos(angle) * dist;
        gy = this.gradientStart.y + Math.sin(angle) * dist;
      }
      this.gradientEnd = { x: gx, y: gy };
      this.emitViewport();
      this.scheduleDraw();
      return;
    }

    if (this.tool === "poly-lasso" && this.polyLassoPoints.length > 0) {
      this.polyLassoCursor = { x: pt.x, y: pt.y };
      this.emitViewport();
      this.scheduleDraw();
      return;
    }

    if (this.isRectSelecting && ev.pointerId === this.rectSelectPointerId) {
      let cx = pt.x;
      let cy = pt.y;
      if (ev.shiftKey && this.activeSelectionOp === "replace") {
        const dx = cx - this.rectStartDocX;
        const dy = cy - this.rectStartDocY;
        const side = Math.max(Math.abs(dx), Math.abs(dy));
        cx = this.rectStartDocX + Math.sign(dx || 1) * side;
        cy = this.rectStartDocY + Math.sign(dy || 1) * side;
      }
      this.rectCurDocX = cx;
      this.rectCurDocY = cy;
      this.emitViewport();
      this.scheduleDraw();
      return;
    }

    if (this.isCropping && ev.pointerId === this.cropPointerId && this.doc) {
      // Pillar 6: Allow dragging Crop handles up to ±50% outside canvas bounds for Generative Expand!
      const padX = Math.round(this.doc.width * 0.5);
      const padY = Math.round(this.doc.height * 0.5);
      const cx = Math.max(-padX, Math.min(this.doc.width + padX, Math.round(pt.x)));
      const cy = Math.max(-padY, Math.min(this.doc.height + padY, Math.round(pt.y)));
      if (this.cropMode === "create" || !this.cropOriginRect) {
        let x = Math.min(this.cropStartDocX, cx);
        let y = Math.min(this.cropStartDocY, cy);
        let width = Math.max(1, Math.abs(cx - this.cropStartDocX));
        let height = Math.max(1, Math.abs(cy - this.cropStartDocY));
        if (this.cropAspect && width > 2 && height > 2) {
          height = Math.max(1, Math.round(width / this.cropAspect));
          if (cy < this.cropStartDocY) y = this.cropStartDocY - height;
        }
        this.cropRect = { x, y, width, height };
      } else {
        const o = this.cropOriginRect;
        const ddx = Math.round(pt.x) - this.cropStartDocX;
        const ddy = Math.round(pt.y) - this.cropStartDocY;
        let x1 = o.x;
        let y1 = o.y;
        let x2 = o.x + o.width;
        let y2 = o.y + o.height;
        if (this.cropMode === "move") {
          const mx = Math.max(-padX - o.x, Math.min(this.doc.width + padX - (o.x + o.width), ddx));
          const my = Math.max(-padY - o.y, Math.min(this.doc.height + padY - (o.y + o.height), ddy));
          x1 = o.x + mx;
          y1 = o.y + my;
          x2 = x1 + o.width;
          y2 = y1 + o.height;
        } else {
          if (this.cropMode.includes("w")) x1 = Math.max(-padX, Math.min(x2 - 4, o.x + ddx));
          if (this.cropMode.includes("e")) x2 = Math.min(this.doc.width + padX, Math.max(x1 + 4, o.x + o.width + ddx));
          if (this.cropMode.includes("n")) y1 = Math.max(-padY, Math.min(y2 - 4, o.y + ddy));
          if (this.cropMode.includes("s")) y2 = Math.min(this.doc.height + padY, Math.max(y1 + 4, o.y + o.height + ddy));
          if (this.cropAspect && (this.cropMode.length === 2)) {
            const w = Math.max(4, x2 - x1);
            const h = Math.max(4, Math.round(w / this.cropAspect));
            if (this.cropMode.includes("n")) y1 = y2 - h;
            else y2 = y1 + h;
          }
        }
        this.cropRect = { x: x1, y: y1, width: Math.max(4, x2 - x1), height: Math.max(4, y2 - y1) };
      }
      this.callbacks.onCropRectChange(this.cropRect);
      this.emitViewport();
      this.scheduleDraw();
      return;
    }

    this.lastHoverSplitDivider = false;
    this.lastHoverSelectionInterior = false;
    this.lastHoverMoveLayer = undefined;
    this.lastHoverTransformHandle = null;
    this.lastHoverCropHandle = null;

    if (this.splitCompareActive && this.hitTestSplitDivider(ev.clientX) && !this.isPanning) {
      this.hoveredLayer = null;
      this.hoveredRotateCorner = false;
      this.lastHoverSplitDivider = true;
    } else if (this.tool === "move" && !this.spaceHeld && !this.isPanning) {
      const handleHit = this.hitTestTransformHandle(ev.clientX, ev.clientY);
      if (handleHit) {
        this.hoveredLayer = null;
        this.hoveredRotateCorner = false;
        this.lastHoverTransformHandle = handleHit;
      } else if (this.hitTestRotateCorner(ev.clientX, ev.clientY)) {
        this.hoveredLayer = null;
        this.hoveredRotateCorner = true;
      } else if (
        this.selectionRect &&
        this.pointInSelection(pt.x, pt.y) &&
        this.moveTargetMode !== "active-layer"
      ) {
        this.hoveredLayer = null;
        this.hoveredRotateCorner = false;
        this.lastHoverSelectionInterior = true;
      } else {
        this.hoveredRotateCorner = false;
        const hit = this.hitTestLayerAt(pt.x, pt.y);
        this.hoveredLayer = hit && hit.id !== this.activeLayerId ? hit : null;
        this.lastHoverMoveLayer = Boolean(hit);
      }
    } else if (
      (this.tool === "rect-select" || this.tool === "ellipse-select") &&
      !this.spaceHeld &&
      !this.isPanning
    ) {
      this.hoveredLayer = null;
      this.hoveredRotateCorner = false;
      this.lastHoverSelectionInterior = Boolean(
        this.selectionRect && this.pointInSelection(pt.x, pt.y)
      );
    } else {
      this.hoveredLayer = null;
      this.hoveredRotateCorner = false;
    }

    if (this.tool === "crop" && this.cropRect && !this.spaceHeld && !this.isPanning) {
      this.lastHoverCropHandle = this.hitTestCropHandle(ev.clientX, ev.clientY);
    }

    this.updateCursorStyle();
    if (modifiersChanged) {
      this.scheduleDraw();
    }

    if (
      (this.isPainting || this.paintStarting) &&
      ev.pointerId === this.paintPointerId
    ) {
      const events =
        typeof ev.getCoalescedEvents === "function"
          ? ev.getCoalescedEvents()
          : [ev];
      const list = events.length > 0 ? events : [ev];
      for (const sample of list) {
        const spt = this.screenToDoc(sample.clientX, sample.clientY);
        const alpha = 1 - this.stabilizer;
        this.stabX += (spt.x - this.stabX) * alpha;
        this.stabY += (spt.y - this.stabY) * alpha;
        const coord: PaintCoord = {
          x: this.stabX,
          y: this.stabY,
          pressure: this.extractPressure(sample),
          xtilt: (sample.tiltX || 0) / 90,
          ytilt: (sample.tiltY || 0) / 90,
          timeMs: Math.round(sample.timeStamp),
        };
        this.pendingPaintPoints.push(coord);
        this.recordedStrokePoints.push(coord);
        this.provisionalStroke.push({ x: this.stabX, y: this.stabY });
      }
      if (this.isPainting) {
        void this.flushPaintQueue();
      }
      this.scheduleDraw();
      return;
    }

    this.emitViewport();
    this.scheduleDraw();
  };

  private async flushPaintQueue(): Promise<void> {
    if (!this.isPainting) return;
    if (this.paintFlushPromise) {
      await this.paintFlushPromise;
      return;
    }
    const run = (async () => {
      try {
        while (this.isPainting && this.pendingPaintPoints.length > 0) {
          const batch = this.pendingPaintPoints.splice(0, 64);
          await this.callbacks.onStrokeAppend(batch);
        }
      } finally {
        this.paintFlushPromise = null;
      }
    })();
    this.paintFlushPromise = run;
    await run;
  }

  private onPointerUp = (ev: PointerEvent): void => {
    if (this.isDraggingSplit && ev.pointerId === this.splitPointerId) {
      this.isDraggingSplit = false;
      this.splitPointerId = null;
      try {
        this.glCanvas.releasePointerCapture(ev.pointerId);
      } catch {
        // ignore
      }
      this.updateCursorStyle();
      return;
    }

    if (this.isRotatingLayer && ev.pointerId === this.rotatePointerId) {
      const layerId = this.activeLayerId;
      const deg = this.rotateDeltaDeg;
      this.isRotatingLayer = false;
      this.rotatePointerId = null;
      this.rotateDeltaDeg = 0;
      try {
        this.glCanvas.releasePointerCapture(ev.pointerId);
      } catch {
        // ignore
      }
      this.updateCursorStyle();
      this.scheduleDraw();
      if (layerId && Math.abs(deg) >= 0.25) {
        void this.callbacks.onRotateLayerCommit?.(layerId, deg);
      }
      return;
    }

    if (this.draggingDirectHandle && ev.pointerId === this.directHandlePointerId) {
      this.draggingDirectHandle = false;
      this.directHandlePointerId = null;
      try {
        this.glCanvas.releasePointerCapture(ev.pointerId);
      } catch {
        // ignore
      }
      this.updateCursorStyle();
      return;
    }

    if (this.draggingGuideId && ev.pointerId === this.guidePointerId) {
      const rect = this.glCanvas.getBoundingClientRect();
      const lx = ev.clientX - rect.left;
      const ly = ev.clientY - rect.top;
      const gid = this.draggingGuideId;
      const axis = this.draggingGuideAxis;
      this.draggingGuideId = null;
      this.draggingGuideAxis = null;
      this.guidePointerId = null;
      try {
        this.glCanvas.releasePointerCapture(ev.pointerId);
      } catch {
        // ignore
      }
      // Dropping back onto the ruler bar deletes the guide cleanly!
      if ((axis === "h" && ly <= 22) || (axis === "v" && lx <= 22)) {
        this.guides = this.guides.filter((g) => g.id !== gid);
      }
      this.updateCursorStyle();
      this.scheduleDraw();
      return;
    }

    if (this.isDraggingGradient && ev.pointerId === this.gradientPointerId) {
      const start = this.gradientStart;
      const end = this.gradientEnd;
      this.isDraggingGradient = false;
      this.gradientPointerId = null;
      this.gradientStart = null;
      this.gradientEnd = null;
      try {
        this.glCanvas.releasePointerCapture(ev.pointerId);
      } catch {
        // ignore
      }
      this.scheduleDraw();
      if (start && end && Math.hypot(end.x - start.x, end.y - start.y) >= 2) {
        void this.callbacks.onGradientCommit?.(
          Math.round(start.x),
          Math.round(start.y),
          Math.round(end.x),
          Math.round(end.y)
        );
      }
      return;
    }

    if (this.isLassoSelecting && ev.pointerId === this.lassoPointerId) {
      const pts = this.lassoPoints;
      const mode = this.activeSelectionOp;
      this.isLassoSelecting = false;
      this.lassoPointerId = null;
      this.lassoPoints = [];
      try {
        this.glCanvas.releasePointerCapture(ev.pointerId);
      } catch {
        // ignore
      }
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const p of pts) {
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
      }
      const draggedEnough = pts.length >= 3 && (maxX - minX >= 2 || maxY - minY >= 2);
      if (draggedEnough) {
        const rounded = pts.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }));
        this.selectionShape = mode === "replace" ? { kind: "polygon", points: rounded } : { kind: "rect" };
        this.syncAntsTimer();
        this.scheduleDraw();
        void this.callbacks.onLassoSelect?.(rounded, mode);
      } else if (this.selectionRect && mode === "replace") {
        // Photoshop-style click without drag deselects active selection
        this.clearActiveSelection();
      } else {
        this.syncAntsTimer();
        this.scheduleDraw();
      }
      return;
    }

    if (this.isZoomPressing && ev.pointerId === this.zoomPointerId) {
      const wasScrub = this.zoomScrubbed;
      const anchorX = this.zoomAnchorCssX;
      const anchorY = this.zoomAnchorCssY;
      const effectiveMode = resolveEffectiveZoomMode(
        this.zoomMode,
        this.zoomDownAlt || ev.altKey
      );
      this.isZoomPressing = false;
      this.zoomPointerId = null;
      this.zoomScrubbed = false;
      try {
        this.glCanvas.releasePointerCapture(ev.pointerId);
      } catch {
        // ignore
      }
      if (!wasScrub) {
        const factor = effectiveMode === "out" ? 1 / 1.35 : 1.35;
        this.zoomByFactor(factor, anchorX, anchorY);
      }
      this.updateCursorStyle();
      return;
    }

    if (this.isPanning && ev.pointerId === this.panPointerId) {
      this.isPanning = false;
      this.panPointerId = null;
      try {
        this.glCanvas.releasePointerCapture(ev.pointerId);
      } catch {
        // ignore
      }
      this.updateCursorStyle();
      return;
    }

    if (this.isResizingLayer && ev.pointerId === this.resizePointerId) {
      const origin = this.resizeOriginBounds;
      const preview = this.resizePreviewBounds;
      const layerId = this.activeLayerId;
      this.isResizingLayer = false;
      this.resizePointerId = null;
      this.resizeHandle = null;
      this.resizeOriginBounds = null;
      this.resizePreviewBounds = null;
      try {
        this.glCanvas.releasePointerCapture(ev.pointerId);
      } catch {
        // ignore
      }
      this.scheduleDraw();
      if (origin && preview && layerId && origin.width > 0 && origin.height > 0) {
        const sx = Math.max(0.05, Math.min(10, preview.width / origin.width));
        const sy = Math.max(0.05, Math.min(10, preview.height / origin.height));
        const dx = preview.x - origin.x;
        const dy = preview.y - origin.y;
        if (Math.abs(sx - 1) > 0.005 || Math.abs(sy - 1) > 0.005 || dx !== 0 || dy !== 0) {
          void this.callbacks.onResizeLayerCommit?.(layerId, sx, sy, dx, dy);
        }
      }
      return;
    }

    if (this.isMovingSelection && ev.pointerId === this.moveSelectionPointerId) {
      const dx = this.moveSelectionDeltaX;
      const dy = this.moveSelectionDeltaY;
      const outlineOnly = this.moveSelectionOutlineOnly;
      this.isMovingSelection = false;
      this.moveSelectionPointerId = null;
      this.moveSelectionDeltaX = 0;
      this.moveSelectionDeltaY = 0;
      try {
        this.glCanvas.releasePointerCapture(ev.pointerId);
      } catch {
        // ignore
      }
      if (dx !== 0 || dy !== 0) {
        if (this.selectionShape?.kind === "ellipse") {
          this.selectionShape = {
            ...this.selectionShape,
            x: this.selectionShape.x + dx,
            y: this.selectionShape.y + dy,
          };
        } else if (this.selectionShape?.kind === "polygon") {
          this.selectionShape = {
            kind: "polygon",
            points: this.selectionShape.points.map((p) => ({ x: p.x + dx, y: p.y + dy })),
          };
        }
        this.scheduleDraw();
        void this.callbacks.onMoveSelectionCommit?.(dx, dy, outlineOnly);
      } else if (
        this.selectionRect &&
        (this.tool === "rect-select" ||
          this.tool === "ellipse-select" ||
          this.tool === "lasso" ||
          this.tool === "move")
      ) {
        // Photoshop-style: single click without dragging when something is selected deselects it!
        this.clearActiveSelection();
      } else {
        this.scheduleDraw();
      }
      return;
    }

    if (this.isDrawingShape && ev.pointerId === this.shapePointerId) {
      const geom = this.computeShapeGeometry();
      this.isDrawingShape = false;
      this.shapePointerId = null;
      try {
        this.glCanvas.releasePointerCapture(ev.pointerId);
      } catch {
        // ignore
      }
      this.scheduleDraw();
      const isLine = this.shapeConfig.kind === "line" || this.shapeConfig.kind === "arrow";
      const dist = Math.hypot(geom.x2 - geom.x1, geom.y2 - geom.y1);
      if ((isLine && dist >= 4) || (!isLine && geom.width >= 4 && geom.height >= 4)) {
        void this.callbacks.onShapeCommit?.({
          kind: this.shapeConfig.kind,
          ...geom,
        });
      }
      return;
    }

    if (this.isMoving && ev.pointerId === this.movePointerId) {
      const duplicateMove = this.moveDuplicateMode;
      this.isMoving = false;
      this.moveDuplicateMode = false;
      this.movePointerId = null;
      const dx = this.moveDeltaX;
      const dy = this.moveDeltaY;
      this.moveDeltaX = 0;
      this.moveDeltaY = 0;
      this.snapGuideX = null;
      this.snapGuideY = null;
      this.snapBadges = [];
      try {
        this.glCanvas.releasePointerCapture(ev.pointerId);
      } catch {
        // ignore
      }
      this.updateCursorStyle();
      this.scheduleDraw();
      if (dx !== 0 || dy !== 0) {
        if (duplicateMove && this.callbacks.onDuplicateMoveCommit) {
          void this.callbacks.onDuplicateMoveCommit(dx, dy);
        } else {
          void this.callbacks.onMoveCommit(dx, dy);
        }
      } else if (
        this.moveTargetMode === "auto" &&
        this.callbacks.onPickLayerAt &&
        !this.moveDownModifiers.shift &&
        !this.moveDownModifiers.toggle
      ) {
        void this.callbacks
          .onPickLayerAt(Math.round(this.moveStartDocX), Math.round(this.moveStartDocY))
          .then((pickedId) => {
            if (pickedId && pickedId !== this.activeLayerId) {
              this.callbacks.onSelectLayerByHit?.(pickedId, {});
            }
          });
      }
      return;
    }

    if (this.isRectSelecting && ev.pointerId === this.rectSelectPointerId) {
      const isEllipse = this.isEllipseSelect;
      const mode = this.activeSelectionOp;
      this.isRectSelecting = false;
      this.isEllipseSelect = false;
      this.rectSelectPointerId = null;
      try {
        this.glCanvas.releasePointerCapture(ev.pointerId);
      } catch {
        // ignore
      }
      const x = Math.round(Math.min(this.rectStartDocX, this.rectCurDocX));
      const y = Math.round(Math.min(this.rectStartDocY, this.rectCurDocY));
      const w = Math.round(Math.abs(this.rectCurDocX - this.rectStartDocX));
      const h = Math.round(Math.abs(this.rectCurDocY - this.rectStartDocY));
      if (w >= 2 && h >= 2) {
        this.selectionShape =
          isEllipse && mode === "replace"
            ? { kind: "ellipse", x, y, width: w, height: h }
            : { kind: "rect" };
        this.syncAntsTimer();
        this.scheduleDraw();
        if (isEllipse) {
          void this.callbacks.onEllipseSelect?.(x, y, w, h, mode);
        } else {
          void this.callbacks.onRectSelect(x, y, w, h, mode);
        }
      } else if (this.selectionRect && mode === "replace") {
        // Photoshop-style: clicking anywhere when a selection is active deselects it!
        this.clearActiveSelection();
      } else {
        this.syncAntsTimer();
        this.scheduleDraw();
      }
      return;
    }

    if (this.isCropping && ev.pointerId === this.cropPointerId) {
      this.isCropping = false;
      this.cropPointerId = null;
      try {
        this.glCanvas.releasePointerCapture(ev.pointerId);
      } catch {
        // ignore
      }
      if (this.cropRect && (this.cropRect.width < 2 || this.cropRect.height < 2)) {
        this.cropRect = null;
        this.callbacks.onCropRectChange(null);
      }
      this.scheduleDraw();
      return;
    }

    if (
      (this.isPainting || this.paintStarting) &&
      ev.pointerId === this.paintPointerId
    ) {
      void this.finishStroke(ev.pointerId);
    }
  };

  private async finishStroke(pointerId: number): Promise<void> {
    try {
      this.glCanvas.releasePointerCapture(pointerId);
    } catch {
      // ignore
    }
    this.paintPointerId = null;

    // Wait for in-flight paint.begin so quick brush taps/dabs commit cleanly instead of being canceled!
    if (this.paintBeginPromise) {
      const accepted = await this.paintBeginPromise;
      if (!accepted) {
        this.provisionalStroke = [];
        this.pendingPaintPoints = [];
        this.isPainting = false;
        this.scheduleDraw();
        return;
      }
    }

    if (!this.isPainting) return;
    while (this.paintFlushPromise || this.pendingPaintPoints.length > 0) {
      if (this.paintFlushPromise) {
        await this.paintFlushPromise;
      } else {
        await this.flushPaintQueue();
      }
    }
    const recorded = this.recordedStrokePoints.slice();
    this.recordedStrokePoints = [];
    this.isPainting = false;
    this.provisionalStroke = [];
    await this.callbacks.onStrokeCommit(recorded);
    this.scheduleDraw();
  }

  private onPointerCancel = (ev: PointerEvent): void => {
    if (this.isPanning && ev.pointerId === this.panPointerId) {
      this.isPanning = false;
      this.panPointerId = null;
      this.updateCursorStyle();
      return;
    }
    if (
      (this.isZoomPressing && ev.pointerId === this.zoomPointerId) ||
      (this.isDraggingSplit && ev.pointerId === this.splitPointerId) ||
      (this.isRotatingLayer && ev.pointerId === this.rotatePointerId) ||
      (this.isLassoSelecting && ev.pointerId === this.lassoPointerId) ||
      (this.isResizingLayer && ev.pointerId === this.resizePointerId) ||
      (this.isMovingSelection && ev.pointerId === this.moveSelectionPointerId) ||
      (this.isDrawingShape && ev.pointerId === this.shapePointerId) ||
      (this.isMoving && ev.pointerId === this.movePointerId)
    ) {
      this.cancelActiveGesture();
      return;
    }
    if (ev.pointerId === this.paintPointerId) {
      void this.cancelActiveStroke();
    }
  };

  private onLostPointerCapture = (ev: PointerEvent): void => {
    if (this.isPanning && ev.pointerId === this.panPointerId) {
      this.isPanning = false;
      this.panPointerId = null;
      this.updateCursorStyle();
    }
    if (
      (this.isZoomPressing && ev.pointerId === this.zoomPointerId) ||
      (this.isDraggingSplit && ev.pointerId === this.splitPointerId) ||
      (this.isRotatingLayer && ev.pointerId === this.rotatePointerId) ||
      (this.isLassoSelecting && ev.pointerId === this.lassoPointerId) ||
      (this.isResizingLayer && ev.pointerId === this.resizePointerId) ||
      (this.isMovingSelection && ev.pointerId === this.moveSelectionPointerId) ||
      (this.isDrawingShape && ev.pointerId === this.shapePointerId) ||
      (this.isMoving && ev.pointerId === this.movePointerId)
    ) {
      this.cancelActiveGesture();
    }
    if (
      (this.isPainting || this.paintStarting) &&
      ev.pointerId === this.paintPointerId
    ) {
      void this.cancelActiveStroke();
    }
  };

  private computeShapeGeometry(): {
    x: number;
    y: number;
    width: number;
    height: number;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  } {
    const sx = this.shapeStartDocX;
    const sy = this.shapeStartDocY;
    let ex = this.shapeCurDocX;
    let ey = this.shapeCurDocY;
    const isLine = this.shapeConfig.kind === "line" || this.shapeConfig.kind === "arrow";

    if (this.shapeConstrained) {
      if (isLine) {
        const angle = Math.atan2(ey - sy, ex - sx);
        const snapped = Math.round(angle / (Math.PI / 4)) * (Math.PI / 4);
        const len = Math.hypot(ex - sx, ey - sy);
        ex = sx + Math.cos(snapped) * len;
        ey = sy + Math.sin(snapped) * len;
      } else {
        const size = Math.max(Math.abs(ex - sx), Math.abs(ey - sy));
        ex = sx + Math.sign(ex - sx || 1) * size;
        ey = sy + Math.sign(ey - sy || 1) * size;
      }
    }

    const x = Math.round(Math.min(sx, ex));
    const y = Math.round(Math.min(sy, ey));
    const width = Math.max(1, Math.round(Math.abs(ex - sx)));
    const height = Math.max(1, Math.round(Math.abs(ey - sy)));
    return {
      x,
      y,
      width,
      height,
      x1: Math.round(sx),
      y1: Math.round(sy),
      x2: Math.round(ex),
      y2: Math.round(ey),
    };
  }

  private onDoubleClick = (ev: MouseEvent): void => {
    if (!this.doc || this.tool !== "move") return;
    const pt = this.screenToDoc(ev.clientX, ev.clientY);
    const hit = this.hitTestLayerAt(pt.x, pt.y);
    if (hit) {
      this.callbacks.onDoubleClickLayer?.(hit.id);
    }
  };

  private onContextMenu = (ev: MouseEvent): void => {
    if (!this.doc) return;
    ev.preventDefault();
    if (
      (this.tool === "brush" ||
        this.tool === "pencil" ||
        this.tool === "eraser" ||
        this.tool === "smudge" ||
        this.tool === "dodge" ||
        this.tool === "burn") &&
      this.callbacks.onOpenRadialPalette
    ) {
      this.callbacks.onOpenRadialPalette(ev.clientX, ev.clientY);
      return;
    }
    const pt = this.screenToDoc(ev.clientX, ev.clientY);
    const hit = this.hitTestLayerAt(pt.x, pt.y);
    this.callbacks.onContextMenu?.({
      clientX: ev.clientX,
      clientY: ev.clientY,
      docX: Math.round(pt.x),
      docY: Math.round(pt.y),
      hitLayerId: hit?.id ?? null,
    });
  };

  private onPointerLeave = (): void => {
    this.cursorDocX = null;
    this.cursorDocY = null;
    this.hoveredLayer = null;
    this.lastHoverSplitDivider = false;
    this.lastHoverSelectionInterior = false;
    this.lastHoverMoveLayer = undefined;
    this.lastHoverTransformHandle = null;
    this.lastHoverCropHandle = null;
    this.hoveredRotateCorner = false;
    this.updateCursorStyle();
    this.emitViewport();
    this.scheduleDraw();
  };

  private onWheel = (ev: WheelEvent): void => {
    if (!this.doc) return;
    ev.preventDefault();
    const rect = this.glCanvas.getBoundingClientRect();
    const cssX = ev.clientX - rect.left;
    const cssY = ev.clientY - rect.top;

    // Pinch-to-zoom (ctrlKey), Cmd/Ctrl+scroll, Option/Alt+scroll, or discrete stepped mouse wheel zooms;
    // two-finger trackpad scroll (both vertical & horizontal) pans smoothly.
    if (
      ev.ctrlKey ||
      ev.metaKey ||
      ev.altKey ||
      (ev.deltaMode !== 0 && Math.abs(ev.deltaX) < 0.01)
    ) {
      const factor = Math.exp(-ev.deltaY * 0.0022);
      this.zoomByFactor(factor, cssX, cssY);
    } else {
      this.panX -= ev.deltaX;
      this.panY -= ev.deltaY;
      this.emitViewport();
      this.requestVisibleTiles();
      this.scheduleDraw();
    }
  };

  private emitViewport(): void {
    this.callbacks.onViewportChange({
      zoom: this.zoom,
      panX: this.panX,
      panY: this.panY,
      cursorDocX: this.cursorDocX,
      cursorDocY: this.cursorDocY,
    });
  }

  private tileKey(
    incarnation: number,
    scale: number,
    tx: number,
    ty: number
  ): string {
    return `${incarnation}:${scale.toFixed(2)}:${tx}:${ty}`;
  }

  private requestVisibleTiles(): void {
    if (!this.doc || this.destroyed) return;
    const doc = this.doc;
    const scale = chooseScaleTier(this.zoom);
    const scaledW = Math.max(1, Math.ceil(doc.width * scale));
    const scaledH = Math.max(1, Math.ceil(doc.height * scale));

    const visDocX0 = Math.max(0, Math.floor(-this.panX / this.zoom));
    const visDocY0 = Math.max(0, Math.floor(-this.panY / this.zoom));
    const visDocX1 = Math.min(
      doc.width,
      Math.ceil((this.cssWidth - this.panX) / this.zoom)
    );
    const visDocY1 = Math.min(
      doc.height,
      Math.ceil((this.cssHeight - this.panY) / this.zoom)
    );

    if (visDocX1 <= visDocX0 || visDocY1 <= visDocY0) return;

    const minTx = Math.max(0, Math.floor((visDocX0 * scale) / TILE_SIZE));
    const minTy = Math.max(0, Math.floor((visDocY0 * scale) / TILE_SIZE));
    const maxTx = Math.min(
      Math.floor((scaledW - 1) / TILE_SIZE),
      Math.floor((visDocX1 * scale) / TILE_SIZE)
    );
    const maxTy = Math.min(
      Math.floor((scaledH - 1) / TILE_SIZE),
      Math.floor((visDocY1 * scale) / TILE_SIZE)
    );

    const centerTx = ((visDocX0 + visDocX1) * 0.5 * scale) / TILE_SIZE;
    const centerTy = ((visDocY0 + visDocY1) * 0.5 * scale) / TILE_SIZE;

    const needed: typeof this.pendingQueue = [];
    for (let ty = minTy; ty <= maxTy; ty++) {
      for (let tx = minTx; tx <= maxTx; tx++) {
        const key = this.tileKey(doc.incarnation, scale, tx, ty);
        const cached = this.tiles.get(key);
        if (cached && !cached.dirty) {
          cached.lastUsed = ++this.lruTick;
          continue;
        }
        if (this.inFlight.has(key)) continue;
        const dx = tx + 0.5 - centerTx;
        const dy = ty + 0.5 - centerTy;
        needed.push({
          key,
          incarnation: doc.incarnation,
          scale,
          tx,
          ty,
          generation: this.docGeneration,
          distSq: dx * dx + dy * dy,
        });
      }
    }

    needed.sort((a, b) => a.distSq - b.distSq);
    this.pendingQueue = needed;
    this.pumpTileQueue();
  }

  private pumpTileQueue(): void {
    if (this.destroyed || !this.doc) return;
    while (
      this.inFlight.size < MAX_IN_FLIGHT &&
      this.pendingQueue.length > 0
    ) {
      const next = this.pendingQueue.shift();
      if (!next) break;
      if (this.inFlight.has(next.key)) continue;
      if (next.incarnation !== this.doc.incarnation) continue;
      void this.fetchTile(next);
    }
  }

  private async fetchTile(job: {
    key: string;
    incarnation: number;
    scale: number;
    tx: number;
    ty: number;
    generation: number;
  }): Promise<void> {
    if (!this.doc || this.destroyed) return;
    const doc = this.doc;
    this.inFlight.add(job.key);

    const scaledW = Math.max(1, Math.ceil(doc.width * job.scale));
    const scaledH = Math.max(1, Math.ceil(doc.height * job.scale));
    const x = job.tx * TILE_SIZE;
    const y = job.ty * TILE_SIZE;
    const width = Math.min(TILE_SIZE, scaledW - x);
    const height = Math.min(TILE_SIZE, scaledH - y);

    if (width <= 0 || height <= 0) {
      this.inFlight.delete(job.key);
      return;
    }

    try {
      const payload = await readProjectionTile({
        document: doc.document,
        incarnation: job.incarnation,
        x,
        y,
        width,
        height,
        scale: job.scale,
      });

      if (this.destroyed || !this.doc) return;
      if (this.doc.incarnation !== job.incarnation) return;

      const t0 = performance.now();
      this.uploadTile(job, payload.meta.width, payload.meta.height, payload.pixels);
      const uploadMs = performance.now() - t0;

      this.totalTilesFetched += 1;
      this.callbacks.onTileMetrics({
        workerMs: payload.meta.workerMs ?? 0,
        hostMs: payload.meta.hostMs ?? 0,
        uploadMs: Math.round(uploadMs * 100) / 100,
        bytes: payload.meta.bytes ?? payload.pixels.byteLength,
        cachedTiles: this.tiles.size,
        totalTilesFetched: this.totalTilesFetched,
        activeScale: job.scale,
      });

      this.scheduleDraw();
    } catch {
      // Errors (stale incarnation or worker exit) are handled by doc commands
    } finally {
      this.inFlight.delete(job.key);
      const becameStale = this.staleInFlightKeys.delete(job.key);
      if (this.doc && this.doc.incarnation === job.incarnation && becameStale) {
        const existing = this.tiles.get(job.key);
        if (existing) existing.dirty = true;
        this.requestVisibleTiles();
      } else {
        this.pumpTileQueue();
      }
    }
  }

  private uploadTile(
    job: {
      key: string;
      incarnation: number;
      scale: number;
      tx: number;
      ty: number;
      generation: number;
    },
    width: number,
    height: number,
    pixels: Uint8Array
  ): void {
    const gl = this.gl;
    let entry = this.tiles.get(job.key);
    if (!entry) {
      const tex = gl.createTexture();
      if (!tex) return;
      entry = {
        key: job.key,
        incarnation: job.incarnation,
        scale: job.scale,
        tx: job.tx,
        ty: job.ty,
        width,
        height,
        texture: tex,
        generation: job.generation,
        dirty: false,
        lastUsed: ++this.lruTick,
      };
      this.tiles.set(job.key, entry);
      this.evictOldTiles();
    } else if (entry.generation > job.generation) {
      return;
    }

    gl.bindTexture(gl.TEXTURE_2D, entry.texture);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(
      gl.TEXTURE_2D,
      0,
      gl.RGBA,
      width,
      height,
      0,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      pixels
    );
    gl.bindTexture(gl.TEXTURE_2D, null);

    entry.width = width;
    entry.height = height;
    entry.pixels = pixels;
    entry.generation = job.generation;
    entry.dirty = this.staleInFlightKeys.has(job.key);
    entry.lastUsed = ++this.lruTick;
  }

  private evictOldTiles(): void {
    if (this.tiles.size <= MAX_CACHED_TILES) return;
    const entries = Array.from(this.tiles.values()).sort(
      (a, b) => a.lastUsed - b.lastUsed
    );
    const excess = this.tiles.size - MAX_CACHED_TILES;
    for (let i = 0; i < excess; i++) {
      this.gl.deleteTexture(entries[i].texture);
      this.tiles.delete(entries[i].key);
    }
  }

  private clearAllTiles(): void {
    for (const entry of this.tiles.values()) {
      this.gl.deleteTexture(entry.texture);
    }
    this.tiles.clear();
    this.clearBeforeTiles();
    this.splitCompareActive = false;
    this.pendingQueue = [];
    this.inFlight.clear();
  }

  private scheduleDraw(): void {
    this.needsDraw = true;
    if (this.rafId === null && !this.destroyed) {
      this.rafId = requestAnimationFrame(this.renderFrame);
    }
  }

  private renderFrame = (ts: number): void => {
    this.rafId = null;
    if (this.destroyed || !this.needsDraw) return;
    this.needsDraw = false;

    if (this.lastRenderTs > 0) {
      const dt = ts - this.lastRenderTs;
      if (dt > 0 && dt < 1000) {
        this.callbacks.onFrameInterval(Math.round(dt * 10) / 10);
      }
    }
    this.lastRenderTs = ts;

    this.drawWebGL();
    this.drawOverlay();
  };

  private drawWebGL(): void {
    const gl = this.gl;
    const physW = this.glCanvas.width;
    const physH = this.glCanvas.height;

    gl.viewport(0, 0, physW, physH);
    // Neutral surround distinct from transparency checkerboard (#18191B dark / #E1E4E8 light)
    const themeAttr = document.documentElement.dataset.theme;
    const isLight =
      themeAttr === "light" ||
      (themeAttr !== "dark" &&
        window.matchMedia &&
        window.matchMedia("(prefers-color-scheme: light)").matches);
    if (isLight) {
      gl.clearColor(0.894, 0.902, 0.918, 1.0);
    } else {
      gl.clearColor(0.078, 0.082, 0.09, 1.0);
    }
    gl.clear(gl.COLOR_BUFFER_BIT);

    if (!this.doc) return;

    const doc = this.doc;
    const docRectX = this.panX * this.dpr;
    const docRectY = this.panY * this.dpr;
    const docRectW = doc.width * this.zoom * this.dpr;
    const docRectH = doc.height * this.zoom * this.dpr;

    gl.bindVertexArray(this.quadVao);

    // 1. Transparency checkerboard or view-only inspection backdrop within document bounds
    gl.disable(gl.BLEND);
    gl.useProgram(this.checkerProg);
    gl.uniform4f(
      gl.getUniformLocation(this.checkerProg, "u_rect"),
      docRectX,
      docRectY,
      docRectW,
      docRectH
    );
    gl.uniform2f(
      gl.getUniformLocation(this.checkerProg, "u_viewport"),
      physW,
      physH
    );
    gl.uniform2f(
      gl.getUniformLocation(this.checkerProg, "u_docSize"),
      doc.width,
      doc.height
    );
    gl.uniform1f(
      gl.getUniformLocation(this.checkerProg, "u_zoom"),
      this.zoom * this.dpr
    );
    if (this.backdrop === "checker") {
      gl.uniform1i(gl.getUniformLocation(this.checkerProg, "u_backdropMode"), 0);
      gl.uniform3f(gl.getUniformLocation(this.checkerProg, "u_backdropColor"), 0, 0, 0);
    } else {
      gl.uniform1i(gl.getUniformLocation(this.checkerProg, "u_backdropMode"), 1);
      if (this.backdrop === "white") {
        gl.uniform3f(gl.getUniformLocation(this.checkerProg, "u_backdropColor"), 1, 1, 1);
      } else if (this.backdrop === "black") {
        gl.uniform3f(gl.getUniformLocation(this.checkerProg, "u_backdropColor"), 0, 0, 0);
      } else {
        const hex = this.garmentHex.replace(/^#/, "");
        const r = parseInt(hex.slice(0, 2), 16) / 255 || 0.18;
        const g = parseInt(hex.slice(2, 4), 16) / 255 || 0.29;
        const b = parseInt(hex.slice(4, 6), 16) / 255 || 0.24;
        gl.uniform3f(gl.getUniformLocation(this.checkerProg, "u_backdropColor"), r, g, b);
      }
    }
    gl.drawArrays(gl.TRIANGLES, 0, 6);

    // 2. Real GIMP projection tiles blended over checkerboard
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(
      gl.SRC_ALPHA,
      gl.ONE_MINUS_SRC_ALPHA,
      gl.ONE,
      gl.ONE_MINUS_SRC_ALPHA
    );

    gl.useProgram(this.tileProg);
    const uRect = gl.getUniformLocation(this.tileProg, "u_rect");
    const uViewport = gl.getUniformLocation(this.tileProg, "u_viewport");
    const uTex = gl.getUniformLocation(this.tileProg, "u_tex");
    const uClipping = gl.getUniformLocation(this.tileProg, "u_clipping");
    const uExposureEv = gl.getUniformLocation(this.tileProg, "u_exposureEv");
    const uGamutWarn = gl.getUniformLocation(this.tileProg, "u_gamutWarn");
    gl.uniform2f(uViewport, physW, physH);
    gl.uniform1i(uTex, 0);
    gl.uniform1i(uClipping, this.showClippingOverlay ? 1 : 0);
    gl.uniform1f(uExposureEv, this.hdrExposureEv);
    gl.uniform1i(uGamutWarn, this.showGamutWarning ? 1 : 0);
    gl.activeTexture(gl.TEXTURE0);

    const activeScale = chooseScaleTier(this.zoom);
    const filter = this.zoom >= 2.0 ? gl.NEAREST : gl.LINEAR;

    // Draw fallback scales first, then active scale on top
    const drawScalePass = (source: Map<string, CachedTile>, matchActive: boolean) => {
      for (const tile of source.values()) {
        if (tile.incarnation !== doc.incarnation) continue;
        const isActiveTier = Math.abs(tile.scale - activeScale) < 0.001;
        if (isActiveTier !== matchActive) continue;

        const docX = (tile.tx * TILE_SIZE) / tile.scale;
        const docY = (tile.ty * TILE_SIZE) / tile.scale;
        const docW = tile.width / tile.scale;
        const docH = tile.height / tile.scale;

        const sx = (this.panX + docX * this.zoom) * this.dpr;
        const sy = (this.panY + docY * this.zoom) * this.dpr;
        const sw = docW * this.zoom * this.dpr;
        const sh = docH * this.zoom * this.dpr;

        gl.bindTexture(gl.TEXTURE_2D, tile.texture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
        if (this.wrapAroundMode) {
          const stepX = doc.width * this.zoom * this.dpr;
          const stepY = doc.height * this.zoom * this.dpr;
          for (let oy = -1; oy <= 1; oy++) {
            for (let ox = -1; ox <= 1; ox++) {
              gl.uniform4f(uRect, sx + ox * stepX, sy + oy * stepY, sw, sh);
              gl.drawArrays(gl.TRIANGLES, 0, 6);
            }
          }
        } else {
          gl.uniform4f(uRect, sx, sy, sw, sh);
          gl.drawArrays(gl.TRIANGLES, 0, 6);
        }
      }
    };

    if (this.splitCompareActive && this.beforeTiles.size > 0) {
      const splitPhysX = Math.max(
        0,
        Math.min(physW, Math.round(this.splitRatio * this.cssWidth * this.dpr))
      );
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(0, 0, splitPhysX, physH);
      drawScalePass(this.beforeTiles, false);
      drawScalePass(this.beforeTiles, true);
      gl.scissor(splitPhysX, 0, Math.max(0, physW - splitPhysX), physH);
      drawScalePass(this.tiles, false);
      drawScalePass(this.tiles, true);
      gl.disable(gl.SCISSOR_TEST);
    } else {
      drawScalePass(this.tiles, false);
      drawScalePass(this.tiles, true);
    }
    gl.bindVertexArray(null);
  }

  private drawOverlay(): void {
    const ctx = this.overlayCtx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.cssWidth, this.cssHeight);

    if (!this.doc) return;

    // Subtle document elevation halo + crisp hairline frame
    const dx = Math.round(this.panX) + 0.5;
    const dy = Math.round(this.panY) + 0.5;
    const dw = Math.round(this.doc.width * this.zoom);
    const dh = Math.round(this.doc.height * this.zoom);
    ctx.save();
    ctx.strokeStyle = "rgba(0, 0, 0, 0.42)";
    ctx.lineWidth = 1;
    ctx.shadowColor = "rgba(0, 0, 0, 0.45)";
    ctx.shadowBlur = 22;
    ctx.shadowOffsetY = 6;
    ctx.strokeRect(dx - 0.5, dy - 0.5, dw + 1, dh + 1);
    ctx.restore();

    ctx.strokeStyle = "rgba(241, 243, 245, 0.18)";
    ctx.lineWidth = 1;
    ctx.strokeRect(dx, dy, dw, dh);

    // Figma / Photoshop Smart Move snap alignment guides + live distance badges
    if (
      this.isMoving &&
      (this.snapGuideX !== null || this.snapGuideY !== null || this.snapBadges.length > 0)
    ) {
      ctx.save();
      ctx.strokeStyle = "#f43f5e";
      ctx.lineWidth = 1;
      if (this.snapGuideX !== null) {
        const gx = Math.round(this.panX + this.snapGuideX * this.zoom) + 0.5;
        ctx.beginPath();
        ctx.moveTo(gx, Math.max(0, dy - 28));
        ctx.lineTo(gx, Math.min(this.cssHeight, dy + dh + 28));
        ctx.stroke();
      }
      if (this.snapGuideY !== null) {
        const gy = Math.round(this.panY + this.snapGuideY * this.zoom) + 0.5;
        ctx.beginPath();
        ctx.moveTo(Math.max(0, dx - 28), gy);
        ctx.lineTo(Math.min(this.cssWidth, dx + dw + 28), gy);
        ctx.stroke();
      }
      ctx.font = "600 10px -apple-system, BlinkMacSystemFont, sans-serif";
      for (const badge of this.snapBadges) {
        const sx1 = this.panX + badge.x1 * this.zoom;
        const sy1 = this.panY + badge.y1 * this.zoom;
        const sx2 = this.panX + badge.x2 * this.zoom;
        const sy2 = this.panY + badge.y2 * this.zoom;
        ctx.strokeStyle = "#f43f5e";
        ctx.beginPath();
        ctx.moveTo(sx1, sy1);
        ctx.lineTo(sx2, sy2);
        ctx.stroke();
        const midX = (sx1 + sx2) * 0.5;
        const midY = (sy1 + sy2) * 0.5;
        const text = `${badge.px}`;
        const tw = Math.max(20, ctx.measureText(text).width + 10);
        ctx.fillStyle = "#f43f5e";
        ctx.beginPath();
        ctx.roundRect(midX - tw * 0.5, midY - 8, tw, 16, 4);
        ctx.fill();
        ctx.fillStyle = "#ffffff";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(text, midX, midY + 0.5);
      }
      ctx.restore();
    }

    // Hover layer outline + Figma-style identification pill in Select/Transform mode
    if (
      this.tool === "move" &&
      this.hoveredLayer &&
      !this.isMoving &&
      !this.isResizingLayer &&
      !this.isMovingSelection
    ) {
      const hx = this.panX + this.hoveredLayer.x * this.zoom;
      const hy = this.panY + this.hoveredLayer.y * this.zoom;
      const hw = this.hoveredLayer.width * this.zoom;
      const hh = this.hoveredLayer.height * this.zoom;
      ctx.save();
      ctx.strokeStyle = "rgba(94, 163, 255, 0.78)";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(hx + 0.5, hy + 0.5, hw, hh);
      const kindTag =
        this.hoveredLayer.kind === "text"
          ? "Text"
          : this.hoveredLayer.kind === "link"
          ? "Linked"
          : "Layer";
      const label = `${kindTag} · ${this.hoveredLayer.name}`;
      ctx.font = "500 11px -apple-system, BlinkMacSystemFont, sans-serif";
      const tw = ctx.measureText(label).width + 14;
      const py = Math.max(8, hy - 22);
      ctx.fillStyle = "rgba(20, 24, 32, 0.9)";
      ctx.beginPath();
      ctx.roundRect(hx, py, tw, 18, 5);
      ctx.fill();
      ctx.strokeStyle = "rgba(94, 163, 255, 0.55)";
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = "#DCEBFF";
      ctx.fillText(label, hx + 7, py + 12.5);
      ctx.restore();
    }

    // Active layer transform bounding box + 8 handles (Select/Transform) or subtle dashed bounds
    const displayBounds =
      this.isResizingLayer && this.resizePreviewBounds
        ? this.resizePreviewBounds
        : this.activeLayerBounds
        ? {
            x: this.activeLayerBounds.x + this.moveDeltaX,
            y: this.activeLayerBounds.y + this.moveDeltaY,
            width: this.activeLayerBounds.width,
            height: this.activeLayerBounds.height,
          }
        : null;

    if (displayBounds) {
      const lx = this.panX + displayBounds.x * this.zoom;
      const ly = this.panY + displayBounds.y * this.zoom;
      const lw = displayBounds.width * this.zoom;
      const lh = displayBounds.height * this.zoom;
      const isSelectTool = this.tool === "move";
      ctx.save();
      if (isSelectTool) {
        ctx.strokeStyle =
          this.isMoving || this.isResizingLayer
            ? "#5EA3FF"
            : "rgba(94, 163, 255, 0.88)";
        ctx.lineWidth = this.isMoving || this.isResizingLayer ? 1.5 : 1.25;
        ctx.strokeRect(lx + 0.5, ly + 0.5, lw, lh);

        // Draw 8 transform handles when layer can be resized
        if (this.activeLayerResizable && !this.isMoving) {
          const pts: Array<[number, number]> = [
            [lx, ly],
            [lx + lw, ly],
            [lx, ly + lh],
            [lx + lw, ly + lh],
          ];
          if (lw > 28) {
            pts.push([lx + lw * 0.5, ly], [lx + lw * 0.5, ly + lh]);
          }
          if (lh > 28) {
            pts.push([lx, ly + lh * 0.5], [lx + lw, ly + lh * 0.5]);
          }
          const hs = 8;
          for (const [px, py] of pts) {
            ctx.fillStyle = "#FFFFFF";
            ctx.strokeStyle = "#2E7CF6";
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.roundRect(px - hs * 0.5, py - hs * 0.5, hs, hs, 2);
            ctx.fill();
            ctx.stroke();
          }
        }
      } else {
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = "rgba(145, 191, 255, 0.35)";
        ctx.lineWidth = 1;
        ctx.strokeRect(lx + 0.5, ly + 0.5, lw, lh);
      }

      if (this.isRotatingLayer) {
        const cx = lx + lw * 0.5;
        const cy = ly + lh * 0.5;
        const rad = (this.rotateDeltaDeg * Math.PI) / 180;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate(rad);
        ctx.strokeStyle = "#5EA3FF";
        ctx.lineWidth = 1.6;
        ctx.setLineDash([5, 3]);
        ctx.strokeRect(-lw * 0.5, -lh * 0.5, lw, lh);
        ctx.setLineDash([]);
        ctx.strokeStyle = "rgba(255,255,255,0.8)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(-6, 0);
        ctx.lineTo(6, 0);
        ctx.moveTo(0, -6);
        ctx.lineTo(0, 6);
        ctx.stroke();
        ctx.restore();

        const sign = this.rotateDeltaDeg > 0 ? "+" : "";
        const badge = `${sign}${this.rotateDeltaDeg.toFixed(1)}°`;
        ctx.font = "600 12px -apple-system, BlinkMacSystemFont, sans-serif";
        const tw = ctx.measureText(badge).width + 18;
        const bx = cx - tw * 0.5;
        const by = Math.max(8, ly - 32);
        ctx.fillStyle = "rgba(18, 22, 30, 0.94)";
        ctx.beginPath();
        ctx.roundRect(bx, by, tw, 24, 7);
        ctx.fill();
        ctx.strokeStyle = "rgba(94, 163, 255, 0.65)";
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = "#F1F3F5";
        ctx.fillText(badge, bx + 9, by + 16);
      } else if (this.hoveredRotateCorner && this.cursorDocX !== null && this.cursorDocY !== null) {
        const mx = this.panX + this.cursorDocX * this.zoom;
        const my = this.panY + this.cursorDocY * this.zoom;
        ctx.save();
        ctx.strokeStyle = "rgba(94, 163, 255, 0.92)";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(mx, my, 9, -Math.PI * 0.75, Math.PI * 0.15);
        ctx.stroke();
        ctx.restore();
      }

      if (this.isResizingLayer && this.resizeOriginBounds) {
        const pctW = Math.round(
          (displayBounds.width / Math.max(1, this.resizeOriginBounds.width)) * 100
        );
        const badge = `${displayBounds.width} × ${displayBounds.height} px (${pctW}%)`;
        ctx.font = "500 12px -apple-system, BlinkMacSystemFont, sans-serif";
        const tw = ctx.measureText(badge).width + 16;
        const by = Math.max(6, ly - 28);
        ctx.fillStyle = "rgba(18, 22, 30, 0.94)";
        ctx.beginPath();
        ctx.roundRect(lx, by, tw, 22, 6);
        ctx.fill();
        ctx.strokeStyle = "rgba(94, 163, 255, 0.55)";
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = "#F1F3F5";
        ctx.fillText(badge, lx + 8, by + 15);
      } else if (this.isMoving && (this.moveDeltaX !== 0 || this.moveDeltaY !== 0)) {
        const prefix = this.moveDuplicateMode ? "COPY · " : "";
        const badge = `${prefix}${this.moveDeltaX >= 0 ? "+" : ""}${this.moveDeltaX}, ${
          this.moveDeltaY >= 0 ? "+" : ""
        }${this.moveDeltaY} px`;
        ctx.font = "500 12px -apple-system, BlinkMacSystemFont, sans-serif";
        const tw = ctx.measureText(badge).width + 16;
        const by = Math.max(6, ly - 28);
        ctx.fillStyle = this.moveDuplicateMode
          ? "rgba(23, 58, 94, 0.94)"
          : "rgba(18, 22, 30, 0.92)";
        ctx.beginPath();
        ctx.roundRect(lx, by, tw, 22, 6);
        ctx.fill();
        ctx.fillStyle = "#F1F3F5";
        ctx.fillText(badge, lx + 8, by + 15);
      }
      ctx.restore();
    }

    // Live interactive first-class Shape preview
    if (this.isDrawingShape) {
      const g = this.computeShapeGeometry();
      const sx = this.panX + g.x * this.zoom;
      const sy = this.panY + g.y * this.zoom;
      const sw = g.width * this.zoom;
      const sh = g.height * this.zoom;
      const sx1 = this.panX + g.x1 * this.zoom;
      const sy1 = this.panY + g.y1 * this.zoom;
      const sx2 = this.panX + g.x2 * this.zoom;
      const sy2 = this.panY + g.y2 * this.zoom;
      const cfg = this.shapeConfig;
      ctx.save();
      if (cfg.kind === "rect" || cfg.kind === "rounded-rect") {
        const r =
          cfg.kind === "rounded-rect"
            ? Math.min(cfg.cornerRadius * this.zoom, Math.min(sw, sh) * 0.5)
            : 0;
        ctx.beginPath();
        ctx.roundRect(sx, sy, sw, sh, r);
        if (cfg.fillEnabled) {
          ctx.fillStyle = cfg.fillHex;
          ctx.globalAlpha = 0.72;
          ctx.fill();
          ctx.globalAlpha = 1;
        }
        if (cfg.strokeEnabled) {
          ctx.strokeStyle = cfg.strokeHex;
          ctx.lineWidth = Math.max(1, cfg.strokeWidth * this.zoom);
          ctx.stroke();
        }
      } else if (cfg.kind === "ellipse") {
        ctx.beginPath();
        ctx.ellipse(
          sx + sw * 0.5,
          sy + sh * 0.5,
          Math.max(1, sw * 0.5),
          Math.max(1, sh * 0.5),
          0,
          0,
          Math.PI * 2
        );
        if (cfg.fillEnabled) {
          ctx.fillStyle = cfg.fillHex;
          ctx.globalAlpha = 0.72;
          ctx.fill();
          ctx.globalAlpha = 1;
        }
        if (cfg.strokeEnabled) {
          ctx.strokeStyle = cfg.strokeHex;
          ctx.lineWidth = Math.max(1, cfg.strokeWidth * this.zoom);
          ctx.stroke();
        }
      } else {
        const angle = Math.atan2(sy2 - sy1, sx2 - sx1);
        const lw = Math.max(1.5, cfg.strokeWidth * this.zoom);
        const head = Math.max(10, lw * 3.4);
        ctx.strokeStyle = cfg.strokeEnabled ? cfg.strokeHex : cfg.fillHex;
        ctx.fillStyle = cfg.strokeEnabled ? cfg.strokeHex : cfg.fillHex;
        ctx.lineWidth = lw;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(sx1, sy1);
        ctx.lineTo(
          cfg.kind === "arrow" ? sx2 - Math.cos(angle) * head * 0.65 : sx2,
          cfg.kind === "arrow" ? sy2 - Math.sin(angle) * head * 0.65 : sy2
        );
        ctx.stroke();
        if (cfg.kind === "arrow") {
          ctx.beginPath();
          ctx.moveTo(sx2, sy2);
          ctx.lineTo(sx2 - head * Math.cos(angle - 0.44), sy2 - head * Math.sin(angle - 0.44));
          ctx.lineTo(sx2 - head * Math.cos(angle + 0.44), sy2 - head * Math.sin(angle + 0.44));
          ctx.closePath();
          ctx.fill();
        }
      }
      const badge = `${g.width} × ${g.height} px`;
      ctx.font = "500 12px -apple-system, BlinkMacSystemFont, sans-serif";
      const tw = ctx.measureText(badge).width + 16;
      const by = Math.max(6, sy - 28);
      ctx.fillStyle = "rgba(18, 22, 30, 0.92)";
      ctx.beginPath();
      ctx.roundRect(sx, by, tw, 22, 6);
      ctx.fill();
      ctx.fillStyle = "#F1F3F5";
      ctx.fillText(badge, sx + 8, by + 15);
      ctx.restore();
    }

    // Live coordinate badge when actively dragging selected pixels / selection outline
    if (
      this.isMovingSelection &&
      this.selectionRect &&
      (this.moveSelectionDeltaX !== 0 || this.moveSelectionDeltaY !== 0)
    ) {
      const mx = this.panX + (this.selectionRect.x + this.moveSelectionDeltaX) * this.zoom;
      const my = this.panY + (this.selectionRect.y + this.moveSelectionDeltaY) * this.zoom;
      ctx.save();
      const badge = `${this.moveSelectionOutlineOnly ? "Move Outline" : "Move Pixels"} (${
        this.moveSelectionDeltaX >= 0 ? "+" : ""
      }${this.moveSelectionDeltaX}, ${this.moveSelectionDeltaY >= 0 ? "+" : ""}${
        this.moveSelectionDeltaY
      } px)`;
      ctx.font = "500 12px -apple-system, BlinkMacSystemFont, sans-serif";
      const tw = ctx.measureText(badge).width + 16;
      const by = Math.max(6, my - 28);
      ctx.fillStyle = "rgba(18, 22, 30, 0.94)";
      ctx.beginPath();
      ctx.roundRect(mx, by, tw, 22, 6);
      ctx.fill();
      ctx.fillStyle = this.moveSelectionOutlineOnly ? "#FFD086" : "#86EFAC";
      ctx.fillText(badge, mx + 8, by + 15);
      ctx.restore();
    }

    // Ephemeral in-flight stroke centerline guide
    if (this.provisionalStroke.length > 1) {
      ctx.save();
      ctx.strokeStyle = "rgba(145, 191, 255, 0.65)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      const first = this.provisionalStroke[0];
      ctx.moveTo(
        this.panX + first.x * this.zoom,
        this.panY + first.y * this.zoom
      );
      for (let i = 1; i < this.provisionalStroke.length; i++) {
        const p = this.provisionalStroke[i];
        ctx.lineTo(this.panX + p.x * this.zoom, this.panY + p.y * this.zoom);
      }
      ctx.stroke();
      ctx.restore();
    }

    // Authentic Photoshop Animated Marching Ants (1.25px alternating black/white [4,4] dashes)
    const strokeMarchingAnts = () => {
      ctx.lineWidth = 1.25;
      ctx.lineCap = "butt";
      ctx.lineJoin = "miter";
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = "#000000";
      ctx.lineDashOffset = -this.antsOffset;
      ctx.stroke();
      ctx.strokeStyle = "#FFFFFF";
      ctx.lineDashOffset = -this.antsOffset + 4;
      ctx.stroke();
    };

    const drawMarquee = (rx: number, ry: number, rw: number, rh: number) => {
      const sx = Math.round(this.panX + rx * this.zoom) + 0.5;
      const sy = Math.round(this.panY + ry * this.zoom) + 0.5;
      const sw = Math.max(1, Math.round(rw * this.zoom));
      const sh = Math.max(1, Math.round(rh * this.zoom));
      ctx.save();
      ctx.beginPath();
      ctx.rect(sx, sy, sw, sh);
      strokeMarchingAnts();
      ctx.restore();
    };

    const replacingExistingSelection =
      (this.isRectSelecting || this.isLassoSelecting) && this.activeSelectionOp === "replace";

    if (
      !replacingExistingSelection &&
      this.selectionRect &&
      this.selectionRect.width > 0 &&
      this.selectionRect.height > 0
    ) {
      const shiftX = this.isMovingSelection ? this.moveSelectionDeltaX : 0;
      const shiftY = this.isMovingSelection ? this.moveSelectionDeltaY : 0;
      if (this.selectionShape?.kind === "ellipse") {
        const sh = this.selectionShape;
        ctx.save();
        ctx.beginPath();
        ctx.ellipse(
          this.panX + (sh.x + shiftX + sh.width * 0.5) * this.zoom,
          this.panY + (sh.y + shiftY + sh.height * 0.5) * this.zoom,
          Math.max(1, sh.width * 0.5 * this.zoom),
          Math.max(1, sh.height * 0.5 * this.zoom),
          0,
          0,
          Math.PI * 2
        );
        strokeMarchingAnts();
        ctx.restore();
      } else if (this.selectionShape?.kind === "polygon" && this.selectionShape.points.length >= 3) {
        ctx.save();
        ctx.beginPath();
        this.selectionShape.points.forEach((p, idx) => {
          const px = this.panX + (p.x + shiftX) * this.zoom;
          const py = this.panY + (p.y + shiftY) * this.zoom;
          if (idx === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.closePath();
        strokeMarchingAnts();
        ctx.restore();
      } else {
        drawMarquee(
          this.selectionRect.x + shiftX,
          this.selectionRect.y + shiftY,
          this.selectionRect.width,
          this.selectionRect.height
        );
      }
    }
    if (this.isRectSelecting) {
      const rx = Math.min(this.rectStartDocX, this.rectCurDocX);
      const ry = Math.min(this.rectStartDocY, this.rectCurDocY);
      const rw = Math.abs(this.rectCurDocX - this.rectStartDocX);
      const rh = Math.abs(this.rectCurDocY - this.rectStartDocY);
      if (this.isEllipseSelect) {
        ctx.save();
        ctx.beginPath();
        ctx.ellipse(
          this.panX + (rx + rw * 0.5) * this.zoom,
          this.panY + (ry + rh * 0.5) * this.zoom,
          Math.max(1, rw * 0.5 * this.zoom),
          Math.max(1, rh * 0.5 * this.zoom),
          0,
          0,
          Math.PI * 2
        );
        ctx.fillStyle = "rgba(94, 163, 255, 0.08)";
        ctx.fill();
        strokeMarchingAnts();
        ctx.restore();
      } else {
        drawMarquee(rx, ry, rw, rh);
      }
    }

    // Live Polygonal Lasso draft overlay with animated marching ants & vertex nodes
    if (this.polyLassoPoints.length > 0) {
      ctx.save();
      ctx.beginPath();
      this.polyLassoPoints.forEach((p, idx) => {
        const px = this.panX + p.x * this.zoom;
        const py = this.panY + p.y * this.zoom;
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      if (this.polyLassoCursor) {
        ctx.lineTo(
          this.panX + this.polyLassoCursor.x * this.zoom,
          this.panY + this.polyLassoCursor.y * this.zoom
        );
      }
      strokeMarchingAnts();
      ctx.setLineDash([]);
      this.polyLassoPoints.forEach((p, idx) => {
        const px = this.panX + p.x * this.zoom;
        const py = this.panY + p.y * this.zoom;
        ctx.beginPath();
        ctx.arc(px, py, idx === 0 ? 5 : 3.5, 0, Math.PI * 2);
        ctx.fillStyle = idx === 0 ? "#5EA3FF" : "#FFFFFF";
        ctx.fill();
        ctx.strokeStyle = "#0F172A";
        ctx.lineWidth = 1.25;
        ctx.stroke();
      });
      ctx.restore();
    }

    // Live Gradient drag rubber-band vector + endpoint rings
    if (this.isDraggingGradient && this.gradientStart && this.gradientEnd) {
      const sx = this.panX + this.gradientStart.x * this.zoom;
      const sy = this.panY + this.gradientStart.y * this.zoom;
      const ex = this.panX + this.gradientEnd.x * this.zoom;
      const ey = this.panY + this.gradientEnd.y * this.zoom;
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      ctx.strokeStyle = "rgba(0, 0, 0, 0.72)";
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.strokeStyle = "#FFFFFF";
      ctx.lineWidth = 1.5;
      ctx.stroke();
      for (const [cx, cy, r] of [
        [sx, sy, 6],
        [ex, ey, 5],
      ] as const) {
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fillStyle = "#5EA3FF";
        ctx.fill();
        ctx.strokeStyle = "#FFFFFF";
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      ctx.restore();
    }

    // Live freehand Lasso polygon overlay with animated marching ants
    if (this.isLassoSelecting && this.lassoPoints.length > 1) {
      ctx.save();
      ctx.beginPath();
      this.lassoPoints.forEach((p, idx) => {
        const px = this.panX + p.x * this.zoom;
        const py = this.panY + p.y * this.zoom;
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.closePath();
      ctx.fillStyle = "rgba(94, 163, 255, 0.08)";
      ctx.fill();
      strokeMarchingAnts();
      ctx.restore();
    }

    // Real-time Before / After Split-Screen Wipe divider + pills
    if (this.splitCompareActive) {
      const splitX = Math.round(this.splitRatio * this.cssWidth) + 0.5;
      const midY = this.cssHeight * 0.5;
      ctx.save();
      // Luminous hairline divider
      ctx.strokeStyle = "rgba(0, 0, 0, 0.55)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(splitX, 0);
      ctx.lineTo(splitX, this.cssHeight);
      ctx.stroke();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.92)";
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(splitX, 0);
      ctx.lineTo(splitX, this.cssHeight);
      ctx.stroke();

      // Machined circular drag puck
      ctx.fillStyle = "rgba(22, 26, 34, 0.94)";
      ctx.beginPath();
      ctx.arc(splitX, midY, 17, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(255, 255, 255, 0.48)";
      ctx.lineWidth = 1.25;
      ctx.stroke();
      ctx.fillStyle = "#F1F3F5";
      ctx.beginPath();
      ctx.moveTo(splitX - 9, midY);
      ctx.lineTo(splitX - 4, midY - 4);
      ctx.lineTo(splitX - 4, midY + 4);
      ctx.closePath();
      ctx.moveTo(splitX + 9, midY);
      ctx.lineTo(splitX + 4, midY - 4);
      ctx.lineTo(splitX + 4, midY + 4);
      ctx.closePath();
      ctx.fill();

      // BEFORE / AFTER labels
      ctx.font = "600 10px -apple-system, BlinkMacSystemFont, sans-serif";
      const pillY = Math.max(76, dy + 14);
      const drawSplitPill = (text: string, x: number) => {
        const w = ctx.measureText(text).width + 16;
        ctx.fillStyle = "rgba(18, 21, 28, 0.88)";
        ctx.beginPath();
        ctx.roundRect(x, pillY, w, 20, 999);
        ctx.fill();
        ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = "#E8ECF3";
        ctx.fillText(text, x + 8, pillY + 13.5);
      };
      if (splitX > 100) drawSplitPill("BEFORE", splitX - 66);
      if (splitX < this.cssWidth - 100) drawSplitPill("AFTER", splitX + 12);
      ctx.restore();
    }

    // Interactive Crop & Generative Expand overlay: outside dimming + expand glow + rule-of-thirds + badge
    if (this.cropRect && this.tool === "crop") {
      const cx = this.panX + this.cropRect.x * this.zoom;
      const cy = this.panY + this.cropRect.y * this.zoom;
      const cw = this.cropRect.width * this.zoom;
      const ch = this.cropRect.height * this.zoom;
      const isExpand =
        this.cropRect.x < 0 ||
        this.cropRect.y < 0 ||
        this.cropRect.x + this.cropRect.width > this.doc.width ||
        this.cropRect.y + this.cropRect.height > this.doc.height;

      ctx.save();
      if (isExpand) {
        // Highlight new outpaint expansion border zone in luminous violet
        ctx.fillStyle = "rgba(139, 92, 246, 0.22)";
        ctx.beginPath();
        ctx.rect(cx, cy, cw, ch);
        ctx.rect(dx, dy, dw, dh);
        ctx.fill("evenodd");
      } else {
        ctx.fillStyle = "rgba(0, 0, 0, 0.56)";
        ctx.beginPath();
        ctx.rect(dx, dy, dw, dh);
        ctx.rect(cx, cy, cw, ch);
        ctx.fill("evenodd");
      }

      ctx.strokeStyle = isExpand ? "#a78bfa" : "#91BFFF";
      ctx.lineWidth = isExpand ? 2 : 1.5;
      ctx.strokeRect(cx + 0.5, cy + 0.5, cw, ch);

      // Rule of thirds
      ctx.strokeStyle = isExpand ? "rgba(196, 181, 253, 0.35)" : "rgba(241, 243, 245, 0.32)";
      ctx.lineWidth = 1;
      for (let i = 1; i <= 2; i++) {
        ctx.beginPath();
        ctx.moveTo(cx + (cw * i) / 3, cy);
        ctx.lineTo(cx + (cw * i) / 3, cy + ch);
        ctx.moveTo(cx, cy + (ch * i) / 3);
        ctx.lineTo(cx + cw, cy + (ch * i) / 3);
        ctx.stroke();
      }

      // Machined L-bracket corner handles + mid-edge bars
      const arm = Math.min(16, Math.max(8, Math.min(cw, ch) * 0.2));
      ctx.strokeStyle = "#FFFFFF";
      ctx.lineWidth = 3;
      ctx.lineCap = "square";
      ctx.beginPath();
      // NW
      ctx.moveTo(cx, cy + arm); ctx.lineTo(cx, cy); ctx.lineTo(cx + arm, cy);
      // NE
      ctx.moveTo(cx + cw - arm, cy); ctx.lineTo(cx + cw, cy); ctx.lineTo(cx + cw, cy + arm);
      // SW
      ctx.moveTo(cx, cy + ch - arm); ctx.lineTo(cx, cy + ch); ctx.lineTo(cx + arm, cy + ch);
      // SE
      ctx.moveTo(cx + cw - arm, cy + ch); ctx.lineTo(cx + cw, cy + ch); ctx.lineTo(cx + cw, cy + ch - arm);
      // Mid-edge grips
      if (cw > 48) {
        ctx.moveTo(cx + cw * 0.5 - 8, cy); ctx.lineTo(cx + cw * 0.5 + 8, cy);
        ctx.moveTo(cx + cw * 0.5 - 8, cy + ch); ctx.lineTo(cx + cw * 0.5 + 8, cy + ch);
      }
      if (ch > 48) {
        ctx.moveTo(cx, cy + ch * 0.5 - 8); ctx.lineTo(cx, cy + ch * 0.5 + 8);
        ctx.moveTo(cx + cw, cy + ch * 0.5 - 8); ctx.lineTo(cx + cw, cy + ch * 0.5 + 8);
      }
      ctx.stroke();

      const badge = isExpand
        ? `✦ EXPAND · ${this.cropRect.width} × ${this.cropRect.height} px`
        : `${this.cropRect.width} × ${this.cropRect.height} px`;
      ctx.font = "600 12px -apple-system, BlinkMacSystemFont, sans-serif";
      const tw = ctx.measureText(badge).width + 18;
      const bx = cx;
      const by = Math.max(6, cy - 28);
      ctx.fillStyle = isExpand ? "rgba(76, 29, 149, 0.92)" : "rgba(20, 21, 23, 0.92)";
      ctx.beginPath();
      ctx.roundRect(bx, by, tw, 22, 6);
      ctx.fill();
      ctx.strokeStyle = isExpand ? "rgba(196, 181, 253, 0.65)" : "rgba(241, 243, 245, 0.16)";
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = "#F8FAFC";
      ctx.fillText(badge, bx + 9, by + 15);
      ctx.restore();
    }

    // Clone / Heal source crosshair overlay
    if ((this.tool === "clone" || this.tool === "heal") && this.cloneSource) {
      const sx = this.panX + this.cloneSource.x * this.zoom;
      const sy = this.panY + this.cloneSource.y * this.zoom;
      ctx.save();
      ctx.strokeStyle = "#FFD086";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(sx, sy, 7, 0, Math.PI * 2);
      ctx.moveTo(sx - 11, sy);
      ctx.lineTo(sx + 11, sy);
      ctx.moveTo(sx, sy - 11);
      ctx.lineTo(sx, sy + 11);
      ctx.stroke();
      ctx.restore();
    }

    // Pen tool draft Bezier path preview overlay
    if (this.draftPathPoints.length > 0) {
      ctx.save();
      ctx.strokeStyle = "#91BFFF";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      this.draftPathPoints.forEach((p, idx) => {
        const px = this.panX + p.x * this.zoom;
        const py = this.panY + p.y * this.zoom;
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
      for (const p of this.draftPathPoints) {
        const px = this.panX + p.x * this.zoom;
        const py = this.panY + p.y * this.zoom;
        ctx.fillStyle = "#FFFFFF";
        ctx.strokeStyle = "#18191B";
        ctx.fillRect(px - 3, py - 3, 6, 6);
        ctx.strokeRect(px - 3, py - 3, 6, 6);
      }
      ctx.restore();
    }

    // Brush / Eraser / Pencil / Clone / Heal / Dodge / Burn / Smudge size outline + center indicator
    // Hide the brush ring while Option is invoking Quick Eyedropper; render a gold sampling ring for Clone/Heal.
    if (
      (this.tool === "brush" ||
        this.tool === "eraser" ||
        this.tool === "pencil" ||
        this.tool === "clone" ||
        this.tool === "heal" ||
        this.tool === "dodge" ||
        this.tool === "burn" ||
        this.tool === "smudge") &&
      !(this.altMeasureHeld && supportsAltQuickEyedropper(this.tool)) &&
      !this.spaceHeld &&
      !this.isPanning &&
      this.cursorDocX !== null &&
      this.cursorDocY !== null
    ) {
      const cx = this.panX + this.cursorDocX * this.zoom;
      const cy = this.panY + this.cursorDocY * this.zoom;
      const r = Math.max(2, (this.brushSize * this.zoom) * 0.5);
      const isCloneSampleMode =
        (this.tool === "clone" || this.tool === "heal") && this.altMeasureHeld;

      ctx.save();
      if (isCloneSampleMode) {
        ctx.strokeStyle = "rgba(0, 0, 0, 0.78)";
        ctx.lineWidth = 2.4;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(8, r), 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = "#FBBF24";
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(cx, cy, Math.max(8, r), 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        const tag = "SAMPLE";
        ctx.font = "700 9.5px -apple-system, BlinkMacSystemFont, sans-serif";
        const tw = ctx.measureText(tag).width + 10;
        const bx = cx - tw * 0.5;
        const by = cy - Math.max(12, r) - 20;
        ctx.fillStyle = "rgba(15, 23, 42, 0.9)";
        ctx.beginPath();
        ctx.roundRect(bx, by, tw, 16, 4);
        ctx.fill();
        ctx.strokeStyle = "rgba(251, 191, 36, 0.85)";
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = "#FDE68A";
        ctx.fillText(tag, bx + 5, by + 11.5);
      } else {
        ctx.strokeStyle = "rgba(0, 0, 0, 0.72)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = "rgba(241, 243, 245, 0.92)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.stroke();

        // Center dot
        ctx.fillStyle = "#91BFFF";
        ctx.fillRect(cx - 1, cy - 1, 2, 2);
      }
      // Lazy Nezumi weighted pull-string tether when stabilizer active
      if (this.isPainting && this.stabilizer > 0.05) {
        const sx = this.panX + this.stabX * this.zoom;
        const sy = this.panY + this.stabY * this.zoom;
        ctx.strokeStyle = "#38BDF8";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(cx, cy);
        ctx.stroke();
        ctx.fillStyle = "#38BDF8";
        ctx.beginPath();
        ctx.arc(sx, sy, 3, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // Pillar 4: Symmetry & Mandala Axes + Wrap-Around Tile Seam Guide
    if (this.doc && this.symmetryMode !== "off") {
      const cx = this.panX + this.doc.width * 0.5 * this.zoom;
      const cy = this.panY + this.doc.height * 0.5 * this.zoom;
      const x0 = this.panX;
      const y0 = this.panY;
      const x1 = this.panX + this.doc.width * this.zoom;
      const y1 = this.panY + this.doc.height * this.zoom;
      ctx.save();
      ctx.strokeStyle = "rgba(192, 132, 252, 0.78)";
      ctx.lineWidth = 1.25;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      if (this.symmetryMode === "vertical" || this.symmetryMode === "quad") {
        ctx.moveTo(cx, y0);
        ctx.lineTo(cx, y1);
      }
      if (this.symmetryMode === "horizontal" || this.symmetryMode === "quad") {
        ctx.moveTo(x0, cy);
        ctx.lineTo(x1, cy);
      }
      if (this.symmetryMode.startsWith("radial-")) {
        const spokes = Number(this.symmetryMode.split("-")[1]) || 6;
        const rad = Math.hypot(this.doc.width, this.doc.height) * 0.5 * this.zoom;
        for (let i = 0; i < spokes; i++) {
          const a = (i / spokes) * Math.PI * 2;
          ctx.moveTo(cx, cy);
          ctx.lineTo(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad);
        }
      }
      ctx.stroke();
      ctx.restore();
    }
    if (this.doc && this.wrapAroundMode) {
      ctx.save();
      ctx.strokeStyle = "rgba(56, 189, 248, 0.65)";
      ctx.lineWidth = 1.25;
      ctx.setLineDash([5, 5]);
      ctx.strokeRect(
        this.panX + 0.5,
        this.panY + 0.5,
        this.doc.width * this.zoom,
        this.doc.height * this.zoom
      );
      ctx.restore();
    }

    // Pillar 5: Multi-Artboard Frames & Labels on Infinite Canvas
    if (this.doc && this.artboards.length > 0) {
      ctx.save();
      ctx.font = "600 11px -apple-system, BlinkMacSystemFont, sans-serif";
      for (const ab of this.artboards) {
        const ax = this.panX + ab.x * this.zoom;
        const ay = this.panY + ab.y * this.zoom;
        const aw = ab.width * this.zoom;
        const ah = ab.height * this.zoom;
        ctx.strokeStyle = "rgba(96, 165, 250, 0.85)";
        ctx.lineWidth = 1.5;
        ctx.strokeRect(Math.round(ax) + 0.5, Math.round(ay) + 0.5, Math.round(aw), Math.round(ah));
        const tag = `${ab.name} · ${ab.width}×${ab.height}`;
        const tw = ctx.measureText(tag).width;
        ctx.fillStyle = "rgba(15, 23, 42, 0.9)";
        ctx.fillRect(ax, ay - 22, tw + 12, 18);
        ctx.fillStyle = "#93C5FD";
        ctx.fillText(tag, ax + 6, ay - 9);
      }
      ctx.restore();
    }

    // Pillar 5: Figma-Style Live ⌥-Hover Pixel Spacing Readouts
    if (
      this.doc &&
      this.altMeasureHeld &&
      this.tool === "move" &&
      this.activeLayerBounds &&
      !this.isMoving
    ) {
      const a = this.activeLayerBounds;
      const targetBox = this.hoveredLayer ?? {
        x: 0,
        y: 0,
        width: this.doc.width,
        height: this.doc.height,
      };
      const drawMeasure = (x1: number, y1: number, x2: number, y2: number, pxVal: number) => {
        if (pxVal <= 0) return;
        const sx1 = this.panX + x1 * this.zoom;
        const sy1 = this.panY + y1 * this.zoom;
        const sx2 = this.panX + x2 * this.zoom;
        const sy2 = this.panY + y2 * this.zoom;
        ctx.strokeStyle = "#F43F5E";
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(sx1, sy1);
        ctx.lineTo(sx2, sy2);
        ctx.stroke();
        const mx = (sx1 + sx2) * 0.5;
        const my = (sy1 + sy2) * 0.5;
        const txt = `${Math.round(pxVal)}`;
        ctx.font = "600 10px -apple-system, BlinkMacSystemFont, monospace";
        const tw = ctx.measureText(txt).width;
        ctx.fillStyle = "#F43F5E";
        ctx.fillRect(mx - tw * 0.5 - 4, my - 8, tw + 8, 15);
        ctx.fillStyle = "#FFFFFF";
        ctx.fillText(txt, mx - tw * 0.5, my + 3);
      };
      ctx.save();
      const aMidX = a.x + a.width * 0.5;
      const aMidY = a.y + a.height * 0.5;
      if (this.hoveredLayer) {
        // Measure gaps between active layer and hovered sibling layer
        const b = targetBox;
        if (a.x + a.width < b.x) drawMeasure(a.x + a.width, aMidY, b.x, aMidY, b.x - (a.x + a.width));
        else if (b.x + b.width < a.x) drawMeasure(b.x + b.width, aMidY, a.x, aMidY, a.x - (b.x + b.width));
        if (a.y + a.height < b.y) drawMeasure(aMidX, a.y + a.height, aMidX, b.y, b.y - (a.y + a.height));
        else if (b.y + b.height < a.y) drawMeasure(aMidX, b.y + b.height, aMidX, a.y, a.y - (b.y + b.height));
      } else {
        // Measure all 4 distances to canvas margins
        drawMeasure(0, aMidY, a.x, aMidY, a.x);
        drawMeasure(a.x + a.width, aMidY, this.doc.width, aMidY, this.doc.width - (a.x + a.width));
        drawMeasure(aMidX, 0, aMidX, a.y, a.y);
        drawMeasure(aMidX, a.y + a.height, aMidX, this.doc.height, this.doc.height - (a.y + a.height));
      }
      ctx.restore();
    }

    // Pillar 2: On-Canvas Direct Manipulation Handle (Shadow Direction / Focus Blur Center)
    if (this.directHandle && this.doc) {
      const ox = this.panX + this.directHandle.originX * this.zoom;
      const oy = this.panY + this.directHandle.originY * this.zoom;
      const hx = this.panX + this.directHandle.x * this.zoom;
      const hy = this.panY + this.directHandle.y * this.zoom;
      ctx.save();
      if (this.directHandle.kind === "shadow") {
        ctx.strokeStyle = "rgba(56, 189, 248, 0.8)";
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(ox, oy);
        ctx.lineTo(hx, hy);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = "rgba(56, 189, 248, 0.4)";
        ctx.beginPath();
        ctx.arc(ox, oy, 4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = "#38BDF8";
      ctx.strokeStyle = "#0F172A";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(hx, hy, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.font = "600 10.5px -apple-system, BlinkMacSystemFont, sans-serif";
      const tw = ctx.measureText(this.directHandle.label).width;
      ctx.fillStyle = "rgba(15, 23, 42, 0.88)";
      ctx.fillRect(hx + 12, hy - 11, tw + 12, 20);
      ctx.fillStyle = "#E0F2FE";
      ctx.fillText(this.directHandle.label, hx + 18, hy + 3);
      ctx.restore();
    }

    // User cyan alignment guides
    if (this.guides.length > 0) {
      ctx.save();
      for (const g of this.guides) {
        const isDrag = g.id === this.draggingGuideId;
        ctx.strokeStyle = isDrag ? "#38BDF8" : "rgba(56, 189, 248, 0.78)";
        ctx.lineWidth = isDrag ? 1.5 : 1;
        ctx.beginPath();
        if (g.axis === "h") {
          const y = Math.round(this.panY + g.pos * this.zoom) + 0.5;
          ctx.moveTo(0, y);
          ctx.lineTo(this.cssWidth, y);
        } else {
          const x = Math.round(this.panX + g.pos * this.zoom) + 0.5;
          ctx.moveTo(x, 0);
          ctx.lineTo(x, this.cssHeight);
        }
        ctx.stroke();
      }
      ctx.restore();
    }

    // Photoshop-grade Interactive Pixel Rulers (⌘R)
    if (this.showRulers && this.doc) {
      const R = 22;
      ctx.save();
      ctx.fillStyle = "rgba(18, 20, 26, 0.92)";
      ctx.fillRect(0, 0, this.cssWidth, R);
      ctx.fillRect(0, 0, R, this.cssHeight);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.12)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, R + 0.5);
      ctx.lineTo(this.cssWidth, R + 0.5);
      ctx.moveTo(R + 0.5, 0);
      ctx.lineTo(R + 0.5, this.cssHeight);
      ctx.stroke();

      // Choose clean adaptive major step based on zoom
      const targetScreenStep = 72;
      const rawStep = targetScreenStep / Math.max(this.zoom, 0.05);
      const niceSteps = [10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000];
      const majorStep = niceSteps.find((s) => s >= rawStep) ?? 2000;
      const minorStep = majorStep / 5;

      ctx.font = "500 9.5px -apple-system, BlinkMacSystemFont, monospace";
      ctx.fillStyle = "rgba(226, 232, 240, 0.72)";
      ctx.strokeStyle = "rgba(226, 232, 240, 0.34)";

      // Top horizontal ruler ticks
      const minDocX = Math.floor((R - this.panX) / this.zoom / minorStep) * minorStep;
      const maxDocX = Math.ceil((this.cssWidth - this.panX) / this.zoom / minorStep) * minorStep;
      ctx.beginPath();
      for (let d = minDocX; d <= maxDocX; d += minorStep) {
        const sx = Math.round(this.panX + d * this.zoom) + 0.5;
        if (sx <= R) continue;
        const isMajor = Math.abs(d % majorStep) < 0.001;
        ctx.moveTo(sx, isMajor ? 5 : 14);
        ctx.lineTo(sx, R);
        if (isMajor) {
          ctx.fillText(String(Math.round(d)), sx + 3, 12);
        }
      }
      // Left vertical ruler ticks
      const minDocY = Math.floor((R - this.panY) / this.zoom / minorStep) * minorStep;
      const maxDocY = Math.ceil((this.cssHeight - this.panY) / this.zoom / minorStep) * minorStep;
      for (let d = minDocY; d <= maxDocY; d += minorStep) {
        const sy = Math.round(this.panY + d * this.zoom) + 0.5;
        if (sy <= R) continue;
        const isMajor = Math.abs(d % majorStep) < 0.001;
        ctx.moveTo(isMajor ? 5 : 14, sy);
        ctx.lineTo(R, sy);
      }
      ctx.stroke();

      // Rotated vertical labels
      for (let d = minDocY; d <= maxDocY; d += majorStep) {
        const sy = Math.round(this.panY + d * this.zoom) + 0.5;
        if (sy <= R + 6 || sy > this.cssHeight) continue;
        ctx.save();
        ctx.translate(11, sy + 3);
        ctx.rotate(-Math.PI / 2);
        ctx.fillText(String(Math.round(d)), 0, 0);
        ctx.restore();
      }

      // Live cyan cursor ticks on both rulers
      if (this.cursorDocX !== null && this.cursorDocY !== null) {
        const cx = Math.round(this.panX + this.cursorDocX * this.zoom) + 0.5;
        const cy = Math.round(this.panY + this.cursorDocY * this.zoom) + 0.5;
        ctx.strokeStyle = "#38BDF8";
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        if (cx > R) {
          ctx.moveTo(cx, 0);
          ctx.lineTo(cx, R);
        }
        if (cy > R) {
          ctx.moveTo(0, cy);
          ctx.lineTo(R, cy);
        }
        ctx.stroke();
      }

      // Corner origin square
      ctx.fillStyle = "rgba(24, 27, 36, 0.98)";
      ctx.fillRect(0, 0, R, R);
      ctx.fillStyle = "rgba(148, 163, 184, 0.72)";
      ctx.fillText("px", 4, 14);
      ctx.restore();
    }

    // Computer-Use Agent Mode (⇧⌘A): Set-of-Mark Canvas Layer Tags & Fixed Telemetry HUD
    if (this.agentMode && this.doc) {
      const somPalette = ["#FACC15", "#38BDF8", "#F43F5E", "#4ADE80", "#C084FC", "#FB923C"];
      ctx.save();
      ctx.font = "700 10.5px ui-monospace, SFMono-Regular, Menlo, monospace";
      let markIdx = 0;
      for (const lb of this.layerBoxes) {
        if (!lb.visible || lb.width <= 0 || lb.height <= 0) continue;
        markIdx += 1;
        const col = somPalette[(markIdx - 1) % somPalette.length];
        const x0 = Math.round(this.panX + lb.x * this.zoom) + 0.5;
        const y0 = Math.round(this.panY + lb.y * this.zoom) + 0.5;
        const bw = Math.round(lb.width * this.zoom);
        const bh = Math.round(lb.height * this.zoom);
        const isActive = lb.id === this.activeLayerId;

        ctx.strokeStyle = col;
        ctx.lineWidth = isActive ? 2.5 : 1.5;
        ctx.setLineDash(isActive ? [] : [4, 3]);
        ctx.strokeRect(x0, y0, bw, bh);
        ctx.setLineDash([]);

        const tag = `[#${markIdx} ${lb.name.slice(0, 18)}]`;
        const tw = ctx.measureText(tag).width;
        const ty = Math.max(this.showRulers ? 24 : 4, y0);
        const tx = Math.max(this.showRulers ? 24 : 4, x0);
        ctx.fillStyle = col;
        ctx.fillRect(tx, ty, tw + 8, 16);
        ctx.fillStyle = "#090B10";
        ctx.fillText(tag, tx + 4, ty + 11.5);
      }

      // Fixed high-contrast Computer-Use Coordinate & Bounds Strip (top-center below rulers)
      const cx = this.cursorDocX !== null ? Math.round(this.cursorDocX) : "—";
      const cy = this.cursorDocY !== null ? Math.round(this.cursorDocY) : "—";
      const ab = this.activeLayerBounds
        ? `[${Math.round(this.activeLayerBounds.x)},${Math.round(this.activeLayerBounds.y)},${Math.round(this.activeLayerBounds.width)},${Math.round(this.activeLayerBounds.height)}]`
        : "none";
      const sel = this.doc.selection && !this.doc.selection.empty
        ? `[${Math.round(this.doc.selection.x)},${Math.round(this.doc.selection.y)},${Math.round(this.doc.selection.width)},${Math.round(this.doc.selection.height)}]`
        : "none";
      const hudText = `AGENT SOM · DOC ${this.doc.width}x${this.doc.height} REV#${this.doc.revision} · CURSOR (${cx},${cy}) · LAYER ${ab} · SEL ${sel} · ZOOM ${Math.round(this.zoom * 100)}%`;
      ctx.font = "700 10.5px ui-monospace, SFMono-Regular, Menlo, monospace";
      const hw = ctx.measureText(hudText).width + 18;
      const hx = Math.max(this.showRulers ? 28 : 10, Math.round((this.cssWidth - hw) * 0.5));
      const hy = this.showRulers ? 28 : 10;
      ctx.fillStyle = "rgba(9, 11, 16, 0.94)";
      ctx.fillRect(hx, hy, hw, 22);
      ctx.strokeStyle = "#FACC15";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(hx + 0.5, hy + 0.5, hw - 1, 21);
      ctx.fillStyle = "#FEF08A";
      ctx.fillText(hudText, hx + 9, hy + 14.5);
      ctx.restore();
    }
  }
}
