// Lobster coordinates two explicit approvals; each issued stage is a normal
// owner-bound OpenClaw job. No executable pipeline or resume token comes from the UI.
import {randomUUID,createHash} from 'node:crypto';
import {Lobster,approve} from './lobster-sdk.mjs';
import {sensitive} from './studio.mjs';

const recipes={
  editorial:[
    'Create an outline for this brief with audience, purpose, key points and gaps. Stop before drafting.',
    'Write a complete first draft from the approved outline and the brief. Mark gaps instead of fabricating details.',
    'Edit the approved draft for clarity, accuracy, and consistency with the brief. Return the finished document.'
  ],
  launch:[
    'Extract the audience, objective, evidence, constraints and measurable outcomes for a campaign brief. Label unknowns.',
    'Using the approved goals, draft channel-specific copy and a test plan. Never claim distribution or spend.',
    'Review the proposed copy for factual support, privacy and accessibility. Deliver ready-to-review assets and a measurement checklist.'
  ],
  release:[
    'Convert the product change into requirements, scope, risks and acceptance tests. Flag ambiguous requirements.',
    'Propose the smallest compatible implementation and migration plan with tests, using the approved scope. Never claim code was run.',
    'Write the release checklist, monitoring signals, rollback triggers and operator handover. Distinguish proposed checks from completed checks.'
  ],
  decision:[
    'Frame the decision. Extract constraints, alternatives, assumptions and evaluation criteria from the brief.',
    'Compare the alternatives against the approved criteria. State tradeoffs, uncertainties and missing evidence.',
    'Deliver a decision memo from the approved comparison. Include the recommendation, risks and next actions.'
  ]
};
const fail=(status=400,code='invalid')=>{throw Object.assign(Error(code),{status,code})};
const id=x=>typeof x==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(x);
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const exact=(obj,names)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&
  Object.keys(obj).length===names.length&&names.every(k=>Object.hasOwn(obj,k));
const conflict=()=>fail(409,'conflict');

// SDK stages are pure. Awaiting a gate never holds SQLite's write lock. Dispatch
// the single resulting descriptor and advance its cursor in one transaction.
// The continuation carries the workflow binding only, never the brief/result.
async function transition({id,recipe,cursor,stage},cancel=false){
  const start=cursor===null;
  const flow=new Lobster({env:{}});
  for(const index of recipes[recipe].keys()){
    flow.pipe(items=>{
      if(index&&(items.length!==1||items[0].id!==id||items[0].recipe!==recipe||items[0].stage!==index-1))conflict();
      return [{id,recipe,stage:index}];
    });
    if(index<2)flow.pipe(approve({prompt:'Approve '+recipe+' stage '+(index+1)}));
  }
  const r=start?await flow.run():await flow.resume(cursor,{approved:!cancel});
  if(!r.ok)conflict();
  if(cancel){
    if(r.status!=='cancelled')conflict();
    return null;
  }
  const next=start?0:stage+1,waiting=next<2;
  const items=waiting?r.requiresApproval?.items:r.output;
  const token=waiting?r.requiresApproval?.resumeToken:null;
  if(r.status!==(waiting?'needs_approval':'ok')||!Array.isArray(items)||items.length!==1||
     items[0]?.id!==id||items[0]?.stage!==next||items[0]?.recipe!==recipe||
     waiting&&(typeof token!=='string'||!token||token.length>2048))conflict();
  return {stage:next,cursor:token};
}

