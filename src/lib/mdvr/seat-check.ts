import { supabaseAdmin } from "@/lib/supabaseClient";
import { cacheDel, cacheGet, cacheSet } from "@/lib/redis";
import { checkSeats, framePicture } from "@/lib/face/client";
import { notifyUsers } from "@/lib/notifications/notify";
import { captureCameraClip } from "./frame";
import { normalizeCameraFunctions } from "./camera-functions";
import { isJpeg, storeEvidence } from "@/lib/gate/evidence";
import {
  MAX_REFERENCES,
  REFERENCE_EVERY_S,
  SEAT_CHECK_EVERY_S,
  SEAT_QUIET_S,
  SEAT_STREAK,
  SeatCalibrationSchema,
  nextSeatStreak,
  objectLabelText,
  summarizeSeats,
  type SeatCalibration,
} from "./seat-check-rules";
/**
 * Camera seat check (server-only). Runs from the minute poller for each online recorder:
 * - trip in progress + a camera set to "Seat check" + seats marked → every 2 min: one sub-stream part of that
 *   camera → face-service /v1/seats with the empty-bus references → stored in bus_seat_checks → seats taken
 *   with nobody marked boarded on them, 2 checks in a row → warning to the trip's conductor and managers;
 * - camera moved (view no longer matches the references) → managers are told once a day to mark seats again;
 * - bus parked, no trip, nobody seen → a new empty-bus reference at most every 3 hours (newest 12 kept), so
 *   morning sun, afternoon light and night infrared are all covered.
 * Pictures are not stored except the empty-bus references (no people in them). Tables: migration 20261213.
 */
