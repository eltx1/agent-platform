import {runtimeFor} from './runtime-policy.mjs';
import {taskExecutions} from './task-center.mjs';
import {observeModel} from './model-performance.mjs';
import {createHash,randomUUID} from 'node:crypto';
import {aiControl} from './ai-control.mjs';
import {tokenBudget} from './token-budget.mjs';
import {membershipFor} from './platform.mjs';
import {engineAccess} from './engine.mjs';
import {pythonCells} from './code-cell.mjs';
import {readChatAnswer,rejectedChat} from './chat-inference.mjs';
import {verifyResult} from './agent-verification.mjs';

const hash=s=>createHash('sha256').update(s).digest('hex');
// Text cannot prove how it was produced. Only attest to a tool-free agent
// run if every request has a complete, owner-bound, signed relay receipt.
// Missing tables, incomplete turns and tool activity leave this unproven.
export function noToolsProof(db,{id,owner}){
  try{
    const counts=db.prepare(`SELECT count(*) total,
      sum(kind='agent-request') requested,sum(kind='agent-response') answered
      FROM agent_activity WHERE job=?`).get(id);
    if(!counts.requested||counts.requested!==counts.answered||counts.total!==2*counts.requested)return false;
    const rows=db.prepare(`SELECT m.work,m.proposed,m.failed,m.rejected,t.toolBytes
      FROM model_observations m JOIN ai_ledger l ON m.work=l.work
      LEFT JOIN relay_timings t ON t.work=l.work
      WHERE m.job=? AND m.channel='agent' AND l.owner=?`).all(id,owner);
    return rows.length===counts.answered&&rows.every(r=>
      r.toolBytes===0&&r.proposed===0&&r.failed===0&&r.rejected===0);
  }catch{return false}
}

