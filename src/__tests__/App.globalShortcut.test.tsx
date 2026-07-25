import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";

import type { GlobalShortcutPayload, IdlingPayload, SessionStatus } from "../types";

const mocks = vi.hoisted(() => ({
  globalShortcutHandler: null as ((payload: GlobalShortcutPayload) => void) | null,
  idlingHandler: null as ((payload: IdlingPayload) => void) | null,
  lockedHandler: null as (() => void) | null,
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
  onVaultLocked: vi.fn((cb: () => void) => {
    mocks.lockedHandler = cb;
    return Promise.resolve(vi.fn());
  }),
  onVaultIdling: vi.fn((cb: (payload: IdlingPayload) => void) => {
    mocks.idlingHandler = cb;
    return Promise.resolve(vi.fn());
  }),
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
import { strings } from "../strings";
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
      idleLockUpdating: false,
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

  // --- AFK-disabled warning guard ---

  describe("AFK-disabled warning guard", () => {
    const WARNING = "Inactividad detectada, se bloqueará pronto";

    beforeEach(() => {
      mocks.idlingHandler = null;
    });

    it("does NOT render the warning banner when idle_lock_enabled is false even if a stale warning is in state", async () => {
      // The user disabled AFK locking, but a stale idleWarning from a
      // previous tick is still in the store. App must hide the banner
      // because the global config is the authoritative gate.
      mocks.sessionStatus.mockResolvedValueOnce({
        locked: false,
        lock_kind: "Unlocked",
        setup: true,
        quick_pin_configured: false,
        timeout_secs: 300,
        clipboard_clear_secs: 20,
        idle_lock_enabled: false,
      });
      useSessionStore.setState({
        phase: "unlocked",
        lockKind: "Unlocked",
        quickPinConfigured: false,
        config: { timeout_secs: 300, clipboard_clear_secs: 20, idle_lock_enabled: false },
        idleWarning: { idle_secs: 60, timeout_secs: 300 },
      });

      render(<App />);

      expect(await screen.findByText(strings.app.title)).toBeInTheDocument();
      expect(screen.queryByText(WARNING)).not.toBeInTheDocument();
    });

    it("does NOT render the warning banner when an in-flight idling event arrives while disabled", async () => {
      // The native watcher is supposed to stop emitting once disabled, but
      // a payload that was already in transit can still arrive. The store
      // rejects the payload while disabled, and the UI never shows it.
      mocks.sessionStatus.mockResolvedValueOnce({
        locked: false,
        lock_kind: "Unlocked",
        setup: true,
        quick_pin_configured: false,
        timeout_secs: 300,
        clipboard_clear_secs: 20,
        idle_lock_enabled: false,
      });
      useSessionStore.setState({
        phase: "unlocked",
        lockKind: "Unlocked",
        quickPinConfigured: false,
        config: { timeout_secs: 300, clipboard_clear_secs: 20, idle_lock_enabled: false },
        idleWarning: null,
      });

      render(<App />);

      await waitFor(() => expect(mocks.idlingHandler).toBeTruthy());
      // Simulate an in-flight vault://idling payload that was already on the
      // IPC bus before the disable toggle landed.
      mocks.idlingHandler?.({ idle_secs: 30, timeout_secs: 300 });

      await waitFor(() =>
        expect(screen.getByText(strings.app.title)).toBeInTheDocument(),
      );
      expect(useSessionStore.getState().idleWarning).toBeNull();
      expect(screen.queryByText(WARNING)).not.toBeInTheDocument();
    });
  });

  // --- vault://locked event handler ---

  describe("vault://locked event handler", () => {
    // These tests prove the lock event closes the gate SYNCHRONOUSLY
    // (phase=locked, lockKind=FullyLocked, idleWarning cleared, no List
    // rendered) and that the trailing `checkStatus()` is the authoritative
    // refinement that distinguishes IdleLocked from FullyLocked.
    //
    // App's mount useEffect calls `checkStatus()` once, so we always
    // queue a mount-time mock first. The lock event triggers a SECOND
    // `sessionStatus()` call — we hold it as a controllable deferred so
    // the synchronous assertions below exercise the gate, not the async
    // refinement. The deferred is intentionally distinct from the mount
    // resolution so a test cannot pass by accidentally exercising
    // startup rather than the event.

    beforeEach(() => {
      mocks.lockedHandler = null;
    });

    it("synchronously closes the lock gate: phase=locked, lockKind=FullyLocked, idleWarning cleared, no List rendered", async () => {
      // Deferred for the event-triggered checkStatus — held UNRESOLVED so
      // the assertions below reflect the sync gate, not the async refinement.
      let resolveSecond!: (s: SessionStatus) => void;
      const pending = new Promise<SessionStatus>((r) => {
        resolveSecond = r;
      });
      mocks.sessionStatus
        .mockResolvedValueOnce(status("Unlocked")) // mount-time checkStatus
        .mockReturnValueOnce(pending); // event-triggered checkStatus (deferred)

      useSessionStore.setState({
        phase: "unlocked",
        lockKind: "Unlocked",
        quickPinConfigured: false,
        config: {
          timeout_secs: 300,
          clipboard_clear_secs: 20,
          idle_lock_enabled: true,
        },
        // Stale in-flight warning + stale shortcut route — both must be
        // cleared by the synchronous portion of the lock handler.
        idleWarning: { idle_secs: 60, timeout_secs: 300 },
        shortcutUnlockMode: "quick",
        pendingShortcutNoteId: "ghost-note",
      });

      render(<App />);

      // Wait for the unlocked List to render — proves mount-time
      // checkStatus resolved and the app is past the loading screen.
      expect(await screen.findByText(strings.app.title)).toBeInTheDocument();
      await waitFor(() => expect(mocks.lockedHandler).toBeTruthy());

      // Fire the locked event. markLocked() runs SYNCHRONOUSLY before the
      // pending checkStatus has had any chance to update state. Wrap in
      // act() so the subsequent re-render is bounded by the assertion pass.
      act(() => {
        mocks.lockedHandler?.();
      });

      // SYNCHRONOUS gate assertions — state is what markLocked() set, not
      // what the deferred checkStatus would later produce.
      const state = useSessionStore.getState();
      expect(state.phase).toBe("locked");
      expect(state.lockKind).toBe("FullyLocked");
      expect(state.idleWarning).toBeNull();
      expect(state.shortcutUnlockMode).toBeNull();
      expect(state.pendingShortcutNoteId).toBeNull();
      expect(useViewStore.getState().current).toBe("Lock");

      // The deferred checkStatus was dispatched but has NOT resolved —
      // the sessionStatus call count is 2 (mount + event) and the state is
      // still the markLocked fallback.
      expect(mocks.sessionStatus).toHaveBeenCalledTimes(2);

      // DOM: the gate is fail-closed — List is gone, the lock screen is
      // rendered. This re-render reads the same locked state; the deferred
      // still has not resolved.
      await waitFor(() =>
        expect(screen.queryByText(strings.app.title)).not.toBeInTheDocument(),
      );
      expect(screen.getByText(strings.lock.title)).toBeInTheDocument();

      // The deferred is intentionally NOT resolved in this test — we are
      // proving the gate closes WITHOUT depending on the async refinement.
      void resolveSecond;
    });

    it("refines lockKind to IdleLocked when authoritative status resolves after the gate closes", async () => {
      let resolveSecond!: (s: SessionStatus) => void;
      const pending = new Promise<SessionStatus>((r) => {
        resolveSecond = r;
      });
      mocks.sessionStatus
        .mockResolvedValueOnce(status("Unlocked"))
        .mockReturnValueOnce(pending);

      useSessionStore.setState({
        phase: "unlocked",
        lockKind: "Unlocked",
        quickPinConfigured: false,
      });

      render(<App />);

      expect(await screen.findByText(strings.app.title)).toBeInTheDocument();
      await waitFor(() => expect(mocks.lockedHandler).toBeTruthy());
      act(() => {
        mocks.lockedHandler?.();
      });

      // Pre-resolution: the gate is the safe-closed fallback. The lock
      // event has already been observed, so lockKind is FullyLocked
      // until the authoritative snapshot lands.
      expect(useSessionStore.getState().phase).toBe("locked");
      expect(useSessionStore.getState().lockKind).toBe("FullyLocked");

      // The authoritative snapshot is IdleLocked → lockKind is refined.
      // Wrap in act() so the resulting App re-render is bounded.
      await act(async () => {
        resolveSecond(status("IdleLocked"));
      });

      await waitFor(() => {
        expect(useSessionStore.getState().lockKind).toBe("IdleLocked");
      });
      // phase MUST stay locked — the gate does not reopen on refinement.
      expect(useSessionStore.getState().phase).toBe("locked");
      // The gate stays closed: List is gone, lock screen is shown.
      expect(screen.queryByText(strings.app.title)).not.toBeInTheDocument();
      expect(screen.getByText(strings.lock.title)).toBeInTheDocument();
    });

    it("rejected checkStatus keeps the gate locked (phase=locked, lockKind=FullyLocked, no List)", async () => {
      let rejectSecond!: (e: unknown) => void;
      const pending = new Promise<SessionStatus>((_r, reject) => {
        rejectSecond = reject;
      });
      mocks.sessionStatus
        .mockResolvedValueOnce(status("Unlocked"))
        .mockReturnValueOnce(pending);

      useSessionStore.setState({
        phase: "unlocked",
        lockKind: "Unlocked",
        quickPinConfigured: false,
      });

      render(<App />);

      expect(await screen.findByText(strings.app.title)).toBeInTheDocument();
      await waitFor(() => expect(mocks.lockedHandler).toBeTruthy());
      act(() => {
        mocks.lockedHandler?.();
      });

      // SYNCHRONOUS gate before the reject — the gate closes even if the
      // async refinement never resolves.
      expect(useSessionStore.getState().phase).toBe("locked");
      expect(useSessionStore.getState().lockKind).toBe("FullyLocked");

      // The reject path: checkStatus rejects → loading=false, error is
      // set, but phase and lockKind were already locked by markLocked().
      // The store's catch block does NOT re-open the gate.
      await act(async () => {
        rejectSecond(new Error("ipc down"));
      });

      await waitFor(() => {
        expect(useSessionStore.getState().error).toBe("ipc down");
      });
      expect(useSessionStore.getState().phase).toBe("locked");
      expect(useSessionStore.getState().lockKind).toBe("FullyLocked");
      // The gate is still closed: List is gone, lock screen is shown.
      expect(screen.queryByText(strings.app.title)).not.toBeInTheDocument();
      expect(screen.getByText(strings.lock.title)).toBeInTheDocument();
    });
  });
});
