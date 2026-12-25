import { describe, it, expect, vi, beforeEach } from "vitest";
import { chain } from "./helpers/supabase-chain";

/** Per-table queue of results; the last one repeats. Every builder call is recorded. */
const results: Record<string, any[]> = {};
const calls: { table: string; method: string; args: any[] }[] = [];
vi.mock("@/lib/supabaseClient", () => ({
  supabaseAdmin: {
    from: vi.fn((table: string) => {
      const q = results[table] || [];
      const r = q.length > 1 ? q.shift() : q[0] ?? { data: null };
      const c = chain(r);
      const wrapped: any = new Proxy(c, {
        get(t, p: string) {
          const fn = (t as any)[p];
          if (typeof fn !== "function" || p === "then" || p === "catch" || p === "finally") return fn;
          return (...args: any[]) => (calls.push({ table, method: p, args }), fn(...args), wrapped);
        },
      });
      return wrapped;
    }),
  },
}));
const cacheSet = vi.fn(async () => true);
const cacheDel = vi.fn(async () => true);
vi.mock("@/lib/redis", () => ({ cacheSet: (...a: any[]) => (cacheSet as any)(...a), cacheDel: (...a: any[]) => (cacheDel as any)(...a), cacheGet: vi.fn(async () => null), redis: null }));
const autoRunTrip = vi.fn(async () => true);
vi.mock("@/lib/trips/auto-run-server", () => ({ autoRunTrip: (...a: any[]) => (autoRunTrip as any)(...a) }));
const assignTripSeats = vi.fn(async () => 1);
vi.mock("@/lib/students/seating", () => ({ assignTripSeats: (...a: any[]) => (assignTripSeats as any)(...a) }));

import { findRideNow, findNextRideToday, markBoardedOnce, gpsCheckInDecision, checkInRecordText, formatDeparts, type RideNow } from "@/lib/boarding/check-in";

// 07:30 IST on 15 Jan 2027.
const NOW = new Date("2027-01-15T02:00:00.000Z");

const booking = (over: any = {}) => ({
  id: "res-1",
  bus_id: 37,
  trip_id: null,
  shift_id: "sh-am",
  chosen_seat: "14",
  status: "ASSIGNED",
  shifts: { name: "Morning Pick-Up", start_time: "07:45:00", end_time: "09:00:00" },
  trips: null,
  buses: { bus_number: "37" },
  ...over,
});

beforeEach(() => {
  for (const k of Object.keys(results)) delete results[k];
  calls.length = 0;
  cacheSet.mockClear();
  cacheDel.mockClear();
  autoRunTrip.mockClear();
  assignTripSeats.mockClear();
});

describe("gpsCheckInDecision", () => {
  const bus = { latitude: 26.85, longitude: 80.95, ageSec: 10 };
  const near = { latitude: 26.8503, longitude: 80.95 }; // ~33 m
  it("ok within the radius", () => {
    const r = gpsCheckInDecision({ phone: near, accuracyM: 20, bus, radiusM: 100 });
    expect(r.ok).toBe(true);
    expect(r.ok && r.distanceM).toBeGreaterThan(25);
  });
  it("TOO_FAR with the distance", () => {
    const r = gpsCheckInDecision({ phone: { latitude: 26.854, longitude: 80.95 }, accuracyM: 20, bus, radiusM: 100 });
    expect(r).toMatchObject({ ok: false, code: "TOO_FAR" });
    expect((r as any).distanceM).toBeGreaterThan(400);
  });
  it("LOW_ACCURACY above 150 m or missing", () => {
    expect(gpsCheckInDecision({ phone: near, accuracyM: 151, bus, radiusM: 100 })).toEqual({ ok: false, code: "LOW_ACCURACY" });
    expect(gpsCheckInDecision({ phone: near, accuracyM: null, bus, radiusM: 100 })).toEqual({ ok: false, code: "LOW_ACCURACY" });
    expect(gpsCheckInDecision({ phone: near, accuracyM: 150, bus, radiusM: 100 }).ok).toBe(true);
  });
  it("MOCK_LOCATION", () => {
    expect(gpsCheckInDecision({ phone: near, accuracyM: 5, mocked: true, bus, radiusM: 100 })).toEqual({ ok: false, code: "MOCK_LOCATION" });
  });
  it("BUS_GPS_OFFLINE with no fix, an old fix or a fix without a time", () => {
    expect(gpsCheckInDecision({ phone: near, accuracyM: 5, bus: null, radiusM: 100 })).toEqual({ ok: false, code: "BUS_GPS_OFFLINE" });
    expect(gpsCheckInDecision({ phone: near, accuracyM: 5, bus: { ...bus, ageSec: 121 }, radiusM: 100 })).toEqual({ ok: false, code: "BUS_GPS_OFFLINE" });
    expect(gpsCheckInDecision({ phone: near, accuracyM: 5, bus: { ...bus, ageSec: null }, radiusM: 100 })).toEqual({ ok: false, code: "BUS_GPS_OFFLINE" });
    expect(gpsCheckInDecision({ phone: near, accuracyM: 5, bus: { ...bus, ageSec: 120 }, radiusM: 100 }).ok).toBe(true);
  });
});

