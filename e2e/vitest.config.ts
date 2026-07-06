import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    globals: true,
    forbidOnly: true,
    include: ["e2e/**/*.{test,spec}.{ts,tsx}"],
  },
});
