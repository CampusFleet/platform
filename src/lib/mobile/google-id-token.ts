/**
 * Verifies a Google ID token from the phone apps' native sign-in (server-only; tests in
 * src/test/google-id-token.test.ts).
 *
 * Checks: signature against Google's public keys (JWKS, cached by jose), issuer accounts.google.com, audience is
 * one of our OAuth clients (GOOGLE_CLIENT_ID, the web client the apps pass as `webClientId`, plus optional
 * GOOGLE_NATIVE_CLIENT_IDS, comma-separated), not expired (60 s clock tolerance), email present and verified.
 */
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";

const GOOGLE_ISSUERS = ["https://accounts.google.com", "accounts.google.com"];
let jwks: JWTVerifyGetKey | null = null;
const googleKeys = () => (jwks ||= createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs")));

export function allowedGoogleAudiences(env: Record<string, string | undefined> = process.env): string[] {
  const list = [env.GOOGLE_CLIENT_ID, ...(env.GOOGLE_NATIVE_CLIENT_IDS || "").split(",")]
    .map((s) => (s || "").trim())
    .filter((s) => /^[\w.-]+\.apps\.googleusercontent\.com$/.test(s));
  return Array.from(new Set(list));
}

export interface GoogleClaims {
  sub: string;
  email: string;
  name: string | null;
  picture: string | null;
}

export type VerifyResult =
  | { ok: true; claims: GoogleClaims }
  | { ok: false; reason: "not_configured" | "invalid" | "email_not_verified" | "wrong_audience" | "expired"; aud?: string };

/** Claims check after the signature is verified (pure). */
export function checkGoogleClaims(payload: Record<string, unknown>): VerifyResult {
  const email = typeof payload.email === "string" ? payload.email.trim().toLowerCase() : "";
  const sub = typeof payload.sub === "string" ? payload.sub : "";
  if (!email || !sub || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, reason: "invalid" };
  if (payload.email_verified !== true && payload.email_verified !== "true") return { ok: false, reason: "email_not_verified" };
  return {
    ok: true,
    claims: {
      sub,
      email,
      name: typeof payload.name === "string" && payload.name.trim() ? payload.name.trim().slice(0, 120) : null,
      picture: typeof payload.picture === "string" && /^https:\/\//.test(payload.picture) ? payload.picture : null,
    },
  };
}

export async function verifyGoogleIdToken(idToken: string, keys: JWTVerifyGetKey = googleKeys()): Promise<VerifyResult> {
  const audience = allowedGoogleAudiences();
  if (!audience.length) return { ok: false, reason: "not_configured" };
  try {
    // Signature, issuer and expiry first; the audience is checked separately so a client mismatch is reported
    // as such (the commonest setup mistake: the app's webClientId is not the server's GOOGLE_CLIENT_ID).
    const { payload } = await jwtVerify(idToken, keys, { issuer: GOOGLE_ISSUERS, clockTolerance: 60 });
    const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!aud.some((a) => typeof a === "string" && audience.includes(a))) {
      return { ok: false, reason: "wrong_audience", aud: aud.filter((a): a is string => typeof a === "string").join(",") };
    }
    return checkGoogleClaims(payload as Record<string, unknown>);
  } catch (e) {
    return { ok: false, reason: (e as { code?: string })?.code === "ERR_JWT_EXPIRED" ? "expired" : "invalid" };
  }
}
