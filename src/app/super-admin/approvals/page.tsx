import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

/** Retired approvals inbox redirects to Super Admin Inter-campus trips. */
export default function ApprovalsRedirectPage() {
  redirect("/super-admin/trips");
}
