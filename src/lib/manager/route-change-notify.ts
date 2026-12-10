import { supabaseAdmin } from "@/lib/supabaseClient";
import { notifyUsers } from "@/lib/notifications/notify";
import { filterRecipientsByRole, STUDENT_ONLY, TEACHER_ONLY } from "@/lib/notifications/recipients";
import { riderMessage } from "./fleet-board";

/**
 * Tells the riders of each route that its buses changed (server-only).
 * Students: students.primary_route_id. Teachers: active teacher_rides.route_id.
 * One message per route with the buses it runs on from tomorrow. Never throws.
 */
export async function notifyRouteBusChange(routeIds: string[]): Promise<{ told: number }> {
  const ids = Array.from(new Set(routeIds.filter(Boolean)));
  if (ids.length === 0) return { told: 0 };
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
      const text = riderMessage(name, numbers);
      const studentUsers = await filterRecipientsByRole(
        (students.data || []).filter((s) => s.primary_route_id === id).map((s) => s.user_id),
        STUDENT_ONLY
      );
      const teacherUsers = await filterRecipientsByRole(
        ((teachers.data || []) as { user_id: string; route_id: string; is_active: boolean }[])
          .filter((t) => t.route_id === id && t.is_active !== false)
          .map((t) => t.user_id),
        TEACHER_ONLY
      );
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
