import {archive} from './documents.js';
import {attachment} from './app-lab.js';
const typeset='http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const encode=text=>new TextEncoder().encode(text);
const reject=()=>{throw Error('translation')};

// Copy untouched compressed entries of the owner's original package. Only
// word/document.xml is replaced, using textContent on validated text nodes.
function repack(file,entries,xml){
  const parts=[],directory=[];
  const data=encode(xml);
  let crc=-1,pos=0,central=0;
  for(const byte of data){
    crc^=byte;
    for(let n=0;n<8;n++)crc=crc&1?(crc>>>1)^0xedb88320:crc>>>1;
  }
  function header(len){
    const b=new DataView(new ArrayBuffer(len));
    return {bytes:b.buffer,w:(i,x)=>b.setUint16(i,x,true),d:(i,x)=>b.setUint32(i,x,true)};
  }
  for(const [path,entry] of entries){
    if(![0,8].includes(entry.method)||entry.method===0&&entry.bytes!==entry.size||
       /[\x00-\x1f:]|^word\/(?:activeX|embeddings)\/|^_xmlsignatures\/|\.bin$/i.test(path))reject();
    const name=encode(path),changed=path==='word/document.xml';
    if(name.length>4096)reject();
    const x=changed?{size:data.length,bytes:data.length,crc:~crc,method:0}:entry;
    const a=header(30),b=header(46);
    a.d(0,0x04034b50);b.d(0,0x02014b50);b.w(4,20);
    for(const [item,o] of [[a,4],[b,6]]){
      item.w(o,20);item.w(o+2,2048);item.w(o+4,x.method);item.w(o+8,33);
      item.d(o+10,x.crc);item.d(o+14,x.bytes);item.d(o+18,x.size);item.w(o+22,name.length);
    }
    b.d(42,pos);
    parts.push(a.bytes,name,changed?data:file.slice(entry.offset,entry.offset+entry.bytes));directory.push(b.bytes,name);
    pos+=30+name.length+x.bytes;central+=46+name.length;
  }
  const end=header(22);end.d(0,0x06054b50);end.w(8,entries.size);end.w(10,entries.size);end.d(12,central);end.d(16,pos);
  return new Blob([...parts,...directory,end.bytes],{type:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'});
}
export async function translationSource(file){
  if(!file?.size||file.size>12*1024*1024||!file.name.toLowerCase().endsWith('.docx'))reject();
  const {entries,xml}=await archive(file);
  const doc=await xml('word/document.xml');
  if(doc.documentElement.namespaceURI!==typeset)reject();
  const nodes=Array.from(doc.getElementsByTagNameNS(typeset,'t')).filter(n=>n.textContent.trim());
  if(!nodes.length||nodes.length>300)reject();
  const id=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer())).slice(0,12),
    x=>x.toString(16).padStart(2,'0')).join('');
  const label=i=>'L'+String(i+1).padStart(3,'0');
  const input=nodes.map((n,i)=>label(i)+' '+n.textContent.trim().replace(/\s+/gu,' ')).join('\n');
  return {id,input:attachment('translation.txt',input),count:nodes.length,apply(expected,answer){
    if(expected!==id||typeof answer!=='string')reject();
    const lines=answer.trim().split(/\r?\n/);
    if(lines.length!==nodes.length)reject();
    const translated=lines.map((line,i)=>{
      const prefix=label(i)+' ',body=line.slice(prefix.length).trim();
      if(!line.startsWith(prefix)||!body||/[\x00-\x1f]/.test(body))reject();
      return body;
    });
    nodes.forEach((node,i)=>{
      node.textContent=node.textContent.replace(/\S[\s\S]*$/u,()=>translated[i]+node.textContent.match(/\s*$/u)[0]);
    });
    return repack(file,entries,new XMLSerializer().serializeToString(doc));
  }};
}
