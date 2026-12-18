import React from "react";
import { ActiveTool } from "../canvas/TileCanvasController";

export interface ToolGuideMeta {
  name: string;
  shortcut: string;
  summary: string;
  hint: string;
  groupAccent: "select" | "shape" | "paint" | "vector" | "view";
}

export const TOOL_GUIDES: Record<ActiveTool, ToolGuideMeta> = {
  move: {
    name: "Select & Transform",
    shortcut: "V",
    summary: "Click to select layers, drag to move with smart guides, or pull handles to resize.",
    hint: "⌥+Drag duplicates layer · ⌥-Hover measures · ⇧ constrains axis",
    groupAccent: "select",
  },
  shape: {
    name: "Shapes & Arrows",
    shortcut: "U",
    summary: "Draw crisp rectangles, rounded boxes, ellipses, lines, and arrows in one drag.",
    hint: "⇧ constrains square, circle, or 45° angle",
    groupAccent: "shape",
  },
  crop: {
    name: "Crop Canvas",
    shortcut: "C",
    summary: "Drag corner L-brackets to frame your shot non-destructively or trim pixels.",
    hint: "Enter commits · Esc cancels",
    groupAccent: "select",
  },
  "rect-select": {
    name: "Rectangle Marquee",
    shortcut: "M",
    summary: "Select a rectangular area. Drag inside to move pixels directly.",
    hint: "⇧ Add · ⌥ Subtract · ⇧M cycles Ellipse · ⌘D deselects",
    groupAccent: "select",
  },
  "ellipse-select": {
    name: "Elliptical Marquee",
    shortcut: "⇧M",
    summary: "Select an oval or circle region with smooth anti-aliased edges.",
    hint: "Hold ⇧ for circle (or Add mode) · ⌥ Subtract · ⌘D deselects",
    groupAccent: "select",
  },
  lasso: {
    name: "Freehand Lasso",
    shortcut: "L",
    summary: "Trace organic freehand selections directly around subjects and silhouettes.",
    hint: "⇧ Add · ⌥ Subtract · ⇧L cycles Polygonal Lasso",
    groupAccent: "select",
  },
  "poly-lasso": {
    name: "Polygonal Lasso",
    shortcut: "⇧L",
    summary: "Click straight-edged vertices around architectural or crisp subjects.",
    hint: "Double-click, click start node, or Enter to close · ⌫ removes point",
    groupAccent: "select",
  },
  wand: {
    name: "Magic Wand",
    shortcut: "W",
    summary: "Click a color region to select similar connected pixels automatically.",
    hint: "⇧ Add · ⌥ Subtract · Adjust Tolerance in bottom HUD",
    groupAccent: "select",
  },
  bucket: {
    name: "Paint Bucket",
    shortcut: "G",
    summary: "Fill connected pixels of similar color with your foreground swatch.",
    hint: "Hold ⌥ for Quick Eyedropper · ⇧G switches to Gradient",
    groupAccent: "paint",
  },
  gradient: {
    name: "Gradient Fill",
    shortcut: "⇧G",
    summary: "Drag across canvas or selection for smooth Linear, Radial, or Conical blends.",
    hint: "Hold ⇧ for 45° snap · Hold ⌥ for Quick Eyedropper",
    groupAccent: "paint",
  },
  dodge: {
    name: "Dodge (Lighten)",
    shortcut: "O",
    summary: "Selectively brighten highlights, midtones, or shadows with a soft brush.",
    hint: "⇧O cycles Burn · [ / ] resize brush",
    groupAccent: "paint",
  },
  burn: {
    name: "Burn (Darken)",
    shortcut: "⇧O",
    summary: "Selectively deepen shadows, midtones, or highlights like darkroom printing.",
    hint: "⇧O cycles Dodge · [ / ] resize brush",
    groupAccent: "paint",
  },
  smudge: {
    name: "Smudge Brush",
    shortcut: "R",
    summary: "Blend and push wet paint smoothly across edges and gradients.",
    hint: "[ / ] resize · Adjust Rate & Hardness in HUD",
    groupAccent: "paint",
  },
  brush: {
    name: "Paintbrush",
    shortcut: "B",
    summary: "Smooth pressure-sensitive strokes with soft or crisp edges.",
    hint: "[ / ] resize · Hold ⌥ for Quick Eyedropper",
    groupAccent: "paint",
  },
  eraser: {
    name: "Eraser",
    shortcut: "E",
    summary: "Erase pixels cleanly to transparency (auto-prompts if layer is opaque).",
    hint: "[ / ] resize · X swaps FG/BG",
    groupAccent: "paint",
  },
  pencil: {
    name: "Pencil",
    shortcut: "P",
    summary: "Hard pixel-aligned drawing with zero anti-aliasing blur.",
    hint: "Hold ⌥ for Quick Eyedropper · Crisp pixel edges & masks",
    groupAccent: "paint",
  },
  clone: {
    name: "Clone Stamp",
    shortcut: "S",
    summary: "Copy exact pixel texture from another area of the layer.",
    hint: "⌥+Click sets source point first",
    groupAccent: "paint",
  },
  heal: {
    name: "Healing Brush",
    shortcut: "J",
    summary: "Blend sampled texture seamlessly to remove blemishes and dust.",
    hint: "⌥+Click sets source point first",
    groupAccent: "paint",
  },
  pen: {
    name: "Vector Pen",
    shortcut: "N",
    summary: "Place vector anchor points to build crisp selections or stroked curves.",
    hint: "Enter closes path · Esc clears draft",
    groupAccent: "vector",
  },
  text: {
    name: "Live Typography",
    shortcut: "T",
    summary: "Click anywhere to place editable type with full font, leading & frame controls.",
    hint: "Double-click text with V to jump back to Typography",
    groupAccent: "vector",
  },
  eyedropper: {
    name: "Color Sampler",
    shortcut: "I",
    summary: "Sample exact color-managed pixels from the merged image or active layer.",
    hint: "Excludes backdrops and canvas guides",
    groupAccent: "vector",
  },
  hand: {
    name: "Pan Canvas",
    shortcut: "H",
    summary: "Drag to glide smoothly across large high-DPI artwork.",
    hint: "Hold Space from any tool to pan · Double-click Hand to Fit",
    groupAccent: "view",
  },
  zoom: {
    name: "Zoom View",
    shortcut: "Z",
    summary: "Click to zoom in, ⌥+Click to zoom out, or drag left/right for Scrubby Zoom.",
    hint: "⌘+ / ⌘− · ⌥+Scroll · Double-click Zoom for 100%",
    groupAccent: "view",
  },
};

