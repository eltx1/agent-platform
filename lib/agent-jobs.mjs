import {randomUUID} from 'node:crypto';

function reject(status,code){
  throw Object.assign(new Error(code),{status,code});
}

export function agentJobs(db,product){
  db.exec(`
    CREATE TABLE IF NOT EXISTS agent_jobs(
      id TEXT PRIMARY KEY REFERENCES work(id), owner TEXT NOT NULL REFERENCES users(id),
      state TEXT NOT NULL, created INTEGER NOT NULL, updated INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS agent_queue ON agent_jobs(state,created);
    CREATE INDEX IF NOT EXISTS agent_work_pages ON work(user,mode,created DESC,id DESC);
    CREATE TABLE IF NOT EXISTS agent_events(
      seq INTEGER PRIMARY KEY, job TEXT NOT NULL REFERENCES agent_jobs(id),
      state TEXT NOT NULL, created INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS agent_event_order ON agent_events(job,seq);
    CREATE TABLE IF NOT EXISTS agent_sources(
      job TEXT PRIMARY KEY REFERENCES work(id), entry TEXT NOT NULL REFERENCES work(id)
    );
    BEGIN IMMEDIATE;
    -- Retain only the transitions actually recorded by the earlier worker.
    INSERT INTO agent_events(job,state,created)
      SELECT j.id,j.state,j.updated FROM agent_jobs j
      WHERE NOT EXISTS(SELECT 1 FROM agent_events e WHERE e.job=j.id);
    CREATE TRIGGER IF NOT EXISTS agent_enqueued AFTER INSERT ON agent_jobs BEGIN
      INSERT INTO agent_events(job,state,created) VALUES(NEW.id,NEW.state,NEW.created);
    END;
    CREATE TRIGGER IF NOT EXISTS agent_state_changed AFTER UPDATE OF state ON agent_jobs
    WHEN OLD.state<>NEW.state BEGIN
      INSERT INTO agent_events(job,state,created) VALUES(NEW.id,NEW.state,NEW.updated);
    END;
    COMMIT;
  `);
  const url=process.env.AGENT_BROKER_URL;
  const key=process.env.AGENT_BROKER_KEY;
  const enabled=Boolean(url&&key);

  function transaction(fn){
    db.exec('BEGIN IMMEDIATE');
    try {
      const result=fn();
      db.exec('COMMIT');
      return result;
    }catch(error){db.exec('ROLLBACK');throw error;}
  }

  function owned(user,id){
    if(typeof id!=='string'||!id||id.length>64)reject(404,'not_found');
    const work=db.prepare("SELECT id,title,result,created FROM work WHERE user=? AND id=? AND mode='agent'").get(user,id);
    if(!work)reject(404,'not_found');
    return work;
  }

  function draft(user,title,sourceEntry=null){
    if(typeof title!=='string'||!title.trim()||title.length>2000)reject(400,'invalid');
    return transaction(()=>{
      if(sourceEntry!==null){
        if(typeof sourceEntry!=='string'||sourceEntry.length>64)reject(400,'invalid');
        const source=db.prepare(`SELECT e.work FROM conversation_entries e
          JOIN conversations c ON c.id=e.thread JOIN work w ON w.id=e.work
          WHERE w.user=? AND c.user=? AND c.archived=0 AND w.id=? AND w.mode IN('chat','reply')`)
          .get(user,user,sourceEntry);
        if(!source)reject(404,'not_found');
      }
      const id=randomUUID();
      db.prepare("INSERT INTO work VALUES(?,?,'agent',?,'',?)").run(id,user,title.trim(),Date.now());
      if(sourceEntry!==null)db.prepare('INSERT INTO agent_sources VALUES(?,?)').run(id,sourceEntry);
      return {id};
    });
  }

  function list(user,before){
    // Cursors are scoped to a user's own agent work, including drafts.
    const cursor=before?owned(user,before):null;
    const pageSize=20;
    const rows=db.prepare(`SELECT w.id,w.title,w.created,coalesce(j.state,'draft') state
      FROM work w LEFT JOIN agent_jobs j ON j.id=w.id AND j.owner=w.user
      WHERE w.user=$user AND w.mode='agent'
      AND ($first=1 OR w.created<$time OR (w.created=$time AND w.id<$cursor))
      ORDER BY w.created DESC,w.id DESC LIMIT $limit`)
      .all({user,first:Number(!cursor),time:cursor?.created??0,cursor:cursor?.id??'',limit:pageSize+1});
    const items=rows.slice(0,pageSize);
    return {items,next:rows.length>pageSize?items.at(-1).id:null};
  }

  function detail(user,id){
    const work=owned(user,id);
    const job=db.prepare('SELECT state FROM agent_jobs WHERE owner=? AND id=?').get(user,id);
    const events=db.prepare('SELECT state,created FROM agent_events WHERE job=? ORDER BY seq').all(id);
    const sourceId=db.prepare('SELECT entry FROM agent_sources WHERE job=?').get(id)?.entry;
    let source=null;
    if(sourceId){
      source=db.prepare(`SELECT c.id thread,c.title,c.archived,e.work entry FROM conversation_entries e
        JOIN conversations c ON c.id=e.thread JOIN work w ON w.id=e.work
        WHERE c.user=? AND w.user=? AND e.work=?`).get(user,user,sourceId)??null;
    }
    return {...work,state:job?.state??'draft',events:[{state:'draft',created:work.created},...events],source};
  }

  function enqueue(user,id){
    return transaction(()=>{
      owned(user,id);
      const prior=db.prepare('SELECT state FROM agent_jobs WHERE id=? AND owner=?').get(id,user);
      if(prior){
        if(prior.state==='cancelled')reject(409,'task_cancelled');
        return {id};
      }
      if(!enabled)reject(503,'offline');
      const e=product.entitlement(user);
      if(e.agentUsed>=e.agent)reject(429,'monthly_cap');
      const now=Date.now();
      db.prepare('INSERT INTO agent_jobs VALUES(?,?,?,?,?)').run(id,user,'queued',now,now);
      db.prepare('INSERT INTO usage_agent VALUES(?,?,?,?)').run(user,randomUUID(),id,new Date(now).toISOString().slice(0,7));
      return {id};
    });
  }

  function cancel(user,id){
    return transaction(()=>{
      owned(user,id);
      const row=db.prepare('SELECT state FROM agent_jobs WHERE id=? AND owner=?').get(id,user);
      if(row?.state==='cancelled')return {id,state:'cancelled'};
      const changed=db.prepare("UPDATE agent_jobs SET state='cancelled',updated=? WHERE owner=? AND id=? AND state='queued'").run(Date.now(),user,id);
      if(!changed.changes)reject(409,'cannot_cancel');
      db.prepare('DELETE FROM usage_agent WHERE user=? AND work=?').run(user,id);
      return {id,state:'cancelled'};
    });
  }

  async function processNext(){
    const job=db.prepare("UPDATE agent_jobs SET state='running',updated=? WHERE id=(SELECT id FROM agent_jobs WHERE state='queued' ORDER BY created,id LIMIT 1) RETURNING id,owner").get(Date.now());
    if(!job)return;
    try{
      const {title}=owned(job.owner,job.id);
      const response=await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(120000),
        headers:{Authorization:'Bearer '+key,'Content-Type':'application/json','Idempotency-Key':job.id},
        body:JSON.stringify({version:1,taskId:job.id,workspaceId:job.owner,prompt:title})});
      if(!response.ok)throw Error('Broker error');
      const out=await response.json();
      if(out.taskId!==job.id||out.workspaceId!==job.owner||typeof out.result!=='string'||!out.result.trim()||out.result.length>64000)throw Error('Unexpected broker response');
      transaction(()=>{
        db.prepare('UPDATE work SET result=? WHERE id=? AND user=?').run(out.result,job.id,job.owner);
        db.prepare("UPDATE agent_jobs SET state='complete',updated=? WHERE id=?").run(Date.now(),job.id);
      });
    }catch{
      db.prepare("UPDATE agent_jobs SET state='uncertain',updated=? WHERE id=?").run(Date.now(),job.id);
    }
  }
  // This pilot has one worker process. Recover an interrupted dispatch even if the
  // broker credentials are temporarily unavailable after the restart.
  db.prepare("UPDATE agent_jobs SET state='uncertain',updated=? WHERE state='running'").run(Date.now());
  if(enabled){
    let busy=false;
    setInterval(async()=>{
      if(busy)return;
      busy=true;
      try{await processNext();}catch{console.error('Agent queue unavailable');}finally{busy=false;}
    },1000).unref();
  }
  return {enabled,enqueue,cancel,list,detail,draft};
}
