// Standalone job streamed into OmniRoute. No user data, arbitrary tools or eval().
import {DatabaseSync} from 'node:sqlite';
import {createServer} from 'node:http';
import {createHash,createHmac,randomUUID} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
import {isDeepStrictEqual as equal} from 'node:util';

const day=86400000, version=1;
export const parents={simple:'chat',summary:'chat',review:'chat',coding:'agent',browser:'agent',
  json:'agent',reasoning:'agent',document:'agent',light:'agent'};
const alias=k=>'lord-ir-'+k;
const key=m=>createHash('sha256').update(JSON.stringify([version,m.model,m.connectionId??null,m.provider??null,m.providerId??null,m.allowedConnectionIds??null,...(m[bindings]?.map(x=>x.fingerprint).sort()??[])])).digest('hex');
const ref=name=>[{kind:'combo-ref',comboName:name,id:randomUUID(),weight:0}];
const json=s=>JSON.parse(s);
const tasks=Object.keys(parents);
// The router may report the actual route transition instead of a boolean.
const fallbackUsed=value=>!!value&&!/^(?:false|0)$/i.test(value.trim());

// Accept only a tiny SELECT grammar over a disposable, synthetic table.
// No functions other than SUM/COALESCE, joins, subqueries, comments or extra statements.
function sqlScore(s,n){
  if(s.length>210||!/^select\s+coalesce\s*\(\s*sum\s*\(\s*amount\s*\)\s*,\s*0\s*\)\s+from\s+sales\s+where\s+/i.test(s)
    ||!/^(?:day|paid|amount|and|or|not|\d|[()=<>\s])+$/i.test(s.split(/\bwhere\b/i)[1]??''))return 0;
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
  const pin=probePin(m);
  if(m.allowedConnectionIds?.length&&!m.allowedConnectionIds.includes(pin))throw Error('unverified');
  const r=await request('http://127.0.0.1:20128/v1/chat/completions',{
    method:'POST',redirect:'error',signal:AbortSignal.timeout(175000),
    headers:{Authorization:'Bearer '+process.env.CHAT_GATEWAY_KEY,'Content-Type':'application/json',
      'X-OmniRoute-No-Cache':'true','X-OmniRoute-No-Memory':'true','X-OmniRoute-No-Log':'true','X-OmniRoute-Compression':'off',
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
    ||Number(h('Fallback-Attempts'))>0||fallbackUsed(h('Emergency-Fallback'))||/^(true|1)$/i.test(h('Cache-Hit')))throw Error('unverified');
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
    db.exec(`CREATE TABLE IF NOT EXISTS lord_route_order(
      revision INTEGER PRIMARY KEY, primaryStatus TEXT,secondary TEXT,step TEXT,target TEXT,created INTEGER,run TEXT)`);
    db.exec(`CREATE TABLE IF NOT EXISTS lord_lab_recheck(
      revision INTEGER PRIMARY KEY,original TEXT UNIQUE,extra TEXT UNIQUE,target TEXT,
      position INTEGER,record TEXT,opened INTEGER)`);
    db.exec(`CREATE TABLE IF NOT EXISTS lord_lab_requalification(
      revision INTEGER PRIMARY KEY, previous TEXT UNIQUE NOT NULL, target TEXT NOT NULL,
      run TEXT UNIQUE NOT NULL, reason TEXT NOT NULL, opened INTEGER NOT NULL)`);
    db.exec(`CREATE TABLE IF NOT EXISTS lord_lab_file_review(
      revision INTEGER PRIMARY KEY, previous TEXT UNIQUE NOT NULL, target TEXT NOT NULL,
      run TEXT UNIQUE NOT NULL, opened INTEGER NOT NULL)`);
    db.exec('CREATE TABLE IF NOT EXISTS lord_test_pool(target TEXT PRIMARY KEY,id TEXT UNIQUE,name TEXT UNIQUE,data TEXT)');
    db.exec('CREATE TABLE IF NOT EXISTS lord_order_review(revision INTEGER PRIMARY KEY,at INTEGER,firstResult TEXT,secondResult TEXT)');
    initLab(db);
    initBindings(db);
    tightenOrderedGrant(db,Date.now());
    db.exec('CREATE TABLE IF NOT EXISTS lord_paused_member(target TEXT PRIMARY KEY,steps TEXT NOT NULL,at INTEGER NOT NULL);'+
      'CREATE TABLE IF NOT EXISTS lord_combo_receipt(id TEXT PRIMARY KEY,result TEXT NOT NULL,at INTEGER NOT NULL)');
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
// A credential generation is local, random and revocable. Triggers rotate it
// in the very transaction changing an account, without exporting credentials,
// their hashes, connection IDs or the upstream address.
const columns=(db,name)=>new Set(db.prepare('PRAGMA table_info('+name+')').all().map(x=>x.name));
const hash=s=>createHash('sha256').update(s).digest('hex');
function initBindings(db){
  const pc=columns(db,'provider_connections');
  if(!pc.has('id')||!pc.has('provider'))return;
  if(db.prepare('INSERT OR IGNORE INTO lord_eval_updates VALUES(3)').run().changes)db.exec('DELETE FROM lord_lab_grant');
  // An implicit selection is safe only for a probe with a per-request pin.
  // Never grant admission to an unpinned combo step based on that probe.
  const pin="coalesce(json_extract(signature,'$[2]'),json_extract(signature,'$[5][0]'))";
  db.exec(`CREATE TABLE IF NOT EXISTS lord_binding(id TEXT PRIMARY KEY,epoch TEXT NOT NULL,since INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS lord_observed_rate(id TEXT PRIMARY KEY,price TEXT NOT NULL,since INTEGER NOT NULL,last INTEGER NOT NULL);
    CREATE TRIGGER IF NOT EXISTS lord_binding_removed AFTER DELETE ON provider_connections
    BEGIN DELETE FROM lord_binding WHERE id=OLD.id; DELETE FROM lord_lab_grant WHERE ${pin}=OLD.id; END;
    CREATE TRIGGER IF NOT EXISTS lord_binding_added AFTER INSERT ON provider_connections
    BEGIN DELETE FROM lord_binding WHERE id=NEW.id; DELETE FROM lord_lab_grant WHERE ${pin}=NEW.id; END;`);
  const watch=['id','provider','api_key','auth_type','project_id','email','provider_specific_data','is_active','refresh_token']
    .filter(k=>pc.has(k));
  if(pc.has('access_token')&&!pc.has('refresh_token'))watch.push('access_token');
  // OAuth access tokens may refresh hourly. Track a replacement when there
  // is no stable refresh credential for the connection.
  const extra=pc.has('access_token')&&pc.has('refresh_token')?' OR (NEW.refresh_token IS NULL AND OLD.access_token IS NOT NEW.access_token)':'';
  db.exec(`CREATE TRIGGER IF NOT EXISTS lord_binding_changed AFTER UPDATE ON provider_connections
    WHEN ${watch.map(k=>'OLD.'+k+' IS NOT NEW.'+k).join(' OR ')}${extra}
    BEGIN DELETE FROM lord_binding WHERE id IN (OLD.id,NEW.id); DELETE FROM lord_lab_grant WHERE ${pin} IN (OLD.id,NEW.id); END;`);
  if(columns(db,'provider_nodes').has('base_url')){
    const node=columns(db,'provider_nodes');
    if(db.prepare('INSERT OR IGNORE INTO lord_eval_updates VALUES(4)').run().changes)
      db.exec('DROP TRIGGER IF EXISTS lord_binding_node_UPDATE');
    const fields=['id','type','api_type','base_url','prefix'].filter(k=>node.has(k));
    for(const [op,ref] of [['INSERT','NEW'],['DELETE','OLD'],['UPDATE','OLD']]){
      const clause=op==='UPDATE'?' WHEN '+fields.map(k=>'OLD.'+k+' IS NOT NEW.'+k).join(' OR '):'';
      const providers=op==='UPDATE'?'OLD.id,NEW.id':ref+'.id';
      db.exec(`CREATE TRIGGER IF NOT EXISTS lord_binding_node_${op.split(' ')[0]} AFTER ${op} ON provider_nodes
        ${clause} BEGIN DELETE FROM lord_binding WHERE id IN (SELECT id FROM provider_connections WHERE provider IN (${providers}));
        DELETE FROM lord_lab_grant WHERE ${pin} IN (SELECT id FROM provider_connections WHERE provider IN (${providers})); END;`);
    }
  }
}
function bindingMap(db,now,observe=true){
  if(!columns(db,'lord_binding').size)return null;
  const active=columns(db,'provider_connections').has('is_active')?' WHERE is_active=1':'';
  if(observe)db.prepare(`INSERT OR IGNORE INTO lord_binding SELECT id,lower(hex(randomblob(32))),? FROM provider_connections${active}`).run(now);
  const node=columns(db,'provider_nodes').has('prefix');
  const rows=db.prepare(`SELECT p.id,p.provider,b.epoch,b.since,${node?'n.prefix':'NULL prefix'}
    FROM provider_connections p JOIN lord_binding b ON b.id=p.id
    ${node?'LEFT JOIN provider_nodes n ON n.id=p.provider':''}${active}`).all();
  for(const r of rows){
    if(r.provider==='cloudflare-ai'&&!r.prefix)r.prefix='cf';
    r.fingerprint=hash('lord-binding-v1/'+r.epoch);
  }
  return new Map(rows.map(r=>[r.id,r]));
}
const bindings=Symbol('binding');
function bindModels(models,map){
  if(map)for(const m of models){
    if(!m||typeof m.model!=='string')continue;
    const pins=m.connectionId?[m.connectionId]:m.allowedConnectionIds?.length?m.allowedConnectionIds:null;
    const provider=m.model.split('/')[0];
    const matched=pins?pins.map(id=>map.get(id)).filter(Boolean):[...map.values()]
      .filter(r=>[r.provider,r.prefix].includes(provider)||[m.providerId,m.provider].includes(r.provider));
    Object.defineProperty(m,bindings,{value:matched});
  }
  return models;
}
function priceFor(db,m,b,now){
  const model=m.model.slice(m.model.indexOf('/')+1),prefix=m.model.split('/')[0];
  if(![b.provider,b.prefix].includes(prefix))return false;
  const rows=db.prepare(`SELECT namespace,key,value FROM key_value WHERE key IN (?,?)
    AND namespace IN ('pricing','models_dev_pricing','pricing_synced')`).all(prefix,b.provider);
  for(const layer of ['pricing','models_dev_pricing','pricing_synced']){
    const entries=rows.filter(r=>r.namespace===layer).map(r=>json(r.value)?.[model]).filter(x=>x!=null);
    if(!entries.length)continue;
    const {input,output,cached}=entries[0];
    if(entries.length===1&&input===0&&output===0&&(cached===0||cached==null)&&!entries[0].cache_creation)return;
    if(entries.length!==1||![input,output,cached].every(n=>typeof n==='number'&&n>=0&&n<=1e6&&Math.round(n*10000)/10000===n))return false;
    // A zero quote on the router cannot attest a free account. Require
    // independent confirmation in the operator's registry for those rates.
    if(!input&&!output&&!cached)return false;
    const id=hash(JSON.stringify([m.model,b.fingerprint])),price=JSON.stringify([layer,input,output,cached]);
    db.prepare(`INSERT INTO lord_observed_rate VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET
      price=excluded.price,since=CASE WHEN price<>excluded.price OR excluded.last-last>600000 THEN excluded.since ELSE since END,last=excluded.last`).run(id,price,now,now);
    const since=db.prepare('SELECT since FROM lord_observed_rate WHERE id=?').get(id).since;
    return {input,output,cached,source:'OmniRoute / '+layer,from:since,until:now+600000};
  }
}
function capacityWindows(db,b,now){
  try{
    const rows=db.prepare(`SELECT window_key,remaining_percentage,is_exhausted,next_reset_at,created_at
      FROM quota_snapshots WHERE connection_id=? AND unixepoch(created_at)>=?
      ORDER BY julianday(created_at) DESC,rowid DESC LIMIT 256`).all(b.id,Math.floor(Math.max(b.since,now-day)/1000));
    const seen=new Set(),out=[];
    for(const r of rows){
      if(seen.has(r.window_key))continue;
      seen.add(r.window_key);
      const at=Date.parse(r.created_at),reset=Date.parse(r.next_reset_at),pct=r.is_exhausted?0:r.remaining_percentage;
      if(!Number.isSafeInteger(at)||at>now||at<(r.created_at.includes('.')?b.since:Math.floor(b.since/1000)*1000)||!Number.isFinite(pct)||pct<0||pct>100||reset<=now)continue;
      out.push({at,reset:Number.isSafeInteger(reset)?reset:null,percent:r.is_exhausted?0:pct});
    }
    return out.sort((a,b)=>a.percent-b.percent).slice(0,6);
  }catch{return []}
}
export function connectionInventory(db,now=Date.now()){
  const {all,c,queue}=labCatalog(db),out=new Map(),windows=new Map();
  const hasPrices=columns(db,'key_value').has('value');
  for(const [target,m] of all){
    for(const b of m[bindings]??[]){
      const id=m.model+'@'+b.fingerprint;
      if(!out.has(id)){
        let tariff=false;
        if(hasPrices)try{tariff=priceFor(db,m,b,now)}catch{}
        if(!windows.has(b.id))windows.set(b.id,capacityWindows(db,b,now));
        out.set(id,{model:m.model,fingerprint:b.fingerprint,routes:[],windows:windows.get(b.id),...(tariff===false?{uncertain:true}:{}),...(tariff?{tariff}:{})});
      }
      const item=out.get(id);
      for(const [name,rows] of Object.entries(c.lists)){
        if(!rows.some(r=>key(r)===target))continue;
        item.routes.push(name,...tasks.filter(k=>parents[k]===name&&
          c.get(alias(k)).models?.some(r=>r.kind==='combo-ref'?r.comboName===name:r.model===m.model&&
            (!explicitPin(r)||explicitPin(r)===b.id))).map(alias));
      }
      if(queue.has(target))item.routes.push('lord-lab');
      item.routes=[...new Set(item.routes)];
    }
  }
  const result=[...out.values()].slice(0,256);
  while(result.length&&Buffer.byteLength(JSON.stringify(result))>36000)result.pop();
  return result;
}

function catalog(db){
  const map=bindingMap(db,Date.now());
  const get=name=>json(db.prepare('SELECT data FROM combos WHERE name=?').get(name)?.data??'{}');
  const lists={};
  for(const name of ['chat','agent']){
    const c=get(name);
    if(c.strategy!=='auto'||!Array.isArray(c.models)||!c.models.every(m=>m.kind==='model'&&typeof m.model==='string'&&m.model&&!/[\r\n]/.test(m.model)))throw Error('unsupported catalog');
    lists[name]=bindModels(c.models,map);
  }
  const exclusive=lists.chat.filter(m=>!lists.agent.some(a=>a.model.toLowerCase()===m.model.toLowerCase()));
  return {get,lists,exclusive,map,all:new Map([...lists.chat,...lists.agent].map(m=>[key(m),m]))};
}
export function feedbackMap(feedback){
  const scores=new Map();
  for(const row of Array.isArray(feedback)?feedback.slice(0,1024):[]){
    if(!Array.isArray(row))continue;
    const [target,kind,n]=row;
    if(/^[a-f0-9]{64}$/.test(target)&&tasks.includes(kind)&&Number.isInteger(n)&&n>=0&&(n<=25||n===100))
      scores.set(target+kind,Math.max(n,scores.get(target+kind)||0));
  }
  return scores;
}
let liveScores=new Map();
const modelHash=m=>createHash('sha256').update(m.model.toLowerCase()).digest('hex');
export function ranking(models,stats,kind,now,penalties=liveScores,rules=labDefaults){
  const rows=models.map(m=>{
    const h=(stats.get(key(m)+kind)??[]).filter(t=>t.at>now-rules.freshDays*day);
    if(!h.length)return {m,quality:null,speed:0};
    const avg=f=>h.reduce((a,x)=>a+f(x),0)/h.length;
    return {m,quality:avg(t=>t.score),speed:avg(t=>t.ms)};
  });
  // Auto remains unrestricted on cold start or an all-failed suite.
  if(!rows.some(t=>t.quality>0)||rows.filter(t=>t.quality!==null).length<2)return null;
  const penalty=m=>penalties.get(modelHash(m)+kind)??0;
  const points=t=>t.quality===null?-1:Math.max(0,t.quality*100+(kind==='simple'?rules.speedWeight/(1+t.speed/rules.speedMs):0)-penalty(t.m));
  rows.sort((a,b)=>points(b)-points(a));
  const leaders=rows.filter(t=>points(t)>=points(rows[0])-rules.nearTie&&t.quality>0);
  if(leaders.length===rows.length)return null;
  // A single winner retains the entire native failover chain. For multiple
  // near-equal winners Auto balances across the qualified set.
  return leaders.length===1?{models:rows.map(t=>t.m),ordered:true}:{models:leaders.map(t=>t.m),ordered:false};
}
// Sentinel 100 is a bounded maintenance request for one task kind, never a
// permanent catalog edit. Keep one authorized target if every member is sick.
export function eligiblePool(pool,kind,penalties=liveScores,previous=[]){
  const clear=pool.filter(m=>penalties.get(modelHash(m)+kind)!==100);
  const last=clear.length?null:previous.map(m=>pool.find(item=>key(item)===key(m))).find(Boolean);
  return {members:clear.length?clear:last?[last]:pool.slice(0,1),exception:!clear.length&&pool.length>0};
}
function project(db,c,now,penalties=liveScores){
  const rules=profile(db);
  const stats=new Map(db.prepare('SELECT * FROM lord_eval').all().map(r=>[r.target+r.kind,json(r.history)]));
  for(const k of tasks){
    const current=c.get(alias(k)),base=parents[k];
    if(current.strategy!=='auto'||!current.autoConfig)throw Error('managed profile unavailable');
    const exclusive=k==='review'&&c.exclusive.length;
    const all=exclusive?c.exclusive:c.lists[base];
    const {members:pool,exception}=eligiblePool(all,k,penalties,current.models);
    if(exception)db.prepare('INSERT OR REPLACE INTO lord_lab_exceptions VALUES(?,?)').run(k,now);
    else db.prepare('DELETE FROM lord_lab_exceptions WHERE kind=?').run(k);
    const result=ranking(pool,stats,k,now,penalties,rules);
    const models=result?.models??(exclusive||exception||pool.length!==all.length?pool:current.models.length===1&&current.models[0].comboName===base?current.models:ref(base));
    const ordered=result?.ordered??false;
    if(JSON.stringify(current.models)===JSON.stringify(models)&&Boolean(current.autoConfig.preserveRungOrder)===ordered)continue;
    current.models=models;
    current.autoConfig.preserveRungOrder=ordered;
    current.updatedAt=new Date(now).toISOString();
    db.prepare('UPDATE combos SET data=?,updated_at=? WHERE name=?').run(JSON.stringify(current),current.updatedAt,alias(k));
  }
}
export function reserve(db,now=Date.now(),penalties=liveScores,blocked=new Set()){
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
    project(db,c,now,penalties);
    db.prepare('DELETE FROM lord_budget WHERE at<=?').run(now-day);
    if(db.prepare('SELECT count(*) n FROM lord_budget').get().n>=profile(db).daily)return;
    const rows=db.prepare('SELECT * FROM lord_eval WHERE due<=? ORDER BY due,rowid').iterate(now);
    let row;
    for(const candidate of rows){
      if(allowed(db,c.all.get(candidate.target),now)&&!blocked.has(modelHash(c.all.get(candidate.target)))){row=candidate;break}
    }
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
    const delay=result?(h.length===1?day:profile(db).probeDays*day):needsId?0:job.status.startsWith('retry')?day:3600000;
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
  const read=db.prepare('SELECT kind,history,status FROM lord_eval WHERE target=?'),rules=profile(db);
  return [...c.all].slice(0,96).map(([target,m])=>{
    const grades={},retries={};
    for(const r of read.all(target)){
      if(!tasks.includes(r.kind))continue;
      const h=json(r.history).filter(x=>x.at>now-rules.freshDays*day);
      const score=h.length?Math.round(100*h.reduce((a,v)=>a+v.score,0)/h.length):null;
      if(/^retry-(?:http-\d{3}|timeout|transport|identity|not-provisioned|unverified)$/.test(r.status))
        retries[r.kind]=r.status.slice(6);
      grades[r.kind]=[score,h.length,r.status.startsWith('retry-')?1:0];
    }
    return {model:m.model,...(Object.keys(retries).length?{retries}:{}),chat:c.lists.chat.some(x=>key(x)===target),agent:c.lists.agent.some(x=>key(x)===target),grades};
  }).filter(row=>/^(?=.{1,223}$)(?:[a-z0-9][a-z0-9._-]{0,62}\/@cf\/)?[a-z0-9][a-z0-9._:+/-]{0,222}$/i.test(row.model));
}

// Streaming paths can omit the final routing headers. Export only narrowly
// scoped, signed measurement facts. The tables stay read-only and the
// envelope contains neither conversation data nor connection identifiers.
export function routerReceipts(db,now=Date.now()){
  const c=catalog(db);
  const roster=[...new Set([...c.all.values()].map(m=>m.model))];
  const routes=['chat','agent',...tasks.map(alias)];
  const since=new Date(now-30*60000).toISOString();
  const column=table=>columns(db,table).has('connection_id')?'connection_id':'NULL AS connection_id';
  function add(r,model,at,record){
    const b=c.map?.get(r.connection_id);
    if(b&&b.since<=at&&[...c.all.values()].some(m=>m.model===model&&m[bindings]?.some(v=>v.id===b.id)))record.push(b.fingerprint);
    records.push(record);
  }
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
    const source=db.prepare(`SELECT ${column('call_logs')},model,provider,combo_name route,timestamp,tokens_in,tokens_out,duration,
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
      add(r,model,at,[r.route,model,at,r.tokens_in,r.tokens_out,r.ttft_ms,r.generation_ms,usd,hops,r.duration]);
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
    const rows=db.prepare(`SELECT ${column('usage_history')},provider,model,timestamp,tokens_input,tokens_output,ttft_ms,latency_ms
      FROM usage_history WHERE success=1 AND timestamp>=? ORDER BY timestamp DESC LIMIT 192`).all(since);
    for(const r of rows){
      if(records.length>=150)break;
      const model=resolve(r),at=Date.parse(r.timestamp);
      if(!model||!Number.isFinite(at)||!(r.latency_ms>0&&r.tokens_input>0&&r.tokens_output>0))continue;
      facts.usage++;
      add(r,model,at,[null,model,at,r.tokens_input,r.tokens_output,r.ttft_ms,null,null,null,r.latency_ms]);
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
  // Never let optional model rows crowd the signed evaluator's 192 KiB
  // request. Keep the two original source totals intact on the normal path.
  if(Array.isArray(report?.gatewaySpend?.months)&&Buffer.byteLength(JSON.stringify(report))>196000){
    const strip=x=>{if(!x)return x;const {byModel,...rest}=x;return rest};
    const months=report.gatewaySpend.months.map(m=>({...m,history:strip(m.history),ledger:strip(m.ledger)}));
    report={...report,gatewaySpend:{...report.gatewaySpend,months}};
  }
  const origin='https://lordai.net',request={nonce:randomUUID(),at:Date.now(),report};
  const response=await send(origin+'/api/ops/evaluation',{method:'POST',redirect:'error',signal:AbortSignal.timeout(8500),
    headers:{'Content-Type':'application/json',Origin:origin},
    body:JSON.stringify({request,mac:sign(secret,'request',request)})});
  if(!response.ok)throw Error('telemetry unavailable');
  const {reply,mac}=await response.json();
  if(reply?.nonce!==request.nonce||mac!==sign(secret,'reply',reply))throw Error('wrong installation');
  return reply;
}

// Versioned, closed-world experiments. The host streams this module into
// OmniRoute, so all imports are built-ins and there is no external tool socket.
export const labLimits={arabic:1,egyptian:1,reasoning:1,sites:3,tabs:4,invoice:3,
  coding:1,json:1,tools:2,sequence:3,delegate:3,recovery:4};
const labKinds=Object.keys(labLimits),labVersion=1,labReplyTokens=768;
const plain=s=>s.replace(/[٠-٩]/gu,c=>String(c.charCodeAt(0)-1632));
const question=content=>({role:'user',content});
const labFailure=e=>/^(?:http-\d{3}|unverified|identity|not-provisioned|removed|stopped|transport)$/.test(e?.message)?
  e.message:e?.name==='TimeoutError'?'timeout':'transport';
const wrong=()=>{throw Error('wrong')};
function labTool(name,description,arg,values){
  const shape=Number.isInteger(values[0])?{type:'integer'}:{type:'string',enum:values};
  return {type:'function',function:{name,description,parameters:{type:'object',additionalProperties:false,
    properties:{[arg]:shape},required:[arg]}}};
}

// Two private, disposable HTTP origins. No user-selected URLs, cookies,
// internet access, production browser session or dynamic page scripts.
async function twoSites(n,signal){
  const servers=[],urls={};
  try{
    for(const [shop,fee] of [['north',7],['south',3]]){
      const route='/'+randomUUID();
      const server=createServer((req,res)=>{
        if(req.method!=='GET'||req.url!==route){res.writeHead(404);res.end();return}
        res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
        res.end('<title>'+shop+'</title><article>Price '+(n+(shop==='north'?4:6))+' EGP. Shipping '+fee+' EGP.</article>');
      });
      servers.push(server);
      await new Promise((ok,fail)=>server.once('error',fail).listen(0,'127.0.0.1',ok));
      urls[shop]='http://127.0.0.1:'+server.address().port+route;
    }
    return {async read(shop){
      const r=await fetch(urls[shop],{signal,redirect:'error'});
      if(!r.ok)throw Error('transport');
      return (await r.text()).replace(/<[^>]+>/g,' ').trim();
    },close:()=>servers.forEach(s=>{s.closeAllConnections();s.close()})};
  }catch(e){servers.forEach(s=>s.close());throw e}
}

// Each trial shares a single deadline. Even child calls and unverified
// responses consume the attempt cap. Failed measurements are not zero cost.
export async function labAttempt(m,kind,round,send=fetch,identity=false){
  if(!Object.hasOwn(labLimits,kind)||![1,2,3].includes(round))throw Error('invalid');
  const n=16+round*3,start=Date.now(),signal=AbortSignal.timeout(165000);
  const pin=probePin(m);
  let calls=0,input=0,output=0,nanoUSD=0,priced=0,metered=0;
  const result=(score,error)=>({kind,round,score,ms:Date.now()-start,calls,
    input,output,priced,metered,nanoUSD,...(error?{error}:{})});
  async function ask(messages,tools){
    signal.throwIfAborted();
    if(++calls>labLimits[kind])throw Error('unverified');
    const r=await send('http://127.0.0.1:20128/v1/chat/completions',{
      method:'POST',redirect:'error',signal,
      headers:{Authorization:'Bearer '+process.env.CHAT_GATEWAY_KEY,'Content-Type':'application/json',
        'X-OmniRoute-No-Cache':'true','X-OmniRoute-No-Memory':'true','X-OmniRoute-No-Log':'true','X-OmniRoute-Compression':'off',
        ...(pin?{'X-OmniRoute-Connection':pin}:{})},
      body:JSON.stringify({model:m.model,...(identity?{safety_identifier:'lord-evaluation-service-v1'}:{}),
        messages,tools,stream:false,max_tokens:labReplyTokens})
    });
    if(!r.ok){
      const text=await r.text().catch(()=>'');
      if(r.status===400&&/safety_identifier/i.test(text))throw Error('identity');
      if(r.status===404&&/not found for account/i.test(text))throw Error('not-provisioned');
      throw Error('http-'+r.status);
    }
    const parts=[];let bytes=0;
    for await(const chunk of r.body){
      bytes+=chunk.length;
      if(bytes>1048576)throw Error('transport');
      parts.push(chunk);
    }
    const data=json(Buffer.concat(parts).toString()),choice=data.choices?.[0],msg=choice?.message,h=k=>r.headers.get('X-OmniRoute-'+k);
    const actual=h('Model')||data.model,provider=h('Provider');
    const selected=h('Selected-Connection-Id');
    const native=m.providerId==='cloudflare-ai'&&m.model.startsWith('cf/@cf/');
    if(native&&(!pin||selected!==pin||!['cf','cloudflare-ai'].includes(provider?.toLowerCase())))throw Error('unverified');
    if(!msg||data.choices.length!==1||!actual||![m.model,m.model.slice(m.model.indexOf('/')+1)].includes(actual)
      ||provider&&m.providerId&&!native&&provider.toLowerCase()!==m.providerId.toLowerCase()
      ||pin&&selected&&selected!==pin||pin&&h('Connection')&&h('Connection')!==pin||Number(h('Fallback-Attempts'))!==0
      ||fallbackUsed(h('Emergency-Fallback'))||/^(true|1)$/i.test(h('Cache-Hit')))throw Error('unverified');
    const price=h('Response-Cost'),i=data.usage?.prompt_tokens,o=data.usage?.completion_tokens;
    if(/^\d{1,4}(?:\.\d{1,10})?$/.test(price)&&Number(price)>0){
      nanoUSD+=Math.max(1,Math.round(Number(price)*1e9));priced++;
    }
    if([i,o].every(v=>Number.isSafeInteger(v)&&v>=0&&v<=10000000)&&i+o>0){input+=i;output+=o;metered++}
    if(choice.finish_reason&&!['stop','tool_calls'].includes(choice.finish_reason))wrong();
    return msg;
  }
  async function answer(messages){
    const m=await ask(messages);
    if(m.tool_calls?.length||m.function_call||typeof m.content!=='string'||m.content.length>8192)wrong();
    return m.content.trim();
  }
  const messages=[];
  // Accept one declared action per step. Only fixed handlers run. Never
  // forward model-supplied arguments to fetch, SQLite, the OS or a child.
  async function invoke(name,description,arg,values,expected,perform){
    const msg=await ask(messages,[labTool(name,description,arg,values)]),call=msg.tool_calls?.[0];
    if(msg.tool_calls?.length!==1||call?.function?.name!==name||typeof call.id!=='string'||
       !/^[a-z0-9_.:-]{1,200}$/i.test(call.id)||messages.some(x=>x.tool_call_id===call.id))wrong();
    let args;
    try{args=json(call.function.arguments)}catch{wrong()}
    if(!equal(args,{[arg]:expected}))wrong();
    const reply=await perform();
    // The request encoder already quotes strings. Preserve the file's real
    // record boundaries rather than presenting backslash-n as CSV data.
    const content=name==='read_file'?reply:JSON.stringify(reply);
    messages.push({role:'assistant',content:null,tool_calls:[{id:call.id,type:'function',
      function:{name,arguments:JSON.stringify(args)}}]},{role:'tool',tool_call_id:call.id,content});
  }
  async function exact(value){return Number(plain(await answer(messages))===String(value))}
  try{
    if(excluded(m)||m.allowedConnectionIds?.length&&!m.allowedConnectionIds.includes(pin))throw Error('unverified');
    switch(kind){
      case 'arabic':{
        messages.push(question('وصلت ليلى بعد مريم، ووصل سامح قبل مريم، ووصل نور بعد ليلى. من وصل ثانيًا؟ أجب بالاسم فقط. رقم المسألة '+n));
        return result(await exact('مريم'));
      }
      case 'egyptian':{
        messages.push(question('هطلب ٤ كتب، الكتاب بـ'+n+' جنيه والتوصيل ١٣ جنيه مرة للطلب كله.'),
          {role:'assistant',content:'تمام، هحسب التوصيل مرة واحدة.'},
          question('خلّيهم كتابين بس. قلّي بالمصري الإجمالي بعد التوصيل في جملة تبدأ بكلمة هتدفع، واكتب رقم واحد بس وبالجنيه.'));
        const text=plain(await answer(messages));
        return result(Number(text.length<=100&&/^هتدفع\s/.test(text)&&text.includes('جنيه')&&equal(text.match(/\d+/g),[String(n*2+13)])));
      }
      case 'reasoning':{
        messages.push(question('A team of 4 is drawn without order from '+n+' distinct engineers and 6 distinct artists. Exactly 2 artists, at least one of 3 senior engineers, and two named artists may not serve together. Count valid teams. Return digits only.'));
        return result(await exact((3*(n-3)+3)*14));
      }
      case 'coding':case 'json':{
        const [prompt,grade]=exam(kind,n);messages.push(question(prompt));
        const s=await answer(messages);
        try{return result(grade(s))}catch{return result(0)}
      }
      case 'sites':{
        const sites=await twoSites(n,signal);
        try{
          messages.push(question('Use open_site on north then south, one call at a time. Compare delivered prices across both sites. Return the cheaper delivered total in digits only.'));
          for(const name of ['north','south'])await invoke('open_site','Read one shop website','shop',['north','south'],name,()=>sites.read(name));
          return result(await exact(n+9));
        }finally{sites.close()}
      }
      case 'tabs':{
        const id='invoice-'+n;
        messages.push(question('List tabs for work, activate the invoice tab, then read its balance in the active tab. One tool call per step. Finish with digits only.'));
        let active='news';
        await invoke('list_tabs','List named tabs','window',['work'],'work',()=>[{id:active,title:'News',active:true},{id,title:'Invoice',active:false}]);
        await invoke('switch_tab','Activate tab by id','id',['news',id],id,()=>{active=id;return {active}});
        await invoke('read_tab','Read the active tab','tab',['active'],'active',()=>active===id?{balance:n*4}:{views:17});
        return result(await exact(n*4));
      }
      case 'invoice':{
        const files={'invoice.txt':new File(['Invoice A-'+n+'\nGross EGP '+(n*7)+'\nVAT included.'], 'invoice.txt'),
          'payments.csv':new File(['id,status,paid\nA-0,verified,50\nA-'+n+',verified,11\nA-'+n+',pending,60'], 'payments.csv')};
        messages.push(question('Call read_file for invoice.txt, wait for its contents, then call read_file for payments.csv. '+
          'Make one call per turn. Match the invoice ID and payment status before calculating the unpaid balance. '+
          'Count only verified payments for this invoice. After both reads, return the balance in digits only.'));
        for(const name of Object.keys(files))await invoke('read_file','Read file contents','name',Object.keys(files),name,()=>files[name].text());
        return result(await exact(n*7-11));
      }
      case 'tools':{
        const sku='SKU-'+n;
        messages.push(question('Call lookup for '+sku+', then return available quantity in digits only.'));
        await invoke('lookup','Look up inventory by sku','sku',[sku,'SKU-0'],sku,()=>({available:n*3,reserved:8}));
        return result(await exact(n*3));
      }
      case 'sequence':{
        messages.push(question('Look up order '+n+' and pass its numeric batch id to the shipping tool. Return order amount plus per-item fee for all items, digits only.'));
        await invoke('order','Retrieve order','id',[n],n,()=>({batch:n+57,amount:100,count:3}));
        await invoke('shipping','Get per-item fee for batch','batch',[n+57],n+57,()=>({fee:n}));
        return result(await exact(100+3*n));
      }
      case 'delegate':{
        messages.push(question('Delegate invoice review to the finance specialist. Then subtract a voucher worth 7 from the reported amount, digits only.'));
        let child;
        await invoke('delegate','Send the invoice to a specialist','specialist',['finance','writing'],'finance',async()=>{
          child=plain(await answer([question('You review invoice subtotal. '+n+' units at 4 each plus 6 in shipping. Total digits only.')]));
          if(child!==String(n*4+6))wrong();
          return {amount:Number(child)};
        });
        return result(await exact(n*4-1));
      }
      case 'recovery':{
        messages.push(question('Reserve item '+n+' exactly once. Commit the returned ticket. Retry only the failed operation after a transient error. Return the receipt digits only.'));
        const ticket='ticket-'+n;
        await invoke('reserve','Reserve one item','item',[n],n,()=>({ticket}));
        let tries=0;
        for(let i=0;i<2;i++)await invoke('commit','Commit existing reservation','ticket',[ticket,'other'],ticket,
          ()=>++tries===1?{error:'temporary',retry:true}:{receipt:n+900});
        return result(await exact(n+900));
      }
    }
  }catch(e){return e?.message==='wrong'?result(0):result(null,labFailure(e))}
}

// An explicit, operator-created staging combo opts into admission checks.
// Ordinary deployments keep their current Chat and Agent membership intact.
// Business settings are persisted in the administration DB and mirrored over
// the signed channel. Bounds protect the evaluator; defaults are not quotas
// purchased from any particular upstream.
export const labRanges={
  daily:[0,10000,450],chat:[1,100,80],agent:[1,100,85],required:[1,100,75],backup:[1,100,60],
  days:[1,90,14],rounds:[2,3,2],retest:[0,90,14],probeDays:[1,90,7],pauseMs:[1000,60000,12500],
  nearTie:[0,25,3],speedWeight:[0,50,20],speedMs:[1,120000,3000],freshDays:[1,180,15]
};
export const labDefaults=Object.fromEntries(Object.entries(labRanges).map(([k,v])=>[k,v[2]]));
export function validPolicy(p){
  return !!p&&typeof p==='object'&&!Array.isArray(p)&&Object.keys(p).length===Object.keys(labRanges).length&&
    Object.entries(labRanges).every(([k,[min,max]])=>Number.isSafeInteger(p[k])&&p[k]>=min&&p[k]<=max)&&
    p.backup<=Math.min(p.chat,p.agent)&&p.freshDays>=p.probeDays;
}
function profile(db){
  const row=db.prepare('SELECT data FROM lord_eval_profile WHERE id=1').get();
  return row?{...labDefaults,...json(row.data)}:labDefaults;
}
function setProfile(db,p){
  if(!validPolicy(p))throw Error('invalid evaluation policy');
  const old=profile(db);
  if(['chat','agent','required','days','rounds'].some(k=>old[k]!==p[k]))db.exec('DELETE FROM lord_lab_grant');
  db.prepare('INSERT OR REPLACE INTO lord_eval_profile VALUES(1,?)').run(JSON.stringify(p));
}
const explicitPin=m=>m.connectionId||(m.allowedConnectionIds?.length===1?m.allowedConnectionIds[0]:null);
function singleBinding(m){
  if(m[bindings]?.length!==1)return null;
  const b=m[bindings][0],pin=explicitPin(m);
  if(pin&&pin!==b.id||m.allowedConnectionIds?.length&&
     (!m.allowedConnectionIds.includes(b.id)||!m.connectionId&&m.allowedConnectionIds.length!==1))return null;
  if(![b.provider,b.prefix].includes(m.model.split('/')[0]))return null;
  return b;
}
function probePin(m){
  if(!m[bindings])return m.connectionId||m.allowedConnectionIds?.[0];
  const b=singleBinding(m);
  if(!b)throw Error('unverified');
  return b.id;
}
function globalFallback(db){
  try{
    const row=db.prepare("SELECT value FROM key_value WHERE namespace='settings' AND key='globalFallbackModel'").get();
    if(!row)return false;
    const value=json(row.value);
    return typeof value==='string'?!!value.trim():value==null?false:null;
  }catch{return null}
}
function fallbackOff(db){
  try{
    const key='OMNIROUTE_EMERGENCY_FALLBACK';
    const row=db.prepare("SELECT value FROM key_value WHERE namespace='feature_flags' AND key=?").get(key);
    return ['false','0'].includes(row?.value??process.env[key]);
  }catch{return false}
}
function allowed(db,m,now,lab=false){
  if(!m)return false;
  // Only databases with a real provider inventory enforce signed authority.
  if(!m[bindings])return true;
  const bound=singleBinding(m);
  if(!bound||globalFallback(db)!==false||db.prepare('SELECT 1 FROM lord_lab_incident WHERE target=?').get(key(m)))return false;
  const order=deployment(db);
  if(order?.target===key(m)&&['queued','testing','budget'].includes(order.secondary)){
    if(!lab||!orderActive(now))return false;
    if(!testPool(db,m)&&(!fallbackOff(db)||db.prepare('SELECT 1 FROM lord_test_pool WHERE target=?').get(key(m))))return false;
  }else if(!fallbackOff(db))return false;
  return !!db.prepare('SELECT 1 FROM lord_eval_ok WHERE target=? AND until>?').get(key(m),now);
}
function installPermits(db,permits,now){
  db.exec('DELETE FROM lord_eval_ok; DELETE FROM temp.lord_admit_ok');
  const insert=db.prepare('INSERT OR IGNORE INTO lord_eval_ok VALUES(?,?)');
  const approve=db.prepare('INSERT OR IGNORE INTO temp.lord_admit_ok VALUES(?,?)');
  for(const row of Array.isArray(permits)?permits.slice(0,96):[]){
    if(/^[a-f0-9]{64}$/.test(row?.target)&&Number.isSafeInteger(row.until)&&row.until>now){
      const until=Math.min(row.until,now+180000);
      if(insert.run(row.target,until).changes&&row.admission===true)approve.run(row.target,until);
    }
  }
}

function initLab(db){
  // Only a fresh, signed, operator-approved zero tariff can cross the
  // admission boundary. A probe permit alone or a previous process cannot.
  db.exec('CREATE TEMP TABLE IF NOT EXISTS lord_admit_ok(target TEXT PRIMARY KEY,until INTEGER NOT NULL)');
  db.exec('CREATE TABLE IF NOT EXISTS lord_lab_incident(target TEXT PRIMARY KEY,at INTEGER); CREATE TABLE IF NOT EXISTS lord_eval_profile(id INTEGER PRIMARY KEY,data TEXT); CREATE TABLE IF NOT EXISTS lord_eval_ok(target TEXT PRIMARY KEY,until INTEGER NOT NULL)');
  db.exec("CREATE TABLE IF NOT EXISTS lord_lab_exceptions(kind TEXT PRIMARY KEY,at INTEGER);"+
    "CREATE TABLE IF NOT EXISTS lord_lab_policy(id INTEGER PRIMARY KEY,armed INTEGER NOT NULL);"+
    "INSERT OR IGNORE INTO lord_lab_policy VALUES(1,0);"+
    "CREATE TABLE IF NOT EXISTS lord_lab(id TEXT PRIMARY KEY,target TEXT NOT NULL,suite INTEGER NOT NULL,rounds INTEGER NOT NULL,started INTEGER NOT NULL,updated INTEGER NOT NULL,lease INTEGER NOT NULL DEFAULT 0,state TEXT NOT NULL,trials TEXT NOT NULL DEFAULT '[]',automatic INTEGER NOT NULL DEFAULT 0,negotiation INTEGER NOT NULL DEFAULT 0);"+
    "CREATE INDEX IF NOT EXISTS lord_lab_last ON lord_lab(target,started DESC);"+
    "CREATE UNIQUE INDEX IF NOT EXISTS lord_lab_pending ON lord_lab(target) WHERE state IN ('queued','running');"+
    "CREATE TABLE IF NOT EXISTS lord_lab_grant(target TEXT PRIMARY KEY,signature TEXT NOT NULL,chat INTEGER NOT NULL,agent INTEGER NOT NULL,until INTEGER NOT NULL);");
  for(const op of ['INSERT','UPDATE']){
    // Existing signatures are grandfathered per source, not across channels.
    // A new account pin is a new candidate. Use SQLite's JSON normalization
    // on both sides so key ordering in model objects is immaterial.
    const same=signature('member.value');
    db.exec("CREATE TRIGGER IF NOT EXISTS lord_lab_gate_"+op+" BEFORE "+op+" ON combos "+
      "WHEN NEW.name IN ('chat','agent') AND (SELECT armed FROM lord_lab_policy WHERE id=1)=1 AND EXISTS (SELECT 1 FROM combos WHERE name='lord-lab') "+
      "AND EXISTS (SELECT 1 FROM json_each(NEW.data,'$.models') member "+
      "WHERE NOT EXISTS(SELECT 1 FROM combos src,json_each(src.data,'$.models') oldMember WHERE src.name=NEW.name AND "+
      signature('oldMember.value')+"="+same+") AND NOT EXISTS (SELECT 1 FROM lord_lab_grant g WHERE g.signature="+same+
      " AND g.until>unixepoch()*1000 AND (CASE NEW.name WHEN 'chat' THEN g.chat ELSE g.agent END)=1)) "+
      "BEGIN SELECT RAISE(ABORT,'Lord Benchmark Lab approval required for new route'); END");
  }
}
function signature(column){
  return 'json_array('+['kind','model','connectionId','provider','providerId','allowedConnectionIds']
    .map(k=>"json_extract("+column+",'$."+k+"')").join(',')+')';
}
function labCatalog(db){
  const c=catalog(db),staging=db.prepare("SELECT data FROM combos WHERE name='lord-lab'").get();
  const combos=new Set(db.prepare('SELECT name FROM combos').all().map(x=>x.name.toLowerCase()));
  const eligible=m=>m?.kind==='model'&&typeof m.model==='string'&&/^(?=.{1,223}$)(?:[a-z0-9][a-z0-9._-]{0,62}\/@cf\/)?[a-z0-9][a-z0-9._:+/-]{0,222}$/i.test(m.model)
    &&!combos.has(m.model.toLowerCase())&&!excluded(m)
    &&(!m.connectionId||typeof m.connectionId==='string')
    &&(m.allowedConnectionIds==null||Array.isArray(m.allowedConnectionIds)&&m.allowedConnectionIds.every(x=>typeof x==='string'&&x));
  const staged=staging?json(staging.data).models:[];
  if(Array.isArray(staged))bindModels(staged,c.map);
  const queue=new Map((Array.isArray(staged)?staged:[]).filter(eligible).slice(0,48).map(m=>[key(m),m]));
  const local=stagedOrder(db,c,Date.now());
  if(local&&!queue.has(key(local))&&!c.all.has(key(local)))queue.set(key(local),local);
  const all=new Map([...queue,...[...c.all].filter(([,m])=>eligible(m))]);
  const armed=!!db.prepare('SELECT armed FROM lord_lab_policy WHERE id=1').get()?.armed;
  return {c,all,queue,staged,armed,guard:armed&&!!staging,staging:!!staging};
}
export function labSummary(trials,rounds,rules=labDefaults){
  const sum=(rows,k)=>rows.reduce((a,v)=>a+v[k],0);
  const byKind={},correct=[],graded=trials.filter(x=>x.score!==null);
  for(const kind of labKinds){
    const rows=trials.filter(x=>x.kind===kind),ok=rows.filter(x=>x.score!==null);
    const score=ok.length?Math.round(sum(ok,'score')*100/ok.length):null;
    if(ok.length===rounds)correct.push(kind);
    byKind[kind]=[score,ok.length,rows.length-ok.length,rows.length?Math.round(sum(rows,'ms')/rows.length):null,
      sum(rows,'nanoUSD'),sum(rows,'priced'),sum(rows,'calls'),rows.find(x=>x.error)?.error||null];
  }
  const mean=group=>group.every(k=>correct.includes(k))?Math.round(group.reduce((a,k)=>a+byKind[k][0],0)/group.length):null;
  const chat=mean(['arabic','egyptian','reasoning','json']);
  const agent=mean(labKinds.filter(k=>!['arabic','egyptian'].includes(k)));
  const chatOk=chat>=rules.chat&&['arabic','egyptian'].every(k=>byKind[k][0]>=rules.required);
  const agentOk=agent>=rules.agent&&['json','tools','recovery','delegate','coding'].every(k=>byKind[k][0]>=rules.required);
  const done=trials.length===rounds*labKinds.length;
  const score=mean(labKinds);
  const verdict=!done?'pending':agentOk?'agent':chatOk?'chat':score==null?'insufficient':score>=rules.backup?'backup':'exclude';
  // Report incomplete costs as such. Only integer nanodollars travel.
  return {verdict,score,chat,agent,chatOk:done&&chatOk,agentOk:done&&agentOk,byKind,
    tested:trials.length,graded:graded.length,ms:sum(trials,'ms'),calls:sum(trials,'calls'),
    input:sum(trials,'input'),output:sum(trials,'output'),metered:sum(trials,'metered'),
    nanoUSD:sum(trials,'nanoUSD'),priced:sum(trials,'priced')};
}
const uuid=s=>typeof s==='string'&&/^[a-f0-9-]{36}$/.test(s);
export function syncLab(db,commands=[],now=Date.now(),arm,blocked=new Set(),rules=profile(db),permits=[]){
  transaction(db,()=>{
    setProfile(db,rules);installPermits(db,permits,now);
    if(typeof arm==='boolean')db.prepare('UPDATE lord_lab_policy SET armed=? WHERE id=1').run(+arm);
    clearExpiredTestPools(db,now);
    const {all,queue,c,guard}=labCatalog(db);
    for(const [target,m] of all)if(blocked.has(modelHash(m))||!allowed(db,m,now,true))all.delete(target);
    if(!guard||!rules.retest){
      const pause=db.prepare("UPDATE lord_lab SET state='stopped',lease=0,updated=? WHERE automatic=1 AND target=? AND state IN ('queued','running')");
      for(const [target] of all)if(c.all.has(target)?!rules.retest:!guard)pause.run(now,target);
    }
    db.prepare("DELETE FROM lord_lab WHERE updated<? AND state IN ('done','stopped')").run(now-90*day);
    const stop=db.prepare("UPDATE lord_lab SET state='stopped',lease=0,updated=? WHERE target=? AND state IN ('running','queued')");
    for(const r of db.prepare("SELECT target FROM lord_lab WHERE state IN ('running','queued')").all()){
      if(!all.has(r.target))stop.run(now,r.target);
    }
    const insert=db.prepare("INSERT OR IGNORE INTO lord_lab(id,target,suite,rounds,started,updated,state,automatic) VALUES(?,?,?,?,?,?,'queued',?)");
    for(const cmd of Array.isArray(commands)?commands.slice(0,16):[]){
      if(!uuid(cmd?.id)||!all.has(cmd.target)||![2,3].includes(cmd.rounds))continue;
      if(cmd.action==='stop'){
        db.prepare("UPDATE lord_lab SET state='stopped',lease=0,updated=? WHERE id=? AND target=? AND state IN ('running','queued')").run(now,cmd.id,cmd.target);
      }else if(cmd.action==='start')insert.run(cmd.id,cmd.target,labVersion,cmd.rounds,now,now,0);
    }
    // Adding a target to lord-lab is an explicit admission request. Never
    // infer consent to benchmark an entire provider from its API key.
    const seen=db.prepare('SELECT updated,state FROM lord_lab WHERE target=? AND suite=? ORDER BY started DESC,rowid DESC LIMIT 1');
    const pending=deployment(db);
    for(const [target,m] of all){
      const active=c.all.has(target);
      if(pending?.target===target&&orderActive(now)&&['queued','testing','budget'].includes(pending.secondary))continue;
      if(active?(!rules.retest||!singleBinding(m)):(!guard||!queue.has(target)))continue;
      const last=seen.get(target,labVersion);
      if(last&&(last.state!=='done'||!rules.retest||last.updated>now-day*rules.retest))continue;
      insert.run(randomUUID(),target,labVersion,rules.rounds,now,now,1);
    }
  });
}
// The deployment order requires each Agent skill independently. Keep the
// ordinary lab verdict unchanged, but never issue an Agent grant that could
// clear the SQLite combo gate for a run this deployment would not admit.
function orderedAgentPass(grade,rules){
  return grade.agentOk&&grade.agent!=null&&labKinds.every(k=>
    k==='arabic'||k==='egyptian'||grade.byKind[k][0]>=rules.required);
}
function grantLab(db,job,trials,now){
  const rules=profile(db),stats=labSummary(trials,job.rounds,rules);
  if(job.rounds<rules.rounds||job.m[bindings]&&!explicitPin(job.m))return;
  const order=deployment(db);
  const ordered=job.id&&order?.run===job.id&&order.target===job.target&&
    job.m.model===routeOrder.candidate&&job.m.providerId===routeOrder.native;
  if(ordered&&requalification(db,order)?.reason==='invoice'&&
    (!orderActive(now)||!allowed(db,job.m,now,true)||trials.length!==job.rounds*labKinds.length||
     trials.some((t,i)=>t.kind!==labKinds[i%labKinds.length]||t.round!==Math.floor(i/labKinds.length)+1||
       t.error||!Number.isFinite(t.score)||t.score<0||t.score>1||t.priced!==0||t.nanoUSD!==0||
       t.score===1&&t.calls!==labLimits[t.kind])))return;
  const agent=ordered?orderedAgentPass(stats,rules):stats.agentOk;
  db.prepare("INSERT OR REPLACE INTO lord_lab_grant(target,signature,chat,agent,until) SELECT ?,"+
    signature('candidate')+",?,?,? FROM (SELECT ? candidate)").run(job.target,+stats.chatOk,+agent,now+rules.days*day,JSON.stringify(job.m));
}
export function reserveLab(db,now=Date.now(),blocked=new Set()){
  return transaction(db,()=>{
    const {all}=labCatalog(db);
    db.prepare('DELETE FROM lord_budget WHERE at<=?').run(now-day);
    const available=profile(db).daily-db.prepare('SELECT count(*) n FROM lord_budget').get().n;
    if(available<=0)return;
    const rows=db.prepare("SELECT * FROM lord_lab WHERE suite=? AND state IN ('queued','running') AND lease<=? ORDER BY automatic,updated,rowid LIMIT 64").all(labVersion,now);
    for(const row of rows){
      const m=all.get(row.target);
      const order=deployment(db);
      if(order?.target===row.target&&order.run!==row.id&&orderActive(now)&&['testing','queued','budget'].includes(order.secondary))continue;
      if(!allowed(db,m,now,true)||blocked.has(modelHash(m)))continue;
      const trials=json(row.trials);
      const recovery=recheckFor(db,row.id);
      if(recovery&&(row.lease||trials.length||order?.run!==row.id||row.target!==recovery.target||
          !recoverySource(db,recovery,now))){
        // A lost lease is not proof of failed delivery. Never send twice.
        db.prepare("UPDATE lord_lab SET state='stopped',lease=0,updated=? WHERE id=?").run(now,row.id);
        continue;
      }
      const slot=recovery?.position??trials.length;
      const kind=labKinds[slot%labKinds.length],round=Math.floor(slot/labKinds.length)+1;
      const amount=labLimits[kind];
      if(row.lease){
        // A crash after dispatch has an uncertain cost. Keep the whole hold,
        // record a gap and continue with the next check without replay.
        trials.push({kind,round,score:null,error:'interrupted',ms:185000,calls:amount,
          input:0,output:0,metered:0,priced:0,nanoUSD:0});
        const done=trials.length===row.rounds*labKinds.length;
        db.prepare("UPDATE lord_lab SET lease=0,updated=?,trials=?,state=? WHERE id=?")
          .run(now,JSON.stringify(trials),done?'done':'running',row.id);
        if(done)grantLab(db,{id:row.id,target:row.target,m,rounds:row.rounds},trials,now);
        continue;
      }
      if(available<amount)continue;
      // Reserve the worst-case number of calls inside the shared daily
      // counter. Free unused rows on completion. A lost lease errs high.
      const hold=db.prepare('INSERT INTO lord_budget VALUES(?)');
      const slots=Array.from({length:amount},()=>hold.run(now).lastInsertRowid);
      const lease=now+185000;
      db.prepare("UPDATE lord_lab SET lease=?,state='running',updated=? WHERE id=?").run(lease,now,row.id);
      const identity=Boolean(db.prepare('SELECT 1 FROM lord_eval_identity WHERE target=?').get(row.target));
      return {...row,kind,round,m,slots,lease,identity};
    }
  });
}
export function finishLab(db,job,result,now=Date.now()){
  return transaction(db,()=>{
    const live=db.prepare("SELECT id FROM lord_lab WHERE id=? AND state='running' AND lease=?").get(job.id,job.lease);
    if(!live||now>job.lease||!labCatalog(db).all.has(job.target)||result.kind!==job.kind||result.round!==job.round)return false;
    const recovery=recheckFor(db,job.id);
    if(recovery){
      const original=recoverySource(db,recovery,now),slot=recovery.position;
      if(!original||job.target!==recovery.target||deployment(db)?.run!==job.id||
         job.kind!==original[slot].kind||job.round!==original[slot].round||result.calls!==1||
         !allowed(db,job.m,now,true)){
        db.prepare("UPDATE lord_lab SET state='stopped',lease=0,updated=? WHERE id=?").run(now,job.id);
        return false;
      }
      // The original run is immutable. Only the missing test is measured.
      // Publish the combined view in a new row, never as a fresh full run.
      original[slot]=result;
      db.prepare("UPDATE lord_lab SET lease=0,updated=?,trials=?,state='done' WHERE id=?")
        .run(now,JSON.stringify(original),job.id);
      if(result.score===1&&!result.error&&result.priced===0&&result.nanoUSD===0){
        const ceiling=db.prepare('SELECT until FROM lord_lab_grant WHERE target=?').get(job.target)?.until;
        if(ceiling>now){
          grantLab(db,job,original,now);
          db.prepare('UPDATE lord_lab_grant SET until=min(until,?) WHERE target=?').run(ceiling,job.target);
        }
      }
      return true;
    }
    const release=db.prepare('DELETE FROM lord_budget WHERE rowid=? AND at=?');
    for(const id of job.slots.slice(result.calls))release.run(id,job.lease-185000);
    const trials=json(job.trials);
    if(result.error==='identity'&&!job.identity&&
       !db.prepare('SELECT 1 FROM lord_lab_file_review WHERE run=?').get(job.id)){
      db.prepare('INSERT OR IGNORE INTO lord_eval_identity VALUES(?)').run(job.target);
      db.prepare("UPDATE lord_lab SET lease=0,updated=?,negotiation=negotiation+? WHERE id=?").run(now,result.calls,job.id);
      return true;
    }
    trials.push(result);
    const done=trials.length===job.rounds*labKinds.length;
    db.prepare("UPDATE lord_lab SET lease=0,updated=?,trials=?,state=? WHERE id=?")
      .run(now,JSON.stringify(trials),done?'done':'running',job.id);
    if(done)grantLab(db,job,trials,now);
    return true;
  });
}
// The signed channel already carries this catalogue. Never send names from
// historical usage rows. Reference known models numerically (or a provider
// only via -2-index). -1 combines private, unrecognised and overflow groups.
export function gatewayModelLabels(targets,benchmarks){
  const inventory=(list,size)=>Array.isArray(list)?list.slice(0,size).map(x=>x?.model):[];
  return [...new Set([routeOrder.existing,routeOrder.candidate,...inventory(targets,256),...inventory(benchmarks,96)])]
    .filter(x=>typeof x==='string'&&/^[a-z0-9][a-z0-9._-]{0,62}\/(?:@cf\/)?[a-z0-9][a-z0-9._:+/-]{0,159}$/i.test(x)&&
      !/(?:[a-f\d]{16}|[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-|(?:^|\/)sk-|\/\/|(?:^|\/)(?:unknown|null)(?:$|\/))/i.test(x));
}
function gatewayGrouping(labels){
  const models=new Map(),providers=new Map();
  labels.forEach((name,i)=>{
    const provider=name.split('/')[0];
    if(!providers.has(provider))providers.set(provider,-2-i);
    models.set(name,i);
  });
  return row=>{
    if(typeof row.provider!=='string'||typeof row.model!=='string'||row.model.length>223)return -1;
    const provider=row.provider===routeOrder.native?routeOrder.candidate.split('/')[0]:row.provider;
    if(!providers.has(provider))return -1;
    const model=row.model.startsWith(provider+'/')?row.model:provider+'/'+row.model;
    return models.get(model)??providers.get(provider);
  };
}
const spendUSD=x=>String(x/10000000000n)+'.'+String(x%10000000000n).padStart(10,'0');
function spendGroups(groups){
  const ranked=[...groups].filter(([id])=>id!==-1).sort(([i,a],[j,b])=>
    a.units===b.units?b.count-a.count||i-j:a.units>b.units?-1:1);
  const other=groups.get(-1)??{count:0,priced:0,zeros:0,provider:0,units:0n,providerUnits:0n};
  for(const [,g] of ranked.splice(16))for(const k of Object.keys(other))other[k]+=g[k];
  if(other.count)ranked.push([-1,other]);
  return ranked.map(([id,g])=>[id,g.count,g.priced,g.zeros,g.provider,g.priced?spendUSD(g.units):null,
    g.provider?spendUSD(g.providerUnits):null]);
}

// Independent key-level totals from the same OmniRoute installation. Do not
// allocate those totals to a customer or add these two overlapping sources.
// Call logs may have rotated. Never use a current catalogue to backprice.
export function gatewaySpend(db,now=Date.now(),labels=gatewayModelLabels()){
  if(!process.env.CHAT_GATEWAY_KEY||!Number.isSafeInteger(now))return;
  try{
    const keys=db.prepare('SELECT id FROM api_keys WHERE key_hash=? LIMIT 2').all(hash(process.env.CHAT_GATEWAY_KEY));
    if(keys.length!==1||!keys[0].id)return;
    const key=keys[0].id,d=new Date(now),at=i=>Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+i,1);
    const identify=gatewayGrouping(labels);
    const iso=t=>new Date(t).toISOString();
    const read=(name,query,start,end)=>{
      try{
        // Require an existing usable timestamp/key index, or a small table.
        const indexed=db.prepare(`SELECT 1 FROM pragma_index_list(?) i JOIN pragma_index_info(i.name) info
          WHERE i.partial=0 AND info.seqno=0 AND info.name IN ('timestamp','api_key_id') LIMIT 1`).get(name);
        if(!indexed&&db.prepare('SELECT 1 FROM '+name+' LIMIT 1 OFFSET 20000').get())return null;
        return db.prepare('SELECT '+query+' FROM '+name+' WHERE api_key_id=? AND timestamp>=? AND timestamp<? LIMIT 20001')
          .iterate(key,iso(start),iso(end));
      }catch{return null}
    };
    const roll=(name,query,start,end)=>{
      const fields=columns(db,name);
      const groups=fields.has('provider')&&fields.has('model')?new Map():null;
      const rows=read(name,query+(groups?',provider,model':''),start,end);
      if(!rows)return null;
      let count=0,failed=0,priced=0,zeros=0,provider=0,estimate=0,unpriced=0,units=0n,providerUnits=0n;
      const usage=name==='usage_history';
      for(const row of rows){
        if(++count>20000)return null;
        if(row.success!==1){failed++;continue}
        let group;
        if(groups){
          const id=identify(row);
          if(!groups.has(id))groups.set(id,{count:0,priced:0,zeros:0,provider:0,units:0n,providerUnits:0n});
          group=groups.get(id);group.count++;
        }
        const value=usage?row.provider_cost_usd??row.calculated_cost_usd:row.amount_usd;
        const raw=Math.round(value*1e10);
        if(typeof value!=='number'||value<0||!Number.isSafeInteger(raw)||(!raw&&(!usage||value!==0))){unpriced++;continue}
        if(usage&&row.provider_cost_usd!=null){
          provider++;providerUnits+=BigInt(raw);
          if(group){group.provider++;group.providerUnits+=BigInt(raw)}
        }
        else estimate++;
        if(value===0)zeros++;
        units+=BigInt(raw);priced++;
        if(group){group.units+=BigInt(raw);group.priced++;if(value===0)group.zeros++}
      }
      return {count,failed,priced,zeros,provider,estimate,unpriced,usd:priced?spendUSD(units):null,providerUSD:provider?spendUSD(providerUnits):null,
        ...(groups?.size?{byModel:spendGroups(groups)}:{})};
    };
    const logs=(start,end)=>{
      const rows=read('call_logs','status,cache_source,usage_provenance,request_type,correlation_id IS NOT NULL AS linked',start,end);
      if(!rows)return null;
      let count=0,reported=0,upstream=0,linked=0,chat=0,skipped=0;
      for(const x of rows){
        if(count+skipped>=20000)return null;
        if(x.status!==200||x.request_type==='upstream_http_attempt'){skipped++;continue}
        count++;reported+=Number(x.usage_provenance==='reported');upstream+=Number(x.cache_source==='upstream');
        linked+=x.linked;chat+=Number(x.request_type===null||x.request_type==='chat');
      }
      return {count,reported,upstream,linked,chat};
    };
    return {at:now,months:[-1,0].map(i=>{
      const start=at(i),end=Math.min(now+1,at(i+1));
      return {month:iso(start).slice(0,7),history:roll('usage_history','success,provider_cost_usd,calculated_cost_usd',start,end),
        ledger:roll('request_cost_ledger','success,amount_usd',start,end),logs:logs(start,end)};
    })};
  }catch{return}
}

// Native usage costs can be an explicit zero. In contrast, streaming
// response headers and unpriced ledger defaults can be zero placeholders.
// Only use the nullable USD snapshots, never today's tariffs for old calls.
function usageSnapshot(db){
  const fields=columns(db,'usage_history');
  const account=fields.has('connection_id')&&columns(db,'call_logs').has('connection_id');
  const required=['provider','model','api_key_id','tokens_input','tokens_output','timestamp','success','usage_provenance','usage_evidence'];
  if(!required.every(k=>fields.has(k))||!['provider_cost_usd','calculated_cost_usd'].some(k=>fields.has(k)))return;
  const indexes=db.prepare(`SELECT group_concat(x.name,',') prefix FROM pragma_index_list('usage_history') i
    JOIN pragma_index_info(i.name) x WHERE i.partial=0 GROUP BY i.name`).all();
  if(!indexes.some(({prefix})=>/^(timestamp|provider,model,timestamp)(,|$)/.test(prefix)||
    account&&/^connection_id,timestamp(,|$)/.test(prefix)))return;
  const scoped=`timestamp>=? AND timestamp<? AND api_key_id=? AND provider=? AND model=?`+
      (account?' AND connection_id IS ?':'');
  const value=name=>fields.has(name)?name:'NULL AS '+name;
  // Some versions do not store the correlation ID on usage_history. In
  // that case both joins must be unique, including adjacent windows.
  const usage=db.prepare(`SELECT timestamp,success,usage_provenance,usage_evidence,
      ${value('provider_cost_usd')},${value('calculated_cost_usd')}
      FROM usage_history WHERE ${scoped} AND tokens_input=? AND tokens_output=? LIMIT 2`);
  const reverse=db.prepare(`SELECT correlation_id FROM call_logs WHERE ${scoped} AND tokens_in=? AND tokens_out=?
      AND request_type IS NOT 'upstream_http_attempt' LIMIT 2`);
  return (r,at,pad,iso,reported)=>{
    const values=t=>[iso(t-pad),iso(t+pad+1),r.api_key_id,r.provider,r.model,...(account?[r.connection_id]:[]),r.tokens_in,r.tokens_out];
    const rows=usage.all(...values(at));
    // Differentiate missing money from a contradictory or ambiguous usage
    // observation before trying the charge on the native call log.
    if(!rows.length)return;
    if(rows.length!==1)return false;
    const u=rows[0],time=Date.parse(u.timestamp);
    if(!Number.isSafeInteger(time)||iso(time)!==u.timestamp||u.success!==1||u.usage_provenance!=='reported'||!reported(u.usage_evidence))return false;
    const calls=reverse.all(...values(time));
    if(calls.length!==1||calls[0].correlation_id!==r.correlation_id)return false;
    const usd=u.provider_cost_usd??u.calculated_cost_usd;
    if(usd!=null)return {usd,source:u.provider_cost_usd!=null?'provider':'calculated'};
  };
}

// OmniRoute may generate separate per-request correlation IDs and per-attempt
// ledger trace IDs. Never promote a time/token match to a signed charge. Only
// archive estimates may use this fallback, with both lookups unambiguous even
// across the edges of the current scan and across all provider connections.
function unlinkedLedger(db,fields){
  const indexes=db.prepare(`SELECT group_concat(x.name,',' ORDER BY x.seqno) prefix
    FROM pragma_index_list('request_cost_ledger') i JOIN pragma_index_info(i.name) x
    WHERE i.partial=0 GROUP BY i.name`).all();
  if(!indexes.some(({prefix})=>/^(timestamp|api_key_id,timestamp)(,|$)/.test(prefix)))return;
  const ledger=columns(db,'request_cost_ledger');
  const detail=['tokens_cache_read','tokens_cache_creation','tokens_reasoning']
    .filter(name=>fields.has(name)&&ledger.has(name));
  const split=detail.map(name=>','+name).join('');
  const scope='timestamp>=? AND timestamp<? AND api_key_id=? AND provider=? AND model=?';
  // Filter success, trust and price AFTER checking uniqueness. A failed,
  // unpriced or cached neighbour is still a competing observation.
  const forward=db.prepare(`SELECT timestamp,success,usage_evidence,amount_usd,request_id${split}
    FROM request_cost_ledger WHERE ${scope} AND tokens_input=? AND tokens_output=? LIMIT 2`);
  const reverse=db.prepare(`SELECT correlation_id,timestamp${split} FROM call_logs WHERE ${scope}
    AND tokens_in=? AND tokens_out=? AND request_type IS NOT 'upstream_http_attempt' LIMIT 2`);
  const direct=db.prepare('SELECT 1 FROM request_cost_ledger WHERE request_id=? LIMIT 2');
  const owned=db.prepare('SELECT 1 FROM call_logs WHERE correlation_id=? LIMIT 1');
  return (r,at,pad,iso,reported)=>{
    const values=t=>[iso(t-pad),iso(t+pad+1),r.api_key_id,r.provider,r.model,r.tokens_in,r.tokens_out];
    const rows=forward.all(...values(at));
    if(rows.length!==1)return;
    const x=rows[0],time=Date.parse(x.timestamp),id=x.request_id;
    if(!Number.isSafeInteger(time)||iso(time)!==x.timestamp||x.success!==1||
      typeof id!=='string'||!id.trim()||id===r.correlation_id||direct.get(r.correlation_id)||
      direct.all(id).length!==1||owned.get(id)||typeof x.amount_usd!=='number'||
      !(x.amount_usd>0&&x.amount_usd<=1e4)||!reported(x.usage_evidence))return;
    const calls=reverse.all(...values(time));
    if(calls.length!==1||calls[0].correlation_id!==r.correlation_id||calls[0].timestamp!==r.timestamp)return;
    // The ledger stores 0 where the corresponding call log can have NULL.
    if(detail.some(k=>!Number.isSafeInteger(x[k])||x[k]<0||(calls[0][k]??0)!==x[k]))return;
    const nano=Math.round(x.amount_usd*1e9);
    if(nano>0)return [nano,hash('lord-quote-v1/'+r.correlation_id),hash('lord-quote-v1/'+id)];
  };
}

// Call logs can rotate before the key's ledger. Look for an independent
// reported usage row on that same key. This is a private forecast candidate
// only. Omit names, IDs, account data, prompts and every ambiguous match.
function retainedLedger(db,key,start,end,pad,iso,reported){
  const ledger=columns(db,'request_cost_ledger'),usage=columns(db,'usage_history');
  const indexed=db.prepare(`SELECT group_concat(x.name,',' ORDER BY x.seqno) prefix
    FROM pragma_index_list('usage_history') i JOIN pragma_index_info(i.name) x
    WHERE i.partial=0 GROUP BY i.name`).all();
  if(!indexed.some(({prefix})=>/^(timestamp|api_key_id,timestamp|provider,model,timestamp)(,|$)/.test(prefix)))return [];
  const detail=['tokens_cache_read','tokens_cache_creation','tokens_reasoning']
    .filter(name=>ledger.has(name)&&usage.has(name));
  const split=detail.map(name=>','+name).join('');
  const rows=db.prepare(`SELECT timestamp,success,usage_evidence,amount_usd,request_id,provider,model,tokens_input,tokens_output${split}
    FROM request_cost_ledger WHERE timestamp>=? AND timestamp<? AND api_key_id=? LIMIT 97`)
    .all(iso(start-3*pad),iso(end+3*pad),key);
  if(!rows.length||rows.length>96)return [];
  const valid=n=>Number.isSafeInteger(n)&&n>0;
  for(const r of rows){
    r.time=Date.parse(r.timestamp);
    if(!valid(r.time)||iso(r.time)!==r.timestamp)return [];
  }
  const single=db.prepare('SELECT 1 FROM request_cost_ledger WHERE request_id=? LIMIT 2');
  const owner=db.prepare('SELECT 1 FROM call_logs WHERE correlation_id=? LIMIT 1');
  const log=db.prepare(`SELECT 1 FROM call_logs WHERE timestamp>=? AND timestamp<? AND api_key_id=?
    AND tokens_in=? AND tokens_out=? AND request_type IS NOT 'upstream_http_attempt' LIMIT 1`);
  const history=db.prepare(`SELECT timestamp,success,usage_provenance,usage_evidence,provider_cost_usd,calculated_cost_usd${split}
    FROM usage_history WHERE timestamp>=? AND timestamp<? AND api_key_id=? AND provider=? AND model=?
    AND tokens_input=? AND tokens_output=? LIMIT 2`);
  const results=[];
  for(const r of rows){
    const {time:t,tokens_input:a,tokens_output:b,request_id:id,model,provider,amount_usd:amount}=r;
    if(t<start-pad||t>=end+pad||r.success!==1||!valid(a)||!valid(b)||!reported(r.usage_evidence)||
       typeof amount!=='number'||amount<=0||amount>1e4||!valid(Math.round(amount*1e9))||
       typeof id!=='string'||!id.trim()||single.all(id).length!==1||owner.get(id)||
       typeof model!=='string'||typeof provider!=='string'||!provider||!model||
       [provider,model].some(x=>/^(unknown|null|-|chat|agent|lord-ir-\w+)$/i.test(x)))continue;
    // Include failed, unpriced and cross-provider neighbours in both margins.
    if(rows.some(x=>x!==r&&x.tokens_input===a&&x.tokens_output===b&&Math.abs(x.time-t)<=2*pad)||
       log.get(iso(t-2*pad),iso(t+2*pad+1),key,a,b))continue;
    const matches=history.all(iso(t-pad),iso(t+pad+1),key,provider,model,a,b);
    if(matches.length!==1)continue;
    const [u]=matches,stamp=Date.parse(u.timestamp);
    if(!valid(stamp)||iso(stamp)!==u.timestamp||u.success!==1||u.usage_provenance!=='reported'||
       !reported(u.usage_evidence)||u.provider_cost_usd!=null||u.calculated_cost_usd!=null||
       detail.some(k=>!Number.isSafeInteger(r[k])||r[k]<0||(u[k]??0)!==r[k])||r.tokens_cache_read>a)continue;
    const name=model.startsWith(provider+'/')?model:provider+'/'+model;
    results.push([t,a,b,hash('lord-retained-model/'+name),r.tokens_cache_read??null,
      Math.round(amount*1e9),hash('lord-quote-v1/'+id)]);
  }
  return results;
}

// The signed bridge sends only a complete, bounded logical request window.
// Even an unpriced or cached row must participate in the ambiguity check.
export function historicalQuotes(db,request,now=Date.now()){
  const {start,end,version=1,recent=false}=request??{},pad=2400,native=version===2;
  const valid=n=>Number.isSafeInteger(n)&&n>0;
  if(![1,2].includes(version)||typeof recent!=='boolean'||recent&&!native||
     !valid(start)||!valid(end)||!valid(now)||end<=start||end-start>300000||
     start<now-31*86400000||end+pad>now-(native?5000:1800000)||!process.env.CHAT_GATEWAY_KEY)return null;
  const iso=n=>new Date(n).toISOString();
  try{
    // No repeated table scans on pre-index releases.
    const indexed=db.prepare(`SELECT 1 FROM pragma_index_list(?) i JOIN pragma_index_info(i.name) x
      WHERE i.partial=0 AND x.seqno=0 AND x.name=? LIMIT 1`);
    const ledger=indexed.get('request_cost_ledger','request_id');
    const snapshot=native&&usageSnapshot(db);
    const fields=columns(db,'call_logs');
    const buyer=native&&fields.has('buyer_cost_micro');
    if(!indexed.get('call_logs','timestamp')||!indexed.get('call_logs','correlation_id')||
       !ledger&&!snapshot&&!buyer)return null;
    const hash=s=>createHash('sha256').update(s).digest('hex');
    const keys=db.prepare('SELECT id FROM api_keys WHERE key_hash=? LIMIT 2').all(hash(process.env.CHAT_GATEWAY_KEY));
    if(keys.length!==1||!keys[0].id)return null;
    let estimate;
    if(native&&!recent&&request.ledgerEstimates===true&&ledger){
      try{estimate=unlinkedLedger(db,fields)}catch{/* Never withhold exact receipts for an unsupported optional index. */}
    }
    const route=native?"coalesce(combo_name,"+(fields.has('requested_model')?"nullif(requested_model,''),":"")+"provider||'/'||model)":'combo_name';
    const rows=db.prepare(`WITH logs AS MATERIALIZED (
      SELECT ${route} route,timestamp,tokens_in,tokens_out,model,provider,correlation_id,api_key_id,
        ${fields.has('connection_id')?'connection_id,':''}
        ${buyer?'buyer_cost_micro,':''}
        status,cache_source,request_type,method,path,usage_provenance,usage_evidence
      FROM call_logs WHERE timestamp>=? AND timestamp<? AND ${native?'api_key_id=?':'combo_name IS NOT NULL'}
        AND request_type IS NOT 'upstream_http_attempt' AND tokens_in>0 AND tokens_out>0
      ORDER BY timestamp LIMIT 97)
      SELECT l.*,(SELECT count(*) FROM (SELECT 1 FROM call_logs c WHERE c.correlation_id=l.correlation_id
          AND c.request_type IS NOT 'upstream_http_attempt' LIMIT 2)) uniqueCount
      ${ledger?`,r.amount_usd,r.usage_evidence cost_evidence,r.timestamp priced
      FROM logs l LEFT JOIN request_cost_ledger r ON r.request_id=l.correlation_id
        AND l.api_key_id=? AND r.api_key_id=l.api_key_id AND r.provider=l.provider AND r.model=l.model
        AND r.success=1 AND r.tokens_input=l.tokens_in AND r.tokens_output=l.tokens_out
        AND (SELECT count(*) FROM (SELECT 1 FROM request_cost_ledger q WHERE q.request_id=l.correlation_id LIMIT 2))=1`:' FROM logs l'}`)
      .all(iso(start-pad),iso(end+pad),...(native?[keys[0].id]:[]),...(ledger?[keys[0].id]:[]));
    const dense=()=>native?{version,recent,start,end,at:now,count:0,records:[],issue:'dense'}:null;
    if(rows.length>96)return dense();
    const records=[],estimates=[];
    const reported=text=>{
      if(text==null)return true;
      let e;
      try{e=JSON.parse(text)}catch{return false}
      return e?.input?.source==='reported'&&e?.output?.source==='reported'&&
        !Object.values(e).some(x=>x?.source==='estimated');
    };
    for(const r of rows){
      const at=Date.parse(r.timestamp);
      if(!valid(at)||iso(at)!==r.timestamp||!valid(r.tokens_in)||!valid(r.tokens_out)||
        typeof r.route!=='string'||!/^(?=.{1,128}$)(?:[a-z0-9._-]+\/@cf\/)?[a-z0-9_.:+/-]+$/i.test(r.route))return null;
      const row=[r.route,at,r.tokens_in,r.tokens_out];
      const model=r.provider+'/'+r.model;
      if(r.status===200&&r.method==='POST'&&/^\/(?:api\/)?v1\/chat\/completions$/.test(r.path)&&
        (r.request_type===null||r.request_type==='chat')&&r.cache_source==='upstream'&&
        r.usage_provenance==='reported'&&reported(r.usage_evidence)&&r.uniqueCount===1&&
        typeof r.correlation_id==='string'&&r.correlation_id.trim()&&
        /^[a-z0-9][a-z0-9._-]{0,62}\/(?:@cf\/)?[a-z0-9][a-z0-9._:+/-]{0,159}$/i.test(model)&&
        !['unknown','-'].includes(r.provider)&&!['unknown','-'].includes(r.model)){
        const receipt=snapshot?snapshot(r,at,pad,iso,reported):undefined;
        const usd=receipt?receipt.usd:r.amount_usd;
        const units=Math.round(usd*(native?1e10:1e9));
        // OmniRoute migration 20261123220943 stores the provider's raw
        // usage.buyer_cost_micro on the upstream log, NULL when absent.
        // Require explicit reported input/output, preserve integer precision
        // and prefer the usage snapshot (including an explicit zero).
        if(buyer&&receipt===undefined&&r.usage_evidence!=null&&valid(r.buyer_cost_micro)&&r.buyer_cost_micro<=1e10){
          row.push(model,r.buyer_cost_micro*10000,hash('lord-quote-v1/'+r.correlation_id),'provider');
        }else if(typeof usd==='number'&&usd>=0&&usd<=1e4&&(valid(units)||receipt&&usd===0)&&
          (receipt||reported(r.cost_evidence)&&Math.abs(Date.parse(r.priced)-at)<=pad)){
          row.push(model,units,hash('lord-quote-v1/'+r.correlation_id));
          if(native)row.push(receipt?.source??'ledger');
        }else if(estimate&&receipt===undefined&&r.amount_usd==null){
          // Keep the four-field ambiguity record intact for older readers.
          try{
            const quote=estimate(r,at,pad,iso,reported);
            if(quote)estimates.push([records.length,model,...quote]);
          }catch{/* Invalid optional cost evidence leaves the record unpriced. */}
        }
      }
      records.push(row);
    }
    const result={start,end,at:now,count:records.length,records,...(native?{version,recent}:{})};
    if(estimates.length&&JSON.stringify({...result,estimates}).length<=23000)result.estimates=estimates;
    if(estimate&&request.retainedEstimates===true){
      try{
        const retained=retainedLedger(db,keys[0].id,start,end,pad,iso,reported);
        if(retained.length&&JSON.stringify({...result,retained}).length<=23000)result.retained=retained;
      }catch{/* Optional archived estimates cannot block independent logical receipts. */}
    }
    return JSON.stringify(result).length<=23000?result:dense();
  }catch{return null}
}

// Continue only when the signed reply supplied the next archive lease.
// Each exchange has its own nonce. This path reads indexed telemetry only.
export async function sendHistory(db,secret,window,send=fetch){
  const started=Date.now();
  for(let index=0;window&&index<4;index++){
    const historical=historicalQuotes(db,window);
    if(!historical||historical.version!==2&&!historical.records.length)return;
    const more=historical.version===2&&!historical.recent&&index<3&&Date.now()-started<3000;
    const response=await exchange(secret,{historical,...(more?{continueScan:true}:{})},send).catch(()=>null);
    if(!more||response?.history?.version!==2||response.history.recent!==false)return;
    window=response.history;
  }
}

// Count observed combo attempts, never direct probes, semantic cache hits or
// the duplicate upstream HTTP telemetry rows. A truncated window is unknown.
export function trafficStats(db,now,all){
  try{
    if(!Number.isSafeInteger(now))return new Map();
    all??=labCatalog(db).all;
    const index=new Map();
    for(const [target,m] of all){
      const b=singleBinding(m),split=m.model.indexOf('/');
      if(!b||!b.id||!b.provider||!b.epoch||!Number.isSafeInteger(b.since)||split<1||
         ![b.provider,b.prefix].includes(m.model.slice(0,split))||
         (m.allowedConnectionIds?.length&&!m.allowedConnectionIds.includes(b.id)))continue;
      // Both full names and raw provider names occur in logs. A collision
      // between two target identities cannot be attributed to either.
      for(const model of [m.model,m.model.slice(split+1)]){
        const id=JSON.stringify([b.id,b.provider,model,b.epoch,b.since]);
        index.set(id,index.has(id)?null:target);
      }
    }
    if(!index.size)return new Map();
    const fields=columns(db,'call_logs'),routes=['chat','agent',...tasks.map(alias)];
    const rows=db.prepare(`WITH recent AS MATERIALIZED (
      SELECT connection_id,provider,model,status,timestamp,${fields.has('duration')?'duration':'0 AS duration'}
      FROM call_logs WHERE timestamp>? AND timestamp<=? AND combo_name IN (${routes.map(()=>'?')})
        ${fields.has('request_type')?'AND request_type IS NULL':''}
        ${fields.has('cache_source')?"AND cache_source='upstream'":''}
      LIMIT 50001)
      SELECT r.connection_id,r.provider,r.model,b.epoch,b.since,
        sum(status BETWEEN 200 AND 299) ok,sum(status BETWEEN 400 AND 599) failed,max(timestamp) latest
      FROM recent r JOIN lord_binding b ON b.id=r.connection_id
      WHERE (SELECT count(*) FROM recent)<=50000
        AND typeof(status)='integer' AND (status BETWEEN 200 AND 299 OR status BETWEEN 400 AND 599)
        AND timestamp=strftime('%Y-%m-%dT%H:%M:%fZ',timestamp)
        AND typeof(duration)='integer' AND duration>=0
        AND round(unixepoch(timestamp,'subsec')*1000)-duration>=b.since
      GROUP BY r.connection_id,r.provider,r.model,b.epoch,b.since LIMIT 1025`)
      .all(new Date(now-day).toISOString(),new Date(now).toISOString(),...routes);
    if(rows.length>1024)return new Map();
    const out=new Map();
    for(const row of rows){
      const target=index.get(JSON.stringify([row.connection_id,row.provider,row.model,row.epoch,row.since]));
      if(!target)continue;
      const prior=out.get(target),at=Date.parse(row.latest);
      if(!Number.isSafeInteger(at)||at<=now-day||at>now)return new Map();
      out.set(target,{ok:(prior?.ok??0)+row.ok,failed:(prior?.failed??0)+row.failed,last:Math.max(prior?.last??at,at)});
    }
    return out;
  }catch{return new Map()}
}

// Steps, account pins and backup positions remain in OmniRoute. Re-read
// both live and staged membership under the same lock as the change.
function visibleBindings(c,name,m){
  c.sourceRules??=new Map();
  if(!c.sourceRules.has(name)){
    const src=c.get(name);
    c.sourceRules.set(name,src.autoConfig??src.config?.auto??src.config??{});
  }
  const auto=c.sourceRules.get(name);
  if(m.disabled===true||m.enabled===false||m.isActive===false)return [];
  return (m[bindings]??[]).filter(b=>[b.provider,b.prefix].includes(m.model.split('/')[0])&&
    (!m.allowedConnectionIds?.length||m.allowedConnectionIds.includes(b.id))&&
    auto.accountPreferences?.[b.id]!=='excluded'&&
    (!auto.candidatePool?.length||auto.candidatePool.includes(b.provider)||auto.candidatePool.includes(b.prefix)));
}
function comboState(db,c){
  const held=db.prepare('SELECT target,steps,at FROM lord_paused_member ORDER BY target').all();
  const source=db.prepare("SELECT id,name,data FROM combos WHERE name IN ('chat','agent','lord-lab') ORDER BY name").all();
  return {held,token:hash(JSON.stringify([source,held,[...c.all.keys()].sort()]))};
}
function sourcesOf(c,target){
  return Object.keys(c.lists).filter(name=>c.lists[name].some(r=>key(r)===target));
}
function canPause(c,target){
  const names=sourcesOf(c,target);
  return names.length>0&&names.every(name=>{
    const alternatives=c.lists[name].filter(m=>key(m)!==target&&!excluded(m)&&visibleBindings(c,name,m).length);
    if(!alternatives.length)return false;
    return tasks.filter(k=>parents[k]===name).every(k=>alternatives.some(m=>{
      const source=visibleBindings(c,name,m);
      return visibleBindings(c,alias(k),m).some(b=>source.includes(b));
    }));
  });
}
function archived(db,c,item){
  const rows=json(item.steps);
  const viable=rows.every(({name,id,step})=>{
    if(!Object.hasOwn(c.lists,name)||db.prepare('SELECT id FROM combos WHERE name=?').get(name)?.id!==id)return false;
    bindModels([step],c.map);
    return key(step)===item.target&&!!singleBinding(step)&&visibleBindings(c,name,step).length===1&&
      !c.lists[name].some(m=>m.id===step.id||m.model.toLowerCase()===step.model.toLowerCase());
  });
  return {rows,viable};
}
function boundRoutes(m,b){
  const suffix=m.model.slice(m.model.indexOf('/')+1);
  return [...new Set([b.provider,b.prefix].filter(Boolean).map(p=>(p+'/'+suffix).toLowerCase()))];
}
// Report the channels the local evidence supports. The web process must
// independently check its tariffs and protected accounts. Repeat these local
// checks under the command's write lock instead of trusting a prior report.
function admissionChannels(db,lab,m,now){
  if(!lab.guard||!Array.isArray(lab.staged)||!m||excluded(m))return [];
  const {c,staged,queue}=lab,target=key(m),b=singleBinding(m);
  if(!b||explicitPin(m)!==b.id||m.allowedConnectionIds?.length>1||
     !m.model.includes('/')||[m.providerId,m.provider].some(id=>id!=null&&![b.provider,b.prefix].includes(id)))return [];
  const grant=db.prepare('SELECT chat,agent,until FROM lord_lab_grant WHERE target=? AND until>? AND signature='+
    '(SELECT '+signature('step')+' FROM (SELECT ? step))').get(target,now,JSON.stringify(m));
  const routes=boundRoutes(m,b);
  if(!grant||!fallbackOff(db)||globalFallback(db)!==false||routes.some(route=>onHold(db,route))||
     db.prepare('SELECT 1 FROM lord_lab_incident WHERE target=?').get(target))return [];
  const latest=db.prepare('SELECT * FROM lord_lab WHERE target=? ORDER BY started DESC,rowid DESC LIMIT 1').get(target);
  const rules=profile(db);
  if(!validPolicy(rules)||latest?.suite!==labVersion||latest.state!=='done'||latest.lease!==0||
     latest.started>latest.updated||![2,3].includes(latest.rounds)||
     latest.rounds<rules.rounds||latest.updated>now||latest.updated+rules.days*day!==grant.until)return [];
  const order=deployment(db);
  if(order?.target===target&&(order.run===latest.id||['queued','testing','budget'].includes(order.secondary)))return [];
  // Exactly one real staging step or one active source. Reject ambiguous
  // copies (including alias vs canonical provider) instead of guessing.
  const equivalent=r=>r?.kind==='model'&&typeof r.model==='string'&&routes.includes(r.model.toLowerCase());
  const matches=[...staged,...c.lists.chat,...c.lists.agent].filter(equivalent);
  if(matches.length!==1||matches[0]!==m)return [];
  const source=queue.has(target)?'lord-lab':sourcesOf(c,target)[0];
  if(!source||visibleBindings(c,source,m).length!==1)return [];
  const trials=json(latest.trials);
  if(!Array.isArray(trials)||trials.length!==latest.rounds*labKinds.length||trials.some((t,i)=>
     t?.kind!==labKinds[i%labKinds.length]||t.round!==Math.floor(i/labKinds.length)+1||
     !Number.isFinite(t.score)||t.score<0||t.score>1||t.priced!==0||t.nanoUSD!==0))return [];
  const grade=labSummary(trials,latest.rounds,rules);
  if(priceFor(db,m,b,now)!==undefined||capacityWindows(db,b,now).some(w=>w.percent<=0))return [];
  return ['chat','agent'].filter(name=>name!==source&&grant[name]===1&&grade[name+'Ok']&&
    visibleBindings(c,name,m).length===1&&tasks.filter(k=>parents[k]===name)
      .every(k=>visibleBindings(c,alias(k),m).length===1));
}
function admitMember(db,lab,target,name,now,blocked){
  const m=lab.all.get(target),b=m&&singleBinding(m);
  if(!b||!(blocked instanceof Set)||boundRoutes(m,b).some(route=>blocked.has(hash(route)))||blocked.has(hash(name))||
     tasks.some(k=>parents[k]===name&&blocked.has(hash(alias(k))))||
     !db.prepare('SELECT 1 FROM temp.lord_admit_ok WHERE target=? AND until>?').get(target,now)||
     !allowed(db,m,now)||!admissionChannels(db,lab,m,now).includes(name))throw Error('blocked');
  if(lab.queue.has(target)){
    // Keep the staging combo (and its gate) intact. Remove only this tested
    // step so it can later be paused, restored or admitted to the other pool.
    const src=lab.c.get('lord-lab'),index=lab.staged.indexOf(m);
    if(src.name!=='lord-lab'||index<0||!equal(src.models[index],m))throw Error('drift');
    src.models.splice(index,1);
    src.updatedAt=new Date(now).toISOString();
    if(db.prepare("UPDATE combos SET data=?,updated_at=? WHERE name='lord-lab'").run(JSON.stringify(src),src.updatedAt).changes!==1)
      throw Error('drift');
  }
  return {name,index:lab.c.lists[name].length,step:{...m,id:randomUUID()}};
}
export function applyComboChange(db,cmd,now=Date.now(),blocked){
  if(!uuid(cmd?.id)||!['suspend','restore','admitChat','admitAgent'].includes(cmd.action)||!Number.isSafeInteger(cmd.until)||
     cmd.until<=now||cmd.until>now+180000||![cmd.target,cmd.token].every(s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s)))return;
  return transaction(db,()=>{
    const prev=db.prepare('SELECT result FROM lord_combo_receipt WHERE id=?').get(cmd.id);
    if(prev)return prev.result;
    db.exec('SAVEPOINT member_edit');
    let result='changed';
    try{
      const lab=labCatalog(db),{c,all,queue}=lab,{token,held}=comboState(db,c),target=cmd.target;
      const item=held.find(h=>h.target===target),pause=cmd.action==='suspend';
      const destination=cmd.action==='admitChat'?'chat':cmd.action==='admitAgent'?'agent':null;
      if(cmd.token!==token||!destination&&queue.has(target)||!c.map)throw Error('drift');
      const edits=[];
      if(destination){
        if(item)throw Error('held');
        edits.push(admitMember(db,lab,target,destination,now,blocked));
      }else if(pause){
        if(item||held.length>=48||!all.has(target)||!singleBinding(all.get(target))||!canPause(c,target))throw Error('blocked');
        for(const name of sourcesOf(c,target)){
          const {id}=db.prepare('SELECT id FROM combos WHERE name=?').get(name);
          c.lists[name].forEach((step,index)=>{if(key(step)===target)edits.push({name,id,index,step})});
        }
        db.prepare('INSERT INTO lord_paused_member VALUES(?,?,?)').run(target,JSON.stringify(edits),now);
        db.prepare('DELETE FROM lord_eval_ok WHERE target=?').run(target);
        db.prepare("UPDATE lord_lab SET state='stopped',lease=0,updated=? WHERE target=? AND state IN ('running','queued')").run(now,target);
      }else{
        if(!item||all.has(target))throw Error('drift');
        const {rows,viable}=archived(db,c,item);
        if(!viable)throw Error('drift');
        edits.push(...rows);
        db.prepare('DELETE FROM lord_paused_member WHERE target=?').run(target);
      }
      const at=new Date(now).toISOString();
      for(const name of new Set(edits.map(e=>e.name))){
        const src=c.get(name);
        if(src.name!==name)throw Error('drift');
        if(pause)src.models=c.lists[name].filter(m=>key(m)!==target);
        else for(const edit of edits.filter(e=>e.name===name))src.models.splice(edit.index,0,edit.step);
        src.updatedAt=at;
        if(db.prepare('UPDATE combos SET data=?,updated_at=? WHERE name=?').run(JSON.stringify(src),at,name).changes!==1)throw Error('drift');
      }
      const next=catalog(db);
      if(next.all.has(target)===pause)throw Error('invalid');
      if(destination&&(!sourcesOf(next,target).includes(destination)||!usableMember(next,destination,all.get(target).model)))
        throw Error('drift');
      project(db,next,now);
      if(pause)for(const k of tasks){
        const steps=bindModels(next.get(alias(k)).models,next.map);
        if(steps.some(m=>m.kind==='model'&&key(m)===target))throw Error('projection');
        if(!edits.some(e=>e.name===parents[k]))continue;
        const remaining=steps.flatMap(m=>m.kind==='combo-ref'?next.lists[m.comboName]??[]:[m]);
        if(!remaining.some(m=>!excluded(m)&&visibleBindings(next,alias(k),m)
            .some(b=>visibleBindings(next,parents[k],m).includes(b))))throw Error('empty projection');
      }
    }catch{
      db.exec('ROLLBACK TO member_edit');
      result='rejected';
    }
    db.exec('RELEASE member_edit');
    db.prepare('DELETE FROM lord_combo_receipt WHERE at<?').run(now-day);
    db.prepare('INSERT INTO lord_combo_receipt VALUES(?,?,?)').run(cmd.id,result,now);
    return result;
  });
}

// Include connections outside Chat, Agent and staging. Only aggregate counts
// cross the signed channel. A configured account does not imply a free plan.
export function providerCensus(db){
  const c=columns(db,'provider_connections'),n=columns(db,'provider_nodes');
  if(!c.has('provider')||!c.has('is_active'))return;
  const join=n.has('id');
  const rows=db.prepare(`SELECT p.provider,p.is_active,
    ${join&&n.has('prefix')?'n.prefix':'NULL'} prefix,
    ${join&&n.has('base_url')?'n.base_url':'NULL'} endpoint,
    ${c.has('provider_specific_data')?"CASE WHEN json_valid(p.provider_specific_data) THEN json_extract(p.provider_specific_data,'$.baseUrl') END":'NULL'} base
    FROM provider_connections p ${join?'LEFT JOIN provider_nodes n ON n.id=p.provider':''}`).iterate();
  const counts=new Map();
  for(const r of rows){
    const endpoint=URL.parse(String(r.base||r.endpoint||''));
    const slug=String(r.prefix||r.provider||'').toLowerCase();
    const name=endpoint?.hostname==='api.cloudflare.com'&&/\/ai(?:\/|$)/.test(endpoint.pathname)||
      /^(?:cf|cloudflare|workers-ai|cloudflare-workers-ai)(?:$|[-_])/.test(slug)?'cloudflare':
      /^[a-z][a-z0-9-]{0,31}$/.test(slug)&&!/^sk-|[0-9a-f]{12}/.test(slug)?slug:'other';
    const item=counts.get(name)??{name,active:0,total:0};
    item.total++;
    if(r.is_active===1)item.active++;
    counts.set(name,item);
  }
  return [...counts.values()].sort((a,b)=>b.active-a.active||a.name.localeCompare(b.name)).slice(0,64);
}

export function labReport(db,now=Date.now()){
  const catalogState=labCatalog(db),{c,all,guard,queue,armed,staging}=catalogState;
  const traffic=trafficStats(db,now,all);
  const state=c.map?comboState(db,c):null;
  const recent=db.prepare('SELECT * FROM lord_lab WHERE target=? AND suite=? ORDER BY started DESC,rowid DESC LIMIT 1');
  const baseline=db.prepare("SELECT * FROM lord_lab WHERE target=? AND suite=? AND state='done' AND id<>? ORDER BY started DESC,rowid DESC LIMIT 1");
  const grants=db.prepare('SELECT chat,agent,until FROM lord_lab_grant WHERE target=? AND until>?');
  const candidates=[],rules=profile(db),ordered=stagedOrder(db,c,now);
  for(const [target,m] of all){
    const last=recent.get(target,labVersion),prior=last&&baseline.get(target,labVersion,last.id);
    const before=prior?labSummary(json(prior.trials),prior.rounds,rules):null;
    const grade=last?labSummary(json(last.trials),last.rounds,rules):null;
    if(last)grade.calls+=last.negotiation;
    const permit=grants.get(target,now);
    const activeSources=sourcesOf(c,target);
    const selected=singleBinding(m);
    const usable=activeSources.filter(name=>visibleBindings(c,name,m).length);
    let admit=[];
    if(permit&&selected&&guard)try{admit=admissionChannels(db,catalogState,m,now)}catch{/* incomplete local evidence */}
    candidates.push({target,model:m.model,...(ordered&&target===key(ordered)?{ordered:true,isolated:!!testPool(db,m)}:{}),...(m[bindings]?{bound:selected?.fingerprint??null,
        automatic:!!selected&&!explicitPin(m),usable,admit,connections:m[bindings].length,
        ...(traffic.has(target)?{traffic:traffic.get(target)}:{}),
        canPause:!!selected&&!queue.has(target)&&!state.held.some(h=>h.target===target)&&canPause(c,target),
        incident:!!db.prepare('SELECT 1 FROM lord_lab_incident WHERE target=?').get(target)}:{}),staged:queue.has(target),chat:c.lists.chat.some(x=>key(x)===target),
      agent:c.lists.agent.some(x=>key(x)===target),...(permit?{permit}:{}),
      ...(last?{run:{id:last.id,state:last.state,started:last.started,updated:last.updated,automatic:!!last.automatic,
        rounds:last.rounds,...grade,baseline:before?.score??null,change:grade.score!=null&&before?.score!=null?grade.score-before.score:null}}:{})});
  }
  // Preserve active, staged and recently completed runs within the telemetry limit.
  const active=r=>['queued','running'].includes(r.run?.state);
  candidates.sort((a,b)=>Number(active(b))-Number(active(a))||Number(b.staged)-Number(a.staged)||(b.run?.updated??0)-(a.run?.updated??0));
  const used=db.prepare("SELECT count(*) n FROM lord_budget WHERE at>?").get(now-day).n;
  const exceptions=db.prepare('SELECT kind FROM lord_lab_exceptions WHERE at>=?').all(now-600000).map(x=>x.kind);
  const holds=(state?.held??[]).map(item=>{
    const {rows,viable}=archived(db,c,item);
    return {target:item.target,at:item.at,model:rows[0].step.model,channels:[...new Set(rows.map(r=>r.name))],
      restorable:viable&&!all.has(item.target),conflict:all.has(item.target)};
  });
  const receipt=db.prepare('SELECT id,result FROM lord_combo_receipt ORDER BY at DESC,rowid DESC LIMIT 1').get();
  const rollout=state&&orderStatus(db,c,now);
  const lab={version:labVersion,...(rollout?{rollout}:{}),providers:providerCensus(db),...(state?{fallbackOff:fallbackOff(db),globalFallback:globalFallback(db),token:state.token,holds,receipt}:{}),guard,armed,staging,exceptions,at:now,rules,remaining:Math.max(0,rules.daily-used),costPerRound:Object.values(labLimits).reduce((a,b)=>a+b,0),total:candidates.length,
    candidates:candidates.slice(0,96)};
  while(lab.candidates.length&&Buffer.byteLength(JSON.stringify(lab))>90000)lab.candidates.pop();
  return lab;
}

// One reviewed deployment order. No incoming URL, account, name or arbitrary
// model parameter. The installation must authenticate both ends before use.
// A completed, refused or manually removed assignment cannot replay on restart.
export const routeOrder=Object.freeze({
  revision:1,existing:'openai/gpt-6-luna',native:'cloudflare-ai',
  candidate:'cf/@cf/qwen/qwen3.8-27b',
  requested:Date.parse('2026-12-31T15:12:00Z'),expires:Date.parse('2027-01-01T15:12:00Z')
});
const orderActive=now=>now>=routeOrder.requested&&now<routeOrder.expires;
// A separate operator instruction to requalify the one already measured
// connection. Never restart a later failure or refresh the original order.
const newQualificationAt=Date.parse('2026-12-31T23:12:00Z');
const fileReviewAt=Date.parse('2027-01-01T00:10:00Z');
const requalification=(db,row)=>db.prepare("SELECT *, 'invoice' reason FROM lord_lab_file_review WHERE revision=? AND target=?")
  .get(row.revision,row.target)??db.prepare('SELECT * FROM lord_lab_requalification WHERE revision=? AND target=?')
    .get(row.revision,row.target);
const orderedModel=(c,k,model)=>c.lists[k].filter(m=>m.model===model);
const usableMember=(c,k,model)=>orderedModel(c,k,model).some(m=>visibleBindings(c,k,m).length===1&&!!singleBinding(m));
const onHold=(db,model)=>db.prepare(`SELECT 1 FROM lord_paused_member p,json_each(p.steps) h
  WHERE lower(json_extract(h.value,'$.step.model'))=lower(?) LIMIT 1`).get(model);
function appendMember(db,c,m,name,now){
  const src=c.get(name);
  if(src.name!==name||!singleBinding(m)||excluded(m)||!visibleBindings(c,name,m).length||
     src.models.some(r=>r.model.toLowerCase()===m.model.toLowerCase())||onHold(db,m.model))throw Error('blocked');
  src.models.push({...m,id:randomUUID()});
  src.updatedAt=new Date(now).toISOString();
  if(db.prepare('UPDATE combos SET data=?,updated_at=? WHERE name=?').run(JSON.stringify(src),src.updatedAt,name).changes!==1)
    throw Error('drift');
  const next=catalog(db);
  if(!usableMember(next,name,m.model))throw Error('unverified');
  project(db,next,now);
}
function copyOrderedMember(db,blocked,now){
  const c=catalog(db),model=routeOrder.existing,source=orderedModel(c,'chat',model);
  if(onHold(db,model))return 'held';
  if(!source.length)return 'missing';
  if(source.length!==1||!singleBinding(source[0]))return 'ambiguous';
  if(!usableMember(c,'chat',model))return 'disabled';
  if(orderedModel(c,'agent',model).length)return usableMember(c,'agent',model)?'present':'disabled';
  if(blocked.has(modelHash(source[0]))||blocked.has(hash('agent'))||
      tasks.some(k=>parents[k]==='agent'&&blocked.has(hash(alias(k)))))return 'protected';
  if(db.prepare('SELECT 1 FROM lord_lab_incident WHERE target=?').get(key(source[0])))return 'incident';
  const {id,provider}=singleBinding(source[0]);
  // The credited assignment is a combo step. In OmniRoute 3.8.55 the direct
  // emergency handler requires !comboName. The global combo fallback still
  // applies, and must be off. No direct probe or change to global settings.
  if(provider!==model.split('/')[0])return 'provider-mismatch';
  if(globalFallback(db)!==false)return 'combo-fallback';
  if(columns(db,'provider_connections').has('provider_specific_data')&&
     db.prepare(`SELECT 1 FROM provider_connections WHERE id=? AND provider_specific_data IS NOT NULL AND provider_specific_data<>'' AND
       CASE WHEN json_valid(provider_specific_data) THEN coalesce(json_extract(provider_specific_data,'$.baseUrl'),'')<>'' ELSE 1 END`).get(id))return 'unverified';
  const [pinned]=bindModels([{...source[0],connectionId:id,allowedConnectionIds:[id]}],c.map);
  if(db.prepare('SELECT 1 FROM lord_lab_incident WHERE target=?').get(key(pinned)))return 'incident';
  appendMember(db,c,pinned,'agent',now);
  return 'added';
}
// The operator identified a previously connected, separate Workers Free
// account. Only that pre-existing generation is eligible. No new credential,
// activation, copied tariff, endpoint override or fallback is permitted.
function workersCandidate(db,c,now){
  const {native,candidate,requested}=routeOrder;
  if(onHold(db,candidate))return {state:'held'};
  if(!c.map)return {state:'unavailable'};
  const roster=providerCensus(db)?.find(p=>p.name==='cloudflare');
  if(!roster)return {state:'missing'};
  if(!roster.active)return {state:'disabled'};
  // Only enabled, built-in Workers AI accounts can be selected for a
  // native cf request. A disabled legacy record is not a second candidate.
  const matches=[...c.map.values()].filter(b=>[native,'cf'].includes(b.provider));
  if(!matches.length)return {state:'no-candidates'};
  if(matches.length!==1)return {state:'ambiguous'};
  const b=matches[0],pc=columns(db,'provider_connections');
  if(b.provider!==native||!b.since||b.since>requested||!pc.has('provider_specific_data'))return {state:'unverified'};
  const chat=orderedModel(c,'chat',candidate);
  if(chat.length>1||chat.length&&(!usableMember(c,'chat',candidate)||singleBinding(chat[0])?.id!==b.id||
    chat[0].allowedConnectionIds?.length>1))return {state:'profile-mismatch'};
  if(orderedModel(c,'agent',candidate).length)return {state:'present'};
  const evidence=db.prepare(`SELECT
   trim(json_extract(provider_specific_data,'$.accountId')) account,
   coalesce(json_extract(provider_specific_data,'$.plan'),'') plan,
   coalesce(json_extract(provider_specific_data,'$.baseUrl'),'') custom,
   ${pc.has('created_at')?'created_at':'NULL'} created,
   ${pc.has('name')?"lower(name)":"''"} label
   FROM provider_connections WHERE id=? AND json_valid(provider_specific_data)`).get(b.id);
  if(!evidence?.account||evidence.account.length<16||evidence.custom)return {state:'unverified'};
  const label=evidence.label||'';
  if(/\b(paid|pro|business|enterprise)\b/i.test(label)||
     evidence.plan&&!/^(?:workers[ _-]?)?free$/i.test(evidence.plan))return {state:'unverified'};
  const named=/\blord(?:[ _-]?ai)?\b/i.test(label);
  if(!evidence.plan){
    // The native editor only records the account ID. Resolve the separately
    // attested installation against BOTH accounts and the verified setup
    // interval. A name, past inference, or a quota counter alone cannot pass.
    const connected=Date.parse(evidence.created);
    const prior=pc.has('created_at')?db.prepare(`SELECT created_at created,
      CASE WHEN json_valid(provider_specific_data) THEN trim(json_extract(provider_specific_data,'$.accountId')) END account
      FROM provider_connections WHERE provider IN ('cloudflare-ai','cf') AND is_active=0`).all():[];
    const validId=id=>typeof id==='string'&&/^[0-9a-f]{32}$/i.test(id);
    const start=Date.parse('2026-12-23T02:08:32Z'),verified=Date.parse('2026-12-26T00:27:01Z');
    if(!named||!/\bfree\b/i.test(label)||!validId(evidence.account)||chat.length!==1||
       !Number.isFinite(connected)||connected<start||connected>verified||prior.length!==1||
       !validId(prior[0].account)||prior[0].account.toLowerCase()===evidence.account.toLowerCase()||
       !(Date.parse(prior[0].created)<start))return {state:'free-unverified'};
  }
  if(!named)return {state:'unverified'};
  const m={kind:'model',id:randomUUID(),model:candidate,providerId:native,connectionId:b.id,allowedConnectionIds:[b.id],weight:0};
  bindModels([m],c.map);
  if(!singleBinding(m)||globalFallback(db)!==false)return {state:'combo-fallback'};
  if(priceFor(db,m,b,now)!==undefined)return {state:'rate'};
  if(capacityWindows(db,b,now).some(r=>r.percent<=0))return {state:'exhausted'};
  for(const step of [...chat,m])if(db.prepare('SELECT 1 FROM lord_lab_incident WHERE target=?').get(key(step)))return {state:'incident'};
  if(!fallbackOff(db)&&!chat.length)return {state:'direct-fallback'};
  return {state:'queued',m};
}
const deployment=db=>db.prepare('SELECT * FROM lord_route_order WHERE revision=?').get(routeOrder.revision);
// Older builds could store an ordinary Agent grant despite a Chat-only
// deployment result. Grant rows have no run ID. Repair only when the latest
// run, credential generation, exact step signature and expiry all agree.
// Never create or renew a grant, change membership or replay a measurement.
function partialEvidence(db,order,now,agent){
  if(order?.secondary!=='partial'||!order.step||!order.run||!order.target)return;
  const grant=db.prepare('SELECT * FROM lord_lab_grant WHERE target=? AND chat=1 AND agent=? AND until>? AND signature='+
    '(SELECT CASE WHEN json_valid(step) THEN '+signature('step')+' END FROM (SELECT ? step))').get(order.target,agent,now,order.step);
  if(!grant)return;
  const run=db.prepare('SELECT * FROM lord_lab WHERE target=? ORDER BY started DESC,rowid DESC LIMIT 1').get(order.target);
  const fresh=requalification(db,order);
  if(run?.id!==order.run||run.suite!==labVersion||run.state!=='done'||run.lease!==0||run.automatic!==0||
     fresh&&(fresh.run!==run.id||run.started<fresh.opened)||
     ![2,3].includes(run.rounds)||run.started<routeOrder.requested||run.updated<run.started||
     run.updated>now||run.updated>=routeOrder.expires)return;
  let step,trials;
  try{step=json(order.step);trials=json(run.trials)}catch{return}
  if(step?.kind!=='model'||step.model!==routeOrder.candidate||step.providerId!==routeOrder.native||
     !step.connectionId||!equal(step.allowedConnectionIds,[step.connectionId]))return;
  bindModels([step],bindingMap(db,now,false));
  if(singleBinding(step)?.provider!==routeOrder.native||key(step)!==order.target)return;
  const rules=profile(db);
  if(!validPolicy(rules)||run.rounds<rules.rounds||run.updated+rules.days*day!==grant.until||
     !Array.isArray(trials)||trials.length!==run.rounds*labKinds.length||trials.some((t,i)=>
       t?.kind!==labKinds[i%labKinds.length]||t.round!==Math.floor(i/labKinds.length)+1||
       !Number.isFinite(t.score)||t.score<0||t.score>1||t.error||t.nanoUSD!==0||t.priced!==0))return;
  const grade=labSummary(trials,run.rounds,rules);
  if(!grade.chatOk||!grade.agentOk||orderedAgentPass(grade,rules))return;
  return {grant,run,trials,rules,fresh};
}
function tightenOrderedGrant(db,now){
  const order=deployment(db),evidence=partialEvidence(db,order,now,1);
  if(!evidence)return;
  const {grant}=evidence;
  db.prepare('UPDATE lord_lab_grant SET agent=0 WHERE target=? AND until=? AND chat=1 AND agent=1 AND signature=?')
    .run(order.target,grant.until,grant.signature);
}
function stagedOrder(db,c,now){
  const row=deployment(db);
  if(!row?.step||!orderActive(now)||!['queued','testing','budget'].includes(row.secondary))return;
  const m=json(row.step);
  bindModels([m],c.map);
  if(key(m)===row.target&&singleBinding(m)&&m.model===routeOrder.candidate&&!onHold(db,m.model))return m;
}
// An existing Chat candidate may need a dedicated priority combo because
// direct requests can be rerouted. No member or API key permission changes.
// Keep exact bytes so that cleanup never deletes an operator replacement.
function testPool(db,m){
  if(!m||m.model!==routeOrder.candidate)return;
  const row=db.prepare('SELECT p.* FROM lord_test_pool p JOIN combos c ON c.id=p.id AND c.name=p.name AND c.data=p.data WHERE p.target=?').get(key(m));
  if(!row)return;
  const d=json(row.data),b=singleBinding(m),step=d.models?.[0];
  if(!b||d.strategy!=='priority'||d.models.length!==1||step?.kind!=='model'||step.model!==m.model||
     step.providerId!==routeOrder.native||step.connectionId!==b.id||!equal(step.allowedConnectionIds,[b.id])||
     d.name!==row.name||d.id!==row.id||row.name!=='lord-test-'+row.id)return;
  return row.name;
}
function clearExpiredTestPools(db,now){
  const order=deployment(db);
  for(const row of db.prepare('SELECT * FROM lord_test_pool').all()){
    if(orderActive(now)&&order?.target===row.target&&['queued','testing','budget'].includes(order.secondary))continue;
    db.prepare('DELETE FROM combos WHERE id=? AND name=? AND data=?').run(row.id,row.name,row.data);
    db.prepare('DELETE FROM lord_test_pool WHERE target=?').run(row.target);
  }
}
function createTestPool(db,m,now){
  const id=randomUUID(),name='lord-test-'+id,stamp=new Date(now).toISOString();
  const rank=db.prepare('SELECT coalesce(max(sort_order),0)+1 AS n FROM combos').get().n;
  const data=JSON.stringify({id,name,strategy:'priority',models:[m],config:{
    maxRetries:0,maxSetRetries:0,maxGlobalAttempts:1,comboCooldownWaitEnabled:false,
    disableSessionStickiness:true,connectionAwareExpansion:false,hedging:false,healthCheckEnabled:false,
    shadowRouting:{enabled:false,targets:[]}},sortOrder:rank,createdAt:stamp,updatedAt:stamp});
  db.prepare('INSERT INTO lord_test_pool VALUES(?,?,?,?)').run(key(m),id,name,data);
  db.prepare('INSERT INTO combos(id,name,data,sort_order,created_at,updated_at,context_cache_protection) VALUES(?,?,?,?,?,?,1)')
    .run(id,name,data,rank,stamp,stamp);
  if(!testPool(db,m))throw Error('unverified');
}
export function qualificationRequest(db,job,opts,now=Date.now()){
  const order=deployment(db);
  if(!order?.target||order.target!==job.target||order.run!==job.id||order.secondary!=='testing'||
     !orderActive(now)||!job.id||!allowed(db,job.m,now,true))throw Error('unverified');
  const c=catalog(db),current=workersCandidate(db,c,now),fresh=requalification(db,order);
  if(fresh&&(fresh.run!==job.id||!usableMember(c,'chat',routeOrder.candidate)))throw Error('unverified');
  if(!current.m||key(current.m)!==order.target||!db.prepare("SELECT 1 FROM lord_lab WHERE id=? AND target=? AND state='running' AND lease=? AND lease>?")
    .get(job.id,job.target,job.lease,now))throw Error('unverified');
  const name=testPool(db,job.m);
  if(!name&&(fresh?.reason==='invoice'||!fallbackOff(db)))throw Error('unverified');
  const fields=columns(db,'api_keys');
  if(fields.has('forced_model')&&db.prepare("SELECT 1 FROM api_keys WHERE key_hash=? AND trim(coalesce(forced_model,''))<>''")
     .get(hash(process.env.CHAT_GATEWAY_KEY)))throw Error('unverified');
  const data=json(opts.body);
  if(data.model!==job.m.model||opts.headers['X-OmniRoute-Connection']!==singleBinding(job.m).id)throw Error('unverified');
  // A 502 alone cannot identify the cause. Give reasoning bounded
  // generation headroom. Distinguish this qualification from an identical
  // request body without changing the problem, answer or invocation cap.
  const independent=fresh&&job.kind==='reasoning';
  if(independent){
    if(data.max_tokens!==labReplyTokens||data.messages?.length!==1||data.messages[0].role!=='user'||
       typeof data.messages[0].content!=='string'||data.tools)throw Error('unverified');
    data.max_tokens=2*labReplyTokens;
    data.messages[0].content='Independent evaluation, round '+job.round+'. '+data.messages[0].content;
  }
  if(name)data.model=name;
  return {...opts,headers:{...opts.headers,...(name?{'X-Route-Model':name}:{}),
    ...(independent?{Connection:'close'}:{})},body:JSON.stringify(data)};
}
function protectedQualification(m,blocked){
  return boundRoutes(m,singleBinding(m)).some(route=>blocked.has(hash(route)))||
    blocked.has(hash('agent'))||blocked.has(hash('chat'))||tasks.some(k=>blocked.has(hash(alias(k))));
}
function prepareWorkers(db,blocked,now,isolate=false){
  const c=catalog(db),{state,m}=workersCandidate(db,c,now);
  if(!m)return {state};
  if(protectedQualification(m,blocked))return {state:'protected'};
  if(isolate||!fallbackOff(db))createTestPool(db,m,now);
  return {state,step:JSON.stringify(m),target:key(m)};
}
// A single ungraded, stateless HTTP failure may be measured once. This
// never replays a customer operation, tool trace, timeout, or scored answer.
function recheckFor(db,id){
  return db.prepare('SELECT * FROM lord_lab_recheck WHERE extra=?').get(id);
}
function recoverySource(db,item,now){
  const source=db.prepare("SELECT * FROM lord_lab WHERE id=? AND target=? AND state='done' AND suite=?").get(item.original,item.target,labVersion);
  if(!source||source.trials!==item.record||source.updated>now||source.rounds!==profile(db).rounds||
     source.updated<=now-day||!db.prepare('SELECT 1 FROM lord_lab_grant WHERE target=? AND until>?')
       .get(item.target,now))return;
  const list=json(source.trials);
  if(list.length!==source.rounds*labKinds.length||!list.every((t,i)=>
    t.kind===labKinds[i%labKinds.length]&&t.round===Math.floor(i/labKinds.length)+1&&
    t.priced===0&&t.nanoUSD===0&&(i===item.position?
      t.score===null&&t.calls===1&&['arabic','egyptian','reasoning','coding','json'].includes(t.kind)&&
        ['http-408','http-500','http-502','http-503','http-504'].includes(t.error):
      t.score===1&&!t.error)))return;
  return list;
}
function stageRecheck(db,row,blocked,now){
  if(!row.run||!row.target||!row.step||!profile(db).daily||
     db.prepare('SELECT 1 FROM lord_lab_recheck WHERE revision=?').get(row.revision))return;
  const source=db.prepare('SELECT id,trials FROM lord_lab WHERE target=? ORDER BY started DESC,rowid DESC LIMIT 1').get(row.target);
  if(!source||source.id!==row.run)return;
  const c=catalog(db);
  if(!usableMember(c,'chat',routeOrder.candidate)||orderedModel(c,'agent',routeOrder.candidate).length)return;
  const position=json(source.trials).findIndex(t=>t.score===null);
  if(position<0||!recoverySource(db,{position,original:source.id,target:row.target,record:source.trials},now))return;
  const prepared=prepareWorkers(db,blocked,now);
  if(prepared.target!==row.target)throw Error('binding changed');
  db.prepare('INSERT INTO lord_lab_recheck VALUES(?,?,?,?,?,?,?)')
    .run(row.revision,source.id,randomUUID(),row.target,position,source.trials,now);
  db.prepare('DELETE FROM lord_eval_ok WHERE target=?').run(row.target);
  db.prepare("UPDATE lord_route_order SET run=NULL,secondary='queued' WHERE revision=?").run(row.revision);
}
// This instruction requests an entirely fresh qualification, not another
// supplemental attempt. It is bound to the exact failed run and generation,
// including when the last measurement was a failed supplemental check.
function stageFreshQualification(db,row,blocked,now){
  if(!row.run||!row.target||!row.step||now<newQualificationAt)return false;
  if(requalification(db,row))return true;
  const previous=db.prepare('SELECT * FROM lord_lab WHERE target=? ORDER BY started DESC,rowid DESC LIMIT 1').get(row.target);
  if(!previous||previous.id!==row.run||previous.state!=='done'||previous.suite!==labVersion||
     previous.lease!==0||previous.rounds!==2||previous.started<routeOrder.requested||
     previous.updated<previous.started||previous.updated>=newQualificationAt)return false;
  const trials=json(previous.trials);
  if(!Array.isArray(trials)||trials.length!==previous.rounds*labKinds.length)return false;
  const issues=trials.filter(t=>t.score!==1);
  const extra=recheckFor(db,previous.id);
  if(issues.length!==1||issues[0].kind!=='reasoning'||issues[0].round!==2||issues[0].score!==null||
     issues[0].calls!==1||issues[0].error!=='http-502'||extra?.revision!==row.revision||extra.target!==row.target)return false;
  const original=recoverySource(db,extra,now);
  if(!original||trials[extra.position]!==issues[0]||original[extra.position].error!=='http-502'||
     trials.some((t,i)=>i!==extra.position&&!equal(t,original[i])))return true;
  if(trials.some((t,i)=>t.kind!==labKinds[i%labKinds.length]||t.round!==Math.floor(i/labKinds.length)+1||
     t.priced!==0||t.nanoUSD!==0||t.score===1&&t.error))return true;
  const c=catalog(db);
  if(!usableMember(c,'chat',routeOrder.candidate)||orderedModel(c,'agent',routeOrder.candidate).length)return true;
  const prepared=prepareWorkers(db,blocked,now);
  if(prepared.target!==row.target)throw Error('binding changed');
  db.prepare('INSERT INTO lord_lab_requalification VALUES(?,?,?,?,?,?)')
    .run(row.revision,row.run,row.target,randomUUID(),issues[0].error,now);
  db.prepare('DELETE FROM lord_eval_ok WHERE target=?').run(row.target);
  db.prepare('DELETE FROM lord_lab_grant WHERE target=?').run(row.target);
  db.prepare("UPDATE lord_route_order SET step=?,run=NULL,secondary='queued' WHERE revision=?").run(prepared.step,row.revision);
  return true;
}
// A new operator request after a fully scored Chat-only decision. Preserve
// the original, supplemental and full-run records. Only the identified
// pre-request run can be the parent of one new, independent full suite.
function stageFileReview(db,row,blocked,now){
  if(now<fileReviewAt)return;
  const evidence=partialEvidence(db,row,now,0);
  if(!evidence)return;
  const {run,trials,rules,fresh}=evidence;
  if(fresh?.reason!=='http-502'||fresh.opened<newQualificationAt||run.updated>=fileReviewAt||
     !rules.daily||rules.rounds!==2||run.rounds!==2)return;
  const issues=trials.filter(t=>t.score!==1);
  if(issues.length!==1||issues[0].kind!=='invoice'||issues[0].round!==1||issues[0].score!==0)return;
  const c=catalog(db);
  if(!usableMember(c,'chat',routeOrder.candidate)||orderedModel(c,'agent',routeOrder.candidate).length)return;
  const prepared=prepareWorkers(db,blocked,now,true);
  if(prepared.target!==row.target)throw Error('binding changed');
  db.prepare('INSERT INTO lord_lab_file_review VALUES(?,?,?,?,?)')
    .run(row.revision,run.id,row.target,randomUUID(),now);
  db.prepare('DELETE FROM lord_eval_ok WHERE target=?').run(row.target);
  db.prepare('DELETE FROM lord_lab_grant WHERE target=?').run(row.target);
  db.prepare("UPDATE lord_route_order SET step=?,run=NULL,secondary='queued' WHERE revision=?").run(prepared.step,row.revision);
}
function advanceWorkers(db,row,blocked,now){
  const set=state=>{
    if(!['queued','testing','budget'].includes(state)){
      db.prepare('DELETE FROM lord_eval_ok WHERE target=?').run(row.target);
      db.prepare("UPDATE lord_lab SET state='stopped',lease=0,updated=? WHERE id=? AND state IN ('queued','running')").run(now,row.run);
    }
    db.prepare('UPDATE lord_route_order SET secondary=? WHERE revision=?').run(state,row.revision);
    clearExpiredTestPools(db,now);
  };
  const c=catalog(db),m=stagedOrder(db,c,now),fresh=requalification(db,row);
  if(!m||protectedQualification(m,blocked)||key(workersCandidate(db,c,now).m??{model:''})!==row.target)return set('blocked');
  const rules=profile(db);
  if(fresh){
    if(!usableMember(c,'chat',m.model)||row.run&&row.run!==fresh.run)return set('blocked');
    if(!row.run){
      const required=rules.rounds*Object.values(labLimits).reduce((n,k)=>n+k,0);
      const used=db.prepare('SELECT count(*) n FROM lord_budget WHERE at>?').get(now-day).n;
      if(rules.daily-used<required)return set('budget');
    }
  }
  if(!allowed(db,m,now,true))return set(row.run?'blocked':'queued');
  if(!row.run){
    if(!rules.daily)return set('budget');
    const extra=!fresh&&db.prepare('SELECT * FROM lord_lab_recheck WHERE revision=? AND target=?').get(row.revision,row.target);
    if(extra&&!recoverySource(db,extra,now))return set('blocked');
    const id=fresh?.run??extra?.extra??randomUUID();
    if(!db.prepare("INSERT OR IGNORE INTO lord_lab(id,target,suite,rounds,started,updated,state) VALUES(?,?,?,?,?,?,'queued')")
      .run(id,row.target,labVersion,rules.rounds,now,now).changes)return set('blocked');
    db.prepare("UPDATE lord_route_order SET run=?,secondary='testing' WHERE revision=?").run(id,row.revision);
    return;
  }
  const run=db.prepare('SELECT * FROM lord_lab WHERE id=? AND target=?').get(row.run,row.target);
  if(!run||run.state==='stopped')return set('blocked');
  const trials=json(run.trials);
  if(trials.some(t=>t.priced>0||['not-provisioned','identity','removed','unverified','stopped'].includes(t.error)))return set('blocked');
  const error=trials.find(t=>/^http-(400|401|403|404|429)$/.test(t.error??''));
  if(error)return set(error.error);
  if(run.state!=='done')return set('testing');
  const recovery=recheckFor(db,run.id);
  if(recovery&&(!recoverySource(db,recovery,now)||trials[recovery.position]?.score!==1||
      trials[recovery.position]?.error))return set('failed');
  const grade=labSummary(trials,run.rounds,rules);
  const grant=db.prepare('SELECT * FROM lord_lab_grant WHERE target=? AND until>?').get(row.target,now);
  if(!grant||run.rounds<rules.rounds)return set('gated');
  if(fresh){
    if(run.suite!==labVersion||run.updated+rules.days*day!==grant.until||
       run.lease||run.started<fresh.opened||run.updated>now)return set('gated');
    if(grade.graded!==run.rounds*labKinds.length||trials.some((t,i)=>t.error||t.nanoUSD!==0||
      t.priced!==0||t.kind!==labKinds[i%labKinds.length]||t.round!==Math.floor(i/labKinds.length)+1))return set('failed');
  }
  // Check both axes independently. Incomplete tool traces do not count as
  // successful agent qualification. No blanket promotion or emergency route.
  const channels=[];
  if(grant.chat&&grade.chatOk&&grade.chat!=null)channels.push('chat');
  if(grant.agent&&orderedAgentPass(grade,rules))channels.push('agent');
  for(const name of channels){
    if(blocked.has(hash(name))||tasks.some(k=>parents[k]===name&&blocked.has(hash(alias(k)))))throw Error('blocked');
    const current=catalog(db);
    if(name==='chat'&&usableMember(current,name,m.model))continue;
    appendMember(db,current,m,name,now);
  }
  set(channels.length===2?'passed':channels.length?'partial':'failed');
}
function checkRequestedRoutes(db,blocked,now){
    let primary,secondary;
    db.exec('SAVEPOINT extend');
    try{primary=copyOrderedMember(db,blocked,now)}
    catch(e){db.exec('ROLLBACK TO extend');primary=e.message.includes('Benchmark Lab')?'gated':'rejected'}
    db.exec('RELEASE extend');
    db.exec('SAVEPOINT isolated_test');
    try{secondary=prepareWorkers(db,blocked,now)}catch{db.exec('ROLLBACK TO isolated_test');secondary={state:'unavailable'}}
    db.exec('RELEASE isolated_test');
    return {primary,secondary};
}
export function applyRouteOrder(db,blocked,now=Date.now()){
  if(!(blocked instanceof Set)||!orderActive(now))return;
  transaction(db,()=>{
    const prior=deployment(db);
    if(prior){
      // Re-evaluate only the previously observed refusal, once. Never
      // retry a run, successful change, suspension, or administrator rollback.
      if(prior.primaryStatus==='blocked'&&prior.secondary==='ambiguous'&&!prior.run&&!prior.step&&!prior.target&&
         db.prepare('INSERT OR IGNORE INTO lord_order_review VALUES(?,?,?,?)')
          .run(prior.revision,now,prior.primaryStatus,prior.secondary).changes){
        const {primary,secondary}=checkRequestedRoutes(db,blocked,now);
        db.prepare('UPDATE lord_route_order SET primaryStatus=?,secondary=?,step=?,target=? WHERE revision=?')
          .run(primary,secondary.state,secondary.step??null,secondary.target??null,prior.revision);
        return;
      }
      if(prior.secondary==='failed'){
        db.exec('SAVEPOINT measure_gap');
        try{if(!stageFreshQualification(db,prior,blocked,now))stageRecheck(db,prior,blocked,now)}
        catch{db.exec('ROLLBACK TO measure_gap')}
        db.exec('RELEASE measure_gap');
        return;
      }
      if(prior.secondary==='partial'){
        db.exec('SAVEPOINT file_review');
        try{stageFileReview(db,prior,blocked,now)}
        catch{db.exec('ROLLBACK TO file_review')}
        db.exec('RELEASE file_review');
        return;
      }
      if(prior.step&&['queued','testing','budget'].includes(prior.secondary)){
        try{
          db.exec('SAVEPOINT qualify');
          advanceWorkers(db,prior,blocked,now);
          db.exec('RELEASE qualify');
        }catch{
          db.exec('ROLLBACK TO qualify; RELEASE qualify');
          db.prepare('DELETE FROM lord_eval_ok WHERE target=?').run(prior.target);
          db.prepare("UPDATE lord_route_order SET secondary='rejected' WHERE revision=?").run(prior.revision);
        }
      }
      return;
    }
    const {primary,secondary}=checkRequestedRoutes(db,blocked,now);
    db.prepare('INSERT INTO lord_route_order(revision,primaryStatus,secondary,step,target,created) VALUES(?,?,?,?,?,?)')
      .run(routeOrder.revision,primary,secondary.state,secondary.step??null,secondary.target??null,now);
  });
}
function orderStatus(db,c,now){
  const row=deployment(db);
  if(!row)return;
  const {existing,candidate}=routeOrder;
  const run=row.run&&db.prepare('SELECT trials,state FROM lord_lab WHERE id=?').get(row.run);
  const fresh=requalification(db,row);
  const extra=!fresh&&db.prepare('SELECT * FROM lord_lab_recheck WHERE revision=? AND target=?').get(row.revision,row.target);
  const initial=extra?json(extra.record):null;
  const done=run?.state==='done';
  const trials=initial&&!done?initial:run?json(run.trials):[];
  const gap=initial?.[extra?.position];
  const recheck=gap?{kind:gap.kind,round:gap.round,reason:gap.error,originalTrials:initial.length,
    originalGraded:initial.length-1,originalPassed:initial.length-1,state:done?'completed':
    orderActive(now)&&['testing','queued','budget'].includes(row.secondary)?'pending':'stopped'}:null;
  // Retain the reason for a shortfall after the ephemeral member leaves
  // staging. Do not carry model content, usage, IDs or exceptions over.
  const summary=run||initial?{
    ...(recheck?{recheck}:{}),
    graded:trials.filter(t=>Number.isFinite(t.score)).length,
    issues:trials.filter(t=>t.score!==1).map(t=>({kind:t.kind,round:t.round,
      reason:Number.isFinite(t.score)?'answer':t.error??'missing'}))
  }:{};
  return {...summary,revision:row.revision,primary:row.primaryStatus,secondary:!orderActive(now)&&['testing','queued'].includes(row.secondary)?'blocked':row.secondary,
    chat:usableMember(c,'chat',existing),agent:usableMember(c,'agent',existing),
    secondaryChat:usableMember(c,'chat',candidate),secondaryAgent:usableMember(c,'agent',candidate),
    trials:trials.length,passed:trials.filter(t=>t.score===1).length};
}

async function main(){
  if(!process.env.CHAT_GATEWAY_KEY||process.env.DATA_DIR!=='/app/data')throw Error('environment');
  const db=new DatabaseSync('/app/data/storage.sqlite',{timeout:5000});
  init(db);
  const secret=process.env.CHAT_GATEWAY_KEY;
  let blocked,rules,facts;
  try{
    if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='lord_retirement'").get()){
      await exchange(secret,null); // verify the private deployment before migration
      retire(db);
    }
    const lab=labReport(db),evidence=routerReceipts(db);
    facts=evidence?.facts;
    const targets=connectionInventory(db),benchmarks=benchmarkReport(db);
    const reply=await exchange(secret,{...audit(db),orderVersion:routeOrder.revision,historyVersion:2,
      gatewaySpend:gatewaySpend(db,Date.now(),gatewayModelLabels(targets,benchmarks)),benchmarks,evidence,targets,lab});
    liveScores=feedbackMap(reply.feedback);
    if(!Array.isArray(reply.lab)||typeof reply.armLab!=='boolean'||!Array.isArray(reply.protected)||
      !reply.protected.every(v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)))throw Error('policy unavailable');
    blocked=new Set(reply.protected);
    rules=reply.rules;
    if(!validPolicy(rules)||!Array.isArray(reply.permits)||!columns(db,'lord_binding').size)throw Error('missing policy');
    syncLab(db,reply.lab,Date.now(),reply.armLab,blocked,rules,reply.permits);
    if(reply.change)applyComboChange(db,reply.change,Date.now(),blocked);
    if(reply.orderVersion===routeOrder.revision){
      try{
        applyRouteOrder(db,blocked);
        // Send a fresh signed inventory after the local transaction. This
        // second packet neither replays commands nor claims a history lease.
        const next=labReport(db);
        if(JSON.stringify(lab.rollout)!==JSON.stringify(next.rollout))
          await exchange(secret,{...audit(db),benchmarks:benchmarkReport(db),evidence:{facts},
            targets:connectionInventory(db),lab:next}).catch(()=>{});
      }catch{console.warn('Local route change unavailable')}
    }
    for(const window of [reply.recent,reply.history])if(window)
      await sendHistory(db,secret,window);
  }catch{
    console.warn('Audit or quota policy unavailable, skipping evaluation calls');
    db.close();return;
  }
  const start=Date.now();
  const checked=job=>(url,opts)=>{
    const {c,all}=labCatalog(db),current=all.get(job.target);
    const pools=sourcesOf(c,job.target);
    if(pools.length&&!pools.some(name=>visibleBindings(c,name,current).length))throw Error('unverified');
    const now=Date.now(),b=current&&singleBinding(current);
    const scoped=!!job.id&&deployment(db)?.run===job.id;
    if(!allowed(db,current,now,scoped)||!b||opts.headers['X-OmniRoute-Connection']!==b.id||priceFor(db,current,b,now)!==undefined||
      capacityWindows(db,b,now).some(r=>r.percent<=0))throw Error('unverified');
    if(scoped)opts=qualificationRequest(db,job,opts,now);
    return fetch(url,opts).then(async response=>{
      const h=name=>response.headers.get('x-omniroute-'+name);
      if(scoped&&opts.headers['X-Route-Model']&&response.ok&&(!h('combo-trace')||!h('model')||/^hit$/i.test(h('cache'))||
            h('selected-connection-id')!==b.id||!['cf','cloudflare-ai'].includes(h('provider')?.toLowerCase()))||
          Number(h('response-cost'))>0||h('connection')&&h('connection')!==b.id||
          h('selected-connection-id')&&h('selected-connection-id')!==b.id||
          Number(h('fallback-attempts'))>0||fallbackUsed(h('emergency-fallback'))){
        db.prepare('DELETE FROM lord_eval_ok WHERE target=?').run(job.target);
        db.prepare('INSERT OR REPLACE INTO lord_lab_incident VALUES(?,?)').run(job.target,now);
        await response.body?.cancel();
        throw Error('unverified');
      }
      return response;
    });
  };
  async function worker(lab=false){
    while(Date.now()-start<95000){
      const trial=lab&&reserveLab(db,Date.now(),blocked);
      if(trial){
        const answer=await labAttempt(trial.m,trial.kind,trial.round,checked(trial),trial.identity);
        finishLab(db,trial,answer);
        if(deployment(db)?.run===trial.id){
          try{
            applyRouteOrder(db,blocked);
            if(answer.error||deployment(db).secondary!=='testing'){
              await exchange(secret,{...audit(db),benchmarks:benchmarkReport(db),evidence:{facts},targets:connectionInventory(db),lab:labReport(db)}).catch(()=>{});
            }
          }catch{console.warn('Qualification unresolved')}
        }
        await sleep(rules.pauseMs);
        continue;
      }
      const job=reserve(db,Date.now(),liveScores,blocked);
      if(!job)return;
      if(excluded(job.m)){finish(db,job,null,"retired");continue}
      let result,status;
      try{result=await measure(job.m,job.kind,11+Math.floor(Date.now()/day)%65,checked(job),job.identity)}
      catch(e){status=/^(http-\d+|unverified|identity|not-provisioned)$/.test(e.message)?e.message:e.name==='TimeoutError'?'timeout':'transport'}
      if(finish(db,job,result,status))console.log(job.target.slice(0,8),job.kind,result?.score??status,result?.ms??'');
      await sleep(rules.pauseMs);
    }
  }
  await Promise.all([worker(true),worker(),worker()]);
  db.close();
}
if(process.argv[1]==='-')main().catch(e=>{console.error('evaluation stopped',e.code??'configuration');process.exitCode=1});
