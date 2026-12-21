import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {workspace} from '../lib/lord-workspace.mjs';
import {estimateBox} from '../public/lord.js';

const stamp=Date.parse('2026-12-21T10:00:00Z'),day=86400000;
function fixture(t){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY);
    CREATE TABLE ai_ledger(work TEXT PRIMARY KEY,owner TEXT,channel TEXT,route TEXT,input INTEGER,output INTEGER,created INTEGER)`);
  const plan={code:'member',tokens:{enabled:true,remaining:50},outputTokens:4096};
  const policy={route:'private-identifier',provider:'secret',input:null,output:null};
  const api=workspace(db,{now:()=>stamp,product:{entitlement:()=>plan},ai:{select:()=>policy}});
  function add(work,input,output,{owner='a',channel='chat',route=policy.route,created=stamp}={}){
    db.prepare('INSERT INTO ai_ledger VALUES (?,?,?,?,?,?,?)').run(work,owner,channel,route,input,output,created);
  }
  const quote=(args={})=>api.action('a',{action:'estimate',channel:'chat',bytes:30,...args});
  return {db,policy,plan,add,quote};
}

test('cold estimates work before telemetry migrations and never reserve the target',t=>{
  const {db,quote,plan,add}=fixture(t);
  db.exec('PRAGMA query_only=ON');
  const stats=quote({target:1});
  assert.deepEqual(stats,{input:1610,output:750,calls:1,samples:0,p90:null,
    usd:null,usdSource:'unknown',priceSamples:0,remaining:50});
  assert.deepEqual(quote(),stats);
  assert.throws(()=>quote({bytes:-1}),/invalid/);
  assert.throws(()=>quote({bytes:130001}),/invalid/);
  db.exec('PRAGMA query_only=OFF;CREATE TABLE relay_timings(work TEXT PRIMARY KEY)');
  plan.tokens.enabled=false;
  add('item',100,256);
  assert.equal(quote().usd,null);
  assert.equal(quote().remaining,null);
  assert.equal(quote({channel:'agent'}).input,4210);
});

test('median and p90 project complete paired observations and scope history to this account, channel, route and month',t=>{
  const {add,quote}=fixture(t);
  for(let i=1;i<=10;i++)add('sample'+i,100*i,1100-50*i);
  for(const [key,options] of Object.entries({other:{owner:'b'},agent:{channel:'agent'},route:{route:'another'},
    old:{created:stamp-31*day},future:{created:stamp+1}}))add(key,1,2,options);
  add('invalid',0,100);add('incomplete',500,null);
  const stats=quote({calls:2});
  assert.equal(stats.samples,10);
  assert.equal(stats.input,2*(500+10)+600);
  assert.equal(stats.output,2*850);
  assert.equal(stats.p90,2*(900+10+650)+600);
  assert.doesNotMatch(JSON.stringify(stats),/secret|private-identifier|provider|route|work/);
});

test('the latest 24 observations respect reply limits and configured cents per million including zero',t=>{
  const {policy,plan,db,add,quote}=fixture(t);
  db.exec('CREATE TABLE relay_timings(work TEXT PRIMARY KEY,nanoUSD INTEGER)');
  for(let i=0;i<25;i++)add('sample'+i,i===24?1:500,500,{created:stamp-i});
  db.exec("INSERT INTO relay_timings VALUES ('sample0',9999999)");
  plan.outputTokens=256;
  policy.input=100;policy.output=300;
  const stats=quote();
  assert.equal(stats.samples,24);
  assert.equal(stats.output,256);
  assert.equal(stats.usdSource,'configured');
  assert.equal(stats.priceSamples,0);
  assert.equal(stats.usd,(510*100+256*300)/1e8);
  policy.input=policy.output=0;
  assert.equal(quote().usd,0);
});

test('only recent positive matched costs contribute to the historical blended price',t=>{
  const {policy,db,add,quote}=fixture(t);
  policy.output=200;
  db.exec('CREATE TABLE relay_timings(work TEXT PRIMARY KEY,nanoUSD INTEGER)');
  const put=db.prepare('INSERT INTO relay_timings VALUES (?,?)');
  for(const [i,cost] of [1000000,3000000,2000000,0,-3,null,1e14].entries()){
    add('call'+i,800,200);
    put.run('call'+i,cost);
  }
  add('other',10,2,{owner:'b'});
  add('expired',300,300,{created:stamp-31*day});
  for(const id of ['other','expired','orphan'])put.run(id,999999999);
  const stats=quote();
  assert.equal(stats.samples,7);assert.equal(stats.priceSamples,3);
  assert.equal(stats.usdSource,'history');
  assert.equal(stats.usd,1010*2000/1e9);
  db.exec('DELETE FROM relay_timings WHERE nanoUSD BETWEEN 1 AND 3000000');
  assert.equal(quote().usd,null);
});

function box(request){
  const add=(tag,textContent='')=>({tag,textContent,children:[],setAttribute(){},append(...items){this.children.push(...items)}});
  const root=add('root'),goal={value:''};
  let estimate;
  const reset=estimateBox({root,add,field:()=>goal,button:(label,run)=>{estimate=run;return add('button',label)},
    tr:(_,en)=>en,request,current:()=>true,read:()=>({channel:'agent',text:'خاص',calls:3,parallel:true})});
  return {goal,estimate,reset,out:root.children[0].children.at(-1)};
}

test('the plan compares a local target and warns about p90 and real balance without submitting user content',async()=>{
  const {goal,estimate,out}=box(async(path,payload)=>{
    assert.equal(path,'/api/lord');
    assert.deepEqual(payload,{action:'estimate',bytes:6,calls:3,channel:'agent'});
    return {input:700,output:200,p90:1300,samples:12,usd:.002,usdSource:'history',priceSamples:3,remaining:250};
  });
  goal.value='۱٬۰۰۰';await estimate();
  for(const message of ['parallel work','Planned calls 3','Samples in 30 days 12','900 – 1300 tokens','Within target, margin 100',
    'may exceed your target','from your history, samples 3','Balance may be insufficient','Advisory only'])assert.ok(out.textContent.includes(message),message);
  goal.value='١٠';await estimate();
  assert.match(out.textContent,/Above target by 890/);
  goal.value='1e5';await estimate();
  assert.match(out.textContent,/positive whole number/);
  assert.match(out.textContent,/≈ 900/);
});

test('clearing the estimate discards in-flight responses, even when the target was already empty',async()=>{
  const pending=Promise.withResolvers();
  const {estimate,reset,out}=box(()=>pending.promise);
  const running=estimate();
  reset();
  pending.resolve({input:1,output:2,usd:null});
  await running;
  assert.equal(out.textContent,'');
});
