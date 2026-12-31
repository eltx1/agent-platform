import {parallelSearch} from './parallel-search.mjs';
import {bounded} from './work-sources.mjs';
import {setTimeout as delay} from 'node:timers/promises';
const fail=(status=400,code='invalid')=>{throw Object.assign(Error(code),{status,code})};
// Crossref public list queries permit one request per second, one in flight.
// Share the slot across searches in this web process, never cache query/results.
const slots=new WeakMap();
function crossrefList(transport,allowed,read,cutoff){
  let slot=slots.get(transport);
  if(!slot){slot={tail:Promise.resolve(),next:0,depth:0};slots.set(transport,slot)}
  if(slot.depth>=6)return Promise.reject(Error('Index busy'));
  slot.depth++;
  const limit=AbortSignal.any([cutoff,AbortSignal.timeout(18000)]);
  const pending=slot.tail.then(async()=>{
    const wait=Math.ceil(slot.next-performance.now());
    if(wait>0)await delay(wait,undefined,{signal:limit});
    limit.throwIfAborted();
    if(!allowed())fail(403,'forbidden');
    slot.next=performance.now()+1005;
    return read((url,opts)=>transport(url,{...opts,signal:AbortSignal.any([limit,opts.signal])}));
  }).finally(()=>{slot.depth--});
  slot.tail=pending.then(()=>{},()=>{});
  // Expire even behind a slow earlier request. Expired work cannot dispatch.
  return new Promise((resolve,reject)=>{
    const timeout=()=>reject(Error('Index busy'));
    limit.addEventListener('abort',timeout,{once:true});
    pending.then(resolve,reject).finally(()=>limit.removeEventListener('abort',timeout));
  });
}
const plain=(s,n)=>(typeof s==='string'||Number.isFinite(s)?String(s):'').slice(0,16000)
  .replace(/<[^>]{0,1024}>/g,' ').replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/gu,' ')
  .replace(/\s+/gu,' ').trim().slice(0,n).toWellFormed();
