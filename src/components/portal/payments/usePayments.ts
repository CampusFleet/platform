"use client";
import { useEffect, useRef, useState } from "react";
import { useToast } from "@/components/ui";
import { formatRupees } from "@/lib/fares/wallet-shared";

/**
 * Client side of "payment links only" (no webhook), fares plan F3–F5:
 * - useRazorpayReturn: on the page Razorpay sends the student back to, confirm the payment (verify-link);
 * - usePaymentSync: when a page opens, quietly ask the server to check the student's own unfinished links;
 * - startPayment: create a Razorpay link and open it.
 * Toasts only when something actually changed.
 */

export interface VerifyResult {
  success: boolean;
  purpose?: "PASS" | "WALLET_TOPUP" | "RIDE_PAYMENT" | "PASS_TOPUP";
  amountPaise?: number;
  activated?: boolean;
  ride?: "PAID" | "PENDING" | "RELEASED" | null;
  /** PASS_TOPUP: why the pass was not bought (the money stays in the wallet). */
  passError?: string | null;
  error?: string;
}

/** Message for a confirmed payment (shared by the return and the sync). */
export function paymentMessage(r: { purpose?: string; amountPaise?: number; activated?: boolean; ride?: string | null; passError?: string | null }): string {
  const amount = formatRupees(r.amountPaise || 0);
  if (r.purpose === "PASS_TOPUP") {
    return r.activated
      ? `Payment of ${amount} received. Your semester pass is active.`
      : `${amount} is in your wallet, but the pass was not bought. ${r.passError || "Try again from Plan."}`;
  }
  if (r.purpose === "WALLET_TOPUP") return `${amount} added to your wallet.`;
  if (r.purpose === "RIDE_PAYMENT") {
    if (r.ride === "PAID") return `Ride paid (${amount}). Your bus details are on My Commute.`;
    if (r.ride === "RELEASED") return `Booking had closed, so ${amount} is in your wallet for your next ride.`;
    return `${amount} is in your wallet.`;
  }
  return r.activated ? "Payment received. Your bus pass is active." : `Payment of ${amount} received.`;
}

export function useRazorpayReturn(onDone?: (r: VerifyResult) => void): { verifying: boolean } {
  const toast = useToast();
  const [verifying, setVerifying] = useState(false);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const paymentId = p.get("razorpay_payment_id");
    const linkId = p.get("razorpay_payment_link_id");
    const sig = p.get("razorpay_signature");
    if (!paymentId || !linkId || !sig) return;
    setVerifying(true);
    fetch("/api/payments/razorpay/verify-link", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        razorpay_payment_id: paymentId,
        razorpay_payment_link_id: linkId,
        razorpay_payment_link_reference_id: p.get("razorpay_payment_link_reference_id"),
        razorpay_payment_link_status: p.get("razorpay_payment_link_status"),
        razorpay_signature: sig,
      }),
    })
      .then((r) => r.json())
      .catch(() => ({ success: false, error: "Network error while confirming the payment. It will be checked again automatically." }))
      .then((d: VerifyResult) => {
        window.history.replaceState({}, document.title, window.location.pathname);
        if (d.success) toast(paymentMessage(d));
        else toast(d.error || "We could not confirm the payment yet. It will be checked again automatically.", { tone: "error" });
        done.current?.(d);
      })
      .finally(() => setVerifying(false));
  }, [toast]);
  return { verifying };
}

/** Quietly check the student's own unfinished payments when a page opens; onChange runs when something was counted. */
export function usePaymentSync(onChange?: () => void) {
  const toast = useToast();
  const cb = useRef(onChange);
  cb.current = onChange;
  useEffect(() => {
    // Not while coming back from Razorpay: verify-link handles that payment.
    if (new URLSearchParams(window.location.search).get("razorpay_payment_id")) return;
    let cancelled = false;
    fetch("/api/students/payments/sync", { method: "POST" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (cancelled || !d?.results?.length) return;
        for (const r of d.results) toast(paymentMessage(r));
        cb.current?.();
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [toast]);
}

/** Create a Razorpay payment link and open it. Throws with the server's message. */
export async function startPayment(body: { purpose?: "WALLET_TOPUP" | "RIDE_PAYMENT" | "PASS_TOPUP"; amountRupees?: number; callbackPath: string }): Promise<void> {
  const res = await fetch("/api/payments/razorpay/create-link", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok || !d.success || !d.short_url) throw new Error(d.error || "Could not start the payment.");
  window.location.href = d.short_url;
}
