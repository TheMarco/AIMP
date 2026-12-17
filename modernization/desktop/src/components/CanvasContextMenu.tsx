import React, { useEffect, useRef } from "react";
import {
  AlignCenterHorizontalSimple,
  ArrowsOut,
  Checkerboard,
  Copy,
  CornersOut,
  Cursor,
  Drop,
  LockOpen,
  LockSimple,
  MaskHappy,
  SelectionSlash,
  Sparkle,
  Square,
  Trash,
} from "@phosphor-icons/react";
import { LayerNode } from "../protocol";

export interface CanvasContextMenuState {
  clientX: number;
  clientY: number;
  docX: number;
  docY: number;
  hitLayerId: string | null;
}

interface CanvasContextMenuProps {
  menu: CanvasContextMenuState | null;
  hitLayer: LayerNode | null;
  activeLayer: LayerNode | null;
  docWidth: number;
  docHeight: number;
  hasSelection: boolean;
  onClose: () => void;
  onSelectLayer: (layerId: string) => void;
  onCenterLayer: () => void;
  onExpandLayerToCanvas: () => void;
  onEnableTransparency: () => void;
  onDuplicateLayer: () => void;
  onAddMask: () => void;
  onAddDropShadow: () => void;
  onToggleLock: () => void;
  onDeleteLayer: () => void;
  onOutlineSelection: () => void;
  onLiftSelectionToLayer: () => void;
  onInvertSelection: () => void;
  onDeselect: () => void;
  onFitView: () => void;
  onActualSize: () => void;
  onOpenInlineAi: (scope: "selection" | "canvas" | "layer" | "generate") => void;
}

