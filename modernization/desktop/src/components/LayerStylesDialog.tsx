import React, { useEffect, useRef, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { FolderOpen, Sparkle, Trash, X } from "@phosphor-icons/react";
import { ImportedLayerStyle, LayerNode, LayerStylesConfig, importAdobeStyles } from "../protocol";

interface LayerStylesDialogProps {
  open: boolean;
  layer: LayerNode | null;
  busy: boolean;
  onClose: () => void;
  onApply: (layerId: string, styles: LayerStylesConfig) => Promise<void>;
}

type StyleTab =
  | "dropShadow"
  | "outerGlow"
  | "stroke"
  | "innerShadow"
  | "innerGlow"
  | "bevel"
  | "colorOverlay"
  | "gradientOverlay";

const DEFAULT_STYLES: Required<LayerStylesConfig> = {
  globalLightAngle: 135,
  dropShadow: { enabled: false, blur: 18, distance: 10, opacity: 0.55, color: "#000000" },
  outerGlow: { enabled: false, radius: 16, opacity: 0.7, color: "#5EA3FF" },
  stroke: { enabled: false, size: 4, position: "outside", opacity: 1.0, color: "#FFFFFF" },
  innerShadow: { enabled: false, blur: 10, distance: 6, opacity: 0.55, color: "#000000" },
  innerGlow: { enabled: false, radius: 12, opacity: 0.6, color: "#FFFFFF" },
  bevel: { enabled: false, size: 6, opacity: 0.55 },
  colorOverlay: { enabled: false, opacity: 0.5, color: "#3B82F6" },
  gradientOverlay: { enabled: false, opacity: 0.65, angle: 90, startColor: "#3B82F6", endColor: "#A855F7" },
};

const STYLE_LABELS: Array<{ id: StyleTab; label: string }> = [
  { id: "dropShadow", label: "Drop Shadow" },
  { id: "outerGlow", label: "Outer Glow" },
  { id: "stroke", label: "Stroke" },
  { id: "innerShadow", label: "Inner Shadow" },
  { id: "innerGlow", label: "Inner Glow" },
  { id: "bevel", label: "Bevel & Emboss" },
  { id: "colorOverlay", label: "Color Overlay" },
  { id: "gradientOverlay", label: "Gradient Overlay" },
];

export const LayerStylesDialog: React.FC<LayerStylesDialogProps> = ({
  open,
  layer,
  busy,
  onClose,
  onApply,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [tab, setTab] = useState<StyleTab>("dropShadow");
  const [draft, setDraft] = useState<Required<LayerStylesConfig>>(DEFAULT_STYLES);
  const [importedAsl, setImportedAsl] = useState<ImportedLayerStyle[]>([]);
  const [aslNote, setAslNote] = useState<string | null>(null);

  const handleImportAsl = async () => {
    try {
      const picked = await openDialog({
        multiple: false,
        filters: [{ name: "Photoshop Layer Styles (.asl)", extensions: ["asl"] }],
      });
      if (!picked || Array.isArray(picked)) return;
      const list = await importAdobeStyles(picked);
      setImportedAsl(list);
      if (list[0]) {
        const s = list[0].styles;
        setDraft({
          globalLightAngle: s.globalLightAngle ?? 135,
          dropShadow: { ...DEFAULT_STYLES.dropShadow, ...s.dropShadow },
          outerGlow: { ...DEFAULT_STYLES.outerGlow, ...s.outerGlow },
          stroke: { ...DEFAULT_STYLES.stroke, ...s.stroke },
          innerShadow: { ...DEFAULT_STYLES.innerShadow, ...s.innerShadow },
          innerGlow: { ...DEFAULT_STYLES.innerGlow, ...s.innerGlow },
          bevel: { ...DEFAULT_STYLES.bevel, ...s.bevel },
          colorOverlay: { ...DEFAULT_STYLES.colorOverlay, ...s.colorOverlay },
          gradientOverlay: { ...DEFAULT_STYLES.gradientOverlay, ...s.gradientOverlay },
        });
        setAslNote(`Loaded ${list.length} .asl style(s)`);
      }
    } catch (e) {
      setAslNote(String(e));
    }
  };

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open) {
      const s = layer?.styles;
      setDraft({
        globalLightAngle: s?.globalLightAngle ?? 135,
        dropShadow: { ...DEFAULT_STYLES.dropShadow, ...s?.dropShadow },
        outerGlow: { ...DEFAULT_STYLES.outerGlow, ...s?.outerGlow },
        stroke: { ...DEFAULT_STYLES.stroke, ...s?.stroke },
        innerShadow: { ...DEFAULT_STYLES.innerShadow, ...s?.innerShadow },
        innerGlow: { ...DEFAULT_STYLES.innerGlow, ...s?.innerGlow },
        bevel: { ...DEFAULT_STYLES.bevel, ...s?.bevel },
        colorOverlay: { ...DEFAULT_STYLES.colorOverlay, ...s?.colorOverlay },
        gradientOverlay: { ...DEFAULT_STYLES.gradientOverlay, ...s?.gradientOverlay },
      });
      if (!el.open) el.showModal();
    } else if (el.open) {
      el.close();
    }
  }, [open, layer?.id, layer?.styles]);

  if (!open || !layer) return null;

  const updateSection = <K extends StyleTab>(key: K, patch: Partial<Required<LayerStylesConfig>[K]>) => {
    setDraft((prev) => ({
      ...prev,
      [key]: { ...prev[key], ...patch },
    }));
  };

  const handleClearAll = () => {
    const cleared: Required<LayerStylesConfig> = {
      ...DEFAULT_STYLES,
      globalLightAngle: draft.globalLightAngle,
    };
    setDraft(cleared);
    setAslNote("Styles cleared in draft — click Apply Layer Styles to commit");
  };

  return (
    <dialog
      ref={dialogRef}
      className="native-dialog"
      style={{ width: 640, maxWidth: "calc(100vw - 32px)" }}
      aria-labelledby="layer-styles-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="dialog-header">
        <h2 id="layer-styles-title" className="dialog-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Sparkle size={17} weight="duotone" aria-hidden="true" />
          Layer Styles (fx) — {layer.name}
        </h2>
        <button
          type="button"
          className="icon-btn"
          aria-label="Close Layer Styles dialog"
          onClick={onClose}
        >
          <X size={15} aria-hidden="true" />
        </button>
      </div>

      <div className="dialog-body" style={{ display: "grid", gridTemplateColumns: "196px 1fr", gap: 16 }}>
        {/* Left FX Checklist */}
        <div style={{ display: "flex", flexDirection: "column", gap: 4, borderRight: "1px solid var(--border-subtle)", paddingRight: 12 }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: "var(--ink-secondary)", textTransform: "uppercase", marginBottom: 4 }}>
            Effects Stack
          </div>
          {STYLE_LABELS.map((item) => {
            const enabled = draft[item.id].enabled;
            return (
              <div
                key={item.id}
                className={`fx-list-row ${tab === item.id ? "is-selected" : ""}`}
              >
                <input
                  type="checkbox"
                  checked={enabled}
                  aria-label={`Enable ${item.label}`}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => {
                    updateSection(item.id, { enabled: e.target.checked } as Partial<Required<LayerStylesConfig>[typeof item.id]>);
                    if (e.target.checked) setTab(item.id);
                  }}
                />
                <button
                  type="button"
                  className="fx-list-tab-btn"
                  aria-pressed={tab === item.id}
                  onClick={() => setTab(item.id)}
                >
                  {item.label}
                </button>
              </div>
            );
          })}

          <div style={{ marginTop: 12, paddingTop: 10, borderTop: "1px solid var(--border-subtle)" }}>
            <label className="field-label" style={{ display: "flex", justifyContent: "space-between", fontSize: 11 }}>
              <span>Global Light</span>
              <span className="tabular">{Math.round(draft.globalLightAngle)}°</span>
            </label>
            <input
              type="range"
              min={0}
              max={360}
              value={draft.globalLightAngle}
              onChange={(e) => setDraft((p) => ({ ...p, globalLightAngle: Number(e.target.value) }))}
              style={{ width: "100%" }}
            />
          </div>

          <div style={{ marginTop: 10, paddingTop: 10, borderTop: "1px solid var(--border-subtle)", display: "flex", flexDirection: "column", gap: 6 }}>
            <button type="button" className="btn btn-secondary btn-xs" onClick={() => void handleImportAsl()}>
              <FolderOpen size={11} /> Import .asl Styles…
            </button>
            {aslNote && <span style={{ fontSize: 10.5, color: "var(--accent-blue)" }}>{aslNote}</span>}
            {importedAsl.length > 0 && (
              <div style={{ display: "flex", flexDirection: "column", gap: 3, maxHeight: 110, overflowY: "auto" }}>
                {importedAsl.map((st, idx) => (
                  <button
                    key={`${st.name}-${idx}`}
                    type="button"
                    className="btn btn-secondary btn-xs"
                    style={{ textAlign: "left", justifyContent: "flex-start" }}
                    onClick={() => {
                      const s = st.styles;
                      setDraft({
                        globalLightAngle: s.globalLightAngle ?? 135,
                        dropShadow: { ...DEFAULT_STYLES.dropShadow, ...s.dropShadow },
                        outerGlow: { ...DEFAULT_STYLES.outerGlow, ...s.outerGlow },
                        stroke: { ...DEFAULT_STYLES.stroke, ...s.stroke },
                        innerShadow: { ...DEFAULT_STYLES.innerShadow, ...s.innerShadow },
                        innerGlow: { ...DEFAULT_STYLES.innerGlow, ...s.innerGlow },
                        bevel: { ...DEFAULT_STYLES.bevel, ...s.bevel },
                        colorOverlay: { ...DEFAULT_STYLES.colorOverlay, ...s.colorOverlay },
                        gradientOverlay: { ...DEFAULT_STYLES.gradientOverlay, ...s.gradientOverlay },
                      });
                    }}
                  >
                    {st.name}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right Parameter Editor */}
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <strong style={{ fontSize: 13 }}>{STYLE_LABELS.find((s) => s.id === tab)?.label}</strong>
            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
              <input
                type="checkbox"
                checked={draft[tab].enabled}
                onChange={(e) =>
                  updateSection(tab, { enabled: e.target.checked } as Partial<Required<LayerStylesConfig>[typeof tab]>)
                }
              />
              Enabled
            </label>
          </div>

          {tab === "dropShadow" && (
            <>
              <div className="form-row-inline">
                <span className="field-label">Color</span>
                <input type="color" value={draft.dropShadow.color} onChange={(e) => updateSection("dropShadow", { color: e.target.value, enabled: true })} />
              </div>
              <div className="slider-field">
                <label><span>Opacity</span><span className="tabular">{Math.round(draft.dropShadow.opacity * 100)}%</span></label>
                <input type="range" min={0} max={1} step={0.01} value={draft.dropShadow.opacity} onChange={(e) => updateSection("dropShadow", { opacity: Number(e.target.value), enabled: true })} />
              </div>
              <div className="slider-field">
                <label><span>Distance</span><span className="tabular">{draft.dropShadow.distance} px</span></label>
                <input type="range" min={0} max={100} value={draft.dropShadow.distance} onChange={(e) => updateSection("dropShadow", { distance: Number(e.target.value), enabled: true })} />
              </div>
              <div className="slider-field">
                <label><span>Blur Size</span><span className="tabular">{draft.dropShadow.blur} px</span></label>
                <input type="range" min={0} max={80} value={draft.dropShadow.blur} onChange={(e) => updateSection("dropShadow", { blur: Number(e.target.value), enabled: true })} />
              </div>
            </>
          )}

          {tab === "outerGlow" && (
            <>
              <div className="form-row-inline">
                <span className="field-label">Glow Color</span>
                <input type="color" value={draft.outerGlow.color} onChange={(e) => updateSection("outerGlow", { color: e.target.value, enabled: true })} />
              </div>
              <div className="slider-field">
                <label><span>Opacity</span><span className="tabular">{Math.round(draft.outerGlow.opacity * 100)}%</span></label>
                <input type="range" min={0} max={1} step={0.01} value={draft.outerGlow.opacity} onChange={(e) => updateSection("outerGlow", { opacity: Number(e.target.value), enabled: true })} />
              </div>
              <div className="slider-field">
                <label><span>Spread Radius</span><span className="tabular">{draft.outerGlow.radius} px</span></label>
                <input type="range" min={1} max={80} value={draft.outerGlow.radius} onChange={(e) => updateSection("outerGlow", { radius: Number(e.target.value), enabled: true })} />
              </div>
            </>
          )}

          {tab === "stroke" && (
            <>
              <div className="form-row-inline">
                <span className="field-label">Stroke Color</span>
                <input type="color" value={draft.stroke.color} onChange={(e) => updateSection("stroke", { color: e.target.value, enabled: true })} />
              </div>
              <div className="form-row-inline">
                <span className="field-label">Position</span>
                <select
                  className="select-input"
                  value={draft.stroke.position}
                  onChange={(e) => updateSection("stroke", { position: e.target.value as "outside" | "inside" | "center", enabled: true })}
                >
                  <option value="outside">Outside</option>
                  <option value="center">Center</option>
                  <option value="inside">Inside</option>
                </select>
              </div>
              <div className="slider-field">
                <label><span>Size</span><span className="tabular">{draft.stroke.size} px</span></label>
                <input type="range" min={1} max={48} value={draft.stroke.size} onChange={(e) => updateSection("stroke", { size: Number(e.target.value), enabled: true })} />
              </div>
              <div className="slider-field">
                <label><span>Opacity</span><span className="tabular">{Math.round(draft.stroke.opacity * 100)}%</span></label>
                <input type="range" min={0} max={1} step={0.01} value={draft.stroke.opacity} onChange={(e) => updateSection("stroke", { opacity: Number(e.target.value), enabled: true })} />
              </div>
            </>
          )}

          {tab === "innerShadow" && (
            <>
              <div className="form-row-inline">
                <span className="field-label">Color</span>
                <input type="color" value={draft.innerShadow.color} onChange={(e) => updateSection("innerShadow", { color: e.target.value, enabled: true })} />
              </div>
              <div className="slider-field">
                <label><span>Opacity</span><span className="tabular">{Math.round(draft.innerShadow.opacity * 100)}%</span></label>
                <input type="range" min={0} max={1} step={0.01} value={draft.innerShadow.opacity} onChange={(e) => updateSection("innerShadow", { opacity: Number(e.target.value), enabled: true })} />
              </div>
              <div className="slider-field">
                <label><span>Distance</span><span className="tabular">{draft.innerShadow.distance} px</span></label>
                <input type="range" min={0} max={60} value={draft.innerShadow.distance} onChange={(e) => updateSection("innerShadow", { distance: Number(e.target.value), enabled: true })} />
              </div>
              <div className="slider-field">
                <label><span>Blur Size</span><span className="tabular">{draft.innerShadow.blur} px</span></label>
                <input type="range" min={0} max={60} value={draft.innerShadow.blur} onChange={(e) => updateSection("innerShadow", { blur: Number(e.target.value), enabled: true })} />
              </div>
            </>
          )}

          {tab === "innerGlow" && (
            <>
              <div className="form-row-inline">
                <span className="field-label">Glow Color</span>
                <input type="color" value={draft.innerGlow.color} onChange={(e) => updateSection("innerGlow", { color: e.target.value, enabled: true })} />
              </div>
              <div className="slider-field">
                <label><span>Opacity</span><span className="tabular">{Math.round(draft.innerGlow.opacity * 100)}%</span></label>
                <input type="range" min={0} max={1} step={0.01} value={draft.innerGlow.opacity} onChange={(e) => updateSection("innerGlow", { opacity: Number(e.target.value), enabled: true })} />
              </div>
              <div className="slider-field">
                <label><span>Choke / Radius</span><span className="tabular">{draft.innerGlow.radius} px</span></label>
                <input type="range" min={1} max={64} value={draft.innerGlow.radius} onChange={(e) => updateSection("innerGlow", { radius: Number(e.target.value), enabled: true })} />
              </div>
            </>
          )}

          {tab === "bevel" && (
            <>
              <div className="slider-field">
                <label><span>Depth / Size</span><span className="tabular">{draft.bevel.size} px</span></label>
                <input type="range" min={1} max={32} value={draft.bevel.size} onChange={(e) => updateSection("bevel", { size: Number(e.target.value), enabled: true })} />
              </div>
              <div className="slider-field">
                <label><span>Intensity</span><span className="tabular">{Math.round(draft.bevel.opacity * 100)}%</span></label>
                <input type="range" min={0} max={1} step={0.01} value={draft.bevel.opacity} onChange={(e) => updateSection("bevel", { opacity: Number(e.target.value), enabled: true })} />
              </div>
            </>
          )}

          {tab === "colorOverlay" && (
            <>
              <div className="form-row-inline">
                <span className="field-label">Tint Color</span>
                <input type="color" value={draft.colorOverlay.color} onChange={(e) => updateSection("colorOverlay", { color: e.target.value, enabled: true })} />
              </div>
              <div className="slider-field">
                <label><span>Opacity</span><span className="tabular">{Math.round(draft.colorOverlay.opacity * 100)}%</span></label>
                <input type="range" min={0} max={1} step={0.01} value={draft.colorOverlay.opacity} onChange={(e) => updateSection("colorOverlay", { opacity: Number(e.target.value), enabled: true })} />
              </div>
            </>
          )}

          {tab === "gradientOverlay" && (
            <>
              <div className="form-row-inline">
                <span className="field-label">Start → End</span>
                <div style={{ display: "flex", gap: 8 }}>
                  <input type="color" value={draft.gradientOverlay.startColor} onChange={(e) => updateSection("gradientOverlay", { startColor: e.target.value, enabled: true })} />
                  <input type="color" value={draft.gradientOverlay.endColor} onChange={(e) => updateSection("gradientOverlay", { endColor: e.target.value, enabled: true })} />
                </div>
              </div>
              <div className="slider-field">
                <label><span>Angle</span><span className="tabular">{draft.gradientOverlay.angle}°</span></label>
                <input type="range" min={0} max={360} value={draft.gradientOverlay.angle} onChange={(e) => updateSection("gradientOverlay", { angle: Number(e.target.value), enabled: true })} />
              </div>
              <div className="slider-field">
                <label><span>Opacity</span><span className="tabular">{Math.round(draft.gradientOverlay.opacity * 100)}%</span></label>
                <input type="range" min={0} max={1} step={0.01} value={draft.gradientOverlay.opacity} onChange={(e) => updateSection("gradientOverlay", { opacity: Number(e.target.value), enabled: true })} />
              </div>
            </>
          )}
        </div>
      </div>

      <div className="dialog-footer" style={{ justifyContent: "space-between" }}>
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={handleClearAll}>
          <Trash size={14} aria-hidden="true" /> Clear Draft
        </button>
        <div style={{ display: "flex", gap: 8 }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={async () => {
              await onApply(layer.id, draft);
              onClose();
            }}
          >
            {busy ? "Rendering…" : "Apply Layer Styles"}
          </button>
        </div>
      </div>
    </dialog>
  );
};
