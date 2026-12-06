import React from "react";
import { cn } from "./cn";

/** design.md section 7. Sizes: sm 36 px (dense desktop rows), md 44 px (default, phones), lg 56 px (driver / main action). */
const VARIANTS = {
  primary: "bg-primary text-primary-foreground hover:bg-primary/90",
  success: "bg-success text-white dark:text-black hover:bg-success/90",
  danger: "bg-danger text-white dark:text-black hover:bg-danger/90",
  secondary: "bg-card border border-border text-foreground hover:bg-subtle",
  ghost: "text-foreground hover:bg-subtle",
} as const;
const SIZES = {
  sm: "h-9 px-3 text-xs rounded-xl",
  md: "h-11 px-4 text-sm rounded-xl",
  lg: "h-14 px-5 text-base rounded-2xl",
} as const;

/** Classes of a Button, for elements that must stay links or labels (see LinkButton). */
export function buttonClasses({ variant = "primary", size = "md", block, className }: { variant?: keyof typeof VARIANTS; size?: keyof typeof SIZES; block?: boolean; className?: string } = {}) {
  return cn(BASE, VARIANTS[variant], SIZES[size], block && "w-full", className);
}

const BASE =
  "inline-flex items-center justify-center gap-2 font-semibold whitespace-nowrap select-none transition-[background-color,transform] duration-150 active:scale-[0.98] disabled:opacity-50 disabled:pointer-events-none aria-disabled:opacity-50 aria-disabled:pointer-events-none min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: keyof typeof VARIANTS;
  size?: keyof typeof SIZES;
  block?: boolean;
  /** Shows a spinner, disables the button and tells screen readers it is busy. */
  loading?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", size = "md", block, loading, className, disabled, children, type = "button", ...rest },
  ref
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={buttonClasses({ variant, size, block, className })}
      {...rest}
    >
      {loading && <span aria-hidden className="w-4 h-4 rounded-full border-2 border-current border-t-transparent animate-spin shrink-0" />}
      {children}
    </button>
  );
});

/** Icon-only button. `label` is required: it is the accessible name and the tooltip. 44 px target by default. */
export const IconButton = React.forwardRef<
  HTMLButtonElement,
  Omit<ButtonProps, "children" | "block"> & { label: string; icon: React.ReactNode }
>(function IconButton({ label, icon, size = "md", variant = "ghost", className, ...rest }, ref) {
  const box = size === "sm" ? "w-9 px-0" : size === "lg" ? "w-14 px-0" : "w-11 px-0";
  return (
    <Button ref={ref} aria-label={label} title={label} size={size} variant={variant} className={cn(box, className)} {...rest}>
      <span aria-hidden className="inline-flex">{icon}</span>
    </Button>
  );
});
