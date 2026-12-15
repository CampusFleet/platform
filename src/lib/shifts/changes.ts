import { supabaseAdmin } from "@/lib/supabaseClient";
import { executeDailyRollover } from "@/lib/daily-rollover";
import { formatClock } from "@/lib/students/leave-early";
import { toMinutes } from "@/lib/trip-planner";
import { writeAudit, type AuditActor } from "@/lib/audit/log";
import { COMMUTER_ROLES, filterRecipientsByRole } from "@/lib/notifications/recipients";

/**
 * What a shift change does to today's runs. Server-only. See docs/CODEMAP.md → "Shift and timetable changes".
 *
 * Trips point at the shift, so a new time or cutoff applies to today's runs at once. The rules:
 *   time / cutoff  saved at once while no run of the shift has left or had its final chart locked today;
 *                  riders already booked are told the new time, and buses whose next run now overlaps
 *                  are reported to the manager. Once a run has left or its chart is out, the admin
 *                  chooses (code RUNS_TODAY_STARTED):
 *                    "tomorrow" (default)  kept in shifts.pending_change and applied by the next daily
 *                                          rollover (applyPendingShiftChanges); riders are told then;
 *                    "now"                 saved anyway: runs that already left keep going, riders on the
 *                                          runs still to leave are told (audit SHIFT_TIME_OVERRIDDEN).
 *   direction      refused while the shift has runs today or later (riders are booked by direction).
 *   deactivate     refused while a run of the shift today has not finished (cancel it on the dispatch
 *                  board first: that moves or notifies its riders).
 *   activate       today's missing runs are added (executeDailyRollover with force: only missing ones).
 *   delete         a shift used by any trip is retired (is_active = false), never deleted, because
 *                  deleting it would blank the shift on past trips and bookings (ON DELETE SET NULL).
 */

export type ShiftRow = {
  id: string;
  name: string | null;
  start_time: string | null;
  end_time: string | null;
  booking_cutoff_minutes: number | null;
  direction: string | null;
  is_active: boolean | null;
};

export type ShiftUpdate = Partial<Pick<ShiftRow, "start_time" | "end_time" | "booking_cutoff_minutes" | "direction" | "is_active">>;

const todayIst = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
export const tomorrowIst = () => new Date(Date.now() + 5.5 * 3600_000 + 86400_000).toISOString().slice(0, 10);

/** The fields a "from tomorrow" change waits with. */
export const TIME_FIELDS = ["start_time", "end_time", "booking_cutoff_minutes"] as const;
export type TimeChange = Partial<Pick<ShiftRow, (typeof TIME_FIELDS)[number]>>;

/** Split an update into what changes the times (may wait for tomorrow) and the rest (saved now). Pure. */
export function splitTimeChange<T extends Record<string, unknown>>(updates: T, old: ShiftRow): { time: TimeChange; rest: Partial<T> } {
  const time: TimeChange = {};
  const rest: Partial<T> = {};
  for (const [k, v] of Object.entries(updates)) {
    if ((TIME_FIELDS as readonly string[]).includes(k)) {
      if (v !== undefined && v !== (old as any)[k]) (time as any)[k] = v;
    } else (rest as any)[k] = v;
  }
  return { time, rest };
}

export type ShiftChangeBlock =
  | { code: "DIRECTION" | "DEACTIVATE"; error: string }
  | {
      code: "RUNS_TODAY_STARTED";
      error: string;
      /** Today's runs of this shift: left (or chart out) and still to leave; riders booked on those still to leave. */
      counts: { started: number; waiting: number; riders: number };
    };

type Run = { id: string; bus_id: number | null; status: string | null; manifest_locked: boolean | null; started_at: string | null };

async function runsOf(shiftId: string, from: "today" | "today-and-later"): Promise<Run[]> {
  let q = supabaseAdmin
    .from("trips")
    .select("id, bus_id, status, manifest_locked, started_at")
    .eq("shift_id", shiftId)
    .neq("status", "CANCELLED");
  q = from === "today" ? q.eq("trip_date", todayIst()) : q.gte("trip_date", todayIst());
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return (data || []) as Run[];
}

