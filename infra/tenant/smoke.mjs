// Only run on a fresh disposable runner with the tenant image built locally.
import {execFileSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {keyOf} from './pool.mjs';
import {options,sandbox,desktop} from './docker.mjs';
import {checkViewer} from './smoke-viewer.mjs';
import {callGateway} from './gateway.mjs';
import {checkLimits,checkVolume,checkNetworks,ownerLabel} from './guards.mjs';
import assert from 'node:assert/strict';
if(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted')throw Error('Disposable runner only');
const docker=(...args)=>execFileSync('docker',args,{encoding:'utf8',timeout:120000}).trim();
const keys=[keyOf('first'),keyOf('second')];
const name=k=>'lord-tenant-'+k;
const path=resolve('infra/tenant/openclaw.example.json');
const probe=readFileSync(new URL('./smoke-browser.mjs',import.meta.url));
process.env.OPENCLAW_GATEWAY_TOKEN=randomBytes(32).toString('hex');
for(const n of ['lord-agent-egress','lord-private-egress'])docker('network','create','--internal',n);
async function run(key,mode,before,after,test){
  const n=name(key);
  checkNetworks(JSON.parse(docker('network','inspect','lord-agent-egress','lord-private-egress')));
  for(const kind of mode==='agent'?['state','profile','downloads']:['profile','downloads']){
    const v=n+'-'+kind;
    docker('volume','create','--label',ownerLabel+'='+key,'--label','net.lordai.kind='+kind,v);
    checkVolume(JSON.parse(docker('volume','inspect',v))[0],key,kind);
  }
  const args=options(key,mode,path);
  args.splice(1,0,sandbox(),'-e','LORD_EMPTY_CI_FIXTURE=1');
  args[args.indexOf('--log-driver=none')]='--log-driver=local';
  docker(...args);
  console.log('Checking '+mode+' on disposable runner');
  try{
    assert.equal(docker('inspect','-f','{{.State.Running}}',n),'true');
    const exec=(...args)=>docker('exec',n,...args);
    checkLimits(exec('cat',...['memory.max','memory.swap.max','pids.max','cpu.max'].map(p=>'/sys/fs/cgroup/'+p)));
    if(mode==='agent'){
      for(let i=0;i<50;i++){
        if(docker('inspect','-f','{{.State.Running}}',n)!=='true')throw Error('Gateway exited');
        const state=exec('node','-e',"fetch('http://127.0.0.1:18789/healthz').then(r=>console.log(r.ok)).catch(()=>{})");
        if(state==='true')break;
        await delay(1500);
      }
      exec('sh','-c','test -w /opt/lord/browser && test ! -w /opt/lord && test ! -w /opt/lord/lord.json && test -r /opt/lord/lord.json');
      assert.equal(await callGateway(key),true);
      assert.equal(docker('port',n),'');
    }else{
      await delay(4500);
      assert.equal(docker('inspect','-f','{{.State.Running}}',n),'true','Private Chromium must run with sandbox enabled');
      exec('bash','-c','test -S /tmp/.X11-unix/X91 && echo > /dev/tcp/127.0.0.1/6080 && test -z "$OPENCLAW_GATEWAY_TOKEN" && test ! -e /opt/lord/lord.json');
      const hello=exec('node','-e',`
        const ws=new WebSocket('ws://127.0.0.1:6080/',['binary']);
        ws.binaryType='arraybuffer';
        setTimeout(()=>process.exit(1),6000);
        ws.onmessage=e=>{console.log(Buffer.from(e.data).subarray(0,3).toString());process.exit(0)};
      `);
      assert.equal(hello,'RFB');
      await checkViewer(()=>desktop(key));
    }
    test?.(exec);
    // Send only the probe source on stdin. The image and production entrypoints stay unchanged.
    execFileSync('docker',['exec','-i',n,'node','--input-type=module','-',mode,before,after,
      key===keys[0]?'alpha':'beta'],{input:probe,timeout:40000,stdio:['pipe','inherit','inherit']});
    if(mode==='agent'&&before==='beta'){
      console.log('Checking the genuine OpenClaw browser launcher');
      exec('node','dist/index.js','browser','--browser-profile','openclaw','start');
      exec('sh','-c','test -L /opt/lord/browser/openclaw/user-data/SingletonLock');
      exec('node','dist/index.js','browser','--browser-profile','openclaw','stop');
      console.log('OpenClaw launched and stopped Chromium with the dedicated profile');
    }
    docker('stop','-t','10',n);
    assert.notEqual(docker('inspect','-f','{{.State.ExitCode}}',n),'137','Forced shutdown');
  }catch(e){
    if(mode==='private')console.error(docker('logs','--tail','15',n));
    throw e;
  }finally{docker('rm','-f',n)}
}
await run(keys[0],'agent','guest','alpha',exec=>exec('sh','-c','touch /opt/lord/browser/marker ~/Downloads/file ~/.openclaw/owner'));
await run(keys[1],'agent','guest','beta',exec=>exec('sh','-c','test ! -e /opt/lord/browser/marker && test ! -e ~/Downloads/file && test ! -e ~/.openclaw/owner'));
await run(keys[0],'private','alpha','manual',exec=>exec('sh','-c','test -f /opt/lord/browser/marker && test -f ~/Downloads/file && test ! -e ~/.openclaw/owner'));
await run(keys[0],'agent','manual','manual');
docker('volume','rm',name(keys[0])+'-profile');
await run(keys[0],'agent','guest','guest',exec=>exec('sh','-c','test ! -e /opt/lord/browser/marker && test -f ~/Downloads/file && test -f ~/.openclaw/owner'));
await run(keys[1],'agent','beta','beta');
console.log('Isolated gateway health, Chromium sessions, downloads, manual handoff and targeted reset passed');
