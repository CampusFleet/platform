import type { SetupApi } from "@/lib/rfid-reader/shared/setup-flow";
import type { ConfirmResponse, ProvisionResponse, ReadersResponse } from "@/lib/rfid-reader/shared/api-types";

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

export const removeReaderCall = (deviceId: string) => apiJson<{ success: true }>(`/api/engineer/rfid-readers/${encodeURIComponent(deviceId)}`, { method: "DELETE" });

export const webSetupApi: SetupApi = {
  provision: (body) => apiJson<ProvisionResponse>("/api/engineer/rfid-readers/provision", { method: "POST", body: JSON.stringify(body) }),
  confirm: (body) => apiJson<ConfirmResponse>("/api/engineer/rfid-readers/confirm", { method: "POST", body: JSON.stringify(body) }),
  async firmwareFile(url) {
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) throw new Error("Could not download the firmware. Try again.");
    return new Uint8Array(await res.arrayBuffer());
  },
};

export interface CardStudent {
  id: string;
  fullName: string;
  studentIdCode: string | null;
  className: string | null;
  department: string | null;
  email: string | null;
  rfidCardId: string | null;
  transportAccessSuspended: boolean;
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
