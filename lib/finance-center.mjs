import {createHash} from 'node:crypto';
import {Worker,isMainThread,workerData,parentPort} from 'node:worker_threads';
import {DatabaseSync} from 'node:sqlite';
import {performanceSchema} from './model-performance.mjs';
import {quotaSchema,quotaEvidence,providerReport,writeProvider,guardLegacy} from './free-quota.mjs';

const fail=(status=400,code='invalid')=>{throw Object.assign(Error(code),{status,code})};
const pageSize=40;
const tables=(db,name)=>db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name);
const jobKey="CASE WHEN instr(work,'/') THEN substr(work,1,instr(work,'/')-1) ELSE work END";
const distinct={
  account:['owner','handle'],
  task:['owner,job','handle,job'],
  model:['route,model','route,model'],
  call:['work','handle,job,work,route,model,channel,created,plan,state,input,output,origin,unitIn,unitOut,unitCache']
};

function schema(db){
  quotaSchema(db);
  performanceSchema(db);
  quotaEvidence(db);
  db.exec(`CREATE TABLE IF NOT EXISTS finance_access(
      work TEXT PRIMARY KEY REFERENCES token_calls(id) ON DELETE CASCADE,
      provider TEXT,subscription TEXT,source TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS finance_models(
      work TEXT PRIMARY KEY REFERENCES ai_ledger(work) ON DELETE CASCADE,model TEXT,origin TEXT,quote INTEGER);
    CREATE INDEX IF NOT EXISTS ai_tasks_month ON ai_tasks(created);
    CREATE TRIGGER IF NOT EXISTS finance_access_snapshot AFTER INSERT ON token_calls
      BEGIN
        INSERT INTO finance_access(work,provider,subscription,source)
        SELECT NEW.id,CASE WHEN count(*)=1 THEN max(provider) END,CASE WHEN count(*)=1 THEN max(subscription) END,
          CASE WHEN count(*)>1 THEN 'overlap' WHEN count(*)=1 THEN 'subscription' ELSE 'other' END
        FROM billing_sources WHERE user=NEW.owner AND plan=NEW.plan AND until>NEW.created
          AND NOT EXISTS (SELECT 1 FROM memberships WHERE user=NEW.owner AND (until IS NULL OR until>NEW.created));
      END;
    CREATE TRIGGER IF NOT EXISTS finance_keep_model BEFORE DELETE ON model_observations
      WHEN OLD.model IS NOT NULL
      BEGIN
        INSERT OR IGNORE INTO finance_models(work,model,origin,quote)
        SELECT l.work,OLD.model,s.origin,s.quote FROM ai_ledger l LEFT JOIN model_sources s USING(work)
          WHERE l.work=OLD.work;
      END;`);
}

