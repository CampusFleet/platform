"use client";

import React, { useState } from "react";
import { store } from "@/lib/client-store";
import { replaceLocation } from "@/lib/client/auth-navigation";
import { authService } from "@/lib/auth-service";
import { UserRole } from "@/lib/types";
import { CheckCircle2, ArrowRight } from "lucide-react";
import { Alert, Button, Field, Input, Sheet } from "@/components/ui";
import { GoogleMark } from "./OtpInput";
import { OtpCodeStep } from "./OtpCodeStep";

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialRole?: UserRole;
}

export function AuthModal({ isOpen, onClose, initialRole = "student" }: AuthModalProps) {
  const [role, setRole] = useState<UserRole>(initialRole);
  const [authStep, setAuthStep] = useState<"SELECT" | "EMAIL_OTP" | "SUCCESS">("SELECT");
  const [email, setEmail] = useState("");
  const [codeSentAt, setCodeSentAt] = useState(0);
  const [isLoading, setIsLoading] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleGoogleLogin = async () => {
    setIsLoading(true);
    setErrorMessage(null);
    try {
      const result = await authService.signInWithGoogle();
      if (!result.success) {
        setErrorMessage(result.message || "Google Sign-In is unavailable. Please use Email OTP.");
      }
    } catch (err: any) {
      console.warn("Auth Exception:", err);
      setErrorMessage(err.message || "Failed to authenticate");
    } finally {
      setIsLoading(false);
    }
  };

  const handleSendOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || isSending) return;
    setIsSending(true);
    setErrorMessage(null);

    try {
      const res = await authService.sendOtp(email);
      if (res.success) {
        setCodeSentAt(Date.now());
        setAuthStep("EMAIL_OTP");
      } else {
        setErrorMessage(res.message);
      }
    } catch (err: any) {
      setErrorMessage(err.message || "Could not send the code. Try again.");
    } finally {
      setIsSending(false);
    }
  };

  /** Returns null on success, or the message to show under the code field. */
  const handleVerifyOtp = async (code: string): Promise<string | null> => {
    setErrorMessage(null);
    const res = await authService.verifyOtp(email, code);
    if (!res.success || !res.user) return res.message || "That code did not work. Try again.";
    const user = res.user;
    store.setCurrentUser(user);
    setAuthStep("SUCCESS");
    setTimeout(() => {
      onClose();
      setAuthStep("SELECT");
      replaceLocation(authService.getTargetRouteForRole(user.role));
    }, 700);
    return null;
  };

  return (
    <Sheet open={isOpen} onClose={onClose} title="Sign in to CampusFleet">
      <div className="space-y-4">
        {authStep === "SELECT" && <p className="text-sm text-muted-foreground">Use Google or a code sent to your email.</p>}

        {errorMessage && <Alert tone="danger">{errorMessage}</Alert>}

        {authStep === "SELECT" && (
          <div className="space-y-4">
            <Button variant="secondary" block onClick={handleGoogleLogin} loading={isLoading} disabled={isSending}>
              {!isLoading && <GoogleMark className="w-5 h-5" />}
              <span>Continue with Google</span>
            </Button>

            <div className="flex items-center gap-3 text-xs text-muted-foreground">
              <span className="h-px flex-1 bg-border" aria-hidden />
              <span>or use email</span>
              <span className="h-px flex-1 bg-border" aria-hidden />
            </div>

            <form onSubmit={handleSendOtp} className="space-y-3">
              <Field label="Email address">
                <Input
                  type="email"
                  name="email"
                  autoComplete="email"
                  inputMode="email"
                  autoCapitalize="none"
                  spellCheck={false}
                  enterKeyHint="send"
                  required
                  placeholder="name@gehu.ac.in"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                />
              </Field>
              <Button type="submit" block loading={isSending} disabled={!email || isLoading}>
                <span>{isSending ? "Sending code…" : "Send code"}</span>
                {!isSending && <ArrowRight aria-hidden className="w-4 h-4" />}
              </Button>
            </form>
          </div>
        )}

        {authStep === "EMAIL_OTP" && (
          <OtpCodeStep
            email={email}
            sentAt={codeSentAt}
            onVerify={handleVerifyOtp}
            onResend={() => authService.sendOtp(email)}
            onResent={setCodeSentAt}
            onChangeEmail={() => {
              setErrorMessage(null);
              setAuthStep("SELECT");
            }}
            submitLabel="Verify and sign in"
          />
        )}

        {authStep === "SUCCESS" && (
          <div role="status" className="text-center py-6 space-y-2">
            <div aria-hidden className="w-14 h-14 rounded-full bg-success-soft text-success flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <h3 className="text-base font-semibold text-foreground">Signed in</h3>
            <p className="text-sm text-muted-foreground">Opening your portal…</p>
          </div>
        )}
      </div>
    </Sheet>
  );
}
