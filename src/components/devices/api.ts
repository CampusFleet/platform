/**
 * Same-origin client of the developer device setup routes (/api/developer/devices/*, docs/DEVICE_SETUP_SPLIT.md).
 * RFID reader: `readerSetupApi` (src/lib/rfid-reader/shared/setup-flow.ts SetupApi). Door display: `createDisplaySetupApi`
 * (src/lib/bus-display/shared/setup-flow.ts SetupApi). Tests in src/test/developer-devices-api.test.ts.
 */
import type { SetupApi as ReaderSetupApi } from "@/lib/rfid-reader/shared/setup-flow";
import type { ConfirmResponse as ReaderConfirmResponse, ProvisionResponse as ReaderProvisionResponse } from "@/lib/rfid-reader/shared/api-types";
import { SETUP_ERROR_TEXT, type SetupApi as DisplaySetupApi } from "@/lib/bus-display/shared/setup-flow";
import type { CheckResponse, ConfirmResponse as DisplayConfirmResponse, ProvisionResponse as DisplayProvisionResponse } from "@/lib/bus-display/shared/api-types";
import type { DevicesResponse } from "@/lib/devices/api-types";

// Literal paths, so docs/ROUTES.md (tools/gen-route-index.mjs) finds the callers.
export const DEVICES_API = "/api/developer/devices";
const READER_PROVISION_URL = "/api/developer/devices/rfid-readers/provision";
const READER_CONFIRM_URL = "/api/developer/devices/rfid-readers/confirm";
const readerUrl = (deviceId: string) => `/api/developer/devices/rfid-readers/${encodeURIComponent(deviceId)}`;
const DISPLAY_PROVISION_URL = "/api/developer/devices/bus-displays/provision";
const DISPLAY_CHECK_URL = "/api/developer/devices/bus-displays/check";
const displayConfirmUrl = (provisionId: string) => `/api/developer/devices/bus-displays/${encodeURIComponent(provisionId)}/confirm`;
const displayUrl = (displayId: string) => `/api/developer/devices/bus-displays/${encodeURIComponent(displayId)}`;

/** Only the pinned firmware files of these routes (one path segment, no "." or ".."). */
const READER_FIRMWARE_PATH = /^\/api\/developer\/devices\/rfid-readers\/firmware\/(?!\.\.?$)[A-Za-z0-9._~%-]+$/;
const DISPLAY_FIRMWARE_PATH = /^\/api\/developer\/devices\/bus-displays\/firmware\/(?!\.\.?$)[A-Za-z0-9._~%-]+$/;

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
// A wrapper, so fetch is never called with another object as `this` ("Illegal invocation").
const browserFetch: FetchLike = (input, init) => fetch(input, init);

export const LOAD_FAILED_TEXT = "Could not load the buses.";
const OFFLINE_TEXT = "No connection. Check your internet connection and try again.";
const NOT_CAMPUS_FIRMWARE = "This firmware file is not from CampusFleet.";

export type ApiError = Error & { status: number; code?: string; body?: Record<string, unknown> };

async function send(f: FetchLike, path: string, init: RequestInit, offlineText: string): Promise<Response> {
  try {
    return await f(path, { credentials: "include", cache: "no-store", ...init });
  } catch {
    throw new Error(offlineText);
  }
}