describe("findRideNow", () => {
  it("picks the shift happening now and resolves today's run when the booking has none", async () => {
    results.bus_reservations = [{ data: [booking(), booking({ id: "res-pm", shift_id: "sh-pm", shifts: { name: "Evening Drop", start_time: "17:00", end_time: "18:30" } })] }];
    results.trips = [{ data: { id: "trip-am" } }];
    const r = await findRideNow("stu-1", NOW);
    expect(r).toEqual({
      bookingId: "res-1",
      status: "ASSIGNED",
      busId: 37,
      busNumber: "37",
      shiftId: "sh-am",
      shiftName: "Morning Pick-Up",
      seatNumber: "14",
      tripId: "trip-am",
      departs: "07:45 AM",
    });
    const tripCalls = calls.filter((c) => c.table === "trips");
    expect(tripCalls).toContainEqual({ table: "trips", method: "eq", args: ["shift_id", "sh-am"] });
    expect(tripCalls).toContainEqual({ table: "trips", method: "eq", args: ["trip_date", "2027-01-15"] });
    expect(calls).toContainEqual({ table: "bus_reservations", method: "eq", args: ["reservation_date", "2027-01-15"] });
  });

  it("keeps the booking's own run", async () => {
    results.bus_reservations = [{ data: [booking({ trip_id: "trip-own" })] }];
    const r = await findRideNow("stu-1", NOW);
    expect(r?.tripId).toBe("trip-own");
    expect(calls.some((c) => c.table === "trips")).toBe(false);
  });

  it("null outside the window (more than 60 min before the start, or after the end)", async () => {
    results.bus_reservations = [{ data: [booking({ shifts: { name: "Late", start_time: "08:31", end_time: "10:00" } })] }];
    expect(await findRideNow("stu-1", NOW)).toBeNull();
    results.bus_reservations = [{ data: [booking({ shifts: { name: "Early", start_time: "06:00", end_time: "07:29" } })] }];
    expect(await findRideNow("stu-1", NOW)).toBeNull();
  });

  it("ignores NO_SHOW / CANCELLED / ABSENT / SWITCHED bookings", async () => {
    results.bus_reservations = [{ data: ["NO_SHOW", "CANCELLED", "ABSENT", "SWITCHED"].map((s, i) => booking({ id: `r${i}`, status: s })) }];
    expect(await findRideNow("stu-1", NOW)).toBeNull();
  });

  it("findNextRideToday falls back to the next shift today", async () => {
    results.bus_reservations = [{ data: [booking({ id: "res-pm", shift_id: "sh-pm", trip_id: "trip-pm", shifts: { name: "Evening Drop", start_time: "17:00", end_time: "18:30" } })] }];
    expect(await findRideNow("stu-1", NOW)).toBeNull();
    const next = await findNextRideToday("stu-1", NOW);
    expect(next).toMatchObject({ bookingId: "res-pm", shiftName: "Evening Drop", departs: "05:00 PM" });
  });
});

const ride = (over: Partial<RideNow> = {}): RideNow => ({
  bookingId: "res-1",
  status: "ASSIGNED",
  busId: 37,
  busNumber: "37",
  shiftId: "sh-am",
  shiftName: "Morning Pick-Up",
  seatNumber: "14",
  tripId: "trip-am",
  departs: "07:45 AM",
  ...over,
});

