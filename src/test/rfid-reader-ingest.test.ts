import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Reader reports (POST /api/telematics/rfid → handleReaderReport): every tap gets one outcome; only the student's own
 * booking on this bus is marked; RFID buses from Transit settings decide whether the bus marks anyone.
 */

const NOW = Date.parse("2026-12-26T02:30:00Z"); // 08:00 IST
const db = {
  holders: {} as Record<string, { id: string; user_id: string | null; full_name: string; student_id_code: string | null; transport_access_suspended: boolean }[]>,
  upserts: [] as any[],
  booking: null as { boarded_at: string | null; unlocked_by: string | null } | null,
};

vi.mock("@/lib/supabaseClient", () => ({
  db: {
    from: (table: string) => {
      if (table === "buses") return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: 44, bus_number: 37, campus_id: "c1" } }) }) }) };
      if (table === "students")
        return { select: () => ({ eq: (_c: string, uid: string) => ({ limit: async () => ({ data: db.holders[uid] ?? [] }) }) }) };
      if (table === "bus_reservations") return { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: db.booking }) }) }) };
      if (table === "attendance_records")
        return {
          upsert: async (row: any) => {
            db.upserts.push(row);
            return { error: null };
          },
        };
      throw new Error(`unexpected table ${table}`);
    },
  },
}));
const touched: any[] = [];
vi.mock("@/lib/gate/device-auth", () => ({ touchDevice: vi.fn(async (id: string, extra: any) => touched.push({ id, extra })) }));
const policy = { locks: { gps: true, gpsRadiusM: 100, faceId: false, faceIdBusIds: [] as number[], rfid: true, rfidBusIds: [] as number[], dynamicQr: false } };
vi.mock("@/lib/attendance/server-policy", () => ({ getAttendancePolicy: vi.fn(async () => policy) }));
const rides = new Map<string, any>();
const marked: any[] = [];
vi.mock("@/lib/boarding/check-in", () => ({
  findRideNow: vi.fn(async (studentId: string) => rides.get(studentId) ?? null),
  markBoardedOnce: vi.fn(async (input: any) => {
    marked.push(input);
    return { alreadyBoarded: false, busNumber: input.ride.busNumber, seatNumber: "14", shiftName: "Morning Pick-Up" };
  }),
}));
vi.mock("@/lib/redis", () => ({ cacheSet: vi.fn(async () => true) }));
const unknown: any[] = [];
vi.mock("@/lib/rfid-reader/cards", () => ({ SELF_LINK_ACTION: "RFID_CARD_SELF_LINKED", recordUnknownCard: vi.fn(async (campus: string, c: any) => unknown.push({ campus, ...c })), assignCard: vi.fn() }));
// Student self-link is covered in rfid-self-link.test.ts; here no student has an open claim.
vi.mock("@/lib/rfid-reader/self-link", () => ({ consumeClaimForTap: vi.fn(async () => null), finishClaim: vi.fn() }));
vi.mock("@/lib/audit/log", () => ({ writeAudit: vi.fn(async () => true) }));
vi.mock("@/lib/notifications/notify", () => ({ notifyUsers: vi.fn(async () => ({ inserted: 0 })) }));
const flags: any[] = [];
const flagFail = { on: false };
vi.mock("@/lib/trust/flags", () => ({
  addFlag: vi.fn(async (input: any) => {
    flags.push(input);
    if (flagFail.on) throw new Error("db down");
    return { id: "f-1", created: true };
  }),
}));

import { handleReaderReport, readerReportSchema } from "@/lib/rfid-reader/ingest";

const device = { id: "dev-1", device_mac: "24:6F:28:AB:CD:EF", kind: "ESP32_RFID" as const, bus_id: 44, door: "BOTH" as const, key_version: 2, revoked_at: null };
const ride = (busId: number, status = "CONFIRMED") => ({ bookingId: "res-1", status, busId, busNumber: String(busId === 44 ? 37 : 45), shiftId: "s1", shiftName: "Morning Pick-Up", seatNumber: null, tripId: "trip-1", departs: "08:15 AM" });
const report = (taps: { seq: number; uid: string; at?: number }[]) => ({ firmware: "1.0.0", uptimeS: 60, rssi: -60, queueDepth: taps.length, readerOk: true, taps: taps.map((t) => ({ at: NOW - 1000, ...t })) });

