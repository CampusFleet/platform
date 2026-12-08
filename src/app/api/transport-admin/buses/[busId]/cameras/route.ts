import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { buildRecorderChannels } from "@/lib/mdvr/channels";
import { CameraSettingsSchema, DEFAULT_HEADCOUNT_TOLERANCE, normalizeCameraFunctions } from "@/lib/mdvr/camera-functions";
import { captureSnapshot, isCmsv6Configured, isCmsv6Error } from "@/lib/mdvr/cmsv6";
import { analyzeImage, FaceServiceError } from "@/lib/face/client";

export const dynamic = "force-dynamic";
export const maxDuration = 45;

const db = supabaseAdmin as any; // columns from migrations 20261201 + 20261207
const EDITORS = ["admin", "transport_admin"];

async function load(busId: number) {
  const { data, error } = await db.from("mdvr_device_config").select("*").eq("bus_id", busId).maybeSingle();
  if (error) return { error: error.code === "42703" ? "Apply migration 20261207_camera_functions.sql first." : "Could not load the recorder." };
  return { cfg: data };
}

/** GET: the bus's recorder cameras (names, health) and what each is used for. */
export async function GET(req: NextRequest, { params }: { params: { busId: string } }) {
  const session = await getSessionFromRequest(req);
  if (!session || !isManageRole(session.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  const busId = Number(params.busId);
  if (!Number.isInteger(busId) || busId <= 0) return NextResponse.json({ success: false, error: "Bad bus." }, { status: 400 });
  const r = await load(busId);
  if (r.error) return NextResponse.json({ success: false, error: r.error }, { status: 500 });
  if (!r.cfg?.device_id_no) return NextResponse.json({ success: true, linked: false });
  const channels = buildRecorderChannels(r.cfg.channel_names, r.cfg.channel_health, r.cfg.channel_health_at ?? null, r.cfg.online ?? null);
  return NextResponse.json(
    {
      success: true,
      linked: true,
      deviceId: r.cfg.device_id_no,
      online: r.cfg.online ?? null,
      channels,
      functions: normalizeCameraFunctions(r.cfg.camera_functions, channels.length),
      headcountTolerance: Number.isInteger(r.cfg.headcount_tolerance) ? r.cfg.headcount_tolerance : DEFAULT_HEADCOUNT_TOLERANCE,
      canEdit: EDITORS.includes(session.role),
    },
    { headers: { "cache-control": "no-store" } }
  );
}

/** PUT { functions, headcountTolerance } (admin, transport admin). */
export async function PUT(req: NextRequest, { params }: { params: { busId: string } }) {
  const session = await getSessionFromRequest(req);
  if (!session || !EDITORS.includes(session.role)) return NextResponse.json({ success: false, error: "Only transport admins can change camera functions." }, { status: 403 });
  const busId = Number(params.busId);
  const parsed = CameraSettingsSchema.safeParse(await req.json().catch(() => null));
  if (!Number.isInteger(busId) || busId <= 0 || !parsed.success) return NextResponse.json({ success: false, error: parsed.success ? "Bad bus." : parsed.error.issues[0]?.message || "Invalid settings." }, { status: 400 });
  const r = await load(busId);
  if (r.error) return NextResponse.json({ success: false, error: r.error }, { status: 500 });
  if (!r.cfg?.device_id_no) return NextResponse.json({ success: false, error: "This bus has no linked recorder." }, { status: 404 });
  const count = Array.isArray(r.cfg.channel_names) ? r.cfg.channel_names.length : 0;
  const unknown = Object.keys(parsed.data.functions).filter((k) => Number(k.slice(2)) > count);
  if (count > 0 && unknown.length) return NextResponse.json({ success: false, error: `This recorder has no ${unknown.join(", ")}.` }, { status: 400 });
  const { error } = await db
    .from("mdvr_device_config")
    .update({ camera_functions: parsed.data.functions, headcount_tolerance: parsed.data.headcountTolerance, updated_at: new Date().toISOString() })
    .eq("bus_id", busId);
  if (error) return NextResponse.json({ success: false, error: "Could not save." }, { status: 500 });
  await supabaseAdmin.from("audit_logs").insert({ user_id: session.userId, user_role: session.role, action: "MDVR_CAMERA_FUNCTIONS", entity: "Bus", entity_id: String(busId), new_value: parsed.data });
  return NextResponse.json({ success: true });
}

const TestBody = z.object({ channel: z.string().regex(/^CH([1-9]|1[0-6])$/) });

/**
 * POST { channel }: "Test camera". Takes one snapshot and asks the face service what it sees. Returns the
 * picture (not stored) plus faces found and the largest face size, so admins can judge a camera before using it.
 */
export async function POST(req: NextRequest, { params }: { params: { busId: string } }) {
  const session = await getSessionFromRequest(req);
  if (!session || !isManageRole(session.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  const busId = Number(params.busId);
  const parsed = TestBody.safeParse(await req.json().catch(() => null));
  if (!Number.isInteger(busId) || busId <= 0 || !parsed.success) return NextResponse.json({ success: false, error: "Send { channel: \"CH1\" }." }, { status: 400 });
  if (!isCmsv6Configured()) return NextResponse.json({ success: false, error: "Lagaam is not configured." }, { status: 503 });
  const r = await load(busId);
  if (r.error) return NextResponse.json({ success: false, error: r.error }, { status: 500 });
  if (!r.cfg?.device_id_no) return NextResponse.json({ success: false, error: "This bus has no linked recorder." }, { status: 404 });
  const index = Number(parsed.data.channel.slice(2)) - 1;
  let jpeg: Buffer;
  try {
    jpeg = await captureSnapshot(String(r.cfg.device_id_no), index);
  } catch (e) {
    return NextResponse.json({ success: false, error: isCmsv6Error(e) ? e.message : "Could not reach Lagaam." }, { status: 502 });
  }
  let faces: { detected: number; largestFacePx: number | null; quality: number | null; usable: boolean; reasons: string[]; people: number | null } | null = null;
  let faceError: string | null = null;
  try {
    const a = await analyzeImage(jpeg, { people: true, faces: true, pad: false, requestId: `camtest-${busId}-${parsed.data.channel}` });
    const best = a.faces[0];
    faces = {
      detected: a.faces_detected,
      largestFacePx: best?.quality.face_px ?? null,
      quality: best?.quality.score ?? null,
      usable: a.faces.some((f) => f.quality.passed),
      reasons: best?.quality.reasons ?? [],
      people: a.people?.count ?? null,
    };
  } catch (e) {
    faceError = e instanceof FaceServiceError ? e.message : "Face service did not answer.";
  }
  await supabaseAdmin.from("audit_logs").insert({ user_id: session.userId, user_role: session.role, action: "MDVR_CAMERA_TEST", entity: "Bus", entity_id: String(busId), new_value: { channel: parsed.data.channel, faces: faces?.detected ?? null } });
  return NextResponse.json(
    { success: true, channel: parsed.data.channel, image: `data:image/jpeg;base64,${jpeg.toString("base64")}`, bytes: jpeg.length, faces, faceError },
    { headers: { "cache-control": "no-store, private" } }
  );
}
