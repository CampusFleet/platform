import { supabaseAdmin } from "@/lib/supabaseClient";
import { cacheDel, cacheGet, cacheSet } from "@/lib/redis";
import { analyzeImage, cosineDistance, FaceServiceError, toVectorLiteral } from "@/lib/face/client";
import { getMatchThreshold, parseVector } from "@/lib/gate/processor";
import { calculateDistanceKm } from "@/lib/utils";
import { notifyUsers } from "@/lib/notifications/notify";
import { isCmsv6Error } from "./cmsv6";
import { captureCameraClip, FrameError } from "./frame";
import { isJpeg, storeEvidence } from "@/lib/gate/evidence";
import { publishOpsEvent } from "@/lib/gate/ops-events";
import { normalizeCameraFunctions, DEFAULT_HEADCOUNT_TOLERANCE, type CameraFunctions } from "./camera-functions";
import { COOLDOWN_S, EMPTY_STREAK, MOVING_KMH, STREAK, inEmptyCheckWindow, isOver, nextStreak, roundCount } from "./headcount";
import { minutesOf, pickScanBooking, shiftEndMin } from "@/lib/trips/auto-run";
import { autoRunTrip } from "@/lib/trips/auto-run-server";
import { isFaceIdOnForBus } from "@/lib/attendance/server-policy";
import { addFlag } from "@/lib/trust/flags";

/**
 * Recorder cameras doing work (server-only):
 * - `runHeadcount`: called by the minute poller for each online bus; counts people on the cameras set to
 *   "Head count" while the bus has a trip in progress and is moving; alerts manager + that trip's conductor.
 * - `runEmptyBusCheck`: after a run ends and the bus is standing, the same cameras look for anyone left on board
 *   (a sleeping child, a forgotten rider); two pictures in a row with someone → alert managers + conductor once.
 * - `scanStudentOnBus`: "Scan my face on the bus" from the student portal; 1:1 match of the signed-in student
 *   against faces in the bus camera picture; marks boarded on the run of the shift happening now (the bus
 *   must be on, i.e. its recorder online; the driver does not have to tap Start) and returns the seat.
 * Pictures are never stored. Identity always comes from the caller (session), never the request body.
 */
const db = supabaseAdmin as any; // MDVR/headcount columns are not in database.types yet
const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const IN_PROGRESS = "IN_PROGRESS";

interface RecorderRow {
  bus_id: number;
  device_id_no: string;
  channel_names: string[] | null;
  camera_functions: unknown;
  headcount_tolerance: number | null;
  online: boolean | null;
  last_latitude: number | null;
  last_longitude: number | null;
  last_gps_at: string | null;
}

async function recorderFor(busId: number): Promise<{ row: RecorderRow; fns: CameraFunctions } | null> {
  const { data, error } = await db
    .from("mdvr_device_config")
    .select("bus_id, device_id_no, channel_names, camera_functions, headcount_tolerance, online, last_latitude, last_longitude, last_gps_at")
    .eq("bus_id", busId)
    .maybeSingle();
  if (error || !data?.device_id_no) return null; // includes "migration 20261207 not applied"
  const count = Array.isArray(data.channel_names) && data.channel_names.length ? data.channel_names.length : 4;
  return { row: data as RecorderRow, fns: normalizeCameraFunctions(data.camera_functions, count) };
}

async function tripInProgress(busId: number): Promise<{ id: string; conductor_id: string | null; shift_id: string | null } | null> {
  const { data } = await supabaseAdmin
    .from("trips")
    .select("id, conductor_id, shift_id")
    .eq("bus_id", busId)
    .eq("trip_date", todayIst())
    .eq("status", IN_PROGRESS)
    .limit(1)
    .maybeSingle();
  return (data as any) ?? null;
}

const due = async (key: string, intervalS: number) => {
  if (await cacheGet<number>(key)) return false;
  await cacheSet(key, Date.now(), Math.max(20, intervalS - 5), false);
  return true;
};

async function notify(userIds: string[], title: string, message: string, url: string, busId: number) {
  await notifyUsers(userIds, {
    title,
    message,
    url,
    type: "HEADCOUNT_ALERT",
    push: { tag: `headcount-${busId}`, data: { kind: "HEADCOUNT_ALERT" } },
  });
}

// ── head count ─────────────────────────────────────────────────────────────

export interface HeadcountRun {
  ran: boolean;
  reason?: string;
  people?: number;
  boarded?: number;
  alerted?: boolean;
}

