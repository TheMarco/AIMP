import React, { useEffect, useRef, useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { FolderOpen, Palette, X } from "@phosphor-icons/react";
import { DocumentSnapshot } from "../protocol";

export type ColorModeOption = "rgb" | "grayscale";
export type PrecisionOption = "u8" | "u16" | "f32";
export type ProfilePreset =
  | "srgb"
  | "display-p3"
  | "adobe-rgb"
  | "linear-srgb"
  | "gray-srgb"
  | "none";
export type RenderingIntent = "perceptual" | "relative" | "saturation" | "absolute";

interface ColorProfileDialogProps {
  open: boolean;
  doc: DocumentSnapshot | null;
  busy: boolean;
  simulationLabel: string;
  onClose: () => void;
  onConvertMode: (mode: ColorModeOption) => Promise<void>;
  onConvertPrecision: (precision: PrecisionOption) => Promise<void>;
  onColorProfileAction: (params: {
    action: "convert" | "assign" | "softProof";
    preset?: ProfilePreset;
    iccPath?: string;
    intent?: RenderingIntent;
    bpc?: boolean;
  }) => Promise<void>;
}

export const ColorProfileDialog: React.FC<ColorProfileDialogProps> = ({
  open,
  doc,
  busy,
  simulationLabel,
  onClose,
  onConvertMode,
  onConvertPrecision,
  onColorProfileAction,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [preset, setPreset] = useState<ProfilePreset>("display-p3");
  const [customIccPath, setCustomIccPath] = useState("");
  const [intent, setIntent] = useState<RenderingIntent>("relative");
  const [bpc, setBpc] = useState(true);
  const [proofPreset, setProofPreset] = useState<ProfilePreset>("srgb");

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) dlg.showModal();
    else if (!open && dlg.open) dlg.close();
  }, [open]);

  if (!open || !doc) return null;

  const isRgb = doc.colorProfile?.isRgb !== false;
  const prec = doc.precision || "u8-non-linear";
  const currentPrec: PrecisionOption = prec.startsWith("u16")
    ? "u16"
    : prec.startsWith("float")
    ? "f32"
    : "u8";

  const handleBrowseIcc = async () => {
    const picked = await openDialog({
      multiple: false,
      title: "Select ICC Color Profile",
      filters: [{ name: "ICC Color Profiles", extensions: ["icc", "icm"] }],
    });
    if (typeof picked === "string" && picked.length > 0) {
      setCustomIccPath(picked);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="native-dialog"
      style={{ width: 520, maxWidth: "calc(100vw - 32px)" }}
      aria-labelledby="color-profile-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="dialog-header">
        <h2
          id="color-profile-title"
          className="dialog-title"
          style={{ display: "flex", alignItems: "center", gap: 8 }}
        >
          <Palette size={17} weight="duotone" aria-hidden="true" />
          Color Mode, Bit Depth &amp; ICC Profiles
        </h2>
        <button
          type="button"
          className="icon-btn"
          aria-label="Close Color Profile dialog"
          onClick={onClose}
        >
          <X size={15} aria-hidden="true" />
        </button>
      </div>

      <div className="dialog-body" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        {/* Live Active Space Summary */}
        <div
          style={{
            padding: "10px 12px",
            borderRadius: 10,
            background: "var(--surface-well)",
            border: "1px solid var(--border-subtle)",
            display: "flex",
            flexDirection: "column",
            gap: 4,
            fontSize: 12,
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between" }}>
            <span style={{ color: "var(--ink-secondary)" }}>Active Working Profile</span>
            <strong>{doc.colorProfile?.name || "Built-in sRGB"}</strong>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between" }}>
            <span style={{ color: "var(--ink-secondary)" }}>Color Model &amp; Precision</span>
            <strong className="tabular">
              {isRgb ? "RGB Color" : "Grayscale"} · {prec}
            </strong>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between" }}>
            <span style={{ color: "var(--ink-secondary)" }}>Soft Proof Simulation</span>
            <strong>{simulationLabel || "Off"}</strong>
          </div>
        </div>

        {/* Color Mode & Bit Depth */}
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1.4fr", gap: 10 }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
            <span className="field-label">Color Mode</span>
            <div className="segmented-mini" role="group" aria-label="Image color mode">
              <button
                type="button"
                className={isRgb ? "is-active" : ""}
                disabled={busy}
                onClick={() => void onConvertMode("rgb")}
              >
                RGB
              </button>
              <button
                type="button"
                className={!isRgb ? "is-active" : ""}
                disabled={busy}
                onClick={() => void onConvertMode("grayscale")}
              >
                Grayscale
              </button>
            </div>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
            <span className="field-label">Bit Depth / Channel</span>
            <div className="segmented-mini" role="group" aria-label="Bit depth precision">
              <button
                type="button"
                className={currentPrec === "u8" ? "is-active" : ""}
                disabled={busy}
                onClick={() => void onConvertPrecision("u8")}
              >
                8-bit
              </button>
              <button
                type="button"
                className={currentPrec === "u16" ? "is-active" : ""}
                disabled={busy}
                onClick={() => void onConvertPrecision("u16")}
              >
                16-bit
              </button>
              <button
                type="button"
                className={currentPrec === "f32" ? "is-active" : ""}
                disabled={busy}
                onClick={() => void onConvertPrecision("f32")}
              >
                32-bit Float
              </button>
            </div>
          </div>
        </div>

        {/* Convert or Assign ICC Profile */}
        <div
          style={{
            padding: "11px 12px",
            borderRadius: 10,
            border: "1px solid var(--border-subtle)",
            display: "flex",
            flexDirection: "column",
            gap: 10,
          }}
        >
          <span className="field-label" style={{ fontWeight: 650 }}>
            Convert or Assign ICC Color Profile
          </span>
          <div style={{ display: "flex", gap: 8 }}>
            <select
              className="select-input"
              style={{ flex: 1 }}
              aria-label="Target ICC profile preset"
              value={preset}
              onChange={(e) => {
                setPreset(e.target.value as ProfilePreset);
                setCustomIccPath("");
              }}
            >
              <option value="srgb">sRGB IEC61966-2.1 (Web / Standard)</option>
              <option value="display-p3">Display P3 (Apple Wide Gamut)</option>
              <option value="adobe-rgb">Adobe RGB (1998 · Print)</option>
              <option value="linear-srgb">Linear sRGB (VFX / 32-bit Compositing)</option>
              <option value="gray-srgb">D65 Grayscale (sRGB TRC)</option>
            </select>
            <button
              type="button"
              className="btn btn-secondary btn-xs"
              onClick={() => void handleBrowseIcc()}
              title="Load a custom .icc / .icm profile from disk"
            >
              <FolderOpen size={13} style={{ marginRight: 4 }} aria-hidden="true" />
              .icc…
            </button>
          </div>
          {customIccPath && (
            <div className="field-hint truncate">Custom ICC: {customIccPath}</div>
          )}

          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <select
              className="select-input"
              style={{ flex: 1 }}
              aria-label="Color rendering intent"
              value={intent}
              onChange={(e) => setIntent(e.target.value as RenderingIntent)}
            >
              <option value="relative">Intent: Relative Colorimetric</option>
              <option value="perceptual">Intent: Perceptual (Photos)</option>
              <option value="saturation">Intent: Saturation (Graphics)</option>
              <option value="absolute">Intent: Absolute Colorimetric</option>
            </select>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12 }}>
              <input
                type="checkbox"
                checked={bpc}
                onChange={(e) => setBpc(e.target.checked)}
              />
              Black Point Comp.
            </label>
          </div>

          <div style={{ display: "flex", gap: 8 }}>
            <button
              type="button"
              className="btn btn-primary btn-xs"
              disabled={busy}
              onClick={() =>
                void onColorProfileAction({
                  action: "convert",
                  preset: customIccPath ? undefined : preset,
                  iccPath: customIccPath || undefined,
                  intent,
                  bpc,
                })
              }
            >
              Convert Pixels to Profile
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-xs"
              disabled={busy}
              onClick={() =>
                void onColorProfileAction({
                  action: "assign",
                  preset: customIccPath ? undefined : preset,
                  iccPath: customIccPath || undefined,
                })
              }
            >
              Assign Profile Tag
            </button>
          </div>
        </div>

        {/* Soft Proofing */}
        <div
          style={{
            padding: "11px 12px",
            borderRadius: 10,
            border: "1px solid var(--border-subtle)",
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          <span className="field-label" style={{ fontWeight: 650 }}>
            Soft Proofing Simulation Profile
          </span>
          <div style={{ display: "flex", gap: 8 }}>
            <select
              className="select-input"
              style={{ flex: 1 }}
              aria-label="Soft proof target profile"
              value={proofPreset}
              onChange={(e) => setProofPreset(e.target.value as ProfilePreset)}
            >
              <option value="srgb">Simulate sRGB Web Output</option>
              <option value="display-p3">Simulate Apple Display P3</option>
              <option value="adobe-rgb">Simulate Adobe RGB Print</option>
              <option value="none">Disable Soft Proofing</option>
            </select>
            <button
              type="button"
              className="btn btn-secondary btn-xs"
              disabled={busy}
              onClick={() =>
                void onColorProfileAction({
                  action: "softProof",
                  preset: proofPreset,
                  intent,
                  bpc,
                })
              }
            >
              Apply Proof
            </button>
          </div>
        </div>
      </div>

      <div className="dialog-footer">
        <button type="button" className="btn btn-primary" onClick={onClose}>
          Done
        </button>
      </div>
    </dialog>
  );
};
