"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Armchair, Camera, RefreshCw, Square, Video } from "lucide-react";
import { SeatMarkingSheet } from "./SeatMarkingSheet";
import type { RecorderChannel } from "@/lib/mdvr/channels";
import { INTERVAL_CHOICES, functionLabel, type CameraFunctions } from "@/lib/mdvr/camera-functions";
import { Alert, Badge, Button, Field, Select, Sheet, Skeleton, Switch, useToast } from "@/components/ui";
import { useAutoTour } from "@/components/tour/TourProvider";
import { TA_CAMERAS_TOUR_ID, taCamerasTourSteps } from "@/lib/tours/transport-admin";
import { ChannelHealthBadge } from "@/components/transport-manager/bus-monitor/channel-health";
import { grabFrame, LivePlayer } from "@/components/transport-manager/bus-monitor/live-player";
/** A setup preview only needs to show where the camera points: stop after 2 minutes to save the bus's 4G data. */
const PREVIEW_S = 120;

interface Loaded {
  linked: boolean;
  online?: boolean | null;
  channels?: RecorderChannel[];
  functions?: CameraFunctions;
  headcountTolerance?: number;
  canEdit?: boolean;
}
interface TestResult {
  image: string;
  bytes: number;
  faces: { detected: number; largestFacePx: number | null; quality: number | null; usable: boolean; reasons: string[]; people: number | null } | null;
  faceError: string | null;
}

/**
 * Transport admin: choose what each recorder camera of a bus does (face attendance, head count, both, off),
 * how often it takes a picture, and check it before saving: "Watch live" shows one camera at a time (2 min) to see
 * where it points; "Test camera" (while watching) sends the picture on screen to the face service and reports
 * faces and people found. Runs automatically only
 * during a bus's trips.
 */
