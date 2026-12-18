export type BugReportCategory =
  | "gpu"
  | "ux"
  | "crash"
  | "io"
  | "ai"
  | "idea";

export interface BugCategoryMeta {
  id: BugReportCategory;
  label: string;
  githubOption: string;
  githubLabels: string[];
  placeholder: string;
}

export const BUG_CATEGORIES: readonly BugCategoryMeta[] = [
  {
    id: "gpu",
    label: "GPU / Display Glitch",
    githubOption: "GPU / Display Glitch",
    githubLabels: ["bug", "gpu-rendering"],
    placeholder: "e.g. Canvas flickers or turns black when moving the mouse over panels...",
  },
  {
    id: "ux",
    label: "Tool / UX",
    githubOption: "Tool / UX",
    githubLabels: ["bug", "ux"],
    placeholder: "e.g. Expected Ctrl+Wheel or Shift-select to behave like Photoshop...",
  },
  {
    id: "crash",
    label: "Crash / Freeze",
    githubOption: "Crash / Freeze",
    githubLabels: ["bug", "crash"],
    placeholder: "e.g. App froze or engine disconnected when running...",
  },
  {
    id: "io",
    label: "Import / Export",
    githubOption: "Import / Export",
    githubLabels: ["bug", "file-formats"],
    placeholder: "e.g. Opening a 16-bit PSD or exporting CMYK TIFF produced...",
  },
  {
    id: "ai",
    label: "AI / MCP",
    githubOption: "AI / MCP",
    githubLabels: ["bug", "ai-mcp"],
    placeholder: "e.g. MCP tool connection or Generative Fill failed with...",
  },
  {
    id: "idea",
    label: "Feature Idea",
    githubOption: "Other",
    githubLabels: ["enhancement"],
    placeholder: "Describe the workflow or capability you would love to see in NeuralChroma...",
  },
];

export interface DiagnosticErrorEntry {
  time: string;
  source: string;
  message: string;
}

export interface DiagnosticContext {
  appVersion: string;
  osLabel?: string;
  archLabel?: string;
  reducedGlass: boolean;
  theme: string;
  workerRunning: boolean;
  docSummary?: string | null;
}

export interface BugReportDraft {
  category: BugReportCategory;
  title: string;
  summary: string;
  steps: string;
  includeDiagnostics: boolean;
  diagnosticsMarkdown: string;
}

const MAX_ERROR_BUFFER = 15;
const errorRingBuffer: DiagnosticErrorEntry[] = [];
let cachedGpuRenderer: string | null = null;

/**
 * Strips local usernames, home paths, and token-like secrets before text ever enters
 * the diagnostic log or a bug report URL.
 */
