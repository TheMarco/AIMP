import React, { useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle, Play, Sparkle, X } from "@phosphor-icons/react";
import { LutPresetId } from "./LutAndRangePopover";

export interface CopilotStep {
  id: string;
  label: string;
  detail: string;
  action:
    | { kind: "filter"; op: string; name: string; properties: Record<string, unknown> }
    | { kind: "lut"; preset: LutPresetId; strength: number }
    | { kind: "vision"; action: "lift-subject" | "select-sky" | "auto-enhance" | "super-res"; scale?: 2 | 4 }
    | { kind: "freq-sep"; radius: number }
    | { kind: "style"; patch: Record<string, unknown> }
    | { kind: "crop-aspect"; ratioW: number; ratioH: number }
    | { kind: "precision"; precision: "u8" | "u16" | "f32" }
    | { kind: "profile"; preset: "srgb" | "display-p3" | "adobe-rgb" }
    | { kind: "align-center" }
    | { kind: "flip"; direction: "horizontal" | "vertical" }
    | { kind: "flatten" };
}

export function planNaturalLanguageEdits(prompt: string): CopilotStep[] {
  const p = prompt.toLowerCase();
  const steps: CopilotStep[] = [];
  let seq = 0;
  const add = (label: string, detail: string, action: CopilotStep["action"]) => {
    seq += 1;
    steps.push({ id: `s-${seq}`, label, detail, action });
  };

  // 1. Local Apple Vision Subject / Sky / Enhance / Upscale
  if (/(remove|cut ?out|isolate|lift).*(bg|background|subject)/.test(p)) {
    add("Remove Background (Apple Neural Engine)", "mask.fromPng via VNGenerateForegroundInstanceMask", {
      kind: "vision",
      action: "lift-subject",
    });
  }
  if (/select sky|mask sky/.test(p)) {
    add("Isolate Sky Matte", "Local horizon & sky segmentation mask", {
      kind: "vision",
      action: "select-sky",
    });
  }
  if (/auto[- ]?enhance|fix lighting|magic enhance/.test(p)) {
    add("Apple ML Auto-Enhance", "Local CoreImage automatic exposure & balance", {
      kind: "vision",
      action: "auto-enhance",
    });
  }
  if (/upscale|super ?res|4x|2x/.test(p)) {
    const scale: 2 | 4 = /4x/.test(p) ? 4 : 2;
    add(`Metal Super-Resolution (${scale}×)`, "CoreImage Lanczos + edge sharpening", {
      kind: "vision",
      action: "super-res",
      scale,
    });
  }
  if (/frequency separation|skin retouch|portrait retouch/.test(p)) {
    add("Frequency Separation", "Split Texture (Grain Merge) & Color/Tone layers", {
      kind: "freq-sep",
      radius: 4.0,
    });
  }

  // 2. Cinema LUTs & Color Moods
  if (/teal.*orange|cinematic|blockbuster|movie/.test(p)) {
    add("3D LUT · Teal & Orange", "Non-destructive cinema grade layer (85%)", {
      kind: "lut",
      preset: "teal-orange",
      strength: 0.85,
    });
  } else if (/portra|vintage|film look|warm film/.test(p)) {
    add("3D LUT · Kodak Portra 400", "Warm skin tones & golden rolloff (85%)", {
      kind: "lut",
      preset: "kodak-portra",
      strength: 0.85,
    });
  } else if (/velvia|vivid landscape|punchy/.test(p)) {
    add("3D LUT · Fuji Velvia 50", "Deep saturated landscape grade (80%)", {
      kind: "lut",
      preset: "fuji-velvia",
      strength: 0.8,
    });
  } else if (/matte|faded|moody|editorial/.test(p)) {
    add("3D LUT · Matte Film", "Lifted blacks & editorial tone (80%)", {
      kind: "lut",
      preset: "matte-film",
      strength: 0.8,
    });
  } else if (/noir|black.?and.?white|b&w|monochrome/.test(p)) {
    add("3D LUT · Monochrome Noir", "High-contrast silver-gelatin B&W", {
      kind: "lut",
      preset: "noir-bw",
      strength: 1.0,
    });
  } else if (/bleach/.test(p)) {
    add("3D LUT · Bleach Bypass", "Gritty high-contrast silver retention", {
      kind: "lut",
      preset: "bleach-bypass",
      strength: 0.85,
    });
  }

  // 3. Non-Destructive GEGL Color & Tone Adjustments
  if (/warm|golden|sunset/.test(p) && !/portra/.test(p)) {
    add("Warm White Balance", "gegl:color-temperature 6500K → 8200K", {
      kind: "filter",
      op: "gegl:color-temperature",
      name: "Warm Tone",
      properties: { originalTemperature: 6500, intendedTemperature: 8200 },
    });
  }
  if (/cool|cold|icy|blue tint/.test(p)) {
    add("Cool White Balance", "gegl:color-temperature 6500K → 5000K", {
      kind: "filter",
      op: "gegl:color-temperature",
      name: "Cool Tone",
      properties: { originalTemperature: 6500, intendedTemperature: 5000 },
    });
  }
  if (/brighten|lift exposure|lighter/.test(p)) {
    add("Brighten Exposure (+0.45 EV)", "Live non-destructive gegl:exposure", {
      kind: "filter",
      op: "gegl:exposure",
      name: "Brighten",
      properties: { exposure: 0.45, blackLevel: 0 },
    });
  }
  if (/darken|darker|underexpose/.test(p)) {
    add("Darken Exposure (-0.45 EV)", "Live non-destructive gegl:exposure", {
      kind: "filter",
      op: "gegl:exposure",
      name: "Darken",
      properties: { exposure: -0.45, blackLevel: 0 },
    });
  }
  if (/lift shadow|recover shadow|shadow/.test(p) && !/drop shadow/.test(p)) {
    add("Lift Shadows & Recover Highlights", "gegl:shadows-highlights (+32 / -18)", {
      kind: "filter",
      op: "gegl:shadows-highlights",
      name: "Tone Recovery",
      properties: { shadows: 32, highlights: -18, whitepoint: 0, radius: 100 },
    });
  }
  if (/contrast|punch/.test(p)) {
    add("Boost Contrast", "gegl:brightness-contrast (1.22×)", {
      kind: "filter",
      op: "gegl:brightness-contrast",
      name: "Contrast Punch",
      properties: { brightness: 0.02, contrast: 1.22 },
    });
  }
  if (/vibran|saturat|pop color/.test(p)) {
    add("Boost Vibrance & Saturation", "gegl:saturation (1.28×)", {
      kind: "filter",
      op: "gegl:saturation",
      name: "Vibrance Boost",
      properties: { scale: 1.28 },
    });
  }
  if (/desaturat|muted/.test(p)) {
    add("Muted Desaturation", "gegl:saturation (0.65×)", {
      kind: "filter",
      op: "gegl:saturation",
      name: "Muted Color",
      properties: { scale: 0.65 },
    });
  }
  if (/invert/.test(p)) {
    add("Invert Colors", "gegl:invert-gamma", {
      kind: "filter",
      op: "gegl:invert-gamma",
      name: "Invert",
      properties: {},
    });
  }

  // 4. Optics & Stylize Filters
  if (/sharpen|crisp|clarity/.test(p)) {
    add("Unsharp Mask (Sharpen)", "gegl:unsharp-mask (stdDev 2.4, scale 0.9)", {
      kind: "filter",
      op: "gegl:unsharp-mask",
      name: "Crisp Sharpen",
      properties: { stdDev: 2.4, scale: 0.9, threshold: 0 },
    });
  }
  if (/denoise|smooth noise|clean grain/.test(p)) {
    add("Smart Denoise", "gegl:noise-reduction (4 iterations)", {
      kind: "filter",
      op: "gegl:noise-reduction",
      name: "Smart Denoise",
      properties: { iterations: 4 },
    });
  }
  if (/grain|film texture/.test(p)) {
    add("Subtle Film Grain", "gegl:noise-rgb (0.06)", {
      kind: "filter",
      op: "gegl:noise-rgb",
      name: "Film Grain",
      properties: { red: 0.06, green: 0.06, blue: 0.06, alpha: 0 },
    });
  }
  if (/vignette/.test(p)) {
    add("Lens Vignette", "gegl:vignette soft edge falloff", {
      kind: "filter",
      op: "gegl:vignette",
      name: "Vignette",
      properties: { radius: 1.0, softness: 0.72, gamma: 2.0, proportion: 1.0 },
    });
  }
  if (/bloom|dreamy|soft glow/.test(p)) {
    add("Dreamy Bloom Glow", "gegl:bloom highlight halation", {
      kind: "filter",
      op: "gegl:bloom",
      name: "Bloom Glow",
      properties: { threshold: 52, softness: 28, radius: 18, strength: 48 },
    });
  }
  if (/\bblur\b|gaussian/.test(p)) {
    add("Gaussian Blur", "gegl:gaussian-blur (6 px)", {
      kind: "filter",
      op: "gegl:gaussian-blur",
      name: "Gaussian Blur",
      properties: { stdDevX: 6, stdDevY: 6 },
    });
  }

  // 5. Layer Styles (Drop Shadow, Stroke, Outer Glow)
  if (/drop shadow|white stroke|outline|outer glow/.test(p)) {
    const patch: Record<string, unknown> = { globalLightAngle: 135 };
    if (/drop shadow/.test(p)) {
      patch.dropShadow = { enabled: true, blur: 18, distance: 12, opacity: 0.55, color: "#000000" };
    }
    if (/stroke|outline/.test(p)) {
      patch.stroke = { enabled: true, size: 5, position: "outside", opacity: 1.0, color: "#FFFFFF" };
    }
    if (/outer glow/.test(p)) {
      patch.outerGlow = { enabled: true, radius: 16, opacity: 0.7, color: "#5EA3FF" };
    }
    add("Apply Layer Styles (fx)", "Non-destructive shadow / stroke / glow", { kind: "style", patch });
  }

  // 6. Geometry, Aspect Crop, Color Space & Bit Depth
  if (/center/.test(p)) {
    add("Center Active Layer", "layer.alignCenter", { kind: "align-center" });
  }
  if (/flip horizontal|mirror/.test(p)) {
    add("Flip Horizontal", "image.flip horizontal", { kind: "flip", direction: "horizontal" });
  }
  if (/4:5|instagram portrait/.test(p)) {
    add("Crop to 4:5 (Instagram)", "Center-weighted 4:5 aspect crop", { kind: "crop-aspect", ratioW: 4, ratioH: 5 });
  } else if (/16:9|youtube|widescreen/.test(p)) {
    add("Crop to 16:9 (Widescreen)", "Center-weighted 16:9 aspect crop", { kind: "crop-aspect", ratioW: 16, ratioH: 9 });
  } else if (/9:16|story|reel|tiktok/.test(p)) {
    add("Crop to 9:16 (Story / Reel)", "Center-weighted 9:16 aspect crop", { kind: "crop-aspect", ratioW: 9, ratioH: 16 });
  } else if (/1:1|square/.test(p)) {
    add("Crop to 1:1 (Square)", "Center-weighted 1:1 aspect crop", { kind: "crop-aspect", ratioW: 1, ratioH: 1 });
  }
  if (/16-?bit/.test(p)) {
    add("Convert to 16-bit/Channel", "image.convertPrecision u16", { kind: "precision", precision: "u16" });
  } else if (/32-?bit/.test(p)) {
    add("Convert to 32-bit Float", "image.convertPrecision f32", { kind: "precision", precision: "f32" });
  }
  if (/display p3|\bp3\b/.test(p)) {
    add("Convert Profile → Display P3", "image.colorProfile display-p3", { kind: "profile", preset: "display-p3" });
  } else if (/adobe rgb/.test(p)) {
    add("Convert Profile → Adobe RGB", "image.colorProfile adobe-rgb", { kind: "profile", preset: "adobe-rgb" });
  }
  if (/flatten/.test(p)) {
    add("Flatten Image", "image.flatten", { kind: "flatten" });
  }

  return steps;
}

