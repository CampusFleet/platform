import { describe, expect, it, beforeEach, afterEach } from "vitest";
import {
  computeDefaultRsvpCutoffIso,
  decryptOutboxToken,
  encryptOutboxToken,
  generateRsvpToken,
  hashRsvpToken,
  shouldRightSizeBus,
} from "@/lib/super-admin/inter-campus-rsvp";
import { escapeHtml, renderInterCampusEmail } from "@/lib/email";
import { scrubText } from "@/lib/errors/redact";
import { resolveApiAccess } from "@/lib/security/api-access";

describe("inter-campus RSVP token & outbox crypto", () => {
  const prevSecret = process.env.JWT_SECRET;
  beforeEach(() => {
    process.env.JWT_SECRET = "0123456789abcdef0123456789abcdef_test_secret";
  });
  afterEach(() => {
    if (prevSecret === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = prevSecret;
  });

  it("generates unique 256-bit tokens and stores only SHA-256 hashes", () => {
    const a = generateRsvpToken();
    const b = generateRsvpToken();
    expect(a.raw).not.toBe(b.raw);
    expect(a.raw.length).toBeGreaterThanOrEqual(40);
    expect(a.hash).toBe(hashRsvpToken(a.raw));
    expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("round-trips AES-256-GCM outbox encryption and rejects tampered ciphertext", () => {
    const { raw } = generateRsvpToken();
    const sealed = encryptOutboxToken(raw);
    expect(sealed).not.toContain(raw);
    expect(decryptOutboxToken(sealed)).toBe(raw);
    expect(decryptOutboxToken(`${sealed}x`)).toBeNull();
  });
});

describe("computeDefaultRsvpCutoffIso", () => {
  it("always uses 30 minutes before departure for upcoming trips (matching regular trips)", () => {
    const iso = computeDefaultRsvpCutoffIso("2026-12-21", "09:30");
    expect(iso).toBe(new Date("2026-12-21T09:00:00+05:30").toISOString());
  });

  it("always uses 30 minutes before departure for same-day trips", () => {
    const iso = computeDefaultRsvpCutoffIso("2026-12-19", "14:00");
    expect(iso).toBe(new Date("2026-12-19T13:30:00+05:30").toISOString());
  });

  it("supports an explicit shift cutoff window override in minutes", () => {
    const iso = computeDefaultRsvpCutoffIso("2026-12-19", "14:00", 20);
    expect(iso).toBe(new Date("2026-12-19T13:40:00+05:30").toISOString());
  });
});

describe("shouldRightSizeBus", () => {
  it("swaps down only when saving >= 6 seats or freeing a peak-route bus", () => {
    // 50 -> 18 seats saves 32 seats: YES
    expect(
      shouldRightSizeBus({
        currentCapacity: 50,
        currentPeakProtected: true,
        candidateCapacity: 18,
        candidatePeakProtected: true,
      })
    ).toBe(true);

    // 32 -> 30 seats saves only 2 seats on idle buses: NO pointless churn
    expect(
      shouldRightSizeBus({
        currentCapacity: 32,
        currentPeakProtected: true,
        candidateCapacity: 30,
        candidatePeakProtected: true,
      })
    ).toBe(false);

    // Same capacity, frees a peak commuter bus: YES
    expect(
      shouldRightSizeBus({
        currentCapacity: 32,
        currentPeakProtected: false,
        candidateCapacity: 32,
        candidatePeakProtected: true,
      })
    ).toBe(true);

    // Never swaps up to a larger bus
    expect(
      shouldRightSizeBus({
        currentCapacity: 20,
        currentPeakProtected: true,
        candidateCapacity: 40,
        candidatePeakProtected: true,
      })
    ).toBe(false);
  });
});

describe("email escaping, redaction & API access gates", () => {
  it("escapes user-controlled strings in rendered HTML email and blocks javascript: URLs", () => {
    expect(escapeHtml(`<script>alert("x")</script>`)).toBe("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
    const rendered = renderInterCampusEmail(
      "IC_INVITE",
      {
        recipientName: `<img src=x onerror=alert(1)>`,
        title: `Science <b>Fair</b>`,
        originCampusName: "Bhimtal",
        destinationCampusName: "Dehradun",
        tripDateLabel: "2026-12-21",
        departureTimeLabel: "9:30 AM",
        cutoffLabel: "20 Dec, 6:00 PM IST",
      },
      "javascript:alert(1)"
    );
    expect(rendered.html).not.toContain("<script");
    expect(rendered.html).not.toContain("<img src=x");
    expect(rendered.html).not.toContain("javascript:");
    expect(rendered.html).toContain("&lt;b&gt;Fair&lt;/b&gt;");
    expect(rendered.html).toContain("Congratulations");
  });

  it("renders IC_REMOVED and IC_CANCELLED templates with escaped copy", () => {
    const removed = renderInterCampusEmail(
      "IC_REMOVED",
      {
        recipientName: "Aditya",
        title: "Placement <Drive>",
        originCampusName: "Bhimtal",
        destinationCampusName: "Dehradun",
        tripDateLabel: "2026-12-21",
        departureTimeLabel: "9:30 AM",
        portalPath: "/portal",
      },
      "https://campusfleet.vercel.app/portal"
    );
    expect(removed.html).toContain("We regret to inform you");
    expect(removed.html).toContain("Placement &lt;Drive&gt;");
    expect(removed.subject).toContain("removed from");

    const cancelled = renderInterCampusEmail(
      "IC_CANCELLED",
      {
        recipientName: "Faculty",
        title: "Seminar",
        originCampusName: "Bhimtal",
        destinationCampusName: "Dehradun",
        tripDateLabel: "2026-12-21",
        departureTimeLabel: "9:30 AM",
        reason: "Heavy rain",
        portalPath: "/teacher/commute",
      },
      "https://campusfleet.vercel.app/teacher/commute"
    );
    expect(cancelled.html).toContain("cancelled");
    expect(cancelled.html).toContain("Heavy rain");
    expect(cancelled.html).toContain("/teacher/commute");
  });

  it("scrubs RSVP query tokens from error inbox text", () => {
    expect(scrubText("GET https://campusfleet.vercel.app/inter-campus/rsvp?t=SECRET_TOKEN_XYZ")).toBe(
      "GET https://campusfleet.vercel.app/inter-campus/rsvp?t=[removed]"
    );
  });

  it("allows public POST on /api/inter-campus/rsvp only, never GET or /mine", () => {
    expect(resolveApiAccess("/api/inter-campus/rsvp", "POST").kind).toBe("public");
    expect(resolveApiAccess("/api/inter-campus/rsvp", "GET").kind).toBe("session");
    const mine = resolveApiAccess("/api/inter-campus/rsvp/mine", "GET");
    expect(mine.kind).toBe("session");
    expect(mine.kind === "session" ? mine.roles : []).toEqual(["student", "teacher"]);
  });
});
