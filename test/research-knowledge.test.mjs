import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {sourceWatch} from '../lib/source-watch.mjs';
import {runtimeFor,runtimeAdmin,installRuntime} from '../lib/runtime-policy.mjs';
import {workTools} from '../lib/work-tools.mjs';
import {citationReview,reportText,possibleDisagreements,passageSelection,evidence} from '../public/research-evidence.js';

const a={id:'a'},b={id:'b'},hour=3600000;
const options={action:'create',period:hour,url:'https://one.org/public',topic:'price'};
function setup(t){
 const db=new DatabaseSync(':memory:'); t.after(()=>db.close());
 db.exec(`CREATE TABLE users(id PRIMARY KEY,handle);INSERT INTO users VALUES('a','first'),('b','other');
 CREATE TABLE plans(code PRIMARY KEY);INSERT INTO plans VALUES('custom');
 CREATE TABLE memberships(user,plan,until);INSERT INTO memberships VALUES('a','custom',null),('b','custom',null);
 CREATE TABLE audit(actor,action,target,created);CREATE TABLE project_tasks(id,role)`);
 installRuntime(db);
 let at=0,page;
 const engine={canUse:()=>true,authorizeResearch:()=>true,request:async()=>({url:options.url,...await page})};
 const open=()=>sourceWatch(db,engine,()=>at);
 let watch=open();
 const send=(user,data)=>watch.action(user,data);
 const poll=async(text,truncated=false)=>{
  page=typeof text==='string'?{text,truncated}:text;
  at+=hour;
  await watch.tick();
  return send(a,{action:'list'}).items[0];
 };
 return {db,poll,send,restart:()=>watch=open()};
}
test('Watch compares to the unacknowledged baseline, not the last poll, and guards full details',async t=>{
 const {db,poll,send,restart}=setup(t);
 const {id}=send(a,options).items[0];
 const first=await poll('price 1.\nPrice 2.\nOther.');
 const v1=await poll('Price 1.\nPrice 3.');
 restart();
 const v2=await poll('Price 4.\nPrice 3.\nPrice 5.\nPrice 6.\nPrice 7.');
 assert.equal(v2.change.since,first.checked);
 assert.deepEqual(v2.change.removed,['price 1.','price 2.']);
 assert.equal(v2.change.added.length,3);
 assert.equal(v2.change.addedCount,5);
 assert.equal(v2.change.shortened,true);
 const request={action:'details',id,version:v2.version};
 assert.throws(()=>send(b,request),{status:409});
 assert.throws(()=>send(a,{...request,version:v1.version}),{status:409});
 assert.deepEqual(send(a,request).added,['price 3.','price 4.','price 5.','price 6.','price 7.']);
 assert.equal((await poll('Price 2.\nprice 1.')).change,null);
 assert.throws(()=>send(a,request),{status:409});
 assert.equal(db.prepare('SELECT baseline FROM source_watch').get().baseline,null);
});
test('Watch preserves a complete comparison after a truncated fetch and respects an in-flight read acknowledgement',async t=>{
 const {send,poll}=setup(t);
 const {id}=send(a,options).items[0];
 await poll('price 1.');
 const first=await poll('price 2.');
 const partial=await poll('price 9. another unfinished',true);
 assert.equal(partial.status,'incomplete');
 assert.deepEqual(partial.change,first.change);
 const gate=Promise.withResolvers();
 const next=poll(gate.promise);
 send(a,{action:'read',id,version:first.version});
 gate.resolve({text:'Price 3.'});
 const latest=await next;
 assert.deepEqual(latest.change.removed,['price 2.']);
 assert.deepEqual(latest.change.added,['price 3.']);
 assert.equal(latest.change.since,first.checked);
});
test('Watch excerpts exclude clipped decimals and cannot infer deletions from absent text',async t=>{
 const {send,poll}=setup(t);send(a,options);
 assert.equal((await poll('price 5.25',true)).status,'incomplete');
 assert.equal((await poll('Price 6.25 USD. price 3.5',true)).change,null);
 assert.equal((await poll('Warehouse. price 7.5',true)).change,null);
 const next=await poll('Price 8.25 USD. more',true);
 assert.deepEqual(next.change.removed,[]);
 assert.deepEqual(next.change.added,['price 8.25 usd.']);
 assert.equal(next.change.excerpt,true);
});
test('Watch figures mode normalizes digit scripts, suppresses copy edits and flags prices and unit changes',async t=>{
 const {send,poll}=setup(t);
 assert.throws(()=>send(a,{...options,mode:'unknown'}),{status:400});
 send(a,{...options,mode:'numbers'});
 await poll('Price ١٬٢٠٠٫٥ USD.\nOther 2.');
 assert.equal((await poll('Updated price 1,200.5 USD.\nOther 9.')).change,null);
 const diff=await poll('Price 1200.5 EGP.');
 assert.deepEqual(diff.change.added,['price 1200.5 egp.']);
 assert.deepEqual(diff.change.removed,['updated price 1,200.5 usd.']);
 assert.equal((await poll('Price 1200.5 USD.')).change,null);
});
const rows=(...texts)=>texts.map((excerpt,i)=>({url:'https://source'+i+'.org/data',title:'Journal '+i,date:'2026',excerpt}));
test('numeric disagreement review preserves original statements and reference numbers in both exports',()=>{
 const sources=rows('النمو بلغ ٣٫٢٪ عام ٢٠٢٤','النمو 3.2% عام 2024','النمو ۴٫۵٪ عام ۲۰۲۴','النمو ٥٪ عام ٢٠٢٥');
 const report='النمو ٣٫٢٪ [١].',review=citationReview(report,sources);
 assert.deepEqual(review.disagreements.map(x=>x.map(v=>v.index)),[[0,2]]);
 assert.equal(review.disagreements[0][1].quote,sources[2].excerpt);
 for(const ar of [true,false]){
  const file=reportText(report,sources,review,ar);
  assert.ok(file.includes(ar?'أرقام مختلفة':'Figures to reconcile'));
  assert.ok(file.includes('[3] source2.org · 2026 · '+sources[2].excerpt));
 }
});
test('only comparable statements conflict, including scale aliases, qualifiers and internally ambiguous hosts',()=>{
 const pair=(x,y)=>possibleDisagreements(rows(x,y));
 assert.equal(pair('Growth 2025 is 5%','Growth 2025 was 8%').length,1);
 assert.equal(pair('Growth 2025 is 5%','Growth 2024 was 8%').length,0);
 assert.equal(pair('Growth 5% in Egypt','Growth 6% in Germany').length,0);
 assert.equal(pair('Sales 1.2 million USD','Sales 1,200,000 USD').length,0);
 assert.equal(pair('Sales 1.2 million USD','Sales 1,200,001 USD').length,1);
 assert.equal(pair('Growth 16%. Growth 10%.','Growth 12%.').length,0);
 const metadata=rows('Growth 10%','Growth 12%');
 metadata[0].kind='metadata';
 assert.equal(possibleDisagreements(metadata).length,0);
});
test('research selection and final submission obey a plan change after preview',async t=>{
 const {db}=setup(t),samples=rows('اسعار'.repeat(115),'تقرير'.repeat(115),'Short evidence','Other evidence')
  .map(({excerpt,...r})=>({...r,text:excerpt}));
 const engine={canUse:()=>true,authorizeResearch:()=>true,status:async()=>({work:true}),request:async()=>samples};
 const drafts=[];
 const tools=workTools(db,{engine,jobs:{projectSessions:true,draft:(owner,title,_,opts)=>{drafts.push(opts);return {id:'task'}}}});
 const run=d=>tools.action(a,'mine',d,()=>true);
 t.mock.method(globalThis,'fetch',async()=>{throw Error('Network disabled in tests')});
 const domains=samples.map(row=>new URL(row.url).hostname).join(',');
 const {items,ticket}=await run({action:'research',query:'Growth',domains});
 const {revision,plan,...settings}=runtimeFor(db,'custom');
 runtimeAdmin(db,'admin',{action:'update',plan,revision,settings:{...settings,contextBytes:1024}});
 const payload={action:'run',title:'Compare',role:'research',request:'report_123',ticket};
 await assert.rejects(run({...payload,selected:[0,1]}),{status:413});
 assert.equal(drafts.length,0);
 const selected=[...passageSelection(items,1024)];
 assert.deepEqual(selected,[2,3]);
 await run({...payload,selected});
 assert.equal(drafts.length,1);
 assert.equal(drafts[0].file.content,evidence(selected.map(i=>items[i])).content);
});

