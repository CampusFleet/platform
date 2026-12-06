import { Skeleton } from "@/components/ui";

/** Shaped like the driver console: trip card, three numbers, the main button, the stop list. */
export default function DriverLoading() {
  return (
    <div className="max-w-3xl w-full mx-auto p-4 space-y-4" aria-busy="true" role="status">
      <span className="sr-only">Loading your trip</span>
      <div className="rounded-2xl bg-card border border-border p-4 space-y-4">
        <div className="flex items-center gap-3">
          <Skeleton className="w-14 h-14 rounded-2xl" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-5 w-2/3" />
            <Skeleton className="h-4 w-1/2" />
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
        </div>
        <Skeleton className="h-14 rounded-2xl" />
      </div>
      <div className="rounded-2xl bg-card border border-border p-4 space-y-2">
        <Skeleton className="h-5 w-24" />
        <Skeleton className="h-11" />
        <Skeleton className="h-11" />
        <Skeleton className="h-11" />
      </div>
    </div>
  );
}
