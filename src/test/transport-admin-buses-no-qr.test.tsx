import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
/** Static bus / seat QR codes are retired: the bus card has no "QR" button and no print sheet (docs/BOARDING_LAYERS.md). */
vi.mock("@/components/tour/TourProvider", () => ({ useAutoTour: () => {} }));
import TransportAdminBusesView from "@/components/transport-admin/TransportAdminBusesView";
import { taBusesTourSteps } from "@/lib/tours/transport-admin";
const bus: any = {
  id: 4,
  busNumber: 37,
  registrationNo: "UK04 AB 1234",
  model: "Tata",
  capacity: 41,
  seatLayout: "2x2",
  status: "ACTIVE",
  gpsDeviceId: "",
  insuranceExpiry: "",
  maintenanceDueDate: "",
};
describe("Transport admin bus cards", () => {
  it("render without a QR button, print QR or seat QR link", () => {
    const html = renderToStaticMarkup(<TransportAdminBusesView initialBuses={[bus]} initialRoutes={[]} initialTrips={[]} />);
    expect(html).toContain("Allocate");
    expect(html).not.toMatch(/>\s*QR\s*</);
    expect(html).not.toMatch(/Print bus QR|seat QR|seat-qrs|Bus boarding QR|transport-admin-bus-qr/i);
  });
  it("buses tour has no bus QR step", () => {
    expect(taBusesTourSteps.map((s) => s.anchor)).not.toContain("transport-admin-bus-qr");
  });
});
