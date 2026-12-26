/**
 * Same-origin client of /api/engineer/bus-displays/* (contract: src/lib/bus-display/shared/api-types.ts).
 * `createSetupApi` is the SetupApi that runDisplaySetup / checkDisplayOverUsb call. Errors throw Error(body.error).
 * Tests in src/test/bus-display-view.test.ts.
 */
import { SETUP_ERROR_TEXT, type SetupApi } from "@/lib/bus-display/shared/setup-flow";
import type { BusDisplaysResponse, CheckResponse, ConfirmResponse, ProvisionResponse } from "@/lib/bus-display/shared/api-types";

export const BUS_DISPLAYS_API = "/api/engineer/bus-displays";
// Literal paths, so docs/ROUTES.md (tools/gen-route-index.mjs) finds the callers.
const PROVISION_URL = "/api/engineer/bus-displays/provision";
const CHECK_URL = "/api/engineer/bus-displays/check";
const confirmUrl = (provisionId: string) => `/api/engineer/bus-displays/${encodeURIComponent(provisionId)}/confirm`;
const displayUrl = (displayId: string) => `/api/engineer/bus-displays/${encodeURIComponent(displayId)}`;

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

// A wrapper, so fetch is never called with another object as `this` ("Illegal invocation").
const browserFetch: FetchLike = (input, init) => fetch(input, init);

export const LOAD_FAILED_TEXT = "Could not load the buses.";
const OFFLINE_TEXT = "No connection. Check your internet connection and try again.";

/** Only the pinned firmware files of this route (one path segment, no "." or ".."). */
const FIRMWARE_PATH = /^\/api\/engineer\/bus-displays\/firmware\/(?!\.\.?$)[A-Za-z0-9._~%-]+$/;

async function send(f: FetchLike, path: string, init: RequestInit, offlineText: string): Promise<Response> {
  try {
    return await f(path, { credentials: "include", ...init });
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

const apiError = (body: Record<string, unknown> | null, fallback: string) =>
  new Error(typeof body?.error === "string" && body.error.trim() ? body.error : fallback);

async function postJson(f: FetchLike, path: string, payload: unknown, fallback: string): Promise<Record<string, unknown>> {
  const res = await send(
    f,
    path,
    { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" }, body: JSON.stringify(payload) },
    SETUP_ERROR_TEXT.SERVER
  );
  const body = await readJson(res);
  if (!res.ok || !body) throw apiError(body, fallback);
  return body;
}

export function createSetupApi(f: FetchLike = browserFetch): SetupApi {
  return {
    async provision(payload) {
      const body = await postJson(f, PROVISION_URL, payload, "Could not start the setup.");
      if (body.success !== true) throw apiError(body, "Could not start the setup.");
      return body as unknown as ProvisionResponse;
    },
    async confirm(provisionId, payload) {
      const body = await postJson(f, confirmUrl(provisionId), payload, "Could not finish the setup.");
      if (body.success !== true) throw apiError(body, "Could not finish the setup.");
      return body as unknown as ConfirmResponse;
    },
    // A code that does not check out is a 200 with { success: false, message }; the caller shows the message.
    async check(payload) {
      const body = await postJson(f, CHECK_URL, payload, "Could not check the display.");
      return body as unknown as CheckResponse;
    },
    async firmwareFile(url) {
      if (!FIRMWARE_PATH.test(url)) throw new Error("This firmware file is not from CampusFleet.");
      const res = await send(f, url, { method: "GET" }, SETUP_ERROR_TEXT.SERVER);
      if (!res.ok) throw apiError(await readJson(res), "Could not download the firmware. Try again.");
      return new Uint8Array(await res.arrayBuffer());
    },
  };
}

/** GET the buses of the engineer's campuses with their display, the pinned firmware and the wiring video. */
export async function loadBusDisplays(f: FetchLike = browserFetch): Promise<BusDisplaysResponse> {
  const res = await send(f, BUS_DISPLAYS_API, { method: "GET", cache: "no-store", headers: { Accept: "application/json" } }, OFFLINE_TEXT);
  const body = await readJson(res);
  if (!res.ok || !body || body.success !== true || !Array.isArray(body.buses)) throw apiError(body, LOAD_FAILED_TEXT);
  return body as unknown as BusDisplaysResponse;
}

/** DELETE a display: its codes stop working at once. */
export async function removeBusDisplay(displayId: string, f: FetchLike = browserFetch): Promise<void> {
  const res = await send(f, displayUrl(displayId), { method: "DELETE", headers: { Accept: "application/json" } }, OFFLINE_TEXT);
  const body = await readJson(res);
  if (!res.ok || body?.success !== true) throw apiError(body, "Could not remove the display.");
}
