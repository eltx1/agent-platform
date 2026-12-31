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
// Timing stays in integer milliseconds for the render, preview and SRT clock.
export function mediaTimeline(items,seconds){
  const end=Number(seconds)*1000;
  const fail=()=>{throw Error('timeline')};
  if(!Array.isArray(items)||items.length>8||!Number.isInteger(end)||end<1000||end>60000)fail();
  if(!items.length)return [];
  const parse=s=>{
    if(!/^\d{1,4}(?:\.\d{1,3})?$/.test(s))fail();
    return Math.round(Number(s)*1000);
  };
  const parts=items.map(({duration,offset})=>({duration:duration===''?null:parse(duration),offset:parse(offset||'0')}));
  const free=parts.filter(x=>x.duration===null).length;
  let remaining=end-parts.reduce((n,x)=>n+(x.duration||0),0);
  if((!free&&remaining)||remaining<free*500)fail();
  let start=0,left=free;
  return parts.map(({duration,offset})=>{
    if(duration===null){duration=Math.round(remaining/left--);remaining-=duration}
    if(duration<500)fail();
    const slot={start,end:start+duration,offset};
    start+=duration;
    return slot;
  });
}

function timelinePanel({t,el,button,form,length}){
  const box=el('details',undefined,'local-report'),list=el('div'),message=el('small');
  box.dataset.timeline='';message.setAttribute('role','status');
  const items=[];
  const file=(caption,accept,multiple=false)=>{
    const label=el('label',caption),input=el('input');
    input.type='file';input.accept=accept;input.multiple=multiple;
    label.append(input);box.append(label);return input;
  };
  box.append(el('summary',t('إضافة صور وفيديو وتعليق صوتي','Add photos, clips and narration')),
    el('p',t('حتى ٨ مشاهد بإجمالي ١٦٠ ميجابايت، منها ٤ فيديوهات بحد أقصى. اترك مدد المشاهد فارغة لتقسيم الوقت المتبقي. كل مشهد نصف ثانية على الأقل. يُكتم صوت المقاطع وتثبت الصورة الأخيرة لو خلص المقطع بدري.',
      'Up to 8 scenes and 160 MB total, including at most 4 videos. Blank durations split the remaining time. Each scene needs 0.5 s. Clips are muted and hold their last frame when short.')));
  const media=file(t('إضافة صور أو مقاطع من الجهاز','Add photos or video clips'),'.jpg,.jpeg,.png,.webp,.mp4,.webm,.mov,.m4v',true);
  box.append(list,message);
  const voice=file(t('تعليق صوتي اختياري، حتى دقيقتين و١٦ ميجابايت','Optional voice file, up to two minutes and 16 MB'),'.wav,.mp3,.ogg,.m4a,.aac,.webm');
  box.append(el('small',t('يبدأ التعليق من أول المشهد الأول وينتهي مع الفيديو أو الملف، أيهما أقرب. النص والترجمة من كتابتك.',
    'Narration starts at the beginning and ends with the file or video, whichever comes first. The captions use your written script.')));
  form.append(box);
  const invalidate=()=>form.dispatchEvent(new Event('input'));
  const model=()=>mediaTimeline(items,length.value);
  const clock=()=>{
    try{
      const slots=model();
      message.textContent='';
      slots.forEach(({start,end},i)=>list.children[i].querySelector('summary').textContent=
        (i+1)+' · '+(start/1000)+' – '+(end/1000)+' s · '+items[i].file.name);
    }catch{
      message.textContent=t('راجع مدد المشاهد وإجمالي الثواني.','Check scene durations and total seconds.');
      items.forEach(({file},i)=>list.children[i].querySelector('summary').textContent=(i+1)+' · '+file.name);
    }
  };
  function draw(){
    list.replaceChildren();invalidate();
    items.forEach((item,i)=>{
      const scene=el('details',undefined,'local-report');scene.append(el('summary'));
      const value=(key,title)=>{
        const label=el('label',title),input=el('input');input.inputMode='decimal';input.maxLength=8;
        input.value=item[key];input.placeholder=key==='offset'?'0':t('تلقائي','Auto');
        input.oninput=()=>{item[key]=input.value.trim();clock()};
        label.append(input);scene.append(label);
      };
      value('duration',t('مدة المشهد بالثواني','Duration in seconds'));
      if(item.video)value('offset',t('ابدأ من الثانية','Start clip at second'));
      const label=el('label',t('حجم الصورة','Framing')),fit=el('select');
      fit.add(new Option(t('عرض كامل','Contain'),'contain'));fit.add(new Option(t('ملء الإطار','Cover'),'cover'));
      fit.value=item.fit;fit.oninput=()=>{item.fit=fit.value};
      label.append(fit);scene.append(label);
      if(i)scene.append(button(t('تقديم','Move earlier'),()=>{[items[i],items[i-1]]=[items[i-1],items[i]];draw()}));
      scene.append(button(t('إزالة','Remove'),()=>{items.splice(i,1);draw()}));
      list.append(scene);
    });
    clock();
  }
  media.onchange=()=>{
    const selected=[...media.files].map(file=>({file,video:/\.(mp4|webm|mov|m4v)$/i.test(file.name),duration:'',offset:'',fit:'contain'}));
    media.value='';
    const all=[...items,...selected];
    if(all.length>8||all.filter(x=>x.video).length>4||all.reduce((n,x)=>n+x.file.size,0)>160*1024*1024||
       selected.some(({file,video})=>!file.size||(!video&&(!/\.(jpg|jpeg|png|webp)$/i.test(file.name)||file.size>24*1024*1024)))){
      message.textContent=t('تعذّرت الإضافة. راجع النوع والعدد والحجم. الحد للصورة ٢٤ ميجابايت.','Nothing added. Check format, count and size. Each photo must be at most 24 MB.');
      return;
    }
    items.push(...selected);draw();
  };
  length.addEventListener('input',clock);
  box.append(button(t('مسح الوسائط','Clear media'),()=>{items.length=0;voice.value='';draw()}));
  return ()=>{
    const slots=model();
    return {items:items.map((item,i)=>({...item,...slots[i]})),voice:voice.files[0]};
  };
}

