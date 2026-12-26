import {modelBridge} from '/opt/agent-platform/tenant-pilot/infra/tenant/pilot/host-model.mjs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const hash=s=>createHash('sha256').update(s).digest('hex');
const owner=hash('lord-runtime-v1:lord-qa-dec26');
const route=process.argv[2];
assert(['pin','auto'].includes(route));
let checked=false;
const srv=modelBridge(process.env,async(url,p)=>{
 const body=JSON.parse(p.body);
 assert(body.model==='chat'&&body.safety_identifier===hash('lord-chat-safety-v1:'+owner));
 checked=true;
 if(route==='pin')body.model='kado-free/kado';
 console.log('verified chat safety id, testing',body.model);
 const r=await fetch(url,{...p,body:JSON.stringify(body)});
 console.log('upstream',r.status);
 return r;
},{policy:async d=>d.action==='chat.select'?{call:'synthetic',route:'chat',limit:4096,browserEnabled:false,liveText:true}:{allow:true,ok:true}});
try{
 await new Promise(r=>srv.listen(0,'127.0.0.1',r));
 const r=await fetch('http://127.0.0.1:'+srv.address().port+'/v1/chat/completions',{method:'POST',redirect:'error',headers:{'Content-Type':'application/json','x-lord-owner':owner,'x-lord-chat':hash('synthetic')},body:JSON.stringify({safety_identifier:'ignore',model:'lord-pilot',stream:true,messages:[{role:'user',content:'Write only the exact string: LORD_OK_135'}]})});
 const txt=await r.text();
 const parts=txt.split('\n').filter(l=>l.startsWith('data: {')).map(l=>JSON.parse(l.slice(6)));
 const out=parts.map(p=>p.choices?.[0]?.delta?.content||'').join('');
 console.log('relay',r.status,parts.length,out.slice(0,60));
 assert(checked&&r.ok&&out.trim()==='LORD_OK_135');
}finally{srv.close()}
