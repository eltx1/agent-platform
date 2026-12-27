// Runs only with the sealed GitHub-hosted pilot fixture. No account mounts,
// upstream calls, application secrets, or raw gateway logs.
import {execFileSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,chmodSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID,randomBytes} from 'node:crypto';
import {configFor} from '../infra/tenant/live/network.mjs';
import {installTalk,readyForDispatch} from '../infra/tenant/gateway.mjs';
import assert from 'node:assert/strict';
import {sandbox,launchEnv,reopenSite} from '../infra/tenant/docker.mjs';
if(process.env.LORD_PILOT_CI!=='1'||process.env.RUNNER_ENVIRONMENT!=='github-hosted')throw Error('Not a fixture');
// Exercise the real isolated renderer before benchmarking so a failure
// identifies the component without waiting on five gateway launches.
assert.deepEqual(await reopenSite('<!doctype html><main><h1>Preview</h1><a href="#details">Go</a><section id="details"><article>Text</article></section></main>'),{opened:true});
assert.deepEqual(await reopenSite('<main><h1>Missing details</h1><article>Text</article><!-- <a href="#details"></a><div id="details"></div> --></main>'),{opened:false});
console.log('PASS isolated site live DOM and missing target rejection');
const dir=mkdtempSync(join(tmpdir(),'lord-cold-'));
const key=()=>randomBytes(32).toString('hex');
const docker=(...args)=>execFileSync('docker',args,{encoding:'utf8',timeout:91000,maxBuffer:4e6,stdio:['ignore','pipe','pipe'],
  env:{PATH:process.env.PATH,HOME:process.env.HOME,OPENCLAW_GATEWAY_TOKEN:key()}}).trim();
