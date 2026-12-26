/**
 * Fuel bills, approved pumps, budget and month expenses (server-only; docs/FUEL_BILLS.md). Pure rules live in
 * bills.ts, roles in access.ts. Capture: driver of the bus today (crewsBusToday), or the transport admin / transport
 * manager of its campus. Bill list and photo: transport admin and transport manager (own campus), super admin (read).
 * CSV, pumps, budget, expenses and review: transport admin (super admin reads). Every write is audited.
 */
import { createHash, randomUUID } from "crypto";
import { del, get, put } from "@vercel/blob";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { writeAudit, actorFromSession } from "@/lib/audit/log";
import { getCampusScope, scopeAllows, type CampusScope } from "@/lib/security/campus-scope";
import { isSafeId } from "@/lib/security/safe-id";
import { busPositionNow } from "@/lib/telematics/bus-position";
import { crewsBusToday } from "@/lib/gate/ingest";
import { reverseGeocode } from "@/lib/geo/geocode";
import { allowPerUser } from "@/lib/geo/rate-limit";
import { notifyUsers } from "@/lib/notifications/notify";
import { canCaptureFuelBill, FUEL_ALERT_ROLES, FUEL_CAPTURE_ROLES, fuelAccess, fuelAlertRecipients, fuelBillViewAccess, managerFuelBillUrl } from "./access";
import { istDay, priceOn } from "./cost";
import { decodeReceipt, loadFuelDays, loadPrices, scopedFuelBuses, selectAll, type FuelBus } from "./server";
import {
  BILL_ERROR_STATUS,
  BILL_RULES,
  billErrorMessage,
  billFlags,
  flagLabel,
  FUEL_BILL_FLAGS,
  fuelBillsCsv,
  isFuelBillFlag,
  locationDecision,
  mileage,
  NOTIFY_FLAGS,
  pricePaisePerL,
  type BillErrorCode,
  type FuelBillFlag,
  type FuelBillItem,
  type PumpPoint,
} from "./bills";
import { toPaise, type FuelBillInput, type FuelBillPatch, type FuelBillsQuery, type FuelBudgetInput, type FuelPumpInput } from "./schemas";

const db = supabaseAdmin as any;
type Session = { userId: string; role: string; fullName?: string | null; email?: string | null };
export type BillResult<T> = { ok: true; data: T } | { ok: false; status: number; code?: BillErrorCode; error: string };
const fail = (status: number, error: string) => ({ ok: false as const, status, error });
const refuse = (code: BillErrorCode, ctx: { busNumber?: number | null; distanceM?: number | null } = {}) => ({ ok: false as const, status: BILL_ERROR_STATUS[code], code, error: billErrorMessage(code, ctx) });
const n = (v: unknown): number | null => (v == null || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const BUS_COLS = "id, bus_number, registration_no, campus_id, fuel_type, tank_capacity_l, expected_kmpl";
const mapBus = (b: any): FuelBus => ({
  id: Number(b.id),
  busNumber: Number(b.bus_number),
  registrationNo: String(b.registration_no || ""),
  campusId: b.campus_id ?? null,
  fuelType: b.fuel_type ?? null,
  tankCapacityL: n(b.tank_capacity_l),
  expectedKmpl: n(b.expected_kmpl),
});
function evidenceToken(): string {
  const token = process.env.EVIDENCE_READ_WRITE_TOKEN;
  if (!token) throw new Error("EVIDENCE_READ_WRITE_TOKEN is not configured (private Blob store)");
  return token;
}
const withTimeout = <T>(p: Promise<T>, ms: number, fallback: T): Promise<T> =>
  Promise.race([p.catch(() => fallback), new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms))]);

// ── Who may capture for a bus ────────────────────────────────────────────────
/** CAPTURE_ROLES: driver (bus he crews today), transport admin and transport manager (own campus). Middleware: `/api/fuel`. */
export const CAPTURE_ROLES = FUEL_CAPTURE_ROLES;
async function captureAccess(session: Session, busId: number): Promise<{ ok: true; bus: FuelBus } | { ok: false; status: number; code?: BillErrorCode; error: string }> {
  if (!canCaptureFuelBill(session.role)) return fail(403, "Only the driver of the bus, the transport admin or the transport manager adds fuel bills.");
  const { data: b } = await db.from("buses").select(BUS_COLS).eq("id", busId).maybeSingle();
  if (!b) return refuse("NOT_YOUR_BUS");
  const bus = mapBus(b);
  if (session.role === "driver") {
    if (!(await crewsBusToday(session.userId, busId))) return refuse("NOT_YOUR_BUS", { busNumber: bus.busNumber });
    return { ok: true, bus };
  }
  const scope = await getCampusScope(session);
  if (!bus.campusId || !scopeAllows(scope, bus.campusId)) return { ok: false, status: 403, code: "NOT_YOUR_BUS", error: "This bus is not on your campus." };
  return { ok: true, bus };
}

