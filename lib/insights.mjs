// The web release can be ahead of the host. Rebuild a minimal, owner-scoped
// projection here even if the private broker starts returning richer objects.
export function projectInsights(raw,days){
  const fail=()=>{throw Object.assign(Error('unverified'),{status:502,code:'unverified'})};
  const object=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
  const count=x=>Number.isSafeInteger(x)&&x>=0;
  const fields=['usage','tools','channels','nodes','voice','search'];
  if(!object(raw)||![7,30].includes(days)||raw.days!==days||fields.every(k=>raw[k]===null))fail();
  function numbers(obj,keys){
    if(obj===null)return null;
    if(!object(obj)||!keys.every(k=>count(obj[k])))fail();
    return Object.fromEntries(keys.map(k=>[k,obj[k]]));
  }
  const tools=numbers(raw.tools,['calls','browser','sessionStatus']);
  const channels=numbers(raw.channels,['configured','running']);
  const nodes=numbers(raw.nodes,['paired','connected']);
  const {voice,search}=raw;
  if(tools&&tools.browser+tools.sessionStatus>tools.calls||channels&&channels.running>channels.configured||
     voice!==null&&(!object(voice)||typeof voice.enabled!=='boolean'||typeof voice.configured!=='boolean')||
     ![null,'disabled','unavailable','native','managed','external'].includes(search))fail();
  const usage=numbers(raw.usage,['tokens','input','output','cacheRead','cacheWrite']);
  if(usage){
    const rows=raw.usage.daily;
    if(!Array.isArray(rows)||rows.length>days)fail();
    const now=Date.now(),valid=new Set();
    // A report requested at the end of a UTC day can finish after midnight.
    for(let i=0;i<days;i++)valid.add(new Date(now-i*86400000).toISOString().slice(0,10));
    valid.add(new Date(now-120000-(days-1)*86400000).toISOString().slice(0,10));
    let sum=0,last='';
    usage.daily=[];
    for(const row of rows){
      if(!object(row)||!valid.has(row.date)||row.date<=last||!count(row.tokens))fail();
      last=row.date;sum+=row.tokens;
      usage.daily.push({date:row.date,tokens:row.tokens});
    }
    if(sum!==usage.tokens)fail();
  }
  return {days,usage,tools,channels,nodes,voice:voice&&{enabled:voice.enabled,configured:voice.configured},search};
}
