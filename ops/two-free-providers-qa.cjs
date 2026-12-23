if(process.argv[2]==='stage'){
'use strict';
const {randomUUID,createHash}=require('node:crypto');
const O='http://127.0.0.1:20128',defs=[
 {prefix:'kado-free',name:'Kado Free (Private evaluation)',base:'https://api.kado.so/v1',model:'kado',context:131072},
 {prefix:'inferaft-free',name:'Inferaft Free (Private evaluation)',base:'https://inferaft.com/v1',model:'deepseek-v4.1-flash',context:1048560}
];
let cookie;
function ok(v,m){if(!v)throw Error(m)}
async function req(p,m='GET',b,extra={}){let r=await fetch(O+p,{method:m,headers:{Origin:O,'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{}),...extra},...(b?{body:JSON.stringify(b)}:{}),signal:AbortSignal.timeout(60000)});ok(r.ok,m+' '+p.split('?')[0]+' HTTP '+r.status);if(p==='/api/auth/login'){cookie=r.headers.getSetCookie().find(x=>x.startsWith('auth_token='))?.split(';')[0];ok(cookie,'auth');return}if(m==='DELETE'){await r.body?.cancel();return}return r.json()}
async function keys(){let j=await req('/api/keys');ok(j.total===j.keys.length&&j.keys.every(k=>!k.isActive||k.allowedConnections?.length),'unrestricted key; abort');return j.keys}
const sig=c=>JSON.stringify({models:c.models,config:c.config,routes:c.routes,strategy:c.strategy});
async function inv(){let [a,n,p]=await Promise.all([req('/api/combos'),req('/api/provider-nodes?limit=200'),req('/api/providers?limit=500')]);ok(a.total===a.combos.length&&n.total===n.nodes.length&&p.total===p.connections.length,'incomplete inventory');return {a:a.combos,n:n.nodes,p:p.connections}}
function secret(label){ok(process.stdin.isTTY,'need tty');process.stdout.write('Enter '+label+' key hex (hidden): ');return new Promise((resolve,reject)=>{let s='';const cleanup=()=>{process.stdin.off('data',onData);process.stdin.setRawMode(false);process.stdin.pause()};function onData(d){for(let x of d.toString()){if(x==='\r'||x==='\n'){cleanup();process.stdout.write('\n');if(s.length%2||s.length<32)return reject(Error('invalid hex length'));return resolve(Buffer.from(s,'hex').toString())}if(x==='\x03'){cleanup();return reject(Error('cancelled'))}if(/[a-fA-F0-9]/.test(x))s+=x;else {cleanup();return reject(Error('bad hex'))}if(s.length>1000){cleanup();return reject(Error('oversize'))}}}process.stdin.setRawMode(true);process.stdin.resume();process.stdin.on('data',onData)})}
async function main(){
 await req('/api/auth/login','POST',{password:process.env.INITIAL_PASSWORD});let pre=await keys(),v=await inv();
 let before=JSON.stringify(v.a.map(c=>[c.id,sig(c)]).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))));
 ok(v.a.filter(x=>['chat','agent'].includes(x.name)).length===2,'missing production combos');
 ok(defs.every(d=>!v.n.some(n=>n.prefix===d.prefix)&&!v.p.some(p=>p.name===d.name)),'existing state; inspect before writes');
 let tokens=[];for(let d of defs){let token=await secret(d.prefix);ok(/^[A-Za-z0-9._-]{20,200}$/.test(token)&&token.length===(d.prefix==='kado-free'?42:46),'key format invalid');tokens.push(token)}
 let ids=[];
 for(let i=0;i<defs.length;i++){let d=defs[i];
 try{
 let r=await req('/api/provider-nodes','POST',{type:'openai-compatible',apiType:'chat',name:d.name,prefix:d.prefix,baseUrl:d.base});let n=r.node;ok(n?.id,'node missing');
 let j=await req('/api/provider-models','POST',{provider:n.id,modelId:d.model,modelName:d.model,isFree:true,apiFormat:'chat-completions',contextWindowOverride:d.context});ok(j.model?.id===d.model,'model missing');
 let cr=await req('/api/providers','POST',{provider:n.id,name:d.name,apiKey:tokens[i],defaultModel:d.model,providerSpecificData:{validationModelId:d.model,autoFetchModels:false,autoSync:false}},{'X-Skip-Model-Sync':'true'});tokens[i]='';let id=cr.connection?.id;ok(id,'missing connection');ids.push(id);let ka=await keys();ok(ka.every(x=>!x.allowedConnections?.includes(id)),'QA unexpectedly exposed');
 console.log('STAGED',JSON.stringify({prefix:d.prefix,model:d.model,connection:id,active:cr.connection?.isActive}));
 }catch(e){console.log('STAGE_BLOCKED',d.prefix,e.message)}
 }
 let a=await inv(),ka=await keys();ok(JSON.stringify(a.a.map(c=>[c.id,sig(c)]).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))))===before,'combos changed');
 ok(ka.every(x=>ids.every(id=>!x.allowedConnections?.includes(id))),'provider unexpectedly exposed');
 console.log('VERIFIED',JSON.stringify({added:ids.length,productionCombosUnchanged:true,productionAccess:false}));ok(ids.length===2,'provider stage incomplete')
}
main().catch(e=>{console.error('STOP',e.message);process.exitCode=1});

}else if(process.argv[2]==='probe'){
'use strict';
const {randomUUID}=require('node:crypto');
const O='http://127.0.0.1:20128',D=[{prefix:'kado-free',model:'kado'},{prefix:'inferaft-free',model:'deepseek-v4.1-flash'}];
let cookie;const ok=(v,m)=>{if(!v)throw Error(m)};
async function req(p,m='GET',b){let r=await fetch(O+p,{method:m,headers:{Origin:O,'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{})},...(b?{body:JSON.stringify(b)}:{}),signal:AbortSignal.timeout(90000)});ok(r.ok,m+' '+p.split('?')[0]+' HTTP '+r.status);if(p==='/api/auth/login'){cookie=r.headers.getSetCookie().find(x=>x.startsWith('auth_token='))?.split(';')[0];ok(cookie,'auth');return}if(m==='DELETE'){await r.body?.cancel();return}return r.json()}
async function inv(){let [a,n,p,k]=await Promise.all([req('/api/combos'),req('/api/provider-nodes?limit=200'),req('/api/providers?limit=500'),req('/api/keys')]);ok(a.total===a.combos.length&&n.total===n.nodes.length&&p.total===p.connections.length&&k.total===k.keys.length,'incomplete');return {a:a.combos,n:n.nodes,p:p.connections,k:k.keys}}
function acl(v,ids){ok(v.k.every(k=>!k.isActive||(k.allowedConnections?.length&&ids.every(id=>!k.allowedConnections.includes(id)))),'production ACL not isolated')}
const sig=a=>JSON.stringify(a.map(c=>[c.id,c.models,c.config,c.routes,c.strategy]).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))));
async function main(){
 await req('/api/auth/login','POST',{password:process.env.INITIAL_PASSWORD});let v=await inv(),before=sig(v.a);
 let routes=D.map(d=>{let n=v.n.find(n=>n.prefix===d.prefix);if(!n)return null;let c=v.p.filter(p=>p.provider===n.id);ok(c.length===1,'unexpected connection count');return {...d,c:c[0],id:c[0].id,f:d.prefix+'/'+d.model}}).filter(Boolean);
 ok(routes.length===2,'missing provider');let ids=routes.map(z=>z.id);acl(v,ids);let passes=[];
 for(const z of routes){
  let k;
  try{
   console.log('STATUS',JSON.stringify({prefix:z.prefix,active:z.c.isActive,testStatus:z.c.testStatus,lastErrorCode:z.c.lastErrorCode??null}));
   ok(z.c.isActive,'provider connection inactive');
   k=await req('/api/keys','POST',{name:'free-provider-fixture-'+randomUUID(),modelAccessMode:'restricted',allowedModels:[z.f],allowedCombos:[],allowedConnections:[z.id],preferredConnections:[z.id],noLog:true,expiresAt:new Date(Date.now()+1200000).toISOString()});
   ok(k.id&&k.key,'temporary key missing');let read=await req('/api/keys/'+k.id);ok(read.allowedConnections?.length===1&&read.allowedConnections[0]===z.id&&read.allowedModels?.length===1&&read.allowedModels[0]===z.f&&read.noLog===true&&read.modelAccessMode==='restricted','scope mismatch');
   async function ask(messages,extra={}){
     let start=Date.now();let r=await fetch(O+'/v1/chat/completions',{method:'POST',headers:{Authorization:'Bearer '+k.key,'Content-Type':'application/json','X-OmniRoute-No-Cache':'true','X-OmniRoute-Connection':z.id},body:JSON.stringify({model:z.f,messages,stream:false,...(z.prefix==='kado-free'?{safety_identifier:'lord-qa-fixture-20261224'}:{}),...extra}),signal:AbortSignal.timeout(150000)});let j=await r.json(),msg=j.choices?.[0]?.message;
     console.log('TEST',JSON.stringify({prefix:z.prefix,status:r.status,sec:(Date.now()-start)/1000,reported:j.model??null,errorCode:j.error?.code??null,toolCalls:msg?.tool_calls?.map(t=>t.function?.name)||[],usage:j.usage}));ok(r.ok,'inference HTTP '+r.status);return msg
   }
   if(z.prefix==='kado-free'){let chat=await ask([{role:'user',content:'Return only the integer result of 137 - 42 + 18 - 9.'}]);ok(chat?.content?.trim()==='104','incorrect result')}
   else{let tools=[{type:'function',function:{name:'get_fixture',description:'Returns a synthetic total used for a calculation.',parameters:{type:'object',properties:{},additionalProperties:false}}}],messages=[{role:'user',content:'Call get_fixture, then return only the returned integer plus 15.'}];let a=await ask(messages,{tools,tool_choice:'auto'});let call=a?.tool_calls?.[0];ok(call?.function?.name==='get_fixture'&&a.tool_calls.length===1,'tool call missing');messages.push(a,{role:'tool',tool_call_id:call.id,content:'{"total":927}'});let b=await ask(messages,{tools});ok(b?.content?.trim()==='942','incorrect final result')}
   console.log('PASS',z.prefix);passes.push(z.prefix);
  }catch(e){console.log('BLOCKED',z.prefix,e.message)}
  finally{if(k?.id){await req('/api/keys/'+k.id,'DELETE');console.log('TEMP_KEY_REMOVED',z.prefix)}}
 }
 let end=await inv();ok(sig(end.a)===before,'combos changed');acl(end,ids);console.log('VERIFIED',JSON.stringify({passes,productionAccess:false,combosUnchanged:true}));ok(passes.length===2,'not all proofs passed')
}
main().catch(e=>{console.log('STOP',e.message);process.exitCode=1})

}else throw Error('Expected stage or probe');
