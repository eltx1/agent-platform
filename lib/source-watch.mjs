import {randomUUID} from 'node:crypto';
import {validLookupRequest,lookup} from './web-lookup.mjs';
import {runtimeFor} from './runtime-policy.mjs';
import {membershipFor} from './platform.mjs';
const fail=(status=400,code='invalid')=>{throw Object.assign(Error(code),{status,code})};
const norm=x=>x.normalize('NFKC').replace(/[\s\u200b\u200e\u200f]+/gu,' ').trim().toLowerCase();
export function passages(text,topic){
 const terms=norm(topic).split(' ').filter(Boolean);
 const pieces=text.slice(0,24000).split(/\n+|(?<=[.!?؟؛])\s+/u)
   .map(norm).filter(t=>t&&(!terms.length||terms.every(w=>t.includes(w))));
 return [...new Set(pieces)].sort();
}
// Numbers mode ignores copy edits around the same sequence of values.
// Keep familiar scales and units, so a currency change isn't suppressed.
function figures(line){
 const clean=line.replace(/[٠-٩۰-۹]/gu,c=>String(c.charCodeAt(0)&15)).replace(/٫/gu,'.')
  .replace(/(\d)[,٬](?=\d{3}(?:\D|$))/gu,'$1').replace(/٪/gu,'%');
 return (clean.match(/[$€£]?\s*[+-]?\d+(?:\.\d+)?(?:\s*(?:million|billion|thousand|مليون|مليار|ألف))?(?:\s*(?:%|usd|eur|egp|gbp|gb|kg|جنيه|دولار|يورو|كجم))?/gu)??[])
  .map(value=>value.replace(/\s+/gu,'')).join('|');
}
function indexPassages(lines,mode){
 const result=new Map();
 for(const line of lines){
  const key=mode==='numbers'?figures(line):line;
  if(key&&!result.has(key))result.set(key,line);
 }
 return result;
}
function difference(current,before){
 return [...current].filter(([key])=>!before.has(key)).map(([,line])=>line);
}
const sample=lines=>lines.slice(0,3).map(line=>line.slice(0,480).toWellFormed());
const preview=lines=>({added:sample(lines.added),removed:sample(lines.removed),
 addedCount:lines.added.length,removedCount:lines.removed.length,
 shortened:[...lines.added,...lines.removed].some(s=>s.length>480)||lines.added.length>3||lines.removed.length>3});
