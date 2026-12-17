#!/bin/bash
# Only on a new GitHub-hosted Ubuntu runner with dummy users and a local model stub.
set -Eeuo pipefail
trap 'echo "Runner stage failed at line $LINENO" >&2' ERR
[[ ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted && $EUID == 0 ]]
base=/srv/agent-platform
app=/opt/agent-platform/tenant-pilot
rev=c185d24160f7c0a08a63e7ff0a45aebe3d98770c
host=$app/infra/tenant/host
[[ ! -e $base && ! -e /opt/agent-platform && ! -e /etc/agent-platform ]]
export DEBIAN_FRONTEND=noninteractive
# Reclaim the unused preinstalled Android SDK only on this disposable runner.
if [[ -d /usr/local/lib/android/sdk && ! -L /usr/local/lib/android/sdk && $(realpath /usr/local/lib/android/sdk) == /usr/local/lib/android/sdk ]]; then
  rm -rf --one-file-system -- /usr/local/lib/android/sdk
fi
apt-get update -qq
apt-get install -qy --no-install-recommends slirp4netns uidmap dbus-user-session nginx
if ! command -v rootlesskit; then apt-get install -qy --no-install-recommends rootlesskit; fi
mkdir -p /opt/agent-platform/bin "$app" /etc/agent-platform "$base/agent-release" "$base/releases/$rev"
mkdir -p /etc/nginx/sites-enabled
touch "$base/agent-release/sync.lock"
install -m 0755 "$1" /opt/agent-platform/bin/node
export PATH=/opt/agent-platform/bin:/usr/sbin:/usr/bin:/sbin:/bin
df -h /srv
dockerd --version
# Test Noble's dockerd independently of the runner's preinstalled system daemon.
if ! dockerd --version | grep -Fq '29.1.3,'; then
  work=$(mktemp -d)
  (cd "$work"; apt-get download docker.io; dpkg-deb -x docker.io*.deb root)
  [[ ! -e /usr/sbin/dockerd ]]
  install -m 0755 "$(find "$work/root/usr" -name dockerd -type f | head -1)" /usr/sbin/dockerd
  hash -r
  dockerd --version
fi
cp -R infra "$app/"
cp -R server.mjs lib public "$base/releases/$rev/"
ln -s "$rev" "$base/releases/current"
useradd -M -U -s /usr/sbin/nologin agent-web
install -d -m 0700 -o agent-web -g agent-web "$base/web-data"
cat >/etc/agent-platform/web.env <<'ENV'
APP_ORIGIN=https://lordai.net
PORT=24417
HOST=127.0.0.1
AGENT_WORKER_MODE=external
AGENT_BROKER_KEY=dummy-broker-only
AGENT_BROKER_URL=http://127.0.0.1:24190/run
CHAT_MODEL=synthetic
CHAT_GATEWAY_URL=http://127.0.0.1:24128/v1/chat/completions
CHAT_GATEWAY_KEY=fixture-local-only
CHAT_DAILY_TURNS=1
DB_PATH=/srv/agent-platform/web-data/workspace.sqlite
ENV
chmod 0600 /etc/agent-platform/web.env
install -m 0644 infra/agent-platform-{web,agent}.service /etc/systemd/system/
systemctl daemon-reload
systemctl start agent-platform-web
curl -fsS --retry 6 --retry-connrefused http://127.0.0.1:24417/health
runuser -u agent-web -- /opt/agent-platform/bin/node --input-type=module <<'JS'
import {DatabaseSync} from 'node:sqlite';
const db=new DatabaseSync('/srv/agent-platform/web-data/workspace.sqlite');
for(const h of ['mohamedwahieed','trial-other'])
  db.prepare("INSERT INTO users (id,handle,salt,hash) VALUES(?,?,'fixture','fixture')").run(crypto.randomUUID(),h);
