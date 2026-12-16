import React, { useEffect, useRef, useState } from "react";
import { CaretDown, Check } from "@phosphor-icons/react";
import { BlendModeOption } from "../protocol";

interface BlendModePickerProps {
  id?: string;
  value: string;
  mixed: boolean;
  options: BlendModeOption[];
  disabled: boolean;
  onSelect: (mode: string) => void;
  onHoverPreview?: (mode: string | null) => void;
}

const MODE_GROUPS: Array<{ title: string; nicks: string[] }> = [
  { title: "Standard", nicks: ["pass-through", "normal"] },
  { title: "Darken", nicks: ["multiply", "darken-only"] },
  { title: "Lighten", nicks: ["screen", "lighten-only", "addition"] },
  { title: "Contrast", nicks: ["overlay", "softlight", "hardlight"] },
  { title: "Inversion", nicks: ["difference", "subtract"] },
];

export const BlendModePicker: React.FC<BlendModePickerProps> = ({
  id,
  value,
  mixed,
  options,
  disabled,
  onSelect,
  onHoverPreview,
}) => {
  const [open, setOpen] = useState(false);
  const [hovered, setHovered] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const committedRef = useRef(false);

  const currentLabel = mixed
    ? "— (Mixed)"
    : options.find((o) => o.nick === value)?.label ?? value;

  useEffect(() => {
    if (!open) return;
    committedRef.current = false;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
        setHovered(null);
        if (!committedRef.current) onHoverPreview?.(null);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        setHovered(null);
        if (!committedRef.current) onHoverPreview?.(null);
      }
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open, onHoverPreview]);

  const byNick = new Map(options.map((o) => [o.nick, o]));

  return (
    <div ref={wrapRef} className="blend-picker-wrap">
      <button
        id={id}
        type="button"
        className={`blend-picker-trigger ${open ? "is-open" : ""}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => {
          if (open) {
            setOpen(false);
            setHovered(null);
            onHoverPreview?.(null);
          } else {
            setOpen(true);
          }
        }}
      >
        <span>{hovered ? byNick.get(hovered)?.label ?? currentLabel : currentLabel}</span>
        <CaretDown size={11} weight="bold" aria-hidden="true" />
      </button>

      {open && (
        <div
          className="blend-picker-menu scroller"
          role="listbox"
          aria-label="Blend mode — hover to preview live"
          onMouseLeave={() => {
            setHovered(null);
            if (!committedRef.current) onHoverPreview?.(null);
          }}
        >
          {MODE_GROUPS.map((grp) => {
            const items = grp.nicks
              .map((n) => byNick.get(n))
              .filter((x): x is BlendModeOption => !!x);
            if (items.length === 0) return null;
            return (
              <div key={grp.title} className="blend-group">
                <div className="blend-group-title">{grp.title}</div>
                {items.map((opt) => {
                  const isActive = !mixed && opt.nick === value;
                  return (
                    <button
                      key={opt.nick}
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      className={`blend-option ${isActive ? "is-active" : ""} ${
                        hovered === opt.nick ? "is-hovered" : ""
                      }`}
                      onMouseEnter={() => {
                        setHovered(opt.nick);
                        onHoverPreview?.(opt.nick);
                      }}
                      onClick={() => {
                        committedRef.current = true;
                        setOpen(false);
                        setHovered(null);
                        onSelect(opt.nick);
                      }}
                    >
                      <span>{opt.label}</span>
                      {isActive && <Check size={12} weight="bold" aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
