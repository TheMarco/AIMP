import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import {
  ActiveTarget,
  DefaultFixtures,
  DirtyRect,
  DocumentSnapshot,
  EMPTY_TELEMETRY,
  Envelope,
  FilterNode,
  LayerNode,
  PaintCoord,
  TelemetryStats,
  WorkerStatus,
  docCommand,
  findLayerById,
  getDefaultFixtures,
  getWorkerStatus,
  pickDefaultLayer,
  restartWorker,
} from "./protocol";
import {
  ActiveTool,
  TileCanvasController,
  ViewportState,
} from "./canvas/TileCanvasController";
import { LayerTree } from "./components/LayerTree";
import { BlurInspector } from "./components/BlurInspector";
import { CompatibilityDialog } from "./components/CompatibilityDialog";
import { TelemetryStrip } from "./components/TelemetryStrip";

interface OpenTab {
  snapshot: DocumentSnapshot;
  target: ActiveTarget | null;
  selectedFilterId: string | null;
}

interface ActionBanner {
  severity: "info" | "warning" | "error";
  code?: string;
  message: string;
  unlockTarget?: {
    layerId: string;
    component: "layer" | "mask";
    label: string;
  };
}

interface OpacityGestureState {
  gestureId: string;
  layerId: string;
  baseline: number;
  pendingValue: number | null;
  inFlight: boolean;
  canceling: boolean;
}

interface BlurPreviewState {
  previewId: string;
  layerId: string;
  pending: { x: number; y: number } | null;
  inFlight: boolean;
}

const BRUSH_SWATCHES = [
  { hex: "#ffffff", label: "White (Mask Reveal)" },
  { hex: "#000000", label: "Black (Mask Conceal)" },
  { hex: "#ff3b6b", label: "Magenta" },
  { hex: "#91bfff", label: "Accent Blue" },
  { hex: "#ffd086", label: "Warm Gold" },
];

