import { afterEach, describe, expect, it } from "vitest";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import { allowedGoogleAudiences, checkGoogleClaims, verifyGoogleIdToken } from "@/lib/mobile/google-id-token";

const WEB = "123-web.apps.googleusercontent.com";
const OTHER = "999-other.apps.googleusercontent.com";

async function setup() {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256" };
  const keys = createLocalJWKSet({ keys: [jwk] });
  const sign = (claims: Record<string, unknown>, opts: { aud?: string; iss?: string; exp?: string | number } = {}) =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setIssuer(opts.iss ?? "https://accounts.google.com")
      .setAudience(opts.aud ?? WEB)
      .setIssuedAt()
      .setExpirationTime(opts.exp ?? "1h")
      .sign(privateKey);
  return { keys, sign };
}

const good = { sub: "1", email: "Student@GEHU.ac.in", email_verified: true, name: "A Student", picture: "https://x/p.png" };

describe("Google ID token (native sign-in)", () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it("allows only our OAuth client ids as audience", () => {
    expect(allowedGoogleAudiences({ GOOGLE_CLIENT_ID: WEB, GOOGLE_NATIVE_CLIENT_IDS: ` ${OTHER}, junk ,${WEB}` })).toEqual([WEB, OTHER]);
    expect(allowedGoogleAudiences({})).toEqual([]);
  });

  it("accepts a valid token and lower-cases the email", async () => {
    process.env.GOOGLE_CLIENT_ID = WEB;
    const { keys, sign } = await setup();
    const r = await verifyGoogleIdToken(await sign(good), keys);
    expect(r).toEqual({ ok: true, claims: { sub: "1", email: "student@gehu.ac.in", name: "A Student", picture: "https://x/p.png" } });
  });

  it("rejects another app's token, a wrong issuer, an expired token and a bad signature", async () => {
    process.env.GOOGLE_CLIENT_ID = WEB;
    const { keys, sign } = await setup();
    expect(await verifyGoogleIdToken(await sign(good, { aud: OTHER }), keys)).toEqual({ ok: false, reason: "wrong_audience", aud: OTHER });
    expect((await verifyGoogleIdToken(await sign(good, { iss: "https://evil.example" }), keys)).ok).toBe(false);
    expect(await verifyGoogleIdToken(await sign(good, { exp: Math.floor(Date.now() / 1000) - 600 }), keys)).toEqual({ ok: false, reason: "expired" });
    const other = await setup();
    expect((await verifyGoogleIdToken(await other.sign(good), keys)).ok).toBe(false);
  });

  it("is off when no client id is configured", async () => {
    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_NATIVE_CLIENT_IDS;
    const { keys, sign } = await setup();
    expect(await verifyGoogleIdToken(await sign(good), keys)).toEqual({ ok: false, reason: "not_configured" });
  });

  it("needs a verified email", () => {
    expect(checkGoogleClaims({ ...good, email_verified: false })).toEqual({ ok: false, reason: "email_not_verified" });
    expect(checkGoogleClaims({ ...good, email: "" })).toEqual({ ok: false, reason: "invalid" });
    expect(checkGoogleClaims({ ...good, picture: "http://x" })).toMatchObject({ ok: true, claims: { picture: null } });
  });
});
