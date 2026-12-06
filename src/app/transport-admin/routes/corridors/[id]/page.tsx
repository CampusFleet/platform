import CorridorDetailView from "@/components/transport-admin/routes/corridors/CorridorDetailView";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";

export default function CorridorDetailPage({ params }: { params: { id: string } }) {
  const routeId = params?.id ? decodeURIComponent(params.id) : "";

  return (
    <div className="space-y-6 pb-12 max-w-6xl mx-auto">
      <div className="flex items-center gap-3 border-b border-border pb-4 min-w-0">
        <Link
          href="/transport-admin/routes"
          aria-label="Back to corridors"
          title="Back to corridors"
          className="w-11 h-11 shrink-0 inline-flex items-center justify-center rounded-xl text-foreground hover:bg-subtle transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ArrowLeft aria-hidden className="w-5 h-5" />
        </Link>
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold text-foreground truncate">Corridor detail</h1>
          <p className="text-sm text-muted-foreground">Stops, buses and live tracking</p>
        </div>
      </div>

      <CorridorDetailView routeId={routeId} />
    </div>
  );
}