// The date of the immutable ledger entry determines its month. Fallback
// evidence never becomes a billed cost. An orphan token receipt belongs
// only to its admission month and is suppressed by any matching ledger row.
function events(db){
  const columns=db.prepare("SELECT lower(name) name,pk FROM pragma_table_info('relay_timings')").all();
  const relay=columns.some(c=>c.name==='nanousd')&&columns.some(c=>c.name==='work'&&c.pk===1)&&!columns.some(c=>c.pk>1);
  const quote=relay?'coalesce(t.nanoUSD,s.quote,f.quote)':'coalesce(s.quote,f.quote)';
  const gaps=tables(db,'agent_jobs')?`
    UNION ALL
    SELECT a.job,a.owner,a.plan,'agent',a.route,a.created,NULL,NULL,NULL,NULL,NULL,NULL,NULL,'unmetered',NULL,NULL,NULL,NULL,NULL
      FROM ai_tasks a JOIN agent_jobs j ON j.id=a.job AND j.owner=a.owner
      WHERE j.state IN ('complete','running','uncertain') AND a.created>=:start AND a.created<:end
        AND NOT EXISTS (SELECT 1 FROM ai_ledger WHERE owner=a.owner AND work>=a.job||'/' AND work<a.job||'0')
        AND NOT EXISTS (SELECT 1 FROM token_calls WHERE owner=a.owner AND id>=a.job||'/' AND id<a.job||'0')`:'';
  return `events AS (
    SELECT l.work,l.owner,l.plan,l.channel,l.route,l.created,l.cost,p.residual,
      coalesce(m.model,f.model) model,coalesce(s.origin,f.origin) origin,
      CASE WHEN l.cost IS NULL AND typeof(${quote})='integer' AND ${quote} BETWEEN 1 AND 10000000000000
        THEN ${quote} END quote,
      CASE WHEN c.status='actual' THEN c.charged ELSE l.input+l.output END tokens,
      p.hit cached,coalesce(c.status,'legacy') state,l.input,l.output,p.a unitIn,p.b unitOut,p.c unitCache
      FROM ai_ledger l LEFT JOIN ai_price_proof p USING(work)
      LEFT JOIN token_calls c ON c.id=l.work AND c.owner=l.owner
      LEFT JOIN model_observations m USING(work) LEFT JOIN model_sources s USING(work)
      LEFT JOIN finance_models f USING(work) ${relay?'LEFT JOIN relay_timings t USING(work)':''}
      WHERE l.created>=:start AND l.created<:end
    UNION ALL
    SELECT c.id,c.owner,c.plan,c.channel,NULL,c.created,NULL,NULL,NULL,NULL,NULL,
      CASE WHEN c.status='actual' THEN c.charged END,NULL,CASE WHEN c.status='actual' THEN 'orphan' ELSE c.status END,NULL,NULL,NULL,NULL,NULL
      FROM token_calls c WHERE c.created>=:start AND c.created<:end
        AND NOT EXISTS (SELECT 1 FROM ai_ledger l WHERE l.work=c.id AND l.owner=c.owner)
    ${gaps}
  ), detail AS (
    SELECT e.*,u.handle,${jobKey} job,a.provider,a.subscription,coalesce(a.source,'legacy') source
    FROM events e LEFT JOIN users u ON u.id=e.owner LEFT JOIN finance_access a USING(work)
  )`;
}
const sums=`count(*) calls,count(cost) priced,count(*)-count(cost) unknown,
      total(cost)+total(residual)/10000.0 cost,total(tokens) tokens,total(cached) cached,
      count(quote) quoted,total(quote)/1000.0 estimate,
      count(*) FILTER(WHERE state NOT IN ('actual','legacy')) gaps,
      count(*) FILTER(WHERE origin='counters') provisional,
      count(*) FILTER(WHERE model IS NULL) unresolved`;
function costs(db,view,args,owner,task,model){
  const [key,fields]=distinct[view];
  const filter=['1'];
  if(owner){filter.push('handle=:handle');args.handle=owner}
  if(task){filter.push('job=:job');args.job=task}
  if(model){filter.push('(model=:model OR route=:model)');args.model=model}
  return db.prepare(`WITH ${events(db)}
    SELECT ${fields},${sums},count(DISTINCT plan) plans,count(DISTINCT model) models
    FROM detail WHERE ${filter.join(' AND ')} GROUP BY ${key}
    ORDER BY ${view==='call'?'created DESC':'cost DESC,calls DESC'},${key}
    LIMIT ${pageSize+1} OFFSET :offset`).all(args);
}

