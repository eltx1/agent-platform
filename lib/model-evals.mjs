// Standalone job streamed into OmniRoute. No user data, arbitrary tools or eval().
import {DatabaseSync} from 'node:sqlite';
import {createHash,createHmac,randomUUID} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {isDeepStrictEqual as equal} from 'node:util';

const day=86400000, version=1;
export const parents={simple:'chat',summary:'chat',review:'chat',coding:'agent',browser:'agent',
  json:'agent',reasoning:'agent',document:'agent',light:'agent'};
const alias=k=>'lord-ir-'+k;
const key=m=>createHash('sha256').update(JSON.stringify([version,m.model,m.connectionId??null,m.provider??null,m.providerId??null,m.allowedConnectionIds??null])).digest('hex');
const ref=name=>[{kind:'combo-ref',comboName:name,id:randomUUID(),weight:0}];
const json=s=>JSON.parse(s);
const tasks=Object.keys(parents);

// Accept only a tiny SELECT grammar over a disposable, synthetic table.
// No functions other than SUM/COALESCE, joins, subqueries, comments or extra statements.
function sqlScore(s,n){
  if(s.length>210||!/^select\s+coalesce\s*\(\s*sum\s*\(\s*amount\s*\)\s*,\s*0\s*\)\s+from\s+sales\s+where\s+/i.test(s)
    ||!/^(?:day|paid|amount|and|or|not|\d+|[()=<>\s])+$/i.test(s.split(/\bwhere\b/i)[1]??''))return 0;
  const db=new DatabaseSync(':memory:');
  try{
    db.exec('CREATE TABLE sales(day INTEGER, paid INTEGER, amount INTEGER)');
    const q=db.prepare(s);
    let correct=0,total=0;
    for(const row of [[n,1,19],[n-1,1,5],[n+2,0,88],[n+1,1,-2],[n+4,1,7],[n,0,4]]){
      db.prepare('INSERT INTO sales VALUES(?,?,?)').run(...row);
      if(Object.values(q.get())[0]===(total+=row[0]>=n&&row[1]===1?row[2]:0))correct++;
    }
    return correct/6;
  }finally{db.close()}
}
export function exam(kind,n){
  const digits=(prompt,value)=>[prompt+' Return only the digits.',s=>Number(s===String(value))];
  const structured=(prompt,obj)=>[prompt+' Only raw JSON, no extra keys.',s=>Number(equal(json(s),obj))];
  switch(kind){
    case 'simple':return ['Reply with exactly: OK-'+n,s=>Number(s==='OK-'+n)];
    case 'reasoning':return digits('From '+n+' red and 5 blue distinct balls, how many unordered triples include both colors?',n*(n-1)*5/2+10*n);
    case 'coding':return ['Write one SQLite query starting SELECT COALESCE(SUM(amount),0) FROM sales WHERE to total paid sales (paid=1) on or after day '+n+'. Use only day, paid, integers and boolean comparisons in WHERE. No markdown or semicolon.',s=>sqlScore(s,n)];
    case 'document':return digits('Find the last APPROVED balance for A. A approved 22. B approved 375. '+
      Array.from({length:100},(_,i)=>'B pending '+(n+i)+'. '+(i===46?'A approved '+(731+n)+'. ':'')).join('')+'A pending 6. B approved 123.',731+n);
    case 'json':return structured('Return ids as a sorted unique integer array for '+n+',2,'+n+',1 and ok as a boolean true.',{ids:[1,2,n],ok:true});
    case 'review':return structured('Audit the proposed sum '+n+' + 17 = '+(n+16)+'. Return valid (boolean) and corrected (integer).',{valid:false,corrected:n+17});
    case 'summary':return ['Summarize in at most 10 English words. Include the final weekday and exact amount with currency code. Monday USD 89 was cancelled. Delivery moved to Friday for EUR '+n+'.',
      s=>Number(s.split(/\s+/).length<=10&&/\bFriday\b/i.test(s)&&/\bEUR\b/i.test(s)&&s.split(/\D+/).includes(String(n))&&!/Monday|USD|89/i.test(s))];
    case 'browser':case 'light':{
      const name=kind==='browser'?'open_page':'lookup',field=kind==='browser'?'url':'id';
      const value=kind==='browser'?'https://example.org/item/'+n:'A-'+n;
      return ['Call '+name+' once with '+field+' equal to '+value,(_,m)=>{
        const f=m.tool_calls?.[0]?.function;
        return Number(m.tool_calls?.length===1&&f?.name===name&&equal(json(f.arguments),{[field]:value}));
      },[{type:'function',function:{name,description:'Read a test item',parameters:{type:'object',properties:{[field]:{type:'string'}},required:[field]}}}]];
    }
    default:throw Error('unknown task');
  }
}
export async function measure(m,kind,n,request=fetch,identity=false){
  const [prompt,grade,tools]=exam(kind,n),start=Date.now();
  const pin=m.connectionId||m.allowedConnectionIds?.[0];
  if(m.allowedConnectionIds?.length&&!m.allowedConnectionIds.includes(pin))throw Error('unverified');
  const r=await request('http://127.0.0.1:20128/v1/chat/completions',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(175000),
    headers:{Authorization:'Bearer '+process.env.CHAT_GATEWAY_KEY,'Content-Type':'application/json',
      'X-OmniRoute-No-Cache':'true','X-OmniRoute-No-Memory':'true','X-OmniRoute-No-Log':'true',
      ...(pin?{'X-OmniRoute-Connection':pin}:{})},
    body:JSON.stringify({model:m.model,...(identity?{safety_identifier:'lord-evaluation-service-v1'}:{}),messages:[{role:'user',content:prompt}],stream:false,max_tokens:512,tools})
  });
  if(!r.ok){
    // Only classify known error contracts. Never persist raw provider payloads.
    const text=await r.text().catch(()=>'');
    if(r.status===400&&/safety_identifier/i.test(text))throw Error('identity');
    if(r.status===404&&/not found for account/i.test(text))throw Error('not-provisioned');
    throw Error('http-'+r.status);
  }
  const data=await r.json(),msg=data.choices?.[0]?.message;
  const h=k=>r.headers.get('X-OmniRoute-'+k);
  const actual=h('Model')||data.model;
  if(!msg||!actual||![m.model,m.model.slice(m.model.indexOf('/')+1)].includes(actual)
    ||Number(h('Fallback-Attempts'))>0||/^(true|1)$/i.test(h('Emergency-Fallback'))||/^(true|1)$/i.test(h('Cache-Hit')))throw Error('unverified');
  let score=0;
  try{score=grade(msg.content?.trim()??'',msg)}catch{/* Invalid output counts as a failed test. */}
  return {score,ms:Date.now()-start};
}

