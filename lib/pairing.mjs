import {randomBytes} from 'node:crypto';

// Mirrored at the host boundary in native-diagnostics.mjs. Never trust a
// browser-supplied gateway method, account name, device ID or permission.
export function pairingInput(d){
  if(!d||typeof d!=='object'||Array.isArray(d)||!Object.hasOwn(d,'action'))return false;
  if(d.action==='pairing.list')return Object.keys(d).length===1;
  return d.action==='pairing.decide'&&Object.keys(d).length===3&&Object.hasOwn(d,'ref')&&
    typeof d.ref==='string'&&/^[a-f0-9]{64}$/.test(d.ref)&&Object.hasOwn(d,'decision')&&
    ['start','stop','acceptDM','dismissDM','acceptDevice','rejectDevice','allowStatus','rejectStatus','revoke'].includes(d.decision);
}
export function cleanPairing(data,request){
  const bad=()=>{throw Error('Unverified pairing state')};
  const allowed={
    channel:['start','stop'],dm:['acceptDM','dismissDM'],device:['acceptDevice','rejectDevice'],
    surface:['allowStatus','rejectStatus'],paired:['revoke']
  };
  const states={channel:['missing','stopped','running','disabled','unavailable'],dm:['waiting'],device:['waiting'],
    surface:['status','restricted'],paired:['connected','offline','unknown']};
  if(request.action==='pairing.decide'){
    if(data?.ref!==request.ref||data.decision!==request.decision||data.confirmed!==true)bad();
    return {ref:request.ref,decision:request.decision,confirmed:true};
  }
  if(!Array.isArray(data?.rows)||data.rows.length>96||!Array.isArray(data.unavailable)||
    data.unavailable.length>5||!data.unavailable.every(x=>['channels','requests','devices','nodes','online'].includes(x)))bad();
  const refs=new Set();
  const rows=data.rows.map(({ref,kind,channel,hint,state,actions})=>{
    if(typeof ref!=='string'||!/^[a-f0-9]{64}$/.test(ref)||refs.has(ref)||
       typeof kind!=='string'||!Object.hasOwn(allowed,kind)||!states[kind].includes(state)||
       !(['channel','dm'].includes(kind)?['telegram','slack'].includes(channel):channel===null)||
       typeof hint!=='string'||!/^(?:[0-9a-f]{10}|[A-Z0-9]{4}|-)$/.test(hint)||
       !Array.isArray(actions)||actions.length>2||!actions.every(a=>allowed[kind].includes(a))||
       actions.includes('start')&&state!=='stopped'||actions.includes('stop')&&state!=='running'||
       actions.includes('allowStatus')&&state!=='status')bad();
    refs.add(ref);
    return {ref,kind,channel,hint,state,actions:[...new Set(actions)]};
  });
  return {rows,unavailable:[...new Set(data.unavailable)]};
}

// Bind a confirmation to this signed-in session and a short-lived snapshot.
// Consuming a decision invalidates this entire review, including on timeout.
export function pairingPanel(engine){
  const pending=new Map();
  const fail=(status,code)=>{throw Object.assign(Error(code),{status,code})};
  return async(user,session,d,active)=>{
    if(!user?.id||!session||!active())fail(403,'forbidden');
    for(const [key,value] of pending)if(value.until<=Date.now())pending.delete(key);
    if(d?.action==='pairing.list'&&pairingInput(d)){
      pending.delete(session);
      const report=await engine.request(user,d,'pairing',active);
      if(!active())fail(403,'forbidden');
      if(pending.size>=1024)pending.delete(pending.keys().next().value);
      const ticket=randomBytes(20).toString('hex');
      pending.set(session,{ticket,owner:user.id,until:Date.now()+120000,rows:report.rows});
      return {...report,ticket};
    }
    if(!d||typeof d!=='object'||Array.isArray(d)||!Object.hasOwn(d,'ticket'))fail(400,'invalid');
    const {ticket,...intent}=d;
    if(!pairingInput(intent)||intent.action!=='pairing.decide')fail(400,'invalid');
    const review=pending.get(session);
    if(!review||review.owner!==user.id||review.ticket!==ticket||
       !review.rows.some(x=>x.ref===intent.ref&&x.actions.includes(intent.decision)))fail(409,'conflict');
    pending.delete(session);
    return engine.request(user,intent,'pairing',active);
  };
}
