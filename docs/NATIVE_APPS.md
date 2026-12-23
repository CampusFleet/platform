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

0. **Foundation** (done, mobile branch `rebuild/phase-0`): `src/` layout; one portal per role at the web's URL prefix
   with native tabs (`expo-router/native-tabs`) and `Stack.Protected` session guards; `appHref` maps push/web links
   into the user's portal; typed API client (`ApiError`, zod); TanStack Query cache persisted per user in SQLite;
   shared core synced from this repo (`scripts/sync-core.mjs`: `roles.ts`, `database.types.ts`); Jest router tests.
   Screens still render the Gemini-built versions until their phase.
1. **Student + teacher**: everything a rider does.
2. **Conductor + driver**: crew tools, scanner, GPS broadcast.
3. **Transport manager**.
4. **Transport admin, admin, super admin**: daily operations first, then setup editors adapted for the phone.
5. **Engineer + developer**, then the desktop shell.

## Parity checklist

Status: **Rebuild** = a Gemini-built screen exists and is replaced; **New** = missing in the app today; **Done** = at parity.

### Shared / public
| Web page | App screen | Status |
|---|---|---|
| /login, /auth/google-done | login, auth/callback | Rebuild |
| /chat | (tabs)/chat | Rebuild |
| /download, /account-deleted, /privacy/biometrics | settings → about / privacy | New |
| /verify/student | verify (deep link) | New |
| /inter-campus/rsvp | InterCampusRsvpCard + rsvp deep link | Rebuild |

### Student (`/portal`)
| Web page | App screen | Status |
|---|---|---|
| /portal | (tabs)/index | Rebuild |
| /portal/onboarding | onboarding | Rebuild |
| /portal/plan | plan | New |
| /portal/payments | payments | New |
| /portal/wallet | wallet | Rebuild |
| /portal/qr, /qr/show, /qr/scan | (tabs)/pass, pass-scan | Rebuild |
| /portal/radar | (tabs)/radar | Rebuild |
| /portal/tracker | tracker | New |
| /portal/leave-early | leave-early | Rebuild |
| /portal/settings | (tabs)/profile | Rebuild |
| /portal/help | help | New |

### Teacher
| Web page | App screen | Status |
|---|---|---|
| /teacher | teacher home | Rebuild |
| /teacher/commute | teacher-commute | Rebuild |
| /teacher/schedule | teacher-schedule | Rebuild |
| /teacher/gate-passes | teacher-gate-passes | Rebuild |
| /teacher/attendance | teacher-attendance | New |
| /teacher/settings, /teacher/help | profile, help | New |

### Conductor
| Web page | App screen | Status |
|---|---|---|
| /conductor | crew home | Rebuild |
| /conductor/scanner | crew-scanner | Rebuild |
| /conductor/seat-map | crew-seats | Rebuild |
| /conductor/late-requests | crew-halts | Rebuild |
| /conductor/manifest | crew-manifest | New |
| /conductor/audit | crew-audit | New |
| /conductor/bus-qr | crew-bus-qr | New |
| /conductor/settings, /conductor/help | profile, help | New |

### Driver
| Web page | App screen | Status |
|---|---|---|
| /driver | driver home + background GPS | Rebuild (crew-map) |
| /driver/settings, /driver/help | profile, help | New |

### Transport manager
| Web page | App screen | Status |
|---|---|---|
| /transport-manager | manager home | Rebuild (manager-fleet) |
| /transport-manager/live | live fleet map | New |
| /transport-manager/buses, /buses/[busId] | buses, bus detail | New |
| /transport-manager/trips | trips | New |
| /transport-manager/combine-buses | combine buses | New |
| /transport-manager/scan | scan | New |
| /transport-manager/security | security | Rebuild |
| /transport-manager/face-metrics | face metrics | New |
| /transport-manager/settings, /help | profile, help | New |
| (payments approvals) | manager-payments | Rebuild |

### Transport admin
| Web page | App screen | Status |
|---|---|---|
| /transport-admin | admin home | New |
| /transport-admin/live | live | New |
| /transport-admin/shifts | shifts | New |
| /transport-admin/trips | trips | New |
| /transport-admin/buses, /buses/[busId]/seat-qrs | buses, seat QRs | New |
| /transport-admin/bus-routes | bus routes | New |
| /transport-admin/routes, /routes/corridors/[id], /routes/corridors/create, /routes/locations | route studio (phone-adapted) | New |
| /transport-admin/crew | crew | New |
| /transport-admin/teachers | teachers | New |
| /transport-admin/classes | classes | New |
| /transport-admin/academics/students, /academics/reservations | students, reservations | New |
| /transport-admin/billing | billing | New |
| /transport-admin/salary | salary | New |
| /transport-admin/demand | demand | New |
| /transport-admin/maintenance | maintenance | New |
| /transport-admin/esp32, /rfid | hardware | New |
| /transport-admin/audit, /system/reports, /system/users | audit, reports, users | New |
| /transport-admin/settings, /help | settings, help | New |

### Admin
| Web page | App screen | Status |
|---|---|---|
| /admin | admin home | New |
| /admin/users | admin-users | Rebuild |
| /admin/zones | admin-zones | Rebuild |
| /admin/salary, /maintenance, /audit, /settings, /help | salary, maintenance, audit, settings, help | New |

### Super admin
| Web page | App screen | Status |
|---|---|---|
| /super-admin | home | New |
| /super-admin/campuses | super-admin-campuses | Rebuild |
| /super-admin/trips | super-admin-trips | Rebuild |
| /super-admin/accounts, /approvals, /routes, /audit, /settings, /help | accounts, approvals, routes, audit, settings, help | New |

### Engineer
| Web page | App screen | Status |
|---|---|---|
| /engineer | engineer-hardware | Rebuild |
| /engineer/cameras, /data-sources, /esp32, /rfid, /transit | cameras, data sources, ESP32, RFID, transit | New |
| /engineer/settings, /help | settings, help | New |

### Developer
| Web page | App screen | Status |
|---|---|---|
| /developer | developer-errors | Rebuild |
| /developer/settings, /help | settings, help | New |
