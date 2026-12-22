// The application signature is still mandatory. Access credentials are optional
// and belong only to the production receipt request, never to GitHub or redirects.
import {liveReceiptOrigin,receiptPath} from '../lib/release-receipt.mjs';
import {confirmPromotedRelease,receiptSigner} from '../infra/check-release-receipt.mjs';
import {interfaceDigest,interfaceFiles} from '../lib/interface-delivery.mjs';
import {appendFileSync,readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';

export function edgeTransport(env,send=fetch){
  const {LORD_CF_ACCESS_CLIENT_ID:id,LORD_CF_ACCESS_CLIENT_SECRET:secret}=env;
  const valid=v=>typeof v==='string'&&/^[!-~]{1,512}$/.test(v);
  if((id||secret)&&(!valid(id)||!valid(secret)))throw Error('Incomplete Cloudflare Access configuration.');
  return async(url,options)=>{
    if(url!==liveReceiptOrigin+receiptPath)return send(url,options);
    const headers={...options.headers};
    if(id){
      headers['CF-Access-Client-Id']=id;
      headers['CF-Access-Client-Secret']=secret;
    }
    const response=await send(url,{...options,redirect:'manual',headers});
    const challenge=response.headers.get('cf-mitigated')==='challenge';
    const redirected=response.status>=300&&response.status<400;
    if(challenge||redirected||[401,403].includes(response.status)){
      const ray=response.headers.get('cf-ray')||'';
      const message=challenge?'Cloudflare challenged the monitor.':
        redirected?'Receipt redirected. Check Access policy.':'Production denied the monitor.';
      const failure=Error(message);
      if(/^[a-f0-9]{16,32}(?:-[A-Z]{3})?$/i.test(ray))failure.ray=ray;
      throw failure;
    }
    return response;
  };
}

// The workflow executes trusted main. It may be ahead of the promoted build,
// including on manual runs. Fetch only data at the validated, immutable SHA.
async function promotedDigest(sha,env,send){
  if(env.GITHUB_SHA===sha)
    return interfaceDigest(name=>readFileSync(new URL('../public/'+name,import.meta.url)));
  const files=new Map();
  for(const name of interfaceFiles){
    const url='https://api.github.com/repos/eltx1/agent-platform/contents/public/'+name+'?ref='+sha;
    const response=await send(url,{
      headers:{Authorization:'Bearer '+env.REPO_READ_TOKEN,Accept:'application/vnd.github.raw+json'},
      redirect:'error',cache:'no-store',signal:AbortSignal.timeout(9000)
    });
    if(response.status!==200)throw Error('The promoted interface files are unavailable.');
    files.set(name,Buffer.from(await response.arrayBuffer()));
  }
  return interfaceDigest(name=>files.get(name));
}

const safe=new Set([
  'This run no longer matches the promoted revision.',
  'The promoted revision changed during this check.',
  'The promoted revision is not yet confirmed on both running services.',
  'Incomplete Cloudflare Access configuration.',
  'Cloudflare challenged the monitor.',
  'Receipt redirected. Check Access policy.',
  'Production denied the monitor.',
  'The promoted interface files are unavailable.',
  'The running interface does not match the reviewed files.'
]);
export async function monitor(env,send=fetch){
  const deliver=edgeTransport(env,send);
  let observed;
  const transport=async(url,options)=>{
    const response=await deliver(url,options);
    if(url===liveReceiptOrigin+receiptPath)observed=response.headers.get('x-lord-interface');
    return response;
  };
  await confirmPromotedRelease({gitToken:env.REPO_READ_TOKEN,trigger:env.TRIGGER_REVISION,
    authorize:receiptSigner(env.RELEASE_RECEIPT_SIGNING_KEY),transport,
    async verifyInterface(sha){
      if(!observed||observed!==await promotedDigest(sha,env,send))
        throw Error('The running interface does not match the reviewed files.');
    }});
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  let summary;
  try{
    await monitor(process.env);
    summary='Production verified. The web, worker, interface files and localized entry points match the promoted commit.';
    console.log(summary);
  }catch(error){
    const reason=safe.has(error.message)?error.message:'The private production receipt is unavailable.';
    const ray=error.ray?' Cloudflare Ray ID '+error.ray+'.':'';
    summary='Production unconfirmed. '+reason+ray+' Inspect Admin → Operations for the running revisions.';
    console.error('::error::'+summary);
    process.exitCode=1;
  }
  if(process.env.GITHUB_STEP_SUMMARY)appendFileSync(process.env.GITHUB_STEP_SUMMARY,summary+'\n');
}
