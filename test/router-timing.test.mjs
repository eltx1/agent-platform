import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {Readable} from 'node:stream';
import {EventEmitter} from 'node:events';
import {stageTimings} from '../lib/stage-timings.mjs';
import {agentPolicy} from '../lib/agent-policy.mjs';
import {aiControl} from '../lib/ai-control.mjs';
import {liveOutput} from '../lib/openclaw-live.mjs';
import {studio} from '../lib/studio.mjs';
import {keyOf} from '../infra/tenant/pool.mjs';
import {modelBridge,routerStats} from '../infra/tenant/pilot/host-model.mjs';

const sample={queueMs:7,policyMs:9,headerMs:31,firstMs:52,completeMs:89,toolBytes:128,
  combo:true,version:'v3.1.4',nanoUSD:1234};
const day=Date.parse('2026-12-01');
function fixture(t){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec("PRAGMA foreign_keys=ON;CREATE TABLE agent_events(created INTEGER);CREATE TABLE ai_ledger(work TEXT PRIMARY KEY,owner,channel,created,cost)");
  const stages=stageTimings(db);
  const add=(work,channel='chat',created=day)=>db.prepare("INSERT INTO ai_ledger VALUES(?,'private-owner',?,?,13)").run(work,channel,created);
  return {db,add,...stages};
}

test('relay samples require an existing ledger row, survive replay unchanged and follow the UTC receipt month',t=>{
  const f=fixture(t);
  f.relay('missing',sample);
  f.add('other','unsupported');f.relay('other',sample);
  assert.deepEqual(f.router('2026-12'),[]);
  for(let n=1;n<=20;n++){
    const id='private-call-'+n;
    f.add(id);
    f.relay(id,{...sample,queueMs:n,policyMs:n+1,toolBytes:0,firstMs:n===1?undefined:31+n,
      combo:n%2===0,nanoUSD:n<=4?n:undefined,version:n===20?'untrusted-secret':sample.version,
      channel:'agent',owner:'untrusted-secret',work:'other',tag:'untrusted-secret'});
    f.relay(id,sample);
  }
  f.add('old','chat',day-1);f.relay('old',sample);
  f.add('next','chat',Date.parse('2027-01-01'));f.relay('next',sample);
  f.add('agent-call','agent');f.relay('agent-call',{...sample,nanoUSD:0});
  f.add('pixels','vision');f.relay('pixels',{...sample,combo:false});
  const report=f.router('2026-12');
  assert.equal(report.length,3);
  const chat=report.find(x=>x.channel==='chat');
  assert.equal(chat.count,20);
  assert.equal(chat.combo,10);
  assert.deepEqual(chat.versions,[{version:'v3.1.4',count:19}]);
  assert.equal(chat.nanoUSD,10);
  assert.equal(chat.estimatedCalls,4);
  assert.deepEqual(chat.metrics.queueMs,{count:20,median:10,p95:19});
  assert.deepEqual(chat.metrics.policyMs,{count:20,median:11,p95:20});
  assert.deepEqual(chat.metrics.firstMs,{count:19,median:42,p95:51});
  assert.deepEqual(chat.metrics.toolBytes,{count:20,median:0,p95:0});
  assert.equal(report.find(x=>x.channel==='agent').nanoUSD,null);
  assert.equal(report.find(x=>x.channel==='vision').combo,0);
  assert.doesNotMatch(JSON.stringify(report),/private|untrusted|pixels|agent-call/);
  assert.equal(f.router('2026-11')[0].count,1);
  assert.equal(f.router('2027-01')[0].count,1);
  assert.equal(f.db.prepare('SELECT count(*) n FROM ai_ledger WHERE cost!=13').get().n,0);
  f.db.exec("DELETE FROM ai_ledger WHERE work='pixels'");
  assert.equal(f.db.prepare("SELECT count(*) n FROM relay_timings WHERE work='pixels'").get().n,0);
});

test('malformed or unavailable readings cannot affect receipts or introduce raw header values',t=>{
  const f=fixture(t);
  f.add('one');
  for(const patch of [{queueMs:-1},{policyMs:'15'},{headerMs:90},{completeMs:Infinity},{completeMs:180001},
    {firstMs:30},{firstMs:90},{toolBytes:524289},{combo:'true'},{queueMs:1.1}]){
    f.relay('one',{...sample,...patch});
  }
  assert.deepEqual(f.router('2026-12'),[]);
  f.relay('one',{...sample,version:'1.0.2-secret',nanoUSD:1e16,firstMs:null,trace:'secret'});
  const [r]=f.router('2026-12');
  assert.deepEqual(r.metrics.firstMs,{count:0,median:null,p95:null});
  assert.deepEqual(r.versions,[]);
  assert.equal(r.nanoUSD,null);
  assert.doesNotMatch(JSON.stringify(f.db.prepare('SELECT * FROM relay_timings').get()),/secret/);
  f.db.exec('DROP TABLE relay_timings');
  assert.doesNotThrow(()=>f.relay('one',sample));
  assert.deepEqual(f.router('2026-12'),[]);
  assert.equal(f.db.prepare('SELECT cost FROM ai_ledger').get().cost,13);
  assert.deepEqual(routerStats(new Headers({'x-omniroute-version':'secret','x-omniroute-response-cost':'-0.1',
    'x-omniroute-decision':'strategy=single; provider=secret'})),{combo:false});
  assert.deepEqual(routerStats(new Headers({'x-omniroute-response-cost':'0.000000001',
    'x-omniroute-decision':'provider=secret; strategy=round-robin; code=private'})),{combo:true,nanoUSD:1});
});

