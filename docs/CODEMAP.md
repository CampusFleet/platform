# CampusFleet code map

Read this before changing code. It says where every feature lives, which function does what,
which tables / Redis keys / services each feature touches, and the known traps.

- Last full survey: 2026-11-13, commit `f56debe` (after the Phase 0 cleanup).
- Keep it current: when you add, move or delete a route, page, lib export, table, Redis key or env var,
  update the matching section in the same commit. Run `node tools/gen-route-index.mjs` to regenerate
  `docs/ROUTES.md` (the exact list of pages and API routes).
- Each feature folder may also have its own `AGENTS.md` with local rules; the nearest one wins.

## Rebuild status (see the plan in the chat history / commit log)
| Phase | Status |
|---|---|
| 0. Dead code removal, security fixes | Done (`582cb5d`, `f56debe`) |
| 1. Shared UI components, Tailwind fixes, typed data layer | Done (`2a043c0`, `d03fc0a`) |
| 2. Student portal (single-page onboarding, commute, pass, radar, payments) | In progress: onboarding done |
| 3. Conductor + driver | Partly done (`175141f`) |
| 4. Transport admin / manager / admin (merge duplicate screens) | Planned |
| 5. Remove `src/lib/store/*` and the `/api/db` proxy | Done: replaced by `src/lib/client-store` + `GET /api/client-state` (§18) |

Native apps (phone + desktop, full parity with the web): plan, research and page-by-page checklist in `docs/NATIVE_APPS.md`.

## Decisions already made (do not reopen without a super admin)
- Keep Supabase + `supabase-js` (no Prisma). Add generated types; multi-write operations go in Postgres functions (`.rpc`).
- Keep all four boarding methods (Face ID, conductor scans signed QR pass, student scans bus/seat QR, RFID) behind one server-side policy (`transport_settings.validation_locks`). Screens must read the policy; never hard-code instructions for one method.
- **Platform policy (Dec 2026): the rotating QR pass is a permanent backup, not a switchable method.** Students can always open it (`/portal/qr/show`, "Show my backup pass" on `/portal/qr`); only staff scan it (`/api/boarding/scan`). `validation_locks.dynamicQr` is retired: `resolveValidationLocks` always returns `false` (stored values and legacy "ALL"/"DYNAMIC_QR" modes ignored), the Transit settings screen has no toggle for it (3 switchable checks: Face ID, RFID, Bus QR (ESP32 display or poster) = `staticQr`), `boardingWays` never lists it, and `pass-token` / `boarding/scan` / `/portal/qr/show` no longer check it. The type keeps the field for compatibility.
- Chat is on Postgres (migration 20261223); MongoDB is removed. Chat polls (no Realtime: our auth is custom).
- Live photo + Face ID are captured together on one screen; no photo upload.
- Rebuild in place, one portal at a time; folders move to `src/features/<domain>` as each portal is rebuilt.
- Code style: plain typed functions and React components, not classes. Route handlers stay thin: session → zod validate → service function → response.
- **Platform policy (Dec 2026): no primary campus.** `campuses.is_primary` is no longer read or written (the column stays). Screens pre-select the person's own campus, or the only campus; the onboarding and sign-in forms make the student pick when there are several. Saving a campus no longer moves or renames a terminal stop (that was hard-coded for Bhimtal); stops are edited in Corridors and stops. Super admins do not move buses between campuses.
- **Bus crew, Teachers on the bus and the Audit log are in the transport admin portal** (`/transport-admin/crew`, `/transport-admin/teachers`, `/transport-admin/audit`; the `/transport-manager/{crew,drivers,teachers,audit}` URLs redirect there). `/api/audit-logs` readers: super_admin, admin, transport_admin. The manager keeps one-run crew changes on the dispatch board.
- **Bus Data Sources are in the engineer portal only** (`/engineer/data-sources`; `/transport-admin/data-sources` removed and redirects there; `/api/transport-admin/data-sources` GET/PUT transport engineers only).
- **Shifts and trips** (transport admin hub card, `/transport-admin/trips` + `/transport-admin/shifts`): `filterStaffRaw` also keeps shifts used by a run in scope (a shift's `campus_id` can differ from its route's); `formatTime` reads "HH:MM:SS" and never returns "Invalid Date"; a run without a known shift shows "Booking time not set".
- **Transit settings are in the engineer portal only** (`/engineer/transit`; `/transport-admin/transit` removed and redirects there). `/api/fleet/settings` POST/DELETE and `settingsTargets` allow transport engineers only (no fallback for transport admins). Missing transport engineer warnings show on `/admin/users`. RFID / policy standby screens link to Transit settings only inside the engineer portal.
- **Platform policy (Dec 2026): one role, one portal.** Every role opens only its own portal (`PORTAL_OF_ROLE` in `src/lib/security/roles.ts`) and the APIs that portal calls; no role passes another role's checks (super_admin no longer passes admin checks; administrators no longer open the transport, crew, teacher or student portals). Super admins use `/super-admin`. A campus without an administrator (on `/super-admin/accounts`) or without a transport admin / engineer (on `/admin/users`) shows a warning banner. See §2 "One role, one portal".

## Known open issues found during the survey (fix when touching the area)
- `src/lib/store/*`: whole-database client cache, cross-tab re-sync storm, 2.5 s "ready" race, fake defaults (fee 12000, ZONE_B). Deleted in Phase 5 (now `src/lib/client-store`, §18).

## Boarding chart (incoming / outgoing shifts)
Scheduling rules: cutoff = `shifts.booking_cutoff_minutes` (Transport Admin → Shifts, "Final Boarding Chart");
absent on the morning bus → evening seat kept only if the student confirms it before the cutoff.

| When (IST) | What | Where |
|---|---|---|
| 00:05 daily | Create today's trips | Vercel cron → `GET /api/cron/daily-rollover` → `executeDailyRollover` (`src/lib/daily-rollover.ts`) |
| every 5 min | Provisional chart: reservation for every paid student whose class has the shift today (until cutoff) | pg_cron `boarding-chart-tick` → `boarding_chart_tick()` |
| after shift end | Unboarded → `ABSENT`; unstarted trips → `COMPLETED` (`ended_by = 'AUTO_SCHEDULE'`); `IN_PROGRESS` trips → `COMPLETED` after +90 min grace | same (`20270110_close_past_trips.sql`) |
| morning absent | Evening reservation `needs_confirmation = true` → popup on My Commute | same; `OutgoingSeatPrompt.tsx`, `/api/students/outgoing-seat` |
| student answers | Keep (`rider_confirmed_at`) or release (`CANCELLED`, `RIDER_DECLINED`) | `respond_outgoing_seat()` RPC |
| departure − cutoff | Unconfirmed seats released (`NOT_CONFIRMED_AFTER_ABSENCE`); `trips.manifest_locked = true` | `boarding_chart_tick()` |

- Migration: `supabase/migrations/20261113d_boarding_chart.sql` (columns `bus_reservations.needs_confirmation`, `rider_confirmed_at`, `cancel_reason`).
- Re-running the tick is safe (unique `(student_id, shift_id, reservation_date)` + `ON CONFLICT DO NOTHING`).
- Pause the job: `select cron.alter_job((select jobid from cron.job where jobname='boarding-chart-tick'), active := false);`
- Known gap: rollover gives each bus one outgoing shift (rotation); students whose class uses the other outgoing shift on that route get no seat (docs/PLAN.md Phase 0.5).
- `GET /api/students/attendance` still creates a reservation for walk-ons; it now upserts with `ignoreDuplicates` (no duplicate-key errors).

## Crew duty (driver + conductor)
- Who works which trip: `trips.driver_id` / `trips.conductor_id` → `staff.id`; `staff.user_id` → `users.id`. Set by the transport manager (`/api/staff/assign-crew`, `TransportManagerCrewView`) or rollover. Crew cannot choose a bus.
- `src/lib/crew/duty.ts` (`orientDutyRouteForShift` flips `COMMUTER` stops so Campus Terminal is index 0 on `CAMPUS_TO_HOME` runs, including consolidated evening plans, without flipping `INTER_CAMPUS` shuttles)
  - `getCrewDuty(session, tripId?)`: today's trips for the crew member (managers: all), current trip, manifest, attendance, active departure alert, pending halt count.
  - `pickCurrentTrip(trips)`: running → next not ended → last.
  - `loadManifest(trip)`: `bus_reservations` for the trip (not cancelled) + `students_full` names/photos; sorted by stop order.
  - `canActOnTrip(session, tripId, role)`: own assignment or manager.
- Routes: `GET /api/crew/duty`, `POST /api/crew/trip` (START / SET_STOP / END, driver), `POST /api/crew/attendance` (BOARDED / ABSENT + optional seat, conductor → `crew_mark_attendance` RPC), `POST /api/crew/sos` (→ `vehicle_issues`). Middleware: `/api/crew` = STAFF.
- Pages: `/conductor/*` (`ConductorContext` on `/api/crew/duty`, 8 s poll), `/driver` (`DriverConsole.tsx`, 15 s poll, GPS via `telematicsService.broadcastLiveLocation`). Drivers are blocked from `/conductor`.
- Student access rule: `src/lib/student-access.ts` `getStudentAccess()` — used by `src/app/portal/layout.tsx` and `src/app/portal/onboarding/layout.tsx`.

---


## 0. Cross-cutting

### Middleware and resolveApiAccess (`src/middleware.ts`, `src/lib/security/api-access.ts`)

`middleware.ts` handles requests in this order:
1. **L94-101:** static files pass through (any path containing "." outside /api).
2. **L104-115:** 301 redirects `/staff/*` to `/transport-admin/*` and `/transport-head/*` to `/transport-manager/*`.
3. **L120-122:** `/api/auth/*` skips middleware entirely, so it gets no CSRF check and no `x-request-id`. This is deliberate, to keep Set-Cookie intact.
4. **L125-137:** CSRF check on POST/PUT/PATCH/DELETE under /api, done only when an `Origin` header is present. `isOriginAllowed` (L55-88) allows:
   - same host;
   - `NEXT_PUBLIC_APP_URL`;
   - any *.vercel.app → *.vercel.app pair;
   - localhost outside production.
5. **L140-141:** JWT read from cookie `COOKIE_NAME` and checked with `verifyToken` (`src/lib/jwt.ts`).
6. **L144-178:** /api calls `resolveApiAccess(pathname, method)`:
   - **public:** passes. The handler must authenticate.
   - **device:** passes if the request has `x-cf-device` plus `x-cf-signature`, or if `x-device-key` matches `TELEMATICS_DEVICE_KEY` (at least 32 chars, compared with `safeEqual`). Otherwise a session is needed: any role for GET/HEAD, STAFF only for writes.
   - **session:** returns 401 without a session and 403 if `roles` is set and doesn't include `session.role`.
   - All /api calls get an `x-request-id`.
7. **L181-195:** `/` and `/login` redirect a signed-in user to their portal (`getTargetRouteForRole`). Signed-out `/` goes to `/login`. The `/login` page and every protected page response get `Cache-Control: private, no-store` (`withNoStore`) so the browser's back/forward cache can't show them without these checks.
8. **L198-212:** protected page prefixes (`/portal`, `/admin`, `/transport-admin`, `/transport-manager`, `/driver`, `/conductor`, `/teacher`, `/chat`, `/super-admin`, `/engineer`, `/developer`) redirect to `/login?redirect=` and delete an invalid cookie. Legacy `/owner/*` permanently 308 redirects to `/super-admin/*`; `/admin/approvals` (older notifications) redirects to `/super-admin/approvals`. Legacy `session.role === "owner"` cookies are invalidated so users re-authenticate cleanly under `super_admin`.
9. **L215-219:** sets headers `x-user-id`, `x-user-email`, `x-user-role` and `x-request-id`.
10. **One role, one portal:** `canOpenPath(session.role, pathname)` (roles.ts); a page of another portal redirects to the role's home (`homeForRoleName`). Shared pages (`/chat`, `/login`, …) are open to everyone signed in.

`resolveApiAccess` (api-access.ts L93-104) checks in this order:
1. **`PUBLIC_PREFIXES` (L22-30):**
   - `/api/auth`
   - `/api/webhooks/`
   - `/api/cron/`
   - `/api/photo-proxy`
   - `/api/gate/captures`
   - `/api/gate/heartbeat`

   The test is `matches()` OR a raw `startsWith`, so `/api/authX` and `/api/gate/captures/[id]` also count as public.
2. **`PUBLIC_METHOD_PATHS`:** `GET /api/students/verify`.
3. **`DEVICE_PATHS` (L38):** exact match only, on `/api/telematics/live` and `/api/telematics/rfid`. Sub-paths such as `/rfid/map` and `/rfid/latest-tap` fall through to role rules.
4. **`ROLE_RULES` (L48-82):** the longest matching prefix wins. `roles` applies to all methods. `write` applies only to non-GET/HEAD/OPTIONS, so reads need just a session.
5. **No rule:** any signed-in role.

Role groups:
- `ADMIN` = admin
- `MANAGE` = admin, transport_admin, transport_manager
- `CREW` = conductor, driver
- `STAFF` = MANAGE + CREW
- `TEACHING` = teacher, admin

Handler helpers in `src/lib/security/actor.ts`:
- `isManageRole`, `isStaffRole`.
- `getOwnStudentId(userId)`: `students.id` for the user.
- `resolveActingStudentId(session, requested)`: staff may act on any student, everyone else only on themselves.

`src/lib/security/cron-auth.ts`: `isAuthorizedCron(req)` requires `Authorization: Bearer ${CRON_SECRET}`, compared with timingSafeEqual, and fails closed when the secret is unset.

### Student page-load request flow
1. **Middleware** checks the JWT, enforces the `/portal` guard and sets the `x-user-*` headers.
2. **`src/app/portal/layout.tsx`** (server):
   - calls `getSession()`;
   - reads `getCachedStudentProfile(userId)` (key `student:profile:{id}`), then `student:subscription:{userId}` and `student:photo:{userId}`;
   - on a cache miss, reads `supabaseAdmin.from("students_full")` (L41) and writes the subscription key (TTL 3600 s if subscribed, 5 s if not; L51) and the photo key (3600 s);
   - renders `ClientPortalLayout initialIsSubscribed initialPhotoUrl`.
3. **`src/app/portal/page.tsx`** (server):
   - L25-27: if `student:subscription:{userId}` is present, deletes `portal:student_row:{userId}`;
   - `getOrFetchWithCache` for `portal:student_row:{userId}`, `portal:shared_fleet_data` and `schedule:class:{class_id}:{dow}` (L30, 67, 114).
4. **`ClientPortalLayout.tsx`** (client):
   - imports `store` from `src/lib/client-store`;
   - subscribes with `store.subscribe` for user, students (own row only) and `isReady`; shows a spinner until the first `/api/client-state` answer;
   - polls `/api/boarding/roaming?studentId=` adaptively (25–30 s active booking, 60–90 s no booking / `ONBOARD_CONFIRMED` / trip ended or cancelled; paused when hidden, offline, or roll call is open; 5 s resume cooldown) via `src/lib/client/polling.ts`;
   - renders `UnifiedAppHeader`, `MobileBottomNav`, `SOSModal`, `AuthModal`, `BusDepartureAlertModal` and `ContactCrewModal`.
5. **Client cache bootstrap** (`src/lib/client-store/index.ts`, on module load in the browser): takes the user from `authService`, subscribes to it (user change → re-load, sign-out → clear), calls `GET /api/client-state` once, and re-loads on tab focus when the data is older than 60 s. No localStorage, no cross-tab broadcast, no realtime.

---

## 1. Auth / session

**Purpose:** OTP email login and Google OAuth, issuing a JWT cookie session.

**Pages:**
- `src/app/login/page.tsx`
- `src/app/auth/google-done/page.tsx`: last page of the Google popup; posts `{type:"google-done", next}` on BroadcastChannel `campusfleet-auth`, closes itself, or continues in place after 400 ms.
- `src/app/page.tsx`
- `src/components/auth/AuthModal.tsx`

**API routes** (all public at MW; handlers authenticate themselves):

| Route | Methods | What it does | Auth | Tables |
|---|---|---|---|---|
| /api/auth/send-otp | POST | Stores `auth_otp:{email}` (codeHash, 10 min expiry, 5 attempts; L45-56) and emails it | public | auth_otps |
| /api/auth/verify-otp | POST | Reads and deletes `auth_otp:{email}` (L55-62), creates or finds the user, sets the cookie | public | auth_otps |
| /api/auth/google | GET | Starts OAuth; `?mode=popup` puts `popup: true`; `?mode=mobile` (CampusFleet app), `?mode=staff` (CampusFleet Staff app) or `?mode=desktop` for native apps | public | none |
| /api/auth/google/callback | GET | Exchanges the code and sets the cookie. Popup → `/auth/google-done?next=`; mobile/desktop → 60 s Redis handoff code (`mobile:oauth:<code>`) + redirect to `campusfleet://auth/callback`, `campusfleet-staff://auth/callback` or `campusfleet-desktop://auth/callback` (`NATIVE_CALLBACK`) | public | none |
| /api/mobile/auth/google/native | POST | Phone apps' native Google sign-in (Android account picker): `{ idToken, deviceLabel? }` → `verifyGoogleIdToken` (`src/lib/mobile/google-id-token.ts`: Google JWKS signature, issuer, audience ∈ `GOOGLE_CLIENT_ID` + optional `GOOGLE_NATIVE_CLIENT_IDS`, expiry, `email_verified`) → `findOrCreateUser` → `issueMobileSession` (same session as OTP / browser flow). Errors carry `code` (`wrong_audience` logs the token audience project number), so the app shows the exact setup problem. Tests `src/test/google-id-token.test.ts` | public | none |
| /api/mobile/auth/google/exchange | POST | Atomically consumes `mobile:oauth:<code>` via `redis.getdel` and issues mobile access JWT + rotating 30-day refresh token | public (one-time Redis code) | users, mobile_refresh_tokens |
| /api/auth/session | GET | Current user; caches role in `user:role:{id}` | H | users, students_full |
| /api/auth/logout | POST | Invalidates role, profile and photo caches; clears the cookie | H (verifyToken) | students |
| /api/auth/update-profile | POST | Updates profile fields | H | users, students |
| /api/auth/delete-account | DELETE | See §2 | H (verifyToken) | rpc delete_user_account |

**Lib:**
- `src/lib/jwt.ts`:
  - `signToken`: issues the JWT.
  - `verifyToken`: validates a token.
  - `getSessionFromRequest(req)`: session from a request.
  - `getSession()`: session via `cookies()`.
  - `createSessionCookie`, `clearSessionCookie`.
- `src/lib/account-service.ts`: `findOrCreateUser` (SUPER_ADMIN_EMAIL → `super_admin` while there is no `super_admin`; ADMIN_EMAIL → administrator on first sign-in).
- `src/lib/email.ts`: `sendOtpEmail` (GMAIL_USER, GMAIL_APP_PASSWORD, SMTP_PASS).
- `src/lib/auth-service.ts`: `authService`, the client singleton; `src/lib/client-store` takes the current user from it.
- `src/lib/clear-user-data.ts`: `clearClientUserData`.
- `src/lib/client/auth-navigation.ts`: `homeForRole`, `replaceLocation` (`location.replace`), `redirectIfSignedIn` (GET /api/auth/session → role home). Sign-in (OTP, Google start, AuthModal) and sign-out (header → `/login`, account deletion) all use `location.replace`, so the page being left is not in history. The login page also calls `redirectIfSignedIn` on mount and on `pageshow` with `persisted`. `startGoogleSignIn` opens Google in a popup so Google's account chooser never enters the app tab's history (a full redirect left it there, so Back from the portal showed it). The main tab waits for the BroadcastChannel message, with a session re-check on focus as backup. It falls back to a full redirect when the popup is blocked or in the installed app (standalone display mode). `safeNextPath` allows only same-site paths.

**Gotchas:**
- Never `router.push` into or out of an auth state: Back would return to `/login` (after sign-in) or a cached portal page (after sign-out). Use `replaceLocation`.
- Middleware skips /api/auth completely, so these routes get no x-request-id and no CSRF check (middleware.ts L120).
- `student-pass.ts` and `payroll-crypto.ts` fall back to JWT_SECRET for key material (env grep).

## 2. Users / accounts (including delete-account)

