import React, { useCallback, useEffect, useRef, useState } from "react";
import { ArrowsLeftRight, Eyedropper, X } from "@phosphor-icons/react";

interface ColorPickerPopoverProps {
  open: boolean;
  color: string;
  secondaryColor: string;
  isMaskTarget: boolean;
  recentColors: string[];
  onChange: (hex: string) => void;
  onSwap: () => void;
  onResetBW: () => void;
  onActivateEyedropper: () => void;
  onClose: () => void;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace(/^#/, "").trim();
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean.padEnd(6, "0").slice(0, 6);
  const n = parseInt(full, 16);
  if (!Number.isFinite(n)) return [255, 255, 255];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex(r: number, g: number, b: number): string {
  const to2 = (v: number) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, "0");
  return `#${to2(r)}${to2(g)}${to2(b)}`;
}

function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const rf = r / 255;
  const gf = g / 255;
  const bf = b / 255;
  const max = Math.max(rf, gf, bf);
  const min = Math.min(rf, gf, bf);
  const d = max - min;
  let h = 0;
  if (d > 1e-6) {
    if (max === rf) h = 60 * (((gf - bf) / d) % 6);
    else if (max === gf) h = 60 * ((bf - rf) / d + 2);
    else h = 60 * ((rf - gf) / d + 4);
  }
  if (h < 0) h += 360;
  const s = max === 0 ? 0 : d / max;
  return [h, s, max];
}

function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
  const c = v * s;
  const hh = ((h % 360) + 360) % 360 / 60;
  const x = c * (1 - Math.abs((hh % 2) - 1));
  let r = 0;
  let g = 0;
  let b = 0;
  if (hh < 1) [r, g, b] = [c, x, 0];
  else if (hh < 2) [r, g, b] = [x, c, 0];
  else if (hh < 3) [r, g, b] = [0, c, x];
  else if (hh < 4) [r, g, b] = [0, x, c];
  else if (hh < 5) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const m = v - c;
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}

const STUDIO_SWATCHES = [
  "#ffffff",
  "#c9ced6",
  "#6e7681",
  "#18191b",
  "#000000",
  "#5ea3ff",
  "#2f7df6",
  "#38c172",
  "#f5c249",
  "#f06449",
  "#e04f7b",
  "#9b72f2",
];

