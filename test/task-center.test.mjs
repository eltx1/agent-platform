import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {taskCenter,taskExecutions} from '../lib/task-center.mjs';
import {codeBlocks,spokenIntent,savedPythonCheck,taskPhrases} from '../public/task-space.js';

function sandbox(t){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  db.exec(`CREATE TABLE work(id TEXT PRIMARY KEY,user,mode,title);
    CREATE TABLE agent_jobs(id TEXT PRIMARY KEY,owner,state,updated);
    CREATE TABLE task_reviews(id TEXT PRIMARY KEY,job,owner,kind,created,expires,state,detail);
    INSERT INTO work VALUES('one','a','agent','Build report'),('two','a','agent','Export table'),
      ('other','b','agent','Not ours'),('chat','a','chat','Not a task'),('draft','a','agent','دراسة');
    ALTER TABLE work ADD COLUMN created DEFAULT 1;
    INSERT INTO agent_jobs VALUES('one','a','complete',111),('two','a','running',222),('other','b','complete',123);
    INSERT INTO task_reviews VALUES('r1','two','a','tool',150,300,'pending','SECRET'),('r2','other','b','tool',200,300,'pending','SECRET');`);
  return db;
}
test('task center filters and cursors stay owner-scoped with one row per job',t=>{
  const db=sandbox(t),list=taskCenter(db,()=>250);
  assert.deepEqual(list('a').items.map(j=>j.id),['two','one','draft']);
  assert.equal(list('a',{term:'REPORT'}).items.length,1);
  assert.equal(list('a',{term:'%'}).items.length,0);
  assert.equal(list('a',{term:'دراسة'}).items[0].id,'draft');
  assert.equal(list('a',{before:'other'}).items.length,0);
  assert.equal(list('a',{view:'complete'}).items[0].id,'one');
  assert.equal(list('a',{view:'active'}).items[0].id,'two');
  assert.equal(list('a',{view:'draft'}).items[0].id,'draft');
  assert.throws(()=>list('a',{view:'__proto__'}),/invalid/);
  assert.throws(()=>list('a',{term:'x'.repeat(129)}),/invalid/);
  db.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<44)
    INSERT INTO work SELECT 'job'||i,'a','agent','report',1 FROM n`);
  const ids=[];
  let before=null;
  do{
    const r=list('a',{before});
    ids.push(...r.items.map(j=>j.id));before=r.next;
  }while(before);
  assert.equal(ids.length,47);assert.equal(new Set(ids).size,47);
});
test('notifications never include review contents, and stale reads do not hide new interventions',t=>{
  const db=sandbox(t),list=taskCenter(db,()=>250);
  const unread=()=>list('a',{view:'badge'}).unread;
  const page=list('a',{view:'alerts'}),review=page.items[0];
  assert.deepEqual(page.items.map(j=>j.id),['two','one']);
  assert.doesNotMatch(JSON.stringify(page),/SECRET|other/);
  const read={view:'seen',notice:review.notice,id:review.id};
  assert.equal(unread(),2);
  assert.equal(list('b',read).read,false);
  assert.equal(list('a',read).read,true);
  assert.equal(unread(),1);
  assert.equal(list('a',{view:'badge'}).approvals,1);
  assert.equal(list('a',{view:'badge'}).nextDeadline,300);
  db.exec("UPDATE task_reviews SET id='new' WHERE job='two'");
  assert.equal(list('a',read).read,false);assert.equal(unread(),2);
  db.exec("UPDATE task_reviews SET expires=249");
  assert.equal(unread(),1);
  assert.equal(list('a',{view:'badge'}).approvals,0);
  assert.equal(list('a',{view:'badge'}).nextDeadline,null);
  db.exec("UPDATE agent_jobs SET state='paused',updated=255 WHERE id='two'");
  assert.equal(list('a',{view:'paused'}).items[0].id,'two');
  assert.equal(unread(),2);
});
test('task terminal projects command status only, refuses stale or foreign events and never leaks output',t=>{
  const db=sandbox(t),log=taskExecutions(db);
  const start=(owner='a',updated=222)=>log.start({id:'two',owner,updated});
  start('b')('done');start('a',111)('done');
  assert.deepEqual(log.list('a','two'),[]);
  const end=start();
  assert.equal(log.list('a','two')[0].state,'running');
  assert.deepEqual(log.list('b','two'),[]);
  end('secret-token');end('done');
  assert.equal(log.list('a','two')[0].state,'unconfirmed');
  assert.doesNotMatch(JSON.stringify(log.list('a','two')),/secret/);
  start()('done');start();
  db.exec("UPDATE agent_jobs SET updated=251 WHERE id='two'");
  assert.deepEqual(log.list('a','two').map(x=>x.state),['unconfirmed','done','unconfirmed']);
});
test('voice only answers a status or usage question locally, all other speech is a draft',()=>{
  assert.equal(spokenIntent('وصلتي لفين؟'),'status');assert.equal(spokenIntent('Status?'),'status');
  assert.equal(spokenIntent('استهلكت كام؟'),'usage');assert.equal(spokenIntent('Tokens'),'usage');
  assert.equal(spokenIntent('Stop the task'),'direction');assert.equal(spokenIntent('احذف الملف'),'direction');
});

test('Python diagnostics persist only allowlisted categories and submitted counts',t=>{
  const db=sandbox(t),log=taskExecutions(db);
  const submit=(state,detail)=>log.start({id:'two',owner:'a',updated:222})(state,detail);
  submit('error',{assertions:14,output:'Token: SECRET\nAssertionError: SECRET\n'});
  submit('error',{assertions:5000,output:'PrivateName: SECRET'});
  submit('error',{markerMissing:true,output:'ValueError: SECRET'});
  submit('done',{assertions:3,output:'SyntaxError: SECRET'});
  submit('timeout',{output:'TypeError: SECRET'});
  const events=log.list('a','two');
  assert.deepEqual(events.map(e=>e.diagnostic),['AssertionError','execution-error','missing-marker','completion-marker',null]);
  assert.deepEqual(events.map(e=>e.assertions),[14,null,null,3,null]);
  assert.ok(events.every(e=>e.language==='Python 3'));
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM task_command_summary').all()),/SECRET|PrivateName|ValueError|SyntaxError|TypeError/);
  assert.deepEqual(log.list('b','two'),[]);
});

import {taskQuestion} from '../lib/task-questions.mjs';
test('spoken questions use current owner and attempt, omit arbitrary content and lose access on stop',t=>{
  const db=sandbox(t);
  db.exec("CREATE TABLE task_controls(job,attempt,pending); INSERT INTO task_controls VALUES('two',222,NULL)");
  const ref={id:'two',attempt:222};
  const read=(owner,fields=ref)=>taskQuestion(db,{
    pending:()=>({detail:'SECRET'}),
    activity:()=>[{created:221,kind:'repository-list'},{created:222,kind:'agent-request'},
      {created:225,kind:'page-read',text:'SECRET'},{created:226,kind:'SECRET'}]
  },owner,fields,250);
  for(const bad of [{...ref,attempt:223},{...ref,id:'other'},{...ref,title:'SECRET'},null])
    assert.throws(()=>read('a',bad));
  assert.throws(()=>read('b'));
  const x=read('a');
  assert.ok(x.valid());
  assert.match(x.instruction,/"approvalPending":true/);
  assert.match(x.instruction,/"recent":\["agent-request","page-read"\]/);
  assert.doesNotMatch(x.instruction,/SECRET|Export a table|repository-list/);
  db.exec("UPDATE task_controls SET pending='steer'");
  assert.equal(x.valid(),false);
  assert.throws(()=>read('a'));
  db.exec("UPDATE task_controls SET pending=NULL,attempt=223");
  assert.equal(x.valid(),false);
});

test('bulk reads only mark the listed completed notices for this owner and never suppress a pending approval',t=>{
  const db=sandbox(t),list=taskCenter(db,()=>250);
  const ids=view=>list('a',{view}).items.map(x=>x.id);
  assert.deepEqual(ids('unread'),['two','one']);
  assert.deepEqual(ids('approvals'),['two']);
  const receipts=[{id:'one',notice:'complete.111'},{id:'two',notice:'review.r1'},{id:'other',notice:'complete.123'}];
  const mark=()=>list('a',{view:'seen-completed',receipts}).read;
  assert.equal(mark(),1);
  assert.equal(mark(),0);
  assert.deepEqual(ids('unread'),['two']);
  assert.equal(list('b',{view:'badge'}).unread,1);
  db.exec("UPDATE agent_jobs SET updated=244 WHERE id='one'");
  assert.equal(mark(),0);
  assert.deepEqual(ids('unread'),['one','two']);
  receipts[0].notice='complete.244';
  assert.equal(mark(),1);
  assert.throws(()=>list('a',{view:'seen-completed',receipts:Array(21).fill(receipts[0])}),/invalid/);
});

test('terminal keeps bounded source and test locations without code, paths or output',t=>{
  const db=sandbox(t),log=taskExecutions(db);
  const run=output=>log.start({id:'two',owner:'a',updated:222},{sourceLines:4,testLines:6})('error',{output,assertions:6});
  run('  File "<cell>", line 7, in <module>\n  File "<cell>", line 3, in secret_name\nTypeError: secret');
  run('  File "<cell>", line 9, in <module>\nAssertionError: secret');
  run('  File "<cell>", line 12\nValueError: secret');
  run('  File "<cell>", line 5\nSyntaxError: secret');
  run('  File "secret.py", line 3\nSyntaxError: secret');
  run('  File "<cell>", line 4\nUnknownError: secret');
  const events=log.list('a','two');
  assert.deepEqual(events.map(e=>e.sourceErrorLine),[3,null,null,null,null,null]);
  assert.deepEqual(events.map(e=>e.testErrorLine),[null,4,null,null,null,null]);
  assert.ok(events.every(e=>e.sourceLines===4&&e.testLines===6));
  assert.doesNotMatch(JSON.stringify([events,db.prepare('SELECT * FROM task_command_layout').all()]),/secret|UnknownError/);
});

test('live files show bounded code fences including unfinished drafts as literal text',()=>{
  const fence=String.fromCharCode(96).repeat(3);
  const first=fence+'html\r\n<img src=x onerror="alert()">\r\n'+fence+'\n';
  const partial=fence+'python\nprint("hi")';
  assert.deepEqual(codeBlocks(first+partial),[
    {lang:'html',text:'<img src=x onerror="alert()">'},{lang:'python',text:'print("hi")'}
  ]);
  assert.equal(codeBlocks(first.repeat(20)).length,8);
  for(const text of [null,'inline','a'.repeat(64001)+first,fence+'<svg>\nhide'])assert.deepEqual(codeBlocks(text),[]);
});

test('saved verification appears only when a finished Python task has no command records',()=>{
  const job={state:'complete',verification:{passed:true,evidence:{python:'done',message:'hidden'}}};
  assert.equal(savedPythonCheck(job),'passed');
  assert.equal(savedPythonCheck({...job,state:'running'}),null);
  assert.equal(savedPythonCheck({...job,commands:[{state:'error'}]}),null);
  assert.equal(savedPythonCheck({state:'complete'}),null);
  job.verification.passed=false;
  assert.equal(savedPythonCheck(job),null);
  job.verification.evidence.python='timeout';
  assert.equal(savedPythonCheck(job),'incomplete');
  job.verification.evidence.python='arbitrary text';
  assert.equal(savedPythonCheck(job),null);
});

test('long spoken explanations reach both native bridges intact without cutting a surrogate pair',()=>{
  const text='س'.repeat(319)+'🟢'+'a'.repeat(730)+' كلمة أخيرة';
  const parts=taskPhrases(text);
  assert.ok(parts.length>=4);
  assert.ok(parts.every(s=>s.isWellFormed()&&s.length<=500));
  assert.equal(parts.join(''),text);
  const words='مراجعة '.repeat(180).trim();
  assert.equal(taskPhrases(words).join(' '),words);
});

test('passed review filter is scoped to completed jobs and tolerates partial migrations',t=>{
  const db=sandbox(t),before=taskCenter(db,()=>250);
  assert.deepEqual(before('a',{view:'verified'}).items,[]);
  db.exec(`CREATE TABLE agent_verification(job PRIMARY KEY,report);
    INSERT INTO agent_verification VALUES('one','{"passed":true,"secret":"PROOF"}'),
      ('other','{"passed":true}'),('two','{"passed":true}')`);
  const list=taskCenter(db,()=>250);
  const rows=()=>list('a',{view:'verified'}).items;
  assert.deepEqual(rows().map(r=>r.id),['one']);
  assert.equal(rows()[0].verified,1);
  assert.doesNotMatch(JSON.stringify(rows()),/PROOF/);
  for(const report of ['malformed','{"passed":false}','{"passed":1}','{"passed":"true"}']){
    db.prepare("UPDATE agent_verification SET report=? WHERE job='one'").run(report);
    assert.deepEqual(rows(),[]);
  }
});

test('approval queue ranks active decisions by deadline before recency, across cursors',t=>{
  const db=sandbox(t),list=taskCenter(db,()=>250);
  db.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<32)
      INSERT INTO work SELECT 'j'||i,'a','agent','report',i FROM n;
    INSERT INTO task_reviews SELECT 'r.'||id,id,user,'tool',created,250+created,'pending','SECRET'
      FROM work WHERE id LIKE 'j%'`);
  for(const view of ['attention','approvals']){
    const first=list('a',{view}),second=list('a',{view,before:first.next});
    const items=first.items.concat(second.items);
    assert.deepEqual(items.map(x=>x.reviewExpires),[...Array.from({length:32},(_,i)=>251+i),300]);
    assert.doesNotMatch(JSON.stringify(items),/SECRET/);
  }
});

