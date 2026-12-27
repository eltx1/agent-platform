// A separate internal bridge and a least-privilege forwarding peer per launch.
// The only durable mounts are the owner's existing volumes, selected by docker.mjs.
import {readFileSync,writeFileSync,chmodSync,mkdirSync,statSync,realpathSync,rmSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {registerLordSearch,registerLordWeb,registerLordX} from '../native-insights.mjs';
import {isDiagnostic,previousBoot,currentBoot} from '../pool.mjs';
import {installTalk} from '../gateway.mjs';
import {isIPv4} from 'node:net';
import {randomBytes} from 'node:crypto';
import {setTimeout as sleep} from 'node:timers/promises';
const src=fileURLToPath(new URL('.',import.meta.url));
const tag='net.lordai.link',isolation='com.docker.network.bridge.gateway_mode_ipv4';
const bridge=k=>'lord-net-'+k,peer=k=>'lord-netpeer-'+k;
const valid=k=>/^[0-9a-f]{64}$/.test(k);
const ensure=ok=>{if(!ok)throw Error('Workspace network configuration failed')};
const mount=(path,dst)=>['--mount','type=bind,src='+path+',dst='+dst+',readonly'];
export function verifyBridge(net,k,connected=false){
  const names=Object.values(net.Containers||{}).map(c=>c.Name);
  ensure(valid(k)&&net.Name===bridge(k)&&net.Labels?.[tag]===k&&net.Driver==='bridge'&&
    net.Internal===true&&net.EnableIPv6===false&&net.Options?.[isolation]==='isolated'&&
    names.length===(connected?2:1)&&names.includes(peer(k))&&(!connected||names.includes('lord-tenant-'+k)));
}
// Under strict OpenClaw navigation policy DNS names need an explicit grant.
// Only the signed task text supplies candidates. Page text, attachments,
// model output and earlier jobs cannot extend the list. The separate host
// proxy still resolves and pins public addresses, checks SNI and denies LAN.
const publicHost=host=>typeof host==='string'&&host.length<=253&&
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host)&&
  !/(^|\.)(localhost|localdomain|local|internal|arpa|lan|corp|home|private|intranet|onion|alt|invalid|test|example|lordai\.net)$/.test(host);
