import React, { useEffect, useState } from "react";
import { SplitHorizontal } from "@phosphor-icons/react";
import {
  FilterNode,
  FilterProperties,
  HistogramResult,
  LayerNode,
  SupportedFilterOp,
} from "../protocol";
import { StudioSlider } from "./StudioSlider";

interface EffectsInspectorProps {
  layer: LayerNode | null;
  selectedFilter: FilterNode | null;
  activePreviewId: string | null;
  previewLayerId: string | null;
  splitCompareActive?: boolean;
  histogram: HistogramResult | null;
  busy: boolean;
  onRefreshHistogram: () => void;
  onToggleSplitCompare?: () => void;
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

type EffectCategory = "color" | "optics";

const OP_META: Record<
  SupportedFilterOp,
  { label: string; shortLabel: string; category: EffectCategory; defaults: FilterProperties }
> = {
  "gegl:exposure": {
    label: "Exposure",
    shortLabel: "Exposure",
    category: "color",
    defaults: { exposure: 0.4, blackLevel: 0.0 },
  },
  "gegl:color-temperature": {
    label: "White Balance",
    shortLabel: "Temp",
    category: "color",
    defaults: { originalTemp: 6500, intendedTemp: 7600 },
  },
  "gegl:hue-chroma": {
    label: "Hue & Chroma",
    shortLabel: "HSL",
    category: "color",
    defaults: { hue: 0, chroma: 18, lightness: 0 },
  },
  "gegl:shadows-highlights": {
    label: "Shadows & Highlights",
    shortLabel: "Tone",
    category: "color",
    defaults: { shadows: 24, highlights: -18, whitepoint: 0, radius: 100 },
  },
  "gimp:curves": {
    label: "Tone Curve",
    shortLabel: "Curves",
    category: "color",
    defaults: { channel: "value", points: DEFAULT_CURVE },
  },
  "gegl:levels": {
    label: "Levels",
    shortLabel: "Levels",
    category: "color",
    defaults: { inLow: 0.0, inHigh: 1.0, outLow: 0.0, outHigh: 1.0 },
  },
  "gegl:gaussian-blur": {
    label: "Gaussian Blur",
    shortLabel: "Blur",
    category: "optics",
    defaults: { stdDevX: 4.5, stdDevY: 4.5 },
  },
  "gegl:dropshadow": {
    label: "Drop Shadow",
    shortLabel: "Shadow",
    category: "optics",
    defaults: { x: 8, y: 10, radius: 16, opacity: 0.55 },
  },
  "gegl:unsharp-mask": {
    label: "Sharpen",
    shortLabel: "Sharpen",
    category: "optics",
    defaults: { stdDev: 3.0, scale: 0.8, threshold: 0.0 },
  },
  "gegl:vignette": {
    label: "Lens Vignette",
    shortLabel: "Vignette",
    category: "optics",
    defaults: { radius: 1.05, softness: 0.72, gamma: 2.0, proportion: 1.0 },
  },
};

const COLOR_OPS: SupportedFilterOp[] = [
  "gegl:exposure",
  "gegl:color-temperature",
  "gegl:hue-chroma",
  "gegl:shadows-highlights",
  "gimp:curves",
  "gegl:levels",
];

const OPTICS_OPS: SupportedFilterOp[] = [
  "gegl:gaussian-blur",
  "gegl:dropshadow",
  "gegl:unsharp-mask",
  "gegl:vignette",
];

function renderEffectThumb(op: SupportedFilterOp): React.ReactNode {
  switch (op) {
    case "gegl:exposure":
      return (
        <svg viewBox="0 0 36 22" className="fx-thumb-svg" aria-hidden="true">
          <defs>
            <linearGradient id="fxExpBg" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#141820" />
              <stop offset="100%" stopColor="#F5D99B" stopOpacity="0.48" />
            </linearGradient>
          </defs>
          <rect x="2" y="2" width="32" height="18" rx="4" fill="url(#fxExpBg)" />
          <circle cx="18" cy="11" r="4" fill="#FFD37B" />
          <g stroke="#FFE5B0" strokeWidth="1.2" strokeLinecap="round">
            <line x1="18" y1="4" x2="18" y2="5.6" />
            <line x1="18" y1="16.4" x2="18" y2="18" />
            <line x1="11" y1="11" x2="12.6" y2="11" />
            <line x1="23.4" y1="11" x2="25" y2="11" />
          </g>
        </svg>
      );
    case "gegl:color-temperature":
      return (
        <svg viewBox="0 0 36 22" className="fx-thumb-svg" aria-hidden="true">
          <defs>
            <linearGradient id="fxTempG" x1="0%" y1="0%" x2="100%" y2="0%">
              <stop offset="0%" stopColor="#3B8BFF" />
              <stop offset="50%" stopColor="#EBF2FA" />
              <stop offset="100%" stopColor="#FF9B42" />
            </linearGradient>
          </defs>
          <rect x="2" y="2" width="32" height="18" rx="4" fill="url(#fxTempG)" fillOpacity="0.82" />
          <circle cx="22" cy="11" r="3.4" fill="#FFFFFF" stroke="#181C24" strokeWidth="1.2" />
        </svg>
      );
    case "gegl:hue-chroma":
      return (
        <svg viewBox="0 0 36 22" className="fx-thumb-svg" aria-hidden="true">
          <defs>
            <linearGradient id="fxHueG" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#FF5F7E" />
              <stop offset="35%" stopColor="#F8C54A" />
              <stop offset="68%" stopColor="#34D399" />
              <stop offset="100%" stopColor="#60A5FA" />
            </linearGradient>
          </defs>
          <rect x="2" y="2" width="32" height="18" rx="4" fill="url(#fxHueG)" fillOpacity="0.84" />
          <circle cx="13" cy="11" r="4.5" fill="rgba(255,255,255,0.28)" stroke="#FFFFFF" strokeWidth="1.1" />
          <circle cx="22" cy="11" r="4.5" fill="rgba(16,20,28,0.28)" stroke="#FFFFFF" strokeWidth="1.1" />
        </svg>
      );
    case "gegl:shadows-highlights":
      return (
        <svg viewBox="0 0 36 22" className="fx-thumb-svg" aria-hidden="true">
          <rect x="2" y="2" width="32" height="18" rx="4" fill="#181C24" />
          <path d="M18 2 H30 A4 4 0 0 1 34 6 V16 A4 4 0 0 1 30 20 H18 Z" fill="#DCE5F2" fillOpacity="0.86" />
          <circle cx="18" cy="11" r="5.2" fill="none" stroke="#60A5FA" strokeWidth="1.4" />
          <path d="M18 5.8 A5.2 5.2 0 0 0 18 16.2 Z" fill="#E6EEF9" />
        </svg>
      );
    case "gimp:curves":
      return (
        <svg viewBox="0 0 36 22" className="fx-thumb-svg" aria-hidden="true">
          <rect x="2" y="2" width="32" height="18" rx="4" fill="rgba(24, 30, 42, 0.72)" />
          <line x1="5" y1="17" x2="31" y2="5" stroke="rgba(255,255,255,0.22)" strokeWidth="1" />
          <path d="M5 17 C 13 16, 18 5, 31 5" fill="none" stroke="#64A8FF" strokeWidth="2" strokeLinecap="round" />
          <circle cx="18" cy="10.2" r="2.3" fill="#FFFFFF" stroke="#2E7CF6" strokeWidth="1.1" />
        </svg>
      );
    case "gegl:levels":
      return (
        <svg viewBox="0 0 36 22" className="fx-thumb-svg" aria-hidden="true">
          <rect x="2" y="2" width="32" height="18" rx="4" fill="rgba(24, 30, 42, 0.72)" />
          <path d="M5 18 L9 18 L13 9 L18 5 L23 11 L28 18 L31 18 Z" fill="rgba(94,163,255,0.52)" stroke="#91BFFF" strokeWidth="1.1" />
        </svg>
      );
    case "gegl:gaussian-blur":
      return (
        <svg viewBox="0 0 36 22" className="fx-thumb-svg" aria-hidden="true">
          <defs>
            <radialGradient id="fxBlurG" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#9FD0FF" stopOpacity="1" />
              <stop offset="55%" stopColor="#4C95FF" stopOpacity="0.48" />
              <stop offset="100%" stopColor="#4C95FF" stopOpacity="0" />
            </radialGradient>
          </defs>
          <rect x="2" y="2" width="32" height="18" rx="4" fill="rgba(20, 26, 38, 0.78)" />
          <circle cx="18" cy="11" r="8.5" fill="url(#fxBlurG)" />
        </svg>
      );
    case "gegl:dropshadow":
      return (
        <svg viewBox="0 0 36 22" className="fx-thumb-svg" aria-hidden="true">
          <rect x="2" y="2" width="32" height="18" rx="4" fill="rgba(26, 32, 44, 0.7)" />
          <rect x="13" y="8" width="13" height="9" rx="2.5" fill="rgba(0,0,0,0.72)" />
          <rect x="10" y="5" width="13" height="9" rx="2.5" fill="#E2EEFF" stroke="#5EA3FF" strokeWidth="1.1" />
        </svg>
      );
    case "gegl:unsharp-mask":
      return (
        <svg viewBox="0 0 36 22" className="fx-thumb-svg" aria-hidden="true">
          <rect x="2" y="2" width="32" height="18" rx="4" fill="rgba(20, 28, 36, 0.78)" />
          <polygon points="18,4 27,17 9,17" fill="none" stroke="#6CE5B1" strokeWidth="1.7" strokeLinejoin="round" />
          <polygon points="18,8.5 22.5,15 13.5,15" fill="rgba(108,229,177,0.34)" />
        </svg>
      );
    case "gegl:vignette":
      return (
        <svg viewBox="0 0 36 22" className="fx-thumb-svg" aria-hidden="true">
          <defs>
            <radialGradient id="fxVigG" cx="50%" cy="50%" r="55%">
              <stop offset="0%" stopColor="#EAEFF8" stopOpacity="0.92" />
              <stop offset="65%" stopColor="#6E7C94" stopOpacity="0.5" />
              <stop offset="100%" stopColor="#080A0F" stopOpacity="0.96" />
            </radialGradient>
          </defs>
          <rect x="2" y="2" width="32" height="18" rx="4" fill="url(#fxVigG)" />
        </svg>
      );
  }
}

function isSupportedOp(op: string): op is SupportedFilterOp {
  return op in OP_META;
}

const GRADIENT_TEMP =
  "linear-gradient(90deg, #2B7FFF 0%, #86B7FF 30%, #E7EEF8 50%, #FFC978 72%, #FF7A2F 100%)";
const GRADIENT_HUE =
  "linear-gradient(90deg, #00E5FF 0%, #3B82F6 17%, #A855F7 33%, #F43F5E 50%, #F59E0B 67%, #22C55E 83%, #00E5FF 100%)";
const GRADIENT_CHROMA =
  "linear-gradient(90deg, #525866 0%, #7B8599 42%, #52A8FF 74%, #FF5E7E 100%)";
const GRADIENT_LUMA =
  "linear-gradient(90deg, #12151C 0%, #6E7685 50%, #F4F7FC 100%)";
const GRADIENT_SHADOWS =
  "linear-gradient(90deg, #0B0D12 0%, #3A4252 50%, #B8C4D8 100%)";
const GRADIENT_HIGHLIGHTS =
  "linear-gradient(90deg, #4B5568 0%, #A9B4C7 50%, #FFFFFF 100%)";

export const EffectsInspector: React.FC<EffectsInspectorProps> = ({
  layer,
  selectedFilter,
  activePreviewId,
  previewLayerId,
  splitCompareActive = false,
  histogram,
  busy,
  onRefreshHistogram,
  onToggleSplitCompare,
  onStartPreview,
  onUpdatePreview,
  onCommitPreview,
  onAbortPreview,
  onReviseFilter,
  onClearSelectedFilter,
}) => {
  const [category, setCategory] = useState<EffectCategory>("color");
  const [op, setOp] = useState<SupportedFilterOp>("gegl:exposure");
  const [props, setProps] = useState<FilterProperties>(
    OP_META["gegl:exposure"].defaults
  );
  const [linkedBlur, setLinkedBlur] = useState(true);
  const [comparing, setComparing] = useState(false);
  const [dragPtIdx, setDragPtIdx] = useState<number | null>(null);

  useEffect(() => {
    if (selectedFilter && isSupportedOp(selectedFilter.operation) && !activePreviewId) {
      const targetOp = selectedFilter.operation;
      setOp(targetOp);
      setCategory(OP_META[targetOp].category);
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
  const canEditLayer = layer !== null && layer.kind !== "group";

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
      case "gegl:dropshadow":
        return { x: 0, y: 0, radius: 0, opacity: 0 };
      case "gegl:hue-chroma":
        return { hue: 0, chroma: 0, lightness: 0 };
      case "gegl:color-temperature":
        return { originalTemp: 6500, intendedTemp: 6500 };
      case "gegl:shadows-highlights":
        return { shadows: 0, highlights: 0, whitepoint: 0, radius: 100 };
      case "gegl:vignette":
        return { radius: 3.0, softness: 1.0, gamma: 2.0, proportion: 1.0 };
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

  const visibleOps = category === "color" ? COLOR_OPS : OPTICS_OPS;

  return (
    <section className="inspector-section" aria-label="Effects and Filters">
      <div className="section-header">
        <h3 className="section-title">Color &amp; Effects</h3>
        <div className="fx-cat-switch" role="tablist" aria-label="Effect categories">
          <button
            type="button"
            role="tab"
            aria-selected={category === "color"}
            className={`fx-cat-btn ${category === "color" ? "is-active" : ""}`}
            disabled={isPreviewing}
            onClick={() => {
              setCategory("color");
              if (!COLOR_OPS.includes(op)) handleOpSelect("gegl:exposure");
            }}
          >
            Color
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={category === "optics"}
            className={`fx-cat-btn ${category === "optics" ? "is-active" : ""}`}
            disabled={isPreviewing}
            onClick={() => {
              setCategory("optics");
              if (!OPTICS_OPS.includes(op)) handleOpSelect("gegl:gaussian-blur");
            }}
          >
            Optics
          </button>
        </div>
      </div>

      {!canEditLayer ? (
        <p className="field-hint">
          Select a layer, text, or shape to grade color or preview live non-destructive effects.
        </p>
      ) : (
        <>
          <div
            className={`effect-visual-grid ${category === "optics" ? "is-optics" : ""}`}
            role="group"
            aria-label="Choose live effect"
          >
            {visibleOps.map((id) => (
              <button
                key={id}
                type="button"
                className={`effect-card ${op === id ? "is-active" : ""}`}
                aria-pressed={op === id}
                disabled={busy || isPreviewing}
                onClick={() => handleOpSelect(id)}
              >
                {renderEffectThumb(id)}
                <span>{OP_META[id].shortLabel}</span>
              </button>
            ))}
          </div>

          <div className="fx-status-row">
            <p className="field-hint">
              {isPreviewing
                ? `Live on ${layer.name} · ${comparing ? "Original" : "\\ splits · Esc cancels"}`
                : selectedFilter
                ? `Revising ${selectedFilter.name} on ${layer.name}`
                : `${OP_META[op].label} · Non-destructive`}
            </p>
            {selectedFilter && !isPreviewing && (
              <button
                type="button"
                className="text-btn"
                onClick={() => {
                  onClearSelectedFilter();
                  setProps({ ...OP_META[op].defaults });
                }}
              >
                New
              </button>
            )}
          </div>

          {op === "gegl:exposure" && (
            <div className="slider-stack">
              <StudioSlider
                id="exp-stops"
                label="Exposure"
                min={-3.0}
                max={3.0}
                step={0.05}
                defaultValue={0}
                trackGradient={GRADIENT_LUMA}
                value={Number(props.exposure ?? 0)}
                formatValue={(v) => `${v >= 0 ? "+" : ""}${v.toFixed(2)} EV`}
                disabled={busy}
                onChange={(v) => updateProp({ exposure: v })}
              />
              <StudioSlider
                id="exp-black"
                label="Black Level"
                min={-0.1}
                max={0.1}
                step={0.005}
                defaultValue={0}
                trackGradient={GRADIENT_SHADOWS}
                value={Number(props.blackLevel ?? 0)}
                formatValue={(v) => v.toFixed(3)}
                disabled={busy}
                onChange={(v) => updateProp({ blackLevel: v })}
              />
            </div>
          )}

          {op === "gegl:color-temperature" && (
            <div className="slider-stack">
              <StudioSlider
                id="wb-intended"
                label="Temperature"
                min={2000}
                max={14000}
                step={50}
                defaultValue={6500}
                trackGradient={GRADIENT_TEMP}
                value={Number(props.intendedTemp ?? 6500)}
                formatValue={(v) => `${Math.round(v)}K`}
                disabled={busy}
                onChange={(v) => updateProp({ intendedTemp: v })}
              />
              <StudioSlider
                id="wb-original"
                label="Source White"
                min={2000}
                max={14000}
                step={50}
                defaultValue={6500}
                compact
                value={Number(props.originalTemp ?? 6500)}
                formatValue={(v) => `${Math.round(v)}K`}
                disabled={busy}
                onChange={(v) => updateProp({ originalTemp: v })}
              />
            </div>
          )}

          {op === "gegl:hue-chroma" && (
            <div className="slider-stack">
              <StudioSlider
                id="hsl-hue"
                label="Hue Shift"
                min={-180}
                max={180}
                step={1}
                defaultValue={0}
                trackGradient={GRADIENT_HUE}
                value={Number(props.hue ?? 0)}
                formatValue={(v) => `${v >= 0 ? "+" : ""}${Math.round(v)}°`}
                disabled={busy}
                onChange={(v) => updateProp({ hue: v })}
              />
              <StudioSlider
                id="hsl-chroma"
                label="Saturation"
                min={-100}
                max={100}
                step={1}
                defaultValue={0}
                trackGradient={GRADIENT_CHROMA}
                value={Number(props.chroma ?? 0)}
                formatValue={(v) => `${v >= 0 ? "+" : ""}${Math.round(v)}`}
                disabled={busy}
                onChange={(v) => updateProp({ chroma: v })}
              />
              <StudioSlider
                id="hsl-lightness"
                label="Lightness"
                min={-100}
                max={100}
                step={1}
                defaultValue={0}
                trackGradient={GRADIENT_LUMA}
                value={Number(props.lightness ?? 0)}
                formatValue={(v) => `${v >= 0 ? "+" : ""}${Math.round(v)}`}
                disabled={busy}
                onChange={(v) => updateProp({ lightness: v })}
              />
            </div>
          )}

          {op === "gegl:shadows-highlights" && (
            <div className="slider-stack">
              <StudioSlider
                id="sh-shadows"
                label="Shadows"
                min={-100}
                max={100}
                step={1}
                defaultValue={0}
                trackGradient={GRADIENT_SHADOWS}
                value={Number(props.shadows ?? 0)}
                formatValue={(v) => `${v >= 0 ? "+" : ""}${Math.round(v)}`}
                disabled={busy}
                onChange={(v) => updateProp({ shadows: v })}
              />
              <StudioSlider
                id="sh-highlights"
                label="Highlights"
                min={-100}
                max={100}
                step={1}
                defaultValue={0}
                trackGradient={GRADIENT_HIGHLIGHTS}
                value={Number(props.highlights ?? 0)}
                formatValue={(v) => `${v >= 0 ? "+" : ""}${Math.round(v)}`}
                disabled={busy}
                onChange={(v) => updateProp({ highlights: v })}
              />
              <StudioSlider
                id="sh-radius"
                label="Tone Radius"
                min={5}
                max={250}
                step={1}
                defaultValue={100}
                unit=" px"
                compact
                value={Number(props.radius ?? 100)}
                disabled={busy}
                onChange={(v) => updateProp({ radius: v })}
              />
            </div>
          )}

          {op === "gegl:gaussian-blur" && (
            <div className="slider-stack">
              <StudioSlider
                id="blur-std-x"
                label={linkedBlur ? "Radius" : "Radius X"}
                min={0}
                max={40}
                step={0.5}
                defaultValue={4.5}
                unit=" px"
                value={Number(props.stdDevX ?? 4.5)}
                disabled={busy}
                onChange={(v) =>
                  updateProp(linkedBlur ? { stdDevX: v, stdDevY: v } : { stdDevX: v })
                }
              />
              {!linkedBlur && (
                <StudioSlider
                  id="blur-std-y"
                  label="Radius Y"
                  min={0}
                  max={40}
                  step={0.5}
                  defaultValue={4.5}
                  unit=" px"
                  value={Number(props.stdDevY ?? 4.5)}
                  disabled={busy}
                  onChange={(v) => updateProp({ stdDevY: v })}
                />
              )}
              <label className="checkbox-label">
                <input
                  type="checkbox"
                  checked={linkedBlur}
                  onChange={(e) => {
                    const next = e.target.checked;
                    setLinkedBlur(next);
                    if (next) updateProp({ stdDevY: Number(props.stdDevX ?? 4.5) });
                  }}
                />
                Link X / Y radius
              </label>
            </div>
          )}

          {op === "gegl:levels" && (
            <div className="slider-stack">
              <StudioSlider
                id="lvl-in-low"
                label="In Black"
                min={0}
                max={0.95}
                step={0.01}
                defaultValue={0}
                trackGradient={GRADIENT_SHADOWS}
                value={Number(props.inLow ?? 0)}
                disabled={busy}
                onChange={(v) => updateProp({ inLow: v })}
              />
              <StudioSlider
                id="lvl-in-high"
                label="In White"
                min={0.05}
                max={1.0}
                step={0.01}
                defaultValue={1}
                trackGradient={GRADIENT_HIGHLIGHTS}
                value={Number(props.inHigh ?? 1)}
                disabled={busy}
                onChange={(v) => updateProp({ inHigh: v })}
              />
              <StudioSlider
                id="lvl-out-low"
                label="Out Black"
                min={0}
                max={1.0}
                step={0.01}
                defaultValue={0}
                compact
                value={Number(props.outLow ?? 0)}
                disabled={busy}
                onChange={(v) => updateProp({ outLow: v })}
              />
              <StudioSlider
                id="lvl-out-high"
                label="Out White"
                min={0}
                max={1.0}
                step={0.01}
                defaultValue={1}
                compact
                value={Number(props.outHigh ?? 1)}
                disabled={busy}
                onChange={(v) => updateProp({ outHigh: v })}
              />
            </div>
          )}

          {op === "gegl:dropshadow" && (
            <div className="slider-stack">
              <div className="typo-dual-sliders">
                <StudioSlider
                  id="ds-x"
                  label="Offset X"
                  min={-60}
                  max={60}
                  step={1}
                  defaultValue={8}
                  unit=" px"
                  compact
                  value={Number(props.x ?? 8)}
                  disabled={busy}
                  onChange={(v) => updateProp({ x: v })}
                />
                <StudioSlider
                  id="ds-y"
                  label="Offset Y"
                  min={-60}
                  max={60}
                  step={1}
                  defaultValue={10}
                  unit=" px"
                  compact
                  value={Number(props.y ?? 10)}
                  disabled={busy}
                  onChange={(v) => updateProp({ y: v })}
                />
              </div>
              <StudioSlider
                id="ds-radius"
                label="Softness"
                min={0}
                max={64}
                step={0.5}
                defaultValue={16}
                unit=" px"
                value={Number(props.radius ?? 16)}
                disabled={busy}
                onChange={(v) => updateProp({ radius: v })}
              />
              <StudioSlider
                id="ds-opacity"
                label="Opacity"
                min={0}
                max={1.5}
                step={0.02}
                defaultValue={0.55}
                value={Number(props.opacity ?? 0.55)}
                formatValue={(v) => `${Math.round(v * 100)}%`}
                disabled={busy}
                onChange={(v) => updateProp({ opacity: v })}
              />
            </div>
          )}

          {op === "gegl:unsharp-mask" && (
            <div className="slider-stack">
              <StudioSlider
                id="usm-dev"
                label="Radius"
                min={0.1}
                max={25}
                step={0.1}
                defaultValue={3.0}
                unit=" px"
                value={Number(props.stdDev ?? 3.0)}
                disabled={busy}
                onChange={(v) => updateProp({ stdDev: v })}
              />
              <StudioSlider
                id="usm-scale"
                label="Amount"
                min={0}
                max={5}
                step={0.05}
                defaultValue={0.8}
                value={Number(props.scale ?? 0.8)}
                disabled={busy}
                onChange={(v) => updateProp({ scale: v })}
              />
              <StudioSlider
                id="usm-thresh"
                label="Threshold"
                min={0}
                max={0.5}
                step={0.01}
                defaultValue={0}
                compact
                value={Number(props.threshold ?? 0)}
                disabled={busy}
                onChange={(v) => updateProp({ threshold: v })}
              />
            </div>
          )}

          {op === "gegl:vignette" && (
            <div className="slider-stack">
              <StudioSlider
                id="vig-radius"
                label="Aperture Radius"
                min={0.2}
                max={2.4}
                step={0.02}
                defaultValue={1.05}
                trackGradient={GRADIENT_SHADOWS}
                value={Number(props.radius ?? 1.05)}
                disabled={busy}
                onChange={(v) => updateProp({ radius: v })}
              />
              <StudioSlider
                id="vig-softness"
                label="Feather"
                min={0.05}
                max={1.0}
                step={0.02}
                defaultValue={0.72}
                value={Number(props.softness ?? 0.72)}
                formatValue={(v) => `${Math.round(v * 100)}%`}
                disabled={busy}
                onChange={(v) => updateProp({ softness: v })}
              />
              <StudioSlider
                id="vig-gamma"
                label="Falloff"
                min={0.5}
                max={4.5}
                step={0.05}
                defaultValue={2.0}
                compact
                value={Number(props.gamma ?? 2.0)}
                disabled={busy}
                onChange={(v) => updateProp({ gamma: v })}
              />
            </div>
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
                          fill="rgba(145, 191, 255, 0.24)"
                        />
                      );
                    })}
                  <line
                    x1={0}
                    y1={H}
                    x2={W}
                    y2={0}
                    stroke="rgba(255,255,255,0.16)"
                    strokeDasharray="3 3"
                  />
                  <polyline
                    fill="none"
                    stroke="#64A8FF"
                    strokeWidth={2}
                    points={polyline}
                  />
                  {pts.map(([x, y], idx) => (
                    <circle
                      key={idx}
                      cx={x * W}
                      cy={(1 - y) * H}
                      r={4.5}
                      fill={idx === dragPtIdx ? "#FFFFFF" : "#64A8FF"}
                      stroke="#141820"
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
                <div className="btn-group">
                  <button
                    type="button"
                    className="btn btn-ghost btn-xs"
                    onPointerDown={startCompare}
                    onPointerUp={endCompare}
                    onPointerLeave={endCompare}
                  >
                    Hold
                  </button>
                  {onToggleSplitCompare && (
                    <button
                      type="button"
                      className={`btn btn-ghost btn-xs ${splitCompareActive ? "is-active-chip" : ""}`}
                      aria-pressed={splitCompareActive}
                      title="Before/After Split Wipe (\)"
                      onClick={onToggleSplitCompare}
                    >
                      <SplitHorizontal size={13} aria-hidden="true" />
                      Split
                    </button>
                  )}
                </div>
                <div className="btn-group">
                  <button
                    type="button"
                    className="btn btn-secondary btn-xs"
                    disabled={busy}
                    onClick={onAbortPreview}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-xs"
                    disabled={busy}
                    onClick={onCommitPreview}
                  >
                    Apply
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
                Update {OP_META[op].label}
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