test('boot report considers the newest 64 attempts and summarizes only successful ready times',t=>{
  const f=fixture(t);
  assert.equal(f.bootReport(),null);
  const mixed=f.bootReport([{ready:true,total_ms:30000},{ready:true,total_ms:50000,retire_ms:20000,
    scope_change_ms:20000,admission_ms:500,launch_ms:29500},{ready:false,total_ms:32000,retire_ms:1500}]);
  assert.deepEqual(mixed.metrics.scope_change_ms,{count:1,median:20000,p95:20000});
  assert.equal(mixed.metrics.admission_ms.median,500);
  assert.equal(mixed.metrics.launch_ms.median,29500);
  assert.equal(mixed.metrics.retire_ms.count,1);
  assert.equal(f.bootReport([null,{ready:1,total_ms:15},{ready:true,total_ms:-1}]),null);
  const attempts=[{ready:false,total_ms:14000},...Array.from({length:62},(_,i)=>({
    ready:true,total_ms:100+i,gateway_ms:i,preflight_ms:12,volumes_ms:500,
    network_ms:{toString:'bad'},owner:'secret',token:'secret'
  })),{ready:false,total_ms:82000},{ready:false,total_ms:81000}];
  const result=f.bootReport(attempts);
  assert.equal(result.count,64);assert.equal(result.ready,62);assert.equal(result.failed,2);
  assert.deepEqual(result.metrics.gateway_ms,{count:62,median:30,p95:58});
  assert.deepEqual(result.metrics.total_ms,{count:62,median:130,p95:158});
  assert.equal(result.metrics.volumes_ms.count,0);
  assert.equal(result.metrics.network_ms.count,0);
  assert.doesNotMatch(JSON.stringify(result),/secret/);
  assert.equal(f.bootReport([{ready:false,total_ms:360}]).metrics.total_ms.median,null);
});