beforeEach(() => {
  db.holders = { "2184F51D": [{ id: "st-1", user_id: "u-1", full_name: "Riya Negi", student_id_code: "GEHU-1042", transport_access_suspended: false }] };
  db.upserts = [];
  db.booking = null;
  flags.length = 0;
  flagFail.on = false;
  touched.length = 0;
  marked.length = 0;
  unknown.length = 0;
  rides.clear();
  policy.locks.rfid = true;
  policy.locks.rfidBusIds = [];
});

describe("reader reports", () => {
  it("a heartbeat updates the reader's health and answers the server time", async () => {
    const r = await handleReaderReport(device, report([]), { ip: "10.0.0.5" }, NOW);
    expect(r).toEqual({ success: true, serverTime: NOW, busNumber: "37", results: [] });
    expect(touched[0]).toMatchObject({ id: "dev-1", extra: { firmware_version: "1.0.0", last_ip: "10.0.0.5", health: { rssi: -60, readerOk: true } } });
  });

  it("marks the student on their own booked bus, at the tap time", async () => {
    rides.set("st-1", ride(44));
    const r = await handleReaderReport(device, report([{ seq: 7, uid: "2184F51D", at: NOW - 5 * 60_000 }]), {}, NOW);
    expect(r.results).toEqual([{ seq: 7, outcome: "BOARDED" }]);
    expect(marked[0]).toMatchObject({ kind: "rfid", studentId: "st-1", userId: "u-1" });
    expect(marked[0].at.getTime()).toBe(NOW - 5 * 60_000);
  });

  it("already boarded → ALREADY, nothing written again", async () => {
    rides.set("st-1", ride(44, "BOARDED"));
    const r = await handleReaderReport(device, report([{ seq: 1, uid: "2184F51D" }]), {}, NOW);
    expect(r.results[0].outcome).toBe("ALREADY");
    expect(marked).toHaveLength(0);
  });
  it("a repeat tap after an RFID boarding adds one RFID_REPEAT_TAP incident (bumped per trip)", async () => {
    rides.set("st-1", { ...ride(44, "BOARDED"), seatNumber: "14" });
    db.booking = { boarded_at: new Date(NOW - 2 * 60_000).toISOString(), unlocked_by: "RFID_VERIFIED" };
    const r = await handleReaderReport(device, report([{ seq: 1, uid: "2184F51D" }]), {}, NOW);
    expect(r.results[0].outcome).toBe("ALREADY");
    expect(flags).toHaveLength(1);
    expect(flags[0]).toMatchObject({
      studentId: "st-1",
      kind: "RFID_REPEAT_TAP",
      busId: 44,
      bookingId: "res-1",
      bump: true,
      details: { firstTapAt: new Date(NOW - 2 * 60_000).toISOString(), tapAt: new Date(NOW - 1000).toISOString(), busNumber: "37", seatNumber: "14", rfidCardId: "2184F51D" },
    });
  });
  it("a failing incident write does not change the outcomes", async () => {
    flagFail.on = true;
    db.booking = { boarded_at: new Date(NOW - 2 * 60_000).toISOString(), unlocked_by: "RFID_VERIFIED" };
    rides.set("st-1", ride(44, "BOARDED"));
    expect((await handleReaderReport(device, report([{ seq: 1, uid: "2184F51D" }]), {}, NOW)).results[0].outcome).toBe("ALREADY");
    rides.set("st-1", ride(45));
    expect((await handleReaderReport(device, report([{ seq: 2, uid: "2184F51D" }]), {}, NOW)).results[0].outcome).toBe("WRONG_BUS");
    expect(flags.map((f) => f.kind)).toEqual(["RFID_REPEAT_TAP", "WRONG_BUS"]);
  });
  it("no repeat-tap incident for a double tap within 30 s or a first tap after another check-in", async () => {
    rides.set("st-1", ride(44, "BOARDED"));
    db.booking = { boarded_at: new Date(NOW - 10_000).toISOString(), unlocked_by: "RFID_VERIFIED" };
    await handleReaderReport(device, report([{ seq: 1, uid: "2184F51D" }]), {}, NOW);
    db.booking = { boarded_at: new Date(NOW - 5 * 60_000).toISOString(), unlocked_by: "GPS_PROXIMITY" };
    await handleReaderReport(device, report([{ seq: 2, uid: "2184F51D" }]), {}, NOW);
    expect(flags).toHaveLength(0);
  });

  it("booked on another bus → WRONG_BUS, kept as a WRONG_BUS_TAP record, not marked", async () => {
    rides.set("st-1", ride(45));
    const r = await handleReaderReport(device, report([{ seq: 1, uid: "2184F51D" }]), {}, NOW);
    expect(r.results[0].outcome).toBe("WRONG_BUS");
    expect(marked).toHaveLength(0);
    expect(db.upserts[0]).toMatchObject({ status: "WRONG_BUS_TAP", bus_id: 44, student_id: "st-1", lock_status: "LOCKED", rfid_card_id: "2184F51D" });
    expect(db.upserts[0].verified_by).toBe("RFID reader · Bus 37 (booked on Bus 45)");
    expect(flags).toEqual([expect.objectContaining({ studentId: "st-1", kind: "WRONG_BUS", busId: 44, bookingId: "res-1", bump: true })]);
  });

  it("no booking now → NO_RIDE (no walk-on bookings)", async () => {
    const r = await handleReaderReport(device, report([{ seq: 1, uid: "2184F51D" }]), {}, NOW);
    expect(r.results[0].outcome).toBe("NO_RIDE");
  });

  it("unknown card → UNKNOWN_CARD and listed for the bus's campus", async () => {
    const r = await handleReaderReport(device, report([{ seq: 3, uid: "04A22B1A5C3E80" }]), {}, NOW);
    expect(r.results[0].outcome).toBe("UNKNOWN_CARD");
    expect(unknown[0]).toMatchObject({ campus: "c1", rfidCardId: "04A22B1A5C3E80", busNumber: "37" });
  });

  it("a card held by two accounts is treated as unknown", async () => {
    db.holders["2184F51D"].push({ id: "st-2", user_id: "u-2", full_name: "Other", student_id_code: null, transport_access_suspended: false });
    const r = await handleReaderReport(device, report([{ seq: 1, uid: "2184F51D" }]), {}, NOW);
    expect(r.results[0].outcome).toBe("UNKNOWN_CARD");
  });

  it("suspended student → SUSPENDED", async () => {
    db.holders["2184F51D"][0].transport_access_suspended = true;
    rides.set("st-1", ride(44));
    expect((await handleReaderReport(device, report([{ seq: 1, uid: "2184F51D" }]), {}, NOW)).results[0].outcome).toBe("SUSPENDED");
  });

  it("RFID off, or this bus not in the RFID buses → OFF (unknown cards still listed)", async () => {
    rides.set("st-1", ride(44));
    policy.locks.rfid = false;
    expect((await handleReaderReport(device, report([{ seq: 1, uid: "2184F51D" }]), {}, NOW)).results[0].outcome).toBe("OFF");
    policy.locks.rfid = true;
    policy.locks.rfidBusIds = [45];
    const r = await handleReaderReport(device, report([{ seq: 2, uid: "2184F51D" }, { seq: 3, uid: "DEADBEEF" }]), {}, NOW);
    expect(r.results).toEqual([
      { seq: 2, outcome: "OFF" },
      { seq: 3, outcome: "OFF" },
    ]);
    expect(unknown.map((u) => u.rfidCardId)).toEqual(["DEADBEEF"]);
    policy.locks.rfidBusIds = [44];
    expect((await handleReaderReport(device, report([{ seq: 4, uid: "2184F51D" }]), {}, NOW)).results[0].outcome).toBe("BOARDED");
  });

  it("taps older than 12 hours or from the future → STALE", async () => {
    rides.set("st-1", ride(44));
    const r = await handleReaderReport(device, report([{ seq: 1, uid: "2184F51D", at: NOW - 13 * 3600_000 }, { seq: 2, uid: "2184F51D", at: NOW + 5 * 60_000 }]), {}, NOW);
    expect(r.results.map((x) => x.outcome)).toEqual(["STALE", "STALE"]);
  });

  it("a reader whose bus was deleted marks nobody", async () => {
    const r = await handleReaderReport({ ...device, bus_id: null }, report([{ seq: 9, uid: "2184F51D" }]), {}, NOW);
    expect(r).toMatchObject({ busNumber: null, results: [{ seq: 9, outcome: "OFF" }] });
  });

  it("the report schema accepts the firmware's body and refuses bad card numbers", () => {
    const body = { firmware: "1.0.0", uptimeS: 12, rssi: -61, queueDepth: 1, readerOk: true, taps: [{ seq: 7, uid: "2184F51D", at: 1798260000456 }] };
    expect(readerReportSchema.safeParse(body).success).toBe(true);
    expect(readerReportSchema.safeParse({ ...body, taps: [{ seq: 1, uid: "2184f51d", at: 1 }] }).success).toBe(false);
    expect(readerReportSchema.safeParse({ ...body, taps: Array.from({ length: 21 }, (_, i) => ({ seq: i, uid: "2184F51D", at: 1 })) }).success).toBe(false);
    expect(readerReportSchema.safeParse({}).success).toBe(true);
  });
});