interface AiCopilotDialogProps {
  open: boolean;
  busy: boolean;
  onClose: () => void;
  onRunPlan: (steps: CopilotStep[], onStepDone: (idx: number) => void) => Promise<void>;
}

const EXAMPLE_PROMPTS = [
  "Make it moody cinematic teal and orange, lift shadows, add subtle film grain, vignette, and crop 4:5",
  "Remove background, add a soft drop shadow and white stroke, and center on canvas",
  "Portrait retouch with frequency separation, warm tone, dreamy bloom, and sharpen",
  "Auto-enhance, convert to 16-bit Display P3, boost vibrance, and sharpen",
];

export const AiCopilotDialog: React.FC<AiCopilotDialogProps> = ({
  open,
  busy,
  onClose,
  onRunPlan,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const [prompt, setPrompt] = useState("");
  const [doneIdx, setDoneIdx] = useState<number>(-1);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open) {
      setDoneIdx(-1);
      if (!el.open) el.showModal();
    } else if (el.open) {
      el.close();
    }
  }, [open]);

  const plannedSteps = useMemo(() => planNaturalLanguageEdits(prompt), [prompt]);

  if (!open) return null;

  const execute = async () => {
    if (plannedSteps.length === 0) return;
    setRunning(true);
    setDoneIdx(-1);
    try {
      await onRunPlan(plannedSteps, (idx) => setDoneIdx(idx));
    } finally {
      setRunning(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="native-dialog"
      style={{ width: 640, maxWidth: "calc(100vw - 32px)" }}
      aria-labelledby="copilot-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="dialog-header">
        <h2 id="copilot-title" className="dialog-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Sparkle size={17} weight="duotone" aria-hidden="true" />
          AIMP Action Copilot · Natural Language → Real GIMP Commands
        </h2>
        <button type="button" className="icon-btn" aria-label="Close AI Action Copilot" onClick={onClose}>
          <X size={15} aria-hidden="true" />
        </button>
      </div>

      <div className="dialog-body" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <textarea
          className="text-input"
          rows={3}
          placeholder="Describe your edit (e.g. 'warm up the shadows, boost vibrance, add film grain, vignette, and crop 4:5')…"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
              e.preventDefault();
              void execute();
            }
          }}
          style={{ width: "100%", resize: "vertical", fontFamily: "inherit", fontSize: 13 }}
        />

        <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
          {EXAMPLE_PROMPTS.map((ex, i) => (
            <button key={i} type="button" className="btn btn-secondary btn-xs" onClick={() => setPrompt(ex)}>
              Preset {i + 1}
            </button>
          ))}
        </div>

        <div className="enhance-card" style={{ gap: 6 }}>
          <div style={{ fontSize: 11, fontWeight: 650, color: "var(--ink-secondary)", textTransform: "uppercase" }}>
            Non-Destructive Execution Plan ({plannedSteps.length} real GIMP / Neural steps)
          </div>
          {plannedSteps.length === 0 ? (
            <div style={{ fontSize: 12, color: "var(--ink-secondary)" }}>
              Type instructions above — every step compiles into real, 100% undoable non-destructive layers, masks, GEGL filters, LUTs, and crops (works 100% offline!).
            </div>
          ) : (
            plannedSteps.map((st, idx) => (
              <div
                key={st.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "6px 8px",
                  borderRadius: 8,
                  background: doneIdx >= idx ? "rgba(34, 197, 94, 0.14)" : "rgba(255,255,255,0.04)",
                  fontSize: 12,
                }}
              >
                <div>
                  <strong>{idx + 1}. {st.label}</strong>
                  <div style={{ fontSize: 10.5, color: "var(--ink-secondary)" }}>{st.detail}</div>
                </div>
                {doneIdx >= idx && <CheckCircle size={16} weight="fill" color="#4ADE80" aria-hidden="true" />}
              </div>
            ))
          )}
        </div>
      </div>

      <div className="dialog-footer">
        <button type="button" className="btn btn-secondary" onClick={onClose}>
          Close
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy || running || plannedSteps.length === 0}
          onClick={() => void execute()}
        >
          <Play size={14} weight="fill" aria-hidden="true" /> {running ? "Executing Steps…" : `Run ${plannedSteps.length} Real Steps (⌘↵)`}
        </button>
      </div>
    </dialog>
  );
};
