import test from 'node:test';
import assert from 'node:assert/strict';
import {chatOutputBudget} from '../lib/chat-inference.mjs';

test('Chat output budgets use task type and plan without exceeding the operator ceiling',()=>{
  assert.equal(chatOutputBudget({},'Starter',false),4096);
  const env={CHAT_MAX_OUTPUT_TOKENS:'8192',CHAT_STARTER_OUTPUT_TOKENS:'2048',CHAT_PLUS_OUTPUT_TOKENS:'6144',CHAT_STUDIO_OUTPUT_TOKENS:'32768'};
  assert.equal(chatOutputBudget(env,'Starter',true),2048);
  assert.equal(chatOutputBudget(env,'Plus',false),4096);
  assert.equal(chatOutputBudget(env,'Plus',true),6144);
  assert.equal(chatOutputBudget(env,'Studio',true),8192);
  assert.equal(chatOutputBudget({CHAT_MAX_OUTPUT_TOKENS:'1200'},'Studio',false),1200);
});
