import { useEffect, useRef, useState, type ReactNode } from "react";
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

/** How long the visible "Copiado" tooltip stays on screen after a copy. */
export const COPIED_TOOLTIP_MS = 2000;

export interface CopyButtonProps {
  /** Async copy action. Called on every click. */
  onCopy: () => Promise<void> | void;
  /** Optional aria-label; defaults to the copy string. */
  ariaLabel?: string;
  /** Optional native HTML title for tooltip disambiguation (AD-09). */
  title?: string;
  /** Optional icon describing what is copied; defaults to the generic Copy icon. */
  icon?: ReactNode;
}

export function CopyButton({ onCopy, ariaLabel, title, icon }: CopyButtonProps) {
  const [status, setStatus] = useState<CopyStatus>("idle");
  const [tooltipVisible, setTooltipVisible] = useState(false);
  const clearAfterSecs = useSessionStore((s) => s.config.clipboard_clear_secs);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tooltipTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  function hideTooltip() {
    if (tooltipTimerRef.current) {
      clearTimeout(tooltipTimerRef.current);
      tooltipTimerRef.current = null;
    }
    setTooltipVisible(false);
  }

  function showTooltip() {
    hideTooltip();
    setTooltipVisible(true);
    tooltipTimerRef.current = setTimeout(() => {
      tooltipTimerRef.current = null;
      setTooltipVisible(false);
    }, COPIED_TOOLTIP_MS);
  }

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
    hideTooltip();
    setStatus("idle");
    try {
      await onCopy();
      setStatus("copied");
      showTooltip();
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
      if (tooltipTimerRef.current) clearTimeout(tooltipTimerRef.current);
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
    <span className="relative inline-flex shrink-0">
      <IconButton
        icon={icon ?? <Copy className="h-4 w-4" />}
        aria-label={label}
        title={title}
        variant="ghost"
        size="sm"
        onClick={() => void handleClick()}
        className={tone}
      />
      {tooltipVisible ? (
        <span
          role="status"
          className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-1 -translate-x-1/2 whitespace-nowrap border border-cyber-neon bg-cyber-panel px-2 py-0.5 text-xs text-cyber-neon shadow-neon"
        >
          {strings.copy.copied}
        </span>
      ) : null}
    </span>
  );
}

export default CopyButton;
