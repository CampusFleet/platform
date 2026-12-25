"use client";

import React from "react";
import { Camera, ScanFace } from "lucide-react";
import { CONSENT_POINTS, CONSENT_SUMMARY } from "@/lib/biometrics-consent";
import { Badge, Button, Card, CardHeader } from "@/components/ui";
import type { CaptureMode } from "./LiveFaceCapture";
/** Hint under the Face ID step while Face ID runs on some buses only (docs/BOARDING_LAYERS.md). */
export const FACE_ID_PILOT_HINT = "Face ID is optional at onboarding while it runs on some buses.";

/**
 * Onboarding section 3: live pass photo (step 1) and Face ID (step 2, required only when Face ID runs on every
 * bus; optional with a hint during a pilot on some buses). Presentation only; the page owns the state and camera.
 */
export function PhotoFaceIdSection({
  photo,
  faceIdRequired,
  faceIdPilot = false,
  faceIdDone,
  consent,
  onConsent,
  busy,
  capture,
  extraLook,
  openCamera,
}: {
  photo: { url: string; preview: string } | null;
  faceIdRequired: boolean;
  /** Face ID is on for some buses only (pilot): optional here, with a hint. */
  faceIdPilot?: boolean;
  faceIdDone: boolean;
  consent: boolean;
  onConsent: (v: boolean) => void;
  busy: "photo" | "save" | null;
  capture: CaptureMode | null;
  extraLook: boolean;
  openCamera: (mode: CaptureMode, append?: boolean) => void;
}) {
  return (
    <Card>
      <CardHeader
        icon={<Camera className="w-5 h-5" />}
        title="3. Pass photo"
        subtitle="Taken live with your front camera. Conductors check it when you board."
        action={photo ? <Badge tone="green" dot>Done</Badge> : <Badge tone="amber">Needed</Badge>}
      />
      <div className="flex items-start gap-4 min-w-0">
        <div className="w-20 h-20 sm:w-24 sm:h-24 rounded-2xl overflow-hidden bg-subtle border border-border shrink-0 flex items-center justify-center">
          {photo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={photo.preview} alt="Your pass photo" className="w-full h-full object-cover" />
          ) : (
            <Camera aria-hidden className="w-7 h-7 text-muted-foreground" />
          )}
        </div>
        <div className="min-w-0 flex-1 space-y-2">
          <p className="text-sm text-muted-foreground">
            <span className="font-semibold text-foreground">Step 1.</span> Centre your face and tap the button. You can check the photo and retake it.
          </p>
          <Button variant={photo ? "secondary" : "primary"} onClick={() => openCamera("photo")} loading={busy === "photo" && capture !== "faceid"} disabled={busy !== null}>
            <Camera aria-hidden className="w-4 h-4" />
            {photo ? "Retake photo" : "Take pass photo"}
          </Button>
        </div>
      </div>

      <section className="mt-4 pt-4 border-t border-border space-y-3" aria-labelledby="faceid-step">
        <div className="flex flex-wrap items-center gap-2">
          <h3 id="faceid-step" className="text-base font-semibold text-foreground flex items-center gap-2">
            <ScanFace aria-hidden className="w-4 h-4" /> Step 2. Face ID for boarding{faceIdRequired ? "" : " (optional)"}
          </h3>
          {faceIdDone ? <Badge tone="green" dot>Set up</Badge> : faceIdRequired ? <Badge tone="amber">Required</Badge> : null}
        </div>
        <label className="flex items-start gap-3 min-h-[44px] cursor-pointer">
          <input
            type="checkbox"
            checked={consent}
            onChange={(e) => onConsent(e.target.checked)}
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
        <Button variant="secondary" onClick={() => openCamera("faceid")} disabled={!photo || !consent || busy !== null} loading={busy === "photo" && capture === "faceid"}>
          <ScanFace aria-hidden className="w-4 h-4" /> {faceIdDone ? "Redo Face ID" : "Set up Face ID"}
        </Button>
        {!photo ? (
          <p className="text-xs text-muted-foreground">Take your pass photo first.</p>
        ) : !consent && !faceIdDone ? (
          <p className="text-xs text-muted-foreground">Tick the consent box to continue.</p>
        ) : null}
        {faceIdDone && (
          <div className="p-3 rounded-xl bg-subtle border border-border space-y-2">
            <p className="text-sm text-foreground">
              <span className="font-semibold">Wear glasses?</span> Add a second scan with them {extraLook ? "on or off again" : "off (or on, if you scanned without them)"}. The
              door camera then knows both looks.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="secondary" onClick={() => openCamera("faceid", true)} disabled={busy !== null}>
                <ScanFace aria-hidden className="w-4 h-4" /> {extraLook ? "Add another look" : "Add a second look"}
              </Button>
              {extraLook && <Badge tone="green" dot>Second look saved</Badge>}
            </div>
          </div>
        )}
        <p className="text-xs text-muted-foreground">
          {faceIdRequired
            ? "Required: the bus door cameras check you in by face. Tick the consent box, then follow the head-turn prompt."
            : faceIdPilot
              ? FACE_ID_PILOT_HINT
              : "You can skip this. Boarding with your pass or the conductor still works."}
        </p>
      </section>
    </Card>
  );
}
