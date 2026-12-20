// The Talk provider pairs the user's device speech engine with a private
// OpenClaw gateway. Its speech endpoint is a Unix socket inside this one
// ephemeral container. The broker has no general RPC or remote plugin loader.
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';
import {keyOf} from './pool.mjs';
import {chmodSync,mkdirSync,writeFileSync} from 'node:fs';

function register(api){
  const pcm={encoding:'pcm16',sampleRateHz:24000,channels:1};
  api.registerRealtimeVoiceProvider({
    id:'lord-device',label:'Device speech',resolveConfig:()=>({}),isConfigured:()=>true,
    capabilities:{transports:['gateway-relay'],inputAudioFormats:[pcm],outputAudioFormats:[pcm],
      supportsToolCalls:false,supportsBargeIn:true},
    createBridge(req){
      const fs=require('node:fs'),net=require('node:net'),readline=require('node:readline');
      const path='/opt/lord/runtime/device-speech.sock';
      let live=false,client,server,reply='',speaking=false,high=0;
      function finish(cancel){
        if(!speaking)return;
        speaking=false;
        if(!cancel&&reply)req.onTranscript('assistant',reply,true,{textMode:'snapshot'});
        if(cancel)req.onClearAudio('barge-in');
        reply='';high=0;
        req.onResponseDone?.({status:cancel?'cancelled':'completed'});
      }
      function close(){
        if(!live)return;
        live=false;
        client?.destroy();server.close();req.onClose?.('completed');
      }
      return {
        async connect(){
          await new Promise((ok,no)=>{
            server=net.createServer(socket=>{
              if(client||!live){socket.destroy();return}
              client=socket;
              socket.on('error',close).on('close',close);
              readline.createInterface({input:socket}).on('line',line=>{
                try{
                  if(line.length>65536)throw Error();
                  const {op,text}=JSON.parse(line);
                  if(op==='user'&&typeof text==='string'&&text.length<=2050&&text.trim()){
                    finish(false);req.onTranscript('user',text,true);
                  }else if(op==='delta'&&typeof text==='string'&&text&&reply.length+text.length<=48000){
                    if(!speaking){
                      speaking=true;req.onEvent?.({direction:'server',type:'response.created'});
                    }
                    reply+=text;req.onTranscript('assistant',text,false);
                  }else if(op==='end'){finish(false);socket.write('ended\n')}
                  else throw Error();
                }catch{close()}
              });
            });
            server.on('error',no);
            server.listen(path,()=>{fs.chmodSync(path,0o600);live=true;ok()});
          });
          req.onReady?.();
        },
        // Optional 24 kHz mono input from an echo-cancelled device. Require
        // sustained activity before asking the session to interrupt playback.
        sendAudio(bytes){
          if(!live||!client||!speaking||bytes.length<2)return;
          let sum=0;
          for(let i=0;i+1<bytes.length;i+=2)sum+=bytes.readInt16LE(i)**2;
          high=sum*2/bytes.length>1700**2?high+bytes.length:0;
          if(high>=7680){client.write('interrupt\n');high=0}
        },
        setMediaTimestamp(){},acknowledgeMark(){},submitToolResult(){},
        handleBargeIn(){finish(true)},close,isConnected:()=>live
      };
    }
  });
}

export function installTalk(dir,config){
  const id='lord-device',path='/opt/lord/talk';
  mkdirSync(dir,{mode:0o755});chmodSync(dir,0o755);
  for(const [name,s] of Object.entries({
    'openclaw.plugin.json':JSON.stringify({id,name:'Lord device speech',version:'1.0.0',
      contracts:{realtimeVoiceProviders:[id]},configSchema:{type:'object',properties:{},additionalProperties:false}}),
    'package.json':JSON.stringify({name:id,version:'1.0.0',openclaw:{extensions:['./index.cjs']}}),
    'index.cjs':"module.exports={id:'lord-device',name:'Lord device speech',register:"+register.toString()+"}"
  })){
    writeFileSync(dir+'/'+name,s,{flag:'wx'});chmodSync(dir+'/'+name,0o444);
  }
  config.plugins={allow:[id],load:{paths:[path]},entries:{[id]:{enabled:true}}};
  config.talk={realtime:{provider:id,transport:'gateway-relay',providers:{[id]:{}}}};
  return config;
}

