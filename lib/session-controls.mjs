// Web-only boundary. The host and web release ship independently. Accept no
// transcript fields or arbitrary selectors, even from a newer host build.
const fail=(status,code)=>{throw Object.assign(Error(code),{status,code})};
const hex=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const levels=['off','minimal','low','medium','high','xhigh','max','adaptive','ultra'];
const exact=(d,keys)=>d&&typeof d==='object'&&!Array.isArray(d)&&keys.length===Object.keys(d).length&&keys.every(k=>Object.hasOwn(d,k));

// Reports are optional on older hosts. Only numeric samples and two
// known tool flags cross to the member, even for a newer host version.
function projectMetrics(raw,allowBrowser){
  if(!raw||typeof raw!=='object')return null;
  const valid=n=>Number.isSafeInteger(n)&&n>=0;
  const {usage:u,tools:t}=raw;
  let usage=null,tools=null;
  if(typeof t?.browser==='boolean'&&typeof t.sessionStatus==='boolean')
    tools={browser:t.browser&&allowBrowser===true,sessionStatus:t.sessionStatus};
  if(u){
    const {tokens,input,output,cacheRead,cacheWrite,recent}=u;
    if([tokens,input,output,cacheRead,cacheWrite].every(valid)&&Array.isArray(recent)&&recent.length<=12&&
        recent.every((p,i)=>valid(p?.at)&&p.at>0&&p.at<=8640000000000000&&valid(p.tokens)&&(!i||recent[i-1].at<=p.at))&&
        recent.reduce((n,p)=>n+p.tokens,0)<=tokens)
      usage={tokens,input,output,cacheRead,cacheWrite,recent:recent.map(({at,tokens})=>({at,tokens}))};
  }
  return usage||tools?{usage,tools}:null;
}
function project(raw,d,grants){
  const reject=()=>fail(502,'unverified');
  if(raw?.role!==d.role)return reject();
  if(raw.found===false&&d.action==='session.status')return {role:d.role,found:false};
  const number=n=>Number.isSafeInteger(n)&&n>=0?n:null;
  const date=n=>n<=8640000000000000?number(n):null;
  const validRows=(rows,n)=>Array.isArray(rows)&&rows.length<=n&&rows.every(x=>hex(x?.token));
  if(raw.found!==true||!hex(raw.revision)||typeof raw.editable!=='boolean'||
    !['idle','busy','archived','done','failed','interrupted','timeout','killed'].includes(raw.state)||
    !Array.isArray(raw.levels)||!['default',null,...levels].includes(raw.thinking)||
    ![null,'active','paused','blocked','usage_limited','budget_limited','complete'].includes(raw.goal)||
    (d.action==='session.change'?typeof raw.applied!=='boolean':raw.applied!==null))return reject();
  let branches=null,turns=null;
  if(raw.branches!==null){
    if(!validRows(raw.branches,40)||raw.branches.some(b=>typeof b.active!=='boolean'||number(b.count)===null))return reject();
    branches=raw.branches.map(({token,active,count,updated})=>({token,active,count,updated:date(updated)}));
  }
  if(raw.turns!==null){
    if(!validRows(raw.turns,12)||raw.turns.some(t=>!date(t.at)))return reject();
    turns=raw.turns.map(({token,at})=>({token,at}));
  }
  return {role:d.role,found:true,revision:raw.revision,state:raw.state,updated:date(raw.updated),
    context:number(raw.context),tokens:number(raw.tokens),thinking:raw.thinking,levels:levels.filter(k=>raw.levels.includes(k)),
    metrics:grants.inspect&&d.action==='session.status'?projectMetrics(raw.metrics,grants.browser):null,
    goal:raw.goal,branches,turns,editable:raw.editable&&!['busy','archived'].includes(raw.state),applied:raw.applied};
}

export function sessionControls(db,{jobs,requireAccess,lookup}){
  const thread=db.prepare('SELECT sessionGroup FROM project_threads WHERE project=? AND role=?');
  const pending=new Set();
  const guard=id=>{if(pending.has(id))fail(409,'workspace_busy')};
  async function session(user,d,engine,stillOwner){
    const write=d?.action==='session.change';
    const wanted=write?['project','role','action','setting','value','revision','confirm']:['project','role','action'];
    if(!exact(d,wanted)||(!write&&d.action!=='session.status'))fail(400,'invalid');
    if(write&&(!hex(d.revision)||d.confirm!==true||!(
      d.setting==='thinking'&&['default',...levels].includes(d.value)||
      d.setting==='trim'&&['50','100','250'].includes(d.value)||
      d.setting==='goal'&&['pause','complete','clear'].includes(d.value)||
      ['branch','rewind'].includes(d.setting)&&hex(d.value)
    )))fail(400,'invalid');
    const {role,action}=d,owner=user.id;
    requireAccess(owner,role,true);
    if(!jobs.projectSessions)fail(503,'offline');
    const {id}=lookup(owner,d.project);
    guard(id);
    const group=()=>thread.get(id,role)?.sessionGroup;
    const sessionGroup=group();
    if(!sessionGroup&&!write)return {role,found:false};
    if(!hex(sessionGroup))fail(409,'conflict');
    // A concurrent reset/edit cannot silently redirect a pending write.
    // Recheck again after the broker wait and before releasing any data.
    const bound=()=>stillOwner()&&group()===sessionGroup;
    const payload={action,role,sessionGroup};
    if(write)Object.assign(payload,{setting:d.setting,value:d.value,revision:d.revision});
    pending.add(id);
    try{
      const raw=await engine.request(user,payload,'session',bound);
      if(!bound())fail(409,'conflict');
      requireAccess(owner,role,true);
      return project(raw,d,{inspect:engine.canUse(owner,'inspect'),browser:engine.canUse(owner,'browser')});
    }finally{pending.delete(id)}
  }
  return {session,guard};
}
