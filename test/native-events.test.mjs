import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {Readable} from 'node:stream';
import {createHmac,randomUUID} from 'node:crypto';
import {keyOf} from '../infra/tenant/pool.mjs';
import {agentPolicy} from '../lib/agent-policy.mjs';

function fixture(t){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`
    CREATE TABLE work(id TEXT PRIMARY KEY,title TEXT);
    CREATE TABLE agent_jobs(id TEXT PRIMARY KEY,owner TEXT,state TEXT);
    CREATE TABLE ai_tasks(job TEXT,owner TEXT);
    INSERT INTO work VALUES('a','test'),('b','Read page https://example.com/private-address'||char(10)||'private question');
    INSERT INTO agent_jobs VALUES ('a','alice','running'),('b','bob','running');
    INSERT INTO ai_tasks VALUES('a','alice'),('b','bob');
  `);
  let enabled=true;
  const options={
    live:true,key:'relay',readerKey:'reader',
    browserEnabled(owner){assert.ok(['alice','bob'].includes(owner));return enabled},
    product:{entitlement:()=>({code:'fixture'})},
    ai:{select:()=>({route:'not-for-display'}),meter:()=>{}}
  };
  const policy=agentPolicy(db,options);
  // The web process creates the reviews table after the policy service.
  db.exec('CREATE TABLE task_reviews(id TEXT PRIMARY KEY,owner TEXT,job TEXT,kind TEXT,detail TEXT,state TEXT,expires INTEGER,created INTEGER,decided INTEGER)');
  function send(owner,body,reader=false){
    const raw=JSON.stringify({owner:keyOf(owner),nonce:randomUUID(),at:Date.now(),...body});
    const req=Readable.from([Buffer.from(raw)]);
    req.socket={remoteAddress:'127.0.0.1'};
    req.headers={host:'127.0.0.1:24417',
      'x-lord-signature':createHmac('sha256',reader?options.readerKey:options.key)
        .update((reader?'lord-reader/1\n':'lord-ai-relay/1\n')+raw).digest('hex')};
    if(reader)req.headers['x-lord-reader']='1';
    return policy.serve(req);
  }
  const kinds=(owner='alice',job='a')=>policy.activity(owner,job).map(x=>x.kind);
  return {policy,db,options,kinds,
    model:body=>send('alice',body),analyze:body=>send('bob',body),reader:body=>send('bob',{job:'b',...body},true),
    decide:(ticket,state='approved')=>db.prepare("UPDATE task_reviews SET state=?,decided=? WHERE id=?").run(state,Date.now(),ticket),
    toggle:on=>{enabled=on}};
}

test('only owner can read durable sanitized milestones and polling never duplicates reviews',async t=>{
  const {policy,db,options,kinds,model,decide}=fixture(t);
  const at=Date.now(),nonce=randomUUID();
  db.prepare("INSERT INTO task_reviews VALUES('t','alice','a','task','private task','approved',?,?,?)").run(at+1200,at,at);
  const {call}=await model({action:'select',nonce,at});
  await assert.rejects(model({action:'select',nonce,at}),/forbidden/);
  const {ticket}=await model({action:'result',call,detail:'private browser contents',browser:true});
  for(let i=0;i<3;i++)assert.deepEqual(await model({action:'decision',call,ticket}),{waiting:true});
  assert.deepEqual(kinds(),['task-review','approved','agent-request','browser-review']);
  assert.deepEqual(policy.activity('bob','a'),[]);
  assert.deepEqual(policy.activity('alice','b'),[]);
  decide(ticket);
  assert.deepEqual(await model({action:'decision',call,ticket}),{allow:true});
  await assert.rejects(model({action:'decision',call,ticket}),/forbidden/);
  const result=await model({action:'select'});
  await model({action:'result',call:result.call,browser:true,detail:''});
  await assert.rejects(model({action:'result',call:result.call}),/forbidden/);
  db.exec("UPDATE agent_jobs SET state='complete' WHERE id='a'");
  const history=agentPolicy(db,options).activity('alice','a');
  assert.deepEqual(history.map(x=>x.kind),['task-review','approved','agent-request','browser-review','approved','browser-released','agent-request','browser-read']);
  for(const event of history){
    assert.deepEqual(Object.keys(event),['kind','created']);
    assert.ok(Number.isSafeInteger(event.created));
  }
  assert.doesNotMatch(JSON.stringify(history),/alice|private|not-for-display|[a-f0-9-]{36}/);
});

