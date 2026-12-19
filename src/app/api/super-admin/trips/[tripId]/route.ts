import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { currentRoleOf } from "@/lib/admin/user-directory";
import { isSafeId } from "@/lib/security/safe-id";
import {
  cancelInterCampusTrip,
  InterCampusTripCancelSchema,
  InterCampusTripError,
  InterCampusTripRidersSchema,
  loadInterCampusTripsContext,
  updateInterCampusTripRiders,
} from "@/lib/super-admin/inter-campus-trips";

export const dynamic = "force-dynamic";

async function requireSuperAdmin(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return null;
  const role = await currentRoleOf(session.userId, session.role);
  if (role !== "super_admin") return null;
  return {
    userId: session.userId,
    role,
    name: session.fullName ?? null,
    email: session.email ?? null,
  };
}

/** PATCH /api/super-admin/trips/[tripId] → updates assigned students/teachers within allocated bus capacity. */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ tripId: string }> }) {
  const actor = await requireSuperAdmin(req);
  if (!actor) return NextResponse.json({ success: false, error: "Super admin only." }, { status: 403 });

  const { tripId } = await params;
  if (!isSafeId(tripId)) {
    return NextResponse.json({ success: false, error: "Invalid trip identifier." }, { status: 400 });
  }

  const parsed = InterCampusTripRidersSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: parsed.error.issues[0]?.message || "Invalid rider selection." },
      { status: 400 }
    );
  }

  try {
    const res = await updateInterCampusTripRiders(tripId, parsed.data, actor);
    const data = await loadInterCampusTripsContext();
    return NextResponse.json({
      success: true,
      addedCount: res.addedCount,
      removedCount: res.removedCount,
      emailsQueued: res.emailsQueued,
      ...data,
    });
  } catch (e) {
    const msg = e instanceof InterCampusTripError ? e.message : "Could not update riders.";
    const status = e instanceof InterCampusTripError ? e.status : 500;
    return NextResponse.json({ success: false, error: msg }, { status });
  }
}

/** DELETE /api/super-admin/trips/[tripId] → cancels an unstarted inter-campus trip and notifies riders/crew. */
export async function DELETE(req: NextRequest, { params }: { params: Promise<{ tripId: string }> }) {
  const actor = await requireSuperAdmin(req);
  if (!actor) return NextResponse.json({ success: false, error: "Super admin only." }, { status: 403 });

  const { tripId } = await params;
  if (!isSafeId(tripId)) {
    return NextResponse.json({ success: false, error: "Invalid trip identifier." }, { status: 400 });
  }

  const parsed = InterCampusTripCancelSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: "Invalid cancellation reason." }, { status: 400 });
  }

  try {
    const res = await cancelInterCampusTrip(tripId, parsed.data.reason, actor, parsed.data.applyToPairedLeg);
    const data = await loadInterCampusTripsContext();
    return NextResponse.json({
      success: true,
      released: res.released,
      restored: res.restored,
      emailsQueued: res.emailsQueued,
      ...data,
    });
  } catch (e) {
    const msg = e instanceof InterCampusTripError ? e.message : "Could not cancel trip.";
    const status = e instanceof InterCampusTripError ? e.status : 500;
    return NextResponse.json({ success: false, error: msg }, { status });
  }
}
