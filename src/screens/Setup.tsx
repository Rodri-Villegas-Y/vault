import { useMemo, useState } from "react";

import { NeonButton } from "../components/NeonButton";
import { NeonInput } from "../components/NeonInput";
import { strings } from "../strings";
import { useSessionStore } from "../store/session";
import { useViewStore } from "../store/view";

// First-run setup flow (vault-setup spec).
//
// Single-step setup: master password ≥ 12 chars + matching confirmation.
// The product no longer generates or displays a BIP39 recovery phrase.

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
  const loading = useSessionStore((s) => s.loading);
  const error = useSessionStore((s) => s.error);
  const clearError = useSessionStore((s) => s.clearError);
  const navigate = useViewStore((s) => s.navigate);

  const [pw, setPw] = useState("");
  const [confirm, setConfirm] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);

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
    void setup(pw).then((result) => {
      if (result) {
        navigate("List");
      }
      // on failure the store surfaces the error via `error`
    });
  }

  return (
    <main className="scanlines relative flex min-h-screen flex-col items-center justify-center gap-6 bg-cyber-bg px-6 font-mono">
      <div className="panel relative z-10 w-full max-w-xl p-8">
        <h1 className="text-glow-cyan text-4xl font-bold tracking-widest">
          {strings.setup.title}
        </h1>
        <p className="mt-2 text-xs uppercase tracking-[0.3em] text-cyber-neon/60">
          {strings.setup.stepPassword}
        </p>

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
      </div>
    </main>
  );
}

export default Setup;
