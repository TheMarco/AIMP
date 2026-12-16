import React, { useEffect, useRef, useState } from "react";
import {
  CommandSchemaEntry,
  DiagnosticsReport,
  DocumentSnapshot,
  EngineInventory,
  docCommand,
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
  const [inventory, setInventory] = useState<EngineInventory | null>(null);
  const [commands, setCommands] = useState<CommandSchemaEntry[]>([]);
  const [tab, setTab] = useState<"diag" | "inventory" | "commands">("diag");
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
      void docCommand<EngineInventory>("session.inventory")
        .then((env) => {
          if (env.ok && env.data) setInventory(env.data);
        })
        .catch(() => {});
      void docCommand<{ count: number; commands: CommandSchemaEntry[] }>(
        "session.commands"
      )
        .then((env) => {
          if (env.ok && env.data?.commands) setCommands(env.data.commands);
        })
        .catch(() => {});
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const summaryText = JSON.stringify(
    {
      ...report,
      inventory,
      registeredCommands: commands.length,
      activeDocument: doc
        ? {
            name: doc.name,
            width: doc.width,
            height: doc.height,
            precision: doc.precision,
            colorProfile: doc.colorProfile?.name,
            protectedOpen: doc.compatibility?.protectedOpen ?? false,
            compatibilityIssues:
              doc.compatibility?.issues.length ?? doc.warnings.length,
          }
        : null,
      platformLimitations: {
        macos:
          "Primary verified target (Apple Silicon, sRGB display profile via lcms2).",
        linux: "CI build definition provided; interactive WebKitGTK QA pending.",
        windows:
          "CI build definition provided; interactive WebView2 QA pending.",
        color:
          "Working precision up to 32f preserved; Display P3 & CMYK soft-proofing post-1.0.",
      },
    },
    null,
    2
  );

  return (
    <dialog
      ref={dialogRef}
      className="native-dialog recipe-dialog"
      aria-labelledby="diag-dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="dialog-header">
        <h2 id="diag-dialog-title" className="dialog-title">
          Diagnostics, Inventory &amp; Command Schema
        </h2>
      </div>
      <div className="dialog-body">
        <div
          className="panel-tab-row"
          role="tablist"
          aria-label="Diagnostics sections"
          style={{ marginBottom: 10 }}
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === "diag"}
            className={`btn ${tab === "diag" ? "btn-primary" : "btn-secondary"}`}
            onClick={() => setTab("diag")}
          >
            Diagnostics
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "inventory"}
            className={`btn ${
              tab === "inventory" ? "btn-primary" : "btn-secondary"
            }`}
            onClick={() => setTab("inventory")}
          >
            Engine Inventory
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "commands"}
            className={`btn ${
              tab === "commands" ? "btn-primary" : "btn-secondary"
            }`}
            onClick={() => setTab("commands")}
          >
            Commands ({commands.length})
          </button>
        </div>

        {tab === "diag" && (
          <>
            <p className="dialog-lead">
              Privacy-safe engine diagnostics (excludes artwork pixels, prompts,
              and private files). Zero-GTK GIMP 3.2.8 C worker over binary pipe.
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
                  <strong>Recovery checkpoints:</strong>{" "}
                  {report.recoverableCount}
                </div>
              </div>
            )}
            <pre className="diag-pre tabular">{summaryText}</pre>
          </>
        )}

        {tab === "inventory" && (
          <div className="compat-groups">
            {inventory ? (
              <>
                <div className="resolved-note tabular">
                  <strong>Native Core:</strong> GIMP {inventory.gimpVersion} ·
                  GEGL {inventory.geglVersion} ({inventory.totalGeglOperations}{" "}
                  operations) · babl {inventory.bablVersion} · GTK Linked:{" "}
                  <strong>{String(inventory.gtkLinked)}</strong>
                </div>
                <div className="compat-group">
                  <strong>Format Codecs</strong>
                  <ul className="warning-list" style={{ marginTop: 6 }}>
                    {inventory.codecs.map((c) => (
                      <li key={c.format} className="warning-item tabular">
                        <span className="warning-badge">
                          {c.format.toUpperCase()}
                        </span>
                        <span>
                          Import: {c.canImport ? "Yes" : "No"} · Export:{" "}
                          {c.canExport ? "Yes" : "No"} ·{" "}
                          {c.required ? "Required" : "Optional"} ({c.loaderOp} /{" "}
                          {c.saverOp})
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div className="compat-group">
                  <strong>Live Non-Destructive Filters</strong>
                  <ul className="warning-list" style={{ marginTop: 6 }}>
                    {inventory.liveFilters.map((f) => (
                      <li key={f.operation} className="warning-item tabular">
                        <span className="warning-badge">
                          {f.available ? "Ready" : "Missing"}
                        </span>
                        <span>
                          {f.label} (<code>{f.operation}</code>)
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              </>
            ) : (
              <p className="field-hint">
                Open a document or start the worker to inspect live GEGL inventory.
              </p>
            )}
          </div>
        )}

        {tab === "commands" && (
          <div className="compat-group">
            <ul className="warning-list">
              {commands.map((c) => (
                <li key={c.id} className="warning-item tabular">
                  <span className="warning-badge">{c.category}</span>
                  <div>
                    <code>{c.id}</code> (v{c.version}) ·{" "}
                    {c.mutatesDocument ? "mutates" : "read-only"}
                    {c.createsUndo ? " · undoable" : ""}
                    {c.previewSupported ? " · live preview" : ""}
                    {c.requiredGrants.length > 0
                      ? ` · grants: ${c.requiredGrants.join(", ")}`
                      : ""}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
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