describe("markBoardedOnce", () => {
  it("already BOARDED writes nothing", async () => {
    const r = await markBoardedOnce({ kind: "gps", studentId: "stu-1", userId: "u-1", ride: ride({ status: "BOARDED" }), distanceM: 12 });
    expect(r).toEqual({ alreadyBoarded: true, busNumber: "37", seatNumber: "14", shiftName: "Morning Pick-Up" });
    expect(calls).toHaveLength(0);
    expect(cacheSet).not.toHaveBeenCalled();
    expect(autoRunTrip).not.toHaveBeenCalled();
  });

  it("writes one idempotent attendance row, updates the booking once, starts the run, invalidates caches", async () => {
    const r = await markBoardedOnce({ kind: "gps", studentId: "stu-1", userId: "u-1", ride: ride(), distanceM: 41.6, latitude: 26.85, longitude: 80.95 });
    expect(r).toEqual({ alreadyBoarded: false, busNumber: "37", seatNumber: "14", shiftName: "Morning Pick-Up" });
    const upsert = calls.find((c) => c.table === "attendance_records" && c.method === "upsert")!;
    expect(upsert.args[0]).toMatchObject({
      id: "att-gps-trip-am-stu-1",
      method: "GPS_PROXIMITY",
      unlocked_by: "GPS_PROXIMITY",
      verified_by: "Phone GPS · 42 m from Bus 37",
      reservation_id: "res-1",
      trip_id: "trip-am",
      distance_meters: 42,
      latitude: 26.85,
    });
    expect(upsert.args[1]).toEqual({ onConflict: "id", ignoreDuplicates: true });
    const update = calls.find((c) => c.table === "bus_reservations" && c.method === "update")!;
    expect(update.args[0]).toMatchObject({ status: "BOARDED", lock_status: "UNLOCKED", unlocked_by: "GPS_PROXIMITY", distance_meters: 42, trip_id: "trip-am" });
    expect(calls).toContainEqual({ table: "bus_reservations", method: "neq", args: ["status", "BOARDED"] });
    expect(autoRunTrip).toHaveBeenCalledWith("trip-am", "START", "AUTO_BOARDING", expect.any(String));
    expect(assignTripSeats).not.toHaveBeenCalled();
    const delKeys = cacheDel.mock.calls.map((c: any[]) => c[0]);
    expect(delKeys).toContain("ride:v2:u-1");
    expect(delKeys).toContain("roaming:trip:trip-am");
    expect(delKeys.some((k: string) => k.startsWith("roaming:student-trip:stu-1:"))).toBe(true);
    const setKeys = cacheSet.mock.calls.map((c: any[]) => c[0]);
    expect(setKeys.some((k: string) => k.startsWith("attendance:lock:stu-1:"))).toBe(true);
    expect(setKeys.some((k: string) => k.startsWith("attendance:lock:u-1:"))).toBe(true);
  });

  it("assigns a seat when the booking has none and returns it", async () => {
    results.bus_reservations = [{ data: null }, { data: { chosen_seat: "22" } }];
    const r = await markBoardedOnce({ kind: "crew", studentId: "stu-1", userId: "u-1", ride: ride({ seatNumber: null }) });
    expect(assignTripSeats).toHaveBeenCalledWith("trip-am", 37);
    expect(r.seatNumber).toBe("22");
    const upsert = calls.find((c) => c.method === "upsert")!;
    expect(upsert.args[0]).toMatchObject({ id: "att-crew-trip-am-stu-1", method: "CREW_ROLLING_QR", verified_by: "Conductor QR · Bus 37" });
  });

  it("throws when the attendance row cannot be saved", async () => {
    results.attendance_records = [{ error: { message: "boom" } }];
    await expect(markBoardedOnce({ kind: "door", studentId: "stu-1", userId: "u-1", ride: ride() })).rejects.toThrow();
    expect(calls.some((c) => c.method === "update")).toBe(false);
  });

  it("uses the booking id in the row id when there is no run yet", async () => {
    await markBoardedOnce({ kind: "campus", studentId: "stu-1", userId: "u-1", ride: ride({ tripId: null }), campusName: "Main Campus" });
    const upsert = calls.find((c) => c.method === "upsert")!;
    expect(upsert.args[0].id).toBe("att-campus-res-1-stu-1");
    expect(autoRunTrip).not.toHaveBeenCalled();
  });
});

describe("attendance text", () => {
  it("matches the spec table and never starts with Bus camera", () => {
    expect(checkInRecordText("gps", { busNumber: "37", distanceM: 42 })).toEqual({ method: "GPS_PROXIMITY", verifiedBy: "Phone GPS · 42 m from Bus 37" });
    expect(checkInRecordText("crew", { busNumber: "37" })).toEqual({ method: "CREW_ROLLING_QR", verifiedBy: "Conductor QR · Bus 37" });
    expect(checkInRecordText("campus", { busNumber: "37", campusName: "Main Campus" })).toEqual({ method: "CAMPUS_ROLLING_QR", verifiedBy: "Transport manager QR · Main Campus" });
    expect(checkInRecordText("door", { busNumber: "Bus 37" })).toEqual({ method: "ROLLING_ENCRYPTED_QR", verifiedBy: "ESP32 door display · Bus 37" });
    for (const k of ["gps", "crew", "campus", "door"] as const) {
      expect(checkInRecordText(k, { busNumber: "37", campusName: "X", distanceM: 1 }).verifiedBy.startsWith("Bus camera")).toBe(false);
    }
  });
  it("formatDeparts pads the hour", () => {
    expect(formatDeparts("07:45:00")).toBe("07:45 AM");
    expect(formatDeparts("13:05")).toBe("01:05 PM");
    expect(formatDeparts("00:10")).toBe("12:10 AM");
    expect(formatDeparts(null)).toBeNull();
  });
});

describe("busPositionNow", () => {
  it("falls back to the recorder's last fix with its age", async () => {
    const { busPositionNow } = await import("@/lib/telematics/bus-position");
    results.mdvr_device_config = [{ data: { last_latitude: 26.85, last_longitude: 80.95, last_gps_at: "2027-01-15T01:59:30.000Z" } }];
    expect(await busPositionNow(37, NOW.getTime())).toEqual({ latitude: 26.85, longitude: 80.95, ageSec: 30, at: "2027-01-15T01:59:30.000Z", source: "recorder" });
    results.mdvr_device_config = [{ data: null }];
    expect(await busPositionNow(37, NOW.getTime())).toBeNull();
    expect(await busPositionNow(null)).toBeNull();
  });
});
