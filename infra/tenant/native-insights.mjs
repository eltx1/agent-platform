import {createHash} from 'node:crypto';
// The tenant contains one owner's agents. A request cannot select a different
// owner, agent, service endpoint, date range, session or tool.
export function validInsights(job){
  return !!job&&typeof job==='object'&&!Array.isArray(job)&&Object.keys(job).length===3&&
    ['workspaceId','action','days'].every(k=>Object.hasOwn(job,k))&&job.action==='insights'&&
    typeof job.workspaceId==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(job.workspaceId)&&
    [7,30].includes(job.days);
}

// Executed with operator.read inside the owner's container. Return only counts,
// dates and known availability flags. Never request logs, tests, probes, tool
// arguments, provider balances, conversation history or configuration files.
export async function insights(job,rpc){
  const fail=()=>{throw Error('Unverified insights')};
  if(!job||typeof job!=='object'||Array.isArray(job)||Object.keys(job).length!==3||
    !['workspaceId','action','days'].every(k=>Object.hasOwn(job,k))||job.action!=='insights'||
    typeof job.workspaceId!=='string'||!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(job.workspaceId)||
    ![7,30].includes(job.days))fail();
  const {days}=job,now=Date.now();
  const day=t=>new Date(t).toISOString().slice(0,10);
  const dates=new Set(Array.from({length:days},(_,i)=>day(now-i*86400000)));
  const range={agentScope:'all',mode:'utc',startDate:day(now-(days-1)*86400000),endDate:day(now)};
  const count=x=>Number.isSafeInteger(x)&&x>=0;
  const bool=x=>typeof x==='boolean';
  const array=x=>Array.isArray(x)&&x.every(row=>!!row&&typeof row==='object'&&!Array.isArray(row));
  const fresh=x=>!!x&&!x.partial&&(!x.cacheStatus||x.cacheStatus.status==='fresh'&&!x.cacheStatus.partial);
  async function read(method,params,project){
    try{return project(await rpc(method,params))}catch{return null}
  }
  const [usage,tools,channels,nodes,voice,search]=await Promise.all([
    read('usage.cost',range,x=>{
      if(!fresh(x)||x.days!==days||!array(x.daily)||x.daily.length>days||
        !['totalTokens','input','output','cacheRead','cacheWrite'].every(k=>count(x.totals?.[k])))return null;
      const {totalTokens:tokens,input,output,cacheRead,cacheWrite}=x.totals;
      const seen=new Set(),daily=[];
      let sum=0;
      for(const {date,totalTokens} of x.daily){
        if(!dates.has(date)||seen.has(date)||!count(totalTokens))return null;
        seen.add(date);sum+=totalTokens;
        daily.push({date,tokens:totalTokens});
      }
      if(sum!==tokens)return null;
      daily.sort((a,b)=>a.date.localeCompare(b.date));
      return {tokens,input,output,cacheRead,cacheWrite,daily};
    }),
    // v2026.12.6 aggregates every visible session before limiting rows. One
    // is the minimum legal limit. Do not inspect or return any session row.
    read('sessions.usage',{...range,limit:1,includeContextWeight:false},x=>{
      const rows=x?.aggregates?.tools;
      if(!fresh(x)||x.startDate!==range.startDate||x.endDate!==range.endDate||
        !array(rows?.tools)||!count(rows.totalCalls)||rows.uniqueTools!==rows.tools.length)return null;
      const counts=new Map();
      let sum=0;
      for(const {name,count:n} of rows.tools){
        if(typeof name!=='string'||!name||counts.has(name)||!count(n))return null;
        counts.set(name,n);sum+=n;
      }
      if(sum!==rows.totalCalls)return null;
      return {calls:sum,browser:counts.get('browser')??0,sessionStatus:counts.get('session_status')??0};
    }),
    read('channels.status',{probe:false},x=>{
      const order=x?.channelOrder,accounts=x?.channelAccounts;
      if(!Array.isArray(order)||new Set(order).size!==order.length||!accounts||
        typeof accounts!=='object'||Array.isArray(accounts)||order.length!==Object.keys(accounts).length||
        (x.warnings!==undefined&&(!Array.isArray(x.warnings)||x.warnings.length)))return null;
      let configured=0,running=0;
      for(const id of order){
        if(typeof id!=='string'||!Object.hasOwn(accounts,id)||!array(accounts[id]))return null;
        // Count distinct channels, even when multiple accounts are active.
        const ready=accounts[id].filter(v=>v.configured===true);
        if(ready.length)configured++;
        if(ready.some(v=>v.running===true))running++;
      }
      return {configured,running};
    }),
    read('node.list',{},x=>{
      if(!array(x?.nodes)||!x.nodes.every(v=>bool(v.connected)&&bool(v.paired)))return null;
      return {paired:x.nodes.filter(v=>v.paired).length,connected:x.nodes.filter(v=>v.connected).length};
    }),
    read('tts.status',{},x=>{
      if(!bool(x?.enabled)||!array(x.providerStates)||!x.providerStates.every(p=>bool(p.configured)))return null;
      return {enabled:x.enabled,configured:x.providerStates.some(p=>p.configured)};
    }),
    read('webSearch.status',{agentId:'platform'},x=>{
      const route=x?.route;
      if(x?.agentId!=='platform'||!bool(x.enabled)||!['disabled','unavailable','native','managed','external'].includes(route?.kind))return null;
      if(!x.enabled||route.kind==='disabled')return 'disabled';
      if(route.kind==='managed'){
        if(typeof route.provider!=='string'||!array(x.providers))return null;
        if(route.reason||!x.providers.some(p=>p.id===route.provider&&p.available===true&&p.configured===true))return 'unavailable';
      }
      return route.kind;
    })
  ]);
  if([usage,tools,channels,nodes,voice,search].every(x=>x===null))fail();
  return {days,usage,tools,channels,nodes,voice,search};
}

