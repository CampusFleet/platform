"use client";

import React, { useState } from "react";
import { store } from "@/lib/client-store";
import { replaceLocation } from "@/lib/client/auth-navigation";
import { authService } from "@/lib/auth-service";
import { UserRole } from "@/lib/types";
import { Mail, CheckCircle2, ArrowRight } from "lucide-react";
import { Alert, Button, Field, Input, Sheet } from "@/components/ui";
import { GoogleMark, OtpInput } from "./OtpInput";

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialRole?: UserRole;
}

export function AuthModal({ isOpen, onClose, initialRole = "student" }: AuthModalProps) {
  const [role, setRole] = useState<UserRole>(initialRole);
  const [authStep, setAuthStep] = useState<"SELECT" | "EMAIL_OTP" | "SUCCESS">("SELECT");
  const [email, setEmail] = useState("");
  const [otp, setOtp] = useState(["", "", "", "", "", ""]);
  const [generatedCodeHint, setGeneratedCodeHint] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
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
    if (!email) return;
    setIsLoading(true);
    setErrorMessage(null);

    try {
      const res = await authService.sendOtp(email);
      if (res.success) {
        setGeneratedCodeHint(null);
        setAuthStep("EMAIL_OTP");
      } else {
        setErrorMessage(res.message);
      }
    } catch (err: any) {
      setErrorMessage(err.message || "Failed to send passcode");
    } finally {
      setIsLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    const enteredOtp = otp.join("");
    if (enteredOtp.length < 6) {
      setErrorMessage("Please enter the complete 6-digit code");
      return;
    }

    setIsLoading(true);
    setErrorMessage(null);

    try {
      const res = await authService.verifyOtp(email, enteredOtp);
      if (res.success && res.user) {
        const user = res.user;
        store.setCurrentUser(user);
        setAuthStep("SUCCESS");
        setTimeout(() => {
          onClose();
          setAuthStep("SELECT");
          replaceLocation(authService.getTargetRouteForRole(user.role));
        }, 700);
      } else {
        setErrorMessage(res.message);
      }
    } catch (err: any) {
      setErrorMessage(err.message || "Invalid passcode.");
    } finally {
      setIsLoading(false);
    }
  };


  return (
    <Sheet open={isOpen} onClose={onClose} title="Sign in to CampusFleet">
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">Use Google or a code sent to your email.</p>

        {errorMessage && <Alert tone="danger">{errorMessage}</Alert>}

        {authStep === "SELECT" && (
          <div className="space-y-4">
            <Button variant="secondary" block onClick={handleGoogleLogin} disabled={isLoading}>
              <GoogleMark className="w-5 h-5" />
              <span>{isLoading ? "Signing in…" : "Continue with Google"}</span>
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
                  required
                  placeholder="name@gehu.ac.in"
                  value={email}
                  onChange={e => setEmail(e.target.value)}
                />
              </Field>
              <Button type="submit" block loading={isLoading} disabled={!email}>
                <span>Send code</span>
                <ArrowRight aria-hidden className="w-4 h-4" />
              </Button>
            </form>
          </div>
        )}

        {authStep === "EMAIL_OTP" && (
          <form onSubmit={handleVerifyOtp} className="space-y-4">
            <div className="flex items-center gap-3 rounded-xl bg-subtle p-3 min-w-0">
              <Mail aria-hidden className="w-5 h-5 shrink-0 text-primary" />
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground">Code sent to</p>
                <p className="text-sm font-semibold text-foreground truncate">{email}</p>
              </div>
            </div>

            <OtpInput value={otp} onChange={setOtp} autoFocus hint="Paste the code or let your phone fill it in." />

            <Button type="submit" block loading={isLoading}>
              {isLoading ? "Verifying…" : "Verify and sign in"}
            </Button>
            <Button variant="ghost" block onClick={() => setAuthStep("SELECT")}>
              Use a different email
            </Button>
          </form>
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
