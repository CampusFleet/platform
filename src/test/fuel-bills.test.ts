import { describe, expect, it } from "vitest";
import {
  BILL_RULES,
  billErrorMessage,
  billFlags,
  billSavedText,
  csvCell,
  distanceText,
  FUEL_BILL_FLAG_LABELS,
  FUEL_BILL_FLAGS,
  FUEL_BILLS_CSV_HEADER,
  fuelBillsCsv,
  locationDecision,
  locationLine,
  mileage,
  pricePaisePerL,
  type BillFlagInput,
  type FuelBillItem,
} from "@/lib/fuel/bills";
import { resolveApiAccess } from "@/lib/security/api-access";
import { ALL_ROLES, roleSatisfies } from "@/lib/security/roles";

/** Pure fuel bill rules (docs/FUEL_BILLS.md): flags, location match, mileage, price, words and CSV. */
// 11:30 IST on a weekday.
const DAY_MS = Date.parse("2027-02-10T06:00:00Z");
const base: BillFlagInput = {
  litres: 96,
  pricePaisePerL: 9500,
  listPricePaisePerL: 9500,
  tankCapacityL: 150,
  expectedKmpl: 4,
  capturedAtMs: DAY_MS,
  odometerKm: 10_500,
  prevOdometerKm: 10_000,
  kmSinceLast: 500,
  kmplSinceLast: 4.2,
  sensorLitres: null,
  duplicatePhoto: false,
  locationFlags: [],
};
const flags = (p: Partial<BillFlagInput>) => billFlags({ ...base, ...p });

describe("billFlags", () => {
  it("a normal bill has no flags", () => {
    expect(flags({})).toEqual([]);
  });
  it("BILL_SENSOR_MISMATCH: more than 5 L and more than 5 %", () => {
    expect(flags({ sensorLitres: 80 })).toContain("BILL_SENSOR_MISMATCH");
    expect(flags({ sensorLitres: 91.5 })).not.toContain("BILL_SENSOR_MISMATCH"); // 4.5 L
    // 6 L off a 200 L bill is only 3 %.
    expect(flags({ litres: 200, tankCapacityL: 300, sensorLitres: 194 })).not.toContain("BILL_SENSOR_MISMATCH");
    expect(flags({ sensorLitres: null })).not.toContain("BILL_SENSOR_MISMATCH");
  });
  it("OVER_TANK: more than the tank + 2 %", () => {
    expect(flags({ litres: 153 })).not.toContain("OVER_TANK");
    expect(flags({ litres: 153.1 })).toContain("OVER_TANK");
    expect(flags({ litres: 400, tankCapacityL: null })).not.toContain("OVER_TANK");
  });
  it("AWAY_FROM_PUMP and BUS_GPS_OFFLINE come from the location match", () => {
    expect(flags({ locationFlags: ["AWAY_FROM_PUMP", "BUS_GPS_OFFLINE"] })).toEqual(["AWAY_FROM_PUMP", "BUS_GPS_OFFLINE"]);
  });
  it("PRICE_ABOVE_LIST: more than the list price + 3 %", () => {
    expect(flags({ pricePaisePerL: 9785 })).not.toContain("PRICE_ABOVE_LIST");
    expect(flags({ pricePaisePerL: 9786 })).toContain("PRICE_ABOVE_LIST");
    expect(flags({ pricePaisePerL: 20000, listPricePaisePerL: null })).not.toContain("PRICE_ABOVE_LIST");
  });
  it("TOO_SOON: km since last < 30 % of tank × expected km/L", () => {
    // 150 L × 4 km/L × 0.3 = 180 km.
    expect(flags({ kmSinceLast: 179 })).toContain("TOO_SOON");
    expect(flags({ kmSinceLast: 180 })).not.toContain("TOO_SOON");
    expect(flags({ kmSinceLast: 10, expectedKmpl: null })).not.toContain("TOO_SOON");
    expect(flags({ kmSinceLast: null })).not.toContain("TOO_SOON");
  });
  it("OFF_DUTY_HOURS: 22:00 to 05:00 IST", () => {
    const ist = (hh: number, mm = 0) => Date.parse(`2027-02-10T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00+05:30`);
    expect(flags({ capturedAtMs: ist(22) })).toContain("OFF_DUTY_HOURS");
    expect(flags({ capturedAtMs: ist(4, 59) })).toContain("OFF_DUTY_HOURS");
    expect(flags({ capturedAtMs: ist(5) })).not.toContain("OFF_DUTY_HOURS");
    expect(flags({ capturedAtMs: ist(21, 59) })).not.toContain("OFF_DUTY_HOURS");
  });
  it("DUPLICATE_PHOTO", () => {
    expect(flags({ duplicatePhoto: true })).toContain("DUPLICATE_PHOTO");
  });
  it("ODOMETER_BACKWARDS: lower than the previous bill's", () => {
    expect(flags({ odometerKm: 9_990, kmSinceLast: null, kmplSinceLast: null })).toContain("ODOMETER_BACKWARDS");
    expect(flags({ odometerKm: 10_000, kmSinceLast: 0, kmplSinceLast: 0 })).not.toContain("ODOMETER_BACKWARDS");
  });
  it("LOW_TANK_KMPL: more than 15 % below expected", () => {
    expect(flags({ kmplSinceLast: 3.39 })).toContain("LOW_TANK_KMPL");
    expect(flags({ kmplSinceLast: 3.4 })).not.toContain("LOW_TANK_KMPL");
    expect(flags({ kmplSinceLast: 1, expectedKmpl: null, kmSinceLast: 500 })).not.toContain("LOW_TANK_KMPL");
  });
  it("every flag has the spec words, in spec order", () => {
    expect(Object.keys(FUEL_BILL_FLAG_LABELS)).toEqual([...FUEL_BILL_FLAGS]);
    expect(Object.values(FUEL_BILL_FLAG_LABELS)).toEqual([
      "Bill and sensor differ",
      "More than the tank holds",
      "Away from approved pumps",
      "Bus GPS was offline",
      "Price above the list",
      "Refuelled too soon",
      "Late-night refuel",
      "Photo used before",
      "Odometer went back",
      "Low km/L since last refuel",
    ]);
  });
});

