import { redirect } from "next/navigation";
import { getSession } from "@/lib/jwt";
import { RolePortalShell } from "@/components/common/RolePortalShell";

export const dynamic = "force-dynamic";

/** Transport engineer portal. Only transport engineers and the owner. */
export default async function EngineerLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  if (!session) redirect("/login?redirect=/engineer");
  if (session.role !== "transport_engineer" && session.role !== "owner") redirect("/");
  return (
    <RolePortalShell role="transport_engineer" title="Transport engineer" subtitle="Hardware and technical setup">
      {children}
    </RolePortalShell>
  );
}
