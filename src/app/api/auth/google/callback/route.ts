import crypto from "crypto";
import { homeForRoleName } from "@/lib/security/roles";
import { NextRequest, NextResponse } from "next/server";
import { signToken, createSessionCookie } from "@/lib/jwt";
import { findOrCreateUser } from "@/lib/account-service";
import { redis } from "@/lib/redis";

const MOBILE_CALLBACK_URI = "campusfleet://auth/callback";
const DESKTOP_CALLBACK_URI = "campusfleet-desktop://auth/callback";
const STAFF_CALLBACK_URI = "campusfleet-staff://auth/callback";
type NativeMode = "mobile" | "staff" | "desktop";
const NATIVE_CALLBACK: Record<NativeMode, string> = { mobile: MOBILE_CALLBACK_URI, staff: STAFF_CALLBACK_URI, desktop: DESKTOP_CALLBACK_URI };
const isNativeMode = (m: string): m is NativeMode => m in NATIVE_CALLBACK;

// Allowed redirect origins (prevent open redirect attacks)
const ALLOWED_ORIGINS = [
  process.env.NEXT_PUBLIC_APP_URL
].filter(Boolean) as string[];

/**
 * GET /api/auth/google/callback
 *
 * Handles Google OAuth callback:
 * 1. Validates CSRF state from cookie (prevents CSRF attacks)
 * 2. Exchanges authorization code for tokens
 * 3. Upserts user in DB via centralized account service
 * 4. Sets JWT session cookie
 * 5. Redirects to role-appropriate portal
 */
