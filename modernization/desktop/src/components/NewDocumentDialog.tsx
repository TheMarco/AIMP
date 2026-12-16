import React, { useEffect, useRef, useState } from "react";
import { NewDocumentDefaults } from "../protocol";

export interface CreateDocumentRequest {
  name: string;
  width: number;
  height: number;
  resolutionX: number;
  resolutionY: number;
  precision: string;
  background: "transparent" | "white" | "black";
  unit: "px" | "in" | "mm" | "cm";
}

interface NewDocumentDialogProps {
  open: boolean;
  defaults: NewDocumentDefaults;
  onClose: () => void;
  onCreate: (req: CreateDocumentRequest) => void;
}

const PRESETS: Array<{
  label: string;
  width: number;
  height: number;
  resolution: number;
  precision: string;
  background: "transparent" | "white" | "black";
}> = [
  {
    label: "HD sRGB (1920 × 1080)",
    width: 1920,
    height: 1080,
    resolution: 300,
    precision: "u8-non-linear",
    background: "white",
  },
  {
    label: "Print A4 300 ppi (2480 × 3508)",
    width: 2480,
    height: 3508,
    resolution: 300,
    precision: "u16-non-linear",
    background: "white",
  },
  {
    label: "Pixel Icon (32 × 32)",
    width: 32,
    height: 32,
    resolution: 72,
    precision: "u8-non-linear",
    background: "transparent",
  },
  {
    label: "Square 16-bit (1024 × 1024)",
    width: 1024,
    height: 1024,
    resolution: 300,
    precision: "u16-non-linear",
    background: "transparent",
  },
];

function pxToUnit(px: number, unit: "px" | "in" | "mm" | "cm", ppi: number): number {
  if (unit === "px") return px;
  const inches = px / ppi;
  if (unit === "in") return Math.round(inches * 1000) / 1000;
  if (unit === "cm") return Math.round(inches * 2.54 * 100) / 100;
  return Math.round(inches * 25.4 * 10) / 10;
}

function unitToPx(val: number, unit: "px" | "in" | "mm" | "cm", ppi: number): number {
  if (unit === "px") return Math.round(val);
  if (unit === "in") return Math.round(val * ppi);
  if (unit === "cm") return Math.round((val / 2.54) * ppi);
  return Math.round((val / 25.4) * ppi);
}

