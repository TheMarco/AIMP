import React, { useEffect, useRef, useState } from "react";
import { Check, X } from "@phosphor-icons/react";
import { LayerNode } from "../protocol";

interface CanvasTextEditorProps {
  layer: LayerNode;
  screenRect: { left: number; top: number; width: number; height: number };
  zoom: number;
  onCommit: (nextContent: string) => void;
  onCancel: () => void;
}

/**
 * Direct on-canvas live typography editing overlay (activated by double-clicking
 * any text layer on the canvas). Mirrors font family, scaled size, alignment,
 * and color right over the artwork.
 */
export const CanvasTextEditor: React.FC<CanvasTextEditorProps> = ({
  layer,
  screenRect,
  zoom,
  onCommit,
  onCancel,
}) => {
  const t = layer.text;
  const [draft, setDraft] = useState(t?.content ?? "");
  const areaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    setDraft(t?.content ?? "");
    requestAnimationFrame(() => {
      areaRef.current?.focus();
      areaRef.current?.select();
    });
  }, [layer.id, t?.content]);

  if (!t) return null;

  const scaledSize = Math.max(12, Math.min(180, (t.fontSize || 48) * zoom));
  const scaledLetter = (t.letterSpacing ?? 0) * zoom;
  const align =
    t.justify === "center"
      ? "center"
      : t.justify === "right"
      ? "right"
      : t.justify === "fill"
      ? "justify"
      : "left";

  return (
    <div
      className="canvas-inline-text-wrap"
      style={{
        left: `${Math.max(12, screenRect.left - 4)}px`,
        top: `${Math.max(54, screenRect.top - 4)}px`,
        minWidth: `${Math.max(140, screenRect.width + 16)}px`,
        minHeight: `${Math.max(48, screenRect.height + 12)}px`,
      }}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <div className="canvas-inline-text-bar">
        <span>Editing Type · {t.font || "System"}</span>
        <div className="canvas-inline-text-btns">
          <button
            type="button"
            className="coach-btn is-primary"
            onClick={() => draft.trim() && onCommit(draft)}
            title="Apply text edit (⌘Enter)"
          >
            <Check size={11} weight="bold" aria-hidden="true" />
            Done
          </button>
          <button
            type="button"
            className="coach-btn"
            onClick={onCancel}
            title="Cancel (Esc)"
          >
            <X size={11} weight="bold" aria-hidden="true" />
          </button>
        </div>
      </div>

      <textarea
        ref={areaRef}
        className="canvas-inline-textarea"
        value={draft}
        aria-label={`Edit text on canvas for ${layer.name}`}
        style={{
          fontFamily: t.font ? `"${t.font}", sans-serif` : undefined,
          fontSize: `${scaledSize}px`,
          letterSpacing: `${scaledLetter}px`,
          color: t.colorHex || "#ffffff",
          textAlign: align,
          lineHeight: 1.15,
        }}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onCancel();
          } else if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            if (draft.trim()) onCommit(draft);
          }
        }}
      />
    </div>
  );
};
