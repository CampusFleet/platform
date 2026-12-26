import type { DeviceSwitchRequest, DeviceSwitchResponse, ReadersResponse } from "@/lib/rfid-reader/shared/api-types";

/** Client calls for the engineer portal's RFID screens (same routes the Staff app uses). */

export type ApiError = Error & { status: number; code?: string; body?: Record<string, unknown> };

export async function apiJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(url, { cache: "no-store", ...init, headers: { "Content-Type": "application/json", ...(init.headers || {}) } });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || body.success === false) {
    const message = String(body.error || body.message || "Something went wrong. Try again.");
    throw Object.assign(new Error(message), { status: res.status, code: typeof body.code === "string" ? body.code : undefined, body }) as ApiError;
  }
  return body as T;
}

export const fetchReaders = () => apiJson<ReadersResponse>("/api/engineer/rfid-readers");

/** Switch the RFID reader or door display on or off for one bus or every bus (PATCH /api/engineer/devices/switch). */
export const switchDevice = (body: DeviceSwitchRequest) => apiJson<DeviceSwitchResponse>("/api/engineer/devices/switch", { method: "PATCH", body: JSON.stringify(body) });

export interface CardStudent {
  id: string;
  fullName: string;
  studentIdCode: string | null;
  className: string | null;
  department: string | null;
  email: string | null;
  rfidCardId: string | null;
  transportAccessSuspended: boolean;
  /** When the student linked this card themselves (audit RFID_CARD_SELF_LINKED), else null. */
  selfLinkedAt?: string | null;
}

export const searchStudents = (q: string) => apiJson<{ students: CardStudent[] }>(`/api/telematics/rfid/students?q=${encodeURIComponent(q)}&limit=20`);

export const studentsWithCards = () => apiJson<{ students: CardStudent[]; truncated: boolean }>("/api/telematics/rfid/students?withCard=1&limit=3000");

export type MapResult = { success: true; message: string } | { success: false; conflict: true; message: string; existingHolder: { id: string; fullName: string } | null };

/** Give / move / take back a card. A conflict comes back as a value (not thrown) so the screen can ask to move it. */
export async function mapCard(body: { studentId: string; rfidCardId: string | null; forceReassign?: boolean }): Promise<MapResult> {
  try {
    return await apiJson<{ success: true; message: string }>("/api/telematics/rfid/map", { method: "POST", body: JSON.stringify(body) });
  } catch (e) {
    const err = e as ApiError;
    if (err.status === 409 && err.body?.conflict) return { success: false, conflict: true, message: err.message, existingHolder: (err.body.existingHolder as { id: string; fullName: string } | null) ?? null };
    throw e;
  }
}

export const dismissCard = (rfidCardId: string) => apiJson<{ success: true }>(`/api/telematics/rfid/latest-tap?rfidCardId=${encodeURIComponent(rfidCardId)}`, { method: "DELETE" });
