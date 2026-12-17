import React, { useEffect, useRef, useState } from "react";
import { Smiley, Sparkle, X } from "@phosphor-icons/react";
import { PlatformCapabilities } from "../protocol";

interface PortraitRetouchDialogProps {
  open: boolean;
  busy: boolean;
  caps: PlatformCapabilities | null;
  onClose: () => void;
  onApply: (opts: { skinSmooth: number; eyeBrighten: number; lipVibrance: number }) => Promise<void>;
}

export const PortraitRetouchDialog: React.FC<PortraitRetouchDialogProps> = ({
  open,
  busy,
  caps,
  onClose,
  onApply,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [skinSmooth, setSkinSmooth] = useState(0.55);
  const [eyeBrighten, setEyeBrighten] = useState(0.45);
  const [lipVibrance, setLipVibrance] = useState(0.3);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) dlg.showModal();
    else if (!open && dlg.open) dlg.close();
  }, [open]);

  if (!open) return null;

  return (
    <dialog
      ref={dialogRef}
      className="native-dialog"
      style={{ width: 460, maxWidth: "calc(100vw - 32px)" }}
      aria-labelledby="portrait-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="dialog-header">
        <h2 id="portrait-title" className="dialog-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Smiley size={17} weight="duotone" aria-hidden="true" />
          Smart Portrait &amp; Face Landmarks Studio
        </h2>
        <button type="button" className="icon-btn" aria-label="Close Portrait Retouch Studio" onClick={onClose}>
          <X size={15} aria-hidden="true" />
        </button>
      </div>

      <div className="dialog-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <div style={{ fontSize: 12, color: "var(--ink-secondary)" }}>
          Engine: <strong>{caps?.engineLabel ?? "Local Neural / Native Rust"}</strong> — automatically detects faces, eyes, and lips to apply edge-preserving skin smoothing while keeping eyes and eyelashes razor-sharp on a separate non-destructive layer.
        </div>
        <div className="enhance-card" style={{ gap: 10 }}>
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span>Skin Bilateral Smoothing</span>
              <strong>{Math.round(skinSmooth * 100)}%</strong>
            </div>
            <input type="range" min={0} max={1} step={0.05} value={skinSmooth} onChange={(e) => setSkinSmooth(Number(e.target.value))} />
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span>Eye Catchlight &amp; Brighten</span>
              <strong>{Math.round(eyeBrighten * 100)}%</strong>
            </div>
            <input type="range" min={0} max={1} step={0.05} value={eyeBrighten} onChange={(e) => setEyeBrighten(Number(e.target.value))} />
          </label>
          <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              <span>Natural Lip Vibrance</span>
              <strong>{Math.round(lipVibrance * 100)}%</strong>
            </div>
            <input type="range" min={0} max={1} step={0.05} value={lipVibrance} onChange={(e) => setLipVibrance(Number(e.target.value))} />
          </label>
        </div>
      </div>

      <div className="dialog-footer">
        <button type="button" className="btn btn-secondary" onClick={onClose}>Cancel</button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy}
          onClick={async () => {
            await onApply({ skinSmooth, eyeBrighten, lipVibrance });
            onClose();
          }}
        >
          <Sparkle size={14} weight="fill" aria-hidden="true" /> Create Non-Destructive Retouch Layer
        </button>
      </div>
    </dialog>
  );
};