// Re-validate after docker exec. No gateway-specific object or text is trusted.
export function cleanInsights(value){
  const exact=(o,keys)=>!!o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&
    keys.every(k=>Object.hasOwn(o,k));
  const fail=()=>{throw Error('Unverified insights')};
  const count=n=>Number.isSafeInteger(n)&&n>=0;
  function counts(o,keys){
    if(o===null)return null;
    if(!exact(o,keys)||!keys.every(k=>count(o[k])))fail();
    return Object.fromEntries(keys.map(k=>[k,o[k]]));
  }
  const fields=['usage','tools','channels','nodes','voice','search'];
  if(!exact(value,['days',...fields])||![7,30].includes(value.days)||fields.every(k=>value[k]===null))fail();
  const {days,voice,search}=value;
  const tools=counts(value.tools,['calls','browser','sessionStatus']);
  const channels=counts(value.channels,['configured','running']);
  const nodes=counts(value.nodes,['paired','connected']);
  if(tools&&tools.browser+tools.sessionStatus>tools.calls||channels&&channels.running>channels.configured||
     voice!==null&&(!exact(voice,['enabled','configured'])||typeof voice.enabled!=='boolean'||typeof voice.configured!=='boolean')||
     ![null,'disabled','unavailable','native','managed','external'].includes(search))fail();
  let usage=null;
  if(value.usage!==null){
    const keys=['tokens','input','output','cacheRead','cacheWrite'];
    const u=value.usage;
    if(!exact(u,[...keys,'daily'])||!keys.every(k=>count(u[k]))||!Array.isArray(u.daily)||u.daily.length>days)fail();
    let sum=0,previous='';
    const now=Date.now(),end=new Date(now).toISOString().slice(0,10),start=new Date(now-days*86400000).toISOString().slice(0,10);
    const daily=[];
    for(const row of u.daily){
      if(!exact(row,['date','tokens'])||typeof row.date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(row.date)||
         !Number.isFinite(Date.parse(row.date))||new Date(row.date).toISOString().slice(0,10)!==row.date||
         row.date<=previous||row.date<start||row.date>end||!count(row.tokens))fail();
      previous=row.date;sum+=row.tokens;
      daily.push({date:row.date,tokens:row.tokens});
    }
    if(sum!==u.tokens)fail();
    usage={tokens:u.tokens,input:u.input,output:u.output,cacheRead:u.cacheRead,cacheWrite:u.cacheWrite,daily};
  }
  return {days,usage,tools,channels,nodes,voice:voice&&{enabled:voice.enabled,configured:voice.configured},search};
}

