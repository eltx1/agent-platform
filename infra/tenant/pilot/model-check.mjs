// Full OpenClaw API call with an offline synthetic provider on disposable CI only.
import {randomBytes,randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {readFileSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {keyOf} from '../pool.mjs';
import {options,sandbox} from '../docker.mjs';
import {waitForGateway} from '../gateway.mjs';
if(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||process.env.LORD_PILOT_CI!=='1')
  throw Error('Requires a disposable runner');
const root=realpathSync(process.argv[2]);
assert.equal(readFileSync(join(root,'mode'),'utf8'),'fixture');
const key=keyOf(randomUUID()),name='lord-tenant-'+key;
const args=options(key,'agent',join(root,'openclaw.json'),root);
args.splice(1,0,sandbox());
function docker(...cmd){
  return execFileSync('docker',cmd,{encoding:'utf8',timeout:50000,env:{
    PATH:process.env.PATH,HOME:process.env.HOME,OPENCLAW_GATEWAY_TOKEN:randomBytes(32).toString('hex')}}).trim();
}
docker(...args);
try{
  const gateway=await waitForGateway(key);
  const reply=await gateway.complete({model:'openclaw/platform',user:randomUUID(),stream:false,
    messages:[{role:'user',content:'Confirm the isolated synthetic test'}]});
  if(!reply.includes('Lord AI isolated model check passed.')){
    const category=/api key/i.test(reply)?'key':/model/i.test(reply)?'model':/network|connect|fetch/i.test(reply)?'network':'response';
    throw Error('Offline OpenClaw provider failure in '+category);
  }
  console.log('PASS full gateway task through the offline agent-only provider');
}finally{docker('rm','-f',name)}
