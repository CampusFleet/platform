/**
 * Grouping for the Trips drill-down (date → shift → route → bus), safe for the browser. Pure (tested in
 * src/test/trip-drill.test.ts). Runs come from GET /api/transport-admin/trips?date= (FleetRun shape).
 */
export interface DrillRun {
  tripId: string;
  status: string;
  bus: { id: number; number: string | null; registrationNo: string | null; capacity: number | null } | null;
  routeName: string | null;
  routeId: string | null;
  shiftId: string | null;
  shift: { name: string | null; start: string | null; end: string | null; direction: string | null } | null;
  driverName: string | null;
  conductorName: string | null;
  riders: { assigned: number; boarded: number; absent: number };
}

export interface RunGroup {
  key: string;
  title: string;
  runs: DrillRun[];
  buses: number;
  riders: number;
  boarded: number;
  seats: number;
}

const toMin = (t: string | null | undefined) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(t || "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : 24 * 60;
};

function summarise(key: string, title: string, runs: DrillRun[]): RunGroup {
  return {
    key,
    title,
    runs,
    buses: new Set(runs.map((r) => r.bus?.id).filter((b) => b != null)).size,
    riders: runs.reduce((s, r) => s + r.riders.assigned, 0),
    boarded: runs.reduce((s, r) => s + r.riders.boarded, 0),
    seats: runs.reduce((s, r) => s + (r.bus?.capacity || 0), 0),
  };
}

/** Shifts of a day, earliest first. */
export function groupByShift(runs: DrillRun[]): RunGroup[] {
  const m = new Map<string, DrillRun[]>();
  for (const r of runs) {
    const k = r.shiftId || "none";
    m.set(k, [...(m.get(k) || []), r]);
  }
  return Array.from(m.entries())
    .map(([k, list]) => summarise(k, list[0].shift?.name || "Shift not set", list))
    .sort((a, b) => toMin(a.runs[0].shift?.start) - toMin(b.runs[0].shift?.start) || a.title.localeCompare(b.title));
}

/** Routes of a shift, by name. */
export function groupByRoute(runs: DrillRun[]): RunGroup[] {
  const m = new Map<string, DrillRun[]>();
  for (const r of runs) {
    const k = r.routeId || "none";
    m.set(k, [...(m.get(k) || []), r]);
  }
  return Array.from(m.entries())
    .map(([k, list]) => summarise(k, list[0].routeName || "Route not set", list))
    .sort((a, b) => a.title.localeCompare(b.title));
}

/** Buses of a route, by bus number. */
export function sortByBus(runs: DrillRun[]): DrillRun[] {
  return runs.slice().sort((a, b) => Number(a.bus?.number ?? 9999) - Number(b.bus?.number ?? 9999));
}

/** "Today", "Tomorrow", "Yesterday", else the weekday. Dates are YYYY-MM-DD (IST). */
export function dayLabel(date: string, today: string): string {
  const d = (s: string) => Date.parse(`${s}T00:00:00Z`);
  const diff = Math.round((d(date) - d(today)) / 86400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  return new Date(d(date)).toLocaleDateString("en-IN", { weekday: "long", timeZone: "UTC" });
}

/** "15 Dec 2026". */
export function longDate(date: string): string {
  return new Date(Date.parse(`${date}T00:00:00Z`)).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

export const DIRECTION_LABEL: Record<string, string> = {
  HOME_TO_CAMPUS: "Inbound",
  CAMPUS_TO_HOME: "Outbound",
  CAMPUS_TO_CAMPUS: "Inter-campus",
};

/** Rider status for the admin list. */
export function riderStatusLabel(status: string): { label: string; tone: "green" | "neutral" | "red" | "brand" } {
  if (status === "BOARDED" || status === "ALIGHTED" || status === "COMPLETED") return { label: status === "BOARDED" ? "Boarded" : "Dropped off", tone: "green" };
  if (status === "ABSENT" || status === "NO_SHOW") return { label: "Absent", tone: "red" };
  if (status === "SEAT_SELECTED") return { label: "Seat chosen", tone: "brand" };
  return { label: "Booked", tone: "neutral" };
}
