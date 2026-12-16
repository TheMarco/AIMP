import React, { useEffect, useRef, useState } from "react";
import { DocumentSnapshot } from "../protocol";
import { StudioSlider } from "./StudioSlider";

export interface ExportRequest {
  format: "png" | "jpeg" | "webp" | "tiff";
  quality: number;
  matteHex: string;
  bitDepth: 8 | 16;
}

interface ExportDialogProps {
  open: boolean;
  doc: DocumentSnapshot;
  onClose: () => void;
  onExport: (req: ExportRequest) => void;
}

export const ExportDialog: React.FC<ExportDialogProps> = ({
  open,
  doc,
  onClose,
  onExport,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [format, setFormat] = useState<"png" | "jpeg" | "webp" | "tiff">("png");
  const [quality, setQuality] = useState(90);
  const [matteHex, setMatteHex] = useState("#ffffff");
  const [bitDepth, setBitDepth] = useState<8 | 16>(8);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setBitDepth(doc.precision.startsWith("u16") ? 16 : 8);
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [doc.precision, open]);

  const resX = doc.resolutionX ?? 300;
  const resY = doc.resolutionY ?? 300;
  const inchesW = (doc.width / resX).toFixed(2);
  const inchesH = (doc.height / resY).toFixed(2);

  return (
    <dialog
      ref={dialogRef}
      className="native-dialog"
      aria-labelledby="export-dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onExport({ format, quality, matteHex, bitDepth });
          onClose();
        }}
      >
        <div className="dialog-header">
          <h2 id="export-dialog-title" className="dialog-title">
            Export Image — {doc.name}
          </h2>
        </div>

        <div className="dialog-body new-doc-body">
          <div className="form-grid">
            <label htmlFor="exp-format" className="field-label">
              Format
            </label>
            <select
              id="exp-format"
              className="select-input"
              value={format}
              onChange={(e) =>
                setFormat(e.target.value as "png" | "jpeg" | "webp" | "tiff")
              }
            >
              <option value="png">PNG (Lossless · Transparent Alpha)</option>
              <option value="tiff">TIFF (8/16-bit Lossless · Print / Photo)</option>
              <option value="jpeg">JPEG (Lossy · Matte Flattened)</option>
              <option value="webp">WebP (Alpha Supported)</option>
            </select>

            {(format === "png" || format === "tiff") && (
              <>
                <label htmlFor="exp-bitdepth" className="field-label">
                  Bit depth
                </label>
                <select
                  id="exp-bitdepth"
                  className="select-input"
                  value={bitDepth}
                  onChange={(e) =>
                    setBitDepth(parseInt(e.target.value, 10) as 8 | 16)
                  }
                >
                  <option value={8}>8-bit RGBA</option>
                  <option value={16}>16-bit RGBA (High Precision)</option>
                </select>
              </>
            )}

            {(format === "jpeg" || format === "webp") && (
              <>
                <span className="field-label">Quality</span>
                <StudioSlider
                  id="exp-quality"
                  label="Compression Quality"
                  min={10}
                  max={100}
                  step={1}
                  defaultValue={90}
                  unit="%"
                  compact
                  value={quality}
                  onChange={(v) => setQuality(Math.round(v))}
                />
              </>
            )}

            {format === "jpeg" && (
              <>
                <label htmlFor="exp-matte" className="field-label">
                  Matte color
                </label>
                <label className="checkbox-label">
                  <input
                    id="exp-matte"
                    type="color"
                    className="color-well"
                    value={matteHex}
                    onChange={(e) => setMatteHex(e.target.value)}
                  />
                  <span className="tabular">
                    {matteHex.toUpperCase()} (transparency flattens to matte)
                  </span>
                </label>
              </>
            )}
          </div>

          <div className="resolved-note tabular">
            <div>
              <strong>Output:</strong> {doc.width.toLocaleString()} ×{" "}
              {doc.height.toLocaleString()} px · {inchesW} × {inchesH} in @{" "}
              {Math.round(resX)} ppi
            </div>
            <div>
              <strong>Color &amp; Alpha:</strong>{" "}
              {doc.colorProfile?.name ?? "sRGB"} → sRGB ·{" "}
              {format === "jpeg"
                ? "Opaque (matted)"
                : "Transparent alpha preserved (inspection backdrops excluded)"}
            </div>
            <div className="meta-dim" style={{ marginTop: 4 }}>
              Export creates a shareable {format.toUpperCase()} file. When closing
              after exporting, you can skip saving a separate .xcf project if you
              don&apos;t need layers.
            </div>
          </div>
        </div>

        <div className="dialog-footer">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary">
            Choose Destination &amp; Export…
          </button>
        </div>
      </form>
    </dialog>
  );
};
