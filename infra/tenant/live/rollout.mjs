import {DatabaseSync,backup} from 'node:sqlite';
import {readFileSync,writeFileSync,statSync,statfsSync,realpathSync} from 'node:fs';
import {parseEnv} from 'node:util';
import {randomUUID,randomBytes,createHmac} from 'node:crypto';
import {keyOf} from '../pool.mjs';
import {checkVolume} from '../guards.mjs';
import {execFileSync} from 'node:child_process';

const [op,uid,snapshot]=process.argv.slice(2);
const base='/srv/agent-platform',home=base+'/agent-tenant',conf='/etc/agent-platform';
function check(ok,label){if(!ok)throw Error(label)}
const read=name=>parseEnv(readFileSync(conf+'/'+name+'.env','utf8'));
const web=read('web'),app=read('tenant-pilot/app'),broker=read('tenant-pilot/broker');
const path=base+'/web-data/workspace.sqlite';
check(realpathSync(web.DB_PATH)===path&&web.APP_ORIGIN==='https://lordai.net'&&web.AGENT_WORKER_MODE==='external','Web instance');
check(/^[1-9]\d+$/.test(uid)&&statSync(home).uid===Number(uid)&&realpathSync(home)===home&&
  !(statSync(home).mode&0o077)&&statSync(home).dev!==statSync(base).dev,'Runtime mount');
check(broker.DOCKER_HOST==='unix:///run/user/'+uid+'/docker.sock'&&broker.LORD_RUNTIME_DIR===home+'/runtime','Runtime path');
check(app.LORD_TENANT_KEY===broker.LORD_TENANT_KEY&&/^[a-f0-9]{80}$/.test(app.LORD_TENANT_KEY)&&
  app.LORD_TENANT_KEY!==web.AGENT_BROKER_KEY&&app.LORD_TENANT_OWNERS===broker.LORD_TENANT_OWNERS,'Pilot key');
