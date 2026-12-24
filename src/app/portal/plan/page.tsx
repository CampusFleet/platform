import { redirect } from "next/navigation";
import { getSession } from "@/lib/jwt";
import { getPlanOptions, hasTransportAccess } from "@/lib/fares/student-plan";
import { getPassQuote } from "@/lib/fares/pass-from-wallet";
import { Card, EmptyState } from "@/components/ui";
import PortalPlanView from "@/components/portal/PortalPlanView";
import InterCampusInvitePrompt from "@/components/portal/InterCampusInvitePrompt";

export const dynamic = "force-dynamic";

/**
 * Choose how to pay (fares plan F4). Onboarding only collects details; here the student picks from what the
 * campus's transport admin switched on (fare_settings): the semester pass and/or pay per trip.
 * Everything is read on the server for the signed-in student. No ids are sent to the browser.
 */
export default async function PlanPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await getSession();
  if (!session) redirect("/login?redirect=/portal/plan");
  if (session.role !== "student") {
    return (
      <Card className="max-w-md mx-auto mt-6">
        <EmptyState title="Plans are for students">Open your own portal from the menu.</EmptyState>
      </Card>
    );
  }
  const params = searchParams ? await searchParams : {};
  const isPaymentReturn = Boolean(params.razorpay_payment_id);
  const p = await getPlanOptions(session.userId);
  if (!isPaymentReturn && (!p.studentId || !p.profileDone)) redirect("/portal/onboarding");
  // Wallet users can put their wallet money towards the pass (migration 20261227).
  const quote = p.studentId && p.ready && p.perTripEnabled && p.passEnabled && !p.passActive ? await getPassQuote(p.studentId) : null;
  const useWallet = quote && (p.billingMode === "PER_TRIP" || quote.fromWalletPaise > 0) ? quote : null;
  return (
    <div className="space-y-4">
      <div className="max-w-3xl mx-auto">
        <InterCampusInvitePrompt />
      </div>
      <PortalPlanView
        plan={{
          ready: p.ready,
          passActive: p.passActive,
          passEnabled: p.passEnabled,
          perTripEnabled: p.perTripEnabled,
          campusPerTripEnabled: p.campusPerTripEnabled,
          billingMode: p.billingMode,
          fee: p.fee,
          farePaise: p.farePaise,
          stopName: p.stopName,
          zoneName: p.zoneName,
          hasAccess: hasTransportAccess(p),
          wallet: useWallet
            ? {
                feeDuePaise: useWallet.feeDuePaise,
                walletBalancePaise: useWallet.walletBalancePaise,
                coveredHeldPaise: useWallet.coveredHeldPaise,
                duesPaise: useWallet.duesPaise,
                fromWalletPaise: useWallet.fromWalletPaise,
                payNowPaise: useWallet.payNowPaise,
              }
            : null,
        }}
      />
    </div>
  );
}
