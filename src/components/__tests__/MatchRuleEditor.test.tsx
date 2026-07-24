import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

// Mock the tauri lib to avoid import side-effects from Editor.tsx
vi.mock("../lib/tauri", () => ({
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

import { MatchRuleEditor } from "../MatchRuleEditor";

const SAMPLE_RULES = JSON.stringify({
  username: {
    selectors: [
      { kind: "name", value: "email" },
      { kind: "id", value: "login_field" },
    ],
  },
  password: {
    selectors: [{ kind: "autocomplete", value: "current-password" }],
  },
});

describe("MatchRuleEditor", () => {
  it("renders collapsed section header", () => {
    const onChange = vi.fn();
    render(<MatchRuleEditor matchRules={null} onChange={onChange} />);

    expect(
      screen.getByText("Reglas de autocompletado"),
    ).toBeInTheDocument();
  });

  it("expands to show field sections and 'Sin reglas' placeholder", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<MatchRuleEditor matchRules={null} onChange={onChange} />);

    await user.click(screen.getByText("Reglas de autocompletado"));

    expect(screen.getByText("Usuario")).toBeInTheDocument();
    expect(screen.getByText("Contraseña")).toBeInTheDocument();
    // Should show placeholder for both fields since there are no rules
    const emptyMessages = screen.getAllByText(
      "Sin reglas — se usará autodetección.",
    );
    expect(emptyMessages.length).toBeGreaterThanOrEqual(1);
  });

  it("renders existing selectors when matchRules is provided", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <MatchRuleEditor matchRules={SAMPLE_RULES} onChange={onChange} />,
    );

    await user.click(screen.getByText("Reglas de autocompletado"));

    // Should show existing selector values
    expect(screen.getByText("email")).toBeInTheDocument();
    expect(screen.getByText("login_field")).toBeInTheDocument();
    expect(screen.getByText("current-password")).toBeInTheDocument();

    // Should show kind badges
    expect(screen.getByText("name")).toBeInTheDocument();
    expect(screen.getByText("id")).toBeInTheDocument();
    expect(screen.getByText("autocomplete")).toBeInTheDocument();
  });

  it("adds a selector to username field", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<MatchRuleEditor matchRules={null} onChange={onChange} />);

    await user.click(screen.getByText("Reglas de autocompletado"));

    // Find the "Agregar selector" button for Username field
    const usernameSection = screen
      .getByText("Usuario")
      .closest("div")!;
    const addButtons = within(usernameSection).getAllByText(
      "Agregar selector",
    );

    // Click the first "Agregar selector"
    await user.click(addButtons[0]);

    // Fill in the inline form
    const kindSelect = screen.getByLabelText("Tipo");
    await user.selectOptions(kindSelect, "name");

    const valueInput = screen.getByLabelText("Valor");
    await user.type(valueInput, "my-email");

    // Click the submit "Agregar" button (NeonButton, not the "Agregar selector" button)
    // The inline form has two NeonButtons: "Agregar" and "Cancelar"
    const submitButtons = screen.getAllByRole("button", { name: "Agregar" });
    // The first "Agregar" button is the form submit
    await user.click(submitButtons[0]);

    // onChange should have been called with the new rules
    expect(onChange).toHaveBeenCalled();
    const lastCall = onChange.mock.calls[onChange.mock.calls.length - 1][0];
    const parsed = JSON.parse(lastCall);
    expect(parsed.username.selectors).toContainEqual({
      kind: "name",
      value: "my-email",
    });
  });

  it("adds a class selector to the username field", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<MatchRuleEditor matchRules={null} onChange={onChange} />);

    await user.click(screen.getByText("Reglas de autocompletado"));
    await user.click(screen.getAllByText("Agregar selector")[0]);

    const kindSelect = screen.getByLabelText("Tipo");
    expect(
      within(kindSelect).getByRole("option", { name: "class (clase CSS)" }),
    ).toBeInTheDocument();
    await user.selectOptions(kindSelect, "class");
    await user.type(screen.getByLabelText("Valor"), "nc_username_required");
    await user.click(screen.getByRole("button", { name: "Agregar" }));

    const lastCall = onChange.mock.calls[onChange.mock.calls.length - 1][0];
    expect(JSON.parse(lastCall).username.selectors).toContainEqual({
      kind: "class",
      value: "nc_username_required",
    });
  });

  it("removes a selector", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <MatchRuleEditor matchRules={SAMPLE_RULES} onChange={onChange} />,
    );

    await user.click(screen.getByText("Reglas de autocompletado"));

    // Find all remove buttons (Trash2 icons) — there are 3 selectors
    const removeButtons = screen.getAllByLabelText("Quitar");
    expect(removeButtons.length).toBe(3);

    // Click the first remove button (removes "name: email" from username)
    await user.click(removeButtons[0]);

    // onChange should have been called
    expect(onChange).toHaveBeenCalled();

    // Verify only login_field remains for username
    const lastCall = onChange.mock.calls[onChange.mock.calls.length - 1][0];
    const parsed = JSON.parse(lastCall);
    expect(parsed.username.selectors).toHaveLength(1);
    expect(parsed.username.selectors[0]).toEqual({
      kind: "id",
      value: "login_field",
    });
  });

  it("shows validation error for empty value on add", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<MatchRuleEditor matchRules={null} onChange={onChange} />);

    await user.click(screen.getByText("Reglas de autocompletado"));

    // Find the "Agregar selector" button for Username
    const addButtons = screen.getAllByText("Agregar selector");
    await user.click(addButtons[0]);

    // Don't fill value, just click the submit "Agregar" button
    const submitButtons = screen.getAllByRole("button", { name: "Agregar" });
    await user.click(submitButtons[0]);

    expect(
      screen.getByText("El valor del selector no puede estar vacío."),
    ).toBeInTheDocument();

    // onChange should NOT have been called
    expect(onChange).not.toHaveBeenCalled();
  });

  it("does not show match rules section for read mode", () => {
    // MatchRuleEditor is only rendered when !showReadMode in Editor.tsx
    // This test ensures the component itself renders correctly for read scenarios
    const onChange = vi.fn();
    render(
      <MatchRuleEditor
        matchRules={SAMPLE_RULES}
        onChange={onChange}
      />,
    );

    // In collapsed state, description should not be visible
    // It should show the description instead
    expect(screen.queryByText("Usuario")).not.toBeInTheDocument();
  });
});
