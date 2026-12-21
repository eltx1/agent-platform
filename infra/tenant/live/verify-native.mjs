// Optional offline acceptance check. Run as agent-tenant with Node 24.
// Uses the already installed image and a synthetic workspace only. No broker,
// attached network, published ports, host credentials, mounts or owner labels.
// --core suppresses Chromium. Without an installed verified production policy
// the core checks and browser.status still run, with an explicit tab skip.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {statSync,mkdtempSync,rmdirSync,readFileSync,realpathSync,writeFileSync,unlinkSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {userInfo} from 'node:os';
import {setTimeout as wait} from 'node:timers/promises';
import {configFor} from './network.mjs';
import {withMemoryReservations} from '../guards.mjs';
import {keyOf} from '../pool.mjs';
import {waitForGateway} from '../gateway.mjs';
import {codingACP} from '../native-skills.mjs';
import {queryNative} from '../native.mjs';
import {closeTaskTabs} from '../native-tabs.mjs';

// Synthetic model only. A successful browser response requires the real
// browser tool's result in the next turn, linked to a single issued call.
export function fixtureMessage(body,issued,canOpen,includeTarget=false){
  // The first request in a fresh role can end with a bootstrap reminder.
  // Only synthetic markers in user turns may select the offline operation.
  const user=body.messages.filter(m=>m.role==='user').map(m=>JSON.stringify(m.content??''));
  const text=user.findLast(line=>/FIXTURE_(FIRST|SECOND|STATUS|BLANK)\b/.test(line))??'';
  const answer=content=>({role:'assistant',content});
  const action=text.includes('FIXTURE_STATUS')?'status':text.includes('FIXTURE_BLANK')?'open':null;
  if(!action){
    const prior=user.some(m=>m.includes('FIXTURE_FIRST'));
    return answer(text.includes('FIXTURE_SECOND')?(prior?'CONTEXT FOUND':'CONTEXT CLEAR'):
      text.includes('FIXTURE_FIRST')?'PILOT READY':'NO FIXTURE MARKER');
  }
  if(action==='open'&&!canOpen)return answer('DISPLAY UNAVAILABLE');
  const expected=action==='open'?{action,targetUrl:'about:blank'}:{action};
  const last=body.messages.at(-1),previous=body.messages.at(-2);
  if(!issued.has(action)){
    if(last?.role==='tool'||!body.tools?.some(t=>t.type==='function'&&t.function?.name==='browser'&&
       t.function.parameters?.properties?.action))return answer('SCHEMA UNAVAILABLE');
    const id='call'+crypto.randomUUID().replaceAll('-','');
    issued.set(action,id);
    return {role:'assistant',content:null,tool_calls:[{id,type:'function',function:{name:'browser',arguments:JSON.stringify(expected)}}]};
  }
  const id=issued.get(action),call=previous?.tool_calls?.[0];
  issued.set(action,null);
  if(!id||last?.role!=='tool'||last.tool_call_id!==id||previous?.role!=='assistant'||previous.tool_calls?.length!==1||
     call.id!==id||call.function?.name!=='browser')return answer('UNLINKED RESULT');
  let args;
  try{args=JSON.parse(call.function.arguments)}catch{return answer('INVALID CALL')}
  if(args?.action!==action||args.targetUrl!==expected.targetUrl||Object.keys(args).length!==Object.keys(expected).length)
    return answer('INVALID CALL');
  const output=Array.isArray(last.content)?last.content.map(p=>p.text??'').join(''):last.content;
  if(typeof output!=='string'||output.length>12000)return answer('INVALID RESULT');
  if(action==='status'){
    let status;
    try{status=JSON.parse(output)}catch{return answer('INVALID STATUS')}
    return answer(status?.enabled===true&&typeof status.running==='boolean'?'STATUS VERIFIED':'INVALID STATUS');
  }
  // Match the production broker's blankTarget contract, including the
  // external-content delimiters in OpenClaw's tabs tool response.
  const ids=[...output.matchAll(/"targetId"\s*:\s*"([A-Za-z0-9_-]{1,96})"/g)];
  if(ids.length===1&&output.match(/"url"\s*:/g)?.length===1){
    try{
      const tab=JSON.parse(output.slice(output.indexOf('{'),output.lastIndexOf('}')+1));
      if(tab.targetId===ids[0][1]&&tab.url==='about:blank'&&!tab.error)
        return answer('BLANK VERIFIED'+(includeTarget?' '+tab.targetId:''));
    }catch{}
  }
  if(/sandbox|failed to start|launch|CDP|display/i.test(output))return answer('BROWSER START FAILED');
  return answer('BLANK UNVERIFIED');
}

