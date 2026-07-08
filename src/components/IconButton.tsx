import type { ButtonHTMLAttributes, ReactNode } from "react";

// IconButton — reusable icon-only button for lucide-react icon affordances.
//
// AD-02: single wrapper for icon buttons across the app. Always requires a
// Spanish aria-label (spec hard-requirement). Supports native HTML title for
// tooltips (AD-09). Variant/size classes mirror NeonButton's cyberpunk palette.
//
// Use <IconButton icon={<LucideIcon className="h-4 w-4" />} aria-label="..." />
// at the call site. Icon size is controlled by the caller via the icon's
// className, not by this primitive.

export type IconVariant = "primary" | "danger" | "ghost";

export interface IconButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** lucide-react icon node. */
  icon: ReactNode;
  /** Always-Spanish aria-label (spec hard-requirement). */
  "aria-label": string;
  /** Optional native HTML title attribute (used for login copy tooltips — AD-09). */
  title?: string;
  variant?: IconVariant;
  size?: "sm" | "md";
  disabled?: boolean;
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
}

const VARIANT_CLASSES: Record<IconVariant, string> = {
  primary:
    "border-cyber-neon/60 text-cyber-neon hover:shadow-neon hover:border-cyber-neon",
  danger:
    "border-cyber-magenta/60 text-cyber-magenta hover:shadow-magenta hover:border-cyber-magenta",
  ghost:
    "border-cyber-purple/50 text-cyber-purple hover:shadow-purple hover:border-cyber-purple",
};

const SIZE_CLASSES: Record<string, string> = {
  sm: "h-7 w-7",
  md: "h-9 w-9",
};

export function IconButton({
  icon,
  variant = "primary",
  size = "md",
  disabled,
  onClick,
  className = "",
  ...rest
}: IconButtonProps) {
  const base =
    "relative inline-flex items-center justify-center border bg-cyber-panel/70 transition-all duration-150 active:translate-y-px disabled:cursor-not-allowed disabled:opacity-40";

  return (
    <button
      type="button"
      className={`${base} ${SIZE_CLASSES[size]} ${VARIANT_CLASSES[variant]} ${className}`.trim()}
      disabled={disabled}
      onClick={onClick}
      {...rest}
    >
      {icon}
    </button>
  );
}

export default IconButton;
