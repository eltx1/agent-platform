import {createPublicKey,verify} from 'node:crypto';

export const receiptPath='/api/ops/release-receipt';
export const liveReceiptOrigin='https://lordai.net';
const lifeSeconds=30,clockSkewSeconds=5,maxNonces=512;

function encoded(value,bytes){
  if(typeof value!=='string'||value.length!==Math.ceil(bytes*8/6)||!/^[A-Za-z0-9_-]+$/.test(value))return false;
  const b=Buffer.from(value,'base64url');
  return b.length===bytes&&b.toString('base64url')===value;
}
export const receiptMessage=(origin,issued,nonce)=>Buffer.from(
  ['lord-ai-release-receipt-v1','GET',origin,receiptPath,issued,nonce,''].join('\n'));

// Pin one reviewed Ed25519 public key to the production audience. No incoming
// public key, remote key resolution, credentials or new trust at the host.
export function receiptAccess(origin,pin,{now=Date.now}={}){
  if(origin!==liveReceiptOrigin||!encoded(pin,32))return ()=>false;
  let key;
  try{key=createPublicKey({key:{kty:'OKP',crv:'Ed25519',x:pin},format:'jwk'})}catch{return ()=>false}
  const used=new Map();
  return req=>{
    if(req.method!=='GET'||req.url!==receiptPath||req.socket.remoteAddress!=='127.0.0.1'||
       req.headers.host!=='lordai.net'||req.headers['x-forwarded-proto']!=='https')return false;
    const authorization=req.headers.authorization;
    if(typeof authorization!=='string'||authorization.length!==132)return false;
    const fields=/^LordReceipt ([1-9][0-9]{9})\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{86})$/.exec(authorization);
    if(!fields||!encoded(fields[2],16)||!encoded(fields[3],64))return false;
    const [,issued,nonce,signature]=fields;
    const time=Number(issued),clock=Math.floor(now()/1000);
    if(time<clock-lifeSeconds||time>clock+clockSkewSeconds||used.has(nonce))return false;
    if(!verify(null,receiptMessage(origin,issued,nonce),key,Buffer.from(signature,'base64url')))return false;
    for(const [id,expiry] of used)if(expiry<clock)used.delete(id);
    if(used.size>=maxNonces)return false;
    used.set(nonce,time+lifeSeconds);
    return true;
  };
}
