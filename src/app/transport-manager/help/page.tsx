import type { Metadata } from "next";
import { RoleGuidePage } from "@/components/guide/RoleGuidePage";

// Reads live boarding settings: never pre-render.
export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "How it works | CampusFleet" };

/** "How it works" for this portal. Renders inside the portal layout (header, nav). */
export default function HelpPage() {
  return <RoleGuidePage role="transport_manager" />;
}
