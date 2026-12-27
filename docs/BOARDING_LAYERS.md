# Boarding attendance layers (Jan 2027)

Every seat is booked and allocated before a run (boarding chart). Boarding attendance proves that **the right student is on
their own allocated bus**. A student with no booking for the shift happening now cannot check in by any self-service
method (no walk-on bookings). The static door poster and seat QR stickers are **retired** everywhere.

## Layers (in the order a student tries them)

| # | Layer | Switch | Who | Rule |
|---|---|---|---|---|
| 1 | **GPS check-in** (default) | `gps` (missing = on), `gpsRadiusM` 30–300 (default 100) | student, own bus | Booking of the shift happening now (`pickScanBooking`: 60 min before start → end). Phone within `gpsRadiusM` of the bus's live position (Redis `telematics:bus:<id>`, else `mdvr_device_config.last_*`; fix ≤ 120 s old). Phone accuracy ≤ 150 m. Android mock location refused. Shows bus + seat. |
| 2 | **Face ID** (pilot) | `faceId` + `faceIdBusIds` (empty = all buses) | student, own bus | Runs only on pilot buses (`faceIdOnForBus`). Cabin camera: student looks at it 2–3 s. Door camera (when fitted): faces matched while boarding. Unknown person → Security incident (existing). Face ID is required at onboarding only when it covers all buses (`faceIdRequiredAtOnboarding`). |
| 3 | **Conductor's live QR** | always on | students of that bus | Rolling code every 2 s on the conductor's (or driver's) phone. Only crew of that bus today can show it. Only students booked on that bus for the shift now can redeem it. |
| 4 | **Transport manager's campus QR** | always on | any student of the manager's campus | Rolling campus code. Marks the student on **their own** allocated bus for the shift now. Manager sees a live list. |
| 5 | **Bus pass scan** | always on (never gated) | conductor, manager | Unchanged: `/api/boarding/scan` (`crewScanDecision` / `managerScanDecision`). |
| 6 | **Bus card check** (no phone) | always on | conductor | The pass card shows photo, name, ID, assigned bus + seat, shift, live clock and a colour that changes every second and is the same on every card. The conductor compares 2+ cards side by side. |
| + | **ESP32 door display** | `dynamicQr` (UI label "ESP32 door display") + `dynamicQrBusIds` (empty = all buses) | students of that bus | Separate hardware: each display has its own key, sealed to the board when an engineer sets it up (`/engineer/bus-displays`, `src/lib/bus-display`, secret `BUS_DISPLAY_SECRET`). Redeemed only while the check is on for that bus (`doorDisplayOnForBus`) and the bus has an active display. The phone must be near the bus: same rule and radius as GPS check-in (`gpsCheckInDecision`, `gpsRadiusM`); location missing → `LOCATION_NEEDED`; too far → `DOOR_TOO_FAR` ("You are not at Bus 37. Scan the door screen when you are at the bus."); Android fake GPS refused (`MOCK_LOCATION`). No live bus position → accepted without the location check. Code window ±2 steps (±4 s) around the display's clock. |
| + | **RFID card** | `rfid` + `rfidBusIds` (empty = all buses) | students of that bus | The card is the chip inside the student's college ID card. Only 13.56 MHz cards (MIFARE / NTAG) work: the RC522 cannot read 125 kHz cards. Card reader at the bus door (ESP32 + RC522, set up over USB by the transport engineer; each reader has its own key). Marks only on RFID buses (`rfidOnForBus`) and only the card holder's booking for the shift at the tap time on this bus. A tap on another bus writes a `WRONG_BUS_TAP` record and marks nobody. A second tap of the same card on the same trip is not refused and not marked twice: the reader answers "Already used" (LED on, three short beeps), the conductor gets a warning card and checks the ID card ("ID card matches" / "Doesn't match"). Works without network: the reader keeps taps with their time and sends them later. |

At least one switchable method (`gps`, `faceId`, `rfid`, `dynamicQr`) must stay on. Layers 3–6 are not settings.

## Settings (`transport_settings.validation_locks`, JSON, per campus)
`{ gps, gpsRadiusM, faceId, faceIdBusIds, rfid, rfidBusIds, dynamicQr, dynamicQrBusIds }`. Always read through
`normalizeLocks` / `resolveValidationLocks` (`src/lib/attendance/locks.ts`): `gps` missing → true, radius clamped,
bus ids cleaned. There is **no static QR**: `dynamicQr` is the ESP32 door display (rolling QR). The old meaning of `dynamicQr` (a student rotating pass as a method) and the old `staticQr` key are gone (migration `20270128_dynamic_qr_door_display.sql` renames stored rows; `attendance_mode` `STATIC_QR` → `DYNAMIC_QR`). Pure helpers: `faceIdOnForBus(locks, busId)`,
`rfidOnForBus(locks, busId)`, `doorDisplayOnForBus(locks, busId)`, `faceIdRequiredAtOnboarding(locks)`, `activeMethodCount(locks)`. Server: `isBoardingMethodOn("gps" | "faceId" | "rfid" | "dynamicQr", where)`,
`isFaceIdOnForBus(busId)`, `isRfidOnForBus(busId)`, `isDoorDisplayOnForBus(busId)`, `isFaceIdRequiredAtOnboarding(where)`, `gpsCheckInRadiusM(where)` (`server-policy.ts`).
Pilot, RFID and door display bus ids must belong to the campus; the shared default row cannot have any of these lists. A POST
without `rfidBusIds` or `dynamicQrBusIds` (app builds from before the lists) keeps the saved list. A GPS-only campus stores
`attendance_mode = "ALL"` (no DB constraint change).

## Rolling codes (server-minted, 2 s step, single use per student per code kind)
Tolerance: conductor and campus codes ±3 steps (±6 s, `CODE_TOLERANCE_STEPS`); door display codes ±2 steps (±4 s, `STUDENT_TOLERANCE_STEPS` in `src/lib/bus-display/clock.ts`).
| Kind | Payload | Key | Message |
|---|---|---|---|
| ESP32 door display | `cf://b/<busId>?t=<block>&k=<token>` | the bus's active display key (one per display, sealed at setup; ±2 steps around that display's measured clock) | `CFLEET:<busId>:<block>` (unchanged) |
| Conductor | `cf://b/<busId>?t=<block>&k=<token>&s=c` | `BOARDING_QR_SECRET`, else HMAC(`JWT_SECRET`, `campusfleet-boarding-qr-v1`); bus key salt `CREW_SALT:<busId>` | `CFLEET-CREW:<busId>:<block>` |
| Campus (manager) | `cf://c/<campusId>?t=<block>&k=<token>` | same boarding key; salt `CAMPUS_SALT:<campusId>` | `CFLEET-CAMPUS:<campusId>:<block>` |

