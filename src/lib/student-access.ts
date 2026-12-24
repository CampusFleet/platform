import { db as supabaseAdmin } from "@/lib/supabaseClient";
export { studentLandingPath } from "@/lib/students/landing";
import { zoneTripFarePaise } from "@/lib/fares/zone-fare";

/**
 * The single rule for "may this student use the transport pass right now?": a valid semester pass, or
 * pay per trip chosen on a campus that offers it, with a per-trip fare set for the student's zone (fares plan F4,
 * zone fares 20270129; same rule as getPlanOptions().perTripEnabled and SQL student_pays_per_trip).
 * Used by the portal layout (redirects) and the onboarding layout, so the two can never disagree
 * (that disagreement caused the onboarding ↔ portal redirect flicker).
 * Reads the database directly; no Redis or browser state is involved.
 */
export interface StudentAccess {
  studentId: string | null;
  isSubscribed: boolean;
  photoUrl: string | null;
  /** Onboarding details saved: pickup stop, pass photo and phone (same rule as getPlanOptions). */
  profileDone: boolean;
  /** Rides are paid from the wallet (pay per trip, no valid pass). */
  paysPerTrip: boolean;
  /** The campus offers pay per trip, so the student has a wallet (shown in the menu next to Pass & Fees). */
  walletEnabled: boolean;
}

export function isSubscriptionRowActive(row: {
  has_active_subscription?: boolean | null;
  payment_status?: string | null;
  transport_access_suspended?: boolean | null;
  subscription_expiry_date?: string | null;
}): boolean {
  if (row.transport_access_suspended) return false;
  const paid = Boolean(row.has_active_subscription) || row.payment_status === "APPROVED" || row.payment_status === "COMPLETED";
  if (!paid) return false;
  if (row.subscription_expiry_date) {
    const expiry = new Date(row.subscription_expiry_date).getTime();
    if (!isNaN(expiry) && Date.now() > expiry) return false;
  }
  return true;
}

export async function getStudentAccess(userId: string): Promise<StudentAccess> {
  const { data } = await supabaseAdmin
    .from("students_full")
    .select("id, campus_id, zone_id, has_active_subscription, payment_status, transport_access_suspended, subscription_expiry_date, photo_url, primary_stop_id, phone")
    .eq("user_id", userId)
    .limit(1)
    .maybeSingle();
  if (!data) return { studentId: null, isSubscribed: false, photoUrl: null, profileDone: false, paysPerTrip: false, walletEnabled: false };
  const profileDone = Boolean(data.primary_stop_id && data.photo_url && data.phone);
  const pass = isSubscriptionRowActive(data);
  // Pay per trip (fares plan F4): active without a pass when chosen, the campus offers it and the zone has a fare.
  // A per-trip student who buys the pass keeps billing_mode PER_TRIP, so when the pass ends they are back on pay per trip.
  const billing = data.campus_id ? await billingOf(data.id, data.campus_id, data.zone_id ?? null) : { perTripChosen: false, perTripEnabled: false, zoneHasFare: false };
  const perTrip = !pass && !data.transport_access_suspended && billing.perTripChosen && billing.perTripEnabled && billing.zoneHasFare;
  return { studentId: data.id, isSubscribed: pass || perTrip, photoUrl: data.photo_url || null, profileDone, paysPerTrip: perTrip, walletEnabled: billing.perTripEnabled };
}

async function billingOf(studentId: string, campusId: string, zoneId: string | null): Promise<{ perTripChosen: boolean; perTripEnabled: boolean; zoneHasFare: boolean }> {
  const db = supabaseAdmin as any; // billing_mode / fare_settings arrive with migration 20261220
  const [mode, fs, zone] = await Promise.all([
    db.from("students").select("billing_mode").eq("id", studentId).maybeSingle(),
    db.from("fare_settings").select("per_trip_enabled").eq("campus_id", campusId).maybeSingle(),
    // select("*"): per_trip_fare_paise arrives with migration 20270128; missing = no fare.
    zoneId ? db.from("transit_zones").select("*").eq("id", zoneId).maybeSingle() : Promise.resolve({ data: null, error: null }),
  ]);
  if (mode.error || fs.error) return { perTripChosen: false, perTripEnabled: false, zoneHasFare: false };
  const z = zone.data;
  return {
    perTripChosen: mode.data?.billing_mode === "PER_TRIP",
    perTripEnabled: Boolean(fs.data?.per_trip_enabled),
    zoneHasFare: zoneTripFarePaise(z ? { perTripFarePaise: z.per_trip_fare_paise ?? null, isActive: z.is_active } : null) != null,
  };
}
