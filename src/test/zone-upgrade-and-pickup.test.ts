import { describe, expect, it } from "vitest";
import { computeProratedUpgradePaise } from "@/lib/fares/zone-upgrade";
import { ledgerLabel, ledgerSign } from "@/lib/fares/wallet-shared";
import { rankPickupStops, type CampusPoint, type StopRow, type StopRoute, type ZoneRow } from "@/lib/students/pickup";
import { resolveZoneState } from "@/lib/students/home";

const bhimtal: CampusPoint = { id: "campus-gehu-bhimtal", code: "GEHU-BHT", latitude: 29.375015, longitude: 79.529479 };
const zones: ZoneRow[] = [
  { id: "zone-d", code: "ZONE_D", name: "Zone D", semester_fee: 6000, campus_id: bhimtal.id, is_active: true },
  { id: "zone-a", code: "ZONE_A", name: "Zone A", semester_fee: 14000, campus_id: bhimtal.id, is_active: true },
];
const stops: StopRow[] = [
  { id: "stop-bhimtal-campus", name: "Bhimtal Campus Terminal", landmark: null, latitude: 29.375015, longitude: 79.529479, zone_id: "zone-d", zone_code: "ZONE_D", campus_id: bhimtal.id },
  { id: "stop-near-gate", name: "Near Campus Gate", landmark: null, latitude: 29.3755, longitude: 79.5296, zone_id: "zone-d", zone_code: "ZONE_D", campus_id: bhimtal.id },
  { id: "stop-bhowali", name: "Bhowali", landmark: null, latitude: 29.383497, longitude: 79.518839, zone_id: "zone-d", zone_code: "ZONE_D", campus_id: bhimtal.id },
  { id: "stop-ddn", name: "Dehradun Stop", landmark: null, latitude: 30.2858, longitude: 78.0098, zone_id: "zone-a", zone_code: "ZONE_A", campus_id: "campus-geu-dehradun" },
];
const stopRoutes: StopRoute[] = [
  { stopId: "stop-bhimtal-campus", routeId: "route-bus-2", routeName: "Ganna Center", campusId: bhimtal.id },
  { stopId: "stop-near-gate", routeId: "route-bus-2", routeName: "Ganna Center", campusId: bhimtal.id },
  { stopId: "stop-bhowali", routeId: "route-bus-2", routeName: "Ganna Center", campusId: bhimtal.id },
  { stopId: "stop-ddn", routeId: "route-ddn-1", routeName: "DDN Route", campusId: "campus-geu-dehradun" },
];

describe("pickup terminal exclusion & campus isolation", () => {
  it("excludes campus terminal stops by id or within 150 m, and excludes other campuses", () => {
    const opts = rankPickupStops({ latitude: 29.375015, longitude: 79.529479 }, stops, zones, stopRoutes, bhimtal);
    expect(opts.map((o) => o.stopId)).toEqual(["stop-bhowali"]);
  });

  it("ignores cross-campus route mappings for a stop", () => {
    const opts = rankPickupStops(
      { latitude: 29.383497, longitude: 79.518839 },
      [stops[2]],
      zones,
      [{ stopId: "stop-bhowali", routeId: "route-ddn-1", routeName: "DDN Route", campusId: "campus-geu-dehradun" }],
      bhimtal
    );
    expect(opts[0].routeId).toBeNull();
  });
});

describe("resolveZoneState", () => {
  it("returns ACTIVE_PASS when subscription is active", () => {
    expect(
      resolveZoneState({
        has_active_subscription: true,
        payment_status: "APPROVED",
        transport_access_suspended: false,
        subscription_expiry_date: "2099-01-01",
      })
    ).toBe("ACTIVE_PASS");
  });

  it("returns PENDING_PAYMENT when payment is pending or partially paid without active pass", () => {
    expect(
      resolveZoneState({
        has_active_subscription: false,
        payment_status: "PENDING_APPROVAL",
        transport_access_suspended: false,
        subscription_expiry_date: null,
      })
    ).toBe("PENDING_PAYMENT");
    expect(
      resolveZoneState({
        has_active_subscription: false,
        payment_status: "PARTIALLY_PAID",
        transport_access_suspended: false,
        subscription_expiry_date: null,
      })
    ).toBe("PENDING_PAYMENT");
  });

  it("returns FREE when pass is expired or unpaid", () => {
    expect(
      resolveZoneState({
        has_active_subscription: false,
        payment_status: "APPROVED",
        transport_access_suspended: false,
        subscription_expiry_date: "2020-01-01",
      })
    ).toBe("FREE");
    expect(
      resolveZoneState({
        has_active_subscription: false,
        payment_status: "UNPAID",
        transport_access_suspended: false,
        subscription_expiry_date: null,
      })
    ).toBe("FREE");
  });
});

describe("zone upgrade proration & ledger display", () => {
  it("computes exact prorated half-cycle upgrade (₹6,000 → ₹14,000, 90/180 days = ₹4,000)", () => {
    expect(
      computeProratedUpgradePaise({ fromFeePaise: 600_000, toFeePaise: 1_400_000, totalDays: 180, remainingDays: 90 })
    ).toEqual({ upgradePaise: 400_000, waivedPriorPaise: 400_000 });
  });

  it("rounds UP to nearest ₹1 and applies ₹1 minimum for tiny remaining cycles", () => {
    expect(
      computeProratedUpgradePaise({ fromFeePaise: 600_000, toFeePaise: 1_000_000, totalDays: 180, remainingDays: 1 })
    ).toEqual({ upgradePaise: 2_300, waivedPriorPaise: 397_700 }); // 2222.22 paise -> ₹23
    expect(
      computeProratedUpgradePaise({ fromFeePaise: 600_000, toFeePaise: 600_050, totalDays: 180, remainingDays: 1 })
    ).toEqual({ upgradePaise: 100, waivedPriorPaise: 0 });
  });

  it("returns 0 when target fee is lower or equal", () => {
    expect(
      computeProratedUpgradePaise({ fromFeePaise: 1_400_000, toFeePaise: 600_000, totalDays: 180, remainingDays: 90 })
    ).toEqual({ upgradePaise: 0, waivedPriorPaise: 0 });
  });

  it("formats ZONE_UPGRADE ledger rows", () => {
    expect(ledgerLabel("ZONE_UPGRADE")).toBe("Zone upgrade paid");
    expect(ledgerSign("ZONE_UPGRADE")).toBe("-");
  });
});

