import { redirect } from "next/navigation";
import { getSession } from "@/lib/jwt";
import { getPlanOptions, hasTransportAccess } from "@/lib/fares/student-plan";
import { Card, EmptyState } from "@/components/ui";
import PortalPlanView from "@/components/portal/PortalPlanView";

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
  return (
    <PortalPlanView
      plan={{
        ready: p.ready,
        passActive: p.passActive,
        passEnabled: p.passEnabled,
        perTripEnabled: p.perTripEnabled,
        billingMode: p.billingMode,
        fee: p.fee,
        farePaise: p.farePaise,
        stopName: p.stopName,
        zoneName: p.zoneName,
        hasAccess: hasTransportAccess(p),
      }}
    />
  );
}
