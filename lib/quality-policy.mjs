import {createHash} from 'node:crypto';
import {kinds} from './task-routing.mjs';
const minute=60000;
// Defaults are effective immediately on upgrades. Store only admin overrides.
// The minimum memory reservation follows the scheduler's existing safety floor.
const range=(initial,min,max)=>({initial,min,max});
export const qualityLimits={
  health:{
    rejections:range(4,2,50),windowMinutes:range(5,1,1440),cooldownMinutes:range(10,1,1440),
    minSamples:range(5,2,1000),scoreFloor:range(80,1,100),penaltyLimit:range(25,0,25),singleLimit:range(8,0,25)
  },
  abuse:{
    lookbackMinutes:range(60,1,1440),bucketMinutes:range(5,1,60),
    submissions:range(20,2,5000),duplicates:range(8,2,5000),
    callWindowMinutes:range(10,1,1440),calls:range(100,2,100000),holdMinutes:range(15,1,1440)
  },
  capacity:{
    windowHours:range(24,1,168),perJobMiB:range(2688,2688,1048576),headroomMiB:range(0,0,1048576)
  }
};
export function qualitySettings(db){
  const overrides=new Map(db.prepare('SELECT name,value FROM quality_settings').all().map(r=>[r.name,r.value]));
  const result={};
  for(const [group,spec] of Object.entries(qualityLimits)){
    result[group]={};
    for(const [name,{initial}] of Object.entries(spec))result[group][name]=overrides.get(group+'.'+name)??initial;
  }
  return result;
}
// Called only inside the quality center's revision-checked write transaction.
// Reset affects this section only. Existing expiry times are never changed.
export function setQualitySettings(db,group,changes){
  const invalid=()=>{throw Object.assign(Error('invalid'),{code:'invalid',status:400})};
  if(typeof group!=='string'||!Object.hasOwn(qualityLimits,group))invalid();
  const spec=qualityLimits[group],previous=qualitySettings(db)[group];
  if(changes===null)changes=Object.fromEntries(Object.entries(spec).map(([k,s])=>[k,s.initial]));
  if(!changes||typeof changes!=='object'||Array.isArray(changes)||!Object.keys(changes).length)invalid();
  const next={...previous};
  for(const [key,value] of Object.entries(changes)){
    if(!Object.hasOwn(spec,key)||!Number.isSafeInteger(value)||value<spec[key].min||value>spec[key].max)invalid();
    next[key]=value;
  }
  if(group==='abuse'&&next.bucketMinutes>next.lookbackMinutes)invalid();
  if(group==='health'&&next.singleLimit>next.penaltyLimit)invalid();
  const audit=[];
  for(const [key,value] of Object.entries(changes)){
    if(previous[key]===value)continue;
    const name=group+'.'+key;
    if(value===spec[key].initial)db.prepare('DELETE FROM quality_settings WHERE name=?').run(name);
    else db.prepare('INSERT OR REPLACE INTO quality_settings(name,value) VALUES(?,?)').run(name,value);
    audit.push(key+' '+previous[key]+' → '+value);
  }
  if(!audit.length)invalid();
  return audit.join(' · ');
}
export const hashModel=model=>createHash('sha256').update(model.toLowerCase()).digest('hex');
export function qualitySchema(db){
  db.exec(`CREATE TABLE IF NOT EXISTS quality_flags(
    plan TEXT NOT NULL, feature TEXT NOT NULL, owner TEXT NOT NULL, percent INTEGER NOT NULL CHECK(percent BETWEEN 0 AND 100),
    PRIMARY KEY(plan,feature,owner));
    CREATE TABLE IF NOT EXISTS quality_settings(name TEXT PRIMARY KEY,value INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS quality_free_hold(owner TEXT PRIMARY KEY, until INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS quality_breakers(
      model TEXT PRIMARY KEY COLLATE NOCASE, until INTEGER NOT NULL, source TEXT NOT NULL, opened INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS quality_history(
      revision INTEGER PRIMARY KEY, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT NOT NULL, change TEXT NOT NULL, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS quality_ratings(
      work TEXT PRIMARY KEY REFERENCES work(id) ON DELETE CASCADE, score INTEGER NOT NULL CHECK(score IN (1,2,3,4,5)),
      channel TEXT NOT NULL,kind TEXT NOT NULL,mode TEXT NOT NULL,model TEXT,created INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS quality_ratings_at ON quality_ratings(created);
    CREATE INDEX IF NOT EXISTS quality_ratings_model ON quality_ratings(model,kind);`);
}
export function rollout(db,access,plan,owner){
  if(!owner||!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='quality_flags'").get())return access;
  // Plan permissions always cap both the rollout and a user's exception.
  const selected=new Map();
  for(const r of db.prepare("SELECT feature,percent FROM quality_flags WHERE plan=? AND owner IN ('',?) ORDER BY owner='' DESC").all(plan,owner)){
    selected.set(r.feature,r.percent);
  }
  for(const [feature,percent] of selected){
    if(!Object.hasOwn(access,feature))continue;
    const bucket=createHash('sha256').update(JSON.stringify([feature,plan,owner])).digest().readUInt32BE(0)%100;
    access[feature]=access[feature]&&bucket<percent;
  }
  return access;
}
export function blockedRoute(db,route,now=Date.now()){
  return !!db.prepare('SELECT 1 FROM quality_breakers WHERE model=? AND until>?').get(route,now);
}
// Only exact provider rejections qualify. Never count quota refusals,
// missing identities, token truncations, a failed tool, or user feedback.
export function recordHealth(db,model,rejected,now=Date.now()){
  if(!model)return;
  const current=db.prepare('SELECT * FROM quality_breakers WHERE model=?').get(model);
  if(current?.until>now||!rejected)return;
  const {rejections,windowMinutes,cooldownMinutes}=qualitySettings(db).health;
  const last=db.prepare(`SELECT incident FROM quality_delivery
    WHERE model=? AND at>? AND at<=? ORDER BY at DESC,rowid DESC LIMIT ?`)
    .all(model,Math.max(now-windowMinutes*minute,current?.until??0),now,rejections);
  if(last.length===rejections&&last.every(r=>r.incident===1)){
    db.prepare("INSERT OR REPLACE INTO quality_breakers VALUES(?,?,'automatic',?)").run(model,now+cooldownMinutes*minute,now);
  }
}
export function healthFeedback(db,normal,now=Date.now()){
  const failed=db.prepare('SELECT model FROM quality_breakers WHERE until>? ORDER BY opened DESC LIMIT 96').all(now);
  const held=new Set(failed.map(r=>hashModel(r.model)));
  // A hard stop is distinct from a soft penalty. Do not overwrite it later.
  return [...Array.from(held).flatMap(hash=>[...kinds,'light'].map(k=>[hash,k,100])),
    ...normal.filter(([hash])=>!held.has(hash))].slice(0,1024);
}
