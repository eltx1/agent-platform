import {randomUUID} from 'node:crypto';

export function agentJobs(db,product){
  db.exec(`CREATE TABLE IF NOT EXISTS agent_jobs(
    id TEXT PRIMARY KEY REFERENCES work(id), owner TEXT NOT NULL REFERENCES users(id),
    state TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS agent_queue ON agent_jobs(state,created)`);
  const url=process.env.AGENT_BROKER_URL;
  const key=process.env.AGENT_BROKER_KEY;
  const enabled=Boolean(url&&key);
  function enqueue(user,id){
    if(!enabled)throw Object.assign(new Error(),{status:503,code:'offline'});
    db.exec('BEGIN IMMEDIATE');
    try{
      const row=db.prepare("SELECT id FROM work WHERE user=? AND id=? AND mode='agent'").get(user,id);
      if(!row)throw Object.assign(new Error(),{status:404,code:'not_found'});
      if(!db.prepare('SELECT 1 FROM agent_jobs WHERE id=?').get(id)){
        const e=product.entitlement(user);
        if(e.agentUsed>=e.agent)throw Object.assign(new Error(),{status:429,code:'monthly_cap'});
        const now=Date.now();
        db.prepare('INSERT INTO agent_jobs VALUES(?,?,?,?,?)').run(id,user,'queued',now,now);
        db.prepare('INSERT INTO usage_agent VALUES(?,?,?,?)').run(user,randomUUID(),id,new Date(now).toISOString().slice(0,7));
      }
      db.exec('COMMIT');
    }catch(e){db.exec('ROLLBACK');throw e;}
    return {id};
  }
  async function processNext(){
    const job=db.prepare("UPDATE agent_jobs SET state='running',updated=? WHERE id=(SELECT id FROM agent_jobs WHERE state='queued' ORDER BY created LIMIT 1) RETURNING id,owner").get(Date.now());
    if(!job)return;
    try{
      const {title}=db.prepare('SELECT title FROM work WHERE id=? AND user=?').get(job.id,job.owner);
      const r=await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(120000),headers:{Authorization:'Bearer '+key,'Content-Type':'application/json','Idempotency-Key':job.id},
        body:JSON.stringify({version:1,taskId:job.id,workspaceId:job.owner,prompt:title})});
      if(!r.ok)throw Error();
      const out=await r.json();
      if(out.taskId!==job.id||out.workspaceId!==job.owner||typeof out.result!=='string'||!out.result.trim()||out.result.length>64000)throw Error();
      db.exec('BEGIN IMMEDIATE');
      try{
        db.prepare('UPDATE work SET result=? WHERE id=? AND user=?').run(out.result,job.id,job.owner);
        db.prepare("UPDATE agent_jobs SET state='complete',updated=? WHERE id=?").run(Date.now(),job.id);
        db.exec('COMMIT');
      }catch(e){db.exec('ROLLBACK');throw e;}
    }catch{db.prepare("UPDATE agent_jobs SET state='uncertain',updated=? WHERE id=?").run(Date.now(),job.id);}
  }
  if(enabled){
    // Single-instance pilot. Never automatically replay external effects after a crash.
    db.prepare("UPDATE agent_jobs SET state='uncertain' WHERE state='running'").run();
    let busy=false;
    setInterval(async()=>{if(busy)return;busy=true;try{await processNext();}catch{console.error('Agent queue unavailable');}finally{busy=false;}},1000).unref();
  }
  return {enabled,enqueue};
}
