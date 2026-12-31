import {draftSubtitles,poster,saveFile} from './app-lab.js';
import {mediaEditor} from './media-editor.js';

const brandKey=owner=>'lord-creator-kit-v1:'+owner;
const themes=[['#171842','#faf8ff','#9d94ff'],['#073832','#effefa','#80e8ba'],['#ffefd3','#271e26','#fc865c']];
function brandKit({brand,cta,theme,blocked}){
  if(typeof brand!=='string'||!brand.trim()||brand.length>50||
    typeof cta!=='string'||cta.length>100||typeof blocked!=='string'||blocked.length>400||
    !['0','1','2'].includes(theme))throw Error('required');
  return {brand:brand.trim(),cta:cta.trim(),theme,blocked:blocked.trim()};
}
const normalize=value=>value.normalize('NFKD').replace(/[\p{M}ـ]/gu,'').replaceAll('ة','ه').toLowerCase();
export function contentKit(kit,hook,script,seconds){
  const {brand,theme,cta,blocked}=brandKit(kit);
  if(!hook.trim()||!script.trim())throw Error('required');
  const lines=[hook.trim(),...script.split(/\r?\n/).map(x=>x.trim()),cta].filter(Boolean);
  if(lines.some(s=>s.length>140))throw Error('line');
  const text=lines.join('\n');
  if(blocked.split(/[,،\n]/g).map(x=>normalize(x.trim())).some(x=>x&&normalize(text).includes(x)))throw Error('brand');
  return {brand,theme,cta,headline:hook.trim(),caption:text,subtitles:draftSubtitles(text,seconds)};
}
function frame(ctx,kit,ms){
  const {timeline}=kit.subtitles,entry=timeline.find(item=>ms<item.end)||timeline.at(-1);
  const [bg,fg,accent]=themes[kit.theme];
  ctx.fillStyle=bg;ctx.fillRect(0,0,720,1280);
  ctx.fillStyle=accent;ctx.fillRect(60,185,80,7);
  ctx.fillRect(60,1130,600*Math.min(1,ms/timeline.at(-1).end),6);
  const label=(s,size,y,color)=>{
    ctx.font='bold '+size+'px system-ui';ctx.textAlign='center';
    ctx.fillStyle=color;ctx.direction=/[\u0600-\u06ff]/.test(s)?'rtl':'ltr';
    ctx.fillText(s,360,y,600);
  };
  label(kit.brand,38,130,accent);
  const lines=[''];
  ctx.font='bold 52px system-ui';
  for(const word of entry.line.split(/\s+/)){
    if(lines.at(-1)&&ctx.measureText(lines.at(-1)+' '+word).width>600&&lines.length<10)lines.push('');
    lines[lines.length-1]=(lines.at(-1)+' '+word).trim();
  }
  lines.forEach((line,i)=>label(line,52,650+(i-(lines.length-1)/2)*76,fg));
}

