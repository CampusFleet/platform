import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/supabaseClient", () => ({ db: {}, supabaseAdmin: {} }));
vi.mock("@/lib/redis", () => ({ cacheGet: vi.fn(), cacheSet: vi.fn(), cacheDel: vi.fn(), CACHE_TTL: {} }));
vi.mock("@/lib/notifications/notify", () => ({ notifyUsers: vi.fn(async () => {}) }));
import { busGroupChange, campusOpsChannelIds, chatChannelsCacheKey } from "@/lib/chat/store";
import { MENTION_ROLES, formatChatTime, senderColor, startsRun } from "@/components/chat/chatFormat";
import { audienceOfType } from "@/lib/notifications/audience";

describe("bus groups follow the current bus", () => {
  it("first look: nothing to tell", () => {
    expect(busGroupChange(undefined, ["44"])).toBeNull();
  });
  it("same bus: no change", () => {
    expect(busGroupChange(["44"], ["44"])).toBeNull();
  });
  it("moved from Bus 44 to Bus 37", () => {
    expect(busGroupChange(["44"], ["37"])).toEqual({ left: ["44"], joined: ["37"] });
  });
  it("one-day replacement bus is added, then dropped", () => {
    expect(busGroupChange(["44"], ["37", "44"])).toEqual({ left: [], joined: ["37"] });
    expect(busGroupChange(["37", "44"], ["44"])).toEqual({ left: ["37"], joined: [] });
  });
});

describe("single-campus chat rules and @developer", () => {
  it("builds per-campus ops, emergency, and maintenance channel ids", () => {
    expect(campusOpsChannelIds("campus-a")).toEqual([
      "ops-dispatch-campus-a",
      "emergency-sos-campus-a",
      "fleet-maintenance-campus-a",
    ]);
  });
  it("uses a role-independent cache key so role/campus invalidation clears it directly", () => {
    expect(chatChannelsCacheKey("u1")).toBe("chat:user:channels:v2:u1");
  });
  it("exposes @developer mention and maps DEV_FEEDBACK to the staff inbox", () => {
    expect(MENTION_ROLES.some((r) => r.tag === "@developer" && r.role === "developer")).toBe(true);
    expect(audienceOfType("DEV_FEEDBACK")).toBe("staff");
  });
});

describe("chat message layout", () => {
  const at = (min: number) => new Date(Date.UTC(2026, 11, 15, 6, min)).toISOString();
  it("groups messages from one person within 5 minutes", () => {
    expect(startsRun(undefined, { senderId: "a", createdAt: at(0) })).toBe(true);
    expect(startsRun({ senderId: "a", createdAt: at(0) }, { senderId: "a", createdAt: at(4) })).toBe(false);
    expect(startsRun({ senderId: "a", createdAt: at(0) }, { senderId: "a", createdAt: at(9) })).toBe(true);
    expect(startsRun({ senderId: "a", createdAt: at(0) }, { senderId: "b", createdAt: at(1) })).toBe(true);
  });
  it("gives each person a stable colour", () => {
    expect(senderColor("usr_1")).toBe(senderColor("usr_1"));
  });
  it("shows a 12-hour time", () => {
    expect(formatChatTime(at(3))).toMatch(/^\d{1,2}:\d{2}\s?(am|pm)$/i);
  });
});
