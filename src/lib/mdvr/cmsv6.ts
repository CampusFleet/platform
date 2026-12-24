/**
 * Lagaam CMSV6 Open API client (server-only). Reference: docs/cmsv6-web-api.html.
 *
 * Env: CMSV6_BASE_URL (https://fleet.lagaam.in), CMSV6_USER, CMSV6_PASSWORD. Use a view-only account.
 * - Credentials are sent as a POST form body (never in a URL that may be logged).
 * - The session (jsession) is cached in Redis for 20 min and renewed when the server reports
 *   "session does not exist" (result 5).
 * - Live video: the HTTPS HLS port is 16604 (6604 is plain HTTP and is blocked in an HTTPS page).
 * - Snapshots download from the media port 6611 over HTTP, server-side only.
 */
import { cacheDel, cacheGet, cacheSet } from "@/lib/redis";

const SESSION_KEY = "cmsv6:jsession";
const SESSION_TTL_S = 20 * 60;

export type Cmsv6Error = Error & { cmsv6: true };
const cmsv6Error = (message: string): Cmsv6Error => Object.assign(new Error(message), { cmsv6: true as const });
export const isCmsv6Error = (e: unknown): e is Cmsv6Error => e instanceof Error && (e as Cmsv6Error).cmsv6 === true;

function config() {
  const base = (process.env.CMSV6_BASE_URL || "").replace(/\/$/, "");
  const user = process.env.CMSV6_USER || "";
  const password = process.env.CMSV6_PASSWORD || "";
  if (!base || !user || !password) throw cmsv6Error("Lagaam (CMSV6) is not configured: set CMSV6_BASE_URL, CMSV6_USER, CMSV6_PASSWORD.");
  let host: string;
  try {
    host = new URL(base).hostname;
  } catch {
    throw cmsv6Error("CMSV6_BASE_URL is not a valid URL (expected https://fleet.lagaam.in).");
  }
  return { base, user, password, host };
}

export const isCmsv6Configured = () => Boolean(process.env.CMSV6_BASE_URL && process.env.CMSV6_USER && process.env.CMSV6_PASSWORD);

