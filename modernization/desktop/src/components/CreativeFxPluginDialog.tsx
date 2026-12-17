import React, { useEffect, useRef, useState } from "react";
import { Code, MagicWand, Plus, Sparkle, Trash, X } from "@phosphor-icons/react";
import {
  LayerNode,
  UserPluginSpec,
  layerExportPngBytes,
  pluginsDelete,
  pluginsList,
  pluginsSave,
} from "../protocol";
import { compilePixelKernel } from "../utils/safeKernel";

type FxId =
  | "anamorphic-flare"
  | "chromatic-aberration"
  | "vhs-glitch"
  | "pixel-dither"
  | "crt-scanlines"
  | "isometric-extrude"
  | "watercolor"
  | "blueprint"
  | "kaleidoscope"
  | "aerochrome";

const PRO_FX_LIST: Array<{ id: FxId; name: string; tag: string; defaultStrength: number }> = [
  { id: "anamorphic-flare", name: "Anamorphic Cinema Flare", tag: "Optics", defaultStrength: 0.72 },
  { id: "chromatic-aberration", name: "Chromatic Aberration", tag: "Optics", defaultStrength: 0.55 },
  { id: "vhs-glitch", name: "VHS / Analog Glitch", tag: "Retro", defaultStrength: 0.58 },
  { id: "pixel-dither", name: "Pixel-Art Bayer Dither", tag: "Retro", defaultStrength: 0.65 },
  { id: "crt-scanlines", name: "CRT Phosphor Tube", tag: "Retro", defaultStrength: 0.62 },
  { id: "isometric-extrude", name: "Isometric 3D Extrude", tag: "3D FX", defaultStrength: 0.55 },
  { id: "watercolor", name: "Watercolor Pigment Paper", tag: "Artistic", defaultStrength: 0.68 },
  { id: "blueprint", name: "Technical Blueprint", tag: "Schematic", defaultStrength: 0.85 },
  { id: "kaleidoscope", name: "Optical Prism Kaleido", tag: "Optics", defaultStrength: 0.6 },
  { id: "aerochrome", name: "Infrared Aerochrome", tag: "Film", defaultStrength: 0.82 },
];

const BAYER4 = [
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
];

