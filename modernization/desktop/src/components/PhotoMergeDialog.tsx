import React, { useEffect, useRef, useState } from "react";
import { FolderOpen, Images, Sparkle, Trash, X } from "@phosphor-icons/react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { DocumentSnapshot, photoMergeFiles } from "../protocol";

type MergeMode = "hdr-bracket" | "focus-stack" | "panorama";

interface PhotoMergeDialogProps {
  open: boolean;
  onClose: () => void;
  onMergedDocument: (snap: DocumentSnapshot) => void;
}

export const PhotoMergeDialog: React.FC<PhotoMergeDialogProps> = ({
  open,
  onClose,
  onMergedDocument,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [mode, setMode] = useState<MergeMode>("hdr-bracket");
  const [paths, setPaths] = useState<string[]>([]);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) dlg.showModal();
    else if (!open && dlg.open) dlg.close();
  }, [open]);

  if (!open) return null;

  const handlePickPhotos = async () => {
    const res = await openDialog({
      title: "Select 2–7 Photos to Merge",
      multiple: true,
      filters: [{ name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "tif", "tiff", "heic"] }],
    });
    if (Array.isArray(res) && res.length > 0) {
      setPaths((prev) => [...prev, ...res.filter((p) => !prev.includes(p))].slice(0, 7));
      setError(null);
    }
  };

  const handleMerge = async () => {
    if (paths.length < 2) {
      setError("Add at least 2 photos first.");
      return;
    }
    setRunning(true);
    setError(null);
    try {
      const res = await photoMergeFiles({ mode, paths });
      if (res.envelope?.ok && res.envelope.data?.snapshot) {
        onMergedDocument(res.envelope.data.snapshot);
        onClose();
      } else {
        setError("Photo merge completed but failed opening document.");
      }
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
      style={{ width: 640, maxWidth: "calc(100vw - 32px)" }}
      aria-labelledby="photo-merge-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!running) onClose();
      }}
    >
      <div className="dialog-header">
        <h2 id="photo-merge-title" className="dialog-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Images size={17} weight="duotone" color="#34d399" aria-hidden="true" />
          Photo Merge Studio (HDR Bracket, Focus Stack &amp; Panorama)
        </h2>
        <button type="button" className="icon-btn" aria-label="Close Photo Merge Studio" disabled={running} onClick={onClose}>
          <X size={15} aria-hidden="true" />
        </button>
      </div>

      <div className="dialog-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div className="segmented-control" style={{ width: "100%", display: "grid", gridTemplateColumns: "repeat(3, 1fr)" }}>
          <button type="button" className={mode === "hdr-bracket" ? "is-active" : ""} style={{ justifyContent: "center" }} onClick={() => setMode("hdr-bracket")}>
            32-Bit HDR Bracket
          </button>
          <button type="button" className={mode === "focus-stack" ? "is-active" : ""} style={{ justifyContent: "center" }} onClick={() => setMode("focus-stack")}>
            Macro Focus Stack
          </button>
          <button type="button" className={mode === "panorama" ? "is-active" : ""} style={{ justifyContent: "center" }} onClick={() => setMode("panorama")}>
            Auto Panorama Stitch
          </button>
        </div>

        <div style={{ fontSize: 12, color: "var(--ink-secondary)", lineHeight: 1.5 }}>
          {mode === "hdr-bracket"
            ? "Fuses bracketed dark, mid, and bright exposures (-2 / 0 / +2 EV) via pure-Rust Mertens exposure fusion and opens the result directly as a 32-bit Float Linear HDR document."
            : mode === "focus-stack"
            ? "Computes per-pixel Laplacian sharpness energy across macro depth slices and blends the crispest in-focus plane from front to back."
            : "Aligns overlapping horizontal shots via strip cross-correlation and seamlessly cosine-feathers panorama seams."}
        </div>

        <div className="enhance-card" style={{ gap: 8 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <strong style={{ fontSize: 12 }}>Source Photos ({paths.length} / 7)</strong>
            <button type="button" className="btn-ghost" onClick={() => void handlePickPhotos()}>
              <FolderOpen size={13} aria-hidden="true" /> Add Photos…
            </button>
          </div>

          {paths.length === 0 ? (
            <div style={{ padding: 18, textAlign: "center", fontSize: 12, color: "var(--ink-secondary)", borderRadius: 8, border: "1px dashed var(--border-subtle)" }}>
              Click “Add Photos…” to select 2 to 7 images (PNG, JPEG, TIFF, WebP, HEIC).
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 4, maxHeight: 190, overflowY: "auto" }}>
              {paths.map((p, idx) => (
                <div
                  key={p}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    padding: "5px 8px",
                    borderRadius: 6,
                    background: "rgba(255,255,255,0.03)",
                    fontSize: 11.5,
                  }}
                >
                  <span>
                    <strong>#{idx + 1}</strong> · {p.split(/[\\/]/).pop()}
                  </span>
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Remove photo ${idx + 1}`}
                    onClick={() => setPaths((prev) => prev.filter((x) => x !== p))}
                  >
                    <Trash size={12} aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {error && (
          <div style={{ padding: "8px 10px", borderRadius: 8, background: "rgba(239,68,68,0.14)", color: "#fca5a5", fontSize: 12 }}>
            {error}
          </div>
        )}
      </div>

      <div className="dialog-footer">
        <button type="button" className="btn-ghost" disabled={running} onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn-primary" disabled={running || paths.length < 2} onClick={() => void handleMerge()}>
          <Sparkle size={14} weight="fill" aria-hidden="true" />
          {running ? "Merging Photos…" : "Merge into New Document"}
        </button>
      </div>
    </dialog>
  );
};
