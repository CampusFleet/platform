# CampusFleet native apps: plan and parity checklist

Goal: every feature of the web platform works in the phone app and the desktop app, so nobody has to open the
website. Repos: `CampusFleet/campusfleet-mobile` (Expo) and `CampusFleet/campusfleet-desktop`. The backend stays
here: the apps call the same `/api/*` routes with a Bearer token (`/api/mobile/auth/*`, `extractBearerToken` in
`src/lib/jwt.ts`). There are no server actions, so no backend rewrite is needed.

## How professional apps split mobile and desktop (research, Dec 2026)

- **Phone: a real native app, one codebase for iOS + Android** when the team is small. Shopify ran every app on
  React Native from 2020 with sub-500 ms screen loads and >99.9 % crash-free sessions
  ([Shopify, 2025](https://shopify.engineering/five-years-of-react-native-at-shopify)). In Sept 2026 it moved back to
  Swift + Kotlin, because coding agents now absorb the cost of building twice for a team of hundreds of mobile
  engineers ([Shopify](https://shopify.engineering/back-to-native),
  [InfoQ](https://www.infoq.com/news/2026/09/shopify-drops-react-native/)). Commentators note the trade-off still
  favours one React Native codebase for small teams
  ([dev.to](https://dev.to/lukeocodes/when-shopify-dropped-react-native-for-native-4mgm)). Expo is the setup the
  React Native team recommends.
- **Desktop: the web app in a desktop shell** is what Slack, Notion, Teams and (until its Rust rewrite announced Nov
  2026) Discord ship. The heavy admin screens already exist on the web; a second hand-written desktop UI only drifts.
  Tauri 2 installers are a few MB against Electron's bundled Chromium
  ([Better Stack](https://betterstack.com/community/guides/scaling-nodejs/tauri-vs-electron-vs-deno-vs-electrobun/)).
- **Shared foundations**: Shopify's main lesson was to extract shared libraries (identity, monitoring) that every app
  uses. Share pure TypeScript (types, zod schemas, formatting, permission checks), not UI
  ([dev.to](https://dev.to/corsicaa/when-to-share-code-between-nextjs-and-expo-and-when-not-to-4cia)).
- **Native where it matters**: camera, background GPS, push and call-style alerts, offline pass. Shopify calls
  "100 % React Native" an anti-goal.

## Decisions

| Area | Decision |
|---|---|
| Phone apps | One codebase (`campusfleet-mobile`, Expo SDK 58), two store apps: **CampusFleet** (`app.campusfleet.mobile`: student, teacher) and **CampusFleet Staff** (`app.campusfleet.staff`: every other role; adds background location). `APP_VARIANT` in `app.config.ts`. Reasons: least permissions (Play allows background location only when core to the app), smaller student app, no admin code on student phones; same split as Uber/Swiggy/Amazon Flex. |
| Data | TanStack Query (cache, retry, offline refetch), one typed API client, zod at the boundary. |
| Offline | Query cache persisted in `expo-sqlite/kv-store` per user (7 days); queued boarding scans replay on reconnect. |
| UI | design.md v2 tokens ported to RN; 44 px targets; bottom tabs per role; sheets for forms. |
| Desktop app | Tauri 2 shell (or keep Electron) loading the production web app: 100 % parity on day one. Native extras: tray, OS notifications, deep links (`campusfleet://`), auto-update, offline snapshot. |
| Shared code | `src/core/` in the app, copied from this repo by `scripts/sync-core.mjs` (no monorepo needed): roles, DB types; API response schemas and formatting added per phase. |
| Releases | EAS Build + EAS Update (over the air) per phase; desktop via GitHub Releases. |
| Security | Tokens in `expo-secure-store` / OS keychain; never `trip_id`/`trip_code` on student or teacher screens. |

## Phases

Mobile code map: `campusfleet-mobile/docs/CODEMAP.md`.

0. **Foundation** (done): `src/` layout; one portal per role at the web's URL prefix
   with native tabs (`expo-router/native-tabs`) and `Stack.Protected` session guards; `appHref` maps push/web links
   into the user's portal; typed API client (`ApiError`, zod); TanStack Query cache persisted per user in SQLite;
   shared core synced from this repo (`scripts/sync-core.mjs`: `roles.ts`, `database.types.ts`); Jest router tests.
1–5. **All roles** (done, merged in `rebuild/integration`): every portal rebuilt; Gemini screens deleted.
   Desktop: Electron shell around the real website (`campusfleet-desktop` branch `rebuild/web-shell`): Google sign-in via the system browser, sandboxed preload, origin-locked navigation, tray, menu, notifications, offline page, deep links, auto-update.
1. **Student + teacher**: everything a rider does.
2. **Conductor + driver**: crew tools, scanner, GPS broadcast.
3. **Transport manager**.
4. **Transport admin, admin, super admin**: daily operations first, then setup editors adapted for the phone.
5. **Engineer + developer**, then the desktop shell.

## Parity checklist

Status after the rebuild (Dec 2026, mobile branch `rebuild/integration`): **Done** = every web feature works in the app; **Partial** = what is missing and why; **Web only** = not needed in the app. Per-screen details: `campusfleet-mobile/docs/phases/`.

### Shared / public
| Web page | App screen | Status |
|---|---|---|
| /login, /auth/google-done | login, auth/callback | Done |
| /chat | (tabs)/chat | Done |
| /download, /account-deleted, /privacy/biometrics | settings → about / privacy | Web only: download is for the website; others open on the website from Account |
| /verify/student | verify (deep link) | Web only (public verification page) |
| Short headings + info tips (all portals) | ⓘ sheet on shared and kit headers / toggles | Done (Dec 2026): explanations behind an ⓘ (web `InfoTip` popover; app `InfoTip` sheet, none inside modal sheets), 1–2 sentences + "Learn more" to the role's How it works. Guards: web `src/test/short-descriptions.test.ts`, app `__tests__/short-descriptions.test.ts` (literal description / subtitle ≤ 90 chars). Web `PublicHeader` on /download, /login, /terms (Sign in, or Open my portal when signed in) |
| /inter-campus/rsvp | InterCampusRsvpCard + rsvp deep link | Partial: RSVP works from in-app cards; the emailed link opens the website |

### Student (`/portal`)
| Web page | App screen | Status |
|---|---|---|
| /portal | (tabs)/index | Done |
| /portal/onboarding | onboarding | Partial: Face ID steps are a guided shutter; the server judges each frame (no on-device face model) |
| /portal/plan | plan | Done (Jan 2027: "Fare each way: ₹40 (Zone B)" from the zone fare; "Pay per trip · Not available" when the campus allows it but the zone has no fare, `campusPerTripEnabled`) |
| /portal/payments | payments | Partial: no route-name row (no API returns it) |
| /portal/wallet | wallet | Done |
| /portal/qr, /qr/show, /qr/scan | (tabs)/pass, pass-scan | Done |
| /portal/radar | (tabs)/radar | Done |
| /portal/tracker | tracker | Done |
| /portal/leave-early | leave-early | Done |
| /portal/settings | (tabs)/profile | Done |
| /portal/help | help | Done |

### Teacher
| Web page | App screen | Status |
|---|---|---|
| /teacher | teacher home | Done |
| /teacher/commute | teacher-commute | Done |
| /teacher/schedule | teacher-schedule | Done |
| /teacher/gate-passes | teacher-gate-passes | Done |
| /teacher/attendance | teacher-attendance | Partial: no stop, seat or photo (API does not return them) |
| /teacher/settings, /teacher/help | profile, help | Partial: settings cannot show the saved phone (`/api/auth/session` omits it); help done |

### Conductor
| Web page | App screen | Status |
|---|---|---|
| /conductor | crew home | Done |
| /conductor/scanner | crew-scanner | Done |
| /conductor/seat-map | crew-seats | Done |
| /conductor/late-requests | crew-halts | Done |
| /conductor/manifest | crew-manifest | Done |
| /conductor/audit | crew-audit | Done |
| /conductor/bus-qr | crew-bus-qr | Done |
| /conductor/settings, /conductor/help | profile, help | Done |

### Driver
| Web page | App screen | Status |
|---|---|---|
| /driver | driver home + background GPS | Partial: no cabin face camera (web detects faces in the browser); background GPS done |
| /driver/settings, /driver/help | profile, help | Done |

### Transport manager
| Web page | App screen | Status |
|---|---|---|
| /transport-manager | manager home | Rebuild (manager-fleet) |
| /transport-manager/live | live fleet map | Done |
| /transport-manager/buses, /buses/[busId] | buses, bus detail | Partial: live camera opens in the in-app browser; recordings play on the website (H.265 FLV). Fuel level / odometer line done |
| /transport-manager/trips | trips | Done |
| /transport-manager/combine-buses | combine buses | Done |
| /transport-manager/scan | scan | Done |
| /transport-manager/security | security | Done |
| /transport-manager/face-metrics | face metrics | Done |
| /transport-manager/settings, /help | profile, help | Done |
| (payments approvals) | manager-payments | Done |

### Transport admin
| Web page | App screen | Status |
|---|---|---|
| /transport-admin | admin home | Done |
| /transport-admin/live | live | Done |
| /transport-admin/shifts | shifts | Done |
| /transport-admin/trips | trips | Done |
| /transport-admin/buses, /buses/[busId]/seat-qrs | buses, seat QRs | Partial: camera video, Test camera and seat marking on the website; seat QRs on screen, no printing |
| /transport-admin/bus-routes | bus routes | Done |
| /transport-admin/routes, /routes/corridors/[id], /routes/corridors/create, /routes/locations | route studio (phone-adapted) | Partial: no demand layer, fare-zone overlay or auto stop order on the routes map; editors done |
| /transport-admin/crew | crew | Done |
| /transport-admin/teachers | teachers | Done |
| /transport-admin/classes | classes | Done |
| /transport-admin/academics/students, /academics/reservations | students, reservations | Partial: students list cannot hide NOT_A_STUDENT rows (API); reservations done |
| /transport-admin/billing | billing | Done (Jan 2027: Fares and plans = two switches + per-zone per-trip fare list, inline edit via `PATCH /api/zones/[id]`; no rate fields or distances; zone form has "Per-trip fare (₹)") |
| /transport-admin/salary | salary | Done |
| /transport-admin/demand | demand | Done |
| /transport-admin/maintenance | maintenance | Done |
| /transport-admin/fuel | fuel (Overview, Events, Prices) | Partial: bus fuel settings (fuel type, tank, expected km/L) are edited on the website; per-bus km/L trend bars are web only. Bill amount, receipt photo (camera), review and prices done; fuel-drop push opens the event |
| /transport-admin/esp32, /rfid | hardware | Done |
| /transport-admin/audit, /system/reports, /system/users | audit, reports, users | Done |
| /transport-admin/settings, /help | settings, help | Done |

### Admin
| Web page | App screen | Status |
|---|---|---|
| /admin | admin home | Done |
| /admin/users | admin-users | Done |
| /admin/zones | admin-zones | Done (Jan 2027: "Per-trip fare (₹)" field, "Not set" badge) |
| /admin/salary, /maintenance, /audit, /settings, /help | salary, maintenance, audit, settings, help | Partial: repairs use camera-only photos and suggest only registered buses; export is Share as CSV |

### Super admin
| Web page | App screen | Status |
|---|---|---|
| /super-admin | home | Done |
| /super-admin/campuses | super-admin-campuses | Done |
| /super-admin/trips | super-admin-trips | Done |
| /super-admin/accounts, /approvals, /routes, /audit, /settings, /help | accounts, approvals, routes, audit, settings, help | Partial: routes cannot move an existing stop or set per-stop wait |
| /super-admin/terms | terms | Done: version in force, schedule an update (effective date ≥ 7 days, emails every user), cancel, all versions. Every app shows the accept prompt (`components/TermsGate.tsx`). |
| /super-admin/fuel | (none) | Web only for now: read-only fuel report of every campus (transport admins manage fuel in the app) |

### Engineer
| Web page | App screen | Status |
|---|---|---|
| /engineer | engineer-hardware | Done |
| /engineer/cameras, /data-sources, /esp32, /rfid, /transit | cameras, data sources, ESP32, RFID, transit | Partial: live view in the browser, no Test camera; RFID card assignment needs a student-list API |
| /engineer/settings, /help | settings, help | Done |

### Developer
| Web page | App screen | Status |
|---|---|---|
| /developer | developer-errors | Done |
| /developer/settings, /help | settings, help | Done |

## Server follow-ups found during the rebuild

Security (found while reading the APIs; fix first):
- `GET /api/teacher/today-arrivals` trusts `teacherId`/`classId` from the URL and does not require a session: anyone with a class id can read student names, buses and boarding times. It also labels an unknown bus `Trip <id>` (a trip id shown to teachers).
- `GET`/`DELETE /api/telematics/rfid/latest-tap` and `GET /api/telematics/devices`: no session check and no campus scope; latest-tap returns a student's name and ID.
- `GET /api/staff/salary/admin` returns every campus's staff to any administrator.
- `/api/merges/points` (GET, DELETE) and `GET /api/dispatch` are only role-checked, not campus-scoped.

Data and API gaps (app shows a partial screen until fixed):
- `/api/auth/session` should return `phone`; `/api/users/update-profile` overwrites the phone when it is empty.
- Offline pass: the pass QR is accepted for about 2 minutes; a day-scoped offline token would make the cached pass scan offline.
- Payments: app-scheme return after Razorpay (now polls `/api/students/payments/sync`, 1 check per 30 s); student route name API.
- Today-arrivals should return stop, seat and photo. API error `code`s should reach the app (face scan retries, scanner results).
- `/api/crew/duty` should include the bus campus's validation locks and return `trip: null` for a trip that is not today's.
- Camera: H.264 HLS/MP4 playback for recordings; a server frame grab for "Test camera" and seat pictures.
- `GET /api/campus`, `GET /api/zones` are CDN-cached for an hour (`s-maxage=3600`), so edits show late.
- Admin bus list API for repairs; campus `city` is never saved; bus insurance/maintenance dates are dropped by `busInput`.
- `/api/client-state` should drop `NOT_A_STUDENT` students for manage roles and be paged (heavy on phones, cached offline for 7 days).
- RFID: `GET /api/telematics/rfid/students` (campus-scoped) for card assignment.
