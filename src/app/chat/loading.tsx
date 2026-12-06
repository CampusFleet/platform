import BusLoadingScreen from "@/components/common/BusLoadingScreen";

export default function ChatLoading() {
  return (
    <div className="flex-1 min-h-[70dvh] flex items-center justify-center">
      <BusLoadingScreen
        message="Loading chats…"
        subtitle="CampusFleet messages"
        fullScreen={false}
      />
    </div>
  );
}
