import { create } from "zustand";

import type { AuthRequestPayload, IdlingPayload, LockKind, SessionStatus, SetupResult } from "../types";
import { clearQuickPin, lockVault, sessionStatus, setQuickPin, setSessionConfig, setupVault, unlockQuick, unlockVault } from "../lib/tauri";
import type { ShortcutUnlockMode } from "../lib/globalShortcutRouter";

// Session store — the frontend's mirror of the Rust `VaultState` session.
//
// `status` is derived from `SessionStatus` returned by `session_status()`:
//   - "unknown"      → before the first `session_status` call resolves
//   - "setup-needed" → `setup === false` (no vault on this device)
//   - "locked"       → `setup === true && locked === true`
//   - "unlocked"     → `setup === true && locked === false`
//
// The store never holds the DEK or the master password — the key stays in
// Rust process memory (design.md "Key-in-memory — Rust state, zeroized").
// Passwords are passed straight into the invoke call and dropped.

export type SessionPhase = "unknown" | "setup-needed" | "locked" | "unlocked";

interface SessionConfig {
  timeout_secs: number;
  clipboard_clear_secs: number;
  idle_lock_enabled: boolean;
}

interface SessionState {
  phase: SessionPhase;
  lockKind: LockKind;
  config: SessionConfig;
  quickPinConfigured: boolean;
  /** True while any async session action is in flight. */
  loading: boolean;
  /** Last user-facing error string (Spanish, already localized at source). */
  error: string | null;
  /** Latest idle warning payload from the backend idle watcher. */
  idleWarning: IdlingPayload | null;
  /**
   * Single-flight lock for `setIdleLockEnabled`. True while a toggle round-trip
   * (persistence + failure rollback + authoritative `sessionStatus` resync) is
   * still settling. A second invocation while this is true is rejected so
   * the Settings checkbox can be disabled during the operation and direct
   * programmatic callers cannot race the in-flight rollback.
   */
  idleLockUpdating: boolean;
  shortcutUnlockMode: ShortcutUnlockMode | null;
  pendingShortcutNoteId: string | null;
  /** Payload for the extension auth dialog (Slice G). null when no dialog. */
  authRequest: AuthRequestPayload | null;
  /** True while an auth request is being processed. */
  authLoading: boolean;
  /** Error string for the auth dialog. */
  authError: string | null;

  // --- actions ---
  /** On app mount: ask the backend what state we're in. */
  checkStatus: () => Promise<void>;
  /** Apply an authoritative backend session snapshot immediately. */
  syncFromStatus: (status: SessionStatus) => void;
  /** First-run setup: master password → backend creates vault. */
  setup: (masterPassword: string) => Promise<SetupResult | null>;
  /** Daily unlock: master password → backend re-derives key. */
  unlock: (masterPassword: string) => Promise<boolean>;
  unlockWithQuickPin: (pin: string) => Promise<boolean>;
  /** Manual or auto lock: tell backend to drop the DEK. */
  lock: () => Promise<void>;
  /** Local-only: switch phase to locked (used by the vault://locked event). */
  markLocked: () => void;
  /** Master-password-gated: set/change the quick-PIN. */
  setQuickPin: (newPin: string, masterPassword: string) => Promise<boolean>;
  /** Master-password-gated: clear (disable) the quick-PIN. */
  clearQuickPin: (masterPassword: string) => Promise<boolean>;
  setShortcutRoute: (mode: ShortcutUnlockMode | null, noteId: string | null) => void;
  clearShortcutRoute: () => void;
  /**
   * Toggle the global idle-lock toggle. Updates the local config immediately
   * so the UI reflects the change without waiting for the IPC round-trip,
   * clears any in-flight idle warning when disabling, and persists the
   * change via `setSessionConfig`. Returns the new persisted state on
   * success; on failure reverts the local config to the prior value and
   * re-resolves the authoritative backend status so the UI cannot remain
   * divergent from the native state.
   */
  setIdleLockEnabled: (enabled: boolean) => Promise<boolean>;
  /** Set or clear the idle warning shown by <App />. */
  setIdleWarning: (p: IdlingPayload | null) => void;
  /** Clear the last error. */
  clearError: () => void;
  /** Set the auth request payload (shows the auth dialog). */
  setAuthRequest: (p: AuthRequestPayload | null) => void;
  /** Set auth dialog loading state. */
  setAuthLoading: (loading: boolean) => void;
  /** Set auth dialog error string. */
  setAuthError: (error: string | null) => void;
}