test('a signed page read reports approval, opening, receipt, analysis and response without disclosing the page',async t=>{
  const {reader,policy,kinds,decide,analyze}=fixture(t);
  const {ticket}=await reader({action:'begin'});
  const permit=()=>reader({action:'permit',ticket});
  await permit();await permit();
  const snapshot={action:'snapshot',text:'private page with secrets',ticket};
  await assert.rejects(reader(snapshot),/forbidden/);
  assert.deepEqual(kinds('bob','b'),['page-review']);
  decide(ticket);
  await permit();await reader(snapshot);
  await assert.rejects(permit(),/forbidden/);
  await assert.rejects(reader(snapshot),/forbidden/);
  const {call}=await analyze({action:'select'});
  await analyze({action:'result',call});
  assert.deepEqual(kinds('bob','b'),['page-review','approved','page-released','page-read','page-analysis','agent-response']);
  assert.doesNotMatch(JSON.stringify(policy.activity('bob','b')),/example|private|secrets/);
  assert.deepEqual(kinds(),[]);
});

test('a denial or timeout is visible after a relay disconnect and never represents tool execution',async t=>{
  const {reader,decide,db,kinds,model}=fixture(t);
  const {ticket}=await reader({action:'begin'});
  decide(ticket,'declined');
  assert.deepEqual(await reader({action:'permit',ticket}),{stopped:true});
  assert.deepEqual(kinds('bob','b'),['page-review','declined']);
  const {call}=await model({action:'select'});
  const proposed=await model({action:'result',call,detail:'private'});
  db.prepare("UPDATE task_reviews SET expires=created WHERE id=?").run(proposed.ticket);
  assert.deepEqual(kinds(),['agent-request','browser-review','expired']);
  assert.deepEqual(await model({action:'decision',call,ticket:proposed.ticket}),{allow:false,stopped:true});
  assert.deepEqual(kinds(),['agent-request','browser-review','expired']);
});

test('browser controls cover ordinary requests, page approval, pending actions and mid-flight revocation',async t=>{
  const {policy,model,reader,kinds,decide,toggle}=fixture(t);
  toggle(false);
  await assert.rejects(reader({action:'begin'}),/forbidden/);
  const disabled=await model({action:'select'});
  assert.equal(disabled.browserEnabled,false);
  const ordinary=await model({action:'select'});
  assert.deepEqual(await model({action:'result',call:ordinary.call}),{allow:true});
  toggle(true);
  assert.deepEqual(await model({action:'result',call:disabled.call,browser:true}),{allow:false,stopped:true});
  const {call}=await model({action:'select'});
  const talk=await model({action:'select'});
  const {ticket}=await model({action:'result',call,detail:'private'});
  const read=await reader({action:'begin'});
  decide(read.ticket);
  toggle(false);
  assert.deepEqual(await reader({action:'permit',ticket:read.ticket}),{stopped:true});
  assert.deepEqual(await model({action:'decision',call,ticket}),{allow:false,stopped:true});
  assert.equal(policy.pending('alice','a'),null);
  assert.deepEqual(await model({action:'result',call:talk.call,detail:'private'}),{allow:false,stopped:true});
  assert.ok(!kinds().includes('browser-released'));
  assert.deepEqual(kinds('bob','b'),['page-review','approved','browser-blocked']);
});