### Roles and who may give them (Dec 2026, migrations `20261215_roles.sql`, `20270121_rename_owner_to_super_admin.sql`)
- `src/lib/security/roles.ts` (edge/client/server-safe, tests `src/test/roles.test.ts`, `src/test/portal-access.test.ts`): `ALL_ROLES` (`super_admin`, `admin`, `transport_admin`, `transport_manager`, `transport_engineer`, `developer`, `teacher`, `driver`, `conductor`, `student`), `ROLE_LABELS`, `isAdminRole` (admin only), `roleSatisfies(role, allowed)` (= `allowed.includes(role)`; no role passes another's), `canGrantRole`, `grantableRoles`, `roleChoices(actor, current)` (the "Change role" menu), `canChangeRole` (never own account), `PORTAL_OF_ROLE`, `ALL_PORTALS`, `portalOfPath`, `canOpenPath`, `homeForRoleName`.
- Grants: `super_admin` → `super_admin`, `admin`, `developer` only (and Student, to take a top role away; then an administrator gives any other role); `admin` → `transport_engineer`, `transport_admin`, `transport_manager`, `teacher`, `driver`, `conductor`, `student`; `transport_admin` → `transport_manager`, `teacher`, `driver`, `conductor`, `student`; `transport_manager` → `driver`, `conductor`; others → none.
- **One role, one portal (Dec 2026).** Portals: `super_admin` `/super-admin`, `admin` `/admin`, `transport_admin` `/transport-admin`, `transport_manager` `/transport-manager`, `transport_engineer` `/engineer`, `developer` `/developer`, `teacher` `/teacher`, `driver` `/driver`, `conductor` `/conductor`, `student` `/portal`. Pages: middleware `canOpenPath`; layouts and pages check their own role only (driver / conductor pages no longer let staff in). API: `ROLE_RULES` in `src/lib/security/api-access.ts` list the roles whose portal calls each prefix (`node tools/portal-api-map.mjs` prints which portal reaches which API, following imports). Groups: `SUPER_ADMIN`, `ADMIN`, `MANAGE` (transport_admin + transport_manager), `CREW`, `STAFF` (MANAGE + CREW), `TEACHING` (teacher), `ENGINEERING` (MANAGE + engineer). `isManageRole` / `MANAGE_ROLES` = transport admin + manager; `ROUTE_BOARD_ROLES` = transport admin; `ENGINEERING_READ_ROLES` and the engineering fallback no longer include admin or super_admin. Admin-portal APIs: `/api/admin/*`, `/api/audit-logs` (`super_admin`, `admin`, `transport_admin`), `/api/maintenance/*`, `/api/zones` writes (own campuses, checked with `assertCampusAccess`; zone ids pass `isSafeId`), `/api/campus` PATCH (own campuses, primary unchanged), `/api/staff/salary/admin`, `/api/transport-admin/users` (invite). Super-Admin-portal APIs: `/api/super-admin/*`, `/api/admin/users`, `/api/admin/update-role`, `/api/transport-admin/users`, `/api/audit-logs`, `/api/campus` POST / PATCH / DELETE. Header apps menu: students get their tiles; everyone else "Your portal" + Messages; settings link = `<portal>/settings` (`/super-admin/settings`, `/engineer/settings`, `/developer/settings`). Transport admin got `/transport-admin/live` (same `LiveFleetTelematicsView`, `busPath={null}`); the manager portal lost its links to the transport admin desk (RFID cards, boarding mode link, `/transport-manager/bus-routes` redirect) and vice versa.
- **Super Admin portal `/super-admin`** (`src/app/super-admin`, `RolePortalShell`): hub; `/super-admin/campuses` (`StaffCampusesView`: add, edit and delete; no fee zones; data `src/lib/admin/campuses-page.ts` `loadCampusesPage`); `/super-admin/trips` (`SuperAdminInterCampusTripsView` + `src/lib/super-admin/inter-campus-trips.ts` + `inter-campus-allocator.ts` + `inter-campus-rsvp.ts` + `GET|POST /api/super-admin/trips` + `PATCH|DELETE /api/super-admin/trips/[tripId]`: riders-first occasional campus-to-campus shuttle trips with students and teachers including dotted teacher IDs via `isSafeEntityId`, multi-bus convoy auto-allocation with strict 100% capacity, tail right-sizing, round-robin teacher distribution, optional return trip, standard 30-min pre-departure RSVP cutoff, and cutoff convoy collapse, migrations `20270122`–`20270125`); `/super-admin/routes` (`SuperAdminInterCampusRoutesView` + `src/lib/super-admin/routes.ts` + `GET|PUT|DELETE /api/super-admin/routes`, super-admin-only management of `INTER_CAMPUS` routes across campuses with dual origin/destination pins); `/super-admin/accounts` (`AccountsServerPage portal="super_admin"`, shared with `/admin/users`; also assigns each administrator's single campus via `POST /api/super-admin/user-campus`); `/super-admin/audit`; `/super-admin/settings`; `/super-admin/help` (`src/lib/guides/super-admin.ts`, `GuideRole` `super_admin` v4). Legacy `/super-admin/approvals` and `/admin/approvals` permanently 308 redirect to `/super-admin/trips`. `/admin/zones` (`AdminZonesView`: fee zones and stops for the admin's single campus; `/admin/campuses` permanently 308 redirects here). Missing-role gaps (`DirectoryContext.gaps`: `super_admin` → campuses with no administrator; `admin` → campuses with no transport admin or transport engineer) show as warning banners on Accounts.
- `POST /api/admin/update-role` (atomic `change_user_role_and_campus` RPC, live DB role & campus, audit `USER_ROLE_CHANGED`/`USER_CAMPUS_SET`), `POST /api/super-admin/user-campus` (super-admin-only single-campus setter / transfer via `set_user_campus` RPC, audit `USER_CAMPUS_SET`), and `inviteUser` (`invite_user_scoped` RPC). `AdminStaffView` / `StaffUsersView` only offer grantable roles, show actor's campus read-only for admin/TA, offer "Assign to <campus>" for unassigned rows, and refresh cleanly from `/api/admin/users`.
- Portals: see "One role, one portal" above. `/engineer` (transport_engineer) and `/developer` (developer) use `RolePortalShell`, like `/super-admin`.
- First super admin: configure `SUPER_ADMIN_EMAIL` (server-only) or promote once in SQL Editor after applying `20270121_rename_owner_to_super_admin.sql`.
- **Single-campus ownership (Dec 2026, migration `20270111_single_campus_per_user.sql` + `20270121`):** replaces multi-campus `user_campuses` reads and removes `/admin/team`, `/super-admin/team`, `TeamView`, `lib/admin/team.ts`, and `/api/admin/team` (`user_campuses` table kept temporarily as rollback safety net). `super_admin` and `developer` have all campuses (`users.campus_id = NULL`); every other role has exactly one campus in `users.campus_id`. `super_admin` assigns each `admin`'s campus (and transfers already-assigned users via `POST /api/super-admin/user-campus`); `admin` and `transport_admin` automatically stamp their own campus on add (`invite_user_scoped`) or role change (`change_user_role_and_campus`) and may only modify same-campus or unassigned (`NULL`) users (fail closed when actor has no campus). Pure rules `src/lib/security/campus-rules.ts` (`CampusScope`, `isAllCampusRole`, `scopeAllows`, `scopeAllowsAny`, `campusTransferAllowed`, `canActorManageUserCampus`, tests `src/test/campus-scope.test.ts`); server `src/lib/security/campus-scope.ts` (`getCampusScope` — super_admin/developer all, else `users.campus_id`, Redis `campus-scope:<userId>` 60 s, always fails closed on lookup error; `getActorCampus`, `invalidateUserCampusCaches`, `assertCampusAccess`, `CampusAccessError` 403, `changeUserRoleAndCampus`, `setUserCampus`). `POST /api/auth/update-profile` locks self-setting `campus_id` to unassigned `student` accounts only (closes staff self-switch hole). `GET /api/auth/session` clears `campusId` when DB `campus_id` is `NULL`. `engineer-present:campus:<campusId>` cache replaces per-viewer `engineer-present:<userId>`.
- Guides for the new roles (O12): `GuideRole` adds `transport_engineer` (`src/lib/guides/engineer.ts`, `/engineer/help`) and `developer` (`developer.ts`, `/developer/help`); `helpHrefFor("super_admin")` → `/super-admin/help`. Admin guide v6 and super admin guide v4 (inter-campus trips replaced special-shift approvals). Tours: `developer-inbox-v1` (`src/lib/tours/developer.ts`: `dev-inbox-filters`, `dev-inbox-first`, `dev-inbox-refresh`), `engineer-hub-v1` (`src/lib/tours/engineer.ts`: `engineer-hub-modules`, via `EngineerHubTour` + `HubDashboardView tour`), linked from the guide tasks.
- Per-campus transit settings (Dec 2026): `src/lib/settings/campus-of.ts` (`campusOfBus`, `campusOfStudent`, `campusOfUser` — student row campus, else users.campus_id — `resolveCampus(hint)`; Redis `campus-of:<kind>:<id>` 5 min). `getAttendancePolicy(where?)` / `isBoardingMethodOn(method, where?)` read the campus row, else the shared default (Redis `policy:attendance:<campusId|default>`, 30 s; `invalidateAttendancePolicy(campusId?)` clears one campus, or all when the default changed). Callers pass where boarding happens: RFID (bus + student), bus face scan (user), board-self-service (user), rolling-token (bus), gate captures / cabin (device bus, checked after auth), heartbeat and gate processor (bus), Face ID required (student), portal / teacher / driver help layouts (user), conductor and driver (today's bus). `/api/students/attendance` and switch requests read the student's / target bus's campus settings; roll call lead time per bus campus. `/api/fleet/settings`: GET `?campusId=<id>|default` (no param = caller's own campus; staff get `targets`), POST `{ campusId, ...}` (first save copies the default into a campus row), DELETE `?campusId=` (back to the shared settings). `settingsTargets` (`src/lib/settings/settings-targets.ts`, rule `settings-rules.ts`, tests `src/test/settings-targets.test.ts`): engineers, and transport admins / managers while no engineer is appointed: their campuses, and the shared default only when they work on every campus (super_admin and admins have no transit settings, one role one portal). Screen (`StaffTransportSettingsView`): one campus → no picker ("Transit settings for <campus>"); several → picker of only those; someone on every campus also sees "Shared settings"; banner "uses its own / the shared settings", "Use the shared settings again".
- Transport engineer portal (O11): `/engineer` hub (`HubDashboardView`) with `/engineer/cameras` (`EngineerCamerasView` → `BusCamerasSheet`, incl. seat marking), `/engineer/data-sources` (`BusDataSourcesView`), `/engineer/esp32` (ESP32 readers + `GateDevicesPanel`), `/engineer/rfid` (`RfidCardIssuanceView`), `/engineer/transit` (`StaffTransportSettingsView readOnlyReason`). Same components as the transport admin desk. Data: `getHardwareDeskServerData` (now also for engineers, filtered to the caller's campuses). Access: `src/lib/security/engineering.ts` — read `canReadEngineering` (transport admin, manager, engineer); change `engineeringWriteDenied(session, fallbackRoles)`: engineer always; the fallback roles (transport admin, or + manager where they could before) only while none of their campuses has a transport engineer (Redis `engineer-present:<userId>` 60 s). Applied to `/api/fleet/settings` POST, data sources PUT, bus cameras PUT, seat marking PUT, seat map PUT, recorder setup (`mdvr-status` PUT), recorder link (`mdvr/devices` POST), `/api/telematics/devices` POST, `/api/telematics/rfid/map` POST, `/api/gate/devices` POST/DELETE; their GETs return `canEdit`. Middleware `ENGINEERING` role list for `/api/transport-admin/buses`, `/api/transport-admin/data-sources`, `/api/transport-manager/buses`, `/api/transport-manager/mdvr`, `/api/gate/devices`, `/api/telematics/devices`, `/api/telematics/rfid/map`, `/api/fleet/settings` writes (other bus-monitor handlers still require `isManageRole`). Bus PATCH: an engineer may change `gpsDeviceId` only. Tests `src/test/engineering-access.test.ts`.
- Developer error inbox (O7–O10, migration `20261219_error_inbox.sql`: `error_groups`, `error_events`, rpc `record_error_event(fp, event, store)` (group upsert + event, reopens a fixed group, returns isNew / reopened / lastHour / prevHour), rpc `cleanup_error_inbox()` (30 days; run daily from `/api/cron/biometric-retention`)).
  - Server capture: `src/instrumentation.ts` (`experimental.instrumentationHook` in next.config.mjs) → `src/lib/errors/server-capture.ts` wraps console: every `console.error` during a request (also Next's own uncaught route errors) is recorded with method / path / query / user / role / request id from headers that `src/middleware.ts` sets (`x-cf-path`, `x-cf-method`, `x-cf-query`, `x-user-id`, `x-user-role`, `x-request-id`; display only, never used for access) and that request's log lines (in-memory, 300 requests × 60 lines). Request bodies: `Request.prototype.json / text / formData` are wrapped so the body a handler read is kept with that request (files as name + size) and stored in `extra.body` after `redactValue` (shown as "Request body (secrets removed)"). `/api/auth/*` bypasses middleware, so it has no request id and no body capture. The recorder only uses `console.warn("[error-inbox] …")` so it never records itself.
  - Browser capture: `components/common/ErrorReporter.tsx` (root layout: `window.onerror`, unhandled rejections, own `/api/*` calls answering ≥ 500) and the existing `reportClientError` (error.tsx, MapBoundary; ≤ 10 per page load, each message once) → `POST /api/client-errors` (public now, 20 KB, 30/min per IP in Redis `err:client-rl:<ip>:<min>`).
  - `src/lib/errors/record.ts` `recordError` (waitUntil; `redact.ts` removes secret keys, JWT / Bearer / query secrets, images and long base64; `fingerprint.ts` groups by normalised message + first app frame + route pattern; ≤ 20 stored events per error per minute, Redis `err:rl:<fp>:<min>`; alerts via `alert-rules.ts` `shouldAlert` (new, reopened, ≥ 10/h and 5× the hour before; never ignored) → `DEV_ERROR` to developers, once an hour per error (`err:alerted:<fp>`), link `/developer?fp=`). `ERROR_INBOX_DEBUG=1` prints the event instead of storing it (local check). Tests `src/test/error-inbox.test.ts`.
  - Developer portal `/developer` (`ErrorInboxView`; `src/lib/errors/inbox.ts`; `GET|PATCH /api/developer/errors`, developer only): grouped errors with filters (open / fixed / ignored, server / browser, search, 30 days), roles hit, detail sheet per occurrence (request, query, status, who, campus, request id, deployment / region, browser, stack, server log lines, extras), Copy for a bug report, Mark fixed (reopens if it happens again), Ignore; audit `ERROR_STATUS_SET`.
- Occasional Campus-to-Campus trips & shift retirement (migrations `20270122_super_admin_inter_campus_trips.sql`, `20270123_inter_campus_return_date_and_overrides.sql`, `20270124_inter_campus_rsvp_and_email_outbox.sql`, `20270125_inter_campus_convoy.sql`, `20270126_inter_campus_edit_cancel_emails.sql`): deactivates `CAMPUS_TO_CAMPUS` and `is_special` shifts, retires `special_shift_allocations` approvals (`POST/DELETE /api/transport-admin/special-allocations` and `POST /api/super-admin/approvals` return `410 Gone`; `/api/shifts` enforces `HOME_TO_CAMPUS | CAMPUS_TO_HOME`, `is_special = false`, and `getCampusScope`), adds ad-hoc + convoy fields on `trips` (`trip_kind`, `origin_campus_id`, `destination_campus_id`, `departure_time`, `arrival_time`, `title`, `notes`, `return_trip_id`, `trip_group_id`, `trip_leg`, `convoy_index`, `convoy_size`, `hold_fleet_until_date`, `rsvp_required`, `rsvp_cutoff_at`, `rsvp_reminder_sent_at`, `rsvp_optimized_at`, `rsvp_optimization_note`, `override_mode`, `override_entries`, `created_by`), makes `shift_id` nullable on `bus_reservations` / `teacher_reservations` / `dynamic_route_plans`, adds `override_trip_group_id` + RSVP columns (`rsvp_status`, `rsvp_responded_at`, `rsvp_token_hash`, `rsvp_token_expires_at`) on `bus_reservations` / `teacher_reservations`, `trip_rider_overrides` ledger (RLS, `service_role`-only), and `notification_emails` durable paced outbox (RLS, `service_role`-only, templates `IC_INVITE`/`IC_REMINDER`/`IC_FINAL_BUS`/`IC_CANCELLED`/`IC_REMOVED`, AES-256-GCM token scrubbed on send/remove/cancel). `rsvpRequired` trips (default ON) always lock at the standard regular-trip cutoff (`departure_at - 30 min`, server-side only; no custom cutoff input), keep regular daily buses intact while `INVITED`, send scanner-safe Email (`GET /inter-campus/rsvp?t=...` read-only → `POST /api/inter-campus/rsvp` public token endpoint; `GET|POST /api/inter-campus/rsvp/mine` session-bound via `InterCampusInvitePrompt` on `CommuteHome`, `/portal/qr`, and `/portal/plan`; immediate `waitUntil` drain for ≤ 12 riders, else 20/tick @ 250 ms; teachers routed to `/teacher/commute`) + in-app + Web Push invites, override conflicting daily rides atomically on `ACCEPT` (auto-releasing `PER_TRIP` wallet holds via `cancel_reason = 'OVERRIDDEN_BY_INTER_CAMPUS'`), and run `sendInterCampusRsvpReminders` (2 h before departure when lead time ≥ 3 h + ops tally), `optimizeDueInterCampusTrips` (auto-cancel on 0 confirmed, collapse multi-bus convoys to 1 bus via `collapse_inter_campus_convoy()` when accepted riders fit, downsize single bus when ≥ 6 seats smaller or freeing a peak-route bus, assign seats + freeze `dynamic_route_plans`, notify each rider with their own bus), and `drainNotificationEmailOutbox` sequentially inside the 5-min `/api/cron/fleet-readiness` cron. `updateInterCampusTripRiders()` scopes edits strictly to the edited leg + paired return/outbound leg (never sibling convoy buses), sends `IC_INVITE` (+ fresh RSVP token, deferred override) to added/re-added riders, scrubs tokens + cancels pending invites + sends `IC_REMOVED` ("We regret to inform you") to removed riders. `cancelInterCampusTrip()` scrubs tokens, cancels pending invites first, and sends `IC_CANCELLED` emails to affected students and teachers. Multi-bus creation uses atomic `super_admin_create_inter_campus_convoy()` (strict sorted advisory locks, duplicate bus/rider guards, independent return convoy size support) with `selectInterCampusConvoy()` + `splitRidersAcrossBuses()`. Mandatory trips (`rsvpRequired = false`) override immediately. `ride.ts`, `teachers/ride.ts`, and `CommuteHome.tsx` render public `interCampusNotice` / away cards and `InterCampusInvitePrompt` (no `trip_id`/`trip_code`).
- Campus scope on staff data (O5): `loadStaffData({ session })` loads one cached copy and filters it with `filterStaffRaw` (`src/lib/security/campus-filter.ts`: campuses, routes incl. campus-to-campus, route stops, stops, students (+ no campus yet), classes, rest zones, buses, shifts, trips (route or bus), bookings (trip), users (assigned campus, else users.campus_id, else kept)); `getStaffServerData` and `getClientState` pass the session. `src/lib/security/campus-views.ts`: `scopedFleetPlan`, `scopedFleetLive`, `scopedBusDirectory`, `scopedBusDetail` (null = not found), `scopedDispatchBoard`, `checkFleetPlanAction`, `checkDispatchAction` (used by the bus-routes, crew, live, trips, buses pages and their APIs). `campus-scope.ts` also has `getCampusFleet` (`busOk` / `routeOk`), `busOutsideScope` (404 for every `/api/transport-*/buses/[busId]/*` route, data sources, recorder link, bus PATCH/DELETE), `studentIdsInScope` / `studentOutsideScope` (fee approvals list + decisions, student access, staff photo replace, booking cancel), `incidentOutsideScope`. Also scoped: `/api/staff/route-analytics`, `/api/merges` GET, incidents GET, teacher rides, `/api/admin/users`; new buses / routes get one of the caller's campuses; a route edit keeps its campus. `src/test/campus-scope-routes.test.ts` fails when a staff API route has no scope helper and is not in its `NOT_CAMPUS_DATA` list (with the reason). Ad-hoc `["admin","transport_admin","transport_manager"].includes(role)` checks became `isManageRole` (now transport admin + manager only). Not yet scoped: the RFID / ESP32 hardware desk loader (moves to the engineer portal, O11).
- Campus-owned fleet (migration `20261217_campus_owned_fleet.sql`): `buses.campus_id`, `shifts.campus_id` (filled: a bus takes its route's campus, else the primary campus), `transport_settings.campus_id` (NULL row = default for all campuses, at most one row per campus). `src/lib/settings/transport-settings.ts` `readTransportSettings(columns, campusId?)`: campus row, else the default row, else (before the migration) the only row; used by `server-policy.ts`, `/api/fleet/settings`, `/api/students/attendance`, `/api/students/switch-requests`, `roll-call.ts`. rpc `move_bus_to_campus` (migration 20261217 + 20270121) is no longer called: a bus stays on the campus its transport admin added it to.
- **Accounts directory (Dec 2026):** `/super-admin/accounts`, `/admin/users`, and `/transport-admin/system/users` all use `listDirectoryContext` (`src/lib/admin/user-directory.ts`; closed cross-campus leak on `/transport-admin/system/users`). Team pages `/super-admin/team` and `/admin/team` were removed (see single-campus ownership above).

**Purpose:** admin user management, role changes, notification preferences and self-deletion.

**Pages:**
- `src/app/admin/users/page.tsx` and `src/app/super-admin/accounts/page.tsx` (Accounts and roles, both `src/components/admin/AccountsServerPage.tsx`). Data: `src/lib/admin/user-directory.ts` `listDirectoryUsers` (campus per person: a student's onboarding campus, staff's assigned campuses, else `users.campus_id`; scoped like `/api/admin/users`) and `currentRoleOf` (the stored role; the page, `/api/admin/users` and `/api/admin/update-role` use it instead of the cookie's role, so a role changed since sign-in applies at once).
- `src/app/transport-admin/system/users/page.tsx` (`StaffUsersView`)
- `src/components/admin/AdminStaffView.tsx`
- `src/app/account-deleted/page.tsx`

**API routes:**

| Route | Methods | What it does | Auth | Tables |
|---|---|---|---|---|
| /api/admin/users | GET | List users of the caller's campuses (`listDirectoryUsers`) | MW ADMIN | users, user_campuses, campuses, students_full |
| /api/admin/update-role | POST | Change a user's role | MW ADMIN | users |
| /api/users/update-profile | POST | Update profile | H | users, students, students_full, staff |
| /api/users/notifications | GET, POST | Notification preferences | H | users |
| /api/auth/delete-account | DELETE | Self-delete (read, see below) | H | rpc delete_user_account |

`delete-account` steps:
1. Calls `rpc("delete_user_account",{p_user_id})` (L45).
2. Invalidates the role and profile caches and `student:photo:{userId}` (L59-61).
3. After the response, deletes public Blob URLs, keeping only those whose host matches the token's store, via `del()` with BLOB_READ_WRITE_TOKEN (L69), plus evidence keys via `deleteEvidence` (L70).
4. Clears the cookie (L77-86).

- **API:** `/api/super-admin/user-campus` (`POST`, `super_admin`-only via `SUPER_ADMIN` rule; calls `set_user_campus` RPC). `/api/admin/team` was removed.
- **DB:** migrations `20261113_delete_user_account_fn.sql`, `20261113b_delete_user_account_files.sql`, `20270111_single_campus_per_user.sql`.

**Tests:** `src/test/account-deletion.test.ts`.

## 3. Student profile and onboarding

**Purpose:** KYC (profile, ID, photo), home location, zone and stop selection, pass activation.

**Pages:**
- `src/app/portal/onboarding/page.tsx`: one page, three cards (details → home and pickup → live pass photo + Face ID), **no payment** (fares F4): "Save and continue" → `/portal/plan`. Loads campuses, classes and stop options from the server only; keeps a localStorage draft (no photo).
  Face ID is required while `validation_locks.faceId` is on: the page blocks "Save and continue" until Face ID is set up, and for the pass `POST /api/payments/razorpay/create-link` returns 409 `FACE_ID_REQUIRED` (`lib/face/status.ts`: `hasActiveFaceId`, `faceIdRequiredButMissing`). Components in `src/components/portal/onboarding/*`: `DetailsSection` (Student ID; class cascade course → branch → specialization → semester → section, all on the common `CustomDropdown`; specialization is always asked and pre-filled only when the branch has one; `formProblems` requires each step), `HomePickupSection` (address search, GPS, pin map, stop list), `LiveFaceCapture` (camera, see section 9), `OnboardingHeader`, `form.ts` (form type, `formProblems`, `phoneError`).
- `src/app/portal/settings/page.tsx`
- `src/components/portal/HomeStopSettings.tsx` (Settings home + stop, reuses `HomePickupSection`), `src/components/common/CommuterSeatPreferencesCard.tsx`
- `src/app/verify/student/page.tsx`: public ID verification.

**API routes:**

| Route | Methods | What it does | Auth | Tables |
|---|---|---|---|---|
| /api/students/me | GET | Own students_full row | H | students_full |
| /api/students/onboarding | GET, POST | GET campuses; POST saves details, class, home, stop (zone, fee, route resolved on the server) in one upsert | H (student) | students, students_full, users, v_classes_expanded, campuses |
| /api/students/ride | GET | Own ride today for the radar (bus number, shift, route stops with planned times, own stop, own conductor). No trip ids | H (student) | via `lib/students/ride` |
| /api/students/ride/live | GET | Trip status (shared Redis `trip:live:{tripId}`, 8 s + singleflight via `lib/trips/live-snapshot`), current stop, delay, boarded, bus GPS (Redis `telematics:bus:{busId}`), halt status (`private, no-store`) | H (student) | trips, bus_reservations |
| /api/students/ride/halt | POST | "Ask bus to wait" on the student's own trip (`lib/dispatch/halt`) | H (student) | students_full |
| /api/students/pickup-options | GET | Nearest stops for `lat,lng,campusId` with zone, fee, route. Read-only | H | via `lib/students/pickup` |
| /api/students/portrait | POST | Live pass photo without Face ID (no template); locked after payment | H (student) | users, students_full |
| /api/students/profile | POST | Upsert the student profile (Settings / store). Ignores `photoUrl` from students; never clears zone/stop/emergency contact when omitted | H | students, students_full, transit_zones, users |
| /api/students/home-location | GET, PUT | Settings: home pin + pickup stop via `lib/students/home.ts` (campus terminals excluded; `auto_assigned_stop_id` locked to chosen stop/route; `FREE` per-trip/expired unlocked, `PENDING_PAYMENT` locked, `ACTIVE_PASS` same-zone free / downgrade locked / higher zone returns `UPGRADE_REQUIRED`). Moves unlocked, unboarded regular bookings for today and future dates to the new route's trip/bus (avoids seat collisions); never books a new seat | H | students, students_full, bus_reservations, trips, audit_logs |
| /api/students/home-location/upgrade | GET, POST | Prorated mid-cycle zone upgrade from wallet (`lib/fares/zone-upgrade.ts`, migration `20270114`). `GET ?stopId=` returns server quote; `POST` requires `Idempotency-Key` and debits wallet atomically via `upgrade_zone_from_wallet` (rate-limited, higher-zone only, same campus, future rides only) | H | students, subscriptions, wallets, wallet_ledger, payment_submissions, subscription_zone_upgrades, audit_logs |
| /api/students/[id]/portrait | POST | Staff replace a student's pass photo (private store, audit log) | H (MANAGE) | students, users, audit_logs |
| /api/students/[id]/class | PATCH | Set the student's class | H | students, classes, audit_logs |
| /api/students/verify | GET | Non-sensitive ID-card check | public GET | students_full, routes, stops |
| /api/photo-proxy | GET | Proxies images from allow-listed hosts and *.public.blob.vercel-storage.com (L20-35) | public | none |

**Lib:**
- `src/lib/students/onboarding.ts`: `onboardingInput` (zod), `saveOnboarding`, `OnboardingError`. Every save requires `acceptTerms: true` and the `termsVersion` in force; acceptance is written to `terms_acceptances` (source ONBOARDING) before the student row, so no account exists without it. The onboarding page (web and mobile) loads the version from `GET /api/terms` and blocks every save, including the camera steps, until the Terms checkbox is ticked.
- **Terms and Conditions** (migration `20270127_terms_versions.sql`):
  - `src/lib/terms.ts` (client-safe): `TERMS_MIN_NOTICE_DAYS` (7), `pickVersions`, `computeTermsStatus`, `publishTermsInput`, `noticeError`, `versionLabel` (`TERMS-YYYY-MM-DD`). `src/lib/terms-server.ts`: `listTermsVersions`, `loadPublicTerms`, `getTermsStatus`, `acceptTerms` (only the version in force or the scheduled one), `publishTerms` / `cancelScheduledTerms` (Postgres functions `publish_terms_version` / `cancel_terms_version`, one transaction each), `renderTermsUpdateEmail`, `termsContactEmail` (env `TERMS_CONTACT_EMAIL`, falls back to `GMAIL_USER`).
  - Tables: `terms_versions` (never deleted; `cancelled_at` for cancelled updates), `terms_acceptances` (user, version, time, source ONBOARDING/PROMPT, user agent; CASCADE on user delete).
  - Publishing queues one `TERMS_UPDATE` email per user in `notification_emails`; `drainNotificationEmailOutbox` (fleet-readiness cron, every 5 min, 20 per run) sends them. Cancelling stops unsent ones.
  - Pages: public `/terms` (`?v=` for any version, upcoming notice, version history), `/super-admin/terms` (`SuperAdminTermsView`). Prompt: `src/components/common/TermsGate.tsx` in the root layout (blocking dialog when the version in force is not accepted: accept, delete account via `src/lib/delete-account-client.ts`, or contact; dismissible banner for a scheduled update). Mobile: `src/components/TermsGate.tsx`, `src/features/shared/terms.ts`.
- `src/lib/students/pickup.ts`: `rankPickupStops` (pure), `resolveZone`, `defaultPickup`, `loadPickupCatalog` (Redis `onboarding:pickup-catalog:v1`, 120 s), `findPickupOptions`, `resolveChosenPickup`. Zone/fee only from the stop's own zone; stops on no active route cannot be chosen; stops without `campus_id` count for a campus within 60 km.
- `src/lib/students/portrait.ts`: `savePortrait`, `portraitKeyFromUrl`, `isPortraitLocked`, `PortraitLockedError`. Deletes the previous portrait blob.
- `src/lib/onboarding-cache.ts`: `getOnboardingDraftKey`, `saveOnboardingDraft`, `loadOnboardingDraft`, `clearOnboardingDraft` (client draft storage).
- `src/components/portal/CommuteHome.tsx` (My Commute), `StudentCrewSheet.tsx` (header contact sheet).
- `src/lib/students/seating.ts`: `assignTripSeats(tripId, busId)` gives chart passengers a final seat (`chosen_seat`) using row/position/partner preferences, front `teacher_seats_count` seats used for students only when the rest is full; called from `loadManifest` (conductor poll) and the student ride build. Unique index `uq_bus_reservations_trip_seat` prevents double seats.
- `src/components/portal/SeatPreferencesSettings.tsx`: Settings row/window/aisle + mutual seat partner by university ID.
- `src/components/portal/ShiftPreferencesSettings.tsx`: Settings preferred incoming/outgoing shift. Student picks an earlier pick-up or later drop-off; validated against teacher default. Route: `/api/students/shift-preferences` (GET eligible shifts + current prefs, PUT save). DB: `students.preferred_incoming_shift_id` / `preferred_outgoing_shift_id` (migration 20261123). `boarding_chart_tick` creates a reservation on the preferred shift when a trip exists. `loadRouteShiftDemand` also adds preferred shifts to the demand so the rollover creates trips for them.
- Crash reporting: `src/app/error.tsx`, `src/app/global-error.tsx` and `components/maps/MapBoundary.tsx` call `lib/client/report-error.ts` → `POST /api/client-errors`, which only logs `[client-error] {...}` to the server log (read with `vercel logs`).
- `src/lib/teachers/ride.ts`: `getTeacherRideSettings`, `saveTeacherRideSettings`, `getTeacherRide`, `getTeacherRideLive` (Redis `teacher-ride:{userId}`, 20 s). Tables `teacher_rides`, `teacher_reservations`; function `teacher_chart_tick()`; trigger `check_trip_seat_unique` (one seat per trip across `bus_reservations` and `teacher_reservations`).
- Routes: `/api/teacher/ride-settings` (GET, PUT), `/api/teacher/ride`, `/api/teacher/ride/live`. Page `src/app/teacher/commute/page.tsx` renders `CommuteHome audience="teacher"`.
- `src/lib/admin/fleet.ts`: buses (`createBus`, `updateBus`, `deleteBus` retires if history), routes (`saveRoute`, `deleteRoute` via RPCs, migration 20261116), special-shift allocations. Routes `/api/transport-admin/{buses,routes,special-allocations}` (MANAGE).
- `src/lib/manager/dispatch.ts`: `getDispatchBoard(date)`, `runDispatchAction` → `/api/transport-manager/dispatch` (GET board, POST UPDATE/ADD/CANCEL); RPCs in migration 20261115.
- `src/lib/manager/fleet-live.ts`: `getFleetLive` → `GET /api/transport-manager/fleet-live`; page `/transport-manager/live` (`LiveFleetTelematicsView`).
- `POST /api/students/sos`: rider SOS → `vehicle_issues` (CRITICAL) + notifications to managers and the trip conductor.
- `src/lib/trip-planner.ts`: `planTrips` (pure; used by `daily-rollover.ts`).
- `src/lib/students/ride.ts`: `getDayOff` (Redis `schedule:class:{classId}:{DAY}`), `getRideInternal` (Redis `ride:v2:{userId}`, 20 s; holds tripId server-side), `getPublicRide`, `getRideLive`.
- `src/lib/dispatch/halt.ts`: `haltKey`, `getHaltRequest`, `createHaltRequest` (Redis `halt_request:{tripId}:{studentId}`, 15 min).
- `src/lib/students/home.ts`: `getHomeSettings`, `updateHome`, `rehomeReservationsOnRouteChange` (also called from `upgradeZoneFromWallet`), `resolveZoneState`, `HomeUpdateError`.
- `src/lib/fares/zone-upgrade.ts`: `computeProratedUpgradePaise`, `quoteZoneUpgrade`, `upgradeZoneFromWallet`.
- Migrations `20270113_student_stop_route_guard.sql` (`trg_check_student_stop_on_route` prevents student rows saving stops off `primary_route_id`) and `20270114_zone_upgrade_from_wallet.sql` (`subscription_zone_upgrades`, `wallet_ledger` kind `ZONE_UPGRADE`, `students_full` subtracts active `waived_prior_paise`, `zone_upgrade_quote`, `upgrade_zone_from_wallet`). `POST /api/students/profile` and `POST /api/auth/update-profile` no longer allow existing students to overwrite stop/zone/autoAssignedStopId or `users.role`.
- `src/lib/students/fees.ts`: `getSemesterFee` (zone fee, else total_fee_due, else null). Used by the payments page and create-link.
- `src/lib/subscription-utils.ts`: `isStudentSubscriptionActive`, `getSubscriptionRemainingDays`, `getSubscriptionStatusLabel`.
- `src/lib/image-utils.ts`: `getSafePhotoUrl`.
- `src/lib/security/student-scope.ts`: `STUDENT_ADMIN_ROLES`, `resolveStudentScope`.

**Note:** `store.updateStudentProfile` was removed (it wrote defaults like ZONE_B / 12000 and wrote users/students directly through the db proxy). Settings saves through `/api/users/update-profile` and refreshes the cache with `store.applyServerStudent` (local only).

## 4. Academics / classes

**Purpose:** academic hierarchy (course, branch, specialization, section), classes, class teachers and class shift schedules.

**Pages:**
- `src/app/transport-admin/classes/page.tsx` (`StaffClassesView`)
- `src/app/transport-admin/academics/students/page.tsx` (`StaffStudentsView`). Students whose `suspended_reason = 'NOT_A_STUDENT'` (staff accounts, migration `20261210`) are not listed: the page loads their ids with `fetchNotAStudentIds()` (none before the migration) and passes `hiddenStudentIds` to the view, which also filters the client-store list.
- `src/app/teacher/*`: `TeacherHubDashboard`, `TeacherScheduleShiftView`, `TeacherAttendanceView`, `TeacherCommuteView`, `TeacherGatePassesView`.

**API routes:**

| Route | Methods | What it does | Auth | Tables |
|---|---|---|---|---|
| /api/academic/cascade | GET, POST | Cascading academic lookups | session only, no rule, no H check | academic_courses, academic_branches, academic_specializations, academic_sections, v_classes_expanded |
| /api/classes | GET, POST | List and create classes | MW write MANAGE+teacher | classes, academic_sections, campuses, class_teachers, students, v_classes_expanded, audit_logs |
| /api/classes/[id] | GET, PATCH, DELETE | One class | MW write + H | classes, class_teachers, class_shift_schedules, students, students_full, v_classes_expanded, audit_logs |
| /api/classes/[id]/teachers | GET, POST, DELETE | Assign class teachers | MW write MANAGE+teacher, no H | class_teachers, users, audit_logs |
| /api/classes/teachers | GET | List teacher users | session | users |
| /api/teacher/schedule-shift | GET, POST | Teacher sets class shift schedule and demand | MW TEACHING+TA+TM | class_shift_schedules, class_teachers, shift_demands, shifts, students, v_classes_expanded |
| /api/teacher/today-arrivals | GET | Arrivals for the teacher's classes | same | attendance_records, buses, class_teachers, students_full, trips |
| /api/teacher/early-departures | GET, PATCH | Leave-early requests of the teacher's own classes (managers: all); PATCH `{requestId, status, remarks}` → rpc `review_early_departure`. See "Leave early" | same | early_departure_requests, class_teachers, rpc review_early_departure |

**Gotchas:**
- `/api/academic/cascade` POST has no role rule and the grep found no session check in the handler. Check whether POST writes.
- Any teacher can POST or DELETE on `/api/classes/[id]/teachers` for any class, because only the middleware write rule applies.

## 5. Payments (Razorpay links, approvals, receipts)

**Purpose:** semester fee payment through Razorpay payment links (no webhook); verify-link, the student payment sync and the reconcile cron approve it and activate the subscription. No manual approval (Dec 2026): `/transport-admin/billing` has Ledger (with a "Needs attention" list of Razorpay payments not approved, each with "Check with Razorpay") and Zones and fees; `/transport-admin/billing/approvals` redirects there.

**Pages:**
- `src/app/portal/payments/page.tsx` (`PortalPaymentsView`; students without a pass go to the wallet, the plan choice or onboarding)
- `src/app/portal/plan/page.tsx` (`PortalPlanView`) and `src/app/portal/wallet/page.tsx` (`PortalWalletView`): see "Per-trip fares and the wallet" below.
- `src/app/transport-admin/billing/page.tsx` (`StaffBillingView`)

**API routes:**

| Route | Methods | What it does | Auth | Tables |
|---|---|---|---|---|
| /api/payments/razorpay/create-link | POST | Razorpay payment link. Student from the session (`resolveActingStudentId`). Default: semester pass (server fee, refused when the campus turned the pass off, Face ID required). `purpose: WALLET_TOPUP` + `amountRupees` (₹50–₹5000, own wallet, per trip on). `purpose: RIDE_PAYMENT`: exactly `pendingRideFor().shortPaise`, refused after the cutoff, `expire_by` = cutoff when ≥ 16 min away. `purpose: PASS_TOPUP`: the part of the pass the wallet cannot cover (`getPassQuote().payNowPaise`). Notes: `studentId`, `userId`, `purpose`, `reservationId` (ride). Records the link in `payment_links` | H | students_full, transit_zones, fare_settings, fare_holds, payment_links |
| /api/payments/razorpay/verify-link | POST | Return from Razorpay: checks the callback signature, fetches the link from Razorpay, only the payer (or staff) may confirm; `confirmLink` → pass recorded + activated, or wallet credited. Returns `{purpose, amountPaise, activated, ride}` | H | payment_submissions, subscriptions, wallets, wallet_ledger, wallet_topups, fare_holds, payment_links |
| /api/payments/approvals | GET, POST | GET returns own rows (scoped in handler); POST `REVERIFY_RAZORPAY` only (manual approve / reject removed, Dec 2026): asks `v1/payments/{id}`, on capture marks APPROVED, activates the pass when fully paid (`activateIfFullyPaid`), audit `PAYMENT_REVERIFIED`; nothing is approved without Razorpay confirming | MW write MANAGE | payment_submissions, payment_submissions_full, students, students_full, subscription_plans, subscriptions, notifications, audit_logs |
| /api/cron/reconcile-payments | GET | Backup for payments nobody confirmed: every captured Razorpay payment of the last 48 h (all pages, max 20 × 100), `notes.studentId` must pass `isSafeId`, then `confirmPayment` (pass / top-up / ride). Called every 10 min by pg_cron + pg_net (`trigger_reconcile_payments`, migration 20261222; Vercel Hobby crons are daily only) | CRON_SECRET | payment_submissions, subscriptions, wallets, wallet_ledger, wallet_topups, audit_logs |
| /api/students/payments/sync | POST | Quiet check when Plan, Wallet or Commute opens: the student's own `payment_links` (CREATED, last 7 days, max 10) asked at Razorpay, paid ones confirmed. Once per 30 s per student (Redis `payments:sync:<studentId>`) | student | payment_links (+ as confirmPayment) |

**Lib:**
- `src/lib/redis.ts`: `markStudentSubscriptionActiveInCache`.
- `src/lib/payments/razorpay.ts` (server): **payment links only, no webhook** (the webhook route was deleted in Dec 2026: it turned any captured payment into a pass, used `total_fee_due`, inserted duplicate subscriptions). `purposeOf(notes)`, `razorpayKeys`, `razorpayAuthHeader`, `fetchPaymentLink`, `recordPaymentLink`, `recordPassPayment` (one `payment_submissions` row per payment id, pass activated when approved total ≥ `getSemesterFee`, no duplicate subscription), `confirmPayment`, `confirmLink`, `syncStudentPayments`.
- `src/components/portal/payments/usePayments.ts` (client): `useRazorpayReturn`, `usePaymentSync`, `startPayment`, `paymentMessage`.
- `src/lib/subscription-utils.ts` (see §3).

**DB views:** `payment_submissions_full`. Migrations: `20260919_multi_receipt_payment.sql`, `20261102_payment_submissions_full_view.sql`.

**Env:** RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, NEXT_PUBLIC_RAZORPAY_KEY_ID, BLOB_READ_WRITE_TOKEN. (RAZORPAY_WEBHOOK_SECRET is no longer used.)

**Note:** `/api/payments/upload-receipt` (public Blob) was deleted; pass photos are stored privately via `lib/students/portrait.ts`.

### Per-trip fares and the wallet (Dec 2026, migration `20261220_fares_wallet.sql`; plan in `docs/PLAN.md` → "Fares")
- **Fare (Jan 2027, migrations `20270128_zone_trip_fares.sql`, `20270129_zone_trip_fare_pricing.sql`)** = the per-trip fare of the student's zone: `transit_zones.per_trip_fare_paise` of `students.zone_id` (the zone that also sets the semester pass), zone active. One ride, one direction; every stop in a zone costs the same, whichever bus. NULL = not set: pay per trip is not available to students in that zone (never a default price). SQL `ride_fare(student, route)` (same signature; `distance_m` is still the stop's `route_stops.distance_to_campus_m` on that route, kept in `fare_holds.distance_m` for history). Pure TS: `src/lib/fares/zone-fare.ts` (`zoneTripFarePaise`, `studentTripFarePaise`, `perTripAvailability`, `campusHasZoneFare`, `perTripFareLabel`). Money is in paise everywhere.
- **Deprecated (kept, unused, no DROP):** `fare_settings.base_fare_paise`, `per_km_paise`, `min_fare_paise`, `round_to_paise` and SQL `fare_for()` (the old distance formula, before 20270129: max(minimum, base + km × per-km) rounded up). `route_stops.distance_to_campus_m` no longer prices rides.
- **Who pays per trip:** `student_pays_per_trip(id)`: `students.billing_mode = 'PER_TRIP'`, the campus's `fare_settings.per_trip_enabled`, a per-trip fare on the student's active zone (since 20270129), and no valid semester pass (same rule as `isSubscriptionRowActive`). No `fare_settings` row = semester pass only. TS mirrors: `getPlanOptions().perTripEnabled`, `getStudentAccess().paysPerTrip` (`walletEnabled` stays campus-level so the wallet and refunds stay reachable), the rollover demand in `daily-rollover.ts`. Pre-flight query for PER_TRIP students in a zone without a fare: top of `20270129_zone_trip_fare_pricing.sql`.
- **Tables:** `fare_settings` (per campus), `wallets` (balance + held), `wallet_ledger` (append-only, one row per change), `wallet_topups` (one per Razorpay payment; refunded amount), `fare_holds` (one per reservation: HELD / CHARGED / RELEASED / UNPAID + `owed`), `wallet_refund_requests`. Columns: `route_stops.distance_to_campus_m`, `students.billing_mode`, `students.auto_book_rides`. New `assigned_by` value `PAID_RIDE`.
- **Charging is done by triggers on `bus_reservations`** (covers every boarding path):
  - BEFORE INSERT `fare_check`: a `PAID_RIDE` without a known fare is refused. Since migration 20261222 automatic assignments (`AI_AUTO` / `SHIFT_PREF`) are made for per-trip students too (before: skipped).
  - AFTER INSERT `fare_hold` → `_fare_open`: holds the fare; charges at once if inserted already boarded. Without enough money a `PAID_RIDE` raises `INSUFFICIENT_BALANCE`; any other row (crew, camera, self-service boarding, early run) is kept and the fare becomes UNPAID.
  - AFTER UPDATE OF status `fare_settle`: charge on BOARDED / ALIGHTED / ABSENT (no-show pays), or on CANCELLED with `cancel_reason = 'STUDENT_CANCELLED'` after the shift's booking cutoff; release on any other cancel / SWITCHED; a cancelled booking that comes back (re-booked, re-homed) is held again unless it was already charged.
  - AFTER DELETE: releases.
- **Fare on the home route (Jan 2027, migration `20270101_fare_home_route.sql`):** `_fare_open` and `trg_fare_check` ask `ride_fare` on `student_home_route(student)` (primary route, else the route of their stop), never on the run's route, so moving a rider to another, merged or combined run never changes or removes the fare. `/api/merges` no longer marks riders without a morning boarding ABSENT (that charged a no-show); the chart's `needs_confirmation` handles them.
- **Dues:** UNPAID + owed fares (`wallet_dues`). `credit_wallet` pays them first (`_settle_dues`); bookings and refunds count them against the free balance.
- **RPCs (service_role only):** `credit_wallet(student, payment_id, amount, purpose)` (idempotent per payment), `book_paid_ride(student, trip)` (checks cutoff, stop on route, capacity, balance; returns `{ok, code, error, farePaise}`), `request_wallet_refund`, `reject_wallet_refund`, `complete_wallet_refund(actor, role, id, parts, error)`, `auto_book_paid_rides(now)`.
- **Lib:** `src/lib/fares/fare.ts` (pure: `formatRupees`, `rupeesToPaise`, `stopDistancesToCampus`; `computeFare` removed in Jan 2027), `src/lib/fares/zone-fare.ts` (pure, client-safe zone fare rules and form helpers, see "Fare" above), `src/lib/fares/stop-distances.ts` `computeRouteStopDistances(routeId)` (road data only, history; called by `saveRoute`, whose response includes `distances`).
- **Fares and plans (F2):** Fees and payments → tab "Fares and plans" (`src/components/transport-admin/billing/BillingFares.tsx`): per campus the semester pass / pay per trip switches, and "Per-trip fare by zone": every zone of the campus with its fare (or a "Not set" badge, "Inactive" badge), edited inline (`ZoneFareRow`, saves via `PATCH /api/zones/[id] { perTripFareRupees }`, empty = clear). The base / per-km / minimum / round-to fields, the distance preview and "Work out distances" were removed in Jan 2027. `src/lib/fares/settings.ts`: `getFares` → `{ ready, campuses, settings: { campusId, subscriptionEnabled, perTripEnabled, updatedAt, saved }, zones: { [campusId]: { id, code, name, isActive, perTripFarePaise }[] }, routes: {} }` (`routes` always empty, kept for app builds before Jan 2027), `saveFares` (zod `fareInput` = `campusId`, `subscriptionEnabled`, `perTripEnabled`; one way to pay must stay on; `checkFareSave`: pay per trip needs ≥ 1 active zone of the campus with a fare, else 409; old rate fields sent by older apps are ignored; audit `FARE_SETTINGS_SET`), `recalcDistances` (audit `FARE_DISTANCES_RECALCULATED`; no longer used by the web screen, kept for `POST { action: "RECALC" }` from older app builds). Google Routes omits `distanceMeters` for a 0 m leg (route ending at the campus terminal); `road-distance.ts` reads it as 0 and `computeRouteStopDistances` refuses non-finite values. `GET|PUT|POST /api/transport-admin/fares` (transport admin, own campuses). Before migration 20261220: "Database update needed".
- **Auto-assignment and payment pending (F5, migration `20261222_per_trip_auto_assign.sql`):** per-trip students are assigned like everyone else (no "Book" button). Wallet balance covers the fare → HELD. Otherwise the ride is *payment pending* (fare_holds UNPAID, not owed; trigger `fare_pending_notify` → notification "Pay ₹X before HH:MM"). `release_unpaid_rides()` (pg_cron `release-unpaid-rides`, every 5 min) cancels pending rides at the cutoff with `cancel_reason = 'UNPAID_AT_CUTOFF'` (released, nothing charged, notification). A payment after that stays in the wallet. Table `payment_links` (every link the app creates). pg_cron `reconcile-payments` every 10 min (`trigger_reconcile_payments`, Vault `campusfleet_url` / `cron_secret`).
- **Pending rides are hidden:** `src/lib/fares/pending-ride.ts` (`pendingRideFor` → shift, date, time, fare, `shortPaise`, cutoff; `pendingReservationIds`; `toPublicPending` drops the reservation id; `reservationFareStatus`). Used by `lib/students/ride.ts` (`PublicRide.paymentPending`; a pending reservation is never the ride, so no bus, seat, conductor, stops or live position), `/api/students/pass-token` (no bus on the pass), `/api/students/attendance` GET (`reservation: null`, `paymentPending: true`). `PendingRideCard` on My Commute and the wallet: "Pay ₹X for this ride" (RIDE_PAYMENT) or "Add money to wallet" (`/portal/wallet?amount=`).
- **Plan choice (F4):** onboarding saves details only and goes to `/portal/plan` (`PortalPlanView`): a card per option the campus offers (pass fee / "Fare each way: ₹40 per trip (Zone B)" from the student's zone, `perTripFareLabel`); campus allows per trip but the zone has no fare → "Pay per trip · Not available" card (`perTripBlockedMessage`); pass → Razorpay; per trip → `POST /api/students/plan`. `src/lib/fares/student-plan.ts` (`getPlanOptions` → `perTripEnabled` (campus AND zone fare), `campusPerTripEnabled`, `farePaise` + `zoneName` from the zone; `hasTransportAccess`; `choosePlan` refuses PER_TRIP with "not offered on your campus" or "not available for <zone> yet"). `GET /api/students/plan` → `plan` now also has `campusPerTripEnabled`; `src/lib/students/landing.ts` `studentLandingPath` (portal / onboarding / plan), used by the portal page, payments page and `ClientPortalLayout`; `getStudentAccess` returns `profileDone` and `paysPerTrip` (nav: "Wallet" instead of "Pass & Fees").
- **Wallet (F3):** `/portal/wallet` (`PortalWalletView`): **Wallet balance** = balance − kept for rides − unpaid rides (never "free"), lines "₹45 kept for <shift>, <time>" and "₹90 for unpaid rides", Add money (₹50–₹5000), history. `src/lib/fares/wallet.ts` (`getWallet` → `walletBalancePaise`, `kept`, `duesPaise`, ledger; `creditTopup(…, purpose TOPUP | TRIP)`); `src/lib/fares/wallet-shared.ts` (client-safe: `formatRupees`, `checkTopupRupees`, `topupPrefillRupees`, `shortAmountPaise`, `walletBalanceOf`, `ledgerLabel`, `ledgerSign`).
- **Per-trip students on the chart (migration `20261228_per_trip_students_on_the_chart.sql`):** `boarding_chart_tick` steps 1a/1b take a student with a valid pass **or** `student_pays_per_trip(id)` whose fare is known (`ride_fare` not null; since 20270129 = their zone has a per-trip fare, so nobody rides free). Before this, per-trip students were never assigned a bus. `executeDailyRollover` demand also counts per-trip students (PER_TRIP + campus with `per_trip_enabled`).
- **Student menu (Dec 2026):** students always see "Pass & Fees" (`/portal/payments`; without a pass it redirects to `/portal/plan`), plus "Wallet" when their campus offers pay per trip (`getStudentAccess().walletEnabled`). Passed to `ClientPortalLayout` / `MobileBottomNav` (`walletEnabled`) and, for pages outside the portal layout (chat, `src/app/chat/layout.tsx` server → `ChatLayoutShell`), through `StudentNavProvider` / `useStudentNav` (`src/components/common/StudentNavContext.tsx`), also read by `UnifiedAppHeader` and `NavDrawer`.
- **Semester pass from the wallet (migration `20261227_pass_from_wallet_and_shift_changes.sql`):** per-trip students can switch to the pass with wallet money. `src/lib/fares/pass-from-wallet.ts`: `passDuePaise` (server fee − `total_fee_paid`), `getPassQuote` (rpc `pass_wallet_quote` → free money, fares kept for rides not taken yet, dues; `passSplit` in wallet-shared), `buyPassFromWallet` (rpc `buy_pass_from_wallet(student, amount, source)` in one transaction: holds of ASSIGNED / SEAT_SELECTED rides released (`settle_reason PASS_BOUGHT`, they are covered), wallet debited (ledger kind `PASS`), APPROVED `payment_submissions` row `WALLET-<hex>` (`ocr_full_text 'WALLET'`), 180-day `subscriptions` row, `billing_mode` stays `PER_TRIP` (migration `20261229_pass_keeps_pay_per_trip.sql`: while the pass is valid `student_pays_per_trip` is false so rides are free; when it ends the student is back on pay per trip; earlier wallet buyers restored from the audit log), audit `PASS_BOUGHT_FROM_WALLET`; codes ALREADY / INSUFFICIENT_BALANCE (+`shortPaise`) / NOTHING_DUE; then Redis pass cache, `ride:v2:<userId>` cleared, notification). Rides already taken stay charged; unpaid ones stay due and are kept out of the money used. Wallet + Razorpay: link purpose `PASS_TOPUP` (create-link amount = `payNowPaise`, refused with `WALLET_COVERS` when 0; Face ID like PASS); `confirmPayment` credits the wallet then buys (`activated`, else `passError` and the money stays in the wallet). UI: the pass card on `/portal/plan` (wallet balance, kept fares, "Pay ₹X from wallet" or "Use ₹X from wallet + pay ₹Y", plus plain Razorpay; confirm dialog), "Switch to the semester pass" card on `/portal/wallet` (`pass` in the wallet API). `GET|POST /api/students/plan/pass` (`{ mode: "WALLET" }`).
- **Student APIs (ROLE_RULES student):** `GET|POST /api/students/plan`, `GET|POST /api/students/plan/pass`, `GET /api/students/wallet` (wallet + `pendingRide` + `refunds` + `pass`), `POST /api/students/wallet/refund { amountRupees, reason? }`, `POST /api/students/payments/sync`.
- **Refunds (F7):** `src/lib/fares/refunds.ts`: `studentRefunds`, `requestRefund` (rpc `request_wallet_refund`, keeps the amount aside), `refundQueue` (students in the caller's campuses, `studentIdsInScope`), `rejectRefund` (rpc `reject_wallet_refund`, reason required, notification), `approveRefund` (Redis lock `refund:lock:<id>` 300 s, status re-checked after the lock, `refundParts` splits over `wallet_topups` newest first, Razorpay `POST /v1/payments/{id}/refund` per part, stops at the first refusal, then rpc `complete_wallet_refund` with the accepted parts; a refused part goes back to the wallet → FAILED; notification). Student: `WalletRefundCard` on `/portal/wallet` (at most min(wallet balance, paid in), one waiting request). Staff: `GET|POST /api/transport-admin/wallet-refunds` (transport admin; `APPROVE` / `REJECT`).
- **Wallet report (F8):** `src/lib/fares/wallet-report.ts` (`reportRange` IST days, default last 30; `walletReport` totals of money added, ride payments, rides charged + no-shows, refunds for students in scope, max 5,000 ledger rows; `walletReportCsv` with formula-injection guard). `GET /api/transport-admin/wallet-report?from&to[&format=csv]` (transport admin). UI: Fees and payments → tab "Wallet and refunds" (`src/components/transport-admin/billing/BillingWallet.tsx`: refund queue, reject sheet, report, CSV link).
- **Guides / tour (F8):** student guide v6 (tasks "Set up your account", "Choose how to pay", "Pay per trip with your wallet"; FAQs), transport admin guide v7 ("Offer pay per trip", "Refund wallet money"; manual-approval FAQs replaced). Tour `student-wallet-v1` (`studentWalletTourSteps`, anchors `student-wallet-balance|add|history`).
- `/api/bookings/cancel` sets `cancel_reason` `STUDENT_CANCELLED` (student) or `OFFICE_CANCELLED` (staff).
- Tests: `src/test/fares.test.ts`, `src/test/fares-wallet.test.ts`. Migration 20261222 checked on a local Postgres (enough → HELD; short → pending, ride payment → HELD; cutoff → released, no charge; late payment stays in the wallet). The SQL was checked on a local Postgres with stub tables (book, hold, board, no-show, late cancel, re-home, delete, dues, refunds, auto-book).

## 6. Bookings / reservations, seat allocation and daily rollover

**Purpose:** seat reservations per trip, waitlist, seat preferences and partners, switch and cancel, and the daily trip rollover.

**Pages:**
- `src/app/portal/page.tsx`. Components: `UnifiedCommuteHub`, `SmartTransitCockpit`, `src/components/portal/commute/*` (seat selection, confirmed, walking, no-bus, schedule-off stages, `CancelSeatModal`), `SeatPartnerModal`, `src/components/booking/InteractiveBusSeatGrid.tsx`.
- `src/app/transport-admin/academics/reservations/page.tsx` (`StaffReservationsView`)

**API routes:**

| Route | Methods | What it does | Auth | Tables |
|---|---|---|---|---|
| /api/bookings | GET, POST | List and create reservations | H | bus_reservations, bus_reservations_full, special_shift_allocations, students_full, trips, notifications, audit_logs |
| /api/bookings/cancel | POST | Cancel a reservation | H | bus_reservations, students, notifications, audit_logs |
| /api/students/attendance | GET, POST, DELETE, PATCH | Seat claim, cancel and switch through atomic RPCs | H | rpc seat_attendance_transaction, cancel_seat_transaction, switch_seat_transaction; plus attendance_records, bus_reservations, buses, class_shift_schedules, route_stops, shift_demands, shifts, stops, students, transport_settings, trips |
| /api/students/seat-preferences | GET, PUT | Seat preferences | H + resolveStudentScope | bus_reservations, buses, students |
| /api/students/seat-partner-requests | GET, POST | Partner requests | H | seat_partner_requests, bus_reservations, buses, notifications, students, students_full |
| /api/students/switch-requests | GET, POST | Bus switch requests | H | bus_switch_requests, bus_reservations, buses, stops, students_full, transport_settings |
| /api/cron/daily-rollover | GET, POST | `executeDailyRollover`; force needs MANAGE or cron (L10-11, L82-99) | CRON_SECRET or MANAGE | trips, bus_reservations, audit_logs |

**Lib:**
- `src/lib/reservation-engine.ts`:
  - `isCutoffPassed`: booking cutoff check.
  - `getAvailableSeats`: free seats.
  - `createBooking`: in-memory booking with waitlist.
  - `cancelBookingAndPromoteWaitlist`: cancel and promote the next waitlisted rider.
  - `lockFinalManifest`: freeze the manifest.
- `src/lib/seat-allocation-engine.ts`:
  - `parseSeat`, `getSeatRowZone`, `getSeatPosition`: seat geometry.
  - `areSeatsAdjacent`, `calculatePartnerProximity`, `findAdjacentPairs`: adjacency and proximity.
  - `allocateSeatWithPreferences`: pick a seat that fits preferences.
  - `allocateAdjacentPairForPartners`: pick adjacent seats for partners.
- `src/lib/switch-evaluator.ts`: `evaluateSwitchRequest`.
- `src/lib/daily-rollover.ts`: `executeDailyRollover`:
  - marks past SCHEDULED, IN_PROGRESS and DELAYED trips COMPLETED;
  - marks CONFIRMED reservations NO_SHOW;
  - creates today's SCHEDULED trips from routes, shifts, non-MAINTENANCE buses and staff (L34-192).
- `src/lib/trip-resolver.ts`:
  - `getTodayIST`, `getNowMinutesIST`, `parseTimeToMinutes`: time helpers.
  - `scoreTripForNow`, `getBestTripForBus`, `resolveActiveTrip`: active-trip resolution.
  - `mapBusReservationToBooking`, `mergeReservationsIntoBookings`: reservation-to-booking mapping.
- `src/lib/utils.ts`: `parseSeatLayout`, `calculateBusCapacity`, `generateSeatLayout`, `isStartingSeat`, `getTeacherStartingSeats`, `isSeatRestrictedForTeachers`.
- Client cache: `store.cancelBooking` (`src/lib/client-store`) POSTs `/api/bookings/cancel` (staff reservations screen).

**DB migrations:** `20261022_atomic_seat_attendance_rpcs.sql`, `20261030_fix_seat_attendance_transaction_types.sql`, `20261102_drop_legacy_bookings_and_promote_reservations.sql`, `20261103_seat_preferences_and_partner_allocation.sql`.

**Gotchas:**
- `vercel.json` schedules only `/api/cron/biometric-retention`. Daily-rollover is not triggered by browsers (the legacy store sync that used to call it is deleted).
- `getTodayIST` exists twice: `time-manager.ts` L42 and `trip-resolver.ts` L6.

## 7. Master data: trips, shifts, routes, stops, zones, campuses

**Purpose:** Bus, Shift, Route (ordered `route_stops`) and Trip (Bus + Route + Shift + Date) definitions, plus zones, campuses and rest zones.

**Pages:**
- `src/app/transport-admin/routes/*`: `RoutesContext`, `CorridorsManager`, `CorridorDetailView`, `RouteBuilderModal`, `AllocateBusModal`, `CampusLocationsManager`.
- **Trips drill-down (Dec 2026):** `/transport-admin/trips` is cards under cards: dates newest first, 10 per page (Newer / Older) → shifts (earliest first) → routes → buses (crew, seats, boarded, cancel a scheduled run, Allocate for special runs) → riders as a **List** (by stop; photo, name, ID, class, seat, status; tap → detail sheet) or **Bus layout** (`SeatMapTab embedded`, same layout as the conductor's; tap a seat → detail). Place kept in the URL `?day=&shift=&route=&run=` (back button goes up). `TransportAdminTripsDrill` + pure grouping in `src/lib/transport-admin/trip-drill.ts`; server `src/lib/transport-admin/trip-history.ts` (`listTripDays` (cursor `before`, campus scope via `getCampusFleet`), `dayRuns` (`scopedFleetLive`), `runRiders` (`loadTripById` + `loadManifest(trip, { assignSeats: false })` from `lib/crew/duty.ts`; student photos via `/api/biometrics/portrait/<id>`)). APIs: `GET /api/transport-admin/trips[?before=|?date=]`, `GET /api/transport-admin/trips/:tripId/riders` (manage roles, own campuses, 404 otherwise). Cancelled runs are not listed. `TransportAdminTripsList` (old feed / by-bus views) removed.
- Transport-admin pages: `shifts` (`TransportAdminShiftsView`: carries `Shift.isActive` from `mapShiftRow` + `/api/shifts`, strictly recurring single-campus `HOME_TO_CAMPUS` / `CAMPUS_TO_HOME` shifts without `CAMPUS_TO_CAMPUS` or `isSpecial`, hides retired shifts behind "Show switched off", offers "Turn back on"), `trips` (`TransportAdminTripsView` + `TransportAdminTripsDrill`: schedules commuter runs only and views Super Admin inter-campus trips read-only), `buses` (`TransportAdminBusesView`), `buses/[busId]/seat-qrs`, `transit`, `settings` (`StaffTransportSettingsView`).
- `src/app/admin/zones` (`AdminZonesView`; `/admin/campuses` 308 redirects here) and `src/app/super-admin/campuses` (`StaffCampusesView`).
- **Per-trip fare per zone (Jan 2027):** zone forms (`ZoneFormSheet` in Fees and payments → Zones and fees, `StaffZoneFormSheet` on `/admin/zones`) have "Per-trip fare (₹)" (empty = not set); zone cards show the fare or a "Not set" badge. Helpers in `src/lib/fares/zone-fare.ts` (`perTripFareRupees`, `parseTripFareField`, `tripFareFieldFromPaise`, `zoneFareText`). `TransitZone.perTripFarePaise` is mapped in `client-state-data.ts` and `admin/campuses-page.ts`.

**API routes:**

| Route | Methods | Auth | Tables |
|---|---|---|---|
| /api/shifts | GET, POST, PUT, DELETE | MW write MANAGE + H (single-campus `HOME_TO_CAMPUS \| CAMPUS_TO_HOME` only) | shifts |
| /api/super-admin/trips, /api/super-admin/trips/[tripId] | GET, POST, PATCH, DELETE | MW SUPER_ADMIN + live role check | trips, routes, route_stops, stops, buses, staff, bus_crew_assignments, bus_reservations, teacher_reservations, audit_logs, notifications |
| /api/stops | GET, POST | session + MW write MANAGE (`getCampusScope` + `src/lib/admin/stops.ts`) | stops, transit_zones, bus_merge_points, audit_logs |
| /api/stops/[id] | PATCH, DELETE | session + MW write MANAGE (`getCampusScope` + `409` dependency guard) | same + route_stops, students, reservations |
| /api/zones, /api/zones/[id] | GET, POST, PATCH, DELETE | MW write MANAGE + H. Zone JSON from `mapZoneRow` (`src/lib/admin/zones.ts`) incl. `perTripFarePaise` / `perTripFareRupees` (null = not set). POST / PATCH take `perTripFareRupees` (`parseZoneFare`, zod: null or > ₹0 and ≤ ₹10,000, stored as rounded paise; omitted = unchanged) | transit_zones (`per_trip_fare_paise`, migration `20270128_zone_trip_fares.sql`), stops |
| /api/campus | GET, POST, PATCH, DELETE | MW write MANAGE | campuses, stops, audit_logs |
| /api/rest-zones | GET, POST, PATCH, DELETE | MW write MANAGE + H (session + `isManageRole` + `getCampusScope` on all methods, Zod bounds, `isSafeId`, `writeAudit`, clears `fleet:areas:v1`) | rest_zones, audit_logs |
| /api/fleet/settings | GET, POST | MW write MANAGE + H | transport_settings, users, audit_logs |
| /api/client-state | GET | session; `?fresh=1` honoured for MANAGE only | Data for `src/lib/client-store`: MANAGE → admin data set; others → master data + own student/staff row (no trips, bookings, trip codes, other people, device ids). See §18 |
| /api/staff/route-analytics | GET | MW MANAGE | bus_reservations, buses, route_stops, routes, students_full, trips |
| /api/webhooks/supabase/invalidate-cache | POST | public + SUPABASE_WEBHOOK_SECRET | Deletes `client-state:master:v1` when routes, stops, shifts, route_stops, buses, transit_zones or campuses change |

**Lib:**
- `src/lib/route-optimizer.ts`:
  - graph basics: `buildStopGraph`, `getStopConnectivity`;
  - shortest paths: `dijkstraShortestPath`, `bellmanFordNearestStops`, `aStarSearch`, `floydWarshallAllPairs`, `reconstructFloydPath`;
  - network analysis: `kruskalMST`, `computeNetworkStats`;
  - route lookup and planning: `findCorridorsServingStop`, `recommendBestRoute`, `computeDirectExpressRoute`;
  - fleet operations: `reconcileShiftAttendance`, `detectIntraCorridorDisassemblies`, `computeClarkeWrightRouteStitches`, `computeFleetOrchestrationPlan`.
- `src/lib/time-manager.ts`:
  - IST clock: `getNowIST`, `getTodayIST`, `getDayOfWeekIST`, `getCurrentTimeIST`, `getCurrentMinutesIST`;
  - conversion and formatting: `timeStringToMinutes`, `minutesToTimeString`, `formatTimeIST`, `formatMinutesCountdown`;
  - shift and trip status: `getShiftOperationalStatus`, `getActiveShift`, `getNextUpcomingShift`, `isTripCutoffPassed`, `getTripLiveStatus`.
- `src/lib/transit-timing.ts`: `formatTimeWithOffset`, `formatTimeFromDateWithOffset`, `estimateRouteStopTimings`.
- `src/lib/types.ts`: `TRANSIT_ZONES` (L513), `DEFAULT_VALIDATION_LOCKS` (L831).
- `src/lib/transport-admin-data.ts`: `loadStaffData({ fresh })` (typed admin data set, cache `staff:transport_admin_raw_tables_v4`, no session checks), `getStaffServerData` (session + MANAGE redirect, then `loadStaffData`), row mappers `mapCampusRow`, `mapStopRows`, `mapRouteRows`, `mapBusRow`, `mapShiftRow`, `mapStudentRow`, `mapStaffRow`, `getHardwareDeskServerData` (cache `telematics:hardware_desk_server_data`), `fetchNotAStudentIds` (students.id with `suspended_reason = 'NOT_A_STUDENT'`; missing column → []), `withoutHiddenStudents`.
- Client cache: `src/lib/client-store/graph.ts` (campus terminal stops, stop graph, `recommendRoutes`, `networkStats`); shift/zone/campus/stop/route writes in `src/lib/client-store/index.ts` go through `/api/shifts`, `/api/zones`, `/api/campus`, `/api/stops`, `/api/transport-admin/routes`.

**Gotchas:**
- invalidate-cache only drops `client-state:master:v1`; `staff:transport_admin_raw_tables_v4` and `client-state:admin-extra:v1` expire after 20 s, or are dropped by an admin's `?fresh=1` reload after a write.
- AGENTS.md forbids showing trip_id or trip_code to students. Student components that read trips (ClientPortalLayout L369-382 finds trips but shows only bus, shift, route, staff and stop) should be audited.

## 8. Boarding / attendance

**Purpose:** validate boarding through rolling bus QR self-scan, static seat QR, Face ID gate or RFID (switchable), plus the student's rotating backup QR pass scanned by staff (always on); roaming and departure alerts; halt requests; attendance mode policy and validation locks.

**Pages:**
- Portal QR: `src/app/portal/qr/{page,show,scan}` (`StudentSelfScanner`). `/portal/qr` lists the switchable methods that are on plus the fallback card with "Show my backup pass" → `/portal/qr/show` (always shown for an active student).
- Portal radar: `src/app/portal/radar` (`FullScreenLiveRadarView`).
- Portal components: `AttendanceLockCard`, `BusDepartureAlertModal`.
- Conductor pages: `src/app/conductor/{scanner,manifest,seat-map,bus-qr,late-requests,audit}`.
- Conductor components: `ConductorContext`, `QRPassScanner`, `tabs/*` (ManifestTab, SeatMapTab, BusQrTab, HaltRequestsTab, AuditTab), `SeatInspectorModal`.
- Transport admin: `src/app/transport-admin/rfid` (`RfidCardIssuanceView`), `esp32` (`ESP32CardHolderIssuanceView`).
- Transport manager: `src/app/transport-manager/scan` (`ManagerPassScanView` → `QRPassScanner` without a trip; face check shows fee status, bus today and seat). Hub card "Scan a pass" and layout nav entry.

**API routes:**

| Route | Methods | What it does | Auth | Tables |
|---|---|---|---|---|
| /api/students/pass-token | GET | Issues the signed rotating backup pass (`issueStudentPass`); not gated by the locks | H | students |
| /api/boarding/scan | POST | Staff scan a backup pass or student ID and record attendance (enforces evening class-time lock using `shifts.direction` via `isLeavingCampusTrip` in `scan-scope.ts`, not `routes.direction`). Crew: only students booked on the trip of a bus they crew today (`crewsBusToday` + `crewScanDecision`, 403 `WRONG_BUS` "This student is booked on Bus N, not your bus."). Managers: any student; without `tripId` the student's own booking today is used (`managerScanDecision`: IN_PROGRESS, else next SCHEDULED; 404 `NO_BUS_TODAY`). Notes "Backup QR pass · verified by <staff>" for passes; response adds `booking.seatNumber`, `bus.busNumber`, `passMethod` | MW STAFF | attendance_records, bus_reservations, class_shift_schedules, early_departure_requests, students_full, trips, staff, notifications, audit_logs |
| /transport-manager/scan | page | Manager scanner (`ManagerPassScanView`), tour `transport-manager-scan-v1` | MANAGE (page guard) | via /api/boarding/scan |
| /api/boarding/rolling-token | GET | Bus rolling-QR payload for the conductor screen | MW STAFF | buses |
| /api/students/board-self-service | POST | Student scans the bus rolling QR (or static seat QR) | H | attendance_records, bus_reservations, buses, students, trips |
| /api/boarding/roaming | GET, POST | Roaming and departure alerts (polled adaptively by the portal: 25–30 s active, 60–90 s idle/confirmed/ended, paused while roll call open; `private, no-store`; Redis `roaming:student-id:{userId}`, `roaming:student-trip:{studentId}:{date}` 20 s neg/pos, `roaming:trip:{tripId}` 25 s + singleflight). Same-bus rule for GET and POST: conductor/driver only for a bus they crew today (`crewBusAccess` → `crewsBusToday`, 403 otherwise), managers any; students only their own data (GET ignores `tripId`/`studentId` from a student; POST only CONFIRM_ONBOARD / RUNNING_TO_BUS on their own BOARDED booking). A booking looked up by student is today's (IST) only. `CHECK_IN_ROAMING` by `studentId` needs `tripId` and uses `pickRoamingBooking` (`src/lib/boarding/roaming.ts`: today's CONFIRMED booking with that `trip_id`, or no `trip_id` and the same bus + shift; 404 "no confirmed booking today on this bus and shift" otherwise). Audit rows via `writeAudit(actorFromSession(session))` (real role; the check-in row is the conductor's, not the student's). Rider notice only to commuter accounts. `TRIGGER_DEPARTURE_ALERT` also starts the roll call, or sends its reminder if one is open (see "Roll call") | H | attendance_records, bus_departure_alerts, bus_reservations, students, trips, notifications, audit_logs, roll_calls |
| /api/conductor/sync | GET | Conductor live state; also reads halt keys | MW STAFF | bus_reservations_full, attendance_records, bus_departure_alerts |
| /api/dispatch/halt-requests | GET, POST, PATCH | Halt requests stored only in Redis `halt_request:{trip}:{student}` | MW write STAFF+student+teacher | students_full |
| /api/students/early-departure | GET, POST, DELETE | Leave early (student, session only): GET options + today's requests, POST `{shiftId, reason}`, DELETE `{requestId}` withdraws. See "Leave early" | H (student) | early_departure_requests, students, shifts, trips, buses, class_shift_schedules, notifications |
| /api/telematics/rfid | POST | ESP32 RFID tap recorded as attendance | device | attendance_records, bus_reservations, buses, students, students_full, trips |
| /api/telematics/rfid/map | POST | Map an RFID UID to a student | MW MANAGE | students, students_full, audit_logs |
| /api/telematics/rfid/latest-tap | GET, DELETE | Latest unmapped tap and hardware status (Redis) | MW STAFF | buses, students_full |
| /api/cron/reconcile-attendance | GET | Calls `merges` POST internally with the cron header | CRON_SECRET | none directly |

**Lib:**
- `src/lib/attendance/AttendanceEngine.ts`: `AttendanceEngine` class and `attendanceEngine` singleton.
- `src/lib/attendance/strategies/*`: `DynamicQrStrategy`, `StaticQrStrategy`, `FaceIdStrategy`, `RfidStrategy`.
- `src/lib/attendance/policy.tsx`:
  - `resolveValidationLocks`: compute active locks;
  - `getModalityPageRules`: page rules per attendance mode;
  - `useAttendancePolicy`: React hook (server-rendered start value from `AttendancePolicyProvider`);
  - `boardingWays`, `joinWays`: student-facing phrases for the methods that are on;
  - `broadcastAttendanceModeChange`: broadcast a mode change;
  - `PolicyStandbyScreen`: shown when a page's method is off; lists the methods that are on.
- `src/lib/attendance/server-policy.ts`: `getAttendancePolicy` (Redis `policy:attendance`; `dynamicQr` always false), `invalidateAttendancePolicy`, `isBoardingMethodOn` (on when unreadable), `methodDisabledBody` (403 `METHOD_DISABLED`). Called by rolling-token, board-self-service, telematics/rfid, gate/captures, bus-face-scan and the gate processor (no longer by pass-token or boarding/scan).
- `src/lib/attendance/scan-scope.ts` (pure, tested in `src/test/scan-scope.test.ts`): `TodaysBooking`, `pickTodaysBooking`, `crewScanDecision`, `managerScanDecision`, `busLabel`.
- `src/components/scanner/useQrPassScanner.ts`: `trip` is optional (manager scanner sends no trip; no seat hold, no "Not checked in" list); `WRONG_BUS` results use the "Wrong bus" tone. `QRIdentityCheck` takes optional `onHold` and `showTodayDetails`.
- `src/lib/attendance/persist.ts`: `persistGateAttendance`.
- `src/lib/security/student-pass.ts`: `PASS_WINDOW_SECONDS`, `currentPassWindow`, `signStudentPass`, `issueStudentPass`, `verifyStudentPass` (STUDENT_PASS_SECRET or JWT_SECRET).
- `src/lib/rolling-bus-crypto.ts`:
  - `getRollingMasterSecret`, `getBusSecretKey`: key material (BUS_ROLLING_SECRET_KEY);
  - `computeRollingToken`, `generateRollingBusPayload`: token generation;
  - `verifyRollingBusToken`: verification with replay key `replay:bus_qr:{bus}:{block}:{student}`, NX with 120 s TTL (L200-215);
  - constants `DEFAULT_TIME_STEP_SECONDS`, `DEFAULT_TOLERANCE_STEPS`.
- `src/lib/security/safe-id.ts`: `isSafeId` (strict `.or()` filter guard), `isSafeDeviceId`, `isSafeEntityId` (parameterized `.in()`/RPC only, allows single dots for legacy teacher IDs), `orEqFilter`.
- `src/lib/eta-calculator.ts`: `calculateHaversineDistanceKm`, `isWithinGeofence`, `calculateETA`.
- `src/lib/transit-sound.ts`: `primeAudioContext`, `playBusFullAlarm`, `playBoardingConfirmedChime`, `stopAlarm`, `isAlarmRunning`.

**DB migrations:** `20260920_attendance_architecture.sql`, `20260924_create_halt_requests.sql`, `20261109_attendance_mode_settings.sql`, `20261110_validation_locks_settings.sql`, `20261022_integrate_attendance_reservations_rfid.sql`.

**Gotchas:**
- Halt requests use `redis.keys("halt_request:{tripId}:*")` plus `mget` (halt-requests L34-36, conductor/sync L46-48). KEYS does an O(N) scan.
- A halt_requests table migration exists, but the route stores halt requests only in Redis.
- `DEVICE_PATHS` uses exact match, so `/api/telematics/rfid/map` and `/latest-tap` need a session and are not device-accessible (api-access.ts L97).

### Runs started by the bus, face scan without the driver, Bus pass colour check (Dec 2026)
- **Runs start / end by themselves** (migration `20261221_auto_runs.sql`: `mdvr_device_config.offline_since`, `trips.started_by`, `trips.ended_by`, rpc `auto_run_trip(p_trip_id, p_action START|END, p_source AUTO_LAGAAM|AUTO_BOARDING, p_reason)`, service_role only; START only from SCHEDULED/DELAYED and while no other run of the bus is in progress; END only from IN_PROGRESS; audit `TRIP_STARTED` / `TRIP_COMPLETED` with actor "System · Lagaam"). The Lagaam recorder is online only while the engine is on. Rules (pure, `src/lib/trips/auto-run.ts`, tests `src/test/auto-run.test.ts`): start when the recorder is online from 45 min before the shift start until its end (earliest fitting run); end when the engine goes off within 300 m of the run's last stop (`endStopIndex`), after 15 min offline, or 90 min after the shift end. Server `src/lib/trips/auto-run-server.ts` `autoRunTick(signals)` (keeps `offline_since`), called from `pollMdvr` before the head count / seat check (`autoStarted`, `autoEnded` in the poll result; tests `src/test/auto-run-server.test.ts`). Does nothing before the migration. Driver Start / End still work (`started_by` NULL = driver).
- **Face scan** (`scanStudentOnBus`): picks the booking of the shift happening now (`pickScanBooking`: 60 min before start until end); needs the bus recorder online ("Your bus is off. Try again when it starts", retry) and the phone within 150 m ("Get on the bus first", retry); "No ride booked right now" (no retry). Marks boarded on the booking's run (else today's run of that bus for that shift) and starts that run if needed (`AUTO_BOARDING`). `BusFaceScan.tsx`: focus ring with face outline, three steps, countdown, "Checking…", `canRetry(code, retry)` (tests `src/test/bus-face-scan-retry.test.ts`), an "OK" button after a final error so the student is never stuck.
- **Bus pass** (renamed from backup pass, `/portal/qr/show`): live "Valid · HH:MM:SS · Fri 12 Dec" (IST, server clock); shows today's assigned bus ("Bus 4" + shift name; `pickPassBooking`: the shift happening now, else the next, else the last of the day; `bus` in `GET /api/students/pass-token`, bus number and shift name only, no run id; "No bus booked today" when none); card colour changes every second, the same on every pass. `src/lib/boarding/pass-colour.ts` (server: colour = HMAC(daily secret from STUDENT_PASS_SECRET/JWT_SECRET + IST date, second); even / odd seconds use different halves so it always changes) and `pass-colour-shared.ts` (client-safe: `PASS_SHADES` 12 shades, `PASS_TEXT`, `contrastRatio`, `clockOffsetMs`, `colourAt`; tests `src/test/pass-colour.test.ts`). `GET /api/students/pass-token` also returns `colours` (180 s); `GET /api/boarding/pass-colours` (STAFF) for the conductor. Hook `src/lib/boarding/use-pass-colour.ts` (`usePassColour`, `useStaffPassColour`). Conductor hub "Scan a pass" and scanner "Start camera" (`QRPassScanner`, also the manager scanner) take the same colour (`src/components/scanner/PassColourMatch.tsx`); without the feed they stay violet with "Colour check off". The signed QR stays the real check.

### Roll call (pre-departure "Are you in the bus?", Dec 2026)
**Problem:** students check in (face, RFID, bus QR, pass, seat hold) and then walk around campus; nobody knows who is in the bus.
**Flow:** a roll call per trip asks everyone on the list. Auto start N min before the shift start (`transport_settings.roll_call_minutes_before`, default 5, 1–30, edited in `/transport-admin/transit` "Roll call before departure"); one auto reminder 2 min before; auto close at departure + 15 min (or start + 20 min). The conductor/driver can Start / Remind / Close; the manifest "Alarm" button (`TRIGGER_DEPARTURE_ALERT`) also starts or reminds it.
- **Recipients** (`selectRecipients`): reservations on the trip (plus same bus + shift + date rows without `trip_id`) except CANCELLED / ABSENT / SWITCHED / ALIGHTED / NO_SHOW. Checked in = BOARDED or `roaming_status` ROAMING / RUNNING_TO_BUS / ONBOARD_CONFIRMED. Students whose attendance `verified_by` starts with "Bus camera" ("Scan my face on the bus") are pre-answered IN_BUS (`source = BUS_CAMERA`) and not notified. Teachers are not included.
- **Notifications:** `notifyUsers` (in-app row type `ROLL_CALL`, url `/portal?rollcall=<id>`) + Web Push (tag `rollcall-<tripId>`, `requireInteraction`, actions `in_bus` / `coming` / `not_coming`, data `{kind: "ROLL_CALL", rollCallId}`). Text: bus number and departure time only.
- **Answers** (rpc `roll_call_answer`, one transaction, own row only): IN_BUS → `location_ok` true within 50 m of a bus fix younger than 3 min (Redis `telematics:bus:<busId>`, else `mdvr_device_config.last_*`), false farther ("Says in bus, far away"), null without phone location or fresh fix; sets `roaming_status = ONBOARD_CONFIRMED` when BOARDED. COMING → `eta_at = now + 2 min`, reservation RUNNING_TO_BUS + `running_grace_until` (same as the old "Running to bus"). NOT_COMING (UI confirm + `confirmNotComing: true`) → that trip's reservation only: ABSENT, `chosen_seat` NULL (seat freed), previous status kept in `prev_reservation_status` and restored if the student changes the answer before close.
- **Tally** (`getRollCallTally`): counts + names per answer, `farAway`, `notCheckedIn` (says in bus, never checked in), `headcountWarning` when the latest `bus_headcounts` row for the trip (last 5 min) has `people` < IN_BUS answers.
**API routes:**
| Route | Methods | What it does | Auth | Tables |
|---|---|---|---|---|
| /api/conductor/roll-call | GET `?tripId=` | Tally of the trip's open (else last) roll call, `{ tally: null }` if none | MW STAFF; crew only a bus they crew today (`rollCallTripAccess`), managers any | roll_calls, roll_call_answers, students_full, bus_reservations, bus_headcounts, trips |
| /api/conductor/roll-call | POST `{tripId, action: start\|remind\|close}` | Start (idempotent), remind (round 2, max 2 rounds; 409 `MAX_ROUNDS`), close; returns the tally | same | + notifications, audit_logs, push_subscriptions |
| /api/students/roll-call/active | GET | The student's open roll call: bus number, shift, route, departure time ("07:45 AM"), round, their answer. No trip ids (`private, no-store`; Redis `rollcall:student-id:{userId}`, `rollcall:active-list` 10 s + singleflight, `rollcall:student:{studentId}` 15 s validated against live active IDs/rounds, `rollcall:trip-info:{tripId}` 60 s) | MW student; session → students.id | roll_calls, roll_call_answers, trips |
| /api/students/roll-call/answer | POST `{rollCallId, answer: IN_BUS\|COMING\|NOT_COMING, latitude?, longitude?, confirmNotComing?}` | Answer own row (strict zod: no studentId accepted); 403 `NOT_ON_LIST`, 409 `CLOSED` | same | rpc roll_call_answer, mdvr_device_config |
| /api/cron/mdvr-poll | GET | Also runs `runRollCallTick()` every minute (independent of recorders; `rollCalls` in the response) | CRON_SECRET | trips, roll_calls, transport_settings |
**Lib:**
- `src/lib/boarding/roll-call-rules.ts` (pure, tests `src/test/roll-call.test.ts`): `selectRecipients`, `isCheckedIn`, `isOnList`, `isBusCameraVerification`, `judgeInBusLocation`, `distanceMeters`, `canRemind`, `remindTargets`, `inAutoStartWindow`, `shouldAutoRemind`, `tallyRollCall`, `headcountWarning`, `tallyLine`, `clampRollCallMinutes`, `PUSH_ACTION_TO_ANSWER`, constants (`ROLL_CALL_MAX_ROUNDS` 2, `IN_BUS_RADIUS_M` 50, `BUS_FIX_MAX_AGE_MS` 3 min, `COMING_ETA_MS` 2 min, `HEADCOUNT_MAX_AGE_MS` 5 min).
- `src/lib/boarding/roll-call.ts` (server): `startRollCall`, `remindRollCall`, `closeRollCall`, `answerRollCall`, `getActiveRollCall`, `getStudentActiveRollCall`, `getRollCallTally`, `getRollCallMinutesBefore`, `runRollCallTick`, `RollCallError`, `SYSTEM_ACTOR`, `formatClock12`.
- `src/lib/boarding/roll-call-access.ts`: `rollCallTripAccess(session, tripId)`, `crewBusAccess(session, busId)`, `tripBusId`, `actorFromSession` (also used by `/api/boarding/roaming`).
- `src/lib/boarding/roaming.ts` (pure): `pickRoamingBooking(rows, trip, today)`. Tests: `src/test/roaming-scope.test.ts` (GET scope + date rule).
- Roll-call notices go only to commuter accounts (`studentRecipientUserIds(..., COMMUTER_ROLES)`); roll-call audit rows use `writeAudit`.
**UI:**
- Student: `src/components/portal/RollCallSheet.tsx`, mounted in `ClientPortalLayout` (students with an active pass). Push-first + adaptive jittered polling of `/api/students/roll-call/active` (reuses `isPushSubscribed` / `withJitter` from `src/lib/client/polling.ts`): wakes immediately on Service Worker `cf-ring` (`rollcall-*`) push (without doubling `RingingScreen` audio), polls 15–18 s when open, 60–75 s when idle with Web Push subscribed, 30–36 s without push; pauses when hidden/offline; deduplicates `visibilitychange`/`focus` with 5 s cooldown. Opens itself for a new roll call / reminder (alarm via `playBusFullAlarm`, "Silence"); `?rollcall=<id>` opens it, `?pushAction=in_bus|coming` submits, `not_coming` submits after the confirm dialog; the query is removed with `history.replaceState`. Buttons "I'm in the bus", "Coming, 2 min", "Not coming today"; answer can change until close; a "Roll call" pill above the bottom nav reopens it. While a roll call is open the old `BusDepartureAlertModal` is hidden. `EnablePushCard` sits above the bus card in `CommuteHome` (students only).
- Conductor: `src/components/conductor/RollCallCard.tsx` on the hub (`/conductor`, with `EnablePushCard`) and in `ManifestTab`. Polls every 10 s while open (30 s otherwise); tally badges, warnings, name lists per answer with call buttons (phone from `students_full`, already shown in the manifest).
- Manager: same card `readOnly` in `BusOverviewTab` (bus monitor overview) for the IN_PROGRESS run, else the next SCHEDULED one; hidden when there is no roll call.
- Tours: `student-rollcall-v1` (sheet: `student-rollcall-bus`, `-in-bus`, `-coming`, `-not-coming`), `conductor-hub-v3` (+ `conductor-rollcall-card`), `conductor-manifest-v2` (+ `conductor-rollcall-tally`), `transport-admin-transit-v3` (+ `ta-transit-rollcall`). Guides v4: student "roll-call", conductor "conductor-roll-call", transport manager "roll-call", transport admin "roll-call-setting" + FAQs.
**DB migration:** `20261209_roll_calls.sql` (apply in SQL Editor): tables `roll_calls` (`uq_roll_calls_active_trip`: one ACTIVE per trip; `round` 1–2; `closed_at`) and `roll_call_answers` (PK `(roll_call_id, student_id)`, extra `source`, `prev_reservation_status`), RLS on with no policies, rpc `roll_call_answer` (service role), column `transport_settings.roll_call_minutes_before`, pg_cron retention 60 days. Not in `database.types` yet (queries cast). No FK to trips/students (id types differ between environments).
**Gotchas:**
- Auto start uses the shift start time for every SCHEDULED trip today, including morning pick-up runs (students at home stops get the roll call too).
- NOT_COMING does not touch `attendance_records` (a BOARDED record from an earlier scan stays).
- Before the migration: tick logs `close: …` and stops; settings save retries without `roll_call_minutes_before`.
## 9. Biometrics / face-service and evidence storage

**Purpose:** consent, Face ID enrollment (embedding from the external face-service), gate camera captures with match decisions, security incidents, retention.

**Pages:**
- `src/app/privacy/biometrics/page.tsx` (no Settings card: Face ID is compulsory and cannot be withdrawn from Settings)
- `src/components/portal/onboarding/LiveFaceCapture.tsx`: camera only, no upload, two separate steps. `photo`: student presses the shutter (enabled only when framed and looking straight), 3 frames, sharpest kept (Laplacian variance), review Use/Retake → `/api/students/portrait`. `faceid` (consent only, after the photo): look straight → turn to the challenge side → straight, auto-captured frames → enroll-v2 (no portrait). Pose from MediaPipe landmarks with the face-service yaw ratio (`lib/face/pose.ts`).
- `src/components/driver/DriverGateCameraConsole.tsx`: single-camera `CABIN` auto mode posting to `/api/gate/cabin` with `speedKmh` + optional `EXITING` toggle, handling `PRESENCE` heartbeats, and syncing live occupancy via `/api/gate/occupancy` + SSE (dual `IN`/`OUT` door camera UI removed).
- `DriverConsole.tsx` and `ManifestTab.tsx` / `/conductor` surface CIBO `pastStopAlerts` when a student is still detected onboard past their scheduled drop-off stop.
- `/api/gate/occupancy`: reconciles `gate_captures` with CIBO-alighted `bus_reservations` for accurate live onboard counts.
- Transport manager: `src/app/transport-manager/face-metrics` (`FaceIdMetricsView`), `src/app/transport-manager/security` (`SecurityIncidentsCenterView`, `SecurityThreatAlertBanner`), `src/app/transport-manager/buses` (`BusFleetDirectoryView`), `src/app/transport-manager/buses/[busId]` (`BusCommandCenterView`, `bus-monitor/*` tabs: overview with recorder cameras, live camera (`LivePlayer`, take picture from the frame on screen), recordings (`BusRecordingsTab`), alerts, roster; the clips tab is hidden until a Lagaam download worker exists). Recorders are linked in Transport admin → Bus Data Sources (the manager's Lagaam recorders panel was removed). `bus-monitor/channel-health.tsx`: one state → label/colour map for camera health. Gemini's `mdvr-bridge` VM repo is not used (see "MDVR (Lagaam CMSV6)" below). `next.config.mjs` used to 301 `/transport-manager/buses*` to `/transport-admin/buses*` (commit `bdebb9c`), which hid the Bus Monitor; that redirect is removed (routes redirect kept).
- `src/components/transport-admin/GateDevicesPanel.tsx`
- `src/components/conductor/GateOccupancyCard.tsx`

**API routes:**

| Route | Methods | What it does | Auth | Tables |
|---|---|---|---|---|
| /api/biometrics/consent | GET | Consent status (no DELETE: consent is withdrawn only by account deletion or the retention job) | H | biometric_consents, face_templates, students |
| /api/biometrics/challenge | GET | One-time 5-min enrollment token + random turn side (`lib/face/challenge.ts`, Redis `faceid:challenge:<nonce>`) | H (student) | none |
| /api/biometrics/enroll-v2 | POST | Enroll a face template through the face-service. Needs `challenge`; rejects frames with no straight or no turned pose (`checkEnrollmentPoses`; env `FACE_ENROLL_POSE_CHECK=off`, `FACE_ENROLL_TURN_MIN`, `FACE_ENROLL_FRONTAL_MAX`); saves the portrait via `savePortrait` | H | biometric_access_log, biometric_consents, face_templates, students, users |
| /api/biometrics/evidence/[incidentId] | GET | Streams private evidence | MW MANAGE | biometric_access_log, bus_security_incidents |
| /api/biometrics/metrics | GET | `computeFaceMetrics` and go/no-go | MW MANAGE | none |
| /api/biometrics/portrait/[studentId] | GET | Student portrait | H | students |
| /api/gate/captures | POST | Device-signed or crew-session capture ingest (supports IN, OUT, CABIN) | public + H (`authenticateDevice`) | via lib |
| /api/gate/cabin | POST | Single-camera / MDVR cabin capture ingest (signed device or crew session; defaults `door: "CABIN"`) | public + H | via lib |
| /api/gate/captures/[id] | GET | Capture detail | public at MW (prefix), H | gate_captures, staff, students, trips |
| /api/gate/heartbeat | POST | Device heartbeat | public + `authenticateDevice` | transport_settings |
| /api/gate/devices | GET, POST, DELETE | Register gate devices | MW MANAGE | gate_devices, buses, audit_logs |
| /api/gate/process | POST | Process pending captures | MW MANAGE | via lib |
| /api/gate/occupancy | GET | Bus occupancy from captures | session | gate_captures |
| /api/ops/stream | GET | SSE of ops events (Redis list) | MW STAFF | none |
| /api/transport-manager/incidents | GET | List incidents | MW MANAGE | via lib |
| /api/transport-manager/incidents/[id] | PATCH | Update incident status | MW MANAGE | via lib |
| /api/transport-manager/seat-alerts | GET | List camera seat-check alerts (`UNMARKED_RIDER`, `NON_HUMAN_OBJECT`, `CAMERA_MOVED`) scoped to campus, with route/shift labels (never raw `trip_id`) | MW MANAGE + H | seat_check_alerts, buses, trips, routes, shifts |
| /api/transport-manager/seat-alerts/[id] | PATCH | Acknowledge or resolve a seat-check alert (`STUDENT_BOARDED`, `NON_HUMAN_OBJECT`, `FALSE_ALARM`, `CAMERA_ISSUE`, `OTHER`); audit `SEAT_ALERT_RESOLVED` / `SEAT_ALERT_UPDATED` | MW MANAGE + H | seat_check_alerts, audit_logs |
| /api/transport-manager/seat-alerts/[id]/evidence | GET | Stream private seat-alert proof JPEG (`no-store`, `nosniff`), campus-scoped, logged in `biometric_access_log` (`SEAT_EVIDENCE_VIEWED`) | MW MANAGE + H | seat_check_alerts, biometric_access_log |
| /api/transport-manager/seat-alerts/[id]/seat | GET | `?code=2A` → name + portrait URL only for the student/teacher assigned to that seat on the alert's trip (never exposes `trip_id`) | MW MANAGE + H | seat_check_alerts, bus_reservations, teacher_reservations, students, users |
| /api/transport-manager/face-scans | GET | Latest student-started and auto low-speed face-camera check-ins (`attendance_records` `att-buscam-*`) with `hasEvidence`, `latitude`, `longitude`, `autoDetected`; campus-scoped, never exposes `trip_id` | MW MANAGE + H | attendance_records, students, buses |
| /api/transport-manager/face-scans/[id]/evidence | GET | Stream private proof JPEG for a verified `att-buscam-*` check-in (`no-store`, `nosniff`), campus-scoped, logged in `biometric_access_log` (`FACE_SCAN_EVIDENCE_VIEWED`) | MW MANAGE + H | attendance_records, biometric_access_log |
| /api/transport-manager/mdvr-alarms | GET | List Lagaam recorder alarms enriched with `alarmName` + `classifyAlarm` (`includeInfo=0` hides routine ACC/online/custom noise) | MW MANAGE + H | mdvr_alarms, buses |
| /api/transport-manager/mdvr-alarms/[guid] | PATCH | Acknowledge or resolve a Lagaam alarm; audit `MDVR_ALARM_RESOLVED` / `MDVR_ALARM_UPDATED` | MW MANAGE + H | mdvr_alarms, audit_logs |
| /api/transport-manager/buses | GET | Fleet directory with GPS, MDVR, alerts & captures | MW MANAGE + H | buses, mdvr_device_config, trips, gate_captures |
| /api/transport-manager/buses/[busId]/mdvr-status | GET, PUT, POST | Per-bus monitor detail; upsert MDVR config; POST = "Check now" (`checkRecorderNow`: online status + camera health from Lagaam right away) | MW MANAGE + H | mdvr_device_config, bus_reservations, gate_captures |
| /api/transport-manager/buses/[busId]/live-url | GET | `?channel=CHn[&probe=1|&all=1]` → probe=1: `{ probe }` only, no link; all=1: `{ hlsUrls }` for every camera (warm-up, not audited); otherwise 409 `offline` when the recorder is offline, else `hlsUrl` + `flvUrl` (HTTPS :16604, sub-stream) for CampusFleet's own player (tries HTTP-FLV first, falls back to HLS); no-store; audit `MDVR_LIVE_VIEW`. Imports only `recorder-channel.ts` + `cmsv6.ts` | MW MANAGE + H | mdvr_device_config, audit_logs |
| /api/transport-manager/buses/[busId]/recordings | GET | `?date=YYYY-MM-DD` → recorded segments per channel from the recorder disk (`listRecordings`, LOC=1); times only; audit `MDVR_RECORDINGS_LIST` | MW MANAGE + H | mdvr_device_config, audit_logs |
| /api/transport-manager/mdvr/devices | GET, POST | GET: Lagaam recorders + link/suggestion from plate; POST `{deviceId, busId}`: link (plate and channel names taken from Lagaam) | MW MANAGE + H | mdvr_device_config, buses, audit_logs |
| /api/cron/mdvr-poll | GET | `pollMdvr` every minute via pg_cron + pg_net (migration `20261201`) | CRON_SECRET | mdvr_device_config, mdvr_alarms, notifications |
| /api/cron/biometric-retention | GET | `runBiometricRetention`, scheduled at 30 20 * * * UTC | CRON_SECRET | via lib |

**Lib:**
- `src/lib/face/client.ts`: `FaceServiceError`, `signFaceRequest` (HMAC of "ts\nPOST\n/v1/template\nsha256(body)"), `createFaceTemplate` (POST `${FACE_SERVICE_URL}/v1/template`), `toVectorLiteral`, `cosineDistance`.
- `src/lib/biometrics.ts`:
  - matching: `DEFAULT_FACE_MATCH_THRESHOLD`, `normalizeVector`, `computeCosineDistance`, `saveStudentFaceProfile`, `matchStudentFace`;
  - events and incidents: `recordBusGateEvent`, `reportSecurityIncident`, `getSecurityIncidents`, `updateSecurityIncidentStatus`.
- `src/lib/biometrics-consent.ts`: `CONSENT_VERSION`, `CONSENT_PURPOSE`, `CONSENT_SUMMARY`, `CONSENT_POINTS`.
- `src/lib/biometrics-lifecycle.ts`: retention constants (`EVIDENCE_RETENTION_DAYS`, `INACTIVE_STUDENT_DAYS`, `INTRUDER_FACE_RETENTION_HOURS`), `withdrawAndErase`, `runBiometricRetention`.
- `src/lib/biometrics-metrics.ts`: `computeFaceMetrics`, `GO_CRITERIA`, `goNoGo`.
- `src/lib/gate/device-auth.ts`:
  - MAC helpers: `normalizeMac`, `isValidMac`;
  - signing: `deriveDeviceKey` (GATE_DEVICE_MASTER_KEY), `signDeviceRequest`, `hasDeviceSignature`, `MAX_SKEW_SECONDS`;
  - auth: `authenticateDevice` (nonce `gate:nonce:{device}:{nonce}`, NX, L107), `touchDevice`.
- `src/lib/gate/ingest.ts`: `MAX_BATCH`, `ingestCaptures`, `resolvePhoneDevice`, `resolveMdvrDevice` (accepts `door: IN | OUT | CABIN`, `motionHint`, `speedKmh`).
- `src/lib/gate/processor.ts`: `getMatchThreshold`, `parseVector`, `processCapture`, `processPending` (routes `CABIN` captures to `decideSingleCamera`, skips PAD `pad=false` for `MDVR_STREAM` devices, updates `last_seen_at` / `last_seen_stop_id` on presence heartbeats).
- `src/lib/manager/bus-monitor.ts`: `getBusDirectory`, `getBusMonitorDetail`, `saveMdvrConfig` (no longer writes channel status), `requestVideoClip`, `MdvrConfigInputSchema`, `ClipRequestInputSchema`; re-exports `RecorderChannel`, `ChannelHealthState`.
- `src/lib/gate/decision.ts`: `DUPLICATE_WINDOW_S`, `decideSingleCamera`, `distanceMeters`, `stopAtPosition` (old dual-door `decide()` removed).
- `src/lib/gate/cibo.ts`: `evaluateCiboForStopAdvance`, `evaluateCiboForTripEnd`, `reconcileCiboOnStopAdvance`, `reconcileCiboOnTripEnd`, `getPastStopAlertsForTrip` (single-camera Check-In / Be-Out auto-alighting + past-stop conductor warnings surfaced on `GET /api/crew/duty`).
- `src/lib/gate/evidence.ts`: `isJpeg`, `decodeImagePayload`, `storeEvidence` (private Blob, EVIDENCE_READ_WRITE_TOKEN), `readEvidence`, `deleteEvidence`.
- `src/lib/gate/ops-events.ts`: `publishOpsEvent` (INCR `ops:events:seq`, LPUSH and LTRIM `ops:events`), `readOpsEvents`, `latestOpsSeq`.
- `src/lib/gate/phone-capture.ts`: `boxFromLandmarks`, `cropFaceJpeg`, `SteadyFaceTrigger`.
- `src/lib/face-landmarker-loader.ts`: `getFaceLandmarker` (MediaPipe on the client).

**DB:** face_templates, biometric_consents, biometric_access_log, bus_security_incidents, gate_captures, gate_devices, mdvr_device_config, mdvr_video_clips. Migrations: `20261109_biometric_face_id_and_gate_telematics.sql`, `20261111_face_id_v2_schema.sql`, `20261120_face_enroll_atomic.sql` (rpc `enroll_face_templates`: consent + revoke + insert in one transaction; enroll-v2 falls back to the old three writes until it is applied), `20261126_single_camera_cibo.sql` (adds `CABIN` door, `motion_hint`, `speed_kmh`, `MDVR_STREAM` device kind, and `bus_reservations.last_seen_at` / `last_seen_stop_id` / `alighting_confidence`), `20261130_mdvr_device_config.sql` (adds `mdvr_device_config` and `mdvr_video_clips` with RLS).

### MDVR (Lagaam CMSV6)
Runs on Vercel; no bridge VM. API reference: `docs/cmsv6-web-api.html`. Env: `CMSV6_BASE_URL`, `CMSV6_USER`, `CMSV6_PASSWORD` (use a view-only Lagaam account). Redis: `cmsv6:jsession` (20 min).
- `src/lib/mdvr/cmsv6.ts`: login by POST body, session reuse, re-login on result 5. `listVehicles` (`queryUserVehicle`; `parseChannels` from `cc`/`cn`), `getStatuses` (`getDeviceStatus`, `toMap=1`), `getDeviceInfo` (`getLoadDeviceInfo`, `devstaus` accepted as array or single object: `VideoLost` / `Record` bitmasks via `bitsToFlags`, disk in 1/100 GB, firmware; offline → null), `getAlarms` (`vehicleAlarm`), `listRecordings` (`getVideoFileInfo`, recorder disk, splits `chnMask`), `liveHlsUrl` (HTTPS :16604), `liveFlvUrl` (HTTPS :16604 `/3/3` live HTTP-FLV), `isRecorderOnline`, `probeHls` (server-side playlist check: status, playlist, segments, http/https parts; logged `[hls-probe]`), `busNumberFromPlate`, `isCmsv6Configured`, `isCmsv6Error`.
- `src/lib/mdvr/sync.ts`: `pollMdvr` (status → `mdvr_device_config` — GPS coords + `last_gps_at` updated only while online — + `recordBusLocation` source `mdvr_cmsv6`; channel health every 5 min while online; alarms → `mdvr_alarms` once per guid with the readable name in `description`, then `MDVR_ALARM` notifications to managers by kind: informational (ACC on/off, parking, online/offline, events, any "… ended") stored only; normal at most one per bus per alarm type per hour (Redis `mdvr:alarm-notified:{busId}:{type}`, SET NX EX 3600; without Redis: no earlier row of that type in the last hour), text "<name> on Bus N at HH:MM (IST)[, near stop] · N times in the last hour"; critical (SOS button, collision/rollover, smoke, main power off/failure, UPS cut, camera covered, recorder opened/removed) sent at once with push `requireInteraction`; "camera signal lost" notification only on the change from signal to none), `discoverDevices` (also refreshes stored channel names), `linkDevice` (audit `MDVR_LINKED` via `writeAudit` with the session actor), `checkRecorderNow` (manual status + health refresh), re-exports `resolveRecorderChannel`.
- `src/lib/mdvr/frame.ts`: `captureCameraClip(deviceId, channel, "sub"|"main", { frames, timeoutMs })` tries `captureCameraFlv` (HTTPS HTTP-FLV `/3/3` via `liveFlvUrl`, parses tags with `parseFlvFrames` dropping audio and aborting after `frames=5` ≈ 75–95 KB on 1080p) and falls back to `captureCameraPart` (HLS `.m3u8` → `.ts`, 500 ms poll, newest part, Windows path encoded by `partUrl`). Sent to face-service `/v1/analyze` as `video/x-flv` (pure-Python FLV → Annex-B `.h265`/`.h264`, zero ffmpeg) or `video/mp2t` (sharpest frame, Laplacian scored after downscaling ≤ 480 px). `scanStudentOnBus` (`bus-camera.ts`) warms GPS on mount in `BusFaceScan.tsx` with no 3 s countdown, parallelizes pre-check DB queries (`buses`, `mdvr_device_config`, `face_templates`), matches locally with `cosineDistance` + `parseVector` (RPC fallback when embeddings are omitted), passes `maxFaces: 5` + `skipLowQuality: true`, and releases `busscan:rate:<studentId>` on non-face-attempt errors.
- `src/lib/mdvr/recorder-channel.ts`: `resolveRecorderChannel` (checks `CHn` exists on that recorder). Separate from sync.ts so the live and recordings routes do not load the poller.
- `src/components/transport-manager/bus-monitor/live-player.tsx`: `LivePlayer` (the only live player; primary HTTPS HTTP-FLV via dynamic `mpegts.js` when `mseH265Playback` is supported, `hasAudio: false`, latency chasing ~1–3 s behind live, pauses/destroys when tab hidden, retries for 2 min after a 4G drop once playing, logs `[client-error]` `live-flv` on loss; falls back automatically to `hls.js` if unsupported, import fails, errors before first frame, or no frame in 12 s — with the repairs in `src/lib/mdvr/hls-fix.ts`: zero the H.264 AUDs in the H.265 stream, retry Lagaam's "server is busy" playlist replies; 12 s behind live; "Reconnecting…" after 3 s without picture and keeps retrying for 2 min when the bus loses 4G; jumps to live after a pause; on failure asks `live-url?probe=1` and logs `[client-error]` `live-hls`), `grabFrame(video)` (JPEG of the frame on screen). Lagaam's own player was removed (Dec 2026, platform policy: one simple player).
- Admin cameras sheet (`BusCamerasSheet`, /transport-admin/buses → camera icon): per camera "Watch live" (one at a time, stops after 2 min); "Test camera" while watching sends the frame on screen (`POST cameras { channel, image }`, base64 JPEG ≤ 2 MB) to the face service. Both disabled while the recorder is offline, with "Check now" (POST mdvr-status).
- Live view UI (`BusLiveFeedTab`): one step: opening the tab or tapping a camera starts its video (no Start button; "Watch again" after the 10-min auto stop or "Try again" after an error). On open, every camera with a signal is warmed for 30 s (`live-url?all=1`, not audited, playlist asked every 5 s) so a tapped camera plays at once (≈60 KB/s per camera on the bus SIM during those 30 s). "Take picture" → "Save picture". Camera state "Not checked" = no report in the last 15 min; "Offline · last online N ago" (then Check now). CSP allows `https://<CMSV6 host>:16604` in connect-src and media-src (with blob:).
- Recordings (`BusRecordingsTab` + `RecordingPlayer`): tap a time chip to play it with mpegts.js (Apache-2.0; Lagaam HTTPS FLV, H.265 1080p + AAC sound). Controls: play/pause, ±10 s, timeline in recorder time, sound, full screen. Jumps ask `GET /api/transport-manager/buses/[busId]/recordings/play?date&channel&startS&offsetS` (managers, audit `MDVR_PLAYBACK`; link from `recordingPlaybackUrl`, PLAYBEG in ms) for a new stream; no picture within 10 s → asks again (up to 4 times: the recorder sometimes holds a request ~60 s). The day list is cached 10 min (`src/lib/mdvr/recordings.ts` `dayRecordings`, Redis `mdvr:recordings:<device>:<date>`, no session in it).
- `src/lib/mdvr/alarm-types.ts` (pure, client-safe): `alarmName(type)` (Lagaam "Alarm Type Desc" table linked from `docs/cmsv6-web-api.html` → `LAGAAM_ALARM_NAMES`, plus plain overrides; unknown → "Recorder alarm (type N)"), `classifyAlarm(type)` → `informational` / `normal` / `critical`.
- `src/lib/mdvr/alarm-notify.ts` (pure): `planAlarmNotifications` (drops informational, latest per type, critical first), `alarmDedupeKey`, `ALARM_DEDUPE_SECONDS`, `alarmMessage`, `alarmTitle`, `istClock`, `nearestPlace` (closest stop within 2 km). Tests: `src/test/mdvr-alarm-types.test.ts`.
- `src/lib/mdvr/channels.ts` (pure, client-safe): `ChannelHealth`, `newlyLostChannels`, `RecorderChannel`, `ChannelHealthState` (`LIVE` / `NO_SIGNAL` / `UNKNOWN`), `buildRecorderChannels`, `CHANNEL_HEALTH_MAX_AGE_MS` (15 min; older or offline reports show `UNKNOWN`).
- Channel names and health come only from the recorder. The old hand-set `mdvr_device_config.channels` JSONB (Gemini, default "CH2 ACTIVE") is no longer read or written.
- Columns (migration `20261201_mdvr_poll.sql`): `online`, `last_gps_at`, `last_latitude`, `last_longitude`, `last_speed_kmh`, `network`, `cmsv6_plate`, `channel_names TEXT[]`, `channel_health JSONB`, `channel_health_at`; table `mdvr_alarms`; cron job `mdvr-poll` (Vault secrets `campusfleet_url`, `cron_secret`).

### Fuel from Lagaam (Jan 2027, migration `20270130_fuel_lagaam.sql`)
Fuel sensors are wired to the Lagaam recorders; fuel is read like GPS (no driver entry). Owner: transport admin (own campus, writes audited); super admin reads every campus; nobody else (managers see only the level on the bus page).
- **Reading:** `getStatuses` (`cmsv6.ts`) adds `fuelLitres`, `odometerKm`, `engineOn` via pure `parseFuelFields` (`yl` 1/100 L, `lc` metres, `s1` bit 1 = ACC; units in `CMSV6_FUEL_UNITS`, **to confirm against the first bus with a sensor**). `yl` ≤ 0 or missing = no sensor (null, never 0). `tools/capture-cmsv6-status.mjs <deviceId>` (developer only, reads `CMSV6_*`, never prints them, drops jsession, rounds coordinates) saves one raw reply to `src/test/fixtures/cmsv6-status.captured.json`. Synthetic fixture `src/test/fixtures/cmsv6-status.json`.
- **Poll:** `pollMdvr` → `src/lib/fuel/poll.ts` `recordFuel(bus, status, freshAlarms)` for online recorders: `bus_fuel_readings` row only when level moved ≥ 0.5 L, odometer ≥ 1 km, ignition changed or 15 min passed (`track.ts` `shouldStoreReading`); last stored reading + detector memory in Redis `fuel:state:<busId>` (3 days; without Redis the latest row is read). `detectFuelEvents` (pure): REFUEL = rise > 5 L during a stop (vs the stop's lowest level) or alarm 46; DROP = fall > 5 L within 10 min during a stop (speed < 3 km/h or engine off) or alarm 47; level changes while moving ignored (slosh); a recorder-off gap with < 1 km driven compares across the gap. `fuel_events` upsert on `(bus_id, kind, at)`; the same kind within 15 min updates the existing row. A new DROP → `notifyUsers` to the bus campus's transport admins (type `FUEL_DROP`, url `/transport-admin/fuel?tab=events&event=<id>`, push tag `fuel-drop-<busId>`, data `{ kind: "FUEL_DROP", eventId, busId }`; the phone app opens the same path). Alarms 46/47 are now informational in `alarm-types.ts` (no extra `MDVR_ALARM` to managers).
- **Cost:** `src/lib/fuel/cost.ts` (client-safe) `FUEL_TYPES`, `FUEL_TYPE_LABELS`, `istDay`, `priceOn` (latest `effective_from` ≤ IST day per campus + fuel type), `refuelCost` (bill, else litres × price, else null = "Price not set"), `rupees`. `labels.ts` `fuelLine` ("Fuel: No fuel sensor fitted" / "Fuel: 104.4 L · odometer …"), `kmplText`, `NO_SENSOR_TEXT`, `PRICE_NOT_SET_TEXT`. `access.ts` `fuelAccess(role)` → `write` / `read` / null. `schemas.ts` zod bodies.
- **Nightly:** `/api/cron/fuel-daily` → `daily-server.ts` `runFuelDaily(day = yesterday IST)`: pure `daily.ts` `aggregateFuelDay` (km = odometer delta, else planned km of the day's runs from `routes.total_distance_km` → `km_source PLANNED`, shown as "estimated"; litres used = start − end + refuels − drops; km/L; cost = litres used × the day's billed price per litre, else the price list), `fuelAnomaly` (km/L > 15% below the bus's 30-day median of odometer days, or below expected km/L × 0.85 until 7 days of data), all rows in one `save_bus_fuel_days(p_rows)` RPC; deletes readings older than 400 days.
- **Summary:** `server.ts` `fuelSummary` (month cost, refuel spend, forecast = cost so far + per bus avg daily km (30 d) × remaining days ÷ median km/L × today's price (buses without a price are left out and named), avg km/L, low km/L days, unreviewed events, per-bus rows with sensor / last level / 30-day trend, cost per route (`splitCostByRoute`, km share of each day's runs) and per zone (`splitRouteCostByZone`, share of the route's stops per `stops.zone_id`), fuel cost per student ride from boarded `bus_reservations`). Also `listFuelPrices`, `setFuelPrice`, `listFuelEvents`, `updateFuelEvent`, `saveFuelReceipt` / `readFuelReceipt` (private Blob `fuel-receipts/<busId>/<eventId>.jpg` in the EVIDENCE store, ≤ 2 MB JPEG; only the pathname is stored), `updateFuelBus`, `latestFuelReading` (bus monitor `detail.fuel`), `loadFuelBasis` (median km/L + price for `route-optimizer`), `selectAll` (paged reads), `loadDayRuns`, `loadFuelDays`.
- **Route optimizer:** `resolveFuelBasis({ medianKmpl, pricePerLiter } | price)` → measured values, else `DEFAULT_FUEL_KMPL` 3.8 / `DEFAULT_FUEL_PRICE_PER_LITER` 90 with `estimated: true`; `computeFleetOrchestrationPlan(..., fuel)` returns `fuelBasis`; `/api/merges` passes `loadFuelBasis` of its buses.
- **Pages:** `/transport-admin/fuel` (`src/components/transport-admin/fuel/FuelView.tsx`: Overview, Buses (edit fuel type / tank / expected km/L), Events (bill, receipt photo, note, reviewed; `?tab=events&event=<id>` opens one), Prices (form + history), Breakdown; hub card + "Fuel" sub-nav), `/super-admin/fuel` (same view, `readOnly`). Bus monitor (`/transport-manager/buses/[busId]`, `BusOverviewTab`) shows `fuelLine(detail.fuel)`.

| Route | Methods | Access | Tables |
|---|---|---|---|
| /api/transport-admin/fuel/prices | GET, POST | MW `transport_admin` + `super_admin` (writes `transport_admin`) + H `fuelAccess` + `getCampusScope` | fuel_prices, campuses, audit_logs |
| /api/transport-admin/fuel/events | GET `?busId&from&to&kind&unreviewed&limit` | same | fuel_events, buses, fuel_prices |
| /api/transport-admin/fuel/events/[id] | PATCH `{ billRupees?, note?, reviewed? }` | same (write) | fuel_events, audit_logs |
| /api/transport-admin/fuel/events/[id]/receipt | POST `{ image }`, GET (JPEG, `private, no-store`) | same | fuel_events, Blob (EVIDENCE) |
| /api/transport-admin/fuel/buses/[busId] | PATCH `{ fuelType?, tankCapacityL?, expectedKmpl? }` | same (write) | buses, audit_logs |
| /api/transport-admin/fuel/summary | GET `?month=YYYY-MM&campusId=` | same (read) | bus_fuel_days, bus_fuel_readings, fuel_events, fuel_prices, trips, routes, route_stops, stops, transit_zones, bus_reservations |
| /api/cron/fuel-daily | GET `?day=` | CRON_SECRET | bus_fuel_readings, fuel_events, bus_fuel_days (rpc `save_bus_fuel_days`) |

- **DB:** `buses.fuel_type` (DIESEL/PETROL/CNG/EV), `tank_capacity_l`, `expected_kmpl`; `bus_fuel_readings` (400 days), `fuel_events` (unique `bus_id, kind, at`), `fuel_prices` (unique `campus_id, fuel_type, effective_from`), `bus_fuel_days` (PK `bus_id, day`); RLS on, service role only; rpc `save_bus_fuel_days`, `trigger_fuel_daily`; pg_cron `fuel-daily` `0 19 * * *` UTC. `resolveApiAccess`: a rule with both `roles` and `write` now uses `write` for non-GET methods (first such rule: fuel). Audit codes `FUEL_PRICE_SET`, `FUEL_EVENT_UPDATED`, `FUEL_RECEIPT_SAVED`, `FUEL_BUS_SETTINGS`. Tests `src/test/fuel-{cmsv6,track,poll,cost,daily,access}.test.ts`.

**Model (migration `20261124_face_model_auraface.sql`):** face-service uses AuraFace v1 (Apache-2.0, ResNet100, 512-d; model_version `yunet2023mar+auraface-v1+minifasnet-v2v1se/1`, provisional threshold 0.55). `face_templates.embedding` and `bus_security_incidents.face_embedding` are `vector(512)`; the migration deletes old 128-d templates (demo data), so everyone re-enrolls.
**Multi-angle scan:** `LiveFaceCapture` faceid mode takes 6 frames: straight, challenge side, other side, chin up, chin down, straight (`pitchRatio` vs the student's own straight value; up/down only need opposite directions). enroll-v2 accepts up to 6 frames and, for 6, checks the side order (`checkTurnOrder`). Every accepted angle is stored, so door cameras match turned or tilted faces.
**Sheet** renders through a portal to `document.body` (the header's backdrop-filter made `fixed` sheets open inside the header, e.g. the notification panel on /driver).

**More looks per student (migration `20261123_face_templates_variety.sql`, apply after 20261120):** `face_templates.source` adds `ENROLLMENT_EXTRA` (enroll-v2 `mode: "add"`, e.g. glasses on/off; onboarding "Add a second look"; max 8, never replaces the main scan) and `GATE_ADAPTIVE` (processor: BOARDED on own bus roster with distance ≤ 0.6 × threshold → rpc `add_gate_face_template`, one per day, newest 3). A fresh enrollment revokes all looks. Matching already takes the closest template. Capture: whole-head framing (`headBox`, `HEAD_CUT`), ID-style portrait crop (head ≈ 55% of height), enrollment frames up to 960 px.

**Unknown persons (migration `20261125_intruder_sightings.sql`):** an unknown face at the IN door goes through rpc `record_intruder_sighting` (per-bus advisory lock): if it matches the stored face of an open `UNAUTHORIZED_INTRUDER` incident on that bus within `INTRUDER_MATCH_WINDOW_H` and the match threshold, it is added to `bus_incident_sightings` (`sighting_count`, `last_seen_at`) with no new conductor/manager alert (ops event `INCIDENT_UPDATED`); otherwise a new incident. A retried capture is not counted twice. The manager Security Center shows "Same person seen N times" and every sighting photo (`/api/biometrics/evidence/:id?sighting=:sid`, each view logged). Retention clears sighting photos with the crops.

**Rules fixed in the end-to-end audit (gate + enrollment):**
- Gate reservation is the one for the capture's trip (`pickReservation`: same trip, else same shift without a trip). A bus with a morning and an evening run no longer marks the wrong reservation, and the reservation's `trip_id` is never moved.
- One Face ID attendance row per student per trip (was per bus per day). Attendance and reservation writes throw on error, so the capture is retried (`FAILED`) instead of showing BOARDED with nothing saved; the event log and alerts are written after them.
- No GPS fix → `latitude/longitude` null from the driver phone (was the first stop) and `decide({ gpsKnown: false })` raises no off-stop alerts.
- Crew phone sends `?tripId=` (the run on screen); `resolvePhoneDevice` uses it only if it is that crew member's open trip today, else the running trip, else the next by shift start.
- Heartbeat: `captureEnabled` follows `validation_locks.faceId` (was `attendance_mode`), `cropSizePx` 480 (agent crops 4.2x the face for MiniFASNet), and it retries up to 5 pending/failed captures of that bus (`waitUntil`).
- Face service 401/403/404/408 and missing config are retryable (only 400/413 are final), so a misconfiguration no longer rejects captures for good.
- `/api/gate/occupancy`: crew only for the bus they crew today (`crewsBusToday`, shared with `captures/[id]`).
- Enrollment: anti-spoof counts only on frames that passed quality; the challenge turn side is checked when the face service sends `quality.yaw_signed` (`checkEnrollmentPoses(…, { side, signed })`, code `WRONG_TURN_DIRECTION`); `x-request-id` is a random UUID (was the student id); a missing match threshold returns 503 JSON.
- Withdrawal: students cannot withdraw from Settings; `delete_user_account` cascades `biometric_consents` and `face_templates`, and `runBiometricRetention` calls `withdrawAndErase`. In `withdrawAndErase`, consent update and template delete must succeed (else 500); evidence delete errors are logged and left for the retention job; automated erasure logs `actor_user_id = null`.
- Onboarding loads `GET /api/biometrics/consent` so an enrolled student sees "Set up" after a reload; the capture screen stores the camera stream before other calls so it is always stopped.
- Driver gate console shows camera permission / https / no-detector errors to the driver.
- Not fixed here: face-service `pad` query is outside the signature; `bus_gate_events` / incidents still write 0,0 when GPS is missing (NOT NULL columns, `gps_missing` in metadata).


**Gotchas:**
- `ROLE_RULES` lists `/api/biometrics/calibration` and `/api/biometrics/verify-gate`, but neither route exists (dead rules, api-access.ts L55 and L71).
- `/api/gate/captures/[id]` is public at middleware because of the raw `startsWith` (L94). The handler's own session check is the only guard.

## 10. Telematics / live location

**Purpose:** GPS from ESP32 devices, the recorder poller or the driver console, stored in Redis only (live fix 120 s, last fix 7 days), polled by clients.

**Pages:**
- `src/app/driver/*` (`DriverConsoleView`, `DriverLiveRadarView`)
- `src/app/transport-manager/live` (`LiveFleetTelematicsView`)
- `ConductorLiveRadarView`, `SmartTransitCockpit`, `FullScreenLiveRadarView`

**API routes:**

| Route | Methods | What it does | Auth |
|---|---|---|---|
| /api/telematics/live | GET, POST | GET `?busId=` reads `telematics:bus:*`, else `telematics:last:{bus}`, plus `telematics:rfid:latest:{bus}` for staff (the `all` / `history` / `stats` modes were removed with MongoDB). POST writes the alias keys and the last fix | device (GET any session, write STAFF) |
| /api/telematics/devices | GET, POST | Map a GPS device to a bus; maintains device_bus_map, device_bus_number, device_status, unmapped list, latest_esp32_status | MW MANAGE |

Tables for `/api/telematics/devices`: buses, audit_logs.

**Lib:**
- `src/lib/redis.ts` `cacheSet`: skips values over `MAX_CACHE_VALUE_BYTES` (900 KB) and logs only the error message (Upstash errors echo the whole command, i.e. the cached data).
- `src/lib/telematicsService.ts`: `telematicsService` with `startPolling(busId, 2500)`, which hits `/api/telematics/live?busId=` (L150-190), and `subscribe`.

**Camera seat check & unified Security Center** (`src/lib/mdvr/seat-check.ts`, rules `seat-check-rules.ts`, face-service `POST /v1/seats` + `POST /v1/frame`; migrations `20261213_camera_seat_check.sql`, `20261222_security_seat_alerts_and_alarms.sql`): per camera with the "Seat check" camera function (`camera_functions.CHn.seats`). Seats are marked once on an empty-bus picture (Bus Fleet → Cameras → "Mark seats", `SeatMarkingSheet`: live sub-stream picture → drag one box per seat backrest + a "Cabin" box; `GET|PUT /api/transport-admin/buses/[busId]/cameras/seats?channel=CHn`, PUT admin + transport admin, audit `SEAT_CHECK_MARKED`, RPC `save_seat_calibration` stores `camera_seat_calibrations` and the picture as the first `camera_seat_references` row, clearing old references). Runner `runSeatCheck` from `pollMdvr` (parallel with head count): trip IN_PROGRESS → every 2 min one **main-stream (1080p)** 5-frame FLV clip with HLS fallback (`captureCameraClip`, ~70–110 KB so back rows 4–8 stay sharp) → `/v1/seats` (`include_frame: true`, up to 12 references, `D-FINE-S Crowd` with 3 top tiles + zoomed center-back aisle tile) → classifies each seat as `person` / `object` (only when optional `YOLOX-s` bag detector matches `backpack`/`handbag`/`suitcase`; raw sunlight change never fires `NON_HUMAN_OBJECT`) / `hidden` / `empty` → `bus_seat_checks` row (`occupied`, `unmarked`, `object_seats`, `seat_details`, `hidden`, `far`, `camera_moved`). Actionable alerts (2 checks in a row, 15 min quiet) upload the proof JPEG privately (`storeEvidence`, purged after 30 days in `runBiometricRetention`) and insert a `seat_check_alerts` row storing **all marked seat boxes** in `overlay_boxes` (`UNMARKED_RIDER` / `NON_HUMAN_OBJECT` / `CAMERA_MOVED`). `/transport-manager/security` (`SecurityIncidentsCenterView`, URL-synced `?tab=seats|door`; routine Lagaam alarms removed per Dec 2026) shows 2 tabs: **Seat checks** (`SecuritySeatAlertsTab` with subtle outline for all checked seats + bold flagged seats + person/bag SVG overlays + one-tap `Mark non-human` & resolve sheet), and **Face camera** (`bus_security_incidents` incl. failed `BUS_FACE_SCAN` and low-speed `PASSIVE_BUS_SCAN` alerts with private proof photos + recent verified/auto-boarded `att-buscam-*` check-ins with proof photo & GPS from `/api/transport-manager/face-scans`; migration `20261222_attendance_face_proof.sql`; `runPassiveFaceScan` runs in `pollMdvr` whenever trip is `IN_PROGRESS` and `speed < 10 km/h`, max once per 60 s per bus, auto-boards `ASSIGNED` riders, updates `last_seen_at` for `BOARDED` riders, and alerts on unverified faces with GPS; respects `FACE_ID`/`ALL` policy standby). Manager bus view: `SeatCheckCard` on the Live camera tab shows `object_seats` too.

**Seat map** (`src/lib/seat-map.ts`, client-safe): `buses.seat_map` jsonb `{ v: 1, layout: "2x2", rows, backBench, removed: ["1C","1D"] }` (migration `20261212_bus_seat_map.sql`). Seat names unchanged (row + letter, `M` = back-bench middle), so window/aisle/partner rules and old bookings keep working. `busSeatList(bus)` = real seats in seat order (front first) or, without a map, the old `generateSeatLayout` grid; used by the seating engine (`seat-allocation-engine.ts`, `students/seating.ts`), `reservation-engine.ts`, `board-self-service`, the conductor `SeatMapTab` (via `crew/duty.ts` `bus.seatMap`). Teacher seats are still the first `teacher_seats_count` seats in that order (teachers seated first; students by their preferences), so they are never a removed seat. Edited in the Add/Edit bus form (`TransportAdminBusForm` + `SeatMapGrid`: template + tap to remove); saved with `PUT /api/transport-admin/buses/[busId]/seat-map` (GET managers, PUT admin + transport admin, audit `BUS_SEAT_MAP`) → `lib/admin/seat-map.ts` → RPC `save_bus_seat_map` (one transaction: map + capacity = seat count + frees today's/future reservations on removed seats so they are reseated). Bus 4 seeded by the migration: 2+2, no 1C/1D (door), 8 rows incl. back bench of 5 = 31 seats. Bus selects that need the map use `select("*")` / `buses(*)` so nothing breaks before the migration.

**Bus Data Sources** (`/transport-admin/data-sources`, `BusDataSourcesView`; hub card + RFID & IoT nav + Bus Fleet nav): one card per bus with every device that feeds it: live position source (setting), video recorder (link via `GET/POST /api/transport-manager/mdvr/devices`), GPS unit / RFID reader ids (`buses.gps_device_id` / `rfid_device_id`, edited in ESP32 Terminals), door cameras (`gate_devices` count). `GET|PUT /api/transport-admin/data-sources` (GET MANAGE; PUT admin + transport admin, audit `BUS_LOCATION_SOURCE`). Lib `src/lib/telematics/data-sources.ts` (`listBusDataSources`, `saveLocationSource`), `sources.ts` (`acceptLocation`, `getLocationSourceSetting`, `lastSeenByKind`; Redis `telematics:src:<busId>:<kind>` 90 s, `telematics:src-setting:<busId>` 5 min), `source-kinds.ts` (client-safe `chooseSource`, labels). Kinds: `recorder` (MDVR poller), `gps_device` (signed device or `x-device-key` on POST telematics/live), `phone` (session); decided on the server, never from the body. Setting `buses.location_source` (migration `20261211_bus_location_source.sql`; missing column → auto): `auto` = first reporting kind in order recorder → gps_device → phone; a fixed kind wins while it reported in the last 90 s, else falls back in that order. A dropped report: `recordBusLocation` returns null and POST telematics/live answers `{ success: true, location: null, ignored: true }`.
**Gotcha:** each POST to telematics/live writes the same location under many alias keys (`{id}`, lowercase, `bus-{id}`, `Bus {id}`, `{num}`...; L190-213).

## 11. Dispatch / merges / crew / demand

**Purpose:** dispatch configuration, duty blocks, crew assignment, bus merges and merge points, demand.

**Pages:** `src/app/transport-manager/{combine-buses,demand,drivers,trips,page}`. Components: `TransportManagerMergesView`, `TransportManagerDemandView`, `TransportManagerCrewView`, `ManagerTodayTripsView`, `TransportManagerHubView`, `CrewBusSelectorModal`.
- Passenger demand (`/transport-admin/demand`, moved from the manager portal (Dec 2026); `/transport-manager/demand` redirects there; `/api/staff/route-analytics`): "Assigned" = in-service buses whose `current_route_id` is the route (before: distinct buses on its trips, shown as 1 when there were none). "Assign buses" (admin / transport admin only, `canAssignBuses`) opens the Bus routes board (`/transport-admin/bus-routes`, see Fleet plan). Managers change a single run's bus on the dispatch board.

**API routes:**

| Route | Methods | Auth | Tables |
|---|---|---|---|
| /api/dispatch | GET, POST | MW STAFF + H | dispatch_configs, buses, audit_logs |
| /api/dispatch/duty-blocks | GET, POST | MW STAFF | trips, buses, routes, shifts, staff, users, audit_logs |
| /api/merges | GET, POST | MW MANAGE; H accepts a session or a cron header (L152-155) | bus_merge_points, bus_merge_suggestions, attendance_reconciliation_runs, attendance_records, bus_reservations, bus_reservations_full, buses, routes, shifts, audit_logs |
| /api/merges/points | GET, POST, DELETE | MW MANAGE, no H | bus_merge_points, routes, stops, audit_logs |
| /api/staff/assign-crew | POST | MW MANAGE | staff, trips, users, audit_logs |

**Lib:** `src/lib/duty-blocks.ts`: `categorizeShifts`, `buildDutyBlocks`, `rotateDutyBlocks`, `autoAssignDutyBlocks`, `reconcileDutyTrips`. The orchestration functions in `route-optimizer.ts` (§7) also belong here.

## 12. Maintenance

**Pages:**
- `src/app/admin/maintenance` (`AdminMaintenanceView`)
- `src/app/transport-admin/maintenance` (`StaffMaintenanceView`)
- Driver checklist inside `DriverConsoleView`

**API routes:**

| Route | Methods | Auth | Tables |
|---|---|---|---|
| /api/maintenance | GET, POST | MW STAFF | maintenance_logs, buses, audit_logs |
| /api/maintenance/requests | GET, POST | MW STAFF | maintenance_requests, audit_logs |
| /api/maintenance/requests/[id] | GET, PATCH | MW STAFF | maintenance_requests, audit_logs |
| /api/maintenance/upload | POST | MW STAFF | Blob `put`, public (L62-63) |

## 13. Salary / payroll

**Pages:**
- `src/app/admin/salary`, `src/app/transport-admin/salary` (`StaffSalaryManagementView`)
- `StaffPayoutCredentialsCard`

**API routes:**

| Route | Methods | Auth | Tables |
|---|---|---|---|
| /api/staff/salary/profile | GET, PUT | MW STAFF + H | staff, staff_payroll_full, staff_salary_configs, staff_salary_payouts |
| /api/staff/salary/admin | GET | MW admin + transport_admin, no H | role_salary_defaults, staff_payroll_full, staff_salary_payouts |
| /api/staff/salary/admin/role-defaults | PUT, POST | same | role_salary_defaults, staff, staff_salary_configs |
| /api/staff/salary/admin/staff-config | PUT | same | same |
| /api/staff/salary/admin/disburse | POST | same | staff_payroll_full, staff_salary_configs, staff_salary_payouts |

**Lib:**
- `src/lib/razorpay-payouts.ts`: `generatePayoutReference`, `getOrCreateContact` (v1/contacts), `getOrCreateFundAccount` (v1/fund_accounts), `executeSalaryPayout` (v1/payouts). Env: RAZORPAYX_ACCOUNT_NUMBER.
- `src/lib/payroll-crypto.ts`: `encryptSensitiveField`, `decryptSensitiveField` (PAYROLL_ENCRYPTION_KEY, falling back to JWT_SECRET or the service key), `maskBankAccount`, `maskUpiId`, `isValidIfsc`, `isValidUpiVpa`.

**Migration:** `20261102_staff_payroll_and_salary_automation.sql`.

## 14. Chat (Postgres, migration `20261223_chat_postgres.sql`)
- **Groups (fix Dec 2026, migration `20261230_chat_channels_fix.sql`):** campus / class / bus groups were never created: 20261225 made `chat_conversations.bus_id` BIGINT and `class_id` UUID but `chat_sync_channels` inserted text, so every sync failed (only a `[chat] channel sync failed` warning) and only the Main group existed. The function now casts, and saves each row on its own (a bad row is skipped with a warning). Sync runs on the chat list load at most every 10 min (`chat:sync:channels_last_run`, set only on success).
- **Bus groups follow the current bus (Dec 2026, migration `20261231_chat_leave.sql`):** `userAttributes` takes a student's bus from bookings for today and later (live statuses), else the bus on their route; crew from `bus_crew_assignments` plus today's runs (a one-day swap adds that bus for the day). Before, the last 3 bookings of any date kept people in old bus groups. `trackBusGroups` compares with `chat_user_settings.settings.autoBusGroups` (server-only key), calls rpc `chat_leave` for groups left and stores `busGroupNotice` ({left, joined, at}); `GET /api/chat/conversations` returns `busNotice` (3 days) → banner "You now ride Bus 37 … left the Bus 44 group" (dismiss: localStorage `chat:busNotice:seen`). Opening a chat you are not in (`?c=bus-44`) shows `NotInChat` with buttons to your current bus groups. Nothing changes when a bus lookup fails (`busKnown`).
- **Sender photos (Dec 2026):** `GET /api/chat/avatar/:userId?c=<conv>` serves the sender's account photo, else their pass photo (private storage / old data URL), only to people in that chat and only for someone with a message in it; 404 → initials (`SenderAvatar` in `ChatMessageBubble`). Private cache 1 h.
- **Message layout (Dec 2026):** "mine" only by account: the messages API adds `mine` from the session (the old "same student name" rule made everyone's messages look like yours). Group chats show the sender's name and initials avatar in a fixed colour (`senderColor`) on the first message of a run (`startsRun`: same person within 5 min), a date chip per day (`chatDayKey`, `formatChatDateHeader`: Today / Yesterday / weekday / 12 Dec), 12-hour times (`formatChatTime`, en-IN), system messages (`senderId "system"`) centred.
- **Location sharing (Dec 2026):** the map-pin button in the composer (after a confirm) reads `navigator.geolocation` and sends `POST /api/chat/messages { conversationId, location: {latitude, longitude, accuracyM} }`; the message is text "📍 Location" with an attachment `{type: "location", url: Google Maps link, latitude, longitude, accuracyM}` (no new column). `ChatLocationCard` shows an OpenStreetMap preview with a pin and opens Maps. Helpers in `src/lib/chat/location.ts` (`cleanLocation`, `mapsUrl`, `mapPreview`). The @ button types "@" and opens the role list.
- **Phone layout (Dec 2026):** `src/app/chat/layout.tsx` exports `viewport.interactiveWidget = "resizes-content"` (Android: keyboard shrinks dvh); `ChatLayoutShell` locks page scroll and follows `visualViewport` (iOS), hides the app header on a phone while a chat is open (`?c=`; `ChatThreadHeader` then clears the notch); `ChatPortalView` keeps the latest message in view when the list resizes (ResizeObserver) unless scrolled up.

**Pages:**
- `src/app/chat/*`
- `src/components/chat/*`: `ChatPortalView`, `GroupDetailsModal`, `MessageActionsMenu`, `settings/*`
- `src/types/chat.ts`

**API routes** (all session; H uses `getSession`):

| Route | Methods |
|---|---|
| /api/chat/conversations | GET, POST, PATCH, DELETE |
| /api/chat/messages | GET, POST, PATCH, DELETE |
| /api/chat/polls | POST |
| /api/chat/reactions | POST |
| /api/chat/settings | GET, PUT |

**Lib:**
- `src/lib/chat/store.ts` (server; MongoDB removed Dec 2026): `syncConversationsFromDatabase` (rpc `chat_sync_channels`: operations, emergency, maintenance, every campus, bus `bus-<number>`, class `class-<id>`; every 10 min, Redis `chat:sync:channels_last_run`), `getUserConversations` (same who-sees-what rules; rpc `chat_enroll`; several `.in()` / `.contains()` queries, no `.or()` with user values; Redis `chat:user:channels:<user>:<role>` 30 s), `getConversationMessages` (Redis `chat:msgs:<conv>` 60 s), `sendChatMessage` (rpc `chat_send_message`: message + last line together), `voteChatMessagePoll` (rpc `chat_vote_poll`, row lock), `toggleMessageReaction` (rpc `chat_toggle_reaction`, row lock), `updateChatMessage` / `deleteChatMessage` (own messages only), `getChatUserSettings` / `updateChatUserSettings` (`chat_user_settings.settings` JSONB, allow-listed fields), `canAccessConversation`, `getMessageConversationId`. Avatars / `getInitials` live in `src/types/chat.ts`.
- Tables: `chat_conversations` (`member_ids` TEXT[] + GIN index), `chat_messages` (FK, cascade), `chat_user_settings`. RLS on, service role only. Old MongoDB history was not copied.
- `src/lib/chat-audio.ts`: `NOTIFICATION_TONES`, `playNotificationTone`.


## 15. Notifications
- **Tables:** `notifications` rows are written by bookings, bookings/cancel, boarding/scan, boarding/roaming, payments/approvals and seat-partner-requests.
- **Recipients:** commuter messages go only to commuter accounts (`src/lib/notifications/recipients.ts`). Applied in roll call (`COMMUTER_ROLES`), roaming seat-hold, boarding/scan (denied + verified, `users.id`), bookings/cancel standby promotion, seat-partner invite, shift time change (`lib/shifts/changes.ts`), gate processor rider messages ("Your bus is waiting", "Wrong bus"), and leave-early reviewer notice (class teachers filtered to `TEACHER_ONLY`; managers when none). Not changed: payments/approvals (billing), SOS and staff alerts. Halt requests and `students/home` send no notifications.
- **Seat notifications (migration `20261117_seat_notifications.sql`, apply in SQL Editor):** Postgres triggers write the rows, so every path is covered (5-minute `boarding_chart_tick`, manager `manager_cancel_run`).
  - `trg_notify_chart_ready` on `trips` (`manifest_locked` false → true): `CHART_READY` to every student and teacher still on the trip.
  - `trg_notify_seat_change` on `bus_reservations`: `SEAT_CONFIRM` when `needs_confirmation` turns on; `SEAT_RELEASED` when status → CANCELLED with `cancel_reason` `NOT_CONFIRMED_AFTER_ABSENCE` or `RUN_CANCELLED` (student cancellations have no reason and are skipped).
  - Text comes from `_ride_label(trip, stop)`: "Bus 37 · Morning Pick-Up · Route · leaves Stop at 07:45 AM". No trip codes.
  - `trg_notifications_owner_fix` (BEFORE INSERT): older routes insert `students.id` as `user_id`; it maps it to `students.user_id` (the FK is to `users.id`). The migration also fixes old rows.
  - New column `notifications.url` (where a tap goes).
- **Inbox:** `GET /api/notifications` (latest 30 + unread count), `PATCH /api/notifications` (`{ids}` or `{all:true}` → read). Session only; rows filtered by `session.userId`. Lib `src/lib/notifications/inbox.ts` (`listInbox`, `markRead`; reads without `url` until the migration runs). UI `src/components/common/NotificationBell.tsx` in `UnifiedAppHeader`: badge + `Sheet`, adaptive jittered polling (120–140 s with Web Push subscribed, 60–70 s without push; paused while hidden/offline; 5 s resume cooldown; `[audience]` dep fixed).
- **Cancelled runs (migration `20261118_rehome_cancelled_runs.sql`, apply in SQL Editor):** a `RUN_CANCELLED` reservation is moved to another run on the same route, shift and day (most free seats first) while that run's final chart is still open. `_rehome_reservation(id)` does one move and writes `SEAT_MOVED`; `_notify_seat_change` tries it at cancel time before sending "bus cancelled"; `rehome_cancelled_riders()` runs after a trip insert or bus change (statement triggers) and every 5 min (pg_cron `rehome-cancelled-riders`). Student-cancelled and not-confirmed seats never move; another route is never used. Needed because `bus_reservations` is unique per (student, shift, date) and the chart's ON CONFLICT skipped these students. Teachers on a cancelled run are not moved yet.
- **Push to a closed app:** see "Push notifications" below. `notifyUsers` (`src/lib/notifications/notify.ts`) writes the in-app rows and sends push; used by the head-count alert and MDVR alarms / camera-signal-lost. Other callers still insert rows directly (in-app only).
- **Preferences:** `/api/users/notifications` (users table; migration `20260924_add_notification_prefs.sql`).
- **Departure alerts:** `bus_departure_alerts`, through `/api/boarding/roaming` and `BusDepartureAlertModal` (hidden while a roll call is open; the alarm now starts the roll call, see "Roll call").

### Push notifications (Web Push)
- **Call-style alerts (SOS and roll call only):** `src/lib/push/ring.ts` `ringUsers(ids, input & {tag}, stillRinging?)` = `notifyUsers` with push `ring: true` (sw.js: call-like vibration `RING_VIBRATE`, stays on screen, high urgency) and then 2 more pushes 30 s apart (`waitUntil`, callers set `maxDuration = 90`) to people who have not answered. Answered = tapped or dismissed the notification or the in-app ringing screen → `POST /api/push/ack {tag}` (any signed-in user; tag must match `sos-…` / `rollcall-…`, `ring-rules.ts` `isRingTag`) → Redis `ring:ack:<tag>:<userId>` (15 min); roll call also stops for students who answered (`roll_call_answers.answer <> NO_REPLY`). `RingingScreen` (root layout) shows a full-screen alert with a two-tone ring (Web Audio, 30 s) when the app is open (sw.js posts `cf-ring`); its buttons work like the notification actions (`?pushAction=`). Used by: roll call start/remind (`roll-call.ts` `notifyStudents`), rider SOS (`/api/students/sos`: conductor → `/conductor`, managers → `/transport-manager/security`), crew SOS (`/api/crew/sos`: medical/breakdown ring, traffic is a normal notification; managers were not notified at all before). Websites cannot show a native incoming-call screen or custom ringtone; that needs a native app.
- **Bus calls in the phone app (Dec 2026):** roll call push data now carries `busNumber`, `shiftName`, `departs`, `callerName` (conductor, from `staff`), `reminder` for the app's WhatsApp-style call screen, which speaks the message on the phone (no voice service). **Arrival reminders** (`src/lib/boarding/arrival-calls.ts` `checkArrivalCalls`, rules in `arrival-call-rules.ts`, tests `src/test/arrival-calls.test.ts`): after each live fix `POST /api/telematics/live` runs it in `waitUntil` (route `maxDuration = 90`). Inbound shifts (`shifts.direction = HOME_TO_CAMPUS`) with an `IN_PROGRESS` trip today; stops after `trips.current_stop_index`; ETA = bus → next stop (straight line × 1.35 ÷ GPS speed, 22 km/h when slow) + route stop offsets (`estimatedStopOffsets`). ≤ 10 min: notification `BUS_ARRIVING` (commuter audience); ≤ 5 min: `ringUsers` with tag `busstop-<sha1(trip:stop)>` (no trip id to riders) for students with `users.notification_preferences.arrivalCall = true`, a notification for the rest. Not for boarded/checked-in or off-list bookings. Redis: `arrive:tick:<busId>` (30 s NX, one check per bus), `arrive:plan:<busId>` (45 s), `arrive:<tripId>:notice|call:<userId>` (6 h NX, once per trip); no Redis → nothing sent. iOS ring sound for bus calls is `cf_call.wav` (24 s, `RING_SOUND_CALL_LONG`). `POST /api/users/notifications` now keeps only boolean switches and **merges** with the saved ones (the website and the app each send only their own switches).
- **Env:** `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (secret), `VAPID_SUBJECT` (`mailto:…`) (the browser gets the public key from `GET /api/push/public-key`, so there is no `NEXT_PUBLIC_` copy). Generate once with `npx web-push generate-vapid-keys`. Missing keys → `isPushConfigured()` false, `sendPush` returns `configured:false`, only in-app rows are written. Keys are never logged.
- **Table:** `push_subscriptions` (migration `20261209_push_subscriptions.sql`, apply in SQL Editor): `id`, `user_id` → `users.id` (cascade), `endpoint` unique, `p256dh`, `auth`, `user_agent`, `created_at`, `last_used_at`, `last_error`. RLS on, no policies (service role only). Not in `database.types` yet (cast as `any`). Missing table → `configured:false` / 503.
- **Routes:** `POST /api/push/subscribe` (session; zod `PushSubscriptionJSON`; endpoint must be a browser push service: FCM, Mozilla, Apple, WNS; upsert by endpoint bound to `session.userId`; newest 10 per user kept), `DELETE /api/push/subscribe` `{endpoint}` (own rows only), `GET /api/push/public-key` → `{ key | null }`. Any signed-in user (no `ROLE_RULES` entry).
- **Lib:** `src/lib/push/types.ts` (contract: `PushPayload`, `PushResult`), `send.ts` (`sendPush`, `isPushConfigured`, `getVapidPublicKey`; TTL 300 s, urgency `high` when `requireInteraction`, 10 at a time, 404/410 → row deleted (`pruned`), else `last_error`; success → `last_used_at`), `endpoint.ts` (`isAllowedPushEndpoint`), `subscriptions.ts` (`saveSubscription`, `removeSubscription`, zod schemas). `src/lib/notifications/notify.ts` `notifyUsers(userIds, { title, message, url, type, push })`: inserts rows (retries without `url` before migration 20261117), push via `waitUntil`; never throws.
- **Service worker:** `public/sw.js` (`CACHE_NAME` `campusfleet-v5`): `push` → `showNotification` (icon/badge `/icon.svg`, `tag`, `requireInteraction`, up to 2 `actions`, `data.url`); `notificationclick` focuses an open tab on that path or opens it; an action button adds `?pushAction=<id>`. Only same-origin URLs are opened.
- **Client:** `src/lib/client/push.ts` (`pushSupported`, `pushPermission`, `getPushStatus`, `enablePush` (call from a tap), `disablePush`, `PUSH_STATUS_LABEL`). iPhone/iPad only in the Home Screen app (iOS 16.4+): status `needs-install`.
- **UI:** Settings → Notifications → "Notifications on this phone" (`src/components/common/settings/PushNotificationsRow.tsx`, words On / Off / Blocked in browser settings / Install the app first on iPhone). `src/components/common/EnablePushCard.tsx` one-time prompt (dismissal in localStorage `campusfleet_push_card_dismissed`), placed on the student home (`CommuteHome`) and the conductor hub. Shared hook `src/components/common/usePushToggle.ts`.
- **Known gap:** the head-count alert sends the conductor to `/transport-manager/buses/<id>`, which conductors cannot open (same URL as before push).

### Leave early (teacher gate pass)
- **Flow:** student opens `/portal/leave-early` (link "Need to leave early?" on My Commute), picks an earlier ride home and writes a reason → class teachers are notified (managers if the class has no teacher) → teacher decides on `/teacher/gate-passes` → student is notified.
- **Options** (`src/lib/students/leave-early.ts`, `getLeaveEarly`): active CAMPUS_TO_HOME shifts leaving after now and before the class's usual outgoing shift today (`class_shift_schedules`), with a SCHEDULED/DELAYED run that has a bus on the student's route. Students see shift name, time and bus numbers; never trip ids. One open request per student per day (`uq_early_dep_open_per_day`).
- **Decision** (migration `20261119_leave_early.sql`, rpc `review_early_departure`, one transaction): only managers or a teacher of the student's class (`class_teachers`); only today's PENDING requests. Approve → books the run of that shift on the student's route with the most free seats (`assigned_by = MANUAL`, pick-up at the campus stop like the chart), cancels the usual ride home (`cancel_reason = LEFT_EARLY`), stores `booked_trip_id`, audit log + notification. Reject → notification, usual ride unchanged.
- **Chart:** trigger `trg_skip_outgoing_after_leave_early` stops `boarding_chart_tick` from re-adding the usual ride home that day.
- **Boarding:** `/api/boarding/scan` lets a student leave before their class's outgoing shift only with a booking on that exact run (was: any approved request created "today" in UTC).
- **Teacher list:** `src/lib/teachers/gate-passes.ts` (`listGatePasses`, `reviewGatePass`), used by the page and the API. A PENDING request from an earlier day shows as Expired.
- **Types:** `review_early_departure` and `booked_trip_id` are not in `database.types.ts` until it is regenerated after the migration (rpc call is cast).

- **Teacher timetable screen:** switching a day on fills the class's usual shifts; saving a day that is on with no shift is refused (client and `POST /api/teacher/schedule-shift` 400). Before, it was silently saved as a day off.
- **Fleet plan** (migration `20261122_fleet_assignments.sql`, apply in SQL Editor; `src/lib/manager/fleet-plan.ts`, `GET/POST /api/transport-manager/fleet-plan`):
  - `/transport-admin/bus-routes` (moved from `/transport-manager/bus-routes`, which now redirects; page admin + transport admin via `isRouteBoardRole` / `ROUTE_BOARD_ROLES` in `security/actor.ts`; POST fleet-plan `ROUTE` / `ROUTES` also admin + transport admin only (403 for managers), `CREW` stays MANAGE. Hub card "Bus Routes Board", nav in the Bus Fleet and Routes groups. Components still in `components/transport-manager/fleet-plan/` (`BusRoutesView` + `BusRouteBoardParts`, `@dnd-kit/core` MIT). Tour `transport-admin-bus-routes-v1` (`taBusRoutesTourSteps()`, anchors `ta-bus-routes-stats|route|bus|pool-wide|pool|search`); guide tasks `allocate-bus`, `replace-bus` + 3 FAQs, welcome card (guide version 6)): bus → route board (`buses.current_route_id`, from the next plan, 00:05 IST). Each route card has one slot per bus needed (`busesNeeded`: riders × 1.1 ÷ average seats of in-service buses; riders = `students.primary_route_id`) plus one spare slot; a side panel (large screens) or "Not on a route" sheet (phones) lists unassigned buses and is a drop target to take a bus off. Drag a bus onto a slot, or onto a bus to replace it (the dragged bus needs the same or more seats; the replaced bus goes to the dragged bus's old place, the panel or its route); or tap a bus and then a slot / bus (WCAG 2.2 SC 2.5.7 alternative; touch drag needs a 220 ms hold so swipes scroll). Moves are a draft (undo, discard) until Publish: `POST fleet-plan { action: "ROUTES", changes: [{ busId, from, to }], notifyRiders }` → server pairs replacements (`replacementsOf`: per route, buses that left paired with buses that joined) → rpc `set_bus_routes(p_changes, p_replacements, actor, role)` (migration `20261214_set_bus_routes.sql`, apply / re-apply in SQL Editor; drops the earlier 3-argument version). One transaction: checks every bus first, refuses when a bus's route changed since the board loaded or a bus not in service is put on a route; saves the standing route (audit `BUS_ROUTE_SET`, `via: board`); for each replacement moves the replaced bus's runs on that route from today on that have not started to the new bus (reservations follow, seats of riders not on board cleared so the chart re-seats; audit `RUN_UPDATED`), refusing when booked riders exceed the new bus's seats or the new bus is on an overlapping run (`_dispatch_overlaps`, migration 20261115). Run crew stays on the moved runs; from tomorrow the rollover uses the new bus's standing crew. A bus only added or only removed changes from tomorrow (today's runs keep their bus). Pure logic `src/lib/manager/fleet-board.ts` (`moveBus`, `diffAssignments`, `affectedRoutes`, `busesNeeded`, `riderMessage`; tests `src/test/fleet-board.test.ts`). Maintenance / inactive buses are listed but cannot go on a route.
  - Run notices (`notifyRunBusChange`, after a replacement): riders booked on each moved run (students, teachers) get `BUS_ASSIGNMENT` "Ganna Center, Morning Pick-Up today at 7:45 AM now runs on Bus 43 (was Bus 37)." (tag `bus-change-<run>`); the run's driver and conductor get `BUS_CHANGE_CREW` (staff audience). Their `ride:v2:<user>` / `teacher-ride:<user>` caches are cleared so My commute (reads `trips.bus_id`) shows the new bus at once. Route riders already told about a run are skipped in the route notice, which then says "From the next run".
  - Rider notices (`src/lib/manager/route-change-notify.ts` `notifyRouteBusChange`): after any bus → route change (board, the single `ROUTE` action, and `updateBus` with `currentRouteId` from the corridor page "Assign bus" / Bus fleet), every route whose buses changed sends one `BUS_ASSIGNMENT` notification (commuter audience; in-app + push, tag `bus-route-<routeId>`) to its students (`students.primary_route_id`, role student, link `/portal`) and teachers (active `teacher_rides.route_id`, role teacher, link `/teacher/commute`): "From tomorrow, <route> runs on Bus 4 and Bus 7." Bus numbers only.
  - `/transport-manager/crew` (`CrewAssignmentView`): staff → bus, table `bus_crew_assignments` (one regular driver + conductor per bus; a person on one bus at most). rpc `set_bus_crew` moves the person off their old bus and, with `applyToday`, updates today's unstarted runs of this bus and takes them off other buses' unstarted runs (those get that bus's own crew). Runs under way are never changed.
  - `/transport-manager/drivers` redirects to `/crew`. The dispatch board (`/trips`) is for one-run exceptions: shift picker first, and it warns when a driver/conductor is also on another run today.
  - Daily rollover takes crew from `bus_crew_assignments` (empty slot stays empty); before, it copied the bus's last trip, which kept a moved driver on his old bus (the "bus 37 instead of 44" bug).
- **Shift and timetable changes** (`src/lib/shifts/changes.ts`, used by `PUT/DELETE /api/shifts`; migration `20261121_timetable_release.sql`, apply in SQL Editor):
  - Shift time / cutoff: saved at once while no run of that shift left or had its final chart locked today; booked riders and teachers get `SHIFT_CHANGED`, and buses whose runs now overlap come back as `warning` (fix on the dispatch board). Trips read the shift's time, so nothing else moves.
  - Once a run left or its chart is out (migration `20261227`): `checkShiftChange` returns `RUNS_TODAY_STARTED` and the time change **always applies from tomorrow** (no "change today" option, platform policy Dec 2026): `splitTimeChange` → the new times go to `shifts.pending_change` (JSONB `{start_time, end_time, booking_cutoff_minutes, by, at, previous}`) + `pending_from` (tomorrow IST) via `scheduleShiftChange` (audit `SHIFT_CHANGE_SCHEDULED`); other fields save now; the reply has `scheduledFrom` (toast on the shifts page). `executeDailyRollover` first calls `applyPendingShiftChanges(day)` (never for a future date): times applied, audit `SHIFT_CHANGE_APPLIED`, riders who used the shift in the last 14 days get "New bus time from today". The shift card shows "New time from <date>" with Drop (`PUT { id, cancelPending: true }`, audit `SHIFT_CHANGE_CANCELLED`). A time saved now clears a waiting change. `GET /api/shifts` and `mapShiftRow` return `pendingChange` (`pendingChangeOf`, `src/lib/transport-admin-data.ts`). `serverWrite` errors carry `code` and `data`.
  - Direction: refused while the shift has runs today or later. Switching off: refused while today's runs are not finished (cancel them on the dispatch board, which moves/tells riders). Switching on: `executeDailyRollover(force)` adds today's missing runs.
  - Delete: a shift used by any trip is retired (`is_active = false`), never deleted (FKs are ON DELETE SET NULL and would blank history).
  - Class timetable for today switched off or its shift changed: rpc `release_off_timetable_seats(class_ids)` cancels the chart's (`AI_AUTO`) unboarded seats on shifts the class no longer uses today, before the final chart (`cancel_reason TIMETABLE_CHANGED`, notification); switching back revives them. Leave-early and manager bookings are never touched.
- **Timetable change on the same day:** `POST /api/teacher/schedule-shift` clears `schedule:class:{id}:{DAY}` and, when today's weekday was switched on, runs `executeDailyRollover(today, { force: true })`, which only adds missing (route, shift) trips. Before this, trips planned at 00:05 IST never picked up a day switched on later (e.g. Sunday), so students showed "no bus".
## 16. Geo / maps

**API routes** (session; no role rule):

| Route | Methods | What it does |
|---|---|---|
| /api/geo/directions | GET | Session required, coordinate bounds + max 50 waypoints, Redis cache `geo:dir:v1:<sha256>` (24 h), rate limit `geo:dir:rl:<userId>` (90/min) |
| /api/geo/geocode | GET | Geocoding (L93) |
| /api/geo/reverse-geocode | GET | Google with a fallback (L8-36) |

All three use GOOGLE_MAPS_API_KEY, falling back to NEXT_PUBLIC_GOOGLE_MAPS_API_KEY.

**Lib:**
- `src/lib/road-distance.ts`: `getRoadDistance`, `getRoute`, `getDistanceMatrix` (auto-tiles Google `computeRouteMatrix` into `<= 25 x 25` `<= 625`-element chunks and OSRM into `<= 40 x 40`), `getProviderInfo`. ROUTING_PROVIDER is google, osrm (OSRM_BASE_URL) or haversine.
- `src/lib/maps/corridor-stops.ts`: pure helpers `isValidCoord`, `escapeHtml`, `distanceMetersBetween`, `isCampusTerminalStop`, `resolveCampusTerminalStop`, `filterDepotsForCampus`, `selectNearestCampusDepot` (auto-picks closest campus depot for single/multi-depot `COMMUTER` corridors; `null` for `INTER_CAMPUS`), `canonicalizeCorridorForSave` (normalizes Outgoing preview stops back to canonical `Outer → Campus` for `COMMUTER` corridors), `normalizeStudioRouteStops` (uses `route.routeKind`, strips terminal campus stops (`originCampus` + `destinationCampus` on `INTER_CAMPUS`) and legacy synthetic depot stops by identity; resolves `routes.rest_zone_id` strictly within the active campus, never falls back to `depots[0]`), `buildStudioPathPoints` (separates solid revenue polyline `[originCampus, ...stops, destinationCampus]` for `INTER_CAMPUS` from dashed depot deadhead leg by preview direction), `detectBacktrackStops`, `suggestStopOrder` (Held–Karp exact open path `n <= 10` + 2-opt anchored at campus), `reorderStopToPosition`, `findNearbyCatalogStops`, `buildStopRouteCountMap`.
- `src/lib/maps/*`: `BaseMapController`, `CommuterCorridorController`, `OnboardingPinController`, `TransitStudioMapController` (GTFS separation: revenue corridor solid blue, depot leg dashed & excluded from km/min and walkability; dual campus anchors `setCampusAnchor` + `setDestinationCampusAnchor` for `INTER_CAMPUS`; clickable campus `CatalogStopAnchor` layer (`Old stops`) + `<= 250 m` duplicate guard; `REORDER_CLICK` tap-to-number sequence; dynamic campus `transitZones` including `ZONE_D`; `AbortController` + request sequence ID; drag locked to `EDIT_PINS` mode; `InfoWindow` HTML escaping; no placeholder coords/metrics).
- Migration `20270112_admin_save_route_rest_zone.sql` + `20270117_stops_route_save_and_integrity.sql` + `20270118_route_kind_migration.sql` + `20270119_drop_routes_direction.sql` + `20270120_inter_campus_route_endpoints.sql` + `20270121_rename_owner_to_super_admin.sql`: replaces `routes.direction` with `routes.route_kind` (`RouteKind = "COMMUTER" | "INTER_CAMPUS"`), updates `admin_save_route` & `build_run_plan` to read/write `route_kind` + `origin_campus_id` / `destination_campus_id` (clearing `rest_zone_id` on `INTER_CAMPUS`, ordering outgoing `COMMUTER` `build_run_plan` stops DESC, and enforcing `super_admin`-only `INTER_CAMPUS` mutations in `admin_save_route` / `admin_delete_route` + `/api/transport-admin/routes`), drops `routes.direction` in zero-downtime Phase 2 (`20270119`), and persists staged Studio stops/edits & `bus_merge_points` cleanup atomically. `CorridorsManager.handleSaveCorridorFromStudio` saves `COMMUTER` revenue stops atomically via `store.updateRoute` / `store.createRoute`; `SuperAdminInterCampusRoutesView` saves `INTER_CAMPUS` routes via `/api/super-admin/routes`. `loadPickupCatalog` excludes `INTER_CAMPUS` routes from student onboarding pickup options. `filterStaffRaw` / `getCampusFleet` (`routeInCampusScope`) show transport admins only `INTER_CAMPUS` routes whose `origin_campus_id` or `destination_campus_id` matches their campus (read-only in `/transport-admin/routes`).
- Route IDs: `src/lib/id.ts` adds `"rt"` (`createRouteId`, TypeID/UUIDv7). `PUT /api/transport-admin/routes` / `saveRoute` generates `rt_...` server-side when `id` is omitted (`client-store.createRoute` no longer sends `route-${Date.now()}`). Migration `20270115_route_code_unique.sql` adds unique partial index `routes_campus_code_unique_idx` on `(campus_id, upper(code))` and read-only `route_id_aliases(old_id, new_id)`. Migration `20270116_backfill_route_typeids.sql` (applied to prod) backfills the 15 legacy `route-bus-*` rows via clone-then-swap.
- `TransitStudioDepotManager`: campus badge on depot rows, campus selector for multi-campus roles (`campuses.length > 1`), read-only campus for single-campus staff. `useStudioDepots` queries `/api/rest-zones?campusId=...` and filters strictly to the active campus.
- `src/lib/maps/demand-scope.ts`: `networkDemandStops`, `DemandScope`. The corridor map's Students layer has a "This route" / "All routes" switch (`TransitStudioToolbar`, `TransitStudioMapController.setDemandScope`). "All routes" adds the stops of every active route of the campus to the walk-distance candidates; the road-corridor distance still uses the open route only (other routes have no snapped road path on the map). Default is "This route".
- `src/lib/utils.ts`: `calculateDistanceKm`, `calculateExactDistanceMeters`, `calculateProximityToBus`.
- Components: `src/components/maps/*` (`CampusFleetMap`, `CommuterCorridorMap`, `GoogleTransitMap`, `OnboardingPinMap`, `TransitStudioMap`, `google/*`), `WhereIsMyBusFlowchart`.

## 16b. Fleet plan: places, bus days, merges, combined runs (Jan 2027)
- Guides: transport manager v6 task "Buses in the right place"; driver v3 card "Your trip can change on the way". Migration check: `tools/check-migrations.sql` covers 20270101–20270109.
- **Areas (Task 2, migration `20270102_fleet_areas.sql`):** campus gate (`campuses.latitude/longitude/geofence_radius`, optional GeoJSON `geofence`), campus parking where buses wait between shifts (`parking_latitude/longitude/radius_m/parking_geofence`, capacity `parking_bays`), rest depots (`rest_zones.geofence_radius/geofence`, capacity `fleet_capacity`). `routes.rest_zone_id` (far-end depot, filled from the last stop), `buses.home_rest_zone_id` (where the bus sleeps, from its route). `depot_drive_times(campus_id, rest_zone_id, distance_m, duration_min)` from Google (both ways averaged; road data only). Pure helpers `src/lib/fleet/areas.ts` (`effectiveRadius` minimums stop 100 / depot 150 / gate 200 / parking 100 m, `isInside` with GPS accuracy margin ≤ 50 m, polygons, `areasFromRows`, `placeKey`); server `src/lib/fleet/places.ts` (`loadAreas` Redis `fleet:areas:v1` 5 min, `getCampusPlaces`, `updatePlaces`, `computeDriveTimes`, `loadDriveTimes`). API `GET|PATCH|POST /api/transport-admin/fleet-areas` (manage roles, own campuses). UI: "Bus areas" (`FleetAreasPanel`) on Routes → Campus locations; the parking area is placed on a map (`src/components/maps/AreaPickerMap.tsx`: drag the pin or tap the map, circle shows the radius; a new area starts about 150 m north of the gate); corridor campus cards show the real depot. Stops use at least 100 m in `stopAtPosition`. Drawn polygons are accepted by the API; the editor sets circles (no drawing tool yet).
- **Arrive / leave (Task 3, migration `20270103_bus_zone_events.sql`):** `src/lib/fleet/zones.ts` (pure): arrive = inside (+ GPS accuracy ≤ 50 m) and under 5 km/h or inside 60 s; readings worse than 150 m never arrive; leave = outside + 50 m for 2 readings. `src/lib/fleet/zone-tracker.ts` `trackBusZones` runs after every `recordBusLocation` (`waitUntil`), state in Redis `fleet:zones:<busId>` (24 h), writes `bus_zone_events(bus_id, area_kind, area_id, campus_id, trip_id, entered_at, left_at)` (one open visit per bus and area); `busesInsideNow()`.
- **Bus days (Task 4):** `src/lib/fleet/bus-day.ts` (pure) `planBusDays({runs, buses, driveMin, routeCampus})`: incoming runs start at the route's depot (`routes.rest_zone_id`) and end at campus, outgoing the other way; buses wait at campus (PARK), empty drives (EMPTY) use `depot_drive_times` (unknown = 60 min); the route's own buses first, then any bus of the same campus; least empty driving wins; turnaround 20 min; night drive back to `home_rest_zone_id`; `placeAt`. `executeDailyRollover` → `planDays` uses it to pick buses (runs already in the DB keep theirs); before migration 20270102 the old `planTrips` choice is used.
- **Saved days, readiness, capacity (Task 5, migration `20270104_bus_day_plans.sql`):** the rollover saves every bus's steps in `bus_day_plans(plan_date, bus_id, seq, kind EMPTY|RUN|PARK, from_place, to_place, start_min, end_min, route_id, shift_id, trip_id, done_at)` (`saveDayPlans` in `src/lib/fleet/day-store.ts`). `src/lib/fleet/capacity.ts` (pure): night load per depot vs `fleet_capacity`, peak buses parked at campus vs `parking_bays`; over → `fleet_overflow_suggestions` (PENDING; fix = sleep at another depot of the campus with room, least extra driving; no room = warning only) and a `FLEET_CAPACITY` notification to the campus's managers. Never blocks the plan (platform policy). `GET|POST /api/transport-admin/fleet-day` (readiness per shift: runs with a bus, where the missing ones start; Approve sets `buses.home_rest_zone_id` and the night drive; Dismiss keeps the plan). Trips page (day level): warnings with Approve / Keep plan; shift cards say "Every run has a bus" or "1 short at Haldwani".
- **Live positioning (Task 6):** `src/lib/fleet/readiness-watch.ts`: `watchReadiness()` (runs starting in the next 60 min: ready when inside the start area per `bus_zone_events`, or driving there per the day plan; else `NOT_THERE`, `NO_GPS` (no fix for 30 min) or `NEEDS_BUS`; one `FLEET_READINESS` notification per run and problem, Redis `fleet:alert:<trip>:<problem>` 12 h, to the campus's managers); `readinessOf` (pure); `markStepReached` (arrival marks the day-plan step `done_at`, from `trackBusZones`). Cron `GET /api/cron/fleet-readiness` (CRON_SECRET; pg_cron every 5 min, migration 20270109).
- **Moving riders (Task 7, migration `20270105_move_riders.sql`):** rpc `move_riders_between_runs(from_trip, to_trip, close_source CANCEL|END, where, reason, actor)`: students and teachers move (trip_id AND bus_id; chosen seat cleared), refused with `NO_ROOM` when the target bus lacks seats, source run CANCELLED (or COMPLETED when running), bus stays ACTIVE, riders get "Change to Bus 4 at …" (`BUS_ASSIGNMENT`), both crews `BUS_CHANGE_CREW`, audit `RIDERS_MOVED`; fares unchanged (home route). `/api/merges` APPROVE / EXECUTE_ALL use it per shift (no more `STANDBY_DISASSEMBLED`; the migration puts such buses back to ACTIVE); merge-point lookup reads `route_id` too.
- **Missed riders on incoming runs (Task 8, migration `20270106_missed_at_stop.sql`):** trigger `trip_stop_advance` on `trips.current_stop_index` (forward) → `mark_missed_riders(trip, index)`: on a running HOME_TO_CAMPUS run, students and teachers of the stops before it who did not board become ABSENT. The index moves on with the crew's SET_STOP tap or by GPS (`advanceStopFromGps` in `zone-tracker.ts`: inside a later stop's area, forward only; route stops cached in Redis `fleet:tripstops:<trip>` 10 min). Late boarding still works (crew tap; the door camera roster now includes ABSENT riders); a per-trip fare is charged once.
- **Automatic incoming merges (Task 9, migration `20270107_live_merges.sql`):** a running incoming bus inside a merge stop (stops.is_bus_merge_stop or an active bus_merge_points row) → `checkLiveMerge` (`src/lib/fleet/live-merge-server.ts`, throttled per trip+stop 60 s): another running incoming bus inside the same stop (GPS ≤ 2 min old) → `decideMerge` (pure, `live-merge.ts`: the rest of the source's route must be on the target's; riders on board + still to pick up must fit the target's real free seats) → `live_merges` PENDING with `execute_at` +2 min, crews told to hold (`BUS_CHANGE_CREW`), managers get `FLEET_MERGE` with Undo. `executeDueMerges` (GPS ticks every ≥ 20 s and the 5-min cron) claims the row and calls `move_riders_between_runs(..., 'END', stop name)`; the taken-off bus's day-plan RUN becomes EMPTY (drives on to campus). `GET|POST /api/transport-admin/live-merges` (UNDO); banner with countdown and Undo on the Trips day page (today).
- **Outgoing combined runs (Task 10, migration `20270108_place_road_times.sql`):** `src/lib/fleet/combine.ts` (pure) `combineRuns`: Clarke–Wright joining of one shift's runs from one campus with **deadline-pruned Held–Karp (`k <= 9`) / 2-opt+Or-opt stop interleaving** evaluated across candidate end depots (`a.endPlace` and `b.endPlace`): riders fit the smallest eligible bus in the group minus 2 spare seats (prefers `hasDriver`, then smallest capacity, then `hasConductor`, then most riders on board, then lowest `busId`; if no fitting bus has a driver, picks smallest fitting bus and sets `hasDriver: false` so the manager is notified to assign one), no rider more than 25% (≥ 2 min grace) later than on their own route, within the shift window; cost = campus → rider stops → end depot + empty drive home of buses taken off only when tomorrow's morning runs at that depot still need them (`needTomorrow` ≈ today's incoming runs per depot, `alreadyThere` = buses sleeping there without an evening run); otherwise the bus sleeps in the campus parking. `src/lib/fleet/combine-server.ts` `combineDueShifts` (cron every 5 min after the chart locks; 10 min retry backoff on transient errors/missing road data, 36 h `fleet:combine:<date>:<shift>|<campus>` lock only after a valid run): reverses `HOME_TO_CAMPUS` route stops for outgoing `CAMPUS_TO_HOME` runs, reads cached `place_road_times` first and fetches only missing pairs via tiled `getDistanceMatrix` (`>25` places supported; keys `stop:` / `campus:` / `depot:`; no road data = no combining), riders moved with `move_riders_between_runs` (told "Board Bus 4 at <campus>"), clears `ride:v2:*`, `teacher-ride:*`, and `trip:live:*`, kept run's `dynamic_route_plans` built strictly from moved runs (`stop_sequence`, `is_consolidated`, `merged_from_routes`), the taken-off bus's day-plan RUN becomes PARK (campus) or EMPTY; managers get `FLEET_MERGE` (flagged when a combined run needs a driver). `RunPlan.consolidated/sequence` (run-plan.ts) → crew screens (`toDutyTrips` / `orientDutyRouteForShift`) show campus + the combined stops in order (`combine-server.ts` reverses canonical `route_kind !== 'INTER_CAMPUS'` stops for outgoing `CAMPUS_TO_HOME` shifts).

## 17. Caching (`src/lib/redis.ts`)
- **Client:** `redis` (Upstash). URL from KV_REST_API_URL, then UPSTASH_REDIS_REST_URL, then REDIS_URL; token from the matching `*_TOKEN` variables.
- **Exports:**
  - `CACHE_TTL`: USER_ROLE 300, OTP 300, HOT_DATA_* 3600 (trips 300), MASTER_DATA_PERMANENT 3600, STUDENT_PROFILE 1800.
  - basics: `cacheGet`, `withJitter`, `cacheSet` (TTL with jitter), `cacheDel`;
  - `getOrFetchWithCache({key, ttl, fetchFn})`: cache-aside with a negative-cache guard;
  - role cache: `getUserRoleKey`, `getCachedUserRole`, `setCachedUserRole`, `invalidateCachedUserRole`;
  - student cache: `getStudentProfileKey`, `getCachedStudentProfile`, `setCachedStudentProfile`, `invalidateCachedStudentProfile(ids[])`, which deletes `student:profile:{id}` (and lowercase), `student:{id}` and `student:subscription:{id}`, and also adds `stud-{userId}`;
  - `markStudentSubscriptionActiveInCache`.

### All Redis key patterns

| Key | Writer | Reader | Invalidated by / TTL |
|---|---|---|---|
| `auth_otp:{email}` | send-otp L54 | verify-otp L55 | verify-otp L62 |
| `user:role:{userId}` | auth/session L65 | auth/session L35 | logout, delete-account |
| `student:profile:{id}` | setCachedStudentProfile | portal/layout L22 | invalidateCachedStudentProfile (logout, delete) |
| `student:subscription:{userId}` | portal/layout L51 (3600 s or 5 s), markStudentSubscriptionActiveInCache (lib/payments/razorpay, approvals) | portal/layout, portal/page L25 | invalidateCachedStudentProfile |
| `student:photo:{userId}` | portal/layout L52 | portal/layout | logout, delete-account |
| `portal:student_row:{userId}` | portal/page and portal/radar via getOrFetchWithCache | same | portal/page L27 |
| `portal:shared_fleet_data` | portal/page, portal/radar | same | TTL |
| `schedule:class:{classId}:{dow}` | portal/page L115 | same | TTL |
| `driver:shared_fleet_data`, `driver:reservations_recent` | driver/page, driver/radar | same | TTL |
| `conductor:shared_fleet_data`, `conductor:reservations_manifest_v3`, `conductor:students_full`, `conductor:attendance_records` | conductor/layout L39-86 | same | TTL |
| `staff:transport_admin_raw_tables_v4` | transport-admin-data (`loadStaffData`; trips: listed columns, undated + last 14 days + future only) | same | TTL |
| `mdvr:recordings:<device>:<date>` | mdvr/recordings.ts `dayRecordings` | recordings search (fresh) and play | 10 min |
| `telematics:src:<busId>:<kind>` / `telematics:src-setting:<busId>` | telematics/sources.ts | Bus Data Sources | 90 s / 5 min |
| `seatcheck:due:<bus>`, `seatcheck:streak:<trip>`, `seatcheck:quiet:<trip>:<seat>`, `seatcheck:moved-told:<bus>:<ch>`, `seatcheck:ref-due:<bus>:<ch>` | mdvr/seat-check.ts | camera seat check | 110 s / 15 min / 15 min / 24 h / 3 h |
| `telematics:hardware_desk_server_data` | transport-admin-data L380 | same | telematics/devices L223 |
| `ride:v2:{userId}` | lib/students/ride `getRideInternal` | ride, ride/live, ride/halt | TTL 20 s |
| `trip:live:{tripId}` | lib/trips/live-snapshot `getTripLiveSnapshot` (non-personal status/stop/delay + singleflight; invalidated by crew/trip, auto-run, zone-tracker, dispatch) | student & teacher ride/live | TTL 8 s (missing 15 s) |
| `roaming:student-id:{userId}` | /api/boarding/roaming GET | student lookup | TTL 300 s (missing 15 s) |
| `roaming:student-trip:{studentId}:{date}` | /api/boarding/roaming GET (invalidated on CHECK_IN_ROAMING & crew/attendance) | student active trip lookup | TTL 20 s (pos & neg) |
| `roaming:trip:{tripId}` | /api/boarding/roaming GET (invalidated on roaming POST & crew/attendance) + singleflight | roaming fullness & alert | TTL 25 s (missing 15 s) |
| `rollcall:active-list` | lib/boarding/roll-call (invalidated on start/remind/close/tick) + singleflight | student active roll call | TTL 10 s (pos & empty) |
| `rollcall:trip-info:{tripId}` | lib/boarding/roll-call `loadTripPublicCached` + singleflight | student active roll call display | TTL 60 s (missing 15 s) |
| `rollcall:student-id:{userId}` | /api/students/roll-call/active GET | student lookup | TTL 300 s (missing 15 s) |
| `rollcall:student:{studentId}` | lib/boarding/roll-call (validated vs active IDs/rounds; invalidated on answer) | student roll call view | TTL 15 s (pos & neg) |
| `payments:sync:{studentId}` (30 s) | /api/students/payments/sync (NX lock) | same | expires |
| `refund:lock:{requestId}` (300 s) | lib/fares/refunds `approveRefund` | same | deleted after the approval |
| `onboarding:pickup-catalog:v1` | lib/students/pickup `loadPickupCatalog` | pickup-options, students/onboarding | TTL 120 s |
| `faceid:challenge:{nonce}` | lib/face/challenge `consumeFaceChallenge` (SET NX) | enroll-v2 | TTL 5 min (single use) |
| `client-state:master:v1` (60 s) | client-state-data `loadMasterData` | /api/client-state (non-MANAGE) | Supabase webhook; MANAGE `?fresh=1` |
| `client-state:admin-extra:v1` (20 s: transit_zones, special_shift_allocations, subscription_plans) | client-state-data `loadAdminExtras` | /api/client-state (MANAGE) | TTL; MANAGE `?fresh=1` |
| `telematics:bus:{alias}` (many aliases) | telematics/live POST (120 s), GET warm (60 s) | telematics/live GET | TTL |
| `telematics:rfid:latest:{busId}` | RFID ingest (route not re-read) | telematics/live L110 | TTL |
| `telematics:device_bus_map:{dev}`, `telematics:device_bus_number:{dev}`, `telematics:device_status:{dev}` | telematics/devices, rfid/latest-tap (300 s) | device ingest | devices and latest-tap DELETE |
| `telematics:unmapped_device_list`, `telematics:latest_esp32_status` | devices, latest-tap | devices GET, latest-tap | same |
| `attendance:lock:{id}:{date}`, `attendance:rfid:{id}:{date}` | telematics/rfid, students/board-self-service | students/attendance GET (teacher view) | TTL |
| `crew:att-evt:{tripId}:{clientEventId}` | crew/attendance POST (offline mobile outbox dedupe) | same | TTL 86400 s |
| `halt_request:{trip}:{student}` | dispatch/halt-requests (keyFor L12) | halt-requests L34, conductor/sync L46 | route PATCH and TTL |
| `replay:bus_qr:{bus}:{block}:{student}` | rolling-bus-crypto L215 (NX, 120 s) | same | TTL |
| `gate:nonce:{device}:{nonce}` | device-auth L107 (NX) | same | TTL |
| `ops:events` (list), `ops:events:seq` | ops-events L23-26 | ops/stream | LTRIM |
| `fuel:state:{busId}` | fuel/poll.ts `recordFuel` (last stored reading + detector memory) | same | TTL 3 days |
| `mdvr:alarm-notified:{busId}:{type}` | mdvr/sync `claimAlarmHour` (SET NX) | same | TTL 3600 s (one normal alarm notification per bus per type per hour) |

## 18. Client cache (`src/lib/client-store`) and `/api/client-state`
Replaced the legacy `src/lib/store/*` (whole-DB browser sync, localStorage, cross-tab broadcast) and the `/api/db` PostgREST proxy (`/api/db/rest/v1/[table]`, `/api/db/batch`, `db-proxy-policy.ts`), all deleted in Phase 5. `/api/sync/state` was deleted too.
- **`src/lib/client-store/index.ts`:** plain module exporting `store` (no class). In-memory state, `subscribe` / `isReady` / `syncFromSupabase` (re-load). Current user from `authService`; `logout` → `authService.logout()` + `wipeAllData` (`clearClientUserData`).
  - Reads: `getCurrentUser`, `getCampuses`, `getDefaultCampus` (the person's campus, else the only campus; no primary campus), `getStudentPrimaryCampus(student)` (undefined when not set; no fallback campus), `getStops`, `getRoutes`, `getShifts`, `getBuses`, `getStudents`, `getStaff`, `getUsers`, `getTrips`, `getBookings`, `getSpecialShiftAllocations`, `getPlans`, `getTransitZones(campusId?, includeInactive?)`, `recommendRoute(lat, lng, campusId?)`, `getNetworkStats`. `getPayments` / `getGuardians` / `getMaintenance` return `[]` (no source table; pages pass their own rows).
  - Local-only updates: `setCurrentUser` (re-loads when the user id changes), `updateUserRoleLocal`, `applyServerStudent`.
  - Writes (each calls the server route, then re-loads `?fresh=1` before returning; throws on failure): bus create/update/delete + `allocateBusToRoute` (`/api/transport-admin/buses`), stop CRUD (`/api/stops`), campus CRUD + `setPrimaryCampus` (`/api/campus`), zone CRUD (`/api/zones`), route CRUD (`/api/transport-admin/routes`), shift CRUD (`/api/shifts`), special allocations (`/api/transport-admin/special-allocations`), `createTrip` / `deleteTrip` (`/api/transport-manager/dispatch` ADD / CANCEL), `cancelBooking` (`/api/bookings/cancel`).
- **`src/lib/client-store/graph.ts`:** pure helpers over `route-optimizer`: `defaultCampusOf(campuses, campusId?)`, `stopsIncludingCampuses`, `routesWithCampusTerminus` (appends campus terminus for `COMMUTER` routes, skips `INTER_CAMPUS`), `buildNetworkGraph`, `recommendRoutes`, `networkStats`.
- **`src/lib/client-state-data.ts`** (server): `ClientState` type, `getClientState(session, { fresh })`, `CLIENT_STATE_MASTER_KEY`.
  - MANAGE (admin, transport_admin, transport_manager): `loadStaffData()` (all students, staff, users, trips with `tripCode`, latest 250 bookings, buses, routes, stops, shifts, campuses) + transit zones, special shift allocations, subscription plans.
  - Everyone else: campuses, stops, routes with stops, shifts, transit zones, buses (number/registration/capacity/status/route only), plus the caller's own `students_full` row (students, by session user id then email) or own `staff` row (other roles). No trips, bookings, users, other students, trip codes or device ids.
- **`src/lib/supabaseClient.ts`:** `supabaseAdmin` (service role, server only) and `db` (typed). The browser `supabase` client was removed.
- **Other small libs:**
  - `src/lib/id.ts`: `generateTypeId`; the create*Id family (booking, trip, attendance, user, student, staff, payment, gate pass, subscription, request, audit log, halt, message, conversation, route, stop); `typeIdToUuid`, `uuidToTypeId`, `isValidTypeId`, `getTypeIdTimestamp`.
  - `src/lib/translations.ts`: `LANGUAGE_OPTIONS`, `getTranslation`, `translations`.
  - `src/lib/downloads.ts`: `detectOs`, `isAllowedDownloadUrl`, `formatBytes`, `buildDownloadsCatalog`, `fetchLatestDownloads` (public GitHub Releases for `CampusFleet/campusfleet-mobile` & `CampusFleet/campusfleet-desktop`, 5 min cache, strict download URL prefix check, optional `NEXT_PUBLIC_TESTFLIGHT_URL`). Two phone apps: `catalog.android` = `CampusFleet.apk` (students, teachers), `catalog.androidStaff` = `CampusFleet-Staff.apk` (crew, transport and admin roles), iOS `NEXT_PUBLIC_TESTFLIGHT_URL` / `NEXT_PUBLIC_TESTFLIGHT_URL_STAFF`. `/download` shows an app chooser (`?app=staff` preselects Staff; the phone apps' wrong-app screen links there, read client-side so the page stays static). Desktop is one app for every role.
  - `src/lib/usePWAInstall.ts`: `usePWAInstall`.
  - `src/lib/utils.ts`: `cn`, `formatCurrency`, `formatTime`, `formatDate`.
  - `src/lib/commute/CommuteTransitEngine.ts`: `CommuteTransitEngine`.

## 19. Cron jobs
- `fleet-readiness` (pg_cron every 5 min → `GET /api/cron/fleet-readiness`, migration `20270109_fleet_cron.sql`, `trigger_fleet_readiness`): runs due live merges, combines outgoing runs after the chart locks, alerts on buses not in place.

| Route | Auth | Scheduled in vercel.json |
|---|---|---|
| /api/cron/biometric-retention | CRON_SECRET | yes, "30 20 * * *" (UTC) |
| /api/cron/daily-rollover | CRON_SECRET or MANAGE session; GET and POST | no (the legacy client trigger was deleted with the store) |
| /api/cron/reconcile-attendance | CRON_SECRET; calls merges POST through an internal NextRequest that forwards the authorization header (L15-24) | no |
| /api/cron/reconcile-payments | CRON_SECRET | no |
| /api/cron/mdvr-poll | CRON_SECRET | no; Supabase pg_cron every minute (migration 20261201). Runs `pollMdvr` and `runRollCallTick` side by side |
| /api/cron/fuel-daily | CRON_SECRET | no; Supabase pg_cron `fuel-daily` "0 19 * * *" UTC = 00:30 IST (migration 20270130). Yesterday's `bus_fuel_days` + 400-day reading purge |

## 20. setInterval polling loops

| File:line | Period | Target |
|---|---|---|
| src/app/portal/ClientPortalLayout.tsx | Adaptive via `src/lib/client/polling.ts`: 25–30 s active booking, 60–90 s no booking / `ONBOARD_CONFIRMED` / trip ended or cancelled; paused when hidden, offline, or roll call open (+ 5 s resume cooldown) | GET /api/boarding/roaming?studentId= |
| src/components/portal/FullScreenLiveRadarView.tsx | Adaptive via `src/lib/client/polling.ts`: 12–15 s live/in progress (GPS ≤ 180 s), 25–30 s scheduled/delayed, 5 min (+ 0–30 s) ended/cancelled/no ride; paused when hidden/offline (+ 4 s resume cooldown) | GET /api/students/ride/live |
| src/components/portal/CommuteHome.tsx | Adaptive via `src/lib/client/polling.ts`: 15–18 s live/in progress (GPS ≤ 180 s), 45–60 s scheduled/delayed, 5 min (+ 0–30 s) ended/cancelled/no ride; paused when hidden/offline (+ 4 s resume cooldown) | GET /api/students/ride/live |
| src/components/common/NotificationBell.tsx | Adaptive via `src/lib/client/polling.ts`: 120–140 s with Web Push subscribed, 60–70 s without push; paused when hidden/offline (+ 5 s resume cooldown) | GET /api/notifications?audience= |
| src/components/portal/RollCallSheet.tsx | Push-first (`cf-ring`) + adaptive (reuses `isPushSubscribed` / `withJitter`): 15–18 s active, 60–75 s idle w/ push, 30–36 s idle no push (offline/hidden paused, 5 s resume cooldown) | GET /api/students/roll-call/active |
| src/components/conductor/RollCallCard.tsx | 10 s while a roll call is open, else 30 s | GET /api/conductor/roll-call?tripId= |
| src/lib/telematicsService.ts:190 | 2.5 s | GET /api/telematics/live?busId= |

`telematicsService.startPolling` is called from FullScreenLiveRadarView:561, SmartTransitCockpit:308 and ConductorLiveRadarView:238. LiveFleetTelematicsView:129 only subscribes.

| File:line | Period | Target |
|---|---|---|
| src/components/portal/FullScreenLiveRadarView.tsx:452 | see file (period not captured) | GET /api/dispatch/halt-requests?tripId&studentId |
| src/components/portal/FullScreenLiveRadarView.tsx:471 | UI timer | none |
| src/components/portal/BusDepartureAlertModal.tsx:62 | 1 s | countdown only |
| src/components/chat/ChatPortalView.tsx:205 | 4 s | loadMessages(activeConvId), likely /api/chat/messages |
| src/components/conductor/ConductorContext.tsx:272 | 4 s, visible tab only | refreshLiveState, likely /api/conductor/sync |
| src/components/conductor/tabs/HaltRequestsTab.tsx:59 | 4 s | fetchBusLoc (live location), store fallback |
| src/components/conductor/tabs/HaltRequestsTab.tsx:103 | 3.5 s | GET /api/dispatch/halt-requests?tripId= |
| src/components/conductor/tabs/HaltRequestsTab.tsx:112 | 1 s | hold countdown |
| src/components/conductor/GateOccupancyCard.tsx:30 | 60 s | GET /api/gate/occupancy?busId=, plus EventSource /api/ops/stream?busId= |
| src/components/transport-admin/GateDevicesPanel.tsx:48 | 30 s | GET /api/gate/devices |
| src/components/transport-manager/SecurityIncidentsCenterView.tsx:82 | 30 s | fetchIncidents, plus EventSource /api/ops/stream |
| src/components/transport-manager/SecurityThreatAlertBanner.tsx:89 | 6 s | fetchActiveIncidents, likely /api/transport-manager/incidents |
| src/components/transport-manager/SecurityThreatAlertBanner.tsx:102 | 12 s | siren audio |
| src/lib/transit-sound.ts:104 | 1.6 s | alarm audio |
| src/components/common/CampusTimeProvider.tsx:80 | clock tick | none |
| src/components/common/BusLoadingScreen.tsx:31 | animation | none |
| src/app/portal/qr/show/page.tsx:72 | 1 s | clock for pass rotation |
| src/app/verify/student/page.tsx:49 | 1 s | clock |
| src/lib/client-store/index.ts | on focus, if > 60 s old | re-loads /api/client-state (replaced the legacy store's /api/students/me sync) |

## 21. Environment variables
- **Middleware:** NEXT_PUBLIC_APP_URL, NODE_ENV, TELEMATICS_DEVICE_KEY.
- **terms-server.ts:** TERMS_CONTACT_EMAIL (optional; contact address on /terms, the prompt and update emails; falls back to GMAIL_USER).
- **jwt.ts:** JWT_SECRET.
- **student-pass.ts:** STUDENT_PASS_SECRET, JWT_SECRET.
- **rolling-bus-crypto.ts:** BUS_ROLLING_SECRET_KEY.
- **Supabase:** NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (supabaseClient.ts, payroll-crypto; the anon key is no longer read by app code).
- **Redis:** KV_REST_API_URL, KV_REST_API_TOKEN, UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN, REDIS_URL, REDIS_TOKEN (redis.ts).
- **Blob:** BLOB_READ_WRITE_TOKEN (maintenance/upload, delete-account); EVIDENCE_READ_WRITE_TOKEN (gate/evidence.ts).
- **Razorpay:** RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, NEXT_PUBLIC_RAZORPAY_KEY_ID (approvals, create-link, verify-link, razorpay-payouts); RAZORPAYX_ACCOUNT_NUMBER (payouts).
- **Function region:** `vercel.json` `regions: ["sin1"]` (Singapore), next to the Supabase database (AWS ap-southeast-1). face-service currently runs on Vercel `sin1` (`face-service-phi.vercel.app`, lazy `CrowdDetector`, build-time checksums unless `VERIFY_MODELS_ON_BOOT=1`).
- **Face service:** FACE_SERVICE_URL, FACE_SERVICE_KEY (face/client.ts).
- **Face ID enrollment:** FACE_CHALLENGE_SECRET (optional, falls back to JWT_SECRET; face/challenge.ts); FACE_ENROLL_POSE_CHECK (`off` disables the head-turn check), FACE_ENROLL_TURN_MIN (default 0.12), FACE_ENROLL_FRONTAL_MAX (default 0.10) (enroll-v2).
- **Gate devices:** GATE_DEVICE_MASTER_KEY (gate/device-auth.ts).
- **Payroll:** PAYROLL_ENCRYPTION_KEY.
- **Cron and webhooks:** CRON_SECRET (cron-auth.ts); SUPABASE_WEBHOOK_SECRET (invalidate-cache).
- **Google OAuth:** GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET (auth/google*).
- **Maps and routing:** GOOGLE_MAPS_API_KEY, NEXT_PUBLIC_GOOGLE_MAPS_API_KEY (geo routes, road-distance, map components); ROUTING_PROVIDER, OSRM_BASE_URL (road-distance).
- **Email:** GMAIL_USER, GMAIL_APP_PASSWORD, SMTP_PASS (email.ts).
- **Accounts:** SUPER_ADMIN_EMAIL, ADMIN_EMAIL (account-service.ts, server-only). NEXT_PUBLIC_ADMIN_EMAIL is unused.
- **Web Push:** VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (push/send.ts; the browser reads the public key from /api/push/public-key).

## Maps (Google only)
- All maps use the Google Maps JavaScript API with `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`. Leaflet is not installed.
- `src/lib/maps/google-layers.ts`: `loadGoogleMaps`, `createMap`, `createCorridor`, `createWalkLine`, `pillIcon`, `fitPoints`, `fetchRoad` (`/api/geo/directions`), `routeStopsOrdered`, `showMapError`.
- `OnboardingPinController` (onboarding home pin) and `CommuterCorridorController` (student radar, crew live map) keep their public methods; `BaseMapController` is Google-based.
- Map rebuild bug (fixed Dec 2026): `GoogleTransitMap` created a new Google map whenever its `onError` prop changed identity (an inline function from `CampusFleetMap`), i.e. on every parent re-render; markers stayed on the old map, so the bus vanished a few seconds after load. `onError` is now a ref, the map is built once per component (later `tileTheme` changes only call `setOptions`), and `zoom` is the starting zoom only.
- Road path kept (fixed Dec 2026): the route effect re-runs whenever the parent passes a new `stops` array (every Bus monitor refresh); it used to redraw straight stop-to-stop lines and skip the road because the route key was unchanged. The road geometry is now kept in `roadPathRef` and re-applied; a fetch cancelled before it returns is retried. Bus markers sit above stops and the campus pin (z 955–1000). Bus monitor map labels (route name, "GPS offline") are top-left, clear of the route legend.
- Admin data set size: `loadStaffData` (`STAFF_RAW_KEY` now `staff:transport_admin_raw_tables_v5`) was 8.2 MB, 7.5 MB of it base64 photos (`students_full.photo_url` / `avatar_url`, `bus_reservations_full.student_photo_url` on older rows), so it was never cached (limit 900 KB). `photoRef` (`src/lib/students/photo-ref.ts`) swaps data URLs for `/api/biometrics/portrait/<studentId>`, which (without `?k=`) now serves the student's current photo: inline data URL decoded, or the stored portrait. Measured after: 719 KB. On 12 Dec 2026 `tools/migrate-inline-photos.mjs` (dry run by default, `--apply`, writes a private backup first) moved the 4 inline student photos in `users.photo_url` to the private evidence store as `portraits/<studentId>.jpg` (same format as `savePortrait`); 1 inline photo left on an account with no `students` row. `photoRef` stays as a guard.
- Offline buses on maps (Dec 2026): `recordBusLocation` also writes Redis `telematics:last:<busId>` (7 days); `src/lib/telematics/last-location.ts` `readBusFix` reads the live key (120 s) then the last one (used by `fleet-live.ts` and `bus-monitor.ts`). `src/lib/telematics/freshness.ts` (client-safe): `gpsFreshness` live ≤ 2 min, weak ≤ 10 min, else offline; `ageText`, `freshnessLabel`. Marker `createBusMarkerSvgUri(label, heading, status)` (`google/markerIcons.ts`, 56×64 with the bus number in a pill; blue + green dot live, amber + clock weak, red + slash offline, no heading arrow when not live; `busMarkerIcon(url, width)`). `FleetBusMarkerData.gpsAgeSeconds`; `LiveBusLocation.ageSeconds` colours the single-bus marker; `CommuterCorridorController` colours by `ageSeconds` when given (students' maps pass none, so stay blue). Live fleet shows every bus with a known position, a map key with counts, and per-run badges "GPS live" / "Weak GPS · last 4 min ago" / "Offline · last seen 2 h ago". Tests `src/test/gps-freshness.test.ts`.
- Map focus (Dec 2026): one-bus maps centre on the bus, many-bus maps fit all buses, never the campus default. `GoogleTransitMap` props `focusBusOnLoad` (centre on `busLocation` at zoom ≥ 15 when it first arrives; the route is still drawn but its first fit is skipped) and `fitFleet` (fit `fleetBuses`; re-fit only when buses appear or disappear, so a pan is kept; max zoom 16). Bus monitor Overview map (`BusOverviewTab`) draws `detail.mapRoute` (`getBusMonitorDetail`: route of the run under way, else today's first run, else `buses.current_route_id`; stops with coordinates) + the bus, `focusBusOnLoad`; with no GPS it shows the route and "GPS offline". Live fleet map: buses only (no route), `fitFleet`. `CommuterCorridorMap` prop `focusBusOnLoad` (used by `CrewLiveMap`, the run map opened from Live fleet): centre on the bus once, or fit the route when there is no GPS.
- `CampusFleetMap` → `GoogleTransitMap` only; shows "Map unavailable" when the key is missing or loading fails. `GoogleTransitMap` draws `fleetBuses` (manager live fleet) and calls `onBusClick`.

## Chat access
- `src/lib/chat/access.ts`: `chatSession` (reads live DB role via `currentRoleOf`), `requireConversation`, `requireMessageAccess` (membership = the user's own conversation list). Every `/api/chat/*` route uses them; no identity from the body.
- `src/lib/chat/store.ts`: single-campus rules (Dec 2026): `campusfleet-main` stays global; `super_admin` and `developer` see ONLY `campusfleet-main` + DMs; `admin`, `transport_admin`, `transport_manager`, and `transport_engineer` see ONLY their own campus's `campus`, `bus`, and per-campus ops (`ops-dispatch-<campusId>`, `emergency-sos-<campusId>`, `fleet-maintenance-<campusId>`) channels; `student` uses single campus (`students.campus_id || users.campus_id`), class, and bus; `teacher` uses single campus and classes; crew use campus, bus(es), and their campus's ops channels. Channel sync reads `buses.campus_id` (route fallback) and `classes.campus_id`. Cache key `chat:user:channels:v2:<userId>` (30 s, cleared by `invalidateUserCampusCaches`); `chat:sync:channels_v2_last_run` (10 min). `trackDynamicGroups` removes stale `autoScopeGroups` / `autoBusGroups` memberships via `chat_leave`.
- **`@developer` mention:** added to `MENTION_ROLES` (`chatFormat.tsx`) and `ROLE_TAGS` (`store.ts`). Mentioning `@developer` in any chat notifies developers (`DEV_FEEDBACK`, `staff` inbox; 10 s rate limit per sender `chat:dev-mention-rl:<userId>`).
- Inter-campus special shift approvals remain with `super_admin` (`/super-admin/approvals`).

## Audit log (who changed what)
- Write: `src/lib/audit/log.ts` `writeAudit(actor, entry)` (`actorFromSession`, `SYSTEM_ACTOR`, `systemActor`). All TS writes go through it (no direct `audit_logs` inserts left): roaming, mdvr `linkDevice`, `daily-rollover` (`options.actor`, default `SYSTEM_ACTOR`; cron POST / timetable / shift activation pass the session actor), `admin/fleet`, `students/home`, `manager/bus-monitor` `saveMdvrConfig(busId, input, actor)`, `users/admin-actions`, `gate/cibo` `reconcileCiboOnTripEnd(tripId, actor?)` (system when absent), `shifts/changes` `applyShiftChangeEffects(old, saved, actor)`, roll call. Action names unchanged; stores `user_id`, `user_role`, `user_email`, `actor_name`, `actor_email`, `action`, `entity`, `entity_id`, `previous_value`, `new_value` (secrets redacted), `reason`. Migration `20261210b_audit_actor.sql` adds `actor_name`/`actor_email`, indexes and makes the table append-only.
- Read: `src/lib/audit/query.ts` `AuditQuerySchema`, `listAuditLogs`, `mapAuditRow`, `encodeCursor`/`decodeCursor`, `cleanSearch`, `istDayStart`. Newest first, keyset on `(created_at, id)` (cursor = base64url `{t, id}`, timestamp kept verbatim). Actor = `actor_name ?? users.full_name ?? "Unknown user"` ("System" for role `system`), email = `actor_email ?? user_email ?? users.email`, role = `user_role ?? users.role`. If the actor columns are missing (migration not applied) it re-reads without them.
- Labels: `src/lib/audit/actions.ts` `ACTION_CODES` (code → sentence), `describeAction` (fallback title case), `ROLE_LABELS`, `roleLabel`; `src/lib/audit/format.ts` `formatIst`, `relativeTime`, `prettyValue`, `entityLabel`.

| Route | Methods | What | Access | Tables |
|---|---|---|---|---|
| /api/audit-logs | GET | `?q=` (person name/email; also matches current `users` name/email for old rows) `&role=&action=&entity=&from=&to=` (IST days, `YYYY-MM-DD`) `&cursor=&limit=` (≤ 100, default 50) → `{ rows: [{ id, actor: { name, email, role, userId }, action, entity, entityId, oldValue, newValue, reason, createdAt }], nextCursor }` | MW MANAGE + H (`isManageRole`); all rows for every manage role | audit_logs, users |

- Viewer: `src/components/audit/AuditLogView.tsx` (filters: person, role, action, from/to; filters kept in sessionStorage `cf.audit.filters`; skeleton, empty state, load more) + `AuditLogItem.tsx` (name bold + role badge + email, plain-words action, entity · id, relative IST time with absolute on hover / shown on phones, expandable before/after JSON). Cards below `sm`, divided list from `sm`.
- Pages: `/admin/audit` (admin hub card + "Audit log" sub-nav, also in the Accounts sub-nav) and `/transport-manager/audit` (hub card + sub-nav; reachable by admin, transport admin and transport manager because `/admin` is admin-only).
- Not the same as the conductor "Attendance audit" tab (`/conductor/audit`, boarding records of one trip).
- Tests: `src/test/audit-logs-api.test.ts`.

## Design system (UI kit v2)
Rules: `design.md` (WCAG 2.2 AA, 44 px targets, type scale with a 12 px floor, tokens, review checklist). Rollout: `docs/PLAN.md` "Phase R".
- Tokens: `src/app/globals.css` (`:root` / `.dark` HSL variables) mapped in `tailwind.config.ts`: `background`, `card`, `subtle`, `foreground`, `muted-foreground`, `border`, `input` (control borders, ≥ 3:1), `primary`, `ring`, `success|warning|danger|info` + `-soft`. Global `:focus-visible` outline, `scroll-padding` for the sticky header/bottom nav, `prefers-reduced-motion` override.
- `src/components/ui` (import from `@/components/ui`):
  - `Button` (variants primary, secondary, ghost, success, danger; sizes sm 36 px, md 44 px, lg 56 px; `loading` sets `aria-busy`), `IconButton` (`label` required), `LinkButton` (a `next/link` styled as a Button), `buttonClasses()`.
  - `Switch` (role switch, writes On/Off), `Checkbox` (label row = 44 px target).
  - `Field` (label, hint, error; gives `Input`/`Select`/`Textarea` their id, `aria-describedby`, `aria-invalid`), `Input`, `Select`, `Textarea`.
  - `Card`, `CardHeader` (h2), `PageHeader` (the page's h1 + actions), `Badge` (tones neutral, brand, info|blue, success|green, warning|amber, danger|red), `Stat`, `Alert` (info/success/warning/danger banner), `Skeleton`, `EmptyState`, `SearchableDropdown`.
  - `Segmented`: tabs with arrow/Home/End keys, roving tab index, `label` for the tab list.
  - `SelectMenu`: single-select dropdown, WAI-ARIA APG select-only combobox (focus stays on the button, `aria-activedescendant`, ↑↓ PageUp/PageDown Home End, Enter/Space/Alt+↑ choose, Tab chooses, Escape closes without closing a Sheet, type-ahead). `common/CustomDropdown` is a thin wrapper kept for old screens.
  - `useAnchoredPopover(open, anchorRef, panelRef)`: shows a list in the browser top layer (Popover API, `popover="manual"`) next to its trigger, flips above when there is no room below (room ends at `[data-bottom-nav]`, set on `MobileBottomNav`), follows scroll / resize / on-screen keyboard. Used by `SelectMenu` and `SearchableDropdown`, so cards or tables with overflow-hidden no longer clip dropdowns.
  - `InfoTip({ text, href?, label, className? })`: ⓘ popup tip (design.md 7b). `IconButton` trigger (44 px, `h-4 w-4` muted `Info` icon, `aria-label="About <label>"`, `aria-expanded`, `aria-controls`, `aria-haspopup="dialog"`); panel `role="dialog"` in the top layer via `useAnchoredPopover` (`width: 320`), optional "Learn more →" (`next/link`). Click/tap/Enter/Space toggle; Escape (window capture, so a surrounding Sheet stays open) closes and refocuses the trigger; outside pointerdown or Tab away closes; one open at a time (`claimInfoTip`). Pure logic `infoTipNext`, `isOutsidePress`, `claimInfoTip`/`releaseInfoTip`; tests `src/test/info-tip.test.ts` (SSR markup + logic; no DOM test env in this repo).
  - `info?: HeadingInfo` (`{ text: string; href?: string }`) on `PageHeader`, `CardHeader`, `common/settings/SettingRow` and `transport-manager/fleet-plan/shared` `PageHead`: renders `InfoTip` right after the title (no change without it). `useAnchoredPopover` gained an optional `width` (px, capped at the screen).
  - `guideHref(role, topic?)` (`src/lib/guides/guide-href.ts`, re-exported from `@/lib/guides`): role (`transport_manager` or `transport-manager`, `engineer`) → its help page via `helpHrefFor`. `topic` is accepted but ignored: `GuidePage` has no task anchors yet.
  - Guard `src/test/short-descriptions.test.ts`: literal `description=` / `subtitle=` props in `src/components` + `src/app` .tsx must be ≤ 90 characters; `RIDER_ALLOW_LIST` / `OFFICE_ALLOW_LIST` hold the files still to fix (stale entries fail too). First use: `portal/LeaveEarlyForm`.
  - `Sheet`: dialog / bottom sheet; labelled by title, Escape, focus in + Tab trap + focus return, `role="alertdialog"` option. Stacked sheets: only the top one handles Escape/Tab.
  - `SearchableDropdown` (default export re-exported as `SearchableDropdown`, `DropdownOption`).
- Layers: header z-40, fullscreen maps z-[45], sheets/dialogs z-50, toasts z-[60]. Brand: violet `brand-50…950` (CSS variables `--brand-*`); ranking in `design.md`.
- Skip link "Skip to content" (first focusable in `UnifiedAppHeader`) targets `#main`; every portal layout's main element has `id="main"`.
- How to rewrite a screen: `docs/REDESIGN_BRIEF.md`. Phone check: `node tools/mobile-check.mjs <url> <out.png> [width]` (headless Chrome, mobile emulation; prints scrollWidth and elements past the screen edge).
- `common/ThemeToggle`: compact Light/Dark/System radio group (3 × 40 px; `showLabels` writes the words). Radius tokens: `rounded-lg` = `var(--radius)` (was invalid `hsl(var(--radius))`, so `rounded-lg/md/sm` drew square corners).
- `common/PublicHeader`: the one header of the public pages (`/download` via `DownloadAppView`, `/login`, `/terms`): sticky z-40, h-16, logo → `/` (text hidden below 340 px), then the account button (`LinkButton` secondary md = 44 px, same height as `ThemeToggle`) and `ThemeToggle`. Props: `account?: { role } | null` (signed out → "Sign in" → `/login`; signed in → "Open my portal" → `homeForRoleName(role)` from `src/lib/security/roles.ts`), `showAccountButton` (default true; false on `/login`), `maxWidthClassName` (default `max-w-4xl`; `/terms` uses `max-w-2xl`), `logoClassName` (`/login` passes `lg:invisible`, the brand panel shows the logo). The server pages read the account with `getSession()` (`src/lib/jwt.ts`, JWT cookie) and pass `{ role }` down, so the button is right on first paint; `/download` is therefore `force-dynamic` (the GitHub release fetches keep their 5 min `revalidate`). Test `src/test/public-header.test.tsx`.

### Frontend files added by the redesign (Phase R, Dec 2026; original exports kept)
- Shell: `common/header/` (`AppsMenu`, `ProfileMenu` linking "Get the app" → `/download`, `NavDrawer`, `Avatar`, `menu-styles.ts`), `common/settings/` (`ProfileSection`, `AppearanceSection`, `NotificationsSection`, `PrivacySection`, `DataSection` linking "Install App" → `/download`, `DangerZoneSection`, `SettingRow`). `UnifiedAppHeader` keeps `/sw.js` registered for push/updates without the old install modal. `common/DownloadAppView.tsx` powers public `/download` (OS-detected recommendation, live GitHub Release installers, iOS Add-to-Home-Screen steps, optional browser PWA fallback). `MobileBottomNav` shows at most 5 slots (4 + More sheet).
- Student: `portal/onboarding/PhotoFaceIdSection.tsx`, `portal/PortalPlanView.tsx`, `portal/PortalWalletView.tsx`, `portal/PendingRideCard.tsx`.
- Crew: `scanner/useQrPassScanner.ts` (all QRPassScanner logic), `scannerFeedback.ts`, `QRIdentityCheck.tsx`, `QRScanResult.tsx`, `QRBoardingQueue.tsx` (`QRPassScanner` gained optional `headerSlot`); `driver/gateCameraFeedback.ts`, `GateEventFeed.tsx`, `GateCameraStandby.tsx`; `conductor/crewStyles.ts`. `ConductorContext.showToast(msg, tone?)` now uses `useToast`.
- Manager: `transport-manager/merges-types.ts`, `MergesSuggestionCards.tsx`, `MergesDispatchTab.tsx`, `MergesRecordsTabs.tsx`, `SecurityIncidentCard.tsx`. Hub no longer uses `common/HubDashboardView`.
- Transport admin: `salary/` (`SalaryRoster`, `SalaryRoleDefaults`, `SalaryBatchRun`, `SalaryLedger`, `StaffDetailSheet`, `SalaryForms`, `shared`), `billing/` (`BillingApprovals`, `BillingLedger`, `BillingZones`, `ZoneFormSheet`), `fee-approvals/` (`FeeSubmissionList`, `FeeSheets`, `shared`), `classes/` (`ClassList`, `ClassDetail`, `ClassForms`), `TransportAdminTripsDrill`, `TransportAdminTripForm`, `TransportAdminTripsShared` (`resolveTrip`), `StaffCampusForms`, `RfidCardList`, `RfidCardSheets`, `ESP32ReaderSheets`, `TransportAdminBusForm`, `TransportAdminShiftForm`, `StaffMaintenanceSheets`.
- Admin / teacher / chat / auth: `admin/MaintenanceList.tsx`, `MaintenanceForm.tsx`, `AdminZonesView.tsx`; `teacher/TeacherScheduleDayCard.tsx`; `chat/ChatConversationList`, `ChatThreadHeader`, `ChatMessageBubble`, `ChatComposer`, `ChatPollSheet`, `ChatSettingsColumn`, `chatFormat.tsx`, `useChatPolls.ts`, `settings/SettingsHeader.tsx`; `auth/OtpInput.tsx` (one field, `autocomplete="one-time-code"`, paste works).
- Maps: `TransitStudioToolbar` (`Corridors` list toggle + read-only active corridor indicator + super-admin-managed read-only mode), `TransitStudioHub` (two-step `"LIST"` view with per-row `Settings`/`View` action -> `"SETTINGS"` view without `Route type` switch; transport admin uses `Incoming · From depot` | `Outgoing · From campus` trip preview + `Auto` campus depot selection + read-only view for `INTER_CAMPUS`; super admin uses `Origin campus` / `Destination campus` pickers + swap), `TransitStudioPipeline` (flips overnight depot badge to bottom in Outgoing preview, shows origin/destination campus rows in `INTER_CAMPUS` mode, links header `Settings` button), `TransitStudioInspectors` (adds "Move to map centre" as a drag alternative), `TransitStudioDepotManager`, `useStudioDepots.ts`, `transitStudioRestZones.ts` (`deriveRestZonesFromDatabase`, re-exported from `TransitStudioMap`), `transitStudioUi.ts`.
  - `Feedback.tsx`: `FeedbackProvider` (in `src/app/layout.tsx`), `useToast()(message, { tone, action, durationMs })` (polite live region, above the bottom nav), `useConfirm()(opts) → Promise<boolean>` (destructive option). Use instead of `alert`/`confirm`.
- Transport-manager helpers built on it: `transport-manager/bus-monitor/channel-health.tsx`.

### Account actions (admin screens)
- `src/lib/users/admin-actions.ts`: `InviteUserSchema`, `inviteUser` (pre-registers a `users` row by email, provider `invited`; first sign-in through `findOrCreateUser` picks up that role; only an admin may create `admin` / `transport_admin`; 409 on duplicate email; audit `USER_INVITED`), `StudentAccessSchema`, `setStudentTransportAccess` (`students.transport_access_suspended`, checked by every boarding strategy; 404 if no row; audit `STUDENT_ACCESS_SUSPENDED|RESTORED`).
- `POST /api/transport-admin/users` (admin, transport admin) and `PATCH /api/transport-admin/students/[studentId]/access` (managers; `isSafeId`). Used by `StaffUsersView`, `AdminStaffView` ("Add user") and `StaffStudentsView` (Suspend/Restore, confirm first). Screens change only after the server succeeds.
- `POST /api/staff/salary/admin/disburse`: `processed_by` now comes from the session (body value ignored); handler also checks the admin/transport admin role.
- `resolveTrip` (`TransportAdminTripsShared.tsx`) returns `missing: { bus, route, shift }` and "Bus not set" / "Route not set" / "Not set" instead of borrowing the first record.

### "How it works" guides and practice mode (every portal)
Writing rules: `docs/GUIDE_BRIEF.md`. Research basis: up-front tutorials are skipped/forgotten (NN/g), so the guide is help-on-demand + a one-time skippable welcome + learn-by-doing practice on demo data (Stripe-sandbox style: clearly marked, nothing real changes).
- Lib: `src/lib/guides/types.ts` (`Guide`, `GuideTask` with `tryHref`, `practiceId`, `when`, `dynamicSteps`; `visible`, `stepsFor`, `resolveText`), `help-href.ts` (`HELP_HREF`, `helpHrefFor`), `index.ts` (`GUIDES` by role), one file per role (`student`, `teacher`, `driver`, `conductor` (+ `scanButtonLabel`, `conductorScanSteps`, `selfBoardingWays`), `transport-manager`, `transport-admin`, `admin`), `demo-data.ts` (`DEMO`, visibly fake; practice only).
- Components `src/components/guide/`: `GuidePage` (search, tasks with numbered steps, "Practice" + "Open the real screen", "Helpful?" feedback, FAQs), `RoleGuidePage` (server pages pass `role`, never the guide object: it contains functions), `WelcomeGuide` (one-time sheet, Skip on every card; seen state on the account + localStorage fallback), `icons.tsx`, `practice/` (`PracticePlayer` full-screen with "Practice — nothing is real" banner, step n of m, coach line in a live region, Escape/Exit; `PracticeTarget`, `PracticeScreen`; `types.ts`; `registry.ts` `PRACTICE`; scenarios per role in `practice/<role>.tsx`, reference `student-board`). Practice screens never call fetch/store/router/camera/GPS/audio.
- Pages: `/portal/help`, `/teacher/help`, `/driver/help` (force-dynamic, `driver/DriverShell.tsx`), `/conductor/help` (opens without a trip), `/transport-manager/help`, `/transport-admin/help`, `/admin/help`. Entry: account menu "How it works" (first item, every role, `ProfileMenu` `helpHref`) and the More list in `getRoleNavItems`. Wrappers: `portal/StudentGuide.tsx`, `teacher/TeacherGuide.tsx`.
- API `GET/POST /api/guides` (session identity): `?role=` → `seenVersion`; `{action:"seen",role,version}` stores `users.guides_seen`; `{action:"feedback",role,taskId,helpful}` → `audit_logs` `GUIDE_FEEDBACK`. Migration `20261206_user_guides.sql` (`users.guides_seen JSONB`); without it the welcome falls back to localStorage.
- Test `src/test/guides.test.ts`: every guide/practice link is a real route, every `practiceId` exists, steps ≤ 120 chars and non-empty for all 16 boarding-method combinations, no trip ids/codes in student/teacher guides.

### Sign-in (`/login`)
- `components/auth/OtpCodeStep.tsx` (used by the page and `AuthModal`): "Code expires in m:ss" (10 min, matches send-otp), "Resend code" with 30 s cooldown and the server's 429 `retryAfterSeconds`, auto-verify at 6 digits (double-submit guard), wrong code clears and refocuses. In-button loading instead of a full-screen overlay. Onboarding: no default stop (Laldant default removed), campus `Select`, stop `SearchableDropdown`, name not prefilled.
- `POST /api/auth/update-profile`: zod-validated, session identity only, 400 for unknown stop/campus, 500 on any failed write; the page stays on the step and shows the error unless the save succeeded.

### Camera functions per recorder channel (transport admin)
- `src/lib/mdvr/camera-functions.ts` (pure): `CameraFunction` {face, headcount, intervalS 30/60/120/300, crewAllowance 0–3}, `CameraSettingsSchema`, `normalizeCameraFunctions`, `functionLabel`, `DEFAULT_HEADCOUNT_TOLERANCE` (2).
- Migration `20261207_camera_functions.sql`: `mdvr_device_config.camera_functions JSONB`, `headcount_tolerance`.
- `GET|PUT|POST /api/transport-admin/buses/[busId]/cameras`: GET (managers) channels + health + functions; PUT (admin, transport admin) save, audit `MDVR_CAMERA_FUNCTIONS`; POST {channel, image} "Test camera": the live-preview frame (base64 JPEG ≤ 2 MB, checked FF D8 FF) → face service, returns the picture (not stored), faces found, largest face px; audit `MDVR_CAMERA_TEST`.
- UI: `transport-admin/BusCamerasSheet.tsx` from the camera button on each bus card (`TransportAdminBusesView`).
- Runner (`src/lib/mdvr/bus-camera.ts` `runHeadcount`, called from `pollMdvr` for each online recorder, in parallel): only with a trip IN_PROGRESS today and speed ≥ 5 km/h; one round per min(intervalS) (Redis `headcount:due:<bus>`); each head-count channel (all in parallel) → sub-stream 5-frame FLV clip with HLS fallback (`captureCameraClip` in `frame.ts`, ~27–35 KB) → face-service `POST /v1/analyze` people count (D-FINE-S Crowd, Apache-2.0); round count = max(people − crew) over channels (`src/lib/mdvr/headcount.ts`); over = count > BOARDED reservations of the trip + tolerance; alert after 3 rounds in a row (`headcount:streak:<trip>`), then quiet 15 min (`headcount:quiet:<trip>`); notification `HEADCOUNT_ALERT` to managers + the trip conductor's user; row in `bus_headcounts` (migration `20261208`, 30-day retention, numbers only).
- Student "Scan my face on the bus": `POST /api/students/bus-face-scan` {latitude?, longitude?} (students; Face ID lock on) → `scanStudentOnBus`: rate 1 per 15 s (`busscan:rate:<student>`), today's booking on a trip in progress, recorder online, face channels (max 2), phone within 150 m of a fresh bus GPS fix, active Face ID templates; snapshot → `/v1/analyze` (faces, PAD) → `match_face_v2` 1:1 (`p_candidates=[student]`); match → `attendance_records` (`att-buscam-<trip>-<student>`, BIOMETRIC_FACE_ID, "Bus camera CHn") + reservation BOARDED; returns bus and seat. Codes: NO_TRIP, NO_CAMERA, RECORDER_OFFLINE, NOT_ENROLLED, TOO_FAR, LOCATION_NEEDED, WAIT, NO_FACE, FACE_TOO_SMALL, NO_MATCH, SPOOF, CAMERA_ERROR, SERVICE_ERROR. UI `portal/BusFaceScan.tsx` on `/portal/qr` (3-s countdown, try again, fallback after 3 fails).
- `src/lib/face/client.ts` `analyzeImage` (face-service `/v1/analyze`: people {count, boxes, scores} + every face with template/quality/PAD; accepts `image/jpeg`, `video/mp2t`, or `video/x-flv`, and optional `skipLowQuality`). "Test camera" now also shows the people count.
- Old note: during a trip in progress with the recorder online, snapshot each active channel every `intervalS`; face → match booked students; head count → alert manager + conductor when count > boarded + crew + tolerance on 3 snapshots in a row while moving.

### Coach-mark tours (all portals, Dec 2026)
Rules: `design.md` 8b, `docs/TOUR_BRIEF.md`. Framework: `src/components/tour/TourProvider.tsx` (`TourProvider` in the root layout, `useTour`, `useAutoTour(id, steps, ready)`, `TourStep`), theme `src/components/tour/tour.css` over `driver.js/dist/driver.css` (Driver.js 1.14, MIT). Seen state: `users.guides_seen.tours[<id>]` via `/api/guides` (`?tour=` / `action: "tour"`), localStorage cache. A tour starts at most once per page load and is never restarted while open (`startTour` has a stable identity; settings refreshes used to restart it and made the screen flicker). Replay: `?tour=<id>` on the page; help pages show "Show me on the screen" for guide tasks with `tourId` (+ `tryHref`).
- `src/lib/tours/student.ts`: home, board (`/portal/qr`), pass (`/portal/qr/show`), payments, radar, settings. `teacher.ts`: hub, attendance, gate passes, timetable, commute (shared `CommuteHome` anchors `student-*`).
- `driver.ts`: home (trip card, runs, start/arrive/end, SOS), cabin camera (starts on first camera use). `conductor.ts`: hub, scanner, manifest, seat map, bus QR, wait requests.
- `transport-manager.ts`: hub (`-v2`, first card is "Scan a pass"), scan (`transport-manager-scan-v1`: `tm-scan-intro`, `tm-scan-scanner`, `tm-scan-help`), buses directory, bus overview / live / recordings (one per tab), live fleet, security, crew. `transport-admin.ts`: buses, routes, create corridor, corridor detail, shifts, fee approvals, students, users, transit settings (table/card screens use `-wide` anchors picked by screen width). `admin.ts`: users, maintenance.
- `tour` props that set `data-tour`: `RowLink` (CommuteHome), `TodayRuns`, `GapButton`, `RowActions`, `SettingsCard`, `PageHead`/`Toolbar` (fleet-plan/shared).
- Test `src/test/guides.test.ts`: every `anchor:` in a tour file exists as a `data-tour`/`tour` value in src; guide tasks with `tourId` have a `tryHref`.
- Dec 2026 additions: `student-board-v2` (adds "Scan my face on the bus" anchors `student-bus-face-scan`, `-button`), `transport-admin-buses-v2` (camera button `transport-admin-bus-cameras`), `transport-admin-cameras-v1` inside `BusCamerasSheet` (channel, functions, test, tolerance). Guides v2: student `bus-face-scan` task + FAQs, transport-admin `bus-cameras`, head-count alert FAQs for manager and conductor. `Sheet` ignores Escape/Tab while a tour runs over it.
- Backup pass rewrite (Dec 2026): `student-home-v3`, `student-board-v3` (backup pass step on the fallback card), `student-pass-v2` (no lock gating), `conductor-hub-v2`, `conductor-scanner-v2`, `transport-admin-transit-v2`, `transport-manager-hub-v2`. Guides: student v3 (`show-pass` always shown, "What is the backup pass?" FAQ), conductor v3 (scan steps + wrong-bus FAQ), transport-admin v3, transport-manager v3 (`scan-pass` task + 2 FAQs).
- Known gaps: transport-admin hub has no tour (`common/HubDashboardView` has no `tour` prop); bus-detail "Show me" opens the directory (no id-less detail page); fee Approve/Reject steps only show with a student expanded.

### My Commute times
- Missing stop offsets (null, or 0 after the first stop): `src/lib/routes/stop-eta.ts` `estimatedStopOffsets(routeId, stops)` → one `getRoute` call (ROUTING_PROVIDER: Google Routes / OSRM / straight-line ×1.35 @30 km/h) per route + stop list, +1 min dwell per stop, Redis `eta:route:<route>:<hash>` 7 days; `RideStop.estimatedTime` marks them and the card says (estimated).
- `src/lib/students/ride-times.ts` `rideTimes(ride, delayMinutes)`, `isRideEnded(ride, nowMs?)`, `formatRideDateLabel(tripDate, nowMs)` (hydration-safe IST Today/Tomorrow/Yesterday/weekday+date/explicit date, rejects invalid dates), `resolveRideStatus(rawStatus, ride, reservationStatus?, nowMs?)` (pure, tested): departs, at my stop, reaches (inbound: last stop's planned time, else shift `end_time`; outbound: the student's stop), ride minutes; live delay added and marked estimated; resolves past/ABSENT `SCHEDULED`/`DELAYED` trips to `COMPLETED` (used by `getRideLive`, `getTeacherRideLive`, `CommuteHome`, `FullScreenLiveRadarView`). `PublicRide` carries `reservationStatus` and `cancelledReturnNote` (when today's return seat was auto-cancelled with `NOT_CONFIRMED_AFTER_ABSENCE`); `CommuteHome` shows a calm *"Done for today"* alert (hiding **How to board**, **Live bus map**, and **Leave early** once ended, and showing *"Marked absent"* / *"Did not check in"*). Tour `student-home-v2` step `student-reaches`.

### Role change releases the student profile (migration `20261210_role_change_releases_seats.sql`)
Everyone signs up as a student, so staff accounts kept a `students` row that the booking jobs (all skip suspended students) kept booking, wasting seats and sending commuter messages to staff. Trigger `users_role_release_student` (AFTER UPDATE OF role on users) calls `release_student_profile_for_role(user_id, role)`: not a student → `students.transport_access_suspended = true`, `suspended_reason = 'NOT_A_STUDENT'`, today's and future non-final bookings CANCELLED (seat released); back to student → lifts only that automatic suspension. One-time backfill for existing staff accounts and marks their old commuter notifications read.

### Dec 2026 bug sweep (R8)
- `POST /api/transport-manager/incidents/[id]/alert-driver` (managers, campus scope via `incidentOutsideScope`): notification type `SECURITY_ALERT` + push to the driver of the incident's bus today; returns `sent: 0` when no driver is assigned. Replaces the same-browser BroadcastChannel "Alert driver".
- `POST /api/merges/points`: session required, route must be on the caller's campuses, stop must be on the route. UI: "Add a merge stop" sheet in `TransportManagerMergesView`.
- Notification types added to `lib/notifications/audience.ts`: `RIDE_PAYMENT`, `WALLET_REFUND` (commuter), `SECURITY_ALERT` (staff).
- `getCampusStopFromDatabase` (`components/maps/CampusFleetMap.tsx`) returns null when there is no campus (no built-in campus).
- Salary disburse skips staff without their own salary / bank / UPI details (`status: SKIPPED`, reason) instead of paying invented values.
- Header "Transit services" menu (`components/common/header/AppsMenu.tsx`): no quick links any more (the bottom nav has every page). It holds actions (`ServiceAction`: SOS from `showSOS`/`onOpenSOS`, plus `serviceActions`, e.g. the student's "Call crew") and, for staff, a link to their own portal. SOS and Call crew are no longer buttons in the header bar.

### Dec 2026 close-out
- **MongoDB removed** (package, `lib/mongodb.ts`, `lib/chat-mongodb.ts`). Chat: `lib/chat/store.ts` on Postgres (migration `20261223_chat_postgres.sql`). Live location: Redis only (`telematics:bus:*` 120 s, `telematics:last:*` 7 days); `/api/telematics/live` GET needs `?busId=`.
- **Teacher re-homing:** `rehome_cancelled_teachers()` (migration `20261224_teacher_rehome.sql`), also run by `_rehome_after_trip_change` and pg_cron `rehome-cancelled-teachers` every 5 min.
- **Empty-bus check:** `runEmptyBusCheck` (`lib/mdvr/bus-camera.ts`, minute poller in `lib/mdvr/sync.ts`; window `inEmptyCheckWindow` 3–20 min after `trips.completed_at`, `EMPTY_STREAK` 2; Redis `emptycheck:due|streak|done:*`; notification `HEADCOUNT_ALERT`).
- **Video clips queue removed** (`/api/transport-manager/buses/[busId]/clips`, `BusClipsTab`, `requestVideoClip`); recordings play through `recordings/play`.
- **Salary payouts:** `lib/razorpay-payouts.ts` never returns PAID without a live RazorpayX payout (no simulator).
- **Driver console:** "leave site?" warning while the run is IN_PROGRESS.
- **Guard rails:** `src/test/ui-guard-rails.test.ts`.

### Schema integrity and run plans (Dec 2026, migrations `20261225_schema_integrity.sql`, `20261226_dynamic_route_plans.sql`)
- **Integrity (20261225):** each change runs on its own and reports a NOTICE instead of failing. `schema_orphan_report()` (service role) lists rows that point at nothing. Fake defaults removed (students.campus / emergency_contact, stops.zone_code, buses.capacity, campuses capacities, routes distance / duration, salary 20000, trip bonus 100, `validation_locks.dynamicQr` default false). `audit_logs` has no FK to users any more; `delete_user_account` keeps audit rows (email cleared). Bus ids are bigint everywhere (teacher_reservations, bus_crew_assignments, bus_incident_sightings, camera_seat_*, bus_seat_checks, seat_partner_requests, chat_conversations); `chat_conversations.class_id` uuid. ~30 foreign keys with indexes (teacher_reservations / teacher_rides, roll_calls, roll_call_answers, seat_partner_requests, bus_merge_suggestions, bus_seat_checks, chat, special_shift_allocations …), added NOT VALID then validated. CHECKs on `trips.status` and `teacher_reservations.status`. Dropped duplicate columns: `attendance_records.booking_id` (→ `reservation_id`), `buses.occupancy` (dispatch counts today's BOARDED reservations), `campuses.is_primary`, `maintenance_requests.vehicle_no` (→ `buses.registration_no` via `bus_id`). Backfills: `stops.zone_id` from `zone_code`, `students.campus_id` from `campus`.
- **Not changed (needs a later pass):** `fare_holds` / `wallet_ledger` / `payment_links.reservation_id` stay text (the wallet functions compare them as text); `students.campus`, `students.semester`, `stops.zone_code` columns stay (read by the `students_full` view and screens); `database.types.ts` needs `tools/gen-db-types.sh` after applying.
- **Run plans (20261226; updated `20270118`):** `dynamic_route_plans` now has one row per run (`trip_id` unique, FK cascade; `route_id`, `skipped_stop_ids`, `locked_at`). `build_run_plan(trip_id)` (service role) fills stops in order (reversing canonical `COMMUTER` stops DESC when `shifts.direction = 'CAMPUS_TO_HOME'`), riders per stop (students: boarding stop going to campus, home stop going home; teachers: their ride stop) and the stops nobody uses (first and last stop never skipped). Trigger `run_plan` on `trips`: chart lock → plan frozen (PLANNED); run start / end / cancel → ACTIVE / COMPLETED / CANCELLED. Existing locked runs from today are built by the migration.
- **Lib:** `src/lib/trips/run-plan.ts` (`getRunPlans(tripIds)`, pure `toRunPlan`). Crew duty (`lib/crew/duty.ts`) adds `riders` and `skipped` to each stop; the driver console shows "No riders, can skip". Student ride (`lib/students/ride.ts`) marks `RideStop.skipped` (never the rider's own stop); the radar list shows "No stop". No plan yet = every stop served.

### Mobile app backend (React Native / Expo, migration `20261222_mobile_auth_and_push.sql`)
- **Bearer JWT:** `extractBearerToken` in `src/lib/jwt.ts` (`getSessionFromRequest` checks `Authorization: Bearer` before cookie); `src/middleware.ts` accepts Bearer JWT on `/api/*` while keeping browser cookie auth unchanged. Also enabled on `/api/students/board-self-service`, `/api/students/attendance`, `/api/students/switch-requests`, `/api/teacher/today-arrivals`, and `/api/teacher/schedule-shift` so native mobile clients work directly without cookies.
- **Public prefix:** `/api/mobile/auth/` added to `PUBLIC_PREFIXES` in `src/lib/security/api-access.ts` (each route verifies OTP or refresh token itself). `/api/mobile/push/register` requires a session.
- **Routes:** `POST /api/mobile/auth/verify-otp` (6-digit email OTP sent by `/api/auth/send-otp`, Redis rate-limited, returns `{ accessToken, refreshToken, expiresIn, user }`), `POST /api/mobile/auth/refresh` (atomic rotation), `POST /api/mobile/auth/logout` (revokes refresh token & optional Expo push token), `POST|DELETE /api/mobile/push/register` (session user only).
- **Lib & DB:** `src/lib/mobile/auth.ts` (`hashRefreshToken`, `issueMobileSession`, `rotateRefreshToken`, `revokeRefreshToken`), `src/lib/push/expo.ts` (`sendExpoPush`, called alongside Web Push in both `notifyUsers` and `ringUsers` repeats, routing `sos-*` → `sos-alarm-v1` / `cf_alarm.wav` and `rollcall-*` / `busstop-*` → `roll-call-ring-v1` (iOS sound `cf_call.wav`) with `priority: "high"`, `interruptionLevel: "time-sensitive"`, and action `categoryId`; auto-disables `DeviceNotRegistered`); tables `mobile_refresh_tokens`, `device_push_tokens` (RLS on, service-role only).
- **Sibling app:** `/Users/adityapandeydev/Desktop/campusfleet-mobile` (Expo Router, TypeScript, `expo-secure-store`, `expo-notifications`).

- Brand icons: `tools/gen-brand.mjs` (same CampusFleet mark as the phone and desktop apps) writes `public/icon.svg`, `icon-192/512.png`, `icon-maskable-512.png`, `apple-touch-icon.png` (large weight) and `favicon.svg` / `favicon-32.png` (small weight). Used by `src/app/manifest.ts` and `layout.tsx` metadata. The unused static `public/manifest.json` was removed (`/manifest.webmanifest` comes from `manifest.ts`).
- `POST /api/push/test-call`: rings the caller's own phones with a real bus-call push 10 s later (Expo push, `ring`, tag `rollcall-test-<hex>`), so the Account "Test the bus alert ring" checks the locked-phone path. Redis `push:test-call:<userId>` (60 s NX) limits it to once a minute.
- **OTA updates for the phone apps:** `GET /api/ota/manifest?app=student|staff` (public GET in `api-access.ts`) implements Expo Updates protocol v1 (`src/lib/ota/manifest.ts`: `chooseUpdate`, `multipart`, `loadIndex`; tests `src/test/ota-manifest.test.ts`). The update list is `index.json` in the mobile repo's GitHub Release `ota-index` (cached 60 s); update files are GitHub Release assets (`ota-<app>-<run>`, prereleases, so `/download` and the APK updater ignore them). Picks the newest enabled update for app + platform + runtime (native fingerprint); all disabled → `rollBackToEmbedded` directive; nothing → 204. Sends `expo-signature` when the app expects signed updates.
- **Missed bus calls:** `ringUsers` and `/api/push/test-call` record each ring per user in Redis `ring:sent:<userId>` (last 20, 2 days; `recordRingsSent`). `GET /api/push/missed-rings` returns the caller's rings they never answered or dismissed (`ringAcked`). The phone app compares them with the rings it actually received and only then shows the one-tap fix for that phone.
