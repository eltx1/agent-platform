import {execFileSync} from 'node:child_process';
import {randomBytes,randomUUID} from 'node:crypto';
import {copyFileSync,statSync,readFileSync,writeFileSync,chmodSync,mkdirSync,realpathSync} from 'node:fs';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {checkDaemon,checkNetworks} from '../guards.mjs';

const source=dirname(fileURLToPath(import.meta.url));
const image='lord-tenant:2026.12.17',roles=['agent','private'];
const label='net.lordai.pilot';
const ci=process.env.LORD_PILOT_CI==='1';
const socket=process.env.LORD_PILOT_MODEL_SOCKET;
if(ci&&(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted'||socket))
  throw Error('Fixture mode requires a disposable GitHub-hosted runner without a provider');
if(!ci&&(!process.env.DOCKER_HOST?.startsWith('unix:///')||!statSync(process.env.DOCKER_HOST.slice(7)).isSocket()))
  throw Error('Dedicated rootless Docker socket required');
if(!process.argv[2]||process.argv.length>4||(process.argv[3]&&process.argv[3]!=='--remove'))throw Error('Expected fresh directory or directory --remove');
const root=resolve(process.argv[2]);
const file=name=>join(root,name);
if(/[\r\n,]/.test(root))throw Error('Invalid pilot directory');
const cmd=(...args)=>execFileSync('docker',args,{encoding:'utf8',timeout:30000,stdio:['ignore','pipe','pipe'],
  env:{HOME:process.env.HOME,PATH:process.env.PATH,DOCKER_HOST:process.env.DOCKER_HOST}}).trim();
const info=JSON.parse(cmd('info','--format','{{json .}}'));
if(!ci)checkDaemon(info);
if(parseInt(info.ServerVersion,10)<28)throw Error('Docker Engine 28 or newer required');
const network=role=>'lord-'+role+'-egress';
const name=role=>'lord-'+role+'-proxy';
function remove(id){
  if(!/^[a-f0-9-]{36}$/.test(id))throw Error('Invalid installation id');
  for(const role of roles){
    const n=network(role),peer=name(role);
    const networks=cmd('network','ls','--filter','label='+label+'='+id,'--format','{{.Name}}').split('\n');
    const peers=cmd('ps','-a','--filter','label='+label+'='+id,'--format','{{.Names}}').split('\n');
    if(networks.includes(n)&&Object.values(JSON.parse(cmd('network','inspect',n))[0].Containers||{}).some(c=>c.Name!==peer))
      throw Error('Drain tenant environments before removing pilot peers');
    if(peers.includes(peer))cmd('rm','-f',peer);
    if(networks.includes(n))cmd('network','rm',n);
  }
}
if(process.argv[3]==='--remove'){
  remove(readFileSync(file('installation.id'),'utf8'));
  console.log('Pilot peers removed. Host directory retained.');
  process.exit(0);
}
if(socket){
  const meta=statSync(dirname(socket));
  if(!socket.startsWith('/')||socket!==realpathSync(socket)||/[,\r\n]/.test(socket)||!statSync(socket).isSocket()||
     meta.mode&0o077||meta.uid!==process.getuid())throw Error('Model socket must reside in a private directory owned by this service user');
}
cmd('image','inspect',image,'--format','{{.Id}}');
process.umask(0o077);
mkdirSync(root,{mode:0o700});
if(realpathSync(root)!==root)throw Error('Use a canonical directory');
const id=randomUUID();
const token=randomBytes(32).toString('hex');
const json=name=>JSON.parse(readFileSync(join(source,'..',name)));
const write=(name,value)=>writeFileSync(file(name),typeof value==='string'?value:JSON.stringify(value,null,2)+'\n',{flag:'wx'});
write('installation.id',id);
write('model.token',token);
const config=json('openclaw.example.json');
config.browser.ssrfPolicy={dangerouslyAllowPrivateNetwork:false,allowedHostnames:['pilot.lord.test']};
config.models={mode:'replace',providers:{pilot:{baseUrl:'http://lord-agent-proxy:8080/v1',
  apiKey:token,api:'openai-completions',models:[{id:'lord-pilot',name:'Lord pilot',input:['text'],contextWindow:64000,maxTokens:4096}]}}};
config.agents={defaults:{model:{primary:'pilot/lord-pilot'}},list:[{id:'platform',default:true}]};
write('openclaw.json',config);
const policies=json('policies.json');
write('policies.json',{...policies,URLBlocklist:['*'],URLAllowlist:['https://.pilot.lord.test:443/','about:blank'],
  ProxySettings:{ProxyMode:'fixed_servers',ProxyServer:'http://lord-browser-proxy:3128',ProxyBypassList:'<-loopback>'},
  DnsOverHttpsMode:'off',QuicAllowed:false,BackgroundModeEnabled:false,WebRtcIPHandling:'disable_non_proxied_udp'});
copyFileSync(join(source,'peer.mjs'),file('peer.mjs'));
execFileSync('openssl',['req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:prime256v1','-nodes',
  '-days','7','-subj','/CN=pilot.lord.test','-addext','subjectAltName=DNS:pilot.lord.test',
  '-addext','basicConstraints=critical,CA:FALSE','-addext','extendedKeyUsage=serverAuth',
  '-keyout',file('browser.key'),'-out',file('browser.crt')],{stdio:'pipe'});
// Rootless remapping needs readable files. The host directory is private and
// each file is bound individually. Never mount the enclosing directory.
for(const entry of ['openclaw.json','model.token','policies.json','peer.mjs','browser.key','browser.crt'])
  chmodSync(file(entry),0o444);
const mount=(target,src=file(target))=>['--mount','type=bind,src='+src+',dst=/run/'+target+',readonly'];
try{
  for(const role of roles){
    cmd('network','create','--internal','--driver','bridge','--label',label+'='+id,
      '--opt','com.docker.network.bridge.gateway_mode_ipv4=isolated',network(role));
    const mode=role==='agent'&&socket?'socket':'fixture';
    cmd('run','-d','--name',name(role),'--label',label+'='+id,'--pull=never','--restart=unless-stopped',
      '--user','node','--read-only','--cap-drop=ALL','--security-opt=no-new-privileges','--log-driver=none',
      '--network',network(role),'--network-alias','lord-browser-proxy','--network-alias','pilot.lord.test',
      '--dns','127.0.0.1','--pids-limit=64','--cpus=0.4','--memory=128m','--memory-swap=128m',
      ...mount('peer.mjs'),...mount('browser.key'),...mount('browser.crt'),
      ...(role==='agent'?mount('model.token'):[]),...(mode==='socket'?mount('model.sock',socket):[]),
      '--entrypoint','node',image,'/run/peer.mjs',role,mode);
  }
  const networks=JSON.parse(cmd('network','inspect',...roles.map(network)));
  checkNetworks(networks);
  for(const net of networks)if(net.Options?.['com.docker.network.bridge.gateway_mode_ipv4']!=='isolated'||
     Object.keys(net.Containers).length!==1)throw Error('Pilot network missing isolated mode or peer');
  write('mode',socket?'socket':'fixture');
  console.log('Internal pilot peers ready for acceptance checks, model mode '+(socket?'socket':'fixture'));
}catch(e){remove(id);throw e}