try{
  const cfg=configFor(key(),[],null,false,false,true);
  installTalk(dir+'/talk',cfg);
  cfg.plugins.allow.push('browser','memory-core');
  cfg.talk.agentId='platform';
  cfg.plugins.entries.browser={enabled:true};
  // Reconstruct the previous disposable config to compare the two launches
  // on this host, with equal CPU, memory and environment.
  const previous=structuredClone(cfg);
  delete previous.plugins.entries.browser;
  Object.assign(previous.agents.defaults.contextPruning,{keepLastAssistants:3,softTrimRatio:0.35,hardClearRatio:0.65,
    softTrim:{maxChars:3200,headChars:1800,tailChars:1200},
    hardClear:{enabled:true,placeholder:'[Earlier tool output archived. Consult the source again if necessary.]'}});
  writeFileSync(dir+'/baseline.json',JSON.stringify(previous));
  writeFileSync(dir+'/candidate.json',JSON.stringify(cfg));
  chmodSync(dir,0o755);
  for(const variant of ['baseline','candidate','candidate-repeat']){
    const name='lord-boot-'+randomUUID(),start=Date.now();
    try{
      docker('run','-d','--pull=never','--init','--name',name,'--network=none','--user=node',
        '--security-opt=no-new-privileges','--cap-drop=ALL',sandbox(),'--cpus=2','--memory=2560m','--memory-swap=2560m',
        '--tmpfs','/tmp:rw,nosuid,nodev,size=256m','--mount','type=bind,src='+dir+',dst=/opt/lord/test,readonly',
        '--mount','type=bind,src='+dir+'/'+(variant==='baseline'?'baseline':'candidate')+'.json,dst=/opt/lord/lord.json,readonly','-e','OPENCLAW_GATEWAY_TOKEN','-e','OPENCLAW_STATE_DIR=/home/node/.openclaw','-e','OPENCLAW_CONFIG_PATH=/opt/lord/runtime/openclaw.json',
        '-e','OPENCLAW_DISABLE_BONJOUR=1','-e','OPENCLAW_TELEMETRY=0','-e','OPENCLAW_GATEWAY_STARTUP_TRACE=1',
        '-e','OPENCLAW_SKIP_CANVAS_HOST=1','-e','OPENCLAW_SKIP_GMAIL_WATCHER=1','-e','OPENCLAW_DISABLE_GATEWAY_LOCAL_TERMINALS=1',
        ...launchEnv,
        '--entrypoint','/bin/sh','lord-tenant:2026.12.17','-ec',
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
      const heap=docker('exec',name,'node','-e',`
        const read=p=>require('node:fs').readFileSync('/sys/fs/cgroup/memory.'+p,'utf8');
        const mib=n=>Math.ceil(Number(n)/1048576);
        console.log(mib(require('node:v8').getHeapStatistics().heap_size_limit),
          mib(read('current')),require('node:fs').existsSync('/sys/fs/cgroup/memory.peak')?mib(read('peak')):'n/a');
      `);
      console.log('COLD-MIB',variant,'V8-limit current peak',heap);
      const trace=docker('logs',name);
      if(variant!=='baseline')assert.equal(trace.includes('Migrated config:'),false,'Gateway still migrates the generated configuration');
      for(const [,phase,duration] of trace.matchAll(/startup trace:\s+([a-zA-Z0-9._-]+) ([0-9.]+)ms/g)){
        if(Number(duration)>100)console.log('COLD-PHASE',variant,phase,duration);
      }
    }catch(error){
      console.log('COLD-FAIL',variant,docker('inspect','-f','{{.State.Status}} {{.State.ExitCode}} oom={{.State.OOMKilled}}',name));
      throw error;
    }finally{docker('rm','-f',name)}
  }
}finally{rmSync(dir,{recursive:true,force:true})}

// Admit the second runtime after the first has passed readiness, like the
// real scheduler. Both must still be healthy under the combined load.
const pair=mkdtempSync(join(tmpdir(),'lord-pair-'));
const names=[];
try{
  chmodSync(pair,0o755);
  for(const role of ['primary','previous-scratch','scratch']){
    const name='lord-pair-'+randomUUID(),start=Date.now();
    const path=join(pair,role+'.json');
    // Measure the two scratch builds under the same co-resident primary.
    // Only the read-only fixture module and generated config are mounted.
    const primary=role==='primary',previous=role==='previous-scratch';
    const cfg=configFor(key(),[],null,false,primary?false:previous?true:'scratch',primary);
    let command='exec /usr/local/bin/agent.sh';
    const fixtures=[];
    if(primary){
      installTalk(join(pair,'talk'),cfg);
      cfg.plugins.allow.push('browser','memory-core');
      cfg.talk.agentId='platform';
      cfg.plugins.entries.browser={enabled:true};
      fixtures.push('--mount','type=bind,src='+join(pair,'talk')+',dst=/opt/lord/talk,readonly');
      command='umask 077; cp -R /opt/lord/talk /opt/lord/runtime/talk; '+command;
    }else{
      if(previous)delete cfg.plugins;
      cfg.models.providers.pilot.baseUrl='http://127.0.0.1:18080/v1';
      fixtures.push('--mount','type=bind,src='+resolve('infra/tenant/pilot/peer.mjs')+',dst=/opt/lord/check.mjs,readonly');
    }
    writeFileSync(path,JSON.stringify(cfg));
    names.push(name);
    docker('run','-d','--pull=never','--init','--name',name,'--network=none','--user=node',
      '--security-opt=no-new-privileges','--cap-drop=ALL',sandbox(),'--cpus=2','--memory=2560m','--memory-swap=2560m',
      '--tmpfs','/tmp:rw,nosuid,nodev,size=256m','--mount','type=bind,src='+path+',dst=/opt/lord/lord.json,readonly',
      '-e','OPENCLAW_GATEWAY_TOKEN','-e','OPENCLAW_STATE_DIR=/home/node/.openclaw','-e','OPENCLAW_CONFIG_PATH=/opt/lord/runtime/openclaw.json',
      '-e','OPENCLAW_DISABLE_BONJOUR=1','-e','OPENCLAW_TELEMETRY=0',
      '-e','OPENCLAW_SKIP_CANVAS_HOST=1','-e','OPENCLAW_SKIP_GMAIL_WATCHER=1','-e','OPENCLAW_DISABLE_GATEWAY_LOCAL_TERMINALS=1',
      ...fixtures,...launchEnv,'--entrypoint','/bin/sh','lord-tenant:2026.12.17','-ec',command);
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
    const mib=docker('exec',name,'node','-e',`console.log(Math.ceil(Number(require('node:fs').readFileSync('/sys/fs/cgroup/memory.current','utf8'))/1048576))`);
    console.log('PAIR-BOOT-MEMORY',role,mib,'MiB');
    if(previous){
      docker('rm','-f',name);
      names.pop();
    }else if(!primary){
      // Exercise a complete OpenClaw turn against the existing in-container
      // pilot fixture. A ready gateway alone cannot prove provider support.
      const turn=Date.now();
      docker('exec',name,'node','--input-type=module','-e',`
        import {readFileSync} from 'node:fs';
        import {modelPeer} from '/opt/lord/check.mjs';
        const cfg=JSON.parse(readFileSync('/opt/lord/lord.json','utf8'));
        const server=await modelPeer({ip:'127.0.0.1',port:18080,token:cfg.models.providers.pilot.apiKey});
        try{
          const r=await fetch('http://127.0.0.1:18789/v1/chat/completions',{
            method:'POST',redirect:'error',signal:AbortSignal.timeout(45000),
            headers:{'Content-Type':'application/json',Authorization:'Bearer '+process.env.OPENCLAW_GATEWAY_TOKEN},
            body:JSON.stringify({model:'openclaw/platform',user:crypto.randomUUID(),stream:false,
              messages:[{role:'user',content:'Confirm the isolated synthetic test'}]})});
          const answer=r.ok&&(await r.json()).choices?.[0]?.message?.content;
          if(!answer?.includes('Lord AI isolated model check passed.'))throw Error('Offline scratch turn failed');
        }finally{server.close()}
      `);
      console.log('PASS isolated OpenClaw scratch turn, ms',Date.now()-turn);
    }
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
