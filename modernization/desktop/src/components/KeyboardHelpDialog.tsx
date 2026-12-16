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
  { keys: "⌘/Ctrl + N", action: "New Document" },
  { keys: "⌘/Ctrl + O", action: "Open XCF or Import Raster" },
  { keys: "⌘/Ctrl + S", action: "Save Project (blocks on protected-open docs)" },
  { keys: "⌘/Ctrl + Shift + S", action: "Save Project Copy (atomic XCF)" },
  { keys: "⌘/Ctrl + Z / Shift + Z", action: "Undo / Redo (native single-step history)" },
  { keys: "⌘/Ctrl + K", action: "Command Palette (search all tools & workflows)" },
  { keys: "Space (hold) / H", action: "Pan Canvas" },
  { keys: "⌘/Ctrl + 0 / 1 / + / -", action: "Fit to Window / 100% / Zoom In / Out" },
];

const TOOL_SHORTCUTS: ShortcutRow[] = [
  { keys: "V / Arrows (+Shift)", action: "Move Tool & 1 px / 10 px Nudges" },
  { keys: "M / W", action: "Rectangle Select / Contiguous Select (Wand)" },
  { keys: "C", action: "Crop Tool (Non-Destructive default or Trim)" },
  { keys: "B / E / P", action: "Paintbrush / Eraser / Pencil" },
  { keys: "S / J (+Alt+Click)", action: "Clone / Heal (Alt+Click sets source crosshair)" },
  { keys: "I / T / N", action: "Eyedropper / Live Type / Pen Vector Path" },
  { keys: "Escape", action: "Cancel active stroke, preview, or dialog cleanly" },
];

const LAYER_SHORTCUTS: ShortcutRow[] = [
  { keys: "ArrowUp / ArrowDown", action: "Move focus across Layer Tree items" },
  { keys: "ArrowLeft / ArrowRight", action: "Collapse / Expand Layer Groups" },
  { keys: "F2", action: "Inline Rename focused Layer or Group" },
  { keys: "Space", action: "Toggle Layer Visibility" },
  { keys: "Delete / Backspace", action: "Delete selected Layer (undoable)" },
  { keys: "Mask / Layer Pill", action: "Explicitly switch edit target (Pixels vs Mask)" },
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
