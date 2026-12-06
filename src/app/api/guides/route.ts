import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/jwt";
import { supabaseAdmin } from "@/lib/supabaseClient";

export const dynamic = "force-dynamic";

const ROLES = ["student", "teacher", "driver", "conductor", "transport_manager", "transport_admin", "admin"] as const;
const db = supabaseAdmin as any; // users.guides_seen added by migration 20261206_user_guides.sql

/** GET /api/guides?role=student → { seenVersion } (0 = never). Missing column → 0 and `stored: false`. */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  const role = req.nextUrl.searchParams.get("role");
  if (!ROLES.includes(role as any)) return NextResponse.json({ success: false, error: "Bad role." }, { status: 400 });
  const { data, error } = await db.from("users").select("guides_seen").eq("id", session.userId).maybeSingle();
  if (error) return NextResponse.json({ success: true, seenVersion: 0, stored: false });
  return NextResponse.json({ success: true, seenVersion: Number(data?.guides_seen?.[role as string]) || 0, stored: true }, { headers: { "cache-control": "no-store" } });
}

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("seen"), role: z.enum(ROLES), version: z.number().int().min(1).max(1000) }),
  z.object({ action: z.literal("feedback"), role: z.enum(ROLES), taskId: z.string().max(60).regex(/^[a-z0-9-]+$/), helpful: z.boolean() }),
]);

/** POST { action: "seen", role, version } | { action: "feedback", role, taskId, helpful } (identity from the session). */
export async function POST(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ success: false, error: "Invalid request." }, { status: 400 });
  const b = parsed.data;
  if (b.action === "seen") {
    const { data } = await db.from("users").select("guides_seen").eq("id", session.userId).maybeSingle();
    const next = { ...(data?.guides_seen || {}), [b.role]: b.version };
    const { error } = await db.from("users").update({ guides_seen: next }).eq("id", session.userId);
    return NextResponse.json({ success: true, stored: !error });
  }
  await supabaseAdmin.from("audit_logs").insert({
    user_id: session.userId,
    user_role: session.role,
    action: "GUIDE_FEEDBACK",
    entity: "Guide",
    entity_id: `${b.role}:${b.taskId}`,
    new_value: { helpful: b.helpful },
  });
  return NextResponse.json({ success: true });
}
