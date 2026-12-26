import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { invalidateAttendancePolicy } from "@/lib/attendance/server-policy";
import { activeMethodCount, normalizeLocks } from "@/lib/attendance/locks";
import { attendanceModeFor } from "@/lib/settings/validation-locks";
import { readTransportSettings } from "@/lib/settings/transport-settings";
import { campusOfUser } from "@/lib/settings/campus-of";
import { getCampusScope } from "@/lib/security/campus-scope";
import { writeAudit, actorFromSession } from "@/lib/audit/log";
import { installedDisplayBusIds, installedReaderBusIds } from "@/lib/devices/installed";
import type { ValidationLocksConfig } from "@/lib/types";

/**
 * Engineer on/off switch for a bus device (PATCH /api/engineer/devices/switch, docs/DEVICE_SETUP_SPLIT.md).
 * "rfid" is `rfid` + `rfidBusIds`, "door" is `dynamicQr` + `dynamicQrBusIds` of the campus's
 * transport_settings.validation_locks (empty list = every bus). `switchLocks` is the pure rule; `switchDevice`
 * reads the campus row, applies it, writes validation_locks once and clears the attendance policy cache.
 */

export type DeviceKind = "rfid" | "door";

export const switchInput = z
  .object({
    kind: z.enum(["rfid", "door"]),
    busId: z.number().int().positive().optional(),
    all: z.boolean().optional(),
    on: z.boolean(),
  })
  .strict()
  .refine((v) => (v.all === true) !== (v.busId !== undefined), { message: "Send either a bus or all: true." });
export type SwitchInput = z.infer<typeof switchInput>;

export interface DeviceState {
  on: boolean;
  busIds: number[];
}
export interface SwitchResponse {
  rfid: DeviceState;
  door: DeviceState;
}

const KEYS = {
  rfid: { on: "rfid", ids: "rfidBusIds" },
  door: { on: "dynamicQr", ids: "dynamicQrBusIds" },
} as const;

const sorted = (ids: Iterable<number>) => Array.from(new Set(ids)).sort((a, b) => a - b);

export type SwitchRuleResult = { ok: true; locks: ValidationLocksConfig; changed: boolean } | { ok: false; code: "NOT_INSTALLED" };

/**
 * New locks after one switch (pure).
 *   all on → on, list empty (every bus). all off → off, list empty.
 *   one bus on → needs an installed device; added to the list (setting off before → just this bus; every bus → unchanged).
 *   one bus off → every bus: every installed bus except this one; list: removed. An empty result switches the setting off.
 *   A bus without a device switched off changes nothing in "every bus" mode (it is not live anyway).
 */
export function switchLocks(current: ValidationLocksConfig, installed: ReadonlySet<number>, req: SwitchInput): SwitchRuleResult {
  const k = KEYS[req.kind];
  const on = current[k.on];
  const ids = current[k.ids];
  const next = (setOn: boolean, list: number[]): SwitchRuleResult => {
    const locks = { ...current, [k.on]: setOn, [k.ids]: setOn ? sorted(list) : [] } as ValidationLocksConfig;
    const changed = locks[k.on] !== on || locks[k.ids].join(",") !== ids.join(",");
    return { ok: true, locks, changed };
  };
  if (req.all) return next(req.on, []);
  const bus = req.busId as number;
  if (req.on) {
    if (!installed.has(bus)) return { ok: false, code: "NOT_INSTALLED" };
    if (!on) return next(true, [bus]);
    if (ids.length === 0 || ids.includes(bus)) return next(true, ids);
    return next(true, [...ids, bus]);
  }
  if (!on) return next(false, []);
  if (ids.length === 0) {
    if (!installed.has(bus)) return next(true, []);
    const rest = Array.from(installed).filter((id) => id !== bus);
    return rest.length ? next(true, rest) : next(false, []);
  }
  const rest = ids.filter((id) => id !== bus);
  return rest.length ? next(true, rest) : next(false, []);
}

export const stateOf = (locks: ValidationLocksConfig): SwitchResponse => ({
  rfid: { on: locks.rfid, busIds: locks.rfid ? locks.rfidBusIds : [] },
  door: { on: locks.dynamicQr, busIds: locks.dynamicQr ? locks.dynamicQrBusIds : [] },
});

