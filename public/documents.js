// Decode untrusted documents locally. Only the displayed extract and selected page images reach chat.
const bad=(code='invalid_file')=>{throw Error(code)};
const text=data=>new TextDecoder('utf-8',{fatal:true}).decode(data);
const limit=(value,max=24000)=>{if(new TextEncoder().encode(value).length>max)bad('document_long');return value};
const elements=(root,tag)=>Array.from(root.getElementsByTagNameNS('*',tag));
export async function archive(file){
  const data=new Uint8Array(await file.arrayBuffer()),view=new DataView(data.buffer);
  const u16=i=>view.getUint16(i,true),u32=i=>view.getUint32(i,true);
  let end=data.length-22;
  while(end>=Math.max(0,data.length-65557)&&u32(end)!==0x06054b50)end--;
  if(end<0||u32(end)!==0x06054b50||u16(end+10)>1024||u16(end+4)||u16(end+6))bad();
  let at=u32(end+16),total=0;
  const entries=new Map();
  for(let n=0;n<u16(end+10);n++){
    if(at+46>end||u32(at)!==0x02014b50||u16(at+8)&1)bad();
    const len=u16(at+28),name=text(data.subarray(at+46,at+46+len));
    if(entries.has(name)||/\\|(^|\/)\.\.(\/|$)|vbaProject\.bin$|^\/|^xl\/externalLinks\//i.test(name))bad();
    const pos=u32(at+42),size=u32(at+24),bytes=u32(at+20);
    if((total+=size)>32*1024*1024||u32(pos)!==0x04034b50)bad('document_long');
    const offset=pos+30+u16(pos+26)+u16(pos+28);
    if(offset+bytes>u32(end+16))bad();
    entries.set(name,{offset,bytes,size,method:u16(at+10),crc:u32(at+16)});
    at+=46+len+u16(at+30)+u16(at+32);
  }
  async function xml(name){
    const ent=entries.get(name);
    if(!ent||![0,8].includes(ent.method)||ent.size>5*1024*1024)bad();
    let stream=file.slice(ent.offset,ent.offset+ent.bytes).stream();
    if(ent.method===8)stream=stream.pipeThrough(new DecompressionStream('deflate-raw'));
    const reader=stream.getReader(),out=new Uint8Array(ent.size);
    let len=0;
    try{while(true){
      const {done,value}=await reader.read();if(done)break;
      if(len+value.length>ent.size)bad();out.set(value,len);len+=value.length;
    }}finally{await reader.cancel()}
    if(len!==ent.size)bad();
    const raw=text(out);if(/<!DOCTYPE|<!ENTITY/i.test(raw))bad();
    const doc=new DOMParser().parseFromString(raw,'application/xml');
    if(doc.getElementsByTagName('parsererror').length)bad();
    return doc;
  }
  return {xml,has:name=>entries.has(name),entries};
}
async function office(file,word){
  const {xml,has}=await archive(file);
  const rich=node=>elements(node,'t').map(t=>t.textContent).join('');
  if(word){
    const doc=await xml('word/document.xml');
    return elements(doc,'p').map(rich).join('\n');
  }
  const shared=has('xl/sharedStrings.xml')?elements(await xml('xl/sharedStrings.xml'),'si').map(rich):[];
  const refs=new Map(elements(await xml('xl/_rels/workbook.xml.rels'),'Relationship').map(x=>[x.getAttribute('Id'),x.getAttribute('Target')]));
  const sheets=elements(await xml('xl/workbook.xml'),'sheet');
  let out='';
  for(const sheet of sheets){
    if(['hidden','veryHidden'].includes(sheet.getAttribute('state')))continue;
    const ref=refs.get(sheet.getAttribute('r:id'));
    if(!ref||! /^(?:\/xl\/)?worksheets\/[^/]+\.xml$/.test(ref))bad();
    const path=ref.startsWith('/')?ref.slice(1):'xl/'+ref;
    out+='\n# '+sheet.getAttribute('name')+'\n';
    for(const row of elements(await xml(path),'row')){
      if(row.getAttribute('hidden')==='1')continue;
      const pairs=elements(row,'c').map(c=>{
        const raw=elements(c,'v')[0]?.textContent,type=c.getAttribute('t');
        const value=type==='s'?shared[Number(raw)]:type==='inlineStr'?rich(c):raw;
        return (c.getAttribute('r')||'')+'='+JSON.stringify(value??(elements(c,'f').length?'[uncalculated]':''));
      });
      out+=pairs.join('\t')+'\n';
      if(out.length>24000)bad('document_long');
    }
  }
  return out;
}
function jpeg(canvas){
  const url=canvas.toDataURL('image/jpeg',.78);
  if(url.length>1000000)bad('document_long');
  return url;
}
async function picture(file){
  const bitmap=await createImageBitmap(file);
  try{
    if(bitmap.width*bitmap.height>40000000)bad('document_long');
    const scale=Math.min(1,1600/Math.max(bitmap.width,bitmap.height));
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.round(bitmap.width*scale));canvas.height=Math.max(1,Math.round(bitmap.height*scale));
    const ctx=canvas.getContext('2d',{alpha:false});
    ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
    return jpeg(canvas);
  }finally{bitmap.close()}
}
export function pdfPageRange(count,pages=''){
  if(!Number.isSafeInteger(count)||count<1)bad();
  if(typeof pages!=='string'||pages.length>24)bad('pdf_range');
  const selection=pages.trim().replace(/[٠-٩۰-۹]/g,d=>String(d.charCodeAt(0)&15));
  let first=1,last=count;
  if(selection){
    const match=/^(\d+)(?:\s*[-–—]\s*(\d+))?$/.exec(selection);
    if(!match)bad('pdf_range');
    first=Number(match[1]);last=Number(match[2]??match[1]);
    if(first<1||first>last||last>count)bad('pdf_range');
  }
  if(last-first+1>100)bad('pdf_limit');
  return [first,last];
}
async function pdf(file,vision,pages){
  const lib=await import('/pdf-core.js?v=5.6.205');
  lib.GlobalWorkerOptions.workerSrc='/pdf-worker.js?v=5.6.205';
  const loader=lib.getDocument({data:await file.arrayBuffer(),isEvalSupported:false,useWasm:false,disableFontFace:true,enableXfa:false,maxImageSize:12000000,stopAtErrors:true});
  const timeout=setTimeout(()=>loader.destroy(),35000);
  try{
    const doc=await loader.promise;
    const [first,last]=pdfPageRange(doc.numPages,pages);
    const images=[];let content='';
    for(let i=first;i<=last;i++){
      const page=await doc.getPage(i),extract=await page.getTextContent();
      const body=extract.items.map(x=>x.str+(x.hasEOL?'\n':' ')).join('').trim();
      content+='\n[Page '+i+']\n'+body;
      if(!body){
        if(!vision)bad('vision_unavailable');
        if(images.length>=3)bad('document_long');
        const {width,height}=page.getViewport({scale:1}),viewport=page.getViewport({scale:1400/Math.max(width,height)});
        const canvas=document.createElement('canvas');canvas.width=viewport.width;canvas.height=viewport.height;
        await page.render({canvas,viewport}).promise;
        images.push(jpeg(canvas));content+='[Image '+images.length+']';
      }
      page.cleanup();limit(content);
    }
    return {content,images};
  }finally{clearTimeout(timeout);await loader.destroy()}
}
export async function documentFile(file,vision=false,pages=''){
  try{
    if(!file?.size||file.size>12*1024*1024)bad('document_long');
    const ext=file.name.split('.').pop().toLowerCase(),plain=['csv','txt','md'].includes(ext);
    let content,images=[];
    if(plain){if(file.size>24000)bad('document_long');content=text(await file.arrayBuffer())}
    else if(ext==='docx'||ext==='xlsx')content=await office(file,ext==='docx');
    else if(ext==='pdf')({content,images}=await pdf(file,vision,pages));
    else if(vision&&['jpg','jpeg','png','webp'].includes(ext)){images=[await picture(file)];content='[Image 1]'}
    else bad();
    if(!content.trim())bad();
    if(images.reduce((s,x)=>s+x.length,0)>2000000)bad('document_long');
    const name=plain?file.name:file.name.slice(0,155)+'.txt';
    return {name,content:limit(content),...(images.length?{images}:{})};
  }catch(e){if(['document_long','vision_unavailable','pdf_range','pdf_limit'].includes(e.message))throw e;bad()}
}
