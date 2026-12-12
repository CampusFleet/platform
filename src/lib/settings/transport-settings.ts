import { supabaseAdmin } from "@/lib/supabaseClient";

/**
 * Transit settings row for a campus (server-only). A campus row (transport_settings.campus_id, migration
 * 20261217) overrides the default row (campus_id NULL). Before the migration there is one row and no
 * campus_id column, so that row is returned.
 */
export async function readTransportSettings<T = Record<string, any>>(columns = "*", campusId?: string | null): Promise<T | null> {
  const db = supabaseAdmin as any;
  if (campusId) {
    const { data, error } = await db.from("transport_settings").select(columns).eq("campus_id", campusId).maybeSingle();
    if (!error && data) return data as T;
    if (error && error.code !== "42703") console.warn("[settings] campus row read failed:", error.code || error.message);
  }
  const { data, error } = await db.from("transport_settings").select(columns).is("campus_id", null).limit(1).maybeSingle();
  if (!error) return (data as T) ?? null;
  if (error.code === "42703") {
    const legacy = await db.from("transport_settings").select(columns).limit(1).maybeSingle();
    return (legacy.data as T) ?? null;
  }
  console.warn("[settings] read failed:", error.code || error.message);
  return null;
}
