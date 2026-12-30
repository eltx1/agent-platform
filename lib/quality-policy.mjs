import {createHash} from 'node:crypto';
import {kinds} from './task-routing.mjs';
const minute=60000;
export const hashModel=model=>createHash('sha256').update(model.toLowerCase()).digest('hex');
export function qualitySchema(db){
  db.exec(`CREATE TABLE IF NOT EXISTS quality_flags(
    plan TEXT NOT NULL, feature TEXT NOT NULL, owner TEXT NOT NULL, percent INTEGER NOT NULL CHECK(percent BETWEEN 0 AND 100),
    PRIMARY KEY(plan,feature,owner));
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
  const last=db.prepare(`SELECT incident FROM quality_delivery
    WHERE model=? AND at>? ORDER BY at DESC,rowid DESC LIMIT 4`).all(model,Math.max(now-5*minute,current?.until??0));
  if(last.length===4&&last.every(r=>r.incident===1)){
    db.prepare("INSERT OR REPLACE INTO quality_breakers VALUES(?,?,'automatic',?)").run(model,now+10*minute,now);
  }
}
export function healthFeedback(db,normal,now=Date.now()){
  const failed=db.prepare('SELECT model FROM quality_breakers WHERE until>? ORDER BY opened DESC LIMIT 96').all(now);
  const held=new Set(failed.map(r=>hashModel(r.model)));
  // A hard stop is distinct from a soft penalty. Do not overwrite it later.
  return [...Array.from(held).flatMap(hash=>[...kinds,'light'].map(k=>[hash,k,100])),
    ...normal.filter(([hash])=>!held.has(hash))].slice(0,1024);
}
