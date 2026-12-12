#!/usr/bin/env node
/**
 * One-time move of inline (base64 data URL) pass photos out of users.photo_url into the private
 * evidence Blob store, the same way savePortrait stores new photos (key portraits/<studentId>.jpg,
 * photo_url = /api/biometrics/portrait/<studentId>?k=<key>).
 *
 *   vercel env pull /tmp/cf-prod.env --environment=production --yes
 *   node tools/migrate-inline-photos.mjs --env /tmp/cf-prod.env --backup ~/Desktop/photo-backup.json          # dry run
 *   node tools/migrate-inline-photos.mjs --env /tmp/cf-prod.env --backup ~/Desktop/photo-backup.json --apply  # move
 *   rm /tmp/cf-prod.env
 *
 * The backup file holds every original data URL (students' photos): keep it private, never commit it.
 * Each row is updated only if photo_url still equals the value read (checked just before the write) and is still inline.
 * Non-JPEG images and users without a students row are skipped and listed. Prints counts only, no secrets.
 */
import fs from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { put, del } from "@vercel/blob";
import { Redis } from "@upstash/redis";

const args = process.argv.slice(2);
const arg = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const apply = args.includes("--apply");
const envPath = arg("--env");
const backupPath = arg("--backup");
if (!envPath || !backupPath) {
  console.error("Usage: --env <file> --backup <file> [--apply]");
  process.exit(1);
}

const env = Object.fromEntries(
  fs
    .readFileSync(envPath, "utf8")
    .split("\n")
    .filter((l) => l.includes("=") && !l.trim().startsWith("#"))
    .map((l) => {
      const i = l.indexOf("=");
      return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^"|"$/g, "")];
    })
);
for (const k of ["SUPABASE_SERVICE_ROLE_KEY", "EVIDENCE_READ_WRITE_TOKEN"]) {
  if (!env[k]) {
    console.error(`${k} missing in ${envPath}`);
    process.exit(1);
  }
}
const db = createClient(env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });
const redis = env.KV_REST_API_URL && env.KV_REST_API_TOKEN ? new Redis({ url: env.KV_REST_API_URL, token: env.KV_REST_API_TOKEN }) : null;

const { data: users, error } = await db.from("users").select("id, photo_url").like("photo_url", "data:%");
if (error) {
  console.error("Read failed:", error.code || error.message);
  process.exit(1);
}
const { data: students } = await db.from("students").select("id, user_id").in("user_id", users.map((u) => u.id));
const studentOf = new Map((students || []).map((s) => [s.user_id, s.id]));

const isJpeg = (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
const plan = [];
const skipped = { noStudent: 0, notJpeg: 0, empty: 0 };
for (const u of users) {
  const sid = studentOf.get(u.id);
  if (!sid) { skipped.noStudent++; continue; }
  const m = u.photo_url.match(/^data:([^;,]+);base64,(.*)$/s);
  if (!m) { skipped.empty++; continue; }
  const buf = Buffer.from(m[2], "base64");
  if (!isJpeg(buf)) { skipped.notJpeg++; continue; }
  plan.push({ userId: u.id, studentId: sid, old: u.photo_url, buf });
}
const totalKb = Math.round(plan.reduce((n, p) => n + p.old.length, 0) / 1024);
console.log(`Inline photos: ${users.length}. To move: ${plan.length} (${totalKb} KB of text). Skipped:`, skipped);

// Backup first (also in a dry run), so nothing can be lost.
fs.writeFileSync(backupPath, JSON.stringify(users.map((u) => ({ user_id: u.id, photo_url: u.photo_url }))), { mode: 0o600 });
console.log(`Backup written: ${users.length} rows.`);
if (!apply) {
  console.log("Dry run. Add --apply to move the photos.");
  process.exit(0);
}

let moved = 0;
let changedMeanwhile = 0;
let failed = 0;
for (const p of plan) {
  let key = null;
  try {
    const res = await put(`portraits/${p.studentId}.jpg`, p.buf, { access: "private", contentType: "image/jpeg", addRandomSuffix: true, token: env.EVIDENCE_READ_WRITE_TOKEN });
    key = res.pathname;
    const url = `/api/biometrics/portrait/${p.studentId}?k=${encodeURIComponent(key)}`;
    // The data URL is too long for a URL filter (PostgREST), so re-read and compare here just before writing.
    const { data: now } = await db.from("users").select("photo_url").eq("id", p.userId).maybeSingle();
    if (now?.photo_url !== p.old) {
      changedMeanwhile++;
      await del([key], { token: env.EVIDENCE_READ_WRITE_TOKEN }).catch(() => {});
      continue;
    }
    const { error: upErr } = await db.from("users").update({ photo_url: url }).eq("id", p.userId).like("photo_url", "data:%");
    if (upErr) throw new Error(upErr.code || upErr.message || "update failed");
    moved++;
    if (redis) {
      await Promise.allSettled([
        redis.del(`student:photo:${p.userId}`),
        ...[p.userId, p.studentId].flatMap((id) => [redis.del(`student:profile:${id}`), redis.del(`student:${id}`)]),
      ]);
    }
  } catch (e) {
    failed++;
    if (key) await del([key], { token: env.EVIDENCE_READ_WRITE_TOKEN }).catch(() => {});
    console.warn("Failed for one photo:", e.message);
  }
}
if (redis) await Promise.allSettled([redis.del("staff:transport_admin_raw_tables_v5"), redis.del("client-state:master:v1")]);
console.log(`Moved ${moved}. Changed meanwhile (left as is): ${changedMeanwhile}. Failed: ${failed}.`);
