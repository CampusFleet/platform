# Student trust score and lock incidents (Feb 2027)

Staff-only score per student, lowered by boarding-lock incidents, so the transport manager or admin can call students
who keep causing them (pass sharing, card lending, relayed codes). **Students never see the score or their incidents**
(no student route returns them). Nothing is automatic: a low score only sends a notification.

## Incident kinds (`student_boarding_flags.kind`) and default points

| Kind | Source | Default points |
|---|---|---|
| `RFID_REPEAT_TAP` | RFID card tapped again on the same trip (`ingest.ts`, outcome `ALREADY`) | 5 |
| `WRONG_BUS` | RFID tap or Face ID on another bus than the booked one | 5 |
| `FAKE_GPS` | Android mock location refused (GPS check-in or door code scan) | 15 |
| `DOOR_CODE_FAR` | Valid door display code scanned away from the bus (relay) | 15 |
| `ID_MISMATCH` | Conductor answered "Doesn't match" on a repeat-tap warning | 20 |
| `FACE_SPOOF` | Face ID spoof (photo or screen) with a matched student | 25 |

One incident per kind per trip (unique `(student_id, kind, booking_id)`; when `booking_id` is null, dedupe per kind per
student per 10 minutes in code).

## Score

`score = max(0, 100 − Σ points of incidents in the last windowDays whose review_status ≠ 'EXCUSED')`.
Bands: `good` (≥ watchBelow is false → score ≥ 80), `watch` (50–79), `contact` (< 50). Thresholds are settings.
Points are copied onto the incident when it is written (later setting changes affect new incidents only); the window
applies at once.

## Settings (`transport_settings.trust_score` jsonb, per campus; transport admin only)

`{ windowDays: 90, watchBelow: 80, contactBelow: 50, points: { RFID_REPEAT_TAP: 5, WRONG_BUS: 5, FAKE_GPS: 15, DOOR_CODE_FAR: 15, ID_MISMATCH: 20, FACE_SPOOF: 25 } }`
Limits: windowDays 7–365, points 0–100 each, 0 < contactBelow < watchBelow ≤ 100. Missing or invalid → defaults.

## Database (migration `supabase/migrations/20270204_student_trust.sql`)

```
student_boarding_flags (
  id uuid pk default gen_random_uuid(),
  student_id text not null references students(id) on delete cascade,
  campus_id text null,
  bus_id bigint null references buses(id) on delete set null,
  booking_id text null,
  kind text not null check (kind in (...the six kinds...)),
  points int not null check (points between 0 and 100),
  details jsonb not null default '{}',   -- e.g. { firstTapAt, tapAt, busNumber, seatNumber, distanceM, rfidCardId }
  created_at timestamptz not null default now(),
  review_status text not null default 'OPEN' check (review_status in ('OPEN','CHECKED','EXCUSED','CONFIRMED')),
  reviewed_by text null references users(id) on delete set null,
  reviewed_at timestamptz null,
  note text null
)
unique index on (student_id, kind, booking_id) where booking_id is not null
index on (campus_id, created_at desc), index on (student_id, created_at desc)
RLS on, revoke all from anon, authenticated (service role only).
alter table transport_settings add column if not exists trust_score jsonb null;
```
`CHECKED` = the conductor saw the warning (still counts). `EXCUSED` = staff gave the points back. `CONFIRMED` = staff
confirmed after a call (still counts).

## Library contract (`src/lib/trust/`)

- `settings.ts`: `TRUST_KINDS` (readonly tuple of the six kinds), `type TrustKind`, `DEFAULT_TRUST_SETTINGS`,
  `type TrustSettings`, `normalizeTrustSettings(raw: unknown): TrustSettings`,
  `trustSettingsFor(campusId: string | null): Promise<TrustSettings>` (cached 60 s, Redis `trust:settings:<campus>`;
  `forgetTrustSettings(campusId)` clears it).
- `flags.ts`: `addFlag(input: { studentId: string; kind: TrustKind; busId?: number | null; bookingId?: string | null; details?: Record<string, unknown>; campusId?: string | null }): Promise<{ id: string; created: boolean } | null>`
  — best effort: never throws (returns null on any error). Looks up the campus from the student when not given,
  copies the points from the campus settings, dedupes, then calls `checkContactDrop(studentId, campusId)`.
  `reviewFlag(flagId, status: 'CHECKED'|'EXCUSED'|'CONFIRMED', by: string, note?: string)`.
