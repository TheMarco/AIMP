import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import {
  ArrowClockwise,
  CheckCircle,
  Code,
  FileImage,
  FolderOpen,
  Image as ImageIcon,
  Lightning,
  LinkSimple,
  MagnifyingGlass,
  Play,
  PlugsConnected,
  Plus,
  Sparkle,
  Stack,
  TerminalWindow,
  Trash,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import {
  DocumentSnapshot,
  LayerNode,
  McpCanvasBinding,
  McpCanvasSource,
  McpImageFormat,
  McpOutputAsset,
  McpRunJob,
  McpServerConfig,
  McpToolSpec,
  connectMcpServer,
  deleteMcpServer,
  discardMcpJob,
  importMcpServersJson,
  listMcpJobs,
  readMcpAsset,
  runMcpTool,
  upsertMcpServer,
} from "../protocol";
import { StudioSlider } from "./StudioSlider";

interface McpStudioDialogProps {
  open: boolean;
  doc: DocumentSnapshot | null;
  activeLayer: LayerNode | null;
  servers: McpServerConfig[];
  initialServerId?: string | null;
  initialToolName?: string | null;
  onClose: () => void;
  onServersChanged: (servers: McpServerConfig[]) => void;
  onInsertAssetAsLayer: (job: McpRunJob, asset: McpOutputAsset, masked: boolean) => void;
  onOpenAssetAsDocument: (asset: McpOutputAsset) => void;
  onOpenLocalComfy?: () => void;
}

interface ProviderTemplate {
  id: string;
  name: string;
  providerHint: McpServerConfig["providerHint"];
  tagline: string;
  transport: "http" | "stdio";
  url: string;
  command: string;
  args: string[];
  headerKey?: string;
  headerPrefix?: string;
  envKey?: string;
  placeholderKey: string;
  accent: string;
}

const PROVIDER_TEMPLATES: ProviderTemplate[] = [
  {
    id: "magnific",
    name: "Magnific / Freepik",
    providerHint: "magnific",
    tagline: "4× Creative Upscaler, Relight & Mystic Gen",
    transport: "http",
    url: "https://api.freepik.com/mcp",
    command: "",
    args: [],
    headerKey: "x-freepik-api-key",
    headerPrefix: "",
    placeholderKey: "FPSX...",
    accent: "#f59e0b",
  },
  {
    id: "hedra",
    name: "Hedra Studio",
    providerHint: "hedra",
    tagline: "Character Portraits, Relighting & Motion",
    transport: "stdio",
    url: "",
    command: "npx",
    args: ["-y", "hedra-mcp-server"],
    envKey: "HEDRA_API_KEY",
    placeholderKey: "sk-hedra-...",
    accent: "#ec4899",
  },
  {
    id: "higgsfield",
    name: "Higgsfield",
    providerHint: "higgsfield",
    tagline: "Editorial Photo & Cinematic Motion Studio",
    transport: "http",
    url: "https://mcp.higgsfield.ai/mcp",
    command: "",
    args: [],
    headerKey: "Authorization",
    headerPrefix: "Bearer ",
    placeholderKey: "hf_live_...",
    accent: "#a855f7",
  },
  {
    id: "scenario",
    name: "Scenario",
    providerHint: "scenario",
    tagline: "Custom LoRA Models, Game Art & Inpainting",
    transport: "http",
    url: "https://mcp.scenario.com/mcp",
    command: "",
    args: [],
    headerKey: "Authorization",
    headerPrefix: "Bearer ",
    placeholderKey: "api_...",
    accent: "#3b82f6",
  },
  {
    id: "fal",
    name: "Fal.ai",
    providerHint: "fal",
    tagline: "Flux Pro, Kontext Edit, Recraft & Upscalers",
    transport: "stdio",
    url: "",
    command: "npx",
    args: ["-y", "@fal-ai/mcp-server"],
    envKey: "FAL_KEY",
    placeholderKey: "fal_...",
    accent: "#06b6d4",
  },
  {
    id: "replicate",
    name: "Replicate",
    providerHint: "replicate",
    tagline: "Thousands of Image, Edit & ControlNet Models",
    transport: "http",
    url: "https://mcp.replicate.com/mcp",
    command: "",
    args: [],
    headerKey: "Authorization",
    headerPrefix: "Bearer ",
    placeholderKey: "r8_...",
    accent: "#10b981",
  },
  {
    id: "comfyui-mcp",
    name: "Local Stdio MCP",
    providerHint: "comfyui",
    tagline: "ComfyUI, Local Flux, Python or Custom CLI MCP",
    transport: "stdio",
    url: "",
    command: "uvx",
    args: ["comfyui-mcp-server"],
    envKey: "COMFYUI_URL",
    placeholderKey: "http://127.0.0.1:8188",
    accent: "#64748b",
  },
];

const JSON_PASTE_PLACEHOLDER = `{
  "mcpServers": {
    "magnific": {
      "url": "https://api.freepik.com/mcp",
      "headers": { "x-freepik-api-key": "YOUR_API_KEY" }
    },
    "hedra": {
      "command": "npx",
      "args": ["-y", "hedra-mcp-server"],
      "env": { "HEDRA_API_KEY": "YOUR_API_KEY" }
    }
  }
}`;

interface SchemaPropMeta {
  key: string;
  type: string;
  title: string;
  description: string;
  required: boolean;
  enumValues?: string[];
  minimum?: number;
  maximum?: number;
  defaultValue?: unknown;
  isImageLike: boolean;
  isMaskLike: boolean;
  isPromptLike: boolean;
}

function classifySchemaProperties(schema: Record<string, unknown>): SchemaPropMeta[] {
  const propsObj =
    schema && typeof schema.properties === "object" && schema.properties !== null
      ? (schema.properties as Record<string, Record<string, unknown>>)
      : {};
  const requiredSet = new Set(
    Array.isArray(schema?.required)
      ? (schema.required as unknown[]).filter((x): x is string => typeof x === "string")
      : []
  );

  return Object.entries(propsObj).map(([key, def]) => {
    const rawType = Array.isArray(def.type)
      ? String(def.type.find((t) => t !== "null") ?? "string")
      : String(def.type ?? "string");
    const desc = typeof def.description === "string" ? def.description : "";
    const lower = `${key} ${desc}`.toLowerCase();
    const keyLower = key.toLowerCase();

    const isMaskLike =
      rawType === "string" &&
      (keyLower.includes("mask") || lower.includes("inpaint mask"));
    const isImageLike =
      rawType === "string" &&
      !isMaskLike &&
      (keyLower === "image" ||
        keyLower.includes("image_") ||
        keyLower.includes("_image") ||
        keyLower.includes("imageurl") ||
        keyLower.includes("img") ||
        keyLower.includes("photo") ||
        keyLower.includes("frame") ||
        keyLower.includes("init_") ||
        keyLower.includes("reference") ||
        keyLower.includes("source_file") ||
        lower.includes("base64") ||
        lower.includes("data uri") ||
        lower.includes("input image"));
    const isPromptLike =
      rawType === "string" &&
      !isImageLike &&
      !isMaskLike &&
      (keyLower.includes("prompt") ||
        keyLower.includes("instruction") ||
        keyLower.includes("caption") ||
        keyLower.includes("description") ||
        keyLower.includes("scene"));

    const enumValues = Array.isArray(def.enum)
      ? def.enum.map((v) => String(v))
      : undefined;

    return {
      key,
      type: rawType,
      title:
        typeof def.title === "string" && def.title.trim()
          ? def.title
          : key
              .replace(/[_-]+/g, " ")
              .replace(/\b\w/g, (c) => c.toUpperCase()),
      description: desc,
      required: requiredSet.has(key),
      enumValues,
      minimum: typeof def.minimum === "number" ? def.minimum : undefined,
      maximum: typeof def.maximum === "number" ? def.maximum : undefined,
      defaultValue: def.default,
      isImageLike,
      isMaskLike,
      isPromptLike,
    };
  });
}

const AssetPreviewThumb: React.FC<{ asset: McpOutputAsset }> = ({ asset }) => {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const isTauri =
      typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
    if (!isTauri) {
      return;
    }
    let objUrl: string | null = null;
    void readMcpAsset(asset.path)
      .then((bytes) => {
        const blob = new Blob([bytes.slice().buffer], { type: asset.mimeType || "image/png" });
        objUrl = URL.createObjectURL(blob);
        setUrl(objUrl);
      })
      .catch(() => {});
    return () => {
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [asset.mimeType, asset.path]);

  if (!url) {
    return (
      <div className="mcp-asset-placeholder">
        <FileImage size={24} weight="duotone" aria-hidden="true" />
        <span className="tabular">{Math.max(1, Math.round(asset.bytes / 1024))} KB</span>
      </div>
    );
  }
  return <img src={url} alt={`Generated output ${asset.index + 1}`} className="mcp-asset-img" />;
};

export const McpStudioDialog: React.FC<McpStudioDialogProps> = ({
  open,
  doc,
  activeLayer,
  servers,
  initialServerId,
  initialToolName,
  onClose,
  onServersChanged,
  onInsertAssetAsLayer,
  onOpenAssetAsDocument,
  onOpenLocalComfy,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [tab, setTab] = useState<"run" | "servers" | "jobs">("run");
  const [selectedServerId, setSelectedServerId] = useState<string | null>(null);
  const [selectedToolName, setSelectedToolName] = useState<string | null>(null);
  const [toolFilter, setToolFilter] = useState("");
  const [argValues, setArgValues] = useState<Record<string, unknown>>({});
  const [bindings, setBindings] = useState<Record<string, McpCanvasBinding>>({});
  const [rawJsonMode, setRawJsonMode] = useState(false);
  const [rawArgsDraft, setRawArgsDraft] = useState("{}");

  const [jobs, setJobs] = useState<McpRunJob[]>([]);
  const [connectingId, setConnectingId] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ tone: "info" | "ok" | "error"; text: string } | null>(null);

  // Server editor & JSON paste states
  const [showJsonPaste, setShowJsonPaste] = useState(false);
  const [jsonPasteDraft, setJsonPasteDraft] = useState("");
  const [editingServer, setEditingServer] = useState<McpServerConfig | null>(null);
  const [kvPairsDraft, setKvPairsDraft] = useState("");
  const [argsDraft, setArgsDraft] = useState("");

  const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
  const hasSelection = Boolean(doc?.selection && !doc.selection.empty);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      setStatusMsg(null);
      if (initialServerId) {
        setSelectedServerId(initialServerId);
        setTab("run");
        if (initialToolName) setSelectedToolName(initialToolName);
      } else if (servers.length === 0) {
        setTab("servers");
      } else if (!selectedServerId) {
        setSelectedServerId(servers[0].id);
        setSelectedToolName(servers[0].cachedTools[0]?.name ?? null);
      }
      if (isTauri) {
        void listMcpJobs().then(setJobs).catch(() => {});
      }
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [initialServerId, initialToolName, isTauri, open, selectedServerId, servers]);

  // Poll running MCP jobs while dialog is open
  useEffect(() => {
    if (!open || !isTauri) return;
    const anyRunning = jobs.some((j) => j.state === "running");
    if (!anyRunning) return;
    const id = window.setInterval(() => {
      void listMcpJobs().then(setJobs).catch(() => {});
    }, 650);
    return () => window.clearInterval(id);
  }, [isTauri, jobs, open]);

  const activeServer = useMemo(
    () => servers.find((s) => s.id === selectedServerId) ?? servers[0] ?? null,
    [selectedServerId, servers]
  );

  const activeTool: McpToolSpec | null = useMemo(() => {
    if (!activeServer) return null;
    return (
      activeServer.cachedTools.find((t) => t.name === selectedToolName) ??
      activeServer.cachedTools[0] ??
      null
    );
  }, [activeServer, selectedToolName]);

  const schemaProps = useMemo(
    () => (activeTool ? classifySchemaProperties(activeTool.inputSchema) : []),
    [activeTool]
  );

  // Initialize sensible defaults & smart canvas source bindings whenever selected tool changes
  useEffect(() => {
    if (!activeTool || !activeServer) return;
    const nextArgs: Record<string, unknown> = {};
    const nextBindings: Record<string, McpCanvasBinding> = {};
    const defaultFormat: McpImageFormat =
      activeServer.transport === "stdio" ? "file-path" : "data-uri";

    for (const p of schemaProps) {
      if (p.defaultValue !== undefined) {
        nextArgs[p.key] = p.defaultValue;
      } else if (p.enumValues && p.enumValues.length > 0) {
        nextArgs[p.key] = p.enumValues[0];
      } else if (p.type === "boolean") {
        nextArgs[p.key] = false;
      } else if (p.type === "number" || p.type === "integer") {
        nextArgs[p.key] = p.minimum ?? 1;
      } else {
        nextArgs[p.key] = "";
      }

      if (p.isMaskLike && doc) {
        nextBindings[p.key] = {
          source: hasSelection ? "selection-mask" : "active-layer",
          format: defaultFormat,
        };
      } else if (p.isImageLike && doc) {
        nextBindings[p.key] = {
          source: hasSelection ? "selection-crop" : "full-canvas",
          format: defaultFormat,
        };
      }
    }
    setArgValues(nextArgs);
    setBindings(nextBindings);
    setRawArgsDraft(JSON.stringify(nextArgs, null, 2));
  }, [activeServer, activeTool, doc, hasSelection, schemaProps]);

  const startFromTemplate = useCallback((tpl: ProviderTemplate) => {
    const hdrs: Record<string, string> = {};
    const env: Record<string, string> = {};
    if (tpl.transport === "http" && tpl.headerKey) {
      hdrs[tpl.headerKey] = `${tpl.headerPrefix ?? ""}${tpl.placeholderKey}`;
    }
    if (tpl.transport === "stdio" && tpl.envKey) {
      env[tpl.envKey] = tpl.placeholderKey;
    }
    const cfg: McpServerConfig = {
      id: tpl.id,
      name: tpl.name,
      providerHint: tpl.providerHint,
      transport: tpl.transport,
      enabled: true,
      command: tpl.command,
      args: [...tpl.args],
      env,
      url: tpl.url,
      headers: hdrs,
      timeoutSeconds: 180,
      cachedTools: [],
    };
    setEditingServer(cfg);
    setArgsDraft(cfg.args.join(" "));
    const map = cfg.transport === "http" ? cfg.headers : cfg.env;
    setKvPairsDraft(
      Object.entries(map)
        .map(([k, v]) => `${k}=${v}`)
        .join("\n")
    );
    setShowJsonPaste(false);
  }, []);

  const openEditorForServer = useCallback((srv: McpServerConfig) => {
    setEditingServer({ ...srv });
    setArgsDraft(srv.args.join(" "));
    const map = srv.transport === "http" ? srv.headers : srv.env;
    setKvPairsDraft(
      Object.entries(map)
        .map(([k, v]) => `${k}=${v}`)
        .join("\n")
    );
    setShowJsonPaste(false);
  }, []);

  const handleSaveServer = async (alsoConnect: boolean) => {
    if (!editingServer) return;
    const map: Record<string, string> = {};
    for (const rawLine of kvPairsDraft.split("\n")) {
      const line = rawLine.trim();
      if (!line || !line.includes("=")) continue;
      const idx = line.indexOf("=");
      const k = line.slice(0, idx).trim();
      const v = line.slice(idx + 1).trim();
      if (k) map[k] = v;
    }
    const parsedArgs = argsDraft
      .trim()
      .split(/\s+/)
      .filter((s) => s.length > 0);

    const finalCfg: McpServerConfig = {
      ...editingServer,
      args: editingServer.transport === "stdio" ? parsedArgs : [],
      env: editingServer.transport === "stdio" ? map : {},
      headers: editingServer.transport === "http" ? map : {},
    };

    if (!isTauri) {
      const next = [
        ...servers.filter((s) => s.id !== finalCfg.id),
        finalCfg,
      ];
      onServersChanged(next);
      setSelectedServerId(finalCfg.id);
      setEditingServer(null);
      setStatusMsg({ tone: "ok", text: `Saved ${finalCfg.name} (preview mode)` });
      return;
    }

    try {
      const nextList = await upsertMcpServer(finalCfg);
      onServersChanged(nextList);
      const saved = nextList.find((s) => s.name === finalCfg.name) ?? nextList[nextList.length - 1];
      setEditingServer(null);
      setStatusMsg({ tone: "ok", text: `Saved ${finalCfg.name}` });
      if (saved) {
        setSelectedServerId(saved.id);
        if (alsoConnect) {
          await handleConnect(saved.id);
        }
      }
    } catch (err) {
      setStatusMsg({ tone: "error", text: String(err) });
    }
  };

  const handleConnect = async (serverId: string) => {
    setConnectingId(serverId);
    setStatusMsg({ tone: "info", text: "Connecting & discovering MCP tools…" });
    try {
      if (!isTauri) {
        setStatusMsg({ tone: "ok", text: "Discovered tools (browser preview)" });
        return;
      }
      const res = await connectMcpServer(serverId);
      const next = servers.map((s) => (s.id === res.server.id ? res.server : s));
      onServersChanged(next);
      if (res.ok) {
        setSelectedServerId(res.server.id);
        setSelectedToolName(res.tools[0]?.name ?? null);
        setStatusMsg({
          tone: "ok",
          text: `Connected to ${res.serverInfo} — discovered ${res.tools.length} tool${
            res.tools.length === 1 ? "" : "s"
          }.`,
        });
        setTab("run");
      } else {
        setStatusMsg({
          tone: "error",
          text: res.error || "Connection failed",
        });
      }
    } catch (err) {
      setStatusMsg({ tone: "error", text: String(err) });
    } finally {
      setConnectingId(null);
    }
  };

  const handleImportJson = async () => {
    if (!jsonPasteDraft.trim()) return;
    try {
      if (!isTauri) {
        setStatusMsg({ tone: "ok", text: "JSON validated (run inside AIMP.app to persist & connect)" });
        return;
      }
      const next = await importMcpServersJson(jsonPasteDraft);
      onServersChanged(next);
      setJsonPasteDraft("");
      setShowJsonPaste(false);
      setStatusMsg({
        tone: "ok",
        text: `Imported MCP configuration (${next.length} total server${next.length === 1 ? "" : "s"}). Click Connect to discover tools.`,
      });
    } catch (err) {
      setStatusMsg({ tone: "error", text: String(err) });
    }
  };

  const handleDelete = async (serverId: string) => {
    if (!isTauri) {
      onServersChanged(servers.filter((s) => s.id !== serverId));
      return;
    }
    try {
      const next = await deleteMcpServer(serverId);
      onServersChanged(next);
      if (selectedServerId === serverId) {
        setSelectedServerId(next[0]?.id ?? null);
      }
    } catch (err) {
      setStatusMsg({ tone: "error", text: String(err) });
    }
  };

  const handleRunActiveTool = async () => {
    if (!activeServer || !activeTool) return;
    let payload: Record<string, unknown> = { ...argValues };
    if (rawJsonMode) {
      try {
        payload = JSON.parse(rawArgsDraft) as Record<string, unknown>;
      } catch (err) {
        setStatusMsg({ tone: "error", text: `Invalid JSON arguments: ${String(err)}` });
        return;
      }
    }

    // Filter out empty optional unbound strings
    const cleanArgs: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(payload)) {
      if (bindings[k]) continue;
      if (v === "" && !schemaProps.find((p) => p.key === k)?.required) continue;
      cleanArgs[k] = v;
    }

    setRunning(true);
    setStatusMsg({ tone: "info", text: `Running ${activeServer.name} → ${activeTool.name}…` });
    try {
      if (!isTauri) {
        setStatusMsg({
          tone: "info",
          text: `Ready to invoke ${activeServer.name} → ${activeTool.name} in native AIMP.app.`,
        });
        return;
      }
      const job = await runMcpTool({
        serverId: activeServer.id,
        toolName: activeTool.name,
        arguments: cleanArgs,
        bindings: Object.keys(bindings).length > 0 ? bindings : undefined,
        document: doc?.document ?? null,
        incarnation: doc?.incarnation ?? null,
        activeLayerId: activeLayer?.id ?? null,
      });
      setJobs((prev) => [job, ...prev.filter((j) => j.jobId !== job.jobId)]);
      setStatusMsg({
        tone: "ok",
        text: `Dispatched ${activeTool.name} in background — keep editing while it renders!`,
      });
    } catch (err) {
      setStatusMsg({ tone: "error", text: String(err) });
    } finally {
      setRunning(false);
    }
  };

  const filteredTools = useMemo(() => {
    if (!activeServer) return [];
    const q = toolFilter.trim().toLowerCase();
    if (!q) return activeServer.cachedTools;
    return activeServer.cachedTools.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q)
    );
  }, [activeServer, toolFilter]);

  const runningCount = jobs.filter((j) => j.state === "running").length;

  return (
    <dialog
      ref={dialogRef}
      className="native-dialog mcp-studio-dialog"
      aria-labelledby="mcp-studio-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="mcp-header">
        <div className="mcp-header-left">
          <span className="mcp-header-badge">
            <Sparkle size={15} weight="fill" aria-hidden="true" />
          </span>
          <div>
            <h2 id="mcp-studio-title" className="dialog-title">
              AI &amp; MCP Studio
            </h2>
            <p className="mcp-subtitle">
              Connect Hedra, Magnific, Higgsfield, Scenario, Fal, Replicate, or any stdio / HTTP MCP
            </p>
          </div>
        </div>

        <div className="mcp-header-right">
          <div className="segmented-mini" role="tablist" aria-label="AI Studio views">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "run"}
              className={tab === "run" ? "is-active" : ""}
              onClick={() => setTab("run")}
            >
              Run Tool
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "servers"}
              className={tab === "servers" ? "is-active" : ""}
              onClick={() => setTab("servers")}
            >
              Servers ({servers.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "jobs"}
              className={tab === "jobs" ? "is-active" : ""}
              onClick={() => setTab("jobs")}
            >
              Results ({jobs.length}){runningCount > 0 ? " •" : ""}
            </button>
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label="Close AI & MCP Studio"
            onClick={onClose}
          >
            <X size={15} weight="bold" aria-hidden="true" />
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className={`mcp-status-strip is-${statusMsg.tone}`} role="status">
          {statusMsg.tone === "error" ? (
            <WarningCircle size={14} weight="fill" aria-hidden="true" />
          ) : (
            <CheckCircle size={14} weight="fill" aria-hidden="true" />
          )}
          <span>{statusMsg.text}</span>
          <button
            type="button"
            className="icon-btn mini-btn"
            aria-label="Dismiss status"
            onClick={() => setStatusMsg(null)}
          >
            <X size={11} />
          </button>
        </div>
      )}

      {/* TAB 1: RUN DISCOVERED MCP TOOLS WITH LIVE CANVAS BINDING */}
      {tab === "run" && (
        <div className="mcp-run-layout">
          {/* Left Rail: Connected Servers & Tool List */}
          <aside className="mcp-rail scroller">
            <div className="mcp-rail-head">
              <span>Connected MCPs</span>
              <button
                type="button"
                className="text-btn"
                onClick={() => setTab("servers")}
              >
                + Manage
              </button>
            </div>

            {servers.length === 0 ? (
              <div className="mcp-empty-rail">
                <p>No MCP servers connected yet.</p>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => setTab("servers")}
                >
                  <Plus size={13} weight="bold" style={{ marginRight: 4 }} />
                  Add Hedra / Magnific / Any MCP
                </button>
              </div>
            ) : (
              <>
                <div className="mcp-server-pills">
                  {servers.map((srv) => (
                    <button
                      key={srv.id}
                      type="button"
                      className={`mcp-server-pill ${activeServer?.id === srv.id ? "is-active" : ""}`}
                      onClick={() => {
                        setSelectedServerId(srv.id);
                        setSelectedToolName(srv.cachedTools[0]?.name ?? null);
                      }}
                    >
                      <span
                        className={`mcp-dot ${
                          srv.lastError
                            ? "is-err"
                            : srv.cachedTools.length > 0
                            ? "is-ok"
                            : ""
                        }`}
                      />
                      <span className="truncate">{srv.name}</span>
                      <span className="mcp-count tabular">{srv.cachedTools.length}</span>
                    </button>
                  ))}
                </div>

                {activeServer && (
                  <div className="mcp-tools-section">
                    <div className="mcp-tools-bar">
                      <div className="layer-search-input-wrap" style={{ flex: 1 }}>
                        <MagnifyingGlass size={12} aria-hidden="true" />
                        <input
                          type="text"
                          className="layer-search-input"
                          placeholder="Filter tools…"
                          value={toolFilter}
                          onChange={(e) => setToolFilter(e.target.value)}
                        />
                      </div>
                      <button
                        type="button"
                        className="icon-btn mini-btn"
                        aria-label="Reconnect and refresh tool schemas"
                        title="Reconnect & refresh tool schemas"
                        disabled={connectingId === activeServer.id}
                        onClick={() => void handleConnect(activeServer.id)}
                      >
                        <ArrowClockwise size={13} aria-hidden="true" />
                      </button>
                    </div>

                    {filteredTools.length === 0 ? (
                      <div className="mcp-empty-rail">
                        <p>
                          {activeServer.cachedTools.length === 0
                            ? "No tools discovered yet. Click below to query tools/list."
                            : "No tools match your search."}
                        </p>
                        {activeServer.cachedTools.length === 0 && (
                          <button
                            type="button"
                            className="btn btn-secondary"
                            disabled={connectingId === activeServer.id}
                            onClick={() => void handleConnect(activeServer.id)}
                          >
                            <PlugsConnected size={13} style={{ marginRight: 5 }} />
                            {connectingId === activeServer.id
                              ? "Connecting…"
                              : "Discover Tools"}
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="mcp-tool-list" role="listbox" aria-label="Discovered MCP tools">
                        {filteredTools.map((tl) => (
                          <button
                            key={tl.name}
                            type="button"
                            role="option"
                            aria-selected={activeTool?.name === tl.name}
                            className={`mcp-tool-item ${
                              activeTool?.name === tl.name ? "is-active" : ""
                            }`}
                            onClick={() => setSelectedToolName(tl.name)}
                          >
                            <strong>{tl.title || tl.name}</strong>
                            {tl.description && <span>{tl.description}</span>}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </aside>

          {/* Right Stage: Auto-Generated Dynamic Form + Canvas Source Binders */}
          <div className="mcp-stage scroller">
            {activeServer && activeTool ? (
              <>
                <div className="mcp-tool-header">
                  <div>
                    <div className="mcp-tool-title-row">
                      <h3>{activeTool.title || activeTool.name}</h3>
                      <code className="mcp-tool-code">{activeTool.name}</code>
                    </div>
                    {activeTool.description && (
                      <p className="mcp-tool-desc">{activeTool.description}</p>
                    )}
                  </div>
                  <button
                    type="button"
                    className={`pill-toggle ${rawJsonMode ? "is-active" : ""}`}
                    onClick={() => {
                      if (!rawJsonMode) {
                        setRawArgsDraft(JSON.stringify(argValues, null, 2));
                      }
                      setRawJsonMode((v) => !v);
                    }}
                    title="Edit raw JSON tool arguments"
                  >
                    <Code size={12} aria-hidden="true" />
                    JSON
                  </button>
                </div>

                {rawJsonMode ? (
                  <textarea
                    className="text-area-input mcp-json-editor tabular"
                    rows={10}
                    value={rawArgsDraft}
                    onChange={(e) => setRawArgsDraft(e.target.value)}
                  />
                ) : (
                  <div className="mcp-form-fields">
                    {schemaProps.length === 0 && (
                      <p className="field-hint">
                        This MCP tool takes no parameters. Click Run to execute.
                      </p>
                    )}

                    {schemaProps.map((prop) => {
                      const bound = bindings[prop.key];
                      const val = argValues[prop.key];

                      // 1. Smart Canvas Image / Mask Binder Field
                      if (prop.isImageLike || prop.isMaskLike) {
                        return (
                          <div key={prop.key} className="mcp-field-card is-image-binder">
                            <div className="mcp-field-head">
                              <label className="mcp-field-label">
                                <ImageIcon size={13} weight="fill" aria-hidden="true" />
                                {prop.title}
                                {prop.required && <span className="mcp-req">*</span>}
                              </label>
                              <div className="mcp-bind-format">
                                {bound && (
                                  <select
                                    className="select-input mcp-mini-select"
                                    aria-label={`Encoding format for ${prop.title}`}
                                    value={bound.format}
                                    onChange={(e) =>
                                      setBindings((prev) => ({
                                        ...prev,
                                        [prop.key]: {
                                          ...bound,
                                          format: e.target.value as McpImageFormat,
                                        },
                                      }))
                                    }
                                  >
                                    <option value="data-uri">Data URI (PNG)</option>
                                    <option value="base64">Raw Base64</option>
                                    <option value="file-path">Local File Path</option>
                                  </select>
                                )}
                              </div>
                            </div>

                            <div className="mcp-source-chips" role="group" aria-label={`Canvas source for ${prop.title}`}>
                              {(
                                [
                                  ["full-canvas", "Full Canvas"],
                                  ["active-layer", activeLayer ? `Layer: ${activeLayer.name}` : "Active Layer"],
                                  ["selection-crop", "Selection Crop"],
                                  ["selection-mask", "Selection Mask"],
                                  ["disk-file", "File…"],
                                ] as Array<[McpCanvasSource, string]>
                              ).map(([src, lbl]) => {
                                const disabledSrc =
                                  (src === "full-canvas" && !doc) ||
                                  (src === "active-layer" && !activeLayer) ||
                                  ((src === "selection-crop" || src === "selection-mask") &&
                                    !hasSelection);
                                const isSel = bound?.source === src;
                                return (
                                  <button
                                    key={src}
                                    type="button"
                                    disabled={disabledSrc}
                                    className={`mcp-src-chip ${isSel ? "is-active" : ""}`}
                                    onClick={async () => {
                                      const fmt =
                                        bound?.format ??
                                        (activeServer.transport === "stdio"
                                          ? "file-path"
                                          : "data-uri");
                                      if (src === "disk-file" && isTauri) {
                                        const picked = await openDialog({
                                          multiple: false,
                                          title: `Choose image for ${prop.title}`,
                                          filters: [
                                            {
                                              name: "Images",
                                              extensions: ["png", "jpg", "jpeg", "webp"],
                                            },
                                          ],
                                        });
                                        if (typeof picked === "string") {
                                          setBindings((prev) => ({
                                            ...prev,
                                            [prop.key]: {
                                              source: "disk-file",
                                              format: fmt,
                                              diskPath: picked,
                                            },
                                          }));
                                        }
                                        return;
                                      }
                                      setBindings((prev) => ({
                                        ...prev,
                                        [prop.key]: { source: src, format: fmt },
                                      }));
                                    }}
                                  >
                                    {lbl}
                                  </button>
                                );
                              })}
                              <button
                                type="button"
                                className={`mcp-src-chip ${!bound ? "is-active" : ""}`}
                                onClick={() =>
                                  setBindings((prev) => {
                                    const copy = { ...prev };
                                    delete copy[prop.key];
                                    return copy;
                                  })
                                }
                              >
                                URL / Manual
                              </button>
                            </div>

                            {!bound ? (
                              <input
                                type="text"
                                className="text-input"
                                placeholder="https://… or data:image/png;base64,…"
                                value={String(val ?? "")}
                                onChange={(e) =>
                                  setArgValues((prev) => ({ ...prev, [prop.key]: e.target.value }))
                                }
                              />
                            ) : (
                              <div className="mcp-bound-note">
                                <LinkSimple size={12} aria-hidden="true" />
                                <span>
                                  {bound.source === "disk-file"
                                    ? bound.diskPath || "Select file"
                                    : `Auto-captures ${bound.source.replace("-", " ")} from AIMP as ${bound.format}`}
                                </span>
                              </div>
                            )}
                            {prop.description && (
                              <span className="mcp-field-help">{prop.description}</span>
                            )}
                          </div>
                        );
                      }

                      // 2. Enum Picker
                      if (prop.enumValues && prop.enumValues.length > 0) {
                        return (
                          <div key={prop.key} className="mcp-field-row">
                            <label className="mcp-field-label">
                              {prop.title}
                              {prop.required && <span className="mcp-req">*</span>}
                            </label>
                            {prop.enumValues.length <= 5 ? (
                              <div className="segmented-mini">
                                {prop.enumValues.map((opt) => (
                                  <button
                                    key={opt}
                                    type="button"
                                    className={String(val) === opt ? "is-active" : ""}
                                    onClick={() =>
                                      setArgValues((prev) => ({ ...prev, [prop.key]: opt }))
                                    }
                                  >
                                    {opt}
                                  </button>
                                ))}
                              </div>
                            ) : (
                              <select
                                className="select-input"
                                value={String(val ?? prop.enumValues[0])}
                                onChange={(e) =>
                                  setArgValues((prev) => ({ ...prev, [prop.key]: e.target.value }))
                                }
                              >
                                {prop.enumValues.map((opt) => (
                                  <option key={opt} value={opt}>
                                    {opt}
                                  </option>
                                ))}
                              </select>
                            )}
                            {prop.description && (
                              <span className="mcp-field-help">{prop.description}</span>
                            )}
                          </div>
                        );
                      }

                      // 3. Number / Integer with StudioSlider when bounded
                      if (prop.type === "number" || prop.type === "integer") {
                        const num = Number(val ?? prop.minimum ?? 0);
                        if (prop.minimum !== undefined && prop.maximum !== undefined) {
                          return (
                            <div key={prop.key} className="mcp-field-row">
                              <StudioSlider
                                label={prop.title}
                                min={prop.minimum}
                                max={prop.maximum}
                                step={prop.type === "integer" ? 1 : 0.05}
                                value={Number.isFinite(num) ? num : prop.minimum}
                                onChange={(next) =>
                                  setArgValues((prev) => ({
                                    ...prev,
                                    [prop.key]: prop.type === "integer" ? Math.round(next) : next,
                                  }))
                                }
                              />
                              {prop.description && (
                                <span className="mcp-field-help">{prop.description}</span>
                              )}
                            </div>
                          );
                        }
                        return (
                          <div key={prop.key} className="mcp-field-row">
                            <label className="mcp-field-label">{prop.title}</label>
                            <input
                              type="number"
                              className="text-input tabular"
                              value={Number.isFinite(num) ? num : 0}
                              onChange={(e) =>
                                setArgValues((prev) => ({
                                  ...prev,
                                  [prop.key]: parseFloat(e.target.value) || 0,
                                }))
                              }
                            />
                          </div>
                        );
                      }

                      // 4. Boolean Toggle
                      if (prop.type === "boolean") {
                        return (
                          <div key={prop.key} className="mcp-field-bool">
                            <label className="checkbox-label">
                              <input
                                type="checkbox"
                                checked={Boolean(val)}
                                onChange={(e) =>
                                  setArgValues((prev) => ({ ...prev, [prop.key]: e.target.checked }))
                                }
                              />
                              <span>{prop.title}</span>
                            </label>
                            {prop.description && (
                              <span className="mcp-field-help">{prop.description}</span>
                            )}
                          </div>
                        );
                      }

                      // 5. Prompt Textarea or Text Input
                      return (
                        <div key={prop.key} className="mcp-field-row">
                          <label className="mcp-field-label">
                            {prop.title}
                            {prop.required && <span className="mcp-req">*</span>}
                          </label>
                          {prop.isPromptLike ? (
                            <textarea
                              className="text-area-input"
                              rows={3}
                              placeholder={prop.description || `Enter ${prop.title.toLowerCase()}…`}
                              value={String(val ?? "")}
                              onChange={(e) =>
                                setArgValues((prev) => ({ ...prev, [prop.key]: e.target.value }))
                              }
                            />
                          ) : (
                            <input
                              type="text"
                              className="text-input"
                              placeholder={prop.description || ""}
                              value={String(val ?? "")}
                              onChange={(e) =>
                                setArgValues((prev) => ({ ...prev, [prop.key]: e.target.value }))
                              }
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="mcp-run-footer">
                  <span className="meta-dim">
                    {doc
                      ? `Target doc: ${doc.name} (${doc.width}×${doc.height})`
                      : "No open canvas — results can open as a new document"}
                  </span>
                  <button
                    type="button"
                    className="btn btn-primary mcp-run-btn"
                    disabled={running}
                    onClick={() => void handleRunActiveTool()}
                  >
                    <Play size={13} weight="fill" aria-hidden="true" />
                    {running ? "Dispatching…" : `Run ${activeTool.title || activeTool.name}`}
                  </button>
                </div>

                {/* Inline Recent Outputs for quick 1-click insertion */}
                {jobs.length > 0 && (
                  <div className="mcp-inline-results">
                    <div className="mcp-rail-head">
                      <span>Latest Output</span>
                      <button type="button" className="text-btn" onClick={() => setTab("jobs")}>
                        All Jobs ({jobs.length})
                      </button>
                    </div>
                    {jobs.slice(0, 1).map((job) => (
                      <div key={job.jobId} className="mcp-job-card">
                        <div className="mcp-job-head">
                          <strong>
                            {job.serverName} · {job.toolName}
                          </strong>
                          <span className={`mcp-job-badge is-${job.state}`}>{job.state}</span>
                        </div>
                        {job.error && <p className="mcp-job-error">{job.error}</p>}
                        {job.assets.length > 0 && (
                          <div className="mcp-asset-grid">
                            {job.assets.map((asset) => (
                              <div key={asset.path} className="mcp-asset-card">
                                <AssetPreviewThumb asset={asset} />
                                <div className="mcp-asset-actions">
                                  {doc && (
                                    <button
                                      type="button"
                                      className="btn btn-primary btn-xs"
                                      onClick={() => {
                                        onInsertAssetAsLayer(
                                          job,
                                          asset,
                                          Boolean(job.capturedRegion?.maskPath)
                                        );
                                        onClose();
                                      }}
                                    >
                                      <Stack size={11} style={{ marginRight: 3 }} />
                                      {job.capturedRegion?.maskPath
                                        ? "Insert Masked"
                                        : "Insert Layer"}
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    className="btn btn-secondary btn-xs"
                                    onClick={() => {
                                      onOpenAssetAsDocument(asset);
                                      onClose();
                                    }}
                                  >
                                    <FolderOpen size={11} style={{ marginRight: 3 }} />
                                    New Doc
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                        {job.textOutput && job.assets.length === 0 && (
                          <pre className="diag-pre">{job.textOutput}</pre>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <div className="mcp-empty-stage">
                <Sparkle size={28} weight="duotone" aria-hidden="true" />
                <h3>Plug in any AI Creative MCP</h3>
                <p>
                  Connect <strong>Magnific</strong>, <strong>Hedra</strong>,{" "}
                  <strong>Higgsfield</strong>, <strong>Scenario</strong>,{" "}
                  <strong>Fal.ai</strong>, <strong>Replicate</strong>, or any custom
                  stdio / HTTP MCP server. AIMP discovers its tools automatically and
                  lets you pipe your canvas, active layer, or selection mask right in.
                </p>
                <div className="btn-group">
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => setTab("servers")}
                  >
                    <Lightning size={13} weight="fill" style={{ marginRight: 5 }} />
                    Browse Presets &amp; Connect
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => {
                      setTab("servers");
                      setShowJsonPaste(true);
                    }}
                  >
                    <Code size={13} style={{ marginRight: 5 }} />
                    Paste mcpServers JSON
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: SERVERS, QUICK-ADD PRESETS & PASTE mcpServers JSON */}
      {tab === "servers" && (
        <div className="mcp-servers-pane scroller">
          <div className="mcp-servers-toolbar">
            <div className="btn-group">
              <button
                type="button"
                className={`btn ${showJsonPaste ? "btn-primary" : "btn-secondary"}`}
                onClick={() => {
                  setShowJsonPaste((v) => !v);
                  setEditingServer(null);
                }}
              >
                <Code size={13} style={{ marginRight: 5 }} />
                Paste mcpServers JSON
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() =>
                  startFromTemplate({
                    id: `custom-${Date.now().toString().slice(-4)}`,
                    name: "Custom MCP Server",
                    providerHint: "custom",
                    tagline: "",
                    transport: "http",
                    url: "https://",
                    command: "",
                    args: [],
                    headerKey: "Authorization",
                    headerPrefix: "Bearer ",
                    placeholderKey: "",
                    accent: "#5ea3ff",
                  })
                }
              >
                <Plus size={13} weight="bold" style={{ marginRight: 4 }} />
                Custom Server
              </button>
            </div>
            {onOpenLocalComfy && (
              <button
                type="button"
                className="text-btn"
                onClick={() => {
                  onClose();
                  onOpenLocalComfy();
                }}
              >
                Direct ComfyUI Local Bridge →
              </button>
            )}
          </div>

          {showJsonPaste && (
            <div className="mcp-paste-box">
              <div className="mcp-rail-head">
                <span>Paste standard Claude Desktop / Cursor / Vendor MCP JSON</span>
                <button
                  type="button"
                  className="text-btn"
                  onClick={() => setJsonPasteDraft(JSON_PASTE_PLACEHOLDER)}
                >
                  Insert Example
                </button>
              </div>
              <textarea
                className="text-area-input mcp-json-editor tabular"
                rows={7}
                placeholder={JSON_PASTE_PLACEHOLDER}
                value={jsonPasteDraft}
                onChange={(e) => setJsonPasteDraft(e.target.value)}
              />
              <div className="btn-group" style={{ justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setShowJsonPaste(false)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={!jsonPasteDraft.trim()}
                  onClick={() => void handleImportJson()}
                >
                  Import MCP Servers
                </button>
              </div>
            </div>
          )}

          {editingServer && (
            <div className="mcp-editor-box">
              <div className="mcp-rail-head">
                <strong>Configure {editingServer.name || "MCP Server"}</strong>
                <div className="segmented-mini">
                  <button
                    type="button"
                    className={editingServer.transport === "http" ? "is-active" : ""}
                    onClick={() =>
                      setEditingServer((s) => (s ? { ...s, transport: "http" } : s))
                    }
                  >
                    Streamable HTTP / SSE
                  </button>
                  <button
                    type="button"
                    className={editingServer.transport === "stdio" ? "is-active" : ""}
                    onClick={() =>
                      setEditingServer((s) => (s ? { ...s, transport: "stdio" } : s))
                    }
                  >
                    Local stdio (npx / uvx)
                  </button>
                </div>
              </div>

              <div className="form-grid">
                <label className="field-label">Display Name</label>
                <input
                  type="text"
                  className="text-input"
                  value={editingServer.name}
                  onChange={(e) =>
                    setEditingServer((s) => (s ? { ...s, name: e.target.value } : s))
                  }
                />

                {editingServer.transport === "http" ? (
                  <>
                    <label className="field-label">Endpoint URL</label>
                    <input
                      type="text"
                      className="text-input"
                      placeholder="https://mcp.provider.com/mcp"
                      value={editingServer.url}
                      onChange={(e) =>
                        setEditingServer((s) => (s ? { ...s, url: e.target.value } : s))
                      }
                    />
                    <label className="field-label">HTTP Headers</label>
                    <textarea
                      className="text-area-input tabular"
                      rows={3}
                      placeholder={"Authorization=Bearer YOUR_API_KEY\nx-api-key=YOUR_KEY"}
                      value={kvPairsDraft}
                      onChange={(e) => setKvPairsDraft(e.target.value)}
                    />
                  </>
                ) : (
                  <>
                    <label className="field-label">Command</label>
                    <input
                      type="text"
                      className="text-input tabular"
                      placeholder="npx, uvx, python3, or /path/to/binary"
                      value={editingServer.command}
                      onChange={(e) =>
                        setEditingServer((s) => (s ? { ...s, command: e.target.value } : s))
                      }
                    />
                    <label className="field-label">Arguments</label>
                    <input
                      type="text"
                      className="text-input tabular"
                      placeholder="-y @vendor/mcp-server"
                      value={argsDraft}
                      onChange={(e) => setArgsDraft(e.target.value)}
                    />
                    <label className="field-label">Env Variables</label>
                    <textarea
                      className="text-area-input tabular"
                      rows={3}
                      placeholder={"HEDRA_API_KEY=sk-...\nFAL_KEY=..."}
                      value={kvPairsDraft}
                      onChange={(e) => setKvPairsDraft(e.target.value)}
                    />
                  </>
                )}

                <label className="field-label">Timeout (sec)</label>
                <StudioSlider
                  label="Generation Timeout"
                  min={15}
                  max={360}
                  step={5}
                  unit="s"
                  compact
                  value={editingServer.timeoutSeconds}
                  onChange={(v) =>
                    setEditingServer((s) =>
                      s ? { ...s, timeoutSeconds: Math.round(v) } : s
                    )
                  }
                />
              </div>

              <div className="btn-group" style={{ justifyContent: "flex-end", marginTop: 8 }}>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setEditingServer(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => void handleSaveServer(false)}
                >
                  Save Only
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void handleSaveServer(true)}
                >
                  <PlugsConnected size={13} style={{ marginRight: 5 }} />
                  Save &amp; Discover Tools
                </button>
              </div>
            </div>
          )}

          {/* Configured Servers List */}
          {servers.length > 0 && (
            <div className="mcp-section-block">
              <div className="mcp-rail-head">
                <span>Configured MCP Servers ({servers.length})</span>
              </div>
              <div className="mcp-configured-list">
                {servers.map((srv) => (
                  <div key={srv.id} className="mcp-configured-row">
                    <div className="mcp-configured-meta">
                      <div className="mcp-tool-title-row">
                        <strong>{srv.name}</strong>
                        <span className="mcp-transport-badge">
                          {srv.transport === "stdio" ? (
                            <>
                              <TerminalWindow size={10} /> stdio
                            </>
                          ) : (
                            <>
                              <LinkSimple size={10} /> HTTP
                            </>
                          )}
                        </span>
                        <span className="meta-dim tabular">
                          {srv.cachedTools.length} tool{srv.cachedTools.length === 1 ? "" : "s"}
                        </span>
                      </div>
                      <span className="meta-dim truncate">
                        {srv.transport === "stdio"
                          ? `${srv.command} ${srv.args.join(" ")}`
                          : srv.url}
                      </span>
                      {srv.lastError && (
                        <span className="mcp-err-inline">{srv.lastError}</span>
                      )}
                    </div>
                    <div className="btn-group">
                      <button
                        type="button"
                        className="btn btn-primary btn-xs"
                        disabled={connectingId === srv.id}
                        onClick={() => void handleConnect(srv.id)}
                      >
                        {connectingId === srv.id ? "Connecting…" : "Connect"}
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-xs"
                        onClick={() => openEditorForServer(srv)}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="icon-btn mini-btn"
                        aria-label={`Delete ${srv.name}`}
                        onClick={() => void handleDelete(srv.id)}
                      >
                        <Trash size={12} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Quick-Add Creative Provider Presets */}
          <div className="mcp-section-block">
            <div className="mcp-rail-head">
              <span>Quick-Add Creative AI Providers</span>
              <span className="meta-dim">Pre-configured templates — just add your key or URL</span>
            </div>
            <div className="mcp-preset-grid">
              {PROVIDER_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  className="mcp-preset-card"
                  onClick={() => startFromTemplate(tpl)}
                >
                  <div className="mcp-preset-head">
                    <span
                      className="mcp-preset-dot"
                      style={{ backgroundColor: tpl.accent }}
                    />
                    <strong>{tpl.name}</strong>
                    <span className="mcp-transport-badge">{tpl.transport}</span>
                  </div>
                  <span className="mcp-preset-desc">{tpl.tagline}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: BACKGROUND JOBS & NON-DESTRUCTIVE CANDIDATE GALLERY */}
      {tab === "jobs" && (
        <div className="mcp-jobs-pane scroller">
          {jobs.length === 0 ? (
            <div className="mcp-empty-stage">
              <Stack size={26} weight="duotone" aria-hidden="true" />
              <h3>No generations yet</h3>
              <p>
                Run any tool from a connected MCP server — results appear here so you
                can compare and insert them non-destructively onto a new layer or document.
              </p>
            </div>
          ) : (
            <div className="mcp-jobs-list">
              {jobs.map((job) => (
                <div key={job.jobId} className="mcp-job-card">
                  <div className="mcp-job-head">
                    <div>
                      <strong>
                        {job.serverName} → {job.toolName}
                      </strong>
                      <span className="meta-dim tabular" style={{ marginLeft: 8 }}>
                        {job.durationMs ? `${(job.durationMs / 1000).toFixed(1)}s` : "Running…"}
                      </span>
                    </div>
                    <div className="btn-group">
                      <span className={`mcp-job-badge is-${job.state}`}>{job.state}</span>
                      <button
                        type="button"
                        className="icon-btn mini-btn"
                        aria-label={`Discard job ${job.toolName}`}
                        title="Discard job"
                        onClick={() => {
                          if (isTauri) {
                            void discardMcpJob(job.jobId)
                              .then(() => setJobs((prev) => prev.filter((j) => j.jobId !== job.jobId)))
                              .catch(() => {});
                          } else {
                            setJobs((prev) => prev.filter((j) => j.jobId !== job.jobId));
                          }
                        }}
                      >
                        <Trash size={12} />
                      </button>
                    </div>
                  </div>
                  {job.error && <p className="mcp-job-error">{job.error}</p>}
                  {job.assets.length > 0 && (
                    <div className="mcp-asset-grid">
                      {job.assets.map((asset) => (
                        <div key={asset.path} className="mcp-asset-card">
                          <AssetPreviewThumb asset={asset} />
                          <div className="mcp-asset-actions">
                            {doc && (
                              <button
                                type="button"
                                className="btn btn-primary btn-xs"
                                onClick={() => {
                                  onInsertAssetAsLayer(
                                    job,
                                    asset,
                                    Boolean(job.capturedRegion?.maskPath)
                                  );
                                  onClose();
                                }}
                              >
                                <Stack size={11} style={{ marginRight: 3 }} />
                                {job.capturedRegion?.maskPath
                                  ? "Insert Masked Layer"
                                  : "Insert as Layer"}
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn btn-secondary btn-xs"
                              onClick={() => {
                                onOpenAssetAsDocument(asset);
                                onClose();
                              }}
                            >
                              <FolderOpen size={11} style={{ marginRight: 3 }} />
                              Open as New Doc
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                  {job.textOutput && (
                    <pre className="diag-pre" style={{ marginTop: 6 }}>
                      {job.textOutput}
                    </pre>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </dialog>
  );
};