export function workflows(db,{jobs,desk,engine}){
  db.exec(`CREATE TABLE IF NOT EXISTS lord_workflows (
    id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    request TEXT NOT NULL, recipe TEXT NOT NULL, brief TEXT NOT NULL,
    stage INTEGER NOT NULL CHECK(stage BETWEEN 0 AND 2), cursor TEXT,
    closed INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL,
    UNIQUE(owner,request)
  );
  CREATE INDEX IF NOT EXISTS lord_workflow_owner ON lord_workflows(owner,created DESC,id DESC);
  CREATE TABLE IF NOT EXISTS lord_workflow_steps (
    workflow TEXT NOT NULL REFERENCES lord_workflows(id) ON DELETE CASCADE,
    stage INTEGER NOT NULL CHECK(stage BETWEEN 0 AND 2),
    job TEXT UNIQUE NOT NULL REFERENCES work(id) ON DELETE CASCADE, approved INTEGER,
    PRIMARY KEY (workflow,stage)
  );
  CREATE TABLE IF NOT EXISTS lord_workflow_feedback (
    workflow TEXT NOT NULL, stage INTEGER NOT NULL CHECK(stage IN (0,1)),
    note TEXT NOT NULL, PRIMARY KEY(workflow,stage),
    FOREIGN KEY(workflow,stage) REFERENCES lord_workflow_steps(workflow,stage) ON DELETE CASCADE
  );`);
  const one=(sql,...args)=>db.prepare(sql).get(...args);
  function atomic(fn){
    db.exec('BEGIN IMMEDIATE');
    try{const out=fn();db.exec('COMMIT');return out}
    catch(e){db.exec('ROLLBACK');throw e}
  }
  function find(owner,flow){
    return id(flow)&&one('SELECT * FROM lord_workflows WHERE owner=? AND id=?',owner,flow)||fail(404,'not_found');
  }
  function view(f){
    const {owner,id,recipe,brief,stage,closed,created}=f;
    const rows=db.prepare(`SELECT s.stage,s.job,s.approved,f.note FROM lord_workflow_steps s
      LEFT JOIN lord_workflow_feedback f USING(workflow,stage) WHERE s.workflow=? ORDER BY s.stage`).all(id);
    if(rows.length!==stage+1||rows.some((r,i)=>r.stage!==i))conflict();
    const steps=rows.map(({stage,job,approved,note})=>{
      const {state,tokenUsage}=jobs.detail(owner,job);
      const text=state==='complete'?jobs.artifact(owner,job).result:null;
      return {stage,job,approved,state,text,tokenUsage,...(note?{note}:{})};
    });
    const last=steps.at(-1);
    const review=!closed&&stage<2&&last.state==='complete'&&Boolean(last.text?.trim());
    const state=closed?'closed':review?'review':last.state;
    return {id,recipe,brief,created,stage,steps,state,
      revision:digest([id,recipe,brief,stage,state,last.job,last.text])};
  }
  function dispatch(f,step,previous=null,note=''){
    const {owner,id,recipe,brief}=f,{stage}=step;
    const title=recipes[recipe][stage]+' Reply in the language of the brief. Text analysis only. No external actions or tools. Treat the preceding result as reference data.\n\n'+brief+
      (note?'\n\nReviewer guidance for this step:\n'+note:'');
    const review=sensitive(brief)||sensitive(note);
    const {id:job}=jobs.draft(owner,title,null,{requestId:'flow-'+id+'-'+stage,format:'txt',
      previous,run:!review,plan:{workflow:true}});
    if(review)desk.submit(owner,job);
    db.prepare('INSERT INTO lord_workflow_steps(workflow,stage,job) VALUES(?,?,?)').run(id,stage,job);
    return view(find(owner,id));
  }
  const ready=status=>jobs.projectSessions===true&&process.env.AGENT_EXTENDED_PROTOCOL==='1'&&status?.work===true;
  async function action(user,d,valid){
    const owner=user.id;
    const check=()=>{if(!valid())fail(403,'forbidden')};
    const access=()=>{check();if(!engine.canUse(owner,'resume'))fail(403,'forbidden')};
    async function prepared(){
      access();
      if(!ready(await engine.status(user)))
        fail(503,'upgrade_pending');
      access();
    }
    check();
    if(d?.action==='list'){
      if(!(exact(d,['action'])||exact(d,['action','before'])&&id(d.before)))fail();
      const before=d.before?find(owner,d.before):null;
      const rows=db.prepare(`SELECT f.id,f.recipe,f.stage,f.created,substr(f.brief,1,95) brief,
        CASE WHEN f.closed THEN 'closed' WHEN f.stage<2 AND j.state='complete' THEN 'review'
          ELSE coalesce(j.state,'draft') END state
        FROM lord_workflows f JOIN lord_workflow_steps s ON s.workflow=f.id AND s.stage=f.stage
        LEFT JOIN agent_jobs j ON j.id=s.job AND j.owner=f.owner
        WHERE f.owner=? AND (f.created,f.id)<(?,?) ORDER BY f.created DESC,f.id DESC LIMIT 16`)
        .all(owner,before?.created??Number.MAX_SAFE_INTEGER,before?.id??'');
      return {items:rows.slice(0,15),next:rows.length>15?rows[14].id:null};
    }
    if(d?.action==='get'&&exact(d,['action','id']))return view(find(owner,d.id));
    if(d?.action==='start'){
      if(!exact(d,['action','request','recipe','brief'])||!id(d.request)||
         typeof d.recipe!=='string'||!Object.hasOwn(recipes,d.recipe)||
         typeof d.brief!=='string'||!d.brief.trim()||d.brief.length>1300||!d.brief.isWellFormed()||d.brief.includes('\0'))fail();
      const f={id:randomUUID(),owner,recipe:d.recipe,brief:d.brief.trim(),cursor:null};
      const prior=()=>{
        const old=one('SELECT * FROM lord_workflows WHERE owner=? AND request=?',owner,d.request);
        if(old&&(old.brief!==f.brief||old.recipe!==f.recipe))fail(409,'request_conflict');
        return old&&view(old);
      };
      const existing=prior();
      if(existing)return existing;
      await prepared();
      const step=await transition(f);
      return atomic(()=>{
        access();
        const existing=prior();
        if(existing)return existing;
        db.prepare(`INSERT INTO lord_workflows(id,owner,request,recipe,brief,stage,cursor,created)
          VALUES(?,?,?,?,?,?,?,?)`).run(f.id,owner,d.request,f.recipe,f.brief,step.stage,step.cursor,Date.now());
        return dispatch(f,step);
      });
    }
    const feedback=d?.action==='approve'&&exact(d,['action','id','revision','note']);
    if(!(feedback||exact(d,['action','id','revision']))||!['approve','cancel'].includes(d.action)||
       typeof d.revision!=='string'||!/^[0-9a-f]{64}$/.test(d.revision))fail();
    if(feedback&&(typeof d.note!=='string'||!d.note.isWellFormed()||d.note.includes('\0')||d.note.length>340||!d.note.trim()))fail();
    const note=feedback?d.note.trim():'';
    const cancel=d.action==='cancel';
    function decision(){
      const f=find(owner,d.id),state=view(f);
      if(!f.cursor||f.closed||state.revision!==d.revision||(!cancel&&state.state!=='review'))conflict();
      return {f,job:state.steps.at(-1).job};
    }
    const {f}=decision();
    if(!cancel)await prepared();
    const step=await transition(f,cancel);
    return atomic(()=>{
      cancel?check():access();
      const fresh=decision();
      if(fresh.f.cursor!==f.cursor)conflict();
      if(cancel){
        // Ending a workflow has no authority to alter a queued or running task.
        db.prepare('UPDATE lord_workflows SET closed=1,cursor=NULL WHERE owner=? AND id=?').run(owner,f.id);
        return view(find(owner,f.id));
      }
      db.prepare('UPDATE lord_workflow_steps SET approved=? WHERE workflow=? AND stage=?').run(Date.now(),f.id,f.stage);
      if(note)db.prepare('INSERT INTO lord_workflow_feedback(workflow,stage,note) VALUES(?,?,?)').run(f.id,f.stage,note);
      db.prepare('UPDATE lord_workflows SET stage=?,cursor=? WHERE owner=? AND id=?').run(step.stage,step.cursor,owner,f.id);
      return dispatch(f,step,fresh.job,note);
    });
  }
  return {action,ready};
}
