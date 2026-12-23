import crypto from "crypto";
import { db } from "@/lib/supabaseClient";
import { cacheDel, cacheGet, cacheSet } from "@/lib/redis";
import { renderInterCampusEmail, sendEmail, type InterCampusEmailPayload, type InterCampusEmailTemplate } from "@/lib/email";
import { notifyUsers } from "@/lib/notifications/notify";
import { renderTermsUpdateEmail, termsContactEmail } from "@/lib/terms-server";
import { COMMUTER_ROLES, filterRecipientsByRole } from "@/lib/notifications/recipients";
import { writeAudit, SYSTEM_ACTOR } from "@/lib/audit/log";
import { assignTripSeats } from "@/lib/students/seating";
import { invalidateTripLive } from "@/lib/trips/live-snapshot";
import { STAFF_RAW_KEY } from "@/lib/transport-admin-data";
import { CLIENT_STATE_MASTER_KEY } from "@/lib/client-state-data";
import {
  buildFleetHoldWindows,
  DEFAULT_TRIP_CUTOFF_MINUTES,
  parseHHMM,
  selectInterCampusBusAndCrew,
  type AllocatorBus,
  type AllocatorCrewAssignment,
  type AllocatorStaffMember,
  type AllocatorTripSlice,
  type TimeWindow,
} from "./inter-campus-allocator";

/**
 * Inter-campus trip RSVP tokens, durable paced email outbox, deferred override responses,
 * pre-cutoff reminders, and automated cutoff bus right-sizing/optimization.
 *
 * Security invariants:
 * - Tokens are 256-bit random base64url strings; DB stores ONLY SHA-256 hashes.
 * - Outbox `encrypted_token` uses AES-256-GCM while PENDING and is wiped to NULL on SENT / CANCELLED / FAILED.
 * - Never exposes raw trip_id, trip_code, or trip_group_id in emails, RSVP landing page, or commuter APIs.
 */

export const MIN_DOWNSIZE_SEAT_SAVINGS = 6;
const OUTBOX_MAX_ATTEMPTS = 3;
const OUTBOX_BATCH_LIMIT = 20;
const OUTBOX_SPACING_MS = 250;

export class InterCampusRsvpError extends Error {
  constructor(message: string, public status = 400, public code?: string) {
    super(message);
  }
}

function getOutboxKey(): Buffer {
  const secret = process.env.EMAIL_TOKEN_KEY || process.env.STUDENT_PASS_SECRET || process.env.JWT_SECRET || "";
  if (secret.length < 32) {
    throw new Error("EMAIL_TOKEN_KEY or JWT_SECRET must be at least 32 characters.");
  }
  return crypto.createHash("sha256").update(`cf-ic-outbox:${secret}`).digest();
}

export function generateRsvpToken(): { raw: string; hash: string } {
  const raw = crypto.randomBytes(32).toString("base64url");
  return { raw, hash: hashRsvpToken(raw) };
}

export function hashRsvpToken(raw: string): string {
  return crypto.createHash("sha256").update(raw).digest("hex");
}

export function encryptOutboxToken(raw: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getOutboxKey(), iv);
  const enc = Buffer.concat([cipher.update(raw, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString("base64url")}.${tag.toString("base64url")}.${enc.toString("base64url")}`;
}

export function decryptOutboxToken(sealed: string): string | null {
  try {
    const [ivB64, tagB64, dataB64] = sealed.split(".");
    if (!ivB64 || !tagB64 || !dataB64) return null;
    const decipher = crypto.createDecipheriv("aes-256-gcm", getOutboxKey(), Buffer.from(ivB64, "base64url"));
    decipher.setAuthTag(Buffer.from(tagB64, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(dataB64, "base64url")), decipher.final()]).toString("utf8");
  } catch {
    return null;
  }
}

export function appBaseUrl(): string {
  const raw =
    process.env.NEXT_PUBLIC_APP_URL ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "") ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "") ||
    "http://localhost:3000";
  return raw.replace(/\/+$/, "");
}

function formatDateReadable(dateStr: string | null | undefined): string {
  if (!dateStr) return "";
  try {
    return new Date(`${dateStr}T00:00:00Z`).toLocaleDateString("en-IN", {
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    });
  } catch {
    return dateStr;
  }
}

function formatTimeReadable(hhmm: string | null | undefined): string {
  const mins = parseHHMM(hhmm);
  if (mins == null) return hhmm || "";
  const h24 = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h24 % 12 || 12}:${String(m).padStart(2, "0")} ${h24 >= 12 ? "PM" : "AM"}`;
}

function formatCutoffReadable(iso: string | null | undefined): string | null {
  if (!iso) return null;
  try {
    return new Date(iso).toLocaleString("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "numeric",
      month: "short",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    }) + " IST";
  } catch {
    return iso;
  }
}

/**
 * Computes standard trip RSVP cutoff timestamp (ISO UTC):
 * Always matches the regular daily trip cutoff rule (30 minutes before departure by default).
 */
export function computeDefaultRsvpCutoffIso(
  tripDate: string,
  departureHHMM: string,
  cutoffMinutes = DEFAULT_TRIP_CUTOFF_MINUTES
): string {
  const depMs = new Date(`${tripDate}T${departureHHMM}:00+05:30`).getTime();
  return new Date(depMs - cutoffMinutes * 60_000).toISOString();
}

/**
 * Pure right-sizing gate: only swap buses at cutoff when the new bus is meaningfully smaller
 * (>= 6 seats smaller) OR frees a peak commuter-route bus.
 */
export function shouldRightSizeBus(input: {
  currentCapacity: number;
  currentPeakProtected: boolean;
  candidateCapacity: number;
  candidatePeakProtected: boolean;
  minSeatSavings?: number;
}): boolean {
  const savings = input.minSeatSavings ?? MIN_DOWNSIZE_SEAT_SAVINGS;
  if (input.candidateCapacity > input.currentCapacity) return false;
  if (input.candidateCapacity <= input.currentCapacity - savings) return true;
  return !input.currentPeakProtected && input.candidatePeakProtected;
}

export interface QueuedEmailItem {
  dedupeKey: string;
  tripGroupId: string;
  recipientUserId: string | null;
  recipientEmail: string;
  template: InterCampusEmailTemplate;
  payload: InterCampusEmailPayload;
  rawToken?: string | null;
}

