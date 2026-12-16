import {execFile,spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {randomBytes,createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as sleep} from 'node:timers/promises';
import {statfsSync,realpathSync,readFileSync,writeFileSync,mkdtempSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import {tmpdir} from 'node:os';
import {pool} from './pool.mjs';

const execute=promisify(execFile);
const image='lord-tenant:2026.12.6';
const name=k=>'lord-tenant-'+k;
const label='net.lordai.owner';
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
export function options(k,mode,config){
  if(!/^[a-f0-9]{64}$/.test(k)||!['agent','private'].includes(mode))throw Error('Invalid runtime');
  const agent=mode==='agent';
  const mount=(v,p)=>['--mount','type=volume,src='+volume(k,v)+',dst=/home/node/'+p];
  const flags=['run','-d','--pull=never','--name',name(k),'--label',label+'='+k,'--init',
    '--hostname','lord-workspace','--user','node','--cap-drop=ALL','--security-opt=no-new-privileges',
    '--pids-limit=384','--memory=2560m','--memory-swap=2560m','--cpus=2','--shm-size=384m',
    '--log-driver=none','--network',agent?'lord-agent-egress':'lord-private-egress',
    '--tmpfs','/tmp:rw,nosuid,nodev,size=256m',...mount('profile','profile'),...mount('downloads','Downloads')];
  if(!agent)return [...flags,'--entrypoint','/usr/local/bin/private.sh',image];
  if(!isAbsolute(config)||config.includes(','))throw Error('Invalid configuration path');
  return [...flags,...mount('state','.openclaw'),
    '--mount','type=bind,src='+config+',dst=/etc/lord.json,readonly',
    '-e','OPENCLAW_CONFIG_PATH=/etc/lord.json','-e','OPENCLAW_GATEWAY_TOKEN',
    '-e','OPENCLAW_DISABLE_BONJOUR=1','-p','127.0.0.1::18789',image,
    'node','dist/index.js','gateway','--bind','lan','--port','18789'];
}
export async function dockerPool(){
  const root=realpathSync(process.env.LORD_RUNTIME_DIR);
  const config=realpathSync(process.env.LORD_TENANT_CONFIG);
  if(process.env.LORD_RUNTIME_NETWORKS!=='provisioned')throw Error('Private egress networks missing');
  const db=new DatabaseSync(root+'/runtime.sqlite');
  db.exec('CREATE TABLE IF NOT EXISTS paused(owner TEXT PRIMARY KEY)');
  async function docker(args,extra={}){
    const env={PATH:process.env.PATH,HOME:process.env.HOME,DOCKER_HOST:process.env.DOCKER_HOST,...extra};
    const {stdout}=await execute('docker',args,{timeout:25000,env});
    return stdout.trim();
  }
  if(!(await docker(['info','--format','{{json .SecurityOptions}}'])).includes('rootless'))
    throw Error('Dedicated rootless Docker daemon required');
  const active=async()=> (await docker(['ps','-a','--filter','label='+label,'--format','{{.Names}}'])).split('\n').filter(Boolean);
  async function stop(k){
    if(!(await active()).includes(name(k)))return;
    await docker(['stop','-t','10',name(k)]);
    await docker(['rm',name(k)]);
  }
  for(const n of await active())if(/^lord-tenant-[0-9a-f]{64}$/.test(n))await stop(n.slice('lord-tenant-'.length));
  const driver={
    paused:k=>Boolean(db.prepare('SELECT 1 FROM paused WHERE owner=?').get(k)),
    pause(k,value){
      db.prepare(value?'INSERT OR IGNORE INTO paused VALUES(?)':'DELETE FROM paused WHERE owner=?').run(k);
    },
    stop,
    async erase(k){
      const volumes=(await docker(['volume','ls','--format','{{.Name}}'])).split('\n');
      const v=volume(k,'profile');
      if(volumes.includes(v))await docker(['volume','rm',v]);
    },
    async start(k,mode){
      const disk=statfsSync(root);
      if(disk.bavail*disk.bsize<8*1024**3)throw Error('Disk reserve');
      const token=randomBytes(32).toString('hex');
      const args=options(k,mode,config);
      args.splice(1,0,sandbox());
      await docker(args,mode==='agent'?{OPENCLAW_GATEWAY_TOKEN:token}:{});
      if(mode==='private'){
        for(let i=0;i<40;i++){
          try{
            await docker(['exec',name(k),'bash','-c','test -S /tmp/.X11-unix/X91 && echo > /dev/tcp/127.0.0.1/6080']);
            return {open:()=>spawn('docker',['exec','-i',name(k),'socat','STDIO','TCP:127.0.0.1:6080'],
              {stdio:['pipe','pipe','ignore'],env:{HOME:process.env.HOME,PATH:process.env.PATH,DOCKER_HOST:process.env.DOCKER_HOST}})};
          }catch{await sleep(250)}
        }
        throw Error('Private browser unavailable');
      }
      const bind=await docker(['port',name(k),'18789/tcp']);
      if(!/^127\.0\.0\.1:\d+$/.test(bind))throw Error('Unexpected bind');
      const base='http://'+bind;
      for(let i=0;i<60;i++){
        try{
          const ping=await fetch(base+'/healthz',{redirect:'error',signal:AbortSignal.timeout(800)});
          await ping.body?.cancel();
          if(ping.ok)return {base,token};
        }catch{}
        await sleep(500);
      }
      throw Error('Gateway unavailable');
    }
  };
  const runtime=pool(driver);
  setInterval(()=>runtime.sweep().catch(()=>console.error('Runtime cleanup pending')),10000).unref();
  return runtime;
}