The server decides the kind by which key verifies (never by `s`). A token of one kind never verifies as another. The
old shared door key `BUS_ROLLING_SECRET_KEY` is no longer accepted for door codes, and can never mint conductor or campus codes (a `BOARDING_QR_SECRET` equal to it is ignored). Replay key: `replay:qr:<kind>:<id>:<block>:<studentId>` (Redis NX,
120 s; fail closed in production). Conductor codes keep the old `cf://b/` shape, so app builds already in use can
redeem them; campus codes need the new app or the website.

## Student trust score (staff only)
Boarding-lock incidents (repeat RFID tap, wrong bus, fake GPS, door code scanned away from the bus, ID card mismatch,
Face ID spoof) lower a per-student score so the transport manager or transport admin can call students who keep
causing them. Students never see the score or their incidents. Nothing is automatic: a low score only sends a
notification. Contract: [docs/STUDENT_TRUST.md](STUDENT_TRUST.md).
## API contract
| Endpoint | Who | Request → response |
|---|---|---|
| `GET /api/students/boarding-options` | student | → `{ success, bus: { busNumber, shiftName, seatNumber, departs } \| null, methods: { gps, gpsRadiusM, faceIdOnMyBus, rfid, esp32 }, faceIdRequiredAtOnboarding }` (bus = shift now, else next today; never trip ids; `rfid` = RFID on for that bus, and with no bus only when RFID covers every bus) |
| `POST /api/students/gps-check-in` | student | `{ latitude, longitude, accuracyM, mocked?, source: "app" \| "web" }` → `{ success, busNumber, seatNumber, shiftName, alreadyBoarded, distanceM }` or `{ success: false, code, message, distanceM? }` with code `NO_RIDE`, `BUS_GPS_OFFLINE`, `TOO_FAR`, `LOW_ACCURACY`, `MOCK_LOCATION`, `LOCATION_NEEDED`, `WAIT`, `SUSPENDED`, `METHOD_DISABLED` |
| `POST /api/students/board-self-service` | student | `{ code, latitude?, longitude? }` (legacy `{ busId, rollingPayload \| rollingToken }` still accepted) → same success shape (+ `method`) or code `WRONG_BUS`, `WRONG_CAMPUS`, `EXPIRED`, `INVALID_CODE`, `RETIRED_CODE`, `NO_RIDE`, `ESP32_OFF`, `REPLAY`, `SUSPENDED`; door display codes also `LOCATION_NEEDED`, `MOCK_LOCATION`, `DOOR_TOO_FAR` (403) |
| `GET /api/boarding/rolling-token?busId=` | conductor / driver crewing that bus today; transport manager for a bus of their campus | → `{ success, payload: { qrPayloadString, token, timeBlock, stepSeconds, busNumber }, remainingInStepSec }` (conductor kind) |
| `GET /api/boarding/campus-token` | transport manager (own campus) | → same shape with `campusId`, `campusName` (campus kind) |
| `GET /api/transport-manager/campus-check-ins` | transport manager | → `{ success, items: [{ name, studentIdCode, busNumber, seatNumber, at }] }` today, own campus, campus-QR check-ins only |
| `GET /api/students/pass-token` | student | adds `bus.seatNumber` (string \| null) |

