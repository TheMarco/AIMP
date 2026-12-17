import React, { useEffect, useState } from "react";
import {
  ArrowClockwise,
  Check,
  Copy,
  DiceFive,
  Image as ImageIcon,
  PlugsConnected,
  Sparkle,
} from "@phosphor-icons/react";
import { LayerNode, McpServerConfig, readMcpAsset } from "../protocol";
import { AiLayerRecipe, AiLayerVariation } from "../utils/mcpIntelligence";

interface AiLayerInspectorCardProps {
  layer: LayerNode;
  recipe: AiLayerRecipe;
  servers: McpServerConfig[];
  busy: boolean;
  onRegenerate: (opts: {
    recipe: AiLayerRecipe;
    prompt: string;
    seed: number | null;
    asNewVariation: boolean;
  }) => Promise<void>;
  onSelectVariation: (recipe: AiLayerRecipe, variation: AiLayerVariation) => Promise<void>;
  onOpenInStudio: (serverId: string, toolName: string) => void;
}

const VariationThumb: React.FC<{
  variation: AiLayerVariation;
  index: number;
  active: boolean;
  disabled: boolean;
  onClick: () => void;
}> = ({ variation, index, active, disabled, onClick }) => {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
    if (!isTauri || variation.assetPath.startsWith("data:")) {
      setUrl(variation.assetPath);
      return;
    }
    let alive = true;
    let objUrl: string | null = null;
    void readMcpAsset(variation.assetPath)
      .then((bytes) => {
        if (!alive) return;
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        objUrl = URL.createObjectURL(
          new Blob([copy], { type: variation.mimeType || "image/png" })
        );
        setUrl(objUrl);
      })
      .catch(() => {});
    return () => {
      alive = false;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [variation.assetPath, variation.mimeType]);

  return (
    <button
      type="button"
      className={`ai-recipe-var-btn ${active ? "is-active" : ""}`}
      disabled={disabled}
      onClick={onClick}
      title={`Take v${index + 1} · Seed ${variation.seed ?? "auto"} · ${variation.prompt}`}
    >
      {url ? (
        <img src={url} alt={`Variation ${index + 1}`} />
      ) : (
        <ImageIcon size={14} weight="duotone" aria-hidden="true" />
      )}
      <span className="ai-recipe-var-tag">v{index + 1}</span>
    </button>
  );
};