// Run the relay request listener, signing transport and policy entirely in memory.
test('only signed chat and agent results contribute samples and a broken metrics sink never blocks an answer',async t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec("CREATE TABLE users(id TEXT PRIMARY KEY); INSERT INTO users VALUES('a'); CREATE TABLE work(id TEXT PRIMARY KEY,title); INSERT INTO work VALUES('j','hello'); CREATE TABLE agent_jobs(id TEXT PRIMARY KEY,owner,state); INSERT INTO agent_jobs VALUES('j','a','running'); CREATE TABLE agent_events(created INTEGER); CREATE TABLE plans(code TEXT PRIMARY KEY); INSERT INTO plans VALUES('Starter')");
  studio(db,{});
  const ai=aiControl(db,{admin:()=>false,model:'internal-route'}),output=liveOutput(db);
  ai.admit('a','j',{code:'Starter'});
  const key='test-key',owner=keyOf('a'),stages=stageTimings(db);
  let broken=false,verified=0;
  const api=agentPolicy(db,{key,live:true,ai,output,product:{entitlement:()=>({code:'Starter'})},
    relayStats:(work,timing)=>{if(broken)throw Error('metrics unavailable');stages.relay(work,timing)}});
  t.mock.method(globalThis,'fetch',async(url,{body,headers})=>{
    assert.equal(url,'http://127.0.0.1:24417/_local/agent-policy');
    const serve=payload=>api.serve(Object.assign(Readable.from([Buffer.from(payload)]),{
      socket:{remoteAddress:'127.0.0.1'},headers:{host:'127.0.0.1:24417',...headers}
    }));
    const data=JSON.parse(body);
    if(data.action.endsWith('result')){
      const altered=JSON.stringify({...data,timing:{...sample,nanoUSD:999}});
      await assert.rejects(serve(altered),/forbidden/);
      verified++;
    }
    const result=await serve(body);
    await assert.rejects(serve(body),/forbidden/);
    return Response.json(result);
  });
  let clock=0;
  const headers={'x-omniroute-version':'3.1.0','x-omniroute-combo-trace':'hidden-identifier','x-omniroute-response-cost':'0.000000123'};
  const usage={prompt_tokens:8,completion_tokens:2};
  const transport=async(_,o)=>{
    const req=JSON.parse(o.body);
    if(!req.stream)return Response.json({choices:[{message:{content:'reply'}}],usage},{headers});
    const frames=[{choices:[{delta:{role:'assistant'}}]},{choices:[{delta:{content:'reply'},finish_reason:'stop'}]},{usage}];
    return new Response(frames.map(x=>'data: '+JSON.stringify(x)+'\n\n').join('')+'data: [DONE]\n\n',
      {headers:{...headers,'content-type':'text/event-stream'}});
  };
  const server=modelBridge({CHAT_GATEWAY_URL:'http://127.0.0.1:24128/v1/chat/completions',CHAT_GATEWAY_KEY:key,CHAT_MODEL:'test'},transport,{now:()=>++clock});
  const tools=[{type:'function',function:{name:'browser',description:'مرحبا'}}];
  async function turn(scope){
    const body={model:'lord-pilot',messages:[{role:'user',content:'hi'}],stream:!!scope,tools};
    const req=Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]),{
      method:'POST',url:'/v1/chat/completions',headers:{'content-type':'application/json','x-lord-owner':owner,'x-lord-chat':scope}
    });
    const res=Object.assign(new EventEmitter(),{text:'',writeHead(status){this.status=status;return this},
      write(chunk){this.text+=chunk;return true},end(chunk=''){this.write(chunk)}});
    await server.listeners('request')[0](req,res);
    assert.equal(res.status,200);assert.match(res.text,/reply/);
    assert.doesNotMatch(res.text,/hidden-identifier|3\.1\.0|internal-route|nanoUSD|timing/);
  }
  const policy=ai.select('Starter','chat','a');
  const chat=output.reserve({owner:'a',thread:'x',policy,limit:100,valid:()=>true,
    record:(usage,timing)=>{ai.meter('chat-id','a',policy,usage);stages.relay('chat-id',timing)}});
  await turn(chat.scope);chat.release();
  await turn();
  broken=true;
  await turn();
  assert.equal(verified,3);
  assert.equal(db.prepare('SELECT count(*) n FROM ai_ledger WHERE cost IS NULL').get().n,3);
  assert.equal(db.prepare("SELECT count(*) n FROM agent_activity WHERE kind='agent-response'").get().n,2);
  const rows=db.prepare('SELECT l.channel,t.* FROM relay_timings t JOIN ai_ledger l USING(work)').all();
  assert.equal(rows.length,2);
  for(const row of rows){
    assert.equal(row.combo,1);assert.equal(row.version,'3.1.0');assert.equal(row.nanoUSD,123);
    assert.ok(row.headerMs<=row.firstMs&&row.firstMs<=row.completeMs);
    assert.equal(row.toolBytes,row.channel==='chat'?0:Buffer.byteLength(JSON.stringify(tools)));
  }
});

test('admin shows independent bilingual relay and boot panels, including absent samples',async t=>{
  const {aiAdmin}=await import('../public/ai-admin.js');
  const f=fixture(t);
  f.add('hidden-id','vision');f.relay('hidden-id',sample);
  const previous={document:globalThis.document,Option:globalThis.Option};
  t.after(()=>{for(const [key,value] of Object.entries(previous)){
    if(value===undefined)delete globalThis[key];else globalThis[key]=value;
  }});
  class Element extends EventTarget{
    children=[];
    append(...items){this.children.push(...items)}
    add(item){this.append(item)}
    insertBefore(item,ref){this.children.splice(this.children.indexOf(ref),0,item)}
    classList={add:()=>{}};
    get options(){return this.children}
    setAttribute(name,value){this[name]=value}
    replaceChildren(...items){this.children=items}
    text(){return [this.textContent,...this.children.map(x=>typeof x==='string'?x:x.text())].join(' ')}
  }
  globalThis.document={createElement:()=>new Element()};
  globalThis.Option=Element;
  const root=new Element();
  const report={month:'2026-12',usage:[],models:[],providers:[{name:'Demo'}],accounts:[],plans:[],receipts:[],rules:[],
    totals:{income:0,expense:0,costs:0,margin:0,unpriced:0,tasks:0},router:f.router('2026-12'),
    boots:f.bootReport([{ready:true,total_ms:987},{ready:false,total_ms:65000}])};
  const render=async tr=>{
    await aiAdmin({root,request:async()=>report,tr,active:()=>true});
    return root.text();
  };
  const en=await render((_,en)=>en);
  for(const part of ['Vision · n=1','52 ms','128 B','Combo signal 1/1','v3.1.4 × 1','$0.000001234','Ready 1 · Failed 1','987 ms'])
    assert.ok(en.includes(part),part);
  assert.doesNotMatch(en,/hidden-id|65,000/);
  const ar=await render(ar=>ar);
  for(const part of ['قراءة الصور','تقدير OmniRoute','جاهز 1 · تعذّر التشغيل 1','987 مللي ثانية'])assert.ok(ar.includes(part),part);
  report.router=[];report.boots=null;
  const empty=await render((_,en)=>en);
  assert.match(empty,/No router samples this month/);
  assert.match(empty,/No startup measurements available/);
});