// This fixed runner is sent by docker exec. All gateway credentials, RPC
// parameters, session IDs and errors stay inside the container.
async function talkClient(){
  const net=require('node:net'),readline=require('node:readline'),{once}=require('node:events');
  const ws=new WebSocket('ws://127.0.0.1:18789'), test=process.env.LORD_EMPTY_CI_FIXTURE==='1';
  const ready=Promise.withResolvers(),pending=new Map();
  let sessionId,serial=0,expected,link;
  const emit=x=>process.stdout.write(JSON.stringify(x)+'\n');
  const fail=()=>process.exit(1);
  const timer=setTimeout(fail,324000);
  function rpc(method,params){
    const p=Promise.withResolvers(),id=String(++serial);
    pending.set(id,p);
    const t=setTimeout(fail,20000);
    ws.send(JSON.stringify({type:'req',method,params,id}));
    return p.promise.finally(()=>{clearTimeout(t);pending.delete(id)});
  }
  ws.onerror=fail;ws.onclose=fail;
  ws.onmessage=({data})=>{
    const x=JSON.parse(data);
    if(x.type==='res'){
      if(!x.ok&&test)console.error('Disposable Talk RPC',x.id,x.error?.code,x.error?.message?.slice(0,260));
      if(x.ok)pending.get(x.id)?.resolve(x.payload);else fail();
    }else if(x.type==='event'&&x.event==='connect.challenge'&&!serial){
      rpc('connect',{minProtocol:4,maxProtocol:4,role:'operator',scopes:['operator.read','operator.write','operator.talk'],
        client:{id:'gateway-client',mode:'backend',platform:'linux',version:'1.0.0'},auth:{token:process.env.OPENCLAW_GATEWAY_TOKEN}})
        .then(ready.resolve,fail);
    }else if(x.type==='event'&&x.event==='talk.event'&&x.payload?.relaySessionId===sessionId){
      const p=x.payload;
      if(p.type==='error')fail();
      if(p.type==='transcript'&&expected&&p.role===expected.role&&p.final===expected.final){
        if(p.text!==expected.text)fail();
        expected.resolve(p.text);
      }
    }
  };
  async function receive(kind,text,final){
    const p=Promise.withResolvers(),t=setTimeout(fail,5000);
    expected={...p,role:kind,final,text};
    return p.promise.finally(()=>{clearTimeout(t);expected=null});
  }
  const input=readline.createInterface({input:process.stdin});
  for await(const line of input){
    const cmd=JSON.parse(line),{op,text}=cmd;
    let result={ok:true};
    if(op==='open'&&!sessionId){
      const hello=await ready.promise;
      if(hello.protocol!==4||!hello.features.methods.includes('talk.session.create'))fail();
      const session=await rpc('talk.session.create',{sessionKey:'agent:'+cmd.agent+':lord-talk-'+crypto.randomUUID(),
        mode:'realtime',brain:'none',transport:'gateway-relay',provider:'lord-device',language:cmd.language});
      if(!session?.sessionId||session.mode!=='realtime'||session.provider!=='lord-device')fail();
      sessionId=session.sessionId;
      link=net.connect('/opt/lord/runtime/device-speech.sock');
      link.on('error',fail);
      await once(link,'connect');
      readline.createInterface({input:link}).on('line',s=>{
        if(s==='interrupt')rpc('talk.session.cancelOutput',{sessionId,reason:'barge-in'}).then(()=>emit({interrupt:true}),fail);
        else if(s==='ended')expected?.resolve();
      });
    }else if(!sessionId)fail();
    else if(op==='user'||op==='delta'){
      const returned=receive(op==='user'?'user':'assistant',text,op==='user');
      link.write(JSON.stringify({op,text})+'\n');
      result={ok:true,text:await returned};
    }else if(op==='end'){
      const ack=receive('ack','',false);
      link.write('{"op":"end"}\n');await ack;
    }else if(op==='audio')await rpc('talk.session.appendAudio',{sessionId,audioBase64:cmd.audio});
    else if(op==='interrupt')await rpc('talk.session.cancelOutput',{sessionId,reason:'barge-in'});
    else if(op==='close'){
      await rpc('talk.session.close',{sessionId,disposition:'abort'});
      clearTimeout(timer);link.destroy();process.stdout.write('{"ok":true}\n',()=>process.exit(0));return;
    }else fail();
    emit(result);
  }
  fail();
}

export function openPipe(key,fixture=false){
  if(!/^[0-9a-f]{64}$/.test(key))throw Error();
  const child=spawn('docker',['exec','-i','lord-tenant-'+key,'node','-e',
    "setTimeout(()=>process.exit(1),330000);("+talkClient+")().catch(e=>{if(process.env.LORD_EMPTY_CI_FIXTURE==='1')console.error(e.message);process.exit(1)})"],
    {stdio:['pipe','pipe',fixture?'inherit':'ignore'],timeout:333000,env:{HOME:process.env.HOME,PATH:process.env.PATH,DOCKER_HOST:process.env.DOCKER_HOST}});
  const done=Promise.withResolvers(),waiting=[];
  let closed=false,interrupted=false;
  function stop(){
    if(closed)return;
    closed=true;child.stdin.destroy();child.kill();done.resolve();
    for(const p of waiting.splice(0))p.reject(Error('Talk disconnected'));
  }
  child.on('error',stop).on('close',stop);child.stdin.on('error',stop);child.stdout.on('error',stop);
  createInterface({input:child.stdout}).on('line',s=>{
    try{
      const packet=JSON.parse(s);
      if(packet.interrupt===true){interrupted=true;return}
      if(!packet.ok||!waiting.length)throw Error();
      const request=waiting.shift();request.resolve({...packet,interrupted});interrupted=false;
    }catch{stop()}
  });
  function command(cmd){
    if(closed||waiting.length>=40)return Promise.reject(Error('Talk not available'));
    const p=Promise.withResolvers(),timer=setTimeout(stop,cmd.op==='open'?30000:12000);
    waiting.push(p);
    child.stdin.write(JSON.stringify(cmd)+'\n');
    return p.promise.finally(()=>clearTimeout(timer));
  }
  return {command,stop,done:done.promise};
}
