# CampusFleet rebuild plan

Decision (2026-11-13): **rebuild in place** on the existing Supabase database, one portal at a time.
Keep the visual design. Every phase is deployable on its own (push to `main` → Vercel deploys).
Status: ✅ done · 🔄 in progress · ⬜ planned. Update this file as work lands.

## Phase 0 — Cleanup and security ✅
- ✅ Remove dead code: ~95 one-off scripts, 20 components, 5 libs, 17 API routes, 9 redirect-only pages, 12 packages (−37.8k lines).
- ✅ Gate face evidence uses a private Blob store (`EVIDENCE_READ_WRITE_TOKEN`).
- ✅ Account deletion in one transaction (`delete_user_account`), erases photo/receipts/biometric files, clears every cache.
- ✅ Logout clears browser storage, service-worker caches and Redis profile keys.
- ✅ Riders can no longer read/change other students' data (`roaming`, `halt-requests`, `home-location`, db proxy); `trip_code` hidden from riders.
- ✅ `dispatch` restricted to managers; audit log records the real caller.
- ✅ QR pass uses the server-signed token.
- ✅ No fake profile defaults (student ID 2361030, "B.Tech CSE", "5th").
- ✅ **Owner action (done Dec 2026):** rotate the Supabase DB password (committed in old scripts in git history; repo is public).

## Phase 0.5 — Boarding chart ✅ (two follow-ups open)
Rules agreed with the owner:
- Cutoff = each shift's `booking_cutoff_minutes`, edited in Transport Admin → Shifts.
- Absent on the incoming trip → the outgoing seat is **kept**, but the student must confirm it in a
  My Commute popup before the final chart; unconfirmed seats are released at the cutoff.
- Scheduling runs in Postgres (`pg_cron`, every 5 min) because Vercel Hobby crons run only daily.
Steps:
- ✅ `boarding_chart_tick()` + `respond_outgoing_seat()` + pg_cron job (migration `20261113d_boarding_chart.sql`, applied).
- ✅ API `/api/students/outgoing-seat` + popup in My Commute.
- ✅ Daily trip creation by Vercel cron (00:05 IST) instead of the first browser that opens the app.
- ✅ Page-open auto-assign is race-safe (upsert ignoreDuplicates); the chart is the main source.
- ✅ One trip per route per needed outgoing shift (trip-planner).
- ✅ Notifications when the chart is ready / seat released (migration 20261117).

## Phase 1 — Foundation ✅ (remaining items move with Phase 2)
- ✅ Tailwind: `tailwindcss-animate`; `4.5`, `13`, `shadow-xs/2xs`, `backdrop-blur-xs` defined; colour tokens wrapped in `hsl()`.
- ✅ Viewport: zoom allowed, `viewport-fit=cover`; safe-area padding on header, bottom nav, sheets, floating buttons (now above the nav); shells use `dvh` and `overflow-x-clip`; header brand can shrink.
- ✅ Seat card boarding text built from `validation_locks` (no more "scan QR" when only Face ID is on).
- ⬜ Remaining per-screen overflow fixes (fixed `min-w-[…]` tiles, unprefixed 3-col grids) — done screen by screen in Phases 2–4.
- ✅ Shared components in `src/components/ui` (`cn`, Button, Card/CardHeader, Badge, Stat, Field/Input/Select/Textarea, Sheet, EmptyState, Segmented); used by the rebuilt crew screens and the seat-confirmation popup. `no-scrollbar` utility added (was used but undefined).
- ⬜ AppShell / MapLayout / List / Toast primitives — added as Phase 2 screens need them.
- ✅ Generated DB types `src/lib/database.types.ts` (`tools/gen-db-types.sh`) and typed client `db` (new modules use it; it already caught 3 null bugs).
- ✅ New routes validate input with zod.
- ⬜ TanStack Query: introduced with the first Phase 2 screen that needs client caching (not added unused).
- ✅ One rule for subscription access: `getStudentAccess()` (`src/lib/student-access.ts`) used by the portal layout and a new server-side onboarding layout; client no longer second-guesses it (fixes onboarding ↔ portal flicker).
- ✅ Attendance policy rendered by the server into `AttendancePolicyProvider` (portal, conductor and driver layouts; Redis 30 s, invalidated on save); no localStorage, a failed refresh keeps the last value. Settings API takes the actor from the session, not the body.
- ✅ New driver/conductor accounts get a linked staff row automatically (trigger `trg_ensure_crew_staff`, migration `20261113f`; 9 unlinked crew backfilled).

