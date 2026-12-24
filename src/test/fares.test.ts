import { describe, expect, it } from "vitest";
import { formatRupees, rupeesToPaise, stopDistancesToCampus } from "@/lib/fares/fare";
import { campusHasZoneFare, perTripAvailability, perTripBlockedMessage, perTripFareLabel, studentTripFarePaise, zoneTripFarePaise } from "@/lib/fares/zone-fare";

describe("zoneTripFarePaise (same rule as SQL ride_fare, 20270129)", () => {
  it("is the zone's per-trip fare when set", () => {
    expect(zoneTripFarePaise({ perTripFarePaise: 4000, isActive: true })).toBe(4000);
    expect(zoneTripFarePaise({ perTripFarePaise: 4000 })).toBe(4000); // is_active missing = active
  });
  it("is null when the fare is not set (never a default)", () => {
    expect(zoneTripFarePaise({ perTripFarePaise: null, isActive: true })).toBeNull();
    expect(zoneTripFarePaise({ isActive: true })).toBeNull();
    expect(zoneTripFarePaise({ perTripFarePaise: 0 })).toBeNull();
    expect(zoneTripFarePaise({ perTripFarePaise: -100 })).toBeNull();
    expect(zoneTripFarePaise(null)).toBeNull();
    expect(zoneTripFarePaise(undefined)).toBeNull();
  });
  it("is null when the zone is switched off", () => {
    expect(zoneTripFarePaise({ perTripFarePaise: 4000, isActive: false })).toBeNull();
  });
});

describe("studentTripFarePaise", () => {
  const zones = [
    { id: "zA", perTripFarePaise: 3000, isActive: true },
    { id: "zB", perTripFarePaise: 4000, isActive: true },
    { id: "zC", perTripFarePaise: null, isActive: true },
  ];
  it("prices by the student's zone, whatever the stop or bus", () => {
    expect(studentTripFarePaise({ zoneId: "zA" }, zones)).toBe(3000);
  });
  it("gives the new zone's fare when the student's stop moves to another zone", () => {
    const before = { zoneId: "zA" };
    const after = { ...before, zoneId: "zB" }; // updateHome sets students.zone_id to the new stop's zone
    expect(studentTripFarePaise(before, zones)).toBe(3000);
    expect(studentTripFarePaise(after, zones)).toBe(4000);
    expect(studentTripFarePaise({ zoneId: "zC" }, zones)).toBeNull();
  });
  it("is null without a zone or for an unknown zone", () => {
    expect(studentTripFarePaise({ zoneId: null }, zones)).toBeNull();
    expect(studentTripFarePaise({ zoneId: "nope" }, zones)).toBeNull();
  });
});

describe("perTripAvailability (getPlanOptions / choosePlan / student_pays_per_trip)", () => {
  it("open when the campus allows it and the zone has a fare", () => {
    expect(perTripAvailability(true, { perTripFarePaise: 4000, isActive: true })).toEqual({ perTripEnabled: true, farePaise: 4000, blocked: null });
  });
  it("not available when the zone has no fare", () => {
    expect(perTripAvailability(true, { perTripFarePaise: null, isActive: true })).toEqual({ perTripEnabled: false, farePaise: null, blocked: "ZONE_NO_FARE" });
    expect(perTripAvailability(true, null).blocked).toBe("ZONE_NO_FARE");
  });
  it("not available when the zone is inactive", () => {
    expect(perTripAvailability(true, { perTripFarePaise: 4000, isActive: false }).blocked).toBe("ZONE_NO_FARE");
  });
  it("not offered when the campus has it off", () => {
    const r = perTripAvailability(false, { perTripFarePaise: 4000, isActive: true });
    expect(r.perTripEnabled).toBe(false);
    expect(r.blocked).toBe("CAMPUS_OFF");
  });
  it("explains why", () => {
    expect(perTripBlockedMessage("CAMPUS_OFF", "Zone B")).toBe("Pay per trip is not offered on your campus.");
    expect(perTripBlockedMessage("ZONE_NO_FARE", "Zone B")).toContain("not available for Zone B");
    expect(perTripBlockedMessage("ZONE_NO_FARE", null)).toContain("your zone");
    expect(perTripBlockedMessage(null, "Zone B")).toBeNull();
  });
});

describe("campusHasZoneFare (turning pay per trip on)", () => {
  it("needs an active zone of that campus with a fare", () => {
    expect(campusHasZoneFare([{ campusId: "c1", perTripFarePaise: 4000, isActive: true }], "c1")).toBe(true);
    expect(campusHasZoneFare([{ campusId: "c1", perTripFarePaise: null, isActive: true }], "c1")).toBe(false);
    expect(campusHasZoneFare([{ campusId: "c1", perTripFarePaise: 4000, isActive: false }], "c1")).toBe(false);
    expect(campusHasZoneFare([{ campusId: "c2", perTripFarePaise: 4000, isActive: true }], "c1")).toBe(false);
    expect(campusHasZoneFare([], "c1")).toBe(false);
  });
});

