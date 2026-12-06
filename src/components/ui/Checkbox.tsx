import React from "react";
import { cn } from "./cn";

/** Native checkbox with its label; the label row is the 44 px target. */
export const Checkbox = React.forwardRef<
  HTMLInputElement,
  Omit<React.InputHTMLAttributes<HTMLInputElement>, "type"> & { label: React.ReactNode; description?: React.ReactNode }
>(function Checkbox({ label, description, className, ...rest }, ref) {
  return (
    <label className={cn("flex items-start gap-3 min-h-11 py-2.5 cursor-pointer min-w-0", rest.disabled && "opacity-60 cursor-not-allowed", className)}>
      <input ref={ref} type="checkbox" className="mt-0.5 w-5 h-5 shrink-0 rounded accent-primary" {...rest} />
      <span className="min-w-0">
        <span className="block text-sm text-foreground">{label}</span>
        {description && <span className="block text-xs text-muted-foreground">{description}</span>}
      </span>
    </label>
  );
});
