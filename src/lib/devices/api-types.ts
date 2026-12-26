/**
 * JSON contract of GET /api/developer/devices (developer only; docs/DEVICE_SETUP_SPLIT.md). Client-safe: types only.
 * The setup routes under /api/developer/devices/{rfid-readers,bus-displays}/* keep the bodies of the old engineer
 * setup routes (src/lib/rfid-reader/shared/api-types.ts, src/lib/bus-display/shared/api-types.ts).
 */
import type { FirmwareRelease as ReaderFirmware, ReaderInfoRow, SetupVideo } from "@/lib/rfid-reader/shared/api-types";
import type { BusDisplayInfo, FirmwareRelease as DisplayFirmware, WiringVideo } from "@/lib/bus-display/shared/api-types";

export interface DeviceCampus {
  id: string;
  name: string;
}

export interface DeviceBusRow {
  busId: number;
  busNumber: number;
  registrationNo: string | null;
  /** Installed reader (gate_devices ESP32_RFID, not revoked), same shape as the engineer list. */
  reader: ReaderInfoRow | null;
  /** Active display, else a setup started in the last 15 minutes (status PENDING). */
  display: BusDisplayInfo | null;
}

export interface DevicesResponse {
  success: true;
  campuses: DeviceCampus[];
  /** Campus of the listed buses; null when there is no campus to list. */
  campusId: string | null;
  buses: DeviceBusRow[];
  readerFirmware: ReaderFirmware | null;
  displayFirmware: DisplayFirmware | null;
  readerVideo: SetupVideo | null;
  displayVideo: WiringVideo | null;
  /** readers: the database has the reader functions; displays: BUS_DISPLAY_SECRET set and bus_displays readable. */
  ready: { readers: boolean; displays: boolean };
  /** Days without a clock check after which a display shows "Check the clock". */
  checkAfterDays: number;
}

/** Same-origin firmware download paths of the developer setup routes. */
export const READER_FIRMWARE_BASE = "/api/developer/devices/rfid-readers/firmware/";
export const DISPLAY_FIRMWARE_BASE = "/api/developer/devices/bus-displays/firmware/";
