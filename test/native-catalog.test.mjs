import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {engine} from '../lib/engine.mjs';
import {ensureOperations} from '../lib/operations.mjs';
import {queryNative} from '../infra/tenant/native.mjs';
import {keyOf} from '../infra/tenant/pool.mjs';
import {validCatalog,catalog,cleanCatalog} from '../infra/tenant/native-catalog.mjs';
import {descriptors,catalogRows,catalog as render} from '../public/engine-catalog.js';

const job={action:'catalog',workspaceId:randomUUID()};
const hello=methods=>({server:{version:'2026.12.6'},features:{methods}});
const names=descriptors.map(r=>r.name);

test('the release inventory pins all method names, scope declarations and hidden flags',()=>{
  assert.equal(names.length,583);
  assert.equal(descriptors.filter(r=>r.surface!=='reference').length,53);
  assert.equal(descriptors.filter(x=>x.surface==='pairing').length,12);
  for(const method of ['tools.effective','sessions.usage.timeseries'])
    assert.equal(descriptors.find(r=>r.name===method).surface,'sessions');
  assert.equal(new Set(names).size,583);
  assert.equal(new Set(descriptors.map(r=>r.family)).size,84);
  assert.equal(descriptors.filter(r=>r.scope==='operator.admin').length,184);
  assert.equal(descriptors.filter(r=>r.hidden).length,27);
  // SHA256 of the source descriptor tuples sorted by family, then suffix.
  const tuples=descriptors.map(r=>[r.name,r.scope,r.hidden]);
  assert.equal(createHash('sha256').update(JSON.stringify(tuples)).digest('hex'),
    'cd2c7ecaf4ec29c53f7024c2502aeeb72f65142a216b812106c02f1e06b23952');
  assert.equal(descriptors.find(r=>r.name==='sessions.patch').scope,'dynamic');
  assert.equal(descriptors.find(r=>r.name==='config.set').surface,'reference');
  assert.equal(descriptors.find(r=>r.name==='agents.files.set').surface,'files');
});

test('Talk maps only the four relay calls, independently of gateway discovery',async()=>{
  const reported='talk.session.create';
  const rows=catalogRows(await catalog(job,hello([reported,'talk.session.steer'])));
  const talk=rows.filter(r=>r.surface==='talk');
  assert.deepEqual(talk.map(r=>r.name).sort(),[
    'talk.session.appendAudio','talk.session.cancelOutput','talk.session.close','talk.session.create'
  ]);
  assert.ok(talk.every(r=>r.scope==='operator.talk'&&r.reported===(r.name===reported)));
  assert.equal(rows.find(r=>r.name==='talk.session.steer').surface,'reference');
});

test('the isolated program is self-contained and its bitmap agrees on every index',async()=>{
  const isolated=Function('return ('+catalog.toString()+')')();
  // Binary indices distinguish all 583 positions, including dropped/duplicate names.
  for(const bit of [1,2,4,8,16,32,64,128,256,512]){
    const subset=names.filter((_,index)=>(index+1)&bit);
    const report=cleanCatalog(await isolated(job,hello(subset)));
    assert.deepEqual(catalogRows(report).filter(r=>r.reported).map(r=>r.name),subset);
    assert.ok(JSON.stringify(report).length<260);
  }
});

test('catalog reads do not accept parameters or transmit plugin identifiers, credentials or arbitrary values',async()=>{
  assert.ok(validCatalog(job));
  for(const invalid of [null,{},[],{...job,workspaceId:'x'},{...job,method:'config.set'},{...job,action:'inspect'}]){
    assert.equal(validCatalog(invalid),false);
    await assert.rejects(catalog(invalid,hello([])));
  }
  const secret='unverified-operator-secret';
  const report=cleanCatalog(await catalog(job,{...hello(['health','health','plugins.'+secret]),
    server:{version:secret},snapshot:{secret},auth:{deviceToken:secret}}));
  assert.equal(report.engineVersion,null);
  assert.ok(!JSON.stringify(report).includes(secret));
  assert.deepEqual(catalogRows(report).filter(r=>r.reported).map(r=>r.name),['health']);
  for(const methods of [null,{},[null],[''],[secret.repeat(100)],Array(8193).fill('test')])
    await assert.rejects(catalog(job,hello(methods)));
  for(const bad of [{engineVersion:secret},{version:2},{checkedAt:'1'},{reported:'f'.repeat(146)},
    {reported:'0'.repeat(145)},{reported:'z'.repeat(146)}]){
    assert.throws(()=>cleanCatalog({...report,...bad}));
    assert.throws(()=>catalogRows({...report,...bad}));
  }
  assert.throws(()=>cleanCatalog({...report,secret}));
});

