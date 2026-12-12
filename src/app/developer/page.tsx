import type { Metadata } from "next";
import { listErrorGroups } from "@/lib/errors/inbox";
import { ErrorInboxView } from "@/components/developer/ErrorInboxView";

export const metadata: Metadata = { title: "Errors | Developer | CampusFleet" };
export const dynamic = "force-dynamic";

/** Developer error inbox (layout checks the role). ?fp= opens one error (link from the DEV_ERROR alert). */
export default async function DeveloperHome({ searchParams }: { searchParams: { fp?: string } }) {
  const initial = await listErrorGroups({ status: "open", kind: "all", days: 7 });
  return <ErrorInboxView initial={initial} openFingerprint={searchParams.fp && /^[a-z]+-[0-9a-f]{8}$/.test(searchParams.fp) ? searchParams.fp : null} />;
}
