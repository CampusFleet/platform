import { describe, expect, it } from "vitest";
import { resolveTrip } from "@/components/transport-admin/TransportAdminTripsShared";

const ctx: any = {
  buses: [{ id: 1, busNumber: 37, capacity: 40, registrationNo: "UK04PA 1" }],
  routes: [{ id: "r1", name: "Ganna Center Corridor", code: "GC" }],
  shifts: [{ id: "s1", name: "Morning Pick-Up", startTime: "07:45" }],
  staff: [],
  bookings: [],
  getTripDirection: () => "HOME_TO_CAMPUS",
  getCleanBusNumber: (n: number) => `Bus ${n}`,
  getCorridorEndpoints: (name: string) => ({ from: name, to: "Campus" }),
};

describe("resolveTrip", () => {
  it("never borrows the first bus, route or shift for a trip whose records are missing", () => {
    const r = resolveTrip({ id: "t1", busId: 99, routeId: "gone", shiftId: "gone", status: "SCHEDULED" } as any, ctx);
    expect(r.displayBusNumber).toBe("Bus not set");
    expect(r.route.name).toBe("Route not set");
    expect(r.departureTime).toBe("Not set");
    expect(r.missing).toEqual({ bus: true, route: true, shift: true });
    expect(r.loadPct).toBe(0);
  });
  it("uses the trip's own records when they exist", () => {
    const r = resolveTrip({ id: "t2", busId: 1, routeId: "r1", shiftId: "s1", status: "SCHEDULED" } as any, ctx);
    expect(r.displayBusNumber).toBe("Bus 37");
    expect(r.departureTime).toBe("07:45");
    expect(r.missing).toEqual({ bus: false, route: false, shift: false });
  });
});
