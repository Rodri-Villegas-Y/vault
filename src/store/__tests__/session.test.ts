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

import { clearQuickPin, lockVault, sessionStatus, setQuickPin, setupVault, unlockQuick, unlockVault } from "../../lib/tauri";
import { useSessionStore } from "../session";

function resetStore() {
  useSessionStore.setState({
    phase: "unknown",
    lockKind: "FullyLocked",
    config: { timeout_secs: 300, clipboard_clear_secs: 20, idle_lock_enabled: true },
    quickPinConfigured: false,
    loading: false,
    error: null,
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