const finished = (r: Run) => r.status === "COMPLETED";
const left = (r: Run) => r.status === "IN_PROGRESS" || r.status === "COMPLETED" || Boolean(r.started_at);
const departedOrFinal = (r: Run) => left(r) || Boolean(r.manifest_locked);

async function ridersOn(runIds: string[]): Promise<string[]> {
  if (!runIds.length) return [];
  const { data: res } = await supabaseAdmin
    .from("bus_reservations")
    .select("student:students(user_id)")
    .in("trip_id", runIds)
    .in("status", ["ASSIGNED", "SEAT_SELECTED"]);
  const userIds = ((res || []) as unknown as { student: { user_id: string | null } | null }[]).map((r) => r.student?.user_id).filter(Boolean) as string[];
  const { data: teachers } = await supabaseAdmin.from("teacher_reservations").select("user_id").in("trip_id", runIds).neq("status", "CANCELLED");
  for (const t of teachers || []) if (t.user_id) userIds.push(t.user_id);
  // Commuter accounts only: staff accounts with an old booking never get rider messages.
  return filterRecipientsByRole(Array.from(new Set(userIds)), COMMUTER_ROLES);
}

/**
 * Returns why the change cannot be saved as asked, or null. RUNS_TODAY_STARTED is the one the admin may get
 * past (from tomorrow, or change today too); DIRECTION and DEACTIVATE always stop the change.
 */
export async function checkShiftChange(old: ShiftRow, next: ShiftUpdate): Promise<ShiftChangeBlock | null> {
  const timeChanged =
    (next.start_time !== undefined && next.start_time !== old.start_time) ||
    (next.end_time !== undefined && next.end_time !== old.end_time) ||
    (next.booking_cutoff_minutes !== undefined && next.booking_cutoff_minutes !== old.booking_cutoff_minutes);
  const directionChanged = next.direction !== undefined && next.direction !== old.direction;
  const deactivated = next.is_active === false && old.is_active !== false;
  if (!timeChanged && !directionChanged && !deactivated) return null;

  if (directionChanged) {
    const upcoming = await runsOf(old.id, "today-and-later");
    if (upcoming.some((r) => !finished(r))) {
      return { code: "DIRECTION", error: "This shift has runs today or later. Riders are booked by direction, so cancel those runs on the dispatch board first, or create a new shift." };
    }
  }
  const today = await runsOf(old.id, "today");
  if (deactivated && today.some((r) => !finished(r))) {
    return { code: "DEACTIVATE", error: "This shift still has runs today. Cancel them on the dispatch board first (their riders are moved or told), then switch the shift off." };
  }
  if (timeChanged && today.some(departedOrFinal)) {
    const waiting = today.filter((r) => !left(r));
    const riders = await ridersOn(waiting.map((r) => r.id));
    return {
      code: "RUNS_TODAY_STARTED",
      error: "A run of this shift has already left or its final boarding chart is out today. Apply the new time from tomorrow, or change today's runs too.",
      counts: { started: today.filter(departedOrFinal).length, waiting: waiting.length, riders: riders.length },
    };
  }
  return null;
}

export interface ShiftChangeEffects {
  ridersTold: number;
  tripsAdded: number;
  /** Buses whose runs today now overlap in time (manager should re-assign on the dispatch board). */
  overlappingBuses: number[];
}

