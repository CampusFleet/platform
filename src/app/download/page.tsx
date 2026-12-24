import type { Metadata } from "next";
import { DownloadAppView } from "@/components/common/DownloadAppView";
import { fetchLatestDownloads } from "@/lib/downloads";
import { getSession } from "@/lib/jwt";

// The header depends on the session cookie, so the page renders per request.
// The GitHub release lookups keep their own 5-minute cache (`next: { revalidate: 300 }` in fetchLatestDownloads).
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Get the app | CampusFleet",
  description: "Download CampusFleet for Android, Windows, macOS, or Linux, or add it to your iPhone home screen.",
};

export default async function DownloadPage() {
  const [catalog, session] = await Promise.all([fetchLatestDownloads(), getSession()]);
  return <DownloadAppView catalog={catalog} account={session ? { role: session.role } : null} />;
}
