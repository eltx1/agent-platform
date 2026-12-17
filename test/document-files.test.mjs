import {test} from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {chatFiles} from '../lib/chat-files.mjs';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {gunzipSync} from 'node:zlib';
test('images are explicit, bounded, hashed with the turn, and excluded from stored extracts',()=>{
  const db=new DatabaseSync(':memory:');
  db.exec('CREATE TABLE work(id TEXT PRIMARY KEY); INSERT INTO work VALUES(1)');
  const files=chatFiles(db);
  const jpeg='data:image/jpeg;base64,'+Buffer.from('ffd8ff'+'00'.repeat(100)+'ffd9','hex').toString('base64');
  const image={name:'picture.jpg.txt',content:'[Image 1]',images:[jpeg]};
  assert.throws(()=>files.parse(image),/invalid_file/);
  assert.throws(()=>files.parse({...image,images:['https://example.org/abc']},true),/invalid_file/);
  assert.throws(()=>files.parse({...image,images:[jpeg,jpeg,jpeg,jpeg]},true),/invalid_file/);
  const out=files.parse(image,true);
  files.reserve('m','key',out);files.save('1',out);
  assert.equal(files.matches('m','key',{...out,images:[]}),false);
  assert.equal(db.prepare('SELECT content FROM chat_files').get().content,'[Image 1]');
});
test('same-origin PDF modules match the fixed PDF.js distribution',()=>{
  for(const [name,hash] of [['pdf','2221020ea508479dcc1221f36f2731656339230097c69ba1f78802832c0ad685'],['pdf.worker','51a2fd1ea47f1a9b0814e65e0c336c739c54957795ee774e8f93cb81e8028dd1']]){
    const script=gunzipSync(readFileSync('public/vendor/'+name+'.min.mjs.gz'));
    assert.equal(createHash('sha256').update(script).digest('hex'),hash);
  }
});
