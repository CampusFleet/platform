import { AccountsServerPage } from "@/components/admin/AccountsServerPage";
export const dynamic = "force-dynamic";
export const revalidate = 0;
/** Accounts and roles for administrators. */
export default function AdminUsersPage() {
  return <AccountsServerPage portal="admin" />;
}
