// Called after public Social content renders, never from the workspace, DMs,
// administrative views, profiles, search results or private browser.
let release=()=>{};
export function clearPlacements(){release();release=()=>{}}

function native(surface,unit=''){
  try{
    const bridge=surface==='android'?window.LordNativeAds:
      surface==='ios'?window.webkit?.messageHandlers?.LordNativeAds:null;
    bridge?.postMessage(JSON.stringify({unit}));
  }catch{/* Older clients do not have a native banner bridge. */}
}
export function showPlacements({container,surface,tr}){
  clearPlacements();
  const social=container.closest('#social');
  const posts=[...container.querySelectorAll(':scope > article.post')];
  if(!social||!posts.length)return;
  const mobile=surface==='android'||surface==='ios';
  const controller=new AbortController(),{signal}=controller;
  const desktop=matchMedia('(min-width: 1280px)');
  const visible=()=>!signal.aborted&&posts[0].isConnected&&!social.hidden&&
    location.hash==='#social'&&!document.hidden&&!document.querySelector('dialog[open]')&&
    ['all','discover','following'].includes(social.dataset.socialView);
  let version=0,signature='',pending;
  const frames=new Map();
  function remove(frame){
    const record=frames.get(frame);if(!record)return;
    clearTimeout(record.timeout);observer.unobserve(record.box);
    record.box.remove();
    frames.delete(frame);
    if(!social.querySelector('.lord-placement-rail'))social.classList.remove('with-inventory');
  }
  function unmount(){
    signature='';
    for(const frame of frames.keys())remove(frame);
    if(mobile)native(surface);
  }
  function mount(slot,after){
    const box=document.createElement('aside'),label=document.createElement('small');
    const frame=document.createElement('iframe');
    label.textContent=tr('إعلان','Advertisement');
    box.className='lord-placement lord-placement-'+slot;
    frame.title=label.textContent;frame.width='320';frame.height='250';
    frame.referrerPolicy='no-referrer';
    frame.setAttribute('sandbox','allow-scripts allow-popups allow-popups-to-escape-sandbox');
    box.append(label,frame);
    if(slot==='rail'){social.classList.add('with-inventory');social.append(box)}
    else after.after(box);
    if(box.clientWidth<300){box.remove();if(slot==='rail')social.classList.remove('with-inventory');return}
    const record={box};
    frames.set(frame,record);
    observer.observe(box);
  }
  const observer=new IntersectionObserver(entries=>{
    for(const e of entries){
      if(!e.isIntersecting||!visible())continue;
      const frame=e.target.querySelector('iframe'),record=frames.get(frame);
      if(!record||frame.hasAttribute('src'))continue;
      observer.unobserve(e.target);
      const slot=e.target.classList.contains('lord-placement-rail')?'rail':'feed';
      frame.src='/api/ads/slot?'+new URLSearchParams({surface,slot});
      record.timeout=setTimeout(()=>remove(frame),12000);
    }
  },{rootMargin:'240px 0px'});
  window.addEventListener('message',event=>{
    if(event.origin!=='null'||event.data?.type!=='lord-gam'||![0,50,250].includes(event.data.height))return;
    for(const [frame,record] of frames){
      if(!event.source||event.source!==frame.contentWindow)continue;
      clearTimeout(record.timeout);
      if(event.data.height===0){remove(frame);return}
      frame.height=String(event.data.height);record.box.classList.add('filled');return;
    }
  },{signal});
  function stop(){
    version++;pending?.abort();unmount();observer.disconnect();
  }
  async function update(){
    // A background tab or an open dialog must not refresh filled web slots.
    // Recheck policy on return and observe only slots still awaiting a request.
    if(!mobile&&!signal.aborted&&posts[0].isConnected&&!social.hidden&&
        location.hash==='#social'&&(document.hidden||document.querySelector('dialog[open]'))){
      version++;pending?.abort();observer.disconnect();return;
    }
    if(!visible()){stop();return}
    const ticket=++version;
    pending?.abort();
    const current=pending=new AbortController();
    const timeout=setTimeout(()=>current.abort(),7000);
    try{
      const response=await fetch('/api/ads/delivery?surface='+surface,{
        signal:pending.signal,cache:'no-store',redirect:'error',mode:'same-origin',referrerPolicy:'no-referrer'});
      if(!response.ok)throw Error();
      const cfg=await response.json();
      if(signal.aborted||ticket!==version)return;
      if(!visible()||!cfg.enabled){
        unmount();
        if(!cfg.enabled)container.querySelectorAll('.sponsor').forEach(n=>n.remove());
        return;
      }
      if(mobile){native(surface,cfg.feed||'');return}
      const rail=desktop.matches&&cfg.rail;
      const key=JSON.stringify([cfg.feed,rail,cfg.interval]);
      if(signature===key){
        for(const [frame,record] of frames)if(!frame.hasAttribute('src'))observer.observe(record.box);
        return;
      }
      unmount();observer.disconnect();signature=key;
      if(rail)mount('rail');
      if(cfg.feed&&Number.isInteger(cfg.interval)&&cfg.interval>=3){
        // Cap density and avoid displaying two adjacent ads around a direct sponsorship.
        const start=container.querySelector('.sponsor')?3+cfg.interval:Math.min(cfg.interval,posts.length);
        let count=0;
        for(let i=start;i<=posts.length&&count<3;i+=cfg.interval){
          if(i<2)continue;
          mount('feed',posts[i-1]);count++;
        }
      }
    }catch{if(!signal.aborted&&ticket===version)unmount()}
    finally{clearTimeout(timeout)}
  }
  const timer=setInterval(update,30000);
  const changes=new MutationObserver(update);
  for(const dialog of document.querySelectorAll('dialog'))changes.observe(dialog,{attributes:true,attributeFilter:['open']});
  document.addEventListener('visibilitychange',update,{signal});
  window.addEventListener('pagehide',stop,{signal});
  window.addEventListener('pageshow',update,{signal});
  desktop.addEventListener('change',update,{signal});
  release=()=>{controller.abort();clearInterval(timer);changes.disconnect();stop()};
  void update();
}
