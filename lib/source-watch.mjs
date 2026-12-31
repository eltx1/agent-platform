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
 const cap=owner=>runtimeFor(db,membershipFor(db,owner,now()).code).watchLimit;
 const unread=owner=>get('SELECT count(*) n FROM source_watch WHERE owner=? AND change IS NOT NULL',owner).n;
 function action(user,d){
  const owner=user.id,limit=cap(owner);
  switch(d.action){
   case 'list':break;
   case 'create':{
    if(!engine.canUse(owner,'research')||!engine.canUse(owner,'webSearch'))fail(403,'forbidden');
    const url=typeof d.url==='string'&&URL.parse(d.url)?.href;
    if(!url||!validLookupRequest({role:'research',action:'research.fetch',query:url})||
       typeof d.topic!=='string'||d.topic.length>100||/[\p{C}]/u.test(d.topic)||![3600000,86400000,604800000].includes(d.period))fail();
    if(!run(`INSERT OR IGNORE INTO source_watch(id,owner,url,topic,period,due)
        SELECT ?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM source_watch WHERE owner=?)<?`,
        randomUUID(),owner,url,norm(d.topic),d.period,now(),owner,limit).changes)fail(409,'limit');
    break;
   }
   case 'read':case 'remove':{
    if(typeof d.id!=='string'||!Number.isSafeInteger(d.version))fail();
    const verb=d.action==='read'?'UPDATE source_watch SET change=NULL':'DELETE FROM source_watch';
    if(!run(verb+' WHERE owner=? AND id=? AND version=?',owner,d.id,d.version).changes)fail(409,'stale');
    break;
   }
   default:fail();
  }
  return {limit,items:db.prepare('SELECT id,url,topic,period,checked,status,change,version FROM source_watch WHERE owner=? ORDER BY change IS NULL,rowid DESC')
    .all(owner).map(r=>({...r,change:r.change?JSON.parse(r.change):null}))};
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
   const after=passages(page.text,r.topic),before=r.snapshot?JSON.parse(r.snapshot):null;
   const sample=(a,b)=>{const set=new Set(b);return a.filter(x=>!set.has(x)).slice(0,3).map(x=>x.slice(0,480).toWellFormed())};
   const snapshot=JSON.stringify(after);
   const diff=before&&r.snapshot!==snapshot?JSON.stringify({added:sample(after,before),removed:sample(before,after),at:now()}):null;
   run(`UPDATE source_watch SET lease=NULL,checked=?,due=?,snapshot=?,change=coalesce(?,change),
     version=version+?,status=? WHERE id=? AND lease=?`,now(),now()+r.period,snapshot,diff,Number(!!diff),
     page.truncated?'excerpt':'checked',r.id,lease);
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
   for(const r of db.prepare('SELECT id,owner,url,period,topic,snapshot FROM source_watch WHERE due<=? ORDER BY due LIMIT 8').all(now()))await poll(r);
  }finally{active=false}
 }
 return {action,tick,unread};
}
