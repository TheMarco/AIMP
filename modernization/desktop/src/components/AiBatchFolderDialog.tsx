import React, { useEffect, useRef, useState } from "react";
import { CheckCircle, FolderOpen, Play, Sparkle, WarningCircle, X } from "@phosphor-icons/react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import {
  AiBatchFolderReport,
  PlatformCapabilities,
  SavedAgentSkill,
  agentListSkills,
  aiBatchFolderRun,
} from "../protocol";

const PRESETS = [
  { id: "auto-enhance", label: "ML Auto-Enhance (Tone & White Balance)" },
  { id: "remove-bg", label: "Remove Background (Lift Subject Mask)" },
  { id: "super-res-2x", label: "2× Super-Resolution Upscale" },
  { id: "enhance-and-upscale", label: "Auto-Enhance + 2× Upscale Pipeline" },
  { id: "convert-only", label: "Batch Format / CMYK Prepress Convert Only" },
];

interface AiBatchFolderDialogProps {
  open: boolean;
  caps: PlatformCapabilities | null;
  onClose: () => void;
}

export const AiBatchFolderDialog: React.FC<AiBatchFolderDialogProps> = ({
  open,
  caps,
  onClose,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [inputDir, setInputDir] = useState("");
  const [outputDir, setOutputDir] = useState("");
  const [mode, setMode] = useState<"preset" | "skill">("preset");
  const [preset, setPreset] = useState("auto-enhance");
  const [skills, setSkills] = useState<SavedAgentSkill[]>([]);
  const [skillId, setSkillId] = useState("");
  const [outputFormat, setOutputFormat] = useState<"png" | "jpeg" | "webp" | "cmyk-tiff">("png");
  const [quality, setQuality] = useState(92);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<AiBatchFolderReport | null>(null);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open) {
      if (!dlg.open) dlg.showModal();
      void agentListSkills()
        .then((list) => {
          setSkills(list);
          if (list.length > 0 && !skillId) setSkillId(list[0].id);
        })
        .catch(() => setSkills([]));
    } else if (dlg.open) {
      dlg.close();
    }
  }, [open]);

  if (!open) return null;

  const pickDir = async (setter: (p: string) => void) => {
    const selected = await openDialog({ directory: true, multiple: false });
    if (typeof selected === "string" && selected) setter(selected);
  };

  const handleRun = async () => {
    if (!inputDir || !outputDir) {
      setError("Pick both an input folder and an output folder first.");
      return;
    }
    setError(null);
    setReport(null);
    setRunning(true);
    try {
      const res = await aiBatchFolderRun({
        inputDir,
        outputDir,
        preset: mode === "preset" ? preset : "convert-only",
        skillId: mode === "skill" ? skillId : null,
        outputFormat,
        quality,
      });
      setReport(res);
    } catch (err) {
      setError(String(err));
    } finally {
      setRunning(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="native-dialog"
      style={{ width: 680, maxWidth: "calc(100vw - 32px)" }}
      aria-labelledby="ai-batch-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!running) onClose();
      }}
    >
      <div className="dialog-header">
        <h2 id="ai-batch-title" className="dialog-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Sparkle size={17} weight="duotone" aria-hidden="true" />
          AI Batch Folder Studio
        </h2>
        <button type="button" className="icon-btn" aria-label="Close AI Batch Folder Studio" disabled={running} onClick={onClose}>
          <X size={15} aria-hidden="true" />
        </button>
      </div>

      <div className="dialog-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ fontSize: 12, color: "var(--ink-secondary)" }}>
          Process up to 200 images (PNG, JPEG, WebP, TIFF, PSD, HEIC, XCF) using{" "}
          <strong>{caps?.engineLabel ?? "Local Neural / Native Rust"}</strong> or any saved NeuralChroma Macro Skill.
        </div>

        <div className="enhance-card" style={{ gap: 10 }}>
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <input
              type="text"
              className="text-input"
              style={{ flex: 1 }}
              value={inputDir}
              onChange={(e) => setInputDir(e.target.value)}
              placeholder="Input image folder…"
              aria-label="Input image folder"
            />
            <button type="button" className="btn-ghost" onClick={() => void pickDir(setInputDir)}>
              <FolderOpen size={14} aria-hidden="true" /> Browse…
            </button>
          </div>

          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <input
              type="text"
              className="text-input"
              style={{ flex: 1 }}
              value={outputDir}
              onChange={(e) => setOutputDir(e.target.value)}
              placeholder="Output destination folder…"
              aria-label="Output destination folder"
            />
            <button type="button" className="btn-ghost" onClick={() => void pickDir(setOutputDir)}>
              <FolderOpen size={14} aria-hidden="true" /> Browse…
            </button>
          </div>
        </div>

        <div className="segmented-control" style={{ maxWidth: 380 }}>
          <button type="button" className={mode === "preset" ? "active" : ""} onClick={() => setMode("preset")}>
            Built-in AI Preset
          </button>
          <button type="button" className={mode === "skill" ? "active" : ""} onClick={() => setMode("skill")}>
            Saved Macro Skill ({skills.length})
          </button>
        </div>

        {mode === "preset" ? (
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
            <span>Batch Operation</span>
            <select className="text-input" value={preset} onChange={(e) => setPreset(e.target.value)}>
              {PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
            <span>Recorded NeuralChroma Macro Skill</span>
            {skills.length === 0 ? (
              <div style={{ fontSize: 12, color: "var(--ink-secondary)", padding: 8, borderRadius: 6, border: "1px solid var(--border)" }}>
                No Macro Skills saved yet. Record one in Agent Hub → Macro Skills, or switch back to a Built-in AI Preset.
              </div>
            ) : (
              <select className="text-input" value={skillId} onChange={(e) => setSkillId(e.target.value)}>
                {skills.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.steps.length} steps)
                  </option>
                ))}
              </select>
            )}
          </label>
        )}

        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
            <span>Output Format</span>
            <select
              className="text-input"
              value={outputFormat}
              onChange={(e) => setOutputFormat(e.target.value as typeof outputFormat)}
            >
              <option value="png">PNG (Lossless + Alpha)</option>
              <option value="webp">WebP (Modern Web)</option>
              <option value="jpeg">JPEG (Compact Photo)</option>
              <option value="cmyk-tiff">CMYK 4-Channel TIFF (Print Press)</option>
            </select>
          </label>

          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span>Quality</span>
              <strong>{quality}%</strong>
            </div>
            <input type="range" min={50} max={100} step={2} value={quality} onChange={(e) => setQuality(Number(e.target.value))} />
          </label>
        </div>

        {error && (
          <div style={{ padding: "8px 10px", borderRadius: 8, background: "rgba(239,68,68,0.14)", color: "#fca5a5", fontSize: 12 }}>
            {error}
          </div>
        )}

        {report && (
          <div className="enhance-card" style={{ maxHeight: 200, overflowY: "auto", gap: 6 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, fontWeight: 700 }}>
              <span>
                Completed: {report.succeeded} / {report.total} succeeded{report.failed > 0 ? ` (${report.failed} failed)` : ""}
              </span>
              <span style={{ color: "var(--ink-secondary)", fontWeight: 500 }}>{report.engine}</span>
            </div>
            {report.items.map((it) => (
              <div
                key={it.file}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  fontSize: 11,
                  padding: "4px 6px",
                  borderRadius: 6,
                  background: "rgba(255,255,255,0.025)",
                }}
              >
                <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  {it.status === "ok" ? (
                    <CheckCircle size={13} color="#4ade80" aria-hidden="true" />
                  ) : (
                    <WarningCircle size={13} color="#f87171" aria-hidden="true" />
                  )}
                  <strong>{it.file}</strong>
                </span>
                <span style={{ color: "var(--ink-secondary)" }}>{it.detail}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="dialog-footer">
        <button type="button" className="btn-ghost" disabled={running} onClick={onClose}>
          Close
        </button>
        <button
          type="button"
          className="btn-primary"
          disabled={running || !inputDir || !outputDir || (mode === "skill" && !skillId)}
          onClick={() => void handleRun()}
        >
          <Play size={13} weight="fill" aria-hidden="true" />
          {running ? "Processing Folder…" : "Run AI Batch"}
        </button>
      </div>
    </dialog>
  );
};
