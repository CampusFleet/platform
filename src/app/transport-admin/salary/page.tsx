import { getStaffServerData } from "@/lib/transport-admin-data";
import StaffSalaryManagementView from "@/components/transport-admin/StaffSalaryManagementView";
import { Metadata } from "next";

export const metadata: Metadata = {
  title: "Staff pay | CampusFleet",
};

export const dynamic = "force-dynamic";

export default async function StaffSalaryPage() {
  await getStaffServerData("/transport-admin/salary");

  return <StaffSalaryManagementView />;
}
