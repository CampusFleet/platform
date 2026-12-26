/**
 * Fuel services behind /api/transport-admin/fuel/* (server-only). Every function takes the session and limits
 * data to the caller's campuses (getCampusScope); writes are for transport admins only (access.ts) and are audited.
 */
import { supabaseAdmin } from "@/lib/supabaseClient";
import { writeAudit, actorFromSession } from "@/lib/audit/log";
import { getCampusScope, scopeAllows, type CampusScope } from "@/lib/security/campus-scope";
import { isSafeId } from "@/lib/security/safe-id";
import { del, get, put } from "@vercel/blob";
import { fuelAccess, fuelBillViewAccess, type FuelAccess } from "./access";
import { istDay, priceOn, refuelCost, type FuelPrice } from "./cost";
import { forecastRemainingPaise, median, NO_RUN, NO_ZONE, splitCostByRoute, splitRouteCostByZone, type DayRun } from "./daily";
import { toPaise, type FuelBusInput, type FuelEventPatch, type FuelEventsQuery, type FuelPriceInput } from "./schemas";

const db = supabaseAdmin as any;
type Session = { userId: string; role: string; fullName?: string | null; email?: string | null };
export type FuelResult<T> = { ok: true; data: T } | { ok: false; status: number; error: string };
const fail = (status: number, error: string) => ({ ok: false as const, status, error });

// ── Paging (PostgREST returns at most 1000 rows per request) ───────────────────
export async function selectAll<T>(build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: any }>, page = 1000, max = 50_000): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; from < max; from += page) {
    const { data, error } = await build(from, from + page - 1);
    if (error) throw new Error(error.message || String(error));
    out.push(...(data || []));
    if (!data || data.length < page) break;
  }
  return out;
}

