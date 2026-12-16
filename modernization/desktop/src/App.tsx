import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import {
  AlignCenterHorizontalSimple,
  ArrowUUpLeft,
  ArrowUUpRight,
  Bandaids,
  Checkerboard,
  Copy,
  CornersIn,
  CornersOut,
  Crop,
  Cursor,
  Desktop,
  Eraser,
  Export,
  Eye,
  EyeSlash,
  Eyedropper,
  FloppyDisk,
  FolderSimplePlus,
  Hand,
  Info,
  LockSimple,
  LockSimpleOpen,
  MagicWand,
  MagnifyingGlass,
  Minus,
  Moon,
  PaintBrush,
  PenNib,
  PencilSimple,
  Plus,
  Question,
  Selection,
  Sliders,
  SquareHalf,
  Stamp,
  Sun,
  TextT,
  Trash,
  X,
} from "@phosphor-icons/react";
import appIconUrl from "./assets/app-icon.png";
import {
  ActiveTarget,
  AssistConfig,
  AssistJob,
  BLEND_MODES,
  ColorSampleResult,
  DEFAULT_PREFS,
  DefaultFixtures,
  DirtyRect,
  DocumentSnapshot,
  EMPTY_TELEMETRY,
  Envelope,
  ExportRecipe,
  FilterNode,
  FilterProperties,
  HistogramResult,
  LayerNode,
  PaintCoord,
  RecoveryEntry,
  SafeModeStatus,
  SupportedFilterOp,
  TelemetryStats,
  WorkerStatus,
  WorkspacePrefs,
  deleteExportRecipe,
  discardRecovery,
  docCommand,
  findLayerById,
  findLayerLocation,
  flattenLayers,
  getAssistConfig,
  getDefaultFixtures,
  getSafeModeStatus,
  getWorkerStatus,
  getWorkspacePrefs,
  listAssistJobs,
  listExportRecipes,
  listRecoverable,
  markStartupHealthy,
  pickDefaultLayer,
  resetSafeMode,
  restartWorker,
  saveExportRecipe,
  saveRecoveryCheckpoint,
  saveWorkspacePrefs,
} from "./protocol";
import { resolveLocale, t } from "./i18n";
import {
  ActiveTool,
  CropRect,
  InspectionBackdrop,
  TileCanvasController,
  ViewportState,
} from "./canvas/TileCanvasController";
import { LayerTree } from "./components/LayerTree";
import { EffectsInspector } from "./components/EffectsInspector";
import { LinkLayerInspector } from "./components/LinkLayerInspector";
import { TextInspector } from "./components/TextInspector";
import { ExportDialog, ExportRequest } from "./components/ExportDialog";
import { ExportRecipesDialog } from "./components/ExportRecipesDialog";
import { CanvasSizeDialog } from "./components/CanvasSizeDialog";
import { CompatibilityDialog } from "./components/CompatibilityDialog";
import { DiagnosticsDialog } from "./components/DiagnosticsDialog";
import { AssistDialog } from "./components/AssistDialog";
import { AutomationDialog } from "./components/AutomationDialog";
import { KeyboardHelpDialog } from "./components/KeyboardHelpDialog";
import { StudioSlider } from "./components/StudioSlider";
import { ColorPickerPopover } from "./components/ColorPickerPopover";
import { WelcomeStudio } from "./components/WelcomeStudio";
import { TelemetryStrip } from "./components/TelemetryStrip";
import { CommandPalette, PaletteCommand } from "./components/CommandPalette";
import {
  CreateDocumentRequest,
  NewDocumentDialog,
} from "./components/NewDocumentDialog";

interface OpenTab {
  snapshot: DocumentSnapshot;
  target: ActiveTarget | null;
  selectedIds: string[];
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
  addAlphaLayerId?: string;
  offerSaveCopy?: boolean;
}

interface OpacityGestureState {
  gestureId: string;
  layerId: string;
  baseline: number;
  pendingValue: number | null;
  inFlight: boolean;
  canceling: boolean;
}

interface EffectPreviewState {
  previewId: string;
  layerId: string;
  operation: SupportedFilterOp;
  pending: FilterProperties | null;
  inFlight: boolean;
}