- `score.ts`: `bandOf(score, settings): 'good'|'watch'|'contact'`, `scoreFromFlags(flags, settings, nowMs)`,
  `studentScore(studentId)`, `campusScores(campusId): Promise<TrustStudentRow[]>`.
- `notify.ts`: `checkContactDrop(studentId, campusId)` — when the score is now below `contactBelow` and Redis
  `trust:contact-notified:<studentId>` is not set (SET NX, TTL = windowDays), notify the campus transport managers and
  transport admins (`notifyUsers`, type `STUDENT_TRUST_LOW`, url `/transport-manager/student-trust?student=<id>`; admins get
  `/transport-admin/student-trust?student=<id>`). The key is deleted when the score goes back to ≥ contactBelow.

## API

| Route | Who | Contract |
|---|---|---|
| `GET /api/conductor/rfid-warnings?busId=` | crew of that bus today, or transport manager of its campus | `{ warnings: { flagId, studentId, fullName, studentIdCode, photoUrl, seatNumber, firstTapAt, tapAt, count }[] }` — today's `RFID_REPEAT_TAP` flags of that bus with `review_status = 'OPEN'`. Never a score. |
| `POST /api/conductor/rfid-warnings` | same | `{ flagId, result: 'match'|'mismatch' }` → flag `CHECKED`; mismatch also `addFlag(ID_MISMATCH)` → `{ ok: true }` |
| `GET /api/trust/students?band=&q=` | transport manager, transport admin (own campus); super admin read | `{ settings, students: TrustStudentRow[] }`, lowest score first. `TrustStudentRow = { studentId, fullName, studentIdCode, phone, photoUrl, busNumber, score, band, openCount, lastIncidentAt }` (only students with ≥ 1 incident in the window) |
| `GET /api/trust/students/[studentId]` | same | `{ student: TrustStudentRow, flags: { id, kind, points, createdAt, busNumber, details, reviewStatus, reviewedBy, reviewedAt, note }[] }` |
| `POST /api/trust/flags/[flagId]/review` | transport manager, transport admin of the flag's campus | `{ status: 'EXCUSED'|'CONFIRMED', note }` (note 1–500 chars) → `{ ok: true, score, band }`; audit `TRUST_FLAG_REVIEWED` |
| `GET/PATCH /api/transport-admin/trust-settings` | GET manager + admin, PATCH transport admin only | `TrustSettings`; PATCH validates with zod, writes `transport_settings.trust_score` of the admin's campus, `forgetTrustSettings`, audit `UPDATE_TRUST_SETTINGS` |

## Door display scan (in `codeCheckIn`, kind `door`)

- Location required (`LOCATION_NEEDED`). Mocked → refuse `MOCK_LOCATION` + `addFlag(FAKE_GPS)`.
- Same rule as GPS check-in (`gpsCheckInDecision` against `busPositionNow`, campus `gpsRadiusM`).
  Too far → refuse new code `DOOR_TOO_FAR` (403, message "You are not at Bus {n}. Scan the door screen when you are at the bus.") + `addFlag(DOOR_CODE_FAR, details { distanceM })`.
- No live bus position → accept without the location check (a missing bus GPS fix must not block students).
- Code window: `STUDENT_TOLERANCE_STEPS = 2` (±4 s).

## Screens

- Conductor (web `ManifestTab` top, Staff app conductor manifest): amber card "Card already used on this trip":
  photo (no photo: "Check ID"), name, student ID, seat, "First tap 7:42 · Again 7:44", buttons "ID card matches" and
  "Doesn't match". Polls every 5 s.
- Student trust (web `/transport-manager/student-trust`, `/transport-admin/student-trust`; Staff app for both roles):
  list lowest score first with band badge (Good / Watch / Contact), score bar, Call button (`tel:`); detail with the
  incident history and "Contacted" (Excused / Confirmed + note).
- Transport admin settings: section "Student trust score" (window, points per kind, Watch / Contact thresholds,
  "Reset to defaults").
- Reader (firmware v1.1.0): `ALREADY` → `FEEDBACK_ALREADY` "LED on and three short beeps" = "Already used on this
  trip: the conductor checks the ID card."
