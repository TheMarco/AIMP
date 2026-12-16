import React, { useRef, useState } from "react";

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
  trackGradient?: string;
  onChange: (value: number) => void;
  onStart?: () => void;
  onEnd?: (value: number) => void;
  onCancel?: () => void;
}

/**
 * Tactile studio range slider with:
 *  - Live CSS accent progress fill
 *  - Click-to-type exact numeric editing on readout
 *  - Horizontal drag-to-scrub on label or readout (Shift=coarse, Alt=fine)
 *  - Double-click anywhere on control to reset to defaultValue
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
  trackGradient,
  onChange,
  onStart,
  onEnd,
  onCancel,
}) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [scrubbing, setScrubbing] = useState(false);
  const scrubRef = useRef<{
    startX: number;
    startVal: number;
    moved: boolean;
    lastVal: number;
  } | null>(null);

  const clamped = Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
  const pct = max > min ? ((clamped - min) / (max - min)) * 100 : 0;
  const decimals = step < 0.01 ? 3 : step < 0.1 ? 2 : step < 1 ? 1 : 0;
  const formatted = formatValue
    ? formatValue(clamped)
    : `${decimals > 0 ? clamped.toFixed(decimals) : Math.round(clamped)}${unit}`;

  const snapValue = (raw: number): number => {
    const snapped = Math.round(raw / step) * step;
    const bounded = Math.min(max, Math.max(min, snapped));
    return Number(bounded.toFixed(Math.max(decimals, 4)));
  };

  const beginInlineEdit = () => {
    if (disabled) return;
    setDraft(decimals > 0 ? clamped.toFixed(decimals) : String(Math.round(clamped)));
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

  const onScrubPointerDown = (
    e: React.PointerEvent<HTMLElement>,
    allowClickToType: boolean
  ) => {
    if (disabled || e.button !== 0) return;
    e.preventDefault();
    const target = e.currentTarget;
    try {
      target.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    scrubRef.current = {
      startX: e.clientX,
      startVal: clamped,
      moved: false,
      lastVal: clamped,
    };

    const onMove = (ev: PointerEvent) => {
      const s = scrubRef.current;
      if (!s) return;
      const dx = ev.clientX - s.startX;
      if (!s.moved && Math.abs(dx) >= 3) {
        s.moved = true;
        setScrubbing(true);
        onStart?.();
      }
      if (!s.moved) return;
      const range = max - min;
      const sensitivity = ev.shiftKey ? 2.5 : ev.altKey ? 0.15 : 1.0;
      const delta = (dx / 180) * range * sensitivity;
      const next = snapValue(s.startVal + delta);
      if (next !== s.lastVal) {
        s.lastVal = next;
        onChange(next);
      }
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      const s = scrubRef.current;
      scrubRef.current = null;
      setScrubbing(false);
      if (s?.moved) {
        onEnd?.(s.lastVal);
      } else if (allowClickToType) {
        beginInlineEdit();
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  return (
    <div
      className={`studio-slider ${compact ? "is-compact" : ""} ${disabled ? "is-disabled" : ""} ${
        scrubbing ? "is-scrubbing" : ""
      }`}
      onDoubleClick={handleReset}
      title={
        defaultValue !== undefined
          ? `${label} — drag label to scrub, click value to type, double-click to reset`
          : `${label} — drag label to scrub, click value to type`
      }
    >
      <div className="studio-slider-head">
        <label
          className="studio-slider-label is-scrubbable"
          htmlFor={id}
          onPointerDown={(e) => onScrubPointerDown(e, false)}
        >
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
            className="studio-slider-readout tabular is-scrubbable"
            disabled={disabled}
            onPointerDown={(e) => onScrubPointerDown(e, true)}
            onClick={(e) => {
              // Keyboard activation (Enter/Space) triggers click with detail === 0
              if (e.detail === 0) beginInlineEdit();
            }}
            title="Click to type exact value, or drag horizontally to scrub"
          >
            {formatted}
          </button>
        )}
      </div>

      <input
        id={id}
        type="range"
        className={`studio-range ${trackGradient ? "has-gradient" : ""}`}
        min={min}
        max={max}
        step={step}
        value={clamped}
        disabled={disabled}
        aria-label={label}
        aria-valuetext={formatted}
        style={
          {
            "--slider-progress": `${pct.toFixed(2)}%`,
            ...(trackGradient ? { "--slider-track-gradient": trackGradient } : {}),
          } as React.CSSProperties
        }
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
