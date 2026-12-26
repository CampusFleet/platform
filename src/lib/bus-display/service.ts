import { db } from "@/lib/supabaseClient";
import { cacheDel, redis } from "@/lib/redis";
import { writeAudit, actorFromSession } from "@/lib/audit/log";
import { getCampusFleet } from "@/lib/security/campus-scope";
import type { Database } from "@/lib/database.types";
import { fromBase64Url, toBase64Url } from "./shared/bytes";
import { parseDisplayCode } from "./shared/protocol";
import type { BusDisplayInfo, BusDisplayRow, CheckRequest, CheckResponse, ConfirmResponse, ProvisionRequest, ProvisionResponse } from "./shared/api-types";
import { busKeyHex, displayToken, proofMatches, sealSetupEnvelope, setupProof } from "./keys";
import { MAX_CHECK_OFFSET_MS, offsetFromBlock, offsetFromDevice } from "./clock";
import { activeCacheKey } from "./verify";
import { forgetInstalled } from "@/lib/devices/installed";
import crypto from "crypto";

/**
 * Door display setup for transport engineers (routes under /api/engineer/bus-displays). Data: bus_displays
 * (migration 20270131). Every function checks the caller's campus scope; a bus outside it is "not found".
 */

type DisplayRow = Database["public"]["Tables"]["bus_displays"]["Row"];
type Session = { userId: string; role: string; fullName?: string; email?: string };

export const PENDING_MAX_AGE_MS = 15 * 60_000;
const SETUPS_PER_HOUR = 30;

export type ServiceFailure = { ok: false; status: number; code: string; error: string };
const fail = (status: number, code: string, error: string): ServiceFailure => ({ ok: false, status, code, error });

const DISPLAY_COLUMNS =
  "id, bus_id, status, key_version, device_mac, firmware_version, chip, clock_offset_ms, clock_anchor_offset_ms, clock_anchor_at, created_by, created_at, activated_at, last_checked_at, last_scan_at" as const;

type ListedRow = Pick<
  DisplayRow,
  | "id"
  | "bus_id"
  | "status"
  | "key_version"
  | "device_mac"
  | "firmware_version"
  | "chip"
  | "clock_offset_ms"
  | "clock_anchor_offset_ms"
  | "clock_anchor_at"
  | "created_by"
  | "created_at"
  | "activated_at"
  | "last_checked_at"
  | "last_scan_at"
>;

export function toDisplayInfo(row: ListedRow, names: Map<string, string>): BusDisplayInfo {
  return {
    id: row.id,
    status: row.status === "ACTIVE" ? "ACTIVE" : "PENDING",
    keyVersion: row.key_version,
    deviceId: row.device_mac,
    firmwareVersion: row.firmware_version,
    setUpAt: row.activated_at,
    setUpBy: row.created_by ? names.get(row.created_by) ?? null : null,
    lastCheckedAt: row.last_checked_at,
    lastScanAt: row.last_scan_at,
    clockOffsetMs: row.clock_offset_ms,
  };
}

async function namesOf(ids: (string | null)[]): Promise<Map<string, string>> {
  const unique = Array.from(new Set(ids.filter((x): x is string => Boolean(x))));
  if (unique.length === 0) return new Map();
  const { data } = await db.from("users").select("id, full_name, email").in("id", unique);
  return new Map((data || []).map((u) => [u.id, u.full_name || u.email || "Engineer"]));
}

const isLivePending = (row: { status: string; created_at: string }, nowMs: number) => row.status === "PENDING" && nowMs - Date.parse(row.created_at) < PENDING_MAX_AGE_MS;

async function busInScope(session: Session, busId: number) {
  const fleet = await getCampusFleet(session);
  if (!fleet.busOk(busId)) return null;
  const { data } = await db.from("buses").select("id, bus_number, registration_no").eq("id", busId).maybeSingle();
  return data;
}

