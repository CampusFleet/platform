import { liveHlsUrl } from "./cmsv6";
import { isHlsPlaylist, stripH264Aud } from "./hls-fix";
/**
 * One short video part (about 3 s of MPEG-TS) from a recorder camera, for the face service (server-only).
 *
 * Lagaam's picture call (capturePicture) does not answer on Bus 4's recorder (60 s, then "server is busy"),
 * so the automatic head count and the student's "scan my face on the bus" take their picture from the
 * camera's live stream instead. The face service decodes the part (H.265) and uses its sharpest frame.
 *
 * Data on the bus SIM per picture: sub-stream (720×576) about 180 KB, main stream (1920×1080) about 530 KB.
 * Use the sub-stream to count people and the main stream to match faces (faces are about 45 px on the
 * sub-stream, too small to match).
 */
export type StreamQuality = "sub" | "main";
const POLL_MS = 1500;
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
export class FrameError extends Error {}
/**
 * Waits for the recorder to start the stream (it starts on request; usually seconds, up to `timeoutMs`),
 * downloads the newest part and returns it. Throws FrameError when no video comes in time.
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
