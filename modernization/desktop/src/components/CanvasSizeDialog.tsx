import React, { useEffect, useRef, useState } from "react";
import { DocumentSnapshot } from "../protocol";

interface CanvasSizeDialogProps {
  open: boolean;
  doc: DocumentSnapshot;
  onClose: () => void;
  onApply: (opts: {
    canvas?: { width: number; height: number };
    ppi?: number;
  }) => void;
}

export const CanvasSizeDialog: React.FC<CanvasSizeDialogProps> = ({
  open,
  doc,
  onClose,
  onApply,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [width, setWidth] = useState(doc.width);
  const [height, setHeight] = useState(doc.height);
  const [ppi, setPpi] = useState(Math.round(doc.resolutionX ?? 300));

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setWidth(doc.width);
      setHeight(doc.height);
      setPpi(Math.round(doc.resolutionX ?? 300));
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [doc.height, doc.resolutionX, doc.width, open]);

  const validSize = width >= 1 && width <= 32768 && height >= 1 && height <= 32768;
  const validPpi = ppi >= 1 && ppi <= 2400;
  const inchesW = validSize && validPpi ? (width / ppi).toFixed(2) : "—";
  const inchesH = validSize && validPpi ? (height / ppi).toFixed(2) : "—";

  const sizeChanged = width !== doc.width || height !== doc.height;
  const ppiChanged = Math.abs(ppi - (doc.resolutionX ?? 300)) >= 0.5;

  return (
    <dialog
      ref={dialogRef}
      className="native-dialog"
      aria-labelledby="canvas-size-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!validSize || !validPpi) return;
          onApply({
            canvas: sizeChanged ? { width, height } : undefined,
            ppi: ppiChanged ? ppi : undefined,
          });
          onClose();
        }}
      >
        <div className="dialog-header">
          <h2 id="canvas-size-title" className="dialog-title">
            Canvas &amp; Print Size — {doc.name}
          </h2>
        </div>

        <div className="dialog-body new-doc-body">
          <div className="form-grid">
            <label htmlFor="cs-w" className="field-label">
              Width (px)
            </label>
            <input
              id="cs-w"
              type="number"
              className="text-input tabular"
              min={1}
              max={32768}
              value={width}
              onChange={(e) => setWidth(parseInt(e.target.value, 10) || 0)}
            />

            <label htmlFor="cs-h" className="field-label">
              Height (px)
            </label>
            <input
              id="cs-h"
              type="number"
              className="text-input tabular"
              min={1}
              max={32768}
              value={height}
              onChange={(e) => setHeight(parseInt(e.target.value, 10) || 0)}
            />

            <label htmlFor="cs-ppi" className="field-label">
              Print DPI
            </label>
            <div className="inline-pair">
              <input
                id="cs-ppi"
                type="number"
                className="text-input tabular"
                min={1}
                max={2400}
                value={ppi}
                onChange={(e) => setPpi(parseInt(e.target.value, 10) || 72)}
              />
              <span className="meta-dim">ppi (no pixel resampling)</span>
            </div>
          </div>

          <div className="preset-row">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                setWidth(4500);
                setHeight(5400);
                setPpi(300);
              }}
            >
              15 × 18 in @ 300 ppi (4500 × 5400)
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => setPpi(150)}
            >
              Set 150 ppi (print only)
            </button>
          </div>

          <p className={`resolved-note tabular ${validSize && validPpi ? "" : "is-error"}`}>
            {validSize && validPpi
              ? `Print size: ${inchesW} × ${inchesH} inches (${width.toLocaleString()} × ${height.toLocaleString()} px @ ${ppi} ppi). Changing resolution alone leaves pixels untouched; canvas resize centers existing layers.`
              : "Width/height must be 1..32,768 px; resolution 1..2,400 ppi."}
          </p>
        </div>

        <div className="dialog-footer">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={!validSize || !validPpi || (!sizeChanged && !ppiChanged)}
          >
            Apply
          </button>
        </div>
      </form>
    </dialog>
  );
};
