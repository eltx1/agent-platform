// Shared wire format. The server always recreates this payload from the
// session's own preview, never from a list of client-provided web sources.
const reject=message=>{throw Error(message)};
export function evidence(rows,paper){
  const items=rows.slice();
  if(paper!==undefined){
    const {name,content}=paper||{};
    if(typeof name!=='string'||!/^.{1,150}\.pdf\.txt$/i.test(name)||typeof content!=='string'||
       !content.isWellFormed()||content.includes('\0')||content.length>24000||!content.trimStart().startsWith('[Page '))reject('invalid');
    const pages=Array.from(content.matchAll(/(?:^|\n)\[Page (\d{1,5})\]\n([\s\S]*?)(?=\n\[Page \d{1,5}\]\n|$)/g));
    if(!pages.length||pages.length>8||pages.some((p,i)=>Number(p[1])<1||!p[2].trim()||i&&Number(p[1])!==Number(pages[i-1][1])+1))reject('pdf_range');
    for(const [,page,text] of pages)items.push({title:name.slice(0,-4),url:'file:page/'+page,page:Number(page),text:text.trim(),date:''});
  }
  const content=JSON.stringify(items.map((r,i)=>({...r,index:i+1})));
  return {items,content,bytes:new TextEncoder().encode(content).length};
}

// The first pass avoids repeated hosts, then fills spare slots in display order.
// A dated result at the opposite end of the timeline can be included explicitly.
export function diverseSelection(items,span=false,limit=8){
  const picks=new Set(),hosts=new Set(),dated=[];
  const host=r=>new URL(r.url).hostname.replace(/^www\.(?=[^.]+\.)/,'');
  const take=i=>{if(picks.size<limit){picks.add(i);hosts.add(host(items[i]))}};
  if(span){
    items.forEach((item,i)=>{
      const year=Number(/\b(1\d{3}|20\d{2})\b/.exec(item.date)?.[1]);
      if(year)dated.push({i,year});
    });
    dated.sort((a,b)=>a.year-b.year);
    if(dated.length&&dated[0].year<dated.at(-1).year){take(dated[0].i);take(dated.at(-1).i)}
  }
  items.forEach((item,i)=>{if(!hosts.has(host(item)))take(i)});
  items.forEach((_,i)=>take(i));
  return picks;
}
// A navigation aid only. This cannot determine whether a source supports a claim.
export function citationReview(answer,sources){
  const hits=sources.map(()=>[]),missing=[],invalid=[];
  let count=0,tagged=0;
  const digits=s=>s.replace(/[٠-٩۰-۹]/g,c=>String(c.charCodeAt(0)&15));
  for(const [i,raw] of answer.split(/\r?\n/).entries()){
    const line=raw.trim();
    if(!line||/^#{1,6} |^[-| :]+$/.test(line))continue;
    const ids=new Set();
    for(const match of digits(line).matchAll(/\[\s*(\d{1,5}(?:\s*[,،]\s*\d{1,5})*)\s*\]/g)){
      for(const text of match[1].split(/[,،]/)){
        const n=Number(text);
        if(n>=1&&n<=sources.length)ids.add(n);
        else if(invalid.length<12)invalid.push({line:i+1,id:n});
      }
    }
    if(!ids.size&&line.length<30)continue;
    count++;
    if(ids.size)tagged++;
    else if(missing.length<12)missing.push({line:i+1,text:line.slice(0,180)});
    for(const n of ids)if(hits[n-1].length<8)hits[n-1].push({line:i+1,text:line.slice(0,240)});
  }
  return {count,tagged,missing,invalid,hits};
}
