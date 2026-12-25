import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { applyHold, canAutoStart, runAutoTour } from "@/components/tour/TourProvider";

describe("canAutoStart", () => {
  const base = { ready: true, held: false, replay: false, startedBefore: false };
  it("starts a fresh tour when ready and not held", () => expect(canAutoStart(base)).toBe(true));
  it("never while held, including ?tour= replays", () => {
    expect(canAutoStart({ ...base, held: true })).toBe(false);
    expect(canAutoStart({ ...base, held: true, replay: true })).toBe(false);
  });
  it("not before ready", () => expect(canAutoStart({ ...base, ready: false })).toBe(false));
  it("once per page load unless replayed", () => {
    expect(canAutoStart({ ...base, startedBefore: true })).toBe(false);
    expect(canAutoStart({ ...base, startedBefore: true, replay: true })).toBe(true);
  });
});

describe("applyHold", () => {
  it("is held while any key is on", () => {
    const s = new Set<string>();
    expect(applyHold(s, "intro-video", true)).toBe(true);
    expect(applyHold(s, "other", true)).toBe(true);
    expect(applyHold(s, "intro-video", false)).toBe(true);
    expect(applyHold(s, "other", false)).toBe(false);
    expect(applyHold(s, "never-added", false)).toBe(false);
  });
});

/** useAutoTour's effect: re-run with new `held` like React does (cleanup, then the new effect). */
describe("runAutoTour (useAutoTour effect)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const flush = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms);
  };

  it("waits while held and starts 600 ms after release", async () => {
    const start = vi.fn();
    const isSeen = vi.fn(async () => false);
    let cleanup = runAutoTour({ ready: true, held: true, replay: false, startedBefore: false, isSeen, start });
    await flush(5000);
    expect(start).not.toHaveBeenCalled();
    expect(isSeen).not.toHaveBeenCalled();
    cleanup();
    cleanup = runAutoTour({ ready: true, held: false, replay: false, startedBefore: false, isSeen, start });
    await flush(599);
    expect(start).not.toHaveBeenCalled();
    await flush(1);
    expect(start).toHaveBeenCalledTimes(1);
    cleanup();
  });

  it("a hold that comes on during the 600 ms wait cancels the start", async () => {
    const start = vi.fn();
    const cleanup = runAutoTour({ ready: true, held: false, replay: false, startedBefore: false, isSeen: async () => false, start });
    await flush(300);
    cleanup(); // held flipped → effect cleanup
    runAutoTour({ ready: true, held: true, replay: false, startedBefore: false, isSeen: async () => false, start });
    await flush(2000);
    expect(start).not.toHaveBeenCalled();
  });

  it("a ?tour= replay also waits for the release, then starts without the seen check", async () => {
    const start = vi.fn();
    const isSeen = vi.fn(async () => true);
    const c1 = runAutoTour({ ready: true, held: true, replay: true, startedBefore: true, isSeen, start });
    await flush(1000);
    expect(start).not.toHaveBeenCalled();
    c1();
    runAutoTour({ ready: true, held: false, replay: true, startedBefore: true, isSeen, start });
    await flush(600);
    expect(start).toHaveBeenCalledTimes(1);
    expect(isSeen).not.toHaveBeenCalled();
  });

  it("does not start a tour already seen on the account", async () => {
    const start = vi.fn();
    runAutoTour({ ready: true, held: false, replay: false, startedBefore: false, isSeen: async () => true, start });
    await flush(600);
    expect(start).not.toHaveBeenCalled();
  });

  it("a running tour (started this page load) is not restarted when a hold comes and goes", async () => {
    const start = vi.fn();
    runAutoTour({ ready: true, held: true, replay: false, startedBefore: true, isSeen: async () => false, start });
    runAutoTour({ ready: true, held: false, replay: false, startedBefore: true, isSeen: async () => false, start });
    await flush(2000);
    expect(start).not.toHaveBeenCalled();
  });
});
