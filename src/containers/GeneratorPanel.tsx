import { useState } from "react";
import { Check, Copy, RefreshCw } from "lucide-react";

import { NeonButton } from "../components/NeonButton";
import { generatePassword } from "../lib/tauri";
import { strings } from "../strings";
import type { PasswordGenOptions } from "../types";

// GeneratorPanel — password generator UI (password-generator spec).
//
// Opened inline from the Editor next to a Login password field. Controls:
//   - Length slider (8-64, default 20 per spec "sensible defaults").
//   - 4 character-class toggles: minúsculas / mayúsculas / números / símbolos
//     (all on by default).
//   - "Generar" → calls `generate_password` with the current options.
//   - Generated password display + "Usar" (fills the Editor's password field)
//     + "Copiar" (only when `onCopy` is provided — Unit 7 wires clipboard).
//
// The "Generar" button is disabled when all four toggles are off (the backend
// would reject with `NoClassesEnabled`; disabling up-front gives better UX).
// The backend enforces at-least-one-char-per-enabled-class — the UI just
// forwards the toggles.

export interface GeneratorPanelProps {
  /** Fills the Editor's password field with the generated value. */
  onUse: (password: string) => void;
  /**
   * Copy slot — wired in Unit 7. When absent, no Copiar button renders.
   * The generator password is not yet persisted, so the copy action uses the
   * browser clipboard (no backend auto-clear event).
   */
  onCopy?: (password: string) => Promise<void> | void;
}

const DEFAULTS: PasswordGenOptions = {
  length: 20,
  lower: true,
  upper: true,
  digits: true,
  symbols: true,
};

const MIN_LENGTH = 8;
const MAX_LENGTH = 64;

export function GeneratorPanel({ onUse, onCopy }: GeneratorPanelProps) {
  const [opts, setOpts] = useState<PasswordGenOptions>(DEFAULTS);
  const [generated, setGenerated] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const noneEnabled = !(opts.lower || opts.upper || opts.digits || opts.symbols);

  function resetCopiedAfter(ms: number) {
    setTimeout(() => setCopied(false), ms);
  }

  function setOpt<K extends keyof PasswordGenOptions>(
    key: K,
    value: PasswordGenOptions[K],
  ) {
    setOpts((prev) => ({ ...prev, [key]: value }));
  }

  async function handleGenerate() {
    setBusy(true);
    setError(null);
    try {
      const pw = await generatePassword(opts);
      setGenerated(pw);
    } catch {
      setError(strings.generator.error);
      setGenerated(null);
    } finally {
      setBusy(false);
    }
  }

  const toggles = [
    ["lower", strings.generator.lowercase],
    ["upper", strings.generator.uppercase],
    ["digits", strings.generator.numbers],
    ["symbols", strings.generator.symbols],
  ] as const;

  return (
    <div className="mt-2 border border-cyber-purple/30 bg-cyber-panel/40 p-4 font-mono">
      <p className="text-xs uppercase tracking-widest text-cyber-purple/80">
        {strings.generator.title}
      </p>

      <div className="mt-3 flex items-center gap-3">
        <label
          htmlFor="gen-length"
          className="text-xs uppercase tracking-widest text-cyber-neon/70"
        >
          {strings.generator.length}: {opts.length}
        </label>
        <input
          id="gen-length"
          type="range"
          min={MIN_LENGTH}
          max={MAX_LENGTH}
          value={opts.length}
          onChange={(e) => setOpt("length", Number(e.target.value))}
          className="flex-1 accent-cyber-neon"
        />
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
        {toggles.map(([key, label]) => (
          <label
            key={key}
            className="flex items-center gap-2 text-cyber-neon/80"
          >
            <input
              type="checkbox"
              checked={opts[key]}
              onChange={(e) => setOpt(key, e.target.checked)}
              className="accent-cyber-neon"
            />
            {label}
          </label>
        ))}
      </div>

      <div className="mt-3 flex gap-2">
        <NeonButton
          variant="primary"
          onClick={handleGenerate}
          disabled={busy || noneEnabled}
        >
          <RefreshCw className="h-4 w-4" />
          {strings.generator.generate}
        </NeonButton>
      </div>

      {error && (
        <p role="alert" className="mt-2 text-glow-magenta text-xs">
          {error}
        </p>
      )}

      {generated && (
        <div className="mt-3 flex flex-col gap-2">
          <code className="break-all border border-cyber-neon/30 bg-cyber-bg/60 px-3 py-2 text-sm text-glow-cyan">
            {generated}
          </code>
          <div className="flex gap-2">
            <NeonButton variant="primary" onClick={() => onUse(generated)}>
              <Check className="h-4 w-4" />
              {strings.generator.use}
            </NeonButton>
            {onCopy && (
              <NeonButton
                variant="ghost"
                onClick={() => {
                  Promise.resolve()
                    .then(() => onCopy(generated))
                    .then(() => {
                      setCopied(true);
                      resetCopiedAfter(2000);
                    })
                    .catch(() => {
                      setCopied(false);
                    });
                }}
              >
                {copied ? (
                  <Check className="h-4 w-4" />
                ) : (
                  <Copy className="h-4 w-4" />
                )}
                {copied ? strings.copy.copied : strings.generator.copy}
              </NeonButton>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export default GeneratorPanel;
