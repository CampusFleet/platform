import { cn } from "@/components/ui";

/**
 * Class names for a `Link` / `<a>` that must look like the kit `Button` (the kit has no link variant yet).
 * Keep in sync with src/components/ui/Button.tsx.
 */
const base =
  "inline-flex items-center justify-center gap-2 font-semibold whitespace-nowrap select-none transition-[background-color,transform] duration-150 active:scale-[0.98] min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";
const variants = {
  primary: "bg-primary text-primary-foreground hover:bg-primary/90",
  secondary: "bg-card border border-border text-foreground hover:bg-subtle",
  ghost: "text-foreground hover:bg-subtle",
} as const;
const sizes = {
  md: "h-11 px-4 text-sm rounded-xl",
  lg: "h-14 px-5 text-base rounded-2xl",
} as const;

export function linkButton({
  variant = "primary",
  size = "md",
  block,
  className,
}: { variant?: keyof typeof variants; size?: keyof typeof sizes; block?: boolean; className?: string } = {}) {
  return cn(base, variants[variant], sizes[size], block && "w-full", className);
}

/**
 * Fixed action bar in thumb reach: above the bottom nav on phones (safe-area aware), bottom of the
 * viewport from `md` where the bottom nav is hidden. Pair with `THUMB_BAR_SPACER` at the end of the page.
 */
export const THUMB_BAR =
  "fixed inset-x-0 z-30 bottom-[calc(env(safe-area-inset-bottom)+5rem)] md:bottom-4 px-4 pointer-events-none";
export const THUMB_BAR_INNER =
  "pointer-events-auto max-w-xl mx-auto flex gap-2 p-2 rounded-2xl bg-card border border-border shadow-sm";
export const THUMB_BAR_SPACER = "h-20 md:h-16";
