import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { currentRoleOf } from "@/lib/admin/user-directory";
import {
  createInterCampusTrips,
  InterCampusTripCreateSchema,
  InterCampusTripError,
  InterCampusTripPreviewSchema,
  loadInterCampusTripsContext,
  previewInterCampusTripAllocation,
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

/**
 * GET /api/super-admin/trips
 * Lists occasional inter-campus trips + campuses/students/teachers, or previews auto-allocation (`?preview=1`).
 */
export async function GET(req: NextRequest) {
  const actor = await requireSuperAdmin(req);
  if (!actor) return NextResponse.json({ success: false, error: "Super admin only." }, { status: 403 });

  try {
    const { searchParams } = new URL(req.url);
    if (searchParams.get("preview") === "1") {
      const parsed = InterCampusTripPreviewSchema.safeParse({
        tripDate: searchParams.get("tripDate") || "",
        departureTime: searchParams.get("departureTime") || "",
        originCampusId: searchParams.get("originCampusId") || "",
        destinationCampusId: searchParams.get("destinationCampusId") || "",
        riderCount: searchParams.get("riderCount") || 1,
        addReturnTrip: searchParams.get("addReturnTrip") === "true",
        returnDepartureTime: searchParams.get("returnDepartureTime") || undefined,
      });
      if (!parsed.success) {
        return NextResponse.json(
          { success: false, error: parsed.error.issues[0]?.message || "Invalid preview inputs." },
          { status: 400 }
        );
      }
      const preview = await previewInterCampusTripAllocation(parsed.data);
      return NextResponse.json({ success: true, preview }, { headers: { "cache-control": "no-store" } });
    }

    const data = await loadInterCampusTripsContext();
    return NextResponse.json({ success: true, ...data }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    const msg = e instanceof InterCampusTripError ? e.message : "Could not load inter-campus trips.";
    const status = e instanceof InterCampusTripError ? e.status : 500;
    return NextResponse.json({ success: false, error: msg }, { status });
  }
}

/**
 * POST /api/super-admin/trips
 * Creates an occasional Campus-to-Campus trip (+ optional return leg) with app auto-allocated route, bus, and crew.
 */
export async function POST(req: NextRequest) {
  const actor = await requireSuperAdmin(req);
  if (!actor) return NextResponse.json({ success: false, error: "Super admin only." }, { status: 403 });

  const body = await req.json().catch(() => null);
  const parsed = InterCampusTripCreateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: parsed.error.issues[0]?.message || "Invalid trip details." },
      { status: 400 }
    );
  }

  try {
    const result = await createInterCampusTrips(parsed.data, actor);
    const data = await loadInterCampusTripsContext();
    return NextResponse.json({ success: true, created: result, ...data }, { status: 201 });
  } catch (e) {
    const msg = e instanceof InterCampusTripError ? e.message : "Could not schedule trip.";
    const status = e instanceof InterCampusTripError ? e.status : 500;
    return NextResponse.json({ success: false, error: msg }, { status });
  }
}
