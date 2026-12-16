import React, { useEffect, useState } from "react";
import { FilterNode, LayerNode } from "../protocol";

interface BlurInspectorProps {
  layer: LayerNode | null;
  selectedFilter: FilterNode | null;
  activePreviewId: string | null;
  previewLayerId: string | null;
  busy: boolean;
  onStartPreview: (layerId: string, stdDevX: number, stdDevY: number) => void;
  onUpdatePreview: (stdDevX: number, stdDevY: number) => void;
  onCommitPreview: () => void;
  onAbortPreview: () => void;
  onReviseFilter: (
    layerId: string,
    filterId: string,
    stdDevX: number,
    stdDevY: number
  ) => void;
  onClearSelectedFilter: () => void;
}

export const BlurInspector: React.FC<BlurInspectorProps> = ({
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
  const [stdDevX, setStdDevX] = useState(4.5);
  const [stdDevY, setStdDevY] = useState(4.5);
  const [linked, setLinked] = useState(true);

  useEffect(() => {
    if (
      selectedFilter &&
      selectedFilter.operation === "gegl:gaussian-blur" &&
      !activePreviewId
    ) {
      const sx = selectedFilter.properties.stdDevX ?? 3.0;
      const sy = selectedFilter.properties.stdDevY ?? sx;
      setStdDevX(sx);
      setStdDevY(sy);
      setLinked(Math.abs(sx - sy) < 0.01);
    }
  }, [selectedFilter, activePreviewId]);

  const isPreviewing = activePreviewId !== null;
  const canEditLayer = layer !== null && layer.kind === "layer";

  const handleXChange = (val: number) => {
    const clamped = Math.max(0, Math.min(80, Math.round(val * 10) / 10));
    setStdDevX(clamped);
    const nextY = linked ? clamped : stdDevY;
    if (linked) setStdDevY(clamped);
    if (isPreviewing) {
      onUpdatePreview(clamped, nextY);
    }
  };

  const handleYChange = (val: number) => {
    const clamped = Math.max(0, Math.min(80, Math.round(val * 10) / 10));
    setStdDevY(clamped);
    if (isPreviewing) {
      onUpdatePreview(stdDevX, clamped);
    }
  };

  return (
    <section className="inspector-section" aria-label="Live Gaussian Blur">
      <div className="section-header">
        <h3 className="section-title">Live Gaussian Blur</h3>
        {selectedFilter && !isPreviewing && (
          <button
            type="button"
            className="text-btn"
            onClick={onClearSelectedFilter}
          >
            New blur
          </button>
        )}
      </div>

      {!canEditLayer ? (
        <p className="field-hint">
          Select a raster layer (e.g. Subject or Background) to preview or edit
          live Gaussian Blur.
        </p>
      ) : (
        <>
          <p className="field-hint">
            {isPreviewing
              ? `Live preview active on ${layer.name} (Escape cancels)`
              : selectedFilter
              ? `Revising ${selectedFilter.name} on ${layer.name}`
              : `Target: ${layer.name} (gegl:gaussian-blur)`}
          </p>

          <div className="control-row">
            <label htmlFor="blur-std-x" className="field-label">
              {linked ? "Radius" : "Radius X"}
            </label>
            <input
              id="blur-std-x"
              type="range"
              min={0}
              max={40}
              step={0.5}
              value={stdDevX}
              disabled={busy}
              onChange={(e) => handleXChange(parseFloat(e.target.value))}
            />
            <span className="value-readout tabular">{stdDevX.toFixed(1)} px</span>
          </div>

          {!linked && (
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
                value={stdDevY}
                disabled={busy}
                onChange={(e) => handleYChange(parseFloat(e.target.value))}
              />
              <span className="value-readout tabular">
                {stdDevY.toFixed(1)} px
              </span>
            </div>
          )}

          <div className="blur-actions">
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={linked}
                onChange={(e) => {
                  const next = e.target.checked;
                  setLinked(next);
                  if (next) {
                    setStdDevY(stdDevX);
                    if (isPreviewing) onUpdatePreview(stdDevX, stdDevX);
                  }
                }}
              />
              Link X/Y
            </label>

            {isPreviewing ? (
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
            ) : selectedFilter ? (
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() =>
                  onReviseFilter(layer.id, selectedFilter.id, stdDevX, stdDevY)
                }
              >
                Update Effect
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy || (previewLayerId !== null && previewLayerId !== layer.id)}
                onClick={() => onStartPreview(layer.id, stdDevX, stdDevY)}
              >
                Preview New Blur
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
};