export async function runHeadcount(bus: { busId: number; busNumber: number | null }, status: { online: boolean; speedKmh: number }): Promise<HeadcountRun> {
  if (!status.online) return { ran: false, reason: "offline" };
  const rec = await recorderFor(bus.busId);
  if (!rec) return { ran: false, reason: "no recorder or settings" };
  const channels = Object.entries(rec.fns).filter(([, f]) => f.headcount);
  if (!channels.length) return { ran: false, reason: "no head-count camera" };
  const trip = await tripInProgress(bus.busId);
  if (!trip) return { ran: false, reason: "no trip in progress" };
  if (status.speedKmh < MOVING_KMH) return { ran: false, reason: "not moving" };
  const interval = Math.min(...channels.map(([, f]) => f.intervalS));
  if (!(await due(`headcount:due:${bus.busId}`, interval))) return { ran: false, reason: "not due" };

  // All head-count cameras at once, so the round fits in the one-minute poll.
  const results = await Promise.all(
    channels.map(async ([ch, f]) => {
      try {
        // Sub-stream FLV 5-frame burst (~27-35 KB, HLS fallback) is enough to count people.
        const clip = await captureCameraClip(rec.row.device_id_no, Number(ch.slice(2)) - 1, "sub", { frames: 5, timeoutMs: 20_000 });
        const a = await analyzeImage(clip.data, { people: true, faces: false, contentType: clip.contentType, requestId: `hc-${bus.busId}-${ch}`, timeoutMs: 20_000 });
        return { ch, people: a.people?.count ?? 0, crewAllowance: f.crewAllowance };
      } catch {
        return null; // A camera that fails this round is skipped; the others still count.
      }
    })
  );
  const perChannel = results.filter((r): r is { ch: string; people: number; crewAllowance: number } => r !== null);
  if (!perChannel.length) return { ran: false, reason: "no picture" };

  const people = roundCount(perChannel);
  const { count: boarded } = await supabaseAdmin
    .from("bus_reservations")
    .select("id", { count: "exact", head: true })
    .eq("trip_id", trip.id)
    .eq("status", "BOARDED");
  const tolerance = Number.isInteger(rec.row.headcount_tolerance) ? Number(rec.row.headcount_tolerance) : DEFAULT_HEADCOUNT_TOLERANCE;
  const over = isOver(people, boarded ?? 0, tolerance);
  const streakKey = `headcount:streak:${trip.id}`;
  const streak = nextStreak((await cacheGet<number>(streakKey)) ?? 0, over);
  if (streak === 0) await cacheDel(streakKey);
  else await cacheSet(streakKey, streak, 30 * 60, false);

  let alerted = false;
  const quietKey = `headcount:quiet:${trip.id}`;
  if (streak >= STREAK && !(await cacheGet(quietKey))) {
    await cacheSet(quietKey, 1, COOLDOWN_S, false);
    alerted = true;
    const label = bus.busNumber != null ? `Bus ${bus.busNumber}` : "A bus";
    const extra = people - (boarded ?? 0);
    const msg = `Cameras count ${people} people but ${boarded ?? 0} students are marked on board (${extra} more). Check who has not scanned.`;
    const [{ data: managers }, { data: conductor }] = await Promise.all([
      supabaseAdmin.from("users").select("id").in("role", ["admin", "transport_admin", "transport_manager"]),
      trip.conductor_id ? supabaseAdmin.from("staff").select("user_id").eq("id", trip.conductor_id).maybeSingle() : Promise.resolve({ data: null }),
    ]);
    await notify([...(managers || []).map((m) => m.id), (conductor as any)?.user_id], `${label}: more people than boarded`, msg, `/transport-manager/buses/${bus.busId}`, bus.busId);
  }

  await db.from("bus_headcounts").insert({
    bus_id: bus.busId,
    trip_id: trip.id,
    people,
    boarded: boarded ?? 0,
    tolerance,
    over,
    alerted,
    speed_kmh: status.speedKmh,
    channels: Object.fromEntries(perChannel.map((c) => [c.ch, c.people])),
  });
  return { ran: true, people, boarded: boarded ?? 0, alerted };
}

