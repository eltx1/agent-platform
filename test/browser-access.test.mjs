import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {createServer,request} from 'node:http';
import {browserAccess} from '../lib/browser-access.mjs';

const origin='https://unit.test';
const account=id=>({id});
const a=account('alpha'),b=account('beta');
const token=req=>req.headers.cookie?.match(/workspace=([a-z0-9]+)/)?.[1];
const reqFor=id=>({headers:{cookie:'workspace='+id}});

async function listen(server){
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  return server.address().port;
}

async function fixture(t){
  const sessions=new Map([['first',a],['second',a],['third',b]]);
  const calls=[],viewers=[],remotes=new Set();
  const broker=createServer(async(req,res)=>{
    const parts=[];
    for await(const part of req)parts.push(part);
    const body=JSON.parse(Buffer.concat(parts));
    calls.push(body);
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify({
      mode:'private',paused:true,remainingMs:260000,
      ticket:body.action==='private'?randomUUID():undefined
    }));
  });
  broker.on('upgrade',(req,socket)=>{
    remotes.add(socket);
    socket.on('close',()=>remotes.delete(socket)).on('error',()=>{}).resume();
    viewers.push(req.headers);
    const accept=createHash('sha1').update(req.headers['sec-websocket-key']+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write(['HTTP/1.1 101 Switching Protocols','Connection: Upgrade','Upgrade: websocket',
      'Sec-WebSocket-Accept: '+accept,'Sec-WebSocket-Protocol: binary','',''].join('\r\n'));
  });
  const principal=req=>sessions.get(token(req));
  const access=browserAccess({principal,token,origin,enabled:true,assets:'.',secret:'local-test-only',port:await listen(broker),allowed:user=>user.id===a.id});
  const web=createServer();
  access.install(web);
  const port=await listen(web);
  t.after(()=>{
    for(const socket of remotes)socket.destroy();
    for(const id of ['first','second','third'])access.drop(reqFor(id));
    broker.close();web.close();
  });
  async function control(action='private'){
    const req=reqFor('first');
    let cookie;
    const reply=await access.control(req,{setHeader:(_,v)=>{cookie=v}},a,{action,binding:access.binding(req)});
    return {cookie,reply};
  }
  function upgrade({cookie,reply},{identity='first',clientOrigin=origin,proof=reply.proof}={}){
    return new Promise((resolve,reject)=>{
      const req=request({host:'127.0.0.1',port,path:'/api/browser/view',headers:{
        cookie:'workspace='+identity+'; '+cookie.split(';')[0],origin:clientOrigin,
        upgrade:'websocket',connection:'Upgrade','sec-websocket-version':'13',
        'sec-websocket-key':randomBytes(16).toString('base64'),
        'sec-websocket-protocol':'binary, lord-view-'+proof
      }});
      req.once('upgrade',(_,socket)=>{socket.resume();resolve(socket)}).on('error',reject);req.end();
    });
  }
  return {sessions,calls,viewers,access,control,upgrade};
}

test('stale tabs, pilot-ineligible users and supplied owner overrides cannot control the browser',{timeout:5000},async t=>{
  const {access,calls}=await fixture(t);
  const binding=access.binding(reqFor('first'));
  assert.notEqual(binding,access.binding(reqFor('second')));
  for(const action of ['private','resume','extend','stop','erase','status']){
    await assert.rejects(access.control(reqFor('second'),{},a,{action,binding}),{status:401});
    await assert.rejects(access.control(reqFor('third'),{},b,{action,binding}),{status:404});
    await assert.rejects(access.control(reqFor('first'),{},a,{action,binding,workspaceId:b.id}),{status:400});
  }
  assert.equal(calls.length,0);
});