// A subscription is bound at admission, even if the plan or account changes
// before settlement. The provider's external identifier stays server-side.
const label=(provider,subscription)=>createHash('sha256').update(JSON.stringify([provider,subscription])).digest('hex').slice(0,12);
function profits(db,args,owner,month,allocate){
  const invoice=db.prepare('SELECT cents FROM ai_invoice_totals WHERE month=? ORDER BY revision DESC LIMIT 1').get(month)?.cents!=null;
  const shared=db.prepare(`SELECT a.plan,total(c.cents) cents FROM ai_cash c LEFT JOIN ai_allocations a USING(receipt)
    WHERE c.created>=? AND c.created<? AND c.kind='expense' AND NOT EXISTS(SELECT 1 FROM billing_fees f WHERE f.expense=c.receipt)
    GROUP BY a.plan`).all(args.start,args.end);
  const operating=new Map(shared.map(x=>[x.plan,x.cents*10000]));
  const general=operating.get(null)??0;
  if(owner)args.handle=owner;
  const rows=db.prepare(`WITH ${events(db)},
    actual AS (
      SELECT owner,provider,subscription,plan,${sums},
        count(*) FILTER(WHERE tokens IS NULL OR state NOT IN ('actual','legacy')) missing
      FROM detail GROUP BY owner,provider,subscription,plan
    ), payments AS (
      SELECT b.user owner,r.provider,r.subscription,a.plan,
        total(CASE WHEN c.kind='income' THEN c.cents ELSE 0 END) sales,
        total(CASE WHEN c.kind='refund' THEN c.cents ELSE 0 END) refunds,
        total(f.cents) fees,count(*)-count(f.cents) unknownFees
      FROM ai_cash c JOIN billing_receipts r USING(receipt) JOIN billing_sources b USING(provider,subscription)
      LEFT JOIN billing_fees f USING(receipt) LEFT JOIN ai_allocations a USING(receipt)
      WHERE c.created>=:start AND c.created<:end GROUP BY b.user,r.provider,r.subscription,a.plan
    ), keys AS (
      SELECT owner,provider,subscription,plan FROM actual UNION SELECT owner,provider,subscription,plan FROM payments
    ), sums AS (
      SELECT k.owner,k.provider,k.subscription,k.plan,p.sales,p.refunds,p.fees,p.unknownFees,
        a.calls,a.tokens,a.cost,a.unknown,a.gaps,
        total(a.tokens) OVER () allTokens,total(a.tokens) OVER (PARTITION BY k.plan) planTokens,
        total(a.missing) OVER () missing,total(a.missing) OVER (PARTITION BY k.plan) planMissing,
        max(CASE WHEN k.subscription IS NULL THEN 1 ELSE 0 END) OVER(PARTITION BY k.owner,k.plan) ambiguous
      FROM keys k LEFT JOIN actual a ON a.owner=k.owner AND a.plan IS k.plan AND a.provider IS k.provider AND a.subscription IS k.subscription
      LEFT JOIN payments p ON p.owner=k.owner AND p.plan IS k.plan AND p.provider IS k.provider AND p.subscription IS k.subscription
    )
    SELECT u.handle,s.* FROM sums s LEFT JOIN users u ON s.owner=u.id
    ${owner?'WHERE u.handle=:handle':''}
    ORDER BY u.handle,s.plan,s.provider,s.subscription LIMIT ${pageSize+1} OFFSET :offset`).all(args);
  const items=rows.map(x=>{
    const group=operating.get(x.plan)??0;
    const tokens=x.tokens??0,fees=x.fees??0,cost=x.cost??0;
    const parts=(x.sales??0)-(x.refunds??0)-fees;
    const partial=parts*10000-cost;
    // Shared costs are scenario-only, never new ledger entries. A category
    // with no known denominator cannot be allocated or silently dropped.
    const covered=(!general||!x.missing&&x.allTokens>0)&&(!group||!x.planMissing&&x.planTokens>0);
    const overhead=!(general||group)?0:allocate&&covered?
      (general?general*tokens/x.allTokens:0)+(group?group*tokens/x.planTokens:0):null;
    const reasons=[];
    if(!x.subscription)reasons.push('unassigned');
    else if(x.ambiguous)reasons.push('overlap');
    if(x.sales==null)reasons.push('noCash');
    if(x.unknownFees)reasons.push('fees');
    if(x.unknown||x.gaps)reasons.push('cost');
    if(invoice)reasons.push('invoice');
    if(overhead===null)reasons.push('overhead');
    const net=reasons.length?null:partial-overhead;
    return {handle:x.handle,plan:x.plan,provider:x.provider,ref:x.subscription?label(x.provider,x.subscription):null,
      calls:x.calls??0,tokens,sales:x.sales??0,refunds:x.refunds??0,fees,cost,partial,overhead,net,reasons};
  });
  return {items,shared,invoice,allocate};
}

