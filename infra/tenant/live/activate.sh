#!/bin/bash
# Run explicitly after a reviewed, hosted test. Never run during automatic web sync.
set -Eeuo pipefail
umask 077
export PATH=/opt/agent-platform/bin:/usr/sbin:/usr/bin:/sbin:/bin LC_ALL=C
unset NODE_OPTIONS NODE_PATH
base=/srv/agent-platform
app=/opt/agent-platform/tenant-live
src=$app/infra/tenant/live
conf=/etc/agent-platform/tenant-live
units=/etc/systemd/system
old=lord-pilot-broker.service
new=lord-live-broker.service
worker=agent-platform-agent.service
web=agent-platform-web.service
uid=$(id -u agent-tenant)
[[ $EUID == 0 && $# == 1 && $1 =~ ^[0-9a-f]{40}$ && $(readlink "$base/releases/current") == "$1" ]]
[[ $(realpath "$0") == "$src/activate.sh" && $(stat -c %u "$app") == 0 && ! -e $conf ]]
cd "$app"
exec 8>/run/lord-tenant-live.lock
flock -n 8
exec 9<"$base/agent-release/sync.lock"
flock -w 30 9
[[ $(readlink "$base/releases/current") == "$1" && ! -e $conf && ! -L $conf ]]
runuser -u agent-tenant -- test -r "$src/peer.mjs"
runuser -u nobody -- test -r "$src/egress.mjs"
for service in "$web" "$worker" nginx "$old" lord-pilot-model.socket; do systemctl is-active --quiet "$service"; done
for target in "$units/$web.d/95-lord-live.conf" "$units/$worker.d/95-lord-live.conf" "$units"/lord-live-*; do
  [[ ! -e $target && ! -L $target ]]
done
for f in lib/agent-jobs.mjs lib/tenant-routing.mjs server.mjs public/private-browser.js; do
  cmp -s "$f" "$base/releases/current/$f"
done
snapshot=$(mktemp -d /var/backups/lord-isolation.XXXXXXXX)
cp -a /etc/agent-platform/tenant-pilot "$snapshot/settings"
cp -a "$units/$web.d" "$units/$worker.d" "$snapshot/"
echo "Protected recovery directory: $snapshot"
gate(){ node --no-warnings "$src/rollout.mjs" "$1" "$uid" "$snapshot"; }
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
  for i in {1..25}; do
    if curl -q --noproxy '*' -fs --max-time 2 http://127.0.0.1:24417/health | grep -Fq '"status":"ok"'; then return 0; fi
    sleep 1
  done
  return 1
}
switched=0
paused=0
installed=0
recover(){
  local rc=$? line=$1
  trap - EXIT
  set +e
  echo "Activation halted near line $line"
  if (( switched )); then
    # Keep the durable isolation trigger and all live credentials. Never route
    # a previously isolated user to the legacy service during recovery.
    systemctl daemon-reload
    systemctl start "$new" "$web"
    if webready && gate verify; then systemctl start "$worker"; fi
    echo 'Keep all-user isolation. Inspect readiness before retrying.'
    exit "$rc"
  fi
  if (( installed )); then
    for service in "$web" "$worker"; do
      file=$units/$service.d/95-lord-live.conf
      if [[ -f $file ]] && cmp -s "$conf/override" "$file"; then mv "$file" "$snapshot/$service.disabled"; fi
    done
    systemctl stop "$new" lord-live-egress.socket lord-live-egress.service
    for unit in "$new" lord-live-egress.socket lord-live-egress.service; do
      if [[ -f $units/$unit ]]; then mv "$units/$unit" "$snapshot/$unit"; fi
    done
    systemctl daemon-reload
    systemctl start "$old"
  fi
  if [[ -d $conf ]]; then mv "$conf" "$snapshot/staged"; fi
  if (( paused )); then systemctl start "$web" "$worker"; fi
  if ready && webready; then echo 'Original web and pilot ready, current data preserved'; fi
  exit "$rc"
}
trap 'recover $LINENO' EXIT
trap 'exit 1' HUP INT TERM
mkdir -m 0700 "$conf"
gate preflight
installed=1
install -m 0644 "$src"/lord-live-egress.{socket,service} "$units/"
sed "s/UIDHERE/$uid/g" "$src/$new" > "$units/$new"
chmod 0644 "$units/$new"
systemctl daemon-reload
systemctl start lord-live-egress.socket
systemctl stop "$old"
systemctl start "$new"
ready
gate trial
# All operator tests precede the short maintenance window.
paused=1
systemctl stop "$worker"
systemctl stop "$web"
gate backup
[[ $(readlink "$base/releases/current") == "$1" ]]
cat > "$conf/override" <<'END'
[Unit]
Wants=lord-live-broker.service
After=lord-live-broker.service
[Service]
EnvironmentFile=/etc/agent-platform/tenant-live/app.env
UnsetEnvironment=AGENT_BROKER_KEY AGENT_BROKER_URL
END
for target in "$units/$web.d" "$units/$worker.d"; do
  install -m 0644 "$conf/override" "$target/95-lord-live.conf"
done
switched=1
systemctl daemon-reload
systemctl enable "$new" lord-live-egress.socket lord-pilot-model.socket
if systemctl is-enabled --quiet "$old"; then systemctl disable "$old"; fi
systemctl start "$web"
webready
gate verify
systemctl start "$worker"
sleep 2
for service in "$web" "$worker" "$new" lord-live-egress.socket lord-pilot-model.socket; do systemctl is-active --quiet "$service"; done
webready
trap - EXIT HUP INT TERM
echo 'Automatic isolation active for all accounts'
# Only the two labelled pilot proxies are obsolete. Keep the model socket,
# the viewer, the policy and every persistent owner volume.
home=$base/agent-tenant
runuser -u agent-tenant -- env HOME="$home" DOCKER_HOST="unix:///run/user/$uid/docker.sock" \
  /opt/agent-platform/bin/node infra/tenant/pilot/setup.mjs "$home/pilot" --remove
