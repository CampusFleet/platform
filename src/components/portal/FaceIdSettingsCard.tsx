"use client";
import React, { useEffect, useState } from "react";
import { ScanFace } from "lucide-react";
import { useAttendancePolicy } from "@/lib/attendance";
import { CONSENT_POINTS, CONSENT_SUMMARY } from "@/lib/biometrics-consent";
import { Badge, Button, Card, CardHeader, useToast } from "@/components/ui";
import { LiveFaceCapture } from "@/components/portal/onboarding/LiveFaceCapture";
/** Show the card? Face ID is on for the campus (any bus) and the student has no active Face ID. Exported for tests. */
export function showFaceIdSettingsCard(faceIdOn: boolean, status: { enrolled: boolean; needsReconsent: boolean } | null): boolean {
  return faceIdOn && status !== null && (!status.enrolled || status.needsReconsent);
}
/**
 * Settings card "Face ID" for students who skipped it at onboarding (optional during a Face ID pilot) or whose
 * consent is out of date. Reuses the onboarding camera (LiveFaceCapture, faceid step). Hidden once Face ID is set up.
 */
export function FaceIdSettingsCard() {
  const { locks } = useAttendancePolicy();
  const toast = useToast();
  const [status, setStatus] = useState<{ enrolled: boolean; needsReconsent: boolean } | null>(null);
  const [consent, setConsent] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!locks.faceId) return;
    let alive = true;
    fetch("/api/biometrics/consent", { credentials: "include", cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (alive && d) setStatus({ enrolled: Boolean(d.enrolled), needsReconsent: Boolean(d.needsReconsent) });
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [locks.faceId]);
  if (!showFaceIdSettingsCard(locks.faceId, status)) return null;
  return (
    <Card>
      <CardHeader
        icon={<ScanFace className="w-5 h-5" />}
        title="Face ID"
        subtitle="The bus camera checks you in by face on buses that use Face ID."
        action={<Badge tone="amber">Not set up</Badge>}
      />
      <div className="space-y-3">
        <label className="flex items-start gap-3 min-h-[44px] cursor-pointer">
          <input
            type="checkbox"
            checked={consent}
            onChange={(e) => setConsent(e.target.checked)}
            className="mt-0.5 w-5 h-5 accent-brand-600 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <span className="text-sm text-foreground">{CONSENT_SUMMARY}</span>
        </label>
        <details className="text-sm text-muted-foreground">
          <summary className="cursor-pointer font-medium text-foreground min-h-[44px] flex items-center">How we use your face data</summary>
          <ul className="list-disc pl-5 mt-1 space-y-1">
            {CONSENT_POINTS.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </details>
        <Button variant="secondary" onClick={() => setOpen(true)} disabled={!consent}>
          <ScanFace aria-hidden className="w-4 h-4" /> Set up Face ID
        </Button>
        {!consent && <p className="text-xs text-muted-foreground">Tick the consent box to continue.</p>}
      </div>
      <LiveFaceCapture
        open={open}
        mode="faceid"
        onClose={() => setOpen(false)}
        onDone={({ faceId }) => {
          if (!faceId) return;
          setStatus({ enrolled: true, needsReconsent: false });
          toast("Face ID is set up.", { tone: "success" });
        }}
      />
    </Card>
  );
}
