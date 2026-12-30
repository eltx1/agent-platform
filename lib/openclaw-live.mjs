import {createHash,randomUUID} from 'node:crypto';
import {answerFilter} from './ai-control.mjs';
const hash=s=>createHash('sha256').update(s).digest('hex');
const deny=()=>{throw Object.assign(Error('forbidden'),{code:'forbidden',status:403})};

// Only authenticated callbacks from the private runtime reach this object.
// Subscribers never start inference, own a task, or supply a session key.
export const chatScope=(owner,thread)=>hash(JSON.stringify(['chat-v1',owner,thread]));
export function liveOutput(db){
  const entries=new Map(),listeners=new Map(),chats=new Map();
  const clean=()=>{
    for(const [id,x] of entries)if(x.until<Date.now())entries.delete(id);
    for(const [id,x] of chats)if(x.until<Date.now())chats.delete(id);
  };
  function signal(id){
    for(const fn of listeners.get(id)||[])fn();
  }
  // An invalidation only. Details and decisions always come from the
  // authorized task endpoint, including after a reconnect or missed event.
  function changed({owner,job},attempt){
    if(!Number.isSafeInteger(attempt))return;
    for(const fn of listeners.get(job)||[])fn({owner,attempt});
  }
  function accept(job,attempt,d){
    clean();
    if(!Number.isSafeInteger(attempt)||attempt!==d.attempt||job.job!==d.job||
      !Number.isSafeInteger(d.index)||d.index<0||d.index>2000||
      typeof d.text!=='string'||!d.text||d.text.length>12000)deny();
    const id=job.job;
    let x=entries.get(id);
    if(!x||x.attempt!==attempt){
      if(d.index!==0||entries.size>=200)deny();
      const row=db.prepare('SELECT title FROM work WHERE id=? AND user=?').get(id,job.owner);
      if(!row)deny();
      x={owner:job.owner,attempt,next:0,size:0,text:'',filter:answerFilter(db,row.title)};
      entries.set(id,x);
    }
    if(x.owner!==job.owner||d.index!==x.next||x.size+d.text.length>64000)deny();
    x.next++;x.size+=d.text.length;x.until=Date.now()+300000;
    x.text+=x.filter.push(d.text,d.end===true);
    signal(id);
    return {ok:true};
  }
  function subscribe(req,res,owner,id,attempt,valid){
    clean();
    const query=new URL(req.url||'/','http://localhost').searchParams;
    if(query.has('attempt')&&query.get('attempt')!==String(attempt))deny();
    const activityOnly=query.get('activityOnly')==='1';
    const subscribers=listeners.get(id)||new Set();
    if(subscribers.size>=6||listeners.size>=500)deny();
    let sent=0,lastBeat=Date.now(),closed=false,blocked=false,dirty=false;
    res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'private, no-store, no-transform','X-Accel-Buffering':'no'});
    const write=packet=>{blocked=!res.write('data: '+JSON.stringify(packet)+'\n\n')};
    const close=()=>{
      if(closed)return;
      closed=true;clearInterval(timer);subscribers.delete(update);
      if(!subscribers.size)listeners.delete(id);
      if(!res.destroyed)res.end();
    };
    const update=change=>{
      if(closed||res.destroyed)return close();
      try{
        if(change){
          if(change.owner!==owner||change.attempt!==attempt)return;
          dirty=true;
        }
        if(!valid()){write({type:'close'});return close()}
        if(blocked)return;
        if(dirty){
          dirty=false;
          blocked=!res.write('event: activity\ndata: '+JSON.stringify({attempt})+'\n\n');
          if(blocked)return;
        }
        const x=entries.get(id);
        if(!activityOnly&&x&&x.attempt===attempt&&x.owner===owner&&x.text.length>sent){
          write({type:'text',at:sent,delta:x.text.slice(sent)});sent=x.text.length;
        }else if(Date.now()-lastBeat>9000){
          lastBeat=Date.now();blocked=!res.write(': live\n\n');
        }
      }catch{close()}
    };
    const timer=setInterval(update,1000).unref();
    subscribers.add(update);listeners.set(id,subscribers);
    res.on('drain',()=>{blocked=false;update()});res.once('close',close);
    blocked=!res.write(': connected\n\n');update();
  }
  // Bind each chat to the authenticated owner and conversation. The peer
  // stamps this scope outside the OpenClaw container, never from model input.
  function reserve({owner,thread,policy,limit,valid,images,admit,record,cancel,outage,temporary,presentation}){
    clean();
    const scope=chatScope(owner,thread);
    if(chats.has(scope)||chats.size>=300)deny();
    // Only chatFiles.parse supplies validated JPEGs. Bound the memory used by
    // concurrent transfers, including JSON copies in the local model relay.
    if(images&&[...chats.values()].filter(v=>v.vision).length>=2)deny();
    const value={admit,record,cancel,outage,temporary,presentation,owner:hash('lord-runtime-v1:'+owner),policy,limit,valid,images,vision:!!images,until:Date.now()+280000};
    chats.set(scope,value);
    return {scope,release(){if(chats.get(scope)===value)chats.delete(scope)},get rejected(){return value.rejected===true},get denied(){return value.denied===true},get confirmed(){return value.used===true},get answer(){return value.answer},get usage(){return value.usage},get truncated(){return value.truncated}};
  }
  function chatPolicy(d){
    const x=chats.get(d.scope);
    if(!x||x.owner!==d.owner||x.until<Date.now())deny();
    if(d.action==='chat.select'&&!x.call){
      if(!x.valid()||x.vision&&d.imageRelay!==1||x.temporary&&(d.temporaryRelay!==1||x.vision||x.presentation))deny();
      if(x.admit){
        const estimate=x.temporary?64+Math.ceil(Buffer.byteLength(JSON.stringify(x.temporary))/3):
          x.presentation&&Number.isSafeInteger(d.estimatedInput)?d.estimatedInput+Math.ceil(Buffer.byteLength(x.presentation)/3):d.estimatedInput;
        try{x.limit=x.admit(estimate)}
        catch(e){if(e.code==='token_cap'){x.denied=true;chats.delete(d.scope)}throw e}
      }
      x.call=randomUUID();
      const images=x.images;
      delete x.images;
      return {route:x.policy.route,limit:x.limit,call:x.call,browserEnabled:false,liveText:!x.temporary,...(images?{images}:{}),...(x.temporary?{temporary:x.temporary}:{}),...(x.presentation?{presentation:x.presentation}:{})};
    }
    if(d.action==='chat.outage'&&x.call&&x.call===d.call&&!x.used&&[500,502,503,504].includes(d.timing?.upstreamStatus)){
      chats.delete(d.scope);
      x.outage?.(d.timing);
      return {ok:true};
    }
    if(d.action==='chat.rejected'&&x.call&&x.call===d.call&&!x.used){
      x.cancel?.(d.timing);x.rejected=true;chats.delete(d.scope);return {ok:true};
    }
    if(d.action==='chat.result'&&x.call&&x.call===d.call&&!x.used&&!d.detail&&!d.browser){
      x.record?.(d.usage,d.timing,d.truncated===true);
      if(!x.valid())deny();
      if(x.temporary){
        if(typeof d.privateAnswer!=='string'||!d.privateAnswer.trim()||Buffer.byteLength(JSON.stringify(d.privateAnswer))>64000)deny();
        x.answer=d.privateAnswer;
      }else if(d.privateAnswer!==undefined)deny();
      x.used=true;x.usage=d.usage;x.truncated=d.truncated===true;
      return {allow:true};
    }
    deny();
  }
  return {accept,subscribe,changed,reserve,chatPolicy,clean};
}