async function readJson(res: Response): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await res.json();
    return body && typeof body === "object" ? (body as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function apiError(res: Response | null, body: Record<string, unknown> | null, fallback: string): ApiError {
  const message = typeof body?.error === "string" && body.error.trim() ? body.error : fallback;
  return Object.assign(new Error(message), { status: res?.status ?? 0, code: typeof body?.code === "string" ? body.code : undefined, body: body ?? undefined });
}

async function json<T>(f: FetchLike, path: string, init: RequestInit, fallback: string, offlineText = SETUP_ERROR_TEXT.SERVER): Promise<T> {
  const res = await send(f, path, { ...init, headers: { "Content-Type": "application/json", Accept: "application/json", ...(init.headers || {}) } }, offlineText);
  const body = await readJson(res);
  if (!res.ok || !body || body.success === false) throw apiError(res, body, fallback);
  return body as unknown as T;
}

async function firmwareBytes(f: FetchLike, url: string, allowed: RegExp): Promise<Uint8Array> {
  if (!allowed.test(url)) throw new Error(NOT_CAMPUS_FIRMWARE);
  const res = await send(f, url, { method: "GET" }, SETUP_ERROR_TEXT.SERVER);
  if (!res.ok) throw apiError(res, await readJson(res), "Could not download the firmware. Try again.");
  return new Uint8Array(await res.arrayBuffer());
}

/** GET the campuses and the buses of one campus (or of the campus of `busId`) with their reader and display. */
export async function loadDevices(where: { campusId?: string | null; busId?: number } = {}, f: FetchLike = browserFetch): Promise<DevicesResponse> {
  const q = new URLSearchParams();
  if (where.campusId) q.set("campusId", where.campusId);
  if (where.busId) q.set("busId", String(where.busId));
  const qs = q.toString();
  const path = qs ? `${DEVICES_API}?${qs}` : DEVICES_API;
  const body = await json<DevicesResponse>(f, path, { method: "GET" }, LOAD_FAILED_TEXT, OFFLINE_TEXT);
  if (!Array.isArray(body.buses) || !Array.isArray(body.campuses)) throw apiError(null, null, LOAD_FAILED_TEXT);
  return body;
}

/** RFID reader setup calls (provision → board → confirm). */
export function createReaderSetupApi(f: FetchLike = browserFetch): ReaderSetupApi {
  return {
    provision: (body) => json<ReaderProvisionResponse>(f, READER_PROVISION_URL, { method: "POST", body: JSON.stringify(body) }, "Could not start the setup."),
    confirm: (body) => json<ReaderConfirmResponse>(f, READER_CONFIRM_URL, { method: "POST", body: JSON.stringify(body) }, "Could not finish the setup."),
    firmwareFile: (url) => firmwareBytes(f, url, READER_FIRMWARE_PATH),
  };
}
export const readerSetupApi = createReaderSetupApi();

/** DELETE a reader: its key stops working at once. */
export async function removeReader(deviceId: string, f: FetchLike = browserFetch): Promise<void> {
  await json<{ success: true }>(f, readerUrl(deviceId), { method: "DELETE" }, "Could not remove the reader.", OFFLINE_TEXT);
}

/** Door display setup calls (runDisplaySetup / checkDisplayOverUsb). */
export function createDisplaySetupApi(f: FetchLike = browserFetch): DisplaySetupApi {
  return {
    provision: (payload) => json<DisplayProvisionResponse>(f, DISPLAY_PROVISION_URL, { method: "POST", body: JSON.stringify(payload) }, "Could not start the setup."),
    confirm: (provisionId, payload) => json<DisplayConfirmResponse>(f, displayConfirmUrl(provisionId), { method: "POST", body: JSON.stringify(payload) }, "Could not finish the setup."),
    // A code that does not check out is a 200 with { success: false, message }; the caller shows the message.
    async check(payload) {
      const res = await send(
        f,
        DISPLAY_CHECK_URL,
        { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(payload) },
        SETUP_ERROR_TEXT.SERVER
      );
      const body = await readJson(res);
      if (!res.ok || !body) throw apiError(res, body, "Could not check the display.");
      return body as unknown as CheckResponse;
    },
    firmwareFile: (url) => firmwareBytes(f, url, DISPLAY_FIRMWARE_PATH),
  };
}

/** DELETE a display: its codes stop working at once. */
export async function removeDisplay(displayId: string, f: FetchLike = browserFetch): Promise<void> {
  await json<{ success: true }>(f, displayUrl(displayId), { method: "DELETE" }, "Could not remove the display.", OFFLINE_TEXT);
}
