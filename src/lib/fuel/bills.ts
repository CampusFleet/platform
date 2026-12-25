/**
 * Fuel bills (pure, client-safe): location match, mileage, price per litre, fraud flags and the screen words of
 * docs/FUEL_BILLS.md. The server side (capture, list, review, CSV, pumps, expenses) is bills-server.ts.
 */
import { rupees } from "./cost";

// ── Rules (docs/FUEL_BILLS.md) ───────────────────────────────────────────────
export const BILL_RULES = Object.freeze({
  /** Phone ↔ bus distance that counts as "next to the bus". */
  nearBusM: 300,
  /** Phone accuracy worse than this is refused. */
  maxAccuracyM: 150,
  /** Bus fix older than this = bus GPS offline (same as busPositionNow users). */
  busFixMaxAgeSec: 120,
  /** Client capture time this far from the server time is refused. */
  staleMs: 2 * 60_000,
  /** A sensor REFUEL of the same bus within this window is the bill's event. */
  sensorLinkMs: 45 * 60_000,
  /** A recorder odometer reading this recent is used instead of a typed value. */
  odometerFreshMs: 10 * 60_000,
  /** One bill per user per this many seconds. */
  rateLimitSec: 20,
  maxPhotoBytes: 2 * 1024 * 1024,
  defaultPumpRadiusM: 150,
  /** Sensor vs bill: differ by more than both of these. */
  mismatchLitres: 5,
  mismatchShare: 0.05,
  overTankShare: 0.02,
  priceAboveListShare: 0.03,
  /** km since the previous bill below this share of (tank × expected km/L). */
  tooSoonShare: 0.3,
  /** km/L more than this share below the bus's expected km/L. */
  lowKmplShare: 0.15,
  /** Off-duty hours in IST: from 22:00 to 05:00. */
  offDutyFromHour: 22,
  offDutyToHour: 5,
});

export const FUEL_BILL_FLAGS = [
  "BILL_SENSOR_MISMATCH",
  "OVER_TANK",
  "AWAY_FROM_PUMP",
  "BUS_GPS_OFFLINE",
  "PRICE_ABOVE_LIST",
  "TOO_SOON",
  "OFF_DUTY_HOURS",
  "DUPLICATE_PHOTO",
  "ODOMETER_BACKWARDS",
  "LOW_TANK_KMPL",
] as const;
export type FuelBillFlag = (typeof FUEL_BILL_FLAGS)[number];
/** Warning chip words (docs/FUEL_BILLS.md "Screen copy"). */
export const FUEL_BILL_FLAG_LABELS: Record<FuelBillFlag, string> = {
  BILL_SENSOR_MISMATCH: "Bill and sensor differ",
  OVER_TANK: "More than the tank holds",
  AWAY_FROM_PUMP: "Away from approved pumps",
  BUS_GPS_OFFLINE: "Bus GPS was offline",
  PRICE_ABOVE_LIST: "Price above the list",
  TOO_SOON: "Refuelled too soon",
  OFF_DUTY_HOURS: "Late-night refuel",
  DUPLICATE_PHOTO: "Photo used before",
  ODOMETER_BACKWARDS: "Odometer went back",
  LOW_TANK_KMPL: "Low km/L since last refuel",
};
/** Flags that notify the campus's transport admins (type FUEL_BILL_FLAG). */
export const NOTIFY_FLAGS: readonly FuelBillFlag[] = ["BILL_SENSOR_MISMATCH", "OVER_TANK", "AWAY_FROM_PUMP", "DUPLICATE_PHOTO", "ODOMETER_BACKWARDS"];
export const flagLabel = (f: string): string => FUEL_BILL_FLAG_LABELS[f as FuelBillFlag] ?? f;
export const isFuelBillFlag = (f: unknown): f is FuelBillFlag => typeof f === "string" && (FUEL_BILL_FLAGS as readonly string[]).includes(f);

