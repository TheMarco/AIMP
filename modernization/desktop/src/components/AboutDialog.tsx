import React, { useEffect, useRef, useState } from "react";
import {
  ArrowSquareOut,
  ArrowsClockwise,
  BookOpenText,
  BugBeetle,
  Cpu,
  GitCommit,
  Globe,
  Info,
  Keyboard,
  Scales,
  Sparkle,
  Stack,
  X,
} from "@phosphor-icons/react";
import appIconUrl from "../assets/app-icon.png";
import aboutHeroUrl from "../assets/about-hero.jpg";
import { openExternalUrl } from "../protocol";

interface AboutDialogProps {
  open: boolean;
  gimpVersion?: string;
  onClose: () => void;
  onOpenDiagnostics: () => void;
  onOpenShortcuts: () => void;
  onOpenManual?: () => void;
  onCheckUpdates?: () => void;
  onReportBug?: () => void;
}

const CREATOR_X_URL = "https://x.com/aianddesign";
const CREATOR_WEB_URL = "https://ai-created.com";
const GIMP_COMMIT_URL =
  "https://gitlab.gnome.org/GNOME/gimp/-/commit/75be47e81dd7bf146ec0ad77b9b01b9671e2c3b7";

function launchExternal(url: string): void {
  void openExternalUrl(url).catch(() => {
    window.open(url, "_blank", "noopener,noreferrer");
  });
}

