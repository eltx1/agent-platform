// Runs only with the sealed GitHub-hosted pilot fixture. No account mounts,
// upstream calls, application secrets, or raw gateway logs.
import {execFileSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,chmodSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID,randomBytes} from 'node:crypto';
import {configFor} from '../infra/tenant/live/network.mjs';
import {installTalk,readyForDispatch} from '../infra/tenant/gateway.mjs';
import {sandbox,launchEnv} from '../infra/tenant/docker.mjs';
if(process.env.LORD_PILOT_CI!=='1'||process.env.RUNNER_ENVIRONMENT!=='github-hosted')throw Error('Not a fixture');
const dir=mkdtempSync(join(tmpdir(),'lord-cold-'));
const key=()=>randomBytes(32).toString('hex');
const docker=(...args)=>execFileSync('docker',args,{encoding:'utf8',timeout:91000,maxBuffer:4e6,stdio:['ignore','pipe','pipe'],
  env:{PATH:process.env.PATH,HOME:process.env.HOME,OPENCLAW_GATEWAY_TOKEN:key()}}).trim();
try{
  const cfg=configFor(key(),[],null,false,false,true);
  installTalk(dir+'/talk',cfg);
  cfg.plugins.allow.push('browser','memory-core');
  cfg.talk.agentId='platform';
  writeFileSync(dir+'/lord.json',JSON.stringify(cfg));
  chmodSync(dir,0o755);
  for(const variant of ['baseline','candidate']){
    const name='lord-boot-'+randomUUID(),start=Date.now();
    try{
      docker('run','-d','--pull=never','--init','--name',name,'--network=none','--user=node',
        '--security-opt=no-new-privileges','--cap-drop=ALL',sandbox(),'--cpus=2','--memory=2560m','--memory-swap=2560m',
        '--tmpfs','/tmp:rw,nosuid,nodev,size=256m','--mount','type=bind,src='+dir+',dst=/opt/lord/test,readonly',
        '--mount','type=bind,src='+dir+'/lord.json,dst=/opt/lord/lord.json,readonly','-e','OPENCLAW_GATEWAY_TOKEN','-e','OPENCLAW_STATE_DIR=/home/node/.openclaw','-e','OPENCLAW_CONFIG_PATH=/opt/lord/runtime/openclaw.json',
        '-e','OPENCLAW_DISABLE_BONJOUR=1','-e','OPENCLAW_TELEMETRY=0','-e','OPENCLAW_GATEWAY_STARTUP_TRACE=1',
        '-e','OPENCLAW_SKIP_CANVAS_HOST=1','-e','OPENCLAW_SKIP_GMAIL_WATCHER=1','-e','OPENCLAW_DISABLE_GATEWAY_LOCAL_TERMINALS=1',
        ...(variant==='candidate'?launchEnv:[]),'--entrypoint','/bin/sh','lord-tenant:2026.12.17','-ec',
        'umask 077; cp -R /opt/lord/test/talk /opt/lord/runtime/talk; exec /usr/local/bin/agent.sh');
      docker('exec',name,'node','-e',`
        const until=Date.now()+80000;
        (async()=>{while(Date.now()<until){
          try{const r=await fetch('http://127.0.0.1:18789/readyz',{signal:AbortSignal.timeout(1200)});
            if((${readyForDispatch})(r.status,await r.json()))process.exit(0);
          }catch{}
          await new Promise(r=>setTimeout(r,150));
        }process.exit(1)})();`);
      console.log('COLD-READY',variant,Date.now()-start,'ms');
      const trace=docker('logs',name);
      for(const [,phase,duration] of trace.matchAll(/startup trace:\s+([a-zA-Z0-9._-]+) ([0-9.]+)ms/g)){
        if(Number(duration)>100)console.log('COLD-PHASE',variant,phase,duration);
      }
    }finally{docker('rm','-f',name)}
  }
}finally{rmSync(dir,{recursive:true,force:true})}

// Admit the second runtime after the first has passed readiness, like the
// real scheduler. Both must still be healthy under the combined load.
const pair=mkdtempSync(join(tmpdir(),'lord-pair-'));
const names=[];
try{
  chmodSync(pair,0o755);
  for(const role of ['primary','scratch']){
    const name='lord-pair-'+randomUUID(),start=Date.now();
    const path=join(pair,role+'.json');
    const cfg=configFor(key(),[],null,false,role==='scratch');
    writeFileSync(path,JSON.stringify(cfg));
    names.push(name);
    docker('run','-d','--pull=never','--init','--name',name,'--network=none','--user=node',
      '--security-opt=no-new-privileges','--cap-drop=ALL',sandbox(),'--cpus=2','--memory=2560m','--memory-swap=2560m',
      '--tmpfs','/tmp:rw,nosuid,nodev,size=256m','--mount','type=bind,src='+path+',dst=/opt/lord/lord.json,readonly',
      '-e','OPENCLAW_GATEWAY_TOKEN','-e','OPENCLAW_STATE_DIR=/home/node/.openclaw','-e','OPENCLAW_CONFIG_PATH=/opt/lord/runtime/openclaw.json',
      '-e','OPENCLAW_DISABLE_BONJOUR=1','-e','OPENCLAW_TELEMETRY=0',
      '-e','OPENCLAW_SKIP_CANVAS_HOST=1','-e','OPENCLAW_SKIP_GMAIL_WATCHER=1','-e','OPENCLAW_DISABLE_GATEWAY_LOCAL_TERMINALS=1',
      ...launchEnv,'--entrypoint','/usr/local/bin/agent.sh','lord-tenant:2026.12.17');
    docker('exec',name,'node','-e',`
      const fs=require('node:fs'),until=Date.now()+80000;
      fs.writeFileSync('/home/node/.openclaw/lane-proof',process.argv[1],{flag:'wx'});
      (async()=>{while(Date.now()<until){
        try{const r=await fetch('http://127.0.0.1:18789/readyz',{signal:AbortSignal.timeout(1200)});
          if((${readyForDispatch})(r.status,await r.json()))process.exit(0);
        }catch{}
        await new Promise(r=>setTimeout(r,200));
      }process.exit(1)})();`,role);
    console.log('PAIR-READY',role,Date.now()-start,'ms');
  }
  for(const [index,name] of names.entries()){
    const role=index?'scratch':'primary';
    const memory=docker('exec',name,'node','-e',`
      const read=p=>require('node:fs').readFileSync(p,'utf8');
      if(read('/home/node/.openclaw/lane-proof')!==process.argv[1])process.exit(1);
      fetch('http://127.0.0.1:18789/readyz').then(async r=>{
        if(!(${readyForDispatch})(r.status,await r.json()))process.exit(1);
        console.log(Math.ceil(Number(read('/sys/fs/cgroup/memory.current'))/1048576))
      })`,role);
    console.log('PAIR-RESIDENT',role,memory,'MiB');
  }
}finally{
  for(const name of names)try{docker('rm','-f',name)}catch{}
  rmSync(pair,{recursive:true,force:true});
}
