import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/supabaseClient", () => ({ db: {} }));
import { campusesWithoutAdmin } from "@/lib/super-admin/hub-status";
const campuses = [
  { id: "c1", name: "North" },
  { id: "c2", name: "South" },
  { id: "c3", name: "City" },
];
describe("super admin hub: campuses without an administrator", () => {
  it("lists campuses that no admin is assigned to", () => {
    expect(campusesWithoutAdmin(campuses, ["c1"])).toEqual([
      { id: "c2", name: "South" },
      { id: "c3", name: "City" },
    ]);
  });
  it("ignores admins with no campus yet", () => {
    expect(campusesWithoutAdmin(campuses, [null, "c2", "c2"]).map((c) => c.id)).toEqual(["c1", "c3"]);
  });
  it("is empty when every campus has an admin", () => {
    expect(campusesWithoutAdmin(campuses, ["c3", "c2", "c1"])).toEqual([]);
  });
});
