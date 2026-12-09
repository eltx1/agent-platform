#!/usr/bin/env bash
# One-time host setup. Run as root from a reviewed copy of this repository.
set -euo pipefail
[[ $(id -u) == 0 ]]
base=/srv/agent-platform
install -d -m 755 "$base"
for account in agent-release agent-web; do
  if ! id "$account" >/dev/null 2>&1; then
    useradd --system --create-home --home-dir "$base/$account" --shell /usr/sbin/nologin "$account"
  fi
  test "$(getent passwd "$account" | cut -d: -f6)" = "$base/$account"
done
install -d -o agent-release -g agent-release -m 700 "$base/agent-release/.ssh"
key="$base/agent-release/.ssh/repository"
if [[ ! -f "$key" ]]; then
  runuser -u agent-release -- ssh-keygen -q -t ed25519 -N '' -C agent-platform-readonly -f "$key"
fi
echo 'Add this public deploy key to eltx1/agent-platform with read-only access:'
cat "$key.pub"
