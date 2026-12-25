# CampusFleet routing server (OSRM)

Self-hosted [OSRM](https://project-osrm.org) with a **car** and a **foot** profile on OpenStreetMap data,
behind Caddy (automatic HTTPS) with a shared-secret header. It replaces paid Google routing for
`/api/geo/directions`, `getRoute` and `getDistanceMatrix` (see `docs/MAPS.md`). Cost: $0 on the Oracle
Cloud Always Free VM already planned for Face ID and the route planner (`../production.md`).

```
Vercel (platform) ──HTTPS + X-OSRM-Secret──▶ Caddy :443 ─┬─ /car/*  ─▶ osrm-car:5000  (MLD, car.lua)
                                                          └─ /foot/* ─▶ osrm-foot:5000 (MLD, foot.lua)
```

## Files

| File | What it does |
|---|---|
| `docker-compose.yml` | `osrm-car`, `osrm-foot` (`ghcr.io/project-osrm/osrm-backend:v6.0.0`, amd64 + arm64), `caddy:2` |
| `Caddyfile` | HTTPS for `OSRM_DOMAIN`; 403 without the right `X-OSRM-Secret`; `/car/*`, `/foot/*` path routing |
| `env.example` | Copy to `.env` (git-ignored): domain, secret, ACME email, extract URL, clip bbox |
| `scripts/build.sh` | Download + md5 check, optional clip, `osrm-extract` → `osrm-partition` → `osrm-customize` for both profiles, atomic switch, restart, smoke test, rollback |

## Map data

Geofabrik has no Uttarakhand-only file. India is split into zones, and **Haldwani / Uttarakhand is in the
Central Zone** (Uttarakhand, Uttar Pradesh, Madhya Pradesh, Chhattisgarh), not the Northern Zone
(checked against the zone polygon on 25 Dec 2026; the Northern Zone ends at longitude 79.49° E, west of Haldwani):

- `https://download.geofabrik.de/asia/india/central-zone-latest.osm.pbf` (about 337 MB, updated daily, `.md5` next to it)
- Index: https://download.geofabrik.de/asia/india.html

`OSRM_CLIP_BBOX` (default in `env.example`: Uttarakhand plus about 30 km) clips the zone with `osmium`
before building. Clear it if campuses or routes ever go outside that box.

## Size estimates

These are planning numbers, not measurements. Check them on the first build with `docker stats` and `du -sh data/*`.

| | Whole Central Zone (337 MB) | Clipped to Uttarakhand |
|---|---|---|
| Build peak RAM (one profile at a time) | 4–7 GB | about 1–2 GB |
| Serving RAM, car + foot | 3–6 GB | about 0.5–1.5 GB |
| Disk per build (car + foot) | 8–12 GB | 1–3 GB |
| Build time on 2 OCPU | 30–60 min | 5–15 min |

The Always Free Ampere A1 allowance is **2 OCPUs and 12 GB RAM** in total, plus 200 GB of block storage
([Oracle docs](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm)).
It is shared with the Face ID service, so use the clipped build. The two most recent builds are kept for rollback.
`mem_limit: 6g` per container is a safety cap; lower it once you have measured.
Oracle may reclaim Always Free instances that stay idle for 7 days (CPU, network and memory all under 20%).
Loaded OSRM graphs and Face ID normally keep memory above that line.

## First deploy (on the VM)

1. Create the VM (Ubuntu 22.04/24.04 aarch64, `VM.Standard.A1.Flex`) in the home region (Mumbai).
   In the VCN security list, open TCP 80 and 443, and UDP 443. On Ubuntu images also open them in iptables:
   `sudo iptables -I INPUT -p tcp -m multiport --dports 80,443 -j ACCEPT && sudo netfilter-persistent save`.
2. Point a DNS A record (e.g. `osrm.<your-domain>`) at the VM's public IP.
3. Install Docker + compose plugin and osmium: `sudo apt install -y docker.io docker-compose-v2 osmium-tool`.
4. Copy this folder to the VM (e.g. `/opt/campusfleet-osrm`), then:
   ```sh
   cp env.example .env
   openssl rand -hex 32        # put it in .env as OSRM_SHARED_SECRET
   nano .env                   # OSRM_DOMAIN, ACME_EMAIL
   ./scripts/build.sh          # builds, starts everything, runs the smoke test
   ```
5. Test from your laptop:
   ```sh
   curl -H "X-OSRM-Secret: <secret>" "https://osrm.<domain>/car/route/v1/driving/79.5105,29.2205;79.5294,29.375?overview=false"
   curl -o /dev/null -w "%{http_code}\n" "https://osrm.<domain>/car/route/v1/driving/79.5105,29.2205;79.5294,29.375"   # 403
   ```
6. In Vercel (production env), set `OSRM_CAR_URL=https://osrm.<domain>/car`,
   `OSRM_FOOT_URL=https://osrm.<domain>/foot` and `OSRM_SHARED_SECRET=<secret>`. Make sure `ROUTING_PROVIDER`
   is unset or `osrm`. Redeploy.

## Weekly refresh (cron)

```sh
sudo crontab -e
# Sundays 03:30 IST (22:00 UTC Saturday) — rebuild from the latest extract, switch, restart, roll back on failure
0 22 * * 6 cd /opt/campusfleet-osrm && ./scripts/build.sh >> /var/log/osrm-refresh.log 2>&1
```

While the two routers restart (a few seconds), platform calls fail and fall back to the haversine
estimate. Those fallbacks are flagged as degraded and are never cached.

## Access control

Vercel functions have no fixed outgoing IP address on the standard plans, so an IP allow-list is not
practical. Caddy rejects every request without the right `X-OSRM-Secret` header with 403. The platform sends the
header only to self-hosted URLs (never to the public demo servers). To rotate the secret, change it in `.env`,
run `docker compose up -d caddy`, then update Vercel and redeploy. There is a short window where calls fall back
to haversine. Caddy has no built-in rate limiting. The platform already limits users (directions 90/min/user)
and caches results for 30 days.

## Geocoding (optional, not self-hosted by default)

Address search uses the public Photon (`photon.komoot.io`) and Nominatim servers, cached for 30 days in Redis
(see `docs/MAPS.md`). If either public server throttles or blocks us, run your own:

- **Photon**: Java + an extract dump from GraphHopper (`https://download1.graphhopper.com/public/`; India
  country dump if published, else planet ≈ 100+ GB). Needs several GB of RAM; probably too much for this VM
  next to Face ID. Then set `PHOTON_URL=https://photon.<domain>` in Vercel.
- **Nominatim**: `mediagis/nominatim` Docker image with the same Geofabrik extract (import needs about 4–8 GB of RAM
  for a small region, then about 1–2 GB to serve). Then set `NOMINATIM_URL=https://nominatim.<domain>`.

The platform can switch servers through env vars, without a code change, as the Nominatim policy requires.
