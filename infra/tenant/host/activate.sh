#!/bin/bash
# One-time cutover after the peer, browser and model acceptance checks. Run
# explicitly as root from the reviewed installation, never from sync-release.
set -euo pipefail
umask 077
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
unset NODE_OPTIONS NODE_PATH
[[ $EUID == 0 && $# == 1 && $1 == mohamedwahieed ]] || exit 64
base=/srv/agent-platform
app=/opt/agent-platform/tenant-pilot
src=$app/infra/tenant/host
node=/opt/agent-platform/bin/node
release=c185d24160f7c0a08a63e7ff0a45aebe3d98770c
locations=/etc/nginx/lordai-platform.locations
web=agent-platform-web.service
worker=agent-platform-agent.service
broker=lord-pilot-broker.service
socket=lord-pilot-model.socket
webfile=/etc/systemd/system/$web.d/90-lord-pilot.conf
workerfile=/etc/systemd/system/$worker.d/90-lord-pilot.conf
cd "$app"
fail() { echo "$1" >&2; exit 1; }
active() {
  local service
  for service in "$@"; do systemctl is-active --quiet "$service" || return 1; done
}
version() {
  [[ $(readlink -e "$base/releases/current") == "$base/releases/$release" ]]
}
ready() {
  local i
  for i in {1..15}; do
    if curl -q --noproxy '*' -fs --max-time 2 http://127.0.0.1:24417/health |
      grep -Fq '"status":"ok"'; then return 0; fi
    sleep 1
  done
  return 1
}
# Never truncate a deployment-owned file or run release content as root.
lock=$base/agent-release/sync.lock
[[ -f $lock && ! -L $lock ]]
exec 9<"$lock"
flock -w 20 9 || fail 'Release in progress'
version || fail 'Unexpected app release'
active nginx "$web" "$worker" "$broker" "$socket" || fail 'Prerequisite service unavailable'
ready || fail 'Web health check failed'
runuser -u agent-web -- test -r "$app/viewer/core/rfb.js"
for target in "$webfile" "$workerfile"; do
  [[ ! -e $target && ! -L $target && ! -L ${target%/*} ]] || fail 'Review existing service drop-ins'
done
[[ -f $locations && ! -L $locations && $(stat -c %u "$locations") == 0 ]]
grep -Fq "include $locations;" /etc/nginx/sites-enabled/lordai.net.conf
grep -Fq '127.0.0.1:24417' "$locations"
if grep -Eq '/api/browser/view|/viewer/' "$locations"; then fail 'Viewer location already exists'; fi
nginx -t -q >/dev/null 2>&1 || fail 'Original Nginx configuration failed validation'
snapshot=$(mktemp -d /var/backups/lord-pilot.XXXXXXXX)
echo "Protected recovery directory $snapshot"
cp -a "$locations" "$snapshot/original"
# Keep credentials inside a single process and suppress all exception details.
gate() {
  "$node" --no-warnings --input-type=module - "$1" "$snapshot" "$(id -u agent-tenant)" <<'JS'
import {readFileSync,realpathSync,statSync,statfsSync} from 'node:fs';
import {parseEnv} from 'node:util';
import {DatabaseSync,backup} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {plan} from './infra/tenant/host/plan.mjs';
const [op,dir,uid]=process.argv.slice(2);
const check=ok=>{if(!ok)throw Error()};
const read=name=>parseEnv(readFileSync('/etc/agent-platform/'+name+'.env','utf8'));
try {
  const web=read('web'),app=read('tenant-pilot/app'),broker=read('tenant-pilot/broker');
  const path=web.DB_PATH;
  check(path==='/srv/agent-platform/web-data/workspace.sqlite'&&realpathSync(path)===path);
  const db=new DatabaseSync(path,{readOnly:true,timeout:5000});
  const owner=app.LORD_TENANT_OWNERS;
  if(op==='verify'){
    const rows=db.prepare('SELECT owner FROM isolated_owners').all();
    check(rows.length===1&&rows[0].owner===owner);
  }else{
    const expected=plan(db,web,'mohamedwahieed',Number(uid));
    for(const [name,settings] of [['app',app],['broker',broker],['model',read('tenant-pilot/model')]]){
      const staged=parseEnv(expected[name+'.env']);
      if(name!=='model')staged.LORD_TENANT_KEY=app.LORD_TENANT_KEY;
      check(Object.keys(staged).length===Object.keys(settings).length&&
        Object.entries(staged).every(([k,v])=>settings[k]===v));
    }
    check(/^[a-f0-9]{80}$/.test(app.LORD_TENANT_KEY)&&app.LORD_TENANT_KEY!==web.AGENT_BROKER_KEY);
    const disk=statfsSync(dir);
    check(disk.bavail*disk.bsize>8*1024**3+statSync(path).size*2);
    if(op==='backup'){
      const file=dir+'/workspace.sqlite';
      await backup(db,file);
      const copy=new DatabaseSync(file,{readOnly:true});
      check(copy.prepare('PRAGMA quick_check').get().quick_check==='ok');
      copy.close();
    }
  }
  db.close();
  if(op==='preflight'){
    const status=workspaceId=>fetch('http://127.0.0.1:24191/browser',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(4000),
      headers:{Authorization:'Bearer '+app.LORD_TENANT_KEY,'Content-Type':'application/json'},
      body:JSON.stringify({action:'status',workspaceId,session:'0'.repeat(64)})});
    const res=await status(owner);
    check(res.status===200&&(await res.json()).mode==='off');
    check((await status(randomUUID())).status===403);
    const shared=await fetch('http://127.0.0.1:24190/run',{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(4000),body:'{}'});
    check(shared.status===401);
  }
}catch{console.error('Pilot '+op+' check failed');process.exitCode=1}
JS
}
gate preflight
# Add just the two reviewed blocks. Never replace unrelated vhost rules.
awk '/^location = \/api\/browser\/view \{$/ || /^location \^~ \/viewer\/ \{$/ {emit=1;count++}
     emit {print}
     /^}$/ {emit=0}
     END {if(count!=2||emit)exit 1}' infra/lordai-locations.conf >"$snapshot/viewer"
{ cat "$snapshot/original"; printf '\n'; cat "$snapshot/viewer"; } >"$snapshot/candidate"

changed=0
reloaded=0
services=0
restart=0
tmp=
replace_locations() {
  tmp=$(mktemp /etc/nginx/.lord-pilot.XXXXXXXX) || return 1
  cp -a "$snapshot/original" "$tmp" || return 1
  cat "$1" >"$tmp" || return 1
  mv -T "$tmp" "$locations" || return 1
  tmp=
}
rollback() {
  local result=$? failed=0 target
  trap - EXIT
  trap '' INT TERM HUP
  set +e
  echo 'Restoring pre-cutover service settings' >&2
  # Never overwrite concurrent edits, revert customer data, or remove enrollment.
  if (( restart )); then systemctl stop "$worker" || failed=1; fi
  if (( services )); then
    for target in "$webfile" "$workerfile"; do
      if [[ -e $target ]]; then
        if [[ $target == "$webfile" ]]; then original=$src/web.conf; else original=$src/worker.conf; fi
        cmp -s "$original" "$target" && mv -T "$target" "$snapshot/${original##*/}.disabled" || failed=1
      fi
    done
    systemctl daemon-reload || failed=1
  fi
  if (( restart )); then
    systemctl restart "$web" && ready && systemctl start "$worker" || failed=1
  fi
  if (( changed )) && ! cmp -s "$snapshot/original" "$locations"; then
    cmp -s "$snapshot/candidate" "$locations" && replace_locations "$snapshot/original" || failed=1
    if (( reloaded )); then nginx -t -q >/dev/null 2>&1 && systemctl reload nginx || failed=1; fi
  fi
  active "$web" "$worker" nginx || failed=1
  if (( failed )); then echo 'Manual recovery required' >&2; else echo 'Service settings restored' >&2; fi
  exit "$result"
}
trap rollback EXIT
trap 'exit 1' HUP INT TERM
cmp -s "$snapshot/original" "$locations"
changed=1
replace_locations "$snapshot/candidate"
nginx -t -q >/dev/null 2>&1 || fail 'Viewer locations failed Nginx validation'
reloaded=1
systemctl reload nginx
services=1
for target in "$webfile" "$workerfile"; do
  [[ -d ${target%/*} ]] || mkdir -m 0755 "${target%/*}"
  if [[ $target == "$webfile" ]]; then original=$src/web.conf; else original=$src/worker.conf; fi
  install -m 0644 "$original" "$target"
done
systemctl daemon-reload
version
restart=1
systemctl stop "$worker"
systemctl stop "$web"
# No new admissions between the last queue check and deployment. Preserve all
# writes from before this point, including any completed by the old worker.
gate backup
version
systemctl start "$web"
ready
gate verify
systemctl start "$worker"
sleep 2
active "$web" "$worker" nginx "$broker" "$socket"
ready
version
trap - EXIT HUP INT TERM
echo 'Single-owner pilot activated. Verify authenticated HTTPS and viewer access.'
