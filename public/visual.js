// Local artwork and shortcuts only. Never copy message text or prefetch an account.
const $=id=>document.getElementById(id);
const scene=document.querySelector('.demo-top');
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
if(matchMedia('(hover:hover) and (pointer:fine)').matches){
  let frame=0;
  scene.addEventListener('pointermove',event=>{
    if(frame||reduced.matches)return;
    frame=requestAnimationFrame(()=>{
      frame=0;
      const bounds=scene.getBoundingClientRect();
      if(!bounds.width||!bounds.height)return;
      scene.style.setProperty('--bank',((event.clientX-bounds.left)/bounds.width-.5)*27+'deg');
      scene.style.setProperty('--pitch',(.5-(event.clientY-bounds.top)/bounds.height)*23+'deg');
    });
  });
  scene.addEventListener('pointerleave',()=>{
    cancelAnimationFrame(frame);frame=0;
    for(const name of ['--bank','--pitch'])scene.style.removeProperty(name);
  });
}
for(const control of document.querySelectorAll('[data-example]')){
  control.addEventListener('click',()=>{
    if(!reduced.matches)$('demoOutput').animate?.([{opacity:.5,transform:'translateY(5px)'},{opacity:1,transform:'none'}],{duration:210});
  });
}

// One searchable list routes to existing controls, including their permission
// checks, unsaved-work confirmation, and translated names.
const entry=document.createElement('button');
entry.type='button';
entry.id='quickFind';
entry.setAttribute('aria-haspopup','dialog');
entry.setAttribute('aria-keyshortcuts','Control+k Meta+k');
const dialog=document.createElement('dialog');
dialog.id='jumpTo';
dialog.setAttribute('aria-labelledby','jumpTitle');
const title=document.createElement('h2'),close=document.createElement('button');
title.id='jumpTitle';close.type='button';close.textContent='×';close.onclick=()=>dialog.close();
const query=document.createElement('input');
query.type='search';query.autocomplete='off';query.autofocus=true;
const results=document.createElement('div');
dialog.append(title,close,query,results);
document.body.append(dialog);
document.querySelector('header > .brand').after(entry);
function translate(){
  const ar=document.documentElement.lang==='ar';
  entry.textContent=ar?'انتقل إلى':'Jump to';
  entry.title=entry.textContent+' (Ctrl / ⌘ K)';
  title.textContent=entry.textContent;
  query.placeholder=ar?'ابحث عن صفحة أو أداة':'Find a page or tool';
  query.setAttribute('aria-label',query.placeholder);
  close.setAttribute('aria-label',ar?'إغلاق':'Close');
  if(dialog.open)render();
}
translate();
new MutationObserver(translate).observe(document.documentElement,{attributes:true,attributeFilter:['lang']});
function accessible(el){
  return el&&!el.disabled&&!el.closest('[hidden]')&&el.getClientRects().length>0;
}
function render(){
  results.replaceChildren();
  for(const id of ['agentNav','agentMode','chatMode','openStudio','openBrowser','runsButton','socialNav','plansNav','walletNav','adminNav','securityAccess']){
    const target=$(id);
    if(!accessible(target))continue;
    const label=target.textContent.trim();
    if(!label||!label.toLowerCase().includes(query.value.trim().toLowerCase()))continue;
    const route=document.createElement('button');
    route.type='button';route.textContent=label;
    route.onclick=()=>{
      dialog.close();
      if(document.body.classList.contains('guest')||!accessible(target))return;
      target.focus({preventScroll:true});
      target.click();
    };
    results.append(route);
  }
  if(!results.childElementCount)results.textContent=document.documentElement.lang==='ar'?'لا توجد نتائج':'No matches';
}
entry.onclick=()=>{
  if(document.body.classList.contains('guest')||document.querySelector('dialog[open]'))return;
  query.value='';render();dialog.showModal();query.focus();
};
query.oninput=render;
dialog.addEventListener('keydown',event=>{
  const buttons=[...results.querySelectorAll('button')];
  if(!buttons.length||event.isComposing)return;
  if(event.key==='Enter'&&event.target===query){event.preventDefault();buttons[0].click()}
  if(!['ArrowUp','ArrowDown'].includes(event.key))return;
  event.preventDefault();
  const i=buttons.indexOf(event.target);
  buttons[event.key==='ArrowDown'?(i+1)%buttons.length:i<=0?buttons.length-1:i-1].focus();
});
document.addEventListener('keydown',event=>{
  if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k'&&!event.altKey&&!event.isComposing&&
     !event.repeat&&!event.defaultPrevented&&!document.querySelector('dialog[open]')&&accessible(entry)){
    event.preventDefault();entry.click();
  }
});

// A local illustration of a folded ribbon. Sample each strand in 3D and
// project it into a bounded backing store. Only the finished canvas moves.
function drawSky(canvas) {
  const ctx=canvas.getContext('2d');
  if(!ctx)return;
  const W=canvas.width,H=canvas.height,pi=Math.PI;
  let seed=361;
  const rand=()=>((seed=seed*16807%2147483647)/2147483647);
  for(let i=0;i<152;i++){
    const x=rand()*W,y=rand()*H,size=rand()**3*1.7+.3;
    ctx.fillStyle='rgba(238,242,255,'+(.16+rand()*.64)+')';
    ctx.fillRect(x,y,size,size);
  }
  const grad=ctx.createLinearGradient(0,0,W,H);
  ['#50deff','#438bff','#9586ff','#cb90fa','#ff9784','#ffc684'].forEach((v,i)=>grad.addColorStop(i/5,v));
  ctx.globalCompositeOperation='lighter';
  ctx.strokeStyle=grad;
  for(let band=0;band<2;band++){
    for(let strand=0;strand<86;strand++){
      const s=strand/85-.5;
      ctx.globalAlpha=.17+.34*Math.abs(s);
      ctx.lineWidth=strand%12===0?1.28:.56;
      ctx.beginPath();
      for(let j=0;j<=200;j++){
        const t=j/200,angle=t*2.6*pi+.45+band*.68;
        const z=s*Math.sin(angle)*154;
        const x=875*t-30+z*.41;
        const y=H*.56+Math.cos(t*2.05*pi+.32)*66-85*t+band*43+s*Math.cos(angle)*139+z*.32;
        ctx.lineTo(x,y);
      }
      ctx.stroke();
    }
  }
  ctx.globalAlpha=.85;
  for(const [x,y,r] of [[520,53,7],[223,193,5],[710,229,8],[372,244,4]]){
    ctx.fillStyle='#e7f4ff';
    ctx.beginPath();
    ctx.moveTo(x-r,y);ctx.quadraticCurveTo(x,y,x,y-r*1.5);
    ctx.quadraticCurveTo(x,y,x+r,y);ctx.quadraticCurveTo(x,y,x,y+r*1.5);
    ctx.quadraticCurveTo(x,y,x-r,y);ctx.fill();
  }
}
document.querySelectorAll('canvas.sky-art').forEach(drawSky);
