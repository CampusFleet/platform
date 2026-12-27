/**
 * Central API access table, enforced by src/middleware.ts for every /api/* request.
 *
 * Previously middleware let all /api routes through and ~48 handlers had no
 * session check of their own. Now every API route requires a valid session
 * unless it is explicitly listed as public (with its own authentication,
 * e.g. webhook signatures, cron secret or device key). Role rules are matched
 * by longest prefix; handlers may still apply finer checks.
 *
 * Edge-runtime safe (no Node APIs).
 */

// One role, one portal: each rule lists the roles whose portal calls these routes (tools/portal-api-map.mjs
// prints the map). No role passes another role's rule.
export const SUPER_ADMIN = ["super_admin"] as const;
export const ADMIN = ["admin"] as const;
/** Transport admin and transport manager (their portals share the fleet screens). */
export const MANAGE = ["transport_admin", "transport_manager"] as const;
export const CREW = ["conductor", "driver"] as const;
export const STAFF = [...MANAGE, ...CREW] as const;
export const TEACHING = ["teacher"] as const;
/** Technical setup (src/lib/security/engineering.ts decides who may change it). */
export const ENGINEERING = [...MANAGE, "transport_engineer"] as const;

type Roles = readonly string[];

/** No session required. Each of these authenticates in its own handler. */
const PUBLIC_PREFIXES = [
  "/api/auth", // login/OTP/OAuth (handlers check session where needed)
  "/api/mobile/auth/", // mobile OTP verify / refresh / logout (verified in handler)
  "/api/webhooks/", // shared secret verified in handler
  "/api/cron/", // CRON_SECRET verified in handler
  "/api/photo-proxy", // allow-listed public image hosts only
  "/api/gate/captures", // per-device HMAC signature OR crew session, verified in handler
  "/api/gate/cabin", // single-camera cabin/MDVR ingest: x-device-key, HMAC signature, or crew session
  "/api/gate/heartbeat", // per-device HMAC signature, verified in handler
  "/api/client-errors", // browser error reports, also before sign-in; size and rate limited in handler
];

/** Public only for the given methods. */
const PUBLIC_METHOD_PATHS: Record<string, string[]> = {
  "/api/terms": ["GET"], // public Terms and Conditions (current, upcoming, history)
  "/api/students/verify": ["GET"], // public ID-card verification page (non-sensitive fields)
  "/api/inter-campus/rsvp": ["POST"], // opaque SHA-256 token verified & rate-limited in handler (GET page is read-only)
  "/api/ota/manifest": ["GET"], // phone apps' OTA update check before sign-in; public JS bundles, code-signed when configured
};

/** Device endpoints: session OR a valid x-device-key header. */
export const DEVICE_PATHS = ["/api/telematics/live", "/api/telematics/rfid"];

interface RoleRule {
  prefix: string;
  /** Roles for all methods unless `write` is given. */
  roles?: Roles;
  /** Roles required for non-GET methods (GET then only needs a session, or `roles` when both are given). */
  write?: Roles;
}

