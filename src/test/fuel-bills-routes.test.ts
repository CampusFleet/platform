import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
/**
 * Fuel bill capture and the transport admin bill / pump / expense routes (docs/FUEL_BILLS.md) over an in-memory
 * database. The rules (bills.ts) are real; the database, Blob store, GPS, geocoder, notifications are fakes.
 */
const session = { current: null as null | { userId: string; role: string } };
vi.mock("@/lib/jwt", () => ({ getSessionFromRequest: vi.fn(async () => session.current) }));
vi.mock("@/lib/redis", () => ({ redis: null, cacheGet: vi.fn(async () => null), cacheSet: vi.fn(async () => true), cacheDel: vi.fn(async () => true) }));

// ── In-memory tables with the PostgREST filters the fuel code uses ──
const tables: Record<string, any[]> = {};
let seq = 0;
const isDate = (v: unknown) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}/.test(v);
function cmp(a: unknown, b: unknown): number {
  if (isDate(a) && isDate(b)) return Date.parse(a as string) - Date.parse(b as string);
  if (typeof a === "number" || typeof b === "number") return Number(a) - Number(b);
  return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
}
function builder(table: string) {
  const filters: ((r: any) => boolean)[] = [];
  let mode: "select" | "insert" | "update" = "select";
  let payload: any = null;
  let single: "maybe" | "one" | null = null;
  let sorts: { c: string; asc: boolean }[] = [];
  let range: [number, number] | null = null;
  let limit: number | null = null;
  let head = false;
  const b: any = {
    select: (_c?: string, o?: { head?: boolean }) => ((head = Boolean(o?.head)), b),
    insert: (rows: any) => ((mode = "insert"), (payload = rows), b),
    update: (patch: any) => ((mode = "update"), (payload = patch), b),
    eq: (c: string, v: unknown) => (filters.push((r) => String(r[c]) === String(v)), b),
    neq: (c: string, v: unknown) => (filters.push((r) => (Array.isArray(r[c]) && v === "{}" ? r[c].length > 0 : String(r[c]) !== String(v))), b),
    in: (c: string, v: unknown[]) => (filters.push((r) => v.map(String).includes(String(r[c]))), b),
    gte: (c: string, v: unknown) => (filters.push((r) => r[c] != null && cmp(r[c], v) >= 0), b),
    gt: (c: string, v: unknown) => (filters.push((r) => r[c] != null && cmp(r[c], v) > 0), b),
    lte: (c: string, v: unknown) => (filters.push((r) => r[c] != null && cmp(r[c], v) <= 0), b),
    lt: (c: string, v: unknown) => (filters.push((r) => r[c] != null && cmp(r[c], v) < 0), b),
    is: (c: string, v: unknown) => (filters.push((r) => (r[c] ?? null) === v), b),
    not: (c: string, _op: string, v: unknown) => (filters.push((r) => (r[c] ?? null) !== v), b),
    order: (c: string, o?: { ascending?: boolean }) => (sorts.push({ c, asc: o?.ascending !== false }), b),
    limit: (n: number) => ((limit = n), b),
    range: (a: number, z: number) => ((range = [a, z]), b),
    maybeSingle: () => ((single = "maybe"), b),
    single: () => ((single = "one"), b),
    then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => {
      const t = (tables[table] ??= []);
      let out: any[];
      if (mode === "insert") {
        const rows = (Array.isArray(payload) ? payload : [payload]).map((r: any) => ({ id: r.id ?? `${table}-${++seq}`, created_at: new Date().toISOString(), ...r }));
        t.push(...rows);
        out = rows;
      } else {
        out = t.filter((r) => filters.every((f) => f(r)));
        if (mode === "update") for (const r of out) Object.assign(r, payload);
      }
      for (const s of [...sorts].reverse()) out = [...out].sort((x, y) => cmp(x[s.c], y[s.c]) * (s.asc ? 1 : -1));
      if (range) out = out.slice(range[0], range[1] + 1);
      if (limit != null) out = out.slice(0, limit);
      const copy = out.map((r) => ({ ...r }));
      const data = head ? null : single ? copy[0] ?? null : copy;
      return Promise.resolve({ data, error: single === "one" && !copy.length ? { message: "no rows" } : null, count: out.length }).then(resolve, reject);
    },
  };
  return b;
}
/** save_fuel_bill: link or insert the refuel, then the bill; a re-used photo hash (not flagged) is a unique violation. */
function rpc(name: string, args: any) {
  if (name !== "save_fuel_bill") return Promise.resolve({ data: null, error: { message: `no rpc ${name}` } });
  const bill = args.p_bill;
  const bills = (tables.fuel_bills ??= []);
  if (!bill.flags.includes("DUPLICATE_PHOTO") && bills.some((x) => x.photo_sha256 === bill.photo_sha256 && !x.flags.includes("DUPLICATE_PHOTO")))
    return Promise.resolve({ data: null, error: { code: "23505", message: 'duplicate key value violates unique constraint "uq_fuel_bills_photo_sha256"' } });
  let eventId = args.p_link_event;
  const events = (tables.fuel_events ??= []);
  if (eventId) {
    const e = events.find((x) => x.id === eventId);
    if (e && e.bill_paise == null) e.bill_paise = bill.amount_paise;
  } else if (args.p_new_event) {
    eventId = `ev-${++seq}`;
    events.push({ id: eventId, kind: "REFUEL", source: "BILL", ...args.p_new_event });
  }
  bills.push({ ...bill, event_id: eventId, reviewed_at: null, reviewed_by: null });
  return Promise.resolve({ data: { bill_id: bill.id, event_id: eventId }, error: null });
}
vi.mock("@/lib/supabaseClient", () => ({ supabaseAdmin: { from: (t: string) => builder(t), rpc }, db: { from: (t: string) => builder(t), rpc } }));

