import {workOperation,subagentOperation} from './native-work.mjs';
// Runs only in the production broker and in the selected owner's isolated
// runtime. Keep the WebSocket on loopback. Only a bounded projection may exit.
import {spawn} from 'node:child_process';
import {validSkills,cleanSkills,skills} from './native-skills.mjs';
import {sessionMetrics} from './native-session-metrics.mjs';
import {validSession,cleanSession,projectSession} from './native-sessions.mjs';
import {validMemory,cleanMemory,memory} from './native-memory.mjs';
import {validIdentity,cleanIdentity,identity} from './native-identity.mjs';
import {pairingInput,nativePairing,cleanPairing,validDiagnostics,cleanDiagnostics,diagnostics} from './native-diagnostics.mjs';
import {validLookup,readLookup,lookupScope,projectLookup,validInsights,cleanInsights,insights} from './native-insights.mjs';
import {validCatalog,cleanCatalog,catalog} from './native-catalog.mjs';
import {keyOf} from './pool.mjs';
import {xConfigured} from './live/network.mjs';
import {validPreferences,preferences,cleanPreferences} from './native-preferences.mjs';

export {lookupScope};
export function validRequest(job){
  if(!job||typeof job!=='object'||Array.isArray(job)||typeof job.workspaceId!=='string'||
     !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(job.workspaceId))return false;
  if(job.action==='research.search'){
    const term=q=>typeof q==='string'&&q.length<=850&&!!q.trim()&&q.isWellFormed()&&!/[\x00-\x1f\x7f-\x9f]/u.test(q);
    if(job.role!=='research'||!term(job.query))return false;
    return job.angles===undefined?Object.keys(job).length===4:
      Object.keys(job).length===5&&Array.isArray(job.angles)&&job.angles.length>0&&job.angles.length<=2&&
      job.angles.every(term)&&new Set([job.query,...job.angles]).size===1+job.angles.length;
  }
  if(typeof job.action==='string'&&job.action.startsWith('research.'))return validLookup(job);
  if(job.action==='memory.search')return Object.keys(job).length===4&&['platform','coding','data','marketing','research'].includes(job.role)&&
    typeof job.query==='string'&&!!job.query.trim()&&job.query.length<=200;
  if(job.action==='inspect')return Object.keys(job).length===2&&Object.hasOwn(job,'workspaceId')&&Object.hasOwn(job,'action');
  if(job.action==='pairing.list'||job.action==='pairing.decide'){const {workspaceId,...d}=job;return pairingInput(d)}
  if(job.action==='skills.status')return validSkills(job);
  if(job.action==='diagnostics')return validDiagnostics(job);
  if(['identity.get','identity.set'].includes(job.action))return validIdentity(job);
  if(job.action==='insights')return validInsights(job);
  if(job.action==='catalog')return validCatalog(job);
  if(['memory.get','memory.set'].includes(job.action))return validMemory(job);
  if(['session.status','session.change'].includes(job.action))return validSession(job);
  return ['preferences.get','preferences.set'].includes(job.action)&&validPreferences(job);
}

