import { beforeEach, describe, expect, it, vi } from "vitest";

// Mock the Tauri wrappers so the store's async actions don't touch IPC.
// vi.mock hoists; factory returns mock functions the store imports.
vi.mock("../../lib/tauri", () => ({
  setupVault: vi.fn(),
  unlockVault: vi.fn(),
  unlockQuick: vi.fn(),
  lockVault: vi.fn(),
  sessionStatus: vi.fn(),
  setSessionConfig: vi.fn(),
  setQuickPin: vi.fn(),
  clearQuickPin: vi.fn(),
  onVaultLocked: vi.fn(() => Promise.resolve(vi.fn())),
  onVaultIdling: vi.fn(() => Promise.resolve(vi.fn())),
  onVaultClipboardCleared: vi.fn(() => Promise.resolve(vi.fn())),
  parseRateLimitDelay: vi.fn(),
  onVaultGlobalShortcut: vi.fn(() => Promise.resolve(vi.fn())),
  VAULT_EVENTS: { locked: "vault://locked", idling: "vault://idling", clipboardCleared: "vault://clipboard-cleared", globalShortcut: "vault://global-shortcut" },
  copyField: vi.fn(),
  exportVault: vi.fn(),
  importVault: vi.fn(),
  switchToBackup: vi.fn(),
  listBackups: vi.fn(),
}));

import { clearQuickPin, lockVault, sessionStatus, setQuickPin, setSessionConfig, setupVault, unlockQuick, unlockVault } from "../../lib/tauri";
import { useSessionStore } from "../session";

function resetStore() {
  useSessionStore.setState({
    phase: "unknown",
    lockKind: "FullyLocked",
    config: { timeout_secs: 300, clipboard_clear_secs: 20, idle_lock_enabled: true },
    quickPinConfigured: false,
    loading: false,
    error: null,
    idleWarning: null,
    idleLockUpdating: false,
    shortcutUnlockMode: null,
    pendingShortcutNoteId: null,
  });
}

