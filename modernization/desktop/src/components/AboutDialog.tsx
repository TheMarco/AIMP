import React, { useEffect, useRef, useState } from "react";
import {
  Cpu,
  Info,
  Keyboard,
  Scales,
  Sparkle,
  Stack,
  X,
} from "@phosphor-icons/react";
import appIconUrl from "../assets/app-icon.png";
import aboutHeroUrl from "../assets/about-hero.jpg";

interface AboutDialogProps {
  open: boolean;
  gimpVersion?: string;
  onClose: () => void;
  onOpenDiagnostics: () => void;
  onOpenShortcuts: () => void;
}

export const AboutDialog: React.FC<AboutDialogProps> = ({
  open,
  gimpVersion = "3.2.8",
  onClose,
  onOpenDiagnostics,
  onOpenShortcuts,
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

  return (
    <dialog
      ref={dialogRef}
      className="native-dialog about-dialog"
      aria-labelledby="about-aimp-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      {/* Full-Bleed Cinema Optics Hero Artwork Banner */}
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
          aria-label="Close About AIMP"
          onClick={onClose}
        >
          <X size={14} weight="bold" aria-hidden="true" />
        </button>

        <div className="about-hero-content">
          <img
            src={appIconUrl}
            alt="AIMP application icon"
            className="about-app-icon"
            width={68}
            height={68}
          />
          <div className="about-hero-copy">
            <div className="about-title-row">
              <h2 id="about-aimp-title" className="about-title">
                AIMP
              </h2>
              <span className="about-ver-pill tabular">v1.0.0</span>
              <span className="about-gpl-pill">GPL-3.0-or-later</span>
            </div>
            <p className="about-fullname">AI Image Manipulation Program</p>
            <p className="about-tagline">
              Non-destructive photo, raster &amp; vector studio forged on GNU GIMP{" "}
              {gimpVersion}.
            </p>
          </div>
        </div>
      </div>

      {/* Tab Switcher */}
      <div className="about-body">
        <div className="about-tabs-bar">
          <div className="segmented-mini" role="tablist" aria-label="About AIMP sections">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "overview"}
              className={tab === "overview" ? "is-active" : ""}
              onClick={() => setTab("overview")}
            >
              Overview
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "license"}
              className={tab === "license" ? "is-active" : ""}
              onClick={() => setTab("license")}
            >
              GNU GPLv3 License &amp; Credits
            </button>
          </div>
          <span className="about-fork-note">Forked from GNU GIMP {gimpVersion}</span>
        </div>

        {tab === "overview" ? (
          <div className="about-overview">
            <div className="about-spec-grid">
              <div className="about-spec-card">
                <div className="about-spec-head">
                  <Cpu size={14} weight="fill" aria-hidden="true" />
                  <span>Native Core</span>
                </div>
                <strong>GNU GIMP {gimpVersion}</strong>
                <span>Zero-GTK persistent C worker · GEGL · babl · lcms2</span>
              </div>
              <div className="about-spec-card">
                <div className="about-spec-head">
                  <Sparkle size={14} weight="fill" aria-hidden="true" />
                  <span>Studio Engine</span>
                </div>
                <strong>WebGL2 + 10 Live FX</strong>
                <span>84 protocol commands · OKLCH/CMYK Color Studio · Split Wipe</span>
              </div>
              <div className="about-spec-card">
                <div className="about-spec-head">
                  <Stack size={14} weight="fill" aria-hidden="true" />
                  <span>XCF Fidelity</span>
                </div>
                <strong>100% Roundtrip</strong>
                <span>8 / 16 / 32-bit float · ICC profiles · Parametric shapes</span>
              </div>
            </div>

            <p className="about-attribution">
              <strong>AIMP (AI Image Manipulation Program)</strong> is an independent
              open-source fork and studio modernization built atop the untouched
              upstream <strong>GNU GIMP {gimpVersion}</strong> C engine (originally
              created by Spencer Kimball &amp; Peter Mattis and maintained by the GIMP
              Development Team). AIMP is free software licensed under the{" "}
              <strong>GNU General Public License v3.0 or later</strong> and does not
              imply official endorsement by the GIMP project or the GNOME Foundation.
            </p>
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
              Copyright © 1995–2026 Spencer Kimball, Peter Mattis, and the GIMP
              Development Team (upstream GIMP {gimpVersion} core &amp; libraries).
              <br />
              Copyright © 2026 AIMP Contributors (modernization shell, zero-GTK worker
              adapter, WebGL2 studio interface, and Pro Color Studio).
            </p>

            <p>
              This program is free software: you can redistribute it and/or modify it
              under the terms of the <strong>GNU General Public License</strong> as
              published by the Free Software Foundation, either version 3 of the
              License, or (at your option) any later version.
            </p>

            <p>
              This program is distributed in the hope that it will be useful, but{" "}
              <strong>WITHOUT ANY WARRANTY</strong>; without even the implied warranty
              of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the GNU
              General Public License (<code>COPYING</code> bundled inside{" "}
              <code>AIMP.app/Contents/Resources/COPYING</code>) for full details.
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
