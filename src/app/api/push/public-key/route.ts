import { NextResponse } from "next/server";
import { getVapidPublicKey } from "@/lib/push/send";

export const dynamic = "force-dynamic";

/** VAPID public key for `pushManager.subscribe`, or null when push is not configured. Signed-in users (middleware). */
export async function GET() {
  return NextResponse.json({ success: true, key: getVapidPublicKey() });
}
