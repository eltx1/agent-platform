// Client-side copies from owner-authorized, same-origin media only.
// No camera, microphone, desktop capture, upload or second generation.
export function geometry(width,height,ratio,quarter){
  if(![width,height].every(v=>Number.isSafeInteger(v)&&v>0&&v<=16384)||width*height>36000000||
     ![0,1,16/9,9/16,4/5].includes(ratio)||!Number.isInteger(quarter))throw Error('dimensions');
  const rotated=quarter%2!==0;
  const aspect=ratio?(rotated?1/ratio:ratio):width/height;
  const w=Math.max(1,Math.round(Math.min(width,height*aspect)));
  const h=Math.max(1,Math.round(Math.min(height,width/aspect)));
  const scale=Math.min(1,4096/Math.max(w,h),Math.sqrt(12000000/(w*h)));
  return {x:Math.floor((width-w)/2),y:Math.floor((height-h)/2),w,h,
    outW:Math.max(1,Math.round((rotated?h:w)*scale)),outH:Math.max(1,Math.round((rotated?w:h)*scale))};
}
export function clipRange(start,end,duration){
  if([start,end].some(x=>String(x).trim()===''))return false;
  const a=Number(start),b=Number(end);
  return [a,b,duration].every(Number.isFinite)&&a>=0&&b<=duration&&b-a>=0.25&&b-a<=60;
}
export function mediaEditor({source,kind,el,tr:t,live}){
  const video=kind==='video',box=el('details',null,'media-edit'),controls=el('div',null,'creation-actions');
  const preview=el('canvas'),size=el('small'),notice=el('p'),save=el('a');
  const active=()=>live()&&box.isConnected&&box.open;
  let url,turn=0,flip=false,stop,version=0;
  notice.setAttribute('role','status');
  const invalidate=()=>{
    ++version;save.hidden=true;save.removeAttribute('href');
    if(url)URL.revokeObjectURL(url);
    url=null;notice.textContent='';
  };
  const dispose=()=>{
    stop?.(false);invalidate();preview.width=preview.height=0;
    if(video)source.pause();
  };
  const offer=(blob,ext)=>{
    if(!active()||!blob?.size)return;
    invalidate();url=URL.createObjectURL(blob);save.href=url;
    save.download='lord-copy.'+ext;save.textContent=t('تنزيل نسخة','Download copy')+' · '+ext.toUpperCase();save.hidden=false;
  };
  const button=(text,run)=>{
    const b=el('button',text);b.type='button';b.onclick=run;return b;
  };
  const shape=el('select');shape.setAttribute('aria-label',t('نسبة الأبعاد','Aspect ratio'));
  for(const [name,value] of [[t('الأبعاد الأصلية','Original ratio'),0],['1:1',1],['4:5',4/5],['16:9',16/9],['9:16',9/16]])shape.add(new Option(name,String(value)));
  function paint(){
    if(!active()||stop)return;
    invalidate();
    try{
      const g=geometry(video?source.videoWidth:source.naturalWidth,video?source.videoHeight:source.naturalHeight,Number(shape.value),turn);
      preview.width=g.outW;preview.height=g.outH;
      const ctx=preview.getContext('2d'),odd=turn%2;
      ctx.translate(g.outW/2,g.outH/2);ctx.scale(flip?-1:1,1);ctx.rotate(turn*Math.PI/2);
      const w=odd?g.outH:g.outW,h=odd?g.outW:g.outH;
      ctx.drawImage(source,g.x,g.y,g.w,g.h,-w/2,-h/2,w,h);
      size.textContent=g.outW+' × '+g.outH;
      png.disabled=false;
    }catch{
      preview.width=preview.height=0;png.disabled=true;
      size.textContent=t('انتظر تحميل الوسائط أو اختر إطارًا آخر.','Wait for media to load or select another frame.');
    }
  }
  const png=button(t('تجهيز PNG','Prepare PNG'),()=>{
    paint();if(png.disabled||!active()||stop)return;
    const current=version;
    preview.toBlob(blob=>{if(current===version&&active())offer(blob,'png')},'image/png');
  });
  png.disabled=true;save.hidden=true;shape.onchange=paint;
  controls.append(shape,button(t('تدوير','Rotate'),()=>{turn=(turn+1)%4;paint()}),
    button(t('عكس','Flip'),()=>{flip=!flip;paint()}),png);
  box.append(el('summary',video?t('تحرير الفيديو','Edit video'):t('تحرير الصورة','Edit image')),
    el('small',t('القص من المنتصف. التعديل على جهازك ولا يغيّر الأصل.','Crop from center. Edits stay on this device and preserve the original.')));
  if(video)box.append(button(t('اختيار الإطار الحالي','Use current frame'),()=>{if(!stop){source.pause();paint()}}));
  box.append(controls,preview,size);
  source.addEventListener(video?'loadeddata':'load',paint);
  if(video){
    const mime=typeof MediaRecorder!=='undefined'&&typeof source.captureStream==='function'&&
      ['video/webm','video/mp4'].find(m=>MediaRecorder.isTypeSupported(m));
    if(!mime)box.append(el('small',t('حفظ الإطارات متاح. هذا المتصفح لا يدعم تصدير المقاطع.','Frame export available. Clip recording is unsupported in this browser.')));
    else{
      const row=el('div',null,'creation-actions');
      const seconds=(name,value)=>{
        const label=el('label',name),input=el('input');
        input.type='number';input.min='0';input.step='0.01';input.value=value;
        label.append(input);row.append(label);input.oninput=invalidate;return input;
      };
      const start=seconds(t('من ثانية','Start (s)'),'0'),end=seconds(t('إلى ثانية','End (s)'),'');
      const fill=()=>{if(!end.value&&Number.isFinite(source.duration))end.value=String(Math.floor(Math.min(60,source.duration)*100)/100)};
      source.addEventListener('loadedmetadata',fill);fill();
      const prepare=button(t('استخراج مقطع','Extract clip'),async()=>{
        if(!active()||stop)return;
        invalidate();
        const a=Number(start.value),b=Number(end.value);
        if(!clipRange(start.value,end.value,source.duration)){
          notice.textContent=t('اختر من ربع ثانية إلى ٦٠ ثانية داخل الفيديو.','Choose 0.25 to 60 seconds within the video.');return;
        }
        let recorder,stream,clock,deadline,finishRecording=false,bytes=0;
        const chunks=[],rate=source.playbackRate,previous=source.controls;
        const disabled=Array.from(box.querySelectorAll('button,input,select'),x=>[x,x.disabled]);
        const done=success=>{
          if(stop!==done)return;
          stop=null;clearInterval(clock);clearTimeout(deadline);
          source.removeEventListener('ended',ended);source.removeEventListener('seeked',record);
          source.pause();source.playbackRate=rate;source.controls=previous;
          disabled.forEach(([x,v])=>x.disabled=v);
          finishRecording=success;
          if(recorder?.state==='recording')recorder.stop();
          stream?.getTracks().forEach(x=>x.stop());
          notice.textContent=success?'':t('لم يكتمل حفظ المقطع.','Clip export did not finish.');
        };
        const ended=()=>done(source.currentTime>=b-0.1);
        const current=version;
        async function record(){
          if(stop!==done||!active())return done(false);
          try{
            stream=source.captureStream();
            if(!stream.getVideoTracks().length)throw Error('Unavailable');
            recorder=new MediaRecorder(stream,{mimeType:mime});
            recorder.ondataavailable=({data})=>{
              if((bytes+=data.size)>64*1024*1024){finishRecording=false;done(false);return}
              if(data.size)chunks.push(data);
            };
            recorder.onerror=()=>{finishRecording=false;done(false)};
            recorder.onstop=()=>{
              if(!active()||current!==version||!finishRecording)return;
              if(chunks.length)offer(new Blob(chunks,{type:mime}),mime.split('/')[1]);
              else notice.textContent=t('لم يتكوّن ملف.','No clip was produced.');
            };
            recorder.start(500);await source.play();
            if(stop===done)clock=setInterval(()=>{if(!active())done(false);else if(source.currentTime>=b)done(true)},40);
          }catch{done(false)}
        }
        stop=done;source.pause();source.controls=false;source.playbackRate=1;
        disabled.forEach(([x])=>x.disabled=true);
        notice.textContent=t('جاري تسجيل المقطع، اترك النافذة مفتوحة.','Recording this clip. Keep the window open.');
        source.addEventListener('ended',ended);
        deadline=setTimeout(()=>done(false),(b-a+12)*1000);
        if(Math.abs(source.currentTime-a)<0.01&&source.readyState>=2)await record();
        else{source.addEventListener('seeked',record,{once:true});source.currentTime=a}
      });
      row.append(prepare);
      box.append(el('small',t('المقطع من الفيديو الأصلي بسرعة العرض، حتى ٦٠ ثانية. القص والتدوير للإطار الثابت فقط.','Record up to 60 seconds from the original at playback speed. Cropping and rotation apply only to still frames.')),row);
    }
  }
  box.append(notice,save);
  box.ontoggle=()=>{if(box.open)paint();else dispose()};
  return {box,dispose};
}

