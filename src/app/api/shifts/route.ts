import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { getSessionFromRequest } from "@/lib/jwt";
import type { Shift, ShiftType } from "@/lib/types";
import { cacheGet, cacheSet, cacheDel } from "@/lib/redis";
import { getCampusScope } from "@/lib/security/campus-scope";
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
import { cutoffWarningFor } from "@/lib/shifts/cutoff-advice-server";

export const dynamic = "force-dynamic";

const ALLOWED_SHIFT_ADMIN_ROLES = ["transport_admin", "transport_manager"];
const VALID_SHIFT_TYPES = ["MORNING", "AFTERNOON", "EVENING", "NIGHT"] as const;
const VALID_DIRECTIONS = ["HOME_TO_CAMPUS", "CAMPUS_TO_HOME"] as const;

type CachedShift = Shift & { campusId?: string | null };

const CreateShiftSchema = z.object({
  id: z.string().trim().min(1).max(80).optional(),
  name: z.string().trim().min(1, "Shift name is required.").max(120),
  shiftType: z.enum(VALID_SHIFT_TYPES).default("MORNING"),
  startTime: z.string().trim().min(1, "Start time is required.").max(20),
  endTime: z.string().trim().min(1, "End time is required.").max(20),
  bookingCutoffMins: z.coerce.number().int().min(5).max(240).default(30),
  direction: z.enum(VALID_DIRECTIONS).default("HOME_TO_CAMPUS"),
  isSpecial: z.literal(false).optional(),
});

const UpdateShiftSchema = z.object({
  id: z.string().trim().min(1).max(80),
  cancelPending: z.boolean().optional(),
  name: z.string().trim().min(1).max(120).optional(),
  shiftType: z.enum(VALID_SHIFT_TYPES).optional(),
  startTime: z.string().trim().min(1).max(20).optional(),
  endTime: z.string().trim().min(1).max(20).optional(),
  bookingCutoffMins: z.coerce.number().int().min(5).max(240).optional(),
  direction: z.enum(VALID_DIRECTIONS).optional(),
  isSpecial: z.literal(false).optional(),
  isActive: z.boolean().optional(),
});

/**
 * GET /api/shifts
 * Fetches regular campus commuter shifts from PostgreSQL (Cached in Redis, filtered by caller campus scope).
 */
