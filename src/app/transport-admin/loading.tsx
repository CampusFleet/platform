import BusLoadingScreen from "@/components/common/BusLoadingScreen";

export default function TransportAdminLoading() {
  return (
    <div className="flex-1 min-h-[70dvh] flex items-center justify-center">
      <BusLoadingScreen
        message="Loading transport admin…"
        subtitle="Fleet, routes and devices"
        fullScreen={false}
      />
    </div>
  );
}
