import type { Metadata } from "next";
import { Bug } from "lucide-react";
import { Card, EmptyState, PageHeader } from "@/components/ui";

export const metadata: Metadata = { title: "Developer | CampusFleet" };

export default function DeveloperHome() {
  return (
    <div className="space-y-4">
      <PageHeader title="Errors" description="Every error any role hits, with the request that caused it." />
      <Card>
        <EmptyState icon={<Bug className="w-5 h-5" />} title="Error recording is not switched on yet">
          The error inbox is the next step of this portal. Errors are in the Vercel logs until then.
        </EmptyState>
      </Card>
    </div>
  );
}
