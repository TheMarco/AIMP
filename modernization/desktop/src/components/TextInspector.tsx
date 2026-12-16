import React, { useEffect, useState } from "react";
import { LayerNode } from "../protocol";

interface TextInspectorProps {
  layer: LayerNode;
  busy: boolean;
  onUpdateText: (params: {
    layerId: string;
    content: string;
    fontSize: number;
    colorHex: string;
  }) => void;
}

export const TextInspector: React.FC<TextInspectorProps> = ({
  layer,
  busy,
  onUpdateText,
}) => {
  const [content, setContent] = useState(layer.text?.content ?? "");
  const [fontSize, setFontSize] = useState(layer.text?.fontSize ?? 48);
  const [colorHex, setColorHex] = useState(layer.text?.colorHex ?? "#ffffff");

  useEffect(() => {
    setContent(layer.text?.content ?? "");
    setFontSize(layer.text?.fontSize ?? 48);
    setColorHex(layer.text?.colorHex ?? "#ffffff");
  }, [layer.id, layer.text?.content, layer.text?.fontSize, layer.text?.colorHex]);

  const dirty =
    content !== (layer.text?.content ?? "") ||
    Math.abs(fontSize - (layer.text?.fontSize ?? 48)) > 0.05 ||
    colorHex.toLowerCase() !== (layer.text?.colorHex ?? "#ffffff").toLowerCase();

  const submit = () => {
    if (!content.trim() || busy) return;
    onUpdateText({
      layerId: layer.id,
      content,
      fontSize: Math.max(4, Math.min(1000, fontSize)),
      colorHex,
    });
  };

  return (
    <section className="inspector-section" aria-label="Editable Text">
      <div className="section-header">
        <h3 className="section-title">Live Type</h3>
        <span className="meta-dim">{layer.text?.font || "Default font"}</span>
      </div>

      <label htmlFor="text-content-edit" className="visually-hidden">
        Text content
      </label>
      <textarea
        id="text-content-edit"
        className="text-area-input"
        rows={3}
        value={content}
        disabled={busy}
        onChange={(e) => setContent(e.target.value)}
        onKeyDown={(e) => {
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            submit();
          }
        }}
      />

      <div className="control-row" style={{ marginTop: 8 }}>
        <label htmlFor="text-size-input" className="field-label">
          Size
        </label>
        <input
          id="text-size-input"
          type="range"
          min={8}
          max={240}
          step={1}
          value={Math.min(240, fontSize)}
          disabled={busy}
          onChange={(e) => setFontSize(parseFloat(e.target.value))}
        />
        <span className="value-readout tabular">{Math.round(fontSize)} px</span>
      </div>

      <div className="blur-actions">
        <label className="checkbox-label">
          <input
            type="color"
            className="color-well"
            value={colorHex}
            disabled={busy}
            onChange={(e) => setColorHex(e.target.value)}
          />
          <span className="tabular">{colorHex.toUpperCase()}</span>
        </label>

        <button
          type="button"
          className="btn btn-primary"
          disabled={busy || !dirty || !content.trim()}
          onClick={submit}
          title="Commit text edit (⌘Enter)"
        >
          Apply Text
        </button>
      </div>
    </section>
  );
};