/** Idempotently enqueues emails into `notification_emails` (encrypting any RSVP token while PENDING). */
export async function queueInterCampusEmails(items: QueuedEmailItem[]): Promise<{ queued: number }> {
  const valid = items.filter((i) => i.recipientEmail && i.recipientEmail.includes("@"));
  if (valid.length === 0) return { queued: 0 };

  const rows = valid.map((item) => {
    const rendered = renderInterCampusEmail(item.template, item.payload, null);
    let sealed: string | null = null;
    if (item.rawToken) {
      try {
        sealed = encryptOutboxToken(item.rawToken);
      } catch {
        sealed = null;
      }
    }
    return {
      dedupe_key: item.dedupeKey,
      trip_group_id: item.tripGroupId,
      recipient_user_id: item.recipientUserId,
      recipient_email: item.recipientEmail.trim().toLowerCase(),
      subject: rendered.subject,
      template: item.template,
      payload: item.payload,
      encrypted_token: sealed,
      status: "PENDING",
      next_attempt_at: new Date().toISOString(),
    };
  });

  const { error } = await (db as any)
    .from("notification_emails")
    .upsert(rows, { onConflict: "dedupe_key", ignoreDuplicates: true });

  if (error) {
    console.warn("[ic-rsvp] outbox enqueue failed:", error.code || error.message);
    return { queued: 0 };
  }
  return { queued: rows.length };
}

/**
 * Drains up to `limit` queued emails sequentially (concurrency = 1 with pacing delay)
 * so Gmail SMTP never gets hit with parallel bursts.
 */
export async function drainNotificationEmailOutbox(limit = OUTBOX_BATCH_LIMIT): Promise<{ sent: number; failed: number; retried: number }> {
  const { data: claimed, error } = await (db as any).rpc("claim_notification_emails", { p_limit: limit });
  if (error || !claimed || claimed.length === 0) return { sent: 0, failed: 0, retried: 0 };

  let sent = 0;
  let failed = 0;
  let retried = 0;
  const baseUrl = appBaseUrl();

  for (let i = 0; i < claimed.length; i++) {
    const row = claimed[i] as {
      id: string;
      recipient_email: string;
      template: InterCampusEmailTemplate | "TERMS_UPDATE";
      payload: InterCampusEmailPayload;
      encrypted_token: string | null;
      attempts: number;
    };
    let rendered: { subject: string; text: string; html: string };
    if (row.template === "TERMS_UPDATE") {
      const tp = row.payload as unknown as { version: string; effectiveAt: string; summary: string };
      rendered = renderTermsUpdateEmail(tp, baseUrl, termsContactEmail());
    } else {

      const safePortalPath = row.payload?.portalPath === "/teacher/commute" ? "/teacher/commute" : "/portal";
      let actionUrl: string | null = null;
      if (row.template === "IC_INVITE" || row.template === "IC_REMINDER") {
        const rawToken = row.encrypted_token ? decryptOutboxToken(row.encrypted_token) : null;
        actionUrl = rawToken
          ? `${baseUrl}/inter-campus/rsvp?t=${encodeURIComponent(rawToken)}`
          : `${baseUrl}${safePortalPath}`;
      } else {
        actionUrl = `${baseUrl}${safePortalPath}`;
      }

      rendered = renderInterCampusEmail(row.template, row.payload || ({ title: "Inter-campus trip", originCampusName: "", destinationCampusName: "", tripDateLabel: "", departureTimeLabel: "" } as InterCampusEmailPayload), actionUrl);
    }
    const res = await sendEmail({
      to: row.recipient_email,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
      timeoutMs: 6000,
    });

    if (res.sent) {
      await (db as any)
        .from("notification_emails")
        .update({ status: "SENT", sent_at: new Date().toISOString(), encrypted_token: null, last_error: null })
        .eq("id", row.id);
      sent++;
    } else if (row.attempts >= OUTBOX_MAX_ATTEMPTS) {
      await (db as any)
        .from("notification_emails")
        .update({ status: "FAILED", encrypted_token: null, last_error: (res.reason || "SMTP send failed").slice(0, 240) })
        .eq("id", row.id);
      failed++;
    } else {
      const backoffMins = row.attempts === 1 ? 5 : 15;
      await (db as any)
        .from("notification_emails")
        .update({
          status: "PENDING",
          next_attempt_at: new Date(Date.now() + backoffMins * 60_000).toISOString(),
          last_error: (res.reason || "Retrying").slice(0, 240),
        })
        .eq("id", row.id);
      retried++;
    }

    if (i < claimed.length - 1) {
      await new Promise((r) => setTimeout(r, OUTBOX_SPACING_MS));
    }
  }

  return { sent, failed, retried };
}

export interface PublicRsvpInvite {
  title: string;
  originCampusName: string;
  destinationCampusName: string;
  tripDate: string;
  departureTime: string;
  returnDate: string | null;
  returnDepartureTime: string | null;
  busNumber: number | null;
  rsvpStatus: "INVITED" | "ACCEPTED" | "DECLINED" | "EXPIRED";
  cutoffAt: string | null;
  cutoffPassed: boolean;
  tripCancelled: boolean;
  manifestLocked: boolean;
  riderRole: "STUDENT" | "TEACHER";
  /** Only populated on authenticated /api/inter-campus/rsvp/mine responses (never raw trip_id/trip_code). */
  groupRef?: string;
}

