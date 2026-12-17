import { db } from "@/lib/supabaseClient";
import { writeAudit, type AuditActor } from "@/lib/audit/log";
import { cacheDel, invalidateCachedStudentProfile } from "@/lib/redis";
import { isSubscriptionRowActive } from "@/lib/student-access";
import { findPickupOptions, resolveChosenPickup, type PickupOption } from "./pickup";

/**
 * Home location and pickup stop after onboarding (Settings → /api/students/home-location). Server-only.
 *
 * Rules:
 * - Campus terminals are excluded and auto_assigned_stop_id always matches primary_stop_id/primary_route_id.
 * - Per-trip / unpaid / expired-pass students may move freely (future rides price from the new stop).
 * - Pending/partially-paid submissions lock zone changes until resolved (anti-arbitrage).
 * - Active semester pass: same-zone moves are free; higher-fee zones require prorated wallet upgrade
 *   (/api/students/home-location/upgrade); lower-fee downgrades are locked until pass expiry.
 */

export class HomeUpdateError extends Error {
  constructor(message: string, public status = 400, public code = "INVALID") {
    super(message);
  }
}

export type ZoneLockState = "FREE" | "ACTIVE_PASS" | "PENDING_PAYMENT";

interface StudentRow {
  id: string;
  user_id: string | null;
  campus_id: string | null;
  zone_id: string | null;
  zone_semester_fee: number | null;
  payment_status: string | null;
  has_active_subscription: boolean | null;
  subscription_expiry_date: string | null;
  transport_access_suspended: boolean | null;
  home_latitude: number | null;
  home_longitude: number | null;
  home_address: string | null;
  primary_stop_id: string | null;
}

const COLS =
  "id, user_id, campus_id, zone_id, zone_semester_fee, payment_status, has_active_subscription, subscription_expiry_date, transport_access_suspended, home_latitude, home_longitude, home_address, primary_stop_id";

/** `ref` is the student id or the student's user id. */
async function loadStudent(ref: string): Promise<StudentRow | null> {
  const byId = await db.from("students_full").select(COLS).eq("id", ref).maybeSingle();
  if (byId.data) return byId.data as StudentRow;
  const byUser = await db.from("students_full").select(COLS).eq("user_id", ref).maybeSingle();
  return (byUser.data as StudentRow) ?? null;
}

export function resolveZoneState(s: Pick<StudentRow, "has_active_subscription" | "payment_status" | "transport_access_suspended" | "subscription_expiry_date">): ZoneLockState {
  if (s.has_active_subscription && !s.transport_access_suspended) return "ACTIVE_PASS";
  if (isSubscriptionRowActive(s)) return "ACTIVE_PASS";
  if (s.payment_status === "PENDING_APPROVAL" || s.payment_status === "PARTIALLY_PAID") return "PENDING_PAYMENT";
  return "FREE";
}

export async function getHomeSettings(ref: string) {
  const s = await loadStudent(ref);
  if (!s) throw new HomeUpdateError("Complete onboarding first.", 404, "NO_PROFILE");
  const home =
    s.home_latitude != null && s.home_longitude != null
      ? { latitude: Number(s.home_latitude), longitude: Number(s.home_longitude), address: s.home_address || "" }
      : null;
  const picks = home ? await findPickupOptions(home, s.campus_id) : { options: [] as PickupOption[], defaultStopId: null, outOfServiceArea: false };
  const zoneState = resolveZoneState(s);

  let walletAvailablePaise = 0;
  if (zoneState === "ACTIVE_PASS") {
    const anyDb = db as any;
    const [w, d] = await Promise.all([
      anyDb.from("wallets").select("balance_paise, held_paise").eq("student_id", s.id).maybeSingle(),
      anyDb.rpc("wallet_dues", { p_student_id: s.id }),
    ]);
    const free = (Number(w.data?.balance_paise) || 0) - (Number(w.data?.held_paise) || 0);
    walletAvailablePaise = Math.max(0, free - (Number(d.data) || 0));
  }

  return {
    home,
    stopId: s.primary_stop_id,
    campusId: s.campus_id,
    zoneLocked: zoneState !== "FREE",
    zoneState,
    zoneId: s.zone_id,
    currentZoneFeePaise: s.zone_semester_fee != null ? Math.round(Number(s.zone_semester_fee) * 100) : null,
    subscriptionExpiryDate: s.subscription_expiry_date,
    walletAvailablePaise,
    ...picks,
  };
}

