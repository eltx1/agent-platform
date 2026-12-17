#!/bin/bash
# Invoke as agent-tenant with its own HOME. The operator must already have
# provisioned the capped filesystem, subordinate IDs and delegated user manager.
set -euo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C
die(){ printf 'Lord engine: %s\n' "$1" >&2; exit 1; }
[[ $# == 0 && $EUID != 0 && $(id -un) == agent-tenant &&
   ${HOME:-} == /srv/agent-platform/agent-tenant ]] || die 'Dedicated service user required'
[[ ! -w /run/docker.sock && " $(id -nG) " != *' docker '* && " $(id -nG) " != *' sudo '* ]] ||
  die 'Unexpected system privileges'
export XDG_RUNTIME_DIR=/run/user/$EUID
export DBUS_SESSION_BUS_ADDRESS=unix:path=$XDG_RUNTIME_DIR/bus
export DOCKER_HOST=unix://$XDG_RUNTIME_DIR/docker.sock
unset DOCKER_CONTEXT DOCKER_CONFIG DOCKER_TLS_VERIFY DOCKER_CERT_PATH DOCKER_API_VERSION
for dir in "$HOME" "$HOME/runtime" "$XDG_RUNTIME_DIR"; do
  [[ -d $dir && $(realpath "$dir") == "$dir" && $(stat -c '%u:%a' "$dir") == "$EUID:700" ]] ||
    die 'Expected private, dedicated home, runtime and user bus directories'
done
cd "$HOME"
mountpoint -q "$HOME" && [[ $(stat -c %d .) == "$(stat -c %d runtime)" ]] ||
  die 'Expected a mounted tenant filesystem for both runtime and Docker'
[[ -S $XDG_RUNTIME_DIR/bus ]] || die 'Start the tenant systemd user manager first'
for binary in newuidmap newgidmap slirp4netns rootlesskit dockerd docker containerd runc curl; do
  command -v "$binary" >/dev/null || die "Missing $binary"
done
for map in /etc/subuid /etc/subgid; do
  awk -F: -v uid="$EUID" '($1=="agent-tenant" || $1==uid) && $3>=65536 {ok=1} END{exit !ok}' "$map" ||
    die "Missing subordinate ID block in $map"
done
controllers=/sys/fs/cgroup/user.slice/user-$EUID.slice/user@$EUID.service/cgroup.controllers
for controller in cpu memory pids; do
  grep -qw "$controller" "$controllers" || die "No $controller delegation"
done
[[ -x /opt/agent-platform/bin/node ]] || die 'Missing application Node binary'
[[ $(dockerd --version) == 'Docker version 29.1.3,'* ]] || die 'Review installed Docker version'
rootlesskit /usr/bin/true || die 'Rootless namespaces unavailable'
exec 9>"$XDG_RUNTIME_DIR/lord-engine.lock"
flock -n 9 || die 'Another installation in progress'
unit=lord-engine.service
socket=$XDG_RUNTIME_DIR/docker.sock
units=$HOME/.config/systemd/user
bin=$HOME/.local/libexec
data=$HOME/.local/share/docker
for dir in "$units" "$bin" "$data"; do
  [[ $(realpath -m "$dir") == "$dir" ]] || die 'Unexpected link in tenant paths'
  mkdir -p "$dir"
  [[ $(stat -c %d "$dir") == "$(stat -c %d runtime)" ]] || die 'Wrong storage device'
done
work=$(mktemp -d "$HOME/.engine.XXXXXXXX")
started=0
cleanup(){
  if [[ $started == 1 ]]; then systemctl --user stop "$unit" || true; fi
  rm -rf -- "$work"
}
trap cleanup EXIT
# A retry may reuse identical files. Never replace an operator's configuration.
publish(){
  if [[ -e $2 || -L $2 ]]; then
    [[ -f $2 && ! -L $2 ]] && cmp -s "$1" "$2" || die "Existing $2 differs"
  else
    ln "$1" "$2"
  fi
}
# Only the launcher is needed. The upstream setup tool expects a different
# CLI layout and would select a Docker context on behalf of the account.
sha=8eb00d61b5e78ffc0dcd628f056389b5859cc61d6fe3ce17b4a3a4b08143c8a5
launcher=$bin/dockerd-rootless.sh
if [[ ! -e $launcher && ! -L $launcher ]]; then
  curl -q --proto '=https' --max-time 45 --retry 2 -fsS \
    https://raw.githubusercontent.com/moby/moby/docker-v29.1.3/contrib/dockerd-rootless.sh -o "$work/launcher"
  printf '%s  %s\n' "$sha" "$work/launcher" | sha256sum --check --status || die 'Unexpected upstream launcher'
  chmod 0700 "$work/launcher"
  publish "$work/launcher" "$launcher"
