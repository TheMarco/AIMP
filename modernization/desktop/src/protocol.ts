import { invoke } from "@tauri-apps/api/core";

export interface DirtyRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FilterProperties {
  stdDevX?: number;
  stdDevY?: number;
  [key: string]: number | string | boolean | undefined;
}

export interface FilterNode {
  id: string;
  name: string;
  operation: string;
  visible: boolean;
  properties: FilterProperties;
}

export interface LayerNode {
  id: string;
  name: string;
  kind: "group" | "text" | "layer";
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
  opacity: number;
  visible: boolean;
  lockContent: boolean;
  hasMask: boolean;
  maskId: string | null;
  maskLockContent: boolean;
  filters: FilterNode[];
  children: LayerNode[];
}

export interface HistorySummary {
  canUndo: boolean;
  undoLabel: string | null;
  canRedo: boolean;
  redoLabel: string | null;
  undoDepth: number;
  redoDepth: number;
}

export interface ColorProfileSummary {
  name: string;
  isRgb: boolean;
  isLinear: boolean;
  isBuiltin: boolean;
}

export interface DocumentSnapshot {
  document: string;
  incarnation: number;
  revision: number;
  path: string;
  name: string;
  width: number;
  height: number;
  precision: string;
  colorProfile?: ColorProfileSummary;
  dirty: boolean;
  dirtyCount: number;
  warnings: string[];
  history: HistorySummary;
  layers: LayerNode[];
}

export interface ProtocolError {
  code: string;
  message: string;
  target?: string;
}

export interface Envelope<T = Record<string, unknown>> {
  protocol: number;
  requestId: string;
  ok: boolean;
  session?: string;
  workerMs: number;
  hostMs?: number;
  data?: T;
  error?: ProtocolError;
}

export interface WorkerStatus {
  running: boolean;
  crashed: boolean;
  pid: number | null;
  session: string | null;
  gimpVersion: string | null;
  workerPath: string;
  spawnCount: number;
  lastExitNote: string | null;
  recentStderr: string[];
}

export interface DefaultFixtures {
  repoRoot: string;
  f0Path: string;
  f0MissingOpPath: string;
  defaultSaveDir: string;
}

export interface TileMeta {
  document?: string;
  incarnation?: number;
  revision: number;
  x: number;
  y: number;
  width: number;
  height: number;
  scale: number;
  stride: number;
  format: string;
  workerMs: number;
  hostMs: number;
  bytes: number;
}

export interface TilePayload {
  meta: TileMeta;
  pixels: Uint8Array;
}

export interface PaintCoord {
  x: number;
  y: number;
  pressure: number;
  xtilt?: number;
  ytilt?: number;
  timeMs?: number;
}

export type TargetComponent = "layer" | "mask";

export interface ActiveTarget {
  layerId: string;
  component: TargetComponent;
}

export interface TelemetryStats {
  lastCommand: string;
  lastCommandWorkerMs: number;
  lastCommandHostMs: number;
  lastTileWorkerMs: number;
  lastTileHostMs: number;
  lastTileUploadMs: number;
  lastTileBytes: number;
  lastDirtyRects: number;
  lastInvalidatedTiles: number;
  totalTilesFetched: number;
  cachedTiles: number;
  lastFrameIntervalMs: number;
  activeScale: number;
}

export const EMPTY_TELEMETRY: TelemetryStats = {
  lastCommand: "—",
  lastCommandWorkerMs: 0,
  lastCommandHostMs: 0,
  lastTileWorkerMs: 0,
  lastTileHostMs: 0,
  lastTileUploadMs: 0,
  lastTileBytes: 0,
  lastDirtyRects: 0,
  lastInvalidatedTiles: 0,
  totalTilesFetched: 0,
  cachedTiles: 0,
  lastFrameIntervalMs: 0,
  activeScale: 1,
};

export async function getWorkerStatus(): Promise<WorkerStatus> {
  return invoke<WorkerStatus>("worker_status");
}

export async function restartWorker(): Promise<WorkerStatus> {
  return invoke<WorkerStatus>("worker_restart");
}

export async function getDefaultFixtures(): Promise<DefaultFixtures> {
  return invoke<DefaultFixtures>("get_default_fixtures");
}

export async function docCommand<T = Record<string, unknown>>(
  command: string,
  opts: {
    document?: string;
    incarnation?: number;
    baseRevision?: number;
    arguments?: Record<string, unknown>;
  } = {}
): Promise<Envelope<T>> {
  return invoke<Envelope<T>>("doc_command", {
    command,
    document: opts.document ?? null,
    incarnation: opts.incarnation ?? null,
    baseRevision: opts.baseRevision ?? null,
    arguments: opts.arguments ?? {},
  });
}

const textDecoder = new TextDecoder("utf-8");

export async function readProjectionTile(params: {
  document: string;
  incarnation: number;
  x: number;
  y: number;
  width: number;
  height: number;
  scale: number;
}): Promise<TilePayload> {
  const raw = await invoke<ArrayBuffer | Uint8Array>("projection_tile", {
    document: params.document,
    incarnation: params.incarnation,
    x: params.x,
    y: params.y,
    width: params.width,
    height: params.height,
    scale: params.scale,
  });

  const bytes =
    raw instanceof Uint8Array
      ? raw
      : new Uint8Array(raw as ArrayBuffer);

  if (bytes.byteLength < 4) {
    throw new Error("Truncated binary tile frame from host");
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const metaLen = view.getUint32(0, true);
  if (bytes.byteLength < 4 + metaLen) {
    throw new Error(`Truncated tile metadata (${metaLen} bytes)`);
  }

  const metaJson = textDecoder.decode(
    bytes.subarray(4, 4 + metaLen)
  );
  const meta = JSON.parse(metaJson) as TileMeta;
  const pixels = bytes.subarray(4 + metaLen);

  return { meta, pixels };
}

export function findLayerById(
  layers: LayerNode[],
  id: string | null
): LayerNode | null {
  if (!id) return null;
  for (const layer of layers) {
    if (layer.id === id) return layer;
    if (layer.children.length > 0) {
      const found = findLayerById(layer.children, id);
      if (found) return found;
    }
  }
  return null;
}

export function flattenLayers(
  layers: LayerNode[],
  depth = 0
): Array<{ layer: LayerNode; depth: number }> {
  const out: Array<{ layer: LayerNode; depth: number }> = [];
  for (const layer of layers) {
    out.push({ layer, depth });
    if (layer.children.length > 0) {
      out.push(...flattenLayers(layer.children, depth + 1));
    }
  }
  return out;
}

export function pickDefaultLayer(layers: LayerNode[]): LayerNode | null {
  const subject = findLayerByName(layers, "Subject");
  if (subject) return subject;
  const flat = flattenLayers(layers);
  const raster = flat.find((e) => e.layer.kind === "layer");
  return raster?.layer ?? flat[0]?.layer ?? null;
}

function findLayerByName(layers: LayerNode[], name: string): LayerNode | null {
  for (const layer of layers) {
    if (layer.name === name) return layer;
    if (layer.children.length > 0) {
      const found = findLayerByName(layer.children, name);
      if (found) return found;
    }
  }
  return null;
}
