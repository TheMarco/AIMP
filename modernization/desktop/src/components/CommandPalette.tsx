import React, { useEffect, useMemo, useRef, useState } from "react";
import { ClockCounterClockwise, Sparkle, Star, TerminalWindow } from "@phosphor-icons/react";

export interface PaletteCommand {
  id: string;
  label: string;
  category: string;
  synonyms: string[];
  hint?: string;
  shortcut?: string;
  enabled: boolean;
  disabledReason?: string;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  commands: PaletteCommand[];
  suggestedIds?: string[];
  onClose: () => void;
  onRunScriptLine?: (script: string) => Promise<{ ok: boolean; summary: string }>;
}

const FAVS_KEY = "gimp-next:palette-favorites:v1";
const RECENTS_KEY = "gimp-next:palette-recents:v1";

function loadIdList(key: string): string[] {
  try {
    const raw = window.localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function saveIdList(key: string, ids: string[]): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(ids));
  } catch {
    // ignore storage quota errors
  }
}

function scoreCommand(cmd: PaletteCommand, q: string): number {
  if (!q) return 100;
  const lower = q.toLowerCase();
  const label = cmd.label.toLowerCase();
  if (label === lower) return 1000;
  if (label.startsWith(lower)) return 880;
  if (label.includes(lower)) return 760;

  for (const syn of cmd.synonyms) {
    const s = syn.toLowerCase();
    if (s === lower) return 720;
    if (s.startsWith(lower)) return 620;
    if (s.includes(lower)) return 520;
  }

  // Natural-language multi-word token match across label, category, hint, and synonyms
  const tokens = lower.split(/\s+/).filter(Boolean);
  if (tokens.length > 1) {
    const haystack = [
      label,
      cmd.category.toLowerCase(),
      (cmd.hint ?? "").toLowerCase(),
      ...cmd.synonyms.map((s) => s.toLowerCase()),
    ].join(" ");
    if (tokens.every((t) => haystack.includes(t))) {
      return 640;
    }
  }

  if (cmd.hint && cmd.hint.toLowerCase().includes(lower)) return 420;
  if (cmd.category.toLowerCase().includes(lower)) return 320;
  return 0;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  open,
  commands,
  suggestedIds = [],
  onClose,
  onRunScriptLine,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const invokerRef = useRef<HTMLElement | null>(null);

  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [favorites, setFavorites] = useState<string[]>(() => loadIdList(FAVS_KEY));
  const [recents, setRecents] = useState<string[]>(() => loadIdList(RECENTS_KEY));
  const [scriptBusy, setScriptBusy] = useState(false);
  const [scriptNote, setScriptNote] = useState<string | null>(null);

  const isScriptMode = query.trimStart().startsWith(">");
  const scriptBody = isScriptMode ? query.trimStart().slice(1).trim() : "";
  const parsedScriptParts = useMemo(
    () =>
      scriptBody
        .split(";")
        .map((s) => s.trim())
        .filter(Boolean),
    [scriptBody]
  );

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
      const target =
        invokerRef.current &&
        invokerRef.current.isConnected &&
        invokerRef.current !== document.body
          ? invokerRef.current
          : document.querySelector<HTMLElement>(".canvas-stage");
      target?.focus({ preventScroll: true });
    }
  }, [open]);

  const toggleFavorite = (id: string) => {
    setFavorites((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [id, ...prev].slice(0, 12);
      saveIdList(FAVS_KEY, next);
      return next;
    });
  };

  const recordRecent = (id: string) => {
    setRecents((prev) => {
      const next = [id, ...prev.filter((x) => x !== id)].slice(0, 6);
      saveIdList(RECENTS_KEY, next);
      return next;
    });
  };

  const sections = useMemo(() => {
    const trimmed = query.trim();
    const byId = new Map(commands.map((c) => [c.id, c]));

    if (!trimmed) {
      const result: Array<{
        title: string;
        badge: "suggested" | "favorite" | "recent" | "all";
        items: PaletteCommand[];
      }> = [];
      const seen = new Set<string>();

      const suggested = suggestedIds
        .map((id) => byId.get(id))
        .filter((c): c is PaletteCommand => !!c && c.enabled);
      if (suggested.length > 0) {
        suggested.forEach((c) => seen.add(c.id));
        result.push({ title: "Suggested Next", badge: "suggested", items: suggested });
      }

      const favItems = favorites
        .map((id) => byId.get(id))
        .filter((c): c is PaletteCommand => !!c && !seen.has(c.id));
      if (favItems.length > 0) {
        favItems.forEach((c) => seen.add(c.id));
        result.push({ title: "Favorites", badge: "favorite", items: favItems });
      }

      const recentItems = recents
        .map((id) => byId.get(id))
        .filter((c): c is PaletteCommand => !!c && !seen.has(c.id));
      if (recentItems.length > 0) {
        recentItems.forEach((c) => seen.add(c.id));
        result.push({ title: "Recently Used", badge: "recent", items: recentItems });
      }

      const rest = commands
        .filter((c) => !seen.has(c.id))
        .sort((a, b) => {
          if (a.enabled !== b.enabled) return a.enabled ? -1 : 1;
          return a.label.localeCompare(b.label);
        });
      result.push({ title: "All Commands & Tools", badge: "all", items: rest });
      return result;
    }

    const ranked = commands
      .map((cmd) => ({
        cmd,
        score:
          scoreCommand(cmd, trimmed) +
          (favorites.includes(cmd.id) ? 35 : 0) +
          (recents.includes(cmd.id) ? 20 : 0),
      }))
      .filter((entry) => entry.score > 55 || scoreCommand(entry.cmd, trimmed) > 0)
      .sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        if (a.cmd.enabled !== b.cmd.enabled) return a.cmd.enabled ? -1 : 1;
        return a.cmd.label.localeCompare(b.cmd.label);
      })
      .map((e) => e.cmd);

    return ranked.length > 0
      ? [{ title: `Matches (${ranked.length})`, badge: "all" as const, items: ranked }]
      : [];
  }, [commands, favorites, query, recents, suggestedIds]);

  const flatItems = useMemo(
    () => sections.flatMap((s) => s.items),
    [sections]
  );

  useEffect(() => {
    const firstEnabled = flatItems.findIndex((c) => c.enabled);
    setSelectedIdx(firstEnabled >= 0 ? firstEnabled : 0);
  }, [query, open]);

  useEffect(() => {
    if (!open || isScriptMode) return;
    const activeEl = listRef.current?.querySelector<HTMLElement>(".palette-row.is-active");
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [selectedIdx, open, isScriptMode]);

  const moveSelection = (dir: 1 | -1) => {
    if (flatItems.length === 0) return;
    setSelectedIdx((cur) => {
      for (let step = 1; step <= flatItems.length; step++) {
        const idx = (cur + dir * step + flatItems.length) % flatItems.length;
        if (flatItems[idx]?.enabled) return idx;
      }
      return Math.max(0, Math.min(flatItems.length - 1, cur + dir));
    });
  };

  const execute = (cmd: PaletteCommand | undefined) => {
    if (!cmd || !cmd.enabled) return;
    recordRecent(cmd.id);
    onClose();
    requestAnimationFrame(() => cmd.run());
  };

  let runningIndex = -1;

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
          Search tools, effects, workspaces, or GIMP terms
        </label>
        <input
          ref={inputRef}
          id="palette-input"
          type="text"
          className="palette-input"
          placeholder="Search commands, or prefix with `>` for CLI scripts (e.g. > move 0 -40; lut teal-orange 0.8; crop 4:5)…"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setScriptNote(null);
          }}
          onKeyDown={(e) => {
            if (isScriptMode) {
              if (e.key === "Enter" && scriptBody && onRunScriptLine && !scriptBusy) {
                e.preventDefault();
                setScriptBusy(true);
                void onRunScriptLine(scriptBody)
                  .then((res) => {
                    setScriptBusy(false);
                    if (res.ok) {
                      onClose();
                    } else {
                      setScriptNote(res.summary);
                    }
                  })
                  .catch((err) => {
                    setScriptBusy(false);
                    setScriptNote(String(err));
                  });
              }
              return;
            }
            if (e.key === "ArrowDown") {
              e.preventDefault();
              moveSelection(1);
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              moveSelection(-1);
            } else if (e.key === "Enter") {
              e.preventDefault();
              execute(flatItems[selectedIdx]);
            }
          }}
        />
        <kbd className="kbd-chip">Esc</kbd>
      </div>

      <div ref={listRef} className="palette-list scroller" role="listbox" aria-label="Matching commands">
        {isScriptMode ? (
          <div className="palette-cli-panel">
            <div className="palette-cli-head">
              <span className="palette-cli-badge">
                <TerminalWindow size={13} weight="bold" aria-hidden="true" />
                NeuralChroma CLI SCRIPT STRIP
              </span>
              <span className="palette-cli-hint">
                Press <kbd className="kbd-chip">Enter</kbd> to run {parsedScriptParts.length || 0} command{parsedScriptParts.length === 1 ? "" : "s"}
              </span>
            </div>
            {parsedScriptParts.length > 0 ? (
              <ol className="palette-cli-steps">
                {parsedScriptParts.map((part, idx) => (
                  <li key={`${part}-${idx}`}>
                    <code>{part}</code>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="palette-cli-empty">
                Chain deterministic edits separated by <code>;</code> — zero mouse dragging required (great for humans &amp; agents).
              </p>
            )}
            {scriptNote && <div className="palette-cli-error">{scriptNote}</div>}
            <div className="palette-cli-examples">
              <div className="palette-cli-ex-title">Quick Script Examples (click to insert)</div>
              {[
                `> move 0 -40; opacity 85; align center`,
                `> lut teal-orange 0.85; filter vignette; crop 4:5`,
                `> vision lift-subject; filter dropshadow`,
                `> select layer "Subject"; rename "Hero"; duplicate`,
                `> filter warm; filter sharpen; filter grain`,
              ].map((ex) => (
                <button
                  key={ex}
                  type="button"
                  className="palette-cli-ex-btn"
                  onClick={() => {
                    setQuery(ex);
                    inputRef.current?.focus();
                  }}
                >
                  <code>{ex}</code>
                </button>
              ))}
            </div>
            <div className="palette-cli-syntax">
              <strong>Syntax:</strong> <code>select layer &lt;name&gt;</code> · <code>move dx dy</code> · <code>opacity 0..100</code> · <code>mode normal|multiply|screen|overlay|soft-light</code> · <code>lut teal-orange|kodak-2383|fuji-velvia|noir-silver [0..1]</code> · <code>filter blur|sharpen|warm|cool|vignette|grain|dropshadow|contrast</code> · <code>vision lift-subject|select-sky|auto-enhance|super-res</code> · <code>crop 4:5|16:9|1:1|9:16</code> · <code>align center</code> · <code>rename &lt;name&gt;</code> · <code>duplicate</code> · <code>flatten</code> · <code>undo</code> · <code>redo</code>
            </div>
          </div>
        ) : flatItems.length === 0 ? (
          <p className="empty-hint">
            No matching commands. Try plain words like “shadow”, “round rectangle”,
            “transparent”, “outline”, or “reset workspace”.
          </p>
        ) : (
          sections.map((sec) => (
            <div key={sec.title} className="palette-section">
              <div className="palette-section-title">
                {sec.badge === "suggested" && <Sparkle size={11} weight="fill" aria-hidden="true" />}
                {sec.badge === "favorite" && <Star size={11} weight="fill" aria-hidden="true" />}
                {sec.badge === "recent" && <ClockCounterClockwise size={11} aria-hidden="true" />}
                <span>{sec.title}</span>
              </div>
              {sec.items.map((cmd) => {
                runningIndex += 1;
                const idx = runningIndex;
                const active = idx === selectedIdx;
                const isFav = favorites.includes(cmd.id);
                return (
                  <div
                    key={cmd.id}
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
                      <span className="palette-label-wrap">
                        <span className="palette-label">{cmd.label}</span>
                        {cmd.hint && cmd.enabled && (
                          <span className="palette-hint">{cmd.hint}</span>
                        )}
                        {!cmd.enabled && cmd.disabledReason && (
                          <span className="palette-reason">
                            — {cmd.disabledReason}
                          </span>
                        )}
                      </span>
                    </div>
                    <div className="palette-row-right">
                      {cmd.shortcut && (
                        <kbd className="kbd-chip tabular">{cmd.shortcut}</kbd>
                      )}
                      <button
                        type="button"
                        className={`palette-star ${isFav ? "is-fav" : ""}`}
                        aria-label={isFav ? `Unpin ${cmd.label}` : `Pin ${cmd.label} to favorites`}
                        title={isFav ? "Remove from Favorites" : "Pin to Favorites"}
                        onClick={(ev) => {
                          ev.stopPropagation();
                          toggleFavorite(cmd.id);
                        }}
                      >
                        <Star size={12} weight={isFav ? "fill" : "regular"} aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ))
        )}
      </div>
    </dialog>
  );
};