async function resolveGroupSummaryForRider(
  tripId: string,
  riderRole: "STUDENT" | "TEACHER",
  rsvpStatus: string,
  tokenExpired: boolean
): Promise<{ invite: PublicRsvpInvite; tripGroupId: string } | null> {
  const { data: trip } = await (db as any)
    .from("trips")
    .select("id, trip_group_id, trip_leg, title, trip_date, departure_time, status, origin_campus_id, destination_campus_id, return_trip_id, bus_id, rsvp_cutoff_at, manifest_locked")
    .eq("id", tripId)
    .maybeSingle();
  if (!trip) return null;

  const groupId = String(trip.trip_group_id || trip.id);
  let main = trip;
  if (trip.trip_leg === "RETURN") {
    const { data: pairedOutbound } = await (db as any)
      .from("trips")
      .select("id, trip_group_id, trip_leg, title, trip_date, departure_time, status, origin_campus_id, destination_campus_id, return_trip_id, bus_id, rsvp_cutoff_at, manifest_locked")
      .eq("return_trip_id", trip.id)
      .limit(1)
      .maybeSingle();
    if (pairedOutbound) {
      main = pairedOutbound;
    } else {
      const { data: fallbackRow } = await (db as any)
        .from("trips")
        .select("id, trip_group_id, trip_leg, title, trip_date, departure_time, status, origin_campus_id, destination_campus_id, return_trip_id, bus_id, rsvp_cutoff_at, manifest_locked")
        .eq("trip_group_id", groupId)
        .in("trip_leg", ["OUTBOUND", "SINGLE"])
        .limit(1)
        .maybeSingle();
      if (fallbackRow) main = fallbackRow;
    }
  }

  const [retRes, campRes, busRes] = await Promise.all([
    main.return_trip_id
      ? (db as any).from("trips").select("trip_date, departure_time, status").eq("id", main.return_trip_id).maybeSingle()
      : Promise.resolve({ data: null }),
    db.from("campuses").select("id, name").in("id", [main.origin_campus_id, main.destination_campus_id].filter(Boolean) as string[]),
    main.bus_id != null ? db.from("buses").select("bus_number").eq("id", main.bus_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);

  const campMap = new Map((campRes.data || []).map((c) => [c.id, c.name || c.id]));
  const ret = retRes.data && retRes.data.status !== "CANCELLED" ? retRes.data : null;
  const cutoffPassed = Boolean(
    tokenExpired || main.manifest_locked || (main.rsvp_cutoff_at && Date.now() >= new Date(main.rsvp_cutoff_at).getTime())
  );

  return {
    tripGroupId: groupId,
    invite: {
      title: main.title || "Inter-campus shuttle",
      originCampusName: campMap.get(main.origin_campus_id) || "Origin campus",
      destinationCampusName: campMap.get(main.destination_campus_id) || "Destination campus",
      tripDate: main.trip_date || "",
      departureTime: String(main.departure_time || "").slice(0, 5),
      returnDate: ret?.trip_date ?? null,
      returnDepartureTime: ret?.departure_time ? String(ret.departure_time).slice(0, 5) : null,
      busNumber: busRes.data ? Number(busRes.data.bus_number) : null,
      rsvpStatus: (rsvpStatus === "ACCEPTED" || rsvpStatus === "DECLINED" || rsvpStatus === "EXPIRED" ? rsvpStatus : "INVITED"),
      cutoffAt: main.rsvp_cutoff_at ?? null,
      cutoffPassed,
      tripCancelled: main.status === "CANCELLED",
      manifestLocked: Boolean(main.manifest_locked),
      riderRole,
    },
  };
}

/** Strictly read-only lookup for GET /inter-campus/rsvp?t=... (safe for mail link scanners). */
export async function getRsvpPreviewByToken(rawToken: string): Promise<PublicRsvpInvite | null> {
  if (!rawToken || rawToken.length < 20 || rawToken.length > 128) return null;
  const hash = hashRsvpToken(rawToken);

  const [{ data: stuRow }, { data: teaRow }] = await Promise.all([
    (db as any)
      .from("bus_reservations")
      .select("trip_id, rsvp_status, rsvp_token_expires_at, student_id")
      .eq("rsvp_token_hash", hash)
      .maybeSingle(),
    (db as any)
      .from("teacher_reservations")
      .select("trip_id, rsvp_status, rsvp_token_expires_at, user_id")
      .eq("rsvp_token_hash", hash)
      .maybeSingle(),
  ]);

  const hit = stuRow
    ? { tripId: stuRow.trip_id, role: "STUDENT" as const, status: stuRow.rsvp_status, exp: stuRow.rsvp_token_expires_at }
    : teaRow
      ? { tripId: teaRow.trip_id, role: "TEACHER" as const, status: teaRow.rsvp_status, exp: teaRow.rsvp_token_expires_at }
      : null;
  if (!hit?.tripId) return null;

  const expired = Boolean(hit.exp && Date.now() >= new Date(hit.exp).getTime());
  const resolved = await resolveGroupSummaryForRider(hit.tripId, hit.role, hit.status, expired);
  return resolved?.invite ?? null;
}

async function bustRiderCaches(userIds: string[], tripIds: string[]) {
  await Promise.all([
    cacheDel(STAFF_RAW_KEY),
    cacheDel(CLIENT_STATE_MASTER_KEY),
    ...tripIds.map((id) => invalidateTripLive(id)),
    ...userIds.flatMap((uid) => [cacheDel(`ride:v2:${uid}`), cacheDel(`teacher-ride:${uid}`)]),
  ]).catch(() => {});
}

/** Executes ACCEPT or DECLINE using the opaque email RSVP token (POST only). */
export async function respondRsvpByToken(rawToken: string, decision: "ACCEPT" | "DECLINE") {
  if (!rawToken || rawToken.length < 20 || rawToken.length > 128) {
    throw new InterCampusRsvpError("Invalid invitation link.", 400, "INVALID_TOKEN");
  }
  const hash = hashRsvpToken(rawToken);
  const [{ data: stuRow }, { data: teaRow }] = await Promise.all([
    (db as any)
      .from("bus_reservations")
      .select("trip_id, student_id, rsvp_token_expires_at, student:students(user_id)")
      .eq("rsvp_token_hash", hash)
      .maybeSingle(),
    (db as any)
      .from("teacher_reservations")
      .select("trip_id, user_id, rsvp_token_expires_at")
      .eq("rsvp_token_hash", hash)
      .maybeSingle(),
  ]);

  if (!stuRow && !teaRow) {
    throw new InterCampusRsvpError("This invitation link is no longer valid or has expired.", 404, "TOKEN_NOT_FOUND");
  }

  const riderKind = stuRow ? "STUDENT" : "TEACHER";
  const riderId = stuRow ? String(stuRow.student_id) : String(teaRow.user_id);
  const actorUserId = stuRow ? (stuRow.student?.user_id ?? null) : String(teaRow.user_id);
  const tripId = String((stuRow || teaRow).trip_id);
  const exp = (stuRow || teaRow).rsvp_token_expires_at;

  if (exp && Date.now() >= new Date(exp).getTime()) {
    throw new InterCampusRsvpError("The RSVP cutoff has passed. Your regular daily bus was kept unchanged unless you already accepted.", 409, "CUTOFF_PASSED");
  }

  const { data: trip } = await (db as any).from("trips").select("id, trip_group_id, title").eq("id", tripId).maybeSingle();
  const groupId = String(trip?.trip_group_id || tripId);

  const { data: raw, error } = await (db as any).rpc("respond_inter_campus_rsvp", {
    p_trip_group_id: groupId,
    p_rider_kind: riderKind,
    p_rider_id: riderId,
    p_decision: decision,
    p_actor_user_id: actorUserId,
  });

  if (error) throw new InterCampusRsvpError("Could not record your response right now.", 500);
  const res = raw as { ok?: boolean; status?: number; code?: string; error?: string } | null;
  if (!res?.ok) throw new InterCampusRsvpError(res?.error || "Could not record your response.", res?.status || 409, res?.code);

  if (actorUserId) {
    await notifyUsers([actorUserId], {
      title: decision === "ACCEPT" ? "Inter-campus seat accepted" : "Inter-campus invitation declined",
      message:
        decision === "ACCEPT"
          ? `Your seat on ${trip?.title || "the inter-campus shuttle"} is confirmed. Conflicting regular daily rides are paused with zero charge.`
          : `You declined ${trip?.title || "the inter-campus shuttle"}. Your regular daily bus remains active.`,
      type: "INTER_CAMPUS_TRIP",
      url: riderKind === "STUDENT" ? "/portal" : "/teacher/commute",
    }).catch(() => {});
    await bustRiderCaches([actorUserId], [tripId]);
  }

  return { decision, status: decision === "ACCEPT" ? "ACCEPTED" : "DECLINED" };
}

/** Lists pending/accepted RSVP invitations for the signed-in student or teacher (My Commute). */
export async function listMyInterCampusInvites(userId: string, role: string): Promise<PublicRsvpInvite[]> {
  const isTeacher = role === "teacher";
  let riderKind: "STUDENT" | "TEACHER" = isTeacher ? "TEACHER" : "STUDENT";
  let rows: any[] = [];

  if (isTeacher) {
    const { data, error } = await (db as any)
      .from("teacher_reservations")
      .select("trip_id, rsvp_status, rsvp_token_expires_at, trip:trips(trip_group_id, trip_leg, rsvp_required, status, manifest_locked)")
      .eq("user_id", userId)
      .in("rsvp_status", ["INVITED", "ACCEPTED", "DECLINED"]);
    if (error) return [];
    rows = data || [];
  } else {
    const { data: stu } = await db.from("students").select("id").eq("user_id", userId).maybeSingle();
    if (!stu?.id) return [];
    const { data, error } = await (db as any)
      .from("bus_reservations")
      .select("trip_id, rsvp_status, rsvp_token_expires_at, trip:trips(trip_group_id, trip_leg, rsvp_required, status, manifest_locked)")
      .eq("student_id", stu.id)
      .in("rsvp_status", ["INVITED", "ACCEPTED", "DECLINED"]);
    if (error) return [];
    rows = data || [];
  }

  const seenGroups = new Set<string>();
  const invites: PublicRsvpInvite[] = [];
  for (const r of rows) {
    if (!r.trip?.rsvp_required) continue;
    if (r.trip.status === "CANCELLED" || r.trip.status === "COMPLETED") continue;
    if (r.trip.manifest_locked && r.rsvp_status !== "INVITED") continue;
    const gid = String(r.trip.trip_group_id || r.trip_id);
    if (seenGroups.has(gid)) continue;
    seenGroups.add(gid);

    const resolved = await resolveGroupSummaryForRider(
      String(r.trip_id),
      riderKind,
      String(r.rsvp_status),
      false
    );
    if (!resolved || resolved.invite.cutoffPassed || resolved.invite.tripCancelled) continue;
    invites.push({ ...resolved.invite, groupRef: gid });
  }
  return invites;
}

/** Session-bound Accept / Decline from My Commute (student or teacher). */
export async function respondRsvpForUser(userId: string, role: string, groupRef: string, decision: "ACCEPT" | "DECLINE") {
  const riderKind = role === "teacher" ? "TEACHER" : "STUDENT";
  let riderId = userId;
  if (riderKind === "STUDENT") {
    const { data: stu } = await db.from("students").select("id").eq("user_id", userId).maybeSingle();
    if (!stu?.id) throw new InterCampusRsvpError("No student profile found.", 404);
    riderId = String(stu.id);
  }

  const { data: raw, error } = await (db as any).rpc("respond_inter_campus_rsvp", {
    p_trip_group_id: groupRef,
    p_rider_kind: riderKind,
    p_rider_id: riderId,
    p_decision: decision,
    p_actor_user_id: userId,
  });

  if (error) throw new InterCampusRsvpError("Could not update your response.", 500);
  const res = raw as { ok?: boolean; status?: number; code?: string; error?: string } | null;
  if (!res?.ok) throw new InterCampusRsvpError(res?.error || "Could not update your response.", res?.status || 409, res?.code);

  await bustRiderCaches([userId], []);
  return { decision, status: decision === "ACCEPT" ? "ACCEPTED" : "DECLINED" };
}

/** Sends one reminder 2 hours before departure (when lead time >= 3 hours) to INVITED riders and notifies ops with a tally. */
export async function sendInterCampusRsvpReminders(nowMs = Date.now()): Promise<{ remindedGroups: number }> {
  const twoHoursAhead = new Date(nowMs + 2 * 3600_000).toISOString();
  const nowIso = new Date(nowMs).toISOString();

  const { data: due, error } = await (db as any)
    .from("trips")
    .select("id, trip_group_id, title, trip_date, departure_time, origin_campus_id, destination_campus_id, return_trip_id, rsvp_cutoff_at, created_at")
    .eq("trip_kind", "INTER_CAMPUS")
    .eq("rsvp_required", true)
    .in("trip_leg", ["SINGLE", "OUTBOUND"])
    .in("status", ["SCHEDULED", "DELAYED"])
    .eq("manifest_locked", false)
    .is("rsvp_reminder_sent_at", null)
    .gt("rsvp_cutoff_at", nowIso)
    .lte("rsvp_cutoff_at", twoHoursAhead);

  if (error || !due?.length) return { remindedGroups: 0 };

  const groups = new Map<string, any[]>();
  for (const row of due as any[]) {
    const gid = String(row.trip_group_id || row.id);
    const arr = groups.get(gid) || [];
    arr.push(row);
    groups.set(gid, arr);
  }

  let remindedGroups = 0;
  for (const [groupId, groupRows] of Array.from(groups.entries())) {
    const trip = groupRows[0];
    const depMs = new Date(`${trip.trip_date}T${String(trip.departure_time || "00:00").slice(0, 5)}:00+05:30`).getTime();
    const leadMs = depMs - new Date(trip.created_at || 0).getTime();
    const untilDepMs = depMs - nowMs;
    if (leadMs < 3 * 3600_000 || untilDepMs > 2 * 3600_000) continue;

    // Fetch all outbound legs in this convoy group so every bus's riders get reminded once.
    const { data: allOutLegs } = await (db as any)
      .from("trips")
      .select("id")
      .eq("trip_group_id", groupId)
      .in("trip_leg", ["SINGLE", "OUTBOUND"])
      .in("status", ["SCHEDULED", "DELAYED"]);
    const groupOutIds = ((allOutLegs || []) as { id: string }[]).map((r) => r.id);
    if (groupOutIds.length === 0) continue;

    // Atomic claim across all outbound legs so overlapping ticks never send twice.
    const { data: claimed } = await (db as any)
      .from("trips")
      .update({ rsvp_reminder_sent_at: new Date(nowMs).toISOString() })
      .in("id", groupOutIds)
      .is("rsvp_reminder_sent_at", null)
      .select("id");
    if (!claimed?.length) continue;

    const [{ data: stuRows }, { data: teaRows }, { data: campuses }, { data: opsUsers }] = await Promise.all([
      (db as any)
        .from("bus_reservations")
        .select("student_id, rsvp_status, student:students(user_id)")
        .in("trip_id", groupOutIds),
      (db as any)
        .from("teacher_reservations")
        .select("user_id, rsvp_status")
        .in("trip_id", groupOutIds),
      db.from("campuses").select("id, name").in("id", [trip.origin_campus_id, trip.destination_campus_id].filter(Boolean) as string[]),
      db.from("users").select("id").in("role", ["super_admin", "transport_admin", "transport_manager"]),
    ]);

    const invitedStuUsers = ((stuRows || []) as any[])
      .filter((r) => r.rsvp_status === "INVITED")
      .map((r) => r.student?.user_id)
      .filter(Boolean) as string[];
    const invitedTeaUsers = ((teaRows || []) as any[])
      .filter((r) => r.rsvp_status === "INVITED")
      .map((r) => r.user_id)
      .filter(Boolean) as string[];
    const allInvitedUserIds = Array.from(new Set([...invitedStuUsers, ...invitedTeaUsers]));

    const allRes = [...((stuRows || []) as any[]), ...((teaRows || []) as any[])];
    const acceptedCount = allRes.filter((r) => r.rsvp_status === "ACCEPTED").length;
    const invitedCount = allRes.filter((r) => r.rsvp_status === "INVITED").length;
    const declinedCount = allRes.filter((r) => r.rsvp_status === "DECLINED").length;
    const cutoffLabel = formatCutoffReadable(trip.rsvp_cutoff_at);
    const campMap = new Map((campuses || []).map((c) => [c.id, c.name || c.id]));

    const tasks: Promise<unknown>[] = [];
    if (opsUsers?.length) {
      tasks.push(
        notifyUsers(
          (opsUsers as { id: string }[]).map((u) => u.id),
          {
            title: "Inter-campus RSVP heads-up (2h to departure)",
            message: `${trip.title || "Inter-campus shuttle"} (${trip.trip_date}): ${acceptedCount} accepted, ${invitedCount} pending, ${declinedCount} declined. Locks at ${cutoffLabel}.`,
            type: "INTER_CAMPUS_CREW",
            url: "/super-admin/trips",
          }
        ).catch(() => {})
      );
    }

    if (allInvitedUserIds.length > 0) {
      tasks.push(
        notifyUsers(await filterRecipientsByRole(invitedStuUsers, COMMUTER_ROLES), {
          title: "Reminder: confirm your inter-campus trip",
          message: `Please accept or decline ${trip.title || "your inter-campus shuttle"} by ${cutoffLabel}.`,
          type: "INTER_CAMPUS_TRIP",
          url: "/portal",
        }).catch(() => {}),
        notifyUsers(await filterRecipientsByRole(invitedTeaUsers, ["teacher"]), {
          title: "Reminder: confirm your inter-campus trip",
          message: `Please accept or decline ${trip.title || "your inter-campus shuttle"} by ${cutoffLabel}.`,
          type: "INTER_CAMPUS_TRIP",
          url: "/teacher/commute",
        }).catch(() => {})
      );
      const { data: userRows } = await db.from("users").select("id, email, full_name").in("id", allInvitedUserIds);
      tasks.push(
        queueInterCampusEmails(
          (userRows || [])
            .filter((u) => u.email)
            .map((u) => ({
              dedupeKey: `ic_remind:${groupId}:${u.id}`,
              tripGroupId: groupId,
              recipientUserId: u.id,
              recipientEmail: u.email!,
              template: "IC_REMINDER" as const,
              payload: {
                recipientName: u.full_name,
                title: trip.title || "Inter-campus shuttle",
                originCampusName: campMap.get(trip.origin_campus_id) || "Origin",
                destinationCampusName: campMap.get(trip.destination_campus_id) || "Destination",
                tripDateLabel: formatDateReadable(trip.trip_date),
                departureTimeLabel: formatTimeReadable(String(trip.departure_time || "").slice(0, 5)),
                cutoffLabel,
              },
            }))
        )
      );
    }

    await Promise.all(tasks);
    remindedGroups++;
  }

  return { remindedGroups };
}

/**
 * Cutoff optimization sweep (called every 5 min from /api/cron/fleet-readiness):
 * 1. Expires pending INVITED seats & scrubs tokens.
 * 2. Auto-cancels trips with 0 confirmed riders (releases all bus(es)/crew immediately).
 * 3. Collapses multi-bus convoys down to 1 bus via collapse_inter_campus_convoy() when accepted headcount fits,
 *    or right-sizes a single bus down if >= 6 seats smaller or frees a peak commuter bus.
 * 4. Assigns seats (teachers front!), freezes dynamic_route_plans, notifies each confirmed rider with their own bus.
 */
export async function optimizeDueInterCampusTrips(nowMs = Date.now()): Promise<{ optimized: number; autoCancelled: number; rightSized: number }> {
  const nowIso = new Date(nowMs).toISOString();
  const { data: due, error } = await (db as any)
    .from("trips")
    .select("id, trip_group_id, title, trip_date, departure_time, arrival_time, origin_campus_id, destination_campus_id, bus_id, driver_id, conductor_id, route_id, return_trip_id, hold_fleet_until_date, convoy_index, convoy_size")
    .eq("trip_kind", "INTER_CAMPUS")
    .eq("rsvp_required", true)
    .in("trip_leg", ["SINGLE", "OUTBOUND"])
    .in("status", ["SCHEDULED", "DELAYED"])
    .is("rsvp_optimized_at", null)
    .lte("rsvp_cutoff_at", nowIso);

  if (error || !due?.length) return { optimized: 0, autoCancelled: 0, rightSized: 0 };

  const seenGroups = new Set<string>();
  const uniqueDue: any[] = [];
  for (const row of due as any[]) {
    const gid = String(row.trip_group_id || row.id);
    if (seenGroups.has(gid)) continue;
    seenGroups.add(gid);
    uniqueDue.push(row);
  }

  let optimized = 0;
  let autoCancelled = 0;
  let rightSized = 0;

  for (const trip of uniqueDue) {
    const groupId = String(trip.trip_group_id || trip.id);
    const lockKey = `ic:opt:${groupId}`;
    if (await cacheGet<string>(lockKey)) continue;
    await cacheSet(lockKey, "1", 300);

    try {
      const { data: expRaw, error: expErr } = await (db as any).rpc("expire_inter_campus_invites", { p_trip_group_id: groupId });
      if (expErr || !expRaw?.ok) continue;

      const confirmedTotal = Number(expRaw.confirmedTotal || 0);
      const tripIds = (expRaw.tripIds || [trip.id]) as string[];

      const [{ data: groupTrips }, { data: campuses }, { data: staffRows }, { data: buses }, { data: crew }, { data: shifts }, { data: routes }, { data: users }] =
        await Promise.all([
          (db as any)
            .from("trips")
            .select("id, trip_leg, convoy_index, convoy_size, trip_date, departure_time, arrival_time, bus_id, driver_id, conductor_id, status, return_trip_id, origin_campus_id, destination_campus_id")
            .eq("trip_group_id", groupId)
            .neq("status", "CANCELLED"),
          db.from("campuses").select("id, name").in("id", [trip.origin_campus_id, trip.destination_campus_id].filter(Boolean) as string[]),
          db.from("staff").select("id, full_name, role, is_active, user_id").in("role", ["driver", "conductor"]),
          db.from("buses").select("id, bus_number, registration_no, capacity, status, campus_id, current_route_id"),
          db.from("bus_crew_assignments").select("bus_id, driver_id, conductor_id"),
          db.from("shifts").select("id, start_time, end_time, direction, is_active, is_special"),
          db.from("routes").select("id, route_kind, is_active"),
          db.from("users").select("id, campus_id"),
        ]);

      const legs = ((groupTrips || []) as any[]).length ? ((groupTrips || []) as any[]) : [trip];
      const outboundLegs = legs
        .filter((l) => l.trip_leg === "SINGLE" || l.trip_leg === "OUTBOUND" || !l.trip_leg)
        .sort((a, b) => Number(a.convoy_index || 1) - Number(b.convoy_index || 1));
      const returnLegs = legs
        .filter((l) => l.trip_leg === "RETURN")
        .sort((a, b) => Number(a.convoy_index || 1) - Number(b.convoy_index || 1));
      const primaryOut = outboundLegs[0] || trip;
      const retTrip = returnLegs[0] || null;

      const campMap = new Map((campuses || []).map((c) => [c.id, c.name || c.id]));
      const origName = campMap.get(primaryOut.origin_campus_id || trip.origin_campus_id) || "Origin";
      const destName = campMap.get(primaryOut.destination_campus_id || trip.destination_campus_id) || "Destination";

      // 0 confirmed riders -> auto-cancel whole trip / convoy and free fleet immediately!
      if (confirmedTotal === 0) {
        await (db as any)
          .from("trips")
          .update({
            status: "CANCELLED",
            hold_fleet_until_date: null,
            rsvp_optimized_at: new Date(nowMs).toISOString(),
            rsvp_optimization_note: "Auto-cancelled at cutoff: 0 riders accepted.",
            ended_by: "AUTO_NO_RIDERS",
          })
          .in("id", tripIds);
        await (db as any)
          .from("dynamic_route_plans")
          .update({ status: "CANCELLED", updated_at: new Date(nowMs).toISOString() })
          .in("trip_id", tripIds);

        await writeAudit(SYSTEM_ACTOR, {
          action: "INTER_CAMPUS_AUTO_CANCELLED",
          entity: "Trip",
          entityId: primaryOut.id,
          reason: `0 riders accepted by RSVP cutoff (${expRaw.studentsExpired || 0} student, ${expRaw.teachersExpired || 0} teacher invites expired).`,
        });

        const { data: opsUsers } = await db
          .from("users")
          .select("id")
          .in("role", ["super_admin", "transport_admin", "transport_manager"]);
        const staffMap = new Map((staffRows || []).map((s) => [s.id, s.user_id]));
        const crewUsers = legs
          .flatMap((l) => [l.driver_id, l.conductor_id])
          .map((id: string | null) => (id ? staffMap.get(id) : null))
          .filter(Boolean) as string[];
        await notifyUsers(
          Array.from(new Set([...(opsUsers || []).map((u) => u.id), ...crewUsers])),
          {
            title: "Inter-campus trip auto-cancelled",
            message: `${trip.title || "Inter-campus shuttle"} (${trip.trip_date}) had 0 confirmed riders at cutoff. Bus and crew returned to regular fleet.`,
            type: "INTER_CAMPUS_CREW",
            url: "/super-admin/trips",
          }
        ).catch(() => {});

        await bustRiderCaches([], tripIds);
        autoCancelled++;
        optimized++;
        continue;
      }

      const busById = new Map((buses || []).map((b) => [Number(b.id), b]));
      const curBus = primaryOut.bus_id != null ? busById.get(Number(primaryOut.bus_id)) : undefined;
      const keepSameBus = Boolean(
        returnLegs.length > 0 &&
          returnLegs.length === outboundLegs.length &&
          outboundLegs.every((o, i) => Number(returnLegs[i]?.bus_id) === Number(o.bus_id))
      );

      let survivingOutbound = outboundLegs;
      let survivingReturn = returnLegs;
      let finalBusId = Number(primaryOut.bus_id);
      let finalBusNumber = curBus ? Number(curBus.bus_number) : null;
      let finalDriverId = primaryOut.driver_id as string | null;
      let finalConductorId = primaryOut.conductor_id as string | null;
      let note =
        outboundLegs.length > 1
          ? `Locked ${outboundLegs.length}-bus convoy for ${confirmedTotal} confirmed rider(s).`
          : `Locked for ${confirmedTotal} confirmed rider(s) on Bus ${finalBusNumber ?? "assigned"}.`;

      const startMin = parseHHMM(primaryOut.departure_time);
      const endMin = parseHHMM(primaryOut.arrival_time) ?? (startMin != null ? startMin + 60 : null);
      if (startMin != null && endMin != null) {
        const retStart = retTrip ? parseHHMM(retTrip.departure_time) : null;
        const retEnd = retTrip ? parseHHMM(retTrip.arrival_time) ?? (retStart != null ? retStart + 60 : null) : null;
        const endDate = retTrip?.trip_date && retTrip.trip_date > primaryOut.trip_date ? retTrip.trip_date : primaryOut.trip_date;

        const { data: otherTrips } = await (db as any)
          .from("trips")
          .select("id, bus_id, driver_id, conductor_id, route_id, shift_id, status, trip_date, departure_time, arrival_time, trip_kind, hold_fleet_until_date")
          .gte("trip_date", primaryOut.trip_date)
          .lte("trip_date", endDate)
          .neq("status", "CANCELLED");

        const shiftById = new Map((shifts || []).map((s) => [s.id, s]));
        const slices: AllocatorTripSlice[] = (otherTrips || [])
          .filter((ot: any) => !tripIds.includes(ot.id))
          .map((ot: any) => {
            const sh = ot.shift_id ? shiftById.get(ot.shift_id) : null;
            const sMin = parseHHMM(sh?.start_time || ot.departure_time);
            const eMin = parseHHMM(sh?.end_time || ot.arrival_time) ?? (sMin != null ? sMin + 90 : null);
            if (sMin == null || eMin == null) return null;
            return {
              id: ot.id,
              busId: ot.bus_id != null ? Number(ot.bus_id) : null,
              driverId: ot.driver_id ?? null,
              conductorId: ot.conductor_id ?? null,
              routeId: ot.route_id ?? null,
              status: ot.status ?? null,
              startMin: sMin,
              endMin: eMin,
              tripDate: ot.trip_date,
              tripKind: ot.trip_kind ?? null,
              holdFleetUntilDate: ot.hold_fleet_until_date ?? null,
            } as AllocatorTripSlice;
          })
          .filter(Boolean) as AllocatorTripSlice[];

        const regWindows: TimeWindow[] = (shifts || [])
          .filter((s) => s.is_active !== false && !s.is_special && s.direction !== "CAMPUS_TO_CAMPUS")
          .map((s) => {
            const sMin = parseHHMM(s.start_time);
            const eMin = parseHHMM(s.end_time) ?? (sMin != null ? sMin + 75 : null);
            return sMin != null && eMin != null ? { startMin: sMin, endMin: eMin } : null;
          })
          .filter(Boolean) as TimeWindow[];
        const peakByRoute = new Map<string, TimeWindow[]>();
        for (const r of routes || []) {
          if (r.route_kind !== "INTER_CAMPUS" && r.is_active !== false) peakByRoute.set(r.id, regWindows);
        }

        const staffById = new Map<string, AllocatorStaffMember>(
          (staffRows || []).map((m) => [m.id, { id: m.id, fullName: m.full_name || "Staff", role: m.role || "", isActive: m.is_active !== false, userId: m.user_id ?? null }])
        );
        const allBuses: AllocatorBus[] = (buses || []).map((b) => ({
          id: Number(b.id),
          busNumber: Number(b.bus_number),
          registrationNo: b.registration_no || String(b.bus_number),
          capacity: Number(b.capacity || 0),
          status: b.status || "ACTIVE",
          campusId: b.campus_id ?? null,
          currentRouteId: b.current_route_id ?? null,
        }));
        const allCrew: AllocatorCrewAssignment[] = (crew || []).map((c) => ({
          busId: Number(c.bus_id),
          driverId: c.driver_id ?? null,
          conductorId: c.conductor_id ?? null,
        }));
        const userCampusMap = new Map((users || []).map((u) => [u.id, u.campus_id ?? null]));

        const datedWindows = buildFleetHoldWindows({
          tripDate: primaryOut.trip_date,
          outboundWindow: { startMin, endMin },
          returnDate: keepSameBus ? retTrip?.trip_date : null,
          returnWindow: keepSameBus && retStart != null && retEnd != null ? { startMin: retStart, endMin: retEnd } : null,
          keepBusBetweenDays: keepSameBus,
        });

        const alloc = selectInterCampusBusAndCrew({
          originCampusId: primaryOut.origin_campus_id || trip.origin_campus_id,
          totalRiders: confirmedTotal,
          datedWindows,
          buses: allBuses,
          existingTripsOnDate: slices,
          crewAssignments: allCrew,
          staffById,
          userCampusByUserId: userCampusMap,
          peakWindowsByRouteId: peakByRoute,
        });

        if (outboundLegs.length > 1 && alloc.selected) {
          // Multi-bus convoy fits inside 1 single bus after RSVP cutoff -> collapse atomically!
          const best = alloc.selected;
          const targetOut = primaryOut;
          const sourceOutIds = outboundLegs.slice(1).map((l) => l.id);
          const collapseNote = `Collapsed ${outboundLegs.length} buses → Bus ${best.bus.busNumber} (${best.bus.capacity} seats) for ${confirmedTotal} confirmed rider(s).`;

          const { data: outCol, error: outColErr } = await (db as any).rpc("collapse_inter_campus_convoy", {
            p_target_trip_id: targetOut.id,
            p_source_trip_ids: sourceOutIds,
            p_new_bus_id: best.bus.id,
            p_new_driver_id: best.driver?.id ?? null,
            p_new_conductor_id: best.conductor?.id ?? null,
            p_note: collapseNote,
          });

          if (!outColErr && outCol?.ok) {
            finalBusId = best.bus.id;
            finalBusNumber = best.bus.busNumber;
            finalDriverId = best.driver?.id ?? null;
            finalConductorId = best.conductor?.id ?? null;
            survivingOutbound = [{ ...targetOut, bus_id: best.bus.id, driver_id: finalDriverId, conductor_id: finalConductorId }];
            note = collapseNote;
            rightSized++;

            if (returnLegs.length > 1) {
              let retBest = keepSameBus ? best : null;
              if (!retBest && retTrip && retStart != null && retEnd != null) {
                const retWin = [{ date: retTrip.trip_date, startMin: retStart, endMin: retEnd }];
                const dAlloc = selectInterCampusBusAndCrew({
                  originCampusId: retTrip.origin_campus_id || trip.destination_campus_id,
                  totalRiders: confirmedTotal,
                  datedWindows: retWin,
                  buses: allBuses,
                  existingTripsOnDate: slices,
                  crewAssignments: allCrew,
                  staffById,
                  userCampusByUserId: userCampusMap,
                  peakWindowsByRouteId: peakByRoute,
                });
                const oAlloc = dAlloc.selected
                  ? dAlloc
                  : selectInterCampusBusAndCrew({
                      originCampusId: primaryOut.origin_campus_id || trip.origin_campus_id,
                      totalRiders: confirmedTotal,
                      datedWindows: retWin,
                      buses: allBuses,
                      existingTripsOnDate: slices,
                      crewAssignments: allCrew,
                      staffById,
                      userCampusByUserId: userCampusMap,
                      peakWindowsByRouteId: peakByRoute,
                    });
                retBest = oAlloc.selected;
              }
              if (retBest) {
                const { data: retCol, error: retColErr } = await (db as any).rpc("collapse_inter_campus_convoy", {
                  p_target_trip_id: returnLegs[0].id,
                  p_source_trip_ids: returnLegs.slice(1).map((l) => l.id),
                  p_new_bus_id: retBest.bus.id,
                  p_new_driver_id: retBest.driver?.id ?? null,
                  p_new_conductor_id: retBest.conductor?.id ?? null,
                  p_note: collapseNote,
                });
                if (!retColErr && retCol?.ok) {
                  survivingReturn = [{ ...returnLegs[0], bus_id: retBest.bus.id, driver_id: retBest.driver?.id ?? null, conductor_id: retBest.conductor?.id ?? null }];
                }
              }
            }
          }
        } else if (outboundLegs.length === 1 && curBus) {
          const curPeakProtected = !curBus.current_route_id || !peakByRoute.has(curBus.current_route_id);
          const best = alloc.selected;
          if (
            best &&
            best.bus.id !== Number(curBus.id) &&
            shouldRightSizeBus({
              currentCapacity: Number(curBus.capacity || 0),
              currentPeakProtected: curPeakProtected,
              candidateCapacity: best.bus.capacity,
              candidatePeakProtected: best.peakProtected,
            })
          ) {
            const targetSwapIds = keepSameBus ? tripIds : [primaryOut.id];
            finalBusId = best.bus.id;
            finalBusNumber = best.bus.busNumber;
            finalDriverId = best.driver?.id ?? finalDriverId;
            finalConductorId = best.conductor?.id ?? finalConductorId;

            await (db as any)
              .from("trips")
              .update({ bus_id: finalBusId, driver_id: finalDriverId, conductor_id: finalConductorId })
              .in("id", targetSwapIds);
            await (db as any)
              .from("bus_reservations")
              .update({ bus_id: finalBusId, chosen_seat: null })
              .in("trip_id", targetSwapIds)
              .neq("status", "CANCELLED");
            await (db as any)
              .from("teacher_reservations")
              .update({ bus_id: finalBusId, chosen_seat: null })
              .in("trip_id", targetSwapIds)
              .neq("status", "CANCELLED");

            survivingOutbound = [{ ...primaryOut, bus_id: finalBusId, driver_id: finalDriverId, conductor_id: finalConductorId }];
            if (keepSameBus && returnLegs[0]) {
              survivingReturn = [{ ...returnLegs[0], bus_id: finalBusId, driver_id: finalDriverId, conductor_id: finalConductorId }];
            }
            note = `Downsized Bus ${curBus.bus_number} (${curBus.capacity} seats) → Bus ${best.bus.busNumber} (${best.bus.capacity} seats) for ${confirmedTotal} confirmed rider(s).`;
            rightSized++;
          }
        }
      }

      const survivingLegs = [...survivingOutbound, ...survivingReturn];
      const survivingIds = survivingLegs.map((l) => l.id);

      // Assign seats (teachers front) & freeze dynamic run plans for every surviving bus leg.
      for (const leg of survivingLegs) {
        await assignTripSeats(leg.id, Number(leg.bus_id)).catch(() => 0);
        await (db as any).rpc("build_run_plan", { p_trip_id: leg.id }).catch(() => null);
      }

      await (db as any)
        .from("trips")
        .update({ rsvp_optimized_at: new Date(nowMs).toISOString(), rsvp_optimization_note: note })
        .in("id", survivingIds);

      await writeAudit(SYSTEM_ACTOR, {
        action: "INTER_CAMPUS_CUTOFF_OPTIMIZED",
        entity: "Trip",
        entityId: primaryOut.id,
        reason: note,
        newValue: {
          tripGroupId: groupId,
          confirmedTotal,
          studentsExpired: expRaw.studentsExpired || 0,
          teachersExpired: expRaw.teachersExpired || 0,
          finalBusId,
          finalBusNumber,
          survivingBuses: survivingOutbound.map((l) => Number(l.bus_id)),
        },
      });

      // Notify confirmed riders per bus so convoy riders see their own assigned bus number.
      const survivingOutIds = survivingOutbound.map((l) => l.id);
      const [{ data: accStu }, { data: accTea }] = await Promise.all([
        (db as any).from("bus_reservations").select("trip_id, student:students(user_id)").in("trip_id", survivingOutIds).neq("status", "CANCELLED"),
        (db as any).from("teacher_reservations").select("trip_id, user_id").in("trip_id", survivingOutIds).neq("status", "CANCELLED"),
      ]);
      const busNumByLegId = new Map(
        survivingOutbound.map((l) => [l.id, l.bus_id != null ? busById.get(Number(l.bus_id))?.bus_number ?? finalBusNumber : finalBusNumber])
      );
      const allConfirmedUsers = Array.from(
        new Set([
          ...((accStu || []) as any[]).map((r) => r.student?.user_id).filter(Boolean),
          ...((accTea || []) as any[]).map((r) => r.user_id).filter(Boolean),
        ])
      ) as string[];
      const userBusLabel = new Map<string, string>();
      for (const r of [...((accStu || []) as any[]), ...((accTea || []) as any[])]) {
        const uid = r.student?.user_id || r.user_id;
        if (!uid || userBusLabel.has(uid)) continue;
        const bn = busNumByLegId.get(r.trip_id);
        userBusLabel.set(uid, bn != null ? `Bus ${bn}` : "Assigned bus");
      }

      const stuByBus = new Map<string, string[]>();
      for (const r of (accStu || []) as any[]) {
        const uid = r.student?.user_id;
        if (!uid) continue;
        const lbl = userBusLabel.get(uid) || "Assigned bus";
        stuByBus.set(lbl, [...(stuByBus.get(lbl) || []), uid]);
      }
      const teaByBus = new Map<string, string[]>();
      for (const r of (accTea || []) as any[]) {
        const uid = r.user_id;
        if (!uid) continue;
        const lbl = userBusLabel.get(uid) || "Assigned bus";
        teaByBus.set(lbl, [...(teaByBus.get(lbl) || []), uid]);
      }

      await Promise.all([
        ...Array.from(stuByBus.entries()).map(async ([lbl, ids]) =>
          notifyUsers(await filterRecipientsByRole(ids, COMMUTER_ROLES), {
            title: `Confirmed: ${lbl}`,
            message: `${trip.title || "Inter-campus shuttle"} (${origName} → ${destName}) departs ${trip.trip_date} at ${formatTimeReadable(String(trip.departure_time || "").slice(0, 5))} on ${lbl}.`,
            type: "INTER_CAMPUS_TRIP",
            url: "/portal",
          })
        ),
        ...Array.from(teaByBus.entries()).map(async ([lbl, ids]) =>
          notifyUsers(await filterRecipientsByRole(ids, ["teacher"]), {
            title: `Confirmed: ${lbl}`,
            message: `${trip.title || "Inter-campus shuttle"} (${origName} → ${destName}) departs ${trip.trip_date} at ${formatTimeReadable(String(trip.departure_time || "").slice(0, 5))} on ${lbl}. Front seats reserved.`,
            type: "INTER_CAMPUS_TRIP",
            url: "/teacher/commute",
          })
        ),
      ]).catch(() => {});

      if (allConfirmedUsers.length > 0) {
        const { data: uRows } = await db.from("users").select("id, email, full_name").in("id", allConfirmedUsers);
        await queueInterCampusEmails(
          (uRows || [])
            .filter((u) => u.email)
            .map((u) => ({
              dedupeKey: `ic_final:${groupId}:${u.id}`,
              tripGroupId: groupId,
              recipientUserId: u.id,
              recipientEmail: u.email!,
              template: "IC_FINAL_BUS" as const,
              payload: {
                recipientName: u.full_name,
                title: trip.title || "Inter-campus shuttle",
                originCampusName: origName,
                destinationCampusName: destName,
                tripDateLabel: formatDateReadable(trip.trip_date),
                departureTimeLabel: formatTimeReadable(String(trip.departure_time || "").slice(0, 5)),
                returnDateLabel: retTrip?.trip_date && retTrip.status !== "CANCELLED" ? formatDateReadable(retTrip.trip_date) : null,
                returnTimeLabel: retTrip?.departure_time ? formatTimeReadable(String(retTrip.departure_time).slice(0, 5)) : null,
                busLabel: userBusLabel.get(u.id) || (finalBusNumber != null ? `Bus ${finalBusNumber}` : "Assigned bus"),
              },
            }))
        );
      }

      await bustRiderCaches(allConfirmedUsers, tripIds);
      optimized++;
    } catch (e) {
      console.warn("[ic-rsvp] cutoff optimize error:", (e as Error).message);
    }
  }

  return { optimized, autoCancelled, rightSized };
}
