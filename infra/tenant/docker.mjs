import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {randomBytes,createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as sleep} from 'node:timers/promises';
import {statSync,realpathSync,readFileSync,writeFileSync,mkdtempSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {tmpdir} from 'node:os';
import {pool} from './pool.mjs';
import {pilotMounts,checkPeers} from './pilot/guard.mjs';
import {waitForGateway} from './gateway.mjs';
import {networkManager} from './live/network.mjs';
import {claimStore,checkDaemon,checkStorage,checkNetworks,checkVolume,checkLimits,
  runtimeMemoryMiB,withMemoryReservations,dockerMemoryReader,ownerLabel as label} from './guards.mjs';

const execute=promisify(execFile);
const image='lord-tenant:2026.12.17';
const name=k=>'lord-tenant-'+k;

const volume=(k,v)=>name(k)+'-'+v;
let cachedPolicy;
export function sandbox(){
  if(cachedPolicy)return cachedPolicy;
  const path=realpathSync(process.env.LORD_CHROMIUM_POLICY);
  const raw=readFileSync(path);
  if(createHash('sha256').update(raw).digest('hex')!=='cc3e61cabda6bbc1e53e54d27ba4d55a9d3be829b6dd1a596f4a7b31b1cc7849')throw Error('Unverified sandbox policy');
  // Chromium seals the zygote filesystem inside its own user namespace.
  // Keep all container capabilities dropped. chroot still requires an
  // in-namespace capability, and clone3 stays denied with libc fallback.
  const policy=JSON.parse(raw);
  policy.syscalls.push({names:['chroot'],action:'SCMP_ACT_ALLOW'},
    {names:['clone3'],action:'SCMP_ACT_ERRNO',errnoRet:38});
  const target=join(mkdtempSync(join(tmpdir(),'lord-policy-')),'sandbox.json');
  writeFileSync(target,JSON.stringify(policy),{mode:0o600});
  cachedPolicy='--security-opt=seccomp='+target;
  return cachedPolicy;
}
// Only compiled assets are shipped. Messaging channels live outside tenant
// containers. Keep core RPC, model, browser, speech and memory plugins.
export const launchEnv=['-e','OPENCLAW_SKIP_CHANNELS=1','-e','OPENCLAW_DISABLE_BUNDLED_SOURCE_OVERLAYS=1',
  '-e','OPENCLAW_DISABLE_BUNDLED_ENTRY_SOURCE_FALLBACK=1'];
// Offline benchmark only. Populate V8 bytecode from the pinned, synthetic
// gateway in a networkless container. Consumers can't update the source.
export function fixtureBytecode(seed,build){
  if(!/^lord-compile-[0-9a-f-]{36}$/.test(seed))throw Error('Bad fixture volume');
  const location=build?'/opt/lord/runtime/browser':'/opt/lord/prebuilt';
  const boot=`import * as m from 'node:module';
    if(process.argv.includes('gateway')){
      const r=m.enableCompileCache('${location}/modules');
      console.log('BYTECODE-STATUS',r.status);
      ${build?'setInterval(()=>m.flushCompileCache(),1200).unref();':''}
    }`;
  return ['--mount','type=volume,src='+seed+',dst='+location+(build?'':',readonly'),
    '-e','NODE_OPTIONS=--import=data:text/javascript;base64,'+Buffer.from(boot).toString('base64')];
}
export function options(k,mode,config,pilotDir,link,scratch=false){
  if(!/^[a-f0-9]{64}$/.test(k)||!['agent','private'].includes(mode))throw Error('Invalid runtime');
  const agent=mode==='agent';
  const memory=runtimeMemoryMiB(link?mode:'agent')+'m';
  // The image already owns the directories. The disposable container
  // layer dies with the job, without attaching any user volume.
  if(scratch&&(!agent||!link||pilotDir))throw Error('Invalid scratch runtime');
  const mount=(v,p)=>scratch?[]:['--mount','type=volume,src='+volume(k,v)+',dst='+p];
  const flags=['run','-d','--pull=never','--name',name(k),'--label',label+'='+k,'--init',
    '--hostname','lord-workspace','--user','node','--cap-drop=ALL','--security-opt=no-new-privileges',
    '--pids-limit=384','--memory='+memory,'--memory-swap='+memory,'--cpus=2','--shm-size=384m',
    '--log-driver=none','--network',link?.network||(agent?'lord-agent-egress':'lord-private-egress'),...(link?.flags||[]),
    '--tmpfs','/tmp:rw,nosuid,nodev,size=256m',...(pilotDir?pilotMounts(pilotDir):[]),...mount('profile','/opt/lord/runtime/browser'),...mount('downloads','/home/node/Downloads')];
  if(!agent)return [...flags,'--entrypoint','/usr/local/bin/private.sh',image];
  if(!isAbsolute(config)||config.includes(','))throw Error('Invalid configuration path');
  return [...flags,...mount('state','/home/node/.openclaw'),
    '--mount','type=bind,src='+config+',dst=/opt/lord/lord.json,readonly',
    '-e','OPENCLAW_STATE_DIR=/home/node/.openclaw',
    '-e','OPENCLAW_CONFIG_PATH=/opt/lord/runtime/openclaw.json','-e','OPENCLAW_GATEWAY_TOKEN',
    // The pinned foreground gateway owns its worker cache. A forced Node
    // cache here triggers an additional entry-process exec at every cold boot.
    ...(link?[...launchEnv,'-e','OPENCLAW_SKIP_CANVAS_HOST=1','-e','OPENCLAW_SKIP_GMAIL_WATCHER=1',
      '-e','OPENCLAW_DISABLE_GATEWAY_LOCAL_TERMINALS=1']:[]),
    '-e','OPENCLAW_TELEMETRY=0','-e','OPENCLAW_DISABLE_BONJOUR=1','-e','DISPLAY=:91','--entrypoint',
    ...(link?.search?['/bin/sh',image,'-ec',
      'umask 077; cp -R /opt/lord/search /opt/lord/runtime/search; exec /usr/local/bin/agent.sh']:
      link?.talk?['/bin/sh',image,'-ec',
      'umask 077; cp -R /opt/lord/talk /opt/lord/runtime/talk; exec /usr/local/bin/agent.sh']:['/usr/local/bin/agent.sh',image])];
}
export function desktop(k){
  if(!/^[a-f0-9]{64}$/.test(k))throw Error('Invalid workspace');
  return spawn('docker',['exec','-i',name(k),'socat','STDIO','TCP:127.0.0.1:6080'],
              {stdio:['pipe','pipe','ignore'],env:{HOME:process.env.HOME,PATH:process.env.PATH,DOCKER_HOST:process.env.DOCKER_HOST}});
}
// Read only the agent's Xvfb :91 root. A private desktop is never a capture target.
// Python and zlib are present with websockify. Only fixed-size pixels leave the container.
const xframe=String.raw`
import socket,struct,sys,zlib
s=socket.socket(socket.AF_UNIX)
s.settimeout(1.5)
s.connect('/tmp/.X11-unix/X91')
def read(n):
    buf=bytearray(n)
    view=memoryview(buf)
    while view:
        got=s.recv_into(view)
        if not got: raise EOFError()
        view=view[got:]
    return buf
s.sendall(struct.pack('<BBHHHHH',108,0,11,0,0,0,0))
head=read(8)
if head[0]!=1: raise ValueError()
setup=read(4*struct.unpack_from('<H',head,6)[0])
vendor=struct.unpack_from('<H',setup,16)[0]
root=struct.unpack_from('<I',setup,32+((vendor+3)//4)*4+8*setup[21])[0]
s.sendall(struct.pack('<BBHIhhHHI',73,2,5,root,0,0,1280,800,0xffffffff))
reply=read(32)
if reply[0]!=1 or reply[1]!=24 or struct.unpack_from('<I',reply,4)[0]!=1280*800: raise ValueError()
pixels=read(4*1280*800)
s.close()
def chunk(kind,data):
    return struct.pack('>I',len(data))+kind+data+struct.pack('>I',zlib.crc32(kind+data))
rows=bytearray()
for y in range(0,800,2):
    bgr=pixels[y*5120:(y+1)*5120]
    rgb=bytearray(640*3)
    rgb[0::3]=bgr[2::8]
    rgb[1::3]=bgr[1::8]
    rgb[2::3]=bgr[0::8]
    rows.append(0)
    rows.extend(rgb)
sys.stdout.buffer.write(b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',640,400,8,2,0,0,0))+chunk(b'IDAT',zlib.compress(rows,3))+chunk(b'IEND',b''))
`;
export async function agentFrame(k){
  if(!/^[a-f0-9]{64}$/.test(k))throw Error('Invalid workspace');
  const {stdout}=await execute('docker',['exec',name(k),'python3','-I','-c',xframe],{timeout:3500,maxBuffer:800000,encoding:'buffer',
    env:{HOME:process.env.HOME,PATH:process.env.PATH,DOCKER_HOST:process.env.DOCKER_HOST}});
  if(stdout.toString('hex',0,8)!=='89504e470d0a1a0a')throw Error('Frame unavailable');
  return stdout.toString('base64');
}
// Only during initial health polling, before a job is handed to OpenClaw.
// Restart a confirmed exited process at most once, by immutable container id.
// Keep the same reservation, network, volumes, token and startup deadline.
export function startupCheck(k,container,docker,verify){
  if(!/^[0-9a-f]{64}$/.test(container)||!/^[0-9a-f]{64}$/.test(k))throw Error('Unknown startup');
  let attempted=false;
  return async remaining=>{
    const state=await docker(['inspect','--type','container','--format',
      '{{.State.Status}} {{.State.ExitCode}} {{.State.OOMKilled}} {{index .Config.Labels "net.lordai.owner"}}',container]);
    const [status,code,oom,owner,...extra]=state.split(' ');
    if(extra.length||owner!==k||!/^\d{1,3}$/.test(code)||!['true','false'].includes(oom))throw Error('Unknown runtime state');
    if(status==='running')return false;
    if(status!=='exited')throw Error('Gateway unavailable');
    console.warn('Gateway exited during startup, code '+code+', OOM '+oom);
    if(attempted||remaining<12000)throw Error('Gateway unavailable');
    attempted=true;
    if(await docker(['start',container])!==container)throw Error('Startup not confirmed');
    await verify();
    return true;
  };
}
// The tenant lock stays held until every volume operation has settled.
// Never start a network or container if any mount fails verification.
// Join both arms even on failure. The tenant lock must outlive all
// resource creation so a failing launch can safely clean up its peer.
export async function prepareTogether(...operations){
  const results=await Promise.allSettled(operations.map(fn=>Promise.resolve().then(fn)));
  const failed=results.find(x=>x.status==='rejected');
  if(failed)throw failed.reason;
  return results.map(r=>r.value);
}
export async function prepareVolumes(prepare){
  const results=await Promise.allSettled(['state','profile','downloads'].map(async kind=>prepare(kind)));
  const failure=results.find(result=>result.status==='rejected');
  if(failure)throw failure.reason;
}
const boots=[];
export function recentBoots(){return boots.slice()}
export function coldTiming(prior={},now=()=>performance.now()){
  const times={};
  const started=now();
  return {
    async phase(name,run){
      const at=now();
      try{return await run()}finally{times[name]=Math.round(now()-at);}
    },
    report(ready){
      // Scope change is a subset of retirement. Do not add it twice.
      const launch_ms=Math.round(now()-started);
      const sample={ready,launch_ms,...times};
      for(const key of ['retire_ms','admission_ms','scope_change_ms']){
        if(Number.isSafeInteger(prior[key])&&prior[key]>=0)sample[key]=prior[key];
      }
      sample.total_ms=launch_ms+(sample.retire_ms??0)+(sample.admission_ms??0);
      boots.push(sample);
      if(boots.length>64)boots.shift();
      console.info('lord-runtime-cold '+JSON.stringify(sample));
    }
  };
}
// OVH can still be booting at 60s. The full cold launch, including volume
// checks, must leave headroom under the 90s preparation timeout. No request
// goes to a live-but-unready gateway and a recovery cannot reset the budget.
export function coldDeadline(live,started,now){
  return live?started+84000:now+60000;
}
export function startProbeArgs(versions){
  const parts=versions.split(' ');
  return parts.length===2&&parts.every(v=>/^1\.\d+$/.test(v)&&Number(v.slice(2))>=44)
    ?['--health-start-period=84s','--health-start-interval=30s']:[];
}
export async function dockerPool(){
  const root=realpathSync(process.env.LORD_RUNTIME_DIR);
  const live=process.env.LORD_TENANT_LIVE==='1';
  const config=live?null:realpathSync(process.env.LORD_TENANT_CONFIG);
  const pilotDir=process.env.LORD_PILOT_DIR&&realpathSync(process.env.LORD_PILOT_DIR);
  if(process.env.LORD_RUNTIME_NETWORKS!==(live?'per-owner':'provisioned')||(live&&pilotDir))throw Error('Private egress networks missing');
  if(!process.env.DOCKER_HOST?.startsWith('unix:///')||!statSync(process.env.DOCKER_HOST.slice(7)).isSocket())
    throw Error('A local rootless socket is required');
  const stat=statSync(root);
  if(!stat.isDirectory()||stat.mode&0o077||stat.uid!==process.getuid())throw Error('Private runtime directory required');
  async function docker(args,extra={}){
    const env={PATH:process.env.PATH,HOME:process.env.HOME,DOCKER_HOST:process.env.DOCKER_HOST,...extra};
    const {stdout}=await execute('docker',args,{timeout:25000,env});
    return stdout.trim();
  }
  const info=JSON.parse(await docker(['info','--format','{{json .}}']));
  checkDaemon(info);
  // Keep the image health check. Avoid repeatedly spawning its extra Node
  // process during startup while the broker is checking /readyz directly.
  const probeArgs=live?startProbeArgs(await docker(['version','--format','{{.Client.APIVersion}} {{.Server.APIVersion}}']).catch(()=>'')):[];
  checkStorage(process.env.LORD_RUNTIME_DIR,info.DockerRootDir,pilotDir||live);
  const lease=claimStore(root);
  const links=live?networkManager(docker,root,image):null;
  const db=new DatabaseSync(root+'/runtime.sqlite');
  db.exec('CREATE TABLE IF NOT EXISTS paused(owner TEXT PRIMARY KEY)');
  async function preflight(){
    if(!lease.isTransaction)throw Error('Runtime ownership lost');
    checkStorage(root,info.DockerRootDir,pilotDir||live);
    if(live)return;
    const networks=JSON.parse(await docker(['network','inspect','lord-agent-egress','lord-private-egress']));
    checkNetworks(networks);
    if(pilotDir)checkPeers(pilotDir,config,networks,JSON.parse(await docker(['inspect','--type','container','lord-agent-proxy','lord-private-proxy'])));
  }
  async function storage(k,kind,create){
    const v=volume(k,kind);
    if(create)await docker(['volume','create','--label',label+'='+k,'--label','net.lordai.kind='+kind,v]);
    const [record]=JSON.parse(await docker(['volume','inspect',v]));
    checkVolume(record,k,kind);
    return v;
  }
  const active=async()=> (await docker(['ps','-a','--filter','label='+label,'--format','{{.Names}}'])).split('\n').filter(Boolean);
  async function stopContainer(k){
    if(!(await active()).includes(name(k)))return;
    const owner=await docker(['inspect','--type','container','--format','{{index .Config.Labels "net.lordai.owner"}}',name(k)]);
    if(owner!==k)throw Error('Unexpected container owner');
    // SIGTERM may end the desktop session before pending cookie writes flush.
    // Viewer streams have already been revoked. Never skip container stop.
    try{await docker(['exec',name(k),'/usr/local/bin/close-browser.sh'])}catch{}
    await docker(['stop','-t','10',name(k)]);
    await docker(['rm',name(k)]);
  }
  async function stop(k){
    await stopContainer(k);
    if(links)await links.stop(k);
  }
  for(const n of await active())if(/^lord-tenant-[0-9a-f]{64}$/.test(n))await stop(n.slice('lord-tenant-'.length));
  if(links)await links.cleanup();
  await preflight();
  async function verifyRuntime(k,mode){
    await prepareTogether(()=>links?.verify(k),async()=>{
      checkLimits(await docker(['exec',name(k),'cat',...['memory.max','memory.swap.max','pids.max','cpu.max'].map(p=>'/sys/fs/cgroup/'+p)]),live?mode:'agent');
    });
  }
  const driver={
    observe:live?agentFrame:null,
    async memoryReader(k,mode){
      // Request only identity and PID. The full inspect object contains
      // credentials and must never enter the capacity reporting path.
      const format='{{.Id}} {{.State.Pid}} {{.State.Running}} {{.Name}} '+
        '{{or (index .Config.Labels "net.lordai.owner") (index .Config.Labels "net.lordai.link")}}';
      const records=await docker(['inspect','--type','container','--format',format,name(k),'lord-netpeer-'+k]);
      return dockerMemoryReader(k,mode,records);
    },
    paused:k=>Boolean(db.prepare('SELECT 1 FROM paused WHERE owner=?').get(k)),
    pause(k,value){
      db.prepare(value?'INSERT OR IGNORE INTO paused VALUES(?)':'DELETE FROM paused WHERE owner=?').run(k);
    },
    stop,
    async erase(k){
      const volumes=(await docker(['volume','ls','--format','{{.Name}}'])).split('\n');
      const v=volume(k,'profile');
      if(volumes.includes(v)){
        await storage(k,'profile',false);
        if(await docker(['volume','rm',v])!==v)throw Error('Profile removal unconfirmed');
      }
    },
    async start(k,mode,hosts,signal,prior){
      if(mode==='private'){
        await preflight();
        for(const kind of ['profile','downloads'])await storage(k,kind,true);
        const link=await links?.prepare(k,mode,hosts);
        const args=options(k,mode,link?.config||config,pilotDir,link);
        args.splice(1,0,sandbox());
        await docker(args);
        await verifyRuntime(k,mode);
        for(let i=0;i<40;i++){
          try{
            await docker(['exec',name(k),'bash','-c','test -S /tmp/.X11-unix/X91 && exec 3<>/dev/tcp/127.0.0.1/5900 && read -t 2 -r banner <&3 && [[ $banner == RFB* ]] && exec 4<>/dev/tcp/127.0.0.1/6080']);
            return {open:()=>desktop(k)};
          }catch{await sleep(250)}
        }
        throw Error('Private browser unavailable');
      }
      const scratch=live&&hosts?.scratch===true;
      const started=performance.now(),timing=coldTiming(prior);
      let ready=false;
      try{
        await timing.phase('preflight_ms',preflight);
        signal?.throwIfAborted();
        const [,link]=await prepareTogether(
          ()=>timing.phase('volumes_ms',async()=>{
            if(scratch)return;
            if(live)await prepareVolumes(kind=>storage(k,kind,true));
            else for(const kind of ['state','profile','downloads'])await storage(k,kind,true);
          }),
          ()=>timing.phase('network_ms',()=>links?.prepare(k,mode,hosts)));
        const args=options(k,mode,link?.config||config,pilotDir,link,scratch);
        args.splice(1,0,sandbox(),...probeArgs);
        signal?.throwIfAborted();
        const container=await timing.phase('container_ms',()=>docker(args,{OPENCLAW_GATEWAY_TOKEN:randomBytes(32).toString('hex')}));
        const verify=()=>verifyRuntime(k,mode);
        const recover=startupCheck(k,container,docker,verify);
        const deadline=coldDeadline(live,started,performance.now());
        await timing.phase('verify_ms',async()=>{
          try{await verify()}catch(e){if(!await recover(deadline-performance.now()))throw e;}
        });
        const target=await timing.phase('gateway_ms',()=>waitForGateway(k,recover,deadline,signal));
        if(link?.dialog)target.dialog=link.dialog;
        ready=true;
        return target;
      }finally{if(live)timing.report(ready);}
    }
  };
  const runtime=live?pool(withMemoryReservations(driver),{max:null,usedPlainIdle:600000}):pool(driver);
  setInterval(()=>runtime.sweep().catch(()=>console.error('Runtime cleanup pending')),10000).unref();
  return runtime;
}

// A code cell never executes in an OpenClaw tenant. Use only the preloaded
// immutable runtime image and its system Python. No agent volumes, profiles,
// tokens, model proxy, network peers or Docker socket are mounted or inherited.
// timeout is PID 1. Even loss of the broker cannot leave a sleeping job behind.
const cellPrelude=String.raw`
import os, sys, resource
def read_limit(name):
    with open('/sys/fs/cgroup/' + name) as f:
        return f.read().strip()
try:
    quota,period = map(int,read_limit('cpu.max').split())
    ok = (os.geteuid() == 1000 and os.getpid() > 1 and
          0 < int(read_limit('memory.max')) <= 96*1024**2 and
          int(read_limit('memory.swap.max')) == 0 and
          int(read_limit('pids.max')) == 2 and 0 < quota <= period//2 and
          resource.getrlimit(resource.RLIMIT_CPU) == (2,2) and
          os.statvfs('/').f_flag & os.ST_RDONLY and
          os.listdir('/sys/class/net') == ['lo'])
except Exception:
    ok=False
if not ok:
    sys.exit(125)
import json
packet = sys.stdin.buffer.read(65537)
if len(packet) > 65536:
    sys.exit(125)
cell = json.loads(packet)
source, data = cell['code'], cell.get('input', '')
if not source or len(source.encode('utf8')) > 24000 or len(data.encode('utf8')) > 24000:
    sys.exit(125)
# Acknowledge the resource checks before decoding any user output.
sys.stdout.write('CELL/1\n')
sys.stdout.flush()
# The selected data is a variable, never interpolated into program text.
exec(compile(source,'<cell>','exec'),{'__name__':'__main__','input_text':data})
`;
export function cellArgs(id){
  if(!/^lord-cell-[a-f0-9]{32}$/.test(id))throw Error('Invalid cell');
  return ['run','--rm','-i','--pull=never','--name',id,'--user=1000:1000','--network=none',
    '--hostname=cell','--workdir=/tmp','--read-only','--cap-drop=ALL','--security-opt=no-new-privileges',
    '--tmpfs=/tmp:rw,nosuid,nodev,noexec,size=8m,mode=1777','--ipc=none','--pids-limit=2',
    '--memory=96m','--memory-swap=96m','--cpus=0.5','--ulimit=cpu=2:2','--ulimit=nofile=48:48',
    '--ulimit=fsize=1048576:1048576','--ulimit=core=0:0','--log-driver=none',
    '--entrypoint=/usr/bin/timeout',image,'-s','KILL','5','/usr/bin/env','-i','/usr/bin/python3',
    '-I','-B','-S','-u','-X','utf8','-c',cellPrelude];
}
export function validCell(code,input){
  return typeof code==='string'&&code.isWellFormed()&&code.trim().length>0&&
    !code.includes('\0')&&code.length<=12000&&Buffer.byteLength(code)<=24000&&
    (input===undefined||typeof input==='string'&&input.isWellFormed()&&!input.includes('\0')&&Buffer.byteLength(input)<=24000)&&
    Buffer.byteLength(JSON.stringify({code,input}))<=65536;
}
export async function runCell(code,input){
  if(!validCell(code,input))throw Error('Invalid cell');
  const id='lord-cell-'+randomBytes(16).toString('hex');
  const env={PATH:process.env.PATH,HOME:process.env.HOME,DOCKER_HOST:process.env.DOCKER_HOST};
  const child=spawn('docker',cellArgs(id),{env,stdio:['pipe','pipe','pipe']});
  const chunks={stdout:[],stderr:[]};
  let bytes=0,stopped='';
  function stop(reason){
    if(stopped)return;
    stopped=reason;
    child.kill('SIGKILL');
  }
  const timer=setTimeout(()=>stop('timeout'),11000);
  for(const key of Object.keys(chunks))child[key].on('data',buf=>{
    if(stopped)return;
    bytes+=buf.length;
    if(bytes>32768)return stop('output_limit');
    chunks[key].push(buf);
  });
  child.stdin.on('error',()=>{}); // An early exit is handled by the close listener.
  const closed=new Promise((resolve,reject)=>{
    child.once('error',reject);
    child.once('close',resolve);
  });
  try{
    child.stdin.end(JSON.stringify({code,input}));
    const status=await closed;
    if(stopped)return {state:stopped,output:''};
    const stdout=Buffer.concat(chunks.stdout).toString('utf8');
    if(!stdout.startsWith('CELL/1\n'))throw Error('Sandbox unavailable');
    if([124,137,152].includes(status))return {state:'limit',output:''};
    const stderr=Buffer.concat(chunks.stderr).toString('utf8').replace(/^  File "<string>", line \d+, in <module>\n/m,'');
    const text=stdout.slice(7)+(stderr&&stdout.length>7?'\n':'')+stderr;
    if(text.length>16000)return {state:'output_limit',output:''};
    return {state:status===0?'done':'error',output:text};
  }finally{
    clearTimeout(timer);
    // Only a locally generated, unguessable disposable container name.
    if(stopped)await execute('docker',['rm','-f',id],{timeout:3000,env}).catch(()=>{});
  }
}

// Reopen the exported index in a disposable browser. No tenant mounts, network,
// agent credentials, model-supplied URL, or reused browser profile.
// Docker can keep its attached stdin open after the last byte. Bound
// the read by the sender's byte count and include it in the watchdog.
export async function readSite(stream,size){
  if(!Number.isSafeInteger(size)||size<1||size>65536)throw Error('Invalid preview length');
  const bytes=Buffer.alloc(size);
  let offset=0;
  for await(const chunk of stream){
    if(offset+chunk.length>size)throw Error('Oversize preview');
    offset+=chunk.copy(bytes,offset);
    if(offset===size)return bytes.toString('utf8');
  }
  throw Error('Incomplete preview');
}
export async function inspectSite(size,read){
  const {createServer}=await import('node:http');
  const {spawn}=await import('node:child_process');
  let chrome,done=false,served=false,stage='input';
  const finish=value=>{
    if(done)return;
    done=true;
    chrome?.kill('SIGKILL');
    process.stdout.write(value,()=>process.exit(0));
  };
  const fail=()=>finish('launch-'+stage);
  setTimeout(fail,24000);
  let html;
  try{html=await read(process.stdin,size)}catch{return fail()}
  stage='loopback';
  const server=createServer((req,res)=>{
    if(req.method!=='GET'||req.url!=='/')return res.writeHead(404).end();
    served=true;
    res.writeHead(200,{'content-type':'text/html; charset=utf-8',
      'content-security-policy':"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"});
    res.end(html);
  });
  server.on('error',fail);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const url='http://127.0.0.1:'+server.address().port+'/';
  // A renderer can finish before Chromium's background processes release
  // inherited output pipes. Inspect the live DOM over a private pipe instead.
  stage='browser';
  chrome=spawn('/usr/bin/chromium',['--headless','--disable-gpu','--no-first-run','--disable-background-networking',
    '--disable-extensions','--disable-dev-shm-usage','--disable-component-update','--no-default-browser-check',
    '--disable-sync','--disable-default-apps','--user-data-dir=/tmp/profile','--remote-debugging-pipe','about:blank'],
    {stdio:['ignore','ignore','ignore','pipe','pipe']});
  chrome.once('error',fail).once('exit',fail);
  let pending,sessionId,id=0,raw=Buffer.alloc(0);
  const loaded=new Set();
  const send=(method,params={})=>new Promise(resolve=>{
    pending=resolve;
    chrome.stdio[3].write(JSON.stringify({id:++id,sessionId,method,params})+'\0');
  });
  chrome.stdio[3].on('error',fail);
  chrome.stdio[4].on('error',fail).on('end',fail).on('data',chunk=>{
    try{
      raw=Buffer.concat([raw,chunk]);
      if(raw.length>2097152)return fail();
      for(let pos;(pos=raw.indexOf(0))>=0;){
        const packet=JSON.parse(raw.subarray(0,pos));raw=raw.subarray(pos+1);
        if(packet.id===id){
          if(packet.error)return fail();
          pending(packet.result);
        }
        if(packet.sessionId===sessionId&&packet.method==='Page.lifecycleEvent'&&packet.params.name==='load')
          loaded.add(packet.params.loaderId);
      }
    }catch{fail()}
  });
  try{
    const {targetId}=await send('Target.createTarget',{url:'about:blank'});
    ({sessionId}=await send('Target.attachToTarget',{targetId,flatten:true}));
    await send('Page.enable');
    await send('Page.setLifecycleEventsEnabled',{enabled:true});
    await send('Emulation.setScriptExecutionDisabled',{value:true});
    stage='navigate';
    const nav=await send('Page.navigate',{url});
    if(nav.errorText||!nav.loaderId)return fail();
    while(!loaded.has(nav.loaderId))await new Promise(resolve=>setTimeout(resolve,40));
    const {frameTree:{frame}}=await send('Page.getFrameTree');
    if(!served||frame.unreachableUrl||frame.url!==url||frame.loaderId!==nav.loaderId)return fail();
    stage='document';
    const {root:{nodeId}}=await send('DOM.getDocument',{depth:0});
    const count=async selector=>(await send('DOM.querySelectorAll',{nodeId,selector})).nodeIds.length;
    const ok=await count('main')&&await count('h1')&&await count('a[href="#details"]')&&await count('#details')&&
      await count('article')>0&&await count('article')===html.split('<article>').length-1;
    finish(ok?'ok':'dom');
  }catch{fail()}
}
export async function reopenSite(html){
  if(typeof html!=='string'||!html||Buffer.byteLength(html)>65536)throw Error('Invalid preview size');
  const id='lord-site-'+randomBytes(16).toString('hex');
  const env={PATH:process.env.PATH,HOME:process.env.HOME,DOCKER_HOST:process.env.DOCKER_HOST};
  const args=['run',sandbox(),'--rm','--init','-i','--pull=never','--name',id,'--user=1000:1000','--network=none','--workdir=/tmp',
    '--read-only','--cap-drop=ALL','--security-opt=no-new-privileges','--pids-limit=128','--cpus=1',
    '--memory=640m','--memory-swap=640m','--tmpfs=/tmp:rw,nosuid,nodev,size=128m','--log-driver=none',
    '--entrypoint=/usr/bin/timeout',image,'-s','KILL','30','/usr/bin/env','-i','HOME=/tmp','PATH=/usr/local/bin:/usr/bin:/bin',
    'node','--input-type=commonjs','-e','('+inspectSite+')('+Buffer.byteLength(html)+','+readSite+')'];
  const call=execute('docker',args,{env,timeout:52000,killSignal:'SIGKILL',maxBuffer:8192});
  call.child.stdin.on('error',()=>{});
  call.child.stdin.end(html);
  let result;
  try{result=await call}
  catch(error){
    await execute('docker',['rm','-f',id],{env,timeout:3000,killSignal:'SIGKILL'}).catch(()=>{});
    // Never propagate command arguments, browser output or HTML into logs.
    const reason=error.killed?'deadline':Number.isInteger(error.code)?'exit '+error.code:'transport';
    throw Error('Site container unavailable: '+reason);
  }
  if(!['ok','dom'].includes(result.stdout)){
    const stage=/^launch-(input|loopback|browser|navigate|document)$/.exec(result.stdout)?.[1]??'unknown';
    throw Error('Failed to verify preview at '+stage);
  }
  return {opened:result.stdout==='ok'};
}
