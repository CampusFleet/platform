export const GITHUB_ORG = "CampusFleet";
export const MOBILE_REPO = "campusfleet-mobile";
export const DESKTOP_REPO = "campusfleet-desktop";

export const MOBILE_RELEASES_URL = `https://github.com/${GITHUB_ORG}/${MOBILE_REPO}/releases/latest`;
export const DESKTOP_RELEASES_URL = `https://github.com/${GITHUB_ORG}/${DESKTOP_REPO}/releases/latest`;

export type DownloadRepo = typeof MOBILE_REPO | typeof DESKTOP_REPO;
export type PlatformOs = "android" | "ios" | "windows" | "macos" | "linux" | "unknown";

export interface DownloadAsset {
  name: string;
  url: string;
  sizeBytes: number | null;
  label: string;
}

export interface PlatformReleaseInfo {
  tagName: string | null;
  publishedAt: string | null;
  fallbackUrl: string;
  assets: DownloadAsset[];
}

const testFlight = (raw: string | undefined) => {
  const v = raw?.trim() || "";
  return /^https:\/\/testflight\.apple\.com\/join\/[A-Za-z0-9]+$/.test(v) ? v : null;
};
export const TESTFLIGHT_URL = testFlight(process.env.NEXT_PUBLIC_TESTFLIGHT_URL);
export const TESTFLIGHT_URL_STAFF = testFlight(process.env.NEXT_PUBLIC_TESTFLIGHT_URL_STAFF);

/**
 * Two phone apps from one codebase (campusfleet-mobile app.config.ts): CampusFleet for students and teachers,
 * CampusFleet Staff for crew and transport/admin roles. Desktop is one app for every role.
 */
export type MobileApp = "student" | "staff";
export const STAFF_APK = "CampusFleet-Staff.apk";
export const STUDENT_APK = "CampusFleet.apk";
export const parseMobileApp = (raw: string | null | undefined): MobileApp => (raw === "staff" ? "staff" : "student");

export interface DownloadsCatalog {
  /** CampusFleet (students, teachers). */
  android: PlatformReleaseInfo;
  /** CampusFleet Staff (crew, transport and admin roles). */
  androidStaff: PlatformReleaseInfo;
  windows: PlatformReleaseInfo;
  macos: PlatformReleaseInfo;
  linux: PlatformReleaseInfo;
  iosTestFlightUrl: string | null;
  iosTestFlightUrlStaff: string | null;
  fetchedAt: string;
}

interface GitHubReleaseAsset {
  name?: unknown;
  browser_download_url?: unknown;
  size?: unknown;
  state?: unknown;
}

interface GitHubReleasePayload {
  tag_name?: unknown;
  published_at?: unknown;
  draft?: unknown;
  prerelease?: unknown;
  assets?: unknown;
}

