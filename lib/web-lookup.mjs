// The public web process only dispatches bounded lookups to the owner's
// isolated research role. It never resolves or fetches a supplied URL.
import {parallelSearch} from './parallel-search.mjs';
import {sources} from './work-research.mjs';
import {readPolicy} from './operations.mjs';
const fail=(status=400,code='invalid')=>{throw Object.assign(Error(code),{status,code})};
const plain=(v,max)=>typeof v==='string'&&v.length<=max&&v.isWellFormed()&&!/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(v);
const exact=(o,fields)=>!!o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===fields.length&&fields.every(f=>Object.hasOwn(o,f));
function publicPage(value){
  if(!plain(value,700)||!/^https:\/\//i.test(value)||/[\s\\#@]/u.test(value))return null;
  const u=URL.parse(value);
  if(!u||u.port||u.username||u.password||u.href.length>700||u.hostname.length>253||
    !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(u.hostname)||
    /(^|\.)(localhost|localdomain|local|internal|arpa|lan|corp|home|private|intranet|onion|alt|invalid|test|example|lordai\.net)$/.test(u.hostname)||
    [...u.searchParams.keys()].some(k=>/token|pass|auth|code|key|secret|session|sig(nature)?|credential/i.test(k)))return null;
  return u.href;
}
export function validLookupRequest(d){
  if(!exact(d,['action','role','query'])||d.role!=='research'||!plain(d.query,700)||
    !d.query||d.query.trim()!==d.query||/[\n\t]/.test(d.query))return false;
  if(d.action==='research.fetch')return publicPage(d.query)===d.query;
  if(d.action==='research.xcheck')return d.query==='status';
  return ['research.x','research.web'].includes(d.action)&&d.query.length<=250;
}
export function lookupResult(d,raw){
  const unavailable=()=>fail(502,'unverified');
  if(d.action==='research.xcheck'||(d.action==='research.x'&&raw?.configured===false)){
    if(typeof raw?.configured!=='boolean')unavailable();
    return {configured:raw.configured};
  }
  if(d.action==='research.web'){
    if(!Array.isArray(raw?.items)||raw.items.length>10)unavailable();
    const items=[],seen=new Set();
    for(const row of raw.items){
      const url=publicPage(row?.url);
      if(!url||seen.has(url)||!plain(row.title,180)||!row.title.trim()||!plain(row.text,600)||!plain(row.date,30))continue;
      seen.add(url);items.push({url,title:row.title,text:row.text,date:row.date});
    }
    return {items};
  }
  if(!plain(raw?.text,9000)||!raw.text.trim()||typeof raw.truncated!=='boolean')unavailable();
  const {text,truncated}=raw;
  if(d.action==='research.fetch'&&d.query===raw.url&&publicPage(raw.url)&&plain(raw.title,180))
    return {url:d.query,title:raw.title,text,truncated};
  if(d.action==='research.x'&&Array.isArray(raw.urls)&&raw.urls.length<=10){
    const urls=raw.urls.map(publicPage).filter(url=>url&&/(^|\.)(x\.com|twitter\.com)$/.test(new URL(url).hostname));
    return {text,truncated,urls:[...new Set(urls)]};
  }
  unavailable();
}
// Remember only a random confirmation ID, never the query or result. Keep
// receipts across UTC rollovers for the full lifetime of a seven-day login.
function reserveX(db,owner,request,allowed){
  const now=Date.now(),day=new Date(now).toISOString().slice(0,10);
  db.exec(`CREATE TABLE IF NOT EXISTS x_lookup_calls(owner TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, day TEXT NOT NULL, calls INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS x_lookup_confirmations(owner TEXT REFERENCES users(id) ON DELETE CASCADE, request TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY(owner,request))`);
  db.exec('BEGIN IMMEDIATE');
  try{
    // A plan switch in another worker can commit while acquiring the lock.
    if(!allowed())fail(403,'service_disabled');
    // Older open tabs send explicit consent without an ID. They still share
    // the same owner limit and must not bypass the counter during an upgrade.
    if(request){
      db.prepare('DELETE FROM x_lookup_confirmations WHERE owner=? AND created<?').run(owner,now-7*86400000);
      const receipt=db.prepare('INSERT INTO x_lookup_confirmations VALUES(?,?,?) ON CONFLICT(owner,request) DO NOTHING').run(owner,request,now);
      if(receipt.changes!==1)fail(409,'x_duplicate');
    }
    const hit=db.prepare(`INSERT INTO x_lookup_calls(owner,day,calls) VALUES(?,?,1)
      ON CONFLICT(owner) DO UPDATE SET day=excluded.day,calls=CASE WHEN day=excluded.day THEN calls+1 ELSE 1 END
      WHERE day<excluded.day OR (day=excluded.day AND calls<5)`).run(owner,day);
    if(hit.changes!==1)fail(429,'x_limit');
    db.exec('COMMIT');
    return day;
  }catch(e){db.exec('ROLLBACK');throw e}
}
export async function lookup(db,engine,user,d,valid,transport=fetch){
  const x=d.mode==='x';
  const fields=['action','mode','query'];
  if(x)fields.push('consent');
  if(x&&Object.hasOwn(d,'request')){
    if(typeof d.request!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(d.request))fail();
    fields.push('request');
  }
  if(!exact(d,fields)||d.action!=='lookup'||
    !['web','fetch','x','xcheck'].includes(d.mode)||typeof d.query!=='string'||x&&d.consent!==true)fail();
  const data={role:'research',action:'research.'+d.mode,query:d.mode==='fetch'?publicPage(d.query.trim()):d.query.trim()};
  if(!validLookupRequest(data))fail();
  const check=()=>{
    if(!valid()||!engine.canUse(user.id,'research')||!engine.canUse(user.id,'webSearch'))fail(403,'forbidden');
  };
  check();
  let reserved;
  const allowedX=()=>engine.allowsMeteredResearch(user)===true;
  if(x){
    // Never silently bill a model account. The operator supplies a distinct,
    // owner-specific credential and the owner confirms every provider call.
    if(!allowedX())fail(403,'service_disabled');
    const availability=await engine.request(user,{role:'research',action:'research.xcheck',query:'status'},'lookup',valid);
    check();
    if(!availability.configured)return {configured:false};
    if(!allowedX())fail(403,'service_disabled');
  }
  let r;
  try{
    r=await engine.request(user,data,'lookup',valid,x?()=>{reserved=reserveX(db,user.id,d.request,allowedX)}:undefined);
  }catch(error){
    // A missing optional gateway provider may fall back to the same
    // explicitly selected service. Never retry a denied, paused or busy call.
    if(data.action!=='research.web'||error.status!==502)throw error;
  }
  // The broker checks the owner's key again before launching a workspace.
  // Only this explicit no-dispatch response releases an attempt. A timeout
  // might already have cost the owner money. Never retry or forget the ID.
  if(x&&r?.configured===false)
    db.prepare('UPDATE x_lookup_calls SET calls=calls-1 WHERE owner=? AND day=? AND calls>0').run(user.id,reserved);
  check();
  if(data.action!=='research.web')return r;
  if(r?.items?.length)return {...r,via:'gateway'};
  const allowed=()=>valid()&&engine.canUse(user.id,'webSearch')&&engine.canUse(user.id,'research')&&
    !readPolicy(db).paused&&!db.prepare("SELECT 1 FROM agent_jobs WHERE owner=? AND state IN ('queued','running')").get(user.id);
  if(!allowed())fail(403,'forbidden');
  let rows;
  try{rows=await parallelSearch(data.query,transport,allowed)}
  catch{check();fail(503,'no_sources')}
  if(!allowed())fail(403,'forbidden');
  const items=sources(rows).filter(row=>publicPage(row.url));
  return {items,via:'platform'};
}
