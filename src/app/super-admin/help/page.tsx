import type { Metadata } from "next";
import { RoleGuidePage } from "@/components/guide/RoleGuidePage";

export const metadata: Metadata = { title: "How it works | CampusFleet" };

/** "How it works" for the Super Admin portal. Renders inside the portal layout. */
export default function HelpPage() {
  return <RoleGuidePage role="super_admin" />;
}