Attendance rows (`attendance_records`, `method` is free text):
| Layer | `method` / `unlocked_by` | `verified_by` |
|---|---|---|
| GPS | `GPS_PROXIMITY` | `Phone GPS · 42 m from Bus 37` |
| Conductor QR | `CREW_ROLLING_QR` | `Conductor QR · Bus 37` |
| Campus QR | `CAMPUS_ROLLING_QR` | `Transport manager QR · <campus name>` |
| ESP32 | `ROLLING_ENCRYPTED_QR` (unchanged) | `ESP32 door display · Bus 37` |
| RFID | `RFID_VERIFIED` | `RFID reader · Bus 37` |
| RFID, wrong bus (status `WRONG_BUS_TAP`, nobody marked) | `RFID_VERIFIED` | `RFID reader · Bus 44 (booked on Bus 37)` |
Row id `att-<kind>-<tripId>-<studentId>` (`kind` = gps / crew / campus / door / rfid; the booking id replaces `tripId` when today's run does not exist yet; a wrong-bus RFID row is `att-rfid-wrongbus-<busId>-<studentId>-<date>`, one a day). An RFID row's time is the tap time (a reader that was offline sends taps later). Never start `verified_by` with "Bus camera" (roll call treats that as a face check). An already BOARDED booking returns
`alreadyBoarded: true` and writes nothing. A booking without a seat gets one (`assignTripSeats`) and the seat is returned.

## Screen copy (use these exact strings on web, in both apps and in the videos)
**Student · Boarding** (`/portal/qr`, app Boarding tab), title "How to board":
- Primary card: title "Mark me on the bus"; body "Stand at your bus. We check your phone's location against your bus's live GPS."; button "Mark me on the bus" → "Checking your location…".
- Success: "You're on Bus 37 · Seat 14" (no seat: "You're on Bus 37. Your seat will show here soon."), sub-line = shift name. Already: "You're already on Bus 37 · Seat 14".
- Errors: NO_RIDE "No bus booked for you right now." · BUS_GPS_OFFLINE "Bus 37's GPS is not live right now. Scan the conductor's QR instead." · TOO_FAR "You're 420 m from Bus 37. Go to your bus and try again." · LOW_ACCURACY "Your location is not accurate enough. Step outside or turn on precise location, then try again." · MOCK_LOCATION "Turn off any fake location app, then try again." · LOCATION_NEEDED "Allow location so we can check you are at your bus." · WAIT "Wait a few seconds before trying again." · METHOD_DISABLED "GPS check-in is switched off on your campus."
- Face ID card only when `faceIdOnMyBus`; RFID card only when `rfid`; ESP32 card only when `esp32` (the check is on for the student's bus and that bus has a door display set up): title "Scan the bus door screen", body "Scan the QR on the screen at your bus door."
- Section "If that does not work": "Scan the conductor's QR" ("Ask your conductor to show the live QR. It works only for your own bus.", button "Open scanner") and "Show my bus pass" ("The conductor scans it or checks it against other students' cards.").

**Student · Scanner** (`/portal/qr/scan`, app scan screen; always available): title "Scan a check-in QR", hint "Scan the live QR on the conductor's or transport manager's phone, or on the bus door screen." Errors: WRONG_BUS "This QR is for Bus 44. You're booked on Bus 37." · WRONG_CAMPUS "This QR is for another campus." · EXPIRED "This code has changed. Scan the live screen again." · INVALID_CODE "This is not a CampusFleet check-in QR." · RETIRED_CODE "Door posters and seat stickers are retired. Scan the conductor's live QR." · ESP32_OFF "The bus door screen is switched off on your campus. Scan the conductor's QR." · REPLAY "You already used this code. Wait for the next one."

**Bus pass card**: "Bus 37 · Seat 14" (no seat: "Bus 37 · Seat not given yet"). Line under the card: "Staff check: same colour and clock as other students' cards right now."

**Conductor · Bus QR** (`/conductor/bus-qr`, app): title "Live check-in QR"; description "Students of Bus 37 scan this if GPS or Face ID does not work. New code every 2 s."; note "Only students booked on Bus 37 today can use it."; button "Full screen". No other views.
**Conductor hub** card "No phone? Check bus cards": "Ask two or more students to show their bus pass together. Same colour at the same second, clock running, photo matches the face, and your bus number."

**Transport manager** hub card "Campus check-in QR" — "Any student of your campus scans it to mark their own bus. Use it when a bus's GPS or camera is down." Page (`/transport-manager/campus-qr`, app): title "Campus check-in QR", subtitle "<campus> · New code every 2 s", list heading "Checked in with this QR today (n)", row "<name> · <student ID> · Bus 37 · Seat 14 · 07:41", empty "Nobody has checked in with this QR today.", button "Full screen".

**Engineer · Transit settings** section "Boarding checks":
- "GPS check-in" (badge "Default"): "Students tap “Mark me on the bus” near their own bus." + field "Check-in distance (metres)".
- "Face ID": "The bus camera checks the student's face." + choice "All buses" / "Only these buses" + bus chips. Hint when pilot: "Face ID is optional at onboarding while it runs on some buses."
- "RFID smart card": "Students tap a card on the door reader (ESP32/RC522). Works offline and syncs later." + choice "All buses" / "Only these buses" + bus chips ("Buses that use RFID"). Hint: "Readers on other buses still read cards, but nobody is marked there." Error when none is picked: "Pick at least one bus, or choose “All buses”."
- "ESP32 door display": "Rolling QR on a screen at the bus door." + choice "Buses that use the door display": "All buses" / "Only these buses" + bus chips. Hint when some: "Students on other buses use the other checks. A bus also needs a display installed by the developer."
- Info: "Always on as backup: conductor's QR, transport manager's QR, bus pass scan, bus card check."

**RFID readers** (switch: `/engineer/rfid`; setup by the developer: `/developer/devices/rfid/<busId>`, docs/DEVICE_SETUP_SPLIT.md): the setup steps, errors and
wiring text live in `src/lib/rfid-reader/shared/` (`setup-flow.ts` `SETUP_ERROR_TEXT` and `ONLINE_PROBLEM_TEXT`, `wiring.ts`),
so the website and the Staff app show the same words. Steps: "Parts", "Wiring", "Connect", "Firmware", "Bus Wi-Fi",
"Bus key", "Test", "Done". Done: "Bus 37's reader is ready" / "Unplug it and fit it in the bus."

**Transport admin**: no "QR" button on bus cards, no "Print bus QR", no seat QR page (`/transport-admin/buses/<id>/seat-qrs` redirects to `/transport-admin/buses`).
