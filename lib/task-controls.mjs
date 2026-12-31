import {randomBytes,createHash} from 'node:crypto';
import {runtimeFields,runtimeFor} from './runtime-policy.mjs';
import {validateParts,installTeam,prepareParts,checkedNotes,partStatus,excludePart} from './team-turns.mjs';
const fail=(status,code)=>{throw Object.assign(Error(code),{status,code})};
export const approvedSkills=['diagram-maker','creative-project','visualize','spike','summarize','skill-creator','python-debugpy','node-inspect-debugger','create-blobster','meme-maker'];
export const profiles=['coding','research','marketing','data'];
export function validatePlan(plan,role,can){
  if(!plan||typeof plan!=='object'||Array.isArray(plan))fail(400,'invalid');
  validateParts(plan,role);
  const {team=[],skill,source}=plan;
  if(!Array.isArray(team)||team.length>3||new Set(team).size!==team.length||
    team.some(r=>!profiles.includes(r)||r===role)||skill!==undefined&&!approvedSkills.includes(skill)||
    source!==undefined&&!['research','gmail','drive','github','connections'].includes(source))fail(400,'invalid');
  if(plan.hub!==undefined||plan.acp!==undefined){
    if(team.length||skill!==undefined||source!==undefined||plan.repository!==undefined||
       (plan.hub!==undefined&&plan.acp!==undefined))fail(400,'invalid');
    if(plan.hub!==undefined){
      if(typeof plan.hub!=='string'||!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(plan.hub)||
        role!=null&&role!=='platform'||!can('skills')||!can('executeSkills'))fail(403,'forbidden');
    }else if(plan.acp!==true||role!=='coding'||!can('coding'))fail(403,'forbidden');
  }
  if(plan.repository!==undefined&&(source!=='github'||role!=='coding'||skill||team.length||
    typeof plan.repository!=='string'||!/^[a-z0-9-]{1,39}\/[\w-][\w.-]{0,99}$/i.test(plan.repository)||
    !/^[0-9a-f]{40}$/.test(plan.revision)||!can('coding')))fail(403,'forbidden');
  if(team.some(r=>!can(r))||team.length&&!can('team')||skill&&(!can('skills')||!can('executeSkills'))||
    source==='research'&&!can('research')||source&&!can(source==='research'?'webSearch':source)||(plan.resume||plan.workflow)&&!can('resume'))fail(403,'forbidden');
}

// Resumed text analysis and approved skills can be blocked before their
// first inference. A repository or team can involve distinct tool/role steps
// and must rely on the broker's own receipt and its exact checkpoint.
export const guardedTurn=plan=>!!(plan&&(plan.skill||plan.hub||plan.acp||plan.resume||plan.workflow||plan.assistant)&&!plan.team?.length&&!plan.repository);

// A turn may have finished loading but have no abortable OpenClaw run
// yet. Race the first model admission against the user's stop in SQLite.
// A denied admission is acknowledged here, never inferred from a timeout.
export function admitTurn(db,id,attempt){
  const gate=db.prepare(`UPDATE task_skill_gates SET state=CASE
    WHEN state='preparing' THEN 'admitted' WHEN state='cancelled' THEN 'blocked' ELSE state END
    WHERE job=? AND attempt=? RETURNING state`).get(id,attempt);
  return gate?.state!=='blocked';
}

