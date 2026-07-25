import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

vi.mock("../../lib/cardBrand", () => ({
  detectCardBrand: vi.fn(() => "visa"),
  cardBrandIcon: vi.fn(() => "brand-visa.svg"),
}));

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
  generatePassword: vi.fn(),
  copyField: vi.fn(),
  exportVault: vi.fn(),
  importVault: vi.fn(),
  switchToBackup: vi.fn(),
  listBackups: vi.fn(),
}));

import { createItem, deleteItem, getItem, updateItem } from "../../lib/tauri";
import { useViewStore } from "../../store/view";
import { Editor } from "../Editor";

function resetStores(ctx: { id?: string; category?: "login" | "card" | "note" } = {}) {
  useViewStore.setState({ current: "Editor", editorContext: ctx });
}

const LOGIN_DETAIL = {
  id: "abc",
  category: "login",
  created_at: 1_700_000_000,
  updated_at: 1_700_000_000,
  icon_key: null,
  fields: {
    title: "GitHub",
    url: "https://github.com",
    username: "me",
    password: "secret",
    notes: "old notes",
  },
};

const CARD_DETAIL = {
  id: "card-1",
  category: "card",
  created_at: 1_700_000_000,
  updated_at: 1_700_000_000,
  icon_key: null,
  fields: {
    title: "Visa Classic",
    cardholder: "Yo",
    number: "4111111111111111",
    expiry: "12/28",
    cvv: "123",
    notes: "",
  },
};

const NOTE_DETAIL = {
  id: "note-1",
  category: "note",
  created_at: 1_700_000_000,
  updated_at: 1_700_000_000,
  icon_key: null,
  fields: {
    title: "Deploy notes",
    content: "// setup\ndocker compose up -d",
  },
};