const ALLOWED_DOWNLOAD_RE = /^https:\/\/github\.com\/CampusFleet\/(campusfleet-mobile|campusfleet-desktop)\/releases\/download\/[^\s"'<>]+$/;

export function isAllowedDownloadUrl(repo: DownloadRepo, url: unknown): url is string {
  if (typeof url !== "string") return false;
  const expectedPrefix = `https://github.com/${GITHUB_ORG}/${repo}/releases/download/`;
  return url.startsWith(expectedPrefix) && ALLOWED_DOWNLOAD_RE.test(url);
}

/**
 * Pure OS detector for client-side download recommendations.
 * Checks Android before Linux (Android UAs contain "Linux") and handles iPadOS
 * desktop-mode UAs via maxTouchPoints.
 */
export function detectOs(userAgent: string, platformHint?: string | null, maxTouchPoints = 0): PlatformOs {
  const ua = (userAgent || "").toLowerCase();
  const hint = (platformHint || "").toLowerCase();

  if (hint.includes("android") || ua.includes("android")) return "android";
  if (hint.includes("ios") || /iphone|ipad|ipod/.test(ua)) return "ios";
  if ((hint.includes("mac") || ua.includes("macintosh")) && maxTouchPoints > 1) return "ios";
  if (hint.includes("win") || ua.includes("windows")) return "windows";
  if (hint.includes("mac") || ua.includes("mac os x") || ua.includes("macintosh") || hint.includes("darwin")) return "macos";
  if (ua.includes("cros")) return "unknown";
  if (hint.includes("linux") || ua.includes("linux") || ua.includes("x11")) return "linux";
  return "unknown";
}

export function formatBytes(bytes: number | null): string | null {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) return null;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function validAssets(repo: DownloadRepo, raw: GitHubReleasePayload | null): Array<{ name: string; url: string; sizeBytes: number | null }> {
  if (!raw || raw.draft === true || raw.prerelease === true || !Array.isArray(raw.assets)) return [];
  const out: Array<{ name: string; url: string; sizeBytes: number | null }> = [];
  for (const item of raw.assets as GitHubReleaseAsset[]) {
    if (!item || typeof item !== "object") continue;
    if (typeof item.state === "string" && item.state !== "uploaded") continue;
    if (typeof item.name !== "string" || !item.name.trim()) continue;
    if (!isAllowedDownloadUrl(repo, item.browser_download_url)) continue;
    const sizeBytes = typeof item.size === "number" && Number.isFinite(item.size) && item.size > 0 ? item.size : null;
    out.push({ name: item.name, url: item.browser_download_url, sizeBytes });
  }
  return out;
}

function metaFromRelease(raw: GitHubReleasePayload | null): { tagName: string | null; publishedAt: string | null } {
  if (!raw || raw.draft === true || raw.prerelease === true) return { tagName: null, publishedAt: null };
  const tagName = typeof raw.tag_name === "string" && raw.tag_name.trim() ? raw.tag_name.trim() : null;
  const publishedAt = typeof raw.published_at === "string" && raw.published_at.trim() ? raw.published_at.trim() : null;
  return { tagName, publishedAt };
}

function macLabel(name: string, ext: ".dmg" | ".zip"): string {
  const lower = name.toLowerCase();
  if (lower.includes("arm64") || lower.includes("aarch64")) return `Download for Apple Silicon (${ext})`;
  if (lower.includes("x64") || lower.includes("intel") || lower.includes("x86_64")) return `Download for Intel Mac (${ext})`;
  if (lower.includes("universal")) return `Download Universal (${ext})`;
  return `Download for macOS (${ext})`;
}

function winLabel(name: string): string {
  const lower = name.toLowerCase();
  if (lower.includes("arm64")) return "Download for Windows ARM64 (.exe)";
  if (lower.includes("x64") || lower.includes("amd64")) return "Download for Windows (.exe)";
  return "Download installer (.exe)";
}

function linuxLabel(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith(".deb")) return "Download Debian package (.deb)";
  if (lower.includes("arm64") || lower.includes("aarch64")) return "Download ARM64 (.AppImage)";
  return "Download AppImage (.AppImage)";
}

function androidLabel(name: string): string {
  if (name === STAFF_APK) return "Download CampusFleet Staff APK";
  if (name === STUDENT_APK) return "Download CampusFleet APK";
  return "Download Android APK";
}
function makePlatformInfo(
  meta: { tagName: string | null; publishedAt: string | null },
  fallbackUrl: string,
  assets: DownloadAsset[],
): PlatformReleaseInfo {
  return {
    tagName: assets.length > 0 ? meta.tagName : null,
    publishedAt: assets.length > 0 ? meta.publishedAt : null,
    fallbackUrl,
    assets,
  };
}

