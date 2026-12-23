'use strict';
const {randomUUID,createHash}=require('node:crypto');
const O='http://127.0.0.1:20128',B='https://generativelanguage.googleapis.com/v1beta/openai',P='google-free-qa',N='Google Free QA',M=['gemini-3.5-flash-lite','gemini-helium'],C=['lord-google-chat-qa','lord-google-agent-qa'];
let cookie;
function ok(v,m){if(!v)throw Error(m)}
async function req(p,m='GET',b,extra={}){let r=await fetch(O+p,{method:m,headers:{Origin:O,'Content-Type':'application/json',...(cookie?{Cookie:cookie}:{}),...extra},...(b?{body:JSON.stringify(b)}:{}),signal:AbortSignal.timeout(45000)});ok(r.ok,m+' '+p.split('?')[0]+' HTTP '+r.status);if(p==='/api/auth/login'){cookie=r.headers.getSetCookie().find(x=>x.startsWith('auth_token='))?.split(';')[0];ok(cookie,'auth');return}return r.json()}
async function keys(){let j=await req('/api/keys');ok(j.total===j.keys.length&&j.keys.every(k=>!k.isActive||k.allowedConnections?.length),'unrestricted key; abort');return j.keys}
const sig=c=>JSON.stringify({models:c.models,config:c.config,routes:c.routes,strategy:c.strategy});
async function inv(){let [a,n,p]=await Promise.all([req('/api/combos'),req('/api/provider-nodes?limit=200'),req('/api/providers?limit=500')]);ok(a.total===a.combos.length&&n.total===n.nodes.length&&p.total===p.connections.length,'incomplete inventory');return {a:a.combos,n:n.nodes,p:p.connections}}
async function secret(){ok(process.stdin.isTTY,'need tty');process.stdout.write('Enter free key hex (hidden): ');return new Promise((resolve,reject)=>{let s='';process.stdin.setRawMode(true);process.stdin.resume();process.stdin.on('data',d=>{for(let x of d.toString()){if(x==='\r'||x==='\n'){process.stdin.setRawMode(false);process.stdin.pause();process.stdout.write('\n');return resolve(Buffer.from(s,'hex').toString())}if(x==='\x03'){process.stdin.setRawMode(false);return reject(Error('cancelled'))}if(/[a-fA-F0-9]/.test(x))s+=x;else return reject(Error('bad hex'));if(s.length>1000)return reject(Error('oversize'))}})})}
async function main(){
 await req('/api/auth/login','POST',{password:process.env.INITIAL_PASSWORD});let k=await keys(),v=await inv();let before=v.a.filter(x=>['chat','agent'].includes(x.name)).map(sig);ok(before.length===2,'missing combo');
 let n=v.n.find(x=>x.prefix===P);ok(!n&&!v.a.some(x=>C.includes(x.name)),'existing QA state; inspect manually');
 let token=await secret();ok(/^AQ\.[A-Za-z0-9_-]{40,100}$/.test(token),'key invalid');
 let r=await req('/api/provider-nodes','POST',{type:'openai-compatible',apiType:'chat',name:N,prefix:P,baseUrl:B});n=r.node;ok(n?.id,'node missing');
 for(let id of M){let j=await req('/api/provider-models','POST',{provider:n.id,modelId:id,modelName:id,isFree:true,apiFormat:'chat-completions',contextWindowOverride:1048576});ok(j.model?.id===id,'model missing')}
 let cr=await req('/api/providers','POST',{provider:n.id,name:N,apiKey:token,defaultModel:M[0],providerSpecificData:{validationModelId:M[0],autoFetchModels:false,autoSync:false}},{'X-Skip-Model-Sync':'true'});token='';let id=cr.connection?.id;ok(id,'missing connection');ok(k.every(x=>!x.allowedConnections?.includes(id)),'ACL conflict');
 for(let i=0;i<2;i++){let j=await req('/api/combos','POST',{name:C[i],description:'Internal synthetic QA only. Never route customer requests.',strategy:'priority',models:[{kind:'model',model:P+'/'+M[i],connectionId:id,allowedConnectionIds:[id],id:randomUUID(),weight:0}]});ok(j.id,'combo missing')}
 let a=await inv(),ka=await keys();ok(JSON.stringify(a.a.filter(x=>['chat','agent'].includes(x.name)).map(sig))===JSON.stringify(before),'production changed');ok(ka.every(x=>!x.allowedConnections?.includes(id)),'QA key unexpectedly exposed');for(let i=0;i<2;i++){let z=a.a.find(x=>x.name===C[i]);ok(z?.models.length===1&&z.models[0].model===P+'/'+M[i]&&z.models[0].connectionId===id&&z.models[0].allowedConnectionIds?.[0]===id,'combo readback')}
 console.log(JSON.stringify({qa:C,model:M,connection:id,active:a.p.find(x=>x.id===id)?.isActive,productionUnchanged:true,productionAccess:false}));}
main().catch(e=>{console.error('STOP',e.message);process.exit(1)});