export async function updateHome(
  ref: string,
  actor: AuditActor,
  input: { latitude: number; longitude: number; address: string; stopId: string }
): Promise<PickupOption> {
  const s = await loadStudent(ref);
  if (!s) throw new HomeUpdateError("Complete onboarding first.", 404, "NO_PROFILE");
  const home = { latitude: input.latitude, longitude: input.longitude };
  const pickup = await resolveChosenPickup(home, s.campus_id, input.stopId);
  if (!pickup) throw new HomeUpdateError("That stop is not served by a bus route on your campus. Choose another stop.");

  const zoneState = resolveZoneState(s);
  const changingZone = pickup.zoneId !== s.zone_id;

  if (changingZone && zoneState === "PENDING_PAYMENT") {
    throw new HomeUpdateError("Finish or cancel your pending payment before changing zones.", 409, "PENDING_PAYMENT");
  }
  if (changingZone && zoneState === "ACTIVE_PASS") {
    const curFee = s.zone_semester_fee != null ? Math.round(Number(s.zone_semester_fee) * 100) : null;
    const nextFee = pickup.semesterFee != null ? Math.round(Number(pickup.semesterFee) * 100) : null;
    if (curFee == null || nextFee == null) {
      throw new HomeUpdateError("Contact the transport office to change your zone.", 403, "ZONE_LOCKED");
    }
    if (nextFee < curFee) {
      throw new HomeUpdateError("Your pass covers a higher zone until it ends. You can switch to a lower zone after expiry.", 403, "DOWNGRADE_LOCKED");
    }
    if (nextFee > curFee) {
      throw new HomeUpdateError("Pay the prorated difference from your wallet to upgrade to this zone.", 402, "UPGRADE_REQUIRED");
    }
    throw new HomeUpdateError("Your paid pass is for a different zone. Ask the transport office to change your zone.", 403, "ZONE_LOCKED");
  }
  if (zoneState === "FREE" && pickup.zoneId == null) {
    throw new HomeUpdateError("The fee for this stop is not set yet. Choose another stop or contact the transport office.", 400, "NO_ZONE");
  }

  const { error } = await db
    .from("students")
    .update({
      home_latitude: input.latitude,
      home_longitude: input.longitude,
      home_address: input.address,
      primary_stop_id: pickup.stopId,
      primary_route_id: pickup.routeId,
      // Always keep auto_assigned_stop_id on the chosen stop/route (prevents cross-route mismatches).
      auto_assigned_stop_id: pickup.stopId,
      ...(zoneState === "FREE" ? { zone_id: pickup.zoneId } : {}),
    })
    .eq("id", s.id);
  if (error) {
    console.error("[home] update:", error.message);
    throw new HomeUpdateError("Could not save. Please try again.", 500, "SAVE_FAILED");
  }

  await writeAudit(actor, {
    action: "STUDENT_PICKUP_STOP_SELECTED",
    entity: "Student",
    entityId: s.id,
    reason: `Pickup stop set to "${pickup.name}"${pickup.zoneName ? ` (${pickup.zoneName})` : ""}.`,
    oldValue: { primaryStopId: s.primary_stop_id, zoneId: s.zone_id },
    newValue: { primaryStopId: pickup.stopId, routeId: pickup.routeId, zoneId: zoneState === "FREE" ? pickup.zoneId : s.zone_id },
  });
  await Promise.all([
    invalidateCachedStudentProfile([s.id, s.user_id]),
    cacheDel(`student:${s.user_id}`),
    s.user_id ? cacheDel(`ride:v2:${s.user_id}`) : Promise.resolve(),
  ]);
  return pickup;
}
