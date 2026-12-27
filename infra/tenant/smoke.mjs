// Only run on a fresh disposable runner with the tenant image built locally.
import {execFileSync} from 'node:child_process';
import {randomBytes,createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {installTalk} from './gateway.mjs';
import {verifyTalk} from './native-talk.mjs';
import {workOperation} from './native-work.mjs';
import {mkdtempSync,writeFileSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import {keyOf} from './pool.mjs';
import {options,sandbox,desktop,agentFrame,runCell,reopenSite} from './docker.mjs';
import {checkViewer} from './smoke-viewer.mjs';
import {waitForGateway,inferMedia} from './gateway.mjs';
import {checkLimits,checkVolume,checkNetworks,ownerLabel} from './guards.mjs';
import assert from 'node:assert/strict';
if(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted')throw Error('Disposable runner only');
const docker=(...args)=>execFileSync('docker',args,{encoding:'utf8',timeout:120000}).trim();
assert.deepEqual(await reopenSite('<!doctype html><main><h1>Preview</h1><a href="#details">Go</a><section id="details"><article>Text</article></section></main>'),{opened:true});
assert.deepEqual(await reopenSite('<main><h1>Missing details</h1><article>Text</article><!-- <a href="#details"></a><div id="details"></div> --></main>'),{opened:false});
console.log('PASS isolated site live DOM and missing target rejection');
assert.deepEqual(await runCell('from statistics import mean\nprint(mean([4,8,12]))'),{state:'done',output:'8\n'});
assert.deepEqual(await runCell('import csv, io\nprint(sum(int(r["n"]) for r in csv.DictReader(io.StringIO(input_text))))',
  'label,n\n"أ",9\n"ب",7'),{state:'done',output:'16\n'});
assert.deepEqual(await runCell('print(len(input_text))'),{state:'done',output:'0\n'});
assert.deepEqual(await runCell(`import os
assert not os.getenv("OPENCLAW_GATEWAY_TOKEN")
assert not os.path.exists("/opt/lord/lord.json")
assert not os.path.exists("/var/run/docker.sock")
assert os.listdir("/sys/class/net") == ["lo"]
open("/tmp/only-this-cell","w").close()
print("private")`),{state:'done',output:'private\n'});
assert.equal((await runCell('import os\nassert not os.path.exists("/tmp/only-this-cell")')).state,'done');
assert.equal((await runCell('print(1 / 0)')).state,'error');
assert.equal((await runCell('print("x" * 40000)')).state,'output_limit');
assert.equal((await runCell('import time; time.sleep(60)')).state,'limit');
console.log('PASS Python 3 in disposable tenant image, no network or shared files, time and output limits');
const keys=[keyOf('first'),keyOf('second')];
const name=k=>'lord-tenant-'+k;
const path=resolve('infra/tenant/openclaw.example.json');
const probe=readFileSync(new URL('./smoke-browser.mjs',import.meta.url));
process.env.OPENCLAW_GATEWAY_TOKEN=randomBytes(32).toString('hex');
await (await import('../../test/tenant-web-lookup.mjs')).smokeLookup(docker);
await (await import('../../test/tenant-x-lookup.mjs')).smokeX(docker);
for(const n of ['lord-agent-egress','lord-private-egress'])docker('network','create','--internal',n);
async function run(key,mode,before,after,test){
  const n=name(key);
  checkNetworks(JSON.parse(docker('network','inspect','lord-agent-egress','lord-private-egress')));
  for(const kind of mode==='agent'?['state','profile','downloads']:['profile','downloads']){
    const v=n+'-'+kind;
    docker('volume','create','--label',ownerLabel+'='+key,'--label','net.lordai.kind='+kind,v);
    checkVolume(JSON.parse(docker('volume','inspect',v))[0],key,kind);
  }
  const talk=mode==='agent'&&key===keys[0]&&before==='guest'&&after==='alpha';
  const temp=talk?mkdtempSync('/tmp/lord-talk-'):null;
  if(talk)writeFileSync(temp+'/lord.json',JSON.stringify(installTalk(temp+'/provider',JSON.parse(readFileSync(path)))));
  const args=options(key,mode,talk?temp+'/lord.json':path,undefined,talk?{talk:true}:undefined);
  if(talk)args.splice(1,0,'--mount','type=bind,src='+temp+'/provider,dst=/opt/lord/talk,readonly');
  args.splice(1,0,sandbox(),'-e','LORD_EMPTY_CI_FIXTURE=1');
  args[args.indexOf('--log-driver=none')]='--log-driver=local';
  docker(...args);
  console.log('Checking '+mode+' on disposable runner');
  try{
    assert.equal(docker('inspect','-f','{{.State.Running}}',n),'true');
    const exec=(...args)=>docker('exec',n,...args);
    checkLimits(exec('cat',...['memory.max','memory.swap.max','pids.max','cpu.max'].map(p=>'/sys/fs/cgroup/'+p)));
    if(mode==='agent'){
      exec('sh','-c','test -w /opt/lord/runtime/browser && test ! -w /opt/lord && test ! -w /opt/lord/lord.json && test -r /opt/lord/lord.json');
      const target=await waitForGateway(key,()=>{
        assert.equal(docker('inspect','-f','{{.State.Status}}',n),'running','Gateway container exited');
      });
      assert.match(await agentFrame(key),/^iVBORw0KGgo/);
      assert.equal(typeof target.complete,'function');
      if(talk)await verifyTalk(key);
      if(before==='guest'&&key===keys[0]){
        if(after==='alpha'){
          for(const skill of ['python-debugpy','node-inspect-debugger','create-blobster','meme-maker']){
            const filePath='/app/skills/'+skill+'/SKILL.md';
            const content=execFileSync('docker',['exec',n,'cat',filePath],{encoding:'utf8',timeout:10000});
            const {guide}=await workOperation({action:'run.guide',role:'platform',skill},
              async method=>method==='skills.status'?{skills:[{name:skill,filePath}]}:{name:skill,path:filePath,content},
              async()=>({items:[{id:skill,state:'eligible'}]}));
            assert.ok(guide.length>150&&guide.length<1100);
            assert.doesNotMatch(guide,/--listen|--pid|npm install|scripts\/|IDENTITY\.md|IMGFLIP_PASS/i);
          }
          console.log('PASS reviewed text excerpts match all four bundled skill files in the runtime image');
        }
        for(const [kind,mime,bytes] of [
          ['image','image/png',Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')],
          ['video','video/mp4',Buffer.from('000000186674797069736f6d0000020069736f6d69736f32','hex')]]){
          let count=0;
          const digest=await inferMedia(key,kind,'صباح الخير • fixture',async()=>{count++;return {mime,bytes}},{fixture:true});
          assert.equal(count,1);
          assert.equal(digest,createHash('sha256').update(bytes).digest('hex'));
          console.log('OpenClaw infer '+kind+' returned the exact fixture bytes');
        }
      }
      exec('sh','-c','test -w /opt/lord/runtime/openclaw.json && test ! -w /opt/lord/lord.json');
      assert.equal(docker('port',n),'');
    }else{
      await delay(4500);
      assert.equal(docker('inspect','-f','{{.State.Running}}',n),'true','Private Chromium must run with sandbox enabled');
      exec('bash','-c','test -S /tmp/.X11-unix/X91 && echo > /dev/tcp/127.0.0.1/6080 && test -z "$OPENCLAW_GATEWAY_TOKEN" && test ! -e /opt/lord/lord.json && test ! -e /opt/lord/runtime/openclaw.json');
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
      exec('sh','-c','test -L /opt/lord/runtime/browser/openclaw/user-data/SingletonLock');
      exec('node','dist/index.js','browser','--browser-profile','openclaw','stop');
      console.log('OpenClaw launched and stopped Chromium with the dedicated profile');
    }
    docker('stop','-t','10',n);
    assert.notEqual(docker('inspect','-f','{{.State.ExitCode}}',n),'137','Forced shutdown');
  }catch(e){
    if(mode==='agent')console.error(docker('inspect','-f','container status={{.State.Status}} exit={{.State.ExitCode}} oom={{.State.OOMKilled}}',n));
    if(mode==='private')console.error(docker('logs','--tail','15',n));
    if(talk)console.error(docker('logs','--tail','60',n).split('\n').filter(x=>/lord-device|talk\.|plugin failed/i.test(x)).map(x=>x.slice(0,230)).slice(-7));
    throw e;
  }finally{docker('rm','-f',n)}
}
await run(keys[0],'agent','guest','alpha',exec=>exec('sh','-c','touch /opt/lord/runtime/browser/marker ~/Downloads/file ~/.openclaw/owner'));
await run(keys[1],'agent','guest','beta',exec=>exec('sh','-c','test ! -e /opt/lord/runtime/browser/marker && test ! -e ~/Downloads/file && test ! -e ~/.openclaw/owner'));
await run(keys[0],'private','alpha','manual',exec=>exec('sh','-c','test -f /opt/lord/runtime/browser/marker && test -f ~/Downloads/file && test ! -e ~/.openclaw/owner'));
await run(keys[0],'agent','manual','manual');
docker('volume','rm',name(keys[0])+'-profile');
await run(keys[0],'agent','guest','guest',exec=>exec('sh','-c','test ! -e /opt/lord/runtime/browser/marker && test -f ~/Downloads/file && test -f ~/.openclaw/owner'));
await run(keys[1],'agent','beta','beta');
console.log('Isolated gateway health, Chromium sessions, downloads, manual handoff and targeted reset passed');
