import { NextRequest, NextResponse } from "next/server";
import { verifyToken, extractBearerToken, COOKIE_NAME } from "@/lib/jwt";
import { resolveApiAccess, safeEqual, STAFF } from "@/lib/security/api-access";
import { canOpenPath, homeForRoleName, roleSatisfies } from "@/lib/security/roles";

/**
 * Next.js Middleware — Route Protection via JWT validation.
 * Protects portal, admin, staff, driver, conductor routes.
 * API routes require a session by default; see src/lib/security/api-access.ts
 * for the public / device / role rules.
 *
 * Security features (Cloudflare Audit compliant):
 * - CSRF origin verification on state-changing requests
 * - Cross-portal guard (prevents role-based portal hopping)
 * - Request ID injection for audit trail correlation
 */

const PROTECTED_PREFIXES = [
  "/portal",
  "/admin",
  "/transport-admin",
  "/transport-manager",
  "/driver",
  "/conductor",
  "/teacher",
  "/chat",
  "/super-admin",
  "/engineer",
  "/developer",
];

// Allowed origins for CSRF checks — configured from environment
const ALLOWED_ORIGINS: string[] = [
  process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
].filter(Boolean);

function getTargetRouteForRole(role?: string): string {
  return homeForRoleName(role);
}

/**
 * Validates that the request origin is allowed.
 * More restrictive than previous implementation which allowed any *.vercel.app subdomain.
 */