export const AiLayerInspectorCard: React.FC<AiLayerInspectorCardProps> = ({
  layer,
  recipe,
  servers,
  busy,
  onRegenerate,
  onSelectVariation,
  onOpenInStudio,
}) => {
  const [promptDraft, setPromptDraft] = useState(recipe.prompt);
  const [seedDraft, setSeedDraft] = useState(recipe.seed !== null ? String(recipe.seed) : "");
  const [copied, setCopied] = useState(false);
  const [running, setRunning] = useState(false);

  useEffect(() => {
    setPromptDraft(recipe.prompt);
    setSeedDraft(recipe.seed !== null ? String(recipe.seed) : "");
  }, [recipe.layerId, recipe.activeVariationId, recipe.prompt, recipe.seed]);

  const serverAvailable = servers.some((s) => s.id === recipe.serverId && s.enabled);

  const handleRun = async (asNewVariation: boolean) => {
    if (running || busy) return;
    const nextSeed = asNewVariation
      ? Math.floor(Math.random() * 2147483647)
      : seedDraft.trim() !== "" && Number.isFinite(Number(seedDraft))
        ? Math.floor(Number(seedDraft))
        : null;
    if (asNewVariation && nextSeed !== null) {
      setSeedDraft(String(nextSeed));
    }
    setRunning(true);
    try {
      await onRegenerate({
        recipe,
        prompt: promptDraft.trim() || recipe.prompt,
        seed: nextSeed,
        asNewVariation,
      });
    } finally {
      setRunning(false);
    }
  };

  const handleCopyRecipe = () => {
    const payload = {
      schema: "org.neuralchroma.ai-layer-recipe/v1",
      layerName: layer.name,
      provider: recipe.serverName,
      tool: recipe.toolName,
      model: recipe.modelId ?? undefined,
      prompt: promptDraft,
      negativePrompt: recipe.negativePrompt || undefined,
      seed: seedDraft.trim() ? Number(seedDraft) : recipe.seed,
      params: recipe.params,
      masked: recipe.masked,
      bounds: recipe.bounds ?? undefined,
      estimatedCost: recipe.costLabel,
      createdAt: new Date(recipe.createdAtMs).toISOString(),
    };
    void navigator.clipboard?.writeText(JSON.stringify(payload, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <section className="inspector-section ai-recipe-card" aria-label="Non-destructive AI Layer Recipe">
      <div className="ai-recipe-head">
        <span className="ai-recipe-badge">
          <Sparkle size={11} weight="fill" aria-hidden="true" />
          Non-Destructive AI Layer
        </span>
        <span className="ai-recipe-cost">{recipe.costLabel}</span>
      </div>

      <div className="ai-recipe-provider-row">
        <strong>{recipe.serverName}</strong>
        <code className="ai-recipe-tool-pill">{recipe.modelId || recipe.toolName}</code>
      </div>

      <label className="ai-recipe-field">
        <span>Editable Prompt</span>
        <textarea
          rows={2}
          className="ai-recipe-prompt"
          value={promptDraft}
          disabled={running || busy}
          onChange={(e) => setPromptDraft(e.target.value)}
          placeholder="Refine prompt to non-destructively regenerate this layer…"
        />
      </label>

      <div className="ai-recipe-seed-row">
        <label className="ai-recipe-seed-field">
          <span>Seed</span>
          <input
            type="text"
            inputMode="numeric"
            className="ai-recipe-seed-input tabular"
            value={seedDraft}
            disabled={running || busy}
            placeholder="Random"
            onChange={(e) => setSeedDraft(e.target.value.replace(/[^0-9]/g, ""))}
          />
        </label>
        <button
          type="button"
          className="btn btn-secondary btn-xs"
          disabled={running || busy}
          title="Roll a random reproducible seed"
          onClick={() => setSeedDraft(String(Math.floor(Math.random() * 2147483647)))}
        >
          <DiceFive size={13} aria-hidden="true" />
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-xs"
          onClick={handleCopyRecipe}
          title="Copy reproducible JSON recipe"
        >
          {copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
          {copied ? "Copied" : "Recipe"}
        </button>
      </div>

      <div className="ai-recipe-actions">
        <button
          type="button"
          className="btn btn-primary btn-xs"
          style={{ flex: 1 }}
          disabled={running || busy || !serverAvailable}
          onClick={() => void handleRun(false)}
          title={
            serverAvailable
              ? "Re-run this AI layer in-place keeping mask, opacity, and blend mode"
              : `Reconnect ${recipe.serverName} in MCP Studio to regenerate`
          }
        >
          <Sparkle size={12} weight="fill" aria-hidden="true" />
          {running ? "Generating…" : "Re-Generate"}
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-xs"
          disabled={running || busy || !serverAvailable}
          onClick={() => void handleRun(true)}
          title="Generate a fresh seed variation and keep previous takes switchable"
        >
          <ArrowClockwise size={12} aria-hidden="true" />
          Variation
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-xs"
          onClick={() => onOpenInStudio(recipe.serverId, recipe.toolName)}
          title="Open provider & tool in MCP Studio"
        >
          <PlugsConnected size={12} aria-hidden="true" />
        </button>
      </div>

      {recipe.variations.length > 0 && (
        <div className="ai-recipe-variations">
          <div className="ai-recipe-var-head">
            <span>Reversible Takes ({recipe.variations.length})</span>
            <span className="meta-dim">Click to swap non-destructively</span>
          </div>
          <div className="ai-recipe-var-strip">
            {recipe.variations.map((v, idx) => (
              <VariationThumb
                key={v.id}
                variation={v}
                index={idx}
                active={v.id === recipe.activeVariationId}
                disabled={running || busy}
                onClick={() => void onSelectVariation(recipe, v)}
              />
            ))}
          </div>
        </div>
      )}
    </section>
  );
};
