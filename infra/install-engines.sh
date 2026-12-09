#!/usr/bin/env bash
set -euo pipefail
umask 077
here=$(cd -- "$(dirname -- "$0")" && pwd)
dest=/opt/agent-platform/engines
[[ $(id -u) == 0 ]] || { echo 'Run as the host administrator.' >&2; exit 1; }
docker compose version
free -h
df -h /opt
docker system df
install -d -m 700 "$dest"
exec 9>"$dest/install.lock"
flock -n 9 || exit 1
if [[ ! -e "$dest/.env" ]]; then
  tmp=$(mktemp "$dest/.env.XXXXXX")
  trap 'rm -f "$tmp"' EXIT
  for name in OMNI_ADMIN_PASSWORD OMNI_JWT_SECRET OMNI_API_SECRET OMNI_STORAGE_KEY CLAW_TOKEN; do
    printf '%s=%s\n' "$name" "$(openssl rand -hex 32)" >> "$tmp"
  done
  mv "$tmp" "$dest/.env"
fi
install -m 600 "$here/compose.yml" "$dest/compose.yml"
install -m 644 "$here/openclaw.json" "$dest/openclaw.json"
cd "$dest"
docker compose --env-file .env -f compose.yml config --quiet
docker compose --env-file .env -f compose.yml pull
docker compose --env-file .env -f compose.yml up -d --wait --wait-timeout 240
docker compose --env-file .env -f compose.yml ps