function isOriginAllowed(origin: string, host: string): boolean {
  try {
    const originHost = new URL(origin).host;

    // Same host — always allowed
    if (originHost === host) return true;

    // Check against configured allowed origins
    for (const allowed of ALLOWED_ORIGINS) {
      try {
        if (new URL(allowed).host === originHost) return true;
      } catch {
        continue;
      }
    }

    // Allow Vercel preview deployments for the same project
    // Only when BOTH origin and host are on vercel.app
    if (originHost.endsWith(".vercel.app") && host.endsWith(".vercel.app")) {
      return true;
    }

    // Allow localhost in development only
    if (process.env.NODE_ENV !== "production") {
      if (originHost.includes("localhost") && host.includes("localhost")) {
        return true;
      }
    }

    return false;
  } catch {
    return false;
  }
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  // Allow static files and Next.js internal bundles
  if (
    pathname.startsWith("/_next") ||
    pathname.startsWith("/favicon.ico") ||
    pathname === "/manifest.webmanifest" ||
    (pathname.includes(".") && !pathname.startsWith("/api"))
  ) {
    return NextResponse.next();
  }

  // Scanner-safe RSVP landing page: block Referer token leaks, caching, and search indexing.
  if (pathname === "/inter-campus/rsvp") {
    const res = NextResponse.next();
    res.headers.set("Cache-Control", "private, no-store, max-age=0");
    res.headers.set("Referrer-Policy", "no-referrer");
    res.headers.set("X-Robots-Tag", "noindex, nofollow");
    return res;
  }

  // ── Permanent Migration Redirects (Staff -> Transport Admin, Transport Head -> Transport Manager) ──
  if (pathname === "/staff" || pathname.startsWith("/staff/")) {
    const newPath = pathname.replace(/^\/staff/, "/transport-admin");
    const redirectUrl = req.nextUrl.clone();
    redirectUrl.pathname = newPath;
    return NextResponse.redirect(redirectUrl, { status: 301 });
  }
  if (pathname === "/transport-head" || pathname.startsWith("/transport-head/")) {
    const newPath = pathname.replace(/^\/transport-head/, "/transport-manager");
    const redirectUrl = req.nextUrl.clone();
    redirectUrl.pathname = newPath;
    return NextResponse.redirect(redirectUrl, { status: 301 });
  }
  // Manual payment approval was removed (Razorpay only).
  if (pathname === "/transport-admin/billing/approvals") {
    const redirectUrl = req.nextUrl.clone();
    redirectUrl.pathname = "/transport-admin/billing";
    return NextResponse.redirect(redirectUrl, { status: 308 });
  }
  // Transit settings moved to the transport engineer portal.
  if (pathname === "/transport-admin/transit") {
    const redirectUrl = req.nextUrl.clone();
    redirectUrl.pathname = "/engineer/transit";
    return NextResponse.redirect(redirectUrl, { status: 308 });
  }
  // Bus crew, teachers on the bus and the audit log moved to the transport admin portal.
  const movedToAdmin: Record<string, string> = {
    "/transport-manager/crew": "/transport-admin/crew",
    "/transport-manager/drivers": "/transport-admin/crew",
    "/transport-manager/teachers": "/transport-admin/teachers",
    "/transport-manager/audit": "/transport-admin/audit",
    // Bus Data Sources moved to the transport engineer portal.
    "/transport-admin/data-sources": "/engineer/data-sources",
    // RFID card issuance moved to the transport engineer portal.
    "/transport-admin/rfid": "/engineer/rfid",
  };
  if (movedToAdmin[pathname]) {
    const redirectUrl = req.nextUrl.clone();
    redirectUrl.pathname = movedToAdmin[pathname];
    return NextResponse.redirect(redirectUrl, { status: 308 });
  }
  // Passenger demand moved to the transport admin portal.
  if (pathname === "/transport-manager/demand") {
    const redirectUrl = req.nextUrl.clone();
    redirectUrl.pathname = "/transport-admin/demand";
    return NextResponse.redirect(redirectUrl, { status: 308 });
  }
  // Legacy /owner portal moved to /super-admin.
  if (pathname === "/owner" || pathname.startsWith("/owner/")) {
    const redirectUrl = req.nextUrl.clone();
    redirectUrl.pathname = pathname.replace(/^\/owner/, "/super-admin");
    return NextResponse.redirect(redirectUrl, { status: 308 });
  }
  // Super-admin inter-campus trips replaced the legacy approvals inbox.
  if (pathname === "/admin/approvals" || pathname === "/super-admin/approvals") {
    const redirectUrl = req.nextUrl.clone();
    redirectUrl.pathname = "/super-admin/trips";
    return NextResponse.redirect(redirectUrl, { status: 308 });
  }
  // Admin campus management moved to /super-admin/campuses; admin manages fee zones at /admin/zones.
  if (pathname === "/admin/campuses" || pathname.startsWith("/admin/campuses/")) {
    const redirectUrl = req.nextUrl.clone();
    redirectUrl.pathname = "/admin/zones";
    return NextResponse.redirect(redirectUrl, { status: 308 });
  }

  // ── Auth callback routes must COMPLETELY bypass middleware ──────────
  // NextResponse.next({ request: { headers } }) can strip Set-Cookie headers
  // from route handler responses in Next.js 14, breaking OAuth login flows.
  if (pathname.startsWith("/api/auth")) {
    return NextResponse.next();
  }

  // ── CSRF & Origin Verification on State-Changing API Routes ─────────
  if (pathname.startsWith("/api") && ["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) {
    const origin = req.headers.get("origin");
    const host = req.headers.get("host");

    if (origin && host) {
      if (!isOriginAllowed(origin, host)) {
        return NextResponse.json(
          { error: "Cross-Origin request blocked by security policy" },
          { status: 403 }
        );
      }
    }
  }

  // Validate JWT from Authorization: Bearer (API / mobile app) or cookie; invalidate legacy "owner" role tokens.
  const token = (pathname.startsWith("/api") ? extractBearerToken(req) : null) || req.cookies.get(COOKIE_NAME)?.value;
  const rawSession = token ? await verifyToken(token) : null;
  const isLegacyOwnerSession = rawSession?.role === "owner";
  const session = isLegacyOwnerSession ? null : rawSession;

  // ── API authentication & role gate (deny by default) ────────────────
  if (pathname.startsWith("/api")) {
    const access = resolveApiAccess(pathname, req.method);

    if (access.kind === "device") {
      // Bus hardware (ESP32 / GPS) authenticates with x-device-key; people with a session.
      const deviceKey = process.env.TELEMATICS_DEVICE_KEY || "";
      const presented = req.headers.get("x-device-key") || "";
      // Per-device signed requests (x-cf-device + x-cf-signature) are verified in the handler
      // against the MAC-derived key; the shared key remains for not-yet-migrated firmware.
      const isSignedDevice = Boolean(req.headers.get("x-cf-device") && req.headers.get("x-cf-signature"));
      const isDevice = isSignedDevice || (deviceKey.length >= 32 && safeEqual(presented, deviceKey));
      const isRead = req.method === "GET" || req.method === "HEAD";
      const sessionAllowed = session && (isRead || roleSatisfies(session.role, STAFF));
      if (!isDevice && !sessionAllowed) {
        const res = NextResponse.json(
          { success: false, error: session ? "Forbidden." : "Authentication required." },
          { status: session ? 403 : 401 }
        );
        if (isLegacyOwnerSession) res.cookies.delete(COOKIE_NAME);
        return res;
      }
    } else if (access.kind === "session") {
      if (!session) {
        const res = NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
        if (isLegacyOwnerSession) res.cookies.delete(COOKIE_NAME);
        return res;
      }
      if (access.roles && !roleSatisfies(session.role, access.roles)) {
        return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
      }
    }

    // Add request ID header for audit trail correlation
    const requestHeaders = new Headers(req.headers);
    requestHeaders.set("x-request-id", crypto.randomUUID());
    // For the error inbox (src/lib/errors/server-capture.ts): who made the request. Never trusted for access.
    requestHeaders.delete("x-user-id");
    requestHeaders.delete("x-user-role");
    if (session) {
      requestHeaders.set("x-user-id", session.userId);
      requestHeaders.set("x-user-role", session.role);
    }
    requestHeaders.set("x-cf-path", pathname);
    requestHeaders.set("x-cf-method", req.method);
    requestHeaders.set("x-cf-query", req.nextUrl.search.slice(0, 1000));
    return NextResponse.next({
      request: { headers: requestHeaders },
    });
  }

  // Root Homepage ("/") & Login ("/login") Handling
  if (pathname === "/" || pathname === "/login") {
    // If authenticated, redirect directly to assigned role console
    if (session) {
      const targetRoute = getTargetRouteForRole(session.role);
      const targetUrl = new URL(targetRoute, req.url);
      return NextResponse.redirect(targetUrl);
    }

    // If on root "/" and unauthenticated, redirect directly to /login
    if (pathname === "/") {
      return NextResponse.redirect(new URL("/login", req.url));
    }

    const res = withNoStore(NextResponse.next());
    if (isLegacyOwnerSession) res.cookies.delete(COOKIE_NAME);
    return res;
  }

  // Check if the route is protected
  const isProtected = PROTECTED_PREFIXES.some(prefix => pathname === prefix || pathname.startsWith(prefix + "/"));
  if (!isProtected) {
    return NextResponse.next();
  }

  if (!token || !session) {
    // No valid session — redirect to login
    const loginUrl = new URL("/login", req.url);
    loginUrl.searchParams.set("redirect", pathname);
    const response = NextResponse.redirect(loginUrl);
    if (token && !session) {
      response.cookies.delete(COOKIE_NAME);
    }
    return response;
  }

  // Pass user info via headers for server components
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-user-id", session.userId);
  requestHeaders.set("x-user-email", session.email);
  requestHeaders.set("x-user-role", session.role);
  requestHeaders.set("x-request-id", crypto.randomUUID());
  requestHeaders.set("x-cf-path", pathname);
  requestHeaders.set("x-cf-method", req.method);
  requestHeaders.set("x-cf-query", req.nextUrl.search.slice(0, 1000));

  // ── One role, one portal ───────────────────────────────────────────
  // Each role opens only its own portal (src/lib/security/roles.ts PORTAL_OF_ROLE); any other portal
  // redirects to the role's home. Also catches stale sessions after a role change.
  if (!canOpenPath(session.role, pathname)) {
    return NextResponse.redirect(new URL(getTargetRouteForRole(session.role), req.url));
  }

  return withNoStore(
    NextResponse.next({
      request: { headers: requestHeaders },
    })
  );
}

/**
 * Keep auth-dependent pages out of the browser's back/forward cache, so Back
 * re-requests them and the session checks above run again (login page after
 * sign-in, portal pages after sign-out).
 */
function withNoStore(res: NextResponse): NextResponse {
  res.headers.set("Cache-Control", "private, no-store, max-age=0, must-revalidate");
  return res;
}

export const config = {
  matcher: [
    /*
     * Match all request paths except:
     * - _next/static (static files)
     * - _next/image (image optimization)
     * - favicon.ico
     */
    "/((?!_next/static|_next/image|favicon.ico).*)",
  ],
};
