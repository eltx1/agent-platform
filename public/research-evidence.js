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
const passageKey=item=>(item.text??item.excerpt??'').normalize('NFKC').toLowerCase().replace(/\s+/gu,' ').trim();
const sourceHost=item=>new URL(item.url).hostname.replace(/^www\.(?=[^.]+\.)/,'');
export function evidenceProfile(items){
  const seen=new Set(),profile={passages:0,abstracts:0,metadata:0,duplicates:0};
  for(const item of items){
    if(item.fetched)profile.passages++;
    else if(item.kind==='abstract')profile.abstracts++;
    else if(item.kind==='metadata')profile.metadata++;
    const key=passageKey(item);
    if(!key)continue;
    if(seen.has(key))profile.duplicates++;
    else seen.add(key);
  }
  return profile;
}

// User-selected alternative to chronological balancing. Preserve the original
// result order and source identities. A high rank here concerns the available
// excerpt only, never the authority or independence of its publisher.
export function passageSelection(items,contextBytes=24000){
  const ranked=items.map((item,i)=>({i,host:sourceHost(item),key:passageKey(item),
    rank:item.fetched?3:item.kind==='abstract'?2:item.kind==='metadata'?0:1}))
    .filter(row=>row.key).sort((a,b)=>b.rank-a.rank||a.i-b.i);
  const picks=new Set(),hosts=new Set(),keys=new Set();
  const fits=indices=>evidence([...indices].sort((a,b)=>a-b).map(i=>items[i])).bytes<=contextBytes;
  function add(row){picks.add(row.i);hosts.add(row.host);keys.add(row.key)}
  // Start with a feasible pair to avoid one long passage crowding out
  // all corroboration. Comparisons still require two distinct hosts.
  for(const row of ranked){
    const second=ranked.find(x=>x.host!==row.host&&x.key!==row.key&&fits([row.i,x.i]));
    if(second){add(row);add(second);break}
  }
  for(const distinct of [true,false])for(const row of ranked){
    if(picks.size===8)return picks;
    if(keys.has(row.key)||(distinct&&hosts.has(row.host)))continue;
    if(fits([...picks,row.i]))add(row);
  }
  return picks;
}
export function sourceLabel(row,ar=false){
  const kind=row.page?'pdf':row.fetched?'passage':row.kind;
  const name={pdf:['صفحة من الملف','PDF page'],passage:['نص من الصفحة','Page passage'],
    abstract:['ملخّص الدراسة','Paper abstract'],metadata:['بيانات النشر','Publication metadata']};
  return (Object.hasOwn(name,kind)?name[kind]:['مقتطف بحث','Search excerpt'])[ar?0:1];
}
// Review individual statements and page references. Matching a citation
// to an evidence row does not prove that the passage supports the claim.
export function citationReview(answer,sources){
  const hits=sources.map(()=>[]),missing=[],invalid=[],pages=[],numbers=[],quotes=[];
  let count=0,tagged=0;
  const digits=s=>s.replace(/[٠-٩۰-۹]/g,c=>String(c.charCodeAt(0)&15));
  const numerals=text=>digits(text).replace(/[٫]/gu,'.').replace(/(\d)[,٬](?=\d{3}(?:\D|$))/gu,'$1')
    .match(/\d+(?:\.\d+)?/g)??[];
  const normalized=s=>digits(s.normalize('NFKC')).toLowerCase().replace(/\s+/gu,' ').trim();
  const passages=sources.map(s=>normalized(s.excerpt??s.text??''));
  const known=sources.map(s=>new Set(numerals([s.excerpt??s.text,s.date].filter(Boolean).join(' '))));
  const page=/(?:^|[\s(،,])(?:p(?:age)?\.?|ص(?:فحة)?\.?|الصفحة)\s*(\d{1,5})\s*\)?$/iu;
  const tail=/^\s*(?:[،,]\s*)?\(?\s*(?:p(?:age)?\.?|ص(?:فحة)?\.?|الصفحة)\s*(\d{1,5})(?!\d)/iu;
  const citation=/\[\s*(\d{1,5}(?:\s*[-–—]\s*\d{1,5})?(?:\s*[,،]\s*\d{1,5}(?:\s*[-–—]\s*\d{1,5})?)*)(?:\s*[,،]\s*(?:p(?:age)?\.?|ص(?:فحة)?\.?|الصفحة)\s*(\d{1,5}))?\s*\]/giu;
  const lines=answer.split(/\r?\n/);
  for(const [i,raw] of lines.entries()){
    const line=raw.trim();
    if(!line||/^#{1,6} |^[-| :]+$/.test(line))continue;
    // A Markdown table heading is not a factual assertion. Require a
    // matching separator row. Preserve numeric claims and references.
    if(line.includes('|')&&!/[\p{N}\[\]]/u.test(line)){
      const cells=s=>s.trim().replace(/^\||\|$/g,'').split('|');
      const divider=cells(lines[i+1]||'');
      if(divider.length>1&&divider.length===cells(line).length&&divider.every(x=>/^\s*:?-{3,}:?\s*$/.test(x)))continue;
    }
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
      // This lexical check only flags numbers absent from the selected
      // text. Derived figures can be valid and must be reviewed by a person.
      if(ids.size&&numbers.length<12){
        const prose=sentence.replace(citation,' ').replace(/(?:^|\s)(?:p(?:age)?\.?|ص(?:فحة)?\.?|الصفحة)\s*\d+/giu,' ')
          .replace(/^\s*\d+[.)]\s+/,'');
        const unseen=[...new Set(numerals(prose))].filter(x=>![...ids].some(n=>known[n-1].has(x)));
        if(unseen.length)numbers.push({line:i+1,ids:[...ids],values:unseen.slice(0,8)});
      }
      if(ids.size&&quotes.length<12){
        for(const found of part.matchAll(/«([^«»]{8,500})»|“([^“”]{8,500})”|"([^"]{8,500})"/gu)){
          const text=found[1]||found[2]||found[3],quote=normalized(text);
          if(quote.length>=8&&![...ids].some(n=>passages[n-1].includes(quote)))
            quotes.push({line:i+1,ids:[...ids],text:text.slice(0,240)});
          if(quotes.length>=12)break;
        }
      }
      count++;
      if(ids.size&&!flagged)tagged++;
      else if(!ids.size&&!flagged&&missing.length<12)missing.push({line:i+1,text:part.slice(0,180)});
      for(const n of ids)if(hits[n-1].length<8)hits[n-1].push({line:i+1,text:part.slice(0,240)});
    }
  }
  return {count,tagged,missing,invalid,pages,hits,numbers,quotes,used:hits.filter(x=>x.length).length,disagreements:possibleDisagreements(sources)};
}

