import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { getSession } from "@/lib/jwt";
import type { Shift, ShiftType } from "@/lib/types";

import { cacheGet, cacheSet, cacheDel } from "@/lib/redis";
import {
  applyShiftChangeEffects,
  cancelPendingShiftChange,
  checkShiftChange,
  deleteOrRetireShift,
  scheduleShiftChange,
  splitTimeChange,
  type ShiftRow,
} from "@/lib/shifts/changes";
import { actorFromSession } from "@/lib/audit/log";
import { pendingChangeOf } from "@/lib/transport-admin-data";

export const dynamic = "force-dynamic";

/**
 * GET /api/shifts
 * Fetches all fleet dispatch shifts from PostgreSQL (Cached in Redis)
 */
export async function GET(req: NextRequest) {
  try {
    const CACHE_KEY = "api:shifts:all";
    const cachedShifts = await cacheGet<Shift[]>(CACHE_KEY);
    
    if (cachedShifts) {
      return NextResponse.json({ success: true, shifts: cachedShifts });
    }

    const { data: dbShifts, error } = await supabaseAdmin
      .from("shifts")
      .select("*")
      .order("start_time", { ascending: true });

    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }

    const shifts: Shift[] = (dbShifts || []).map((s: any) => ({
      id: s.id,
      name: s.name,
      shiftType: (s.type || "NONE") as ShiftType,
      direction: s.direction || "NONE",
      startTime: s.start_time ? s.start_time.substring(0, 5) : "",
      endTime: s.end_time ? s.end_time.substring(0, 5) : "",
      bookingCutoffMins: Number(s.booking_cutoff_minutes || 0),
      isSpecial: Boolean(
        s.is_special ||
        s.type === "CUSTOM" ||
        s.name?.toLowerCase().includes("placement") ||
        s.name?.toLowerCase().includes("conclave")
      ),
      isPlacement: Boolean(s.name?.toLowerCase().includes("placement")),
      // A time change saved "from tomorrow" (migration 20261227), applied by the daily rollover.
      pendingChange: pendingChangeOf(s),
    }));

    // Cache in Redis for 5 minutes (300 seconds)
    await cacheSet(CACHE_KEY, shifts, 300);

    return NextResponse.json({ success: true, shifts });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

const ALLOWED_SHIFT_ADMIN_ROLES = ["transport_admin", "transport_manager"];

function sanitizeTimeString(timeStr?: string): string | undefined {
  if (!timeStr) return undefined;
  const clean = timeStr.trim();
  const isPM = /pm/i.test(clean);
  const isAM = /am/i.test(clean);
  const numericPart = clean.replace(/[^\d:]/g, "");
  const parts = numericPart.split(":");
  if (parts.length >= 2) {
    let h = parseInt(parts[0], 10);
    const m = parts[1].padStart(2, "0");
    const s = (parts[2] || "00").substring(0, 2).padStart(2, "0");
    if (isPM && h < 12) h += 12;
    if (isAM && h === 12) h = 0;
    return `${String(h).padStart(2, "0")}:${m}:${s}`;
  }
  return clean.length === 5 ? `${clean}:00` : clean;
}

/**
 * POST /api/shifts
 * Admin creates a new shift in the database
 */
export async function POST(req: NextRequest) {
  try {
    const session = await getSession();
    if (!session || !ALLOWED_SHIFT_ADMIN_ROLES.includes(session.role?.toLowerCase())) {
      return NextResponse.json(
        { success: false, error: "Unauthorized. Admin privileges required." },
        { status: 403 }
      );
    }

    const body = await req.json();
    const {
      id,
      name,
      shiftType = "MORNING",
      startTime,
      endTime,
      bookingCutoffMins = 30,
      direction = "HOME_TO_CAMPUS",
      isSpecial = false,
    } = body;

    if (!name || !startTime || !endTime) {
      return NextResponse.json(
        { success: false, error: "Name, start time, and end time are required." },
        { status: 400 }
      );
    }

    const shiftId = id || `shift-${Date.now()}`;

    const { data, error } = await supabaseAdmin
      .from("shifts")
      .insert({
        id: shiftId,
        name,
        type: shiftType,
        start_time: sanitizeTimeString(startTime),
        end_time: sanitizeTimeString(endTime),
        booking_cutoff_minutes: Number(bookingCutoffMins),
        direction: direction,
        is_special: Boolean(isSpecial),
        is_active: true,
      })
      .select()
      .single();

    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }

    // Invalidate cache
    await cacheDel("api:shifts:all");

    return NextResponse.json({
      success: true,
      shift: {
        id: data.id,
        name: data.name,
        shiftType: data.type,
        startTime: (data.start_time || "").substring(0, 5),
        endTime: (data.end_time || "").substring(0, 5),
        bookingCutoffMins: data.booking_cutoff_minutes,
        direction: data.direction,
        isSpecial: data.is_special,
      },
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

/**
 * PUT /api/shifts
 * Admin updates an existing shift. When a run of the shift has already left (or its chart is out) today, a
 * time change is answered 409 { code: "RUNS_TODAY_STARTED", counts } and the admin resends it with
 *   applyFrom: "tomorrow"  the new times wait in shifts.pending_change (the rest is saved now), or
 *   applyFrom: "now"       saved anyway; riders on runs still to leave are told.
 * cancelPending: true drops a change waiting for tomorrow. See src/lib/shifts/changes.ts.
 */
export async function PUT(req: NextRequest) {
  try {
    const session = await getSession();
    if (!session || !ALLOWED_SHIFT_ADMIN_ROLES.includes(session.role?.toLowerCase())) {
      return NextResponse.json(
        { success: false, error: "Unauthorized. Admin privileges required." },
        { status: 403 }
      );
    }

    const body = await req.json();
    const { id, name, shiftType, startTime, endTime, bookingCutoffMins, direction, isSpecial, isActive } = body;
    const applyFrom: "tomorrow" | "now" | null = body.applyFrom === "tomorrow" || body.applyFrom === "now" ? body.applyFrom : null;

    if (!id || typeof id !== "string") {
      return NextResponse.json({ success: false, error: "Shift ID is required." }, { status: 400 });
    }
    if (body.cancelPending === true) {
      const failed = await cancelPendingShiftChange(id, actorFromSession(session));
      if (failed) return NextResponse.json({ success: false, error: failed.error }, { status: failed.error === "Shift not found." ? 404 : 500 });
      await cacheDel("api:shifts:all");
      return NextResponse.json({ success: true, message: "The change waiting for tomorrow was dropped." });
    }

    const updates: any = {};
    if (name !== undefined) updates.name = name;
    if (shiftType !== undefined) updates.type = shiftType;
    if (startTime !== undefined) updates.start_time = sanitizeTimeString(startTime);
    if (endTime !== undefined) updates.end_time = sanitizeTimeString(endTime);
    if (bookingCutoffMins !== undefined) updates.booking_cutoff_minutes = Number(bookingCutoffMins);
    if (direction !== undefined) updates.direction = direction;
    if (isSpecial !== undefined) updates.is_special = Boolean(isSpecial);
    if (isActive !== undefined) updates.is_active = Boolean(isActive);

    // Same-day effects: some changes are refused while today's runs are under way.
    const { data: old } = await supabaseAdmin
      .from("shifts")
      .select("id, name, start_time, end_time, booking_cutoff_minutes, direction, is_active")
      .eq("id", id)
      .maybeSingle();
    if (!old) return NextResponse.json({ success: false, error: "Shift not found." }, { status: 404 });
    const blocked = await checkShiftChange(old as ShiftRow, updates);
    let scheduledFrom: string | null = null;
    // "Change today too": runs that already left keep going; riders on the rest are told (audited as an override).
    const overridden = blocked?.code === "RUNS_TODAY_STARTED" && applyFrom === "now";
    if (blocked?.code === "RUNS_TODAY_STARTED" && applyFrom === "tomorrow") {
      // New times wait for the next daily rollover; everything else is saved now.
      const { time, rest } = splitTimeChange(updates, old as ShiftRow);
      const sched = await scheduleShiftChange(old as ShiftRow, time, actorFromSession(session));
      if ("error" in sched) return NextResponse.json({ success: false, error: sched.error }, { status: 500 });
      scheduledFrom = sched.from;
      for (const k of Object.keys(updates)) delete updates[k];
      Object.assign(updates, rest);
    } else if (blocked && !overridden) {
      return NextResponse.json(
        { success: false, code: blocked.code, error: blocked.error, ...("counts" in blocked ? { counts: blocked.counts } : {}) },
        { status: 409 }
      );
    }
    // A time saved now replaces any change waiting for tomorrow.
    if (!scheduledFrom && Object.keys(splitTimeChange(updates, old as ShiftRow).time).length > 0) {
      const { data: pend, error: pendErr } = await supabaseAdmin.from("shifts").select("pending_from").eq("id", id).maybeSingle();
      if (!pendErr && pend?.pending_from) {
        updates.pending_change = null;
        updates.pending_from = null;
      }
    }
    if (scheduledFrom && Object.keys(updates).length === 0) {
      await cacheDel("api:shifts:all");
      return NextResponse.json({ success: true, scheduledFrom, message: `The new time applies from ${scheduledFrom}. Today's runs keep the old time.` });
    }

    const { data, error } = await supabaseAdmin
      .from("shifts")
      .update(updates)
      .eq("id", id)
      .select()
      .single();

    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }

    // Invalidate cache
    await cacheDel("api:shifts:all");
    const effects = await applyShiftChangeEffects(old as ShiftRow, data as ShiftRow, actorFromSession(session), { overridden }).catch((e) => {
      console.error("[shifts] same-day effects:", e?.message);
      return null;
    });

    return NextResponse.json({
      success: true,
      shift: {
        id: data.id,
        name: data.name,
        shiftType: data.type,
        startTime: (data.start_time || "").substring(0, 5),
        endTime: (data.end_time || "").substring(0, 5),
        bookingCutoffMins: data.booking_cutoff_minutes,
        isSpecial: data.is_special,
      },
      effects,
      ...(scheduledFrom ? { scheduledFrom } : {}),
      ...(effects?.overlappingBuses.length
        ? { warning: `Bus ${effects.overlappingBuses.join(", ")} now has overlapping runs today. Re-assign on the dispatch board.` }
        : {}),
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

/**
 * DELETE /api/shifts
 * Admin deletes a shift
 */
export async function DELETE(req: NextRequest) {
  try {
    const session = await getSession();
    if (!session || !ALLOWED_SHIFT_ADMIN_ROLES.includes(session.role?.toLowerCase())) {
      return NextResponse.json(
        { success: false, error: "Unauthorized. Admin privileges required." },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");

    if (!id) {
      return NextResponse.json({ success: false, error: "Shift ID is required." }, { status: 400 });
    }

    // A shift used by past trips is retired, never deleted (that would blank it on their history).
    const result = await deleteOrRetireShift(id);
    if ("error" in result) {
      return NextResponse.json({ success: false, error: result.error }, { status: 409 });
    }

    // Invalidate cache
    await cacheDel("api:shifts:all");

    return NextResponse.json({
      success: true,
      ...result,
      message: result.retired ? "This shift has past trips, so it was switched off instead of deleted." : "Shift deleted.",
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}