async function loadTimeline(mix,stream,signal,current,release){
  const check=()=>{if(signal.aborted||!current())throw Error('recorder')};
  const wait=(node,event,run)=>new Promise((resolve,reject)=>{
    const end=ok=>{
      node.removeEventListener(event,done);node.removeEventListener('error',fail);
      signal.removeEventListener('abort',fail);clearTimeout(timer);
      if(ok)resolve();else reject(Error('media_source'));
    };
    const done=()=>end(true),fail=()=>end(false),timer=setTimeout(fail,12000);
    node.addEventListener(event,done);node.addEventListener('error',fail);
    signal.addEventListener('abort',fail,{once:true});run();
  });
  const source=async(file,kind)=>{
    const node=document.createElement(kind),url=URL.createObjectURL(file);
    release.push(()=>{node.pause();node.removeAttribute('src');node.load();URL.revokeObjectURL(url)});
    node.preload='auto';node.muted=true;node.playsInline=true;
    await wait(node,'loadeddata',()=>{node.src=url});
    check();return node;
  };
  try{
    let narration;
    check();
    if(mix.voice){
      if(!mix.voice.size||mix.voice.size>16*1024*1024)throw Error('media_source');
      const context=new AudioContext();
      release.push(()=>context.close().catch(()=>{}));
      await context.resume();
      const media=await source(mix.voice,'audio');
      if(!Number.isFinite(media.duration)||media.duration<=0||media.duration>120)throw Error('media_source');
      const speaker=context.createMediaStreamDestination();
      narration=context.createBufferSource();
      narration.buffer=await context.decodeAudioData(await mix.voice.arrayBuffer());
      check();narration.connect(speaker);
      stream.addTrack(speaker.stream.getAudioTracks()[0]);
    }
    for(const scene of mix.items){
      check();
      if(scene.video){
        const v=scene.asset=await source(scene.file,'video');
        if(!v.videoWidth||!v.videoHeight||v.videoWidth*v.videoHeight>9000000||!(v.duration>scene.offset/1000))throw Error('media_source');
        if(scene.offset)await wait(v,'seeked',()=>{v.currentTime=scene.offset/1000});
      }else{
        const bitmap=scene.asset=await createImageBitmap(scene.file,{resizeWidth:1080,resizeQuality:'high'});
        release.push(()=>bitmap.close());
        if(!bitmap.height||bitmap.height>5000)throw Error('media_source');
      }
    }
    check();return narration;
  }catch{throw Error('media_source')}
}