// A local plain-text export cannot run source markup or load tracking media.
export function reportText(answer,sources,review,ar=false){
  const t=(a,b)=>ar?a:b;
  const lines=[answer,'',t('المراجع والمقتطفات المستخدمة','References and cited excerpts')];
  for(const [i,s] of sources.entries()){
    lines.push('',('['+(i+1)+'] '+s.title),s.page?t('صفحة ','Page ')+s.page:s.url);
    lines.push(sourceLabel(s,ar));
    if(s.date)lines.push(s.date);
    if(s.checked)lines.push(t('تاريخ البحث ','Retrieved ')+s.checked);
    lines.push(s.excerpt??s.text??'');
  }
  lines.push('',t('مراجعة الإحالات','Citation review'),review.tagged+' / '+review.count,
    t('المصادر المُستشهد بها ','Sources cited ')+review.used+' / '+sources.length,
    t('مطابقة الأرقام لا تثبت صحة الاستنتاجات.','Matching numbers do not establish that a claim is true.'));
  const note=(hit,label,value)=>lines.push(t('سطر ','Line ')+hit.line+' · '+label+' · '+value);
  for(const h of review.missing)note(h,t('بلا إحالة','Missing citation'),h.text);
  for(const h of review.invalid)note(h,t('مرجع غير موجود','Invalid source'),h.id);
  for(const h of review.pages)note(h,t('راجع صفحة المصدر','Check source page'),'['+h.id+'] '+h.expected);
  for(const h of review.numbers)note(h,t('أرقام غائبة عن المقتطف','Figures absent from excerpt'),h.values.join(', '));
  for(const h of review.quotes)note(h,t('اقتباس لم نجده في المقتطفات','Quote absent from cited excerpts'),'['+h.ids.join(', ')+'] '+h.text);
  if(review.disagreements?.length){
    lines.push('',t('أرقام مختلفة تستحق المراجعة','Figures to reconcile'),
      t('راجع الفترة والتعريف والنطاق، ولا تفترض أن المصدر الأكثر تكرارًا أدق.','Check periods, definitions and scope. Repetition does not establish accuracy.'));
    for(const group of review.disagreements){
      lines.push('');
      for(const item of group)lines.push('['+(item.index+1)+'] '+[item.domain,item.date,item.quote].filter(Boolean).join(' · '));
    }
  }
  return lines.join('\n').replace(/[\u202a-\u202e\u2066-\u2069]/gu,'');
}

