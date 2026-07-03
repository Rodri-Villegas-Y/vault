import { useState } from "react";

import { NeonButton } from "../components/NeonButton";
import { NeonInput } from "../components/NeonInput";
import { parseRateLimitDelay } from "../lib/tauri";
import { strings } from "../strings";
import { useSessionStore } from "../store/session";
import { useViewStore } from "../store/view";
// Unlock screen (vault-session: Unlock requirement).
//
// Two modes:
//   - Default: master password entry → `unlock_vault`. On wrong password the
//     backend sleeps a bounded rate-limit delay then rejects with
//     `VaultError::RateLimited { delay_ms }`. We surface the wait in seconds
//     so the user isn't staring at a frozen button (spec: "applies a
//     deliberate delay (rate-limit) before allowing another attempt").
//   - Recovery: 24-word BIP39 phrase → `recover_with_mnemonic`. The recovery
//     phrase is for recovery only, never daily unlock (vault-session Non-Goal).
//
// On success the session store flips to "unlocked" and <App /> routes to
// List; this screen doesn't navigate directly.

export function Unlock() {
  const unlock = useSessionStore((s) => s.unlock);
  const recover = useSessionStore((s) => s.recover);
  const loading = useSessionStore((s) => s.loading);
  const storeError = useSessionStore((s) => s.error);
  const clearError = useSessionStore((s) => s.clearError);
  const navigate = useViewStore((s) => s.navigate);

  const [pw, setPw] = useState("");
  const [recoverMode, setRecoverMode] = useState(false);
  const [mnemonicText, setMnemonicText] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);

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
    // on success <App /> re-routes via phase change; nothing to do here.
  }

  async function handleRecover() {
    clearError();
    setLocalError(null);
    const words = mnemonicText
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    const ok = await recover(words);
    if (!ok) {
      setLocalError(strings.unlock.recoverError);
    }
  }

  return (
    <main className="scanlines relative flex min-h-screen flex-col items-center justify-center gap-6 bg-cyber-bg px-6 font-mono">
      <div className="scan-beam" aria-hidden="true" />
      <div className="panel relative z-10 w-full max-w-md p-8">
        <h1
          className="glitch text-4xl font-bold tracking-widest"
          data-text={recoverMode ? strings.unlock.recoverTitle : strings.unlock.title}
        >
          {recoverMode ? strings.unlock.recoverTitle : strings.unlock.title}
        </h1>

        {!recoverMode ? (
          <section className="mt-6 flex flex-col gap-4">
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
            {(localError || storeError) && (
              <p role="alert" className="text-glow-magenta text-sm" data-testid="unlock-error">
                {localError ?? storeError}
              </p>
            )}
            <div className="flex flex-col items-stretch gap-3">
              <NeonButton onClick={handleUnlock} disabled={loading || pw.length === 0}>
                {strings.unlock.submit}
              </NeonButton>
              <button
                type="button"
                onClick={() => {
                  setRecoverMode(true);
                  setLocalError(null);
                  clearError();
                }}
                className="text-xs text-cyber-purple/80 underline-offset-4 hover:underline"
              >
                {strings.unlock.recoverLink}
              </button>
            </div>
          </section>
        ) : (
          <section className="mt-6 flex flex-col gap-4">
            <label className="flex flex-col gap-1 text-xs uppercase tracking-widest text-cyber-neon/70">
              {strings.unlock.recoverInput}
              <textarea
                className="w-full border border-cyber-neon/30 bg-cyber-panel/60 px-4 py-3 font-mono text-sm text-cyber-neon/90 placeholder:text-cyber-neon/30 focus:border-cyber-neon focus:outline-none"
                rows={4}
                value={mnemonicText}
                placeholder="palabra1 palabra2 … palabra24"
                onChange={(e) => setMnemonicText(e.target.value)}
                aria-label={strings.unlock.recoverInput}
              />
            </label>
            {(localError || storeError) && (
              <p role="alert" className="text-glow-magenta text-sm">
                {localError ?? storeError}
              </p>
            )}
            <div className="flex justify-between">
              <NeonButton
                variant="ghost"
                onClick={() => {
                  setRecoverMode(false);
                  setLocalError(null);
                  clearError();
                }}
                type="button"
              >
                {strings.unlock.cancel}
              </NeonButton>
              <NeonButton
                variant="danger"
                onClick={handleRecover}
                disabled={loading || mnemonicText.trim().length === 0}
              >
                {strings.unlock.recoverSubmit}
              </NeonButton>
            </div>
          </section>
        )}
      </div>
      <button
        type="button"
        onClick={() => navigate("Setup")}
        className="text-xs text-cyber-neon/30 hover:text-cyber-neon/60"
      >
        ¿Sin bóveda? Configurar una nueva
      </button>
    </main>
  );
}

export default Unlock;