function transaction(db,fn){
  db.exec('BEGIN IMMEDIATE');
  try{const result=fn();db.exec('COMMIT');return result}
  catch(e){db.exec('ROLLBACK');throw e}
}
export function init(db){
  transaction(db,()=>{
    db.exec(`CREATE TABLE IF NOT EXISTS lord_eval(
      target TEXT,kind TEXT,history TEXT NOT NULL DEFAULT '[]',due INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'new',PRIMARY KEY(target,kind));
      CREATE TABLE IF NOT EXISTS lord_budget(at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS lord_eval_updates(revision INTEGER PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS lord_eval_identity(target TEXT PRIMARY KEY);`);
    if(db.prepare('INSERT OR IGNORE INTO lord_eval_updates VALUES(2)').run().changes){
      db.exec("UPDATE lord_eval SET due=0 WHERE status LIKE 'retry-%' AND history='[]'");
    }
    // Invalidate projected lists in the very transaction that edits a source.
    // The v2 triggers already maintain Chat minus Agent for the reviewer.
    const reset=tasks.filter(k=>k!=='review').map(k=>
      `UPDATE combos SET data=json_set(data,'$.models',json('${JSON.stringify(ref(parents[k]))}'),
      '$.autoConfig.preserveRungOrder',json('false')),updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
      WHERE name='${alias(k)}';`).join('\n');
    for(const [event,test] of [['INSERT','NEW'],['DELETE','OLD'],['UPDATE','OLD']]){
      db.exec(`CREATE TRIGGER IF NOT EXISTS lord_eval_${event} AFTER ${event} ON combos
        WHEN ${test}.name IN ('chat','agent') ${event==='UPDATE'?"OR NEW.name IN ('chat','agent')":''}
        BEGIN ${reset}
        UPDATE combos SET data=json_set(data,'$.autoConfig.preserveRungOrder',json('false')) WHERE name='lord-ir-review';
        END`);
    }
  });
}
function catalog(db){
  const get=name=>json(db.prepare('SELECT data FROM combos WHERE name=?').get(name)?.data??'{}');
  const lists={};
  for(const name of ['chat','agent']){
    const c=get(name);
    if(c.strategy!=='auto'||!Array.isArray(c.models)||!c.models.every(m=>m.kind==='model'&&typeof m.model==='string'&&m.model&&!/[\r\n]/.test(m.model)))throw Error('unsupported catalog');
    lists[name]=c.models;
  }
  const exclusive=lists.chat.filter(m=>!lists.agent.some(a=>a.model.toLowerCase()===m.model.toLowerCase()));
  return {get,lists,exclusive,all:new Map([...lists.chat,...lists.agent].map(m=>[key(m),m]))};
}
export function feedbackMap(feedback){
  const scores=new Map();
  for(const row of Array.isArray(feedback)?feedback.slice(0,256):[]){
    if(!Array.isArray(row))continue;
    const [target,kind,n]=row;
    if(/^[a-f0-9]{64}$/.test(target)&&tasks.includes(kind)&&Number.isInteger(n)&&n>=0&&n<=25)
      scores.set(target+kind,n);
  }
  return scores;
}
let liveScores=new Map();
export function ranking(models,stats,kind,now,penalties=liveScores){
  const rows=models.map(m=>{
    const h=(stats.get(key(m)+kind)??[]).filter(t=>t.at>now-15*day);
    if(!h.length)return {m,quality:null,speed:0};
    const avg=f=>h.reduce((a,x)=>a+f(x),0)/h.length;
    return {m,quality:avg(t=>t.score),speed:avg(t=>t.ms)};
  });
  // Auto remains unrestricted on cold start or an all-failed suite.
  if(!rows.some(t=>t.quality>0)||rows.filter(t=>t.quality!==null).length<2)return null;
  const penalty=m=>penalties.get(createHash('sha256').update(m.model.toLowerCase()).digest('hex')+kind)??0;
  const points=t=>t.quality===null?-1:Math.max(0,t.quality*100+(kind==='simple'?20/(1+t.speed/3000):0)-penalty(t.m));
  rows.sort((a,b)=>points(b)-points(a));
  const leaders=rows.filter(t=>points(t)>=points(rows[0])-3&&t.quality>0);
  if(leaders.length===rows.length)return null;
  // A single winner retains the entire native failover chain. For multiple
  // near-equal winners Auto balances across the qualified set.
  return leaders.length===1?{models:rows.map(t=>t.m),ordered:true}:{models:leaders.map(t=>t.m),ordered:false};
}
function project(db,c,now){
  const stats=new Map(db.prepare('SELECT * FROM lord_eval').all().map(r=>[r.target+r.kind,json(r.history)]));
  for(const k of tasks){
    const current=c.get(alias(k)),base=parents[k];
    if(current.strategy!=='auto'||!current.autoConfig)throw Error('managed profile unavailable');
    const exclusive=k==='review'&&c.exclusive.length;
    const pool=exclusive?c.exclusive:c.lists[base];
    const result=ranking(pool,stats,k,now);
    const models=result?.models??(exclusive?pool:current.models.length===1&&current.models[0].comboName===base?current.models:ref(base));
    const ordered=result?.ordered??false;
    if(JSON.stringify(current.models)===JSON.stringify(models)&&Boolean(current.autoConfig.preserveRungOrder)===ordered)continue;
    current.models=models;
    current.autoConfig.preserveRungOrder=ordered;
    current.updatedAt=new Date(now).toISOString();
    db.prepare('UPDATE combos SET data=?,updated_at=? WHERE name=?').run(JSON.stringify(current),current.updatedAt,alias(k));
  }
}
export function reserve(db,now=Date.now()){
  return transaction(db,()=>{
    const c=catalog(db);
    const add=db.prepare('INSERT OR IGNORE INTO lord_eval(target,kind) VALUES(?,?)');
    for(const id of c.all.keys())for(const kind of tasks)add.run(id,kind);
    for(const {target} of db.prepare('SELECT DISTINCT target FROM lord_eval').all()){
      if(!c.all.has(target)){
        db.prepare('DELETE FROM lord_eval WHERE target=?').run(target);
        db.prepare('DELETE FROM lord_eval_identity WHERE target=?').run(target);
      }
    }
    project(db,c,now);
    db.prepare('DELETE FROM lord_budget WHERE at<=?').run(now-day);
    if(db.prepare('SELECT count(*) n FROM lord_budget').get().n>=450)return;
    const row=db.prepare('SELECT * FROM lord_eval WHERE due<=? ORDER BY due,rowid LIMIT 1').get(now);
    if(!row)return;
    db.prepare('INSERT INTO lord_budget VALUES(?)').run(now);
    db.prepare("UPDATE lord_eval SET due=?,status='running' WHERE target=? AND kind=?").run(now+200000,row.target,row.kind);
    return {...row,m:c.all.get(row.target),
      identity:Boolean(db.prepare('SELECT 1 FROM lord_eval_identity WHERE target=?').get(row.target)),lease:now+200000};
  });
}
export function finish(db,job,result,status,now=Date.now()){
  return transaction(db,()=>{
    const c=catalog(db);
    if(!c.all.has(job.target))return false;
    const h=json(job.history);
    if(result)h.push({...result,at:now});
    const needsId=status==='identity'&&!job.identity;
    const delay=result?(h.length===1?day:7*day):needsId?0:job.status.startsWith('retry')?day:3600000;
    const changed=db.prepare('UPDATE lord_eval SET history=?,due=?,status=? WHERE target=? AND kind=? AND due=?')
      .run(JSON.stringify(h.slice(-3)),now+delay,result?'graded':'retry-'+status,job.target,job.kind,job.lease).changes;
    if(changed&&needsId)db.prepare('INSERT OR IGNORE INTO lord_eval_identity VALUES(?)').run(job.target);
    if(changed)project(db,c,now);
    return Boolean(changed);
  });
}
// One migration for this installation only. No command, account IDs, model IDs
// or catalog changes are accepted from HTTP. Preserve other credentials and pins.
const retired=p=>/^(?:agy|antigravity|google-antigravity)$/i.test(p);
const excluded=m=>[m?.model?.split('/')[0],m?.providerId,m?.provider].some(retired);
const accounts=db=>db.prepare('SELECT id,provider FROM provider_connections').all().filter(c=>retired(c.provider));
export function retire(db){
  return transaction(db,()=>{
    db.exec('CREATE TABLE IF NOT EXISTS lord_retirement(id INTEGER PRIMARY KEY,chat INTEGER,agent INTEGER,connections INTEGER)');
    if(db.prepare('SELECT 1 FROM lord_retirement WHERE id=1').get())return;
    const existing=catalog(db),ids=accounts(db),removed=[];
    for(const name of ['chat','agent']){
      const c=existing.get(name),keep=c.models.filter(m=>!excluded(m));
      if(!keep.length||c.name!==name)throw Error('empty or invalid source');
      removed.push(c.models.length-keep.length);
      if(keep.length===c.models.length)continue;
      c.models=keep;
      c.updatedAt=new Date().toISOString();
      db.prepare('UPDATE combos SET data=?,updated_at=? WHERE name=?').run(JSON.stringify(c),c.updatedAt,name);
    }
    const next=catalog(db);
    project(db,next,Date.now());
    for(const name of ['chat','agent',...tasks.map(alias)]){
      if(next.get(name).models.some(m=>excluded(m)||ids.some(({id})=>m.connectionId===id||m.allowedConnectionIds?.includes(id))))
        throw Error('stale projection');
    }
    for(const {id,provider} of ids){
      db.prepare("DELETE FROM proxy_assignments WHERE scope='account' AND scope_id=?").run(id);
      db.prepare('DELETE FROM quota_snapshots WHERE connection_id=?').run(id);
      db.prepare("DELETE FROM key_value WHERE (namespace='providerLimitsCache' AND key=?) OR (namespace IN ('discoveryState','syncedAvailableModels') AND key=?)").run(id,provider+':'+id);
      db.prepare("DELETE FROM key_value WHERE namespace='lkgp' AND CASE WHEN json_valid(value) THEN json_extract(value,'$.connectionId')=? ELSE 0 END").run(id);
      if(db.prepare('DELETE FROM provider_connections WHERE id=? AND provider=?').run(id,provider).changes!==1)throw Error('account changed');
    }
    db.prepare('INSERT INTO lord_retirement VALUES(1,?,?,?)').run(...removed,ids.length);
  });
}
// A small, admin-only snapshot of the eligible catalog. No connection fields,
// prompts, response text, backend errors, credentials or account identifiers.
export function benchmarkReport(db,now=Date.now()){
  const c=catalog(db);
  const read=db.prepare('SELECT kind,history,status FROM lord_eval WHERE target=?');
  return [...c.all].slice(0,96).map(([target,m])=>{
    const grades={},retries={};
    for(const r of read.all(target)){
      if(!tasks.includes(r.kind))continue;
      const h=json(r.history).filter(x=>x.at>now-15*day);
      const score=h.length?Math.round(100*h.reduce((a,v)=>a+v.score,0)/h.length):null;
      if(/^retry-(?:http-\d{3}|timeout|transport|identity|not-provisioned|unverified)$/.test(r.status))
        retries[r.kind]=r.status.slice(6);
      grades[r.kind]=[score,h.length,r.status.startsWith('retry-')?1:0];
    }
    return {model:m.model,...(Object.keys(retries).length?{retries}:{}),chat:c.lists.chat.some(x=>key(x)===target),agent:c.lists.agent.some(x=>key(x)===target),grades};
  }).filter(row=>/^[a-z0-9][a-z0-9._:+/-]{0,222}$/i.test(row.model));
}

