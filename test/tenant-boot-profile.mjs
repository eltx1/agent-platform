// Opt-in local experiment: node test/tenant-boot-profile.mjs /path/to/openclaw 3
// Use only a trusted, unpacked pinned release on an isolated test machine.
import {spawn} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {readFileSync,mkdtempSync,rmSync,writeFileSync,mkdirSync} from 'node:fs';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {configFor} from '../infra/tenant/live/network.mjs';
import {readyForDispatch} from '../infra/tenant/gateway.mjs';

const root=resolve(process.argv[2]||'.'),rounds=Number(process.argv[3]||1);
if(JSON.parse(readFileSync(join(root,'package.json'))).version!=='2026.12.17'||
   !Number.isInteger(rounds)||rounds<1||rounds>10)throw Error('Check pinned build and rounds');
async function run(legacy){
  const dir=mkdtempSync(join(tmpdir(),'lord-bench-'));
  let child,closed;
  try{
    const server=createServer().listen(0,'127.0.0.1');
    await once(server,'listening');
    const port=server.address().port;
    server.close();
    await once(server,'close');
    const token=randomBytes(32).toString('hex');
    // A fixed host grant, no plugin fixtures, browser launch, requests to
    // providers, user state or volumes. The first ready sample ends the run.
    const cfg=configFor(token,['example.org']);
    if(legacy){
      delete cfg.meta;
      delete cfg.plugins;
      delete cfg.agents.ownership;
      delete cfg.agents.defaults.systemAgent;
      delete cfg.agents.defaults.authInheritance;
      delete cfg.talk;
      cfg.agents.entries.platform.default=true;
    }
    cfg.models.providers.pilot.baseUrl='http://127.0.0.1:1/v1';
    const state=join(dir,'state'),file=join(dir,'openclaw.json');
    mkdirSync(state,{mode:0o700});
    writeFileSync(file,JSON.stringify(cfg).replaceAll('/home/node/.openclaw',state),{mode:0o600});
    const started=performance.now();
    child=spawn(process.execPath,[join(root,'dist/index.js'),'gateway','--bind','loopback','--port',String(port)],{
      cwd:dir,env:{PATH:process.env.PATH,HOME:dir,TMPDIR:dir,OPENCLAW_DISABLE_BONJOUR:'1',
        OPENCLAW_SKIP_GMAIL_WATCHER:'1',OPENCLAW_TELEMETRY:'0',OPENCLAW_SKIP_CANVAS_HOST:'1',
        OPENCLAW_DISABLE_GATEWAY_LOCAL_TERMINALS:'1',OPENCLAW_STATE_DIR:state,OPENCLAW_CONFIG_PATH:file,
        OPENCLAW_GATEWAY_TOKEN:randomBytes(32).toString('hex'),OPENCLAW_GATEWAY_STARTUP_TRACE:'1'}
    });
    closed=once(child,'close');
    let log='';
    const sample=b=>{if(log.length<1048576)log+=b};
    child.stdout.on('data',sample);child.stderr.on('data',sample);
    while(performance.now()-started<84000&&child.exitCode===null){
      await delay(120);
      let response,body;
      try{
        response=await fetch('http://127.0.0.1:'+port+'/readyz',{redirect:'error',signal:AbortSignal.timeout(500)});
        body=await response.json();
      }catch{continue}
      if(!readyForDispatch(response.status,body))continue;
      const elapsed=Math.round(performance.now()-started);
      const duration=key=>Number(log.match(new RegExp('startup trace: '+key.replaceAll('.','\\.')+' ([.0-9]+)ms'))?.[1])||null;
      return {legacy,elapsed,bootstrap:duration('cli.main.gateway-run-bootstrap'),
        upgrade:duration('cli.bootstrap.state-upgrade'),rewrite:duration('cli.bootstrap.state-upgrade.config-apply'),
        loadedPlugins:new Set([...log.matchAll(/plugins\.gateway-load\.plugin\.([a-z0-9-]+)/g)].map(m=>m[1])).size,
        migrated:log.includes('Migrated config:'),pluginError:log.includes('plugin failed during load')};
    }
    throw Error('Gateway did not report readiness');
  }finally{
    if(child){
      child.kill('SIGTERM');
      const timer=setTimeout(()=>child.kill('SIGKILL'),12000);
      try{await closed}finally{clearTimeout(timer)}
    }
    rmSync(dir,{force:true,recursive:true});
  }
}
for(let i=0;i<rounds;i++){
  for(const legacy of i%2?[false,true]:[true,false])console.log(JSON.stringify(await run(legacy)));
}
