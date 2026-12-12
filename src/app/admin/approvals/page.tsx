import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/jwt";
import { listPendingApprovals } from "@/lib/admin/approvals";
import { ApprovalsView } from "@/components/admin/ApprovalsView";

export const metadata: Metadata = { title: "Approvals | CampusFleet" };
export const dynamic = "force-dynamic";

/** Owner: students on special shifts between campuses, waiting for approval. */
export default async function ApprovalsPage() {
  const session = await getSession();
  if (!session) redirect("/login?redirect=/admin/approvals");
  if (session.role !== "owner") redirect("/admin");
  return <ApprovalsView initial={await listPendingApprovals()} />;
}