/** Pure builder turning raw GitHub release JSON payloads into verified download entries. */
export function buildDownloadsCatalog(
  mobileRelease: GitHubReleasePayload | null,
  desktopRelease: GitHubReleasePayload | null,
  fetchedAt: string = new Date().toISOString(),
): DownloadsCatalog {
  const mobileMeta = metaFromRelease(mobileRelease);
  const mobileAssets = validAssets(MOBILE_REPO, mobileRelease);
  const apks = mobileAssets.filter((a) => a.name.toLowerCase().endsWith(".apk"));
  const androidAssets: DownloadAsset[] = apks
    .filter((a) => a.name !== STAFF_APK)
    .sort((a, b) => Number(b.name === STUDENT_APK) - Number(a.name === STUDENT_APK))
    .map((a) => ({ ...a, label: androidLabel(a.name) }));
  const androidStaffAssets: DownloadAsset[] = apks.filter((a) => a.name === STAFF_APK).map((a) => ({ ...a, label: androidLabel(a.name) }));

  const desktopMeta = metaFromRelease(desktopRelease);
  const desktopAssets = validAssets(DESKTOP_REPO, desktopRelease);

  const windowsAssets: DownloadAsset[] = desktopAssets
    .filter((a) => a.name.toLowerCase().endsWith(".exe"))
    .sort((a, b) => Number(b.name.toLowerCase().includes("x64")) - Number(a.name.toLowerCase().includes("x64")))
    .map((a) => ({ ...a, label: winLabel(a.name) }));

  const macDmg = desktopAssets
    .filter((a) => a.name.toLowerCase().endsWith(".dmg"))
    .sort((a, b) => Number(b.name.toLowerCase().includes("arm64")) - Number(a.name.toLowerCase().includes("arm64")))
    .map((a) => ({ ...a, label: macLabel(a.name, ".dmg") }));

  const macZip = desktopAssets
    .filter((a) => {
      const lower = a.name.toLowerCase();
      return lower.endsWith(".zip") && (lower.includes("mac") || lower.includes("darwin") || lower.includes("arm64") || lower.includes("universal"));
    })
    .map((a) => ({ ...a, label: macLabel(a.name, ".zip") }));

  const macosAssets = macDmg.length > 0 ? macDmg : macZip;

  const linuxAppImage = desktopAssets
    .filter((a) => a.name.toLowerCase().endsWith(".appimage"))
    .map((a) => ({ ...a, label: linuxLabel(a.name) }));
  const linuxDeb = desktopAssets
    .filter((a) => a.name.toLowerCase().endsWith(".deb"))
    .map((a) => ({ ...a, label: linuxLabel(a.name) }));
  const linuxAssets = [...linuxAppImage, ...linuxDeb];

  return {
    android: makePlatformInfo(mobileMeta, MOBILE_RELEASES_URL, androidAssets),
    androidStaff: makePlatformInfo(mobileMeta, MOBILE_RELEASES_URL, androidStaffAssets),
    windows: makePlatformInfo(desktopMeta, DESKTOP_RELEASES_URL, windowsAssets),
    macos: makePlatformInfo(desktopMeta, DESKTOP_RELEASES_URL, macosAssets),
    linux: makePlatformInfo(desktopMeta, DESKTOP_RELEASES_URL, linuxAssets),
    iosTestFlightUrl: TESTFLIGHT_URL,
    iosTestFlightUrlStaff: TESTFLIGHT_URL_STAFF,
    fetchedAt,
  };
}

async function fetchLatestReleaseJson(repo: DownloadRepo): Promise<GitHubReleasePayload | null> {
  try {
    const res = await fetch(`https://api.github.com/repos/${GITHUB_ORG}/${repo}/releases/latest`, {
      headers: {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "CampusFleet-Web",
      },
      next: { revalidate: 300 },
      signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok) return null;
    const data: unknown = await res.json();
    if (!data || typeof data !== "object") return null;
    return data as GitHubReleasePayload;
  } catch {
    return null;
  }
}

/** Server-side fetcher cached for 5 minutes to avoid client GitHub API rate limits. */
export async function fetchLatestDownloads(): Promise<DownloadsCatalog> {
  const [mobile, desktop] = await Promise.all([
    fetchLatestReleaseJson(MOBILE_REPO),
    fetchLatestReleaseJson(DESKTOP_REPO),
  ]);
  return buildDownloadsCatalog(mobile, desktop);
}

/** Phones get two apps; desktops get one app for every role. */
export const isPhoneOs = (os: PlatformOs): os is "android" | "ios" => os === "android" || os === "ios";

/** The phone app to recommend: students and teachers use CampusFleet, every other role CampusFleet Staff. Null when signed out. */
export function recommendedMobileApp(role: string | null | undefined): MobileApp | null {
  if (!role) return null;
  const r = role.toLowerCase();
  return r === "student" || r === "teacher" ? "student" : "staff";
}
