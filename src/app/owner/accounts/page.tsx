import type { Metadata } from "next";
import { AccountsServerPage } from "@/components/admin/AccountsServerPage";

export const metadata: Metadata = { title: "Accounts | Owner | CampusFleet" };
export const dynamic = "force-dynamic";
export const revalidate = 0;

/** Owner: make owners, administrators and developers (and move them to another role). */
export default function OwnerAccountsPage() {
  return <AccountsServerPage portal="owner" />;
}
