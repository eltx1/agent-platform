import {efforts} from '../public/agent-intent.js';
export function effortSchema(db){
  db.exec(`CREATE TABLE IF NOT EXISTS task_effort(
    job TEXT PRIMARY KEY REFERENCES work(id) ON DELETE CASCADE,effort TEXT NOT NULL,shape TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS task_estimates(
      job TEXT PRIMARY KEY REFERENCES work(id) ON DELETE CASCADE,low INTEGER,high INTEGER,samples INTEGER)`);
}
export function taskEffort(db,id){
  if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='task_effort'").get())return 'balanced';
  return db.prepare('SELECT effort FROM task_effort WHERE job=?').get(id)?.effort??'balanced';
}
export function strategy(effort){
  if(!efforts.includes(effort))throw Object.assign(Error('invalid'),{code:'invalid',status:400});
  return {team:effort==='max'||effort==='balanced',audit:effort==='max'||effort==='deep',
    brief:effort==='fast',strong:effort==='max'};
}
export function recentCosts(db,owner){
  if(!owner||!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='token_calls'").get())return [];
  return db.prepare(`WITH recent AS (
    SELECT e.job,e.shape,e.effort FROM task_effort e JOIN agent_jobs j ON j.id=e.job
    WHERE j.owner=? AND j.state='complete' AND j.created>=? ORDER BY j.created DESC LIMIT 80)
    SELECT r.shape,r.effort,sum(t.charged) tokens FROM recent r JOIN token_calls t
    ON t.owner=? AND t.id>=r.job||'/' AND t.id<r.job||'0' AND t.billable=1
    GROUP BY r.job HAVING min(t.status='actual')=1 AND sum(t.charged)>0`).all(owner,Date.now()-30*86400000,owner);
}
