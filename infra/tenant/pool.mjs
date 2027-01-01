import {createHash,randomUUID} from 'node:crypto';
export const keyOf=id=>{
  if(typeof id!=='string'||!/^[a-zA-Z0-9_-]{1,80}$/.test(id))throw Error('Invalid workspace');
  return createHash('sha256').update('lord-runtime-v1:'+id).digest('hex');
};
function busy(){throw Object.assign(Error('Workspace unavailable'),{status:409})}
function full(){throw Object.assign(Error('All workspaces busy'),{status:409,capacity:true})}

// Strict identity, never a request field. All probes get the same no-volume
// treatment. The network driver uses a closed peer for these identities only.
export const capacityScope=Object.freeze({scratch:true});
export const previousBoot=Object.freeze({scratch:true});
export const currentBoot=Object.freeze({scratch:true});
export const isDiagnostic=scope=>scope===capacityScope||scope===previousBoot||scope===currentBoot;
const ticketMs=45000,privateIdleMs=300000,privateLimitMs=900000;
const monotonic=()=>Math.trunc(performance.now());

// One broker owns the runtime store. An admission is never queued across a
// privacy boundary. A slot remains occupied through startup and shutdown.
export function pool(driver,{max=1,idle=300000,usedPlainIdle=idle,returningIdle=usedPlainIdle,now=monotonic}={}){
  // Only the guarded live driver may use resource-based admission without a
  // count ceiling. The legacy pilot still runs in its single isolated slot.
  const validMax=max===null?typeof driver.canFit==='function'&&typeof driver.memoryStatus==='function':
    Number.isSafeInteger(max)&&max>=1;
  if(!validMax||!Number.isSafeInteger(idle)||idle<1000||!Number.isSafeInteger(usedPlainIdle)||usedPlainIdle<idle||
    !Number.isSafeInteger(returningIdle)||returningIdle<usedPlainIdle||returningIdle>Math.max(1200000,usedPlainIdle))throw Error('Bad limits');
  const entries=new Map(),locks=new Map();
  let draining=false,drainWork;
  async function lock(key,fn){
    if(locks.has(key))busy();
    const done=Promise.withResolvers();
    locks.set(key,done.promise);
    try{return await fn()}finally{locks.delete(key);done.resolve()}
  }
  function remaining(e){
    const time=now();
    return Math.max(0,Math.min(e.touched+Math.min(idle,privateIdleMs),e.started+privateLimitMs)-time);
  }
  function expired(e){
    if(!e.live)return true;
    if(e.mode==='agent'){
      const elapsed=now()-e.touched;
      if(elapsed<idle)return false;
      // Never retain an idle private viewer, expanded network grant or
      // speculative-only preparation on the extended interval.
      const deadline=Math.min(e.touched+usedPlainIdle,(e.lastSuccess??0)+usedPlainIdle);
      if(!e.plainTurns||driver.cpuPressure?.())return true;
      const room=driver.memoryStatus?.();
      if(!room?.canStartAgent)return true;
      if(now()<deadline)return false;
      // Reserve the longest interval for at most two frequently used, measured
      // gateways. Focus events cannot renew it. Real admissions can evict them.
      if(!room.shared||e.plainTurns<2||now()-e.lastSuccess>=returningIdle)return true;
      return ![...entries.values()].filter(x=>x.live&&x.plainTurns>=2)
        .sort((a,b)=>b.lastSuccess-a.lastSuccess).slice(0,2).includes(e);
    }
    return remaining(e)===0||Boolean(e.ticket&&now()-e.issued>=ticketMs);
  }
  function revoke(e){
    clearTimeout(e.timer);
    e.starting=false;
    e.live=false;
    e.ticket=null;
    const viewer=e.viewer;
    e.viewer=null;
    viewer?.close();
  }
  async function stop(key){
    const e=entries.get(key);
    if(!e)return;
    // Even a broken viewer must not prevent stopping the actual container.
    // A failed stop keeps its slot and the durable pause until cleanup works.
    try{revoke(e)}finally{
      e.running=false;
      await e.capturing?.catch(()=>{});
      await driver.stop(key);
      entries.delete(key);
    }
  }
  // Terminate viewers on their own deadline, without a frame or key listener
  // and without waiting for the periodic container sweep.
  function arm(key,e){
    clearTimeout(e.timer);
    const delay=e.ticket?Math.min(e.issued+ticketMs-now(),remaining(e)):remaining(e);
    e.timer=setTimeout(()=>{
      if(entries.get(key)!==e||!e.live)return;
      if(!expired(e))return arm(key,e);
      if(locks.has(key)||draining)return;
      lock(key,()=>stop(key)).catch(()=>{}); // failed stops are retried by sweep
    }, delay).unref();
  }
  async function launch(key,mode,hosts,speculative=false,signal){
    const current=entries.get(key);
    if(mode==='agent'&&current?.mode==='agent'&&!expired(current)&&
       (hosts===undefined||current.scope===JSON.stringify(hosts))){
      current.touched=now();return current;
    }
    // Report elapsed times only. Never pass a previous scope, URL, owner
    // or token to the new launch. A real grant change still requires full
    // teardown, including the old network peer, before *any* new admission.
    const before=now();
    await stop(key);
    const stopped=now();
    // Recheck after every asynchronous eviction. Other owners may have
    // arrived in the meantime. Never reclaim running jobs or live viewers.
    while(!draining){
      if(driver.cpuPressure?.())full();
      if((max===null||entries.size<max)&&(!driver.canFit||driver.canFit(mode)))break;
      if(speculative)full(); // Never evict another tenant to prepare an idle composer.
      const available=[...entries].filter(([other,e])=>!locks.has(other)&&(e.mode==='agent'||expired(e)))
        .sort((a,b)=>a[1].touched-b[1].touched);
      if(!available.length)full();
      const other=available[0][0];
      await lock(other,()=>stop(other));
    }
    if(draining)busy();
    const entry={mode,diagnostic:isDiagnostic(hosts),scope:JSON.stringify(hosts??[]),touched:now(),live:false,starting:true};
    entries.set(key,entry);
    try{
      const timing={admission_ms:Math.round(now()-stopped)};
      if(current){
        timing.retire_ms=Math.round(stopped-before);
        if(hosts!==undefined&&current.scope!==entry.scope)timing.scope_change_ms=timing.retire_ms;
      }
      entry.target=await driver.start(key,mode,hosts,signal,timing);
      signal?.throwIfAborted();
      if(draining)busy();
      entry.starting=false;
      entry.live=true;
      entry.started=entry.touched=now();
      return entry;
    }catch(e){await stop(key);throw e}
  }
  async function cleanup(keys){
    const settled=await Promise.allSettled(keys.map(k=>lock(k,()=>stop(k))));
    const failures=settled.filter(x=>x.status==='rejected');
    if(failures.length)throw new AggregateError(failures.map(x=>x.reason),'Runtime cleanup failed');
  }
  function privateState(e){
    return {paused:true,mode:'private',remainingMs:remaining(e)};
  }
  function canPrepare(k){
    return !draining&&!locks.has(k)&&!driver.paused(k)&&!driver.cpuPressure?.();
  }
  // Atomic, no await or launch. An unrelated cold start cannot consume
  // this owner's existing clean gateway or suppress a genuine return.
  function reuse(k,hosts){
    const entry=entries.get(k);
    if(entry?.mode!=='agent'||!entry.live||entry.scope!==JSON.stringify(hosts)||expired(entry))return false;
    if(Array.isArray(hosts)&&!hosts.length&&entry.scope==='[]')entry.touched=now();
    return true;
  }
  return {
    testIdle(){
      return !draining&&[...locks.keys()].every(k=>entries.get(k)?.diagnostic===true)&&
        ![...entries.values()].some(e=>e.mode==='private');
    },
    reusePlain(id){
      const k=keyOf(id);
      return canPrepare(k)&&reuse(k,[]);
    },
    capacity(){
      let agents=0,privateSessions=0,starting=0;
      for(const e of entries.values()){
        if(e.starting)starting++;
        else if(e.live&&e.mode==='agent')agents++;
        else if(e.live&&e.mode==='private')privateSessions++;
      }
      // Resource hints only. Never enumerate owners, targets or tickets.
      const memory=driver.memoryStatus?.();
      const cpuPressure=driver.cpuPressure?.()===true;
      return {agents,privateSessions,starting,availableMiB:memory?.availableMiB??0,
        shared:memory?.shared===true,cpuPressure,
        canStartAgent:!draining&&!cpuPressure&&memory?.canStartAgent===true,
        canStartPrivate:!draining&&!cpuPressure&&memory?.canStartPrivate===true,draining};
    },
    async warm(id,hosts,signal,afterSearch=false){
      const k=keyOf(id),entry=entries.get(k);
      if(!canPrepare(k))return false;
      if(entry){
        if(entry.mode!=='agent'||!entry.live)return false;
        if(reuse(k,hosts))return true;
        const plain=entry.scope==='[]'&&Array.isArray(hosts)&&hosts.length===0;
        // A speculative request cannot close a browser, task or repository.
        // An expired plain entry can be replaced before the next sweep.
        const voice=hosts?.talk===true&&entry.scope==='[]';
        // A reviewed deep-search preview can retire its idle, search-only
        // gateway. Do not carry a single network permission into analysis.
        // Other scopes, including public browser reads, remain untouched.
        const report=afterSearch===true&&Array.isArray(hosts)&&hosts.length===0&&
          entry.scope==='{"webSearch":true}'&&!entry.running&&!entry.capturing&&
          driver.memoryStatus?.().shared===true&&driver.canFit?.('agent')===true;
        if(!report&&!plain&&!voice&&(!hosts?.chat||!JSON.parse(entry.scope).chat))return false;
      }else if(max!==null&&entries.size>=max||driver.canFit&&!driver.canFit('agent'))return false;
      return lock(k,async()=>{await launch(k,'agent',hosts,true,signal);return true});
    },
    async run(id,fn,hosts){
      if(draining)busy();
      const k=keyOf(id);
      return lock(k,async()=>{
        if(driver.paused(k)||entries.get(k)?.mode==='private')busy();
        const entry=await launch(k,'agent',hosts,isDiagnostic(hosts));
        try{
          if(draining||driver.paused(k))busy();
          entry.running=true;
          const result=await fn(entry.target);
          if(entry.scope==='[]'){
            entry.plainTurns=Math.min(2,(entry.plainTurns??0)+1);
            entry.lastSuccess=now();
          }
          return result;
        }catch(e){await stop(k);throw e}
        finally{
          entry.running=false;entry.touched=now();
          // A paid X lease must not outlive its one confirmed dispatch.
          if((hosts?.scratch===true||hosts?.webTool==='x')&&entry.live)await stop(k);
        }
      });
    },
    async observe(id){
      const key=keyOf(id),entry=entries.get(key);
      if(draining||!entry?.running||entry.mode!=='agent'||driver.paused(key)||!driver.observe||entry.capturing)busy();
      const capture=driver.observe(key);
      entry.capturing=capture;
      try{
        const frame=await capture;
        if(draining||entry!==entries.get(key)||!entry.running||entry.mode!=='agent'||driver.paused(key))busy();
        return frame;
      }finally{entry.capturing=null}
    },
    handoff(id){
      const key=keyOf(id),entry=entries.get(key);
      if(draining||entry?.mode==='private')busy();
      if(locks.has(key)&&!entry?.running){
        if(entry?.starting&&entry.mode==='agent')throw Object.assign(Error('Agent starting'),{status:409,starting:true});
        busy();
      }
      // Do not cancel/retry a possibly committed action. Close new admissions
      // immediately, finish this dispatch, then issue a fresh private ticket.
      driver.pause(key,true);
      if(!driver.paused(key))busy();
      return {paused:true,mode:entry?.running?'busy':'off'};
    },
    status(id){
      const k=keyOf(id),e=entries.get(k);
      const paused=driver.paused(k);
      if(draining||locks.has(k)||(e&&(!e.live||e.mode==='private'&&(!paused||expired(e)))))return {paused,mode:'busy'};
      if(e?.mode==='private')return privateState(e);
      return {paused,mode:e?.mode??'off'};
    },
    async control(id,action,session,reopen){
      if(draining||typeof session!=='string'||!session)busy();
      const k=keyOf(id);
      return lock(k,async()=>{
        const current=entries.get(k);
        // Another login may stop or erase a lost device's browser. It may
        // never replace or resume that private desktop while it is in use.
        if(current?.mode==='private'&&current.session!==session&&
           !['stop','erase'].includes(action)&&!expired(current))busy();
        if(action==='extend'){
          if(!current?.viewer||current.session!==session||!driver.paused(k))busy();
          if(expired(current)){await stop(k);busy()}
          current.touched=now();
          arm(k,current);
          return privateState(current);
        }
        if(action==='private'){
          // A deliberate reopen after a lost viewer may keep an authenticated
          // tab. Never restart the browser or replay input on transport loss.
          // Keep both lease deadlines. Only this session can get a new ticket.
          if(current?.mode==='private'&&!expired(current)){
            if(current.session!==session||!driver.paused(k))busy();
            if(current.viewed){
              // Only the opening tab can retire a lingering half-open socket.
              // A stale close callback cannot detach a replacement viewer.
              if(!current.proof||current.proof!==reopen)busy();
              current.viewer?.close();
              current.viewer=null;
              current.proof=null;
              current.ticket=randomUUID();
              current.issued=now();
              arm(k,current);
              return {...privateState(current),ticket:current.ticket};
            }
          }
          driver.pause(k,true);
          if(!driver.paused(k))busy();
          const e=await launch(k,'private');
          e.session=session;
          e.ticket=randomUUID();
          e.issued=now();
          arm(k,e);
          return {...privateState(e),ticket:e.ticket};
        }
        if(!['stop','resume','erase'].includes(action))throw Error('Invalid action');
        if(action==='erase'){
          driver.pause(k,true);
          if(!driver.paused(k))busy();
        }
        await stop(k);
        if(action==='erase')await driver.erase(k);
        if(action==='resume')driver.pause(k,false);
        return {paused:driver.paused(k),mode:'off'};
      });
    },
    connect(id,session,ticket,open){
      const k=keyOf(id),e=entries.get(k);
      if(draining||locks.has(k)||e?.mode!=='private'||!ticket||ticket!==e.ticket||
         session!==e.session||expired(e)||!driver.paused(k))busy();
      e.ticket=null;
      if(!e.viewed)e.touched=now();
      arm(k,e);
      let connected=true;
      const proof=createHash('sha256').update('private-view-proof:'+session+':'+ticket).digest('hex');
      const viewer=open(e.target,()=>{
        // A delayed duplicate close must never release the next viewer.
        if(!connected)return;
        connected=false;
        if(e.proof===proof)e.viewer=null;
      });
      if(connected){e.viewer=viewer;e.viewed=true;e.proof=proof}
    },
    async sweep(){
      if(draining)return;
      await cleanup([...entries].filter(([k,e])=>!locks.has(k)&&expired(e)).map(([k])=>k));
    },
    drain(){
      if(drainWork)return drainWork;
      draining=true;
      // Disconnect idle desktops immediately, even if another owner is
      // still running. Retry failed stops after the in-flight work settles.
      const pending=[...locks.values()];
      for(const k of entries.keys())if(!locks.has(k))pending.push(lock(k,()=>stop(k)));
      drainWork=Promise.allSettled(pending).then(()=>cleanup([...entries.keys()]))
        .finally(()=>{drainWork=null});
      return drainWork;
    }
  };
}

