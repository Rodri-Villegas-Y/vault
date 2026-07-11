import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";

import type { GlobalShortcutPayload, SessionStatus } from "../types";

const mocks = vi.hoisted(() => ({
  globalShortcutHandler: null as ((payload: GlobalShortcutPayload) => void) | null,
  authorizeExtensionDomain: vi.fn(),
  focusMainWindow: vi.fn(),
  sessionStatus: vi.fn<() => Promise<SessionStatus>>(),
}));

vi.mock("../lib/tauri", () => ({
  setupVault: vi.fn(),
  unlockVault: vi.fn(),
  unlockQuick: vi.fn(),
  lockVault: vi.fn(),
  sessionStatus: mocks.sessionStatus,
  setSessionConfig: vi.fn(),
  listItems: vi.fn().mockResolvedValue([]),
  searchItems: vi.fn().mockResolvedValue([]),
  getItem: vi.fn().mockRejectedValue("not loaded"),
  createItem: vi.fn(),
  updateItem: vi.fn(),
  deleteItem: vi.fn(),
  setFavorite: vi.fn(),
  generatePassword: vi.fn(),
  copyField: vi.fn(),
  exportVault: vi.fn(),
  importVault: vi.fn(),
  switchToBackup: vi.fn(),
  listBackups: vi.fn().mockResolvedValue([]),
  focusMainWindow: mocks.focusMainWindow,
  onVaultLocked: vi.fn().mockResolvedValue(vi.fn()),
  onVaultIdling: vi.fn().mockResolvedValue(vi.fn()),
  onVaultClipboardCleared: vi.fn().mockResolvedValue(vi.fn()),
  onVaultGlobalShortcut: vi.fn((cb: (payload: GlobalShortcutPayload) => void) => {
    mocks.globalShortcutHandler = cb;
    return Promise.resolve(vi.fn());
  }),
  parseRateLimitDelay: vi.fn((error: unknown) => {
    if (typeof error !== "string") return null;
    const m = error.match(/retry after\s+(\d+)\s+ms/i);
    return m ? Number(m[1]) : null;
  }),
  setQuickPin: vi.fn(),
  clearQuickPin: vi.fn(),
  setNoteShortcut: vi.fn(),
  listNoteShortcuts: vi.fn().mockResolvedValue([]),
  clearNoteShortcut: vi.fn(),
  searchLoginsByHostname: vi.fn().mockResolvedValue([]),
  getLoginFields: vi.fn().mockResolvedValue({ fields: {} }),
  onExternalAuthRequest: vi.fn().mockResolvedValue(vi.fn()),
  onExternalAuthorized: vi.fn().mockResolvedValue(vi.fn()),
  authorizeExtensionDomain: mocks.authorizeExtensionDomain,
  VAULT_EVENTS: {
    locked: "vault://locked",
    idling: "vault://idling",
    clipboardCleared: "vault://clipboard-cleared",
    globalShortcut: "vault://global-shortcut",
    externalAuthRequest: "vault://external-auth-request",
    externalAuthorized: "vault://external-authorized",
  },
}));

import App from "../App";
import { useSessionStore } from "../store/session";
import { useViewStore } from "../store/view";

function status(lock_kind: SessionStatus["lock_kind"]): SessionStatus {
  return {
    locked: lock_kind !== "Unlocked",
    lock_kind,
    setup: true,
    quick_pin_configured: lock_kind !== "FullyLocked",
    timeout_secs: 300,
    clipboard_clear_secs: 20,
    idle_lock_enabled: true,
  };
}

