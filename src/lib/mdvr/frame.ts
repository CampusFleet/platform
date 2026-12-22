import { liveFlvUrl, liveHlsUrl } from "./cmsv6";
import { isHlsPlaylist, stripH264Aud } from "./hls-fix";
/**
 * Short live video capture from a recorder camera, for the face service (server-only).
 *
 * Lagaam's picture call (capturePicture) does not answer on Bus 4's recorder (60 s, then "server is busy").
 * Measured live on Bus 4 (1080p H.265 Main @ 25 fps, Dec 2026):
 * - HTTP-FLV (`/3/3`): 1 keyframe + 4 follow-up frames = ~92 KB, ~1-3 s warm (~10 s cold), no 3 s segment wait.
 * - HLS (`.m3u8` → `.ts`): 1 segment = ~137-530 KB, ~17.8 s cold (fallback if a recorder lacks HTTP-FLV).
 */
export type StreamQuality = "sub" | "main";
export type CameraClip = { data: Buffer; contentType: "video/x-flv" | "video/mp2t" };
const POLL_MS = 500;
const MAX_FLV_BYTES = 1_500_000;
/** Playlist line → absolute part URL. Lagaam puts a Windows path with backslashes in the query: encode it. */
export function partUrl(playlistUrl: string, line: string): string {
  const [path, query = ""] = line.split("?");
  const base = new URL(playlistUrl);
  const u = new URL(path, base);
  u.search = query
    .split("&")
    .filter(Boolean)
    .map((kv) => {
      const i = kv.indexOf("=");
      return i < 0 ? encodeURIComponent(kv) : `${encodeURIComponent(kv.slice(0, i))}=${encodeURIComponent(kv.slice(i + 1))}`;
    })
    .join("&");
  return u.toString();
}
/** Newest part listed in a playlist, or null. */
export function newestPart(playlist: string): string | null {
  const lines = playlist.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"));
  return lines.length ? lines[lines.length - 1] : null;
}
/**
 * Walks an HTTP-FLV byte buffer, drops audio/script tags, and keeps the FLV header + video sequence header +
 * up to `maxVideoFrames` video frame tags (`pkt_type === 1`). Stops early as soon as enough frames arrive.
 */
export function parseFlvFrames(buf: Uint8Array, maxVideoFrames = 5): { complete: boolean; sawSeqHeader: boolean; videoFrames: number; data: Buffer } {
  if (buf.length < 13 || buf[0] !== 0x46 || buf[1] !== 0x4c || buf[2] !== 0x56) {
    return { complete: false, sawSeqHeader: false, videoFrames: 0, data: Buffer.alloc(0) };
  }
  const kept: Uint8Array[] = [buf.subarray(0, 13)];
  let pos = 13;
  let sawSeqHeader = false;
  let videoFrames = 0;
  while (pos + 11 <= buf.length) {
    const tagType = buf[pos];
    const sz = (buf[pos + 1] << 16) | (buf[pos + 2] << 8) | buf[pos + 3];
    const tagEnd = pos + 11 + sz + 4;
    if (tagEnd > buf.length) break;
    if (tagType === 9 && sz >= 5) {
      const pktType = buf[pos + 12];
      if (pktType === 0) {
        sawSeqHeader = true;
        kept.push(buf.subarray(pos, tagEnd));
      } else if (pktType === 1 && sawSeqHeader) {
        videoFrames++;
        kept.push(buf.subarray(pos, tagEnd));
        if (videoFrames >= maxVideoFrames) {
          return { complete: true, sawSeqHeader, videoFrames, data: Buffer.concat(kept) };
        }
      }
    }
    pos = tagEnd;
  }
  return { complete: false, sawSeqHeader, videoFrames, data: Buffer.concat(kept) };
}
export class FrameError extends Error {}
/**
 * Opens Lagaam's HTTPS HTTP-FLV live stream, reads just the video sequence header + `frames` video frames
 * (default 5 ≈ 75-95 KB on 1080p, audio dropped), and immediately closes the connection to save bus SIM data.
 */
