import type { Metadata } from "next";
import { SettingsView } from "@/components/common/SettingsView";

export const metadata: Metadata = { title: "Settings | CampusFleet" };

/** Profile and app settings inside this portal (one role, one portal). */
export default function SettingsPage() {
  return <SettingsView />;
}
