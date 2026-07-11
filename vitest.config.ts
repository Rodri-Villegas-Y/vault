import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// Vitest config for the Vault frontend.
// - jsdom environment so @testing-library/react can render components.
// - react plugin so JSX/TSX transforms work in tests.
// - globals: true so describe/it/expect are available without imports
//   (matches the `import '@testing-library/jest-dom'` setup file pattern).
export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    forbidOnly: true,
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.{test,spec}.{ts,tsx}", "extension/tests/**/*.{test,spec}.{js,ts}"],
    css: false,
  },
});
