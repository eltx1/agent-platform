#!/bin/bash
# Explicit operator phases. Nothing here activates routing or restarts the web stack.
set -Eeuo pipefail
export PATH=/opt/agent-platform/bin:/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C
unset NODE_OPTIONS NODE_PATH
umask 077
trap 'echo "Stage stopped at line $LINENO" >&2' ERR
base=/srv/agent-platform
u=agent-tenant
home=$base/$u
app=/opt/agent-platform/tenant-pilot
src=$app/infra/tenant
host=$src/host
conf=/etc/agent-platform/tenant-pilot
units=/etc/systemd/system
img=$base/lord-pilot-disk/volume.ext4
die(){ echo "$1" >&2; exit 1; }
[[ $EUID == 0 && $# == 2 && $2 == mohamedwahieed ]] || die 'Use an explicit phase and the approved test account as administrator'
[[ $(readlink "$base/releases/current") == c185d24160f7c0a08a63e7ff0a45aebe3d98770c &&
   $(realpath "$app") == "$app" && $(stat -c %u "$app") == 0 &&
   $(realpath "$0") == "$host/stage.sh" ]] || die 'Review code installation or web release'
cd "$app"
exec 8>/run/lord-pilot-stage.lock
# A completed phase may still have a short-lived child closing its copy
# of the descriptor. Keep exclusive access and fail on real contention.
flock -w 5 8 || die 'Another staging process is active'
systemctl is-active --quiet agent-platform-web
systemctl is-active --quiet agent-platform-agent
node "$host/validate.mjs" "$2" inspect
available(){ df -B1 --output=avail "$1" | tail -1; }
(( $(available "$base") >= 8*1024**3 )) || die 'Host reserve'
if [[ $1 == inspect ]]; then
  [[ ! -e $home && ! -e $conf && ! -e $img ]]
  grep -qw cpu /sys/fs/cgroup/cgroup.controllers
  grep -qw pids /sys/fs/cgroup/cgroup.controllers
  grep -qw memory /sys/fs/cgroup/cgroup.controllers
  [[ $(awk '/MemAvailable:/{print $2}' /proc/meminfo) -gt 4194304 ]]
  (( $(available "$base") > 21*1024**3 )) || die 'Insufficient room for private filesystem and host reserve'
  ! getent passwd "$u" >/dev/null || die 'Review existing user'
  echo 'Fresh pilot prerequisites confirmed'
  exit
fi
if [[ $1 == packages ]]; then
  [[ ! -e $home && ! -e $conf && ! -e $img ]]
  deps=(uidmap rootlesskit slirp4netns)
  simulation=$(apt-get -s install --no-install-recommends "${deps[@]}")
  grep -q '0 upgraded, .* 0 to remove' <<< "$simulation"
  if grep '^Inst ' <<< "$simulation" | grep -Ev '^Inst (libslirp0|libsubid4|uidmap|rootlesskit|slirp4netns) '; then die 'Review unexpected package changes'; fi
  DEBIAN_FRONTEND=noninteractive NEEDRESTART_MODE=l apt-get install -y --no-remove --no-install-recommends "${deps[@]}"
  exit
fi
if [[ $1 == disk ]]; then
  [[ ! -e $home && ! -L $home && ! -e $conf && ! -e $base/lord-pilot-disk ]]
  if getent passwd "$u" >/dev/null || getent group "$u" >/dev/null; then die 'Review existing account'; fi
  for b in rootlesskit newuidmap newgidmap slirp4netns; do command -v "$b" >/dev/null; done
  (( $(available "$base") > 21*1024**3 )) || die 'Host reserve before allocation'
  mountUnit=$(systemd-escape -p --suffix=mount "$home")
  file=$units/$mountUnit
  [[ ! -e $file && ! -L $file ]]
  mkdir -m 0700 "$base/lord-pilot-disk" "$home"
  # Never format an existing disk, partition, or previous image.
  (set -C; : >"$img")
  fallocate -l 12G "$img"
  mkfs.ext4 -q -F -m 0 -E nodiscard "$img"
  (( $(stat -c %b "$img")*512 >= 12*1024**3 && $(available "$base") >= 8*1024**3 ))
  cat >"$file" <<UNIT
[Unit]
Description=Lord single-owner capped storage
RequiresMountsFor=$base/lord-pilot-disk
[Mount]
What=$img
Where=$home
Type=ext4
Options=loop,nosuid,nodev,nodiscard
[Install]
WantedBy=multi-user.target
UNIT
  chmod 0644 "$file"
  systemctl daemon-reload
  systemctl enable --now "$mountUnit"
  mountpoint -q "$home"
  useradd -M -U -d "$home" -s /usr/sbin/nologin "$u"
  uid=$(id -u "$u")
  chmod 0700 "$home"
  chown "$u:$u" "$home"
  install -d -m 0700 -o "$u" -g "$u" "$home/runtime" "$home/bridge"
  drop=$units/user@$uid.service.d
  mkdir -m 0755 "$drop"
  printf '[Unit]\nRequiresMountsFor=%s\n[Service]\nDelegate=cpu memory pids\n' "$home" >"$drop/90-lord.conf"
  chmod 0644 "$drop/90-lord.conf"
  systemctl daemon-reload
  loginctl enable-linger "$u"
  systemctl start "user@$uid.service"
  echo 'Dedicated user and capped filesystem provisioned'
  exit
fi
mountpoint -q "$home"
uid=$(id -u "$u")
[[ $(stat -c '%u:%a' "$home") == "$uid:700" && $(id -nG "$u") == "$u" ]]
asuser(){
  runuser -u "$u" -- env -i PATH="$PATH" HOME="$home" USER="$u" LOGNAME="$u" \
    XDG_RUNTIME_DIR="/run/user/$uid" DOCKER_HOST="unix:///run/user/$uid/docker.sock" \
    LORD_CHROMIUM_POLICY="$app/browser.json" LORD_PILOT_MODEL_SOCKET="$home/bridge/model.sock" "$@"
}
if [[ $1 == engine ]]; then
  asuser bash "$host/engine.sh"
  exit
fi
[[ -S /run/user/$uid/docker.sock ]]
asuser docker info --format '{{json .}}' | asuser node --input-type=module -e '
import {readFileSync} from "node:fs";
import {checkDaemon,checkStorage} from "./infra/tenant/guards.mjs";
const info=JSON.parse(readFileSync(0,"utf8"));
checkDaemon(info);
checkStorage(process.argv[1],info.DockerRootDir,true);
' "$home/runtime"
case "$1" in
  image)
    [[ $(awk '/MemAvailable:/{print $2}' /proc/meminfo) -gt 4194304 ]]
    asuser env DOCKER_BUILDKIT=0 docker build -t lord-tenant:2026.12.17 "$src"
    (( $(available "$home") >= 2*1024**3 ))
    df -h "$home" "$base"
    ;;
  viewer)
    policy=cc3e61cabda6bbc1e53e54d27ba4d55a9d3be829b6dd1a596f4a7b31b1cc7849
    if [[ ! -e browser.json ]]; then
      tmp=$(mktemp "$app/.policy.XXXXXX")
      cp "$app/infra/vendor/seccomp_profile.json" "$tmp"
      echo "$policy  $tmp" | sha256sum -c -
      chmod 0444 "$tmp"
      mv -nT "$tmp" browser.json
    fi
    echo "$policy  browser.json" | sha256sum -c -
    if [[ ! -e viewer ]]; then bash "$src/pilot/install-viewer.sh" "$app/viewer" 8>&-; fi
    runuser -u agent-web -- test -r "$app/viewer/core/rfb.js"
    ;;
  services)
    for f in "$host"/lord-pilot-*; do
      dest=$units/$(basename "$f")
      [[ ! -e $dest && ! -L $dest ]]
    done
    node "$host/plan.mjs" "$2" "$uid"
    install -m 0644 "$host"/lord-pilot-* "$units/"
    systemctl daemon-reload
    systemctl start lord-pilot-model.socket
    ;;
  peers)
    [[ -S $home/bridge/model.sock && ! -e $home/pilot ]]
    asuser node "$src/pilot/setup.mjs" "$home/pilot"
    ;;
  check)
    [[ $(cat "$home/pilot/mode") == socket ]]
    asuser node "$src/pilot/check.mjs" "$home/pilot"
    ;;
  broker)
    systemctl start lord-pilot-broker
    for i in {1..20}; do
      if [[ $(curl -s --max-time 2 -o /dev/null -w '%{http_code}' -X POST http://127.0.0.1:24191/browser || true) == 401 ]]; then break; fi
      sleep 1
    done
    node "$host/validate.mjs" "$2" status
    ;;
  smoke) node "$host/validate.mjs" "$2" smoke ;;
  *) die 'Unknown stage' ;;
esac
