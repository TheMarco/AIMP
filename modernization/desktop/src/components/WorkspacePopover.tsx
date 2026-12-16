import React, { useEffect, useRef } from "react";
import {
  ArrowCounterClockwise,
  Bandaids,
  Camera,
  Check,
  Layout,
  LockOpen,
  LockSimple,
  PaintBrush,
  Shapes,
  SlidersHorizontal,
  Sparkle,
} from "@phosphor-icons/react";
import { UiDensity, WorkspacePreset } from "../protocol";

export interface PanelVisibility {
  toolDock: boolean;
  inspector: boolean;
  toolHud: boolean;
  zoomPill: boolean;
}

interface WorkspacePopoverProps {
  open: boolean;
  preset: WorkspacePreset;
  density: UiDensity;
  layoutLocked: boolean;
  autoExpandLayer: boolean;
  panels: PanelVisibility;
  onClose: () => void;
  onSelectPreset: (preset: WorkspacePreset) => void;
  onChangeDensity: (density: UiDensity) => void;
  onToggleLayoutLocked: () => void;
  onToggleAutoExpand: () => void;
  onTogglePanel: (key: keyof PanelVisibility) => void;
  onResetWorkspace: () => void;
}

const PRESETS: Array<{
  id: WorkspacePreset;
  label: string;
  desc: string;
  icon: React.ReactNode;
}> = [
  {
    id: "essentials",
    label: "Essentials",
    desc: "Balanced tools, effects & layers",
    icon: <Layout size={15} weight="duotone" />,
  },
  {
    id: "photography",
    label: "Photography",
    desc: "Crop, Exposure, Curves & Color",
    icon: <Camera size={15} weight="duotone" />,
  },
  {
    id: "design",
    label: "Graphic Design",
    desc: "Select, Shapes, Type & Align",
    icon: <Shapes size={15} weight="duotone" />,
  },
  {
    id: "illustration",
    label: "Illustration",
    desc: "Wide canvas, Brushes & Color",
    icon: <PaintBrush size={15} weight="duotone" />,
  },
  {
    id: "retouching",
    label: "Retouching",
    desc: "Clone, Heal, Wand & Masks",
    icon: <Bandaids size={15} weight="duotone" />,
  },
  {
    id: "advanced",
    label: "Advanced",
    desc: "Compact Pro + Telemetry & Batch",
    icon: <SlidersHorizontal size={15} weight="duotone" />,
  },
];

export const WorkspacePopover: React.FC<WorkspacePopoverProps> = ({
  open,
  preset,
  density,
  layoutLocked,
  autoExpandLayer,
  panels,
  onClose,
  onSelectPreset,
  onChangeDensity,
  onToggleLayoutLocked,
  onToggleAutoExpand,
  onTogglePanel,
  onResetWorkspace,
}) => {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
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
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      ref={ref}
      className="workspace-popover"
      role="dialog"
      aria-label="Workspaces and Panels"
    >
      <div className="ws-pop-head">
        <span className="ws-pop-title">Workspaces</span>
        <button
          type="button"
          className="ws-reset-btn"
          onClick={onResetWorkspace}
          title="Restore default panels, widths, and Essentials workspace"
        >
          <ArrowCounterClockwise size={12} weight="bold" aria-hidden="true" />
          Reset Workspace
        </button>
      </div>

      <div className="ws-preset-grid" role="radiogroup" aria-label="Curated workspaces">
        {PRESETS.map((p) => {
          const active = preset === p.id;
          return (
            <button
              key={p.id}
              type="button"
              role="radio"
              aria-checked={active}
              className={`ws-preset-card ${active ? "is-active" : ""}`}
              onClick={() => onSelectPreset(p.id)}
            >
              <span className="ws-preset-icon" aria-hidden="true">
                {p.icon}
              </span>
              <span className="ws-preset-meta">
                <span className="ws-preset-name">
                  {p.label}
                  {active && <Check size={12} weight="bold" aria-hidden="true" />}
                </span>
                <span className="ws-preset-desc">{p.desc}</span>
              </span>
            </button>
          );
        })}
      </div>

      <div className="ws-divider" />

      <div className="ws-row">
        <span className="ws-row-label">Interface Density</span>
        <div className="segmented-mini" role="group" aria-label="Interface density">
          <button
            type="button"
            className={`seg-btn ${density === "comfortable" ? "is-active" : ""}`}
            aria-pressed={density === "comfortable"}
            onClick={() => onChangeDensity("comfortable")}
          >
            Comfortable
          </button>
          <button
            type="button"
            className={`seg-btn ${density === "compact" ? "is-active" : ""}`}
            aria-pressed={density === "compact"}
            onClick={() => onChangeDensity("compact")}
          >
            Compact Pro
          </button>
        </div>
      </div>

      <div className="ws-row">
        <span className="ws-row-label">
          <Sparkle size={12} aria-hidden="true" /> Auto-Expand Layers on Paint
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={autoExpandLayer}
          className={`ws-switch ${autoExpandLayer ? "is-on" : ""}`}
          onClick={onToggleAutoExpand}
        >
          <span>{autoExpandLayer ? "On" : "Off"}</span>
        </button>
      </div>

      <div className="ws-row">
        <span className="ws-row-label">
          {layoutLocked ? (
            <LockSimple size={12} aria-hidden="true" />
          ) : (
            <LockOpen size={12} aria-hidden="true" />
          )}{" "}
          Lock Panel Layout
        </span>
        <button
          type="button"
          role="switch"
          aria-checked={layoutLocked}
          className={`ws-switch ${layoutLocked ? "is-on" : ""}`}
          onClick={onToggleLayoutLocked}
        >
          <span>{layoutLocked ? "Locked" : "Unlocked"}</span>
        </button>
      </div>

      <div className="ws-divider" />

      <div className="ws-panels-head">Visible Panels</div>
      <div className="ws-panels-chips">
        {(
          [
            ["toolDock", "Tool Dock"],
            ["inspector", "Inspector"],
            ["toolHud", "Tool HUD"],
            ["zoomPill", "Zoom Pill"],
          ] as Array<[keyof PanelVisibility, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={`ws-panel-chip ${panels[key] ? "is-on" : ""}`}
            aria-pressed={panels[key]}
            disabled={layoutLocked}
            onClick={() => onTogglePanel(key)}
            title={layoutLocked ? "Unlock layout to show/hide panels" : `Toggle ${label}`}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
};
