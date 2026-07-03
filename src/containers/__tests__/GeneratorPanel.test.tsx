import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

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

import { generatePassword } from "../../lib/tauri";
import { GeneratorPanel } from "../GeneratorPanel";

const SAMPLE_PW = "aB3!xxxxxxxxxxxxxxx"; // 20 chars

describe("GeneratorPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("applies the spec defaults (length 20, all four classes on)", () => {
    vi.mocked(generatePassword).mockResolvedValue(SAMPLE_PW);
    render(<GeneratorPanel onUse={vi.fn()} />);
    // Length label shows 20; all four toggles are checked.
    expect(screen.getByText(/Longitud: 20/)).toBeInTheDocument();
    expect(screen.getByLabelText("Minúsculas")).toBeChecked();
    expect(screen.getByLabelText("Mayúsculas")).toBeChecked();
    expect(screen.getByLabelText("Números")).toBeChecked();
    expect(screen.getByLabelText("Símbolos")).toBeChecked();
  });

  it("disables Generar when all four toggles are off", async () => {
    vi.mocked(generatePassword).mockResolvedValue(SAMPLE_PW);
    const user = userEvent.setup();
    render(<GeneratorPanel onUse={vi.fn()} />);
    const gen = screen.getByText("Generar");
    expect(gen).toBeEnabled();
    await user.click(screen.getByLabelText("Minúsculas"));
    await user.click(screen.getByLabelText("Mayúsculas"));
    await user.click(screen.getByLabelText("Números"));
    await user.click(screen.getByLabelText("Símbolos"));
    expect(gen).toBeDisabled();
  });

  it("calls generate_password with the default options on Generar", async () => {
    vi.mocked(generatePassword).mockResolvedValue(SAMPLE_PW);
    const user = userEvent.setup();
    render(<GeneratorPanel onUse={vi.fn()} />);
    await user.click(screen.getByText("Generar"));
    await waitFor(() =>
      expect(generatePassword).toHaveBeenCalledWith({
        length: 20,
        lower: true,
        upper: true,
        digits: true,
        symbols: true,
      }),
    );
  });

  it("fills the bound field via onUse when Usar is clicked", async () => {
    vi.mocked(generatePassword).mockResolvedValue(SAMPLE_PW);
    const onUse = vi.fn();
    const user = userEvent.setup();
    render(<GeneratorPanel onUse={onUse} />);
    await user.click(screen.getByText("Generar"));
    await waitFor(() =>
      expect(screen.getByText(SAMPLE_PW)).toBeInTheDocument(),
    );
    await user.click(screen.getByText("Usar"));
    expect(onUse).toHaveBeenCalledWith(SAMPLE_PW);
  });

  it("passes the no-symbols option when symbols is toggled off", async () => {
    vi.mocked(generatePassword).mockResolvedValue("noSymbols1234567890");
    const user = userEvent.setup();
    render(<GeneratorPanel onUse={vi.fn()} />);
    await user.click(screen.getByLabelText("Símbolos"));
    await user.click(screen.getByText("Generar"));
    await waitFor(() =>
      expect(generatePassword).toHaveBeenCalledWith(
        expect.objectContaining({ symbols: false }),
      ),
    );
  });

  it("passes the 32-char option when length is set to 32", async () => {
    vi.mocked(generatePassword).mockResolvedValue("x".repeat(32));
    const user = userEvent.setup();
    render(<GeneratorPanel onUse={vi.fn()} />);
    // Range sliders don't respond to typing or user-event.clear; set the
    // value via a native input event then click Generar.
    const slider = screen.getByLabelText(/Longitud/) as HTMLInputElement;
    setRangeValue(slider, "32");
    expect(screen.getByText(/Longitud: 32/)).toBeInTheDocument();
    await user.click(screen.getByText("Generar"));
    await waitFor(() =>
      expect(generatePassword).toHaveBeenCalledWith(
        expect.objectContaining({ length: 32 }),
      ),
    );
  });
});

/**
 * Set a range input's value and fire React's onChange in an act-safe way.
 * React overrides the input `value` setter, so we go through the native
 * prototype setter before dispatching the event. `fireEvent.change` (from
 * RTL) wraps the dispatch in act(...) so no state-update warning leaks.
 */
function setRangeValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set;
  setter?.call(input, value);
  fireEvent.change(input);
}
