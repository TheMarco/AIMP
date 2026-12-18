import React, { useMemo } from "react";
import { Columns, Eye, Warning, X } from "@phosphor-icons/react";
import { HistogramResult } from "../protocol";

interface HistogramHudProps {
  visible: boolean;
  histogram: HistogramResult | null;
  clippingOverlay: boolean;
  splitCompare: boolean;
  onToggleClipping: () => void;
  onToggleSplitCompare: () => void;
  onCaptureBefore: () => void;
  onClose: () => void;
}

function buildAreaPath(bins: number[], w: number, h: number, maxVal: number): string {
  if (!bins.length || maxVal <= 0) return "";
  const n = bins.length;
  const pts: string[] = [`M 0 ${h}`];
  for (let i = 0; i < n; i++) {
    const x = (i / Math.max(1, n - 1)) * w;
    // Slight log compression so subtle shadows/highlights stay legible like Lightroom
    const norm = Math.log1p(bins[i]) / Math.log1p(maxVal);
    const y = h - Math.max(0, Math.min(1, norm)) * (h - 4);
    pts.push(`L ${x.toFixed(1)} ${y.toFixed(1)}`);
  }
  pts.push(`L ${w} ${h} Z`);
  return pts.join(" ");
}

export const HistogramHud: React.FC<HistogramHudProps> = ({
  visible,
  histogram,
  clippingOverlay,
  splitCompare,
  onToggleClipping,
  onToggleSplitCompare,
  onCaptureBefore,
  onClose,
}) => {
  const stats = useMemo(() => {
    if (!histogram || histogram.pixelCount <= 0) {
      return { maxVal: 1, shadowClipPct: 0, highlightClipPct: 0 };
    }
    const maxVal = Math.max(
      1,
      ...histogram.red,
      ...histogram.green,
      ...histogram.blue,
      ...histogram.value
    );
    const last = histogram.value.length - 1;
    const shadowClipPct = ((histogram.value[0] ?? 0) / histogram.pixelCount) * 100;
    const highlightClipPct = ((histogram.value[last] ?? 0) / histogram.pixelCount) * 100;
    return { maxVal, shadowClipPct, highlightClipPct };
  }, [histogram]);

  if (!visible) return null;

  const W = 248;
  const H = 74;

  return (
    <div className="histogram-hud glass-island" role="region" aria-label="Live RGB Histogram">
      <div className="histogram-hud-head">
        <span className="histogram-hud-title">Histogram</span>
        <div className="histogram-hud-actions">
          <button
            type="button"
            className={`icon-btn ${clippingOverlay ? "is-active" : ""}`}
            aria-label="Toggle shadow and highlight clipping overlay (⇧J)"
            aria-pressed={clippingOverlay}
            title="Show Clipping Warnings (⇧J)"
            onClick={onToggleClipping}
          >
            <Warning size={13} weight={clippingOverlay ? "fill" : "regular"} aria-hidden="true" />
          </button>
          <button
            type="button"
            className={`icon-btn ${splitCompare ? "is-active" : ""}`}
            aria-label="Toggle split-screen before/after wipe (\)"
            aria-pressed={splitCompare}
            title="Split-Screen Before / After Wipe (\)"
            onClick={onToggleSplitCompare}
          >
            <Columns size={13} weight={splitCompare ? "fill" : "regular"} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Snapshot current canvas as Before reference"
            title="Set Current State as Before Reference"
            onClick={onCaptureBefore}
          >
            <Eye size={13} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Close histogram panel"
            onClick={onClose}
          >
            <X size={13} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="histogram-svg-wrap">
        <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} aria-hidden="true">
          {/* Quarter grid guides */}
          <line x1={W * 0.25} y1={0} x2={W * 0.25} y2={H} stroke="var(--border-subtle)" strokeWidth="1" />
          <line x1={W * 0.5} y1={0} x2={W * 0.5} y2={H} stroke="var(--border-default)" strokeWidth="1" />
          <line x1={W * 0.75} y1={0} x2={W * 0.75} y2={H} stroke="var(--border-subtle)" strokeWidth="1" />
          {histogram && (
            <>
              <path d={buildAreaPath(histogram.red, W, H, stats.maxVal)} fill="rgba(239,68,68,0.42)" />
              <path d={buildAreaPath(histogram.green, W, H, stats.maxVal)} fill="rgba(34,197,94,0.42)" />
              <path d={buildAreaPath(histogram.blue, W, H, stats.maxVal)} fill="rgba(59,130,246,0.45)" />
              <path
                d={buildAreaPath(histogram.value, W, H, stats.maxVal)}
                fill="color-mix(in srgb, var(--ink-primary) 18%, transparent)"
                stroke="color-mix(in srgb, var(--ink-primary) 55%, transparent)"
                strokeWidth="1"
              />
            </>
          )}
        </svg>
      </div>

      <div className="histogram-hud-foot tabular">
        <span className={stats.shadowClipPct > 0.5 ? "clip-shadow-warn" : ""}>
          Blacks {stats.shadowClipPct.toFixed(1)}%
        </span>
        <span className="muted-sep">·</span>
        <span>{histogram?.precision?.replace("-non-linear", "") ?? "u8"}</span>
        <span className="muted-sep">·</span>
        <span className={stats.highlightClipPct > 0.5 ? "clip-highlight-warn" : ""}>
          Whites {stats.highlightClipPct.toFixed(1)}%
        </span>
      </div>
    </div>
  );
};
