/**
 * Repairs for Lagaam (CMSV6) HLS live streams, used by the built-in player (hls.js loaders).
 *
 * Measured on Bus 4 (recorder 118202502855, firmware E5204S_T2024081409, Dec 2026):
 * - Video is H.265 (HEVC Main, 720×576), no audio.
 * - Every frame starts with an H.264 access-unit delimiter (00 00 00 01 09 F0) although the stream is
 *   H.265. Read as H.265 that is a broken NAL unit, so Chrome's decoder stops with
 *   PIPELINE_ERROR_DECODE / VideoToolbox -12909 and hls.js reports mediaSourceRequiresReset.
 *   Overwriting those 6 bytes with zeros removes the unit without changing any length (zero bytes
 *   between NAL units are allowed), and the stream then plays.
 * - Playlist reloads sometimes return JSON {"result":103,"message":"server is busy"} with HTTP 200;
 *   those must be retried, not parsed as a playlist.
 */
const START4 = [0x00, 0x00, 0x00, 0x01] as const;
/** Zero every H.264 access-unit delimiter (00 00 00 01 09 F0) in place. Returns how many were removed. */
export function stripH264Aud(data: Uint8Array): number {
  let n = 0;
  for (let i = 0; i + 6 <= data.length; i++) {
    if (data[i + 4] === 0x09 && data[i + 5] === 0xf0 && data[i] === START4[0] && data[i + 1] === START4[1] && data[i + 2] === START4[2] && data[i + 3] === START4[3]) {
      data.fill(0, i, i + 6);
      n++;
      i += 5;
    }
  }
  return n;
}
/** A real HLS playlist (Lagaam sends JSON errors with HTTP 200). */
export const isHlsPlaylist = (text: unknown): boolean => typeof text === "string" && text.trimStart().startsWith("#EXTM3U");
/** H.265 codec string of this stream, for MediaSource.isTypeSupported. */
export const LAGAAM_HEVC_CODEC = 'video/mp4; codecs="hvc1.1.6.L90.B0"';
