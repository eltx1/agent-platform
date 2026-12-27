import test from 'node:test';
import assert from 'node:assert/strict';
import {bookends,fitEdits,proseTarget,words} from '../lib/word-target.mjs';
import {verifyResult} from '../lib/agent-verification.mjs';

const title='Write an original story in 12 words about the sea. Begin and finish with BLUE SKY.';
const plan={requirements:['Length and story'],json:false,python:false};
const good=JSON.stringify({covered:true,checks:[{id:0,ok:true,quote:'sea'}]});
const sample={title,format:'txt',normalize:s=>s.trim(),raw:'BLUE SKY\nThe sea stirred. A boat sailed.\nBLUE SKY',saved:{plan}};
test('single explicit length, no approximate, repeated, or contextual targets',()=>{
  assert.deepEqual(proseTarget(title),{count:12,marker:'BLUE SKY'});
  assert.equal(proseTarget('اكتب قصة من ١٠٠ كلمة.').count,100);
  assert.equal(proseTarget('Write an original 800-word story about a compass.').count,800);
  assert.deepEqual(proseTarget('اكتب قصة من ۱۰۰ كلمة. ابدأ واختم بعبارة «الفصل ١».'),{count:100,marker:'الفصل ١'});
  for(const other of ['Write an essay about the phrase “in 120 words”.','اكتب قصة عنوانها «في ١٠٠ كلمة»',
    'Write a story in 100 words ± 10','اكتب قصة من ١٠٠ كلمة أو أقل','اكتب قصة في حدود ١٠٠ كلمة']){
    assert.equal(proseTarget(other),undefined,other);
  }
  for(const other of ['Write a story in about 20 words','Write an essay in 100 words or fewer','Write a story in 30 words. Length is flexible.','Write a story in 40 words and finish with 3 words.','Translate the essay in 1900 words.','Write 10 reports in 500 words each','اكتب قصة من حوالي ١٠٠ كلمة'])assert.equal(proseTarget(other),undefined,other);
});
test('a marker cannot be the start or end fragment of a longer word',()=>{
  assert.equal(bookends('BLUE SKYLARK flew to a PALEBLUE SKY','BLUE SKY'),
    'BLUE SKY\n\nBLUE SKYLARK flew to a PALEBLUE SKY\n\nBLUE SKY');
  const arabic='نور البحر، رأيتك وحدي. أين نور البحر؟';
  assert.equal(bookends(arabic,'نور البحر'),arabic);
});
test('overlapping alternatives are choices, never applied together',()=>{
  const source='We sail into the dark sea.';
  const options=[{from:'sail',to:'sail slowly'},{from:'sail into',to:'sail in silence into'}];
  assert.equal(fitEdits(source,options,{count:8}),'We sail in silence into the dark sea.');
  assert.equal(words(fitEdits(source,options,{count:9})),8);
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

test('an editor interruption reports the actual failure and keeps the last valid progress',async()=>{
  for(const [reason,fail] of [['audit_offline',()=>{throw Error('review unavailable')}],
    ['audit_cut',()=>{throw Error('incomplete')}],['audit_format',()=>'{']]){
    let saved;
    const outcome=await verifyResult({...sample,retryReview:true,checkpoint:(_,data)=>{saved=structuredClone(data)},
      ask:async(_,data)=>data.current===10?JSON.stringify({changes:[{from:'boat',to:'fishing boat'}]}):fail()});
    assert.equal(outcome.report.reason,reason);
    assert.equal(outcome.report.evidence.whitespaceWordCount,11);
    assert.equal(outcome.result,undefined);
    assert.equal(saved.raw,sample.raw.replace('boat','fishing boat'));
  }
});

test('batch-length fixtures keep opening and closing phrases, including on review-only resume',async()=>{
  for(const [batch,count] of Object.entries({A:2400,B:1900,C:1400,D:900})){
    const marker='BATCH '+batch;
    const title='Write an original story in '+count+' words about icebergs with a clear opening and ending. Begin and finish with '+marker+'.';
    const raw=marker+'\n'+Array.from({length:count-8},(_,i)=>'fixture'+i).join(' ')+' The ice shifted.\n'+marker;
    const phases=[];
    let saved;
    const interrupted=await verifyResult({...sample,title,raw,retryReview:true,checkpoint:(_,data)=>{saved=structuredClone(data)},
      ask:async(_,data,phase)=>{
        phases.push(phase);
        if(phase==='prose')return JSON.stringify({changes:[{from:'ice',to:'blue ice'}]});
        throw Error('review unavailable');
      }});
    assert.equal(interrupted.report.reason,'audit_offline');
    assert.equal(interrupted.result,undefined);
    assert.equal(saved.raw,raw.replace('The ice','The blue ice'));
    const resumed=await verifyResult({...sample,title,raw:saved.raw,saved,ask:async(_,data,phase)=>{
      phases.push(phase);
      return JSON.stringify({covered:true,checks:[{id:0,ok:true,quote:'The blue ice shifted.'}]});
    }});
    assert.deepEqual(phases,['prose','review','review']);
    assert.equal(resumed.report.evidence.wordTarget,count);
    assert.equal(words(resumed.result),count);
  }
});
