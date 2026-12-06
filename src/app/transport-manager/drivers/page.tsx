import { redirect } from "next/navigation";


// Session/DB access: render per request.
export const dynamic = "force-dynamic";
/** Crew is now a standing assignment per bus; one-off changes are on the dispatch board (/trips). */
export default function DriversPage() {
  redirect("/transport-manager/crew");
}
