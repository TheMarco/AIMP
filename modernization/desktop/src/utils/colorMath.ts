export type HarmonyMode =
  | "complementary"
  | "analogous"
  | "triadic"
  | "split"
  | "tetradic"
  | "tints";

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace(/^#/, "").trim();
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean.padEnd(6, "0").slice(0, 6);
  const n = parseInt(full, 16);
  if (!Number.isFinite(n)) return [255, 255, 255];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const to2 = (v: number) =>
    clamp(Math.round(v), 0, 255).toString(16).padStart(2, "0");
  return `#${to2(r)}${to2(g)}${to2(b)}`;
}

export function rgbToHsv(r: number, g: number, b: number): [number, number, number] {
  const rf = r / 255;
  const gf = g / 255;
  const bf = b / 255;
  const max = Math.max(rf, gf, bf);
  const min = Math.min(rf, gf, bf);
  const d = max - min;
  let h = 0;
  if (d > 1e-6) {
    if (max === rf) h = 60 * (((gf - bf) / d) % 6);
    else if (max === gf) h = 60 * ((bf - rf) / d + 2);
    else h = 60 * ((rf - gf) / d + 4);
  }
  if (h < 0) h += 360;
  const s = max === 0 ? 0 : d / max;
  return [h, s, max];
}

export function hsvToRgb(h: number, s: number, v: number): [number, number, number] {
  const c = v * s;
  const hh = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hh % 2) - 1));
  let r = 0;
  let g = 0;
  let b = 0;
  if (hh < 1) [r, g, b] = [c, x, 0];
  else if (hh < 2) [r, g, b] = [x, c, 0];
  else if (hh < 3) [r, g, b] = [0, c, x];
  else if (hh < 4) [r, g, b] = [0, x, c];
  else if (hh < 5) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const m = v - c;
  return [
    Math.round((r + m) * 255),
    Math.round((g + m) * 255),
    Math.round((b + m) * 255),
  ];
}

export function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rf = r / 255;
  const gf = g / 255;
  const bf = b / 255;
  const max = Math.max(rf, gf, bf);
  const min = Math.min(rf, gf, bf);
  const l = (max + min) / 2;
  const d = max - min;
  if (d < 1e-6) return [0, 0, l];
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rf) h = 60 * (((gf - bf) / d) % 6);
  else if (max === gf) h = 60 * ((bf - rf) / d + 2);
  else h = 60 * ((rf - gf) / d + 4);
  if (h < 0) h += 360;
  return [h, s, l];
}

export function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const hh = (((h % 360) + 360) % 360) / 60;
  const x = c * (1 - Math.abs((hh % 2) - 1));
  let r = 0;
  let g = 0;
  let b = 0;
  if (hh < 1) [r, g, b] = [c, x, 0];
  else if (hh < 2) [r, g, b] = [x, c, 0];
  else if (hh < 3) [r, g, b] = [0, c, x];
  else if (hh < 4) [r, g, b] = [0, x, c];
  else if (hh < 5) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const m = l - c / 2;
  return [
    Math.round(clamp((r + m) * 255, 0, 255)),
    Math.round(clamp((g + m) * 255, 0, 255)),
    Math.round(clamp((b + m) * 255, 0, 255)),
  ];
}

export function rgbToCmyk(
  r: number,
  g: number,
  b: number
): [number, number, number, number] {
  const rf = r / 255;
  const gf = g / 255;
  const bf = b / 255;
  const k = 1 - Math.max(rf, gf, bf);
  if (k >= 0.9999) return [0, 0, 0, 100];
  const c = ((1 - rf - k) / (1 - k)) * 100;
  const m = ((1 - gf - k) / (1 - k)) * 100;
  const y = ((1 - bf - k) / (1 - k)) * 100;
  return [Math.round(c), Math.round(m), Math.round(y), Math.round(k * 100)];
}

