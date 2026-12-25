# Fuel bills, pumps and fraud checks (Jan 2027)

Builds on the Lagaam fuel feature (docs/CODEMAP.md "Fuel from Lagaam"). Most buses have **no fuel sensor yet**, so the
refuel bill captured at the pump is the main record; when a sensor exists the bill and the sensor check each other.

## Who
- **Driver:** only the bus he is crew of today (`crewsBusToday`), Staff app only.
- **Transport admin:** any bus of their own campus (web and Staff app).
- **Super admin:** read only (all campuses). Nobody else.

## Live capture only
The bill photo is taken **live with the camera** inside the app or the web page (`getUserMedia` / expo-camera). There is
no file picker or gallery. With the photo the client sends the phone's GPS (`latitude`, `longitude`, `accuracyM`), the
capture time and `source: "app" | "web"`. The **server time** is the record time; a client capture time more than 2 min
from the server time is refused (`STALE_PHOTO`). Photo: JPEG ≤ 2 MB, stored privately (EVIDENCE Blob store,
`fuel-bills/<busId>/<id>.jpg`, pathname only), SHA-256 kept for duplicate checks.

## Location match (saved with the bill)
- Bus position at capture time: `busPositionNow(busId)` (fix ≤ 120 s old). Phone ↔ bus ≤ **300 m** → `near_bus = true`.
  Bus GPS offline → `near_bus = null` and flag `BUS_GPS_OFFLINE` (allowed, shown to the admin).
- Phone farther than 300 m from a live bus → refused (`FAR_FROM_BUS`, "You're 1.2 km from Bus 37. Take the bill photo next to the bus.").
- Phone accuracy worse than 150 m → refused (`LOW_ACCURACY`). Android mock location → refused (`MOCK_LOCATION`).
- Nearest **approved pump** (`fuel_pumps`, per campus, name + point + radius default 150 m): inside → `pump_id`; else flag `AWAY_FROM_PUMP`.
- Place name: reverse geocode (platform `/lib/geo` chain, cached) saved as `place_name`.

## Bill fields
`litres` (required, > 0), `amountRupees` (required), price per litre = amount ÷ litres (computed),
`odometerKm` (recorder value at capture when known, else typed, required when no recorder odometer), `note?`.
The bill is linked to a sensor REFUEL event of the same bus within ±45 min when one exists; otherwise it creates a
refuel event with `source = 'BILL'`.

## Fraud and expense checks (flags on the bill; never block saving except the refusals above)
| Flag | Rule |
|---|---|
| `BILL_SENSOR_MISMATCH` | linked sensor rise differs from bill litres by > 5 L and > 5 % |
| `OVER_TANK` | litres > tank capacity (+2 %) |
| `AWAY_FROM_PUMP` | not inside any approved pump of the campus |
| `BUS_GPS_OFFLINE` | bus position unknown at capture |
| `PRICE_ABOVE_LIST` | price/L > campus list price for that day + 3 % |
| `TOO_SOON` | km since the previous bill < 30 % of (tank capacity × expected km/L) |
| `OFF_DUTY_HOURS` | captured between 22:00 and 05:00 IST |
| `DUPLICATE_PHOTO` | same photo hash already used |
| `ODOMETER_BACKWARDS` | odometer lower than the previous bill's |
| `LOW_TANK_KMPL` | km/L since the previous full bill > 15 % below the bus's expected km/L |
Sensor DROP alerts (fuel theft from the tank) stay as today and are listed with the bills.

Mileage per bill: `km_since_last` = odometer − previous bill's odometer; `kmpl_since_last` = km_since_last ÷ previous bill's
litres (tank-to-tank estimate). Shown per bus and in the monthly expense view.

## API (all under `/api/transport-admin/fuel/…` plus one crew route)
| Endpoint | Who | Request → response |
|---|---|---|
| `GET /api/fuel/bill-context?busId=` | driver of that bus today, transport admin (own campus) | → `{ success, bus: { id, busNumber, fuelType, tankCapacityL }, odometerKm \| null, listPricePerL \| null, pumps: [{ id, name, latitude, longitude, radiusM }] }` |
| `POST /api/fuel/bills` | same | `{ busId, image (base64 JPEG), capturedAt (ISO), latitude, longitude, accuracyM, mocked?, source, litres, amountRupees, odometerKm?, note? }` → `{ success, bill: { id, busNumber, placeName, pumpName \| null, distanceToBusM \| null, pricePerL, kmSinceLast \| null, kmplSinceLast \| null, flags: string[] } }` or `{ success:false, code, message }` with code `NOT_YOUR_BUS`, `STALE_PHOTO`, `FAR_FROM_BUS`, `LOW_ACCURACY`, `MOCK_LOCATION`, `LOCATION_NEEDED`, `BAD_IMAGE`, `WAIT`, `ODOMETER_NEEDED` (no recorder odometer and none typed) |
| `GET /api/transport-admin/fuel/bills?busId&from&to&flagged` | transport admin, super admin (read) | → `{ items: [{ id, busNumber, at, placeName, pumpName, latitude, longitude, distanceToBusM, litres, amountRupees, pricePerL, odometerKm, kmSinceLast, kmplSinceLast, flags, capturedBy: { name, role }, reviewed, sensorLitres \| null }] }` |
| `GET /api/transport-admin/fuel/bills/[id]/photo` | same | JPEG, private, no-store |
| `PATCH /api/transport-admin/fuel/bills/[id]` | transport admin | `{ reviewed?, note? }` |
| `GET /api/transport-admin/fuel/bills.csv?from&to` | transport admin, super admin | CSV export |
| `GET/POST/DELETE /api/transport-admin/fuel/pumps` | transport admin (own campus) | `{ name, latitude, longitude, radiusM }` |
| `GET /api/transport-admin/fuel/expenses?month=` | transport admin, super admin | → `{ spend, litres, km, costPerKm, budget \| null, forecast, byBus: [...], flaggedCount, flaggedSpend, topFlags: [...] }` |
| `PUT /api/transport-admin/fuel/budget` | transport admin (own campus) | `{ campusId?, budgetRupees \| null }` → `{ success, campusId, budget }` (money in this API is rupees) |

All writes audited (`FUEL_BILL_CAPTURED`, `FUEL_BILL_REVIEWED`, `FUEL_PUMP_SET`). Campus scope on every query.

## Screen copy
- Capture button: "Add fuel bill" → camera "Take a photo of the fuel bill" → form "Litres", "Amount (₹)", "Odometer (km)" (pre-filled when the bus recorder knows it) → "Save bill". Location line: "Next to Bus 37 · Indian Oil, Haldwani Road".
- Saved: "Bill saved · ₹9,120 for 96 L (₹95.00/L)". Flags shown as warning chips with these words: Bill and sensor differ · More than the tank holds · Away from approved pumps · Bus GPS was offline · Price above the list · Refuelled too soon · Late-night refuel · Photo used before · Odometer went back · Low km/L since last refuel.
- Transport admin Fuel page gets tabs **Refuels** (log with place, map pin, time, litres, ₹, ₹/L, odometer, km since last, km/L, who, flags, photo, Reviewed), **Pumps** (map, add/remove), **Expenses** (month spend vs budget, ₹/km, flagged spend, worst buses, CSV).