/** Buses a transport admin or transport manager may add a bill for (own campus), for the web bus picker. */
export async function fuelCaptureBuses(session: Session): Promise<{ id: number; busNumber: number }[]> {
  if (!canCaptureFuelBill(session.role) || session.role === "driver") return [];
  const buses = await scopedFuelBuses(await getCampusScope(session));
  return buses.map((b) => ({ id: b.id, busNumber: b.busNumber }));
}

// ── Building blocks ──────────────────────────────────────────────────────────
async function activePumps(campusId: string | null): Promise<PumpPoint[]> {
  if (!campusId) return [];
  const { data } = await db.from("fuel_pumps").select("id, name, latitude, longitude, radius_m").eq("campus_id", campusId).eq("active", true).order("name");
  return ((data || []) as any[]).map((p) => ({ id: String(p.id), name: String(p.name), latitude: Number(p.latitude), longitude: Number(p.longitude), radiusM: Number(p.radius_m) || BILL_RULES.defaultPumpRadiusM }));
}
/** Recorder odometer at `nowMs`: the latest stored reading ≤ 10 min old, else the recorder's live status (4 s max). */
export async function recorderOdometer(busId: number, nowMs = Date.now()): Promise<number | null> {
  const since = new Date(nowMs - BILL_RULES.odometerFreshMs).toISOString();
  const { data } = await db.from("bus_fuel_readings").select("at, odometer_km").eq("bus_id", busId).not("odometer_km", "is", null).gte("at", since).order("at", { ascending: false }).limit(1).maybeSingle();
  if (data && n(data.odometer_km) != null) return n(data.odometer_km);
  const { data: cfg } = await db.from("mdvr_device_config").select("device_id_no").eq("bus_id", busId).maybeSingle();
  if (!cfg?.device_id_no) return null;
  const live = async () => {
    const { getStatuses } = await import("@/lib/mdvr/cmsv6");
    const [s] = await getStatuses([String(cfg.device_id_no)]);
    return s?.online && s.odometerKm != null ? s.odometerKm : null;
  };
  return withTimeout(live(), 4000, null);
}
async function listPricePaise(bus: FuelBus, day: string): Promise<number | null> {
  if (!bus.campusId || !bus.fuelType) return null;
  const prices = await loadPrices([bus.campusId]);
  return priceOn(prices, bus.campusId, bus.fuelType, day)?.pricePaisePerL ?? null;
}

// ── Capture context ──────────────────────────────────────────────────────────
export interface FuelBillContext {
  bus: { id: number; busNumber: number; fuelType: string | null; tankCapacityL: number | null };
  odometerKm: number | null;
  listPricePerL: number | null;
  pumps: { id: string; name: string; latitude: number; longitude: number; radiusM: number }[];
}
export async function fuelBillContext(session: Session, busId: number): Promise<BillResult<FuelBillContext>> {
  const acc = await captureAccess(session, busId);
  if (!acc.ok) return acc;
  const { bus } = acc;
  const [odometerKm, price, pumps] = await Promise.all([recorderOdometer(bus.id).catch(() => null), listPricePaise(bus, istDay(Date.now())).catch(() => null), activePumps(bus.campusId)]);
  return {
    ok: true,
    data: {
      bus: { id: bus.id, busNumber: bus.busNumber, fuelType: bus.fuelType, tankCapacityL: bus.tankCapacityL },
      odometerKm,
      listPricePerL: price != null ? price / 100 : null,
      pumps: pumps.map((p) => ({ id: p.id, name: p.name, latitude: p.latitude, longitude: p.longitude, radiusM: p.radiusM })),
    },
  };
}

