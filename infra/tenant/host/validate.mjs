import {parseEnv} from 'node:util';
import {readFileSync,realpathSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID,randomBytes} from 'node:crypto';
import {plan} from './plan.mjs';
const settings=parseEnv(readFileSync('/etc/agent-platform/web.env','utf8'));
if(realpathSync(settings.DB_PATH)!=='/srv/agent-platform/web-data/workspace.sqlite')
  throw Error('Check the current database location');
const db=new DatabaseSync(settings.DB_PATH,{readOnly:true,timeout:5000});
const handle=process.argv[2],action=process.argv[3];
if(!handle||handle==='*')throw Error('Expected an exact handle');
// Dry run only. Random credentials generated here never reach the filesystem.
const planned=parseEnv(plan(db,settings,handle,1)['app.env']);
db.close();
if(action==='inspect'){
  console.log('Origin, local model, worker, owner and queue verified');
}else{
  const env=parseEnv(readFileSync('/etc/agent-platform/tenant-pilot/broker.env','utf8'));
  const id=env.LORD_TENANT_OWNERS;
  if(id!==planned.LORD_TENANT_OWNERS)throw Error('Enrollment changed');
  const post=async(route,data,timeout=10000)=>{
    const res=await fetch('http://127.0.0.1:24191/'+route,{method:'POST',redirect:'error',
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+env.LORD_TENANT_KEY,
        'idempotency-key':data.taskId||randomUUID()},body:JSON.stringify(data),signal:AbortSignal.timeout(timeout)});
    return {code:res.status,body:await res.json()};
  };
  const session=randomBytes(32).toString('hex');
  const control=(action,workspaceId=id)=>post('browser',{workspaceId,action,session},35000);
  if((await control('status',randomUUID())).code!==403)throw Error('Unexpected foreign access');
  const off=async()=>{const r=await control('status');if(r.code!==200||r.body.mode!=='off'||r.body.paused!==false)throw Error('Expected an idle new owner')};
  await off();
  if(action==='smoke'){
    const job={workspaceId:id,version:1,taskId:randomUUID(),prompt:'Return only the two words PILOT READY. No tools.'};
    try{
      const answer=await post('run',job,205000);
      if(answer.code!==200||answer.body.taskId!==job.taskId||answer.body.workspaceId!==id||
        !/^PILOT READY[.!]?$/i.test(answer.body.result?.trim()||''))throw Error('Pilot inference did not pass. Status '+answer.code);
      console.log('Confirmed real isolated model response');
    }finally{
      if((await control('stop')).code!==200)throw Error('Check sandbox shutdown');
    }
    await off();
  }else if(action!=='status')throw Error('Unknown check');
  console.log('Only approved owner allowed, runtime off');
}
