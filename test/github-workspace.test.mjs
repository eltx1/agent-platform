import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {githubWorkspace} from '../lib/github-workspace.mjs';
import {protocol} from '../infra/tenant/native-github.mjs';
import {validatePlan} from '../lib/task-controls.mjs';

const base='a'.repeat(40),tree='b'.repeat(40),blob='c'.repeat(40),commit='d'.repeat(40);
async function setup(t){
  const db=new DatabaseSync(':memory:');t.after(()=>db.close());
  const id=randomUUID(),writes=[],owner='u',repo='owner/project',valid=()=>true;
  db.exec('CREATE TABLE work(id TEXT PRIMARY KEY)');
  db.prepare('INSERT INTO work VALUES(?)').run(id);
  const ctx={head:base,account:'binding',write:true};
  const mock=async (user,name,check)=>{
    assert.equal(user,owner);assert.equal(name,repo);
    return {account:ctx.account,request:async(p,b)=>{
      assert.ok(check());
      if(b)writes.push([p,b]);
      if(!p)return {id:100,full_name:repo,permissions:{push:ctx.write},default_branch:'main'};
      if(p==='/commits/main')return {sha:ctx.head,commit:{tree:{sha:tree}}};
      if(p==='/git/trees/'+tree+'?recursive=1')return {sha:tree,tree:[{path:'a.js',sha:blob,type:'blob',size:3,mode:'100755'},
        {path:'.env',type:'blob',mode:'100644',sha:blob},{path:'link',type:'blob',mode:'120000',sha:blob}]};
      if(p==='/git/blobs/'+blob)return {sha:blob,content:Buffer.from('old').toString('base64'),encoding:'base64'};
      if(p==='/git/trees')return {sha:tree};
      if(p==='/git/commits')return {sha:commit};
      if(p==='/git/refs')return {ref:b.ref,object:{sha:commit}};
      if(p==='/pulls'&&!ctx.interrupt)return {number:9,head:{sha:commit}};
      throw Error('interrupted');
    }};
  };
  const g=githubWorkspace(db,mock);
  g.attach(owner,id,await g.bind(owner,repo,valid));
  const use=(action,path,content)=>g.tool(owner,id,{action,path,content},valid);
  const publish=()=>g.publish(owner,id,g.review(owner,id).digest,valid);
  return {db,g,id,owner,repo,ctx,writes,use,publish,valid};
}
test('OpenClaw MCP exposes a single repository capability and never an independent writer',async t=>{
  const f=await setup(t);
  const ask=(method,params)=>protocol({id:1,jsonrpc:'2.0',method,params},d=>f.use(d.action,d.path,d.content));
  assert.equal((await ask('initialize',{})).result.serverInfo.name,'lord-github');
  assert.deepEqual((await ask('tools/list')).result.tools.map(t=>t.name),['repository']);
  const call=action=>ask('tools/call',{name:'repository',arguments:{action,path:'a.js',content:'new'}});
  assert.deepEqual((await f.use('list')).files,['a.js']);
  assert.match((await call('read')).result.content[0].text,/old/);
  assert.match((await call('stage')).result.content[0].text,/pendingReview/);
  assert.match((await call('read')).result.content[0].text,/new/);
  assert.equal((await call('publish')).result.isError,true);
  await f.use('restore','a.js');assert.equal(f.g.review(f.owner,f.id).changes.length,0);
  assert.equal(f.writes.length,0);
});
test('branch and PR require the exact reviewed content, current owner and approved revision',async t=>{
  const {g,id,owner,use,publish,writes,valid}=await setup(t);
  await use('stage','a.js','first');
  const old=g.review(owner,id).digest;
  await use('stage','a.js','second');await use('stage','src/b.js','third');
  await assert.rejects(g.publish(owner,id,old,valid));
  await assert.rejects(g.publish('other',id,old,valid));
  assert.equal(writes.length,0);
  assert.deepEqual(await publish(),{pr:9});await assert.rejects(publish());
  assert.deepEqual(writes.map(x=>x[0]),['/git/trees','/git/commits','/git/refs','/pulls']);
  assert.equal(writes[0][1].tree[0].mode,'100755');assert.equal(writes[0][1].tree[0].content,'second');
  assert.equal(writes[2][1].ref,'refs/heads/lord-ai/'+id);assert.equal(writes[3][1].base,'main');
});
test('blocked paths, stale branches, disconnection and changed access fail closed',async t=>{
  const {g,id,owner,ctx,use,publish,writes}=await setup(t);
  for(const path of ['.github/workflows/a','../bad','dir/.env','link','f.pem','a\u202e.js'])
    await assert.rejects(use('stage',path,'file'));
  await use('stage','a.js','abc');
  await assert.rejects(g.tool(owner,id,{action:'list'},()=>false));
  ctx.head=commit;await assert.rejects(publish(),/stale/);
  ctx.head=base;ctx.write=false;await assert.rejects(publish());
  ctx.write=true;ctx.account='other';await assert.rejects(publish());
  await assert.rejects(use('read','a.js'));assert.equal(writes.length,0);
});
test('an uncertain external write cannot be issued twice even on concurrent approvals',async t=>{
  const f=await setup(t);f.ctx.interrupt=true;
  await f.use('stage','new.js','new file');
  await Promise.all([assert.rejects(f.publish()),assert.rejects(f.publish())]);
  assert.equal(f.g.review(f.owner,f.id).state,'uncertain');
  assert.equal(f.writes.length,4);
});
test('repository capability belongs only to the coding specialist on entitled accounts',()=>{
  const p={source:'github',repository:'org/repo',revision:base};
  validatePlan(p,'coding',()=>true);
  for(const key of ['github','coding'])assert.throws(()=>validatePlan(p,'coding',k=>k!==key));
  assert.throws(()=>validatePlan(p,'research',()=>true));
  assert.throws(()=>validatePlan({...p,team:['data']},'coding',()=>true));
});

test('the live file list is private metadata and follows each staging and restore',async t=>{
  const {g,id,owner,use,writes}=await setup(t);
  await use('stage','a.js','const secret = "never send me";\nnewLine();\n');
  await use('stage','src/new.js','hello\r\nworld');
  assert.deepEqual(g.progress(owner,id),[
    {path:'a.js',created:false,originalLines:1,stagedLines:2},
    {path:'src/new.js',created:true,originalLines:0,stagedLines:2}
  ]);
  assert.deepEqual(g.progress('another',id),[]);
  await use('restore','a.js');
  assert.deepEqual(g.progress(owner,id).map(x=>x.path),['src/new.js']);
  assert.deepEqual(writes,[]);
});