## Phase 2 — Student portal 🔄
- ✅ Single-page onboarding: details → home & pickup → live photo (+ optional Face ID: look straight, turn to a random side, look straight) → summary & pay. No file upload. Data from the server only (`/api/students/onboarding`, `/api/students/pickup-options`, `/api/academic/cascade`); no placeholder address, zone, fee or route. Old 3-step wizard and `FaceIdEnrollmentModal` deleted.
- ✅ Face ID fixes: skin-colour fallback and accessibility bypass removed; head turn measured with the face-service yaw ratio from MediaPipe landmarks (same measure client and server, instead of the transformation matrix); one-time challenge token (`/api/biometrics/challenge`); enroll-v2 rejects frames with no straight or no turned pose.
- ✅ Students who decline Face ID take a live photo only (`/api/students/portrait`, no template).
- ✅ `/api/students/profile` ignores `photoUrl` from students (no more base64 overwrite) and no longer clears zone/stop/emergency contact when they are omitted.
- ✅ Boarding methods follow `validation_locks` everywhere: every boarding API refuses a switched-off method (403 `METHOD_DISABLED`); student text comes from `boardingWays()`; `/portal/qr` lists only active methods; seat card says "Not checked in" instead of "Locked • Scan to Reveal"; QR pass buttons only when the QR pass is on; nav tab renamed "Boarding".
- ✅ Payments page rebuilt: server builds one view model (fee from `getSemesterFee`, same as create-link); "Not set" instead of the Zone B / ₹12000 / ₹14000 fallbacks; history as a list. create-link only redirects back to `/portal/*` (no open redirect).
- ✅ Settings home + stop rebuilt on the onboarding picker (`HomeStopSettings`, `/api/students/home-location` rewritten on `lib/students/home.ts`); it no longer books a seat on an arbitrary trip. `CommuterHomeLocationCard` and `zone-detector` deleted.
- ✅ `store.updateStudentProfile` removed (it wrote defaults and wrote to the DB from the browser). Staff photo replacement goes through `/api/students/[id]/portrait` (private); public `upload-receipt` deleted.
- ✅ Payment records no longer store "ZONE_B" / "Student Commuter" when the value is unknown (webhook, verify-link, reconcile cron).
- ✅ Live radar rebuilt (`/portal/radar`, ~300 lines replacing 1,400): server sends only the student's own ride (`lib/students/ride.ts`; no trip ids, no all-buses/all-staff lists, no first-bus or fake-coordinate fallbacks); one `/api/students/ride/live` call every 5 s while visible replaces the GPS, trip and halt polls; "Ask bus to wait" goes through `/api/students/ride/halt` (trip chosen on the server). `/api/dispatch/halt-requests` POST now requires a reservation on the trip for non-staff. `/api/telematics/live` GET needs a session; riders no longer see trip/driver fields, the all-bus list, history or stats.
- ✅ Identity from the session in `/api/students/attendance` (GET/POST/PATCH/DELETE also check the reservation belongs to the caller), `/api/attendance/lock` GET, `/api/students/seat-partner-requests` (sender is always the caller; accept/decline/cancel/unlink check the caller's side of the request; GET needs a session) and `/api/students/switch-requests`. Before, any signed-in user could read or change another student's seat, lock or partner requests by sending their id.
- ✅ My Commute (`/portal`) rebuilt as `CommuteHome` on `lib/students/ride.ts`: the page no longer sends every bus, route, stop, staff member and recent trip to the browser, no longer calls `store.hydrate`, and shows "Not set" instead of placeholders (Tata Starbus, CAMPUS-COACH, Ramesh Sharma, 07:15, fake coordinates). Stages: day off (class timetable) · no bus · ride · trip ended. Live part refreshes every 15 s while visible. `UnifiedCommuteHub` deleted.
- ✅ Header "Contact crew" opens `StudentCrewSheet` (own bus and its assigned conductor, plus 112) instead of `ContactCrewModal`, which guessed the bus from any in-progress trip, picked any conductor and showed hard-coded desk numbers.
- ✅ Seats come from the boarding chart and are final for students (owner decision): `assignTripSeats` gives every chart passenger a seat with their preferences; students see it after check-in; the conductor can move people on the seat map. Deleted the unreachable student seat-picking flow (AttendanceLockCard, InteractiveBusSeatGrid, seat selection / walking stages, CancelSeatModal, SeatPartnerModal, `/api/attendance/lock`, student POST/PATCH/DELETE on `/api/students/attendance`). Settings seat card rebuilt (`SeatPreferencesSettings`, ~170 lines replacing 1,100); the partner request API no longer lists other students on the bus or moves seats on accept; seat-preferences PUT no longer reallocates live and partners can only be set by mutual request.
- ✅ Rollover creates one trip per (route, shift) that students' class timetables need (`lib/trip-planner.ts`), instead of one incoming + one rotating outgoing shift per bus. Overlapping shifts use another bus on the route, else the trip is created with no bus and counted as `needsBusCount`. Crew carried over from the bus's last trip. A forced re-run only adds missing trips and no longer resets occupancy.
- ⬜ Push instead of polling for the radar (Supabase Realtime needs Supabase-signed tokens; our auth is custom). Revisit if polling load matters.
- ⬜ `/api/telematics/live` POST accepts unsigned location updates (open DEVICE_PATH). Require a crew session or a device signature once all GPS hardware signs requests.
- ✅ Onboarding photo split into two steps after owner feedback (auto-capture gave blurry photos): step 1 manual shutter + sharpest of 3 + review; step 2 optional Face ID.
- ✅ Crash safety: `app/error.tsx`, `global-error.tsx`, `MapBoundary`; client crashes logged via `/api/client-errors`.
- ✅ Seat partner is chosen from a dropdown of paying students on the same route (`classmates` in the partner GET); send and accept are refused across routes.
- ✅ Teacher front seats (`buses.teacher_seats_count`): students are seated there only after every other seat is taken.
- ✅ Teachers on the bus (migration `20261114_teacher_rides.sql`, **must be applied to zdjooiztjzmbiwaknfir**): teacher picks route, stop, morning/evening shift and days in Settings (`TeacherBusSettings`); `teacher_chart_tick()` (pg_cron 5 min) adds them to the matching trip until the final chart; rollover creates trips for teacher demand too; `assignTripSeats` seats teachers first in the front teacher seats; teachers appear on the conductor manifest/seat map and can be marked boarded/absent; a cross-table trigger keeps one seat per trip across students and teachers. Teacher commute page now uses `CommuteHome` (old `SmartTransitCockpit`, `commute/*`, `ContactCrewModal`, `lib/commute` deleted). Until the migration is applied, teacher settings show "being set up" and everything else runs as before.
- ✅ `POST /api/bookings` (manual seat booking around the chart, no callers) and `store.bookShift` deleted. `/api/bookings/cancel` stays for the reservations admin screen.
- ✅ Student SOS now reaches people: `POST /api/students/sos` writes a CRITICAL `vehicle_issues` row and notifies managers and the trip's conductor (before, the button only showed a message in the student's own browser). Fake fallback locations removed.
- ⬜ Watch `ENROLL_POSE_REJECTED` rows in `biometric_access_log` after release; tune `FACE_ENROLL_TURN_MIN` or set `FACE_ENROLL_POSE_CHECK=off` if real students fail.
- Commute hub, pass/QR, radar (one realtime channel instead of 3 polling loops), payments, settings.
- Boarding text/buttons built from `validation_locks` (fixes "QR scan" shown when only Face ID is on).
- Remove `store` usage from portal; fix onboarding flicker (single redirect rule).

