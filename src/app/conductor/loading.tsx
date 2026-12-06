import { Skeleton } from "@/components/ui";

/** Shaped like the conductor pages: title, four numbers, then a list. */
export default function ConductorLoading() {
  return (
    <div className="space-y-5" aria-busy="true" role="status">
      <span className="sr-only">Loading your run</span>
      <div className="space-y-2">
        <Skeleton className="h-7 w-40" />
        <Skeleton className="h-4 w-64 max-w-full" />
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <Skeleton className="h-[72px]" />
        <Skeleton className="h-[72px]" />
        <Skeleton className="h-[72px]" />
        <Skeleton className="h-[72px]" />
      </div>
      <div className="space-y-2">
        <Skeleton className="h-[76px] rounded-2xl" />
        <Skeleton className="h-[76px] rounded-2xl" />
        <Skeleton className="h-[76px] rounded-2xl" />
      </div>
    </div>
  );
}
