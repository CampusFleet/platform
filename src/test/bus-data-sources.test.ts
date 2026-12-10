import { describe, expect, it, vi } from "vitest";
const store = new Map<string, unknown>();
vi.mock("@/lib/redis", () => ({
  cacheGet: vi.fn(async (k: string) => store.get(k) ?? null),
  cacheSet: vi.fn(async (k: string, v: unknown) => void store.set(k, v)),
  cacheDel: vi.fn(async (k: string) => void store.delete(k)),
}));
vi.mock("@/lib/supabaseClient", () => ({
  supabaseAdmin: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { location_source: "phone" }, error: null }) }) }) }) },
}));
import { acceptLocation, chooseSource, type LocationKind } from "@/lib/telematics/sources";
const kinds = (...k: LocationKind[]) => new Set<LocationKind>(k);
describe("Bus Data Sources", () => {
  it("automatic picks the recorder, then the GPS unit, then the phone", () => {
    expect(chooseSource("auto", kinds("phone", "recorder"))).toBe("recorder");
    expect(chooseSource("auto", kinds("phone", "gps_device"))).toBe("gps_device");
    expect(chooseSource("auto", kinds("phone"))).toBe("phone");
    expect(chooseSource("auto", kinds())).toBeNull();
  });
  it("a fixed choice wins while it reports and falls back while it is silent", () => {
    expect(chooseSource("phone", kinds("phone", "recorder"))).toBe("phone");
    expect(chooseSource("phone", kinds("recorder", "gps_device"))).toBe("recorder");
  });
  it("drops the recorder's position while the bus is set to the driver's phone and the phone reports", async () => {
    store.clear();
    expect(await acceptLocation(53, "recorder")).toBe(true); // phone silent → fallback
    expect(await acceptLocation(53, "phone")).toBe(true);
    expect(await acceptLocation("53", "recorder")).toBe(false);
  });
});
