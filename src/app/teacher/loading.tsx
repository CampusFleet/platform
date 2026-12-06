import BusLoadingScreen from "@/components/common/BusLoadingScreen";

export default function TeacherLoading() {
  return (
    <div className="flex-1 min-h-[70dvh] flex items-center justify-center">
      <BusLoadingScreen
        message="Loading your commute…"
        subtitle="Graphic Era Hill University"
        fullScreen={false}
      />
    </div>
  );
}