## Phase 3 — Conductor and driver 🔄 (pulled forward on owner request)
- ✅ Crew no longer choose a bus: duty = trips where `driver_id` / `conductor_id` = their staff id (set by transport manager / rollover). `CrewBusSelectorModal` deleted.
- ✅ Crew logins linked to staff rows (migration `20261113e_crew_duty.sql`, 28 rows); unique `staff.user_id`.
- ✅ Server duty module `src/lib/crew/duty.ts` + `/api/crew/duty`, `/api/crew/trip` (driver start/stop/end), `/api/crew/attendance` (`crew_mark_attendance` RPC), `/api/crew/sos` (`vehicle_issues`).
- ✅ Conductor context rewritten on `/api/crew/duty` (8 s poll; no client store, no 300-trip/500-reservation downloads).
- ✅ Seat map shows chart students without a seat; tap student → tap free seat boards them there.
- ✅ Driver console rewritten (`DriverConsole.tsx`, ~350 lines replacing 3,400): assigned trip, start/arrived/end, real GPS only, auto-arrive 150 m, Google Maps navigation, real SOS reports, Face ID door camera when enabled.
- ✅ Crew can no longer switch runs: the current run is picked on the server (running → next → last) and moves on when a run ends; `TodayRuns` shows the day read-only; a driver cannot start a run while another of theirs or the bus's is running. Managers can still open any trip.
- ✅ Conductor wait-requests tab rebuilt (~170 lines replacing 420): data comes with the 8 s duty poll (`haltRequests`, `busLocation` in `/api/crew/duty`), no own polling or store; halt GET/PATCH require crew on the trip.
- ✅ Conductor live map rebuilt as `CrewLiveMap` (route, bus GPS, riders to board per stop) instead of `ConductorLiveRadarView` (deleted).
- ✅ Drivers can no longer open `/conductor`; conductor's radar is read-only for trip state.
- ✅ Pass scanner no longer verifies locally when the server is unreachable.
- ⬜ Rewrite ManifestTab / HaltRequestsTab / AuditTab / ConductorLiveRadarView UI on shared components (they now run on the new data).
- ✅ Every boarding API refuses methods whose lock is off (`isBoardingMethodOn` in face, self-service QR, RFID, gate routes; the staff-scanned pass stays as the backup).

## Phase 4 — Admin portals ⬜
- Transport admin / manager / admin on shared components; merge duplicates (salary ×2, maintenance ×2, users ×2, campuses ×2, trips ×2).
- Chat: MongoDB → Postgres + Supabase Realtime. Live location: Redis only.
- ✅ Teacher gate pass finished as "Leave early": student form with earlier buses + reason, teacher approval books the bus and releases the usual seat (rpc `review_early_departure`, migration `20261119_leave_early.sql`, **apply in SQL Editor after 20261117 and 20261118**), scan checks the booking on that run. Closed: student GET read any student's requests; teachers could approve or list other classes' requests.

## Phase 5 — Remove legacy ⬜
- Delete `src/lib/store/*`, `/api/db` proxy, `/api/sync/state`, MongoDB, Leaflet.
- ✅ Deleted `src/lib/store/*`, the `/api/db` proxy (`rest/v1/[table]`, `batch`, `db-proxy-policy.ts`), `/api/sync/state` and the browser `supabase` client. Replaced by `src/lib/client-store` (in-memory, no localStorage/cross-tab/realtime) fed by one route, `GET /api/client-state` (MANAGE: admin data set; others: master data + own row, no trips/trip codes). MongoDB and Leaflet removal still open.
- Playwright screenshot checks at 360/375/390 px (no horizontal scroll) for student, conductor, driver routes.