describe("Editor screen", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // --- H+J.2 — REDCardView: existing card opens in VIEW mode with brand icon ---
  it("opens an existing card in VIEW mode (brand icon shown, CVV masked)", async () => {
    resetStores({ id: "card-1" });
    vi.mocked(getItem).mockResolvedValue(CARD_DETAIL);
    render(<Editor />);

    await waitFor(() => expect(screen.getByText("Editar")).toBeInTheDocument());

    // Brand icon renders (img)
    // The brand alt is generic "Card brand" in readField; src is from cardBrandIcon()
    const brandImg = document.querySelector('img[alt="Card brand"]');
    expect(brandImg).toBeInTheDocument();
    expect(brandImg).toHaveAttribute("src", "brand-visa.svg");

    // Number field with show/hide (sensitive) — should have at least one
    expect(screen.getAllByLabelText("Mostrar").length).toBeGreaterThanOrEqual(1);

    // Editar visible, Guardar not
    expect(screen.queryByText("Guardar")).not.toBeInTheDocument();
  });

  // --- H+J.3 — REDFooterSwap: Editar toggles into EDIT mode, Generar appears, h1 reverts ---
  it("Editar toggles into EDIT mode (Guardar visible, Generar appears on login pwd, h1 shows title in VIEW)", async () => {
    resetStores({ id: "abc" });
    vi.mocked(getItem).mockResolvedValue(LOGIN_DETAIL);
    const user = userEvent.setup();
    render(<Editor />);

    // Opens in VIEW — h1 shows values.title
    await waitFor(() => expect(screen.getByText("GitHub")).toBeInTheDocument());
    expect(screen.getByText("Editar")).toBeInTheDocument();
    expect(screen.queryByText("Generar")).not.toBeInTheDocument();
    expect(screen.queryByText("Guardar")).not.toBeInTheDocument();

    // Click Editar
    await user.click(screen.getByText("Editar"));

    // h1 reverts to "Editar elemento"
    await waitFor(() => expect(screen.getByText("Editar elemento")).toBeInTheDocument());
    // Guardar visible
    expect(screen.getByText("Guardar")).toBeInTheDocument();
    // Generar appears (EDIT mode, login password) — now an IconButton
    expect(screen.getByLabelText("Generar")).toBeInTheDocument();
    // Editar gone
    expect(screen.queryByText("Editar")).not.toBeInTheDocument();
  });

  it("existing note shows NoteViewer in VIEW mode with Editar", async () => {
    resetStores({ id: "note-1" });
    vi.mocked(getItem).mockResolvedValue(NOTE_DETAIL);
    render(<Editor />);

    await waitFor(() =>
      expect(screen.getByLabelText("Note read-only view")).toBeInTheDocument(),
    );
    expect(screen.getByText("Editar")).toBeInTheDocument();
    expect(screen.queryByText("Guardar")).not.toBeInTheDocument();
  });

  // --- H+J.4 — REDDeleteGate ---
  it("hides Delete in VIEW mode for login", async () => {
    resetStores({ id: "abc" });
    vi.mocked(getItem).mockResolvedValue(LOGIN_DETAIL);
    render(<Editor />);
    await waitFor(() => expect(screen.getByText("Editar")).toBeInTheDocument());
    expect(screen.queryByText("Eliminar")).not.toBeInTheDocument();
  });

  it("hides Delete in VIEW mode for note", async () => {
    resetStores({ id: "note-1" });
    vi.mocked(getItem).mockResolvedValue(NOTE_DETAIL);
    render(<Editor />);
    await waitFor(() =>
      expect(screen.getByLabelText("Note read-only view")).toBeInTheDocument(),
    );
    expect(screen.queryByText("Eliminar")).not.toBeInTheDocument();
  });

  it("shows Delete in EDIT mode for existing item", async () => {
    resetStores({ id: "abc" });
    vi.mocked(getItem).mockResolvedValue(LOGIN_DETAIL);
    const user = userEvent.setup();
    render(<Editor />);
    await waitFor(() => expect(screen.getByText("Editar")).toBeInTheDocument());
    await user.click(screen.getByText("Editar"));
    await waitFor(() => expect(screen.getByText("Guardar")).toBeInTheDocument());
    expect(screen.getByText("Eliminar")).toBeInTheDocument();
  });

  it("hides Delete for new item (isNew)", async () => {
    resetStores({ category: "login" });
    render(<Editor />);
    await waitFor(() => expect(screen.getByText("Nuevo elemento")).toBeInTheDocument());
    expect(screen.queryByText("Eliminar")).not.toBeInTheDocument();
  });

  // --- H+J.9 — REDTabsHide: tabs hidden for existing, visible for new ---
  it("hides editor-category-tabs and Categoría label for existing item", async () => {
    resetStores({ id: "abc" });
    vi.mocked(getItem).mockResolvedValue(LOGIN_DETAIL);
    render(<Editor />);
    await waitFor(() => expect(screen.getByText("Editar")).toBeInTheDocument());
    expect(screen.queryByTestId("editor-category-tabs")).not.toBeInTheDocument();
    expect(screen.queryByText("Categoría")).not.toBeInTheDocument();
  });

  it("shows editor-category-tabs for new item", async () => {
    resetStores({ category: "login" });
    render(<Editor />);
    await waitFor(() => expect(screen.getByText("Nuevo elemento")).toBeInTheDocument());
    expect(screen.getByTestId("editor-category-tabs")).toBeInTheDocument();
    expect(screen.getByText("Categoría")).toBeInTheDocument();
  });

  // --- H+J.5 — REDEscape: Escape key behavior ---
  it("Escape on existing note in EDIT reverts to VIEW", async () => {
    resetStores({ id: "note-1" });
    vi.mocked(getItem).mockResolvedValue(NOTE_DETAIL);
    const user = userEvent.setup();
    render(<Editor />);

    await waitFor(() => expect(screen.getByText("Editar")).toBeInTheDocument());
    await user.click(screen.getByText("Editar"));
    await waitFor(() => expect(screen.getByLabelText("Contenido")).toBeInTheDocument());

    // Modify content
    await user.type(screen.getByLabelText("Contenido"), "{selectall}modified");

    // Press Escape → revert to VIEW
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.getByText("Editar")).toBeInTheDocument());
    // Content should be original (not modified)
    expect(screen.getByText("// setup")).toBeInTheDocument();
    expect(screen.getByText("docker compose up -d")).toBeInTheDocument();
  });

  it("Escape on existing card in VIEW navigates to List", async () => {
    resetStores({ id: "card-1" });
    vi.mocked(getItem).mockResolvedValue(CARD_DETAIL);
    const user = userEvent.setup();
    render(<Editor />);
    await waitFor(() => expect(screen.getByText("Editar")).toBeInTheDocument());

    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(useViewStore.getState().current).toBe("List"),
    );
  });

  it("Escape on new unsaved item navigates to List", async () => {
    resetStores({ category: "login" });
    const user = userEvent.setup();
    render(<Editor />);
    await waitFor(() => expect(screen.getByText("Nuevo elemento")).toBeInTheDocument());

    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(useViewStore.getState().current).toBe("List"),
    );
  });

  it("Escape when ConfirmDialog is open closes dialog only", async () => {
    resetStores({ id: "note-1" });
    vi.mocked(getItem).mockResolvedValue(NOTE_DETAIL);
    const user = userEvent.setup();
    render(<Editor />);

    await waitFor(() => expect(screen.getByText("Editar")).toBeInTheDocument());
    await user.click(screen.getByText("Editar"));
    await waitFor(() => expect(screen.getByLabelText("Contenido")).toBeInTheDocument());

    // Click Delete to open ConfirmDialog
    await user.click(screen.getByText("Eliminar"));
    await waitFor(() =>
      expect(screen.getByText("¿Eliminar este item? Esta acción no se puede deshacer.")).toBeInTheDocument(),
    );

    // Press Escape — dialog closes, Editor stays in EDIT
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByText("¿Eliminar este item? Esta acción no se puede deshacer.")).not.toBeInTheDocument(),
    );
    // Editor still in EDIT mode, not reverted to VIEW
    expect(screen.getByText("Guardar")).toBeInTheDocument();
  });

  // --- H+J.1 — REDKeystone: existing login opens in VIEW mode ---
  it("opens an existing login in VIEW mode (Editar visible, password masked, show/hide + copy)", async () => {
    resetStores({ id: "abc" });
    vi.mocked(getItem).mockResolvedValue(LOGIN_DETAIL);
    render(<Editor />);

    await waitFor(() => expect(screen.getByText("Editar")).toBeInTheDocument());

    // Password is NOT an editable input in VIEW mode
    expect(screen.queryByLabelText("Contraseña")).not.toBeInTheDocument();
    // Masked value with show/hide and copy present
    expect(screen.getByLabelText("Mostrar")).toBeInTheDocument();
    // At least one copy button exists (multiple read-only fields have copy)
    expect(screen.getAllByLabelText("Copiar al portapapeles").length).toBeGreaterThanOrEqual(1);

    // Generar must NOT appear in VIEW mode
    expect(screen.queryByText("Generar")).not.toBeInTheDocument();

    // User sees Editar not Guardar
    expect(screen.queryByText("Guardar")).not.toBeInTheDocument();
  });

  it("rejects an empty title without calling create_item", async () => {
    resetStores({ category: "login" });
    vi.mocked(createItem).mockResolvedValue("new-id");
    const user = userEvent.setup();
    render(<Editor />);
    await waitFor(() => expect(screen.getByText("Nuevo elemento")).toBeInTheDocument());
    await user.click(screen.getByText("Guardar"));
    await waitFor(() =>
      expect(screen.getByText("El título es obligatorio.")).toBeInTheDocument(),
    );
    expect(createItem).not.toHaveBeenCalled();
  });

  it("creates a new login item on valid input and returns to List", async () => {
    resetStores({ category: "login" });
    vi.mocked(createItem).mockResolvedValue("new-id");
    const user = userEvent.setup();
    render(<Editor />);
    await waitFor(() => expect(screen.getByLabelText("Título")).toBeInTheDocument());
    await user.type(screen.getByLabelText("Título"), "GitHub");
    await user.click(screen.getByText("Guardar"));
    await waitFor(() => expect(createItem).toHaveBeenCalled());
    expect(createItem).toHaveBeenCalledWith(
      "login",
      expect.objectContaining({ title: "GitHub" }),
    );
    expect(useViewStore.getState().current).toBe("List");
  });

  it("loads an existing item and updates it on save", async () => {
    resetStores({ id: "abc" });
    vi.mocked(getItem).mockResolvedValue(LOGIN_DETAIL);
    vi.mocked(updateItem).mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<Editor />);
    // Opens in VIEW mode — click Editar to enter EDIT
    await waitFor(() => expect(screen.getByText("Editar")).toBeInTheDocument());
    await user.click(screen.getByText("Editar"));
    // Now in EDIT mode — prefilled title appears.
    await waitFor(() =>
      expect(screen.getByDisplayValue("GitHub")).toBeInTheDocument(),
    );
    // Change the username.
    await user.clear(screen.getByLabelText("Usuario"));
    await user.type(screen.getByLabelText("Usuario"), "newuser");
    await user.click(screen.getByText("Guardar"));
    // Save for login navigates to List (it's not a note staying in VIEW)
    await waitFor(() => expect(updateItem).toHaveBeenCalled());
    expect(updateItem).toHaveBeenCalledWith(
      "abc",
      expect.objectContaining({ username: "newuser" }),
    );
    expect(useViewStore.getState().current).toBe("List");
  });

  it("deletes an existing item after confirmation", async () => {
    resetStores({ id: "abc" });
    vi.mocked(getItem).mockResolvedValue(LOGIN_DETAIL);
    vi.mocked(deleteItem).mockResolvedValue(undefined);
    const user = userEvent.setup();
    render(<Editor />);
    // Opens in VIEW mode — click Editar to enter EDIT (Delete only in EDIT)
    await waitFor(() => expect(screen.getByText("Editar")).toBeInTheDocument());
    await user.click(screen.getByText("Editar"));
    await waitFor(() =>
      expect(screen.getByDisplayValue("GitHub")).toBeInTheDocument(),
    );
    await user.click(screen.getByText("Eliminar"));
    // Confirm dialog appears.
    await waitFor(() =>
      expect(screen.getByText("¿Eliminar este item? Esta acción no se puede deshacer.")).toBeInTheDocument(),
    );
    // Two "Eliminar" buttons exist (toolbar + dialog); click the dialog one
    // by scoping to the dialog role.
    const dialog = screen.getByRole("dialog");
    const confirmBtn = Array.from(dialog.querySelectorAll("button")).find(
      (b) => b.textContent === "Eliminar",
    )!;
    await user.click(confirmBtn);
    await waitFor(() => expect(deleteItem).toHaveBeenCalledWith("abc"));
    expect(useViewStore.getState().current).toBe("List");
  });

  it("allows changing the category for a new item before first save", async () => {
    resetStores({ category: "login" });
    const user = userEvent.setup();
    render(<Editor />);
    await waitFor(() => expect(screen.getByLabelText("URL")).toBeInTheDocument());
    // Switch to Card — login-only fields disappear, card fields appear.
    await user.click(screen.getByText("Tarjeta"));
    await waitFor(() => expect(screen.getByLabelText("Titular")).toBeInTheDocument());
    expect(screen.queryByLabelText("URL")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Número")).toBeInTheDocument();
  });

  it("hides the category tabs for an existing item (per 2.3)", async () => {
    resetStores({ id: "abc" });
    vi.mocked(getItem).mockResolvedValue(LOGIN_DETAIL);
    render(<Editor />);
    await waitFor(() =>
      expect(screen.getByText("GitHub")).toBeInTheDocument(),
    );
    expect(screen.queryByTestId("editor-category-tabs")).not.toBeInTheDocument();
  });

  it("renders Editar then Guardar then read-only on save", async () => {
    resetStores({ id: "note-1" });
    vi.mocked(getItem).mockResolvedValue(NOTE_DETAIL);
    vi.mocked(updateItem).mockResolvedValue(undefined);
    const user = userEvent.setup();

    render(<Editor />);

    await waitFor(() =>
      expect(screen.getByLabelText("Note read-only view")).toBeInTheDocument(),
    );
    expect(screen.getByText("Editar")).toBeInTheDocument();
    expect(screen.queryByText("Guardar")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Contenido")).not.toBeInTheDocument();

    await user.click(screen.getByText("Editar"));
    await waitFor(() => expect(screen.getByText("Guardar")).toBeInTheDocument());
    const content = screen.getByLabelText("Contenido");
    await user.clear(content);
    await user.type(content, "# runbook{enter}npm test");

    await user.click(screen.getByText("Guardar"));

    await waitFor(() =>
      expect(updateItem).toHaveBeenCalledWith(
        "note-1",
        expect.objectContaining({ content: "# runbook\nnpm test" }),
      ),
    );
    await waitFor(() =>
      expect(screen.getByLabelText("Note read-only view")).toBeInTheDocument(),
    );
    expect(screen.getByText("# runbook")).toBeInTheDocument();
    expect(screen.getByText("npm test")).toBeInTheDocument();
    expect(screen.getByText("Editar")).toBeInTheDocument();
    expect(screen.queryByText("Guardar")).not.toBeInTheDocument();
    expect(useViewStore.getState().current).toBe("Editor");
  });

  // --- I.7 — REDFooterAnchor: Editor footer buttons remain text NeonButtons ---

  it("footer Cancel/Editar remain text NeonButtons in VIEW mode", async () => {
    resetStores({ id: "abc" });
    vi.mocked(getItem).mockResolvedValue(LOGIN_DETAIL);
    render(<Editor />);
    await waitFor(() => expect(screen.getByText("Editar")).toBeInTheDocument());

    // In VIEW mode the Cancel button says "Volver" (text NeonButton, no SVG icon)
    const cancelBtn = screen.getByText("Volver").closest("button");
    expect(cancelBtn).toBeInTheDocument();
    expect(cancelBtn!.querySelector("svg")).toBeNull();

    // Editar button is a text NeonButton (no SVG icon)
    const editBtn = screen.getByText("Editar").closest("button");
    expect(editBtn).toBeInTheDocument();
    expect(editBtn!.querySelector("svg")).toBeNull();
  });

  it("footer Cancel/Guardar/Delete remain text NeonButtons in EDIT mode", async () => {
    resetStores({ id: "abc" });
    vi.mocked(getItem).mockResolvedValue(LOGIN_DETAIL);
    const user = userEvent.setup();
    render(<Editor />);
    await waitFor(() => expect(screen.getByText("Editar")).toBeInTheDocument());

    // Enter EDIT mode
    await user.click(screen.getByText("Editar"));
    await waitFor(() => expect(screen.getByText("Guardar")).toBeInTheDocument());

    // Cancel button is text (no SVG)
    const cancelBtn = screen.getByText("Cancelar").closest("button");
    expect(cancelBtn!.querySelector("svg")).toBeNull();

    // Guardar button is text (no SVG)
    const saveBtn = screen.getByText("Guardar").closest("button");
    expect(saveBtn!.querySelector("svg")).toBeNull();

    // Eliminar button is text (no SVG)
    const deleteBtn = screen.getByText("Eliminar").closest("button");
    expect(deleteBtn!.querySelector("svg")).toBeNull();
  });

  // --- Compact note read mode padding/whitespace ---

  describe("note read mode compact layout", () => {
    it("applies tight panel padding and wrapper gap for note read mode", async () => {
      resetStores({ id: "note-1" });
      vi.mocked(getItem).mockResolvedValue(NOTE_DETAIL);
      render(<Editor />);
      await waitFor(() =>
        expect(screen.getByLabelText("Note read-only view")).toBeInTheDocument(),
      );

      const panel = screen.getByTestId("editor-panel");
      expect(panel.className).toContain("p-4");
      expect(panel.className).not.toContain("p-6");

      // The NoteViewer wrapper has tight gap of 2 (down from the previous 4).
      const wrapper = screen.getByLabelText("Note read-only view").parentElement;
      expect(wrapper).not.toBeNull();
      expect(wrapper!.className).toContain("gap-2");
    });

    it("does NOT apply tight padding when in EDIT mode for a new note", async () => {
      resetStores({ category: "note" });
      render(<Editor />);
      await waitFor(() =>
        expect(screen.getByLabelText("Contenido")).toBeInTheDocument(),
      );

      const panel = screen.getByTestId("editor-panel");
      expect(panel.className).toContain("p-6");
      expect(panel.className).not.toContain("p-4");
    });

    it("does NOT apply tight padding when VIEW mode is a non-note category", async () => {
      resetStores({ id: "abc" });
      vi.mocked(getItem).mockResolvedValue(LOGIN_DETAIL);
      render(<Editor />);
      await waitFor(() => expect(screen.getByText("Editar")).toBeInTheDocument());

      const panel = screen.getByTestId("editor-panel");
      expect(panel.className).toContain("p-6");
      expect(panel.className).not.toContain("p-4");
    });
  });

  // --- ScrollToTopButton removal ---

  it("does not render a 'Volver arriba' scroll button in note read mode", async () => {
    resetStores({ id: "note-1" });
    vi.mocked(getItem).mockResolvedValue(NOTE_DETAIL);
    render(<Editor />);
    await waitFor(() =>
      expect(screen.getByLabelText("Note read-only view")).toBeInTheDocument(),
    );
    expect(screen.queryByLabelText("Volver arriba")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Volver arriba" })).not.toBeInTheDocument();
  });
});
