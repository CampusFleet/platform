"use client";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Camera, Eraser, Square } from "lucide-react";
import { grabFrame, LivePlayer } from "@/components/transport-manager/bus-monitor/live-player";
import { seatOrder } from "@/lib/mdvr/seat-check-rules";
import { Alert, Button, Sheet, Skeleton, cn, useToast } from "@/components/ui";
/**
 * Mark the bus seats on one camera, once (Bus Fleet → Cameras → Mark seats).
 * 1. With the bus empty, start the live picture and tap "Use this picture".
 * 2. Pick a seat name, then drag a box over that seat's backrest on the picture. Repeat for each seat you can see.
 * 3. "Cabin" box: the inside of the bus (people outside it, seen through windows or the door, are ignored).
 * The picture becomes the first empty-bus reference; more are collected automatically when the bus is parked.
 */
type Box = [number, number, number, number];
const CABIN = "Cabin";
export function SeatMarkingSheet({ busId, busLabel, channel, open, onClose }: { busId: number | null; busLabel: string; channel: string; open: boolean; onClose: () => void }) {
  const toast = useToast();
  const [seatNames, setSeatNames] = useState<string[]>([]);
  const [boxes, setBoxes] = useState<Record<string, Box>>({});
  const [cabin, setCabin] = useState<Box | null>(null);
  const [picture, setPicture] = useState<{ b64: string; w: number; h: number } | null>(null);
  const [liveUrl, setLiveUrl] = useState<string | null>(null);
  const [liveFlvUrl, setLiveFlvUrl] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState<string>("");
  const [canEdit, setCanEdit] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const video = useRef<HTMLVideoElement | null>(null);
  const surface = useRef<HTMLDivElement | null>(null);
  const load = useCallback(async () => {
    if (busId == null) return;
    setLoading(true);
    setError(null);
    setLiveUrl(null);
    try {
      const r = await fetch(`/api/transport-admin/buses/${busId}/cameras/seats?channel=${channel}`, { cache: "no-store" });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) throw new Error(d.error || "Could not load the seats.");
      setSeatNames(d.seatNames);
      setCanEdit(Boolean(d.canEdit));
      setBoxes(d.calibration?.seats ?? {});
      setCabin(d.calibration?.cabin ?? null);
      setPicture(d.picture && d.calibration ? { b64: d.picture, w: d.calibration.width, h: d.calibration.height } : null);
      setCurrent(d.seatNames[0] ?? "");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [busId, channel]);
  useEffect(() => {
    if (open) void load();
    else {
      setLiveUrl(null);
      setLiveFlvUrl(null);
    }
  }, [open, load]);
  const startLive = async () => {
    if (busId == null) return;
    setError(null);
    const r = await fetch(`/api/transport-manager/buses/${busId}/live-url?channel=${channel}`, { cache: "no-store" });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.success) return setError(d.error || "Could not start the camera.");
    setLiveUrl(d.hlsUrl);
    setLiveFlvUrl(d.flvUrl ?? null);
  };
  const usePicture = async () => {
    const v = video.current;
    const blob = await grabFrame(v);
    if (!blob || !v) return;
    const b64 = await new Promise<string>((res) => {
      const fr = new FileReader();
      fr.onload = () => res(String(fr.result).split(",")[1] ?? "");
      fr.readAsDataURL(blob);
    });
    setPicture({ b64, w: v.videoWidth, h: v.videoHeight });
    setLiveUrl(null);
    setLiveFlvUrl(null);
  };
  // Pointer → fractions of the picture.
  const at = (e: React.PointerEvent) => {
    const r = surface.current!.getBoundingClientRect();
    return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
  };
  const down = (e: React.PointerEvent) => {
    if (!canEdit || !current) return;
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    const p = at(e);
    setDrag({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
  };
  const move = (e: React.PointerEvent) => drag && setDrag({ ...drag, x1: at(e).x, y1: at(e).y });
  const up = () => {
    if (!drag) return;
    const b: Box = [Math.min(drag.x0, drag.x1), Math.min(drag.y0, drag.y1), Math.max(drag.x0, drag.x1), Math.max(drag.y0, drag.y1)];
    setDrag(null);
    if (b[2] - b[0] < 0.01 || b[3] - b[1] < 0.01) return; // a tap, not a box
    const round = b.map((v) => Math.round(v * 10000) / 10000) as Box;
    if (current === CABIN) setCabin(round);
    else {
      setBoxes((x) => ({ ...x, [current]: round }));
      // Next seat without a box.
      const next = seatNames.find((s) => s !== current && !boxes[s]);
      if (next) setCurrent(next);
    }
  };
  const marked = Object.keys(boxes).length;
  const save = async () => {
    if (busId == null || !picture) return;
    setSaving(true);
    try {
      const r = await fetch(`/api/transport-admin/buses/${busId}/cameras/seats`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ channel, seats: boxes, cabin, width: picture.w, height: picture.h, picture: picture.b64 }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok || !d.success) throw new Error(d.error || "Could not save.");
      toast(`${busLabel} ${channel}: ${marked} seats marked.`);
      onClose();
    } catch (e) {
      toast((e as Error).message, { tone: "error" });
    } finally {
      setSaving(false);
    }
  };
  const chips = useMemo(() => [...seatNames].sort(seatOrder), [seatNames]);
  const shown = (b: Box) => ({ left: `${b[0] * 100}%`, top: `${b[1] * 100}%`, width: `${(b[2] - b[0]) * 100}%`, height: `${(b[3] - b[1]) * 100}%` });
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={`Mark seats · ${busLabel} ${channel}`}
      className="sm:max-w-3xl"
      footer={
        canEdit ? (
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={save} loading={saving} disabled={!picture || marked === 0}>
              Save {marked} seats
            </Button>
          </div>
        ) : undefined
      }
    >
      <div className="space-y-3">
        {error && <Alert tone="danger">{error}</Alert>}
        {loading && <Skeleton className="h-72" />}
        {!loading && (
          <>
            <p className="text-sm text-muted-foreground">
              Do this once, with the bus empty. Pick a seat below, then drag a box over that seat&apos;s backrest. Mark only the seats you can see. Draw
              “Cabin” around the inside of the bus so people outside the windows are not counted.
            </p>
            {liveUrl ? (
              <div className="space-y-2">
                <div className="rounded-2xl overflow-hidden bg-black aspect-video w-full">
                  <LivePlayer key={liveUrl} src={liveUrl} flvSrc={liveFlvUrl} videoRef={video} onPlayingChange={setPlaying} />
                </div>
                <Button onClick={usePicture} disabled={!playing}>
                  <Camera aria-hidden className="w-4 h-4" /> Use this picture (bus is empty)
                </Button>
              </div>
            ) : (
              canEdit && (
                <Button variant="secondary" onClick={startLive}>
                  <Camera aria-hidden className="w-4 h-4" /> {picture ? "Take a new picture" : "Take a picture of the empty bus"}
                </Button>
              )
            )}
            {picture && !liveUrl && (
              <>
                <div className="flex gap-1.5 overflow-x-auto pb-1" role="group" aria-label="Seat to mark">
                  {[CABIN, ...chips].map((s) => {
                    const done = s === CABIN ? Boolean(cabin) : Boolean(boxes[s]);
                    return (
                      <button
                        key={s}
                        type="button"
                        aria-pressed={current === s}
                        onClick={() => setCurrent(s)}
                        className={cn(
                          "shrink-0 min-h-11 min-w-11 px-2.5 rounded-xl border text-xs font-semibold tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          current === s ? "bg-primary text-primary-foreground border-primary" : done ? "bg-success-soft border-success/30 text-success" : "bg-card border-border text-foreground"
                        )}
                      >
                        {s}
                      </button>
                    );
                  })}
                </div>
                <div
                  ref={surface}
                  onPointerDown={down}
                  onPointerMove={move}
                  onPointerUp={up}
                  className="relative w-full select-none touch-none rounded-2xl overflow-hidden bg-black cursor-crosshair"
                  style={{ aspectRatio: `${picture.w} / ${picture.h}` }}
                  aria-label={`Picture of ${busLabel} ${channel}: drag to draw the box for ${current}`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={`data:image/jpeg;base64,${picture.b64}`} alt="" draggable={false} className="absolute inset-0 w-full h-full object-fill pointer-events-none" />
                  {cabin && <div className="absolute border-2 border-dashed border-info pointer-events-none" style={shown(cabin)} />}
                  {Object.entries(boxes).map(([k, b]) => (
                    <div key={k} className={cn("absolute border-2 pointer-events-none", k === current ? "border-primary bg-primary/20" : "border-warning")} style={shown(b)}>
                      <span className="absolute -top-0.5 left-0.5 text-xs leading-none font-bold text-white drop-shadow">{k}</span>
                    </div>
                  ))}
                  {drag && (
                    <div
                      className="absolute border-2 border-primary bg-primary/20 pointer-events-none"
                      style={shown([Math.min(drag.x0, drag.x1), Math.min(drag.y0, drag.y1), Math.max(drag.x0, drag.x1), Math.max(drag.y0, drag.y1)])}
                    />
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm text-muted-foreground tabular-nums">
                    {marked} of {seatNames.length} seats marked{cabin ? " · cabin set" : ""}
                  </span>
                  {canEdit && current && (current === CABIN ? cabin : boxes[current]) && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        if (current === CABIN) setCabin(null);
                        else
                          setBoxes((x) => {
                            const next = { ...x };
                            delete next[current];
                            return next;
                          });
                      }}
                    >
                      <Eraser aria-hidden className="w-4 h-4" /> Clear {current}
                    </Button>
                  )}
                </div>
              </>
            )}
            {!picture && !liveUrl && !canEdit && (
              <p className="text-sm text-muted-foreground">
                <Square aria-hidden className="inline w-4 h-4 mr-1" />
                No seats marked on this camera yet.
              </p>
            )}
          </>
        )}
      </div>
    </Sheet>
  );
}