test('reminders wake read interventions once and ignore stale receipts, edits and different owners',t=>{
  const db=sandbox(t);
  let now=500;
  db.exec("UPDATE agent_jobs SET state='uncertain' WHERE id='two'");
  const list=taskCenter(db,()=>now),event={id:'two',notice:'uncertain.222'};
  const badge=()=>list('a',{view:'badge'});
  const remind={...event,view:'remind',minutes:7};
  const seen={...event,view:'seen'};
  const reminders=()=>list('a',{view:'reminders'}).items;
  assert.equal(list('a',seen).read,true);
  assert.equal(badge().interventions,0);
  assert.equal(list('b',remind).scheduled,null);
  const due=list('a',remind).scheduled;
  assert.equal(due,now+420000);
  assert.equal(list('a',remind).scheduled,null);
  assert.equal(badge().reminderIn,420000);
  assert.equal(list('b',{view:'reminders'}).items.length,0);
  assert.equal(reminders()[0].reminderAt,due);
  assert.equal(list('a',{view:'attention'}).items[0].id,'two');
  assert.equal(list('a',{view:'unread'}).items.some(r=>r.id==='two'),false);
  const revised=list('a',{...remind,reminderAt:due,minutes:12}).scheduled;
  assert.equal(revised,now+720000);
  const cancel={view:'cancel-reminder',...event,reminderAt:due};
  assert.equal(list('a',cancel).cancelled,false);
  now=revised-1;
  assert.equal(badge().interventions,0);
  now++;
  assert.equal(badge().reminderIn,null);
  assert.equal(badge().interventions,1);
  assert.equal(list('a',{view:'unread'}).items[0].id,'two');
  list('a',seen);
  list('a',{...seen,reminderAt:due});
  assert.equal(badge().interventions,1);
  assert.equal(list('a',{...seen,reminderAt:revised}).read,true);
  assert.equal(badge().interventions,0);
  assert.equal(reminders().length,0);
  const next=list('a',remind).scheduled;
  assert.equal(list('b',{...cancel,reminderAt:next}).cancelled,false);
  assert.equal(list('a',{...cancel,reminderAt:next}).cancelled,true);
  assert.equal(reminders().length,0);
  assert.equal(badge().interventions,0);
});

