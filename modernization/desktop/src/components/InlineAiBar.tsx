import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowClockwise,
  Check,
  FolderOpen,
  Image as ImageIcon,
  PlugsConnected,
  SlidersHorizontal,
  Sparkle,
  Trash,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import {
  DocumentSnapshot,
  LayerNode,
  McpOutputAsset,
  McpRunJob,
  McpServerConfig,
  cancelMcpJob,
  listMcpJobs,
  readMcpAsset,
} from "../protocol";
import {
  InlineAiScope,
  InlineAiTarget,
  buildDirectInlineTargets,
  executeInlineAiTarget,
  isCatalogModelServer,
  loadScenarioInlineCatalog,
} from "../utils/inlineMcp";

export interface InlineAiLiveProgress {
  jobId: string | null;
  targetLabel: string;
  prompt: string;
  stage: string;
  step: number;
  total: number;
  elapsedSec: number;
  scope: InlineAiScope;
  bounds: { x: number; y: number; width: number; height: number } | null;
  onCancel: () => void;
}

interface InlineAiBarProps {
  open: boolean;
  doc: DocumentSnapshot;
  activeLayer: LayerNode | null;
  servers: McpServerConfig[];
  initialScope?: InlineAiScope | null;
  onToggleOpen: (open: boolean) => void;
  onOpenFullStudio: (serverId?: string) => void;
  /** Inserts the generated asset as a non-destructive layer and returns the new layerId. */
  onInsertAssetAsLayer: (
    job: McpRunJob,
    asset: McpOutputAsset,
    masked: boolean
  ) => Promise<string | null>;
  onDiscardLayer: (layerId: string) => Promise<void>;
  onOpenAssetAsDocument: (asset: McpOutputAsset) => void;
  onLiveProgressChange?: (progress: InlineAiLiveProgress | null) => void;
}

const LAST_TARGET_KEY = "aimp:inline-ai-target:v1";

const InlineAssetThumb: React.FC<{ asset: McpOutputAsset }> = ({ asset }) => {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const isTauri =
      typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
    if (!isTauri) {
      setUrl(asset.path);
      return;
    }
    let alive = true;
    let objUrl: string | null = null;
    void readMcpAsset(asset.path)
      .then((bytes) => {
        if (!alive) return;
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        objUrl = URL.createObjectURL(
          new Blob([copy], { type: asset.mimeType || "image/png" })
        );
        setUrl(objUrl);
      })
      .catch(() => {});
    return () => {
      alive = false;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [asset.mimeType, asset.path]);

  if (!url) {
    return (
      <span className="inline-ai-thumb-ph">
        <ImageIcon size={14} weight="duotone" aria-hidden="true" />
      </span>
    );
  }
  return <img src={url} alt={asset.sourceLabel} className="inline-ai-thumb-img" />;
};

