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

test('optional history is byte bounded, preserves whole recent pairs and skips retrieval when full',async()=>{
 const {chatHistory}=await import('../lib/chat-inference.mjs');
 const entries=[['discard','prior'],['س','ن'],['a','b']].map(([title,result])=>({title,result,mode:'reply'}));
 const read=n=>entries.slice(-n),pair=({title,result})=>[title,result];
 const apply=(chatTurns,chatContextBytes)=>chatHistory({chatTurns,chatContextBytes},'م',read,pair).map(x=>x.content);
 assert.deepEqual(apply(3,8),['س','ن','a','b']);
 assert.deepEqual(apply(3,7),['a','b']);
 assert.deepEqual(apply(1,40),['a','b']);
 for(const [chatTurns,chatContextBytes] of [[0,300],[10,2]])assert.deepEqual(chatHistory({chatTurns,chatContextBytes},'م',assert.fail,assert.fail),[]);
});
