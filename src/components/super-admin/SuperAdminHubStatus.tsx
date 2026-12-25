import React from "react";
import { Alert, LinkButton, Stat } from "@/components/ui";
import type { SuperAdminHubStatus as Status } from "@/lib/super-admin/hub-status";
/** "A", "A and B", "A, B and C". */
function listNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
function figure(value: number | null) {
  return value === null ? <span className="text-base font-medium text-muted-foreground">Not loaded</span> : value;
}
/** Status strip above the super admin hub modules: campus count, upcoming trips, campuses without an administrator. */
export function SuperAdminHubStatus({ status }: { status: Status }) {
  const gaps = status.campusesWithoutAdmin ?? [];
  return (
    <div className="space-y-4">
      {gaps.length > 0 && (
        <Alert
          tone="warning"
          title={gaps.length === 1 ? "1 campus has no administrator" : `${gaps.length} campuses have no administrator`}
          action={
            <LinkButton href="/super-admin/accounts" variant="secondary">
              Assign
            </LinkButton>
          }
        >
          Nobody can manage accounts or campus details at {listNames(gaps.map((g) => g.name))}
        </Alert>
      )}
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-4">
        <Stat label="Campuses" value={figure(status.campusCount)} />
        <Stat label="Upcoming inter-campus trips" value={figure(status.upcomingTrips)} />
      </div>
      {status.campusesWithoutAdmin === null && (
        <p className="text-sm text-muted-foreground">Administrator coverage could not be checked. Open Accounts to see it.</p>
      )}
    </div>
  );
}
