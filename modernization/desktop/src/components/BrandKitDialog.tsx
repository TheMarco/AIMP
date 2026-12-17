import React, { useEffect, useRef, useState } from "react";
import { Check, Lock, LockOpen, Palette, Plus, Sparkle, Trash, X } from "@phosphor-icons/react";

export interface BrandKit {
  id: string;
  name: string;
  swatches: Array<{ name: string; hex: string }>;
  displayFont: string;
  bodyFont: string;
  stylePromptLock: string;
  styleLockEnabled: boolean;
}

const STORAGE_KEY = "neuralchroma.brand_kits.v1";

export const DEFAULT_BRAND_KITS: BrandKit[] = [
  {
    id: "kit-neuralchroma-editorial",
    name: "Nordic Studio Editorial",
    swatches: [
      { name: "Cobalt Accent", hex: "#2563EB" },
      { name: "Aurora Cyan", hex: "#06B6D4" },
      { name: "Amber Warmth", hex: "#F59E0B" },
      { name: "Obsidian Ink", hex: "#0F172A" },
      { name: "Glacier Paper", hex: "#F8FAFC" },
    ],
    displayFont: "Inter Bold",
    bodyFont: "SF Pro Text",
    stylePromptLock: "minimalist Nordic editorial studio lighting, Hasselblad medium format color science, clean architectural shadows, cobalt and warm amber accents, zero visual clutter",
    styleLockEnabled: false,
  },
  {
    id: "kit-luxury-print",
    name: "Luxury Print & Fashion",
    swatches: [
      { name: "Champagne Gold", hex: "#D4AF37" },
      { name: "Velvet Noir", hex: "#141218" },
      { name: "Crimson Lacquer", hex: "#9F1239" },
      { name: "Warm Alabaster", hex: "#F5EFE6" },
    ],
    displayFont: "Georgia Bold",
    bodyFont: "Avenir Next",
    stylePromptLock: "high-fashion magazine editorial photography, soft film grain, rich tactile matte tones, warm gold key light, balanced CMYK print gamut",
    styleLockEnabled: false,
  },
];

export function loadBrandKits(): BrandKit[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_BRAND_KITS;
    const parsed = JSON.parse(raw) as BrandKit[];
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULT_BRAND_KITS;
  } catch {
    return DEFAULT_BRAND_KITS;
  }
}

export function getActiveBrandStylePrompt(): string | null {
  const kits = loadBrandKits();
  const locked = kits.find((k) => k.styleLockEnabled && k.stylePromptLock.trim());
  return locked ? locked.stylePromptLock.trim() : null;
}

interface BrandKitDialogProps {
  open: boolean;
  onClose: () => void;
  onPickBrushColor: (hex: string) => void;
  onStyleLockChanged?: (prompt: string | null) => void;
}

