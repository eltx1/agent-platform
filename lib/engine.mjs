// The HTTP API is a projection, never a transparent proxy to operator RPC.
import {brokerCapacity,readPolicy} from './operations.mjs';
const features=['coding','marketing','research','data','continuity','preferences','browser','inspect'];
const profiles=['platform',...features.slice(0,4)];
const choices={language:['auto','ar','en'],detail:['auto','brief','detailed'],format:['auto','paragraphs','bullets'],tone:['auto','friendly','formal']};
const flags=['agents','chat','sessions','skills','tools','plugins','devices','nodes','cron','channels','models','usage','memory','approvals','tts','talk','logs','config','updates','health','browser','files','heartbeat','presence','tasks','audio','hooks'];
const fail=(status,code)=>{throw Object.assign(Error(code),{status,code})};
const strict=(d,keys)=>d&&typeof d==='object'&&!Array.isArray(d)&&keys.length===Object.keys(d).length&&keys.every(k=>Object.hasOwn(d,k));
function preference(d){
  return profiles.includes(d?.role)&&typeof d.revision==='string'&&/^[a-f0-9]{64}$/.test(d.revision)&&
    strict(d.choices,Object.keys(choices))&&Object.entries(choices).every(([k,values])=>values.includes(d.choices[k]));
}
function count(n){return Number.isSafeInteger(n)&&n>=0?n:null}
const names=list=>Array.isArray(list)?Array.from(new Set(list.filter(n=>typeof n==='string'&&/^[a-z0-9_.:-]{1,70}$/i.test(n)))).slice(0,160):null;
export function projectReport(raw,admin,access){
  if(raw?.version!==1||![true,false,null].includes(raw.healthy)||!count(raw.checkedAt))fail(502,'unverified');
  const result={checkedAt:raw.checkedAt,healthy:raw.healthy,agents:count(raw.agents),sessions:count(raw.sessions),
    profiles:raw.profiles instanceof Array?profiles.filter(p=>raw.profiles.includes(p)&&(access[p]||p==='platform')):null,
    skills:raw.skills?{eligible:count(raw.skills.eligible),total:count(raw.skills.total),bundled:count(raw.skills.bundled)}:null};
  if(!admin)return result;
  return {...result,engineVersion:typeof raw.engineVersion==='string'&&/^v?\d{4}\.\d{1,2}\.\d{1,2}(?:[-.][0-9a-z.-]+)?$/i.test(raw.engineVersion)?raw.engineVersion:null,
    available:flags.filter(k=>raw.available?.includes?.(k)),families:flags.filter(k=>raw.families?.includes?.(k)),
    tools:names(raw.tools),plugins:names(raw.plugins),channels:names(raw.channels),skillNames:names(raw.skills?.names),
    nodes:raw.nodes?{paired:count(raw.nodes.paired),connected:count(raw.nodes.connected)}:null,
    tokens:count(raw.usage?.tokens),cron:typeof raw.cron?.enabled==='boolean'?{enabled:raw.cron.enabled,jobs:count(raw.cron.jobs)}:null};
}
export function engine(db,{product,ai,routing,transport=fetch,capacity=brokerCapacity}){
  db.exec(`CREATE TABLE IF NOT EXISTS engine_permissions(
    plan TEXT PRIMARY KEY REFERENCES plans(code),version INTEGER NOT NULL,blocked TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS engine_policy_log(
    seq INTEGER PRIMARY KEY,plan TEXT NOT NULL,version INTEGER NOT NULL,blocked TEXT NOT NULL,actor TEXT NOT NULL,created INTEGER NOT NULL)`);
  const row=db.prepare('SELECT * FROM engine_permissions WHERE plan=?');
  function planAccess(plan){
    const record=row.get(plan),blocked=JSON.parse(record?.blocked||'[]');
    return {plan,version:record?.version||0,access:Object.fromEntries(features.map(k=>[k,!blocked.includes(k)]))};
  }
  const rights=owner=>planAccess(product.entitlement(owner,Date.now(),false).code).access;
  const canUse=(owner,k)=>features.includes(k)&&rights(owner)[k]===true;
  const plans=()=>db.prepare('SELECT code FROM plans ORDER BY rowid').all().map(p=>planAccess(p.code));
  function change(user,d){
    if(!product.admin(user))fail(403,'forbidden');
    if(!strict(d,['plan','version','access'])||!strict(d.access,features)||!features.every(k=>typeof d.access[k]==='boolean')||
       !plans().some(p=>p.plan===d.plan)||count(d.version)===null)fail(400,'invalid');
    db.exec('BEGIN IMMEDIATE');
    try{
      if(planAccess(d.plan).version!==d.version)fail(409,'conflict');
      const args=[d.plan,d.version+1,JSON.stringify(features.filter(k=>!d.access[k]))];
      db.prepare('INSERT OR REPLACE INTO engine_permissions VALUES(?,?,?)').run(...args);
      db.prepare('INSERT INTO engine_policy_log(plan,version,blocked,actor,created) VALUES(?,?,?,?,?)').run(...args,user.id,Date.now());
      db.exec('COMMIT');
    }catch(e){db.exec('ROLLBACK');throw e}
    return planAccess(d.plan);
  }
  async function status(user,admin=false){
    if(admin&&!product.admin(user))fail(403,'forbidden');
    const state=routing.live&&routing.allowed(user)?await capacity(routing):null;
    const enabled=state?.native===1&&!state.draining;
    const info={enabled,access:rights(user.id)};
    if(!admin)return info;
    return {...info,plans:plans(),state:state||null,
      history:db.prepare('SELECT plan,version,blocked,created FROM engine_policy_log ORDER BY seq DESC LIMIT 8').all().map(x=>({...x,blocked:JSON.parse(x.blocked)}))};
  }
  const busy=new Set();
  async function request(user,d,kind,stillOwner=()=>true){
    const isAdmin=kind==='admin';
    if(isAdmin&&!product.admin(user))fail(403,'forbidden');
    const prefs=kind==='preferences';
    if(prefs){
      if(!profiles.includes(d.role)||!(d.action==='preferences.get'&&strict(d,['action','role'])||
           d.action==='preferences.set'&&strict(d,['action','role','revision','choices'])&&preference(d)))fail(400,'invalid');
    }else if(!['admin','inspect'].includes(kind)||d.action!=='inspect'||!strict(d,['action']))fail(400,'invalid');
    const owner=user.id;
    function check(){
      if(!stillOwner()||!routing.live||!routing.allowed(user))fail(403,'forbidden');
      if(!isAdmin){
        if(!canUse(owner,prefs?'preferences':'inspect')||prefs&&d.role!=='platform'&&!canUse(owner,d.role))fail(403,'forbidden');
        const e=product.entitlement(owner,Date.now(),false);
        if(!e.agent)fail(403,'service_disabled');
        ai.select(e.code,'agent',owner);
      }
      if(readPolicy(db).paused||db.prepare("SELECT 1 FROM agent_jobs WHERE owner=? AND state IN ('queued','running')").get(owner))fail(409,'workspace_busy');
    }
    check();
    if(busy.has(owner)||busy.size>=4)fail(409,'workspace_busy');
    busy.add(owner);
    try{
      if(!(await status(user)).enabled)fail(503,'upgrade_pending');
      check();
      let res,raw;
      try{
        res=await transport('http://127.0.0.1:24191/native',{method:'POST',redirect:'error',signal:AbortSignal.timeout(93000),
          headers:{'Content-Type':'application/json',Authorization:'Bearer '+routing.capacityKey},
          body:JSON.stringify({workspaceId:owner,...d})});
        const body=await res.text();
        if(body.length>120000)throw Error();
        raw=JSON.parse(body);
      }catch{fail(502,'unverified')}
      if(!res.ok)fail(res.status===409?409:502,res.status===409?(raw?.error==='conflict'?'conflict':'workspace_busy'):'unverified');
      if(!stillOwner())fail(403,'forbidden');
      if(!prefs)return projectReport(raw,isAdmin,rights(owner));
      if(!preference(raw)||raw.role!==d.role)fail(502,'unverified');
      return {role:raw.role,revision:raw.revision,choices:raw.choices};
    }finally{busy.delete(owner)}
  }
  return {change,status,canUse,request};
}
