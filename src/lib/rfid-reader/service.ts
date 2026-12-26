import crypto from "crypto";
import { db } from "@/lib/supabaseClient";
import { cacheDel, cacheGet, cacheSet, redis } from "@/lib/redis";
import { writeAudit, actorFromSession } from "@/lib/audit/log";
import { getCampusFleet, getCampusScope } from "@/lib/security/campus-scope";
import { getAttendancePolicy } from "@/lib/attendance/server-policy";
import { rfidOnForBus } from "@/lib/attendance/locks";
import { isValidMac, normalizeMac } from "@/lib/gate/device-auth";
import { fromBase64Url } from "@/lib/device-setup/bytes";
import { proofMatches, readerDeviceKey, sealReaderEnvelope, setupProof } from "./keys";
import { firmwareRelease, RFID_READER_SETUP_VIDEO } from "./firmware";
import { unknownCardsFor } from "./cards";
import { forgetInstalled } from "@/lib/devices/installed";
import { fail, isMissingFunction, NOT_READY, type ServiceFailure } from "./route-helpers";
import type { ConfirmResponse, ProvisionRequest, ProvisionResponse, ReaderBusRow, ReaderHealth, ReadersResponse } from "./shared/api-types";

/**
 * RFID reader setup for transport engineers (routes under /api/engineer/rfid-readers). Readers are gate_devices rows
 * (kind ESP32_RFID); a setup in progress lives in Redis for 15 minutes. Every function checks the caller's campus
 * scope; a bus outside it is "not found". Migration 20270203_rfid_reader_setup.sql has the write functions.
 */

type Session = { userId: string; role: string; fullName?: string; email?: string };

export const SETUP_TTL_S = 15 * 60;
export const ONLINE_WINDOW_MS = 90_000;
const SETUPS_PER_HOUR = 30;
const setupKey = (id: string) => `rfid-reader:setup:${id}`;
const READY_KEY = "rfid-reader:db-ready";

interface PendingSetup {
  busId: number;
  busNumber: number;
  mac: string;
  keyVersion: number;
  firmware: string;
  createdBy: string;
  createdAt: number;
}

/** Base URL the reader calls (sealed in the envelope): this deployment's own https origin. */
export function readerApiBase(requestOrigin?: string | null): string {
  const raw = (process.env.NEXT_PUBLIC_APP_URL || requestOrigin || "https://campusfleet.vercel.app").trim().replace(/\/+$/, "");
  try {
    const u = new URL(raw);
    if (u.protocol === "https:" && u.pathname === "/" && !u.search) return u.origin;
  } catch {
    // fall through
  }
  return "https://campusfleet.vercel.app";
}

async function busInScope(session: Session, busId: number) {
  const fleet = await getCampusFleet(session);
  if (!fleet.busOk(busId)) return null;
  const { data } = await db.from("buses").select("id, bus_number, registration_no, campus_id").eq("id", busId).maybeSingle();
  return data;
}

async function namesOf(ids: (string | null)[]): Promise<Map<string, string>> {
  const unique = Array.from(new Set(ids.filter((x): x is string => Boolean(x))));
  if (unique.length === 0) return new Map();
  const { data } = await db.from("users").select("id, full_name, email").in("id", unique);
  return new Map((data || []).map((u) => [u.id, u.full_name || u.email || "Engineer"]));
}

function healthOf(raw: unknown): ReaderHealth {
  const h = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  return {
    rssi: num(h.rssi),
    queueDepth: num(h.queueDepth),
    readerOk: typeof h.readerOk === "boolean" ? h.readerOk : null,
    uptimeS: num(h.uptimeS),
    reportedAt: typeof h.reportedAt === "string" ? h.reportedAt : null,
  };
}

/** Does the database have the reader functions? Harmless probe (removes nothing), cached 10 minutes. */
export async function readerDbReady(): Promise<boolean> {
  const cached = await cacheGet<boolean>(READY_KEY).catch(() => null);
  if (typeof cached === "boolean") return cached;
  const { error } = await db.rpc("remove_rfid_reader", { p_device_id: "00000000-0000-0000-0000-000000000000" });
  const ready = !isMissingFunction(error);
  await cacheSet(READY_KEY, ready, ready ? 600 : 60).catch(() => {});
  return ready;
}