db.close();
JS
systemctl start agent-platform-agent
cat > /etc/nginx/lordai-platform.locations <<'LOC'
location / { proxy_pass http://127.0.0.1:24417; }
LOC
printf 'server { listen 127.0.0.1:24418; server_name lordai.net; include /etc/nginx/lordai-platform.locations; }\n' >/etc/nginx/sites-enabled/lordai.net.conf
systemctl restart nginx
node --input-type=module <<'JS' &
import {createServer} from 'node:http';
createServer((q,r)=>r.writeHead(401).end()).listen(24190,'127.0.0.1');
createServer(async(q,r)=>{
  let data='';for await(const chunk of q)data+=chunk;
  if(q.headers.authorization!=='Bearer fixture-local-only'||q.url!=='/v1/chat/completions')return r.writeHead(401).end();
  const stream=JSON.parse(data).stream;
  const common={id:'chatcmpl-'+crypto.randomUUID(),created:Math.floor(Date.now()/1000),model:'synthetic'};
  const payload=JSON.parse(data),guided=payload.messages?.[0]?.content?.includes('provided browser snapshot');
  const page=guided?JSON.parse(payload.messages.at(-1).content):null;
  const top=page?.snapshot.match(/^Top navigation links in order: (.*)$/m)?.[1];
  const links=top?JSON.parse(top).map(s=>s.toLowerCase()):[];
  const nav=links.indexOf('domains');
  const seen=guided&&nav>=0&&links[nav+1]==='protocols'&&!payload.tools&&page.url==='https://www.iana.org/help/example-domains'&&
    /^heading: Example Domains\s*$/im.test(page.snapshot)&&/^link: Domains\s*$/im.test(page.snapshot)&&
    page.snapshot.includes('documentation purposes');
  if(guided&&!seen)console.log('Disposable public page check',JSON.stringify({hasTools:!!payload.tools,exactURL:page.url==='https://www.iana.org/help/example-domains',text:page.snapshot?.slice(0,250)}));
  const message={role:'assistant',content:guided?(seen?'VERIFIED HEADING':'UNVERIFIED PAGE'):'PILOT READY'};
  if(stream){
    const part=(delta,finish_reason)=>'data: '+JSON.stringify({...common,object:'chat.completion.chunk',choices:[{index:0,delta,finish_reason}]})+'\n\n';
    r.writeHead(200,{'Content-Type':'text/event-stream'}).end(part(message,null)+part({},'stop')+'data: [DONE]\n\n');
  }else r.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({...common,object:'chat.completion',choices:[{index:0,message,finish_reason:'stop'}]}));
}).listen(24128,'127.0.0.1');
JS
stub=$!
trap 'kill "$stub" || true; journalctl -u lord-pilot-model -u lord-live-broker --no-pager -n 55 -g "lord-(page|relay) " || true' EXIT
for phase in inspect disk engine viewer image services peers check broker smoke; do
  echo "::group::Trial $phase"
  if ! bash "$host/stage.sh" "$phase" mohamedwahieed; then
    id agent-tenant || true
    stat -c '%n %u %a' "/run/user/$(id -u agent-tenant)" || true
    journalctl --no-pager -n 50 _SYSTEMD_USER_UNIT=lord-engine.service
    journalctl --no-pager -n 16 -u lord-pilot-broker -u lord-pilot-model
    exit 1
  fi
  echo '::endgroup::'
done
bash "$host/activate.sh" mohamedwahieed
curl -fsS http://127.0.0.1:24417/health
echo 'Validated a disposable one-owner installation and cutover with local stub.'
node test/tenant-all-users.mjs
live=/opt/agent-platform/tenant-live
mkdir "$live"
cp -R infra lib public server.mjs "$live/"
if ! bash "$live/infra/tenant/live/activate.sh" "$rev"; then
  journalctl --no-pager -n 14 -u lord-live-egress -u lord-live-broker -u agent-platform-web
  exit 1
