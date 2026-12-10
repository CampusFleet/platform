/** Bus Data Sources: kinds and labels (shared by server and screens; no server imports). */
export type LocationKind = "recorder" | "gps_device" | "phone";
export type LocationSourceSetting = "auto" | LocationKind;
/** Auto order: the first kind that reported in the last 90 s wins. */
export const LOCATION_KINDS: LocationKind[] = ["recorder", "gps_device", "phone"];
export const LOCATION_SOURCE_SETTINGS: LocationSourceSetting[] = ["auto", ...LOCATION_KINDS];
export const LOCATION_KIND_LABEL: Record<LocationKind, string> = {
  recorder: "Video recorder (Lagaam)",
  gps_device: "GPS unit / ESP32",
  phone: "Driver's phone",
};
/** A source counts as "reporting" for this long after its last position. */
export const SOURCE_FRESH_S = 90;
/**
 * Which kind may write the bus position now. `fresh` = kinds that reported in the last SOURCE_FRESH_S
 * (including the one reporting now). A fixed choice falls back in the auto order while it is silent.
 */
export function chooseSource(setting: LocationSourceSetting, fresh: Set<LocationKind>): LocationKind | null {
  if (setting !== "auto" && fresh.has(setting)) return setting;
  return LOCATION_KINDS.find((k) => fresh.has(k)) ?? null;
}
