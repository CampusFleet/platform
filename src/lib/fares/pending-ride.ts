import { db as typedDb } from "@/lib/supabaseClient";
import { shortAmountPaise } from "./wallet-shared";

/**
 * Payment-pending rides (fares plan F5), server-only. A per-trip student is auto-assigned like everyone else;
 * when the wallet balance does not cover the fare, the ride's fare_holds row is UNPAID and not owed. Until it
 * is paid the student sees only the shift, time, fare and cutoff (no bus, seat, conductor, stops or live
 * position). Unpaid at the cutoff → release_unpaid_rides (migration 20261222) releases it.
 * Before migration 20261220 there is no fare_holds table: every function here returns "nothing pending".
 */
const db = typedDb as any;

export interface PendingRide {
  /** Server-only: used to tie a ride payment to its booking (Razorpay notes). Never sent to the browser. */
  reservationId: string;
  shiftName: string | null;
  /** YYYY-MM-DD (IST). */
  date: string;
  /** "HH:MM". */
  departureTime: string | null;
  farePaise: number;
  /** Amount to pay now so this ride is paid (includes unpaid rides and earlier pending rides). */
  shortPaise: number;
  /** ISO timestamp: booking closes, unpaid rides are released. */
  cutoffAt: string;
}

export type PublicPendingRide = Omit<PendingRide, "reservationId">;

export function toPublicPending(p: PendingRide | null): PublicPendingRide | null {
  if (!p) return null;
  const { reservationId: _r, ...pub } = p;
  return pub;
}

/** Reservation ids (of those given) whose fare is still waiting for payment. */
export async function pendingReservationIds(studentId: string, reservationIds: string[]): Promise<Set<string>> {
  if (reservationIds.length === 0) return new Set();
  const { data, error } = await db
    .from("fare_holds")
    .select("reservation_id")
    .eq("student_id", studentId)
    .eq("status", "UNPAID")
    .eq("owed", false)
    .in("reservation_id", reservationIds.map(String));
  if (error) return new Set();
  return new Set(((data || []) as any[]).map((r) => String(r.reservation_id)));
}

/** The student's next ride waiting for payment (soonest cutoff still ahead), with the amount to pay now. */
export async function pendingRideFor(studentId: string): Promise<PendingRide | null> {
  const nowIso = new Date().toISOString();
  const { data: holds, error } = await db
    .from("fare_holds")
    .select("reservation_id, amount_paise, cutoff_at, created_at")
    .eq("student_id", studentId)
    .eq("status", "UNPAID")
    .eq("owed", false)
    .gt("cutoff_at", nowIso)
    .order("cutoff_at", { ascending: true })
    .limit(10);
  if (error || !holds?.length) return null;
  const first = holds[0];
  const [{ data: res }, { data: w }, dues] = await Promise.all([
    db.from("bus_reservations").select("id, status, reservation_date, shift:shifts(name, start_time)").eq("id", first.reservation_id).maybeSingle(),
    db.from("wallets").select("balance_paise, held_paise").eq("student_id", studentId).maybeSingle(),
    db.rpc("wallet_dues", { p_student_id: studentId }),
  ]);
  if (!res || ["CANCELLED", "SWITCHED"].includes(String(res.status))) return null;
  // Pending rides created earlier are paid first by credit_wallet (oldest first).
  const { data: earlier } = await db
    .from("fare_holds")
    .select("amount_paise")
    .eq("student_id", studentId)
    .eq("status", "UNPAID")
    .eq("owed", false)
    .lt("created_at", first.created_at)
    .neq("reservation_id", first.reservation_id);
  const earlierPendingPaise = ((earlier || []) as any[]).reduce((s, r) => s + (Number(r.amount_paise) || 0), 0);
  const farePaise = Number(first.amount_paise) || 0;
  return {
    reservationId: String(first.reservation_id),
    shiftName: res.shift?.name ?? null,
    date: String(res.reservation_date),
    departureTime: res.shift?.start_time ? String(res.shift.start_time).slice(0, 5) : null,
    farePaise,
    shortPaise: shortAmountPaise({
      farePaise,
      earlierPendingPaise,
      duesPaise: Number(dues?.data) || 0,
      balancePaise: Number(w?.balance_paise) || 0,
      heldPaise: Number(w?.held_paise) || 0,
    }),
    cutoffAt: new Date(first.cutoff_at).toISOString(),
  };
}

/** Is this booking's fare paid (kept aside or charged)? null = not a per-trip booking / unknown. */
export async function reservationFareStatus(reservationId: string): Promise<"PAID" | "PENDING" | "RELEASED" | null> {
  const { data, error } = await db.from("fare_holds").select("status, owed").eq("reservation_id", reservationId).maybeSingle();
  if (error || !data) return null;
  if (data.status === "HELD" || data.status === "CHARGED") return "PAID";
  if (data.status === "RELEASED") return "RELEASED";
  return "PENDING";
}
