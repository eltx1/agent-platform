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
