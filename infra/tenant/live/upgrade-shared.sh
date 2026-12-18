#!/bin/bash
# Run once per reviewed release from a fresh root-owned /opt/agent-platform
# staging directory. This updates an existing all-account installation only.
set -Eeuo pipefail
trap 'echo "Runtime preflight failed at line $LINENO" >&2' ERR
umask 077
export PATH=/opt/agent-platform/bin:/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C
unset NODE_OPTIONS NODE_PATH NODE_USE_ENV_PROXY
base=/srv/agent-platform
opt=/opt/agent-platform
live=$opt/tenant-live
pilot=$opt/tenant-pilot
web=agent-platform-web.service
worker=agent-platform-agent.service
broker=lord-live-broker.service
model=lord-pilot-model.service
auto=0
if [[ $# == 2 && $2 == auto ]]; then
  auto=1
  set -- "$1"
fi
state=/var/lib/lord-engine-sync
images(){ /usr/bin/python3 -I /usr/local/lib/lord-engine-sync/images.py "$@"; }
router(){
  local status
  status=$(curl -q --noproxy '*' -s --max-time 5 -o /dev/null -w '%{http_code}' \
    -H 'Content-Type: application/json' -d '{}' http://127.0.0.1:24128/v1/chat/completions) || return 1
  [[ $status == 401 || $status == 403 ]]
}
[[ $EUID == 0 && $# == 1 && $1 =~ ^[0-9a-f]{40}$ ]]
[[ $0 =~ ^/opt/agent-platform/[A-Za-z0-9._-]+/infra/tenant/live/upgrade-shared.sh$ && $(realpath "$0") == "$0" ]]
stage=${0%/infra/tenant/live/upgrade-shared.sh}
[[ $stage != "$live" && $stage != "$pilot" && $stage != "$opt/bin" ]]
unsafe=$(find "$stage" \( ! -user root -o -type l -o -perm -0002 -o \( ! -group root -a -perm -0020 \) \) -print -quit)
[[ -z $unsafe ]]
cd "$stage"
exec 8>/run/lord-tenant-live.lock
flock -n 8 || exit 75
lock=$base/agent-release/sync.lock
[[ -f $lock && ! -L $lock ]]
exec 9<"$lock"
flock -w 30 9 || exit 75
release=$base/releases/$1
[[ $(readlink "$base/releases/current") == "$1" && $(realpath "$base/releases/current") == "$release" ]]
cmp -s server.mjs "$release/server.mjs"
for tree in lib public; do diff -qr --no-dereference "$tree" "$release/$tree" >/dev/null; done
uid=$(id -u agent-tenant)
[[ $uid =~ ^[1-9][0-9]*$ && $(stat -c %u "$base/agent-tenant") == "$uid" ]]
slice=user-$uid.slice
group=/sys/fs/cgroup/user.slice/$slice
[[ $(systemctl show "$slice" -p ControlGroup --value) == "/user.slice/$slice" ]]
[[ $(systemctl show "$broker" -p WorkingDirectory --value) == "$live" ]]
systemctl show "$model" -p ExecStart --value | grep -Fq "$pilot/infra/tenant/pilot/host-model.mjs"
[[ $(realpath "/proc/$(systemctl show "$web" -p MainPID --value)/cwd") == "$release" ]]
active(){
  local service
  for service in "$@"; do systemctl is-active --quiet "$service" || return 1; done
}
ready(){
  local i
  for i in {1..40}; do
    if [[ $(curl -q --noproxy '*' -s --max-time 2 -o /dev/null -w '%{http_code}' -X POST http://127.0.0.1:24191/browser || true) == 401 ]]; then return 0; fi
    sleep 1
  done
  return 1
}
webready(){
  local i
  for i in {1..20}; do
    if curl -q --noproxy '*' -fs --max-time 2 http://127.0.0.1:24417/health | grep -Fq '"status":"ok"'; then return 0; fi
    sleep 1
  done
  return 1
}
gate(){ node --no-warnings infra/tenant/live/upgrade-shared.mjs "$@"; }
active nginx "$slice" "$web" "$worker" "$broker" lord-pilot-model.socket lord-live-egress.socket
webready
ready
if (( auto )); then
  [[ $(systemctl show "$broker" -p User --value) == agent-tenant ]]
  [[ $(systemctl show "$web" -p User --value) == agent-web ]]
  [[ $(systemctl show "$worker" -p User --value) == agent-web ]]
  [[ $(systemctl show "$model" -p DynamicUser --value) == yes || $(systemctl show "$model" -p User --value) =~ ^agent-[a-z-]+$ ]]
  exec 7>"$opt/engines/install.lock"
  flock -n 7 || exit 75
  router
  gate idle || exit 75
  images prepare "$1"
else
  gate idle
fi
snapshot=$(mktemp -d /var/backups/lord-shared.XXXXXXXX)
echo "Protected recovery directory $snapshot"
files=(infra/broker.mjs infra/tenant/{pool,guards,docker,gateway,native,native-work,native-github,native-preferences,native-skills,native-sessions,native-session-metrics,native-memory,native-catalog,native-insights,native-identity,native-diagnostics,native-tabs}.mjs infra/tenant/openclaw.example.json infra/tenant/pilot/{host-model,peer}.mjs infra/tenant/live/{peer,network}.mjs)
if (( auto )); then
  files+=(infra/tenant/pilot/guard.mjs infra/tenant/viewer.mjs)
else
  files+=(infra/tenant/live/rollout.mjs)
fi
changed=()
destination(){
  if [[ $1 == infra/tenant/pilot/host-model.mjs ]]; then echo "$pilot/$1"; else echo "$live/$1"; fi
}
for file in "${files[@]}"; do
  dest=$(destination "$file")
  [[ $(realpath "$(dirname "$dest")") == "$(dirname "$dest")" && $(stat -c %u "$(dirname "$dest")") == 0 ]]
  if [[ $file == *.json ]]; then node -e 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))' "$file"
  else node --check "$file"; fi
  if [[ ! -e $dest && ! -L $dest && $file == infra/tenant/native*.mjs ]]; then
    touch "$snapshot/${file//\//-}.absent"
    changed+=("$file")
    continue
  fi
  [[ -f $dest && ! -L $dest && $(realpath "$dest") == "$dest" && $(stat -c %u "$dest") == 0 ]]
  cp -a "$dest" "$snapshot/${file//\//-}"
  if ! cmp -s "$file" "$dest"; then changed+=("$file"); fi
done
if (( auto )); then
  if (( ! ${#changed[@]} )) && [[ ! -e .image-change && $(<"$group/memory.max") != max ]]; then
    gate ready 0
    rm -r -- "$snapshot"
    echo "No runtime changes. Services left running."
    exit 0
  fi
  gate idle || { rm -r -- "$snapshot"; exit 75; }
fi
# Measure before the maintenance window so the currently running web and
# worker processes count against available RAM. Do not relax a tighter cap.
old=$(<"$group/memory.max")
used=$(<"$group/memory.current")
read -r total free < <(awk '/^MemTotal:/ {t=$2} /^MemAvailable:/ {f=$2} END {print t,f}' /proc/meminfo)
[[ $old == max || $old =~ ^[0-9]+$ ]]
[[ $used =~ ^[0-9]+$ && $total =~ ^[0-9]+$ && $free =~ ^[0-9]+$ ]]
page=$(getconf PAGESIZE)
reserve=$((1024**3))
limit=$((used+free*1024-reserve))
upper=$((total*1024-reserve))
if (( limit > upper )); then limit=$upper; fi
limit=$((limit/page*page))
if [[ $old != max ]] && (( old < limit )); then limit=$old; fi
(( used > 0 && limit > used ))
if (( auto )) && [[ $old != max ]] && (( old <= upper )); then limit=$old; fi
printf '%s\n' "$old" >"$snapshot/previous-memory.max"
printf '%s\n' "$1" >"$snapshot/release"
modified=0
property=0
modelRunning=0
if active "$model"; then modelRunning=1; fi
recover(){
  local line=$1 rc=$2 file failed=0 prior=$old
  trap - EXIT HUP INT TERM
  set +e
  echo "Shared upgrade halted near line $line. Restoring previous runtime." >&2
  if (( modified )); then
    systemctl stop "$worker" "$web" "$broker" "$model" || failed=1
    if (( auto )); then images restore "$snapshot" && router || failed=1; fi
    for file in "${changed[@]}"; do
      if [[ -f "$snapshot/${file//\//-}.absent" ]]; then
        rm -f -- "$(destination "$file")" || failed=1
      else
        cp -aT "$snapshot/${file//\//-}" "$(destination "$file")" || failed=1
      fi
    done
    if (( property )); then
      if [[ $prior == max ]]; then prior=infinity; fi
      systemctl set-property "$slice" "MemoryMax=$prior" || failed=1
      [[ $(<"$group/memory.max") == "$old" ]] || failed=1
    fi
    if (( modelRunning )); then systemctl start "$model" || failed=1; fi
    systemctl start "$broker" && ready || failed=1
  fi
  systemctl start "$web" "$worker" && webready && active "$worker" "$broker" || failed=1
  if (( failed )); then
    echo "Recovery needs inspection. Keep $snapshot" >&2
  else
    if (( auto )); then
      if (( modified )); then touch .rolled-back; fi
      rm -f -- "$state/in-progress"
    fi
    echo 'Previous runtime and service health restored.' >&2
  fi
  exit "$rc"
}
trap - ERR
trap 'recover "$LINENO" "$?"' EXIT
trap 'exit 1' HUP INT TERM
# Repeat the idle check after closing admission, before touching the broker.
if (( auto )); then printf '%s %s\n' "$1" "$snapshot" >"$state/in-progress"; fi
systemctl stop "$worker" "$web"
gate idle || exit 75
[[ $(<"$group/memory.max") == "$old" && $(readlink "$base/releases/current") == "$1" ]]
modified=1
systemctl stop "$broker" "$model"
if (( auto )); then images activate "$snapshot"; router; fi
for file in "${changed[@]}"; do
  install -o root -g root -m 0644 "$file" "$(destination "$file")"
  cmp -s "$file" "$(destination "$file")"
done
if [[ $old != "$limit" ]]; then
  (( $(<"$group/memory.current") < limit ))
  property=1
  systemctl set-property "$slice" "MemoryMax=$limit"
fi
[[ $(<"$group/memory.max") == "$limit" ]]
systemctl start "$model" "$broker"
ready
since=$(date +%s%3N)
systemctl start "$worker"
gate ready "$since"
systemctl start "$web"
webready
active "$worker" "$web" "$broker" "$model" "$slice" lord-pilot-model.socket lord-live-egress.socket nginx
if (( auto )); then
  router
  rm -f -- "$state/in-progress"
  trap - EXIT HUP INT TERM
  echo "Verified OpenClaw and OmniRoute. Updated ${#changed[@]} runtime files."
  exit 0
fi
trap - EXIT HUP INT TERM
echo "Shared runtime healthy. Updated ${#changed[@]} files. Dedicated group ceiling $((limit/1024/1024)) MiB."
