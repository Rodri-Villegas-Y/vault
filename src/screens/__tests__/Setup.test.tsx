import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

// Mock the Tauri wrappers so Setup never hits real IPC. The Setup screen
// imports useSessionStore which imports these wrappers.
vi.mock("../../lib/tauri", () => ({
  setupVault: vi.fn(),
  unlockVault: vi.fn(),
  recoverWithMnemonic: vi.fn(),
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

const MNEMONIC = Array.from(
  { length: 24 },
  (_, i) => `word${i + 1}`,
);

function resetStores() {
  useSessionStore.setState({
    phase: "setup-needed",
    config: { timeout_secs: 300, clipboard_clear_secs: 20, idle_lock_enabled: true },
    loading: false,
    error: null,
    mnemonic: null,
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

  it("creates the vault and advances to the mnemonic step on valid input", async () => {
    vi.mocked(setupVault).mockResolvedValueOnce({
      db_path: "/tmp/active.db",
      mnemonic: MNEMONIC,
    });
    render(<Setup />);
    fillPasswordStep("super-valid-pw-12", "super-valid-pw-12");
    await waitFor(() => {
      expect(setupVault).toHaveBeenCalledWith("super-valid-pw-12");
    });
    // Mnemonic words render in step 2.
    await waitFor(() => {
      expect(screen.getByText("word1")).toBeInTheDocument();
      expect(screen.getByText("word24")).toBeInTheDocument();
    });
    expect(useSessionStore.getState().mnemonic).toEqual(MNEMONIC);
  });

  it("requires the acknowledgement checkbox before enabling the next step", async () => {
    vi.mocked(setupVault).mockResolvedValueOnce({
      db_path: "/tmp/active.db",
      mnemonic: MNEMONIC,
    });
    render(<Setup />);
    fillPasswordStep("super-valid-pw-12", "super-valid-pw-12");
    await waitFor(() =>
      expect(screen.getByText("word1")).toBeInTheDocument(),
    );
    const ackButton = screen.getByText("He guardado la frase");
    expect(ackButton).toBeDisabled();
    fireEvent.click(screen.getByText(/Entiendo que si pierdo la frase/));
    expect(ackButton).not.toBeDisabled();
  });

  it("re-displays the phrase on a failed mnemonic confirmation retry", async () => {
    vi.mocked(setupVault).mockResolvedValueOnce({
      db_path: "/tmp/active.db",
      mnemonic: MNEMONIC,
    });
    render(<Setup />);
    fillPasswordStep("super-valid-pw-12", "super-valid-pw-12");
    await waitFor(() => expect(screen.getByText("word1")).toBeInTheDocument());
    // Acknowledge + go to confirmation step.
    fireEvent.click(screen.getByText(/Entiendo que si pierdo la frase/));
    fireEvent.click(screen.getByText("He guardado la frase"));
    await waitFor(() =>
      expect(screen.getByPlaceholderText("palabra1 palabra2 … palabra24")).toBeInTheDocument(),
    );

    // Enter the WRONG confirmation.
    fireEvent.change(
      screen.getByPlaceholderText("palabra1 palabra2 … palabra24"),
      { target: { value: "wrong wrong wrong" } },
    );
    fireEvent.click(screen.getByText("Crear bóveda"));

    await waitFor(() => {
      expect(
        screen.getByText("La verificación no coincide. Revísala e inténtalo de nuevo."),
      ).toBeInTheDocument();
    });
    // The phrase is re-displayed for another attempt.
    expect(screen.getAllByText("word1").length).toBeGreaterThan(0);
    expect(useViewStore.getState().current).toBe("Setup");
  });

  it("completes setup and navigates to List on a correct mnemonic confirmation", async () => {
    vi.mocked(setupVault).mockResolvedValueOnce({
      db_path: "/tmp/active.db",
      mnemonic: MNEMONIC,
    });
    render(<Setup />);
    fillPasswordStep("super-valid-pw-12", "super-valid-pw-12");
    await waitFor(() => expect(screen.getByText("word1")).toBeInTheDocument());
    fireEvent.click(screen.getByText(/Entiendo que si pierdo la frase/));
    fireEvent.click(screen.getByText("He guardado la frase"));
    await waitFor(() =>
      expect(screen.getByPlaceholderText("palabra1 palabra2 … palabra24")).toBeInTheDocument(),
    );

    // Re-enter the FULL correct mnemonic (space-separated).
    fireEvent.change(
      screen.getByPlaceholderText("palabra1 palabra2 … palabra24"),
      { target: { value: MNEMONIC.join(" ") } },
    );
    fireEvent.click(screen.getByText("Crear bóveda"));

    await waitFor(() => {
      expect(useViewStore.getState().current).toBe("List");
    });
    // Mnemonic is zeroized from frontend state after success.
    expect(useSessionStore.getState().mnemonic).toBeNull();
  });
});