/** After the update is saved: tell riders, add missing runs, report bus clashes. */
export async function applyShiftChangeEffects(
  old: ShiftRow,
  saved: ShiftRow,
  actor: AuditActor,
  opts: { overridden?: boolean; scheduled?: boolean } = {}
): Promise<ShiftChangeEffects> {
  const effects: ShiftChangeEffects = { ridersTold: 0, tripsAdded: 0, overlappingBuses: [] };

  if (saved.is_active !== false && old.is_active === false) {
    const roll = await executeDailyRollover(undefined, { force: true, triggeredBy: "SHIFT_ACTIVATED", actor });
    effects.tripsAdded = roll.success ? roll.newTripsCount : 0;
  }

  const timeChanged = saved.start_time !== old.start_time || saved.end_time !== old.end_time;
  if (!timeChanged) return effects;

  // Runs that already left keep going as they are; riders on the runs still to leave today are told.
  const runs = (await runsOf(saved.id, "today")).filter((r) => !left(r));
  const auditAction = opts.overridden ? "SHIFT_TIME_OVERRIDDEN" : opts.scheduled ? "SHIFT_CHANGE_APPLIED" : "SHIFT_TIME_CHANGED";
  if (runs.length === 0) {
    await writeAudit(actor, {
      action: auditAction,
      entity: "Shift",
      entityId: saved.id,
      oldValue: { start_time: old.start_time, end_time: old.end_time },
      newValue: { start_time: saved.start_time, end_time: saved.end_time, riders_told: 0 },
    });
    return effects;
  }
  const unique = await ridersOn(runs.map((r) => r.id));
  if (unique.length) {
    const when = formatClock(saved.start_time) || "a new time";
    const { error } = await supabaseAdmin.from("notifications").insert(
      unique.map((user_id) => ({
        user_id,
        title: "Bus time changed today",
        message: `${saved.name || "Your shift"} now starts at ${when} today (was ${formatClock(old.start_time) || "different"}). Your pick-up time moves with it.`,
        type: "SHIFT_CHANGED",
        is_read: false,
        url: "/portal",
      })) as never
    );
    if (!error) effects.ridersTold = unique.length;
  }

  // Buses on these runs that now clash with another run of theirs today.
  const busIds = Array.from(new Set(runs.map((r) => r.bus_id).filter((b): b is number => b != null)));
  if (busIds.length) {
    const { data: sameBus } = await supabaseAdmin
      .from("trips")
      .select("id, bus_id, shift:shifts(start_time, end_time)")
      .in("bus_id", busIds)
      .eq("trip_date", todayIst())
      .neq("status", "CANCELLED")
      .neq("shift_id", saved.id);
    const s0 = toMinutes(saved.start_time) ?? 0;
    const e0 = toMinutes(saved.end_time) ?? s0 + 90;
    for (const t of (sameBus || []) as unknown as { bus_id: number; shift: { start_time: string | null; end_time: string | null } | null }[]) {
      const s1 = toMinutes(t.shift?.start_time ?? null);
      if (s1 == null) continue;
      const e1 = toMinutes(t.shift?.end_time ?? null) ?? s1 + 90;
      if (s0 < e1 && s1 < e0 && !effects.overlappingBuses.includes(t.bus_id)) effects.overlappingBuses.push(t.bus_id);
    }
  }

  await writeAudit(actor, {
    action: auditAction,
    entity: "Shift",
    entityId: saved.id,
    oldValue: { start_time: old.start_time, end_time: old.end_time },
    newValue: { start_time: saved.start_time, end_time: saved.end_time, riders_told: effects.ridersTold, overlapping_buses: effects.overlappingBuses },
  });
  return effects;
}

export interface PendingShiftChange extends TimeChange {
  by: string | null;
  at: string;
  /** The times before the change (shown in the audit and the notification). */
  previous: TimeChange;
}

/** "From tomorrow": keep the new times on the shift until the next daily rollover applies them. */
export async function scheduleShiftChange(old: ShiftRow, time: TimeChange, actor: AuditActor): Promise<{ from: string } | { error: string }> {
  const from = tomorrowIst();
  const previous: TimeChange = {};
  for (const k of TIME_FIELDS) if (k in time) (previous as any)[k] = old[k];
  const pending: PendingShiftChange = { ...time, by: actor.name || actor.email || null, at: new Date().toISOString(), previous };
  const { error } = await supabaseAdmin.from("shifts").update({ pending_change: pending as never, pending_from: from }).eq("id", old.id);
  if (error) return { error: error.code === "42703" ? "Changes from tomorrow need the 20261227 database update." : error.message };
  await writeAudit(actor, { action: "SHIFT_CHANGE_SCHEDULED", entity: "Shift", entityId: old.id, oldValue: previous, newValue: { ...time, from } });
  return { from };
}

/** Drop a change waiting for tomorrow. */
export async function cancelPendingShiftChange(shiftId: string, actor: AuditActor): Promise<{ error: string } | null> {
  const { data, error } = await supabaseAdmin.from("shifts").update({ pending_change: null, pending_from: null }).eq("id", shiftId).select("id").maybeSingle();
  if (error) return { error: error.message };
  if (!data) return { error: "Shift not found." };
  await writeAudit(actor, { action: "SHIFT_CHANGE_CANCELLED", entity: "Shift", entityId: shiftId });
  return null;
}