async function post(action: string, params: Record<string, string | number | undefined>, timeoutMs = 10_000) {
  const { base } = config();
  const body = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") body.set(k, String(v));
  let res: Response;
  try {
    res = await fetch(`${base}/StandardApiAction_${action}.action`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    // Network-level failure: name the cause (DNS, refused, TLS, timeout) so it can be fixed.
    const err = e as Error & { cause?: { code?: string; message?: string } };
    const why = err.name === "TimeoutError" ? `timed out after ${timeoutMs / 1000}s` : err.cause?.code || err.cause?.message || err.message;
    console.error(`[cmsv6] ${action} network error:`, why);
    const host = new URL(base).hostname;
    throw cmsv6Error(why === "ENOTFOUND" ? `Server name "${host}" not found. Check CMSV6_BASE_URL in Vercel (expected fleet.lagaam.in).` : `Lagaam (${host}) did not answer (${why}).`);
  }
  if (!res.ok) throw cmsv6Error(`Lagaam ${action}: HTTP ${res.status}`);
  const text = await res.text();
  try {
    return JSON.parse(text) as Record<string, any>;
  } catch {
    console.error(`[cmsv6] ${action} non-JSON reply (HTTP ${res.status}, ${text.length} bytes)`);
    throw cmsv6Error(`Lagaam sent an unexpected reply to ${action} (not JSON).`);
  }
}

const ERRORS: Record<number, string> = {
  1: "Lagaam username or password is wrong",
  2: "Lagaam username or password is wrong",
  3: "Lagaam account is disabled",
  4: "Lagaam account has expired",
  5: "Lagaam session expired",
  7: "Lagaam rejected the request parameters",
  8: "Lagaam account has no permission for this",
  32: "The recorder is offline: the bus is switched off or has no 4G signal",
};

async function login(): Promise<string> {
  const { user, password } = config();
  const r = await post("login", { account: user, password });
  if (r.result !== 0 || !r.jsession) throw cmsv6Error(ERRORS[r.result] || `Lagaam login failed (${r.result})`);
  await cacheSet(SESSION_KEY, r.jsession, SESSION_TTL_S);
  return r.jsession as string;
}

export async function getSession(): Promise<string> {
  return (await cacheGet<string>(SESSION_KEY)) || login();
}

/** Call an action with the cached session; log in again once if the session expired. */
async function call(action: string, params: Record<string, string | number | undefined> = {}, timeoutMs?: number) {
  let jsession = await getSession();
  let r = await post(action, { jsession, ...params }, timeoutMs);
  if (r.result === 5) {
    await cacheDel(SESSION_KEY);
    jsession = await login();
    r = await post(action, { jsession, ...params }, timeoutMs);
  }
  if (r.result !== 0) throw cmsv6Error(ERRORS[r.result] || `CMSV6 ${action} failed (${r.result})`);
  return { r, jsession };
}

export interface Cmsv6Vehicle {
  vehicleId: number;
  plate: string;
  deviceId: string;
  /** Channel names as set in Lagaam, in channel order (index 0 = first camera input). */
  channels: string[];
  supportsCapture: boolean;
}
/** Lagaam `cc` = channel count, `cn` = comma-separated names. A channel without a name gets "Channel N". */
export function parseChannels(count: unknown, names: unknown): string[] {
  const list = String(names ?? "").split(",").map((n) => n.trim());
  const n = Math.max(Number(count) || 0, list.filter(Boolean).length);
  return Array.from({ length: Math.min(n, 16) }, (_, i) => list[i] || `Channel ${i + 1}`);
}

/** Vehicles (and their recorders) visible to the account. */
export async function listVehicles(): Promise<Cmsv6Vehicle[]> {
  const { r } = await call("queryUserVehicle", { language: "en" });
  const out: Cmsv6Vehicle[] = [];
  for (const v of (r.vehicles || []) as any[]) {
    for (const d of (v.dl || []) as any[]) {
      out.push({
        vehicleId: Number(v.id),
        plate: String(v.nm || ""),
        deviceId: String(d.id || ""),
        channels: parseChannels(d.cc, d.cn),
        supportsCapture: Boolean(Number(d.md || 0) & (1 << 5)),
      });
    }
  }
  return out.filter((v) => v.deviceId);
}

export interface Cmsv6Status {
  deviceId: string;
  online: boolean;
  latitude: number | null;
  longitude: number | null;
  speedKmh: number;
  headingDeg: number;
  satellites: number | null;
  gpsTime: string | null;
  network: string | null;
  /** Fuel in the tank (litres); null = no fuel sensor fitted or no reading. */
  fuelLitres: number | null;
  /** Recorder odometer (km); null when the recorder sends none. */
  odometerKm: number | null;
  /** Ignition (ACC) from the status bits; null when the recorder sends no status. */
  engineOn: boolean | null;
}

const NET = ["3G", "WiFi", "Wired", "4G", "5G"];

/**
 * Units of the getDeviceStatus fuel / mileage / ignition fields. Source: docs/cmsv6-web-api.html "Get Device
 * Status" (`yl` "Fuel Unit: L, you must first use divided by 100", `lc` "mileage Unit: m", `s1` "Status 1, see
 * Device Status Desc") and the standard CMSV6 status table (s1 bit 0 = GPS valid, bit 1 = ACC on). The doc's
 * example (`s1: 805310851`, `sp: 540`) has bit 1 set on a moving bus, which fits.
 * The secondary tank (`viceYl`) is not read.
 * TODO confirm against first bus with a sensor (tools/capture-cmsv6-status.mjs saves one raw reply).
 */
export const CMSV6_FUEL_UNITS = Object.freeze({
  /** `yl` is in 1/100 litre. */
  fuelPerLitre: 100,
  /** `lc` is in metres. */
  metresPerKm: 1000,
  /** `s1` bit for ACC (ignition) on. */
  accOnMask: 1 << 1,
});

const finite = (v: unknown): number | null => {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/**
 * Fuel, odometer and ignition from one getDeviceStatus row. Missing or odd values become null, never 0:
 * a recorder without a fuel sensor sends `yl: 0` (or nothing), so 0 or less is "no sensor" too.
 */
export function parseFuelFields(s: Record<string, unknown>): Pick<Cmsv6Status, "fuelLitres" | "odometerKm" | "engineOn"> {
  const yl = finite(s.yl);
  const lc = finite(s.lc);
  const s1 = finite(s.s1);
  return {
    fuelLitres: yl != null && yl > 0 ? Math.round((yl / CMSV6_FUEL_UNITS.fuelPerLitre) * 100) / 100 : null,
    odometerKm: lc != null && lc > 0 ? Math.round((lc / CMSV6_FUEL_UNITS.metresPerKm) * 1000) / 1000 : null,
    engineOn: s1 != null && Number.isInteger(s1) ? (s1 & CMSV6_FUEL_UNITS.accOnMask) !== 0 : null,
  };
}

/** Live status of the given recorders. Coordinates converted to Google Maps (toMap=1). */
export async function getStatuses(deviceIds: string[]): Promise<Cmsv6Status[]> {
  if (deviceIds.length === 0) return [];
  const { r } = await call("getDeviceStatus", { devIdno: deviceIds.join(","), toMap: 1, language: "en" });
  return ((r.status || []) as any[]).map((s) => {
    const mlat = Number(s.mlat);
    const mlng = Number(s.mlng);
    const hasMap = Number.isFinite(mlat) && Number.isFinite(mlng) && (mlat !== 0 || mlng !== 0);
    const lat = hasMap ? mlat : Number(s.lat) / 1e6;
    const lng = hasMap ? mlng : Number(s.lng) / 1e6;
    const valid = Number.isFinite(lat) && Number.isFinite(lng) && !(lat === 0 && lng === 0);
    return {
      deviceId: String(s.id),
      online: Number(s.ol) === 1,
      latitude: valid ? lat : null,
      longitude: valid ? lng : null,
      speedKmh: Number(s.sp || 0) / 10,
      headingDeg: Number(s.hx || 0),
      satellites: s.sn != null ? Number(s.sn) : null,
      gpsTime: s.gt ? String(s.gt) : null,
      network: Number.isFinite(Number(s.net)) ? NET[Number(s.net)] ?? null : null,
      ...parseFuelFields(s),
    };
  });
}

/** Per-channel health from the recorder itself (getLoadDeviceInfo). Index 0 = CH1. */
export interface Cmsv6DeviceInfo {
  deviceId: string;
  channelCount: number;
  /** true = camera signal present (VideoLost bit is 0). */
  signal: boolean[];
  /** true = channel is recording to the recorder's disk (Record bit is 1). */
  recording: boolean[];
  diskTotalGb: number | null;
  diskFreeGb: number | null;
  firmware: string | null;
}
/** Bit i of `mask` → flag for channel i (i < count). */
export function bitsToFlags(mask: unknown, count: number): boolean[] {
  const m = Number(mask) || 0;
  return Array.from({ length: count }, (_, i) => ((m >>> i) & 1) === 1);
}
/** Lagaam reports capacity in hundredths of a GB; DiskInfo may be an object or an array of disks. */
function diskTotals(info: unknown): { total: number | null; free: number | null } {
  const disks = (Array.isArray(info) ? info : info && typeof info === "object" ? [info] : []) as any[];
  let total = 0;
  let free = 0;
  let seen = false;
  for (const d of disks) {
    const all = Number(d?.AllVolume);
    const left = Number(d?.LeftVolume);
    if (Number.isFinite(all) && all > 0) {
      seen = true;
      total += all / 100;
      if (Number.isFinite(left) && left >= 0) free += left / 100;
    }
  }
  return seen ? { total: Math.round(total * 10) / 10, free: Math.round(free * 10) / 10 } : { total: null, free: null };
}
/** Channel recording / video-loss state and disk of one online recorder. Returns null when it is offline. */
export async function getDeviceInfo(deviceId: string): Promise<Cmsv6DeviceInfo | null> {
  let r: Record<string, any>;
  try {
    ({ r } = await call("getLoadDeviceInfo", { devIdno: deviceId }));
  } catch (e) {
    // Lagaam answers with an error code for an offline recorder; treat that as "no data", not a failure.
    if (isCmsv6Error(e) && !/password|disabled|expired|permission/i.test(e.message)) return null;
    throw e;
  }
  // The doc shows an array, but Lagaam's server sends a single object for one recorder: accept both.
  const raw = r.devstaus ?? r.devstatus ?? r.devStatus;
  const list: any[] = Array.isArray(raw) ? raw : raw && typeof raw === "object" ? [raw] : [];
  const d = list.find((x) => String(x?.DevIDNO) === deviceId) ?? list[0];
  if (!d) return null;
  const count = Math.min(Math.max(Number(d.ChanNum) || 0, 0), 16);
  const disk = diskTotals(d.DiskInfo);
  return {
    deviceId,
    channelCount: count,
    signal: bitsToFlags(d.VideoLost, count).map((lost) => !lost),
    recording: bitsToFlags(d.Record, count),
    diskTotalGb: disk.total,
    diskFreeGb: disk.free,
    firmware: d.Version ? String(d.Version) : null,
  };
}
export interface Cmsv6Alarm {
  guid: string;
  deviceId: string;
  type: number;
  description: string;
  time: string | null;
  latitude: number | null;
  longitude: number | null;
}

/** Current (real-time) alarms of one recorder. */
export async function getAlarms(deviceId: string): Promise<Cmsv6Alarm[]> {
  const { r } = await call("vehicleAlarm", { DevIDNO: deviceId, toMap: 1 });
  return ((r.alarmlist || r.alarms || []) as any[]).map((a) => ({
    guid: String(a.guid || `${deviceId}-${a.type}-${a.stm || a.time || ""}`),
    deviceId,
    type: Number(a.type || 0),
    description: String(a.desc || a.info || "Recorder alarm"),
    time: a.stm || a.time || a.gt || null,
    latitude: Number(a.lat) ? Number(a.lat) / 1e6 : null,
    longitude: Number(a.lng) ? Number(a.lng) / 1e6 : null,
  }));
}

/** One recorded video file on the recorder's disk (getVideoFileInfo). Times are seconds from local midnight. */
export interface Cmsv6Recording {
  channelIndex: number;
  startS: number;
  endS: number;
  sizeBytes: number;
  alarm: boolean;
  file: string;
  /** Lagaam's HTTPS FLV playback link without the session (jsession=), or null. */
  playbackUrl: string | null;
}
/**
 * Recorded video of one day on the recorder itself (LOC=1, so the recorder must be online).
 * channelIndex -1 = all channels. `date` is YYYY-MM-DD in the recorder's local time (IST).
 */
export async function listRecordings(deviceId: string, date: string, channelIndex = -1): Promise<Cmsv6Recording[]> {
  const [y, m, d] = date.split("-");
  const { r } = await call(
    "getVideoFileInfo",
    { DevIDNO: deviceId, LOC: 1, CHN: channelIndex, YEAR: y, MON: m, DAY: d, RECTYPE: -1, FILEATTR: 2, BEG: 0, END: 86399, ARM1: 0, ARM2: 0, RES: 0, STREAM: -1, STORE: 0 },
    30_000
  );
  const out: Cmsv6Recording[] = [];
  for (const f of (r.files || []) as any[]) {
    const mask = Number(f.chnMask) || 0;
    const chans = mask ? bitsToFlags(mask, 16).flatMap((on, i) => (on ? [i] : [])) : [Number(f.chn) || 0];
    for (const c of chans)
      out.push({
        channelIndex: c,
        startS: Number(f.beg) || 0,
        endS: Number(f.end) || 0,
        sizeBytes: Number(f.len) || 0,
        alarm: Number(f.type) === 1,
        file: String(f.file || ""),
        // Multi-channel files (chnMask) play one channel with PLAYCHN; single-channel files use 0.
        playbackUrl: f.PlaybackUrl ? stripSession(String(f.PlaybackUrl)).replace(/([?&])PLAYCHN=\d+/, `$1PLAYCHN=${mask ? c : 0}`) : null,
      });
  }
  return out.sort((a, b) => a.channelIndex - b.channelIndex || a.startS - b.startS);
}

/** Remove the Lagaam session from a link (so it can be cached or logged). */
export const stripSession = (url: string) => url.replace(/([?&])jsession=[^&]*/i, "$1jsession=");
/**
 * Recorded video for a manager's browser: Lagaam's HTTPS FLV stream (H.265 1080p + AAC sound), starting
 * `offsetS` seconds into the file (PLAYBEG is in milliseconds; checked on Bus 4: 300 000 → +5 min).
 * Contains the session: managers only, never cached.
 */
export async function recordingPlaybackUrl(playbackUrl: string, offsetS: number): Promise<string> {
  const jsession = await getSession();
  const ms = Math.max(0, Math.round(offsetS * 1000));
  const u = playbackUrl.replace(/([?&])jsession=[^&]*/i, `$1jsession=${encodeURIComponent(jsession)}`);
  return /[?&]PLAYBEG=\d+/.test(u) ? u.replace(/([?&])PLAYBEG=\d+/, `$1PLAYBEG=${ms}`) : `${u}&PLAYBEG=${ms}`;
}

/**
 * HTTPS live stream URL for a manager's browser (channel 0 = CH1). stream 1 = sub-stream (low data).
 * Contains the session: give it only to managers, never cache it in a page or log it.
 */
export async function liveHlsUrl(deviceId: string, channelIndex: number, stream: 0 | 1 = 1): Promise<string> {
  const { host } = config();
  const jsession = await getSession();
  return `https://${host}:16604/hls/1_${encodeURIComponent(deviceId)}_${channelIndex}_${stream}.m3u8?jsession=${encodeURIComponent(jsession)}`;
}

/**
 * HTTPS live HTTP-FLV URL (CMSv6 `/3/3`, port 16604, server-only).
 * Starts delivering the first keyframe without waiting for a full 3 s HLS segment to package,
 * allowing callers to grab ~5 frames (~75-95 KB on 1080p) and hang up immediately.
 */
export async function liveFlvUrl(deviceId: string, channelIndex: number, stream: 0 | 1 = 1): Promise<string> {
  const { host } = config();
  const jsession = await getSession();
  return `https://${host}:16604/3/3?AVType=1&jsession=${encodeURIComponent(jsession)}&DevIDNO=${encodeURIComponent(deviceId)}&Channel=${channelIndex}&Stream=${stream}`;
}

export interface HlsProbe {
  /** HTTP status of the playlist (0 = no answer). */
  status: number;
  /** The reply is an HLS playlist (#EXTM3U). */
  playlist: boolean;
  segments: number;
  /** How the playlist names its video parts: "https", "http" (blocked in an https page) or "relative". */
  segmentScheme: "https" | "http" | "relative" | null;
  ms: number;
}
/**
 * Ask Lagaam's HLS server for the playlist from our server (never returns the link or the session).
 * Explains why the built-in player gets no video: not started yet (404), HLS off, or http-only parts.
 */
export async function probeHls(url: string, timeoutMs = 8_000): Promise<HlsProbe> {
  const t0 = Date.now();
  try {
    const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
    const text = (await res.text()).slice(0, 20_000);
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
    const first = lines[0] ?? "";
    return {
      status: res.status,
      playlist: text.startsWith("#EXTM3U"),
      segments: lines.length,
      segmentScheme: !first ? null : first.startsWith("https://") ? "https" : first.startsWith("http://") ? "http" : "relative",
      ms: Date.now() - t0,
    };
  } catch {
    return { status: 0, playlist: false, segments: 0, segmentScheme: null, ms: Date.now() - t0 };
  }
}

/** Is the recorder connected to Lagaam right now? Live video only works while it is. */
export async function isRecorderOnline(deviceId: string): Promise<boolean> {
  const [s] = await getStatuses([deviceId]);
  return Boolean(s?.online);
}

/** "Bus4", "BUS 04", "GEU-4" → 4 (suggestion only; a manager confirms the link). */
export function busNumberFromPlate(plate: string): number | null {
  const m = plate.match(/(\d{1,4})\s*$/) || plate.match(/(\d{1,4})/);
  return m ? Number(m[1]) : null;
}
