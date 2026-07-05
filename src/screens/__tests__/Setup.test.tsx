import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

// Mock the Tauri wrappers so Setup never hits real IPC. The Setup screen
// imports useSessionStore which imports these wrappers.
vi.mock("../../lib/tauri", () => ({
  setupVault: vi.fn(),
  unlockVault: vi.fn(),
  lockVault: vi.fn(),
  sessionStatus: vi.fn(),
  setSessionConfig: vi.fn(),
  onVaultLocked: vi.fn(),
  onVaultIdling: vi.fn(),
  onVaultClipboardCleared: vi.fn(),
  parseRateLimitDelay: vi.fn(),
  VAULT_EVENTS: { locked: "vault://locked", idling: "vault://idling", clipboardCleared: "vault://clipboard-cleared" },
}));

import { setupVault } from "../../lib/tauri";
import { useSessionStore } from "../../store/session";
import { useViewStore } from "../../store/view";
import { Setup } from "../Setup";

function resetStores() {
  useSessionStore.setState({
    phase: "setup-needed",
    config: { timeout_secs: 300, clipboard_clear_secs: 20, idle_lock_enabled: true },
    loading: false,
    error: null,
  });
  useViewStore.setState({ current: "Setup" });
}

/** Drive the password step by typing into both fields and clicking Continuar. */
function fillPasswordStep(pw: string, confirm: string) {
  fireEvent.change(screen.getByPlaceholderText("Mínimo 12 caracteres"), {
    target: { value: pw },
  });
  fireEvent.change(
    screen.getByPlaceholderText("Repite la contraseña maestra"),
    { target: { value: confirm } },
  );
  fireEvent.click(screen.getByText("Continuar"));
}

describe("Setup screen", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetStores();
  });

  it("rejects a too-short master password without calling setup_vault", async () => {
    render(<Setup />);
    fillPasswordStep("short", "short");
    await waitFor(() => {
      expect(
        screen.getByText("La contraseña debe tener al menos 12 caracteres."),
      ).toBeInTheDocument();
    });
    expect(setupVault).not.toHaveBeenCalled();
  });

  it("rejects a mismatched confirmation without calling setup_vault", async () => {
    render(<Setup />);
    fillPasswordStep("twelve-char-pw1", "twelve-char-pw2");
    await waitFor(() => {
      expect(screen.getByText("Las contraseñas no coinciden.")).toBeInTheDocument();
    });
    expect(setupVault).not.toHaveBeenCalled();
  });

  it("creates the vault and navigates to List on valid input", async () => {
    vi.mocked(setupVault).mockResolvedValueOnce({
      db_path: "/tmp/active.db",
    });
    render(<Setup />);
    fillPasswordStep("super-valid-pw-12", "super-valid-pw-12");
    await waitFor(() => {
      expect(setupVault).toHaveBeenCalledWith("super-valid-pw-12");
      expect(useViewStore.getState().current).toBe("List");
    });
  });

  it("setup_vault_no_mnemonic_displayed", async () => {
    vi.mocked(setupVault).mockResolvedValueOnce({
      db_path: "/tmp/active.db",
    });

    render(<Setup />);
    fillPasswordStep("super-valid-pw-12", "super-valid-pw-12");

    await waitFor(() => {
      expect(setupVault).toHaveBeenCalledWith("super-valid-pw-12");
      expect(useViewStore.getState().current).toBe("List");
    });

    expect(screen.queryByText(/frase de recuperación/i)).not.toBeInTheDocument();
    expect(screen.queryByTestId("mnemonic-words")).not.toBeInTheDocument();
  });
});
