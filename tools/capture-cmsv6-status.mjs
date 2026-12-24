#!/usr/bin/env node
/**
 * Save one raw Lagaam CMSV6 getDeviceStatus reply to a fixture file, to confirm the fuel / odometer / ignition
 * units in src/lib/mdvr/cmsv6.ts (CMSV6_FUEL_UNITS) against the first bus with a fuel sensor.
 *
 * Usage (developer machine, view-only Lagaam account):
 *   CMSV6_BASE_URL=... CMSV6_USER=... CMSV6_PASSWORD=... \
 *     node tools/capture-cmsv6-status.mjs <deviceId> [--out src/test/fixtures/cmsv6-status.captured.json] [--keep-coords]
 *
 * - Reads CMSV6_* from the environment at run time; never prints them.
 * - The session id (jsession) is never written or printed. Coordinates are rounded to ~1 km unless --keep-coords.
 * - Writes only the `status` rows of the reply. Review the file before committing it.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const args = process.argv.slice(2);
const deviceId = args.find((a) => !a.startsWith("--"));
const outIdx = args.indexOf("--out");
const out = resolve(outIdx >= 0 && args[outIdx + 1] ? args[outIdx + 1] : "src/test/fixtures/cmsv6-status.captured.json");
const keepCoords = args.includes("--keep-coords");

const base = (process.env.CMSV6_BASE_URL || "").replace(/\/$/, "");
const account = process.env.CMSV6_USER || "";
const password = process.env.CMSV6_PASSWORD || "";
if (!deviceId || !/^[A-Za-z0-9_-]{1,40}$/.test(deviceId)) {
  console.error("Usage: node tools/capture-cmsv6-status.mjs <deviceId> [--out file] [--keep-coords]");
  process.exit(2);
}
if (!base || !account || !password) {
  console.error("Set CMSV6_BASE_URL, CMSV6_USER and CMSV6_PASSWORD in the environment (values are not printed).");
  process.exit(2);
}

async function post(action, params) {
  const res = await fetch(`${base}/StandardApiAction_${action}.action`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`${action}: HTTP ${res.status}`);
  return res.json();
}

const SECRET_KEYS = /jsession|password|token|session/i;
const COORD_KEYS = new Set(["lat", "lng", "mlat", "mlng", "jd", "wd"]);
function redact(value) {
  if (Array.isArray(value)) return value.map(redact);
  if (!value || typeof value !== "object") return value;
  const outObj = {};
  for (const [k, v] of Object.entries(value)) {
    if (SECRET_KEYS.test(k)) continue;
    if (!keepCoords && COORD_KEYS.has(k)) {
      const n = Number(v);
      // Raw lat/lng are 1e6-scaled integers; map coordinates are decimal strings. Keep the type, drop precision.
      outObj[k] = Number.isFinite(n) ? (Math.abs(n) > 1000 ? Math.round(n / 10_000) * 10_000 : String(Math.round(n * 100) / 100)) : v;
      continue;
    }
    if (k === "ps") continue; // reverse-geocoded address
    outObj[k] = redact(v);
  }
  return outObj;
}

try {
  const login = await post("login", { account, password });
  if (login.result !== 0 || !login.jsession) throw new Error(`login failed (result ${login.result})`);
  const reply = await post("getDeviceStatus", { jsession: login.jsession, devIdno: deviceId, toMap: 1, language: "en" });
  if (reply.result !== 0) throw new Error(`getDeviceStatus failed (result ${reply.result})`);
  const fixture = {
    capturedAt: new Date().toISOString(),
    note: "Raw getDeviceStatus rows (redacted). Check yl (1/100 L), lc (m) and s1 bit 1 (ACC) against the bus dashboard.",
    status: redact(reply.status || []),
  };
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(fixture, null, 2) + "\n");
  const row = (reply.status || [])[0] || {};
  console.log(`Saved ${fixture.status.length} status row(s) to ${out}`);
  console.log(`Fields present: yl=${"yl" in row} lc=${"lc" in row} s1=${"s1" in row} viceYl=${"viceYl" in row}`);
} catch (e) {
  console.error("Capture failed:", e instanceof Error ? e.message : String(e));
  process.exit(1);
}
