import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  CaretDown,
  CaretRight,
  Copy,
  Eye,
  EyeSlash,
  LockSimple,
  Sparkle,
  Trash,
  X,
} from "@phosphor-icons/react";
import {
  ActiveTarget,
  FilterNode,
  LayerNode,
  flattenLayers,
} from "../protocol";
import { LayerThumbnailCanvas } from "./LayerThumbnailCanvas";

interface LayerTreeProps {
  documentId: string | null;
  incarnation: number;
  revision: number;
  layers: LayerNode[];
  target: ActiveTarget | null;
  selectedIds: string[];
  selectedFilterId: string | null;
  disabled: boolean;
  onSelectTarget: (target: ActiveTarget, modifiers?: { shift?: boolean; toggle?: boolean }) => void;
  onToggleVisibility: (layerId: string, visible: boolean) => void;
  onRenameLayer: (layerId: string, nextName: string) => void;
  onReorderLayer: (layerId: string, direction: "up" | "down") => void;
  onDuplicateLayer: (layerId: string) => void;
  onDeleteLayer: (layerId: string) => void;
  onToggleFilterVisible: (layerId: string, filterId: string, visible: boolean) => void;
  onRemoveFilter: (layerId: string, filterId: string) => void;
  onSelectFilter: (layerId: string, filter: FilterNode) => void;
}

