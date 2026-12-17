// The host relay has the linked tool result. The broker has the task ID and
// the exclusive runtime lock. Neither the model nor the UI selects close IDs.
import {createHash} from 'node:crypto';
import http from 'node:http';
import {join} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {keyOf} from './pool.mjs';

const execute=promisify(execFile);
export function claimTabs(owner,taskId,socketPath=join(process.env.LORD_RUNTIME_DIR,'../bridge/model.sock')){
  const key=createHash('sha256').update('lord-task-tabs/1\n'+owner+'\n'+taskId).digest('hex');
  return new Promise((resolve,reject)=>{
    const fail=()=>reject(Error('Browser receipts unavailable'));
    const req=http.request({socketPath,agent:false,method:'POST',path:'/_broker/task-tabs',signal:AbortSignal.timeout(1000),
      headers:{'x-lord-claim':key,'content-length':'0'},maxHeaderSize:4096},res=>{
      let raw='';
      res.on('error',fail);
      if(res.statusCode!==200||res.headers['content-type']!=='application/json'){res.destroy();return fail()}
      res.on('data',chunk=>{
        raw+=chunk;
        if(raw.length>4096){res.destroy();fail()}
      });
      res.once('end',()=>{
        try{
          const ids=JSON.parse(raw);
          if(!Array.isArray(ids)||ids.length>64||ids.some(id=>typeof id!=='string'||!/^[a-f0-9]{32}$/i.test(id)))return fail();
          resolve(ids);
        }catch{fail()}
      });
    });
    req.on('error',fail).end();
  });
}

// Serialized into the owner's agent container. Query only the pinned
// OpenClaw browser tool on loopback. Its "tabs" action never starts Chromium.
// Tab URLs, titles, aliases and gateway credentials stay in the container.
export async function closeNativeTabs({agentId,user,targets},transport=fetch,token=process.env.OPENCLAW_GATEWAY_TOKEN){
  if(!token||!['platform','research','coding','marketing','data'].includes(agentId)||
      typeof user!=='string'||!/^[a-f0-9]{64}$/.test(user)||!Array.isArray(targets)||!targets.length||targets.length>64||
      targets.some(id=>typeof id!=='string'||!/^[a-f0-9]{32}$/i.test(id)))throw Error();
  const sessionKey='agent:'+agentId+':openai-user:'+user;
  const signal=AbortSignal.timeout(5000);
  async function browser(targetId){
    const args={target:'host',profile:'openclaw',...(targetId?{action:'close',targetId}:{action:'tabs'})};
    const response=await transport('http://127.0.0.1:18789/tools/invoke',{
      method:'POST',redirect:'error',signal,headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
      body:JSON.stringify({tool:'browser',args,agentId,sessionKey})});
    if(!response.ok)throw Error();
    const chunks=[];let size=0;
    for await(const part of response.body){
      if((size+=part.length)>1048576)throw Error();
      chunks.push(part);
    }
    const report=JSON.parse(Buffer.concat(chunks));
    if(report?.ok!==true||report.result?.isError||!report.result?.details)throw Error();
    return report.result.details;
  }
  async function list(retry=true){
    const {running,tabs}=await browser();
    if(typeof running!=='boolean'||!Array.isArray(tabs)||tabs.length>256||(!running&&tabs.length))throw Error();
    // v2026.12.6 can report stopped after one 300ms CDP probe. Mirror the
    // native mutation guard's one 250ms retry for this read, within our budget.
    if(!running&&retry){
      await new Promise(resolve=>setTimeout(resolve,250));
      signal.throwIfAborted();
      return list(false);
    }
    return tabs;
  }
  const tabs=await list(),closed=new Set();
  for(const id of new Set(targets)){
    // OpenClaw resolves friendly IDs and prefixes too. Require exactly one
    // matching raw page and reject cross-namespace collisions and stale IDs.
    const matches=tabs.filter(tab=>[tab.targetId,tab.label,tab.tabId,tab.suggestedTargetId].includes(id));
    if(matches.length!==1||matches[0].targetId!==id||matches[0].type!=='page')continue;
    try{
      const result=await browser(id);
      if(result.ok===true&&(!result.targetId||result.targetId===id))closed.add(id);
    }catch{/* Another page may still be reachable. Never fall back to the active tab. */}
  }
  const owned=t=>targets.includes(t.targetId);
  if(tabs.some(owned)&&(await list()).some(owned))throw Error();
  return closed.size;
}

const client=`(async()=>{
  const chunks=[];for await(const part of process.stdin)chunks.push(part);
  const count=await (${closeNativeTabs})(JSON.parse(Buffer.concat(chunks)));
  process.stdout.write(String(count));
})().catch(()=>process.exit(1));`;

export async function closeTaskTabs(owner,task){
  if(!/^[a-f0-9]{64}$/.test(owner))throw Error();
  const run=execute('docker',['exec','-i','lord-tenant-'+owner,'node','-e',client],{
    timeout:6500,killSignal:'SIGKILL',maxBuffer:4096,encoding:'utf8',
    env:{PATH:process.env.PATH,HOME:process.env.HOME,DOCKER_HOST:process.env.DOCKER_HOST}});
  run.child.stdin.on('error',()=>{}).end(JSON.stringify(task));
  const {stdout}=await run;
  if(!/^\d{1,2}$/.test(stdout)||Number(stdout)>task.targets.length)throw Error();
  return Number(stdout);
}

// Run inside pool.run(), before releasing its per-owner lock. A handoff may
// already be queued. No cleanup is scheduled after a private viewer starts.
export async function withTaskTabs({workspaceId,taskId,model,user},dispatch,{claim=claimTabs,close=closeTaskTabs}={}){
  try{return await dispatch()}
  finally{
    try{
      const owner=keyOf(workspaceId),targets=await claim(owner,taskId);
      if(targets.length)await close(owner,{agentId:model.slice('openclaw/'.length),user,targets});
    }catch{
      // Do not retry a committed task or mask its original error. The pool
      // still shuts down failed runtimes and reaps idle agents normally.
      console.warn('lord-browser task tab cleanup unconfirmed');
    }
  }
}
