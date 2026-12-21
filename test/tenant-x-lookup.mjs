// A real pinned OpenClaw gateway. The container has no external network.
// The only TLS responder is a one-request local fixture with a throwaway key.
import {chmodSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {randomUUID,randomBytes} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {configFor,stageXProvider} from '../infra/tenant/live/network.mjs';
import {keyOf} from '../infra/tenant/pool.mjs';
import {withGateway} from '../infra/tenant/native.mjs';
import {lookupScope,readLookup,projectLookup} from '../infra/tenant/native-insights.mjs';
import {waitForGateway} from '../infra/tenant/gateway.mjs';

function fixture(){
  const tls=require('node:https'),http=require('node:http'),fs=require('node:fs'),net=require('node:net');
  const read=p=>fs.readFileSync('/run/fixture/'+p);
  const {key}=JSON.parse(read('lease'));
  let seen=false;
  tls.createServer({key:read('key'),cert:read('cert')},async(req,res)=>{
    if(seen||req.headers.host!=='api.grok.com'||req.url!=='/v1/responses'||req.method!=='POST'||
      req.headers.authorization!=='Bearer '+key)return res.writeHead(403).end();
    seen=true;
    const chunks=[];
    for await(const c of req)chunks.push(c);
    const body=JSON.parse(Buffer.concat(chunks).toString());
    if(body.model!=='grok-4.7'||body.store!==false||body.max_turns!==1||body.parallel_tool_calls!==false||
      body.max_output_tokens!==1200||JSON.stringify(body.tools)!=='[{"type":"x_search"}]'||
      JSON.stringify(body.input)!=='[{"role":"user","content":"isolated fixture"}]')return res.writeHead(400).end();
    res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({
      status:'completed',usage:{server_side_tool_usage_details:{x_search_calls:1}},
      output:[{type:'message',role:'assistant',content:[{type:'output_text',text:'Synthetic X results.',
        annotations:[{type:'url_citation',url:'https://x.com/i/status/123'}]}]}]
    }));
  }).listen(14443,'127.0.0.1');
  http.createServer((_,res)=>res.writeHead(403).end()).on('connect',(req,s,head)=>{
    if(req.url!=='api.grok.com:443')return s.destroy();
    const dest=net.connect(14443,'127.0.0.1',()=>{
      s.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if(head.length)dest.write(head);
      s.pipe(dest).pipe(s);
    });
    dest.on('error',()=>s.destroy());s.on('error',()=>dest.destroy());
  }).listen(13128,'127.0.0.1');
}

async function verify(gateway,lookup,job){
  const ws=new WebSocket('ws://127.0.0.1:18789');
  const result=await gateway(ws,process.env.OPENCLAW_GATEWAY_TOKEN,'operator.write',async(_,rpc)=>
    lookup(job,async(method,args)=>{
      const r=await rpc(method,args);
      if(!r?.ok||r?.output?.isError)console.error('X fixture receipt',r?.error?.code,r?.output?.isError);
      return r;
    }));
  process.stdout.write(JSON.stringify(result),()=>process.exit(0));
}

export async function smokeX(docker){
  if(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted')throw Error('Disposable runner only');
  const job={workspaceId:randomUUID(),action:'research.x',role:'research',query:'isolated fixture'};
  const k=keyOf(job.workspaceId),name='lord-tenant-'+k,dir=mkdtempSync('/tmp/lord-x-');
  let started=false;
  try{
    const key='xai-'+randomBytes(32).toString('hex');
    const cfg=configFor(randomBytes(32).toString('hex'),[],null,'x',false,false,key);
    stageXProvider(dir+'/search');
    writeFileSync(dir+'/fixture.cjs','('+fixture.toString()+')();');
    writeFileSync(dir+'/lease',JSON.stringify({key,queryHash:lookupScope(job).queryHash}));
    writeFileSync(dir+'/config.json',JSON.stringify(cfg));
    execFileSync('openssl',['req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:prime256v1',
      '-nodes','-days','1','-subj','/CN=api.grok.com','-addext','subjectAltName=DNS:api.grok.com',
      '-keyout',dir+'/key','-out',dir+'/cert'],{stdio:'ignore'});
    chmodSync(dir,0o755);
    for(const f of ['lease','key','cert','fixture.cjs','config.json'])chmodSync(dir+'/'+f,0o444);
    docker('run','-d','--name',name,'--network','none','--cap-drop=ALL','--security-opt=no-new-privileges',
      '--pull=never','--init','--user','node','--no-healthcheck','--mount','type=bind,src='+dir+',dst=/run/fixture,readonly',
      '--mount','type=bind,src='+dir+'/lease,dst=/run/lord-x-lease,readonly',
      '--env','OPENCLAW_GATEWAY_TOKEN','--env','OPENCLAW_CONFIG_PATH=/opt/lord/runtime/openclaw.json',
      '--env','OPENCLAW_DISABLE_BONJOUR=1','--env','NODE_EXTRA_CA_CERTS=/run/fixture/cert',
      '--env','NODE_USE_ENV_PROXY=1','--env','HTTPS_PROXY=http://127.0.0.1:13128','--env','NO_PROXY=127.0.0.1,localhost',
      '--entrypoint','/bin/sh','lord-tenant:2026.12.17','-ec',
      'umask 077; cp -R /run/fixture/search /opt/lord/runtime/search; cp /run/fixture/config.json /opt/lord/runtime/openclaw.json; node /run/fixture/fixture.cjs & exec node dist/index.js gateway --bind loopback --port 18789');
    started=true;
    await waitForGateway(k,()=>assert.equal(docker('inspect','-f','{{.State.Status}}',name),'running'));
    const script='('+verify+')('+withGateway+','+readLookup+','+JSON.stringify(job)+').catch(()=>process.exit(1))';
    const data=JSON.parse(docker('exec',name,'node','-e',script));
    assert.deepEqual(projectLookup(job,data),{text:'Synthetic X results.',urls:['https://x.com/i/status/123'],truncated:false});
    console.log('PASS offline OpenClaw X tool with synthetic HTTPS fixture, no provider calls');
  }catch(error){
    if(started)console.error(docker('logs','--tail','100',name).split('\n')
      .filter(l=>/lord-x|lord_x_search|tools-invoke|configuration invalid/i.test(l)).slice(-8).map(l=>l.slice(0,220)));
    throw error;
  }finally{
    try{if(started)docker('rm','-f',name)}finally{rmSync(dir,{recursive:true,force:true})}
  }
}
