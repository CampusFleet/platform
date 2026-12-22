import crypto from "crypto";
import { signToken } from "@/lib/jwt";
import { supabaseAdmin } from "@/lib/supabaseClient";

const db = supabaseAdmin as any;
export const ACCESS_TOKEN_EXPIRES_IN = 24 * 3600; // matches src/lib/jwt.ts
const REFRESH_TTL_MS = 30 * 24 * 3600 * 1000; // 30 days

export const hashRefreshToken = (raw: string): string =>
  crypto.createHash("sha256").update(raw).digest("hex");

function generateRefreshToken(): string {
  return crypto.randomBytes(32).toString("base64url");
}

function publicMobileUser(user: any) {
  return {
    id: String(user.id),
    email: String(user.email || ""),
    fullName: String(user.full_name || String(user.email || "").split("@")[0] || "User"),
    role: String(user.role || "student"),
    campusId: String(user.campus_id || ""),
    photoUrl: user.photo_url || null,
  };
}

export async function issueMobileSession(user: any, deviceLabel?: string | null) {
  const accessToken = await signToken({
    userId: String(user.id),
    email: String(user.email || ""),
    fullName: String(user.full_name || String(user.email || "").split("@")[0] || "User"),
    role: String(user.role || "student"),
    campusId: String(user.campus_id || ""),
    avatarUrl: user.photo_url || undefined,
  });

  const refreshToken = generateRefreshToken();
  const expiresAt = new Date(Date.now() + REFRESH_TTL_MS).toISOString();
  const { error } = await db.from("mobile_refresh_tokens").insert({
    user_id: String(user.id),
    token_hash: hashRefreshToken(refreshToken),
    device_label: deviceLabel ? String(deviceLabel).slice(0, 120) : null,
    expires_at: expiresAt,
  });
  if (error) {
    throw new Error(`Could not create refresh token: ${error.message}`);
  }

  return {
    accessToken,
    refreshToken,
    expiresIn: ACCESS_TOKEN_EXPIRES_IN,
    user: publicMobileUser(user),
  };
}

export async function rotateRefreshToken(rawToken: string, deviceLabel?: string | null) {
  const hash = hashRefreshToken(rawToken);
  const { data: row } = await db
    .from("mobile_refresh_tokens")
    .select("id, user_id, expires_at, revoked_at, device_label")
    .eq("token_hash", hash)
    .maybeSingle();
  if (!row || row.revoked_at || new Date(row.expires_at).getTime() <= Date.now()) {
    return null;
  }

  const { data: user } = await supabaseAdmin
    .from("users")
    .select("id, email, full_name, role, campus_id, photo_url")
    .eq("id", String(row.user_id))
    .maybeSingle();
  if (!user) return null;

  const newRaw = generateRefreshToken();
  const newExpires = new Date(Date.now() + REFRESH_TTL_MS).toISOString();
  const { data: inserted, error: insErr } = await db
    .from("mobile_refresh_tokens")
    .insert({
      user_id: user.id,
      token_hash: hashRefreshToken(newRaw),
      device_label: (deviceLabel || row.device_label || null) ? String(deviceLabel || row.device_label).slice(0, 120) : null,
      expires_at: newExpires,
    })
    .select("id")
    .single();
  if (insErr || !inserted) return null;

  const now = new Date().toISOString();
  const { data: revoked } = await db
    .from("mobile_refresh_tokens")
    .update({ revoked_at: now, last_used_at: now, replaced_by_id: inserted.id })
    .eq("id", row.id)
    .is("revoked_at", null)
    .select("id")
    .maybeSingle();
  if (!revoked) {
    // Concurrent reuse race: invalidate the newly minted token immediately.
    await db.from("mobile_refresh_tokens").update({ revoked_at: now }).eq("id", inserted.id);
    return null;
  }

  const accessToken = await signToken({
    userId: user.id,
    email: user.email || "",
    fullName: user.full_name || (user.email || "").split("@")[0] || "User",
    role: user.role || "student",
    campusId: user.campus_id || "",
    avatarUrl: user.photo_url || undefined,
  });

  return {
    accessToken,
    refreshToken: newRaw,
    expiresIn: ACCESS_TOKEN_EXPIRES_IN,
    user: publicMobileUser(user),
  };
}

export async function revokeRefreshToken(rawToken: string): Promise<void> {
  const hash = hashRefreshToken(rawToken);
  await db
    .from("mobile_refresh_tokens")
    .update({ revoked_at: new Date().toISOString() })
    .eq("token_hash", hash)
    .is("revoked_at", null);
}