// ── Refusals ─────────────────────────────────────────────────────────────────
export type BillErrorCode = "NOT_YOUR_BUS" | "STALE_PHOTO" | "FAR_FROM_BUS" | "LOW_ACCURACY" | "MOCK_LOCATION" | "LOCATION_NEEDED" | "BAD_IMAGE" | "WAIT" | "ODOMETER_NEEDED";
export const BILL_ERROR_STATUS: Record<BillErrorCode, number> = {
  NOT_YOUR_BUS: 403,
  STALE_PHOTO: 422,
  FAR_FROM_BUS: 422,
  LOW_ACCURACY: 422,
  MOCK_LOCATION: 403,
  LOCATION_NEEDED: 400,
  BAD_IMAGE: 400,
  WAIT: 429,
  ODOMETER_NEEDED: 400,
};
export const busLabel = (busNumber: number | string | null | undefined) => (busNumber == null || busNumber === "" ? "the bus" : `Bus ${busNumber}`);
/** "450 m" / "1.2 km". */
export function distanceText(m: number): string {
  if (!Number.isFinite(m)) return "";
  return m < 1000 ? `${Math.round(m)} m` : `${(Math.round(m / 100) / 10).toFixed(1)} km`;
}
export function billErrorMessage(code: BillErrorCode, ctx: { busNumber?: number | string | null; distanceM?: number | null } = {}): string {
  switch (code) {
    case "NOT_YOUR_BUS":
      return `You can add a fuel bill only for a bus you work on today.`;
    case "STALE_PHOTO":
      return "This photo is too old. Take a new photo of the fuel bill.";
    case "FAR_FROM_BUS":
      return `You're ${distanceText(Number(ctx.distanceM ?? 0))} from ${busLabel(ctx.busNumber)}. Take the bill photo next to the bus.`;
    case "LOW_ACCURACY":
      return "Your location is not accurate enough. Step outside or turn on precise location, then try again.";
    case "MOCK_LOCATION":
      return "Turn off any fake location app, then try again.";
    case "LOCATION_NEEDED":
      return "Allow location so we can check you are next to the bus.";
    case "BAD_IMAGE":
      return "The bill photo must be a JPEG up to 2 MB. Take the photo again.";
    case "WAIT":
      return "Wait a few seconds before saving another bill.";
    case "ODOMETER_NEEDED":
      return "Enter the odometer (km). The bus recorder has no reading right now.";
  }
}

