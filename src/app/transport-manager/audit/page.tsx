import { Metadata } from "next";
import { AuditLogView } from "@/components/audit/AuditLogView";

export const metadata: Metadata = {
  title: "Audit log | Transport Manager",
  description: "Who changed what, by name and role.",
};

export default function TransportManagerAuditPage() {
  return <AuditLogView />;
}