// ACP accepts one text-only turn. An owner can have other gateway work in
// flight, so sharing an owner is insufficient to charge the current task.
// Use the relay's existing stripped marker and consume the digest atomically.
const acpDigest=ticket=>createHash('sha256').update(ticket).digest('hex');
export function takeAcpTurn(db,job,attempt,ticket){
  if(typeof ticket!=='string'||!/^[a-f0-9]{64}$/.test(ticket))return false;
  return db.prepare('DELETE FROM task_acp_turns WHERE job=? AND attempt=? AND digest=?').run(job,attempt,acpDigest(ticket)).changes===1;
}
export function controls(db,{points,transaction,live,route,owned,stillAllowed,runtime=()=>runtimeFor(),transport=fetch}){
  installTeam(db);
  db.exec(`CREATE TABLE IF NOT EXISTS task_controls(
    job TEXT PRIMARY KEY REFERENCES work(id) ON DELETE CASCADE,
    plan TEXT, attempt INTEGER, resumes INTEGER NOT NULL DEFAULT 0, pending TEXT
  );
  CREATE TABLE IF NOT EXISTS task_external_checks(
    job TEXT NOT NULL REFERENCES work(id) ON DELETE CASCADE, attempt INTEGER NOT NULL,
    effect TEXT NOT NULL CHECK(effect IN ('confirmed','absent','unknown')), recorded INTEGER NOT NULL,
    PRIMARY KEY(job,attempt)
  );
  CREATE TABLE IF NOT EXISTS task_acp_turns(
    job TEXT PRIMARY KEY REFERENCES work(id) ON DELETE CASCADE, attempt INTEGER NOT NULL, digest TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS task_skill_gates(
    job TEXT PRIMARY KEY REFERENCES work(id) ON DELETE CASCADE, attempt INTEGER NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('preparing','admitted','cancelled','blocked'))
  )`);
  const one=(q,...args)=>db.prepare(q).get(...args);
  const run=(q,...args)=>db.prepare(q).run(...args);
  const row=id=>one('SELECT * FROM task_controls WHERE job=?',id);
  // Backfill receipt-backed tasks left uncertain on a prior worker. Never
  // replay the guided reader or assume an external side effect succeeded.
  if(live&&one("SELECT 1 FROM sqlite_schema WHERE name='ai_tasks'")){
    run(`INSERT OR IGNORE INTO task_controls(job,attempt)
      SELECT j.id,j.updated FROM agent_jobs j JOIN work w ON j.id=w.id AND j.owner=w.user
      JOIN ai_tasks a ON a.job=j.id AND a.owner=j.owner
      WHERE j.state='uncertain' AND EXISTS(SELECT 1 FROM usage_agent WHERE work=j.id AND user=j.owner)
      AND w.title NOT LIKE 'Read page https:%' AND w.title NOT LIKE 'اقرأ الصفحة https:%'`);
  }
  function bind(id,plan){
    run('INSERT INTO task_controls(job,plan) VALUES(?,?)',id,JSON.stringify(plan));
  }
  const gate=job=>one('SELECT state FROM task_skill_gates WHERE job=? AND attempt=?',job.id,job.updated)?.state;
  function claim(job){
    return transaction(()=>{
      const plan=JSON.parse(row(job.id)?.plan||'null');
      if(guardedTurn(plan)){
        run("INSERT OR REPLACE INTO task_skill_gates VALUES(?,?,'preparing')",job.id,job.updated);
      }
      run(`INSERT INTO task_controls(job,attempt) VALUES(?,?) ON CONFLICT(job)
        DO UPDATE SET attempt=excluded.attempt,pending=NULL`,job.id,job.updated);
      if(plan?.parts)return prepareParts(db,job.id,job.updated,plan);
      checkedNotes(db,job.id,plan);
      if(plan?.acp){
        const acpTicket=randomBytes(32).toString('hex');
        run('INSERT OR REPLACE INTO task_acp_turns VALUES(?,?,?)',job.id,job.updated,acpDigest(acpTicket));
        return {acpTicket};
      }
    });
  }
  function info(id,owner){
    const x=row(id);
    if(!x)return {};
    const plan=JSON.parse(x.plan||'{}');
    const {team,skill,source,sources,direction,checkpoint}=plan;
    const policy=runtime(owner);
    const assistant=plan.assistant&&one(`SELECT a.name FROM custom_agents a JOIN work w ON w.user=a.owner
      WHERE w.id=? AND a.id=? AND a.revision=?`,id,plan.assistant.id,plan.assistant.revision);
    const observation=x.resumes&&one('SELECT effect,recorded FROM task_external_checks WHERE job=? ORDER BY attempt DESC LIMIT 1',id);
    return {control:{attempt:x.attempt,resumes:x.resumes,...(x.pending!==null?{stopping:true}:{}),team,skill,source,sources,direction,
      resumeLimit:policy.resumes,...(plan.parts?{partLimits:runtimeFields.partCeiling[3].filter(v=>v<=policy.partCeiling)}:{}),
      ...(observation?{externalObservation:observation}:{}),
      ...(plan.assistant?{assistantTool:plan.assistant.tool??'none',assistantName:assistant?.name??null}:{}),
      done:checkpoint?.map(p=>p.role),...partStatus(db,id,plan)}};
  }
  function resume(owner,id,attempt,direction,limits,effect){
    const x=row(id);
    const policy=runtime(owner);
    if(!x||x.attempt!==attempt||x.resumes>=policy.resumes)fail(409,'conflict');
    const external=points?.external(id,owner);
    if(external&&!['confirmed','absent','unknown'].includes(effect))fail(409,'review_required');
    const previous=JSON.parse(x.plan||'{}');
    checkedNotes(db,id,previous);
    if(direction)points?.clear(id,owner);
    else points?.pin(id,owner); // also bind review-only resumes from pre-upgrade drafts
    const plan={...previous,resume:true,direction:direction||previous.direction||''};
    if(external){
      // Operator observations cannot authorize a second write. The policy
      // relay forces analysis-only mode for all resumed browser work.
      if(plan.repository||plan.acp)fail(409,'review_required');
      if(!points.summary(id,owner)){
        const prior=direction?direction:plan.direction.replace(/^(?:External outcome reported by owner: (?:confirmed|absent|unknown)\. Do not repeat any external action\. )+/,'');
        plan.direction=('External outcome reported by owner: '+effect+'. Do not repeat any external action. '+prior).slice(0,1000);
      }
    }
    if(limits!==undefined){
      if(!plan.parts||!Array.isArray(limits)||limits.length!==plan.parts.length)fail(400,'invalid');
      plan.parts.forEach((p,i)=>{
        const limit=limits[i];
        if(!runtimeFields.partCeiling[3].includes(limit)||limit<p.limit||limit>policy.partCeiling)fail(400,'invalid');
        p.limit=limit;
      });
    }
    const thread=one('SELECT sessionGroup FROM agent_specialists WHERE job=?',id)?.sessionGroup;
    if(thread&&(!one('SELECT 1 FROM project_threads WHERE sessionGroup=?',thread)||
      one(`SELECT 1 FROM agent_specialists s JOIN agent_jobs j ON j.id=s.job
        WHERE s.sessionGroup=? AND j.id<>? AND j.updated>=? AND j.state<>'cancelled'`,thread,id,attempt)))fail(409,'conflict');
    run('UPDATE task_controls SET resumes=resumes+1,plan=?,pending=NULL WHERE job=?',JSON.stringify(plan),id);
    if(!stillAllowed({id,owner}))fail(403,'forbidden');
    const changed=run("UPDATE agent_jobs SET state='queued',updated=created WHERE id=? AND owner=? AND state IN ('paused','uncertain')",id,owner);
    if(!changed.changes)fail(409,'conflict');
    if(external)run('INSERT INTO task_external_checks(job,attempt,effect,recorded) VALUES(?,?,?,?)',id,attempt,effect,Date.now());
    run('UPDATE agent_events SET created=? WHERE seq=(SELECT max(seq) FROM agent_events WHERE job=?)',Date.now(),id);
    return {id,state:'queued'};
  }
  async function act(owner,{id,attempt,action,direction='',reviewed,part,limits,effect}){
    if(!live||typeof id!=='string'||!Number.isSafeInteger(attempt)||!['stop','resume','steer'].includes(action)||
       typeof direction!=='string'||direction.length>1000||action==='steer'&&!direction.trim())fail(400,'invalid');
    owned(owner,id);
    const dest=route(owner);
    if(!dest?.isolated)fail(503,'offline');
    if(part!==undefined){
      if(action!=='stop'||!profiles.includes(part))fail(400,'invalid');
      // Once excluded, a racing result may be metered but cannot reach
      // synthesis. Do not promise a native abort before it is acknowledged.
      transaction(()=>excludePart(db,id,attempt,part));
      let stopped=false;
      try{
        const r=await transport(new URL('/stop',dest.url),{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
          headers:{Authorization:'Bearer '+dest.key,'Content-Type':'application/json'},
          body:JSON.stringify({taskId:id,workspaceId:owner,attempt,part})});
        stopped=r.ok&&(await r.json()).stopped===true;
      }catch{}
      return {id,excluded:true,stopped};
    }
    if(action==='resume'){
      if(reviewed!==true)fail(409,'review_required');
      return transaction(()=>resume(owner,id,attempt,direction.trim(),limits,effect));
    }
    const wanted=action==='steer'?direction.trim():'';
    const held=transaction(()=>{
      if(wanted&&row(id)?.resumes>=runtime(owner).resumes)fail(409,'conflict');
      const accepted=run(`UPDATE task_controls SET pending=? WHERE job=? AND attempt=? AND pending IS NULL
        AND EXISTS(SELECT 1 FROM agent_jobs WHERE owner=? AND id=? AND state='running' AND updated=?)`,wanted,id,attempt,owner,id,attempt);
      if(!accepted.changes)fail(409,'conflict');
      // Web and worker have independent rollout timers. An older worker
      // records the attempt but cannot create its gate. Reconstruct only
      // before any signed model admission on this specific attempt.
      const plan=JSON.parse(row(id).plan||'null');
      if(guardedTurn(plan)&&one("SELECT 1 FROM sqlite_schema WHERE name='agent_activity'")&&
        !one("SELECT 1 FROM agent_activity WHERE job=? AND created>=? AND kind='agent-request'",id,attempt)){
        run(`INSERT INTO task_skill_gates VALUES(?,?,'preparing') ON CONFLICT(job) DO UPDATE
          SET attempt=excluded.attempt,state='preparing' WHERE attempt<>excluded.attempt`,id,attempt);
      }
      return run("UPDATE task_skill_gates SET state='cancelled' WHERE job=? AND attempt=? AND state='preparing'",id,attempt).changes===1;
    });
    try{
      const r=await transport(new URL('/stop',dest.url),{method:'POST',redirect:'error',signal:AbortSignal.timeout(30000),
        headers:{Authorization:'Bearer '+dest.key,'Content-Type':'application/json'},
        body:JSON.stringify({taskId:id,workspaceId:one("SELECT 1 FROM sqlite_schema WHERE name='task_lanes'")&&one('SELECT workspace FROM task_lanes WHERE job=? AND owner=?',id,owner)?.workspace||owner,attempt})});
      if(!r.ok||(await r.json()).stopped!==true)throw Error();
      return {id,requested:true};
    }catch{
      // The model bridge can still block the first request. The job stays
      // running until the worker gets a receipt for this exact attempt.
      if(held)return {id,requested:true};
      run('UPDATE task_controls SET pending=NULL WHERE job=? AND attempt=?',id,attempt);
      fail(409,'stop_unconfirmed');
    }
  }
  function paused(job,checkpoint=[]){
    const x=row(job.id);
    if(!x||x.attempt!==job.updated)throw Error();
    const plan=JSON.parse(x.plan||'{}');
    // Parallel outcomes are individually checkpointed by signed receipts,
    // and may finish in any order. Never overwrite them from a broker reply.
    if(plan.parts)checkpoint=plan.checkpoint||[];
    if(!Array.isArray(checkpoint)||checkpoint.length>3||checkpoint.some((v,i)=>!v||(plan.parts?!plan.team.includes(v.role):v.role!==plan.team?.[i])||
       typeof v.text!=='string'||v.text.length>3600))throw Error();
    if(!run("UPDATE agent_jobs SET state='paused',updated=? WHERE id=? AND owner=? AND state='running' AND updated=?",
      Date.now(),job.id,job.owner,job.updated).changes)return;
    run('UPDATE task_controls SET plan=?,pending=NULL WHERE job=?',JSON.stringify({...plan,checkpoint}),job.id);
    if(one("SELECT 1 FROM sqlite_schema WHERE name='task_reviews'"))
      run("UPDATE task_reviews SET state='expired' WHERE job=? AND kind='tool' AND state='pending'",job.id);
    if(x.pending){
      // A permission change or newer project turn leaves the task paused.
      try{transaction(()=>resume(job.owner,job.id,x.attempt,x.pending))}catch{}
    }
  }
  // An older worker treats a relay refusal as an ordinary text response.
  // Persist the signed refusal before replying. A late result can no longer
  // match the old running claim, even if the owner immediately resumes.
  function blockedTurn(owner,id,attempt){
    return transaction(()=>{
      const job={owner,id,updated:attempt},x=row(id);
      if(gate(job)!=='blocked'||x?.attempt!==attempt||x.pending===null)return;
      const plan=JSON.parse(x.plan||'null');
      if(!guardedTurn(plan))return;
      paused(job,plan.checkpoint);
    });
  }
  return {act,claim,bind,info,paused,gate,blockedTurn,plan:id=>JSON.parse(row(id)?.plan||'null')};
}
