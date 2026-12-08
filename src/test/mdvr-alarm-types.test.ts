import { describe, expect, it } from "vitest";
import { alarmName, classifyAlarm, LAGAAM_ALARM_NAMES } from "@/lib/mdvr/alarm-types";
import { alarmDedupeKey, alarmMessage, alarmTitle, istClock, nearestPlace, planAlarmNotifications, type FreshAlarm } from "@/lib/mdvr/alarm-notify";

describe("alarmName", () => {
  it("maps Lagaam codes to plain names", () => {
    expect(alarmName(2)).toBe("Emergency (SOS) button pressed");
    expect(alarmName(16)).toBe("Ignition on (ACC on)");
    expect(alarmName(66)).toBe("Ignition off (ACC off)");
    expect(alarmName(161)).toBe("Main power off");
    expect(alarmName("11")).toBe("Overspeed");
    expect(alarmName(400)).toBe("Front car collision warning");
    expect(alarmName(52)).toBe("Emergency button alarm ended");
  });
  it("names unknown codes with the number", () => {
    expect(alarmName(99999)).toBe("Recorder alarm (type 99999)");
    expect(alarmName(0)).toBe("Recorder alarm");
    expect(alarmName(null)).toBe("Recorder alarm");
  });
  it("has no 'Start' / 'undefined' left in the generated table", () => {
    for (const n of Object.values(LAGAAM_ALARM_NAMES)) {
      expect(n).not.toMatch(/ Start$/);
      expect(n).not.toMatch(/undefined/);
    }
  });
});

describe("classifyAlarm", () => {
  it("critical: SOS, collision / rollover, smoke, power cut, camera covered", () => {
    for (const t of [2, 219, 1236, 1242, 441, 194, 161, 206, 155, 5]) expect(classifyAlarm(t)).toBe("critical");
  });
  it("informational: ignition on/off, parking, online/offline, events and any 'ended'", () => {
    for (const t of [16, 66, 14, 64, 17, 67, 52, 269, 630, 109]) expect(classifyAlarm(t)).toBe("informational");
  });
  it("normal: everything else, including unknown codes", () => {
    for (const t of [11, 4, 18, 10, 600, 12345]) expect(classifyAlarm(t)).toBe("normal");
  });
});

const a = (guid: string, type: number, alarmAt: string | null = null): FreshAlarm => ({ guid, type, alarmAt, latitude: null, longitude: null });

describe("planAlarmNotifications", () => {
  it("drops informational alarms, keeps the latest per type, critical first", () => {
    const plan = planAlarmNotifications([
      a("g1", 16, "2026-12-10T02:00:00Z"),
      a("g2", 11, "2026-12-10T02:00:00Z"),
      a("g3", 11, "2026-12-10T02:05:00Z"),
      a("g4", 2, "2026-12-10T01:00:00Z"),
      a("g5", 66),
    ]);
    expect(plan.map((p) => [p.guid, p.kind])).toEqual([
      ["g4", "critical"],
      ["g3", "normal"],
    ]);
    expect(plan[1].name).toBe("Overspeed");
  });
  it("returns nothing for informational-only polls", () => {
    expect(planAlarmNotifications([a("x", 16), a("y", 67)])).toEqual([]);
  });
});

describe("dedupe and message", () => {
  it("one key per bus per alarm type", () => {
    expect(alarmDedupeKey(4, 11)).toBe("mdvr:alarm-notified:4:11");
    expect(alarmDedupeKey(4, 11)).not.toBe(alarmDedupeKey(4, 12));
    expect(alarmDedupeKey(4, 11)).not.toBe(alarmDedupeKey(5, 11));
  });
  it("formats time in IST", () => {
    expect(istClock("2026-12-10T02:15:00Z")).toBe("07:45");
  });
  it("writes the message with place and hourly count", () => {
    expect(alarmMessage({ name: "Overspeed", busNumber: 4, alarmAt: "2026-12-10T02:15:00Z", place: "Clock Tower", countLastHour: 3 })).toBe(
      "Overspeed on Bus 4 at 07:45 (IST), near Clock Tower · 3 times in the last hour"
    );
    expect(alarmMessage({ name: "Overspeed", busNumber: 4, alarmAt: "2026-12-10T02:15:00Z", countLastHour: 1 })).toBe("Overspeed on Bus 4 at 07:45 (IST)");
    expect(alarmTitle("Overspeed", 4)).toBe("Bus 4: Overspeed");
    expect(alarmTitle("Overspeed", null)).toBe("A bus: Overspeed");
  });
  it("names the nearest stop within 2 km only", () => {
    const stops = [
      { name: "Far", latitude: 29.5, longitude: 79.9 },
      { name: "Gate 2", latitude: 30.2701, longitude: 77.9951 },
    ];
    expect(nearestPlace(30.27, 77.995, stops)).toBe("Gate 2");
    expect(nearestPlace(28.0, 77.0, stops)).toBeNull();
    expect(nearestPlace(null, null, stops)).toBeNull();
  });
});
