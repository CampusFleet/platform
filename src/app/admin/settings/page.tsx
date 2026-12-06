import { SettingsView } from "@/components/common/SettingsView";
import { Metadata } from "next";


// Session/DB access: render per request.
export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Settings | CampusFleet",
};

export default function SettingsPage() {
  return <SettingsView />;
}
