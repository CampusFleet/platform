import { describe, expect, it } from "vitest";
import { introRoleOfPath, shouldShowIntro } from "@/lib/guides/intro-video";
import { GUIDE_VIDEO_VERSION } from "@/lib/guides/videos";

describe("introRoleOfPath", () => {
  it.each([
    ["/portal", "student"],
    ["/portal/qr", "student"],
    ["/teacher", "teacher"],
    ["/driver/help", "driver"],
    ["/conductor", "conductor"],
    ["/transport-admin/buses", "transport_admin"],
    ["/transport-manager", "transport_manager"],
    ["/admin/users", "admin"],
    ["/super-admin/trips", "super_admin"],
    ["/engineer", "transport_engineer"],
    ["/developer", "developer"],
  ])("%s → %s", (path, role) => expect(introRoleOfPath(path)).toBe(role));

  it.each(["/", "/login", "/terms", "/privacy", "/portal/onboarding", "/portal/onboarding/step-2", "/account-deleted", "/verify/x", "/inter-campus/rsvp/abc", "/auth/callback", "/download", "/chat", "/chat/123", "/settings", "/portalx", "/administrator"])(
    "%s → null (shared or skipped)",
    (path) => expect(introRoleOfPath(path)).toBeNull()
  );
});

describe("shouldShowIntro", () => {
  const version = GUIDE_VIDEO_VERSION;
  it("shows in a portal when the seen version is older", () => {
    expect(shouldShowIntro({ path: "/portal", seenVersion: 0, version })).toBe(true);
    expect(shouldShowIntro({ path: "/admin", seenVersion: version - 1, version })).toBe(true);
    expect(shouldShowIntro({ path: "/engineer", seenVersion: 1, version: 2 })).toBe(true);
  });
  it("hides when seen at this version or newer", () => {
    expect(shouldShowIntro({ path: "/portal", seenVersion: version, version })).toBe(false);
    expect(shouldShowIntro({ path: "/portal", seenVersion: version + 1, version })).toBe(false);
  });
  it("never on shared or skipped pages", () => {
    expect(shouldShowIntro({ path: "/login", seenVersion: 0, version })).toBe(false);
    expect(shouldShowIntro({ path: "/portal/onboarding", seenVersion: 0, version })).toBe(false);
    expect(shouldShowIntro({ path: "/chat", seenVersion: 0, version })).toBe(false);
  });
  it("treats a bad seen version as never seen", () => {
    expect(shouldShowIntro({ path: "/driver", seenVersion: Number.NaN, version })).toBe(true);
  });
});