export function financeCenter(db,{admin,live=false}){
  schema(db);
  const authorize=user=>{if(!admin(user))fail(403,'forbidden')};
  function bind(ai){
    if(live)return;
    const {select,admit}=ai;
    ai.select=(...args)=>guardLegacy(db,select(...args));
    if(admit)ai.admit=(owner,id,e,local,kind)=>{
      if(!local)ai.select(e.code,'agent',owner,kind);
      return admit(owner,id,e,local,kind);
    };
  }
  function read(user,q={},now=Date.now()){
    authorize(user);
    return readSnapshot(db,q,now,live);
  }
  let busy=0;
  async function readAsync(user,q={},now=Date.now()){
    authorize(user);
    // Avoid blocking chat, holds and signed callbacks on full-month grouping.
    // Tiny quota checks and test in-memory databases use the same snapshot.
    const path=db.location();
    if(!path||q.view==='quota')return readSnapshot(db,q,now,live);
    if(busy>=2)fail(429,'too_many');
    busy++;
    let reader,timer,expired=false;
    try{
      reader=new Worker(new URL(import.meta.url),{env:{},execArgv:[],workerData:{type:'finance',path,q,now,live},
        resourceLimits:{maxOldGenerationSizeMb:32,maxYoungGenerationSizeMb:8}});
      const answer=await new Promise(resolve=>{
        timer=setTimeout(()=>{expired=true;resolve(null)},15000);
        reader.once('message',resolve);
        reader.once('error',()=>resolve(null));
        reader.once('exit',()=>resolve(null));
      });
      if(answer?.invalid)fail();
      if(!answer?.data)fail(503,'offline');
      return answer.data;
    }finally{
      clearTimeout(timer);
      // A native SQLite step may outlast a cancellation. Count the slot
      // until the worker exits without keeping the HTTP request waiting.
      if(reader){
        const done=reader.terminate().catch(()=>{}).finally(()=>busy--);
        if(!expired)await done;
      }else busy--;
    }
  }
  function write(user,d,now=Date.now()){
    authorize(user);
    if(!d||typeof d!=='object'||Array.isArray(d))fail();
    db.exec('BEGIN IMMEDIATE');
    try{
      const target=writeProvider(db,d,live,now);
      db.prepare('INSERT INTO audit(actor,action,target,created) VALUES(?,?,?,?)').run(user.id,'finance-'+d.action,target,now);
      db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error}
    return {ok:true};
  }
  return {read,readAsync,write,bind};
}

function readSnapshot(db,q,now,live){
  function report(){
    const view=q.view??'account';
    if(view==='quota')return {view,now,...providerReport(db,live,now)};
    if(view!=='profit'&&!Object.hasOwn(distinct,view))fail();
    const month=q.month||new Date(now).toISOString().slice(0,7);
    if(typeof month!=='string'||!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month))fail();
    if(q.offset!=null&&!/^\d{1,8}$/.test(q.offset))fail();
    const filter=(s,re)=>!s?'':typeof s==='string'&&re.test(s)?s:fail();
    const owner=filter(q.handle,/^@?[a-z0-9._-]{1,32}$/i).replace(/^@/,'').toLowerCase();
    const task=filter(q.task,/^[a-z0-9_.:-]{1,128}$/i);
    const model=filter(q.model,/^[a-z0-9_.:+@/-]{1,256}$/i);
    const start=Date.parse(month+'-01'),d=new Date(start);
    const args={start,end:d.setUTCMonth(d.getUTCMonth()+1),offset:Number(q.offset??0)};
    const result=view==='profit'?profits(db,args,owner,month,q.allocate==='tokens'):
      {items:costs(db,view,args,owner,task,model)};
    const more=result.items.length>pageSize;
    if(more)result.items.pop();
    return {...result,month,view,offset:args.offset,pageSize,more};
  }
  db.exec('SAVEPOINT finance_report');
  try{return report()}finally{db.exec('RELEASE finance_report')}
}

if(!isMainThread&&workerData?.type==='finance'){
  const {path,q,now,live}=workerData;
  const reader=new DatabaseSync(path,{readOnly:true,timeout:3000});
  try{
    reader.exec('PRAGMA query_only=ON; PRAGMA cache_size=-4096');
    parentPort.postMessage({data:readSnapshot(reader,q,now,live)});
  }catch(error){
    parentPort.postMessage({invalid:error.status===400});
  }finally{reader.close()}
}