export async function GET(req: NextRequest) {
  try {
    const CACHE_KEY = "api:shifts:all";
    let shifts = await cacheGet<CachedShift[]>(CACHE_KEY);

    if (!shifts) {
      const { data: dbShifts, error } = await supabaseAdmin
        .from("shifts")
        .select("*")
        .order("start_time", { ascending: true });

      if (error) {
        return NextResponse.json({ success: false, error: error.message }, { status: 500 });
      }

      shifts = (dbShifts || [])
        .filter((s: any) => !s.is_special && s.direction !== "CAMPUS_TO_CAMPUS" && s.type !== "CUSTOM")
        .map((s: any) => ({
          id: s.id,
          name: s.name,
          shiftType: (s.type || "MORNING") as ShiftType,
          direction: (s.direction || "HOME_TO_CAMPUS") as Shift["direction"],
          startTime: s.start_time ? s.start_time.substring(0, 5) : "",
          endTime: s.end_time ? s.end_time.substring(0, 5) : "",
          bookingCutoffMins: Number(s.booking_cutoff_minutes || 0),
          isSpecial: false,
          isPlacement: false,
          isActive: s.is_active !== false,
          campusId: s.campus_id ?? null,
          pendingChange: pendingChangeOf(s),
        }));

      await cacheSet(CACHE_KEY, shifts, 300);
    }

    const session = await getSessionFromRequest(req);
    if (session) {
      const scope = await getCampusScope(session);
      if (!scope.all) {
        const allowed = new Set(scope.campusIds);
        shifts = shifts.filter((s) => !s.campusId || allowed.has(s.campusId));
      }
    }

    return NextResponse.json({ success: true, shifts });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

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
 * Transport admin / manager creates a recurring regular shift scoped to their campus.
 */
export async function POST(req: NextRequest) {
  try {
    const session = await getSessionFromRequest(req);
    if (!session || !ALLOWED_SHIFT_ADMIN_ROLES.includes(session.role?.toLowerCase())) {
      return NextResponse.json(
        { success: false, error: "Unauthorized. Admin privileges required." },
        { status: 403 }
      );
    }

    const rawBody = await req.json().catch(() => null);
    if (rawBody?.direction === "CAMPUS_TO_CAMPUS" || rawBody?.isSpecial === true || rawBody?.shiftType === "SPECIAL" || rawBody?.shiftType === "CUSTOM") {
      return NextResponse.json(
        { success: false, error: "Campus-to-campus and special shifts have been retired. Inter-campus trips are scheduled by Super Admin." },
        { status: 400 }
      );
    }
    const parsed = CreateShiftSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message || "Name, start time, and end time are required." },
        { status: 400 }
      );
    }

    const scope = await getCampusScope(session);
    if (!scope.all && scope.campusIds.length === 0) {
      return NextResponse.json({ success: false, error: "Your account has no campus assigned yet." }, { status: 403 });
    }

    const { id, name, shiftType, startTime, endTime, bookingCutoffMins, direction } = parsed.data;
    const shiftId = id || `shift-${Date.now()}`;

    const { data, error } = await supabaseAdmin
      .from("shifts")
      .insert({
        id: shiftId,
        name,
        type: shiftType,
        start_time: sanitizeTimeString(startTime),
        end_time: sanitizeTimeString(endTime),
        booking_cutoff_minutes: bookingCutoffMins,
        direction,
        is_special: false,
        is_active: true,
        campus_id: scope.all ? null : scope.campusIds[0],
      })
      .select()
      .single();

    if (error) {
      return NextResponse.json({ success: false, error: error.message }, { status: 500 });
    }

    await cacheDel("api:shifts:all");

    // Advice only (src/lib/shifts/cutoff-advice.ts): a cutoff shorter than the longest depot drive + 10 still saves.
    const warning = await cutoffWarningFor({ direction, cutoffMin: bookingCutoffMins, campusIds: scope.all ? null : [scope.campusIds[0]] });

    return NextResponse.json({
      success: true,
      ...(warning ? { warning } : {}),
      shift: {
        id: data.id,
        name: data.name,
        shiftType: data.type,
        startTime: (data.start_time || "").substring(0, 5),
        endTime: (data.end_time || "").substring(0, 5),
        bookingCutoffMins: data.booking_cutoff_minutes,
        direction: data.direction,
        isSpecial: false,
        isActive: data.is_active !== false,
      },
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

/**
 * PUT /api/shifts
 * Transport admin / manager updates an existing campus commuter shift.
 */
export async function PUT(req: NextRequest) {
  try {
    const session = await getSessionFromRequest(req);
    if (!session || !ALLOWED_SHIFT_ADMIN_ROLES.includes(session.role?.toLowerCase())) {
      return NextResponse.json(
        { success: false, error: "Unauthorized. Admin privileges required." },
        { status: 403 }
      );
    }

    const rawBody = await req.json().catch(() => null);
    if (rawBody?.direction === "CAMPUS_TO_CAMPUS" || rawBody?.isSpecial === true || rawBody?.shiftType === "SPECIAL" || rawBody?.shiftType === "CUSTOM") {
      return NextResponse.json(
        { success: false, error: "Campus-to-campus and special shifts have been retired. Inter-campus trips are scheduled by Super Admin." },
        { status: 400 }
      );
    }
    const parsed = UpdateShiftSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json({ success: false, error: parsed.error.issues[0]?.message || "Invalid shift data." }, { status: 400 });
    }
    const { id, name, shiftType, startTime, endTime, bookingCutoffMins, direction, isActive, cancelPending } = parsed.data;

    const { data: old } = await supabaseAdmin
      .from("shifts")
      .select("id, name, campus_id, start_time, end_time, booking_cutoff_minutes, direction, is_active, is_special")
      .eq("id", id)
      .maybeSingle();
    if (!old) return NextResponse.json({ success: false, error: "Shift not found." }, { status: 404 });

    const scope = await getCampusScope(session);
    if (!scope.all && old.campus_id && !scope.campusIds.includes(old.campus_id)) {
      return NextResponse.json({ success: false, error: "This shift belongs to a different campus." }, { status: 403 });
    }
    if (old.is_special || old.direction === "CAMPUS_TO_CAMPUS") {
      return NextResponse.json({ success: false, error: "Legacy special and inter-campus shifts cannot be reactivated." }, { status: 400 });
    }

    if (cancelPending === true) {
      const failed = await cancelPendingShiftChange(id, actorFromSession(session));
      if (failed) return NextResponse.json({ success: false, error: failed.error }, { status: failed.error === "Shift not found." ? 404 : 500 });
      await cacheDel("api:shifts:all");
      return NextResponse.json({ success: true, message: "The change waiting for tomorrow was dropped." });
    }

    const updates: any = { is_special: false };
    if (name !== undefined) updates.name = name;
    if (shiftType !== undefined) updates.type = shiftType;
    if (startTime !== undefined) updates.start_time = sanitizeTimeString(startTime);
    if (endTime !== undefined) updates.end_time = sanitizeTimeString(endTime);
    if (bookingCutoffMins !== undefined) updates.booking_cutoff_minutes = bookingCutoffMins;
    if (direction !== undefined) updates.direction = direction;
    if (isActive !== undefined) updates.is_active = isActive;

    const cutoffWarning = await cutoffWarningFor({
      direction: direction ?? old.direction,
      cutoffMin: bookingCutoffMins,
      campusIds: old.campus_id ? [old.campus_id] : scope.all ? null : scope.campusIds,
    });
    const blocked = await checkShiftChange(old as ShiftRow, updates);
    let scheduledFrom: string | null = null;
    if (blocked?.code === "RUNS_TODAY_STARTED") {
      const { time, rest } = splitTimeChange(updates, old as ShiftRow);
      const sched = await scheduleShiftChange(old as ShiftRow, time, actorFromSession(session));
      if ("error" in sched) return NextResponse.json({ success: false, error: sched.error }, { status: 500 });
      scheduledFrom = sched.from;
      for (const k of Object.keys(updates)) delete updates[k];
      Object.assign(updates, rest);
    } else if (blocked) {
      return NextResponse.json({ success: false, code: blocked.code, error: blocked.error }, { status: 409 });
    }

    if (!scheduledFrom && Object.keys(splitTimeChange(updates, old as ShiftRow).time).length > 0) {
      const { data: pend, error: pendErr } = await supabaseAdmin.from("shifts").select("pending_from").eq("id", id).maybeSingle();
      if (!pendErr && pend?.pending_from) {
        updates.pending_change = null;
        updates.pending_from = null;
      }
    }
    if (scheduledFrom && Object.keys(updates).length === 0) {
      await cacheDel("api:shifts:all");
      return NextResponse.json({ success: true, scheduledFrom, message: `The new time applies from ${scheduledFrom}. Today's runs keep the old time.`, ...(cutoffWarning ? { warning: cutoffWarning } : {}) });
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

    await cacheDel("api:shifts:all");
    const effects = await applyShiftChangeEffects(old as ShiftRow, data as ShiftRow, actorFromSession(session)).catch((e) => {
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
        isSpecial: false,
        isActive: data.is_active !== false,
      },
      effects,
      ...(scheduledFrom ? { scheduledFrom } : {}),
      ...(() => {
        const parts = [
          effects?.overlappingBuses.length ? `Bus ${effects.overlappingBuses.join(", ")} now has overlapping runs today. Re-assign on the dispatch board.` : null,
          cutoffWarning,
        ].filter(Boolean);
        return parts.length ? { warning: parts.join(" ") } : {};
      })(),
    });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err.message }, { status: 500 });
  }
}

/**
 * DELETE /api/shifts
 * Transport admin / manager deletes or retires a campus shift.
 */
export async function DELETE(req: NextRequest) {
  try {
    const session = await getSessionFromRequest(req);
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

    const { data: existing } = await supabaseAdmin.from("shifts").select("id, campus_id").eq("id", id).maybeSingle();
    if (!existing) {
      return NextResponse.json({ success: false, error: "Shift not found." }, { status: 404 });
    }
    const scope = await getCampusScope(session);
    if (!scope.all && existing.campus_id && !scope.campusIds.includes(existing.campus_id)) {
      return NextResponse.json({ success: false, error: "This shift belongs to a different campus." }, { status: 403 });
    }

    const result = await deleteOrRetireShift(id);
    if ("error" in result) {
      return NextResponse.json({ success: false, error: result.error }, { status: 409 });
    }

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
