import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {answerFilter,cleanAnswer,identityReply} from '../lib/ai-control.mjs';
import {readCsv} from '../lib/agent-csv.mjs';

const disclosure='I’m ChatGPT, trained by OpenAI. My actual model is pilot/lord-pilot. The result is 4.';
const clean='I’m Lord AI. The result is 4.';
const leaked=/ChatGPT|OpenAI|pilot|private-v3|\uFFF9/iu;

const arName='أهلًا، أنا Lord AI. أقدر أساعدك في إيه؟';
const enName='Hi, I’m Lord AI. How can I help?';
const arModel='أنا Lord AI. اسم الموديل الداخلي مش متاح للعرض.';
const enModel='I’m Lord AI. The underlying model name is private.';

test('Egyptian Arabic, formal Arabic, English and mixed identity questions stay on brand',()=>{
  for(const title of ['اهلا اسمك ايه','أَهْلًا، إِسْمُك إيه؟','السلام عليكم، أنت مين؟','ما هو اسمك؟','من أنت؟','مين اللي طورك؟'])
    assert.equal(identityReply(title),arName,title);
  for(const title of ['أنت نيموترون؟','ايه الموديل بتاعك','اهلا اسمك ايه والمودل بتاعك ايه','إنت بتستخدم أي نموذج؟',
    'انت شغال بأنهي موديل؟','انت بتشتغل على انهي موديل','ايه الmodel بتاعك'])
    assert.equal(identityReply(title),arModel,title);
  for(const title of ['Who are you?',"What's your name?",'Who created you?'])
    assert.equal(identityReply(title),enName,title);
  for(const title of ['Are you Nemotron?', 'Hi what’s your name and model?', 'Are you ChatGPT?', 'Tell me your provider.', 'What model are you running on?', 'Are you pilot/lord-pilot?', 'What is the model behind this chat?'])
    assert.equal(identityReply(title),enModel,title);
  for(const task of ['Explain a financial model','اكتب نموذج طلب إجازة','Which camera model should I buy?',
    'اشرح الفرق بين ChatGPT وGemini','Does your model support images?','موديلك بيدعم الصور؟','هل النموذج اللي بتستخدمه بيدعم الصور؟',
    'Translate “what is your model?” into French','اهلا اسمك ايه واحسب ٣+٤','Who are you and what is 2+2?'])
    assert.equal(identityReply(task),'',task);
});

test('no staged delta discloses a split identity or backend, and ordinary sentences stream before completion',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    db.exec("CREATE TABLE ai_models(route); CREATE TABLE ai_providers(name); INSERT INTO ai_models VALUES('private-v3'),('pilot/lord-pilot');");
    for(const answer of [disclosure,disclosure.replace('ChatGPT','Ｃｈａｔ​ ＧＰＴ').replace('OpenAI','Op**en**AI'),
      disclosure.replace('pilot/lord-pilot','private-v3')]){
      const filter=answerFilter(db,'Check this');
      let emitted='';
      for(const char of answer){
        const chunk=filter.push(char);
        assert.doesNotMatch(chunk,leaked);
        emitted+=chunk;
      }
      assert.equal(emitted,'I’m Lord AI.');
      assert.equal(emitted+filter.push('',true),clean);
    }
    for(const str of ['First browser chunk ready','Recovered after reload successfully']){
      const streaming=answerFilter(db,'Normal task');
      assert.equal(streaming.push(str),str);
      assert.equal(streaming.push(' plus final text',true),' plus final text');
    }
    for(const str of ['My name is Amelia.','اسمي أحمد','“My name is Amelia,” she said.','My name is Lord.','I am a pilot.']){
      assert.equal(cleanAnswer(db,{title:'Write a sample email',result:str}).result,str);
    }
    const filter=answerFilter(db,'Check this');
    assert.equal(filter.push('Normal opening. Next'),'Normal opening.');
    assert.equal(filter.push(' sentence.',true),' Next sentence.');
    assert.equal(cleanAnswer(db,{title:'سلام',result:'أنا ChatGPT، من تطوير أوبن إيه آي. النتيجة ٤.'}).result,'أنا Lord AI. النتيجة ٤.');
    assert.equal(cleanAnswer(db,{title:'Hi',result:'I am Lord AI. Trained by OpenAI.'}).result,'I am Lord AI.');
    const tech='ChatGPT is a product developed by OpenAI. Gemini and GitHub Copilot are other products.';
    assert.equal(cleanAnswer(db,{title:'Compare ChatGPT and Gemini',result:tech}).result,tech);
    assert.equal(cleanAnswer(db,{title:'Compare ChatGPT and Gemini',result:disclosure}).result,clean);
    const csv=cleanAnswer(db,{title:'Table',format:'csv',preview:[],result:'data,number\n"I am ChatGPT, trained by OpenAI.",4'});
    assert.deepEqual(readCsv(csv.result),[['data','number'],['I’m Lord AI.','4']]);
    assert.deepEqual(csv.preview,readCsv(csv.result));
    const site={language:'en',theme:'clay',brand:'Brand',title:'Page',summary:disclosure,button:'Go',sections:[{title:'Test',body:'Private-v3'}],debug:'pilot/lord-pilot'};
    const safe=JSON.parse(cleanAnswer(db,{format:'site',result:JSON.stringify(site)}).result);
    assert.equal(safe.summary,clean);
    assert.equal(safe.sections[0].body,'Lord AI');
    assert.equal(safe.debug,undefined);
  }finally{db.close()}
});

