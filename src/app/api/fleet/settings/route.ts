import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { getSessionFromRequest } from "@/lib/jwt";
import { invalidateAttendancePolicy } from "@/lib/attendance/server-policy";
import { readTransportSettings } from "@/lib/settings/transport-settings";
import { clampRollCallMinutes, ROLL_CALL_MINUTES_DEFAULT } from "@/lib/boarding/roll-call-rules";
import { writeAudit, actorFromSession } from "@/lib/audit/log";
import { canReadEngineering, engineeringWriteDenied } from "@/lib/security/engineering";
import { settingsTargets } from "@/lib/settings/settings-targets";
import { campusOfUser } from "@/lib/settings/campus-of";
import { isSafeId } from "@/lib/security/safe-id";

// The rotating QR pass is a permanent staff-scanned backup, not a switchable method:
// dynamicQr is always stored and returned as false.
const ALL_LOCKS = { faceId: true, dynamicQr: false, rfid: true, staticQr: true };

/**
 * Transit settings, per campus (a campus row overrides the shared default row; migration 20261217).
 * GET ?campusId=<id>|default — that campus (or the default). Without campusId: the caller's own campus
 *   (students, teachers, crew), so boarding screens follow their campus. Staff also get `targets`:
 *   the campuses they may edit and whether they may edit the shared default.
 * POST { campusId?: <id>|"default", ...settings } — engineers save only their campuses; the shared default
 *   only the owner (or an admin who works on every campus while no engineer is appointed).
 * DELETE ?campusId=<id> — the campus goes back to the shared default.
 */