test('open task refreshes the timeline in either language on progress alone and clears on owner change',async t=>{
  const {agentRuns}=await import('../public/agent-runs.js');
  class Element extends EventTarget{
    constructor(tag){super();this.tag=tag;this.children=[];this.classList={add(){}};this.dataset={}}
    setAttribute(key,value){this[key]=value}
    append(...children){this.children.push(...children)}
    prepend(...children){this.children.unshift(...children)}
    replaceChildren(...children){this.children=children}
    showModal(){this.open=true}
    close(){this.open=false;this.dispatchEvent(new Event('close'))}
    focus(){}
    *tree(){yield this;for(const node of this.children)if(node instanceof Element)yield* node.tree()}
    querySelector(selector){return [...this.tree()].find(e=>'.'+e.className===selector)}
  }
  const body=new Element('body');
  const doc=Object.assign(new EventTarget(),{body,createElement:tag=>new Element(tag),createElementNS:(_,tag)=>new Element(tag),getElementById:()=>null});
  globalThis.document=doc;globalThis.window=new EventTarget();
  t.after(()=>{delete globalThis.document;delete globalThis.window});
  let owner='alice',lang='en';
  const job={id:'a',title:'Task',created:1,state:'running',events:[{state:'running',created:2}],activity:[{kind:'agent-request',created:3}]};
  const view=agentRuns({lang:()=>lang,owner:()=>owner,request:async()=>structuredClone(job)});
  await view.open(job.id);
  const dialog=body.children[0];
  t.after(()=>dialog.close());
  const latest=body.querySelector('.run-live-step');
  assert.equal(latest.textContent,'Agent started processing a request');
  const log=body.querySelector('.run-log');
  assert.equal(log.open,false);
  log.open=true;
  job.activity.push({kind:'page-read',created:4},{kind:'unknown-content',created:5});
  await [...dialog.tree()].find(e=>e.title==='Refresh').onclick();
  assert.equal(latest.textContent,'Page text received');
  assert.equal(body.querySelector('.run-log').open,true);
  assert.equal(body.querySelector('.run-timeline').children.length,3);
  lang='ar';view.sync();
  assert.equal(body.querySelector('.run-live-step').textContent,'وصل نص الصفحة');
  owner='bob';view.sync();
  assert.equal(dialog.open,false);
  assert.equal(body.querySelector('.run-live-step'),undefined);
});

import {scopedOpen,publicReadUrl,directRead} from '../lib/read-scope.mjs';
import {sensitive} from '../lib/studio.mjs';
test('a public read never creates a review or owner decision and the signed permit is single-use',async t=>{
  const {db,reader,kinds,policy,analyze}=fixture(t);
  db.exec("UPDATE work SET title='Read page https://example.org/help'||char(10)||'Heading?' WHERE id='b'");
  const {ticket}=await reader({action:'begin'});
  assert.equal(policy.pending('bob','b'),null);
  assert.deepEqual(await reader({action:'permit',ticket}),{url:'https://example.org/help'});
  await assert.rejects(reader({action:'permit',ticket}),/forbidden/);
  await reader({action:'snapshot',ticket,text:'Main heading: Hello'});
  const result=await analyze({action:'select'});
  assert.equal(result.page.snapshot,'Main heading: Hello');
  await assert.rejects(reader({action:'begin'}),/forbidden/);
  assert.deepEqual(kinds('bob','b'),['page-released','page-read','page-analysis']);
});

test('native OpenClaw open is prompt-free for a requested public URL, keeping finishOpen bound',async t=>{
  const {db,model,policy}=fixture(t);
  db.exec("UPDATE work SET title='Open https://example.com and read the heading' WHERE id='a'");
  const url='https://example.com/';
  const {call}=await model({action:'select',bindBrowser:true});
  const detail=JSON.stringify([{action:'open',targetUrl:url}]);
  const {ticket,direct}=await model({action:'result',call,browser:true,detail});
  assert.equal(direct,true);
  assert.equal(policy.pending('alice','a'),null);
  assert.deepEqual(await model({action:'decision',call,ticket}),{allow:true});
  const turn=await model({action:'select',bindBrowser:true});
  const finish={action:'finishOpen',call:turn.call,url,ticket,tabOpened:true};
  assert.deepEqual(await model(finish),{allow:true});
  await assert.rejects(model(finish),/forbidden/);
  const opens=policy.activity('alice','a').filter(e=>e.kind==='browser-tab-open');
  assert.equal(opens.length,1);
  assert.deepEqual(Object.keys(opens[0]),['kind','created']);
  assert.deepEqual(policy.activity('bob','a'),[]);
  const next=await model({action:'select',bindBrowser:true});
  await model({action:'result',call:next.call,browser:true,detail:detail.replace('example.com','other.org')});
  assert.ok(policy.pending('alice','a'));
});
test('writing a post and ordering data are distinct from publishing or buying',()=>{
  for(const title of ['Return CSV rows in that order.','Write a Facebook post','Summarize the book'])assert.equal(sensitive(title),false);
  for(const title of ['Write a post and publish it','Place an order','Book a hotel','انشر التقرير','Send the report'])assert.equal(sensitive(title),true);
});

