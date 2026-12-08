import { supabaseAdmin } from "@/lib/supabaseClient";

/**
 * One way to write the audit trail. Every change made from any portal records WHO did it (the person's
 * name, email and role at that moment), WHAT (action), WHICH record (entity + entityId), WHEN (created_at,
 * set by the database) and, where cheap, the value before and after.
 *
 * Rules:
 * - The actor comes from the session (`actorFromSession`) or is `SYSTEM_ACTOR` for cron / webhooks.
 * - Values never hold secrets: keys that look like passwords, tokens, keys, OTPs or signatures are redacted.
 * - Never throws. A failed audit write is logged and the caller carries on.
 * - Rows are append-only (migration 20261210b_audit_actor.sql).
 */

export interface AuditActor {
  userId: string | null;
  role: string;
  name?: string | null;
  fullName?: string | null;
  email?: string | null;
}

export interface AuditEntry {
  action: string;
  entity?: string | null;
  entityId?: string | number | null;
  oldValue?: unknown;
  newValue?: unknown;
  reason?: string | null;
}

export const SYSTEM_ACTOR: Readonly<AuditActor> = Object.freeze({ userId: null, role: "system", name: "System (scheduled job)" });

/** A system actor with a more specific name, e.g. "Razorpay (payment webhook)". */
export function systemActor(name: string): AuditActor {
  return { userId: null, role: "system", name };
}

/** Session (or any `{ userId, role, fullName?, email? }`) → audit actor. */
export function actorFromSession(
  session: { userId?: string | null; role?: string | null; fullName?: string | null; name?: string | null; email?: string | null } | null | undefined
): AuditActor {
  if (!session) return { userId: null, role: "unknown", name: null, email: null };
  return {
    userId: session.userId || null,
    role: session.role || "unknown",
    name: session.fullName || session.name || null,
    email: session.email || null,
  };
}

// Words that mark a key as secret. "key" only counts as the last word (apiKey, device_key) so that
// metadata such as keyVersion stays readable.
const SECRET_WORDS = new Set(["password", "passwd", "pwd", "token", "secret", "otp", "signature", "authorization", "cookie", "jsession", "jsessionid", "apikey", "passcode"]);
const REDACTED = "[redacted]";
const JWT_LIKE = /^eyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]{5,}$/;

function keyWords(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

export function isSecretKey(key: string): boolean {
  const lower = key.toLowerCase();
  if (lower.includes("jsession") || lower.includes("password") || lower.includes("secret")) return true;
  const words = keyWords(key);
  if (words.length === 0) return false;
  if (words[words.length - 1] === "key") return true;
  return words.some((w) => SECRET_WORDS.has(w));
}

/** Deep copy of `value` with secret-looking keys (and JWT-looking strings) replaced by "[redacted]". */
export function redactSecrets(value: unknown, depth = 0, seen: WeakSet<object> = new WeakSet()): unknown {
  if (value === undefined) return null;
  if (value === null || typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "string") return JWT_LIKE.test(value) ? REDACTED : value.length > 4000 ? value.slice(0, 4000) + "…" : value;
  if (typeof value === "function" || typeof value === "symbol") return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value !== "object") return null;
  if (seen.has(value as object)) return "[circular]";
  if (depth >= 8) return "[too deep]";
  seen.add(value as object);
  if (Array.isArray(value)) return value.slice(0, 200).map((v) => redactSecrets(v, depth + 1, seen));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = isSecretKey(k) ? REDACTED : redactSecrets(v, depth + 1, seen);
  }
  return out;
}

async function lookupUser(userId: string): Promise<{ full_name: string | null; email: string | null } | null> {
  try {
    const { data } = await supabaseAdmin.from("users").select("full_name, email").eq("id", userId).maybeSingle();
    return (data as { full_name: string | null; email: string | null } | null) ?? null;
  } catch {
    return null;
  }
}

/** Builds the audit_logs row. Exported for tests. */
export async function buildAuditRow(actor: AuditActor | null | undefined, entry: AuditEntry): Promise<Record<string, unknown>> {
  const a = actor ?? { userId: null, role: "unknown" };
  let name = (a.name || a.fullName || "").trim() || null;
  let email = (a.email || "").trim() || null;
  if (a.userId && (!name || !email)) {
    const u = await lookupUser(a.userId);
    name = name || u?.full_name?.trim() || null;
    email = email || u?.email?.trim() || null;
  }
  return {
    user_id: a.userId || null,
    user_role: a.role || "unknown",
    user_email: email,
    actor_name: name,
    actor_email: email,
    action: entry.action,
    entity: entry.entity ?? null,
    entity_id: entry.entityId === undefined || entry.entityId === null ? null : String(entry.entityId),
    previous_value: entry.oldValue === undefined ? null : redactSecrets(entry.oldValue),
    new_value: entry.newValue === undefined ? null : redactSecrets(entry.newValue),
    reason: entry.reason ? entry.reason.slice(0, 2000) : null,
  };
}

// Until migration 20261210b is applied the actor columns do not exist; keep writing the rest of the row.
function isMissingActorColumn(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return (error.code === "42703" || error.code === "PGRST204") && /actor_(name|email)/.test(error.message || "");
}

/** Writes one audit row. Never throws; resolves to true when the row was stored. */
export async function writeAudit(actor: AuditActor | null | undefined, entry: AuditEntry): Promise<boolean> {
  try {
    const row = await buildAuditRow(actor, entry);
    const first = await supabaseAdmin.from("audit_logs").insert(row as any);
    let error = (first as { error?: { code?: string; message?: string } | null } | undefined)?.error ?? null;
    if (isMissingActorColumn(error)) {
      const { actor_name: _n, actor_email: _e, ...legacy } = row;
      const retry = await supabaseAdmin.from("audit_logs").insert(legacy as any);
      error = (retry as { error?: { code?: string; message?: string } | null } | undefined)?.error ?? null;
    }
    if (error) {
      console.warn(`[audit] ${entry.action} not stored:`, error.message || error.code);
      return false;
    }
    return true;
  } catch (e) {
    console.warn(`[audit] ${entry?.action} failed:`, (e as Error)?.message);
    return false;
  }
}
