// Import on the publisher's dedicated ad origin. Invoke only after the hosting
// page's approved consent flow permits an ad request. Never embed in the app shell.
export function mountGamSlot(container,unitPath,sizes=[[300,250]]){
  if(!container?.isConnected||container.dataset.gamSlot)throw Error('An unused mounted container is required');
  if(!/^\/[0-9]+(?:,[0-9]+)?\/[\w./-]+$/.test(unitPath))throw Error('Invalid inventory path');
  if(!sizes.length||!sizes.every(s=>Array.isArray(s)&&s.length===2&&s.every(n=>Number.isInteger(n)&&n>0)))throw Error('Invalid slot size');
  const gpt=window.googletag=window.googletag||{cmd:[]};
  const id='slot-'+crypto.randomUUID();container.id=id;container.dataset.gamSlot=id;
  let slot,disposed=false;
  gpt.cmd.push(()=>{
    if(disposed)return;
    slot=gpt.defineSlot(unitPath,sizes,id);
    if(!slot)return;
    slot.addService(gpt.pubads());
    gpt.enableServices();
    gpt.display(id);
  });
  if(!document.querySelector('script[src="https://securepubads.g.doubleclick.net/tag/js/gpt.js"]')){
    const script=document.createElement('script');script.async=true;script.crossOrigin='anonymous';
    script.src='https://securepubads.g.doubleclick.net/tag/js/gpt.js';document.head.append(script);
  }
  return ()=>{disposed=true;gpt.cmd.push(()=>{if(slot)gpt.destroySlots([slot]);});delete container.dataset.gamSlot;};
}