export const App: React.FC = () => {
  const [worker, setWorker] = useState<WorkerStatus | null>(null);
  const [fixtures, setFixtures] = useState<DefaultFixtures | null>(null);
  const [tabs, setTabs] = useState<OpenTab[]>([]);
  const [activeDocId, setActiveDocId] = useState<string | null>(null);

  const [tool, setTool] = useState<ActiveTool>("brush");
  const [brushSize, setBrushSize] = useState(28);
  const [brushHardness, setBrushHardness] = useState(0.6);
  const [pressureToOpacity, setPressureToOpacity] = useState(true);
  const [brushColor, setBrushColor] = useState("#ffffff");

  const [viewport, setViewport] = useState<ViewportState>({
    zoom: 1,
    panX: 0,
    panY: 0,
    cursorDocX: null,
    cursorDocY: null,
  });
  const [telemetry, setTelemetry] = useState<TelemetryStats>(EMPTY_TELEMETRY);
  const [showTelemetry, setShowTelemetry] = useState(true);
  const [banner, setBanner] = useState<ActionBanner | null>(null);
  const [compatOpen, setCompatOpen] = useState(false);
  const [busyCmd, setBusyCmd] = useState(false);
  const [politeAnnouncement, setPoliteAnnouncement] = useState("");
  const [opacityDraft, setOpacityDraft] = useState<number | null>(null);
  const [blurPreview, setBlurPreview] = useState<{
    previewId: string;
    layerId: string;
  } | null>(null);

  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const glCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const controllerRef = useRef<TileCanvasController | null>(null);

  const activeStrokeIdRef = useRef<string | null>(null);
  const opacityGestureRef = useRef<OpacityGestureState | null>(null);
  const blurPreviewRef = useRef<BlurPreviewState | null>(null);

  const activeTab = useMemo(
    () => tabs.find((t) => t.snapshot.document === activeDocId) ?? null,
    [tabs, activeDocId]
  );
  const doc = activeTab?.snapshot ?? null;
  const activeTarget = activeTab?.target ?? null;
  const activeLayer: LayerNode | null = useMemo(
    () => (doc && activeTarget ? findLayerById(doc.layers, activeTarget.layerId) : null),
    [doc, activeTarget]
  );
  const selectedFilter: FilterNode | null = useMemo(() => {
    if (!activeLayer || !activeTab?.selectedFilterId) return null;
    return (
      activeLayer.filters.find((f) => f.id === activeTab.selectedFilterId) ??
      null
    );
  }, [activeLayer, activeTab?.selectedFilterId]);

  // Keep latest values accessible to imperative WebGL canvas callbacks
  const stateRef = useRef({
    doc,
    activeTarget,
    activeLayer,
    brushSize,
    brushHardness,
    pressureToOpacity,
    brushColor,
  });
  stateRef.current = {
    doc,
    activeTarget,
    activeLayer,
    brushSize,
    brushHardness,
    pressureToOpacity,
    brushColor,
  };

  const announce = useCallback((text: string) => {
    setPoliteAnnouncement("");
    requestAnimationFrame(() => setPoliteAnnouncement(text));
  }, []);

  const recordCommandTiming = useCallback(
    (command: string, env: Envelope<unknown>) => {
      setTelemetry((prev) => ({
        ...prev,
        lastCommand: command,
        lastCommandWorkerMs: env.workerMs ?? 0,
        lastCommandHostMs: env.hostMs ?? 0,
      }));
    },
    []
  );

  const refreshWorkerStatus = useCallback(async () => {
    try {
      const st = await getWorkerStatus();
      setWorker(st);
    } catch (err) {
      setBanner({
        severity: "error",
        message: `Unable to query worker host: ${String(err)}`,
      });
    }
  }, []);

  const applySnapshot = useCallback(
    (snap: DocumentSnapshot, dirtyRegions?: DirtyRect[]) => {
      setTabs((prev) =>
        prev.map((tab) => {
          if (tab.snapshot.document !== snap.document) return tab;
          let nextTarget = tab.target;
          if (!nextTarget || !findLayerById(snap.layers, nextTarget.layerId)) {
            const def = pickDefaultLayer(snap.layers);
            nextTarget = def ? { layerId: def.id, component: "layer" } : null;
          } else {
            const matched = findLayerById(snap.layers, nextTarget.layerId);
            if (matched && nextTarget.component === "mask" && !matched.hasMask) {
              nextTarget = { layerId: matched.id, component: "layer" };
            }
          }
          return {
            ...tab,
            snapshot: snap,
            target: nextTarget,
          };
        })
      );

      if (dirtyRegions) {
        controllerRef.current?.invalidateDirtyRegions(dirtyRegions);
      }
    },
    []
  );

  const handleProtocolFailure = useCallback(
    (command: string, env: Envelope<unknown>) => {
      const code = env.error?.code ?? "FAILED";
      const message = env.error?.message ?? `${command} failed`;

      if (code === "ENGINE_EXITED") {
        void refreshWorkerStatus();
        setBanner({
          severity: "error",
          code,
          message: `Engine worker stopped (${message}). Use Restart Engine to recover cleanly.`,
        });
        return;
      }

      if (code === "TARGET_LOCKED") {
        const st = stateRef.current;
        const layerName = st.activeLayer?.name ?? "Target";
        const comp = st.activeTarget?.component ?? "layer";
        const label =
          comp === "mask" ? `${layerName} / Mask` : `${layerName} / Pixels`;
        setBanner({
          severity: "warning",
          code,
          message: `${label} is content-locked. ${message}`,
          unlockTarget: st.activeTarget
            ? {
                layerId: st.activeTarget.layerId,
                component: comp,
                label,
              }
            : undefined,
        });
        announce(`${label} is locked. Stroke rejected.`);
        return;
      }

      setBanner({
        severity: "error",
        code,
        message: `[${code}] ${message}`,
      });
    },
    [announce, refreshWorkerStatus]
  );

  // Mount imperative WebGL2 canvas controller once
  useEffect(() => {
    const host = canvasHostRef.current;
    const glCanvas = glCanvasRef.current;
    const overlayCanvas = overlayCanvasRef.current;
    if (!host || !glCanvas || !overlayCanvas) return;

    const ctrl = new TileCanvasController(host, glCanvas, overlayCanvas, {
      onViewportChange: (vp) => setViewport(vp),
      onTileMetrics: (m) =>
        setTelemetry((prev) => ({
          ...prev,
          lastTileWorkerMs: m.workerMs,
          lastTileHostMs: m.hostMs,
          lastTileUploadMs: m.uploadMs,
          lastTileBytes: m.bytes,
          cachedTiles: m.cachedTiles,
          totalTilesFetched: m.totalTilesFetched,
          activeScale: m.activeScale,
        })),
      onFrameInterval: (ms) =>
        setTelemetry((prev) => ({ ...prev, lastFrameIntervalMs: ms })),
      onInvalidated: (rects, tiles) =>
        setTelemetry((prev) => ({
          ...prev,
          lastDirtyRects: rects,
          lastInvalidatedTiles: tiles,
        })),
      onStrokeBegin: async (coord: PaintCoord) => {
        const st = stateRef.current;
        if (!st.doc || !st.activeTarget) return false;
        const env = await docCommand<{
          strokeId: string;
          dirtyRegions?: DirtyRect[];
        }>("paint.begin", {
          document: st.doc.document,
          incarnation: st.doc.incarnation,
          baseRevision: st.doc.revision,
          arguments: {
            layerId: st.activeTarget.layerId,
            component: st.activeTarget.component,
            brushSize: st.brushSize,
            hardness: st.brushHardness,
            pressureToOpacity: st.pressureToOpacity,
            colorHex: st.brushColor,
            coords: {
              x: coord.x,
              y: coord.y,
              pressure: coord.pressure,
              xtilt: coord.xtilt ?? 0,
              ytilt: coord.ytilt ?? 0,
            },
          },
        });
        recordCommandTiming("paint.begin", env);
        if (!env.ok || !env.data?.strokeId) {
          handleProtocolFailure("paint.begin", env);
          return false;
        }
        setBanner(null);
        activeStrokeIdRef.current = env.data.strokeId;
        if (env.data.dirtyRegions) {
          controllerRef.current?.invalidateDirtyRegions(env.data.dirtyRegions);
        }
        return true;
      },
      onStrokeAppend: async (points: PaintCoord[]) => {
        const st = stateRef.current;
        const strokeId = activeStrokeIdRef.current;
        if (!st.doc || !strokeId || points.length === 0) return;
        const env = await docCommand<{
          strokeId: string;
          dirtyRegions?: DirtyRect[];
        }>("paint.append", {
          document: st.doc.document,
          incarnation: st.doc.incarnation,
          arguments: {
            strokeId,
            points: points.map((p) => ({
              x: p.x,
              y: p.y,
              pressure: p.pressure,
              xtilt: p.xtilt ?? 0,
              ytilt: p.ytilt ?? 0,
              timeMs: p.timeMs ?? 0,
            })),
          },
        });
        recordCommandTiming("paint.append", env);
        if (env.ok && env.data?.dirtyRegions) {
          controllerRef.current?.invalidateDirtyRegions(env.data.dirtyRegions);
        }
      },
      onStrokeCommit: async () => {
        const st = stateRef.current;
        const strokeId = activeStrokeIdRef.current;
        activeStrokeIdRef.current = null;
        if (!st.doc || !strokeId) return;
        const env = await docCommand<{
          snapshot: DocumentSnapshot;
          dirtyRegions?: DirtyRect[];
        }>("paint.commit", {
          document: st.doc.document,
          incarnation: st.doc.incarnation,
          arguments: { strokeId },
        });
        recordCommandTiming("paint.commit", env);
        if (env.ok && env.data?.snapshot) {
          applySnapshot(env.data.snapshot, env.data.dirtyRegions);
          announce("Brush stroke committed");
        } else {
          handleProtocolFailure("paint.commit", env);
        }
      },
      onStrokeCancel: async () => {
        const st = stateRef.current;
        const strokeId = activeStrokeIdRef.current;
        activeStrokeIdRef.current = null;
        if (!st.doc || !strokeId) return;
        const env = await docCommand<{
          snapshot: DocumentSnapshot;
          dirtyRegions?: DirtyRect[];
        }>("paint.cancel", {
          document: st.doc.document,
          incarnation: st.doc.incarnation,
          arguments: { strokeId },
        });
        recordCommandTiming("paint.cancel", env);
        if (env.ok && env.data?.snapshot) {
          applySnapshot(env.data.snapshot, env.data.dirtyRegions);
          announce("Brush stroke canceled");
        }
      },
    });

    controllerRef.current = ctrl;
    return () => {
      ctrl.destroy();
      controllerRef.current = null;
    };
  }, [announce, applySnapshot, handleProtocolFailure, recordCommandTiming]);

  // Keep canvas synced with tool, brush size, document, and active layer bounds
  useEffect(() => {
    controllerRef.current?.setTool(tool);
  }, [tool]);

  useEffect(() => {
    controllerRef.current?.setBrushSize(brushSize);
  }, [brushSize]);

  useEffect(() => {
    controllerRef.current?.setDocument(doc, true);
  }, [doc?.document, doc?.incarnation]);

  useEffect(() => {
    if (activeLayer) {
      controllerRef.current?.setActiveLayerBounds({
        x: activeLayer.offsetX,
        y: activeLayer.offsetY,
        width: activeLayer.width,
        height: activeLayer.height,
      });
    } else {
      controllerRef.current?.setActiveLayerBounds(null);
    }
  }, [
    activeLayer?.id,
    activeLayer?.offsetX,
    activeLayer?.offsetY,
    activeLayer?.width,
    activeLayer?.height,
  ]);

  // Initial host discovery
  useEffect(() => {
    void refreshWorkerStatus();
    void getDefaultFixtures()
      .then((fx) => setFixtures(fx))
      .catch(() => {});
  }, [refreshWorkerStatus]);

  // Document lifecycle
  const openXcfPath = useCallback(
    async (path: string) => {
      setBusyCmd(true);
      setBanner(null);
      try {
        const env = await docCommand<{ snapshot: DocumentSnapshot }>(
          "document.open",
          { arguments: { path } }
        );
        recordCommandTiming("document.open", env);
        await refreshWorkerStatus();
        if (!env.ok || !env.data?.snapshot) {
          handleProtocolFailure("document.open", env);
          return;
        }
        const snap = env.data.snapshot;
        const defaultLayer = pickDefaultLayer(snap.layers);
        const initialTarget: ActiveTarget | null = defaultLayer
          ? { layerId: defaultLayer.id, component: "layer" }
          : null;

        setTabs((prev) => [
          ...prev,
          {
            snapshot: snap,
            target: initialTarget,
            selectedFilterId: null,
          },
        ]);
        setActiveDocId(snap.document);
        if (snap.warnings.length > 0) {
          setCompatOpen(true);
        }
        announce(`Opened ${snap.name}`);
      } finally {
        setBusyCmd(false);
      }
    },
    [announce, handleProtocolFailure, recordCommandTiming, refreshWorkerStatus]
  );

  const handleBrowseOpen = useCallback(async () => {
    const selected = await openDialog({
      multiple: false,
      title: "Open GIMP XCF Project",
      filters: [{ name: "GIMP XCF", extensions: ["xcf"] }],
    });
    if (typeof selected === "string" && selected.length > 0) {
      await openXcfPath(selected);
    }
  }, [openXcfPath]);

  const handleSaveCopy = useCallback(async () => {
    if (!doc) return;
    const stem = doc.name.replace(/\.xcf$/i, "");
    const suggested = fixtures
      ? `${fixtures.defaultSaveDir}/${stem}-copy.xcf`
      : `${stem}-copy.xcf`;

    const dest = await saveDialog({
      title: `Save a Copy of ${doc.name}`,
      defaultPath: suggested,
      filters: [{ name: "GIMP XCF", extensions: ["xcf"] }],
    });
    if (!dest) return;

    setBusyCmd(true);
    try {
      const env = await docCommand<{
        destPath: string;
        snapshot?: DocumentSnapshot;
      }>("document.saveCopy", {
        document: doc.document,
        incarnation: doc.incarnation,
        arguments: { destPath: dest },
      });
      recordCommandTiming("document.saveCopy", env);
      if (!env.ok || !env.data) {
        handleProtocolFailure("document.saveCopy", env);
        return;
      }
      if (env.data.snapshot) {
        applySnapshot(env.data.snapshot);
      }
      setBanner({
        severity: "info",
        message: `Saved copy to ${env.data.destPath} (original file untouched).`,
      });
      announce(`Saved copy of ${doc.name}`);
    } finally {
      setBusyCmd(false);
    }
  }, [announce, doc, fixtures, handleProtocolFailure, recordCommandTiming]);

  const handleCloseDoc = useCallback(
    async (targetDocId: string) => {
      const targetTab = tabs.find((t) => t.snapshot.document === targetDocId);
      if (!targetTab) return;
      const env = await docCommand("document.close", {
        document: targetTab.snapshot.document,
        incarnation: targetTab.snapshot.incarnation,
      });
      recordCommandTiming("document.close", env);
      setTabs((prev) => {
        const next = prev.filter((t) => t.snapshot.document !== targetDocId);
        if (activeDocId === targetDocId) {
          setActiveDocId(next[0]?.snapshot.document ?? null);
        }
        return next;
      });
      setBlurPreview(null);
      blurPreviewRef.current = null;
      opacityGestureRef.current = null;
      setOpacityDraft(null);
      setCompatOpen(false);
      announce(`Closed ${targetTab.snapshot.name}`);
    },
    [activeDocId, announce, recordCommandTiming, tabs]
  );

  const handleRestartWorker = useCallback(async () => {
    setBusyCmd(true);
    setBanner(null);
    try {
      const status = await restartWorker();
      setWorker(status);
      setTabs([]);
      setActiveDocId(null);
      setBlurPreview(null);
      blurPreviewRef.current = null;
      opacityGestureRef.current = null;
      setOpacityDraft(null);
      setBanner({
        severity: "info",
        message: `Engine worker restarted cleanly (PID ${status.pid}, session ${status.session}). Reopen a project to continue.`,
      });
      announce("Engine worker restarted");
    } catch (err) {
      setBanner({
        severity: "error",
        message: `Restart failed: ${String(err)}`,
      });
    } finally {
      setBusyCmd(false);
    }
  }, [announce]);

  // Layer selection, visibility, and content lock
  const handleSelectTarget = useCallback(
    (nextTarget: ActiveTarget) => {
      if (!doc) return;
      setTabs((prev) =>
        prev.map((tab) =>
          tab.snapshot.document === doc.document
            ? { ...tab, target: nextTarget }
            : tab
        )
      );
      if (nextTarget.component === "mask") {
        setBrushColor("#ffffff");
      }
      setBanner((prev) => (prev?.code === "TARGET_LOCKED" ? null : prev));
    },
    [doc]
  );

  const handleToggleVisibility = useCallback(
    async (layerId: string, visible: boolean) => {
      if (!doc) return;
      const env = await docCommand<{
        snapshot: DocumentSnapshot;
        dirtyRegions?: DirtyRect[];
      }>("layer.setVisibility", {
        document: doc.document,
        incarnation: doc.incarnation,
        baseRevision: doc.revision,
        arguments: { layerId, visible },
      });
      recordCommandTiming("layer.setVisibility", env);
      if (env.ok && env.data?.snapshot) {
        applySnapshot(env.data.snapshot, env.data.dirtyRegions);
      } else {
        handleProtocolFailure("layer.setVisibility", env);
      }
    },
    [applySnapshot, doc, handleProtocolFailure, recordCommandTiming]
  );

  const handleSetLockContent = useCallback(
    async (layerId: string, component: "layer" | "mask", locked: boolean) => {
      if (!doc) return;
      const env = await docCommand<{ snapshot: DocumentSnapshot }>(
        "layer.setLockContent",
        {
          document: doc.document,
          incarnation: doc.incarnation,
          arguments: { layerId, component, locked },
        }
      );
      recordCommandTiming("layer.setLockContent", env);
      if (env.ok && env.data?.snapshot) {
        applySnapshot(env.data.snapshot);
        setBanner(null);
        announce(
          `${component === "mask" ? "Mask" : "Layer"} ${
            locked ? "locked" : "unlocked"
          }`
        );
      } else {
        handleProtocolFailure("layer.setLockContent", env);
      }
    },
    [announce, applySnapshot, doc, handleProtocolFailure, recordCommandTiming]
  );

  // A02 Opacity scrub gesture (begin -> coalesced updates -> cancel or commit)
  const flushOpacityUpdate = useCallback(async () => {
    const g = opacityGestureRef.current;
    const currentDoc = stateRef.current.doc;
    if (!g || !currentDoc || g.inFlight || g.canceling) return;
    if (g.pendingValue === null) return;

    g.inFlight = true;
    try {
      while (
        opacityGestureRef.current === g &&
        !g.canceling &&
        g.pendingValue !== null
      ) {
        const nextVal = g.pendingValue;
        g.pendingValue = null;
        const env = await docCommand<{
          dirtyRegions?: DirtyRect[];
        }>("opacity.update", {
          document: currentDoc.document,
          incarnation: currentDoc.incarnation,
          arguments: { gestureId: g.gestureId, opacity: nextVal },
        });
        recordCommandTiming("opacity.update", env);
        if (env.ok && env.data?.dirtyRegions) {
          controllerRef.current?.invalidateDirtyRegions(env.data.dirtyRegions);
        }
      }
    } finally {
      g.inFlight = false;
    }
  }, [recordCommandTiming]);

  const beginOpacityGesture = useCallback(
    async (layer: LayerNode) => {
      if (!doc || opacityGestureRef.current) return;
      const env = await docCommand<{ gestureId: string; baseline: number }>(
        "opacity.begin",
        {
          document: doc.document,
          incarnation: doc.incarnation,
          arguments: { layerId: layer.id },
        }
      );
      recordCommandTiming("opacity.begin", env);
      if (!env.ok || !env.data?.gestureId) {
        handleProtocolFailure("opacity.begin", env);
        return;
      }
      opacityGestureRef.current = {
        gestureId: env.data.gestureId,
        layerId: layer.id,
        baseline: env.data.baseline,
        pendingValue: null,
        inFlight: false,
        canceling: false,
      };
      setOpacityDraft(env.data.baseline);
    },
    [doc, handleProtocolFailure, recordCommandTiming]
  );

  const handleOpacityChange = useCallback(
    async (nextOpacity: number) => {
      if (!doc || !activeLayer) return;
      setOpacityDraft(nextOpacity);
      if (!opacityGestureRef.current) {
        await beginOpacityGesture(activeLayer);
      }
      const g = opacityGestureRef.current;
      if (!g) return;
      g.pendingValue = nextOpacity;
      void flushOpacityUpdate();
    },
    [activeLayer, beginOpacityGesture, doc, flushOpacityUpdate]
  );

  const commitOpacityGesture = useCallback(async () => {
    const g = opacityGestureRef.current;
    if (!g || !doc || g.canceling) return;
    if (g.pendingValue !== null) {
      await flushOpacityUpdate();
    }
    opacityGestureRef.current = null;
    const env = await docCommand<{
      committed: boolean;
      snapshot: DocumentSnapshot;
      dirtyRegions?: DirtyRect[];
    }>("opacity.commit", {
      document: doc.document,
      incarnation: doc.incarnation,
      arguments: { gestureId: g.gestureId },
    });
    recordCommandTiming("opacity.commit", env);
    setOpacityDraft(null);
    if (env.ok && env.data?.snapshot) {
      applySnapshot(env.data.snapshot, env.data.dirtyRegions);
      if (env.data.committed) {
        announce("Opacity change committed");
      }
    } else {
      handleProtocolFailure("opacity.commit", env);
    }
  }, [
    announce,
    applySnapshot,
    doc,
    flushOpacityUpdate,
    handleProtocolFailure,
    recordCommandTiming,
  ]);

  const cancelOpacityGesture = useCallback(async (): Promise<boolean> => {
    const g = opacityGestureRef.current;
    if (!g || !doc) return false;
    g.canceling = true;
    g.pendingValue = null;
    opacityGestureRef.current = null;
    const env = await docCommand<{
      snapshot: DocumentSnapshot;
      dirtyRegions?: DirtyRect[];
    }>("opacity.cancel", {
      document: doc.document,
      incarnation: doc.incarnation,
      arguments: { gestureId: g.gestureId },
    });
    recordCommandTiming("opacity.cancel", env);
    setOpacityDraft(null);
    if (env.ok && env.data?.snapshot) {
      applySnapshot(env.data.snapshot, env.data.dirtyRegions);
      announce("Opacity scrub canceled, baseline restored");
    }
    return true;
  }, [announce, applySnapshot, doc, recordCommandTiming]);

  // A03 Live Gaussian Blur preview / commit / revise / bypass
  const flushBlurUpdate = useCallback(async () => {
    const bp = blurPreviewRef.current;
    const currentDoc = stateRef.current.doc;
    if (!bp || !currentDoc || bp.inFlight || !bp.pending) return;

    bp.inFlight = true;
    try {
      while (blurPreviewRef.current === bp && bp.pending) {
        const { x, y } = bp.pending;
        bp.pending = null;
        const env = await docCommand<{ dirtyRegions?: DirtyRect[] }>(
          "filter.previewUpdate",
          {
            document: currentDoc.document,
            incarnation: currentDoc.incarnation,
            arguments: { previewId: bp.previewId, stdDevX: x, stdDevY: y },
          }
        );
        recordCommandTiming("filter.previewUpdate", env);
        if (env.ok && env.data?.dirtyRegions) {
          controllerRef.current?.invalidateDirtyRegions(env.data.dirtyRegions);
        }
      }
    } finally {
      bp.inFlight = false;
    }
  }, [recordCommandTiming]);

  const handleStartBlurPreview = useCallback(
    async (layerId: string, stdDevX: number, stdDevY: number) => {
      if (!doc || blurPreviewRef.current) return;
      const env = await docCommand<{
        previewId: string;
        dirtyRegions?: DirtyRect[];
      }>("filter.previewBegin", {
        document: doc.document,
        incarnation: doc.incarnation,
        arguments: {
          layerId,
          operation: "gegl:gaussian-blur",
          name: "Gaussian Blur",
          stdDevX,
          stdDevY,
        },
      });
      recordCommandTiming("filter.previewBegin", env);
      if (!env.ok || !env.data?.previewId) {
        handleProtocolFailure("filter.previewBegin", env);
        return;
      }
      blurPreviewRef.current = {
        previewId: env.data.previewId,
        layerId,
        pending: null,
        inFlight: false,
      };
      setBlurPreview({ previewId: env.data.previewId, layerId });
      if (env.data.dirtyRegions) {
        controllerRef.current?.invalidateDirtyRegions(env.data.dirtyRegions);
      }
      announce("Gaussian blur preview started");
    },
    [announce, doc, handleProtocolFailure, recordCommandTiming]
  );

  const handleUpdateBlurPreview = useCallback(
    (stdDevX: number, stdDevY: number) => {
      const bp = blurPreviewRef.current;
      if (!bp) return;
      bp.pending = { x: stdDevX, y: stdDevY };
      void flushBlurUpdate();
    },
    [flushBlurUpdate]
  );

  const handleCommitBlurPreview = useCallback(async () => {
    const bp = blurPreviewRef.current;
    if (!bp || !doc) return;
    if (bp.pending) {
      await flushBlurUpdate();
    }
    blurPreviewRef.current = null;
    setBlurPreview(null);
    const env = await docCommand<{
      filterId: string;
      snapshot: DocumentSnapshot;
      dirtyRegions?: DirtyRect[];
    }>("filter.commitLive", {
      document: doc.document,
      incarnation: doc.incarnation,
      arguments: { previewId: bp.previewId },
    });
    recordCommandTiming("filter.commitLive", env);
    if (env.ok && env.data?.snapshot) {
      applySnapshot(env.data.snapshot, env.data.dirtyRegions);
      setTabs((prev) =>
        prev.map((tab) =>
          tab.snapshot.document === doc.document
            ? { ...tab, selectedFilterId: env.data!.filterId }
            : tab
        )
      );
      announce("Live Gaussian blur committed");
    } else {
      handleProtocolFailure("filter.commitLive", env);
    }
  }, [
    announce,
    applySnapshot,
    doc,
    flushBlurUpdate,
    handleProtocolFailure,
    recordCommandTiming,
  ]);

  const handleAbortBlurPreview = useCallback(async (): Promise<boolean> => {
    const bp = blurPreviewRef.current;
    if (!bp || !doc) return false;
    bp.pending = null;
    blurPreviewRef.current = null;
    setBlurPreview(null);
    const env = await docCommand<{
      snapshot: DocumentSnapshot;
      dirtyRegions?: DirtyRect[];
    }>("filter.previewAbort", {
      document: doc.document,
      incarnation: doc.incarnation,
      arguments: { previewId: bp.previewId },
    });
    recordCommandTiming("filter.previewAbort", env);
    if (env.ok && env.data?.snapshot) {
      applySnapshot(env.data.snapshot, env.data.dirtyRegions);
      announce("Gaussian blur preview canceled");
    }
    return true;
  }, [announce, applySnapshot, doc, recordCommandTiming]);

  const handleReviseFilter = useCallback(
    async (
      layerId: string,
      filterId: string,
      stdDevX: number,
      stdDevY: number
    ) => {
      if (!doc) return;
      const env = await docCommand<{
        filterId: string;
        snapshot: DocumentSnapshot;
        dirtyRegions?: DirtyRect[];
      }>("filter.revise", {
        document: doc.document,
        incarnation: doc.incarnation,
        baseRevision: doc.revision,
        arguments: { layerId, filterId, stdDevX, stdDevY },
      });
      recordCommandTiming("filter.revise", env);
      if (env.ok && env.data?.snapshot) {
        applySnapshot(env.data.snapshot, env.data.dirtyRegions);
        announce("Live Gaussian blur updated");
      } else {
        handleProtocolFailure("filter.revise", env);
      }
    },
    [announce, applySnapshot, doc, handleProtocolFailure, recordCommandTiming]
  );

  const handleToggleFilterVisible = useCallback(
    async (layerId: string, filterId: string, visible: boolean) => {
      if (!doc) return;
      const env = await docCommand<{
        snapshot: DocumentSnapshot;
        dirtyRegions?: DirtyRect[];
      }>("filter.setVisible", {
        document: doc.document,
        incarnation: doc.incarnation,
        arguments: { layerId, filterId, visible },
      });
      recordCommandTiming("filter.setVisible", env);
      if (env.ok && env.data?.snapshot) {
        applySnapshot(env.data.snapshot, env.data.dirtyRegions);
      } else {
        handleProtocolFailure("filter.setVisible", env);
      }
    },
    [applySnapshot, doc, handleProtocolFailure, recordCommandTiming]
  );

  // History Undo / Redo (cancels active transient gesture first per Section 6)
  const handleUndo = useCallback(async () => {
    if (!doc) return;
    if (await controllerRef.current?.cancelActiveStroke()) return;
    if (await cancelOpacityGesture()) return;
    if (await handleAbortBlurPreview()) return;
    if (!doc.history.canUndo) return;

    const env = await docCommand<{
      snapshot: DocumentSnapshot;
      dirtyRegions?: DirtyRect[];
    }>("history.undo", {
      document: doc.document,
      incarnation: doc.incarnation,
    });
    recordCommandTiming("history.undo", env);
    if (env.ok && env.data?.snapshot) {
      applySnapshot(env.data.snapshot, env.data.dirtyRegions);
      announce("Undid last action");
    } else {
      handleProtocolFailure("history.undo", env);
    }
  }, [
    announce,
    applySnapshot,
    cancelOpacityGesture,
    doc,
    handleAbortBlurPreview,
    handleProtocolFailure,
    recordCommandTiming,
  ]);

  const handleRedo = useCallback(async () => {
    if (!doc || !doc.history.canRedo) return;
    const env = await docCommand<{
      snapshot: DocumentSnapshot;
      dirtyRegions?: DirtyRect[];
    }>("history.redo", {
      document: doc.document,
      incarnation: doc.incarnation,
    });
    recordCommandTiming("history.redo", env);
    if (env.ok && env.data?.snapshot) {
      applySnapshot(env.data.snapshot, env.data.dirtyRegions);
      announce("Redid action");
    } else {
      handleProtocolFailure("history.redo", env);
    }
  }, [announce, applySnapshot, doc, handleProtocolFailure, recordCommandTiming]);

  // Global keyboard shortcuts (suppressed inside text/number inputs)
  useEffect(() => {
    const isEditableField = (el: EventTarget | null) => {
      if (!(el instanceof HTMLElement)) return false;
      const tag = el.tagName;
      if (tag === "TEXTAREA" || el.isContentEditable) return true;
      if (tag === "INPUT") {
        const type = (el as HTMLInputElement).type;
        return type !== "range" && type !== "checkbox" && type !== "button";
      }
      return false;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;

      if (e.key === "Escape") {
        if (opacityGestureRef.current) {
          e.preventDefault();
          void cancelOpacityGesture();
          return;
        }
        if (blurPreviewRef.current) {
          e.preventDefault();
          void handleAbortBlurPreview();
          return;
        }
        if (activeStrokeIdRef.current) {
          e.preventDefault();
          void controllerRef.current?.cancelActiveStroke();
          return;
        }
      }

      if (isEditableField(e.target)) return;

      if (e.code === "Space" && !e.repeat && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        controllerRef.current?.setSpaceHeld(true);
        return;
      }

      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) {
          void handleRedo();
        } else {
          void handleUndo();
        }
        return;
      }

      if (mod && e.key === "0") {
        e.preventDefault();
        controllerRef.current?.fitToViewport();
        return;
      }
      if (mod && e.key === "1") {
        e.preventDefault();
        controllerRef.current?.setActualPixels();
        return;
      }

      if (!mod && !e.altKey) {
        const k = e.key.toLowerCase();
        if (k === "b") setTool("brush");
        else if (k === "h") setTool("hand");
        else if (k === "z") setTool("zoom");
        else if (e.key === "[") setBrushSize((s) => Math.max(2, s - 4));
        else if (e.key === "]") setBrushSize((s) => Math.min(200, s + 4));
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") {
        controllerRef.current?.setSpaceHeld(false);
      }
    };

    const onBlur = () => {
      controllerRef.current?.setSpaceHeld(false);
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [cancelOpacityGesture, handleAbortBlurPreview, handleRedo, handleUndo]);

  const displayedOpacity =
    opacityDraft !== null ? opacityDraft : activeLayer?.opacity ?? 1;
  const isTargetMask = activeTarget?.component === "mask";
  const isActiveLocked = activeLayer
    ? isTargetMask
      ? activeLayer.maskLockContent
      : activeLayer.lockContent
    : false;
  const targetBreadcrumb = activeLayer
    ? isTargetMask
      ? `${activeLayer.name} / Mask · White reveals`
      : `${activeLayer.name} / Pixels`
    : "No target";

  return (
    <div className="workbench">
      {/* Screen-reader live regions (Modern Web Guidance centralized pattern) */}
      <div className="visually-hidden" aria-live="polite" aria-atomic="true">
        {politeAnnouncement}
      </div>

      {/* 40px Contextual Tool Options Bar */}
      <header className="options-bar" aria-label="Tool options and document actions">
        <div className="options-group">
          <span className="brand-mark">GIMP-next</span>
          <span className="divider" aria-hidden="true" />

          <button
            type="button"
            className="btn btn-secondary"
            disabled={busyCmd}
            onClick={() => void handleBrowseOpen()}
          >
            Open XCF…
          </button>

          {fixtures && (
            <>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busyCmd}
                onClick={() => void openXcfPath(fixtures.f0Path)}
                title={fixtures.f0Path}
              >
                Open F0
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busyCmd}
                onClick={() => void openXcfPath(fixtures.f0MissingOpPath)}
                title="Open F0 fixture with missing GEGL operation warning"
              >
                Open Missing-Op
              </button>
            </>
          )}

          <button
            type="button"
            className="btn btn-secondary"
            disabled={!doc || busyCmd}
            onClick={() => void handleSaveCopy()}
          >
            Save Copy…
          </button>

          <span className="divider" aria-hidden="true" />

          <button
            type="button"
            className="btn btn-ghost"
            disabled={!doc?.history.canUndo}
            title={
              doc?.history.undoLabel
                ? `Undo ${doc.history.undoLabel} (⌘Z)`
                : "Nothing to undo"
            }
            onClick={() => void handleUndo()}
          >
            Undo{doc?.history.undoLabel ? `: ${doc.history.undoLabel}` : ""}
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={!doc?.history.canRedo}
            title={
              doc?.history.redoLabel
                ? `Redo ${doc.history.redoLabel} (⇧⌘Z)`
                : "Nothing to redo"
            }
            onClick={() => void handleRedo()}
          >
            Redo{doc?.history.redoLabel ? `: ${doc.history.redoLabel}` : ""}
          </button>
        </div>

        <div className="options-group">
          {tool === "brush" && (
            <>
              <label htmlFor="opt-brush-size" className="inline-label">
                Size
              </label>
              <input
                id="opt-brush-size"
                type="range"
                className="compact-range"
                min={2}
                max={140}
                step={1}
                value={brushSize}
                onChange={(e) => setBrushSize(parseInt(e.target.value, 10))}
              />
              <span className="inline-val tabular">{brushSize} px</span>

              <label htmlFor="opt-hardness" className="inline-label">
                Hardness
              </label>
              <input
                id="opt-hardness"
                type="range"
                className="compact-range"
                min={0.05}
                max={1}
                step={0.05}
                value={brushHardness}
                onChange={(e) => setBrushHardness(parseFloat(e.target.value))}
              />
              <span className="inline-val tabular">
                {Math.round(brushHardness * 100)}%
              </span>

              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={pressureToOpacity}
                  onChange={(e) => setPressureToOpacity(e.target.checked)}
                />
                Pressure
              </label>

              <div className="swatch-row" role="group" aria-label="Brush color">
                {BRUSH_SWATCHES.map((sw) => (
                  <button
                    key={sw.hex}
                    type="button"
                    className={`swatch-btn ${
                      brushColor.toLowerCase() === sw.hex ? "is-active" : ""
                    }`}
                    style={{ backgroundColor: sw.hex }}
                    title={sw.label}
                    aria-label={sw.label}
                    aria-pressed={brushColor.toLowerCase() === sw.hex}
                    onClick={() => setBrushColor(sw.hex)}
                  />
                ))}
              </div>
            </>
          )}

          <span className="divider" aria-hidden="true" />
          <button
            type="button"
            className={`btn btn-ghost ${showTelemetry ? "is-active" : ""}`}
            aria-pressed={showTelemetry}
            onClick={() => setShowTelemetry((v) => !v)}
          >
            Metrics
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={busyCmd}
            onClick={() => void handleRestartWorker()}
            title="Restart the persistent zero-GTK GIMP C worker"
          >
            Restart Engine
          </button>
        </div>
      </header>

      {/* Main 3-Column Area: 48px Tool Rail | Canvas | 320px Inspector */}
      <div className="workbench-body">
        <nav className="tool-rail" aria-label="Editing tools">
          <button
            type="button"
            className={`tool-btn ${tool === "brush" ? "is-active" : ""}`}
            aria-label="Paintbrush tool (B)"
            aria-pressed={tool === "brush"}
            title="Brush (B)"
            onClick={() => setTool("brush")}
          >
            B
          </button>
          <button
            type="button"
            className={`tool-btn ${tool === "hand" ? "is-active" : ""}`}
            aria-label="Hand pan tool (H)"
            aria-pressed={tool === "hand"}
            title="Hand / Pan (H or Space)"
            onClick={() => setTool("hand")}
          >
            H
          </button>
          <button
            type="button"
            className={`tool-btn ${tool === "zoom" ? "is-active" : ""}`}
            aria-label="Zoom tool (Z)"
            aria-pressed={tool === "zoom"}
            title="Zoom (Z; Alt+click zooms out)"
            onClick={() => setTool("zoom")}
          >
            Z
          </button>

          <span className="rail-divider" aria-hidden="true" />

          <button
            type="button"
            className="tool-btn"
            aria-label="Fit document to view"
            title="Fit to view (⌘0)"
            disabled={!doc}
            onClick={() => controllerRef.current?.fitToViewport()}
          >
            Fit
          </button>
          <button
            type="button"
            className="tool-btn tabular"
            aria-label="Zoom to 100%"
            title="Actual pixels 100% (⌘1)"
            disabled={!doc}
            onClick={() => controllerRef.current?.setActualPixels()}
          >
            1:1
          </button>

          <div className="rail-spacer" />
          <div
            className="fg-indicator"
            style={{ backgroundColor: brushColor }}
            title={`Foreground brush color ${brushColor}`}
            aria-label={`Foreground color ${brushColor}`}
          />
        </nav>

        <main className="canvas-column" aria-label="Document workspace">
          {/* 32px Document Tab Strip */}
          <div className="tab-strip" role="tablist" aria-label="Open documents">
            {tabs.length === 0 ? (
              <span className="tab-empty-label">No documents open</span>
            ) : (
              tabs.map((t) => {
                const isSelected = t.snapshot.document === activeDocId;
                return (
                  <div
                    key={t.snapshot.document}
                    role="tab"
                    aria-selected={isSelected}
                    className={`doc-tab ${isSelected ? "is-active" : ""}`}
                    onClick={() => setActiveDocId(t.snapshot.document)}
                  >
                    <span className="tab-name">{t.snapshot.name}</span>
                    {t.snapshot.dirty && (
                      <span
                        className="dirty-dot"
                        title="Unsaved changes"
                        aria-label="unsaved changes"
                      >
                        •
                      </span>
                    )}
                    {t.snapshot.warnings.length > 0 && (
                      <button
                        type="button"
                        className="warn-pill"
                        title="View compatibility warnings"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          setActiveDocId(t.snapshot.document);
                          setCompatOpen(true);
                        }}
                      >
                        {t.snapshot.warnings.length} warn
                      </button>
                    )}
                    <button
                      type="button"
                      className="tab-close-btn"
                      aria-label={`Close ${t.snapshot.name}`}
                      onClick={(ev) => {
                        ev.stopPropagation();
                        void handleCloseDoc(t.snapshot.document);
                      }}
                    >
                      ×
                    </button>
                  </div>
                );
              })
            )}
          </div>

          {/* Actionable Alert / Lock / Worker Crash Banner */}
          {banner && (
            <div
              role={banner.severity === "error" ? "alert" : "status"}
              className={`action-banner is-${banner.severity}`}
            >
              <span className="banner-msg">{banner.message}</span>
              <div className="banner-actions">
                {banner.unlockTarget && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() =>
                      void handleSetLockContent(
                        banner.unlockTarget!.layerId,
                        banner.unlockTarget!.component,
                        false
                      )
                    }
                  >
                    Unlock {banner.unlockTarget.label}
                  </button>
                )}
                {banner.code === "ENGINE_EXITED" && (
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => void handleRestartWorker()}
                  >
                    Restart Engine
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => setBanner(null)}
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {/* WebGL2 Canvas + 2D Overlay Viewport */}
          <div className="canvas-stage" ref={canvasHostRef}>
            <canvas
              ref={glCanvasRef}
              className="gl-canvas"
              aria-label={doc ? `Canvas for ${doc.name}` : "Empty canvas"}
            />
            <canvas
              ref={overlayCanvasRef}
              className="overlay-canvas"
              aria-hidden="true"
            />

            {!doc && (
              <div className="empty-stage-card">
                <h1 className="empty-title">GIMP-next M1.3 Workbench</h1>
                <p className="empty-copy">
                  Tauri 2 + WebGL2 shell backed by a persistent zero-GTK GIMP
                  3.2.8 C worker over binary-framed Protocol v1.
                </p>
                <div className="empty-actions">
                  {fixtures && (
                    <button
                      type="button"
                      className="btn btn-primary"
                      disabled={busyCmd}
                      onClick={() => void openXcfPath(fixtures.f0Path)}
                    >
                      Open Fixture F0 (f0.xcf)
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={busyCmd}
                    onClick={() => void handleBrowseOpen()}
                  >
                    Open Local XCF…
                  </button>
                  {fixtures && (
                    <button
                      type="button"
                      className="btn btn-secondary"
                      disabled={busyCmd}
                      onClick={() =>
                        void openXcfPath(fixtures.f0MissingOpPath)
                      }
                    >
                      Test Missing-Op Warning
                    </button>
                  )}
                </div>
              </div>
            )}

            {doc && (blurPreview || doc.warnings.length > 0) && (
              <div className="viewport-badge-stack">
                {blurPreview && (
                  <span className="view-pill is-accent">
                    Live Blur Preview (uncommitted)
                  </span>
                )}
                {doc.warnings.length > 0 && (
                  <button
                    type="button"
                    className="view-pill is-warning"
                    onClick={() => setCompatOpen(true)}
                  >
                    Approximate composite ({doc.warnings.length} warning
                    {doc.warnings.length === 1 ? "" : "s"})
                  </button>
                )}
              </div>
            )}
          </div>
        </main>

        {/* 320px Right Inspector: Properties above, Layers below */}
        <aside className="inspector-dock" aria-label="Properties and Layers">
          <div className="inspector-top scroller">
            <section className="inspector-section" aria-label="Target properties">
              <div className="section-header">
                <h2 className="section-title">Properties</h2>
                {activeLayer && (
                  <span
                    className={`target-chip ${isTargetMask ? "is-mask" : ""}`}
                  >
                    {isTargetMask ? "Mask" : "Pixels"}
                  </span>
                )}
              </div>

              <div className="breadcrumb-box" aria-live="polite">
                {targetBreadcrumb}
              </div>

              {activeLayer && (
                <>
                  <div className="control-row">
                    <label htmlFor="prop-opacity" className="field-label">
                      Opacity
                    </label>
                    <input
                      id="prop-opacity"
                      type="range"
                      min={0}
                      max={1}
                      step={0.01}
                      value={displayedOpacity}
                      disabled={busyCmd}
                      onPointerDown={() => {
                        if (activeLayer) void beginOpacityGesture(activeLayer);
                      }}
                      onChange={(e) =>
                        void handleOpacityChange(parseFloat(e.target.value))
                      }
                      onPointerUp={() => void commitOpacityGesture()}
                      onBlur={() => {
                        if (opacityGestureRef.current) {
                          void commitOpacityGesture();
                        }
                      }}
                    />
                    <span className="value-readout tabular">
                      {Math.round(displayedOpacity * 100)}%
                    </span>
                  </div>

                  {opacityDraft !== null && (
                    <div className="scrub-hint">
                      Scrubbing live (0 undo steps) · Release to commit or press{" "}
                      <kbd>Esc</kbd> to cancel
                    </div>
                  )}

                  <div className="lock-row">
                    <label className="checkbox-label">
                      <input
                        type="checkbox"
                        checked={isActiveLocked}
                        disabled={busyCmd}
                        onChange={(e) =>
                          void handleSetLockContent(
                            activeLayer.id,
                            isTargetMask ? "mask" : "layer",
                            e.target.checked
                          )
                        }
                      />
                      Lock {isTargetMask ? "mask" : "layer"} content
                    </label>
                    <span className="meta-dim tabular">
                      {activeLayer.width}×{activeLayer.height} @{" "}
                      {activeLayer.offsetX},{activeLayer.offsetY}
                    </span>
                  </div>
                </>
              )}
            </section>

            <BlurInspector
              layer={activeLayer}
              selectedFilter={selectedFilter}
              activePreviewId={blurPreview?.previewId ?? null}
              previewLayerId={blurPreview?.layerId ?? null}
              busy={busyCmd}
              onStartPreview={(layerId, x, y) =>
                void handleStartBlurPreview(layerId, x, y)
              }
              onUpdatePreview={handleUpdateBlurPreview}
              onCommitPreview={() => void handleCommitBlurPreview()}
              onAbortPreview={() => void handleAbortBlurPreview()}
              onReviseFilter={(layerId, filterId, x, y) =>
                void handleReviseFilter(layerId, filterId, x, y)
              }
              onClearSelectedFilter={() => {
                if (!doc) return;
                setTabs((prev) =>
                  prev.map((t) =>
                    t.snapshot.document === doc.document
                      ? { ...t, selectedFilterId: null }
                      : t
                  )
                );
              }}
            />
          </div>

          <div className="inspector-bottom">
            <div className="layers-header">
              <h2 className="section-title">Layers</h2>
              {doc && (
                <span className="meta-dim tabular">
                  Rev {doc.revision} · Undo {doc.history.undoDepth} / Redo{" "}
                  {doc.history.redoDepth}
                </span>
              )}
            </div>
            <div className="layers-scroll scroller">
              <LayerTree
                layers={doc?.layers ?? []}
                target={activeTarget}
                selectedFilterId={activeTab?.selectedFilterId ?? null}
                disabled={busyCmd}
                onSelectTarget={handleSelectTarget}
                onToggleVisibility={(id, vis) =>
                  void handleToggleVisibility(id, vis)
                }
                onToggleFilterVisible={(layerId, filterId, vis) =>
                  void handleToggleFilterVisible(layerId, filterId, vis)
                }
                onSelectFilter={(layerId, fx) => {
                  if (!doc) return;
                  setTabs((prev) =>
                    prev.map((t) =>
                      t.snapshot.document === doc.document
                        ? {
                            ...t,
                            target: { layerId, component: "layer" },
                            selectedFilterId: fx.id,
                          }
                        : t
                    )
                  );
                }}
              />
            </div>
          </div>
        </aside>
      </div>

      {/* Expandable Instrumentation Drawer */}
      {showTelemetry && <TelemetryStrip stats={telemetry} worker={worker} />}

      {/* 24px Status Bar */}
      <footer className="status-bar" aria-label="Document status">
        <div className="status-group tabular">
          <span>{Math.round(viewport.zoom * 100)}%</span>
          {doc ? (
            <>
              <span>
                {doc.width} × {doc.height} px
              </span>
              <span>{doc.precision}</span>
              {doc.colorProfile?.name && (
                <span title={`ICC Profile (${doc.colorProfile.isBuiltin ? "built-in" : "embedded"})`}>
                  {doc.colorProfile.name}
                </span>
              )}
              <span className="status-target">{targetBreadcrumb}</span>
            </>
          ) : (
            <span>Ready</span>
          )}
        </div>
        <div className="status-group tabular">
          {viewport.cursorDocX !== null && viewport.cursorDocY !== null && doc && (
            <span>
              {Math.round(viewport.cursorDocX)}, {Math.round(viewport.cursorDocY)}{" "}
              px
            </span>
          )}
          <span className="status-hint">
            {tool === "brush"
              ? isActiveLocked
                ? "Target locked"
                : isTargetMask
                ? "Painting mask (white reveals, black conceals)"
                : "Drag to paint · Space+drag pans · Wheel zooms"
              : tool === "hand"
              ? "Drag to pan canvas"
              : "Click zooms in · Alt+click zooms out"}
          </span>
        </div>
      </footer>

      {doc && (
        <CompatibilityDialog
          open={compatOpen}
          documentName={doc.name}
          documentPath={doc.path}
          warnings={doc.warnings}
          onClose={() => setCompatOpen(false)}
          onCloseDocument={() => void handleCloseDoc(doc.document)}
        />
      )}
    </div>
  );
};
