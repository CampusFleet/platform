import type { Metadata } from "next";
import { AuditLogView } from "@/components/audit/AuditLogView";

export const metadata: Metadata = { title: "Audit log | Owner | CampusFleet", description: "Who changed what, by name and role." };

export default function OwnerAuditPage() {
  return <AuditLogView />;
}
