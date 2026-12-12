import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSessionFromRequest } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import { supabaseAdmin } from "@/lib/supabaseClient";
import { buildRecorderChannels } from "@/lib/mdvr/channels";
import { CameraSettingsSchema, DEFAULT_HEADCOUNT_TOLERANCE, normalizeCameraFunctions } from "@/lib/mdvr/camera-functions";
import { analyzeImage, FaceServiceError } from "@/lib/face/client";
import { writeAudit, actorFromSession } from "@/lib/audit/log";
import { busOutsideScope } from "@/lib/security/campus-scope";
import { canEditEngineering, canReadEngineering, engineeringWriteDenied } from "@/lib/security/engineering";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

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
  if (!session || !canReadEngineering(session.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  const busId = Number(params.busId);
  if (!Number.isInteger(busId) || busId <= 0) return NextResponse.json({ success: false, error: "Bad bus." }, { status: 400 });
  const outOfScope = await busOutsideScope(session, busId);
  if (outOfScope) return outOfScope;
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
      canEdit: await canEditEngineering(session),
    },
    { headers: { "cache-control": "no-store" } }
  );
}

/** PUT { functions, headcountTolerance } (admin, transport admin). */
export async function PUT(req: NextRequest, { params }: { params: { busId: string } }) {
  const session = await getSessionFromRequest(req);
const denied = await engineeringWriteDenied(session);
  if (!session || denied) return NextResponse.json({ success: false, error: denied || "Forbidden." }, { status: 403 });
  const busId = Number(params.busId);
  const parsed = CameraSettingsSchema.safeParse(await req.json().catch(() => null));
  if (!Number.isInteger(busId) || busId <= 0 || !parsed.success) return NextResponse.json({ success: false, error: parsed.success ? "Bad bus." : parsed.error.issues[0]?.message || "Invalid settings." }, { status: 400 });
  const outOfScope = await busOutsideScope(session, busId);
  if (outOfScope) return outOfScope;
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
  await writeAudit(actorFromSession(session), { action: "MDVR_CAMERA_FUNCTIONS", entity: "Bus", entityId: String(busId), newValue: parsed.data });
  return NextResponse.json({ success: true });
}

/** Largest test picture accepted (a 720×576 JPEG is about 60–150 KB). */
const MAX_TEST_IMAGE_BYTES = 2 * 1024 * 1024;
const TestBody = z.object({
  channel: z.string().regex(/^CH([1-9]|1[0-6])$/),
  /** Base64 JPEG of the live preview frame, taken in the browser (the recorder's own snapshot call does not answer). */
  image: z.string().min(100).max(Math.ceil((MAX_TEST_IMAGE_BYTES * 4) / 3) + 4).regex(/^[A-Za-z0-9+/]+=*$/),
});
/**
 * POST { channel, image }: "Test camera". Asks the face service what it sees in the frame from the live
 * preview. Returns the picture (not stored) plus faces found and the largest face size, so admins can judge a
 * camera before using it.
 */
export async function POST(req: NextRequest, { params }: { params: { busId: string } }) {
  const session = await getSessionFromRequest(req);
  if (!session || !canReadEngineering(session.role)) return NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });
  const busId = Number(params.busId);
  const parsed = TestBody.safeParse(await req.json().catch(() => null));
  if (!Number.isInteger(busId) || busId <= 0 || !parsed.success) return NextResponse.json({ success: false, error: "Send { channel, image }." }, { status: 400 });
  const outOfScope = await busOutsideScope(session, busId);
  if (outOfScope) return outOfScope;
  const r = await load(busId);
  if (r.error) return NextResponse.json({ success: false, error: r.error }, { status: 500 });
  if (!r.cfg?.device_id_no) return NextResponse.json({ success: false, error: "This bus has no linked recorder." }, { status: 404 });
  const jpeg = Buffer.from(parsed.data.image, "base64");
  // JPEG files start with FF D8 FF.
  if (jpeg.length > MAX_TEST_IMAGE_BYTES || jpeg[0] !== 0xff || jpeg[1] !== 0xd8 || jpeg[2] !== 0xff)
    return NextResponse.json({ success: false, error: "The picture must be a JPEG under 2 MB." }, { status: 400 });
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
  await writeAudit(actorFromSession(session), { action: "MDVR_CAMERA_TEST", entity: "Bus", entityId: String(busId), newValue: { channel: parsed.data.channel, faces: faces?.detected ?? null } });
  return NextResponse.json(
    { success: true, channel: parsed.data.channel, image: `data:image/jpeg;base64,${jpeg.toString("base64")}`, bytes: jpeg.length, faces, faceError },
    { headers: { "cache-control": "no-store, private" } }
  );
}
