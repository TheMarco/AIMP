import React, { useEffect, useState } from "react";
import { LayerNode } from "../protocol";

interface LinkLayerInspectorProps {
  layer: LayerNode;
  busy: boolean;
  onSetTransform: (
    layerId: string,
    scaleX: number,
    scaleY: number,
    allowResample: boolean
  ) => void;
  onRepairLink: (layerId: string) => void;
}

export const LinkLayerInspector: React.FC<LinkLayerInspectorProps> = ({
  layer,
  busy,
  onSetTransform,
  onRepairLink,
}) => {
  const isLink = layer.kind === "link" && !!layer.link;
  const initialPct = isLink
    ? Math.round((layer.link?.scaleX ?? 1) * 100)
    : 100;
  const [scalePct, setScalePct] = useState(initialPct);

  useEffect(() => {
    setScalePct(isLink ? Math.round((layer.link?.scaleX ?? 1) * 100) : 100);
  }, [layer.id, isLink, layer.link?.scaleX]);

  if (!isLink && layer.kind !== "layer") return null;

  return (
    <section className="inspector-section" aria-label="Transform and Linked Source">
      <div className="section-header">
        <h3 className="section-title">
          {isLink ? "Retained Linked Asset (A04)" : "Raster Scale"}
        </h3>
        {isLink && (
          <span className={`target-chip ${layer.link?.broken ? "is-mask" : ""}`}>
            {layer.link?.broken ? "Broken Link" : "Retained"}
          </span>
        )}
      </div>

      {isLink && layer.link && (
        <div className="meta-dim tabular" style={{ marginBottom: 6 }}>
          <div style={{ overflow: "hidden", textOverflow: "ellipsis" }} title={layer.link.path}>
            Source: {layer.link.path || "Embedded"}
          </div>
          <div>
            Original: {layer.link.originalWidth}×{layer.link.originalHeight} px · Current:{" "}
            {Math.round(layer.link.scaleX * 100)}%
          </div>
        </div>
      )}

      <div className="control-row">
        <label htmlFor="transform-scale-pct" className="field-label">
          Scale
        </label>
        <input
          id="transform-scale-pct"
          type="range"
          min={10}
          max={250}
          step={5}
          value={scalePct}
          disabled={busy}
          onChange={(e) => setScalePct(parseInt(e.target.value, 10))}
        />
        <span className="value-readout tabular">{scalePct}%</span>
      </div>

      <div className="blur-actions" style={{ marginTop: 6 }}>
        {isLink ? (
          <>
            <div className="btn-group">
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy}
                onClick={() => {
                  setScalePct(20);
                  onSetTransform(layer.id, 0.2, 0.2, false);
                }}
              >
                20%
              </button>
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy}
                onClick={() => {
                  setScalePct(100);
                  onSetTransform(layer.id, 1.0, 1.0, false);
                }}
              >
                100%
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={() => onRepairLink(layer.id)}
              >
                Relink…
              </button>
            </div>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() =>
                onSetTransform(layer.id, scalePct / 100, scalePct / 100, false)
              }
            >
              Apply Scale
            </button>
          </>
        ) : (
          <button
            type="button"
            className="btn btn-secondary"
            disabled={busy || scalePct === 100}
            title="Plain raster layers resample pixels directly"
            onClick={() =>
              onSetTransform(layer.id, scalePct / 100, scalePct / 100, true)
            }
          >
            Resample Copy ({scalePct}%)
          </button>
        )}
      </div>
    </section>
  );
};
