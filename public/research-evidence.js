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