fi
[[ -f $launcher && ! -L $launcher && -x $launcher ]] || die 'Missing executable launcher'
printf '%s  %s\n' "$sha" "$launcher" | sha256sum --check --status || die 'Unverified launcher'
cat > "$work/service" <<'UNIT'
[Unit]
Description=Lord tenant rootless Docker
Requires=dbus.socket
ConditionPathIsMountPoint=%h
StartLimitIntervalSec=120
StartLimitBurst=3
[Service]
Environment=PATH=/usr/sbin:/usr/bin:/sbin:/bin
# Never inherit a different session's login defaults from the system.
Environment=HOME=/srv/agent-platform/agent-tenant
Environment=XDG_RUNTIME_DIR=/run/user/%U
Environment=DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/%U/bus
Environment=XDG_CONFIG_HOME=/srv/agent-platform/agent-tenant/.config
Environment=XDG_DATA_HOME=/srv/agent-platform/agent-tenant/.local/share
Environment=DOCKERD_ROOTLESS_ROOTLESSKIT_NET=slirp4netns
Environment=DOCKERD_ROOTLESS_ROOTLESSKIT_DISABLE_HOST_LOOPBACK=true
UnsetEnvironment=_DOCKERD_ROOTLESS_CHILD DOCKERD DOCKERD_ROOTLESS_ROOTLESSKIT_FLAGS
ExecStart=%h/.local/libexec/dockerd-rootless.sh --host=unix:///run/user/%U/docker.sock --data-root=%h/.local/share/docker --feature=containerd-snapshotter=false --storage-driver=overlay2 --exec-opt=native.cgroupdriver=systemd --log-driver=local
Restart=on-failure
RestartSec=5s
TimeoutStartSec=90s
TimeoutStopSec=90s
LimitCORE=0
Delegate=yes
Type=notify
NotifyAccess=all
KillMode=mixed
[Install]
WantedBy=default.target
UNIT
[[ ! -e $HOME/.config/docker/daemon.json && ! -L $HOME/.config/docker/daemon.json ]] ||
  die 'Review existing daemon configuration'
publish "$work/service" "$units/$unit"
systemctl --user daemon-reload
[[ $(systemctl --user show -p FragmentPath --value "$unit") == "$units/$unit" &&
   -z $(systemctl --user show -p DropInPaths --value "$unit") ]] || die 'Unexpected user unit'
if ! systemctl --user is-active --quiet "$unit"; then
  [[ ! -e $socket && ! -L $socket ]] || die 'Another user daemon may own the socket'
  started=1
  systemctl --user start "$unit"
fi
[[ -S $socket && ! -L $socket && -O $socket ]] || die 'Unexpected engine socket'
docker --host "$DOCKER_HOST" info --format '{{json .}}' | /opt/agent-platform/bin/node -e '
  const d=JSON.parse(require("node:fs").readFileSync(0,"utf8"));
  if (!d.SecurityOptions?.includes("name=rootless") || d.Driver !== "overlay2" ||
      d.DriverStatus?.some(([k])=>k==="driver-type") || d.DockerRootDir !== process.argv[1] ||
      d.CgroupDriver !== "systemd" || String(d.CgroupVersion) !== "2" ||
      !d.MemoryLimit || !d.SwapLimit || !d.CpuCfsQuota || !d.PidsLimit) {
    console.error("Check rootless engine, storage and cgroup controller support");
    process.exit(1);
  }
' "$data"
systemctl --user enable "$unit"
started=0
echo 'Lord user engine ready. Rootless, overlay2, systemd cgroup v2. Verify container limits during pilot.'
