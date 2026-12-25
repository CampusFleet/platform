# Maps, routing and geocoding

Goal: **no paid map API calls on the server.** Routing, distance matrices and geocoding use free
OpenStreetMap services, with caching. Google is used only when an env var explicitly opts in.

## Stack

| Need | Default provider | Code | Cache |
|---|---|---|---|
| Road line on a map (`/api/geo/directions`) | OSRM car (`mode=drive`) / foot (`mode=walk`) | `src/lib/geo/directions.ts` | Redis `geo:dir:v2:<sha>`; coords rounded to 4 decimals (≈ 11 m); 30 days, 365 days for 3+ point stop paths |
| Route distance / legs (`getRoute`), one pair (`getRoadDistance`) | OSRM car `route` | `src/lib/road-distance.ts`, `src/lib/geo/osrm.ts` | Redis `geo:rd:v1:{route,dist}:<provider>:<sha>` 30 days, then the callers' tables |
| Distance matrix (`getDistanceMatrix`) | OSRM car `table`, tiles ≤ 100 × 100 (self-hosted) / ≤ 25 × 25 (public demo) | same | Redis `geo:rd:v1:matrix:…` 30 days, then `place_road_times` |
| Address search (`/api/geo/geocode`) | Photon → Nominatim | `src/lib/geo/geocode.ts` | Redis `geo:gc:v1:<sha>` on the normalised query, 30 days (no match: 1 day) |
| Address of a pin (`/api/geo/reverse-geocode`) | Photon → Nominatim | same | Redis `geo:rgc:v1:<chain>:<lat4>,<lng4>` 30 days |
| Browser map tiles | OpenFreeMap / MapLibre (browser maps work, `src/components/maps/**`) | — | — |

Durable copies of road data stay where they were: `place_road_times` (combined runs), `depot_drive_times`
(fleet areas), `route_stops` distances (fares), and the stop ETA cache (`src/lib/routes/stop-eta.ts`).
There is no table for map geometry. Stop paths live in Redis for 365 days and are rebuilt on a miss, so no migration was needed.

Degraded results (provider error → haversine estimate, `isDegradedFallback: true`) are never cached.
Callers that need real road data (`fares/stop-distances`, `fleet/places`, `fleet/combine-server`) already
refuse them. An OSRM table with an unreachable pair counts as a failure; it is never stored as 0 km.

## Cost

| Item | Cost |
|---|---|
| OSRM car + foot on the Oracle Always Free ARM VM (`infra/osrm/`) | $0 |
| Photon public API, Nominatim public API | $0 (fair use, see limits) |
| Redis cache (existing Upstash) | $0 extra (small keys) |
| Google Routes / Geocoding | $0 unless `ROUTING_PROVIDER=google` or `GEOCODE_PROVIDER=google` is set |

## Provider selection

**Routing** (`resolveRoutingProvider()` in `road-distance.ts`, `directionsSource()` in `geo/directions.ts`):

| `ROUTING_PROVIDER` | Car / foot URL set | Development (`NODE_ENV` ≠ production) | Production |
|---|---|---|---|
| unset or `osrm` | yes | that URL | that URL |
| unset or `osrm` | no | public demo (`router.project-osrm.org` car, `routing.openstreetmap.de/routed-foot` foot) | **haversine** + one warning log (`/api/geo/directions` returns `fallback_waypoints`) |
| `haversine` | — | haversine | haversine |
| `google` | — | Google Routes (needs `GOOGLE_MAPS_API_KEY`) | Google Routes |

A public demo URL set explicitly in production is also refused. Before this change, a Google key in the
environment made Google the default; that auto-detection is gone.

**Geocoding** (`geocodeProviderChain()`): `photon` → `nominatim`; with `GEOCODE_PROVIDER=google` (and a key),
Google is tried first. `PHOTON_URL=off` / `NOMINATIM_URL=off` removes one.

## Environment variables

| Variable | Default | Used for |
|---|---|---|
| `ROUTING_PROVIDER` | `osrm` | `osrm`, `haversine`, or `google` (paid, opt-in) |
| `OSRM_CAR_URL` | — (dev: public demo) | Self-hosted car router, e.g. `https://osrm.example.org/car`. `OSRM_BASE_URL` is still read as a legacy alias |
| `OSRM_FOOT_URL` | — (dev: public demo) | Self-hosted foot router, e.g. `https://osrm.example.org/foot` |
| `OSRM_SHARED_SECRET` | — | Sent as `X-OSRM-Secret` to self-hosted URLs only (secret; server env only) |
| `GEOCODE_PROVIDER` | — | `google` to put Google first in the geocode chain (paid) |
| `PHOTON_URL` | `https://photon.komoot.io` | Photon server, or `off` |
| `NOMINATIM_URL` | `https://nominatim.openstreetmap.org` | Nominatim server, or `off` |
| `GEOCODE_VIEWBOX` | `77.5,28.7,81.1,31.5` (Uttarakhand) | Bias box `minLon,minLat,maxLon,maxLat`: Photon gets its centre, Nominatim the `viewbox` |
| `GEOCODE_COUNTRY` | `in` | Nominatim `countrycodes`; Photon results from other countries are dropped |
| `GEO_CONTACT_EMAIL` | `TERMS_CONTACT_EMAIL` | Contact in the `User-Agent` sent to OSM services |
| `GOOGLE_MAPS_API_KEY` | — | Only read when one of the Google opt-ins is set |