/**
 * Buses of the engineer's campuses with their display (active, else a setup started in the last 15 minutes).
 * `tableReady` is false when bus_displays cannot be read (migration not applied yet): buses are listed without displays.
 */
export async function listBusDisplays(session: Session, nowMs = Date.now()): Promise<{ rows: BusDisplayRow[]; tableReady: boolean }> {
  const fleet = await getCampusFleet(session);
  const { data: buses, error } = await db.from("buses").select("id, bus_number, registration_no").order("bus_number", { ascending: true });
  if (error) throw new Error(error.message);
  const mine = (buses || []).filter((b) => fleet.busOk(b.id));
  if (mine.length === 0) return { rows: [], tableReady: true };
  const { data: rows, error: e2 } = await db
    .from("bus_displays")
    .select(DISPLAY_COLUMNS)
    .in(
      "bus_id",
      mine.map((b) => b.id)
    )
    .in("status", ["ACTIVE", "PENDING"])
    .order("created_at", { ascending: false });
  if (e2) console.error("[bus-display] bus_displays not readable:", e2.message);
  const names = await namesOf((rows || []).map((r) => r.created_by));
  const byBus = new Map<number, ListedRow>();
  for (const r of rows || []) {
    const current = byBus.get(r.bus_id);
    if (r.status === "ACTIVE") byBus.set(r.bus_id, r);
    else if (!current && isLivePending(r, nowMs)) byBus.set(r.bus_id, r);
  }
  const list = mine.map((b) => {
    const row = byBus.get(b.id);
    return { busId: b.id, busNumber: b.bus_number, registrationNo: b.registration_no || null, display: row ? toDisplayInfo(row, names) : null };
  });
  return { rows: list, tableReady: !e2 };
}

async function underRateLimit(userId: string): Promise<boolean> {
  if (!redis) return process.env.NODE_ENV !== "production";
  try {
    const key = `bus-display:setup-rl:${userId}:${Math.floor(Date.now() / 3_600_000)}`;
    const n = await redis.incr(key);
    if (n === 1) await redis.expire(key, 3700);
    return n <= SETUPS_PER_HOUR;
  } catch {
    return true;
  }
}

/** Step 1 of a setup: new key version for the bus, sealed to the connected board. */
export async function beginDisplaySetup(session: Session, input: ProvisionRequest): Promise<({ ok: true } & ProvisionResponse) | ServiceFailure> {
  const bus = await busInScope(session, input.busId);
  if (!bus) return fail(404, "BUS_NOT_FOUND", "Bus not found.");
  const publicKey = fromBase64Url(input.device.publicKey);
  const nonce = fromBase64Url(input.device.nonce);
  if (!publicKey || publicKey.length !== 32 || !nonce || nonce.length !== 16) return fail(400, "BAD_DEVICE", "The board's key or nonce is not valid.");
  if (input.device.chip !== "ESP32") return fail(400, "WRONG_CHIP", "The door display firmware needs an ESP32 board.");
  if (!(await underRateLimit(session.userId))) return fail(429, "TOO_MANY", "Too many setups this hour. Try again later.");

  const { data, error } = await db.rpc("begin_bus_display_setup", {
    p_bus_id: bus.id,
    p_device_mac: input.device.mac.toUpperCase(),
    p_device_public_key: toBase64Url(publicKey),
    p_chip: input.device.chip,
    p_firmware_version: input.device.firmwareVersion,
    p_actor: session.userId,
  });
  const started = Array.isArray(data) ? data[0] : null;
  if (error || !started) {
    console.error("[bus-display] begin setup failed:", error?.message);
    return fail(500, "SETUP_FAILED", "Could not start the setup.");
  }
  const serverTimeMs = Date.now();
  const envelope = sealSetupEnvelope({
    provisionId: started.display_id,
    devicePublicKey: publicKey,
    deviceNonce: nonce,
    busId: bus.id,
    keyVersion: started.key_version,
    busNumber: String(bus.bus_number),
    serverTimeMs,
  });
  return { ok: true, success: true, provisionId: started.display_id, envelope: toBase64Url(envelope), busNumber: bus.bus_number, keyVersion: started.key_version, serverTimeMs };
}

