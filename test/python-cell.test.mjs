import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {cellArgs,validCell} from '../infra/tenant/docker.mjs';
import {pythonCells} from '../lib/code-cell.mjs';
import {pythonSnippet} from '../public/agent-runs.js';

const user={id:randomUUID()},code='print(2+3)';
const args={authorized:()=>true,routing:{live:true,allowed:u=>u===user,route:()=>({isolated:true,key:'fixture',url:'http://127.0.0.1:24191/run'})}};

test('Python editor offers a single labelled block only and preserves indentation',()=>{
  const source='if True:\n    print("ok")',block='```python\n'+source+'\n```';
  assert.equal(pythonSnippet('Check first\n'+block+'\nExplanation'),source);
  assert.equal(pythonSnippet(block.replaceAll('\n','\r\n').replace('python','PYTHON3')),source);
  for(const text of [null,code,block+'\n'+block,block.slice(0,-1),block.replace('python','js'),
    block.replace('ok','\u202e'),block.replace('ok','\0'),block.replace('ok','x'.repeat(12000)),
    block.replace('ok','ت'.repeat(12000)),block.replace('ok','漢'.repeat(8200))]){
    assert.equal(pythonSnippet(text),null);
  }
});

test('Python receives no host paths or user parameters and runs with hard quotas',()=>{
  const flags=cellArgs('lord-cell-'+'a'.repeat(32));
  for(const option of ['--read-only','--user=1000:1000','--network=none','--cap-drop=ALL','--pids-limit=2',
    '--security-opt=no-new-privileges','--memory=96m','--memory-swap=96m','--pull=never','--log-driver=none','--rm','-I','-B','-S'])
      assert.ok(flags.includes(option));
  assert.doesNotMatch(flags.join(' '),/--mount|--volume|--privileged|--publish|GATEWAY_TOKEN|\.sock/);
  assert.throws(()=>cellArgs('--privileged'));
  for(const x of ['',null,[],0,'\0','a'.repeat(12001),'人'.repeat(8500)])assert.equal(validCell(x),false);
  assert.equal(validCell(code),true);
});

test('Python validates member permissions, fixed isolated destination, payload and typed reply',async()=>{
  let n=0;
  const transport=async(url,init)=>{
    n++;assert.equal(url.href,'http://127.0.0.1:24191/python');
    assert.equal(init.redirect,'error');assert.deepEqual(JSON.parse(init.body),{workspaceId:user.id,code});
    return Response.json({state:'done',output:'5',extra:'hidden'});
  };
  const send=pythonCells({...args,transport});
  for(const data of [{code:' '},{code,workspaceId:'other'},{code,role:'coding'},null])
    await assert.rejects(send(user,data,()=>true),{status:400});
  await assert.rejects(send(user,{code},()=>false),{status:403});
  await assert.rejects(send({id:randomUUID()},{code},()=>true),{status:403});
  await assert.rejects(pythonCells({...args,transport,authorized:()=>false})(user,{code},()=>true),{status:403});
  assert.equal(n,0);
  assert.deepEqual(await send(user,{code},()=>true),{state:'done',output:'5'});
  assert.equal(n,1);
});

test('Revocation, malformed replies and repeated submissions fail closed',async()=>{
  const hold=Promise.withResolvers();
  const send=pythonCells({...args,transport:()=>hold.promise});
  let active=true;
  const pending=send(user,{code},()=>active);
  await assert.rejects(send(user,{code},()=>active),{status:409});
  active=false;hold.resolve(Response.json({output:'private',state:'done'}));
  await assert.rejects(pending,{status:403});
  for(const value of [{state:'success',output:''},{state:'done',output:1},{state:'done',output:'x'.repeat(16001)}])
    await assert.rejects(pythonCells({...args,transport:async()=>Response.json(value)})(user,{code},()=>true),{status:502});
});

test('Python receives a bounded UTF-8 data value separately from source, with no file metadata',async()=>{
  const input='name,value\r\n"مرحبا",2\r\n"print(42)",3',code='print(input_text)';
  const packets=[];
  const send=pythonCells({...args,transport:async(url,init)=>{
    packets.push(JSON.parse(init.body));
    return Response.json({state:'done',output:input+'\n'});
  }});
  assert.ok(validCell(code,input));
  for(const bad of [null,'x\0',{},[],42,'\ud800','a'.repeat(24001),'أ'.repeat(12001),'\x01'.repeat(13000)]){
    assert.equal(validCell(code,bad),false);
    await assert.rejects(send(user,{code,input:bad},()=>true),{status:400});
  }
  await assert.rejects(send(user,{code,input,name:'input.csv'},()=>true),{status:400});
  assert.deepEqual(await send(user,{code,input},()=>true),{state:'done',output:input+'\n'});
  assert.deepEqual(packets,[{workspaceId:user.id,code,input}]);
});