export const BrandKitDialog: React.FC<BrandKitDialogProps> = ({
  open,
  onClose,
  onPickBrushColor,
  onStyleLockChanged,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [kits, setKits] = useState<BrandKit[]>(() => loadBrandKits());
  const [activeId, setActiveId] = useState<string>(() => loadBrandKits()[0]?.id ?? "");
  const [newSwatchHex, setNewSwatchHex] = useState("#6366f1");
  const [newSwatchName, setNewSwatchName] = useState("Brand Accent");
  const [copiedHex, setCopiedHex] = useState<string | null>(null);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (open && !dlg.open) dlg.showModal();
    else if (!open && dlg.open) dlg.close();
  }, [open]);

  const persist = (next: BrandKit[]) => {
    setKits(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
    const locked = next.find((k) => k.styleLockEnabled && k.stylePromptLock.trim());
    onStyleLockChanged?.(locked ? locked.stylePromptLock.trim() : null);
  };

  if (!open) return null;

  const active = kits.find((k) => k.id === activeId) ?? kits[0];

  const updateActive = (patch: Partial<BrandKit>) => {
    if (!active) return;
    persist(
      kits.map((k) => {
        if (k.id === active.id) return { ...k, ...patch };
        // Ensure only one brand style lock is active at a time
        if (patch.styleLockEnabled === true) return { ...k, styleLockEnabled: false };
        return k;
      })
    );
  };

  const addKit = () => {
    const id = `kit-${Date.now()}`;
    const next: BrandKit = {
      id,
      name: `Brand Kit ${kits.length + 1}`,
      swatches: [
        { name: "Primary", hex: "#3B82F6" },
        { name: "Dark Surface", hex: "#0F172A" },
      ],
      displayFont: "Inter Bold",
      bodyFont: "Inter",
      stylePromptLock: "",
      styleLockEnabled: false,
    };
    persist([...kits, next]);
    setActiveId(id);
  };

  return (
    <dialog
      ref={dialogRef}
      className="native-dialog"
      style={{ width: 760, maxWidth: "calc(100vw - 32px)" }}
      aria-labelledby="brand-kit-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="dialog-header">
        <h2 id="brand-kit-title" className="dialog-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Palette size={17} weight="duotone" color="#f59e0b" aria-hidden="true" />
          Brand Kit, Design Tokens &amp; AI Style-Lock Drawer
        </h2>
        <button type="button" className="icon-btn" aria-label="Close Brand Kit Studio" onClick={onClose}>
          <X size={15} aria-hidden="true" />
        </button>
      </div>

      <div className="dialog-body" style={{ display: "grid", gridTemplateColumns: "210px 1fr", gap: 14 }}>
        <div className="enhance-card" style={{ gap: 6 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: "var(--ink-secondary)", textTransform: "uppercase" }}>Brand Kits</span>
            <button type="button" className="btn-ghost" style={{ minHeight: 24, padding: "0 7px", fontSize: 11 }} onClick={addKit}>
              <Plus size={11} aria-hidden="true" /> New
            </button>
          </div>
          {kits.map((k) => (
            <button
              key={k.id}
              type="button"
              className={k.id === active?.id ? "btn-primary" : "btn-ghost"}
              style={{ justifyContent: "space-between", fontSize: 11.5 }}
              onClick={() => setActiveId(k.id)}
            >
              <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{k.name}</span>
              {k.styleLockEnabled && <Lock size={11} weight="fill" aria-hidden="true" />}
            </button>
          ))}
        </div>

        {active && (
          <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <input
                type="text"
                className="text-input"
                style={{ flex: 1, fontWeight: 700 }}
                value={active.name}
                onChange={(e) => updateActive({ name: e.target.value })}
                aria-label="Brand kit name"
              />
              {kits.length > 1 && (
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => {
                    const rem = kits.filter((k) => k.id !== active.id);
                    persist(rem);
                    setActiveId(rem[0].id);
                  }}
                >
                  <Trash size={13} aria-hidden="true" />
                </button>
              )}
            </div>

            <div className="enhance-card" style={{ gap: 8 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: "var(--ink-secondary)", textTransform: "uppercase" }}>
                Color Swatches (Click to Set Active Brush Color)
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 7 }}>
                {active.swatches.map((sw, idx) => (
                  <div
                    key={`${sw.hex}-${idx}`}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      padding: "4px 8px",
                      borderRadius: 8,
                      border: "1px solid var(--border-subtle)",
                      background: "rgba(255,255,255,0.03)",
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onPickBrushColor(sw.hex);
                        setCopiedHex(sw.hex);
                        window.setTimeout(() => setCopiedHex(null), 1200);
                      }}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 6,
                        border: "none",
                        background: "transparent",
                        color: "var(--ink-primary)",
                        cursor: "pointer",
                        padding: 0,
                        fontSize: 11.5,
                      }}
                    >
                      <span style={{ width: 16, height: 16, borderRadius: 4, background: sw.hex, border: "1px solid rgba(255,255,255,0.3)" }} />
                      <span>{sw.name}</span>
                      <code style={{ fontSize: 10.5, color: "var(--ink-secondary)" }}>
                        {copiedHex === sw.hex ? <Check size={11} color="#4ade80" aria-hidden="true" /> : sw.hex}
                      </code>
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Remove swatch ${sw.name}`}
                      onClick={() => updateActive({ swatches: active.swatches.filter((_, i) => i !== idx) })}
                    >
                      <X size={10} aria-hidden="true" />
                    </button>
                  </div>
                ))}
              </div>
              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <input type="color" value={newSwatchHex} onChange={(e) => setNewSwatchHex(e.target.value)} aria-label="New swatch color" />
                <input
                  type="text"
                  className="text-input"
                  style={{ flex: 1 }}
                  value={newSwatchName}
                  onChange={(e) => setNewSwatchName(e.target.value)}
                  placeholder="Swatch label…"
                  aria-label="New swatch name"
                />
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() =>
                    updateActive({
                      swatches: [...active.swatches, { name: newSwatchName.trim() || newSwatchHex, hex: newSwatchHex.toUpperCase() }],
                    })
                  }
                >
                  <Plus size={12} aria-hidden="true" /> Add Swatch
                </button>
              </div>
            </div>

            <div className="enhance-card" style={{ gap: 8 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: "var(--ink-secondary)", textTransform: "uppercase" }}>
                  AI Style Prompt Lock (Auto-Injected into Generative Fill &amp; Copilot)
                </span>
                <button
                  type="button"
                  className={active.styleLockEnabled ? "btn-primary" : "btn-ghost"}
                  style={{ fontSize: 11, minHeight: 26 }}
                  onClick={() => updateActive({ styleLockEnabled: !active.styleLockEnabled })}
                >
                  {active.styleLockEnabled ? (
                    <>
                      <Lock size={12} weight="fill" aria-hidden="true" /> Style Lock ON
                    </>
                  ) : (
                    <>
                      <LockOpen size={12} aria-hidden="true" /> Enable Style Lock
                    </>
                  )}
                </button>
              </div>
              <textarea
                className="text-input"
                rows={3}
                value={active.stylePromptLock}
                onChange={(e) => updateActive({ stylePromptLock: e.target.value })}
                placeholder="Describe lighting, lens, palette, and art-direction guardrails to keep every AI generation on-brand…"
                aria-label="AI Style Prompt Lock"
              />
            </div>
          </div>
        )}
      </div>

      <div className="dialog-footer">
        <button type="button" className="btn-primary" onClick={onClose}>
          <Sparkle size={14} weight="fill" aria-hidden="true" /> Done
        </button>
      </div>
    </dialog>
  );
};
