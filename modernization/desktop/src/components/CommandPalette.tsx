import React, { useEffect, useMemo, useRef, useState } from "react";
import { ClockCounterClockwise, Sparkle, Star } from "@phosphor-icons/react";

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
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const invokerRef = useRef<HTMLElement | null>(null);

  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [favorites, setFavorites] = useState<string[]>(() => loadIdList(FAVS_KEY));
  const [recents, setRecents] = useState<string[]>(() => loadIdList(RECENTS_KEY));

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
    setSelectedIdx(0);
  }, [query]);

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
          placeholder="Try “drop shadow”, “draw arrow”, “expand layer”, “magic wand”, “fuzzy select”…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setSelectedIdx((i) => Math.min(Math.max(0, flatItems.length - 1), i + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setSelectedIdx((i) => Math.max(0, i - 1));
            } else if (e.key === "Enter") {
              e.preventDefault();
              execute(flatItems[selectedIdx]);
            }
          }}
        />
        <kbd className="kbd-chip">Esc</kbd>
      </div>

      <div className="palette-list scroller" role="listbox" aria-label="Matching commands">
        {flatItems.length === 0 ? (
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
