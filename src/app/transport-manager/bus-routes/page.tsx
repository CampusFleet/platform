import { redirect } from "next/navigation";
/** The bus → route board moved to the transport admin desk. */
export default function Page() {
  redirect("/transport-admin/bus-routes");
}
