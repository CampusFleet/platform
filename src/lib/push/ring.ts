import { waitUntil } from "@vercel/functions";
import { cacheGet, cacheSet } from "@/lib/redis";
import { notifyUsers, type NotifyInput } from "@/lib/notifications/notify";
import { sendPush } from "./send";
import { sendExpoPush } from "./expo";
import { RING_EVERY_MS, RING_REPEATS, isRingTag, remainingRingTargets } from "./ring-rules";
/**
 * Call-style alerts (server-only), for SOS and roll call only.
 * The first ring is a normal notifyUsers (in-app row + push with `ring: true`: long vibration, stays on screen,
 * ringing screen if the app is open). Then every 30 s, up to 2 more times, the push is sent again to the people
 * who have not answered yet. "Answered" = tapped or dismissed the notification or the ringing screen
 * (POST /api/push/ack, Redis `ring:ack:<tag>:<userId>`), or `stillRinging` (e.g. the roll call answer) says so.
 * The repeats run after the response (waitUntil): callers need maxDuration ≥ 75 s.
 */
export { RING_EVERY_MS, RING_REPEATS } from "./ring-rules";
const ACK_TTL_S = 15 * 60;
const ackKey = (tag: string, userId: string) => `ring:ack:${tag}:${userId}`;
export async function ackRing(tag: string, userId: string): Promise<boolean> {
  if (!isRingTag(tag)) return false;
  await cacheSet(ackKey(tag, userId), 1, ACK_TTL_S, false);
  return true;
}
async function ackedOf(tag: string, ids: string[]): Promise<Set<string>> {
  const flags = await Promise.all(ids.map(async (id) => ((await cacheGet(ackKey(tag, id))) ? id : null)));
  return new Set(flags.filter((x): x is string => x !== null));
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export async function ringUsers(
  userIds: string[],
  input: NotifyInput & { tag: string },
  /** Users still waiting for an answer (default: everyone not acked). */
  stillRinging?: (ids: string[]) => Promise<string[]>
): Promise<{ inserted: number }> {
  const push = { ...input.push, tag: input.tag, ring: true, requireInteraction: true };
  const first = await notifyUsers(userIds, { ...input, push });
  const payload = { title: input.title, body: input.message, url: input.url || "/", ...push };
  waitUntil(
    (async () => {
      let ids = Array.from(new Set(userIds));
      for (let i = 0; i < RING_REPEATS && ids.length; i++) {
        await sleep(RING_EVERY_MS);
        const still = stillRinging ? new Set(await stillRinging(ids)) : null;
        ids = remainingRingTargets(ids, await ackedOf(input.tag, ids), still);
        if (ids.length) {
          await Promise.allSettled([sendPush(ids, payload), sendExpoPush(ids, payload)]);
        }
      }
    })().catch(() => console.warn("[ring] repeat failed"))
  );
  return first;
}
