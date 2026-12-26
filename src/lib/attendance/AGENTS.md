# Attendance / boarding policy

The transport engineer chooses which boarding methods are on, per campus (spec and screen copy:
`docs/BOARDING_LAYERS.md`). The setting is `transport_settings.validation_locks`
`{ gps, gpsRadiusM, faceId, faceIdBusIds, rfid, rfidBusIds, dynamicQr, dynamicQrBusIds }`, edited in `/engineer/transit` and served by
`GET /api/fleet/settings` (always the `normalizeLocks` output). Read it only through `normalizeLocks` /
`resolveValidationLocks` (`locks.ts`): `gps` missing → on, `gpsRadiusM` clamped to 30–300 (default 100), pilot, RFID and
door display bus ids cleaned (empty = on every bus; `faceIdOnForBus`, `rfidOnForBus`, `doorDisplayOnForBus`). `dynamicQr` is the ESP32 door display (rolling QR); there is no static QR
and no `staticQr` key. POST validates with `validationLocksInput` (`src/lib/settings/validation-locks.ts`, strict:
unknown keys → 400), needs at least one of `gps` / `faceId` / `rfid` / `dynamicQr`, bus lists of that campus only
(none on the shared default; a save without `rfidBusIds` / `dynamicQrBusIds` keeps the saved list), and stores `attendance_mode` from `attendanceModeFor` (GPS only → `ALL`). The
conductor's QR, the transport manager's campus QR, the bus pass scan and the bus card check are always on and are
not settings (`ALWAYS_ON_BACKUPS`).
- `policy.tsx`
  - `resolveValidationLocks(mode, locks)`: normalises old single-mode values into the four flags (`dynamicQr` always false).
  - `getModalityPageRules(mode, locks)`: what each screen should show (labels, which scanners are active).
  - `useAttendancePolicy()`: React hook; starts from the server-rendered value (`AttendancePolicyProvider`).
  - `boardingWays(locks)` / `joinWays`: the student-facing phrases for the methods that are on. Use these for all instructions.
  - `PolicyStandbyScreen`: shown when a page's method is switched off; lists only the methods that are on (no settings link on /portal pages).
- `server-policy.ts`: `getAttendancePolicy(where?)` (per campus: the campus's own transit settings, else the shared default; Redis `policy:attendance:<campus|default>`, 30 s), `isBoardingMethodOn(method, where?)` (pass the bus / student / user so the campus's setting applies; treated as on if the setting can't be read), `isRfidOnForBus(busId)` (RFID on and the bus picked, or all buses; reader taps and `boarding-options`), `isDoorDisplayOnForBus(busId)` (door codes and `boarding-options`), `methodDisabledBody(method)` (403 `METHOD_DISABLED`), `faceIdNotOnBusBody()` (403 `METHOD_DISABLED` for a bus outside the Face ID pilot; gate captures / cabin).
- `strategies/*`: server-side validation per method (`BusPassStrategy`, modality `BUS_PASS`, checks the student bus
  pass HMAC from `src/lib/security/student-pass.ts`; `RfidStrategy`; `FaceIdStrategy` is legacy v1). No static QR strategy.
- `AttendanceEngine.ts`: runs a strategy and writes the attendance record; `persist.ts`: `persistGateAttendance`.
- `scan-scope.ts`: who may board whom in `/api/boarding/scan` (pure): crew only students booked on their trip
  (`crewScanDecision`, plus `crewsBusToday` in the route); managers any student, and without a trip the student's
  own booking today (`managerScanDecision`, `pickTodaysBooking`). Messages name the bus number, never trip ids.

## Methods and their code paths
| Method (spec layer) | Student side | Crew / device side | API |
|---|---|---|---|
| GPS check-in = `gps` (default, `gpsRadiusM`) | `/portal/qr` "Mark me on the bus" (`GpsCheckInCard`) | bus GPS (`busPositionNow`) | `/api/students/gps-check-in` (`gpsCheckIn` in `src/lib/boarding/self-check-in.ts`), `/api/students/boarding-options` |
| Conductor's live QR (always on) | `/portal/qr/scan` (`StudentSelfScanner`) | `/conductor/bus-qr` (`BusQrTab`, crew of that bus today) | `/api/boarding/rolling-token` (crew kind), `/api/students/board-self-service` |
| Transport manager's campus QR (always on) | `/portal/qr/scan` | `/transport-manager/campus-qr` (`CampusQrView`) | `/api/boarding/campus-token`, `/api/transport-manager/campus-check-ins`, `/api/students/board-self-service` |
| Bus pass scan (always on, staff scan) | `/portal/qr/show` (signed pass, "Bus 37 · Seat 14") | `QRPassScanner` (conductor), `/transport-manager/scan` | `/api/students/pass-token`, `/api/boarding/scan` |
| Bus card check (always on, no phone network) | `/portal/qr/show` (colour + clock) | conductor hub card "No phone? Check bus cards" | — |
| ESP32 door display = `dynamicQr` (+ `dynamicQrBusIds`) | `/portal/qr/scan` ("Scan the bus door screen" card when on for the student's bus and it has a display) | ESP32 screen (own sealed key per display, installed by the developer in `/developer/devices`, switched on per bus in `/engineer/bus-displays`, `src/lib/bus-display`) | `/api/students/board-self-service` (door kind, ESP32_OFF when off for that bus) |
| Face ID | onboarding `LiveFaceCapture` | `DriverGateCameraConsole` | `/api/biometrics/enroll-v2`, `/api/gate/captures` |
| RFID = `rfid` + `rfidBusIds` | "RFID" card on `/portal/qr` when on for their bus | bus reader (ESP32 + RC522, installed over USB by the developer in `/developer/devices`, switched on per bus in `/engineer/rfid`: `src/lib/rfid-reader`) | `/api/telematics/rfid` (signed reports, `handleReaderReport`: own booking for the shift at the tap time, no walk-ons) |

## Rules
- Every boarding API refuses a method whose lock is off with 403 `METHOD_DISABLED` via `isBoardingMethodOn`:
  `gps-check-in` → gps; `board-self-service` → `isDoorDisplayOnForBus` for door codes only (ESP32_OFF); conductor and campus codes
  (`rolling-token`, `campus-token`) are never gated;
  `telematics/rfid` → `rfidOnForBus` per tap (outcome `OFF`; unknown cards are still listed for card issuance); `gate/captures` → faceId, and the gate processor skips attendance for captures queued before Face ID was switched off.
  `pass-token` and `boarding/scan` are never gated (the backup pass and plain student IDs always work for staff).
- UI text and buttons must be built from the locks; never hard-code one method's instructions.
- The conductor's manual scan stays available as the fallback.
