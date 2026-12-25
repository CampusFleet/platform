import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { allowPerUser } from "@/lib/geo/rate-limit";
import { forwardGeocode, type GeocodeItem } from "@/lib/geo/geocode";

export const dynamic = "force-dynamic";

const RATE_LIMIT_MAX = 20;

/**
 * GET /api/geo/geocode?address=... or ?q=...
 * Session required, 20/min/user. Photon → Nominatim (Google only with GEOCODE_PROVIDER=google),
 * India/region bias, Redis-cached 30 days (src/lib/geo/geocode.ts).
 * With progressive fuzzy token relaxation (Photon only) if the exact address is not found.
 */
export async function GET(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) {
    return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  }
  if (!(await allowPerUser("geo:gc:rl", session.userId, RATE_LIMIT_MAX))) {
    return NextResponse.json({ success: false, error: "Too many address searches. Wait a moment." }, { status: 429 });
  }

  try {
    const { searchParams } = new URL(req.url);
    const rawQuery = (searchParams.get("address") || searchParams.get("q") || "").trim().slice(0, 200);

    if (!rawQuery) {
      return NextResponse.json(
        { success: false, message: "Missing address or q query parameter." },
        { status: 400 }
      );
    }

    const directResults: GeocodeItem[] = await forwardGeocode(rawQuery, 5);

    // Direct matches found: return results
    if (directResults.length > 0) {
      const top = directResults[0];
      return NextResponse.json({
        success: true,
        latitude: top.latitude,
        longitude: top.longitude,
        formattedAddress: top.formattedAddress,
        mainText: top.mainText,
        secondaryText: top.secondaryText,
        results: directResults,
        provider: top.provider,
      });
    }

    // 3. FUZZY & SIMILAR LOCATION FALLBACK (Google Maps Standard)
    // If exact query returned 0 results (e.g. "Talli Bamori kham pilli kothi compo" or typos),
    // progressively relax the query by stripping colloquial noise words and searching key components.
    const cleanTokens = rawQuery
      .replace(/[^\w\s]/gi, " ")
      .split(/\s+/)
      .filter((w) => w.length > 2);

    const noiseWords = new Set(["kham", "compo", "compound", "near", "opp", "opposite", "behind", "gali", "lane", "road", "colony", "ward"]);
    const filteredTokens = cleanTokens.filter((w) => !noiseWords.has(w.toLowerCase()));

    // Generate relaxed candidate queries
    const fallbackQueries: string[] = [];
    if (filteredTokens.length >= 2) {
      fallbackQueries.push(filteredTokens.slice(0, 2).join(" ")); // e.g. "Talli Bamori"
    }
    if (filteredTokens.length >= 4) {
      fallbackQueries.push(filteredTokens.slice(2, 4).join(" ")); // e.g. "pilli kothi"
    }
    if (filteredTokens.length >= 1) {
      fallbackQueries.push(`${filteredTokens[0]} Haldwani`);
      fallbackQueries.push(`${filteredTokens[0]} Uttarakhand`);
    }

    const suggestionsMap = new Map<string, GeocodeItem>();

    for (const fbQuery of fallbackQueries) {
      if (suggestionsMap.size >= 4) break;
      const candidates = await forwardGeocode(fbQuery, 3, { photonOnly: true });
      for (const cand of candidates) {
        const key = `${cand.latitude.toFixed(3)}_${cand.longitude.toFixed(3)}`;
        if (!suggestionsMap.has(key)) {
          suggestionsMap.set(key, cand);
        }
      }
    }

    const suggestions = Array.from(suggestionsMap.values());

    if (suggestions.length > 0) {
      return NextResponse.json({
        success: false,
        isFuzzy: true,
        message: `Exact location not found for "${rawQuery}". Did you mean one of these nearby areas?`,
        suggestions,
        query: rawQuery,
      });
    }

    // If completely nothing found
    return NextResponse.json(
      {
        success: false,
        isFuzzy: false,
        message: `Could not locate "${rawQuery}". Try typing your city, sector, or nearest main road (e.g. "Mukhani Haldwani").`,
      },
      { status: 404 }
    );
  } catch (error: any) {
    console.error("[/api/geo/geocode] Error:", error?.message || error);
    return NextResponse.json(
      { success: false, message: "Failed to geocode address." },
      { status: 500 }
    );
  }
}
