import {setupGatewaySpend,noteGatewaySpend} from './gateway-spend.mjs';
import {operatorRollout} from './release-readiness.mjs';
import {gatewayModelLabels,routeOrder,labRanges,labDefaults,validPolicy,labLimits,parents} from './model-evals.mjs';
import {historicalRequest,acceptHistorical,queueHistorical} from './historical-estimates.mjs';
import {createHash,createHmac,timingSafeEqual,randomUUID} from 'node:crypto';
const sign=(secret,side,payload)=>createHmac('sha256',secret).update('lord-eval-v1/'+side+'/'+JSON.stringify(payload)).digest('hex');
const labKinds=Object.keys(labLimits);
const idOk=s=>typeof s==='string'&&/^[a-f0-9-]{36}$/.test(s);
const digest=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const integer=(n,max=Number.MAX_SAFE_INTEGER)=>Number.isSafeInteger(n)&&n>=0&&n<=max;
const optional=(n,max)=>n===null||integer(n,max);
const admissionChannel=action=>action==='admitChat'?'chat':action==='admitAgent'?'agent':null;
const invalid=(code='invalid',status=400)=>{throw Object.assign(Error(code),{code,status})};
function readTargets(items,at){
  const targets=[];
  for(const item of Array.isArray(items)?items.slice(0,256):[]){
    if(!digest(item?.fingerprint)||typeof item.model!=='string'||!/^[a-z0-9][a-z0-9._-]{0,62}\/(?:@cf\/)?[a-z0-9][a-z0-9._:+/-]{0,159}$/i.test(item.model))continue;
    const windows=[];
    for(const r of Array.isArray(item.windows)?item.windows.slice(0,6):[]){
      if(!integer(r?.at,at+60000)||r.at<at-86400000||!optional(r.reset,253402300799999)||r.reset!==null&&r.reset<=at||
         !Number.isFinite(r.percent)||r.percent<0||r.percent>100)continue;
      windows.push({at:r.at,reset:r.reset,percent:r.percent});
    }
    const routes=Array.isArray(item.routes)?item.routes.filter(v=>typeof v==='string'&&/^(chat|agent|lord-lab|lord-ir-[a-z]+)$/.test(v)).slice(0,20):[];
    const top={model:item.model,fingerprint:item.fingerprint,routes,windows,...(item.uncertain===true?{uncertain:true}:{})};
    const p=item.tariff;
    if(p&&typeof p.source==='string'&&/^OmniRoute \/ (pricing|models_dev_pricing|pricing_synced)$/.test(p.source)&&
       [p.input,p.output,p.cached].every(n=>Number.isFinite(n)&&n>=0&&n<=1e6&&Math.round(n*10000)/10000===n)&&
       p.input+p.output+p.cached>0&&integer(p.from,at)&&integer(p.until,at+600000)&&p.until>at)
      top.tariff={input:p.input,output:p.output,cached:p.cached,source:p.source,from:p.from,until:p.until};
    if(item.incomplete===true||(item.tariff!=null&&!top.tariff)||(item.uncertain!=null&&typeof item.uncertain!=='boolean')||
       !Array.isArray(item.windows)||windows.length!==item.windows.length)top.incomplete=true;
    targets.push(top);
  }
  return targets;
}
function policy(db){
  const row=db.prepare('SELECT revision,data FROM benchmark_rules WHERE id=1').get();
  return row?{revision:row.revision,rules:{...labDefaults,...JSON.parse(row.data)}}:{revision:0,rules:labDefaults};
}
// Each authorization is bound to one zero tariff and one pinned target. A
// changed key, account, provider endpoint or tariff requires new evidence.
function qualify(db,row,targets,now){
  if(!Object.hasOwn(row,'bound'))return {};
  if(row.usable&&!row.usable.length&&(row.chat||row.agent))return {reason:'excluded'};
  if(!row.bound)return {reason:'pin'};
  const matches=targets?.filter(t=>t.model===row.model&&t.fingerprint===row.bound);
  if(matches?.length!==1||matches[0].incomplete)return {reason:'inventory'};
  const observed=matches[0];
  const windows=observed.windows??[];
  if(windows.some(w=>w.percent<=0||w.reset!==null&&w.reset<=now||w.at<now-86400000))return {windows,reason:'empty'};
  if(row.incident)return {windows,reason:'incident'};
  if(observed.uncertain||observed.tariff||!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='ai_tariffs'").get())return {windows,reason:'rate'};
  const rates=db.prepare(`SELECT id,until,prompt,completion,cache,author FROM ai_tariffs WHERE resolved=? AND fingerprint=?
    AND revoked IS NULL AND since<=? AND until>? LIMIT 2`).all(row.model,row.bound,now,now);
  const rate=rates[0];
  if(rates.length!==1||!rate.author||!integer(rate.until)||rate.prompt!==0||rate.completion!==0||rate.cache!==0)return {windows,reason:'rate'};
  const authorized=!!db.prepare('SELECT 1 FROM benchmark_authority WHERE target=? AND tariff=?').get(row.target,rate.id);
  return {windows,tariff:rate.id,until:rate.until,authorized,...(authorized?{}:{reason:'authority'})};
}

function readRun(r){
  if(!r||!idOk(r.id)||!['running','queued','done','stopped'].includes(r.state)||![2,3].includes(r.rounds)
    ||!['pending','agent','chat','backup','exclude','insufficient'].includes(r.verdict))return;
  const out={id:r.id,state:r.state,automatic:r.automatic===true,verdict:r.verdict,rounds:r.rounds,
    chatOk:r.chatOk===true,agentOk:r.agentOk===true,byKind:{}};
  for(const k of ['updated','started','tested','graded','ms','calls','input','output','metered','nanoUSD','priced']){
    if(!integer(r[k]))return;
    out[k]=r[k];
  }
  if(out.tested>labKinds.length*r.rounds||out.graded>out.tested||out.priced>out.calls||out.metered>out.calls)return;
  for(const k of ['score','chat','agent','baseline']){
    if(!optional(r[k],100))return;
    out[k]=r[k];
  }
  out.change=out.score!=null&&out.baseline!=null?out.score-out.baseline:null;
  for(const kind of labKinds){
    const data=r.byKind?.[kind];
    if(!Array.isArray(data)||data.length!==8) return;
    const [score,n,miss,ms,cost,priced,calls,error]=data;
    if(!optional(score,100)||!integer(n,r.rounds)||!integer(miss,r.rounds-n)||!optional(ms,300000)
      ||!integer(cost)||!integer(calls,12)||!integer(priced,calls)||error!==null&&!(typeof error==='string'&&
      /^(?:http-\d{3}|unverified|identity|not-provisioned|removed|stopped|transport|timeout|interrupted)$/.test(error)))return;
    out.byKind[kind]=[score,n,miss,ms,cost,priced,calls,error];
  }
  return out;
}
// The signed router never uploads account pins, free-form responses, URLs,
// prompts or provider credentials. Still reconstruct the public admin schema.
export function readLab(raw,at){
  if(raw?.version!==1||!Array.isArray(raw.candidates)||!integer(raw.total)||!integer(raw.remaining,validPolicy(raw.rules)?raw.rules.daily:labDefaults.daily))return;
  const lab={version:1,at,fallbackOff:raw.fallbackOff===true,remaining:raw.remaining,applied:validPolicy(raw.rules)?raw.rules:labDefaults,
    costPerRound:integer(raw.costPerRound,1000)?raw.costPerRound:null,total:raw.total,guard:raw.guard===true,armed:raw.armed===true,staging:raw.staging===true,
    exceptions:['simple','reasoning','coding','browser','document','json','review','summary','light']
      .filter(k=>Array.isArray(raw.exceptions)&&raw.exceptions.includes(k)),candidates:[]};
  const pools=arr=>['chat','agent'].filter(k=>Array.isArray(arr)&&arr.includes(k));
  if(digest(raw.token)){
    lab.token=raw.token;
    const readiness=operatorRollout(raw.rollout);
    if(readiness)lab.rollout=readiness;
    if(Array.isArray(raw.providers))lab.providers=raw.providers.slice(0,64)
      .filter(p=>typeof p?.name==='string'&&/^[a-z][a-z0-9-]{0,31}$/.test(p.name)&&integer(p.total,100000)&&integer(p.active,p.total))
      .map(({name,total,active})=>({name,total,active}));
    if(typeof raw.globalFallback==='boolean')lab.globalFallback=raw.globalFallback;
    lab.holds=[];
    for(const item of Array.isArray(raw.holds)?raw.holds.slice(0,48):[]){
      if(!digest(item?.target)||!integer(item.at,at)||typeof item.model!=='string'||!/^(?=.{1,223}$)(?:[a-z0-9][a-z0-9._-]{0,62}\/@cf\/)?[a-z0-9][a-z0-9._:+/-]{0,222}$/i.test(item.model))continue;
      lab.holds.push({target:item.target,model:item.model,at:item.at,channels:pools(item.channels),conflict:item.conflict===true,restorable:item.restorable===true});
    }
    const r=raw.receipt;
    if(idOk(r?.id)&&['changed','rejected'].includes(r.result))lab.receipt={id:r.id,result:r.result};
  }
  for(const row of raw.candidates.slice(0,96)){
    if(!digest(row?.target)||typeof row.model!=='string'||!/^(?=.{1,223}$)(?:[a-z0-9][a-z0-9._-]{0,62}\/@cf\/)?[a-z0-9][a-z0-9._:+/-]{0,222}$/i.test(row.model))continue;
    const copy={target:row.target,model:row.model,staged:row.staged===true,chat:row.chat===true,agent:row.agent===true};
    if(Object.hasOwn(row,'bound'))copy.bound=digest(row.bound)?row.bound:null;
    if(lab.token&&integer(row.connections)&&Array.isArray(row.usable)){
      copy.usable=pools(row.usable);
      copy.connections=row.connections;
      copy.automatic=row.automatic===true;
      copy.canPause=!!copy.bound&&row.canPause===true;
      // The evaluator owns local combo and alias eligibility. Never infer it
      // from a grade, or from the absence of a current membership.
      if(Array.isArray(row.admit)&&row.admit.length<=2&&pools(row.admit).length===row.admit.length&&
          row.automatic===false&&[row.chat,row.agent,row.staged,row.incident??false].every(x=>typeof x==='boolean')&&
          validPolicy(raw.rules)&&Array.isArray(raw.holds)&&lab.holds.length===raw.holds.length)
        copy.admit=pools(row.admit);
      const t=row.traffic;
      if(integer(t?.ok)&&integer(t.failed)&&integer(t.last,at)&&t.last>at-86400000)
        copy.traffic={ok:t.ok,failed:t.failed,last:t.last};
    }
    if(row.ordered===true&&row.model===routeOrder.candidate){
      copy.ordered=true;
      copy.isolated=row.isolated===true;
    }
    if(row.incident===true)copy.incident=true;
    if(row.run){
      copy.run=readRun(row.run);
      if(!copy.run)continue;
    }
    const p=row.permit;
    if(p&&integer(p.until)&&integer(p.chat,1)&&integer(p.agent,1))copy.permit={chat:p.chat,agent:p.agent,until:p.until};
    lab.candidates.push(copy);
  }
  if(lab.total!==lab.candidates.length||raw.candidates.length!==lab.total)
    for(const row of lab.candidates)delete row.admit;
  return lab;
}
const activeRun=r=>['queued','running'].includes(r?.state);
// Unmetered evaluation probes must not consume direct free-tier pools.
const routeHash=name=>createHash('sha256').update(name.toLowerCase()).digest('hex');
function protectedModels(db){
  if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='free_routes' AND type='table'").get())return new Set();
  const rows=db.prepare('SELECT route FROM free_routes LIMIT 4097').all();
  return rows.length>4096?null:new Set(rows.map(r=>routeHash(r.route)));
}
// A probe permit is only permission to test. Admission additionally requires
// a current, complete grade for this exact pin, policy and destination.
function eligible(lab,row,channel,blocked,now){
  const {run,permit}=row,{rules}=lab;
  if(!lab.guard||!lab.requested||!lab.armed||!lab.staging||!lab.fallbackOff||lab.globalFallback!==false||!lab.token||
     now-lab.at>600000||lab.at>now+60000||!blocked||blocked.has(routeHash(channel))||
     Object.keys(parents).some(k=>parents[k]===channel&&blocked.has(routeHash('lord-ir-'+k)))||
     Object.keys(labRanges).some(k=>lab.applied[k]!==rules[k]))return false;
  if(row.authorized!==true||!row.tariff||row.until<=now||row.protected||row.pending||row.reason||
     row.automatic!==false||row.incident||!row.bound||row.connections!==1||row[channel]||
     Number(row.staged)+Number(row.chat)+Number(row.agent)!==1)return false;
  const conflict=s=>s.target===row.target||s.model.toLowerCase()===row.model.toLowerCase();
  if(lab.holds.some(conflict)||lab.candidates.some(s=>s!==row&&conflict(s)))return false;
  if(permit?.[channel]!==1||permit.until<=now||run?.state!=='done'||run.rounds<rules.rounds||
     run.started>run.updated||run.updated>lab.at+60000||run.updated+rules.days*86400000!==permit.until||
     run.tested!==labKinds.length*run.rounds||run.graded!==run.tested||run.calls<run.tested||run.priced||run.nanoUSD||
     run.score===null||
     !['chat','agent'].includes(run.verdict)||!run[channel+'Ok']||run[channel]<rules[channel])return false;
  return labKinds.every(kind=>{
    const [score,count,miss,,cost,paid,calls,error]=run.byKind[kind];
    return score!==null&&count===run.rounds&&!miss&&!cost&&!paid&&calls>=count&&!error;
  });
}
function labCommands(db,now=Date.now()){
  return db.prepare('SELECT target,action,id,rounds FROM benchmark_requests WHERE created>=? ORDER BY created LIMIT 16').all(now-1800000);
}
function acknowledge(db,lab,at){
  db.prepare('DELETE FROM benchmark_requests WHERE created<?').run(at-1800000);
  if(!lab)return;
  const remove=db.prepare('DELETE FROM benchmark_requests WHERE target=? AND id=? AND action=?');
  for(const {target,run} of lab.candidates){
    if(!run)continue;
    remove.run(target,run.id,'start');
    if(!activeRun(run))remove.run(target,run.id,'stop');
  }
}
export function evaluationLink(db,secret,scores=()=>[],ingest=()=>{},isOperator=u=>!!u?.id&&u.id===process.env.PLATFORM_ADMIN_ID){
  setupGatewaySpend(db);
  db.exec('CREATE TABLE IF NOT EXISTS evaluation_status(id INTEGER PRIMARY KEY,at INTEGER,report TEXT)');
  db.exec('CREATE TABLE IF NOT EXISTS benchmark_requests(target TEXT PRIMARY KEY,action TEXT,id TEXT,rounds INTEGER,created INTEGER)');
  db.exec('CREATE TABLE IF NOT EXISTS benchmark_prefs(id INTEGER PRIMARY KEY,armed INTEGER NOT NULL)');
  db.exec('CREATE TABLE IF NOT EXISTS benchmark_rules(id INTEGER PRIMARY KEY,revision INTEGER,data TEXT); CREATE TABLE IF NOT EXISTS benchmark_authority(target TEXT PRIMARY KEY,tariff INTEGER NOT NULL)');
  db.exec('CREATE TABLE IF NOT EXISTS combo_request(slot INTEGER PRIMARY KEY CHECK(slot=1),id TEXT,action TEXT,target TEXT,token TEXT,until INTEGER,result TEXT)');
  if(!db.prepare("SELECT 1 FROM pragma_table_info('combo_request') WHERE name='action'").get())
    db.exec("ALTER TABLE combo_request ADD COLUMN action TEXT; UPDATE combo_request SET result='rejected' WHERE result IS NULL");
  db.exec('CREATE TABLE IF NOT EXISTS combo_admission(slot INTEGER PRIMARY KEY CHECK(slot=1),id TEXT,actor TEXT,revision INTEGER,tariff INTEGER,run TEXT,bound TEXT)');
  db.exec('CREATE TABLE IF NOT EXISTS release_check_order(revision INTEGER PRIMARY KEY,target TEXT,checked INTEGER,scan INTEGER)');
  const change=()=>db.prepare('SELECT id,action,target,token,until,result FROM combo_request WHERE slot=1').get();
  const armLab=()=>!!db.prepare('SELECT armed FROM benchmark_prefs WHERE id=1').get()?.armed;
  function stillEligible(cmd,lab){
    const saved=db.prepare('SELECT * FROM combo_admission WHERE slot=1 AND id=?').get(cmd.id);
    const row=lab?.candidates.find(r=>r.target===cmd.target);
    return saved&&isOperator({id:saved.actor})===true&&lab?.revision===saved.revision&&lab.token===cmd.token&&
      row?.admit?.includes(admissionChannel(cmd.action))&&row.tariff===saved.tariff&&
      row.run.id===saved.run&&row.bound===saved.bound&&cmd.until<=row.until&&cmd.until<=row.permit.until;
  }
  function accept({request,mac}){
    const {nonce,at,report}=request??{};
    if(!secret||!Number.isSafeInteger(at)||Math.abs(Date.now()-at)>60000||typeof nonce!=='string'||!/^[a-f0-9-]{36}$/.test(nonce)||
       typeof mac!=='string'||!/^[a-f0-9]{64}$/.test(mac)||!timingSafeEqual(Buffer.from(mac),Buffer.from(sign(secret,'request',request))))return;
    if(report?.historical){
      const history=acceptHistorical(db,report.historical,Date.now(),report.continueScan===true);
      const reply={nonce,...(history?{history}:{})};
      return {reply,mac:sign(secret,'reply',reply)};
    }
    let changed=false;
    if(report){
      const fields=['chat','agent','remaining','connected','removedChat','removedAgent','removedAccounts'];
      if(!fields.every(k=>Number.isSafeInteger(report[k])&&report[k]>=0))return;
      const benchmarks=[];
      for(const row of Array.isArray(report.benchmarks)?report.benchmarks.slice(0,96):[]){
        if(typeof row?.model!=='string'||!/^(?=.{1,223}$)(?:[a-z0-9][a-z0-9._-]{0,62}\/@cf\/)?[a-z0-9][a-z0-9._:+/-]{0,222}$/i.test(row.model))continue;
        const grades={},retries={};
        for(const task of ['simple','reasoning','coding','browser','document','json','review','summary','light']){
          const g=row.grades?.[task];
          if(!Array.isArray(g)||g.length!==3||!Number.isInteger(g[1])||g[1]<0||g[1]>3||
              !(g[1]===0?g[0]===null:Number.isInteger(g[0])&&g[0]>=0&&g[0]<=100)||![0,1].includes(g[2]))continue;
          const reason=row.retries?.[task];
          if(typeof reason==='string'&&/^(?:http-\d{3}|timeout|transport|identity|not-provisioned|unverified)$/.test(reason))retries[task]=reason;
          grades[task]=g;
        }
        benchmarks.push({model:row.model,...(Object.keys(retries).length?{retries}:{}),agent:row.agent===true,chat:row.chat===true,grades});
      }
      const facts={};
      for(const k of ['logged','identified','history','usage']){
        const n=report.evidence?.facts?.[k];
        if(Number.isInteger(n)&&n>=0&&n<=1024)facts[k]=n;
      }
      const targets=readTargets(report.targets,at);
      const lab=readLab(report.lab,at);
      changed=db.prepare('INSERT INTO evaluation_status VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET at=excluded.at,report=excluded.report WHERE excluded.at>evaluation_status.at')
        .run(at,JSON.stringify({...(targets.length?{targets}:{}),...Object.fromEntries(fields.map(k=>[k,report[k]])),benchmarks,...(lab?{lab}:{}),...(Object.keys(facts).length?{facts}:{})})).changes;
      if(changed){
        if(report.gatewaySpend){
          // Keep the sender's exact positions even if an inventory entry
          // fails validation. An invalid index suppresses that split.
          const allowed=new Set(gatewayModelLabels(targets,benchmarks));
          const labels=gatewayModelLabels(report.targets,report.benchmarks).map(x=>allowed.has(x)?x:null);
          noteGatewaySpend(db,report.gatewaySpend,at,labels);
        }
        acknowledge(db,lab,at);
        const cmd=change();
        if(cmd?.id&&cmd.result===null){
          const result=lab?.receipt?.id===cmd.id?lab.receipt.result:at>=cmd.until?'expired':
            !lab&&admissionChannel(cmd.action)?'rejected':null;
          if(result)db.prepare('UPDATE combo_request SET result=? WHERE id=?').run(result,cmd.id);
        }
        if(report.evidence)try{ingest({...report.evidence,targets},benchmarks)}catch{}
      }
    }
    let feedback=[];
    if(report)try{feedback=scores()}catch{}
    const reply={nonce,feedback};
    if(report?.lab?.version===1){
      reply.lab=labCommands(db);reply.armLab=armLab();
      reply.rules=policy(db).rules;
      reply.permits=[];
      const current=status();
      const cmd=change();
      if(current?.at===at&&cmd&&cmd.result===null&&cmd.until>Date.now()){
        const admit=admissionChannel(cmd.action);
        if(admit&&changed&&!stillEligible(cmd,current.lab))
          db.prepare("UPDATE combo_request SET result='rejected' WHERE id=? AND result IS NULL").run(cmd.id);
        else if(admit?changed:['suspend','restore'].includes(cmd.action))
          reply.change={id:cmd.id,target:cmd.target,token:cmd.token,action:cmd.action,until:cmd.until};
      }
      if(current?.at===at)for(const row of current.lab?.candidates??[]){
        if(!row.reason&&!row.protected&&row.authorized)reply.permits.push({target:row.target,until:row.until,
          ...(changed&&row.admit?.length?{admission:true}:{})});
      }
      const stored=protectedModels(db);
      if(stored)reply.protected=[...stored];
      const check=Date.now();
      if(stored&&report.orderVersion===routeOrder.revision&&current?.at===at&&current.lab?.token&&
         check>=routeOrder.requested&&check<routeOrder.expires){
        reply.orderVersion=routeOrder.revision;
        const row=current.lab?.candidates.find(r=>r.model===routeOrder.candidate&&r.ordered&&(r.staged||r.chat)&&!r.agent);
        const snapshot=row&&current.targets?.find(t=>t.model===row.model&&t.fingerprint===row.bound);
        const active=current.lab?.rollout;
        const rev=routeOrder.revision;
        db.prepare('INSERT OR IGNORE INTO release_check_order VALUES(?,NULL,?,0)').run(rev,check);
        if(db.prepare('SELECT 1 FROM release_check_order WHERE revision=? AND scan=0').get(rev)){
          // Ask the existing operator scanner for this release's billing cycle.
          // No generated zero tariff, extra calls or increased rolling budget.
          db.exec('SAVEPOINT verify_archive');
          try{
            const month=new Date(routeOrder.requested).toISOString().slice(0,7);
            queueHistorical(db,{action:'rescanCosts',month,confirm:true},check);
            db.prepare('UPDATE release_check_order SET scan=1 WHERE revision=?').run(rev);
            db.prepare('INSERT INTO audit(actor,action,target,created) VALUES(?,?,?,?)')
              .run('release','finance-rescanCosts',month,check);
          }catch{db.exec('ROLLBACK TO verify_archive')}
          db.exec('RELEASE verify_archive');
        }
        // Test-only permission for the signed local order. Bind once to the
        // operator-confirmed Workers Free generation. No scheduled authority,
        // no billing rates, no fallback, no direct customer pool, no re-key.
        if(active&&['queued','testing'].includes(active.secondary)&&row?.bound&&snapshot&&
           (current.lab.fallbackOff||row.isolated)&&current.lab.globalFallback===false&&!row.protected&&!row.incident&&
           !snapshot.incomplete&&!snapshot.uncertain&&!snapshot.tariff&&!snapshot.windows?.some(w=>w.percent<=0)&&
           !db.prepare('SELECT 1 FROM ai_tariffs WHERE resolved=? AND fingerprint=? AND (revoked IS NOT NULL OR (until>? AND (prompt>0 OR completion>0 OR cache>0)))').get(row.model,row.bound,check)){
          db.prepare('UPDATE release_check_order SET target=? WHERE revision=? AND target IS NULL').run(row.target,rev);
          if(db.prepare('SELECT 1 FROM release_check_order WHERE revision=? AND target=?').get(rev,row.target)&&
              !reply.permits.some(t=>t.target===row.target))reply.permits.push({target:row.target,until:Math.min(routeOrder.expires,check+180000)});
        }
      }
      if([1,2].includes(report.historyVersion)&&current?.at===at){
        const now=Date.now();
        if(report.historyVersion===2){
          const recent=historicalRequest(db,now,2,true);
          if(recent)reply.recent=recent;
        }
        const history=historicalRequest(db,now,report.historyVersion);
        if(history)reply.history=history;
      }
    }
    return {reply,mac:sign(secret,'reply',reply)};
  }
  function status(){
    const row=db.prepare('SELECT at,report FROM evaluation_status WHERE id=1').get();
    if(!row)return null;
    const value={at:row.at,...JSON.parse(row.report)};
    if(value.lab){
      const cmd=change();
      if(cmd)value.lab.change={action:cmd.action,target:cmd.target,result:cmd.result??(cmd.until<=Date.now()?'expired':'pending')};
      value.lab.requested=armLab();
      const blocked=protectedModels(db);
      const accounts=new Set();
      if(db.prepare("SELECT 1 FROM sqlite_schema WHERE name='free_route_binding'").get()){
        for(const x of db.prepare('SELECT DISTINCT fingerprint FROM free_route_binding').all())accounts.add(x.fingerprint);
      }
      // Reserve the entire connection even after a rotation, while the
      // affected direct route waits for operator review.
      for(const x of value.targets??[])if(blocked?.has(routeHash(x.model)))accounts.add(x.fingerprint);
      const legacy=!value.lab.applied;
      Object.assign(value.lab,policy(db),{ranges:labRanges});
      value.lab.costPerRound??=Object.values(labLimits).reduce((a,b)=>a+b,0);
      value.lab.applied??=labDefaults;
      for(const row of value.lab.candidates){
        row.protected=!blocked||blocked.has(routeHash(row.model))||accounts.has(row.bound);
        Object.assign(row,qualify(db,row,value.targets,Date.now()));
        if(legacy)row.reason='inventory';
        if(row.bound&&!value.lab.fallbackOff&&!row.reason)row.reason='fallback';
        if(row.bound&&value.lab.token&&value.lab.globalFallback!==false&&!row.reason)row.reason='global';
      }
      for(const cmd of labCommands(db)){
        const entry=value.lab.candidates.find(x=>x.target===cmd.target);
        if(entry)entry.pending=cmd.action;
      }
      const now=Date.now();
      for(const row of value.lab.candidates)if(row.admit)
        row.admit=row.admit.filter(channel=>eligible(value.lab,row,channel,blocked,now));
    }
    return value;
  }
  // This endpoint is mounted behind the same product.admin check as the
  // other operator controls. Only signed inventory digests cross the bridge.
  function command(user,data){
    if(!secret)invalid('offline',503);
    if(!user?.id)invalid('forbidden',403);
    const channel=admissionChannel(data?.action);
    if(channel||['suspend','restore'].includes(data?.action)){
      const {target,action,token}=data;
      if(channel&&isOperator(user)!==true)invalid('forbidden',403);
      if(!digest(target)||!digest(token)||data.acknowledged!==true||
        Object.keys(data).some(k=>!['action','target','token','revision','acknowledged'].includes(k)))invalid();
      db.exec('BEGIN IMMEDIATE');
      try{
        const now=Date.now(),lab=status()?.lab;
        if(!lab||now-lab.at>600000)invalid('offline',503);
        if(lab.token!==token||lab.revision!==data.revision||lab.change?.result==='pending')invalid('stale',409);
        const row=lab.candidates.find(r=>r.target===target);
        const held=lab.holds?.find(r=>r.target===target);
        if(channel?!row?.admit?.includes(channel):
          action==='suspend'?(!row?.canPause||row.staged||row.pending||activeRun(row.run)||held):
          (!held?.restorable||row||held.conflict))invalid('forbidden',403);
        const id=randomUUID();
        const until=channel?Math.min(now+150000,row.until,row.permit.until):now+150000;
        db.prepare('INSERT OR REPLACE INTO combo_request(slot,id,action,target,token,until,result) VALUES(1,?,?,?,?,?,NULL)')
          .run(id,action,target,token,until);
        if(channel)db.prepare('INSERT OR REPLACE INTO combo_admission VALUES(1,?,?,?,?,?,?)')
          .run(id,user.id,lab.revision,row.tariff,row.run.id,row.bound);
        db.prepare('INSERT INTO audit(actor,action,target,created) VALUES(?,?,?,?)').run(user.id,'combo-'+action,target,now);
        db.exec('COMMIT');
      }catch(e){db.exec('ROLLBACK');throw e}
      return {lab:status().lab};
    }
    if(data?.action==='rules'||data?.action==='authorize'){
      const keys=data.action==='rules'?['rules']:['target','tariff','enabled'];
      if(data.acknowledged!==true||Object.keys(data).some(k=>!['action','revision','acknowledged',...keys].includes(k)))invalid();
      db.exec('BEGIN IMMEDIATE');
      try{
        const previous=policy(db),now=Date.now();
        if(data.revision!==previous.revision)invalid('stale',409);
        let rules=previous.rules,tag;
        if(data.action==='rules'){
          if(!validPolicy(data.rules))invalid();
          rules=data.rules;
          tag=JSON.stringify(rules);
        }else{
          const lab=status()?.lab;
          if(!lab||now-lab.at>600000)invalid('offline',503);
          const row=lab.candidates.find(x=>x.target===data.target);
          if(!row||!digest(data.target)||typeof data.enabled!=='boolean')invalid();
          if(data.enabled){
            if(row.protected||!row.tariff||data.tariff!==row.tariff)invalid('forbidden',403);
            db.prepare('INSERT OR REPLACE INTO benchmark_authority VALUES(?,?)').run(row.target,row.tariff);
          }else db.prepare('DELETE FROM benchmark_authority WHERE target=?').run(row.target);
          tag=row.target+'/'+Number(data.enabled);
        }
        db.prepare('INSERT OR REPLACE INTO benchmark_rules VALUES(1,?,?)').run(previous.revision+1,JSON.stringify(rules));
        db.prepare('INSERT INTO audit(actor,action,target,created) VALUES(?,?,?,?)').run(user.id,'benchmark-'+data.action,tag,now);
        db.exec('COMMIT');
      }catch(e){db.exec('ROLLBACK');throw e}
      return {lab:status()?.lab??null};
    }
    if(data?.action==='arm'||data?.action==='pause'){
      if(Object.keys(data).some(k=>!['action','acknowledged'].includes(k))||data.acknowledged!==true)invalid();
      const lab=status()?.lab;
      const armed=data.action==='arm',now=Date.now();
      if(armed&&(!lab?.staging||now-lab.at>600000))invalid('offline',503);
      db.exec('BEGIN IMMEDIATE');
      try{
        db.prepare('INSERT OR REPLACE INTO benchmark_prefs VALUES(1,?)').run(+armed);
        db.prepare('INSERT INTO audit(actor,action,target,created) VALUES(?,?,?,?)').run(user.id,'benchmark-'+data.action,'lord-lab',now);
        db.exec('COMMIT');
      }catch(e){db.exec('ROLLBACK');throw e}
      return {lab:status()?.lab??null};
    }
    if(!data||typeof data!=='object'||!['start','stop','status'].includes(data.action)
       ||Object.keys(data).some(k=>!['action','target','rounds','seen','acknowledged'].includes(k)))invalid();
    if(data.action==='status')return {lab:status()?.lab??null};
    const {action,target,rounds,seen}=data;
    if(!digest(target)||!(seen===null||idOk(seen))||![2,3].includes(rounds))invalid();
    if(action==='start'&&data.acknowledged!==true)invalid();
    db.exec('BEGIN IMMEDIATE');
    try{
      const now=Date.now(),lab=status()?.lab;
      if(!lab||now-lab.at>600000)invalid('offline',503);
      const row=lab.candidates.find(r=>r.target===target);
      if(!row||seen!==(row.run?.id??null))invalid('stale',409);
      if(lab.change?.result==='pending'&&lab.change.target===target)invalid('stale',409);
      if(action==='start'&&(row.protected||row.reason||lab.rules.daily===0))invalid('forbidden',403);
      const pending=labCommands(db,now);
      if(pending.some(p=>p.target===target))invalid('stale',409);
      if(pending.length>=16)invalid('too_many',429);
      if(action==='start'?activeRun(row.run):!activeRun(row.run))invalid('stale',409);
      const id=action==='start'?randomUUID():row.run.id;
      db.prepare('INSERT OR REPLACE INTO benchmark_requests(target,action,id,rounds,created) VALUES(?,?,?,?,?)')
        .run(target,action,id,action==='start'?rounds:row.run.rounds,now);
      db.prepare('INSERT INTO audit(actor,action,target,created) VALUES(?,?,?,?)')
        .run(user.id,'benchmark-'+action,id,now);
      db.exec('COMMIT');
    }catch(e){db.exec('ROLLBACK');throw e}
    return {lab:status().lab};
  }
  return {accept,status,command};
}
