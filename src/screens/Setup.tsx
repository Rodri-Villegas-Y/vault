import { useMemo, useState } from "react";

import { NeonButton } from "../components/NeonButton";
import { NeonInput } from "../components/NeonInput";
import { strings } from "../strings";
import { useSessionStore } from "../store/session";
import { useViewStore } from "../store/view";

// First-run setup flow (vault-setup spec).
//
// Three steps, all client-side validation except the final `setup_vault` IPC:
//   1. Master password ≥ 12 chars + matching confirmation + length-based
//      strength indicator. Reject too-short / mismatch (no IPC call).
//   2. BIP39 mnemonic (24 words) shown ONCE with the permanent-loss warning.
//      User must tick "Entendí" to proceed. (vault-setup: Mnemonic displayed
//      with warning + User skips mnemonic save scenarios.)
//   3. Mnemonic confirmation: user re-enters the full 24-word phrase in
//      order. On mismatch → re-display the phrase and let them retry
//      (vault-setup: User fails confirmation retry). On match → clear the
//      mnemonic from store memory and navigate to List.
//
// The vault is created by `setup_vault` at the step-1→2 transition (the
// backend creates the DB, derives keys, wraps the DEK, and returns the
// mnemonic in one shot — see commands.rs `setup_vault_with_params`). The
// mnemonic lives only in the session store between steps 2 and 3, then is
// zeroized from frontend state via `clearMnemonic()`.

type Step = 1 | 2 | 3;

const MIN_PW = 12;

type Strength = "weak" | "fair" | "strong" | "veryStrong";

function passwordStrength(pw: string): Strength {
  const n = pw.length;
  if (n >= 32) return "veryStrong";
  if (n >= 24) return "strong";
  if (n >= 16) return "fair";
  return "weak";
}