export function taskHosts(prompt){
  const hosts=new Set();
  if(typeof prompt!=='string'||prompt.length>2000||/^(?:Read page|اقرأ الصفحة) https:/iu.test(prompt))return [];
  for(const [raw] of prompt.matchAll(/https:\/\/[^\s<>"'`]+/giu)){
    if(hosts.size===8)break;
    try{
      if(raw.includes('\\')||raw.includes('@'))continue;
      const u=new URL(raw.replace(/[),،؛!]+$/u,''));
      if(!u.port&&!u.username&&!u.password&&publicHost(u.hostname))hosts.add(u.hostname);
    }catch{}
  }
  return [...hosts].sort();
}
// Billing is deliberately off by default. Root must provision a distinct
// capped, revocable search-only credential for this exact workspace. Do not
// pick up generic model/provider environment keys or fall back to another user.
function xCredential(k){
  if(!valid(k)||process.env.LORD_OWNER_X_SEARCH!=='1')return null;
  const root='/etc/agent-platform/tenant-live/x-search',path=join(root,k);
  try{
    const dir=statSync(root),f=statSync(path);
    if(realpathSync(path)!==path||dir.uid!==0||!dir.isDirectory()||(dir.mode&0o027)||
      f.uid!==0||!f.isFile()||f.nlink!==1||(f.mode&0o137)||f.size>512)return null;
    const value=readFileSync(path,'utf8').trim();
    return /^xai-[a-zA-Z0-9_-]{24,450}$/.test(value)?value:null;
  }catch{return null}
}
export const xConfigured=k=>!!xCredential(k);

// Web tools share the existing filtered HTTPS proxy, never the Chromium
// profile. Restrict even CONNECT to the host selected for this one call.
export function researchNetwork(scope){
  const host=scope?.webSearch===true?'html.duckduckgo.com':scope?.webTool==='web'?'mcp.parallel.ai':
    scope?.webTool==='x'?'api.grok.com':scope?.webTool==='fetch'?scope.hostname:null;
  ensure(publicHost(host));
  return {peer:['--env','LORD_LOOKUP_HOST='+host],tenant:['--env','HTTPS_PROXY=http://lord-browser-proxy:3128',
    '--env','NO_PROXY=127.0.0.1,localhost,lord-agent-proxy','--env','NODE_USE_ENV_PROXY=1']};
}
// Same disposable loading process as the device speech adapter. Staged files
// are authored here, never fetched, writable by users or loaded from a project.
export function stageSearchProvider(dir,discovery=false){
  const id=discovery?'lord-search':'lord-web',register=discovery?registerLordSearch:registerLordWeb;
  mkdirSync(dir,{mode:0o755});chmodSync(dir,0o755);
  for(const [file,value] of Object.entries({
    'openclaw.plugin.json':JSON.stringify({id,version:'1.0.0',name:'Lord Web',categories:['web'],
      contracts:{webSearchProviders:[id]},configSchema:{type:'object',additionalProperties:false,properties:{}}}),
    'package.json':JSON.stringify({name:id,version:'1.0.0',openclaw:{extensions:['./index.cjs']}}),
    'index.cjs':"module.exports={id:'"+id+"',name:'Lord Web',register:"+register.toString()+"}"
  })){
    writeFileSync(join(dir,file),value,{flag:'wx'});chmodSync(join(dir,file),0o444);
  }
}


export function stageXProvider(dir){
  const id='lord-x';
  mkdirSync(dir,{mode:0o755});chmodSync(dir,0o755);
  for(const [file,value] of Object.entries({
    'openclaw.plugin.json':JSON.stringify({id,version:'1.0.0',name:'Lord X',
      contracts:{tools:['lord_x_search']},configSchema:{type:'object',additionalProperties:false,properties:{}}}),
    'package.json':JSON.stringify({name:id,version:'1.0.0',openclaw:{extensions:['./index.cjs']}}),
    'index.cjs':"module.exports={id:'lord-x',name:'Lord X',register:"+registerLordX.toString()+"}"
  })){
    writeFileSync(join(dir,file),value,{flag:'wx'});chmodSync(join(dir,file),0o444);
  }
}

export function configFor(token,hosts=[],repo,search=false,chat=false,dialog=false,xKey=null){
  ensure(/^[a-f0-9]{64}$/.test(token));
  const config=JSON.parse(readFileSync(join(src,'../openclaw.example.json')));
  ensure(Array.isArray(hosts)&&hosts.length<=8&&hosts.every(publicHost));
  if(hosts.length){
    config.browser.ssrfPolicy.allowedHostnames=[...new Set(hosts)];
    // A host grant only adds the browser to normal workspace access.
    // Do not eagerly load unrelated providers, channels or computer tools.
    config.plugins={allow:['browser','memory-core'],entries:{browser:{enabled:true}}};
  }
  config.models={mode:'replace',providers:{pilot:{baseUrl:'http://lord-agent-proxy:8080/v1',
    apiKey:token,api:'openai-completions',models:[{id:'lord-pilot',name:'Lord AI',input:['text'],contextWindow:64000,maxTokens:4096}]}}};
  // These paths live on the owner's state volume. Keep the original default
  // agent and its existing data, and let OpenClaw allocate each agentDir.
  const entries={platform:{workspace:'/home/node/.openclaw/workspace'}};
  for(const id of ['coding','marketing','research','data'])entries[id]={workspace:'/home/node/.openclaw/workspace-'+id};
  // The managed workspace has short identity, role and memory files.
  // Cap automatic bootstrap separately from deliberate file / memory reads.
  // Skills are resolved on explicit selection through skills.status and
  // skills.files.get. Do not send the full catalog on every inference.
  config.skills={limits:{maxSkillsInPrompt:0,maxSkillsPromptChars:0}};
  config.update={checkOnStart:false};
  // This is fresh 2026.12.17 config on every launch, never legacy tenant
  // config. Declare current model, skill tool and plugin policy semantics.
  // Otherwise startup rewrites the disposable file and expands allowlists
  // with the formerly built-in skill-workshop. State upgrades stay enabled.
  config.meta={migrations:{modelPolicyAllowlist:true,skillWorkshopPlugin:true,skillLibraryToolSplit:true}};
  config.agents={defaults:{contextInjection:'continuation-skip',
    // The pinned gateway migrates legacy thresholds on every fresh config.
    // Keep the current TTL and tool boundaries, let the runtime set thresholds.
    contextPruning:{mode:'cache-ttl',ttl:'5m',tools:{allow:['browser','web_fetch','web_search']},
      hardClear:{enabled:true,placeholder:'[Earlier tool output archived. Consult the source again if necessary.]'}},
    model:{primary:'pilot/lord-pilot'},bootstrapMaxChars:4000,bootstrapTotalMaxChars:12000},entries};
  if(dialog){
    ensure(!chat&&!search&&!repo&&!hosts.length);
    // Only the broker may address the internal dispatcher. Restrict the
    // normal roles to their original tools before enabling the RPC surface.
    for(const entry of Object.values(entries))entry.tools={allow:[...config.tools.allow]};
    config.tools.allow.push('sessions_spawn');
    config.gateway.tools={allow:['sessions_spawn']};
    config.tools.subagents={tools:{deny:['*']}};
    config.agents.defaults.subagents={allowAgents:[],requireAgentId:true,
      maxConcurrent:3,maxChildrenPerAgent:3,maxSpawnDepth:1,runTimeoutSeconds:90};
    entries.delegator={workspace:'/home/node/.openclaw/workspace-delegator',skills:[],
      contextInjection:'never',tools:{allow:['sessions_spawn']},
      subagents:{allowAgents:['research','coding','data','marketing']}};
    // Only a zero-grant workspace can host this internal, tool-free role.
    // Its provider alias can only cross the peer under a broker chat lease.
    config.models.providers.pilot.models.push({...config.models.providers.pilot.models[0],id:'lord-dialog'});
    entries.dialog={workspace:'/home/node/.openclaw/workspace-dialog',model:'pilot/lord-dialog',
      // Skip the native thinking-catalog probes for this proxy-only alias.
      // The peer strips generation options; OmniRoute chooses provider settings.
      thinkingDefault:'off',
      // The dialog role has no tools. Keep agent workspace instructions
      // and skill catalogs out of ordinary conversation turns.
      contextInjection:'never',skills:[],tools:{deny:['*']}};
  }
  if(chat){
    ensure((chat===true||chat==='scratch')&&!repo&&!search&&!hosts.length&&!dialog);
    // A single text role must not boot the unrestricted package catalogue.
    // Keep native memory support on older account threads. installTalk()
    // installs only the device provider if this is a voice request.
    config.plugins={allow:['memory-core']};
    config.browser.enabled=false;
    config.tools.allow=['session_status'];
    config.agents.entries={platform:entries.platform};
    if(chat==='scratch'){
      // Ephemeral writing and private turns have neither owner files nor
      // tools. Exclude the entire bootstrap and skill catalogue as well.
      config.plugins={enabled:false};
      Object.assign(entries.platform,{contextInjection:'never',skills:[],tools:{deny:['*']}});
      delete config.tools.allow;
      config.tools.deny=['*'];
    }
  }
  if(search){
    ensure(!repo&&!hosts.length&&!chat&&!dialog&&[true,'web','fetch','x'].includes(search));
    config.browser.enabled=false;
    config.tools.allow=[search==='fetch'?'web_fetch':search==='x'?'lord_x_search':'web_search'];
    config.tools.web={
      search:search===true||search==='web'?{enabled:true,provider:search===true?'lord-search':'lord-web',
        timeoutSeconds:14,cacheTtlMinutes:0}:{enabled:false},
      fetch:search==='fetch'?{enabled:true,readability:true,useTrustedEnvProxy:true,maxChars:9000,
        maxCharsCap:9000,maxResponseBytes:400000,maxRedirects:0,timeoutSeconds:12,cacheTtlMinutes:0,
        ssrfPolicy:{dangerouslyAllowPrivateNetwork:false}}:{enabled:false}
    };
    // web_fetch is a core tool. Keep the normal memory backend available
    // for read-only workspace inspection without loading a browser plugin.
    if(search==='fetch')config.plugins={allow:['memory-core']};
    if(search===true||search==='web'){
      const provider=config.tools.web.search.provider;
      config.plugins={allow:[provider],load:{paths:['/opt/lord/runtime/search']},entries:{[provider]:{enabled:true}}};
    }
    if(search==='x'){
      ensure(typeof xKey==='string'&&/^xai-[a-zA-Z0-9_-]{24,450}$/.test(xKey));
      config.agents.entries={research:entries.research};
      config.plugins={allow:['lord-x'],load:{paths:['/opt/lord/runtime/search']},entries:{'lord-x':{enabled:true}}};
    }
  }
  if(repo){
    ensure(/^[a-f0-9-]{36}$/.test(repo.job)&&Number.isSafeInteger(repo.attempt));
    config.tools.allow=['github__repository','mcp__github__repository','github_repository','repository'];
    config.mcp={servers:{github:{command:'node',args:['/opt/lord/native-github.mjs',repo.job,String(repo.attempt)],requestTimeoutMs:40000}}};
  }
  if(Object.keys(config.agents.entries).length>1){
    // Match OpenClaw's projection of the retired platform.default marker.
    // Single-agent gateways already have an unambiguous owner.
    config.agents.ownership='explicit';
    config.agents.defaults.systemAgent={agentId:'platform'};
    config.agents.defaults.authInheritance={agentId:'platform'};
    config.talk={agentId:'platform'};
  }
  return config;
}
export const policies={
  ...JSON.parse(readFileSync(join(src,'../policies.json'))),
  URLBlocklist:['*'],URLAllowlist:['https://*','about:blank'],
  ProxySettings:{ProxyMode:'fixed_servers',ProxyServer:'http://lord-browser-proxy:3128',ProxyBypassList:'<-loopback>'},
  DnsOverHttpsMode:'off',QuicAllowed:false,BackgroundModeEnabled:false,WebRtcIPHandling:'disable_non_proxied_udp',
  EncryptedClientHelloEnabled:false,ExtensionInstallBlocklist:['*'],DefaultNotificationsSetting:2,
  DiskCacheSize:67108864,DefaultPopupsSetting:2,TranslateEnabled:false
};
// The broker owns the only writable path. Bind the file read-only into
// the peer alone, never into the gateway. The pool serializes this owner's
// dispatches. A broken write causes teardown instead of a fallback to agent.
export function dialogLease(path){
  let active=false;
  return async(scope,run)=>{
    ensure(!active&&typeof scope==='string'&&valid(scope));
    active=true;
    try{
      writeFileSync(path,scope+':'+randomBytes(16).toString('hex'),{flag:'r+'});
      return await run();
    }finally{
      writeFileSync(path,'-'.repeat(97),{flag:'r+'});
      active=false;
    }
  };
}
// The pre-125 generated fields, for the isolated no-turn control only.
// The same reference recipe is exercised by the container test.
export function previousBootConfig(previous){
  delete previous.plugins.entries.browser;
  Object.assign(previous.agents.defaults.contextPruning,{keepLastAssistants:3,softTrimRatio:0.35,hardClearRatio:0.65,
    softTrim:{maxChars:3200,headChars:1800,tailChars:1200},
    hardClear:{enabled:true,placeholder:'[Earlier tool output archived. Consult the source again if necessary.]'}});
}
export function networkManager(docker,root,image){
  const links=join(root,'links');
  mkdirSync(links,{recursive:true,mode:0o700});
  const sockets=join(root,'../bridge');
  for(const dir of [links,sockets]){
    const st=statSync(dir);
    ensure(realpathSync(dir)===dir&&st.uid===process.getuid()&&st.isDirectory()&&!(st.mode&0o077)&&!/[,\r\n]/.test(dir));
  }
  const list=async(type,k='')=>(await docker([type,'ls',...(type==='container'?['-a']:[]),
      '--filter','label='+tag+(k?'='+k:''),'--format',type==='container'?'{{.Names}}':'{{.Name}}'])).split('\n').filter(Boolean);
  const inspect=async k=>JSON.parse(await docker(['network','inspect',bridge(k)]))[0];
  async function stop(k){
    ensure(valid(k));
    // The old tenant is stopped and its owner lock is still held. The two
    // label reads are independent. Removal must remain peer first.
    const [containers,networks]=await Promise.all([list('container',k),list('network',k)]);
    if(containers.includes(peer(k)))await docker(['rm','-f',peer(k)]);
    if(networks.includes(bridge(k)))await docker(['network','rm',bridge(k)]);
    rmSync(join(links,k),{recursive:true,force:true});
  }
  async function cleanup(){
    const keys=new Set([...await list('network'),...await list('container'),...readdirSync(links)]
      .map(n=>n.replace(/^lord-(net|netpeer)-/,'')));
    for(const k of keys)await stop(k);
  }
  async function prepare(k,role,hosts=[]){
    // The pool records omitted hosts as zero grants on a cold launch.
    ensure(valid(k)&&['agent','private'].includes(role));
    const agent=role==='agent';
    const dir=join(links,k);
    mkdirSync(dir,{mode:0o700});
    const file=f=>join(dir,f);
    const write=(f,data)=>{
      writeFileSync(file(f),typeof data==='string'?data:JSON.stringify(data),{mode:0o444,flag:'wx'});
      // Docker maps uid node to a subordinate uid. The parent stays private.
      chmodSync(file(f),0o444);
    };
    const bind=(f,dst)=>mount(file(f),dst);
    const socket=name=>{
      const path=join(sockets,name+'.sock');
      ensure(realpathSync(path)===path&&statSync(path).isSocket());
      return mount(path,'/run/'+name+'.sock');
    };
    const diagnostic=isDiagnostic(hosts);
    const previous=hosts===previousBoot;
    // Exercise the primary browser, memory, dialog and speech configuration
    // in a fresh container. No volume, relay, egress or caller-supplied grant.
    if(previous||hosts===currentBoot){ensure(agent);hosts=[]}
    const scratch=hosts?.scratch===true;
    if(scratch){
      const scoped=Object.hasOwn(hosts,'chat');
      ensure(agent&&Object.hasOwn(hosts,'scratch')&&Object.keys(hosts).length===(scoped?2:1)&&
        (!scoped||typeof hosts.chat==='string'&&valid(hosts.chat)));
      hosts=scoped?{chat:hosts.chat}:[];
    }
    const talk=hosts?.talk;
    if(talk){
      ensure(talk===true&&agent&&!hosts?.repository&&!hosts?.webSearch&&!hosts?.webTool);
      hosts=hosts.chat?{chat:hosts.chat}:[];
    }
    const chat=hosts?.chat,repo=hosts?.repository,search=hosts?.webSearch===true||hosts?.webTool;
    const lookup=search?researchNetwork(hosts):null;
    const xHash=search==='x'?hosts.queryHash:null;
    if(search==='x')ensure(valid(xHash));
    if(search){ensure(agent&&!repo&&!chat);hosts=[]}
    if(repo){ensure(role==='agent'&&!chat);hosts=[]}
    if(chat){ensure(role==='agent'&&/^[a-f0-9]{64}$/.test(chat));hosts=[]}
    const token=randomBytes(32).toString('hex');
    write('policies.json',policies);
    const dialog=agent&&!scratch&&!chat&&!repo&&!search&&Array.isArray(hosts)&&!hosts.length;
    if(dialog){
      write('dialog','-'.repeat(97));
      chmodSync(file('dialog'),0o644);
    }
    if(agent){
      write('model.token',token);
      const xKey=search==='x'?xCredential(k):null;
      const cfg=configFor(token,hosts,repo,search,scratch?'scratch':Boolean(chat),dialog,xKey);
      if(search==='x'){
        stageXProvider(file('search'));
        write('x-lease',{key:xKey,queryHash:xHash});
      }
      // A zero-grant workspace can preload the local speech provider. It
      // opens no microphone, session or relay until an authorised Talk open.
      if(dialog||talk){
        const owner=cfg.talk?.agentId;
        installTalk(file('talk'),cfg);
        if(owner)cfg.talk.agentId=owner;
        if(dialog){
          cfg.plugins.allow.push('browser','memory-core');
          cfg.plugins.entries.browser={enabled:true};
        }
      }
      if(talk){
        cfg.browser.enabled=false;
        cfg.tools.allow=['session_status'];
      }
      if(search===true||search==='web')stageSearchProvider(file('search'),search===true);
      if(previous)previousBootConfig(cfg);
      write('config.json',cfg);
    }
    await docker(['network','create','--internal','--driver','bridge','--label',tag+'='+k,
      '--opt',isolation+'=isolated',bridge(k)]);
    await docker(['run','-d','--name',peer(k),'--label',tag+'='+k,'--pull=never','--no-healthcheck',
      '--user','node','--read-only','--cap-drop=ALL','--security-opt=no-new-privileges','--log-driver=none',
      '--network',bridge(k),'--dns','127.0.0.1','--sysctl','net.ipv4.ip_unprivileged_port_start=0',
      '--pids-limit=64','--cpus=0.4','--memory=128m','--memory-swap=128m',
      ...(diagnostic?[
        // This closed peer has no relay or egress socket. It serves the
        // same fixed synthetic response exercised by the sealed CI test.
        ...mount(join(src,'../pilot/peer.mjs'),'/run/peer.mjs'),...bind('model.token','/run/model.token'),
        '--entrypoint','node',image,'--input-type=module','-e',
        "import {modelPeer} from '/run/peer.mjs';import {readFileSync} from 'node:fs';"+
        "await modelPeer({ip:'0.0.0.0',port:8080,token:readFileSync('/run/model.token','utf8')});"
      ]:[
        ...mount(join(src,'peer.mjs'),'/run/live.mjs'),...socket('egress'),
        ...(agent?[...mount(join(src,'../pilot/peer.mjs'),'/run/peer.mjs'),...bind('model.token','/run/model.token'),...socket('model')]:[]),
        ...(agent?['--env','LORD_PEER_OWNER='+k]:[]),
        ...(lookup?.peer||[]),
        ...(chat?['--env','LORD_PEER_CHAT='+chat]:[]),
        ...(dialog?[...bind('dialog','/run/dialog'),'--env','LORD_PEER_DIALOG=1']:[]),
        '--entrypoint','node',image,'/run/live.mjs',role
      ])]);
    const n=await inspect(k);
    verifyBridge(n,k);
    const ip=Object.values(n.Containers)[0].IPv4Address.split('/')[0];
    ensure(isIPv4(ip));
    write('resolv.conf','nameserver '+ip+'\noptions attempts:2 timeout:3\n');
    for(let i=0;i<15;i++){
      try{
        await docker(['exec',peer(k),'bash','-c',diagnostic?'exec 3<>/dev/tcp/127.0.0.1/8080':'exec 3<>/dev/tcp/127.0.0.1/3128']);
        return {network:bridge(k),talk:Boolean(talk||dialog),...([true,'web','x'].includes(search)?{search:true}:{}),config:file('config.json'),...(dialog?{dialog:dialogLease(file('dialog'))}:{}),flags:[
          '--add-host','lord-browser-proxy:'+ip,...(agent?['--add-host','lord-agent-proxy:'+ip]:['--no-healthcheck']),
          ...(lookup?.tenant||[]),...([true,'web','x'].includes(search)?bind('search','/opt/lord/search'):[]),
          ...(search==='x'?bind('x-lease','/run/lord-x-lease'):[]),
          ...(talk||dialog?bind('talk','/opt/lord/talk'):[]),
          ...(repo?mount(join(src,'../native-github.mjs'),'/opt/lord/native-github.mjs'):[]),
          ...bind('resolv.conf','/etc/resolv.conf'),...bind('policies.json','/etc/chromium/policies/managed/lord.json')]};
      }catch{await sleep(150)}
    }
    throw Error('Workspace proxy unavailable');
  }
  return {prepare,stop,cleanup,verify:async k=>verifyBridge(await inspect(k),k,true)};
}