export function sanitizeDiagnosticText(raw: string): string {
  let out = raw.replace(/\r\n/g, "\n").trim();
  // Redact Unix / macOS home paths
  out = out.replace(/\/Users\/[^/\s"'`]+/g, "/Users/<user>");
  out = out.replace(/\/home\/[^/\s"'`]+/g, "/home/<user>");
  // Redact Windows user paths
  out = out.replace(/[A-Za-z]:\\Users\\[^\\\s"'`]+/g, "C:\\Users\\<user>");
  // Redact bearer tokens & API keys
  out = out.replace(/\bBearer\s+[A-Za-z0-9._\-+/=]{8,}/gi, "Bearer <redacted>");
  out = out.replace(/\b(nc_[0-9a-f]{16,}|sk-[A-Za-z0-9_\-]{12,}|AIza[0-9A-Za-z_\-]{20,})\b/g, "<redacted-key>");
  if (out.length > 420) {
    out = `${out.slice(0, 417)}...`;
  }
  return out;
}

export function recordAppDiagnosticError(source: string, message: string): void {
  const clean = sanitizeDiagnosticText(message);
  if (!clean) return;
  const now = new Date();
  const time = now.toTimeString().slice(0, 8);
  const last = errorRingBuffer[errorRingBuffer.length - 1];
  if (last && last.source === source && last.message === clean) {
    last.time = time;
    return;
  }
  errorRingBuffer.push({ time, source, message: clean });
  if (errorRingBuffer.length > MAX_ERROR_BUFFER) {
    errorRingBuffer.splice(0, errorRingBuffer.length - MAX_ERROR_BUFFER);
  }
}

export function getRecentDiagnosticErrors(): DiagnosticErrorEntry[] {
  return errorRingBuffer.slice();
}

export function clearRecentDiagnosticErrors(): void {
  errorRingBuffer.length = 0;
}

export function detectGpuRendererString(): string {
  if (cachedGpuRenderer !== null) return cachedGpuRenderer;
  if (typeof document === "undefined") {
    return "Unavailable (non-browser)";
  }
  try {
    const canvas = document.createElement("canvas");
    const gl =
      (canvas.getContext("webgl2") as WebGL2RenderingContext | null) ||
      (canvas.getContext("webgl") as WebGLRenderingContext | null);
    if (!gl) {
      cachedGpuRenderer = "WebGL unavailable";
      return cachedGpuRenderer;
    }
    const debugExt = gl.getExtension("WEBGL_debug_renderer_info");
    const renderer = debugExt
      ? String(gl.getParameter(debugExt.UNMASKED_RENDERER_WEBGL) || "")
      : String(gl.getParameter(gl.RENDERER) || "");
    const vendor = debugExt
      ? String(gl.getParameter(debugExt.UNMASKED_VENDOR_WEBGL) || "")
      : String(gl.getParameter(gl.VENDOR) || "");
    const lose = gl.getExtension("WEBGL_lose_context");
    lose?.loseContext();
    const combined = renderer && vendor && !renderer.includes(vendor)
      ? `${renderer} (${vendor})`
      : renderer || vendor || "WebGL2";
    cachedGpuRenderer = combined.trim();
    return cachedGpuRenderer;
  } catch {
    cachedGpuRenderer = "WebGL detection unavailable";
    return cachedGpuRenderer;
  }
}

function detectPlatformLabel(osOverride?: string, archOverride?: string): string {
  if (osOverride) {
    return archOverride ? `${osOverride} (${archOverride})` : osOverride;
  }
  if (typeof navigator === "undefined") return "Unknown OS";
  const ua = navigator.userAgent || "";
  if (/Windows NT 10\.0/i.test(ua)) return "Windows 10/11";
  if (/Windows/i.test(ua)) return "Windows";
  if (/Mac OS X/i.test(ua)) return "macOS";
  if (/Linux/i.test(ua)) return "Linux";
  return navigator.platform || "Unknown OS";
}

export function collectSystemDiagnostics(ctx: DiagnosticContext): {
  summaryLine: string;
  markdown: string;
} {
  const platform = detectPlatformLabel(ctx.osLabel, ctx.archLabel);
  const gpu = detectGpuRendererString();
  const vp =
    typeof window !== "undefined"
      ? `${window.innerWidth}×${window.innerHeight} @ ${Number(window.devicePixelRatio || 1).toFixed(2)}x DPR`
      : "N/A";
  const errors = getRecentDiagnosticErrors();

  const lines = [
    `- **App Version:** NeuralChroma v${ctx.appVersion}`,
    `- **OS / Platform:** ${platform}`,
    `- **GPU / WebGL2 Renderer:** ${gpu}`,
    `- **Viewport:** ${vp}`,
    `- **Theme / GPU Safe Mode:** ${ctx.theme} · GPU Safe Mode ${ctx.reducedGlass ? "ON" : "OFF"}`,
    `- **GIMP C Worker:** ${ctx.workerRunning ? "Running" : "Stopped / Reconnecting"}`,
  ];
  if (ctx.docSummary) {
    lines.push(`- **Active Canvas Spec:** ${ctx.docSummary}`);
  }
  if (errors.length > 0) {
    lines.push("", "**Recent Sanitized Errors:**", "```text");
    for (const e of errors.slice(-8)) {
      lines.push(`[${e.time}] (${e.source}) ${e.message}`);
    }
    lines.push("```");
  }

  const shortGpu = gpu.length > 44 ? `${gpu.slice(0, 41)}...` : gpu;
  const summaryLine = `v${ctx.appVersion} · ${platform} · ${shortGpu} · Safe Mode: ${ctx.reducedGlass ? "On" : "Off"}`;
  return {
    summaryLine,
    markdown: lines.join("\n"),
  };
}

export function formatBugReportMarkdown(draft: BugReportDraft): string {
  const meta = BUG_CATEGORIES.find((c) => c.id === draft.category) ?? BUG_CATEGORIES[0];
  const sections: string[] = [];
  sections.push(`### ${draft.title.trim() || "NeuralChroma Report"}`);
  sections.push(`**Category:** ${meta.label}`);
  if (draft.summary.trim()) {
    sections.push("", "#### What happened", draft.summary.trim());
  }
  if (draft.steps.trim()) {
    sections.push("", "#### Steps to reproduce", draft.steps.trim());
  }
  if (draft.includeDiagnostics && draft.diagnosticsMarkdown.trim()) {
    sections.push("", "#### System, GPU & Diagnostics", draft.diagnosticsMarkdown.trim());
  }
  return sections.join("\n");
}

const GITHUB_NEW_ISSUE_BASE = "https://github.com/TheMarco/NeuralChroma/issues/new";
const MAX_GITHUB_URL_LENGTH = 7200;

export function buildGithubIssueUrl(draft: BugReportDraft): {
  url: string;
  truncated: boolean;
} {
  const meta = BUG_CATEGORIES.find((c) => c.id === draft.category) ?? BUG_CATEGORIES[0];
  const isIdea = draft.category === "idea";
  const prefix = isIdea ? "[Idea]: " : "[Bug]: ";
  const cleanTitle = draft.title.trim();
  const fullTitle = cleanTitle
    ? cleanTitle.startsWith("[")
      ? cleanTitle
      : `${prefix}${cleanTitle}`
    : prefix;

  const params = new URLSearchParams();
  params.set("template", isIdea ? "feature_request.yml" : "bug_report.yml");
  params.set("title", fullTitle);
  params.set("labels", meta.githubLabels.join(","));
  if (!isIdea) {
    params.set("category", meta.githubOption);
  }
  if (draft.summary.trim()) {
    params.set("summary", draft.summary.trim());
  }
  if (!isIdea && draft.steps.trim()) {
    params.set("steps", draft.steps.trim());
  }
  const diag = draft.includeDiagnostics ? draft.diagnosticsMarkdown.trim() : "";
  if (diag) {
    params.set("diagnostics", diag);
  }

  let url = `${GITHUB_NEW_ISSUE_BASE}?${params.toString()}`;
  if (url.length <= MAX_GITHUB_URL_LENGTH) {
    return { url, truncated: false };
  }

  // Gracefully trim diagnostics inside the query string while signaling the caller to copy full report
  params.set(
    "diagnostics",
    `${diag.slice(0, 1200)}\n\n*(Full diagnostics copied to clipboard — paste here if truncated)*`
  );
  url = `${GITHUB_NEW_ISSUE_BASE}?${params.toString()}`;
  if (url.length > MAX_GITHUB_URL_LENGTH) {
    params.set("summary", draft.summary.trim().slice(0, 1500));
    url = `${GITHUB_NEW_ISSUE_BASE}?${params.toString()}`;
  }
  return { url, truncated: true };
}