describe("locationDecision", () => {
  const bus = { latitude: 29.2, longitude: 79.5, ageSec: 10 };
  const pumps = [
    { id: "p1", name: "Indian Oil", latitude: 29.2, longitude: 79.5005, radiusM: 150 }, // ~48 m east
    { id: "p2", name: "HP", latitude: 29.2, longitude: 79.5001, radiusM: 150 }, // ~10 m east
  ];
  const phone = { latitude: 29.2, longitude: 79.5 };
  it("refuses without a location, with a mock location and with low accuracy", () => {
    expect(locationDecision({ phone: null, accuracyM: 10, bus, pumps })).toEqual({ ok: false, code: "LOCATION_NEEDED" });
    expect(locationDecision({ phone, accuracyM: 10, mocked: true, bus, pumps })).toEqual({ ok: false, code: "MOCK_LOCATION" });
    expect(locationDecision({ phone, accuracyM: BILL_RULES.maxAccuracyM + 1, bus, pumps })).toEqual({ ok: false, code: "LOW_ACCURACY" });
    expect(locationDecision({ phone, accuracyM: null, bus, pumps })).toEqual({ ok: false, code: "LOW_ACCURACY" });
  });
  it("refuses farther than 300 m from a live bus", () => {
    const far = { latitude: 29.2108, longitude: 79.5 }; // ~1.2 km north
    const d = locationDecision({ phone: far, accuracyM: 10, bus, pumps });
    expect(d.ok).toBe(false);
    if (d.ok) return;
    expect(d.code).toBe("FAR_FROM_BUS");
    expect(billErrorMessage("FAR_FROM_BUS", { busNumber: 37, distanceM: d.distanceM })).toBe("You're 1.2 km from Bus 37. Take the bill photo next to the bus.");
  });
  it("next to the bus, inside the nearest pump", () => {
    const d = locationDecision({ phone, accuracyM: 12, bus, pumps });
    expect(d).toMatchObject({ ok: true, nearBus: true, distanceToBusM: 0, pump: { id: "p2", name: "HP" }, flags: [] });
  });
  it("bus GPS offline (no fix or a fix older than 120 s) is allowed and flagged", () => {
    for (const b of [null, { ...bus, ageSec: 121 }, { ...bus, ageSec: null }]) {
      const d = locationDecision({ phone: { latitude: 29.3, longitude: 79.6 }, accuracyM: 12, bus: b, pumps });
      expect(d).toMatchObject({ ok: true, nearBus: null, distanceToBusM: null, pump: null, flags: ["BUS_GPS_OFFLINE", "AWAY_FROM_PUMP"] });
    }
  });
  it("outside every pump → AWAY_FROM_PUMP", () => {
    const d = locationDecision({ phone: { latitude: 29.2, longitude: 79.505 }, accuracyM: 12, bus: { ...bus, longitude: 79.505 }, pumps });
    expect(d).toMatchObject({ ok: true, pump: null, flags: ["AWAY_FROM_PUMP"] });
  });
});

describe("mileage and price", () => {
  it("km since last and km/L on the previous bill's litres", () => {
    expect(mileage({ odometerKm: 10_000, litres: 100 }, 10_420)).toEqual({ kmSinceLast: 420, kmplSinceLast: 4.2 });
    expect(mileage(null, 10_420)).toEqual({ kmSinceLast: null, kmplSinceLast: null });
    expect(mileage({ odometerKm: null, litres: 100 }, 10_420)).toEqual({ kmSinceLast: null, kmplSinceLast: null });
    expect(mileage({ odometerKm: 10_500, litres: 100 }, 10_420)).toEqual({ kmSinceLast: null, kmplSinceLast: null });
  });
  it("price per litre in paise", () => {
    expect(pricePaisePerL(912_000, 96)).toBe(9500);
    expect(pricePaisePerL(100, 0)).toBeNull();
  });
});

