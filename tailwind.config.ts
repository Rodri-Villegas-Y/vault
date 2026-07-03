import type { Config } from "tailwindcss";

// Cyberpunk theme for Vault — palette from design.md.
// Glow variables and keyframes live in src/index.css (single source of truth
// for the CSS custom properties consumed by the utility classes below).
const config: Config = {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        cyber: {
          bg: "#05060f", // deep black / dark purple base
          panel: "#0a0f1c", // panel surface
          neon: "#00f0ff", // cyan neon
          magenta: "#ff00aa", // magenta neon
          purple: "#a855f7", // electric purple
        },
      },
      fontFamily: {
        mono: [
          "'JetBrains Mono'",
          "'Fira Code'",
          "ui-monospace",
          "SFMono-Regular",
          "Menlo",
          "monospace",
        ],
      },
      boxShadow: {
        neon: "0 0 5px var(--neon-cyan), 0 0 20px rgba(0, 240, 255, 0.35)",
        magenta: "0 0 5px var(--neon-magenta), 0 0 20px rgba(255, 0, 170, 0.35)",
        purple: "0 0 5px var(--neon-purple), 0 0 20px rgba(168, 85, 247, 0.35)",
      },
    },
  },
  plugins: [],
};

export default config;
