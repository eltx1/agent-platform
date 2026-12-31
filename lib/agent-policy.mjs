import {readerAddress} from '../public/agent-intent.js';
import {presentation} from './chat-extras.mjs';
import {affinity} from './model-performance.mjs';
import {strategy,taskEffort,arithmeticOnly,plainInput} from './effort.mjs';
import {publicReadUrl,scopedOpen} from './read-scope.mjs';
import {guideById} from './lord-guides.mjs';
import {assistantBinding} from './assistant-policy.mjs';
import {finishPart,reservePart,settlePart} from './team-turns.mjs';
import {validatePlan,admitTurn,guardedTurn,takeAcpTurn} from './task-controls.mjs';
import {createHash,createHmac,randomUUID,timingSafeEqual} from 'node:crypto';
import {isIP} from 'node:net';
const deny=()=>{throw Object.assign(Error('forbidden'),{status:403,code:'forbidden'})};
const keyOf=id=>createHash('sha256').update('lord-runtime-v1:'+id).digest('hex');
// Ticket text is still shown exactly as received. Equivalence here is
// deliberately narrow. Object key order and formatting are immaterial,
// but typed values, literal strings and ordered steps must stay distinct.
function actionFingerprint(detail){
  try{
    detail=JSON.stringify(JSON.parse(detail),(_,value)=>
      value&&typeof value==='object'&&!Array.isArray(value)
        ?Object.fromEntries(Object.keys(value).sort().map(k=>[k,value[k]])):value);
  }catch{} // Legacy approvals can be plain text.
  return createHash('sha256').update(detail).digest('hex');
}
// Explicit page-reader directive in the owner's task only. Never derive a
// navigation from a document, model reply, project memory or another tab.
export function pageRequest(title){
  if(typeof title!=='string')return null;
  const match=/^(Read page|اقرأ الصفحة) (https:\/\/[^\s\\?#@]{3,700})\r?\n([^\0]{1,1200})$/iu.exec(title);
  if(!match||!match[3].trim())return null;
  const url=readerAddress(match[2]);
  if(!url||isIP(new URL(url).hostname))return null;
  return {url,question:match[3].trim(),ar:match[1].startsWith('ا')};
}
// Only the persisted user instruction may opt out. Recognize a standalone
// directive or a trailing modifier, never a quoted phrase or tool payload.
function textOnly(title){
  if(typeof title!=='string')return false;
  // Normalize the modifier only for classification. Keep the original
  // prompt and the boundaries below, including quotation marks, intact.
  const task=title.trim().normalize('NFC')
    .replace(/(^|[\s.!?؛،,;:؟(])(?:ب?دون|من\s+غير)\s+(?:استخدام\s+)?(?:[أا]ي\s+)?[أا]دوات(?=$|[\s.!?؛،,;:؟)])/gu,'$1بدون أدوات')
    .replace(/\bwithout\s+any\s+tools\b/giu,'without tools');
  const directive=/(?:^|[.!?؛،,;:؟(\n]\s*|(?:^|\s)please\s+)(?:no\s+tools|without\s+tools|(?:بدون|من\s+غير)\s+[أا]دوات)(?=\s*(?:$|[.!?؛،,;:؟)\n]))/iu;
  return directive.test(task)||/\s(?:(?:no|without)\s+tools|(?:بدون|من\s+غير)\s+[أا]دوات)(?=\s*(?:$|[.!?؛،,;:؟]))/iu.test(task)
    ||/^(?:without\s+tools|(?:بدون|من\s+غير)\s+[أا]دوات)\s/iu.test(task);
}
// Only trust the persisted binding. The relay and the user's prompt cannot
// choose a different role or opt out of the permission check for a thread.
export function jobAllowed(db,owner,id,canUse){
  const row=db.prepare(`SELECT p.role,s.specialist,s.sessionGroup
    FROM agent_jobs j LEFT JOIN project_tasks p ON p.id=j.id
    LEFT JOIN agent_specialists s ON s.job=j.id
    WHERE j.owner=? AND j.id=?`).get(owner,id);
  if(!row||row.specialist&&row.specialist!==row.role)return false;
  if(db.prepare("SELECT 1 FROM sqlite_schema WHERE name='task_controls'").get()){
    const plan=db.prepare('SELECT plan FROM task_controls WHERE job=?').get(id)?.plan;
    if(plan)try{
      const bound=JSON.parse(plan);
      validatePlan(bound,row.role,k=>canUse(owner,k));
      if(bound.assistant){
        if(row.role!==null||row.sessionGroup!==null)return false;
        assistantBinding(db,owner,bound,k=>canUse(owner,k));
      }
      if(bound.hub&&!guideById(db,owner,bound.hub))return false;
    }catch{return false}
  }
  // Pre-upgrade Studio drafts have project_tasks but no agent_specialists.
  return row.role===null||canUse(owner,row.role)===true&&
    (row.sessionGroup===null||canUse(owner,'continuity')===true);
}
export function agentPolicy(db,{key,readerKey,product,ai,live,browserEnabled=()=>true,canUse=null,output=null,repository=null,blockedTurn=null,relayStats=null}){
  const probes=new Map(),nonces=new Map(),calls=new Map(),readers=new Map(),openings=new Map();
  // A preview permission dies on restart and carries no browser data.
  // Only a signed public read or matched navigation arms a short window.
  const navigating=new Map(),previews=new Map();
  const one=(q,...args)=>db.prepare(q).get(...args);
  function preview(owner,id,attempt){
    const window=previews.get(id);
    if(!window||window.owner!==owner||window.attempt!==attempt)return null;
    if(window.expires<=Date.now()||!browserEnabled(owner)||pending(owner,id)){
      previews.delete(id);
      return null;
    }
    return window;
  }
  function arm(job,now){
    const row=one("SELECT * FROM agent_jobs WHERE id=? AND owner=? AND state='running'",job.job,job.owner);
    if(Number.isSafeInteger(row?.updated)&&!job.workspace)previews.set(job.job,{owner:job.owner,attempt:row.updated,expires:now+35000});
  }
  // Keep only milestones from verified callbacks. The existing review supplies
  // the decision even if the relay disconnects while awaiting the owner.
  db.exec(`CREATE TABLE IF NOT EXISTS agent_activity(
    seq INTEGER PRIMARY KEY, job TEXT NOT NULL REFERENCES agent_jobs(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK(kind IN ('page-review','page-released','page-read','page-analysis',
      'agent-request','agent-response','browser-read','browser-review','browser-released','browser-blocked')),
    review TEXT, created INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS agent_activity_job ON agent_activity(job,seq);
  CREATE TABLE IF NOT EXISTS agent_tab_opens(
    seq INTEGER PRIMARY KEY, job TEXT NOT NULL REFERENCES agent_jobs(id) ON DELETE CASCADE, created INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS agent_tab_opens_job ON agent_tab_opens(job,seq);
  CREATE TABLE IF NOT EXISTS agent_tab_loads(
    opened INTEGER PRIMARY KEY REFERENCES agent_tab_opens(seq) ON DELETE CASCADE, created INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS agent_page_proof(
    job TEXT PRIMARY KEY REFERENCES agent_jobs(id) ON DELETE CASCADE,
    owner TEXT NOT NULL,url TEXT NOT NULL,snapshot TEXT NOT NULL
  );
  CREATE TRIGGER IF NOT EXISTS clear_page_proof AFTER UPDATE OF state ON agent_jobs
    WHEN NEW.state!='running' BEGIN DELETE FROM agent_page_proof WHERE job=NEW.id; END;
  CREATE TABLE IF NOT EXISTS agent_action_releases(
    job TEXT NOT NULL REFERENCES agent_jobs(id) ON DELETE CASCADE,
    ticket TEXT NOT NULL UNIQUE, fingerprint TEXT NOT NULL, released INTEGER NOT NULL,
    PRIMARY KEY(job,fingerprint)
  );`);
  const insert=db.prepare('INSERT INTO agent_activity(job,kind,review,created) VALUES (?,?,?,?)');
  // The original activity table has a fixed CHECK list. Keep it intact for
  // existing deployments. Only persist successful, allowlisted operations.
  if(repository)db.exec(`CREATE TABLE IF NOT EXISTS agent_repository_activity(
    seq INTEGER PRIMARY KEY, job TEXT NOT NULL REFERENCES agent_jobs(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK(kind IN ('repository-list','repository-read','repository-stage','repository-restore')),
    created INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS agent_repository_activity_job ON agent_repository_activity(job,seq);`);
  function activity(owner,job){
    const now=Date.now(),events=[];
    const append=(kind,created)=>{
      if(Number.isSafeInteger(created)&&created>=0&&created<=8640000000000000)events.push({kind,created});
    };
    function decision(row){
      if(row.state==='approved'||row.state==='declined')append(row.state,row.decided);
      else if(row.state==='expired'||(row.state==='pending'&&row.expires<=now))append('expired',row.expires);
    }
    // Preflight reviews exist before the job is queued, including on drafts.
    const reviews=db.prepare(`SELECT created,state,decided,expires FROM task_reviews
      WHERE owner=? AND job=? AND kind='task' ORDER BY created DESC LIMIT 16`).all(owner,job);
    for(const row of reviews.reverse()){
      append('task-review',row.created);
      decision(row);
    }
    const rows=db.prepare(`SELECT a.kind,a.created,r.state,r.decided,r.expires FROM agent_activity a
      JOIN agent_jobs j ON j.id=a.job
      LEFT JOIN task_reviews r ON r.id=a.review AND r.job=a.job AND r.owner=j.owner AND r.kind='tool'
      WHERE j.owner=? AND a.job=? ORDER BY a.seq DESC LIMIT 80`).all(owner,job);
    for(const row of rows.reverse()){
      append(row.kind,row.created);
      decision(row);
    }
    const tabs=db.prepare(`SELECT a.created,l.created loaded FROM agent_tab_opens a JOIN agent_jobs j ON j.id=a.job
      LEFT JOIN agent_tab_loads l ON l.opened=a.seq
      WHERE j.owner=? AND a.job=? ORDER BY a.seq DESC LIMIT 64`).all(owner,job);
    for(const row of tabs.reverse()){
      append('browser-tab-open',row.created);
      if(row.loaded!=null)append('browser-tab-loaded',row.loaded);
    }
    if(repository){
      const changes=db.prepare(`SELECT a.kind,a.created FROM agent_repository_activity a
        JOIN agent_jobs j ON j.id=a.job WHERE j.owner=? AND a.job=? ORDER BY a.seq DESC LIMIT 45`).all(owner,job);
      for(const row of changes.reverse())append(row.kind,row.created);
    }
    return events.sort((a,b)=>a.created-b.created);
  }
  function current(hash){
    const lanes=one("SELECT 1 FROM sqlite_schema WHERE name='task_lanes'");
    if(lanes)return db.prepare(`SELECT t.*,l.workspace FROM ai_tasks t JOIN agent_jobs j ON j.id=t.job AND j.owner=t.owner
      LEFT JOIN task_lanes l ON l.job=j.id WHERE j.state='running'`).all().find(r=>keyOf(r.workspace??r.owner)===hash);
    return db.prepare("SELECT t.* FROM ai_tasks t JOIN agent_jobs j ON j.id=t.job AND j.owner=t.owner WHERE j.state='running'").all()
      .find(row=>keyOf(row.owner)===hash);
  }
  function pending(owner,job){
    return one("SELECT id,detail,expires FROM task_reviews WHERE kind='tool' AND job=? AND owner=? AND state='pending' AND expires>?",job,owner,Date.now())??null;
  }
  async function serve(req){
    if(!live||!key||req.socket.remoteAddress!=='127.0.0.1'||req.headers.host!=='127.0.0.1:24417'||req.headers.origin||req.headers['x-forwarded-for']||req.headers.cookie)deny();
    const reader=req.headers['x-lord-reader']==='1';
    if(reader&&!readerKey)deny();
    const chunks=[];let size=0;
    for await(const part of req){if((size+=part.length)>(reader?126000:82000))deny();chunks.push(part)}
    const data=Buffer.concat(chunks),expected=createHmac('sha256',reader?readerKey:key).update(reader?'lord-reader/1\n':'lord-ai-relay/1\n').update(data).digest();
    const mac=Buffer.from(String(req.headers['x-lord-signature']||''),'hex');
    if(mac.length!==expected.length||!timingSafeEqual(mac,expected))deny();
    const d=JSON.parse(data),now=Date.now();
    for(const map of [probes,nonces,calls,readers,openings,navigating,previews])for(const [k,entry] of map)if(entry.expires<=now)map.delete(k);
    if(!Number.isSafeInteger(d.at)||Math.abs(now-d.at)>20000||!/^[a-f0-9-]{36}$/.test(d.nonce)||nonces.has(d.nonce)||!/^[a-f0-9]{64}$/.test(d.owner))deny();
    nonces.set(d.nonce,{expires:now+45000});
    // Only a signed, short-lived deployment probe may run without a real application task.
    if(!reader&&d.action==='probe'){probes.set(d.owner,{expires:now+900000});return {ok:true}}
    if(!reader&&output&&['chat.select','chat.result','chat.rejected','chat.outage'].includes(d.action))return output.chatPolicy(d);
    const job=current(d.owner);
    if(!job){
      if(!reader&&d.action==='select'&&probes.has(d.owner))return {probe:true};
      deny();
    }
    // The same job ID may re-enter the queue. A delayed model callback
    // from the previous attempt must never release a browser operation.
    const attempt=one("SELECT 1 FROM sqlite_schema WHERE name='task_controls'")?
      one('SELECT *,plan IS NOT NULL restricted FROM task_controls WHERE job=?',job.job):null;
    const changed=()=>output?.changed?.(job,attempt?.attempt);
    const note=(kind,review=null)=>{
      insert.run(job.job,kind,review,now);
      changed();
    };
    const allowed=()=>!canUse||jobAllowed(db,job.owner,job.job,canUse);
    const block=ticket=>{
      if(ticket)db.prepare(`UPDATE task_reviews SET state='expired',expires=min(expires,?)
        WHERE owner=? AND job=? AND id=? AND kind='tool' AND state='pending'`).run(now,job.owner,job.job,ticket);
      previews.delete(job.job);
      note('browser-blocked');
      return {allow:false,stopped:true};
    };
    const revoked=ticket=>ticket?{...block(ticket),revoked:true}:{allow:false,stopped:true,revoked:true};
    // The worker may still be settling the last call while /stop is
    // outstanding. An empty pending direction means STOP, not idle.
    // Never release an approved browser action or a new model round then.
    const stopping=attempt?.pending!=null;
    if(stopping&&d.action==='select'&&!attempt.restricted){
      openings.delete(job.job);navigating.delete(job.job);previews.delete(job.job);
      return {stopped:true};
    }
    const github=Boolean(repository&&attempt?.plan&&JSON.parse(attempt.plan).repository);
    if(!reader&&d.action==='repository'){
      const valid=()=>github&&d.job===job.job&&d.attempt===attempt.attempt&&allowed()&&
        one("SELECT 1 FROM agent_jobs j JOIN task_controls t ON t.job=j.id WHERE j.id=? AND j.owner=? AND j.state='running' AND t.attempt=?",job.job,job.owner,d.attempt);
      if(!valid())deny();
      const value=await repository.tool(job.owner,job.job,d.args,valid);
      if(!valid())deny();
      if(['list','read','stage','restore'].includes(d.args?.action)){
        db.prepare('INSERT INTO agent_repository_activity(job,kind,created) VALUES (?,?,?)')
          .run(job.job,'repository-'+d.args.action,Date.now());
        changed();
      }
      return value;
    }
    if(reader){
      if(d.job!==job.job)deny();
      if(d.action==='team.finish'&&allowed())return finishPart(db,job.job,attempt?.attempt,JSON.parse(attempt?.plan||'null'),d);
      if(d.action==='live.text'&&output&&allowed())return output.accept(job,attempt?.attempt,d);
      const page=pageRequest(one('SELECT title FROM work WHERE id=?',job.job)?.title);
      if(!page)deny();
      const rec=readers.get(job.job);
      if(d.action==='begin'){
        if(!browserEnabled(job.owner)||rec||one("SELECT 1 FROM agent_activity WHERE job=? AND kind='page-released'",job.job)||one("SELECT 1 FROM task_reviews WHERE kind='tool' AND job=?",job.job))deny();
        ai.select(product.entitlement(job.owner,now,false).code,'agent',job.owner);
        const ticket=randomUUID(),detail=JSON.stringify([{action:'open',url:page.url}],null,2);
        const direct=!!publicReadUrl(page.url);
        if(!direct){
          db.prepare("INSERT INTO task_reviews VALUES(?,?,?,'tool',?,'pending',?,?,NULL)").run(ticket,job.owner,job.job,detail,now+45000,now);
          note('page-review',ticket);
        }
        readers.set(job.job,{owner:d.owner,attempt:attempt?.attempt,ticket,page,direct,expires:now+160000});
        return {ticket};
      }
      if(!rec||rec.owner!==d.owner||rec.attempt!==attempt?.attempt||d.ticket!==rec.ticket||rec.page.url!==page.url||rec.page.question!==page.question)deny();
      if(!browserEnabled(job.owner)){
        readers.delete(job.job);
        block(rec.ticket);
        if(d.action==='permit')return {stopped:true};
        deny();
      }
      if(d.action==='permit'&&!rec.granted){
        if(rec.direct){
          if(!allowed()||!publicReadUrl(page.url))return block();
          rec.granted=true;
          arm(job,now);
          note('page-released');
          return {url:rec.page.url};
        }
        const r=one("SELECT state,expires FROM task_reviews WHERE id=? AND owner=? AND job=?",rec.ticket,job.owner,job.job);
        if(r?.state==='pending'&&r.expires>now)return {waiting:true};
        if(r?.state!=='approved'||r.expires<=now){readers.delete(job.job);changed();return {stopped:true}}
        rec.granted=true;
        note('page-released');
        return {url:rec.page.url};
      }
      if(d.action==='snapshot'&&rec.granted&&!rec.snapshot&&typeof d.text==='string'&&d.text.trim()&&d.text.length<=20000){
        previews.delete(job.job);
        rec.snapshot=d.text;
        note('page-read');
        return {ok:true};
      }
      deny();
    }
    if(d.action==='select'){
      // Only the immediately following bound turn can complete a reviewed
      // open. Intervening calls, restarts and revoked permissions invalidate it.
      const nav=navigating.get(job.job);
      navigating.delete(job.job);previews.delete(job.job);
      const opening=openings.get(job.job);
      openings.delete(job.job);
      if(!allowed())return revoked();
      const e=product.entitlement(job.owner,now,false);
      const restricted=attempt?.restricted;
      const plan=restricted?JSON.parse(attempt.plan):null;
      const parallel=!!plan?.parts;
      if(plan?.acp){
        if(!takeAcpTurn(db,job.job,attempt.attempt,d.teamTicket))deny();
      }else if(parallel&&(!d.teamTicket||!product.budget?.live)||!parallel&&d.teamTicket)deny();
      // Role comes only from an attempt-bound ticket. The lead retains the
      // original task route and each child stays under the same owner's policy.
      const role=parallel&&typeof d.teamTicket==='string'&&one(
        "SELECT role FROM task_team_turns WHERE job=? AND attempt=? AND ticket=? AND state='waiting'",
        job.job,attempt.attempt,d.teamTicket)?.role;
      const kind=role&&plan.team.includes(role)?(role==='coding'?'coding':'reasoning'):ai.jobKind?.(job.job);
      const mode=strategy(taskEffort(db,job.job));
      const policy=ai.select(e.code,'agent',job.owner,mode.strong&&kind==='simple'?'reasoning':kind);
      if(restricted&&guardedTurn(JSON.parse(attempt.plan))&&!admitTurn(db,job.job,attempt.attempt)){
        blockedTurn?.(job.owner,job.job,attempt.attempt);
        changed();
        return {stopped:true};
      }
      const title=one('SELECT * FROM work WHERE id=?',job.job)?.title;
      const call=randomUUID(),page=pageRequest(title);
      const prior=one("SELECT id,state FROM task_reviews WHERE owner=? AND job=? AND kind='tool' ORDER BY created DESC,rowid DESC LIMIT 1",job.owner,job.job);
      if(!restricted&&prior&&prior.state!=='approved')return {stopped:true,ar:page?.ar};
      const omitBrowser=!restricted&&!github&&!page&&!prior&&!opening&&(textOnly(title)||arithmeticOnly(title)||
        (['summary','document','json','coding','reasoning'].includes(kind)&&typeof title==='string'&&
          !/https?:|www\.|\.[a-z]{2,6}\b|web|online|search|site|browse|internet|latest|today|current|open |ابحث|دور |نت|افتح|موقع|رابط|تصفح|حاليا|النهارده|اليوم|أحدث|احدث/iu.test(title)));
      const browser=!job.workspace&&!restricted&&!omitBrowser&&browserEnabled(job.owner)===true;
      if(page){
        const rec=readers.get(job.job);
        if(!browser||(!rec?.direct&&prior?.state!=='approved')||!rec?.snapshot||rec.owner!==d.owner||rec.attempt!==attempt?.attempt||rec.page.url!==page.url||rec.page.question!==page.question)deny();
        page.snapshot=rec.snapshot;
        // Only the approved, signed reader can supply evidence to the worker.
        db.prepare('INSERT OR REPLACE INTO agent_page_proof VALUES(?,?,?,?)')
          .run(job.job,job.owner,page.url,page.snapshot);
        readers.delete(job.job);
      }
      const bound=d.bindBrowser===true;
      if(bound&&browser&&!page&&nav&&nav.attempt===attempt?.attempt&&nav.ticket===d.loadedTab){
        db.prepare('INSERT OR IGNORE INTO agent_tab_loads(opened,created) VALUES(?,?)').run(nav.opened,now);
        // No pixels for reviewed actions, redirects, unknown pages or tabs
        // moved by another tool. Close before the next browser action.
        if(nav.direct&&!prior)arm(job,now);
      }
      const style=!restricted&&!page&&!github?presentation(db,job.owner):'';
      let outputLimit=Math.min(e.outputTokens??4096,4096);
      if(mode.brief&&kind==='simple'&&!parallel&&!github&&!page&&title?.length<=160)
        outputLimit=Math.min(outputLimit,1536);
      if(product.budget?.live){
        const plain=!browser&&!github&&Number.isSafeInteger(d.estimatedInput)&&Number.isSafeInteger(d.textInput)&&d.textInput>=64&&d.textInput<=d.estimatedInput;
        let expected=page?Math.ceil(Buffer.byteLength(page.snapshot)/3)+256:plain?d.textInput:d.estimatedInput;
        if(plain&&!page&&!restricted&&kind==='simple')
          expected=plainInput(db,job.owner,job.job,policy.route,title,expected,now);
        if(style&&Number.isSafeInteger(expected))expected+=Math.ceil(Buffer.byteLength(style)/3);
        try{
          if(e.tokens?.enabled&&e.agent===0)deny();
          const receipt=job.job+'/'+call;
          const hold=n=>product.budget.hold(receipt,job.owner,policy,n,expected);
          outputLimit=parallel?reservePart(db,{id:job.job,attempt:attempt.attempt,plan,planCode:e.code,ticket:d.teamTicket,input:expected,
            receipt,maxOutput:outputLimit,hold}):hold(outputLimit);
        }catch(err){
          if(err.code!=='token_cap')throw err;
          if(parallel){changed();return {stopped:true,quota:true}}
          // Prevent a graceful refusal being mistaken for a completed task.
          db.prepare("UPDATE agent_jobs SET state='paused',updated=? WHERE id=? AND owner=? AND state='running'").run(now,job.job,job.owner);
          db.prepare("UPDATE task_reviews SET state='expired' WHERE job=? AND owner=? AND kind='tool' AND state='pending'").run(job.job,job.owner);
          if(attempt)db.prepare('UPDATE task_controls SET pending=NULL WHERE job=? AND attempt=?').run(job.job,attempt.attempt);
          product.budget.notePause(job.job,job.owner,now,err);
          changed();
          return {stopped:true,quota:true};
        }
      }
      calls.set(call,{parallel,tag:affinity(key,d.owner,null,bound?job.job:call,policy.route,d.teamTicket),kind:mode.strong&&kind==='simple'?'reasoning':kind,child:!!role&&plan.team.includes(role),attempt:attempt?.attempt,expires:now+160000,job:job.job,owner:d.owner,policy,browser,bound,page:Boolean(page),
        opening:bound&&browser&&!page&&(opening?.direct||opening?.ticket===prior?.id)?opening:null});
      note(page?'page-analysis':'agent-request');
      return {...(style?{presentation:style}:{}),...(github?{repository:true}:{}),...(output?{liveText:true}:{}),route:policy.route,limit:outputLimit,call,...(bound?{jobId:job.job}:{}),
        ...(browser?{}:{browserEnabled:false}),...(page?{page}:{})};
    }
    const state=calls.get(d.call);
    if(!state||state.owner!==d.owner||state.job!==job.job||state.attempt!==attempt?.attempt)deny();
    if(d.action==='finishOpen'&&!state.used){
      // OpenClaw created a blank tab first. Authorize just the approved URL
      // once, with no second inference and no second model usage record.
      calls.delete(d.call);
      product.budget?.cancel(job.job+'/'+d.call,job.owner);
      const grant=state.opening;
      if(!state.bound||state.page||!state.browser||!grant||grant.expires<=now||
         grant.ticket!==d.ticket||grant.url!==d.url)deny();
      if(!allowed())return revoked();
      if(stopping)return block();
      if(grant.direct&&(grant.attempt!==attempt?.attempt||!scopedOpen(one('SELECT * FROM work WHERE id=?',job.job)?.title,
        JSON.stringify([{action:'open',url:grant.url}]))))return block();
      if(!browserEnabled(job.owner))return block();
      // A verified OpenClaw blank tab is not proof that the destination loaded.
      if(d.tabOpened===true){
        const opened=db.prepare('INSERT INTO agent_tab_opens(job,created) VALUES(?,?)').run(job.job,now).lastInsertRowid;
        navigating.set(job.job,{ticket:grant.ticket,opened,direct:grant.direct===true,attempt:attempt?.attempt,expires:now+60000});
        changed();
      }
      return {allow:true};
    }
    const meta={tag:state.tag,kind:state.kind,channel:'agent',job:job.job,attempt:state.attempt,child:state.child};
    if(d.action==='outage'&&!state.used&&[500,502,503,504].includes(d.timing?.upstreamStatus)){
      // Uncertain spend remains reserved. This receipt only affects health.
      calls.delete(d.call);previews.delete(job.job);
      try{relayStats?.(job.job+'/'+d.call,d.timing,{...meta,rejected:true})}catch{}
      return {ok:true};
    }
    if(d.action==='rejected'&&!state.used){
      previews.delete(job.job);
      try{relayStats?.(job.job+'/'+d.call,d.timing,{...meta,rejected:true})}catch{}
      calls.delete(d.call);product.budget?.cancel(job.job+'/'+d.call,job.owner);return {ok:true};
    }
    if(d.action==='result'&&!state.used){
      previews.delete(job.job);
      state.used=true;
      if(d.navigation||(state.page&&d.detail))deny();
      const receipt=job.job+'/'+d.call;
      const record=()=>ai.meter(receipt,job.owner,state.policy,d.usage);
      const settled=product.budget?.live?product.budget.settle(receipt,job.owner,d.usage,record):record();
      if(settled!==false){
        try{relayStats?.(receipt,d.timing,meta)}catch{/* Metrics cannot interrupt the job after settlement. */}
      }
      // An already consumed inference is always billed. Suppress its response
      // and tool requests if the role or project access was revoked in flight.
      if(state.parallel&&!settlePart(db,receipt,allowed()&&!d.detail&&!d.browser&&!d.invalidPart)){
        calls.delete(d.call);return revoked();
      }
      if(!allowed()){calls.delete(d.call);return revoked()}
      if(stopping&&(d.detail||d.browser===true)){
        calls.delete(d.call);return block();
      }
      if((d.detail||d.browser===true)&&(state.page||!state.browser||!browserEnabled(job.owner))){
        calls.delete(d.call);
        return block();
      }
      if(!d.detail){
        calls.delete(d.call);
        note(d.browser===true&&!state.page?'browser-read':'agent-response');
        return {allow:true};
      }
      if(typeof d.detail!=='string'||d.detail.length>3500)deny();
      const id=randomUUID();
      if(state.bound&&d.browser===true&&scopedOpen(one('SELECT * FROM work WHERE id=?',job.job)?.title,d.detail)){
        // Keep the single-use blank-tab handshake. No pending human review
        // or synthetic owner decision is created for a requested public read.
        state.direct={detail:d.detail,until:now+45000};
        state.ticket=id;
        return {ticket:id,direct:true};
      }
      db.prepare("INSERT INTO task_reviews VALUES(?,?,?,'tool',?,'pending',?,?,NULL)").run(id,job.owner,job.job,d.detail,now+45000,now);
      note('browser-review',id);
      state.ticket=id;return {ticket:id};
    }
    if(d.action==='decision'&&state.ticket&&state.ticket===d.ticket){
      if(stopping){calls.delete(d.call);return block(state.ticket)}
      if(!allowed()){calls.delete(d.call);return revoked(state.ticket)}
      if(!browserEnabled(job.owner)){calls.delete(d.call);return block(state.ticket)}
      if(state.direct){
        calls.delete(d.call);
        const {until,detail}=state.direct;
        if(now>=until||!scopedOpen(one('SELECT * FROM work WHERE id=?',job.job)?.title,detail))return block();
        const [step]=JSON.parse(detail);
        openings.set(job.job,{ticket:state.ticket,url:step.targetUrl??step.url,expires:until,direct:true,attempt:attempt?.attempt});
        note('browser-released');
        return {allow:true};
      }
      const r=one("SELECT state,expires,decided,detail FROM task_reviews WHERE owner=? AND job=? AND id=? AND kind='tool'",job.owner,job.job,state.ticket);
      if(r?.state==='pending'&&r.expires>now)return {waiting:true};
      calls.delete(d.call);
      if(r?.state!=='approved'||r.expires<=now){changed();return {allow:false,stopped:true}}
      if(state.bound&&state.browser&&!state.page&&Number.isSafeInteger(r.decided)&&r.decided<=now&&now-r.decided<45000){
        let steps;
        try{steps=JSON.parse(r.detail)}catch{}
        const step=Array.isArray(steps)&&steps.length===1?steps[0]:null;
        const url=step?.targetUrl??step?.url;
        if(step?.action==='open'&&(step.targetUrl===undefined||step.url===undefined)&&
           typeof url==='string'&&/^https:\/\//i.test(url)){
          openings.set(job.job,{ticket:state.ticket,url,expires:r.decided+45000});
        }
      }
      // Commit before replying to the relay. Losing the response cannot
      // turn a release into proof of non-delivery. Reopening a URL is
      // handled separately by the existing single-use navigation grant.
      let openOnly=false;
      try{
        const actions=JSON.parse(r.detail);
        openOnly=Array.isArray(actions)&&actions.length===1&&actions[0]?.action==='open';
      }catch{}
      if(!openOnly){
        const fingerprint=actionFingerprint(r.detail);
        // Deployments using raw-detail hashes may still have interrupted
        // jobs. Check their original, owner-bound approvals as well.
        const prior=db.prepare('SELECT r.detail FROM agent_action_releases a JOIN task_reviews r ON r.id=a.ticket AND r.job=a.job WHERE a.job=? AND r.owner=?').all(job.job,job.owner);
        if(prior.some(x=>actionFingerprint(x.detail)===fingerprint))return block(state.ticket);
        const saved=db.prepare(`INSERT OR IGNORE INTO agent_action_releases(job,ticket,fingerprint,released)
          SELECT id,?,?,? FROM agent_jobs WHERE id=? AND owner=? AND state='running'`)
          .run(state.ticket,fingerprint,now,job.job,job.owner);
        if(!saved.changes)return block(state.ticket);
      }
      note('browser-released');
      return {allow:true};
    }
    deny();
  }
  return {serve,pending,activity,preview};
}
