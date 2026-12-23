import { NextResponse } from "next/server";
import { loadPublicTerms } from "@/lib/terms-server";

export const dynamic = "force-dynamic";

/** GET /api/terms (public): the version in force, the next scheduled one (if any) and all published versions. */
export async function GET() {
  try {
    const { current, upcoming, versions, contactEmail } = await loadPublicTerms();
    return NextResponse.json(
      { success: true, current, upcoming, versions, contactEmail },
      { headers: { "Cache-Control": "public, max-age=60, stale-while-revalidate=300" } }
    );
  } catch (e) {
    console.error("[terms] GET:", (e as Error).message);
    return NextResponse.json({ success: false, error: "Could not load the Terms and Conditions." }, { status: 500 });
  }
}
