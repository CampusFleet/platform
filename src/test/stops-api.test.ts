import { describe, expect, it } from "vitest";
import { createStopId, isValidTypeId } from "@/lib/id";
import { isSafeId } from "@/lib/security/safe-id";
import { stopCreateSchema, stopUpdateSchema } from "@/lib/admin/stops";
import { routeInput } from "@/lib/admin/fleet";

describe("stops service schemas and TypeID", () => {
  it("generates unique, isSafeId-compatible stp_ TypeIDs", () => {
    const ids = Array.from({ length: 15 }, () => createStopId());
    expect(new Set(ids).size).toBe(15);
    for (const id of ids) {
      expect(id.startsWith("stp_")).toBe(true);
      expect(isValidTypeId(id, "stp")).toBe(true);
      expect(isSafeId(id)).toBe(true);
    }
  });

  it("rejects out-of-bounds or 0,0 stop coordinates and unsafe zone/campus IDs", () => {
    expect(
      stopCreateSchema.safeParse({
        name: "Zero Point",
        latitude: 0,
        longitude: 0,
      }).success
    ).toBe(false);

    expect(
      stopCreateSchema.safeParse({
        name: "Out of Bounds",
        latitude: 95,
        longitude: 79.5,
      }).success
    ).toBe(false);

    expect(
      stopCreateSchema.safeParse({
        name: "Bad Zone",
        latitude: 29.35,
        longitude: 79.55,
        zoneId: "zone,or(1=1)",
      }).success
    ).toBe(false);

    const valid = stopCreateSchema.safeParse({
      name: "Bhimtal Lake",
      latitude: 29.3512,
      longitude: 79.554,
      campusId: "campus-gehu-bhimtal",
      zoneId: "zone-campus-gehu-bhimtal-zone_d",
      zoneCode: "ZONE_D",
      isBusMergeStop: true,
    });
    expect(valid.success).toBe(true);
  });

  it("validates stop updates and atomic newStops inside routeInput", () => {
    expect(
      stopUpdateSchema.safeParse({
        latitude: 0,
        longitude: 0,
      }).success
    ).toBe(false);

    const withDrafts = routeInput.safeParse({
      name: "New Ridge Corridor",
      code: "BHT-NEW",
      campusId: "campus-gehu-bhimtal",
      stops: [{ stopId: "studio-stop-1797", stopOrder: 1 }],
      newStops: [
        {
          tempId: "studio-stop-1797",
          name: "Ridge Gate",
          code: "ST-101",
          latitude: 29.36,
          longitude: 79.53,
          zoneCode: "ZONE_D",
          zoneId: "zone-campus-gehu-bhimtal-zone_d",
        },
      ],
    });
    expect(withDrafts.success).toBe(true);
  });
});