// ── empty bus after the run ───────────────────────────────────────────────
export async function runEmptyBusCheck(bus: { busId: number; busNumber: number | null }, status: { online: boolean; speedKmh: number }, nowMs = Date.now()): Promise<HeadcountRun> {
  if (!status.online) return { ran: false, reason: "offline" };
  if (status.speedKmh >= MOVING_KMH) return { ran: false, reason: "moving" };
  const { data: ended } = await db
    .from("trips")
    .select("id, conductor_id, completed_at")
    .eq("bus_id", bus.busId)
    .eq("trip_date", todayIst())
    .eq("status", "COMPLETED")
    .not("completed_at", "is", null)
    .order("completed_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!ended || !inEmptyCheckWindow(new Date(ended.completed_at).getTime(), nowMs)) return { ran: false, reason: "no run just ended" };
  // Another run of this bus already going: people on board are its riders.
  if (await tripInProgress(bus.busId)) return { ran: false, reason: "next run started" };
  const doneKey = `emptycheck:done:${ended.id}`;
  if (await cacheGet(doneKey)) return { ran: false, reason: "already checked" };
  const rec = await recorderFor(bus.busId);
  if (!rec) return { ran: false, reason: "no recorder or settings" };
  const channels = Object.entries(rec.fns).filter(([, f]) => f.headcount);
  if (!channels.length) return { ran: false, reason: "no head-count camera" };
  if (!(await due(`emptycheck:due:${bus.busId}`, 60))) return { ran: false, reason: "not due" };
  const results = await Promise.all(
    channels.map(async ([ch, f]) => {
      try {
        const clip = await captureCameraClip(rec.row.device_id_no, Number(ch.slice(2)) - 1, "sub", { frames: 5, timeoutMs: 20_000 });
        const a = await analyzeImage(clip.data, { people: true, faces: false, contentType: clip.contentType, requestId: `empty-${bus.busId}-${ch}`, timeoutMs: 20_000 });
        return { people: a.people?.count ?? 0, crewAllowance: f.crewAllowance };
      } catch {
        return null;
      }
    })
  );
  const seen = results.filter((r): r is { people: number; crewAllowance: number } => r !== null);
  if (!seen.length) return { ran: false, reason: "no picture" };
  const people = roundCount(seen);
  const streakKey = `emptycheck:streak:${ended.id}`;
  const streak = nextStreak((await cacheGet<number>(streakKey)) ?? 0, people > 0);
  if (streak === 0) await cacheDel(streakKey);
  else await cacheSet(streakKey, streak, 30 * 60, false);
  let alerted = false;
  if (streak >= EMPTY_STREAK) {
    await cacheSet(doneKey, 1, 6 * 3600, false);
    alerted = true;
    const label = bus.busNumber != null ? `Bus ${bus.busNumber}` : "A bus";
    const [{ data: managers }, { data: conductor }] = await Promise.all([
      supabaseAdmin.from("users").select("id").in("role", ["transport_admin", "transport_manager"]),
      ended.conductor_id ? supabaseAdmin.from("staff").select("user_id").eq("id", ended.conductor_id).maybeSingle() : Promise.resolve({ data: null }),
    ]);
    await notify(
      [...(managers || []).map((m) => m.id), (conductor as any)?.user_id],
      `${label}: someone may still be on board`,
      `The run has ended but the cameras still see ${people} ${people === 1 ? "person" : "people"} on the bus. Check the bus before it is locked.`,
      `/transport-manager/buses/${bus.busId}`,
      bus.busId,
    );
  }
  return { ran: true, people, alerted };
}

// ── "Scan my face on the bus" ─────────────────────────────────────────────

export type BusScanResult =
  | { ok: true; busNumber: number | null; seatNumber: string | null; channel: string; alreadyBoarded: boolean }
  | { ok: false; code: BusScanCode; message: string; retry: boolean };

export type BusScanCode =
  | "NO_TRIP"
  | "NOT_PILOT"
  | "NO_CAMERA"
  | "RECORDER_OFFLINE"
  | "NOT_ENROLLED"
  | "TOO_FAR"
  | "LOCATION_NEEDED"
  | "WAIT"
  | "NO_FACE"
  | "FACE_TOO_SMALL"
  | "NO_MATCH"
  | "SPOOF"
  | "CAMERA_ERROR"
  | "SERVICE_ERROR"
  | "SAVE_ERROR";

const fail = (code: BusScanCode, message: string, retry = true): BusScanResult => ({ ok: false, code, message, retry });
/** Max distance between the student's phone and the bus GPS when the bus position is fresh. */
const MAX_PHONE_TO_BUS_KM = 0.15;
const BUS_GPS_FRESH_MS = 3 * 60_000;

export async function scanStudentOnBus(studentId: string, phone: { latitude?: number; longitude?: number }): Promise<BusScanResult> {
  // One face-scan try every 15 s per student (transient/setup failures release the key below).
  const rateKey = `busscan:rate:${studentId}`;
  if (await cacheGet(rateKey)) return fail("WAIT", "Wait a few seconds before trying again.");
  await cacheSet(rateKey, 1, 15, false);
  const releaseAndFail = async (code: BusScanCode, message: string, retry = true): Promise<BusScanResult> => {
    await cacheDel(rateKey).catch(() => {});
    return fail(code, message, retry);
  };

  // The booking of the shift happening now (60 min before its start until its end), whatever the run's
  // status: the bus being on (recorder online) is what matters, not whether the driver tapped Start.
  const { data: bookings } = await supabaseAdmin
    .from("bus_reservations")
    .select("id, bus_id, trip_id, shift_id, chosen_seat, status, shifts(start_time, end_time), trips(departure_time, arrival_time)")
    .eq("student_id", studentId)
    .eq("reservation_date", todayIst());
  const nowMin = (() => {
    const d = new Date(Date.now() + 5.5 * 3600_000);
    return d.getUTCHours() * 60 + d.getUTCMinutes();
  })();
  const pick = pickScanBooking(
    ((bookings || []) as any[]).map((b) => {
      const startMin = minutesOf(b.shifts?.start_time || b.trips?.departure_time);
      return {
        id: String(b.id),
        busId: b.bus_id == null ? null : Number(b.bus_id),
        tripId: b.trip_id ?? null,
        shiftId: b.shift_id ?? null,
        status: String(b.status),
        startMin,
        endMin: startMin == null ? null : shiftEndMin(startMin, b.shifts?.end_time || b.trips?.arrival_time),
      };
    }),
    nowMin
  );
  if (!pick) return releaseAndFail("NO_TRIP", "No ride booked right now.", false);
  const booking: any = (bookings || []).find((b: any) => String(b.id) === pick.id);
  const busId = Number(booking.bus_id);
  // Face ID pilot: only buses in `faceIdBusIds` (empty = every bus) scan faces (docs/BOARDING_LAYERS.md).
  if (!(await isFaceIdOnForBus(busId))) {
    return releaseAndFail("NOT_PILOT", "Face ID is not on for your bus yet. Use “Mark me on the bus”.", false);
  }

  // Load trip fallback, bus number, recorder config, and consented templates in parallel.
  const [tripLookup, busRes, rec, tplRes] = await Promise.all([
    !booking.trip_id && booking.shift_id
      ? supabaseAdmin
          .from("trips")
          .select("id")
          .eq("bus_id", busId)
          .eq("shift_id", booking.shift_id)
          .eq("trip_date", todayIst())
          .neq("status", "CANCELLED")
          .limit(1)
          .maybeSingle()
      : Promise.resolve({ data: booking.trip_id ? { id: booking.trip_id } : null }),
    supabaseAdmin.from("buses").select("bus_number").eq("id", busId).maybeSingle(),
    recorderFor(busId),
    db
      .from("face_templates")
      .select("id, embedding, model_version, biometric_consents!inner(withdrawn_at)")
      .eq("student_id", studentId)
      .is("revoked_at", null)
      .is("biometric_consents.withdrawn_at", null)
      .limit(12),
  ]);
  const tripId: string | null = (tripLookup as any)?.data?.id ?? null;
  if (!tripId) return releaseAndFail("NO_TRIP", "Your bus has no run for this shift today. Ask the conductor.", false);
  const busNumber = (busRes.data as any)?.bus_number ?? null;
  if (booking.status === "BOARDED") {
    await cacheDel(rateKey).catch(() => {});
    return { ok: true, busNumber, seatNumber: booking.chosen_seat ?? null, channel: "", alreadyBoarded: true };
  }

  const faceChannels = rec ? Object.entries(rec.fns).filter(([, f]) => f.face).map(([ch]) => ch) : [];
  if (!rec || !faceChannels.length) return releaseAndFail("NO_CAMERA", "This bus has no face camera. Use another way to board.", false);
  // Lagaam only has the recorder online while the engine is on.
  if (rec.row.online !== true) return releaseAndFail("RECORDER_OFFLINE", "Your bus is off. Try again when it starts.", true);

  // Presence: the phone must be near the bus when the bus position is fresh.
  const busFresh = rec.row.last_gps_at && Date.now() - new Date(rec.row.last_gps_at).getTime() < BUS_GPS_FRESH_MS && rec.row.last_latitude != null;
  if (busFresh) {
    if (phone.latitude == null || phone.longitude == null) return releaseAndFail("LOCATION_NEEDED", "Allow location so we can check you are at the bus.");
    const km = calculateDistanceKm(phone.latitude, phone.longitude, Number(rec.row.last_latitude), Number(rec.row.last_longitude));
    if (km > MAX_PHONE_TO_BUS_KM) return releaseAndFail("TOO_FAR", "Get on the bus first.", true);
  }

  // Same rule as match_face_v2: a template counts only with consent that was not withdrawn.
  const templates = (tplRes?.data || []) as { id: string; embedding?: unknown; model_version?: string }[];
  if (!templates.length) return releaseAndFail("NOT_ENROLLED", "Set up Face ID in your profile first.", false);
  const hasStoredEmbeddings = templates.some((t) => t.embedding !== undefined);

  let sawFace = false;
  let sawSmall = false;
  let sawSpoof = false;
  let cameraErrors = 0;
  let serviceErrors = 0;
  let lastCh: string | null = null;
  let lastFrameJpeg: string | null = null;
  let lastFacesDetected = 0;
  const tried = faceChannels.slice(0, 2);
  for (const ch of tried) {
    let a;
    try {
      // Main stream (1080p): HTTP-FLV 5-frame burst (~75-95 KB, ~1-3 s warm) with HLS fallback.
      const clip = await captureCameraClip(rec.row.device_id_no, Number(ch.slice(2)) - 1, "main", { frames: 5, timeoutMs: 20_000 });
      a = await analyzeImage(clip.data, {
        people: false,
        faces: true,
        pad: true,
        maxFaces: 5,
        skipLowQuality: true,
        includeFrame: true,
        contentType: clip.contentType,
        requestId: `scan-${studentId}-${ch}`,
        timeoutMs: 20_000,
      });
    } catch (e) {
      // One camera failing must not stop the next face camera from being tried.
      if (isCmsv6Error(e) || e instanceof FrameError) {
        cameraErrors++;
        continue;
      }
      if (e instanceof FaceServiceError) {
        serviceErrors++;
        continue;
      }
      throw e;
    }
    lastCh = ch;
    lastFacesDetected = a.faces.length;
    if (a.frame_jpeg) lastFrameJpeg = a.frame_jpeg;
    if (a.faces.length) sawFace = true;
    const threshold = await getMatchThreshold(a.model_version);
    const localVectors = hasStoredEmbeddings
      ? templates
          .filter((t) => t.model_version === a.model_version)
          .map((t) => parseVector(t.embedding))
          .filter((v): v is number[] => Boolean(v && v.length > 0))
      : [];
    for (const f of a.faces) {
      if (f.quality.reasons.includes("FACE_TOO_SMALL")) sawSmall = true;
      if (!f.template) continue;
      if (f.pad && !f.pad.passed) {
        sawSpoof = true;
        continue;
      }
      let matchedDistance: number | null = null;
      if (hasStoredEmbeddings) {
        let best = Infinity;
        for (const vec of localVectors) {
          if (vec.length !== f.template.length) continue;
          const d = cosineDistance(f.template, vec);
          if (d < best) best = d;
        }
        if (best <= threshold) matchedDistance = best;
      } else {
        const { data: m, error } = await supabaseAdmin.rpc("match_face_v2" as never, {
          p_embedding: toVectorLiteral(f.template),
          p_model_version: a.model_version,
          p_threshold: threshold,
          p_candidates: [studentId],
          p_limit: 1,
        } as never);
        if (error) return releaseAndFail("SERVICE_ERROR", "Face check is busy. Try again in a moment.");
        if ((m as any[])?.[0]?.student_id === studentId) matchedDistance = Number((m as any[])[0].distance);
      }
      if (matchedDistance != null) {
        // A run nobody started yet starts now (same rule as the recorder-based start).
        await autoRunTrip(tripId, "START", "AUTO_BOARDING", "First student boarded by face scan").catch(() => null);
        const saved = await markBoarded(studentId, busId, tripId, booking, ch, matchedDistance, {
          frameJpeg: a.frame_jpeg ?? null,
          latitude: phone.latitude ?? (rec.row.last_latitude != null ? Number(rec.row.last_latitude) : null),
          longitude: phone.longitude ?? (rec.row.last_longitude != null ? Number(rec.row.last_longitude) : null),
          auto: false,
        });
        if (!saved) return fail("SAVE_ERROR", "Your face matched, but boarding could not be saved. Try again.");
        return { ok: true, busNumber, seatNumber: booking.chosen_seat ?? null, channel: ch, alreadyBoarded: false };
      }
    }
  }
  if (!sawFace && cameraErrors + serviceErrors === tried.length) {
    return serviceErrors
      ? releaseAndFail("SERVICE_ERROR", "Face check is busy. Try again in a moment.")
      : releaseAndFail("CAMERA_ERROR", "Could not get a picture from the bus camera. Try again.");
  }
  if (sawSpoof) {
    await logBusScanIncident({
      busId,
      tripId,
      studentId,
      bookingId: booking.id != null ? String(booking.id) : null,
      channel: lastCh,
      reason: "SPOOF",
      facesDetected: lastFacesDetected,
      latitude: phone.latitude ?? (rec.row.last_latitude != null ? Number(rec.row.last_latitude) : 0),
      longitude: phone.longitude ?? (rec.row.last_longitude != null ? Number(rec.row.last_longitude) : 0),
      frameJpeg: lastFrameJpeg,
    });
    return fail("SPOOF", "We could not confirm a live face. Look at the camera without a phone or photo in front.");
  }
  if (!sawFace) return fail("NO_FACE", "No face seen. Stand on the marked spot and look up at the camera.");
  if (sawSmall) return fail("FACE_TOO_SMALL", "Your face looks too small. Move closer to the camera and look up.");
  await logBusScanIncident({
    busId,
    tripId,
    studentId,
    channel: lastCh,
    reason: "NO_MATCH",
    facesDetected: lastFacesDetected,
    latitude: phone.latitude ?? (rec.row.last_latitude != null ? Number(rec.row.last_latitude) : 0),
    longitude: phone.longitude ?? (rec.row.last_longitude != null ? Number(rec.row.last_longitude) : 0),
    frameJpeg: lastFrameJpeg,
  });
  return fail("NO_MATCH", "We could not match your face. Look straight at the camera and try again.");
}

async function uploadFaceProof(busId: number, frameJpeg: string | null | undefined): Promise<string | null> {
  if (!frameJpeg || !process.env.EVIDENCE_READ_WRITE_TOKEN) return null;
  const buf = Buffer.from(frameJpeg, "base64");
  if (buf.length === 0 || buf.length > 1_500_000 || !isJpeg(buf)) return null;
  return await storeEvidence(`bus-scan/${busId}/${Date.now()}.jpg`, buf).catch(() => null);
}

async function logBusScanIncident(input: {
  busId: number;
  tripId: string;
  studentId: string | null;
  /** The student's booking (trust incident dedupe per trip). */
  bookingId?: string | null;
  channel: string | null;
  reason: "SPOOF" | "NO_MATCH" | "UNVERIFIED_RIDER";
  facesDetected: number;
  latitude: number;
  longitude: number;
  frameJpeg: string | null;
  source?: "BUS_FACE_SCAN" | "PASSIVE_BUS_SCAN";
  speedKmh?: number;
}) {
  try {
    const evidenceKey = await uploadFaceProof(input.busId, input.frameJpeg);
    const incidentType = input.reason === "SPOOF" ? "LIVENESS_SPOOF_ATTEMPT" : "UNAUTHORIZED_INTRUDER";
    const severity = input.reason === "SPOOF" ? "CRITICAL" : input.reason === "UNVERIFIED_RIDER" ? "HIGH" : "MEDIUM";
    const ins = await db
      .from("bus_security_incidents")
      .insert({
        bus_id: input.busId,
        trip_id: input.tripId,
        incident_type: incidentType,
        severity,
        stop_name: null,
        latitude: input.latitude,
        longitude: input.longitude,
        matched_student_id: input.studentId,
        evidence_blob_key: evidenceKey,
        status: "ACTIVE",
        metadata: {
          source: input.source ?? "BUS_FACE_SCAN",
          channel: input.channel,
          reason: input.reason,
          faces_detected: input.facesDetected,
          ...(input.speedKmh != null ? { speed_kmh: input.speedKmh } : {}),
        },
      })
      .select("id")
      .maybeSingle();
    if (!ins?.error && ins?.data?.id) {
      await publishOpsEvent({
        type: "INCIDENT",
        busId: input.busId,
        incidentId: String(ins.data.id),
        incidentType,
      }).catch(() => {});
    }
  } catch (e) {
    console.warn("[bus-scan] incident log failed:", (e as Error).message);
  }
  // Trust incident FACE_SPOOF (docs/STUDENT_TRUST.md): only with a matched student. Best effort.
  if (input.reason === "SPOOF" && input.studentId) {
    await addFlag({
      studentId: input.studentId,
      kind: "FACE_SPOOF",
      busId: input.busId,
      bookingId: input.bookingId ?? null,
      details: { source: input.source ?? "BUS_FACE_SCAN", channel: input.channel, facesDetected: input.facesDetected },
    }).catch(() => null);
  }
}

/** Saves the boarding (attendance row + booking BOARDED, plus optional private proof photo + GPS). False when either write failed. */
async function markBoarded(
  studentId: string,
  busId: number,
  tripId: string,
  booking: any,
  channel: string,
  distance: number,
  proof?: { frameJpeg?: string | null; latitude?: number | null; longitude?: number | null; auto?: boolean }
): Promise<boolean> {
  const at = new Date().toISOString();
  const evidenceKey = await uploadFaceProof(busId, proof?.frameJpeg);
  const att = await supabaseAdmin.from("attendance_records").upsert(
    {
      id: `att-buscam-${tripId}-${studentId}`,
      student_id: studentId,
      bus_id: busId,
      trip_id: tripId,
      reservation_id: booking.id,
      method: "BIOMETRIC_FACE_ID",
      status: "BOARDED",
      verified_by: proof?.auto ? `Bus camera ${channel} (auto)` : `Bus camera ${channel}`,
      notes: `${proof?.auto ? "Auto passive bus camera scan" : "Student-started bus camera scan"}; distance ${distance.toFixed(3)}`,
      timestamp: at,
      lock_status: "UNLOCKED",
      unlocked_by: "FACE_ID",
      unlock_timestamp: at,
      ...(evidenceKey ? { evidence_blob_key: evidenceKey } : {}),
      ...(proof?.latitude != null ? { latitude: proof.latitude } : {}),
      ...(proof?.longitude != null ? { longitude: proof.longitude } : {}),
    } as any,
    { onConflict: "id", ignoreDuplicates: true }
  );
  if (att.error) {
    console.error("[bus-scan] attendance save failed:", att.error.message);
    return false;
  }
  const res = await supabaseAdmin
    .from("bus_reservations")
    .update({ status: "BOARDED", boarded_at: at, lock_status: "UNLOCKED", unlocked_by: "FACE_ID", unlock_timestamp: at, roaming_status: null, ...(booking.trip_id ? {} : { trip_id: tripId }) } as any)
    .eq("id", booking.id)
    .neq("status", "BOARDED");
  if (res.error) {
    console.error("[bus-scan] booking update failed:", res.error.message);
    return false;
  }
  return true;
}

// ── Passive low-speed face check (CH1) ───────────────────────────────────

/** Runs during IN_PROGRESS trips whenever speed < 10 km/h (pickups, unscheduled dropoffs, slow traffic). */
export const PASSIVE_LOW_SPEED_KMH = 10;
const PASSIVE_EVERY_S = 60;
const PASSIVE_QUIET_S = 5 * 60;

export interface PassiveFaceScanRun {
  ran: boolean;
  reason?: string;
  autoBoarded?: number;
  seenBoarded?: number;
  alerts?: number;
}

export async function runPassiveFaceScan(
  bus: { busId: number; busNumber: number | null },
  status: { online: boolean; speedKmh: number; latitude?: number | null; longitude?: number | null }
): Promise<PassiveFaceScanRun> {
  if (!status.online) return { ran: false, reason: "offline" };
  if (status.speedKmh >= PASSIVE_LOW_SPEED_KMH) return { ran: false, reason: "moving fast" };
  if (!(await isFaceIdOnForBus(bus.busId))) return { ran: false, reason: "not a Face ID bus" };
  const rec = await recorderFor(bus.busId);
  if (!rec) return { ran: false, reason: "no recorder" };
  const faceChannels = Object.entries(rec.fns).filter(([, f]) => f.face).map(([ch]) => ch);
  if (!faceChannels.length) return { ran: false, reason: "no face camera" };
  const trip = await tripInProgress(bus.busId);
  if (!trip) return { ran: false, reason: "no trip in progress" };
  if (!(await due(`passivescan:due:${bus.busId}`, PASSIVE_EVERY_S))) return { ran: false, reason: "not due" };

  const ch = faceChannels[0];
  let a;
  try {
    const clip = await captureCameraClip(rec.row.device_id_no, Number(ch.slice(2)) - 1, "main", { frames: 5, timeoutMs: 20_000 });
    a = await analyzeImage(clip.data, {
      people: false,
      faces: true,
      pad: true,
      maxFaces: 5,
      skipLowQuality: true,
      includeFrame: true,
      contentType: clip.contentType,
      requestId: `passive-${bus.busId}-${ch}`,
      timeoutMs: 20_000,
    });
  } catch {
    return { ran: false, reason: "capture or analyze failed" };
  }
  const usableFaces = a.faces.filter((f) => f.template);
  if (!usableFaces.length) return { ran: true, autoBoarded: 0, seenBoarded: 0, alerts: 0 };

  const { data: roster } = await supabaseAdmin
    .from("bus_reservations")
    .select("id, student_id, trip_id, chosen_seat, status")
    .eq("trip_id", trip.id)
    .in("status", ["ASSIGNED", "BOARDED"]);
  const activeRoster = (roster || []) as { id: string; student_id: string; trip_id: string | null; chosen_seat: string | null; status: string }[];
  const rosterIds = Array.from(new Set(activeRoster.map((r) => r.student_id)));
  const rosterByStudent = new Map(activeRoster.map((r) => [r.student_id, r]));

  const templatesRes = rosterIds.length
    ? await db
        .from("face_templates")
        .select("student_id, embedding, model_version, biometric_consents!inner(withdrawn_at)")
        .in("student_id", rosterIds)
        .is("revoked_at", null)
        .is("biometric_consents.withdrawn_at", null)
    : { data: [] as any[] };
  const vectorsByStudent = new Map<string, number[][]>();
  for (const t of (templatesRes?.data || []) as { student_id: string; embedding?: unknown; model_version?: string }[]) {
    if (t.model_version !== a.model_version) continue;
    const vec = parseVector(t.embedding);
    if (!vec?.length) continue;
    const list = vectorsByStudent.get(t.student_id) ?? [];
    list.push(vec);
    vectorsByStudent.set(t.student_id, list);
  }

  const threshold = await getMatchThreshold(a.model_version);
  const lat = status.latitude ?? (rec.row.last_latitude != null ? Number(rec.row.last_latitude) : 0);
  const lon = status.longitude ?? (rec.row.last_longitude != null ? Number(rec.row.last_longitude) : 0);
  let autoBoarded = 0;
  let seenBoarded = 0;
  let alerts = 0;
  const matchedStudents = new Set<string>();

  for (const f of usableFaces) {
    if (f.pad && !f.pad.passed) {
      const qk = `passivescan:spoof-quiet:${bus.busId}`;
      if (!(await cacheGet(qk))) {
        await cacheSet(qk, 1, PASSIVE_QUIET_S, false);
        await logBusScanIncident({
          busId: bus.busId,
          tripId: trip.id,
          studentId: null,
          channel: ch,
          reason: "SPOOF",
          facesDetected: a.faces.length,
          latitude: lat,
          longitude: lon,
          frameJpeg: a.frame_jpeg ?? null,
          source: "PASSIVE_BUS_SCAN",
          speedKmh: status.speedKmh,
        });
        alerts++;
      }
      continue;
    }
    let bestStudent: string | null = null;
    let bestDist = Infinity;
    for (const [sid, vecs] of Array.from(vectorsByStudent.entries())) {
      if (matchedStudents.has(sid)) continue;
      for (const vec of vecs) {
        if (vec.length !== f.template!.length) continue;
        const d = cosineDistance(f.template!, vec);
        if (d < bestDist) {
          bestDist = d;
          bestStudent = sid;
        }
      }
    }
    if (bestStudent && bestDist <= threshold) {
      matchedStudents.add(bestStudent);
      const bk = rosterByStudent.get(bestStudent);
      if (!bk) continue;
      if (bk.status === "ASSIGNED") {
        const ok = await markBoarded(bestStudent, bus.busId, trip.id, bk, ch, bestDist, {
          frameJpeg: a.frame_jpeg ?? null,
          latitude: lat || null,
          longitude: lon || null,
          auto: true,
        });
        if (ok) autoBoarded++;
      } else {
        await supabaseAdmin
          .from("bus_reservations")
          .update({ last_seen_at: new Date().toISOString() } as any)
          .eq("id", bk.id);
        seenBoarded++;
      }
    } else {
      const qk = `passivescan:unverified-quiet:${bus.busId}`;
      if (!(await cacheGet(qk))) {
        await cacheSet(qk, 1, PASSIVE_QUIET_S, false);
        await logBusScanIncident({
          busId: bus.busId,
          tripId: trip.id,
          studentId: null,
          channel: ch,
          reason: "UNVERIFIED_RIDER",
          facesDetected: a.faces.length,
          latitude: lat,
          longitude: lon,
          frameJpeg: a.frame_jpeg ?? null,
          source: "PASSIVE_BUS_SCAN",
          speedKmh: status.speedKmh,
        });
        alerts++;
      }
    }
  }
  return { ran: true, autoBoarded, seenBoarded, alerts };
}
