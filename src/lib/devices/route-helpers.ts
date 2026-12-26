import { NextRequest } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/jwt";
import { db } from "@/lib/supabaseClient";
import { readersByBus, readerDbReady } from "@/lib/rfid-reader/service";
import { displaysByBus } from "@/lib/bus-display/service";
import { RFID_READER_SETUP_VIDEO, firmwareRelease as readerFirmwareRelease } from "@/lib/rfid-reader/firmware";
import { BUS_DISPLAY_WIRING_VIDEO, firmwareRelease as displayFirmwareRelease } from "@/lib/bus-display/firmware";
import { CHECK_AFTER_DAYS } from "@/lib/bus-display/clock";
import { displaysConfigured } from "@/lib/bus-display/verify";
import { DISPLAY_FIRMWARE_BASE, READER_FIRMWARE_BASE, type DeviceCampus, type DevicesResponse } from "./api-types";

/**
 * Bus device setup (ESP32 RFID readers and door displays) is the developer portal only (docs/DEVICE_SETUP_SPLIT.md).
 * The developer has every campus (ALL_CAMPUS_ROLES), so the reader / display services accept any bus; they still
 * look the bus up and answer 404 BUS_NOT_FOUND when it does not exist. Middleware (`/api/developer`) checks the same role.
 */
export async function developerSession(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  return session && session.role === "developer" ? session : null;
}

/** Firmware download paths of the developer routes (the pinned releases name the old engineer paths). */
function onBase<T extends { files: { name: string; url: string }[] }>(release: T | null, base: string): T | null {
  if (!release) return null;
  return { ...release, files: release.files.map((f) => ({ ...f, url: `${base}${encodeURIComponent(f.name)}` })) };
}

export const DevicesQuery = z.object({
  campusId: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[A-Za-z0-9_-]+$/)
    .optional(),
  busId: z.coerce.number().int().positive().optional(),
});
export type DevicesQuery = z.infer<typeof DevicesQuery>;

export type DevicesResult = { ok: true; body: DevicesResponse } | { ok: false; status: number; code: string; error: string };

/**
 * GET /api/developer/devices: every campus, and the buses of one campus with their reader and display.
 * `campusId` picks the campus (unknown → 404); `busId` picks the campus of that bus (unknown bus → 404);
 * neither → the first campus by name.
 */
export async function listDeviceBuses(query: DevicesQuery, nowMs = Date.now()): Promise<DevicesResult> {
  const { data: campusRows, error: campusError } = await db.from("campuses").select("id, name").order("name", { ascending: true });
  if (campusError) throw new Error(campusError.message);
  const campuses: DeviceCampus[] = (campusRows || []).map((c) => ({ id: String(c.id), name: String(c.name || c.id) }));

  let campusId: string | null = null;
  if (query.busId != null) {
    const { data: bus } = await db.from("buses").select("id, campus_id").eq("id", query.busId).maybeSingle();
    if (!bus) return { ok: false, status: 404, code: "BUS_NOT_FOUND", error: "Bus not found." };
    campusId = bus.campus_id ? String(bus.campus_id) : null;
  } else if (query.campusId) {
    if (!campuses.some((c) => c.id === query.campusId)) return { ok: false, status: 404, code: "CAMPUS_NOT_FOUND", error: "Campus not found." };
    campusId = query.campusId;
  } else {
    campusId = campuses[0]?.id ?? null;
  }

  let buses: { id: number; bus_number: number; registration_no: string | null }[] = [];
  if (campusId) {
    const { data, error } = await db.from("buses").select("id, bus_number, registration_no").eq("campus_id", campusId).order("bus_number", { ascending: true });
    if (error) throw new Error(error.message);
    buses = data || [];
  } else if (query.busId != null) {
    // A bus without a campus: list just that bus so it can still be set up.
    const { data } = await db.from("buses").select("id, bus_number, registration_no").eq("id", query.busId).maybeSingle();
    buses = data ? [data] : [];
  }

  const ids = buses.map((b) => b.id);
  const [readers, displays, readersReady] = await Promise.all([readersByBus(ids, nowMs), displaysByBus(ids, nowMs), readerDbReady()]);
  return {
    ok: true,
    body: {
      success: true,
      campuses,
      campusId,
      buses: buses.map((b) => ({
        busId: b.id,
        busNumber: b.bus_number,
        registrationNo: b.registration_no || null,
        reader: readers.get(b.id) ?? null,
        display: displays.byBus.get(b.id) ?? null,
      })),
      readerFirmware: onBase(readerFirmwareRelease(), READER_FIRMWARE_BASE),
      displayFirmware: onBase(displayFirmwareRelease(), DISPLAY_FIRMWARE_BASE),
      readerVideo: RFID_READER_SETUP_VIDEO,
      displayVideo: BUS_DISPLAY_WIRING_VIDEO,
      ready: { readers: readersReady, displays: displays.tableReady && displaysConfigured() },
      checkAfterDays: CHECK_AFTER_DAYS,
    },
  };
}
