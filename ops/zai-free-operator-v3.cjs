// Z.ai standard-free routing operator for OmniRoute 3.8.55.
// Run only inside authorized container. NO live changes until explicit mode is invoked.
// File contains no credentials. Never pass provider token on argv.
// register: printf '%s' "$ZAI_STANDARD_KEY" | docker exec -i CONTAINER node -e "$(cat zai-free-operator.cjs)" register zero-billing-confirmed
// direct upstream preflight: printf '%s' "$ZAI_STANDARD_KEY" | node -e "$(cat zai-free-operator.cjs)" direct zero-billing-confirmed
// inventory: docker exec CONTAINER node -e "$(cat zai-free-operator.cjs)" inventory
// test: docker exec CONTAINER node -e "$(cat zai-free-operator.cjs)" test
// apply: docker exec CONTAINER node -e "$(cat zai-free-operator.cjs)" apply CHAT_REV AGENT_REV LORD_KEY_UUID [bare-model-id ...]
// apply-verified CHAT_REV AGENT_REV LORD_KEY_UUID 'EXACT NAME' router-glm-4.5-flash-14/14-verified
// Requires actual isolated router benchmark receipt; no re-test. Appends exact single conn to explicit ACL and adds ONLY 4.5.
// keys lists non-secret keys info. native-key /tmp/lord-zai-native-exampleKEY.key accepts lowercase safe names, creates 0600 file in router runtime and returns metadata only.
// Old apply mode re-tests. Neither mode edits agent.
'use strict';
const {createHash,randomUUID}=require('node:crypto');
const {isDeepStrictEqual:equal}=require('node:util');
const {readFileSync}=require('node:fs');
const ORIGIN='http://127.0.0.1:20128';
const BASE='https://api.z.ai/api/paas/v4', PREFIX='zai-free', NAME='Z.ai Standard Free';
const IDS=['glm-4.7-flash','glm-4.5-flash','glm-4.6v-flash'];
const FULL=IDS.map(m=>PREFIX+'/'+m);
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const need=(x,m='unexpected state')=>{if(!x)throw new Error(m)};
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex').slice(0,20);
const snap=c=>({id:c.id,strategy:c.strategy,models:c.models,config:c.config,routes:c.routes,autoConfig:c.autoConfig});
const select=(bare)=>{need(bare.length&&new Set(bare).size===bare.length&&bare.every(m=>IDS.includes(m)),'invalid model selection');return bare};
const score=(text,exp)=>{if(typeof text!=='string')return 0;try{const m=text.trim().match(/^\x60\x60\x60(?:json)?\s*([\s\S]*?)\s*\x60\x60\x60$/i);const o=JSON.parse(m?m[1]:text);return Object.keys(exp).filter(k=>Object.hasOwn(o,k)&&o[k]===exp[k]).length}catch{return 0}};
const prompts=[
'افتكر إن المشروع اسمه النورس، وميزانيته 12000 جنيه. نشتري 3 خدمات سعر الواحدة 1200 جنيه واشتراك سعره 2500 جنيه. بدون ضريبة. أعد JSON فقط: project, subtotal, total, remaining.',
'الاشتراك عليه خصم 20% والضريبة 14% على الخدمات والاشتراك بعد الخصم؛ باقي التفاصيل ثابتة. أعد JSON فقط: project,subtotal,tax,total,remaining.',
'نشتري 4 خدمات بالسعر الأصلي بدل 3، والباقي زي آخر رسالة. أعد JSON فقط: project,subtotal,tax,total,remaining.'
];
const expected=[
{project:'النورس',subtotal:6100,total:6100,remaining:5900},
{project:'النورس',subtotal:5600,tax:784,total:6384,remaining:5616},
{project:'النورس',subtotal:6800,tax:952,total:7752,remaining:4248}
];
const total=expected.reduce((n,x)=>n+Object.keys(x).length,0);
let cookie;
async function call(path,method='GET',body,extra={}){
 const headers={'Content-Type':'application/json',Origin:ORIGIN,...extra};if(cookie)headers.Cookie=cookie;
 const r=await fetch(ORIGIN+path,{method,headers,redirect:'error',signal:AbortSignal.timeout(30000),...(body===undefined?{}:{body:JSON.stringify(body)})});
 if(!r.ok){await r.body?.cancel();throw Error(method+' '+path.split('/').slice(0,3).join('/')+' HTTP '+r.status)}
 return r;
}
async function json(...a){return (await call(...a)).json()}
async function login(){
 need(process.env.INITIAL_PASSWORD,'initial password absent');
 const r=await call('/api/auth/login','POST',{password:process.env.INITIAL_PASSWORD});
 cookie=r.headers.getSetCookie().find(v=>v.startsWith('auth_token='))?.split(';')[0];await r.body?.cancel();need(cookie,'session cookie absent');
}
async function all(){
 const [p,n,c]=await Promise.all([json('/api/providers?limit=500'),json('/api/provider-nodes?limit=200'),json('/api/combos')]);
 need(Array.isArray(p.connections)&&p.total===p.connections.length&&Array.isArray(n.nodes)&&n.total===n.nodes.length&&Array.isArray(c.combos),'incomplete inventory');
 const chat=c.combos.filter(x=>x.name==='chat'),agent=c.combos.filter(x=>x.name==='agent');
 need(chat.length===1&&agent.length===1,'missing or ambiguous combo');
 return {connections:p.connections,nodes:n.nodes,chat:await json('/api/combos/'+encodeURIComponent(chat[0].id)),agent:await json('/api/combos/'+encodeURIComponent(agent[0].id))};
}
function findNode(inv){
 const nodes=inv.nodes.filter(n=>n.prefix===PREFIX||n.name===NAME);
 need(nodes.length<=1,'conflicting duplicate node names');if(!nodes.length)return null;
 const n=nodes[0];need(n.type==='openai-compatible'&&n.apiType==='chat'&&n.baseUrl===BASE&&n.prefix===PREFIX&&n.name===NAME&&!n.chatPath&&!n.customHeaders,'node configuration mismatch');return n;
}
function findConn(inv,node){
 const cs=inv.connections.filter(x=>x.provider===node.id);
 need(cs.length<=1,'duplicate standard connection');if(!cs.length)return null;
 const c=cs[0],p=c.providerSpecificData||{};
 need(UUID.test(c.id)&&c.name===NAME&&p.baseUrl===BASE&&p.validationModelId===IDS[1]&&p.autoSync!==true&&p.autoFetchModels!==true,'connection configuration mismatch');
 return c;
}
async function safeCatalog(node,allowMissing=false){
 const c=await json('/api/provider-models?provider='+encodeURIComponent(node.id));need(Array.isArray(c.models),'custom model inventory absent');
 need(c.models.every(m=>IDS.includes(m.id)&&m.isFree===true),'unexpected nonfree custom model');
 if(!allowMissing)need(c.models.length===IDS.length&&IDS.every(id=>c.models.some(m=>m.id===id)),'missing approved model');
 return c.models;
}
async function register(inv,args){
 need(args.length===1&&args[0]==='zero-billing-confirmed','operator must verify Standard API account with no paid balance/payment method, and confirm current $0 rates before use');
 const token=readFileSync(0,'utf8').trim();need(token.length>=12&&token.length<=2048&&!/\s/.test(token),'invalid provider token format');
 let n=findNode(inv),c=n&&findConn(inv,n);
 if(c){await safeCatalog(n);console.log('Existing scoped connection verified; no change.');return}
 if(!n){
  const r=await json('/api/provider-nodes','POST',{type:'openai-compatible',apiType:'chat',name:NAME,prefix:PREFIX,baseUrl:BASE});
  need(typeof r.node?.id==='string','no node receipt');inv=await all();n=findNode(inv);need(n&&n.id===r.node.id,'node registration mismatch');
 }
 const current=await safeCatalog(n,true);
 for(const id of IDS){
  if(current.some(m=>m.id===id))continue;
  const r=await json('/api/provider-models','POST',{provider:n.id,modelId:id,modelName:id,isFree:true,apiFormat:'chat-completions',supportsVision:id==='glm-4.6v-flash',contextWindowOverride:id==='glm-4.7-flash'?200000:128000});
  need(r.model?.id===id,'model receipt mismatch');
 }
 await safeCatalog(n);
 const r=await json('/api/providers','POST',{provider:n.id,name:NAME,apiKey:token,defaultModel:IDS[1],providerSpecificData:{validationModelId:IDS[1],autoFetchModels:false,autoSync:false}},{'X-Skip-Model-Sync':'true'});
 need(UUID.test(r.connection?.id),'connection receipt mismatch');
 inv=await all();c=findConn(inv,n);need(c?.id===r.connection.id,'connection readback mismatch');
 console.log(JSON.stringify({node:n.id,connection:c.id,active:c.isActive,status:c.testStatus,models:IDS,chatUnchanged:true})); 
}
async function probe(node,conn,ids){
 need(conn.isActive===true,'inactive provider connection');await safeCatalog(node);
 const chosen=ids.map(m=>PREFIX+'/'+m);
 const key=await json('/api/keys','POST',{name:'lord-zai-fixture-'+randomUUID(),modelAccessMode:'restricted',allowedModels:chosen,allowedConnections:[conn.id],preferredConnections:[conn.id],noLog:true,chaosModeEnabled:false,expiresAt:new Date(Date.now()+900000).toISOString()});
 need(UUID.test(key.id)&&typeof key.key==='string','test key creation receipt missing');
 const results=[];
 try{
  const readback=await json('/api/keys/'+key.id);
  need(equal(readback.allowedConnections,[conn.id])&&readback.modelAccessMode==='restricted'&&equal([...readback.allowedModels].sort(),[...chosen].sort())&&readback.noLog===true,'isolated key ACL mismatch');
  for(const id of ids){
   const model=PREFIX+'/'+id,msgs=[],turns=[];let points=0;
   for(let i=0;i<prompts.length;i++){
    msgs.push({role:'user',content:prompts[i]});const start=Date.now();
    let r;
    try{r=await fetch(ORIGIN+'/v1/chat/completions',{method:'POST',headers:{Authorization:'Bearer '+key.key,'Content-Type':'application/json','X-OmniRoute-No-Cache':'true','X-OmniRoute-Connection':conn.id},redirect:'error',signal:AbortSignal.timeout(150000),body:JSON.stringify({model,messages:msgs,stream:false,max_tokens:8192})})}catch{turns.push({turn:i+1,timeout:true,ms:Date.now()-start});break}
    if(!r.ok){turns.push({turn:i+1,http:r.status,ms:Date.now()-start});await r.body?.cancel();break}
    const b=await r.json(),choice=b.choices?.[0],content=choice?.message?.content;
    // Accept only matching provider-native or router-prefixed reported model.
    const modelMatched=[id,model].includes(b.model);
    const got=modelMatched&&choice?.finish_reason==='stop'?score(content,expected[i]):0;points+=got;
    const usage=b.usage||{};turns.push({turn:i+1,http:r.status,ms:Date.now()-start,modelMatched,score:got,outOf:Object.keys(expected[i]).length,finish:choice?.finish_reason,promptTokens:usage.prompt_tokens??null,completionTokens:usage.completion_tokens??null});
    if(got!==Object.keys(expected[i]).length)break;
    msgs.push({role:'assistant',content});
   }
   const result={model,points,outOf:total,passed:points===total,turns};results.push(result);console.log(JSON.stringify(result));
  }
 }finally{await (await call('/api/keys/'+key.id,'DELETE')).body?.cancel()}
 return results;
}
function plan(chat,passed,conn){
 need(chat.strategy==='auto'&&Array.isArray(chat.models)&&chat.models.length>0,'unexpected chat strategy/config');
 need(!chat.autoConfig,'top-level autoConfig requires manual preservation');
 need(chat.models.every(x=>typeof x.model==='string'),'nested/non-flat model steps: review manually');
 const wanted=passed.filter(m=>!chat.models.some(x=>x.model===m));
 function pinned(x){return x.connectionId===conn.id&&equal(x.allowedConnectionIds,[conn.id])}
 need(chat.models.filter(x=>FULL.includes(x.model)).every(pinned),'existing unpinned Z.ai model');
 const config=structuredClone(chat.config??{}),auto=config.auto??config;
 if(Array.isArray(auto.candidatePool)&&auto.candidatePool.length){
  need(auto.candidatePool.every(x=>typeof x==='string')&&auto.candidatePool.every(x=>chat.models.some(m=>m.model===x)),'ambiguous candidate pool');
  auto.candidatePool=[...new Set([...auto.candidatePool,...wanted])];
 }
 return {models:[...chat.models,...wanted.map(model=>({kind:'model',model,connectionId:conn.id,allowedConnectionIds:[conn.id],weight:0,id:randomUUID()}))],strategy:chat.strategy,config};
}
async function apply(inv,node,conn,args){
 const [chatRev,agentRev,lordKey,...selection]=args;
 need(UUID.test(lordKey||'')&&digest(snap(inv.chat))===chatRev&&digest(snap(inv.agent))===agentRev,'expected fingerprints/key required');
 const pk=await json('/api/keys/'+lordKey);
 need(Array.isArray(pk.allowedConnections)&&pk.allowedConnections.length>0&&pk.allowedConnections.includes(conn.id),'Lord key does not include this exact scoped connection; preflight ACL and append separately, never widen to all');
 const results=await probe(node,conn,select(selection.length?selection:IDS));
 const passed=results.filter(r=>r.passed).map(r=>r.model);
 need(passed.length>0,'no eligible passing models; unchanged');
 const now=await all();need(equal(snap(now.chat),snap(inv.chat))&&equal(snap(now.agent),snap(inv.agent)),'concurrent combo edits; unchanged');
 const payload=plan(now.chat,passed,conn);
 if(payload.models.length===now.chat.models.length){console.log('No new passed models to add.');return}
 await (await call('/api/combos/'+encodeURIComponent(now.chat.id),'PUT',payload)).body?.cancel();
 const after=await all();
 need(equal(snap(after.agent),snap(inv.agent)),'agent combo changed unexpectedly; inspect');
 need(after.chat.strategy===payload.strategy&&equal(after.chat.config,payload.config)&&after.chat.models.length===payload.models.length&&now.chat.models.every((x,i)=>equal(x,after.chat.models[i]))&&equal(after.chat.routes,now.chat.routes),'chat config/routes verification mismatch; inspect');
 need(passed.every(m=>after.chat.models.some(x=>x.model===m&&x.connectionId===conn.id&&equal(x.allowedConnectionIds,[conn.id]))),'new connection pin verification mismatch');
 console.log(JSON.stringify({applied:passed,chatRevision:digest(snap(after.chat)),agentRevision:digest(snap(after.agent)),agentUnchanged:true}));
}
async function direct(args){
 need(args[0]==='zero-billing-confirmed','verify Standard API account no paid balance/payment method and current $0 model rates first');
 const ids=select(args.slice(1).length?args.slice(1):IDS);
 const token=readFileSync(0,'utf8').trim();need(token.length>=12&&token.length<=2048&&!/\s/.test(token),'invalid provider token format');
 for(const id of ids){
  const msgs=[],turns=[];let points=0;
  for(let i=0;i<prompts.length;i++){
   msgs.push({role:'user',content:prompts[i]});const start=Date.now();let r;
   try{r=await fetch(BASE+'/chat/completions',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},redirect:'error',signal:AbortSignal.timeout(150000),body:JSON.stringify({model:id,messages:msgs,stream:false,max_tokens:8192})})}catch{turns.push({turn:i+1,timeout:true,ms:Date.now()-start});break}
   if(!r.ok){turns.push({turn:i+1,http:r.status,ms:Date.now()-start});await r.body?.cancel();break}
   const b=await r.json(),choice=b.choices?.[0],modelMatched=b.model===id;
   const content=choice?.message?.content,got=modelMatched&&choice?.finish_reason==='stop'?score(content,expected[i]):0;points+=got;
   turns.push({turn:i+1,http:r.status,ms:Date.now()-start,modelMatched,score:got,outOf:Object.keys(expected[i]).length,finish:choice?.finish_reason,promptTokens:b.usage?.prompt_tokens??null,completionTokens:b.usage?.completion_tokens??null});
   if(got!==Object.keys(expected[i]).length)break;msgs.push({role:'assistant',content});
  }
  console.log(JSON.stringify({model:id,direct:true,points,outOf:total,passed:points===total,turns}));
 }
}

