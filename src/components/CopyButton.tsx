import { useEffect, useRef, useState } from "react";

import { onVaultClipboardCleared } from "../lib/tauri";
import { strings } from "../strings";
import { useSessionStore } from "../store/session";

// CopyButton — reusable copy control with auto-clear feedback.
//
// Use cases:
//   - Item field copy (Editor → FieldRow): pass an async `onCopy` that calls
//     `copy_field`. The backend emits `vault://clipboard-cleared` when the
//     guarded auto-clear fires, and this component resets to "Copiar".
//   - Generator copy: pass an `onCopy` that writes to the browser clipboard.
//     No backend event fires, so a local fallback timer resets the state.
//
// The button surfaces three states: idle ("Copiar"), success ("Copiado"),
// and error ("Error"). Errors are transient and reset on the next click.

type CopyStatus = "idle" | "copied" | "error";

export interface CopyButtonProps {
  /** Async copy action. Called on every click. */
  onCopy: () => Promise<void> | void;
  /** Optional aria-label; defaults to the copy string. */
  ariaLabel?: string;
}

export function CopyButton({ onCopy, ariaLabel }: CopyButtonProps) {
  const [status, setStatus] = useState<CopyStatus>("idle");
  const clearAfterSecs = useSessionStore((s) => s.config.clipboard_clear_secs);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  function resetTimer() {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }

  function scheduleReset(ms: number) {
    resetTimer();
    timerRef.current = setTimeout(() => setStatus("idle"), ms);
  }

  async function handleClick() {
    resetTimer();
    setStatus("idle");
    try {
      await onCopy();
      setStatus("copied");
      // Fallback reset: if no backend clipboard-cleared event arrives (e.g.
      // generator copy via browser clipboard), reset after the configured
      // auto-clear window so the button doesn't stay stuck on "Copiado".
      scheduleReset(clearAfterSecs * 1000);
    } catch {
      setStatus("error");
      scheduleReset(2000);
    }
  }

  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let cancelled = false;
    onVaultClipboardCleared(() => {
      resetTimer();
      setStatus("idle");
    })
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .catch(() => {
        // Not running inside Tauri (e.g. vitest jsdom) — ignore.
      });
    return () => {
      cancelled = true;
      resetTimer();
      unlisten?.();
    };
  }, []);

  const label =
    status === "copied"
      ? strings.copy.copied
      : status === "error"
        ? strings.copy.error
        : strings.copy.copy;

  const tone =
    status === "copied"
      ? "border-cyber-neon text-cyber-neon shadow-neon"
      : status === "error"
        ? "border-cyber-magenta text-cyber-magenta hover:shadow-magenta"
        : "border-cyber-neon/40 text-cyber-neon hover:shadow-neon";

  return (
    <button
      type="button"
      onClick={() => void handleClick()}
      className={`shrink-0 border bg-cyber-panel/70 px-3 text-xs uppercase tracking-widest transition-all ${tone}`}
      aria-label={ariaLabel ?? strings.copy.aria}
    >
      {label}
    </button>
  );
}

export default CopyButton;
