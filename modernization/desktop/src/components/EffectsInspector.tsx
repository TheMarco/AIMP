import React, { useEffect, useState } from "react";
import {
  FilterNode,
  FilterProperties,
  HistogramResult,
  LayerNode,
  SupportedFilterOp,
} from "../protocol";

interface EffectsInspectorProps {
  layer: LayerNode | null;
  selectedFilter: FilterNode | null;
  activePreviewId: string | null;
  previewLayerId: string | null;
  histogram: HistogramResult | null;
  busy: boolean;
  onRefreshHistogram: () => void;
  onStartPreview: (
    layerId: string,
    operation: SupportedFilterOp,
    name: string,
    properties: FilterProperties
  ) => void;
  onUpdatePreview: (properties: FilterProperties) => void;
  onCommitPreview: () => void;
  onAbortPreview: () => void;
  onReviseFilter: (
    layerId: string,
    filterId: string,
    properties: FilterProperties
  ) => void;
  onClearSelectedFilter: () => void;
}

const DEFAULT_CURVE: Array<[number, number]> = [
  [0, 0],
  [0.5, 0.58],
  [1, 1],
];

const OP_META: Record<
  SupportedFilterOp,
  { label: string; defaults: FilterProperties }
> = {
  "gegl:gaussian-blur": {
    label: "Gaussian Blur",
    defaults: { stdDevX: 4.5, stdDevY: 4.5 },
  },
  "gegl:exposure": {
    label: "Exposure",
    defaults: { exposure: 0.4, blackLevel: 0.0 },
  },
  "gegl:levels": {
    label: "Levels",
    defaults: { inLow: 0.0, inHigh: 1.0, outLow: 0.0, outHigh: 1.0 },
  },
  "gegl:unsharp-mask": {
    label: "Sharpen (Unsharp Mask)",
    defaults: { stdDev: 3.0, scale: 0.8, threshold: 0.0 },
  },
  "gimp:curves": {
    label: "Curves",
    defaults: { channel: "value", points: DEFAULT_CURVE },
  },
};

function isSupportedOp(op: string): op is SupportedFilterOp {
  return op in OP_META;
}

