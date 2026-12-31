import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash,createHmac,randomUUID} from 'node:crypto';
import {gatewaySpend,gatewayModelLabels,exchange,routeOrder} from '../lib/model-evals.mjs';
import {evaluationLink} from '../lib/evaluation-link.mjs';
import {readGatewaySpend,noteGatewaySpend} from '../lib/gateway-spend.mjs';

function setup(t){
  const prev=process.env.CHAT_GATEWAY_KEY,secret='local-fixture';
  process.env.CHAT_GATEWAY_KEY=secret;
  const db=new DatabaseSync(':memory:'),web=new DatabaseSync(':memory:');
  t.after(()=>{
    db.close();web.close();
    if(prev===undefined)delete process.env.CHAT_GATEWAY_KEY;
    else process.env.CHAT_GATEWAY_KEY=prev;
  });
  const now=Date.UTC(2027,0,1,0,1),a=new Date(now-61000).toISOString(),b=new Date(now-1).toISOString();
  db.exec(`CREATE TABLE api_keys(id,key_hash);
    CREATE TABLE usage_history(api_key_id,timestamp,success,provider_cost_usd,calculated_cost_usd);
    CREATE TABLE request_cost_ledger(api_key_id,timestamp,success,amount_usd);
    CREATE TABLE call_logs(api_key_id,timestamp,status,cache_source,usage_provenance,request_type,correlation_id);
    INSERT INTO usage_history VALUES('scope','${a}',1,0,12),('scope','${a}',1,null,0.0000000001),
      ('scope','${a}',1,0.1234567891,1),('scope','${a}',1,null,null),('scope','${a}',0,0.99,null),
      ('other','${a}',1,999,null),('scope','${b}',1,null,0);
    INSERT INTO request_cost_ledger VALUES('scope','${a}',1,0.1234567891),('scope','${a}',1,0);
    INSERT INTO call_logs VALUES('scope','${a}',200,'upstream','reported','chat','private-correlation'),
      ('scope','${a}',200,'upstream','reported','upstream_http_attempt','private-correlation');`);
  db.prepare('INSERT INTO api_keys VALUES(?,?)').run('scope',createHash('sha256').update(secret).digest('hex'));
  const link=evaluationLink(web,secret);
  return {db,web,now,link,secret};
}

test('key-scoped router sources stay separate across UTC rollover and preserve native explicit zeros',t=>{
  const {db,web,now}=setup(t);
  const data=gatewaySpend(db,now),[dec,jan]=data.months;
  assert.equal(dec.month,'2026-12');
  assert.equal(jan.month,'2027-01');
  assert.deepEqual(dec.history,{count:5,failed:1,priced:3,zeros:1,provider:2,estimate:1,unpriced:1,usd:'0.1234567892',providerUSD:'0.1234567891'});
  assert.equal(dec.ledger.unpriced,1);
  assert.equal(dec.ledger.usd,'0.1234567891');
  assert.equal(jan.history.usd,'0.0000000000');
  assert.equal(jan.ledger.usd,null);
  assert.deepEqual(dec.logs,{count:1,reported:1,upstream:1,linked:1,chat:1});
  assert.doesNotMatch(JSON.stringify(data),/scope|other|private|correlation|999/);
  noteGatewaySpend(web,data,now);
  assert.deepEqual(readGatewaySpend(web,now),data);
  assert.equal(readGatewaySpend(web,now+86400001),null);
  db.exec('DROP TABLE usage_history');
  const partial=gatewaySpend(db,now);
  assert.equal(partial.months[0].history,null);
  assert.deepEqual(partial.months[0].ledger,dec.ledger);
  db.exec('INSERT INTO api_keys SELECT * FROM api_keys');
  assert.equal(gatewaySpend(db,now),undefined);
});

test('only authenticated fresh summaries are retained, without untrusted fields or identifiers',t=>{
  const {db,web,link,secret}=setup(t),now=Date.now();
  const data=gatewaySpend(db,now);
  const request={nonce:randomUUID(),at:now,report:{chat:2,agent:2,remaining:1,connected:1,removedChat:0,removedAgent:0,removedAccounts:0,
    gatewaySpend:{...data,extra:'private'}}};
  assert.equal(link.accept({request,mac:'0'.repeat(64)}),undefined);
  assert.equal(readGatewaySpend(web,now),null);
  const mac=createHmac('sha256',secret).update('lord-eval-v1/request/'+JSON.stringify(request)).digest('hex');
  assert.ok(link.accept({request,mac}));
  assert.deepEqual(readGatewaySpend(web,now),data);
  const bad=structuredClone(data);
  bad.at++;bad.months[1].history.count++;
  noteGatewaySpend(web,bad,now+1);
  assert.deepEqual(readGatewaySpend(web,now+1),data);
});

