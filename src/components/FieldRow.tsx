import { useState, type ReactNode } from "react";
import { Eye, EyeOff } from "lucide-react";

import { CopyButton } from "./CopyButton";
import { IconButton } from "./IconButton";
import { NeonInput } from "./NeonInput";

// FieldRow — reusable label + input row used by the Editor for every field.
//
// Responsibilities:
//   - Render a labeled input (or textarea when `multiline`).
//   - Mask sensitive fields (password, card number, CVV) by default with a
//     show/hide toggle. The spec wants sensitive values hidden unless the
//     user explicitly reveals them.
//   - Expose a copy slot (`onCopy`) wired in Unit 7 — when absent, no copy
//     button renders, so Unit 6 ships without clipboard plumbing.
//   - Expose a `trailing` slot for an inline action (the Editor uses it for
//     the password generator trigger button on the Login password row).
//
// Validation surface: `required` shows a marker; `invalid` swaps the border
// to magenta (delegated to NeonInput's `invalid` prop for single-line, and
// to `aria-invalid` for the textarea).

export interface FieldRowProps {
  label: string;
  fieldName: string;
  value: string;
  onChange: (value: string) => void;
  /** Mask the value and add a show/hide toggle (password / number / cvv). */
  sensitive?: boolean;
  /** Render a textarea instead of a single-line input (notes / content). */
  multiline?: boolean;
  /** Marks the field as required (renders a marker, sets aria-required). */
  required?: boolean;
  /** Marks the field as failing validation → magenta border. */
  invalid?: boolean;
  placeholder?: string;
  /** Copy slot — wired in Unit 7. When absent, no copy button renders. */
  onCopy?: () => Promise<void> | void;
  /** Extra node rendered inline after the input (e.g. generator trigger). */
  trailing?: ReactNode;
}

export function FieldRow({
  label,
  fieldName,
  value,
  onChange,
  sensitive = false,
  multiline = false,
  required = false,
  invalid = false,
  placeholder,
  onCopy,
  trailing,
}: FieldRowProps) {
  const [revealed, setRevealed] = useState(false);
  const masked = sensitive && !revealed;

  const common = {
    id: fieldName,
    value,
    placeholder,
    "aria-label": label,
    "aria-required": (required || undefined) as boolean | undefined,
    "aria-invalid": (invalid || undefined) as boolean | undefined,
  };

  const copyBelow = multiline && onCopy;

  return (
    <div className="flex flex-col gap-1">
      <label
        htmlFor={fieldName}
        className="flex items-center gap-2 text-xs uppercase tracking-widest text-cyber-neon/70"
      >
        {label}
        {required && <span className="text-cyber-magenta">*</span>}
      </label>
      <div className="flex items-stretch gap-2">
        {multiline ? (
          <textarea
            {...common}
            rows={Math.max(2, value.split("\n").length)}
            onChange={(e) => onChange(e.target.value)}
            className="w-full resize-none border border-cyber-neon/30 bg-cyber-panel/60 px-4 py-3 font-mono text-sm text-cyber-neon/90 placeholder:text-cyber-neon/30 focus:border-cyber-neon focus:outline-none"
          />
        ) : (
          <NeonInput
            {...common}
            invalid={invalid}
            type={masked ? "password" : "text"}
            className="flex-1"
            onChange={(e) => onChange(e.target.value)}
          />
        )}
        {sensitive && (
          <IconButton
            icon={revealed ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            aria-label={revealed ? "Ocultar" : "Mostrar"}
            title={revealed ? "Ocultar" : "Mostrar"}
            variant="ghost"
            size="sm"
            aria-pressed={revealed}
            onClick={() => setRevealed((r) => !r)}
          />
        )}
        {!copyBelow && onCopy && <CopyButton onCopy={onCopy} />}
        {!copyBelow && trailing}
      </div>
      {copyBelow && (
        <div className="flex items-stretch gap-2">
          <CopyButton onCopy={onCopy} />
          {trailing}
        </div>
      )}
    </div>
  );
}

export default FieldRow;