// ── Other fakes ──
const scopes: Record<string, { all: true } | { all: false; campusIds: string[] }> = {};
vi.mock("@/lib/security/campus-scope", async () => {
  const rules = await import("@/lib/security/campus-rules");
  return { getCampusScope: vi.fn(async (s: { userId: string }) => scopes[s.userId] ?? { all: false, campusIds: [] }), scopeAllows: rules.scopeAllows };
});
const crew = { buses: new Set<number>() };
vi.mock("@/lib/gate/ingest", () => ({ crewsBusToday: vi.fn(async (_u: string, b: number) => crew.buses.has(b)) }));
const busFix = { current: { latitude: 29.2, longitude: 79.5, ageSec: 10, at: null, source: "redis" } as any };
vi.mock("@/lib/telematics/bus-position", () => ({ busPositionNow: vi.fn(async () => busFix.current) }));
vi.mock("@/lib/geo/geocode", () => ({ reverseGeocode: vi.fn(async () => ({ address: "Haldwani Road", provider: "test" })) }));
const limiter = new Map<string, number>();
vi.mock("@/lib/geo/rate-limit", () => ({
  allowPerUser: vi.fn(async (bucket: string, user: string, max: number) => {
    const k = `${bucket}:${user}`;
    limiter.set(k, (limiter.get(k) ?? 0) + 1);
    return limiter.get(k)! <= max;
  }),
}));
const notifyUsers = vi.fn(async (..._a: any[]) => ({ inserted: 1 }));
vi.mock("@/lib/notifications/notify", () => ({ notifyUsers: (...a: any[]) => notifyUsers(...a) }));
const audits: any[] = [];
vi.mock("@/lib/audit/log", () => ({ writeAudit: vi.fn(async (_a: unknown, e: any) => (audits.push(e), true)), actorFromSession: (s: any) => ({ userId: s?.userId ?? null, role: s?.role ?? "unknown" }) }));
const blobs = new Map<string, Buffer>();
vi.mock("@vercel/blob", () => ({
  put: vi.fn(async (path: string, buf: Buffer) => (blobs.set(path, buf), { pathname: path })),
  get: vi.fn(async (path: string) => (blobs.has(path) ? { statusCode: 200, stream: new Response(new Uint8Array(blobs.get(path)!)).body } : null)),
  del: vi.fn(async (paths: string[]) => paths.forEach((p) => blobs.delete(p))),
}));
vi.mock("@/lib/mdvr/cmsv6", () => ({ getStatuses: vi.fn(async () => []) }));

import { POST as postBill } from "@/app/api/fuel/bills/route";
import { GET as getContext } from "@/app/api/fuel/bill-context/route";
import { GET as getBills } from "@/app/api/transport-admin/fuel/bills/route";
import { PATCH as patchBill } from "@/app/api/transport-admin/fuel/bills/[id]/route";
import { GET as getPhoto } from "@/app/api/transport-admin/fuel/bills/[id]/photo/route";
import { GET as getCsv } from "@/app/api/transport-admin/fuel/bills.csv/route";
import { DELETE as deletePump, GET as getPumps, POST as postPump } from "@/app/api/transport-admin/fuel/pumps/route";
import { GET as getExpenses } from "@/app/api/transport-admin/fuel/expenses/route";
import { POST as postPrice } from "@/app/api/transport-admin/fuel/prices/route";
import { PUT as putBudget } from "@/app/api/transport-admin/fuel/budget/route";
import { GET as getManagerBills } from "@/app/api/transport-manager/fuel/bills/route";
import { GET as getManagerPhoto } from "@/app/api/transport-manager/fuel/bills/[id]/photo/route";
import { GET as getManagerDrops } from "@/app/api/transport-manager/fuel/drops/route";
import { FUEL_BILLS_CSV_HEADER } from "@/lib/fuel/bills";

process.env.EVIDENCE_READ_WRITE_TOKEN = "test-only-token";
const NOW = Date.parse("2027-02-10T06:00:00Z"); // 11:30 IST
vi.useFakeTimers({ toFake: ["Date"] });
vi.setSystemTime(NOW);
afterAll(() => vi.useRealTimers());

const req = (path: string, method = "GET", body?: unknown) =>
  new Request(`http://x${path}`, { method, headers: { "content-type": "application/json" }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) }) as any;