// ── Scope ─────────────────────────────────────────────────────────────────────
export interface FuelBus {
  id: number;
  busNumber: number;
  registrationNo: string;
  campusId: string | null;
  fuelType: string | null;
  tankCapacityL: number | null;
  expectedKmpl: number | null;
}
const n = (v: unknown): number | null => (v == null || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
function mapBus(b: any): FuelBus {
  return {
    id: Number(b.id),
    busNumber: Number(b.bus_number),
    registrationNo: String(b.registration_no || ""),
    campusId: b.campus_id ?? null,
    fuelType: b.fuel_type ?? null,
    tankCapacityL: n(b.tank_capacity_l),
    expectedKmpl: n(b.expected_kmpl),
  };
}
/** Buses of the caller's campuses (optionally one campus). */
export async function scopedFuelBuses(scope: CampusScope, campusId?: string | null): Promise<FuelBus[]> {
  let q = db.from("buses").select("id, bus_number, registration_no, campus_id, fuel_type, tank_capacity_l, expected_kmpl").order("bus_number");
  if (campusId) q = q.eq("campus_id", campusId);
  else if (!scope.all) {
    const ids = scope.campusIds.filter(isSafeId);
    if (!ids.length) return [];
    q = q.in("campus_id", ids);
  }
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return ((data || []) as any[]).map(mapBus);
}
async function scopedCampuses(scope: CampusScope): Promise<{ id: string; name: string }[]> {
  let q = db.from("campuses").select("id, name").order("name");
  if (!scope.all) {
    const ids = scope.campusIds.filter(isSafeId);
    if (!ids.length) return [];
    q = q.in("id", ids);
  }
  const { data } = await q;
  return ((data || []) as any[]).map((c) => ({ id: String(c.id), name: String(c.name || c.id) }));
}
async function readContext(session: Session, campusId?: string | null, access: FuelAccess = fuelAccess(session.role)) {
  if (!access) return null;
  const scope = await getCampusScope(session);
  if (campusId && !scopeAllows(scope, campusId)) return null;
  return { access, scope };
}

// ── Prices ────────────────────────────────────────────────────────────────────
export interface FuelPriceRow extends FuelPrice {
  id: string;
  setByName: string | null;
  createdAt: string;
}
function mapPrice(r: any): FuelPriceRow {
  return {
    id: String(r.id),
    campusId: String(r.campus_id),
    fuelType: String(r.fuel_type),
    pricePaisePerL: Number(r.price_paise_per_l),
    effectiveFrom: String(r.effective_from).slice(0, 10),
    setByName: r.setter?.full_name ?? null,
    createdAt: r.created_at,
  };
}
export async function loadPrices(campusIds: string[] | null): Promise<FuelPriceRow[]> {
  let q = db.from("fuel_prices").select("id, campus_id, fuel_type, price_paise_per_l, effective_from, created_at, setter:users!fuel_prices_set_by_fkey(full_name)").order("effective_from", { ascending: false });
  if (campusIds) {
    if (!campusIds.length) return [];
    q = q.in("campus_id", campusIds);
  }
  let { data, error } = await q;
  if (error) {
    // Without the users join (e.g. FK name differs): prices are still shown.
    ({ data, error } = await (campusIds ? db.from("fuel_prices").select("*").in("campus_id", campusIds) : db.from("fuel_prices").select("*")).order("effective_from", { ascending: false }));
    if (error) throw new Error(error.message);
  }
  return ((data || []) as any[]).map(mapPrice);
}

export async function listFuelPrices(session: Session): Promise<FuelResult<{ canEdit: boolean; campuses: { id: string; name: string }[]; prices: FuelPriceRow[]; today: string }>> {
  const ctx = await readContext(session);
  if (!ctx) return fail(403, "Forbidden.");
  const campuses = await scopedCampuses(ctx.scope);
  const prices = await loadPrices(ctx.scope.all ? null : campuses.map((c) => c.id));
  return { ok: true, data: { canEdit: ctx.access === "write", campuses, prices, today: istDay(Date.now()) } };
}

export async function setFuelPrice(session: Session, input: FuelPriceInput): Promise<FuelResult<FuelPriceRow>> {
  if (fuelAccess(session.role) !== "write") return fail(403, "Only the transport admin sets fuel prices.");
  const scope = await getCampusScope(session);
  if (!scopeAllows(scope, input.campusId)) return fail(403, "This campus is not yours.");
  const paise = toPaise(input.pricePerLitreRupees);
  const { data: old } = await db.from("fuel_prices").select("price_paise_per_l").eq("campus_id", input.campusId).eq("fuel_type", input.fuelType).eq("effective_from", input.effectiveFrom).maybeSingle();
  const { data, error } = await db
    .from("fuel_prices")
    .upsert(
      { campus_id: input.campusId, fuel_type: input.fuelType, price_paise_per_l: paise, effective_from: input.effectiveFrom, set_by: session.userId, created_at: new Date().toISOString() },
      { onConflict: "campus_id,fuel_type,effective_from" }
    )
    .select("*")
    .single();
  if (error) return fail(500, error.message);
  await writeAudit(actorFromSession(session), {
    action: "FUEL_PRICE_SET",
    entity: "FuelPrice",
    entityId: data.id,
    oldValue: old ? { price_paise_per_l: old.price_paise_per_l } : null,
    newValue: { campus_id: input.campusId, fuel_type: input.fuelType, price_paise_per_l: paise, effective_from: input.effectiveFrom },
  });
  return { ok: true, data: mapPrice(data) };
}

// ── Events ────────────────────────────────────────────────────────────────────
export interface FuelEventRow {
  id: string;
  busId: number;
  busNumber: number | null;
  at: string;
  kind: "REFUEL" | "DROP";
  litres: number | null;
  fuelBefore: number | null;
  fuelAfter: number | null;
  latitude: number | null;
  longitude: number | null;
  /** BILL = known only from a fuel bill (docs/FUEL_BILLS.md). */
  source: "ALARM" | "LEVEL" | "BILL";
  billPaise: number | null;
  /** Bill, else litres × price; null = "Price not set" (refuels only). */
  costPaise: number | null;
  costSource: "BILL" | "PRICE" | null;
  hasReceipt: boolean;
  note: string | null;
  reviewedAt: string | null;
  reviewedByName: string | null;
}
function mapEvent(r: any, bus: FuelBus | undefined, prices: FuelPrice[]): FuelEventRow {
  const billPaise = n(r.bill_paise);
  const litres = n(r.litres);
  const cost = r.kind === "REFUEL" ? refuelCost({ at: r.at, litres, billPaise, campusId: bus?.campusId ?? null, fuelType: bus?.fuelType ?? null }, prices) : null;
  return {
    id: String(r.id),
    busId: Number(r.bus_id),
    busNumber: bus?.busNumber ?? null,
    at: r.at,
    kind: r.kind,
    litres,
    fuelBefore: n(r.fuel_before),
    fuelAfter: n(r.fuel_after),
    latitude: n(r.latitude),
    longitude: n(r.longitude),
    source: r.source,
    billPaise,
    costPaise: cost,
    costSource: cost == null ? null : billPaise != null ? "BILL" : "PRICE",
    hasReceipt: Boolean(r.bill_receipt_url),
    note: r.note ?? null,
    reviewedAt: r.reviewed_at ?? null,
    reviewedByName: r.reviewer?.full_name ?? null,
  };
}
const EVENT_SELECT = "id, bus_id, at, kind, litres, fuel_before, fuel_after, latitude, longitude, source, bill_paise, bill_receipt_url, note, reviewed_at, reviewed_by, reviewer:users!fuel_events_reviewed_by_fkey(full_name)";

export async function listFuelEvents(session: Session, q: FuelEventsQuery): Promise<FuelResult<{ canEdit: boolean; events: FuelEventRow[] }>> {
  return listEvents(session, q, fuelAccess(session.role));
}
/** Sensor DROP events only, read only, for the bill viewers (transport manager of the campus too). */
export async function listFuelDrops(session: Session, q: Omit<FuelEventsQuery, "kind">): Promise<FuelResult<{ canEdit: false; events: FuelEventRow[] }>> {
  const r = await listEvents(session, { ...q, kind: "DROP" }, fuelBillViewAccess(session.role));
  return r.ok ? { ok: true, data: { canEdit: false, events: r.data.events } } : r;
}
async function listEvents(session: Session, q: FuelEventsQuery, access: FuelAccess): Promise<FuelResult<{ canEdit: boolean; events: FuelEventRow[] }>> {
  const ctx = await readContext(session, null, access);
  if (!ctx) return fail(403, "Forbidden.");
  const buses = await scopedFuelBuses(ctx.scope);
  const byId = new Map(buses.map((b) => [b.id, b]));
  if (q.busId && !byId.has(q.busId)) return fail(404, "Bus not found.");
  const busIds = q.busId ? [q.busId] : buses.map((b) => b.id);
  if (!busIds.length) return { ok: true, data: { canEdit: ctx.access === "write", events: [] } };
  let query = db.from("fuel_events").select(EVENT_SELECT).in("bus_id", busIds).order("at", { ascending: false }).limit(q.limit);
  if (q.from) query = query.gte("at", `${q.from}T00:00:00+05:30`);
  if (q.to) query = query.lt("at", new Date(Date.parse(`${q.to}T00:00:00+05:30`) + 86_400_000).toISOString());
  if (q.kind) query = query.eq("kind", q.kind);
  if (q.unreviewed) query = query.is("reviewed_at", null);
  const { data, error } = await query;
  if (error) return fail(500, error.message);
  const prices = await loadPrices(Array.from(new Set(buses.map((b) => b.campusId).filter((c): c is string => Boolean(c)))));
  return { ok: true, data: { canEdit: ctx.access === "write", events: ((data || []) as any[]).map((r) => mapEvent(r, byId.get(Number(r.bus_id)), prices)) } };
}

/** The event when it is on one of the caller's campuses (404 otherwise, so other campuses' ids are not confirmed). */
async function eventInScope(session: Session, id: string): Promise<{ row: any; bus: FuelBus } | null> {
  const { data: row } = await db.from("fuel_events").select("*").eq("id", id).maybeSingle();
  if (!row) return null;
  const { data: b } = await db.from("buses").select("id, bus_number, registration_no, campus_id, fuel_type, tank_capacity_l, expected_kmpl").eq("id", row.bus_id).maybeSingle();
  if (!b) return null;
  const scope = await getCampusScope(session);
  if (!scopeAllows(scope, b.campus_id)) return null;
  return { row, bus: mapBus(b) };
}

export async function updateFuelEvent(session: Session, id: string, patch: FuelEventPatch): Promise<FuelResult<FuelEventRow>> {
  if (fuelAccess(session.role) !== "write") return fail(403, "Only the transport admin changes fuel events.");
  const found = await eventInScope(session, id);
  if (!found) return fail(404, "Fuel event not found.");
  const update: Record<string, unknown> = {};
  if (patch.billRupees !== undefined) update.bill_paise = patch.billRupees == null ? null : toPaise(patch.billRupees);
  if (patch.note !== undefined) update.note = patch.note ? patch.note : null;
  if (patch.reviewed !== undefined) Object.assign(update, patch.reviewed ? { reviewed_at: new Date().toISOString(), reviewed_by: session.userId } : { reviewed_at: null, reviewed_by: null });
  const { data, error } = await db.from("fuel_events").update(update).eq("id", id).select(EVENT_SELECT).single();
  if (error) return fail(500, error.message);
  const old = found.row;
  await writeAudit(actorFromSession(session), {
    action: "FUEL_EVENT_UPDATED",
    entity: "FuelEvent",
    entityId: id,
    oldValue: { bill_paise: old.bill_paise ?? null, note: old.note ?? null, reviewed_at: old.reviewed_at ?? null },
    newValue: update,
  });
  const prices = found.bus.campusId ? await loadPrices([found.bus.campusId]) : [];
  return { ok: true, data: mapEvent(data, found.bus, prices) };
}

// ── Receipts (private Blob, EVIDENCE store; never a public link) ──────────────
const MAX_RECEIPT_BYTES = 2 * 1024 * 1024;
function evidenceToken(): string {
  const token = process.env.EVIDENCE_READ_WRITE_TOKEN;
  if (!token) throw new Error("EVIDENCE_READ_WRITE_TOKEN is not configured (private Blob store)");
  return token;
}
export function decodeReceipt(b64: string): Buffer | null {
  const buf = Buffer.from(b64.replace(/^data:image\/jpe?g;base64,/, ""), "base64");
  if (buf.length < 4 || buf.length > MAX_RECEIPT_BYTES) return null;
  return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff ? buf : null;
}
export async function saveFuelReceipt(session: Session, id: string, image: string): Promise<FuelResult<{ hasReceipt: true }>> {
  if (fuelAccess(session.role) !== "write") return fail(403, "Only the transport admin adds receipts.");
  const found = await eventInScope(session, id);
  if (!found) return fail(404, "Fuel event not found.");
  const buf = decodeReceipt(image);
  if (!buf) return fail(400, "The receipt must be a JPEG photo up to 2 MB.");
  const res = await put(`fuel-receipts/${found.bus.id}/${id}.jpg`, buf, { access: "private", contentType: "image/jpeg", addRandomSuffix: true, token: evidenceToken() });
  const { error } = await db.from("fuel_events").update({ bill_receipt_url: res.pathname }).eq("id", id);
  if (error) {
    await del([res.pathname], { token: evidenceToken() }).catch(() => {});
    return fail(500, error.message);
  }
  const previous: string | null = found.row.bill_receipt_url ?? null;
  if (previous && previous !== res.pathname) await del([previous], { token: evidenceToken() }).catch((e) => console.warn("[fuel] old receipt delete failed:", (e as Error)?.message));
  await writeAudit(actorFromSession(session), { action: "FUEL_RECEIPT_SAVED", entity: "FuelEvent", entityId: id, oldValue: { had_receipt: Boolean(previous) }, newValue: { has_receipt: true } });
  return { ok: true, data: { hasReceipt: true } };
}
/** The receipt bytes for an authorised viewer (streamed by the route with no-store; no blob URL leaves the server). */
export async function readFuelReceipt(session: Session, id: string): Promise<FuelResult<Buffer>> {
  if (!fuelAccess(session.role)) return fail(403, "Forbidden.");
  const found = await eventInScope(session, id);
  if (!found || !found.row.bill_receipt_url) return fail(404, "No receipt for this event.");
  const res = await get(found.row.bill_receipt_url, { access: "private", useCache: false, token: evidenceToken() });
  if (!res || res.statusCode !== 200 || !res.stream) return fail(404, "No receipt for this event.");
  return { ok: true, data: Buffer.from(await new Response(res.stream).arrayBuffer()) };
}

// ── Bus fuel settings ─────────────────────────────────────────────────────────
export async function updateFuelBus(session: Session, busId: number, input: FuelBusInput): Promise<FuelResult<FuelBus>> {
  if (fuelAccess(session.role) !== "write") return fail(403, "Only the transport admin changes bus fuel settings.");
  const { data: b } = await db.from("buses").select("id, bus_number, registration_no, campus_id, fuel_type, tank_capacity_l, expected_kmpl").eq("id", busId).maybeSingle();
  const scope = await getCampusScope(session);
  if (!b || !scopeAllows(scope, b.campus_id)) return fail(404, "Bus not found.");
  const update: Record<string, unknown> = {};
  if (input.fuelType !== undefined) update.fuel_type = input.fuelType;
  if (input.tankCapacityL !== undefined) update.tank_capacity_l = input.tankCapacityL;
  if (input.expectedKmpl !== undefined) update.expected_kmpl = input.expectedKmpl;
  const { data, error } = await db.from("buses").update(update).eq("id", busId).select("id, bus_number, registration_no, campus_id, fuel_type, tank_capacity_l, expected_kmpl").single();
  if (error) return fail(500, error.message);
  await writeAudit(actorFromSession(session), {
    action: "FUEL_BUS_SETTINGS",
    entity: "Bus",
    entityId: busId,
    oldValue: { fuel_type: b.fuel_type ?? null, tank_capacity_l: b.tank_capacity_l ?? null, expected_kmpl: b.expected_kmpl ?? null },
    newValue: update,
  });
  return { ok: true, data: mapBus(data) };
}

// ── Latest level (bus pages) ──────────────────────────────────────────────────
export interface LatestFuel {
  at: string;
  fuelL: number | null;
  odometerKm: number | null;
  engineOn: boolean | null;
}
/** Latest stored reading of a bus; null when the recorder never sent fuel, odometer or ignition. */
export async function latestFuelReading(busId: number): Promise<LatestFuel | null> {
  const { data, error } = await db.from("bus_fuel_readings").select("at, fuel_l, odometer_km, engine_on").eq("bus_id", busId).order("at", { ascending: false }).limit(1).maybeSingle();
  if (error || !data) return null;
  return { at: data.at, fuelL: n(data.fuel_l), odometerKm: n(data.odometer_km), engineOn: typeof data.engine_on === "boolean" ? data.engine_on : null };
}
/** Latest reading with a fuel level (null = "No fuel sensor fitted"). */
async function latestLevel(busId: number): Promise<{ at: string; fuelL: number } | null> {
  const { data } = await db.from("bus_fuel_readings").select("at, fuel_l").eq("bus_id", busId).not("fuel_l", "is", null).order("at", { ascending: false }).limit(1).maybeSingle();
  return data ? { at: data.at, fuelL: Number(data.fuel_l) } : null;
}

// ── Month summary ─────────────────────────────────────────────────────────────
export interface FuelDayRow {
  busId: number;
  day: string;
  km: number | null;
  kmSource: "ODOMETER" | "PLANNED" | null;
  litresUsed: number | null;
  refuelLitres: number;
  dropLitres: number;
  kmpl: number | null;
  costPaise: number | null;
  anomaly: boolean;
  anomalyReason: string | null;
}
const mapDay = (r: any): FuelDayRow => ({
  busId: Number(r.bus_id),
  day: String(r.day).slice(0, 10),
  km: n(r.km),
  kmSource: r.km_source ?? null,
  litresUsed: n(r.litres_used),
  refuelLitres: n(r.refuel_litres) ?? 0,
  dropLitres: n(r.drop_litres) ?? 0,
  kmpl: n(r.kmpl),
  costPaise: n(r.cost_paise),
  anomaly: Boolean(r.anomaly),
  anomalyReason: r.anomaly_reason ?? null,
});
export async function loadFuelDays(busIds: number[], from: string, to: string): Promise<FuelDayRow[]> {
  if (!busIds.length) return [];
  const rows = await selectAll<any>((a, b) => db.from("bus_fuel_days").select("*").in("bus_id", busIds).gte("day", from).lte("day", to).order("day").order("bus_id").range(a, b));
  return rows.map(mapDay);
}

export interface FuelBusSummary extends FuelBus {
  sensor: boolean;
  level: { at: string; fuelL: number } | null;
  odometerKm: number | null;
  readingAt: string | null;
  km: number | null;
  kmEstimated: boolean;
  litres: number | null;
  kmpl: number | null;
  costPaise: number | null;
  daysWithoutPrice: number;
  anomalyDays: number;
  lastAnomaly: string | null;
  trend: { day: string; kmpl: number | null; anomaly: boolean }[];
}
export interface FuelSummary {
  month: string;
  today: string;
  canEdit: boolean;
  campuses: { id: string; name: string }[];
  overview: {
    costPaise: number | null;
    daysWithoutPrice: number;
    refuelSpendPaise: number | null;
    refuelsWithoutPrice: number;
    forecastPaise: number | null;
    /** Why there is no forecast (or why it is partial). */
    forecastNote: string | null;
    avgKmpl: number | null;
    km: number | null;
    kmEstimated: boolean;
    litres: number | null;
    anomalyCount: number;
    unreviewedEvents: number;
    rides: number | null;
    costPerRidePaise: number | null;
  };
  buses: FuelBusSummary[];
  byRoute: { routeId: string | null; name: string; costPaise: number }[];
  byZone: { zoneId: string | null; name: string; costPaise: number }[];
  prices: FuelPriceRow[];
}

const addDays = (day: string, d: number) => new Date(Date.parse(`${day}T00:00:00Z`) + d * 86_400_000).toISOString().slice(0, 10);
const monthEnd = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};
const sum = (xs: (number | null)[]) => xs.reduce<number>((s, x) => s + (x ?? 0), 0);

