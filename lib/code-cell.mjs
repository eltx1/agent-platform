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
