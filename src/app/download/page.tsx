import type { Metadata } from "next";
import { DownloadAppView } from "@/components/common/DownloadAppView";
import { fetchLatestDownloads } from "@/lib/downloads";

export const revalidate = 300;

export const metadata: Metadata = {
  title: "Get the app | CampusFleet",
  description: "Download CampusFleet for Android, Windows, macOS, or Linux, or add it to your iPhone home screen.",
};

export default async function DownloadPage() {
  const catalog = await fetchLatestDownloads();
  return <DownloadAppView catalog={catalog} />;
}
