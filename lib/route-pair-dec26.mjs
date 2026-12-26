import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {writeFileSync,readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const [op,path]=process.argv.slice(2);
const targets=[['chat','kado-free','kado',7],['agent','inferaft-free','deepseek-v4.1-flash',4]];
const backup='/var/backups/lord-before-kado-inferaft-26.json';
async function test(model,tool){
 const {CHAT_GATEWAY_URL:url,CHAT_GATEWAY_KEY:key}=process.env;
 assert(/^http:\/\/127\.0\.0\.1:24128\/(api\/)?v1\/chat\/completions$/.test(url)&&key);
 const messages=[{role:"system",content:"You are Lord AI, a helpful assistant."},{role:'user',content:tool?'Use lookup with ref INV-317. Once you have its result, respond only with JSON containing the returned field ticket and its exact value.':'صحّح كلمة المدرسه واكتب الكلمة الصحيحة وحدها.'}];
 const tools=[{type:'function',function:{name:'lookup',description:'Lookup a synthetic invoice',parameters:{type:'object',properties:{ref:{type:'string'}},required:['ref']}}}];
 const ask=async()=>{
 const start=Date.now();
 const r=await fetch(url,{method:'POST',redirect:'error',headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},body:JSON.stringify({model,messages,...(tool?{tools}:{}),stream:process.argv[4]==='stream'}),signal:AbortSignal.timeout(90000)});
 console.log(model,r.status,Date.now()-start);if(!r.ok){let msg=(await r.json()).error?.message||''; console.log(msg.replace(/[a-zA-Z0-9_\-]{22,}/g,'...').slice(0,180));throw Error('failed')}
 if(process.argv[4]==='stream'){
 const parts=(await r.text()).split('\n').filter(l=>l.startsWith('data: {')).map(l=>JSON.parse(l.slice(6)));
 console.log('stream',parts.length,parts[0]?.model);
 return {content:parts.map(p=>p.choices?.[0]?.delta?.content||'').join('')};
 }
 const j=await r.json();console.log(j.model,j.usage?.total_tokens,j.choices?.[0]?.finish_reason);
 if(model.includes('/')&&!j.model)throw Error('missing model');
 return j.choices[0].message;
 };
 const m=await ask();
 if(!tool){console.log(m.content?.slice(0,60));assert(m.content.includes('المدرسة'));return}
 const t=m.tool_calls?.[0];assert(t?.id&&t.function.name==='lookup'&&JSON.parse(t.function.arguments).ref==='INV-317');
 const ticket=randomUUID().slice(0,8);
 messages.push({role:'assistant',content:m.content||'',tool_calls:m.tool_calls},{role:'tool',tool_call_id:t.id,content:JSON.stringify({ticket})});
 const f=await ask();console.log(f.content?.slice(0,90));assert.deepEqual(JSON.parse(f.content),{ticket});
}
async function main(){
 if(['probe','verify'].includes(op)){
 for(const [name,p,m] of targets.filter(x=>!path||x[0]===path))try{await test(op==='probe'?p+'/'+m:name,name==='agent');console.log(name,'PASS')}catch(e){console.log(name,'FAIL',e.name,e.stack?.split('\n').find(l=>l.includes('at '))?.slice(-80));process.exitCode=1}
 return;
 }
 assert(['apply','show','restore','enable','undo'].includes(op));
 const db=new DatabaseSync(path,{readOnly:op==='show'});
 db.exec('pragma busy_timeout=4000');
 const get=name=>{const rows=db.prepare('select id,name,data,updated_at from combos where name=?').all(name);assert.equal(rows.length,1);return rows[0]};
 const print=()=>{for(const [name] of targets){const c=JSON.parse(get(name).data);console.log(name,c.strategy,c.config.auto,c.models.map(x=>x.model))}};
 if(op==='show'){print();return}
 db.exec('BEGIN IMMEDIATE');
 try {
 if(op==='enable'||op==='undo'){
 const file=backup+'.routes';
 const row=db.prepare("select allowed_connections as v from api_keys where name='openclaw-platform' and is_active=1 and revoked_at is null").all();
 assert.equal(row.length,1);
 const v=row[0].v,ids=JSON.parse(v);
 let next;
 if(op==='enable'){
 assert.equal(ids.length,5);
 for(const [name,p] of targets){
 const routes=db.prepare('select c.id,n.base_url from provider_nodes n join provider_connections c on n.id=c.provider where n.prefix=? and c.is_active=1').all(p);
 assert.equal(routes.length,1);
 const {id,base_url}=routes[0];
 assert.equal(base_url.replace(/\/$/,''),name==='chat'?'https://api.kado.so/v1':'https://inferaft.com/v1');
 assert(id&&!ids.includes(id));ids.push(id);
 }
 next=JSON.stringify(ids);
 writeFileSync(file,JSON.stringify({v,next}),{flag:'wx',mode:0o600});
 }else{const saved=JSON.parse(readFileSync(file));assert.equal(v,saved.next);next=saved.v}
 assert.equal(db.prepare("update api_keys set allowed_connections=? where name='openclaw-platform' and is_active=1 and revoked_at is null and allowed_connections=?").run(next,v).changes,1);
 db.exec('COMMIT');console.log('openclaw-platform routes',JSON.parse(next).length);return;
 }
 const pairs=op==='restore'?JSON.parse(readFileSync(backup)):targets.map(([name,p,m,count])=>{
 const old=get(name),c=JSON.parse(old.data);
 assert(c.name===name&&c.models.length===count&&c.strategy==='auto'&&c.config.auto.routerStrategy==='rules'&&(c.config.auto.modePack??'balanced')==='balanced');
 assert.equal(c.updatedAt,old.updated_at);
 const routes=db.prepare('select c.id,n.base_url from provider_nodes n join provider_connections c on n.id=c.provider where n.prefix=? and c.is_active=1').all(p);
 assert.equal(routes.length,1);
 const {id,base_url}=routes[0];
 assert.equal(base_url.replace(/\/$/,''),name==='chat'?'https://api.kado.so/v1':'https://inferaft.com/v1');
 assert(!c.models.some(x=>x.providerId===p||x.connectionId===id||x.model.startsWith(p+'/')));
 c.models.push({id:randomUUID(),kind:'model',model:p+'/'+m,providerId:p,connectionId:id,weight:0,allowedConnectionIds:[id]});
 c.updatedAt=new Date().toISOString();
 return [old,{...old,data:JSON.stringify(c),updated_at:c.updatedAt}];
 });
 if(op==='apply')writeFileSync(backup,JSON.stringify(pairs),{flag:'wx',mode:0o600});
 for(const pair of pairs){
 const [a,z]=op==='apply'?pair:[...pair].reverse();
 assert(targets.some(([name])=>name===a.name)&&a.name===z.name);
 assert.equal(db.prepare('update combos set data=?, updated_at=? where id=? and name=? and data=? and updated_at=?').run(z.data,z.updated_at,a.id,a.name,a.data,a.updated_at).changes,1);
 assert.equal(get(a.name).data,z.data);
 }
 db.exec('COMMIT');
 }catch(e){db.exec('ROLLBACK');throw e}
 print();
}
main().catch(e=>{console.error(e.name,e.code,e.stack.split('\n').filter(l=>l.includes('at ')).slice(0,2));process.exitCode=1});