// These operations have their own one-tool launch. The tenant never receives
// a caller-supplied tool name, role, HTTP headers or provider settings.
export function validLookup(job){
  if(!job||job.role!=='research'||typeof job.query!=='string'||!job.query.isWellFormed()||
    !job.query.trim()||job.query!==job.query.trim()||/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(job.query)||
    Object.keys(job).length!==4||!['workspaceId','action','role','query'].every(k=>Object.hasOwn(job,k)))return false;
  if(job.action==='research.xcheck')return job.query==='status';
  if(['research.web','research.x'].includes(job.action))return job.query.length<=250;
  if(job.action!=='research.fetch'||job.query.length>700||!/^https:\/\//.test(job.query)||/[\s\\#@]/.test(job.query))return false;
  const u=URL.parse(job.query);
  return !!u&&u.href===job.query&&!u.port&&!u.username&&!u.password&&u.hostname.length<=253&&
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(u.hostname)&&
    !/(^|\.)(localhost|localdomain|local|internal|arpa|lan|corp|home|private|intranet|onion|alt|invalid|test|example|lordai\.net)$/.test(u.hostname)&&
    ![...u.searchParams.keys()].some(k=>/token|pass|auth|code|key|secret|session|sig(nature)?|credential/i.test(k));
}

export function lookupScope(job){
  if(job.action==='research.search')return {webSearch:true};
  if(job.action==='research.fetch')return {webTool:'fetch',hostname:new URL(job.query).hostname};
  if(job.action==='research.web')return {webTool:'web'};
  // Re-open the owner credential for every billed attempt, including after rotation.
  if(job.action==='research.x')return {webTool:'x',lease:crypto.randomUUID(),
    queryHash:createHash('sha256').update(job.query).digest('hex')};
}

// Stringified into the isolated account process. Do not export model metadata,
// credential errors, OpenClaw spill files, cookies or arbitrary content blocks.
export async function readLookup(job,rpc){
  if(job.action==='research.search'&&job.angles){
    // The broker validates at most two extra terms. All three read-only
    // invocations share the same restricted gateway, owner and deadline.
    const {angles,...base}=job;
    if(!Array.isArray(angles)||angles.length<1||angles.length>2)throw Error();
    const results=await Promise.allSettled([job.query,...angles].map(query=>readLookup({...base,query},rpc)));
    const streams=results.filter(x=>x.status==='fulfilled').map(x=>x.value.items);
    if(!streams.length)throw Error();
    const items=[],seen=new Set();
    // Native process output is capped at 60 KB, including JSON framing.
    let remaining=59000;
    for(let i=0;i<10;i++)for(const stream of streams){
      const row=stream[i];
      if(!row?.url||!row.title||!row.text||seen.has(row.url))continue;
      const cost=Buffer.byteLength(JSON.stringify(row))+1;
      if(cost>remaining)continue;
      remaining-=cost;
      seen.add(row.url);items.push(row);
      if(items.length===24)return {items};
    }
    return {items};
  }
  const name={'research.web':'web_search','research.fetch':'web_fetch','research.x':'lord_x_search','research.search':'web_search'}[job.action];
  if(!name||job.role!=='research')throw Error();
  const args=name==='web_fetch'?{url:job.query,extractMode:'text',maxChars:9000}:
    name==='web_search'?{query:job.query,count:10}:{query:job.query};
  const res=await rpc('tools.invoke',{name,agentId:'research',args});
  const d=res?.output?.details;
  if(res?.ok!==true||res.toolName!==name||res.output?.isError||!d||d.error||d.kind==='error')throw Error();
  function plain(s,n){
    if(typeof s!=='string')return '';
    // Remove only a matching OpenClaw transport frame for display. The
    // resulting prose stays untrusted and is never sent to the model here.
    const m=/<<<EXTERNAL_UNTRUSTED_CONTENT id="([0-9a-f]{16})">>>\nSource: [^\n]+\n---\n([\s\S]*?)\n<<<END_EXTERNAL_UNTRUSTED_CONTENT id="\1">>>/.exec(s);
    if(m)s=m[2];
    return s.split('[Showing truncated web_fetch content.')[0].replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/gu,' ').trim().slice(0,n).toWellFormed();
  }
  if(name==='web_search'){
    if(!Array.isArray(d.results))throw Error();
    return {items:d.results.slice(0,10).map(r=>({url:plain(r?.url,701),title:plain(r?.title,180),
      text:plain(r?.snippet||r?.description,600),date:plain(r?.published,30)}))};
  }
  if(name==='web_fetch'){
    if(d.url!==job.query||d.finalUrl!==job.query||!Number.isInteger(d.status)||d.status<200||d.status>=300||d.extractMode!=='text')throw Error();
    return {url:job.query,title:plain(d.title,180),text:plain(d.text,9000),truncated:d.truncated===true};
  }
  if(d.query!==job.query||typeof d.content!=='string'||!Array.isArray(d.citations))throw Error();
  return {text:plain(d.content,9000),truncated:d.truncated===true||d.content.length>9000,
    urls:d.citations.slice(0,10).map(c=>plain(typeof c==='string'?c:c?.url,701))};
}

