// Optional offline acceptance check. Run as agent-tenant with Node 24.
// Uses the already installed image and a synthetic workspace only. No broker,
// attached network, published ports, host credentials, mounts or owner labels.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {statSync,mkdtempSync,rmdirSync} from 'node:fs';
import {userInfo} from 'node:os';
import {setTimeout as wait} from 'node:timers/promises';
import {configFor} from './network.mjs';
import {withMemoryReservations} from '../guards.mjs';
import {keyOf} from '../pool.mjs';
import {waitForGateway} from '../gateway.mjs';
import {queryNative} from '../native.mjs';

// This function is evaluated only inside the disposable container. The model
// is a deterministic OpenAI-compatible fixture. No external provider is used.
function bootstrap(){
  const {createServer}=require('node:http'),{spawn}=require('node:child_process');
  const config=JSON.parse(process.env.FIXTURE_CONFIG);
  require('node:fs').writeFileSync(process.env.OPENCLAW_CONFIG_PATH,JSON.stringify(config),{mode:0o600});
  delete process.env.FIXTURE_CONFIG;
  setTimeout(()=>process.exit(2),160000);
  createServer(async(req,res)=>{
    if(req.url!=='/v1/chat/completions'||req.method!=='POST')return res.writeHead(404).end();
    let raw='';
    for await(const part of req){raw+=part;if(raw.length>1048576)return res.writeHead(413).end()}
    const body=JSON.parse(raw),messages=body.messages.filter(m=>m.role==='user');
    const prior=messages.some(m=>JSON.stringify(m.content).includes('FIXTURE_FIRST'));
    const second=JSON.stringify(messages.at(-1)?.content??'').includes('FIXTURE_SECOND');
    const content=second?(prior?'CONTEXT FOUND':'CONTEXT CLEAR'):'PILOT READY';
    const common={id:'chatcmpl-'+crypto.randomUUID(),created:Math.floor(Date.now()/1000),model:'lord-pilot'};
    const message={role:'assistant',content},usage={prompt_tokens:32,completion_tokens:4,total_tokens:36};
    if(!body.stream)return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({...common,
      object:'chat.completion',choices:[{index:0,message,finish_reason:'stop'}],usage}));
    const frame=(delta,finish_reason)=>'data: '+JSON.stringify({...common,object:'chat.completion.chunk',
      choices:[{index:0,delta,finish_reason}],...(finish_reason?{usage}:{})})+'\n\n';
    res.writeHead(200,{'Content-Type':'text/event-stream'}).end(frame(message,null)+frame({},'stop')+'data: [DONE]\n\n');
  }).listen(8080,'127.0.0.1',()=>{
    const gateway=spawn(process.execPath,['dist/index.js','gateway','--bind','loopback','--port','18789'],{stdio:'ignore'});
    gateway.on('error',()=>process.exit(3)).on('exit',()=>process.exit(4));
  });
}

const workspaceId=randomUUID(),key=keyOf(workspaceId),name='lord-tenant-'+key;
const label='net.lordai.native-check',nonce=randomUUID(),image='lord-tenant:2026.12.6';
const random=()=>randomBytes(32).toString('hex');
let id,home,stopped=false,stage='preflight',failures=0;
function docker(args,extra={}){
  return execFileSync('docker',args,{encoding:'utf8',timeout:10000,maxBuffer:65536,stdio:['ignore','pipe','pipe'],
    env:{HOME:home,PATH:process.env.PATH,DOCKER_HOST:process.env.DOCKER_HOST,...extra}}).trim();
}
function verify(){
  assert.ok(!stopped&&/^[0-9a-f]{64}$/.test(id));
  const format='{{.Id}} {{.Name}} {{index .Config.Labels "'+label+'"}} {{.HostConfig.NetworkMode}} {{.State.Running}}';
  assert.equal(docker(['inspect','--type','container','--format',format,id]),[id,'/'+name,nonce,'none','true'].join(' '));
}
function create(){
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
  const digest=docker(['image','inspect','--format','{{.Id}} {{if .Config.Volumes}}{{len .Config.Volumes}}{{else}}0{{end}}',image]);
  assert.match(digest,/^sha256:[a-f0-9]{64} 0$/);
  stage='container creation';
  id=docker(['create','--pull=never','--rm','--name',name,'--label',label+'='+nonce,
    '--init','--network=none','--add-host=lord-agent-proxy:127.0.0.1','--no-healthcheck','--log-driver=none',
    '--cap-drop=ALL','--security-opt=no-new-privileges','--user=node','--pids-limit=256',
    '--memory=2560m','--memory-swap=2560m','--cpus=2','--tmpfs','/tmp:rw,nosuid,nodev,size=256m,mode=1777',
    '-e','OPENCLAW_STATE_DIR=/home/node/.openclaw','-e','OPENCLAW_CONFIG_PATH=/opt/lord/runtime/openclaw.json',
    '-e','OPENCLAW_DISABLE_BONJOUR=1','-e','OPENCLAW_GATEWAY_TOKEN','-e','FIXTURE_CONFIG',
    '--entrypoint=node',digest.split(' ')[0],'-e','('+bootstrap.toString()+')()'],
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
    catch{failures++;console.error('FAIL',title)}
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
      return (await gateway.complete({model:'openclaw/'+specialist,user,stream:false,messages:[{role:'user',content}]})).trim();
    }
    assert.equal(await turn(role,'FIXTURE_FIRST'),'PILOT READY');
    assert.equal(await turn(role,'FIXTURE_SECOND'),'CONTEXT FOUND');
    assert.equal(await turn('coding','FIXTURE_SECOND'),'CONTEXT CLEAR');
  });
  await test('project inspection',async()=>{
    const session=await ask('session.status',{role,sessionGroup});
    assert.equal(session.found,true);
    const view={editable:session.editable,branches:session.branches?.length,turns:session.turns?.length};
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
}
const stop=Promise.withResolvers(),cancel=()=>stop.reject(Error('Interrupted'));
const deadline=setTimeout(cancel,150000);
process.on('SIGINT',cancel);process.on('SIGTERM',cancel);
try{await Promise.race([run(),stop.promise])}
catch{failures++;console.error('FAIL',stage)}
finally{
  clearTimeout(deadline);
  try{cleanup()}catch{failures++;console.error('FAIL cleanup, verify disposable container',id||'not created')}
  process.exitCode=failures?1:0;
}
