import { Metadata } from "next";
export const metadata: Metadata = {
  title: "How to board - CampusFleet",
  description: "Mark yourself on your own bus: GPS check-in, the conductor's live QR or your bus pass.",
};
export default function BoardingLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