// Rebuild on BOTH sides of docker exec. Never relay a skill description,
// account id, transcript, file path, model identifier, error, or unknown slug.
export function cleanInspection(data){
  const num=x=>Number.isSafeInteger(x)&&x>=0?x:null;
  const list=(rows,ids)=>Array.isArray(rows)?[...new Set(ids.split(' ').filter(id=>rows.includes(id)))].sort():null;
  const channels='telegram whatsapp slack discord signal imessage matrix irc mattermost googlechat msteams line bluebubbles feishu zalo zalo-personal twitch wechat webchat nextcloud-talk nostr synology-chat';
  const agents=num(data.agents), profiles=agents===null?null:list(data.profiles,'platform coding marketing research data');
  const skills=data.skills, cron=data.cron, nodes=data.nodes;
  const names=list(skills?.names,'1password apple-notes apple-reminders bear-notes blogwatcher blucli bluebubbles camsnap canvas clawhub coding-agent control-ui create-blobster create-template creative-project diagram-maker discord eightctl gemini gh-issues gifgrep github gog goplaces healthcheck himalaya imsg mcporter meme-maker memo model-usage nano-pdf node-connect node-inspect-debugger notion obsidian openai-whisper openai-whisper-api openhue oracle ordercli peekaboo python-debugpy sag session-logs sherpa-onnx-tts skill-creator slack songsee sonoscli spike spotify-player summarize things-mac tmux trello video-frames visualize voice-call wacli weather xurl');
  const fields={
    health:typeof data.healthy==='boolean'?data.healthy:null,
    agents, skills:names&&num(skills.total)!==null&&num(skills.eligible)!==null&&num(skills.bundled)!==null&&
      skills.eligible<=skills.total&&skills.bundled<=skills.total&&names.length<=Math.min(skills.eligible,skills.bundled)?
      {total:skills.total,eligible:skills.eligible,bundled:skills.bundled,names}:null,
    tools:list(data.tools,'read write edit apply_patch exec process browser canvas nodes cron gateway message sessions_list sessions_history sessions_send sessions_spawn sessions_yield session_status agents_list subagents memory_get memory_search web_search web_fetch tts image pdf image_generate video_generate music_generate'),
    sessions:num(data.sessions),
    cron:typeof cron?.enabled==='boolean'&&num(cron.jobs)!==null?{enabled:cron.enabled,jobs:cron.jobs}:null,
    channels:list(data.channels,channels),
    nodes:num(nodes?.paired)!==null&&num(nodes?.connected)!==null?{paired:nodes.paired,connected:nodes.connected}:null,
    plugins:list(data.plugins,channels+' browser memory-core memory-lancedb canvas device-pair diagnostics-otel diffs lobster llm-task phone-control talk-voice voice-call web-search web-fetch acpx thread-ownership workflow-core task-flow'),
    usage:data.usage?.days===30&&num(data.usage.tokens)!==null?{tokens:data.usage.tokens,days:30}:null
  };
  const {health,...rest}=fields;
  const available=Object.keys(fields).filter(key=>fields[key]!==null);
  if(!available.length)throw Error('No native results');
  const engineVersion=typeof data.engineVersion==='string'&&/^\d{4}\.\d{1,2}\.\d{1,2}(?:-\d+)?$/.test(data.engineVersion)?data.engineVersion:null;
  const families=list(data.families,'agents chat sessions skills tools plugins devices nodes cron channels models usage memory approvals tts talk logs config updates health browser files heartbeat presence tasks audio hooks')||[];
  return {version:1,checkedAt:Date.now(),healthy:health,engineVersion,available,families,profiles,...rest};
}

