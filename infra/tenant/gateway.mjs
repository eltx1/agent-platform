import {spawn} from 'node:child_process';

// No published gateway port. Use an internal loopback request with data on
// stdin so task text and the gateway credential cannot enter process arguments.
const client=`
  (async()=>{
    if(process.argv[1]==='health'){
      const response=await fetch('http://127.0.0.1:18789/healthz',{redirect:'error',signal:AbortSignal.timeout(1200)});
      if(!response.ok)throw Error();
      await response.text();
      console.log('true');
      return;
    }
    const chunks=[];
    for await(const chunk of process.stdin)chunks.push(chunk);
    const body=Buffer.concat(chunks);
    if(!body.length)throw Error();
    const url='http://127.0.0.1:18789/v1/chat/completions';
    const options={method:'POST',body,headers:{
      'Content-Type':'application/json',Authorization:'Bearer '+process.env.OPENCLAW_GATEWAY_TOKEN
    }};
    // Include browser startup, the human decision and subsequent tool turns.
    const response=await fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(198000)});
    if(!response.ok)throw Error();
    const answer=(await response.json()).choices?.[0]?.message?.content;
    if(typeof answer!=='string'||!answer.trim()||answer.length>64000)throw Error();
    process.stdout.write(JSON.stringify(answer));
  })().catch(()=>process.exit(1));
`;
export function callGateway(k,body){
  if(!/^[a-f0-9]{64}$/.test(k))throw Error('Invalid workspace');
  const payload=body===undefined?'':JSON.stringify(body);
  return new Promise((resolve,reject)=>{
    const command=spawn('docker',['exec',...(payload?['-i']:[]),'lord-tenant-'+k,'node','-e',client,payload?'task':'health'],{
      stdio:[payload?'pipe':'ignore','pipe','ignore'],timeout:payload?202000:3500,
      env:{HOME:process.env.HOME,PATH:process.env.PATH,DOCKER_HOST:process.env.DOCKER_HOST}});
    const chunks=[];
    let size=0;
    const fail=()=>{command.kill();reject(Error('Gateway unavailable'))};
    command.once('error',fail);
    command.stdin?.once('error',fail);
    command.stdout.once('error',fail);
    command.stdout.on('data',chunk=>{
      size+=chunk.length;
      if(size>400000)return fail();
      chunks.push(chunk);
    });
    command.once('close',code=>{
      if(code!==0)return fail();
      try{
        const result=JSON.parse(Buffer.concat(chunks).toString());
        if(!payload?result!==true:typeof result!=='string'||!result.trim()||result.length>64000)return fail();
        resolve(result);
      }catch{fail()}
    });
    command.stdin?.end(payload);
  });
}

export async function waitForGateway(k){
  const deadline=performance.now()+60000;
  while(performance.now()<deadline){
    try{if(await callGateway(k))return {complete:body=>callGateway(k,body)}}catch{}
    await new Promise(resolve=>setTimeout(resolve,750));
  }
  throw Error('Gateway unavailable');
}