/** Buses of the engineer's campus with their reader, the RFID setting, the pinned firmware and recent unknown cards. */
export async function listReaders(session: Session, nowMs = Date.now()): Promise<ReadersResponse> {
  const fleet = await getCampusFleet(session);
  const { data: buses, error } = await db.from("buses").select("id, bus_number, registration_no, campus_id").order("bus_number", { ascending: true });
  if (error) throw new Error(error.message);
  const mine = (buses || []).filter((b) => fleet.busOk(b.id));
  const policy = await getAttendancePolicy({ userId: session.userId });
  const locks = policy?.locks ?? null;
  const rows = mine.length
    ? (
        await db
          .from("gate_devices")
          .select("id, device_mac, bus_id, key_version, firmware_version, paired_at, paired_by, last_seen_at, health")
          .eq("kind", "ESP32_RFID")
          .is("revoked_at", null)
          .in(
            "bus_id",
            mine.map((b) => b.id)
          )
      ).data || []
    : [];
  const names = await namesOf(rows.map((r) => r.paired_by));
  const byBus = new Map(rows.map((r) => [Number(r.bus_id), r]));
  const scope = await getCampusScope(session);
  const campusIds = scope.all ? Array.from(new Set(mine.map((b) => b.campus_id).filter((c): c is string => Boolean(c)))) : scope.campusIds;
  const out: ReaderBusRow[] = mine.map((b) => {
    const r = byBus.get(b.id);
    return {
      busId: b.id,
      busNumber: b.bus_number,
      registrationNo: b.registration_no || null,
      rfidOn: locks ? rfidOnForBus(locks, b.id) : true,
      installed: Boolean(r),
      on: locks ? rfidOnForBus(locks, b.id) : false,
      reader: r
        ? {
            id: r.id,
            deviceId: r.device_mac,
            keyVersion: r.key_version,
            firmwareVersion: r.firmware_version,
            setUpAt: r.paired_at,
            setUpBy: r.paired_by ? names.get(r.paired_by) ?? null : null,
            lastSeenAt: r.last_seen_at,
            online: Boolean(r.last_seen_at && nowMs - Date.parse(r.last_seen_at) < ONLINE_WINDOW_MS),
            health: healthOf(r.health),
          }
        : null,
    };
  });
  return {
    success: true,
    rfid: { on: locks ? locks.rfid : true, allBuses: locks ? locks.rfidBusIds.length === 0 : true },
    buses: out,
    firmware: firmwareRelease(),
    video: RFID_READER_SETUP_VIDEO,
    unknownCards: await unknownCardsFor(campusIds),
    ready: await readerDbReady(),
  };
}

async function underRateLimit(userId: string): Promise<boolean> {
  if (!redis) return process.env.NODE_ENV !== "production";
  try {
    const key = `rfid-reader:setup-rl:${userId}:${Math.floor(Date.now() / 3_600_000)}`;
    const n = await redis.incr(key);
    if (n === 1) await redis.expire(key, 3700);
    return n <= SETUPS_PER_HOUR;
  } catch {
    return true;
  }
}

