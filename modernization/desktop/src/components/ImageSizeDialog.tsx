import React, { useEffect, useRef, useState } from "react";
import { Link, LinkBreak, X } from "@phosphor-icons/react";
import { DocumentSnapshot } from "../protocol";

export type ScaleInterpolation = "nohalo" | "lohalo" | "cubic" | "linear" | "none";

interface ImageSizeDialogProps {
  open: boolean;
  doc: DocumentSnapshot | null;
  busy: boolean;
  onClose: () => void;
  onApply: (width: number, height: number, interpolation: ScaleInterpolation) => Promise<void>;
}

type SizeUnit = "px" | "percent" | "in" | "cm";

export const ImageSizeDialog: React.FC<ImageSizeDialogProps> = ({
  open,
  doc,
  busy,
  onClose,
  onApply,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [unit, setUnit] = useState<SizeUnit>("px");
  const [widthPx, setWidthPx] = useState(1920);
  const [heightPx, setHeightPx] = useState(1080);
  const [widthDraft, setWidthDraft] = useState("1920");
  const [heightDraft, setHeightDraft] = useState("1080");
  const [lockAspect, setLockAspect] = useState(true);
  const [interpolation, setInterpolation] = useState<ScaleInterpolation>("nohalo");

  useEffect(() => {
    if (open && doc) {
      setWidthPx(doc.width);
      setHeightPx(doc.height);
      setWidthDraft(String(doc.width));
      setHeightDraft(String(doc.height));
      setUnit("px");
      setLockAspect(true);
    }
  }, [doc, open]);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) dlg.showModal();
    else if (!open && dlg.open) dlg.close();
  }, [open]);

  if (!open || !doc) return null;

  const dpi = Math.max(1, doc.resolutionX || 300);
  const aspect = doc.width / Math.max(1, doc.height);

  const toDisplayForUnit = (px: number, refPx: number, u: SizeUnit): string => {
    if (u === "px") return String(Math.round(px));
    if (u === "percent") return ((px / Math.max(1, refPx)) * 100).toFixed(1);
    if (u === "in") return (px / dpi).toFixed(2);
    return ((px / dpi) * 2.54).toFixed(2);
  };

  const fromDisplay = (val: number, refPx: number): number => {
    if (!Number.isFinite(val) || val <= 0) return 1;
    if (unit === "px") return Math.round(val);
    if (unit === "percent") return Math.round((val / 100) * refPx);
    if (unit === "in") return Math.round(val * dpi);
    return Math.round((val / 2.54) * dpi);
  };

  const handleWidthInput = (raw: string) => {
    setWidthDraft(raw);
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return;
    const nextW = Math.max(1, Math.min(32768, fromDisplay(n, doc.width)));
    setWidthPx(nextW);
    if (lockAspect) {
      const nextH = Math.max(1, Math.min(32768, Math.round(nextW / aspect)));
      setHeightPx(nextH);
      setHeightDraft(toDisplayForUnit(nextH, doc.height, unit));
    }
  };

  const handleHeightInput = (raw: string) => {
    setHeightDraft(raw);
    const n = Number(raw);
    if (!Number.isFinite(n) || n <= 0) return;
    const nextH = Math.max(1, Math.min(32768, fromDisplay(n, doc.height)));
    setHeightPx(nextH);
    if (lockAspect) {
      const nextW = Math.max(1, Math.min(32768, Math.round(nextH * aspect)));
      setWidthPx(nextW);
      setWidthDraft(toDisplayForUnit(nextW, doc.width, unit));
    }
  };

  const handleUnitChange = (nextUnit: SizeUnit) => {
    setUnit(nextUnit);
    setWidthDraft(toDisplayForUnit(widthPx, doc.width, nextUnit));
    setHeightDraft(toDisplayForUnit(heightPx, doc.height, nextUnit));
  };

  const applyScalePct = (pct: number) => {
    const nw = Math.max(1, Math.min(32768, Math.round((doc.width * pct) / 100)));
    const nh = Math.max(1, Math.min(32768, Math.round((doc.height * pct) / 100)));
    setWidthPx(nw);
    setHeightPx(nh);
    setWidthDraft(toDisplayForUnit(nw, doc.width, unit));
    setHeightDraft(toDisplayForUnit(nh, doc.height, unit));
  };

  const applyLongEdge = (longEdge: number) => {
    let nw: number;
    let nh: number;
    if (doc.width >= doc.height) {
      nw = longEdge;
      nh = Math.max(1, Math.round(longEdge / aspect));
    } else {
      nh = longEdge;
      nw = Math.max(1, Math.round(longEdge * aspect));
    }
    setWidthPx(nw);
    setHeightPx(nh);
    setWidthDraft(toDisplayForUnit(nw, doc.width, unit));
    setHeightDraft(toDisplayForUnit(nh, doc.height, unit));
  };

  const origMb = ((doc.width * doc.height * 4) / (1024 * 1024)).toFixed(1);
  const nextMb = ((widthPx * heightPx * 4) / (1024 * 1024)).toFixed(1);
  const unchanged = widthPx === doc.width && heightPx === doc.height;

  return (
    <dialog
      ref={dialogRef}
      className="modal-dialog"
      style={{ width: 440 }}
      aria-labelledby="image-size-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (busy || unchanged) return;
          void onApply(widthPx, heightPx, interpolation).then(onClose);
        }}
      >
      <div className="modal-header">
        <h3 id="image-size-title">Image Size</h3>
        <button type="button" className="icon-btn" aria-label="Close Image Size dialog" onClick={onClose}>
          <X size={15} aria-hidden="true" />
        </button>
      </div>

      <div className="modal-body" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            padding: "8px 11px",
            borderRadius: 9,
            background: "var(--surface-well)",
            border: "1px solid var(--border-subtle)",
            fontSize: 12,
          }}
        >
          <span style={{ color: "var(--ink-secondary)" }}>Image Memory (RGBA)</span>
          <strong className="tabular">
            {origMb} MB → {nextMb} MB ({widthPx} × {heightPx} px)
          </strong>
        </div>

        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button type="button" className="pill-toggle" onClick={() => applyScalePct(50)}>
            50%
          </button>
          <button type="button" className="pill-toggle" onClick={() => applyScalePct(200)}>
            200%
          </button>
          <button type="button" className="pill-toggle" onClick={() => applyLongEdge(1080)}>
            1080px Web
          </button>
          <button type="button" className="pill-toggle" onClick={() => applyLongEdge(1920)}>
            1920px HD
          </button>
          <button type="button" className="pill-toggle" onClick={() => applyLongEdge(3840)}>
            3840px 4K
          </button>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "1fr auto 1fr auto", gap: 8, alignItems: "end" }}>
          <label className="field-label" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <span>Width</span>
            <input
              type="number"
              className="text-input tabular"
              min={unit === "px" ? 1 : 0.01}
              step={unit === "px" ? 1 : "any"}
              value={widthDraft}
              onChange={(e) => handleWidthInput(e.target.value)}
              onBlur={() => setWidthDraft(toDisplayForUnit(widthPx, doc.width, unit))}
            />
          </label>
          <button
            type="button"
            className={`icon-btn ${lockAspect ? "is-active" : ""}`}
            aria-label={lockAspect ? "Unlock aspect ratio" : "Lock aspect ratio"}
            title={lockAspect ? "Aspect ratio locked" : "Aspect ratio unlocked"}
            style={{ marginBottom: 2 }}
            onClick={() => setLockAspect((v) => !v)}
          >
            {lockAspect ? <Link size={15} aria-hidden="true" /> : <LinkBreak size={15} aria-hidden="true" />}
          </button>
          <label className="field-label" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <span>Height</span>
            <input
              type="number"
              className="text-input tabular"
              min={unit === "px" ? 1 : 0.01}
              step={unit === "px" ? 1 : "any"}
              value={heightDraft}
              onChange={(e) => handleHeightInput(e.target.value)}
              onBlur={() => setHeightDraft(toDisplayForUnit(heightPx, doc.height, unit))}
            />
          </label>
          <label className="field-label" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <span>Unit</span>
            <select
              className="select-input"
              aria-label="Image size unit"
              value={unit}
              onChange={(e) => handleUnitChange(e.target.value as SizeUnit)}
            >
              <option value="px">px</option>
              <option value="percent">%</option>
              <option value="in">in</option>
              <option value="cm">cm</option>
            </select>
          </label>
        </div>

        <label className="field-label" style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <span>Resample Algorithm</span>
          <select
            className="select-input"
            value={interpolation}
            onChange={(e) => setInterpolation(e.target.value as ScaleInterpolation)}
          >
            <option value="nohalo">NoHalo (Best for Photos &amp; Downscaling)</option>
            <option value="lohalo">LoHalo (Sharp Detail Preservation)</option>
            <option value="cubic">Bicubic (Smooth Gradients)</option>
            <option value="linear">Bilinear (Fast)</option>
            <option value="none">Nearest Neighbor (Hard Pixel Art Edges)</option>
          </select>
        </label>
      </div>

      <div className="modal-footer">
        <button type="button" className="btn btn-secondary" onClick={onClose}>
          Cancel
        </button>
        <button
          type="submit"
          className="btn btn-primary"
          disabled={busy || unchanged}
        >
          {busy ? "Resampling…" : "Resize Image"}
        </button>
      </div>
      </form>
    </dialog>
  );
};
