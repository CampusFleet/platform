/**
 * Push endpoints are URLs the server will POST to, so only the browser push services are accepted
 * (prevents using /api/push/subscribe to make the server call arbitrary hosts).
 */
const PUSH_HOST_SUFFIXES = [
  "fcm.googleapis.com", // Chrome, Edge (Android), Samsung Internet, Opera
  "android.googleapis.com", // older Chrome
  "push.services.mozilla.com", // Firefox
  "push.apple.com", // Safari / iOS home-screen apps
  "notify.windows.com", // Edge on Windows
];

export function isAllowedPushEndpoint(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
  const host = url.hostname.toLowerCase();
  return PUSH_HOST_SUFFIXES.some((s) => host === s || host.endsWith(`.${s}`));
}
