/**
 * Removes secrets and large data before an error is stored (pure, client- and server-safe;
 * tests in src/test/error-inbox.test.ts). Applied to request queries, bodies, log lines and extras.
 *
 * - Keys that look like secrets (password, otp, code, token, secret, key, signature, cookie,
 *   authorization, session) → "[removed]".
 * - Images and long base64 → "[image 68 KB]" / "[data 12 KB]".
 * - JWTs, Bearer tokens and long hex/base64 strings inside text → "[removed]".
 * - Strings over 2000 characters are cut; objects are kept 6 levels deep and 50 items wide.
 */
const SECRET_KEY = /(pass(word)?|otp|^code$|token|secret|api[-_]?key|private[-_]?key|signature|cookie|authorization|session|^key$|credential)/i;

export function scrubText(text: string): string {
  return text
    .replace(/data:image\/[a-z+]+;base64,[A-Za-z0-9+/=]+/g, (m) => `[image ${Math.round((m.length * 3) / 4 / 1024)} KB]`)
    .replace(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, "[removed]")
    .replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, "$1 [removed]")
    .replace(/([?&](?:token|key|secret|signature|code|otp|password)=)[^&\s"']+/gi, "$1[removed]")
    .replace(/(\/inter-campus\/rsvp\?[^&\s"']*\bt=)[^&\s"']+/gi, "$1[removed]")
    .replace(/\b[A-Za-z0-9+/]{120,}={0,2}/g, (m) => `[data ${Math.round((m.length * 3) / 4 / 1024)} KB]`);
}

export function redactValue(value: unknown, depth = 0): unknown {
  if (value == null) return value;
  if (typeof value === "string") {
    const s = scrubText(value);
    return s.length > 2000 ? `${s.slice(0, 2000)}… [${s.length - 2000} more characters]` : s;
  }
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (depth >= 6) return "[too deep]";
  if (Array.isArray(value)) {
    const out = value.slice(0, 50).map((v) => redactValue(v, depth + 1));
    if (value.length > 50) out.push(`[${value.length - 50} more items]`);
    return out;
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    let n = 0;
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (n++ >= 50) {
        out["…"] = "[more keys]";
        break;
      }
      out[k] = SECRET_KEY.test(k) ? "[removed]" : redactValue(v, depth + 1);
    }
    return out;
  }
  return String(value);
}

/** Query string with secret parameters removed, e.g. "date=2026-12-12&token=[removed]". */
export function redactQuery(search: string): string {
  const q = search.startsWith("?") ? search.slice(1) : search;
  if (!q) return "";
  return q
    .split("&")
    .map((pair) => {
      const [k, ...rest] = pair.split("=");
      return SECRET_KEY.test(decodeURIComponent(k || "")) ? `${k}=[removed]` : `${k}=${scrubText(rest.join("="))}`;
    })
    .join("&")
    .slice(0, 1000);
}