// Only speculative startup is cancellable. A real request that joins a warmup
// protects it from later requests. Keep the slot until cleanup is complete.
export function preparations(runtime){
  const active=new Map();
  return {
    async start(id,hosts,afterSearch=false){
      const prior=active.get(id);
      if(prior&&prior.scope===JSON.stringify(hosts))return {ready:await prior.done};
      if(prior&&hosts?.talk===true&&prior.scope==='[]'&&!prior.claimed){
        prior.controller.abort();
        await prior.done;
      }
      if(active.size||runtime.capacity().starting){
        if(Array.isArray(hosts)&&!hosts.length&&runtime.reusePlain?.(id))return {ready:true};
        return {ready:false,retry:true};
      }
      const controller=new AbortController();
      const done=runtime.warm(id,hosts,controller.signal,afterSearch).catch(()=>false);
      active.set(id,{scope:JSON.stringify(hosts),controller,done,claimed:false});
      try{return {ready:await done}}finally{active.delete(id)}
    },
    async before(id,voice,hosts){
      const entry=active.get(id);
      if(!entry)return;
      // Match launch(): an unspecified grant can reuse the current workspace.
      const incompatible=hosts!==undefined&&entry.scope!==JSON.stringify(hosts);
      if((voice||incompatible)&&!entry.claimed)entry.controller.abort();
      else entry.claimed=true;
      await entry.done;
    }
  };
}

