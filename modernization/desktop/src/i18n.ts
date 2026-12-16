export type SupportedLocale = "en" | "es" | "de";
export type LocalePreference = "system" | SupportedLocale;

const STRINGS: Record<SupportedLocale, Record<string, string>> = {
  en: {
    "app.new": "New",
    "app.open": "Open",
    "app.save": "Save",
    "app.saveCopy": "Save Copy",
    "app.export": "Export",
    "app.recipes": "Recipes",
    "app.batch": "Batch",
    "app.undo": "Undo",
    "app.redo": "Redo",
    "app.commands": "Commands",
    "app.diagnostics": "Diagnostics",
    "app.shortcuts": "Keyboard Help",
    "app.layers": "Layers",
    "app.paths": "Paths",
    "app.safeModeTitle": "Safe Mode Active",
    "app.safeModeBody": "Conservative layout defaults are active and optional local assistance is paused. Your saved settings and recovery checkpoints remain intact on disk.",
    "app.exitSafeMode": "Exit Safe Mode",
    "app.language": "Language",
    "help.title": "Keyboard Shortcuts & Accessibility",
    "help.close": "Close",
    "help.sectionCanvas": "Canvas & Documents",
    "help.sectionTools": "Editing Tools",
    "help.sectionLayers": "Layer Tree & Masks",
    "help.sectionA11y": "Focus, Accessibility & Safe Mode",
  },
  es: {
    "app.new": "Nuevo",
    "app.open": "Abrir",
    "app.save": "Guardar",
    "app.saveCopy": "Guardar copia",
    "app.export": "Exportar",
    "app.recipes": "Recetas",
    "app.batch": "Lote",
    "app.undo": "Deshacer",
    "app.redo": "Rehacer",
    "app.commands": "Comandos",
    "app.diagnostics": "Diagnóstico",
    "app.shortcuts": "Atajos de teclado",
    "app.layers": "Capas",
    "app.paths": "Trazados",
    "app.safeModeTitle": "Modo seguro activo",
    "app.safeModeBody": "Se aplicaron valores seguros de diseño y la asistencia local opcional está pausada. Tus preferencias y puntos de recuperación permanecen intactos.",
    "app.exitSafeMode": "Salir del modo seguro",
    "app.language": "Idioma",
    "help.title": "Atajos de teclado y accesibilidad",
    "help.close": "Cerrar",
    "help.sectionCanvas": "Lienzo y documentos",
    "help.sectionTools": "Herramientas de edición",
    "help.sectionLayers": "Árbol de capas y máscaras",
    "help.sectionA11y": "Foco, accesibilidad y modo seguro",
  },
  de: {
    "app.new": "Neu",
    "app.open": "Öffnen",
    "app.save": "Speichern",
    "app.saveCopy": "Kopie speichern",
    "app.export": "Exportieren",
    "app.recipes": "Rezepte",
    "app.batch": "Stapel",
    "app.undo": "Rückgängig",
    "app.redo": "Wiederholen",
    "app.commands": "Befehle",
    "app.diagnostics": "Diagnose",
    "app.shortcuts": "Tastaturhilfe",
    "app.layers": "Ebenen",
    "app.paths": "Pfade",
    "app.safeModeTitle": "Abgesicherter Modus aktiv",
    "app.safeModeBody": "Konservative Layout-Standards sind aktiv und optionale lokale Assistenz ist pausiert. Deine Einstellungen und Wiederherstellungspunkte bleiben unverändert.",
    "app.exitSafeMode": "Abgesicherten Modus verlassen",
    "app.language": "Sprache",
    "help.title": "Tastaturkürzel & Barrierefreiheit",
    "help.close": "Schließen",
    "help.sectionCanvas": "Leinwand & Dokumente",
    "help.sectionTools": "Bearbeitungswerkzeuge",
    "help.sectionLayers": "Ebenenbaum & Masken",
    "help.sectionA11y": "Fokus, Barrierefreiheit & Abgesicherter Modus",
  },
};

export function resolveLocale(pref: LocalePreference): SupportedLocale {
  if (pref === "en" || pref === "es" || pref === "de") {
    return pref;
  }
  const nav =
    typeof navigator !== "undefined" && navigator.language
      ? navigator.language.toLowerCase()
      : "en";
  if (nav.startsWith("es")) return "es";
  if (nav.startsWith("de")) return "de";
  return "en";
}

export function t(locale: SupportedLocale, key: string): string {
  return STRINGS[locale]?.[key] ?? STRINGS.en[key] ?? key;
}

export function formatNumber(locale: SupportedLocale, value: number, maxFractionDigits = 1): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: maxFractionDigits }).format(value);
}

export function formatDimensions(locale: SupportedLocale, width: number, height: number): string {
  return `${formatNumber(locale, width, 0)} × ${formatNumber(locale, height, 0)} px`;
}

export function formatDateTime(locale: SupportedLocale, epochMs: number): string {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date(epochMs));
}