const domain=/^(?:[a-z0-9-]{1,63}\.)+[a-z]{2,63}$/;
// A filter and its matching result must agree on the host used for deduplication.
// Keep "www.org" intact: "org" alone is not a domain.
export const researchHost=host=>host.startsWith('www.')&&domain.test(host.slice(4))?host.slice(4):host;
export function sources(rows,domains=[],limit=9){
  const seen=new Set(),counts=new Map(),items=[];
  for(const r of rows){
    try{
      if(typeof r?.url!=='string'||r.url.length>1024||/[\x00-\x20\\]/.test(r.url))continue;
      const u=new URL(r.url),host=researchHost(u.hostname);
      if(u.protocol!=='https:'||u.username||u.password||u.port||u.href.length>700||
         !domain.test(host)||/(?:^|\.)(local|localdomain|private|arpa|intranet|alt|internal|lan|test|example|onion|localhost|invalid|home|corp|lordai\.net)$/.test(host)||
         [...u.searchParams.keys()].some(k=>/token|pass|auth|code|key|secret|session|sig(nature)?|credential/i.test(k))||
         domains.length&&!domains.some(d=>host===d||host.endsWith('.'+d)))continue;
      u.hash='';
      // Collapse campaign-tagged copies for ranking, without changing the link we display.
      const canonical=new URL(u);
      for(const k of [...canonical.searchParams.keys()])if(/^(?:utm_.+|fbclid|gclid)$/i.test(k))canonical.searchParams.delete(k);
      canonical.hostname=host;
      if(seen.has(canonical.href)||(counts.get(host)||0)>=3)continue;
      const title=plain(r.title,180),text=plain(r.text,600);
      if(!title||!text)continue;
      seen.add(canonical.href);counts.set(host,1+(counts.get(host)||0));
      items.push({url:u.href,title,text,date:plain(r.date,30),
        ...(['metadata','abstract'].includes(r.kind)?{kind:r.kind}:{})});
      if(items.length===limit)break;
    }catch{}
  }
  return items;
}
function interleave(streams){
  return Array.from({length:Math.max(0,...streams.map(s=>s.length))},(_,i)=>streams.map(s=>s[i]).filter(Boolean)).flat();
}
function byPriority(rows,period){
  if(period==='all')return rows;
  const year=r=>Number(/\b(1[0-9]{3}|20\d{2})\b/.exec(r?.date)?.[1])||0;
  const score=r=>year(r)?(period==='recent'?year(r):-year(r)):-Infinity;
  return [...rows].sort((a,b)=>score(b)-score(a));
}
// Deposited landing pages can be absent, HTTP-only, signed, or malformed.
// Prefer a safe publisher link, otherwise keep the HTTPS DOI resolver.
function scholarly({title,description,publisher,url,doi,date}){
  const abstract=plain(description,600);
  const item={title,date,text:abstract||plain(publisher,600),kind:abstract?'abstract':'metadata'};
  return sources([{...item,url},{...item,url:doi}],[],1)[0];
}
// Read only public DOI metadata. A compact second request is allowed
// on a transient upstream failure, a timeout or an oversized response.
// A refusal or a rate limit always ends the attempt. Raw responses, URLs,
// user terms and exception messages must never reach diagnostics.
async function dataCite(topic,transport,allowed,cutoff){
  const deadline=AbortSignal.any([cutoff,AbortSignal.timeout(14000)]);
  for(const compact of [false,true]){
    deadline.throwIfAborted();
    if(!allowed())fail(403,'forbidden');
    const params=new URLSearchParams({query:topic,'page[size]':compact?3:10,
      'fields[dois]':'doi,titles,url,publicationYear,publisher'+(compact?'':',descriptions')});
    let diagnostic='network';
    const attempt=AbortSignal.timeout(compact?6800:6500);
    try{
      const data=await bounded(async (url,options)=>{
        const r=await transport(url,{...options,signal:AbortSignal.any([options.signal,deadline,attempt])});
        diagnostic=r.ok?'response':r.status===429?'rate':r.status===403||r.status===401?'denied':
          [502,503,504].includes(r.status)?'outage':'rejected';
        if(r.headers.get('retry-after')&&!r.ok)diagnostic='rate';
        return r;
      },'https://api.datacite.org/dois?'+params,
        {headers:{'User-Agent':'LordAI/1.0 (https://lordai.net)',Accept:'application/vnd.api+json, application/json'}});
      if(!Array.isArray(data?.data))throw Error();
      return data;
    }catch(e){
      const reason=attempt.aborted||deadline.aborted?'timeout':e.code==='too_large'?'size':diagnostic;
      if(compact||deadline.aborted||!['outage','timeout','size','network'].includes(reason))
        throw Object.assign(Error('Index unavailable'),{indexReason:reason});
      await delay(350,undefined,{signal:deadline});
    }
  }
}
function researchIssue(source,error){
  if(source==='datacite'&&['rate','denied','timeout','outage','network','size','response','rejected'].includes(error?.indexReason))
    return error.indexReason;
  if(error?.name==='TimeoutError')return 'timeout';
  if(source==='native'&&error?.status===409)return 'busy';
  if(error?.status===429)return 'rate';
  return 'unavailable';
}
export async function research({query,domains='',parallel=false,deep=false,angles=[],period='all'},native,{key,allowMetered=()=>false,transport=fetch,allowed=()=>true,measure=(_,run)=>run(),nativeBatch=false,indexGraceMs=4500}={}){
  const term=(q,n)=>typeof q==='string'&&q.isWellFormed()&&q.trim()&&q.length<=n&&!/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/u.test(q);
  if(typeof parallel!=='boolean'||!term(query,250)||typeof domains!=='string'||domains.length>500)fail();
  if(typeof deep!=='boolean'||!Array.isArray(angles)||angles.length>2||
    angles.some(q=>!term(q,140))||!['all','recent','archive'].includes(period))fail();
  const only=[...new Set(domains.toLowerCase().split(/[,،\s]+/).filter(Boolean).map(researchHost))];
  if(only.length>5||only.some(x=>!domain.test(x)))fail();
  const suffix=only.length?' ('+only.map(h=>'site:'+h).join(' OR ')+')':'';
  const q=query.trim()+suffix;
  angles=deep?[...new Set(angles.map(a=>a.trim()))].filter(a=>a!==query.trim()):[];
  const terms=angles.map(a=>a+suffix);
  const read=(url,params,headers,send=transport)=>bounded(send,url+'?'+new URLSearchParams(params),
    {headers:{'User-Agent':'LordAI/1.0 (https://lordai.net)',Accept:'application/json',...headers}});
  if(!allowed())fail(403,'forbidden');
  const names=['native'],termSearch=(term,others)=>measure('research.native',()=>native(term,others));
  const providers=[async()=>{
    if(nativeBatch&&terms.length)return termSearch(q,terms);
    const primary=await termSearch(q);
    if(!terms.length)return primary;
    // Previous broker releases have a single native inspection slot.
    const streams=[primary];
    for(const term of terms){
      if(!allowed())fail(403,'forbidden');
      try{streams.push(await termSearch(term))}
      catch(e){if([403,409,429].includes(e.status))throw e}
    }
    return interleave(streams.filter(Array.isArray).map(s=>s.slice(0,10)));
  }];
  // A configured key is not proof of free use. A queued provider may start
  // after the user's plan or permissions have changed.
  if(key&&allowMetered()===true){
    names.push('brave');
    providers.push(async()=>{
      if(!allowed()||allowMetered()!==true)return [];
      const r=await read('https://api.search.brave.com/res/v1/web/search',{q,count:16,text_decorations:false},{'X-Subscription-Token':key});
      return r.web.results.map(x=>({title:x.title,url:x.url,text:x.description,date:x.age}));
    });
  }
  const generalCount=providers.length;
  // Only optional public indexes share this deadline. Never abandon native
  // authorization, account policy, busy signals or an opted-in paid search.
  const stop=new AbortController(),cutoff=stop.signal;
  const optional=(url,opts)=>transport(url,{...opts,signal:AbortSignal.any([cutoff,opts.signal])});
  if(!only.length){
    const year=new Date().getUTCFullYear();
    const crossref=(phrase,filter)=>crossrefList(transport,allowed,async send=>{
      const r=await read('https://api.crossref.org/works',{'query.bibliographic':phrase,rows:deep?8:6,
        select:'URL,title,resource,publisher,published,abstract,container-title',...(filter?{filter}:{})},undefined,send);
      return r.message.items.map(x=>scholarly({title:x?.title?.[0],description:x?.abstract,
        publisher:x?.['container-title']?.[0]||x?.publisher,date:x?.published?.['date-parts']?.[0]?.join('-'),
        url:x?.resource?.primary?.URL,doi:x?.URL})).filter(Boolean);
    },cutoff);
    names.push('wiki','crossref');
    providers.push(async()=>{
      const base=/[\u0600-\u06ff]/.test(q)?'https://ar.wikipedia.org':'https://en.wikipedia.org';
      const r=await read(base+'/w/api.php',{action:'query',list:'search',srsearch:q,srlimit:4,format:'json'},undefined,optional);
      // A curid lookup redirects. Native Web Fetch requires the original
      // destination, so construct a page link from the returned article title.
      return r.query.search.filter(x=>typeof x?.title==='string'&&x.title.trim()&&!/^\.+$/.test(x.title))
        .map(x=>({title:x.title,text:x.snippet,url:base+'/wiki/'+encodeURIComponent(x.title.replaceAll(' ','_'))}));
    },()=>crossref(q,deep&&period==='all'?'from-pub-date:'+(year-2):null));
    if(deep){
      // Search both sides of a time boundary in balanced mode. Keep the main
      // question in structured indexes: a "recent studies" suffix often
      // eliminates all matches in a metadata or abstract search.
      const compact=s=>s.replace(/[^\p{L}\p{N}]+/gu,' ').trim();
      const topic=compact(q)||q;
      names.push('datacite','pmc','crossref');
      providers.push(async()=>{
        const r=await dataCite(topic,transport,allowed,cutoff);
        return r.data.slice(0,10).map(row=>{
          const a=row?.attributes;
          if(!a)return null;
          const descriptions=Array.isArray(a.descriptions)?a.descriptions:[];
          const abstract=descriptions.find(x=>x?.descriptionType==='Abstract')?.description;
          const doi=a.doi||row.id;
          const record=scholarly({title:a.titles?.[0]?.title,date:a.publicationYear,
            publisher:a.publisher?.name||a.publisher,description:abstract||descriptions[0]?.description,
            url:a.url,doi:typeof doi==='string'&&doi?'https://doi.org/'+doi:undefined});
          if(record&&!abstract)record.kind='metadata';
          return record;
        }).filter(Boolean);
      },async()=>{
        const r=await read('https://www.ebi.ac.uk/europepmc/webservices/rest/search',
          {query:topic,format:'json',resultType:'core',pageSize:7},undefined,optional);
        return r.resultList.result.filter(x=>x?.source&&x.id&&/^[a-z0-9]+$/i.test(x.source)&&/^[a-z0-9]+$/i.test(x.id))
          .map(x=>({title:x.title,text:x.abstractText||x.journalTitle,date:x.firstPublicationDate||x.pubYear,
            kind:x.abstractText?'abstract':'metadata',url:'https://europepmc.org/article/'+x.source+'/'+x.id}));
      },()=>crossref(period==='recent'?angles[0]||q:period==='archive'?angles.at(-1)||q:q,
        period==='recent'?'from-pub-date:'+(year-2):'until-pub-date:'+(year-3)));
    }
  }
  // Start indexes alongside the gateway, never delay an opted-in Parallel request
  // on the slowest academic index. Permission and busy responses take priority.
  const run=(fn,i)=>i===0?fn():measure('research.'+names[i],fn);
  const pending=providers.map(run);
  const indexesDone=Promise.allSettled(pending.slice(generalCount).map(job=>new Promise((resolve,reject)=>{
    const expired=()=>reject(cutoff.reason);
    cutoff.addEventListener('abort',expired,{once:true});
    Promise.resolve(job).then(resolve,reject).finally(()=>cutoff.removeEventListener('abort',expired));
  })));
  const results=await Promise.allSettled(pending.slice(0,generalCount));
  const rows=r=>r.status==='fulfilled'&&Array.isArray(r.value)?r.value:[];
  const generalStreams=results.map(rows);
  const general=sources(deep?byPriority(interleave(generalStreams),period):generalStreams.flat(),only,deep?48:9);
  // Supplement sparse general results only on explicit request. A disabled
  // workspace or revoked permission cannot fall through to another provider.
  if(!allowed()||results[0].reason?.status===403){stop.abort();fail(403,'forbidden')}
  let extra=[],parallelFailed=false;
  const hosts=new Set(general.map(x=>researchHost(new URL(x.url).hostname)));
  if(parallel&&(deep||hosts.size<2)&&![409,429].includes(results[0].reason?.status)){
    try{
      const matches=await measure('research.parallel',()=>parallelSearch(q,transport,allowed,terms));
      extra=sources(deep?byPriority(matches,period):matches,only,deep?20:9);
    }catch{parallelFailed=true}
    if(!allowed())fail(403,'forbidden');
  }
  const ready=sources([...general,...extra],only,48);
  const diverse=ready.length>=3&&new Set(ready.map(x=>researchHost(new URL(x.url).hostname))).size>=2;
  const timer=diverse&&setTimeout(()=>stop.abort(new DOMException('Index deadline','TimeoutError')),indexGraceMs);
  const indexResults=await indexesDone,indexed=indexResults.map(rows);
  if(timer)clearTimeout(timer);
  if(!allowed())fail(403,'forbidden');
  const streams=[general,extra,...indexed];
  // Rank before applying the final cap so a late page is not dropped solely by arrival order.
  const items=deep?sources(byPriority(interleave(streams),period),only,24):sources(streams.flat(),only);
  // Provenance is presentation metadata only. Keep it out of the model input.
  const provenance=new Map();
  const add=(rows,name)=>{
    for(const row of rows){
      const clean=sources([row],only,1)[0];
      if(clean&&!provenance.has(clean.url))provenance.set(clean.url,name);
    }
  };
  generalStreams.forEach((s,i)=>add(s,names[i]));
  add(extra,'parallel');
  indexed.forEach((s,i)=>add(s,names[generalCount+i]));
  const via=items.map(x=>provenance.get(x.url)||'other');
  if(!items.length)fail(503,'no_sources');
  const failed=new Set([...results,...indexResults].flatMap((r,i)=>r.status==='rejected'?[names[i]]:[]));
  const issues={};
  for(const [i,r] of [...results,...indexResults].entries()){
    if(r.status==='rejected')issues[names[i]]=researchIssue(names[i],r.reason);
  }
  if(parallelFailed)failed.add('parallel');
  return {items,via,failed:[...failed],...(Object.keys(issues).length?{issues}:{}),limited:!via.some(x=>['native','brave','parallel'].includes(x)),parallelUsed:via.includes('parallel'),checked:new Date().toISOString().slice(0,10)};
}
const norm=s=>s.normalize('NFKD').toLowerCase().replace(/[\p{M}ـ]/gu,'').replace(/[أإآٱ]/g,'ا').replace(/ى/g,'ي')
  .replace(/ة/g,'ه').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
