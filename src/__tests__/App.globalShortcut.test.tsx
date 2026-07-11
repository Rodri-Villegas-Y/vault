import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, waitFor } from "@testing-library/react";

import type { GlobalShortcutPayload, SessionStatus } from "../types";

const mocks = vi.hoisted(() => ({
  globalShortcutHandler: null as ((payload: GlobalShortcutPayload) => void) | null,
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
  parseRateLimitDelay: vi.fn(() => null),
  setQuickPin: vi.fn(),
  clearQuickPin: vi.fn(),
  setNoteShortcut: vi.fn(),
  listNoteShortcuts: vi.fn().mockResolvedValue([]),
  clearNoteShortcut: vi.fn(),
  searchLoginsByHostname: vi.fn().mockResolvedValue([]),
  getLoginFields: vi.fn().mockResolvedValue({ fields: {} }),
  onExternalAuthRequest: vi.fn().mockResolvedValue(vi.fn()),
  onExternalAuthorized: vi.fn().mockResolvedValue(vi.fn()),
  authorizeExtensionDomain: vi.fn().mockResolvedValue(true),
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
      loading: false,
      error: null,
      idleWarning: null,
      shortcutUnlockMode: null,
      pendingShortcutNoteId: null,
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
});
