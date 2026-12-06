import { Suspense } from "react";
import CorridorsManager from "@/components/transport-admin/routes/corridors/CorridorsManager";

export default function TransportManagerRoutesPage() {
  return (
    <Suspense
      fallback={
        <div role="status" className="p-12 text-center text-sm text-muted-foreground">
          Loading map…
        </div>
      }
    >
      <CorridorsManager />
    </Suspense>
  );
}
