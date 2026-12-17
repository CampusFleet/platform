import { z } from "zod";
import { db } from "@/lib/supabaseClient";
import { isSafeId } from "@/lib/security/safe-id";

/**
 * Reads the audit trail for the viewer (GET /api/audit-logs). Newest first, keyset pagination on
 * (created_at, id). Each row names the person who acted: the name/email/role stored on the row at the
 * time (migration 20261210b_audit_actor.sql), else the current users row, else "Unknown user".
 *
 * Works before that migration is applied: if the actor columns are missing, it re-reads without them.
 */

const AUDIT_ROLES = [
  "super_admin",
  "owner", // historical immutable audit rows written before role rename
  "admin",
  "transport_admin",
  "transport_manager",
  "transport_engineer",
  "developer",
  "conductor",
  "driver",
  "teacher",
  "student",
  "system",
  "unknown",
] as const;

const emptyToUndefined = (v: unknown) => (typeof v === "string" && v.trim() === "" ? undefined : v);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const CODE = /^[A-Za-z0-9_\-.]{1,64}$/;

export const AuditQuerySchema = z.object({
  q: z.preprocess(emptyToUndefined, z.string().trim().max(80).optional()),
  role: z.preprocess(emptyToUndefined, z.enum(AUDIT_ROLES).optional()),
  action: z.preprocess(emptyToUndefined, z.string().regex(CODE).optional()),
  entity: z.preprocess(emptyToUndefined, z.string().regex(CODE).optional()),
  from: z.preprocess(emptyToUndefined, z.string().regex(DAY).optional()),
  to: z.preprocess(emptyToUndefined, z.string().regex(DAY).optional()),
  cursor: z.preprocess(emptyToUndefined, z.string().max(300).optional()),
  limit: z.preprocess(emptyToUndefined, z.coerce.number().int().min(1).max(100).default(50)),
});
export type AuditQuery = z.infer<typeof AuditQuerySchema>;

export interface AuditActorView {
  name: string;
  email: string | null;
  role: string;
  userId: string | null;
}
export interface AuditLogView {
  id: string;
  actor: AuditActorView;
  action: string;
  entity: string | null;
  entityId: string | null;
  oldValue: unknown;
  newValue: unknown;
  reason: string | null;
  createdAt: string | null;
}
export type AuditListResult =
  | { ok: true; rows: AuditLogView[]; nextCursor: string | null; actorColumns: boolean }
  | { ok: false; status: number; error: string };

interface RawAuditRow {
  id: string;
  action: string | null;
  entity: string | null;
  entity_id: string | null;
  previous_value: unknown;
  new_value: unknown;
  reason: string | null;
  created_at: string | null;
  user_id: string | null;
  user_role: string | null;
  user_email: string | null;
  actor_name?: string | null;
  actor_email?: string | null;
}
interface UserRow {
  id: string;
  full_name: string | null;
  email: string | null;
  role: string | null;
}

const BASE_COLUMNS = "id, action, entity, entity_id, previous_value, new_value, reason, created_at, user_id, user_role, user_email";
const ACTOR_COLUMNS = `${BASE_COLUMNS}, actor_name, actor_email`;

// Postgres timestamp as PostgREST returns it, kept verbatim (microseconds matter for keyset paging).
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}(:?\d{2})?)?$/;

export function encodeCursor(createdAt: string, id: string): string {
  return Buffer.from(JSON.stringify({ t: createdAt, id }), "utf8").toString("base64url");
}

export function decodeCursor(cursor: string): { t: string; id: string } | null {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (typeof parsed?.t !== "string" || !TIMESTAMP.test(parsed.t) || !isSafeId(parsed.id)) return null;
    return { t: parsed.t, id: parsed.id };
  } catch {
    return null;
  }
}

/**
 * Search text safe to place inside a quoted PostgREST filter value: Latin/Devanagari letters, digits, space and @ . _ ' -
 * Everything else (commas, brackets, quotes, wildcards, backslashes) is dropped.
 */