export async function GET(req: NextRequest) {
  try {
    const session = await getSessionFromRequest(req).catch(() => null);
    const asked = req.nextUrl.searchParams.get("campusId");
    const campusId = asked === "default" ? null : asked && isSafeId(asked) ? asked : session ? await campusOfUser(session.userId) : null;
    const own = campusId ? await campusRow(campusId) : null;
    const data = own || (await readTransportSettings<any>("*"));
    const targets = session && canReadEngineering(session.role) ? await settingsTargets(session) : null;

    // Return settings or defaults
    const defaultLocks = ALL_LOCKS;

    const resolvedLocks = data?.validation_locks && typeof data.validation_locks === "object"
      ? {
          faceId: Boolean(data.validation_locks.faceId),
          dynamicQr: false,
          rfid: Boolean(data.validation_locks.rfid),
          staticQr: Boolean(data.validation_locks.staticQr),
        }
      : defaultLocks;

    const settings = data
      ? {
          id: data.id,
          maxWalkDistanceKm: Number(data.max_walk_distance_km),
          autoAssignmentEnabled: data.auto_assignment_enabled,
          seatSelectionMode: data.seat_selection_mode,
          attendanceMode: data.attendance_mode || "ALL",
          validationLocks: resolvedLocks,
          minFillPercent: data.min_fill_percent,
          maxRideTimeMins: data.max_ride_time_mins,
          capacityBufferPercent: data.capacity_buffer_percent,
          switchAutoApproveBelowPct: data.switch_auto_approve_below_pct,
          // Column from migration 20261209_roll_calls; default until it is applied.
          rollCallMinutesBefore: clampRollCallMinutes((data as any).roll_call_minutes_before ?? ROLL_CALL_MINUTES_DEFAULT),
          updatedAt: data.updated_at,
          updatedBy: data.updated_by,
        }
      : {
          id: null,
          maxWalkDistanceKm: 3.0,
          autoAssignmentEnabled: true,
          seatSelectionMode: "AT_ATTENDANCE",
          attendanceMode: "ALL",
          validationLocks: defaultLocks,
          minFillPercent: 60,
          maxRideTimeMins: 90,
          capacityBufferPercent: 10,
          switchAutoApproveBelowPct: 90,
          rollCallMinutesBefore: ROLL_CALL_MINUTES_DEFAULT,
          updatedAt: null,
          updatedBy: null,
        };

    return NextResponse.json({ success: true, settings, campusId, source: own ? "campus" : "default", targets });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, message: error.message || "Failed to fetch transport settings." },
      { status: 500 },
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const {
      maxWalkDistanceKm,
      autoAssignmentEnabled,
      seatSelectionMode,
      attendanceMode,
      validationLocks,
      minFillPercent,
      maxRideTimeMins,
      capacityBufferPercent,
      switchAutoApproveBelowPct,
      rollCallMinutesBefore,
    } = body;
    const target: string | null = typeof body.campusId === "string" && body.campusId !== "default" ? body.campusId : null;

    // 1. Resolve and validate updater user ID against public.users
    let validUserId: string | null = null;
    const session = await getSessionFromRequest(req);
    const denied = await engineeringWriteDenied(session, ["transport_admin", "transport_manager"]);
    if (denied || !session) return NextResponse.json({ success: false, error: denied, message: denied }, { status: 403 });
    const targets = await settingsTargets(session);
    const refused = target
      ? (!isSafeId(target) || !targets.campuses.some((c) => c.id === target)) && "That campus is not one of yours."
      : !targets.canEditDefault && "Only the owner can change the shared settings. Pick your campus.";
    if (refused) return NextResponse.json({ success: false, error: refused, message: refused }, { status: 403 });
    // Actor comes from the session only (never from the request body).
    const candidateUserId = session?.userId || null;

    if (candidateUserId) {
      const { data: userExists } = await supabaseAdmin
        .from("users")
        .select("id")
        .eq("id", candidateUserId)
        .maybeSingle();
      if (userExists?.id) {
        validUserId = userExists.id;
      }
    }

    // Build update payload (only include fields that were sent)
    const updates: Record<string, any> = {
      updated_at: new Date().toISOString(),
    };

    if (maxWalkDistanceKm !== undefined) updates.max_walk_distance_km = Number(maxWalkDistanceKm);
    if (autoAssignmentEnabled !== undefined) updates.auto_assignment_enabled = Boolean(autoAssignmentEnabled);
    if (seatSelectionMode !== undefined) updates.seat_selection_mode = seatSelectionMode;
    
    // Process validation locks
    if (validationLocks && typeof validationLocks === "object") {
      const activeLocksCount = [
        Boolean(validationLocks.faceId),
        Boolean(validationLocks.rfid),
        Boolean(validationLocks.staticQr),
      ].filter(Boolean).length;

      if (activeLocksCount === 0) {
        return NextResponse.json(
          { success: false, message: "At least one gate validation lock must remain active." },
          { status: 400 },
        );
      }

      const cleanLocks = {
        faceId: Boolean(validationLocks.faceId),
        dynamicQr: false,
        rfid: Boolean(validationLocks.rfid),
        staticQr: Boolean(validationLocks.staticQr),
      };

      updates.validation_locks = cleanLocks;

      // Compute attendance_mode compatible with DB CHECK constraint:
      // ('FACE_ID', 'DYNAMIC_QR', 'RFID', 'STATIC_QR', 'ALL')
      if (activeLocksCount > 1) {
        updates.attendance_mode = "ALL";
      } else if (cleanLocks.faceId) {
        updates.attendance_mode = "FACE_ID";
      } else if (cleanLocks.rfid) {
        updates.attendance_mode = "RFID";
      } else if (cleanLocks.staticQr) {
        updates.attendance_mode = "STATIC_QR";
      }
    } else if (attendanceMode !== undefined && attendanceMode !== "DYNAMIC_QR") {
      // Legacy single-mode callers. "DYNAMIC_QR" is retired (it would leave no method on), so it is ignored.
      updates.attendance_mode = attendanceMode;
      // Derive locks from legacy mode
      if (attendanceMode === "ALL") {
        updates.validation_locks = ALL_LOCKS;
      } else {
        updates.validation_locks = {
          faceId: attendanceMode === "FACE_ID",
          dynamicQr: false,
          rfid: attendanceMode === "RFID",
          staticQr: attendanceMode === "STATIC_QR",
        };
      }
    }

    if (minFillPercent !== undefined) updates.min_fill_percent = Number(minFillPercent);
    if (maxRideTimeMins !== undefined) {
      const mins = Math.round(Number(maxRideTimeMins));
      if (!Number.isFinite(mins) || mins < 30 || mins > 1440) {
        return NextResponse.json({ success: false, error: "Max ride time must be between 30 minutes and 24 hours." }, { status: 400 });
      }
      updates.max_ride_time_mins = mins;
    }
    if (capacityBufferPercent !== undefined) updates.capacity_buffer_percent = Number(capacityBufferPercent);
    if (switchAutoApproveBelowPct !== undefined) updates.switch_auto_approve_below_pct = Number(switchAutoApproveBelowPct);
    if (rollCallMinutesBefore !== undefined) updates.roll_call_minutes_before = clampRollCallMinutes(rollCallMinutesBefore);
    if (validUserId !== null) {
      updates.updated_by = validUserId;
    }

    // Upsert: the campus's own row, or the shared default row (campus_id NULL).
    const existing = target ? await campusRow(target) : await readTransportSettings<{ id: string }>("id");
    if (target && !existing) {
      // First save for this campus: start from the shared default, then apply the changes.
      const base = (await readTransportSettings<any>("*")) || {};
      const { id: _id, campus_id: _c, updated_at: _u, updated_by: _b, ...copy } = base;
      const { data, error } = await supabaseAdmin
        .from("transport_settings")
        .insert({ ...copy, ...updates, campus_id: target, updated_by: validUserId } as any)
        .select()
        .single();
      if (error || !data) throw error || new Error("Settings not saved.");
      await invalidateAttendancePolicy(target);
      await writeAudit({ ...actorFromSession(session), userId: validUserId }, {
        action: "UPDATE_TRANSPORT_SETTINGS",
        entity: "TransportSettings",
        entityId: data.id,
        reason: `Campus ${target} now has its own transit settings`,
        newValue: data,
      });
      return NextResponse.json({ success: true, campusId: target, source: "campus", settings: shape(data) });
    }

    let result;
    if (existing) {
      const save = () => supabaseAdmin.from("transport_settings").update(updates).eq("id", existing.id).select().single();
      let { data, error } = await save();
      // roll_call_minutes_before arrives with migration 20261209; save the other settings until then.
      if (error && "roll_call_minutes_before" in updates && /roll_call_minutes_before/.test(error.message || "")) {
        delete updates.roll_call_minutes_before;
        ({ data, error } = await save());
      }
      if (error || !data) throw error || new Error("Settings not saved.");
      result = data;
    } else {
      const { data, error } = await supabaseAdmin
        .from("transport_settings")
        .insert({
          max_walk_distance_km: maxWalkDistanceKm ?? 3.0,
          auto_assignment_enabled: autoAssignmentEnabled ?? true,
          seat_selection_mode: seatSelectionMode ?? "AT_ATTENDANCE",
          attendance_mode: updates.attendance_mode ?? "ALL",
          validation_locks: updates.validation_locks ?? ALL_LOCKS,
          min_fill_percent: minFillPercent ?? 60,
          max_ride_time_mins: maxRideTimeMins ?? 90,
          capacity_buffer_percent: capacityBufferPercent ?? 10,
          switch_auto_approve_below_pct: switchAutoApproveBelowPct ?? 90,
          updated_by: validUserId,
        })
        .select()
        .single();
      if (error) throw error;
      result = data;
    }

    await invalidateAttendancePolicy(target);

    // Audit log
    await writeAudit({ ...actorFromSession(session), userId: validUserId }, {
      action: "UPDATE_TRANSPORT_SETTINGS",
      entity: "TransportSettings",
      entityId: result.id,
      reason: `Transport settings updated: validation locks: ${JSON.stringify(result.validation_locks)}, max walk ${result.max_walk_distance_km}km, seat selection: ${result.seat_selection_mode}, attendance mode: ${result.attendance_mode}`,
      newValue: result,
    });

    return NextResponse.json({ success: true, campusId: target, source: target ? "campus" : "default", settings: shape(result) });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, message: error.message || "Failed to update transport settings." },
      { status: 500 },
    );
  }
}

