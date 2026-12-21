// Server-owned role grants. Every part runs in a fresh OpenClaw session under
// the current account's lease. No browser-supplied job, session or claim key.
import {randomBytes} from 'node:crypto';
const bad=()=>{throw Object.assign(Error('invalid'),{status:400,code:'invalid'})};
const stale=()=>{throw Object.assign(Error('conflict'),{status:409,code:'conflict'})};
// The lead is never one of its own children. Put its assignment in the
// dispatch copy of the task so it survives the gateway's user-turn merge.
// Keep receipts, history, templates and the reviewed title unchanged.
export function teamBrief(title,lead){
  const field=new Map([['coding','software engineering and programming'],['data','data analysis'],
    ['research','research'],['marketing','marketing']]).get(lead);
  if(!field||typeof title!=='string'||title.length>1500)bad();
  return title+'\n\nTeam assignment: Each child handles only its assigned part. The lead is the '+field+
    ' specialist. On the synthesis turn, personally complete that part of the brief, even though it has no child assessment. '+
    'Never invent missing evidence or speak for excluded roles. Return one integrated answer in the requested language and length, without repeating the individual assessments.';
}
export function validateParts(plan,lead){
  if(plan.parts===undefined)return;
  const {parts,team}=plan;
  if(!Array.isArray(parts)||!Array.isArray(team)||!team.length||team.length>3||parts.length!==team.length+1||
    plan.source||plan.repository||plan.skill||!['research','coding','marketing','data'].includes(lead))bad();
  const order=[...team,lead];
  for(const [i,p] of parts.entries()){
    if(!p||Object.keys(p).some(k=>!['role','focus','limit','output'].includes(k))||p.role!==order[i]||
      typeof p.focus!=='string'||p.focus.length>350||p.focus.includes('\0')||i===team.length&&p.focus||
      ![8192,16384,32768,65536].includes(p.limit)||![256,512,1024,2048,4096].includes(p.output))bad();
  }
}
export function installTeam(db){
  db.exec(`CREATE TABLE IF NOT EXISTS task_team_turns(
    job TEXT NOT NULL REFERENCES work(id) ON DELETE CASCADE, role TEXT NOT NULL,
    attempt INTEGER NOT NULL, ticket TEXT NOT NULL UNIQUE, state TEXT NOT NULL,
    receipt TEXT, input INTEGER, available INTEGER, PRIMARY KEY(job,role,attempt)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS task_team_receipt ON task_team_turns(receipt) WHERE receipt IS NOT NULL;
  CREATE TABLE IF NOT EXISTS task_team_delivery(
    ticket TEXT PRIMARY KEY REFERENCES task_team_turns(ticket) ON DELETE CASCADE,
    mode TEXT NOT NULL CHECK(mode IN ('lead','session','subagent')),
    elapsedMs INTEGER NOT NULL CHECK(elapsedMs>=0)
  )`);
}
const byRole=(db,id,role)=>db.prepare('SELECT * FROM task_team_turns WHERE job=? AND role=? ORDER BY attempt DESC LIMIT 1').get(id,role);
export function prepareParts(db,id,attempt,plan){
  const grants=[];
  for(const {role} of plan.parts){
    if(plan.checkpoint?.some(c=>c.role===role))continue;
    const prior=byRole(db,id,role);
    if(prior?.state==='cancelled')continue;
    const ticket=randomBytes(32).toString('hex');
    // Remove only idle rows from prior capacity deferrals, never receipts.
    db.prepare("DELETE FROM task_team_turns WHERE job=? AND role=? AND state='waiting' AND receipt IS NULL").run(id,role);
    db.prepare("INSERT INTO task_team_turns(job,role,attempt,ticket,state) VALUES(?,?,?,?,'waiting')").run(id,role,attempt,ticket);
    grants.push({role,ticket});
  }
  return grants;
}
function totals(db,id,role){
  return db.prepare(`SELECT coalesce(sum(CASE WHEN c.status='actual' THEN c.charged ELSE 0 END),0) used,
    coalesce(sum(CASE WHEN c.status!='actual' THEN c.reserved ELSE 0 END),0) reserved
    FROM task_team_turns t JOIN token_calls c ON c.id=t.receipt
    WHERE t.job=? AND t.role=?`).get(id,role);
}
export function partStatus(db,id,plan){
  if(!plan.parts)return {};
  const metered=db.prepare("SELECT 1 FROM sqlite_schema WHERE name='token_calls'").get();
  // Compare the last accepted turn to its own granted output, never the
  // cumulative spend across attempts. A limit hit is a review hint, not
  // proof of a broken sentence. Older rows only know the requested cap.
  const usage=metered&&db.prepare("SELECT 1 FROM sqlite_schema WHERE name='ai_ledger'").get()&&
    db.prepare(`SELECT c.reserved,l.output FROM token_calls c JOIN ai_ledger l
      ON l.work=c.id AND l.owner=c.owner WHERE c.id=? AND c.status='actual'`);
  return {parts:plan.parts.map(part=>{
    const r=byRole(db,id,part.role);
    const delivery=r?.state==='done'?db.prepare('SELECT mode,elapsedMs FROM task_team_delivery WHERE ticket=?').get(r.ticket):null;
    const last=r?.state==='done'&&usage?.get(r.receipt);
    const cap=last&&r.input>0?last.reserved-r.input:part.output;
    return {...part,state:r?.state||'waiting',...(delivery?{delivery:delivery.mode,elapsedMs:delivery.elapsedMs}:{}),
      ...(last&&cap>0&&last.output>=cap?{replyLimitReached:cap}:{}),
      ...(r?.input&&r.available!==null?{input:r.input,available:r.available}:{}),
      ...(metered?totals(db,id,part.role):{})};
  })};
}
export function excludePart(db,id,attempt,role){
  const row=db.prepare(`SELECT t.plan FROM task_controls t JOIN agent_jobs j ON j.id=t.job
    WHERE t.job=? AND j.state='running' AND j.updated=? AND t.attempt=? AND t.pending IS NULL`).get(id,attempt,attempt);
  const plan=JSON.parse(row?.plan||'null');
  if(!plan?.parts||!plan.team.includes(role))stale();
  const changed=db.prepare(`UPDATE task_team_turns SET state='cancelled' WHERE job=? AND role=? AND attempt=?
    AND state IN ('waiting','running','settled')`).run(id,role,attempt);
  if(!changed.changes)stale();
}
// Bound both the estimate admitted for each role (including prior attempts)
// and max_tokens. Actual provider usage is always recorded, never clipped.
export function reservePart(db,{id,attempt,plan,ticket,input,receipt,maxOutput,hold}){
  if(typeof ticket!=='string'||!/^[a-f0-9]{64}$/.test(ticket)||!Number.isSafeInteger(input)||input<=0||input>10000000)stale();
  const row=db.prepare(`SELECT t.role FROM task_team_turns t JOIN task_controls c ON t.job=c.job AND t.attempt=c.attempt
    WHERE t.job=? AND t.attempt=? AND t.ticket=? AND t.state='waiting' AND c.pending IS NULL`).get(id,attempt,ticket);
  const part=plan.parts.find(p=>p.role===row?.role);
  if(!part)stale();
  const {role}=part;
  if(!plan.team.includes(role)){
    const states=plan.team.map(k=>byRole(db,id,k)?.state);
    if(!states.every(s=>s==='done'||s==='cancelled')||!states.includes('done'))stale();
  }
  const {used,reserved}=totals(db,id,role);
  const available=Math.max(0,part.limit-used-reserved);
  const limit=Math.min(maxOutput,part.output,available-input);
  try{
    if(limit<1)throw Object.assign(Error('token_cap'),{code:'token_cap',remaining:available});
    const out=hold(limit);
    db.prepare("UPDATE task_team_turns SET state='running',receipt=?,input=? WHERE ticket=?").run(receipt,input,ticket);
    return out;
  }catch(e){
    if(e.code==='token_cap')db.prepare("UPDATE task_team_turns SET state=?,input=?,available=? WHERE ticket=?")
      .run(limit<1?'limit':'quota',input,e.remaining,ticket);
    throw e;
  }
}
export function settlePart(db,receipt,valid){
  return db.prepare("UPDATE task_team_turns SET state=? WHERE receipt=? AND state='running'").run(valid?'settled':'failed',receipt).changes===1;
}
// Only the authenticated broker can submit the text actually returned by
// OpenClaw. Never give a refused tool, unmetered fallback or aborted step to
// the lead as if it were a successful response.
export function finishPart(db,id,attempt,plan,d){
  if(d.attempt!==attempt||typeof d.ticket!=='string'||!plan?.parts)stale();
  db.exec('BEGIN IMMEDIATE');
  try{
    const row=db.prepare("SELECT role,state FROM task_team_turns WHERE job=? AND ticket=? AND attempt=?").get(id,d.ticket,attempt);
    if(!row)stale();
    const {role,state}=row;
    let outcome='paused';
    const child=plan.team.includes(role);
    if(state==='cancelled')outcome='cancelled';
    else if(state==='settled'&&typeof d.text==='string'&&d.text.trim()&&d.text.length<=3600){
      // Keep the old broker compatible until both services have rolled out.
      // Record proof only alongside a metered, accepted response.
      if(d.delivery!==undefined){
        const {mode,elapsedMs}=d.delivery??{};
        if(!(child?['session','subagent'].includes(mode):mode==='lead')||
           !Number.isSafeInteger(elapsedMs)||elapsedMs<0||elapsedMs>900000)stale();
        db.prepare('INSERT INTO task_team_delivery(ticket,mode,elapsedMs) VALUES(?,?,?)').run(d.ticket,mode,elapsedMs);
      }
      if(child){
        const checkpoint=[...(plan.checkpoint||[]),{role,text:d.text}];
        db.prepare('UPDATE task_controls SET plan=? WHERE job=? AND attempt=?')
          .run(JSON.stringify({...plan,checkpoint}),id,attempt);
      }
      db.prepare("UPDATE task_team_turns SET state='done' WHERE ticket=?").run(d.ticket);
      outcome='done';
    }else if(['waiting','running','settled'].includes(state)){
      db.prepare("UPDATE task_team_turns SET state='failed' WHERE ticket=?").run(d.ticket);
    }
    db.exec('COMMIT');
    return {outcome};
  }catch(e){db.exec('ROLLBACK');throw e}
}