## Phase 4 progress
- ✅ Manager live fleet (`/transport-manager/live`) rebuilt on `GET /api/transport-manager/fleet-live` (`lib/manager/fleet-live.ts`): every run today with bus, route, shift, crew, rider counts and GPS, refreshed every 10 s; tap a bus or run → `CrewLiveMap`. No store download; `ConductorLiveRadarView` (1,100 lines) deleted.
- ✅ Managers see and edit teachers' bus settings (`/transport-manager/teachers`, `/api/transport-manager/teacher-rides`; changes audit-logged).
- ✅ Dispatch board (`/transport-manager/trips` and `/drivers`, `DispatchBoard`): every run of a day by shift with bus/driver/conductor pickers, add run, cancel run; runs needing a bus or crew are flagged. Saves via Postgres functions `manager_update_run`, `manager_add_run`, `manager_cancel_run` (migration `20261115_manager_dispatch.sql`, **apply in SQL Editor**) with time-overlap checks for bus and crew; a bus change clears seats of riders not yet on board so the chart re-seats them. Replaced `TransportManagerCrewView` (1,300 lines) and `ManagerTodayTripsView` (850 lines, which created trips with an arbitrary first driver/conductor and deleted trips that had riders). Deleted `/api/staff/assign-crew` (could rewrite a bus's crew on every past trip) and `/api/dispatch/duty-blocks`.
- ✅ No browser writes to the database any more. Admin store writes now call typed server routes: buses `/api/transport-admin/buses`, routes + stops `/api/transport-admin/routes` (one transaction, RPCs `admin_save_route` / `admin_delete_route`, migration `20261116_admin_routes.sql`, **apply in SQL Editor**), special-shift allocations `/api/transport-admin/special-allocations`, stops `/api/stops`, campuses `/api/campus`, trips via the dispatch functions (create = add run, delete = cancel run). Deleting a bus or route that has past trips retires it instead (history kept); one with upcoming runs is refused.
- ✅ `/api/db` proxy is read-only (POST/PATCH/DELETE → 405). Removed the browser-side attendance writers (`recordAttendance`, `unlockAttendance`, `recordUserAttendance`, `recordStaffAttendance`, `assignWaitlistSeat`, `assignTripCrew`, `addVehicleIssue`, `updateUserRole`, `lockTripManifest`) and the conductor scanner's "record locally" fallback that bypassed the server checks.
- ✅ Back after sign-in no longer returns to `/login`: sign-in and sign-out use `location.replace` (`lib/client/auth-navigation.ts`), the login page re-checks the session on bfcache restore, and middleware sends `no-store` on `/login` and protected pages.
- ✅ DB types regenerated from production (teacher tables, dispatch and route RPCs). Removed the `(db as any)` casts in teacher rides, seating, dispatch and admin fleet code. The generator marks SQL arguments required, so `dispatch.ts` allows NULL through one `NullableArgs` type (no bus yet).
- ✅ Google sign-in opens in a popup (`startGoogleSignIn`, `/auth/google-done`), so Back after Google sign-in no longer shows Google's account chooser. Installed app and blocked popups still use the full redirect.
- ✅ Seat notifications: chart ready, confirm ride home, seat released / run cancelled (triggers in migration `20261117_seat_notifications.sql`, **apply in SQL Editor**), in-app inbox bell for every role. Older writers' wrong `user_id` (student id) now fixed on insert. Open: push to a closed app (VAPID).
- ✅ Riders on a cancelled run move to another run on the same route/shift/day (migration `20261118_rehome_cancelled_runs.sql`, **apply in SQL Editor after 20261117**); cancel dialog points managers to "change bus" for breakdowns. Open: same for teachers.
- ✅ Face ID end-to-end audit (platform + face-service + face-gate-agent) and fixes: per-trip reservation and attendance at the gate, write errors retried, no fake GPS, crew trip sent, heartbeat follows validation_locks, retry sweep, retryable config errors, enrollment spoof/turn-side/request-id fixes, atomic enrollment (migration `20261120_face_enroll_atomic.sql`, **apply in SQL Editor**), safer withdrawal. Agent: install creates the queue key (was a startup blocker), 4.2x crops, GPS snapshot, queue age limit, clock-skew pause. face-service: `quality.yaw_signed`, inference in a thread pool.
- ✅ Face ID required to activate a pass while camera boarding is on (page + server check). Timetable saves for today add the missing trips (fixes "no bus assigned" after a teacher switches a day on).
- ✅ Same-day shift changes: time/cutoff/direction/off guarded against today's runs, riders told of new times, bus overlaps flagged, activation adds runs, shifts with history retired not deleted; timetable switched off/changed today releases stale seats (migration `20261121_timetable_release.sql`, **apply in SQL Editor**).
- ✅ Teacher timetable: a day switched on can't be saved without a shift (was silently saved as off).
- ✅ Two fleet pages: Bus routes and Bus crew (standing assignments, migration `20261122_fleet_assignments.sql`, **apply in SQL Editor**); dispatch board is shift-first with cross-run warnings; rollover uses standing crew. Fixes driver portal showing the old bus.
- ✅ Face ID: full-head framing and ID-style pass photo; extra looks (glasses on/off) and learned door-camera templates (migration `20261123_face_templates_variety.sql`, **apply in SQL Editor**). Open: newer recognition model (needs re-enrollment).
- ✅ Face ID model → AuraFace v1 512-d (migration `20261124_face_model_auraface.sql`, **apply before deploying face-service**); 6-angle enrollment scan; Sheet portal fixes the notification panel opening inside the header.
- ✅ One incident per unknown person: repeat door crossings become sightings with photos, no duplicate alerts (migration `20261125_intruder_sightings.sql`, **apply after 20261124**).
## Security + maps batch (after the Gemini MDVR changes)
- ✅ `/api/gate/cabin`: shared `TELEMATICS_DEVICE_KEY` + `busId` path removed (one key could post faces as any bus); signed device or crew session only. Anti-spoof (PAD) back on for MDVR snapshots.
- ✅ `/api/telematics/live` POST: signature verified in the handler (fake `x-cf-*` headers used to pass the middleware); a signed device reports only its own bus; crew only the bus they crew today; managers any. Location storage moved to `lib/telematics/location.ts`.
- ✅ Chat: identity from the session only, membership checked on every read/write/vote/reaction (`lib/chat/access.ts`), settings field whitelist, newest-60 messages bug, `/chat` behind login, fake members and hard-coded names removed.
- ✅ Crew page shows each staff record's login email and "No login linked" (duplicate names).
- ✅ Leaflet removed: onboarding pin map and commuter/crew radar rewritten on the Google Maps JavaScript API (`lib/maps/google-layers.ts`); CampusFleetMap no longer falls back to Leaflet; GoogleTransitMap now draws the whole fleet (`fleetBuses`, `onBusClick`). No direct Google tile URLs any more.
- ✅ Lagaam CMSV6 on Vercel (code): client, recorder discovery + link panel (plate "Bus4" → suggests Bus 4), GPS/alarm poll every minute (pg_cron + pg_net), manager-only HTTPS live video (`:16604/hls`) and snapshots, both audit-logged.
- ✅ Camera channels come from the recorder: names from Lagaam (`cc`/`cn`), signal and recording state from `getLoadDeviceInfo` (`VideoLost`/`Record` bits) every 5 min; reports older than 15 min or from an offline recorder show "Unknown"; managers get one notification when a camera loses signal. Gemini's hand-set channel statuses removed.
- ✅ Go-live: CMSV6_* set in Vercel, Vault secrets, `20261201` applied, Bus 4 (id 53) linked to recorder 118202502855. Fixed on the way: old `next.config.mjs` redirect hid `/transport-manager/buses`; Vault `cron_secret` mismatch (401); clearer Lagaam network errors.
- ⬜ Confirm first real poll: GPS row in `mdvr_device_config`, `channel_health` filled, `net._http_response` 200. Then change the shared Lagaam password and move to a view-only account.
- ✅ Recorder alarms readable and quieter: Lagaam type codes → plain names (`lib/mdvr/alarm-types.ts`, stored in `mdvr_alarms.description`); ACC on/off, parking, online/offline, events and "ended" alarms stored only; other alarms at most once per bus per type per hour ("Overspeed on Bus 4 at 07:45 (IST), near Gate 2 · 3 times in the last hour"); SOS, collision/rollover, smoke, power cut and tampering sent at once and stay on screen. Open: check the type codes Bus 4 really sends and move any noisy one to informational.

## Scope + audit batch (Dec 2026)
- ✅ `/api/boarding/roaming` GET has the same scope as POST (crew only their bus today, managers any, students their own); check-in by student uses today's (IST) booking on that trip only.
- ✅ Commuter notifications (roll call, seat hold, boarding scan, standby promotion, seat partner, shift time change, gate rider messages, leave-early reviewers) go only to student / teacher accounts (`lib/notifications/recipients.ts`).
- ✅ Transport admin → Students hides staff accounts (`suspended_reason = 'NOT_A_STUDENT'`).
- ✅ Every TS audit write goes through `writeAudit` with the real actor (system jobs `SYSTEM_ACTOR`).
- ✅ (gone: approvals no longer send notifications) payments/approvals notifications still insert `students.id` as `user_id` (the `trg_notifications_owner_fix` trigger maps it) and have no role filter.

## Live video + stability fix (Dec 2026)
- [x] Live video blocked by our own CSP (no `media-src`, Lagaam :16604 missing from `connect-src`): fixed in next.config.mjs.
- [x] Lagaam H5 player (same as the Lagaam portal) in an iframe as the default player; hls.js kept as "Built-in (HLS)" with start-up retries.
- [x] Live link checks the recorder is online first (clear "offline" message); "Check now" refreshes status + camera health.
- [x] "Unknown" camera state renamed "Not checked" / "Offline".
- [x] MongoDB connects lazily with a handled rejection (fixes exit 128 on live-url and other routes).
- [x] Admin data cache trimmed (trips: 14 days + future, listed columns) to stop Upstash request timeouts.
- [x] cacheSet skips values over 900 KB and no longer copies cached data into logs.
- [x] Dropdowns: `SelectMenu` (APG select-only combobox) + `useAnchoredPopover` (top layer, flips above, clears the bottom nav); fixes the clipped "Change role" list on /admin/users.
- [x] Built-in player: hls.js on Android (native Chrome HLS fails), server playlist probe explains failures; snapshot 40 s + frame from the playing built-in video.
- [x] One player: Lagaam player removed; CampusFleet player repaired for the recorder's H.265 stream (tested on Bus 4: plays, survives a 20 s network cut, picture capture).
- [x] Recorded video playback in CampusFleet (mpegts.js, FLV H.265 + sound, jump by new PLAYBEG link, retry when the recorder holds a request).
- [x] Live camera: one step (tap = play), 30 s warm-up of all cameras on open.
- [x] Call-style alerts for SOS and roll call: ring 3 times 30 s apart until answered, call-like vibration, full-screen ringing screen in the open app; crew SOS now notifies managers.
- [x] Seat map per bus (real seats; Bus 4 = 31) in the Add/Edit bus form; seating, conductor map and boarding use it (migration 20261212 to apply).
- [x] Camera seat check: mark seats per camera, check every 2 min during trips, warning for taken seats without attendance, camera-moved alert, automatic empty-bus references (migration 20261213 to apply). Rows 4+ on Bus 4 CH1 are "too far".
- [ ] Per-seat trained model (only if the seat check is not good enough in real trips).
- [x] Bus Data Sources (transport admin): per-bus device map + live position source (migration 20261211 to apply).
- [x] Head count and bus face scan take their picture from the live stream (`frame.ts` + face-service video parts); capturePicture removed. Player: no media controls (LIVE label + full screen), small buffers, stops downloading while hidden.
- [x] Admin cameras sheet: "Watch live" preview per camera (2 min, one at a time) next to Test camera; offline state + Check now.
- [x] Offline recorder: Check now instead of Start, snapshot disabled, "last online" time; Lagaam error 32 named.

## Remaining phases (in order)

### Phase A2: older video (recorder disk)
How it works: the recorder keeps video on its own SD card / disk until it fills up and overwrites the oldest. Lagaam can search it (`getVideoFileInfo`, LOC=1), stream it (`PlaybackUrl`, Lagaam's player format, not a normal MP4) or copy a piece to the Lagaam server (`addDownloadTask`). The bus must be online for all three.
- ✅ Step 1: Recordings tab: pick a day → which hours each camera recorded, alarm files marked (`/api/.../recordings`, audit-logged, no file paths sent to the browser).
- ⬜ Step 2: play a recording in CampusFleet. Test on Bus 4 first which one works: (a) Lagaam's H5 player over HTTPS port 16604 with a server-minted session, or (b) "Save clip": server downloads the segment (`DownUrl`), converts to MP4 (ffmpeg, background job), stores in private Blob, signed short link to managers. (b) also keeps evidence after the SD card overwrites. Remove Gemini's `mdvr_video_clips` queue or reuse it for (b).
- ⬜ Retention: saved clips kept 30 days unless attached to an incident.

### Phase B: camera attendance + head count pilot (Bus 4, CH1 cabin)
- ✅ B1 per-camera functions set by transport admins (Buses → camera button): face attendance / head count / both / off, picture interval, crew in view, tolerance; "Test camera" shows one snapshot, faces found and largest face size. Apply `20261207_camera_functions.sql`.
- ✅ B2 (code) face-service `/v1/analyze` with YOLOX-s people detector (Apache-2.0, OpenCV Zoo; face-service `a2e3d58`, deployed); head-count runner in the poller with alert to managers + conductor; student "Scan my face on the bus" (1:1 match, location check, seat shown). Apply `20261207` and `20261208`; calibrate on Bus 4 with Test camera.
- ⬜ (old) B2 runner in the minute poller (active only with a trip in progress + recorder online), people detector (Apache/MIT) in the face service, head-count alert to manager + conductor, face matching against booked students.
- ⬜ Attendance spot sticker; CH1 main-stream snapshots while stopped with door open → face service (PAD on) → mark boarded.
- ⬜ Head count with an Apache/MIT person detector (no YOLOv8/11, AGPL); 3 snapshots in a row while moving; tolerance ≥2; mismatch with boarded count → notify manager once per trip.
- ⬜ Trip end: empty-bus check snapshot → alert if a person is still detected.

### Phase C: public pages
- ⬜ Public home page `/` explaining every portal (signed-in users still go to their portal).
- ⬜ Student route coverage map: cached `GET /api/public/coverage` (routes and stops only; no trips, buses' live positions or personal data).

### Phase D: leftovers
- ⬜ Halt-requests tab restyle; driver "leave site?" warning while on duty.
- ⬜ Admin merges (users, maintenance, campuses, fees); salary rebuild (no fake "PAID"); classes screen; teacher re-homing.
- ⬜ Chat → Postgres; push notifications.
- ✅ Owner rotated the Supabase DB password.
- ✅ Bus routes board: drag and drop (or tap) buses into route slots sized by demand, side panel of unassigned buses, draft + publish in one transaction (migration 20261214, apply in SQL Editor), riders of changed routes told (`BUS_ASSIGNMENT`).
- ✅ Bus replacement on the board: drop a bus (same or more seats) onto a bus; permanent, and the bus takes the replaced bus's runs that have not left yet; booked riders and crew of those runs told, My commute updated.
- ✅ Bus routes board moved to the transport admin desk (`/transport-admin/bus-routes`, hub card), with a coach-mark tour and guide tasks.
- ✅ Corridor map Students switch: "This route" / "All routes" (walk distance to any stop of the campus's active routes).
- ✅ Corridor map Students layer shows only students with a real home pin (was: invents a home location, department and semester for students without a home pin; decide whether to hide them instead.

### Phase R: frontend redesign (design.md v2)
Audit before starting (Dec 2026, 219 .tsx files, ~50k lines; only 45 use the UI kit):
708 raw `<button>`, 189 raw `<input>`, 940 arbitrary `text-[Npx]` sizes (578 of them 8–10 px, below the 12 px floor),
120 `alert()`/`confirm()` calls, 0 `focus-visible` styles, 143 `outline-none` (focus removed), 49 `aria-label`s,
110 infinite pulse/bounce animations, 131 backdrop blurs, 142 heavy shadows, 714 `font-black`, 3 grey palettes mixed
(gray 5961, slate 1490, zinc 792 uses). Largest screens: StaffSalaryManagementView 3069 lines, ChatPortalView 1812, TransportAdminTripsView 1804.
Standard: WCAG 2.2 AA, 44 px touch targets (Apple HIG 44 pt / Material 48 dp), Nielsen + Shneiderman, DTCG-style tokens. Each step ends with: 360 px check, dark mode, keyboard pass, contrast, tsc + tests + build.
- ✅ R0 foundations: `design.md` v2; semantic tokens (`subtle`, `success`, `warning`, `danger`, `info` + `*-soft`, `input` for control borders), every pair checked ≥ 4.5:1 text / ≥ 3:1 control borders in light and dark; global `:focus-visible` ring, scroll padding for sticky bars, `prefers-reduced-motion`. Kit v2: Button (44 px default, `aria-busy`), IconButton (label required), Field (label/hint/error wired with ids, 16 px inputs on phones), Badge 12 px, Stat, Segmented (WAI-ARIA tabs keys), Sheet (focus moves in, Tab trapped, focus returns, `alertdialog`), Alert, Skeleton, PageHeader, `FeedbackProvider` + `useToast` / `useConfirm` (mounted in the root layout).
- ✅ R0b brand: violet chosen over indigo, teal, orange and blue (ranking in design.md). `brand-50…950` scale from CSS variables; codemod moved 2231 hand-written blue/indigo classes in 111 files to `brand-*`, and 819 `text-[8–11px]` to `text-xs` (seat maps, map overlays and scanners left for manual review). App icon and manifest theme colour updated.
- ✅ R1 app shell: `UnifiedAppHeader` (950 lines) and `MobileBottomNav` rebuilt on the kit; one help entry in the same place on every portal; skip link; one `h1` per page via `PageHeader`; 4 bottom tabs max per role.
- ✅ R2 student portal (10 pages): home (mock approved first), pass, booking, payments, profile, onboarding. Replace alerts/confirms; empty and error states; skeletons.
- ✅ R3 driver + conductor: 56 px targets, one main action per screen, high contrast, scanner and manifest thumb-reach.
- ✅ R4 transport manager (13 pages): bus monitor, live radar, security, crew.
- ✅ R5 transport admin (22 pages, ~20k lines): split the 1000+ line views into list + detail + form; tables → cards under 640 px.
- ✅ R6 admin, teacher, chat, settings, auth, maps (OTP `autocomplete="one-time-code"`, paste allowed).
- Result (re-audit): files on the kit 45 → 177; raw `<button>` 708 → 139; `text-[8–11px]`: 819 converted by the codemod, 61 left (seat labels and map pins); `alert`/`confirm` 120 → 0; `focus-visible` 0 → 439; `aria-label` 49 → 98; infinite animations 110 → 9; blur 131 → 38; heavy shadows 142 → 20; `font-black` 714 → 18; raw grey palettes outside maps/kit → 0. Fake values removed from screens (default fees, "PAID", "Verified" ticks, "100% Live", sample chat photos, invented trip endpoints).
- ⬜ R6b check in a browser: every portal at 360 px and desktop, light and dark, keyboard only. Not done yet: the rewrite was verified by tsc, 442 tests and the build only.
- Logic bugs fixed during the redesign: Remove-stop button crashed (`RouteBuilderModal` called a missing function); "Add a second look" replaced the student's Face ID (`LiveFaceCapture` stale `append`); bus edit sheet stayed open after save; fake phone "+91 98765 43210" saved on the next new user; MDVR form saved a made-up server address; `StaffPayoutCredentialsCard` hooks order.
- ✅ R8a fixed (Dec 2026): Suspend/Restore student and "Add user" now save to the database (new routes, audit-logged, role escalation blocked); emergency override and chat "Photo or file" removed (they only changed the screen); bulk bonus counts only real successes and keeps failed staff selected; departure alert says "on board" only when the server agrees; seat/shift/partner saves show network errors; trips with a missing bus/route/shift show "not set"; salary forms no longer pre-fill ₹20,000, "State Bank of India" or bonus amounts/reasons (bonus needs an amount and reason; bank name required); payout `processed_by` from the session; scanner no longer sends the fake "Conductor Terminal" name (server already used the session).
- ⬜ Real features still to build: corridor emergency override (reroute + notify), chat file uploads (private Blob + scan), campus locations add/edit form, "Add merge stop" dialog.
- ✅ R8 logic bugs found by the redesign (Dec 2026 sweep):
  - Saves that only changed the screen: Suspend/Restore and Add user already saved; corridor emergency override removed; chat attach menu is polls only (label fixed).
  - Silent failures: bulk bonus, departure alert, DispatchBoard save already checked; DispatchBoard load and Face ID metrics now show errors (no endless spinner); "Alert driver" is a real notification + push to the bus's driver today (`POST /api/transport-manager/incidents/:id/alert-driver`) and says when no driver is assigned.
  - Wrong data: corridor detail no longer falls back to the first corridor; trips list endpoints come from the route's campuses (no "GEHU Campus" / "City Corridor" / "Bhimtal → Dehradun"); new-run form no longer pre-picks route, bus, shift or crew; payslip of a past payout shows that payout's amounts; role pay total labelled per pay cycle; "1st/2nd/3rd Year"; teacher attendance filters on `timestamp`.
  - Fake values removed: salary ₹20,000 / "State Bank of India" / IFSC / invented account / "verified" (payouts are skipped when a person's own details are missing), payslip university name, zone fee ₹12,000 / ZONE_A / 3 instalments, class course defaults, "Commuter" names, `BK-` codes, seat map 40 / 2 teacher seats, gate console 50 / "Current Stop", merge-stop names, map stops at 29.28/79.50, the built-in GEHU Bhimtal campus, three arbitrary stops in a new corridor.
  - Missing UI: "Add merge stop" dialog (POST now checks the session, the route's campus and that the stop is on the route); create-corridor Cancel goes back to the list; header SOS button and the student's "Call crew" button now render.
  - Other: "Merge all" asks first; security siren plays once per new critical incident and mute is remembered; `/admin/users` no longer writes accounts on page view; `CommuteHome.refreshLive` deps; self-scanner keeps scanning (ref instead of stale state); maintenance status is admin-portal only (no transport admin 403 path left).
  - Left: campus locations Add/Edit form in Routes → Locations is dead code (no button opens it; campuses are edited in the admin portal); the campus form stays there until Phase 5 cleanup.
- ⬜ R7 guard rails: `eslint-plugin-jsx-a11y` recommended rules as errors; lint rule or test that fails on `alert(`/`confirm(`/`text-[8-10px]`; axe checks on key pages in CI (Playwright); remove unused v1 tokens (`navy`, `transit`, slate/gray aliases) once nothing uses them.

### Phase G: guides and practice mode
- ✅ Help page per portal (7 roles), one-time welcome, account-menu entry, practice scenarios on demo data (student 6, teacher 4, driver 4, conductor 4, manager 5, transport admin 6, admin 3), feedback to audit log, consistency test.
- ✅ Sign-in: resend + expiry countdown, auto-verify, no overlay, no default stop, profile save checked and validated.
- ✅ Applied migration `20261206_user_guides.sql` (until then the welcome is remembered per browser only).
- ⬜ Found while writing guides (not fixed): `/api/admin/update-role` lets transport admins/managers grant Administrator and change their own role; transport admins get 403 changing repair status on `/admin/maintenance`; add-bus failures are silent; security "Alert driver" always says sent; student SOS has no button; new OTP students may have no `students` row, so the chosen stop may not save; login campus filter shows stops without `campusId` for every campus; teacher welcome may show for admins opening teacher pages.

### Phase O: owner, transport engineer, developer roles and campus separation (Dec 2026)
Decisions: engineer works on assigned campuses; the admin assigns engineers, transport admins and managers to the admin's own campuses; the owner assigns campuses to admins. Buses, shifts and transit settings belong to one campus (moving a bus is an owner action). Developer sees full errors with the request (secrets removed), 30 days, push alerts. Students on campus-to-campus special shifts need the owner's approval.
- ✅ O1 Roles foundation (`roles.ts`, update-role and invite checks, `/engineer` and `/developer` shells, migration 20261215).
- ✅ O2 `user_campuses` + `getCampusScope` / `assertCampusAccess`, rpc `set_user_campuses` (owner → admins any campus; admin → engineer / transport admin / manager, own campuses only).
- ✅ O3 / O3b Team and campuses page (`/admin/team`): owner → administrators, admin → own campuses to engineers / transport staff. The owner works from `/admin` (campuses page already there).
- ✅ O4 `campus_id` on buses, shifts, transit settings; rpc `move_bus_to_campus`.
- ✅ O5 Campus scope on all staff data (admin data set, fleet plan, live fleet, bus monitor, demand, students, fees, dispatch, merges) + a test that staff routes use the scope.
- ✅ O6 Owner approval for campus-to-campus special shifts.
- ✅ O7–O10 Error inbox (console.error capture via instrumentation + middleware request headers instead of a per-route wrapper; browser capture; developer portal; alerts; 30-day cleanup). Request bodies the handler read are kept (redacted). Replaces Phase E below.
- ✅ O11 Engineer portal (transit settings, RFID, ESP32 + door cameras, data sources, cameras + seat marking, recorder setup). Admins keep editing only while their campuses have no engineer. Transit settings per campus: done (engineers edit only their campuses; boarding checks follow the campus).
- ✅ O12 Guides for the engineer and developer portals and the new admin / owner tasks. ✅ Coach-mark tours: Team and campuses, Approvals, error inbox, engineer hub.

### One role, one portal (Dec 2026, owner decision)
Each role opens only its own portal and the APIs that portal calls; no role passes another's checks. Owner answers: owner gets its own portal; owner gives Owner / Administrator / Developer, administrators the rest; only the owner adds or deletes campuses, administrators edit their campuses' details and fee zones; the transport admin gets its own Live fleet; a campus without a transport admin (or administrator) shows a warning.
- ✅ P1 Rule in `roles.ts` (`PORTAL_OF_ROLE`, `canOpenPath`, strict `roleSatisfies`, new grants, `roleChoices`), middleware page guard, `ROLE_RULES` per portal (`tools/portal-api-map.mjs`), handlers' own role lists (admin and owner removed from transport / crew / engineering checks), test `portal-access.test.ts`.
- ✅ P2 `/owner` portal (hub, campuses, administrators + buses, accounts, approvals, audit, settings, help + owner guide); `/admin` without owner cards or transport links; header apps menu and settings link per portal.
- ✅ P3 Campus edits: owner adds / deletes; admins edit own campuses; no primary campus any more (owner decision); no bus moves between campuses by the owner; fee zones checked against the admin's campuses (and zone ids pass `isSafeId`).
- ✅ P4 Transport admin Live fleet; manager portal without transport admin links; crew pages for crew only.
- ✅ P5 Team page gaps warning (no administrator / no transport admin).
### Boarding without the driver + Bus pass colour check (Dec 2026)
- ✅ B1 Runs start / end from the Lagaam recorder (engine on) — migration `20261221_auto_runs.sql`. **Owner action:** apply it.
- ✅ B2 Face scan works whenever the bus is on during the student's shift; marks the booking's run and starts it.
- ✅ B3 Scan screen: focus ring, steps, countdown, retry always possible.
- ✅ B4 "Bus pass": live time, colour changing every second, same for everyone; conductor Scan / Start camera buttons match.
### Fares: per-trip price + prepaid wallet (Dec 2026)
Owner answers: wallet + pay a single trip; road distance along the route; hold at booking, charge on boarding; student picks pass or per trip when both are on; a no-show pays; wallet refunds go back to the original payment after admin approval. Details in `docs/CODEMAP.md` §5 "Per-trip fares".
- ✅ F1 Migration `20261220_fares_wallet.sql` (applied) (tables, triggers, rpcs) + fare formula + stop distances on route save. **Owner action:** apply it in the Supabase SQL Editor (`zdjooiztjzmbiwaknfir`).
- ✅ F2 Fares and plans on Transport Admin → Billing (rates per campus, pass / per trip switches, fare preview per stop, recalculate distances).
- ✅ F3 Wallet (`/portal/wallet`): wallet balance, money kept for rides, unpaid rides, history, Razorpay top-up (`notes.purpose = WALLET_TOPUP`). Payment links only: the Razorpay webhook was removed; payments are confirmed on return (`verify-link`), by a quiet check when Plan / Wallet / Commute opens, and by pg_cron every 10 min.
- ✅ F4 Onboarding collects details only; the student picks pass or per trip on `/portal/plan` (only what the campus offers); per-trip students get portal access.
- ✅ F5 Per-trip students are auto-assigned (owner decision: no "Book" button). Wallet covers the fare → kept aside; otherwise payment pending: shift and time only, "Pay ₹X for this ride" or "Add money"; unpaid at the cutoff → released, nothing charged (owner decision). Migration `20261222_per_trip_auto_assign.sql`. **Owner action:** apply it after 20261220 and 20261221; remove any webhook URL in the Razorpay Dashboard.
- ✅ F6 Superseded by F5: per-trip riders are auto-assigned from the timetable like everyone else, so there is no separate "book my timetable rides" switch. `auto_book_paid_rides` / `students.auto_book_rides` stay in the database unused.
- ✅ F7 Refund requests: student "Get money back" on the wallet (amount kept aside); transport admin queue on Fees and payments → Wallet and refunds (approve = Razorpay refunds newest payment first; reject with a reason = money back to the wallet); notifications.
- ✅ F8 Wallet report with CSV (date range, students on own campuses), student and transport admin guides, wallet tour.
### Phase E: error inbox (every error any user hits, stored for review)
Today: `error.tsx` / `global-error.tsx` / `MapBoundary` post to `/api/client-errors`, which only writes to Vercel logs (kept a short time, not searchable by issue). Next.js is 14.2, which has no `onRequestError` hook (that arrived in 15), so server errors need a small wrapper.
Design (follows how Sentry-style tools work, kept in our own Postgres):
- ⬜ Table `app_errors` (one row per distinct problem): `fingerprint` (hash of source + error type + message with numbers/ids removed + top stack frame) UNIQUE, `level` (error / warning), `source` (browser, server route, cron, device, Lagaam), `message`, `sample_stack`, `path`, `release` (`VERCEL_GIT_COMMIT_SHA`), `first_seen`, `last_seen`, `count`, `users_affected`, `status` (new / seen / fixed / ignored), `fixed_in_release`. If a "fixed" error comes back in a newer release it reopens (regression).
- ⬜ Table `app_error_events` (latest 20 occurrences per problem): time, user id + role, browser/OS, route, request id. Old events deleted after 30 days, problems after 180 days (pg_cron).
- ⬜ One Postgres function `log_app_error` (upsert + count + event insert in one call, `.rpc()`).
- ⬜ Capture points: browser `window.onerror` + `unhandledrejection`, error boundaries, failed API calls with 5xx; server `withErrorCapture(handler)` for route handlers; cron and poller errors (`pollMdvr` `errors[]`); device ingest rejections as warnings.
- ⬜ Safety: never store request bodies, passwords, tokens, cookies, `jsession`, emails or phone numbers (scrubbed before saving); size caps; rate limit per user/IP in Redis so a crash loop can't fill the table; `waitUntil` so logging never slows a response; logging failures are swallowed.
- ⬜ Admin page `/admin/errors`: list by count / last seen, filter by status, source, portal; detail with stack and recent events; mark fixed / ignore. Daily notification to admins for new problems.
- ⬜ Browser stack traces are minified in production: upload source maps privately at build (not served publicly) so stacks can be decoded. Optional later: Sentry free tier if we want source-mapped stacks and replays without building it.