export function projectLookup(job,data){
  const clean=(v,n)=>typeof v==='string'&&v.length<=n&&v.isWellFormed()&&
    !/[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(v);
  const link=v=>clean(v,700)&&validLookup({workspaceId:job.workspaceId,role:'research',action:'research.fetch',query:v});
  if(job.action==='research.web'){
    if(!Array.isArray(data?.items)||data.items.length>10)throw Error();
    return {items:data.items.filter(r=>link(r?.url)&&clean(r.title,180)&&r.title&&clean(r.text,600)&&clean(r.date,30))
      .map(({url,title,text,date})=>({url,title,text,date}))};
  }
  if(!clean(data?.text,9000)||!data.text.trim()||typeof data.truncated!=='boolean')throw Error();
  const {text,truncated}=data;
  if(job.action==='research.fetch'&&data.url===job.query&&link(data.url)&&clean(data.title,180))
    return {url:job.query,title:data.title,text,truncated};
  if(job.action==='research.x'&&Array.isArray(data.urls)&&data.urls.length<=10)
    return {text,truncated,urls:data.urls.filter(url=>link(url)&&/(^|\.)(x\.com|twitter\.com)$/.test(new URL(url).hostname))};
  throw Error('Lookup unavailable');
}

// Loaded only in an explicit research scope. The stock image excludes the
// optional DuckDuckGo plugin. Like OpenClaw's keyless search, use its public
// HTML results, with no browser profile, challenge retry or destination fetch.
export function registerLordSearch(api){
  const id='lord-search';
  const fail=()=>{throw Error('Web search unavailable')};
  const clean=value=>value.replace(/<[^>]{0,2048}>/g,' ')
    .replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|amp|lt|gt|quot|apos|nbsp|ndash|mdash|hellip);/gi,(_,key)=>{
      if(key.startsWith('#')){
        const n=/^#x/i.test(key)?parseInt(key.slice(2),16):Number(key.slice(1));
        return n>31&&n<=0x10ffff?String.fromCodePoint(n):' ';
      }
      return {amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' ',ndash:'–',mdash:'—',hellip:'…'}[key.toLowerCase()];
    }).replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/gu,' ').replace(/\s+/gu,' ').trim().toWellFormed();
  async function execute({query,count=10},context){
    if(typeof query!=='string'||!query.trim()||query.length>850||!Number.isInteger(count)||count<1||count>10)fail();
    const deadline=AbortSignal.timeout(12500);
    const signal=context?.signal?AbortSignal.any([deadline,context.signal]):deadline;
    const endpoint='https://html.duckduckgo.com/html?'+new URLSearchParams({q:query,kp:'-1'});
    const response=await fetch(endpoint,{signal,redirect:'error',credentials:'omit',
      headers:{'User-Agent':'LordAI/1.0 (https://lordai.net)',Accept:'text/html'}});
    if(response.status!==200||!/^text\/html\b/i.test(response.headers.get('content-type'))){
      await response.body?.cancel();fail();
    }
    let html='',bytes=0;
    const decoder=new TextDecoder();
    for await(const chunk of response.body){
      if((bytes+=chunk.length)>524288)fail();
      html+=decoder.decode(chunk,{stream:true});
    }
    html+=decoder.decode();
    if(/id=["']challenge-form|g-recaptcha|name=["']challenge["']/i.test(html))fail();
    const results=[];
    let row;
    // Look at result anchors only. Bound each span even for malformed HTML.
    for(const [,attrs,inner] of html.matchAll(/<a\s+([^>]{1,2048})>([\s\S]{0,8192}?)<\/a>/gi)){
      const kind=/\bclass=["']([^"']+)["']/i.exec(attrs)?.[1]?.split(/\s+/)||[];
      if(kind.includes('result__a')){
        row=null;
        const href=clean(/\bhref=["']([^"']+)["']/i.exec(attrs)?.[1]||'');
        let url=URL.parse(href,'https://html.duckduckgo.com/');
        if(url&&['duckduckgo.com','html.duckduckgo.com'].includes(url.hostname)&&url.pathname==='/l/')
          url=URL.parse(url.searchParams.get('uddg'));
        const title=clean(inner).slice(0,180).toWellFormed();
        if(!title||url?.protocol!=='https:'||url.username||url.password||url.port||url.href.length>700)continue;
        row={title,url:url.href};
      }else if(row&&kind.includes('result__snippet')){
        const snippet=clean(inner).slice(0,600).toWellFormed();
        if(snippet)results.push({...row,snippet});
        row=null;
        if(results.length>=count)break;
      }
    }
    return {query,provider:id,count:results.length,results};
  }
  api.registerWebSearchProvider({id,label:'Lord Search',hint:'Public search',envVars:[],requiresCredential:false,
    credentialPath:'',inactiveSecretPaths:[],getCredentialValue:()=>undefined,setCredentialValue:()=>{},
    onboardingScopes:['text-inference'],placeholder:'',signupUrl:'https://duckduckgo.com/',docsUrl:'https://docs.openclaw.ai/tools/duckduckgo-search',
    autoDetectOrder:100,createTool:()=>({description:'Search public web results for an explicit research query.',
      parameters:{type:'object',additionalProperties:false,required:['query'],properties:{query:{type:'string'},count:{type:'integer',minimum:1,maximum:10}}},
      execute})});
}