// ── Geometry ─────────────────────────────────────────────────────────────────
export interface Point {
  latitude: number;
  longitude: number;
}
export function distanceMeters(a: Point, b: Point): number {
  const R = 6_371_000;
  const rad = Math.PI / 180;
  const dLat = (b.latitude - a.latitude) * rad;
  const dLng = (b.longitude - a.longitude) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
const validPoint = (p: Partial<Point> | null | undefined): p is Point =>
  Boolean(p) && Number.isFinite(p!.latitude) && Number.isFinite(p!.longitude) && Math.abs(p!.latitude!) <= 90 && Math.abs(p!.longitude!) <= 180 && !(p!.latitude === 0 && p!.longitude === 0);

export interface PumpPoint extends Point {
  id: string;
  name: string;
  radiusM: number;
}
export type LocationDecision =
  | { ok: false; code: "LOCATION_NEEDED" | "MOCK_LOCATION" | "LOW_ACCURACY" | "FAR_FROM_BUS"; distanceM?: number }
  | {
      ok: true;
      /** null = bus GPS offline (allowed, flagged). */
      nearBus: boolean | null;
      distanceToBusM: number | null;
      pump: { id: string; name: string; distanceM: number } | null;
      flags: ("BUS_GPS_OFFLINE" | "AWAY_FROM_PUMP")[];
    };
/**
 * Where the bill photo was taken vs the bus and the approved pumps. Order: no location → mock → accuracy → bus
 * distance (only when the bus fix is live) → nearest pump whose circle holds the phone.
 */
export function locationDecision(p: {
  phone: Partial<Point> | null | undefined;
  accuracyM: number | null | undefined;
  mocked?: boolean | null;
  bus: { latitude: number; longitude: number; ageSec: number | null } | null;
  pumps: PumpPoint[];
}): LocationDecision {
  if (!validPoint(p.phone)) return { ok: false, code: "LOCATION_NEEDED" };
  if (p.mocked) return { ok: false, code: "MOCK_LOCATION" };
  const acc = Number(p.accuracyM);
  if (p.accuracyM == null || !Number.isFinite(acc) || acc < 0 || acc > BILL_RULES.maxAccuracyM) return { ok: false, code: "LOW_ACCURACY" };
  const flags: ("BUS_GPS_OFFLINE" | "AWAY_FROM_PUMP")[] = [];
  const bus = p.bus;
  const live = bus && validPoint(bus) && bus.ageSec != null && bus.ageSec <= BILL_RULES.busFixMaxAgeSec && bus.ageSec >= -60;
  let nearBus: boolean | null = null;
  let distanceToBusM: number | null = null;
  if (live) {
    distanceToBusM = Math.round(distanceMeters(p.phone, bus!));
    if (distanceToBusM > BILL_RULES.nearBusM) return { ok: false, code: "FAR_FROM_BUS", distanceM: distanceToBusM };
    nearBus = true;
  } else flags.push("BUS_GPS_OFFLINE");
  let pump: { id: string; name: string; distanceM: number } | null = null;
  for (const x of p.pumps) {
    if (!validPoint(x)) continue;
    const d = Math.round(distanceMeters(p.phone, x));
    if (d <= (x.radiusM > 0 ? x.radiusM : BILL_RULES.defaultPumpRadiusM) && (!pump || d < pump.distanceM)) pump = { id: x.id, name: x.name, distanceM: d };
  }
  if (!pump) flags.push("AWAY_FROM_PUMP");
  return { ok: true, nearBus, distanceToBusM, pump, flags };
}

// ── Money and mileage ────────────────────────────────────────────────────────
/** Paise per litre (rounded), null when litres is not > 0. */
export function pricePaisePerL(amountPaise: number, litres: number): number | null {
  return litres > 0 && amountPaise > 0 ? Math.round(amountPaise / litres) : null;
}
export interface PreviousBill {
  odometerKm: number | null;
  litres: number;
}
/**
 * km since the previous bill (odometer delta) and km/L = that ÷ the previous bill's litres (tank-to-tank estimate,
 * docs/FUEL_BILLS.md). Unknown or backwards odometer → nulls.
 */
export function mileage(prev: PreviousBill | null, odometerKm: number | null): { kmSinceLast: number | null; kmplSinceLast: number | null } {
  if (!prev || prev.odometerKm == null || odometerKm == null || !Number.isFinite(odometerKm)) return { kmSinceLast: null, kmplSinceLast: null };
  const km = Math.round((odometerKm - prev.odometerKm) * 10) / 10;
  if (km < 0) return { kmSinceLast: null, kmplSinceLast: null };
  return { kmSinceLast: km, kmplSinceLast: prev.litres > 0 ? Math.round((km / prev.litres) * 100) / 100 : null };
}
/** IST hour (0–23) of a time. */
export const istHour = (ms: number) => new Date(ms + 5.5 * 3600_000).getUTCHours();

export interface BillFlagInput {
  litres: number;
  pricePaisePerL: number | null;
  /** Campus list price for the bill's IST day (paise/L), null = not set. */
  listPricePaisePerL: number | null;
  tankCapacityL: number | null;
  expectedKmpl: number | null;
  /** Server capture time. */
  capturedAtMs: number;
  odometerKm: number | null;
  prevOdometerKm: number | null;
  kmSinceLast: number | null;
  kmplSinceLast: number | null;
  /** Litres of the linked sensor REFUEL, null when no sensor event is linked. */
  sensorLitres: number | null;
  duplicatePhoto: boolean;
  /** From locationDecision (BUS_GPS_OFFLINE, AWAY_FROM_PUMP). */
  locationFlags?: readonly string[];
}
/** Every rule of the spec table; flags never block saving. Order follows FUEL_BILL_FLAGS. */
export function billFlags(i: BillFlagInput): FuelBillFlag[] {
  const out = new Set<FuelBillFlag>();
  const R = BILL_RULES;
  if (i.sensorLitres != null) {
    const diff = Math.abs(i.sensorLitres - i.litres);
    if (diff > R.mismatchLitres && diff > i.litres * R.mismatchShare) out.add("BILL_SENSOR_MISMATCH");
  }
  if (i.tankCapacityL != null && i.tankCapacityL > 0 && i.litres > i.tankCapacityL * (1 + R.overTankShare)) out.add("OVER_TANK");
  for (const f of i.locationFlags ?? []) if (f === "AWAY_FROM_PUMP" || f === "BUS_GPS_OFFLINE") out.add(f);
  if (i.pricePaisePerL != null && i.listPricePaisePerL != null && i.listPricePaisePerL > 0 && i.pricePaisePerL > i.listPricePaisePerL * (1 + R.priceAboveListShare)) out.add("PRICE_ABOVE_LIST");
  if (i.kmSinceLast != null && i.tankCapacityL != null && i.expectedKmpl != null && i.tankCapacityL > 0 && i.expectedKmpl > 0 && i.kmSinceLast < R.tooSoonShare * i.tankCapacityL * i.expectedKmpl) out.add("TOO_SOON");
  const h = istHour(i.capturedAtMs);
  if (h >= R.offDutyFromHour || h < R.offDutyToHour) out.add("OFF_DUTY_HOURS");
  if (i.duplicatePhoto) out.add("DUPLICATE_PHOTO");
  if (i.odometerKm != null && i.prevOdometerKm != null && i.odometerKm < i.prevOdometerKm) out.add("ODOMETER_BACKWARDS");
  if (i.kmplSinceLast != null && i.expectedKmpl != null && i.expectedKmpl > 0 && i.kmplSinceLast < i.expectedKmpl * (1 - R.lowKmplShare)) out.add("LOW_TANK_KMPL");
  return FUEL_BILL_FLAGS.filter((f) => out.has(f));
}

// ── Screen words ─────────────────────────────────────────────────────────────
/** "Next to Bus 37 · Indian Oil, Haldwani Road" (pump name, else the place name). */
export function locationLine(p: { busNumber: number | string | null; nearBus: boolean | null; distanceToBusM?: number | null; pumpName?: string | null; placeName?: string | null }): string {
  const where = p.nearBus === true ? `Next to ${busLabel(p.busNumber)}` : p.nearBus === false && p.distanceToBusM != null ? `${distanceText(p.distanceToBusM)} from ${busLabel(p.busNumber)}` : `${busLabel(p.busNumber)} GPS offline`;
  const place = [p.pumpName, p.placeName].filter(Boolean).join(", ");
  return place ? `${where} · ${place}` : where;
}
const litresText = (l: number) => `${Number.isInteger(l) ? l : Math.round(l * 10) / 10} L`;
/** "Bill saved · ₹9,120 for 96 L (₹95.00/L)". */
export function billSavedText(amountPaise: number, litres: number, pricePerLPaise: number): string {
  return `Bill saved · ${rupees(amountPaise)} for ${litresText(litres)} (${rupees(pricePerLPaise, { decimals: true })}/L)`;
}

// ── List rows and CSV ────────────────────────────────────────────────────────
/** One row of GET /api/transport-admin/fuel/bills (money in rupees, as in the API contract). */
export interface FuelBillItem {
  id: string;
  busId: number;
  busNumber: number | null;
  at: string;
  placeName: string | null;
  pumpName: string | null;
  latitude: number;
  longitude: number;
  accuracyM: number | null;
  nearBus: boolean | null;
  distanceToBusM: number | null;
  litres: number;
  amountRupees: number;
  pricePerL: number;
  odometerKm: number | null;
  odometerSource: "RECORDER" | "TYPED" | null;
  kmSinceLast: number | null;
  kmplSinceLast: number | null;
  flags: string[];
  capturedBy: { name: string | null; role: string };
  source: "app" | "web";
  reviewed: boolean;
  reviewedAt: string | null;
  reviewedByName: string | null;
  note: string | null;
  /** Litres of the linked sensor refuel; null when the bill made its own refuel (no sensor). */
  sensorLitres: number | null;
}
export const FUEL_BILLS_CSV_HEADER = [
  "Date (IST)",
  "Bus",
  "Place",
  "Pump",
  "Latitude",
  "Longitude",
  "Litres",
  "Amount (₹)",
  "₹/L",
  "Odometer (km)",
  "Odometer from",
  "Km since last",
  "km/L",
  "Sensor litres",
  "Flags",
  "Captured by",
  "Role",
  "Reviewed",
  "Note",
] as const;
const istStamp = (iso: string) => new Date(Date.parse(iso) + 5.5 * 3600_000).toISOString().slice(0, 16).replace("T", " ");
/** Quote a CSV cell; text that a spreadsheet would run as a formula gets a leading apostrophe. */
export function csvCell(v: unknown): string {
  if (v == null) return "";
  let s = String(v);
  if (typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export function fuelBillsCsv(items: FuelBillItem[]): string {
  const lines = [FUEL_BILLS_CSV_HEADER.map(csvCell).join(",")];
  for (const b of items) {
    lines.push(
      [
        istStamp(b.at),
        b.busNumber != null ? `Bus ${b.busNumber}` : "",
        b.placeName,
        b.pumpName,
        b.latitude.toFixed(6),
        b.longitude.toFixed(6),
        b.litres,
        b.amountRupees.toFixed(2),
        b.pricePerL.toFixed(2),
        b.odometerKm,
        b.odometerSource === "RECORDER" ? "Recorder" : b.odometerSource === "TYPED" ? "Typed" : "",
        b.kmSinceLast,
        b.kmplSinceLast,
        b.sensorLitres,
        b.flags.map(flagLabel).join("; "),
        b.capturedBy.name,
        b.capturedBy.role,
        b.reviewed ? "Yes" : "No",
        b.note,
      ]
        .map(csvCell)
        .join(",")
    );
  }
  return lines.join("\r\n") + "\r\n";
}
