import crypto from "crypto";

/**
 * Client for the Python face service (github.com/CampusFleet/face-service). Server-only.
 * Requests are signed: HMAC_SHA256(FACE_SERVICE_KEY, "<ts>\nPOST\n/v1/template\n<sha256(body)>").
 */
export interface FaceTemplateResult {
  model_version: string;
  faces_detected: number;
  accepted: boolean;
  rejection_reasons: string[];
  template: number[] | null;
  /** yaw_ratio is unsigned; yaw_signed (newer face-service) is positive when the subject turns to their LEFT. */
  quality: { score: number; face_px: number; sharpness: number; yaw_ratio: number; yaw_signed?: number | null; det_score: number; passed: boolean } | null;
  pad: { real_score: number; passed: boolean } | null;
  bbox: number[] | null;
  elapsed_ms: number;
}

export class FaceServiceError extends Error {
  constructor(message: string, public readonly retryable: boolean) {
    super(message);
  }
}

function config() {
  const url = (process.env.FACE_SERVICE_URL || "").replace(/\/$/, "");
  const key = process.env.FACE_SERVICE_KEY || "";
  if (!url || key.length < 32) {
    // Retryable: a configuration fix must not permanently reject queued gate captures.
    throw new FaceServiceError("FACE_SERVICE_URL / FACE_SERVICE_KEY are not configured.", true);
  }
  return { url, key };
}

export function signFaceRequest(key: string, ts: string, path: string, body: Buffer): string {
  const bodyHash = crypto.createHash("sha256").update(body).digest("hex");
  return crypto.createHmac("sha256", key).update(`${ts}\nPOST\n${path}\n${bodyHash}`).digest("hex");
}

export async function createFaceTemplate(
  image: Buffer,
  opts: { pad?: boolean; requestId?: string; timeoutMs?: number } = {}
): Promise<FaceTemplateResult> {
  const { url, key } = config();
  const path = "/v1/template";
  const ts = String(Math.floor(Date.now() / 1000));
  let res: Response;
  try {
    res = await fetch(`${url}${path}${opts.pad === false ? "?pad=false" : ""}`, {
      method: "POST",
      headers: {
        "content-type": "image/jpeg",
        "x-cf-timestamp": ts,
        "x-cf-signature": signFaceRequest(key, ts, path, image),
        ...(opts.requestId ? { "x-request-id": opts.requestId } : {}),
      },
      body: new Uint8Array(image),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 10000),
      cache: "no-store",
    });
  } catch (err: any) {
    throw new FaceServiceError(`Face service unreachable: ${err?.name || err}`, true);
  }
  if (res.status === 400) throw new FaceServiceError("Image could not be decoded.", false);
  if (res.status === 413) throw new FaceServiceError("Image too large for the face service.", false);
  // 401/403/404 mean key, deployment protection or URL problems: fixable, so retry later.
  if (!res.ok) throw new FaceServiceError(`Face service HTTP ${res.status}`, true);
  return (await res.json()) as FaceTemplateResult;
}

export interface AnalyzedFace {
  bbox: number[];
  template: number[] | null;
  quality: { score: number; face_px: number; sharpness: number; yaw_ratio: number; det_score: number; passed: boolean; reasons: string[] };
  pad: { real_score: number; passed: boolean } | null;
}
export interface AnalyzeResult {
  model_version: string;
  people_model_version: string;
  people: { count: number; boxes: number[][]; scores: number[] } | null;
  faces_detected: number;
  frame_jpeg?: string | null;
  faces: AnalyzedFace[];
  elapsed_ms: number;
}

/** POST /v1/analyze: people count (YOLOX-s) and every face in a cabin picture. Nothing is stored by the service. */
export async function analyzeImage(
  image: Buffer,
  opts: {
    people?: boolean;
    faces?: boolean;
    pad?: boolean;
    maxFaces?: number;
    skipLowQuality?: boolean;
    includeFrame?: boolean;
    requestId?: string;
    timeoutMs?: number;
    contentType?: "image/jpeg" | "video/mp2t" | "video/x-flv";
  } = {}
): Promise<AnalyzeResult> {
  const { url, key } = config();
  const path = "/v1/analyze";
  const q = new URLSearchParams({
    people: String(opts.people ?? true),
    faces: String(opts.faces ?? true),
    pad: String(opts.pad ?? true),
    max_faces: String(opts.maxFaces ?? 20),
    ...(opts.skipLowQuality ? { skip_low_quality: "true" } : {}),
    ...(opts.includeFrame ? { include_frame: "true" } : {}),
  });
  const ts = String(Math.floor(Date.now() / 1000));
  let res: Response;
  try {
    res = await fetch(`${url}${path}?${q}`, {
      method: "POST",
      headers: {
        // video/mp2t = one recorder video part; the face service uses its sharpest frame.
        "content-type": opts.contentType ?? "image/jpeg",
        "x-cf-timestamp": ts,
        "x-cf-signature": signFaceRequest(key, ts, path, image),
        ...(opts.requestId ? { "x-request-id": opts.requestId } : {}),
      },
      body: new Uint8Array(image),
      signal: AbortSignal.timeout(opts.timeoutMs ?? 15000),
      cache: "no-store",
    });
  } catch (err: any) {
    throw new FaceServiceError(`Face service unreachable: ${err?.name || err}`, true);
  }
  if (res.status === 400) throw new FaceServiceError("Image could not be decoded.", false);
  if (res.status === 404) throw new FaceServiceError("Face service is too old (no /v1/analyze).", false);
  if (!res.ok) throw new FaceServiceError(`Face service HTTP ${res.status}`, true);
  return (await res.json()) as AnalyzeResult;
}

