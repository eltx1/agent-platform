// Disposable live OpenClaw acceptance. Only the host contacts the fixed model endpoint.
import {spawn,execFileSync} from 'node:child_process';
import {createHash,randomUUID,randomBytes} from 'node:crypto';
import {readFileSync,statSync,writeFileSync,mkdtempSync,unlinkSync,rmdirSync} from 'node:fs';
import {createInterface} from 'node:readline';
import assert from 'node:assert/strict';
import {freemem} from 'node:os';
const models={ultra:'nvidia/nvidia/nemotron-3-ultra-550b-a55b',qwen:'nvidia/qwen/qwen4-35b-a3b',agent:'agent'};
const url=process.env.CHAT_GATEWAY_URL,key=process.env.CHAT_GATEWAY_KEY;
assert(/^http:\/\/127\.0\.0\.1:24128\/(api\/)?v1\/chat\/completions$/.test(url)&&key);
const uid=execFileSync('id',['-u','agent-tenant'],{encoding:'utf8'}).trim();
const root='/run/user/'+uid+'/docker.sock';
assert(statSync(root).isSocket()&&statSync(root).uid===+uid);
const base=['-n','-u','agent-tenant','-H','env','DOCKER_HOST=unix://'+root,'docker'];
const clean={PATH:'/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin'};
function docker(...args){return execFileSync('sudo',[...base,...args],{env:clean,encoding:'utf8',timeout:18000,stdio:['ignore','pipe','pipe']}).trim()}
const image='lord-tenant:2026.12.17';
const policy='/opt/agent-platform/tenant-pilot/browser.json';
assert.equal(createHash('sha256').update(readFileSync(policy)).digest('hex'),'cc3e61cabda6bbc1e53e54d27ba4d55a9d3be829b6dd1a596f4a7b31b1cc7849');
const sec=JSON.parse(readFileSync(policy));
sec.syscalls.push({names:['chroot'],action:'SCMP_ACT_ALLOW'},{names:['clone3'],action:'SCMP_ACT_ERRNO',errnoRet:38});
assert(docker('info','--format','{{json .SecurityOptions}}').includes('name=rootless'));
const digest=docker('image','inspect','--format','{{.Id}} {{with index .Config "Volumes"}}{{len .}}{{else}}0{{end}}',image);
assert(/^sha256:[a-f0-9]{64} 0$/.test(digest));
const common=['run','--rm','--pull=never','--network=none','--no-healthcheck','--log-driver=none','--cap-drop=ALL','--security-opt=no-new-privileges','--user=node','--entrypoint=node'];
async function inside(){
 const fs=require('node:fs'),http=require('node:http'),cp=require('node:child_process'),rl=require('node:readline');
 const sleep=ms=>new Promise(r=>setTimeout(r,ms)),rnd=()=>crypto.randomUUID().split('-')[0];
 const send=o=>console.log(JSON.stringify(o)),log=(...args)=>send({log:args});
 const dir='/home/node/.openclaw/workspace-',entries={};
 for(const role of ['platform','research','coding','data']){
   fs.mkdirSync(dir+role,{recursive:true});
   entries[role]={workspace:dir+role,thinkingDefault:'off',tools:{allow:role==='research'?['browser']:role==='coding'?['read','write']:['session_status']}};
 }
 const cfg={
  "gateway": {
    "mode": "local", "auth": {"mode":"token"},
    "controlUi": {"enabled":false},
    "http": {"endpoints":{"chatCompletions":{"enabled":true}}}
  },
  "tools": {
    "allow":["session_status","browser"],
    "toolSearch":false,
    "codeMode":false
  },
  "browser": {
    "enabled":true,
    "defaultProfile":"openclaw",
    "headless":false,
    "noSandbox":false,
    "evaluateEnabled":false,
    "executablePath":"/usr/local/bin/browser.sh",
    "ssrfPolicy":{"dangerouslyAllowPrivateNetwork":false}
  }
};
 cfg.browser.ssrfPolicy.allowedHostnames=['127.0.0.1'];
 cfg.tools.allow=['read','write','browser','session_status'];cfg.tools.fs={workspaceOnly:true};
 cfg.plugins={allow:['browser','memory-core']};cfg.skills={limits:{maxSkillsInPrompt:0,maxSkillsPromptChars:0}};
 cfg.update={checkOnStart:false};
 cfg.meta={migrations:{modelPolicyAllowlist:true,skillWorkshopPlugin:true,skillLibraryToolSplit:true}};
 cfg.models={mode:'replace',providers:{pilot:{baseUrl:'http://127.0.0.1:8080/v1',apiKey:rnd(),api:'openai-completions',models:[{id:'lord-pilot',name:'Lord AI',input:['text'],contextWindow:64000,maxTokens:4096}]}}};
 cfg.agents={defaults:{contextInjection:'continuation-skip',model:{primary:'pilot/lord-pilot'},bootstrapMaxChars:4000,bootstrapTotalMaxChars:12000},entries};
 process.env.OPENCLAW_GATEWAY_TOKEN=rnd()+rnd()+rnd()+rnd();
 fs.writeFileSync(process.env.OPENCLAW_CONFIG_PATH,JSON.stringify(cfg),{mode:384});
 fs.mkdirSync('/tmp/.X11-unix',{recursive:true});fs.chmodSync('/tmp/.X11-unix',0o1777);
 cp.spawn('/usr/bin/Xvfb',[':91','-screen','0','1280x800x24','-nolisten','tcp'],{stdio:'ignore'});
 const tags=[rnd(),rnd()],seen=new Set(),hits=new Set(),pending=new Map();
 const rows=[['A',1200,32],['B',550,50],['A',1200,32],['D',750,18],['Z',0,3],['C',820,40]];
 const omit='B',expected=rows[0][1]-32+750-18+820-40;
 fs.writeFileSync(dir+'coding/spec.txt','Export function reconcile(rows, blocked) from reconcile.mjs. Each row is [id,gross,fee] in integer cents. Keep first VALID occurrence per ID. Ignore invalid or blocked entries before marking IDs seen. Require nonempty string ID, safe integer gross>0 and fee>=0 not exceeding gross. Skip blocked IDs (array of strings), malformed rows and duplicates. Return {net, ids} where net is sum of gross minus fees, ids sorted ascending. No imports or side effects.');
 http.createServer((req,res)=>{
  const path=req.url,i=path.endsWith('orders')?0:1;
  res.setHeader('Content-Type','text/html; charset=utf-8');
  if(['/orders','/holds'].includes(path)){hits.add(i);return res.end('<h1>'+path+'</h1><button onclick="fetch(\'/show'+path+'\').then(r=>r.text()).then(s=>document.querySelector(\'pre\').textContent=s)">Reveal</button><pre>Locked</pre>')}
  if(['/show/orders','/show/holds'].includes(path)){seen.add(i);return res.end(JSON.stringify({receipt:tags[i],data:i===0?rows:[omit]}))}
  res.writeHead(404).end();
 }).listen(8888,'127.0.0.1');
 const input=rl.createInterface({input:process.stdin});
 input.on('line',line=>{const r=JSON.parse(line);pending.get(r.id)?.(r);pending.delete(r.id)});
 const calls=[],tabIds=new Set();let seq=0;
 http.createServer(async(req,res)=>{
  if(req.url!=='/v1/chat/completions'||req.method!=='POST')return res.writeHead(404).end();
  let raw='';for await(const buf of req){raw+=buf;if(raw.length>1000000)return res.writeHead(413).end()}
  const body=JSON.parse(raw),id=++seq;
  for(const m of body.messages.filter(m=>m.role==='tool')){
   for(const match of JSON.stringify(m.content).replaceAll('\\','').matchAll(/"targetId"\s*:\s*"([A-Za-z0-9_-]{6,96})"/g))tabIds.add(match[1]);
  }
  const answer=new Promise(resolve=>pending.set(id,resolve));send({id,body});
  const {message,usage}=await answer;
  if(!message)return res.writeHead(400).end();
  for(const call of message.tool_calls||[]){
    let action='';try{action=JSON.parse(call.function.arguments).action||''}catch{}
    calls.push(call.function.name+':'+action);
  }
  const common={id:'chatcmpl-'+rnd(),created:Math.floor(Date.now()/1000),model:'lord-pilot'};
  const reason=message.tool_calls?.length?'tool_calls':'stop';
  if(!body.stream)return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({...common,object:'chat.completion',choices:[{index:0,message,finish_reason:reason}],usage}));
  message.tool_calls?.forEach((t,i)=>t.index=i);
  const frame=(delta,finish_reason)=>'data: '+JSON.stringify({...common,object:'chat.completion.chunk',choices:[{index:0,delta,finish_reason}],...(finish_reason?{usage}:{})})+'\n\n';
  res.writeHead(200,{'Content-Type':'text/event-stream'}).end(frame(message,null)+frame({},reason)+'data: [DONE]\n\n');
 }).listen(8080,'127.0.0.1');
 const gateway=cp.spawn(process.execPath,['dist/index.js','gateway','--bind','loopback','--port','18789'],{stdio:['ignore','ignore','pipe']});
 gateway.stderr.on('data',buf=>{const m=buf.toString().match(/invalid config|unrecognized key|failed before reply|refused|not allowed|out of memory|config invalid|timed out|sandbox unavailable/ig);if(m)log('gateway',m[0])});
 gateway.on('exit',code=>{log('gateway exit',code);process.exit(3)});
 const origin='http://127.0.0.1:18789';
 for(let n=0;n<95;n++){try{if((await fetch(origin+'/health')).ok)break}catch{}await sleep(1000)}
 log('OpenClaw ready');
 async function ask(role,content){
  const t=Date.now();
  const r=await fetch(origin+'/v1/chat/completions',{method:'POST',headers:{Authorization:'Bearer '+process.env.OPENCLAW_GATEWAY_TOKEN,'Content-Type':'application/json'},body:JSON.stringify({model:'openclaw/'+role,user:rnd(),stream:false,messages:[{role:'user',content}]}),signal:AbortSignal.timeout(330000)});
  if(!r.ok){log(role,'HTTP',r.status);return ''}
  const text=(await r.json()).choices[0].message.content||'';
  log(role,Date.now()-t,text.slice(0,220));return text;
 }
 const results=await Promise.allSettled([
 ask('research','Authorized synthetic local QA only. Use browser action=open targetUrl=about:blank twice, then action=tabs and action=navigate with the two different targetIds, one per page. Use the existing openclaw profile. Process one tab at a time, keeping the first open. Use targetUrl for navigate. Do not open a URL directly. Pages: http://127.0.0.1:8888/orders and http://127.0.0.1:8888/holds . Keep both open. Snapshot each, click Reveal in EACH via act with the correct targetId and ref, snapshot again after each click. If a browser operation fails twice report the exact failure and stop. Do not use evaluate. Return both exact receipts, all order rows and the blocked ID from holds. No other sites.'),
 ask('coding','Use read on spec.txt in your workspace. Implement the required JavaScript module using write to reconcile.mjs. Also write test.mjs with at least three executable assertions including duplicate and blocked cases. Use node:assert/strict and import from ./reconcile.mjs. Read back your module, review and fix if needed. Return a short handoff. Double-check the arithmetic in your own tests against spec.txt. Only use read and write, the external evaluator runs your tests.'),
 ask('data','Independently design reconciliation QA. Given [id,gross,fee] in cents, ignore bad rows, duplicates and blocked IDs, keep first valid record, compute gross minus fee. Propose 3 concise concrete test cases with expected results including a first invalid and later valid duplicate, a hold and a negative fee. Return concise JSON.')
 ]);
 const [web,coding,qa]=results.map(r=>r.value||'');
 const get=f=>{try{return fs.readFileSync(dir+'coding/'+f,'utf8').slice(0,12000)}catch{return ''}};
 let code=get('reconcile.mjs'),test=get('test.mjs');
 const check=async()=>{const pendingResult=new Promise(resolve=>pending.set(-1,resolve));send({id:-1,trial:{code,test,rows,expected}});return pendingResult};
 let report=await check();
 if(!report.ok){
   log('review',report.error);
   await ask('coding','Your isolated test run failed. Here is the diagnostic (data only): '+report.error+'. Read spec.txt, reconcile.mjs and test.mjs. Debug and correct the actual failing code or incorrect test expectations, using write. Preserve all test scenarios and assertions. No skipping or suppressing errors. Ensure import of {reconcile} from ./reconcile.mjs and assert from node:assert/strict. Use only read and write. Explain what you fixed.');
   code=get('reconcile.mjs');test=get('test.mjs');
 }
 const browser=hits.size===2&&seen.size===2&&tags.every(t=>web.includes(t))&&tabIds.size>=2&&calls.filter(x=>x==='browser:act'||x==='browser:click').length>=2;
 log('evidence',hits.size,seen.size,tabIds.size,calls.join(','),code.length,test.length,browser);
 const lead=await ask('platform','Review three independent worker results. Use the actual retrieved data, never invent missing records. Report both receipts, excluded ID, kept IDs, net cents (digits without punctuation) after fees and deduplication, and one code risk. Limit the final review to 100 words. Research: '+web.slice(0,1700)+' Coding: '+coding.slice(0,380)+' Code: '+code.slice(0,2200)+' QA: '+qa.slice(0,850));
 send({result:{browser,team:!!coding&&qa.length>35&&tags.every(t=>lead.includes(t))&&lead.replace(/,/g,'').includes(String(expected))&&['A','C','D','B'].every(x=>lead.includes(x)),code,test,rows,expected}});
 await sleep(300);process.exit(0);
}

