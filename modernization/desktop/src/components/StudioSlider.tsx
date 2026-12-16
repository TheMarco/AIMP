import React, { useState } from "react";

export interface StudioSliderProps {
  id?: string;
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  defaultValue?: number;
  unit?: string;
  formatValue?: (v: number) => string;
  disabled?: boolean;
  compact?: boolean;
  onChange: (value: number) => void;
  onStart?: () => void;
  onEnd?: (value: number) => void;
  onCancel?: () => void;
}

/**
 * Tactile native <input type="range"> slider with live CSS progress fill,
 * double-click reset, and inline click-to-type numeric editing.
 */
export const StudioSlider: React.FC<StudioSliderProps> = ({
  id,
  label,
  value,
  min,
  max,
  step = 1,
  defaultValue,
  unit = "",
  formatValue,
  disabled = false,
  compact = false,
  onChange,
  onStart,
  onEnd,
  onCancel,
}) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");

  const clamped = Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
  const pct = max > min ? ((clamped - min) / (max - min)) * 100 : 0;
  const formatted = formatValue
    ? formatValue(clamped)
    : `${step < 1 ? clamped.toFixed(step < 0.1 ? 2 : 1) : Math.round(clamped)}${unit}`;

  const beginInlineEdit = () => {
    if (disabled) return;
    setDraft(step < 1 ? clamped.toFixed(step < 0.1 ? 2 : 1) : String(Math.round(clamped)));
    setEditing(true);
  };

  const commitInlineEdit = () => {
    setEditing(false);
    const parsed = parseFloat(draft);
    if (!Number.isFinite(parsed)) return;
    const next = Math.min(max, Math.max(min, parsed));
    onStart?.();
    onChange(next);
    onEnd?.(next);
  };

  const handleReset = () => {
    if (disabled || defaultValue === undefined) return;
    onStart?.();
    onChange(defaultValue);
    onEnd?.(defaultValue);
  };

  return (
    <div
      className={`studio-slider ${compact ? "is-compact" : ""} ${disabled ? "is-disabled" : ""}`}
      onDoubleClick={handleReset}
      title={defaultValue !== undefined ? `${label} (double-click to reset)` : label}
    >
      <div className="studio-slider-head">
        <label className="studio-slider-label" htmlFor={id}>
          {label}
        </label>
        {editing ? (
          <input
            type="text"
            className="studio-slider-inline-input tabular"
            aria-label={`Enter exact ${label}`}
            value={draft}
            autoFocus
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commitInlineEdit}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                commitInlineEdit();
              } else if (e.key === "Escape") {
                e.preventDefault();
                setEditing(false);
                onCancel?.();
              }
            }}
          />
        ) : (
          <button
            type="button"
            className="studio-slider-readout tabular"
            disabled={disabled}
            onClick={beginInlineEdit}
            title="Click to enter exact value"
          >
            {formatted}
          </button>
        )}
      </div>

      <input
        id={id}
        type="range"
        className="studio-range"
        min={min}
        max={max}
        step={step}
        value={clamped}
        disabled={disabled}
        aria-label={label}
        aria-valuetext={formatted}
        style={{ "--slider-progress": `${pct.toFixed(2)}%` } as React.CSSProperties}
        onPointerDown={() => onStart?.()}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        onPointerUp={(e) => onEnd?.(parseFloat((e.target as HTMLInputElement).value))}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onCancel?.();
          }
        }}
        onKeyUp={(e) => {
          if (
            e.key === "ArrowLeft" ||
            e.key === "ArrowRight" ||
            e.key === "ArrowUp" ||
            e.key === "ArrowDown" ||
            e.key === "Home" ||
            e.key === "End"
          ) {
            onEnd?.(parseFloat((e.target as HTMLInputElement).value));
          }
        }}
      />
    </div>
  );
};