export const CanvasContextMenu: React.FC<CanvasContextMenuProps> = ({
  menu,
  hitLayer,
  activeLayer,
  docWidth,
  docHeight,
  hasSelection,
  onClose,
  onSelectLayer,
  onCenterLayer,
  onExpandLayerToCanvas,
  onEnableTransparency,
  onDuplicateLayer,
  onAddMask,
  onAddDropShadow,
  onToggleLock,
  onDeleteLayer,
  onOutlineSelection,
  onLiftSelectionToLayer,
  onInvertSelection,
  onDeselect,
  onFitView,
  onActualSize,
  onOpenInlineAi,
}) => {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [menu, onClose]);

  if (!menu) return null;

  const menuW = 244;
  const menuH = 380;
  const left = Math.min(window.innerWidth - menuW - 12, Math.max(12, menu.clientX));
  const top = Math.min(window.innerHeight - menuH - 12, Math.max(12, menu.clientY));

  const run = (fn: () => void) => {
    onClose();
    fn();
  };

  const layerSmallerThanCanvas =
    activeLayer &&
    activeLayer.kind === "layer" &&
    (activeLayer.width < docWidth ||
      activeLayer.height < docHeight ||
      activeLayer.offsetX !== 0 ||
      activeLayer.offsetY !== 0);

  return (
    <div
      ref={ref}
      className="canvas-context-menu"
      role="menu"
      aria-label="Canvas actions"
      style={{ left, top }}
    >
      {hitLayer && hitLayer.id !== activeLayer?.id && (
        <>
          <button
            type="button"
            role="menuitem"
            className="ctx-item is-accent"
            onClick={() => run(() => onSelectLayer(hitLayer.id))}
          >
            <Cursor size={14} aria-hidden="true" />
            <span>Select “{hitLayer.name}”</span>
          </button>
          <div className="ctx-sep" role="separator" />
        </>
      )}

      {hasSelection && (
        <>
          <div className="ctx-label">Active Selection</div>
          <button
            type="button"
            role="menuitem"
            className="ctx-item is-accent"
            onClick={() => run(() => onOpenInlineAi("selection"))}
          >
            <Sparkle size={14} weight="fill" aria-hidden="true" />
            <span>Generative Fill / Edit Selection…</span>
            <kbd>⇧⌘G</kbd>
          </button>
          <button
            type="button"
            role="menuitem"
            className="ctx-item"
            onClick={() => run(onLiftSelectionToLayer)}
          >
            <Copy size={14} aria-hidden="true" />
            <span>Lift Selected Pixels to Layer</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="ctx-item"
            onClick={() => run(onOutlineSelection)}
          >
            <Square size={14} aria-hidden="true" />
            <span>Outline Selection</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="ctx-item"
            onClick={() => run(onInvertSelection)}
          >
            <CornersOut size={14} aria-hidden="true" />
            <span>Invert Selection</span>
            <kbd>⇧⌘I</kbd>
          </button>
          <button
            type="button"
            role="menuitem"
            className="ctx-item"
            onClick={() => run(onDeselect)}
          >
            <SelectionSlash size={14} aria-hidden="true" />
            <span>Deselect</span>
            <kbd>⌘D</kbd>
          </button>
          <div className="ctx-sep" role="separator" />
        </>
      )}

      {activeLayer && (
        <>
          <div className="ctx-label">Layer · {activeLayer.name}</div>
          <button
            type="button"
            role="menuitem"
            className="ctx-item is-accent"
            onClick={() => run(() => onOpenInlineAi("layer"))}
          >
            <Sparkle size={14} weight="duotone" aria-hidden="true" />
            <span>AI Edit Layer…</span>
            <kbd>⇧⌘G</kbd>
          </button>
          <button
            type="button"
            role="menuitem"
            className="ctx-item"
            onClick={() => run(() => onOpenInlineAi("generate"))}
          >
            <Sparkle size={14} aria-hidden="true" />
            <span>AI Generate New Layer…</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="ctx-item"
            onClick={() => run(onCenterLayer)}
          >
            <AlignCenterHorizontalSimple size={14} aria-hidden="true" />
            <span>Center on Canvas</span>
          </button>
          {layerSmallerThanCanvas && (
            <button
              type="button"
              role="menuitem"
              className="ctx-item"
              onClick={() => run(onExpandLayerToCanvas)}
            >
              <ArrowsOut size={14} aria-hidden="true" />
              <span>Expand Layer to Canvas</span>
            </button>
          )}
          {activeLayer.kind === "layer" && activeLayer.hasAlpha === false && (
            <button
              type="button"
              role="menuitem"
              className="ctx-item"
              onClick={() => run(onEnableTransparency)}
            >
              <Checkerboard size={14} aria-hidden="true" />
              <span>Enable Transparency</span>
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            className="ctx-item"
            onClick={() => run(onAddDropShadow)}
          >
            <Sparkle size={14} aria-hidden="true" />
            <span>Add Drop Shadow</span>
          </button>
          {!activeLayer.hasMask && (
            <button
              type="button"
              role="menuitem"
              className="ctx-item"
              onClick={() => run(onAddMask)}
            >
              <MaskHappy size={14} aria-hidden="true" />
              <span>Add Layer Mask</span>
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            className="ctx-item"
            onClick={() => run(onDuplicateLayer)}
          >
            <Copy size={14} aria-hidden="true" />
            <span>Duplicate Layer</span>
            <kbd>⌘J</kbd>
          </button>
          <button
            type="button"
            role="menuitem"
            className="ctx-item"
            onClick={() => run(onToggleLock)}
          >
            {activeLayer.lockContent ? (
              <LockOpen size={14} aria-hidden="true" />
            ) : (
              <LockSimple size={14} aria-hidden="true" />
            )}
            <span>{activeLayer.lockContent ? "Unlock Layer" : "Lock Layer"}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="ctx-item is-danger"
            onClick={() => run(onDeleteLayer)}
          >
            <Trash size={14} aria-hidden="true" />
            <span>Delete Layer</span>
          </button>
          <div className="ctx-sep" role="separator" />
        </>
      )}

      <button
        type="button"
        role="menuitem"
        className="ctx-item"
        onClick={() => run(onFitView)}
      >
        <Drop size={14} style={{ opacity: 0 }} aria-hidden="true" />
        <span>Fit Canvas to Window</span>
        <kbd>⌘0</kbd>
      </button>
      <button
        type="button"
        role="menuitem"
        className="ctx-item"
        onClick={() => run(onActualSize)}
      >
        <Drop size={14} style={{ opacity: 0 }} aria-hidden="true" />
        <span>Actual Pixels (100%)</span>
        <kbd>⌘1</kbd>
      </button>
    </div>
  );
};