// Streaming paths can omit the final routing headers. Export only narrowly
// scoped, signed measurement facts. The tables stay read-only and the
// envelope contains neither conversation data nor connection identifiers.
export function routerReceipts(db,now=Date.now()){
  const c=catalog(db);
  const roster=[...new Set([...c.all.values()].map(m=>m.model))];
  const routes=['chat','agent',...tasks.map(alias)];
  const since=new Date(now-30*60000).toISOString();
  const records=[],facts={logged:0,identified:0,history:0,usage:0};
  const resolve=r=>{
    const s=r.model?.toLowerCase();
    if(!s)return;
    const exact=roster.filter(x=>x.toLowerCase()===s||x.toLowerCase()===(r.provider+'/'+s).toLowerCase());
    if(exact.length===1)return exact[0];
    const tails=roster.filter(x=>x.slice(x.indexOf('/')+1).toLowerCase()===s);
    if(tails.length===1)return tails[0];
  };
  let cost;
  try{cost=db.prepare('SELECT amount_usd FROM request_cost_ledger WHERE request_id=? AND timestamp>=? AND success=1 LIMIT 2')}catch{}
  try{
    const source=db.prepare(`SELECT model,provider,combo_name route,timestamp,tokens_in,tokens_out,duration,
      ttft_ms,generation_ms,correlation_id,combo_execution_key,status FROM call_logs
      WHERE timestamp>=? AND combo_name IS NOT NULL ORDER BY timestamp DESC LIMIT 512`);
    const rows=source.all(since);
    facts.logged=rows.filter(x=>routes.includes(x.route)).length;
    for(const r of rows){
      if(!routes.includes(r.route)||r.status!==200||r.tokens_in<=0||r.tokens_out<=0)continue;
      const model=resolve(r);
      if(!model)continue;
      facts.identified++;
      const at=Date.parse(r.timestamp);
      if(!Number.isFinite(at))continue;
      const priced=r.correlation_id?cost?.all(r.correlation_id,since):null;
      const usd=priced?.length===1&&priced[0].amount_usd>0?Math.round(priced[0].amount_usd*1e9):null;
      const hops=r.combo_execution_key?rows.filter(o=>o.combo_execution_key===r.combo_execution_key&&
        o.route===r.route&&o.timestamp<=r.timestamp&&o.status>=400).length:0;
      records.push([r.route,model,at,r.tokens_in,r.tokens_out,r.ttft_ms,r.generation_ms,usd,hops,r.duration]);
      if(records.length>=100)break;
    }
  }catch{}
  // Pin evidence is stronger than aggregate statistics.  Only match the
  // opaque session key already minted by Lord's relay, scoped to one route.
  const pins=[];
  try{
    const source=db.prepare(`SELECT session_id,combo_name,model_str model,provider,unixepoch(used_at)*1000 at
      FROM session_model_history WHERE used_at>=datetime(?,'unixepoch') ORDER BY used_at DESC LIMIT 128`);
    for(const r of source.all(Math.floor((now-1800000)/1000))){
      const id=r.session_id.match(/(?:^|:)ext:([a-f0-9]{64})$/)?.[1];
      if(!id||!routes.includes(r.combo_name))continue;
      const model=resolve(r);
      if(model)pins.push([createHash('sha256').update(id).digest('hex'),r.combo_name,model,r.at]);
      if(pins.length>=48)break;
    }
    facts.history=pins.length;
  }catch{}
  // Some providers persist accounting counters even when they omit
  // combo logs. No lookup by prompt or account. A second, tighter match
  // against the relay duration and settlement time is required downstream.
  try{
    const rows=db.prepare(`SELECT provider,model,timestamp,tokens_input,tokens_output,ttft_ms,latency_ms
      FROM usage_history WHERE success=1 AND timestamp>=? ORDER BY timestamp DESC LIMIT 192`).all(since);
    for(const r of rows){
      if(records.length>=150)break;
      const model=resolve(r),at=Date.parse(r.timestamp);
      if(!model||!Number.isFinite(at)||!(r.latency_ms>0&&r.tokens_input>0&&r.tokens_output>0))continue;
      facts.usage++;
      records.push([null,model,at,r.tokens_input,r.tokens_output,r.ttft_ms,null,null,null,r.latency_ms]);
    }
  }catch{}
  const evidence={records,pins,facts};
  while(JSON.stringify(evidence).length>24500&&records.length)records.pop();
  return evidence;
}