// Match pinned OpenClaw v2026.12.6 schemas. An advertised family means that
// the gateway recognizes an RPC, not that a user may invoke it or that it is
// configured. An absent/failed read remains unknown rather than becoming zero.
export async function inspectGateway(hello,rpc,clean){
  const requests={
    health:['health',{probe:false}],agents:['agents.list'],skills:['skills.status',{agentId:'platform'}],
    tools:['tools.catalog',{agentId:'platform',includePlugins:false}],
    sessions:['sessions.list',{limit:1,rowMode:'compact',includeLastMessage:false,includeDerivedTitles:false}],
    cron:['cron.status'],channels:['channels.status',{probe:false}],nodes:['node.list'],
    plugins:['plugins.list'],usage:['usage.cost',{agentScope:'all',days:30}]
  };
  const results={};
  await Promise.all(Object.entries(requests).map(async([key,[method,params]])=>{
    try{results[key]=await rpc(method,params||{})}catch{}
  }));
  const {health,agents,skills,tools,sessions,cron,channels,nodes,plugins,usage}=results;
  const methods=new Set(Array.isArray(hello.features?.methods)?hello.features.methods:[]);
  const indicators={
    agents:'agents.list',chat:'chat.send',sessions:'sessions.list',skills:'skills.status',tools:'tools.catalog',
    plugins:'plugins.list',devices:'device.pair.list',nodes:'node.list',cron:'cron.status',channels:'channels.status',
    models:'models.list',usage:'usage.cost',memory:'memory.search',approvals:'approval.history',tts:'tts.status',
    talk:'talk.catalog',logs:'logs.tail',config:'config.get',updates:'update.run',health:'health',
    browser:'browser.request',files:'agents.files.get',heartbeat:'last-heartbeat',presence:'system-presence',
    tasks:'tasks.list',audio:'audio.transcribe',hooks:'hooks.status'
  };
  const hasRows=x=>Array.isArray(x)&&x.every(row=>row&&typeof row==='object'&&!Array.isArray(row));
  const entries=hasRows(skills?.skills)?skills.skills:null;
  const eligible=entries?.filter(x=>x.eligible===true&&!x.disabled&&!x.blockedByAllowlist&&!x.blockedByAgentFilter);
  return clean({
    engineVersion:hello.server?.version,families:Object.keys(indicators).filter(key=>methods.has(indicators[key])),
    healthy:typeof health?.ok==='boolean'?health.ok&&health.coreReady!==false:null,
    // Neither internal transport is a user-selectable specialist.
    agents:hasRows(agents?.agents)?agents.agents.filter(x=>!['dialog','delegator'].includes(x.id)).length:null,
    profiles:hasRows(agents?.agents)?agents.agents.map(x=>x.id).filter(id=>!['dialog','delegator'].includes(id)):null,
    skills:entries?{total:entries.length,eligible:eligible.length,bundled:entries.filter(x=>x.bundled===true).length,
      names:eligible.filter(x=>x.bundled===true).map(x=>x.name)}:null,
    tools:hasRows(tools?.groups)&&tools.groups.every(g=>hasRows(g.tools))?tools.groups.flatMap(g=>g.tools.map(t=>t.id)):null,
    sessions:sessions?.totalCount??(sessions?.hasMore===false?sessions.count:null),
    cron,channels:Array.isArray(channels?.channelOrder)?channels.channelOrder:null,
    nodes:hasRows(nodes?.nodes)?{paired:nodes.nodes.filter(x=>x.paired===true).length,connected:nodes.nodes.filter(x=>x.connected===true).length}:null,
    plugins:hasRows(plugins?.plugins)?plugins.plugins.map(x=>x.id):null,
    usage:usage?.cacheStatus&&usage.cacheStatus.status!=='fresh'?null:{days:usage?.days,tokens:usage?.totals?.totalTokens}
  });
}

