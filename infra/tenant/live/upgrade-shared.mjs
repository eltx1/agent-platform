// Read-only local checks for upgrade-shared.sh. Keep all credentials, account
// IDs and detailed broker responses inside this process.
import {readFileSync,realpathSync} from 'node:fs';
import {parseEnv} from 'node:util';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as sleep} from 'node:timers/promises';

const [action,since]=process.argv.slice(2);
let phase='live configuration';
let db;
function check(ok){if(!ok)throw Error()}
try{
  const read=name=>parseEnv(readFileSync('/etc/agent-platform/'+name+'.env','utf8'));
  const app=read('tenant-live/app'),web=read('web');
  check(app.LORD_TENANT_LIVE==='1'&&app.LORD_TENANT_OWNERS==='*'&&app.LORD_PRIVATE_BROWSER==='1'&&
    /^[a-f0-9]{80}$/.test(app.LORD_TENANT_KEY)&&web.AGENT_WORKER_MODE==='external');
  const path='/srv/agent-platform/web-data/workspace.sqlite';
  check(web.DB_PATH===path&&realpathSync(path)===path);
  const post=async(route,body)=>{
    const r=await fetch('http://127.0.0.1:24191/'+route,{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(2500),
      headers:{Authorization:'Bearer '+app.LORD_TENANT_KEY,'Content-Type':'application/json'},
      body:JSON.stringify(body)
    });
    check(r.ok);
    return r.json();
  };
  phase='automatic enrollment';
  db=new DatabaseSync(path,{readOnly:true,timeout:5000});
  check(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='trigger' AND name='isolate_new_accounts' AND tbl_name='users'").get());
  check(!db.prepare('SELECT 1 FROM users u WHERE NOT EXISTS(SELECT 1 FROM isolated_owners WHERE owner=u.id) LIMIT 1').get());
  if(action==='idle'){
    phase='queued or running tasks';
    check(!db.prepare("SELECT 1 FROM agent_jobs WHERE state IN ('running','queued') LIMIT 1").get());
    phase='active chat';
    check(!db.prepare("SELECT 1 FROM inference_uses WHERE state='reserved' LIMIT 1").get());
    // The original production broker predates /capacity. Ask it only for
    // status. A warm idle agent is safe to drain, a live viewer is not.
    phase='private viewer or workspace transition';
    for(const {id} of db.prepare('SELECT id FROM users').all()){
      const state=await post('browser',{action:'status',workspaceId:id,session:'0'.repeat(64)});
      check(state.mode==='off'||state.mode==='agent');
    }
  }else if(action==='ready'){
    phase='shared broker capacity';
    const state=await post('capacity',{});
    check(state.work===1&&state.native===1&&state.realtime===1&&state.repository===1&&state.shared===true&&state.draining===false&&(Number(since)===0||state.agents===0)&&
      state.privateSessions===0&&state.starting===0&&state.availableMiB>0);
    phase='fresh worker heartbeat';
    const heartbeat=db.prepare('SELECT h.seen FROM operation_heartbeat h JOIN operation_policy p ON p.id=h.id AND p.version=h.version WHERE h.id=1 AND h.processors>0');
    const deadline=Date.now()+15000;
    for(;;){
      const seen=heartbeat.get()?.seen;
      if(seen>=Number(since)&&seen<=Date.now()&&Date.now()-seen<15000)break;
      check(Date.now()<deadline);
      await sleep(250);
    }
    console.log('Automatic enrollment, shared capacity and fresh worker heartbeat verified');
  }else throw Error();
}catch{
  console.error('Upgrade check failed at '+phase);
  process.exitCode=1;
}finally{db?.close()}
