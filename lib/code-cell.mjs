import {randomBytes} from 'node:crypto';
// Unique opaque iframe for each run. User code exists only in the throwaway Worker.
// No host evaluation, imports, network destinations, persistence or parent callbacks.
export function codeCell(res){
  const nonce=randomBytes(18).toString('base64');
  res.setHeader('Content-Security-Policy',"sandbox allow-scripts; default-src 'none'; script-src 'nonce-"+nonce+"'; worker-src blob:; connect-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'");
  res.setHeader('Permissions-Policy','camera=(),microphone=(),geolocation=(),display-capture=()');
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store'});
  res.end(`<!doctype html><meta charset="UTF-8"><script nonce="${nonce}">
    addEventListener('message',event=>{
      if(event.source!==parent||typeof event.data!=='string'||event.data.length>12000||event.ports.length!==1)return;
      const port=event.ports[0];
      const setup='("use strict"); const log = (...xs) => {if(lines.length<150)lines.push(xs.map(x=>String(x).slice(0,2048)).join(" ").slice(0,2048))}; const lines=[]; const console={log,warn:log,error:log}; Object.defineProperties(globalThis,{Worker:{value:undefined},SharedWorker:{value:undefined},BroadcastChannel:{value:undefined}}); (async()=>{try{const v=await(async()=>{\\n';
      const end='\\n})(); if(v!==undefined)log(v)}catch(err){log(String(err))} postMessage(lines.join("\\\\n").slice(0,16000))})();';
      const url=URL.createObjectURL(new Blob([setup,event.data,end],{type:'text/javascript'}));
      const worker=new Worker(url);
      const timer=setTimeout(()=>finish('Timeout'),2000);
      function finish(s){clearTimeout(timer);worker.terminate();URL.revokeObjectURL(url);port.postMessage(String(s).slice(0,16000));port.close()}
      worker.onmessage=e=>finish(typeof e.data==='string'?e.data:'Invalid output');
      worker.onerror=e=>{e.preventDefault();finish(e.message||'Syntax error')};
    },{once:true});
  </script>`);
}

// Python runs outside the web process, without project mounts or network.
// There is no automatic submission of cell outputs to a model or another user.
export function pythonCells({routing,authorized,transport=fetch}){
  const pending=new Set();
  const stop=(status,code)=>{throw Object.assign(Error(code),{code,status})};
  return async(user,data,active)=>{
    const owner=user.id,code=data?.code,hasInput=Object.hasOwn(data??{},'input');
    if(typeof code!=='string'||!code.isWellFormed()||!code.trim()||code.length>12000||
       Buffer.byteLength(code)>24000||code.includes('\0')||Object.keys(data).length!==(hasInput?2:1)||
       hasInput&&(typeof data.input!=='string'||!data.input.isWellFormed()||data.input.includes('\0')||
         Buffer.byteLength(data.input)>24000||Buffer.byteLength(JSON.stringify({code,input:data.input}))>65536))stop(400,'invalid');
    function check(){
      if(!active()||!routing.live||!routing.allowed(user)||!authorized(owner))stop(403,'forbidden');
    }
    check();
    const route=routing.route(owner);
    if(!route?.isolated||!route.key)stop(503,'upgrade_pending');
    if(pending.has(owner)||pending.size>=2)stop(409,'workspace_busy');
    pending.add(owner);
    try{
      const r=await transport(new URL('/python',route.url),{
        method:'POST',redirect:'error',signal:AbortSignal.timeout(16000),
        headers:{Authorization:'Bearer '+route.key,'Content-Type':'application/json'},
        body:JSON.stringify({workspaceId:owner,code,...(hasInput?{input:data.input}:{})})
      }).catch(()=>null);
      check();
      if(!r?.ok){
        await r?.body?.cancel().catch(()=>{});
        if(r?.status===409)stop(409,'workspace_busy');
        stop(503,'upgrade_pending');
      }
      const result=await r.json().catch(()=>null);
      check();
      if(!['done','error','timeout','limit','output_limit'].includes(result?.state)||
         typeof result.output!=='string'||result.output.length>16000)stop(502,'unverified');
      return {state:result.state,output:result.output};
    }finally{pending.delete(owner)}
  };
}
