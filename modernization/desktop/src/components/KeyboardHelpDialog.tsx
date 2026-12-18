import React, { useEffect, useRef } from "react";
import { SupportedLocale, t } from "../i18n";

interface KeyboardHelpDialogProps {
  open: boolean;
  locale: SupportedLocale;
  onClose: () => void;
}

interface ShortcutRow {
  keys: string;
  action: string;
}

const CANVAS_SHORTCUTS: ShortcutRow[] = [
  { keys: "⌘N / ⌘O", action: "New Document / Open Project or Image" },
  { keys: "⌘S / ⇧⌘S / ⌥⇧⌘W", action: "Save Project / Save Copy / Export Image" },
  { keys: "⌘Z / ⇧⌘Z", action: "Undo / Redo (native single-step history)" },
  { keys: "⌘C / ⇧⌘C / ⌘X / ⌘V", action: "Copy / Copy Merged / Cut / Paste (macOS clipboard)" },
  { keys: "⌥⌘I / ⌥⌘C", action: "Image Size (Resample) / Canvas Size" },
  { keys: "⌘T / ⌘K / ⌘/", action: "Free Transform / Command Palette / Inline AI Bar" },
  { keys: "⌘+ / ⌘− / ⌘0 / ⌘1", action: "Zoom In / Zoom Out / Fit to Screen / Actual 100%" },
  { keys: "Space (hold) / ⌥+Scroll / ⌘R", action: "Pan / Smooth Wheel Zoom / Toggle Rulers & Guides" },
  { keys: "⌘L / ⌘M / ⌘U / ⌘I / ⇧⌘U", action: "Levels / Curves / Hue-Sat / Invert / Desaturate" },
];

const TOOL_SHORTCUTS: ShortcutRow[] = [
  { keys: "V / ⌥+Drag / Arrows (+⇧)", action: "Move & Transform / Duplicate Layer / 1 px or 10 px Nudge" },
  { keys: "M / ⇧M", action: "Rectangle / Elliptical Marquee (⇧ Add · ⌥ Sub · ⇧⌥ Int)" },
  { keys: "L / ⇧L / W", action: "Freehand Lasso / Polygonal Lasso / Magic Wand" },
  { keys: "G / ⇧G", action: "Paint Bucket / Gradient Tool (hold ⌥ for Eyedropper)" },
  { keys: "B / E / P / [ ] / { }", action: "Brush / Eraser / Pencil (hold ⌥ for Eyedropper) · Size & Hardness" },
  { keys: "S / J / O / ⇧O / R", action: "Clone / Heal / Dodge / Burn / Smudge" },
  { keys: "I / T / N / C / U", action: "Eyedropper / Type / Pen / Crop / Shapes" },
  { keys: "X / D / ⌥⌫ / ⌘⌫ / 1–9,0", action: "Swap FG-BG / Reset B&W / Fill FG-BG / Layer Opacity" },
];

const LAYER_SHORTCUTS: ShortcutRow[] = [
  { keys: "⌘E / ⇧⌘E / ⌥⇧⌘E", action: "Merge Down or Selected / Merge Visible / Stamp Visible" },
  { keys: "⌘J / ⇧⌘J", action: "Duplicate or Layer via Copy / Layer via Cut" },
  { keys: "⌘G / ⇧⌘G / ⌥⌘G / ⇧⌘N", action: "Group Layers / Ungroup / Clipping Mask / New Layer" },
  { keys: "⌘-Click Thumb / ⌥-Click Eye", action: "Load Layer or Mask Selection / Solo Layer" },
  { keys: "⌥-Click / ⇧-Click Mask Thumb", action: "Isolate Mask View / Temporarily Disable Mask" },
  { keys: "Right-Click Layer", action: "Full Layer Menu (Merge, Flatten, Rasterize, Masks)" },
  { keys: "⌘D / ⇧⌘I / ⌫", action: "Deselect / Invert Selection / Clear Selected Pixels" },
];

const A11Y_SHORTCUTS: ShortcutRow[] = [
  { keys: "F6 / Shift + F6", action: "Cycle focus between Topbar, Tools, Canvas, and Inspector" },
  { keys: "Dock Splitter + Arrows", action: "Keyboard-resize Inspector and Properties split panes" },
  { keys: "Shift + ? / F1", action: "Open this Keyboard Shortcuts & Accessibility guide" },
  { keys: "--safe-mode", action: "Launch in Safe Mode (pauses optional local assist, resets dock defaults)" },
];

export const KeyboardHelpDialog: React.FC<KeyboardHelpDialogProps> = ({
  open,
  locale,
  onClose,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) {
      dlg.showModal();
    } else if (!open && dlg.open) {
      dlg.close();
    }
  }, [open]);

  if (!open) return null;

  const renderSection = (title: string, rows: ShortcutRow[]) => (
    <section className="help-section">
      <h4>{title}</h4>
      <table className="shortcut-table">
        <tbody>
          {rows.map((r) => (
            <tr key={r.keys}>
              <td>
                <kbd>{r.keys}</kbd>
              </td>
              <td>{r.action}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );

  return (
    <dialog
      ref={dialogRef}
      className="modal-dialog modal-wide"
      aria-labelledby="keyboard-help-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="modal-header">
        <h3 id="keyboard-help-title">{t(locale, "help.title")}</h3>
        <button
          type="button"
          className="icon-btn"
          aria-label={t(locale, "help.close")}
          onClick={onClose}
        >
          ×
        </button>
      </div>
      <div className="modal-body help-grid">
        {renderSection(t(locale, "help.sectionCanvas"), CANVAS_SHORTCUTS)}
        {renderSection(t(locale, "help.sectionTools"), TOOL_SHORTCUTS)}
        {renderSection(t(locale, "help.sectionLayers"), LAYER_SHORTCUTS)}
        {renderSection(t(locale, "help.sectionA11y"), A11Y_SHORTCUTS)}
      </div>
      <div className="modal-footer">
        <button type="button" className="btn-primary" onClick={onClose}>
          {t(locale, "help.close")}
        </button>
      </div>
    </dialog>
  );
};
