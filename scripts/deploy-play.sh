#!/usr/bin/env bash
# Deploy only the game: play/ and the homepage that links to it.
# Never deletes anything on the server; replaced files are kept in BACKUP_DIR.
# Usage: npm run deploy:play   (after npm run build:play)
#        SSH_KEY=~/.ssh/some_key npm run deploy:play   to log in with a key
set -euo pipefail
cd "$(dirname "$0")/.."

TARGET="${TARGET:-root@123.57.167.97:/opt/1panel/www/wwwroot/www.skandstudio.com/}"
BACKUP_DIR="${BACKUP_DIR:-/root/skand-backups/$(date +%Y%m%d-%H%M%S)}"
SITE_URL="${SITE_URL:-https://skandstudio.com}"

# The build version ends with the source hash, so a stale build is easy to spot.
version="$(cat play/version.txt)"
source_hash="$(shasum -a 256 scripts/vgworld/vgworld.html | cut -c1-8)"
if [[ "${version##*-}" != "$source_hash" ]]; then
  echo "play/ is older than the game source. Run: npm run build:play" >&2; exit 1
fi
for page in index.html play/index.html; do
  grep -q "$version" "$page" || { echo "$page does not match build $version. Run: npm run build:play" >&2; exit 1; }
done

if [[ "$TARGET" == *:* ]]; then
  # Create the backup folder's parent; reuse one connection so a password is asked once.
  ctl="$(mktemp -d /tmp/skand-ssh.XXXXXX)"
  export RSYNC_RSH="ssh -o ControlMaster=auto -o ControlPath=$ctl/s -o ControlPersist=60"
  [[ -z "${SSH_KEY:-}" ]] || RSYNC_RSH+=" -i $SSH_KEY -o IdentitiesOnly=yes"
  trap '$RSYNC_RSH -O exit "${TARGET%%:*}" 2>/dev/null || true; rm -rf "$ctl"' EXIT
  $RSYNC_RSH "${TARGET%%:*}" "mkdir -p '$BACKUP_DIR'"
else
  mkdir -p "$BACKUP_DIR"
fi

echo "Uploading build $version"
rsync -az --delay-updates --exclude=.DS_Store --backup --backup-dir="$BACKUP_DIR" play index.html "$TARGET"
echo "Uploaded. Replaced files are in $BACKUP_DIR"

live="$(curl -fsS -m 30 "$SITE_URL/play/version.txt?t=$(date +%s)")"
[[ "$live" == "$version" ]] || { echo "Live check FAILED: site serves $live" >&2; exit 1; }
for page in / /play/; do
  html="$(curl -fsS -m 90 "$SITE_URL$page")"
  [[ "$html" == *"$version"* ]] || { echo "Live check FAILED: $page is not the new build" >&2; exit 1; }
done
echo "Live: $SITE_URL/play/?v=$version"
