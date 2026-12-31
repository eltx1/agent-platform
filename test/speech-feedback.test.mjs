import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {randomUUID} from 'node:crypto';
import {voiceMeasurements,speechFeedbackMetrics,samplePhrases} from '../public/voice.js';
import {setupSpeechFeedback,shareSpeechFeedback,reportedVoice} from '../lib/speech-feedback.mjs';
import {acceptanceEvidence} from '../lib/acceptance-evidence.mjs';

const day=86400000,now=21111*day-1000;
function setup(t){
  const db=new DatabaseSync(':memory:');
  t.after(()=>db.close());
  setupSpeechFeedback(db,now);
  return db;
}
function summary(client={navigator:{userAgent:'Android private-name'}}){
  const meter=voiceMeasurements('ar-EG',client);
  meter.note({action:'listen',index:0,elapsed:520,heard:samplePhrases('ar-EG')[0]});
  meter.note({action:'listen',index:1,elapsed:600,error:'private-error'});
  meter.note({action:'speak',index:0,elapsed:80});
  meter.ratePlayback(0,false,'clear');
  meter.note({action:'speak',index:0,elapsed:300,server:true});
  meter.ratePlayback(0,true,'silent');
  return {version:2,locale:'ar-EG',day:Math.floor(now/day),approved:true,nonce:randomUUID(),
    ...speechFeedbackMetrics(meter.report(),client)};
}

test('Egyptian speech shares only counts, coarse routes and durations, never words or a fingerprint',()=>{
  const hook={postMessage(){}};
  for(const [client,route] of [
    [{LordSpeech:hook},'android-bridge'],[{webkit:{messageHandlers:{LordSpeech:hook}}},'ios-bridge'],
    [{navigator:{userAgent:'Android private-name'}},'android-web'],[{navigator:{userAgent:'iPhone'}},'ios-web'],
    [{navigator:{userAgent:'Macintosh',maxTouchPoints:5}},'ios-web'],[{},'browser']
  ]){
    const payload=summary(client);
    assert.equal(payload.route,route);
    assert.deepEqual(payload.metrics,{mic:2,heard:1,listenMs:1120,words:5,errors:0,phrases:1,
      device:1,devicePlayed:1,deviceRated:1,deviceClear:1,deviceMs:80,
      server:1,serverPlayed:1,serverRated:1,serverClear:0,serverMs:300});
    assert.doesNotMatch(JSON.stringify(payload),/private|userAgent|النهارده|capabilities|checks|audio|transcript/);
  }
  const meter=voiceMeasurements('en-US',{});
  meter.note({action:'speak',index:0,elapsed:100});
  assert.equal(speechFeedbackMetrics(meter.report(),{}),undefined);
});

test('lost acknowledgement across UTC midnight is idempotent, altered replays fail and physical proof stays absent',t=>{
  const db=setup(t),p=summary();
  assert.equal(reportedVoice(db,now)['android-web'],null);
  assert.deepEqual(shareSpeechFeedback(db,p,now),{ok:true});
  assert.deepEqual(shareSpeechFeedback(db,p,now+2000),{ok:true});
  assert.throws(()=>shareSpeechFeedback(db,{...p,route:'ios-web'},now+2000),{status:409});
  const q=summary();
  q.metrics.errors=8; // Insertions can make WER exceed 100%.
  shareSpeechFeedback(db,q,now);
  shareSpeechFeedback(db,summary({}),now+2000);
  db.exec('PRAGMA query_only=ON');
  const view=acceptanceEvidence(db,now+2000);
  assert.equal(view.physicalVoice,null);
  assert.equal(view.reportedVoice.browser.reports,1);
  assert.equal(view.reportedVoice['ios-web'],null);
  const row=view.reportedVoice['android-web'];
  assert.equal(row.reports,2);
  assert.equal(row.errors,8);
  assert.equal(row.heard,2);
  assert.equal(row.deviceClear,2);
  assert.equal(row.serverClear,0);
  for(const data of [view,db.prepare('SELECT * FROM speech_dedupe').all()]){
    assert(!JSON.stringify(data).includes(p.nonce));
    assert.doesNotMatch(JSON.stringify(data),/private|userAgent|النهارده|transcript|audio/);
  }
  assert.equal(reportedVoice(db,now+7*day)['android-web'],null);
  db.exec('PRAGMA query_only=OFF');
  setupSpeechFeedback(db,now+8*day);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM speech_dedupe').get().n,0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM speech_totals').get().n,0);
});

test('malformed, oversized or unapproved reports leave no traces',t=>{
  const db=setup(t),p=summary();
  for(const patch of [{locale:'en-US'},{approved:false},{approved:1},{version:1},{route:'__proto__'},
    {nonce:'person'},{day:p.day-2},{day:p.day+2},{user:'test'},{audio:''},{metrics:null},
    ...[{rawText:''},{mic:257},{heard:3},{heard:0},{phrases:2},{words:0},{words:101},{errors:1001},
      {listenMs:600001},{devicePlayed:2},{serverRated:2},{serverClear:2},{deviceMs:-1},{serverMs:0.5},
      {device:'1'},Object.fromEntries(Object.keys(p.metrics).map(k=>[k,0]))].map(m=>({metrics:{...p.metrics,...m}}))]){
    assert.throws(()=>shareSpeechFeedback(db,{...p,...patch},now),{status:400});
  }
  assert.equal(db.prepare('SELECT COUNT(*) n FROM speech_dedupe').get().n,0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM speech_totals').get().n,0);
});

test('failed aggregate and replay ticket roll back together',t=>{
  const db=setup(t),p=summary();
  db.exec("CREATE TRIGGER fail BEFORE INSERT ON speech_totals BEGIN SELECT RAISE(ABORT,'failed'); END;");
  assert.throws(()=>shareSpeechFeedback(db,p,now),/failed/);
  db.exec('DROP TRIGGER fail');
  shareSpeechFeedback(db,p,now);
  assert.equal(reportedVoice(db,now)['android-web'].reports,1);
});
