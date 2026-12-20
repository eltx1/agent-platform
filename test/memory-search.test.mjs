import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {agentJobs} from '../lib/agent-jobs.mjs';
import {conversations} from '../lib/conversations.mjs';
import {studio} from '../lib/studio.mjs';
import {chatFiles} from '../lib/chat-files.mjs';
import {workTools} from '../lib/work-tools.mjs';
import {workOperation} from '../infra/tenant/native-work.mjs';
import {rankSources} from '../lib/memory-rank.mjs';

function fixture(t){
  const db=new DatabaseSync(':memory:');
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE users(id TEXT PRIMARY KEY);
    CREATE TABLE work(id TEXT PRIMARY KEY,user TEXT REFERENCES users(id),mode TEXT,title TEXT,result TEXT,created INTEGER);
    CREATE TABLE usage_agent(user TEXT,request TEXT,work TEXT,month TEXT)`);
  const a=randomUUID(),b=randomUUID(),blocked=new Set(),calls=[];
  db.prepare('INSERT INTO users VALUES(?),(?)').run(a,b);
  const jobs=agentJobs(db,{entitlement:()=>({agent:100,agentUsed:0})},{mode:'web'});
  const chats=conversations(db);
  const files=chatFiles(db);
  const engine={canUse:(_,k)=>!blocked.has(k),request:async(user,payload,kind,bound)=>{
    assert.ok(bound());calls.push(payload);
    if(kind==='session')return {role:payload.role,found:true,state:'idle',editable:true,applied:null,
      revision:'0'.repeat(64),updated:123,tokens:99,context:8888,branches:null,turns:null,levels:[],thinking:null,goal:null};
    return workOperation({...payload,workspaceId:user.id},async(method,params)=>{
      assert.equal(method,'memory.search');assert.equal(params.agentId,payload.role);
      return {agentId:payload.role,results:[{path:'MEMORY.md',score:0.82,snippet:'member garden note'},
        {path:'private/session-log',score:1,snippet:'hidden data'}]};
    },null,async()=>({role:payload.role,note:'member garden note'}));
  }};
  const desk=studio(db,{jobs:{projectSessions:true},canUse:engine.canUse});
  const tools=workTools(db,{desk,engine});
  const search=(d={},user=a,valid=()=>true)=>tools.action({id:user},'fixture',{action:'recall',scope:'all',
    query:'budget',mode:'hybrid',native:false,before:null,...d},valid);
  const verify=(id,user=a,d={})=>tools.action({id:user},'fixture',{action:'recall.verify',id,...d},()=>true);
  let date=0;
  function work(user,mode,title,result,state='complete'){
    const id=randomUUID();
    db.prepare('INSERT INTO work VALUES(?,?,?,?,?,?)').run(id,user,mode,title,result,++date);
    if(mode==='agent')db.prepare('INSERT INTO agent_jobs VALUES(?,?,?,?,?)').run(id,user,state,date,date);
    return id;
  }
  const chat=(owner,title,text)=>{
    const thread=chats.create(owner,title),id=work(owner,'reply',title,text);
    chats.attach(thread,id);return {thread,id};
  };
  const project=desk.write(a,{action:'project',name:'Alpha',memory:'The annual budget is reviewed'}).id;
  const role='research',group='7'.repeat(64);
  const task=work(a,'agent','Prepare a report','Discuss budget with finance');
  db.prepare('INSERT INTO project_threads VALUES(?,?,?)').run(project,role,group);
  db.prepare('INSERT INTO project_tasks(id,project,role) VALUES(?,?,?)').run(task,project,role);
  db.prepare('INSERT INTO agent_specialists VALUES(?,?,?)').run(task,role,group);
  t.after(async()=>{await jobs.stop();db.close()});
  return {db,a,b,project,task,group,role,chat,work,files,search,verify,engine,calls,blocked};
}

test('unified memory scopes projects, linked sessions, unarchived chat and completed tasks to the owner, without files or drafts',async t=>{
  const f=fixture(t),{a,b,db}=f;
  const chat=f.chat(a,'Plan','اعتمدنا المِيزَانِيَّة التالية');
  f.files.save(chat.id,{name:'secret.txt',content:'private content'});
  const archived=f.chat(a,'budget archive','private content');
  db.prepare('UPDATE conversations SET archived=1 WHERE id=?').run(archived.thread);
  f.chat(b,'budget','private content');
  f.work(b,'agent','budget','private content');
  f.work(a,'agent','budget','private content','running');
  const task=f.work(a,'agent','Budget 2026','Tasks only');
  const out=await f.search();
  assert.equal(out.examined,4);
  assert.deepEqual(new Set(out.matches.map(m=>m.id)),new Set([f.task,chat.id,task,f.project]));
  const turn=out.matches.find(m=>m.id===chat.id);
  assert.equal(turn.match,'concept');assert.equal(turn.thread,chat.thread);assert.equal(turn.field,'answer');
  assert.equal((await f.search({mode:'keyword',scope:'chats'})).matches.length,0);
  assert.equal((await f.search({mode:'keyword',scope:'chats',query:'الميزانية'})).matches[0].match,'literal');
  assert.equal((await f.search({query:'٢٠٢٦'})).matches[0].id,task);
  assert.equal((await f.search({query:'private'})).matches.length,0);
  for(const value of [f.group,b,'secret.txt','private content','sessionGroup'])assert.ok(!JSON.stringify(out).includes(value));
  assert.equal((await f.search({scope:'p:'+f.project})).matches.length,2);
  await assert.rejects(f.search({scope:'p:'+f.project},b),/not_found/);
  await assert.rejects(f.search({before:task},b),/not_found/);
});

test('live project checks stay bound to the authorized specialist and go stale on reset',async t=>{
  const {task,db,project,role,group,verify,search,b,calls,blocked}=fixture(t);
  const hits=(await search({scope:'sessions'})).matches;
  assert.equal(hits.length,1);assert.equal(hits[0].kind,'session');assert.equal(hits[0].id,task);
  await assert.rejects(verify(task,b),/not_found/);
  await assert.rejects(verify(task,b,{sessionGroup:group}),/invalid/);
  assert.deepEqual(await verify(task),{found:true});
  assert.deepEqual(calls,[{action:'session.status',role,sessionGroup:group}]);
  for(const k of ['research','continuity']){
    blocked.add(k);
    assert(!((await search()).matches.some(x=>x.id===task)));
    await assert.rejects(verify(task),/not_found/);blocked.clear();
  }
  db.prepare('UPDATE project_threads SET sessionGroup=? WHERE project=?').run('8'.repeat(64),project);
  await assert.rejects(verify(task),/not_found/);
  assert.equal((await search({scope:'sessions'})).matches.length,0);
});

test('native managed notes are opt-in, check revocation and keep external hits private',async t=>{
  const {search,blocked,calls,engine}=fixture(t);
  blocked.add('marketing');
  await search();assert.equal(calls.length,0);
  const data=await search({query:'botanical',native:true});
  assert.equal(data.notesChecked,4);assert.equal(data.matches.length,4);
  assert.ok(data.matches.every(x=>x.match==='index'&&x.excerpt==='member garden note'));
  assert(!JSON.stringify(data).includes('hidden data'));
  await assert.rejects(search({scope:'agent:marketing',native:true}),/forbidden/);
  engine.request=async()=>{throw Object.assign(Error('workspace_busy'),{status:409})};
  assert.equal((await search({native:true})).incomplete,true);
  engine.request=async()=>{blocked.add('memory');return {role:'platform',note:'budget'}};
  await assert.rejects(search({native:true}),/forbidden/);
  await assert.rejects(search(),/forbidden/);
});

test('bounded pagination covers older records without duplicates and rejects unrelated selectors',async t=>{
  const f=fixture(t);
  const ids=Array.from({length:66},()=>f.chat(f.a,'latest','budget').id);
  const first=await f.search({scope:'chats'});
  const second=await f.search({scope:'chats',before:first.next});
  assert.equal(first.matches.length,64);assert.equal(second.matches.length,2);
  assert.equal(second.next,null);assert.deepEqual([...first.matches,...second.matches].map(m=>m.id),ids.reverse());
  for(const input of [{query:'\u202eno'},{query:' '},{query:'x'.repeat(201)},{role:'platform'},{scope:'admin'},
    {scope:'agent:platform'},{mode:'vector'},{workspaceId:f.b},{native:1},{before:3},{scope:'chats',native:true}]){
    await assert.rejects(f.search(input),/invalid/);
  }
  await assert.rejects(f.search({},f.a,()=>false),/forbidden/);
});

test('semantic ranking learns uncatalogued context from this request alone',()=>{
  const docs=['Orion geothermal isotope','Nysa geothermal isotope','Aster gardening soil']
    .map((text,i)=>({source:{id:i},parts:[['question',text]]}));
  const ranks=rankSources('Orion','hybrid',docs);
  assert.deepEqual(ranks.map(r=>r.match),['literal','context']);
  assert.equal(ranks[1].excerpt,'Nysa geothermal isotope');
  assert.equal(rankSources('Orion','hybrid',docs.slice(1)).length,0);
  assert.equal(rankSources('Orion','keyword',docs).length,1);
});