test('only current admins may check their own gateway and revocation suppresses in-flight results',async t=>{
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec('CREATE TABLE plans(code TEXT PRIMARY KEY); CREATE TABLE agent_jobs(owner TEXT,state TEXT)');
  ensureOperations(db);
  const admin={id:job.workspaceId},member={id:randomUUID()},body={action:'catalog'};
  const requests=[];
  let allowed=true,revoke=false,malformed=false;
  const service=engine(db,{
    product:{admin:u=>u.id===admin.id&&allowed,entitlement:()=>({code:'plan'})},
    routing:{live:true,allowed:()=>true,capacityKey:'fixture'},
    capacity:async()=>({native:1,draining:false}),
    transport:async(url,options)=>{
      const data=JSON.parse(options.body);
      requests.push(data);
      const runtime={run:(id,run)=>{assert.equal(id,admin.id);return run()}};
      const result=await queryNative(runtime,data,(key,command)=>{
        assert.equal(key,keyOf(admin.id));
        return catalog(command,hello(['health','sessions.list','secret']));
      });
      if(revoke)allowed=false;
      return Response.json({...result,...(malformed?{reported:'untrusted'}:{}),extra:'secret'});
    }
  });
  const check=(user,params=body)=>service.request(user,params,'catalog');
  await assert.rejects(check(member),e=>e.status===403);
  await assert.rejects(check(admin,{...body,workspaceId:member.id}),e=>e.status===400);
  await assert.rejects(check(admin,{...body,method:'config.set'}),e=>e.status===400);
  db.prepare('INSERT INTO agent_jobs VALUES(?,?)').run(admin.id,'running');
  await assert.rejects(check(admin),e=>e.status===409);
  db.exec('DELETE FROM agent_jobs');
  assert.equal(requests.length,0);
  const result=await check(admin);
  assert.deepEqual(requests,[job]);
  assert.deepEqual(catalogRows(result).filter(r=>r.reported).map(r=>r.name),['health','sessions.list']);
  assert.ok(!JSON.stringify(result).includes('secret'));
  malformed=true;
  await assert.rejects(check(admin),e=>e.status===502);
  malformed=false;revoke=true;
  await assert.rejects(check(admin),e=>e.status===403);
  assert.equal(requests.length,3);
});

class Element{
  constructor(tag='div'){this.tag=tag;this.isConnected=true;this.children=[];this.value=''}
  append(...items){this.children.push(...items)}
  add(item){this.append(item)}
  setAttribute(name,value){this[name]=value}
  replaceChildren(...items){this.children=items}
  get childElementCount(){return this.children.length}
  all(tag){return [...(this.tag===tag?[this]:[]),...this.children.flatMap(n=>n.all(tag))]}
}
test('admin catalog waits for an explicit check and filters by scope, method, discovery and platform controls',async t=>{
  const previous={document:globalThis.document,Option:globalThis.Option};
  t.after(()=>{for(const [key,value] of Object.entries(previous)){
    if(value===undefined)delete globalThis[key];else globalThis[key]=value;
  }});
  globalThis.document={createElement:tag=>new Element(tag)};
  globalThis.Option=class extends Element{constructor(text,value){super('option');this.value=value;this.textContent=text}};
  const root=new Element(),calls=[];
  let active=true;
  const request=async(path,body)=>{
    calls.push([path,body]);
    return catalog(job,hello(['health','sessions.list','sessions.describe','plugin.extra']));
  };
  render({root,request,tr:(ar,en)=>en,active:()=>active});
  assert.equal(calls.length,0);
  const [scan]=root.all('button');
  await scan.onclick();
  assert.deepEqual(calls,[['/api/admin/engine/catalog',{action:'catalog'}]]);
  const groups=root.all('details').slice(1);
  assert.equal(groups.length,15);
  for(const group of groups){group.open=true;group.ontoggle()}
  const shown=()=>root.all('strong').slice(3).map(n=>n.textContent).sort();
  assert.deepEqual(shown(),[...names].sort());
  const [query]=root.all('input'),[state,scope,surface]=root.all('select');
  query.value='SESSIONS.';query.oninput();
  state.value='reported';state.onchange();
  assert.deepEqual(shown(),['sessions.describe','sessions.list']);
  scope.value='operator.admin';scope.onchange();assert.deepEqual(shown(),[]);
  state.value='missing';surface.value='sessions';surface.onchange();
  assert.deepEqual(shown(),['sessions.branches.switch','sessions.compact','sessions.rewind']);
  state.value='';scope.value='';query.value='talk.session.';
  surface.value='wired';surface.onchange();
  const relay=['talk.session.appendAudio','talk.session.cancelOutput','talk.session.close','talk.session.create'];
  assert.deepEqual(shown(),relay);
  assert.ok(surface.children.some(o=>o.value==='talk'&&o.textContent==='Voice conversations'));
  surface.value='talk';surface.onchange();
  assert.deepEqual(shown(),relay);
  surface.value='reference';surface.onchange();
  assert.ok(shown().includes('talk.session.steer'));
  assert.ok(shown().every(name=>!relay.includes(name)));
  active=false;await scan.onclick();assert.equal(calls.length,1);
});