export function audit(db){
  const c=catalog(db);
  const remaining=['chat','agent',...tasks.map(alias)].reduce((n,name)=>n+c.get(name).models.filter(excluded).length,0);
  const counts=db.prepare('SELECT chat,agent,connections FROM lord_retirement WHERE id=1').get();
  return {chat:c.lists.chat.length,agent:c.lists.agent.length,remaining,connected:accounts(db).length,
    removedChat:counts?.chat??0,removedAgent:counts?.agent??0,removedAccounts:counts?.connections??0};
}
const sign=(secret,side,payload)=>createHmac('sha256',secret).update('lord-eval-v1/'+side+'/'+JSON.stringify(payload)).digest('hex');
export async function exchange(secret,report,send=fetch){
  const origin='https://lordai.net',request={nonce:randomUUID(),at:Date.now(),report};
  const response=await send(origin+'/api/ops/evaluation',{method:'POST',redirect:'error',signal:AbortSignal.timeout(8500),
    headers:{'Content-Type':'application/json',Origin:origin},
    body:JSON.stringify({request,mac:sign(secret,'request',request)})});
  if(!response.ok)throw Error('telemetry unavailable');
  const {reply,mac}=await response.json();
  if(reply?.nonce!==request.nonce||mac!==sign(secret,'reply',reply))throw Error('wrong installation');
  return reply;
}

