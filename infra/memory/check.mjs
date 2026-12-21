// Run as the web process user from the deployed web release. Synthetic
// in-memory cards exercise both directions without reading the production DB.
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';

const {workspace}=await import(pathToFileURL(resolve('lib/lord-workspace.mjs')));
const db=new DatabaseSync(':memory:');
db.exec("CREATE TABLE users(id TEXT PRIMARY KEY); INSERT INTO users VALUES('a'),('b');CREATE TABLE work(id TEXT PRIMARY KEY)");
const w=workspace(db,{canUse:()=>true});
const notes=['The pilot landed the airplane safely at the airport','الطبيب وصف للمريض دواء بعد الفحص',
  'The chef bakes bread in the oven','My favorite hobby is hiking in the mountains','The annual holiday begins in May'];
for(const [i,body] of notes.entries())w.action('a',{action:'save',kind:'memory',category:'decision',enabled:true,name:'Note '+i,body});
const test=['الطيران والمطار','A physician prescribing medicine','خبز المخبوزات في المطبخ','What outdoor sport do I love?','vacation dates'];
for(const [i,query] of test.entries()){
  const input={action:'search',kind:'memory',query};
  const out=await w.action('a',input);
  assert.equal(out.method,'hybrid');
  assert.equal(out.items[0]?.match,'vector');
  assert.equal(out.items[0]?.name,'Note '+i);
  assert.deepEqual((await w.action('b',input)).items,[]);
}
const unrelated=await w.action('a',{action:'search',kind:'memory',query:'weather in Nairobi'});
assert.equal(unrelated.method,'hybrid');
assert.deepEqual(unrelated.items,[]);
db.close();
console.log('Local memory passed five paraphrases, a negative control and separate-account checks');
