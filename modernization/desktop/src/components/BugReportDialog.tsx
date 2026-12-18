import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowSquareOut,
  BugBeetle,
  CaretDown,
  Check,
  Copy,
  ShieldCheck,
  X,
} from "@phosphor-icons/react";
import { openExternalUrl } from "../protocol";
import {
  BUG_CATEGORIES,
  BugReportCategory,
  DiagnosticContext,
  buildGithubIssueUrl,
  collectSystemDiagnostics,
  formatBugReportMarkdown,
} from "../utils/bugReport";

interface BugReportDialogProps {
  open: boolean;
  initialCategory?: BugReportCategory;
  initialTitle?: string;
  initialSummary?: string;
  diagnosticsContext: DiagnosticContext;
  onClose: () => void;
}

function openGithubExternal(url: string): void {
  void openExternalUrl(url).catch(() => {
    window.open(url, "_blank", "noopener,noreferrer");
  });
}

export const BugReportDialog: React.FC<BugReportDialogProps> = ({
  open,
  initialCategory = "ux",
  initialTitle = "",
  initialSummary = "",
  diagnosticsContext,
  onClose,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [category, setCategory] = useState<BugReportCategory>(initialCategory);
  const [title, setTitle] = useState(initialTitle);
  const [summary, setSummary] = useState(initialSummary);
  const [steps, setSteps] = useState("");
  const [includeDiagnostics, setIncludeDiagnostics] = useState(true);
  const [showSteps, setShowSteps] = useState(false);
  const [showDiagPreview, setShowDiagPreview] = useState(false);
  const [copied, setCopied] = useState(false);
  const [submittedNotice, setSubmittedNotice] = useState<string | null>(null);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open) {
      setCategory(initialCategory);
      setTitle(initialTitle);
      setSummary(initialSummary);
      setSteps("");
      setIncludeDiagnostics(true);
      setShowSteps(false);
      setShowDiagPreview(false);
      setCopied(false);
      setSubmittedNotice(null);
      if (!dlg.open) dlg.showModal();
    } else if (dlg.open) {
      dlg.close();
    }
  }, [initialCategory, initialSummary, initialTitle, open]);

  const diagnostics = useMemo(() => {
    if (!open) return { summaryLine: "", markdown: "" };
    return collectSystemDiagnostics(diagnosticsContext);
  }, [diagnosticsContext, open]);

  if (!open) return null;

  const activeCategoryMeta =
    BUG_CATEGORIES.find((c) => c.id === category) ?? BUG_CATEGORIES[0];

  const draft = {
    category,
    title,
    summary,
    steps,
    includeDiagnostics,
    diagnosticsMarkdown: diagnostics.markdown,
  };

  const handleCopyReport = () => {
    const md = formatBugReportMarkdown(draft);
    void navigator.clipboard?.writeText(md);
    setCopied(true);
    setSubmittedNotice(
      "Full report copied to clipboard — paste it in GitHub, Discord, X, or email."
    );
    window.setTimeout(() => setCopied(false), 2200);
  };

  const handleSubmitGithub = () => {
    const { url, truncated } = buildGithubIssueUrl(draft);
    if (truncated) {
      const md = formatBugReportMarkdown(draft);
      void navigator.clipboard?.writeText(md);
    }
    openGithubExternal(url);
    setSubmittedNotice(
      truncated
        ? "Opened GitHub Issue form and copied full diagnostics to clipboard. Tip: paste screenshots directly into GitHub."
        : "Opened pre-filled GitHub Issue form in your browser. Tip: you can paste screenshots directly into GitHub."
    );
  };

  return (
    <dialog
      ref={dialogRef}
      className="native-dialog bug-report-dialog"
      aria-labelledby="bug-report-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="dialog-header">
        <h2 id="bug-report-title" className="dialog-title bug-report-title">
          <BugBeetle size={18} weight="duotone" color="#f59e0b" aria-hidden="true" />
          <span>Report a Bug · NeuralChroma</span>
        </h2>
        <button
          type="button"
          className="icon-btn"
          aria-label="Close Report a Bug"
          onClick={onClose}
        >
          <X size={15} aria-hidden="true" />
        </button>
      </div>

      <div className="dialog-body bug-report-body scroller">
        <div className="bug-category-row" role="radiogroup" aria-label="Report category">
          {BUG_CATEGORIES.map((cat) => (
            <button
              key={cat.id}
              type="button"
              role="radio"
              aria-checked={category === cat.id}
              className={`bug-cat-chip ${category === cat.id ? "is-active" : ""}`}
              onClick={() => setCategory(cat.id)}
            >
              {cat.label}
            </button>
          ))}
        </div>

        <label className="bug-field">
          <span className="bug-field-label">Short title</span>
          <input
            type="text"
            className="text-input bug-text-input"
            value={title}
            autoFocus
            placeholder={
              category === "idea"
                ? "Short summary of your idea"
                : "One-line summary of the bug"
            }
            onChange={(e) => setTitle(e.target.value)}
          />
        </label>

        <label className="bug-field">
          <span className="bug-field-label">
            {category === "idea" ? "What would you like to see?" : "What happened?"}
          </span>
          <textarea
            className="text-input bug-textarea"
            rows={4}
            value={summary}
            placeholder={activeCategoryMeta.placeholder}
            onChange={(e) => setSummary(e.target.value)}
          />
        </label>

        {category !== "idea" && (
          <div className="bug-steps-disclosure">
            <button
              type="button"
              className="bug-disclosure-btn"
              aria-expanded={showSteps}
              onClick={() => setShowSteps((v) => !v)}
            >
              <CaretDown
                size={12}
                weight="bold"
                style={{
                  transform: showSteps ? "rotate(0deg)" : "rotate(-90deg)",
                  transition: "transform 140ms ease",
                }}
                aria-hidden="true"
              />
              <span>Add steps to reproduce (optional)</span>
            </button>
            {showSteps && (
              <textarea
                className="text-input bug-textarea"
                rows={3}
                value={steps}
                placeholder={"1. Open an image\n2. ...\n3. Notice ..."}
                onChange={(e) => setSteps(e.target.value)}
              />
            )}
          </div>
        )}

        <div className="enhance-card bug-diag-card">
          <div className="bug-diag-head">
            <label className="bug-diag-toggle">
              <input
                type="checkbox"
                checked={includeDiagnostics}
                onChange={(e) => setIncludeDiagnostics(e.target.checked)}
              />
              <span>Include anonymized system, GPU &amp; error diagnostics</span>
            </label>
            <button
              type="button"
              className="btn btn-ghost btn-xs"
              onClick={() => setShowDiagPreview((v) => !v)}
            >
              {showDiagPreview ? "Hide details" : "Inspect"}
            </button>
          </div>

          <div className="bug-diag-summary tabular">{diagnostics.summaryLine}</div>

          <div className="bug-privacy-note">
            <ShieldCheck size={13} weight="fill" aria-hidden="true" />
            <span>
              Never includes your images, filenames, layer names, prompts, or API keys. You review everything on GitHub before posting.
            </span>
          </div>

          {showDiagPreview && (
            <pre className="bug-diag-preview scroller">{diagnostics.markdown}</pre>
          )}
        </div>

        {submittedNotice && (
          <div className="bug-submitted-notice" role="status">
            {submittedNotice}
          </div>
        )}
      </div>

      <div className="dialog-footer update-dialog-footer">
        <div className="btn-group">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={handleCopyReport}
            title="Copy Markdown report (great if you don't have a GitHub account)"
          >
            {copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
            <span>{copied ? "Copied Report" : "Copy Report"}</span>
          </button>
        </div>

        <div className="btn-group update-dialog-primary-actions">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Close
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleSubmitGithub}
          >
            <ArrowSquareOut size={14} weight="bold" aria-hidden="true" />
            <span>Submit on GitHub</span>
          </button>
        </div>
      </div>
    </dialog>
  );
};
