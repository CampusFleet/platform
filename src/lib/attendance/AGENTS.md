# Attendance / boarding policy

The transport office chooses which boarding methods are on. The setting is stored in
`transport_settings.validation_locks` (`{ faceId, dynamicQr, rfid, staticQr }`), edited in
`/engineer/transit` (transport engineers only) and served by `GET /api/fleet/settings`.
`dynamicQr` is retired (platform policy, Dec 2026): the rotating QR pass is a permanent backup in every case,
scanned only by staff. `resolveValidationLocks` always returns `dynamicQr: false` (stored values and the legacy
"ALL"/"DYNAMIC_QR" modes are ignored); the field stays in the type for compatibility. Never gate the pass on it.

- `policy.tsx`
  - `resolveValidationLocks(mode, locks)`: normalises old single-mode values into the four flags (`dynamicQr` always false).
  - `getModalityPageRules(mode, locks)`: what each screen should show (labels, which scanners are active).
  - `useAttendancePolicy()`: React hook; starts from the server-rendered value (`AttendancePolicyProvider`).
  - `boardingWays(locks)` / `joinWays`: the student-facing phrases for the methods that are on. Use these for all instructions.
  - `PolicyStandbyScreen`: shown when a page's method is switched off; lists only the methods that are on (no settings link on /portal pages).
- `server-policy.ts`: `getAttendancePolicy(where?)` (per campus: the campus's own transit settings, else the shared default; Redis `policy:attendance:<campus|default>`, 30 s), `isBoardingMethodOn(method, where?)` (pass the bus / student / user so the campus's setting applies; treated as on if the setting can't be read), `methodDisabledBody(method)` (403 `METHOD_DISABLED`).
- `strategies/*`: server-side validation per method (`DynamicQrStrategy` checks the HMAC pass from
  `src/lib/security/student-pass.ts`; `StaticQrStrategy` checks bus + geofence; `RfidStrategy`; `FaceIdStrategy` is legacy v1).
- `AttendanceEngine.ts`: runs a strategy and writes the attendance record; `persist.ts`: `persistGateAttendance`.
- `scan-scope.ts`: who may board whom in `/api/boarding/scan` (pure): crew only students booked on their trip
  (`crewScanDecision`, plus `crewsBusToday` in the route); managers any student, and without a trip the student's
  own booking today (`managerScanDecision`, `pickTodaysBooking`). Messages name the bus number, never trip ids.

## Methods and their code paths
| Method | Student side | Crew / device side | API |
|---|---|---|---|
| Backup QR pass (always on, staff scan) | `/portal/qr/show` (fetches signed pass) | `QRPassScanner` (conductor), `/transport-manager/scan` | `/api/students/pass-token`, `/api/boarding/scan` |
| Bus QR (ESP32 display or poster) = `staticQr` | `/portal/qr/scan` (`StudentSelfScanner`) | `/conductor/bus-qr` (rolling QR) | `/api/boarding/rolling-token`, `/api/students/board-self-service` |
| Face ID | onboarding `LiveFaceCapture` | `DriverGateCameraConsole` | `/api/biometrics/enroll-v2`, `/api/gate/captures` |
| RFID | — | ESP32 reader | `/api/telematics/rfid` |

## Rules
- Every boarding API refuses a method whose lock is off with 403 `METHOD_DISABLED` via `isBoardingMethodOn`:
  `rolling-token` + `board-self-service` → staticQr;
  `telematics/rfid` → rfid (card registration for issuance still works); `gate/captures` → faceId, and the gate processor skips attendance for captures queued before Face ID was switched off.
  `pass-token` and `boarding/scan` are never gated (the backup pass and plain student IDs always work for staff).
- UI text and buttons must be built from the locks; never hard-code one method's instructions.
- The conductor's manual scan stays available as the fallback.