export const EffectsInspector: React.FC<EffectsInspectorProps> = ({
  layer,
  selectedFilter,
  activePreviewId,
  previewLayerId,
  histogram,
  busy,
  onRefreshHistogram,
  onStartPreview,
  onUpdatePreview,
  onCommitPreview,
  onAbortPreview,
  onReviseFilter,
  onClearSelectedFilter,
}) => {
  const [op, setOp] = useState<SupportedFilterOp>("gegl:gaussian-blur");
  const [props, setProps] = useState<FilterProperties>(
    OP_META["gegl:gaussian-blur"].defaults
  );
  const [linkedBlur, setLinkedBlur] = useState(true);
  const [comparing, setComparing] = useState(false);
  const [dragPtIdx, setDragPtIdx] = useState<number | null>(null);

  useEffect(() => {
    if (selectedFilter && isSupportedOp(selectedFilter.operation) && !activePreviewId) {
      const targetOp = selectedFilter.operation;
      setOp(targetOp);
      const merged: FilterProperties = {
        ...OP_META[targetOp].defaults,
        ...selectedFilter.properties,
      };
      setProps(merged);
      if (targetOp === "gegl:gaussian-blur") {
        const sx = Number(merged.stdDevX ?? 3.0);
        const sy = Number(merged.stdDevY ?? sx);
        setLinkedBlur(Math.abs(sx - sy) < 0.01);
      }
    }
  }, [selectedFilter, activePreviewId]);

  const isPreviewing = activePreviewId !== null;
  const canEditLayer = layer !== null && layer.kind === "layer";

  const updateProp = (patch: FilterProperties) => {
    const next = { ...props, ...patch };
    setProps(next);
    if (isPreviewing && !comparing) {
      onUpdatePreview(next);
    }
  };

  const handleOpSelect = (nextOp: SupportedFilterOp) => {
    if (isPreviewing) return;
    setOp(nextOp);
    setProps({ ...OP_META[nextOp].defaults });
    if (selectedFilter) onClearSelectedFilter();
    if (nextOp === "gimp:curves" || nextOp === "gegl:levels") {
      onRefreshHistogram();
    }
  };

  const identityPropsForCompare = (): FilterProperties => {
    switch (op) {
      case "gegl:gaussian-blur":
        return { stdDevX: 0, stdDevY: 0 };
      case "gegl:exposure":
        return { exposure: 0, blackLevel: 0 };
      case "gegl:levels":
        return { inLow: 0, inHigh: 1, outLow: 0, outHigh: 1 };
      case "gegl:unsharp-mask":
        return { stdDev: 0.1, scale: 0, threshold: 0 };
      case "gimp:curves":
        return {
          channel: props.channel ?? "value",
          points: [
            [0, 0],
            [1, 1],
          ],
        };
    }
  };

  const startCompare = () => {
    if (!isPreviewing) return;
    setComparing(true);
    onUpdatePreview(identityPropsForCompare());
  };

  const endCompare = () => {
    if (!comparing) return;
    setComparing(false);
    if (isPreviewing) onUpdatePreview(props);
  };

  return (
    <section className="inspector-section" aria-label="Live Effects">
      <div className="section-header">
        <h3 className="section-title">Live Effects</h3>
        {selectedFilter && !isPreviewing && (
          <button
            type="button"
            className="text-btn"
            onClick={() => {
              onClearSelectedFilter();
              setProps({ ...OP_META[op].defaults });
            }}
          >
            New effect
          </button>
        )}
      </div>

      {!canEditLayer ? (
        <p className="field-hint">
          Select a raster layer to preview or edit live non-destructive effects.
        </p>
      ) : (
        <>
          <div className="control-row" style={{ marginBottom: 6 }}>
            <label htmlFor="effect-op-select" className="field-label">
              Effect
            </label>
            <select
              id="effect-op-select"
              className="select-input"
              value={op}
              disabled={busy || isPreviewing}
              onChange={(e) => handleOpSelect(e.target.value as SupportedFilterOp)}
            >
              <option value="gegl:gaussian-blur">Gaussian Blur</option>
              <option value="gimp:curves">Curves (16-bit Spline + Histogram)</option>
              <option value="gegl:exposure">Exposure</option>
              <option value="gegl:levels">Levels</option>
              <option value="gegl:unsharp-mask">Sharpen (Unsharp Mask)</option>
            </select>
          </div>

          <p className="field-hint">
            {isPreviewing
              ? `Live preview on ${layer.name} (${comparing ? "Comparing original" : "Escape cancels"})`
              : selectedFilter
              ? `Revising ${selectedFilter.name} on ${layer.name}`
              : `Target: ${layer.name} (${op})`}
          </p>

          {op === "gegl:gaussian-blur" && (
            <>
              <div className="control-row">
                <label htmlFor="blur-std-x" className="field-label">
                  {linkedBlur ? "Radius" : "Radius X"}
                </label>
                <input
                  id="blur-std-x"
                  type="range"
                  min={0}
                  max={40}
                  step={0.5}
                  value={Number(props.stdDevX ?? 4.5)}
                  disabled={busy}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    updateProp(linkedBlur ? { stdDevX: v, stdDevY: v } : { stdDevX: v });
                  }}
                />
                <span className="value-readout tabular">
                  {Number(props.stdDevX ?? 4.5).toFixed(1)} px
                </span>
              </div>
              {!linkedBlur && (
                <div className="control-row">
                  <label htmlFor="blur-std-y" className="field-label">
                    Radius Y
                  </label>
                  <input
                    id="blur-std-y"
                    type="range"
                    min={0}
                    max={40}
                    step={0.5}
                    value={Number(props.stdDevY ?? 4.5)}
                    disabled={busy}
                    onChange={(e) => updateProp({ stdDevY: parseFloat(e.target.value) })}
                  />
                  <span className="value-readout tabular">
                    {Number(props.stdDevY ?? 4.5).toFixed(1)} px
                  </span>
                </div>
              )}
              <label className="checkbox-label" style={{ marginTop: 4 }}>
                <input
                  type="checkbox"
                  checked={linkedBlur}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setLinkedBlur(next);
                    if (next) updateProp({ stdDevY: Number(props.stdDevX ?? 4.5) });
                  }}
                />
                Link X/Y
              </label>
            </>
          )}

          {op === "gegl:exposure" && (
            <>
              <div className="control-row">
                <label htmlFor="exp-stops" className="field-label">
                  Exposure
                </label>
                <input
                  id="exp-stops"
                  type="range"
                  min={-3.0}
                  max={3.0}
                  step={0.05}
                  value={Number(props.exposure ?? 0)}
                  disabled={busy}
                  onChange={(e) => updateProp({ exposure: parseFloat(e.target.value) })}
                />
                <span className="value-readout tabular">
                  {Number(props.exposure ?? 0) >= 0 ? "+" : ""}
                  {Number(props.exposure ?? 0).toFixed(2)} EV
                </span>
              </div>
              <div className="control-row">
                <label htmlFor="exp-black" className="field-label">
                  Black
                </label>
                <input
                  id="exp-black"
                  type="range"
                  min={-0.1}
                  max={0.1}
                  step={0.005}
                  value={Number(props.blackLevel ?? 0)}
                  disabled={busy}
                  onChange={(e) => updateProp({ blackLevel: parseFloat(e.target.value) })}
                />
                <span className="value-readout tabular">
                  {Number(props.blackLevel ?? 0).toFixed(3)}
                </span>
              </div>
            </>
          )}

          {op === "gegl:levels" && (
            <>
              <div className="control-row">
                <label htmlFor="lvl-in-low" className="field-label">
                  In Black
                </label>
                <input
                  id="lvl-in-low"
                  type="range"
                  min={0}
                  max={0.95}
                  step={0.01}
                  value={Number(props.inLow ?? 0)}
                  disabled={busy}
                  onChange={(e) => updateProp({ inLow: parseFloat(e.target.value) })}
                />
                <span className="value-readout tabular">
                  {Number(props.inLow ?? 0).toFixed(2)}
                </span>
              </div>
              <div className="control-row">
                <label htmlFor="lvl-in-high" className="field-label">
                  In White
                </label>
                <input
                  id="lvl-in-high"
                  type="range"
                  min={0.05}
                  max={1.0}
                  step={0.01}
                  value={Number(props.inHigh ?? 1)}
                  disabled={busy}
                  onChange={(e) => updateProp({ inHigh: parseFloat(e.target.value) })}
                />
                <span className="value-readout tabular">
                  {Number(props.inHigh ?? 1).toFixed(2)}
                </span>
              </div>
              <div className="control-row">
                <label htmlFor="lvl-out-low" className="field-label">
                  Out Black
                </label>
                <input
                  id="lvl-out-low"
                  type="range"
                  min={0}
                  max={1.0}
                  step={0.01}
                  value={Number(props.outLow ?? 0)}
                  disabled={busy}
                  onChange={(e) => updateProp({ outLow: parseFloat(e.target.value) })}
                />
                <span className="value-readout tabular">
                  {Number(props.outLow ?? 0).toFixed(2)}
                </span>
              </div>
              <div className="control-row">
                <label htmlFor="lvl-out-high" className="field-label">
                  Out White
                </label>
                <input
                  id="lvl-out-high"
                  type="range"
                  min={0}
                  max={1.0}
                  step={0.01}
                  value={Number(props.outHigh ?? 1)}
                  disabled={busy}
                  onChange={(e) => updateProp({ outHigh: parseFloat(e.target.value) })}
                />
                <span className="value-readout tabular">
                  {Number(props.outHigh ?? 1).toFixed(2)}
                </span>
              </div>
            </>
          )}

          {op === "gegl:unsharp-mask" && (
            <>
              <div className="control-row">
                <label htmlFor="usm-dev" className="field-label">
                  Radius
                </label>
                <input
                  id="usm-dev"
                  type="range"
                  min={0.1}
                  max={25}
                  step={0.1}
                  value={Number(props.stdDev ?? 3.0)}
                  disabled={busy}
                  onChange={(e) => updateProp({ stdDev: parseFloat(e.target.value) })}
                />
                <span className="value-readout tabular">
                  {Number(props.stdDev ?? 3.0).toFixed(1)} px
                </span>
              </div>
              <div className="control-row">
                <label htmlFor="usm-scale" className="field-label">
                  Amount
                </label>
                <input
                  id="usm-scale"
                  type="range"
                  min={0}
                  max={5}
                  step={0.05}
                  value={Number(props.scale ?? 0.8)}
                  disabled={busy}
                  onChange={(e) => updateProp({ scale: parseFloat(e.target.value) })}
                />
                <span className="value-readout tabular">
                  {Number(props.scale ?? 0.8).toFixed(2)}
                </span>
              </div>
              <div className="control-row">
                <label htmlFor="usm-thresh" className="field-label">
                  Threshold
                </label>
                <input
                  id="usm-thresh"
                  type="range"
                  min={0}
                  max={0.5}
                  step={0.01}
                  value={Number(props.threshold ?? 0)}
                  disabled={busy}
                  onChange={(e) => updateProp({ threshold: parseFloat(e.target.value) })}
                />
                <span className="value-readout tabular">
                  {Number(props.threshold ?? 0).toFixed(2)}
                </span>
              </div>
            </>
          )}

          {op === "gimp:curves" && (() => {
            const pts: Array<[number, number]> =
              Array.isArray(props.points) && props.points.length >= 2
                ? (props.points as Array<[number, number]>)
                : DEFAULT_CURVE;
            const ch = (props.channel as "value" | "red" | "green" | "blue") ?? "value";
            const histArr =
              histogram
                ? ch === "red"
                  ? histogram.red
                  : ch === "green"
                  ? histogram.green
                  : ch === "blue"
                  ? histogram.blue
                  : histogram.value
                : [];
            const maxBin = Math.max(1, ...histArr);
            const W = 220;
            const H = 136;

            const handleSvgPointer = (
              ev: React.PointerEvent<SVGSVGElement>,
              isDown: boolean
            ) => {
              const rect = ev.currentTarget.getBoundingClientRect();
              const nx = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
              const ny = Math.max(0, Math.min(1, 1 - (ev.clientY - rect.top) / rect.height));
              if (isDown) {
                let nearest = -1;
                let bestD = 0.08;
                pts.forEach(([px, py], idx) => {
                  const d = Math.hypot(px - nx, py - ny);
                  if (d < bestD) {
                    bestD = d;
                    nearest = idx;
                  }
                });
                if (nearest >= 0) {
                  setDragPtIdx(nearest);
                  ev.currentTarget.setPointerCapture(ev.pointerId);
                  return;
                }
                if (pts.length < 16) {
                  const next = [...pts, [nx, ny] as [number, number]].sort(
                    (a, b) => a[0] - b[0]
                  );
                  const addedIdx = next.findIndex((p) => p[0] === nx && p[1] === ny);
                  setDragPtIdx(addedIdx);
                  updateProp({ channel: ch, points: next });
                  ev.currentTarget.setPointerCapture(ev.pointerId);
                }
              } else if (dragPtIdx !== null) {
                const next = pts.map((p, idx): [number, number] => {
                  if (idx !== dragPtIdx) return p;
                  const lo = idx === 0 ? 0 : pts[idx - 1][0] + 0.02;
                  const hi = idx === pts.length - 1 ? 1 : pts[idx + 1][0] - 0.02;
                  return [Math.max(lo, Math.min(hi, nx)), ny];
                });
                updateProp({ channel: ch, points: next });
              }
            };

            const polyline = pts
              .map(([x, y]) => `${(x * W).toFixed(1)},${((1 - y) * H).toFixed(1)}`)
              .join(" ");

            return (
              <div className="curves-editor">
                <div className="control-row" style={{ marginBottom: 6 }}>
                  <label htmlFor="curve-chan" className="field-label">
                    Channel
                  </label>
                  <select
                    id="curve-chan"
                    className="select-input"
                    value={ch}
                    onChange={(e) =>
                      updateProp({
                        channel: e.target.value as "value" | "red" | "green" | "blue",
                        points: pts,
                      })
                    }
                  >
                    <option value="value">Value (Luma)</option>
                    <option value="red">Red</option>
                    <option value="green">Green</option>
                    <option value="blue">Blue</option>
                  </select>
                  <button
                    type="button"
                    className="text-btn"
                    onClick={() =>
                      updateProp({
                        channel: ch,
                        points: [
                          [0, 0],
                          [1, 1],
                        ],
                      })
                    }
                  >
                    Reset
                  </button>
                </div>

                <svg
                  className="curves-svg"
                  viewBox={`0 0 ${W} ${H}`}
                  role="application"
                  aria-label="Curves control point graph — click to add or drag points"
                  onPointerDown={(e) => handleSvgPointer(e, true)}
                  onPointerMove={(e) => handleSvgPointer(e, false)}
                  onPointerUp={() => setDragPtIdx(null)}
                  onPointerCancel={() => setDragPtIdx(null)}
                >
                  {/* Histogram backdrop */}
                  {histArr.length > 0 &&
                    histArr.map((count, i) => {
                      const bw = W / histArr.length;
                      const bh = (count / maxBin) * (H - 4);
                      return (
                        <rect
                          key={i}
                          x={i * bw}
                          y={H - bh}
                          width={Math.max(1, bw - 0.3)}
                          height={bh}
                          fill="rgba(145, 191, 255, 0.22)"
                        />
                      );
                    })}
                  {/* Diagonal reference */}
                  <line
                    x1={0}
                    y1={H}
                    x2={W}
                    y2={0}
                    stroke="rgba(255,255,255,0.16)"
                    strokeDasharray="3 3"
                  />
                  {/* Curve polyline */}
                  <polyline
                    fill="none"
                    stroke="#91BFFF"
                    strokeWidth={2}
                    points={polyline}
                  />
                  {/* Control points */}
                  {pts.map(([x, y], idx) => (
                    <circle
                      key={idx}
                      cx={x * W}
                      cy={(1 - y) * H}
                      r={4.5}
                      fill={idx === dragPtIdx ? "#FFFFFF" : "#91BFFF"}
                      stroke="#18191B"
                      strokeWidth={1.5}
                    />
                  ))}
                </svg>
                <div className="meta-dim tabular" style={{ marginTop: 4 }}>
                  {pts.length} points ·{" "}
                  {histogram
                    ? `Histogram (${histogram.precision}, ${histogram.pixelCount.toLocaleString()} px)`
                    : "Click graph to add/drag points"}
                </div>
              </div>
            );
          })()}

          <div className="blur-actions" style={{ marginTop: 8 }}>
            {isPreviewing ? (
              <>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onPointerDown={startCompare}
                  onPointerUp={endCompare}
                  onPointerLeave={endCompare}
                  onKeyDown={(e) => {
                    if (e.key === " ") startCompare();
                  }}
                  onKeyUp={(e) => {
                    if (e.key === " ") endCompare();
                  }}
                >
                  Hold Compare
                </button>
                <div className="btn-group">
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={busy}
                    onClick={onAbortPreview}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy}
                    onClick={onCommitPreview}
                  >
                    Apply Live
                  </button>
                </div>
              </>
            ) : selectedFilter && isSupportedOp(selectedFilter.operation) ? (
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() => onReviseFilter(layer.id, selectedFilter.id, props)}
              >
                Update Effect
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy || (previewLayerId !== null && previewLayerId !== layer.id)}
                onClick={() =>
                  onStartPreview(layer.id, op, OP_META[op].label, props)
                }
              >
                Preview {OP_META[op].label}
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
};