/** Step 2: the board proved it stored the key. The display becomes active; the bus's old display stops working. */
export async function confirmDisplaySetup(session: Session, displayId: string, input: { proof: string; deviceTimeMs: number }): Promise<({ ok: true } & ConfirmResponse) | ServiceFailure> {
  const { data: row } = await db.from("bus_displays").select(DISPLAY_COLUMNS).eq("id", displayId).maybeSingle();
  if (!row || row.created_by !== session.userId) return fail(404, "NOT_FOUND", "Setup not found.");
  const bus = await busInScope(session, row.bus_id);
  if (!bus) return fail(404, "NOT_FOUND", "Setup not found.");
  if (!isLivePending(row, Date.now())) return fail(410, "EXPIRED", "This setup expired. Start it again.");

  const expected = setupProof(busKeyHex(row.bus_id, row.key_version), row.id, row.bus_id, row.key_version);
  if (!proofMatches(expected, input.proof)) {
    await writeAudit(actorFromSession(session), { action: "BUS_DISPLAY_SETUP_REJECTED", entity: "BusDisplay", entityId: row.id, newValue: { busId: row.bus_id, keyVersion: row.key_version } });
    return fail(400, "BAD_PROOF", "The board's answer did not match. Start the setup again.");
  }
  const { data, error } = await db.rpc("activate_bus_display", { p_display_id: row.id, p_actor: session.userId });
  const activated = Array.isArray(data) ? data[0] : null;
  if (error || !activated) return fail(409, "NOT_PENDING", "This setup was already finished or replaced.");
  await cacheDel(activeCacheKey(row.bus_id));
  await writeAudit(actorFromSession(session), {
    action: "BUS_DISPLAY_SET_UP",
    entity: "BusDisplay",
    entityId: row.id,
    newValue: { busId: row.bus_id, busNumber: bus.bus_number, keyVersion: row.key_version, device: row.device_mac, firmware: row.firmware_version, replaced: activated.replaced_display_id ?? null },
  });
  await forgetInstalled(row.bus_id);
  const nowIso = new Date().toISOString();
  const names = await namesOf([row.created_by]);
  return {
    ok: true,
    success: true,
    busNumber: bus.bus_number,
    replacedOldDisplay: Boolean(activated.replaced_display_id),
    display: toDisplayInfo({ ...row, status: "ACTIVE", activated_at: nowIso, clock_offset_ms: 0 }, names),
  };
}

/** Remove a display (lost, broken, moved): its key stops working at once. */
export async function removeDisplay(session: Session, displayId: string): Promise<{ ok: true } | ServiceFailure> {
  const { data: row } = await db.from("bus_displays").select("id, bus_id, status, key_version, device_mac").eq("id", displayId).maybeSingle();
  if (!row || row.status === "REVOKED") return fail(404, "NOT_FOUND", "Display not found.");
  const bus = await busInScope(session, row.bus_id);
  if (!bus) return fail(404, "NOT_FOUND", "Display not found.");
  const { error } = await db
    .from("bus_displays")
    .update({ status: "REVOKED", revoked_at: new Date().toISOString(), revoked_by: session.userId, revoke_reason: "REMOVED" })
    .eq("id", row.id)
    .neq("status", "REVOKED");
  if (error) return fail(500, "FAILED", "Could not remove the display.");
  await cacheDel(activeCacheKey(row.bus_id));
  await writeAudit(actorFromSession(session), { action: "BUS_DISPLAY_REMOVED", entity: "BusDisplay", entityId: row.id, newValue: { busId: row.bus_id, busNumber: bus.bus_number, keyVersion: row.key_version, device: row.device_mac } });
  await forgetInstalled(row.bus_id);
  return { ok: true };
}

