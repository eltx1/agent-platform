import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {brokerCapacity,readPolicy} from './operations.mjs';
import {byteRange} from './social-video.mjs';
import {checkAllowance} from './token-budget.mjs';
import {mediaProvider,mediaProblem} from './media-provider.mjs';

const day=86400000,MiB=1024**2;
const hash=s=>createHash('sha256').update(s).digest('hex');
const fail=(status=400,code='invalid')=>{throw Object.assign(Error(code),{status,code})};
const kinds=['image','video'];
const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const fields='id,kind,prompt,state,created,mime,size';
function automatic(routes,at){
  // A static catalog may outlive the underlying API. Do not silently
  // fall back to a public volunteer queue when an authenticated API expires.
  routes=routes.filter(x=>!/^aihorde\//i.test(x)&&
    !/^openai\/(?:dall-e-[23]|chatgpt-image-latest|gpt-image-1(?:[.-].*)?)$/i.test(x)&&
    !(at>=Date.UTC(2027,1,10)&&/^openai\/gpt-image-2(?:-2026-04-21)?$/i.test(x)));
  // The router advertises anonymous web video entries even when they have
  // no signed-in session. Prefer connected APIs. Never retry a second route.
  const preferred=routes.filter(x=>!/^(?:veoaifree-web|veo-free)\//i.test(x));
  const list=preferred.length?preferred:routes;
  // Preserve the gateway's current order after filtering unsafe/retired
  // endpoints. An operator can still pin a route through the live catalog.
  return list[0]||null;
}
export function generation(db,{routing,product,ai,gateway,gatewayKey,provider=mediaProvider(gateway,gatewayKey),
    capacity=()=>brokerCapacity(routing),transport=fetch,now=Date.now,active=new Set()}){
  db.exec(`CREATE TABLE IF NOT EXISTS creative_plans(plan TEXT PRIMARY KEY REFERENCES plans(code),
    voice INTEGER NOT NULL,image INTEGER NOT NULL,video INTEGER NOT NULL,version INTEGER NOT NULL);
    INSERT OR IGNORE INTO creative_plans SELECT code,1,1,1,1 FROM plans;
    CREATE TABLE IF NOT EXISTS creative_routes(kind TEXT PRIMARY KEY,route TEXT,version INTEGER NOT NULL);
    INSERT OR IGNORE INTO creative_routes VALUES ('image','auto',1),('video','auto',1);
    CREATE TABLE IF NOT EXISTS creations(id TEXT PRIMARY KEY,owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      request TEXT NOT NULL,kind TEXT NOT NULL,prompt TEXT NOT NULL,plan TEXT NOT NULL,route TEXT NOT NULL,
      state TEXT NOT NULL,created INTEGER NOT NULL,mime TEXT,size INTEGER,data BLOB,UNIQUE(owner,request));
    CREATE TABLE IF NOT EXISTS creation_errors(
      id TEXT PRIMARY KEY REFERENCES creations(id) ON DELETE CASCADE,reason TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS creative_history ON creations(owner,created DESC);
    UPDATE creations SET state='failed' WHERE state='running';`);
  const run=(q,...a)=>db.prepare(q).run(...a),one=(q,...a)=>db.prepare(q).get(...a),all=(q,...a)=>db.prepare(q).all(...a);
  // For older failures only the pre-dispatch reservation is knowable.
  // A reservation does not imply that a provider received a request or billed it.
  const failure=`CASE WHEN state='failed' THEN coalesce(
    (SELECT reason FROM creation_errors e WHERE e.id=creations.id),
    CASE WHEN EXISTS(SELECT 1 FROM token_calls t WHERE t.id=creations.id AND t.owner=creations.owner)
      THEN 'unconfirmed' ELSE 'no_reservation' END) END`;
  const tickets=new Map();
  const plan=code=>one('SELECT * FROM creative_plans WHERE plan=?',code);
  const route=kind=>one('SELECT * FROM creative_routes WHERE kind=?',kind);
  const sweep=()=>run('DELETE FROM creations WHERE created<?',now()-7*day);
  const voice=code=>Boolean(plan(code)?.voice);
  let cached;
  async function catalog(){
    if(!cached||cached.until<=now()){
      cached={until:now()+60000,data:Promise.all(kinds.map(k=>provider.catalog(k).catch(()=>null)))
        .then(([image,video])=>({image,video}))};
    }
    return cached.data;
  }
  function select(kind,models){
    const desired=route(kind).route;
    if(!models?.length)return null;
    if(desired==='auto'){
      const choice=automatic(models,now());
      // The two web aliases share credentials. On a sign-in failure, avoid
      // tying up more workspaces until the operator reconnects or selects
      // a specific route. A newly connected API takes precedence immediately.
      if(kind==='video'&&/^(veoaifree-web|veo-free)\//i.test(choice)){
        const last=one(`SELECT e.reason FROM creations c LEFT JOIN creation_errors e ON c.id=e.id
          WHERE c.kind='video' AND (c.route LIKE 'veoaifree-web/%' OR c.route LIKE 'veo-free/%')
            AND c.state!='running' AND c.created>? ORDER BY c.created DESC LIMIT 1`,now()-15*60000);
        if(last?.reason==='login')return null;
      }
      return choice;
    }
    return models.includes(desired)?desired:null;
  }
  async function status(){
    const [cap,models]=await Promise.all([capacity(),catalog()]);
    const engine=routing.live&&cap?.generate===1&&!cap.draining;
    const selected=Object.fromEntries(kinds.map(k=>[k,select(k,models[k])??null]));
    return {engine,models,selected,talk:cap?.talk===1&&!cap.draining};
  }
  async function admin(user){
    if(!product.admin(user))fail(403,'forbidden');
    return {...await status(),plans:all('SELECT * FROM creative_plans'),routes:all('SELECT * FROM creative_routes'),
      failures:all(`SELECT kind,${failure} AS reason,count(*) n FROM creations
        WHERE state='failed' AND created>=? GROUP BY kind,reason`,Math.floor(now()/day)*day),
      counts:all('SELECT kind,state,count(*) n FROM creations WHERE created>=? GROUP BY kind,state',Math.floor(now()/day)*day)};
  }
  async function save(user,d){
    if(!product.admin(user))fail(403,'forbidden');
    if(!Number.isSafeInteger(d.version))fail();
    if(kinds.includes(d.kind)){
      if(!['auto','off'].includes(d.route)&&!(await catalog())[d.kind]?.includes(d.route))fail();
      if(!run('UPDATE creative_routes SET route=?,version=version+1 WHERE kind=? AND version=?',d.route,d.kind,d.version).changes)fail(409,'stale');
    }else{
      if(typeof d.voice!=='boolean'||!kinds.every(k=>Number.isSafeInteger(d[k])&&d[k]>=0&&d[k]<=100)||typeof d.plan!=='string')fail();
      if(!run('UPDATE creative_plans SET voice=?,image=?,video=?,version=version+1 WHERE plan=? AND version=?',
          +d.voice,d.image,d.video,d.plan,d.version).changes)fail(409,'stale');
    }
    return {ok:true};
  }
  const usage=(owner,kind)=>one("SELECT count(*) n FROM creations WHERE owner=? AND kind=? AND created>=? AND state!='failed'",
    owner,kind,Math.floor(now()/day)*day).n;
  const restricted=code=>one("SELECT 1 FROM sqlite_schema WHERE name='free_plans'")&&one('SELECT 1 FROM free_plans WHERE plan=?',code);
  async function list(user){
    const {engine,selected}=await status();
    const owner=user.id,code=product.entitlement(owner).code,limits=restricted(code)?null:plan(code);
    return {available:Object.fromEntries(kinds.map(k=>[k,Boolean(engine&&selected[k]&&limits?.[k])])),
      remaining:Object.fromEntries(kinds.map(k=>[k,Math.max(0,(limits?.[k]||0)-usage(owner,k))])),
      items:all('SELECT '+fields+','+failure+" AS failure FROM creations WHERE owner=? AND created>=? AND state!='deleted' ORDER BY created DESC LIMIT 50",owner,now()-7*day)};
  }
  function eligible(owner,kind,admitted=false){
    const e=product.entitlement(owner);
    if(!routing.live||!routing.route(owner)?.isolated||!e.chat||!plan(e.code)?.[kind]||readPolicy(db).paused)fail(403,'service_disabled');
    // Media jobs do not carry signed per-unit free pricing. Stop before
    // acquiring a resource, and recheck on the relay after a plan change.
    if(restricted(e.code))fail(403,'service_disabled');
    ai.select(e.code,'chat',owner);
    if(!admitted&&!checkAllowance(e,'chat')&&e.chatUsed>=e.chat)fail(429,'daily_cap');
    return e.code;
  }
  async function start(user,d,valid){
    const owner=user.id,{kind,prompt,requestId}=d;
    if(!kinds.includes(kind)||typeof requestId!=='string'||!uuid.test(requestId)||Object.keys(d).length!==3||
       typeof prompt!=='string'||!prompt.trim()||prompt.length>1800||!prompt.isWellFormed()||prompt.includes('\0'))fail();
    const replay=()=>{
      const old=one('SELECT '+fields+' FROM creations WHERE owner=? AND request=?',owner,requestId);
      if(old&&(old.prompt!==prompt||old.kind!==kind))fail(409,'invalid');
      return old;
    };
    const previous=replay();
    if(previous)return previous;
    eligible(owner,kind);
    const {engine,models}=await status();
    const model=select(kind,models[kind]);
    if(!engine||!model)fail(503,'media_unavailable');
    if(!valid())fail(401,'login');
    const duplicate=replay();
    if(duplicate)return duplicate;
    const code=eligible(owner,kind);
    sweep();
    if(usage(owner,kind)>=plan(code)[kind])fail(429,'media_limit');
    // Reserve storage for in-flight outputs. Allow separate accounts to create
    // in parallel, with at most one video in the 384 MiB web service at a time.
    const busy=one("SELECT count(*) n,sum(owner=?) mine,sum(kind='video') videos FROM creations WHERE state='running'",owner);
    if(busy.n>=2||busy.mine||(kind==='video'&&busy.videos))fail(409,'media_busy');
    const totals=one('SELECT sum(size) total,sum(CASE WHEN owner=? THEN size ELSE 0 END) owned FROM creations',owner);
    if(totals.total+(busy.n+1)*16*MiB>512*MiB||totals.owned>48*MiB)fail(429,'media_storage');
    if(one("SELECT count(*) n FROM creations WHERE owner=? AND kind=? AND created>? AND state='failed'",owner,kind,now()-3600000).n>=3)fail(429,'too_many');
    const id=randomUUID(),ticket=randomBytes(32).toString('hex'),created=now();
    run("INSERT INTO creations VALUES (?,?,?,?,?,?,?,'running',?,NULL,NULL,NULL)",id,owner,requestId,kind,prompt,code,model,created);
    const job={id,owner,kind,code,model,prompt,valid,ticket,version:route(kind).version};
    tickets.set(ticket,job);
    const task=dispatch(job).catch(e=>{
      const reason=job.reason||(e.name==='TimeoutError'?'timeout':job.result?'delivery':job.invoked?'unconfirmed':'workspace');
      run("UPDATE creations SET state='failed' WHERE id=? AND state='running'",id);
      run('INSERT OR IGNORE INTO creation_errors VALUES(?,?)',id,reason);
    })
      .finally(()=>{tickets.delete(ticket);active.delete(task)});
    active.add(task);
    return {id,kind,prompt,state:'running',created};
  }
  function current(job){
    return job.valid()&&eligible(job.owner,job.kind,!!job.invoked)===job.code&&route(job.kind).version===job.version&&
      usage(job.owner,job.kind)<=plan(job.code)[job.kind];
  }
  async function dispatch(job){
    const {id,owner,kind,prompt,ticket}=job,dest=routing.route(owner);
    const res=await transport(new URL('/generate',dest.url),{
      method:'POST',redirect:'error',signal:AbortSignal.timeout(345000),
      headers:{Authorization:'Bearer '+dest.key,'Content-Type':'application/json'},
      body:JSON.stringify({workspaceId:owner,kind,prompt,ticket})});
    if(!res.ok){await res.body?.cancel();fail(502)}
    const {digest}=await res.json();
    if(!job.result||hash(job.result.bytes)!==digest||!current(job))fail(502);
    const {mime,bytes}=job.result;
    run("UPDATE creations SET state='ready',mime=?,size=?,data=? WHERE id=? AND state='running'",mime,bytes.length,bytes,id);
  }
  async function relay(req,res){
    const key=/^Bearer ([0-9a-f]{64})$/.exec(req.headers.authorization||'')?.[1];
    const job=tickets.get(key);
    if(!job||req.socket.remoteAddress!=='127.0.0.1'||req.headers.host!=='127.0.0.1:24417'||req.headers.origin||
       req.headers['x-forwarded-for']||req.headers['x-lord-owner']!==hash('lord-runtime-v1:'+job.owner))fail(404,'not_found');
    tickets.delete(key);
    const {id,kind,model,owner,prompt,code}=job;
    job.reason='access';
    if(!current(job))fail(403,'forbidden');
    const policy={channel:kind,plan:code,route:model,provider:'Gateway',input:null,output:null};
    product.budget.hold(id,owner,policy,1,Math.ceil(Buffer.byteLength(prompt)/3));
    job.invoked=true;job.reason=null;
    let result;
    try{
      result=await provider.generate(kind,model,prompt,AbortSignal.timeout(210000));
    }catch(e){
      job.reason=mediaProblem(e);
      throw e;
    }finally{
      const usage=result?.usage;
      product.budget.settle(id,owner,usage,()=>ai.meter(id,owner,policy,usage));
    }
    job.reason='access';
    if(!current(job))fail(403,'forbidden');
    job.result=result;job.reason=null;
    res.writeHead(200,{'Content-Type':result.mime,'Content-Length':result.bytes.length,'Cache-Control':'no-store'});
    res.end(result.bytes);
  }
  function remove(user,id){
    if(typeof id!=='string'||!uuid.test(id)||!run("UPDATE creations SET state='deleted',prompt='',data=NULL,size=NULL,mime=NULL WHERE id=? AND owner=? AND state='ready'",id,user.id).changes)fail(404,'not_found');
    return {ok:true};
  }
  function serve(user,req,res,url){
    const id=url.searchParams.get('id');
    const row=one("SELECT mime,size FROM creations WHERE owner=? AND id=? AND created>=? AND state='ready'",user.id,id,now()-7*day);
    if(!row)fail(404,'not_found');
    const {mime,size}=row,range=byteRange(req.headers.range,size);
    if(!range)return res.writeHead(416,{'Content-Range':'bytes */'+size}).end();
    const [first,last]=range,count=last-first+1,partial=!!req.headers.range;
    const filename='Lord-AI-'+id.slice(0,8)+'.'+mime.split('/')[1];
    res.writeHead(partial?206:200,{'Content-Type':mime,'Content-Length':count,'Accept-Ranges':'bytes',
      'Cache-Control':'private, no-store','Cross-Origin-Resource-Policy':'same-origin',
      'Content-Disposition':(url.searchParams.has('download')?'attachment':'inline')+'; filename="'+filename+'"',
      ...(partial?{'Content-Range':'bytes '+first+'-'+last+'/'+size}:{})});
    if(req.method==='HEAD')return res.end();
    res.end(one('SELECT substr(data,?,?) bytes FROM creations WHERE owner=? AND id=?',first+1,count,user.id,id).bytes);
  }
  return {start,relay,serve,list,remove,voice,save,admin,sweep,status};
}
