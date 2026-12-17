import { describe, expect, it } from "vitest";
import { settingsTargetRule } from "@/lib/settings/settings-rules";
const all = ["A", "B"];
describe("who edits which transit settings", () => {
  it("an engineer edits his campuses, and the shared default only when he works on every campus", () => {
    expect(settingsTargetRule({ role: "transport_engineer", mayWrite: true, scopeAll: false, scopeIds: ["A"], allCampusIds: all })).toEqual({ campusIds: ["A"], canEditDefault: false });
    expect(settingsTargetRule({ role: "transport_engineer", mayWrite: true, scopeAll: false, scopeIds: ["A", "B"], allCampusIds: all })).toEqual({ campusIds: all, canEditDefault: true });
  });
  it("a transport admin (no engineer yet) edits the default only when he works on every campus", () => {
    expect(settingsTargetRule({ role: "transport_admin", mayWrite: true, scopeAll: false, scopeIds: ["A", "B"], allCampusIds: all }).canEditDefault).toBe(true);
    expect(settingsTargetRule({ role: "transport_admin", mayWrite: true, scopeAll: false, scopeIds: ["A"], allCampusIds: all })).toEqual({ campusIds: ["A"], canEditDefault: false });
  });
  it("nobody edits anything when the write is denied (super_admin and admins have no transit settings; or an engineer is appointed)", () => {
    expect(settingsTargetRule({ role: "super_admin", mayWrite: false, scopeAll: true, scopeIds: [], allCampusIds: all })).toEqual({ campusIds: [], canEditDefault: false });
    expect(settingsTargetRule({ role: "transport_admin", mayWrite: false, scopeAll: true, scopeIds: [], allCampusIds: all })).toEqual({ campusIds: [], canEditDefault: false });
  });
});
