import { z } from "zod";
import { generateSeatLayout, parseSeatLayout } from "./utils";
/**
 * Seat map: the real seats of one bus (client-safe, no server imports).
 *
 * Bus booking apps (redBus, AbhiBus) store every seat as its own item on a grid, so a door, the driver or a
 * missing seat is just an empty cell. CampusFleet does the same on top of its existing seat names: a bus
 * has a template (left × right seats per row, number of rows, back bench yes/no) plus the seats that do not
 * exist (e.g. 1C and 1D where the front door is). Seat names stay as before (row number + letter; A, B left,
 * C, D right in 2x2; M = middle of the back bench), so bookings, window/aisle and seat-partner rules keep working.
 *
 * Stored in buses.seat_map (migration 20261212). A bus without a map uses the old generated grid.
 * Teacher seats are not part of the map: teachers are seated first in the front seats (seat order below)
 * by the seating engine, as many as buses.teacher_seats_count; students then follow their own preferences.
 */
export const SeatMapSchema = z.object({
  v: z.literal(1),
  /** "2x2", "2x3", "3x2" … left x right seats per row. */
  layout: z.string().regex(/^[1-4]x[1-4]$/),
  /** Rows including the back bench row. */
  rows: z.number().int().min(1).max(20),
  /** Last row is one bench across the aisle (adds seat "M"). */
  backBench: z.boolean(),
  /** Seats that do not exist (door, driver, wheel arch, removed seat). */
  removed: z.array(z.string().regex(/^\d{1,2}[A-Z]$/)).max(100),
});
export type SeatMap = z.infer<typeof SeatMapSchema>;
export interface SeatCell {
  code: string;
  row: number;
  /** Grid column: 0 … left-1 = left side, `left` = aisle (back bench "M" only), left+1 … = right side. */
  col: number;
  side: "left" | "right" | "bench";
  exists: boolean;
}
const letters = (n: number, from = 0) => Array.from({ length: n }, (_, i) => String.fromCharCode(65 + from + i));
/** Every cell of the template, including removed seats (for the editor). Front row first, left to right. */
export function seatMapCells(map: SeatMap): SeatCell[] {
  const { left, right } = parseSeatLayout(map.layout);
  const removed = new Set(map.removed.map((s) => s.toUpperCase()));
  const L = letters(left);
  const R = letters(right, left);
  const cells: SeatCell[] = [];
  for (let r = 1; r <= map.rows; r++) {
    const bench = map.backBench && r === map.rows && map.rows > 1;
    L.forEach((c, i) => cells.push({ code: `${r}${c}`, row: r, col: i, side: "left", exists: !removed.has(`${r}${c}`) }));
    if (bench) cells.push({ code: `${r}M`, row: r, col: left, side: "bench", exists: !removed.has(`${r}M`) });
    R.forEach((c, i) => cells.push({ code: `${r}${c}`, row: r, col: left + 1 + i, side: "right", exists: !removed.has(`${r}${c}`) }));
  }
  return cells;
}
/** Seat names that exist, in seat order (front row first). The first N are the teacher seats. */
export function seatsFromMap(map: SeatMap): string[] {
  return seatMapCells(map)
    .filter((c) => c.exists)
    .map((c) => c.code);
}
/** Parses buses.seat_map; null when missing or invalid (then the old grid is used). */
export function parseSeatMap(raw: unknown): SeatMap | null {
  const r = SeatMapSchema.safeParse(raw);
  return r.success ? r.data : null;
}
/**
 * The bus's seats in seat order. Uses the saved seat map when there is one, else the grid generated from
 * capacity × layout × rows (behaviour before seat maps).
 */
export function busSeatList(bus: { capacity?: number | null; seatLayout?: string | null; totalRows?: number | null; seatMap?: unknown }): string[] {
  const map = parseSeatMap(bus.seatMap);
  if (map) return seatsFromMap(map);
  return generateSeatLayout(Number(bus.capacity) || 0, bus.seatLayout || "NONE", bus.totalRows ?? undefined);
}
/** A seat map matching the old generated grid, as the editor's starting point. */
export function templateSeatMap(bus: { capacity?: number | null; seatLayout?: string | null; totalRows?: number | null }): SeatMap {
  const layout = /^[1-4]x[1-4]$/.test(bus.seatLayout || "") ? (bus.seatLayout as string) : "2x2";
  const seats = generateSeatLayout(Number(bus.capacity) || 41, layout, bus.totalRows ?? undefined);
  const rows = Math.max(1, ...seats.map((s) => parseInt(s, 10) || 1));
  const map: SeatMap = { v: 1, layout, rows, backBench: rows > 1, removed: [] };
  // Seats in the full template that the generated grid did not have (capacity cut the last row short).
  const have = new Set(seats);
  map.removed = seatsFromMap(map).filter((s) => !have.has(s));
  return map;
}
