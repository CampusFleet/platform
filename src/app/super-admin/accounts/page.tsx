import type { Metadata } from "next";
import { AccountsServerPage } from "@/components/admin/AccountsServerPage";

export const metadata: Metadata = { title: "Accounts | Super Admin | CampusFleet" };
export const dynamic = "force-dynamic";
export const revalidate = 0;

/** Super Admin: make super admins, administrators and developers (and move them to another role). */
export default function SuperAdminAccountsPage() {
  return <AccountsServerPage portal="super_admin" />;
}