/** Signed POST to the face service; JSON reply. */
async function post<T>(path: string, body: Buffer, contentType: string, timeoutMs: number, requestId?: string): Promise<T> {
  const { url, key } = config();
  const ts = String(Math.floor(Date.now() / 1000));
  let res: Response;
  try {
    res = await fetch(`${url}${path}`, {
      method: "POST",
      headers: { "content-type": contentType, "x-cf-timestamp": ts, "x-cf-signature": signFaceRequest(key, ts, path, body), ...(requestId ? { "x-request-id": requestId } : {}) },
      body: new Uint8Array(body),
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
  } catch (err: any) {
    throw new FaceServiceError(`Face service unreachable: ${err?.name || err}`, true);
  }
  if (res.status === 400) throw new FaceServiceError(`Face service rejected the request: ${(await res.text()).slice(0, 200)}`, false);
  if (res.status === 404) throw new FaceServiceError(`Face service is too old (no ${path}).`, false);
  if (!res.ok) throw new FaceServiceError(`Face service HTTP ${res.status}`, true);
  return (await res.json()) as T;
}
export interface SeatScore {
  code: string;
  /** 0-1 occupied (0.7 = warning line); null = hidden behind someone nearer the camera. */
  score: number | null;
  change: number;
  head: boolean;
  hidden: boolean;
  /** Too small in the picture to judge (far rows). */
  far: boolean;
  /** Classified occupancy: human head matched, non-human object/bag, occluded, or empty. */
  kind?: "person" | "object" | "hidden" | "empty";
  /** e.g. "backpack", "handbag", "suitcase", or "non_human_object". */
  object_label?: string | null;
}
export interface SeatBagBox {
  box: [number, number, number, number];
  label: string;
  score: number;
}
export interface SeatCheckResult {
  model_version: string;
  bag_detector_active?: boolean;
  camera_moved: boolean;
  alignment: number;
  people: number;
  not_on_seat: number;
  people_boxes?: [number, number, number, number][];
  bag_boxes?: SeatBagBox[];
  frame_jpeg?: string | null;
  seats: SeatScore[];
  elapsed_ms: number;
}
/** Seat check: picture or recorder part + seat boxes (fractions) + empty-bus reference JPEGs. */
export async function checkSeats(
  frame: Buffer,
  seats: Record<string, [number, number, number, number]>,
  references: string[],
  cabin: [number, number, number, number] | null,
  opts: { requestId?: string; timeoutMs?: number; includeFrame?: boolean } = {}
): Promise<SeatCheckResult> {
  const body = Buffer.from(
    JSON.stringify({
      frame: frame.toString("base64"),
      seats,
      cabin,
      references,
      include_frame: Boolean(opts.includeFrame),
    })
  );
  return post<SeatCheckResult>("/v1/seats", body, "application/json", opts.timeoutMs ?? 25_000, opts.requestId);
}
/** Sharpest frame of a recorder clip (FLV or MPEG-TS) as JPEG (base64, longest side ≤ 960) + people in it. */
export async function framePicture(part: Buffer, opts: { requestId?: string; timeoutMs?: number; contentType?: "video/mp2t" | "video/x-flv" } = {}) {
  return post<{ jpeg: string; width: number; height: number; people: number }>("/v1/frame", part, opts.contentType ?? "video/mp2t", opts.timeoutMs ?? 20_000, opts.requestId);
}
/** pgvector literal for a numeric array. */
export function toVectorLiteral(v: number[]): string {
  return `[${v.map((x) => Number(x).toFixed(6)).join(",")}]`;
}

export function cosineDistance(a: number[], b: number[]): number {
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return 1 - dot;
}
