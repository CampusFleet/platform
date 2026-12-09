/**
 * Browser side of Web Push. Server: /api/push/subscribe, /api/push/public-key; display: public/sw.js.
 * iPhone/iPad: push only works in the app added to the Home Screen (iOS 16.4+), never in a Safari tab.
 */

export type PushStatus =
  /** This browser has a subscription and permission is granted. */
  | "on"
  | "off"
  /** The user blocked notifications; only the browser/site settings can undo it. */
  | "blocked"
  /** iPhone/iPad in a Safari tab: install to the Home Screen first. */
  | "needs-install"
  | "unsupported";

export type EnableResult = { ok: true } | { ok: false; status: PushStatus; error?: string };

export function isIos(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

export function isStandalone(): boolean {
  if (typeof window === "undefined") return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  return Boolean(nav.standalone) || window.matchMedia?.("(display-mode: standalone)").matches === true;
}

/** True when this browser can receive Web Push right now. */
export function pushSupported(): boolean {
  if (typeof window === "undefined") return false;
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

/** Permission state, with the iOS "install first" case separated out. */
export function pushPermission(): NotificationPermission | "needs-install" | "unsupported" {
  if (isIos() && !isStandalone()) return "needs-install";
  if (!pushSupported()) return "unsupported";
  return Notification.permission;
}

async function registration(): Promise<ServiceWorkerRegistration> {
  const existing = await navigator.serviceWorker.getRegistration("/");
  if (!existing) await navigator.serviceWorker.register("/sw.js");
  return navigator.serviceWorker.ready;
}

async function existingSubscription(): Promise<PushSubscription | null> {
  const reg = await navigator.serviceWorker.getRegistration("/");
  return reg ? reg.pushManager.getSubscription() : null;
}

/** Current state for this browser (checks the actual subscription). */
export async function getPushStatus(): Promise<PushStatus> {
  const p = pushPermission();
  if (p === "needs-install" || p === "unsupported") return p;
  if (p === "denied") return "blocked";
  if (p !== "granted") return "off";
  try {
    return (await existingSubscription()) ? "on" : "off";
  } catch {
    return "off";
  }
}

/** Public VAPID key from the server (VAPID_PUBLIC_KEY), so there is one env var and it can never be out of sync. */
async function publicKey(): Promise<string | null> {
  try {
    const res = await fetch("/api/push/public-key", { cache: "no-store" });
    const json = (await res.json()) as { key?: string | null };
    return json.key || null;
  } catch {
    return null;
  }
}

function base64UrlToBytes(value: string): Uint8Array {
  const padded = (value + "=".repeat((4 - (value.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function sameKey(sub: PushSubscription, key: Uint8Array): boolean {
  const current = sub.options?.applicationServerKey;
  if (!current) return true;
  const a = new Uint8Array(current);
  return a.length === key.length && a.every((b, i) => b === key[i]);
}

/**
 * Turn on push for this browser. Call it straight from a tap/click handler: browsers (Safari above all)
 * only show the permission prompt during a user gesture, so the permission request comes first.
 */
export async function enablePush(): Promise<EnableResult> {
  const p = pushPermission();
  if (p === "needs-install" || p === "unsupported") return { ok: false, status: p };
  if (p === "denied") return { ok: false, status: "blocked" };

  const permission = p === "granted" ? p : await Notification.requestPermission();
  if (permission === "denied") return { ok: false, status: "blocked" };
  if (permission !== "granted") return { ok: false, status: "off" };

  try {
    const key = await publicKey();
    if (!key) return { ok: false, status: "off", error: "Phone notifications are not set up yet." };
    const appKey = base64UrlToBytes(key);
    const reg = await registration();
    let sub = await reg.pushManager.getSubscription();
    if (sub && !sameKey(sub, appKey)) {
      await sub.unsubscribe();
      sub = null;
    }
    if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: appKey as BufferSource });

    const res = await fetch("/api/push/subscribe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(sub.toJSON()),
    });
    const json = (await res.json().catch(() => ({}))) as { success?: boolean; error?: string };
    if (!res.ok || !json.success) return { ok: false, status: "off", error: json.error || "Could not turn on notifications." };
    return { ok: true };
  } catch {
    return { ok: false, status: "off", error: "Could not turn on notifications on this phone." };
  }
}

/** Turn off push for this browser (server row first, then the browser subscription). */
export async function disablePush(): Promise<{ ok: boolean; error?: string }> {
  try {
    const sub = await existingSubscription();
    if (!sub) return { ok: true };
    const res = await fetch("/api/push/subscribe", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint: sub.endpoint }),
    });
    await sub.unsubscribe();
    return res.ok ? { ok: true } : { ok: false, error: "Turned off here, but the server did not confirm." };
  } catch {
    return { ok: false, error: "Could not turn off notifications." };
  }
}

/** Words for the status, shared by Settings and the prompt card. */
export const PUSH_STATUS_LABEL: Record<PushStatus, string> = {
  on: "On",
  off: "Off",
  blocked: "Blocked in browser settings",
  "needs-install": "Install the app first on iPhone",
  unsupported: "Not supported in this browser",
};