export function cmykToRgb(
  c: number,
  m: number,
  y: number,
  k: number
): [number, number, number] {
  const cf = clamp(c, 0, 100) / 100;
  const mf = clamp(m, 0, 100) / 100;
  const yf = clamp(y, 0, 100) / 100;
  const kf = clamp(k, 0, 100) / 100;
  return [
    Math.round(255 * (1 - cf) * (1 - kf)),
    Math.round(255 * (1 - mf) * (1 - kf)),
    Math.round(255 * (1 - yf) * (1 - kf)),
  ];
}

// Perceptual OKLCH <-> sRGB (Björn Ottosson exact matrices)
function srgbToLinear(c: number): number {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function linearToSrgb(v: number): number {
  const clamped = clamp(v, 0, 1);
  const s =
    clamped <= 0.0031308
      ? 12.92 * clamped
      : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  return Math.round(clamp(s * 255, 0, 255));
}

export function rgbToOklch(r: number, g: number, b: number): [number, number, number] {
  const lr = srgbToLinear(r);
  const lg = srgbToLinear(g);
  const lb = srgbToLinear(b);

  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);

  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bCh = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;

  const C = Math.hypot(a, bCh);
  let H = (Math.atan2(bCh, a) * 180) / Math.PI;
  if (H < 0) H += 360;
  return [clamp(L, 0, 1), C, H];
}

export function oklchToRgb(
  L: number,
  C: number,
  H: number
): { rgb: [number, number, number]; outOfGamut: boolean } {
  const hRad = (H * Math.PI) / 180;
  const a = C * Math.cos(hRad);
  const bCh = C * Math.sin(hRad);

  const l_ = L + 0.3963377774 * a + 0.2158037573 * bCh;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * bCh;
  const s_ = L - 0.0894841775 * a - 1.291485548 * bCh;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  const lr = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const lg = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const lb = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;

  const outOfGamut =
    lr < -0.002 || lr > 1.002 || lg < -0.002 || lg > 1.002 || lb < -0.002 || lb > 1.002;

  return {
    rgb: [linearToSrgb(lr), linearToSrgb(lg), linearToSrgb(lb)],
    outOfGamut,
  };
}

export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex);
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

export function contrastRatio(hexA: string, hexB: string): number {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const hi = Math.max(l1, l2);
  const lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
}

export function computeHarmonies(
  h: number,
  s: number,
  v: number,
  mode: HarmonyMode
): { swatches: string[]; wheelAngles: number[] } {
  const norm = (ang: number) => ((ang % 360) + 360) % 360;
  const effS = Math.max(0.18, s);
  const effV = Math.max(0.28, v);

  if (mode === "tints") {
    const [r, g, b] = hsvToRgb(h, s, v);
    const [, C, okH] = rgbToOklch(r, g, b);
    const stops = [0.94, 0.82, 0.68, 0.54, 0.4, 0.26, 0.14];
    const swatches = stops.map((L) => {
      const chromaScale = Math.sin(L * Math.PI);
      const { rgb } = oklchToRgb(L, Math.min(C, 0.28 * chromaScale), okH);
      return rgbToHex(...rgb);
    });
    return { swatches, wheelAngles: [norm(h)] };
  }

  let offsets: number[];
  switch (mode) {
    case "complementary":
      offsets = [0, 180];
      break;
    case "analogous":
      offsets = [-30, 0, 30];
      break;
    case "triadic":
      offsets = [0, 120, 240];
      break;
    case "split":
      offsets = [0, 150, 210];
      break;
    case "tetradic":
      offsets = [0, 90, 180, 270];
      break;
  }

  const wheelAngles = offsets.map((off) => norm(h + off));
  const swatches = wheelAngles.map((ang, i) =>
    i === 0
      ? rgbToHex(...hsvToRgb(h, s, v))
      : rgbToHex(...hsvToRgb(ang, effS, effV))
  );
  return { swatches, wheelAngles };
}