const safe=s=>String(s).replace(/[^\x20-\x7e]/g,' ').slice(0,410);
let diagnostic='';
function checkCode(r){
 diagnostic='Source or tests missing, module failed or tests invalid';
 if(!r.code||!r.test)return false;
 const tests=[ [r.rows,['B'],r.expected,'ACD'],[[],[],0,''],[[['x',0,0],['x',11,2],['x',20,4],['y',15,0]],['y'],9,'x'],[[null,[],['',5,1],['g',4,-1],['t',1,2],['a',1.5,0],['s',5,5]],[],0,'s']];
 for(let i=0;i<10;i++){const p=10+Math.floor(Math.random()*5000);tests.push([[['z',p,1],['a',5,2],['z',2,0],['w',p,3]],['w'],p+2,'az'])}
 const js="const fs=require('node:fs');fs.writeFileSync('/tmp/reconcile.mjs',"+JSON.stringify(r.code)+");fs.writeFileSync('/tmp/test.mjs',"+JSON.stringify(r.test)+");(async()=>{try{await import('/tmp/test.mjs');console.log('SELF_OK')}catch(e){console.log('SELF_FAIL',JSON.stringify([e.name,e.message.slice(0,330),e.stack.split('\\n').find(x=>x.includes('test.mjs'))]))}const m=await import('/tmp/reconcile.mjs');console.log(JSON.stringify("+JSON.stringify(tests.map(t=>t.slice(0,2)))+".map(x=>m.reconcile(...x))))})()";
 try{
 const out=docker(...common,'--read-only','--tmpfs','/tmp:rw,nosuid,nodev,size=8m,mode=1777','--pids-limit=32','--cpus=0.5','--memory=192m',digest.split(' ')[0],'-e',js);
 const self=out.split('\n').includes('SELF_OK');console.log('self tests',self);const result=JSON.parse(out.split('\n').at(-1));
 const count=tests.filter((t,i)=>result[i]?.net===t[2]&&result[i]?.ids?.join('')===t[3]).length;
 const n=(r.test.match(/\bassert(?:\.|\()/g)||[]).length;
 diagnostic=!self?safe(out.split('\n').find(l=>l.startsWith('SELF_FAIL'))):n<3?'Use at least 3 explicit assert statements':count+' of 14 independent tests passed; review malformed records and duplicates';
 console.log('independent checks',count,'/',tests.length,'assertions',n);return self&&count===tests.length&&n>=3;
 }catch{console.log('module or self-tests failed');return false}
}
async function run(which){
 assert(Object.hasOwn(models,which));
 const memory=Number(readFileSync('/proc/meminfo','utf8').match(/MemAvailable:\s+(\d+)/)[1]);
 console.log(which,'available MiB',Math.floor(memory/1024));assert(memory>3600*1024);
 const nonce=randomUUID(),name='lord-accept-'+nonce;
 const folder=mkdtempSync('/tmp/lord-qa-'),file=folder+'/browser.json';
 const fs=await import('node:fs');fs.chmodSync(folder,0o755);writeFileSync(file,JSON.stringify(sec),{mode:0o644});
 const child=spawn('sudo',[...base,...common,'--name',name,'--label','lord.qa='+nonce,'-i','--init','--security-opt=seccomp='+file,'--shm-size=384m','--memory=2560m','--memory-swap=2560m','--cpus=2','--pids-limit=256','--tmpfs','/tmp:rw,nosuid,nodev,size=256m,mode=1777','-e','DISPLAY=:91','-e','OPENCLAW_STATE_DIR=/home/node/.openclaw','-e','OPENCLAW_CONFIG_PATH=/opt/lord/runtime/openclaw.json','-e','OPENCLAW_DISABLE_BONJOUR=1',digest.split(' ')[0],'-e','setTimeout(()=>process.exit(7),550000);('+inside.toString()+')().catch(e=>{console.error(e.name,e.code);process.exit(8)})'],{env:clean});
 const ended=new Promise(resolve=>child.on('close',resolve));
 child.stderr.on('data',d=>console.log('diag',safe(d)));
 child.stdin.on('error',()=>{});
 let result,count=0,tokens=0,errors=0,active=0,peak=0;
 const lines=createInterface({input:child.stdout});
 lines.on('line',async line=>{
   if(line.length>1100000)return;
   let r;try{r=JSON.parse(line)}catch{return}
   if(r.log)return console.log(which,...r.log.map(safe));
   if(r.result){result=r.result;return}
   if(r.trial&&r.id===-1){const ok=checkCode(r.trial);child.stdin.write(JSON.stringify({id:-1,ok,error:ok?'':diagnostic})+'\n');return}
   if(!r.body||!Number.isInteger(r.id))return;
   const {id,body}=r,t=Date.now();active++;peak=Math.max(peak,active);
   try{
    assert(++count<=35&&tokens<290000);
    const {messages,tools}=body;
    const last=messages.findLast(m=>m.role==='tool');
    if(last)console.log('tool receipt',id,safe(JSON.stringify(last.content)).slice(0,JSON.stringify(last.content).includes('error')?385:110));
    const resp=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},redirect:'error',signal:AbortSignal.timeout(90000),body:JSON.stringify({model:models[which],stream:false,messages,...(tools?.length?{tools}:{}),max_tokens:3000,temperature:0.15})});
    if(!resp.ok)throw Error('HTTP '+resp.status);
    const {model,choices,usage}=await resp.json();
    console.log(which,id,safe(model),Date.now()-t,choices?.[0]?.finish_reason,usage?.total_tokens);
    if(which!=='agent')assert(typeof model==='string'&&model.toLowerCase().endsWith(models[which].split('/').at(-1)));
    const message=choices[0].message;tokens+=usage?.total_tokens||0;
    child.stdin.write(JSON.stringify({id,message:{role:'assistant',content:message.content||'',...(message.tool_calls?.length?{tool_calls:message.tool_calls}:{})},usage})+'\n');
   }catch(e){errors++;console.log('error',id,e.name,/^HTTP \d+$/.test(e.message)?e.message:'unverified');child.stdin.write(JSON.stringify({id})+'\n')}
   finally{active--}
 });
 const exit=await ended;
 assert.equal(docker('ps','-aq','--filter','label=lord.qa='+nonce),'');
 unlinkSync(file);rmdirSync(folder);
 const code=result?checkCode(result):false;
 const ok=exit===0&&result?.browser&&result?.team&&code&&errors===0&&peak>=2;
 console.log('FINAL',which,{exit,requests:count,tokens,errors,peak,browser:result?.browser,team:result?.team,code,ok,removed:true});
 if(!ok)process.exitCode=1;
}
for(const which of process.argv.slice(2))await run(which);
