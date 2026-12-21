// A real pinned OpenClaw gateway and real broker helper. Docker --network none
// and an in-container synthetic CONNECT server make external access impossible.
import {chmodSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {randomUUID,randomBytes} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import assert from 'node:assert/strict';
import {configFor,stageSearchProvider} from '../infra/tenant/live/network.mjs';
import {keyOf} from '../infra/tenant/pool.mjs';
import {queryNative,withGateway} from '../infra/tenant/native.mjs';
import {waitForGateway} from '../infra/tenant/gateway.mjs';

function fixture(){
  const tls=require('node:https'),http=require('node:http'),fs=require('node:fs'),net=require('node:net');
  const ca=p=>fs.readFileSync('/run/fixture/'+p);
  tls.createServer({key:ca('key'),cert:ca('cert')},async(req,res)=>{
    if(req.headers.host==='www.example.org'&&req.url==='/article'&&req.method==='GET')
      return res.writeHead(200,{'Content-Type':'text/plain; charset=utf-8'}).end('Proof of isolated page extraction.');
    if(req.headers.host==='html.duckduckgo.com'&&req.method==='GET'){
      const url=new URL(req.url,'https://html.duckduckgo.com');
      const topic=url.searchParams.get('q');
      if(url.pathname!=='/html'||!['registry','historic','newest'].includes(topic))return res.writeHead(400).end();
      return res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(
        '<a class="result__a" href="https://www.example.org/'+topic+'">Evidence</a>'+
        '<a class="result__snippet">Fixture '+topic+'</a>');
    }
    if(req.headers.host!=='mcp.parallel.ai'||req.url!=='/mcp'||req.method!=='POST')return res.writeHead(403).end();
    const chunks=[];
    for await(const c of req)chunks.push(c);
    const {id,method,params}=JSON.parse(Buffer.concat(chunks).toString());
    if(method==='notifications/initialized')return res.writeHead(202).end();
    const result=method==='initialize'?{protocolVersion:'2025-11-25'}:
      method==='tools/call'&&params?.name==='web_search'&&params.arguments?.objective==='test registry'?
        {structuredContent:{results:[{url:'https://www.example.org/article',title:'Registry sample',excerpts:['Synthetic article.']}]}}:null;
    res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify({jsonrpc:'2.0',id,result}));
  }).listen(14443,'127.0.0.1');
  http.createServer((_,res)=>res.writeHead(403).end()).on('connect',(req,s,head)=>{
    if(!['www.example.org:443','mcp.parallel.ai:443','html.duckduckgo.com:443'].includes(req.url))return s.destroy();
    const dest=net.connect(14443,'127.0.0.1',()=>{
      s.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if(head.length)dest.write(head);
      s.pipe(dest).pipe(s);
    });
    dest.on('error',()=>s.destroy());s.on('error',()=>dest.destroy());
  }).listen(13128,'127.0.0.1');
}

