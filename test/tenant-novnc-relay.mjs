// Disposable CI only. Forward HTTPS/WSS to the real web service without
// inspecting any browser bytes. The desktop contains an empty virtual display.
import {createServer as httpServer} from 'node:http';
import {createServer as tlsServer} from 'node:tls';
import {connect} from 'node:net';
import {readFileSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {pool} from '../infra/tenant/pool.mjs';
import {installViewer} from '../infra/tenant/viewer.mjs';

const env=process.env;
if(env.GITHUB_ACTIONS!=='true'||env.RUNNER_ENVIRONMENT!=='github-hosted')throw Error('Requires disposable CI');
const host='127.0.0.1';
const paused=new Set();
const runtime=pool({
  paused:key=>paused.has(key),
  pause(key,on){if(on)paused.add(key);else paused.delete(key)},
  start(key,mode){
    if(mode!=='private')throw Error('Unexpected mode');
    return {open:()=>spawn('socat',['STDIO','TCP:127.0.0.1:'+env.WS_PORT],
      {stdio:['pipe','pipe','ignore'],env:{PATH:env.PATH}})};
  },
  stop(){}
});
const allowed=req=>req.headers.authorization==='Bearer '+env.LORD_TENANT_KEY;
const broker=httpServer(async(req,res)=>{
  if(req.method!=='POST'||req.url!=='/browser'||!allowed(req))return res.writeHead(403).end();
  try{
    let json='';
    for await(const part of req)json+=part;
    const {workspaceId,action,session}=JSON.parse(json);
    const body=action==='status'?runtime.status(workspaceId):await runtime.control(workspaceId,action,session);
    res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(body));
  }catch{res.writeHead(409).end()}
});
installViewer(broker,runtime,allowed);
broker.listen(24191,host,()=>{
  const proxy=tlsServer({key:readFileSync(env.TLS_KEY),cert:readFileSync(env.TLS_CERT)},client=>{
    const upstream=connect(Number(env.HTTP_PORT),host);
    const close=()=>{client.destroy();upstream.destroy()};
    client.on('error',close).on('close',close);
    upstream.on('error',close).on('close',close);
    client.pipe(upstream).pipe(client);
  });
  proxy.listen(Number(env.HTTPS_PORT),host);
});
