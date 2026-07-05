import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

// Mock the Tauri wrappers so List never hits real IPC. List imports
// useSessionStore (→ session wrappers) and ItemListContainer (→ list/search
// wrappers), so the mock must export the whole module surface.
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
  setFavorite: vi.fn(),
  generatePassword: vi.fn(),
  copyField: vi.fn(),
  exportVault: vi.fn(),
  importVault: vi.fn(),
  switchToBackup: vi.fn(),
  listBackups: vi.fn(),
}));

import { listItems, searchItems } from "../../lib/tauri";
import { useSessionStore } from "../../store/session";
import { useViewStore } from "../../store/view";
import { strings } from "../../strings";
import { List } from "../List";

function makeItem(id: string, category: string, title: string) {
  return {
    id,
    category,
    title,
    favorite: false,
    created_at: 1_700_000_000,
    updated_at: 1_700_000_000,
  };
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
    viewMode: "list",
    listRevision: 0,
    editorContext: null,
  });
}

describe("List screen", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetStores();
  });

  it("renders the login list by default and shows item titles", async () => {
    vi.mocked(listItems).mockResolvedValue([
      makeItem("1", "login", "GitHub"),
      makeItem("2", "login", "GitLab"),
    ]);
    render(<List />);
    await waitFor(() => {
      expect(screen.getByText("GitHub")).toBeInTheDocument();
      expect(screen.getByText("GitLab")).toBeInTheDocument();
    });
    expect(listItems).toHaveBeenCalledWith("login");
  });

  it("switches to the card category on tab click", async () => {
    vi.mocked(listItems).mockResolvedValue([]);
    const user = userEvent.setup();
    render(<List />);
    await waitFor(() => expect(listItems).toHaveBeenCalledWith("login"));
    await user.click(screen.getByText("Tarjeta"));
    await waitFor(() => expect(listItems).toHaveBeenLastCalledWith("card"));
  });

  it("searches by title when typing in the search box", async () => {
    vi.mocked(searchItems).mockResolvedValue([makeItem("9", "login", "GitHub")]);
    const user = userEvent.setup();
    render(<List />);
    await waitFor(() => expect(listItems).toHaveBeenCalledWith("login"));
    await user.type(screen.getByPlaceholderText("Buscar por título…"), "git");
    await waitFor(() =>
      expect(searchItems).toHaveBeenLastCalledWith("git", "login"),
    );
  });

  it("shows the empty state when the category has no items", async () => {
    vi.mocked(listItems).mockResolvedValue([]);
    render(<List />);
    await waitFor(() => {
      expect(
        screen.getByText("No hay items. Creá uno nuevo."),
      ).toBeInTheDocument();
    });
  });

  it("renders a static neon title without glitch or scan-beam animations", async () => {
    vi.mocked(listItems).mockResolvedValue([]);
    render(<List />);
    await waitFor(() => expect(listItems).toHaveBeenCalled());
    const title = screen.getByText(strings.app.title);
    expect(title).toBeInTheDocument();
    expect(title.className).not.toContain("glitch");
    expect(document.querySelector(".scan-beam")).not.toBeInTheDocument();
  });

  it("navigates to the editor with the item id on item click", async () => {
    vi.mocked(listItems).mockResolvedValue([makeItem("abc", "login", "GitHub")]);
    const user = userEvent.setup();
    render(<List />);
    await waitFor(() => expect(screen.getByText("GitHub")).toBeInTheDocument());
    await user.click(screen.getByText("GitHub"));
    expect(useViewStore.getState().current).toBe("Editor");
    expect(useViewStore.getState().editorContext?.id).toBe("abc");
  });

  it("navigates to the editor with the selected category on Nuevo click", async () => {
    vi.mocked(listItems).mockResolvedValue([]);
    const user = userEvent.setup();
    render(<List />);
    await waitFor(() => expect(listItems).toHaveBeenCalled());
    await user.click(screen.getByText("Nuevo"));
    expect(useViewStore.getState().current).toBe("Editor");
    expect(useViewStore.getState().editorContext?.category).toBe("login");
  });
});
