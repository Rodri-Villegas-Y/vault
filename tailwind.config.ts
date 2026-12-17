import type { Config } from "tailwindcss";

// Theme-aware palette for Vault. Every colour resolves to an RGB triplet CSS
// variable defined per theme in src/index.css (`:root` = Cyberpunk default,
// `[data-theme="tokyo-night"]` = Tokyo Night), so opacity modifiers such as
// `border-cyber-neon/40` keep working while the theme swaps at runtime.
const rgb = (name: string) => `rgb(var(${name}) / <alpha-value>)`;

const config: Config = {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        cyber: {
          bg: rgb("--c-bg"), // app background
          panel: rgb("--c-panel"), // panel surface
          neon: rgb("--c-neon"), // primary accent (cyan)
          magenta: rgb("--c-magenta"), // secondary accent
          purple: rgb("--c-purple"), // tertiary accent
        },
      },
      minHeight: {
        // Full window height minus the themed title bar (src/components/TitleBar.tsx).
        screen: "calc(100vh - var(--titlebar-h, 0px))",
      },
      fontFamily: {
        // Selected in Settings → Apariencia (src/store/appearance.ts).
        mono: ["var(--font-mono)"],
      },
      boxShadow: {
        neon: "var(--glow-cyan)",
        magenta: "var(--glow-magenta)",
        purple: "var(--glow-purple)",
      },
    },
  },
  plugins: [],
};

export default config;