export const LayerTree: React.FC<LayerTreeProps> = ({
  documentId,
  incarnation,
  revision,
  layers,
  target,
  selectedIds,
  selectedFilterId,
  disabled,
  onSelectTarget,
  onToggleVisibility,
  onRenameLayer,
  onReorderLayer,
  onDuplicateLayer,
  onDeleteLayer,
  onToggleFilterVisible,
  onRemoveFilter,
  onSelectFilter,
}) => {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const renameInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (renamingId) {
      requestAnimationFrame(() => {
        renameInputRef.current?.focus();
        renameInputRef.current?.select();
      });
    }
  }, [renamingId]);

  const toggleGroup = useCallback((id: string) => {
    setCollapsed((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

  const startRename = useCallback((node: LayerNode) => {
    setRenamingId(node.id);
    setRenameDraft(node.name);
  }, []);

  const commitRename = useCallback(
    (node: LayerNode) => {
      const next = renameDraft.trim();
      setRenamingId(null);
      if (next && next !== node.name) {
        onRenameLayer(node.id, next);
      }
    },
    [onRenameLayer, renameDraft]
  );

  const flat = flattenLayers(layers);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (renamingId) return;
      if (!target || flat.length === 0) return;
      const idx = flat.findIndex((item) => item.layer.id === target.layerId);
      if (idx < 0) return;
      const current = flat[idx].layer;

      if (e.key === "ArrowDown" && idx < flat.length - 1) {
        e.preventDefault();
        if (e.altKey) {
          onReorderLayer(current.id, "down");
        } else {
          onSelectTarget(
            { layerId: flat[idx + 1].layer.id, component: "layer" },
            { shift: e.shiftKey }
          );
        }
      } else if (e.key === "ArrowUp" && idx > 0) {
        e.preventDefault();
        if (e.altKey) {
          onReorderLayer(current.id, "up");
        } else {
          onSelectTarget(
            { layerId: flat[idx - 1].layer.id, component: "layer" },
            { shift: e.shiftKey }
          );
        }
      } else if (e.key === "ArrowRight") {
        if (current.kind === "group" && collapsed[current.id]) {
          e.preventDefault();
          toggleGroup(current.id);
        } else if (current.hasMask && target.component === "layer") {
          e.preventDefault();
          onSelectTarget({ layerId: current.id, component: "mask" });
        }
      } else if (e.key === "ArrowLeft") {
        if (target.component === "mask") {
          e.preventDefault();
          onSelectTarget({ layerId: current.id, component: "layer" });
        } else if (current.kind === "group" && !collapsed[current.id]) {
          e.preventDefault();
          toggleGroup(current.id);
        }
      } else if (e.key === " ") {
        e.preventDefault();
        onToggleVisibility(current.id, !current.visible);
      } else if (e.key === "F2") {
        e.preventDefault();
        startRename(current);
      } else if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        onDeleteLayer(current.id);
      }
    },
    [
      collapsed,
      flat,
      onDeleteLayer,
      onReorderLayer,
      onSelectTarget,
      onToggleVisibility,
      renamingId,
      startRename,
      target,
      toggleGroup,
    ]
  );

  const renderNode = (node: LayerNode, depth: number): React.ReactNode => {
    const isPrimary = target?.layerId === node.id;
    const isSelected = selectedIds.includes(node.id) || isPrimary;
    const isLayerActive = isPrimary && target?.component === "layer";
    const isMaskActive = isPrimary && target?.component === "mask";
    const isGroup = node.kind === "group";
    const isCollapsed = !!collapsed[node.id];
    const isRenaming = renamingId === node.id;
    const kindGlyph =
      node.kind === "group"
        ? "G"
        : node.kind === "text"
        ? "T"
        : node.kind === "link"
        ? "Lk"
        : "L";

    return (
      <div
        key={node.id}
        role="treeitem"
        aria-selected={isSelected}
        aria-expanded={isGroup ? !isCollapsed : undefined}
        className="layer-branch"
      >
        <div
          className={`layer-row ${isSelected ? "is-selected" : ""} ${
            isPrimary ? "is-primary" : ""
          } ${!node.visible ? "is-hidden" : ""}`}
          style={{ paddingLeft: `${8 + depth * 16}px` }}
          onClick={(ev) =>
            onSelectTarget(
              { layerId: node.id, component: "layer" },
              { shift: ev.shiftKey, toggle: ev.metaKey || ev.ctrlKey }
            )
          }
          onDoubleClick={(ev) => {
            ev.stopPropagation();
            if (!disabled) startRename(node);
          }}
        >
          <button
            type="button"
            className={`icon-btn vis-btn ${node.visible ? "is-on" : ""}`}
            aria-label={`${node.visible ? "Hide" : "Show"} layer ${node.name}`}
            aria-pressed={node.visible}
            disabled={disabled}
            onClick={(ev) => {
              ev.stopPropagation();
              onToggleVisibility(node.id, !node.visible);
            }}
          >
            {node.visible ? (
              <Eye size={14} weight="regular" aria-hidden="true" />
            ) : (
              <EyeSlash size={14} weight="regular" aria-hidden="true" />
            )}
          </button>

          {isGroup ? (
            <button
              type="button"
              className="icon-btn disclose-btn"
              aria-label={`${isCollapsed ? "Expand" : "Collapse"} group ${node.name}`}
              onClick={(ev) => {
                ev.stopPropagation();
                toggleGroup(node.id);
              }}
            >
              {isCollapsed ? (
                <CaretRight size={12} weight="bold" aria-hidden="true" />
              ) : (
                <CaretDown size={12} weight="bold" aria-hidden="true" />
              )}
            </button>
          ) : (
            <span className="disclose-spacer" aria-hidden="true" />
          )}

          <button
            type="button"
            className={`thumb-btn layer-thumb ${isLayerActive ? "is-target" : ""}`}
            title={`Select ${node.name} pixels (${node.width}×${node.height})`}
            aria-label={`Select ${node.name} pixels`}
            aria-pressed={isLayerActive}
            onClick={(ev) => {
              ev.stopPropagation();
              onSelectTarget({ layerId: node.id, component: "layer" });
            }}
          >
            {documentId ? (
              <LayerThumbnailCanvas
                documentId={documentId}
                incarnation={incarnation}
                revision={revision}
                layerId={node.id}
                component="layer"
                fallbackGlyph={kindGlyph}
              />
            ) : (
              <span className="thumb-glyph">{kindGlyph}</span>
            )}
            {node.lockContent && (
              <span className="thumb-lock" title="Layer content locked">
                <LockSimple size={9} weight="bold" aria-hidden="true" />
              </span>
            )}
          </button>

          {node.hasMask && (
            <button
              type="button"
              className={`thumb-btn mask-thumb ${isMaskActive ? "is-target" : ""} ${
                node.maskApplied === false ? "is-mask-disabled" : ""
              }`}
              title={`Select ${node.name} mask${
                node.maskLockContent ? " (locked)" : ""
              }${node.showMask ? " (isolating)" : ""}${
                node.maskApplied === false ? " (disabled)" : ""
              }`}
              aria-label={`Select ${node.name} mask${
                node.maskLockContent ? " (locked)" : ""
              }`}
              aria-pressed={isMaskActive}
              onClick={(ev) => {
                ev.stopPropagation();
                onSelectTarget({ layerId: node.id, component: "mask" });
              }}
            >
              {documentId ? (
                <LayerThumbnailCanvas
                  documentId={documentId}
                  incarnation={incarnation}
                  revision={revision}
                  layerId={node.id}
                  component="mask"
                  fallbackGlyph="M"
                />
              ) : (
                <span className="mask-swatch" aria-hidden="true" />
              )}
              {node.maskLockContent && (
                <span className="thumb-lock" title="Mask content locked">
                  <LockSimple size={9} weight="bold" aria-hidden="true" />
                </span>
              )}
            </button>
          )}

          <div className="layer-meta">
            {isRenaming ? (
              <input
                ref={renameInputRef}
                type="text"
                className="rename-input"
                aria-label={`Rename ${node.name}`}
                value={renameDraft}
                onClick={(ev) => ev.stopPropagation()}
                onChange={(ev) => setRenameDraft(ev.target.value)}
                onBlur={() => commitRename(node)}
                onKeyDown={(ev) => {
                  ev.stopPropagation();
                  if (ev.key === "Enter") {
                    commitRename(node);
                  } else if (ev.key === "Escape") {
                    setRenamingId(null);
                  }
                }}
              />
            ) : (
              <>
                <span className="layer-name">{node.name}</span>
                <span className="layer-sub tabular">
                  {Math.round(node.opacity * 100)}%
                  {node.mode && node.mode !== "normal" ? ` · ${node.mode}` : ""}
                  {node.showMask ? " · Viewing mask" : ""}
                  {node.filters.length > 0 ? ` · ${node.filters.length} fx` : ""}
                </span>
              </>
            )}
          </div>

          {!isRenaming && (
            <div
              className={`row-actions ${isPrimary ? "is-visible" : ""}`}
              onClick={(ev) => ev.stopPropagation()}
            >
              <button
                type="button"
                className="icon-btn mini-btn"
                aria-label={`Move ${node.name} up`}
                title="Move up (⌥↑)"
                disabled={disabled}
                onClick={() => onReorderLayer(node.id, "up")}
              >
                <ArrowUp size={12} weight="bold" aria-hidden="true" />
              </button>
              <button
                type="button"
                className="icon-btn mini-btn"
                aria-label={`Move ${node.name} down`}
                title="Move down (⌥↓)"
                disabled={disabled}
                onClick={() => onReorderLayer(node.id, "down")}
              >
                <ArrowDown size={12} weight="bold" aria-hidden="true" />
              </button>
              <button
                type="button"
                className="icon-btn mini-btn"
                aria-label={`Duplicate ${node.name}`}
                title="Duplicate (⌘J)"
                disabled={disabled}
                onClick={() => onDuplicateLayer(node.id)}
              >
                <Copy size={12} weight="regular" aria-hidden="true" />
              </button>
              <button
                type="button"
                className="icon-btn mini-btn"
                aria-label={`Delete ${node.name}`}
                title="Delete layer"
                disabled={disabled}
                onClick={() => onDeleteLayer(node.id)}
              >
                <Trash size={12} weight="regular" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>

        {node.filters.length > 0 && (
          <div
            className="filter-list"
            style={{ paddingLeft: `${36 + depth * 16}px` }}
          >
            {node.filters.map((fx) => {
              const isFxSelected = selectedFilterId === fx.id;
              const supported =
                fx.operation === "gegl:gaussian-blur" ||
                fx.operation === "gegl:exposure" ||
                fx.operation === "gegl:levels" ||
                fx.operation === "gegl:unsharp-mask" ||
                fx.operation === "gimp:curves";
              let summary = "";
              if (fx.operation === "gegl:gaussian-blur" && fx.properties.stdDevX !== undefined) {
                summary = `${Number(fx.properties.stdDevX).toFixed(1)} px`;
              } else if (fx.operation === "gegl:exposure" && fx.properties.exposure !== undefined) {
                const ev = Number(fx.properties.exposure);
                summary = `${ev >= 0 ? "+" : ""}${ev.toFixed(2)} EV`;
              } else if (fx.operation === "gegl:levels") {
                summary = `${Number(fx.properties.inLow ?? 0).toFixed(2)}–${Number(
                  fx.properties.inHigh ?? 1
                ).toFixed(2)}`;
              } else if (fx.operation === "gegl:unsharp-mask" && fx.properties.stdDev !== undefined) {
                summary = `${Number(fx.properties.stdDev).toFixed(1)} px`;
              } else if (fx.operation === "gimp:curves") {
                const pts = Array.isArray(fx.properties.points) ? fx.properties.points.length : 2;
                summary = `${String(fx.properties.channel ?? "value")} (${pts}pt)`;
              }
              return (
                <div
                  key={fx.id}
                  className={`filter-row ${isFxSelected ? "is-selected" : ""} ${
                    !fx.visible ? "is-bypassed" : ""
                  }`}
                >
                  <button
                    type="button"
                    className={`icon-btn vis-btn ${fx.visible ? "is-on" : ""}`}
                    aria-label={`${fx.visible ? "Bypass" : "Enable"} effect ${fx.name}`}
                    aria-pressed={fx.visible}
                    disabled={disabled}
                    onClick={() =>
                      onToggleFilterVisible(node.id, fx.id, !fx.visible)
                    }
                  >
                    <Sparkle
                      size={12}
                      weight={fx.visible ? "fill" : "regular"}
                      aria-hidden="true"
                    />
                  </button>
                  <button
                    type="button"
                    className="filter-select-btn"
                    disabled={disabled || !supported}
                    title={
                      supported
                        ? `Edit live effect ${fx.name}`
                        : `Native effect (${fx.operation})`
                    }
                    onClick={() => onSelectFilter(node.id, fx)}
                  >
                    <span className="filter-name">{fx.name}</span>
                    {summary && (
                      <span className="filter-param tabular">{summary}</span>
                    )}
                  </button>
                  <button
                    type="button"
                    className="icon-btn mini-btn"
                    aria-label={`Remove effect ${fx.name}`}
                    title={`Remove ${fx.name}`}
                    disabled={disabled}
                    onClick={() => onRemoveFilter(node.id, fx.id)}
                  >
                    <X size={11} weight="bold" aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {isGroup && !isCollapsed && node.children.length > 0 && (
          <div role="group" className="layer-children">
            {node.children.map((child) => renderNode(child, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  if (layers.length === 0) {
    return <p className="empty-hint">No layers in document.</p>;
  }

  return (
    <div
      className="layer-tree"
      role="tree"
      aria-label="Document layers"
      aria-multiselectable="true"
      tabIndex={0}
      onKeyDown={handleKeyDown}
    >
      {layers.map((layer) => renderNode(layer, 0))}
    </div>
  );
};