describe("plan label", () => {
  it("shows the fare per trip with the zone", () => {
    expect(perTripFareLabel(4000, "Zone B")).toBe("₹40 per trip (Zone B)");
    expect(perTripFareLabel(4050, null)).toBe("₹40.50 per trip");
  });
  it("is null when the fare is not set", () => {
    expect(perTripFareLabel(null, "Zone B")).toBeNull();
    expect(perTripFareLabel(0, "Zone B")).toBeNull();
  });
});

describe("money helpers", () => {
  it("formats rupees", () => {
    expect(formatRupees(11000)).toBe("₹110");
    expect(formatRupees(4550)).toBe("₹45.50");
  });
  it("parses rupees into paise", () => {
    expect(rupeesToPaise("12.5")).toBe(1250);
    expect(rupeesToPaise(8)).toBe(800);
    expect(rupeesToPaise("-1")).toBeNull();
    expect(rupeesToPaise("abc")).toBeNull();
  });
});

describe("stopDistancesToCampus", () => {
  it("sums the legs after each stop when the campus is at the end", () => {
    // s0 -2km- s1 -3km- s2 -1.5km- campus
    expect(stopDistancesToCampus([2, 3, 1.5], 3, true)).toEqual([6500, 4500, 1500]);
  });
  it("sums the legs before each stop when the campus is at the start", () => {
    // campus -1.5km- s0 -3km- s1 -2km- s2
    expect(stopDistancesToCampus([1.5, 3, 2], 3, false)).toEqual([1500, 4500, 6500]);
  });
  it("rejects a leg count that does not match the stops", () => {
    expect(() => stopDistancesToCampus([1, 2], 3, true)).toThrow();
  });
});

import { checkFareSave, fareInput, NO_ZONE_FARE_ERROR, toFareZone } from "@/lib/fares/settings";
describe("fare settings input", () => {
  const ok = { campusId: "c1", subscriptionEnabled: true, perTripEnabled: true };
  it("accepts a normal setting", () => expect(fareInput.safeParse(ok).success).toBe(true));
  it("refuses both ways to pay off", () => expect(fareInput.safeParse({ ...ok, subscriptionEnabled: false, perTripEnabled: false }).success).toBe(false));
  it("ignores the old distance rates sent by older app builds", () => {
    const r = fareInput.safeParse({ ...ok, baseRupees: 10, perKmRupees: 8, minRupees: 20, roundToRupees: 5 });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data).toEqual(ok);
  });
  it("refuses a missing campus or switch", () => {
    expect(fareInput.safeParse({ subscriptionEnabled: true, perTripEnabled: false }).success).toBe(false);
    expect(fareInput.safeParse({ campusId: "c1", subscriptionEnabled: true }).success).toBe(false);
  });
});
describe("checkFareSave (server rule)", () => {
  const zone = (over: Record<string, unknown>) => toFareZone({ id: "z1", campus_id: "c1", code: "ZONE_B", name: "Zone B", is_active: true, per_trip_fare_paise: 4000, ...over });
  const input = { campusId: "c1", subscriptionEnabled: true, perTripEnabled: true };
  it("allows pay per trip with an active zone fare", () => expect(checkFareSave(input, [zone({})])).toBeNull());
  it("refuses pay per trip while no active zone of the campus has a fare", () => {
    expect(checkFareSave(input, [])).toBe(NO_ZONE_FARE_ERROR);
    expect(checkFareSave(input, [zone({ per_trip_fare_paise: null })])).toBe(NO_ZONE_FARE_ERROR);
    expect(checkFareSave(input, [zone({ is_active: false })])).toBe(NO_ZONE_FARE_ERROR);
    expect(checkFareSave(input, [zone({ campus_id: "c2" })])).toBe(NO_ZONE_FARE_ERROR);
  });
  it("does not need a fare for the semester pass only", () => {
    expect(checkFareSave({ ...input, perTripEnabled: false }, [])).toBeNull();
  });
  it("reads a zone without the fare column (before 20270128) as not set", () => {
    const z = toFareZone({ id: "z1", campus_id: "c1", code: "ZONE_B", name: "Zone B", is_active: null });
    expect(z).toEqual({ id: "z1", campusId: "c1", code: "ZONE_B", name: "Zone B", isActive: true, perTripFarePaise: null });
  });
});
