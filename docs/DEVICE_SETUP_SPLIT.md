# Bus devices: developer installs, engineer switches on, students see it last

Covers the ESP32 RFID card reader and the ESP32 door display of a bus.

## Who does what

| Step | Who | Where |
| --- | --- | --- |
| Install (campus → bus → flash over USB), set up again, check the display clock, remove | Developer | Web `/developer/devices`, Staff app developer "Devices" tab (Android USB) |
| Switch a device on or off: one bus, all buses, or from the bus list | Transport engineer | Web `/engineer/rfid`, `/engineer/bus-displays`, Transit settings; Staff app engineer Devices tab |
| See status (online, last seen, firmware, reader health) | Transport engineer | Same pages |
| Link a card to a student by hand, unlink a card | Transport engineer | Cards tab (unchanged) |
| Link a new card to themselves | Student | Student home and bus pass (web and app), only when live |

## "Installed", "on" and "live"

- **Installed reader:** a `gate_devices` row with `kind = 'ESP32_RFID'`, `revoked_at IS NULL`, `bus_id = bus`.
- **Installed display:** a `bus_displays` row with `status = 'ACTIVE'`, `bus_id = bus`.
- **On:** the engineer's setting in `transport_settings.validation_locks` (`rfid` + `rfidBusIds`, `dynamicQr` + `dynamicQrBusIds`; helpers `rfidOnForBus`, `doorDisplayOnForBus` in `src/lib/attendance/locks.ts`).
- **Live = installed AND on.** Student screens use only "live". When the setting or the device table cannot be read, live is **false** (hidden by default).
- "All buses" in the engineer's setting means all buses of the campus; buses without an installed device are simply not live.
- The engineer cannot switch on a bus with no installed device (the switch is disabled and the API refuses it).

## Shared code contract (names other code relies on)

`src/lib/devices/installed.ts`
- `installedReaderBusIds(campusId: string): Promise<Set<number>>`
- `installedDisplayBusIds(campusId: string): Promise<Set<number>>`
- `hasActiveReader(busId: number | string): Promise<boolean>`
- re-exports `hasActiveDisplay` from `src/lib/bus-display/verify.ts`

`src/lib/attendance/server-policy.ts`
- `isRfidLiveForBus(busId, where?: CampusHint): Promise<boolean>` (fails closed)
- `isDoorDisplayLiveForBus(busId, where?: CampusHint): Promise<boolean>` (fails closed)

### Developer setup API (role `developer` only; every call names a bus that must exist)

- `GET  /api/developer/devices?campusId=` → `{ campuses: {id,name}[], campusId: string|null, buses: DeviceBusRow[], readerFirmware, displayFirmware, readerVideo, displayVideo, ready: {readers: boolean, displays: boolean} }`
  - `DeviceBusRow = { busId, busNumber, registrationNo, reader: ReaderInfo|null, display: DisplayInfo|null }` (same shapes as the engineer lists today)
- RFID reader: `POST /api/developer/devices/rfid-readers/provision`, `POST .../confirm`, `GET .../firmware/[file]`, `DELETE .../[deviceId]`
- Door display: `POST /api/developer/devices/bus-displays/provision`, `POST .../check`, `POST .../[displayId]/confirm`, `DELETE .../[displayId]`, `GET .../firmware/[file]`
- Request and response bodies are the same as the old `/api/engineer/...` setup routes. Those setup routes are removed.

### Engineer API (role `transport_engineer`)

- `GET /api/engineer/rfid-readers` and `GET /api/engineer/bus-displays` stay (status only). Each bus row also has `installed: boolean` and `on: boolean` (live = installed && on).
- `PATCH /api/engineer/devices/switch` body `{ kind: "rfid" | "door", busId?: number, all?: boolean, on: boolean }`
  - `all: true, on: true` → setting on, bus list empty (every bus).
  - `all: true, on: false` → setting off.
  - one bus on → adds it to the list (setting on). If the setting was off, the list becomes just this bus.
  - one bus off while "every bus" → list becomes every installed bus except this one; the last one off → setting off.
  - a bus without an installed device → 409 `NOT_INSTALLED`. A bus of another campus → 404.
  - Response: `{ rfid: { on: boolean, busIds: number[] }, door: { on: boolean, busIds: number[] } }`
  - Writes `validation_locks` once and clears the attendance policy cache.

### Student self-link API (role `student`; the student comes from the session only)

- `GET /api/students/rfid-link` →
  `{ eligible: false }` (render nothing) or
  `{ eligible: true, busNumber: string, claim: null | { state: "waiting" | "linked" | "expired" | "failed", expiresAt: string, reason?: "CARD_TAKEN" | "ALREADY_HAS_CARD" } }`
- `POST /api/students/rfid-link` → `{ ok: true, busNumber, expiresAt }` or 409 `{ error, code: "BUS_BUSY" }`, 429 `{ code: "RATE_LIMITED" }`, 403 `{ code: "NOT_ELIGIBLE" }`
- `DELETE /api/students/rfid-link` → cancels the student's open claim.

Eligible = student has no `rfid_card_id` AND has a link bus (allocated bus for today from `shift_demands.assigned_bus_id` of the student's class, else the bus of the ride now) AND `isRfidLiveForBus(bus)`.

Rules:
- Claim lives 120 s. One open claim per bus (Redis `SET NX`), one per student, 3 claims per student per hour.
- The next tap on that bus's reader of a card nobody holds is linked with `assign_rfid_card(student, card, force = false)`; a tap counts when its own time is inside the claim window, even if the report arrives up to 10 minutes later.
- A card another student holds is refused (`CARD_TAKEN`); the claim ends.
- After a link the tap runs normal boarding (BOARDED / NO_RIDE ...).
- Every link writes an audit log entry and notifies the campus engineer. The Cards tab shows "Linked by student".

Redis keys:
- `rfid:link-lock:bus:<busId>` → studentId, `SET NX` with TTL 120 s (one open claim per bus)
- `rfid:link-claims:bus:<busId>` → list of `{ studentId, openedAt, expiresAt, used }` from the last 12 min (TTL 12 min). Ingest matches the tap's own time to a window `[openedAt, expiresAt]`, so a report arriving up to 10 min late still links. A claim links at most one card (`used`).
- `rfid:link-claim:student:<studentId>` → `{ busId, state, expiresAt, reason? }` (TTL 15 min)
- `rfid:link-rate:<studentId>` → counter, TTL 1 h
