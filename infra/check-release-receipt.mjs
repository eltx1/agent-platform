// Optional monitor client. Inject the private signing key from an approved
// secret store on stdin. Never put it in an URL, repository or argument.
import {readFileSync} from 'node:fs';
import {createPrivateKey,randomBytes,sign} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {liveReceiptOrigin,receiptPath,receiptMessage} from '../lib/release-receipt.mjs';
import {safeReadiness} from '../lib/release-readiness.mjs';

const endpoint=liveReceiptOrigin+receiptPath;
const revision=s=>typeof s==='string'&&s.length===40&&/^[a-f0-9]+$/.test(s);

export function receiptSigner(encoded){
  if(typeof encoded!=='string'||encoded.length>200||!/^[A-Za-z0-9_-]+$/.test(encoded))throw Error('Invalid receipt signing key');
  const der=Buffer.from(encoded,'base64url');
  if(der.toString('base64url')!==encoded)throw Error('Invalid receipt signing key');
  const key=createPrivateKey({key:der,type:'pkcs8',format:'der'});
  if(key.asymmetricKeyType!=='ed25519')throw Error('Invalid receipt signing key');
  return ()=>{
    const issued=Math.floor(Date.now()/1000).toString();
    const nonce=randomBytes(16).toString('base64url');
    const signature=sign(null,receiptMessage(liveReceiptOrigin,issued,nonce),key).toString('base64url');
    return 'LordReceipt '+[issued,nonce,signature].join('.');
  };
}
async function readReceipt(expected,authorize,transport){
  if(!revision(expected)||typeof authorize!=='function')throw Error('Invalid expected SHA or receipt signer');
  const response=await transport(endpoint,{headers:{Authorization:authorize(),Accept:'application/json'},
    redirect:'error',cache:'no-store',signal:AbortSignal.timeout(9000)});
  if(response.headers.get('cf-mitigated')==='challenge')throw Error('Receipt blocked by Cloudflare challenge');
  if(!response.ok)throw Error('Receipt unavailable (HTTP '+response.status+')');
  if(!/^application\/json\b/i.test(response.headers.get('content-type')||'')||
      !/(?:^|,)\s*no-store\b/i.test(response.headers.get('cache-control')||''))throw Error('Missing receipt headers');
  const {web,worker,aligned,creative,readiness}=await response.json();
  if((web!==null&&!revision(web))||(worker!==null&&!revision(worker))||
     (worker===null?aligned!==null:aligned!==(web===worker))||(web===null&&worker!==null))
    throw Error('Invalid release receipt');
  const verified=aligned===true&&web===expected&&worker===expected;
  return {build:{verified,web,worker,aligned},creative:verified&&creative,readiness:verified?safeReadiness(readiness):undefined};
}
function report({creative,readiness}){
  const flag=value=>value===true?'yes':'no';
  if(creative)console.log('Media readiness · engine '+flag(creative.engine)+' · image route '+flag(creative.image)+' · video route '+flag(creative.video));
  if(!readiness)return;
  const r=readiness.routing;
  if(r)console.log('Routing readiness · primary '+r.primary+' · chat '+flag(r.chat)+' · agent '+flag(r.agent)+
    ' · secondary '+r.secondary+' · chat '+flag(r.secondaryChat)+' · agent '+flag(r.secondaryAgent)+
    ' · qualification '+r.passed+'/'+r.trials);
  else console.log('Routing readiness · unavailable');
  console.log('Evidence readiness · backfill scan '+readiness.backfill+' · latency samples '+(readiness.latency?'present':'absent'));
}
export async function checkRelease(expected,authorize,{transport=fetch}={}){
  const receipt=await readReceipt(expected,authorize,transport);
  if(receipt.build.verified)report(receipt);
  return receipt.build;
}

// Only CI calls this. Read the trusted ref before and after the receipt, and
// never turn a receipt for one release into success for a superseding release.
export async function confirmPromotedRelease({gitToken,trigger='',authorize,transport=fetch,pause=delay,verifyInterface}){
  if(!gitToken||typeof authorize!=='function')throw Error('Monitoring credential is unavailable.');
  if(trigger&&!revision(trigger))throw Error('Invalid triggering revision.');
  async function staging(){
    const r=await transport('https://api.github.com/repos/eltx1/agent-platform/git/ref/heads/release/staging',{
      headers:{Authorization:'Bearer '+gitToken,Accept:'application/json'},redirect:'error',
      cache:'no-store',signal:AbortSignal.timeout(9000)
    });
    if(!r.ok)throw Error('The GitHub staging ref is unavailable.');
    const expected=(await r.json())?.object?.sha;
    if(!revision(expected))throw Error('The GitHub staging ref is unavailable.');
    return expected;
  }
  const expected=await staging();
  if(trigger&&trigger!==expected)throw Error('This run no longer matches the promoted revision.');
  const progressDeadline=Date.now()+340000;
  let waited=false,followed=false;
  for(let i=0;i<16;i++){
    let receipt=await readReceipt(expected,authorize,transport);
    if(receipt.build.verified&&receipt.readiness?.retry&&!waited){
      // Give one newly started evaluator a chance to publish. Keep a single
      // retry budget across deployment churn. Sign every probe separately.
      waited=true;
      const deadline=Date.now()+95000;
      for(const delay of [15000,30000,45000]){
        const interval=Math.min(delay,deadline-Date.now()-9000);
        if(interval<=0)break;
        await pause(interval);
        receipt=await readReceipt(expected,authorize,transport);
        if(!receipt.build.verified||!receipt.readiness?.retry)break;
      }
    }
    if(receipt.build.verified&&receipt.readiness?.follow&&!followed){
      // A single progress observation for a newly started rollout. Reserve
      // time for the mandatory interface and promotion checks in the CI job.
      followed=true;
      const remaining=Math.min(60000,progressDeadline-Date.now());
      if(remaining>=15000){
        const {secondary,passed,trials}=receipt.readiness.routing;
        console.log('Qualification progress · '+secondary+' · '+passed+'/'+trials);
        await pause(remaining);
        receipt=await readReceipt(expected,authorize,transport);
      }
    }
    if(receipt.build.verified){
      if(verifyInterface)await verifyInterface(expected);
      if(await staging()!==expected)throw Error('The promoted revision changed during this check.');
      report(receipt);
      return;
    }
    if(i<15)await pause(15000);
  }
  throw Error('The promoted revision is not yet confirmed on both running services.');
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const authorize=receiptSigner(readFileSync(0,'utf8').trim());
    const result=await checkRelease(process.argv[2],authorize);
    console.log(JSON.stringify(result));
    process.exitCode=result.verified?0:1;
  }catch{
    console.error('Release receipt unavailable or invalid');
    process.exitCode=2;
  }
}
