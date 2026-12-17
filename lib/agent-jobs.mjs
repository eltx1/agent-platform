import {tenantRouting} from './tenant-routing.mjs';
import {safeCsv,csvReceipt,readCsv} from './agent-csv.mjs';
import {renderSitePage} from './agent-site-artifact.mjs';
import {resolveAgentFormat} from '../public/agent-intent.js';
import {reconcileCsv} from './agent-reconcile.mjs';
import {createHash,randomUUID} from 'node:crypto';

function reject(status,code){
  throw Object.assign(new Error(code),{status,code});
}

export function agentJobs(db,product,{mode=process.env.AGENT_WORKER_MODE==='external'?'web':'inline',routing=tenantRouting(db)}={}){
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
  db.exec(`CREATE TABLE IF NOT EXISTS agent_options(
    job TEXT PRIMARY KEY REFERENCES work(id), context TEXT, format TEXT NOT NULL DEFAULT 'txt'
  );
  CREATE TABLE IF NOT EXISTS agent_requests(
    owner TEXT NOT NULL REFERENCES users(id), request TEXT NOT NULL, digest TEXT NOT NULL,
    job TEXT NOT NULL REFERENCES work(id), PRIMARY KEY (owner, request)
  );
  CREATE TABLE IF NOT EXISTS agent_references(
    job TEXT PRIMARY KEY REFERENCES work(id), previous TEXT REFERENCES work(id),
    summary TEXT, filenames TEXT
  );`);
  const enabled=routing.online;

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

  // Keep the request receipt after cancellation. A retransmit must never
  // create another job or spend a second unit, even after a web restart.
  function createOnce(user,requestId,input,create){
    if(requestId!==undefined&&(typeof requestId!=='string'||!/^[a-zA-Z0-9_-]{1,64}$/.test(requestId)))reject(400,'invalid');
    const digest=requestId&&createHash('sha256').update(JSON.stringify(input)).digest('hex');
    return transaction(()=>{
      if(requestId){
        const prior=db.prepare('SELECT digest,job FROM agent_requests WHERE owner=? AND request=?').get(user,requestId);
        if(prior){
          if(prior.digest!==digest)reject(409,'request_conflict');
          return {id:prior.job};
        }
      }
      const id=create();
      if(requestId)db.prepare('INSERT INTO agent_requests VALUES(?,?,?,?)').run(user,requestId,digest,id);
      return {id};
    });
  }

  function draft(user,title,sourceEntry=null,selection={}){
    if(typeof title!=='string'||!title.trim()||title.length>2000)reject(400,'invalid');
    const {includeSource=false,includeAttachment=false,format:requested='auto',
      file=null,previous=null,run=false,requestId}=selection;
    if(!['auto','txt','csv','site'].includes(requested)||typeof includeSource!=='boolean'||typeof includeAttachment!=='boolean'||
      typeof run!=='boolean'||(run&&!requestId)||((includeSource||includeAttachment)&&sourceEntry===null)||
      (file&&includeAttachment)||(previous!==null&&sourceEntry!==null))reject(400,'invalid');
    const extended=process.env.AGENT_EXTENDED_PROTOCOL==='1';
    let format=resolveAgentFormat(title,requested,extended);
    return createOnce(user,requestId,['agent',title,sourceEntry,includeSource,includeAttachment,requested,file,previous,run],()=>{
      if((previous!==null||file||includeSource||includeAttachment||format!=='txt')&&!extended)reject(503,'offline');
      let context;
      if(sourceEntry!==null){
        if(typeof sourceEntry!=='string'||sourceEntry.length>64)reject(400,'invalid');
        const source=db.prepare(`SELECT e.work,w.title,w.result FROM conversation_entries e
          JOIN conversations c ON c.id=e.thread JOIN work w ON w.id=e.work
          WHERE w.user=? AND c.user=? AND c.archived=0 AND w.id=? AND w.mode IN('chat','reply')`)
          .get(user,user,sourceEntry);
        if(!source)reject(404,'not_found');
        if(includeSource||includeAttachment){
          context={};
          if(includeSource){
            context.message=source.title;
            if(source.result){
              if(Buffer.byteLength(source.result)>64000)reject(400,'invalid');
              context.reply=source.result;
            }
          }
          if(includeAttachment){
            const file=db.prepare('SELECT name,content FROM chat_files WHERE work=?').get(sourceEntry);
            if(!file)reject(404,'not_found');
            context.attachment={name:file.name,content:file.content};
          }
        }
      }
      if(previous!==null){
        const parent=owned(user,previous);
        const complete=db.prepare(`SELECT o.format FROM agent_jobs j LEFT JOIN agent_references r ON r.job=j.id
          LEFT JOIN agent_options o ON o.job=j.id
          WHERE j.id=? AND j.owner=? AND j.state='complete' AND r.summary IS NULL`).get(previous,user);
        if(!complete)reject(404,'not_found');
        if(Buffer.byteLength(parent.result)>64000)reject(413,'too_large');
        format=resolveAgentFormat(title,requested,extended,complete.format);
        context={message:parent.title,reply:parent.result};
      }
      if(file)context={...context,attachment:file};
      const id=randomUUID();
      db.prepare("INSERT INTO work VALUES(?,?,'agent',?,'',?)").run(id,user,title.trim(),Date.now());
      if(sourceEntry!==null)db.prepare('INSERT INTO agent_sources VALUES(?,?)').run(id,sourceEntry);
      if(previous!==null)db.prepare('INSERT INTO agent_references(job,previous) VALUES(?,?)').run(id,previous);
      if(context||format!=='txt')db.prepare('INSERT INTO agent_options(job,context,format) VALUES(?,?,?)').run(id,context?JSON.stringify(context):null,format);
      if(run)admit(user,id,'queued');
      return id;
    });
  }

  function reconcile(user,{title,requestId,left,right,key,amount}){
    if(!requestId||!left||!right||![left,right].every(f=>/\.csv$/i.test(f.name)))reject(400,'invalid_file');
    return createOnce(user,requestId,['reconcile',title,left,right,key,amount],()=>{
      const {result,summary}=reconcileCsv(left.content,right.content,{key,amount});
      const id=randomUUID();
      db.prepare("INSERT INTO work VALUES(?,?,'agent',?,?,?)").run(id,user,title,result,Date.now());
      db.prepare("INSERT INTO agent_options(job,format) VALUES(?,'csv')").run(id);
      // Local comparisons never enter the broker queue. Retain only the
      // derived result, its provenance and a digest for duplicate detection.
      db.prepare('INSERT INTO agent_references(job,summary,filenames) VALUES(?,?,?)')
        .run(id,JSON.stringify(summary),JSON.stringify([left.name,right.name]));
      admit(user,id,'complete');
      return id;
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
    const options=db.prepare('SELECT context,format FROM agent_options WHERE job=?').get(id);
    const snapshot=options?.context?JSON.parse(options.context):null;
    const reference=db.prepare('SELECT * FROM agent_references WHERE job=?').get(id);
    const summary=reference?.summary?JSON.parse(reference.summary):null;
    const context=snapshot?{message:Boolean(snapshot.message),attachment:snapshot.attachment?.name||null,
        ...(reference?.previous?{previous:reference.previous}:{})}
      :summary?{message:false,attachment:JSON.parse(reference.filenames).join(' · ')}:null;
    const format=options?.format||'txt';
    const csv=job?.state==='complete'&&format==='csv'?csvReceipt(work.result,snapshot?.attachment?.name?.toLowerCase().endsWith('.csv')?snapshot.attachment.content:undefined):null;
    const rows=csv?readCsv(work.result):null;
    const preview=rows?.slice(0,26).map(row=>row.slice(0,20))??null;
    const office=job?.state==='complete'&&(format==='txt'||Boolean(rows&&rows[0].length<=16384&&
      rows.length*rows[0].length<=64000&&rows.every(row=>row.every(cell=>cell.length<=32767))));
    return {...work,state:job?.state??'draft',events:summary?events:[{state:'draft',created:work.created},...events],
      source,context,format,csv,summary,preview,office};
  }

  function artifact(user,id){
    const job=detail(user,id);
    if(job.state!=='complete')reject(404,'not_found');
    return {format:job.format,result:job.result};
  }

  function admit(user,id,state){
    if(state==='queued'){
      routing.remember(user);
      if(!routing.route(user))reject(503,'offline');
    }
    const e=product.entitlement(user);
    if(e.agentUsed>=e.agent)reject(429,'monthly_cap');
    const now=Date.now();
    db.prepare('INSERT INTO agent_jobs VALUES(?,?,?,?,?)').run(id,user,state,now,now);
    db.prepare('INSERT INTO usage_agent VALUES(?,?,?,?)').run(user,randomUUID(),id,new Date(now).toISOString().slice(0,7));
  }

  function enqueue(user,id){
    return transaction(()=>{
      owned(user,id);
      const prior=db.prepare('SELECT state FROM agent_jobs WHERE id=? AND owner=?').get(id,user);
      if(prior){
        if(prior.state==='cancelled')reject(409,'task_cancelled');
        return {id};
      }
      admit(user,id,'queued');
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

  // Admission sets updated=created. A capacity deferral advances updated, moving
  // the job behind other ready tasks without changing its ID or quota receipt.
  // Both the delay and the attempt budget survive a supervised worker restart.
  const maxWait=16*60*1000, maxAttempts=40;
  const claim=db.prepare(`UPDATE agent_jobs SET state='running',updated=$now WHERE id=(
    SELECT id FROM agent_jobs WHERE state='queued'
      AND (updated=created OR updated<=$now-CASE WHEN updated-created<30000 THEN 5000 ELSE 30000 END)
    ORDER BY updated,created,id LIMIT 1
  ) RETURNING id,owner,created,updated`);
  const admissions=db.prepare("SELECT COUNT(*) n FROM agent_events WHERE job=? AND state='queued'");
  async function processNext(){
    const job=claim.get({now:Date.now()});
    if(!job)return;
    function notStarted(defer=false){
      return transaction(()=>{
        const now=Date.now();
        // A replacement worker may already have marked this claim uncertain.
        // Never resurrect that job or release its reservation from a late reply.
        const changed=db.prepare("UPDATE agent_jobs SET state=?,updated=? WHERE id=? AND owner=? AND state='running' AND updated=?")
          .run(defer?'queued':'cancelled',defer?Math.max(now,job.created+1):now,job.id,job.owner,job.updated);
        if(!defer&&changed.changes)db.prepare('DELETE FROM usage_agent WHERE user=? AND work=?').run(job.owner,job.id);
      });
    }
    try{
      routing.remember(job.owner);
      const destination=routing.route(job.owner);
      if(!destination)return notStarted();
      const {url,key,isolated}=destination;
      const canDefer=routing.all===true&&isolated===true;
      const attempt=admissions.get(job.id).n;
      if(attempt>1&&(!canDefer||Date.now()-job.created>=maxWait||attempt>maxAttempts))return notStarted();
      const {title}=owned(job.owner,job.id);
      const options=db.prepare('SELECT context,format FROM agent_options WHERE job=?').get(job.id);
      const context=options?.context?JSON.parse(options.context):undefined;
      const response=await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(isolated?180000:120000),
        headers:{Authorization:'Bearer '+key,'Content-Type':'application/json','Idempotency-Key':job.id},
        body:JSON.stringify({version:options?2:1,taskId:job.id,workspaceId:job.owner,prompt:title,context,format:options?.format})});
      if((response.status===409||isolated&&response.status===503)&&response.headers.get('x-lord-dispatch')==='not-started'){
        response.body?.cancel().catch(()=>{});
        return notStarted(canDefer&&response.status===409&&response.headers.get('x-lord-reason')==='capacity'&&
          Date.now()-job.created<maxWait&&attempt<maxAttempts);
      }
      if(!response.ok)throw Error('Broker error');
      const out=await response.json();
      if(out.taskId!==job.id||out.workspaceId!==job.owner||typeof out.result!=='string'||!out.result.trim()||out.result.length>64000)throw Error('Unexpected broker response');
      const result=options?.format==='csv'?safeCsv(out.result):out.result;
      if(options?.format==='site')renderSitePage(result);
      transaction(()=>{
        db.prepare('UPDATE work SET result=? WHERE id=? AND user=?').run(result,job.id,job.owner);
        db.prepare("UPDATE agent_jobs SET state='complete',updated=? WHERE id=?").run(Date.now(),job.id);
      });
    }catch{
      db.prepare("UPDATE agent_jobs SET state='uncertain',updated=? WHERE id=?").run(Date.now(),job.id);
    }
  }
  // This pilot has one worker process. Recover an interrupted dispatch even if the
  // broker credentials are temporarily unavailable after the restart.
  if(mode!=='web')db.prepare("UPDATE agent_jobs SET state='uncertain',updated=? WHERE state='running'").run(Date.now());
  let active, timer;
  if(enabled&&mode!=='web'){
    timer=setInterval(()=>{
      if(active)return;
      active=processNext().catch(()=>console.error('Agent queue unavailable')).finally(()=>{active=null;});
    },1000);
    if(mode==='inline')timer.unref();
  }
  return {enabled,enqueue,cancel,list,detail,draft,reconcile,artifact,async stop(){clearInterval(timer);await active;}};
}
