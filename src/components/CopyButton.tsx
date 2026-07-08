import { useEffect, useRef, useState } from "react";
import { Copy } from "lucide-react";

import { onVaultClipboardCleared } from "../lib/tauri";
import { strings } from "../strings";
import { useSessionStore } from "../store/session";
import { IconButton } from "./IconButton";

// CopyButton — reusable copy control with auto-clear feedback.
//
// Renders as an <IconButton> with a lucide-react Copy icon. Three states
// (idle/copied/error) are communicated via the aria-label, not visible text.
// The border colour (tone) shifts on state change for visual feedback.
//
// Accepts an optional `title` for native tooltip (AD-09 — used for login
// copy icon disambiguation).
//
// Behaviour (copy onClick, auto-clear, "Copiado" feedback) is IDENTICAL
// to the pre-icon version — only the visual representation changed.

type CopyStatus = "idle" | "copied" | "error";

export interface CopyButtonProps {
  /** Async copy action. Called on every click. */
  onCopy: () => Promise<void> | void;
  /** Optional aria-label; defaults to the copy string. */
  ariaLabel?: string;
  /** Optional native HTML title for tooltip disambiguation (AD-09). */
  title?: string;
}

export function CopyButton({ onCopy, ariaLabel, title }: CopyButtonProps) {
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
        : ariaLabel ?? strings.copy.aria;

  const tone =
    status === "copied"
      ? "border-cyber-neon text-cyber-neon shadow-neon"
      : status === "error"
        ? "border-cyber-magenta text-cyber-magenta hover:shadow-magenta"
        : "border-cyber-neon/40 text-cyber-neon hover:shadow-neon";

  return (
    <IconButton
      icon={<Copy className="h-4 w-4" />}
      aria-label={label}
      title={title}
      variant="ghost"
      size="sm"
      onClick={() => void handleClick()}
      className={tone}
    />
  );
}

export default CopyButton;