const sameToken = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Engineer check of a display's code (camera scan or over USB). Measures the clock offset; no attendance. */
export async function checkDisplayCode(session: Session, input: CheckRequest, nowMs = Date.now()): Promise<CheckResponse> {
  const code = parseDisplayCode(input.code);
  if (!code) return { success: false, code: "INVALID_CODE", message: "This is not a door display code." };
  const busId = Number(code.busId);
  const bus = await busInScope(session, busId);
  if (!bus) return { success: false, code: "NO_DISPLAY", message: "This display is not set up for a bus of your campus." };
  const { data: row } = await db.from("bus_displays").select(DISPLAY_COLUMNS).eq("bus_id", busId).eq("status", "ACTIVE").maybeSingle();
  if (!row) return { success: false, code: "NO_DISPLAY", busNumber: bus.bus_number, message: `Bus ${bus.bus_number} has no door display set up.` };
  if (!sameToken(displayToken(busKeyHex(busId, row.key_version), busId, code.block), code.token)) {
    return { success: false, code: "WRONG_KEY", busNumber: bus.bus_number, message: `This screen does not have Bus ${bus.bus_number}'s current key. Set it up again.` };
  }
  const offset = Math.round(
    input.source === "usb" && typeof input.deviceTimeMs === "number" && input.deviceTimeMs > 0
      ? offsetFromDevice(input.deviceTimeMs, input.ageMs ?? 0, nowMs)
      : offsetFromBlock(code.block, nowMs)
  );
  if (Math.abs(offset) > MAX_CHECK_OFFSET_MS) {
    return { success: false, code: "CLOCK_OFF", busNumber: bus.bus_number, clockOffsetMs: offset, message: `The display's clock is ${Math.round(offset / 1000)} s off. Set it up again to set the clock.` };
  }
  const nowIso = new Date(nowMs).toISOString();
  await db.from("bus_displays").update({ clock_offset_ms: offset, clock_anchor_offset_ms: offset, clock_anchor_at: nowIso, last_checked_at: nowIso }).eq("id", row.id);
  await cacheDel(activeCacheKey(busId));
  await writeAudit(actorFromSession(session), { action: "BUS_DISPLAY_CHECKED", entity: "BusDisplay", entityId: row.id, newValue: { busId, busNumber: bus.bus_number, clockOffsetMs: offset, source: input.source } });
  const names = await namesOf([row.created_by]);
  return { success: true, busNumber: bus.bus_number, clockOffsetMs: offset, display: toDisplayInfo({ ...row, clock_offset_ms: offset, last_checked_at: nowIso }, names) };
}

/**
 * Displays of the given buses (active, else a setup started in the last 15 minutes), keyed by bus id, same shape as
 * listBusDisplays. No campus check: the caller picks the buses (developer device setup, src/app/api/developer/devices).
 * `tableReady` is false when bus_displays cannot be read.
 */
export async function displaysByBus(busIds: number[], nowMs = Date.now()): Promise<{ byBus: Map<number, BusDisplayInfo>; tableReady: boolean }> {
  if (busIds.length === 0) return { byBus: new Map(), tableReady: true };
  const { data: rows, error } = await db.from("bus_displays").select(DISPLAY_COLUMNS).in("bus_id", busIds).in("status", ["ACTIVE", "PENDING"]).order("created_at", { ascending: false });
  if (error) console.error("[bus-display] bus_displays not readable:", error.message);
  const names = await namesOf((rows || []).map((r) => r.created_by));
  const picked = new Map<number, ListedRow>();
  for (const r of rows || []) {
    if (r.status === "ACTIVE") picked.set(r.bus_id, r);
    else if (!picked.has(r.bus_id) && isLivePending(r, nowMs)) picked.set(r.bus_id, r);
  }
  const byBus = new Map<number, BusDisplayInfo>();
  picked.forEach((row, busId) => byBus.set(busId, toDisplayInfo(row, names)));
  return { byBus, tableReady: !error };
}
