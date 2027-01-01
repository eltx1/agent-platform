// The signed-in root and #agent both show the composer. Do not speculate
// while another page, dialog or navigation target owns the initial view.
export const workspaceRoute=hash=>hash===''||hash==='#agent';

// A capability-scoped launch can retire the plain gateway. Never retain
// the old ready badge or suppress a subsequent preparation on that basis.
export function changesWorkspace(path,data){
  if(path==='/api/browser')return ['private','pause','resume','stop','erase','handoff'].includes(data?.action);
  if(path==='/api/custom-agents')return data?.action==='run'&&['web_search','web_fetch'].includes(data.tool);
  // A public URL may be added after focus started a plain preparation.
  if(path==='/api/studio'&&data?.action==='start'||path==='/api/work'&&data?.mode==='agent'&&data.run)
    return /https:\/\//i.test(data.title);
  if(path!=='/api/work-tools')return false;
  return ['research','enrich'].includes(data?.action)||
    data?.action==='lookup'&&['web','fetch','x'].includes(data.mode);
}

// Agent and a new Chat use the same owner-only, zero-grant gateway.
// Existing threads (including legacy scopes) and negative results cannot
// change mode. A failed speculative attempt cannot confer readiness.
export function sharesPreparation(x,owner,mode,thread,now=Date.now()){
  if(!x||!owner||x.owner!==owner||x.thread!==thread||x.until<=now)return false;
  if(x.mode===mode)return true;
  return !x.skip&&thread===null&&['agent','chat'].includes(x.mode)&&['agent','chat'].includes(mode);
}

// An advisory for low balances, not an admission gate. Only the relay
// knows the complete input size when a workspace is prepared.
export function lowAgentBalance(budget,mode,tool){
  return !!budget?.enabled&&mode==='agent'&&!tool&&budget.remaining>=0&&budget.remaining<=4096;
}

// Retry only the broker's explicit transient deferral, never a generic
// failure or privacy/resource denial. The second attempt cannot reschedule.
export function retryPreparation(reply,{retried,eligible,run,composing=false,schedule=setTimeout,cancel=clearTimeout,random=Math.random,now=Date.now}){
  if(retried||reply?.ready!==false||reply.retry!==true)return;
  // Measure both backoffs from the same explicit deferral. A first draft can
  // move the one pending retry forward. Focus and later keystrokes cannot.
  const started=now(),jitter=random();
  let urgent=composing,due=started+(urgent?2500:8000)+Math.floor(jitter*(urgent?2000:4000));
  let pending,used=false;
  function retry(){
    pending=undefined;
    if(used||!eligible())return;
    used=true;
    run();
  }
  function wake(draft=false){
    if(used||!eligible())return;
    if(draft===true&&!urgent){
      urgent=true;
      due=started+2500+Math.floor(jitter*2000);
      if(pending)cancel(pending.timer);
      pending=undefined;
    }
    if(pending)return;
    const delay=due-now();
    if(delay<=0)return retry();
    const queued=pending={};
    queued.timer=schedule(()=>{if(pending===queued)retry()},delay);
  }
  wake();
  return wake;
}

// Selecting Chat is enough intent to start the user's private runtime.
// A new Chat shares a zero-grant runtime with Talk and Agent. No draft is sent.
export function composerWarmup(schedule=setTimeout,cancel=clearTimeout){
  let timer,pending;
  function stop(){
    cancel(timer);
    timer=pending=undefined;
  }
  return {
    stop,
    plan(eligible,run,intent='chat',thread){
      if(!eligible())return stop();
      // Keep the earliest eligible launch through a burst of composer
      // renders. Only the latest account and route guard can start it.
      if(pending&&pending.intent===intent&&pending.thread===thread){
        Object.assign(pending,{eligible,run});
        return;
      }
      stop();
      const launch=pending={eligible,run,intent,thread};
      // A known new chat (null) can prepare immediately after navigation.
      // Existing or unknown threads may need a dedicated legacy Talk scope.
      timer=schedule(()=>{
        if(pending!==launch)return;
        timer=pending=undefined;
        if(launch.eligible())launch.run();
      },intent==='agent'||intent==='chat'&&thread===null?260:1400);
    }
  };
}

// Crossing into the signed-in workspace counts once. Renders, balance updates
// and short tab switches should not extend the life of an idle container.
export function workspaceArrival(now=Date.now){
  let inside=null,previous,blockedUntil=0;
  return (owner,visible)=>{
    if(!owner){inside=previous=null;blockedUntil=0;return false}
    if(!visible){inside=null;return false}
    if(owner===inside)return false;
    inside=owner;
    if(previous===owner&&now()<blockedUntil)return false;
    previous=owner;blockedUntil=now()+150000;
    return true;
  };
}