export async function smokeLookup(docker){
  await smokeProvider(docker,false);
  await smokeProvider(docker,true);
}
async function smokeProvider(docker,discovery){
  if(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted')throw Error('Disposable runner only');
  const dir=mkdtempSync('/tmp/lord-search-'),owner=randomUUID(),k=keyOf(owner),name='lord-tenant-'+k;
  const token=randomBytes(32).toString('hex');
  const cfg=configFor(token,[],null,discovery||'web');
  // Only the offline fixture combines the tools to avoid a second cold boot.
  cfg.tools.allow.push('web_fetch');
  cfg.tools.web.fetch=configFor(token,[],null,'fetch').tools.web.fetch;
  stageSearchProvider(dir+'/search',discovery);
  writeFileSync(dir+'/fixture.cjs','('+fixture.toString()+')();');
  writeFileSync(dir+'/config.json',JSON.stringify(cfg));
  execFileSync('openssl',['req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:prime256v1',
    '-nodes','-days','1','-subj','/CN=www.example.org','-addext','subjectAltName=DNS:www.example.org,DNS:mcp.parallel.ai,DNS:html.duckduckgo.com',
    '-keyout',dir+'/key','-out',dir+'/cert'],{stdio:'ignore'});
  // Make only throwaway credentials accessible to the unprivileged container.
  chmodSync(dir,0o755);
  for(const f of ['key','cert','fixture.cjs','config.json'])chmodSync(dir+'/'+f,0o444);
  try{
    docker('run','-d','--name',name,'--network','none','--cap-drop=ALL','--security-opt=no-new-privileges',
      '--pull=never','--init','--user','node','--no-healthcheck','--mount','type=bind,src='+dir+',dst=/run/fixture,readonly',
      '--env','OPENCLAW_GATEWAY_TOKEN','--env','OPENCLAW_CONFIG_PATH=/opt/lord/runtime/openclaw.json',
      '--env','OPENCLAW_DISABLE_BONJOUR=1','--env','NODE_EXTRA_CA_CERTS=/run/fixture/cert',
      '--env','NODE_USE_ENV_PROXY=1','--env','HTTPS_PROXY=http://127.0.0.1:13128','--env','NO_PROXY=127.0.0.1,localhost',
      '--entrypoint','/bin/sh','lord-tenant:2026.12.17','-ec',
      'umask 077; cp -R /run/fixture/search /opt/lord/runtime/search; cp /run/fixture/config.json /opt/lord/runtime/openclaw.json; node /run/fixture/fixture.cjs & exec node dist/index.js gateway --bind loopback --port 18789');
    await waitForGateway(k,()=>assert.equal(docker('inspect','-f','{{.State.Status}}',name),'running'));
    if(discovery){
      const results=await queryNative({run:(_id,call)=>call()},{role:'research',workspaceId:owner,action:'research.search',
        query:'registry',angles:['historic','newest']});
      assert.deepEqual(results.items.map(row=>row.text),['Fixture registry','Fixture historic','Fixture newest']);
      console.log('PASS isolated OpenClaw search with concurrent primary and angle queries');
      return;
    }
    const invoke=(mode,query)=>queryNative({run:(_id,call)=>call()},{role:'research',workspaceId:owner,action:'research.'+mode,query});
    const page=await invoke('fetch','https://www.example.org/article');
    assert.match(page.text,/Proof of isolated page extraction/);
    console.log('PASS offline native web_fetch via owner broker with isolated CONNECT proxy');
    const results=await invoke('web','test registry');
    assert.equal(results.items[0]?.url,'https://www.example.org/article');
    assert.match(results.items[0].text,/Synthetic article/);
    console.log('PASS offline native web_search via owner broker and keyless research provider');
  }catch(error){
    // Offline fixture only. Report the shape and availability of both tools
    // to distinguish transport errors from provider/receipt mismatches.
    if(docker('inspect','-f','{{.State.Status}}',name)==='running'){
      const diagnose=async gateway=>{
        await gateway(new WebSocket('ws://127.0.0.1:18789'),process.env.OPENCLAW_GATEWAY_TOKEN,'operator.write',async(_,rpc)=>{
          for(const [name,args] of [['web_fetch',{url:'https://www.example.org/article',extractMode:'text',maxChars:9000}],['web_search',{query:'test registry',count:10}]]){
            try{
              const response=await rpc('tools.invoke',{agentId:'research',name,args}),d=response?.output?.details;
              console.log(name,response?.ok,response?.toolName,Object.keys(d||{}),d?.status,d?.extractMode,d?.results?.length,String(response?.error?.code||d?.error||'').slice(0,100));
            }catch{console.log(name,'RPC unavailable')}
          }
        });
      };
      try{console.error(docker('exec',name,'node','-e','('+diagnose+')('+withGateway+').catch(()=>console.log("diagnostic unavailable"))'))}catch{}
    }
    const logs=docker('logs','--tail','100',name);
    console.error(logs.split('\n').filter(l=>/lord-search|lord-web|web_fetch|web_search|tools-invoke|configuration invalid/i.test(l)).slice(-8).map(l=>l.slice(0,220)));
    throw error;
  }finally{
    docker('rm','-f',name);
    rmSync(dir,{recursive:true,force:true});
  }
}
