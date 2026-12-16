import test from 'node:test';
import assert from 'node:assert/strict';
import {pool,keyOf} from '../infra/tenant/pool.mjs';
import {options} from '../infra/tenant/docker.mjs';
import {browserAccess} from '../lib/browser-access.mjs';

function setup(){
  const paused=new Set(),log=[];
  let time=0;
  const driver={
    paused:k=>paused.has(k),
    pause(k,on){on?paused.add(k):paused.delete(k)},
    start(k,mode){log.push([mode,k]);return {k,mode}},
    stop(k){log.push(['stop',k])},
    erase(k){log.push(['erase',k])}
  };
  const start=()=>pool(driver,{now:()=>time,idle:60000});
  return {start,driver,log,advance:n=>{time+=n},p:start()};
}
test('isolated storage and gateway configuration never mounted in the manual viewer',()=>{
  const a=keyOf('userA'),b=keyOf('userB');
  for(const bad of ['../bad','',null,{},'a/b'])assert.throws(()=>keyOf(bad));
  const args=options(a,'agent','/tenant.json').join(' ');
  const view=options(a,'private').join(' ');
  for(const m of ['profile','downloads']){
    assert.ok(args.includes(a+'-'+m));assert.ok(view.includes(a+'-'+m));
    assert.ok(!options(b,'agent','/tenant.json').join(' ').includes(a));
  }
  assert.match(args,/127.0.0.1::18789/);
  assert.ok(args.includes(a+'-state'));
  assert.doesNotMatch(view,/GATEWAY|lord\.json|-state|18789|docker\.sock|--privileged|--publish/);
  assert.throws(()=>options(a,'agent','/x,ro=false'));
});
test('exclusive handoff, owner/session binding, replay prevention and persistent pause',async()=>{
  const {p,start,log,advance}=setup();
  const a=keyOf('a');
  await p.run('a',async t=>assert.equal(t.k,a));
  const {ticket}=await p.control('a','private','s');
  assert.deepEqual(log,[['agent',a],['stop',a],['private',a]]);
  for(const [id,session] of [['b','s'],['a','other']])assert.throws(()=>p.connect(id,session,ticket,assert.fail));
  let closed=0;
  p.connect('a','s',ticket,()=>({close(){closed++}}));
  assert.throws(()=>p.connect('a','s',ticket,assert.fail));
  await assert.rejects(p.run('a',assert.fail));
  await assert.rejects(p.run('b',assert.fail));
  advance(60001);await p.sweep();assert.equal(closed,1);
  const q=start();
  await assert.rejects(q.run('a',assert.fail));
  await q.run('b',async t=>assert.equal(t.k,keyOf('b')));
  await q.control('a','erase','s');
  assert.deepEqual(log.at(-1),['erase',a]);
  await assert.rejects(q.run('a',assert.fail));
  await q.control('a','resume','s');
  await q.run('a',async t=>assert.equal(t.k,a));
  assert.deepEqual(log.slice(-2),[['stop',keyOf('b')],['agent',a]]);
});
test('a running task cannot be swept or overlapped by private control',async()=>{
  const {p,advance}=setup();
  await p.run('a',async()=>{
    advance(999999);await p.sweep();
    await assert.rejects(p.control('a','private','s'));
    await assert.rejects(p.control('a','erase','s'));
    await assert.rejects(p.run('b',assert.fail));
  });
  assert.equal(p.status('a').mode,'agent');
  await p.sweep();assert.equal(p.status('a').mode,'agent');
  advance(60001);await p.sweep();assert.equal(p.status('a').mode,'off');
});
test('startup and failed shutdown cannot silently re-enable agent observation',async()=>{
  const {driver,p}=setup();
  driver.start=()=>{throw Error('no capacity')};
  await assert.rejects(p.control('a','private','s'));
  assert.equal(p.status('a').paused,true);
  await assert.rejects(p.run('a',assert.fail));
  driver.start=()=>({});
  const {ticket}=await p.control('a','private','s');
  driver.stop=()=>{throw Error('still active')};
  await assert.rejects(p.control('a','resume','s'));
  assert.throws(()=>p.connect('a','s',ticket,assert.fail));
  await assert.rejects(p.run('a',assert.fail));
});
test('viewer expires without capturing content, and the paused flag survives',async()=>{
  const {p,advance}=setup();
  const first=await p.control('a','private','s');
  advance(45001);
  assert.throws(()=>p.connect('a','s',first.ticket,assert.fail));
  const second=await p.control('a','private','s');
  let tick;
  p.connect('a','s',second.ticket,(_,touch)=>{tick=touch;return {close(){}}});
  advance(900001);tick();await p.sweep();
  assert.deepEqual(p.status('a'),{mode:'off',paused:true});
});
test('browser control accepts only server identity and rejects arbitrary request fields',async t=>{
  const u={id:'owner-a'};
  const access=browserAccess({principal:()=>u,token:()=> 'test-only',origin:'https://example.test',
    enabled:true,assets:'.',secret:'test-fixture'});
  const res={setHeader(){}};
  t.mock.method(globalThis,'fetch',async(_,opts)=>{
    const data=JSON.parse(opts.body);
    assert.deepEqual(Object.keys(data).sort(),['action','session','workspaceId']);
    assert.equal(data.workspaceId,u.id);assert.match(data.session,/^[a-f0-9]{64}$/);
    return Response.json({mode:'off',paused:true});
  });
  for(const key of ['workspaceId','token','session','cookie','password','url'])
    await assert.rejects(access.control({},res,u,{action:'status',[key]:'other'}),{status:400});
  assert.deepEqual(await access.control({},res,u,{action:'status'}),{mode:'off',paused:true});
  assert.equal(fetch.mock.calls.length,1);
});
