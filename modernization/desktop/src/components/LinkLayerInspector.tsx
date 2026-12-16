import React, { useEffect, useState } from "react";
import { LayerNode } from "../protocol";
import { StudioSlider } from "./StudioSlider";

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

  const controls = (
    <>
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

      <StudioSlider
        id="transform-scale-pct"
        label="Scale"
        min={10}
        max={250}
        step={5}
        defaultValue={100}
        unit="%"
        value={scalePct}
        disabled={busy}
        onChange={(v) => setScalePct(Math.round(v))}
      />

      <div className="blur-actions" style={{ marginTop: 8 }}>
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
    </>
  );

  if (!isLink) {
    return (
      <details className="studio-disclosure">
        <summary>Transform &amp; Raster Scale</summary>
        <div className="studio-disclosure-body">{controls}</div>
      </details>
    );
  }

  return (
    <section className="inspector-section" aria-label="Retained Linked Asset">
      <div className="section-header">
        <h3 className="section-title">Retained Linked Asset (A04)</h3>
        <span className={`target-chip ${layer.link?.broken ? "is-mask" : ""}`}>
          {layer.link?.broken ? "Broken Link" : "Retained"}
        </span>
      </div>
      {controls}
    </section>
  );
};