export function BusCamerasSheet({ busId, busLabel, open, onClose }: { busId: number | null; busLabel: string; open: boolean; onClose: () => void }) {
  const toast = useToast();
  const [data, setData] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fns, setFns] = useState<CameraFunctions>({});
  const [tolerance, setTolerance] = useState(2);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState<string | null>(null);
  const [tests, setTests] = useState<Record<string, TestResult | string>>({});
  // Live preview: one camera at a time.
  const [liveCh, setLiveCh] = useState<string | null>(null);
  const [live, setLive] = useState<string | null>(null);
  const [liveFlv, setLiveFlv] = useState<string | null>(null);
  const [livePlaying, setLivePlaying] = useState(false);
  const liveVideo = useRef<HTMLVideoElement | null>(null);
  const [liveLoading, setLiveLoading] = useState<string | null>(null);
  const [liveError, setLiveError] = useState<Record<string, string>>({});
  const [checking, setChecking] = useState(false);
  /** Channel whose seats are being marked. */
  const [marking, setMarking] = useState<string | null>(null);
  const stopLive = useCallback(() => {
    setLiveCh(null);
    setLive(null);
    setLiveFlv(null);
    setLivePlaying(false);
  }, []);

  const load = useCallback(async () => {
    if (busId == null) return;
    setData(null);
    setError(null);
    setTests({});
    setLiveError({});
    try {
      const r = await fetch(`/api/transport-admin/buses/${busId}/cameras`, { cache: "no-store" });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) throw new Error(d.error || "Could not load the cameras.");
      setData(d);
      setFns(d.functions || {});
      setTolerance(d.headcountTolerance ?? 2);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [busId]);

  useEffect(() => {
    if (open) {
      void load();
    } else stopLive();
  }, [open, load, stopLive]);
  // Stop the preview after PREVIEW_S (the Lagaam player also closes itself; HLS does not).
  useEffect(() => {
    if (!live) return;
    const t = window.setTimeout(stopLive, PREVIEW_S * 1000);
    return () => window.clearTimeout(t);
  }, [live, stopLive]);
  const watch = async (ch: string) => {
    if (busId == null) return;
    setLiveLoading(ch);
    setLiveError((m) => ({ ...m, [ch]: "" }));
    stopLive();
    try {
      const r = await fetch(`/api/transport-manager/buses/${busId}/live-url?channel=${ch}`, { cache: "no-store" });
      const d = await r.json().catch(() => ({}));
      if (d.offline) setData((x) => (x ? { ...x, online: false } : x));
      if (!r.ok || !d.success) throw new Error(d.error || "Could not start live video.");
      setLiveCh(ch);
      setLive(d.hlsUrl);
      setLiveFlv(d.flvUrl ?? null);
    } catch (e) {
      setLiveError((m) => ({ ...m, [ch]: (e as Error).message }));
    } finally {
      setLiveLoading(null);
    }
  };
  const checkNow = async () => {
    if (busId == null) return;
    setChecking(true);
    try {
      const r = await fetch(`/api/transport-manager/buses/${busId}/mdvr-status`, { method: "POST", cache: "no-store" });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) throw new Error(d.error || "Could not reach Lagaam.");
      toast(d.online ? "Recorder is online." : "Recorder is still offline.", { tone: d.online ? undefined : "error" });
      await load();
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setChecking(false);
    }
  };

  const update = (ch: string, patch: Partial<CameraFunctions[string]>) => setFns((f) => ({ ...f, [ch]: { ...f[ch], ...patch } }));

  const save = async () => {
    if (busId == null) return;
    setSaving(true);
    try {
      const r = await fetch(`/api/transport-admin/buses/${busId}/cameras`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ functions: fns, headcountTolerance: tolerance }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) throw new Error(d.error || "Could not save.");
      toast(`Camera settings saved for ${busLabel}.`);
      onClose();
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setSaving(false);
    }
  };

  /** Test the picture on screen in the live preview (no extra 4G data): faces and people found. */
  const test = async (ch: string) => {
    if (busId == null) return;
    setTesting(ch);
    try {
      const blob = await grabFrame(liveVideo.current);
      if (!blob) throw new Error("Wait until the live picture shows, then press Test camera.");
      const image = await new Promise<string>((res, rej) => {
        const fr = new FileReader();
        fr.onload = () => res(String(fr.result).split(",")[1] ?? "");
        fr.onerror = () => rej(new Error("Could not read the picture."));
        fr.readAsDataURL(blob);
      });
      const r = await fetch(`/api/transport-admin/buses/${busId}/cameras`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ channel: ch, image }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) throw new Error(d.error || "Test failed.");
      setTests((t) => ({ ...t, [ch]: d }));
    } catch (e) {
      setTests((t) => ({ ...t, [ch]: (e as Error).message }));
    } finally {
      setTesting(null);
    }
  };

  const channels = data?.channels ?? [];
  useAutoTour(TA_CAMERAS_TOUR_ID, taCamerasTourSteps, open && Boolean(data?.linked) && channels.length > 0);
  const canEdit = Boolean(data?.canEdit);
  const offline = data?.online === false;
  const anyHeadcount = Object.values(fns).some((f) => f.headcount);

  return (
    <>
    <Sheet
      open={open}
      onClose={onClose}
      title={`Cameras · ${busLabel}`}
      className="sm:max-w-lg"
      footer={
        data?.linked && canEdit ? (
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={save} loading={saving}>
              Save
            </Button>
          </div>
        ) : undefined
      }
    >
      <div className="space-y-4">
        {error && <Alert tone="danger">{error}</Alert>}
        {!data && !error && (
          <div className="space-y-3" aria-busy>
            <Skeleton className="h-24" />
            <Skeleton className="h-24" />
          </div>
        )}
        {data && !data.linked && (
          <Alert tone="info" title="No recorder linked">
            Link this bus&apos;s recorder first in Bus Data Sources (Link recorder).
          </Alert>
        )}
        {data?.linked && (
          <>
            <p className="text-sm text-muted-foreground">
              Cameras work only while this bus has a trip in progress and the recorder is online. Each picture uses about 0.1–0.2 MB of the bus SIM.
            </p>
            {data.online === false && (
              <Alert
                tone="warning"
                title="Recorder is offline"
                action={
                  <Button variant="secondary" size="sm" onClick={checkNow} loading={checking}>
                    {!checking && <RefreshCw aria-hidden className="w-4 h-4" />} Check now
                  </Button>
                }
              >
                The bus is switched off or has no 4G signal. Settings still save; live preview and tests need it online.
              </Alert>
            )}
            {channels.length === 0 && <Alert tone="info">Camera list not loaded yet. Open Bus Data Sources → Link recorder once to load it.</Alert>}

            <ul className="space-y-3">
              {channels.map((c) => {
                const f = fns[c.id];
                if (!f) return null;
                const t = tests[c.id];
                return (
                  <li key={c.id} className="rounded-2xl border border-border p-3 space-y-3 min-w-0" data-tour="transport-admin-camera-channel">
                    <div className="flex items-center justify-between gap-2 min-w-0">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-foreground truncate">
                          {c.id} · {c.name}
                        </p>
                        <p className="text-xs text-muted-foreground">{functionLabel(f)}</p>
                      </div>
                      {offline ? <Badge tone="neutral">Offline</Badge> : <ChannelHealthBadge channel={c} />}
                    </div>

                    <div data-tour="transport-admin-camera-functions" className="space-y-1">
                    <Switch label="Face attendance" description="Match faces with students booked on the trip." checked={f.face} disabled={!canEdit} onChange={(v) => update(c.id, { face: v })} />
                    <Switch label="Head count" description="Count people and alert if more than boarded students." checked={f.headcount} disabled={!canEdit} onChange={(v) => update(c.id, { headcount: v })} />
                    <Switch label="Seat check" description="Warn when someone sits in a seat with no attendance marked. Mark the seats first." checked={f.seats} disabled={!canEdit} onChange={(v) => update(c.id, { seats: v })} />
                    </div>

                    {(f.face || f.headcount || f.seats) && (
                      <div className="grid grid-cols-2 gap-2" data-tour="transport-admin-camera-interval">
                        <Field label="Picture every">
                          <Select value={f.intervalS} disabled={!canEdit} onChange={(e) => update(c.id, { intervalS: Number(e.target.value) })}>
                            {INTERVAL_CHOICES.map((s) => (
                              <option key={s} value={s}>
                                {s < 60 ? `${s} s` : `${s / 60} min`}
                              </option>
                            ))}
                          </Select>
                        </Field>
                        <Field label="Crew in view" hint="Driver / conductor seen">
                          <Select value={f.crewAllowance} disabled={!canEdit || !f.headcount} onChange={(e) => update(c.id, { crewAllowance: Number(e.target.value) })}>
                            {[0, 1, 2, 3].map((n) => (
                              <option key={n} value={n}>
                                {n}
                              </option>
                            ))}
                          </Select>
                        </Field>
                      </div>
                    )}

                    {liveCh === c.id && live && (
                      <div className="space-y-2">
                        <div className="rounded-xl overflow-hidden bg-black aspect-video w-full">
                          <LivePlayer
                            key={live}
                            src={live}
                            flvSrc={liveFlv}
                            videoRef={liveVideo}
                            onPlayingChange={setLivePlaying}
                            probeUrl={`/api/transport-manager/buses/${busId}/live-url?channel=${c.id}&probe=1`}
                          />
                        </div>
                        <p className="text-xs text-muted-foreground">Stops after {PREVIEW_S / 60} minutes.</p>
                      </div>
                    )}
                    <div className="flex flex-wrap gap-2">
                      {liveCh === c.id && live ? (
                        <Button variant="secondary" size="sm" onClick={stopLive}>
                          <Square aria-hidden className="w-4 h-4" /> Stop preview
                        </Button>
                      ) : (
                        <Button
                          variant="secondary"
                          size="sm"
                          data-tour="transport-admin-camera-live"
                          onClick={() => watch(c.id)}
                          loading={liveLoading === c.id}
                          disabled={offline || c.state === "NO_SIGNAL"}
                        >
                          {liveLoading !== c.id && <Video aria-hidden className="w-4 h-4" />} Watch live
                        </Button>
                      )}
                      <Button variant="secondary" size="sm" data-tour="transport-admin-camera-mark-seats" onClick={() => {
                          stopLive();
                          setMarking(c.id);
                        }} disabled={offline}>
                        <Armchair aria-hidden className="w-4 h-4" /> Mark seats
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        data-tour="transport-admin-camera-test"
                        onClick={() => test(c.id)}
                        loading={testing === c.id}
                        disabled={!(liveCh === c.id && livePlaying)}
                      >
                        <Camera aria-hidden className="w-4 h-4" /> Test camera
                      </Button>
                    </div>
                    {liveError[c.id] && <p className="text-xs text-danger">{liveError[c.id]}</p>}
                    {typeof t === "string" && <p className="text-xs text-danger">{t}</p>}
                    {t && typeof t !== "string" && (
                      <div className="space-y-2">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={t.image} alt={`Test picture from ${c.id}`} className="w-full rounded-xl bg-black object-contain max-h-64" />
                        {t.faces ? (
                          <div className="flex flex-wrap gap-1.5">
                            {t.faces.people != null && <Badge tone="blue">{t.faces.people} {t.faces.people === 1 ? "person" : "people"} counted</Badge>}
                            <Badge tone={t.faces.detected > 0 ? "green" : "amber"}>{t.faces.detected} face{t.faces.detected === 1 ? "" : "s"} found</Badge>
                            {t.faces.largestFacePx != null && (
                              <Badge tone={t.faces.largestFacePx >= 80 ? "green" : "amber"}>Largest face {Math.round(t.faces.largestFacePx)} px</Badge>
                            )}
                            <Badge tone={t.faces.usable ? "green" : "neutral"}>{t.faces.usable ? "Good enough to match" : "Too weak to match"}</Badge>
                          </div>
                        ) : (
                          <p className="text-xs text-muted-foreground">{t.faceError}</p>
                        )}
                        <p className="text-xs text-muted-foreground">
                          Faces need to be about 80 px or larger to be matched reliably.
                        </p>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>

            {anyHeadcount && (
              <div data-tour="transport-admin-camera-tolerance">
              <Field label="Head count tolerance" hint="Alert only when the count is higher than boarded students + crew + this number, on 3 pictures in a row.">
                <Select value={tolerance} disabled={!canEdit} onChange={(e) => setTolerance(Number(e.target.value))}>
                  {[0, 1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </Select>
              </Field>
              </div>
            )}
          </>
        )}
      </div>
    </Sheet>
    <SeatMarkingSheet
      open={marking != null}
      busId={busId}
      busLabel={busLabel}
      channel={marking ?? "CH1"}
      onClose={() => {
        setMarking(null);
        void load();
      }}
    />
    </>
  );
}
