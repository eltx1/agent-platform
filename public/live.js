const el=(t,text='',cls='')=>{const n=document.createElement(t);n.textContent=text;n.className=cls;return n};
export function livePanel({request,lang,report}){
 const root=document.getElementById('livePanel');
 const tr=(ar,en)=>lang()==='ar'?ar:en;
 const api=data=>request('/api/live',data);
 let owner='',session=null,timer,generation=0,busy=false;
 const status=el('p','','muted'),stage=el('div','','room-stage'),list=el('div','','room-list'),controls=el('div','','suite-row');
 const stop=stream=>stream?.getTracks().forEach(t=>t.stop());
 const error=()=>status.textContent=tr('تعذر الاتصال. راجع صلاحيات الجهاز وحالة الغرفة.','Connection unavailable. Check device permissions and room status.');
 function button(label,fn,cls=''){
   const b=el('button',label,cls);b.type='button';b.onclick=async()=>{b.disabled=true;
    try{await fn()}catch{error()}finally{b.disabled=false}};
   return b;
 }
 const send=(s,action,data={})=>api({action,room:s.room.id,self:s.self,...data});
 function remove(s,id){
    const peer=s.peers.get(id);if(!peer)return;
    peer.close();peer.element?.remove();s.peers.delete(id);
 }
 function leave(quiet=false){
   clearTimeout(timer);generation++;
   const s=session;session=null;busy=false;
   if(s){
     stop(s.stream);for(const id of s.peers.keys())remove(s,id);
     const body=JSON.stringify({action:'leave',room:s.room.id,self:s.self});
     fetch('/api/live',{method:'POST',headers:{'Content-Type':'application/json'},body,keepalive:true}).catch(()=>{});
   }
   stage.replaceChildren();controls.replaceChildren();list.replaceChildren();status.textContent='';
   if(!quiet&&owner)home();
 }
 function media(stream,muted){
   const node=el(stream.getVideoTracks().length?'video':'audio');
   node.autoplay=node.playsInline=true;node.muted=muted;node.controls=!muted;node.srcObject=stream;
   stage.append(node);node.play().catch(()=>{});return node;
 }
 async function signal(s,id,peer){
   if(peer.iceGatheringState!=='complete')await new Promise(resolve=>{
     const timer=setTimeout(resolve,4000);
     peer.onicegatheringstatechange=()=>{if(peer.iceGatheringState==='complete'){clearTimeout(timer);resolve()}};
   });
   if(session!==s||s.peers.get(id)!==peer)return;
   const {type,sdp}=peer.localDescription;
   await send(s,'signal',{target:id,type,sdp,epoch:peer.selfEpoch,toEpoch:peer.remoteEpoch});
 }
 function peers(s,members,signals){
   const me=members.find(m=>m.id===s.self);
   if(!me)throw Error();
   for(const [id,pc] of s.peers){
     const who=members.find(m=>m.id===id);
     if(!who||pc.selfEpoch!==me.epoch||pc.remoteEpoch!==who.epoch||(!me.speaker&&!who.speaker))remove(s,id);
   }
   if(!me.speaker&&!me.hand&&s.stream){stop(s.stream);s.stream=null}
   for(const who of members){
     if(who===me||(!who.speaker&&!me.speaker)||s.peers.has(who.id))continue;
     const id=who.id,pc=new RTCPeerConnection(s.config);
     s.peers.set(id,pc);pc.selfEpoch=me.epoch;pc.remoteEpoch=who.epoch;
     pc.onconnectionstatechange=()=>{
       if(session!==s||pc.connectionState!=='failed')return;
       status.textContent=tr('الاتصال المباشر اتقطع. اخرج وادخل تاني.','Peer connection failed. Leave and rejoin.');
     };
     const got=new MediaStream();
     pc.ontrack=event=>{
       if(s.peers.get(id)!==pc||!who.speaker||(event.track.kind==='video'&&(s.room.kind!=='video'||id!==s.host)))return;
       got.addTrack(event.track);
       if(!pc.element||event.track.kind==='video'){pc.element?.remove();pc.element=media(got,false)}
     };
     if(me.speaker&&s.stream)for(const track of s.stream.getTracks())pc.addTrack(track,s.stream);
     if(me.speaker&&(!who.speaker||me.id<id)){
       (async()=>{await pc.setLocalDescription(await pc.createOffer());await signal(s,id,pc)})().catch(()=>{if(session===s)error()});
     }
   }
   for(const packet of signals){
     const pc=s.peers.get(packet.from);
     if(!pc||pc.remoteEpoch!==packet.epoch||me.epoch!==packet.toEpoch)continue;
     (async()=>{
       await pc.setRemoteDescription({type:packet.type,sdp:packet.sdp});
       if(packet.type==='offer'){await pc.setLocalDescription(await pc.createAnswer());await signal(s,packet.from,pc)}
     })().catch(()=>{if(session===s)error()});
   }
   const signature=JSON.stringify(members);
   if(signature===s.signature)return;
   s.signature=signature;list.replaceChildren();
   const host=s.self===s.host;
   if(s.stream)for(const t of s.stream.getAudioTracks())t.enabled=me.speaker&&!s.mute;
   if(me.speaker&&s.stream){
     const toggle=button('',()=>{
       s.mute=!s.mute;for(const t of s.stream.getAudioTracks())t.enabled=!s.mute;label();
     });
     const label=()=>toggle.textContent=s.mute?tr('تشغيل الميكروفون','Unmute'):tr('كتم الميكروفون','Mute');
     label();list.append(toggle);
   }
   if(!host&&s.room.kind==='voice')list.append(button(me.speaker?tr('اترك الميكروفون','Stop speaking'):me.hand?tr('إلغاء الطلب','Lower hand'):tr('طلب التحدث','Ask to speak'),async()=>{
     if(!me.speaker&&!me.hand){
       const stream=await navigator.mediaDevices.getUserMedia({audio:true});
       if(session!==s){stop(stream);return}
       for(const t of stream.getTracks())t.enabled=false;
       s.stream=stream;s.mute=true;
     }
     try{await send(s,'hand')}catch(e){stop(s.stream);s.stream=null;throw e}
   }));
   for(const m of members){
     const line=el('div','','suite-row');
     line.append(el('strong','@'+m.handle),el('small',m.id===s.host?tr('المضيف','Host'):m.speaker?tr('متحدث','Speaker'):m.hand?tr('يطلب التحدث','Wants to speak'):tr('متابع','Audience')));
     if(host&&m!==me){
       if(m.hand||m.speaker)line.append(button(m.hand?tr('السماح بالتحدث','Invite to speak'):tr('إرجاع للمستمعين','Move to audience'),()=>send(s,'speaker',{target:m.id})));
       line.append(button(tr('إزالة','Remove'),()=>send(s,'kick',{target:m.id})));
     }
     list.append(line);
   }
 }
 async function poll(s){
   if(session!==s)return;
   try{
     const d=await send(s,'poll');if(session!==s)return;
     peers(s,d.members,d.signals);s.failures=0;
   }catch(e){
     if(session!==s)return;
     if(e.message==='not_found'||++s.failures>=3){leave();status.textContent=tr('انتهت الجلسة.','Session ended.');return}
   }
   if(session===s)timer=setTimeout(()=>poll(s),1500);
 }
 async function enter(kind,title,room){
   if(busy||session||!owner)return;
   if(!window.RTCPeerConnection||!navigator.mediaDevices)throw Error();
   if(!room&&!title.trim())throw Error();
   if(!confirm(tr('غرفة عامة لأعضاء المنصة. الاتصال المباشر قد يكشف عنوان IP للمشاركين ويستخدم خدمة Google STUN. يمكن للآخرين تسجيل البث. هل تريد المتابعة؟','Open to platform members. A direct connection can reveal your IP to peers and uses Google STUN. Others can record media. Continue?')))return;
   busy=true;const version=++generation;let stream;
   try{
     if(!room)stream=await navigator.mediaDevices.getUserMedia({audio:true,video:kind==='video'?{width:{ideal:640},height:{ideal:360},frameRate:{ideal:18}}:false});
     if(version!==generation){stop(stream);return}
     const joined=await api({action:room?'join':'create',consent:true,kind,title,room});
     if(version!==generation){stop(stream);await send(joined,'leave');return}
     const s=session={...joined,stream,mute:false,peers:new Map(),failures:0};
     root.replaceChildren(controls,stage,status,list);
     controls.replaceChildren(el('strong',s.room.title),button(room?tr('خروج','Leave'):tr('إنهاء البث','End room'),()=>leave()));
     status.textContent=tr('الجلسة مباشرة','Live now');
     if(stream&&kind==='video')media(stream,true);
     poll(s);
   }catch(e){stop(stream);if(session)leave();throw e}
   finally{busy=false}
 }
 async function browse(){
   const version=generation,{rooms}=await api({action:'list'});
   if(version!==generation||session)return;
   list.replaceChildren();
   if(!rooms.length)list.append(el('p',tr('مفيش جلسات مباشرة دلوقتي.','No live rooms right now.')));
   for(const r of rooms)list.append(button((r.kind==='video'?tr('فيديو','Video'):tr('صوت','Voice'))+' · '+r.title+' · @'+r.host+' · '+r.count+'/6',()=>enter(r.kind,'',r.id)));
 }
 function home(){
   const open=button(tr('بث مباشر ومساحات صوتية','Live video & voice spaces'),async()=>{
     const input=el('input');input.maxLength=80;input.placeholder=tr('عنوان الجلسة','Room title');input.setAttribute('aria-label',input.placeholder);
     controls.replaceChildren(input,button(tr('بدء فيديو','Start video'),()=>enter('video',input.value)),button(tr('بدء مساحة صوتية','Start voice space'),()=>enter('voice',input.value)),button(tr('تحديث','Refresh'),browse),button(tr('إغلاق','Close'),()=>leave()));
     status.textContent=tr('حتى ٦ أعضاء لمدة ساعة. مغادرة صفحة المجتمع تقفل الجلسة.','Up to six members for one hour. Leaving Social closes your session.');
     root.replaceChildren(controls,status,list);await browse();
   });
   root.replaceChildren(open,status);
 }
 window.addEventListener('pagehide',()=>leave(true));
 return {sync(handle){
   if(owner!==handle){leave(true);owner=handle}
   root.hidden=!owner;
   if(owner&&!session&&!busy)home();
 }};
}
