import { supabaseAdmin } from "@/lib/supabaseClient";
import { cacheDel } from "@/lib/redis";
import { CLIENT_STATE_MASTER_KEY } from "@/lib/client-state-data";
import { STAFF_RAW_KEY } from "@/lib/transport-admin-data";
import { parseSeatMap, seatsFromMap, templateSeatMap, type SeatMap } from "@/lib/seat-map";
/** Seat map of one bus for the editor (server-only). buses.seat_map: migration 20261212. */
const db = supabaseAdmin as any;
export async function getBusSeatMap(busId: number) {
  const { data: bus, error } = await db.from("buses").select("*").eq("id", busId).maybeSingle();
  if (error || !bus) return null;
  const saved = parseSeatMap(bus.seat_map);
  return {
    busId: Number(bus.id),
    busNumber: bus.bus_number,
    saved: Boolean(saved),
    migrationReady: "seat_map" in bus,
    seatMap: saved ?? templateSeatMap({ capacity: bus.capacity, seatLayout: bus.seat_layout, totalRows: bus.total_rows }),
    teacherSeatsCount: Number(bus.teacher_seats_count ?? 0),
  };
}
/** One transaction (save_bus_seat_map): map + capacity + free seats that no longer exist on today's/future trips. */
export async function saveBusSeatMap(busId: number, map: SeatMap): Promise<{ ok: true; seats: number; freed: number } | { ok: false; status: number; error: string }> {
  const seats = seatsFromMap(map);
  if (seats.length === 0) return { ok: false, status: 400, error: "The bus needs at least one seat." };
  const { data, error } = await db.rpc("save_bus_seat_map", { p_bus_id: busId, p_seat_map: map, p_seats: seats });
  if (error) {
    if (error.code === "PGRST202" || error.code === "42883") return { ok: false, status: 503, error: "Apply migration 20261212_bus_seat_map.sql first." };
    if (/not found/.test(error.message)) return { ok: false, status: 404, error: "Bus not found." };
    return { ok: false, status: 500, error: "Could not save the seat map." };
  }
  // Seat lists are cached with the bus data.
  await Promise.all([cacheDel(CLIENT_STATE_MASTER_KEY), cacheDel(STAFF_RAW_KEY)]).catch(() => {});
  return { ok: true, seats: seats.length, freed: Number(data) || 0 };
}
