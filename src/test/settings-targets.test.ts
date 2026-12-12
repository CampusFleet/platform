import { describe, expect, it } from "vitest";
import { settingsTargetRule } from "@/lib/settings/settings-rules";

const all = ["A", "B"];
describe("who edits which transit settings", () => {
  it("an engineer edits only his campuses, never the shared default", () => {
    expect(settingsTargetRule({ role: "transport_engineer", mayWrite: true, scopeAll: false, scopeIds: ["A"], allCampusIds: all })).toEqual({ campusIds: ["A"], canEditDefault: false });
  });
  it("the owner edits every campus and the default", () => {
    expect(settingsTargetRule({ role: "owner", mayWrite: true, scopeAll: true, scopeIds: [], allCampusIds: all })).toEqual({ campusIds: all, canEditDefault: true });
  });
  it("an admin edits the default only when he works on every campus", () => {
    expect(settingsTargetRule({ role: "admin", mayWrite: true, scopeAll: false, scopeIds: ["A", "B"], allCampusIds: all }).canEditDefault).toBe(true);
    expect(settingsTargetRule({ role: "admin", mayWrite: true, scopeAll: false, scopeIds: ["A"], allCampusIds: all })).toEqual({ campusIds: ["A"], canEditDefault: false });
  });
  it("nobody edits anything when the write is denied (an engineer is appointed)", () => {
    expect(settingsTargetRule({ role: "admin", mayWrite: false, scopeAll: true, scopeIds: [], allCampusIds: all })).toEqual({ campusIds: [], canEditDefault: false });
  });
});
