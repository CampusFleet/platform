import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { recordError } from "@/lib/errors/record";
import { redis } from "@/lib/redis";

export const dynamic = "force-dynamic";

/**
 * POST /api/client-errors { message, stack?, path?, digest?, where?, status?, request? }
 * Browser errors (error.tsx, MapBoundary, uncaught errors, failed API calls; src/lib/client/report-error.ts)
 * go to the developer error inbox (src/lib/errors/record.ts, secrets removed) and the Vercel log.
 * Public (also before sign-in, e.g. the login page): at most 20 KB, 30 reports per minute per IP.
 */
async function tooMany(req: NextRequest): Promise<boolean> {
  if (!redis) return false;
  const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "unknown";
  try {
    const key = `err:client-rl:${ip}:${Math.floor(Date.now() / 60_000)}`;
    const n = await redis.incr(key);
    if (n === 1) await redis.expire(key, 120);
    return n > 30;
  } catch {
    return false;
  }
}

export async function POST(req: NextRequest) {
  if (await tooMany(req)) return NextResponse.json({ ok: false }, { status: 429 });
  const session = await getSessionFromRequest(req).catch(() => null);
  const raw = await req.text().catch(() => "");
  if (raw.length > 20_000) return NextResponse.json({ ok: false }, { status: 413 });
  let body: any = {};
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
  const clip = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n) : undefined);
  const entry = {
    message: clip(body.message, 500) || "Browser error",
    path: clip(body.path, 300),
    where: clip(body.where, 100),
    digest: clip(body.digest, 100),
  };
  console.warn("[client-error]", JSON.stringify({ ...entry, role: session?.role ?? null }));
  recordError({
    kind: "client",
    message: entry.message,
    stack: clip(body.stack, 6000) ?? null,
    method: clip(body.request?.method, 10) ?? null,
    path: entry.path ?? null,
    query: clip(body.query, 1000) ?? null,
    status: typeof body.status === "number" ? body.status : null,
    requestId: clip(body.request?.requestId, 80) ?? null,
    userId: session?.userId ?? null,
    role: session?.role ?? null,
    userAgent: req.headers.get("user-agent"),
    extra: { where: entry.where, digest: entry.digest, api: clip(body.request?.url, 300) },
  });
  return NextResponse.json({ ok: true });
}
