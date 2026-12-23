import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import { supabaseAdmin } from "@/lib/supabaseClient";

export async function GET(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) {
    return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  }

  try {
    const { data, error } = await supabaseAdmin
      .from("users")
      .select("notification_preferences")
      .eq("id", session.userId)
      .single();

    if (error) throw error;

    return NextResponse.json({ success: true, preferences: data.notification_preferences || {} });
  } catch (err: any) {
    console.error("fetch-notifications error:", err);
    return NextResponse.json({ success: false, error: "Failed to fetch notification preferences." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const session = await getSessionFromRequest(request);
  if (!session) {
    return NextResponse.json({ success: false, error: "Authentication required." }, { status: 401 });
  }

  try {
    // Only on/off switches (e.g. notifTrip, arrivalCall): the column is read by the server, so no free-form JSON.
    const raw = await request.json().catch(() => null);
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return NextResponse.json({ success: false, error: "Send your settings as on/off switches." }, { status: 400 });
    }
    const entries = Object.entries(raw as Record<string, unknown>).filter(([k, v]) => /^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(k) && typeof v === "boolean");
    if (entries.length > 30) return NextResponse.json({ success: false, error: "Too many settings." }, { status: 400 });
    // Merge: the website and the app each send only the switches they show (the app adds arrivalCall).
    const { data: current } = await supabaseAdmin.from("users").select("notification_preferences").eq("id", session.userId).single();
    const existing = current?.notification_preferences && typeof current.notification_preferences === "object" && !Array.isArray(current.notification_preferences) ? current.notification_preferences : {};
    const preferences = { ...(existing as Record<string, unknown>), ...Object.fromEntries(entries) };
    const { error } = await supabaseAdmin
      .from("users")
      .update({ notification_preferences: preferences })
      .eq("id", session.userId);

    if (error) throw error;

    return NextResponse.json({ success: true, message: "Notification preferences updated successfully." });
  } catch (err: any) {
    console.error("update-notifications error:", err);
    return NextResponse.json({ success: false, error: "Failed to update notification preferences." }, { status: 500 });
  }
}