/** Step 1 of a setup: the next key version for this board, sealed to the board's own public key. */
export async function beginReaderSetup(
  session: Session,
  input: ProvisionRequest,
  opts: { requestOrigin?: string | null; nowMs?: number } = {}
): Promise<({ ok: true } & ProvisionResponse) | ServiceFailure> {
  const bus = await busInScope(session, input.busId);
  if (!bus) return fail(404, "BUS_NOT_FOUND", "Bus not found.");
  const publicKey = fromBase64Url(input.device.publicKey);
  const nonce = fromBase64Url(input.device.nonce);
  if (!publicKey || publicKey.length !== 32 || !nonce || nonce.length !== 16) return fail(400, "BAD_DEVICE", "The board's key or nonce is not valid.");
  if (input.device.chip !== "ESP32") return fail(400, "WRONG_CHIP", "The reader firmware needs an ESP32 board.");
  const mac = normalizeMac(input.device.mac);
  if (!isValidMac(mac) || !/^([0-9A-F]{2}:){5}[0-9A-F]{2}$/.test(mac)) return fail(400, "BAD_DEVICE", "The board's MAC address is not valid.");
  if (!redis && process.env.NODE_ENV === "production") return fail(503, "NO_REDIS", "Setup is not available right now. Try again later.");
  // Refuse before the board gets a key the database could not activate yet (every client, not only the website).
  if (!(await readerDbReady())) return NOT_READY;
  if (!(await underRateLimit(session.userId))) return fail(429, "TOO_MANY", "Too many setups this hour. Try again later.");

  const { data: existing } = await db.from("gate_devices").select("id, kind, key_version").eq("device_mac", mac).maybeSingle();
  if (existing && existing.kind !== "ESP32_RFID") return fail(409, "MAC_IN_USE", "This board is paired as another device (door camera). Remove that pairing first.");
  const keyVersion = existing ? existing.key_version + 1 : 1;
  const setupId = crypto.randomUUID();
  const serverTimeMs = opts.nowMs ?? Date.now();
  const envelope = sealReaderEnvelope({
    setupId,
    mac,
    devicePublicKey: publicKey,
    deviceNonce: nonce,
    busId: bus.id,
    busNumber: String(bus.bus_number),
    keyVersion,
    apiBase: readerApiBase(opts.requestOrigin),
    serverTimeMs,
  });
  const pending: PendingSetup = { busId: bus.id, busNumber: bus.bus_number, mac, keyVersion, firmware: input.device.firmwareVersion, createdBy: session.userId, createdAt: serverTimeMs };
  const saved = await cacheSet(setupKey(setupId), pending, SETUP_TTL_S);
  if (saved === false) return fail(503, "NO_REDIS", "Could not start the setup. Try again.");
  return { ok: true, success: true, setupId, envelope: Buffer.from(envelope).toString("base64url"), busNumber: bus.bus_number, keyVersion, serverTimeMs };
}

const RPC_FAILURES: Record<string, ServiceFailure> = {
  RFID_READER_STALE_SETUP: fail(409, "STALE_SETUP", "A newer setup of this board finished first. Start the setup again."),
  RFID_READER_MAC_IN_USE: fail(409, "MAC_IN_USE", "This board is paired as another device (door camera). Remove that pairing first."),
  RFID_READER_NO_BUS: fail(404, "BUS_NOT_FOUND", "Bus not found."),
};

/** Step 2: the board proved it holds the key. The reader becomes the bus's reader; the bus's old reader stops. */
export async function confirmReaderSetup(session: Session, input: { setupId: string; proof: string }): Promise<({ ok: true } & ConfirmResponse) | ServiceFailure> {
  const pending = await cacheGet<PendingSetup>(setupKey(input.setupId));
  if (!pending || pending.createdBy !== session.userId) return fail(410, "EXPIRED", "This setup expired. Start it again.");
  const bus = await busInScope(session, pending.busId);
  if (!bus) return fail(404, "BUS_NOT_FOUND", "Bus not found.");
  const deviceKey = readerDeviceKey(pending.mac, pending.keyVersion);
  const expected = setupProof(deviceKey, input.setupId, pending.busId, pending.keyVersion);
  deviceKey.fill(0);
  if (!proofMatches(expected, input.proof)) {
    await writeAudit(actorFromSession(session), { action: "RFID_READER_SETUP_REJECTED", entity: "GateDevice", entityId: pending.mac, newValue: { busId: pending.busId, keyVersion: pending.keyVersion } });
    return fail(400, "BAD_PROOF", "The board's answer did not match. Start the setup again.");
  }
  const { data, error } = await db.rpc("activate_rfid_reader", {
    p_bus_id: pending.busId,
    p_mac: pending.mac,
    p_key_version: pending.keyVersion,
    p_actor: session.userId,
    p_firmware: pending.firmware,
  });
  if (error) {
    if (isMissingFunction(error)) return NOT_READY;
    const known = Object.keys(RPC_FAILURES).find((k) => (error.message || "").includes(k));
    if (known) return RPC_FAILURES[known];
    console.error("[rfid-reader] activate failed:", error.message);
    return fail(500, "FAILED", "Could not finish the setup. Try again.");
  }
  const row = Array.isArray(data) ? data[0] : null;
  await cacheDel(setupKey(input.setupId));
  let movedFromBus: number | null = null;
  if (row?.moved_from_bus != null) {
    const { data: old } = await db.from("buses").select("bus_number").eq("id", row.moved_from_bus).maybeSingle();
    movedFromBus = old?.bus_number ?? null;
  }
  await writeAudit(actorFromSession(session), {
    action: "RFID_READER_SET_UP",
    entity: "GateDevice",
    entityId: row?.device_id ?? pending.mac,
    newValue: { busId: pending.busId, busNumber: pending.busNumber, mac: pending.mac, keyVersion: pending.keyVersion, firmware: pending.firmware, replaced: row?.replaced_macs ?? null, movedFromBus },
  });
  await forgetInstalled(pending.busId, row?.moved_from_bus ?? null);
  return { ok: true, success: true, busNumber: pending.busNumber, keyVersion: pending.keyVersion, replacedReader: row?.replaced_macs ?? null, movedFromBus };
}

