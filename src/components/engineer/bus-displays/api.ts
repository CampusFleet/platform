/**
 * Same-origin client of GET /api/engineer/bus-displays (status list; setup is the developer's, src/components/devices/api.ts).
 * Errors throw Error(body.error).
 * Tests in src/test/bus-display-view.test.ts.
 */
import type { BusDisplaysResponse } from "@/lib/bus-display/shared/api-types";

export const BUS_DISPLAYS_API = "/api/engineer/bus-displays";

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


/** GET the buses of the engineer's campuses with their display, the pinned firmware and the wiring video. */
export async function loadBusDisplays(f: FetchLike = browserFetch): Promise<BusDisplaysResponse> {
  const res = await send(f, BUS_DISPLAYS_API, { method: "GET", cache: "no-store", headers: { Accept: "application/json" } }, OFFLINE_TEXT);
  const body = await readJson(res);
  if (!res.ok || !body || body.success !== true || !Array.isArray(body.buses)) throw apiError(body, LOAD_FAILED_TEXT);
  return body as unknown as BusDisplaysResponse;
}
