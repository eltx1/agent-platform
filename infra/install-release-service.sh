#!/usr/bin/env bash
set -euo pipefail
[[ $(id -u) == 0 ]]
src=$(cd "$(dirname "$0")" && pwd)
base=/srv/agent-platform
id agent-release >/dev/null
id agent-web >/dev/null
install -d -m 755 /etc/agent-platform /opt/agent-platform/bin
install -d -o agent-release -g agent-release -m 755 "$base/releases"
install -d -o agent-web -g agent-web -m 700 "$base/web-data"
# Pin the host-key fingerprint published by GitHub, fail closed on mismatch.
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
ssh-keyscan -T 8 -t ed25519 github.com 2>/dev/null > "$tmp/hosts"
ssh-keygen -lf "$tmp/hosts" | grep -Fq 'SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU'
install -m 644 "$tmp/hosts" /etc/agent-platform/github_known_hosts
if [[ ! -e /etc/agent-platform/web.env ]]; then
  ( umask 077; printf 'HOST=127.0.0.1\nPORT=24417\nAPP_ORIGIN=http://127.0.0.1:24417\nDB_PATH=/srv/agent-platform/web-data/workspace.sqlite\nSIGNUP_CODE=%s\n' "$(openssl rand -hex 24)" > /etc/agent-platform/web.env )
fi
if [[ ! -x /opt/agent-platform/bin/node ]]; then
  docker pull node:24.12.0-bookworm-slim
  cid=$(docker create node:24.12.0-bookworm-slim)
  docker cp "$cid:/usr/local/bin/node" "$tmp/node"
  docker rm "$cid" >/dev/null
  install -m 755 "$tmp/node" /opt/agent-platform/bin/node
fi
/opt/agent-platform/bin/node --version
install -m 755 "$src/sync-release.sh" /opt/agent-platform/bin/sync-release
printf 'agent-release ALL=(root) NOPASSWD: /usr/bin/systemctl restart agent-platform-web.service, /usr/bin/systemctl restart agent-platform-video.service\n' > "$tmp/permission"
visudo -cf "$tmp/permission"
install -m 440 "$tmp/permission" /etc/sudoers.d/agent-platform-release
install -m 644 "$src"/agent-platform-*.service "$src"/agent-platform-*.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now agent-platform-sync.timer
systemctl start agent-platform-sync.service
systemctl enable agent-platform-web.service agent-platform-video.service
systemctl start agent-platform-video.service