export const InlineAiBar: React.FC<InlineAiBarProps> = ({
  open,
  doc,
  activeLayer,
  servers,
  initialScope,
  onToggleOpen,
  onOpenFullStudio,
  onInsertAssetAsLayer,
  onDiscardLayer,
  onOpenAssetAsDocument,
  onLiveProgressChange,
}) => {
  const isTauri =
    typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
  const inputRef = useRef<HTMLInputElement | null>(null);
  const hasSelection = Boolean(doc.selection && !doc.selection.empty);

  const [scope, setScope] = useState<InlineAiScope>(
    hasSelection ? "selection" : "canvas"
  );
  const [prompt, setPrompt] = useState("");
  const [scenarioTargets, setScenarioTargets] = useState<InlineAiTarget[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [selectedKey, setSelectedKey] = useState<string>(() => {
    try {
      return window.localStorage.getItem(LAST_TARGET_KEY) ?? "";
    } catch {
      return "";
    }
  });

  // Active inline job & live preview layer tracking
  const [activeJob, setActiveJob] = useState<McpRunJob | null>(null);
  const [activeAssetIdx, setActiveAssetIdx] = useState<number>(0);
  const [previewLayerId, setPreviewLayerId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [applyingAsset, setApplyingAsset] = useState(false);
  const [startedAtMs, setStartedAtMs] = useState<number | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const autoAppliedJobIdRef = useRef<string | null>(null);
  const demoTimersRef = useRef<number[]>([]);

  const directTargets = useMemo(() => buildDirectInlineTargets(servers), [servers]);
  const allTargets = useMemo(
    () => [...scenarioTargets, ...directTargets],
    [directTargets, scenarioTargets]
  );

  // Sync scope smoothly when opened with an explicit scope or selection changes
  useEffect(() => {
    if (!open) return;
    if (initialScope) {
      setScope(initialScope);
    } else if (hasSelection) {
      setScope("selection");
    } else if (scope === "selection") {
      setScope("canvas");
    }
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [hasSelection, initialScope, open]); // eslint-disable-line react-hooks/exhaustive-deps

  // Silently load models from any connected catalog MCP (like Scenario) when bar opens
  useEffect(() => {
    if (!open) return;
    const catalogServers = servers.filter(
      (s) => s.cachedTools.length > 0 && isCatalogModelServer(s)
    );
    if (catalogServers.length === 0) {
      setScenarioTargets([]);
      return;
    }

    let alive = true;
    setLoadingModels(true);
    void Promise.all(
      catalogServers.map(async (srv) => {
        try {
          const cat = await loadScenarioInlineCatalog(srv, isTauri);
          if (!cat) return [] as InlineAiTarget[];
          return cat.models.map((m) => ({
            key: `scenario:${srv.id}:${m.id}`,
            kind: "scenario-model" as const,
            serverId: srv.id,
            serverName: srv.name,
            label: `${srv.name} · ${m.name}`,
            shortLabel: m.name,
            description: m.description,
            modelId: m.id,
            teamId: cat.teamId,
            projectId: cat.projectId,
            promptOptional: false,
            acceptsImage: true,
          }));
        } catch {
          return [] as InlineAiTarget[];
        }
      })
    )
      .then((nested) => {
        if (!alive) return;
        setScenarioTargets(nested.flat());
      })
      .finally(() => {
        if (alive) setLoadingModels(false);
      });

    return () => {
      alive = false;
    };
  }, [isTauri, open, servers]);

  // Keep selectedKey valid when targets load
  const selectedTarget: InlineAiTarget | null = useMemo(() => {
    if (allTargets.length === 0) return null;
    return allTargets.find((t) => t.key === selectedKey) ?? allTargets[0];
  }, [allTargets, selectedKey]);

  const selectTargetKey = useCallback((k: string) => {
    setSelectedKey(k);
    try {
      window.localStorage.setItem(LAST_TARGET_KEY, k);
    } catch {
      // ignore storage failures
    }
  }, []);

  // Poll the running inline MCP job and auto-apply its first output image live onto the canvas!
  useEffect(() => {
    if (!isTauri || !activeJob || activeJob.state !== "running") return;
    let cancelled = false;
    const timer = window.setInterval(() => {
      void listMcpJobs()
        .then(async (list) => {
          if (cancelled) return;
          const fresh = list.find((j) => j.jobId === activeJob.jobId);
          if (!fresh) return;
          setActiveJob(fresh);
          if (fresh.state === "failed") {
            setInlineError(fresh.error || "Generation failed.");
          } else if (
            fresh.state === "completed" &&
            fresh.assets.length > 0 &&
            autoAppliedJobIdRef.current !== fresh.jobId
          ) {
            autoAppliedJobIdRef.current = fresh.jobId;
            setActiveAssetIdx(0);
            setApplyingAsset(true);
            try {
              const masked = Boolean(fresh.capturedRegion?.maskPath);
              const createdLayerId = await onInsertAssetAsLayer(
                fresh,
                fresh.assets[0],
                masked
              );
              if (!cancelled) {
                setPreviewLayerId(createdLayerId);
              }
            } finally {
              if (!cancelled) {
                setApplyingAsset(false);
              }
            }
          } else if (fresh.state === "completed" && fresh.assets.length === 0) {
            setInlineError(
              fresh.textOutput
                ? fresh.textOutput.slice(0, 180)
                : "Tool finished but returned no image output."
            );
          }
        })
        .catch(() => {});
    }, 550);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeJob, isTauri, onInsertAssetAsLayer]);

  const handleRun = useCallback(async () => {
    if (!selectedTarget) return;
    if (!selectedTarget.promptOptional && !prompt.trim()) {
      setInlineError("Type a short prompt first — e.g. \"warm studio rim light\" or \"red sports car\".");
      inputRef.current?.focus();
      return;
    }
    setInlineError(null);

    if (!isTauri) {
      setInlineError(null);
      demoTimersRef.current.forEach((id) => window.clearTimeout(id));
      demoTimersRef.current = [];
      const demoId = `demo-${Date.now()}`;
      const now = Date.now();
      setStartedAtMs(now);
      setElapsedSec(0);
      setActiveJob({
        jobId: demoId,
        state: "running",
        stage: `Uploading ${scope === "selection" ? "selection" : "canvas"} to ${selectedTarget.serverName}…`,
        stageStep: 1,
        stageTotal: 3,
        serverId: selectedTarget.serverId,
        serverName: selectedTarget.serverName,
        toolName: selectedTarget.shortLabel,
        createdAtMs: now,
        assets: [],
        textOutput: "",
      });
      const t1 = window.setTimeout(() => {
        setActiveJob((cur) =>
          cur && cur.jobId === demoId && cur.state === "running"
            ? {
                ...cur,
                stage: `Generating with ${selectedTarget.label}…`,
                stageStep: 2,
              }
            : cur
        );
      }, 1400);
      const t2 = window.setTimeout(() => {
        setActiveJob((cur) =>
          cur && cur.jobId === demoId && cur.state === "running"
            ? {
                ...cur,
                state: "completed",
                stage: "Done",
                stageStep: 3,
                durationMs: 3200,
                textOutput: `Preview mode: would run "${selectedTarget.label}" (${scope}) with prompt "${prompt.trim() || "(auto)"}".`,
              }
            : cur
        );
      }, 3400);
      demoTimersRef.current = [t1, t2];
      return;
    }

    setSubmitting(true);
    setStartedAtMs(Date.now());
    setElapsedSec(0);
    try {
      // If regenerating over an unkept preview layer, remove the old preview first so stack stays tidy
      if (previewLayerId) {
        const oldId = previewLayerId;
        setPreviewLayerId(null);
        await onDiscardLayer(oldId).catch(() => {});
      }
      const job = await executeInlineAiTarget({
        target: selectedTarget,
        prompt,
        scope,
        documentId: doc.document,
        incarnation: doc.incarnation,
        activeLayerId: activeLayer?.id ?? null,
        hasSelection,
      });
      autoAppliedJobIdRef.current = null;
      setActiveJob(job);
      setActiveAssetIdx(0);
    } catch (err) {
      setInlineError(String(err));
      setStartedAtMs(null);
    } finally {
      setSubmitting(false);
    }
  }, [
    activeLayer?.id,
    doc.document,
    doc.incarnation,
    hasSelection,
    isTauri,
    onDiscardLayer,
    previewLayerId,
    prompt,
    scope,
    selectedTarget,
  ]);

  const handleSwapCandidate = useCallback(
    async (idx: number) => {
      if (!activeJob || !activeJob.assets[idx]) return;
      if (idx === activeAssetIdx && previewLayerId) return;
      setActiveAssetIdx(idx);
      if (previewLayerId) {
        await onDiscardLayer(previewLayerId).catch(() => {});
        setPreviewLayerId(null);
      }
      const masked = Boolean(activeJob.capturedRegion?.maskPath);
      const newLayerId = await onInsertAssetAsLayer(
        activeJob,
        activeJob.assets[idx],
        masked
      );
      setPreviewLayerId(newLayerId);
    },
    [activeAssetIdx, activeJob, onDiscardLayer, onInsertAssetAsLayer, previewLayerId]
  );

  const handleKeep = useCallback(() => {
    setPreviewLayerId(null);
    setActiveJob(null);
    setPrompt("");
  }, []);

  const handleDiscard = useCallback(async () => {
    if (previewLayerId) {
      const id = previewLayerId;
      setPreviewLayerId(null);
      await onDiscardLayer(id).catch(() => {});
    }
    setActiveJob(null);
  }, [onDiscardLayer, previewLayerId]);

  const handleCancelRunning = useCallback(() => {
    demoTimersRef.current.forEach((id) => window.clearTimeout(id));
    demoTimersRef.current = [];
    if (isTauri && activeJob?.jobId) {
      void cancelMcpJob(activeJob.jobId).catch(() => {});
    }
    setActiveJob(null);
    setSubmitting(false);
    setApplyingAsset(false);
    setStartedAtMs(null);
  }, [activeJob?.jobId, isTauri]);

  const isRunning = submitting || applyingAsset || activeJob?.state === "running";
  const hasReadyProviders = servers.some((s) => s.cachedTools.length > 0);

  // Live 1-second elapsed timer while generating so the user ALWAYS sees real motion
  useEffect(() => {
    if (!isRunning) {
      setElapsedSec(0);
      return;
    }
    const base = startedAtMs ?? activeJob?.createdAtMs ?? Date.now();
    const tick = () => setElapsedSec(Math.max(0, Math.floor((Date.now() - base) / 1000)));
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [activeJob?.createdAtMs, isRunning, startedAtMs]);

  const liveStageText = submitting
    ? `Preparing ${scope === "selection" ? "selection" : "canvas"}…`
    : applyingAsset
    ? "Fitting & blending into canvas…"
    : activeJob?.stage || `Generating with ${selectedTarget?.label ?? "AI Studio"}…`;
  const liveStep = submitting ? 1 : applyingAsset ? (activeJob?.stageTotal ?? 3) : (activeJob?.stageStep ?? 1);
  const liveTotal = activeJob?.stageTotal ?? 3;

  // Broadcast live progress to App.tsx for the on-canvas aurora shimmer overlay!
  useEffect(() => {
    if (!onLiveProgressChange) return;
    if (!isRunning) {
      onLiveProgressChange(null);
      return;
    }
    const selBounds =
      scope === "selection" && doc.selection && !doc.selection.empty
        ? {
            x: doc.selection.x,
            y: doc.selection.y,
            width: doc.selection.width,
            height: doc.selection.height,
          }
        : activeJob?.capturedRegion
        ? {
            x: activeJob.capturedRegion.x,
            y: activeJob.capturedRegion.y,
            width: activeJob.capturedRegion.width,
            height: activeJob.capturedRegion.height,
          }
        : { x: 0, y: 0, width: doc.width, height: doc.height };

    onLiveProgressChange({
      jobId: activeJob?.jobId ?? null,
      targetLabel: selectedTarget?.label ?? activeJob?.serverName ?? "AI Studio",
      prompt: prompt.trim(),
      stage: liveStageText,
      step: liveStep,
      total: liveTotal,
      elapsedSec,
      scope,
      bounds: selBounds,
      onCancel: handleCancelRunning,
    });
  }, [
    activeJob?.capturedRegion,
    activeJob?.jobId,
    activeJob?.serverName,
    doc.height,
    doc.selection,
    doc.width,
    elapsedSec,
    handleCancelRunning,
    isRunning,
    liveStageText,
    liveStep,
    liveTotal,
    onLiveProgressChange,
    prompt,
    scope,
    selectedTarget?.label,
  ]);

  useEffect(() => {
    return () => {
      demoTimersRef.current.forEach((id) => window.clearTimeout(id));
      onLiveProgressChange?.(null);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Group dropdown options cleanly by server name (must stay above early return!)
  const groupedTargets = useMemo(() => {
    const map = new Map<string, InlineAiTarget[]>();
    for (const t of allTargets) {
      const arr = map.get(t.serverName) ?? [];
      arr.push(t);
      map.set(t.serverName, arr);
    }
    return Array.from(map.entries());
  }, [allTargets]);

  // Collapsed sleek launcher pill (zero obstruction!)
  if (!open) {
    return (
      <button
        type="button"
        className={`inline-ai-launcher ${isRunning ? "is-running" : ""}`}
        onClick={() => onToggleOpen(true)}
        title="Open Inline AI Generative Bar (⌘⇧G)"
      >
        {isRunning ? (
          <>
            <span className="inline-ai-pulse" aria-hidden="true" />
            <span>Generating…</span>
          </>
        ) : (
          <>
            <Sparkle size={13} weight="duotone" aria-hidden="true" />
            <span>{hasSelection ? "Generative Fill" : "Generate / Edit"}</span>
            <kbd>⇧⌘G</kbd>
          </>
        )}
      </button>
    );
  }

  const placeholderText =
    scope === "selection"
      ? "Describe what to generate or change inside selection… (Enter)"
      : scope === "generate"
      ? "Describe an image to generate onto a new layer… (Enter)"
      : scope === "layer"
      ? `Describe how to edit "${activeLayer?.name ?? "layer"}"… (Enter)`
      : selectedTarget?.promptOptional
      ? "Optional prompt — or press Enter to run on canvas…"
      : "Describe how to edit, relight, or restyle this canvas… (Enter)";

  return (
    <div
      className="inline-ai-dock"
      role="region"
      aria-label="Inline AI Generative Bar"
    >
      {/* Inline Progress Strip */}
      {isRunning && (
        <div className="inline-ai-status-pill is-running" role="status">
          <span className="inline-ai-pulse" aria-hidden="true" />
          <span className="inline-ai-step-tag tabular">
            {liveStep}/{liveTotal}
          </span>
          <span className="truncate">{liveStageText}</span>
          <span className="inline-ai-timer tabular">
            {Math.floor(elapsedSec / 60)}:{String(elapsedSec % 60).padStart(2, "0")}
          </span>
          <button
            type="button"
            className="text-btn inline-ai-cancel-link"
            onClick={handleCancelRunning}
          >
            Cancel
          </button>
        </div>
      )}

      {/* Inline Error Pill */}
      {inlineError && !isRunning && (
        <div className="inline-ai-status-pill is-error" role="alert">
          <WarningCircle size={14} weight="fill" aria-hidden="true" />
          <span style={{ flex: 1 }}>{inlineError}</span>
          <button
            type="button"
            className="icon-btn mini-btn"
            aria-label="Dismiss AI notice"
            onClick={() => setInlineError(null)}
          >
            <X size={11} aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Non-Destructive Live Candidate Strip (auto-applied on canvas!) */}
      {activeJob && activeJob.state === "completed" && activeJob.assets.length > 0 && (
        <div className="inline-ai-result-strip" role="status">
          <div className="inline-ai-thumbs">
            {activeJob.assets.map((asset, i) => (
              <button
                key={asset.path}
                type="button"
                className={`inline-ai-thumb-btn ${
                  i === activeAssetIdx ? "is-active" : ""
                }`}
                onClick={() => void handleSwapCandidate(i)}
                title={`Preview variation ${i + 1} live on canvas`}
              >
                <InlineAssetThumb asset={asset} />
              </button>
            ))}
          </div>
          <div className="inline-ai-result-meta">
            <strong>Applied live as new layer</strong>
            <span>
              {activeJob.capturedRegion?.maskPath
                ? "Masked to your selection · 100% undoable"
                : `${activeJob.serverName} · ${activeJob.toolName}`}
            </span>
          </div>
          <div className="inline-ai-result-actions">
            <button
              type="button"
              className="btn btn-primary btn-xs"
              onClick={handleKeep}
            >
              <Check size={12} weight="bold" style={{ marginRight: 3 }} />
              Keep
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-xs"
              onClick={() => {
                const cur = activeJob.assets[activeAssetIdx];
                if (cur) onOpenAssetAsDocument(cur);
              }}
              title="Open generated result as a separate document"
            >
              <FolderOpen size={12} style={{ marginRight: 3 }} />
              New Doc
            </button>
            <button
              type="button"
              className="icon-btn mini-btn"
              aria-label="Regenerate variation"
              title="Regenerate"
              onClick={() => void handleRun()}
            >
              <ArrowClockwise size={12} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="icon-btn mini-btn"
              aria-label="Discard generated layer"
              title="Discard layer"
              onClick={() => void handleDiscard()}
            >
              <Trash size={12} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {/* Non-image text preview (browser preview / non-image MCP tools) */}
      {activeJob &&
        activeJob.state === "completed" &&
        activeJob.assets.length === 0 &&
        activeJob.textOutput &&
        !inlineError && (
          <div className="inline-ai-status-pill is-info" role="status">
            <Sparkle size={13} weight="fill" aria-hidden="true" />
            <span style={{ flex: 1 }}>{activeJob.textOutput}</span>
            <button
              type="button"
              className="icon-btn mini-btn"
              aria-label="Dismiss AI output"
              onClick={() => setActiveJob(null)}
            >
              <X size={11} aria-hidden="true" />
            </button>
          </div>
        )}

      {/* Main Floating Glass Prompt Bar */}
      <div className={`glass-island inline-ai-bar ${isRunning ? "is-busy" : ""}`}>
        {!hasReadyProviders ? (
          <div className="inline-ai-empty">
            <Sparkle size={15} weight="duotone" style={{ color: "#a78bfa" }} aria-hidden="true" />
            <span>Connect Magnific, Hedra, Scenario, or any MCP to generate &amp; edit directly on canvas.</span>
            <button
              type="button"
              className="btn btn-primary btn-xs"
              onClick={() => onOpenFullStudio()}
            >
              <PlugsConnected size={12} style={{ marginRight: 4 }} />
              Connect AI Studio
            </button>
            <button
              type="button"
              className="icon-btn mini-btn"
              aria-label="Close Inline AI bar"
              onClick={() => onToggleOpen(false)}
            >
              <X size={12} aria-hidden="true" />
            </button>
          </div>
        ) : (
          <>
            {/* Compact Scope Switcher */}
            <div className="segmented-mini inline-ai-scope" role="group" aria-label="AI edit target">
              {hasSelection && (
                <button
                  type="button"
                  className={scope === "selection" ? "is-active" : ""}
                  onClick={() => setScope("selection")}
                  title="Edit inside active selection with feathered mask"
                >
                  Selection
                </button>
              )}
              <button
                type="button"
                className={scope === "canvas" ? "is-active" : ""}
                onClick={() => setScope("canvas")}
                title="Send full canvas to AI tool"
              >
                Canvas
              </button>
              <button
                type="button"
                className={scope === "layer" ? "is-active" : ""}
                disabled={!activeLayer}
                onClick={() => setScope("layer")}
                title="Send active layer with transparency"
              >
                Layer
              </button>
              <button
                type="button"
                className={scope === "generate" ? "is-active" : ""}
                onClick={() => setScope("generate")}
                title="Generate a brand-new image onto a new layer"
              >
                New
              </button>
            </div>

            {/* Inline Prompt Box */}
            <input
              ref={inputRef}
              type="text"
              className="inline-ai-input"
              placeholder={placeholderText}
              value={prompt}
              disabled={isRunning}
              onChange={(e) => {
                if (inlineError) setInlineError(null);
                setPrompt(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void handleRun();
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  onToggleOpen(false);
                }
              }}
            />

            {/* Connected MCP Model / Tool Picker */}
            <select
              aria-label="AI studio model or tool"
              className="select-input inline-ai-select"
              disabled={isRunning || (allTargets.length === 0 && loadingModels)}
              value={selectedTarget?.key ?? ""}
              onChange={(e) => selectTargetKey(e.target.value)}
            >
              {allTargets.length === 0 ? (
                <option value="">
                  {loadingModels ? "Loading models…" : "No image tools"}
                </option>
              ) : (
                groupedTargets.map(([srvName, items]) => (
                  <optgroup key={srvName} label={srvName}>
                    {items.map((t) => (
                      <option key={t.key} value={t.key}>
                        {t.label}
                      </option>
                    ))}
                  </optgroup>
                ))
              )}
            </select>

            {/* Primary Generate / Apply CTA */}
            <button
              type="button"
              className="btn btn-primary btn-xs inline-ai-go"
              disabled={isRunning || !selectedTarget}
              onClick={() => void handleRun()}
            >
              <Sparkle size={12} weight="fill" aria-hidden="true" />
              <span>
                {isRunning
                  ? "Running…"
                  : scope === "generate"
                  ? "Generate"
                  : scope === "selection"
                  ? "Fill"
                  : "Apply"}
              </span>
            </button>

            <button
              type="button"
              className="icon-btn mini-btn"
              aria-label="Open full AI and MCP Studio options"
              title="Open full AI & MCP Studio (all parameters & providers)"
              onClick={() => onOpenFullStudio(selectedTarget?.serverId)}
            >
              <SlidersHorizontal size={13} aria-hidden="true" />
            </button>

            <button
              type="button"
              className="icon-btn mini-btn"
              aria-label="Close Inline AI bar"
              title="Hide bar (Esc)"
              onClick={() => onToggleOpen(false)}
            >
              <X size={12} aria-hidden="true" />
            </button>
          </>
        )}
      </div>
    </div>
  );
};