export function cleanSearch(q: string | undefined): string | null {
  if (!q) return null;
  // Latin (with accents) and Devanagari letters, digits, space, @ . _ ' -
  const cleaned = q.replace(/[^A-Za-z0-9\u00C0-\u024F\u0900-\u097F @._'\-]/g, "").replace(/\s+/g, " ").trim();
  return cleaned.length > 0 ? cleaned.slice(0, 80) : null;
}

/** Start of a calendar day in India (IST, UTC+05:30) as an ISO instant. */
export function istDayStart(day: string, addDays = 0): string {
  const d = new Date(`${day}T00:00:00+05:30`);
  d.setUTCDate(d.getUTCDate() + addDays);
  return d.toISOString();
}

function isMissingActorColumn(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return (error.code === "42703" || error.code === "PGRST204" || error.code === "PGRST200") && /actor_(name|email)/.test(error.message || "");
}

const clean = (v: string | null | undefined): string | null => {
  const s = typeof v === "string" ? v.trim() : "";
  return s ? s : null;
};

/** Row → view. The actor reads the stored name first, then the users row. Exported for tests. */
export function mapAuditRow(row: RawAuditRow, user: UserRow | undefined): AuditLogView {
  const role = clean(row.user_role) ?? clean(user?.role) ?? "unknown";
  const name = clean(row.actor_name) ?? clean(user?.full_name) ?? (role === "system" ? "System" : "Unknown user");
  return {
    id: row.id,
    actor: {
      name,
      email: clean(row.actor_email) ?? clean(row.user_email) ?? clean(user?.email),
      role,
      userId: row.user_id ?? null,
    },
    action: row.action ?? "",
    entity: row.entity ?? null,
    entityId: row.entity_id ?? null,
    oldValue: row.previous_value ?? null,
    newValue: row.new_value ?? null,
    reason: row.reason ?? null,
    createdAt: row.created_at ?? null,
  };
}

/** Users whose current name or email matches the search, for rows written before the actor columns. */
async function usersMatching(q: string): Promise<string[]> {
  const { data, error } = await db
    .from("users")
    .select("id")
    .or(`full_name.ilike."%${q}%",email.ilike."%${q}%"`)
    .limit(100);
  if (error || !data) return [];
  return (data as { id: string }[]).map((u) => u.id).filter(isSafeId);
}

export async function listAuditLogs(query: AuditQuery): Promise<AuditListResult> {
  const limit = query.limit ?? 50;
  const cursor = query.cursor ? decodeCursor(query.cursor) : null;
  if (query.cursor && !cursor) return { ok: false, status: 400, error: "Invalid cursor." };
  const q = cleanSearch(query.q);
  const matchedUserIds = q ? await usersMatching(q) : [];

  const run = async (withActor: boolean) => {
    let req = db
      .from("audit_logs")
      .select(withActor ? ACTOR_COLUMNS : BASE_COLUMNS)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(limit + 1);
    if (query.role) req = req.eq("user_role", query.role);
    if (query.action) req = req.eq("action", query.action);
    if (query.entity) req = req.eq("entity", query.entity);
    if (query.from) req = req.gte("created_at", istDayStart(query.from));
    if (query.to) req = req.lt("created_at", istDayStart(query.to, 1));

    const groups: string[] = [];
    if (cursor) groups.push(`created_at.lt."${cursor.t}",and(created_at.eq."${cursor.t}",id.lt.${cursor.id})`);
    if (q) {
      const cols = withActor ? ["actor_name", "actor_email", "user_email"] : ["user_email"];
      const parts = cols.map((c) => `${c}.ilike."%${q}%"`);
      if (matchedUserIds.length > 0) parts.push(`user_id.in.(${matchedUserIds.join(",")})`);
      groups.push(parts.join(","));
    }
    if (groups.length === 1) req = req.or(groups[0]);
    else if (groups.length === 2) req = req.or(`and(or(${groups[0]}),or(${groups[1]}))`);
    return req;
  };

  let actorColumns = true;
  let res = await run(true);
  if (isMissingActorColumn(res.error)) {
    actorColumns = false;
    res = await run(false);
  }
  if (res.error) {
    console.error("[audit-logs] read failed:", res.error.message || res.error.code);
    return { ok: false, status: 500, error: "Could not load the audit log." };
  }

  const raw = ((res.data ?? []) as unknown as RawAuditRow[]).slice();
  const hasMore = raw.length > limit;
  const page = hasMore ? raw.slice(0, limit) : raw;

  const ids = Array.from(new Set(page.map((r) => r.user_id).filter((v): v is string => isSafeId(v))));
  const users = new Map<string, UserRow>();
  if (ids.length > 0) {
    const { data } = await db.from("users").select("id, full_name, email, role").in("id", ids);
    for (const u of (data ?? []) as UserRow[]) users.set(u.id, u);
  }

  const rows = page.map((r) => mapAuditRow(r, r.user_id ? users.get(r.user_id) : undefined));
  const last = page[page.length - 1];
  const nextCursor = hasMore && last?.created_at ? encodeCursor(last.created_at, last.id) : null;
  return { ok: true, rows, nextCursor, actorColumns };
}
