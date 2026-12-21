import test from 'node:test';
import assert from 'node:assert/strict';
import {configFor} from '../infra/tenant/live/network.mjs';
const token='e'.repeat(64);
test('dialog preloading keeps the catalogue and delegation out of normal sessions',()=>{
  const c=configFor(token,[],undefined,false,false,true);
  const {entries,defaults}=c.agents;
  assert.deepEqual(c.skills.limits,{maxSkillsInPrompt:0,maxSkillsPromptChars:0});
  assert.equal(defaults.contextInjection,'continuation-skip');
  assert.equal(entries.dialog.contextInjection,'never');
  assert.deepEqual(entries.dialog.tools,{deny:['*']});
  for(const name of ['platform','research','coding','marketing','data']){
    assert.deepEqual(entries[name].tools.allow,['session_status','browser']);
  }
  assert.deepEqual(entries.delegator.tools.allow,['sessions_spawn']);
  assert.deepEqual(c.tools.subagents.tools.deny,['*']);
  assert.equal(defaults.subagents.maxSpawnDepth,1);
  assert.throws(()=>configFor(token,['example.org'],undefined,false,false,true));
  assert.throws(()=>configFor(token,[],undefined,true,false,true));
});
test('search, page extraction and single chat cannot dispatch a subagent',()=>{
  for(const [kind,tool] of [[true,'web_search'],['fetch','web_fetch'],['web','web_search'],[false,'session_status']]){
    const c=configFor(token,[],undefined,kind,!kind);
    assert.equal(c.agents.entries.delegator,undefined);
    assert.deepEqual(c.tools.allow,[tool]);
    assert.equal(c.browser.enabled,false);
    assert.ok(!c.gateway.tools?.allow?.includes('sessions_spawn'));
  }
});
