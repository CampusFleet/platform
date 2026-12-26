import { NextRequest, NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/jwt";
import type { ServiceFailure } from "./service";
import { NOT_CONFIGURED_TEXT } from "./shared/api-types";

/** Door displays are the transport engineer portal only (one role, one portal). Middleware checks the same. */
export async function engineerSession(req: NextRequest) {
  const session = await getSessionFromRequest(req);
  return session && session.role === "transport_engineer" ? session : null;
}

export const NO_STORE = { "cache-control": "no-store" } as const;

export const forbidden = () => NextResponse.json({ success: false, error: "Forbidden." }, { status: 403, headers: NO_STORE });

export const badRequest = (error = "Invalid request.") => NextResponse.json({ success: false, code: "BAD_REQUEST", error }, { status: 400, headers: NO_STORE });

export const failure = (f: ServiceFailure) => NextResponse.json({ success: false, code: f.code, error: f.error }, { status: f.status, headers: NO_STORE });

/** The server has no BUS_DISPLAY_SECRET yet: say so plainly instead of a stack trace. */
export function notConfigured(err: unknown) {
  const msg = err instanceof Error ? err.message : String(err);
  if (/BUS_DISPLAY_SECRET/.test(msg)) {
    return NextResponse.json({ success: false, code: "NOT_CONFIGURED", error: NOT_CONFIGURED_TEXT }, { status: 503, headers: NO_STORE });
  }
  return null;
}
