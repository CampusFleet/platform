import { describe, expect, it } from "vitest";
import { mapZoneRow, parseZoneFare } from "@/lib/admin/zones";
import { parseTripFareField, perTripFareRupees, tripFareFieldFromPaise, zoneFareText } from "@/lib/fares/zone-fare";

describe("per-trip fare input (zod)", () => {
  it("accepts null (not set) and amounts above ₹0 up to ₹10,000", () => {
    expect(perTripFareRupees.safeParse(null).success).toBe(true);
    expect(perTripFareRupees.safeParse(40).success).toBe(true);
    expect(perTripFareRupees.safeParse(12.5).success).toBe(true);
    expect(perTripFareRupees.safeParse(10_000).success).toBe(true);
  });
  it("refuses 0, negative, above the maximum and non-numbers", () => {
    expect(perTripFareRupees.safeParse(0).success).toBe(false);
    expect(perTripFareRupees.safeParse(-5).success).toBe(false);
    expect(perTripFareRupees.safeParse(10_000.01).success).toBe(false);
    expect(perTripFareRupees.safeParse("40").success).toBe(false);
    expect(perTripFareRupees.safeParse(Number.NaN).success).toBe(false);
    expect(perTripFareRupees.safeParse(Infinity).success).toBe(false);
  });
  it("refuses an amount that rounds to 0 paise", () => {
    expect(perTripFareRupees.safeParse(0.001).success).toBe(false);
  });
});

describe("parseZoneFare (POST / PATCH body)", () => {
  it("leaves the fare alone when the field is not sent", () => {
    expect(parseZoneFare({ name: "Zone B" })).toEqual({ ok: true, paise: undefined });
    expect(parseZoneFare(null)).toEqual({ ok: true, paise: undefined });
  });
  it("clears the fare with null", () => expect(parseZoneFare({ perTripFareRupees: null })).toEqual({ ok: true, paise: null }));
  it("stores rounded paise", () => {
    expect(parseZoneFare({ perTripFareRupees: 40 })).toEqual({ ok: true, paise: 4000 });
    expect(parseZoneFare({ perTripFareRupees: 12.345 })).toEqual({ ok: true, paise: 1235 });
  });
  it("refuses 0, negative and too large with a message", () => {
    for (const v of [0, -1, 10_001, "abc"]) {
      const r = parseZoneFare({ perTripFareRupees: v });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.length).toBeGreaterThan(0);
    }
  });
});

describe("mapZoneRow (API response)", () => {
  const row = {
    id: "z1",
    campus_id: "c1",
    campuses: { name: "Bhimtal", code: "BHT" },
    code: "ZONE_B",
    name: "Zone B",
    corridor_description: null,
    semester_fee: "12000.00",
    installments_allowed: 3,
    is_active: true,
    created_at: "2027-01-01T00:00:00Z",
    updated_at: "2027-01-02T00:00:00Z",
  };
  it("maps the fare in paise and rupees", () => {
    const z = mapZoneRow({ ...row, per_trip_fare_paise: 4000 });
    expect(z.perTripFarePaise).toBe(4000);
    expect(z.perTripFareRupees).toBe(40);
    expect(z).toMatchObject({ id: "z1", campusId: "c1", campusName: "Bhimtal", campusCode: "BHT", code: "ZONE_B", semesterFee: 12000, installmentsAllowed: 3, isActive: true, corridorDescription: "" });
  });
  it("maps a missing fare (column not there yet, null or 0) to null", () => {
    expect(mapZoneRow(row).perTripFarePaise).toBeNull();
    expect(mapZoneRow({ ...row, per_trip_fare_paise: null }).perTripFareRupees).toBeNull();
    expect(mapZoneRow({ ...row, per_trip_fare_paise: 0 }).perTripFarePaise).toBeNull();
  });
});

describe("admin form helpers", () => {
  it("empty = not set; otherwise validated rupees", () => {
    expect(parseTripFareField("")).toEqual({ ok: true, rupees: null });
    expect(parseTripFareField("  ")).toEqual({ ok: true, rupees: null });
    expect(parseTripFareField("40")).toEqual({ ok: true, rupees: 40 });
    expect(parseTripFareField("0").ok).toBe(false);
    expect(parseTripFareField("-3").ok).toBe(false);
    expect(parseTripFareField("20000").ok).toBe(false);
    expect(parseTripFareField("abc").ok).toBe(false);
  });
  it("shows Not set when there is no fare", () => {
    expect(zoneFareText(null)).toBe("Not set");
    expect(zoneFareText(4000)).toBe("₹40");
    expect(tripFareFieldFromPaise(null)).toBe("");
    expect(tripFareFieldFromPaise(4050)).toBe("40.5");
  });
});
