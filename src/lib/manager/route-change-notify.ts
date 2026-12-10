import { supabaseAdmin } from "@/lib/supabaseClient";
import { cacheDel } from "@/lib/redis";
import { notifyUsers } from "@/lib/notifications/notify";
import { filterRecipientsByRole, STUDENT_ONLY, TEACHER_ONLY } from "@/lib/notifications/recipients";
import { riderMessage, runBusChangeMessage } from "./fleet-board";

/**
 * Bus change notices (server-only). Never throws. Text uses route, shift and bus numbers only.
 *
 * - `notifyRunBusChange`: runs that moved to another bus (replacement on the Bus routes board). Riders booked
 *   on the run (students and teachers) and the run's driver and conductor get one message per run. Their
 *   commute caches are cleared so My commute shows the new bus at once.
 * - `notifyRouteBusChange`: every route whose buses changed. Its students (students.primary_route_id) and
 *   teachers (active teacher_rides.route_id) get one message with the buses from tomorrow, except `skip`
 *   (people already told about their run).
 */

const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
const tomorrowIst = () => new Date(Date.now() + 5.5 * 3600_000 + 86_400_000).toISOString().slice(0, 10);

function whenLabel(date: string | null, start: string | null): string {
  const time = start ? (() => {
    const [h, m] = start.split(":").map(Number);
    if (!Number.isFinite(h) || !Number.isFinite(m)) return "";
    return ` at ${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
  })() : "";
  const day = date === todayIst() ? "today" : date === tomorrowIst() ? "tomorrow" : date ? `on ${date}` : "";
  return `${day}${time}`.trim();
}

export interface MovedRun {
  trip_id: string;
  out: number | null;
  in: number;
}

export async function notifyRunBusChange(moved: MovedRun[]): Promise<{ told: number; userIds: string[] }> {
  if (moved.length === 0) return { told: 0, userIds: [] };
  try {
    const tripIds = Array.from(new Set(moved.map((m) => m.trip_id)));
    const busIds = Array.from(new Set(moved.flatMap((m) => [m.in, m.out]).filter((b): b is number => b != null)));
    const [trips, buses, students, teachers] = await Promise.all([
      supabaseAdmin
        .from("trips")
        .select("id, trip_date, driver_id, conductor_id, route:routes(name), shift:shifts(name, start_time)")
        .in("id", tripIds),
      supabaseAdmin.from("buses").select("id, bus_number").in("id", busIds),
      supabaseAdmin.from("bus_reservations").select("trip_id, student:students(user_id)").in("trip_id", tripIds).neq("status", "CANCELLED"),
      supabaseAdmin.from("teacher_reservations").select("trip_id, user_id").in("trip_id", tripIds).neq("status", "CANCELLED"),
    ]);
    const crewIds = Array.from(
      new Set(((trips.data || []) as any[]).flatMap((t) => [t.driver_id, t.conductor_id]).filter(Boolean) as string[])
    );
    const { data: crew } = crewIds.length
      ? await supabaseAdmin.from("staff").select("id, user_id").in("id", crewIds)
      : { data: [] as { id: string; user_id: string | null }[] };
    const crewUser = new Map((crew || []).map((s) => [s.id, s.user_id]));
    const busNo = new Map((buses.data || []).map((b) => [b.id, b.bus_number]));

    let told = 0;
    const everyone = new Set<string>();
    for (const m of moved) {
      const t = ((trips.data || []) as any[]).find((x) => x.id === m.trip_id);
      const to = busNo.get(m.in);
      if (!t || to == null) continue;
      const text = runBusChangeMessage({
        routeName: t.route?.name || "Your route",
        shiftName: t.shift?.name || "Your run",
        when: whenLabel(t.trip_date, (t.shift?.start_time || "").slice(0, 5) || null),
        from: m.out != null ? busNo.get(m.out) ?? null : null,
        to,
      });
      const studentUsers = await filterRecipientsByRole(
        ((students.data || []) as unknown as { trip_id: string; student: { user_id: string | null } | null }[])
          .filter((r) => r.trip_id === m.trip_id)
          .map((r) => r.student?.user_id),
        STUDENT_ONLY
      );
      const teacherUsers = await filterRecipientsByRole(
        (teachers.data || []).filter((r) => r.trip_id === m.trip_id).map((r) => r.user_id),
        TEACHER_ONLY
      );
      const crewUsers = [t.driver_id, t.conductor_id].map((id: string | null) => (id ? crewUser.get(id) : null)).filter(Boolean) as string[];
      const push = { tag: `bus-change-${m.trip_id}` };
      const a = await notifyUsers(studentUsers, { ...text, type: "BUS_ASSIGNMENT", url: "/portal", push });
      const b = await notifyUsers(teacherUsers, { ...text, type: "BUS_ASSIGNMENT", url: "/teacher/commute", push });
      const c = await notifyUsers(crewUsers, {
        title: `Your bus changed: ${t.shift?.name || "run"}`,
        message: `${t.route?.name || "Your route"}, ${t.shift?.name || "your run"} ${whenLabel(t.trip_date, (t.shift?.start_time || "").slice(0, 5) || null)} is now on Bus ${to}.`,
        type: "BUS_CHANGE_CREW",
        url: "/",
        push,
      });
      told += a.inserted + b.inserted + c.inserted;
      for (const id of [...studentUsers, ...teacherUsers]) everyone.add(id);
    }
    // My commute reads the run's bus; drop the 20 s caches so the new bus shows now.
    await Promise.all(Array.from(everyone).flatMap((id) => [cacheDel(`ride:v2:${id}`), cacheDel(`teacher-ride:${id}`)])).catch(() => {});
    return { told, userIds: Array.from(everyone) };
  } catch (e) {
    console.warn("[route-change-notify] runs failed:", (e as Error).message);
    return { told: 0, userIds: [] };
  }
}

export async function notifyRouteBusChange(routeIds: string[], skip: string[] = [], fromNextRun: string[] = []): Promise<{ told: number }> {
  const ids = Array.from(new Set(routeIds.filter(Boolean)));
  if (ids.length === 0) return { told: 0 };
  const skipSet = new Set(skip);
  try {
    const [routes, buses, students, teachers] = await Promise.all([
      supabaseAdmin.from("routes").select("id, name").in("id", ids),
      supabaseAdmin.from("buses").select("bus_number, current_route_id, status").in("current_route_id", ids),
      supabaseAdmin.from("students").select("user_id, primary_route_id").in("primary_route_id", ids),
      (supabaseAdmin as any).from("teacher_rides").select("user_id, route_id, is_active").in("route_id", ids),
    ]);
    let told = 0;
    for (const id of ids) {
      const name = routes.data?.find((r) => r.id === id)?.name;
      if (!name) continue;
      const numbers = (buses.data || [])
        .filter((b) => b.current_route_id === id && b.status !== "MAINTENANCE" && b.status !== "INACTIVE")
        .map((b) => b.bus_number);
      const text = riderMessage(name, numbers, fromNextRun.includes(id));
      const studentUsers = (
        await filterRecipientsByRole(
          (students.data || []).filter((s) => s.primary_route_id === id).map((s) => s.user_id),
          STUDENT_ONLY
        )
      ).filter((u) => !skipSet.has(u));
      const teacherUsers = (
        await filterRecipientsByRole(
          ((teachers.data || []) as { user_id: string; route_id: string; is_active: boolean }[])
            .filter((t) => t.route_id === id && t.is_active !== false)
            .map((t) => t.user_id),
          TEACHER_ONLY
        )
      ).filter((u) => !skipSet.has(u));
      const push = { tag: `bus-route-${id}` };
      const a = await notifyUsers(studentUsers, { ...text, type: "BUS_ASSIGNMENT", url: "/portal", push });
      const b = await notifyUsers(teacherUsers, { ...text, type: "BUS_ASSIGNMENT", url: "/teacher/commute", push });
      told += a.inserted + b.inserted;
    }
    return { told };
  } catch (e) {
    console.warn("[route-change-notify] failed:", (e as Error).message);
    return { told: 0 };
  }
}
