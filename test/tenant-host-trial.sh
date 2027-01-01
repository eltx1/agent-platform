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
LORD_FIREBASE_GOOGLE=0
PORT=24417
HOST=127.0.0.1
AGENT_WORKER_MODE=external
AGENT_EXTENDED_PROTOCOL=1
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
const together=Promise.withResolvers(),waiting=new Set();
createServer(async(q,r)=>{
  let data='';for await(const chunk of q)data+=chunk;
  if(q.headers.authorization!=='Bearer fixture-local-only')return r.writeHead(401).end();
  if(['/v1/images/generations','/v1/videos/generations'].includes(q.url)){
    const kind=q.url.includes('images')?'image':'video',id='fixture/'+kind;
    if(q.method==='GET')return r.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({data:[{id,type:kind}]}));
    const p=JSON.parse(data);
    if(p.model!==id||p.prompt!=='Private sunrise')return r.writeHead(422).end();
    // Single-pixel PNG and one second of solid colour MP4 (64x64 H.264).
    const b64_json=kind==='image'?'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=':
      'AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAAMrbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAA+gAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAlZ0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAA+gAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAEAAAABAAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAPoAAAAAAABAAAAAAHObWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAABAAAAAQABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABeW1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAATlzdGJsAAAAuXN0c2QAAAAAAAAAAQAAAKlhdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAEAAQABIAAAASAAAAAAAAAABFUxhdmM2MS4xOS4xMDEgbGlieDI2NAAAAAAAAAAAAAAAGP//AAAAL2F2Y0MBQsAK/+EAF2dCwArZBCbARAAAAwAEAAADABA8SJkgAQAFaMuDyyAAAAAQcGFzcAAAAAEAAAABAAAAFGJ0cnQAAAAAAAABcAAAAAAAAAAYc3R0cwAAAAAAAAABAAAAAgAAIAAAAAAUc3RzcwAAAAAAAAABAAAAAQAAABxzdHNjAAAAAAAAAAEAAAABAAAAAgAAAAEAAAAcc3RzegAAAAAAAAAAAAAAAgAAACQAAAAKAAAAFHN0Y28AAAAAAAAAAQAAA1sAAABhdWR0YQAAAFltZXRhAAAAAAAAACFoZGxyAAAAAAAAAABtZGlyYXBwbAAAAAAAAAAAAAAAACxpbHN0AAAAJKl0b28AAAAcZGF0YQAAAAEAAAAATGF2ZjYxLjcuMTAzAAAACGZyZWUAAAA2bWRhdAAAACBliIQFPEYoAApvxwABGOjgACnXJycnXXXXXXXXXXXXgAAAAAZBmjgJeEY=';
    return r.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({data:[{b64_json}],usage:{total_tokens:23}}));
  }
  if(q.url!=='/v1/chat/completions')return r.writeHead(401).end();
  const stream=JSON.parse(data).stream;
  const common={id:'chatcmpl-'+crypto.randomUUID(),created:Math.floor(Date.now()/1000),model:'synthetic'};
  const payload=JSON.parse(data),guided=payload.messages?.[0]?.content?.includes('provided browser snapshot');
  if(payload.messages?.[0]?.content?.startsWith('You are a read-only auditor.')){
    if(payload.tools||payload.messages.length!==2)return r.writeHead(422).end();
    const packet=JSON.parse(payload.messages[1].content);
    const audit=packet.requirements?
      {covered:true,checks:[{id:0,ok:true,quote:packet.deliverable.trim()}]}:{requirements:['Return the fixture answer']};
    return r.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({...common,object:'chat.completion',
      usage:{prompt_tokens:7,completion_tokens:3,total_tokens:10},
      choices:[{index:0,message:{role:'assistant',content:JSON.stringify(audit)},finish_reason:'stop'}]}));
  }
  const trial=JSON.stringify(payload.messages?.filter(m=>m.role==='user')).match(/LORD_PAIR_([AB])/g);
  if(trial){
    const markers=new Set(trial);
    if(markers.size!==1)return r.writeHead(422).end();
    waiting.add(trial[0]);
    if(waiting.size===2)together.resolve();
    // No reply is possible until both distinct user tasks reach this model.
    let timer;
    await Promise.race([together.promise,new Promise(ok=>{timer=setTimeout(ok,55000)})]);
    clearTimeout(timer);
    if(waiting.size<2)return r.writeHead(408).end();
    return r.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({...common,object:'chat.completion',
      usage:{prompt_tokens:37,completion_tokens:3,total_tokens:40},
      choices:[{index:0,message:{role:'assistant',content:'POEM '+trial[0].slice(-1)},finish_reason:'stop'}]}));
  }
  if(payload.messages?.some(m=>m.role==='user'&&JSON.stringify(m.content).includes('LORD_HUB_TRIAL'))){
    const input=JSON.stringify(payload.messages.filter(m=>m.role==='user'));
    // Require the reviewed bytes to pass all the way through OpenClaw.
    if(payload.tools?.length||!input.includes('fixture-guide-SKILL.md')||!input.includes('GUIDE_MARKER_427'))
      return r.writeHead(422).end();
    return r.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({...common,object:'chat.completion',
      usage:{prompt_tokens:37,completion_tokens:3,total_tokens:40},
      choices:[{index:0,message:{role:'assistant',content:'GUIDE RECEIVED'},finish_reason:'stop'}]}));
  }
  if(payload.messages?.some(m=>m.role==='user'&&JSON.stringify(m.content).includes('LORD_TEAM_TRIAL'))){
    const user=JSON.stringify(payload.messages.filter(m=>m.role==='user'));
    if(JSON.stringify(payload).includes('[[lord-team-')||payload.tools||payload.max_tokens!==256)return r.writeHead(422).end();
    const content=user.includes('TEAM_ANALYSIS_A')&&user.includes('TEAM_ANALYSIS_B')?'TEAM SYNTHESIS':
      user.includes('TEAM_FOCUS_A')?'TEAM_ANALYSIS_A':user.includes('TEAM_FOCUS_B')?'TEAM_ANALYSIS_B':'MISSING ASSESSMENT';
    const usage={prompt_tokens:37,completion_tokens:3,total_tokens:40};
    return r.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({...common,object:'chat.completion',usage,
      choices:[{index:0,message:{role:'assistant',content},finish_reason:'stop'}]}));
  }
  if(payload.messages?.some(m=>m.role==='user'&&JSON.stringify(m.content??'').includes('LORD_BUDGET_TRIAL'))){
    // Neither the local turn grant nor any tool schema may enter the ACP model request.
    if(JSON.stringify(payload.messages).includes('LORD_BUDGET_TRIAL_ACP')&&
       (payload.tools?.length||JSON.stringify(payload.messages).includes('[[lord-team-')))return r.writeHead(422).end();
    if(JSON.stringify(payload.messages).includes('LORD_BUDGET_TRIAL_FRESH')&&
       (payload.tools?.length||JSON.stringify(payload.messages).includes('BUDGET RECEIPT')||
       JSON.stringify(payload.messages).includes('LORD_BUDGET_TRIAL_PRIOR')))return r.writeHead(422).end();
    const message={role:'assistant',content:'BUDGET RECEIPT'};
    const usage={prompt_tokens:37,completion_tokens:3,total_tokens:40};
    return r.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({...common,object:'chat.completion',usage,
      choices:[{index:0,message,finish_reason:'stop'}]}));
  }
  // Only the model is simulated. Require a real, directly advertised browser
  // schema and a second model turn containing OpenClaw's own status reply.
  if(payload.messages?.some(m=>m.role==='user'&&JSON.stringify(m.content??'').includes('LORD_BROWSER_SCHEMA'))){
    const schema=payload.tools?.find(t=>t.function?.name==='browser')?.function.parameters;
    const result=payload.messages.findLast(m=>m.role==='tool');
    const call=payload.messages.findLast(m=>m.role==='assistant'&&m.tool_calls?.length)?.tool_calls?.[0];
    const output=Array.isArray(result?.content)?result.content.map(p=>p.text??'').join(''):String(result?.content??'');
    const verified=!!result&&!!call?.id&&call.function?.name==='browser'&&call.id===result.tool_call_id&&
      /"enabled"\s*:\s*true/.test(output)&&/"running"\s*:\s*(true|false)/.test(output);
    const hasTool=!!schema?.properties?.action;
    console.log('Native tool fixture',JSON.stringify({hasTool,hasResult:!!result,linked:!!call&&call.id===result?.tool_call_id,verified}));
    const message=!result&&!call&&hasTool?
      {role:'assistant',content:null,tool_calls:[{id:'call_browser_status',type:'function',function:{name:'browser',arguments:'{"action":"status"}'}}]}:
      {role:'assistant',content:verified?'BROWSER READY':'BROWSER ABSENT'};
    return r.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({...common,object:'chat.completion',
      choices:[{index:0,message,finish_reason:message.tool_calls?'tool_calls':'stop'}]}));
  }
  if(payload.messages?.some(m=>m.role==='user'&&JSON.stringify(m.content??'').includes('LORD_NATIVE_TAB'))){
    const result=payload.messages.findLast(m=>m.role==='tool');
    const call=payload.messages.findLast(m=>m.role==='assistant'&&m.tool_calls?.length)?.tool_calls?.[0];
    const output=Array.isArray(result?.content)?result.content.map(p=>p.text??'').join(''):String(result?.content??'');
    const prior=call?.function?.name==='browser'&&call.id===result?.tool_call_id?JSON.parse(call.function.arguments):null;
    const targetId=output.match(/"targetId"\s*:\s*"([A-Za-z0-9_-]{1,96})"/)?.[1];
    const verified=prior?.action==='snapshot'&&!!prior.targetId&&/Example Domains/i.test(output)&&/documentation purposes/i.test(output);
    const args=!result&&!call?{action:'open',targetUrl:'https://www.iana.org/help/example-domains'}:
      prior?.action==='navigate'&&prior.targetId&&prior.targetUrl==='https://www.iana.org/help/example-domains'?{action:'snapshot',targetId:prior.targetId,snapshotFormat:'ai',interactive:false,maxChars:16000,timeoutMs:15000}:null;
    console.log('Native tab fixture',JSON.stringify({prior:prior?.action,hasTab:!!targetId,verified}));
    if(result&&!verified&&(!args||!targetId))console.log('Synthetic tab diagnostic',JSON.stringify({
      action:prior?.action,connection:/unreachable|disconnect|connection|browser control/i.test(output),
      navigation:/navigation|net::ERR_|resolve|certificate/i.test(output),
      hasTitle:/Example Domains/i.test(output),hasBody:/documentation purposes/i.test(output),
      policy:/private|policy|denied|blocked|forbidden/i.test(output),startup:/launch|start|cdp|sandbox/i.test(output),
      hostname:/hostname-based|IP-literal/i.test(output),redirect:/redirect-hop/i.test(output),proxy:/proxy-routed/i.test(output),
      timeout:/timed? ?out/i.test(output),tab:/unknown tab|tab not found/i.test(output),length:output.length
    }));
    const message=args?{role:'assistant',content:null,tool_calls:[{id:'call_browser_'+args.action,type:'function',function:{name:'browser',arguments:JSON.stringify(args)}}]}:
      {role:'assistant',content:verified?'TAB VERIFIED':'TAB UNAVAILABLE'};
    return r.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({...common,object:'chat.completion',
      choices:[{index:0,message,finish_reason:message.tool_calls?'tool_calls':'stop'}]}));
  }
  if(payload.messages?.some(m=>m.role==='user'&&JSON.stringify(m.content).includes('PROJECT_SECOND'))){
    const ok=payload.messages.some(m=>m.role==='user'&&JSON.stringify(m.content).includes('PROJECT_FIRST'));
    return r.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({...common,object:'chat.completion',
      choices:[{index:0,message:{role:'assistant',content:ok?'CONTEXT FOUND':'CONTEXT CLEAR'},finish_reason:'stop'}]}));
  }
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
# Exercise the installed deployment helper with the real rootless daemon, model
# socket, worker and broker. Force a post-start capability failure as well.
echo '::group::Automatic engine deployment and rollback'
# Exercise the actual systemd mount namespace, not just the shell upgrade path.
uid=$(id -u agent-tenant)
sock=/run/user/$uid/docker.sock
bound=/run/lord-engine-sync-tenant-docker.sock
test -S "$sock"
systemd-run --quiet --wait --pipe --collect \
  -p ProtectHome=yes -p PrivateTmp=yes -p "BindReadOnlyPaths=$sock:$bound" \
  --setenv="LORD_TENANT_DOCKER_SOCKET=$bound" -- /usr/bin/bash -ec '
  if runuser -u agent-tenant -- test -S "$1"; then echo "Unbound Docker path unexpectedly visible" >&2; exit 1; fi
  runuser -u agent-tenant -- env -i PATH=/usr/bin:/bin DOCKER_HOST="unix://$2" \
    /usr/bin/docker version --format "{{.Server.Version}}"