const INITIAL_CONFIG: SessionConfig = {
  timeout_secs: 300, // spec default: 5 minutes
  clipboard_clear_secs: 20, // spec range: 10-30s; 20 is the midpoint
  idle_lock_enabled: true,
};

function derivePhase(s: SessionStatus): SessionPhase {
  if (!s.setup) return "setup-needed";
  return s.locked ? "locked" : "unlocked";
}

function sessionPatch(s: SessionStatus) {
  return {
    phase: derivePhase(s),
    lockKind: s.lock_kind,
    config: {
      timeout_secs: s.timeout_secs,
      clipboard_clear_secs: s.clipboard_clear_secs,
      idle_lock_enabled: s.idle_lock_enabled,
    },
    quickPinConfigured: s.quick_pin_configured,
    loading: false,
  } as const;
}

/**
 * Auth-status sync with a stale-warning guard. When an authoritative
 * backend snapshot reports `idle_lock_enabled: false`, any in-flight
 * `idleWarning` payload is cleared so the UI does not keep showing the
 * "Inactividad detectada, se bloqueará pronto" banner.
 */
function syncFromStatusImpl(s: SessionStatus): Partial<SessionState> {
  if (!s.idle_lock_enabled) {
    return { ...sessionPatch(s), idleWarning: null };
  }
  return sessionPatch(s);
}