test('approvals, later failures and notice retention take priority over a scheduled reminder',t=>{
  const db=sandbox(t);
  let now=250;
  const list=taskCenter(db,()=>now);
  const remind={view:'remind',id:'two',notice:'review.r1',minutes:10};
  assert.equal(list('a',remind).scheduled,null);
  assert.equal(list('a',{...remind,id:'one',notice:'complete.111'}).scheduled,null);
  db.exec("UPDATE agent_jobs SET state='paused' WHERE id='two'");
  now=350;
  remind.notice='paused.222';
  for(const minutes of [NaN,0,-3,'10',0.5,43200])assert.throws(()=>list('a',{...remind,minutes}),/invalid/);
  assert.ok(list('a',remind).scheduled);
  assert.equal(list('a',{view:'badge'}).interventions,0);
  db.exec("UPDATE task_reviews SET expires=500 WHERE job='two'");
  assert.equal(list('a',{view:'badge'}).interventions,1);
  assert.equal(list('a',{view:'badge'}).approvals,1);
  assert.equal(list('a',{view:'reminders'}).items.length,0);
  assert.equal(list('a',{...remind,notice:'review.r1'}).scheduled,null);
  now=550;
  db.exec("UPDATE agent_jobs SET state='failed',updated=501 WHERE id='two'");
  assert.equal(list('a',{view:'badge'}).interventions,1);
  assert.equal(list('a',{view:'unread'}).items[0].notice,'failed.501');
  assert.equal(list('a',{view:'reminders'}).items.length,0);
  now=501+30*86400000-60000;
  assert.equal(list('a',{view:'attention'}).items[0].reminderMinutes,0);
  assert.equal(list('a',{...remind,minutes:1,notice:'failed.501'}).scheduled,null);
});