// Evaluated only inside the disposable container, never against a real model.
async function bootstrap(reply){
  const {createServer}=require('node:http'),{spawn}=require('node:child_process');
  const fs=require('node:fs'),issued=new Map();
  const config=JSON.parse(process.env.FIXTURE_CONFIG);
  // With --network=none there is no production peer. Bind the synthetic
  // provider to the exact local origin and preserve all browser restrictions.
  config.models.providers.pilot.baseUrl='http://127.0.0.1:8080/v1';
  fs.writeFileSync(process.env.OPENCLAW_CONFIG_PATH,JSON.stringify(config),{mode:0o600});
  delete process.env.FIXTURE_CONFIG;
  setTimeout(()=>process.exit(2),380000);
  // Keep bounded, fixed categories only. Never forward gateway log lines,
  // request bodies, tokens or contents of tool responses to the host.
  const flags=new Set();
  function note(name){
    if(flags.has(name))return;
    flags.add(name);
    fs.writeFileSync('/tmp/fixture-events',[...flags].join(' '),{mode:0o600});
  }
  let displayReady=false;
  if(process.env.DISPLAY===':91'){
    const dir='/tmp/.X11-unix';
    fs.mkdirSync(dir,{recursive:true});fs.chmodSync(dir,0o1777);
    const x=spawn('/usr/bin/Xvfb',[':91','-screen','0','1280x800x24','-nolisten','tcp'],{
      stdio:'ignore',env:{PATH:'/usr/bin:/bin',HOME:'/home/node'}});
    let dead=false;
    const stopped=()=>{dead=true;displayReady=false};
    x.on('exit',stopped).on('error',stopped);
    for(let i=0;!dead&&i<50;i++){
      if(fs.statSync(dir+'/X91',{throwIfNoEntry:false})?.isSocket()){displayReady=true;break}
      await new Promise(resolve=>setTimeout(resolve,100));
    }
  }
  createServer(async(req,res)=>{
    if(req.url!=='/v1/chat/completions'||req.method!=='POST')return res.writeHead(404).end();
    let raw='';
    for await(const part of req){raw+=part;if(raw.length>1048576)return res.writeHead(413).end()}
    note('received');
    const body=JSON.parse(raw);
    const taskResult=body.messages.findLast(m=>m.role==='tool');
    if(taskResult){
      const tail=body.messages.at(-1);
      if(tail.role==='user'){
        note('reminder');
        if(/bootstrap/i.test(JSON.stringify(tail.content)))note('bootstrap');
      }
      if([...issued.values()].includes(taskResult.tool_call_id))note('linked');
    }
    const message=reply(body,issued,displayReady,true);
    if(message.tool_calls)note('issued');
    if(message.content==='NO FIXTURE MARKER')note('unmarked');
    if(body.messages.some(m=>m.role==='tool'))note('tool');
    if(message.content==='CONTEXT FOUND')note('continuity');
    if(message.content==='CONTEXT CLEAR')note('clear');
    if(message.content==='STATUS VERIFIED')note('status');
    if(message.content?.startsWith('BLANK VERIFIED '))note('blank');
    const common={id:'chatcmpl-'+crypto.randomUUID(),created:Math.floor(Date.now()/1000),model:'lord-pilot'};
    const finish_reason=message.tool_calls?'tool_calls':'stop';
    const usage={prompt_tokens:32,completion_tokens:4,total_tokens:36};
    if(!body.stream)return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({...common,
      object:'chat.completion',choices:[{index:0,message,finish_reason}],usage}));
    if(message.tool_calls)message.tool_calls[0].index=0;
    const frame=(delta,finish_reason)=>'data: '+JSON.stringify({...common,object:'chat.completion.chunk',
      choices:[{index:0,delta,finish_reason}],...(finish_reason?{usage}:{})})+'\n\n';
    res.writeHead(200,{'Content-Type':'text/event-stream'}).end(frame(message,null)+frame({},finish_reason)+'data: [DONE]\n\n');
  }).listen(8080,'127.0.0.1',()=>{
    const gateway=spawn(process.execPath,['dist/index.js','gateway','--bind','loopback','--port','18789'],{stdio:['ignore','ignore','pipe']});
    gateway.stderr.on('data',chunk=>{
      for(const [name,pattern] of Object.entries({timeout:/timed? ?out/i,lookup:/ENOTFOUND|EAI_AGAIN/i,
        refused:/ECONNREFUSED/i,network:/network error|fetch failed|unreachable/i,
        policy:/private (ip|address)|ssrf|blocked hostname/i,permission:/EACCES|EPERM/i,
        provider:/provider error|unknown model|no api key|failed before reply/i})){
        if(pattern.test(chunk))note(name);
      }
    });
    gateway.on('error',()=>process.exit(3)).on('exit',()=>process.exit(4));
  });
}