describe("session store", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetStore();
  });

  describe("checkStatus", () => {
    it("derives setup-needed when no vault exists", async () => {
      vi.mocked(sessionStatus).mockResolvedValueOnce({
        locked: true,
        lock_kind: "FullyLocked",
        setup: false,
        quick_pin_configured: false,
        timeout_secs: 300,
        clipboard_clear_secs: 20,
        idle_lock_enabled: true,
      });
      await useSessionStore.getState().checkStatus();
      expect(useSessionStore.getState().phase).toBe("setup-needed");
      expect(useSessionStore.getState().config.timeout_secs).toBe(300);
    });

    it("derives locked when vault exists but session is locked", async () => {
      vi.mocked(sessionStatus).mockResolvedValueOnce({
        locked: true,
        lock_kind: "FullyLocked",
        setup: true,
        quick_pin_configured: false,
        timeout_secs: 600,
        clipboard_clear_secs: 15,
        idle_lock_enabled: false,
      });
      await useSessionStore.getState().checkStatus();
      const s = useSessionStore.getState();
      expect(s.phase).toBe("locked");
      expect(s.lockKind).toBe("FullyLocked");
      expect(s.config.clipboard_clear_secs).toBe(15);
    });

    it("derives unlocked when session is active", async () => {
      vi.mocked(sessionStatus).mockResolvedValueOnce({
        locked: false,
        lock_kind: "Unlocked",
        setup: true,
        quick_pin_configured: true,
        timeout_secs: 300,
        clipboard_clear_secs: 20,
        idle_lock_enabled: true,
      });
      await useSessionStore.getState().checkStatus();
      expect(useSessionStore.getState().phase).toBe("unlocked");
      expect(useSessionStore.getState().lockKind).toBe("Unlocked");
    });

    it("surfaces an error when sessionStatus rejects", async () => {
      vi.mocked(sessionStatus).mockRejectedValueOnce(new Error("ipc down"));
      await useSessionStore.getState().checkStatus();
      const s = useSessionStore.getState();
      expect(s.error).toContain("ipc down");
      expect(s.loading).toBe(false);
    });
  });

  describe("syncFromStatus", () => {
    it("applies imported session snapshots immediately", () => {
      useSessionStore.getState().syncFromStatus({
        locked: false,
        lock_kind: "Unlocked",
        setup: true,
        quick_pin_configured: false,
        timeout_secs: 180,
        clipboard_clear_secs: 25,
        idle_lock_enabled: false,
      });

      const s = useSessionStore.getState();
      expect(s.phase).toBe("unlocked");
      expect(s.lockKind).toBe("Unlocked");
      expect(s.quickPinConfigured).toBe(false);
      expect(s.config.timeout_secs).toBe(180);
      expect(s.config.clipboard_clear_secs).toBe(25);
      expect(s.config.idle_lock_enabled).toBe(false);
    });
  });

  describe("unlockWithQuickPin", () => {
    it("uses unlock_quick and flips idle-locked sessions to unlocked", async () => {
      vi.mocked(unlockQuick).mockResolvedValueOnce({
        locked: false,
        lock_kind: "Unlocked",
        setup: true,
        quick_pin_configured: true,
        timeout_secs: 300,
        clipboard_clear_secs: 20,
        idle_lock_enabled: true,
      });
      const ok = await useSessionStore.getState().unlockWithQuickPin("1234");
      expect(unlockQuick).toHaveBeenCalledWith("1234");
      expect(ok).toBe(true);
      expect(useSessionStore.getState().phase).toBe("unlocked");
    });
  });

  describe("setup", () => {
    it("flips to unlocked on successful setup", async () => {
      vi.mocked(setupVault).mockResolvedValueOnce({
        db_path: "/tmp/active.db",
      });
      const result = await useSessionStore.getState().setup("super-secret-pw-12");
      expect(setupVault).toHaveBeenCalledWith("super-secret-pw-12");
      expect(result?.db_path).toBe("/tmp/active.db");
      const s = useSessionStore.getState();
      expect(s.phase).toBe("unlocked");
    });

    it("records the error and stays unchanged on failure", async () => {
      vi.mocked(setupVault).mockRejectedValueOnce(new Error("already set up"));
      const result = await useSessionStore.getState().setup("super-secret-pw-12");
      expect(result).toBeNull();
      expect(useSessionStore.getState().error).toContain("already set up");
    });
  });

  describe("unlock", () => {
    it("returns true and flips to unlocked on correct password", async () => {
      vi.mocked(unlockVault).mockResolvedValueOnce({
        locked: false,
        lock_kind: "Unlocked",
        setup: true,
        quick_pin_configured: true,
        timeout_secs: 300,
        clipboard_clear_secs: 20,
        idle_lock_enabled: true,
      });
      const ok = await useSessionStore.getState().unlock("super-secret-pw-12");
      expect(ok).toBe(true);
      expect(useSessionStore.getState().phase).toBe("unlocked");
    });

    it("returns false and records the error string on wrong password", async () => {
      vi.mocked(unlockVault).mockRejectedValueOnce(
        "unlock failed; rate-limited, retry after 500 ms",
      );
      const ok = await useSessionStore.getState().unlock("wrong-pw-xxxxx");
      expect(ok).toBe(false);
      expect(useSessionStore.getState().error).toContain("rate-limited");
      expect(useSessionStore.getState().phase).toBe("unknown");
    });
  });

  describe("lock", () => {
    it("calls lock_vault and flips to locked", async () => {
      vi.mocked(lockVault).mockResolvedValueOnce(undefined);
      await useSessionStore.getState().lock();
      expect(lockVault).toHaveBeenCalled();
      expect(useSessionStore.getState().phase).toBe("locked");
    });

    it("still flips to locked locally even if IPC fails (fail-closed)", async () => {
      vi.mocked(lockVault).mockRejectedValueOnce(new Error("ipc down"));
      await useSessionStore.getState().lock();
      const s = useSessionStore.getState();
      expect(s.phase).toBe("locked");
      expect(s.error).toContain("ipc down");
    });
  });

  describe("markLocked / clearError", () => {
    it("markLocked synchronously sets phase to locked", () => {
      useSessionStore.getState().markLocked();
      expect(useSessionStore.getState().phase).toBe("locked");
    });

    it("clearError nulls the error", () => {
      useSessionStore.setState({ error: "boom" });
      useSessionStore.getState().clearError();
      expect(useSessionStore.getState().error).toBeNull();
    });
  });

  describe("idle warning + idle_lock_enabled", () => {
    it("setIdleWarning clears an existing warning", () => {
      useSessionStore.setState({
        idleWarning: { idle_secs: 60, timeout_secs: 300 },
      });
      useSessionStore.getState().setIdleWarning(null);
      expect(useSessionStore.getState().idleWarning).toBeNull();
    });

    it("setIdleWarning accepts a payload when idle_lock_enabled is true", () => {
      useSessionStore.setState({
        config: {
          timeout_secs: 300,
          clipboard_clear_secs: 20,
          idle_lock_enabled: true,
        },
      });
      useSessionStore.getState().setIdleWarning({
        idle_secs: 12,
        timeout_secs: 300,
      });
      expect(useSessionStore.getState().idleWarning).toEqual({
        idle_secs: 12,
        timeout_secs: 300,
      });
    });

    it("setIdleWarning ignores incoming payloads while disabled", () => {
      // The user has disabled AFK locking — an in-flight `vault://idling`
      // payload must NOT resurrect the warning banner. The native watcher
      // also stops emitting, but this is the belt-and-braces store guard.
      useSessionStore.setState({
        config: {
          timeout_secs: 300,
          clipboard_clear_secs: 20,
          idle_lock_enabled: false,
        },
        idleWarning: null,
      });
      useSessionStore.getState().setIdleWarning({
        idle_secs: 99,
        timeout_secs: 300,
      });
      expect(useSessionStore.getState().idleWarning).toBeNull();
    });

    it("syncFromStatus clears stale warning when idle_lock_enabled is false", () => {
      useSessionStore.setState({
        idleWarning: { idle_secs: 60, timeout_secs: 300 },
      });
      useSessionStore.getState().syncFromStatus({
        locked: false,
        lock_kind: "Unlocked",
        setup: true,
        quick_pin_configured: false,
        timeout_secs: 300,
        clipboard_clear_secs: 20,
        idle_lock_enabled: false,
      });
      expect(useSessionStore.getState().config.idle_lock_enabled).toBe(false);
      expect(useSessionStore.getState().idleWarning).toBeNull();
    });

    it("syncFromStatus preserves the warning when idle_lock_enabled is true", () => {
      // A pre-existing warning is not a "stale" signal — re-syncing with
      // idle-lock enabled must NOT silently clear it.
      useSessionStore.setState({
        idleWarning: { idle_secs: 60, timeout_secs: 300 },
      });
      useSessionStore.getState().syncFromStatus({
        locked: false,
        lock_kind: "Unlocked",
        setup: true,
        quick_pin_configured: false,
        timeout_secs: 240,
        clipboard_clear_secs: 20,
        idle_lock_enabled: true,
      });
      expect(useSessionStore.getState().idleWarning).toEqual({
        idle_secs: 60,
        timeout_secs: 300,
      });
    });

    it("checkStatus with disabled config clears a stale warning", () => {
      vi.mocked(sessionStatus).mockResolvedValueOnce({
        locked: false,
        lock_kind: "Unlocked",
        setup: true,
        quick_pin_configured: false,
        timeout_secs: 300,
        clipboard_clear_secs: 20,
        idle_lock_enabled: false,
      });
      useSessionStore.setState({
        idleWarning: { idle_secs: 60, timeout_secs: 300 },
      });
      void useSessionStore.getState().checkStatus();
      return Promise.resolve().then(() => {
        expect(useSessionStore.getState().config.idle_lock_enabled).toBe(false);
        expect(useSessionStore.getState().idleWarning).toBeNull();
      });
    });
  });

  describe("setIdleLockEnabled", () => {
    it("disables immediately, clears any in-flight warning, and persists", async () => {
      useSessionStore.setState({
        idleWarning: { idle_secs: 60, timeout_secs: 300 },
      });
      vi.mocked(setSessionConfig).mockResolvedValueOnce(undefined);

      const ok = await useSessionStore.getState().setIdleLockEnabled(false);
      expect(ok).toBe(true);
      expect(useSessionStore.getState().config.idle_lock_enabled).toBe(false);
      expect(useSessionStore.getState().idleWarning).toBeNull();
      expect(setSessionConfig).toHaveBeenCalledWith({ idleLockEnabled: false });
    });

    it("re-enables: warning is preserved when setting true", async () => {
      useSessionStore.setState({
        config: { timeout_secs: 300, clipboard_clear_secs: 20, idle_lock_enabled: false },
        idleWarning: { idle_secs: 60, timeout_secs: 300 },
      });
      vi.mocked(setSessionConfig).mockResolvedValueOnce(undefined);

      const ok = await useSessionStore.getState().setIdleLockEnabled(true);
      expect(ok).toBe(true);
      expect(useSessionStore.getState().config.idle_lock_enabled).toBe(true);
      // When re-enabling, the existing warning is not silently cleared.
      expect(useSessionStore.getState().idleWarning).toEqual({
        idle_secs: 60,
        timeout_secs: 300,
      });
    });

    it("rolls back the local config and re-resolves status if persistence fails", async () => {
      vi.mocked(setSessionConfig).mockRejectedValueOnce(new Error("ipc down"));
      vi.mocked(sessionStatus).mockResolvedValueOnce({
        locked: false,
        lock_kind: "Unlocked",
        setup: true,
        quick_pin_configured: false,
        timeout_secs: 300,
        clipboard_clear_secs: 20,
        idle_lock_enabled: true,
      });
      useSessionStore.setState({
        config: { timeout_secs: 300, clipboard_clear_secs: 20, idle_lock_enabled: true },
        idleWarning: null,
      });

      const ok = await useSessionStore.getState().setIdleLockEnabled(false);
      expect(ok).toBe(false);
      // The local config was optimistically disabled, then rolled back via
      // sessionStatus returning idle_lock_enabled = true.
      expect(useSessionStore.getState().config.idle_lock_enabled).toBe(true);
      expect(useSessionStore.getState().error).toContain("ipc down");
      expect(sessionStatus).toHaveBeenCalled();
      // The single-flight lock is released after the operation settles — the
      // failure path goes through rollback + status resync + finally.
      expect(useSessionStore.getState().idleLockUpdating).toBe(false);
    });

    it("treats a same-value toggle as a no-op (no IPC, no lock)", async () => {
      // The current config is already idle_lock_enabled = true. Asking for
      // true again must skip the IPC and the single-flight lock.
      useSessionStore.setState({
        config: { timeout_secs: 300, clipboard_clear_secs: 20, idle_lock_enabled: true },
      });

      const ok = await useSessionStore.getState().setIdleLockEnabled(true);
      expect(ok).toBe(true);
      expect(setSessionConfig).not.toHaveBeenCalled();
      expect(useSessionStore.getState().idleLockUpdating).toBe(false);
    });

    it("single-flight: rejects a second rapid toggle while the first is pending", async () => {
      // Use a deferred promise so the first IPC keeps the lock held while
      // the second toggle is attempted.
      let resolveIpc: (() => void) | undefined;
      const pending = new Promise<void>((r) => {
        resolveIpc = r;
      });
      vi.mocked(setSessionConfig).mockReturnValueOnce(pending);

      // Kick off the first toggle without awaiting it.
      const first = useSessionStore.getState().setIdleLockEnabled(false);
      // The lock is now held for the full round-trip (persistence +
      // any failure rollback + status resync).
      expect(useSessionStore.getState().idleLockUpdating).toBe(true);
      expect(useSessionStore.getState().config.idle_lock_enabled).toBe(false);

      // A second toggle while the first is in flight must be rejected.
      // The action returns `false` synchronously without engaging the
      // IPC and without touching the optimistic state.
      const second = await useSessionStore
        .getState()
        .setIdleLockEnabled(true);
      expect(second).toBe(false);
      // Optimistic state MUST NOT have been flipped for the rejected call.
      expect(useSessionStore.getState().config.idle_lock_enabled).toBe(false);
      // The original IPC was the only one dispatched.
      expect(setSessionConfig).toHaveBeenCalledTimes(1);
      expect(setSessionConfig).toHaveBeenCalledWith({ idleLockEnabled: false });

      // Resolve the pending IPC and let the first call settle.
      resolveIpc!();
      await first;
      expect(useSessionStore.getState().config.idle_lock_enabled).toBe(false);
      expect(useSessionStore.getState().idleLockUpdating).toBe(false);
    });

    it("single-flight: persists the single-flight lock through failure rollback + status resync", async () => {
      // Use a deferred promise so we can assert the lock is still held while
      // the catch block is executing its rollback + sessionStatus resync.
      let rejectIpc: ((reason?: unknown) => void) | undefined;
      const pending = new Promise<void>((_r, reject) => {
        rejectIpc = reject;
      });
      vi.mocked(setSessionConfig).mockReturnValueOnce(pending);
      // Second deferred for the sessionStatus resync path.
      let resolveStatus: ((value: unknown) => void) | undefined;
      const pendingStatus = new Promise<unknown>((resolve) => {
        resolveStatus = resolve;
      });
      vi.mocked(sessionStatus).mockReturnValueOnce(
        pendingStatus as never,
      );

      const first = useSessionStore.getState().setIdleLockEnabled(false);
      expect(useSessionStore.getState().idleLockUpdating).toBe(true);

      // Reject the persist call so the catch block fires.
      rejectIpc!(new Error("ipc down"));
      // The catch block awaits sessionStatus; the lock must still be held
      // while that resync is in flight.
      // Microtask drain so the catch block attaches to the pending status.
      await new Promise<void>((r) => setTimeout(r, 0));
      expect(useSessionStore.getState().idleLockUpdating).toBe(true);

      // Now resolve the status resync and let the operation settle.
      resolveStatus!({
        locked: false,
        lock_kind: "Unlocked",
        setup: true,
        quick_pin_configured: false,
        timeout_secs: 300,
        clipboard_clear_secs: 20,
        idle_lock_enabled: true,
      });
      await first;
      // The lock is released only after the entire operation settles.
      expect(useSessionStore.getState().idleLockUpdating).toBe(false);
      // And the rollback/resync restored the authoritative state.
      expect(useSessionStore.getState().config.idle_lock_enabled).toBe(true);
    });
  });

  describe("setQuickPin / clearQuickPin", () => {
    it("setQuickPin dispatches invoke('set_quick_pin', {newPin, masterPassword})", async () => {
      vi.mocked(setQuickPin).mockResolvedValueOnce(undefined);
      const ok = await useSessionStore.getState().setQuickPin("5678", "master-pw-12");
      expect(setQuickPin).toHaveBeenCalledWith("5678", "master-pw-12");
      expect(ok).toBe(true);
    });

    it("setQuickPin surfaces error on rejection", async () => {
      vi.mocked(setQuickPin).mockRejectedValueOnce("wrong master");
      const ok = await useSessionStore.getState().setQuickPin("5678", "wrong-pw");
      expect(ok).toBe(false);
      expect(useSessionStore.getState().error).toContain("wrong master");
    });

    it("clearQuickPin dispatches invoke('clear_quick_pin', {masterPassword})", async () => {
      vi.mocked(clearQuickPin).mockResolvedValueOnce(undefined);
      const ok = await useSessionStore.getState().clearQuickPin("master-pw-12");
      expect(clearQuickPin).toHaveBeenCalledWith("master-pw-12");
      expect(ok).toBe(true);
    });

    it("clearQuickPin surfaces error on rejection", async () => {
      vi.mocked(clearQuickPin).mockRejectedValueOnce("the vault is locked");
      const ok = await useSessionStore.getState().clearQuickPin("wrong-pw");
      expect(ok).toBe(false);
      expect(useSessionStore.getState().error).toContain("locked");
    });
  });
});
