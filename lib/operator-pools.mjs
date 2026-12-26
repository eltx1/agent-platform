import {readFileSync,writeFileSync} from 'node:fs';
// One-shot operator commands. No HTTP endpoint. Stage inside the pinned
// OmniRoute 3.8.55 container, probe and activate as the web service user.
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
const check=(value,msg='unexpected catalog')=>{if(!value)throw Error(msg)};
const alias=k=>'lord-ir-'+k;
// Keep Auto's balanced signals. A task adds a preference, never a model ID.
// The router normalizes weights and applies live availability, tool and
// context checks before choosing a target. No model list is cached by Lord.
const balanced={quota:.1429,health:.1605,costInv:.1429,latencyInv:.1143,taskFit:.0762,
  stability:.0476,tierPriority:.0476,tierAffinity:.0476,specificityMatch:.0476,
  contextAffinity:.0476,sessionAvailability:.0476,connectionDensity:.0476,quality:.03};
const groups={
  simple:['chat',{latencyInv:.18}],
  reasoning:['agent',{quality:.12,taskFit:.1}],
  coding:['agent',{taskFit:.15,quality:.08}],
  browser:['agent',{reliability:.12,health:.07}],
  document:['agent',{contextAffinity:.16,quality:.06}],
  json:['agent',{quality:.12,reliability:.1}],
  summary:['chat',{costInv:.18,quality:.04}],
  review:['chat',{quality:.14,reliability:.08}],
  light:['agent',{latencyInv:.1,costInv:.06,reliability:.06}]
};
const routes=Object.keys(groups).map(alias);
const rules=['chat','agent'].flatMap(base=>Object.keys(groups)
  .filter(k=>k!=='light'&&(k!=='review'||base==='chat'))
  .map(k=>[base,k,alias(base==='agent'&&['summary','simple'].includes(k)?'light':k)]));
