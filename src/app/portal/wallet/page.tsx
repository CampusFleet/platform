import { redirect } from "next/navigation";
import { getSession } from "@/lib/jwt";
import { Card, EmptyState } from "@/components/ui";
import PortalWalletView from "@/components/portal/PortalWalletView";

export const dynamic = "force-dynamic";

/** Student wallet (fares plan F3): wallet balance, add money (Razorpay), money kept for rides, history. */
export default async function WalletPage() {
  const session = await getSession();
  if (!session) redirect("/login?redirect=/portal/wallet");
  if (session.role !== "student") {
    return (
      <Card className="max-w-md mx-auto mt-6">
        <EmptyState title="The wallet is for students">Open your own portal from the menu.</EmptyState>
      </Card>
    );
  }
  return <PortalWalletView />;
}
