import { z } from "zod";
import { supabaseAdmin } from "@/lib/supabaseClient";

/** Developer error inbox reads and status changes (server-only; tables from migration 20261219). */
export interface ErrorGroup {
  fingerprint: string;
  kind: "server" | "client";
  message: string;
  path: string | null;
  firstSeen: string;
  lastSeen: string;
  count: number;
  status: "open" | "fixed" | "ignored";
  lastDeployment: string | null;
}
export interface ErrorEvent {
  id: string;
  createdAt: string;
  message: string;
  stack: string | null;
  method: string | null;
  path: string | null;
  query: string | null;
  status: number | null;
  requestId: string | null;
  region: string | null;
  deployment: string | null;
  userId: string | null;
  userName: string | null;
  role: string | null;
  campusId: string | null;
  userAgent: string | null;
  logs: string[];
  extra: Record<string, unknown> | null;
}

const db = supabaseAdmin as any;

export const inboxQuery = z.object({
  status: z.enum(["open", "fixed", "ignored", "all"]).default("open"),
  kind: z.enum(["server", "client", "all"]).default("all"),
  q: z.string().max(100).optional(),
  days: z.coerce.number().int().min(1).max(30).default(7),
});

const groupOf = (g: any): ErrorGroup => ({
  fingerprint: g.fingerprint,
  kind: g.kind,
  message: g.message,
  path: g.path,
  firstSeen: g.first_seen,
  lastSeen: g.last_seen,
  count: g.count,
  status: g.status,
  lastDeployment: g.last_deployment,
});

export async function listErrorGroups(q: z.infer<typeof inboxQuery>): Promise<{ ready: boolean; groups: ErrorGroup[]; roles: Record<string, string[]> }> {
  let query = db
    .from("error_groups")
    .select("*")
    .gte("last_seen", new Date(Date.now() - q.days * 86_400_000).toISOString())
    .order("last_seen", { ascending: false })
    .limit(200);
  if (q.status !== "all") query = query.eq("status", q.status);
  if (q.kind !== "all") query = query.eq("kind", q.kind);
  if (q.q) query = query.ilike("message", `%${q.q.replace(/[%_]/g, "")}%`);
  const { data, error } = await query;
  if (error) return { ready: false, groups: [], roles: {} };
  const groups = ((data || []) as any[]).map(groupOf);
  // Roles hit per group (last 30 days of stored events).
  const roles: Record<string, string[]> = {};
  if (groups.length) {
    const { data: ev } = await db.from("error_events").select("fingerprint, role").in("fingerprint", groups.map((g) => g.fingerprint)).limit(5000);
    for (const e of (ev || []) as { fingerprint: string; role: string | null }[]) {
      const list = (roles[e.fingerprint] ||= []);
      const r = e.role || "signed out";
      if (!list.includes(r)) list.push(r);
    }
  }
  return { ready: true, groups, roles };
}

export async function getErrorDetail(fingerprint: string): Promise<{ group: ErrorGroup; events: ErrorEvent[]; usersHit: number } | null> {
  const [{ data: g }, { data: ev }] = await Promise.all([
    db.from("error_groups").select("*").eq("fingerprint", fingerprint).maybeSingle(),
    db.from("error_events").select("*").eq("fingerprint", fingerprint).order("created_at", { ascending: false }).limit(25),
  ]);
  if (!g) return null;
  const rows = (ev || []) as any[];
  const userIds = Array.from(new Set(rows.map((r) => r.user_id).filter(Boolean)));
  const { data: users } = userIds.length ? await db.from("users").select("id, full_name, email").in("id", userIds) : { data: [] };
  const nameBy = new Map(((users || []) as any[]).map((u) => [u.id, u.full_name || u.email]));
  const { data: allUsers } = await db.from("error_events").select("user_id").eq("fingerprint", fingerprint).not("user_id", "is", null).limit(5000);
  return {
    group: groupOf(g),
    usersHit: new Set(((allUsers || []) as { user_id: string }[]).map((r) => r.user_id)).size,
    events: rows.map((r) => ({
      id: r.id,
      createdAt: r.created_at,
      message: r.message,
      stack: r.stack,
      method: r.method,
      path: r.path,
      query: r.query,
      status: r.status,
      requestId: r.request_id,
      region: r.region,
      deployment: r.deployment,
      userId: r.user_id,
      userName: r.user_id ? nameBy.get(r.user_id) ?? null : null,
      role: r.role,
      campusId: r.campus_id,
      userAgent: r.user_agent,
      logs: Array.isArray(r.logs) ? r.logs : [],
      extra: r.extra,
    })),
  };
}

export const statusInput = z.object({ fingerprint: z.string().min(3).max(80), status: z.enum(["open", "fixed", "ignored"]) });

export async function setErrorStatus(actor: { userId: string; role: string }, input: z.infer<typeof statusInput>) {
  const { data, error } = await db
    .from("error_groups")
    .update({ status: input.status, status_by: actor.userId, status_at: new Date().toISOString() })
    .eq("fingerprint", input.fingerprint)
    .select("fingerprint")
    .maybeSingle();
  if (error || !data) return false;
  await db.from("audit_logs").insert({
    user_id: actor.userId,
    user_role: actor.role,
    action: "ERROR_STATUS_SET",
    entity: "ErrorGroup",
    entity_id: input.fingerprint,
    new_value: { status: input.status },
  });
  return true;
}
