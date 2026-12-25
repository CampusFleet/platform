#!/usr/bin/env bash
# Download the OSM extract and build the car + foot OSRM graphs (MLD), then switch the running
# servers to the new build. Used for the first build and by the weekly cron (refresh). See ../README.md.
#
#   ./scripts/build.sh            build + switch + restart + smoke test (rolls back on failure)
#   ./scripts/build.sh --no-swap  build only
set -euo pipefail

cd "$(dirname "$0")/.."
[ -f .env ] || { echo "Missing .env (cp env.example .env)"; exit 1; }
set -a; . ./.env; set +a

IMAGE="ghcr.io/project-osrm/osrm-backend:v6.0.0"
PBF_URL="${OSRM_PBF_URL:-https://download.geofabrik.de/asia/india/central-zone-latest.osm.pbf}"
STAMP="$(date -u +%Y%m%d%H%M)"
BUILD="build-$STAMP"
WORK="data/$BUILD"
THREADS="$(nproc)"

mkdir -p "$WORK/car" "$WORK/foot"
echo "[$(date -u +%FT%TZ)] downloading $PBF_URL"
curl -fL --retry 3 --retry-delay 30 -o "$WORK/region.osm.pbf" "$PBF_URL"
EXPECTED="$(curl -fsL "$PBF_URL.md5" | awk '{print $1}')"
ACTUAL="$(md5sum "$WORK/region.osm.pbf" | awk '{print $1}')"
if [ "$EXPECTED" != "$ACTUAL" ]; then
  echo "md5 mismatch (Geofabrik may have published a new file mid-download); try again later"
  rm -rf "$WORK"
  exit 1
fi

# Optional clip (needs `osmium-tool`: sudo apt install osmium-tool). Cuts memory and build time several-fold.
if [ -n "${OSRM_CLIP_BBOX:-}" ]; then
  echo "[$(date -u +%FT%TZ)] clipping to $OSRM_CLIP_BBOX"
  osmium extract --bbox "$OSRM_CLIP_BBOX" --strategy complete_ways --overwrite \
    -o "$WORK/clip.osm.pbf" "$WORK/region.osm.pbf"
  mv -f "$WORK/clip.osm.pbf" "$WORK/region.osm.pbf"
fi

for PROFILE in car foot; do
  echo "[$(date -u +%FT%TZ)] building $PROFILE"
  ln "$WORK/region.osm.pbf" "$WORK/$PROFILE/region.osm.pbf"
  docker run --rm -v "$PWD/data:/data" "$IMAGE" osrm-extract -p "/opt/$PROFILE.lua" --threads "$THREADS" "/data/$BUILD/$PROFILE/region.osm.pbf"
  docker run --rm -v "$PWD/data:/data" "$IMAGE" osrm-partition --threads "$THREADS" "/data/$BUILD/$PROFILE/region.osrm"
  docker run --rm -v "$PWD/data:/data" "$IMAGE" osrm-customize --threads "$THREADS" "/data/$BUILD/$PROFILE/region.osrm"
  rm -f "$WORK/$PROFILE/region.osm.pbf"
done
rm -f "$WORK/region.osm.pbf"
echo "[$(date -u +%FT%TZ)] built $WORK ($(du -sh "$WORK" | cut -f1))"

[ "${1:-}" = "--no-swap" ] && exit 0

PREVIOUS="$(readlink data/current 2>/dev/null || true)"
# Atomic switch: data/current is a relative symlink, so it resolves inside the containers too.
ln -sfn "$BUILD" data/current.next && mv -Tf data/current.next data/current
docker compose up -d
docker compose restart osrm-car osrm-foot

smoke() {
  # Haldwani → Bhimtal, through Caddy with the shared secret.
  curl -fsS -m 15 -H "X-OSRM-Secret: $OSRM_SHARED_SECRET" \
    "https://$OSRM_DOMAIN/$1/route/v1/$2/79.5105,29.2205;79.5294,29.375?overview=false" | grep -q '"code":"Ok"'
}
ok=0
for _ in 1 2 3 4 5 6 7 8 9 10 11 12; do
  sleep 10
  if smoke car driving && smoke foot foot; then ok=1; break; fi
done

if [ "$ok" != 1 ]; then
  echo "smoke test failed"
  if [ -n "$PREVIOUS" ]; then
    echo "rolling back to $PREVIOUS"
    ln -sfn "$PREVIOUS" data/current.next && mv -Tf data/current.next data/current
    docker compose restart osrm-car osrm-foot
  fi
  exit 1
fi

echo "[$(date -u +%FT%TZ)] serving $BUILD"
# Keep the current and the previous build only.
ls -1d data/build-* | sort | head -n -2 | while read -r old; do
  [ "data/$(readlink data/current)" = "$old" ] || rm -rf "$old"
done
