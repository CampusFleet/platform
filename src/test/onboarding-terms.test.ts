import { describe, it, expect, vi } from "vitest";
vi.mock("@/lib/supabaseClient", () => ({ db: {}, supabaseAdmin: {} }));
vi.mock("@/lib/redis", () => ({ cacheDel: vi.fn(), invalidateCachedStudentProfile: vi.fn() }));
import { onboardingInput } from "@/lib/students/onboarding";
import { computeTermsStatus, noticeError, pickVersions, publishTermsInput, versionLabel, type TermsVersion } from "@/lib/terms";
import { renderTermsUpdateEmail } from "@/lib/terms-server";

const base = {
  fullName: "Asha Rawat",
  phone: "+91 9876543210",
  campusId: "campus-1",
  classId: "11111111-1111-1111-1111-111111111111",
  emergencyName: "Ravi Rawat",
  emergencyPhone: "+91 9876543211",
  home: { latitude: 30.3, longitude: 78.0, address: "Clement Town, Dehradun" },
  stopId: "stop-1",
};

describe("onboarding requires accepting the Terms and Conditions", () => {
  it("accepts a ticked box with a version", () => {
    expect(onboardingInput.safeParse({ ...base, acceptTerms: true, termsVersion: "TERMS-2026-v1" }).success).toBe(true);
  });
  it("rejects when the Terms are not accepted", () => {
    for (const extra of [{}, { acceptTerms: false, termsVersion: "TERMS-2026-v1" }, { termsVersion: "TERMS-2026-v1" }]) {
      const r = onboardingInput.safeParse({ ...base, ...extra });
      expect(r.success).toBe(false);
      if (!r.success) expect(r.error.issues.some((i) => i.path[0] === "acceptTerms")).toBe(true);
    }
  });
});

const v = (version: string, effectiveAt: string, cancelledAt: string | null = null): TermsVersion => ({
  version,
  summary: "Changes",
  sections: [{ title: "A", points: ["b"] }],
  effectiveAt,
  publishedAt: "2026-01-01T00:00:00Z",
  cancelledAt,
  recipients: 0,
});
const NOW = new Date("2027-02-01T00:00:00Z");
const versions = [v("TERMS-2026-v1", "2026-12-01T00:00:00Z"), v("TERMS-2027-01-10", "2027-01-10T00:00:00Z"), v("TERMS-2027-03-01", "2027-03-01T00:00:00Z")];

describe("terms versions", () => {
  it("picks the latest version in force and the next scheduled one", () => {
    const { current, upcoming } = pickVersions(versions, NOW);
    expect(current?.version).toBe("TERMS-2027-01-10");
    expect(upcoming?.version).toBe("TERMS-2027-03-01");
  });
  it("ignores cancelled versions", () => {
    const { current, upcoming } = pickVersions([versions[0], v("X", "2027-01-10T00:00:00Z", "2027-01-05T00:00:00Z"), v("Y", "2027-03-01T00:00:00Z", "2027-01-20T00:00:00Z")], NOW);
    expect(current?.version).toBe("TERMS-2026-v1");
    expect(upcoming).toBeNull();
  });
  it("asks users who accepted only an older version", () => {
    const s = computeTermsStatus(versions, new Set(["TERMS-2026-v1"]), "help@uni.edu", NOW);
    expect(s.mustAccept).toBe(true);
    expect(s.upcomingPending).toBe(true);
  });
  it("does not ask users who accepted the version in force; early acceptance clears the banner", () => {
    const s = computeTermsStatus(versions, new Set(["TERMS-2027-01-10", "TERMS-2027-03-01"]), null, NOW);
    expect(s.mustAccept).toBe(false);
    expect(s.upcomingPending).toBe(false);
  });
  it("labels versions by effective date", () => {
    expect(versionLabel(new Date("2027-03-01T00:00:00Z"))).toBe("TERMS-2027-03-01");
  });
});

describe("publishing rules", () => {
  it("requires the minimum notice period", () => {
    expect(noticeError(new Date("2027-02-03T00:00:00Z"), NOW)).toMatch(/at least 7 days/);
    expect(noticeError(new Date("2027-02-08T00:00:00Z"), NOW)).toBeNull();
  });
  it("validates the input", () => {
    expect(publishTermsInput.safeParse({ effectiveAt: "2027-03-01T00:00:00+05:30", summary: "Fees section rewritten.", sections: [{ title: "Fees", points: ["New fee rules."] }] }).success).toBe(true);
    expect(publishTermsInput.safeParse({ effectiveAt: "2027-03-01T00:00:00+05:30", summary: "short", sections: [] }).success).toBe(false);
  });
  it("escapes user-written text in the email", () => {
    const e = renderTermsUpdateEmail({ version: "TERMS-2027-03-01", effectiveAt: "2027-03-01T00:00:00+05:30", summary: "<script>x</script> & more" }, "https://cf.example", "help@uni.edu");
    expect(e.subject).toContain("1 March 2027");
    expect(e.html).not.toContain("<script>");
    expect(e.html).toContain("&lt;script&gt;");
    expect(e.html).toContain("https://cf.example/terms?v=TERMS-2027-03-01");
    expect(e.text).toContain("delete your account in Settings");
  });
});