// ── Capture ──────────────────────────────────────────────────────────────────
export interface CapturedBill {
  id: string;
  busNumber: number;
  placeName: string | null;
  pumpName: string | null;
  distanceToBusM: number | null;
  pricePerL: number;
  kmSinceLast: number | null;
  kmplSinceLast: number | null;
  flags: string[];
}
/** Sensor REFUEL of the bus within ±45 min not yet linked to another bill (nearest in time). */
async function sensorRefuelNear(busId: number, atMs: number): Promise<{ id: string; litres: number | null } | null> {
  const { data } = await db
    .from("fuel_events")
    .select("id, at, litres, source")
    .eq("bus_id", busId)
    .eq("kind", "REFUEL")
    .in("source", ["ALARM", "LEVEL"])
    .gte("at", new Date(atMs - BILL_RULES.sensorLinkMs).toISOString())
    .lte("at", new Date(atMs + BILL_RULES.sensorLinkMs).toISOString())
    .order("at", { ascending: true });
  const rows = (data || []) as any[];
  if (!rows.length) return null;
  const { data: linked } = await db.from("fuel_bills").select("event_id").in("event_id", rows.map((r) => r.id));
  const taken = new Set(((linked || []) as any[]).map((r) => String(r.event_id)));
  const free = rows.filter((r) => !taken.has(String(r.id))).sort((a, b) => Math.abs(Date.parse(a.at) - atMs) - Math.abs(Date.parse(b.at) - atMs));
  return free[0] ? { id: String(free[0].id), litres: n(free[0].litres) } : null;
}
async function notifyFlagged(bus: FuelBus, billId: string, flags: FuelBillFlag[], text: { amountPaise: number; litres: number; place: string | null }, captorId: string) {
  const important = flags.filter((f) => NOTIFY_FLAGS.includes(f));
  if (!important.length || !bus.campusId) return;
  const { data: users } = await db.from("users").select("id, role").in("role", [...FUEL_ALERT_ROLES]).eq("campus_id", bus.campusId);
  const { admins, managers } = fuelAlertRecipients((users || []) as { id: string; role: string }[], captorId);
  const amount = `₹${(text.amountPaise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
  const what = `${important.map(flagLabel).join(" · ")}. ${amount} for ${Math.round(text.litres * 10) / 10} L${text.place ? ` at ${text.place}` : ""}.`;
  const base = {
    title: `Bus ${bus.busNumber}: fuel bill to check`,
    type: "FUEL_BILL_FLAG",
    push: { tag: `fuel-bill-${billId}`, data: { kind: "FUEL_BILL_FLAG", billId, busId: String(bus.id) } },
  };
  // Admins review the bill; managers only see it (their own fuel page).
  if (admins.length) await notifyUsers(admins, { ...base, message: `${what} Open the bill and mark it reviewed.`, url: `/transport-admin/fuel?tab=refuels&bill=${billId}` });
  if (managers.length) await notifyUsers(managers, { ...base, message: `${what} Open the bill to see the photo and place.`, url: managerFuelBillUrl(billId) });
}
const isPhotoConflict = (e: any) => e?.code === "23505" && /photo_sha256/.test(String(e?.message || "") + String(e?.details || ""));

export async function captureFuelBill(session: Session, input: FuelBillInput, nowMs = Date.now()): Promise<BillResult<CapturedBill>> {
  const acc = await captureAccess(session, input.busId);
  if (!acc.ok) return acc;
  const { bus } = acc;
  const clientMs = Date.parse(input.capturedAt);
  if (!Number.isFinite(clientMs) || Math.abs(clientMs - nowMs) > BILL_RULES.staleMs) return refuse("STALE_PHOTO", { busNumber: bus.busNumber });
  const photo = decodeReceipt(input.image);
  if (!photo) return refuse("BAD_IMAGE");
  const [position, pumps] = await Promise.all([busPositionNow(bus.id, nowMs).catch(() => null), activePumps(bus.campusId)]);
  const loc = locationDecision({
    phone: input.latitude != null && input.longitude != null ? { latitude: input.latitude, longitude: input.longitude } : null,
    accuracyM: input.accuracyM,
    mocked: input.mocked,
    bus: position,
    pumps,
  });
  if (!loc.ok) return refuse(loc.code, { busNumber: bus.busNumber, distanceM: loc.distanceM });
  const recorderKm = await recorderOdometer(bus.id, nowMs).catch(() => null);
  const odometerKm = recorderKm ?? input.odometerKm ?? null;
  if (odometerKm == null) return refuse("ODOMETER_NEEDED");
  if (!(await allowPerUser("fuel-bill", session.userId, 1, BILL_RULES.rateLimitSec))) return refuse("WAIT");

  const sha = createHash("sha256").update(photo).digest("hex");
  const amountPaise = toPaise(input.amountRupees);
  const price = pricePaisePerL(amountPaise, input.litres)!;
  const capturedAt = new Date(nowMs).toISOString();
  const [{ data: dup }, { data: prev }, sensor, listPrice, place] = await Promise.all([
    db.from("fuel_bills").select("id").eq("photo_sha256", sha).limit(1).maybeSingle(),
    db.from("fuel_bills").select("odometer_km, litres").eq("bus_id", bus.id).lt("captured_at", capturedAt).order("captured_at", { ascending: false }).limit(1).maybeSingle(),
    sensorRefuelNear(bus.id, nowMs),
    listPricePaise(bus, istDay(nowMs)).catch(() => null),
    withTimeout(reverseGeocode(input.latitude!, input.longitude!), 3500, null),
  ]);
  const prevBill = prev ? { odometerKm: n(prev.odometer_km), litres: Number(prev.litres) } : null;
  const m = mileage(prevBill, odometerKm);
  const flags = billFlags({
    litres: input.litres,
    pricePaisePerL: price,
    listPricePaisePerL: listPrice,
    tankCapacityL: bus.tankCapacityL,
    expectedKmpl: bus.expectedKmpl,
    capturedAtMs: nowMs,
    odometerKm,
    prevOdometerKm: prevBill?.odometerKm ?? null,
    kmSinceLast: m.kmSinceLast,
    kmplSinceLast: m.kmplSinceLast,
    sensorLitres: sensor?.litres ?? null,
    duplicatePhoto: Boolean(dup),
    locationFlags: loc.flags,
  });
  const placeName = place?.address ? String(place.address).slice(0, 200) : null;

  const id = randomUUID();
  const stored = await put(`fuel-bills/${bus.id}/${id}.jpg`, photo, { access: "private", contentType: "image/jpeg", addRandomSuffix: false, token: evidenceToken() });
  const bill = {
    id,
    bus_id: bus.id,
    campus_id: bus.campusId,
    captured_at: capturedAt,
    client_captured_at: new Date(clientMs).toISOString(),
    captured_by: session.userId,
    captured_role: session.role,
    source: input.source,
    latitude: input.latitude,
    longitude: input.longitude,
    accuracy_m: input.accuracyM,
    distance_to_bus_m: loc.distanceToBusM,
    near_bus: loc.nearBus,
    pump_id: loc.pump?.id ?? null,
    place_name: placeName,
    litres: input.litres,
    amount_paise: amountPaise,
    price_paise_per_l: price,
    odometer_km: odometerKm,
    odometer_source: recorderKm != null ? "RECORDER" : "TYPED",
    km_since_last: m.kmSinceLast,
    kmpl_since_last: m.kmplSinceLast,
    photo_path: stored.pathname,
    photo_sha256: sha,
    flags,
    note: input.note || null,
  };
  const newEvent = sensor ? null : { bus_id: bus.id, at: capturedAt, litres: input.litres, latitude: input.latitude, longitude: input.longitude, bill_paise: amountPaise };
  let { data: saved, error } = await db.rpc("save_fuel_bill", { p_bill: bill, p_link_event: sensor?.id ?? null, p_new_event: newEvent });
  if (error && isPhotoConflict(error) && !flags.includes("DUPLICATE_PHOTO")) {
    // Same photo saved by someone else a moment ago: keep this one, flagged.
    bill.flags = billFlagsWithDuplicate(flags);
    ({ data: saved, error } = await db.rpc("save_fuel_bill", { p_bill: bill, p_link_event: sensor?.id ?? null, p_new_event: newEvent }));
  }
  if (error) {
    await del([stored.pathname], { token: evidenceToken() }).catch(() => {});
    return fail(500, "Could not save the bill. Try again.");
  }
  const finalFlags = bill.flags as FuelBillFlag[];
  await writeAudit(actorFromSession(session), {
    action: "FUEL_BILL_CAPTURED",
    entity: "FuelBill",
    entityId: id,
    newValue: { bus_id: bus.id, litres: input.litres, amount_paise: amountPaise, odometer_km: odometerKm, pump_id: bill.pump_id, event_id: saved?.event_id ?? sensor?.id ?? null, flags: finalFlags, source: input.source },
  });
  await notifyFlagged(bus, id, finalFlags, { amountPaise, litres: input.litres, place: loc.pump?.name ?? placeName }, session.userId).catch((e) => console.warn("[fuel] bill notify failed:", (e as Error)?.message));
  return {
    ok: true,
    data: {
      id,
      busNumber: bus.busNumber,
      placeName,
      pumpName: loc.pump?.name ?? null,
      distanceToBusM: loc.distanceToBusM,
      pricePerL: price / 100,
      kmSinceLast: m.kmSinceLast,
      kmplSinceLast: m.kmplSinceLast,
      flags: finalFlags,
    },
  };
}
function billFlagsWithDuplicate(flags: FuelBillFlag[]): FuelBillFlag[] {
  const set = new Set<FuelBillFlag>([...flags, "DUPLICATE_PHOTO"]);
  return FUEL_BILL_FLAGS.filter((f) => set.has(f));
}

/**
 * The fuel poll found a sensor REFUEL next to a refuel that only a bill knew about (source BILL) and turned it into
 * the sensor event: re-check the bill against the sensor litres (BILL_SENSOR_MISMATCH).
 */
export async function recheckBillSensor(eventId: string, sensorLitres: number | null): Promise<void> {
  if (sensorLitres == null) return;
  const { data: bill } = await db.from("fuel_bills").select("id, litres, flags").eq("event_id", eventId).maybeSingle();
  if (!bill) return;
  const litres = Number(bill.litres);
  const diff = Math.abs(sensorLitres - litres);
  const mismatch = diff > BILL_RULES.mismatchLitres && diff > litres * BILL_RULES.mismatchShare;
  const flags: string[] = Array.isArray(bill.flags) ? bill.flags : [];
  if (mismatch === flags.includes("BILL_SENSOR_MISMATCH")) return;
  const next = mismatch ? ["BILL_SENSOR_MISMATCH", ...flags] : flags.filter((f) => f !== "BILL_SENSOR_MISMATCH");
  await db.from("fuel_bills").update({ flags: next }).eq("id", bill.id);
}

// ── Read side (transport admin, super admin; bills also transport manager) ───
async function readScope(session: Session, campusId?: string | null, access = fuelAccess(session.role)): Promise<{ access: "read" | "write"; scope: CampusScope } | null> {
  if (!access) return null;
  const scope = await getCampusScope(session);
  if (campusId && !scopeAllows(scope, campusId)) return null;
  return { access, scope };
}
const dayStart = (d: string) => `${d}T00:00:00+05:30`;
const dayAfter = (d: string) => new Date(Date.parse(`${d}T00:00:00+05:30`) + 86_400_000).toISOString();
const BILL_COLS =
  "id, bus_id, campus_id, event_id, captured_at, captured_by, captured_role, source, latitude, longitude, accuracy_m, distance_to_bus_m, near_bus, pump_id, place_name, litres, amount_paise, price_paise_per_l, odometer_km, odometer_source, km_since_last, kmpl_since_last, flags, note, reviewed_by, reviewed_at";

async function toItems(rows: any[], busNumbers: Map<number, number>): Promise<FuelBillItem[]> {
  const userIds = Array.from(new Set(rows.flatMap((r) => [r.captured_by, r.reviewed_by]).filter(Boolean)));
  const pumpIds = Array.from(new Set(rows.map((r) => r.pump_id).filter(Boolean)));
  const eventIds = Array.from(new Set(rows.map((r) => r.event_id).filter(Boolean)));
  const [users, pumps, events] = await Promise.all([
    userIds.length ? db.from("users").select("id, full_name").in("id", userIds) : { data: [] },
    pumpIds.length ? db.from("fuel_pumps").select("id, name").in("id", pumpIds) : { data: [] },
    eventIds.length ? db.from("fuel_events").select("id, litres, source").in("id", eventIds) : { data: [] },
  ]);
  const userName = new Map(((users.data || []) as any[]).map((u) => [String(u.id), u.full_name ?? null]));
  const pumpName = new Map(((pumps.data || []) as any[]).map((p) => [String(p.id), String(p.name)]));
  const sensor = new Map(((events.data || []) as any[]).filter((e) => e.source !== "BILL").map((e) => [String(e.id), n(e.litres)]));
  return rows.map((r) => ({
    id: String(r.id),
    busId: Number(r.bus_id),
    busNumber: busNumbers.get(Number(r.bus_id)) ?? null,
    at: r.captured_at,
    placeName: r.place_name ?? null,
    pumpName: r.pump_id ? pumpName.get(String(r.pump_id)) ?? null : null,
    latitude: Number(r.latitude),
    longitude: Number(r.longitude),
    accuracyM: n(r.accuracy_m),
    nearBus: typeof r.near_bus === "boolean" ? r.near_bus : null,
    distanceToBusM: n(r.distance_to_bus_m),
    litres: Number(r.litres),
    amountRupees: Number(r.amount_paise) / 100,
    pricePerL: Number(r.price_paise_per_l) / 100,
    odometerKm: n(r.odometer_km),
    odometerSource: r.odometer_source ?? null,
    kmSinceLast: n(r.km_since_last),
    kmplSinceLast: n(r.kmpl_since_last),
    flags: (Array.isArray(r.flags) ? r.flags : []).filter(isFuelBillFlag),
    capturedBy: { name: r.captured_by ? userName.get(String(r.captured_by)) ?? null : null, role: String(r.captured_role || "") },
    source: r.source === "app" ? "app" : "web",
    reviewed: Boolean(r.reviewed_at),
    reviewedAt: r.reviewed_at ?? null,
    reviewedByName: r.reviewed_by ? userName.get(String(r.reviewed_by)) ?? null : null,
    note: r.note ?? null,
    sensorLitres: r.event_id ? sensor.get(String(r.event_id)) ?? null : null,
  }));
}
async function queryBills(buses: FuelBus[], q: { busId?: number; from?: string; to?: string; flagged?: boolean; limit?: number }): Promise<any[]> {
  const busIds = q.busId ? [q.busId] : buses.map((b) => b.id);
  if (!busIds.length) return [];
  const build = (a: number, b: number) => {
    let query = db.from("fuel_bills").select(BILL_COLS).in("bus_id", busIds).order("captured_at", { ascending: false });
    if (q.from) query = query.gte("captured_at", dayStart(q.from));
    if (q.to) query = query.lt("captured_at", dayAfter(q.to));
    if (q.flagged) query = query.neq("flags", "{}");
    return query.range(a, b);
  };
  if (q.limit) {
    const { data, error } = await build(0, q.limit - 1);
    if (error) throw new Error(error.message);
    return data || [];
  }
  return selectAll<any>(build);
}

/** Bills of the caller's campuses: transport admin, super admin, transport manager (read only, own campus). */
export async function listFuelBills(session: Session, q: FuelBillsQuery): Promise<BillResult<{ canEdit: boolean; items: FuelBillItem[] }>> {
  const ctx = await readScope(session, q.campusId, fuelBillViewAccess(session.role));
  if (!ctx) return fail(403, "Forbidden.");
  const buses = await scopedFuelBuses(ctx.scope, q.campusId);
  if (q.busId && !buses.some((b) => b.id === q.busId)) return fail(404, "Bus not found.");
  const rows = await queryBills(buses, q);
  return { ok: true, data: { canEdit: ctx.access === "write", items: await toItems(rows, new Map(buses.map((b) => [b.id, b.busNumber]))) } };
}

export async function fuelBillsCsvExport(session: Session, q: { from?: string; to?: string; campusId?: string }): Promise<BillResult<{ csv: string; from: string; to: string }>> {
  const ctx = await readScope(session, q.campusId);
  if (!ctx) return fail(403, "Forbidden.");
  const today = istDay(Date.now());
  const to = q.to ?? today;
  const from = q.from ?? `${to.slice(0, 7)}-01`;
  const buses = await scopedFuelBuses(ctx.scope, q.campusId);
  const rows = await queryBills(buses, { from, to });
  const items = await toItems(rows, new Map(buses.map((b) => [b.id, b.busNumber])));
  return { ok: true, data: { csv: fuelBillsCsv(items), from, to } };
}

/** The bill when its bus is on one of the caller's campuses (null otherwise, so ids of other campuses stay hidden). */
async function billInScope(session: Session, id: string): Promise<{ row: any; bus: FuelBus } | null> {
  const { data: row } = await db.from("fuel_bills").select(`${BILL_COLS}, photo_path`).eq("id", id).maybeSingle();
  if (!row) return null;
  const { data: b } = await db.from("buses").select(BUS_COLS).eq("id", row.bus_id).maybeSingle();
  if (!b) return null;
  const scope = await getCampusScope(session);
  if (!scopeAllows(scope, b.campus_id)) return null;
  return { row, bus: mapBus(b) };
}
export async function readFuelBillPhoto(session: Session, id: string): Promise<BillResult<Buffer>> {
  if (!fuelBillViewAccess(session.role)) return fail(403, "Forbidden.");
  const found = await billInScope(session, id);
  if (!found?.row.photo_path) return fail(404, "No photo for this bill.");
  const res = await get(found.row.photo_path, { access: "private", useCache: false, token: evidenceToken() });
  if (!res || res.statusCode !== 200 || !res.stream) return fail(404, "No photo for this bill.");
  return { ok: true, data: Buffer.from(await new Response(res.stream).arrayBuffer()) };
}
export async function reviewFuelBill(session: Session, id: string, patch: FuelBillPatch): Promise<BillResult<FuelBillItem>> {
  if (fuelAccess(session.role) !== "write") return fail(403, "Only the transport admin reviews fuel bills.");
  const found = await billInScope(session, id);
  if (!found) return fail(404, "Fuel bill not found.");
  const update: Record<string, unknown> = {};
  if (patch.note !== undefined) update.note = patch.note ? patch.note : null;
  if (patch.reviewed !== undefined) Object.assign(update, patch.reviewed ? { reviewed_at: new Date().toISOString(), reviewed_by: session.userId } : { reviewed_at: null, reviewed_by: null });
  const { data, error } = await db.from("fuel_bills").update(update).eq("id", id).select(BILL_COLS).single();
  if (error) return fail(500, error.message);
  await writeAudit(actorFromSession(session), {
    action: "FUEL_BILL_REVIEWED",
    entity: "FuelBill",
    entityId: id,
    oldValue: { note: found.row.note ?? null, reviewed_at: found.row.reviewed_at ?? null },
    newValue: update,
  });
  const [item] = await toItems([data], new Map([[found.bus.id, found.bus.busNumber]]));
  return { ok: true, data: item };
}

// ── Pumps ────────────────────────────────────────────────────────────────────
export interface FuelPumpRow {
  id: string;
  campusId: string;
  name: string;
  latitude: number;
  longitude: number;
  radiusM: number;
  createdAt: string;
}
const mapPump = (p: any): FuelPumpRow => ({ id: String(p.id), campusId: String(p.campus_id), name: String(p.name), latitude: Number(p.latitude), longitude: Number(p.longitude), radiusM: Number(p.radius_m), createdAt: p.created_at });
async function campusesOf(scope: CampusScope, only?: string | null): Promise<{ id: string; name: string; latitude: number | null; longitude: number | null; budgetPaise: number | null }[]> {
  let q = db.from("campuses").select("*").order("name");
  if (only) q = q.eq("id", only);
  else if (!scope.all) {
    const ids = scope.campusIds.filter(isSafeId);
    if (!ids.length) return [];
    q = q.in("id", ids);
  }
  const { data } = await q;
  return ((data || []) as any[]).map((c) => ({
    id: String(c.id),
    name: String(c.name || c.id),
    latitude: n(c.latitude ?? c.lat),
    longitude: n(c.longitude ?? c.lng),
    budgetPaise: n(c.fuel_budget_paise_month),
  }));
}
export async function listFuelPumps(session: Session, campusId?: string): Promise<BillResult<{ canEdit: boolean; campuses: { id: string; name: string; latitude: number | null; longitude: number | null }[]; pumps: FuelPumpRow[] }>> {
  const ctx = await readScope(session, campusId);
  if (!ctx) return fail(403, "Forbidden.");
  const campuses = await campusesOf(ctx.scope, campusId);
  if (!campuses.length) return { ok: true, data: { canEdit: ctx.access === "write", campuses: [], pumps: [] } };
  const { data, error } = await db.from("fuel_pumps").select("*").in("campus_id", campuses.map((c) => c.id)).eq("active", true).order("name");
  if (error) return fail(500, error.message);
  return { ok: true, data: { canEdit: ctx.access === "write", campuses: campuses.map(({ budgetPaise: _b, ...c }) => c), pumps: ((data || []) as any[]).map(mapPump) } };
}
/** The campus a transport admin writes to: the one asked for (must be theirs), else their only campus. */
function writeCampus(scope: CampusScope, asked?: string): string | null {
  if (asked) return scopeAllows(scope, asked) ? asked : null;
  return !scope.all && scope.campusIds.length === 1 ? scope.campusIds[0] : null;
}
export async function saveFuelPump(session: Session, input: FuelPumpInput): Promise<BillResult<FuelPumpRow>> {
  if (fuelAccess(session.role) !== "write") return fail(403, "Only the transport admin sets pumps.");
  const scope = await getCampusScope(session);
  let old: any = null;
  if (input.id) {
    ({ data: old } = await db.from("fuel_pumps").select("*").eq("id", input.id).maybeSingle());
    if (!old || !scopeAllows(scope, old.campus_id)) return fail(404, "Pump not found.");
  }
  const campusId = old ? String(old.campus_id) : writeCampus(scope, input.campusId);
  if (!campusId) return fail(403, "This campus is not yours.");
  const values = { name: input.name, latitude: input.latitude, longitude: input.longitude, radius_m: input.radiusM };
  const res = old
    ? await db.from("fuel_pumps").update(values).eq("id", old.id).select("*").single()
    : await db.from("fuel_pumps").insert({ ...values, campus_id: campusId, created_by: session.userId, active: true }).select("*").single();
  if (res.error) return fail(500, res.error.message);
  await writeAudit(actorFromSession(session), {
    action: "FUEL_PUMP_SET",
    entity: "FuelPump",
    entityId: res.data.id,
    oldValue: old ? { name: old.name, latitude: old.latitude, longitude: old.longitude, radius_m: old.radius_m } : null,
    newValue: { ...values, campus_id: campusId },
  });
  return { ok: true, data: mapPump(res.data) };
}
export async function deleteFuelPump(session: Session, id: string): Promise<BillResult<{ id: string }>> {
  if (fuelAccess(session.role) !== "write") return fail(403, "Only the transport admin sets pumps.");
  const scope = await getCampusScope(session);
  const { data: old } = await db.from("fuel_pumps").select("*").eq("id", id).maybeSingle();
  if (!old || !scopeAllows(scope, old.campus_id) || old.active === false) return fail(404, "Pump not found.");
  const { error } = await db.from("fuel_pumps").update({ active: false }).eq("id", id);
  if (error) return fail(500, error.message);
  await writeAudit(actorFromSession(session), { action: "FUEL_PUMP_SET", entity: "FuelPump", entityId: id, oldValue: { name: old.name, active: true }, newValue: { active: false } });
  return { ok: true, data: { id } };
}

// ── Budget and expenses ──────────────────────────────────────────────────────
export async function setFuelBudget(session: Session, input: FuelBudgetInput): Promise<BillResult<{ campusId: string; budget: number | null }>> {
  if (fuelAccess(session.role) !== "write") return fail(403, "Only the transport admin sets the fuel budget.");
  const scope = await getCampusScope(session);
  const campusId = writeCampus(scope, input.campusId);
  if (!campusId) return fail(403, "This campus is not yours.");
  const { data: old } = await db.from("campuses").select("fuel_budget_paise_month").eq("id", campusId).maybeSingle();
  const paise = input.budgetRupees == null ? null : toPaise(input.budgetRupees);
  const { error } = await db.from("campuses").update({ fuel_budget_paise_month: paise }).eq("id", campusId);
  if (error) return fail(500, error.message);
  await writeAudit(actorFromSession(session), { action: "FUEL_BUDGET_SET", entity: "Campus", entityId: campusId, oldValue: { fuel_budget_paise_month: old?.fuel_budget_paise_month ?? null }, newValue: { fuel_budget_paise_month: paise } });
  return { ok: true, data: { campusId, budget: paise == null ? null : paise / 100 } };
}

export interface FuelExpenseBus {
  busId: number;
  busNumber: number;
  /** Where the spend comes from: bills this month, else the nightly estimate (sensor / price list), else nothing. */
  costSource: "BILLS" | "ESTIMATE" | null;
  bills: number;
  spend: number | null;
  litres: number | null;
  km: number | null;
  costPerKm: number | null;
  kmpl: number | null;
  flaggedCount: number;
  flaggedSpend: number;
}
export interface FuelExpenses {
  month: string;
  canEdit: boolean;
  campuses: { id: string; name: string; budget: number | null }[];
  /** Rupees paid on bills this month. */
  spend: number;
  /** Rupees estimated (bus_fuel_days) for buses with no bill this month; shown apart from `spend`. */
  estimatedSpend: number | null;
  litres: number;
  km: number;
  costPerKm: number | null;
  budget: number | null;
  /** Month total at the current daily rate (bills + estimate); null for a month not started. */
  forecast: number | null;
  byBus: FuelExpenseBus[];
  flaggedCount: number;
  flaggedSpend: number;
  topFlags: { flag: string; label: string; count: number }[];
}
const r2 = (v: number) => Math.round(v * 100) / 100;
const monthEnd = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};
export async function fuelExpenses(session: Session, opts: { month?: string; campusId?: string }, nowMs = Date.now()): Promise<BillResult<FuelExpenses>> {
  const ctx = await readScope(session, opts.campusId);
  if (!ctx) return fail(403, "Forbidden.");
  const today = istDay(nowMs);
  const month = opts.month ?? today.slice(0, 7);
  const start = `${month}-01`;
  const end = monthEnd(month);
  const [buses, campuses] = await Promise.all([scopedFuelBuses(ctx.scope, opts.campusId), campusesOf(ctx.scope, opts.campusId)]);
  const busIds = buses.map((b) => b.id);
  const [rows, days] = await Promise.all([queryBills(buses, { from: start, to: end }), loadFuelDays(busIds, start, end).catch(() => [])]);
  const flagCount = new Map<string, number>();
  const byBus: FuelExpenseBus[] = buses.map((b) => {
    const mine = rows.filter((r) => Number(r.bus_id) === b.id);
    if (mine.length) {
      let spendP = 0, litres = 0, km = 0, kmForKmpl = 0, litresForKmpl = 0, flagged = 0, flaggedP = 0;
      for (const r of mine) {
        const amount = Number(r.amount_paise);
        spendP += amount;
        litres += Number(r.litres);
        const k = n(r.km_since_last);
        const kmpl = n(r.kmpl_since_last);
        if (k != null && k >= 0) {
          km += k;
          if (kmpl != null && kmpl > 0) {
            kmForKmpl += k;
            litresForKmpl += k / kmpl;
          }
        }
        const flags: string[] = (Array.isArray(r.flags) ? r.flags : []).filter(isFuelBillFlag);
        if (flags.length) {
          flagged++;
          flaggedP += amount;
          for (const f of flags) flagCount.set(f, (flagCount.get(f) ?? 0) + 1);
        }
      }
      return {
        busId: b.id,
        busNumber: b.busNumber,
        costSource: "BILLS" as const,
        bills: mine.length,
        spend: spendP / 100,
        litres: r2(litres),
        km: r2(km),
        costPerKm: km > 0 ? r2(spendP / 100 / km) : null,
        kmpl: litresForKmpl > 0 ? r2(kmForKmpl / litresForKmpl) : null,
        flaggedCount: flagged,
        flaggedSpend: flaggedP / 100,
      };
    }
    const d = days.filter((x) => x.busId === b.id);
    const cost = d.some((x) => x.costPaise != null) ? d.reduce((s, x) => s + (x.costPaise ?? 0), 0) : null;
    const km = d.some((x) => x.km != null) ? d.reduce((s, x) => s + (x.km ?? 0), 0) : null;
    const litres = d.some((x) => x.litresUsed != null) ? d.reduce((s, x) => s + (x.litresUsed ?? 0), 0) : null;
    return {
      busId: b.id,
      busNumber: b.busNumber,
      costSource: cost != null ? ("ESTIMATE" as const) : null,
      bills: 0,
      spend: cost != null ? cost / 100 : null,
      litres: litres != null ? r2(litres) : null,
      km: km != null ? r2(km) : null,
      costPerKm: cost != null && km ? r2(cost / 100 / km) : null,
      kmpl: litres && km ? r2(km / litres) : null,
      flaggedCount: 0,
      flaggedSpend: 0,
    };
  });
  const billed = byBus.filter((b) => b.costSource === "BILLS");
  const estimated = byBus.filter((b) => b.costSource === "ESTIMATE");
  const spend = r2(billed.reduce((s, b) => s + (b.spend ?? 0), 0));
  const km = r2(billed.reduce((s, b) => s + (b.km ?? 0), 0));
  const estimatedSpend = estimated.length ? r2(estimated.reduce((s, b) => s + (b.spend ?? 0), 0)) : null;
  const budgets = campuses.map((c) => c.budgetPaise).filter((p): p is number => p != null);
  let forecast: number | null = null;
  const total = spend + (estimatedSpend ?? 0);
  if (month < today.slice(0, 7)) forecast = r2(total);
  else if (month === today.slice(0, 7)) {
    const elapsed = Number(today.slice(8, 10));
    const daysInMonth = Number(end.slice(8, 10));
    forecast = elapsed > 0 ? r2((total / elapsed) * daysInMonth) : null;
  }
  byBus.sort((a, b) => (b.costPerKm ?? -1) - (a.costPerKm ?? -1) || (b.spend ?? -1) - (a.spend ?? -1));
  return {
    ok: true,
    data: {
      month,
      canEdit: ctx.access === "write",
      campuses: campuses.map((c) => ({ id: c.id, name: c.name, budget: c.budgetPaise != null ? c.budgetPaise / 100 : null })),
      spend,
      estimatedSpend,
      litres: r2(billed.reduce((s, b) => s + (b.litres ?? 0), 0)),
      km,
      costPerKm: km > 0 ? r2(spend / km) : null,
      budget: budgets.length ? budgets.reduce((s, p) => s + p, 0) / 100 : null,
      forecast,
      byBus,
      flaggedCount: billed.reduce((s, b) => s + b.flaggedCount, 0),
      flaggedSpend: r2(billed.reduce((s, b) => s + b.flaggedSpend, 0)),
      topFlags: Array.from(flagCount.entries())
        .map(([flag, count]) => ({ flag, label: flagLabel(flag), count }))
        .sort((a, b) => b.count - a.count),
    },
  };
}