// The query never goes to the target site. Rank complete contiguous windows
// locally and keep every alternative tied to the same private preview.
export function pagePassages(text,question){
  if(typeof text!=='string'||!text.trim()||text.length>9000||!text.isWellFormed())fail(502,'unverified');
  const keys=new Set(norm(question).split(' ').filter(x=>x.length>=3));
  const passages=[];
  let best=0,high=-1;
  for(let start=0;start<text.length;){
    let end=Math.min(text.length,start+2200);
    if(end<text.length){
      const boundary=Math.max(text.lastIndexOf('\n',end),text.lastIndexOf(' ',end));
      if(boundary>start+1650)end=boundary;
      else if(/[\udc00-\udfff]/.test(text[end]))end--;
    }
    const body=text.slice(start,end).trim();
    if(body){
      const words=new Set(norm(body).split(' '));
      let score=0;
      for(const k of keys)if(words.has(k))score++;
      if(score>high){best=passages.length;high=score}
      passages.push(body);
    }
    start=end;
  }
  return {passages,best};
}
export function rankMemory(query,note,related=false){
  if(typeof query!=='string'||query.length>200||!norm(query))fail();
  const needle=norm(query),keys=[...new Set(needle.split(' '))];
  return note.split(/\n+/).map(text=>{
    const hay=norm(text),tokens=hay.split(' ');
    const score=(hay.includes(needle)?8:0)+keys.reduce((sum,k)=>sum+(tokens.includes(k)?3:k.length>=3&&tokens.some(t=>t.includes(k))?1:0),0);
    return {text,score};
  }).filter(x=>x.text.trim()&&(related||x.score)).sort((a,b)=>b.score-a.score).slice(0,10).map(x=>x.text);
}
