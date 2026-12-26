import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";

/** RFID reader setup is the transport engineer portal only (one role, one portal). Middleware checks the same. */
export async function engineerSession(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  return session && session.role === "transport_engineer" ? session : null;
}

export type ServiceFailure = { ok: false; status: number; code: string; error: string };
export const fail = (status: number, code: string, error: string): ServiceFailure => ({ ok: false, status, code, error });

export const NO_STORE = { "cache-control": "no-store" } as const;
export const forbidden = () => NextResponse.json({ success: false, error: "Forbidden." }, { status: 403, headers: NO_STORE });
export const badRequest = (error = "Invalid request.") => NextResponse.json({ success: false, code: "BAD_REQUEST", error }, { status: 400, headers: NO_STORE });
export const failure = (f: ServiceFailure) => NextResponse.json({ success: false, code: f.code, error: f.error }, { status: f.status, headers: NO_STORE });

/** PostgREST "function not found": the database does not have migration 20270203_rfid_reader_setup.sql yet. */
export const isMissingFunction = (error: { code?: string; message?: string } | null | undefined) =>
  Boolean(error && (error.code === "PGRST202" || /could not find the function/i.test(error.message || "")));

export const NOT_READY: ServiceFailure = {
  ok: false,
  status: 503,
  code: "NOT_READY",
  error: "The database does not have the RFID reader update yet (migration 20270203_rfid_reader_setup.sql). Ask the developer to apply it.",
};

/** The server has no GATE_DEVICE_MASTER_KEY: say so plainly instead of a stack trace. */
export function notConfigured(err: unknown) {
  const msg = err instanceof Error ? err.message : String(err);
  if (/GATE_DEVICE_MASTER_KEY/.test(msg)) {
    return NextResponse.json({ success: false, code: "NOT_CONFIGURED", error: "Bus readers are not configured on the server yet (device key)." }, { status: 503, headers: NO_STORE });
  }
  return null;
}