// Share the same editor between generation history and Studio. Load only the
// selected private media and release its canvas, tracks and blob on navigation.
export function studioMedia({root,request,button,field,add,t,current}){
  const container=add('div','','studio-media');
  let dispose=()=>{};
  const browse=button(t('تحرير صوري وفيديوهاتي','Edit my images & videos'),async()=>{
    if(container.childElementCount){dispose();container.replaceChildren();return}
    const {items}=await request('/api/creations');
    if(!current())return;
    const ready=items.filter(x=>x.state==='ready'&&['image','video'].includes(x.kind));
    if(!ready.length){
      container.append(add('small',t('لا توجد وسائط جاهزة خلال آخر سبعة أيام.','No finished media from the last seven days.')));
      return;
    }
    const pick=field(container,t('وسائطي الخاصة','My private media'),'',[
      ['',t('اختر ملفًا','Select a file')],...ready.map(x=>[x.id,(x.kind==='image'?t('صورة','Image'):t('فيديو','Video'))+' · '+new Date(x.created).toLocaleDateString()+' · '+x.prompt.slice(0,55)])]);
    const panel=add('div');
    container.append(panel);
    pick.onchange=()=>{
      dispose();panel.replaceChildren();
      const item=ready.find(x=>x.id===pick.value);
      if(!item||!current())return;
      const {kind}=item,source=add(kind==='video'?'video':'img');
      if(kind==='video'){source.controls=true;source.playsInline=true;source.preload='metadata'}
      else source.alt=item.prompt;
      const url='/api/creations/file?id='+encodeURIComponent(item.id);
      const download=add('a',t('تنزيل الأصل','Download original'));
      download.href=url+'&download=1';download.download='';
      const editor=mediaEditor({source,kind,el:add,tr:t,live:current});
      panel.append(source,download,editor.box);
      source.src=url;editor.box.open=true;
      dispose=()=>{
        editor.dispose();source.removeAttribute('src');
        if(kind==='video')source.load();
        dispose=()=>{};
      };
    };
  });
  root.append(browse,container);
  // The outer dialog's content is replaced on tab changes, close and sign out.
  const observer=new MutationObserver(()=>{
    if(!container.isConnected){observer.disconnect();dispose()}
  });
  observer.observe(root.parentElement,{childList:true});
}