export const App: React.FC = () => {
  const [prefs, setPrefs] = useState<WorkspacePrefs>(DEFAULT_PREFS);
  const [worker, setWorker] = useState<WorkerStatus | null>(null);
  const [fixtures, setFixtures] = useState<DefaultFixtures | null>(null);
  const [tabs, setTabs] = useState<OpenTab[]>([]);
  const [activeDocId, setActiveDocId] = useState<string | null>(null);

  const [tool, setTool] = useState<ActiveTool>("brush");
  const [backdrop, setBackdrop] = useState<InspectionBackdrop>("checker");
  const [garmentHex, setGarmentHex] = useState("#2d4a3e");
  const [wandThreshold, setWandThreshold] = useState(18);
  const [wandSampleMerged, setWandSampleMerged] = useState(false);
  const [sampleScope, setSampleScope] = useState<"merged" | "layer">("merged");
  const [sampledColor, setSampledColor] = useState<ColorSampleResult | null>(null);
  const [cropRect, setCropRect] = useState<CropRect | null>(null);
  const [cropDeletePixels, setCropDeletePixels] = useState(false);
  const [cloneSource, setCloneSource] = useState<{ x: number; y: number } | null>(null);
  const [draftPathPoints, setDraftPathPoints] = useState<Array<{ x: number; y: number }>>([]);
  const [bottomTab, setBottomTab] = useState<"layers" | "paths">("layers");
  const [histogram, setHistogram] = useState<HistogramResult | null>(null);
  const [recipes, setRecipes] = useState<ExportRecipe[]>([]);
  const [recipesOpen, setRecipesOpen] = useState(false);
  const [assistConfig, setAssistConfig] = useState<AssistConfig>({
    enabled: false,
    endpointUrl: "http://127.0.0.1:8188",
    workflowTemplate: "comfyui-inpaint-v1",
    maxOutputCount: 2,
    timeoutSeconds: 60,
    maxBytes: 16 * 1024 * 1024,
  });
  const [assistJobs, setAssistJobs] = useState<AssistJob[]>([]);
  const [assistOpen, setAssistOpen] = useState(false);
  const [automationOpen, setAutomationOpen] = useState(false);
  const [diagnosticsOpen, setDiagnosticsOpen] = useState(false);
  const [keyboardHelpOpen, setKeyboardHelpOpen] = useState(false);
  const [safeMode, setSafeMode] = useState<SafeModeStatus | null>(null);
  const activeLocale = useMemo(
    () => resolveLocale(prefs.locale ?? "system"),
    [prefs.locale]
  );
  const [brushSize, setBrushSize] = useState(28);
  const [brushHardness, setBrushHardness] = useState(0.6);
  const [pressureToOpacity, setPressureToOpacity] = useState(true);
  const [brushColor, setBrushColor] = useState("#ffffff");
  const [secondaryColor, setSecondaryColor] = useState("#000000");
  const [recentColors, setRecentColors] = useState<string[]>([
    "#5ea3ff",
    "#f06449",
    "#38c172",
    "#f5c249",
  ]);
  const [colorPickerOpen, setColorPickerOpen] = useState(false);
  const [cropAspect, setCropAspect] = useState<"free" | "1:1" | "4:3" | "16:9">("free");
  const [dragHover, setDragHover] = useState(false);

  const selectBrushColor = useCallback((hex: string) => {
    const clean = hex.toLowerCase();
    setBrushColor(clean);
    setRecentColors((prev) => [clean, ...prev.filter((c) => c !== clean)].slice(0, 8));
  }, []);

  const swapColors = useCallback(() => {
    setBrushColor((fg) => {
      setSecondaryColor(fg);
      return secondaryColor;
    });
  }, [secondaryColor]);

  const resetColorsBW = useCallback(() => {
    setBrushColor("#ffffff");
    setSecondaryColor("#000000");
  }, []);

  const [viewport, setViewport] = useState<ViewportState>({
    zoom: 1,
    panX: 0,
    panY: 0,
    cursorDocX: null,
    cursorDocY: null,
  });
  const [telemetry, setTelemetry] = useState<TelemetryStats>(EMPTY_TELEMETRY);
  const [showTelemetry, setShowTelemetry] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [newDocOpen, setNewDocOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [canvasSizeOpen, setCanvasSizeOpen] = useState(false);
  const [recoverable, setRecoverable] = useState<RecoveryEntry[]>([]);
  const [lastCheckpointNote, setLastCheckpointNote] = useState<string | null>(null);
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
  const inspectorDockRef = useRef<HTMLElement | null>(null);

  // Landmarks for F6 / Shift+F6 region cycling (Section 5)
  const regionRefs = useRef<Array<HTMLElement | null>>([null, null, null, null, null]);

  const activeStrokeIdRef = useRef<string | null>(null);
  const opacityGestureRef = useRef<OpacityGestureState | null>(null);
  const blurPreviewRef = useRef<EffectPreviewState | null>(null);

  const activeTab = useMemo(
    () => tabs.find((t) => t.snapshot.document === activeDocId) ?? null,
    [tabs, activeDocId]
  );
  const doc = activeTab?.snapshot ?? null;
  const activeTarget = activeTab?.target ?? null;
  const selectedIds = activeTab?.selectedIds ?? [];
  const activeLayer: LayerNode | null = useMemo(
    () => (doc && activeTarget ? findLayerById(doc.layers, activeTarget.layerId) : null),
    [doc, activeTarget]
  );
  const selectedLayers: LayerNode[] = useMemo(() => {
    if (!doc) return [];
    const list = selectedIds
      .map((id) => findLayerById(doc.layers, id))
      .filter((x): x is LayerNode => x !== null);
    if (list.length === 0 && activeLayer) return [activeLayer];
    return list;
  }, [activeLayer, doc, selectedIds]);

  const isMultiSelect = selectedLayers.length > 1;
  const mixedOpacity = useMemo(() => {
    if (selectedLayers.length <= 1) return false;
    const first = Math.round(selectedLayers[0].opacity * 100);
    return selectedLayers.some((l) => Math.round(l.opacity * 100) !== first);
  }, [selectedLayers]);
  const mixedMode = useMemo(() => {
    if (selectedLayers.length <= 1) return false;
    const first = selectedLayers[0].mode ?? "normal";
    return selectedLayers.some((l) => (l.mode ?? "normal") !== first);
  }, [selectedLayers]);

  const selectedFilter: FilterNode | null = useMemo(() => {
    if (!activeLayer || !activeTab?.selectedFilterId) return null;
    return (
      activeLayer.filters.find((f) => f.id === activeTab.selectedFilterId) ??
      null
    );
  }, [activeLayer, activeTab?.selectedFilterId]);

  const updatePrefs = useCallback((updater: (prev: WorkspacePrefs) => WorkspacePrefs) => {
    setPrefs((prev) => {
      const next = updater(prev);
      void saveWorkspacePrefs(next).catch(() => {});
      return next;
    });
  }, []);

  // Apply theme to root element and notify WebGL surround
  useEffect(() => {
    const root = document.documentElement;
    if (prefs.theme === "system") {
      delete root.dataset.theme;
      root.style.colorScheme = "dark light";
    } else {
      root.dataset.theme = prefs.theme;
      root.style.colorScheme = prefs.theme;
    }
    controllerRef.current?.requestRedraw();
  }, [prefs.theme]);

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
    (
      snap: DocumentSnapshot,
      dirtyRegions?: DirtyRect[],
      explicitTarget?: ActiveTarget | null
    ) => {
      setTabs((prev) =>
        prev.map((tab) => {
          if (tab.snapshot.document !== snap.document) return tab;
          let nextTarget =
            explicitTarget !== undefined ? explicitTarget : tab.target;
          if (!nextTarget || !findLayerById(snap.layers, nextTarget.layerId)) {
            const def = pickDefaultLayer(snap.layers);
            nextTarget = def ? { layerId: def.id, component: "layer" } : null;
          } else {
            const matched = findLayerById(snap.layers, nextTarget.layerId);
            if (matched && nextTarget.component === "mask" && !matched.hasMask) {
              nextTarget = { layerId: matched.id, component: "layer" };
            }
          }
          const validSelected = tab.selectedIds.filter(
            (id) => findLayerById(snap.layers, id) !== null
          );
          const nextSelected =
            explicitTarget && explicitTarget.layerId
              ? [explicitTarget.layerId]
              : validSelected.length > 0
              ? validSelected
              : nextTarget
              ? [nextTarget.layerId]
              : [];

          return {
            ...tab,
            snapshot: snap,
            target: nextTarget,
            selectedIds: nextSelected,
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
          message: `${label} is locked. ${message}`,
          unlockTarget: st.activeTarget
            ? {
                layerId: st.activeTarget.layerId,
                component: comp,
                label,
              }
            : undefined,
        });
        announce(`${label} is locked.`);
        return;
      }

      if (code === "NO_ALPHA_CHANNEL") {
        const st = stateRef.current;
        setBanner({
          severity: "warning",
          code,
          message:
            message ||
            "This layer has no alpha channel. Add an alpha channel before erasing to transparency.",
          addAlphaLayerId: st.activeLayer?.id,
        });
        announce("Layer requires an alpha channel to erase to transparency");
        return;
      }

      if (code === "PROTECTED_DOCUMENT") {
        setBanner({
          severity: "warning",
          code,
          message:
            "This project opened protected due to compatibility warnings. Save a Converted Copy instead of overwriting the original.",
          offerSaveCopy: true,
        });
        announce("Protected document cannot overwrite original");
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

  // Move / translate layer (used by Move tool drag & Arrow key nudges)
  const translateActiveLayer = useCallback(
    async (dx: number, dy: number) => {
      const st = stateRef.current;
      if (!st.doc || !st.activeTarget || (dx === 0 && dy === 0)) return;
      const env = await docCommand<{
        snapshot: DocumentSnapshot;
        dirtyRegions?: DirtyRect[];
      }>("layer.translate", {
        document: st.doc.document,
        incarnation: st.doc.incarnation,
        baseRevision: st.doc.revision,
        arguments: { layerId: st.activeTarget.layerId, dx, dy },
      });
      recordCommandTiming("layer.translate", env);
      if (env.ok && env.data?.snapshot) {
        applySnapshot(env.data.snapshot, env.data.dirtyRegions);
        announce(`Moved layer by ${dx}, ${dy} pixels`);
      } else {
        handleProtocolFailure("layer.translate", env);
      }
    },
    [announce, applySnapshot, handleProtocolFailure, recordCommandTiming]
  );

  // Selection & Type canvas interactions (M3)
  const handleRectSelect = useCallback(
    async (x: number, y: number, width: number, height: number) => {
      const st = stateRef.current;
      if (!st.doc) return;
      const env = await docCommand<{
        snapshot: DocumentSnapshot;
        dirtyRegions?: DirtyRect[];
      }>("select.rect", {
        document: st.doc.document,
        incarnation: st.doc.incarnation,
        arguments: { x, y, width, height, mode: "replace", feather: 0 },
      });
      recordCommandTiming("select.rect", env);
      if (env.ok && env.data?.snapshot) {
        applySnapshot(env.data.snapshot, env.data.dirtyRegions);
        announce(`Selected ${width} by ${height} pixels`);
      } else {
        handleProtocolFailure("select.rect", env);
      }
    },
    [announce, applySnapshot, handleProtocolFailure, recordCommandTiming]
  );

  const handleWandSelect = useCallback(
    async (x: number, y: number) => {
      const st = stateRef.current;
      if (!st.doc) return;
      const wandArgs: Record<string, unknown> = {
        x,
        y,
        threshold: st.wandThreshold,
        sampleMerged: st.wandSampleMerged,
        antialias: true,
        mode: "replace",
      };
      if (!st.wandSampleMerged && st.activeTarget?.layerId) {
        wandArgs.layerId = st.activeTarget.layerId;
      }
      const env = await docCommand<{
        snapshot: DocumentSnapshot;
        dirtyRegions?: DirtyRect[];
      }>("select.contiguous", {
        document: st.doc.document,
        incarnation: st.doc.incarnation,
        arguments: wandArgs,
      });
      recordCommandTiming("select.contiguous", env);
      if (env.ok && env.data?.snapshot) {
        applySnapshot(env.data.snapshot, env.data.dirtyRegions);
        announce("Contiguous region selected");
      } else {
        handleProtocolFailure("select.contiguous", env);
      }
    },
    [announce, applySnapshot, handleProtocolFailure, recordCommandTiming]
  );

  const handlePlaceText = useCallback(
    async (x: number, y: number) => {
      const st = stateRef.current;
      if (!st.doc) return;
      const env = await docCommand<{
        layerId: string;
        snapshot: DocumentSnapshot;
        dirtyRegions?: DirtyRect[];
      }>("text.create", {
        document: st.doc.document,
        incarnation: st.doc.incarnation,
        arguments: {
          content: "New Title",
          fontSize: 48,
          colorHex: st.brushColor,
          x,
          y,
          name: "Title",
        },
      });
      recordCommandTiming("text.create", env);
      if (env.ok && env.data?.snapshot) {
        applySnapshot(env.data.snapshot, env.data.dirtyRegions, {
          layerId: env.data.layerId,
          component: "layer",
        });
        announce("Created live text layer");
      } else {
        handleProtocolFailure("text.create", env);
      }
    },
    [announce, applySnapshot, handleProtocolFailure, recordCommandTiming]
  );

  // Authoritative Eyedropper sample (excludes overlays & inspection backdrops)
  const handleSampleColor = useCallback(
    async (x: number, y: number) => {
      const st = stateRef.current;
      if (!st.doc) return;
      const args: Record<string, unknown> = {
        x,
        y,
        scope: st.sampleScope,
        radius: 0,
      };
      if (st.sampleScope === "layer" && st.activeTarget?.layerId) {
        args.layerId = st.activeTarget.layerId;
      }
      const env = await docCommand<ColorSampleResult>("color.sample", {
        document: st.doc.document,
        incarnation: st.doc.incarnation,
        arguments: args,
      });
      recordCommandTiming("color.sample", env);
      if (env.ok && env.data) {
        setSampledColor(env.data);
        setBrushColor(env.data.srgbHex);
        announce(`Sampled ${env.data.srgbHex}`);
      } else {
        handleProtocolFailure("color.sample", env);
      }
    },
    [announce, handleProtocolFailure, recordCommandTiming]
  );

  const stateRef = useRef({
    doc,
    tool,
    activeTarget,
    activeLayer,
    brushSize,
    brushHardness,
    pressureToOpacity,
    brushColor,
    wandThreshold,
    wandSampleMerged,
    sampleScope,
    cloneSource,
    translateActiveLayer,
    handleRectSelect,
    handleWandSelect,
    handlePlaceText,
    handleSampleColor,
  });
  stateRef.current = {
    doc,
    tool,
    activeTarget,
    activeLayer,
    brushSize,
    brushHardness,
    pressureToOpacity,
    brushColor,
    wandThreshold,
    wandSampleMerged,
    sampleScope,
    cloneSource,
    translateActiveLayer,
    handleRectSelect,
    handleWandSelect,
    handlePlaceText,
    handleSampleColor,
  };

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
      onMoveCommit: async (dx, dy) => {
        await stateRef.current.translateActiveLayer(dx, dy);
      },
      onRectSelect: async (x, y, w, h) => {
        await stateRef.current.handleRectSelect(x, y, w, h);
      },
      onWandSelect: async (x, y) => {
        await stateRef.current.handleWandSelect(x, y);
      },
      onPlaceText: async (x, y) => {
        await stateRef.current.handlePlaceText(x, y);
      },
      onSampleColor: async (x, y) => {
        await stateRef.current.handleSampleColor(x, y);
      },
      onCropRectChange: (rect) => {
        setCropRect(rect);
      },
      onSetCloneSource: (pt) => {
        setCloneSource(pt);
        announce(`Clone/Heal source set to ${pt.x}, ${pt.y}`);
      },
      onAddPathPoint: (pt) => {
        setDraftPathPoints((prev) => {
          const next = [...prev, pt];
          controllerRef.current?.setDraftPathPoints(next);
          return next;
        });
      },
      onStrokeBegin: async (coord: PaintCoord) => {
        const st = stateRef.current;
        if (!st.doc || !st.activeTarget) return false;
        const paintTool =
          st.tool === "eraser"
            ? "eraser"
            : st.tool === "pencil"
            ? "pencil"
            : st.tool === "clone"
            ? "clone"
            : st.tool === "heal"
            ? "heal"
            : "brush";
        if ((paintTool === "clone" || paintTool === "heal") && !st.cloneSource) {
          setBanner({
            severity: "warning",
            message: `Alt+click on the canvas first to set a ${paintTool} source point.`,
          });
          return false;
        }
        const strokeArgs: Record<string, unknown> = {
          tool: paintTool,
          layerId: st.activeTarget.layerId,
          component: st.activeTarget.component,
          brushSize: st.brushSize,
          hardness: paintTool === "pencil" ? 1.0 : st.brushHardness,
          pressureToOpacity: paintTool === "pencil" ? false : st.pressureToOpacity,
          colorHex: st.brushColor,
          coords: {
            x: coord.x,
            y: coord.y,
            pressure: coord.pressure,
            xtilt: coord.xtilt ?? 0,
            ytilt: coord.ytilt ?? 0,
          },
        };
        if ((paintTool === "clone" || paintTool === "heal") && st.cloneSource) {
          strokeArgs.sourceX = st.cloneSource.x;
          strokeArgs.sourceY = st.cloneSource.y;
          strokeArgs.aligned = true;
          strokeArgs.sampleMerged = false;
        }
        const env = await docCommand<{
          strokeId: string;
          dirtyRegions?: DirtyRect[];
        }>("paint.begin", {
          document: st.doc.document,
          incarnation: st.doc.incarnation,
          baseRevision: st.doc.revision,
          arguments: strokeArgs,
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

  useEffect(() => {
    controllerRef.current?.setTool(tool);
  }, [tool]);

  useEffect(() => {
    controllerRef.current?.setBackdrop(backdrop, garmentHex);
  }, [backdrop, garmentHex]);

  useEffect(() => {
    if (doc?.selection && !doc.selection.empty) {
      controllerRef.current?.setSelectionRect({
        x: doc.selection.x,
        y: doc.selection.y,
        width: doc.selection.width,
        height: doc.selection.height,
      });
    } else {
      controllerRef.current?.setSelectionRect(null);
    }
  }, [
    doc?.selection?.empty,
    doc?.selection?.x,
    doc?.selection?.y,
    doc?.selection?.width,
    doc?.selection?.height,
  ]);

  useEffect(() => {
    controllerRef.current?.setBrushSize(brushSize);
  }, [brushSize]);

  useEffect(() => {
    controllerRef.current?.setViewportInsets(
      focusMode
        ? { left: 24, right: 24, top: 62, bottom: 72 }
        : { left: 78, right: prefs.inspectorWidth + 28, top: 64, bottom: 74 }
    );
  }, [focusMode, prefs.inspectorWidth]);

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

  // Initial host + workspace prefs + Safe Mode + crash recovery discovery
  useEffect(() => {
    const isTauri =
      typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
    if (!isTauri) {
      return;
    }
    void getSafeModeStatus()
      .then((sm) => setSafeMode(sm))
      .catch(() => {});
    void refreshWorkerStatus().then(() => {
      void markStartupHealthy()
        .then((sm) => setSafeMode(sm))
        .catch(() => {});
    });
    void getDefaultFixtures()
      .then((fx) => setFixtures(fx))
      .catch(() => {});
    void getWorkspacePrefs()
      .then((loaded) => setPrefs(loaded))
      .catch(() => {});
    void listRecoverable()
      .then((entries) => setRecoverable(entries))
      .catch(() => {});
    void listExportRecipes()
      .then((list) => setRecipes(list))
      .catch(() => {});
    void getAssistConfig()
      .then((cfg) => setAssistConfig(cfg))
      .catch(() => {});
  }, [refreshWorkerStatus]);

  useEffect(() => {
    document.documentElement.lang = activeLocale;
  }, [activeLocale]);

  // Poll background local assistance jobs only while one is running (zero background probes when idle/disabled)
  useEffect(() => {
    if (!assistConfig.enabled) return;
    const hasRunning = assistJobs.some(
      (j) => j.state === "running" || j.state === "queued"
    );
    if (!hasRunning && !assistOpen) return;
    const id = window.setInterval(() => {
      void listAssistJobs()
        .then(setAssistJobs)
        .catch(() => {});
    }, 600);
    return () => window.clearInterval(id);
  }, [assistConfig.enabled, assistJobs, assistOpen]);

  // Periodic idle crash-recovery checkpoint for dirty documents (Section 8)
  useEffect(() => {
    if (!doc || !doc.dirty) return;
    const docKey = doc.path || doc.document;
    const timer = window.setTimeout(() => {
      void saveRecoveryCheckpoint({
        document: doc.document,
        incarnation: doc.incarnation,
        docKey,
        displayName: doc.name,
        sourcePath: doc.path,
        revision: doc.revision,
        width: doc.width,
        height: doc.height,
      })
        .then((entry) => {
          setLastCheckpointNote(`Recovery checkpoint rev ${entry.revision}`);
          void listRecoverable().then(setRecoverable).catch(() => {});
        })
        .catch(() => {});
    }, 15000);
    return () => window.clearTimeout(timer);
  }, [doc?.document, doc?.incarnation, doc?.revision, doc?.dirty, doc?.name, doc?.path, doc?.width, doc?.height]);

  // Document lifecycle
  const addRecentFile = useCallback(
    (path: string, name: string) => {
      if (!path) return;
      updatePrefs((prev) => {
        if (!prev.recentEnabled) return prev;
        const filtered = prev.recentFiles.filter((r) => r.path !== path);
        return {
          ...prev,
          recentFiles: [
            { path, name, lastOpenedMs: Date.now() },
            ...filtered,
          ].slice(0, 12),
        };
      });
    },
    [updatePrefs]
  );

  const openAnyPath = useCallback(
    async (path: string) => {
      const lower = path.toLowerCase();
      const isRaster =
        lower.endsWith(".png") ||
        lower.endsWith(".jpg") ||
        lower.endsWith(".jpeg") ||
        lower.endsWith(".webp") ||
        lower.endsWith(".tif") ||
        lower.endsWith(".tiff");
      const cmd = isRaster ? "document.importImage" : "document.open";

      setBusyCmd(true);
      setBanner(null);
      try {
        const env = await docCommand<{ snapshot: DocumentSnapshot }>(cmd, {
          arguments: { path },
        });
        recordCommandTiming(cmd, env);
        await refreshWorkerStatus();
        if (!env.ok || !env.data?.snapshot) {
          handleProtocolFailure(cmd, env);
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
            selectedIds: initialTarget ? [initialTarget.layerId] : [],
            selectedFilterId: null,
          },
        ]);
        setActiveDocId(snap.document);
        if (!isRaster && snap.path) {
          addRecentFile(snap.path, snap.name);
        }
        if (snap.warnings.length > 0) {
          setCompatOpen(true);
        }
        announce(`${isRaster ? "Imported" : "Opened"} ${snap.name}`);
      } finally {
        setBusyCmd(false);
      }
    },
    [
      addRecentFile,
      announce,
      handleProtocolFailure,
      recordCommandTiming,
      refreshWorkerStatus,
    ]
  );

  // Note: openAnyPath handles both XCF projects and raster imports cleanly.

  const handleCreateDocument = useCallback(
    async (req: CreateDocumentRequest) => {
      const isTauri =
        typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
      if (!isTauri) {
        // Clean UI preview snapshot when viewed outside native Tauri desktop shell
        const previewDocId = `preview-${Date.now()}`;
        const previewSnap: DocumentSnapshot = {
          document: previewDocId,
          incarnation: 1,
          revision: 1,
          path: "",
          name: req.name || "Untitled Studio",
          width: req.width,
          height: req.height,
          resolutionX: req.resolutionX,
          resolutionY: req.resolutionY,
          precision: req.precision,
          colorProfile: {
            name: "GIMP built-in sRGB",
            isRgb: true,
            isLinear: false,
            isBuiltin: true,
          },
          dirty: false,
          dirtyCount: 0,
          warnings: [],
          history: {
            canUndo: true,
            undoLabel: "Paintbrush",
            canRedo: false,
            redoLabel: null,
            undoDepth: 3,
            redoDepth: 0,
          },
          layers: [
            {
              id: "preview-subject",
              name: "Subject",
              kind: "layer",
              visible: true,
              opacity: 0.92,
              mode: "normal",
              width: req.width,
              height: req.height,
              offsetX: 0,
              offsetY: 0,
              hasAlpha: true,
              hasMask: true,
              maskId: "preview-mask-1",
              maskApplied: true,
              showMask: false,
              lockContent: false,
              maskLockContent: false,
              filters: [
                {
                  id: "preview-fx-1",
                  name: "Gaussian Blur",
                  operation: "gegl:gaussian-blur",
                  visible: true,
                  properties: { stdDevX: 4.5, stdDevY: 4.5 },
                },
              ],
              children: [],
            },
            {
              id: "preview-bg",
              name: "Background",
              kind: "layer",
              visible: true,
              opacity: 1,
              mode: "normal",
              width: req.width,
              height: req.height,
              offsetX: 0,
              offsetY: 0,
              hasAlpha: false,
              hasMask: false,
              maskId: null,
              maskApplied: false,
              showMask: false,
              lockContent: false,
              maskLockContent: false,
              filters: [],
              children: [],
            },
          ],
          paths: [],
        };
        setTabs((prev) => [
          ...prev,
          {
            snapshot: previewSnap,
            target: { layerId: "preview-subject", component: "layer" },
            selectedIds: ["preview-subject"],
            selectedFilterId: null,
          },
        ]);
        setActiveDocId(previewDocId);
        return;
      }
      setBusyCmd(true);
      setBanner(null);
      try {
        const env = await docCommand<{ snapshot: DocumentSnapshot }>(
          "document.create",
          {
            arguments: {
              name: req.name,
              width: req.width,
              height: req.height,
              resolutionX: req.resolutionX,
              resolutionY: req.resolutionY,
              precision: req.precision,
              background: req.background,
            },
          }
        );
        recordCommandTiming("document.create", env);
        await refreshWorkerStatus();
        if (!env.ok || !env.data?.snapshot) {
          handleProtocolFailure("document.create", env);
          return;
        }
        updatePrefs((prev) => ({
          ...prev,
          lastNewDoc: {
            width: req.width,
            height: req.height,
            unit: req.unit,
            resolution: req.resolutionX,
            precision: req.precision,
            background: req.background,
          },
        }));
        const snap = env.data.snapshot;
        const def = pickDefaultLayer(snap.layers);
        const target = def ? { layerId: def.id, component: "layer" as const } : null;
        setTabs((prev) => [
          ...prev,
          {
            snapshot: snap,
            target,
            selectedIds: target ? [target.layerId] : [],
            selectedFilterId: null,
          },
        ]);
        setActiveDocId(snap.document);
        announce(`Created ${snap.name} (${snap.width} by ${snap.height})`);
      } finally {
        setBusyCmd(false);
      }
    },
    [
      announce,
      handleProtocolFailure,
      recordCommandTiming,
      refreshWorkerStatus,
      updatePrefs,
    ]
  );

  const handleBrowseOpen = useCallback(async () => {
    const selected = await openDialog({
      multiple: false,
      title: "Open GIMP XCF or Import Image",
      filters: [
        { name: "GIMP & Images", extensions: ["xcf", "png", "jpg", "jpeg", "webp"] },
        { name: "GIMP XCF", extensions: ["xcf"] },
        { name: "Raster Images", extensions: ["png", "jpg", "jpeg", "webp"] },
      ],
    });
    if (typeof selected === "string" && selected.length > 0) {
      await openAnyPath(selected);
    }
  }, [openAnyPath]);

  const handleExportImage = useCallback(
    async (req: ExportRequest) => {
      if (!doc) return;
      const stem = doc.name.replace(/\.(xcf|png|jpe?g|webp)$/i, "");
      const ext = req.format === "jpeg" ? "jpg" : req.format;
      const suggested = fixtures
        ? `${fixtures.defaultSaveDir}/${stem}.${ext}`
        : `${stem}.${ext}`;

      const dest = await saveDialog({
        title: `Export ${req.format.toUpperCase()} — ${doc.name}`,
        defaultPath: suggested,
        filters: [{ name: req.format.toUpperCase(), extensions: [ext] }],
      });
      if (!dest) return;

      setBusyCmd(true);
      try {
        const exportArgs: Record<string, unknown> = {
          destPath: dest,
          format: req.format,
          quality: req.quality,
          matteHex: req.matteHex,
        };
        if (req.format === "png" || req.format === "tiff") {
          exportArgs.bitDepth = req.bitDepth;
        }
        const env = await docCommand<{
          destPath: string;
          format: string;
          width: number;
          height: number;
          bytes: number;
        }>("document.exportImage", {
          document: doc.document,
          incarnation: doc.incarnation,
          arguments: exportArgs,
        });
        recordCommandTiming("document.exportImage", env);
        if (!env.ok || !env.data) {
          handleProtocolFailure("document.exportImage", env);
          return;
        }
        setBanner({
          severity: "info",
          message: `Exported ${env.data.format.toUpperCase()} (${env.data.width}×${env.data.height}, ${(
            env.data.bytes / 1024
          ).toFixed(1)} KiB) to ${env.data.destPath}. Project save state unchanged.`,
        });
        announce(`Exported ${env.data.format.toUpperCase()}`);
      } finally {
        setBusyCmd(false);
      }
    },
    [announce, doc, fixtures, handleProtocolFailure, recordCommandTiming]
  );

  // M3 Type, Selection, Canvas Size & Align handlers
  const handleUpdateText = useCallback(
    async (params: {
      layerId: string;
      content: string;
      fontSize: number;
      colorHex: string;
    }) => {
      if (!doc) return;
      const env = await docCommand<{
        snapshot: DocumentSnapshot;
        dirtyRegions?: DirtyRect[];
      }>("text.update", {
        document: doc.document,
        incarnation: doc.incarnation,
        baseRevision: doc.revision,
        arguments: params,
      });
      recordCommandTiming("text.update", env);
      if (env.ok && env.data?.snapshot) {
        applySnapshot(env.data.snapshot, env.data.dirtyRegions);
        announce("Updated live text layer");
      } else {
        handleProtocolFailure("text.update", env);
      }
    },
    [announce, applySnapshot, doc, handleProtocolFailure, recordCommandTiming]
  );

  const handleSelectAction = useCallback(
    async (cmd: "select.all" | "select.clear" | "select.invert") => {
      if (!doc) return;
      const env = await docCommand<{
        snapshot: DocumentSnapshot;
        dirtyRegions?: DirtyRect[];
      }>(cmd, {
        document: doc.document,
        incarnation: doc.incarnation,
      });
      recordCommandTiming(cmd, env);
      if (env.ok && env.data?.snapshot) {
        applySnapshot(env.data.snapshot, env.data.dirtyRegions);
        announce(
          cmd === "select.all"
            ? "Selected all"
            : cmd === "select.clear"
            ? "Selection cleared"
            : "Selection inverted"
        );
      } else {
        handleProtocolFailure(cmd, env);
      }
    },
    [announce, applySnapshot, doc, handleProtocolFailure, recordCommandTiming]
  );

  const handleMaskBackground = useCallback(async () => {
    if (!doc || !activeLayer) return;
    const env = await docCommand<{
      maskId: string;
      snapshot: DocumentSnapshot;
      dirtyRegions?: DirtyRect[];
    }>("select.maskBackground", {
      document: doc.document,
      incarnation: doc.incarnation,
      baseRevision: doc.revision,
      arguments: { layerId: activeLayer.id },
    });
    recordCommandTiming("select.maskBackground", env);
    if (env.ok && env.data?.snapshot) {
      applySnapshot(env.data.snapshot, env.data.dirtyRegions, {
        layerId: activeLayer.id,
        component: "mask",
      });
      setBrushColor("#ffffff");
      announce(`Masked background on ${activeLayer.name}`);
    } else {
      handleProtocolFailure("select.maskBackground", env);
    }
  }, [activeLayer, announce, applySnapshot, doc, handleProtocolFailure, recordCommandTiming]);

  const handleAlignCenter = useCallback(async () => {
    if (!doc || !activeLayer) return;
    const env = await docCommand<{
      snapshot: DocumentSnapshot;
      dirtyRegions?: DirtyRect[];
    }>("layer.alignCenter", {
      document: doc.document,
      incarnation: doc.incarnation,
      baseRevision: doc.revision,
      arguments: { layerId: activeLayer.id },
    });
    recordCommandTiming("layer.alignCenter", env);
    if (env.ok && env.data?.snapshot) {
      applySnapshot(env.data.snapshot, env.data.dirtyRegions);
      announce(`Centered ${activeLayer.name}`);
    } else {
      handleProtocolFailure("layer.alignCenter", env);
    }
  }, [activeLayer, announce, applySnapshot, doc, handleProtocolFailure, recordCommandTiming]);

  const handleApplyCanvasAndResolution = useCallback(
    async (opts: {
      canvas?: { width: number; height: number };
      ppi?: number;
    }) => {
      if (!doc) return;
      let currentDoc = doc;
      if (opts.canvas) {
        const env = await docCommand<{
          snapshot: DocumentSnapshot;
          dirtyRegions?: DirtyRect[];
        }>("image.resizeCanvas", {
          document: currentDoc.document,
          incarnation: currentDoc.incarnation,
          baseRevision: currentDoc.revision,
          arguments: { width: opts.canvas.width, height: opts.canvas.height },
        });
        recordCommandTiming("image.resizeCanvas", env);
        if (env.ok && env.data?.snapshot) {
          currentDoc = env.data.snapshot;
          applySnapshot(env.data.snapshot, env.data.dirtyRegions);
          announce(
            `Resized canvas to ${opts.canvas.width} by ${opts.canvas.height} pixels`
          );
        } else {
          handleProtocolFailure("image.resizeCanvas", env);
          return;
        }
      }
      if (opts.ppi !== undefined) {
        const env = await docCommand<{ snapshot: DocumentSnapshot }>(
          "image.setResolution",
          {
            document: currentDoc.document,
            incarnation: currentDoc.incarnation,
            arguments: { resolutionX: opts.ppi, resolutionY: opts.ppi },
          }
        );
        recordCommandTiming("image.setResolution", env);
        if (env.ok && env.data?.snapshot) {
          applySnapshot(env.data.snapshot);
          announce(`Print resolution set to ${opts.ppi} ppi`);
        } else {
          handleProtocolFailure("image.setResolution", env);
        }
      }
    },
    [announce, applySnapshot, doc, handleProtocolFailure, recordCommandTiming]
  );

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
  }, [announce, applySnapshot, doc, fixtures, handleProtocolFailure, recordCommandTiming]);

  const handleSaveProject = useCallback(async () => {
    if (!doc) return;
    if (doc.compatibility?.protectedOpen) {
      setBanner({
        severity: "warning",
        code: "PROTECTED_DOCUMENT",
        message:
          "This project opened protected due to missing operations. Use Save Converted Copy instead of overwriting the original.",
        offerSaveCopy: true,
      });
      setCompatOpen(true);
      return;
    }
    let destPath: string | undefined;
    if (!doc.path || doc.imported) {
      const stem = doc.name.replace(/\.(xcf|png|jpe?g|webp)$/i, "");
      const suggested = fixtures
        ? `${fixtures.defaultSaveDir}/${stem}.xcf`
        : `${stem}.xcf`;
      const picked = await saveDialog({
        title: `Save Project — ${doc.name}`,
        defaultPath: suggested,
        filters: [{ name: "GIMP XCF", extensions: ["xcf"] }],
      });
      if (!picked) return;
      destPath = picked;
    }
    setBusyCmd(true);
    try {
      const args: Record<string, unknown> = { expectedRevision: doc.revision };
      if (destPath) args.destPath = destPath;
      const env = await docCommand<{
        destPath: string;
        savedRevision: number;
        snapshot: DocumentSnapshot;
      }>("document.save", {
        document: doc.document,
        incarnation: doc.incarnation,
        arguments: args,
      });
      recordCommandTiming("document.save", env);
      if (!env.ok || !env.data?.snapshot) {
        handleProtocolFailure("document.save", env);
        return;
      }
      applySnapshot(env.data.snapshot);
      const docKey = doc.path || doc.document;
      void discardRecovery(docKey).then(() =>
        setRecoverable((r) => r.filter((x) => x.docKey !== docKey))
      );
      setBanner({
        severity: "info",
        message: `Saved project (rev ${env.data.savedRevision}) to ${env.data.destPath}.`,
      });
      announce(`Saved ${env.data.snapshot.name}`);
    } finally {
      setBusyCmd(false);
    }
  }, [
    announce,
    applySnapshot,
    doc,
    fixtures,
    handleProtocolFailure,
    recordCommandTiming,
  ]);

  const handleAddAlphaChannel = useCallback(
    async (layerId: string) => {
      if (!doc) return;
      const env = await docCommand<{
        snapshot: DocumentSnapshot;
        dirtyRegions?: DirtyRect[];
      }>("layer.addAlpha", {
        document: doc.document,
        incarnation: doc.incarnation,
        baseRevision: doc.revision,
        arguments: { layerId },
      });
      recordCommandTiming("layer.addAlpha", env);
      if (env.ok && env.data?.snapshot) {
        applySnapshot(env.data.snapshot, env.data.dirtyRegions);
        setBanner(null);
        announce("Added alpha channel");
      } else {
        handleProtocolFailure("layer.addAlpha", env);
      }
    },
    [announce, applySnapshot, doc, handleProtocolFailure, recordCommandTiming]
  );

  const handleCommitCrop = useCallback(async () => {
    if (!doc || !cropRect) return;
    const env = await docCommand<{
      snapshot: DocumentSnapshot;
      dirtyRegions?: DirtyRect[];
    }>("image.crop", {
      document: doc.document,
      incarnation: doc.incarnation,
      baseRevision: doc.revision,
      arguments: {
        x: cropRect.x,
        y: cropRect.y,
        width: cropRect.width,
        height: cropRect.height,
        deletePixels: cropDeletePixels,
      },
    });
    recordCommandTiming("image.crop", env);
    if (env.ok && env.data?.snapshot) {
      setCropRect(null);
      controllerRef.current?.setCropRect(null);
      applySnapshot(env.data.snapshot, env.data.dirtyRegions);
      announce(
        cropDeletePixels
          ? `Cropped and trimmed pixels to ${cropRect.width} by ${cropRect.height}`
          : `Cropped canvas non-destructively to ${cropRect.width} by ${cropRect.height}`
      );
    } else {
      handleProtocolFailure("image.crop", env);
    }
  }, [
    announce,
    applySnapshot,
    cropDeletePixels,
    cropRect,
    doc,
    handleProtocolFailure,
    recordCommandTiming,
  ]);

  const handleCancelCrop = useCallback(() => {
    setCropRect(null);
    controllerRef.current?.setCropRect(null);
  }, []);

  // M5: Histogram, Retained Links (A04), Export Recipes (W3/A06), Vector Paths
  const handleRefreshHistogram = useCallback(async () => {
    if (!doc) return;
    const env = await docCommand<HistogramResult>("image.histogram", {
      document: doc.document,
      incarnation: doc.incarnation,
      arguments: { scope: "merged", bins: 64 },
    });
    recordCommandTiming("image.histogram", env);
    if (env.ok && env.data) {
      setHistogram(env.data);
    }
  }, [doc, recordCommandTiming]);

  const handlePlaceLinked = useCallback(async () => {
    if (!doc) return;
    const picked = await openDialog({
      title: "Place Linked Asset (Retained Transform)",
      multiple: false,
      filters: [
        { name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "tif", "tiff"] },
      ],
    });
    if (!picked || Array.isArray(picked)) return;
    setBusyCmd(true);
    try {
      const env = await docCommand<{
        layerId: string;
        snapshot: DocumentSnapshot;
        dirtyRegions?: DirtyRect[];
      }>("layer.placeLinked", {
        document: doc.document,
        incarnation: doc.incarnation,
        baseRevision: doc.revision,
        arguments: { path: picked, x: 0, y: 0 },
      });
      recordCommandTiming("layer.placeLinked", env);
      if (env.ok && env.data?.snapshot) {
        applySnapshot(env.data.snapshot, env.data.dirtyRegions, {
          layerId: env.data.layerId,
          component: "layer",
        });
        announce("Placed retained linked asset");
      } else {
        handleProtocolFailure("layer.placeLinked", env);
      }
    } finally {
      setBusyCmd(false);
    }
  }, [announce, applySnapshot, doc, handleProtocolFailure, recordCommandTiming]);

  const handleSetTransform = useCallback(
    async (
      layerId: string,
      scaleX: number,
      scaleY: number,
      allowResample: boolean
    ) => {
      if (!doc) return;
      const env = await docCommand<{
        snapshot: DocumentSnapshot;
        dirtyRegions?: DirtyRect[];
      }>("layer.setTransform", {
        document: doc.document,
        incarnation: doc.incarnation,
        baseRevision: doc.revision,
        arguments: { layerId, scaleX, scaleY, allowResample },
      });
      recordCommandTiming("layer.setTransform", env);
      if (env.ok && env.data?.snapshot) {
        applySnapshot(env.data.snapshot, env.data.dirtyRegions);
        announce(`Scaled layer to ${Math.round(scaleX * 100)}%`);
      } else {
        handleProtocolFailure("layer.setTransform", env);
      }
    },
    [announce, applySnapshot, doc, handleProtocolFailure, recordCommandTiming]
  );

  const handleRepairLink = useCallback(
    async (layerId: string) => {
      if (!doc) return;
      const picked = await openDialog({
        title: "Locate Replacement Asset for Linked Layer",
        multiple: false,
        filters: [
          { name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "tif", "tiff"] },
        ],
      });
      if (!picked || Array.isArray(picked)) return;
      const env = await docCommand<{
        snapshot: DocumentSnapshot;
        dirtyRegions?: DirtyRect[];
      }>("layer.repairLink", {
        document: doc.document,
        incarnation: doc.incarnation,
        baseRevision: doc.revision,
        arguments: { layerId, path: picked },
      });
      recordCommandTiming("layer.repairLink", env);
      if (env.ok && env.data?.snapshot) {
        applySnapshot(env.data.snapshot, env.data.dirtyRegions);
        announce("Repaired linked layer source");
      } else {
        handleProtocolFailure("layer.repairLink", env);
      }
    },
    [announce, applySnapshot, doc, handleProtocolFailure, recordCommandTiming]
  );

  const handleRunRecipe = useCallback(
    async (recipe: ExportRecipe) => {
      if (!doc) return;
      const destDir = await openDialog({
        title: `Choose Output Folder for Recipe "${recipe.name}"`,
        directory: true,
        multiple: false,
      });
      if (!destDir || Array.isArray(destDir)) return;
      setBusyCmd(true);
      try {
        const sep = destDir.endsWith("/") || destDir.endsWith("\\") ? "" : "/";
        const env = await docCommand<{
          revision: number;
          outputs: Array<{
            destPath: string;
            scale: number;
            width: number;
            height: number;
            bytes: number;
          }>;
        }>("export.recipeRun", {
          document: doc.document,
          incarnation: doc.incarnation,
          arguments: {
            source: {
              kind: recipe.sourceKind,
              ...(recipe.sourceKind !== "document" && recipe.sourceLayerId
                ? { layerId: recipe.sourceLayerId }
                : {}),
            },
            bounds:
              recipe.boundsMode === "fixed"
                ? {
                    mode: "fixed",
                    x: recipe.boundsX,
                    y: recipe.boundsY,
                    width: recipe.boundsWidth,
                    height: recipe.boundsHeight,
                  }
                : { mode: recipe.boundsMode },
            sampling: recipe.sampling,
            trim: recipe.trim,
            outputs: recipe.outputs.map((o) => ({
              scale: o.scale,
              destPath: `${destDir}${sep}${o.filename}`,
              format: recipe.format,
              quality: recipe.quality,
              matteHex: recipe.matteHex,
              ...(recipe.format === "png" || recipe.format === "tiff"
                ? { bitDepth: recipe.bitDepth }
                : {}),
            })),
          },
        });
        recordCommandTiming("export.recipeRun", env);
        if (!env.ok || !env.data) {
          handleProtocolFailure("export.recipeRun", env);
          return;
        }
        setBanner({
          severity: "info",
          message: `Exported ${env.data.outputs.length} recipe output(s) (${env.data.outputs
            .map((o) => `${o.width}×${o.height}`)
            .join(", ")}) to ${destDir}.`,
        });
        announce(`Exported ${env.data.outputs.length} recipe outputs`);
      } finally {
        setBusyCmd(false);
      }
    },
    [announce, doc, handleProtocolFailure, recordCommandTiming]
  );

  const handleCommitPath = useCallback(
    async (closed: boolean) => {
      if (!doc || draftPathPoints.length < 2) return;
      const env = await docCommand<{
        pathId: string;
        snapshot: DocumentSnapshot;
      }>("path.create", {
        document: doc.document,
        incarnation: doc.incarnation,
        baseRevision: doc.revision,
        arguments: {
          name: `Path ${(doc.paths?.length ?? 0) + 1}`,
          points: draftPathPoints,
          closed,
        },
      });
      recordCommandTiming("path.create", env);
      if (env.ok && env.data?.snapshot) {
        setDraftPathPoints([]);
        controllerRef.current?.setDraftPathPoints([]);
        setBottomTab("paths");
        applySnapshot(env.data.snapshot);
        announce("Created vector path");
      } else {
        handleProtocolFailure("path.create", env);
      }
    },
    [announce, applySnapshot, doc, draftPathPoints, handleProtocolFailure, recordCommandTiming]
  );

  const handlePathToSelection = useCallback(
    async (pathId: string) => {
      if (!doc) return;
      const env = await docCommand<{
        snapshot: DocumentSnapshot;
        dirtyRegions?: DirtyRect[];
      }>("path.toSelection", {
        document: doc.document,
        incarnation: doc.incarnation,
        baseRevision: doc.revision,
        arguments: { pathId, mode: "replace" },
      });
      recordCommandTiming("path.toSelection", env);
      if (env.ok && env.data?.snapshot) {
        applySnapshot(env.data.snapshot, env.data.dirtyRegions);
        announce("Converted path to selection");
      } else {
        handleProtocolFailure("path.toSelection", env);
      }
    },
    [announce, applySnapshot, doc, handleProtocolFailure, recordCommandTiming]
  );

  const handleStrokePath = useCallback(
    async (pathId: string) => {
      if (!doc || !activeLayer) return;
      const env = await docCommand<{
        snapshot: DocumentSnapshot;
        dirtyRegions?: DirtyRect[];
      }>("path.stroke", {
        document: doc.document,
        incarnation: doc.incarnation,
        baseRevision: doc.revision,
        arguments: {
          pathId,
          layerId: activeLayer.id,
          colorHex: brushColor,
          lineWidth: Math.max(1, Math.min(200, Math.round(brushSize / 4))),
        },
      });
      recordCommandTiming("path.stroke", env);
      if (env.ok && env.data?.snapshot) {
        applySnapshot(env.data.snapshot, env.data.dirtyRegions);
        announce("Stroked path onto active layer");
      } else {
        handleProtocolFailure("path.stroke", env);
      }
    },
    [activeLayer, announce, applySnapshot, brushColor, brushSize, doc, handleProtocolFailure, recordCommandTiming]
  );

  const handleDeletePath = useCallback(
    async (pathId: string) => {
      if (!doc) return;
      const env = await docCommand<{ snapshot: DocumentSnapshot }>("path.delete", {
        document: doc.document,
        incarnation: doc.incarnation,
        baseRevision: doc.revision,
        arguments: { pathId },
      });
      recordCommandTiming("path.delete", env);
      if (env.ok && env.data?.snapshot) {
        applySnapshot(env.data.snapshot);
        announce("Deleted path");
      } else {
        handleProtocolFailure("path.delete", env);
      }
    },
    [announce, applySnapshot, doc, handleProtocolFailure, recordCommandTiming]
  );

  const handleAcceptAssistCandidate = useCallback(
    async (
      job: AssistJob,
      candidatePath: string,
      allowStalePlacement: boolean
    ) => {
      if (!doc) return;
      const env = await docCommand<{
        layerId: string;
        maskId: string;
        snapshot: DocumentSnapshot;
        dirtyRegions?: DirtyRect[];
      }>("assist.insertCandidate", {
        document: doc.document,
        incarnation: doc.incarnation,
        arguments: {
          candidatePath,
          maskPath: job.maskPath,
          x: job.bounds.x,
          y: job.bounds.y,
          width: job.bounds.width,
          height: job.bounds.height,
          name: `Repair (${job.promptPreview || "Candidate"})`.slice(0, 48),
          ...(job.sourceLayerId ? { sourceLayerId: job.sourceLayerId } : {}),
          expectedRevision: job.sourceRevision,
          allowStalePlacement,
        },
      });
      recordCommandTiming("assist.insertCandidate", env);
      if (env.ok && env.data?.snapshot) {
        applySnapshot(env.data.snapshot, env.data.dirtyRegions, {
          layerId: env.data.layerId,
          component: "layer",
        });
        announce("Inserted repaired area as new masked layer");
      } else {
        handleProtocolFailure("assist.insertCandidate", env);
      }
    },
    [announce, applySnapshot, doc, handleProtocolFailure, recordCommandTiming]
  );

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
        message: `Engine worker restarted cleanly (PID ${status.pid}). Reopen a project to continue.`,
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

  // Layer selection (with Shift range & Cmd/Ctrl multi-toggle per Section 6)
  const handleSelectTarget = useCallback(
    (
      nextTarget: ActiveTarget,
      modifiers?: { shift?: boolean; toggle?: boolean }
    ) => {
      if (!doc) return;
      setTabs((prev) =>
        prev.map((tab) => {
          if (tab.snapshot.document !== doc.document) return tab;
          let nextSelected = [nextTarget.layerId];
          if (modifiers?.toggle) {
            const exists = tab.selectedIds.includes(nextTarget.layerId);
            nextSelected = exists
              ? tab.selectedIds.filter((id) => id !== nextTarget.layerId)
              : [...tab.selectedIds, nextTarget.layerId];
            if (nextSelected.length === 0) nextSelected = [nextTarget.layerId];
          } else if (modifiers?.shift && tab.target) {
            const flat = flattenLayers(tab.snapshot.layers).map((e) => e.layer.id);
            const a = flat.indexOf(tab.target.layerId);
            const b = flat.indexOf(nextTarget.layerId);
            if (a >= 0 && b >= 0) {
              const lo = Math.min(a, b);
              const hi = Math.max(a, b);
              nextSelected = flat.slice(lo, hi + 1);
            }
          }
          return { ...tab, target: nextTarget, selectedIds: nextSelected };
        })
      );
      if (nextTarget.component === "mask") {
        setBrushColor("#ffffff");
      }
      setBanner((prev) => (prev?.code === "TARGET_LOCKED" ? null : prev));
    },
    [doc]
  );

  // Layer CRUD & properties
  const handleCreateLayer = useCallback(
    async (kind: "layer" | "group") => {
      if (!doc) return;
      const loc = activeTarget
        ? findLayerLocation(doc.layers, activeTarget.layerId)
        : null;
      const parentId =
        activeLayer?.kind === "group"
          ? activeLayer.id
          : loc?.parentId ?? null;
      const position = activeLayer?.kind === "group" ? 0 : loc?.index ?? 0;

      const env = await docCommand<{
        layerId: string;
        snapshot: DocumentSnapshot;
        dirtyRegions?: DirtyRect[];
      }>("layer.create", {
        document: doc.document,
        incarnation: doc.incarnation,
        baseRevision: doc.revision,
        arguments: {
          kind,
          name: kind === "group" ? "Group" : "New Layer",
          fill: "transparent",
          parentId,
          position,
        },
      });
      recordCommandTiming("layer.create", env);
      if (env.ok && env.data?.snapshot) {
        applySnapshot(env.data.snapshot, env.data.dirtyRegions, {
          layerId: env.data.layerId,
          component: "layer",
        });
        announce(kind === "group" ? "Created layer group" : "Created layer");
      } else {
        handleProtocolFailure("layer.create", env);
      }
    },
    [activeLayer, activeTarget, announce, applySnapshot, doc, handleProtocolFailure, recordCommandTiming]
  );

  const handleDuplicateLayer = useCallback(
    async (layerId: string) => {
      if (!doc) return;
      const env = await docCommand<{
        layerId: string;
        snapshot: DocumentSnapshot;
        dirtyRegions?: DirtyRect[];
      }>("layer.duplicate", {
        document: doc.document,
        incarnation: doc.incarnation,
        baseRevision: doc.revision,
        arguments: { layerId },
      });
      recordCommandTiming("layer.duplicate", env);
      if (env.ok && env.data?.snapshot) {
        applySnapshot(env.data.snapshot, env.data.dirtyRegions, {
          layerId: env.data.layerId,
          component: "layer",
        });
        announce("Duplicated layer");
      } else {
        handleProtocolFailure("layer.duplicate", env);
      }
    },
    [announce, applySnapshot, doc, handleProtocolFailure, recordCommandTiming]
  );

  const handleDeleteLayer = useCallback(
    async (layerId: string) => {
      if (!doc) return;
      // Section 6: choose nearest surviving sibling, then parent
      const loc = findLayerLocation(doc.layers, layerId);
      let fallbackId: string | null = null;
      if (loc) {
        if (loc.index + 1 < loc.siblings.length) {
          fallbackId = loc.siblings[loc.index + 1].id;
        } else if (loc.index - 1 >= 0) {
          fallbackId = loc.siblings[loc.index - 1].id;
        } else if (loc.parentId) {
          fallbackId = loc.parentId;
        }
      }

      const env = await docCommand<{
        snapshot: DocumentSnapshot;
        dirtyRegions?: DirtyRect[];
      }>("layer.delete", {
        document: doc.document,
        incarnation: doc.incarnation,
        baseRevision: doc.revision,
        arguments: { layerId },
      });
      recordCommandTiming("layer.delete", env);
      if (env.ok && env.data?.snapshot) {
        applySnapshot(
          env.data.snapshot,
          env.data.dirtyRegions,
          fallbackId ? { layerId: fallbackId, component: "layer" } : null
        );
        announce("Deleted layer");
      } else {
        handleProtocolFailure("layer.delete", env);
      }
    },
    [announce, applySnapshot, doc, handleProtocolFailure, recordCommandTiming]
  );

  const handleRenameLayer = useCallback(
    async (layerId: string, name: string) => {
      if (!doc) return;
      const env = await docCommand<{
        snapshot: DocumentSnapshot;
        dirtyRegions?: DirtyRect[];
      }>("layer.rename", {
        document: doc.document,
        incarnation: doc.incarnation,
        baseRevision: doc.revision,
        arguments: { layerId, name },
      });
      recordCommandTiming("layer.rename", env);
      if (env.ok && env.data?.snapshot) {
        applySnapshot(env.data.snapshot, env.data.dirtyRegions);
        announce(`Renamed layer to ${name}`);
      } else {
        handleProtocolFailure("layer.rename", env);
      }
    },
    [announce, applySnapshot, doc, handleProtocolFailure, recordCommandTiming]
  );

  const handleReorderLayer = useCallback(
    async (layerId: string, direction: "up" | "down") => {
      if (!doc) return;
      const loc = findLayerLocation(doc.layers, layerId);
      if (!loc) return;
      const nextPos = direction === "up" ? loc.index - 1 : loc.index + 1;
      if (nextPos < 0 || nextPos >= loc.siblings.length) return;

      const env = await docCommand<{
        snapshot: DocumentSnapshot;
        dirtyRegions?: DirtyRect[];
      }>("layer.reorder", {
        document: doc.document,
        incarnation: doc.incarnation,
        baseRevision: doc.revision,
        arguments: {
          layerId,
          parentId: loc.parentId,
          position: nextPos,
        },
      });
      recordCommandTiming("layer.reorder", env);
      if (env.ok && env.data?.snapshot) {
        applySnapshot(env.data.snapshot, env.data.dirtyRegions, {
          layerId,
          component: activeTarget?.component ?? "layer",
        });
        announce(`Moved ${loc.layer.name} ${direction}`);
      } else {
        handleProtocolFailure("layer.reorder", env);
      }
    },
    [activeTarget?.component, announce, applySnapshot, doc, handleProtocolFailure, recordCommandTiming]
  );

  const handleSetBlendMode = useCallback(
    async (mode: string) => {
      if (!doc || !activeLayer) return;
      const env = await docCommand<{
        snapshot: DocumentSnapshot;
        dirtyRegions?: DirtyRect[];
      }>("layer.setMode", {
        document: doc.document,
        incarnation: doc.incarnation,
        baseRevision: doc.revision,
        arguments: { layerId: activeLayer.id, mode },
      });
      recordCommandTiming("layer.setMode", env);
      if (env.ok && env.data?.snapshot) {
        applySnapshot(env.data.snapshot, env.data.dirtyRegions);
        announce(`Set blend mode to ${mode}`);
      } else {
        handleProtocolFailure("layer.setMode", env);
      }
    },
    [activeLayer, announce, applySnapshot, doc, handleProtocolFailure, recordCommandTiming]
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

  // Mask lifecycle
  const handleAddMask = useCallback(
    async (init: "white" | "black" | "alpha" = "white") => {
      if (!doc || !activeLayer || activeLayer.hasMask) return;
      const env = await docCommand<{
        maskId: string;
        snapshot: DocumentSnapshot;
        dirtyRegions?: DirtyRect[];
      }>("mask.add", {
        document: doc.document,
        incarnation: doc.incarnation,
        baseRevision: doc.revision,
        arguments: { layerId: activeLayer.id, init },
      });
      recordCommandTiming("mask.add", env);
      if (env.ok && env.data?.snapshot) {
        applySnapshot(env.data.snapshot, env.data.dirtyRegions, {
          layerId: activeLayer.id,
          component: "mask",
        });
        setBrushColor("#ffffff");
        announce(`Added ${init} mask to ${activeLayer.name}`);
      } else {
        handleProtocolFailure("mask.add", env);
      }
    },
    [activeLayer, announce, applySnapshot, doc, handleProtocolFailure, recordCommandTiming]
  );

  const handleToggleShowMask = useCallback(
    async (layerId: string, show: boolean) => {
      if (!doc) return;
      const env = await docCommand<{
        snapshot: DocumentSnapshot;
        dirtyRegions?: DirtyRect[];
      }>("mask.setShow", {
        document: doc.document,
        incarnation: doc.incarnation,
        arguments: { layerId, show },
      });
      recordCommandTiming("mask.setShow", env);
      if (env.ok && env.data?.snapshot) {
        applySnapshot(env.data.snapshot, env.data.dirtyRegions);
        announce(show ? "Inspecting mask only" : "Exited mask isolation");
      } else {
        handleProtocolFailure("mask.setShow", env);
      }
    },
    [announce, applySnapshot, doc, handleProtocolFailure, recordCommandTiming]
  );

  const handleToggleDisableMask = useCallback(
    async (layerId: string, disabled: boolean) => {
      if (!doc) return;
      const env = await docCommand<{
        snapshot: DocumentSnapshot;
        dirtyRegions?: DirtyRect[];
      }>("mask.setDisabled", {
        document: doc.document,
        incarnation: doc.incarnation,
        arguments: { layerId, disabled },
      });
      recordCommandTiming("mask.setDisabled", env);
      if (env.ok && env.data?.snapshot) {
        applySnapshot(env.data.snapshot, env.data.dirtyRegions);
        announce(disabled ? "Mask disabled" : "Mask enabled");
      } else {
        handleProtocolFailure("mask.setDisabled", env);
      }
    },
    [announce, applySnapshot, doc, handleProtocolFailure, recordCommandTiming]
  );

  const handleDeleteMask = useCallback(
    async (layerId: string, apply: boolean) => {
      if (!doc) return;
      const env = await docCommand<{
        snapshot: DocumentSnapshot;
        dirtyRegions?: DirtyRect[];
      }>("mask.delete", {
        document: doc.document,
        incarnation: doc.incarnation,
        baseRevision: doc.revision,
        arguments: { layerId, apply },
      });
      recordCommandTiming("mask.delete", env);
      if (env.ok && env.data?.snapshot) {
        applySnapshot(env.data.snapshot, env.data.dirtyRegions, {
          layerId,
          component: "layer",
        });
        announce(apply ? "Applied mask to layer" : "Deleted layer mask");
      } else {
        handleProtocolFailure("mask.delete", env);
      }
    },
    [announce, applySnapshot, doc, handleProtocolFailure, recordCommandTiming]
  );

  // Opacity scrub gesture (A02)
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
        const env = await docCommand<{ dirtyRegions?: DirtyRect[] }>(
          "opacity.update",
          {
            document: currentDoc.document,
            incarnation: currentDoc.incarnation,
            arguments: { gestureId: g.gestureId, opacity: nextVal },
          }
        );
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

  // Live Effects (Gaussian Blur, Exposure, Levels, Unsharp Mask)
  const flushBlurUpdate = useCallback(async () => {
    const bp = blurPreviewRef.current;
    const currentDoc = stateRef.current.doc;
    if (!bp || !currentDoc || bp.inFlight || !bp.pending) return;

    bp.inFlight = true;
    try {
      while (blurPreviewRef.current === bp && bp.pending) {
        const nextProps = bp.pending;
        bp.pending = null;
        const env = await docCommand<{ dirtyRegions?: DirtyRect[] }>(
          "filter.previewUpdate",
          {
            document: currentDoc.document,
            incarnation: currentDoc.incarnation,
            arguments: { previewId: bp.previewId, properties: nextProps },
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

  const handleStartEffectPreview = useCallback(
    async (
      layerId: string,
      operation: SupportedFilterOp,
      name: string,
      properties: FilterProperties
    ) => {
      if (!doc || blurPreviewRef.current) return;
      const env = await docCommand<{
        previewId: string;
        dirtyRegions?: DirtyRect[];
      }>("filter.previewBegin", {
        document: doc.document,
        incarnation: doc.incarnation,
        arguments: {
          layerId,
          operation,
          name,
          properties,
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
        operation,
        pending: null,
        inFlight: false,
      };
      setBlurPreview({ previewId: env.data.previewId, layerId });
      if (env.data.dirtyRegions) {
        controllerRef.current?.invalidateDirtyRegions(env.data.dirtyRegions);
      }
      announce(`${name} live preview started`);
    },
    [announce, doc, handleProtocolFailure, recordCommandTiming]
  );

  const handleUpdateEffectPreview = useCallback(
    (properties: FilterProperties) => {
      const bp = blurPreviewRef.current;
      if (!bp) return;
      bp.pending = properties;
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
      properties: FilterProperties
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
        arguments: { layerId, filterId, properties },
      });
      recordCommandTiming("filter.revise", env);
      if (env.ok && env.data?.snapshot) {
        applySnapshot(env.data.snapshot, env.data.dirtyRegions);
        announce("Live effect updated");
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

  const handleRemoveFilter = useCallback(
    async (layerId: string, filterId: string) => {
      if (!doc) return;
      const env = await docCommand<{
        snapshot: DocumentSnapshot;
        dirtyRegions?: DirtyRect[];
      }>("filter.remove", {
        document: doc.document,
        incarnation: doc.incarnation,
        baseRevision: doc.revision,
        arguments: { layerId, filterId },
      });
      recordCommandTiming("filter.remove", env);
      if (env.ok && env.data?.snapshot) {
        applySnapshot(env.data.snapshot, env.data.dirtyRegions);
        setTabs((prev) =>
          prev.map((tab) =>
            tab.snapshot.document === doc.document && tab.selectedFilterId === filterId
              ? { ...tab, selectedFilterId: null }
              : tab
          )
        );
        announce("Removed live effect");
      } else {
        handleProtocolFailure("filter.remove", env);
      }
    },
    [announce, applySnapshot, doc, handleProtocolFailure, recordCommandTiming]
  );

  // Undo / Redo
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

  // Accessible Workbench Splitters (Section 4)
  const startInspectorResize = (ev: React.PointerEvent<HTMLDivElement>) => {
    ev.preventDefault();
    const startX = ev.clientX;
    const startW = prefs.inspectorWidth;
    const onMove = (m: PointerEvent) => {
      const next = Math.max(260, Math.min(480, Math.round(startW - (m.clientX - startX))));
      setPrefs((p) => ({ ...p, inspectorWidth: next }));
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      setPrefs((p) => {
        void saveWorkspacePrefs(p).catch(() => {});
        return p;
      });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const startVerticalSplitResize = (ev: React.PointerEvent<HTMLDivElement>) => {
    ev.preventDefault();
    const dock = inspectorDockRef.current;
    if (!dock) return;
    const rect = dock.getBoundingClientRect();
    const onMove = (m: PointerEvent) => {
      const pct = Math.round(((m.clientY - rect.top) / Math.max(1, rect.height)) * 100);
      const clamped = Math.max(22, Math.min(72, pct));
      setPrefs((p) => ({ ...p, propertiesSplitPct: clamped }));
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      setPrefs((p) => {
        void saveWorkspacePrefs(p).catch(() => {});
        return p;
      });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  // Command Search Palette entries (Section 4)
  const paletteCommands: PaletteCommand[] = useMemo(
    () => [
      {
        id: "file.new",
        label: "New Document…",
        category: "File",
        synonyms: ["create", "blank", "canvas", "preset"],
        shortcut: "⌘N",
        enabled: true,
        run: () => setNewDocOpen(true),
      },
      {
        id: "file.open",
        label: "Open XCF Project…",
        category: "File",
        synonyms: ["load", "import", "file"],
        shortcut: "⌘O",
        enabled: true,
        run: () => void handleBrowseOpen(),
      },
      {
        id: "file.saveCopy",
        label: "Save a Copy…",
        category: "File",
        synonyms: ["save", "xcf", "backup"],
        shortcut: "⇧⌘S",
        enabled: !!doc,
        disabledReason: "Open a document first",
        run: () => void handleSaveCopy(),
      },
      {
        id: "file.export",
        label: "Export Image (PNG / JPEG / WebP)…",
        category: "File",
        synonyms: ["png", "jpeg", "jpg", "webp", "render", "transparent"],
        shortcut: "⇧⌘E",
        enabled: !!doc,
        disabledReason: "Open a document first",
        run: () => setExportOpen(true),
      },
      {
        id: "image.canvasSize",
        label: "Canvas & Print Size…",
        category: "Image",
        synonyms: ["resize canvas", "dpi", "ppi", "print size", "resolution"],
        enabled: !!doc,
        disabledReason: "Open a document first",
        run: () => setCanvasSizeOpen(true),
      },
      {
        id: "select.maskBackground",
        label: "Mask Background from Selection",
        category: "Select",
        synonyms: ["cutout", "remove background", "invert selection to mask", "w1"],
        enabled:
          !!doc &&
          !!activeLayer &&
          !activeLayer.hasMask &&
          !!doc.selection &&
          !doc.selection.empty,
        disabledReason: "Make a selection on an unmasked layer first",
        run: () => void handleMaskBackground(),
      },
      {
        id: "select.all",
        label: "Select All",
        category: "Select",
        synonyms: ["all"],
        shortcut: "⌘A",
        enabled: !!doc,
        disabledReason: "Open a document first",
        run: () => void handleSelectAction("select.all"),
      },
      {
        id: "select.clear",
        label: "Deselect (Select None)",
        category: "Select",
        synonyms: ["clear selection", "select none"],
        shortcut: "⌘D",
        enabled: !!doc && !!doc.selection && !doc.selection.empty,
        disabledReason: "No active selection",
        run: () => void handleSelectAction("select.clear"),
      },
      {
        id: "select.invert",
        label: "Invert Selection",
        category: "Select",
        synonyms: ["flip selection"],
        shortcut: "⇧⌘I",
        enabled: !!doc && !!doc.selection && !doc.selection.empty,
        disabledReason: "No active selection",
        run: () => void handleSelectAction("select.invert"),
      },
      {
        id: "layer.alignCenter",
        label: "Align Active Layer to Canvas Center",
        category: "Layer",
        synonyms: ["center", "align"],
        enabled: !!activeLayer,
        disabledReason: "Select a layer first",
        run: () => void handleAlignCenter(),
      },
      {
        id: "tool.rectSelect",
        label: "Rectangle Select Tool",
        category: "Tools",
        synonyms: ["marquee", "selection"],
        shortcut: "M",
        enabled: true,
        run: () => setTool("rect-select"),
      },
      {
        id: "tool.wand",
        label: "Contiguous Select (Fuzzy / Magic Wand)",
        category: "Tools",
        synonyms: ["fuzzy select", "magic wand", "contiguous"],
        shortcut: "W",
        enabled: true,
        run: () => setTool("wand"),
      },
      {
        id: "tool.text",
        label: "Type (Live Text) Tool",
        category: "Tools",
        synonyms: ["text", "title", "typography", "font"],
        shortcut: "T",
        enabled: true,
        run: () => setTool("text"),
      },
      {
        id: "tool.eraser",
        label: "Eraser Tool",
        category: "Tools",
        synonyms: ["erase", "alpha", "transparency"],
        shortcut: "E",
        enabled: true,
        run: () => setTool("eraser"),
      },
      {
        id: "tool.pencil",
        label: "Pencil Tool (Hard Pixel Edge)",
        category: "Tools",
        synonyms: ["pixel", "hard brush", "draw"],
        shortcut: "P",
        enabled: true,
        run: () => setTool("pencil"),
      },
      {
        id: "tool.eyedropper",
        label: "Eyedropper / Color Picker (Authoritative Sample)",
        category: "Tools",
        synonyms: ["sample", "color picker", "pipette"],
        shortcut: "I",
        enabled: true,
        run: () => setTool("eyedropper"),
      },
      {
        id: "tool.crop",
        label: "Crop Tool (Non-destructive or Trim)",
        category: "Tools",
        synonyms: ["trim", "cut canvas"],
        shortcut: "C",
        enabled: true,
        run: () => setTool("crop"),
      },
      {
        id: "file.save",
        label: "Save Project (XCF)",
        category: "File",
        synonyms: ["write xcf", "save"],
        shortcut: "⌘S",
        enabled: !!doc && !doc.compatibility?.protectedOpen,
        disabledReason: doc?.compatibility?.protectedOpen
          ? "Protected document — use Save Copy instead"
          : "Open a document first",
        run: () => void handleSaveProject(),
      },
      {
        id: "layer.addAlpha",
        label: "Add Alpha Channel to Active Layer",
        category: "Layer",
        synonyms: ["transparency", "alpha channel", "enable erase"],
        enabled: !!activeLayer && activeLayer.kind === "layer" && activeLayer.hasAlpha === false,
        disabledReason: "Active layer already has alpha or is not a raster layer",
        run: () => {
          if (activeLayer) void handleAddAlphaChannel(activeLayer.id);
        },
      },
      {
        id: "help.diagnostics",
        label: "Diagnostics, Engine Inventory & Command Schema",
        category: "Help",
        synonyms: ["error report", "version", "limitations", "debug", "inventory", "commands", "codecs"],
        enabled: true,
        run: () => setDiagnosticsOpen(true),
      },
      {
        id: "batch.automation",
        label: "Batch Automation — Resize & Export (Dry-Run / Cancelable)…",
        category: "File",
        synonyms: ["batch", "automation", "resize", "1600", "bulk export", "dry run"],
        enabled: true,
        run: () => setAutomationOpen(true),
      },
      {
        id: "help.shortcuts",
        label: "Keyboard Shortcuts & Accessibility Help (?)",
        category: "View",
        synonyms: ["help", "shortcuts", "keyboard", "accessibility", "safe mode", "a11y"],
        enabled: true,
        run: () => setKeyboardHelpOpen(true),
      },
      {
        id: "prefs.locale.cycle",
        label: `Cycle Language (Current: ${prefs.locale ?? "system"})`,
        category: "View",
        synonyms: ["language", "locale", "i18n", "spanish", "german", "english"],
        enabled: true,
        run: () =>
          updatePrefs((p) => {
            const order: Array<"system" | "en" | "es" | "de"> = ["system", "en", "es", "de"];
            const idx = order.indexOf(p.locale ?? "system");
            return { ...p, locale: order[(idx + 1) % order.length] };
          }),
      },
      {
        id: "assist.settings",
        label: assistConfig.enabled
          ? "Repair with Model / Local Assistance (W4)…"
          : "Local AI Assistance Settings (Optional · Disabled)…",
        category: "Effects",
        synonyms: ["ai", "repair with model", "comfyui", "inpaint", "local model"],
        enabled: true,
        run: () => {
          void listAssistJobs().then(setAssistJobs).catch(() => {});
          setAssistOpen(true);
        },
      },
      {
        id: "file.placeLinked",
        label: "Place Linked Asset (Retained Transform A04)…",
        category: "File",
        synonyms: ["place", "smart object", "link layer", "retained"],
        enabled: !!doc,
        disabledReason: "Open a document first",
        run: () => void handlePlaceLinked(),
      },
      {
        id: "file.recipes",
        label: "Export Recipes & Batch Variants (W3 / A06)…",
        category: "File",
        synonyms: ["icons", "batch export", "scales", "nearest", "variants"],
        enabled: !!doc,
        disabledReason: "Open a document first",
        run: () => setRecipesOpen(true),
      },
      {
        id: "tool.clone",
        label: "Clone Tool (Alt+click sets source)",
        category: "Tools",
        synonyms: ["stamp", "clone stamp", "repair"],
        shortcut: "S",
        enabled: true,
        run: () => setTool("clone"),
      },
      {
        id: "tool.heal",
        label: "Healing Brush Tool (Alt+click sets source)",
        category: "Tools",
        synonyms: ["healing", "retouch", "spot"],
        shortcut: "J",
        enabled: true,
        run: () => setTool("heal"),
      },
      {
        id: "tool.pen",
        label: "Pen / Vector Path Tool",
        category: "Tools",
        synonyms: ["bezier", "vector", "path"],
        shortcut: "N",
        enabled: true,
        run: () => setTool("pen"),
      },
      {
        id: "fx.curves",
        label: "Preview Live Curves Adjustment (16-bit Spline)",
        category: "Effects",
        synonyms: ["gimp:curves", "tone curve", "contrast", "histogram", "w2"],
        enabled: !!activeLayer && activeLayer.kind === "layer" && !blurPreview,
        disabledReason: blurPreview
          ? "Live effect preview already active"
          : "Select a raster layer",
        run: () => {
          if (activeLayer && activeLayer.kind === "layer") {
            void handleRefreshHistogram();
            void handleStartEffectPreview(activeLayer.id, "gimp:curves", "Curves", {
              channel: "value",
              points: [
                [0, 0],
                [0.5, 0.58],
                [1, 1],
              ],
            });
          }
        },
      },
      {
        id: "view.inspectCycle",
        label: "Cycle Inspect Edges Backdrop (Checker / White / Black / Garment)",
        category: "View",
        synonyms: ["inspect edges", "backdrop", "transparency", "white", "black"],
        enabled: !!doc,
        disabledReason: "Open a document first",
        run: () =>
          setBackdrop((b) =>
            b === "checker"
              ? "white"
              : b === "white"
              ? "black"
              : b === "black"
              ? "garment"
              : "checker"
          ),
      },
      {
        id: "edit.undo",
        label: doc?.history.undoLabel ? `Undo ${doc.history.undoLabel}` : "Undo",
        category: "Edit",
        synonyms: ["revert", "back"],
        shortcut: "⌘Z",
        enabled: !!doc?.history.canUndo,
        disabledReason: "Nothing to undo",
        run: () => void handleUndo(),
      },
      {
        id: "edit.redo",
        label: doc?.history.redoLabel ? `Redo ${doc.history.redoLabel}` : "Redo",
        category: "Edit",
        synonyms: ["forward"],
        shortcut: "⇧⌘Z",
        enabled: !!doc?.history.canRedo,
        disabledReason: "Nothing to redo",
        run: () => void handleRedo(),
      },
      {
        id: "tool.move",
        label: "Move Tool",
        category: "Tools",
        synonyms: ["translate", "nudge", "offset"],
        shortcut: "V",
        enabled: true,
        run: () => setTool("move"),
      },
      {
        id: "tool.brush",
        label: "Paintbrush Tool",
        category: "Tools",
        synonyms: ["draw", "paint", "stroke"],
        shortcut: "B",
        enabled: true,
        run: () => setTool("brush"),
      },
      {
        id: "tool.hand",
        label: "Hand (Pan) Tool",
        category: "Tools",
        synonyms: ["scroll", "pan", "navigate"],
        shortcut: "H",
        enabled: true,
        run: () => setTool("hand"),
      },
      {
        id: "tool.zoom",
        label: "Zoom Tool",
        category: "Tools",
        synonyms: ["magnify", "scale"],
        shortcut: "Z",
        enabled: true,
        run: () => setTool("zoom"),
      },
      {
        id: "layer.new",
        label: "New Layer",
        category: "Layer",
        synonyms: ["add layer", "create layer"],
        shortcut: "⇧⌘N",
        enabled: !!doc,
        disabledReason: "Open a document first",
        run: () => void handleCreateLayer("layer"),
      },
      {
        id: "layer.group",
        label: "New Layer Group",
        category: "Layer",
        synonyms: ["folder", "add group"],
        shortcut: "⌘G",
        enabled: !!doc,
        disabledReason: "Open a document first",
        run: () => void handleCreateLayer("group"),
      },
      {
        id: "layer.duplicate",
        label: "Duplicate Active Layer",
        category: "Layer",
        synonyms: ["copy layer", "clone"],
        shortcut: "⌘J",
        enabled: !!activeLayer,
        disabledReason: "Select a layer first",
        run: () => {
          if (activeLayer) void handleDuplicateLayer(activeLayer.id);
        },
      },
      {
        id: "layer.delete",
        label: "Delete Active Layer",
        category: "Layer",
        synonyms: ["remove layer"],
        enabled: !!activeLayer,
        disabledReason: "Select a layer first",
        run: () => {
          if (activeLayer) void handleDeleteLayer(activeLayer.id);
        },
      },
      {
        id: "mask.addWhite",
        label: "Add Layer Mask (White · Reveal All)",
        category: "Mask",
        synonyms: ["new mask", "alpha", "reveal"],
        enabled: !!activeLayer && !activeLayer.hasMask,
        disabledReason: activeLayer?.hasMask
          ? "Layer already has a mask"
          : "Select a layer first",
        run: () => void handleAddMask("white"),
      },
      {
        id: "mask.addBlack",
        label: "Add Layer Mask (Black · Hide All)",
        category: "Mask",
        synonyms: ["conceal", "hide mask"],
        enabled: !!activeLayer && !activeLayer.hasMask,
        disabledReason: activeLayer?.hasMask
          ? "Layer already has a mask"
          : "Select a layer first",
        run: () => void handleAddMask("black"),
      },
      {
        id: "mask.show",
        label: activeLayer?.showMask
          ? "Exit Mask Isolation"
          : "Inspect Mask Only",
        category: "Mask",
        synonyms: ["show mask", "alt click mask", "view mask"],
        enabled: !!activeLayer?.hasMask,
        disabledReason: "Active layer has no mask",
        run: () => {
          if (activeLayer?.hasMask) {
            void handleToggleShowMask(activeLayer.id, !activeLayer.showMask);
          }
        },
      },
      {
        id: "fx.blur",
        label: "Preview Live Gaussian Blur",
        category: "Effects",
        synonyms: ["gegl:gaussian-blur", "soften", "filter"],
        enabled: !!activeLayer && activeLayer.kind === "layer" && !blurPreview,
        disabledReason: blurPreview
          ? "Live effect preview already active"
          : "Select a raster layer",
        run: () => {
          if (activeLayer && activeLayer.kind === "layer") {
            void handleStartEffectPreview(
              activeLayer.id,
              "gegl:gaussian-blur",
              "Gaussian Blur",
              { stdDevX: 4.5, stdDevY: 4.5 }
            );
          }
        },
      },
      {
        id: "fx.exposure",
        label: "Preview Live Exposure Adjustment",
        category: "Effects",
        synonyms: ["gegl:exposure", "brightness", "ev", "stops"],
        enabled: !!activeLayer && activeLayer.kind === "layer" && !blurPreview,
        disabledReason: blurPreview
          ? "Live effect preview already active"
          : "Select a raster layer",
        run: () => {
          if (activeLayer && activeLayer.kind === "layer") {
            void handleStartEffectPreview(
              activeLayer.id,
              "gegl:exposure",
              "Exposure",
              { exposure: 0.4, blackLevel: 0.0 }
            );
          }
        },
      },
      {
        id: "fx.levels",
        label: "Preview Live Levels Adjustment",
        category: "Effects",
        synonyms: ["gegl:levels", "contrast", "shadows", "highlights"],
        enabled: !!activeLayer && activeLayer.kind === "layer" && !blurPreview,
        disabledReason: blurPreview
          ? "Live effect preview already active"
          : "Select a raster layer",
        run: () => {
          if (activeLayer && activeLayer.kind === "layer") {
            void handleStartEffectPreview(
              activeLayer.id,
              "gegl:levels",
              "Levels",
              { inLow: 0.05, inHigh: 0.95, outLow: 0.0, outHigh: 1.0 }
            );
          }
        },
      },
      {
        id: "fx.unsharp",
        label: "Preview Live Sharpen (Unsharp Mask)",
        category: "Effects",
        synonyms: ["gegl:unsharp-mask", "unsharp", "sharpen", "crisp"],
        enabled: !!activeLayer && activeLayer.kind === "layer" && !blurPreview,
        disabledReason: blurPreview
          ? "Live effect preview already active"
          : "Select a raster layer",
        run: () => {
          if (activeLayer && activeLayer.kind === "layer") {
            void handleStartEffectPreview(
              activeLayer.id,
              "gegl:unsharp-mask",
              "Sharpen (Unsharp Mask)",
              { stdDev: 3.0, scale: 0.8, threshold: 0.0 }
            );
          }
        },
      },
      {
        id: "view.fit",
        label: "Zoom to Fit Window",
        category: "View",
        synonyms: ["fit canvas", "reset zoom"],
        shortcut: "⌘0",
        enabled: !!doc,
        disabledReason: "Open a document first",
        run: () => controllerRef.current?.fitToViewport(),
      },
      {
        id: "view.actual",
        label: "Actual Pixels (100%)",
        category: "View",
        synonyms: ["1:1", "native scale"],
        shortcut: "⌘1",
        enabled: !!doc,
        disabledReason: "Open a document first",
        run: () => controllerRef.current?.setActualPixels(),
      },
      {
        id: "view.focus",
        label: focusMode ? "Exit Focus Mode (Show Docks)" : "Enter Focus Mode (Hide Docks)",
        category: "View",
        synonyms: ["zen", "hide panels", "fullscreen"],
        enabled: true,
        run: () => setFocusMode((v) => !v),
      },
      {
        id: "theme.dark",
        label: "Theme: Dark (Default)",
        category: "Window",
        synonyms: ["dark mode", "appearance"],
        enabled: prefs.theme !== "dark",
        disabledReason: "Already Dark",
        run: () => updatePrefs((p) => ({ ...p, theme: "dark" })),
      },
      {
        id: "theme.light",
        label: "Theme: Light",
        category: "Window",
        synonyms: ["light mode", "appearance"],
        enabled: prefs.theme !== "light",
        disabledReason: "Already Light",
        run: () => updatePrefs((p) => ({ ...p, theme: "light" })),
      },
      {
        id: "theme.system",
        label: "Theme: Follow System",
        category: "Window",
        synonyms: ["auto theme", "os theme"],
        enabled: prefs.theme !== "system",
        disabledReason: "Already System",
        run: () => updatePrefs((p) => ({ ...p, theme: "system" })),
      },
      {
        id: "view.metrics",
        label: showTelemetry ? "Hide Engine Telemetry" : "Show Engine Telemetry",
        category: "Diagnostics",
        synonyms: ["benchmark", "fps", "ipc", "worker"],
        enabled: true,
        run: () => setShowTelemetry((v) => !v),
      },
      {
        id: "engine.restart",
        label: "Restart Native GIMP Worker",
        category: "Diagnostics",
        synonyms: ["recover", "reset worker"],
        enabled: !busyCmd,
        run: () => void handleRestartWorker(),
      },
    ],
    [
      activeLayer,
      assistConfig.enabled,
      blurPreview,
      busyCmd,
      doc,
      focusMode,
      handleAddAlphaChannel,
      handleAddMask,
      handleAlignCenter,
      handleBrowseOpen,
      handleCreateLayer,
      handleDeleteLayer,
      handleDuplicateLayer,
      handleMaskBackground,
      handlePlaceLinked,
      handleRedo,
      handleRefreshHistogram,
      handleRestartWorker,
      handleSaveCopy,
      handleSaveProject,
      handleSelectAction,
      handleStartEffectPreview,
      handleToggleShowMask,
      handleUndo,
      prefs.theme,
      showTelemetry,
      updatePrefs,
    ]
  );

  // Global keyboard shortcuts (Section 5 scopes)
  useEffect(() => {
    const isEditableField = (el: EventTarget | null) => {
      if (!(el instanceof HTMLElement)) return false;
      const tag = el.tagName;
      if (tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable) return true;
      if (tag === "INPUT") {
        const type = (el as HTMLInputElement).type;
        return type !== "range" && type !== "checkbox" && type !== "button";
      }
      return false;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;

      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
        return;
      }

      if (e.key === "F1" || (e.key === "?" && !mod && !isEditableField(e.target))) {
        e.preventDefault();
        setKeyboardHelpOpen((v) => !v);
        return;
      }

      if (paletteOpen || newDocOpen || compatOpen || exportOpen || canvasSizeOpen || keyboardHelpOpen) return;

      if (e.key === "F6") {
        e.preventDefault();
        const regions = regionRefs.current.filter((r): r is HTMLElement => r !== null);
        if (regions.length > 0) {
          const active = document.activeElement;
          const curIdx = regions.findIndex((r) => r === active || r.contains(active));
          const step = e.shiftKey ? -1 : 1;
          const nextIdx = (curIdx + step + regions.length) % regions.length;
          regions[nextIdx].focus();
        }
        return;
      }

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
        if (cropRect) {
          e.preventDefault();
          handleCancelCrop();
          return;
        }
        if (draftPathPoints.length > 0) {
          e.preventDefault();
          setDraftPathPoints([]);
          controllerRef.current?.setDraftPathPoints([]);
          return;
        }
      }

      if (e.key === "Enter" && cropRect && !isEditableField(e.target)) {
        e.preventDefault();
        void handleCommitCrop();
        return;
      }
      if (e.key === "Enter" && draftPathPoints.length >= 2 && !isEditableField(e.target)) {
        e.preventDefault();
        void handleCommitPath(true);
        return;
      }

      if (isEditableField(e.target)) return;

      if (mod && e.key.toLowerCase() === "n") {
        e.preventDefault();
        if (e.shiftKey) {
          void handleCreateLayer("layer");
        } else {
          setNewDocOpen(true);
        }
        return;
      }
      if (mod && e.key.toLowerCase() === "o") {
        e.preventDefault();
        void handleBrowseOpen();
        return;
      }
      if (mod && !e.shiftKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleSaveProject();
        return;
      }
      if (mod && e.shiftKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleSaveCopy();
        return;
      }
      if (mod && e.shiftKey && e.key.toLowerCase() === "e") {
        e.preventDefault();
        if (doc) setExportOpen(true);
        return;
      }
      if (mod && e.key.toLowerCase() === "a") {
        e.preventDefault();
        void handleSelectAction("select.all");
        return;
      }
      if (mod && e.key.toLowerCase() === "d") {
        e.preventDefault();
        void handleSelectAction("select.clear");
        return;
      }
      if (mod && e.shiftKey && e.key.toLowerCase() === "i") {
        e.preventDefault();
        void handleSelectAction("select.invert");
        return;
      }
      if (mod && e.key.toLowerCase() === "j") {
        e.preventDefault();
        if (activeLayer) void handleDuplicateLayer(activeLayer.id);
        return;
      }
      if (mod && e.key.toLowerCase() === "g") {
        e.preventDefault();
        void handleCreateLayer("group");
        return;
      }

      if (e.code === "Space" && !e.repeat && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        controllerRef.current?.setSpaceHeld(true);
        return;
      }

      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) void handleRedo();
        else void handleUndo();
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

      // Canvas keyboard nudging (1px / 10px with Shift) when Move tool active & not inside tree
      const inTree =
        e.target instanceof HTMLElement && e.target.closest(".layer-tree") !== null;
      if (
        !inTree &&
        !mod &&
        !e.altKey &&
        tool === "move" &&
        activeLayer &&
        ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.key)
      ) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
        const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
        void translateActiveLayer(dx, dy);
        return;
      }

      if (!mod && !e.altKey && !inTree) {
        const k = e.key.toLowerCase();
        if (k === "v") setTool("move");
        else if (k === "m") setTool("rect-select");
        else if (k === "w") setTool("wand");
        else if (k === "c") setTool("crop");
        else if (k === "b") setTool("brush");
        else if (k === "e") setTool("eraser");
        else if (k === "p") setTool("pencil");
        else if (k === "s") setTool("clone");
        else if (k === "j") setTool("heal");
        else if (k === "n") setTool("pen");
        else if (k === "i") setTool("eyedropper");
        else if (k === "t") setTool("text");
        else if (k === "h") setTool("hand");
        else if (k === "z") setTool("zoom");
        else if (k === "x") swapColors();
        else if (k === "d") resetColorsBW();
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
  }, [
    activeLayer,
    cancelOpacityGesture,
    canvasSizeOpen,
    compatOpen,
    cropRect,
    doc,
    draftPathPoints,
    exportOpen,
    handleAbortBlurPreview,
    handleBrowseOpen,
    handleCancelCrop,
    handleCommitCrop,
    handleCommitPath,
    handleCreateLayer,
    handleDuplicateLayer,
    handleRedo,
    handleSaveCopy,
    handleSaveProject,
    handleSelectAction,
    handleUndo,
    keyboardHelpOpen,
    newDocOpen,
    paletteOpen,
    resetColorsBW,
    swapColors,
    tool,
    translateActiveLayer,
  ]);

  // Keep canvas controller crop aspect synchronized
  useEffect(() => {
    const ratio =
      cropAspect === "1:1"
        ? 1
        : cropAspect === "4:3"
        ? 4 / 3
        : cropAspect === "16:9"
        ? 16 / 9
        : null;
    controllerRef.current?.setCropAspect(ratio);
  }, [cropAspect]);

  // Native macOS Menu Bar bridge & Finder Drag-and-Drop opener
  useEffect(() => {
    const isTauri =
      typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
    if (!isTauri) return;

    let unlistenMenu: (() => void) | null = null;
    let unlistenDrop: (() => void) | null = null;

    void listen<string>("menu-action", (event) => {
      const id = event.payload;
      if (id === "file.new") setNewDocOpen(true);
      else if (id === "file.open") void handleBrowseOpen();
      else if (id === "file.placeLinked") void handlePlaceLinked();
      else if (id === "file.save") void handleSaveProject();
      else if (id === "file.saveCopy") void handleSaveCopy();
      else if (id === "file.export") {
        if (doc) setExportOpen(true);
      } else if (id === "file.recipes") {
        if (doc) setRecipesOpen(true);
      } else if (id === "file.batch") setAutomationOpen(true);
      else if (id === "file.close") {
        if (doc) void handleCloseDoc(doc.document);
      } else if (id === "edit.undo") void handleUndo();
      else if (id === "edit.redo") void handleRedo();
      else if (id === "edit.palette") setPaletteOpen(true);
      else if (id === "image.canvasSize") {
        if (doc) setCanvasSizeOpen(true);
      } else if (id === "image.cropTool") setTool("crop");
      else if (id === "image.alignCenter") void handleAlignCenter();
      else if (id === "layer.new") void handleCreateLayer("layer");
      else if (id === "layer.group") void handleCreateLayer("group");
      else if (id === "layer.duplicate" && activeLayer) void handleDuplicateLayer(activeLayer.id);
      else if (id === "layer.addMask") void handleAddMask("white");
      else if (id === "layer.addAlpha" && activeLayer) void handleAddAlphaChannel(activeLayer.id);
      else if (id === "layer.delete" && activeLayer) void handleDeleteLayer(activeLayer.id);
      else if (id === "select.all") void handleSelectAction("select.all");
      else if (id === "select.clear") void handleSelectAction("select.clear");
      else if (id === "select.invert") void handleSelectAction("select.invert");
      else if (id === "select.maskBackground") void handleMaskBackground();
      else if (id === "effect.blur" && activeLayer) {
        void handleStartEffectPreview(activeLayer.id, "gegl:gaussian-blur", "Gaussian Blur", { stdDevX: 4.5, stdDevY: 4.5 });
      } else if (id === "effect.exposure" && activeLayer) {
        void handleStartEffectPreview(activeLayer.id, "gegl:exposure", "Exposure", { exposure: 0.4, blackLevel: 0 });
      } else if (id === "effect.levels" && activeLayer) {
        void handleStartEffectPreview(activeLayer.id, "gegl:levels", "Levels", { inLow: 0, inHigh: 1, outLow: 0, outHigh: 1 });
      } else if (id === "effect.unsharp" && activeLayer) {
        void handleStartEffectPreview(activeLayer.id, "gegl:unsharp-mask", "Unsharp Mask", { stdDev: 3.0, scale: 0.8, threshold: 0 });
      } else if (id === "effect.curves" && activeLayer) {
        void handleStartEffectPreview(activeLayer.id, "gimp:curves", "Curves", { channel: "value", points: [[0, 0], [0.5, 0.58], [1, 1]] });
      } else if (id === "effect.assist") setAssistOpen(true);
      else if (id === "view.fit") controllerRef.current?.fitToViewport();
      else if (id === "view.actual") controllerRef.current?.setActualPixels();
      else if (id === "view.focus") setFocusMode((v) => !v);
      else if (id === "view.backdrop") {
        setBackdrop((b) =>
          b === "checker" ? "white" : b === "white" ? "black" : b === "black" ? "garment" : "checker"
        );
      } else if (id === "view.theme") {
        updatePrefs((p) => ({
          ...p,
          theme: p.theme === "dark" ? "light" : p.theme === "light" ? "system" : "dark",
        }));
      } else if (id === "view.locale") {
        updatePrefs((p) => {
          const order: Array<"system" | "en" | "es" | "de"> = ["system", "en", "es", "de"];
          const idx = order.indexOf(p.locale ?? "system");
          return { ...p, locale: order[(idx + 1) % order.length] };
        });
      } else if (id === "view.metrics") setShowTelemetry((v) => !v);
      else if (id === "help.shortcuts") setKeyboardHelpOpen(true);
      else if (id === "help.diagnostics") setDiagnosticsOpen(true);
    }).then((fn) => {
      unlistenMenu = fn;
    });

    void getCurrentWebview()
      .onDragDropEvent((event) => {
        if (event.payload.type === "over" || event.payload.type === "enter") {
          setDragHover(true);
        } else if (event.payload.type === "leave") {
          setDragHover(false);
        } else if (event.payload.type === "drop") {
          setDragHover(false);
          for (const path of event.payload.paths) {
            if (/\.(xcf|png|jpe?g|webp|tiff?)$/i.test(path)) {
              void openAnyPath(path);
            }
          }
        }
      })
      .then((fn) => {
        unlistenDrop = fn;
      })
      .catch(() => {});

    return () => {
      unlistenMenu?.();
      unlistenDrop?.();
    };
  }, [
    activeLayer,
    doc,
    handleAddAlphaChannel,
    handleAddMask,
    handleAlignCenter,
    handleBrowseOpen,
    handleCloseDoc,
    handleCreateLayer,
    handleDeleteLayer,
    handleDuplicateLayer,
    handleMaskBackground,
    handlePlaceLinked,
    handleRedo,
    handleSaveCopy,
    handleSaveProject,
    handleSelectAction,
    handleStartEffectPreview,
    handleUndo,
    openAnyPath,
    updatePrefs,
  ]);

  const displayedOpacity =
    opacityDraft !== null ? opacityDraft : activeLayer?.opacity ?? 1;
  const isTargetMask = activeTarget?.component === "mask";
  const isActiveLocked = activeLayer
    ? isTargetMask
      ? activeLayer.maskLockContent
      : activeLayer.lockContent
    : false;
  const targetBreadcrumb = isMultiSelect
    ? `${selectedLayers.length} layers selected (${activeLayer?.name ?? "—"} primary)`
    : activeLayer
    ? isTargetMask
      ? `${activeLayer.name} / Mask · White reveals`
      : `${activeLayer.name} / Pixels`
    : "No target";

  const availableBlendModes = useMemo(() => {
    const isGroup = activeLayer?.kind === "group";
    return BLEND_MODES.filter((m) => !m.groupOnly || isGroup);
  }, [activeLayer?.kind]);

  return (
    <div className="workbench studio-shell">
      <div className="visually-hidden" aria-live="polite" aria-atomic="true">
        {politeAnnouncement}
      </div>

      {/* Full-Bleed Edge-to-Edge Studio Canvas + Floating Islands */}
      <div className={`workbench-body studio-stage-root ${dragHover ? "is-drag-hover" : ""}`}>
        {/* Full-bleed WebGL2 Canvas Viewport (100% of window) */}
        <main
          ref={(el) => {
            regionRefs.current[2] = el;
          }}
          tabIndex={-1}
          className="canvas-column"
          aria-label="Document workspace"
        >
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
              <WelcomeStudio
                locale={activeLocale}
                busy={busyCmd}
                fixtures={fixtures}
                recentFiles={prefs.recentFiles}
                recoverable={recoverable}
                onQuickCreate={(req) => void handleCreateDocument(req)}
                onOpenNewDialog={() => setNewDocOpen(true)}
                onBrowseOpen={() => void handleBrowseOpen()}
                onOpenPath={(p) => void openAnyPath(p)}
                onOpenRecovery={(rec, alsoSource) => {
                  if (alsoSource && rec.sourcePath) {
                    void openAnyPath(rec.sourcePath).then(() =>
                      openAnyPath(rec.checkpointPath)
                    );
                  } else {
                    void openAnyPath(rec.checkpointPath);
                  }
                }}
                onDiscardRecovery={(docKey) =>
                  void discardRecovery(docKey).then(() =>
                    setRecoverable((r) => r.filter((x) => x.docKey !== docKey))
                  )
                }
                onOpenBatch={() => setAutomationOpen(true)}
                onOpenShortcuts={() => setKeyboardHelpOpen(true)}
              />
            )}

            {dragHover && (
              <div className="drop-overlay" aria-hidden="true">
                <div className="drop-overlay-pill">
                  Drop XCF or image to open in GIMP-next
                </div>
              </div>
            )}

            {/* Floating Top Header Islands (No full-width gray toolbar bar!) */}
            <header
              ref={(el) => {
                regionRefs.current[0] = el;
              }}
              tabIndex={-1}
              className="floating-top-chrome"
              aria-label="Document tabs and studio actions"
            >
              {/* Top-Left Glass Island: Brand + Document Pill Tabs */}
              <div className="glass-island island-tl">
                <div className="brand-lockup" title="GIMP-next 1.0.0">
                  <img src={appIconUrl} alt="" className="brand-icon" width={22} height={22} />
                  {tabs.length === 0 && <span className="brand-mark">GIMP-next</span>}
                </div>

                <div
                  className={`floating-tab-strip ${tabs.length === 0 ? "is-empty" : ""}`}
                  role="tablist"
                  aria-label="Open documents"
                >
                  {tabs.map((tab) => {
                    const isSelected = tab.snapshot.document === activeDocId;
                    return (
                      <div
                        key={tab.snapshot.document}
                        role="tab"
                        aria-selected={isSelected}
                        className={`doc-tab-pill ${isSelected ? "is-active" : ""}`}
                        onClick={() => setActiveDocId(tab.snapshot.document)}
                      >
                        <span className="tab-name">{tab.snapshot.name}</span>
                        {tab.snapshot.imported && (
                          <span
                            className="imported-pill"
                            title="Imported raster — Save Copy creates an XCF without altering the source image"
                          >
                            Imported
                          </span>
                        )}
                        {tab.snapshot.compatibility?.protectedOpen && (
                          <span
                            className="protected-pill"
                            title="Protected open — ordinary Save disabled"
                          >
                            Protected
                          </span>
                        )}
                        {tab.snapshot.dirty && (
                          <span
                            className="dirty-dot"
                            title="Unsaved changes"
                            aria-label="unsaved changes"
                          />
                        )}
                        {tab.snapshot.warnings.length > 0 && (
                          <button
                            type="button"
                            className="warn-pill"
                            title="View compatibility warnings"
                            onClick={(ev) => {
                              ev.stopPropagation();
                              setActiveDocId(tab.snapshot.document);
                              setCompatOpen(true);
                            }}
                          >
                            {tab.snapshot.warnings.length} warn
                          </button>
                        )}
                        <button
                          type="button"
                          className="tab-close-btn"
                          aria-label={`Close ${tab.snapshot.name}`}
                          onClick={(ev) => {
                            ev.stopPropagation();
                            void handleCloseDoc(tab.snapshot.document);
                          }}
                        >
                          <X size={11} weight="bold" aria-hidden="true" />
                        </button>
                      </div>
                    );
                  })}
                  <button
                    type="button"
                    className="icon-btn header-icon-btn"
                    aria-label="New Document"
                    title="New Document (⌘N)"
                    onClick={() => setNewDocOpen(true)}
                  >
                    <Plus size={14} weight="bold" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {/* Top-Right Glass Island: History, Save/Export, Search, Studio Settings */}
              <div className="glass-island island-tr">
                {doc && (
                  <>
                    <button
                      type="button"
                      className="icon-btn header-icon-btn"
                      disabled={!doc.history.canUndo}
                      aria-label={
                        doc.history.undoLabel ? `Undo ${doc.history.undoLabel}` : "Undo"
                      }
                      title={
                        doc.history.undoLabel
                          ? `Undo ${doc.history.undoLabel} (⌘Z)`
                          : "Nothing to undo"
                      }
                      onClick={() => void handleUndo()}
                    >
                      <ArrowUUpLeft size={16} weight="regular" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="icon-btn header-icon-btn"
                      disabled={!doc.history.canRedo}
                      aria-label={
                        doc.history.redoLabel ? `Redo ${doc.history.redoLabel}` : "Redo"
                      }
                      title={
                        doc.history.redoLabel
                          ? `Redo ${doc.history.redoLabel} (⇧⌘Z)`
                          : "Nothing to redo"
                      }
                      onClick={() => void handleRedo()}
                    >
                      <ArrowUUpRight size={16} weight="regular" aria-hidden="true" />
                    </button>

                    <span className="island-sep" aria-hidden="true" />

                    <button
                      type="button"
                      className="icon-btn header-icon-btn"
                      disabled={busyCmd}
                      aria-label={t(activeLocale, "app.save")}
                      onClick={() => void handleSaveProject()}
                      title={
                        doc.compatibility?.protectedOpen
                          ? "Protected document — Save Copy instead"
                          : "Save project (⌘S)"
                      }
                    >
                      <FloppyDisk size={16} weight="regular" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="studio-pill-btn is-accent"
                      disabled={busyCmd}
                      onClick={() => setExportOpen(true)}
                      title="Export PNG, TIFF, JPEG, or WebP (⇧⌘E)"
                    >
                      <Export size={14} weight="bold" aria-hidden="true" />
                      <span>{t(activeLocale, "app.export")}</span>
                    </button>

                    <span className="island-sep" aria-hidden="true" />

                    <button
                      type="button"
                      className={`icon-btn header-icon-btn ${backdrop !== "checker" ? "is-active" : ""}`}
                      aria-label={`Inspection backdrop: ${backdrop}`}
                      onClick={() =>
                        setBackdrop((b) =>
                          b === "checker"
                            ? "white"
                            : b === "white"
                            ? "black"
                            : b === "black"
                            ? "garment"
                            : "checker"
                        )
                      }
                      title={`Inspection backdrop: ${backdrop} (click to cycle)`}
                    >
                      <Checkerboard size={16} weight="regular" aria-hidden="true" />
                    </button>
                    {backdrop === "garment" && (
                      <input
                        type="color"
                        className="color-well"
                        aria-label="Garment inspection color"
                        value={garmentHex}
                        onChange={(e) => setGarmentHex(e.target.value)}
                      />
                    )}
                  </>
                )}

                <button
                  type="button"
                  className="search-pill-btn"
                  onClick={() => setPaletteOpen(true)}
                  title="Find any command, tool, or effect (⌘K)"
                >
                  <MagnifyingGlass size={13} weight="regular" aria-hidden="true" />
                  <span>Search</span>
                  <kbd>⌘K</kbd>
                </button>

                <button
                  type="button"
                  className={`icon-btn header-icon-btn ${focusMode ? "is-active" : ""}`}
                  aria-label="Toggle Focus Mode"
                  aria-pressed={focusMode}
                  onClick={() => setFocusMode((v) => !v)}
                  title="Toggle Focus Mode (hide/show docks)"
                >
                  {focusMode ? (
                    <CornersIn size={16} weight="regular" aria-hidden="true" />
                  ) : (
                    <CornersOut size={16} weight="regular" aria-hidden="true" />
                  )}
                </button>
                <button
                  type="button"
                  className="icon-btn header-icon-btn"
                  aria-label={`Appearance theme: ${prefs.theme}`}
                  onClick={() =>
                    updatePrefs((p) => ({
                      ...p,
                      theme:
                        p.theme === "dark"
                          ? "light"
                          : p.theme === "light"
                          ? "system"
                          : "dark",
                    }))
                  }
                  title={`Theme: ${prefs.theme} (click to cycle)`}
                >
                  {prefs.theme === "dark" ? (
                    <Moon size={16} weight="regular" aria-hidden="true" />
                  ) : prefs.theme === "light" ? (
                    <Sun size={16} weight="regular" aria-hidden="true" />
                  ) : (
                    <Desktop size={16} weight="regular" aria-hidden="true" />
                  )}
                </button>
                <button
                  type="button"
                  className={`icon-btn header-icon-btn ${showTelemetry ? "is-active" : ""}`}
                  aria-label="Toggle performance telemetry"
                  aria-pressed={showTelemetry}
                  onClick={() => setShowTelemetry((v) => !v)}
                  title="Live WebGL & Worker Telemetry"
                >
                  <Sliders size={16} weight="regular" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="icon-btn header-icon-btn"
                  aria-label={t(activeLocale, "app.shortcuts")}
                  onClick={() => setKeyboardHelpOpen(true)}
                  title={`${t(activeLocale, "app.shortcuts")} (?)`}
                >
                  <Question size={16} weight="regular" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="icon-btn header-icon-btn"
                  aria-label="Diagnostics and Engine Inventory"
                  onClick={() => setDiagnosticsOpen(true)}
                  title="Diagnostics, Inventory & 69 Commands"
                >
                  <Info size={16} weight="regular" aria-hidden="true" />
                </button>
              </div>
            </header>

            {/* Floating Safe Mode & Action Notifications */}
            {safeMode?.active && (
              <div className="floating-alert-stack">
                <div className="safe-mode-banner floating-pill-banner" role="status">
                  <div>
                    <strong>{t(activeLocale, "app.safeModeTitle")}</strong>{" "}
                    <span>{t(activeLocale, "app.safeModeBody")}</span>
                  </div>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => {
                      void resetSafeMode()
                        .then((sm) => {
                          setSafeMode(sm);
                          void getWorkspacePrefs().then(setPrefs).catch(() => {});
                          void getAssistConfig().then(setAssistConfig).catch(() => {});
                          announce("Exited Safe Mode and restored saved workspace preferences");
                        })
                        .catch(() => {});
                    }}
                  >
                    {t(activeLocale, "app.exitSafeMode")}
                  </button>
                </div>
              </div>
            )}

            {banner && (
              <div className="floating-alert-stack">
                <div
                  role={banner.severity === "error" ? "alert" : "status"}
                  className={`action-banner floating-pill-banner is-${banner.severity}`}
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
                    {banner.addAlphaLayerId && (
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() =>
                          void handleAddAlphaChannel(banner.addAlphaLayerId!)
                        }
                      >
                        Add Alpha Channel
                      </button>
                    )}
                    {banner.offerSaveCopy && (
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => void handleSaveCopy()}
                      >
                        Save Converted Copy…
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
                      className="icon-btn mini-btn"
                      aria-label="Dismiss notification"
                      onClick={() => setBanner(null)}
                    >
                      <X size={13} weight="bold" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Floating Left Studio Tool Island (ALWAYS visible unless Focus Mode!) */}
            {!focusMode && (
              <nav
                ref={(el) => {
                  regionRefs.current[1] = el;
                }}
                tabIndex={-1}
                role="toolbar"
                aria-orientation="vertical"
                className="tool-rail floating-tool-island"
                aria-label="Editing tools"
              >
                <div className="tool-cluster" role="group" aria-label="Arrange and frame">
                  <button
                    type="button"
                    className={`tool-btn ${tool === "move" ? "is-active" : ""}`}
                    aria-label="Move tool (V)"
                    aria-pressed={tool === "move"}
                    data-tip="Move  V"
                    title="Move Layer (V)"
                    onClick={() => setTool("move")}
                  >
                    <Cursor size={18} weight={tool === "move" ? "fill" : "regular"} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className={`tool-btn ${tool === "crop" ? "is-active" : ""}`}
                    aria-label="Crop tool (C)"
                    aria-pressed={tool === "crop"}
                    data-tip="Crop  C"
                    title="Crop Canvas (C)"
                    onClick={() => setTool("crop")}
                  >
                    <Crop size={18} weight={tool === "crop" ? "bold" : "regular"} aria-hidden="true" />
                  </button>
                </div>

                <span className="rail-divider" role="separator" aria-orientation="horizontal" />

                <div className="tool-cluster" role="group" aria-label="Selections">
                  <button
                    type="button"
                    className={`tool-btn ${tool === "rect-select" ? "is-active" : ""}`}
                    aria-label="Rectangle Select tool (M)"
                    aria-pressed={tool === "rect-select"}
                    data-tip="Marquee  M"
                    title="Rectangle Select (M)"
                    onClick={() => setTool("rect-select")}
                  >
                    <Selection size={18} weight={tool === "rect-select" ? "bold" : "regular"} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className={`tool-btn ${tool === "wand" ? "is-active" : ""}`}
                    aria-label="Magic Wand selection tool (W)"
                    aria-pressed={tool === "wand"}
                    data-tip="Magic Wand  W"
                    title="Magic Wand / Contiguous Select (W)"
                    onClick={() => setTool("wand")}
                  >
                    <MagicWand size={18} weight={tool === "wand" ? "fill" : "regular"} aria-hidden="true" />
                  </button>
                </div>

                <span className="rail-divider" role="separator" aria-orientation="horizontal" />

                <div className="tool-cluster" role="group" aria-label="Paint and retouch">
                  <button
                    type="button"
                    className={`tool-btn ${tool === "brush" ? "is-active" : ""}`}
                    aria-label="Paintbrush tool (B)"
                    aria-pressed={tool === "brush"}
                    data-tip="Brush  B"
                    title="Paintbrush (B)"
                    onClick={() => setTool("brush")}
                  >
                    <PaintBrush size={18} weight={tool === "brush" ? "fill" : "regular"} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className={`tool-btn ${tool === "eraser" ? "is-active" : ""}`}
                    aria-label="Eraser tool (E)"
                    aria-pressed={tool === "eraser"}
                    data-tip="Eraser  E"
                    title="Eraser (E)"
                    onClick={() => setTool("eraser")}
                  >
                    <Eraser size={18} weight={tool === "eraser" ? "fill" : "regular"} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className={`tool-btn ${tool === "pencil" ? "is-active" : ""}`}
                    aria-label="Pencil tool (P)"
                    aria-pressed={tool === "pencil"}
                    data-tip="Pencil  P"
                    title="Pencil — crisp pixel edge (P)"
                    onClick={() => setTool("pencil")}
                  >
                    <PencilSimple size={18} weight={tool === "pencil" ? "fill" : "regular"} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className={`tool-btn ${tool === "clone" ? "is-active" : ""}`}
                    aria-label="Clone Stamp tool (S)"
                    aria-pressed={tool === "clone"}
                    data-tip="Clone  S"
                    title="Clone Stamp (S · ⌥Click sets source)"
                    onClick={() => setTool("clone")}
                  >
                    <Stamp size={18} weight={tool === "clone" ? "fill" : "regular"} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className={`tool-btn ${tool === "heal" ? "is-active" : ""}`}
                    aria-label="Healing Brush tool (J)"
                    aria-pressed={tool === "heal"}
                    data-tip="Heal  J"
                    title="Healing Brush (J · ⌥Click sets source)"
                    onClick={() => setTool("heal")}
                  >
                    <Bandaids size={18} weight={tool === "heal" ? "fill" : "regular"} aria-hidden="true" />
                  </button>
                </div>

                <span className="rail-divider" role="separator" aria-orientation="horizontal" />

                <div className="tool-cluster" role="group" aria-label="Vector, type, and color">
                  <button
                    type="button"
                    className={`tool-btn ${tool === "pen" ? "is-active" : ""}`}
                    aria-label="Pen Vector Path tool (N)"
                    aria-pressed={tool === "pen"}
                    data-tip="Pen Path  N"
                    title="Pen / Vector Paths (N)"
                    onClick={() => setTool("pen")}
                  >
                    <PenNib size={18} weight={tool === "pen" ? "fill" : "regular"} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className={`tool-btn ${tool === "text" ? "is-active" : ""}`}
                    aria-label="Live Type tool (T)"
                    aria-pressed={tool === "text"}
                    data-tip="Type  T"
                    title="Live Type (T)"
                    onClick={() => setTool("text")}
                  >
                    <TextT size={18} weight={tool === "text" ? "bold" : "regular"} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className={`tool-btn ${tool === "eyedropper" ? "is-active" : ""}`}
                    aria-label="Eyedropper tool (I)"
                    aria-pressed={tool === "eyedropper"}
                    data-tip="Eyedropper  I"
                    title="Eyedropper — sample pixels (I)"
                    onClick={() => setTool("eyedropper")}
                  >
                    <Eyedropper size={18} weight={tool === "eyedropper" ? "fill" : "regular"} aria-hidden="true" />
                  </button>
                </div>

                <span className="rail-divider" role="separator" aria-orientation="horizontal" />

                <div className="tool-cluster" role="group" aria-label="Viewport navigation">
                  <button
                    type="button"
                    className={`tool-btn ${tool === "hand" ? "is-active" : ""}`}
                    aria-label="Hand pan tool (H)"
                    aria-pressed={tool === "hand"}
                    data-tip="Pan  H"
                    title="Hand / Pan (H or Space)"
                    onClick={() => setTool("hand")}
                  >
                    <Hand size={18} weight={tool === "hand" ? "fill" : "regular"} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className={`tool-btn ${tool === "zoom" ? "is-active" : ""}`}
                    aria-label="Zoom tool (Z)"
                    aria-pressed={tool === "zoom"}
                    data-tip="Zoom  Z"
                    title="Zoom (Z · ⌥Click zooms out)"
                    onClick={() => setTool("zoom")}
                  >
                    <MagnifyingGlass size={18} weight={tool === "zoom" ? "bold" : "regular"} aria-hidden="true" />
                  </button>
                </div>

                <span className="rail-divider" role="separator" aria-orientation="horizontal" />

                {/* Overlapping Foreground / Background Swatch Well */}
                <div className="rail-swatch-well">
                  <button
                    type="button"
                    className="rail-bg-swatch"
                    style={{ backgroundColor: secondaryColor }}
                    aria-label={`Swap with background color ${secondaryColor} (X)`}
                    title="Swap Foreground / Background (X)"
                    onClick={swapColors}
                  />
                  <button
                    type="button"
                    className="rail-fg-swatch"
                    style={{ backgroundColor: brushColor }}
                    aria-label={`Open Color Studio (foreground ${brushColor})`}
                    title={`Foreground ${brushColor} · Click for Color Studio`}
                    onClick={() => setColorPickerOpen((v) => !v)}
                  />
                </div>

                <ColorPickerPopover
                  open={colorPickerOpen}
                  color={brushColor}
                  secondaryColor={secondaryColor}
                  isMaskTarget={isTargetMask}
                  recentColors={recentColors}
                  onChange={selectBrushColor}
                  onSwap={swapColors}
                  onResetBW={resetColorsBW}
                  onActivateEyedropper={() => setTool("eyedropper")}
                  onClose={() => setColorPickerOpen(false)}
                />
              </nav>
            )}

            {/* Floating Mask Indicator Pill (top-center when painting mask) */}
            {doc && isTargetMask && activeLayer && (
              <div className="mask-mode-hud" role="status">
                <span className="mask-hud-dot" aria-hidden="true" />
                <span>
                  Editing Mask on <strong>{activeLayer.name}</strong> · White reveals, Black conceals
                </span>
                <button
                  type="button"
                  className="mask-hud-switch"
                  onClick={() =>
                    handleSelectTarget({ layerId: activeLayer.id, component: "layer" })
                  }
                >
                  Switch to Pixels
                </button>
              </div>
            )}

            {/* Floating Bottom-Center Active Tool HUD Pill (right below your artwork!) */}
            {doc && (
              <div className="bottom-tool-hud" role="region" aria-label="Active tool options">
                {(tool === "brush" ||
                  tool === "eraser" ||
                  tool === "pencil" ||
                  tool === "clone" ||
                  tool === "heal") && (
                  <div className="glass-island context-pill">
                    <span className="context-tool-name">
                      {tool === "eraser"
                        ? "Eraser"
                        : tool === "pencil"
                        ? "Pencil"
                        : tool === "clone"
                        ? cloneSource
                          ? `Clone (${cloneSource.x}, ${cloneSource.y})`
                          : "Clone · ⌥Click"
                        : tool === "heal"
                        ? cloneSource
                          ? `Heal (${cloneSource.x}, ${cloneSource.y})`
                          : "Heal · ⌥Click"
                        : "Brush"}
                    </span>
                    <div className="context-slider-slot">
                      <StudioSlider
                        id="opt-brush-size"
                        label="Size"
                        min={2}
                        max={140}
                        step={1}
                        defaultValue={28}
                        unit=" px"
                        compact
                        value={brushSize}
                        onChange={(v) => setBrushSize(Math.round(v))}
                      />
                    </div>
                    <div className="context-slider-slot">
                      <StudioSlider
                        id="opt-hardness"
                        label="Hardness"
                        min={0.05}
                        max={1}
                        step={0.05}
                        defaultValue={0.6}
                        compact
                        value={brushHardness}
                        formatValue={(v) => `${Math.round(v * 100)}%`}
                        onChange={setBrushHardness}
                      />
                    </div>
                    <button
                      type="button"
                      className={`pill-toggle ${pressureToOpacity ? "is-active" : ""}`}
                      aria-pressed={pressureToOpacity}
                      onClick={() => setPressureToOpacity((v) => !v)}
                      title="Map pen pressure to stroke opacity"
                    >
                      Pressure
                    </button>
                    <button
                      type="button"
                      className="color-pill-trigger"
                      onClick={() => setColorPickerOpen((v) => !v)}
                      aria-label={`Open color studio (current ${brushColor})`}
                    >
                      <span
                        className="color-pill-dot"
                        style={{ backgroundColor: brushColor }}
                      />
                      <span className="tabular">{brushColor.toUpperCase()}</span>
                    </button>
                  </div>
                )}

                {tool === "move" && (
                  <div className="glass-island context-pill">
                    <span className="context-tool-name">Move</span>
                    <button
                      type="button"
                      className="pill-toggle"
                      disabled={!activeLayer || busyCmd}
                      onClick={() => void handleAlignCenter()}
                    >
                      <AlignCenterHorizontalSimple size={14} weight="regular" aria-hidden="true" />
                      <span>Center</span>
                    </button>
                    <span className="inline-label">Drag or Arrows · ⌥ disables snap</span>
                  </div>
                )}

                {tool === "wand" && (
                  <div className="glass-island context-pill">
                    <span className="context-tool-name">Magic Wand</span>
                    <div className="context-slider-slot">
                      <StudioSlider
                        id="opt-wand-thresh"
                        label="Tolerance"
                        min={0}
                        max={120}
                        step={1}
                        defaultValue={24}
                        compact
                        value={wandThreshold}
                        onChange={(v) => setWandThreshold(Math.round(v))}
                      />
                    </div>
                    <button
                      type="button"
                      className={`pill-toggle ${wandSampleMerged ? "is-active" : ""}`}
                      aria-pressed={wandSampleMerged}
                      onClick={() => setWandSampleMerged((v) => !v)}
                    >
                      Sample Merged
                    </button>
                  </div>
                )}

                {tool === "crop" && (
                  <div className="glass-island context-pill">
                    <span className="context-tool-name">Crop</span>
                    <div className="segmented-mini" role="group" aria-label="Crop aspect ratio">
                      {(["free", "1:1", "4:3", "16:9"] as const).map((ar) => (
                        <button
                          key={ar}
                          type="button"
                          className={cropAspect === ar ? "is-active" : ""}
                          onClick={() => setCropAspect(ar)}
                        >
                          {ar === "free" ? "Free" : ar}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      className={`pill-toggle ${cropDeletePixels ? "is-warn-active" : ""}`}
                      aria-pressed={cropDeletePixels}
                      onClick={() => setCropDeletePixels((v) => !v)}
                    >
                      {cropDeletePixels ? "Trim Pixels" : "Non-Destructive"}
                    </button>
                    {cropRect && (
                      <>
                        <button
                          type="button"
                          className="studio-pill-btn is-accent"
                          disabled={busyCmd}
                          onClick={() => void handleCommitCrop()}
                        >
                          Apply
                        </button>
                        <button
                          type="button"
                          className="pill-toggle"
                          onClick={handleCancelCrop}
                        >
                          Cancel
                        </button>
                      </>
                    )}
                  </div>
                )}

                {tool === "pen" && (
                  <div className="glass-island context-pill">
                    <span className="context-tool-name tabular">
                      Pen · {draftPathPoints.length} pts
                    </span>
                    {draftPathPoints.length >= 2 && (
                      <>
                        <button
                          type="button"
                          className="studio-pill-btn is-accent"
                          disabled={busyCmd}
                          onClick={() => void handleCommitPath(true)}
                        >
                          Closed Path
                        </button>
                        <button
                          type="button"
                          className="studio-pill-btn"
                          disabled={busyCmd}
                          onClick={() => void handleCommitPath(false)}
                        >
                          Open Path
                        </button>
                      </>
                    )}
                    {draftPathPoints.length > 0 && (
                      <button
                        type="button"
                        className="pill-toggle"
                        onClick={() => {
                          setDraftPathPoints([]);
                          controllerRef.current?.setDraftPathPoints([]);
                        }}
                      >
                        Clear
                      </button>
                    )}
                  </div>
                )}

                {tool === "eyedropper" && (
                  <div className="glass-island context-pill">
                    <span className="context-tool-name">Eyedropper</span>
                    <div className="segmented-mini" role="group" aria-label="Sample scope">
                      <button
                        type="button"
                        className={sampleScope === "merged" ? "is-active" : ""}
                        onClick={() => setSampleScope("merged")}
                      >
                        Merged
                      </button>
                      <button
                        type="button"
                        className={sampleScope === "layer" ? "is-active" : ""}
                        onClick={() => setSampleScope("layer")}
                      >
                        Layer
                      </button>
                    </div>
                    {sampledColor ? (
                      <div className="sample-chip tabular">
                        <span
                          className="sample-swatch"
                          style={{ backgroundColor: sampledColor.srgbHex }}
                        />
                        <span>{sampledColor.srgbHex.toUpperCase()}</span>
                        {sampledColor.outOfGamut && (
                          <span className="gamut-warn">Out of sRGB</span>
                        )}
                      </div>
                    ) : (
                      <span className="inline-label">Click canvas to sample</span>
                    )}
                  </div>
                )}

                {tool === "text" && (
                  <div className="glass-island context-pill">
                    <span className="context-tool-name">Type</span>
                    <span className="inline-label">Click canvas to place editable vector text</span>
                  </div>
                )}

                {doc.selection && !doc.selection.empty && (
                  <div className="glass-island context-pill is-selection-pill">
                    <button
                      type="button"
                      className="studio-pill-btn is-accent"
                      disabled={!activeLayer || activeLayer.hasMask || busyCmd}
                      onClick={() => void handleMaskBackground()}
                    >
                      Mask Background
                    </button>
                    {assistConfig.enabled && (
                      <button
                        type="button"
                        className="studio-pill-btn"
                        disabled={busyCmd}
                        onClick={() => {
                          void listAssistJobs().then(setAssistJobs).catch(() => {});
                          setAssistOpen(true);
                        }}
                      >
                        Repair…
                      </button>
                    )}
                    <button
                      type="button"
                      className="pill-toggle"
                      disabled={busyCmd}
                      onClick={() => void handleSelectAction("select.clear")}
                    >
                      Deselect
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Floating Bottom-Left Zoom & Specs Pill */}
            {doc && (
              <div className="canvas-zoom-hud" role="group" aria-label="Canvas zoom and specs">
                <button
                  type="button"
                  className="icon-btn zoom-hud-btn"
                  aria-label="Zoom out"
                  title="Zoom out"
                  onClick={() => controllerRef.current?.zoomByFactor(0.8)}
                >
                  <Minus size={13} weight="bold" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="zoom-hud-pct tabular"
                  title="Reset to 100% actual pixels (⌘1)"
                  onClick={() => controllerRef.current?.setActualPixels()}
                >
                  {Math.round(viewport.zoom * 100)}%
                </button>
                <button
                  type="button"
                  className="icon-btn zoom-hud-btn"
                  aria-label="Zoom in"
                  title="Zoom in"
                  onClick={() => controllerRef.current?.zoomByFactor(1.25)}
                >
                  <Plus size={13} weight="bold" aria-hidden="true" />
                </button>
                <span className="zoom-hud-sep" aria-hidden="true" />
                <button
                  type="button"
                  className="zoom-hud-fit"
                  title="Fit document to window (⌘0)"
                  onClick={() => controllerRef.current?.fitToViewport()}
                >
                  Fit
                </button>
                <span className="zoom-hud-sep" aria-hidden="true" />
                <span className="zoom-hud-meta tabular" title={lastCheckpointNote ?? undefined}>
                  {doc.width}×{doc.height} · {doc.precision.startsWith("u16") ? "16-bit" : doc.precision.startsWith("float") ? "32f" : "8-bit"}
                  {lastCheckpointNote ? ` · ${lastCheckpointNote}` : ""}
                </span>
              </div>
            )}

            {doc &&
              (blurPreview ||
                activeLayer?.showMask ||
                backdrop !== "checker" ||
                doc.warnings.length > 0 ||
                focusMode) && (
                <div className="viewport-badge-stack">
                  {backdrop !== "checker" && (
                    <button
                      type="button"
                      className="view-pill"
                      onClick={() => setBackdrop("checker")}
                    >
                      Inspect edges ({backdrop}) — view-only · Reset
                    </button>
                  )}
                  {focusMode && (
                    <button
                      type="button"
                      className="view-pill"
                      onClick={() => setFocusMode(false)}
                    >
                      Focus Mode · {targetBreadcrumb} (Show Docks)
                    </button>
                  )}
                  {blurPreview && (
                    <div className="view-pill is-accent inline-pill-actions">
                      <span>Live Effect Preview</span>
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => void handleCommitBlurPreview()}
                      >
                        Apply
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        onClick={() => void handleAbortBlurPreview()}
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                  {activeLayer?.showMask && (
                    <button
                      type="button"
                      className="view-pill is-accent"
                      onClick={() =>
                        void handleToggleShowMask(activeLayer.id, false)
                      }
                    >
                      Mask-only view ({activeLayer.name}) · Exit
                    </button>
                  )}
                  {doc.warnings.length > 0 && (
                    <button
                      type="button"
                      className="view-pill is-warning"
                      onClick={() => setCompatOpen(true)}
                    >
                      Compatibility ({doc.warnings.length} warning
                      {doc.warnings.length === 1 ? "" : "s"})
                    </button>
                  )}
                </div>
              )}

            {/* Floating Right Glass Inspector Island (when document open & not Focus Mode) */}
            {!focusMode && doc && (
              <div
                className="floating-inspector-shell"
                style={{ width: `${prefs.inspectorWidth}px` }}
              >
                <div
                  role="separator"
                  aria-orientation="vertical"
                  aria-label="Resize inspector dock"
                  aria-valuemin={260}
                  aria-valuemax={480}
                  aria-valuenow={prefs.inspectorWidth}
                  tabIndex={0}
                  className="splitter-v floating-splitter-v"
                  onPointerDown={startInspectorResize}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowLeft") {
                      e.preventDefault();
                      updatePrefs((p) => ({
                        ...p,
                        inspectorWidth: Math.min(480, p.inspectorWidth + 16),
                      }));
                    } else if (e.key === "ArrowRight") {
                      e.preventDefault();
                      updatePrefs((p) => ({
                        ...p,
                        inspectorWidth: Math.max(260, p.inspectorWidth - 16),
                      }));
                    }
                  }}
                />

                <aside
                  ref={inspectorDockRef}
                  className="inspector-dock floating-inspector-island"
                  aria-label="Properties and Layers"
                >
                  <div
                    ref={(el) => {
                      regionRefs.current[3] = el;
                    }}
                    tabIndex={-1}
                    className="inspector-top scroller"
                    style={{ flexBasis: `${prefs.propertiesSplitPct}%` }}
                  >
                    <section className="inspector-section" aria-label="Target properties">
                      <div className="section-header">
                        <h2 className="section-title">Properties</h2>
                        {activeLayer && (
                          <span
                            className={`target-chip ${isTargetMask ? "is-mask" : ""}`}
                          >
                            {isMultiSelect
                              ? `${selectedLayers.length} items`
                              : isTargetMask
                              ? "Mask"
                              : activeLayer.kind === "group"
                              ? "Group"
                              : "Pixels"}
                          </span>
                        )}
                      </div>

                      <div className="breadcrumb-box" aria-live="polite">
                        {targetBreadcrumb}
                      </div>

                      {activeLayer && (
                        <>
                          <div className="control-row">
                            <label htmlFor="prop-blend" className="field-label">
                              Blend
                            </label>
                            <select
                              id="prop-blend"
                              className="select-input"
                              value={mixedMode ? "__mixed__" : activeLayer.mode ?? "normal"}
                              disabled={busyCmd}
                              onChange={(e) => {
                                if (e.target.value !== "__mixed__") {
                                  void handleSetBlendMode(e.target.value);
                                }
                              }}
                            >
                              {mixedMode && <option value="__mixed__">— (Mixed)</option>}
                              {availableBlendModes.map((m) => (
                                <option key={m.nick} value={m.nick}>
                                  {m.label}
                                </option>
                              ))}
                            </select>
                            <span className="value-readout meta-dim">
                              {mixedMode ? "—" : ""}
                            </span>
                          </div>

                          <StudioSlider
                            id="prop-opacity"
                            label="Opacity"
                            min={0}
                            max={1}
                            step={0.01}
                            defaultValue={1}
                            value={displayedOpacity}
                            formatValue={(v) =>
                              mixedOpacity && opacityDraft === null
                                ? "—"
                                : `${Math.round(v * 100)}%`
                            }
                            disabled={busyCmd}
                            onStart={() => {
                              if (activeLayer) void beginOpacityGesture(activeLayer);
                            }}
                            onChange={(v) => void handleOpacityChange(v)}
                            onEnd={() => void commitOpacityGesture()}
                            onCancel={() => void cancelOpacityGesture()}
                          />

                          {opacityDraft !== null && (
                            <div className="scrub-hint">
                              Scrubbing live · Release to commit or <kbd>Esc</kbd> to cancel
                            </div>
                          )}

                          {/* Icon-Led Quick Property Actions (replaces raw checkboxes!) */}
                          <div className="prop-quick-strip">
                            <button
                              type="button"
                              className={`pill-toggle ${isActiveLocked ? "is-active" : ""}`}
                              aria-pressed={isActiveLocked}
                              disabled={busyCmd}
                              onClick={() =>
                                void handleSetLockContent(
                                  activeLayer.id,
                                  isTargetMask ? "mask" : "layer",
                                  !isActiveLocked
                                )
                              }
                              title={`Lock ${isTargetMask ? "mask" : "layer"} pixels`}
                            >
                              {isActiveLocked ? (
                                <LockSimple size={13} weight="fill" aria-hidden="true" />
                              ) : (
                                <LockSimpleOpen size={13} weight="regular" aria-hidden="true" />
                              )}
                              <span>{isActiveLocked ? "Locked" : "Lock"}</span>
                            </button>
                            <button
                              type="button"
                              className="pill-toggle"
                              disabled={busyCmd}
                              onClick={() => void handleAlignCenter()}
                              title="Center active layer on canvas"
                            >
                              <AlignCenterHorizontalSimple size={13} weight="regular" aria-hidden="true" />
                              <span>Center</span>
                            </button>
                            <span className="prop-bounds-tag tabular">
                              {activeLayer.width}×{activeLayer.height}
                            </span>
                          </div>

                          {activeLayer.hasMask && (
                            <div className="mask-controls">
                              <button
                                type="button"
                                className={`pill-toggle ${activeLayer.showMask ? "is-active" : ""}`}
                                disabled={busyCmd}
                                onClick={() =>
                                  void handleToggleShowMask(
                                    activeLayer.id,
                                    !activeLayer.showMask
                                  )
                                }
                              >
                                <Eye size={13} weight="regular" aria-hidden="true" />
                                <span>{activeLayer.showMask ? "Exit Mask" : "Inspect"}</span>
                              </button>
                              <button
                                type="button"
                                className={`pill-toggle ${activeLayer.maskApplied === false ? "is-warn-active" : ""}`}
                                disabled={busyCmd}
                                onClick={() =>
                                  void handleToggleDisableMask(
                                    activeLayer.id,
                                    activeLayer.maskApplied !== false
                                  )
                                }
                              >
                                <EyeSlash size={13} weight="regular" aria-hidden="true" />
                                <span>{activeLayer.maskApplied === false ? "Enable" : "Mute"}</span>
                              </button>
                              <button
                                type="button"
                                className="icon-btn mini-btn"
                                aria-label="Discard layer mask"
                                title="Discard mask without applying"
                                disabled={busyCmd}
                                onClick={() =>
                                  void handleDeleteMask(activeLayer.id, false)
                                }
                              >
                                <Trash size={13} weight="regular" aria-hidden="true" />
                              </button>
                            </div>
                          )}
                        </>
                      )}
                    </section>

                    {activeLayer?.kind === "text" && (
                      <TextInspector
                        layer={activeLayer}
                        busy={busyCmd}
                        onUpdateText={(params) => void handleUpdateText(params)}
                      />
                    )}

                    {activeLayer && (activeLayer.kind === "link" || activeLayer.kind === "layer") && (
                      <LinkLayerInspector
                        layer={activeLayer}
                        busy={busyCmd}
                        onSetTransform={(id, sx, sy, resample) =>
                          void handleSetTransform(id, sx, sy, resample)
                        }
                        onRepairLink={(id) => void handleRepairLink(id)}
                      />
                    )}

                    <EffectsInspector
                      layer={activeLayer}
                      selectedFilter={selectedFilter}
                      activePreviewId={blurPreview?.previewId ?? null}
                      previewLayerId={blurPreview?.layerId ?? null}
                      histogram={histogram}
                      busy={busyCmd}
                      onRefreshHistogram={() => void handleRefreshHistogram()}
                      onStartPreview={(layerId, op, name, props) =>
                        void handleStartEffectPreview(layerId, op, name, props)
                      }
                      onUpdatePreview={handleUpdateEffectPreview}
                      onCommitPreview={() => void handleCommitBlurPreview()}
                      onAbortPreview={() => void handleAbortBlurPreview()}
                      onReviseFilter={(layerId, filterId, props) =>
                        void handleReviseFilter(layerId, filterId, props)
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

                  {/* Accessible Horizontal Properties / Layers Splitter */}
                  <div
                    role="separator"
                    aria-orientation="horizontal"
                    aria-label="Resize properties and layers split"
                    aria-valuemin={22}
                    aria-valuemax={72}
                    aria-valuenow={prefs.propertiesSplitPct}
                    tabIndex={0}
                    className="splitter-h"
                    onPointerDown={startVerticalSplitResize}
                    onKeyDown={(e) => {
                      if (e.key === "ArrowUp") {
                        e.preventDefault();
                        updatePrefs((p) => ({
                          ...p,
                          propertiesSplitPct: Math.max(22, p.propertiesSplitPct - 4),
                        }));
                      } else if (e.key === "ArrowDown") {
                        e.preventDefault();
                        updatePrefs((p) => ({
                          ...p,
                          propertiesSplitPct: Math.min(72, p.propertiesSplitPct + 4),
                        }));
                      }
                    }}
                  />

                  <div
                    ref={(el) => {
                      regionRefs.current[4] = el;
                    }}
                    tabIndex={-1}
                    className="inspector-bottom"
                  >
                    <div className="layers-header">
                      <div className="segmented-mini" role="tablist" aria-label="Inspector bottom panels">
                        <button
                          type="button"
                          role="tab"
                          aria-selected={bottomTab === "layers"}
                          className={bottomTab === "layers" ? "is-active" : ""}
                          onClick={() => setBottomTab("layers")}
                        >
                          Layers
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={bottomTab === "paths"}
                          className={bottomTab === "paths" ? "is-active" : ""}
                          onClick={() => setBottomTab("paths")}
                        >
                          Paths ({doc?.paths?.length ?? 0})
                        </button>
                      </div>
                      <span className="meta-dim tabular">
                        Rev {doc.revision}
                      </span>
                    </div>
                    <div className="layers-scroll scroller">
                      {bottomTab === "layers" ? (
                        <LayerTree
                          documentId={doc?.document ?? null}
                          incarnation={doc?.incarnation ?? 0}
                          revision={doc?.revision ?? 0}
                          layers={doc?.layers ?? []}
                          target={activeTarget}
                          selectedIds={selectedIds}
                          selectedFilterId={activeTab?.selectedFilterId ?? null}
                          disabled={busyCmd}
                          onSelectTarget={handleSelectTarget}
                          onToggleVisibility={(id, vis) =>
                            void handleToggleVisibility(id, vis)
                          }
                          onRenameLayer={(id, next) => void handleRenameLayer(id, next)}
                          onReorderLayer={(id, dir) => void handleReorderLayer(id, dir)}
                          onDuplicateLayer={(id) => void handleDuplicateLayer(id)}
                          onDeleteLayer={(id) => void handleDeleteLayer(id)}
                          onToggleFilterVisible={(layerId, filterId, vis) =>
                            void handleToggleFilterVisible(layerId, filterId, vis)
                          }
                          onRemoveFilter={(layerId, filterId) =>
                            void handleRemoveFilter(layerId, filterId)
                          }
                          onSelectFilter={(layerId, fx) => {
                            if (!doc) return;
                            setTabs((prev) =>
                              prev.map((t) =>
                                t.snapshot.document === doc.document
                                  ? {
                                      ...t,
                                      target: { layerId, component: "layer" },
                                      selectedIds: [layerId],
                                      selectedFilterId: fx.id,
                                    }
                                  : t
                              )
                            );
                          }}
                        />
                      ) : (
                        <div className="paths-panel">
                          {!doc || !doc.paths || doc.paths.length === 0 ? (
                            <p className="empty-hint">
                              No vector paths yet. Use the Pen tool (N) to place points.
                            </p>
                          ) : (
                            <ul className="path-list">
                              {doc.paths.map((pth) => (
                                <li key={pth.id} className="path-row">
                                  <div>
                                    <strong>{pth.name}</strong>
                                    <div className="meta-dim tabular">
                                      {pth.strokeCount} stroke · {pth.anchorCount} anchors
                                    </div>
                                  </div>
                                  <div className="btn-group">
                                    <button
                                      type="button"
                                      className="pill-toggle"
                                      disabled={busyCmd}
                                      onClick={() => void handlePathToSelection(pth.id)}
                                    >
                                      Select
                                    </button>
                                    <button
                                      type="button"
                                      className="pill-toggle"
                                      disabled={busyCmd || !activeLayer || activeLayer.kind === "group"}
                                      onClick={() => void handleStrokePath(pth.id)}
                                    >
                                      Stroke
                                    </button>
                                    <button
                                      type="button"
                                      className="icon-btn mini-btn"
                                      aria-label={`Delete path ${pth.name}`}
                                      disabled={busyCmd}
                                      onClick={() => void handleDeletePath(pth.id)}
                                    >
                                      <Trash size={12} weight="regular" aria-hidden="true" />
                                    </button>
                                  </div>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Icon-Led Layer Stack Action Footer */}
                    <div className="layers-footer studio-icon-footer">
                      <button
                        type="button"
                        className="icon-btn footer-icon-btn"
                        aria-label="New Layer (⇧⌘N)"
                        title="New Layer (⇧⌘N)"
                        disabled={busyCmd}
                        onClick={() => void handleCreateLayer("layer")}
                      >
                        <Plus size={15} weight="bold" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="icon-btn footer-icon-btn"
                        aria-label="Add Layer Mask"
                        title="Add White Layer Mask"
                        disabled={!activeLayer || activeLayer.hasMask || busyCmd}
                        onClick={() => void handleAddMask("white")}
                      >
                        <SquareHalf size={15} weight="regular" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="icon-btn footer-icon-btn"
                        aria-label="New Layer Group (⌘G)"
                        title="New Layer Group (⌘G)"
                        disabled={busyCmd}
                        onClick={() => void handleCreateLayer("group")}
                      >
                        <FolderSimplePlus size={15} weight="regular" aria-hidden="true" />
                      </button>
                      <div className="footer-spacer" />
                      <button
                        type="button"
                        className="icon-btn footer-icon-btn"
                        aria-label="Duplicate active layer (⌘J)"
                        title="Duplicate Layer (⌘J)"
                        disabled={!activeLayer || busyCmd}
                        onClick={() => activeLayer && void handleDuplicateLayer(activeLayer.id)}
                      >
                        <Copy size={15} weight="regular" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="icon-btn footer-icon-btn"
                        aria-label="Delete active layer"
                        title="Delete Layer"
                        disabled={!activeLayer || busyCmd}
                        onClick={() => activeLayer && void handleDeleteLayer(activeLayer.id)}
                      >
                        <Trash size={15} weight="regular" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                </aside>
              </div>
            )}
          </div>
        </main>
      </div>

      {showTelemetry && <TelemetryStrip stats={telemetry} worker={worker} />}

      <CommandPalette
        open={paletteOpen}
        commands={paletteCommands}
        onClose={() => setPaletteOpen(false)}
      />

      <NewDocumentDialog
        open={newDocOpen}
        defaults={prefs.lastNewDoc}
        onClose={() => setNewDocOpen(false)}
        onCreate={(req) => void handleCreateDocument(req)}
      />

      {doc && (
        <ExportDialog
          open={exportOpen}
          doc={doc}
          onClose={() => setExportOpen(false)}
          onExport={(req) => void handleExportImage(req)}
        />
      )}

      {doc && (
        <ExportRecipesDialog
          open={recipesOpen}
          doc={doc}
          recipes={recipes}
          busy={busyCmd}
          onClose={() => setRecipesOpen(false)}
          onSaveRecipe={async (rec) => {
            const next = await saveExportRecipe(rec);
            setRecipes(next);
            announce(`Saved export recipe ${rec.name}`);
          }}
          onDeleteRecipe={async (id) => {
            const next = await deleteExportRecipe(id);
            setRecipes(next);
            announce("Deleted export recipe");
          }}
          onRunRecipe={handleRunRecipe}
        />
      )}

      {doc && (
        <CanvasSizeDialog
          open={canvasSizeOpen}
          doc={doc}
          onClose={() => setCanvasSizeOpen(false)}
          onApply={(opts) => void handleApplyCanvasAndResolution(opts)}
        />
      )}

      {doc && (
        <CompatibilityDialog
          open={compatOpen}
          documentName={doc.name}
          documentPath={doc.path}
          warnings={doc.warnings}
          compatibility={doc.compatibility}
          onClose={() => setCompatOpen(false)}
          onCloseDocument={() => void handleCloseDoc(doc.document)}
          onSaveConvertedCopy={() => void handleSaveCopy()}
          onJumpToLayer={(layerId) =>
            handleSelectTarget({ layerId, component: "layer" })
          }
        />
      )}

      <DiagnosticsDialog
        open={diagnosticsOpen}
        doc={doc}
        onClose={() => setDiagnosticsOpen(false)}
      />

      <AutomationDialog
        open={automationOpen}
        onClose={() => setAutomationOpen(false)}
      />

      <KeyboardHelpDialog
        open={keyboardHelpOpen}
        locale={activeLocale}
        onClose={() => setKeyboardHelpOpen(false)}
      />

      <AssistDialog
        open={assistOpen}
        doc={doc}
        activeLayer={activeLayer}
        config={assistConfig}
        jobs={assistJobs}
        onClose={() => setAssistOpen(false)}
        onConfigUpdated={(cfg) => setAssistConfig(cfg)}
        onJobsChanged={() => {
          void listAssistJobs().then(setAssistJobs).catch(() => {});
        }}
        onAcceptCandidate={handleAcceptAssistCandidate}
      />
    </div>
  );
};