// Each row watches an operator-permitted public URL as its owner. No
// browser profile, user cookies, model completions or service credentials.
export function sourceWatch(db,engine,now=Date.now){
 db.exec(`CREATE TABLE IF NOT EXISTS source_watch(
   id TEXT PRIMARY KEY,owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,url TEXT NOT NULL,
   topic TEXT NOT NULL,period INTEGER NOT NULL,due INTEGER NOT NULL,checked INTEGER,
   lease TEXT, snapshot TEXT, change TEXT, version INTEGER NOT NULL DEFAULT 0,
   status TEXT NOT NULL DEFAULT 'pending', UNIQUE(owner,url,topic));
   CREATE INDEX IF NOT EXISTS watch_due ON source_watch(due)`);
 const get=(q,...a)=>db.prepare(q).get(...a),run=(q,...a)=>db.prepare(q).run(...a);
 // Older notices have only three samples. Preserve them until the next
 // change or acknowledgement, without inventing a historical baseline.
 const columns=new Set(db.prepare('PRAGMA table_info(source_watch)').all().map(r=>r.name));
 if(!columns.has('baseline'))db.exec('ALTER TABLE source_watch ADD COLUMN baseline TEXT');
 if(!columns.has('mode'))db.exec("ALTER TABLE source_watch ADD COLUMN mode TEXT NOT NULL DEFAULT 'text'");
 if(!columns.has('partial'))db.exec(`ALTER TABLE source_watch ADD COLUMN partial INTEGER NOT NULL DEFAULT 0;
   UPDATE source_watch SET partial=1 WHERE status='excerpt'`);
 const cap=owner=>runtimeFor(db,membershipFor(db,owner,now()).code).watchLimit;
 const unread=owner=>get('SELECT count(*) n FROM source_watch WHERE owner=? AND change IS NOT NULL',owner).n;
 const compare=(row,lines)=>{
  const current=indexPassages(lines,row.mode),base=indexPassages(JSON.parse(row.baseline??row.snapshot),row.mode);
  return {added:difference(current,base),removed:row.partial?[]:difference(base,current)};
 };
 function action(user,d){
  const owner=user.id,limit=cap(owner);
  switch(d.action){
   case 'list':break;
   case 'create':{
    if(!engine.canUse(owner,'research')||!engine.canUse(owner,'webSearch'))fail(403,'forbidden');
    const url=typeof d.url==='string'&&URL.parse(d.url)?.href;
    const mode=d.mode===undefined?'text':d.mode;
    if(!url||!validLookupRequest({role:'research',action:'research.fetch',query:url})||!['text','numbers'].includes(mode)||
       typeof d.topic!=='string'||d.topic.length>100||/[\p{C}]/u.test(d.topic)||![3600000,86400000,604800000].includes(d.period))fail();
    if(!run(`INSERT OR IGNORE INTO source_watch(id,owner,url,topic,period,due,mode)
        SELECT ?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM source_watch WHERE owner=?)<?`,
        randomUUID(),owner,url,norm(d.topic),d.period,now(),mode,owner,limit).changes)fail(409,'limit');
    break;
   }
   case 'details':case 'read':case 'remove':{
    if(typeof d.id!=='string'||!Number.isSafeInteger(d.version))fail();
    if(d.action==='details'){
     const r=get('SELECT baseline,snapshot,mode,partial FROM source_watch WHERE owner=? AND id=? AND version=? AND change IS NOT NULL',owner,d.id,d.version);
     if(!r?.baseline)fail(409,'stale');
     return compare(r,JSON.parse(r.snapshot));
    }
    const verb=d.action==='read'?'UPDATE source_watch SET change=NULL,baseline=NULL':'DELETE FROM source_watch';
    if(!run(verb+' WHERE owner=? AND id=? AND version=?',owner,d.id,d.version).changes)fail(409,'stale');
    break;
   }
   default:fail();
  }
  return {limit,items:db.prepare('SELECT id,url,topic,period,mode,checked,status,change,version FROM source_watch WHERE owner=? ORDER BY change IS NULL,rowid DESC')
    .all(owner).map(r=>({...r,change:r.change?JSON.parse(r.change):null}))};
 }
 function observe(r,lease,page){
  // Re-read after network I/O. A user may have acknowledged a change
  // while the request was running. The lease also guards deletion/retry.
  const row=get('SELECT mode,partial,snapshot,baseline,change,checked FROM source_watch WHERE id=? AND lease=?',r.id,lease);
  if(!row)return;
  const at=now(),partial=Number(!!page.truncated);
  const keep=status=>run('UPDATE source_watch SET lease=NULL,status=?,due=?,checked=? WHERE id=? AND lease=?',
   status,at+r.period,status==='excerpt'?at:row.checked,r.id,lease);
  // A shorter read cannot prove that a passage disappeared. Never demote a
  // complete reference. For excerpts only compare complete sentences seen.
  if(partial&&row.snapshot&&!row.partial)return keep('incomplete');
  const lastBoundary=partial&&[...page.text.matchAll(/\n|[.!?؟؛](?=\s|$)/gu)].at(-1);
  const text=partial?page.text.slice(0,(lastBoundary?.index??-1)+1):page.text;
  if(partial&&!text.trim())return keep('incomplete');
  const lines=passages(text,r.topic),snapshot=JSON.stringify(lines);
  const previous=row.snapshot&&indexPassages(JSON.parse(row.snapshot),row.mode);
  const current=indexPassages(lines,row.mode);
  const changed=previous&&((row.change&&row.partial!==partial)||difference(current,previous).length||(!partial&&difference(previous,current).length));
  if(partial&&previous&&!changed)return keep('excerpt');
  let change=row.change,baseline=row.baseline;
  if(changed){
   const delta=compare({...row,partial},lines);
   if(delta.added.length||delta.removed.length){
    baseline??=row.snapshot;
    const prior=row.change&&JSON.parse(row.change);
    change=JSON.stringify({...preview(delta),at,since:prior?.since??row.checked,excerpt:!!(partial||row.partial||prior?.excerpt)});
   }else{
    change=null;baseline=null;
   }
  }
  // Unchanged values in numeric mode must keep the same sample text
  // while a notice is open, so details match the reviewed version.
  run(`UPDATE source_watch SET lease=NULL,checked=?,due=?,snapshot=?,partial=?,baseline=?,change=?,
     version=version+?,status=? WHERE id=? AND lease=? AND change IS ?`,at,at+r.period,
     change&&!changed?row.snapshot:snapshot,partial,baseline,change,Number(change!==row.change),
     partial?'excerpt':'checked',r.id,lease,row.change);
 }
 async function poll(r){
  const lease=randomUUID();
  if(!run('UPDATE source_watch SET lease=?,due=? WHERE id=? AND due<=?',lease,now()+600000,r.id,now()).changes)return;
  const valid=()=>!!get('SELECT 1 FROM source_watch WHERE id=? AND lease=? AND id IN (SELECT id FROM source_watch WHERE owner=? ORDER BY rowid LIMIT ?)',r.id,lease,r.owner,cap(r.owner));
  try{
   const user=get('SELECT id,handle FROM users WHERE id=?',r.owner);
   if(!user||!valid())fail(403,'forbidden');
   engine.authorizeResearch(user,true);
   const page=await lookup(db,engine,user,{action:'lookup',mode:'fetch',query:r.url},valid);
   if(!valid()||page.url!==r.url||typeof page.text!=='string'||!page.text.trim())fail(503,'unverified');
   observe(r,lease,page);
  }catch(error){
   const busy=error.code==='workspace_busy'||error.status===429;
   run('UPDATE source_watch SET lease=NULL,status=?,due=? WHERE id=? AND lease=?',
    busy?'busy':error.status===403?'disabled':'unavailable',now()+(busy?300000:r.period),r.id,lease);
  }
 }
 let active=false;
 async function tick(){
  if(active)return;
  active=true;
  try{
   for(const r of db.prepare('SELECT id,owner,url,period,topic FROM source_watch WHERE due<=? ORDER BY due LIMIT 8').all(now()))await poll(r);
  }finally{active=false}
 }
 return {action,tick,unread};
}
