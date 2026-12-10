#!/usr/bin/env bash
# Runs as agent-release. The web worker has no access to this account or key.
set -euo pipefail
base=/srv/agent-platform
store="$base/releases"
repo="$base/agent-release/repo.git"
export GIT_SSH_COMMAND="ssh -F /dev/null -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o UserKnownHostsFile=/etc/agent-platform/github_known_hosts -i $base/agent-release/.ssh/repository"
exec 9>"$base/agent-release/sync.lock"
flock -n 9 || exit 0
if [[ ! -d "$repo" ]]; then
  git init --bare "$repo" >/dev/null
fi
git --git-dir="$repo" fetch --quiet --depth=1 git@github.com:eltx1/agent-platform.git refs/heads/release/staging
rev=$(git --git-dir="$repo" rev-parse FETCH_HEAD)
previous=$(readlink "$store/current" || true)
if [[ "$previous" == "$rev" ]] && systemctl is-active --quiet agent-platform-web.service; then exit 0; fi
if [[ ! -d "$store/$rev" ]]; then
  temp=$(mktemp -d "$store/.release.XXXXXX")
  trap 'rm -rf -- "$temp"' EXIT
  git --git-dir="$repo" archive "$rev" server.mjs lib public | tar -x -C "$temp"
  chmod -R a+rX "$temp"
  mv "$temp" "$store/$rev"
fi
point_to() {
  ln -sfn "$1" "$store/.current-next"
  mv -Tf "$store/.current-next" "$store/current"
}
point_to "$rev"
if sudo -n /usr/bin/systemctl restart agent-platform-web.service; then
  for i in {1..15}; do
    if curl --max-time 2 -fsS http://127.0.0.1:24417/health >/dev/null; then
      sudo -n /usr/bin/systemctl restart agent-platform-video.service
      echo "Healthy release $rev"; exit 0
    fi
    sleep 1
  done
fi
if [[ -n "$previous" && "$previous" != "$rev" ]]; then
  point_to "$previous"
  sudo -n /usr/bin/systemctl restart agent-platform-web.service
  sudo -n /usr/bin/systemctl restart agent-platform-video.service
fi
echo 'Health check failed; inspected release required.' >&2
exit 1