export const AboutDialog: React.FC<AboutDialogProps> = ({
  open,
  gimpVersion = "3.2.8",
  onClose,
  onOpenDiagnostics,
  onOpenShortcuts,
  onOpenManual,
  onCheckUpdates,
  onReportBug,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [tab, setTab] = useState<"overview" | "license">("overview");

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setTab("overview");
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const handleLinkClick = (url: string) => (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    launchExternal(url);
  };

  return (
    <dialog
      ref={dialogRef}
      className="native-dialog about-dialog"
      aria-labelledby="about-neuralchroma-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      {/* Full-Bleed AI-Age Photonics Splash Artwork Banner */}
      <div className="about-hero">
        <img
          src={aboutHeroUrl}
          alt=""
          className="about-hero-img"
          aria-hidden="true"
        />
        <div className="about-hero-scrim" aria-hidden="true" />

        <button
          type="button"
          className="about-close-btn"
          aria-label="Close About NeuralChroma"
          onClick={onClose}
        >
          <X size={14} weight="bold" aria-hidden="true" />
        </button>

        <div className="about-hero-top">
          <span className="about-ai-kicker">
            <Sparkle size={11} weight="fill" aria-hidden="true" />
            <span>Image Studio for the AI Age</span>
          </span>
        </div>

        <div className="about-hero-content">
          <img
            src={appIconUrl}
            alt="NeuralChroma application icon"
            className="about-app-icon"
            width={72}
            height={72}
          />
          <div className="about-hero-copy">
            <div className="about-title-row">
              <h2 id="about-neuralchroma-title" className="about-title">
                NeuralChroma
              </h2>
              <span className="about-ver-pill tabular">v1.4.3</span>
              <span className="about-gpl-pill">GPL-3.0-or-later</span>
            </div>
            <p className="about-fullname">The AI-Age Image Studio</p>
            <p className="about-tagline">
              Optical color science fused with native neural intelligence — built to beat every image editor on Earth.
            </p>
          </div>
        </div>

        <div className="about-splash-strip" aria-label="Core studio capabilities">
          <span>WebGL2 32-Bit HDR</span>
          <span className="about-strip-dot" aria-hidden="true">·</span>
          <span>2-Way MCP &amp; Vision-LLM</span>
          <span className="about-strip-dot" aria-hidden="true">·</span>
          <span>8/16-Bit Layered PSD, PSB &amp; XCF</span>
          <span className="about-strip-dot" aria-hidden="true">·</span>
          <span>Zero-GTK Core</span>
        </div>
      </div>

      {/* Body & Tabs */}
      <div className="about-body">
        <div className="about-tabs-bar">
          <div className="segmented-mini" role="tablist" aria-label="About NeuralChroma sections">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "overview"}
              className={tab === "overview" ? "is-active" : ""}
              onClick={() => setTab("overview")}
            >
              Origin &amp; Credits
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "license"}
              className={tab === "license" ? "is-active" : ""}
              onClick={() => setTab("license")}
            >
              GNU GPLv3 License
            </button>
          </div>
          <span className="about-fork-note">Forked from GNU GIMP {gimpVersion}</span>
        </div>

        {tab === "overview" ? (
          <div className="about-overview">
            {/* Creator Credit Card */}
            <div className="about-creator-card">
              <div className="about-creator-main">
                <span className="about-creator-kicker">Created by</span>
                <strong className="about-creator-name">
                  Marco van Hylckama Vlieg
                </strong>
              </div>
              <div className="about-creator-links">
                <a
                  href={CREATOR_X_URL}
                  className="about-link-pill"
                  onClick={handleLinkClick(CREATOR_X_URL)}
                  title="Follow @AIandDesign on X"
                >
                  <span>@AIandDesign</span>
                  <ArrowSquareOut size={12} weight="bold" aria-hidden="true" />
                </a>
                <a
                  href={CREATOR_WEB_URL}
                  className="about-link-pill"
                  onClick={handleLinkClick(CREATOR_WEB_URL)}
                  title="Visit ai-created.com"
                >
                  <Globe size={12} weight="bold" aria-hidden="true" />
                  <span>ai-created.com</span>
                  <ArrowSquareOut size={12} weight="bold" aria-hidden="true" />
                </a>
              </div>
            </div>

            {/* Origin Story & Commit Quote */}
            <div className="about-origin-card">
              <div className="about-origin-head">
                <span className="about-origin-badge">Why NeuralChroma Exists</span>
                <a
                  href={GIMP_COMMIT_URL}
                  className="about-commit-link"
                  onClick={handleLinkClick(GIMP_COMMIT_URL)}
                  title="View the original GIMP GitLab commit"
                >
                  <GitCommit size={13} weight="bold" aria-hidden="true" />
                  <code>GNOME/gimp@75be47e8</code>
                  <ArrowSquareOut size={11} weight="bold" aria-hidden="true" />
                </a>
              </div>

              <blockquote className="about-origin-quote">
                &ldquo;For anyone reading this though: there is zero tolerance for actual
                code/text/image/other contributed to GIMP codebase. We don&apos;t want your
                crap in our work, so don&apos;t even try.&rdquo;
              </blockquote>

              <p className="about-origin-story">
                This entire project was created by{" "}
                <strong>Marco van Hylckama Vlieg</strong> in reaction to that
                particularly arrogant commit message from a GIMP team member — a big{" "}
                <strong>&ldquo;Whatever, chuds!&rdquo;</strong> turned into an image
                editor designed to beat every single image editing program in the world
                and be as <strong>AI-first</strong> as possible.
              </p>
            </div>

            {/* Technical Spec Grid */}
            <div className="about-spec-grid">
              <div className="about-spec-card">
                <div className="about-spec-head">
                  <Cpu size={14} weight="fill" aria-hidden="true" />
                  <span>Native Core</span>
                </div>
                <strong>GNU GIMP {gimpVersion}</strong>
                <span>Zero-GTK C worker · 118 commands · GEGL · babl · lcms2</span>
              </div>
              <div className="about-spec-card">
                <div className="about-spec-head">
                  <Sparkle size={14} weight="fill" aria-hidden="true" />
                  <span>AI-First Studio</span>
                </div>
                <strong>MCP + Vision-LLM</strong>
                <span>Local MCP Server · Art Director · Apple Neural · Agent Mode</span>
              </div>
              <div className="about-spec-card">
                <div className="about-spec-head">
                  <Stack size={14} weight="fill" aria-hidden="true" />
                  <span>Pro Engine</span>
                </div>
                <strong>WebGL2 + XCF / PSD / PSB</strong>
                <span>8/16-bit Layered PSD/PSB · 22+ Live FX · 32-bit HDR · CMYK</span>
              </div>
            </div>
          </div>
        ) : (
          <div className="about-license-box scroller">
            <div className="about-license-banner">
              <Scales size={16} weight="fill" aria-hidden="true" />
              <div>
                <strong>GNU General Public License v3.0 or later (GPL-3.0-or-later)</strong>
                <span>
                  Modified derivative fork of GNU GIMP {gimpVersion} — December 2026
                </span>
              </div>
            </div>

            <p>
              Copyright © 2026{" "}
              <strong>Marco van Hylckama Vlieg</strong> (
              <a
                href={CREATOR_X_URL}
                className="about-inline-link"
                onClick={handleLinkClick(CREATOR_X_URL)}
              >
                @AIandDesign
              </a>{" "}
              /{" "}
              <a
                href={CREATOR_WEB_URL}
                className="about-inline-link"
                onClick={handleLinkClick(CREATOR_WEB_URL)}
              >
                ai-created.com
              </a>
              ) and NeuralChroma Contributors (AI-first studio shell, zero-GTK worker adapter,
              WebGL2 engine, Universal MCP Studio, Local MCP Server, and Vision-LLM Art
              Director).
              <br />
              Copyright © 1995–2026 Spencer Kimball, Peter Mattis, and the GIMP
              Development Team (upstream GIMP {gimpVersion} core &amp; libraries).
            </p>

            <p>
              This program is free software: you can redistribute it and/or modify it
              under the terms of the <strong>GNU General Public License</strong> as
              published by the Free Software Foundation, either version 3 of the
              License, or (at your option) any later version. NeuralChroma is an independent
              open-source fork and does not imply official endorsement by the GIMP
              project or the GNOME Foundation.
            </p>

            <p>
              This program is distributed in the hope that it will be useful, but{" "}
              <strong>WITHOUT ANY WARRANTY</strong>; without even the implied warranty
              of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU
              General Public License (<code>COPYING</code> bundled inside{" "}
              <code>NeuralChroma.app/Contents/Resources/COPYING</code>) for full details.
            </p>

            <p>
              <strong>Upstream Components &amp; Notices:</strong> GIMP Core (
              <code>GPL-3.0-or-later</code>), libgimp / GEGL / babl (
              <code>LGPL-3.0-or-later</code> / <code>GPL-3.0-or-later</code>), Little
              CMS (<code>MIT</code>), Tauri 2 &amp; React (<code>MIT / Apache-2.0</code>
              ). Full third-party notices and corresponding source pointers are bundled
              in <code>Contents/Resources/THIRD_PARTY_NOTICES.md</code>.
            </p>
          </div>
        )}
      </div>

      <div className="dialog-footer about-footer">
        <div className="btn-group">
          {onCheckUpdates && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                onClose();
                onCheckUpdates();
              }}
            >
              <ArrowsClockwise size={13} style={{ verticalAlign: "-2px", marginRight: 5 }} aria-hidden="true" />
              Check for Updates…
            </button>
          )}
          {onOpenManual && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                onClose();
                onOpenManual();
              }}
            >
              <BookOpenText size={13} style={{ verticalAlign: "-2px", marginRight: 5 }} aria-hidden="true" />
              Complete Manual
            </button>
          )}
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              onClose();
              onOpenDiagnostics();
            }}
          >
            <Info size={13} style={{ verticalAlign: "-2px", marginRight: 5 }} aria-hidden="true" />
            Diagnostics
          </button>
          {onReportBug && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                onClose();
                onReportBug();
              }}
            >
              <BugBeetle size={13} aria-hidden="true" />
              Report a Bug…
            </button>
          )}
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              onClose();
              onOpenShortcuts();
            }}
          >
            <Keyboard size={13} style={{ verticalAlign: "-2px", marginRight: 5 }} aria-hidden="true" />
            Shortcuts
          </button>
        </div>
        <button type="button" className="btn btn-primary" onClick={onClose}>
          Done
        </button>
      </div>
    </dialog>
  );
};
