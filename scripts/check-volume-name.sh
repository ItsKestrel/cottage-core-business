#!/usr/bin/env bash
# Checks that switching docker-compose.yml from `build: .` (the old file, from git) to the
# published `image:` keeps the same data volume, so an existing install opens its data.
# Usage: scripts/check-volume-name.sh [old-git-revision]
set -euo pipefail
cd "$(dirname "$0")/.."

# Without a revision, uses the newest commit whose file still says `build: .`.
OLD_REV="${1:-}"
if [ -z "$OLD_REV" ]; then
	for rev in $(git rev-list HEAD -- docker-compose.yml); do
		if git show "$rev:docker-compose.yml" | grep -q 'build: \.'; then OLD_REV="$rev"; break; fi
	done
fi
[ -n "$OLD_REV" ] || { echo "No commit with the old build-based docker-compose.yml" >&2; exit 1; }
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
git show "$OLD_REV:docker-compose.yml" > "$tmp/old.yml"

# Compose names the project after this folder, so both files are read from here.
volume() {
	docker compose --project-directory . -f "$1" config --format json |
		node -e "const c=JSON.parse(require('fs').readFileSync(0,'utf8'));console.log(c.volumes['cottage-data'].name)"
}
old="$(volume "$tmp/old.yml")"
new="$(volume docker-compose.yml)"
echo "old: $old"
echo "new: $new"
[ "$old" = "$new" ] && echo "same volume" || { echo "DIFFERENT volume" >&2; exit 1; }
