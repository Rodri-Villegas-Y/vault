import { beforeEach, describe, expect, it } from "vitest";

import {
  APPEARANCE_STORAGE_KEY,
  DEFAULT_APPEARANCE,
  FONTS,
  THEMES,
  loadAppearance,
  useAppearanceStore,
} from "../appearance";

function root() {
  return document.documentElement;
}

describe("appearance store (ui-polish-themes T5, S7)", () => {
  beforeEach(() => {
    localStorage.clear();
    root().removeAttribute("data-theme");
    root().style.removeProperty("--font-mono");
    useAppearanceStore.setState({ ...DEFAULT_APPEARANCE });
  });

  it("offers Cyberpunk (default), Tokyo Night and Matrix themes", () => {
    expect(THEMES.map((t) => t.label)).toEqual(["Cyberpunk", "Tokyo Night", "Matrix"]);
    expect(DEFAULT_APPEARANCE.theme).toBe("cyberpunk");
  });

  it("offers bundled monospace fonts with JetBrains Mono as default", () => {
    expect(FONTS.map((f) => f.label)).toEqual([
      "JetBrains Mono",
      "Fira Code",
      "Cascadia Code",
      "Maple Mono",
      "Source Code Pro",
      "IBM Plex Mono",
    ]);
    expect(DEFAULT_APPEARANCE.font).toBe("jetbrains-mono");
  });

  it("loads defaults when nothing is stored", () => {
    expect(loadAppearance()).toEqual(DEFAULT_APPEARANCE);
  });

  it("falls back to defaults for unknown or corrupt stored values", () => {
    localStorage.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify({ theme: "neon-pink", font: "comic" }));
    expect(loadAppearance()).toEqual(DEFAULT_APPEARANCE);
    localStorage.setItem(APPEARANCE_STORAGE_KEY, "{not json");
    expect(loadAppearance()).toEqual(DEFAULT_APPEARANCE);
  });

  it("setTheme applies data-theme on <html> and persists it", () => {
    useAppearanceStore.getState().setTheme("tokyo-night");
    expect(root()).toHaveAttribute("data-theme", "tokyo-night");
    expect(JSON.parse(localStorage.getItem(APPEARANCE_STORAGE_KEY)!)).toEqual({
      theme: "tokyo-night",
      font: "jetbrains-mono",
    });
    expect(loadAppearance().theme).toBe("tokyo-night");
  });

  it("setTheme applies and persists the Matrix theme", () => {
    useAppearanceStore.getState().setTheme("matrix");
    expect(root()).toHaveAttribute("data-theme", "matrix");
    expect(loadAppearance().theme).toBe("matrix");
  });

  it("setFont applies the --font-mono variable and persists it", () => {
    useAppearanceStore.getState().setFont("maple-mono");
    expect(root().style.getPropertyValue("--font-mono")).toContain("'Maple Mono'");
    expect(loadAppearance()).toEqual({ theme: "cyberpunk", font: "maple-mono" });
  });
});
