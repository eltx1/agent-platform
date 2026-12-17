import {randomUUID,createHmac} from 'node:crypto';
const fail=(status=400,code='invalid')=>{throw Object.assign(Error(code),{status,code})};
// Only signaling is held in process memory. Never log or persist media, ICE candidates or SDP.
export function liveRooms(db,{now=Date.now,env=process.env}={}){
  const rooms=new Map(),ttl=30000,life=3600000,max=6;
  const excluded=db.prepare('SELECT 1 FROM social_exclusions WHERE viewer=? AND excluded=?');
  const blocked=(a,b)=>Boolean(excluded.get(a,b)||excluded.get(b,a));
  const canJoin=(r,id)=>!r.banned.has(id)&&![...r.members.values()].some(m=>blocked(id,m.owner));
  function ice(id){
    const url=env.LIVE_TURN_URL,secret=env.LIVE_TURN_SECRET;
    if(url&&/^turns?:[a-z0-9.-]+:\d+(?:\?transport=(?:tcp|udp))?$/i.test(url)&&secret?.length>=32){
      const username=Math.floor(now()/1000+4000)+':'+id;
      return {iceTransportPolicy:'relay',iceServers:[{urls:url,username,credential:createHmac('sha1',secret).update(username).digest('base64')}]};
    }
    return {iceServers:[{urls:'stun:stun.l.google.com:19302'}]};
  }
  function sweep(){
    for(const r of rooms.values()){
      if(r.created+life<=now()||!r.members.has(r.host)||r.members.get(r.host).seen+ttl<=now()){rooms.delete(r.id);continue}
      const prior=[];
      for(const m of r.members.values()){
        if(m.seen+ttl<=now()||prior.some(o=>blocked(o,m.owner)))r.members.delete(m.id);
        else prior.push(m.owner);
      }
    }
  }
  const brief=r=>({id:r.id,title:r.title,kind:r.kind,host:r.members.get(r.host).handle,count:r.members.size,created:r.created});
  function list(user){
    sweep();
    return [...rooms.values()].filter(r=>canJoin(r,user.id)).map(brief);
  }
  function action(user,session,d){
    sweep();
    const {action}=d;
    if(action==='list')return {rooms:list(user)};
    let r=rooms.get(d.room);
    if(action==='create'||action==='join'){
      if(d.consent!==true)fail(403,'forbidden');
      for(const room of rooms.values())if([...room.members.values()].some(m=>m.owner===user.id))fail(409,'already_live');
      const id=randomUUID();
      if(action==='create'){
        if(rooms.size>=100||typeof d.title!=='string'||!d.title.trim()||d.title.length>80||!['video','voice'].includes(d.kind))fail();
        r={id:randomUUID(),host:id,title:d.title.trim(),kind:d.kind,members:new Map(),created:now(),banned:new Set()};
        rooms.set(r.id,r);
      }
      if(!r||!canJoin(r,user.id))fail(404,'not_found');
      if(r.members.size>=max)fail(409,'room_full');
      r.members.set(id,{id,session,owner:user.id,handle:user.handle,seen:now(),queue:[],speaker:r.host===id,hand:false,epoch:0});
      return {room:brief(r),self:id,host:r.host,config:ice(id)};
    }
    const me=r?.members.get(d.self);
    if(!me||me.owner!==user.id||me.session!==session)fail(404,'not_found');
    if(action==='leave'){
      if(me.id===r.host)rooms.delete(r.id);else r.members.delete(me.id);
      return {ok:true};
    }
    if(action==='hand'&&me.id!==r.host&&r.kind==='voice'){
      me.hand=!me.hand;if(me.speaker){me.speaker=false;me.hand=false;me.epoch++}return {ok:true};
    }
    const target=r.members.get(d.target);
    if(['kick','speaker'].includes(action)){
      if(r.host!==me.id||!target||target===me)fail(403,'forbidden');
      if(action==='kick'){r.members.delete(target.id);r.banned.add(target.owner)}
      else{
        if(r.kind!=='voice'||(!target.hand&&!target.speaker))fail(403,'forbidden');
        target.speaker=!target.speaker;target.hand=false;target.epoch++;
      }
      return {ok:true};
    }
    if(action==='signal'){
      if(!target||target===me||d.epoch!==me.epoch||d.toEpoch!==target.epoch||(!me.speaker&&!target.speaker))fail(403,'forbidden');
      if(!['offer','answer'].includes(d.type)||typeof d.sdp!=='string'||!d.sdp.startsWith('v=0')||d.sdp.length>32000||target.queue.length>=12)fail();
      target.queue.push({from:me.id,type:d.type,sdp:d.sdp,epoch:me.epoch,toEpoch:target.epoch});
      return {ok:true};
    }
    if(action!=='poll')fail();
    me.seen=now();
    return {members:[...r.members.values()].map(({id,handle,speaker,hand,epoch})=>({id,handle,speaker,hand,epoch})),
      signals:me.queue.splice(0).filter(s=>s.toEpoch===me.epoch&&r.members.get(s.from)?.epoch===s.epoch)};
  }
  return {action,list,sweep};
}
