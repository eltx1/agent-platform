// Optional monitor client. No credentials are stored here; inject the token
// from an approved secret store on stdin. Never put it in an URL or argument.
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

const endpoint='https://lordai.net/api/ops/release-receipt';
const revision=s=>typeof s==='string'&&s.length===40&&/^[a-f0-9]+$/.test(s);
export async function checkRelease(expected,token,{transport=fetch}={}){
  if(!revision(expected)||!/^[A-Za-z0-9_-]{43}$/.test(token)||token.length!==43||
     Buffer.from(token,'base64url').toString('base64url')!==token)throw Error('Invalid expected SHA or receipt token');
  const response=await transport(endpoint,{headers:{Authorization:'Bearer '+token,Accept:'application/json'},
    redirect:'error',cache:'no-store',signal:AbortSignal.timeout(5000)});
  if(!response.ok)throw Error('Receipt unavailable (HTTP '+response.status+')');
  const {web,worker,aligned}=await response.json();
  if((web!==null&&!revision(web))||(worker!==null&&!revision(worker))||
     (worker===null?aligned!==null:aligned!==(web===worker))||(web===null&&worker!==null))
    throw Error('Invalid release receipt');
  return {verified:aligned===true&&web===expected&&worker===expected,web,worker,aligned};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const token=readFileSync(0,'utf8').trim();
    const result=await checkRelease(process.argv[2],token);
    console.log(JSON.stringify(result));
    process.exitCode=result.verified?0:1;
  }catch{
    console.error('Release receipt unavailable or invalid');
    process.exitCode=2;
  }
}
