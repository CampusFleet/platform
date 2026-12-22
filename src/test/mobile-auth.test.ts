import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const st = vi.hoisted(() => ({
  tokens: [] as any[],
  user: { id: "u1", email: "student@gehu.ac.in", full_name: "Test Rider", role: "student", campus_id: "c1", photo_url: null } as any,
}));

vi.mock("@/lib/supabaseClient", () => {
  const client = {
    from: (table: string) => {
      const filters: Record<string, any> = {};
      const self: any = {
        select: () => self,
        eq: (k: string, v: any) => {
          filters[k] = v;
          return self;
        },
        is: (k: string, v: any) => {
          filters[k] = v;
          return self;
        },
        maybeSingle: async () => {
          if (table === "users") return { data: st.user?.id === filters.id ? st.user : null, error: null };
          const row = st.tokens.find((t) => Object.entries(filters).every(([k, v]) => (v === null ? t[k] == null : t[k] === v)));
          return { data: row ?? null, error: null };
        },
        insert: (values: any) => {
          const row = { id: `rt-${st.tokens.length + 1}`, revoked_at: null, ...values };
          st.tokens.push(row);
          return {
            select: () => ({ single: async () => ({ data: { id: row.id }, error: null }) }),
            then: (r: any) => r({ error: null }),
          };
        },
        update: (values: any) => {
          const uf: Record<string, any> = {};
          const u: any = {
            eq: (k: string, v: any) => { uf[k] = v; return u; },
            is: (k: string, v: any) => { uf[k] = v; return u; },
            select: () => ({
              maybeSingle: async () => {
                const row = st.tokens.find((t) => Object.entries(uf).every(([k, v]) => (v === null ? t[k] == null : t[k] === v)));
                if (!row) return { data: null, error: null };
                Object.assign(row, values);
                return { data: { id: row.id }, error: null };
              },
            }),
            then: (r: any) => {
              st.tokens.filter((t) => Object.entries(uf).every(([k, v]) => (v === null ? t[k] == null : t[k] === v))).forEach((t) => Object.assign(t, values));
              return r({ error: null });
            },
          };
          return u;
        },
      };
      return self;
    },
  };
  return { supabaseAdmin: client, db: client };
});

import { extractBearerToken, verifyToken } from "@/lib/jwt";
import { hashRefreshToken, issueMobileSession, revokeRefreshToken, rotateRefreshToken } from "@/lib/mobile/auth";

beforeEach(() => {
  st.tokens = [];
});

describe("mobile auth", () => {
  it("extracts Authorization: Bearer tokens only", () => {
    expect(extractBearerToken(new NextRequest("http://localhost/api/test", { headers: { authorization: "Bearer abc.def.ghi" } }))).toBe("abc.def.ghi");
    expect(extractBearerToken(new NextRequest("http://localhost/api/test", { headers: { authorization: "Basic xyz" } }))).toBeNull();
    expect(extractBearerToken(new NextRequest("http://localhost/api/test"))).toBeNull();
  });

  it("issues, rotates, rejects replay, and revokes refresh tokens", async () => {
    const s1 = await issueMobileSession(st.user, "Pixel 8");
    expect(st.tokens[0].token_hash).toBe(hashRefreshToken(s1.refreshToken));
    expect(st.tokens[0].token_hash).not.toBe(s1.refreshToken);
    const payload = await verifyToken(s1.accessToken);
    expect(payload?.userId).toBe("u1");
    expect(payload?.role).toBe("student");

    const s2 = await rotateRefreshToken(s1.refreshToken, "Pixel 8");
    expect(s2).not.toBeNull();
    expect(s2!.refreshToken).not.toBe(s1.refreshToken);

    // Replaying the rotated token fails
    expect(await rotateRefreshToken(s1.refreshToken, "Pixel 8")).toBeNull();

    // Revoking the new token invalidates it
    await revokeRefreshToken(s2!.refreshToken);
    expect(await rotateRefreshToken(s2!.refreshToken, "Pixel 8")).toBeNull();
  });
});