function applyProFx(
  src: Uint8ClampedArray,
  w: number,
  h: number,
  fx: FxId,
  strength: number
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(src.length);
  const sample = (x: number, y: number, c: number) => {
    const cx = Math.max(0, Math.min(w - 1, x));
    const cy = Math.max(0, Math.min(h - 1, y));
    return src[(cy * w + cx) * 4 + c];
  };

  if (fx === "chromatic-aberration") {
    const shift = Math.max(1, Math.round(strength * Math.max(4, w * 0.018)));
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const dx = (x - w * 0.5) / Math.max(1, w * 0.5);
        const s = Math.round(dx * shift);
        out[i] = sample(x + s, y, 0);
        out[i + 1] = src[i + 1];
        out[i + 2] = sample(x - s, y, 2);
        out[i + 3] = src[i + 3];
      }
    }
    return out;
  }

  if (fx === "anamorphic-flare") {
    out.set(src);
    // Horizontal streak accumulation from bright specular highlights
    const streakR = Math.max(12, Math.round(w * 0.22 * strength));
    for (let y = 0; y < h; y++) {
      let rowEnergy = 0;
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const lum = (src[i] + src[i + 1] + src[i + 2]) / 765;
        if (lum > 0.78) rowEnergy += (lum - 0.78) * 1.6;
      }
      if (rowEnergy < 0.8) continue;
      const gain = Math.min(1.0, (rowEnergy / Math.max(1, streakR)) * strength * 1.45);
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        out[i] = Math.min(255, Math.round(out[i] + gain * 46));
        out[i + 1] = Math.min(255, Math.round(out[i + 1] + gain * 135));
        out[i + 2] = Math.min(255, Math.round(out[i + 2] + gain * 255));
      }
    }
    return out;
  }

  if (fx === "vhs-glitch") {
    const maxShift = Math.max(2, Math.round(strength * w * 0.04));
    for (let y = 0; y < h; y++) {
      const band = Math.sin(y * 0.14) * Math.sin(y * 0.037);
      const tear = band > 0.72 ? Math.round((band - 0.72) * maxShift * 4.5) : 0;
      const chroma = Math.max(1, Math.round(strength * 5));
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const scan = y % 3 === 0 ? 0.86 : 1.0;
        const grain = (((x * 1103515245 + y * 12345) >>> 16) & 31) - 16;
        out[i] = Math.max(0, Math.min(255, Math.round(sample(x + tear + chroma, y, 0) * scan + grain * strength)));
        out[i + 1] = Math.max(0, Math.min(255, Math.round(sample(x + tear, y, 1) * scan + grain * strength * 0.7)));
        out[i + 2] = Math.max(0, Math.min(255, Math.round(sample(x + tear - chroma, y, 2) * scan + grain * strength)));
        out[i + 3] = src[i + 3];
      }
    }
    return out;
  }

  if (fx === "pixel-dither") {
    const cell = Math.max(2, Math.round(2 + strength * 8));
    const levels = Math.max(3, Math.round(7 - strength * 4));
    for (let y = 0; y < h; y++) {
      const sy = Math.floor(y / cell) * cell;
      for (let x = 0; x < w; x++) {
        const sx = Math.floor(x / cell) * cell;
        const bayer = (BAYER4[(Math.floor(y / cell) & 3) * 4 + (Math.floor(x / cell) & 3)] / 16 - 0.5) * (255 / levels);
        const i = (y * w + x) * 4;
        const si = (sy * w + sx) * 4;
        for (let c = 0; c < 3; c++) {
          const v = Math.max(0, Math.min(255, src[si + c] + bayer));
          out[i + c] = Math.round((Math.round((v / 255) * (levels - 1)) / (levels - 1)) * 255);
        }
        out[i + 3] = src[si + 3];
      }
    }
    return out;
  }

  if (fx === "crt-scanlines") {
    for (let y = 0; y < h; y++) {
      const ny = (y / Math.max(1, h)) * 2 - 1;
      for (let x = 0; x < w; x++) {
        const nx = (x / Math.max(1, w)) * 2 - 1;
        const barrel = 1 + (nx * nx + ny * ny) * 0.14 * strength;
        const sx = Math.round(((nx * barrel) * 0.5 + 0.5) * w);
        const sy = Math.round(((ny * barrel) * 0.5 + 0.5) * h);
        const i = (y * w + x) * 4;
        if (sx < 0 || sx >= w || sy < 0 || sy >= h) {
          out[i] = 8; out[i + 1] = 10; out[i + 2] = 14; out[i + 3] = 255;
          continue;
        }
        const scan = y % 2 === 0 ? 1.0 - 0.38 * strength : 1.04;
        const vig = Math.max(0.25, 1.0 - (nx * nx + ny * ny) * 0.35 * strength);
        const triad = x % 3;
        out[i] = Math.min(255, Math.round(sample(sx, sy, 0) * scan * vig * (triad === 0 ? 1.12 : 0.94)));
        out[i + 1] = Math.min(255, Math.round(sample(sx, sy, 1) * scan * vig * (triad === 1 ? 1.12 : 0.94)));
        out[i + 2] = Math.min(255, Math.round(sample(sx, sy, 2) * scan * vig * (triad === 2 ? 1.12 : 0.94)));
        out[i + 3] = src[(sy * w + sx) * 4 + 3];
      }
    }
    return out;
  }

  if (fx === "isometric-extrude") {
    const depth = Math.max(4, Math.round(strength * Math.min(w, h) * 0.06));
    out.fill(0);
    // Cast dark stepped isometric shadow trail first, then stamp crisp top surface
    for (let d = depth; d >= 1; d--) {
      const shade = 0.25 + (1 - d / depth) * 0.35;
      for (let y = 0; y < h; y++) {
        const ty = y + d;
        if (ty >= h) continue;
        for (let x = 0; x < w; x++) {
          const tx = x + d;
          if (tx >= w) continue;
          const si = (y * w + x) * 4;
          if (src[si + 3] < 24) continue;
          const di = (ty * w + tx) * 4;
          out[di] = Math.round(src[si] * shade * 0.72);
          out[di + 1] = Math.round(src[si + 1] * shade * 0.8);
          out[di + 2] = Math.round(src[si + 2] * shade);
          out[di + 3] = 255;
        }
      }
    }
    for (let i = 0; i < src.length; i += 4) {
      if (src[i + 3] >= 24) {
        out[i] = src[i]; out[i + 1] = src[i + 1]; out[i + 2] = src[i + 2]; out[i + 3] = src[i + 3];
      }
    }
    return out;
  }

  if (fx === "watercolor") {
    const r = Math.max(1, Math.round(1 + strength * 3));
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let ra = 0, ga = 0, ba = 0, cnt = 0;
        for (let ky = -r; ky <= r; ky += r) {
          for (let kx = -r; kx <= r; kx += r) {
            ra += sample(x + kx, y + ky, 0);
            ga += sample(x + kx, y + ky, 1);
            ba += sample(x + kx, y + ky, 2);
            cnt++;
          }
        }
        const paper = Math.sin(x * 0.35) * Math.cos(y * 0.35) * 9 * strength;
        const i = (y * w + x) * 4;
        const quant = 22;
        out[i] = Math.max(0, Math.min(255, Math.round(Math.round(ra / cnt / quant) * quant + paper)));
        out[i + 1] = Math.max(0, Math.min(255, Math.round(Math.round(ga / cnt / quant) * quant + paper)));
        out[i + 2] = Math.max(0, Math.min(255, Math.round(Math.round(ba / cnt / quant) * quant + paper)));
        out[i + 3] = src[i + 3];
      }
    }
    return out;
  }

  if (fx === "blueprint") {
    for (let y = 0; y < h; y++) {
      const gridY = y % 32 === 0 ? 18 : 0;
      for (let x = 0; x < w; x++) {
        const gridX = x % 32 === 0 ? 18 : 0;
        const lC = (sample(x, y, 0) + sample(x, y, 1) + sample(x, y, 2)) / 3;
        const lR = (sample(x + 1, y, 0) + sample(x + 1, y, 1) + sample(x + 1, y, 2)) / 3;
        const lD = (sample(x, y + 1, 0) + sample(x, y + 1, 1) + sample(x, y + 1, 2)) / 3;
        const edge = Math.min(255, Math.hypot(lR - lC, lD - lC) * (2.5 + strength * 4.5));
        const i = (y * w + x) * 4;
        out[i] = Math.min(255, Math.round(12 + edge * 0.88 + (gridX || gridY)));
        out[i + 1] = Math.min(255, Math.round(52 + edge * 0.82 + (gridX || gridY) * 1.2));
        out[i + 2] = Math.min(255, Math.round(122 + edge * 0.55 + (gridX || gridY) * 1.4));
        out[i + 3] = src[i + 3];
      }
    }
    return out;
  }

  if (fx === "kaleidoscope") {
    const segs = Math.max(4, Math.round(4 + strength * 10));
    const slice = (Math.PI * 2) / segs;
    const cx = w * 0.5;
    const cy = h * 0.5;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const dx = x - cx;
        const dy = y - cy;
        const rad = Math.hypot(dx, dy);
        let a = Math.atan2(dy, dx);
        if (a < 0) a += Math.PI * 2;
        let local = a % slice;
        if (local > slice * 0.5) local = slice - local;
        const sx = Math.round(cx + Math.cos(local) * rad);
        const sy = Math.round(cy + Math.sin(local) * rad);
        const i = (y * w + x) * 4;
        out[i] = sample(sx, sy, 0);
        out[i + 1] = sample(sx, sy, 1);
        out[i + 2] = sample(sx, sy, 2);
        out[i + 3] = src[i + 3];
      }
    }
    return out;
  }

  // Infrared Aerochrome Film (foliage/greens shift into luminous magenta-crimson; skies turn deep cobalt)
  for (let i = 0; i < src.length; i += 4) {
    const r = src[i];
    const g = src[i + 1];
    const b = src[i + 2];
    const nr = Math.min(255, Math.round(g * 1.18 + r * 0.2));
    const ng = Math.min(255, Math.round(r * 0.65 + b * 0.2));
    const nb = Math.min(255, Math.round(b * 0.92 + g * 0.25));
    out[i] = Math.round(r * (1 - strength) + nr * strength);
    out[i + 1] = Math.round(g * (1 - strength) + ng * strength);
    out[i + 2] = Math.round(b * (1 - strength) + nb * strength);
    out[i + 3] = src[i + 3];
  }
  return out;
}