export async function fuelSummary(session: Session, opts: { month?: string; campusId?: string }): Promise<FuelResult<FuelSummary>> {
  const ctx = await readContext(session, opts.campusId);
  if (!ctx) return fail(403, "Forbidden.");
  const today = istDay(Date.now());
  const month = opts.month ?? today.slice(0, 7);
  const start = `${month}-01`;
  const end = monthEnd(month);
  const campuses = await scopedCampuses(ctx.scope);
  const buses = await scopedFuelBuses(ctx.scope, opts.campusId);
  const busIds = buses.map((b) => b.id);
  const campusIds = Array.from(new Set(buses.map((b) => b.campusId).filter((c): c is string => Boolean(c))));
  const last30From = addDays(today, -30);
  const loadFrom = start < last30From ? start : last30From;
  const [days, prices, levels, latest, events, unreviewed] = await Promise.all([
    loadFuelDays(busIds, loadFrom, end > today ? end : today),
    loadPrices(ctx.scope.all && !opts.campusId ? null : campusIds),
    Promise.all(busIds.map((id) => latestLevel(id).catch(() => null))),
    Promise.all(busIds.map((id) => latestFuelReading(id).catch(() => null))),
    busIds.length
      ? selectAll<any>((a, b) => db.from("fuel_events").select("bus_id, at, kind, litres, bill_paise").in("bus_id", busIds).eq("kind", "REFUEL").gte("at", `${start}T00:00:00+05:30`).lt("at", `${addDays(end, 1)}T00:00:00+05:30`).range(a, b))
      : Promise.resolve([]),
    busIds.length ? db.from("fuel_events").select("id", { count: "exact", head: true }).in("bus_id", busIds).is("reviewed_at", null) : Promise.resolve({ count: 0 }),
  ]);
  const inMonth = days.filter((d) => d.day >= start && d.day <= end);
  const last30 = days.filter((d) => d.day >= last30From && d.day < today);
  const byBus = new Map<number, FuelDayRow[]>();
  for (const d of inMonth) (byBus.get(d.busId) ?? byBus.set(d.busId, []).get(d.busId)!).push(d);

  // Per bus.
  const busRows: FuelBusSummary[] = buses.map((b, i) => {
    const rows = byBus.get(b.id) ?? [];
    const withBoth = rows.filter((r) => r.km != null && r.litresUsed != null && r.litresUsed > 0);
    const km = rows.some((r) => r.km != null) ? Math.round(sum(rows.map((r) => r.km)) * 10) / 10 : null;
    const litres = rows.some((r) => r.litresUsed != null) ? Math.round(sum(rows.map((r) => r.litresUsed)) * 10) / 10 : null;
    const kmB = sum(withBoth.map((r) => r.km));
    const lB = sum(withBoth.map((r) => r.litresUsed));
    const anomalies = rows.filter((r) => r.anomaly);
    const trend = last30.filter((d) => d.busId === b.id).map((d) => ({ day: d.day, kmpl: d.kmpl, anomaly: d.anomaly }));
    return {
      ...b,
      sensor: levels[i] != null,
      level: levels[i],
      odometerKm: latest[i]?.odometerKm ?? null,
      readingAt: latest[i]?.at ?? null,
      km,
      kmEstimated: rows.some((r) => r.kmSource === "PLANNED"),
      litres,
      kmpl: lB > 0 ? Math.round((kmB / lB) * 100) / 100 : null,
      costPaise: rows.some((r) => r.costPaise != null) ? sum(rows.map((r) => r.costPaise)) : null,
      daysWithoutPrice: rows.filter((r) => r.litresUsed != null && r.litresUsed > 0 && r.costPaise == null).length,
      anomalyDays: anomalies.length,
      lastAnomaly: anomalies.length ? anomalies[anomalies.length - 1].anomalyReason : null,
      trend,
    };
  });

  // Overview.
  const withBoth = inMonth.filter((r) => r.km != null && r.litresUsed != null && r.litresUsed > 0);
  const lAll = sum(withBoth.map((r) => r.litresUsed));
  const busById = new Map(buses.map((b) => [b.id, b]));
  const refuelCosts = (events as any[]).map((e) => {
    const bus = busById.get(Number(e.bus_id));
    return refuelCost({ at: e.at, litres: n(e.litres), billPaise: n(e.bill_paise), campusId: bus?.campusId ?? null, fuelType: bus?.fuelType ?? null }, prices);
  });
  const costPaise = inMonth.some((r) => r.costPaise != null) ? sum(inMonth.map((r) => r.costPaise)) : null;

  // Forecast: per bus, avg daily km of the last 30 days × remaining days ÷ median km/L × today's price.
  let forecastNote: string | null = null;
  let forecastPaise: number | null = null;
  if (month === today.slice(0, 7)) {
    const remainingDays = Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000) + 1;
    const fleetMedian = median(last30.map((d) => d.kmpl).filter((k): k is number => k != null));
    let rest = 0;
    let missingPrice = 0;
    let missingKmpl = 0;
    for (const b of buses) {
      const mine = last30.filter((d) => d.busId === b.id);
      const kmTotal = sum(mine.map((d) => d.km));
      if (kmTotal <= 0) continue;
      const kmpl = median(mine.map((d) => d.kmpl).filter((k): k is number => k != null)) ?? b.expectedKmpl ?? fleetMedian;
      const price = priceOn(prices, b.campusId, b.fuelType, today)?.pricePaisePerL ?? null;
      const f = forecastRemainingPaise({ avgDailyKm: kmTotal / 30, remainingDays, medianKmpl: kmpl, pricePaisePerL: price });
      if (f == null) {
        if (price == null) missingPrice++;
        else missingKmpl++;
        continue;
      }
      rest += f;
    }
    const counted = buses.length - missingPrice - missingKmpl;
    if (counted <= 0 && (missingPrice || missingKmpl)) forecastNote = missingPrice ? "Price not set" : "Not enough km/L data yet";
    else if (rest === 0 && last30.every((d) => !d.km)) forecastNote = "Not enough data yet";
    else {
      forecastPaise = (costPaise ?? 0) + rest;
      if (missingPrice) forecastNote = `Leaves out ${missingPrice} bus${missingPrice === 1 ? "" : "es"} with no price set`;
      else if (missingKmpl) forecastNote = `Leaves out ${missingKmpl} bus${missingKmpl === 1 ? "" : "es"} with no km/L yet`;
    }
  } else if (month > today.slice(0, 7)) forecastNote = "This month has not started";

  // Split by route and zone (each bus-day's cost by the km of its runs that day).
  const split = await costSplit(inMonth, busIds, start, end).catch((e) => {
    console.warn("[fuel] cost split failed:", (e as Error)?.message);
    return { byRoute: [], byZone: [] };
  });

  // Fuel cost per student ride (boarded rides of the month on these buses).
  let rides: number | null = null;
  if (busIds.length) {
    const r = await db.from("bus_reservations").select("id", { count: "exact", head: true }).in("bus_id", busIds).gte("reservation_date", start).lte("reservation_date", end).not("boarded_at", "is", null);
    rides = r.error ? null : r.count ?? null;
  }

  return {
    ok: true,
    data: {
      month,
      today,
      canEdit: ctx.access === "write",
      campuses,
      overview: {
        costPaise,
        daysWithoutPrice: busRows.reduce((s, b) => s + b.daysWithoutPrice, 0),
        refuelSpendPaise: refuelCosts.some((c) => c != null) ? sum(refuelCosts) : null,
        refuelsWithoutPrice: refuelCosts.filter((c) => c == null).length,
        forecastPaise,
        forecastNote,
        avgKmpl: lAll > 0 ? Math.round((sum(withBoth.map((r) => r.km)) / lAll) * 100) / 100 : null,
        km: inMonth.some((r) => r.km != null) ? Math.round(sum(inMonth.map((r) => r.km)) * 10) / 10 : null,
        kmEstimated: inMonth.some((r) => r.kmSource === "PLANNED"),
        litres: inMonth.some((r) => r.litresUsed != null) ? Math.round(sum(inMonth.map((r) => r.litresUsed)) * 10) / 10 : null,
        anomalyCount: inMonth.filter((r) => r.anomaly).length,
        unreviewedEvents: (unreviewed as any).count ?? 0,
        rides,
        costPerRidePaise: rides && costPaise != null && rides > 0 ? Math.round(costPaise / rides) : null,
      },
      buses: busRows,
      byRoute: split.byRoute,
      byZone: split.byZone,
      prices,
    },
  };
}

