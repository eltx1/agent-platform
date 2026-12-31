import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {createServer} from 'node:http';
import {setTimeout as delay} from 'node:timers/promises';
import {gatewayProbe,waitForGateway} from '../infra/tenant/gateway.mjs';

const key='a'.repeat(64);
const deadline=()=>performance.now()+30000;

// Execute the actual embedded program, without Docker or a real tenant. Only
// the child's fixed loopback URL is substituted. IPC, exit and timers are real.
function fixture(t,mock,{raw=false}={}){
  const children=[];
  function launch(command,args,options){
    assert.equal(command,'docker');
    assert.deepEqual(args.slice(0,-1),['exec','-i','lord-tenant-'+key,'node','-e']);
    assert.deepEqual(options.stdio,['pipe','pipe','ignore']);
    assert.deepEqual(Object.keys(options.env).sort(),['DOCKER_HOST','HOME','PATH']);
    const code=args.at(-1);
    assert.match(code,/127\.0\.0\.1:18789\/readyz/);
    assert.doesNotMatch(code,/completions|chat|OPENCLAW_GATEWAY_TOKEN|authorization/i);
    const child=spawn(process.execPath,['-e',mock+';'+(raw?'':code)],options);
    children.push(child);
    t.after(()=>{if(child.exitCode===null&&!child.signalCode)child.kill('SIGKILL')});
    return child;
  }
  const run=(inspect,signal=AbortSignal.timeout(20000))=>gatewayProbe(key,inspect,deadline(),signal,launch);
  return {children,run};
}

test('one health process spans windows and requires a real core-ready response',async t=>{
  const checks=[],paths=[];
  const server=createServer((req,res)=>{
    paths.push(req.url);
    if(paths.length===1)return res.writeHead(302,{Location:'/unexpected'}).end();
    if(paths.length===2)return res.writeHead(200).end('{"ok":true}');
    if(paths.length===3)return res.writeHead(200).end('{"ready":true,"coreReady":false}');
    res.writeHead(503).end(JSON.stringify({ready:false,coreReady:checks.length>0}));
  }).listen(0,'127.0.0.1');
  t.after(()=>{server.close();server.closeAllConnections()});
  await once(server,'listening');
  const {children,run}=fixture(t,`
    const send=globalThis.fetch;
    globalThis.fetch=(url,o)=>{
      if(url!=='http://127.0.0.1:18789/readyz'||o.redirect!=='error'||!(o.signal instanceof AbortSignal))
        process.exit(2);
      return send('http://127.0.0.1:${server.address().port}'+new URL(url).pathname,o);
    };
  `);
  const result=await run(async remaining=>{checks.push(remaining);return false});
  assert.equal(result,'ready');
  assert.equal(children.length,1);
  assert.equal(children[0].exitCode,0);
  assert.equal(checks.length,1);
  assert.ok(checks[0]<27000&&checks[0]>0);
  assert.ok(paths.length>=4&&paths.length<=13);
  assert.deepEqual([...new Set(paths)],['/readyz']);
});

test('closing the broker pipe cancels the in-flight loopback fetch and joins the worker',async t=>{
  const {children,run}=fixture(t,"globalThis.fetch=()=>new Promise(()=>{})");
  const controller=new AbortController();
  const result=run(assert.fail,controller.signal);
  await once(children[0],'spawn');
  await delay(200);
  controller.abort();
  await assert.rejects(result,{name:'AbortError'});
  assert.equal(children[0].exitCode,1);
  assert.equal(children[0].signalCode,null);
});

test('a confirmed restart drops the prior worker and inspection failure cannot authorize another window',async t=>{
  const notReady=`
    // Skip the first elapsed window, without modifying the broker's timers.
    let tick=0;
    globalThis.performance={now:()=>tick+=4000};
  `;
  const {children,run}=fixture(t,notReady);
  assert.equal(await run(()=>true),'restarted');
  assert.equal(children[0].exitCode,1);
  await assert.rejects(run(()=>{throw Error('unverified tenant')}),/unverified tenant/);
  assert.equal(children[1].exitCode,1);
});

test('host cancellation during an inspection never accepts a subsequent result',async t=>{
  const {children,run}=fixture(t,"let tick=0;globalThis.performance={now:()=>tick+=4000}");
  const controller=new AbortController();
  let calls=0;
  await assert.rejects(run(()=>{calls++;controller.abort();return false},controller.signal),{name:'AbortError'});
  assert.equal(calls,1);
  assert.equal(children[0].exitCode,1);
});

test('trailing output, malformed responses, early exit or failed exit cannot signal readiness',async t=>{
  for(const script of [
    "process.stdin.once('data',()=>process.stdout.write('YY'))",
    "process.stdin.once('data',()=>process.stdout.write('x'))",
    "process.stdin.once('data',()=>process.exit(0))",
    "process.stdin.once('data',()=>process.stdout.write('Y')).on('end',()=>process.exit(1))"
  ]){
    const {children,run}=fixture(t,script,{raw:true});
    assert.equal(await run(assert.fail),'failed');
    assert.ok(children[0].exitCode!==null);
  }
});

test('a stalled control channel cannot leave the probe in the tenant after a lost broker',async t=>{
  const {children,run}=fixture(t,"globalThis.fetch=()=>new Promise(()=>{})");
  const result=await run(assert.fail);
  assert.equal(result,'failed');
  assert.equal(children[0].exitCode,1);
  assert.equal(children[0].signalCode,null);
});

test('no invocation on invalid owner, expired startup deadline or pre-cancelled signal',async()=>{
  await assert.rejects(gatewayProbe('wrong',null,deadline(),AbortSignal.timeout(100),assert.fail),/Invalid workspace/);
  await assert.rejects(gatewayProbe(key,null,deadline(),AbortSignal.abort(),assert.fail),{name:'AbortError'});
  await assert.rejects(waitForGateway(key,assert.fail,performance.now()-1),/Gateway unavailable/);
});

test('a stuck transport fails the launch instead of overlapping another health worker',async t=>{
  const controller=new AbortController();
  const {children,run}=fixture(t,"process.stdin.on('data',()=>{});setInterval(()=>{},30000)",{raw:true});
  const result=run(assert.fail,controller.signal);
  await once(children[0],'spawn');
  controller.abort();
  await assert.rejects(result,/Health worker unavailable/);
  assert.equal(children.length,1);
  assert.equal(children[0].signalCode,'SIGKILL');
});