/** Remove a reader (lost, broken, moved): its key stops working at once. */
export async function removeReader(session: Session, deviceId: string): Promise<{ ok: true } | ServiceFailure> {
  const { data: row } = await db.from("gate_devices").select("id, kind, bus_id, device_mac, key_version, revoked_at").eq("id", deviceId).maybeSingle();
  if (!row || row.kind !== "ESP32_RFID" || row.revoked_at) return fail(404, "NOT_FOUND", "Reader not found.");
  const bus = row.bus_id != null ? await busInScope(session, Number(row.bus_id)) : null;
  if (!bus) return fail(404, "NOT_FOUND", "Reader not found.");
  const { error } = await db.rpc("remove_rfid_reader", { p_device_id: row.id });
  if (error) return isMissingFunction(error) ? NOT_READY : fail(500, "FAILED", "Could not remove the reader.");
  await writeAudit(actorFromSession(session), { action: "RFID_READER_REMOVED", entity: "GateDevice", entityId: row.id, newValue: { busId: bus.id, busNumber: bus.bus_number, mac: row.device_mac, keyVersion: row.key_version } });
  await forgetInstalled(bus.id);
  return { ok: true };
}

/**
 * Installed readers of the given buses (gate_devices ESP32_RFID, not revoked), keyed by bus id, same shape as
 * listReaders. No campus check: the caller picks the buses (developer device setup, src/app/api/developer/devices).
 */
export async function readersByBus(busIds: number[], nowMs = Date.now()): Promise<Map<number, ReaderBusRow["reader"]>> {
  if (busIds.length === 0) return new Map();
  const { data, error } = await db
    .from("gate_devices")
    .select("id, device_mac, bus_id, key_version, firmware_version, paired_at, paired_by, last_seen_at, health")
    .eq("kind", "ESP32_RFID")
    .is("revoked_at", null)
    .in("bus_id", busIds);
  if (error) throw new Error(error.message);
  const rows = data || [];
  const names = await namesOf(rows.map((r) => r.paired_by));
  const out = new Map<number, ReaderBusRow["reader"]>();
  for (const r of rows) {
    out.set(Number(r.bus_id), {
      id: r.id,
      deviceId: r.device_mac,
      keyVersion: r.key_version,
      firmwareVersion: r.firmware_version,
      setUpAt: r.paired_at,
      setUpBy: r.paired_by ? names.get(r.paired_by) ?? null : null,
      lastSeenAt: r.last_seen_at,
      online: Boolean(r.last_seen_at && nowMs - Date.parse(r.last_seen_at) < ONLINE_WINDOW_MS),
      health: healthOf(r.health),
    });
  }
  return out;
}
