import { readTransportSettings } from "@/lib/settings/transport-settings";
import { cacheDel, cacheGet, cacheSet } from "@/lib/redis";
/**
 * Student trust score settings (docs/STUDENT_TRUST.md "Settings"): `transport_settings.trust_score` jsonb per campus
 * (a campus without its own row uses the shared default row). Missing or invalid values fall back to the defaults.
 * Server-only for `trustSettingsFor`; the rest is pure.
 */

export const TRUST_KINDS = ["RFID_REPEAT_TAP", "WRONG_BUS", "FAKE_GPS", "DOOR_CODE_FAR", "ID_MISMATCH", "FACE_SPOOF"] as const;
export type TrustKind = (typeof TRUST_KINDS)[number];

export interface TrustSettings {
  windowDays: number;
  watchBelow: number;
  contactBelow: number;
  points: Record<TrustKind, number>;
}

export const DEFAULT_TRUST_SETTINGS: Readonly<TrustSettings> = Object.freeze({
  windowDays: 90,
  watchBelow: 80,
  contactBelow: 50,
  points: Object.freeze({ RFID_REPEAT_TAP: 5, WRONG_BUS: 5, FAKE_GPS: 15, DOOR_CODE_FAR: 15, ID_MISMATCH: 20, FACE_SPOOF: 25 }) as Record<TrustKind, number>,
});

export const TRUST_LIMITS = { windowDays: { min: 7, max: 365 }, points: { min: 0, max: 100 }, threshold: { max: 100 } } as const;

const SETTINGS_TTL_S = 60;
const settingsKey = (campusId: string | null) => `trust:settings:${campusId || "default"}`;

export const isTrustKind = (v: unknown): v is TrustKind => typeof v === "string" && (TRUST_KINDS as readonly string[]).includes(v);

const intIn = (v: unknown, min: number, max: number): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isInteger(n) && n >= min && n <= max ? n : null;
};

const copyDefaults = (): TrustSettings => ({ ...DEFAULT_TRUST_SETTINGS, points: { ...DEFAULT_TRUST_SETTINGS.points } });

/**
 * Settings from a stored value. Each invalid field falls back to its default (windowDays 7–365, points 0–100 each);
 * the thresholds fall back together unless 0 < contactBelow < watchBelow ≤ 100.
 */
export function normalizeTrustSettings(raw: unknown): TrustSettings {
  const out = copyDefaults();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  const r = raw as Record<string, unknown>;
  out.windowDays = intIn(r.windowDays, TRUST_LIMITS.windowDays.min, TRUST_LIMITS.windowDays.max) ?? out.windowDays;
  const watch = intIn(r.watchBelow, 1, TRUST_LIMITS.threshold.max);
  const contact = intIn(r.contactBelow, 1, TRUST_LIMITS.threshold.max);
  if (watch != null && contact != null && contact < watch) {
    out.watchBelow = watch;
    out.contactBelow = contact;
  }
  const pts = r.points && typeof r.points === "object" && !Array.isArray(r.points) ? (r.points as Record<string, unknown>) : {};
  for (const k of TRUST_KINDS) out.points[k] = intIn(pts[k], TRUST_LIMITS.points.min, TRUST_LIMITS.points.max) ?? out.points[k];
  return out;
}

/** The campus's settings (cached 60 s in Redis `trust:settings:<campus>`). Never throws: defaults on any error. */
export async function trustSettingsFor(campusId: string | null): Promise<TrustSettings> {
  const key = settingsKey(campusId);
  const hit = await cacheGet<unknown>(key).catch(() => null);
  if (hit) return normalizeTrustSettings(hit);
  try {
    const row = await readTransportSettings<{ trust_score: unknown }>("trust_score", campusId);
    const settings = normalizeTrustSettings(row?.trust_score ?? null);
    await cacheSet(key, settings, SETTINGS_TTL_S, false).catch(() => false);
    return settings;
  } catch {
    return copyDefaults();
  }
}

/** After a settings change (PATCH /api/transport-admin/trust-settings). */
export async function forgetTrustSettings(campusId: string | null): Promise<void> {
  await cacheDel(settingsKey(campusId)).catch(() => false);
}