const withUrl = (r: any) => Object.assign(r, { nextUrl: new URL(r.url) });
const call = (fn: (r: any, c?: any) => Promise<Response>, path: string, method = "GET", body?: unknown, params?: any) => fn(withUrl(req(path, method, body)), params ? { params } : undefined);
let photoSeed = 0;
const jpeg = (seed = ++photoSeed) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(`bill-photo-${seed}`.padEnd(64, "x"))]).toString("base64");
const DRIVER = { userId: "u-drv", role: "driver" };
const ADMIN = { userId: "u-ta1", role: "transport_admin" };
const ADMIN2 = { userId: "u-ta2", role: "transport_admin" };
const SUPER = { userId: "u-sa", role: "super_admin" };
const MANAGER = { userId: "u-tm1", role: "transport_manager" };
const MANAGER2 = { userId: "u-tm2", role: "transport_manager" };
const billBody = (over: Record<string, unknown> = {}) => ({
  busId: 7,
  image: jpeg(),
  capturedAt: new Date(NOW - 20_000).toISOString(),
  latitude: 29.2,
  longitude: 79.5001,
  accuracyM: 12,
  source: "app",
  litres: 96,
  amountRupees: 9120,
  odometerKm: 10_500,
  ...over,
});

beforeEach(() => {
  vi.setSystemTime(NOW);
  for (const k of Object.keys(tables)) delete tables[k];
  tables.campuses = [
    { id: "c1", name: "Main", latitude: 29.2, longitude: 79.5, fuel_budget_paise_month: 50_000_00 },
    { id: "c2", name: "North", latitude: 30, longitude: 79, fuel_budget_paise_month: null },
  ];
  tables.buses = [
    { id: 7, bus_number: 37, registration_no: "UK04 1", campus_id: "c1", fuel_type: "DIESEL", tank_capacity_l: 150, expected_kmpl: 4 },
    { id: 8, bus_number: 38, registration_no: "UK04 2", campus_id: "c1", fuel_type: "DIESEL", tank_capacity_l: 150, expected_kmpl: 4 },
    { id: 9, bus_number: 41, registration_no: "UK04 3", campus_id: "c2", fuel_type: "DIESEL", tank_capacity_l: 150, expected_kmpl: 4 },
  ];
  tables.users = [
    { id: "u-drv", full_name: "Ravi", role: "driver", campus_id: "c1" },
    { id: "u-ta1", full_name: "Asha", role: "transport_admin", campus_id: "c1" },
    { id: "u-ta3", full_name: "Meena", role: "transport_admin", campus_id: "c1" },
    { id: "u-ta2", full_name: "Kiran", role: "transport_admin", campus_id: "c2" },
    { id: "u-tm1", full_name: "Vikram", role: "transport_manager", campus_id: "c1" },
    { id: "u-tm2", full_name: "Neha", role: "transport_manager", campus_id: "c2" },
  ];
  tables.fuel_pumps = [{ id: "pump-1", campus_id: "c1", name: "Indian Oil", latitude: 29.2, longitude: 79.5, radius_m: 150, active: true }];
  tables.fuel_prices = [{ id: "pr1", campus_id: "c1", fuel_type: "DIESEL", price_paise_per_l: 9500, effective_from: "2027-01-01" }];
  tables.fuel_events = [];
  tables.fuel_bills = [];
  tables.bus_fuel_readings = [];
  tables.bus_fuel_days = [];
  tables.mdvr_device_config = [];
  Object.assign(scopes, { "u-ta1": { all: false, campusIds: ["c1"] }, "u-ta2": { all: false, campusIds: ["c2"] }, "u-sa": { all: true }, "u-drv": { all: false, campusIds: ["c1"] }, "u-tm1": { all: false, campusIds: ["c1"] }, "u-tm2": { all: false, campusIds: ["c2"] } });
  crew.buses = new Set([7]);
  busFix.current = { latitude: 29.2, longitude: 79.5, ageSec: 10, at: null, source: "redis" };
  limiter.clear();
  notifyUsers.mockClear();
  audits.length = 0;
  blobs.clear();
});

describe("POST /api/fuel/bills access", () => {
  it("driver of another bus → NOT_YOUR_BUS", async () => {
    session.current = DRIVER;
    const res = await call(postBill, "/api/fuel/bills", "POST", billBody({ busId: 8 }));
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ success: false, code: "NOT_YOUR_BUS" });
  });
  it("transport admin of another campus → 403", async () => {
    session.current = ADMIN2;
    const res = await call(postBill, "/api/fuel/bills", "POST", billBody());
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("NOT_YOUR_BUS");
    expect(tables.fuel_bills).toHaveLength(0);
  });
  it("other roles are refused by the handler too", async () => {
    session.current = { userId: "u-x", role: "conductor" };
    expect((await call(postBill, "/api/fuel/bills", "POST", billBody())).status).toBe(403);
  });
  it("bill context for the driver: bus, list price, pumps", async () => {
    session.current = DRIVER;
    const res = await call(getContext, "/api/fuel/bill-context?busId=7");
    expect(await res.json()).toMatchObject({ success: true, bus: { id: 7, busNumber: 37, fuelType: "DIESEL", tankCapacityL: 150 }, odometerKm: null, listPricePerL: 95, pumps: [{ id: "pump-1", name: "Indian Oil", radiusM: 150 }] });
    expect((await call(getContext, "/api/fuel/bill-context?busId=8")).status).toBe(403);
  });
});

