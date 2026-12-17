import { create } from "zustand";

// Appearance preferences (theme + monospace font).
//
// UI-only preferences: they hold no secret, so they live in localStorage and
// apply before unlock (Setup/Unlock screens are themed too). The theme is a
// `data-theme` attribute on <html> that swaps the CSS colour variables in
// index.css; the font is the `--font-mono` variable consumed by Tailwind's
// `font-mono` and the body font. Every font is bundled via @fontsource (see
// src/fonts.ts) so the offline desktop app renders the same on every machine.

export type ThemeId = "cyberpunk" | "tokyo-night" | "matrix";
export type FontId =
  | "jetbrains-mono"
  | "fira-code"
  | "cascadia-code"
  | "maple-mono"
  | "source-code-pro"
  | "ibm-plex-mono";

export interface Appearance {
  theme: ThemeId;
  font: FontId;
}

export const THEMES: ReadonlyArray<{ id: ThemeId; label: string }> = [
  { id: "cyberpunk", label: "Cyberpunk" },
  { id: "tokyo-night", label: "Tokyo Night" },
  { id: "matrix", label: "Matrix" },
];

export const FONTS: ReadonlyArray<{ id: FontId; label: string; family: string }> = [
  { id: "jetbrains-mono", label: "JetBrains Mono", family: "'JetBrains Mono'" },
  { id: "fira-code", label: "Fira Code", family: "'Fira Code'" },
  { id: "cascadia-code", label: "Cascadia Code", family: "'Cascadia Code'" },
  { id: "maple-mono", label: "Maple Mono", family: "'Maple Mono'" },
  { id: "source-code-pro", label: "Source Code Pro", family: "'Source Code Pro'" },
  { id: "ibm-plex-mono", label: "IBM Plex Mono", family: "'IBM Plex Mono'" },
];

export const DEFAULT_APPEARANCE: Appearance = { theme: "cyberpunk", font: "jetbrains-mono" };
export const APPEARANCE_STORAGE_KEY = "vault.appearance";

const FONT_FALLBACK = "ui-monospace, SFMono-Regular, Menlo, monospace";

function isTheme(v: unknown): v is ThemeId {
  return THEMES.some((t) => t.id === v);
}

function isFont(v: unknown): v is FontId {
  return FONTS.some((f) => f.id === v);
}

/** Read the stored preferences; unknown or corrupt values fall back to defaults. */
export function loadAppearance(): Appearance {
  try {
    const raw = localStorage.getItem(APPEARANCE_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_APPEARANCE };
    const parsed = JSON.parse(raw) as Partial<Appearance>;
    return {
      theme: isTheme(parsed?.theme) ? parsed.theme : DEFAULT_APPEARANCE.theme,
      font: isFont(parsed?.font) ? parsed.font : DEFAULT_APPEARANCE.font,
    };
  } catch {
    return { ...DEFAULT_APPEARANCE };
  }
}

function saveAppearance(a: Appearance) {
  try {
    localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(a));
  } catch {
    // Storage unavailable (private mode / quota) — keep the in-memory choice.
  }
}

/** Apply the preferences to the document root. */
export function applyAppearance(a: Appearance) {
  const root = document.documentElement;
  root.setAttribute("data-theme", a.theme);
  const family = FONTS.find((f) => f.id === a.font)?.family ?? FONTS[0].family;
  root.style.setProperty("--font-mono", `${family}, ${FONT_FALLBACK}`);
}

interface AppearanceState extends Appearance {
  setTheme: (theme: ThemeId) => void;
  setFont: (font: FontId) => void;
}

export const useAppearanceStore = create<AppearanceState>((set, get) => {
  const update = (patch: Partial<Appearance>) => {
    const next: Appearance = { theme: get().theme, font: get().font, ...patch };
    set(next);
    applyAppearance(next);
    saveAppearance(next);
  };
  return {
    ...loadAppearance(),
    setTheme: (theme) => update({ theme }),
    setFont: (font) => update({ font }),
  };
});
