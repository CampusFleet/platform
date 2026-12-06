"use client";

import React, { useState } from "react";
import { AlertOctagon, CheckCircle2, PhoneCall } from "lucide-react";
import { Alert, Button, Field, Sheet, Textarea, cn } from "@/components/ui";

/**
 * Rider SOS. Sends the alert to the transport office and the bus conductor through
 * POST /api/students/sos (with GPS when the student allows it). 112 is always one tap away.
 */
const REASONS = [
  { id: "EMERGENCY_PANIC", label: "Emergency" },
  { id: "MEDICAL", label: "Medical" },
  { id: "HARASSMENT", label: "Unsafe / harassment" },
  { id: "LOST", label: "Missed the bus / lost" },
  { id: "OTHER", label: "Other" },
] as const;

export function SOSModal({ isOpen, onClose }: { isOpen: boolean; onClose: () => void; studentId?: string }) {
  const [reason, setReason] = useState<(typeof REASONS)[number]["id"]>("EMERGENCY_PANIC");
  const [note, setNote] = useState("");
  const [state, setState] = useState<"IDLE" | "SENDING" | "SENT" | "FAILED">("IDLE");
  const [error, setError] = useState<string | null>(null);

  const send = async (coords?: { latitude: number; longitude: number }) => {
    try {
      const r = await fetch("/api/students/sos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason, note: note || undefined, ...(coords || {}) }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) throw new Error(d.error || "The alert could not be sent. Call 112 now.");
      setState("SENT");
    } catch (e) {
      setError((e as Error).message);
      setState("FAILED");
    }
  };

  const trigger = () => {
    setState("SENDING");
    setError(null);
    if (!navigator.geolocation) return void send();
    navigator.geolocation.getCurrentPosition(
      (p) => void send({ latitude: p.coords.latitude, longitude: p.coords.longitude }),
      () => void send(), // send without location rather than not at all
      { enableHighAccuracy: true, timeout: 6000, maximumAge: 30000 }
    );
  };

  const close = () => {
    setState("IDLE");
    setNote("");
    setError(null);
    onClose();
  };

  return (
    <Sheet open={isOpen} onClose={close} title={<span className="flex items-center gap-2 text-danger"><AlertOctagon aria-hidden className="w-5 h-5" /> Emergency SOS</span>}>
      <div className="space-y-4">
        <a href="tel:112" className="flex items-center justify-center gap-2 w-full h-14 px-4 rounded-2xl bg-danger text-white dark:text-black text-base font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background">
          <PhoneCall aria-hidden className="w-5 h-5" /> Call 112 (police / ambulance)
        </a>
        {state === "SENT" ? (
          <Alert tone="success" title="Alert sent">
            The transport office and your bus conductor have been told. Stay where you are if it is safe.
          </Alert>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">This alerts the transport office and your bus conductor, with your location if you allow it.</p>
            <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="What is happening">
              {REASONS.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  role="radio"
                  aria-checked={reason === r.id}
                  onClick={() => setReason(r.id)}
                  className={cn(
                    "inline-flex items-center gap-1.5 h-11 px-3 rounded-xl text-sm font-semibold border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    reason === r.id ? "bg-danger text-white dark:text-black border-danger" : "bg-card border-border text-foreground hover:bg-subtle"
                  )}
                >
                  {reason === r.id && <CheckCircle2 aria-hidden className="w-4 h-4" />}
                  {r.label}
                </button>
              ))}
            </div>
            <Field label="Details (optional)">
              <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="What is happening?" />
            </Field>
            {error && <Alert tone="danger">{error}</Alert>}
            <Button block variant="danger" onClick={trigger} loading={state === "SENDING"}>
              Send SOS alert
            </Button>
          </>
        )}
      </div>
    </Sheet>
  );
}
