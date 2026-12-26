"use client";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Camera, Check, MapPin, RotateCcw } from "lucide-react";
import { Alert, Button, Field, Input, Select, Sheet, Textarea } from "@/components/ui";
import { billErrorMessage, billSavedText, locationLine, BILL_RULES } from "@/lib/fuel/bills";
import { FlagChips } from "./FuelFlagChips";

/**
 * "Add fuel bill" on the web (docs/FUEL_BILLS.md): transport admin (/transport-admin/fuel), transport manager
 * (/transport-manager/fuel) with a bus picker of their campus, and the driver (/driver) locked to today's bus (one bus
 * passed, so no picker). Live camera only (getUserMedia, rear camera; no file picker), high-accuracy GPS, then the
 * form. POST /api/fuel/bills with source "web".
 */
type Step = "camera" | "form" | "done";
interface Ctx {
  bus: { id: number; busNumber: number; fuelType: string | null; tankCapacityL: number | null };
  odometerKm: number | null;
  listPricePerL: number | null;
}
interface Saved {
  id: string;
  busNumber: number;
  placeName: string | null;
  pumpName: string | null;
  distanceToBusM: number | null;
  pricePerL: number;
  flags: string[];
}
interface Fix {
  latitude: number;
  longitude: number;
  accuracyM: number;
}
const MAX_SIDE = 1600;
/** Frame → JPEG data URL ≤ 2 MB (longest side ≤ 1600 px, quality lowered until it fits). */
function grabJpeg(video: HTMLVideoElement): string | null {
  const w = video.videoWidth;
  const h = video.videoHeight;
  if (!w || !h) return null;
  const scale = Math.min(1, MAX_SIDE / Math.max(w, h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  canvas.getContext("2d")?.drawImage(video, 0, 0, canvas.width, canvas.height);
  for (const q of [0.85, 0.75, 0.6, 0.45]) {
    const url = canvas.toDataURL("image/jpeg", q);
    if (((url.length - 23) * 3) / 4 <= BILL_RULES.maxPhotoBytes) return url;
  }
  return null;
}
const numOrNull = (v: string) => (v.trim() === "" ? null : Number(v.replace(/,/g, "")));

export function AddFuelBillSheet({ buses, onClose, onSaved }: { buses: { id: number; busNumber: number }[]; onClose: () => void; onSaved: () => void }) {
  const [busId, setBusId] = useState<number | null>(buses.length === 1 ? buses[0].id : null);
  const [ctx, setCtx] = useState<Ctx | null>(null);
  const [step, setStep] = useState<Step>("camera");
  const [photo, setPhoto] = useState<{ dataUrl: string; at: string } | null>(null);
  const [fix, setFix] = useState<Fix | null>(null);
  const [geoError, setGeoError] = useState<string | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [litres, setLitres] = useState("");
  const [amount, setAmount] = useState("");
  const [odometer, setOdometer] = useState("");
  const [note, setNote] = useState("");
  const [saved, setSaved] = useState<{ bill: Saved; amountPaise: number; litres: number } | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);

  // Bus context (odometer from the recorder, list price).
  useEffect(() => {
    if (busId == null) return setCtx(null);
    let alive = true;
    fetch(`/api/fuel/bill-context?busId=${busId}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (!alive) return;
        if (!d.success) return setError(d.message || d.error || "Could not load the bus.");
        setCtx(d);
        if (d.odometerKm != null) setOdometer(String(Math.round(d.odometerKm)));
      })
      .catch(() => alive && setError("Could not load the bus. Check the connection."));
    return () => {
      alive = false;
    };
  }, [busId]);

  // GPS (high accuracy) for as long as the sheet is open.
  useEffect(() => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setGeoError(billErrorMessage("LOCATION_NEEDED"));
      return;
    }
    const id = navigator.geolocation.watchPosition(
      (p) => {
        setGeoError(null);
        setFix({ latitude: p.coords.latitude, longitude: p.coords.longitude, accuracyM: Math.round(p.coords.accuracy) });
      },
      (e) => setGeoError(e.code === e.PERMISSION_DENIED ? billErrorMessage("LOCATION_NEEDED") : "Still looking for your location. Step outside if this takes long."),
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 }
    );
    return () => navigator.geolocation.clearWatch(id);
  }, []);

  const stopCamera = useCallback(() => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  }, []);
  const startCamera = useCallback(async () => {
    setCameraError(null);
    if (!navigator.mediaDevices?.getUserMedia) return setCameraError("The camera needs a secure (https) page and a browser that allows it.");
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
      stream.current = s; // stored first so it is always stopped
      if (video.current) {
        video.current.srcObject = s;
        await video.current.play().catch(() => {});
      }
    } catch (e) {
      const name = (e as DOMException)?.name;
      setCameraError(name === "NotAllowedError" ? "Allow the camera to take the bill photo." : name === "NotFoundError" ? "No camera found on this device." : "The camera could not start. Close other apps using it and try again.");
    }
  }, []);
  useEffect(() => {
    if (step === "camera") void startCamera();
    else stopCamera();
    return stopCamera;
  }, [step, startCamera, stopCamera]);

  const shoot = () => {
    if (!video.current) return;
    const dataUrl = grabJpeg(video.current);
    if (!dataUrl) return setCameraError("Could not take the photo. Try again.");
    setPhoto({ dataUrl, at: new Date().toISOString() });
    setError(null);
    setStep("form");
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!busId || !ctx) return setError("Choose the bus.");
    if (!photo) return setStep("camera");
    if (!fix) return setError(geoError || billErrorMessage("LOCATION_NEEDED"));
    const l = numOrNull(litres);
    const a = numOrNull(amount);
    const o = numOrNull(odometer);
    if (l == null || !(l > 0)) return setError("Enter the litres from the bill.");
    if (a == null || !(a > 0)) return setError("Enter the amount (₹) from the bill.");
    if (ctx.odometerKm == null && (o == null || !(o >= 0))) return setError(billErrorMessage("ODOMETER_NEEDED"));
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/fuel/bills", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          busId,
          image: photo.dataUrl,
          capturedAt: photo.at,
          latitude: fix.latitude,
          longitude: fix.longitude,
          accuracyM: fix.accuracyM,
          mocked: false,
          source: "web",
          litres: l,
          amountRupees: Math.round(a * 100) / 100,
          ...(ctx.odometerKm == null ? { odometerKm: o } : {}),
          note: note.trim() || null,
        }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok || !d.success) {
        setError(d.message || d.error || "Could not save the bill. Try again.");
        if (d.code === "STALE_PHOTO" || d.code === "BAD_IMAGE") {
          setPhoto(null);
          setStep("camera");
        }
        return;
      }
      setSaved({ bill: d.bill, amountPaise: Math.round(a * 100), litres: l });
      setStep("done");
      onSaved();
    } catch {
      setError("Could not save the bill. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  };

  const busNumber = ctx?.bus.busNumber ?? buses.find((b) => b.id === busId)?.busNumber ?? null;
  const gpsLine = fix ? `Your location ±${fix.accuracyM} m` : geoError ?? "Getting your location…";
  const title = step === "camera" ? "Take a photo of the fuel bill" : step === "form" ? `Fuel bill${busNumber != null ? ` · Bus ${busNumber}` : ""}` : "Bill saved";

  return (
    <Sheet
      open
      onClose={onClose}
      title={title}
      footer={
        step === "camera" ? (
          <Button block size="lg" onClick={shoot} disabled={!busId || Boolean(cameraError)}>
            <Camera aria-hidden className="w-5 h-5" /> Take photo
          </Button>
        ) : step === "form" ? (
          <Button block size="lg" type="submit" form="fuel-bill-form" loading={busy} disabled={!ctx}>
            Save bill
          </Button>
        ) : (
          <Button block onClick={onClose}>
            <Check aria-hidden className="w-4 h-4" /> Done
          </Button>
        )
      }
    >
      <div className="space-y-3 min-w-0">
        {buses.length > 1 && step !== "done" && (
          <Field label="Bus" required>
            <Select value={busId ?? ""} onChange={(e) => setBusId(e.target.value ? Number(e.target.value) : null)}>
              <option value="">Choose the bus</option>
              {buses.map((b) => (
                <option key={b.id} value={b.id}>
                  Bus {b.busNumber}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {error && <Alert tone="danger">{error}</Alert>}
        {step !== "done" && (
          <p className={`text-sm inline-flex items-center gap-1.5 ${fix && fix.accuracyM <= BILL_RULES.maxAccuracyM ? "text-muted-foreground" : "text-warning"}`}>
            <MapPin aria-hidden className="w-4 h-4 shrink-0" />
            <span className="min-w-0">{fix && fix.accuracyM > BILL_RULES.maxAccuracyM ? billErrorMessage("LOW_ACCURACY") : gpsLine}</span>
          </p>
        )}
        {step === "camera" && (
          <>
            {cameraError && (
              <Alert tone="warning" title="Camera" action={<Button size="sm" variant="secondary" onClick={() => void startCamera()}>Try again</Button>}>
                {cameraError}
              </Alert>
            )}
            <div className={`relative w-full overflow-hidden rounded-2xl bg-black aspect-[3/4] max-h-[60dvh] ${cameraError ? "hidden" : ""}`}>
              <video ref={video} playsInline muted autoPlay className="absolute inset-0 h-full w-full object-cover" aria-label="Camera preview" />
            </div>
            <p className="text-sm text-muted-foreground">Hold the bill flat so the litres and the amount can be read. Take the photo next to the bus.</p>
          </>
        )}
        {step === "form" && photo && (
          <form id="fuel-bill-form" onSubmit={save} className="space-y-3">
            <div className="flex items-start gap-3 min-w-0">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photo.dataUrl} alt="Fuel bill photo" className="h-28 w-auto max-w-[40%] rounded-xl border border-border object-cover" />
              <Button
                variant="secondary"
                onClick={() => {
                  setPhoto(null);
                  setStep("camera");
                }}
              >
                <RotateCcw aria-hidden className="w-4 h-4" /> Retake
              </Button>
            </div>
            <div className="grid grid-cols-1 min-[400px]:grid-cols-2 gap-3">
              <Field label="Litres" required>
                <Input inputMode="decimal" value={litres} onChange={(e) => setLitres(e.target.value)} autoFocus />
              </Field>
              <Field label="Amount (₹)" required>
                <Input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
              </Field>
            </div>
            <Field label="Odometer (km)" required={ctx?.odometerKm == null} hint={ctx?.odometerKm != null ? "From the bus recorder" : "The bus recorder has no reading now. Type it from the dashboard."}>
              <Input inputMode="numeric" value={odometer} disabled={ctx?.odometerKm != null} onChange={(e) => setOdometer(e.target.value)} />
            </Field>
            <Field label="Note" hint="Optional">
              <Textarea value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
            </Field>
          </form>
        )}
        {step === "done" && saved && (
          <div className="space-y-3">
            <Alert tone="success">{billSavedText(saved.amountPaise, saved.litres, Math.round(saved.bill.pricePerL * 100))}</Alert>
            <p className="text-sm text-foreground inline-flex items-start gap-1.5">
              <MapPin aria-hidden className="w-4 h-4 mt-0.5 shrink-0" />
              <span className="min-w-0 break-words">
                {locationLine({ busNumber: saved.bill.busNumber, nearBus: saved.bill.distanceToBusM != null ? true : null, distanceToBusM: saved.bill.distanceToBusM, pumpName: saved.bill.pumpName, placeName: saved.bill.placeName })}
              </span>
            </p>
            <FlagChips flags={saved.bill.flags} />
          </div>
        )}
      </div>
    </Sheet>
  );
}