const workspaceId=randomUUID(),key=keyOf(workspaceId),name='lord-tenant-'+key;
const label='net.lordai.native-check',nonce=randomUUID(),image='lord-tenant:2026.12.16';
const random=()=>randomBytes(32).toString('hex');
let id,home,policy,stopped=false,stage='preflight',failures=0;
function browserPolicy(){
  // Same artifact and exact additional syscalls as docker.mjs sandbox().
  // The installed root-owned file is the only accepted input.
  const path='/opt/agent-platform/tenant-pilot/browser.json';
  if(process.argv[2]==='--core')return;
  let raw;
  try{
    const st=statSync(path);
    assert.ok(st.uid===0&&st.isFile()&&!(st.mode&0o022)&&st.size<1048576&&realpathSync(path)===path);
    raw=readFileSync(path);
  }catch(e){
    if(e.code==='ENOENT'||e.code==='EACCES')return;
    throw e;
  }
  assert.equal(createHash('sha256').update(raw).digest('hex'),'cc3e61cabda6bbc1e53e54d27ba4d55a9d3be829b6dd1a596f4a7b31b1cc7849');
  const parsed=JSON.parse(raw);
  parsed.syscalls.push({names:['chroot'],action:'SCMP_ACT_ALLOW'},{names:['clone3'],action:'SCMP_ACT_ERRNO',errnoRet:38});
  const target=home+'/browser.json';
  writeFileSync(target,JSON.stringify(parsed),{mode:0o600,flag:'wx'});
  return target;
}
function docker(args,extra={}){
  return execFileSync('docker',args,{encoding:'utf8',timeout:10000,maxBuffer:65536,stdio:['ignore','pipe','pipe'],
    env:{HOME:home,PATH:process.env.PATH,DOCKER_HOST:process.env.DOCKER_HOST,...extra}}).trim();
}
function verify(){
  assert.ok(!stopped&&/^[0-9a-f]{64}$/.test(id));
  const format='{{.Id}} {{.Name}} {{index .Config.Labels "'+label+'"}} {{.HostConfig.NetworkMode}} {{.State.Running}}';
  assert.equal(docker(['inspect','--type','container','--format',format,id]),[id,'/'+name,nonce,'none','true'].join(' '));
}
function reportFixture(){
  try{
    verify();
    const flags=docker(['exec',id,'cat','/tmp/fixture-events']).split(' ');
    const allowed=new Set(['received','issued','tool','continuity','clear','status','blank','timeout','unmarked',
      'lookup','refused','network','policy','permission','provider','reminder','bootstrap','linked']);
    console.error('Fixture events',flags.filter(flag=>allowed.has(flag)).sort().join(' '));
  }catch{console.error('No fixture events available')}
}
function create(){
  assert.ok(process.argv.length===2||process.argv.length===3&&process.argv[2]==='--core');
  const {uid,username}=userInfo();
  assert.ok(uid>0&&username==='agent-tenant'&&parseInt(process.versions.node)>=24);
  const socket='/run/user/'+uid+'/docker.sock',st=statSync(socket);
  assert.ok(st.isSocket()&&st.uid===uid);
  home=mkdtempSync('/tmp/lord-native-');
  process.env.HOME=home;process.env.DOCKER_HOST='unix://'+socket;
  const security=JSON.parse(docker(['info','--format','{{json .SecurityOptions}}']));
  assert.ok(security.includes('name=rootless'));
  stage='available capacity';
  const guard=withMemoryReservations({});
  const cap=guard.memoryStatus();
  assert.ok(cap.canStartAgent&&cap.shared&&!guard.cpuPressure());
  assert.equal(docker(['ps','-q','--filter','label=net.lordai.owner']),'');
  assert.equal(docker(['ps','-q','--filter','label='+label]),'');
  stage='pinned image';
  // Docker omits Volumes from some image configurations. Field access
  // fails on absent keys with strict templates. Keep rejecting any mounts.
  const digest=docker(['image','inspect','--format','{{.Id}} {{with index .Config "Volumes"}}{{len .}}{{else}}0{{end}}',image]);
  assert.match(digest,/^sha256:[a-f0-9]{64} 0$/);
  stage='verified production Chromium policy';
  policy=browserPolicy();
  console.log(policy?'MODE core + browser status + sandboxed blank tab and cleanup':'MODE core + browser status');
  stage='container creation';
  id=docker(['create','--pull=never','--rm','--name',name,'--label',label+'='+nonce,
    '--init','--network=none','--no-healthcheck','--log-driver=none',
    '--cap-drop=ALL','--security-opt=no-new-privileges','--user=node','--pids-limit=256',
    ...(policy?['--security-opt=seccomp='+policy,'--shm-size=384m','-e','DISPLAY=:91']:[]),
    '--memory=2560m','--memory-swap=2560m','--cpus=2','--tmpfs','/tmp:rw,nosuid,nodev,size=256m,mode=1777',
    '-e','OPENCLAW_STATE_DIR=/home/node/.openclaw','-e','OPENCLAW_CONFIG_PATH=/opt/lord/runtime/openclaw.json',
    '-e','OPENCLAW_DISABLE_BONJOUR=1','-e','OPENCLAW_GATEWAY_TOKEN','-e','FIXTURE_CONFIG',
    '--entrypoint=node',digest.split(' ')[0],'-e','('+bootstrap.toString()+')('+fixtureMessage.toString()+').catch(()=>process.exit(5))'],
    {OPENCLAW_GATEWAY_TOKEN:random(),FIXTURE_CONFIG:JSON.stringify(configFor(random()))});
  assert.match(id,/^[a-f0-9]{64}$/);
  stage='startup';
  docker(['start',id]);verify();
}
function cleanup(){
  stopped=true;
  if(id){
    assert.match(id,/^[a-f0-9]{64}$/);
    const exists=()=>docker(['ps','-aq','--no-trunc','--filter','id='+id]);
    if(exists()===id){
      const format='{{.Id}} {{index .Config.Labels "'+label+'"}}';
      assert.equal(docker(['inspect','--type','container','--format',format,id]),id+' '+nonce);
      docker(['rm','-f',id]);
      assert.equal(exists(),'');
    }
    console.log('PASS isolated container removed');
  }
  if(policy)unlinkSync(policy);
  if(home)rmdirSync(home);
}
async function run(){
  create();
  const runtime={run:(owner,fn)=>{assert.equal(owner,workspaceId);verify();return fn()}};
  const ask=(action,params={})=>queryNative(runtime,{...params,action,workspaceId});
  async function test(title,fn){
    if(stopped)return;
    stage=title;
    try{const summary=await fn();console.log('PASS',title,summary??'')}
    catch{
      if(stopped)return;
      failures++;console.error('FAIL',title);
      reportFixture();
    }
  }
  stage='gateway readiness';
  const gateway=await waitForGateway(key,verify);
  console.log('PASS isolated OpenClaw health endpoint');
  await test('inventory',async()=>{
    let report;
    for(let i=0;i<8;i++){
      try{report=await ask('inspect');if(report.healthy)break}catch{}
      if(stopped)return;
      await wait(800);
    }
    assert.ok(report?.healthy&&report.agents===5&&report.skills?.total>0);
    return {version:report.engineVersion,agents:report.agents,skills:report.skills.total};
  });
  await test('catalog',async()=>{
    const report=await ask('catalog');
    const count=[...report.reported].reduce((n,d)=>n+parseInt(d,16).toString(2).replaceAll('0','').length,0);
    assert.ok(count>0);return {reported:count};
  });
  await test('diagnostics',async()=>{
    const {metrics}=await ask('diagnostics');
    assert.equal(metrics.healthy,true);return {readings:Object.values(metrics).filter(v=>v!==null).length};
  });
  await test('skills',async()=>{
    const report=await ask('skills.status',{role:'research'});
    assert.ok(report.role==='research'&&report.items.length);return {visible:report.items.length};
  });
  for(const [feature,role,value] of [['identity','data',{displayName:'Sample analyst',description:'Research'}],
    ['memory','marketing',{note:'Synthetic sample is green.'}],
    ['preferences','research',{choices:{language:'en',detail:'brief',format:'bullets',tone:'friendly'}}]]){
    await test(feature+' save, read, stale rejection and reset',async()=>{
      const read=()=>ask(feature+'.get',{role}),initial=await read();
      assert.ok(initial.revision);
      const patch={...initial,...value},saved=await ask(feature+'.set',patch);
      assert.ok(saved.revision&&saved.revision!==initial.revision);
      assert.deepEqual(await read(),saved);
      for(const k of Object.keys(value))assert.deepEqual(saved[k],value[k]);
      assert.equal((await ask(feature+'.set',patch)).error,'conflict');
      const restored=await ask(feature+'.set',{...initial,revision:saved.revision});
      for(const k of Object.keys(value))assert.deepEqual(restored[k],initial[k]);
      assert.deepEqual(await read(),restored);
    });
  }
  const role='research',sessionGroup=random();
  await test('local fixture and project continuity',async()=>{
    async function turn(specialist,content){
      verify();
      const user=createHash('sha256').update(JSON.stringify(['project',workspaceId,specialist,sessionGroup])).digest('hex');
      const reply=(await gateway.complete({model:'openclaw/'+specialist,user,stream:false,messages:[{role:'user',content}]})).trim();
      console.log('Turn',specialist,content,['PILOT READY','CONTEXT FOUND','CONTEXT CLEAR'].includes(reply)?reply:'unexpected');
      return reply;
    }
    assert.equal(await turn(role,'FIXTURE_FIRST'),'PILOT READY');
    assert.equal(await turn(role,'FIXTURE_SECOND'),'CONTEXT FOUND');
    assert.equal(await turn('coding','FIXTURE_SECOND'),'CONTEXT CLEAR');
  });
  await test('ACP coding bridge with a separate session',async()=>{
    verify();
    const reply=await codingACP({workspaceId,session:random(),prompt:'FIXTURE_SECOND'});
    verify();
    assert.equal(reply.trim(),'CONTEXT CLEAR');
  });
  await test('project inspection',async()=>{
    const session=await ask('session.status',{role,sessionGroup});
    assert.equal(session.found,true);
    const view={editable:session.editable,branches:session.branches?.length,turns:session.turns?.length,
      usageAvailable:!!session.metrics?.usage,toolsAvailable:!!session.metrics?.tools};
    assert.equal(session.editable,true,'Synthetic thread must support controls after the task settles');
    assert.ok(session.turns?.length>=1,'Verified user turns are required');
    if(session.branches?.length===1&&session.branches[0].active&&!session.goal){
      const change=await ask('session.change',{role,sessionGroup,setting:'trim',value:'250',revision:session.revision});
      assert.equal(change.applied,false);view.trim='verified no-op';
    }
    return view;
  });
  await test('usage and connections',async()=>{
    const result=await ask('insights',{days:7});
    assert.equal(result.days,7);assert.equal(result.nodes?.connected,0);
    return {usageAvailable:!!result.usage,toolCountsAvailable:!!result.tools};
  });
  async function browserTurn(content,expected){
    verify();
    const user=random();
    const reply=(await gateway.complete({model:'openclaw/platform',user,stream:false,
      messages:[{role:'user',content}]})).trim();
    if(reply!==expected&&['DISPLAY UNAVAILABLE','SCHEMA UNAVAILABLE','UNLINKED RESULT','INVALID CALL','INVALID RESULT',
      'INVALID STATUS','BLANK UNVERIFIED','BROWSER START FAILED'].includes(reply))console.error('Browser fixture',reply);
    if(content==='FIXTURE_BLANK'){
      const match=/^BLANK VERIFIED ([a-fA-F0-9]{32})$/.exec(reply);
      assert.ok(match);
      return {agentId:'platform',user,targets:[match[1]]};
    }
    assert.equal(reply,expected);
  }
  await test('native browser status with linked tool result',()=>browserTurn('FIXTURE_STATUS','STATUS VERIFIED'));
  if(policy)await test('Xvfb Chromium about:blank and verified native tab cleanup',async()=>{
    const tab=await browserTurn('FIXTURE_BLANK','BLANK VERIFIED');
    verify();
    assert.equal(await closeTaskTabs(key,tab),1);
  });
  else console.log('SKIP blank tab',process.argv[2]==='--core'?'core mode':'production policy unavailable');
  if(!stopped)reportFixture();
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const stop=Promise.withResolvers(),cancel=()=>stop.reject(Error('Interrupted'));
  // A cold gateway and five real tool turns share this offline-only budget.
  const deadline=setTimeout(cancel,360000);
  process.on('SIGINT',cancel);process.on('SIGTERM',cancel);
  try{await Promise.race([run(),stop.promise])}
  catch{failures++;console.error('FAIL',stage);if(id)reportFixture()}
  finally{
    clearTimeout(deadline);
    try{cleanup()}catch{failures++;console.error('FAIL cleanup, verify disposable container',id||'not created')}
    process.exitCode=failures?1:0;
  }
}
