import { forwardRef, type InputHTMLAttributes } from "react";

// NeonInput — cyberpunk-styled text/password input.
//
// Presentational companion to NeonButton. The neon border + glow-on-focus
// come from the global `:focus-visible` rule in index.css (cyan outline +
// box-shadow) plus a translucent panel background. `aria-invalid` swaps the
// border to magenta so validation errors are visible without a screen
// reader having to read the error text first.
//
// forwardRef so tests and parent screens can focus the input directly.

export interface NeonInputProps extends InputHTMLAttributes<HTMLInputElement> {
  /** Marks the field as failing validation → magenta border. */
  invalid?: boolean;
}

export const NeonInput = forwardRef<HTMLInputElement, NeonInputProps>(
  function NeonInput({ className = "", invalid = false, ...rest }, ref) {
    const base =
      "w-full border bg-cyber-panel/60 px-4 py-3 font-mono text-sm text-cyber-neon/90 placeholder:text-cyber-neon/30 transition-colors focus:outline-none";
    const tone = invalid
      ? "border-cyber-magenta/60 focus:border-cyber-magenta"
      : "border-cyber-neon/30 focus:border-cyber-neon";
    return (
      <input
        ref={ref}
        className={`${base} ${tone} ${className}`}
        aria-invalid={invalid || undefined}
        {...rest}
      />
    );
  },
);

export default NeonInput;
