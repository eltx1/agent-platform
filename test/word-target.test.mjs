import test from 'node:test';
import assert from 'node:assert/strict';
import {fitEdits,proseTarget,words} from '../lib/word-target.mjs';
import {verifyResult} from '../lib/agent-verification.mjs';

const title='Write an original story in 12 words about the sea. Begin and finish with BLUE SKY.';
const plan={requirements:['Length and story'],json:false,python:false};
const good=JSON.stringify({covered:true,checks:[{id:0,ok:true,quote:'sea'}]});
const sample={title,format:'txt',normalize:s=>s.trim(),raw:'BLUE SKY\nThe sea stirred. A boat sailed.\nBLUE SKY',saved:{plan}};
test('single explicit length, no approximate, repeated, or contextual targets',()=>{
  assert.deepEqual(proseTarget(title),{count:12,marker:'BLUE SKY'});
  assert.equal(proseTarget('اكتب قصة من ١٠٠ كلمة.').count,100);
  for(const other of ['Write a story in about 20 words','Write an essay in 100 words or fewer','Write a story in 30 words. Length is flexible.','Write a story in 40 words and finish with 3 words.','Translate the essay in 1900 words.','Write 10 reports in 500 words each','اكتب قصة من حوالي ١٠٠ كلمة'])assert.equal(proseTarget(other),undefined);
});
test('word fitting does not clip, pad, overlap edits or change bookends',()=>{
  const target=proseTarget(title);
  const edits=[{from:'SKY',to:'a new color'},{from:'The sea',to:'The blue sea'},
    {from:'sea stirred.',to:'sea stirred and sighed.'},{from:'sailed.',to:'sailed home.'}];
  const text=fitEdits(sample.raw,edits,target);
  assert.equal(words(text),12);
  assert.equal(text,'BLUE SKY\nThe blue sea stirred. A boat sailed home.\nBLUE SKY');
  assert.equal(fitEdits(text,[{from:'blue sea',to:'sea'}],{...target,count:11}).includes('blue sea'),false);
  assert.equal(fitEdits(sample.raw,[{from:'se',to:'the cold sea'}],target),sample.raw);
});
test('resume edits only the draft, saves exact revision and separately audits final deliverable',async()=>{
  const phases=[],points=[];
  const r=await verifyResult({...sample,checkpoint:(stage,data)=>points.push([stage,data]),ask:async(sys,request,phase)=>{
    phases.push(phase);
    if(phase==='prose')return JSON.stringify({changes:[{from:'boat sailed.',to:'boat slowly sailed east.'}]});
    assert.equal(request.evidence.whitespaceWordCount,12);
    assert.equal(request.evidence.wordTarget,12);
    return good;
  }});
  assert.equal(r.report.passed,true);
  assert.equal(words(r.result),12);
  assert.deepEqual(phases,['prose','review']);
  assert.equal(points[0][0],'repair');
  const replay=await verifyResult({...sample,raw:r.result,saved:points[0][1],ask:async(_,__,phase)=>{assert.equal(phase,'review');return good}});
  assert.equal(replay.report.passed,true);
});
test('incorrect count cannot be waved through by a reviewer, wrong semantic verdict still fails',async()=>{
  let calls=0;
  const result=await verifyResult({...sample,ask:async()=>{calls++;return good}});
  assert.equal(result.report.reason,'word_count');
  assert.equal(result.report.passed,false);
  assert.equal(calls,2);
  const r=await verifyResult({...sample,raw:sample.raw.replace('sea','great deep sea'),ask:async()=>JSON.stringify({covered:true,checks:[{id:0,ok:false,quote:''}],edits:[]})});
  assert.equal(r.report.passed,false);
});
