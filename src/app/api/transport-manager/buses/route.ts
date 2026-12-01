import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import { getBusDirectory } from "@/lib/manager/bus-monitor";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (!isManageRole(session.role)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const data = await getBusDirectory();
  return NextResponse.json({ success: true, ...data }, { headers: { "cache-control": "no-store" } });
}