export function verificationRuntime(db,routing,env=process.env,transport=fetch){
  const cells=pythonCells({routing,authorized:id=>engineAccess(db,membershipFor(db,id).code,id).coding,transport});
  let ai,budget,commands;
  return async({job,active,...input})=>{
    const owner=job.owner;
    const guard=()=>{
      if(!active()||!routing.allowed({id:owner}))throw Error('inactive');
      const {code,assigned}=membershipFor(db,owner);
      const plan=db.prepare('SELECT p.agent,p.chat,l.output_tokens FROM plans p JOIN plan_limits l ON l.plan=p.code WHERE p.code=?').get(code);
      const custom=db.prepare('SELECT agent,chat FROM quota_overrides WHERE user=?').get(owner)||assigned;
      if(!((custom?.agent??plan.agent)>0))throw Error('disabled');
      const limit=db.prepare('SELECT output_tokens FROM reply_limits WHERE user=?').get(owner)?.output_tokens??plan.output_tokens;
      return {code,limit,chat:(custom?.chat??plan.chat)>0};
    };
    // Share one fallback between transport rejection and an unusable verdict.
    // Never redispatch a user task, tool, or browser action.
    let fallbackUsed=false;
    async function ask(system,data,phase){
      if(phase==='review-confirm'){
        if(fallbackUsed)throw Error('review unavailable');
        fallbackUsed=true;
      }
      const originalSystem=system;
      const {code,limit,chat}=guard();
      ai??=aiControl(db,{admin:()=>false});
      budget??=tokenBudget(db,{live:true});
      let policy=ai.select(code,'agent',owner,ai.jobKind(job.id));
      const primaryRoute=policy.route;
      // The reviewer gets no tools, browser profile, project session or credentials.
      if(phase==='review'&&chat&&budget.balance(owner,code)?.enabled){
        try{
          const alternate=ai.select(code,'chat',owner,'review');
          if(alternate.route!==policy.route)policy=alternate;
        }catch(error){if(error.code!=='service_disabled')throw error}
      }
      if(phase.startsWith('review')&&['deep','max'].includes(input.effort)){
        system+=' Check edge cases, numerical consistency, unsupported claims and all explicit constraints. Do not add requirements.';
        if(input.effort==='max')system+=' Independently recompute quantities from source evidence before grading. Check counterexamples.';
      }
      const messages=[{role:'system',content:system},{role:'user',content:JSON.stringify(data)}];
      const size=Buffer.byteLength(JSON.stringify(messages));
      if(size>120000)throw Error('review too large');
      const receipt=job.id+'/'+randomUUID();
      const {reviewTokens,reviewSeconds}=runtimeFor(db,code);
      const max=budget.hold(receipt,owner,policy,Math.min(limit||reviewTokens,reviewTokens),Math.ceil(size/3)+256);
      let answer,rejected=false,recover=false;
      try{
        const response=await transport(env.CHAT_GATEWAY_URL,{method:'POST',redirect:'error',signal:AbortSignal.timeout(reviewSeconds*1000),
          headers:{Authorization:'Bearer '+env.CHAT_GATEWAY_KEY,'Content-Type':'application/json'},
          body:JSON.stringify({model:policy.route,messages,max_tokens:max,stream:false,
            ...((policy.route==='chat'||policy.route.startsWith('lord-ir-'))?{safety_identifier:hash('lord-chat-safety-v1:'+hash('lord-runtime-v1:'+owner))}:{})})});
        if(!response.ok){
          rejected=rejectedChat(response);
          const h=k=>response.headers?.get?.('x-omniroute-'+k);
          if(h('model')&&!/^(?:true|1)$/i.test(h('cache-hit')))observeModel(db,receipt,
            {provider:h('provider'),model:h('model'),upstreamStatus:response.status},
            {job:job.id,kind:'review',channel:'review',rejected:true});
          await response.body?.cancel();
          recover=phase==='review'&&!fallbackUsed&&policy.route!==primaryRoute&&
            [404,413,422,502,503,504].includes(response.status);
          if(!recover)throw Error('review unavailable');
        }else{
          answer=await readChatAnswer(response);
          const h=k=>response.headers?.get?.('x-omniroute-'+k);
          const price=h('response-cost');
          const nanoUSD=/^\d{1,4}(?:\.\d{1,10})?$/.test(price)&&Number(price)>0?Math.max(1,Math.round(Number(price)*1e9)):null;
          if(!/^(?:true|1)$/i.test(h('cache-hit')))observeModel(db,receipt,{provider:h('provider'),model:h('model'),nanoUSD,fallbacks:Number(h('fallback-attempts')),tps:Number(h('tokens-per-second'))},
            {job:job.id,kind:'review',channel:'review'});
        }
      }catch(error){
        // No verdict arrived. Only an alternate reviewer can fall back, once.
        // A timed-out call may have consumed tokens, so settle it independently.
        if(error?.name!=='TimeoutError'||phase!=='review'||fallbackUsed||policy.route===primaryRoute)throw error;
        recover=true;
      }finally{
        if(rejected)budget.cancel(receipt,owner);
        else budget.settle(receipt,owner,answer?.usage,()=>ai.meter(receipt,owner,policy,answer?.usage));
      }
      guard();
      if(recover)return ask(originalSystem,data,'review-confirm');
      if(answer.truncated)throw Error('incomplete');
      return answer.answer;
    }
    async function cell(code,assertions,layout){
      let finish;
      try{
        guard();
        try{commands??=taskExecutions(db);finish=commands.start(job,layout)}catch{} // Optional telemetry
        const marker=randomUUID();
        const run=await cells({id:owner},{code:code+'\nprint("'+marker+'")'},active);
        const state=run.state==='done'&&!run.output.trimEnd().endsWith(marker)?'error':run.state;
        finish?.(state,{assertions,output:run.output,markerMissing:run.state==='done'&&state!=='done'});
        return {state};
      }catch{finish?.('unconfirmed');throw Object.assign(Error('unavailable'),{code:'sandbox'})}
    }
    async function openSite(html){
      try{
        const {code}=guard();
        const route=routing.route(owner);
        if(!route?.isolated||!engineAccess(db,code,owner).browser)throw Error();
        const r=await transport(new URL('/verify-site',route.url),{method:'POST',redirect:'error',signal:AbortSignal.timeout(58000),
          headers:{Authorization:'Bearer '+route.key,'Content-Type':'application/json'},
          body:JSON.stringify({workspaceId:owner,html})});
        if(!r.ok){await r.body?.cancel();throw Error()}
        const {opened}=await r.json();
        guard();
        if(opened!==true)throw Error();
        return true;
      }catch{throw Object.assign(Error('unavailable'),{code:'sandbox'})}
    }
    const helpers=input.assistantTool?{}:{cell,openSite};
    const corrections=()=>runtimeFor(db,membershipFor(db,owner).code).corrections;
    return verifyResult({...input,corrections,retryReview:true,ask,...helpers,toolFree:!input.browserProof&&noToolsProof(db,job)});
  };
}
