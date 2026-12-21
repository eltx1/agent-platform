import {parallelSearch} from './parallel-search.mjs';
import {bounded} from './work-sources.mjs';
const fail=(status=400,code='invalid')=>{throw Object.assign(Error(code),{status,code})};
const plain=(s,n)=>String(s||'').replace(/<[^>]*>/g,' ').replace(/\s+/gu,' ').trim().slice(0,n);
const domain=/^(?:[a-z0-9-]{1,63}\.)+[a-z]{2,63}$/;
// A filter and its matching result must agree on the host used for deduplication.
// Keep "www.org" intact: "org" alone is not a domain.
export const researchHost=host=>host.startsWith('www.')&&domain.test(host.slice(4))?host.slice(4):host;
export function sources(rows,domains=[],limit=9){
  const seen=new Set(),counts=new Map(),items=[];
  for(const r of rows){
    try{
      const u=new URL(r.url),host=researchHost(u.hostname);
      if(u.protocol!=='https:'||u.username||u.password||u.port||u.href.length>700||
         !domain.test(host)||/(?:^|\.)(local|internal|lan|test|onion|localhost|invalid|home|corp|lordai\.net)$/.test(host)||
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
      items.push({url:u.href,title,text,date:plain(r.date,30)});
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
export async function research({query,domains='',parallel=false,deep=false,angles=[],period='all'},native,{key=process.env.BRAVE_SEARCH_API_KEY,transport=fetch,allowed=()=>true,measure=(_,run)=>run()}={}){
  if(typeof parallel!=='boolean'||typeof query!=='string'||!query.trim()||query.length>250||typeof domains!=='string'||domains.length>500)fail();
  if(typeof deep!=='boolean'||!Array.isArray(angles)||angles.length>2||
    angles.some(q=>typeof q!=='string'||!q.trim()||q.length>140||/[\n\r]/.test(q))||!['all','recent','archive'].includes(period))fail();
  const only=[...new Set(domains.toLowerCase().split(/[,،\s]+/).filter(Boolean).map(researchHost))];
  if(only.length>5||only.some(x=>!domain.test(x)))fail();
  const q=query.trim()+(only.length?' ('+only.map(h=>'site:'+h).join(' OR ')+')':'');
  const read=(url,params,headers)=>bounded(transport,url+'?'+new URLSearchParams(params),
    {headers:{'User-Agent':'LordAI/1.0 (https://lordai.net)',Accept:'application/json',...headers}});
  if(!allowed())fail(403,'forbidden');
  const names=['native'],termSearch=term=>measure('research.native',()=>native(term));
  const providers=[async()=>{
    const primary=await termSearch(q);
    if(!deep||!angles.length)return primary;
    // A workspace has one native inspection slot. Reuse it sequentially.
    const streams=[primary];
    for(const term of new Set(angles)){
      if(!allowed())fail(403,'forbidden');
      if(term.trim()===query.trim())continue;
      try{streams.push(await termSearch(term.trim()+q.slice(query.trim().length)))}
      catch(e){if(e.status===403||e.status===409)throw e}
    }
    return interleave(streams.filter(Array.isArray).map(s=>s.slice(0,10)));
  }];
  if(key)names.push('brave');
  if(key)providers.push(async()=>{
    const r=await read('https://api.search.brave.com/res/v1/web/search',{q,count:16,text_decorations:false},{'X-Subscription-Token':key});
    return r.web.results.map(x=>({title:x.title,url:x.url,text:x.description,date:x.age}));
  });
  const generalCount=providers.length;
  if(!only.length){
    names.push('wiki','crossref');
    providers.push(async()=>{
      const base=/[\u0600-\u06ff]/.test(q)?'https://ar.wikipedia.org':'https://en.wikipedia.org';
      const r=await read(base+'/w/api.php',{action:'query',list:'search',srsearch:q,srlimit:4,format:'json'});
      return r.query.search.map(x=>({title:x.title,text:x.snippet,url:base+'/?curid='+x.pageid}));
    },async()=>{
      const r=await read('https://api.crossref.org/works',{'query.bibliographic':q,rows:6,
        select:'URL,title,resource,publisher,published,abstract,container-title'});
      return r.message.items.map(x=>{
        const item={title:x.title?.[0],text:x.abstract||x['container-title']?.[0]||x.publisher,
          date:x.published?.['date-parts']?.[0]?.join('-')};
        // DOI links share a resolver host even when publishers are independent.
        // Use Crossref's deposited landing page, not a network request to the DOI.
        return sources([{...item,url:x.resource?.primary?.URL}])[0]??{...item,url:x.URL};
      });
    });
  }
  if(deep&&!only.length){
    const topic=angles[0]||query;
    names.push('datacite','pmc');
    providers.push(async()=>{
      const r=await read('https://api.datacite.org/dois',{query:topic,'page[size]':7});
      return r.data.map(({attributes:a})=>({title:a.titles?.[0]?.title,url:a.url||'https://doi.org/'+a.doi,
        text:a.descriptions?.[0]?.description||a.publisher,date:a.publicationYear}));
    },async()=>{
      const r=await read('https://www.ebi.ac.uk/europepmc/webservices/rest/search',
        {query:angles[1]||topic,format:'json',resultType:'core',pageSize:7});
      return r.resultList.result.filter(x=>/^[a-z0-9]+$/i.test(x.source)&&/^[a-z0-9]+$/i.test(x.id))
        .map(x=>({title:x.title,text:x.abstractText||x.journalTitle,date:x.firstPublicationDate||x.pubYear,
          url:'https://europepmc.org/article/'+x.source+'/'+x.id}));
    });
    if(angles.length)names.push('crossref');
    if(angles.length)providers.push(async()=>{
      const year=new Date().getUTCFullYear();
      const r=await read('https://api.crossref.org/works',{'query.bibliographic':angles.at(-1),rows:8,
        ...(period==='all'?{}:{filter:period==='recent'?'from-pub-date:'+(year-2):'until-pub-date:'+(year-3)})});
      return r.message.items.map(x=>({title:x.title?.[0],url:x.resource?.primary?.URL||x.URL,
        text:x.abstract||x['container-title']?.[0]||x.publisher,date:x.published?.['date-parts']?.[0]?.join('-')}));
    });
  }
  // Start indexes alongside the gateway, never delay an opted-in Parallel request
  // on the slowest academic index. Permission and busy responses take priority.
  const run=(fn,i)=>i===0?fn():measure('research.'+names[i],fn);
  const pending=providers.map(run);
  const indexesDone=Promise.allSettled(pending.slice(generalCount));
  const results=await Promise.allSettled(pending.slice(0,generalCount));
  const rows=r=>r.status==='fulfilled'&&Array.isArray(r.value)?r.value:[];
  const generalStreams=results.map(rows);
  const general=sources(deep?byPriority(interleave(generalStreams),period):generalStreams.flat(),only,deep?48:9);
  // Supplement sparse general results only on explicit request. A disabled
  // workspace or revoked permission cannot fall through to another provider.
  if(!allowed()||results[0].reason?.status===403)fail(403,'forbidden');
  let extra=[];
  const hosts=new Set(general.map(x=>researchHost(new URL(x.url).hostname)));
  if(parallel&&(deep||hosts.size<2)&&results[0].reason?.status!==409){
    try{
      const matches=await measure('research.parallel',()=>parallelSearch(q,transport,allowed,deep?angles.map(a=>a+q.slice(query.trim().length)):[]));
      extra=sources(deep?byPriority(matches,period):matches,only,deep?20:9);
    }catch{}
    if(!allowed())fail(403,'forbidden');
  }
  const indexed=(await indexesDone).map(rows);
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
  return {items,via,limited:!via.some(x=>['native','brave','parallel'].includes(x)),parallelUsed:via.includes('parallel'),checked:new Date().toISOString().slice(0,10)};
}
const norm=s=>s.normalize('NFKD').toLowerCase().replace(/[\p{M}ـ]/gu,'').replace(/[أإآٱ]/g,'ا').replace(/ى/g,'ي')
  .replace(/ة/g,'ه').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
export function rankMemory(query,note,related=false){
  if(typeof query!=='string'||query.length>200||!norm(query))fail();
  const needle=norm(query),keys=[...new Set(needle.split(' '))];
  return note.split(/\n+/).map(text=>{
    const hay=norm(text),tokens=hay.split(' ');
    const score=(hay.includes(needle)?8:0)+keys.reduce((sum,k)=>sum+(tokens.includes(k)?3:k.length>=3&&tokens.some(t=>t.includes(k))?1:0),0);
    return {text,score};
  }).filter(x=>x.text.trim()&&(related||x.score)).sort((a,b)=>b.score-a.score).slice(0,10).map(x=>x.text);
}
