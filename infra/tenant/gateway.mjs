import {spawn} from 'node:child_process';

// No published gateway port. Use an internal loopback request with data on
// stdin so task text and the gateway credential cannot enter process arguments.
const client=`
  (async()=>{
    const chunks=[];
    for await(const chunk of process.stdin)chunks.push(chunk);
    const body=Buffer.concat(chunks);
    const url='http://127.0.0.1:18789'+(body.length?'/v1/chat/completions':'/healthz');
    const options=body.length?{method:'POST',body,headers:{
      'Content-Type':'application/json',Authorization:'Bearer '+process.env.OPENCLAW_GATEWAY_TOKEN
    }}:{};
    const response=await fetch(url,{...options,redirect:'error',signal:AbortSignal.timeout(body.length?108000:900)});
    if(!response.ok)throw Error();
    if(!body.length){await response.body?.cancel();process.stdout.write('true');return}
    const answer=(await response.json()).choices?.[0]?.message?.content;
    if(typeof answer!=='string'||!answer.trim()||answer.length>64000)throw Error();
    process.stdout.write(JSON.stringify(answer));
  })().catch(()=>process.exit(1));
`;
export function callGateway(k,body){
  if(!/^[a-f0-9]{64}$/.test(k))throw Error('Invalid workspace');
  const payload=body===undefined?'':JSON.stringify(body);
  return new Promise((resolve,reject)=>{
    const command=spawn('docker',['exec','-i','lord-tenant-'+k,'node','-e',client],{
      stdio:['pipe','pipe','ignore'],timeout:payload?112000:3500,
      env:{HOME:process.env.HOME,PATH:process.env.PATH,DOCKER_HOST:process.env.DOCKER_HOST}});
    const chunks=[];
    let size=0;
    const fail=()=>{command.kill();reject(Error('Gateway unavailable'))};
    command.once('error',fail);
    command.stdin.once('error',fail);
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
    command.stdin.end(payload);
  });
}
