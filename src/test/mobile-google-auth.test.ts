import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const st = vi.hoisted(() => ({
  store: new Map<string, string>(),
  user: {
    id: "u-g1",
    email: "google@gehu.ac.in",
    full_name: "Google Rider",
    role: "student",
    campus_id: "c1",
    photo_url: null,
  } as any,
}));

vi.mock("@/lib/redis", () => ({
  redis: {
    getdel: async (key: string) => {
      const val = st.store.get(key) ?? null;
      st.store.delete(key);
      return val;
    },
  },
}));

vi.mock("@/lib/supabaseClient", () => {
  const client = {
    from: () => {
      const self: any = {
        select: () => self,
        eq: () => self,
        maybeSingle: async () => ({ data: st.user, error: null }),
      };
      return self;
    },
  };
  return { supabaseAdmin: client, db: client };
});

vi.mock("@/lib/mobile/auth", () => ({
  issueMobileSession: vi.fn(async (user: any) => ({
    accessToken: "mock-access",
    refreshToken: "mock-refresh",
    expiresIn: 86400,
    user: { id: user.id, email: user.email, fullName: user.full_name, role: user.role, campusId: user.campus_id, photoUrl: null },
  })),
}));

import { POST } from "@/app/api/mobile/auth/google/exchange/route";

beforeEach(() => {
  st.store.clear();
});

describe("mobile Google OAuth code exchange", () => {
  it("rejects malformed codes", async () => {
    const req = new NextRequest("http://localhost/api/mobile/auth/google/exchange", {
      method: "POST",
      body: JSON.stringify({ code: "short" }),
      headers: { "content-type": "application/json" },
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  it("consumes a valid code once and rejects replay", async () => {
    const code = "a".repeat(43);
    st.store.set(`mobile:oauth:${code}`, "u-g1");

    const mkReq = () =>
      new NextRequest("http://localhost/api/mobile/auth/google/exchange", {
        method: "POST",
        body: JSON.stringify({ code, deviceLabel: "Pixel 8" }),
        headers: { "content-type": "application/json" },
      });

    const first = await POST(mkReq());
    expect(first.status).toBe(200);
    const body = await first.json();
    expect(body.success).toBe(true);
    expect(body.accessToken).toBe("mock-access");

    // Replaying the same code must fail 401
    const replay = await POST(mkReq());
    expect(replay.status).toBe(401);
  });
});
