import { useState } from "react";

import { NeonButton } from "../components/NeonButton";
import { NeonInput } from "../components/NeonInput";
import { parseRateLimitDelay } from "../lib/tauri";
import { strings } from "../strings";
import { useSessionStore } from "../store/session";
import { useViewStore } from "../store/view";
// Unlock screen (vault-session: Unlock requirement).
//
// Master password entry → `unlock_vault`. On wrong password the backend sleeps
// a bounded rate-limit delay then rejects with `VaultError::RateLimited`.
//
// On success the session store flips to "unlocked" and <App /> routes to
// List; this screen doesn't navigate directly.

export function Unlock() {
  const unlock = useSessionStore((s) => s.unlock);
  const unlockWithQuickPin = useSessionStore((s) => s.unlockWithQuickPin);
  const loading = useSessionStore((s) => s.loading);
  const storeError = useSessionStore((s) => s.error);
  const clearError = useSessionStore((s) => s.clearError);
  const shortcutUnlockMode = useSessionStore((s) => s.shortcutUnlockMode);
  const clearShortcutRoute = useSessionStore((s) => s.clearShortcutRoute);
  const lockKind = useSessionStore((s) => s.lockKind);
  const quickPinConfigured = useSessionStore((s) => s.quickPinConfigured);
  const navigate = useViewStore((s) => s.navigate);

  // Show quick PIN when idle-locked with a configured PIN, or when a
  // global shortcut routed us to quick-PIN unlock.
  const showQuickPin =
    (lockKind === "IdleLocked" && quickPinConfigured) ||
    shortcutUnlockMode === "quick";

  const [pw, setPw] = useState("");
  const [pin, setPin] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);

  function routePendingShortcutAfterUnlock() {
    const noteId = useSessionStore.getState().pendingShortcutNoteId;
    if (!noteId) return;
    clearShortcutRoute();
    navigate("Editor", { id: noteId });
  }

  async function handleUnlock() {
    clearError();
    setLocalError(null);
    const ok = await unlock(pw);
    if (!ok) {
      // Read the FRESH error from the store — the `storeError` captured in
      // this render closure is stale by the time `await unlock(pw)` resolves
      // (the store set a new error, but this closure still holds the old one).
      const freshError = useSessionStore.getState().error;
      // Distinguish rate-limit from generic wrong-pw so the user sees a
      // concrete wait time rather than a bare "incorrecta".
      const delay = parseRateLimitDelay(freshError);
      if (delay !== null) {
        setLocalError(strings.unlock.rateLimited(delay));
      } else {
        setLocalError(strings.unlock.wrongPw);
      }
    }
    if (ok) routePendingShortcutAfterUnlock();
    // on regular success <App /> re-routes via phase change; nothing else to do here.
  }

  async function handleQuickUnlock() {
    clearError();
    setLocalError(null);
    const ok = await unlockWithQuickPin(pin);
    if (!ok) {
      const freshError = useSessionStore.getState().error;
      const delay = parseRateLimitDelay(freshError);
      setLocalError(delay !== null ? strings.unlock.rateLimited(delay) : strings.unlock.wrongPin);
    } else {
      routePendingShortcutAfterUnlock();
    }
  }

  return (
    <main className="scanlines relative flex min-h-screen flex-col items-center justify-center gap-6 bg-cyber-bg px-6 font-mono">
      <div className="panel relative z-10 w-full max-w-md p-8">
        <h1 className="text-glow-cyan text-4xl font-bold tracking-widest">
          {strings.unlock.title}
        </h1>

        <section className="mt-6 flex flex-col gap-4">
            {showQuickPin ? (
              <label className="flex flex-col gap-1 text-xs uppercase tracking-widest text-cyber-neon/70">
                {strings.unlock.quickPinLabel}
                <NeonInput
                  type="password"
                  value={pin}
                  placeholder={strings.unlock.quickPinPlaceholder}
                  onChange={(e) => setPin(e.target.value)}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  aria-label={strings.unlock.quickPinLabel}
                />
              </label>
            ) : (
              <label className="flex flex-col gap-1 text-xs uppercase tracking-widest text-cyber-neon/70">
                {strings.unlock.passwordLabel}
                <NeonInput
                  type="password"
                  value={pw}
                  placeholder={strings.unlock.passwordPlaceholder}
                  onChange={(e) => setPw(e.target.value)}
                  autoComplete="current-password"
                  aria-label={strings.unlock.passwordLabel}
                />
              </label>
            )}
            {(localError || storeError) && (
              <p role="alert" className="text-glow-magenta text-sm" data-testid="unlock-error">
                {localError ?? storeError}
              </p>
            )}
            <div className="flex flex-col items-stretch gap-3">
              {showQuickPin ? (
                <NeonButton onClick={handleQuickUnlock} disabled={loading || pin.length === 0}>
                  {strings.unlock.quickSubmit}
                </NeonButton>
              ) : (
                <NeonButton onClick={handleUnlock} disabled={loading || pw.length === 0}>
                  {strings.unlock.submit}
                </NeonButton>
              )}
            </div>
          </section>
      </div>
    </main>
  );
}

export default Unlock;
