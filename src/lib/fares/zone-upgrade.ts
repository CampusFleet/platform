import { db as typedDb } from "@/lib/supabaseClient";
import { cacheDel, invalidateCachedStudentProfile } from "@/lib/redis";
import { notifyUsers } from "@/lib/notifications/notify";
import { rehomeReservationsOnRouteChange } from "@/lib/students/home";
import { formatRupees } from "./wallet-shared";

/**
 * Mid-cycle prorated zone upgrades paid from the student wallet (migration 20270114).
 * Pricing and wallet debit happen atomically inside Postgres RPCs; client amounts are never trusted.
 */
const db = typedDb as any;

/** Pure helper mirroring zone_upgrade_quote() in SQL (for unit tests and display parity). */
export function computeProratedUpgradePaise(p: {
  fromFeePaise: number;
  toFeePaise: number;
  totalDays: number;
  remainingDays: number;
}): { upgradePaise: number; waivedPriorPaise: number } {
  const diff = Math.max(0, Math.round(p.toFeePaise) - Math.round(p.fromFeePaise));
  if (diff <= 0) return { upgradePaise: 0, waivedPriorPaise: 0 };
  const total = Math.max(1, Math.round(p.totalDays));
  const rem = Math.max(1, Math.min(total, Math.round(p.remainingDays)));
  const raw = (diff * rem) / total;
  const upgradePaise = Math.max(100, Math.ceil(raw / 100) * 100);
  return { upgradePaise, waivedPriorPaise: Math.max(0, diff - upgradePaise) };
}

export interface ZoneUpgradeQuote {
  ok: true;
  subscriptionId: string;
  endDate: string;
  fromZoneId: string;
  fromZoneName: string;
  fromFeePaise: number;
  toZoneId: string;
  toZoneName: string;
  toFeePaise: number;
  stopId: string;
  stopName: string;
  routeId: string;
  routeName: string;
  totalDays: number;
  remainingDays: number;
  upgradePaise: number;
  waivedPriorPaise: number;
  availablePaise: number;
  shortPaise: number;
}

export type ZoneUpgradeError = { ok: false; code: string; error: string; shortPaise?: number; upgradePaise?: number; endDate?: string };

async function studentByUser(userId: string): Promise<{ id: string; userId: string } | null> {
  const { data } = await db.from("students").select("id, user_id").eq("user_id", userId).maybeSingle();
  return data ? { id: data.id, userId: data.user_id } : null;
}

export async function quoteZoneUpgrade(userId: string, stopId: string): Promise<ZoneUpgradeQuote | ZoneUpgradeError> {
  const s = await studentByUser(userId);
  if (!s) return { ok: false, code: "NO_PROFILE", error: "Complete onboarding first." };
  const { data, error } = await db.rpc("zone_upgrade_quote", { p_student_id: s.id, p_stop_id: stopId });
  if (error) {
    if (error.code === "PGRST202") return { ok: false, code: "NOT_READY", error: "Zone upgrades need the 20270114 database update." };
    console.error("[zone-upgrade] quote:", error.message);
    return { ok: false, code: "FAILED", error: "Could not calculate upgrade price." };
  }
  if (!data?.ok) return { ok: false, code: String(data?.code || "FAILED"), error: String(data?.error || "Cannot upgrade."), endDate: data?.endDate };
  return data as ZoneUpgradeQuote;
}

export async function upgradeZoneFromWallet(
  userId: string,
  input: { stopId: string; latitude: number; longitude: number; address: string; idempotencyKey: string }
): Promise<
  | { ok: true; duplicate: boolean; chargedPaise: number; reference: string; zoneId: string; zoneName?: string; stopId: string; stopName?: string; routeId: string }
  | ZoneUpgradeError
> {
  const s = await studentByUser(userId);
  if (!s) return { ok: false, code: "NO_PROFILE", error: "Complete onboarding first." };
  const { data, error } = await db.rpc("upgrade_zone_from_wallet", {
    p_student_id: s.id,
    p_stop_id: input.stopId,
    p_lat: input.latitude,
    p_lng: input.longitude,
    p_address: input.address,
    p_idempotency_key: input.idempotencyKey,
  });
  if (error) {
    if (error.code === "PGRST202") return { ok: false, code: "NOT_READY", error: "Zone upgrades need the 20270114 database update." };
    console.error("[zone-upgrade] execute:", error.message);
    return { ok: false, code: "FAILED", error: "Could not upgrade zone. Try again." };
  }
  if (!data?.ok) {
    return {
      ok: false,
      code: String(data?.code || "FAILED"),
      error: String(data?.error || "Could not upgrade zone."),
      shortPaise: data?.shortPaise != null ? Number(data.shortPaise) : undefined,
      upgradePaise: data?.upgradePaise != null ? Number(data.upgradePaise) : undefined,
      endDate: data?.endDate,
    };
  }

  await Promise.all([
    invalidateCachedStudentProfile([s.id, s.userId]),
    cacheDel(`student:${s.userId}`),
    cacheDel(`ride:v2:${s.userId}`),
  ]).catch(() => {});

  if (!data.duplicate) {
    if (data.routeId && data.stopId) {
      await rehomeReservationsOnRouteChange(s.id, String(data.routeId), String(data.stopId)).catch((e) =>
        console.warn("[zone-upgrade] rehome reservations:", (e as Error).message)
      );
    }
    await notifyUsers([s.userId], {
      title: "Zone upgraded",
      message: `Paid ${formatRupees(Number(data.chargedPaise) || 0)} from your wallet for ${data.zoneName || "your new zone"}. Future trips use ${data.stopName || "your new stop"}.`,
      url: "/portal/settings",
      type: "PAYMENT",
    }).catch(() => {});
  }

  return data;
}