' _ "$sock" "$bound"

install -d -m 0700 /usr/local/lib/lord-engine-sync /var/lib/lord-engine-sync /opt/agent-platform/engines
install -m 0600 infra/engine-sync/images.py infra/tenant/Dockerfile /usr/local/lib/lord-engine-sync/
install -m 0600 infra/compose.yml /opt/agent-platform/engines/
# The controller creates a private, fresh staging directory per revision.
next_trial(){
  trial=$(mktemp -d /opt/agent-platform/engine-XXXXXXXX)
  cp -R infra lib public server.mjs "$trial/"
}
next_trial
printf '\n// Previous release fixture\n' >>"$live/infra/broker.mjs"
bash "$trial/infra/tenant/live/upgrade-shared.sh" "$rev" auto
cmp "$live/infra/broker.mjs" infra/broker.mjs
before=$(systemctl show lord-live-broker.service -p MainPID --value)
next_trial
bash "$trial/infra/tenant/live/upgrade-shared.sh" "$rev" auto
[[ $before == "$(systemctl show lord-live-broker.service -p MainPID --value)" ]]
next_trial
sed -i 's/realtime:1/realtime:0/' "$trial/infra/broker.mjs"
if bash "$trial/infra/tenant/live/upgrade-shared.sh" "$rev" auto; then exit 1; fi
[[ -f $trial/.rolled-back && ! -f /var/lib/lord-engine-sync/in-progress ]]
cmp "$live/infra/broker.mjs" infra/broker.mjs
systemctl is-active --quiet lord-live-broker
systemctl is-active --quiet agent-platform-web
echo 'PASS installed engine update, no-op and failed capability rollback'
echo '::endgroup::'
node "$stage/infra/tenant/live/rollout.mjs" shared "$(id -u agent-tenant)"
# This machine has only a local model fixture. Exercise the actual web and
# external worker services together after the switch and broker restart.
# The disposable runner disables Firebase in its own web.env so the local
# password enrollment fixture never requires a production Google account.
node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import {setTimeout as wait} from 'node:timers/promises';
import {randomUUID} from 'node:crypto';
import {parseEnv} from 'node:util';
import {readFileSync,statSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
const base='http://127.0.0.1:24417/api/';
// Exercise private gateway capabilities against the existing disposable
// fixture without making a test member an administrator.
async function direct(data){
  const db=new DatabaseSync('/srv/agent-platform/web-data/workspace.sqlite',{readOnly:true});
  const {id}=db.prepare('SELECT id FROM users WHERE handle=?').get('second.live');
  db.close();
  const key=parseEnv(readFileSync('/etc/agent-platform/tenant-live/app.env','utf8')).LORD_TENANT_KEY;
  const reply=await fetch('http://127.0.0.1:24191/native',{method:'POST',redirect:'error',
    headers:{Authorization:'Bearer '+key},body:JSON.stringify({...data,workspaceId:id})});
  assert.equal(reply.status,200,data.action);
  return reply.json();
}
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
      body:data?JSON.stringify(data):undefined,signal:AbortSignal.timeout(99000)});
    assert.equal(res.status,expected,path);
    if(path==='register')cookie=res.headers.get('set-cookie').split(';')[0];
    return res.json();
  };
  await call('register',{handle,password:randomUUID()});
  const state=await call('state');
  assert.ok(state.agentReady&&state.privateBrowserLive&&state.browserBinding);
  return {call,browser:action=>call('browser',{action,binding:state.browserBinding})};
}
// The diagnostic must traverse real rootless Docker, OpenClaw, the closed
// peer, measured reservations and teardown before involving any account.
{
  const key=parseEnv(readFileSync('/etc/agent-platform/tenant-live/app.env','utf8')).LORD_TENANT_KEY;
  const begin=()=>fetch('http://127.0.0.1:24191/capacity-test',{method:'POST',redirect:'error',
    headers:{Authorization:'Bearer '+key},body:JSON.stringify({width:2})});
  const initial=await capacity();
  assert.equal(initial.diagnostic.state,'idle');
  assert.equal((await begin()).status,202);
  assert.equal((await begin()).status,409);
  const until=Date.now()+200000;
  let state;
  do{
    await wait(800);
    state=await capacity();
    assert.ok(Date.now()<until,'Host capacity trial timed out');
  }while(['starting','testing','cleanup'].includes(state.diagnostic.state));
  const d=state.diagnostic;
  console.log('CAPACITY-DIAGNOSTIC',d.state,d.boots,d.completed,d.overlapMs,d.minMiB);
  assert.equal(d.state,'passed');
  assert.equal(d.completed,2);
  assert.ok(d.overlapMs>0);
  assert.equal(state.agents,initial.agents);assert.equal(state.starting,0);
  assert.equal((await begin()).status,409);
  console.log('PASS two isolated simultaneous gateway turns and complete cleanup');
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
assert.equal((await b.call('studio')).engine.python,true);
const cell=await b.call('code/python',{code:'print(sum([2,3,5]))'});
assert.deepEqual(cell,{state:'done',output:'10\n'});
const values=await b.call('code/python',{code:'print(sum(map(int, input_text.split(","))))',input:'12,23'});
assert.deepEqual(values,{state:'done',output:'35\n'});
await a.call('code/python',{code:'print(1)'},409);
console.log('PASS rootless Python through web and broker, private control respected');
const {id}=await b.call('work',{mode:'agent',title:'Return only PILOT READY',requestId:randomUUID(),run:true},201);
await a.call('agent/run?id='+id,null,404);
const deadline=Date.now()+200000;
for(;;){
  const job=await b.call('agent/run?id='+id);
  if(job.state==='complete'){assert.equal(job.result.trim(),'PILOT READY');break}
  assert.ok(['queued','running'].includes(job.state)&&Date.now()<deadline,'Unexpected job state '+job.state);
  await wait(2000);
}
{
  assert.equal((await b.call('studio')).engine.enabled,true);
  const report=await b.call('engine',{action:'inspect'});
  console.log('Native gateway evidence',JSON.stringify(report));
  assert.equal(report.healthy,true);
  assert.deepEqual(report.profiles.slice().sort(),['coding','data','marketing','platform','research']);
  assert.ok(report.skills?.total>=0);
  assert.equal(report.tools,undefined);
  await b.call('admin/engine/inspect',{action:'inspect'},403);
  await b.call('engine',{action:'inspect',workspaceId:'other'},400);
  await a.call('engine',{action:'inspect'},409);
  console.log('PASS native owner inspection, profiles, skills, pause and admin denial');
  const pairs=await b.call('agent-pairing',{action:'pairing.list'});
  assert.ok(pairs.rows.some(x=>x.channel==='telegram')&&pairs.rows.some(x=>x.channel==='slack'));
  assert.ok(!pairs.unavailable.includes('devices'));
  const recall={action:'recall',mode:'keyword',scope:'tasks',before:null,native:false,query:'PILOT READY'};
  assert.ok((await b.call('work-tools',recall)).matches.length);
  assert.equal((await a.call('work-tools',recall)).matches.length,0);
  console.log('PASS native pairing inspection and cross-account task memory boundary');
  const metrics=await b.call('agent-insights',{action:'insights',days:7});
  assert.equal(metrics.days,7);
  assert.equal(metrics.nodes?.connected,0);
  console.log('PASS private usage report',Object.keys(metrics).filter(k=>metrics[k]!==null).join(' '));
  const methods=await direct({action:'catalog'});
  assert.match(methods.reported,/^[0-9a-f]{145}[0-7]$/);
  assert.ok(!/^0+$/.test(methods.reported));
  const health=await direct({action:'diagnostics'});
  assert.equal(health.metrics?.healthy,true);
  console.log('PASS real gateway inventory and diagnostics',Object.values(health.metrics).filter(x=>x!==null).length);
  const oldName=await direct({action:'identity.get',role:'data'});
  const newName=await direct({...oldName,action:'identity.set',displayName:'Sample analyst',description:'Research'});
  assert.equal(newName.displayName,'Sample analyst');
  assert.equal((await direct({...oldName,action:'identity.set',revision:newName.revision})).displayName,oldName.displayName);
  console.log('PASS per-agent identity write and restore');
  const getPrefs=role=>b.call('agent-preferences',{action:'preferences.get',role});
  const old=await getPrefs('research');
  const save={...old,action:'preferences.set',choices:{...old.choices,detail:'brief'}};
  const changed=await b.call('agent-preferences',save);
  assert.notEqual(old.revision,changed.revision);
  assert.equal((await getPrefs('research')).choices.detail,'brief');
  assert.equal((await getPrefs('coding')).choices.detail,'auto');
  await b.call('agent-preferences',save,409);
  console.log('PASS per-agent native preference write, readback and stale revision denial');
  const catalog=await b.call('agent-skills',{action:'skills.status',role:'research'});
  assert.equal(catalog.role,'research');
  assert.ok(Array.isArray(catalog.items));
  assert.ok(catalog.items.every(x=>!x.description&&!x.filePath&&!x.workspace));
  console.log('PASS native per-role skill projection',catalog.items.length);
  const getNote=role=>b.call('agent-memory',{action:'memory.get',role});
  const initial=await getNote('marketing');
  assert.equal(initial.note,'');
  const taskNote={action:'memory.set',role:'marketing',revision:initial.revision,note:'Example packaging is green.'};
  const changedNote=await b.call('agent-memory',taskNote);
  assert.equal((await getNote('marketing')).note,taskNote.note);
  assert.equal((await getNote('research')).note,'');
  await b.call('agent-memory',taskNote,409);
  const cleared=await b.call('agent-memory',{...taskNote,revision:changedNote.revision,note:''});
  assert.equal(cleared.note,'');
  await b.call('admin/engine/catalog',{action:'catalog'},403);
  console.log('PASS native memory save, conflict, per-role isolation and clear');
  const p=await b.call('studio',{action:'project',name:'Disposable project',memory:''});
  async function invoke(title,role='research'){
    const run=await b.call('studio',{action:'start',title,project:p.id,role,request:randomUUID(),continuity:true});
    const until=Date.now()+175000;
    for(;;){
      const job=await b.call('agent/run?id='+run.id);
      if(job.state==='complete'){assert.ok(job.activity.some(x=>x.kind==='agent-request'));return job.result.trim()}
      assert.ok(['queued','running'].includes(job.state)&&Date.now()<until,'Project task '+job.state);
      await wait(800);
    }
  }
  assert.equal(await invoke('PROJECT_FIRST'),'PILOT READY');
  assert.equal(await invoke('PROJECT_SECOND'),'CONTEXT FOUND');
  assert.equal(await invoke('PROJECT_SECOND','coding'),'CONTEXT CLEAR');
  const session=await b.call('project-session',{action:'session.status',role:'research',project:p.id});
  console.log('Native thread projection',JSON.stringify({found:session.found,editable:session.editable,branches:session.branches?.length,turns:session.turns?.length}));
  assert.equal(session.found,true);
  assert.ok(!session.key&&!session.sessionId&&!session.model&&!session.messages);
  assert.equal(session.editable,true,'Synthetic thread must support controls after the task settles');
  assert.ok(session.turns?.length>=1,'Verified user turns are required');
  if(session.branches?.length===1&&session.branches[0].active&&!session.goal){
    const verified=await b.call('project-session',{action:'session.change',project:p.id,role:'research',
      revision:session.revision,setting:'trim',value:'250',confirm:true});
    assert.equal(verified.applied,false);
    console.log('PASS inspected a short test thread and verified a no-op trim without inference');
  }
  await b.call('studio',{action:'resetSession',project:p.id,role:'research'});
  assert.equal(await invoke('PROJECT_SECOND'),'CONTEXT CLEAR');
  console.log('PASS actual OpenClaw continuity, specialist isolation, fresh session and event projection');
}
{
  const {id}=await b.call('work',{mode:'agent',title:'LORD_BROWSER_SCHEMA',requestId:randomUUID(),run:true},201);
  const until=Date.now()+155000;
  for(;;){
    const job=await b.call('agent/run?id='+id);
    if(job.state==='complete'){assert.equal(job.result.trim(),'BROWSER READY');break}
    assert.ok(['queued','running'].includes(job.state)&&!job.review&&Date.now()<until,'Native browser status '+job.state);
    await wait(1300);
  }
  console.log('PASS OpenClaw browser status through actual native tool, owner policy and a complete tool result turn');
}
async function readPage(decision){
  const {id}=await b.call('studio',{action:'page',url:decision==='decline'?'https://www.iana.org/account':'https://www.iana.org/help/example-domains',question:'Read the heading and first navigation link.',request:randomUUID()});
  const until=Date.now()+155000;
  let decided=false,observed=false;
  for(;;){
    const job=await b.call('agent/run?id='+id);
    if(job.state==='complete'){
      assert.equal(observed,decision==='approve','Only public reads may expose a desktop');
      console.log('Guided browser outcome',job.result.slice(0,115));
      assert.equal(decided,decision==='decline');
      if(decision==='approve')assert.equal(job.result.trim(),'VERIFIED HEADING');
      else assert.match(job.result,/declined/);
      break;
    }
    assert.ok(['queued','running'].includes(job.state)&&Date.now()<until,'Browser check '+job.state);
    if(job.review&&!decided){
      assert.equal(decision,'decline');
      assert.deepEqual(JSON.parse(job.review.detail),[{action:'open',url:'https://www.iana.org/account'}]);
      const frame=await b.browser('watch');
      assert.ok(frame.withheld&&!frame.frame&&frame.task===id&&frame.review.id===job.review.id);
      assert.equal(frame.attempt,job.phases.attempt);
      await b.call('browser',{action:'handoff'},409);
      await a.call('studio',{action:'approve',id:job.review.id},409);
      await b.call('studio',{action:decision,id:job.review.id});
      await b.call('studio',{action:'approve',id:job.review.id},409);
      decided=true;
    }
    if(decision==='approve'&&!observed&&job.state==='running'&&job.activity.some(x=>x.kind==='page-released')&&
       !job.activity.some(x=>x.kind==='page-read')){
      const frame=await b.browser('watch');
      if(frame.frame){
        assert.ok(frame.frame.startsWith('iVBORw0KGgo')&&frame.task===id&&!frame.review);
        assert.equal(frame.attempt,job.phases.attempt);
        observed=true;
      }
    }
    await wait(decision==='approve'&&job.state==='running'&&!observed?500:1300);
  }
}
await readPage('decline');
await readPage('approve');
console.log('PASS owner-bound decline, prompt-free public read, real Chromium heading, correct top navigation order and page text');
assert.equal((await a.browser('status')).paused,true);
assert.equal((await b.browser('stop')).mode,'off');
assert.equal((await a.browser('resume')).paused,false);
console.log('PASS two new registrations, private handoff, selective reset and an owner-bound external worker result');
{
  const {id}=await c.call('work',{mode:'agent',title:'LORD_NATIVE_TAB Open https://www.iana.org/help/example-domains',requestId:randomUUID(),run:true},201);
  const until=Date.now()+195000;
  for(;;){
    const job=await c.call('agent/run?id='+id);
    assert.ok(!job.review,'the user already requested this public read');
    if(job.state==='complete'){assert.equal(job.result.trim(),'TAB VERIFIED');break}
    assert.ok(['queued','running'].includes(job.state)&&Date.now()<until,'Native tab '+job.state);
    await wait(1300);
  }
  assert.equal((await c.browser('stop')).mode,'off');
  console.log('PASS real OpenClaw open and target-bound snapshot without a second prompt');
}
// Exercise the production entry points through a real gateway on this
// disposable runner only. The model above emits fixed usage, no credentials.
{
  const db=new DatabaseSync('/srv/agent-platform/web-data/workspace.sqlite',{timeout:5000});
  db.prepare("UPDATE token_plans SET cap=500000,enabled=1 WHERE plan='Starter'").run();
  // The disposable accounts are minutes old. Their daily/monthly allowance
  // can reset between calls, even between admission and settlement. Compare
  // the full journey with history, and the current balance with its own cycle.
  async function receipts(client){
    const {membership:{tokens:x}}=await client.call('usage');
    const {totals,daily}=await client.call('usage/history?days=7');
    const end=new Date(x.resetAt).toISOString().slice(0,10);
    const last=new Date(x.resetAt-1).toISOString().slice(0,10);
    const start=x.period==='day'?last:last.slice(0,7)+'-01';
    const active=daily.filter(row=>row.date>=start&&row.date<end);
    for(const k of ['chat','agent','held']){
      assert.equal(x[k],active.reduce((sum,row)=>sum+row[k],0),k+' in current cycle');
    }
    assert.equal(x.used,x.chat+x.agent);
    assert.equal(totals.held,0);
    return totals;
  }
  const coldBefore=(await receipts(c)).tokens;
  assert.equal((await c.browser('status')).mode,'off');
  assert.equal((await c.call('engine',{action:'inspect'})).healthy,true);
  const coldOwner=db.prepare("SELECT id FROM users WHERE handle='third.live'").get().id;
  const coldKey=createHash('sha256').update('lord-runtime-v1:'+coldOwner).digest('hex');
  const coldStamp='/srv/agent-platform/agent-tenant/runtime/links/'+coldKey+'/dialog';
  const coldBoot=statSync(coldStamp,{bigint:true}).birthtimeNs;
  const afterInspect=await c.call('chat',{voice:true,title:'LORD_BUDGET_TRIAL_FRESH',requestId:randomUUID()},201);
  assert.equal(statSync(coldStamp,{bigint:true}).birthtimeNs,coldBoot,'Chat must reuse the runtime started by native inspection');
  assert.equal((await c.call('conversation?id='+afterInspect.thread)).tokenUsage.tokens,40);
  assert.equal((await receipts(c)).tokens,coldBefore+40);
  assert.equal((await capacity()).generate,1);
  for(const kind of ['image','video']){
    const payload={kind,prompt:'Private sunrise',requestId:randomUUID()};
    const job=await c.call('creations',payload,202);
    assert.equal((await c.call('creations',payload,202)).id,job.id);
    const end=Date.now()+80000;
    for(;;){
      const item=(await c.call('creations')).items.find(x=>x.id===job.id);
      if(item.state==='ready'){
        assert.equal(item.mime,kind==='image'?'image/png':'video/mp4');
        assert.ok(item.size>50);
        break;
      }
      assert.ok(item.state==='running'&&Date.now()<end,'OpenClaw '+kind+' generation '+item.state);
      await wait(1500);
    }
    await b.call('creations/file?id='+job.id,null,404);
    assert.equal((await c.call('creations',{action:'remove',id:job.id})).ok,true);
    await c.call('creations/file?id='+job.id,null,404);
  }
  assert.equal((await receipts(c)).tokens,coldBefore+86);
  const callId=randomUUID();
  const talk=(op,args={})=>c.call('talk',{callId,op,...args});
  assert.equal((await talk('open',{language:'ar'})).ready,true);
  const voiceBoot=statSync(coldStamp,{bigint:true}).birthtimeNs;
  assert.equal(voiceBoot,coldBoot,'Switching from a clean dialog to Talk must not restart the tenant');
  await b.call('talk',{op:'ping',callId},409);
  assert.equal((await talk('ping')).ok,true);
  const voiceTurn=thread=>c.call('chat',{voice:true,talkId:callId,thread,title:'LORD_BUDGET_TRIAL_VOICE',requestId:randomUUID()},201);
  const voiceFirst=await voiceTurn();
  await talk('interrupt');await talk('end');
  assert.equal((await voiceTurn(voiceFirst.thread)).thread,voiceFirst.thread);
  await talk('end');await talk('close');
  const nextCall=randomUUID();
  assert.equal((await talk('open',{callId:nextCall,language:'en'})).ready,true);
  await c.call('talk',{op:'ping',callId},409);
  await b.call('talk',{op:'ping',callId:nextCall},409);
  assert.equal((await talk('audio',{callId:nextCall,audio:Buffer.alloc(4800).toString('base64')})).interrupted,false);
  assert.equal(statSync(coldStamp,{bigint:true}).birthtimeNs,voiceBoot,'Fresh Talk session must reuse a clean tenant gateway');
  await talk('close',{callId:nextCall});
  console.log('PASS immediate Talk reconnect, new call identity, no tenant restart');
  assert.equal((await receipts(c)).tokens,coldBefore+166);
  console.log('PASS private Talk session, two turns, interruption, account isolation and exact receipts');
  await wait(1500);
  console.log('PASS native voice text turn and private OpenClaw image/video through the web, broker and provider fixture');
  // One no-file request also works on the v3-only fixture. Require an ACP
  // protocol receipt and real gateway usage before accepting the result.
  assert.equal((await c.call('studio')).engine.acp,true);
  const coding={action:'acp',request:randomUUID(),title:'Review this expression LORD_BUDGET_TRIAL_ACP',source:''};
  const task=await c.call('skill-library',coding);
  assert.equal((await c.call('skill-library',coding)).id,task.id);
  const acpLimit=Date.now()+150000;
  for(;;){
    const run=await c.call('agent/run?id='+task.id);
    if(run.state==='complete'){
      assert.equal(run.result.trim(),'BUDGET RECEIPT');assert.equal(run.tokenUsage.tokens,60);assert.ok(run.verification.passed);
      break;
    }
    assert.ok(['queued','running'].includes(run.state)&&Date.now()<acpLimit,'ACP reply '+run.state);
    await wait(1000);
  }
  assert.equal(db.prepare('SELECT count(*) n FROM task_acp_turns WHERE job=?').get(task.id).n,0);
  assert.equal(db.prepare("SELECT count(*) n FROM agent_activity WHERE job=? AND kind='agent-request'").get(task.id).n,1);
  assert.equal((await receipts(c)).tokens,coldBefore+226);
  console.log('PASS isolated OpenClaw ACP coding session, one execution and two review receipts');
  {
    // Seed only the public registry response. No network access, real
    // publisher, operator login or new permissions on the web service.
    const {skillLibrary}=await import('./lib/skill-library.mjs');
    const reviewer={id:randomUUID()},owner={id:coldOwner};
    const descriptor={slug:'fixture-guide',publisher:'local-fixture',version:'1.0.0'};
    const body='---\nname: fixture-guide\ndescription: Test guide.\n---\nUse the label GUIDE_MARKER_427.';
    const sha=createHash('sha256').update(body).digest('hex');
    const lib=skillLibrary(db,{
      product:{admin:u=>u===reviewer,entitlement:()=>({agent:1})},
      engine:{canUse:id=>id===coldOwner},
      catalog:{inspect:async()=>({...descriptor,sha,body})}
    });
    const {id}=await lib.action(owner,{action:'request',...descriptor,sha},()=>true);
    const install={action:'install',id,sha};
    await c.call('skill-library',install,409);
    assert.equal(lib.admin(reviewer,{action:'review',id}).body,body);
    lib.admin(reviewer,{action:'approve',id,sha});
    await b.call('skill-library',install,409);
    assert.equal((await c.call('skill-library',install)).state,'installed');
    const request={action:'run',id,request:randomUUID(),title:'Use the guide to format LORD_HUB_TRIAL'};
    await b.call('skill-library',request,409);
    const task=await c.call('skill-library',request);
    assert.equal((await c.call('skill-library',request)).id,task.id);
    await b.call('agent/run?id='+task.id,null,404);
    const end=Date.now()+120000;
    for(;;){
      const run=await c.call('agent/run?id='+task.id);
      if(run.state==='complete'){
        assert.equal(run.result.trim(),'GUIDE RECEIVED');
        assert.equal(run.tokenUsage.tokens,60);assert.ok(run.verification.passed);
        break;
      }
      assert.ok(['queued','running'].includes(run.state)&&Date.now()<end,'Text skill '+run.state);
      await wait(1000);
    }
    lib.admin(reviewer,{action:'revoke',id,sha});
    await c.call('skill-library',{...request,request:randomUUID()},409);
    assert.equal((await receipts(c)).tokens,coldBefore+286);
    console.log('PASS ClawHub fixture review, owner installation, real OpenClaw delivery, single receipt and revocation');
  }
  assert.equal((await c.browser('stop')).mode,'off');
  console.log('PASS cold native inspection to chat reuses the gateway and settles one token receipt');
  const otherBefore=(await receipts(b)).tokens;
  const prepareId=randomUUID(),before=Date.now();
  const ready=await a.call('prepare-workspace',{mode:'chat',prepareId});
  assert.equal(ready.ready,true,'Idle workspace preparation');
  const sent=Date.now();
  assert.equal((await capacity()).dialog,1);
  const owner=db.prepare("SELECT id FROM users WHERE handle='first.live'").get().id;
  const k=createHash('sha256').update('lord-runtime-v1:'+owner).digest('hex');
  const stamp='/srv/agent-platform/agent-tenant/runtime/links/'+k+'/dialog';
  const birth=()=>statSync(stamp,{bigint:true}).birthtimeNs;
  const boot=birth();
  const request={title:'LORD_BUDGET_TRIAL_PRIOR',requestId:randomUUID(),prepareId};
  const first=await a.call('chat',request,201);
  const latency=db.prepare('SELECT prepared,first_ms FROM chat_latency WHERE work=?').get(first.id);
  assert.equal(latency?.prepared,1);
  const ingress=db.prepare('SELECT gateway_first_ms FROM chat_latency_ingress WHERE work=?').get(first.id);
  assert.ok(ingress && ingress.gateway_first_ms>=0 && ingress.gateway_first_ms<=latency.first_ms,
    'First engine text is measured before first nonblank web output');
  assert.equal((await a.call('chat',request)).id,first.id);
  const second=await a.call('chat',{title:request.title,thread:first.thread,requestId:randomUUID()},201);
  assert.notEqual(first.id,second.id);
  assert.equal((await a.call('conversation?id='+first.thread)).tokenUsage.tokens,80);
  await b.call('conversation?id='+first.thread,null,404);
  const {id}=await a.call('work',{mode:'agent',title:request.title,requestId:randomUUID(),run:true},201);
  const until=Date.now()+180000;
  for(;;){
    const job=await a.call('agent/run?id='+id);
    if(job.state==='complete'){assert.equal(job.tokenUsage.tokens,40);break}
    assert.ok(['queued','running'].includes(job.state)&&Date.now()<until,'Shared token task '+job.state);
    await wait(900);
  }
  assert.equal(birth(),boot,'Chat to agent retains the same runtime');
  const switched=Date.now();
  const fresh=await a.call('chat',{title:'LORD_BUDGET_TRIAL_FRESH',requestId:randomUUID()},201);
  assert.notEqual(fresh.thread,first.thread);
  assert.equal(birth(),boot,'Agent to new chat retains the same runtime');
  assert.ok(db.prepare('SELECT 1 FROM dialog_threads WHERE thread=?').get(fresh.thread));
  assert.equal(readFileSync(stamp,'utf8'),'-'.repeat(97));
  assert.equal((await a.call('conversation?id='+fresh.thread)).tokenUsage.tokens,40);
  assert.equal((await a.call('conversation?id='+first.thread)).tokenUsage.tokens,80);
  console.log('PASS fresh chat after agent with no restart, no tools and no prior context, ms',Date.now()-switched);
  const balance=await receipts(a);
  assert.equal(balance.chat,120);assert.equal(balance.agent,40);assert.equal(balance.held,0);
  assert.equal((await receipts(b)).tokens,otherBefore);
  {
    // Exercise the real OpenClaw user-session path, not just the orchestrator.
    // Two separate roles must return distinct inputs to a third role, under
    // the same tenant. Only the ultimate upstream model is simulated.
    assert.equal((await b.call('studio')).engine.parallelTeam,true);
    const part=(role,focus)=>({role,focus,limit:65536,output:256});
    const run=await b.call('work-tools',{action:'run',request:randomUUID(),title:'LORD_TEAM_TRIAL',role:'coding',
      team:['data','marketing'],parts:[part('data','TEAM_FOCUS_A'),part('marketing','TEAM_FOCUS_B'),part('coding','')]});
    await a.call('agent/run?id='+run.id,null,404);
    const until=Date.now()+180000;
    for(;;){
      const job=await b.call('agent/run?id='+run.id);
      const states=job.control.parts.map(x=>x.state);
      if(job.state==='complete'){
        assert.equal(job.result.trim(),'TEAM SYNTHESIS');
        assert.deepEqual(states,['done','done','done']);
        assert.deepEqual(job.control.parts.map(x=>x.delivery),['subagent','subagent','lead']);
        assert.ok(job.control.parts.every(x=>Number.isSafeInteger(x.elapsedMs)&&x.elapsedMs>=0));
        assert.deepEqual(job.control.parts.map(x=>x.used),[40,40,40]);
        assert.equal(job.tokenUsage.tokens,140);assert.ok(job.verification.passed);
        break;
      }
      assert.ok(['queued','running'].includes(job.state)&&Date.now()<until,'Parallel team '+job.state+' '+states.join(','));
      await wait(1000);
    }
    assert.equal((await receipts(b)).tokens,otherBefore+140);
    const request={action:'start',request:randomUUID(),recipe:'editorial',brief:'LORD_BUDGET_TRIAL_FLOW'};
    let f=await b.call('workflows',request);
    assert.equal((await b.call('workflows',request)).id,f.id);
    await a.call('workflows',{action:'get',id:f.id},404);
    for(let i=0;i<3;i++){
      const until=Date.now()+120000;
      while(['queued','running'].includes(f.state)&&Date.now()<until){
        await wait(1500);
        f=await b.call('workflows',{action:'get',id:f.id});
      }
      assert.equal(f.state,i===2?'complete':'review');
      assert.equal(f.steps.length,i+1);
      assert.equal(f.steps[i].text.trim(),'BUDGET RECEIPT');
      if(i<2){
        const next={action:'approve',id:f.id,revision:f.revision,note:'Use plain language.'};
        f=await b.call('workflows',next);
        assert.equal(f.steps[i].note,next.note);
        await b.call('workflows',next,409);
      }
    }
    assert.equal((await receipts(b)).tokens,otherBefore+320);
    console.log('PASS OpenClaw and Lobster SDK, three real stages, two approvals, no duplicate spend');
    assert.equal((await b.browser('stop')).mode,'off');
    console.log('PASS OpenClaw sessions_spawn, two isolated children, lead synthesis and two verification calls');
  }
  // Exhaust the current cycle even when yesterday's 160 tokens rolled off.
  const left=(await a.call('usage')).membership.tokens;
  const cap=left.resetAt-Date.now()<60000?0:left.used;
  db.prepare("UPDATE token_plans SET cap=? WHERE plan='Starter'").run(cap);
  assert.equal((await a.call('usage')).membership.tokens.remaining,0);
  await a.call('chat',{title:request.title,requestId:randomUUID()},429);
  await a.call('work',{mode:'agent',title:request.title,requestId:randomUUID(),run:true},429);
  // Increase only the fixture account. Never change the plan or the other owner's balance.
  db.prepare("INSERT OR REPLACE INTO token_overrides VALUES(?,'Starter',300000)").run(owner);
  const retry={mode:'agent',title:'LORD_BUDGET_TRIAL_REPLENISHED',requestId:randomUUID(),run:true};
  const next=await a.call('work',retry,201);
  const deadline=Date.now()+180000;
  for(;;){
    const task=await a.call('agent/run?id='+next.id);
    if(task.state==='complete'){assert.equal(task.tokenUsage.tokens,40);break}
    assert.ok(['queued','running'].includes(task.state)&&Date.now()<deadline,'Replenished task '+task.state);
    await wait(900);
  }
  const topup=await receipts(a);
  assert.equal(topup.tokens,200);assert.equal(topup.held,0);
  console.log('PASS test-only allowance raised to 300000, blocked user completed a new task, 40 tokens');
  // A fresh paid fixture exercises the real web queue, worker, isolated
  // broker, simultaneous model requests and the same user's token ledger.
  await a.browser('stop');
  await b.browser('stop');
  const pair=await account('parallel.live');
  const uid=db.prepare("SELECT id FROM users WHERE handle='parallel.live'").get().id;
  db.prepare("INSERT INTO memberships(user,plan) VALUES(?,'Plus')").run(uid);
  db.prepare("UPDATE token_plans SET cap=300000,enabled=1 WHERE plan='Plus'").run();
  const ids=[];
  for(const letter of ['A','B']){
    const j=await pair.call('work',{mode:'agent',title:'Write a short poem about winter LORD_PAIR_'+letter,requestId:randomUUID(),run:true},201);
    ids.push(j.id);
  }
  const endPair=Date.now()+180000;
  let concurrent=false;
  for(;;){
    const jobs=await Promise.all(ids.map(id=>pair.call('agent/run?id='+id)));
    if(jobs.every(j=>j.state==='running')&&jobs.some(j=>j.independent))concurrent=true;
    if(jobs.every(j=>j.state==='complete')){
      assert.deepEqual(jobs.map(j=>j.result.trim()),['POEM A','POEM B']);
      assert.equal(concurrent,true);break;
    }
    assert.ok(jobs.every(j=>['running','queued','complete'].includes(j.state))&&Date.now()<endPair,
      'Parallel fixture '+jobs.map(j=>j.state).join(','));
    await wait(500);
  }
  const budget=await receipts(pair);
  assert.equal(budget.tokens,80);assert.equal(budget.held,0);
  assert.equal(db.prepare('SELECT count(*) n FROM task_lanes WHERE owner=?').get(uid).n,0);
  assert.ok(db.prepare('SELECT 1 FROM concurrency_events WHERE width=2 AND held>=12288').get());
  await b.call('agent/run?id='+ids[1],null,404);
  console.log('PASS Plus same-owner queue, two concurrent model requests, distinct results, 80 tokens, no holds');
  db.close();
  console.log('PASS real prepared OpenClaw chat and task share one allowance. Fixture startup ms',sent-before,'first text ms',latency.first_ms);
}
JS
