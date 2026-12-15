/**
 * Location sharing in chat (like WhatsApp), safe for the browser and the server. A shared location is a
 * message attachment { type: "location", latitude, longitude, accuracyM, url } (chat_messages.attachments,
 * no new column). The bubble shows a small map (OpenStreetMap tiles, allowed by the CSP) with a pin and
 * opens the place in the phone's maps app.
 */
export interface SharedLocation {
  latitude: number;
  longitude: number;
  /** GPS accuracy in metres, when the phone gave one. */
  accuracyM?: number;
}

/** Valid coordinates rounded to 6 decimals (about 10 cm), else null. */
export function cleanLocation(v: { latitude?: unknown; longitude?: unknown; accuracyM?: unknown } | null | undefined): SharedLocation | null {
  const lat = Number(v?.latitude);
  const lng = Number(v?.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  if (lat === 0 && lng === 0) return null;
  const acc = Number(v?.accuracyM);
  const r6 = (n: number) => Math.round(n * 1e6) / 1e6;
  return { latitude: r6(lat), longitude: r6(lng), ...(Number.isFinite(acc) && acc > 0 ? { accuracyM: Math.round(acc) } : {}) };
}

/** Opens Google Maps (the app on Android / iPhone when installed, else the website) at the point. */
export function mapsUrl(p: SharedLocation): string {
  return `https://www.google.com/maps/search/?api=1&query=${p.latitude},${p.longitude}`;
}

export interface MapPreview {
  tiles: { url: string; left: number; top: number }[];
  /** Pin position inside the box, px. */
  pinX: number;
  pinY: number;
}

/**
 * Four 256 px OpenStreetMap tiles placed so the point is in the middle of a width × height box (both ≤ 256).
 * The 2 × 2 block is chosen so the point is at least half a tile from its edges, so the box is always covered.
 */
export function mapPreview(p: SharedLocation, width: number, height: number, zoom = 16): MapPreview {
  const n = 2 ** zoom;
  const latRad = (p.latitude * Math.PI) / 180;
  const fx = ((p.longitude + 180) / 360) * n;
  const fy = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  const x0 = Math.floor(fx - 0.5);
  const y0 = Math.floor(fy - 0.5);
  // Point inside the 512 px block, then the block's offset so the point sits at the box centre.
  const px = (fx - x0) * 256;
  const py = (fy - y0) * 256;
  const offX = width / 2 - px;
  const offY = height / 2 - py;
  const tiles: MapPreview["tiles"] = [];
  for (let dy = 0; dy < 2; dy++) {
    for (let dx = 0; dx < 2; dx++) {
      const x = (((x0 + dx) % n) + n) % n;
      const y = y0 + dy;
      if (y < 0 || y >= n) continue;
      tiles.push({ url: `https://tile.openstreetmap.org/${zoom}/${x}/${y}.png`, left: Math.round(offX + dx * 256), top: Math.round(offY + dy * 256) });
    }
  }
  return { tiles, pinX: width / 2, pinY: height / 2 };
}

/** "Location (±12 m)" style label. */
export function accuracyLabel(p: SharedLocation): string | null {
  if (!p.accuracyM) return null;
  return p.accuracyM >= 1000 ? `within ${(p.accuracyM / 1000).toFixed(1)} km` : `within ${p.accuracyM} m`;
}