// An authored caption video, not a camera or display recording. Do not
// return a partial clip after backgrounding, closing or amending the form.
async function renderVideo(kit,canvas,current,signal){
  const mime=typeof MediaRecorder!=='undefined'&&typeof canvas.captureStream==='function'&&
    ['video/webm','video/mp4'].find(m=>MediaRecorder.isTypeSupported(m));
  if(!mime)throw Error('recorder');
  const ms=kit.subtitles.timeline.at(-1).end;
  const stream=canvas.captureStream(24),chunks=[];
  let recorder,timer,deadline,bytes=0;
  try{
    recorder=new MediaRecorder(stream,{mimeType:mime,videoBitsPerSecond:1200000});
    await new Promise((resolve,reject)=>{
      const ctx=canvas.getContext('2d');
      let complete=false;
      const fail=()=>reject(Error('recorder'));
      recorder.ondataavailable=e=>{
        if((bytes+=e.data.size)>32*1024*1024)return fail();
        if(e.data.size)chunks.push(e.data);
      };
      recorder.onerror=fail;
      recorder.onstop=()=>complete&&chunks.length?resolve():fail();
      signal.addEventListener('abort',fail,{once:true});
      const began=performance.now();
      recorder.start(500);
      frame(ctx,kit,0);
      timer=setInterval(()=>{
        if(!current()||signal.aborted||document.hidden)return fail();
        const elapsed=performance.now()-began;
        if(elapsed>=ms){
          clearInterval(timer);complete=true;
          if(recorder.state==='recording')recorder.stop();else fail();
        }else frame(ctx,kit,elapsed);
      },40);
      deadline=setTimeout(fail,ms+5000);
    });
    return new Blob(chunks,{type:mime});
  }finally{
    clearInterval(timer);clearTimeout(deadline);
    if(recorder?.state==='recording')recorder.stop();
    stream.getTracks().forEach(track=>track.stop());
  }
}
export function creatorStudio({owner,live,t,field,form,el,button,preview,val,action,help,signal}){
  const name=brandKey(owner());
  const brand=field(t('اسم العلامة','Brand name'),'text',50);
  const cta=field(t('خاتمة اختيارية','Optional call to action'),'text',100);
  const theme=field(t('ألوان العلامة','Brand palette'),[['0',t('ليلي','Night')],['1',t('نعناعي','Mint')],['2',t('برتقالي','Apricot')]]);
  const blocked=field(t('عبارات ممنوعة مفصولة بفاصلة، اختياري','Avoid these phrases, comma-separated (optional)'),'text',400);
  const fields={brand,cta,theme,blocked};
  try{
    const previous=brandKit(JSON.parse(localStorage.getItem(name)));
    for(const key of Object.keys(fields))fields[key].value=previous[key];
  }catch{}
  function profile(){return brandKit(Object.fromEntries(Object.entries(fields).map(([k,f])=>[k,f.value])))}
  help(t('حفظ الهوية اختياري، لهذا الحساب في هذا المتصفح فقط. لا يُحفظ النص أو الفيديو. لا تستخدم معلومات سرية على جهاز مشترك.',
    'Saving is optional and scoped to this account in this browser. Scripts and clips are not stored. Avoid private details on shared devices.'));
  const kitStatus=el('small');kitStatus.setAttribute('aria-live','polite');
  const controls=el('div',undefined,'apps-actions');
  controls.append(button(t('حفظ الهوية','Save brand'),()=>{
    if(!live())return;
    if(!brand.value.trim()){brand.focus();return}
    try{localStorage.setItem(name,JSON.stringify(profile()));kitStatus.textContent=t('حُفظت الهوية على هذا الجهاز','Brand saved on this device')}
    catch{kitStatus.textContent=t('تعذر الحفظ هنا','Could not save on this device')}
  }),button(t('نسيان الهوية','Forget brand'),()=>{
    if(!live())return;
    try{
      localStorage.removeItem(name);
      for(const input of [brand,cta,blocked])input.value='';
      theme.value='0';form.dispatchEvent(new Event('input'));
      kitStatus.textContent=t('حُذفت الهوية المحفوظة','Saved brand removed');
    }catch{kitStatus.textContent=t('تعذر الحذف من الجهاز','Could not clear device storage')}
  }),kitStatus);
  form.append(controls);
  const hook=field(t('عنوان البداية','Opening hook'),'text',100),script=field(t('النص، سطر لكل مشهد','Script, one line per scene'),'area',3000);
  const length=field(t('المدة بالثواني','Duration in seconds'),'number');length.min='1';length.max='60';length.value='20';
  help(t('أنشئ غلافًا ومنشورًا وترجمة موقّتة وفيديو رأسيًا صامتًا بنصك. دون نشر تلقائي. أبقِ النافذة ظاهرة حتى يكتمل التسجيل.',
    'Create a cover, post, timed captions and silent vertical video from your own text. No automatic publishing. Keep this window in front during recording.'));
  function prepare(){
    if(!length.checkValidity())throw Error('length');
    return contentKit(profile(),val(hook),val(script),val(length));
  }
  const clip=el('details',undefined,'local-report'),input=el('input'),label=el('label',t('فيديو محلي','Device video'));
  input.type='file';input.accept='.mp4,.webm,.mov,.m4v';label.append(input);
  const box=el('div');
  clip.append(el('summary',t('قص مقطع منفصل من فيديو على جهازي','Trim a separate clip from my device')),label,box);
  let url,editor,player,rendered;
  function release(){
    editor?.dispose();editor=null;
    if(player){player.pause();player.removeAttribute('src');player.load();player=null}
    if(url)URL.revokeObjectURL(url);
    url=null;box.replaceChildren();
  }
  function revoke(){if(rendered)URL.revokeObjectURL(rendered);rendered=null}
  signal.addEventListener('abort',()=>{release();revoke()},{once:true});
  form.addEventListener('input',()=>revoke());
  input.onchange=()=>{
    release();
    const f=input.files[0];
    if(!live()||!f)return;
    if(!f.size||f.size>250*1024*1024){box.textContent=t('الحد ٢٥٠ ميجابايت','Limit 250 MB');return}
    url=URL.createObjectURL(f);
    player=el('video');player.src=url;player.controls=true;player.playsInline=true;
    editor=mediaEditor({source:player,kind:'video',el:(tag,value,cls)=>el(tag,value??undefined,cls),tr:t,live});
    box.append(player,editor.box);
  };
  form.append(clip);
  action(t('تجهيز الغلاف والمنشور والترجمة','Prepare cover, post and subtitles'),current=>{
    const kit=prepare(),cover=poster({...kit,caption:kit.cta,square:false});
    const save=(label,blob,name)=>button(label,()=>{if(current())saveFile(blob,name)});
    revoke();
    preview.replaceChildren(cover,el('pre',kit.caption),
      button(t('تنزيل الغلاف PNG','Download cover PNG'),()=>cover.toBlob(b=>{if(current()&&cover.isConnected)saveFile(b,'Lord-cover.png')})),
      save(t('تنزيل المنشور','Download post'),new Blob([kit.caption],{type:'text/plain;charset=utf-8'}),'Lord-post.txt'),
      save(t('تنزيل الترجمة SRT','Download SRT'),new Blob([kit.subtitles.text],{type:'application/x-subrip;charset=utf-8'}),'Lord-subtitles.srt'));
  },true);
  action(t('إنتاج الفيديو الرأسي','Render vertical video'),async current=>{
    const kit=prepare(),canvas=el('canvas');
    revoke();canvas.width=720;canvas.height=1280;
    const stop=new AbortController();
    preview.replaceChildren(canvas,button(t('إيقاف التسجيل','Stop recording'),()=>stop.abort()));
    const video=await renderVideo(kit,canvas,current,AbortSignal.any([stop.signal,signal]));
    if(!current())return;
    const result=el('video',undefined,'creator-preview');result.controls=true;result.playsInline=true;
    rendered=URL.createObjectURL(video);result.src=rendered;
    preview.replaceChildren(result,button(t('تنزيل الفيديو','Download video'),()=>{
      if(current()&&result.isConnected)saveFile(video,'Lord-story.'+video.type.split('/')[1]);
    }));
  });
}
