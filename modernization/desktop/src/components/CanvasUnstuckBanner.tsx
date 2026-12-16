import React from "react";
import {
  CornersOut,
  Eye,
  Info,
  LockOpen,
  MaskHappy,
  SelectionSlash,
  WarningCircle,
  X,
} from "@phosphor-icons/react";

export interface UnstuckAction {
  label: string;
  primary?: boolean;
  onClick: () => void;
}

export interface UnstuckNotice {
  id: string;
  tone: "warning" | "info" | "mask";
  title: string;
  detail?: string;
  actions: UnstuckAction[];
}

interface CanvasUnstuckBannerProps {
  notice: UnstuckNotice | null;
  maskState?: {
    layerName: string;
    showingMask: boolean;
    onSwitchToPixels: () => void;
    onTogglePreviewMask: () => void;
  } | null;
  selectionState?: {
    width: number;
    height: number;
    onDeselect: () => void;
    onInvert: () => void;
    onOutline: () => void;
    onLiftToLayer: () => void;
  } | null;
  onDismissNotice: () => void;
}

export const CanvasUnstuckBanner: React.FC<CanvasUnstuckBannerProps> = ({
  notice,
  maskState,
  selectionState,
  onDismissNotice,
}) => {
  if (!notice && !maskState && !selectionState) return null;

  return (
    <div className="canvas-coach-stack" aria-live="polite">
      {notice && (
        <div
          className={`canvas-unstuck-card is-${notice.tone}`}
          role="alert"
        >
          <span className="canvas-unstuck-icon" aria-hidden="true">
            {notice.tone === "warning" ? (
              <WarningCircle size={18} weight="fill" />
            ) : notice.tone === "mask" ? (
              <MaskHappy size={18} weight="fill" />
            ) : (
              <Info size={18} weight="fill" />
            )}
          </span>
          <div className="canvas-unstuck-body">
            <div className="canvas-unstuck-title">{notice.title}</div>
            {notice.detail && (
              <div className="canvas-unstuck-detail">{notice.detail}</div>
            )}
            {notice.actions.length > 0 && (
              <div className="canvas-unstuck-actions">
                {notice.actions.map((act) => (
                  <button
                    key={act.label}
                    type="button"
                    className={`coach-btn ${act.primary ? "is-primary" : ""}`}
                    onClick={act.onClick}
                  >
                    {act.label}
                  </button>
                ))}
              </div>
            )}
          </div>
          <button
            type="button"
            className="coach-dismiss"
            aria-label="Dismiss message"
            onClick={onDismissNotice}
          >
            <X size={13} weight="bold" aria-hidden="true" />
          </button>
        </div>
      )}

      {maskState && (
        <div className="canvas-state-pill is-mask" role="status">
          <MaskHappy size={14} weight="fill" aria-hidden="true" />
          <span>
            Editing Mask on <strong>{maskState.layerName}</strong>
          </span>
          <span className="pill-dot" aria-hidden="true" />
          <button
            type="button"
            className="coach-link"
            onClick={maskState.onSwitchToPixels}
          >
            Edit Layer Pixels
          </button>
          <button
            type="button"
            className="coach-link"
            onClick={maskState.onTogglePreviewMask}
          >
            <Eye size={12} aria-hidden="true" />
            {maskState.showingMask ? "Hide Mask Overlay" : "Preview Mask"}
          </button>
        </div>
      )}

      {selectionState && !notice && (
        <div className="canvas-state-pill is-selection" role="status">
          <CornersOut size={13} aria-hidden="true" />
          <span className="tabular">
            Selection {selectionState.width}×{selectionState.height} px
          </span>
          <span className="pill-dot" aria-hidden="true" />
          <button
            type="button"
            className="coach-link"
            onClick={selectionState.onLiftToLayer}
            title="Lift selected pixels into their own layer"
          >
            Lift to Layer
          </button>
          <button
            type="button"
            className="coach-link"
            onClick={selectionState.onOutline}
            title="Draw an outline around the selection"
          >
            Outline
          </button>
          <button
            type="button"
            className="coach-link"
            onClick={selectionState.onInvert}
          >
            Invert
          </button>
          <button
            type="button"
            className="coach-link"
            onClick={selectionState.onDeselect}
          >
            <SelectionSlash size={12} aria-hidden="true" />
            Deselect
          </button>
        </div>
      )}
    </div>
  );
};

// Re-export icon helper so callers can style consistently if needed
export { LockOpen };