// Self-contained OpenClaw provider. The pinned image leaves keyless search
// extensions out. Stage this first-party adapter only on explicit web search.
// It has no model context and can reach one fixed public service via HTTPS.
export function registerLordWeb(api){
  function fail(){throw Error('Search unavailable')}
  async function run({query,count},context){
    if(typeof query!=='string'||!query.trim()||query.length>250)fail();
    const deadline=AbortSignal.timeout(13000);
    const signal=context?.signal?AbortSignal.any([deadline,context.signal]):deadline;
    const headers={'Content-Type':'application/json',Accept:'application/json, text/event-stream'};
    async function rpc(method,params,id){
      const response=await fetch('https://mcp.parallel.ai/mcp',{method:'POST',redirect:'error',headers:{...headers},signal,
        body:JSON.stringify({jsonrpc:'2.0',id,method,params})});
      if(!response.ok||!id){
        await response.body?.cancel();
        if(!response.ok)fail();
        return;
      }
      const sse=response.headers.get('content-type')?.includes('text/event-stream');
      const decoder=new TextDecoder();
      let buffer='',bytes=0;
      function parse(data){
        if(sse)data=data.split(/\r?\n/).filter(l=>l.startsWith('data:')).map(l=>l.slice(5).trimStart()).join('\n');
        if(!data||data==='[DONE]')return;
        const envelope=JSON.parse(data);
        const row=(Array.isArray(envelope)?envelope:[envelope]).find(r=>r?.jsonrpc==='2.0'&&r.id===id);
        if(!row)return;
        if(row.error||!row.result)fail();
        if(method==='initialize'){
          const session=response.headers.get('mcp-session-id');
          if(session!==null){
            if(!/^[\x21-\x7e]{1,256}$/.test(session))fail();
            headers['MCP-Session-Id']=session;
          }
          if(!['2025-11-25','2025-06-18','2025-03-26'].includes(row.result.protocolVersion))fail();
          headers['MCP-Protocol-Version']=row.result.protocolVersion;
        }
        return row.result;
      }
      for await(const chunk of response.body){
        if((bytes+=chunk.length)>524288)fail();
        buffer+=decoder.decode(chunk,{stream:true});
        if(sse){
          const parts=buffer.split(/\r?\n\r?\n/);
          buffer=parts.pop();
          for(const part of parts){
            const result=parse(part);
            if(result)return result;
          }
        }
      }
      return parse(buffer+decoder.decode())||fail();
    }
    await rpc('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'lord-ai',version:'1.0.0'}},crypto.randomUUID());
    await rpc('notifications/initialized');
    const reply=await rpc('tools/call',{name:'web_search',arguments:{objective:query,search_queries:[query]}},crypto.randomUUID());
    if(reply.isError)fail();
    let result=reply.structuredContent;
    if(!result&&Array.isArray(reply.content)){
      for(const item of reply.content){
        if(item?.type==='text')try{const parsed=JSON.parse(item.text);if(Array.isArray(parsed?.results)){result=parsed;break}}catch{}
      }
    }
    if(!Array.isArray(result?.results))fail();
    const results=result.results.slice(0,Number.isInteger(count)?Math.max(1,Math.min(10,count)):10)
      .filter(r=>typeof r?.title==='string'&&typeof r.url==='string'&&r.url.startsWith('https://'))
      .map(r=>({title:r.title.slice(0,180),url:r.url,published:typeof r.publish_date==='string'?r.publish_date.slice(0,30):'',
        snippet:(Array.isArray(r.excerpts)?r.excerpts.filter(v=>typeof v==='string').join(' '):String(r.snippet||r.description||'')).slice(0,600)}));
    return {query,provider:'lord-web',count:results.length,results};
  }
  api.registerWebSearchProvider({id:'lord-web',label:'Lord Web',hint:'Query only',envVars:[],requiresCredential:false,
    credentialPath:'',inactiveSecretPaths:[],getCredentialValue:()=>undefined,setCredentialValue:()=>{},
    onboardingScopes:['text-inference'],placeholder:'',signupUrl:'https://parallel.ai/',docsUrl:'https://docs.parallel.ai',
    autoDetectOrder:100,createTool:()=>({description:'Search public sources on explicit request.',
      parameters:{type:'object',additionalProperties:false,required:['query'],properties:{query:{type:'string'},count:{type:'integer',minimum:1,maximum:10}}},
      execute:run})});
}

// A role-scoped OpenClaw tool for the xAI Responses API. The bundled xai
// plugin intentionally requires an active model provider. Direct tools.invoke
// on v2026.12.6 has no such context. Do not forge one or reuse model keys.
// Staged as CommonJS, only in an owner-approved, one-destination research pod.
export function registerLordX(api){
  api.registerTool({
    name:'lord_x_search',label:'X Search',resultContentSource:'network',
    description:'Search public X posts for the confirmed query.',
    parameters:{type:'object',additionalProperties:false,required:['query'],
      properties:{query:{type:'string',minLength:1,maxLength:250}}},
    async execute(_id,args,signal){
      const fail=()=>{throw Error('X search unavailable')};
      try{
        const query=args?.query;
        if(typeof query!=='string'||!query||query!==query.trim()||query.length>250||!query.isWellFormed()||
          /[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(query)||Object.keys(args).length!==1)fail();
        signal?.throwIfAborted();
        const fs=require('node:fs');
        const {key,queryHash}=JSON.parse(fs.readFileSync('/run/lord-x-lease','utf8'));
        if(typeof key!=='string'||!/^xai-[a-zA-Z0-9_-]{24,450}$/.test(key)||
          queryHash!==require('node:crypto').createHash('sha256').update(query).digest('hex'))fail();
        // A provider timeout may still have incurred costs. Never retry,
        // even if the gateway reloads this plugin inside the same launch.
        fs.writeFileSync('/tmp/lord-x-used','1',{flag:'wx',mode:0o600});
        const deadline=AbortSignal.timeout(16000);
        const res=await fetch('https://api.grok.com/v1/responses',{
          method:'POST',redirect:'error',credentials:'omit',signal:signal?AbortSignal.any([deadline,signal]):deadline,
          headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},
          body:JSON.stringify({model:'grok-4.7',input:[{role:'user',content:query}],tools:[{type:'x_search'}],
            max_turns:1,parallel_tool_calls:false,max_output_tokens:1200,store:false})
        });
        if(!res.ok||!/^application\/json\b/i.test(res.headers.get('content-type')||'')||!res.body){
          await res.body?.cancel();fail();
        }
        let size=0;
        const chunks=[];
        for await(const chunk of res.body){
          size+=chunk.length;
          if(size>256000)fail();
          chunks.push(chunk);
        }
        const r=JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if(r.status!=='completed'||r.error||!Array.isArray(r.output))fail();
        // A model answer without an X lookup is not a search result.
        const count=r.usage?.server_side_tool_usage_details?.x_search_calls;
        const names=['x_keyword_search','x_semantic_search','x_thread_fetch','x_user_search'];
        if(count!==undefined?(!Number.isSafeInteger(count)||count<1):
          !r.output.some(v=>v?.type==='custom_tool_call'&&v.status==='completed'&&names.includes(v.name)))fail();
        const links=new Set(),parts=[];
        const cite=url=>{
          if(typeof url!=='string'||url.length>700||links.size>=10)return;
          const u=URL.parse(url);
          if(u?.protocol==='https:'&&!u.port&&!u.username&&!u.password&&
            /^(?:(?:www|mobile)\.)?(?:x|twitter)\.com$/.test(u.hostname)){
            u.search='';u.hash='';
            if(u.href.length<=700)links.add(u.href);
          }
        };
        if(Array.isArray(r.citations))r.citations.forEach(cite);
        for(const row of r.output){
          if(row?.type!=='message'||row.role!=='assistant'||!Array.isArray(row.content))continue;
          for(const block of row.content){
            if(block?.type!=='output_text'||typeof block.text!=='string')continue;
            parts.push(block.text);
            if(Array.isArray(block.annotations))
              for(const note of block.annotations)if(note?.type==='url_citation')cite(note.url);
          }
        }
        const text=parts.join('').trim();
        if(!text||text.includes(key)||[...links].some(u=>u.includes(key)))fail();
        return {content:[{type:'text',text:'X search complete.'}],
          details:{query,content:text.slice(0,9000).toWellFormed(),truncated:text.length>9000,citations:[...links]}};
      }catch{fail()}
    }
  });
}
