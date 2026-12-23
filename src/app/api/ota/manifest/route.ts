import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { chooseUpdate, loadIndex, multipart, signatureHeader } from "@/lib/ota/manifest";

export const dynamic = "force-dynamic";

const APPS = new Set(["student", "staff"]);
const PLATFORMS = new Set(["android", "ios"]);

/**
 * GET /api/ota/manifest?app=student|staff: Expo Updates protocol v1 manifest endpoint for the phone apps.
 * Headers from the app: expo-protocol-version 1, expo-platform, expo-runtime-version (the native fingerprint).
 * Answers with the newest enabled update for that app + runtime (multipart), a rollBackToEmbedded directive when
 * that runtime's updates were all disabled, or 204 when there is nothing new. Public: the update files are the
 * same JavaScript that ships in the APK; code signing (when configured) proves they come from our CI.
 */
export async function GET(req: NextRequest) {
  const app = req.nextUrl.searchParams.get("app") || "";
  const platform = req.headers.get("expo-platform") || req.nextUrl.searchParams.get("platform") || "";
  const runtimeVersion = req.headers.get("expo-runtime-version") || req.nextUrl.searchParams.get("runtime-version") || "";
  if (req.headers.get("expo-protocol-version") && req.headers.get("expo-protocol-version") !== "1") {
    return NextResponse.json({ error: "Unsupported protocol version." }, { status: 406 });
  }
  if (!APPS.has(app) || !PLATFORMS.has(platform) || !runtimeVersion || runtimeVersion.length > 200) {
    return NextResponse.json({ error: "Missing or invalid app, platform or runtime version." }, { status: 400 });
  }

  const common = {
    "expo-protocol-version": "1",
    "expo-sfv-version": "0",
    "cache-control": "private, max-age=0",
  };
  const choice = chooseUpdate(await loadIndex(), app, platform, runtimeVersion);
  const wantsSig = Boolean(req.headers.get("expo-expect-signature"));
  const boundary = `cf-ota-${crypto.randomBytes(8).toString("hex")}`;

  if (choice.kind === "update") {
    const sig = wantsSig && choice.update.signature ? signatureHeader(choice.update.signature) : null;
    if (wantsSig && !sig) {
      // The app requires signed updates and this one is not signed: send nothing rather than a refused update.
      return new NextResponse(null, { status: 204, headers: common });
    }
    return new NextResponse(multipart("manifest", choice.update.manifest, sig, boundary), {
      status: 200,
      headers: { ...common, "content-type": `multipart/mixed; boundary=${boundary}` },
    });
  }
  if (choice.kind === "rollback" && !wantsSig) {
    // Signed apps need a signed directive; until rollback signing is added they keep their last update.
    const directive = JSON.stringify({ type: "rollBackToEmbedded", parameters: { commitTime: choice.at } });
    return new NextResponse(multipart("directive", directive, null, boundary), {
      status: 200,
      headers: { ...common, "content-type": `multipart/mixed; boundary=${boundary}` },
    });
  }
  return new NextResponse(null, { status: 204, headers: common });
}
