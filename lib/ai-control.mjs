import {priceSchema,rememberUsage,priceEvidenceSQL,activeTariffs} from './price-evidence.mjs';
import {freePlan} from './platform.mjs';
import {qualitySchema,blockedRoute} from './quality-policy.mjs';
import {kinds} from './task-routing.mjs';
import {rateUnits,modelCost,meteredTokens} from './model-cost.mjs';
import {identityReply,publicDiscussion,productStream} from './product-identity.mjs';
import {readCsv,safeCsv} from './agent-csv.mjs';
import {randomUUID} from 'node:crypto';
const reject=(status=400,code='invalid')=>{throw Object.assign(Error(code),{status,code})};
const check=(v,max=100000000)=>Number.isSafeInteger(v)&&v>=0&&v<=max?v:reject();
const id=v=>typeof v==='string'&&/^[a-zA-Z0-9_][a-zA-Z0-9._:/@+-]{0,127}$/.test(v)?v:reject();
const bool=v=>typeof v==='boolean'?Number(v):reject();
export {identity,identityReply} from './product-identity.mjs';
export function forbidOverrides(data){
  if(Object.keys(data).some(k=>/^(taskKind|combo|routing|model|provider|gateway|route|system|messages|engine|temperature|max[_-]?tokens)([_-]?(id|name|key|url))?$/i.test(k)))reject(403,'forbidden');
}
// Combo targets are stored in OmniRoute, outside the public-facing route catalog.
const privateRoutes=['nvidia/moonshotai/kimi-k3.1-pro','nvidia/nvidia/nemotron-3.5-lightning-30b-a3b',
  ...['tiered-high','tiered-xhigh','high','low','medium','xhigh'].map(tier=>'agy/gemini-helium-'+tier)];
