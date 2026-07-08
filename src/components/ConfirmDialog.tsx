import { useEffect } from "react";
import { NeonButton } from "./NeonButton";

// ConfirmDialog — reusable cyberpunk modal for destructive-action confirmation.
//
// Used by the Editor for delete confirmation (item-management spec:
// "Delete note with confirmation"). Rendered as a fixed-position overlay with
// a centered panel; `role="dialog"` + `aria-modal` so screen readers announce
// it. The caller owns the open/close state and the confirm/cancel handlers.

export interface ConfirmDialogProps {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  // AD-07: Escape closes the dialog
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        onCancel();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-cyber-bg/80 px-6 font-mono"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="panel relative z-10 w-full max-w-sm p-8">
        <h2
          className="glitch text-2xl font-bold tracking-widest"
          data-text={title}
        >
          {title}
        </h2>
        <p className="mt-4 text-sm text-cyber-neon/80">{message}</p>
        <div className="mt-6 flex justify-between gap-3">
          <NeonButton variant="ghost" onClick={onCancel}>
            {cancelLabel}
          </NeonButton>
          <NeonButton variant="danger" onClick={onConfirm}>
            {confirmLabel}
          </NeonButton>
        </div>
      </div>
    </div>
  );
}

export default ConfirmDialog;