export const useSessionStore = create<SessionState>((set, get) => ({
  phase: "unknown",
  lockKind: "FullyLocked",
  config: INITIAL_CONFIG,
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

  syncFromStatus: (status) => set(syncFromStatusImpl(status)),

  checkStatus: async () => {
    set({ loading: true, error: null });
    try {
      const s = await sessionStatus();
      set(syncFromStatusImpl(s));
    } catch (e) {
      // If the IPC layer itself fails (not running inside Tauri), surface a
      // generic error and leave the phase as unknown so <App /> can show a
      // fallback instead of crash-looping into Setup.
      set({
        loading: false,
        error: String(e instanceof Error ? e.message : e),
      });
    }
  },

  setup: async (masterPassword) => {
    set({ loading: true, error: null });
    try {
      const result = await setupVault(masterPassword);
      set({
        phase: "unlocked",
        lockKind: "Unlocked",
        quickPinConfigured: false,
        loading: false,
      });
      return result;
    } catch (e) {
      set({
        loading: false,
        error: String(e instanceof Error ? e.message : e),
      });
      return null;
    }
  },

  unlock: async (masterPassword) => {
    set({ loading: true, error: null });
    try {
      const s = await unlockVault(masterPassword);
      set(syncFromStatusImpl(s));
      return !s.locked;
    } catch (e) {
      // The backend returns a Display string for VaultError; for
      // RateLimited it's "unlock failed; rate-limited, retry after N ms".
      // The Unlock screen parses the delay out for user feedback.
      set({
        loading: false,
        error: String(e instanceof Error ? e.message : e),
      });
      return false;
    }
  },

  unlockWithQuickPin: async (pin) => {
    set({ loading: true, error: null });
    try {
      const s = await unlockQuick(pin);
      set(syncFromStatusImpl(s));
      return !s.locked;
    } catch (e) {
      set({
        loading: false,
        error: String(e instanceof Error ? e.message : e),
      });
      return false;
    }
  },

  lock: async () => {
    set({ loading: true, error: null });
    try {
      await lockVault();
      set({ phase: "locked", lockKind: "FullyLocked", loading: false });
    } catch (e) {
      // Even if the IPC call fails, drop to locked locally — failing open
      // (staying unlocked) would be the worse failure mode for a vault.
      set({
        phase: "locked",
        lockKind: "FullyLocked",
        loading: false,
        error: String(e instanceof Error ? e.message : e),
      });
    }
  },

  markLocked: () => set({ phase: "locked", lockKind: "FullyLocked", idleWarning: null }),

  setQuickPin: async (newPin, masterPassword) => {
    set({ loading: true, error: null });
    try {
      await setQuickPin(newPin, masterPassword);
      set({ loading: false, quickPinConfigured: true });
      return true;
    } catch (e) {
      set({
        loading: false,
        error: String(e instanceof Error ? e.message : e),
      });
      return false;
    }
  },

  clearQuickPin: async (masterPassword) => {
    set({ loading: true, error: null });
    try {
      await clearQuickPin(masterPassword);
      set({ loading: false, quickPinConfigured: false });
      return true;
    } catch (e) {
      set({
        loading: false,
        error: String(e instanceof Error ? e.message : e),
      });
      return false;
    }
  },

  setShortcutRoute: (shortcutUnlockMode, pendingShortcutNoteId) =>
    set({ shortcutUnlockMode, pendingShortcutNoteId }),
  clearShortcutRoute: () =>
    set({ shortcutUnlockMode: null, pendingShortcutNoteId: null }),
  setIdleLockEnabled: async (enabled) => {
    // Same-value no-op: short-circuit before any IPC and without engaging
    // the single-flight lock. The Settings checkbox can produce this when a
    // double-click lands on the same target value.
    const previous = get().config.idle_lock_enabled;
    if (previous === enabled) return true;

    // Single-flight guard: reject a second invocation while the previous
    // one is still pending. The Settings checkbox is disabled for the
    // duration, so this is also a defense for direct programmatic callers
    // and against rapid retries. An older failed request cannot rollback
    // or resync over a newer request because the second call is blocked
    // until the first fully settles (including failure rollback + status
    // resync in the `finally`).
    if (get().idleLockUpdating) return false;

    set({ idleLockUpdating: true });
    // Optimistic update: clear the warning on disable so a stale banner
    // does not linger while the toggle is in flight.
    set((state) => ({
      config: { ...state.config, idle_lock_enabled: enabled },
      idleWarning: enabled ? state.idleWarning : null,
    }));
    try {
      await setSessionConfig({ idleLockEnabled: enabled });
      return true;
    } catch (e) {
      // Roll the local config back AND re-resolve the authoritative status
      // so the UI cannot diverge from the native state (e.g. partial writes,
      // IPC failures, vault-not-yet-setup).
      set({ config: { ...get().config, idle_lock_enabled: previous } });
      set({ error: String(e instanceof Error ? e.message : e) });
      try {
        const s = await sessionStatus();
        set(syncFromStatusImpl(s));
      } catch {
        // Status sync best-effort.
      }
      return false;
    } finally {
      // Always release the single-flight lock so the next call can proceed.
      // A second invocation that arrives while this is still settling has
      // already been rejected above.
      set({ idleLockUpdating: false });
    }
  },
  setIdleWarning: (p) => {
    // Defense in depth: when the user has disabled idle-lock, never let an
    // in-flight `vault://idling` payload show the warning banner. The native
    // watcher also stops emitting in this state, but this belt-and-braces
    // guard ensures an event that was already in transit before the
    // disable toggle cannot resurrect a stale warning.
    if (p != null && !get().config.idle_lock_enabled) return;
    set({ idleWarning: p });
  },
  clearError: () => set({ error: null }),
  setAuthRequest: (p) => set({ authRequest: p, authError: null }),
  setAuthLoading: (loading) => set({ authLoading: loading }),
  setAuthError: (error) => set({ authError: error, authLoading: false }),
}));
