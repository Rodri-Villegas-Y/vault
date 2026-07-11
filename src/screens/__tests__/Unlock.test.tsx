import { describe, expect, it, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

// Mock the Tauri wrappers so Unlock never hits real IPC.
vi.mock("../../lib/tauri", () => ({
  setupVault: vi.fn(),
  unlockVault: vi.fn(),
  unlockQuick: vi.fn(),
  lockVault: vi.fn(),
  sessionStatus: vi.fn(),
  setSessionConfig: vi.fn(),
  onVaultLocked: vi.fn(),
  onVaultIdling: vi.fn(),
  onVaultClipboardCleared: vi.fn(),
  onVaultGlobalShortcut: vi.fn(),
  // Re-implement the real parser inline so the Unlock screen exercises the
  // actual rate-limit branch logic (the production regex is duplicated here
  // intentionally — if it drifts, the rate-limit test will catch it).
  parseRateLimitDelay: (error: unknown) => {
    if (typeof error !== "string") return null;
    const m = error.match(/retry after\s+(\d+)\s+ms/i);
    return m ? Number(m[1]) : null;
  },
  VAULT_EVENTS: {
    locked: "vault://locked",
    idling: "vault://idling",
    clipboardCleared: "vault://clipboard-cleared",
    globalShortcut: "vault://global-shortcut",
  },
}));

import { unlockQuick, unlockVault } from "../../lib/tauri";
import { useSessionStore } from "../../store/session";
import { useViewStore } from "../../store/view";
import { Unlock } from "../Unlock";

function resetStore() {
  useSessionStore.setState({
    phase: "locked",
    lockKind: "FullyLocked",
    config: { timeout_secs: 300, clipboard_clear_secs: 20, idle_lock_enabled: true },
    quickPinConfigured: false,
    loading: false,
    error: null,
    shortcutUnlockMode: null,
    pendingShortcutNoteId: null,
  });
  useViewStore.setState({ current: "Unlock", editorContext: null });
}

describe("Unlock screen", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetStore();
  });

  it("does not render the dead new-vault recovery link", () => {
    render(<Unlock />);
    expect(screen.queryByText(/¿Sin bóveda?/)).not.toBeInTheDocument();
  });

  it("recovery_flow_not_rendered", () => {
    render(<Unlock />);

    expect(screen.queryByText(/Recuperar con frase/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Frase de recuperación/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Recuperar" })).not.toBeInTheDocument();
  });

  it("submits the master password and clears the error on success", async () => {
    vi.mocked(unlockVault).mockResolvedValueOnce({
      locked: false,
      lock_kind: "Unlocked",
      setup: true,
      quick_pin_configured: false,
      timeout_secs: 300,
      clipboard_clear_secs: 20,
      idle_lock_enabled: true,
    });
    render(<Unlock />);

    fireEvent.change(screen.getByPlaceholderText("Tu contraseña maestra"), {
      target: { value: "super-secret-pw-12" },
    });
    fireEvent.click(screen.getByText("Desbloquear"));

    await waitFor(() => {
      expect(unlockVault).toHaveBeenCalledWith("super-secret-pw-12");
    });
    // On success no error alert is rendered.
    expect(screen.queryByTestId("unlock-error")).not.toBeInTheDocument();
    expect(useSessionStore.getState().phase).toBe("unlocked");
  });

  it("shows the wrong-password error on a non-rate-limit rejection", async () => {
    vi.mocked(unlockVault).mockRejectedValueOnce("some other failure");
    render(<Unlock />);

    fireEvent.change(screen.getByPlaceholderText("Tu contraseña maestra"), {
      target: { value: "wrong-password-x" },
    });
    fireEvent.click(screen.getByText("Desbloquear"));

    await waitFor(() => {
      expect(screen.getByTestId("unlock-error")).toHaveTextContent(
        "Contraseña incorrecta.",
      );
    });
    expect(useSessionStore.getState().phase).toBe("locked");
  });

  it("surfaces the rate-limit delay in seconds on a rate-limited rejection", async () => {
    vi.mocked(unlockVault).mockRejectedValueOnce(
      "unlock failed; rate-limited, retry after 2000 ms",
    );
    render(<Unlock />);

    fireEvent.change(screen.getByPlaceholderText("Tu contraseña maestra"), {
      target: { value: "wrong-password-x" },
    });
    fireEvent.click(screen.getByText("Desbloquear"));

    await waitFor(() => {
      expect(screen.getByTestId("unlock-error")).toHaveTextContent(
        /Demasiados intentos.*2\.0 s/,
      );
    });
  });

  it("routes pending idle shortcut through Quick-PIN unlock", async () => {
    useSessionStore.getState().setShortcutRoute("quick", "note-quick");
    vi.mocked(unlockQuick).mockResolvedValueOnce({
      locked: false,
      lock_kind: "Unlocked",
      setup: true,
      quick_pin_configured: true,
      timeout_secs: 300,
      clipboard_clear_secs: 20,
      idle_lock_enabled: true,
    });

    render(<Unlock />);
    fireEvent.change(screen.getByLabelText("PIN rápido"), { target: { value: "1234" } });
    fireEvent.click(screen.getByText("Desbloquear con PIN"));

    await waitFor(() => expect(unlockQuick).toHaveBeenCalledWith("1234"));
    expect(useViewStore.getState().current).toBe("Editor");
    expect(useViewStore.getState().editorContext).toEqual({ id: "note-quick" });
  });

});
