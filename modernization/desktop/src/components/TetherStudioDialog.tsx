import React, { useEffect, useRef, useState } from "react";
import { Camera, FolderOpen, Pause, Play, X } from "@phosphor-icons/react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { tetherPollFolder } from "../protocol";

interface TetherStudioDialogProps {
  open: boolean;
  hasActiveDoc: boolean;
  onClose: () => void;
  onIncomingFile: (path: string, mode: "tab" | "layer") => void;
}

export const TetherStudioDialog: React.FC<TetherStudioDialogProps> = ({
  open,
  hasActiveDoc,
  onClose,
  onIncomingFile,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const knownRef = useRef<string[]>([]);

  const [folder, setFolder] = useState("");
  const [importMode, setImportMode] = useState<"tab" | "layer">("tab");
  const [watching, setWatching] = useState(false);
  const [received, setReceived] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) dlg.showModal();
    else if (!open && dlg.open) dlg.close();
  }, [open]);

  useEffect(() => {
    if (!watching || !folder) return;
    const id = window.setInterval(() => {
      void tetherPollFolder(folder, knownRef.current)
        .then((arrived) => {
          if (arrived.length > 0) {
            knownRef.current = [...knownRef.current, ...arrived];
            setReceived((prev) => [...arrived, ...prev].slice(0, 20));
            for (const p of arrived) {
              onIncomingFile(p, importMode);
            }
          }
        })
        .catch((err) => setError(String(err)));
    }, 1500);
    return () => window.clearInterval(id);
  }, [watching, folder, importMode, onIncomingFile]);

  if (!open) return null;

  const pickFolder = async () => {
    const selected = await openDialog({ directory: true, multiple: false });
    if (typeof selected === "string" && selected) {
      setFolder(selected);
      setError(null);
      // Snapshot existing files so only NEW shots arriving after arming trigger auto-import
      const existing = await tetherPollFolder(selected, []).catch(() => []);
      knownRef.current = existing;
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="native-dialog"
      style={{ width: 560, maxWidth: "calc(100vw - 32px)" }}
      aria-labelledby="tether-studio-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="dialog-header">
        <h2 id="tether-studio-title" className="dialog-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Camera size={17} weight="duotone" color="#38bdf8" aria-hidden="true" />
          Tethered Camera &amp; Live Watch Folder
        </h2>
        <button type="button" className="icon-btn" aria-label="Close Tether Watch Folder" onClick={onClose}>
          <X size={15} aria-hidden="true" />
        </button>
      </div>

      <div className="dialog-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ fontSize: 12, color: "var(--ink-secondary)", lineHeight: 1.5 }}>
          Point NeuralChroma at a DSLR tether folder, iPhone Continuity Camera folder, or local ComfyUI output directory. Every newly saved shot opens onto your canvas automatically within 1.5 seconds.
        </div>

        <div style={{ display: "flex", gap: 8 }}>
          <input
            type="text"
            className="text-input"
            style={{ flex: 1 }}
            value={folder}
            onChange={(e) => setFolder(e.target.value)}
            placeholder="Choose watched shoot folder…"
            aria-label="Watched tether folder"
          />
          <button type="button" className="btn-ghost" onClick={() => void pickFolder()}>
            <FolderOpen size={14} aria-hidden="true" /> Browse…
          </button>
        </div>

        <div className="segmented-control" style={{ width: "100%", display: "grid", gridTemplateColumns: "1fr 1fr" }}>
          <button type="button" className={importMode === "tab" ? "is-active" : ""} style={{ justifyContent: "center" }} onClick={() => setImportMode("tab")}>
            Open Each Shot as New Tab
          </button>
          <button
            type="button"
            disabled={!hasActiveDoc}
            className={importMode === "layer" ? "is-active" : ""}
            style={{ justifyContent: "center" }}
            onClick={() => setImportMode("layer")}
          >
            Place Into Active Canvas
          </button>
        </div>

        {error && (
          <div style={{ padding: "8px 10px", borderRadius: 8, background: "rgba(239,68,68,0.14)", color: "#fca5a5", fontSize: 12 }}>
            {error}
          </div>
        )}

        <div className="enhance-card" style={{ gap: 6 }}>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
            <strong>Status: {watching ? "● Live Watching (1.5s poll)" : "Standby"}</strong>
            <span style={{ color: "var(--ink-secondary)" }}>{received.length} shot{received.length === 1 ? "" : "s"} imported</span>
          </div>
          {received.slice(0, 5).map((p) => (
            <div key={p} style={{ fontSize: 11, color: "var(--ink-secondary)" }}>
              • {p.split(/[\\/]/).pop()}
            </div>
          ))}
        </div>
      </div>

      <div className="dialog-footer">
        <button type="button" className="btn-ghost" onClick={onClose}>
          Close (Keep Running)
        </button>
        <button
          type="button"
          className="btn-primary"
          disabled={!folder}
          onClick={() => setWatching((w) => !w)}
        >
          {watching ? <Pause size={13} weight="fill" aria-hidden="true" /> : <Play size={13} weight="fill" aria-hidden="true" />}
          {watching ? "Pause Tether" : "Start Live Tether"}
        </button>
      </div>
    </dialog>
  );
};
