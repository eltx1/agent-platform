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
  if(job.action==='research.x')return {webTool:'x'};
}

// Stringified into the isolated account process. Do not export model metadata,
// credential errors, OpenClaw spill files, cookies or arbitrary content blocks.
export async function readLookup(job,rpc){
  const name={'research.web':'web_search','research.fetch':'web_fetch','research.x':'x_search','research.search':'web_search'}[job.action];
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