export function Setup() {
  const setup = useSessionStore((s) => s.setup);
  const mnemonic = useSessionStore((s) => s.mnemonic);
  const clearMnemonic = useSessionStore((s) => s.clearMnemonic);
  const loading = useSessionStore((s) => s.loading);
  const error = useSessionStore((s) => s.error);
  const clearError = useSessionStore((s) => s.clearError);
  const navigate = useViewStore((s) => s.navigate);

  const [step, setStep] = useState<Step>(1);
  const [pw, setPw] = useState("");
  const [confirm, setConfirm] = useState("");
  const [ack, setAck] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const [showPhrase, setShowPhrase] = useState(true);

  const strength = useMemo(() => passwordStrength(pw), [pw]);

  const pwTooShort = pw.length > 0 && pw.length < MIN_PW;
  const mismatch = confirm.length > 0 && pw !== confirm;

  function handleContinuePassword() {
    clearError();
    setLocalError(null);
    if (pw.length < MIN_PW) {
      setLocalError(strings.setup.errorTooShort);
      return;
    }
    if (pw !== confirm) {
      setLocalError(strings.setup.errorMismatch);
      return;
    }
    // Create the vault — backend creates DB, derives keys, returns mnemonic.
    void setup(pw).then((result) => {
      if (result) {
        setShowPhrase(true);
        setStep(2);
      }
      // on failure the store surfaces the error via `error`
    });
  }

  function handleAckMnemonic() {
    setLocalError(null);
    if (!ack) return;
    setStep(3);
  }

  function handleConfirmMnemonic() {
    setLocalError(null);
    const entered = confirmText.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const expected = (mnemonic ?? []).map((w) => w.toLowerCase());
    if (entered.length !== expected.length) {
      setLocalError(strings.setup.confirmError);
      setShowPhrase(true);
      return;
    }
    const ok = entered.every((w, i) => w === expected[i]);
    if (!ok) {
      setLocalError(strings.setup.confirmError);
      // vault-setup: User fails confirmation retry → re-display phrase.
      setShowPhrase(true);
      setConfirmText("");
      return;
    }
    // Success: zeroize the mnemonic from frontend state and leave setup.
    clearMnemonic();
    navigate("List");
  }

  return (
    <main className="scanlines relative flex min-h-screen flex-col items-center justify-center gap-6 bg-cyber-bg px-6 font-mono">
      <div className="scan-beam" aria-hidden="true" />
      <div className="panel relative z-10 w-full max-w-xl p-8">
        <h1
          className="glitch text-4xl font-bold tracking-widest"
          data-text={strings.setup.title}
        >
          {strings.setup.title}
        </h1>
        <p className="mt-2 text-xs uppercase tracking-[0.3em] text-cyber-neon/60">
          {strings.setup.mnemonicCount(24)} · {`Paso ${step} de 3`}
        </p>

        {step === 1 && (
          <section className="mt-6 flex flex-col gap-4">
            <label className="flex flex-col gap-1 text-xs uppercase tracking-widest text-cyber-neon/70">
              {strings.setup.passwordLabel}
              <NeonInput
                type="password"
                value={pw}
                invalid={pwTooShort}
                placeholder={strings.setup.passwordPlaceholder}
                onChange={(e) => setPw(e.target.value)}
                autoComplete="new-password"
              />
            </label>
            {pw.length > 0 && (
              <p className="text-xs text-cyber-neon/50">
                {strings.setup.strength.label}:{" "}
                <span className="text-glow-cyan">
                  {strings.setup.strength[strength]}
                </span>
              </p>
            )}
            <label className="flex flex-col gap-1 text-xs uppercase tracking-widest text-cyber-neon/70">
              {strings.setup.confirmLabel}
              <NeonInput
                type="password"
                value={confirm}
                invalid={mismatch}
                placeholder={strings.setup.confirmPlaceholder}
                onChange={(e) => setConfirm(e.target.value)}
                autoComplete="new-password"
              />
            </label>
            {(localError || error) && (
              <p role="alert" className="text-glow-magenta text-sm">
                {localError ?? error}
              </p>
            )}
            <div className="flex justify-end">
              <NeonButton onClick={handleContinuePassword} disabled={loading}>
                {strings.setup.next}
              </NeonButton>
            </div>
          </section>
        )}

        {step === 2 && mnemonic && (
          <section className="mt-6 flex flex-col gap-4">
            <h2 className="text-glow-cyan text-sm uppercase tracking-[0.3em]">
              {strings.setup.mnemonicTitle}
            </h2>
            <p className="text-glow-magenta text-xs font-bold">
              {strings.setup.mnemonicWarning}
            </p>
            {showPhrase && (
              <ol
                className="grid grid-cols-3 gap-2 rounded border border-cyber-neon/30 bg-cyber-panel/60 p-4 text-sm"
                data-testid="mnemonic-words"
              >
                {mnemonic.map((w, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="text-cyber-neon/40">{i + 1}.</span>
                    <span className="text-glow-cyan">{w}</span>
                  </li>
                ))}
              </ol>
            )}
            <p className="text-xs text-cyber-neon/50">{strings.setup.mnemonicHelp}</p>
            <label className="flex items-start gap-2 text-xs text-cyber-neon/70">
              <input
                type="checkbox"
                checked={ack}
                onChange={(e) => setAck(e.target.checked)}
                className="mt-0.5 accent-cyber-magenta"
              />
              <span>{strings.setup.ackCheckbox}</span>
            </label>
            <div className="flex justify-between">
              <NeonButton
                variant="ghost"
                onClick={() => setShowPhrase((v) => !v)}
                type="button"
              >
                {showPhrase ? "Ocultar" : "Mostrar"}
              </NeonButton>
              <NeonButton onClick={handleAckMnemonic} disabled={!ack}>
                {strings.setup.ackButton}
              </NeonButton>
            </div>
          </section>
        )}

        {step === 3 && mnemonic && (
          <section className="mt-6 flex flex-col gap-4">
            <p className="text-xs text-cyber-neon/70">
              {strings.setup.confirmIntro}
            </p>
            <ol
              className="grid grid-cols-3 gap-2 rounded border border-cyber-neon/30 bg-cyber-panel/60 p-4 text-sm"
              data-testid="mnemonic-words"
            >
              {mnemonic.map((w, i) => (
                <li key={i} className="flex gap-2">
                  <span className="text-cyber-neon/40">{i + 1}.</span>
                  <span className="text-glow-cyan">{w}</span>
                </li>
              ))}
            </ol>
            <NeonInput
              value={confirmText}
              placeholder="palabra1 palabra2 … palabra24"
              onChange={(e) => setConfirmText(e.target.value)}
              aria-label={strings.setup.confirmIntro}
            />
            {localError && (
              <p role="alert" className="text-glow-magenta text-sm">
                {localError}
              </p>
            )}
            <div className="flex justify-between">
              <NeonButton
                variant="ghost"
                onClick={() => setStep(2)}
                type="button"
              >
                {strings.setup.back}
              </NeonButton>
              <NeonButton onClick={handleConfirmMnemonic}>
                {strings.setup.finish}
              </NeonButton>
            </div>
          </section>
        )}
      </div>
    </main>
  );
}

export default Setup;