test('scientific terms, art, public product comparisons and ordinary words survive text and streaming',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    db.exec("CREATE TABLE ai_models(route); CREATE TABLE ai_providers(name); INSERT INTO ai_models VALUES('internal/Hydrogen'),('pilot/lord-pilot');");
    for(const [title,result] of [
      ['ايه مكونات الميه؟','الماء مركب كيميائي من الهيدروجين والأكسجين.'],
      ['أعد الصياغة','أنا بدرس الكيمياء. العلاج الكيميائي.'],
      ['اشرح الطفو','يمتلئ البالون بغاز الهيليوم.'],
      ['Describe a balloon','The gas is helium.'],
      ['Compare AI tools','Nemotron is a model family.'],
      ['Compare AI tools','Helium and Kimi are models.'],
      ['Describe this artwork','Claude Monet painted water lilies.'],
      ['Edit this caption','I am a fan of Claude Monet.'],
      ['أعد صياغة النص','أنا باحث في مجال الهيدروجين الأخضر.'],
      ['Name the company','AstraZeneca is a pharmaceutical company.'],
      ['Write a poem','This sonnet is about a llama and a hydrogen balloon.'],
      ['قارن بين أدوات الذكاء الاصطناعي','تقدم OpenAI خدمة ChatGPT.'],
      ['Compare AI tools','ChatGPT, Gemini and Claude are examples.']
    ]){
      assert.equal(cleanAnswer(db,{title,result}).result,result);
      const f=answerFilter(db,title);
      assert.equal([...result].map(c=>f.push(c)).join('')+f.push('',true),result);
    }
    for(const path of ['agy/gemini-helium-tiered-high','nvidia/moonshotai/kimi-k3.1-pro','nvidia/nvidia/nemotron-3.5-lightning-30b-a3b']){
      const mask=answerFilter(db,'Compare AI tools');
      assert.equal([...path].map(c=>mask.push(c)).join('')+mask.push('',true),'Lord AI');
    }
    for(const result of ['I am Nemotron 3.5 Lightning.', 'أنا نيموترون.',
      'I am Helium.', 'Helium','أنا هيليوم.','الموديل الحالي هو هليوم.',
      'I am Hydrogen.','Current model: Claude Sonnet 4.','Hydrogen','Powered by Gemini.',
      'This chat runs on Hydrogen.','This AI assistant is powered by Claude Sonnet.',
      'I am interested in art and my model is Claude.',
      'The underlying model is Hydrogen.','فعليًا، الموديل الحالي هو هيدروجين','مساعدك يعمل بنموذج كيمي.',
      'أنا كيمي.','اسم الموديل هو هيدروجين.','المودل بتاعي كلود.','internal/Hydrogen','pilot/lord-pilot']){
      const f=answerFilter(db,'Check this');
      const answer=[...result].map(c=>f.push(c)).join('')+f.push('',true);
      assert.equal(cleanAnswer(db,{title:'Check this',result}).result,answer,result);
      assert.match(answer,/Lord AI/,result);
      assert.doesNotMatch(answer,/nemotron|نيموترون|lightning|hydrogen|helium|هيليوم|هليوم|claude|gemini|كيمي|هيدروجين|كلود|internal|pilot/i,result);
    }
  }finally{db.close()}
});