const owner=app.LORD_TENANT_OWNERS;
const liveKey=op==='preflight'?randomBytes(40).toString('hex'):read('tenant-live/app').LORD_TENANT_KEY;
check(/^[a-f0-9]{80}$/.test(liveKey)&&liveKey!==app.LORD_TENANT_KEY&&liveKey!==web.AGENT_BROKER_KEY,'Dedicated live key');
const key=op==='preflight'?app.LORD_TENANT_KEY:liveKey;
const json=async (workspaceId,action,session='0'.repeat(64),credential=key)=>{
  const r=await fetch('http://127.0.0.1:24191/browser',{method:'POST',redirect:'error',signal:AbortSignal.timeout(50000),
    headers:{'Content-Type':'application/json',Authorization:'Bearer '+credential},
    body:JSON.stringify({workspaceId,action,session})});
  if(!r.ok)return {code:r.status};
  return {code:r.status,...await r.json()};
};
const db=new DatabaseSync(path,{readOnly:true,timeout:5000});
const count=sql=>db.prepare('SELECT count(*) AS n FROM '+sql).get().n;
const idle=()=>check(!count("agent_jobs WHERE state IN ('running','queued')"),'Tasks are active');
const ensureOff=async()=>check((await json(owner,'status')).mode==='off','Active pilot session');
check(db.prepare('SELECT id FROM users WHERE handle=?').get('mohamedwahieed')?.id===owner,'Pilot owner');
const write=(name,settings)=>{
  const text=Object.entries(settings).map(([k,v])=>{
    check(!/[\r\n'\\]/.test(v),'Unexpected value');return k+"='"+v+"'\n";
  }).join('');
  writeFileSync(conf+'/tenant-live/'+name+'.env',text,{flag:'wx',mode:0o600});
};
if(op==='preflight'||op==='backup'){
  idle();
  check(!count("isolated_owners WHERE owner!='"+owner+"'"),'Unexpected enrollment');
  const disk=statfsSync(base);
  check(disk.bavail*disk.bsize>8*1024**3+statSync(path).size*2,'Disk reserve');
  await ensureOff();
  if(op==='preflight'){
    check((await json(randomUUID(),'status')).code===403,'Prior broker mode');
    const common={LORD_TENANT_LIVE:'1',LORD_TENANT_OWNERS:'*',LORD_TENANT_KEY:liveKey};
    write('app',{...common,LORD_NOVNC_ROOT:app.LORD_NOVNC_ROOT,LORD_PRIVATE_BROWSER:'1'});
    write('broker',{...common,LORD_RUNTIME_MODE:'tenant',LORD_RUNTIME_NETWORKS:'per-owner',
      DOCKER_HOST:broker.DOCKER_HOST,LORD_CHROMIUM_POLICY:broker.LORD_CHROMIUM_POLICY,LORD_RUNTIME_DIR:broker.LORD_RUNTIME_DIR});
  }else{
    await backup(db,snapshot+'/workspace.sqlite');
    const copy=new DatabaseSync(snapshot+'/workspace.sqlite',{readOnly:true});
    check(copy.prepare('PRAGMA quick_check').get().quick_check==='ok','Database snapshot');
    copy.close();
  }
}else if(op==='verify'){
  const users=count('users');
  check(users>0&&users===count('isolated_owners')&&!count('users WHERE id NOT IN (SELECT owner FROM isolated_owners)')&&
    count("sqlite_schema WHERE type='trigger' AND name='isolate_new_accounts'")===1,'Enrollment coverage');
  check((await json('not-a-user','status')).code===403,'Malformed identity');
  check((await json(randomUUID(),'status')).mode==='off','Live mode');
  console.log('Automatic isolation confirmed for '+users+' of '+users+' current accounts and registration trigger active');
}else if(op==='trial'||op==='shared'){
  const shared=op==='shared';
  async function capacity(){
    const response=await fetch('http://127.0.0.1:24191/capacity',{method:'POST',redirect:'error',
      signal:AbortSignal.timeout(3500),headers:{Authorization:'Bearer '+liveKey},body:'{}'});
    check(response.ok,'Capacity endpoint');
    const state=await response.json();
    check(state.shared&&!state.draining,'Verify aggregate cgroup accounting');
    return state;
  }
  if(shared){
    idle();
    const state=await capacity();
    check(!state.agents&&!state.starting&&!state.privateSessions,'Wait for an idle server');
  }
  check((await json(owner,'status',undefined,app.LORD_TENANT_KEY)).code===401,'Pilot credential must be refused');
  check((await json('invalid','status')).code===403,'Malformed workspace identity');
  const ids=Array.from({length:shared?3:2},()=>randomUUID());
  const docker=(...args)=>execFileSync('runuser',['-u','agent-tenant','--','env','HOME='+home,
    'DOCKER_HOST='+broker.DOCKER_HOST,'docker',...args],{encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:45000}).trim();
  const name=id=>'lord-tenant-'+keyOf(id);
  const session=randomBytes(32).toString('hex');
  const volumes=docker('volume','ls','--format','{{.Name}}').split('\n');
  for(const id of ids)check(!volumes.some(v=>v.startsWith(name(id)))&&!db.prepare('SELECT 1 FROM users WHERE id=?').get(id),'Test identity');
  try{
    const replies=[];
    if(shared){
      for(const id of ids){
        check((await capacity()).canStartPrivate,'Insufficient capacity for a safe smoke test');
        replies.push(await json(id,'private',session));
        const state=await capacity();
        check(state.privateSessions===replies.length,'Live private session count');
        console.log('Private sessions '+state.privateSessions+', available host RAM '+state.availableMiB+' MiB');
      }
    }else replies.push(...await Promise.all(ids.map(id=>json(id,'private',session))));
    check(replies.every(r=>r.mode==='private'&&r.paused&&r.ticket)&&new Set(replies.map(r=>r.ticket)).size===ids.length,'Distinct private desktops');
    const networks=new Set();
    for(const id of ids){
      const n=name(id);
      const s=JSON.parse(docker('inspect','--format','{{json .NetworkSettings.Networks}}',n));
      check(Object.keys(s).length===1&&s['lord-net-'+keyOf(id)],'Network ownership');
      networks.add(Object.keys(s)[0]);
      const mounts=JSON.parse(docker('inspect','--format','{{json .Mounts}}',n));
      const own=mounts.filter(x=>x.Type==='volume').map(x=>x.Name);
      check(own.length===2&&own.includes(n+'-profile')&&own.includes(n+'-downloads')&&!mounts.some(m=>m.Destination.endsWith('.sock')),'Private mounts');
      check(!docker('top',n,'-eo','pid,comm').match(/openclaw|node /i),'Private processes');
    }
    check(networks.size===ids.length,'Shared bridge');
    console.log(ids.length+' isolated desktops with separate networks and volumes confirmed');
    if(shared)check((await json(ids[2],'resume',session)).mode==='off','Stop third test desktop');
    const a=name(ids[0]),b=name(ids[1]);
    docker('exec',a,'touch','/home/node/Downloads/verification.txt');
    docker('exec',b,'test','!','-e','/home/node/Downloads/verification.txt');
    check((await json(ids[1],'resume',session)).mode==='off','Stop second desktop');
    const code='const net=require("node:net");const s=net.connect(3128,"lord-browser-proxy",()=>s.write("CONNECT localhost:443 HTTP/1.1\\r\\nHost: localhost:443\\r\\n\\r\\n"));s.setTimeout(6000,()=>process.exit(1));s.on("data",x=>process.exit(x.toString().includes("403")?0:1))';
    docker('exec',a,'node','-e',code);
    console.log('Confirmed internal host refusal');
    const testUrl='https://www.iana.org/help/example-domains';
    const response=docker('exec',a,'bash','-c',
      'timeout 28 chromium --headless --no-first-run --disable-gpu --user-data-dir=/tmp/verify --dump-dom '+testUrl+' 2>/dev/null');
    check(response.includes('Example Domains')&&response.includes('documentation purposes')&&!response.includes('chrome-error://'),'Real HTTPS through restricted browser');
    console.log('Public TLS verified through Chromium');
    // Reuse only the synthetic owner's private profile. Never start, resume
    // or dispatch a test job in the pilot user's saved browser.
    check((await json(ids[0],'resume',session)).mode==='off','Stop first desktop');
    for(const id of ids){
      const body=JSON.stringify({action:'probe',owner:keyOf(id),nonce:randomUUID(),at:Date.now()});
      const sig=createHmac('sha256',web.CHAT_GATEWAY_KEY).update('lord-ai-relay/1\n'+body).digest('hex');
      const probe=await fetch('http://127.0.0.1:24417/_local/agent-policy',{method:'POST',redirect:'error',
        headers:{'x-lord-signature':sig},body,signal:AbortSignal.timeout(5000)});
      check(probe.ok,'Register short-lived synthetic model probe');
    }
    const job={version:1,workspaceId:ids[1],taskId:randomUUID(),
      prompt:'Return only the two words PILOT READY. No tools.'};
    const result=await fetch('http://127.0.0.1:24191/run',{method:'POST',redirect:'error',
      signal:AbortSignal.timeout(205000),headers:{'Content-Type':'application/json',
        Authorization:'Bearer '+liveKey,'Idempotency-Key':job.taskId},body:JSON.stringify(job)});
    check(result.status===200,'Isolated inference status '+result.status);
    const answer=await result.json();
    check(answer.workspaceId===job.workspaceId&&answer.taskId===job.taskId&&
      /^PILOT READY[.!]?$/i.test(answer.result?.trim()||''),'Isolated inference response');
    check((await json(ids[1],'status')).mode==='agent'&&(await json(ids[0],'status')).mode==='off','Task ownership');
    console.log('Isolated model and synthetic owner verified');
    if(shared){
      const state=await capacity();
      check(state.agents===1&&state.canStartAgent,'Insufficient remaining capacity for a second agent');
      const run=async workspaceId=>{
        const task={...job,taskId:randomUUID(),workspaceId};
        const result=await fetch('http://127.0.0.1:24191/run',{method:'POST',redirect:'error',
          signal:AbortSignal.timeout(205000),headers:{'Content-Type':'application/json',
            Authorization:'Bearer '+liveKey,'Idempotency-Key':task.taskId},body:JSON.stringify(task)});
        check(result.ok,'Parallel verification status '+result.status);
        const reply=await result.json();
        check(reply.workspaceId===workspaceId&&reply.taskId===task.taskId&&/^PILOT READY[.!]?$/i.test(reply.result?.trim()||''),'Parallel response ownership');
      };
      const results=await Promise.allSettled(ids.slice(0,2).map(run));
      for(const result of results)if(result.status==='rejected')throw result.reason;
      const end=await capacity();
      check(end.agents===2&&!end.privateSessions,'Two separate OpenClaw runtimes');
      console.log('Both concurrent OpenClaw requests passed. Host RAM available '+end.availableMiB+' MiB');
    }
  }finally{
    const failures=[];
    for(const id of ids){
      try{
        check((await json(id,'resume',session)).mode==='off','Test shutdown');
        for(const kind of ['profile','downloads','state']){
          const v=name(id)+'-'+kind;
          if(!docker('volume','ls','--format','{{.Name}}').split('\n').includes(v))continue;
          checkVolume(JSON.parse(docker('volume','inspect',v))[0],keyOf(id),kind);
          check(docker('volume','rm',v)===v,'Temporary volume cleanup');
        }
      }catch{failures.push(id)}
    }
    check(!failures.length,'Check temporary workspace cleanup');
  }
}else throw Error('Unknown operator step');
db.close();