function atomic(db,work){
  db.exec('BEGIN IMMEDIATE');
  try{work();db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');throw e}
}
const reference=comboName=>({kind:'combo-ref',comboName,id:randomUUID(),weight:0});
function profile(kind,base){
  const weights={...balanced};
  for(const [name,bias] of Object.entries(groups[kind][1]))weights[name]=(weights[name]??0)+bias;
  const auto={...(base.autoConfig??base.config?.auto??{}),weights};
  // Never inherit a frozen provider shortlist, or a pack overriding the weights.
  delete auto.modePack;
  delete auto.candidatePool;
  auto.failClosedWhenEmpty=true;
  return {strategy:'auto',models:[reference(base.name)],autoConfig:auto,
    config:{...base.config,nestedComboMode:'flatten',auto}};
}

// OmniRoute has a native union of combo references but no set difference.
// Maintain only the reviewer projection when either source changes. Never
// mutate the source or the user's auth/connection records. Preserve step pins.
// An all-overlap or non-flat catalog falls back to a live Chat reference.
function reviewProjection(db){
  const fallback=JSON.stringify([reference('chat')]);
  const refresh=`
    UPDATE combos SET data=json_set(data,'$.models',json(coalesce((
      SELECT nullif(json_group_array(json(c.value)),'[]')
      FROM json_each((SELECT data FROM combos WHERE name='chat'),'$.models') c
      WHERE c.type='object' AND c.value->>'kind'='model'
        AND length(c.value->>'model')>0
        AND NOT EXISTS(
          SELECT 1 FROM json_each((SELECT data FROM combos WHERE name='agent'),'$.models') a
          WHERE CASE WHEN a.type<>'object' THEN 1
            WHEN a.value->>'kind' IS NOT 'model' THEN 1
            ELSE lower(a.value->>'model')=lower(c.value->>'model') END)
    ),'${fallback}'))),updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now')
    WHERE name='lord-ir-review';`;
  for(const [event,when] of [['INSERT','NEW'],['DELETE','OLD'],['UPDATE','OLD']]){
    const match=v=>v+".name IN ('agent','chat')";
    db.exec(`CREATE TRIGGER lord_ir_review_${event} AFTER ${event} ON combos
      WHEN ${match(when)}${event==='UPDATE'?' OR '+match('NEW'):''}
      BEGIN ${refresh} END`);
  }
  db.exec(refresh);
}
function dropProjection(db){
  for(const event of ['INSERT','DELETE','UPDATE'])db.exec('DROP TRIGGER IF EXISTS lord_ir_review_'+event);
}
export function stage(db,{upgrade=false,backup=()=>{}}={}){
  atomic(db,()=>{
    const source={},now=new Date().toISOString();
    const get=name=>db.prepare('SELECT id,data,context_cache_protection FROM combos WHERE name=?').get(name);
    for(const name of ['chat','agent']){
      const row=get(name),c=JSON.parse(row.data);
      check(c.name===name&&c.strategy==='auto'&&c.models.length&&c.models.every(m=>m.kind==='model'&&m.model&&m.id));
      source[name]={...c,context_cache_protection:row.context_cache_protection};
    }
    if(upgrade){
      const before=routes.map(name=>{
        const row=get(name),c=JSON.parse(row.data);
        check(c.name===name&&c.strategy==='auto'&&c.models.every(m=>m.kind==='model'),'unexpected managed pool');
        return {name,id:row.id,data:row.data};
      });
      backup(before);
    }
    let order=db.prepare('SELECT max(sort_order) n FROM combos').get().n;
    for(const [kind,[parent]] of Object.entries(groups)){
      const c=source[parent],name=alias(kind),settings=profile(kind,c);
      if(upgrade){
        const data={...JSON.parse(get(name).data),...settings,updatedAt:now};
        db.prepare('UPDATE combos SET data=?,updated_at=? WHERE name=?').run(JSON.stringify(data),now,name);
      }else{
        const id=randomUUID(),data={...c,...settings,id,name,sortOrder:++order,createdAt:now,updatedAt:now};
        check(!db.prepare('SELECT 1 FROM combos WHERE name=? COLLATE NOCASE').get(name),'existing group');
        db.prepare('INSERT INTO combos(id,name,data,sort_order,created_at,updated_at,context_cache_protection) VALUES(?,?,?,?,?,?,?)')
          .run(id,name,JSON.stringify(data),order,now,now,c.context_cache_protection);
      }
    }
    reviewProjection(db);
  });
}
export function restore(db,before){
  atomic(db,()=>{
    check(before.length===routes.length&&routes.every(n=>before.some(r=>r.name===n)));
    dropProjection(db);
    for(const {name,id,data} of before){
      check(JSON.parse(data).name===name);
      check(db.prepare('UPDATE combos SET data=?,updated_at=? WHERE name=? AND id=?')
        .run(data,new Date().toISOString(),name,id).changes===1);
    }
  });
}
export function activate(db){
  atomic(db,()=>{
    check(!db.prepare('SELECT 1 FROM ai_routing LIMIT 1').get(),'rules already exist');
    for(const base of ['chat','agent'])check(db.prepare("SELECT 1 FROM ai_access a JOIN ai_models m USING(route) WHERE a.channel=? AND a.route=? AND a.enabled AND m.enabled AND m.provider='Gateway'").get(base,base));
    for(const route of routes)db.prepare("INSERT INTO ai_models VALUES(?,'Gateway',1,0,NULL,NULL)").run(route);
    for(const rule of rules)db.prepare('INSERT INTO ai_routing VALUES(?,?,?)').run(...rule);
    db.exec('UPDATE ai_version SET version=version+1 WHERE n=1');
    db.prepare("INSERT INTO audit(actor,action,target,created) VALUES('operator','ai-routing','intelligent-routing-v1',?)").run(Date.now());
  });
}
const samples={
  simple:'Reply only with the number 42.',
  reasoning:'A box has 3 red and 4 blue balls. How many unordered pairs have different colors? Return only the number.',
  coding:'Implement double(n) in Python. Return only a single line def statement multiplying n by 2. No markdown.',
  browser:'Open https://example.org/ using the open_page tool.',
  document:'Read this document and return the final balance as digits only. Invoice: opening 900, fee 100, paid 250.',
  json:'Return strict JSON only with exactly one key sum, the numeric sum of 13 and 29.',
  summary:'Summarize in at most 8 English words: A meeting initially planned for Monday was postponed and will now be on Friday.',
  review:'Audit the answer 41 for 17+25. Return only strict JSON with exactly one key corrected containing the correct number.',
  light:'Open https://example.org/ using the open_page tool.'
};
export function valid(kind,m){
  const s=m?.content?.trim()||'';
  if(kind==='browser'||kind==='light'){
    const f=m?.tool_calls?.[0]?.function;
    return m.tool_calls?.length===1&&f?.name==='open_page'&&JSON.parse(f.arguments).url==='https://example.org/';
  }
  if(kind==='coding')return /^def double\(n\):\s*return (n\s*\*\s*2|2\s*\*\s*n|n\s*\+\s*n)$/.test(s);
  if(kind==='summary')return /friday/i.test(s)&&s.split(/\s+/).length<=8;
  if(kind==='review'||kind==='json')return JSON.stringify(JSON.parse(s))===(kind==='review'?'{"corrected":42}':'{"sum":42}');
  return s===({simple:'42',reasoning:'12',document:'750'})[kind];
}
async function probe(env,live){
  const url=env.CHAT_GATEWAY_URL;
  check(/^http:\/\/127\.0\.0\.1:24128\/(api\/)?v1\/chat\/completions$/.test(url)&&env.CHAT_GATEWAY_KEY,'gateway unavailable');
  let ai,db;
  if(live){
    db=new DatabaseSync(env.DB_PATH,{timeout:5000});
    ai=(await import('./ai-control.mjs')).aiControl(db,{admin:()=>false});
  }
  const results=await Promise.all(Object.entries(samples).map(async([kind,prompt])=>{
    const start=Date.now(),model=alias(kind);
    let status=0;
    try{
      if(ai){
        for(const [base,task,target] of rules.filter(r=>r[2]===model)){
          const plans=db.prepare('SELECT plan FROM ai_access WHERE channel=? AND route=? AND enabled').all(base,base);
          check(plans.length&&plans.every(p=>ai.select(p.plan,base,null,task).route===target));
        }
      }
      const body={model,messages:[{role:'user',content:prompt}],stream:false,max_tokens:512};
      if(['browser','light'].includes(kind))body.tools=[{type:'function',function:{name:'open_page',description:'Open a page',parameters:{type:'object',properties:{url:{type:'string'}},required:['url']}}}];
      const r=await fetch(url,{method:'POST',signal:AbortSignal.timeout(75000),redirect:'error',
        headers:{Authorization:'Bearer '+env.CHAT_GATEWAY_KEY,'Content-Type':'application/json','X-OmniRoute-No-Cache':'true','X-OmniRoute-No-Memory':'true','X-OmniRoute-No-Log':'true'},body:JSON.stringify(body)});
      status=r.status;
      const data=await r.json();
      const ok=r.ok&&valid(kind,data.choices[0].message);
      console.log(kind,status,ok?'PASS':'FAIL',Date.now()-start,data.usage?.total_tokens);
      return ok;
    }catch{console.log(kind,status,'FAIL');return false}
  }));
  db?.close();
  return results.every(Boolean);
}
if(process.argv[1]==='-'||process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const mode=process.argv[2];
    if(['stage','upgrade','rollback'].includes(mode)){
      check(process.env.DATA_DIR==='/app/data');
      const db=new DatabaseSync('/app/data/storage.sqlite',{timeout:5000});
      const file='/app/data/lord-ir-before-live-v2.json';
      if(mode==='rollback')restore(db,JSON.parse(readFileSync(file,'utf8')));
      else stage(db,{upgrade:mode==='upgrade',backup:rows=>writeFileSync(file,JSON.stringify(rows),{flag:'wx',mode:0o600})});
      db.close();
    }else{
      check(['check','enable','live'].includes(mode));
      check(await probe(process.env,mode==='live'),'probe failed');
      if(mode==='enable'){
        const db=new DatabaseSync(process.env.DB_PATH);
        activate(db);db.close();
      }
    }
    console.log(mode,'OK');
  }catch(e){console.error('Stopped',e.code||(/^[a-z ]+$/.test(e.message)?e.message:'check failed'));process.exitCode=1}
}