describe("POST /api/fuel/bills capture", () => {
  it("saves a normal bill next to the bus at a pump, with a BILL refuel event when no sensor saw it", async () => {
    session.current = DRIVER;
    const res = await call(postBill, "/api/fuel/bills", "POST", billBody());
    const d = await res.json();
    expect(res.status).toBe(200);
    expect(d.bill).toMatchObject({ busNumber: 37, placeName: "Haldwani Road", pumpName: "Indian Oil", pricePerL: 95, kmSinceLast: null, flags: [] });
    expect(d.bill.distanceToBusM).toBeLessThan(20);
    const [bill] = tables.fuel_bills;
    expect(bill).toMatchObject({ bus_id: 7, campus_id: "c1", captured_by: "u-drv", captured_role: "driver", near_bus: true, pump_id: "pump-1", odometer_source: "TYPED", amount_paise: 912_000, price_paise_per_l: 9500 });
    expect(bill.captured_at).toBe(new Date(NOW).toISOString());
    expect(bill.photo_path).toBe(`fuel-bills/7/${bill.id}.jpg`);
    expect(tables.fuel_events).toEqual([expect.objectContaining({ id: bill.event_id, kind: "REFUEL", source: "BILL", litres: 96, bill_paise: 912_000 })]);
    expect(audits.map((a) => a.action)).toEqual(["FUEL_BILL_CAPTURED"]);
    expect(notifyUsers).not.toHaveBeenCalled();
  });
  it("links a sensor REFUEL within 45 min and flags a litres mismatch (admins notified)", async () => {
    tables.fuel_events.push({ id: "ev-sensor", bus_id: 7, kind: "REFUEL", source: "LEVEL", at: new Date(NOW - 10 * 60_000).toISOString(), litres: 80, bill_paise: null });
    tables.fuel_events.push({ id: "ev-old", bus_id: 7, kind: "REFUEL", source: "LEVEL", at: new Date(NOW - 50 * 60_000).toISOString(), litres: 96, bill_paise: null });
    session.current = DRIVER;
    const d = await (await call(postBill, "/api/fuel/bills", "POST", billBody())).json();
    expect(d.bill.flags).toEqual(["BILL_SENSOR_MISMATCH"]);
    expect(tables.fuel_bills[0].event_id).toBe("ev-sensor");
    expect(tables.fuel_events.filter((e) => e.source === "BILL")).toHaveLength(0);
    expect(tables.fuel_events.find((e) => e.id === "ev-sensor").bill_paise).toBe(912_000);
    expect(notifyUsers).toHaveBeenCalledTimes(2);
    const [ids, msg] = notifyUsers.mock.calls[0] as any[];
    expect(ids.sort()).toEqual(["u-ta1", "u-ta3"]);
    expect(msg).toMatchObject({ type: "FUEL_BILL_FLAG", url: `/transport-admin/fuel?tab=refuels&bill=${d.bill.id}` });
    expect(msg.message).toContain("Bill and sensor differ");
    const [mIds, mMsg] = notifyUsers.mock.calls[1] as any[];
    expect(mIds).toEqual(["u-tm1"]); // managers of the bus's campus only
    expect(mMsg).toMatchObject({ type: "FUEL_BILL_FLAG", url: `/transport-manager/fuel?bill=${d.bill.id}` });
    expect(mMsg.message).not.toContain("mark it reviewed");
  });
  it("refuses a stale photo", async () => {
    session.current = DRIVER;
    const res = await call(postBill, "/api/fuel/bills", "POST", billBody({ capturedAt: new Date(NOW - 3 * 60_000).toISOString() }));
    expect(res.status).toBe(422);
    expect((await res.json()).code).toBe("STALE_PHOTO");
  });
  it("refuses a photo that is not a JPEG", async () => {
    session.current = DRIVER;
    const res = await call(postBill, "/api/fuel/bills", "POST", billBody({ image: Buffer.from("GIF89a-not-a-jpeg-at-all").toString("base64") }));
    expect((await res.json()).code).toBe("BAD_IMAGE");
  });
  it("refuses far from a live bus with the spec message; allows and flags when the bus GPS is offline", async () => {
    session.current = DRIVER;
    const far = await call(postBill, "/api/fuel/bills", "POST", billBody({ latitude: 29.2108, longitude: 79.5 }));
    expect(far.status).toBe(422);
    expect(await far.json()).toMatchObject({ code: "FAR_FROM_BUS", message: "You're 1.2 km from Bus 37. Take the bill photo next to the bus." });
    busFix.current = null;
    const ok = await (await call(postBill, "/api/fuel/bills", "POST", billBody({ latitude: 29.2108, longitude: 79.5 }))).json();
    expect(ok.bill.flags).toEqual(["AWAY_FROM_PUMP", "BUS_GPS_OFFLINE"]);
    expect(tables.fuel_bills[0].near_bus).toBeNull();
  });
  it("refuses a mock location, low accuracy and a missing location", async () => {
    session.current = DRIVER;
    expect((await (await call(postBill, "/api/fuel/bills", "POST", billBody({ mocked: true }))).json()).code).toBe("MOCK_LOCATION");
    expect((await (await call(postBill, "/api/fuel/bills", "POST", billBody({ accuracyM: 400 }))).json()).code).toBe("LOW_ACCURACY");
    expect((await (await call(postBill, "/api/fuel/bills", "POST", billBody({ latitude: null, longitude: null }))).json()).code).toBe("LOCATION_NEEDED");
  });
  it("flags a re-used photo and notifies", async () => {
    session.current = DRIVER;
    const image = jpeg(999);
    await call(postBill, "/api/fuel/bills", "POST", billBody({ image }));
    limiter.clear();
    session.current = ADMIN;
    const d = await (await call(postBill, "/api/fuel/bills", "POST", billBody({ image, odometerKm: 11_000, source: "web" }))).json();
    expect(d.bill.flags).toContain("DUPLICATE_PHOTO");
    expect(tables.fuel_bills).toHaveLength(2);
    expect(notifyUsers).toHaveBeenCalledTimes(2);
    expect((notifyUsers.mock.calls[0] as any[])[0]).toEqual(["u-ta3"]); // the admin who saved it is not notified
    expect((notifyUsers.mock.calls[1] as any[])[0]).toEqual(["u-tm1"]);
  });
  it("mileage from the previous bill; odometer going back is flagged", async () => {
    tables.fuel_bills.push({ id: "old", bus_id: 7, campus_id: "c1", captured_at: new Date(NOW - 3 * 86_400_000).toISOString(), odometer_km: 10_000, litres: 100, flags: [], photo_sha256: "x" });
    session.current = DRIVER;
    const d = await (await call(postBill, "/api/fuel/bills", "POST", billBody({ odometerKm: 10_420 }))).json();
    expect(d.bill).toMatchObject({ kmSinceLast: 420, kmplSinceLast: 4.2 });
    limiter.clear();
    vi.setSystemTime(NOW + 60_000);
    const back = await (await call(postBill, "/api/fuel/bills", "POST", billBody({ odometerKm: 10_100 }))).json();
    expect(back.bill.flags).toContain("ODOMETER_BACKWARDS");
  });
  it("odometer from a recorder reading of the last 10 min wins; without one it must be typed", async () => {
    session.current = DRIVER;
    const none = await call(postBill, "/api/fuel/bills", "POST", billBody({ odometerKm: undefined }));
    expect((await none.json()).code).toBe("ODOMETER_NEEDED");
    tables.bus_fuel_readings.push({ bus_id: 7, at: new Date(NOW - 5 * 60_000).toISOString(), odometer_km: 12_345.6 });
    await call(postBill, "/api/fuel/bills", "POST", billBody({ odometerKm: 1 }));
    expect(tables.fuel_bills[0]).toMatchObject({ odometer_km: 12_345.6, odometer_source: "RECORDER" });
  });
  it("one bill per 20 s per user", async () => {
    session.current = DRIVER;
    expect((await call(postBill, "/api/fuel/bills", "POST", billBody())).status).toBe(200);
    const res = await call(postBill, "/api/fuel/bills", "POST", billBody());
    expect(res.status).toBe(429);
    expect((await res.json()).code).toBe("WAIT");
  });
});

