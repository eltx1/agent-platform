// OpenClaw 2026.12.6. Rebuild the OpenAI-compatible session route from the
// owner's stored project thread; raw session keys are never accepted from HTTP.
import {cleanMetrics} from './native-session-metrics.mjs';
const hex=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const levels=['off','minimal','low','medium','high','xhigh','max','adaptive','ultra'];
const goals=['active','paused','blocked','usage_limited','budget_limited','complete'];
export function validSession(job){
  if(typeof job?.workspaceId!=='string'||!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(job.workspaceId)||
    !['coding','marketing','research','data'].includes(job.role)||!hex(job.sessionGroup))return false;
  const keys=['action','workspaceId','sessionGroup','role'];
  if(job.action==='session.status')return exact(job,keys);
  if(job.action!=='session.change'||!exact(job,[...keys,'revision','setting','value'])||!hex(job.revision))return false;
  switch(job.setting){
    case 'thinking':return [...levels,'default'].includes(job.value);
    case 'trim':return ['50','100','250'].includes(job.value);
    case 'goal':return ['pause','complete','clear'].includes(job.value);
    case 'branch':case 'rewind':return hex(job.value);
    default:return false;
  }
}

// Validate the reply again after Docker. No transcript, role instructions,
// title, tool data, model, branch identifier or error string may be forwarded.
export function cleanSession(r,job){
  if(exact(r,['error'])&&['conflict','unverified'].includes(r.error))return {error:r.error};
  const invalid=()=>{throw Error('Unverified session')};
  const count=x=>Number.isSafeInteger(x)&&x>=0;
  const nullable=x=>x===null||count(x);
  const date=x=>x===null||count(x)&&x<=8640000000000000;
  const keys=['role','found','revision','state','updated','context','tokens','thinking','levels','goal','branches','turns','editable','applied'];
  if(!validSession(job)||r?.role!==job.role)return invalid();
  if(r.found===false&&job.action==='session.status'&&exact(r,['role','found']))return {role:r.role,found:false};
  if(Object.hasOwn(r,'metrics')){
    if(job.action!=='session.status')return invalid();
    keys.push('metrics');
    try{r={...r,metrics:cleanMetrics(r.metrics)}}catch{return invalid()}
  }
  if(!exact(r,keys)||r.found!==true||!hex(r.revision)||!['idle','busy','archived','done','failed','interrupted','timeout','killed'].includes(r.state)||
    !date(r.updated)||!nullable(r.context)||!nullable(r.tokens)||!['default',...levels,null].includes(r.thinking)||
    !Array.isArray(r.levels)||r.levels.length>levels.length||!r.levels.every(x=>levels.includes(x))||
    ![null,...goals].includes(r.goal)||typeof r.editable!=='boolean'||
    (job.action==='session.status'?r.applied!==null:typeof r.applied!=='boolean'))return invalid();
  if(r.branches!==null&&(!Array.isArray(r.branches)||r.branches.length>40||
    !r.branches.every(b=>exact(b,['token','active','count','updated'])&&hex(b.token)&&typeof b.active==='boolean'&&count(b.count)&&date(b.updated))))return invalid();
  if(r.turns!==null&&(!Array.isArray(r.turns)||r.turns.length>12||
    !r.turns.every(t=>exact(t,['token','at'])&&hex(t.token)&&date(t.at)&&t.at)))return invalid();
  return Object.fromEntries(keys.map(k=>[k,r[k]]));
}

