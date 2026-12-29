import test from 'node:test';
import assert from 'node:assert/strict';
import {arabicReading} from '../lib/arabic-voice.mjs';
import {transformFile} from '../lib/transform.mjs';

test('speech retains the signs and meaning of Arabic numbers without guessing dates',()=>{
  assert.equal(arabicReading('صافي الربح **−١٬٢٣٤٫٥٠** جنيه، الهامش ۳۱٪'),
    'صافي الربح سالب 1234.50 جنيه، الهامش 31 في المائة');
  assert.equal(arabicReading('٨٠٠ − ٥٦٠ = ٢٤٠'),'800 ناقص 560 يساوي 240');
  assert.equal(arabicReading('٦×٢÷٤+١ = ٤'),'6 في 2 على 4 زائد 1 يساوي 4');
  assert.equal(arabicReading('(-2.5%)، 2026-12-28 و 1,50'),'(سالب 2.5 في المائة)، 2026-12-28 و 1,50');
  assert.equal(arabicReading('١٬٢٣ و ٣٬٤٥٦٬٧٨٩'),'1٬23 و 3456789');
  assert.equal(arabicReading('[[x]]'),'  x  ');
});

test('Arabic WAV creation checks both original and expanded length before synthesis',async()=>{
  for(const body of ['ا'.repeat(1801),'١٪ '.repeat(500)]){
    await assert.rejects(transformFile({body,format:'wav',language:'ar'},'test'),{status:413,code:'too_large'});
  }
});
