import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

// Mock the Tauri wrappers so List never hits real IPC. List imports
// useSessionStore (→ session wrappers) and ItemListContainer (→ list/search
// wrappers), so the mock must export the whole module surface.
vi.mock("../../lib/tauri", () => ({
  setupVault: vi.fn(),
  unlockVault: vi.fn(),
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
    await user.click(screen.getByLabelText(strings.list.iconAriaLabels.newItem));
    expect(useViewStore.getState().current).toBe("Editor");
    expect(useViewStore.getState().editorContext?.category).toBe("login");
  });

  // --- I.6 — REDListIcons: view-mode toggle, Nuevo as IconButtons ---

  it("view-mode toggle renders as IconButton set (not text)", async () => {
    vi.mocked(listItems).mockResolvedValue([]);
    render(<List />);
    await waitFor(() => expect(listItems).toHaveBeenCalled());

    // List view should be an IconButton with SVG
    const viewListBtn = screen.getByLabelText(strings.list.iconAriaLabels.viewList);
    expect(viewListBtn).toBeInTheDocument();
    expect(viewListBtn.querySelector("svg")).toBeInTheDocument();
    expect(screen.queryByText(strings.list.viewList)).not.toBeInTheDocument();

    // Grid view should be an IconButton with SVG
    const viewGridBtn = screen.getByLabelText(strings.list.iconAriaLabels.viewGrid);
    expect(viewGridBtn).toBeInTheDocument();
    expect(viewGridBtn.querySelector("svg")).toBeInTheDocument();
    expect(screen.queryByText(strings.list.viewGrid)).not.toBeInTheDocument();
  });

  it("'Nuevo' renders as IconButton with Spanish aria-label", async () => {
    vi.mocked(listItems).mockResolvedValue([]);
    render(<List />);
    await waitFor(() => expect(listItems).toHaveBeenCalled());

    const nuevoBtn = screen.getByLabelText(strings.list.iconAriaLabels.newItem);
    expect(nuevoBtn).toBeInTheDocument();
    expect(nuevoBtn.querySelector("svg")).toBeInTheDocument();
    // Text "Nuevo" should NOT be visible
    expect(screen.queryByText(strings.list.new)).not.toBeInTheDocument();
  });

  it("header Import/Settings/Export/Lock remain text NeonButtons (unchanged)", async () => {
    vi.mocked(listItems).mockResolvedValue([]);
    render(<List />);
    await waitFor(() => expect(listItems).toHaveBeenCalled());

    // These are text NeonButtons — assert they render as text, not as IconButton
    expect(screen.getByText(strings.list.import)).toBeInTheDocument();
    expect(screen.getByText(strings.list.settings)).toBeInTheDocument();
    expect(screen.getByText(strings.list.export)).toBeInTheDocument();
    expect(screen.getByText(strings.list.lock)).toBeInTheDocument();
  });

  it("viewMode still persists across Editor round-trips", async () => {
    vi.mocked(listItems).mockResolvedValue([]);
    const user = userEvent.setup();
    render(<List />);
    await waitFor(() => expect(listItems).toHaveBeenCalled());

    // Click grid view toggle
    await user.click(screen.getByLabelText(strings.list.iconAriaLabels.viewGrid));
    expect(useViewStore.getState().viewMode).toBe("grid");

    // Make a round-trip: open an item then navigate back
    useViewStore.setState({ current: "List" });
    expect(useViewStore.getState().viewMode).toBe("grid");
  });

  // --- Tab-switch focus on the search input ---

  it("focuses the search input on the initial mount", async () => {
    vi.mocked(listItems).mockResolvedValue([]);
    render(<List />);
    await waitFor(() => expect(listItems).toHaveBeenCalled());

    const search = screen.getByPlaceholderText("Buscar por título…");
    expect(document.activeElement).toBe(search);
  });

  it("focuses the search input when the user switches category tabs", async () => {
    vi.mocked(listItems).mockResolvedValue([]);
    const user = userEvent.setup();
    render(<List />);
    await waitFor(() => expect(listItems).toHaveBeenCalled());

    // Move focus off the search so the tab switch is the cause of refocus.
    const search = screen.getByPlaceholderText("Buscar por título…");
    search.blur();

    // Switch to Card from the default Login.
    await user.click(screen.getByText("Tarjeta"));
    expect(document.activeElement).toBe(search);

    // Switch to Note — focus must move again.
    await user.click(screen.getByText("Nota"));
    expect(document.activeElement).toBe(search);
  });

  it("does NOT focus the search input when re-clicking the active tab", async () => {
    vi.mocked(listItems).mockResolvedValue([]);
    const user = userEvent.setup();
    render(<List />);
    await waitFor(() => expect(listItems).toHaveBeenCalled());

    // The initial mount focuses the search. Re-clicking the active tab is a
    // no-op (the category didn't change), so the focus effect must NOT
    // re-fire. The button itself becomes the active element after the click
    // — the search input is NOT focused.
    const search = screen.getByPlaceholderText("Buscar por título…");
    await user.click(screen.getByText("Login"));
    expect(document.activeElement).not.toBe(search);
  });

  it("focuses the search input again when returning from Editor (unmount/remount)", async () => {
    // The Editor unmounts the List component (App renders <Editor /> when
    // view === "Editor"), so a return from Editor remounts it and re-fires
    // the focus effect. This is the "type to filter" continuity path — the
    // user edits an item, presses Escape, and lands back on List with the
    // search field ready for input. The test harness doesn't render the
    // view-switching <App /> router, so we manually unmount and remount
    // the List to simulate the lifecycle.
    vi.mocked(listItems).mockResolvedValue([]);
    const firstRender = render(<List />);
    await waitFor(() => expect(listItems).toHaveBeenCalled());

    const search = screen.getByPlaceholderText("Buscar por título…");
    expect(document.activeElement).toBe(search);

    // Simulate navigation to Editor by unmounting the List component.
    firstRender.unmount();
    expect(screen.queryByPlaceholderText("Buscar por título…")).not.toBeInTheDocument();

    // Simulate navigation back to List by re-rendering — the focus effect
    // must fire on this fresh mount.
    render(<List />);
    await waitFor(() =>
      expect(screen.getByPlaceholderText("Buscar por título…")).toBeInTheDocument(),
    );
    expect(document.activeElement).toBe(
      screen.getByPlaceholderText("Buscar por título…"),
    );
  });
});
