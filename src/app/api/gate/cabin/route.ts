import { NextRequest, NextResponse } from "next/server";
import { waitUntil } from "@vercel/functions";
import { z } from "zod";
import { authenticateDevice, hasDeviceSignature, touchDevice } from "@/lib/gate/device-auth";
import { ingestCaptures, resolvePhoneDevice, MAX_BATCH } from "@/lib/gate/ingest";
import { processPending } from "@/lib/gate/processor";
import { getSessionFromRequest } from "@/lib/jwt";
import { faceIdNotOnBusBody, isBoardingMethodOn, isFaceIdOnForBus, methodDisabledBody } from "@/lib/attendance/server-policy";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_BODY_BYTES = 4 * 1024 * 1024;
const CREW_ROLES = ["driver", "conductor"];

const CabinPayload = z.object({
  busId: z.coerce.number().int().positive().optional(),
  deviceMac: z.string().max(40).optional(),
  tripId: z.string().max(128).optional(),
  captures: z
    .array(
      z.object({
        idempotencyKey: z.string().min(8).max(80),
        door: z.literal("CABIN").optional(),
        capturedAt: z.string(),
        latitude: z.number().nullable().optional(),
        longitude: z.number().nullable().optional(),
        gpsAccuracyM: z.number().nullable().optional(),
        trackId: z.string().nullable().optional(),
        motionHint: z.enum(["ENTERING", "EXITING", "PRESENCE"]).nullable().optional(),
        speedKmh: z.number().nullable().optional(),
        image: z.string().min(1),
      })
    )
    .min(1)
    .max(MAX_BATCH),
});

/**
 * POST /api/gate/cabin — single-camera (existing cabin CCTV / MDVR / phone) ingest endpoint.
 * Authenticates via:
 *   1. Per-device HMAC (`X-CF-Device` + `X-CF-Signature`), OR
 *   2. Signed-in bus crew session (phone fallback; bus comes from their trip today).
 * The shared x-device-key path was removed: one key could post faces as any bus. MDVR snapshots are
 * fetched by our own server (lib/mdvr) and ingested directly, so they need no public endpoint.
 * Captures default to `door: "CABIN"` when omitted so single-camera callers need not guess IN/OUT.
 */
export async function POST(req: NextRequest) {
  const raw = Buffer.from(await req.arrayBuffer());
  if (raw.length > MAX_BODY_BYTES) return NextResponse.json({ error: "Batch too large." }, { status: 413 });

  let parsedBody: z.infer<typeof CabinPayload>;
  try {
    const json = JSON.parse(raw.toString("utf8"));
    const check = CabinPayload.safeParse(json);
    if (!check.success) {
      return NextResponse.json({ error: "Invalid cabin capture payload.", issues: check.error.issues }, { status: 400 });
    }
    parsedBody = check.data;
  } catch {
    return NextResponse.json({ error: "Invalid JSON." }, { status: 400 });
  }

  let device;
  let tripId: string | null = parsedBody.tripId ?? null;

  if (hasDeviceSignature(req.headers)) {
    const auth = await authenticateDevice(req.headers, "POST", new URL(req.url).pathname, raw);
    if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: auth.status });
    device = auth.device;
  } else {
      const session = await getSessionFromRequest(req);
      if (!session) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
      if (!CREW_ROLES.includes(session.role)) {
        return NextResponse.json({ error: "Only bus crew or paired devices can submit cabin captures." }, { status: 403 });
      }
      const phone = await resolvePhoneDevice(session.userId, tripId ?? req.nextUrl.searchParams.get("tripId"));
      if ("error" in phone) return NextResponse.json({ error: phone.error }, { status: 409 });
      device = phone.device;
      tripId = phone.tripId;
  }

  const normalizedCaptures = parsedBody.captures.map((c) => ({
    ...c,
    door: c.door ?? "CABIN",
  }));

  // Face ID setting of the bus's campus (checked once the bus is known).
  if (!(await isBoardingMethodOn("faceId", { busId: device.bus_id }))) {
    return NextResponse.json(methodDisabledBody("faceId"), { status: 403 });
  }
  // Face ID pilot: only the buses picked in the settings (empty list = every bus).
  if (!(await isFaceIdOnForBus(device.bus_id))) {
    return NextResponse.json(faceIdNotOnBusBody(), { status: 403 });
  }
  const result = await ingestCaptures(device, normalizedCaptures, tripId);
  waitUntil(touchDevice(device.id, { last_ip: req.headers.get("x-forwarded-for")?.split(",")[0] || null }));
  if (result.accepted.some((a) => !a.duplicate)) {
    waitUntil(processPending({ busId: device.bus_id ?? undefined, limit: MAX_BATCH + 5 }).catch((e) => console.error("[gate] cabin process", e)));
  }
  return NextResponse.json(result, { headers: { "cache-control": "no-store" } });
}