function frame(ctx,kit,ms,scene){
  const {timeline}=kit.subtitles,entry=timeline.find(item=>ms<item.end)||timeline.at(-1);
  const [bg,fg,accent]=themes[kit.theme];
  ctx.fillStyle=bg;ctx.fillRect(0,0,720,1280);
  if(scene){
    const media=scene.asset,w=media.videoWidth||media.width,h=media.videoHeight||media.height;
    const scale=(scene.fit==='cover'?Math.max:Math.min)(720/w,1280/h);
    ctx.drawImage(media,(720-w*scale)/2,(1280-h*scale)/2,w*scale,h*scale);
    const layer=ctx.createLinearGradient(0,0,0,1280);
    for(const [at,alpha] of [[0,'ef'],[.12,'d4'],[.29,'00'],[.49,'00'],[.72,'e8'],[1,'ff']])layer.addColorStop(at,bg+alpha);
    ctx.fillStyle=layer;ctx.fillRect(0,0,720,1280);
  }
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
  if(scene){
    const pitch=Math.min(60,410/lines.length);
    lines.forEach((line,i)=>label(line,Math.min(44,pitch*.85),1080+(i-lines.length+1)*pitch,fg));
  }else lines.forEach((line,i)=>label(line,52,650+(i-(lines.length-1)/2)*76,fg));
}

