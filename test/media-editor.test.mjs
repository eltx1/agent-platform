import test from 'node:test';
import assert from 'node:assert/strict';
import {clipRange,geometry} from '../public/media-editor.js';
test('Studio centers the crop in source coordinates and swaps the geometry on rotation',()=>{
  assert.deepEqual(geometry(1920,1080,1,0),{x:420,y:0,w:1080,h:1080,outW:1080,outH:1080});
  assert.deepEqual(geometry(1920,1080,9/16,1),{x:0,y:0,w:1920,h:1080,outW:1080,outH:1920});
  assert.equal(geometry(8000,4000,0,0).outW,4096);
  assert.throws(()=>geometry(0,1080,1,1));
  assert.throws(()=>geometry(16000,16000,1,0));
  assert.throws(()=>geometry(1080,1920,NaN,0));
});
test('Studio refuses incomplete, long, reversed and out of bounds clips',()=>{
  for(const pair of [['','2'],['-2','2'],[2,1],[0,0.1],[4,65],[41,101]])assert.equal(clipRange(...pair,100),false);
  assert.equal(clipRange(0,1,Infinity),false);
  assert.equal(clipRange('0.5','2',2),true);
  assert.equal(clipRange(4,64,90),true);
});