function shape(result: any) {
  return {
    id: result.id,
    maxWalkDistanceKm: Number(result.max_walk_distance_km),
    autoAssignmentEnabled: result.auto_assignment_enabled,
    seatSelectionMode: result.seat_selection_mode,
    attendanceMode: result.attendance_mode || "ALL",
    validationLocks: result.validation_locks ? { ...result.validation_locks, dynamicQr: false } : ALL_LOCKS,
    minFillPercent: result.min_fill_percent,
    maxRideTimeMins: result.max_ride_time_mins,
    capacityBufferPercent: result.capacity_buffer_percent,
    switchAutoApproveBelowPct: result.switch_auto_approve_below_pct,
    rollCallMinutesBefore: clampRollCallMinutes(result.roll_call_minutes_before ?? ROLL_CALL_MINUTES_DEFAULT),
    updatedAt: result.updated_at,
    updatedBy: result.updated_by,
  };
}

/** The campus's own settings row, or null (no override, or campus_id column missing). */
async function campusRow(campusId: string): Promise<any | null> {
  const { data, error } = await (supabaseAdmin as any).from("transport_settings").select("*").eq("campus_id", campusId).maybeSingle();
  return error ? null : data;
}

/** DELETE ?campusId=<id>: that campus uses the shared default again. */
export async function DELETE(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  const denied = await engineeringWriteDenied(session, ["transport_admin", "transport_manager"]);
  if (denied || !session) return NextResponse.json({ success: false, error: denied }, { status: 403 });
  const campusId = req.nextUrl.searchParams.get("campusId");
  if (!campusId || !isSafeId(campusId)) return NextResponse.json({ success: false, error: "Pick a campus." }, { status: 400 });
  const targets = await settingsTargets(session);
  if (!targets.campuses.some((c) => c.id === campusId)) return NextResponse.json({ success: false, error: "That campus is not one of yours." }, { status: 403 });
  const { error } = await (supabaseAdmin as any).from("transport_settings").delete().eq("campus_id", campusId);
  if (error) return NextResponse.json({ success: false, error: "Could not reset the campus." }, { status: 500 });
  await invalidateAttendancePolicy(campusId);
  await writeAudit(actorFromSession(session), {
    action: "UPDATE_TRANSPORT_SETTINGS",
    entity: "TransportSettings",
    entityId: campusId,
    reason: `Campus ${campusId} uses the shared transit settings again`,
  });
  return NextResponse.json({ success: true });
}
