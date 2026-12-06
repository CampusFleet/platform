"use client";

import React from "react";
import { Field, Input } from "@/components/ui";

/**
 * One-time code entry as a single field (design.md section 8, WCAG 3.3.8):
 * accepts paste and SMS/email autofill (`autocomplete="one-time-code"`), digits only.
 * Keeps the caller's `string[]` state shape so verify handlers stay unchanged.
 */
export function OtpInput({
  value,
  onChange,
  length = 6,
  label = "6-digit code",
  hint,
  error,
  autoFocus,
  readOnly,
  inputRef,
}: {
  value: string[];
  onChange: (next: string[]) => void;
  length?: number;
  label?: string;
  hint?: React.ReactNode;
  error?: string | null;
  autoFocus?: boolean;
  /** Read-only (not disabled) while verifying, so focus can return to the field right after. */
  readOnly?: boolean;
  inputRef?: React.Ref<HTMLInputElement>;
}) {
  const joined = value.join("");
  return (
    <Field label={label} hint={hint} error={error}>
      <Input
        ref={inputRef}
        readOnly={readOnly}
        enterKeyHint="go"
        type="text"
        name="one-time-code"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]*"
        maxLength={length}
        autoFocus={autoFocus}
        value={joined}
        onChange={(e) => {
          const digits = e.target.value.replace(/\D/g, "").slice(0, length);
          onChange(Array.from({ length }, (_, i) => digits[i] ?? ""));
        }}
        className="h-14 text-center font-mono text-2xl font-bold tracking-[0.5em] tabular-nums"
        placeholder={"·".repeat(length)}
      />
    </Field>
  );
}

/** Google "G" mark for the sign-in button (decorative). */
export function GoogleMark({ className = "w-5 h-5" }: { className?: string }) {
  return (
    <svg aria-hidden className={className} viewBox="0 0 24 24">
      <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z" />
      <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.25v3.15C3.26 21.36 7.35 24 12 24Z" />
      <path fill="#FBBC05" d="M5.28 14.27c-.25-.72-.38-1.49-.38-2.27s.13-1.55.38-2.27V6.58H1.25C.45 8.18 0 9.98 0 12s.45 3.82 1.25 5.42l4.03-3.15Z" />
      <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.35 0 3.26 2.64 1.25 6.58l4.03 3.15c.95-2.83 3.6-4.98 6.72-4.98Z" />
    </svg>
  );
}
