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
| Maps / offline map | MapLibre on iOS and Android (OpenFreeMap light, Carto dark); no Google Maps SDK or Maps API key. Directions still from `/api/geo/directions`. Account → "Offline map" (every role; one-tap prompt on driver and conductor Duty) saves one MapLibre offline pack of the campus and its stops (zoom 10–15, within OpenFreeMap's 3,000 tiles / 50 MB per download, https://openfreemap.org/tos/), refreshed monthly on Wi-Fi; maps draw from it when offline. Code: `campusfleet-mobile/src/lib/offline-map.ts`. |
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
| /inter-campus/rsvp | InterCampusRsvpCard + rsvp deep link | Partial: RSVP works from in-app cards; the emailed link opens the website |

### Student (`/portal`)
| Web page | App screen | Status |
|---|---|---|
| /portal | (tabs)/index | Done |
| /portal/onboarding | onboarding | Partial: Face ID steps are a guided shutter; the server judges each frame (no on-device face model) |
| /portal/plan | plan | Done (Jan 2027: "Fare each way: ₹40 (Zone B)" from the zone fare; "Pay per trip · Not available" when the campus allows it but the zone has no fare, `campusPerTripEnabled`) |
| /portal/payments | payments | Partial: no route-name row (no API returns it) |
| /portal/wallet | wallet | Done |
| /portal/qr, /qr/show, /qr/scan | (tabs)/pass, pass-scan | Done (Jan 2027, `docs/BOARDING_LAYERS.md`: "How to board" with GPS check-in first ("Mark me on the bus"), Face ID / RFID / ESP32 cards only when on, then conductor's QR and bus pass; scanner takes conductor, campus and ESP32 codes and refuses retired door posters and seat stickers) |
| /portal/radar | (tabs)/radar | Done |
| /portal/tracker | tracker | Done |
| /portal/leave-early | leave-early | Done |
| /portal/settings | (tabs)/profile | Done |
| /portal/help | help | Done ("How the portal works" video card: role video + overview, `GuideVideoCard`) |

### Teacher
| Web page | App screen | Status |
|---|---|---|
| /teacher | teacher home | Done |
| /teacher/commute | teacher-commute | Done |
| /teacher/schedule | teacher-schedule | Done |
| /teacher/gate-passes | teacher-gate-passes | Done |
| /teacher/attendance | teacher-attendance | Partial: no stop, seat or photo (API does not return them) |
| /teacher/settings, /teacher/help | profile, help | Partial: settings cannot show the saved phone (`/api/auth/session` omits it); help done, with the video card |

### Conductor
| Web page | App screen | Status |
|---|---|---|
| /conductor | crew home | Done |
| /conductor/scanner | crew-scanner | Done |
| /conductor/seat-map | crew-seats | Done |
| /conductor/late-requests | crew-halts | Done |
| /conductor/manifest | crew-manifest | Done |
| /conductor/audit | crew-audit | Done |
| /conductor/bus-qr | crew-bus-qr | Done (Jan 2027: "Live check-in QR" only, always on; no door poster, seat QRs or share/print; 403 "not crew of this bus today" explained. Hub card "No phone? Check bus cards") |
| /conductor/settings, /conductor/help | profile, help | Done(help has the video card) |

### Driver
| Web page | App screen | Status |
|---|---|---|
| /driver | driver home + background GPS | Partial: no cabin face camera (web detects faces in the browser); background GPS done |
| (Duty → "Add fuel bill") | `/driver/fuel-bill` (`features/fuel`) | Done: today's bus only, live camera photo (no gallery), GPS + `mocked` at capture, litres / amount / odometer, ₹/L, flags after save (spec `docs/FUEL_BILLS.md`) |
| /driver/settings, /driver/help | profile, help | Done(help has the video card) |

### Transport manager
| Web page | App screen | Status |
|---|---|---|
| /transport-manager | manager home | Rebuild (manager-fleet) |
| /transport-manager/live | live fleet map | Done |
| /transport-manager/buses, /buses/[busId] | buses, bus detail | Partial: live camera opens in the in-app browser; recordings play on the website (H.265 FLV). Fuel level / odometer line done |
| /transport-manager/trips | trips | Done |
| /transport-manager/combine-buses | combine buses | Done |
| /transport-manager/scan | scan | Done |
| /transport-manager/campus-qr | campus-qr | Done (Jan 2027, new: rolling campus code from `GET /api/boarding/campus-token`, full screen, today's list from `GET /api/transport-manager/campus-check-ins` every 5 s, empty state; hub tile "Campus check-in QR") |
| /transport-manager/fuel, /fuel-bill | fuel bills | Done (Jan 2027, new: read-only Refuels from `GET /api/transport-manager/fuel/bills` with bill photo and map link, no Reviewed; `?bill=<id>` from the push opens that bill first; "Add fuel bill" with the campus bus picker over `POST /api/fuel/bills`; hub tile "Fuel bills") |
| /transport-manager/security | security | Done |
| /transport-manager/face-metrics | face metrics | Done |
| /transport-manager/settings, /help | profile, help | Done(help has the video card) |
| (payments approvals) | manager-payments | Done |

### Transport admin
| Web page | App screen | Status |
|---|---|---|
| /transport-admin | admin home | Done |
| /transport-admin/live | live | Done |
| /transport-admin/shifts | shifts | Done |
| /transport-admin/trips | trips | Done |
| /transport-admin/buses | buses | Partial: camera video, Test camera and seat marking on the website. Jan 2027: no "QR" button on bus cards |
| /transport-admin/buses/[busId]/seat-qrs | (redirect) | Removed (Jan 2027): seat QR stickers are retired; the route redirects to /transport-admin/buses |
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
| /transport-admin/fuel | fuel (Overview, Refuels, Events, Prices) + `/transport-admin/fuel-bill` | Partial: bus fuel settings (fuel type, tank, expected km/L) are edited on the website; per-bus km/L trend bars are web only. Bill amount, receipt photo (camera), review and prices done; fuel-drop push opens the event. Fuel bills: "Add fuel bill" (any campus bus, live photo + GPS, spec `docs/FUEL_BILLS.md`) done; Refuels list with flag chips is read only in the app (bill photo, Reviewed, Pumps and Expenses tabs are web only for now) |
| /transport-admin/esp32 | hardware | Partial (Feb 2027): the web page is door cameras only. The app's reader pairing by MAC (`POST /api/telematics/devices`) now gets 410 `SET_UP_OVER_USB` (readers are set up by the transport engineer over USB); remove it from the app |
| /transport-admin/audit, /system/reports, /system/users | audit, reports, users | Done |
| /transport-admin/settings, /help | settings, help | Done(help has the video card) |

### Admin
| Web page | App screen | Status |
|---|---|---|
| /admin | admin home | Done |
| /admin/users | admin-users | Done |
| /admin/zones | admin-zones | Done (Jan 2027: "Per-trip fare (₹)" field, "Not set" badge) |
| /admin/salary, /maintenance, /audit, /settings, /help | salary, maintenance, audit, settings, help | Partial: repairs use camera-only photos and suggest only registered buses; export is Share as CSV; help has the video card |

### Super admin
| Web page | App screen | Status |
|---|---|---|
| /super-admin | home | Done |
| /super-admin/campuses | super-admin-campuses | Done |
| /super-admin/trips | super-admin-trips | Done |
| /super-admin/accounts, /approvals, /routes, /audit, /settings, /help | accounts, approvals, routes, audit, settings, help | Partial: routes cannot move an existing stop or set per-stop wait; help has the video card |
| /super-admin/terms | terms | Done: version in force, schedule an update (effective date ≥ 7 days, emails every user), cancel, all versions. Every app shows the accept prompt (`components/TermsGate.tsx`). |
| /super-admin/fuel | (none) | Web only for now: read-only fuel report of every campus (transport admins manage fuel in the app) |

### Engineer
| Web page | App screen | Status |
|---|---|---|
| /engineer | engineer-hardware | Done |
| /engineer/cameras, /data-sources, /esp32, /rfid, /rfid/setup/[busId], /transit | cameras, data sources, ESP32, RFID, transit | Partial: live view in the browser, no Test camera. RFID (Feb 2027): the web sets readers up over USB (Web Serial) and gives cards; the app still pairs readers by MAC (now 410 `SET_UP_OVER_USB`) and needs the USB setup (its native USB module + `src/lib/rfid-reader/shared` and `src/lib/device-setup`, without `hpke.ts`); card assignment can use `GET /api/telematics/rfid/students`. Transit "Boarding checks" done (Jan 2027): GPS check-in (default, check-in distance), Face ID all buses or pilot buses, RFID, ESP32 door display (all buses or chosen buses), always-on backups line; the RFID bus list (`rfidBusIds`, "All buses" / "Only these buses") is web only for now (an app save without it keeps the saved list) |
| /engineer/bus-displays | bus-displays, bus-display-setup | Done (Jan 2027): list (badge, set-up and last-check lines, Check display with the camera, Remove); setup over USB OTG on Android (wiring guide and video, connect, firmware + sealed key, check the screen) and "Check over USB" (`modules/cf-usb-serial`); iPhones: list, camera check and remove only (no USB serial on iOS) |
| /engineer/settings, /help | settings, help | Done(help has the video card) |

### Developer
| Web page | App screen | Status |
|---|---|---|
| /developer | developer-errors | Done |
| /developer/settings, /help | settings, help | Done(help has the video card) |

## "How the portal works" videos (web and app)
- Help pages on both: the role's video + the overview "Ek bus ka din". Web `GuideVideo` (16:9 / 9:16 by width); app `GuideVideoCard` (9:16, expo-video `VideoView` with native controls and fullscreen; builds without the expo-video native module open the file in the in-app browser).
- One-time intro on first open: web `IntroVideoGate` (Sheet, holds tours), app `IntroVideoModal` on each of the 10 portal homes. Seen state is shared: `users.guides_seen[role]` = `GUIDE_VIDEO_VERSION` via `/api/guides`; local caches `campusfleet_intro_video_<role>_v<n>` (web localStorage) and `cf_intro_video_<role>_v<n>` (app SecureStore).
- Data `video-data.ts` / `guideVideoData.ts` is generated by `campusfleet-videos` (identical files in both repos). The app needs a new native build for expo-video (the fingerprint changes, so CI builds APKs instead of an OTA).
## Server follow-ups found during the rebuild

Security (found while reading the APIs; fix first):
- `GET /api/teacher/today-arrivals` trusts `teacherId`/`classId` from the URL and does not require a session: anyone with a class id can read student names, buses and boarding times. It also labels an unknown bus `Trip <id>` (a trip id shown to teachers).
- Fixed (Feb 2027): `GET`/`DELETE /api/telematics/rfid/latest-tap` and `GET /api/telematics/devices` need an engineering role and show only the caller's campus; latest-tap no longer returns student names.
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
- RFID: `GET /api/telematics/rfid/students` (campus-scoped) for card assignment exists since Feb 2027.
