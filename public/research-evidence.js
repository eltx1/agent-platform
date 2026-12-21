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
// Review individual statements and page references. Matching a citation
// to an evidence row does not prove that the passage supports the claim.
export function citationReview(answer,sources){
  const hits=sources.map(()=>[]),missing=[],invalid=[],pages=[];
  let count=0,tagged=0;
  const digits=s=>s.replace(/[٠-٩۰-۹]/g,c=>String(c.charCodeAt(0)&15));
  const page=/(?:^|[\s(،,])(?:p(?:age)?\.?|ص(?:فحة)?\.?|الصفحة)\s*(\d{1,5})\s*\)?$/iu;
  const tail=/^\s*(?:[،,]\s*)?\(?\s*(?:p(?:age)?\.?|ص(?:فحة)?\.?|الصفحة)\s*(\d{1,5})(?!\d)/iu;
  const citation=/\[\s*(\d{1,5}(?:\s*[-–—]\s*\d{1,5})?(?:\s*[,،]\s*\d{1,5}(?:\s*[-–—]\s*\d{1,5})?)*)(?:\s*[,،]\s*(?:p(?:age)?\.?|ص(?:فحة)?\.?|الصفحة)\s*(\d{1,5}))?\s*\]/giu;
  for(const [i,raw] of answer.split(/\r?\n/).entries()){
    const line=raw.trim();
    if(!line||/^#{1,6} |^[-| :]+$/.test(line))continue;
    // Keep a trailing reference with its sentence. A page abbreviation
    // followed by a number is not a sentence boundary.
    for(const part of line.split(/(?<!\bp\.)(?<!ص\.)(?<=[.!?؟。])\s+(?!\[)/iu)){
      const sentence=digits(part),ids=new Set();
      let flagged=false;
      for(const match of sentence.matchAll(citation)){
        const supplied=match[2]??tail.exec(sentence.slice(match.index+match[0].length,match.index+match[0].length+32))?.[1]
          ??page.exec(sentence.slice(Math.max(0,match.index-32),match.index))?.[1];
        for(const text of match[1].split(/[,،]/)){
          // Validate the whole range before crediting any of its sources.
          // A report can include up to twelve web rows and eight PDF pages.
          const [start,end=start]=text.split(/[-–—]/u).map(Number);
          if(start<1||end<start||end>sources.length||end-start>=20){
            if(invalid.length<12)invalid.push({line:i+1,id:start===end?start:text.trim()});
            flagged=true;continue;
          }
          for(let n=start;n<=end;n++){
            const expected=sources[n-1].page;
            if(expected&&Number(supplied)!==expected){
              if(pages.length<12)pages.push({line:i+1,id:n,expected,actual:supplied==null?null:Number(supplied)});
              flagged=true;
            }
            ids.add(n);
          }
        }
      }
      if(!ids.size&&!flagged&&part.length<30&&!/\p{N}[%٪]|\p{L}.{3,}\p{N}/u.test(part))continue;
      count++;
      if(ids.size&&!flagged)tagged++;
      else if(!ids.size&&!flagged&&missing.length<12)missing.push({line:i+1,text:part.slice(0,180)});
      for(const n of ids)if(hits[n-1].length<8)hits[n-1].push({line:i+1,text:part.slice(0,240)});
    }
  }
  return {count,tagged,missing,invalid,pages,hits};
}
