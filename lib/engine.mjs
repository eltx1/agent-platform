// The HTTP API is a projection, never a transparent proxy to operator RPC.
import {lookupResult,validLookupRequest} from './web-lookup.mjs';
import {validIdentityInput,projectIdentity} from './identity.mjs';
import {pairingInput,cleanPairing} from './pairing.mjs';
import {projectDiagnostics} from './diagnostics.mjs';
import {projectInsights} from './insights.mjs';
import {brokerCapacity,readPolicy} from './operations.mjs';
import {freeOnlyPlan} from './free-quota.mjs';
import {rollout} from './quality-policy.mjs';
export const features=['coding','marketing','research','data','continuity','preferences','browser','inspect','skills','memory','team','webSearch','executeSkills','resume','gmail','drive','github','pairing','connections'];
const profiles=['platform',...features.slice(0,4)];
const choices={language:['auto','ar','en'],detail:['auto','brief','detailed'],format:['auto','paragraphs','bullets'],tone:['auto','friendly','formal']};
const flags=['agents','chat','sessions','skills','tools','plugins','devices','nodes','cron','channels','models','usage','memory','approvals','tts','talk','logs','config','updates','health','browser','files','heartbeat','presence','tasks','audio','hooks'];
const fail=(status,code)=>{throw Object.assign(Error(code),{status,code})};
const strict=(d,keys)=>d&&typeof d==='object'&&!Array.isArray(d)&&keys.length===Object.keys(d).length&&keys.every(k=>Object.hasOwn(d,k));
function preference(d){
  return profiles.includes(d?.role)&&typeof d.revision==='string'&&/^[a-f0-9]{64}$/.test(d.revision)&&
    strict(d.choices,Object.keys(choices))&&Object.entries(choices).every(([k,values])=>values.includes(d.choices[k]));
}
const hex=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const validNote=v=>typeof v==='string'&&v.isWellFormed()&&Buffer.byteLength(v)<=1000&&
  (!v||!!v.trim())&&!/[\x00-\x09\x0b-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufffd]|lord-ai-memory|-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(?:Bearer\s+\S{12,}|(?:password|api[_-]?key|secret|access[_-]?token)\s*[:=]\s*\S+|sk-(?:proj-)?[\w-]{16,})/iu.test(v);
