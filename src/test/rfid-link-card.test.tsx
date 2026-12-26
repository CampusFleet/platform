import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  RFID_LINK_INITIAL,
  RfidLinkView,
  rfidLinkReducer,
  formatCountdown,
  secondsLeft,
  type RfidLinkState,
} from "@/components/portal/RfidLinkCard";
import { cancelRfidLink, getRfidLinkStatus, startRfidLink } from "@/components/portal/rfid-link-api";

/**
 * The repo has no DOM test environment (vitest runs in node, no jsdom / testing-library), so the card is
 * tested through its parts: the fetch helpers with a mocked fetch, the pure state machine the component
 * dispatches into, and the static markup of each state. `flow()` chains them the way the component does.
 */
const NOW = Date.parse("2027-01-20T06:30:00Z");
const EXPIRES = new Date(NOW + 120_000).toISOString();
const render = (state: RfidLinkState, nowMs = NOW) =>
  renderToStaticMarkup(<RfidLinkView state={state} nowMs={nowMs} />).replace(/<!-- -->/g, "").replace(/&#x27;/g, "'");

type Reply = { status?: number; body?: unknown } | Error;
function mockFetch(...replies: Reply[]) {
  const fn = vi.fn(async () => {
    const r = replies.shift();
    if (!r) throw new Error("unexpected fetch");
    if (r instanceof Error) throw r;
    const status = r.status ?? 200;
    return new Response(r.body === undefined ? "" : JSON.stringify(r.body), { status, headers: { "content-type": "application/json" } });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

const eligible = (claim: unknown = null) => ({ body: { eligible: true, busNumber: "37", claim } });

/** Mount: one GET into the reducer. */
async function mount() {
  return rfidLinkReducer(RFID_LINK_INITIAL, { type: "status", status: await getRfidLinkStatus() });
}
/** Click "Link RFID card": POST into the reducer. */
async function click(state: RfidLinkState) {
  const res = await startRfidLink();
  return rfidLinkReducer(state, res.ok ? { type: "started", busNumber: res.busNumber, expiresAt: res.expiresAt } : { type: "startFailed", code: res.code });
}
/** One 2 s poll. */
async function poll(state: RfidLinkState) {
  return rfidLinkReducer(state, { type: "status", status: await getRfidLinkStatus() });
}

afterEach(() => vi.unstubAllGlobals());

describe("RfidLinkCard: visibility", () => {
  it("renders nothing while loading", () => {
    expect(render(RFID_LINK_INITIAL)).toBe("");
  });

  it("stays hidden when not eligible", async () => {
    mockFetch({ body: { eligible: false } });
    const s = await mount();
    expect(s.kind).toBe("hidden");
    expect(render(s)).toBe("");
  });

  it("stays hidden when the request fails (network, 403, 500, bad body)", async () => {
    for (const reply of [new Error("offline"), { status: 403, body: { code: "NOT_ELIGIBLE" } }, { status: 500, body: {} }, { body: "nope" }, { body: { eligible: true } }] as Reply[]) {
      mockFetch(reply);
      const s = await mount();
      expect(s.kind).toBe("hidden");
      expect(render(s)).toBe("");
    }
  });

  it("eligible with no claim shows the bus and the Link button", async () => {
    const f = mockFetch(eligible());
    const s = await mount();
    expect(f).toHaveBeenCalledWith("/api/students/rfid-link", expect.objectContaining({ cache: "no-store" }));
    const html = render(s);
    expect(html).toContain("Link your RFID card");
    expect(html).toContain("RFID is on for Bus 37. Link a new card to yourself.");
    expect(html).toContain("Link RFID card</button>");
    expect(html).toContain("h-11"); // 44 px target
  });
});

describe("RfidLinkCard: linking flow", () => {
  it("click → waiting with the bus, a 2:00 countdown, Cancel and live regions", async () => {
    mockFetch(eligible());
    let s = await mount();
    const f = mockFetch({ body: { ok: true, busNumber: "37", expiresAt: EXPIRES } });
    s = await click(s);
    expect(f).toHaveBeenCalledWith("/api/students/rfid-link", expect.objectContaining({ method: "POST" }));
    expect(s).toEqual({ kind: "waiting", busNumber: "37", expiresAt: EXPIRES });
    const html = render(s);
    expect(html).toContain("Tap your new card on Bus 37's reader now");
    expect(html).toContain("2:00");
    expect(html).toContain('role="timer"');
    expect(html).toContain('aria-live="polite"');
    expect(html).toContain("Waiting"); // word, not colour only
    expect(html).toContain("Cancel</button>");
    expect(render(s, NOW + 75_500)).toContain("0:45");
  });

  it("poll still waiting keeps the countdown; poll linked shows success", async () => {
    let s: RfidLinkState = { kind: "waiting", busNumber: "37", expiresAt: EXPIRES };
    mockFetch(eligible({ state: "waiting", expiresAt: EXPIRES }));
    s = await poll(s);
    expect(s.kind).toBe("waiting");
    mockFetch(eligible({ state: "linked", expiresAt: EXPIRES }));
    s = await poll(s);
    expect(s.kind).toBe("linked");
    expect(render(s)).toContain("Card linked. Tap it on the reader when you board.");
  });

  it("a poll that turns ineligible while waiting means the card linked; the next load hides it", async () => {
    let s: RfidLinkState = { kind: "waiting", busNumber: "37", expiresAt: EXPIRES };
    mockFetch({ body: { eligible: false } });
    s = await poll(s);
    expect(s.kind).toBe("linked");
    mockFetch({ body: { eligible: false } });
    expect((await mount()).kind).toBe("hidden");
  });

  it("a failed poll keeps waiting", async () => {
    const s: RfidLinkState = { kind: "waiting", busNumber: "37", expiresAt: EXPIRES };
    mockFetch(new Error("offline"));
    expect(await poll(s)).toEqual(s);
  });

  it("expired → message and a retry button", async () => {
    mockFetch(eligible({ state: "expired", expiresAt: EXPIRES }));
    const s = await poll({ kind: "waiting", busNumber: "37", expiresAt: EXPIRES });
    expect(s).toEqual({ kind: "idle", busNumber: "37", notice: "expired" });
    const html = render(s);
    expect(html).toContain("No card was tapped. Try again.");
    expect(html).toContain("Try again</button>");
    // The local timer ends the wait too if the server never answers.
    expect(rfidLinkReducer({ kind: "waiting", busNumber: "37", expiresAt: EXPIRES }, { type: "timedOut" })).toEqual(s);
  });

  it("failed CARD_TAKEN → another student's card message", async () => {
    mockFetch(eligible({ state: "failed", expiresAt: EXPIRES, reason: "CARD_TAKEN" }));
    const s = await poll({ kind: "waiting", busNumber: "37", expiresAt: EXPIRES });
    const html = render(s);
    expect(html).toContain("This card belongs to another student. Use a new card or ask your transport engineer.");
    expect(html).toContain('role="alert"');
  });

  it("409 BUS_BUSY → try again in 2 minutes", async () => {
    mockFetch(eligible());
    let s = await mount();
    mockFetch({ status: 409, body: { error: "busy", code: "BUS_BUSY" } });
    s = await click(s);
    expect(s).toEqual({ kind: "idle", busNumber: "37", notice: "BUS_BUSY" });
    expect(render(s)).toContain("Another student is linking a card on this bus. Try again in 2 minutes.");
  });

  it("429 RATE_LIMITED → too many tries, button disabled", async () => {
    mockFetch(eligible());
    let s = await mount();
    mockFetch({ status: 429, body: { code: "RATE_LIMITED" } });
    s = await click(s);
    const html = render(s);
    expect(html).toContain("Too many tries. Try again in an hour.");
    expect(html).toMatch(/<button[^>]*disabled/);
  });

  it("403 on start hides the card", async () => {
    mockFetch(eligible());
    let s = await mount();
    mockFetch({ status: 403, body: { code: "NOT_ELIGIBLE" } });
    s = await click(s);
    expect(s.kind).toBe("hidden");
    expect(render(s)).toBe("");
  });

  it("Cancel sends DELETE and returns to the Link button", async () => {
    const f = mockFetch({ body: { ok: true } });
    expect(await cancelRfidLink()).toBe(true);
    expect(f).toHaveBeenCalledWith("/api/students/rfid-link", expect.objectContaining({ method: "DELETE" }));
    const s = rfidLinkReducer({ kind: "waiting", busNumber: "37", expiresAt: EXPIRES }, { type: "cancelled" });
    expect(render(s)).toContain("Link RFID card</button>");
  });

  it("never shows trip ids or codes", async () => {
    mockFetch({ body: { eligible: true, busNumber: "37", tripId: "trip-123", tripCode: "TC-9", claim: { state: "waiting", expiresAt: EXPIRES, tripId: "trip-123" } } });
    const html = render(await mount());
    expect(html).not.toMatch(/trip/i);
    expect(html).not.toContain("TC-9");
  });
});

describe("countdown helpers", () => {
  it("clamps to 0..120 and formats m:ss", () => {
    expect(secondsLeft(EXPIRES, NOW - 60_000)).toBe(120);
    expect(secondsLeft(EXPIRES, NOW + 200_000)).toBe(0);
    expect(secondsLeft("bad", NOW)).toBe(0);
    expect(formatCountdown(65)).toBe("1:05");
  });
});
