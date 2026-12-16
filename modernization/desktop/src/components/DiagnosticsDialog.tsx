import React, { useEffect, useRef, useState } from "react";
import {
  DiagnosticsReport,
  DocumentSnapshot,
  getDiagnosticsReport,
} from "../protocol";

interface DiagnosticsDialogProps {
  open: boolean;
  doc: DocumentSnapshot | null;
  onClose: () => void;
}

export const DiagnosticsDialog: React.FC<DiagnosticsDialogProps> = ({
  open,
  doc,
  onClose,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [report, setReport] = useState<DiagnosticsReport | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setCopied(false);
      dialog.showModal();
      void getDiagnosticsReport()
        .then(setReport)
        .catch(() => setReport(null));
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const summaryText = JSON.stringify(
    {
      ...report,
      activeDocument: doc
        ? {
            name: doc.name,
            width: doc.width,
            height: doc.height,
            precision: doc.precision,
            colorProfile: doc.colorProfile?.name,
            protectedOpen: doc.compatibility?.protectedOpen ?? false,
            compatibilityIssues: doc.compatibility?.issues.length ?? doc.warnings.length,
          }
        : null,
      platformLimitations: {
        macos: "Primary verified target (Apple Silicon, sRGB display profile via lcms2).",
        linux: "CI build definition provided; interactive WebKitGTK QA pending.",
        windows: "CI build definition provided; interactive WebView2 QA pending.",
        color: "Working precision up to 32f preserved; wide-gamut Display P3 output & soft-proofing scheduled for M5+.",
      },
    },
    null,
    2
  );

  return (
    <dialog
      ref={dialogRef}
      className="native-dialog"
      aria-labelledby="diag-dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="dialog-header">
        <h2 id="diag-dialog-title" className="dialog-title">
          Diagnostics &amp; Platform Limitations
        </h2>
      </div>
      <div className="dialog-body">
        <p className="dialog-lead">
          Privacy-safe engine diagnostics (excludes artwork pixels and user files).
          Zero-GTK GIMP 3.2.8 native C worker over binary stdin/stdout pipe.
        </p>

        {report && (
          <div className="resolved-note tabular" style={{ marginBottom: 10 }}>
            <div>
              <strong>Build:</strong> {report.appName} v{report.appVersion} ·{" "}
              {report.os}/{report.arch}
            </div>
            <div>
              <strong>Worker:</strong>{" "}
              {report.worker.running
                ? `Running (PID ${report.worker.pid}, GIMP ${report.worker.gimpVersion})`
                : report.worker.crashed
                ? `Exited (${report.worker.lastExitNote})`
                : "Idle"}
            </div>
            <div>
              <strong>Recovery checkpoints:</strong> {report.recoverableCount} stored in{" "}
              <code>{report.configDir}</code>
            </div>
          </div>
        )}

        <pre className="diag-pre tabular">{summaryText}</pre>
      </div>
      <div className="dialog-footer">
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => {
            void navigator.clipboard?.writeText(summaryText).then(() => {
              setCopied(true);
            });
          }}
        >
          {copied ? "Copied JSON" : "Copy Report"}
        </button>
        <button type="button" className="btn btn-primary" onClick={onClose}>
          Close
        </button>
      </div>
    </dialog>
  );
};
