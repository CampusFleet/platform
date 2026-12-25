import { redirect } from "next/navigation";
/** Seat QR stickers are retired (docs/BOARDING_LAYERS.md): old links go back to the bus list. */
export default function RetiredSeatQrsPage(): never {
  redirect("/transport-admin/buses");
}
