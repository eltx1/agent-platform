// Run inside authorized OmniRoute container only. No secret logs.
// docker exec -i CONTAINER node -e "$(cat operator.cjs)" inventory
// bash: read -rs TOKEN; printf '%s' "$TOKEN" | docker exec -i CONTAINER node -e "$(cat operator.cjs)" register FREE_ACCOUNT_ID; unset TOKEN
const {createHash,randomUUID}=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {readFileSync}=require('node:fs');
const origin='http://127.0.0.1:20128', NAME='Lord AI Workers Free';
const models=['cf/@cf/qwen/qwen3.8-27b','cf/@cf/google/gemma-4-26b-a4b-it','cf/@cf/zai-org/glm-4.7-flash','cf/@cf/openai/gpt-oss-120b'];
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const account=/^[0-9a-f]{32}$/i;
const need=(x,m='unexpected state')=>{if(!x)throw Error(m)};
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0,20);
let cookie;
async function call(path,method='GET',body){
 const headers={'Content-Type':'application/json',Origin:origin};if(cookie)headers.Cookie=cookie;
 const r=await fetch(origin+path,{method,headers,redirect:'error',signal:AbortSignal.timeout(30000),...(body===undefined?{}:{body:JSON.stringify(body)})});
 if(!r.ok){await r.body?.cancel();throw Error(method+' '+path.split('/').slice(0,3).join('/')+' HTTP '+r.status)}
 return r;
}
async function json(...a){const r=await call(...a);return r.json()}
async function login(){
 need(process.env.INITIAL_PASSWORD,'initial password absent');
 const r=await call('/api/auth/login','POST',{password:process.env.INITIAL_PASSWORD});
 cookie=r.headers.getSetCookie().find(v=>v.startsWith('auth_token='))?.split(';')[0];await r.body?.cancel();need(cookie,'session cookie absent');
}
async function all(){
 const p=await json('/api/providers?limit=500'), c=await json('/api/combos');
 need(Array.isArray(p.connections)&&p.total===p.connections.length&&Array.isArray(c.combos),'incomplete inventory');
 const chats=c.combos.filter(x=>x.name==='chat'),agents=c.combos.filter(x=>x.name==='agent');
 need(chats.length===1&&agents.length===1,'combo name missing or ambiguous');
 const get=async i=>json('/api/combos/'+encodeURIComponent(i));
 return {connections:p.connections,chat:await get(chats[0].id),agent:await get(agents[0].id)};
}
const cf=p=>p.provider==='cloudflare-ai'||p.provider==='cf';
const acct=p=>p.providerSpecificData?.accountId;
function free(p,id){return p.filter(x=>cf(x)&&x.name===NAME&&acct(x)===id)}
const snap=c=>({id:c.id,strategy:c.strategy,models:c.models,config:c.config,routes:c.routes,autoConfig:c.autoConfig});
const summary=c=>({revision:digest(snap(c)),strategy:c.strategy,models:c.models?.map(x=>typeof x==='string'?x:{model:x.model,kind:x.kind,pin:!!x.connectionId,allow:x.allowedConnectionIds?.length||0}),modePack:c.autoConfig?.modePack??c.config?.auto?.modePack??c.config?.modePack??null,candidatePool:c.autoConfig?.candidatePool??c.config?.auto?.candidatePool??c.config?.candidatePool??null});
async function run(){
 const [mode,id,...rest]=process.argv.slice(1);await login();
 let inventory=await all();
 if(mode==='inventory'){
  console.log(JSON.stringify({chat:summary(inventory.chat),agent:summary(inventory.agent),cf:inventory.connections.filter(cf).map(x=>({name:x.name,accountSuffix:acct(x)?.slice(-6),active:x.isActive,status:x.testStatus}))},null,2));return;
 }
 need(account.test(id||''),'invalid free account ID');
 // Operator must independently verify plan Workers FREE and no paid AI Gateway.
 let found=free(inventory.connections,id);
 if(mode==='register'){
  need(found.length<=1,'duplicate free connection');
  if(found.length){console.log('Free connection already exists; left untouched.');return}
  need(!inventory.connections.some(p=>cf(p)&&(p.name===NAME||acct(p)===id)),'conflicting CF name/account; inspect manually');
  const token=readFileSync(0,'utf8').trim();need(token.length>=20&&!/\s/.test(token),'invalid token format');
  const r=await json('/api/providers','POST',{provider:'cloudflare-ai',name:NAME,apiKey:token,providerSpecificData:{accountId:id}});
  need(uuid.test(r.connection?.id),'unexpected registration receipt');
  inventory=await all(); found=free(inventory.connections,id);need(found.length===1&&found[0].id===r.connection.id,'creation readback mismatch');
  console.log('Created matching account connection; auto-test and discovery pending.');return;
 }
 need(found.length===1&&uuid.test(found[0].id),'free connection not unique');
 const conn=found[0];
 if(mode==='status'){console.log(JSON.stringify({active:conn.isActive,status:conn.testStatus,accountMatched:true}));return}
 need(conn.isActive===true,'free connection inactive');
 if(mode==='test'){
  const chosen=rest.length?rest:models;need(chosen.every(m=>models.includes(m)),'unapproved model');
  const k=await json('/api/keys','POST',{name:'lord-cf-fixture-'+randomUUID(),modelAccessMode:'restricted',allowedModels:chosen,allowedConnections:[conn.id],preferredConnections:[conn.id],noLog:true,chaosModeEnabled:false,expiresAt:new Date(Date.now()+900000).toISOString()});
  need(uuid.test(k.id)&&typeof k.key==='string','test key receipt invalid');
  try{
   need(isDeepStrictEqual(k.allowedConnections,[conn.id]),'test key not account-pinned');
   for(const m of chosen){
    const start=Date.now();
    const r=await fetch(origin+'/v1/chat/completions',{method:'POST',headers:{Authorization:'Bearer '+k.key,'Content-Type':'application/json','X-OmniRoute-No-Cache':'true'},redirect:'error',signal:AbortSignal.timeout(60000),body:JSON.stringify({model:m,messages:[{role:'user',content:'أجب بكلمة واحدة فقط: جاهز'}],max_tokens:128,stream:false})});
    if(!r.ok){console.log(JSON.stringify({model:m,http:r.status,ms:Date.now()-start}));await r.body?.cancel();if(r.status===429||r.status===401||r.status===403)break;continue}
    const b=await r.json();console.log(JSON.stringify({model:m,http:r.status,ms:Date.now()-start,nonempty:typeof b.choices?.[0]?.message?.content==='string'&&b.choices[0].message.content.trim().length>0,usage:b.usage?{input:b.usage.prompt_tokens,output:b.usage.completion_tokens}:null}));
   }
  }finally{const r=await call('/api/keys/'+k.id,'DELETE');await r.body?.cancel()}
  return;
 }
 if(mode==='apply'){
  // Only after actual PASS on desired chat candidates and protected production key.
  const [expected,keyId,...chosen]=rest;
  need(uuid.test(keyId||'')&&chosen.length&&chosen.every(m=>models.includes(m)),'required protected Lord inference key and tested model(s)');
  const current=inventory.chat;need(digest(snap(current))===expected&&current.strategy==='auto'&&Array.isArray(current.models)&&current.models.length>0,'concurrent/stale chat config');
  need(current.models.every(x=>typeof x.model==='string'&&!x.model.startsWith('cf/')),'existing CF entry or non-flat combo: inspect manually');
  const key=await json('/api/keys/'+keyId);
  const actual=key;
  const allow=actual.allowedConnections;
  const oldPaid=inventory.connections.filter(p=>cf(p)&&p.id!==conn.id).map(p=>p.id);
  need(Array.isArray(allow)&&allow.includes(conn.id)&&!oldPaid.some(x=>allow.includes(x)),'production key ACL does not exclude paid CF; do not modify combo');
  need(!current.autoConfig,'top-level autoConfig requires manual config-preserving update');
  const config=structuredClone(current.config??{});
  const auto=config.auto??config;
  if(Array.isArray(auto.candidatePool)&&auto.candidatePool.length){
   const cp=auto.candidatePool;
   // Refuse ambiguous candidate representation rather than widening.
   need(cp.every(x=>typeof x==='string')&&cp.every(x=>current.models.some(m=>m.model===x)), 'non-model candidate pool: review manually');
   auto.candidatePool=[...new Set([...cp,...chosen])];
  }
  const added=chosen.map(model=>({kind:'model',model,connectionId:conn.id,allowedConnectionIds:[conn.id],weight:0,id:randomUUID()}));
  const payload={models:[...current.models,...added],strategy:current.strategy,config};
  const r=await call('/api/combos/'+current.id,'PUT',payload);await r.body?.cancel();
  const after=await all();
  need(isDeepStrictEqual(snap(after.agent),snap(inventory.agent)),'agent combo changed unexpectedly');
  need(after.chat.strategy==='auto'&&after.chat.models.length===payload.models.length&&current.models.every((x,i)=>isDeepStrictEqual(x,after.chat.models[i])),'chat original routes mismatch');
  need(chosen.every(model=>after.chat.models.some(x=>x.model===model&&x.connectionId===conn.id&&isDeepStrictEqual(x.allowedConnectionIds,[conn.id]))),'CF pin verification failed');
  console.log(JSON.stringify({chat:summary(after.chat),agentUnchanged:true}));return;
 }
 throw Error('unknown mode');
}
run().catch(e=>{console.error('STOP:',e.message);process.exitCode=1});