describe("screen words", () => {
  it("saved line and location line", () => {
    expect(billSavedText(912_000, 96, 9500)).toBe("Bill saved · ₹9,120 for 96 L (₹95.00/L)");
    expect(locationLine({ busNumber: 37, nearBus: true, pumpName: "Indian Oil", placeName: "Haldwani Road" })).toBe("Next to Bus 37 · Indian Oil, Haldwani Road");
    expect(locationLine({ busNumber: 37, nearBus: null })).toBe("Bus 37 GPS offline");
    expect(distanceText(450)).toBe("450 m");
    expect(distanceText(1234)).toBe("1.2 km");
  });
});

describe("CSV", () => {
  const item: FuelBillItem = {
    id: "b1",
    busId: 7,
    busNumber: 37,
    at: "2027-02-10T06:00:00.000Z",
    placeName: 'Haldwani Road, "Near gate"',
    pumpName: "=HYPERLINK(1)",
    latitude: 29.2,
    longitude: 79.5,
    accuracyM: 10,
    nearBus: true,
    distanceToBusM: 12,
    litres: 96,
    amountRupees: 9120,
    pricePerL: 95,
    odometerKm: 10_500,
    odometerSource: "RECORDER",
    kmSinceLast: 500,
    kmplSinceLast: 4.2,
    flags: ["AWAY_FROM_PUMP", "OVER_TANK"],
    capturedBy: { name: "Ravi", role: "driver" },
    source: "app",
    reviewed: false,
    reviewedAt: null,
    reviewedByName: null,
    note: null,
    sensorLitres: null,
  };
  it("header, one line per bill, IST time, quoted text, formula guard", () => {
    const csv = fuelBillsCsv([item]);
    const lines = csv.trimEnd().split("\r\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe(FUEL_BILLS_CSV_HEADER.join(","));
    expect(lines[1].startsWith("2027-02-10 11:30,Bus 37,")).toBe(true);
    expect(lines[1]).toContain('"Haldwani Road, ""Near gate"""');
    expect(lines[1]).toContain("'=HYPERLINK(1)");
    expect(lines[1]).toContain("Away from approved pumps; More than the tank holds");
    expect(lines[1]).toContain(",9120.00,95.00,10500,Recorder,500,4.2,,");
    expect(csvCell(-5)).toBe("-5");
  });
});

describe("access rules", () => {
  const allowed = (role: string, path: string, method = "GET") => {
    const d = resolveApiAccess(path, method);
    return d.kind !== "session" || !d.roles || roleSatisfies(role, d.roles);
  };
  it("/api/fuel/* is for the driver, the transport admin and the transport manager only", () => {
    for (const role of ALL_ROLES) {
      for (const [p, m] of [["/api/fuel/bills", "POST"], ["/api/fuel/bill-context", "GET"]] as const)
        expect(allowed(role, p, m), `${role} ${p}`).toBe(role === "driver" || role === "transport_admin" || role === "transport_manager");
    }
  });
  it("/api/transport-manager/fuel/* is the transport manager's, read only", () => {
    for (const role of ALL_ROLES) {
      for (const p of ["/api/transport-manager/fuel/bills", "/api/transport-manager/fuel/bills/x/photo", "/api/transport-manager/fuel/drops"]) {
        expect(allowed(role, p), `${role} ${p}`).toBe(role === "transport_manager");
        for (const m of ["POST", "PATCH", "PUT", "DELETE"]) expect(allowed(role, p, m), `${role} ${m} ${p}`).toBe(false);
      }
    }
  });
  it("bills, pumps, expenses: transport admin writes, super admin reads", () => {
    for (const p of ["/api/transport-admin/fuel/bills", "/api/transport-admin/fuel/bills.csv", "/api/transport-admin/fuel/pumps", "/api/transport-admin/fuel/expenses", "/api/transport-admin/fuel/bills/x/photo"]) {
      expect(allowed("super_admin", p)).toBe(true);
      expect(allowed("transport_admin", p)).toBe(true);
      expect(allowed("driver", p)).toBe(false);
      expect(allowed("transport_manager", p)).toBe(false);
    }
    expect(allowed("super_admin", "/api/transport-admin/fuel/pumps", "POST")).toBe(false);
    expect(allowed("transport_admin", "/api/transport-admin/fuel/pumps", "DELETE")).toBe(true);
    expect(allowed("super_admin", "/api/transport-admin/fuel/budget", "PUT")).toBe(false);
  });
});
