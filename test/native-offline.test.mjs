import {test} from 'node:test';
import assert from 'node:assert/strict';
import {fixtureMessage} from '../infra/tenant/live/verify-native.mjs';

// Execute only the serialized synthetic provider. Importing the verifier
// must never contact Docker or boot a gateway during ordinary unit tests.
const reply=Function('return ('+fixtureMessage.toString()+')')();
const tools=[{type:'function',function:{name:'browser',parameters:{properties:{action:{}}}}}];
const request=marker=>({messages:[{role:'user',content:'FIXTURE_'+marker}],tools});
function linked(marker,content){
  const body=request(marker),issued=new Map();
  const call=reply(body,issued,true);
  assert.equal(call.tool_calls.length,1);
  assert.equal(call.tool_calls[0].function.name,'browser');
  assert.match(call.tool_calls[0].id,/^call[a-f0-9]{32}$/);
  const result={role:'tool',tool_call_id:call.tool_calls[0].id,content};
  body.messages.push(call,result);
  const read=()=>reply(body,issued,true).content;
  return {read,call,result};
}
test('offline fixture checks the actual browser status, including the stopped state',()=>{
  const report=JSON.stringify({enabled:true,running:false});
  const {read,call}=linked('STATUS',report);
  assert.deepEqual(JSON.parse(call.tool_calls[0].function.arguments),{action:'status'});
  assert.equal(read(),'STATUS VERIFIED');
  assert.equal(read(),'UNLINKED RESULT');
  for(const wrong of ['{}','{"enabled":false,"running":true}','{"enabled":true,"running":"false"}'])
    assert.equal(linked('STATUS',wrong).read(),'INVALID STATUS');
});
test('blank test uses the advertised schema, a new call ID and one matching tab in the linked result',()=>{
  const tab='{"targetId":"A012B-C","url":"about:blank","title":""}';
  const {read,call}=linked('BLANK',[{type:'text',text:'EXTERNAL CONTENT\n'+tab+'\nEND EXTERNAL'}]);
  assert.deepEqual(JSON.parse(call.tool_calls[0].function.arguments),{action:'open',targetUrl:'about:blank'});
  assert.equal(read(),'BLANK VERIFIED');
  assert.equal(reply(request('BLANK'),new Map(),false).content,'DISPLAY UNAVAILABLE');
  assert.equal(reply({...request('BLANK'),tools:[]},new Map(),true).content,'SCHEMA UNAVAILABLE');
  const stale=linked('BLANK',tab);stale.result.tool_call_id=call.tool_calls[0].id;
  assert.equal(stale.read(),'UNLINKED RESULT');
  const wrong=linked('BLANK',tab);wrong.call.tool_calls[0].function.arguments='{"action":"open","targetUrl":"https://example.com/"}';
  assert.equal(wrong.read(),'INVALID CALL');
  for(const bad of [tab+tab,'{"targetId":"A"}','{"url":"about:blank"}',tab.replace('about:blank','https://example.com/'),
    '{"url":"about:blank","targetId":"abc","error":"not opened"}'])
    assert.equal(linked('BLANK',bad).read(),'BLANK UNVERIFIED');
});
test('the browser fixture preserves isolated project continuity responses',()=>{
  const state=new Map(),body=request('FIRST');
  assert.equal(reply(body,state,false).content,'PILOT READY');
  body.messages.push(...request('SECOND').messages);
  assert.equal(reply(body,state,false).content,'CONTEXT FOUND');
  assert.equal(reply(request('SECOND'),state,false).content,'CONTEXT CLEAR');
});
test('synthetic turns tolerate a trailing bootstrap reminder and reject missing user markers',()=>{
  const reminder={role:'user',content:'Check the workspace bootstrap notes.'};
  const body=request('SECOND');
  body.messages.push(reminder);
  assert.equal(reply(body,new Map(),false).content,'CONTEXT CLEAR');
  body.messages.unshift(...request('FIRST').messages);
  assert.equal(reply(body,new Map(),false).content,'CONTEXT FOUND');
  const status=request('STATUS');
  status.messages.push(reminder);
  assert.equal(reply(status,new Map(),false).tool_calls[0].function.name,'browser');
  assert.equal(reply({messages:[reminder,{role:'tool',content:'FIXTURE_BLANK'}],tools},new Map(),true).content,'NO FIXTURE MARKER');
});
