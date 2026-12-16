import React, { useCallback, useState } from "react";
import {
  ActiveTarget,
  FilterNode,
  LayerNode,
  flattenLayers,
} from "../protocol";

interface LayerTreeProps {
  layers: LayerNode[];
  target: ActiveTarget | null;
  selectedFilterId: string | null;
  disabled: boolean;
  onSelectTarget: (target: ActiveTarget) => void;
  onToggleVisibility: (layerId: string, visible: boolean) => void;
  onToggleFilterVisible: (
    layerId: string,
    filterId: string,
    visible: boolean
  ) => void;
  onSelectFilter: (layerId: string, filter: FilterNode) => void;
}

export const LayerTree: React.FC<LayerTreeProps> = ({
  layers,
  target,
  selectedFilterId,
  disabled,
  onSelectTarget,
  onToggleVisibility,
  onToggleFilterVisible,
  onSelectFilter,
}) => {
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});

  const toggleGroup = useCallback((id: string) => {
    setCollapsed((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

  const flat = flattenLayers(layers);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (!target || flat.length === 0) return;
      const idx = flat.findIndex((item) => item.layer.id === target.layerId);
      if (idx < 0) return;
      const current = flat[idx].layer;

      if (e.key === "ArrowDown" && idx < flat.length - 1) {
        e.preventDefault();
        onSelectTarget({ layerId: flat[idx + 1].layer.id, component: "layer" });
      } else if (e.key === "ArrowUp" && idx > 0) {
        e.preventDefault();
        onSelectTarget({ layerId: flat[idx - 1].layer.id, component: "layer" });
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
      }
    },
    [collapsed, flat, onSelectTarget, onToggleVisibility, target, toggleGroup]
  );

  const renderNode = (node: LayerNode, depth: number): React.ReactNode => {
    const isSelected = target?.layerId === node.id;
    const isLayerActive = isSelected && target?.component === "layer";
    const isMaskActive = isSelected && target?.component === "mask";
    const isGroup = node.kind === "group";
    const isCollapsed = !!collapsed[node.id];

    const kindGlyph =
      node.kind === "group" ? "G" : node.kind === "text" ? "T" : "L";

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
            !node.visible ? "is-hidden" : ""
          }`}
          style={{ paddingLeft: `${8 + depth * 16}px` }}
          onClick={() => onSelectTarget({ layerId: node.id, component: "layer" })}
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
            {node.visible ? "●" : "○"}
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
              {isCollapsed ? "▸" : "▾"}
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
            <span className="thumb-glyph">{kindGlyph}</span>
            {node.lockContent && (
              <span className="thumb-lock" title="Layer content locked">
                L
              </span>
            )}
          </button>

          {node.hasMask && (
            <button
              type="button"
              className={`thumb-btn mask-thumb ${isMaskActive ? "is-target" : ""}`}
              title={`Select ${node.name} mask${
                node.maskLockContent ? " (locked)" : ""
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
              <span className="mask-swatch" aria-hidden="true" />
              {node.maskLockContent && (
                <span className="thumb-lock" title="Mask content locked">
                  L
                </span>
              )}
            </button>
          )}

          <div className="layer-meta">
            <span className="layer-name">{node.name}</span>
            <span className="layer-sub tabular">
              {Math.round(node.opacity * 100)}%
              {node.hasMask ? " · Mask" : ""}
              {node.filters.length > 0 ? ` · ${node.filters.length} fx` : ""}
            </span>
          </div>
        </div>

        {node.filters.length > 0 && (
          <div
            className="filter-list"
            style={{ paddingLeft: `${36 + depth * 16}px` }}
          >
            {node.filters.map((fx) => {
              const isFxSelected = selectedFilterId === fx.id;
              const isBlur = fx.operation === "gegl:gaussian-blur";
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
                    {fx.visible ? "◆" : "◇"}
                  </button>
                  <button
                    type="button"
                    className="filter-select-btn"
                    disabled={disabled || !isBlur}
                    title={
                      isBlur
                        ? `Edit live effect ${fx.name}`
                        : `Native effect (${fx.operation})`
                    }
                    onClick={() => onSelectFilter(node.id, fx)}
                  >
                    <span className="filter-name">{fx.name}</span>
                    {isBlur && fx.properties.stdDevX !== undefined && (
                      <span className="filter-param tabular">
                        {fx.properties.stdDevX.toFixed(1)} px
                      </span>
                    )}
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
      tabIndex={0}
      onKeyDown={handleKeyDown}
    >
      {layers.map((layer) => renderNode(layer, 0))}
    </div>
  );
};
