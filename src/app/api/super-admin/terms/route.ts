import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { publishTermsInput, TERMS_MIN_NOTICE_DAYS } from "@/lib/terms";
import { cancelScheduledTerms, listTermsVersions, publishTerms, TermsError, termsContactEmail } from "@/lib/terms-server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function actor(s: { userId: string; role: string; fullName?: string | null; email?: string | null }) {
  return { userId: s.userId, role: s.role, name: s.fullName ?? null, email: s.email ?? null };
}

async function superAdmin(req: NextRequest) {
  const s = await getSessionFromRequest(req);
  return s && s.role === "super_admin" ? s : null;
}

const forbidden = () => NextResponse.json({ success: false, error: "Forbidden." }, { status: 403 });

function fail(e: unknown, fallback: string) {
  if (e instanceof TermsError) return NextResponse.json({ success: false, error: e.message, code: e.code }, { status: e.status });
  console.error("[super-admin/terms]", (e as Error).message);
  return NextResponse.json({ success: false, error: fallback }, { status: 500 });
}

/**
 * Super Admin Terms and Conditions.
 * GET → all versions (including cancelled) · POST → publish a new version and email every user ·
 * DELETE ?version= → cancel the scheduled version before it takes effect.
 */
export async function GET(req: NextRequest) {
  if (!(await superAdmin(req))) return forbidden();
  try {
    const versions = await listTermsVersions();
    return NextResponse.json(
      { success: true, versions, minNoticeDays: TERMS_MIN_NOTICE_DAYS, contactEmail: termsContactEmail() },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (e) {
    return fail(e, "Could not load the Terms and Conditions.");
  }
}

export async function POST(req: NextRequest) {
  const s = await superAdmin(req);
  if (!s) return forbidden();
  const parsed = publishTermsInput.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ success: false, error: parsed.error.issues[0]?.message || "Check the terms and try again." }, { status: 400 });
  }
  try {
    const version = await publishTerms(parsed.data, actor(s));
    return NextResponse.json({ success: true, version });
  } catch (e) {
    return fail(e, "Could not publish the new terms.");
  }
}

export async function DELETE(req: NextRequest) {
  const s = await superAdmin(req);
  if (!s) return forbidden();
  const version = req.nextUrl.searchParams.get("version") || "";
  if (!/^TERMS-[0-9A-Za-z-]{1,40}$/.test(version)) return NextResponse.json({ success: false, error: "Choose a version." }, { status: 400 });
  try {
    await cancelScheduledTerms(version, actor(s));
    return NextResponse.json({ success: true });
  } catch (e) {
    return fail(e, "Could not cancel the update.");
  }
}
