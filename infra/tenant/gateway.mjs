import {spawn} from 'node:child_process';
import {createHmac,randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';

// Chromium's accessibility tree may return deep header links after a
// shallower article. Match by backend node and restore document order.
export function pageOutline(nodes,doc,strings,visible){
  const tree=doc.nodes;
  const order=new Map(tree.backendNodeId.map((id,index)=>[id,index]));
  const primary=tree.nodeName.findIndex(n=>strings[n]==='H1');
  const records=[];
  for(const n of nodes){
    const role=n.role?.value;
    if(n.ignored||!['heading','link','StaticText'].includes(role)||typeof n.name?.value!=='string')continue;
    const label=n.name.value.replace(/\s+/g,' ').trim();
    if(!label)continue;
    const pos=order.get(n.backendDOMNodeId);
    if(pos===undefined)continue;
    let area='content',nav=false,form=false;
    for(let p=pos;p>=0;p=tree.parentIndex[p]){
      const tag=strings[tree.nodeName[p]],attrs=tree.attributes?.[p]||[];
      if(['INPUT','TEXTAREA','SELECT','NOSCRIPT','SCRIPT','STYLE'].includes(tag)){form=true;break}
      if(tag==='NAV')nav=true;
      if(tag==='FOOTER')area='footer';
      if(tag==='HEADER'&&(primary<0||pos<primary))area='header';
      for(let a=0;a<attrs.length;a+=2){
        if(strings[attrs[a]]!=='role')continue;
        const value=strings[attrs[a+1]];
        if(value==='navigation')nav=true;
        if(value==='banner')area='header';
        if(value==='contentinfo')area='footer';
      }
    }
    if(form)continue;
    if(role==='link'&&area!=='footer'){
      if(area==='header'||(primary>0&&pos<primary))area='header';
      else if(nav)area='navigation';
    }
    records.push({role,label,pos,area});
  }
  records.sort((a,b)=>a.pos-b.pos);
  const top=records.filter(v=>v.area==='header'&&v.role==='link').map(v=>v.label.slice(0,180)).slice(0,40);
  const headings=records.filter(v=>v.role==='heading');
  const first=headings.find(h=>h.pos===primary)||headings[0];
  const result=[];
  const title=strings[doc.title]?.trim();
  if(title)result.push('Page title: '+title.slice(0,400));
  if(first)result.push('Main heading: '+first.label.slice(0,400));
  if(top.length)result.push('Top navigation links in order: '+JSON.stringify(top));
  for(const [area,group] of [['header','Header'],['content','Main content'],['navigation','Other navigation'],['footer','Footer']]){
    const items=records.filter(v=>v.area===area&&v.role!=='StaticText').map(v=>v.role+': '+v.label);
    if(items.length)result.push(group+' (document order)\n'+items.join('\n').slice(0,area==='content'?4200:1750));
  }
  const body=visible||records.filter(r=>r.role==='StaticText').map(v=>v.label).join(' ');
  if(!body&&!first&&!top.length)throw Error('Empty page');
  return (result.join('\n').slice(0,10000)+'\nRendered page text\n'+body).slice(0,20000);
}

// Executed in this owner's agent container. Use an ephemeral browser profile
// without account cookies, a private pipe (no listening port) and the same
// managed Chromium egress policy. Never evaluate page-provided JavaScript.
async function readVisible(format){
  let phase='policy';
  try{
    const {spawn}=require('node:child_process'),fs=require('node:fs');
    const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
    const chunks=[];for await(const buf of process.stdin)chunks.push(buf);
    const {url}=JSON.parse(Buffer.concat(chunks)),target=new URL(url);
    if(target.protocol!=='https:'||target.username||target.password||target.search||target.hash||target.port)throw Error();
    const policy=JSON.parse(fs.readFileSync('/etc/chromium/policies/managed/lord.json','utf8'));
    if(policy.ProxySettings?.ProxyServer!=='http://lord-browser-proxy:3128'||policy.ProxySettings.ProxyMode!=='fixed_servers')throw Error();
    const home=fs.mkdtempSync('/tmp/lord-public-');
    phase='launch';
    const chrome=spawn('/usr/bin/chromium',['--remote-debugging-pipe','--user-data-dir='+home+'/profile',
      '--no-first-run','--no-default-browser-check','--disable-background-networking','--disable-sync',
      '--disable-extensions','--disable-component-update','--disable-default-apps','--window-size=1280,800','about:blank'],{
      env:{PATH:'/usr/bin:/bin',DISPLAY:':91',HOME:home,LANG:'C.UTF-8'},stdio:['ignore','ignore','ignore','pipe','pipe']});
    const stopped=new Promise(resolve=>chrome.on('exit',resolve).on('error',resolve));
    const inflight=new Map();
    let id=0,raw=Buffer.alloc(0),sessionId,started=false,loaded=false,status=0,received=0;
    const abort=()=>{for(const p of inflight.values())p.reject(Error());inflight.clear();chrome.kill('SIGKILL')};
    const timer=setTimeout(abort,26000);
    const send=(method,params={},session=sessionId)=>new Promise((resolve,reject)=>{
      const n=++id;
      if(n>240||chrome.exitCode!==null||chrome.signalCode!==null)return reject(Error());
      inflight.set(n,{resolve,reject});
      chrome.stdio[3].write(JSON.stringify({id:n,method,params,sessionId:session||undefined})+'\0');
    });
    chrome.stdio[3].on('error',abort);
    chrome.stdio[4].on('error',abort).on('end',abort).on('data',chunk=>{
      try{
        if((received+=chunk.length)>12582912)throw Error();
        raw=Buffer.concat([raw,chunk]);
        for(let at;(at=raw.indexOf(0))!==-1;){
          const packet=JSON.parse(raw.subarray(0,at));raw=raw.subarray(at+1);
          if(packet.id){
            const p=inflight.get(packet.id);inflight.delete(packet.id);
            if(p)packet.error?p.reject(Error()):p.resolve(packet.result);
          }else if(packet.sessionId===sessionId&&sessionId){
            if(packet.method==='Fetch.requestPaused'){
              const {requestId,request,resourceType,redirectedRequestId}=packet.params;
              const document=resourceType==='Document';
              const allowed=request.method==='GET'&&!redirectedRequestId&&
                (document?(!started&&request.url===url):(['Image','Stylesheet','Font'].includes(resourceType)&&new URL(request.url).origin===target.origin));
              if(document&&allowed)started=true;
              (allowed?send('Fetch.continueRequest',{requestId}):send('Fetch.failRequest',{requestId,errorReason:'BlockedByClient'})).catch(abort);
            }
            if(packet.method==='Network.responseReceived'&&packet.params.type==='Document'&&packet.params.response.url===url)status=packet.params.response.status;
            if(packet.method==='Page.loadEventFired'&&started)loaded=true;
          }
        }
      }catch{abort()}
    });
    try{
      const {targetId}=await send('Target.createTarget',{url:'about:blank'});
      phase='tab';
      ({sessionId}=await send('Target.attachToTarget',{targetId,flatten:true}));
      await send('Target.activateTarget',{targetId},null);
      await send('Page.enable');
      await send('Network.enable',{maxTotalBufferSize:0,maxResourceBufferSize:0});
      await send('Emulation.setScriptExecutionDisabled',{value:true});
      await send('Browser.setDownloadBehavior',{behavior:'deny'},null);
      await send('Fetch.enable',{patterns:[{urlPattern:'*'}]});
      phase='navigate';
      const nav=await send('Page.navigate',{url});
      if(nav.errorText||nav.isDownload||!started)throw Error();
      phase='load';
      for(let i=0;!loaded&&i<90;i++)await wait(125);
      if(!loaded)throw Error();
      phase='status';
      if(status<200||status>=300)throw Error();
      phase='origin';
      const checkPage=async()=>{
        const {frameTree:{frame}}=await send('Page.getFrameTree');
        if(frame.unreachableUrl||frame.id!==nav.frameId||frame.url!==url||!['text/html','application/xhtml+xml','text/plain'].includes(frame.mimeType))throw Error();
      };
      await checkPage();
      phase='text';
      await wait(500);
      const {nodes}=await send('Accessibility.getFullAXTree',{frameId:nav.frameId});
      // Rendered layout includes text whose accessible name is missing or
      // split over nodes. Never walk a child document or include form values.
      const {strings,documents}=await send('DOMSnapshot.captureSnapshot',{computedStyles:[]});
      const doc=documents.find(d=>strings[d.frameId]===nav.frameId&&strings[d.documentURL]===url);
      if(!doc)throw Error();
      const visible=doc.layout.text.flatMap((t,i)=>{
        const node=doc.layout.nodeIndex[i];
        if(t<0||doc.nodes.nodeType[node]!==3)return [];
        for(let p=doc.nodes.parentIndex[node];p>=0;p=doc.nodes.parentIndex[p]){
          if(['INPUT','TEXTAREA','SELECT','NOSCRIPT','SCRIPT','STYLE'].includes(strings[doc.nodes.nodeName[p]]))return [];
        }
        return [strings[t]];
      }).join(' ').replace(/\s+/g,' ').trim();
      const text=format(nodes,doc,strings,visible);
      await wait(2400);
      await checkPage();
      process.stdout.write(JSON.stringify(text));phase='clean';
    }finally{
      clearTimeout(timer);
      chrome.kill('SIGTERM');await Promise.race([stopped,wait(1100)]);
      if(chrome.exitCode===null&&chrome.signalCode===null)chrome.kill('SIGKILL');
      fs.rmSync(home,{recursive:true,force:true,maxRetries:2});
    }
  }catch{if(phase!=='clean')process.stdout.write(JSON.stringify({failed:phase}))}
}
async function readPage(k,{job,ar}){
  const ask=async values=>{
    const body=JSON.stringify({owner:k,job,at:Date.now(),nonce:randomUUID(),...values});
    const signature=createHmac('sha256',process.env.LORD_TENANT_KEY).update('lord-reader/1\n'+body).digest('hex');
    const reply=await fetch('http://127.0.0.1:24417/_local/agent-policy',{method:'POST',body,redirect:'error',
      headers:{'x-lord-reader':'1','x-lord-signature':signature},signal:AbortSignal.timeout(5000)});
    if(!reply.ok)throw Error();
    return reply.json();
  };
  let phase='review';
  try{
    const {ticket}=await ask({action:'begin'});
    let step;
    const until=Date.now()+45000;
    do{
      await delay(850);
      step=await ask({action:'permit',ticket});
    }while(step.waiting&&Date.now()<until);
    if(!step.url)return ar?'اترفضت خطوة المتصفح أو انتهت المهلة. الخطوة ما اتنفذتش.':'The browser step was declined or expired. No page was opened.';
    phase='read';
    const text=await callGateway(k,{url:step.url},true);
    phase='snapshot';
    if(!(await ask({action:'snapshot',ticket,text})).ok)throw Error();
    return null;
  }catch{
    console.warn('lord-page '+phase);
    return ar?'تعذر التحقق من الصفحة. لم تتم قراءة تبويب آخر.':'I could not verify that page. No other tab was read.';
  }
}


// No published gateway port. Use an internal loopback request with data on
// stdin so task text and the gateway credential cannot enter process arguments.
// v2026.12.6 /healthz reports liveness even during chat startup.
// /readyz distinguishes a blocked core from an optional channel outage.
export function readyForDispatch(status,data){
  if(status===200)return data?.ready===true&&data.coreReady!==false;
  return status===503&&data?.ready===false&&data.coreReady===true;
}
// The same strict parser handles fragmented UTF-8 and SSE, and rejects
// interrupted replies. Only visible assistant text leaves the container.
export async function readNative(response,onDelta){
  const MAX_ANSWER_CHARS=64000,MAX_WIRE_BYTES=2097152;
function addAnswer(result,chunk,onDelta){
  if(typeof chunk!=='string'||!chunk)return;
  if(result.answer.length+chunk.length>MAX_ANSWER_CHARS)throw Error('response');
  result.answer+=chunk;
  onDelta(chunk);
}
function consumeFrame(frame,result,onDelta){
  const raw=frame.split(/\r?\n/).filter(x=>x.startsWith('data:')).map(x=>x.slice(5).replace(/^ /,'')).join('\n');
  if(!raw)return false;
  if(raw==='[DONE]')return true;
  const body=JSON.parse(raw);
  if(body.error)throw Error('response');
  if(body.usage)result.usage=body.usage;
  const choice=body.choices?.[0];
  if(!choice)return false; // Valid usage-only or keepalive event.
  addAnswer(result,choice.delta?.content,onDelta);
  if(typeof choice.finish_reason==='string')result.reason=choice.finish_reason;
  return false;
}
async function readChatAnswer(response,onDelta=()=>{}){
  if(!response.body)throw Error('response');
  const stream=/^text\/event-stream\b/i.test(response.headers.get('content-type')||'');
  const reader=response.body.getReader();
  const decoder=new TextDecoder('utf-8',{fatal:true});
  const result={answer:'',reason:null};
  let buffer='',bytes=0,doneMarker=false;
  try {
    while(!doneMarker){
      const {value,done}=await reader.read();
      if(done){buffer+=decoder.decode();break;}
      bytes+=value.byteLength;
      if(bytes>MAX_WIRE_BYTES)throw Error('response');
      buffer+=decoder.decode(value,{stream:true});
      if(stream)while(true){
        const boundary=/\r?\n\r?\n/.exec(buffer);
        if(!boundary)break;
        const frame=buffer.slice(0,boundary.index);
        buffer=buffer.slice(boundary.index+boundary[0].length);
        if(consumeFrame(frame,result,onDelta)){doneMarker=true;break;}
      }
    }
    if(stream){
      if(!doneMarker&&buffer.trim())doneMarker=consumeFrame(buffer,result,onDelta);
      if(!doneMarker&&!result.reason)throw Error('response');
    }else{
      const body=JSON.parse(buffer);
      if(body.error)throw Error('response');
      if(body.usage)result.usage=body.usage;
  const choice=body.choices?.[0];
      addAnswer(result,choice?.message?.content,onDelta);
      result.reason=choice?.finish_reason;
    }
    if(!result.answer.trim())throw Error('response');
    return {...(result.usage?{usage:result.usage}:{}),answer:result.answer,truncated:result.reason==='length'||result.reason==='max_tokens'};
  }finally{
    reader.cancel().catch(()=>{});
  }
}

  return readChatAnswer(response,onDelta);
}
const client=`
  (async()=>{
    if(process.argv[1]==='health'){
      const response=await fetch('http://127.0.0.1:18789/readyz',{redirect:'error',signal:AbortSignal.timeout(1200)});
      if(!(${readyForDispatch})(response.status,await response.json()))throw Error();
      console.log('true');
      return;
    }
    const chunks=[];
    for await(const chunk of process.stdin)chunks.push(chunk);
    const body=Buffer.concat(chunks);
    if(!body.length)throw Error();
    const url='http://127.0.0.1:18789/v1/chat/completions';
    const options={method:'POST',body,headers:{
      'Content-Type':'application/json',Authorization:'Bearer '+process.env.OPENCLAW_GATEWAY_TOKEN
    }};
    // Include browser startup, the human decision and subsequent tool turns.
    const response=await fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(198000)});
    if(!response.ok)throw Error();
    if(JSON.parse(body).stream){
      const send=delta=>process.stdout.write(JSON.stringify({delta})+'\\n');
      await (${readNative})(response,send);
      process.stdout.write(JSON.stringify({done:true})+'\\n');
      return;
    }
    const answer=(await response.json()).choices?.[0]?.message?.content;
    if(typeof answer!=='string'||!answer.trim()||answer.length>64000)throw Error();
    process.stdout.write(JSON.stringify(answer));
  })().catch(()=>process.exit(1));
`;
export function nativeFrames(emit){
  const decoder=new TextDecoder('utf8',{fatal:true});
  let buffer='',answer='',done=false;
  return {
    add(bytes){
      buffer+=decoder.decode(bytes,{stream:true});
      let end;
      while((end=buffer.indexOf('\n'))!==-1){
        if(done)throw Error('Trailing frame');
        const event=JSON.parse(buffer.slice(0,end));buffer=buffer.slice(end+1);
        if(event.done===true){done=true;continue}
        if(typeof event.delta!=='string'||answer.length+event.delta.length>64000)throw Error();
        answer+=event.delta;emit(event.delta);
      }
    },
    finish(){
      if(!done||buffer+decoder.decode()||!answer.trim())throw Error('Incomplete gateway response');
      return answer;
    }
  };
}
export function callGateway(k,body,reading=false,emit){
  if(!/^[a-f0-9]{64}$/.test(k))throw Error('Invalid workspace');
  const payload=body===undefined?'':JSON.stringify(body);
  return new Promise((resolve,reject)=>{
    const frames=body?.stream&&!reading?nativeFrames(emit):null;
    const script=reading?'('+readVisible.toString()+')('+pageOutline.toString()+').then(()=>{},()=>process.exit(1))':client;
    const command=spawn('docker',['exec',...(payload?['-i']:[]),'lord-tenant-'+k,'node','-e',script,payload?'task':'health'],{
      stdio:[payload?'pipe':'ignore','pipe','ignore'],timeout:reading?32000:payload?202000:3500,
      env:{HOME:process.env.HOME,PATH:process.env.PATH,DOCKER_HOST:process.env.DOCKER_HOST}});
    const chunks=[];
    let size=0;
    const fail=()=>{command.kill();reject(Error('Gateway unavailable'))};
    command.once('error',fail);
    command.stdin?.once('error',fail);
    command.stdout.once('error',fail);
    command.stdout.on('data',chunk=>{
      size+=chunk.length;
      if(size>(frames?2097152:400000))return fail();
      if(frames){try{frames.add(chunk)}catch{fail()}return}
      chunks.push(chunk);
    });
    command.once('close',code=>{
      if(code!==0)return fail();
      try{
        if(frames)return resolve(frames.finish());
        const result=JSON.parse(Buffer.concat(chunks).toString());
        if(reading&&/^(policy|launch|tab|navigate|load|status|origin|text)$/.test(result?.failed))console.warn('lord-page '+result.failed);
        if(!payload?result!==true:typeof result!=='string'||!result.trim()||result.length>64000)return fail();
        resolve(result);
      }catch{fail()}
    });
    command.stdin?.end(payload);
  });
}

export async function waitForGateway(k,checkStart,deadline=performance.now()+60000){
  let attempts=0;
  while(performance.now()<deadline){
    try{if(await callGateway(k))return {complete:async(body,reader,emit)=>{
      if(reader){
        const stop=await readPage(k,reader);
        if(stop)return stop;
      }
      return callGateway(k,emit?{...body,stream:true}:body,false,emit);
    }}}catch{}
    if(checkStart&&++attempts%3===0)await checkStart(deadline-performance.now());
    await new Promise(resolve=>setTimeout(resolve,750));
  }
  throw Error('Gateway unavailable');
}

// A one-use provider for OpenClaw infer. The only transport is the existing
// broker pipe. No host socket, credentials or extra agent tools in the tenant.
function mediaPlugin(api){
  const shared={id:'lord-media',label:'Lord Media',defaultModel:'private',models:['private'],
    isConfigured:()=>true,isConfiguredAsync:async()=>true};
  let used=false;
  async function generate(req,kind){
    if(used||req.model!=='private'||req.prompt!==process.env.LORD_MEDIA_PROMPT||kind!==process.env.LORD_MEDIA_KIND)throw Error('Invalid invocation');
    used=true;
    process.stdout.write('LORD_INVOKE\n');
    const buffers=[];
    for await(const part of process.stdin)buffers.push(part);
    const data=Buffer.concat(buffers),split=data.indexOf(10);
    if(split<1||split>32||split+1>=data.length)throw Error('Missing response');
    const mimeType=data.toString('ascii',0,split),buffer=data.subarray(split+1);
    return {[kind+'s']:[{buffer,mimeType}],model:'private'};
  }
  api.registerImageGenerationProvider({...shared,capabilities:{generate:{maxCount:1},edit:{enabled:false}},
    generateImage:req=>generate(req,'image')});
  api.registerVideoGenerationProvider({...shared,capabilities:{generate:{maxVideos:1}},
    generateVideo:req=>generate(req,'video')});
}

// Run in the same owner lock as a chat turn. The CLI gets private state in
// an ephemeral directory, never the account's plugins, model configuration or gateway token.
async function mediaRunner(register){
  const fs=require('node:fs'),{spawn}=require('node:child_process'),crypto=require('node:crypto');
  const dir=fs.mkdtempSync('/opt/lord/runtime/lord-infer-');
  let cli;
  try{
    let line='';
    const byte=Buffer.alloc(1);
    while(fs.readSync(0,byte,0,1,null)===1&&byte[0]!==10){
      if(line.length>=18000)throw Error('Invalid request');
      line+=String.fromCharCode(byte[0]);
    }
    const {kind,prompt}=JSON.parse(Buffer.from(line,'base64').toString());
    const plugin=dir+'/provider';
    fs.mkdirSync(plugin,{mode:0o700});
    const manifest={id:'lord-media',name:'Lord Media',version:'1.0.0',
      contracts:{imageGenerationProviders:['lord-media'],videoGenerationProviders:['lord-media']},
      configSchema:{type:'object',properties:{},additionalProperties:false}};
    fs.writeFileSync(plugin+'/openclaw.plugin.json',JSON.stringify(manifest));
    fs.writeFileSync(plugin+'/package.json',JSON.stringify({name:'lord-media',version:'1.0.0',openclaw:{extensions:['./index.js']}}));
    fs.writeFileSync(plugin+'/index.js',"module.exports={id:'lord-media',name:'Lord Media',register:"+register.toString()+"}");
    fs.writeFileSync(dir+'/config.json',JSON.stringify({plugins:{allow:['lord-media'],load:{paths:[plugin]},entries:{'lord-media':{enabled:true}}}}));
    // Keep the prompt out of the operating system's process arguments.
    const main="process.argv=[process.execPath,require('node:path').resolve('dist/index.js'),'infer',process.env.LORD_MEDIA_KIND,'generate','--model','lord-media/private','--prompt='+process.env.LORD_MEDIA_PROMPT,'--output',process.env.HOME+'/result','--timeout-ms','240000','--json'];import('./dist/index.js')";
    cli=spawn(process.execPath,['-e',main],{stdio:['inherit','pipe','pipe'],timeout:274000,killSignal:'SIGKILL',
      env:{PATH:process.env.PATH,HOME:dir,TMPDIR:dir,OPENCLAW_STATE_DIR:dir+'/state',OPENCLAW_CONFIG_PATH:dir+'/config.json',
        LORD_MEDIA_PROMPT:prompt,LORD_MEDIA_KIND:kind,OPENCLAW_DISABLE_BONJOUR:'1',NO_COLOR:'1'}});
    let stdout='',stderr='',invoked=false;
    cli.stderr.setEncoding('utf8').on('data',s=>{stderr=(stderr+s).slice(-2500)});
    cli.stdout.setEncoding('utf8').on('data',s=>{
      stdout+=s;
      if(stdout.length>64000)return cli.kill('SIGKILL');
      if(!invoked&&stdout.includes('LORD_INVOKE\n')){
        invoked=true;stdout=stdout.slice(stdout.indexOf('LORD_INVOKE\n')+12);
        process.stdout.write('invoke\n');
      }
    });
    const code=await new Promise((ok,no)=>cli.once('error',no).once('close',ok));
    if(code||!invoked){
      if(process.env.LORD_EMPTY_CI_FIXTURE==='1')console.error(stderr,stdout.slice(-1600));
      throw Error('infer failed');
    }
    const result=JSON.parse(stdout.trim()),out=result.outputs?.[0];
    if(!result.ok||result.provider!=='lord-media'||result.capability!==kind+'.generate'||result.outputs.length!==1||
      !out?.path?.startsWith(dir+'/result.')||fs.realpathSync(out.path)!==out.path||out.size>16777216)throw Error('Invalid output');
    process.stdout.write(crypto.createHash('sha256').update(fs.readFileSync(out.path)).digest('hex')+'\n');
  }finally{
    cli?.kill('SIGKILL');
    fs.rmSync(dir,{recursive:true,force:true});
  }
}
export async function inferMedia(key,kind,prompt,provide,{fixture=false}={}){
  if(!/^[a-f0-9]{64}$/.test(key)||!['image','video'].includes(kind)||typeof prompt!=='string'||!prompt.trim()||
     prompt.length>1800||prompt.includes('\0'))throw Error('Invalid generation');
  const script='('+mediaRunner.toString()+')('+mediaPlugin.toString()+').catch(()=>process.exit(1))';
  const proc=spawn('docker',['exec','-i','lord-tenant-'+key,'node','-e',script],{
    stdio:['pipe','pipe',fixture?'inherit':'ignore'],timeout:280000,
    env:{HOME:process.env.HOME,PATH:process.env.PATH,DOCKER_HOST:process.env.DOCKER_HOST}});
  let raw='',called=false;
  const closed=new Promise((ok,no)=>proc.once('error',no).once('close',ok));
  proc.stdin.on('error',()=>proc.kill());
  proc.stdin.write(Buffer.from(JSON.stringify({kind,prompt})).toString('base64')+'\n');
  try{
    for await(const chunk of proc.stdout){
      raw+=chunk.toString();
      if(raw.length>80)throw Error('Invalid infer reply');
      if(!called&&raw.startsWith('invoke\n')){
        called=true;
        const {mime,bytes}=await provide();
        if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>16777216||
          !/^(image\/(png|jpeg|webp)|video\/(mp4|webm))$/.test(mime)||!mime.startsWith(kind+'/'))throw Error('Invalid media');
        proc.stdin.write(mime+'\n');proc.stdin.end(bytes);
      }
    }
    if(await closed||!/^invoke\n[a-f0-9]{64}\n$/.test(raw))throw Error('Generation failed');
    return raw.trim().split('\n')[1];
  }finally{proc.stdin.destroy();proc.kill();await closed.catch(()=>{})}
}
