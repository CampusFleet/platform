import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { writeAudit, actorFromSession } from "@/lib/audit/log";
import { getCampusScope, scopeAllowsAny } from "@/lib/security/campus-scope";
import { isSafeId } from "@/lib/security/safe-id";

// GET /api/merges/points?routeId=...
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const routeId = searchParams.get("routeId");

    let query = supabaseAdmin
      .from("bus_merge_points")
      .select("*")
      .order("created_at", { ascending: false });

    if (routeId) {
      query = query.eq("route_id", routeId);
    }

    const { data: points, error } = await query;
    if (error) throw error;

    // Fetch routes and stops to enrich point names
    const { data: routes } = await supabaseAdmin.from("routes").select("id, name, code");
    const { data: stops } = await supabaseAdmin.from("stops").select("id, name");

    const routeMap = new Map((routes || []).map((r) => [r.id, r]));
    const stopMap = new Map((stops || []).map((s) => [s.id, s]));

    const enriched = (points || []).map((p) => {
      const route = routeMap.get(p.route_id);
      const stop = stopMap.get(p.stop_id);
      return {
        id: p.id,
        code: p.code,
        name: p.name,
        routeId: p.route_id,
        routeName: route ? `${route.name} (${route.code || route.id})` : p.route_id,
        stopId: p.stop_id,
        stopName: stop?.name || p.stop_id,
        description: p.description,
        isActive: p.is_active,
        createdAt: p.created_at,
      };
    });

    return NextResponse.json({ success: true, points: enriched });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, message: error.message || "Failed to load merge points." },
      { status: 500 }
    );
  }
}

// POST /api/merges/points - Create a new merge point on a route
export async function POST(req: NextRequest) {
  try {
    const session = await getSessionFromRequest(req);
    if (!session) return NextResponse.json({ success: false, message: "Authentication required." }, { status: 401 });
    const body = await req.json();
    const { routeId, stopId, name, code, description } = body;
    if (!isSafeId(routeId) || !isSafeId(stopId)) {
      return NextResponse.json({ success: false, message: "Choose a route and a stop." }, { status: 400 });
    }

    if (!routeId || !stopId || !name || !code) {
      return NextResponse.json(
        { success: false, message: "Route ID, Stop ID, Merge Point Name, and Code are required." },
        { status: 400 }
      );
    }

    // Verify route exists
    const { data: route, error: routeErr } = await supabaseAdmin
      .from("routes")
      .select("id, name, campus_id, origin_campus_id, destination_campus_id")
      .eq("id", routeId)
      .single();
    // Only routes of the caller's campuses.
    const scope = await getCampusScope(session);
    if (route && !scopeAllowsAny(scope, [(route as any).campus_id, (route as any).origin_campus_id, (route as any).destination_campus_id])) {
      return NextResponse.json({ success: false, message: "Selected route does not exist." }, { status: 404 });
    }
    const { data: onRoute } = await supabaseAdmin.from("route_stops").select("stop_id").eq("route_id", routeId).eq("stop_id", stopId).limit(1).maybeSingle();
    if (!onRoute) return NextResponse.json({ success: false, message: "That stop is not on this route." }, { status: 400 });

    if (routeErr || !route) {
      return NextResponse.json(
        { success: false, message: "Selected route does not exist." },
        { status: 404 }
      );
    }

    // Create merge point
    const { data: point, error } = await supabaseAdmin
      .from("bus_merge_points")
      .insert({
        route_id: routeId,
        stop_id: stopId,
        name: name.trim(),
        code: code.trim().toUpperCase(),
        description: description ? description.trim() : null,
        is_active: true,
      })
      .select()
      .single();

    if (error) {
      if (error.code === "23505") {
        return NextResponse.json(
          { success: false, message: `Merge point code '${code}' is already in use. Please choose a unique code.` },
          { status: 400 }
        );
      }
      throw error;
    }

    // Audit log
    await writeAudit(actorFromSession(await getSessionFromRequest(req)), {
      action: "CREATE_BUS_MERGE_POINT",
      entity: "BusMergePoint",
      entityId: point.id,
      reason: `Configured merge point ${name} (${code}) on route ${route.name}`,
      newValue: point,
    });

    return NextResponse.json({ success: true, point });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, message: error.message || "Failed to create merge point." },
      { status: 500 }
    );
  }
}

// DELETE /api/merges/points?id=...
export async function DELETE(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");

    if (!id) {
      return NextResponse.json({ success: false, message: "Merge point id is required." }, { status: 400 });
    }

    const { error } = await supabaseAdmin.from("bus_merge_points").delete().eq("id", id);
    if (error) throw error;

    await writeAudit(actorFromSession(await getSessionFromRequest(req)), {
      action: "DELETE_BUS_MERGE_POINT",
      entity: "BusMergePoint",
      entityId: id,
      reason: `Removed merge point ${id}`,
    });

    return NextResponse.json({ success: true, message: "Merge point deleted." });
  } catch (error: any) {
    return NextResponse.json(
      { success: false, message: error.message || "Failed to delete merge point." },
      { status: 500 }
    );
  }
}
