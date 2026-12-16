import React, { useEffect, useMemo, useRef, useState } from "react";

export interface PaletteCommand {
  id: string;
  label: string;
  category: string;
  synonyms: string[];
  shortcut?: string;
  enabled: boolean;
  disabledReason?: string;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  commands: PaletteCommand[];
  onClose: () => void;
}

function scoreCommand(cmd: PaletteCommand, q: string): number {
  if (!q) return 100;
  const lower = q.toLowerCase();
  const label = cmd.label.toLowerCase();
  if (label === lower) return 1000;
  if (label.startsWith(lower)) return 850;
  if (label.includes(lower)) return 700;

  for (const syn of cmd.synonyms) {
    const s = syn.toLowerCase();
    if (s === lower) return 650;
    if (s.startsWith(lower)) return 550;
    if (s.includes(lower)) return 450;
  }

  if (cmd.category.toLowerCase().includes(lower)) return 300;
  return 0;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  commands,
  onClose,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const invokerRef = useRef<HTMLElement | null>(null);

  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      invokerRef.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      setQuery("");
      setSelectedIdx(0);
      dialog.showModal();
      requestAnimationFrame(() => inputRef.current?.focus());
    } else if (!open && dialog.open) {
      dialog.close();
      invokerRef.current?.focus();
    }
  }, [open]);

  const ranked = useMemo(() => {
    const trimmed = query.trim();
    const list = commands
      .map((cmd) => ({ cmd, score: scoreCommand(cmd, trimmed) }))
      .filter((entry) => entry.score > 0);
    list.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.cmd.enabled !== b.cmd.enabled) return a.cmd.enabled ? -1 : 1;
      return a.cmd.label.localeCompare(b.cmd.label);
    });
    return list.map((e) => e.cmd);
  }, [commands, query]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [query]);

  const execute = (cmd: PaletteCommand | undefined) => {
    if (!cmd || !cmd.enabled) return;
    onClose();
    requestAnimationFrame(() => cmd.run());
  };

  return (
    <dialog
      ref={dialogRef}
      className="native-dialog palette-dialog"
      aria-labelledby="palette-title"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === dialogRef.current) onClose();
      }}
    >
      <div className="palette-header">
        <label id="palette-title" htmlFor="palette-input" className="visually-hidden">
          Find a GIMP command
        </label>
        <input
          ref={inputRef}
          id="palette-input"
          type="text"
          className="palette-input"
          placeholder="Search commands or GIMP terms (e.g. blur, mask, duplicate, fit, light)…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setSelectedIdx((i) => Math.min(ranked.length - 1, i + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setSelectedIdx((i) => Math.max(0, i - 1));
            } else if (e.key === "Enter") {
              e.preventDefault();
              execute(ranked[selectedIdx]);
            }
          }}
        />
        <kbd className="kbd-chip">Esc</kbd>
      </div>

      <div className="palette-list scroller" role="listbox" aria-label="Matching commands">
        {ranked.length === 0 ? (
          <p className="empty-hint">No matching commands.</p>
        ) : (
          ranked.map((cmd, idx) => {
            const active = idx === selectedIdx;
            return (
              <button
                key={cmd.id}
                type="button"
                role="option"
                aria-selected={active}
                aria-disabled={!cmd.enabled}
                className={`palette-row ${active ? "is-selected" : ""} ${
                  !cmd.enabled ? "is-disabled" : ""
                }`}
                onMouseEnter={() => setSelectedIdx(idx)}
                onClick={() => execute(cmd)}
              >
                <div className="palette-row-main">
                  <span className="palette-cat">{cmd.category}</span>
                  <span className="palette-label">{cmd.label}</span>
                  {!cmd.enabled && cmd.disabledReason && (
                    <span className="palette-reason">
                      — {cmd.disabledReason}
                    </span>
                  )}
                </div>
                {cmd.shortcut && (
                  <kbd className="kbd-chip tabular">{cmd.shortcut}</kbd>
                )}
              </button>
            );
          })
        )}
      </div>
    </dialog>
  );
};
