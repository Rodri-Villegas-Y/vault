import { getCurrentWindow } from "@tauri-apps/api/window";
import { useEffect } from "react";

import { strings } from "../strings";

// Themed window frame. The desktop window runs undecorated
// (src-tauri/tauri.conf.json `decorations: false`), so this bar replaces the
// native Windows title bar: it is the drag region (double-click toggles
// maximize) and holds the minimize / maximize / close controls, all drawn with
// the active theme's colours. Outside Tauri (plain browser, tests) it renders
// nothing. While mounted it sets `--titlebar-h`, which index.css and the
// `min-h-screen` utility (tailwind.config.ts) subtract from the page height.

const HEIGHT = "2rem";

function inTauri() {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

const controlClass =
  "flex h-full w-11 items-center justify-center text-cyber-neon/70 transition-colors hover:bg-cyber-neon/15 hover:text-cyber-neon focus-visible:outline-none";

export function TitleBar() {
  const enabled = inTauri();

  useEffect(() => {
    if (!enabled) return;
    const root = document.documentElement;
    root.style.setProperty("--titlebar-h", HEIGHT);
    return () => {
      root.style.removeProperty("--titlebar-h");
    };
  }, [enabled]);

  if (!enabled) return null;
  const win = getCurrentWindow();

  return (
    <header
      data-tauri-drag-region
      className="fixed inset-x-0 top-0 z-50 flex h-8 select-none items-center border-b border-cyber-neon/25 bg-cyber-panel font-mono"
    >
      <span data-tauri-drag-region className="text-glow-cyan pl-3 text-xs tracking-[0.3em]">
        Vault
      </span>
      <div data-tauri-drag-region className="flex-1 self-stretch" />
      <div className="flex h-full">
        <button type="button" aria-label={strings.titleBar.minimize} className={controlClass} onClick={() => void win.minimize()}>
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <path d="M0 5h10" stroke="currentColor" strokeWidth="1.2" />
          </svg>
        </button>
        <button type="button" aria-label={strings.titleBar.maximize} className={controlClass} onClick={() => void win.toggleMaximize()}>
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <rect x="0.6" y="0.6" width="8.8" height="8.8" fill="none" stroke="currentColor" strokeWidth="1.2" />
          </svg>
        </button>
        <button
          type="button"
          aria-label={strings.titleBar.close}
          className={`${controlClass} hover:bg-cyber-magenta/80 hover:text-cyber-bg`}
          onClick={() => void win.close()}
        >
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <path d="M0 0l10 10M10 0L0 10" stroke="currentColor" strokeWidth="1.2" />
          </svg>
        </button>
      </div>
    </header>
  );
}