describe("App global shortcut handoff", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.globalShortcutHandler = null;
    useSessionStore.setState({
      phase: "unknown",
      lockKind: "FullyLocked",
      quickPinConfigured: false,
      loading: false,
      error: null,
      idleWarning: null,
      shortcutUnlockMode: null,
      pendingShortcutNoteId: null,
      authRequest: null,
      authLoading: false,
      authError: null,
    });
    useViewStore.setState({ current: "Setup", editorContext: null });
  });

  it("routes vault global shortcut events through status, focus, pending route, and navigation", async () => {
    mocks.sessionStatus
      .mockResolvedValueOnce(status("FullyLocked"))
      .mockResolvedValueOnce(status("IdleLocked"));

    render(<App />);

    await waitFor(() => expect(mocks.globalShortcutHandler).toBeTruthy());
    mocks.globalShortcutHandler?.({ note_id: "note-idle" });

    await waitFor(() => expect(mocks.focusMainWindow).toHaveBeenCalledTimes(1));
    expect(mocks.sessionStatus).toHaveBeenCalledTimes(2);
    expect(useSessionStore.getState().shortcutUnlockMode).toBe("quick");
    expect(useSessionStore.getState().pendingShortcutNoteId).toBe("note-idle");
    expect(useViewStore.getState().current).toBe("Unlock");
  });

  it("shortcut while unlocked does NOT store pending note so normal unlock does NOT navigate to old note", async () => {
    // After an unlocked shortcut (direct Editor navigation), a subsequent
    // lock+unlock cycle must NOT navigate to the old note.
    mocks.sessionStatus
      .mockResolvedValueOnce(status("Unlocked"))            // checkStatus
      .mockResolvedValueOnce(status("Unlocked"));          // shortcut handler

    render(<App />);

    await waitFor(() => expect(mocks.globalShortcutHandler).toBeTruthy());
    mocks.globalShortcutHandler?.({ note_id: "note-unlocked" });

    await waitFor(() => {
      // Pending shortcut route must NOT be stored when session is unlocked.
      expect(useSessionStore.getState().pendingShortcutNoteId).toBeNull();
      expect(useSessionStore.getState().shortcutUnlockMode).toBeNull();
    });
    // The editor should be showing the note directly.
    expect(useViewStore.getState().current).toBe("Editor");
  });

  it("renders extension auth in master-password mode when no quick PIN is configured", async () => {
    mocks.sessionStatus.mockResolvedValueOnce({
      locked: false,
      lock_kind: "Unlocked",
      setup: true,
      quick_pin_configured: false,
      timeout_secs: 300,
      clipboard_clear_secs: 20,
      idle_lock_enabled: true,
    });

    useSessionStore.setState({
      phase: "unlocked",
      lockKind: "Unlocked",
      quickPinConfigured: false,
      authRequest: { hostname: "github.com", item_title: "GitHub Personal" },
    });

    render(<App />);

    expect(await screen.findByText("Contraseña maestra")).toBeInTheDocument();
    expect(screen.queryByText("PIN rápido")).not.toBeInTheDocument();
  });

  it("renders extension auth in quick-pin mode when a quick PIN is configured", async () => {
    mocks.sessionStatus.mockResolvedValueOnce(status("Unlocked"));

    useSessionStore.setState({
      phase: "unlocked",
      lockKind: "Unlocked",
      quickPinConfigured: true,
      authRequest: { hostname: "github.com", item_title: "GitHub Personal" },
    });

    render(<App />);

    expect(await screen.findByText("PIN rápido")).toBeInTheDocument();
  });

  it("shows a rate-limited auth error instead of a generic wrong-master message", async () => {
    mocks.sessionStatus.mockResolvedValueOnce({
      locked: false,
      lock_kind: "Unlocked",
      setup: true,
      quick_pin_configured: false,
      timeout_secs: 300,
      clipboard_clear_secs: 20,
      idle_lock_enabled: true,
    });
    mocks.authorizeExtensionDomain.mockRejectedValueOnce(
      "unlock failed; rate-limited, retry after 1500 ms",
    );

    useSessionStore.setState({
      phase: "unlocked",
      lockKind: "Unlocked",
      quickPinConfigured: false,
      authRequest: { hostname: "github.com", item_title: "GitHub Personal" },
    });

    render(<App />);

    fireEvent.change(await screen.findByTestId("ext-auth-pin-input"), {
      target: { value: "master-password" },
    });
    fireEvent.click(screen.getByTestId("ext-auth-authorize"));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent(/1\.5 s/);
    });
  });
});