// Verified router receipt is supplied by the operator, not fabricated by this script.
// Do not call before actual recorded PASS 14/14 on the pinned isolated key.
const PROD_CONN=process.env.ZAI_QA_CONNECTION_ID;
const VERIFIED_BARE='glm-4.5-flash', VERIFIED_FULL=PREFIX+'/'+VERIFIED_BARE;
function keySnapshot(k){
 const keys=['id','name','isActive','isBanned','expiresAt','modelAccessMode','allowedModels','blockedModels','allowedCombos','allowedConnections','preferredConnections','noLog','autoResolve','scopes','forcedModel','allowAutoCombos','allowedEndpoints','throttleDelayMs','maxSessions','accessSchedule','rateLimits','catalogScope','compressionEnabled','compressionEngines','usageLimitEnabled','dailyUsageLimitUsd','weeklyUsageLimitUsd','fiveHourUsageLimitUsd','chaosModeEnabled','streamDefaultMode','cacheDefaultMode','codexServiceMode','disableNonPublicModels','allowCcDiscoveryAliases','allowUsageCommand','sharedQuotaProviders','anthropicRateLimitHeaders'];
 return Object.fromEntries(keys.map(x=>[x,k[x]]));
}
async function safeKeys(){
 const p=await json('/api/keys');need(Array.isArray(p.keys)&&p.total===p.keys.length,'incomplete key inventory');
 console.log(JSON.stringify(p.keys.map(k=>({id:k.id,name:k.name,isActive:k.isActive,modelAccessMode:k.modelAccessMode,allowedCombos:k.allowedCombos,allowedConnections:k.allowedConnections}))));
 return p.keys;
}
async function applyVerified(inv,node,conn,args) {
 const [chatRev,agentRev,keyId,expectedName,attest]=args;
 need(args.length===5&&UUID.test(keyId||'')&&expectedName&&attest==='router-glm-4.5-flash-14/14-verified','explicit pinned router PASS receipt and exact expected key name required');
 need(conn.id===PROD_CONN&&conn.isActive===true,'wrong/inactive verified Z.ai connection');
 need(digest(snap(inv.chat))===chatRev&&digest(snap(inv.agent))===agentRev,'chat or agent fingerprint stale');
 await safeCatalog(node);
 const listed=await json('/api/keys');need(Array.isArray(listed.keys)&&listed.total===listed.keys.length,'incomplete key list');
 const matches=listed.keys.filter(k=>k.name===expectedName);
 need(matches.length===1&&matches[0].id===keyId,'production key name not unique or mismatched');
 const prior=await json('/api/keys/'+keyId);
 need(prior.name===expectedName&&prior.id===keyId&&prior.isActive===true&&!prior.isBanned,'specified production key unsuitable');
 need(Array.isArray(prior.allowedConnections)&&prior.allowedConnections.length>0&&prior.allowedConnections.every(x=>UUID.test(x)),'prior production ACL must be explicit and nonempty');
 need(prior.allowedConnections.length<100||prior.allowedConnections.includes(conn.id),'production ACL max 100 reached');
 const expected=keySnapshot(prior),newAcl=[...new Set([...prior.allowedConnections,conn.id])],expectedAfter={...expected,allowedConnections:newAcl};
 const payload=plan(inv.chat,[VERIFIED_FULL],conn);
 need(!inv.chat.models.some(x=>x.model===VERIFIED_FULL),'verified model already in chat; no changes made');
 const before=await all();
 need(equal(snap(before.chat),snap(inv.chat))&&equal(snap(before.agent),snap(inv.agent)),'combo changed during preflight');
 need(equal(keySnapshot(await json('/api/keys/'+keyId)),expected),'key changed during preflight');
 const aclNeedsUpdate=!equal(newAcl,prior.allowedConnections);
 let aclAttempted=false,comboAttempted=false;
 try {
  if(aclNeedsUpdate) {
   aclAttempted=true;
   await (await call('/api/keys/'+keyId,'PATCH',{connectionAccessMode:'restricted',allowedConnections:newAcl})).body?.cancel();
   need(equal(keySnapshot(await json('/api/keys/'+keyId)),expectedAfter),'ACL readback mismatch');
  }
  const mid=await all();need(equal(snap(mid.chat),snap(inv.chat))&&equal(snap(mid.agent),snap(inv.agent)),'concurrent combo edit before apply');
  need(equal(keySnapshot(await json('/api/keys/'+keyId)),expectedAfter),'key ACL changed before combo write');
  comboAttempted=true;
  await (await call('/api/combos/'+encodeURIComponent(inv.chat.id),'PUT',payload)).body?.cancel();
  const after=await all();
  need(equal(snap(after.agent),snap(inv.agent)),'agent combo changed unexpectedly');
  need(after.chat.strategy===payload.strategy&&equal(after.chat.config,payload.config)&&after.chat.models.length===payload.models.length&&inv.chat.models.every((x,i)=>equal(x,after.chat.models[i]))&&equal(after.chat.routes,inv.chat.routes),'chat original routes/config readback mismatch');
  need(after.chat.models.some(x=>x.model===VERIFIED_FULL&&x.connectionId===conn.id&&equal(x.allowedConnectionIds,[conn.id])),'new pin verification mismatch');
  need(equal(keySnapshot(await json('/api/keys/'+keyId)),expectedAfter),'ACL post-apply mismatch');
  console.log(JSON.stringify({applied:[VERIFIED_FULL],chatRevision:digest(snap(after.chat)),agentRevision:digest(snap(after.agent)),agentUnchanged:true,aclAppended:aclNeedsUpdate,priorAclCount:prior.allowedConnections.length,newAclCount:newAcl.length}));
 } catch(e) {
  // Only roll back precisely our own ACL edit if the key contents are still exactly
  // ours and chat remains exactly pre-change. Never overwrite concurrent changes.
  if(aclAttempted) {
   try{
    const cur=await all(),k=await json('/api/keys/'+keyId);
    if(equal(snap(cur.chat),snap(inv.chat))&&equal(snap(cur.agent),snap(inv.agent))&&equal(keySnapshot(k),expectedAfter)){
     await (await call('/api/keys/'+keyId,'PATCH',{connectionAccessMode:'restricted',allowedConnections:prior.allowedConnections})).body?.cancel();
     need(equal(keySnapshot(await json('/api/keys/'+keyId)),expected),'ACL rollback readback mismatch');
     console.error('Own ACL append rolled back (chat unchanged).');
    } else if(equal(keySnapshot(k),expected)&&equal(snap(cur.chat),snap(inv.chat))) {
     console.error('ACL and chat remain unchanged.');
    } else console.error('ACL not rolled back: possible committed combo or concurrent changes. Inspect current receipts; do not retry blindly.');
   }catch{console.error('Unable to verify safe ACL rollback; inspect live state without retry.')}
  }
  throw e;
 }
}
async function nativeKey(node,conn,args){
 // Write a secret only directly to a newly created 0600 file inside authorized runtime.
 // No stdout secret, no argv key value. Copy file to protected isolated runner, then remove it.
 need(args.length===1&&/^\/tmp\/lord-zai-native-[a-z0-9-]{8,90}\.key$/.test(args[0]),'expected new protected /tmp/lord-zai-native-*.key location');
 need(conn.id===PROD_CONN&&conn.isActive===true,'wrong/inactive QA connection');
 await safeCatalog(node);
 const path=args[0],fs=require('node:fs');
 let fd=fs.openSync(path,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL,0o600),key;
 try{
  key=await json('/api/keys','POST',{name:'lord-zai-native-qa-'+randomUUID(),modelAccessMode:'restricted',allowedModels:FULL,allowedConnections:[conn.id],preferredConnections:[conn.id],noLog:true,chaosModeEnabled:false,expiresAt:new Date(Date.now()+90*60*1000).toISOString()});
  need(UUID.test(key.id)&&typeof key.key==='string','native key receipt invalid');
  const k=await json('/api/keys/'+key.id);
  need(equal(k.allowedConnections,[conn.id])&&k.modelAccessMode==='restricted'&&equal([...k.allowedModels].sort(),[...FULL].sort())&&k.noLog===true,'native key ACL invalid');
  fs.writeFileSync(fd,key.key,{encoding:'utf8'});fs.closeSync(fd);fd=null;
  console.log(JSON.stringify({id:key.id,file:path,expiresAt:key.expiresAt,models:FULL}));
 } catch(e) {
  if(fd!==null)fs.closeSync(fd);
  try{fs.unlinkSync(path)}catch{}
  if(UUID.test(key?.id||''))try{await (await call('/api/keys/'+key.id,'DELETE')).body?.cancel()}catch{}
  throw e;
 }
}
async function selftest(){
 need(score(JSON.stringify(expected[0]),expected[0])===4,'score');
 need(score('{}',expected[0])===0,'score missing');
 need(score('not json',expected[0])===0,'score bad json');
 need(score(JSON.stringify({...expected[0],total:'6100'}),expected[0])===3,'score wrong type');
 const conn={id:'fixture'},chat={strategy:'auto',models:[{model:'cf/model',id:'old'}],config:{auto:{candidatePool:['cf/model'],modePack:'balanced'}}};
 const v=plan(chat,[FULL[0]],conn);
 need(v.models.length===2&&equal(v.models[0],chat.models[0])&&equal(v.models[1].allowedConnectionIds,['fixture'])&&v.models[1].connectionId==='fixture','model plan');
 need(equal(v.config.auto.candidatePool,['cf/model',FULL[0]])&&v.config.auto.modePack==='balanced','config preserved');
 need(chat.models.length===1&&chat.config.auto.candidatePool.length===1,'immutable plan');
 let rejected=false;try{plan({...chat,autoConfig:{}},FULL,conn)}catch{rejected=true}need(rejected,'guard');
 rejected=false;try{select(['glm-5.3'])}catch{rejected=true}need(rejected,'paid model guard');
 console.log('PASS 9 offline assertions (no network).');
}
async function run(){
 const [mode,...args]=process.argv.slice(1);
 if(mode==='selftest')return selftest();
 if(mode==='direct')return direct(args);
 need(['inventory','register','test','apply','keys','apply-verified','native-key'].includes(mode),'invalid mode');
 await login();if(mode==='keys')return safeKeys();const inv=await all(),n=findNode(inv),c=n&&findConn(inv,n);
 if(mode==='inventory'){console.log(JSON.stringify({chatRevision:digest(snap(inv.chat)),agentRevision:digest(snap(inv.agent)),chatModels:inv.chat.models.map(x=>x.model??x),node:n?.id??null,connection:c?.id??null,active:c?.isActive??null,status:c?.testStatus??null}));return}
 if(mode==='register')return register(inv,args);
 need(n&&c,'missing registered Z.ai free node');
 if(mode==='test')return probe(n,c,select(args.length?args:IDS));
 if(mode==='apply-verified')return applyVerified(inv,n,c,args);
 if(mode==='native-key')return nativeKey(n,c,args);
 return apply(inv,n,c,args);
}
run().catch(e=>{console.error('STOP:',e.message);process.exitCode=1});