export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code");
  const stateParam = req.nextUrl.searchParams.get("state");
  const fallbackOrigin = req.nextUrl.origin;
  // Popup flow: hand the result to /auth/google-done, which tells the main tab
  // and closes the popup. Mobile/desktop flows: redirect to the fixed app scheme with a
  // single-use error or 60 s Redis handoff code (never a JWT in the URL).
  const mode = readOAuthMode(stateParam);
  const clearCsrf = (res: NextResponse) => {
    res.headers.append("Set-Cookie", "oauth_csrf_state=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0");
    return res;
  };
  const finish = (base: string, path: string) => {
    if (isNativeMode(mode)) {
      const target = NATIVE_CALLBACK[mode];
      const errMatch = path.match(/[?&]error=([^&]+)/);
      const errCode = errMatch ? decodeURIComponent(errMatch[1]) : "oauth_failed";
      return clearCsrf(NextResponse.redirect(`${target}?error=${encodeURIComponent(errCode)}`));
    }
    return NextResponse.redirect(mode === "popup" ? `${base}/auth/google-done?next=${encodeURIComponent(path)}` : `${base}${path}`);
  };

  if (!code) {
    return finish(fallbackOrigin, `/login?error=no_code`);
  }

  // ── CSRF State Validation ──────────────────────────────────────────
  const csrfCookie = req.cookies.get("oauth_csrf_state")?.value;
  let origin = fallbackOrigin;

  if (!csrfCookie || !stateParam) {
    console.warn("OAuth CSRF: Missing state cookie or parameter");
    return finish(fallbackOrigin, `/login?error=csrf_validation_failed`);
  }

  if (csrfCookie !== stateParam) {
    console.warn("OAuth CSRF: State mismatch — possible CSRF attack");
    return finish(fallbackOrigin, `/login?error=csrf_state_mismatch`);
  }

  // Parse origin from state
  try {
    const statePayload = JSON.parse(Buffer.from(stateParam, "base64url").toString());
    const stateOrigin = statePayload.origin;
    const stateTimestamp = statePayload.timestamp;

    // Validate state is not too old (10 minute max)
    if (Date.now() - stateTimestamp > 10 * 60 * 1000) {
      return finish(fallbackOrigin, `/login?error=oauth_state_expired`);
    }

    // Validate origin against allowlist
    if (stateOrigin && isAllowedOrigin(stateOrigin)) {
      origin = stateOrigin;
    }
  } catch {
    console.warn("OAuth CSRF: Failed to parse state payload");
    // Continue with fallback origin
  }

  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;

  if (!clientId || !clientSecret) {
    return finish(origin, `/login?error=oauth_not_configured`);
  }

  try {
    // 1. Exchange authorization code for tokens
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: `${origin}/api/auth/google/callback`,
        grant_type: "authorization_code",
      }),
    });

    const tokenData = await tokenRes.json();

    if (!tokenData.access_token) {
      console.error("Google token exchange failed:", tokenData);
      return finish(origin, `/login?error=token_exchange_failed`);
    }

    // 2. Get user profile from Google
    const profileRes = await fetch("https://www.googleapis.com/oauth2/v2/userinfo", {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });

    const profile = await profileRes.json();
    const email = (profile.email || "").toLowerCase();
    const fullName = profile.name || email.split("@")[0];
    const avatarUrl = profile.picture || null;

    if (!email) {
      return finish(origin, `/login?error=no_email`);
    }

    // 3. Find or create user via centralized account service
    const { user } = await findOrCreateUser({
      email,
      fullName,
      avatarUrl,
      provider: "google",
    });

    // Mobile / desktop app flow: mint a single-use 60 s handoff code in Redis instead of setting a web cookie
    // or putting any JWT inside a deep-link URL. The app exchanges it via POST /api/mobile/auth/google/exchange.
    if (isNativeMode(mode)) {
      if (!redis) {
        return finish(origin, "/login?error=oauth_store_unavailable");
      }
      const handoff = crypto.randomBytes(32).toString("base64url");
      try {
        await redis.set(`mobile:oauth:${handoff}`, String(user.id), { ex: 60 });
      } catch (storeErr) {
        console.error("Google native handoff store failed:", storeErr);
        return finish(origin, "/login?error=oauth_store_unavailable");
      }
      const target = NATIVE_CALLBACK[mode];
      return clearCsrf(NextResponse.redirect(`${target}?code=${encodeURIComponent(handoff)}`));
    }

    // 4. Create JWT and set cookie (use verified official student photo_url, not casual Google avatar)
    const officialPhoto = user.photo_url || undefined;
    const token = await signToken({
      userId: user.id,
      email: user.email,
      fullName: user.full_name || fullName,
      role: user.role,
      campusId: user.campus_id || undefined,
      campus: user.campus || undefined,
      photoUrl: officialPhoto,
      avatarUrl: officialPhoto,
    });

    // 5. Determine redirect based on role
    const redirectPath = homeForRoleName(user.role);

    // ── Set cookie via redirect response ──────────────────────────────
    // IMPORTANT: The middleware.ts MUST have an early return for /api/auth/*
    // routes to prevent NextResponse.next({ request: { headers } }) from
    // stripping this Set-Cookie header. See middleware.ts for details.
    const response = finish(origin, `${redirectPath}`);
    response.headers.set("Set-Cookie", createSessionCookie(token));

    // Clear the CSRF state cookie (using append to not overwrite session cookie)
    response.headers.append(
      "Set-Cookie",
      "oauth_csrf_state=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0"
    );

    return response;
  } catch (e: any) {
    console.error("Google OAuth callback error:", e);
    return finish(origin, `/login?error=oauth_failed`);
  }
}

/**
 * Validates that a redirect origin is in the allowlist.
 * Prevents open redirect attacks via OAuth state manipulation.
 */
function isAllowedOrigin(testOrigin: string): boolean {
  try {
    const testUrl = new URL(testOrigin);

    for (const allowed of ALLOWED_ORIGINS) {
      try {
        const allowedUrl = new URL(allowed);
        if (testUrl.origin === allowedUrl.origin) return true;
      } catch {
        continue;
      }
    }

    // Allow Vercel preview deployments for the same project
    if (testUrl.hostname.endsWith(".vercel.app")) {
      return true;
    }

    // Allow localhost in development
    if (
      process.env.NODE_ENV !== "production" &&
      testUrl.hostname === "localhost"
    ) {
      return true;
    }

    return false;
  } catch {
    return false;
  }
}

function readOAuthMode(state: string | null): "web" | "popup" | NativeMode {
  if (!state) return "web";
  try {
    const parsed = JSON.parse(Buffer.from(state, "base64url").toString());
    if (parsed.desktop === true) return "desktop";
    if (parsed.staff === true) return "staff";
    if (parsed.mobile === true) return "mobile";
    if (parsed.popup === true) return "popup";
    return "web";
  } catch {
    return "web";
  }
}