async function main(){
  if(!process.env.CHAT_GATEWAY_KEY||process.env.DATA_DIR!=='/app/data')throw Error('environment');
  const db=new DatabaseSync('/app/data/storage.sqlite',{timeout:5000});
  init(db);
  const secret=process.env.CHAT_GATEWAY_KEY;
  try{
    if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='lord_retirement'").get()){
      await exchange(secret,null); // verify the private deployment before migration
      retire(db);
    }
    liveScores=feedbackMap((await exchange(secret,{...audit(db),benchmarks:benchmarkReport(db),evidence:routerReceipts(db)})).feedback);
  }catch{console.warn('Audit unavailable')}
  const start=Date.now();
  async function worker(){
    while(Date.now()-start<95000){
      const job=reserve(db);
      if(!job)return;
      if(excluded(job.m)){finish(db,job,null,"retired");continue}
      let result,status;
      try{result=await measure(job.m,job.kind,11+Math.floor(Date.now()/day)%65,fetch,job.identity)}
      catch(e){status=/^(http-\d+|unverified|identity|not-provisioned)$/.test(e.message)?e.message:e.name==='TimeoutError'?'timeout':'transport'}
      if(finish(db,job,result,status))console.log(job.target.slice(0,8),job.kind,result?.score??status,result?.ms??'');
      await sleep(12500);
    }
  }
  await Promise.all([worker(),worker(),worker()]);
  db.close();
}
if(process.argv[1]==='-')main().catch(e=>{console.error('evaluation stopped',e.code??'configuration');process.exitCode=1});
