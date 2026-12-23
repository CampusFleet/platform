import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { findOrCreateUser } from "@/lib/account-service";
import { issueMobileSession } from "@/lib/mobile/auth";
import { verifyGoogleIdToken } from "@/lib/mobile/google-id-token";

export const dynamic = "force-dynamic";

const BodySchema = z.object({
  idToken: z.string().trim().min(100).max(4096),
  deviceLabel: z.string().trim().max(120).optional(),
});

/**
 * POST /api/mobile/auth/google/native
 * Native "Sign in with Google" in the phone apps (Android Credential Manager account picker, no browser).
 * The app sends Google's ID token; we verify it (Google's keys, issuer, audience = our web OAuth client, expiry,
 * verified email) and issue the same mobile session as email OTP and the browser Google flow.
 */
export async function POST(req: NextRequest) {
  const parsed = BodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: "Invalid Google sign-in." }, { status: 400 });
  }
  const verified = await verifyGoogleIdToken(parsed.data.idToken);
  if (!verified.ok) {
    // Project number of the client the token was made for (public, not the token) helps fix setup mistakes.
    console.warn("[mobile/google/native] rejected:", verified.reason, verified.aud ? `aud project ${verified.aud.split("-")[0]}` : "");
    const status = verified.reason === "not_configured" ? 503 : 401;
    const error =
      verified.reason === "not_configured"
        ? "Google sign-in is not set up on the server yet. Use an email code."
        : verified.reason === "email_not_verified"
          ? "Your Google account email is not verified."
          : verified.reason === "wrong_audience"
            ? "This app's Google client does not match the server."
            : verified.reason === "expired"
              ? "Google sign-in took too long. Please try again."
              : "Google sign-in could not be verified. Please try again.";
    return NextResponse.json({ success: false, error, code: verified.reason }, { status });
  }
  try {
    const { email, name, picture } = verified.claims;
    const { user } = await findOrCreateUser({ email, fullName: name || email.split("@")[0], avatarUrl: picture || null, provider: "google" });
    const session = await issueMobileSession(user, parsed.data.deviceLabel);
    return NextResponse.json({ success: true, ...session }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    console.error("[mobile/google/native]", (e as Error).message);
    return NextResponse.json({ success: false, error: "Sign-in is temporarily unavailable. Try again shortly." }, { status: 503 });
  }
}