const ROLE_RULES: RoleRule[] = [
  // Super Admin portal (/super-admin) and admin portal (/admin).
  { prefix: "/api/super-admin", roles: SUPER_ADMIN },
  { prefix: "/api/admin", roles: [...ADMIN, ...SUPER_ADMIN] },
  // Accounts lists and role changes are also used by the transport admin; who may give which role is
  // checked in the handler (canChangeRole).
  { prefix: "/api/admin/users", roles: [...SUPER_ADMIN, ...ADMIN, "transport_admin"] },
  { prefix: "/api/admin/update-role", roles: [...SUPER_ADMIN, ...ADMIN, "transport_admin"] },
  { prefix: "/api/transport-admin/users", roles: [...SUPER_ADMIN, ...ADMIN, "transport_admin"] },
  { prefix: "/api/audit-logs", roles: [...SUPER_ADMIN, ...ADMIN, "transport_admin"] },
  // Developer portal: error inbox and bus device setup over USB (/api/developer/devices, docs/DEVICE_SETUP_SPLIT.md).
  { prefix: "/api/developer", roles: ["developer"] },
  // Engineer portal (/engineer): device status, switching RFID readers and door displays on or off, student cards.
  // Installing devices is the developer's (/api/developer/devices).
  { prefix: "/api/engineer", roles: ["transport_engineer"] },
  // Payroll is on the admin and transport admin portals.
  { prefix: "/api/staff/salary/admin", roles: [...ADMIN, "transport_admin"] },
  { prefix: "/api/staff/salary/profile", roles: [...STAFF, ...ADMIN] }, // own payout details
  { prefix: "/api/staff", roles: MANAGE },
  // Repairs: admin portal (register) and transport admin portal.
  { prefix: "/api/maintenance", roles: [...STAFF, ...ADMIN] },
  // Campus details: super admins create / delete, admins edit their campuses (checked in the handler).
  { prefix: "/api/campus", write: [...SUPER_ADMIN, ...ADMIN] },
  // Fee zones: admin portal (Zones) and transport admin portal (Billing).
  { prefix: "/api/zones", write: [...ADMIN, ...MANAGE] },
  // Transport portals.
  { prefix: "/api/gate/devices", roles: ENGINEERING },
  { prefix: "/api/gate/process", roles: MANAGE },
  { prefix: "/api/ops/stream", roles: [...STAFF] },
  { prefix: "/api/biometrics/evidence", roles: MANAGE },
  { prefix: "/api/biometrics/metrics", roles: MANAGE },
  { prefix: "/api/biometrics/calibration", roles: ["transport_admin"] },
  { prefix: "/api/merges", roles: MANAGE },
  { prefix: "/api/transport-manager", roles: MANAGE },
  // Recorder setup and the camera preview (live-url, mdvr-status) are engineering too; other bus monitor
  // routes still check isManageRole in their handlers.
  { prefix: "/api/transport-manager/buses", roles: ENGINEERING },
  { prefix: "/api/transport-manager/mdvr", roles: ENGINEERING },
  { prefix: "/api/transport-admin", roles: MANAGE },
  { prefix: "/api/transport-admin/fares", roles: ["transport_admin"] }, // Fees and payments → Fares and plans
  { prefix: "/api/transport-admin/wallet-refunds", roles: ["transport_admin"] }, // Fees and payments → Refunds
  { prefix: "/api/transport-admin/wallet-report", roles: ["transport_admin"] }, // Fees and payments → Wallet report / CSV
  { prefix: "/api/transport-admin/data-sources", roles: ["transport_engineer"] }, // engineer portal only
  // Shift form "Final boarding chart" advice (same roles as shift writes); fleet standby buses for the manager's Today's trips.
  { prefix: "/api/transport-admin/shifts", roles: MANAGE },
  { prefix: "/api/transport-manager/standby", roles: MANAGE },
  // Fuel: transport admin manages (own campus), super admin reads every campus (src/lib/fuel/access.ts).
  { prefix: "/api/transport-admin/fuel", roles: ["transport_admin", ...SUPER_ADMIN], write: ["transport_admin"] },
  // Fuel bill capture: driver of the bus today, transport admin or transport manager of its campus (src/lib/fuel/bills-server.ts).
  { prefix: "/api/fuel", roles: ["driver", "transport_admin", "transport_manager"] },
  // Transport manager's read-only fuel bills (list, photo) and sensor drops of the own campus (docs/FUEL_BILLS.md).
  { prefix: "/api/transport-manager/fuel", roles: ["transport_manager"], write: [] },
  // Student trust score (docs/STUDENT_TRUST.md): staff only, never students; super admin reads every campus.
  { prefix: "/api/trust", roles: ["transport_manager", "transport_admin", ...SUPER_ADMIN], write: ["transport_manager", "transport_admin"] },
  { prefix: "/api/transport-admin/trust-settings", roles: ["transport_admin", "transport_manager"], write: ["transport_admin"] },
  // Bus setup (cameras, seat marking, seat map, device ids): handlers decide who may change what.
  { prefix: "/api/transport-admin/buses", roles: ENGINEERING },
  { prefix: "/api/transport-admin/engineering", roles: ENGINEERING },
  { prefix: "/api/payments/approvals", write: MANAGE }, // GET is scoped to own rows in the handler
  { prefix: "/api/telematics/devices", roles: ENGINEERING },
  { prefix: "/api/telematics/rfid/map", roles: ENGINEERING },
  { prefix: "/api/telematics/rfid/latest-tap", roles: ENGINEERING },
  { prefix: "/api/telematics/rfid/students", roles: ENGINEERING },
  { prefix: "/api/dispatch/halt-requests", write: [...STAFF, "student", "teacher"] },
  { prefix: "/api/dispatch", roles: STAFF },
  { prefix: "/api/boarding/scan", roles: STAFF },
  // Conductor's live check-in QR: crew of that bus today or a manager of its campus (checked in the handler).
  { prefix: "/api/boarding/rolling-token", roles: [...CREW, "transport_manager"] },
  // Campus check-in QR and its live list: the transport manager's own campus (docs/BOARDING_LAYERS.md).
  { prefix: "/api/boarding/campus-token", roles: ["transport_manager"] },
  { prefix: "/api/transport-manager/campus-check-ins", roles: ["transport_manager"] },
  // Student self check-in (session → students.id; own booking for the shift now only).
  { prefix: "/api/students/boarding-options", roles: ["student"] },
  { prefix: "/api/students/gps-check-in", roles: ["student"] },
  { prefix: "/api/students/board-self-service", roles: ["student"] },
  // Student links a new RFID card to themselves (session → students.id; docs/DEVICE_SETUP_SPLIT.md).
  { prefix: "/api/students/rfid-link", roles: ["student"] },
  // Bus pass colour of each second (conductor Scan button matches the students' passes).
  { prefix: "/api/boarding/pass-colours", roles: STAFF },
  { prefix: "/api/conductor", roles: STAFF },
  { prefix: "/api/students/roll-call", roles: ["student"] }, // own row only (session → students.id)
  { prefix: "/api/inter-campus/rsvp/mine", roles: ["student", "teacher"] }, // own RSVP invites only (session)
  // Fares F3–F5: the student's own plan, wallet and payment check (session → students.id).
  { prefix: "/api/students/plan", roles: ["student"] },
  { prefix: "/api/students/wallet", roles: ["student"] },
  { prefix: "/api/students/payments", roles: ["student"] },
  { prefix: "/api/crew", roles: STAFF },
  { prefix: "/api/biometrics/verify-gate", roles: STAFF },
  { prefix: "/api/teacher", roles: [...TEACHING, ...MANAGE] },
  { prefix: "/api/fleet/settings", write: ENGINEERING },
  { prefix: "/api/shifts", write: MANAGE },
  { prefix: "/api/stops", write: MANAGE },
  { prefix: "/api/rest-zones", write: MANAGE },
  { prefix: "/api/classes", write: [...MANAGE, "teacher"] },
];

export type ApiAccessDecision =
  | { kind: "public" }
  | { kind: "device" }
  | { kind: "session"; roles: Roles | null };

function matches(pathname: string, prefix: string) {
  return pathname === prefix || pathname.startsWith(prefix.endsWith("/") ? prefix : prefix + "/");
}

export function resolveApiAccess(pathname: string, method: string): ApiAccessDecision {
  if (PUBLIC_PREFIXES.some((p) => matches(pathname, p) || pathname.startsWith(p))) return { kind: "public" };
  const publicMethods = PUBLIC_METHOD_PATHS[pathname];
  if (publicMethods && publicMethods.includes(method)) return { kind: "public" };
  if (DEVICE_PATHS.includes(pathname)) return { kind: "device" };

  const rule = ROLE_RULES.filter((r) => matches(pathname, r.prefix)).sort((a, b) => b.prefix.length - a.prefix.length)[0];
  if (!rule) return { kind: "session", roles: null };
  const isRead = method === "GET" || method === "HEAD" || method === "OPTIONS";
  if (rule.roles) return { kind: "session", roles: !isRead && rule.write ? rule.write : rule.roles };
  return { kind: "session", roles: isRead ? null : rule.write || null };
}

/** Constant-time string compare usable in the edge runtime. */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
