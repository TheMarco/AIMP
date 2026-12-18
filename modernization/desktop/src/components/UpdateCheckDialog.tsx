import React, { useEffect, useRef, useState } from "react";
import {
  ArrowSquareOut,
  ArrowsClockwise,
  Check,
  CheckCircle,
  Copy,
  DownloadSimple,
  Sparkle,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import { UpdateCheckResult, openExternalUrl } from "../protocol";

interface UpdateCheckDialogProps {
  open: boolean;
  checking: boolean;
  result: UpdateCheckResult | null;
  error: string | null;
  autoCheckEnabled: boolean;
  onToggleAutoCheck: (enabled: boolean) => void;
  onRecheck: () => void;
  onSkipVersion: (version: string) => void;
  onClose: () => void;
}

const BREW_UPGRADE_CMD = "brew upgrade --cask themarco/neuralchroma/neuralchroma";

function launchUrl(url: string): void {
  void openExternalUrl(url).catch(() => {
    window.open(url, "_blank", "noopener,noreferrer");
  });
}

export const UpdateCheckDialog: React.FC<UpdateCheckDialogProps> = ({
  open,
  checking,
  result,
  error,
  autoCheckEnabled,
  onToggleAutoCheck,
  onRecheck,
  onSkipVersion,
  onClose,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [copiedBrew, setCopiedBrew] = useState(false);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open) {
      if (!dlg.open) dlg.showModal();
    } else if (dlg.open) {
      dlg.close();
    }
  }, [open]);

  if (!open) return null;

  const isMac = result?.os === "macos" || navigator.platform.toLowerCase().includes("mac");
  const downloadLabel = result?.downloadAssetName
    ? `Download ${result.downloadAssetName}`
    : isMac
      ? "Download Latest macOS Release"
      : "Download Latest Release";

  return (
    <dialog
      ref={dialogRef}
      className="native-dialog"
      style={{ width: 560, maxWidth: "calc(100vw - 32px)" }}
      aria-labelledby="update-check-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="dialog-header">
        <h2 id="update-check-title" className="dialog-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Sparkle size={17} weight="duotone" color="#38bdf8" aria-hidden="true" />
          Software Updates · NeuralChroma
        </h2>
        <button type="button" className="icon-btn" aria-label="Close Software Updates" onClick={onClose}>
          <X size={15} aria-hidden="true" />
        </button>
      </div>

      <div className="dialog-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {checking && (
          <div className="enhance-card" style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <ArrowsClockwise size={18} aria-hidden="true" />
            <div>
              <strong style={{ fontSize: 13 }}>Checking GitHub Releases for updates…</strong>
              <div style={{ fontSize: 11.5, color: "var(--ink-secondary)" }}>
                Contacting <code>github.com/TheMarco/NeuralChroma</code> (read-only, zero telemetry).
              </div>
            </div>
          </div>
        )}

        {!checking && error && (
          <div className="enhance-card" style={{ gap: 6, borderColor: "rgba(239,68,68,0.35)" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 7, color: "#fca5a5" }}>
              <WarningCircle size={17} weight="fill" aria-hidden="true" />
              <strong style={{ fontSize: 13 }}>Could not reach update server</strong>
            </div>
            <div style={{ fontSize: 11.5, color: "var(--ink-secondary)" }}>{error}</div>
          </div>
        )}

        {!checking && !error && result && !result.updateAvailable && (
          <div className="enhance-card" style={{ gap: 6, borderColor: "rgba(52,211,153,0.35)" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 7, color: "#6ee7b7" }}>
              <CheckCircle size={18} weight="fill" aria-hidden="true" />
              <strong style={{ fontSize: 13.5 }}>NeuralChroma is up to date!</strong>
            </div>
            <div style={{ fontSize: 12, color: "var(--ink-secondary)" }}>
              You are running <strong>v{result.currentVersion}</strong> (latest published release: <strong>v{result.latestVersion}</strong>).
            </div>
          </div>
        )}

        {!checking && !error && result && result.updateAvailable && (
          <>
            <div
              className="enhance-card"
              style={{
                gap: 6,
                background: "linear-gradient(135deg, rgba(56,189,248,0.12), rgba(168,85,247,0.10))",
                borderColor: "rgba(56,189,248,0.45)",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
                <strong style={{ fontSize: 14, color: "#e0f2fe" }}>
                  {result.releaseName} is available!
                </strong>
                <span className="about-ver-pill tabular">
                  v{result.currentVersion} → v{result.latestVersion}
                </span>
              </div>
              {result.publishedAt && (
                <div style={{ fontSize: 11, color: "var(--ink-secondary)" }}>
                  Published {new Date(result.publishedAt).toLocaleDateString()} · Signed &amp; verified on GitHub Releases
                </div>
              )}
            </div>

            {result.releaseNotes.trim() && (
              <div className="enhance-card" style={{ gap: 6 }}>
                <strong style={{ fontSize: 11, textTransform: "uppercase", color: "var(--ink-secondary)" }}>
                  What&apos;s New in v{result.latestVersion}
                </strong>
                <pre
                  style={{
                    margin: 0,
                    maxHeight: 200,
                    overflowY: "auto",
                    whiteSpace: "pre-wrap",
                    fontFamily: "var(--font-ui)",
                    fontSize: 11.5,
                    lineHeight: 1.48,
                    color: "var(--ink-primary)",
                  }}
                >
                  {result.releaseNotes}
                </pre>
              </div>
            )}

            {isMac && (
              <div className="enhance-card" style={{ gap: 5 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span style={{ fontSize: 11, color: "var(--ink-secondary)" }}>Or upgrade via Homebrew Cask:</span>
                  <button
                    type="button"
                    className="btn btn-secondary btn-xs"
                    onClick={() => {
                      void navigator.clipboard?.writeText(BREW_UPGRADE_CMD);
                      setCopiedBrew(true);
                      setTimeout(() => setCopiedBrew(false), 1800);
                    }}
                  >
                    {copiedBrew ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
                    {copiedBrew ? "Copied" : "Copy Command"}
                  </button>
                </div>
                <code style={{ fontSize: 11 }}>{BREW_UPGRADE_CMD}</code>
              </div>
            )}
          </>
        )}

        <label style={{ display: "inline-flex", alignItems: "center", gap: 7, fontSize: 11.5, color: "var(--ink-secondary)", cursor: "pointer" }}>
          <input
            type="checkbox"
            checked={autoCheckEnabled}
            onChange={(e) => onToggleAutoCheck(e.target.checked)}
          />
          <span>Automatically check for NeuralChroma updates on launch</span>
        </label>
      </div>

      <div className="dialog-footer" style={{ justifyContent: "space-between" }}>
        <div className="btn-group">
          <button type="button" className="btn btn-secondary" disabled={checking} onClick={onRecheck}>
            <ArrowsClockwise size={13} aria-hidden="true" /> Check Again
          </button>
          {result?.updateAvailable && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                onSkipVersion(result.latestVersion);
                onClose();
              }}
            >
              Skip v{result.latestVersion}
            </button>
          )}
        </div>

        <div className="btn-group">
          {result && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => launchUrl(result.releaseUrl)}
            >
              <ArrowSquareOut size={13} aria-hidden="true" /> Release Page
            </button>
          )}
          {result?.updateAvailable ? (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => launchUrl(result.downloadUrl)}
            >
              <DownloadSimple size={14} weight="bold" aria-hidden="true" /> {downloadLabel}
            </button>
          ) : (
            <button type="button" className="btn btn-primary" onClick={onClose}>
              Done
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
};
