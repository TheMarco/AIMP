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
 */
export function matchLetterShortcut(e: ShortcutKeyLike, letter: string): boolean {
  const upper = letter.toUpperCase();
  if (e.code === `Key${upper}`) return true;
  return e.key.toLowerCase() === letter.toLowerCase();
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
