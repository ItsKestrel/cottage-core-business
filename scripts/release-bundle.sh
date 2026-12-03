#!/usr/bin/env bash
# Builds the release zip users download: the compose files, Caddyfile, .env.example,
# README and LICENSE, under one top folder. Usage: scripts/release-bundle.sh v1.2.3
set -euo pipefail

VERSION="${1:?Usage: scripts/release-bundle.sh VERSION (for example v1.0.0)}"
SLUG=cottage-core-business
cd "$(dirname "$0")/.."

FILES=(
	docker-compose.yml
	docker-compose.caddy.yml
	docker-compose.backup.yml
	caddy/Caddyfile
	.env.example
	README.md
	LICENSE
)
for f in "${FILES[@]}"; do
	[ -f "$f" ] || { echo "Missing $f" >&2; exit 1; }
done

mkdir -p dist
OUT="dist/$SLUG-$VERSION.zip"
rm -f "$OUT"

PY=python3
"$PY" --version >/dev/null 2>&1 || PY=python
"$PY" - "$OUT" "$SLUG" "${FILES[@]}" <<'PY'
import sys, zipfile
out, top, *files = sys.argv[1:]
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
    for f in files:
        z.write(f, f'{top}/{f}')
PY
echo "$OUT"