export const NewDocumentDialog: React.FC<NewDocumentDialogProps> = ({
  open,
  defaults,
  onClose,
  onCreate,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [name, setName] = useState("Untitled.xcf");
  const [unit, setUnit] = useState<"px" | "in" | "mm" | "cm">(defaults.unit);
  const [resolution, setResolution] = useState(defaults.resolution);
  const [widthVal, setWidthVal] = useState(
    pxToUnit(defaults.width, defaults.unit, defaults.resolution)
  );
  const [heightVal, setHeightVal] = useState(
    pxToUnit(defaults.height, defaults.unit, defaults.resolution)
  );
  const [linkAspect, setLinkAspect] = useState(false);
  const [precision, setPrecision] = useState(defaults.precision);
  const [background, setBackground] = useState<"transparent" | "white" | "black">(
    defaults.background
  );

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setName("Untitled.xcf");
      setUnit(defaults.unit);
      setResolution(defaults.resolution);
      setWidthVal(pxToUnit(defaults.width, defaults.unit, defaults.resolution));
      setHeightVal(pxToUnit(defaults.height, defaults.unit, defaults.resolution));
      setPrecision(defaults.precision);
      setBackground(defaults.background);
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [defaults, open]);

  const resolvedPxW = unitToPx(widthVal, unit, resolution);
  const resolvedPxH = unitToPx(heightVal, unit, resolution);
  const validDims =
    Number.isFinite(resolvedPxW) &&
    Number.isFinite(resolvedPxH) &&
    resolvedPxW >= 1 &&
    resolvedPxW <= 32768 &&
    resolvedPxH >= 1 &&
    resolvedPxH <= 32768;
  const validRes =
    Number.isFinite(resolution) && resolution >= 1 && resolution <= 2400;

  const handleUnitChange = (nextUnit: "px" | "in" | "mm" | "cm") => {
    const curW = unitToPx(widthVal, unit, resolution);
    const curH = unitToPx(heightVal, unit, resolution);
    setUnit(nextUnit);
    setWidthVal(pxToUnit(curW, nextUnit, resolution));
    setHeightVal(pxToUnit(curH, nextUnit, resolution));
  };

  const handleWidthInput = (raw: number) => {
    if (linkAspect && widthVal > 0 && raw > 0) {
      const ratio = heightVal / widthVal;
      setHeightVal(Math.round(raw * ratio * 100) / 100);
    }
    setWidthVal(raw);
  };

  const handleHeightInput = (raw: number) => {
    if (linkAspect && heightVal > 0 && raw > 0) {
      const ratio = widthVal / heightVal;
      setWidthVal(Math.round(raw * ratio * 100) / 100);
    }
    setHeightVal(raw);
  };

  const applyPreset = (p: (typeof PRESETS)[number]) => {
    setResolution(p.resolution);
    setWidthVal(pxToUnit(p.width, unit, p.resolution));
    setHeightVal(pxToUnit(p.height, unit, p.resolution));
    setPrecision(p.precision);
    setBackground(p.background);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!validDims || !validRes) return;
    onCreate({
      name: name.trim() || "Untitled.xcf",
      width: resolvedPxW,
      height: resolvedPxH,
      resolutionX: resolution,
      resolutionY: resolution,
      precision,
      background,
      unit,
    });
    onClose();
  };

  return (
    <dialog
      ref={dialogRef}
      className="native-dialog"
      aria-labelledby="new-doc-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <form onSubmit={handleSubmit}>
        <div className="dialog-header">
          <h2 id="new-doc-title" className="dialog-title">
            New Document
          </h2>
        </div>

        <div className="dialog-body new-doc-body">
          <div className="preset-row" role="group" aria-label="Document presets">
            {PRESETS.map((p) => (
              <button
                key={p.label}
                type="button"
                className="btn btn-secondary"
                onClick={() => applyPreset(p)}
              >
                {p.label}
              </button>
            ))}
          </div>

          <div className="form-grid">
            <label htmlFor="nd-name" className="field-label">
              Name
            </label>
            <input
              id="nd-name"
              type="text"
              className="text-input"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />

            <label htmlFor="nd-width" className="field-label">
              Width ({unit})
            </label>
            <input
              id="nd-width"
              type="number"
              className="text-input tabular"
              step={unit === "px" ? 1 : 0.1}
              min={unit === "px" ? 1 : 0.01}
              value={widthVal}
              onChange={(e) => handleWidthInput(parseFloat(e.target.value) || 0)}
            />

            <label htmlFor="nd-height" className="field-label">
              Height ({unit})
            </label>
            <input
              id="nd-height"
              type="number"
              className="text-input tabular"
              step={unit === "px" ? 1 : 0.1}
              min={unit === "px" ? 1 : 0.01}
              value={heightVal}
              onChange={(e) => handleHeightInput(parseFloat(e.target.value) || 0)}
            />

            <label htmlFor="nd-unit" className="field-label">
              Units
            </label>
            <div className="inline-pair">
              <select
                id="nd-unit"
                className="select-input"
                value={unit}
                onChange={(e) =>
                  handleUnitChange(e.target.value as "px" | "in" | "mm" | "cm")
                }
              >
                <option value="px">Pixels (px)</option>
                <option value="in">Inches (in)</option>
                <option value="mm">Millimeters (mm)</option>
                <option value="cm">Centimeters (cm)</option>
              </select>
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={linkAspect}
                  onChange={(e) => setLinkAspect(e.target.checked)}
                />
                Link aspect
              </label>
            </div>

            <label htmlFor="nd-res" className="field-label">
              Resolution
            </label>
            <div className="inline-pair">
              <input
                id="nd-res"
                type="number"
                className="text-input tabular"
                min={1}
                max={2400}
                value={resolution}
                onChange={(e) => setResolution(parseFloat(e.target.value) || 72)}
              />
              <span className="meta-dim">ppi (1–2400)</span>
            </div>

            <label htmlFor="nd-prec" className="field-label">
              Precision
            </label>
            <select
              id="nd-prec"
              className="select-input"
              value={precision}
              onChange={(e) => setPrecision(e.target.value)}
            >
              <option value="u8-non-linear">8-bit sRGB (u8-non-linear)</option>
              <option value="u16-non-linear">16-bit sRGB (u16-non-linear)</option>
              <option value="u16-linear">16-bit Linear (u16-linear)</option>
              <option value="half-linear">16-bit Float Linear (half-linear)</option>
              <option value="float-linear">32-bit Float Linear (float-linear)</option>
            </select>

            <label htmlFor="nd-bg" className="field-label">
              Background
            </label>
            <select
              id="nd-bg"
              className="select-input"
              value={background}
              onChange={(e) =>
                setBackground(
                  e.target.value as "transparent" | "white" | "black"
                )
              }
            >
              <option value="white">White</option>
              <option value="transparent">Transparent</option>
              <option value="black">Black</option>
            </select>
          </div>

          <p className={`resolved-note tabular ${validDims && validRes ? "" : "is-error"}`}>
            {validDims && validRes
              ? `Resolves to ${resolvedPxW.toLocaleString()} × ${resolvedPxH.toLocaleString()} px at ${resolution} ppi (${precision})`
              : "Dimensions must resolve between 1 and 32,768 px; resolution between 1 and 2,400 ppi."}
          </p>
        </div>

        <div className="dialog-footer">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={!validDims || !validRes}
          >
            Create Document
          </button>
        </div>
      </form>
    </dialog>
  );
};
