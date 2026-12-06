import { Metadata } from "next";
import { RoleGuidePage } from "@/components/guide/RoleGuidePage";

export const metadata: Metadata = {
  title: "How it works | CampusFleet",
};

/** Conductor "How it works". Rendered inside the conductor layout (ConductorLayoutClient), also without a trip. */
export default function ConductorHelpPage() {
  return <RoleGuidePage role="conductor" />;
}
