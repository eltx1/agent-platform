import {join,isAbsolute} from 'node:path';
import {readFileSync,statSync} from 'node:fs';
import {X509Certificate} from 'node:crypto';

const marker='net.lordai.pilot';
const option='com.docker.network.bridge.gateway_mode_ipv4';
export function pilotMounts(dir){
  if(!isAbsolute(dir)||/[,\r\n]/.test(dir))throw Error('Invalid pilot directory');
  const mount=(file,target)=>['--mount','type=bind,src='+join(dir,file)+',dst='+target+',readonly'];
  return ['--dns','127.0.0.1',...mount('browser.crt','/opt/lord/browser.crt'),
    ...mount('policies.json','/etc/chromium/policies/managed/lord.json')];
}
export function checkPeers(dir,config,networks,peers){
  const root=statSync(dir);
  const id=readFileSync(join(dir,'installation.id'),'utf8');
  const mode=readFileSync(join(dir,'mode'),'utf8');
  const cert=new X509Certificate(readFileSync(join(dir,'browser.crt')));
  if(!root.isDirectory()||root.mode&0o077||root.uid!==process.getuid()||
     config!==join(dir,'openclaw.json')||!/^[a-f0-9-]{36}$/.test(id)||
     !['socket','fixture'].includes(mode)||!cert.checkHost('pilot.lord.test')||Date.parse(cert.validTo)<=Date.now())
    throw Error('Invalid pilot credentials or directory');
  for(const role of ['agent','private']){
    const network='lord-'+role+'-egress',name='lord-'+role+'-proxy';
    const peer=peers.find(p=>p.Name==='/'+name),net=networks.find(n=>n.Name===network);
    const expected=role==='agent'?mode:'fixture';
    if(!net?.Internal||net.Options?.[option]!=='isolated'||net.Labels?.[marker]!==id||
       !peer?.State?.Running||peer.Config?.Labels?.[marker]!==id||
       peer.Config.Cmd?.join(' ')!=='/run/peer.mjs '+role+' '+expected||
       Object.keys(net.Containers).length!==1||net.Containers[peer.Id]?.Name!==name||
       Object.keys(peer.NetworkSettings.Networks).join('')!==network||
       Object.keys(peer.HostConfig.PortBindings||{}).length>0||
       !peer.HostConfig.ReadonlyRootfs||peer.HostConfig.Privileged||
       peer.Mounts.some(m=>m.RW||!m.Destination.startsWith('/run/')))
      throw Error('Pilot peer identity, scope or readiness mismatch');
  }
}
