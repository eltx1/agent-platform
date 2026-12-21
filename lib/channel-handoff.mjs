// Optional inbound-only transport for hosts where the isolated OpenClaw
// gateway cannot accept callbacks. One short, owner-confirmed session. DMs
// never enter an agent thread until the member explicitly drafts and runs it.
import {randomBytes,createHmac,timingSafeEqual} from 'node:crypto';
const fail=(status,code)=>{throw Object.assign(Error(code),{status,code})};
const valid=(s,re)=>typeof s==='string'&&re.test(s);
const key=()=>randomBytes(16).toString('hex');
const same=(a,b)=>typeof b==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
const exact=(d,keys)=>d&&typeof d==='object'&&!Array.isArray(d)&&Object.keys(d).length===keys.length&&keys.every(k=>Object.hasOwn(d,k));
const channels=['telegram','slack'];

export function channelHandoff(canUse,settings=process.env,now=Date.now){
  const {LORD_TELEGRAM_WEBHOOK_SECRET:telegram,LORD_TELEGRAM_BOT:bot,
    LORD_SLACK_SIGNING_SECRET:slack,LORD_SLACK_TEAM_ID:team,LORD_SLACK_APP_ID:app}=settings;
  const configured={
    telegram:valid(telegram,/^[A-Za-z0-9_-]{32,256}$/)&&valid(bot,/^[a-z][a-z0-9_]{1,28}bot$/i),
    slack:valid(slack,/^[a-zA-Z0-9_-]{32,128}$/)&&valid(team,/^T[A-Z0-9]{5,20}$/)&&valid(app,/^A[A-Z0-9]{5,20}$/)
  };
  const invites=new Map(),senders=new Map(),links=new Map();
  const remove=link=>{
    links.delete(link.id);
    if(link.sender)senders.delete(link.sender);
    if(link.code)invites.delete(link.code);
  };
  // Session-bound state only. Revoking the signed-in session must not
  // destroy links belonging to another browser or another owner.
  function dropSession(session){
    for(const link of links.values())if(link.session===session)remove(link);
  }
  function expire(){
    for(const link of links.values())if(link.until<=now())remove(link);
  }
  const timer=setInterval(expire,15000);timer.unref();
  function action(user,session,d){
    expire();
    if(!user?.id||!session)fail(403,'forbidden');
    if(!channels.includes(d?.channel)||!['status','invite','accept','clear','disconnect'].includes(d?.action)||
       !exact(d,['action','channel',...(['accept','clear','disconnect'].includes(d.action)?['revision']:[])]))fail(400,'invalid');
    const channel=d.channel,id=user.id+':'+channel;
    let link=links.get(id);
    if(d.action==='disconnect'){
      if(!link||d.revision!==link.revision)fail(409,'conflict');
      remove(link);return {state:'idle'};
    }
    // Any signed-in session of the same owner can terminate a link. Only
    // the original session can confirm it or see its one retained draft.
    if(link&&link.session!==session&&!canUse(link.owner,link.session)){
      remove(link);link=undefined;
    }
    if(link&&link.session!==session){
      if(d.action!=='status')fail(409,'conflict');
      return {state:'other',revision:link.revision,until:link.until};
    }
    if(!configured[channel])return {state:'setup'};
    if(!canUse(user.id,session)){
      if(link)remove(link);
      return {state:'blocked'};
    }
    if(d.action==='invite'){
      if(link||links.size>=1500)fail(409,'conflict');
      link={id,session,channel,owner:user.id,code:key(),revision:key(),until:now()+300000};
      links.set(id,link);invites.set(link.code,link);
    }else if(d.action!=='status'){
      if(!link||link.revision!==d.revision||!link.sender)fail(409,'conflict');
      if(d.action==='accept'&&!link.active){
        link.active=true;link.until=now()+900000;link.accepted=now();
      }else if(d.action==='clear'&&link.active&&link.message)delete link.message;
      else fail(409,'conflict');
      link.revision=key();
    }
    if(!link)return {state:'idle'};
    const base={revision:link.revision,until:link.until};
    if(link.code)return {...base,state:'invited',code:link.code,
      url:channel==='telegram'?'https://t.me/'+bot:'https://slack.com/app_redirect?app='+app+'&team='+team};
    return {...base,state:link.active?'active':'pending',hint:link.sender.slice(-4),message:link.message??null};
  }

  async function webhook(channel,req){
    if(!channels.includes(channel)||!configured[channel])fail(404,'not_found');
    if(req.headers['content-type']?.split(';')[0]!=='application/json')fail(400,'invalid');
    if(channel==='telegram'&&!same(telegram,req.headers['x-telegram-bot-api-secret-token']))fail(403,'forbidden');
    const ts=req.headers['x-slack-request-timestamp'];
    if(channel==='slack'&&(!valid(ts,/^\d{10}$/)||Math.abs(now()-Number(ts)*1000)>300000))fail(403,'forbidden');
    let size=0;const chunks=[];
    for await(const bytes of req){
      if((size+=bytes.length)>32768)fail(413,'too_large');
      chunks.push(bytes);
    }
    const raw=Buffer.concat(chunks);
    if(channel==='slack'&&!same('v0='+createHmac('sha256',slack).update('v0:'+ts+':').update(raw).digest('hex'),req.headers['x-slack-signature']))fail(403,'forbidden');
    let body;try{body=JSON.parse(raw.toString('utf8'))}catch{fail(400,'invalid')}
    const ok={ok:true};
    let text,sender,stamp,sequence=0;
    if(channel==='telegram'){
      const m=body?.message;
      if(m?.chat?.type!=='private'||m.from?.is_bot!==false||m.from.id!==m.chat.id||
         !Number.isSafeInteger(m.from.id)||m.from.id<1000||m.forward_origin||m.via_bot||m.sender_chat)return ok;
      if(!Number.isSafeInteger(m.message_id)||m.message_id<=0)return ok;
      sequence=m.message_id;
      sender='telegram:'+m.from.id;text=m.text;stamp=m.date*1000;
    }else{
      if(body?.type==='url_verification'&&valid(body.challenge,/^[A-Za-z0-9_-]{1,256}$/))return {challenge:body.challenge};
      const e=body?.event;
      if(body?.type!=='event_callback'||body.team_id!==team||body.api_app_id!==app||e?.type!=='message'||
         e.channel_type!=='im'||!valid(e.channel,/^D[A-Z0-9]{5,20}$/)||e.subtype||e.bot_id||e.app_id||
         !valid(e.user,/^[UW][A-Z0-9]{5,20}$/)||!valid(e.ts,/^\d{10}\.\d{1,7}$/))return ok;
      sender='slack:'+team+':'+e.user;text=e.text;stamp=Number(e.ts)*1000;
      // Preserve sub-millisecond order when adjacent timestamps round to the same Number.
      sequence=Number(e.ts.slice(11).padEnd(7,'0'));
    }
    if(!Number.isFinite(stamp)||stamp>now()+10000||stamp<now()-300000||!valid(text,/^lord (?:connect|task|disconnect)(?: |$)/))return ok;
    expire();
    const code=/^lord connect ([0-9a-f]{32})$/.exec(text)?.[1];
    if(code){
      const link=invites.get(code);
      if(!link||link.channel!==channel)return ok;
      if(!canUse(link.owner,link.session)){remove(link);return ok}
      const existing=senders.get(sender);
      if(existing){
        if(canUse(existing.owner,existing.session))return ok;
        remove(existing);
      }
      // Redelivery can outlive a link and the sender may have linked another
      // account since. Provider order, including within one second, identifies
      // which events belong to this link even when HTTP delivery is delayed.
      link.connected=stamp;link.firstSequence=sequence;
      invites.delete(code);delete link.code;link.sender=sender;link.revision=key();senders.set(sender,link);
      return ok;
    }
    const link=senders.get(sender);
    if(!link)return ok;
    if(!canUse(link.owner,link.session)){remove(link);return ok}
    if(stamp<link.connected||stamp===link.connected&&sequence<=link.firstSequence)return ok;
    if(text==='lord disconnect'){remove(link);return ok}
    // Telegram dates have second precision. Use the private chat's message
    // ID for deterministic ordering inside the same second. Clearing a draft
    // does not reset its replay watermark.
    if(!text.startsWith('lord task ')||stamp<link.last||stamp===link.last&&sequence<=link.sequence)return ok;
    link.last=stamp;link.sequence=sequence;
    if(!link.active||stamp<Math.floor(link.accepted/1000)*1000)return ok;
    const message=text.slice(10).trim();
    if(!message||message.length>1500||!message.isWellFormed()||/[\x00-\x09\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/.test(message))return ok;
    link.message=message;link.revision=key();
    return ok;
  }
  return {webhook,action,dropSession,close:()=>clearInterval(timer)};
}
