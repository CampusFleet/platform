"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Mail } from "lucide-react";
import { Alert, Button } from "@/components/ui";
import { OtpInput } from "./OtpInput";

/** Must match the code lifetime in src/app/api/auth/send-otp/route.ts (10 minutes). */
export const OTP_TTL_MS = 10 * 60 * 1000;
/** Wait after each send before "Resend code" is enabled again. */
export const RESEND_COOLDOWN_MS = 30 * 1000;
const CODE_LENGTH = 6;
const emptyCode = () => Array.from({ length: CODE_LENGTH }, () => "");

/** 90_000 → "1:30". Negative values show as 0:00. */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

export type SendResult = { success: boolean; message: string; retryAfterSeconds?: number };

/**
 * Email code step shared by the login page and AuthModal: code field (paste/autofill),
 * auto-submit at 6 digits with a double-submit guard, expiry countdown, resend with cooldown
 * and rate-limit handling. Callers keep their own verify/send logic.
 */
export function OtpCodeStep({
  email,
  sentAt,
  onVerify,
  onResend,
  onResent,
  onChangeEmail,
  submitLabel = "Verify and continue",
}: {
  email: string;
  /** Time (ms) the current code was sent. */
  sentAt: number;
  /** Resolve `null` on success, or the error message to show. */
  onVerify: (code: string) => Promise<string | null>;
  onResend: () => Promise<SendResult>;
  /** Called after a successful resend with the new send time. */
  onResent: (at: number) => void;
  onChangeEmail: () => void;
  submitLabel?: string;
}) {
  const [otp, setOtp] = useState<string[]>(emptyCode);
  const [verifying, setVerifying] = useState(false);
  const [resending, setResending] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [resendError, setResendError] = useState<string | null>(null);
  const [resendNotice, setResendNotice] = useState<string | null>(null);
  const [blockedUntil, setBlockedUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const inFlight = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  const expiresIn = sentAt + OTP_TTL_MS - now;
  const expired = expiresIn <= 0;
  const resendIn = Math.max(sentAt + RESEND_COOLDOWN_MS, blockedUntil) - now;

  const submit = useCallback(
    async (code: string) => {
      if (inFlight.current) return; // auto-submit and the button can fire together
      if (code.length < CODE_LENGTH) {
        setCodeError("Enter all 6 digits.");
        inputRef.current?.focus();
        return;
      }
      inFlight.current = true;
      setVerifying(true);
      setCodeError(null);
      try {
        const error = await onVerify(code);
        if (error) {
          setCodeError(error);
          setOtp(emptyCode());
          inputRef.current?.focus();
        }
      } catch (err: any) {
        setCodeError(err?.message || "Could not check the code. Try again.");
        setOtp(emptyCode());
        inputRef.current?.focus();
      } finally {
        inFlight.current = false;
        setVerifying(false);
      }
    },
    [onVerify]
  );

  const handleChange = (next: string[]) => {
    setOtp(next);
    if (codeError) setCodeError(null);
    const code = next.join("");
    if (code.length === CODE_LENGTH) void submit(code);
  };

  const handleResend = async () => {
    if (resending || resendIn > 0) return;
    setResending(true);
    setResendError(null);
    setResendNotice(null);
    try {
      const res = await onResend();
      if (res.success) {
        const at = Date.now();
        onResent(at);
        setNow(at);
        setOtp(emptyCode());
        setCodeError(null);
        setResendNotice("We sent a new code. Earlier codes no longer work.");
        inputRef.current?.focus();
      } else {
        setResendError(res.message);
        if (res.retryAfterSeconds) setBlockedUntil(Date.now() + res.retryAfterSeconds * 1000);
      }
    } catch (err: any) {
      setResendError(err?.message || "Could not send a new code.");
    } finally {
      setResending(false);
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit(otp.join(""));
      }}
      className="space-y-5"
      noValidate
    >
      <div className="flex items-center gap-3 rounded-2xl bg-card border border-border p-3 min-w-0">
        <span aria-hidden className="w-10 h-10 rounded-full bg-brand-50 dark:bg-brand-950 text-primary flex items-center justify-center shrink-0">
          <Mail className="w-5 h-5" />
        </span>
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">Code sent to</p>
          <p className="text-sm font-semibold text-foreground truncate">{email}</p>
        </div>
      </div>

      <OtpInput
        value={otp}
        onChange={handleChange}
        autoFocus
        readOnly={verifying}
        inputRef={inputRef}
        error={codeError}
        hint={
          expired ? (
            <span className="text-warning font-medium">This code has expired. Send a new code.</span>
          ) : (
            <span className="tabular-nums">Code expires in {formatCountdown(expiresIn)}</span>
          )
        }
      />

      {resendError && <Alert tone="danger">{resendError}</Alert>}
      {resendNotice && !resendError && <Alert tone="success">{resendNotice}</Alert>}

      <div className="space-y-2">
        <Button type="submit" block size="lg" loading={verifying}>
          {verifying ? "Checking code…" : submitLabel}
        </Button>
        <Button
          variant="secondary"
          block
          onClick={handleResend}
          loading={resending}
          disabled={resendIn > 0}
        >
          <span className="tabular-nums">
            {resending ? "Sending…" : resendIn > 0 ? `Resend code in ${formatCountdown(resendIn)}` : "Resend code"}
          </span>
        </Button>
        <Button variant="ghost" block onClick={onChangeEmail} disabled={verifying}>
          Use a different email
        </Button>
      </div>
    </form>
  );
}