type Session = { userId: string; role: string; fullName?: string; email?: string };
export type SwitchFailure = { ok: false; status: number; code: string; error: string };
const fail = (status: number, code: string, error: string): SwitchFailure => ({ ok: false, status, code, error });
const sdb = supabaseAdmin as any;

/** The campus this switch is for: the bus's campus (must be one of the engineer's), or the engineer's own campus. */
async function campusFor(session: Session, busId: number | undefined): Promise<string | null> {
  const scope = await getCampusScope(session);
  if (busId !== undefined) {
    const { data: bus, error } = await sdb.from("buses").select("id, campus_id").eq("id", busId).maybeSingle();
    if (error || !bus?.campus_id) return null;
    const campus = String(bus.campus_id);
    return scope.all || scope.campusIds.includes(campus) ? campus : null;
  }
  if (!scope.all) return scope.campusIds[0] ?? null;
  return campusOfUser(session.userId);
}

/** Apply a switch to the campus settings. One write of validation_locks (a campus without its own row gets one). */
export async function switchDevice(session: Session, req: SwitchInput): Promise<({ ok: true } & SwitchResponse) | SwitchFailure> {
  const campusId = await campusFor(session, req.busId);
  if (!campusId) return fail(404, req.busId !== undefined ? "BUS_NOT_FOUND" : "NO_CAMPUS", req.busId !== undefined ? "Bus not found." : "Your account has no campus yet.");

  const { data: own, error: ownErr } = await sdb.from("transport_settings").select("*").eq("campus_id", campusId).maybeSingle();
  if (ownErr) return fail(500, "FAILED", "Could not read the transit settings. Try again.");
  const base = own || (await readTransportSettings<Record<string, any>>("*"));
  const current = normalizeLocks(base?.validation_locks ?? null, base?.attendance_mode ?? null);

  // The installed list matters for "on" of one bus and for "off" of one bus while every bus is on.
  const needInstalled = !req.all;
  const installed = needInstalled ? await (req.kind === "rfid" ? installedReaderBusIds(campusId) : installedDisplayBusIds(campusId)) : new Set<number>();
  const rule = switchLocks(current, installed, req);
  if (!rule.ok) {
    const what = req.kind === "rfid" ? "RFID reader" : "door display";
    return fail(409, "NOT_INSTALLED", `This bus has no ${what} installed. The developer sets it up first.`);
  }
  if (!rule.changed) return { ok: true, ...stateOf(rule.locks) };
  if (activeMethodCount(rule.locks) === 0) {
    return fail(409, "LAST_METHOD", "Keep at least one boarding check on. Turn on GPS check-in or another check in Transit settings first.");
  }

  const updates = { validation_locks: rule.locks, attendance_mode: attendanceModeFor(rule.locks), updated_at: new Date().toISOString(), updated_by: session.userId };
  let rowId: string | null = null;
  if (own) {
    const { error } = await sdb.from("transport_settings").update(updates).eq("id", own.id);
    if (error) return fail(500, "FAILED", "Could not save the setting. Try again.");
    rowId = own.id;
  } else {
    // First change for this campus: start from the shared default (same as POST /api/fleet/settings).
    const { id: _id, campus_id: _c, updated_at: _u, updated_by: _b, ...copy } = base || {};
    const { data, error } = await sdb
      .from("transport_settings")
      .insert({ ...copy, ...updates, campus_id: campusId })
      .select("id")
      .single();
    if (error || !data) return fail(500, "FAILED", "Could not save the setting. Try again.");
    rowId = data.id;
  }
  await invalidateAttendancePolicy(campusId);
  const label = req.kind === "rfid" ? "RFID" : "Door display";
  await writeAudit(actorFromSession(session), {
    action: "UPDATE_TRANSPORT_SETTINGS",
    entity: "TransportSettings",
    entityId: rowId,
    reason: `${label} switched ${req.on ? "on" : "off"} for ${req.all ? "all buses" : `bus ${req.busId}`} (campus ${campusId})`,
    oldValue: stateOf(current)[req.kind],
    newValue: stateOf(rule.locks)[req.kind],
  });
  return { ok: true, ...stateOf(rule.locks) };
}
