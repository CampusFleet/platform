/**
 * Over-the-air updates for the phone apps (Expo Updates protocol v1). Pure parts (choosing an update, building the
 * multipart response) are exported for tests (src/test/ota-manifest.test.ts).
 *
 * The update list lives in the mobile repo's GitHub Release "ota-index" (asset index.json), written by CI
 * (campusfleet-mobile scripts/ota-index.mjs). Update files are GitHub Release assets too, so phones download them
 * from GitHub, not from Vercel. The index is cached here for 60 s.
 */
export const OTA_INDEX_URL = "https://github.com/CampusFleet/campusfleet-mobile/releases/download/ota-index/index.json";

export interface OtaUpdate {
  id: string;
  app: string;
  platform: string;
  runtimeVersion: string;
  createdAt: string;
  manifest: string;
  signature?: string | null;
  disabled?: boolean;
}
export interface OtaIndex {
  updates: OtaUpdate[];
}

export type OtaChoice =
  | { kind: "update"; update: OtaUpdate }
  /** Only disabled updates for this runtime: phones must drop what they downloaded. */
  | { kind: "rollback"; at: string }
  | { kind: "none" };

export function chooseUpdate(index: OtaIndex | null, app: string, platform: string, runtimeVersion: string): OtaChoice {
  const forRuntime = (index?.updates || []).filter((u) => u.app === app && u.platform === platform && u.runtimeVersion === runtimeVersion);
  const live = forRuntime.find((u) => !u.disabled);
  if (live) return { kind: "update", update: live };
  if (forRuntime.length) return { kind: "rollback", at: forRuntime[0].createdAt };
  return { kind: "none" };
}

/** multipart/mixed body with one part (manifest or directive). */
export function multipart(name: "manifest" | "directive", json: string, signatureHeader: string | null, boundary: string): string {
  const head = [`--${boundary}`, `content-disposition: form-data; name="${name}"`, "content-type: application/json; charset=utf-8"];
  if (signatureHeader) head.push(`expo-signature: ${signatureHeader}`);
  return `${head.join("\r\n")}\r\n\r\n${json}\r\n--${boundary}--\r\n`;
}

export const signatureHeader = (sig: string) => `sig="${sig}", keyid="main"`;

let cache: { at: number; index: OtaIndex | null } | null = null;
export async function loadIndex(now = Date.now()): Promise<OtaIndex | null> {
  if (cache && now - cache.at < 60_000) return cache.index;
  try {
    const res = await fetch(OTA_INDEX_URL, { redirect: "follow", cache: "no-store", signal: AbortSignal.timeout(8000) });
    const index = res.ok ? ((await res.json()) as OtaIndex) : null;
    cache = { at: now, index: index && Array.isArray(index.updates) ? index : null };
  } catch {
    cache = { at: now, index: cache?.index ?? null }; // keep serving the last good index
  }
  return cache.index;
}