## Limits and usage policies

- **OSRM public demo** (`router.project-osrm.org`, `routing.openstreetmap.de`, run by FOSSGIS): "restricted to
  reasonable, non-commercial use-cases. Do not exceed 1 request per second", no uptime guarantee, display
  attribution, valid User-Agent ([OSRM demo server wiki](https://github.com/Project-OSRM/osrm-backend/wiki/Demo-server),
  [routing.openstreetmap.de/about](https://routing.openstreetmap.de/about.html)). So we use it in development only, behind a
  global 1 req/s slot (`waitForGlobalSlot`, Redis `geo:slot:osrm-public-<profile>`).
- **Nominatim** ([usage policy](https://operations.osmfoundation.org/policies/nominatim/)): absolute maximum
  1 request/s for the whole application, an identifying User-Agent, attribution, results cached on our side,
  switchable without a software update, **no autocomplete**. What the platform does:
  - global 1 req/s slot (Redis `geo:slot:nominatim`). When no slot is free within 1.5 s, the call is skipped, not queued.
  - `User-Agent: CampusFleet/1.0 (<GEO_CONTACT_EMAIL>)`.
  - 30-day cache, plus a 1-day cache for "no match".
  - `NOMINATIM_URL` to switch or disable the server.
  - The onboarding address box searches as you type (350 ms debounce, `HomePickupSection`), so Photon,
    which is built for search-as-you-type, answers first. Nominatim is asked only when Photon fails or finds
    nothing, and the fuzzy "did you mean" queries use Photon only.
  - If OSMF ever objects, set `NOMINATIM_URL=off` or self-host it (`infra/osrm/README.md`).
- **Photon** ([photon.komoot.io](https://photon.komoot.io)): "You can use the API for your project, but please be
  fair - extensive usage will be throttled. We do not guarantee for the availability".
- **Per-user limits** (Redis, fail open): directions `geo:dir:rl:<userId>` 90/min, geocode `geo:gc:rl:<userId>`
  20/min, reverse `geo:rgc:rl:<userId>` 20/min. All three routes require a session.
- **OSRM requests**: up to 50 waypoints per directions request; self-hosted routers run with
  `--max-table-size 200` (100 × 100 tiles) and `--max-viaroute-size 100`.
- **Quality**: OSRM has no live traffic. Durations come from the OSM speed profile and are usually shorter
  than real bus times on hill roads. ETAs and plans already add their own margins.

## Attribution (required)

- **OpenStreetMap data** (OSRM, Photon, Nominatim, OpenFreeMap tiles) is ODbL. Show "© OpenStreetMap" linking to
  `https://www.openstreetmap.org/copyright` in a corner of every map, or next to it
  ([OSMF attribution guidelines](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines)). Address
  search results must also credit OpenStreetMap ("Geocoders that use OpenStreetMap data must credit
  OpenStreetMap"). Put a small "Search by OpenStreetMap" line under the address suggestions.
- **OpenFreeMap tiles**: "OpenFreeMap © OpenMapTiles Data from OpenStreetMap" (as on
  [openfreemap.org](https://openfreemap.org)).
- **routing.openstreetmap.de** (dev only) also asks for a link to "fix the map" (`https://www.openstreetmap.org/fixthemap`).

## Deploying OSRM

See `infra/osrm/README.md`: Oracle Always Free ARM VM, Geofabrik **India Central Zone** extract (Uttarakhand is
in Central, not Northern) clipped to Uttarakhand, `osrm-extract` / `osrm-partition` / `osrm-customize` (MLD) for car and
foot, two `osrm-routed` containers behind Caddy (HTTPS + `X-OSRM-Secret`), weekly cron refresh with rollback.
Then set `OSRM_CAR_URL`, `OSRM_FOOT_URL` and `OSRM_SHARED_SECRET` in Vercel. Until then, production routing uses haversine
estimates. Fares, depot drive times and combined runs refuse non-road data, so they report "road map service
not available" instead of storing estimates.

## Tests

`src/test/maps-routing.test.ts` (provider selection, foot vs car, cache rounding and TTLs, matrix tiling,
Redis route cache, secret header) and `src/test/geocode-chain.test.ts` (chain, bias, User-Agent, cache,
session, rate limit, reverse).