const DEFAULT_CUSTOM_KERNEL = `// Return [r, g, b, a] in 0..255
// Inputs: r, g, b, a (0..255), u, v (0..1), p (slider value)
const lum = 0.299 * r + 0.587 * g + 0.114 * b;
const boost = 1 + p * 0.9;
return [
  Math.min(255, r * boost + (1 - u) * p * 45),
  Math.min(255, g * (1 + p * 0.2)),
  Math.min(255, b * boost + u * p * 55),
  a
];`;

interface CreativeFxPluginDialogProps {
  open: boolean;
  documentId: string | null;
  incarnation: number | null;
  layer: LayerNode | null;
  busy: boolean;
  onClose: () => void;
  onCommit: (rgba: Uint8Array, w: number, h: number, asNewLayerName?: string) => Promise<void>;
}

export const CreativeFxPluginDialog: React.FC<CreativeFxPluginDialogProps> = ({
  open,
  documentId,
  incarnation,
  layer,
  busy,
  onClose,
  onCommit,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const srcRef = useRef<{ w: number; h: number; rgba: Uint8ClampedArray; pw: number; ph: number; prgba: Uint8ClampedArray } | null>(null);

  const [tab, setTab] = useState<"fx" | "plugins">("fx");
  const [activeFx, setActiveFx] = useState<FxId>("anamorphic-flare");
  const [strength, setStrength] = useState(0.72);
  const [loading, setLoading] = useState(false);

  // User Plugin Sandbox state
  const [plugins, setPlugins] = useState<UserPluginSpec[]>([]);
  const [pluginName, setPluginName] = useState("Dual-Tone Neon Prism");
  const [pluginParam, setPluginParam] = useState(0.65);
  const [pluginKernel, setPluginKernel] = useState(DEFAULT_CUSTOM_KERNEL);
  const [pluginErr, setPluginErr] = useState<string | null>(null);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;
    if (!open) {
      if (dlg.open) dlg.close();
      return;
    }
    if (!dlg.open) dlg.showModal();
    void pluginsList().then(setPlugins).catch(() => {});
    if (!documentId || incarnation === null || !layer) return;
    setLoading(true);
    void layerExportPngBytes(documentId, incarnation, layer.id)
      .then(async (res) => {
        const blob = new Blob([res.png.slice().buffer], { type: "image/png" });
        const bmp = await createImageBitmap(blob);
        const fullW = bmp.width;
        const fullH = bmp.height;
        const fc = document.createElement("canvas");
        fc.width = fullW;
        fc.height = fullH;
        const fctx = fc.getContext("2d")!;
        fctx.drawImage(bmp, 0, 0);
        const full = fctx.getImageData(0, 0, fullW, fullH).data;
        const sc = Math.min(1, 500 / Math.max(fullW, fullH, 1));
        const pw = Math.max(64, Math.round(fullW * sc));
        const ph = Math.max(64, Math.round(fullH * sc));
        const pc = document.createElement("canvas");
        pc.width = pw;
        pc.height = ph;
        const pctx = pc.getContext("2d")!;
        pctx.drawImage(bmp, 0, 0, pw, ph);
        const prev = pctx.getImageData(0, 0, pw, ph).data;
        bmp.close();
        srcRef.current = { w: fullW, h: fullH, rgba: full, pw, ph, prgba: prev };
      })
      .catch(() => {
        srcRef.current = null;
      })
      .finally(() => setLoading(false));
  }, [open, documentId, incarnation, layer?.id]);

  const runCustomKernel = (rgba: Uint8ClampedArray, w: number, h: number): Uint8ClampedArray | null => {
    try {
      const compiled = compilePixelKernel(pluginKernel);
      const out = new Uint8ClampedArray(rgba.length);
      const invW = 1 / Math.max(1, w - 1);
      const invH = 1 / Math.max(1, h - 1);
      for (let y = 0; y < h; y++) {
        const v = y * invH;
        for (let x = 0; x < w; x++) {
          const i = (y * w + x) * 4;
          const res = compiled.evalPixel({
            r: rgba[i],
            g: rgba[i + 1],
            b: rgba[i + 2],
            a: rgba[i + 3],
            u: x * invW,
            v,
            p: pluginParam,
          });
          out[i] = Math.max(0, Math.min(255, Math.round(res[0])));
          out[i + 1] = Math.max(0, Math.min(255, Math.round(res[1])));
          out[i + 2] = Math.max(0, Math.min(255, Math.round(res[2])));
          out[i + 3] = Math.max(0, Math.min(255, Math.round(res[3])));
        }
      }
      setPluginErr(null);
      return out;
    } catch (err) {
      setPluginErr(String(err));
      return null;
    }
  };

  useEffect(() => {
    if (!open || !srcRef.current || !canvasRef.current) return;
    const src = srcRef.current;
    const c = canvasRef.current;
    c.width = src.pw;
    c.height = src.ph;
    const ctx = c.getContext("2d")!;
    const out = tab === "fx" ? applyProFx(src.prgba, src.pw, src.ph, activeFx, strength) : runCustomKernel(src.prgba, src.pw, src.ph);
    if (out) {
      ctx.putImageData(new ImageData(new Uint8ClampedArray(out), src.pw, src.ph), 0, 0);
    }
  }, [open, loading, tab, activeFx, strength, pluginKernel, pluginParam]);

  if (!open) return null;

  const handleSavePlugin = async () => {
    const id = pluginName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || `plugin-${Date.now()}`;
    const updated = await pluginsSave({
      id,
      name: pluginName.trim() || "Custom Plugin",
      description: "Custom NeuralChroma sandboxed pixel kernel plugin",
      author: "Local Studio",
      paramLabel: "Intensity",
      paramMin: 0,
      paramMax: 1,
      paramDefault: pluginParam,
      kernelJs: pluginKernel,
    });
    setPlugins(updated);
  };

  const handleCommit = async (asNewLayer: boolean) => {
    const src = srcRef.current;
    if (!src) return;
    const out = tab === "fx" ? applyProFx(src.rgba, src.w, src.h, activeFx, strength) : runCustomKernel(src.rgba, src.w, src.h);
    if (!out) return;
    const label =
      tab === "fx"
        ? PRO_FX_LIST.find((f) => f.id === activeFx)?.name ?? "Creative FX"
        : `Plugin: ${pluginName}`;
    await onCommit(new Uint8Array(out.buffer), src.w, src.h, asNewLayer ? label : undefined);
    onClose();
  };

  return (
    <dialog
      ref={dialogRef}
      className="native-dialog"
      style={{ width: 920, maxWidth: "calc(100vw - 32px)" }}
      aria-labelledby="creative-fx-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="dialog-header">
        <h2 id="creative-fx-title" className="dialog-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <MagicWand size={17} weight="duotone" color="#c084fc" aria-hidden="true" />
          Pro Creative FX Suite (10 Effects) &amp; Custom Plugin Sandbox
        </h2>
        <button type="button" className="icon-btn" aria-label="Close Pro Creative FX & Plugin Sandbox" onClick={onClose}>
          <X size={15} aria-hidden="true" />
        </button>
      </div>

      <div className="dialog-body" style={{ display: "grid", gridTemplateColumns: "1fr 330px", gap: 14, alignItems: "start" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ borderRadius: 10, overflow: "hidden", border: "1px solid var(--border-strong)", background: "#090c12" }}>
            <canvas ref={canvasRef} style={{ width: "100%", height: "auto", display: "block" }} />
          </div>
          {pluginErr && (
            <div style={{ padding: "7px 10px", borderRadius: 8, background: "rgba(239,68,68,0.14)", color: "#fca5a5", fontSize: 11.5 }}>
              {pluginErr}
            </div>
          )}
        </div>

        <div className="enhance-card" style={{ gap: 10 }}>
          <div className="segmented-control" style={{ width: "100%", display: "grid", gridTemplateColumns: "1fr 1fr" }}>
            <button type="button" className={tab === "fx" ? "is-active" : ""} style={{ justifyContent: "center" }} onClick={() => setTab("fx")}>
              <MagicWand size={12} aria-hidden="true" /> 10 Pro FX
            </button>
            <button type="button" className={tab === "plugins" ? "is-active" : ""} style={{ justifyContent: "center" }} onClick={() => setTab("plugins")}>
              <Code size={12} aria-hidden="true" /> Plugin Sandbox ({plugins.length})
            </button>
          </div>

          {tab === "fx" ? (
            <>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 5, maxHeight: 240, overflowY: "auto" }}>
                {PRO_FX_LIST.map((fx) => (
                  <button
                    key={fx.id}
                    type="button"
                    className={activeFx === fx.id ? "btn-primary" : "btn-ghost"}
                    style={{ fontSize: 10.8, padding: "5px 7px", justifyContent: "flex-start" }}
                    onClick={() => {
                      setActiveFx(fx.id);
                      setStrength(fx.defaultStrength);
                    }}
                  >
                    {fx.name}
                  </button>
                ))}
              </div>
              <label style={{ display: "flex", flexDirection: "column", gap: 3, fontSize: 12 }}>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>Effect Intensity</span>
                  <strong>{Math.round(strength * 100)}%</strong>
                </div>
                <input type="range" min={0.05} max={1} step={0.02} value={strength} onChange={(e) => setStrength(Number(e.target.value))} />
              </label>
            </>
          ) : (
            <>
              {plugins.length > 0 && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                  {plugins.map((pl) => (
                    <div key={pl.id} style={{ display: "inline-flex", alignItems: "center", gap: 3 }}>
                      <button
                        type="button"
                        className="btn-ghost"
                        style={{ fontSize: 10.5, minHeight: 24, padding: "0 7px" }}
                        onClick={() => {
                          setPluginName(pl.name);
                          setPluginKernel(pl.kernelJs);
                          setPluginParam(pl.paramDefault);
                        }}
                      >
                        {pl.name}
                      </button>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={`Delete plugin ${pl.name}`}
                        onClick={() => void pluginsDelete(pl.id).then(setPlugins)}
                      >
                        <Trash size={10} aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <input
                type="text"
                className="text-input"
                value={pluginName}
                onChange={(e) => setPluginName(e.target.value)}
                aria-label="Custom plugin name"
              />
              <label style={{ display: "flex", flexDirection: "column", gap: 2, fontSize: 11 }}>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <span>Parameter (p)</span>
                  <strong>{pluginParam.toFixed(2)}</strong>
                </div>
                <input type="range" min={0} max={1} step={0.02} value={pluginParam} onChange={(e) => setPluginParam(Number(e.target.value))} />
              </label>
              <textarea
                className="text-input"
                rows={6}
                style={{ fontFamily: "ui-monospace, Menlo, monospace", fontSize: 10.5 }}
                value={pluginKernel}
                onChange={(e) => setPluginKernel(e.target.value)}
                aria-label="Sandboxed JS pixel kernel"
              />
              <button type="button" className="btn-ghost" onClick={() => void handleSavePlugin()}>
                <Plus size={12} aria-hidden="true" /> Save .neuralchroma-plugin.json
              </button>
            </>
          )}
        </div>
      </div>

      <div className="dialog-footer">
        <button type="button" className="btn-ghost" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn-ghost" disabled={busy || loading} onClick={() => void handleCommit(false)}>
          Apply to Layer
        </button>
        <button type="button" className="btn-primary" disabled={busy || loading} onClick={() => void handleCommit(true)}>
          <Sparkle size={14} weight="fill" aria-hidden="true" />
          Commit as New Layer
        </button>
      </div>
    </dialog>
  );
};
