import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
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
  { title: "Standard", nicks: ["pass-through", "normal", "dissolve"] },
  { title: "Darken", nicks: ["darken-only", "multiply", "burn", "linear-burn"] },
  { title: "Lighten", nicks: ["lighten-only", "screen", "dodge", "addition"] },
  {
    title: "Contrast",
    nicks: [
      "overlay",
      "softlight",
      "hardlight",
      "vivid-light",
      "linear-light",
      "pin-light",
      "hard-mix",
    ],
  },
  {
    title: "Inversion & Math",
    nicks: ["difference", "exclusion", "subtract", "divide", "grain-extract", "grain-merge"],
  },
  {
    title: "Component",
    nicks: ["hsv-hue", "hsv-saturation", "hsl-color", "luminance"],
  },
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
  const [menuStyle, setMenuStyle] = useState<React.CSSProperties>({});
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const committedRef = useRef(false);

  const byNick = useMemo(() => new Map(options.map((o) => [o.nick, o])), [options]);
  const orderedOptions = useMemo(() => {
    const out: BlendModeOption[] = [];
    for (const grp of MODE_GROUPS) {
      for (const n of grp.nicks) {
        const opt = byNick.get(n);
        if (opt) out.push(opt);
      }
    }
    return out;
  }, [byNick]);

  const currentLabel = mixed
    ? "— (Mixed)"
    : byNick.get(value)?.label ?? value;

  useLayoutEffect(() => {
    if (!open || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const vh = window.innerHeight;
    const vw = window.innerWidth;
    const spaceBelow = vh - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const maxH = Math.min(340, Math.max(spaceBelow, spaceAbove, 160));
    const width = Math.max(rect.width, 196);
    const left = Math.max(8, Math.min(rect.left, vw - width - 8));
    if (spaceBelow >= 200 || spaceBelow >= spaceAbove) {
      setMenuStyle({
        position: "fixed",
        top: rect.bottom + 4,
        left,
        width,
        maxHeight: Math.max(140, Math.min(maxH, spaceBelow)),
        zIndex: 85,
      });
    } else {
      setMenuStyle({
        position: "fixed",
        bottom: vh - rect.top + 4,
        left,
        width,
        maxHeight: Math.max(140, Math.min(maxH, spaceAbove)),
        zIndex: 85,
      });
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    committedRef.current = false;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (wrapRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
      setHovered(null);
      if (!committedRef.current) onHoverPreview?.(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        setHovered(null);
        if (!committedRef.current) onHoverPreview?.(null);
        triggerRef.current?.focus();
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        if (orderedOptions.length === 0) return;
        const curNick = hovered ?? value;
        const curIdx = orderedOptions.findIndex((o) => o.nick === curNick);
        const nextIdx =
          e.key === "ArrowDown"
            ? (curIdx + 1) % orderedOptions.length
            : (curIdx - 1 + orderedOptions.length) % orderedOptions.length;
        const nextNick = orderedOptions[nextIdx].nick;
        setHovered(nextNick);
        onHoverPreview?.(nextNick);
        const btn = menuRef.current?.querySelector<HTMLElement>(
          `[data-mode="${CSS.escape(nextNick)}"]`
        );
        btn?.scrollIntoView({ block: "nearest" });
      } else if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        const pick = hovered ?? value;
        committedRef.current = true;
        setOpen(false);
        setHovered(null);
        onSelect(pick);
        triggerRef.current?.focus();
      }
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [hovered, onHoverPreview, onSelect, open, orderedOptions, value]);

  return (
    <div ref={wrapRef} className="blend-picker-wrap">
      <button
        ref={triggerRef}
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

      {open &&
        createPortal(
          <div
            ref={menuRef}
            className="blend-picker-menu scroller"
            style={menuStyle}
            role="listbox"
            aria-label="Blend mode — hover or arrow keys to preview live"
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
                        data-mode={opt.nick}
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
          </div>,
          document.body
        )}
    </div>
  );
};