function renderMiniDemo(tool: ActiveTool): React.ReactNode {
  switch (tool) {
    case "move":
      return (
        <svg viewBox="0 0 88 38" className="tool-tip-svg" aria-hidden="true">
          <rect x="14" y="8" width="46" height="22" rx="3" fill="rgba(94,163,255,0.18)" stroke="#5EA3FF" strokeWidth="1.2" />
          {[
            [14, 8], [60, 8], [14, 30], [60, 30],
            [37, 8], [37, 30], [14, 19], [60, 19],
          ].map(([cx, cy], i) => (
            <rect key={i} x={cx - 2.2} y={cy - 2.2} width="4.4" height="4.4" rx="1" fill="#FFF" stroke="#2E7CF6" strokeWidth="1" />
          ))}
          <line x1="68" y1="19" x2="80" y2="19" stroke="#5EA3FF" strokeWidth="1.3" strokeDasharray="2 2" />
          <polygon points="81,19 76,16 76,22" fill="#5EA3FF" />
        </svg>
      );
    case "shape":
      return (
        <svg viewBox="0 0 88 38" className="tool-tip-svg" aria-hidden="true">
          <rect x="8" y="8" width="24" height="22" rx="6" fill="rgba(94,163,255,0.35)" stroke="#91BFFF" strokeWidth="1.3" />
          <circle cx="48" cy="19" r="10" fill="rgba(240,100,73,0.3)" stroke="#FF8A75" strokeWidth="1.3" />
          <line x1="64" y1="28" x2="80" y2="10" stroke="#86EFAC" strokeWidth="2" strokeLinecap="round" />
          <polygon points="81,9 74,11 78,16" fill="#86EFAC" />
        </svg>
      );
    case "crop":
      return (
        <svg viewBox="0 0 88 38" className="tool-tip-svg" aria-hidden="true">
          <rect x="18" y="6" width="52" height="26" fill="rgba(255,255,255,0.06)" stroke="rgba(255,255,255,0.22)" strokeWidth="1" />
          <line x1="35" y1="6" x2="35" y2="32" stroke="rgba(255,255,255,0.18)" />
          <line x1="53" y1="6" x2="53" y2="32" stroke="rgba(255,255,255,0.18)" />
          <path d="M18 13 V6 H25 M63 6 H70 V13 M18 25 V32 H25 M63 32 H70 V25" fill="none" stroke="#FFF" strokeWidth="2" strokeLinecap="square" />
        </svg>
      );
    case "rect-select":
      return (
        <svg viewBox="0 0 88 38" className="tool-tip-svg" aria-hidden="true">
          <rect x="16" y="7" width="38" height="24" fill="rgba(94,163,255,0.14)" stroke="#F1F3F5" strokeWidth="1.2" strokeDasharray="3 3" />
          <path d="M58 19 H74 M70 15 L75 19 L70 23" fill="none" stroke="#86EFAC" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "lasso":
      return (
        <svg viewBox="0 0 88 38" className="tool-tip-svg" aria-hidden="true">
          <path
            d="M22 25 C 12 12, 34 5, 50 11 C 68 17, 72 28, 52 31 C 36 33, 28 31, 22 25 Z"
            fill="rgba(94,163,255,0.18)"
            stroke="#F1F3F5"
            strokeWidth="1.3"
            strokeDasharray="3.5 2.5"
          />
          <circle cx="22" cy="25" r="2.6" fill="#5EA3FF" stroke="#FFF" strokeWidth="1" />
        </svg>
      );
    case "wand":
      return (
        <svg viewBox="0 0 88 38" className="tool-tip-svg" aria-hidden="true">
          <path d="M14 26 C 20 8, 42 8, 48 22 C 52 30, 32 34, 14 26 Z" fill="rgba(94,163,255,0.24)" stroke="#91BFFF" strokeWidth="1.2" strokeDasharray="3 2" />
          <line x1="56" y1="28" x2="72" y2="12" stroke="#FFD086" strokeWidth="2.2" strokeLinecap="round" />
          <circle cx="72" cy="12" r="2.5" fill="#FFF" />
        </svg>
      );
    case "brush":
    case "pencil":
    case "eraser":
      return (
        <svg viewBox="0 0 88 38" className="tool-tip-svg" aria-hidden="true">
          <path
            d="M12 27 C 28 8, 52 30, 74 12"
            fill="none"
            stroke={tool === "eraser" ? "#F87171" : "#5EA3FF"}
            strokeWidth={tool === "pencil" ? "2.4" : "5.5"}
            strokeLinecap="round"
            strokeOpacity={tool === "eraser" ? "0.7" : "0.9"}
          />
          <circle cx="74" cy="12" r="5" fill="none" stroke="#FFF" strokeWidth="1.2" />
        </svg>
      );
    case "text":
      return (
        <svg viewBox="0 0 88 38" className="tool-tip-svg" aria-hidden="true">
          <rect x="12" y="7" width="64" height="24" rx="3" fill="none" stroke="rgba(94,163,255,0.5)" strokeDasharray="3 2" />
          <text x="44" y="25" textAnchor="middle" fill="#F1F3F5" fontSize="16" fontWeight="600" fontFamily="-apple-system, sans-serif">
            Aa
          </text>
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 88 38" className="tool-tip-svg" aria-hidden="true">
          <circle cx="44" cy="19" r="11" fill="rgba(94,163,255,0.18)" stroke="#91BFFF" strokeWidth="1.3" />
          <circle cx="44" cy="19" r="2.5" fill="#FFFFFF" />
        </svg>
      );
  }
}

interface ToolDockTooltipProps {
  tool: ActiveTool | null;
  topPx: number;
}

export const ToolDockTooltip: React.FC<ToolDockTooltipProps> = ({ tool, topPx }) => {
  if (!tool) return null;
  const meta = TOOL_GUIDES[tool];
  return (
    <div
      className="tool-rich-tooltip"
      role="tooltip"
      style={{ top: Math.max(66, Math.min(window.innerHeight - 165, topPx)) }}
    >
      <div className="tool-tip-head">
        <span className="tool-tip-name">{meta.name}</span>
        <kbd className="kbd-chip">{meta.shortcut}</kbd>
      </div>
      <div className="tool-tip-demo">{renderMiniDemo(tool)}</div>
      <p className="tool-tip-summary">{meta.summary}</p>
      <div className="tool-tip-hint">{meta.hint}</div>
    </div>
  );
};