fi
systemctl restart lord-live-broker
for i in {1..30}; do if [[ $(curl -sS --max-time 2 -o /dev/null -w "%{http_code}" -X POST http://127.0.0.1:24191/browser 2>/dev/null || true) == 401 ]]; then break; fi; sleep 1; done
systemctl is-active --quiet lord-live-broker
node "$live/infra/tenant/live/rollout.mjs" verify "$(id -u agent-tenant)"
echo 'PASS live multi-user installation, restart and two independent networks'
stage=$(mktemp -d /opt/agent-platform/review.XXXXXXXX)
cp -R infra lib public server.mjs "$stage/"
bash "$stage/infra/tenant/live/upgrade-shared.sh" "$rev"
node "$stage/infra/tenant/live/rollout.mjs" shared "$(id -u agent-tenant)"
# This machine has only a local model fixture. Exercise the actual web and
# external worker services together after the switch and broker restart.
node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import {setTimeout as wait} from 'node:timers/promises';
import {randomUUID} from 'node:crypto';
import {parseEnv} from 'node:util';
import {readFileSync} from 'node:fs';
const base='http://127.0.0.1:24417/api/';
async function capacity(){
  const key=parseEnv(readFileSync('/etc/agent-platform/tenant-live/app.env','utf8')).LORD_TENANT_KEY;
  const reply=await fetch('http://127.0.0.1:24191/capacity',{method:'POST',redirect:'error',
    headers:{Authorization:'Bearer '+key},body:'{}'});
  assert.equal(reply.status,200);
  return reply.json();
}
async function account(handle){
  let cookie='';
  const call=async(path,data,expected=200)=>{
    const res=await fetch(base+path,{method:data?'POST':'GET',redirect:'error',
      headers:{Origin:'https://lordai.net','Content-Type':'application/json',Cookie:cookie},
      body:data?JSON.stringify(data):undefined,signal:AbortSignal.timeout(60000)});
    assert.equal(res.status,expected,path);
    if(path==='register')cookie=res.headers.get('set-cookie').split(';')[0];
    return res.json();
  };
  await call('register',{handle,password:randomUUID()});
  const state=await call('state');
  assert.ok(state.agentReady&&state.privateBrowserLive&&state.browserBinding);
  return {call,browser:action=>call('browser',{action,binding:state.browserBinding})};
}
const a=await account('first.live'),b=await account('second.live');
assert.equal((await a.browser('private')).mode,'private');
assert.equal((await b.browser('status')).mode,'off');
assert.equal((await capacity()).shared,true,'Running sessions use measured group memory');
const c=await account('third.live');
for(const client of [b,c])assert.equal((await client.browser('private')).mode,'private');
assert.equal((await capacity()).privateSessions,3);
assert.equal((await capacity()).shared,true);
console.log('PASS three simultaneous private Chromium sessions with real shared memory accounting');
for(const client of [c,b])assert.equal((await client.browser('resume')).mode,'off');
const erased=await a.browser('erase');
assert.ok(erased.mode==='off'&&erased.paused);
assert.equal((await b.browser('status')).paused,false);
const {id}=await b.call('work',{mode:'agent',title:'Return only PILOT READY',requestId:randomUUID(),run:true},201);
await a.call('agent/run?id='+id,null,404);
const deadline=Date.now()+200000;
for(;;){
  const job=await b.call('agent/run?id='+id);
  if(job.state==='complete'){assert.equal(job.result.trim(),'PILOT READY');break}
  assert.ok(['queued','running'].includes(job.state)&&Date.now()<deadline,'Unexpected job state '+job.state);
  await wait(2000);
}
async function readPage(decision){
  const {id}=await b.call('studio',{action:'page',url:'https://www.iana.org/help/example-domains',question:'Read the heading and first navigation link.',request:randomUUID()});
  const until=Date.now()+155000;
  let decided=false;
  for(;;){
    const job=await b.call('agent/run?id='+id);
    if(job.state==='complete'){
      console.log('Guided browser outcome',job.result.slice(0,115));
      assert.ok(decided);
      if(decision==='approve')assert.equal(job.result.trim(),'VERIFIED HEADING');
      else assert.match(job.result,/declined/);
      break;
    }
    assert.ok(['queued','running'].includes(job.state)&&Date.now()<until,'Browser check '+job.state);
    if(job.review&&!decided){
      assert.deepEqual(JSON.parse(job.review.detail),[{action:'open',url:'https://www.iana.org/help/example-domains'}]);
      const frame=await b.browser('watch');
      assert.ok(frame.frame.startsWith('iVBORw0KGgo')&&frame.task===id&&frame.review.id===job.review.id);
      await b.call('browser',{action:'handoff'},409);
      await a.call('studio',{action:'approve',id:job.review.id},409);
      await b.call('studio',{action:decision,id:job.review.id});
      await b.call('studio',{action:'approve',id:job.review.id},409);
      decided=true;
    }
    await wait(1300);
  }
}
await readPage('decline');
await readPage('approve');
console.log('PASS owner-bound decline, single approval, real Chromium heading, correct top navigation order and page text');
assert.equal((await a.browser('status')).paused,true);
assert.equal((await b.browser('stop')).mode,'off');
assert.equal((await a.browser('resume')).paused,false);
console.log('PASS two new registrations, private handoff, selective reset and an owner-bound external worker result');
JS
