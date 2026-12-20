// Disposable-container integration check. No production credentials.
import assert from 'node:assert/strict';
import {openPipe} from './gateway.mjs';
export async function verifyTalk(key){
  const p=openPipe(key,true);
  const check=async(op,fields={})=>{
    console.log('Talk fixture',op);
    const result=await p.command({op,...fields});
    assert.equal(result.ok,true);
    if(fields.text)assert.equal(result.text,fields.text);
    return result;
  };
  try{
    await check('open',{agent:'main',language:'ar'});
    await check('audio',{audio:Buffer.alloc(4800).toString('base64')});
    await check('user',{text:'صباح الخير'});
    await check('delta',{text:'أهلا بيك'});
    const loud=Buffer.alloc(9600);
    for(let i=0;i<4800;i++)loud.writeInt16LE(Math.round(8000*Math.sin(i*0.12)),2*i);
    assert.equal((await check('audio',{audio:loud.toString('base64')})).interrupted,true);
    await check('end');
    await check('user',{text:'How are you?'});
    await check('delta',{text:'Good.'});
    await check('end');await check('close');
    console.log('PASS real OpenClaw Talk relay, device speech, barge-in and close');
  }finally{p.stop()}
}