/**
 * Apply the changes waiting for this day (pending_from on or before it). Called first thing by the daily
 * rollover, before today's runs are planned. Riders who used the shift in the last 14 days are told the new
 * time. Never throws (the rollover goes on).
 */
export async function applyPendingShiftChanges(day: string, actor: AuditActor): Promise<{ applied: number }> {
  const { data, error } = await supabaseAdmin
    .from("shifts")
    .select("id, name, start_time, end_time, booking_cutoff_minutes, direction, is_active, pending_change, pending_from")
    .not("pending_change", "is", null)
    .lte("pending_from", day);
  if (error || !data?.length) return { applied: 0 };
  let applied = 0;
  for (const row of data as unknown as (ShiftRow & { pending_change: PendingShiftChange | null })[]) {
    const p = row.pending_change;
    if (!p) continue;
    const updates: Record<string, unknown> = { pending_change: null, pending_from: null };
    for (const k of TIME_FIELDS) if (p[k] !== undefined) updates[k] = p[k];
    const { data: saved, error: upErr } = await supabaseAdmin.from("shifts").update(updates as never).eq("id", row.id).select("id, name, start_time, end_time, booking_cutoff_minutes, direction, is_active").single();
    if (upErr || !saved) {
      console.error("[shifts] pending change not applied:", row.id, upErr?.message);
      continue;
    }
    applied++;
    const s = saved as ShiftRow;
    await writeAudit(actor, {
      action: "SHIFT_CHANGE_APPLIED",
      entity: "Shift",
      entityId: row.id,
      oldValue: { start_time: row.start_time, end_time: row.end_time, booking_cutoff_minutes: row.booking_cutoff_minutes },
      newValue: { start_time: s.start_time, end_time: s.end_time, booking_cutoff_minutes: s.booking_cutoff_minutes, scheduled_by: p.by },
    });
    if (s.start_time === row.start_time) continue;
    try {
      const since = new Date(Date.parse(`${day}T00:00:00+05:30`) - 14 * 86400_000).toISOString().slice(0, 10);
      const { data: res } = await supabaseAdmin
        .from("bus_reservations")
        .select("student:students(user_id)")
        .eq("shift_id", row.id)
        .gte("reservation_date", since);
      const ids = ((res || []) as unknown as { student: { user_id: string | null } | null }[]).map((r) => r.student?.user_id).filter(Boolean) as string[];
      const users = await filterRecipientsByRole(Array.from(new Set(ids)), COMMUTER_ROLES);
      if (users.length) {
        await supabaseAdmin.from("notifications").insert(
          users.map((user_id) => ({
            user_id,
            title: "New bus time from today",
            message: `${s.name || "Your shift"} now starts at ${formatClock(s.start_time) || "a new time"} (was ${formatClock(row.start_time) || "different"}). Your pick-up time moves with it.`,
            type: "SHIFT_CHANGED",
            is_read: false,
            url: "/portal",
          })) as never
        );
      }
    } catch (e) {
      console.error("[shifts] notify pending change:", (e as Error).message);
    }
  }
  return { applied };
}

/** Delete a shift no trip has ever used; otherwise retire it (refused while it has runs today or later). */
export async function deleteOrRetireShift(shiftId: string): Promise<{ deleted: boolean; retired: boolean } | { error: string }> {
  const upcoming = await runsOf(shiftId, "today-and-later");
  if (upcoming.some((r) => !finished(r))) {
    return { error: "This shift has runs today or later. Cancel them on the dispatch board first." };
  }
  const { count } = await supabaseAdmin.from("trips").select("id", { count: "exact", head: true }).eq("shift_id", shiftId);
  if ((count || 0) > 0) {
    const { error } = await supabaseAdmin.from("shifts").update({ is_active: false }).eq("id", shiftId);
    if (error) return { error: error.message };
    return { deleted: false, retired: true };
  }
  const { error } = await supabaseAdmin.from("shifts").delete().eq("id", shiftId);
  if (error) return { error: error.message };
  return { deleted: true, retired: false };
}