test('viewer needs the opening tab proof and original session, renewal preserves the connection, logout drops it',{timeout:5000},async t=>{
  const {access,control,upgrade,viewers,calls}=await fixture(t);
  const first=await control();
  assert.match(first.cookie,/Secure; HttpOnly; SameSite=Strict; Path=\/api\/browser\/view; Max-Age=45$/);
  assert.equal(first.reply.ticket,undefined);
  assert.match(first.reply.proof,/^[0-9a-f]{64}$/);
  assert.equal(calls[0].workspaceId,a.id);
  assert.notEqual(calls[0].session,access.binding(reqFor('first')));
  for(const bad of [{identity:'second'},{identity:'third'},{clientOrigin:'https://invalid.test'},{proof:'invalid'}])
    await assert.rejects(upgrade(first,bad));
  assert.equal(viewers.length,0);
  const socket=await upgrade(first);
  assert.equal(viewers.length,1);
  const h=viewers[0];
  assert.equal(h['sec-websocket-protocol'],'binary');
  assert.equal(h['x-session'],calls[0].session);
  assert.equal(h['x-owner'],a.id);
  assert.equal(h.cookie,undefined);
  await assert.rejects(upgrade(first));
  for(const action of ['status','extend']){
    const {cookie,reply}=await control(action);
    assert.equal(cookie,undefined);
    assert.equal(reply.remainingMs,260000);
    assert.equal(reply.proof,undefined);
    assert.equal(socket.destroyed,false);
  }
  const closed=once(socket,'close');
  access.drop(reqFor('first'));
  await closed;
});

test('session expiry closes a connected screen without any keystroke activity',{timeout:6500},async t=>{
  const {control,upgrade,sessions}=await fixture(t);
  const socket=await upgrade(await control());
  const closed=once(socket,'close');
  sessions.delete('first');
  await closed;
});

import {browserTurn} from '../lib/browser-access.mjs';
import {DatabaseSync} from 'node:sqlite';

test('a late watch or takeover cannot follow a resumed job, another owner or an independent text lane',t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`CREATE TABLE agent_jobs(id TEXT PRIMARY KEY,owner,state,updated);
    CREATE TABLE task_lanes(job TEXT);
    INSERT INTO agent_jobs VALUES('one','alice','running',123),('two','bob','running',123),('three','alice','running',321);
    INSERT INTO task_lanes VALUES('three')`);
  const scope=browserTurn(db,'alice',{});
  assert.deepEqual(scope,{task:'one',attempt:123});
  for(const invalid of [{task:'two'},{task:'three'},{task:'one',attempt:'123'},{task:'one',attempt:122},{attempt:123}])
    assert.throws(()=>browserTurn(db,'alice',invalid,true),{code:'no_active_task'});
  db.exec("UPDATE agent_jobs SET updated=124 WHERE id='one'");
  assert.throws(()=>browserTurn(db,'alice',scope),{code:'no_active_task'});
  db.exec("UPDATE agent_jobs SET state='complete' WHERE id='one'");
  assert.equal(browserTurn(db,'alice',{},true),null);
  assert.throws(()=>browserTurn(db,'alice',scope,true),{code:'no_active_task'});
});

test('an expired preview cannot initiate capture or deliver pixels already in flight',async t=>{
  const access=browserAccess({principal:()=>a,token:()=> 'session',origin,enabled:true,assets:'.',secret:'test'});
  const control={action:'watch',binding:access.binding({})};
  let window=null,calls=0;
  const read=()=>access.control({},{},a,control,()=>window);
  const frame='iVBORw0KGgoAAAA';
  t.mock.method(globalThis,'fetch',async()=>{
    if(++calls===1)window={};
    return Response.json({frame,private:'SECRET'});
  });
  assert.deepEqual(await read(),{withheld:true,preparing:true});
  assert.equal(calls,0);
  window={};
  assert.deepEqual(await read(),{withheld:true,preparing:true});
  assert.deepEqual(await read(),{frame});
  assert.equal(calls,2);
  window=null;
  await assert.rejects(access.control({},{},a,{...control,binding:'wrong'},()=>window),{status:401});
});