// Run the same scratch path as a secondary text task with a closed local
// peer. No model relay, account, customer volume or caller-supplied input.
// Keep admissions sequential, then release all admitted turns together.
// The overlap interval excludes gateway startup and cleanup.
export function capacityTest(runtime,clock=Date.now,elapsed=monotonic){
  let result={state:'idle'},active=false,next=0;
  let comparison={state:'idle',boots:[]};
  function snapshot(){
    return {...result,boots:[...(result.boots||[])],next,comparison:{...comparison,boots:[...comparison.boots]}};
  }
  function permitted(c){
    return runtime.testIdle()&&c.shared&&c.canStartAgent&&!c.starting&&!c.cpuPressure&&
      !c.draining&&!c.privateSessions&&c.availableMiB>=2688;
  }
  // Counterbalance launch order. Each primary reaches the regular readiness
  // gate once, without a model turn. Shutdown is awaited but not timed.
  async function runComparison(){
    try{
      for(const scope of [previousBoot,currentBoot,currentBoot,previousBoot]){
        if(!permitted(runtime.capacity()))break;
        const start=elapsed();
        await runtime.run(randomUUID(),async()=>{
          comparison.boots.push(Math.max(0,elapsed()-start));
        },scope);
      }
      comparison.state=comparison.boots.length===4?'passed':'limited';
    }catch{comparison.state='failed'}
    finally{
      comparison.finished=clock();
      next=comparison.finished+300000;
      active=false;
    }
  }
  async function run(width){
    const gate=Promise.withResolvers(),tasks=[],intervals=[];
    let failed=false,dispatched=false;
    try{
      for(let i=0;i<width;i++){
        const cap=runtime.capacity();
        if(!permitted(cap))break;
        const ready=Promise.withResolvers(),start=clock();
        const task=runtime.run(randomUUID(),async target=>{
          result.boots.push(Math.max(0,clock()-start));
          ready.resolve(true);
          if(!await gate.promise)return;
          const begin=clock();
          const answer=await target.complete({model:'openclaw/platform',user:randomUUID(),stream:false,
            messages:[{role:'user',content:'Confirm the isolated synthetic test'}]});
          const end=clock();
          if(!answer?.includes('Lord AI isolated model check passed.'))throw Error('Unexpected local response');
          intervals.push({begin,end});
          result.completed++;
          if(result.completed===result.boots.length)result.state='cleanup';
        },capacityScope).catch(()=>{failed=true;ready.resolve(false)});
        tasks.push(task);
        if(!await ready.promise)break;
        result.minMiB=Math.min(result.minMiB,runtime.capacity().availableMiB);
      }
      const cap=runtime.capacity();
      dispatched=!failed&&result.boots.length>1&&runtime.testIdle()&&cap.shared&&!cap.cpuPressure&&!cap.draining&&
        !cap.starting&&!cap.privateSessions&&cap.availableMiB>=1536;
      result.state=dispatched?'testing':'cleanup';
    }catch{failed=true}
    finally{
      gate.resolve(dispatched);
      await Promise.allSettled(tasks);
      if(intervals.length>1)result.overlapMs=Math.max(0,Math.min(...intervals.map(x=>x.end))-Math.max(...intervals.map(x=>x.begin)));
      result.state=failed||dispatched&&(!result.overlapMs||intervals.length!==tasks.length)?'failed':
        !dispatched||intervals.length<width?'limited':'passed';
      result.finished=clock();
      next=result.finished+300000;
      active=false;
    }
  }
  return {snapshot,compare(){
    if(active||clock()<next||!permitted(runtime.capacity()))return false;
    active=true;
    comparison={state:'starting',started:clock(),boots:[]};
    void runComparison();
    return true;
  },start(width){
    if(!Number.isInteger(width)||width<2||width>4||active||clock()<next)return false;
    const cap=runtime.capacity();
    if(!permitted(cap))return false;
    active=true;
    result={state:'starting',width,started:clock(),boots:[],completed:0,overlapMs:0,minMiB:cap.availableMiB};
    void run(width);
    return true;
  }};
}