test('upgrading a watch with a legacy unread sample preserves it until review without exposing snapshots',async t=>{
 const {db,restart,send,poll}=setup(t);
 db.exec(`DROP TABLE source_watch;
   CREATE TABLE source_watch(
     id TEXT PRIMARY KEY,owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,url TEXT NOT NULL,
     topic TEXT NOT NULL,period INTEGER NOT NULL,due INTEGER NOT NULL,checked INTEGER,
     lease TEXT, snapshot TEXT, change TEXT, version INTEGER NOT NULL DEFAULT 0,
     status TEXT NOT NULL DEFAULT 'pending', UNIQUE(owner,url,topic))`);
 const change={added:['price 5.'],removed:['price 4.'],at:1};
 db.prepare("INSERT INTO source_watch VALUES('legacy','a',?,'price',?,0,1,null,?,?,2,'checked')")
  .run(options.url,hour,JSON.stringify(['price 5.']),JSON.stringify(change));
 restart();
 const item=(await poll('Price 5.'));
 assert.deepEqual(item.change,change);
 assert.equal(item.mode,'text');
 assert.equal(item.baseline,undefined);
 assert.equal(item.snapshot,undefined);
 send(a,{action:'read',id:item.id,version:item.version});
 const next=await poll('Price 6.');
 assert.deepEqual(next.change.removed,['price 5.']);
 assert.equal(next.version,3);
});