export const ColorPickerPopover: React.FC<ColorPickerPopoverProps> = ({
  open,
  color,
  secondaryColor,
  isMaskTarget,
  recentColors,
  onChange,
  onSwap,
  onResetBW,
  onActivateEyedropper,
  onClose,
}) => {
  const [rgb, setRgb] = useState<[number, number, number]>(() => hexToRgb(color));
  const [hsv, setHsv] = useState<[number, number, number]>(() => {
    const [r, g, b] = hexToRgb(color);
    return rgbToHsv(r, g, b);
  });
  const [hexDraft, setHexDraft] = useState(color);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const svRef = useRef<HTMLDivElement | null>(null);
  const draggingSv = useRef(false);

  useEffect(() => {
    const nextRgb = hexToRgb(color);
    setRgb(nextRgb);
    setHexDraft(color.toLowerCase());
    setHsv((prev) => {
      const [h, s, v] = rgbToHsv(nextRgb[0], nextRgb[1], nextRgb[2]);
      // Preserve hue when dragging into pure black/white so spectrum cursor doesn't jump
      return [s < 0.005 || v < 0.005 ? prev[0] : h, s, v];
    });
  }, [color]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    const onOutside = (e: PointerEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onOutside);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onOutside);
    };
  }, [open, onClose]);

  const applyHsv = useCallback(
    (h: number, s: number, v: number) => {
      setHsv([h, s, v]);
      const nextRgb = hsvToRgb(h, s, v);
      setRgb(nextRgb);
      const hex = rgbToHex(nextRgb[0], nextRgb[1], nextRgb[2]);
      setHexDraft(hex);
      onChange(hex);
    },
    [onChange]
  );

  const updateSvFromPointer = useCallback(
    (clientX: number, clientY: number) => {
      const rect = svRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return;
      const s = clamp((clientX - rect.left) / rect.width, 0, 1);
      const v = clamp(1 - (clientY - rect.top) / rect.height, 0, 1);
      applyHsv(hsv[0], s, v);
    },
    [applyHsv, hsv]
  );

  if (!open) return null;

  const pureHueHex = rgbToHex(...hsvToRgb(hsv[0], 1, 1));

  return (
    <div
      ref={panelRef}
      className="color-popover"
      role="dialog"
      aria-label="Color Studio"
    >
      <div className="color-popover-head">
        <span className="color-popover-title">
          {isMaskTarget ? "Mask Ink" : "Color Studio"}
        </span>
        <div className="color-popover-actions">
          <button
            type="button"
            className="icon-btn"
            aria-label="Sample color from canvas (I)"
            title="Eyedropper (I)"
            onClick={() => {
              onActivateEyedropper();
              onClose();
            }}
          >
            <Eyedropper size={14} weight="regular" />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Swap foreground and background colors (X)"
            title="Swap Foreground / Background (X)"
            onClick={onSwap}
          >
            <ArrowsLeftRight size={14} weight="regular" />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Close color studio"
            onClick={onClose}
          >
            <X size={14} weight="regular" />
          </button>
        </div>
      </div>

      {isMaskTarget && (
        <div className="mask-quick-row">
          <button
            type="button"
            className="mask-tone-btn"
            onClick={() => onChange("#ffffff")}
          >
            <span className="tone-chip" style={{ background: "#ffffff" }} />
            Reveal
          </button>
          <button
            type="button"
            className="mask-tone-btn"
            onClick={() => onChange("#808080")}
          >
            <span className="tone-chip" style={{ background: "#808080" }} />
            50%
          </button>
          <button
            type="button"
            className="mask-tone-btn"
            onClick={() => onChange("#000000")}
          >
            <span className="tone-chip" style={{ background: "#000000" }} />
            Conceal
          </button>
        </div>
      )}

      {/* 2D Saturation / Value Plane (inner clip keeps thumb unclipped at 0% / 100%) */}
      <div
        ref={svRef}
        className="color-sv-plane"
        onPointerDown={(e) => {
          draggingSv.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          updateSvFromPointer(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => {
          if (draggingSv.current) updateSvFromPointer(e.clientX, e.clientY);
        }}
        onPointerUp={(e) => {
          draggingSv.current = false;
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
        }}
      >
        <div className="color-sv-gradient" style={{ backgroundColor: pureHueHex }}>
          <div className="color-sv-white" />
          <div className="color-sv-black" />
        </div>
        <div
          className="color-sv-thumb"
          style={{
            left: `${hsv[1] * 100}%`,
            top: `${(1 - hsv[2]) * 100}%`,
            backgroundColor: color,
          }}
        />
      </div>

      {/* 360° Hue Spectrum Slider */}
      <input
        type="range"
        className="color-hue-rail"
        min={0}
        max={359}
        step={1}
        aria-label="Hue angle"
        value={Math.round(hsv[0])}
        onChange={(e) => applyHsv(parseFloat(e.target.value), hsv[1], hsv[2])}
      />

      {/* Active Swatches + Hex + RGB */}
      <div className="color-readout-row">
        <button
          type="button"
          className="color-pair-preview"
          onClick={onResetBW}
          title="Click to reset White / Black (D)"
          aria-label="Reset foreground white and background black"
        >
          <span className="cp-bg" style={{ background: secondaryColor }} />
          <span className="cp-fg" style={{ background: color }} />
        </button>

        <label className="color-hex-field">
          <span>HEX</span>
          <input
            type="text"
            className="tabular"
            value={hexDraft}
            aria-label="Hex color"
            onChange={(e) => {
              const v = e.target.value;
              setHexDraft(v);
              if (/^#[0-9a-fA-F]{6}$/.test(v.trim())) {
                onChange(v.trim().toLowerCase());
              }
            }}
            onBlur={() => setHexDraft(color.toLowerCase())}
          />
        </label>

        {(["R", "G", "B"] as const).map((ch, idx) => (
          <label key={ch} className="color-ch-field">
            <span>{ch}</span>
            <input
              type="number"
              className="tabular"
              min={0}
              max={255}
              aria-label={`${ch} channel`}
              value={rgb[idx]}
              onChange={(e) => {
                const n = clamp(parseInt(e.target.value, 10) || 0, 0, 255);
                const next: [number, number, number] = [...rgb] as [number, number, number];
                next[idx] = n;
                onChange(rgbToHex(next[0], next[1], next[2]));
              }}
            />
          </label>
        ))}
      </div>

      {/* Studio Swatches & Recents */}
      <div className="color-swatch-grid" role="group" aria-label="Studio swatches">
        {STUDIO_SWATCHES.map((sw) => (
          <button
            key={sw}
            type="button"
            className={`color-tile ${color.toLowerCase() === sw ? "is-active" : ""}`}
            style={{ backgroundColor: sw }}
            aria-label={`Select color ${sw}`}
            onClick={() => onChange(sw)}
          />
        ))}
      </div>

      {recentColors.length > 0 && (
        <div className="color-recents">
          <span className="color-recents-label">Recent</span>
          <div className="color-recents-strip">
            {recentColors.slice(0, 8).map((rc) => (
              <button
                key={rc}
                type="button"
                className="color-tile"
                style={{ backgroundColor: rc }}
                aria-label={`Recent color ${rc}`}
                onClick={() => onChange(rc)}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
