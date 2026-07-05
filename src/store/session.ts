import { create } from "zustand";

import type { IdlingPayload, SessionStatus, SetupResult } from "../types";
import {
  lockVault,
  recoverWithMnemonic,
  sessionStatus,
  setupVault,
  unlockVault,
} from "../lib/tauri";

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
  config: SessionConfig;
  /** True while any async session action is in flight. */
  loading: boolean;
  /** Last user-facing error string (Spanish, already localized at source). */
  error: string | null;
  /** Mnemonic returned by a successful setup — shown ONCE then cleared. */
  mnemonic: string[] | null;
  /** Latest idle warning payload from the backend idle watcher. */
  idleWarning: IdlingPayload | null;

  // --- actions ---
  /** On app mount: ask the backend what state we're in. */
  checkStatus: () => Promise<void>;
  /** First-run setup: master password → backend creates vault + mnemonic. */
  setup: (masterPassword: string) => Promise<SetupResult | null>;
  /** Daily unlock: master password → backend re-derives key. */
  unlock: (masterPassword: string) => Promise<boolean>;
  /** Recovery path: 24-word BIP39 → backend unwraps DEK via mnem_wrap. */
  recover: (mnemonic: string[]) => Promise<boolean>;
  /** Manual or auto lock: tell backend to drop the DEK. */
  lock: () => Promise<void>;
  /** Local-only: switch phase to locked (used by the vault://locked event). */
  markLocked: () => void;
  /** Set or clear the idle warning shown by <App />. */
  setIdleWarning: (p: IdlingPayload | null) => void;
  /** Clear the one-time mnemonic from store memory after the user acknowledges. */
  clearMnemonic: () => void;
  /** Clear the last error. */
  clearError: () => void;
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
  config: INITIAL_CONFIG,
  loading: false,
  error: null,
  mnemonic: null,
  idleWarning: null,

  checkStatus: async () => {
    set({ loading: true, error: null });
    try {
      const s = await sessionStatus();
      set({
        phase: derivePhase(s),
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
      // Keep the mnemonic in store memory only long enough for the Setup
      // screen to display it. clearMnemonic() is called once the user
      // acknowledges; it is NOT persisted anywhere.
      set({
        phase: "unlocked",
        mnemonic: result.mnemonic,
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

  recover: async (mnemonic) => {
    set({ loading: true, error: null });
    try {
      const s = await recoverWithMnemonic(mnemonic);
      set({
        phase: derivePhase(s),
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
      set({ phase: "locked", loading: false });
    } catch (e) {
      // Even if the IPC call fails, drop to locked locally — failing open
      // (staying unlocked) would be the worse failure mode for a vault.
      set({
        phase: "locked",
        loading: false,
        error: String(e instanceof Error ? e.message : e),
      });
    }
  },

  markLocked: () => set({ phase: "locked", idleWarning: null }),
  setIdleWarning: (p) => set({ idleWarning: p }),
  clearMnemonic: () => set({ mnemonic: null }),
  clearError: () => set({ error: null }),
}));
