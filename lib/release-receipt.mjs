import {createHash,timingSafeEqual} from 'node:crypto';

export const receiptPath='/api/ops/release-receipt';

// Scope an optional machine credential to this single read-only route.
// The protected origin receives only the digest at startup.
export function receiptAccess(origin,digest){
  const target=new URL(origin);
  if(target.protocol!=='https:'||typeof digest!=='string'||digest.length!==64||!/^[a-f0-9]{64}$/.test(digest))return ()=>false;
  const expected=Buffer.from(digest,'hex');
  return req=>{
    if(req.method!=='GET'||req.url!==receiptPath||req.socket.remoteAddress!=='127.0.0.1'||
       req.headers.host!==target.host||req.headers['x-forwarded-proto']!=='https')return false;
    const authorization=req.headers.authorization;
    if(typeof authorization!=='string')return false;
    const token=/^Bearer ([A-Za-z0-9_-]{43})$/.exec(authorization)?.[1];
    if(!token||Buffer.from(token,'base64url').toString('base64url')!==token)return false;
    return timingSafeEqual(expected,createHash('sha256').update(token).digest());
  };
}
