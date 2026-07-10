import { create } from "zustand";

import type { AuthRequestPayload, IdlingPayload, LockKind, SessionStatus, SetupResult } from "../types";
import { clearQuickPin, lockVault, sessionStatus, setQuickPin, setupVault, unlockQuick, unlockVault } from "../lib/tauri";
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
  /** True while any async session action is in flight. */
  loading: boolean;
  /** Last user-facing error string (Spanish, already localized at source). */
  error: string | null;
  /** Latest idle warning payload from the backend idle watcher. */
  idleWarning: IdlingPayload | null;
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
  /** Set or clear the idle warning shown by <App />. */
  setIdleWarning: (p: IdlingPayload | null) => void;
  /** Clear the last error. */
  clearError: () => void;
  /** Set the auth request payload (shows the auth dialog). */
  setAuthRequest: (p: AuthRequestPayload | null) => void;
  /** Set auth dialog loading state. */
  setAuthLoading: (loading: boolean) => void;
  /** Set auth dialog error. */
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

export const useSessionStore = create<SessionState>((set) => ({
  phase: "unknown",
  lockKind: "FullyLocked",
  config: INITIAL_CONFIG,
  loading: false,
  error: null,
  idleWarning: null,
  shortcutUnlockMode: null,
  pendingShortcutNoteId: null,
  authRequest: null,
  authLoading: false,
  authError: null,

  checkStatus: async () => {
    set({ loading: true, error: null });
    try {
      const s = await sessionStatus();
      set({
        phase: derivePhase(s),
        lockKind: s.lock_kind,
        config: {
          timeout_secs: s.timeout_secs,
          clipboard_clear_secs: s.clipboard_clear_secs,
          idle_lock_enabled: s.idle_lock_enabled,
        },
        loading: false,
      });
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
      set({
        phase: derivePhase(s),
        lockKind: s.lock_kind,
        config: {
          timeout_secs: s.timeout_secs,
          clipboard_clear_secs: s.clipboard_clear_secs,
          idle_lock_enabled: s.idle_lock_enabled,
        },
        loading: false,
      });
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
      set({
        phase: derivePhase(s),
        lockKind: s.lock_kind,
        config: {
          timeout_secs: s.timeout_secs,
          clipboard_clear_secs: s.clipboard_clear_secs,
          idle_lock_enabled: s.idle_lock_enabled,
        },
        loading: false,
      });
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
      set({ loading: false });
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
      set({ loading: false });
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
  setIdleWarning: (p) => set({ idleWarning: p }),
  clearError: () => set({ error: null }),
  setAuthRequest: (p) => set({ authRequest: p, authError: null }),
  setAuthLoading: (loading) => set({ authLoading: loading }),
  setAuthError: (error) => set({ authError: error, authLoading: false }),
}));
