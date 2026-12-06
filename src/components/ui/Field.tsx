"use client";
import React, { createContext, useContext, useId } from "react";
import { cn } from "./cn";

/**
 * Label + control + hint/error, wired for screen readers (label htmlFor, aria-describedby, aria-invalid).
 * Inputs are 16 px on phones so iOS Safari does not zoom in, 14 px from `sm`.
 */
const control =
  "w-full min-w-0 h-11 px-3.5 rounded-xl border border-input bg-card text-base sm:text-sm text-foreground placeholder:text-muted-foreground transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:border-transparent aria-[invalid=true]:border-danger disabled:opacity-60 disabled:bg-subtle";

const FieldCtx = createContext<{ id: string; describedBy?: string; invalid: boolean } | null>(null);

export function Field({
  label,
  hint,
  error,
  required,
  children,
  className,
}: {
  label: string;
  hint?: React.ReactNode;
  error?: string | null;
  required?: boolean;
  children: React.ReactNode;
  className?: string;
}) {
  const id = useId();
  const msgId = `${id}-msg`;
  const hasMsg = Boolean(error || hint);
  return (
    <FieldCtx.Provider value={{ id, describedBy: hasMsg ? msgId : undefined, invalid: Boolean(error) }}>
      <div className={cn("space-y-1.5 min-w-0", className)}>
        <label htmlFor={id} className="block text-xs font-medium text-foreground">
          {label}
          {required && <span className="text-danger" aria-hidden> *</span>}
        </label>
        {children}
        {error ? (
          <p id={msgId} role="alert" className="text-xs font-medium text-danger">
            {error}
          </p>
        ) : hint ? (
          <p id={msgId} className="text-xs text-muted-foreground">
            {hint}
          </p>
        ) : null}
      </div>
    </FieldCtx.Provider>
  );
}

function useFieldProps<T extends { id?: string; "aria-describedby"?: string; "aria-invalid"?: any }>(props: T): T {
  const ctx = useContext(FieldCtx);
  if (!ctx) return props;
  return {
    ...props,
    id: props.id ?? ctx.id,
    "aria-describedby": props["aria-describedby"] ?? ctx.describedBy,
    "aria-invalid": props["aria-invalid"] ?? (ctx.invalid || undefined),
  };
}

export const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...rest }, ref) {
  return <input ref={ref} className={cn(control, className)} {...useFieldProps(rest)} />;
});
export const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(function Select({ className, ...rest }, ref) {
  return <select ref={ref} className={cn(control, "pr-8", className)} {...useFieldProps(rest)} />;
});
export const Textarea = React.forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...rest }, ref) {
  return <textarea ref={ref} className={cn(control, "h-auto min-h-[96px] py-2.5", className)} {...useFieldProps(rest)} />;
});
