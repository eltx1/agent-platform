import {execFileSync} from 'node:child_process';
import {readFileSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {checkDaemon,checkNetworks} from '../guards.mjs';
import {sandbox} from '../docker.mjs';
import {checkPeers,pilotMounts} from './guard.mjs';

const root=realpathSync(process.argv[2]),mode=readFileSync(join(root,'mode'),'utf8');
const ci=process.env.LORD_PILOT_CI==='1';
if(ci&&(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||mode!=='fixture'))
  throw Error('Disposable CI requires an offline fixture');
if(!ci&&!process.env.DOCKER_HOST?.startsWith('unix:///'))throw Error('Rootless socket required');
const cmd=(...args)=>execFileSync('docker',args,{encoding:'utf8',timeout:90000,
  env:{HOME:process.env.HOME,PATH:process.env.PATH,DOCKER_HOST:process.env.DOCKER_HOST}}).trim();
if(!ci)checkDaemon(JSON.parse(cmd('info','--format','{{json .}}')));
const config=join(root,'openclaw.json');
await delay(1000);
for(const role of ['private','agent']){
  const networks=JSON.parse(cmd('network','inspect','lord-agent-egress','lord-private-egress'));
  checkNetworks(networks);
  checkPeers(root,config,networks,JSON.parse(cmd('inspect','--type','container','lord-agent-proxy','lord-private-proxy')));
  const name='lord-pilot-check-'+randomUUID();
  const probe=`
    const assert=require('node:assert/strict');
    const {readFileSync,existsSync}=require('node:fs');
    const {spawnSync}=require('node:child_process');
    const agent=process.argv[1]==='agent';
    const fixture=process.argv[2]==='fixture';
    (async()=>{
      assert.ok(!readFileSync('/proc/net/route','utf8').split('\\n').some(l=>l.trim().split(/\\s+/)[1]==='00000000'));
      assert.ok(!existsSync('/run/model.sock')&&!existsSync('/run/model.token')&&!existsSync('/run/browser.key'));
      assert.equal(existsSync('/opt/lord/lord.json'),agent&&fixture);
      const direct=await fetch('http://lord-browser-proxy:3128/',{signal:AbortSignal.timeout(3500)});
      assert.equal(direct.status,403);
      const endpoint='http://lord-browser-proxy:8080/v1/chat/completions';
      const denied=await fetch(endpoint,{method:'POST',signal:AbortSignal.timeout(3500)}).catch(()=>null);
      if(agent)assert.equal(denied?.status,403);else assert.equal(denied,null);
      if(agent&&fixture){
        const cfg=JSON.parse(readFileSync('/opt/lord/lord.json','utf8'));
        const pilot=cfg.models.providers.pilot;
        const reply=await fetch(pilot.baseUrl+'/chat/completions',{method:'POST',signal:AbortSignal.timeout(3500),
          headers:{'Content-Type':'application/json',Authorization:'Bearer '+pilot.apiKey},
          body:JSON.stringify({model:'lord-pilot',messages:[{role:'user',content:'synthetic'}]})});
        assert.equal(reply.status,200);
        assert.equal((await reply.json()).choices[0].message.content,'Lord AI isolated model check passed.');
      }
      const browser=spawnSync('/usr/local/bin/browser.sh',['--headless=new','--disable-background-networking',
        '--dump-dom','https://pilot.lord.test/'],{encoding:'utf8',timeout:35000,maxBuffer:1024*1024});
      if(!browser.stdout?.includes('Private browser check')){
        const reason=browser.stdout?.match(/ERR_[A-Z_]+/)?.[0]||'fixture unavailable';
        throw Error('Chromium pilot check failed '+reason+' exit '+browser.status);
      }
      console.log('Private HTTPS fixture reached and model separation confirmed.');
    })().catch(e=>{console.error(e.message);process.exit(1)});
  `;
  try{
    const result=cmd('run','--rm','--pull=never','--name',name,'--init','--user','node',
      '--cap-drop=ALL','--security-opt=no-new-privileges',sandbox(),'--network','lord-'+role+'-egress',
      '--memory=1024m','--memory-swap=1024m','--shm-size=192m','--pids-limit=256','--cpus=1',
      '--log-driver=none','--tmpfs','/tmp:rw,nosuid,nodev,size=128m',...pilotMounts(root),
      ...(role==='agent'&&mode==='fixture'?['--mount','type=bind,src='+config+',dst=/opt/lord/lord.json,readonly']:[]),
      '--entrypoint','node','lord-tenant:2026.12.17','-e',probe,role,mode);
    console.log(role+' '+result);
  }finally{
    // Only remove a disposable check still running after the bounded client timeout.
    if(cmd('ps','-a','--format','{{.Names}}').split('\n').includes(name))cmd('rm','-f',name);
  }
}
if(ci)await import('../../../test/boot-profile.mjs');
