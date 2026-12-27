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

// An isolated arithmetic expression has no browser dependency. Match the
// entire owner instruction so a second clause cannot lose its browser.
export function arithmeticOnly(title){
  if(typeof title!=='string'||title.length>180)return false;
  const text=title.normalize('NFKC').trim().toLowerCase()
    .replace(/^(?:calculate|compute|evaluate|what is|احسب(?: لي|لي)?|كام|كم يساوي)\s*[:：]?\s*/u,'')
    .replace(/[.,،?؟!\s]*(?:return (?:only the (?:number|result)|the (?:number|result) only)|(?:الناتج|الرقم|النتيجة) (?:فقط|بس))[.!]?$/u,'')
    .replace(/[?؟!.]$/u,'').trim();
  return /^[0-9٠-٩۰-۹+×÷/%*().\s−-]+$/u.test(text)&&/[0-9٠-٩۰-۹)]\s*[+×÷/%*−-]\s*[(0-9٠-٩۰-۹]/u.test(text);
}

// Short standalone text requests are mostly a stable OpenClaw preamble.
// Learn only from actual, tool-free calls on this account and route.
// This affects the temporary input estimate, never provider usage or caps.
export function plainInput(db,owner,job,route,title,estimate,now=Date.now()){
  if(!Number.isSafeInteger(estimate)||estimate<256||!route||!title||Buffer.byteLength(title)>256)return estimate;
  try{
    const first=db.prepare(`SELECT 1 FROM agent_adaptive WHERE job=?
      AND NOT EXISTS(SELECT 1 FROM agent_activity WHERE job=?)
      AND NOT EXISTS(SELECT 1 FROM agent_options WHERE job=?)`).get(job,job,job);
    if(!first)return estimate;
    const rows=db.prepare(`WITH recent AS MATERIALIZED (
        SELECT work,input,substr(work,1,instr(work,'/')-1) job FROM ai_ledger
        WHERE owner=? AND route=? AND channel='agent' AND created BETWEEN ? AND ?
        ORDER BY created DESC LIMIT 40)
      SELECT r.job,max(r.input) tokens FROM recent r
      JOIN token_calls c ON c.id=r.work AND c.owner=? AND c.status='actual' AND c.billable=1
      JOIN agent_jobs j ON j.id=r.job AND j.owner=c.owner AND j.state='complete'
      JOIN ai_task_kind k ON k.job=j.id AND k.kind='simple'
      JOIN agent_adaptive a ON a.job=j.id
      JOIN relay_timings t ON t.work=r.work AND t.toolBytes=0
      WHERE r.input>0 AND NOT EXISTS(SELECT 1 FROM agent_options WHERE job=j.id)
        AND (SELECT count(*) FROM agent_activity WHERE job=j.id)=2
        AND EXISTS(SELECT 1 FROM agent_activity WHERE job=j.id AND kind='agent-request')
        AND EXISTS(SELECT 1 FROM agent_activity WHERE job=j.id AND kind='agent-response')
      GROUP BY r.job HAVING count(*)=1`).all(owner,route,now-86400000,now,owner);
    if(rows.length<5)return estimate;
    const inputs=rows.map(r=>r.tokens),peak=Math.max(...inputs);
    if(!Number.isSafeInteger(peak)||peak>1.10*Math.min(...inputs)||estimate>peak*1.65)return estimate;
    // Keep 25% headroom on the largest sample plus the full new brief,
    // and never reduce the signed byte-based estimate by more than 15%.
    return Math.min(estimate,Math.ceil(Math.max(estimate*.85,peak*1.25+Buffer.byteLength(title))));
  }catch{return estimate} // No calibration with incomplete or older schemas.
}