// Private v4 RPC transport. The bearer secret is read only inside the tenant
// process. No generic call, client-supplied endpoint or secret can be relayed.
export async function withGateway(socket,token,write,run,launchChild=false){
  // v4 preserves this helper's requested scopes only on direct loopback.
  // Session operations can use operator.write without a gateway admin grant.
  const pairing=write==='pairing'||write==='pairing.status';
  const scope=pairing?'operator.pairing':write===false?'operator.read':write===true?'operator.admin':
    write==='operator.write'?'operator.write':null;
  if(!scope||typeof token!=='string'||!token.trim()||
     socket.url!==undefined&&!['ws://127.0.0.1:18789/','ws://127.0.0.1:18789'].includes(socket.url)){
    socket.close();throw Error('Gateway unavailable');
  }
  const scopes=pairing?[scope,write==='pairing.status'?'operator.write':'operator.read']:[scope];
  const pending=new Map();
  let seq=0,challenged=false,closed=false;
  const ready=Promise.withResolvers();
  const fail=(message='Gateway unavailable')=>{
    closed=true;
    ready.reject(Error(message));
    for(const request of pending.values())request.reject(Error(message));
    pending.clear();
  };
  function rpc(method,params){
    if(closed||seq>=24)throw Error('Request unavailable');
    const id=String(++seq),call=Promise.withResolvers();
    const spawning=launchChild&&method==='tools.invoke'&&params.name==='sessions_spawn';
    const timeout=setTimeout(()=>call.reject(Error('Gateway timeout')),spawning?35000:method==='tools.invoke'?19500:10000);
    pending.set(id,{...call,spawning});
    try{socket.send(JSON.stringify({type:'req',id,method,params}))}catch{call.reject(Error('Gateway unavailable'))}
    return call.promise.finally(()=>{clearTimeout(timeout);pending.delete(id)});
  }
  // The first child can wait for concurrent agent workspaces to initialize.
  // Only registration gets the longer deadline, never a model call or retry.
  const timeout=()=>fail('Gateway timeout');
  const handshake=setTimeout(timeout,9000),deadline=setTimeout(timeout,launchChild?45000:24000);
  const close=()=>fail();
  const receive=({data})=>{
    try{
      if(closed||typeof data!=='string'||data.length>4194304)throw Error();
      const frame=JSON.parse(data);
      if(frame.type==='event'&&frame.event==='connect.challenge'){
        if(challenged||!Number.isSafeInteger(frame.payload?.ts)||frame.payload.ts<0||
           typeof frame.payload.nonce!=='string'||!frame.payload.nonce.trim())throw Error();
        challenged=true;
        rpc('connect',{minProtocol:4,maxProtocol:4,role:'operator',scopes,
          client:{id:'gateway-client',mode:'backend',platform:'linux',version:'1.0.0'},auth:{token}}).then(ready.resolve,ready.reject);
      }else if(frame.type==='res'){
        const call=pending.get(frame.id);
        if(!call)return;
        if(frame.ok===true)return call.resolve(frame.payload);
        const error=Error('RPC failed');
        // OpenClaw's startup authorization gate rejects before the tool
        // handler. No other RPC error can prove a mutation did not start.
        if(call.spawning&&frame.ok===false&&frame.error?.code==='UNAVAILABLE'&&
           frame.error.retryable===true&&frame.error.details?.reason==='startup-sidecars'&&
           frame.error.details.method==='tools.invoke')error.code='startup_rejected';
        if(frame.error?.details?.type==='agent_file_conflict')error.code='agent_file_conflict';
        call.reject(error);
      }
    }catch{close()}
  };
  const listeners={close,error:close,message:receive};
  for(const [event,listener] of Object.entries(listeners))socket.addEventListener(event,listener);
  try{
    const hello=await ready.promise;
    clearTimeout(handshake);
    if(closed||hello?.type!=='hello-ok'||hello.protocol!==4||hello.auth?.role!=='operator'||
       !Array.isArray(hello.auth.scopes)||!scopes.every(s=>hello.auth.scopes.includes(s)))throw Error('Not authorized');
    // Never pass the raw hello snapshot, device credential, or connection id.
    const view={server:{version:hello.server?.version},features:{methods:hello.features?.methods}};
    const uptime=hello.snapshot?.uptimeMs;
    if(Number.isSafeInteger(uptime)&&uptime>=0){
      view.uptimeMs=uptime;
      view.updateReported=typeof hello.snapshot.updateAvailable?.latestVersion==='string'&&!!hello.snapshot.updateAvailable.latestVersion.trim()?true:null;
    }
    return await run(view,rpc);
  }finally{
    clearTimeout(handshake);clearTimeout(deadline);fail();
    for(const [event,listener] of Object.entries(listeners))socket.removeEventListener?.(event,listener);
    socket.close();
  }
}

async function inTenant(connect,inspect,clean,profile,skillList,session,notes,index,metrics,persona,diagnose,sessionReport,operate,pair,checkPair,lookup){
  const chunks=[];
  for await(const part of process.stdin)chunks.push(part);
  const job=JSON.parse(Buffer.concat(chunks).toString());
  // Only the selected operation gets a write scope. Branch switching,
  // rewind, manual trimming and agent-file writes require operator.admin.
  const linking=job.action==='pairing.list'||job.action==='pairing.decide';
  const write=linking?(['start','stop','acceptDevice'].includes(job.decision)?true:job.decision==='allowStatus'?'pairing.status':'pairing'):(job.action==='run.stop'||job.action.startsWith('research.'))?'operator.write':job.action==='session.change'&&['thinking','goal'].includes(job.setting)?'operator.write':
    ['preferences.set','session.change','memory.set','identity.set'].includes(job.action);
  const isMemory=job.action.startsWith('memory.'),isIdentity=job.action.startsWith('identity.');
  const data=await connect(new WebSocket('ws://127.0.0.1:18789'),process.env.OPENCLAW_GATEWAY_TOKEN,write,
    (hello,rpc)=>linking?pair(job,rpc,checkPair):job.action.startsWith('research.')?lookup(job,rpc):
      ['memory.search','run.stop','run.guide'].includes(job.action)?operate(job,rpc,skillList,notes):
      job.action==='inspect'?inspect(hello,rpc,clean):
      job.action==='diagnostics'?diagnose(job,rpc,hello):
      job.action==='insights'?metrics(job,rpc):
      job.action==='catalog'?index(job,hello):
      job.action==='skills.status'?skillList(job,rpc):
      job.action.startsWith('session.')?session(job,rpc,sessionReport):
      (isMemory?notes:isIdentity?persona:profile)(job,(method,params)=>{
      if(params?.name!==(isMemory?'MEMORY.md':isIdentity?'IDENTITY.md':'USER.md')||params.agentId!==job.role||
         !(method==='agents.files.get'||(write&&method==='agents.files.set')))throw Error('Blocked');
      return rpc(method,params);
    }));
  process.stdout.write(JSON.stringify(data),()=>process.exit(0));
}

