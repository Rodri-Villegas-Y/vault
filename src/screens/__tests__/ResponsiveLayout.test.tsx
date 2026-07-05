import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("../../lib/tauri", () => ({
  setupVault: vi.fn(),
  unlockVault: vi.fn(),
  recoverWithMnemonic: vi.fn(),
  lockVault: vi.fn(),
  sessionStatus: vi.fn(),
  setSessionConfig: vi.fn(),
  onVaultLocked: vi.fn(() => Promise.resolve(vi.fn())),
  onVaultIdling: vi.fn(() => Promise.resolve(vi.fn())),
  onVaultClipboardCleared: vi.fn(() => Promise.resolve(vi.fn())),
  parseRateLimitDelay: vi.fn(),
  VAULT_EVENTS: {
    locked: "vault://locked",
    idling: "vault://idling",
    clipboardCleared: "vault://clipboard-cleared",
  },
  listItems: vi.fn(),
  searchItems: vi.fn(),
  getItem: vi.fn(),
  createItem: vi.fn(),
  updateItem: vi.fn(),
  deleteItem: vi.fn(),
  generatePassword: vi.fn(),
  copyField: vi.fn(),
  exportVault: vi.fn(),
  importVault: vi.fn(),
  switchToBackup: vi.fn(),
  listBackups: vi.fn(),
}));

import { listItems, searchItems } from "../../lib/tauri";
import { List } from "../List";
import { Editor } from "../Editor";
import { useSessionStore } from "../../store/session";
import { useViewStore } from "../../store/view";

function setViewport(width: number) {
  window.innerWidth = width;
  window.dispatchEvent(new Event("resize"));
}

function resetStores() {
  useSessionStore.setState({
    phase: "unlocked",
    config: { timeout_secs: 300, clipboard_clear_secs: 20, idle_lock_enabled: true },
    loading: false,
    error: null,
    mnemonic: null,
  });
  useViewStore.setState({
    current: "List",
    category: "login",
    listRevision: 0,
    editorContext: null,
  });
}

describe("responsive layout at ≤640px", () => {
  const originalWidth = window.innerWidth;

  beforeEach(() => {
    vi.clearAllMocks();
    resetStores();
    vi.mocked(listItems).mockResolvedValue([]);
    vi.mocked(searchItems).mockResolvedValue([]);
  });

  afterEach(() => {
    setViewport(originalWidth);
  });

  it("List panel uses a fluid width and category tabs wrap", async () => {
    setViewport(640);
    render(<List />);

    const panel = await screen.findByTestId("list-panel");
    expect(panel.className.split(" ")).not.toContain("max-w-2xl");
    expect(panel.className).toContain("max-w-full");

    const tabs = screen.getByTestId("category-tabs");
    expect(tabs.className).toContain("flex-wrap");
  });

  it("Editor panel uses a fluid width and category tabs wrap", async () => {
    setViewport(640);
    render(<Editor />);

    const panel = await screen.findByTestId("editor-panel");
    expect(panel.className.split(" ")).not.toContain("max-w-2xl");
    expect(panel.className).toContain("max-w-full");

    const tabs = screen.getByTestId("editor-category-tabs");
    expect(tabs.className).toContain("flex-wrap");
  });
});