export async function captureCameraFlv(
  deviceId: string,
  channelIndex: number,
  quality: StreamQuality,
  opts: { frames?: number; timeoutMs?: number } = {}
): Promise<Buffer> {
  const frames = Math.max(1, Math.min(15, opts.frames ?? 5));
  const timeoutMs = opts.timeoutMs ?? 20_000;
  const flvUrl = await liveFlvUrl(deviceId, channelIndex, quality === "main" ? 0 : 1);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("timeout")), timeoutMs);
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  try {
    const res = await fetch(flvUrl, { cache: "no-store", signal: controller.signal });
    if (!res.ok) throw new FrameError(`FLV HTTP ${res.status}`);
    if (!res.body) throw new FrameError("FLV empty stream");
    reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (value?.length) {
        chunks.push(value);
        total += value.length;
        // Validate magic header immediately so JSON error replies abort cleanly without waiting for timeout.
        if (total >= 3) {
          const joined = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, total);
          if (joined[0] !== 0x46 || joined[1] !== 0x4c || joined[2] !== 0x56) {
            throw new FrameError("FLV non-video reply");
          }
          const parsed = parseFlvFrames(joined, frames);
          if (parsed.complete) {
            void reader.cancel().catch(() => {});
            controller.abort();
            return parsed.data;
          }
          if (total >= MAX_FLV_BYTES) {
            if (parsed.sawSeqHeader && parsed.videoFrames > 0) {
              void reader.cancel().catch(() => {});
              controller.abort();
              return parsed.data;
            }
            throw new FrameError("FLV exceeded size cap without frames");
          }
        }
      }
      if (done) {
        const joined = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, total);
        const parsed = parseFlvFrames(joined, frames);
        if (parsed.sawSeqHeader && parsed.videoFrames > 0) return parsed.data;
        throw new FrameError(`FLV ended early (${total} bytes)`);
      }
    }
  } catch (e) {
    if (e instanceof FrameError) throw e;
    const msg = (e as Error)?.message || "no answer";
    throw new FrameError(`No FLV video within ${Math.round(timeoutMs / 1000)} s (${msg}).`);
  } finally {
    clearTimeout(timer);
    if (reader) void reader.cancel().catch(() => {});
  }
}
/**
 * Waits for the recorder to start the HLS stream (starts on request), downloads the newest part and returns it.
 * Throws FrameError when no video comes in time.
 */
export async function captureCameraPart(deviceId: string, channelIndex: number, quality: StreamQuality, timeoutMs = 25_000): Promise<Buffer> {
  const playlistUrl = await liveHlsUrl(deviceId, channelIndex, quality === "main" ? 0 : 1);
  const deadline = Date.now() + timeoutMs;
  let last = "no answer";
  while (Date.now() < deadline) {
    try {
      const res = await fetch(playlistUrl, { cache: "no-store", signal: AbortSignal.timeout(8_000) });
      const text = await res.text();
      const line = res.ok && isHlsPlaylist(text) ? newestPart(text) : null;
      last = res.ok ? (isHlsPlaylist(text) ? "no video yet" : "server busy") : `HTTP ${res.status}`;
      if (line) {
        const part = await fetch(partUrl(playlistUrl, line), { cache: "no-store", signal: AbortSignal.timeout(15_000) });
        const data = Buffer.from(await part.arrayBuffer());
        // A real part starts with the MPEG-TS sync byte; Lagaam sends small JSON when busy.
        if (part.ok && data.length > 10_000 && data[0] === 0x47) {
          stripH264Aud(data);
          return data;
        }
        last = `part ${part.status}, ${data.length} bytes`;
      }
    } catch (e) {
      last = (e as Error).name === "TimeoutError" ? "timeout" : (e as Error).message;
    }
    await new Promise((r) => setTimeout(r, POLL_MS));
  }
  throw new FrameError(`No video from the camera within ${Math.round(timeoutMs / 1000)} s (${last}).`);
}
/**
 * Preferred low-latency/low-data clip grabber: tries HTTP-FLV (`frames` frames, ~75-95 KB) first and falls
 * back to HLS MPEG-TS if FLV fails with time remaining in `timeoutMs`.
 */
export async function captureCameraClip(
  deviceId: string,
  channelIndex: number,
  quality: StreamQuality,
  opts: { frames?: number; timeoutMs?: number } = {}
): Promise<CameraClip> {
  const timeoutMs = opts.timeoutMs ?? 20_000;
  const deadline = Date.now() + timeoutMs;
  try {
    const data = await captureCameraFlv(deviceId, channelIndex, quality, { frames: opts.frames ?? 5, timeoutMs });
    return { data, contentType: "video/x-flv" };
  } catch (e) {
    const remaining = deadline - Date.now();
    if (remaining < 3_000) throw e;
    const data = await captureCameraPart(deviceId, channelIndex, quality, remaining);
    return { data, contentType: "video/mp2t" };
  }
}
