import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/jwt";
import { isManageRole } from "@/lib/security/actor";
import { getBusMonitorDetail } from "@/lib/manager/bus-monitor";
import BusCommandCenterView, {
  type MonitorTab,
} from "@/components/transport-manager/bus-monitor/BusCommandCenterView";
import { scopedBusDetail } from "@/lib/security/campus-views";

export const metadata: Metadata = {
  title: "Bus detail | Transport Manager",
};
export const dynamic = "force-dynamic";

const VALID_TABS = new Set<MonitorTab>(["overview", "live", "recordings", "alerts", "roster"]);

export default async function TransportManagerBusDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ busId: string }>;
  searchParams: Promise<{ tab?: string; date?: string; at?: string }>;
}) {
  const { busId: rawBusId } = await params;
  const session = await getSession();
  if (!session || !isManageRole(session.role)) {
    redirect(`/login?redirect=/transport-manager/buses/${encodeURIComponent(rawBusId)}`);
  }

  const busId = Number(rawBusId);
  if (!Number.isInteger(busId) || busId <= 0) {
    notFound();
  }

  const detail = await scopedBusDetail(session, busId);
  if (!detail) {
    notFound();
  }

  const sp = await searchParams;
  const initialTab: MonitorTab = sp?.tab && VALID_TABS.has(sp.tab as MonitorTab) ? (sp.tab as MonitorTab) : "overview";
  const initialRecordingDate = sp?.date && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) ? sp.date : undefined;
  const initialRecordingAt = sp?.at && /^\d{2}:\d{2}$/.test(sp.at) ? sp.at : undefined;

  return (
    <BusCommandCenterView
      initialDetail={detail}
      initialTab={initialTab}
      initialRecordingDate={initialRecordingDate}
      initialRecordingAt={initialRecordingAt}
    />
  );
}