// A fixed program on argv; the authenticated envelope is sent only on stdin.
// Enforce a second deadline inside the container if the Docker client exits.
const script='setTimeout(()=>process.exit(1),26000);('+inTenant+')('+[withGateway,inspectGateway,cleanInspection,preferences,skills,projectSession,memory,catalog,insights,identity,diagnostics,sessionMetrics,workOperation,nativePairing,pairingInput,readLookup].join(',')+').catch(()=>process.exit(1))';
// Only the broker's internal taskOperation admits these operations. Keep
// this narrow program separate from public inspection and project reads.
async function inTeam(connect,operate){
  const chunks=[];
  for await(const part of process.stdin)chunks.push(part);
  const job=JSON.parse(Buffer.concat(chunks).toString());
  const metrics={phase:'connect',waits:0,describes:0,waitMs:0,describeMs:0};
  const observe=phase=>{
    metrics.phase=phase;
    if(phase.endsWith('_pending'))metrics.lag=phase;
  };
  let data;
  try{
    data=await connect(new WebSocket('ws://127.0.0.1:18789'),process.env.OPENCLAW_GATEWAY_TOKEN,
      'operator.write',(hello,rpc)=>{
        observe('rpc');
        return operate(job,hello,async(method,params)=>{
          const start=performance.now();
          try{return await rpc(method,params)}
          finally{
            const ms=Math.round(performance.now()-start);
            if(method==='agent.wait'){metrics.waits++;metrics.waitMs+=ms}
            if(method==='sessions.describe'){metrics.describes++;metrics.describeMs+=ms}
          }
        },observe);
      },job.action==='team.spawn');
  }catch(e){
    if(job.action==='team.spawn'&&e.code==='startup_rejected')data={starting:true};
    else metrics.failure=['Gateway unavailable','Gateway timeout','RPC failed'].includes(e.message)?'unavailable':'invalid';
  }
  process.stdout.write(JSON.stringify({data,metrics}),()=>process.exit(0));
}
const teamScript='setTimeout(()=>process.exit(1),47000);('+inTeam+')('+withGateway+','+subagentOperation+').catch(()=>process.exit(1))';
async function execute(k,job,program=script){
  return new Promise((resolve,reject)=>{
    const command=spawn('docker',['exec','-i','lord-tenant-'+k,'node','-e',program],{
      stdio:['pipe','pipe','ignore'],timeout:program===teamScript&&job.action==='team.spawn'?49000:28000,
      env:{PATH:process.env.PATH,HOME:process.env.HOME,DOCKER_HOST:process.env.DOCKER_HOST}
    });
    const chunks=[];
    let size=0;
    const fail=()=>{command.kill();reject(Error('Gateway unavailable'))};
    command.on('error',fail);
    command.stdin.on('error',fail);
    command.stdout.on('error',fail);
    command.stdout.on('data',chunk=>{
      size+=chunk.length;
      if(size>60000)return fail();
      chunks.push(chunk);
    });
    command.on('close',code=>{
      if(code!==0)return fail();
      try{resolve(JSON.parse(Buffer.concat(chunks).toString()))}catch{fail()}
    });
    command.stdin.end(JSON.stringify(job));
  });
}

