/** Words for fuel on screens (pure, client-safe). Never shows a made-up value: unknown → a plain "not set" text. */
export const NO_SENSOR_TEXT = "No fuel sensor fitted";
export const PRICE_NOT_SET_TEXT = "Price not set";

const km = (v: number) => `${Math.round(v).toLocaleString("en-IN")} km`;

/** "Fuel: 104.4 L · odometer 161,446 km" or "Fuel: No fuel sensor fitted" (odometer added when known). */
export function fuelLine(fuel: { fuelL: number | null; odometerKm: number | null } | null | undefined): string {
  const level = fuel?.fuelL != null ? `${fuel.fuelL.toFixed(1)} L` : NO_SENSOR_TEXT;
  const odo = fuel?.odometerKm != null ? ` · odometer ${km(fuel.odometerKm)}` : "";
  return `Fuel: ${level}${odo}`;
}

export function kmplText(v: number | null | undefined): string {
  return v != null && Number.isFinite(v) ? `${v.toFixed(2)} km/L` : "No km/L yet";
}