test('public read scope is specific to the supplied URL and single read action',()=>{
  const title='Compare https://example.com/ and https://docs.example.org/help';
  const ask=(url,extra={})=>JSON.stringify([{action:'open',targetUrl:url,...extra}]);
  assert.ok(scopedOpen(title,ask('https://example.com')));
  assert.ok(scopedOpen(title,ask('https://docs.example.org/help')));
  for(const url of ['https://docs.example.org/other','https://other.example.com/','https://example.com/?from=private',
    'https://example.com/#x','https://example.com/%2elogout','https://127.1','https://intranet.local',
    'https://example.com/logout','https://example.com/account','https://example.com/checkout','https://example.com/delete']){
    assert.equal(scopedOpen(title,ask(url)),false,url);
    if(!url.endsWith('other')&&!url.includes('other.example'))assert.equal(publicReadUrl(url),null,url);
  }
  for(const extra of [{action:'act'},{targetId:'another'},{request:{kind:'click'}},{url:'https://example.com'}])
    assert.equal(scopedOpen(title,ask('https://example.com',extra)),false);
  assert.equal(scopedOpen('Do not open https://example.com',ask('https://example.com')),false);
  assert.equal(scopedOpen(title,JSON.stringify([{action:'open',url:'https://example.com'},{action:'act'}])),false);
});

test('direct read accepts single Arabic and English questions, retaining multi-step work',()=>{
  assert.equal(directRead('افتح موقع example.com وقولي العنوان'),'اقرأ الصفحة https://example.com/\nوقولي العنوان');
  assert.equal(directRead('Open example.com and tell me the title'),'Read page https://example.com/\nand tell me the title');
  for(const text of ['Open example.com and click submit','Open example.com and compare https://another.org',
    'Open example.com/login','Open example.com?delete=1','Do not open example.com','افتح example.com واضغط وقولي النتيجة'])
    assert.equal(directRead(text),text);
});

test('public reader frames require a live signed permit and end before the page text is analyzed',async t=>{
  const {db,reader,policy,toggle}=fixture(t);
  db.exec("ALTER TABLE agent_jobs ADD COLUMN updated INTEGER DEFAULT 21; UPDATE work SET title='Read page https://example.org/help'||char(10)||'Heading?' WHERE id='b'");
  const read=()=>policy.preview('bob','b',21);
  const {ticket}=await reader({action:'begin'});
  assert.equal(read(),null);
  await reader({action:'permit',ticket});
  assert.ok(read());
  assert.equal(policy.preview('alice','b',21),null);
  assert.equal(policy.preview('bob','b',22),null);
  await reader({action:'snapshot',ticket,text:'Main heading: Example'});
  assert.equal(read(),null);
});

test('only the next signed native callback for the same tab can reveal a public preview',async t=>{
  const {db,model,policy,kinds}=fixture(t);
  db.exec("ALTER TABLE agent_jobs ADD COLUMN updated INTEGER DEFAULT 35; UPDATE work SET title='Open https://example.com and read the heading' WHERE id='a'");
  const read=()=>policy.preview('alice','a',35);
  const select=more=>model({action:'select',bindBrowser:true,...more});
  const url='https://example.com/',detail=JSON.stringify([{action:'open',targetUrl:url}]);
  const open=async()=>{
    const {call}=await select();
    const {ticket}=await model({action:'result',call,browser:true,detail});
    await model({action:'decision',call,ticket});
    await model({action:'finishOpen',call:(await select()).call,url,ticket,tabOpened:true});
    return ticket;
  };
  const first=await open();
  assert.equal(read(),null);
  await select({loadedTab:randomUUID()});
  await select({loadedTab:first});
  assert.equal(read(),null);
  const second=await open();
  const turn=await select({loadedTab:second});
  assert.ok(read());
  assert.equal(kinds().filter(k=>k==='browser-tab-loaded').length,1);
  assert.doesNotMatch(JSON.stringify(policy.activity('alice','a')),/example|https:|ticket/);
  await model({action:'result',call:turn.call,browser:true,detail:''});
  assert.equal(read(),null);
});

test('a revoked preview never reopens from a prior permit even when access returns',async t=>{
  const {db,reader,policy,toggle}=fixture(t);
  db.exec("ALTER TABLE agent_jobs ADD COLUMN updated INTEGER DEFAULT 21; UPDATE work SET title='Read page https://example.org/help'||char(10)||'Heading?' WHERE id='b'");
  const read=()=>policy.preview('bob','b',21);
  const {ticket}=await reader({action:'begin'});
  await reader({action:'permit',ticket});
  assert.ok(read());
  toggle(false);assert.equal(read(),null);
  toggle(true);assert.equal(read(),null);
});
