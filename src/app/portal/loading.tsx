import React from "react";
import { Card, Skeleton } from "@/components/ui";

/** Shaped like CommuteHome: bus card (number, route, times, stop, main button) and the link rows. */
export default function PortalLoading() {
  return (
    <div className="w-full max-w-screen-sm mx-auto space-y-4" aria-busy="true" aria-label="Loading your bus">
      <Card className="space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-2 min-w-0 flex-1">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-10 w-32" />
            <Skeleton className="h-4 w-48 max-w-full" />
          </div>
          <Skeleton className="h-6 w-20 rounded-full" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
          <Skeleton className="col-span-2 h-16" />
        </div>
        <Skeleton className="h-14 rounded-2xl" />
      </Card>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <Skeleton className="h-14 rounded-2xl" />
        <Skeleton className="h-14 rounded-2xl" />
        <Skeleton className="h-14 rounded-2xl sm:col-span-2" />
      </div>
    </div>
  );
}
