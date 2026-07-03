import type { ButtonHTMLAttributes, ReactNode } from "react";

// NeonButton — reusable cyberpunk button.
//
// Presentational component (no business logic). Three variants map to the
// cyberpunk palette declared in tailwind.config.ts + index.css:
//   - primary  → cyan neon (default action: Desbloquear, Continuar)
//   - danger   → magenta neon (destructive: Cancelar, Borrar)
//   - ghost    → purple outline (secondary: Volver)
//
// The neon border + glow come from CSS custom properties (--glow-cyan etc.)
// set on :root. On hover the glow intensifies; on active the button scales
// down 1px for a tactile "press" feel. Keyboard focus uses the global
// :focus-visible neon ring from index.css (no extra work here).

export type NeonVariant = "primary" | "danger" | "ghost";

export interface NeonButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: NeonVariant;
  children: ReactNode;
}

const VARIANT_CLASSES: Record<NeonVariant, string> = {
  primary:
    "border-cyber-neon/60 text-cyber-neon hover:shadow-neon hover:border-cyber-neon",
  danger:
    "border-cyber-magenta/60 text-cyber-magenta hover:shadow-magenta hover:border-cyber-magenta",
  ghost:
    "border-cyber-purple/50 text-cyber-purple hover:shadow-purple hover:border-cyber-purple",
};

export function NeonButton({
  variant = "primary",
  className = "",
  children,
  disabled,
  ...rest
}: NeonButtonProps) {
  const base =
    "relative inline-flex items-center justify-center gap-2 border bg-cyber-panel/70 px-5 py-2 font-mono text-sm uppercase tracking-[0.2em] transition-all duration-150 active:translate-y-px disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:shadow-none";
  return (
    <button
      className={`${base} ${VARIANT_CLASSES[variant]} ${className}`}
      disabled={disabled}
      {...rest}
    >
      {children}
    </button>
  );
}

export default NeonButton;
