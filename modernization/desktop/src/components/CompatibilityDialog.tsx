import React, { useEffect, useRef } from "react";

interface CompatibilityDialogProps {
  open: boolean;
  documentName: string;
  documentPath: string;
  warnings: string[];
  onClose: () => void;
  onCloseDocument: () => void;
}

export const CompatibilityDialog: React.FC<CompatibilityDialogProps> = ({
  open,
  documentName,
  documentPath,
  warnings,
  onClose,
  onCloseDocument,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      className="native-dialog"
      aria-labelledby="compat-dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="dialog-header">
        <h2 id="compat-dialog-title" className="dialog-title">
          Compatibility warnings — {documentName}
        </h2>
      </div>
      <div className="dialog-body">
        <p className="dialog-lead">
          Native GIMP emitted {warnings.length}{" "}
          {warnings.length === 1 ? "warning" : "warnings"} while opening this
          project. The displayed composite may omit unsupported or missing GEGL
          operations. Keep the original untouched and save only via{" "}
          <strong>Save Copy</strong>.
        </p>
        <p className="dialog-path">{documentPath}</p>
        <ul className="warning-list">
          {warnings.map((w, idx) => (
            <li key={idx} className="warning-item">
              <span className="warning-badge">Approximate / Missing</span>
              <span>{w}</span>
            </li>
          ))}
        </ul>
      </div>
      <div className="dialog-footer">
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => {
            onClose();
            onCloseDocument();
          }}
        >
          Close Document
        </button>
        <button
          type="button"
          className="btn btn-primary"
          onClick={onClose}
        >
          Inspect Protected (Copy-Only)
        </button>
      </div>
    </dialog>
  );
};