function projectCatalog(raw){
  const {version,engineVersion,checkedAt,reported}=raw||{};
  if(version!==1||!count(checkedAt)||checkedAt>8640000000000000||
    !(engineVersion===null||typeof engineVersion==='string'&&/^\d{4}\.\d{1,2}\.\d{1,2}(?:-\d{1,5})?$/.test(engineVersion))||
    typeof reported!=='string'||!/^[a-f0-9]{145}[0-7]$/.test(reported))fail(502,'unverified');
  return {version,engineVersion,checkedAt,reported};
}
function projectSkills(raw,role){
  const ids='1password apple-notes apple-reminders bear-notes blogwatcher blucli camsnap clawhub coding-agent control-ui create-blobster create-template creative-project diagram-maker eightctl text-assistance gh-issues gifgrep github gog goplaces healthcheck himalaya mcporter meme-maker model-usage nano-pdf node-connect node-inspect-debugger notion obsidian audio-transcription local-transcription openhue oracle ordercli peekaboo python-debugpy sag sherpa-onnx-tts skill-creator songsee sonoscli spike spotify-player summarize things-mac tmux trello visualize weather xurl'.split(' ');
  const reasons=['software','service','settings','system','files'];
  if(raw?.role!==role||!Array.isArray(raw.items)||raw.items.length>ids.length||new Set(raw.items.map(x=>x?.id)).size!==raw.items.length)fail(502,'unverified');
  return {role,items:raw.items.map(x=>{
    if(!ids.includes(x?.id)||!['eligible','disabled','restricted','missing','hidden'].includes(x.state)||
      !Array.isArray(x.missing)||x.missing.length>reasons.length||new Set(x.missing).size!==x.missing.length||
      !x.missing.every(key=>reasons.includes(key))||x.state==='missing'&&!x.missing.length||
      (x.state==='eligible'||x.state==='hidden')&&x.missing.length)fail(502,'unverified');
    return {id:x.id,state:x.state,missing:x.missing};
  })};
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
const accessMap=blocked=>Object.fromEntries(features.map(k=>[k,!blocked.includes(k)]));
export function engineAccess(db,plan,owner=null){
  return rollout(db,accessMap(JSON.parse(db.prepare('SELECT blocked FROM engine_permissions WHERE plan=?').get(plan)?.blocked||'[]')),plan,owner);
}
export function engine(db,{product,ai,routing,transport=fetch,capacity=brokerCapacity}){
  db.exec(`CREATE TABLE IF NOT EXISTS engine_permissions(
    plan TEXT PRIMARY KEY REFERENCES plans(code),version INTEGER NOT NULL,blocked TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS engine_policy_log(
    seq INTEGER PRIMARY KEY,plan TEXT NOT NULL,version INTEGER NOT NULL,blocked TEXT NOT NULL,actor TEXT NOT NULL,created INTEGER NOT NULL)`);
  const row=db.prepare('SELECT * FROM engine_permissions WHERE plan=?');
  function planAccess(plan){
    const record=row.get(plan),blocked=JSON.parse(record?.blocked||'[]');
    return {plan,version:record?.version||0,access:accessMap(blocked)};
  }
  const rights=owner=>engineAccess(db,product.entitlement(owner,Date.now(),false).code,owner);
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
    const info={enabled,...(enabled&&state.researchBatch===1?{researchBatch:true}:{}),...(enabled&&state.python===1?{python:true}:{}),...(enabled&&state.parallelTeam===1&&product.budget?.live?{parallelTeam:true}:{}),...(enabled&&state.work===1&&state.acp===1?{acp:true,acpSource:process.env.AGENT_EXTENDED_PROTOCOL==='1'}:{}),...(enabled&&state.work===1?{work:true}:{}),...(enabled&&state.repository===1?{repository:true}:{}),access:rights(user.id)};
    if(!admin)return info;
    return {...info,plans:plans(),state:state||null,
      history:db.prepare('SELECT plan,version,blocked,created FROM engine_policy_log ORDER BY seq DESC LIMIT 8').all().map(x=>({...x,blocked:JSON.parse(x.blocked)}))};
  }
  const busy=new Set();
  const allowsMeteredResearch=user=>!freeOnlyPlan(db,product.entitlement(user.id,Date.now(),false).code);
  // Index requests may run while the gateway starts. Apply its admission
  // checks before sending any query to an external service.
  function authorizeResearch(user,starting=false){
    const owner=user.id;
    if(!routing.live||!routing.allowed(user)||!canUse(owner,'research')||!canUse(owner,'webSearch'))fail(403,'forbidden');
    const access=product.entitlement(owner,Date.now(),false);
    if(!access.agent)fail(403,'service_disabled');
    ai.select(access.code,'agent',owner);
    if(starting&&(busy.has(owner)||busy.size>=4)||readPolicy(db).paused||
      db.prepare("SELECT 1 FROM agent_jobs WHERE owner=? AND state IN ('queued','running')").get(owner))fail(409,'workspace_busy');
    return true;
  }
  async function request(user,d,kind,stillOwner=()=>true,reserveX){
    const catalog=kind==='catalog',memory=kind==='memory',isAdmin=kind==='admin'||catalog||kind==='diagnostics';
    if(isAdmin&&!product.admin(user))fail(403,'forbidden');
    const prefs=kind==='preferences',skills=kind==='skills',session=kind==='session';
    const pairing=kind==='pairing';
    const feature=pairing?'pairing':kind==='webSearch'||kind==='lookup'?'webSearch':memory?'memory':skills?'skills':session?'continuity':prefs||kind==='identity'?'preferences':'inspect';
    if(!d||typeof d!=='object')fail(400,'invalid');
    if(kind==='lookup'){
      if(!validLookupRequest(d))fail(400,'invalid');
    }else if(kind==='webSearch'){
      const term=q=>typeof q==='string'&&q.length<=850&&q.trim()&&q.isWellFormed()&&!/[\x00-\x1f\x7f-\x9f]/u.test(q);
      const keys=['action','role','query'];
      if(d.angles!==undefined){
        keys.push('angles');
        if(!Array.isArray(d.angles)||!d.angles.length||d.angles.length>2||!d.angles.every(term))fail(400,'invalid');
      }
      if(!strict(d,keys)||d.action!=='research.search'||d.role!=='research'||!term(d.query))fail(400,'invalid');
    }else if(pairing){
      if(!pairingInput(d))fail(400,'invalid');
    }else if(kind==='diagnostics'){
      if(d.action!=='diagnostics'||!strict(d,['action']))fail(400,'invalid');
    }else if(kind==='identity'){
      if(!validIdentityInput(d))fail(400,'invalid');
    }else if(kind==='insights'){
      if(d.action!=='insights'||![7,30].includes(d.days)||!strict(d,['action','days']))fail(400,'invalid');
    }else if(catalog){
      if(d.action!=='catalog'||!strict(d,['action']))fail(400,'invalid');
    }else if(memory){
      if(!profiles.includes(d.role)||!(d.action==='memory.search'&&strict(d,['action','role','query'])&&typeof d.query==='string'&&!!d.query.trim()&&d.query.length<=200||
          d.action==='memory.get'&&strict(d,['action','role'])||
          d.action==='memory.set'&&strict(d,['action','role','revision','note'])&&hex(d.revision)&&validNote(d.note)))fail(400,'invalid');
    }else if(skills){
      if(!profiles.includes(d.role)||d.action!=='skills.status'||!strict(d,['action','role']))fail(400,'invalid');
    }else if(session){
      const fields=['action','role','sessionGroup'];
      if(!profiles.slice(1).includes(d.role)||!hex(d.sessionGroup)||!(d.action==='session.status'&&strict(d,fields)||
        d.action==='session.change'&&strict(d,[...fields,'setting','value','revision'])&&hex(d.revision)&&
        ['thinking','goal','branch','rewind','trim'].includes(d.setting)&&typeof d.value==='string'&&d.value.length<=64))fail(400,'invalid');
    }else if(prefs){
      if(!profiles.includes(d.role)||!(d.action==='preferences.get'&&strict(d,['action','role'])||
           d.action==='preferences.set'&&strict(d,['action','role','revision','choices'])&&preference(d)))fail(400,'invalid');
    }else if(!['admin','inspect'].includes(kind)||d.action!=='inspect'||!strict(d,['action']))fail(400,'invalid');
    const owner=user.id;
    // Losing a plan cannot prevent an owner from disconnecting a node.
    // Unprivileged snapshots are filtered before issuing the review ticket.
    const removes=decision=>['stop','dismissDM','rejectDevice','rejectStatus','revoke'].includes(decision);
    const cleanup=pairing&&(d.action==='pairing.list'||removes(d.decision));
    function check(){
      if(!stillOwner()||!routing.live||!routing.allowed(user))fail(403,'forbidden');
      if(!isAdmin&&!cleanup){
        if(!canUse(owner,feature)||d.role&&d.role!=='platform'&&!canUse(owner,d.role))fail(403,'forbidden');
        const e=product.entitlement(owner,Date.now(),false);
        if(!e.agent)fail(403,'service_disabled');
        // The separately metered X service has no provider quota receipt.
        if(d.action==='research.x'&&freeOnlyPlan(db,e.code))fail(403,'service_disabled');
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
      // Commit the one-use consent only once capacity and the current
      // entitlement are confirmed. Never relay a raw X lookup without it.
      if(d.action==='research.x'){
        if(typeof reserveX!=='function')fail(403,'forbidden');
        reserveX();
      }
      let res,raw;
      try{
        res=await transport('http://127.0.0.1:24191/native',{method:'POST',redirect:'error',signal:AbortSignal.timeout(93000),
          headers:{'Content-Type':'application/json',Authorization:'Bearer '+routing.capacityKey},
          body:JSON.stringify({...d,workspaceId:owner})});
        const body=await res.text();
        if(body.length>120000)throw Error();
        raw=JSON.parse(body);
      }catch{if(kind==='lookup')fail(503,'unverified');fail(502,'unverified')}
      if(kind==='lookup'||kind==='webSearch'){
        check();
        if(res.status===401||res.status===403)fail(403,'forbidden');
        if(res.status===429)fail(429,'busy');
      }
      if(!res.ok)fail(res.status===409?409:502,res.status===409?(raw?.error==='conflict'?'conflict':'workspace_busy'):'unverified');
      if(!stillOwner()||!routing.allowed(user)||isAdmin&&!product.admin(user)||
        !isAdmin&&!cleanup&&(!canUse(owner,feature)||d.role&&d.role!=='platform'&&!canUse(owner,d.role)||!product.entitlement(owner,Date.now(),false).agent))fail(403,'forbidden');
      if(kind==='lookup')return lookupResult(d,raw);
      if(kind==='webSearch')return Array.isArray(raw?.items)?raw.items.slice(0,d.angles?24:10):[];
      if(pairing){
        let result;
        try{result=cleanPairing(raw,d)}catch{fail(502,'unverified')}
        if(d.action==='pairing.list'&&(!canUse(owner,'pairing')||!product.entitlement(owner,Date.now(),false).agent)){
          result.rows=result.rows.map(row=>({...row,actions:row.actions.filter(removes)})).filter(row=>row.actions.length);
          result.disconnectOnly=true;
        }
        return result;
      }
      if(kind==='diagnostics')return projectDiagnostics(raw);
      if(kind==='identity')return projectIdentity(raw,d);
      if(kind==='insights')return projectInsights(raw,d.days);
      if(catalog)return projectCatalog(raw);
      if(memory){
        const search=d.action==='memory.search';
        const mode=search&&['hybrid','fts-only'].includes(raw?.searchMode);
        if(!strict(raw,search?['role','revision','note','related',...(mode?['searchMode']:[])]:['role','revision','note'])||raw.role!==d.role||!hex(raw.revision)||!validNote(raw.note)||
          d.action==='memory.set'&&raw.note!==d.note)fail(502,'unverified');
        return {role:raw.role,revision:raw.revision,note:raw.note,...(search?{related:raw.related===true}:{}),...(mode?{searchMode:raw.searchMode}:{})};
      }
      if(session)return raw; // Re-projected by session-controls before HTTP.
      if(skills)return projectSkills(raw,d.role);
      if(kind==='inspect'){
        const report=projectReport(raw,false,rights(owner));
        const build=/^v?(\d{4}\.\d{1,2}\.\d{1,2}(?:-\d{1,5})?)$/.exec(raw.engineVersion);
        if(build)report.runtimeBuild=build[1];
        return report;
      }
      if(!prefs)return projectReport(raw,isAdmin,rights(owner));
      if(!preference(raw)||raw.role!==d.role)fail(502,'unverified');
      return {role:raw.role,revision:raw.revision,choices:raw.choices};
    }finally{busy.delete(owner)}
  }
  return {change,status,canUse,request,authorizeResearch,allowsMeteredResearch};
}
