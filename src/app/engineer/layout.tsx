import { redirect } from "next/navigation";
import { getSession } from "@/lib/jwt";
import { RolePortalShell } from "@/components/common/RolePortalShell";

export const dynamic = "force-dynamic";

/** Transport engineer portal. Transport engineers only (one role, one portal). */
export default async function EngineerLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  if (!session) redirect("/login?redirect=/engineer");
  if (session.role !== "transport_engineer") redirect("/");
  return (
    <RolePortalShell
      role="transport_engineer"
      title="Transport engineer"
      subtitle="Hardware and technical setup"
      hubHref="/engineer"
      navLinks={[
        { href: "/engineer", label: "Hub" },
        { href: "/engineer/cameras", label: "Bus cameras" },
        { href: "/engineer/data-sources", label: "Data sources" },
        { href: "/engineer/rfid", label: "RFID readers and cards" },
        { href: "/engineer/bus-displays", label: "Door displays" },
        { href: "/engineer/esp32", label: "Door cameras" },
        { href: "/engineer/transit", label: "Transit settings" },
        { href: "/engineer/help", label: "How it works" },
      ]}
    >
      {children}
    </RolePortalShell>
  );
}
