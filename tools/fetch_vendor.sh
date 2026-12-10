#!/usr/bin/env sh
# Local copies of the CDN libraries for the offline test harness (the page itself loads them from jsDelivr),
# and the tile tools tests/make_tiles.mjs uses to build the fixture vector tiles.
#   maplibre-gl 5.24.1, three r160 -> vendor/<name>@<version>/package
#   geojson-vt + vt-pbf            -> vendor/tiletools
set -e
cd "$(dirname "$0")/.." && mkdir -p vendor && cd vendor
for spec in maplibre-gl@5.24.1 three@0.160.0; do
  name=${spec%@*}; ver=${spec#*@}
  [ -d "$spec/package" ] && continue
  mkdir -p "$spec" && npm pack "$spec" --silent >/dev/null && tar xzf "$name-$ver.tgz" -C "$spec" && rm "$name-$ver.tgz"
done
mkdir -p tiletools && cd tiletools && { [ -f package.json ] || npm init -y >/dev/null; } && npm install --silent geojson-vt@4.0.3 vt-pbf@3
echo "vendor ready: maplibre-gl@5.24.1, three@0.160.0, tiletools"
