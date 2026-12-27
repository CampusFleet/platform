/**
 * Student check-in wording and a tiny scanned-text classifier (pure, client-safe: no server imports).
 * Strings are the exact screen copy of docs/BOARDING_LAYERS.md "Screen copy". The server fills bus numbers and
 * distances in; the web scanner uses `classifyScan` to answer retired codes without a request.
 */
export type CheckInErrorCode =
  | "NO_RIDE"
  | "BUS_GPS_OFFLINE"
  | "TOO_FAR"
  | "LOW_ACCURACY"
  | "MOCK_LOCATION"
  | "LOCATION_NEEDED"
  | "WAIT"
  | "SUSPENDED"
  | "METHOD_DISABLED"
  | "WRONG_BUS"
  | "WRONG_CAMPUS"
  | "EXPIRED"
  | "INVALID_CODE"
  | "RETIRED_CODE"
  | "ESP32_OFF"
  | "REPLAY"
  | "DOOR_TOO_FAR"
  | "FAILED";

/** "37" → "Bus 37"; "Bus 37" stays. */
export function busName(busNumber: string | number | null | undefined): string {
  const n = String(busNumber ?? "").trim();
  if (!n) return "your bus";
  return /^bus\b/i.test(n) ? n : `Bus ${n}`;
}

export interface CheckInMessageContext {
  /** The student's own bus. */
  busNumber?: string | number | null;
  /** The bus the scanned QR belongs to (WRONG_BUS). */
  qrBusNumber?: string | number | null;
  distanceM?: number | null;
}

/** The message shown for an error code (spec text, with bus numbers and distance filled in). */
export function checkInMessage(code: CheckInErrorCode, ctx: CheckInMessageContext = {}): string {
  const own = busName(ctx.busNumber);
  switch (code) {
    case "NO_RIDE":
      return "No bus booked for you right now.";
    case "BUS_GPS_OFFLINE":
      return `${own}'s GPS is not live right now. Scan the conductor's QR instead.`;
    case "TOO_FAR":
      return `You're ${Math.round(Number(ctx.distanceM ?? 0))} m from ${own}. Go to your bus and try again.`;
    case "LOW_ACCURACY":
      return "Your location is not accurate enough. Step outside or turn on precise location, then try again.";
    case "MOCK_LOCATION":
      return "Turn off any fake location app, then try again.";
    case "LOCATION_NEEDED":
      return "Allow location so we can check you are at your bus.";
    case "WAIT":
      return "Wait a few seconds before trying again.";
    case "SUSPENDED":
      return "Your transport access is suspended. Contact the transport office.";
    case "METHOD_DISABLED":
      return "GPS check-in is switched off on your campus.";
    case "WRONG_BUS":
      return `This QR is for ${busName(ctx.qrBusNumber)}. You're booked on ${own}.`;
    case "WRONG_CAMPUS":
      return "This QR is for another campus.";
    case "EXPIRED":
      return "This code has changed. Scan the live screen again.";
    case "INVALID_CODE":
      return "This is not a CampusFleet check-in QR.";
    case "RETIRED_CODE":
      return "Door posters and seat stickers are retired. Scan the conductor's live QR.";
    case "ESP32_OFF":
      return "The bus door screen is switched off on your campus. Scan the conductor's QR.";
    case "REPLAY":
      return "You already used this code. Wait for the next one.";
    case "DOOR_TOO_FAR":
      return `You are not at ${own}. Scan the door screen when you are at the bus.`;
    default:
      return "Could not check you in. Try again or ask your conductor.";
  }
}

/** Success headline: "You're on Bus 37 · Seat 14", or the no-seat / already-on variants. */
export function boardedHeadline(p: { busNumber: string | number | null | undefined; seatNumber?: string | null; alreadyBoarded?: boolean }): string {
  const bus = busName(p.busNumber);
  if (p.alreadyBoarded) return p.seatNumber ? `You're already on ${bus} · Seat ${p.seatNumber}` : `You're already on ${bus}.`;
  return p.seatNumber ? `You're on ${bus} · Seat ${p.seatNumber}` : `You're on ${bus}. Your seat will show here soon.`;
}

/** Bus pass line: "Bus 37 · Seat 14" / "Bus 37 · Seat not given yet". */
export function passBusLine(busNumber: string | number, seatNumber: string | null | undefined): string {
  return `${busName(busNumber)} · ${seatNumber ? `Seat ${seatNumber}` : "Seat not given yet"}`;
}

export const PASS_STAFF_CHECK_LINE = "Staff check: same colour and clock as other students' cards right now.";

/**
 * What a scanned string is, the same rules as the server's parseScannedCode: a rolling `cf://b/` or `cf://c/`
 * code, a retired static code (door poster, seat sticker, bare bus number, any JSON payload, a URL with a bus
 * or seat), or not ours.
 */
export function classifyScan(raw: string): "rolling" | "retired" | "invalid" {
  const s = String(raw ?? "").trim();
  if (!s) return "invalid";
  if (/^\d{1,6}$/.test(s) || /^bus[\s-]?\d{1,6}$/i.test(s)) return "retired";
  if (s.startsWith("{")) {
    try {
      const j = JSON.parse(s);
      return j && typeof j === "object" ? "retired" : "invalid";
    } catch {
      return "invalid";
    }
  }
  if (/^cf:\/\/[bc]\/[A-Za-z0-9_-]{1,64}\?(.*&)?t=\d{1,12}(&.*)?$/i.test(s) && /[?&]k=[0-9A-Fa-f]{16}(&|$)/.test(s)) return "rolling";
  if (/^https?:\/\//i.test(s)) {
    try {
      const u = new URL(s);
      if (u.searchParams.has("busId") || u.searchParams.has("seat") || u.searchParams.has("seatId")) return "retired";
    } catch {
      /* not a URL */
    }
  }
  return "invalid";
}
