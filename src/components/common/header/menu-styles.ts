/** Shared classes for the header pop-overs and drawer (design.md v2 tokens, 44 px rows, visible focus). */
export const focusRing =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";

export const menuPanel =
  "absolute right-2 sm:right-0 top-full mt-2 z-50 bg-card text-foreground rounded-2xl border border-border shadow-lg animate-in fade-in zoom-in-95 duration-150";

export const menuRow = `flex w-full min-h-11 items-center gap-3 px-3 rounded-xl text-sm font-medium text-foreground text-left hover:bg-subtle transition-colors disabled:opacity-60 ${focusRing}`;

export const menuIcon = "w-5 h-5 shrink-0 text-muted-foreground";
