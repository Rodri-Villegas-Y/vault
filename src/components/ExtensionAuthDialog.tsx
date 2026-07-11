import { useState } from "react";
import { strings } from "../strings";
import { NeonButton } from "./NeonButton";

/**
 * Authorization dialog shown when the browser extension requests credential
 * access for a domain that hasn't been authorized in the current session.
 *
 * Props:
 *  - hostname: The domain requesting access (e.g., "github.com").
 *  - itemTitle: Title of the Login item being accessed.
 *  - onAuthorize: Called with the entered PIN when the user clicks "Autorizar".
 *  - onCancel: Called when the user dismisses the dialog.
 *  - error: Optional error message to display (wrong PIN, no PIN configured, etc.).
 */
export interface ExtensionAuthDialogProps {
  hostname: string;
  itemTitle: string;
  onAuthorize: (pin: string) => void;
  onCancel: () => void;
  error?: string | null;
  loading?: boolean;
}

export function ExtensionAuthDialog({
  hostname,
  itemTitle,
  onAuthorize,
  onCancel,
  error,
  loading,
}: ExtensionAuthDialogProps) {
  const [pin, setPin] = useState("");

  const canSubmit = pin.length >= 4 && pin.length <= 6 && /^\d+$/.test(pin);

  const handleSubmit = () => {
    if (!canSubmit || loading) return;
    onAuthorize(pin);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") handleSubmit();
    if (e.key === "Escape") onCancel();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
      onClick={(e) => {
        // Close on backdrop click only
        if (e.target === e.currentTarget) onCancel();
      }}
      onKeyDown={handleKeyDown}
    >
      <div className="mx-4 w-full max-w-md rounded border border-cyber-neon/30 bg-cyber-panel p-6 shadow-neon">
        <h2 className="mb-1 font-mono text-lg font-bold uppercase tracking-widest text-glow-cyan">
          {strings.extAuth.title}
        </h2>

        <p className="mb-4 font-mono text-sm text-cyber-neon/80">
          {strings.extAuth.message(itemTitle, hostname)}
        </p>

        {/* PIN input */}
        <label className="mb-1 block font-mono text-xs uppercase tracking-widest text-cyber-neon/70">
          {strings.extAuth.pinLabel}
        </label>
        <input
          type="password"
          inputMode="numeric"
          autoComplete="off"
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
          placeholder={strings.extAuth.pinPlaceholder}
          maxLength={6}
          disabled={loading}
          autoFocus
          data-testid="ext-auth-pin-input"
          className="mb-4 w-full border border-cyber-neon/30 bg-cyber-bg px-4 py-3 font-mono text-lg tracking-[0.3em] text-cyber-neon/90 placeholder:text-cyber-neon/20 focus:border-cyber-neon focus:outline-none disabled:opacity-50"
        />

        {/* Error message */}
        {error && (
          <p
            role="alert"
            data-testid="ext-auth-error"
            className="mb-4 font-mono text-sm text-glow-magenta"
          >
            {error}
          </p>
        )}

        {/* Buttons */}
        <div className="flex justify-end gap-3">
          <NeonButton
            variant="ghost"
            onClick={onCancel}
            disabled={loading}
            data-testid="ext-auth-cancel"
          >
            {strings.extAuth.cancel}
          </NeonButton>
          <NeonButton
            variant="primary"
            onClick={handleSubmit}
            disabled={!canSubmit || loading}
            data-testid="ext-auth-authorize"
          >
            {loading ? "…" : strings.extAuth.authorize}
          </NeonButton>
        </div>
      </div>
    </div>
  );
}

export default ExtensionAuthDialog;
