import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { setFuelBudget } from "@/lib/fuel/bills-server";
import { FuelBudgetInput } from "@/lib/fuel/schemas";
export const dynamic = "force-dynamic";
/** PUT /api/transport-admin/fuel/budget { campusId?, budgetRupees | null } → monthly fuel budget of the campus. Transport admin, own campus. Audited FUEL_BUDGET_SET. */
export async function PUT(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  if (!session) return NextResponse.json({ success: false, error: "Sign in again." }, { status: 401 });
  const p = FuelBudgetInput.safeParse(await req.json().catch(() => null));
  if (!p.success) return NextResponse.json({ success: false, error: p.error.issues[0]?.message || "Enter the budget in rupees." }, { status: 400 });
  const r = await setFuelBudget(session, p.data);
  if (!r.ok) return NextResponse.json({ success: false, error: r.error }, { status: r.status });
  return NextResponse.json({ success: true, ...r.data });
}
