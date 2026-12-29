# 🚌 CampusFleet — Autonomous Campus Transit Intelligence & Fleet Telematics Platform

> **Campus bus transport for colleges: boarding attendance, live buses, fleet planning, fuel, fees and payments.**
> Website: **Next.js 14, TypeScript, Tailwind CSS, Supabase Postgres, Upstash Redis, Razorpay, MapLibre**. Staff and student app: **Expo (React Native)**. Bus hardware: **ESP32 RFID readers and door displays (ESP-IDF)** and **Lagaam (CMSV6) recorders**.

[![Production Deployment](https://img.shields.io/badge/Vercel-Live%20Demo-black?style=for-the-badge&logo=vercel)](https://campusfleet.vercel.app)
[![Core Platform](https://img.shields.io/badge/GitHub-CampusFleet%2Fplatform-181717?style=for-the-badge&logo=github)](https://github.com/CampusFleet/platform)
[![RFID Reader Firmware](https://img.shields.io/badge/GitHub-CampusFleet%2Fcampusfleet--rfid--reader-0284C7?style=for-the-badge&logo=espressif)](https://github.com/CampusFleet/campusfleet-rfid-reader)
[![Tests](https://img.shields.io/badge/Tests-1%2C711%20passing-10B981?style=for-the-badge&logo=vitest)](https://github.com/CampusFleet/platform)

🌐 **Production**: [**https://campusfleet.vercel.app**](https://campusfleet.vercel.app)

| Repo | What it is |
|---|---|
| [CampusFleet/platform](https://github.com/CampusFleet/platform) (this repo) | Website and API for every role |
| [CampusFleet/campusfleet-mobile](https://github.com/CampusFleet/campusfleet-mobile) | Expo app for students, teachers and staff (Android APK built by GitHub Actions) |
| [CampusFleet/campusfleet-rfid-reader](https://github.com/CampusFleet/campusfleet-rfid-reader) | ESP32 + RC522 bus card reader firmware (ESP-IDF v5.5) |
| [CampusFleet/campusfleet-bus-display](https://github.com/CampusFleet/campusfleet-bus-display) | ESP32 bus door display firmware (rolling check-in QR) |
| [CampusFleet/face-service](https://github.com/CampusFleet/face-service) (private) | Face templates and anti-spoofing for Face ID |
| [CampusFleet/campusfleet-desktop](https://github.com/CampusFleet/campusfleet-desktop) | Desktop app |

---

## 📸 Application Interface & Visual Tour

Frames from the CampusFleet help videos (`campusfleet-videos`, rendered from the current screens). The same videos play inside the portals under Help.

### 1. Student: My Commute: pass, wallet, plan, crew calls and SOS in one place (`/portal`)
![My Commute](./docs/screenshots/student-my-commute.jpg)

### 2. Student: Live bus with arrival time and stops
![Live bus with arrival time and stops](./docs/screenshots/student-live-bus.jpg)

### 3. Student: GPS check-in: “Mark me on the bus” near your own bus (`/portal/qr`)
![GPS check-in](./docs/screenshots/student-gps-check-in.jpg)

### 4. Student: Bus pass with photo, bus, seat and a colour that changes every second
![Bus pass with photo, bus, seat and a colour that changes every second](./docs/screenshots/student-bus-pass.jpg)

### 5. Student: Pay per trip with the wallet (`/portal/wallet`)
![Pay per trip with the wallet](./docs/screenshots/student-wallet.jpg)

### 6. Teacher: Teacher desk: classes, gate passes and my bus (`/teacher`)
![Teacher desk](./docs/screenshots/teacher-desk.jpg)

### 7. Driver: Start a trip, stops, navigation and SOS (`/driver`)
![Start a trip, stops, navigation and SOS](./docs/screenshots/driver-start-trip.jpg)

### 8. Conductor: Passenger manifest: board or absent, offline-safe (`/conductor`)
![Passenger manifest](./docs/screenshots/conductor-manifest.jpg)

### 9. Conductor: “Card already used on this trip”: the conductor checks the ID card
![“Card already used on this trip”](./docs/screenshots/conductor-repeat-tap.jpg)

### 10. Transport manager: Automatic merge of half-empty buses, with Undo (`/transport-manager`)
![Automatic merge of half-empty buses, with Undo](./docs/screenshots/manager-live-merge.jpg)

### 11. Transport manager: Student trust score, staff only (`/transport-manager/student-trust`)
![Student trust score, staff only](./docs/screenshots/manager-student-trust.jpg)

### 12. Transport admin: Bus routes board: drag buses onto routes, then publish (`/transport-admin`)
![Bus routes board](./docs/screenshots/admin-bus-routes-board.jpg)

### 13. Transport engineer: Transit settings: which boarding checks run on which buses (`/engineer/transit`)
![Transit settings](./docs/screenshots/engineer-boarding-checks.jpg)

### 14. Developer: Bus devices: install RFID readers and door displays over USB (`/developer/devices`)
![Bus devices](./docs/screenshots/developer-bus-devices.jpg)

### 15. Admin: Admin: payroll, maintenance, accounts, zones and audit log (`/admin`)
![Admin](./docs/screenshots/admin-hub.jpg)

### 16. Super admin: Inter-campus trips: schedule and auto-allocate buses (`/super-admin`)
![Inter-campus trips](./docs/screenshots/super-admin-trip-allocate.jpg)

### 17. How it works: Boarding attendance: 6 layers and the ESP32 door display
![Boarding attendance](./docs/screenshots/attendance-layers.jpg)

### 18. How it works: Boarding locks compared: strictness, student effort and cost per bus
![Boarding locks compared](./docs/screenshots/lock-comparison.jpg)

### 19. How it works: Fuel bills checked against the tank sensor, pumps and earlier photos
![Fuel bills checked against the tank sensor, pumps and earlier photos](./docs/screenshots/fuel-bill-checks.jpg)

### 20. How it works: Pay per trip: when a fare is held, charged or released
![Pay per trip](./docs/screenshots/fees-ride-flow.jpg)

---

## 🌟 What CampusFleet does

Details and decisions for every feature: [`docs/CODEMAP.md`](docs/CODEMAP.md). Pages and API routes: [`docs/ROUTES.md`](docs/ROUTES.md).

### 1. Boarding attendance in layers ([`docs/BOARDING_LAYERS.md`](docs/BOARDING_LAYERS.md))
* Every seat is booked and allocated before a run (boarding chart). A student can only check in on their own bus for the shift happening now.
* **GPS check-in** (default): "Mark me on the bus" works only within the check-in distance of the bus's live position. Fake GPS is refused.
* **Face ID** (pilot buses): the Lagaam cabin camera matches the student's face.
* **Always-on backups**: the conductor's live QR (new code every 2 s), the transport manager's campus QR, a bus pass scan, and a bus card check without a phone.
* **RFID card**, chip inside the college ID card (13.56 MHz): tap at the door. A second tap on the same trip warns the conductor ("Card already used on this trip"), who checks the ID card.
* **ESP32 door display**: rolling QR at the door. The phone must be near the bus.
* RFID readers and door displays are installed by the developer (`/developer/devices`) and switched on per bus by the transport engineer ([`docs/DEVICE_SETUP_SPLIT.md`](docs/DEVICE_SETUP_SPLIT.md)). Students see them only when both are done.

### 2. Student trust score, staff only ([`docs/STUDENT_TRUST.md`](docs/STUDENT_TRUST.md))
* Lock incidents (repeat RFID tap, wrong bus, fake GPS, door code scanned away from the bus, ID mismatch, Face ID spoof) lower a score from 100 over 90 days.
* The transport manager and admin see Good / Watch / Contact, call the student, and mark each incident Excused or Confirmed. The transport admin can change the points and window. Students never see the score.

### 3. Fleet planning
* Boarding chart every 5 minutes until the cutoff, then the chart locks.
* Automatic merge of half-empty buses with Undo, combined runs, and freed buses sent home, on standby, or to campus.
* Live buses, arrival alerts and calls, missed-at-stop handling, and inter-campus trips with RSVP.

### 4. Fees and payments
* **Semester pass** (fee by zone): Razorpay, the wallet, or both.
* **Pay per trip** (fare by zone): the wallet holds the fare, charges it on boarding or no-show, and releases it on an early cancel or an unpaid ride at the cutoff. Bus switches and merged runs keep the same fare.
* Wallet top-ups, refunds approved by the transport admin, and a wallet report.

### 5. Fuel ([`docs/FUEL_BILLS.md`](docs/FUEL_BILLS.md))
* Bill photo taken live with the camera, with GPS, near the bus and an approved pump.
* Checked against the Lagaam fuel sensor: bill and sensor differ, more than the tank holds, away from approved pumps, photo used before, and more.

### 6. Maps at no cost ([`docs/MAPS.md`](docs/MAPS.md))
* MapLibre + OpenFreeMap tiles, OSRM routing, Photon / Nominatim geocoding, and an offline map pack in the app.

---

## 🚀 Technology Stack

| Part | Technology |
|:---|:---|
| Website and API | Next.js 14 (App Router), React 18, TypeScript, Tailwind CSS, zod |
| App | Expo SDK 58, React Native 0.88 |
| Database | Supabase Postgres (migrations in `supabase/migrations`, types in `src/lib/database.types.ts`) |
| Cache and live state | Upstash Redis (live bus positions, rate limits, short-lived claims) |
| Payments | Razorpay (payment links, refunds, payouts) |
| Maps | MapLibre GL, OpenFreeMap, OSRM |
| Bus devices | Lagaam (CMSV6) recorders (GPS, cameras, fuel sensor); ESP32 + RC522 readers and ESP32 door displays set up over USB (esptool-js, Web Serial / Android USB) |
| Face ID | Python face service (YuNet + AuraFace + MiniFASNet anti-spoofing) |
| Help videos | Remotion, hosted on Vercel Blob |
| Tests | Vitest (1,711 tests in 184 files), Jest in the app |
| Hosting | Vercel today (the recommended production setup is AWS Lightsail Mumbai, Supabase Mumbai and an Oracle free server for Face ID and OSRM) |

---

## 📂 Project Organization

```text
platform/
├── src/app/              # Pages per role: portal (student), teacher, driver, conductor, transport-manager,
│                         # transport-admin, engineer, developer, admin, super-admin, chat; api/ (REST routes)
├── src/components/       # UI per portal, plus common/, ui/, maps/
├── src/lib/              # Domain services: attendance, boarding, fleet, fares, fuel, trust, rfid-reader,
│                         # bus-display, devices, mdvr, security, ...
├── src/test/             # Vitest tests
├── supabase/migrations/  # Database migrations (applied by hand in the Supabase SQL Editor)
├── tools/                # check-migrations.sql, gen-db-types.sh, gen-route-index.mjs, ...
└── docs/                 # CODEMAP, ROUTES and feature specs; screenshots/ (frames from the help videos)
```

---

## 🛠️ Quick Start & Local Setup

```bash
git clone https://github.com/CampusFleet/platform.git
cd platform
npm install
cp .env.example .env.local   # Supabase, Upstash Redis, Razorpay and the other keys
npx tsc --noEmit -p .        # type check
npm test                     # all tests
npm run dev                  # http://localhost:3000
```

Database changes are not applied by the deploy. Run each new file in `supabase/migrations/` in the Supabase SQL Editor, then check with `tools/check-migrations.sql` and regenerate types with `tools/gen-db-types.sh`.

---

## 🧪 Walkthrough

1. **Sign in (`/`)**: college email and a 6-digit code, or Continue with Google. Each role opens its own portal.
2. **Student (`/portal`)**: My Commute, live bus, "Mark me on the bus", bus pass, plan and wallet, Link RFID card.
3. **Driver (`/driver`)**: start the trip, stops, navigation, SOS, fuel bill.
4. **Conductor (`/conductor`)**: manifest, live QR, pass scanner, bus card check, repeat-tap warnings.
5. **Transport manager (`/transport-manager`)**: today's trips, live merges, campus QR, security, Student trust.
6. **Transport admin (`/transport-admin`)**: buses, routes, shifts, fees and payments, fuel, trust settings.
7. **Transport engineer (`/engineer`)**: boarding checks, cameras, data sources, RFID readers and door displays on or off.
8. **Developer (`/developer`)**: error inbox and bus device setup.
9. **Admin and super admin**: accounts, payroll, maintenance, zones, campuses, inter-campus trips, terms.

---

## 👥 Engineering Team & Credits

| Member | Focus Area |
|:---|:---|
| **Aditya Pandey** | Lead Architect, Full-Stack Next.js 14, & Routing Algorithms |
| **Harsh Kumar** | Database Architecture, Supabase PostgreSQL, & PL/pgSQL Atomic RPCs |
| **Kartik Bisht** | Frontend UX/UI, Mobile PWA, & Responsive Styling |
| **Gaurang Joshi** | Embedded IoT Hardware, ESP32 Telematics, & Quality Assurance |

* **Project Guide**: Prof. Rahul  
* **Institution**: Graphic Era Hill University (GEHU), Bhimtal Campus  
* **Live System**: [https://campusfleet.vercel.app](https://campusfleet.vercel.app)