// Never log a gateway error, job field, child identifier, text or ticket.
// Treat even the private container's stdout as untrusted at the log boundary.
export async function teamObservation(action,executeTeam,record=console.info){
  const start=performance.now();
  const sample={operation:action==='team.spawn'?'spawn':action==='team.wait'?'wait':'stop',outcome:'transport'};
  try{
    const {data,metrics:m}=await executeTeam();
    for(const field of ['waits','describes','waitMs','describeMs']){
      if(Number.isSafeInteger(m[field])&&m[field]>=0&&m[field]<=60000)sample[field]=m[field];
    }
    const lag=['receipt_pending','reply_pending','stop_pending','session_pending'];
    if(lag.includes(m.lag))sample.lag=m.lag;
    if([...lag,'connect','rpc','wait','terminal','length','receipt','reply','describe','session','completed_run'].includes(m.phase))
      sample.phase=m.phase;
    if(m.failure){
      if(m.failure==='unavailable')throw Error('Gateway unavailable');
      sample.outcome='invalid';
      throw Error('Unverified child operation');
    }
    sample.outcome=data?.starting?'startup':data?.pending?'pending':data?.settling?'settling':
      data?.unsupported?'unsupported':data?.stopped===false?'not_stopped':'ok';
    return data;
  }finally{
    sample.elapsedMs=Math.round(performance.now()-start);
    try{record('lord-team '+JSON.stringify(sample))}catch{/* Logging cannot invalidate a paid result. */}
  }
}

export async function taskOperation(job){
  if(['team.spawn','team.wait','team.stop'].includes(job.action))
    return teamObservation(job.action,()=>execute(keyOf(job.workspaceId),job,teamScript));
  if(!['run.stop','run.guide'].includes(job.action))throw Error();
  return execute(keyOf(job.workspaceId),job);
}

export async function queryNative(runtime,job,invoke=execute){
  if(!validRequest(job))throw Error('Invalid native query');
  if(job.action==='research.xcheck'||job.action==='research.x'){
    const configured=xConfigured(keyOf(job.workspaceId));
    if(job.action==='research.xcheck'||!configured)return {configured};
  }
  // Serialize against work, sign-in, handoff and shutdown. A rejected
  // diagnostic must not tear down a healthy warm browser.
  const result=await runtime.run(job.workspaceId,async()=>{
    try{return await invoke(keyOf(job.workspaceId),job)}catch{return null}
  },lookupScope(job));
  if(!result)throw Error('Gateway unavailable');
  if(job.action==='research.search'){
    if(!Array.isArray(result.items)||result.items.length>(job.angles?24:10))throw Error();
    return {items:result.items.map(({title,url,text,date})=>({title,url,text,date}))};
  }
  if(job.action.startsWith('research.'))return projectLookup(job,result);
  if(job.action==='memory.search'){
    if(result.role!==job.role)throw Error('Gateway unavailable');
    const {related,searchMode,...note}=result;
    if(searchMode!==undefined&&!['hybrid','fts-only'].includes(searchMode))throw Error('Unverified search mode');
    return {...cleanMemory(note),related:related===true,...(searchMode?{searchMode}:{})};
  }
  if(job.action==='pairing.list'||job.action==='pairing.decide')return cleanPairing(result,job);
  if(job.action==='inspect')return cleanInspection(result);
  if(job.action.startsWith('session.'))return cleanSession(result,job);
  if(job.action==='diagnostics')return cleanDiagnostics(result);
  if(job.action==='insights'){
    const verified=cleanInsights(result);
    if(verified.days!==job.days)throw Error('Gateway unavailable');
    return verified;
  }
  if(job.action==='catalog')return cleanCatalog(result);
  const verified=job.action==='skills.status'?cleanSkills(result):job.action.startsWith('memory.')?cleanMemory(result):
    job.action.startsWith('identity.')?cleanIdentity(result):cleanPreferences(result);
  if(!verified.error&&verified.role!==job.role)throw Error('Gateway unavailable');
  return verified;
}
