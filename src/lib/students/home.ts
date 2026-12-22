import { db } from "@/lib/supabaseClient";
import { writeAudit, type AuditActor } from "@/lib/audit/log";
import { cacheDel, invalidateCachedStudentProfile } from "@/lib/redis";
import { isSubscriptionRowActive } from "@/lib/student-access";
import { busSeatList } from "@/lib/seat-map";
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

const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

/**
 * Moves a student's unlocked, unboarded regular reservations (today and future) onto the new route's
 * matching shift trip/bus after a home stop or zone change. Avoids seat collisions on the target bus
 * and never touches manifest-locked, in-progress, completed, boarded, or inter-campus runs.
 */
export async function rehomeReservationsOnRouteChange(
  studentId: string,
  newRouteId: string,
  newStopId: string
): Promise<{ moved: number; updatedStop: number }> {
  const anyDb = db as any;
  const { data: resRows } = await anyDb
    .from("bus_reservations")
    .select("id, trip_id, bus_id, shift_id, reservation_date, boarding_stop_id, chosen_seat, auto_assigned_seat, status, boarded_at")
    .eq("student_id", studentId)
    .gte("reservation_date", todayIst())
    .in("status", ["ASSIGNED", "SEAT_SELECTED"])
    .is("boarded_at", null);

  const reservations = (resRows || []) as {
    id: string;
    trip_id: string | null;
    bus_id: number;
    shift_id: string | null;
    reservation_date: string;
    boarding_stop_id: string;
    chosen_seat: string | null;
    auto_assigned_seat: string | null;
    status: string;
    boarded_at: string | null;
  }[];
  if (!reservations.length) return { moved: 0, updatedStop: 0 };

  let moved = 0;
  let updatedStop = 0;
  for (const r of reservations) {
    if (!r.shift_id) continue;
    if (r.trip_id) {
      const { data: curTrip } = await anyDb
        .from("trips")
        .select("id, route_id, status, manifest_locked, trip_kind")
        .eq("id", r.trip_id)
        .maybeSingle();
      if (
        !curTrip ||
        curTrip.manifest_locked ||
        curTrip.trip_kind === "INTER_CAMPUS" ||
        !["SCHEDULED", "DELAYED"].includes(String(curTrip.status))
      ) {
        continue;
      }
    }

    const { data: shift } = await anyDb.from("shifts").select("id, direction").eq("id", r.shift_id).maybeSingle();
    const isIncoming = shift?.direction === "HOME_TO_CAMPUS";

    const { data: targetTrips } = await anyDb
      .from("trips")
      .select("id, bus_id, status, manifest_locked, trip_kind")
      .eq("route_id", newRouteId)
      .eq("shift_id", r.shift_id)
      .eq("trip_date", r.reservation_date)
      .in("status", ["SCHEDULED", "DELAYED"])
      .not("bus_id", "is", null)
      .limit(5);
    const targetTrip = ((targetTrips || []) as any[]).find(
      (t) => !t.manifest_locked && (t.trip_kind ?? "REGULAR") !== "INTER_CAMPUS"
    );
    if (!targetTrip) continue;

    if (String(targetTrip.id) === String(r.trip_id)) {
      if (isIncoming && r.boarding_stop_id !== newStopId) {
        const { error: uErr } = await anyDb.from("bus_reservations").update({ boarding_stop_id: newStopId }).eq("id", r.id);
        if (!uErr) updatedStop++;
      }
      continue;
    }

    const targetBusId = Number(targetTrip.bus_id);
    const [busRes, takenStuRes, takenTchRes] = await Promise.all([
      anyDb.from("buses").select("*").eq("id", targetBusId).maybeSingle(),
      anyDb
        .from("bus_reservations")
        .select("chosen_seat, auto_assigned_seat")
        .eq("trip_id", targetTrip.id)
        .in("status", ["ASSIGNED", "SEAT_SELECTED", "BOARDED", "ALIGHTED"]),
      anyDb
        .from("teacher_reservations")
        .select("chosen_seat")
        .eq("trip_id", targetTrip.id)
        .in("status", ["ASSIGNED", "BOARDED", "ALIGHTED"]),
    ]);

    const taken = new Set<string>();
    for (const row of (takenStuRes.data || []) as any[]) {
      if (row.chosen_seat) taken.add(String(row.chosen_seat));
      else if (row.auto_assigned_seat) taken.add(String(row.auto_assigned_seat));
    }
    for (const row of (takenTchRes.data || []) as any[]) {
      if (row.chosen_seat) taken.add(String(row.chosen_seat));
    }

    const bus = busRes.data as any;
    const allSeats = bus
      ? busSeatList({
          capacity: bus.capacity,
          seatLayout: bus.seat_layout,
          totalRows: bus.total_rows,
          seatMap: bus.seat_map,
        })
      : [];
    const teacherSeats = Math.max(0, Number(bus?.teacher_seats_count) || 0);
    const studentSeats = allSeats.slice(teacherSeats);
    const preferred = r.chosen_seat || r.auto_assigned_seat;
    const nextSeat =
      preferred && studentSeats.includes(preferred) && !taken.has(preferred)
        ? preferred
        : studentSeats.find((code) => !taken.has(code)) ?? null;

    const { error: mvErr } = await anyDb
      .from("bus_reservations")
      .update({
        trip_id: targetTrip.id,
        bus_id: targetBusId,
        boarding_stop_id: isIncoming ? newStopId : r.boarding_stop_id,
        chosen_seat: nextSeat,
        auto_assigned_seat: nextSeat,
      })
      .eq("id", r.id)
      .in("status", ["ASSIGNED", "SEAT_SELECTED"])
      .is("boarded_at", null);
    if (!mvErr) moved++;
  }
  return { moved, updatedStop };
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

  const rehomed = pickup.routeId
    ? await rehomeReservationsOnRouteChange(s.id, pickup.routeId, pickup.stopId).catch((e) => {
        console.warn("[home] rehome reservations:", (e as Error).message);
        return { moved: 0, updatedStop: 0 };
      })
    : { moved: 0, updatedStop: 0 };

  await writeAudit(actor, {
    action: "STUDENT_PICKUP_STOP_SELECTED",
    entity: "Student",
    entityId: s.id,
    reason: `Pickup stop set to "${pickup.name}"${pickup.zoneName ? ` (${pickup.zoneName})` : ""}.`,
    oldValue: { primaryStopId: s.primary_stop_id, zoneId: s.zone_id },
    newValue: {
      primaryStopId: pickup.stopId,
      routeId: pickup.routeId,
      zoneId: zoneState === "FREE" ? pickup.zoneId : s.zone_id,
      reservationsMoved: rehomed.moved,
    },
  });
  await Promise.all([
    invalidateCachedStudentProfile([s.id, s.user_id]),
    cacheDel(`student:${s.user_id}`),
    s.user_id ? cacheDel(`ride:v2:${s.user_id}`) : Promise.resolve(),
  ]);
  return pickup;
}
