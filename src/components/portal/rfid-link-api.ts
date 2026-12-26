/**
 * Client calls for the student "Link RFID card" flow (docs/DEVICE_SETUP_SPLIT.md, "Student self-link API").
 * The student comes from the session; nothing here sends an id. Each call returns a typed result and never throws.
 */
export type RfidClaimState = "waiting" | "linked" | "expired" | "failed";
export type RfidClaimReason = "CARD_TAKEN" | "ALREADY_HAS_CARD";

export interface RfidLinkClaim {
  state: RfidClaimState;
  expiresAt: string;
  reason?: RfidClaimReason;
}

/** GET result. `ok: false` covers network errors, non-2xx (including 403) and bad bodies: the card hides. */
export type RfidLinkStatus =
  | { ok: false }
  | { ok: true; eligible: false }
  | { ok: true; eligible: true; busNumber: string; claim: RfidLinkClaim | null };

export type RfidLinkStartError = "BUS_BUSY" | "RATE_LIMITED" | "NOT_ELIGIBLE" | "ERROR";

export type RfidLinkStart = { ok: true; busNumber: string; expiresAt: string } | { ok: false; code: RfidLinkStartError };

const URL = "/api/students/rfid-link";
const CLAIM_STATES: readonly RfidClaimState[] = ["waiting", "linked", "expired", "failed"];
const REASONS: readonly RfidClaimReason[] = ["CARD_TAKEN", "ALREADY_HAS_CARD"];

async function readJson(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const asBusNumber = (v: unknown): string | null =>
  typeof v === "string" && v.trim() ? v.trim() : typeof v === "number" && Number.isFinite(v) ? String(v) : null;

function parseClaim(v: unknown): RfidLinkClaim | null {
  if (!isObj(v)) return null;
  const state = v.state as RfidClaimState;
  if (!CLAIM_STATES.includes(state) || typeof v.expiresAt !== "string") return null;
  const reason = REASONS.includes(v.reason as RfidClaimReason) ? (v.reason as RfidClaimReason) : undefined;
  return { state, expiresAt: v.expiresAt, ...(reason ? { reason } : {}) };
}

export async function getRfidLinkStatus(signal?: AbortSignal): Promise<RfidLinkStatus> {
  try {
    const res = await fetch(URL, { cache: "no-store", signal });
    if (!res.ok) return { ok: false };
    const body = await readJson(res);
    if (!isObj(body)) return { ok: false };
    if (body.eligible !== true) return { ok: true, eligible: false };
    const busNumber = asBusNumber(body.busNumber);
    if (!busNumber) return { ok: false };
    return { ok: true, eligible: true, busNumber, claim: parseClaim(body.claim) };
  } catch {
    return { ok: false };
  }
}

export async function startRfidLink(): Promise<RfidLinkStart> {
  try {
    const res = await fetch(URL, { method: "POST", cache: "no-store" });
    const body = await readJson(res);
    const code = isObj(body) ? body.code : undefined;
    if (res.status === 409 || code === "BUS_BUSY") return { ok: false, code: "BUS_BUSY" };
    if (res.status === 429 || code === "RATE_LIMITED") return { ok: false, code: "RATE_LIMITED" };
    if (res.status === 403 || code === "NOT_ELIGIBLE") return { ok: false, code: "NOT_ELIGIBLE" };
    if (!res.ok || !isObj(body) || body.ok !== true || typeof body.expiresAt !== "string") return { ok: false, code: "ERROR" };
    const busNumber = asBusNumber(body.busNumber);
    if (!busNumber) return { ok: false, code: "ERROR" };
    return { ok: true, busNumber, expiresAt: body.expiresAt };
  } catch {
    return { ok: false, code: "ERROR" };
  }
}

/** Cancels the student's open claim. Returns false if the server did not confirm. */
export async function cancelRfidLink(): Promise<boolean> {
  try {
    const res = await fetch(URL, { method: "DELETE", cache: "no-store" });
    return res.ok;
  } catch {
    return false;
  }
}
