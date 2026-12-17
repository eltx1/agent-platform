// Full OpenClaw API call with an offline synthetic provider on disposable CI only.
import {randomBytes,randomUUID} from 'node:crypto';
import {execFileSync,spawnSync} from 'node:child_process';
import {readFileSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {keyOf} from '../pool.mjs';
import {options,sandbox} from '../docker.mjs';
import {callGateway} from '../gateway.mjs';
if(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||process.env.LORD_PILOT_CI!=='1')
  throw Error('Requires a disposable runner');
const root=realpathSync(process.argv[2]);
assert.equal(readFileSync(join(root,'mode'),'utf8'),'fixture');
const key=keyOf(randomUUID()),name='lord-tenant-'+key;
const args=options(key,'agent',join(root,'openclaw.json'),root);
args.splice(1,0,sandbox());
args[args.indexOf('--log-driver=none')]='--log-driver=local';
function docker(...cmd){
  return execFileSync('docker',cmd,{encoding:'utf8',timeout:50000,env:{
    PATH:process.env.PATH,HOME:process.env.HOME,OPENCLAW_GATEWAY_TOKEN:randomBytes(32).toString('hex')}}).trim();
}
docker(...args);
try{
  const deadline=performance.now()+70000;
  while(true){
    if(docker('inspect','-f','{{.State.Running}}',name)!=='true')throw Error('Gateway exited during startup');
    if(performance.now()>=deadline)throw Error('Gateway did not become ready');
    if(await callGateway(key).catch(()=>false))break;
    await new Promise(resolve=>setTimeout(resolve,1000));
  }
  const reply=await callGateway(key,{model:'openclaw/platform',user:randomUUID(),stream:false,
    messages:[{role:'user',content:'Confirm the isolated synthetic test'}]});
  if(!reply.includes('Lord AI isolated model check passed.')){
    const category=/api key/i.test(reply)?'key':/model/i.test(reply)?'model':/network|connect|fetch/i.test(reply)?'network':'response';
    throw Error('Offline OpenClaw provider failure in '+category);
  }
  console.log('PASS full gateway task through the offline agent-only provider');
}catch(error){
  // This isolated CI gateway contains random fixture values only. Report
  // startup diagnostics without keys, headers, task bodies or full configs.
  const logs=spawnSync('docker',['logs','--tail','60',name],{encoding:'utf8'});
  for(const line of (logs.stdout+'\n'+logs.stderr).split('\n')){
    if(/error|invalid|denied|fail|config|missing|startup|unrecognized|require|permission|blocked|listen|unknown/i.test(line)&&
       !/api.?key|bearer|token|auth|messages|secret|cookie/i.test(line))
      console.error(line.replace(/[a-zA-Z0-9_-]{28,}/g,'[redacted]').slice(0,250));
  }
  throw error;
}finally{docker('rm','-f',name)}
