/**
 * Photo values for cached / bulk data sets (client-safe; tests in src/test/photo-ref.test.ts).
 * Older student rows hold the photo as a base64 data URL (~70 KB each). Sending those inside the admin data
 * set made it 8 MB (Redis limit 1 MB, so it was never cached). photoRef swaps a data URL for the
 * access-checked /api/biometrics/portrait/<studentId> URL, which serves the same photo when it is shown.
 */
export function photoRef(url: string | null | undefined, studentId: string | null | undefined): string | null {
  if (!url) return null;
  if (!url.startsWith("data:")) return url;
  return studentId ? `/api/biometrics/portrait/${encodeURIComponent(studentId)}` : null;
}