const db = supabaseAdmin as any;
const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
export async function getSeatCalibration(busId: number, channel: string): Promise<(SeatCalibration & { updatedAt: string; references: number }) | null> {
  const { data, error } = await db.from("camera_seat_calibrations").select("seats, cabin, width, height, updated_at").eq("bus_id", busId).eq("channel", channel).maybeSingle();
  if (error || !data) return null;
  const parsed = SeatCalibrationSchema.safeParse({ seats: data.seats, cabin: data.cabin ?? null, width: data.width, height: data.height });
  if (!parsed.success) return null;
  const { count } = await db.from("camera_seat_references").select("id", { count: "exact", head: true }).eq("bus_id", busId).eq("channel", channel);
  return { ...parsed.data, updatedAt: data.updated_at, references: count ?? 0 };
}
export async function saveSeatCalibration(busId: number, channel: string, cal: SeatCalibration, pictureB64: string, by: string) {
  const { error } = await db.rpc("save_seat_calibration", {
    p_bus_id: busId,
    p_channel: channel,
    p_seats: cal.seats,
    p_cabin: cal.cabin,
    p_width: cal.width,
    p_height: cal.height,
    p_jpeg_b64: pictureB64,
    p_updated_by: by,
  });
  if (error) {
    if (error.code === "PGRST202" || error.code === "42883" || error.code === "42P01") return { ok: false as const, status: 503, error: "Apply migration 20261213_camera_seat_check.sql first." };
    return { ok: false as const, status: 500, error: "Could not save the seats." };
  }
  await cacheDel(`seatcheck:moved-told:${busId}:${channel}`);
  return { ok: true as const };
}
async function references(busId: number, channel: string): Promise<string[]> {
  const { data } = await db.from("camera_seat_references").select("jpeg_b64").eq("bus_id", busId).eq("channel", channel).order("taken_at", { ascending: false }).limit(MAX_REFERENCES);
  return (data || []).map((r: { jpeg_b64: string }) => r.jpeg_b64);
}
async function seatChannels(busId: number) {
  const { data } = await db.from("mdvr_device_config").select("device_id_no, channel_names, camera_functions").eq("bus_id", busId).maybeSingle();
  if (!data?.device_id_no) return null;
  const fns = normalizeCameraFunctions(data.camera_functions, Array.isArray(data.channel_names) && data.channel_names.length ? data.channel_names.length : 4);
  return { deviceId: String(data.device_id_no), channels: Object.entries(fns).filter(([, f]) => f.seats).map(([ch]) => ch) };
}
async function tripInProgress(busId: number) {
  const { data } = await supabaseAdmin.from("trips").select("id, conductor_id").eq("bus_id", busId).eq("trip_date", todayIst()).eq("status", "IN_PROGRESS").limit(1).maybeSingle();
  return (data as { id: string; conductor_id: string | null } | null) ?? null;
}
const due = async (key: string, everyS: number) => {
  if (await cacheGet(key)) return false;
  await cacheSet(key, Date.now(), Math.max(20, everyS - 10), false);
  return true;
};
async function managerIds(): Promise<string[]> {
  const { data } = await supabaseAdmin.from("users").select("id").in("role", ["admin", "transport_admin", "transport_manager"]);
  return (data || []).map((m) => m.id);
}
async function boardedSeats(tripId: string): Promise<Set<string>> {
  const [{ data: s }, t] = await Promise.all([
    supabaseAdmin.from("bus_reservations").select("chosen_seat").eq("trip_id", tripId).eq("status", "BOARDED"),
    db.from("teacher_reservations").select("chosen_seat, status").eq("trip_id", tripId).eq("status", "BOARDED"),
  ]);
  return new Set([...(s || []), ...((t?.data as { chosen_seat: string | null }[]) || [])].map((r) => r.chosen_seat).filter(Boolean) as string[]);
}
export interface SeatCheckRun {
  ran: boolean;
  reason?: string;
  channel?: string;
  occupied?: number;
  unmarked?: string[];
  objectSeats?: string[];
  warned?: string[];
  cameraMoved?: boolean;
}
async function storeSeatProof(busId: number, frameB64: string | null | undefined): Promise<string | null> {
  if (!frameB64 || !process.env.EVIDENCE_READ_WRITE_TOKEN) return null;
  try {
    const buf = Buffer.from(frameB64, "base64");
    if (buf.length === 0 || buf.length > 1_500_000 || !isJpeg(buf)) return null;
    return await storeEvidence(`seat-alerts/${busId}/${Date.now()}.jpg`, buf);
  } catch (e) {
    console.warn("[seat-check] proof upload failed:", (e as Error).message);
    return null;
  }
}
/** Called by pollMdvr for each online recorder (in parallel with head count). */
export async function runSeatCheck(bus: { busId: number; busNumber: number | null }, status: { online: boolean; speedKmh: number }): Promise<SeatCheckRun> {
  if (!status.online) return { ran: false, reason: "offline" };
  const rec = await seatChannels(bus.busId);
  if (!rec || rec.channels.length === 0) return { ran: false, reason: "no seat-check camera" };
  const trip = await tripInProgress(bus.busId);
  if (!trip) {
    // Parked between trips: collect an empty-bus reference for the light at this time of day.
    if (status.speedKmh < 5) for (const ch of rec.channels) await maybeCollectReference(bus.busId, rec.deviceId, ch).catch(() => undefined);
    return { ran: false, reason: "no trip in progress" };
  }
  const ch = rec.channels[0];
  const cal = await getSeatCalibration(bus.busId, ch);
  if (!cal) return { ran: false, reason: `seats not marked on ${ch}` };
  if (!(await due(`seatcheck:due:${bus.busId}`, SEAT_CHECK_EVERY_S))) return { ran: false, reason: "not due" };
  const refs = await references(bus.busId, ch);
  if (!refs.length) return { ran: false, reason: "no empty-bus picture" };
  // Use main stream (1080p, ~70-110 KB 5-frame FLV burst) so far back rows (4-8) are sharp enough to detect riders.
  const clip = await captureCameraClip(rec.deviceId, Number(ch.slice(2)) - 1, "main", { frames: 5, timeoutMs: 20_000 });
  const seatMap = cal.seats as Record<string, [number, number, number, number]>;
  const r = await checkSeats(clip.data, seatMap, refs, cal.cabin as [number, number, number, number] | null, { requestId: `seats-${bus.busId}-${ch}`, includeFrame: true });
  const label = bus.busNumber != null ? `Bus ${bus.busNumber}` : "A bus";
  if (r.camera_moved) {
    const proofKey = await storeSeatProof(bus.busId, r.frame_jpeg);
    const { data: chk } = await db
      .from("bus_seat_checks")
      .insert({ bus_id: bus.busId, trip_id: trip.id, channel: ch, camera_moved: true, people: r.people, evidence_blob_key: proofKey })
      .select("id")
      .maybeSingle();
    const toldKey = `seatcheck:moved-told:${bus.busId}:${ch}`;
    if (!(await cacheGet(toldKey))) {
      await cacheSet(toldKey, 1, 24 * 3600, false);
      await db.from("seat_check_alerts").insert({
        seat_check_id: chk?.id ?? null,
        bus_id: bus.busId,
        trip_id: trip.id,
        channel: ch,
        alert_kind: "CAMERA_MOVED",
        seats: [],
        evidence_blob_key: proofKey,
        people_count: r.people,
      });
      await notifyUsers(await managerIds(), {
        title: `${label}: ${ch} camera has moved`,
        message: `The ${ch} picture no longer matches the bus seats, so the seat check is paused. Point the camera back, or mark the seats again in Bus Fleet → Cameras.`,
        url: `/transport-manager/security?tab=seats`,
        type: "SEAT_CHECK",
        push: { tag: `seatcheck-moved-${bus.busId}`, data: { kind: "SEAT_CHECK" } },
      });
    }
    return { ran: true, channel: ch, cameraMoved: true };
  }
  const summary = summarizeSeats(r.seats, await boardedSeats(trip.id));
  const seatDetails = r.seats.map((s) => ({
    code: s.code,
    score: s.score,
    change: s.change,
    head: s.head,
    hidden: s.hidden,
    kind: s.kind ?? (s.hidden || s.score == null ? "hidden" : s.score >= 0.7 ? "person" : "empty"),
    objectLabel: s.object_label ?? null,
  }));
  const overlayAll = {
    seats: seatMap,
    people: r.people_boxes ?? [],
    bags: r.bag_boxes ?? [],
  };
  // 2 checks in a row per seat (one Redis key per trip), then 15 min quiet for that seat.
  const streakKey = `seatcheck:streak:${trip.id}`;
  const prev = (await cacheGet<Record<string, number>>(streakKey)) ?? {};
  const streaks: Record<string, number> = {};
  for (const code of summary.unmarked) streaks[code] = nextSeatStreak(prev[code] ?? 0, true);
  await cacheSet(streakKey, streaks, 15 * 60, false);
  const warned: string[] = [];
  for (const [code, n] of Object.entries(streaks)) {
    const quietKey = `seatcheck:quiet:${trip.id}:${code}`;
    if (n >= SEAT_STREAK && !(await cacheGet(quietKey))) {
      await cacheSet(quietKey, 1, SEAT_QUIET_S, false);
      warned.push(code);
    }
  }
  const objStreakKey = `seatcheck:obj-streak:${trip.id}`;
  const prevObj = (await cacheGet<Record<string, number>>(objStreakKey)) ?? {};
  const objStreaks: Record<string, number> = {};
  for (const code of summary.objectSeats) objStreaks[code] = nextSeatStreak(prevObj[code] ?? 0, true);
  await cacheSet(objStreakKey, objStreaks, 15 * 60, false);
  const objWarned: string[] = [];
  for (const [code, n] of Object.entries(objStreaks)) {
    const quietKey = `seatcheck:obj-quiet:${trip.id}:${code}`;
    if (n >= SEAT_STREAK && !(await cacheGet(quietKey))) {
      await cacheSet(quietKey, 1, SEAT_QUIET_S, false);
      objWarned.push(code);
    }
  }
  const needProof = warned.length > 0 || objWarned.length > 0;
  const proofKey = needProof ? await storeSeatProof(bus.busId, r.frame_jpeg) : null;
  const { data: chk } = await db
    .from("bus_seat_checks")
    .insert({
      bus_id: bus.busId,
      trip_id: trip.id,
      channel: ch,
      people: r.people,
      not_on_seat: r.not_on_seat,
      occupied: summary.occupied,
      unmarked: summary.unmarked,
      hidden: summary.hidden,
      far: summary.far,
      object_seats: summary.objectSeats,
      seat_details: seatDetails,
      evidence_blob_key: proofKey,
      overlay_boxes: needProof ? overlayAll : null,
    })
    .select("id")
    .maybeSingle();
  // Store ALL marked seat boxes in overlay_boxes so the Security proof viewer proves every seat was checked
  // (highlighted seats come from alert.seats).
  if (warned.length) {
    await db.from("seat_check_alerts").insert({
      seat_check_id: chk?.id ?? null,
      bus_id: bus.busId,
      trip_id: trip.id,
      channel: ch,
      alert_kind: "UNMARKED_RIDER",
      seats: warned,
      evidence_blob_key: proofKey,
      overlay_boxes: overlayAll,
      people_count: r.people,
    });
    const { data: conductor } = trip.conductor_id ? await supabaseAdmin.from("staff").select("user_id").eq("id", trip.conductor_id).maybeSingle() : { data: null };
    const seats = warned.join(", ");
    const what = warned.length === 1 ? `Someone is sitting in seat ${seats}` : `People are sitting in seats ${seats}`;
    const msg = `${what} with no attendance marked. Ask them to scan, or mark them on the seat map.`;
    const push = { tag: `seatcheck-${trip.id}`, data: { kind: "SEAT_CHECK" } };
    const conductorId = (conductor as { user_id?: string } | null)?.user_id;
    if (conductorId) await notifyUsers([conductorId], { title: `${label}: seat without attendance`, message: msg, url: "/conductor/seat-map", type: "SEAT_CHECK", push });
    await notifyUsers((await managerIds()).filter((id) => id !== conductorId), { title: `${label}: seat without attendance`, message: msg, url: "/transport-manager/security?tab=seats", type: "SEAT_CHECK", push });
  }
  if (objWarned.length) {
    const labels: Record<string, string> = {};
    for (const c of objWarned) labels[c] = summary.objectLabels[c] || "non_human_object";
    await db.from("seat_check_alerts").insert({
      seat_check_id: chk?.id ?? null,
      bus_id: bus.busId,
      trip_id: trip.id,
      channel: ch,
      alert_kind: "NON_HUMAN_OBJECT",
      seats: objWarned,
      object_labels: labels,
      evidence_blob_key: proofKey,
      overlay_boxes: overlayAll,
      people_count: r.people,
    });
    const desc = objWarned.map((c) => `${c} (${objectLabelText(labels[c])})`).join(", ");
    await notifyUsers(await managerIds(), {
      title: `${label}: non-human object on seat`,
      message: `Seat${objWarned.length === 1 ? "" : "s"} ${desc} changed with no person detected. Open Security to inspect the photo and resolve.`,
      url: "/transport-manager/security?tab=seats",
      type: "SEAT_CHECK",
      push: { tag: `seatcheck-obj-${trip.id}`, data: { kind: "SEAT_CHECK" } },
    });
  }
  return { ran: true, channel: ch, occupied: summary.occupied.length, unmarked: summary.unmarked, objectSeats: summary.objectSeats, warned };
}
async function maybeCollectReference(busId: number, deviceId: string, channel: string) {
  if (!(await getSeatCalibration(busId, channel))) return;
  if (!(await due(`seatcheck:ref-due:${busId}:${channel}`, REFERENCE_EVERY_S))) return;
  const clip = await captureCameraClip(deviceId, Number(channel.slice(2)) - 1, "sub", { frames: 5, timeoutMs: 20_000 });
  const pic = await framePicture(clip.data, { requestId: `seatref-${busId}-${channel}`, contentType: clip.contentType });
  if (pic.people > 0) return; // someone inside: not an empty-bus picture
  await db.from("camera_seat_references").insert({ bus_id: busId, channel, jpeg_b64: pic.jpeg, source: "auto" });
  // Keep the calibration picture and the newest auto pictures.
  const { data } = await db.from("camera_seat_references").select("id").eq("bus_id", busId).eq("channel", channel).eq("source", "auto").order("taken_at", { ascending: false });
  const old = (data || []).slice(MAX_REFERENCES - 1).map((r: { id: string }) => r.id);
  if (old.length) await db.from("camera_seat_references").delete().in("id", old);
}
/** Latest seat check of a bus (manager view). */
export async function latestSeatCheck(busId: number) {
  const { data } = await db
    .from("bus_seat_checks")
    .select("checked_at, channel, camera_moved, people, not_on_seat, occupied, unmarked, hidden, far, object_seats, seat_details")
    .eq("bus_id", busId)
    .order("checked_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return data ?? null;
}
