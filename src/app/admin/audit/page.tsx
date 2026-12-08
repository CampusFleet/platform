import { Metadata } from "next";
import { AuditLogView } from "@/components/audit/AuditLogView";

export const metadata: Metadata = {
  title: "Audit log | Admin",
  description: "Who changed what, by name and role.",
};

export default function AdminAuditPage() {
  return <AuditLogView />;
}
