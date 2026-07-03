import "@testing-library/jest-dom/vitest";

// Global test setup for Vitest + @testing-library/react.
// jest-dom matchers (toBeInTheDocument, toHaveValue, etc.) are registered
// globally so every test file can use them without a per-file import.
//
// Tauri's `@tauri-apps/api/core invoke` and `@tauri-apps/api/event listen`
// are mocked per-test via vi.mock — see individual test files. Nothing here
// stubs them globally because most store tests want to assert on the exact
// invoke calls the actions make.
