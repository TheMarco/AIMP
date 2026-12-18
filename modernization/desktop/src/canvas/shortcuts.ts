export interface ShortcutKeyLike {
  key: string;
  code?: string;
  altKey?: boolean;
  shiftKey?: boolean;
  metaKey?: boolean;
  ctrlKey?: boolean;
}

/**
 * Matches an ASCII letter shortcut reliably on macOS even when Option (Alt)
 * transforms `e.key` into a Unicode symbol or dead key (e.g., ⌥W -> ∑, ⌥G -> ©, ⌥E -> ´).
 * Only falls back to physical `e.code` when `altKey` is pressed (or when `e.key` is
 * non-ASCII/Dead), preserving AZERTY / QWERTZ / Dvorak layouts for normal shortcuts.
 */
export function matchLetterShortcut(e: ShortcutKeyLike, letter: string): boolean {
  const lower = letter.toLowerCase();
  if (e.key && e.key.toLowerCase() === lower) return true;
  if (e.altKey || !e.key || e.key === "Dead" || e.key.charCodeAt(0) > 127) {
    return e.code === `Key${letter.toUpperCase()}`;
  }
  return false;
}

export function isZoomInShortcut(e: ShortcutKeyLike): boolean {
  return (
    e.code === "Equal" ||
    e.code === "NumpadAdd" ||
    e.key === "+" ||
    e.key === "="
  );
}

export function isZoomOutShortcut(e: ShortcutKeyLike): boolean {
  return (
    e.code === "Minus" ||
    e.code === "NumpadSubtract" ||
    e.key === "-" ||
    e.key === "_"
  );
}