// Hold potential name prefixes across event boundaries, even when a response stops midway.
function maskEngine(names,technical=false,replacement='Lord AI',prose=false){
  const terms=[...new Set([...names,...privateRoutes,'pilot/lord-pilot','lord-pilot','بايلوت لورد بايلوت',...(technical?[]:['OmniRoute','OpenClaw','Hydrogen','Helium','هيليوم','هليوم','Kimi','Moonshot','DeepSeek','GLM-','Qwen','Gemini','GPT-','ChatGPT','Claude','Anthropic','OpenAI','NVIDIA','Nemotron','نيموترون','نيمترون','Llama','Mistral','Grok','جيميني','كيمي','هيدروجين','كلود','شات جي بي تي','ديب سيك','أوبن كلاو','أوبن إيه آي','أوبن أي آي','Astra','Opus','Sonnet'])].filter(Boolean))].sort((a,b)=>b.length-a.length);
  const compact=s=>s.normalize('NFKC').toLowerCase().replace(/[أإآٱ]/g,'ا').replace(/ى/g,'ي').replace(/[\s\p{Cf}\p{M}\p{P}\p{S}]/gu,'');
  const tokens=[...new Set(terms.map(compact).filter(Boolean))];
  const trie=new Map();
  for(const name of tokens){
    let n=trie;
    for(const c of name){if(!n.has(c))n.set(c,new Map());n=n.get(c)}
    n.end=true;
  }
  let pending='';
  function push(chunk='',final=false){
    const raw=pending+chunk;
    const positions=[],chars=[];
    let offset=0;
    for(const char of raw){
      for(const c of compact(char)){positions.push(offset);chars.push(c)}
      offset+=char.length;
    }
    positions.push(raw.length);
    let out='',cursor=0;
    for(let i=0;i<chars.length;){
      let node=trie,j=i,hit=0;
      while(j<chars.length&&node.has(chars[j])){
        node=node.get(chars[j++]);if(node.end)hit=j;
      }
      if(!final&&j===chars.length&&node.size){
        out+=raw.slice(cursor,positions[i]);pending=raw.slice(positions[i]);return out;
      }
      if(hit){
        const end=positions[hit-1];
        const after=end+(raw.codePointAt(end)>65535?2:1);
        // A coincidental word in normal prose (including a substring of
        // الكيمياء) needs sentence context. Never exempt a full private route
        // or a disguised match. Approval and diagnostic filters stay strict.
        const source=raw.slice(positions[i],after);
        const ordinary=prose&&/^(?:hydrogen|helium|هيليوم|هليوم|claude|opus|sonnet|llama|gemini|moonshot|astra|mistral|grok|كيمي|هيدروجين|كلود|جيميني)$/iu.test(source.normalize('NFKC').replace(/\p{M}/gu,''));
        out+=raw.slice(cursor,positions[i])+(ordinary?source:replacement);
        cursor=after;
        i=hit;
      }else i++;
    }
    pending='';
    return out+raw.slice(cursor);
  }
  return {push};
}
// The external worker runs without the web app's admin context. Share the
// same output policy there, including historical references and structured
// artifacts. Older standalone worker installations may lack a route catalog.
function routeTerms(db,technical){
  if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='ai_models'").get())return [];
  const rows=db.prepare("SELECT route name FROM ai_models UNION SELECT name FROM ai_providers WHERE name<>'Gateway'").all();
  const terms=rows.flatMap(x=>[x.name,...x.name.split(/[/:]/).filter(s=>s.length>=4&&!/^pilot$/i.test(s))]);
  // Generic channel names are also ordinary words. Keep full private paths.
  return terms.filter(s=>s.length>=3&&!/^(?:lord[ _-]?ai|chat|agent)$/i.test(s)&&
    (!technical||!/^(?:openai|chatgpt|openclaw|anthropic|gemini|deepseek|claude|gpt|kimi|llama|qwen|mistral|grok|nvidia|omniroute|moonshot)$/i.test(s)));
}
function answerMask(db,title,technical){
  return maskEngine(routeTerms(db,technical),technical,'\uFFF9',Boolean(title)&&!identityReply(title));
}
export function answerFilter(db,title=''){
  const technical=publicDiscussion(title);
  return productStream(answerMask(db,title,technical),title,technical);
}
export function cleanAnswer(db,item,hasContext=false){
  if(!item?.result||item.mode==='compare')return item;
  const title=item.title||'';
  const direct=(!item.format||item.format==='txt')&&!hasContext&&!item.filename&&!item.context&&identityReply(title);
  if(direct){item.result=direct;return item}
  const technical=publicDiscussion(title);
  const mask=answerMask(db,title,technical);
  const clean=s=>productStream(mask,title,technical).push(s,true);
  if(item.format==='site'){
    // Reconstruct the exported schema, excluding any extra fields such as
    // provider debug metadata. Never rewrite schema keys or palette names.
    const raw=item.result.trim().replace(/^\x60{3}(?:json)?\s*|\s*\x60{3}$/gi,'');
    try{
      const spec=JSON.parse(raw);
      const {language,theme}=spec;
      const safe={language,theme};
      for(const k of ['brand','title','summary','button'])safe[k]=clean(spec[k]);
      safe.sections=spec.sections.map(s=>({title:clean(s.title),body:clean(s.body)}));
      item.result=JSON.stringify(safe);
    }catch{item.result=clean(item.result)}
  }else if(item.format==='csv'){
    // Redaction must never consume a delimiter or concatenate cells.
    let rows;
    try{rows=readCsv(item.result)}
    catch{
      item.result=clean(item.result);
      item.preview=null;
      return item;
    }
    let changed=false;
    const sanitized=rows.map(row=>row.map(val=>{
      const next=clean(val);if(next!==val)changed=true;
      return next;
    }));
    if(changed)item.result=safeCsv(sanitized.map(row=>row.map(s=>'"'+s.replaceAll('"','""')+'"').join(',')).join('\r\n'));
    if(item.preview)item.preview=sanitized.slice(0,26).map(row=>row.slice(0,20));
  }else item.result=clean(item.result);
  return item;
}
// Read-only discovery on the same operator-owned loopback service as chat.
// Do not accept an endpoint or credentials from the client, even for an admin.
export async function gatewayCatalog(gateway,key,transport=fetch){
  if(!['http://127.0.0.1:24128/v1/chat/completions','http://127.0.0.1:24128/api/v1/chat/completions'].includes(gateway)||!key)reject(503,'offline');
  try{
    const res=await transport(gateway.replace(/chat\/completions$/,'models'),{
      method:'GET',redirect:'error',signal:AbortSignal.timeout(7000),
      headers:{Accept:'application/json',Authorization:'Bearer '+key}
    });
    if(!res.ok){await res.body?.cancel();throw Error()}
    const chunks=[];let size=0;
    for await(const part of res.body){if((size+=part.length)>2097152)throw Error();chunks.push(part)}
    const list=JSON.parse(Buffer.concat(chunks).toString()).data;
    if(!Array.isArray(list))throw Error();
    const routes=new Set();
    for(const m of list){
      if(typeof m?.id!=='string'||m.id===key||/^sk-/i.test(m.id))continue;
      try{routes.add(id(m.id))}catch{}
      if(routes.size===2000)break;
    }
    return {routes:[...routes].sort()};
  }catch{reject(502,'external_failed')}
}
export function aiControl(db,{admin,model}){
  qualitySchema(db);
  db.exec('CREATE TABLE IF NOT EXISTS ai_overrides(owner TEXT NOT NULL REFERENCES users(id), channel TEXT NOT NULL, route TEXT NOT NULL REFERENCES ai_models(route),enabled INTEGER NOT NULL,PRIMARY KEY(owner,channel));'+
    'CREATE TABLE IF NOT EXISTS ai_tasks(job TEXT PRIMARY KEY,owner TEXT,plan TEXT,route TEXT,created INTEGER);'+
    'CREATE TABLE IF NOT EXISTS ai_providers(name TEXT PRIMARY KEY, enabled INTEGER NOT NULL);'+
    'CREATE TABLE IF NOT EXISTS ai_models(route TEXT PRIMARY KEY, provider TEXT NOT NULL REFERENCES ai_providers(name), enabled INTEGER NOT NULL, vision INTEGER NOT NULL, input INTEGER, output INTEGER);'+
    'CREATE TABLE IF NOT EXISTS ai_task_kind(job TEXT PRIMARY KEY REFERENCES ai_tasks(job) ON DELETE CASCADE,kind TEXT NOT NULL);'+
    'CREATE TABLE IF NOT EXISTS ai_routing(base TEXT REFERENCES ai_models(route),kind TEXT,route TEXT REFERENCES ai_models(route),PRIMARY KEY(base,kind));'+
    'CREATE TABLE IF NOT EXISTS ai_access(plan TEXT NOT NULL REFERENCES plans(code), channel TEXT NOT NULL, route TEXT NOT NULL REFERENCES ai_models(route), enabled INTEGER NOT NULL, PRIMARY KEY(plan,channel));'+
    'CREATE TABLE IF NOT EXISTS ai_ledger(work TEXT PRIMARY KEY, owner TEXT, plan TEXT, channel TEXT, provider TEXT, route TEXT, input INTEGER, output INTEGER, cost INTEGER, created INTEGER);'+
    'CREATE TABLE IF NOT EXISTS ai_cache_rates(route TEXT PRIMARY KEY REFERENCES ai_models(route) ON DELETE CASCADE,cached INTEGER NOT NULL);'+
    'CREATE TABLE IF NOT EXISTS ai_price_proof(work TEXT PRIMARY KEY REFERENCES ai_ledger(work) ON DELETE CASCADE,residual INTEGER NOT NULL,hit INTEGER NOT NULL,a INTEGER NOT NULL,b INTEGER NOT NULL,c INTEGER);'+
    'CREATE TABLE IF NOT EXISTS ai_invoice_totals(revision INTEGER PRIMARY KEY,month TEXT NOT NULL,cents INTEGER,note TEXT NOT NULL,created INTEGER NOT NULL);'+
    'CREATE INDEX IF NOT EXISTS ai_invoice_month ON ai_invoice_totals(month,revision);'+
    'CREATE INDEX IF NOT EXISTS ai_by_date ON ai_ledger(created);'+
    'CREATE INDEX IF NOT EXISTS ai_ledger_job ON ai_ledger(owner,work);'+
    'CREATE INDEX IF NOT EXISTS ai_ledger_estimates ON ai_ledger(owner,channel,route,created DESC);'+
    'CREATE TABLE IF NOT EXISTS ai_cash(receipt TEXT PRIMARY KEY, kind TEXT, cents INTEGER, note TEXT, created INTEGER);'+
    'CREATE TABLE IF NOT EXISTS ai_allocations(receipt TEXT PRIMARY KEY REFERENCES ai_cash(receipt),plan TEXT NOT NULL REFERENCES plans(code));'+
    'CREATE INDEX IF NOT EXISTS ai_cash_date ON ai_cash(created);'+
    'CREATE TABLE IF NOT EXISTS ai_version(n INTEGER PRIMARY KEY CHECK(n=1),version INTEGER);INSERT OR IGNORE INTO ai_version VALUES(1,0);');
  priceSchema(db);
  const one=(q,...args)=>db.prepare(q).get(...args),all=(q,...args)=>db.prepare(q).all(...args),run=(q,...args)=>db.prepare(q).run(...args);
  const version=()=>one('SELECT version FROM ai_version').version;
  const requireAdmin=user=>{if(!admin(user))reject(403,'forbidden')};
  run("INSERT OR IGNORE INTO ai_providers VALUES('Gateway',1)");
  if(model){
    run("INSERT OR IGNORE INTO ai_models VALUES(?,'Gateway',1,0,NULL,NULL)",model);
    for(const channel of ['chat','agent','vision']){
      run('INSERT OR IGNORE INTO ai_access SELECT code,?,?,? FROM plans',channel,model,channel==='vision'?0:1);
    }
  }
  // Bootstrap only an untouched catalog. Preserve every explicit admin choice,
  // including a disabled provider or a disabled vision channel.
  if(model&&!version()){
    run("UPDATE ai_models SET vision=1 WHERE route=? AND provider='Gateway'",model);
    run("UPDATE ai_access SET enabled=1 WHERE channel='vision' AND route=?",model);
  }
  function select(plan,channel,owner=null,kind=null){
    const policy=one('SELECT m.*,(SELECT cached/100.0 FROM ai_cache_rates cr WHERE cr.route=m.route) AS cached,a.plan,a.channel FROM ai_access a LEFT JOIN ai_overrides o ON o.owner=? AND a.channel=o.channel JOIN ai_models m ON coalesce(o.route,a.route)=m.route JOIN ai_providers p ON p.name=m.provider WHERE a.plan=? AND a.channel=? AND a.enabled=1 AND coalesce(o.enabled,1)=1 AND p.enabled=1 AND m.enabled=1 AND (a.channel!=? OR m.vision=1)',owner,plan,channel,'vision');
    const now=Date.now();
    if(owner&&plan===freePlan&&one('SELECT 1 FROM quality_free_hold WHERE owner=? AND until>?',owner,now))reject(429,'too_many');
    if(policy&&blockedRoute(db,policy.route,now))reject(503,'offline');
    if(!policy)reject(403,channel==='vision'?'vision_unavailable':'service_disabled');
    // Explicit account pins and vision always win. Bind rules to a base
    // alias, so replacing a plan's combo cannot revive an old rule.
    if(channel==='vision'||!kinds.includes(kind)||one('SELECT 1 FROM ai_overrides WHERE owner=? AND channel=?',owner,channel))return policy;
    const rule=one('SELECT route FROM ai_routing WHERE base=? AND kind=?',policy.route,kind);
    if(!rule||rule.route===policy.route||blockedRoute(db,rule.route,now))return policy;
    return one(`SELECT m.*,cr.cached/100.0 cached,? plan,? channel FROM ai_models m
      JOIN ai_providers p ON p.name=m.provider LEFT JOIN ai_cache_rates cr USING(route)
      WHERE m.route=? AND m.enabled=1 AND p.enabled=1`,plan,channel,rule.route)??policy;
  }
  function admit(owner,id,e,local=false,kind=null){
    const p=select(e.code,'agent',owner,kind);
    if(local)return;
    run('INSERT INTO ai_tasks VALUES(?,?,?,?,?)',id,owner,e.code,p.route,Date.now());
    if(kinds.includes(kind))run('INSERT INTO ai_task_kind VALUES(?,?)',id,kind);
  }
  function meter(work,owner,p,usage){
    const input=usage?.prompt_tokens??usage?.input_tokens,output=usage?.completion_tokens??usage?.output_tokens;
    const price=modelCost(p,usage,input,output);
    // Works inside an existing quota settlement as well as a stand-alone write.
    db.exec('SAVEPOINT price_call');
    try{
      const inserted=run('INSERT OR IGNORE INTO ai_ledger VALUES(?,?,?,?,?,?,?,?,?,?)',work,owner,p.plan,p.channel,p.provider,p.route,
        meteredTokens(input)?input:null,meteredTokens(output)?output:null,price?.micro??null,Date.now());
      if(inserted.changes)rememberUsage(db,work,usage,input,output);
      if(inserted.changes&&price)run('INSERT INTO ai_price_proof VALUES(?,?,?,?,?,?)',work,price.residual,price.hit,price.a,price.b,price.c);
      db.exec('RELEASE price_call');
    }catch(error){db.exec('ROLLBACK TO price_call; RELEASE price_call');throw error}
  }
  function read(user,month){
    requireAdmin(user);
    month=month||new Date().toISOString().slice(0,7);
    if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month))reject();
    const start=Date.parse(month+'-01'),end=new Date(start);end.setUTCMonth(end.getUTCMonth()+1);
    const args=[start,+end];
    const {joins,cost,residual,omniSource,omniJoin,quote,tariff,cached}=priceEvidenceSQL(db);
    const usage=all(`SELECT channel,provider,route,plan,count(*) calls,sum(input) input,sum(output) output,
        sum(${cost})+coalesce(sum(${residual}),0)/10000.0 cost,count(*)-count(${cost}) unpriced,
        count(${omniSource}) omni,
        count(${cost})-count(${residual}) legacy,coalesce(sum(coalesce(hit,${cached})),0) cachedTokens,
        count(${quote}) quoted,total(${quote}) quoteNanoUSD,
        count(${tariff}) repriced,total(${tariff}) tariffCost
      FROM ai_ledger l LEFT JOIN ai_price_proof p USING(work)
      ${joins}
      WHERE l.created>=? AND l.created<? GROUP BY channel,provider,route,plan ORDER BY calls DESC`,...args);
    for(const row of usage){
      if(!Number.isSafeInteger(row.quoteNanoUSD)){row.quoted=0;row.quoteNanoUSD=null}
    }
    const tasks=one("SELECT count(*) n FROM ai_tasks t JOIN agent_jobs j ON j.id=t.job WHERE j.state IN ('complete','uncertain','running') AND t.created>=? AND t.created<? AND NOT EXISTS(SELECT 1 FROM ai_ledger l WHERE l.work LIKE t.job||'/%')",...args).n;
    const cash=all('SELECT plan,kind,sum(cents) cents FROM ai_cash LEFT JOIN ai_allocations USING(receipt) WHERE created>=? AND created<? GROUP BY plan,kind',...args);
    const amount=(k,p=undefined)=>cash.reduce((total,x)=>total+(x.kind===k&&(p===undefined||x.plan===p)?x.cents:0),0);
    const plans=[...all('SELECT code FROM plans ORDER BY rowid').map(p=>p.code),null].map(plan=>{
      const lines=usage.filter(u=>u.plan===plan);
      const income=amount('income',plan),refund=amount('refund',plan),expense=amount('expense',plan);
      const costs=lines.reduce((a,u)=>a+(u.cost||0),0),unknown=lines.reduce((a,u)=>a+u.unpriced,0);
      return {plan,income,refund,expense,costs,unknown,margin:(income-refund-expense)*10000-costs};
    });
    const costs=usage.reduce((a,b)=>a+(b.cost||0),0),unpriced=usage.reduce((a,b)=>a+b.unpriced,0);
    const totals={tasks,income:amount('income')-amount('refund'),expense:amount('expense'),costs,unpriced,margin:(amount('income')-amount('refund')-amount('expense'))*10000-costs};
    const receipts=!!one("SELECT 1 FROM sqlite_schema WHERE name='token_calls'");
    const days=all(`WITH entries AS (
        SELECT date(l.created/1000,'unixepoch') day,1 calls,
        coalesce(${receipts?"(SELECT charged FROM token_calls WHERE id=l.work AND status='actual'),":''}l.input+l.output,0) tokens,
        ${cost} IS NULL unknown,coalesce(${cost},0) cost,0 cash,coalesce(${residual},0) adjustment FROM ai_ledger l LEFT JOIN ai_price_proof p USING(work) ${omniJoin} WHERE l.created>=? AND l.created<?
        UNION ALL SELECT date(created/1000,'unixepoch'),0,0,0,0,(CASE WHEN kind='income' THEN cents ELSE -cents END)*10000,0
        FROM ai_cash WHERE created>=? AND created<?)
      SELECT day,sum(calls) calls,sum(tokens) tokens,sum(unknown) unknown,sum(cost)+sum(adjustment)/10000.0 cost,sum(cash-cost)-sum(adjustment)/10000.0 margin
      FROM entries GROUP BY day ORDER BY day DESC`,...args,...args);
    const performance=[];
    let estimates=0,held=0,unconfirmed=0;
    if(one("SELECT 1 FROM sqlite_schema WHERE name='chat_latency'")){
      // Reservation is written when the relay asks to dispatch. Pair it with
      // the matching completed turn to separate pre-dispatch startup and the
      // time after admission. Historical turns without a hold remain unpaired.
      const ingress=!!one("SELECT 1 FROM sqlite_schema WHERE name='chat_latency_ingress'");
      const values=all(`SELECT t.first_ms,t.prepared,c.created-(t.created-t.total_ms) before_ms,
          ${ingress?'i.gateway_first_ms':'NULL'} gateway_first_ms
        FROM chat_latency t LEFT JOIN token_calls c ON c.id=t.work
        ${ingress?'LEFT JOIN chat_latency_ingress i ON i.work=t.work':''}
        WHERE t.created>=? AND t.created<? ORDER BY t.first_ms`,...args);
      for(const prepared of [null,0,1]){
        const rows=prepared===null?values:values.filter(r=>r.prepared===prepared);
        const percentile=p=>rows[Math.ceil(rows.length*p)-1]?.first_ms??null;
        const paired=rows.filter(r=>r.before_ms!=null&&r.before_ms>=0&&r.before_ms<=r.first_ms);
        const measured=rows.filter(r=>r.gateway_first_ms!=null&&r.gateway_first_ms>=0&&r.gateway_first_ms<=r.first_ms);
        const median=(group,pick)=>group.map(pick).sort((a,b)=>a-b)[Math.ceil(group.length*.5)-1]??null;
        performance.push({prepared,count:rows.length,median:percentile(.5),p95:percentile(.95),
          paired:paired.length,beforeRelay:median(paired,r=>r.before_ms),afterRelay:median(paired,r=>r.first_ms-r.before_ms),
          ingressCount:measured.length,firstGatewayText:median(measured,r=>r.gateway_first_ms),
          gatewayToServerOutput:median(measured,r=>r.first_ms-r.gateway_first_ms)});
      }
    }
    if(receipts){
      const b=one("SELECT count(*) FILTER(WHERE status='estimated' AND charged>0) estimates,count(*) FILTER(WHERE status='estimated' AND charged=0) unconfirmed,count(*) FILTER(WHERE status='held') held FROM token_calls WHERE created>=? AND created<?",...args);
      estimates=b.estimates;held=b.held;unconfirmed=b.unconfirmed;
    }
    const legacy=usage.reduce((n,row)=>n+row.legacy,0);
    const invoice=one('SELECT cents,note,created FROM ai_invoice_totals WHERE month=? ORDER BY revision DESC LIMIT 1',month);
    const missing=receipts?one(`SELECT count(*) n FROM token_calls t WHERE t.created>=? AND t.created<? AND t.status='actual'
      AND NOT EXISTS(SELECT 1 FROM ai_ledger l WHERE l.work=t.id AND l.owner=t.owner)`,...args).n:0;
    const feeTables=one("SELECT count(*) n FROM sqlite_schema WHERE type='table' AND name IN ('billing_receipts','billing_fees')").n;
    const missingFees=feeTables===2?one(`SELECT count(*) n FROM ai_cash c JOIN billing_receipts r USING(receipt)
      LEFT JOIN billing_fees f USING(receipt) WHERE c.created>=? AND c.created<? AND f.cents IS NULL`,...args).n:0;
    const gaps=tasks||estimates||held||unconfirmed||missing;
    const complete=!(unpriced||gaps);
    const billed=invoice?.cents!=null,selectedCost=billed?invoice.cents*10000:complete?costs:null;
    const net=(totals.income-totals.expense)*10000;
    const financials={legacy,missing,...(missingFees?{missingFees}:{}),complete,closed:+end<=Date.now(),invoice:invoice??null,
      basis:billed?'invoice':complete?'rates':'incomplete',cost:selectedCost,
      margin:selectedCost==null||missingFees?null:billed?(totals.income-totals.expense-invoice.cents)*10000:net-costs};
    const quoted=usage.reduce((sum,row)=>sum+row.quoted,0);
    const nanoUSD=usage.reduce((sum,row)=>sum+(row.quoteNanoUSD??0),0);
    const routerCost=quoted&&Number.isSafeInteger(nanoUSD)?nanoUSD/1000:null;
    const repriced=usage.reduce((sum,row)=>sum+row.repriced,0);
    const tariffCost=usage.reduce((sum,row)=>sum+row.tariffCost,0);
    const unknown=unpriced-quoted-repriced;
    const combined=!billed&&!gaps&&unpriced&&!unknown&&(!quoted||routerCost!=null)?costs+(routerCost??0)+tariffCost:null;
    const forecast={quoted,unknown,routerCost,...(repriced?{repriced,tariffCost}:{}),cost:combined,margin:combined==null||missingFees?null:net-combined};
    const now=Date.now();
    // Current quotes for the calculator. Historical months use their own
    // receipt timestamps and never inherit the active price retroactively.
    const reference={date:new Date(now).toISOString(),rates:activeTariffs(db,now)
      .map(r=>({route:r.model+' · '+r.fingerprint.slice(0,12),source:r.source,input:r.input,output:r.output,cached:r.cached}))};
    // This live comparison crosses UTC month boundaries. Keep month totals separate.
    const recentRoutes=all(`SELECT plan,channel,route,count(*) calls,
       count(*) FILTER (WHERE created>=?) hourCalls FROM ai_ledger
       WHERE created>=? AND created<=? AND channel IN ('chat','agent')
       GROUP BY plan,channel,route ORDER BY plan,channel,route`,now-3600000,now-86400000,now);
    return {routingKinds:kinds,routingRules:all("SELECT * FROM ai_routing"),financials,forecast,days,performance,estimates,held,unconfirmed,recentRoutes,version:version(),month,providers:all('SELECT * FROM ai_providers'),models:all('SELECT m.*,cr.cached/100.0 AS cached FROM ai_models m LEFT JOIN ai_cache_rates cr USING(route)'),rules:all('SELECT * FROM ai_access ORDER BY plan,channel'),
      overrides:all('SELECT u.handle,o.channel,o.route,o.enabled FROM ai_overrides o JOIN users u ON o.owner=u.id ORDER BY u.handle,o.channel LIMIT 500'),
      accounts:all(`SELECT u.handle,count(*) calls,sum(${cost})+coalesce(sum(${residual}),0)/10000.0 cost,sum(l.input) input,sum(l.output) output,count(*)-count(${cost}) unknown FROM ai_ledger l LEFT JOIN ai_price_proof p USING(work) ${omniJoin} JOIN users u ON u.id=l.owner WHERE l.created>=? AND l.created<? GROUP BY u.id ORDER BY cost DESC,calls DESC LIMIT 100`,...args),
      reference,usage,plans,totals,receipts:all('SELECT * FROM ai_cash LEFT JOIN ai_allocations USING(receipt) WHERE created>=? AND created<? ORDER BY created DESC LIMIT 100',...args)};
  }
  function write(user,d){
    requireAdmin(user);
    db.exec('BEGIN IMMEDIATE');
    try{
      if(d.version!==version())reject(409,'stale');
      let target;
      if(d.action==='provider'){
        target=id(d.name);
        if(one('SELECT count(*) n FROM ai_providers').n>=32&&!one('SELECT 1 FROM ai_providers WHERE name=?',target))reject();
        run('INSERT INTO ai_providers VALUES(?,?) ON CONFLICT(name) DO UPDATE SET enabled=excluded.enabled',target,bool(d.enabled));
      }else if(d.action==='model'){
        target=id(d.route);
        if(!one('SELECT 1 FROM ai_providers WHERE name=?',id(d.provider))||one('SELECT count(*) n FROM ai_models').n>=128&&!one('SELECT 1 FROM ai_models WHERE route=?',target))reject();
        const rate=x=>x===null||rateUnits(x)!==null?x:reject();
        run('INSERT INTO ai_models VALUES(?,?,?,?,?,?) ON CONFLICT(route) DO UPDATE SET provider=excluded.provider,enabled=excluded.enabled,vision=excluded.vision,input=excluded.input,output=excluded.output',target,d.provider,bool(d.enabled),bool(d.vision),rate(d.input),rate(d.output));
        if(d.cached!=null){
          const units=rateUnits(d.cached);
          if(units==null||d.input==null)reject();
          run('INSERT OR REPLACE INTO ai_cache_rates VALUES(?,?)',target,units);
        }else if(Object.hasOwn(d,'cached'))run('DELETE FROM ai_cache_rates WHERE route=?',target);
        else if(one('SELECT 1 FROM ai_cache_rates WHERE route=?',target))reject(409,'stale');
      }else if(d.action==='invoice'){
        if(typeof d.month!=='string'||!/^20[0-9]{2}-(0[1-9]|1[0-2])$/.test(d.month)||
           d.month>=new Date().toISOString().slice(0,7)||d.confirm!==true||typeof d.note!=='string'||!d.note.trim()||d.note.length>120)reject();
        target=d.month+'/'+(d.version+1);
        const cents=d.cents===null?null:check(d.cents);
        if(cents===null&&one('SELECT cents FROM ai_invoice_totals WHERE month=? ORDER BY revision DESC LIMIT 1',d.month)?.cents==null)reject();
        run('INSERT INTO ai_invoice_totals VALUES(?,?,?,?,?)',d.version+1,d.month,cents,d.note.trim(),Date.now());
      }else if(d.action==='routing'){
        if(!kinds.includes(d.kind)||!one("SELECT 1 FROM ai_access WHERE route=? AND channel IN ('chat','agent')",id(d.base)))reject();
        target=d.base+'/'+d.kind+'/'+id(d.route);
        if(d.base===d.route)run('DELETE FROM ai_routing WHERE base=? AND kind=?',d.base,d.kind);
        else{
          if(!one('SELECT 1 FROM ai_models m JOIN ai_providers p ON p.name=m.provider WHERE route=? AND m.enabled=1 AND p.enabled=1',d.route))reject();
          run('INSERT OR REPLACE INTO ai_routing VALUES(?,?,?)',d.base,d.kind,d.route);
        }
      }else if(d.action==='access'){
        target=id(d.plan)+'/'+id(d.channel);
        if(!['chat','agent','vision'].includes(d.channel)||!one('SELECT 1 FROM plans WHERE code=?',d.plan)||!one('SELECT 1 FROM ai_models WHERE route=? AND (?=0 OR vision=1)',id(d.route),Number(d.channel==='vision'&&d.enabled)))reject();
        run('INSERT OR REPLACE INTO ai_access VALUES(?,?,?,?)',d.plan,d.channel,d.route,bool(d.enabled));
      }else if(d.action==='override'){
        if(typeof d.handle!=='string'||!['chat','agent','vision'].includes(d.channel)||!['inherit','deny','route'].includes(d.mode))reject();
        const handle=d.handle.trim().toLowerCase().replace(/^@/,''),u=one('SELECT id FROM users WHERE handle=?',handle);
        if(!u)reject(404,'not_found');
        target=handle+'/'+d.channel+'/'+d.mode;
        if(d.mode==='inherit')run('DELETE FROM ai_overrides WHERE owner=? AND channel=?',u.id,d.channel);
        else{
          if(!one('SELECT 1 FROM ai_models WHERE route=? AND (?=0 OR vision=1)',id(d.route),Number(d.channel==='vision'&&d.mode==='route')))reject();
          run('INSERT OR REPLACE INTO ai_overrides VALUES(?,?,?,?)',u.id,d.channel,d.route,Number(d.mode==='route'));
        }
      }else if(d.action==='cash'){
        if(!['income','expense','refund'].includes(d.kind)||!check(d.cents)||typeof d.note!=='string'||!d.note.trim()||d.note.length>120)reject();
        target=randomUUID();
        run('INSERT INTO ai_cash VALUES(?,?,?,?,?)',target,d.kind,d.cents,d.note.trim(),Date.now());
        if(d.plan!=null&&d.plan!=='general'){
          if(!one('SELECT 1 FROM plans WHERE code=?',id(d.plan)))reject();
          run('INSERT INTO ai_allocations VALUES(?,?)',target,d.plan);
        }
      }else reject();
      run('UPDATE ai_version SET version=version+1');
      run('INSERT INTO audit(actor,action,target,created) VALUES(?,?,?,?)',user.id,'ai-'+d.action,target,Date.now());
      db.exec('COMMIT');
    }catch(e){db.exec('ROLLBACK');throw e}
    return {ok:true};
  }
  function filter(){
    // Tool approvals are account-facing even when the operator runs a task.
    return maskEngine(routeTerms(db,false));
  }
  function clean(user,item,hasContext=false){
    // Privileged diagnostic objects have no work type or display fields.
    // Real Chat/Agent results receive the same treatment for all accounts.
    if(!item||admin(user)&&!item.mode&&!item.format&&!item.title)return item;
    return cleanAnswer(db,item,hasContext);
  }
  const jobKind=job=>one('SELECT kind FROM ai_task_kind WHERE job=?',job)?.kind;
  return {read,write,admit,jobKind,select,meter,filter,clean};
}
