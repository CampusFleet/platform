import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { chain } from "./helpers/supabase-chain";

const sendNotification = vi.fn();
vi.mock("web-push", () => ({ default: { sendNotification: (...a: unknown[]) => sendNotification(...a) } }));
vi.mock("@/lib/supabaseClient", () => ({ supabaseAdmin: { from: vi.fn() } }));
vi.mock("@/lib/jwt", () => ({ getSessionFromRequest: vi.fn() }));

import { supabaseAdmin } from "@/lib/supabaseClient";
import { getSessionFromRequest } from "@/lib/jwt";
import { sendPush, isPushConfigured } from "@/lib/push/send";
import { POST, DELETE } from "@/app/api/push/subscribe/route";

const from = supabaseAdmin.from as unknown as ReturnType<typeof vi.fn>;
const session = getSessionFromRequest as unknown as ReturnType<typeof vi.fn>;

const ENDPOINT = "https://fcm.googleapis.com/fcm/send/abc123";
const validSub = { endpoint: ENDPOINT, expirationTime: null, keys: { p256dh: "BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM", auth: "tBHItJI5svbpez7KI4CCXg" } };
const payload = { title: "Bus 4: more people than boarded", body: "Check who has not scanned.", url: "/transport-manager/buses/4" };

function setVapid() {
  process.env.VAPID_PUBLIC_KEY = "test-public";
  process.env.VAPID_PRIVATE_KEY = "test-private";
  process.env.VAPID_SUBJECT = "mailto:test@example.edu";
}

const req = (method: string, body: unknown) =>
  new NextRequest("http://localhost/api/push/subscribe", {
    method,
    headers: { "content-type": "application/json", "user-agent": "vitest" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.VAPID_PUBLIC_KEY;
  delete process.env.VAPID_PRIVATE_KEY;
  delete process.env.VAPID_SUBJECT;
});
afterEach(() => vi.restoreAllMocks());

describe("sendPush", () => {
  it("returns configured:false without VAPID env and does not touch the database", async () => {
    expect(isPushConfigured()).toBe(false);
    const r = await sendPush(["u1"], payload);
    expect(r).toEqual({ sent: 0, failed: 0, pruned: 0, configured: false });
    expect(from).not.toHaveBeenCalled();
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it("returns configured:false when the table is missing", async () => {
    setVapid();
    from.mockReturnValue(chain({ error: { code: "42P01", message: "relation does not exist" } }));
    const r = await sendPush(["u1"], payload);
    expect(r.configured).toBe(false);
  });

  it("deletes subscriptions the push service reports as gone (410) and counts sent ones", async () => {
    setVapid();
    const rows = [
      { id: "s-ok", endpoint: ENDPOINT, p256dh: "p", auth: "a" },
      { id: "s-gone", endpoint: "https://updates.push.services.mozilla.com/wpush/v2/x", p256dh: "p", auth: "a" },
      { id: "s-err", endpoint: "https://web.push.apple.com/xyz", p256dh: "p", auth: "a" },
    ];
    const builders: any[] = [];
    from.mockImplementation(() => {
      const b = builders.length === 0 ? chain({ data: rows }) : chain({});
      builders.push(b);
      return b;
    });
    sendNotification.mockImplementation(async (sub: { endpoint: string }, _body: string, opts: any) => {
      expect(opts.TTL).toBe(300);
      expect(opts.urgency).toBe("high");
      if (sub.endpoint.includes("mozilla")) throw Object.assign(new Error("Gone"), { statusCode: 410 });
      if (sub.endpoint.includes("apple")) throw Object.assign(new Error("Server error"), { statusCode: 500 });
      return { statusCode: 201 };
    });

    const r = await sendPush(["u1", "u1", ""], { ...payload, requireInteraction: true });
    expect(r).toEqual({ sent: 1, failed: 1, pruned: 1, configured: true });

    const calls = builders.flatMap((b) => b.__calls as { method: string; args: any[] }[]);
    expect(calls).toContainEqual({ method: "in", args: ["user_id", ["u1"]] });
    const deleteIdx = builders.findIndex((b) => b.__calls.some((c: any) => c.method === "delete"));
    expect(deleteIdx).toBeGreaterThan(0);
    expect(builders[deleteIdx].__calls).toContainEqual({ method: "in", args: ["id", ["s-gone"]] });
    expect(calls).toContainEqual({ method: "update", args: [{ last_error: "HTTP 500" }] });
  });
});

describe("/api/push/subscribe", () => {
  it("requires a session", async () => {
    session.mockResolvedValue(null);
    const res = await POST(req("POST", validSub));
    expect(res.status).toBe(401);
  });

  it("rejects invalid bodies and non push-service endpoints", async () => {
    setVapid();
    session.mockResolvedValue({ userId: "u-session", role: "student" });
    for (const bad of [
      "not json",
      {},
      { endpoint: ENDPOINT },
      { ...validSub, endpoint: "http://fcm.googleapis.com/x" },
      { ...validSub, endpoint: "https://evil.example.com/hook" },
      { ...validSub, keys: { p256dh: "has spaces and !!", auth: "x" } },
    ]) {
      const res = await POST(req("POST", bad));
      expect(res.status).toBe(400);
    }
    expect(from).not.toHaveBeenCalled();
  });

  it("binds the subscription to the session user, ignoring any userId in the body", async () => {
    setVapid();
    session.mockResolvedValue({ userId: "u-session", role: "student" });
    const builders: any[] = [];
    from.mockImplementation(() => {
      const b = chain({ data: [] });
      builders.push(b);
      return b;
    });
    const res = await POST(req("POST", { ...validSub, userId: "someone-else" }));
    expect(res.status).toBe(200);
    const upsert = builders[0].__calls.find((c: any) => c.method === "upsert");
    expect(upsert.args[0]).toMatchObject({ user_id: "u-session", endpoint: ENDPOINT, p256dh: validSub.keys.p256dh, auth: validSub.keys.auth, user_agent: "vitest" });
    expect(upsert.args[1]).toEqual({ onConflict: "endpoint" });
  });

  it("drops the oldest subscriptions beyond 10 per user", async () => {
    setVapid();
    session.mockResolvedValue({ userId: "u-session", role: "student" });
    const ids = Array.from({ length: 12 }, (_, i) => ({ id: `s${i}` }));
    const builders: any[] = [];
    from.mockImplementation(() => {
      const b = builders.length === 1 ? chain({ data: ids }) : chain({});
      builders.push(b);
      return b;
    });
    const res = await POST(req("POST", validSub));
    expect(res.status).toBe(200);
    expect(builders[2].__calls).toContainEqual({ method: "eq", args: ["user_id", "u-session"] });
    expect(builders[2].__calls).toContainEqual({ method: "in", args: ["id", ["s10", "s11"]] });
  });

  it("returns 503 when push is not configured", async () => {
    session.mockResolvedValue({ userId: "u-session", role: "student" });
    const res = await POST(req("POST", validSub));
    expect(res.status).toBe(503);
  });

  it("DELETE only removes the caller's own subscription", async () => {
    session.mockResolvedValue({ userId: "u-session", role: "student" });
    const b = chain({});
    from.mockReturnValue(b);
    const res = await DELETE(req("DELETE", { endpoint: ENDPOINT }));
    expect(res.status).toBe(200);
    expect(b.__calls).toContainEqual({ method: "eq", args: ["user_id", "u-session"] });
    expect(b.__calls).toContainEqual({ method: "eq", args: ["endpoint", ENDPOINT] });
  });
});