// Serialized into the selected owner's isolated process by native.mjs.
// Never include this function's raw RPC responses in errors or logs.
export async function projectSession(job,rpc,sessionReport){
  const {createHash,randomUUID}=await import('node:crypto');
  const hash=parts=>createHash('sha256').update(JSON.stringify(parts)).digest('hex');
  const {workspaceId,role,sessionGroup,action,setting,value}=job;
  const conflict={error:'conflict'},unverified={error:'unverified'};
  const id=x=>typeof x==='string'&&x.trim()===x&&x.length>0&&x.length<=512;
  const hex=s=>typeof s==='string'&&/^[0-9a-f]{64}$/.test(s);
  if(typeof workspaceId!=='string'||!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(workspaceId)||
    !['coding','marketing','research','data'].includes(role)||!hex(sessionGroup)||
    !['session.status','session.change'].includes(action))return unverified;
  const key='agent:'+role+':openai-user:'+hash(['project',workspaceId,role,sessionGroup]);
  const target={key,agentId:role},thread={sessionKey:key,agentId:role};
  const levels=['off','minimal','low','medium','high','xhigh','max','adaptive','ultra'];
  const goals=['active','paused','blocked','usage_limited','budget_limited','complete'];
  const count=n=>Number.isSafeInteger(n)&&n>=0?n:null;
  const date=n=>count(n)!==null&&n<=8640000000000000?n:null;
  const inspect=async()=>{
    const info=await rpc('sessions.describe',{...target,includeLastMessage:false,includeDerivedTitles:false});
    if(info?.session===null)return null;
    const entry=info?.session;
    if(entry?.key!==key||entry.agentId!==undefined&&entry.agentId!==role||!id(entry.sessionId)||
       entry.lifecycleRevision!=null&&!id(entry.lifecycleRevision))throw Error('Unverified session');
    const sessionId=entry.sessionId;
    const ref=(type,token)=>hash(['lord-session-v1',key,sessionId,type,token]);
    // Metadata only. Do not request derived titles. Never copy an entry id,
    // the branch headline, a model's rationale or the user message outside.
    const [tips,history,metrics]=await Promise.all([
      rpc('sessions.branches.list',thread).catch(()=>null),
      // In v4 a sessionId selector requires a messageId. Request the current
      // page by the owner-derived key and verify BOTH response IDs below.
      rpc('chat.history',{...thread,limit:40,maxBytes:96000,maxChars:80,toolResultMaxChars:1}).catch(()=>null),
      action==='session.status'&&sessionReport?sessionReport(rpc,key,role,sessionId).catch(()=>null):null
    ]);
    const branchIds=new Map(),turnIds=new Map();
    let branches=null,turns=null;
    if(Array.isArray(tips?.branches)&&tips.branches.length<=40&&
       tips.branches.every(b=>id(b?.leafEntryId)&&typeof b.active==='boolean'&&count(b.messageCount)!==null)){
      branches=tips.branches.map(b=>{
        const token=ref('branch',b.leafEntryId);
        branchIds.set(token,b.leafEntryId);
        return {token,active:b.active,count:b.messageCount,updated:typeof b.updatedAt==='string'?date(Date.parse(b.updatedAt)):null};
      });
      if(branchIds.size!==branches.length||branches.filter(b=>b.active).length>1)branches=null;
    }
    const trustedHistory=history?.sessionKey===key&&history.sessionId===sessionId&&Array.isArray(history.messages);
    if(trustedHistory){
      turns=[];
      for(const m of history.messages){
        const entryId=m?.__openclaw?.id;
        if(m?.role!=='user'||!id(entryId)||!date(m.timestamp))continue;
        const token=ref('turn',entryId);
        if(!turnIds.has(token))turns.push({token,at:m.timestamp});
        turnIds.set(token,entryId);
      }
      turns=turns.slice(-12).reverse();
    }
    const available=levels.filter(l=>Array.isArray(entry.thinkingLevels)&&entry.thinkingLevels.some(x=>x?.id===l));
    const thinking=entry.thinkingLevel==null?'default':levels.includes(entry.thinkingLevel)?entry.thinkingLevel:null;
    const goal=goals.includes(entry.goal?.status)&&id(entry.goal.id)?entry.goal.status:null;
    const queue=history?.pendingInputs;
    const busy=entry.hasActiveRun||entry.hasActiveSubagentRun||entry.activeRunIds?.length||entry.backgroundProcessCount||
      ['running','queued'].includes(entry.status)||history?.inFlightRun||queue?.hasQueuedInput||queue?.queuedCount||queue?.total||queue?.items?.length;
    const state=busy?'busy':entry.archived?'archived':['done','failed','interrupted','timeout','killed'].includes(entry.status)?entry.status:'idle';
    const editable=Boolean(!busy&&!entry.archived&&trustedHistory&&queue?.total===0&&Array.isArray(queue.items)&&date(entry.updatedAt)&&!entry.hasAutomation);
    const revision=hash(['lord-session-v1',key,sessionId,entry.lifecycleRevision,entry.updatedAt,entry.activeLeafEntryId,
      entry.lastRunId,state,thinking,available,entry.goal?.id,entry.goal?.updatedAt,goal,branches,turns]);
    const view={role,found:true,revision,state,updated:date(entry.updatedAt),context:count(entry.contextTokens),
      tokens:entry.totalTokensFresh===false?null:count(entry.totalTokens),thinking,levels:available,goal,branches,turns,editable,applied:null};
    // A changing report never invalidates the independent mutation revision.
    if(metrics&&trustedHistory)view.metrics=metrics;
    return {entry,view,branchIds,turnIds};
  };
  try{
    const before=await inspect();
    if(action==='session.status')return before?.view??{role,found:false};
    if(!before||!before.view.editable||before.view.revision!==job.revision)return conflict;
    const {entry,view,branchIds,turnIds}=before;
    const {sessionId}=entry;
    let applied=true;
    if(setting==='thinking'){
      if(!['default',...view.levels].includes(value))return conflict;
      const ack=await rpc('sessions.patch',{...target,expectedSessionId:sessionId,expectedLifecycleRevision:entry.lifecycleRevision??null,
        thinkingLevel:value==='default'?null:value});
      if(ack?.ok!==true||ack.key!==key||ack.entry?.sessionId!==sessionId)return unverified;
    }else if(setting==='goal'){
      if(!view.goal||!['pause','complete','clear'].includes(value)||value==='pause'&&view.goal!=='active'||
         value==='complete'&&view.goal==='complete')return conflict;
      const operationId=randomUUID();
      const base={...thread,sessionId,operationId,issuedAtMs:Date.now(),goalId:entry.goal.id};
      const ack=value==='clear'?await rpc('sessions.goal.clear',base):await rpc('sessions.goal.update',{...base,action:value});
      if(ack?.sessionId!==sessionId||ack.goalId!==entry.goal.id||ack.operationId!==operationId||ack.action!==value||
         ack.status!==(value==='clear'?'cleared':'updated')||ack.runId)return unverified;
    }else if(setting==='branch'){
      if(!view.branches?.some(b=>b.token===value&&!b.active))return conflict;
      const ack=await rpc('sessions.branches.switch',{...thread,leafEntryId:branchIds.get(value)});
      if(!ack||typeof ack!=='object'||Object.keys(ack).length)return unverified;
    }else if(setting==='rewind'){
      if(!view.turns?.some(t=>t.token===value)||!view.branches?.some(b=>b.active)||view.branches.length>=40)return conflict;
      const ack=await rpc('sessions.rewind',{...thread,entryId:turnIds.get(value)});
      if(!ack||typeof ack!=='object'||Array.isArray(ack)||Object.keys(ack).some(k=>!['editorText','editorAttachments'].includes(k)))return unverified;
    }else if(setting==='trim'){
      // Supplying maxLines is mandatory. Omitting it starts a model turn.
      if(!['50','100','250'].includes(value)||view.branches?.length!==1||!view.branches[0].active||entry.goal)return conflict;
      const ack=await rpc('sessions.compact',{...target,maxLines:Number(value)});
      if(ack?.ok!==true||ack.key!==key||typeof ack.compacted!=='boolean')return unverified;
      applied=ack.compacted;
    }else return unverified;
    const result=await inspect();
    if(!result||result.entry.sessionId!==sessionId)return unverified;
    const saved=result.view;
    if(setting==='thinking'&&saved.thinking!==value||
       setting==='goal'&&saved.goal!==({pause:'paused',complete:'complete',clear:null})[value]||
       setting==='branch'&&!saved.branches?.some(b=>b.active&&b.token===value)||
       setting==='rewind'&&(!saved.turns||saved.turns.some(t=>t.token===value)))return unverified;
    return {...saved,applied};
  }catch{return unverified}
}