// An authored caption video, not a camera or display recording. Do not
// return a partial clip after backgrounding, closing or amending the form.
async function renderVideo(kit,canvas,current,signal,mix){
  const mime=typeof MediaRecorder!=='undefined'&&typeof canvas.captureStream==='function'&&
    ['video/webm','video/mp4'].find(m=>MediaRecorder.isTypeSupported(m));
  if(!mime)throw Error('recorder');
  const ms=kit.subtitles.timeline.at(-1).end;
  // Keep a software canvas encoder from spending the whole export on
  // queued frames from the first scene. Prioritize scene cuts over FPS.
  const fps=mix.items.length?15:24;
  const stream=canvas.captureStream(fps),chunks=[],release=[];
  let recorder,timer,deadline,bytes=0;
  try{
    const narration=await loadTimeline(mix,stream,signal,current,release);
    if(document.hidden||signal.aborted||!current())throw Error('recorder');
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
      const visibility=()=>{if(document.hidden)fail()};
      document.addEventListener('visibilitychange',visibility);
      release.push(()=>{document.removeEventListener('visibilitychange',visibility);signal.removeEventListener('abort',fail)});
      let last;
      const draw=elapsed=>{
        const scene=mix.items.find(x=>elapsed<x.end);
        if(last!==scene){
          if(last?.video)last.asset.pause();
          last=scene;
          if(scene?.video)scene.asset.play().catch(fail);
        }
        try{frame(ctx,kit,elapsed,scene)}catch{fail()}
      };
      const began=performance.now();
      recorder.start(500);
      narration?.start();draw(0);
      timer=setInterval(()=>{
        if(!current()||signal.aborted||document.hidden)return fail();
        const elapsed=performance.now()-began;
        if(elapsed>=ms){
          clearInterval(timer);complete=true;
          if(recorder.state==='recording')recorder.stop();else fail();
        }else draw(elapsed);
      },Math.round(1000/fps));
      deadline=setTimeout(fail,ms+5000);
    });
    return new Blob(chunks,{type:mime});
  }finally{
    clearInterval(timer);clearTimeout(deadline);
    if(recorder?.state==='recording')recorder.stop();
    stream.getTracks().forEach(track=>track.stop());
    for(const dispose of release)dispose();
  }
}
export function creatorStudio({owner,live,t,field,form,el,button,preview,val,action,help,signal}){
  const name=brandKey(owner());
  const brand=field(t('اسم العلامة','Brand name'),'text',50);
  const cta=field(t('خاتمة اختيارية','Optional call to action'),'text',100);
  const theme=field(t('ألوان العلامة','Brand palette'),[['0',t('ليلي','Night')],['1',t('نعناعي','Mint')],['2',t('برتقالي','Apricot')]]);
  const blocked=field(t('عبارات ممنوعة مفصولة بفاصلة، اختياري','Avoid these phrases, comma-separated (optional)'),'text',400);
  const fields={brand,cta,theme,blocked};
  const choose=el('select'),picker=el('label',t('الهويات المحفوظة على هذا الجهاز','Brands saved on this device'));
  picker.append(choose);form.append(picker);
  let snapshot,kits=[];
  function show(index){
    if(!live())return;
    choose.value=String(index);
    const kit=kits[index]??{brand:'',cta:'',theme:'0',blocked:''};
    for(const key of Object.keys(fields))fields[key].value=kit[key];
    form.dispatchEvent(new Event('input'));
  }
  function display(){
    choose.replaceChildren(new Option(t('هوية جديدة','New brand'),'-1'));
    kits.forEach(({brand},i)=>choose.add(new Option(brand,String(i))));
    picker.hidden=!kits.length;
    show(kits.length?0:-1);
  }
  function profile(){return brandKit(Object.fromEntries(Object.entries(fields).map(([k,f])=>[k,f.value])))}
  help(t('الحفظ اختياري للحساب في المتصفح ده. اسم جديد يضيف هوية، ونفس الاسم يحدّثها. النص والفيديو مش بيتحفظوا. تجنّب الأسرار على جهاز مشترك.',
    'Save locally for this account. A new name adds a brand. The same name updates it. Scripts and clips stay unsaved. Avoid private details on shared devices.'));
  const kitStatus=el('small');kitStatus.setAttribute('aria-live','polite');
  choose.onchange=()=>{kitStatus.textContent='';show(Number(choose.value))};
  function load(){
    try{
      snapshot=localStorage.getItem(name);
      const value=JSON.parse(snapshot);
      kits=value===null?[]:(Array.isArray(value)?value:[value]).map(brandKit);
    }catch{kits=[]}
    display();
  }
  load();
  function update(remove){
    if(!live())return;
    if(!remove&&!brand.value.trim()){brand.focus();return}
    try{
      if(localStorage.getItem(name)!==snapshot){
        kitStatus.textContent=t('اتعدّلت الهويات في تبويب تاني. حدّث القائمة وراجع اختيارك.','Brands changed in another tab. Reload the list before saving.');
        reload.hidden=false;return;
      }
      const selected=Number(choose.value);
      if(remove&&!kits[selected])return;
      const next=remove?kits.filter((_,i)=>i!==selected):
        [profile(),...kits.filter(kit=>kit.brand!==brand.value.trim())];
      const value=next.length?JSON.stringify(next):null;
      if(value===null)localStorage.removeItem(name);else localStorage.setItem(name,value);
      kits=next;snapshot=value;
      display();
      kitStatus.textContent=remove?t('حُذفت الهوية المختارة','Selected brand removed'):t('حُفظت الهوية على هذا الجهاز','Brand saved on this device');
    }catch{kitStatus.textContent=t('تعذر تعديل الهويات هنا','Could not update device storage')}
  }
  const controls=el('div',undefined,'apps-actions');
  const reload=button(t('تحديث قائمة الهويات','Reload brand list'),()=>{
    if(!live())return;
    load();reload.hidden=true;kitStatus.textContent='';
  });
  reload.hidden=true;
  controls.append(button(t('حفظ الهوية','Save brand'),()=>update(false)),reload,
    button(t('نسيان الهوية','Forget brand'),()=>update(true)),kitStatus);
  form.append(controls);
  const hook=field(t('عنوان البداية','Opening hook'),'text',100),script=field(t('النص، سطر لكل مشهد','Script, one line per scene'),'area',3000);
  const length=field(t('المدة بالثواني','Duration in seconds'),'number');length.min='1';length.max='60';length.value='20';
  help(t('أنشئ غلافًا ومنشورًا وترجمة موقّتة وفيديو رأسيًا بنصك ووسائطك. دون نشر تلقائي. أبقِ النافذة ظاهرة حتى يكتمل التسجيل.',
    'Create a cover, post, timed captions and vertical video from your text and media. No automatic publishing. Keep this window in front during recording.'));
  function prepare(){
    if(!length.checkValidity())throw Error('length');
    return contentKit(profile(),val(hook),val(script),val(length));
  }
  const timeline=timelinePanel({t,el,button,form,length});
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
    const kit=prepare(),canvas=el('canvas'),mix=timeline();
    revoke();canvas.width=720;canvas.height=1280;
    const stop=new AbortController();
    preview.replaceChildren(canvas,button(t('إيقاف التسجيل','Stop recording'),()=>stop.abort()));
    let video;
    form.addEventListener('input',()=>stop.abort(),{signal:stop.signal});
    try{video=await renderVideo(kit,canvas,current,AbortSignal.any([stop.signal,signal]),mix)}
    catch(error){if(current())preview.replaceChildren();throw error}
    finally{stop.abort()}
    if(!current())return;
    const result=el('video',undefined,'creator-preview');result.controls=true;result.playsInline=true;
    rendered=URL.createObjectURL(video);result.src=rendered;
    preview.replaceChildren(result,button(t('تنزيل الفيديو','Download video'),()=>{
      if(current()&&result.isConnected)saveFile(video,'Lord-story.'+video.type.split('/')[1]);
    }));
  });
}