/** Day runs (bus, IST day, route, route km) of non-cancelled trips. */
export async function loadDayRuns(busIds: number[], from: string, to: string): Promise<DayRun[]> {
  if (!busIds.length) return [];
  const trips = await selectAll<any>((a, b) =>
    db.from("trips").select("bus_id, trip_date, route_id, status").in("bus_id", busIds).gte("trip_date", from).lte("trip_date", to).neq("status", "CANCELLED").range(a, b)
  );
  const routeIds = Array.from(new Set(trips.map((t) => t.route_id).filter(Boolean)));
  const km = new Map<string, number | null>();
  if (routeIds.length) {
    const { data } = await db.from("routes").select("id, total_distance_km").in("id", routeIds);
    for (const r of (data || []) as any[]) km.set(String(r.id), n(r.total_distance_km));
  }
  return trips.map((t) => ({ busId: Number(t.bus_id), day: String(t.trip_date).slice(0, 10), routeId: t.route_id ?? null, km: t.route_id ? km.get(String(t.route_id)) ?? null : null }));
}

async function costSplit(days: FuelDayRow[], busIds: number[], from: string, to: string) {
  const runs = await loadDayRuns(busIds, from, to);
  const routeCosts = splitCostByRoute(days.map((d) => ({ busId: d.busId, day: d.day, costPaise: d.costPaise })), runs);
  const routeIds = Array.from(routeCosts.keys()).filter((k) => k !== NO_RUN);
  const names = new Map<string, string>();
  const stopZones = new Map<string, (string | null)[]>();
  if (routeIds.length) {
    const [{ data: routes }, { data: rs }] = await Promise.all([
      db.from("routes").select("id, name").in("id", routeIds),
      db.from("route_stops").select("route_id, stop:stops(zone_id)").in("route_id", routeIds),
    ]);
    for (const r of (routes || []) as any[]) names.set(String(r.id), r.name || "Route");
    for (const x of (rs || []) as any[]) (stopZones.get(String(x.route_id)) ?? stopZones.set(String(x.route_id), []).get(String(x.route_id))!).push(x.stop?.zone_id ?? null);
  }
  const zoneCosts = splitRouteCostByZone(routeCosts, stopZones);
  const zoneIds = Array.from(zoneCosts.keys()).filter((k) => k !== NO_ZONE);
  const zoneNames = new Map<string, string>();
  if (zoneIds.length) {
    const { data } = await db.from("transit_zones").select("id, name, code").in("id", zoneIds);
    for (const z of (data || []) as any[]) zoneNames.set(String(z.id), z.name || z.code || "Zone");
  }
  const byRoute = Array.from(routeCosts.entries())
    .map(([id, paise]) => ({ routeId: id === NO_RUN ? null : id, name: id === NO_RUN ? "Not on a run" : names.get(id) ?? "Route", costPaise: paise }))
    .sort((a, b) => b.costPaise - a.costPaise);
  const byZone = Array.from(zoneCosts.entries())
    .map(([id, paise]) => ({ zoneId: id === NO_ZONE ? null : id, name: id === NO_ZONE ? "Stops without a zone" : zoneNames.get(id) ?? "Zone", costPaise: paise }))
    .sort((a, b) => b.costPaise - a.costPaise);
  return { byRoute, byZone };
}

// ── Measured fuel basis for the route optimizer ───────────────────────────────
/** Median km/L of the last 30 days and the median current price (₹/L) for these buses; nulls when unknown. */
export async function loadFuelBasis(busIds: number[]): Promise<{ medianKmpl: number | null; pricePerLiter: number | null }> {
  if (!busIds.length) return { medianKmpl: null, pricePerLiter: null };
  const today = istDay(Date.now());
  const days = await loadFuelDays(busIds, addDays(today, -30), addDays(today, -1));
  const { data: rows } = await db.from("buses").select("id, campus_id, fuel_type").in("id", busIds);
  const buses = (rows || []) as any[];
  const campusIds = Array.from(new Set(buses.map((b) => b.campus_id).filter(Boolean))) as string[];
  const prices = campusIds.length ? await loadPrices(campusIds) : [];
  const now = buses.map((b) => priceOn(prices, b.campus_id, b.fuel_type, today)?.pricePaisePerL).filter((p): p is number => p != null);
  const price = median(now);
  return { medianKmpl: median(days.map((d) => d.kmpl).filter((k): k is number => k != null)), pricePerLiter: price != null ? price / 100 : null };
}