// Compare a single measurement in a short statement. Keep both the subject
// and the trailing scope, so "in Cairo" and "in Giza" cannot silently merge.
const unitAliases=new Map([['percent','%'],['بالمئة','%'],['بالمائة','%'],['كجم','kg'],['يورو','eur'],['جنيه مصري','egp'],['دولار أمريكي','usd']]);
const multipliers=new Map([['thousand',3],['ألف',3],['million',6],['مليون',6],['billion',9],['مليار',9]]);
function measurement(raw){
 const line=raw.normalize('NFKC').toLowerCase().replace(/[٠-٩۰-۹]/gu,c=>String(c.charCodeAt(0)&15))
  .replace(/(\d)[,٬](?=\d{3}(?:\D|$))/gu,'$1').replace(/٫/gu,'.').replace(/٪/gu,'%')
  .replace(/−/gu,'-').replace(/[\u0640\u064b-\u065f]/gu,'').replace(/\s+/gu,' ').trim();
 const m=/^(.{3,110}?)\s*(?<![\d.,٬])([+-]?\d+(?:\.\d+)?)\s*(?=[%\p{L}])(?:(thousand|ألف|million|مليون|billion|مليار)(?= |$|[.,،])\s*)?(%|percent|بالمئة|بالمائة|usd|eur|egp|gbp|gb|kg|دولار أمريكي|جنيه مصري|دولار|جنيه|يورو|كجم)?(?=$|[ ,،.])(.*)$/u.exec(line);
 if(!m||(!m[3]&&!m[4]))return;
 const subject=m[1].replace(/(?:\bis|\bwas|بلغت?|تبلغ|يساوي|يعادل)\s*$/u,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
 const qualifier=m[5].replace(/^[ ,،]+|[.,، ]+$/gu,'');
 if(subject.length<3||!/[\p{L}]/u.test(subject)||/[\d.,٬][+-]?$/.test(m[1])||qualifier.length>90)return;
 const unit=unitAliases.get(m[4])??m[4]??'';
 const value=Number(m[2]+'e'+(multipliers.get(m[3])??0));
 if(!Number.isFinite(value)||Math.abs(value)>Number.MAX_SAFE_INTEGER)return;
 return {key:JSON.stringify([subject,unit,qualifier]),value};
}
export function possibleDisagreements(rows){
 const claims=new Map(),flags=[];
 for(const [index,r] of rows.slice(0,24).entries()){
  const text=r.excerpt??r.text;
  if(!/^https?:\/\//iu.test(r.url)||typeof text!=='string'||r.kind==='metadata'&&!r.fetched)continue;
  let domain;
  try{domain=sourceHost(r)}catch{continue}
  for(const raw of text.slice(0,9000).split(/[\n!؟;؛]+|\.\s+/u)){
   const quote=raw.trim();
   if(quote.length>260)continue;
   const claim=measurement(quote);
   if(!claim)continue;
   const {key,value}=claim;
   if(!claims.has(key))claims.set(key,new Map());
   const byDomain=claims.get(key);
   // Multiple values on the same host may be a time series or range.
   // Don't select an arbitrary one to contradict an outside source.
   if(!byDomain.has(domain))byDomain.set(domain,{domain,index,value,quote,date:r.date||''});
   else if(byDomain.get(domain)?.value!==value)byDomain.set(domain,null);
  }
 }
 for(const byDomain of claims.values()){
  const distinct=new Map();
  for(const item of byDomain.values())if(item&&!distinct.has(item.value))distinct.set(item.value,item);
  if(distinct.size>1)flags.push([...distinct.values()]);
  if(flags.length===5)break;
 }
 return flags;
}
