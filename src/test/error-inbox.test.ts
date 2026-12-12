import { describe, expect, it } from "vitest";
import { redactQuery, redactValue, scrubText } from "@/lib/errors/redact";
import { fingerprintOf, normalizeMessage, routePattern } from "@/lib/errors/fingerprint";
import { shouldAlert } from "@/lib/errors/alert-rules";

describe("error inbox: secrets never stored", () => {
  it("removes secret keys, tokens and images", () => {
    const v = redactValue({
      email: "a@b.in",
      otp: "123456",
      password: "x",
      nested: { accessToken: "abc", cookie: "s=1", ok: "fine" },
      photo: `data:image/jpeg;base64,${"A".repeat(4000)}`,
      list: Array.from({ length: 60 }, (_, i) => i),
    }) as any;
    expect(v.otp).toBe("[removed]");
    expect(v.password).toBe("[removed]");
    expect(v.nested.accessToken).toBe("[removed]");
    expect(v.nested.cookie).toBe("[removed]");
    expect(v.nested.ok).toBe("fine");
    expect(v.photo).toMatch(/^\[image \d+ KB\]$/);
    expect(v.list).toHaveLength(51);
    expect(scrubText("Bearer abcdefghijklmnop and eyJhbGciOiJIUzI1.eyJzdWIiOiIxMjM0.SflKxwRJSMeKKF2QT4")).toBe("Bearer [removed] and [removed]");
    expect(redactQuery("?date=2026-12-12&token=abc&otp=1")).toBe("date=2026-12-12&token=[removed]&otp=[removed]");
  });
});

describe("error inbox: grouping and alerts", () => {
  it("groups the same error across ids and numbers", () => {
    expect(normalizeMessage('Bus 37 not found for trip "trip-2026-abc"')).toBe('Bus # not found for trip "…"');
    expect(routePattern("/api/transport-manager/buses/53/live-url?x=1")).toBe("/api/transport-manager/buses/:id/live-url");
    const a = fingerprintOf({ kind: "server", message: "Bus 37 not found", path: "/api/buses/37" });
    const b = fingerprintOf({ kind: "server", message: "Bus 4 not found", path: "/api/buses/4" });
    const c = fingerprintOf({ kind: "client", message: "Bus 4 not found", path: "/api/buses/4" });
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).toMatch(/^server-[0-9a-f]{8}$/);
  });

  it("alerts on new, reopened and spiking errors, never on ignored", () => {
    expect(shouldAlert({ isNew: true, reopened: false, lastHour: 1, prevHour: 0 })).toBe(true);
    expect(shouldAlert({ isNew: false, reopened: true, lastHour: 1, prevHour: 0 })).toBe(true);
    expect(shouldAlert({ isNew: false, reopened: false, lastHour: 12, prevHour: 2 })).toBe(true);
    expect(shouldAlert({ isNew: false, reopened: false, lastHour: 12, prevHour: 5 })).toBe(false);
    expect(shouldAlert({ isNew: false, reopened: false, lastHour: 5, prevHour: 0 })).toBe(false);
    expect(shouldAlert({ isNew: true, reopened: false, lastHour: 1, prevHour: 0, status: "ignored" })).toBe(false);
  });
});

describe("error inbox: request bodies", () => {
  it("keeps the body a handler read, by request id", async () => {
    const { installErrorCapture, capturedBody } = await import("@/lib/errors/server-capture");
    installErrorCapture();
    const req = new Request("http://x/api/y", { method: "POST", headers: { "x-request-id": "req-1", "content-type": "application/json" }, body: JSON.stringify({ busId: 4, otp: "1234" }) });
    expect(await req.json()).toEqual({ busId: 4, otp: "1234" });
    expect(capturedBody("req-1")).toEqual({ busId: 4, otp: "1234" }); // otp is removed later by redactValue
    expect((redactValue(capturedBody("req-1")) as any).otp).toBe("[removed]");
    const fd = new FormData();
    fd.set("name", "Ravi");
    const r2 = new Request("http://x/api/z", { method: "POST", headers: { "x-request-id": "req-2" }, body: fd });
    await r2.formData();
    expect(capturedBody("req-2")).toEqual({ name: "Ravi" });
  });
});