describe("transport admin bill routes", () => {
  const seed = () => {
    const row = (id: string, bus: number, campus: string, flags: string[], amount: number, km: number | null) => ({
      id,
      bus_id: bus,
      campus_id: campus,
      event_id: null,
      captured_at: "2027-02-05T05:00:00.000Z",
      captured_by: "u-drv",
      captured_role: "driver",
      source: "app",
      latitude: 29.2,
      longitude: 79.5,
      accuracy_m: 10,
      distance_to_bus_m: 5,
      near_bus: true,
      pump_id: "pump-1",
      place_name: "Haldwani Road",
      litres: 100,
      amount_paise: amount,
      price_paise_per_l: amount / 100,
      odometer_km: 10_000,
      odometer_source: "TYPED",
      km_since_last: km,
      kmpl_since_last: km != null ? km / 100 : null,
      photo_path: `fuel-bills/${bus}/${id}.jpg`,
      photo_sha256: id,
      flags,
      note: null,
      reviewed_at: null,
      reviewed_by: null,
    });
    tables.fuel_bills.push(
      row("11111111-1111-4111-8111-111111111111", 7, "c1", [], 950_000, 400),
      row("22222222-2222-4222-8222-222222222222", 7, "c1", ["OVER_TANK", "AWAY_FROM_PUMP"], 980_000, 300),
      row("33333333-3333-4333-8333-333333333333", 9, "c2", ["DUPLICATE_PHOTO"], 900_000, 500)
    );
    blobs.set("fuel-bills/7/11111111-1111-4111-8111-111111111111.jpg", Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    blobs.set("fuel-bills/9/33333333-3333-4333-8333-333333333333.jpg", Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  };
  it("list is limited to the admin's campus; super admin sees all; flagged filter; driver refused", async () => {
    seed();
    session.current = ADMIN;
    const mine = await (await call(getBills, "/api/transport-admin/fuel/bills?from=2027-02-01&to=2027-02-28")).json();
    expect(mine.items.map((i: any) => i.busNumber)).toEqual([37, 37]);
    expect(mine.items[0]).toMatchObject({ pumpName: "Indian Oil", capturedBy: { name: "Ravi", role: "driver" }, reviewed: false, sensorLitres: null, amountRupees: expect.any(Number) });
    expect((await call(getBills, "/api/transport-admin/fuel/bills?busId=9")).status).toBe(404);
    session.current = SUPER;
    const all = await (await call(getBills, "/api/transport-admin/fuel/bills?flagged=1")).json();
    expect(all.items).toHaveLength(2);
    expect(all.canEdit).toBe(false);
    session.current = DRIVER;
    expect((await call(getBills, "/api/transport-admin/fuel/bills")).status).toBe(403);
  });
  it("photo is private and campus-scoped; review is audited and transport admin only", async () => {
    seed();
    session.current = ADMIN;
    const ok = await call(getPhoto, "/x", "GET", undefined, { id: "11111111-1111-4111-8111-111111111111" });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toBe("image/jpeg");
    expect(ok.headers.get("cache-control")).toBe("private, no-store");
    expect((await call(getPhoto, "/x", "GET", undefined, { id: "33333333-3333-4333-8333-333333333333" })).status).toBe(404);
    const r = await call(patchBill, "/x", "PATCH", { reviewed: true, note: "Checked with driver" }, { id: "22222222-2222-4222-8222-222222222222" });
    expect((await r.json()).bill).toMatchObject({ reviewed: true, note: "Checked with driver", reviewedByName: "Asha" });
    expect(audits.map((a) => a.action)).toEqual(["FUEL_BILL_REVIEWED"]);
    session.current = SUPER;
    expect((await call(patchBill, "/x", "PATCH", { reviewed: false }, { id: "22222222-2222-4222-8222-222222222222" })).status).toBe(403);
  });
  it("CSV: attachment with the header and one line per bill of the campus", async () => {
    seed();
    session.current = ADMIN;
    const res = await call(getCsv, "/api/transport-admin/fuel/bills.csv?from=2027-02-01&to=2027-02-28");
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(res.headers.get("content-disposition")).toContain('filename="fuel-bills-2027-02-01-to-2027-02-28.csv"');
    const lines = (await res.text()).trimEnd().split("\r\n");
    expect(lines[0]).toBe(FUEL_BILLS_CSV_HEADER.join(","));
    expect(lines).toHaveLength(3);
    expect(lines.some((l) => l.includes("More than the tank holds; Away from approved pumps"))).toBe(true);
  });
  it("expenses: spend from bills, km, ₹/km, budget, flagged, estimate apart for buses without bills", async () => {
    seed();
    tables.bus_fuel_days.push({ bus_id: 8, day: "2027-02-03", km: 100, km_source: "ODOMETER", litres_used: 25, refuel_litres: 0, drop_litres: 0, kmpl: 4, cost_paise: 237_500, anomaly: false });
    session.current = ADMIN;
    const d = await (await call(getExpenses, "/api/transport-admin/fuel/expenses?month=2027-02")).json();
    expect(d).toMatchObject({ spend: 19_300, estimatedSpend: 2375, litres: 200, km: 700, budget: 50_000, flaggedCount: 1, flaggedSpend: 9800 });
    expect(d.costPerKm).toBeCloseTo(27.57, 2);
    expect(d.topFlags).toEqual([
      { flag: "OVER_TANK", label: "More than the tank holds", count: 1 },
      { flag: "AWAY_FROM_PUMP", label: "Away from approved pumps", count: 1 },
    ]);
    // Highest ₹/km first: Bus 37 ₹27.57/km (bills), Bus 38 ₹23.75/km (estimate).
    expect(d.byBus.map((b: any) => [b.busNumber, b.costSource])).toEqual([
      [37, "BILLS"],
      [38, "ESTIMATE"],
    ]);
    // 10 of 28 days gone: (19,300 + 2,375) / 10 × 28.
    expect(d.forecast).toBeCloseTo(60_690, 0);
    session.current = DRIVER;
    expect((await call(getExpenses, "/api/transport-admin/fuel/expenses")).status).toBe(403);
  });
});

describe("pumps", () => {
  it("transport admin adds to the own campus only; super admin reads; removes only own pumps", async () => {
    session.current = ADMIN;
    const add = await (await call(postPump, "/api/transport-admin/fuel/pumps", "POST", { name: "HP Kathgodam", latitude: 29.26, longitude: 79.54 })).json();
    expect(add.pump).toMatchObject({ campusId: "c1", name: "HP Kathgodam", radiusM: 150 });
    expect(audits.map((a) => a.action)).toEqual(["FUEL_PUMP_SET"]);
    expect((await call(postPump, "/api/transport-admin/fuel/pumps", "POST", { campusId: "c2", name: "X", latitude: 30, longitude: 79 })).status).toBe(403);
    tables.fuel_pumps.push({ id: "44444444-4444-4444-8444-444444444444", campus_id: "c2", name: "North pump", latitude: 30, longitude: 79, radius_m: 150, active: true });
    expect((await call(deletePump, "/api/transport-admin/fuel/pumps?id=44444444-4444-4444-8444-444444444444", "DELETE")).status).toBe(404);
    const list = await (await call(getPumps, "/api/transport-admin/fuel/pumps")).json();
    expect(list.pumps.map((p: any) => p.name).sort()).toEqual(["HP Kathgodam", "Indian Oil"]);
    session.current = SUPER;
    const all = await (await call(getPumps, "/api/transport-admin/fuel/pumps")).json();
    expect(all.pumps).toHaveLength(3);
    expect(all.canEdit).toBe(false);
    expect((await call(postPump, "/api/transport-admin/fuel/pumps", "POST", { name: "Y", latitude: 29, longitude: 79 })).status).toBe(403);
    session.current = ADMIN2;
    expect((await (await call(deletePump, "/api/transport-admin/fuel/pumps?id=44444444-4444-4444-8444-444444444444", "DELETE")).json()).success).toBe(true);
    expect(tables.fuel_pumps.find((p) => p.name === "North pump").active).toBe(false);
  });
});

describe("transport manager fuel bills", () => {
  const BILL_C1 = "55555555-5555-4555-8555-555555555555";
  const BILL_C2 = "66666666-6666-4666-8666-666666666666";
  const seedBills = () => {
    const row = (id: string, bus: number, campus: string) => ({
      id, bus_id: bus, campus_id: campus, event_id: null, captured_at: "2027-02-05T05:00:00.000Z", captured_by: "u-drv", captured_role: "driver", source: "app",
      latitude: 29.2, longitude: 79.5, accuracy_m: 10, distance_to_bus_m: 5, near_bus: true, pump_id: null, place_name: "Haldwani Road", litres: 100,
      amount_paise: 950_000, price_paise_per_l: 9500, odometer_km: 10_000, odometer_source: "TYPED", km_since_last: null, kmpl_since_last: null,
      photo_path: `fuel-bills/${bus}/${id}.jpg`, photo_sha256: id, flags: ["OVER_TANK"], note: null, reviewed_at: null, reviewed_by: null,
    });
    tables.fuel_bills.push(row(BILL_C1, 7, "c1"), row(BILL_C2, 9, "c2"));
    blobs.set(`fuel-bills/7/${BILL_C1}.jpg`, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    blobs.set(`fuel-bills/9/${BILL_C2}.jpg`, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  };
  it("captures for a bus of the own campus (live photo next to the bus) and is refused for another campus", async () => {
    session.current = MANAGER;
    const ctx = await call(getContext, "/api/fuel/bill-context?busId=8");
    expect((await ctx.json()).bus).toMatchObject({ id: 8, busNumber: 38 });
    const ok = await call(postBill, "/api/fuel/bills", "POST", billBody({ busId: 8, source: "web" }));
    expect(ok.status).toBe(200);
    expect(tables.fuel_bills[0]).toMatchObject({ bus_id: 8, captured_by: "u-tm1", captured_role: "transport_manager" });
    limiter.clear();
    const other = await call(postBill, "/api/fuel/bills", "POST", billBody({ busId: 9 }));
    expect(other.status).toBe(403);
    expect((await other.json()).code).toBe("NOT_YOUR_BUS");
    expect((await call(getContext, "/api/fuel/bill-context?busId=9")).status).toBe(403);
    expect(tables.fuel_bills).toHaveLength(1);
  });
  it("same location rules as the transport admin: far from a live bus is refused", async () => {
    session.current = MANAGER;
    const far = await call(postBill, "/api/fuel/bills", "POST", billBody({ latitude: 29.2108, longitude: 79.5 }));
    expect((await far.json()).code).toBe("FAR_FROM_BUS");
  });
  it("a manager's flagged bill alerts the campus admins and the other managers, never the manager who took it", async () => {
    tables.users.push({ id: "u-tm3", full_name: "Om", role: "transport_manager", campus_id: "c1" });
    session.current = MANAGER;
    const d = await (await call(postBill, "/api/fuel/bills", "POST", billBody({ litres: 200, amountRupees: 19_000 }))).json();
    expect(d.bill.flags).toContain("OVER_TANK");
    const recipients = notifyUsers.mock.calls.flatMap((c: any[]) => c[0]);
    expect(recipients.sort()).toEqual(["u-ta1", "u-ta3", "u-tm3"]);
    expect(recipients).not.toContain("u-tm1");
    const mgr = notifyUsers.mock.calls.find((c: any[]) => c[0].includes("u-tm3")) as any[];
    expect(mgr[1].url).toBe(`/transport-manager/fuel?bill=${d.bill.id}`);
  });
  it("a minor flag (late-night, price) alerts nobody", async () => {
    tables.fuel_prices[0].price_paise_per_l = 9000;
    session.current = MANAGER;
    const d = await (await call(postBill, "/api/fuel/bills", "POST", billBody())).json();
    expect(d.bill.flags).toEqual(["PRICE_ABOVE_LIST"]);
    expect(notifyUsers).not.toHaveBeenCalled();
  });
  it("lists and opens photos of the own campus only, read only", async () => {
    seedBills();
    session.current = MANAGER;
    const list = await (await call(getManagerBills, "/api/transport-manager/fuel/bills?from=2027-02-01&to=2027-02-28")).json();
    expect(list.canEdit).toBe(false);
    expect(list.items.map((i: any) => i.id)).toEqual([BILL_C1]);
    expect(list.items[0]).toMatchObject({ busNumber: 37, placeName: "Haldwani Road", flags: ["OVER_TANK"], capturedBy: { name: "Ravi", role: "driver" } });
    expect((await call(getManagerBills, "/api/transport-manager/fuel/bills?busId=9")).status).toBe(404);
    expect((await call(getManagerBills, "/api/transport-manager/fuel/bills?campusId=c2")).status).toBe(403);
    const photo = await call(getManagerPhoto, "/x", "GET", undefined, { id: BILL_C1 });
    expect(photo.status).toBe(200);
    expect(photo.headers.get("cache-control")).toBe("private, no-store");
    expect((await call(getManagerPhoto, "/x", "GET", undefined, { id: BILL_C2 })).status).toBe(404);
    session.current = MANAGER2;
    expect((await (await call(getManagerBills, "/api/transport-manager/fuel/bills")).json()).items.map((i: any) => i.id)).toEqual([BILL_C2]);
    expect((await call(getManagerPhoto, "/x", "GET", undefined, { id: BILL_C1 })).status).toBe(404);
  });
  it("sensor drops of the own campus only", async () => {
    tables.fuel_events.push(
      { id: "ev-d1", bus_id: 7, kind: "DROP", source: "LEVEL", at: "2027-02-06T05:00:00.000Z", litres: 20 },
      { id: "ev-r1", bus_id: 7, kind: "REFUEL", source: "LEVEL", at: "2027-02-06T06:00:00.000Z", litres: 90 },
      { id: "ev-d2", bus_id: 9, kind: "DROP", source: "LEVEL", at: "2027-02-06T05:00:00.000Z", litres: 30 }
    );
    session.current = MANAGER;
    const d = await (await call(getManagerDrops, "/api/transport-manager/fuel/drops?from=2027-02-01&to=2027-02-28")).json();
    expect(d.canEdit).toBe(false);
    expect(d.events.map((e: any) => e.id)).toEqual(["ev-d1"]);
  });
  it("the manager routes refuse other roles in the handler too", async () => {
    seedBills();
    for (const s of [ADMIN, DRIVER, SUPER]) {
      session.current = s;
      expect((await call(getManagerBills, "/api/transport-manager/fuel/bills")).status).toBe(403);
      expect((await call(getManagerPhoto, "/x", "GET", undefined, { id: BILL_C1 })).status).toBe(403);
      expect((await call(getManagerDrops, "/api/transport-manager/fuel/drops")).status).toBe(403);
    }
  });
  it("cannot review bills or set prices, pumps or budget (even if a request reaches the handler)", async () => {
    seedBills();
    session.current = MANAGER;
    expect((await call(patchBill, "/x", "PATCH", { reviewed: true }, { id: BILL_C1 })).status).toBe(403);
    expect(tables.fuel_bills.find((b) => b.id === BILL_C1).reviewed_at).toBeNull();
    expect((await call(postPrice, "/api/transport-admin/fuel/prices", "POST", { campusId: "c1", fuelType: "DIESEL", pricePerLitreRupees: 90, effectiveFrom: "2027-02-10" })).status).toBe(403);
    expect((await call(postPump, "/api/transport-admin/fuel/pumps", "POST", { name: "X", latitude: 29.2, longitude: 79.5 })).status).toBe(403);
    expect((await call(deletePump, "/api/transport-admin/fuel/pumps?id=pump-1", "DELETE")).status).toBeGreaterThanOrEqual(400);
    expect(tables.fuel_pumps[0].active).toBe(true);
    expect((await call(putBudget, "/api/transport-admin/fuel/budget", "PUT", { budgetRupees: 1 })).status).toBe(403);
    expect(tables.campuses[0].fuel_budget_paise_month).toBe(50_000_00);
    // The admin desk reads stay closed to managers (CSV, expenses, pumps).
    expect((await call(getCsv, "/api/transport-admin/fuel/bills.csv")).status).toBe(403);
    expect((await call(getExpenses, "/api/transport-admin/fuel/expenses")).status).toBe(403);
    expect((await call(getPumps, "/api/transport-admin/fuel/pumps")).status).toBe(403);
    expect((await call(getBills, "/api/transport-admin/fuel/bills")).status).toBe(403);
    expect((await call(getPhoto, "/x", "GET", undefined, { id: BILL_C1 })).status).toBe(403);
  });
});
