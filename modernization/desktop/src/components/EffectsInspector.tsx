import React, { useEffect, useState } from "react";
import {
  FilterNode,
  FilterProperties,
  LayerNode,
  SupportedFilterOp,
} from "../protocol";

interface EffectsInspectorProps {
  layer: LayerNode | null;
  selectedFilter: FilterNode | null;
  activePreviewId: string | null;
  previewLayerId: string | null;
  busy: boolean;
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
};

function isSupportedOp(op: string): op is SupportedFilterOp {
  return op in OP_META;
}

export const EffectsInspector: React.FC<EffectsInspectorProps> = ({
  layer,
  selectedFilter,
  activePreviewId,
  previewLayerId,
  busy,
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
