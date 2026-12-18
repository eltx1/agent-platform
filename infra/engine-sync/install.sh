#!/bin/bash
# One-time host bootstrap, run from a pinned and reviewed checkout.
set -Eeuo pipefail
umask 077
[[ $EUID == 0 ]]
cd "$(dirname "$(realpath "$0")")"
dest=/usr/local/lib/lord-engine-sync
for cmd in docker git python3 runuser flock ssh; do command -v "$cmd" >/dev/null; done
test -f /srv/agent-platform/agent-release/.ssh/repository
test -f /opt/agent-platform/engines/compose.yml
test -x /opt/agent-platform/bin/node
systemctl is-active --quiet lord-live-broker.service
if systemctl is-active --quiet lord-engine-sync.service; then exit 1; fi
install -d -o root -g root -m 0700 "$dest"
install -m 0600 sync.py images.py ../tenant/live/upgrade-shared.{mjs,sh} ../tenant/Dockerfile "$dest/"
install -m 0644 lord-engine-sync.{service,timer} /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now lord-engine-sync.timer
systemctl start --no-block lord-engine-sync.service
