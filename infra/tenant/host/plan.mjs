// Generate only new, root-owned service files from a reviewed local installation.
// No secret, database row or account identifier goes to stdout.
import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,readFileSync,writeFileSync,statSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
import {parseEnv} from 'node:util';
import {pathToFileURL} from 'node:url';
import {modelSettings} from '../pilot/host-model.mjs';

const home='/srv/agent-platform/agent-tenant';
const app='/opt/agent-platform/tenant-pilot';
const out='/etc/agent-platform/tenant-pilot';
function encode(settings){
  return Object.entries(settings).map(([name,value])=>{
    if(typeof value!=='string'||!value||/[\r\n\0'\\]/.test(value))throw Error('Review unsupported service value');
    return name+"='"+value+"'";
  }).join('\n')+'\n';
}
export function plan(db,env,handle,uid){
  if(!Number.isSafeInteger(uid)||uid<1||typeof handle!=='string'||!handle||handle==='*')
    throw Error('A specific test account and dedicated service UID are required');
  if(env.APP_ORIGIN!=='https://lordai.net'||env.AGENT_WORKER_MODE!=='external'||!env.AGENT_BROKER_KEY||
     env.AGENT_BROKER_URL!=='http://127.0.0.1:24190/run'||Object.keys(env).some(k=>k.startsWith('LORD_TENANT_')||k==='LORD_PRIVATE_BROWSER'))
    throw Error('Review existing workspace settings first');
  const {url,key,model}=modelSettings(env);
  const rows=db.prepare('SELECT id FROM users WHERE handle=? COLLATE BINARY').all(handle);
  if(rows.length!==1||!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(rows[0].id))
    throw Error('Expected exactly one matching workspace UUID');
  const owner=rows[0].id;
  if(db.prepare("SELECT 1 FROM agent_jobs WHERE state IN ('running','queued') LIMIT 1").get())
    throw Error('Drain queued and running jobs before staging');
  if(db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='isolated_owners'").get()&&
    db.prepare('SELECT 1 FROM isolated_owners WHERE owner<>? LIMIT 1').get(owner))
    throw Error('A different enrollment already exists');
  const common={LORD_TENANT_KEY:randomBytes(40).toString('hex'),LORD_TENANT_OWNERS:owner};
  return {
    'model.env':encode({CHAT_GATEWAY_URL:url,CHAT_MODEL:model,CHAT_GATEWAY_KEY:key}),
    'app.env':encode({...common,LORD_PRIVATE_BROWSER:'1',LORD_NOVNC_ROOT:app+'/viewer'}),
    'broker.env':encode({...common,LORD_RUNTIME_MODE:'tenant',LORD_RUNTIME_DIR:home+'/runtime',
      DOCKER_HOST:'unix:///run/user/'+uid+'/docker.sock',LORD_RUNTIME_NETWORKS:'provisioned',
      LORD_PILOT_DIR:home+'/pilot',LORD_TENANT_CONFIG:home+'/pilot/openclaw.json',
      LORD_CHROMIUM_POLICY:app+'/browser.json'})
  };
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  process.umask(0o077);
  if(process.getuid()!==0||process.argv.length!==4)throw Error('Requires an administrator, exact handle and service UID');
  const settings=parseEnv(readFileSync('/etc/agent-platform/web.env','utf8'));
  const uid=Number(process.argv[3]);
  if(!settings.DB_PATH||!realpathSync(settings.DB_PATH).startsWith('/srv/agent-platform/web-data/'))
    throw Error('Unexpected application database');
  for(const dir of [home,home+'/runtime',home+'/bridge']){
    const st=statSync(dir);
    if(realpathSync(dir)!==dir||!st.isDirectory()||st.uid!==uid||st.mode&0o077)throw Error('Private runtime directories required');
  }
  if(!statSync('/run/user/'+uid+'/docker.sock').isSocket())throw Error('Missing dedicated Docker socket');
  const db=new DatabaseSync(settings.DB_PATH,{readOnly:true,timeout:5000});
  const files=plan(db,settings,process.argv[2],uid);
  db.close();
  mkdirSync(out,{mode:0o700});
  for(const [name,value] of Object.entries(files))writeFileSync(join(out,name),value,{mode:0o600,flag:'wx'});
  console.log('Private environment files staged. Web and worker unchanged.');
}
