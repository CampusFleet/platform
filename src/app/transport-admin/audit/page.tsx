import { Metadata } from "next";
import { AuditLogView } from "@/components/audit/AuditLogView";

export const metadata: Metadata = {
  title: "Audit log | Transport Admin",
  description: "Who changed what, by name and role.",
};

export default function TransportAdminAuditPage() {
  return <AuditLogView />;
}
