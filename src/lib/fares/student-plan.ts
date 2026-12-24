import { db as typedDb } from "@/lib/supabaseClient";
import { getSemesterFee } from "@/lib/students/fees";
import { isSubscriptionRowActive } from "@/lib/student-access";
import { perTripAvailability, perTripBlockedMessage } from "@/lib/fares/zone-fare";

/**
 * The student's way to pay (fares plan F4), server-only. Onboarding only collects details; afterwards the student
 * picks on /portal/plan from what their campus's transport admin has switched on (fare_settings):
 * - semester pass (Razorpay, as before; the only option when the campus has no fare_settings row),
 * - pay per trip (students.billing_mode = 'PER_TRIP', rides paid from the wallet), only when the student's zone has a
 *   per-trip fare (transit_zones.per_trip_fare_paise; migration 20270129). One ride costs the zone's fare.
 * Before migration 20261220 everything behaves as before (semester pass only).
 */
const db = typedDb as any;

export interface PlanOptions {
  /** false = migration 20261220 not applied (pass only, as before). */
  ready: boolean;
  studentId: string | null;
  profileDone: boolean;
  passActive: boolean;
  passEnabled: boolean;
  /** Pay per trip open to this student: the campus allows it AND the student's zone has a per-trip fare. */
  perTripEnabled: boolean;
  /** The campus allows pay per trip (fare_settings.per_trip_enabled), whatever the zone. */
  campusPerTripEnabled: boolean;
  billingMode: "SUBSCRIPTION" | "PER_TRIP" | null;
  /** Semester fee in rupees (null = not set). */
  fee: number | null;
  /** Per-trip fare of the student's zone, in paise (null = not set or zone inactive). */
  farePaise: number | null;
  stopName: string | null;
  zoneName: string | null;
  campusId: string | null;
}

export async function getPlanOptions(userId: string): Promise<PlanOptions> {
  const { data: s } = await db
    .from("students_full")
    .select("id, campus_id, zone_id, zone_code, total_fee_due, has_active_subscription, payment_status, transport_access_suspended, subscription_expiry_date, primary_stop_id, primary_stop_name, primary_route_id, photo_url, phone")
    .eq("user_id", userId)
    .limit(1)
    .maybeSingle();
  const base: PlanOptions = {
    ready: true,
    studentId: s?.id ?? null,
    profileDone: Boolean(s?.primary_stop_id && s?.photo_url && s?.phone),
    passActive: s ? isSubscriptionRowActive(s) : false,
    passEnabled: true,
    perTripEnabled: false,
    campusPerTripEnabled: false,
    billingMode: null,
    fee: s ? await getSemesterFee(s) : null,
    farePaise: null,
    stopName: s?.primary_stop_name ?? null,
    zoneName: null,
    campusId: s?.campus_id ?? null,
  };
  if (!s) return base;
  // select("*"): before migration 20270128 per_trip_fare_paise is missing, which reads as "no fare".
  const zone = s.zone_id ? (await db.from("transit_zones").select("*").eq("id", s.zone_id).maybeSingle()).data : null;
  base.zoneName = zone?.name ?? null;
  const [fs, mode] = await Promise.all([
    s.campus_id ? db.from("fare_settings").select("subscription_enabled, per_trip_enabled").eq("campus_id", s.campus_id).maybeSingle() : Promise.resolve({ data: null, error: null }),
    db.from("students").select("billing_mode").eq("id", s.id).maybeSingle(),
  ]);
  if (fs.error || mode.error) return { ...base, ready: false };
  if (fs.data) {
    base.passEnabled = Boolean(fs.data.subscription_enabled);
    base.campusPerTripEnabled = Boolean(fs.data.per_trip_enabled);
  }
  base.billingMode = mode.data?.billing_mode ?? null;
  const trip = perTripAvailability(base.campusPerTripEnabled, zone ? { perTripFarePaise: zone.per_trip_fare_paise ?? null, isActive: zone.is_active } : null);
  base.perTripEnabled = trip.perTripEnabled;
  base.farePaise = trip.farePaise;
  return base;
}

/** May this student use the portal? A valid pass, or pay-per-trip chosen while the campus allows it. */
export function hasTransportAccess(p: Pick<PlanOptions, "passActive" | "perTripEnabled" | "billingMode">): boolean {
  return p.passActive || (p.perTripEnabled && p.billingMode === "PER_TRIP");
}

/** Choose a way to pay. Pass: the student then pays through Razorpay; per trip: active at once. */
export async function choosePlan(userId: string, mode: "SUBSCRIPTION" | "PER_TRIP") {
  const p = await getPlanOptions(userId);
  if (!p.ready) return { ok: false as const, status: 503, error: "Pay per trip needs the 20261220 database update." };
  if (!p.studentId) return { ok: false as const, status: 404, error: "Finish your details first." };
  if (!p.profileDone) return { ok: false as const, status: 409, error: "Finish your details, pickup stop and photo first." };
  if (mode === "PER_TRIP" && !p.perTripEnabled) {
    const blocked = p.campusPerTripEnabled ? "ZONE_NO_FARE" : "CAMPUS_OFF";
    return { ok: false as const, status: 409, error: perTripBlockedMessage(blocked, p.zoneName)! };
  }
  if (mode === "SUBSCRIPTION" && !p.passEnabled) return { ok: false as const, status: 409, error: "The semester pass is not offered on your campus." };
  if (mode === "PER_TRIP" && p.passActive) return { ok: false as const, status: 409, error: "You have a semester pass. You can switch to per trip when it ends." };
  const { error } = await db.from("students").update({ billing_mode: mode }).eq("id", p.studentId);
  if (error) return { ok: false as const, status: 500, error: "Could not save your choice." };
  return { ok: true as const };
}