test('reminder pagination retains the visible deadline across cancellation and enforces owner boundaries',t=>{
  const db=sandbox(t),list=taskCenter(db,()=>1000);
  db.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<23)
      INSERT INTO work SELECT 'wait'||i,'a','agent','Issue',i FROM n;
    INSERT INTO agent_jobs SELECT id,user,'paused',created FROM work WHERE title='Issue';
    INSERT INTO task_notice_reminders SELECT id,'paused.'||created,10000-created FROM work WHERE title='Issue'`);
  const first=list('a',{view:'reminders'}),last=first.items.at(-1);
  assert.equal(first.items[0].id,'wait23');
  assert.equal(last.id,'wait4');
  assert.equal(list('a',{view:'cancel-reminder',id:last.id,notice:last.notice,reminderAt:last.reminderAt}).cancelled,true);
  const cursor={view:'reminders',before:first.next,beforeDue:last.reminderAt};
  assert.deepEqual(list('a',cursor).items.map(row=>row.id),['wait3','wait2','wait1']);
  assert.deepEqual(list('a',{...cursor,before:'other'}).items,[]);
  assert.throws(()=>list('a',{...cursor,beforeDue:NaN}),/invalid/);
  assert.throws(()=>list('a',{...cursor,view:'unread'}),/invalid/);
});