test('incomplete or excessive router data is unavailable rather than an assumed zero',t=>{
  const {db,now}=setup(t);
  db.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<20001)
    INSERT INTO usage_history SELECT 'scope','2027-01-01T00:00:00.010Z',1,1,null FROM n;
    CREATE INDEX time_uh ON usage_history(timestamp);`);
  assert.equal(gatewaySpend(db,now).months[1].history,null);
  assert.equal(gatewaySpend(db,now).months[0].history.count,5);
});

function grouped(t){
  const data=setup(t),{db,now}=data;
  const model=routeOrder.existing.split('/')[1];
  const targets=[{model:'future/new',fingerprint:'f'.repeat(64),routes:[],windows:[]}];
  const labels=gatewayModelLabels(targets);
  db.exec(`ALTER TABLE request_cost_ledger ADD COLUMN provider TEXT;
    ALTER TABLE request_cost_ledger ADD COLUMN model TEXT;
    ALTER TABLE usage_history ADD COLUMN provider TEXT;
    ALTER TABLE usage_history ADD COLUMN model TEXT;
    UPDATE request_cost_ledger SET provider='openai',model='${model}';
    UPDATE usage_history SET provider='future',model='new';
    INSERT INTO request_cost_ledger VALUES
      ('scope','2026-12-31T23:00:00.000Z',1,.0000000001,'future','new'),
      ('scope','2026-12-31T23:00:00.000Z',1,.125,'future','private-model'),
      ('scope','2026-12-31T23:00:00.000Z',1,.3,'private-account','${model}'),
      ('scope','2026-12-31T23:00:00.000Z',0,.7,'openai','${model}'),
      ('other','2026-12-31T23:00:00.000Z',1,999,'openai','${model}'),
      ('scope','2027-01-01T00:00:00.001Z',1,.75,'cloudflare-ai','${routeOrder.candidate.slice(3)}')`);
  return {...data,targets,labels,snapshot:()=>gatewaySpend(db,now,labels)};
}

test('signed model rows use public catalogue references, suppress private labels, and reconcile estimate and usage independently',async t=>{
  const {web,secret,now,targets,snapshot,link}=grouped(t);
  t.mock.method(Date,'now',()=>now);
  const gatewaySpend=snapshot();
  assert.doesNotMatch(JSON.stringify(gatewaySpend),/openai|future|scope|other|private|999|luna|cloudflare/);
  await exchange(secret,{chat:1,agent:1,remaining:0,connected:1,removedChat:0,removedAgent:0,removedAccounts:0,targets,
    gatewaySpend},async(_,opts)=>Response.json(link.accept(JSON.parse(opts.body))));
  const summary=readGatewaySpend(web,now);
  assert.doesNotMatch(JSON.stringify(summary),/private|scope|fingerprint|999/);
  const [dec,jan]=summary.months;
  assert.equal(dec.ledger.usd,'0.5484567892');
  assert.equal(dec.ledger.failed,1);
  assert.deepEqual(dec.ledger.byModel.map(x=>[x.vendor,x.model,x.success,x.priced,x.usd]),[
    ['future',null,1,1,'0.1250000000'],['openai',routeOrder.existing.split('/')[1],2,1,'0.1234567891'],
    ['future','new',1,1,'0.0000000001'],[null,null,1,1,'0.3000000000']]);
  assert.deepEqual(dec.history.byModel,[{vendor:'future',model:'new',success:4,priced:3,provider:2,
    usd:'0.1234567892',providerUSD:'0.1234567891'}]);
  assert.equal(jan.ledger.byModel[0].model,routeOrder.candidate.slice(3));
  assert.equal(jan.ledger.byModel[0].usd,'0.7500000000');
});

test('one malformed detail cannot spoil the independent totals or inject arbitrary labels',t=>{
  const {web,labels,snapshot,now}=grouped(t);
  let stamp=now;
  for(const change of [
    x=>x[0][0]='private-id',x=>x[0][0]=91234,x=>x[0][0]=x[1][0],
    x=>x[0][1]++,x=>x[0][5]='0.1250000001',x=>x[0].push('private-id'),x=>x.length=0,x=>x.push(...x,...x,...x,...x)
  ]){
    const raw=snapshot();raw.at=++stamp;
    change(raw.months[0].ledger.byModel);
    noteGatewaySpend(web,raw,stamp,labels);
    const result=readGatewaySpend(web,stamp);
    assert.equal(result.at,stamp);
    assert.equal(result.months[0].ledger.byModel,undefined);
    assert.equal(result.months[0].ledger.usd,'0.5484567892');
    assert.ok(result.months[0].history.byModel?.length);
    assert.doesNotMatch(JSON.stringify(result),/private/);
  }
});

test('large catalogues fold into Other with exact units and signed transport preserves the original totals near the size limit',async t=>{
  const {db,web,labels,secret,now,link,snapshot}=grouped(t);
  for(let i=0;i<48;i++){
    labels.push('future/variant-'+i);
    db.prepare("INSERT INTO request_cost_ledger VALUES('scope','2026-12-30T12:00:00.999Z',1,0.0000000001,'future',?)").run('variant-'+i);
  }
  const gatewaySpend=snapshot();
  assert.equal(gatewaySpend.months[0].ledger.byModel.length,17);
  noteGatewaySpend(web,gatewaySpend,now,labels);
  const {ledger}=readGatewaySpend(web,now).months[0];
  assert.equal(ledger.byModel.length,17);
  assert.equal(ledger.usd,'0.5484567940');
  assert.equal(ledger.byModel.reduce((n,x)=>n+BigInt(x.usd.replace('.','')),0n),5484567940n);
  t.mock.method(Date,'now',()=>now);
  const report={chat:1,agent:1,remaining:0,connected:1,removedChat:0,removedAgent:0,removedAccounts:0,gatewaySpend,extra:''};
  report.extra='a'.repeat(196500-Buffer.byteLength(JSON.stringify(report)));
  await exchange(secret,report,async(_,opts)=>{
    assert.ok(Buffer.byteLength(opts.body)<=196608);
    const body=JSON.parse(opts.body),summary=body.request.report.gatewaySpend.months[0];
    assert.equal(summary.ledger.byModel,undefined);
    assert.equal(summary.ledger.usd,ledger.usd);
    return Response.json(link.accept(body));
  });
  assert.equal(gatewaySpend.months[0].ledger.byModel.length,17);
});