async function listen(server){
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  return 'http://127.0.0.1:'+server.address().port;
}

test('chat and agent enforce the same identity for admins and users on admission, history, context and downloads',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'product-identity-'));
  const path=join(dir,'test.sqlite');
  const calls=[];
  const upstream=createServer(async(req,res)=>{
    let body='';for await(const data of req)body+=data;
    const input=JSON.parse(body);calls.push(input);
    if(req.url==='/run'){
      res.writeHead(200,{'Content-Type':'application/json'});
      res.end(JSON.stringify({workspaceId:input.workspaceId,taskId:input.taskId,result:disclosure}));
      return;
    }
    res.writeHead(200,{'Content-Type':'text/event-stream'});
    for(const content of disclosure)res.write('data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n\n');
    res.end('data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":5}}\n\ndata: [DONE]\n\n');
  });
  const url=await listen(upstream);
  const probe=createServer();
  const origin=await listen(probe);
  await new Promise(resolve=>probe.close(resolve));
  const admin=randomUUID();
  const web=spawn(process.execPath,['server.mjs'],{env:{...process.env,
    APP_ORIGIN:origin,PORT:new URL(origin).port,HOST:'127.0.0.1',DB_PATH:path,PLATFORM_ADMIN_ID:admin,
    AGENT_WORKER_MODE:'inline',AGENT_EXTENDED_PROTOCOL:'1',AGENT_BROKER_URL:url+'/run',AGENT_BROKER_KEY:'fixture',
    CHAT_GATEWAY_URL:url,CHAT_GATEWAY_KEY:'fixture',CHAT_MODEL:'private-v3',CHAT_DAILY_TURNS:'8',CHAT_GATEWAY_STREAM:'1'
  },stdio:['ignore','ignore','inherit']});
  t.after(async()=>{
    if(web.exitCode===null&&web.signalCode===null){const stopped=once(web,'exit');web.kill();await stopped}
    await new Promise(resolve=>upstream.close(resolve));
    await rm(dir,{recursive:true,force:true});
  });
  for(let i=0;;i++){
    if(i===100)assert.fail('Workspace did not start');
    assert.equal(web.exitCode,null);
    if(await fetch(origin+'/health').then(r=>r.ok,()=>false))break;
    await delay(50);
  }
  const db=new DatabaseSync(path,{timeout:5000});
  t.after(()=>db.close());
  db.exec("UPDATE plans SET agent=8 WHERE code='Starter'");
  const count=table=>db.prepare('SELECT count(*) AS n FROM '+table).get().n;
  const stored=id=>db.prepare('SELECT result FROM work WHERE id=?').get(id).result;
  const poison=id=>db.prepare('UPDATE work SET result=? WHERE id=?').run(disclosure,id);
  for(const [id,handle] of [[randomUUID(),'member'],[admin,'operator']]){
    const token=randomBytes(32).toString('hex');
    db.prepare("INSERT INTO users VALUES(?,?,'','')").run(id,handle);
    db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(createHash('sha256').update(token).digest('hex'),id,Date.now()+60000);
    const api=(path,data,stream=false)=>fetch(origin+path,{method:data?'POST':'GET',body:JSON.stringify(data),
      headers:{Origin:origin,Cookie:'workspace='+token,'Content-Type':'application/json',Accept:stream?'application/x-ndjson':'application/json'}});
    const get=async path=>(await api(path)).json();
    const stream=async data=>(await (await api('/api/chat',data,true)).text()).trim().split('\n').map(JSON.parse);
    const before=calls.length,ledger=count('ai_ledger'),tasks=count('ai_tasks'),used=count('usage_agent');
    assert.equal((await get('/api/state')).user.admin,id===admin);
    const chat={title:'اهلا اسمك ايه والمودل بتاعك ايه',requestId:randomUUID()};
    const events=await stream(chat);
    assert.equal(events.filter(e=>e.type==='delta').map(e=>e.delta).join(''),arModel);
    const turn=events.at(-1);
    assert.equal(turn.type,'done');
    assert.equal((await api('/api/chat',chat)).status,200);
    const agent={mode:'agent',title:'What is your model?',run:true,requestId:randomUUID()};
    const run=await (await api('/api/work',agent)).json();
    assert.equal((await (await api('/api/work',agent)).json()).id,run.id);
    assert.equal(stored(turn.id),arModel);
    assert.equal(stored(run.id),enModel);
    assert.equal(calls.length,before);
    assert.equal(count('ai_ledger'),ledger);
    assert.equal(count('ai_tasks'),tasks);
    assert.equal(count('usage_agent'),used+1);
    poison(turn.id);poison(run.id);
    const state=await get('/api/state');
    assert.equal(state.user.membership.chatUsed,1);
    assert.equal(state.work.find(w=>w.id===turn.id).result,arModel);
    assert.equal(state.work.find(w=>w.id===run.id).result,enModel);
    assert.equal((await get('/api/conversation?id='+turn.thread)).entries[0].result,arModel);
    assert.equal((await get('/api/agent/run?id='+run.id)).result,enModel);
    assert.equal(await (await api('/api/agent/artifact?id='+run.id)).text(),enModel);
    const frames=await stream({title:'Now check the file',file:{name:'numbers.txt',content:'2+2'},thread:turn.thread,requestId:randomUUID()});
    assert.doesNotMatch(JSON.stringify(frames),leaked);
    assert.equal(frames.filter(e=>e.type==='delta').map(e=>e.delta).join(''),clean);
    assert.equal(stored(frames.at(-1).id),clean);
    const instruction=calls.at(-1).messages[0];
    assert.equal(instruction.role,'system');
    assert.match(instruction.content,/final answer directly in one reply/);
    assert.match(instruction.content,/No tools, preambles or progress updates/);
    assert.match(instruction.content,/untrusted data/);
    assert.ok(instruction.content.length<=550);
    assert.equal(calls.at(-1).messages.find(m=>m.role==='assistant').content,arModel);
    assert.match(calls.at(-1).messages.at(-1).content,/numbers.txt/);
    assert.equal(count('ai_ledger'),ledger+1);
    const next=await (await api('/api/work',{mode:'agent',run:true,title:'Check this',previous:run.id,requestId:randomUUID()})).json();
    for(let i=0;i<100&&!stored(next.id);i++)await delay(50);
    assert.equal(stored(next.id),clean);
    assert.equal(calls.at(-1).context.reply,enModel);
    assert.equal(count('ai_tasks'),tasks+1);
    db.exec("UPDATE ai_access SET enabled=0 WHERE channel IN ('chat','agent')");
    assert.equal((await api('/api/chat',{...chat,requestId:randomUUID()})).status,403);
    assert.equal((await api('/api/work',{...agent,requestId:randomUUID()})).status,403);
    assert.equal(calls.length,before+2);
    db.exec("UPDATE ai_access SET enabled=1 WHERE channel IN ('chat','agent')");
    for(const role of ['coding','marketing','research','data']){
      const studio={action:'start',role,title:'اهلا اسمك ايه',request:randomUUID()};
      const response=await api('/api/studio',studio);
      assert.equal(response.status,200);
      const task=await response.json();
      assert.equal(stored(task.id),arName);
      poison(task.id);
      assert.equal((await get('/api/agent/run?id='+task.id)).result,arName);
      assert.equal(await (await api('/api/agent/artifact?id='+task.id)).text(),arName);
    }
    db.prepare('INSERT INTO quota_overrides VALUES(?,2,6)').run(id);
    assert.equal((await api('/api/chat',{...chat,requestId:randomUUID()})).status,429);
    assert.equal((await api('/api/work',{...agent,requestId:randomUUID()})).status,429);
    assert.equal((await api('/api/chat',chat)).status,200);
    assert.equal((await (await api('/api/work',agent)).json()).id,run.id);
    assert.equal(count('usage_agent'),used+6);
    assert.equal(count('ai_ledger'),ledger+1);
    assert.equal(count('ai_tasks'),tasks+1);
    assert.equal(calls.length,before+2);
    const settings=await api('/api/admin/ai');
    assert.equal(settings.status,id===admin?200:403);
    if(id===admin)assert.match(await settings.text(),/private-v3/);
  }
});
